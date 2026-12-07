// @ts-check
/**
 * ClaimsHeader: Claims(W)'s own `description` (Hush ADR 0003, ADR 0006,
 * GH #204):
 *
 *     Hush claims for: l/…
 *     Giftee: a/…
 *     Giftee: a/…
 *
 * - `Hush claims for:` names W, the source (ADR 0006 §Every entity names
 *   its source).
 * - `Giftee:` (repeatable) every account that any Exchange's roster has
 *   had bring W, now or ever. Claims(W) is the one entity every Exchange
 *   that brings W shares, so this is where "who is W for" is known across
 *   Exchanges. Monotonic: the service only ever adds a line. Every planner
 *   keeps these accounts out of Claims(W), whatever its own roster says.
 *
 * Trust rules: only the service can write it. Claims(W) is the service's,
 * its givers are `checker`s, and a checker can't change an entity's
 * description (`setDescription` needs `EDIT_ROLES`). This reader keeps
 * only well-formed ids, once each.
 */

import { readRecord, writeRecord } from './codec.js';

/**
 * @typedef {object} ClaimsHeader
 * @property {string | null} wishlistId
 * @property {string[]} giftees In order, once each.
 */

/** @type {Record<string, string>} */
const KEYS = { 'hush claims for': 'Hush claims for', giftee: 'Giftee' };

/** @param {string} key */
const recognise = (key) => KEYS[key.toLowerCase().replace(/\s+/g, ' ')] ?? null;

const LIST_RE = /^l\/[A-Za-z0-9_-]{1,64}$/;
const ACCOUNT_RE = /^a\/[A-Za-z0-9_-]{1,64}$/;

/**
 * @param {string | null | undefined} description
 * @returns {ClaimsHeader}
 */
export function parseClaimsHeader(description) {
	const { fields } = readRecord(description, recognise);
	const source = fields.find((f) => f.key === 'Hush claims for')?.value ?? '';
	return {
		wishlistId: LIST_RE.test(source) ? source : null,
		giftees: [
			...new Set(
				fields
					.filter((f) => f.key === 'Giftee' && ACCOUNT_RE.test(f.value))
					.map((f) => f.value)
			)
		]
	};
}

/**
 * @param {ClaimsHeader} header
 * @returns {string}
 */
export function formatClaimsHeader({ wishlistId, giftees }) {
	/** @type {{ key: string, value: string }[]} */
	const fields = [];
	if (wishlistId) fields.push({ key: 'Hush claims for', value: wishlistId });
	for (const a of new Set(giftees)) fields.push({ key: 'Giftee', value: a });
	return writeRecord({ notes: '', fields }, recognise);
}
