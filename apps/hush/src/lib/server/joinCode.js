// @ts-check
/**
 * Join codes (Hush ADR 0002 GH #112, #117; amended in S4): the part of a
 * join link that says which slot it is for and proves the Organizer handed
 * it out.
 *
 *     https://hush.gifts/join#<exchange suffix>.<slot suffix>.<secret>
 *
 * - The secret is `ids.joinSecret(exchange, slot, generation)`: 120 bits of
 *   HMAC under the service's key, so it is unguessable and nobody without
 *   the key can make one. It is never stored; the roster keeps only the
 *   generation, and reissuing bumps it, which kills the old link.
 * - The Exchange and slot ids ride in the code so the service can find the
 *   roster without a lookup table. They aren't secret: every participant
 *   can read the Exchange List.
 * - The code travels in the URL fragment, which browsers never send to a
 *   server, so it stays out of request logs and `Referer` headers. The join
 *   page posts it in a request body.
 *
 * Never log a code or a secret, and never put one in an error message.
 */

import { IdTypes } from '@djibb/protocol/id';

const PART = '[A-Za-z0-9_-]{21}';
const CODE_RE = new RegExp(`^(${PART})\\.(${PART})\\.(${PART})$`);

/**
 * @typedef {object} JoinCode
 * @property {string} exchangeId
 * @property {string} slotId
 * @property {string} secret
 */

/** @param {string} id */
const suffix = (id) => id.slice(id.indexOf('/') + 1);

/**
 * @param {JoinCode} code
 * @returns {string}
 */
export function formatJoinCode({ exchangeId, slotId, secret }) {
	return `${suffix(exchangeId)}.${suffix(slotId)}.${secret}`;
}

/**
 * @param {unknown} code
 * @returns {JoinCode | null} `null` for anything that isn't exactly a code.
 */
export function parseJoinCode(code) {
	if (typeof code !== 'string') return null;
	const m = CODE_RE.exec(code);
	if (!m) return null;
	return {
		exchangeId: `${IdTypes.list}/${m[1]}`,
		slotId: `${IdTypes.item}/${m[2]}`,
		secret: m[3]
	};
}

/**
 * Compare two secrets in time that depends only on their lengths, never on
 * where they first differ.
 *
 * @param {string} a
 * @param {string} b
 */
export function sameSecret(a, b) {
	if (a.length !== b.length || a.length === 0) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

/**
 * Is `code`'s secret the slot's current link? Checked under the key
 * version the secret names, so a key rotation doesn't kill unused links.
 *
 * @param {import('./ids.js').Ids} ids
 * @param {JoinCode} code
 * @param {number} generation The slot's `Link:` generation in the roster.
 */
export async function checkJoinSecret(ids, code, generation) {
	let expected;
	try {
		expected = await ids.joinSecret(
			code.exchangeId,
			code.slotId,
			generation,
			code.secret.charAt(0)
		);
	} catch {
		// No key for that version: not a link this service made.
		return false;
	}
	return sameSecret(expected, code.secret);
}
