// @ts-check
/**
 * RosterSlot: one participant slot's line in its Exchange's roster (Hush
 * ADR 0002 GH #112, ADR 0005). The roster is a memberless List the service
 * owns; each slot that has needed a write has one item there, at an id
 * derived from the Exchange and the slot (`ids.rosterSlot`), whose `name`
 * is the slot's item id on the Exchange List and whose `description` is:
 *
 *     Link: 2
 *     Account: a/…
 *     Wishlist: l/…
 *     Lens: l/…
 *     Unshared: l/…
 *     Revoked: yes
 *
 * - `Link:` the join link's generation. The link itself is never stored:
 *   it is derived from the service's key, the Exchange, the slot and this
 *   number (`joinCode.js`), so reissuing is bumping it. A slot with no
 *   roster item is on link 1.
 * - `Account:` the account bound to the slot: the only source the service
 *   trusts for who is in an Exchange. No line: nobody has joined.
 * - `Wishlist:` / `Lens:` the shared list the participant brought, after
 *   the edit-access proof (S5). None: a giver only.
 * - `Unshared:` (repeatable) a list this slot used to bring, whose `viewer`
 *   grants the service still owes a revoke for (S5). A tombstone: it
 *   lives in the roster, not in a call's memory, so a revoke that a racing
 *   reconcile undid, or a call that died after the roster write, is redone
 *   by the next reconcile. Cleared once a reconcile reads the list clean.
 * - `Revoked:` on a line whose slot was removed from the Exchange List:
 *   everything it reached has been revoked, so it is planned no more.
 * - `Brought:` (repeatable) every list this line has ever brought (S6). A
 *   lasting record, never cleared, unlike `Unshared:`, which is a debt and
 *   is written off. Its account is kept out of each such list's Claims for
 *   the life of the Exchange, so one of a couple who stops sharing (or
 *   relinks to another list) never becomes a giver on the list they
 *   brought (GH #205).
 * - `Sees claims:` (repeatable) a list whose Claims this line's account
 *   asked to see (GH #204). Owners and admins of a list are kept out of its
 *   Claims unless they opt in here, per Exchange and per list (a parent
 *   helping choose for a child's list). Never honoured for anyone who
 *   brought that list (`everBrought`).
 *
 * Trust rules (in this reader): the roster has no members, so only the
 * service can write it, and `loadSnapshot` reads it only from an entity the
 * service owns, and only items at their derived ids. On top of that this
 * reader keeps only well-formed ids and link numbers, and the first of a
 * repeated line, so a malformed line binds nobody.
 */

import { readRecord, writeRecord } from './codec.js';

/**
 * @typedef {object} RosterSlot
 * @property {number} link The join link's generation, from 1.
 * @property {string | null} accountId
 * @property {string | null} wishlistId
 * @property {string | null} lensId
 * @property {string[]} unshared Lists still owed a revoke, in order, once each.
 * @property {boolean} revoked A removed slot's revokes are done.
 * @property {string[]} [brought] Every list this line has ever brought, in
 *   order, once each. Never cleared. Read it through `everBrought`.
 * @property {string[]} [seesClaims] Lists whose Claims this account opted
 *   in to see, in order, once each.
 */

/** @type {Record<string, string>} */
const KEYS = {
	link: 'Link',
	account: 'Account',
	wishlist: 'Wishlist',
	lens: 'Lens',
	unshared: 'Unshared',
	revoked: 'Revoked',
	brought: 'Brought',
	'sees claims': 'Sees claims'
};

/** @param {string} key */
const recognise = (key) => KEYS[key.toLowerCase().replace(/\s+/g, ' ')] ?? null;

const ACCOUNT_RE = /^a\/[A-Za-z0-9_-]{1,64}$/;
const LIST_RE = /^l\/[A-Za-z0-9_-]{1,64}$/;

/** @param {string | undefined} v @param {RegExp} re */
const idOrNull = (v, re) => (v !== undefined && re.test(v) ? v : null);

/**
 * @param {string | null | undefined} description
 * @returns {RosterSlot}
 */
export function parseRosterSlot(description) {
	const { fields } = readRecord(description, recognise);
	/** @type {Record<string, string>} */
	const first = {};
	for (const f of fields) if (!(f.key in first)) first[f.key] = f.value;
	const link = /^[1-9]\d{0,5}$/.test(first.Link ?? '') ? Number(first.Link) : 1;
	/** @param {string} key */
	const lists = (key) => [
		...new Set(
			fields
				.filter((f) => f.key === key && LIST_RE.test(f.value))
				.map((f) => f.value)
		)
	];
	return {
		link,
		accountId: idOrNull(first.Account, ACCOUNT_RE),
		wishlistId: idOrNull(first.Wishlist, LIST_RE),
		lensId: idOrNull(first.Lens, LIST_RE),
		unshared: lists('Unshared'),
		revoked: (first.Revoked ?? '').toLowerCase() === 'yes',
		brought: lists('Brought'),
		seesClaims: lists('Sees claims')
	};
}

/**
 * Every list this line brings now, owes a revoke on, or has ever brought,
 * once each: the lists its account is a giftee of, for as long as the
 * Exchange lasts (GH #205).
 *
 * @param {RosterSlot} slot
 * @returns {string[]}
 */
export function everBrought(slot) {
	return [
		...new Set(
			[slot.wishlistId, slot.lensId, ...slot.unshared, ...(slot.brought ?? [])].filter(
				(id) => typeof id === 'string'
			)
		)
	];
}

/**
 * @param {RosterSlot} slot
 * @returns {string}
 */
export function formatRosterSlot({
	link,
	accountId,
	wishlistId,
	lensId,
	unshared = [],
	revoked = false,
	brought = [],
	seesClaims = []
}) {
	const fields = [{ key: 'Link', value: String(link) }];
	if (accountId) fields.push({ key: 'Account', value: accountId });
	if (wishlistId) fields.push({ key: 'Wishlist', value: wishlistId });
	if (lensId) fields.push({ key: 'Lens', value: lensId });
	for (const id of new Set(unshared)) fields.push({ key: 'Unshared', value: id });
	if (revoked) fields.push({ key: 'Revoked', value: 'yes' });
	for (const id of new Set(brought)) fields.push({ key: 'Brought', value: id });
	for (const id of new Set(seesClaims)) {
		fields.push({ key: 'Sees claims', value: id });
	}
	return writeRecord({ notes: '', fields }, recognise);
}
