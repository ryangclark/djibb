// @ts-check
/**
 * Join codes (Hush ADR 0002 GH #112, #117; amended in S4): the part of a
 * join link that says which slot it is for and proves the Organizer handed
 * it out.
 *
 *     https://hush.gifts/join#<exchange suffix>.<slot suffix>.<generation>.<secret>
 *
 * - The secret is `ids.joinSecret(exchange, slot, generation)`: 120 bits of
 *   HMAC under the service's key, so it is unguessable and nobody without
 *   the key can make one. It is never stored; the roster keeps only the
 *   generation, and reissuing bumps it, which kills the old link.
 * - The Exchange, the slot and the generation ride in the code, so the
 *   secret is checked with no reads at all (`checkJoinSecret`) and a forged
 *   code is refused before the service touches djibb. Only then is the
 *   generation compared with the roster's `Link:` line. None of the three
 *   is secret: every participant can read the Exchange List.
 * - The code travels in the URL fragment, which browsers never send to a
 *   server, so it stays out of request logs and `Referer` headers. The join
 *   page posts it in a request body.
 *
 * Never log a code or a secret, and never put one in an error message.
 */

import { IdTypes } from '@djibb/protocol/id';

const PART = '[A-Za-z0-9_-]{21}';
/** A generation is the RosterSlot `Link:` number: 1 to 999999. */
const GEN = '[1-9]\\d{0,5}';
const CODE_RE = new RegExp(`^(${PART})\\.(${PART})\\.(${GEN})\\.(${PART})$`);

/**
 * @typedef {object} JoinCode
 * @property {string} exchangeId
 * @property {string} slotId
 * @property {number} generation
 * @property {string} secret
 */

/** @param {string} id */
const suffix = (id) => id.slice(id.indexOf('/') + 1);

/**
 * @param {JoinCode} code
 * @returns {string}
 */
export function formatJoinCode({ exchangeId, slotId, generation, secret }) {
	return `${suffix(exchangeId)}.${suffix(slotId)}.${generation}.${secret}`;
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
		generation: Number(m[3]),
		secret: m[4]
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
 * Did this service make `code`? Pure computation, no reads: the secret is
 * recomputed for the Exchange, slot and generation the code names, under
 * the key version the secret names (so a key rotation doesn't kill unused
 * links), and compared in constant time. Whether the generation is still
 * the slot's current one is for the caller to check against the roster.
 *
 * @param {import('./ids.js').Ids} ids
 * @param {JoinCode} code
 */
export async function checkJoinSecret(ids, code) {
	let expected;
	try {
		expected = await ids.joinSecret(
			code.exchangeId,
			code.slotId,
			code.generation,
			code.secret.charAt(0)
		);
	} catch {
		// No key for that version: not a link this service made.
		return false;
	}
	return sameSecret(expected, code.secret);
}
