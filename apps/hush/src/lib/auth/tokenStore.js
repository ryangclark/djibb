// @ts-check
/**
 * Where Hush keeps its djibb credential (root ADR 0024 §6 leaves storage
 * to the client; Hush ADR 0005, GH #124 decides the behaviour): one cookie
 * on the Hush origin, which every tab shares.
 *
 * - **Normal sign-in:** a persistent cookie, `Max-Age` running to the
 *   token's expiry, so it survives closing the browser.
 * - **"This is a shared device":** a session cookie (no `Max-Age`), which
 *   the browser drops when it closes. A marker in `localStorage` outlives
 *   it: marker present and cookie absent means no tab of that session is
 *   left, so the next start wipes what it left behind
 *   (`hasLeftoverSharedSession`). No guessing about other tabs.
 *
 * `localStorage` also keeps the id (never the token) of the account this
 * device last held, so an expired sign-in can be told apart from none,
 * and a different person signing in can wipe the previous one's data.
 *
 * The cookie jar and storage are injected so this is testable without a
 * browser.
 */

export const TOKEN_COOKIE = 'hush_token';
export const SHARED_MARKER_KEY = 'hush.sharedDevice';
export const ACCOUNT_KEY = 'hush.account';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Credentials last 90 days and can't be refreshed (server-cf
 * `CREDENTIAL_TTL_SECONDS`). The token endpoint doesn't return the expiry,
 * so Hush counts from when it received the token, which is a few seconds
 * after the server did: the estimate errs late by that much.
 */
export const CREDENTIAL_TTL_MS = 90 * DAY_MS;

/** GH #86: offer "Tap to stay signed in" when fewer than ~21 days are left. */
export const RENEW_WITHIN_MS = 21 * DAY_MS;

/**
 * @typedef {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} KeyValueStorage
 */

/**
 * @typedef {object} StoredCredential
 * @property {string} token The raw Bearer token.
 * @property {string} accountId
 * @property {string | null} credentialId
 * @property {number} issuedAt ms since epoch, when Hush received it.
 * @property {boolean} sharedDevice
 */

/**
 * @param {{ cookies: import('./cookies.js').CookieJar, local: KeyValueStorage }} input
 */
export function createTokenStore({ cookies, local }) {
	return {
		/** @returns {StoredCredential | null} */
		read() {
			return parse(cookies.get(TOKEN_COOKIE));
		},

		/**
		 * @param {{ token: string, accountId: string, credentialId?: string | null }} minted
		 * @param {{ sharedDevice: boolean, now?: number }} opts
		 * @returns {StoredCredential}
		 */
		write(minted, { sharedDevice, now = Date.now() }) {
			/** @type {StoredCredential} */
			const credential = {
				token: minted.token,
				accountId: minted.accountId,
				credentialId: minted.credentialId ?? null,
				issuedAt: now,
				sharedDevice
			};
			cookies.set(
				TOKEN_COOKIE,
				JSON.stringify(credential),
				sharedDevice ? {} : { maxAgeSeconds: CREDENTIAL_TTL_MS / 1000 }
			);
			local.setItem(ACCOUNT_KEY, minted.accountId);
			if (sharedDevice) local.setItem(SHARED_MARKER_KEY, '1');
			else local.removeItem(SHARED_MARKER_KEY);
			return credential;
		},

		clear() {
			cookies.remove(TOKEN_COOKIE);
			local.removeItem(SHARED_MARKER_KEY);
			local.removeItem(ACCOUNT_KEY);
		},

		/** The account this device last held, or null. Survives expiry. */
		lastAccountId() {
			return local.getItem(ACCOUNT_KEY);
		},

		/**
		 * A shared-device sign-in happened here and its browser session has
		 * ended: the marker survived but the session cookie didn't. The local
		 * copy it left behind must be wiped before anyone else uses the device.
		 */
		hasLeftoverSharedSession() {
			return local.getItem(SHARED_MARKER_KEY) === '1' && cookies.get(TOKEN_COOKIE) === null;
		}
	};
}

/** @typedef {ReturnType<typeof createTokenStore>} TokenStore */

/**
 * @param {StoredCredential} credential
 * @returns {number} ms since epoch
 */
export function expiresAt(credential) {
	return credential.issuedAt + CREDENTIAL_TTL_MS;
}

/**
 * @param {StoredCredential} credential
 * @param {number} [now]
 */
export function isExpired(credential, now = Date.now()) {
	return now >= expiresAt(credential);
}

/**
 * Still valid, but close enough to expiry to ask the person to renew.
 *
 * @param {StoredCredential} credential
 * @param {number} [now]
 */
export function needsRenewal(credential, now = Date.now()) {
	const left = expiresAt(credential) - now;
	return left > 0 && left <= RENEW_WITHIN_MS;
}

/**
 * @param {string | null} raw
 * @returns {StoredCredential | null}
 */
function parse(raw) {
	if (!raw) return null;
	try {
		const value = JSON.parse(raw);
		if (
			value &&
			typeof value.token === 'string' &&
			typeof value.accountId === 'string' &&
			typeof value.issuedAt === 'number'
		) {
			return {
				token: value.token,
				accountId: value.accountId,
				credentialId: typeof value.credentialId === 'string' ? value.credentialId : null,
				issuedAt: value.issuedAt,
				sharedDevice: value.sharedDevice === true
			};
		}
	} catch {
		// Corrupt cookie: treat as signed out.
	}
	return null;
}
