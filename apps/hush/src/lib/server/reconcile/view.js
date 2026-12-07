// @ts-check
/**
 * Pure reads over a snapshot that the planner and the service's answers
 * share: is this List an Exchange, is it open, who organizes it, which
 * slots are live, and what one caller is told about it.
 */

import { isExchangeDescription } from '$lib/records/exchangeSettings.js';

/** @typedef {import('./snapshot.js').Snapshot} Snapshot */

/**
 * A role on the Exchange List, or `null` for none.
 *
 * @param {Snapshot} s
 * @param {string} accountId
 */
export function roleOn(s, accountId) {
	return s.exchange?.rules.authorized_accounts[accountId]?.role ?? null;
}

/**
 * Is the List a Hush Exchange the service can read?
 *
 * @param {Snapshot} s
 */
export function isExchange(s) {
	return Boolean(s.exchange && isExchangeDescription(s.exchange.description));
}

/**
 * Open (active): the service is `admin` on the Exchange List (ADR 0002 GH
 * #112). The Organizer's client grants that when it creates the Exchange;
 * closing (a later slice) drops the service to `viewer`.
 *
 * @param {Snapshot} s
 */
export function isOpen(s) {
	return isExchange(s) && roleOn(s, s.serviceAccountId) === 'admin';
}

/**
 * The Organizer or a co-organizer: `owner` or `admin` on the Exchange
 * List, never the service itself.
 *
 * @param {Snapshot} s
 * @param {string} accountId
 */
export function isOrganizer(s, accountId) {
	if (accountId === s.serviceAccountId) return false;
	const role = roleOn(s, accountId);
	return role === 'owner' || role === 'admin';
}

/**
 * The live participant slots: every live item on the Exchange List.
 *
 * @param {Snapshot} s
 * @returns {Set<string>}
 */
export function liveSlots(s) {
	return new Set(s.exchange?.items.map((i) => i.id) ?? []);
}

/**
 * The bindings on live slots. A binding left on a slot the Organizer
 * removed binds nobody: it never blocks that account from joining another
 * slot, never counts as their place, and grants nothing.
 *
 * @param {Snapshot} s
 */
export function liveBindings(s) {
	const live = liveSlots(s);
	return s.bindings.filter((b) => b.accountId && live.has(b.slotId));
}

/**
 * The roster lines on live slots: who is in, and what each brought.
 *
 * @param {Snapshot} s
 */
export function liveRows(s) {
	const live = liveSlots(s);
	return s.rosterSlots.filter((r) => live.has(r.slotId));
}

/**
 * The list a participant shares: their lens when they brought one, else
 * their Wishlist (CONTEXT.md, "Shared list"). `null`: a giver only.
 *
 * @param {{ wishlistId: string | null, lensId: string | null }} line
 * @returns {string | null}
 */
export function sharedListOf(line) {
	return line.lensId ?? line.wishlistId ?? null;
}

/**
 * Can the service grant and revoke `viewer` on this shared list? Only as
 * its `admin`, which the participant's client grants when they link it (GH
 * #125). A list not read into the snapshot counts as no.
 *
 * @param {Snapshot} s
 * @param {string} listId
 */
export function canShare(s, listId) {
	return (
		s.sharedLists[listId]?.rules.authorized_accounts[s.serviceAccountId]
			?.role === 'admin'
	);
}

/**
 * @typedef {object} ExchangeView
 * @property {string} exchangeId
 * @property {boolean} open
 * @property {boolean} organizer Whether the caller organizes it.
 * @property {string | null} mySlotId The caller's own slot, from the roster.
 * @property {{ id: string, visible: boolean } | null} myList The shared list
 *   the caller brought, and whether the others can see it yet (the service
 *   is `admin` on it). `null`: they haven't brought one.
 * @property {{ slotId: string, joined: boolean }[] | null} slots Each live
 *   slot's join status, sorted by slot id; for Organizers only. Never says
 *   *who* joined (an account id), only whether someone did.
 */

/**
 * What one caller is told about an Exchange.
 *
 * @param {Snapshot} s
 * @param {string} caller
 * @returns {ExchangeView}
 */
export function exchangeView(s, caller) {
	const organizer = isOrganizer(s, caller);
	const bound = new Set(
		s.bindings.flatMap((b) => (b.accountId ? [b.slotId] : []))
	);
	const mine = liveBindings(s).find((b) => b.accountId === caller);
	const myListId = mine ? sharedListOf(mine) : null;
	return {
		exchangeId: s.exchangeId,
		open: isOpen(s),
		organizer,
		mySlotId: mine?.slotId ?? null,
		myList: myListId
			? { id: myListId, visible: canShare(s, myListId) }
			: null,
		slots: organizer
			? [...liveSlots(s)]
					.sort()
					.map((slotId) => ({ slotId, joined: bound.has(slotId) }))
			: null
	};
}
