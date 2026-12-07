// @ts-check
/**
 * Derived ids (Hush ADR 0006). The service keeps no store of its own: it
 * *computes* each hidden entity's id from a secret key and the source id,
 * so finding an entity and creating it are the same operation.
 *
 *     id = prefix + "/" + versionChar + enc20(HMAC-SHA256(key[v], kind + ":" + source))
 *
 * - `prefix` is djibb's type prefix (`l/` List, `g/` group, `i/` item).
 * - The suffix is djibb's 21-character URL alphabet (`ID_LENGTH`): the first
 *   character is the key version, the other 20 are the first 120 bits of the
 *   HMAC, base64url-encoded (whose alphabet is the same 64 characters).
 * - The key is secret so nobody can predict an id and create it first
 *   (djibb makes the first creator the owner). The owner check after every
 *   create (`createOwned`) catches a squat anyway.
 *
 * The keyring is injected, never read from `$env`; `service.js` is the one
 * place that reads the secret and hands it in. Web Crypto only.
 */

import { ID_LENGTH, IdTypes } from '@djibb/protocol/id';

/** djibb's 64-character URL alphabet, as a set (`ID_SUFFIX_RE` in the protocol). */
export const URL_ALPHABET_RE = /^[A-Za-z0-9_-]+$/;

/** HMAC characters after the version character. */
const HMAC_CHARS = ID_LENGTH - 1; // 20 chars = 120 bits = 15 bytes
const HMAC_BYTES = (HMAC_CHARS * 6) / 8;

/**
 * A key version is one URL-alphabet character; a key is its secret bytes.
 * A string key is used as-is: its UTF-8 bytes are the HMAC key, with no
 * base64 decoding. At least 16 bytes; generate 32 random bytes and
 * base64url-encode them (43 characters), which is then the key itself.
 *
 * @typedef {object} Keyring
 * @property {string} current The version new ids are derived under.
 * @property {Record<string, string | Uint8Array>} keys Every version still
 *   in use, current included. Older versions stay until their entities are
 *   migrated (ADR 0006 §Key leaked).
 */

/**
 * The kinds of derived id, with their djibb prefix. The `kind` string is
 * part of the HMAC input, so it must never change for an existing kind.
 */
const KINDS = /** @type {const} */ ({
	claims: IdTypes.list,
	inbox: IdTypes.list,
	roster: IdTypes.list,
	section: IdTypes.group,
	inboxCopy: IdTypes.item,
	notice: IdTypes.item,
	rosterSlot: IdTypes.item
});

/** @typedef {keyof typeof KINDS} IdKind */

/**
 * Check a keyring's shape. Throws on anything that would make an id
 * ambiguous or unencodable.
 *
 * @param {Keyring} keyring
 */
export function assertKeyring(keyring) {
	const versions = Object.keys(keyring?.keys ?? {});
	if (versions.length === 0) throw new Error('keyring has no keys');
	for (const v of versions) {
		if (v.length !== 1 || !URL_ALPHABET_RE.test(v)) {
			throw new Error(
				`key version ${JSON.stringify(v)} must be one URL-alphabet character`
			);
		}
		const key = keyring.keys[v];
		// Bytes, not characters: the HMAC key is the string's UTF-8 bytes.
		const len =
			typeof key === 'string'
				? new TextEncoder().encode(key).byteLength
				: key?.byteLength;
		if (!len || len < 16)
			throw new Error(`key version ${v} is shorter than 16 bytes`);
	}
	if (!versions.includes(keyring.current)) {
		throw new Error(
			`keyring.current ${JSON.stringify(keyring.current)} has no key`
		);
	}
}

/**
 * Parse a keyring from its secret's JSON form,
 * `{"current":"A","keys":{"A":"<secret>"}}`.
 *
 * @param {string} json
 * @returns {Keyring}
 */
export function parseKeyring(json) {
	/** @type {Keyring} */
	const keyring = JSON.parse(json);
	assertKeyring(keyring);
	return keyring;
}

/** @param {Uint8Array} bytes */
function base64url(bytes) {
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Bind a keyring. Every method returns the id under the current key version;
 * `acrossVersions` returns one per version, current first, for finding an
 * entity created under an older key.
 *
 * @param {Keyring} keyring
 */
export function ids(keyring) {
	assertKeyring(keyring);
	const encoder = new TextEncoder();
	/** @type {Map<string, Promise<CryptoKey>>} */
	const cryptoKeys = new Map();

	/** @param {string} version */
	function cryptoKey(version) {
		let key = cryptoKeys.get(version);
		if (!key) {
			const raw = keyring.keys[version];
			if (raw === undefined) throw new Error(`no key for version ${version}`);
			const bytes =
				typeof raw === 'string' ? encoder.encode(raw) : new Uint8Array(raw);
			key = crypto.subtle.importKey(
				'raw',
				bytes,
				{ name: 'HMAC', hash: 'SHA-256' },
				false,
				['sign']
			);
			cryptoKeys.set(version, key);
			// Don't keep a failed import: the next call tries again.
			key.catch(() => {
				if (cryptoKeys.get(version) === key) cryptoKeys.delete(version);
			});
		}
		return key;
	}

	/**
	 * The version character plus 20 characters of HMAC over `input`.
	 *
	 * @param {string} input
	 * @param {string} version
	 */
	async function mac(input, version) {
		const bytes = await crypto.subtle.sign(
			'HMAC',
			await cryptoKey(version),
			encoder.encode(input)
		);
		return version + base64url(new Uint8Array(bytes, 0, HMAC_BYTES));
	}

	/**
	 * @param {IdKind} kind
	 * @param {string} source
	 * @param {string} version
	 */
	async function derive(kind, source, version) {
		return `${KINDS[kind]}/${await mac(`${kind}:${source}`, version)}`;
	}

	/** Versions, current first, then the rest in a stable order. */
	const versions = [
		keyring.current,
		...Object.keys(keyring.keys)
			.filter((v) => v !== keyring.current)
			.sort()
	];

	/**
	 * Every source string, one per kind. Keeping these in one place is what
	 * stops two kinds from ever hashing the same input.
	 *
	 * @type {{ [K in IdKind]: (...args: any[]) => string }}
	 */
	const sources = {
		claims: (/** @type {string} */ wishlistId) => wishlistId,
		inbox: (/** @type {string} */ accountId) => accountId,
		roster: (/** @type {string} */ exchangeListId) => exchangeListId,
		section: (/** @type {string} */ entityId, /** @type {string} */ name) =>
			`${entityId}:${name}`,
		inboxCopy: (/** @type {string} */ claimId) => claimId,
		notice: (
			/** @type {string} */ accountId,
			/** @type {string} */ kind,
			/** @type {string} */ dedupeKey
		) => `${accountId}:${kind}:${dedupeKey}`,
		rosterSlot: (
			/** @type {string} */ exchangeListId,
			/** @type {string} */ slotId
		) => `${exchangeListId}:${slotId}`
	};

	return {
		/** Claims(W): the one Claims entity for Wishlist W (ADR 0003). @param {string} wishlistId */
		claims: (wishlistId) =>
			derive('claims', sources.claims(wishlistId), keyring.current),
		/** A person's inbox (ADR 0005). @param {string} accountId */
		inbox: (accountId) =>
			derive('inbox', sources.inbox(accountId), keyring.current),
		/** An Exchange's roster (ADR 0005, GH #112). @param {string} exchangeListId */
		roster: (exchangeListId) =>
			derive('roster', sources.roster(exchangeListId), keyring.current),
		/**
		 * A Section (ListGroup) inside a derived entity, so a repeated create
		 * converges instead of adding a second section (ADR 0006).
		 *
		 * @param {string} entityId
		 * @param {string} name e.g. `'claims'`, `'suggestions'`
		 */
		section: (entityId, name) =>
			derive('section', sources.section(entityId, name), keyring.current),
		/** A claim's copy in its giftee's inbox (ADR 0003 GH #114). @param {string} claimId */
		inboxCopy: (claimId) =>
			derive('inboxCopy', sources.inboxCopy(claimId), keyring.current),
		/**
		 * A notice's item in its person's inbox, so a re-run never notifies
		 * twice (ADR 0006 amendment).
		 *
		 * @param {string} accountId
		 * @param {string} kind
		 * @param {string} dedupeKey
		 */
		notice: (accountId, kind, dedupeKey) =>
			derive(
				'notice',
				sources.notice(accountId, kind, dedupeKey),
				keyring.current
			),

		/**
		 * A participant slot's item in its Exchange's roster (GH #112), so a
		 * repeated first write converges instead of adding a second line.
		 *
		 * @param {string} exchangeListId
		 * @param {string} slotId The slot's item id on the Exchange List.
		 */
		rosterSlot: (exchangeListId, slotId) =>
			derive(
				'rosterSlot',
				sources.rosterSlot(exchangeListId, slotId),
				keyring.current
			),

		/**
		 * The secret part of a slot's join link (`joinCode.js`): not an id,
		 * and never stored. Derived from the Exchange, the slot and the
		 * link's generation in the roster, so "copy again" recomputes it and
		 * reissuing (a new generation) kills the old one. 21 URL-alphabet
		 * characters, the key version first, like a derived id's suffix; the
		 * `join:` input prefix keeps it apart from every id kind.
		 *
		 * @param {string} exchangeListId
		 * @param {string} slotId
		 * @param {number} generation
		 * @param {string} [version] Defaults to the current key; a link made
		 *   under an older key is checked under that key.
		 */
		joinSecret: (
			exchangeListId,
			slotId,
			generation,
			version = keyring.current
		) => mac(`join:${exchangeListId}:${slotId}:${generation}`, version),

		/**
		 * The same derived id under every key version, current first. Use it
		 * to find an entity created before a key rotation: try each in order.
		 *
		 * @template {IdKind} K
		 * @param {K} kind
		 * @param {...string} args The same arguments the kind's method takes.
		 * @returns {Promise<string[]>}
		 */
		acrossVersions: (kind, ...args) =>
			Promise.all(versions.map((v) => derive(kind, sources[kind](...args), v))),

		/** The current key version. */
		current: keyring.current
	};
}

/** @typedef {ReturnType<typeof ids>} Ids */

/**
 * The key version a derived id was made under: the first suffix character.
 *
 * @param {string} id
 */
export function versionOf(id) {
	const slash = id.indexOf('/');
	return id.charAt(slash + 1);
}

/**
 * Resolve a derived id across key versions: return the first candidate
 * (current version first) that `exists` says is there, or `null`.
 *
 * @param {string[]} candidates From `ids(keyring).acrossVersions(...)`.
 * @param {(id: string) => Promise<boolean>} exists
 * @returns {Promise<string | null>}
 */
export async function resolveAcrossVersions(candidates, exists) {
	for (const id of candidates) {
		if (await exists(id)) return id;
	}
	return null;
}
