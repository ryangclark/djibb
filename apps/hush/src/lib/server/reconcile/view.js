// @ts-check
/**
 * Pure reads over a snapshot that the planner and the service's answers
 * share: is this List an Exchange, is it open, who organizes it, which
 * slots are live, and what one caller is told about it.
 */

import { isExchangeDescription } from '$lib/records/exchangeSettings.js';
import { everBrought } from '$lib/records/rosterSlot.js';
import { parseClaimsHeader } from '$lib/records/claimsHeader.js';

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
 * An account's own role on a shared list, as the snapshot read it.
 *
 * @param {Snapshot} s
 * @param {string} listId
 * @param {string} accountId
 */
export function roleOnList(s, listId, accountId) {
	return (
		s.sharedLists[listId]?.rules.authorized_accounts[accountId]?.role ?? null
	);
}

/**
 * Can the service grant and revoke `viewer` on this shared list at all?
 * Only as its `admin`, which the owner's client grants (GH #125). A list
 * not read into the snapshot counts as no.
 *
 * @param {Snapshot} s
 * @param {string} listId
 */
export function canShare(s, listId) {
	return roleOnList(s, listId, s.serviceAccountId) === 'admin';
}

/**
 * May this link make the list readable? Only when the account that linked
 * it holds `admin` or `owner` on it *now*, read live from the list's rules:
 * the service being `admin` (granted for some other Exchange, perhaps) is
 * not the owner's consent to this one. An editor's link is recorded but
 * shared with nobody; it starts sharing if they are promoted, and stops
 * (and is revoked) if they are demoted.
 *
 * @param {Snapshot} s
 * @param {string} listId
 * @param {string | null} linker
 */
export function linkerMayShare(s, listId, linker) {
	if (!linker) return false;
	const role = roleOnList(s, listId, linker);
	return role === 'owner' || role === 'admin';
}

/**
 * Why a link isn't shared yet, or `null` when it is:
 *
 * - `owner`: the person who linked it can't share it (not `admin` or
 *   `owner`); only the list's owner can.
 * - `service`: the service isn't `admin` on it (or can't read it); the
 *   linker's client can grant that.
 *
 * @param {Snapshot} s
 * @param {string} listId
 * @param {string | null} linker
 * @returns {'owner' | 'service' | null}
 */
export function waitingFor(s, listId, linker) {
	if (!canShare(s, listId)) return 'service';
	if (!linkerMayShare(s, listId, linker)) return 'owner';
	return null;
}

/**
 * A linker's view of their own link.
 *
 * @param {Snapshot} s
 * @param {string} listId
 * @param {string} linker
 */
export function shareState(s, listId, linker) {
	const waiting = waitingFor(s, listId, linker);
	return { id: listId, visible: waiting === null, waitingFor: waiting };
}

/**
 * Does `accountId` hold `viewer` on the list because the service granted
 * it? The most recent entry in the list's role log that could have changed
 * their role must be the service's own `changeMemberRole` to `viewer` for
 * them. Anything else (a human's grant, even a repeat of the same role; a
 * whole-set rewrite; an accepted invitation) means a human set it, and the
 * service leaves it alone.
 *
 * @param {Snapshot} s
 * @param {string} listId
 * @param {string} accountId
 */
export function grantedByService(s, listId, accountId) {
	if (roleOnList(s, listId, accountId) !== 'viewer') return false;
	const log = s.sharedLists[listId]?.roleLog ?? [];
	for (let i = log.length - 1; i >= 0; i--) {
		const e = log[i];
		const touches =
			e.name === 'changeMemberRole' || e.name === 'removeMember'
				? e.target === accountId
				: e.name === 'leaveMember' || e.name === 'acceptInvitation'
					? e.author === accountId
					: true;
		if (!touches) continue;
		return (
			e.author === s.serviceAccountId &&
			e.name === 'changeMemberRole' &&
			e.role === 'viewer'
		);
	}
	return false;
}

/**
 * @typedef {object} ExchangeView
 * @property {string} exchangeId
 * @property {boolean} open
 * @property {boolean} organizer Whether the caller organizes it.
 * @property {string | null} mySlotId The caller's own slot, from the roster.
 * @property {{ id: string, visible: boolean, waitingFor: 'owner' | 'service' | null } | null} myList
 *   The shared list the caller brought, whether the others can see it,
 *   and if not, what it waits for (`waitingFor`). `null`: none brought.
 * @property {{ slotId: string, joined: boolean }[] | null} slots Each live
 *   slot's join status, sorted by slot id; for Organizers only. Never says
 *   *who* joined (an account id), only whether someone did.
 * @property {string[]} seesClaims The lists whose claims the caller opted
 *   in to see here (`Sees claims:` on their own line, GH #204).
 * @property {string[]} giftOf The lists the caller is a giftee of: every
 *   list any line of theirs here has brought, now or ever, and every W
 *   whose Claims records them as a giftee (read in a full reconcile). The
 *   client never offers "See what's claimed" on these.
 * @property {Record<string, 'workspace'>} claimsOff Shared lists brought
 *   here whose claims are off, and why: `workspace`, filed under a
 *   djibb.com Workspace (GH #204). Everyone here is told, so a giver sees
 *   "Claims are off" instead of missing Claim buttons.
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
		myList: myListId ? shareState(s, myListId, caller) : null,
		slots: organizer
			? [...liveSlots(s)]
					.sort()
					.map((slotId) => ({ slotId, joined: bound.has(slotId) }))
			: null,
		seesClaims: mine
			? [...(s.rosterSlots.find((r) => r.slotId === mine.slotId)?.seesClaims ?? [])]
			: [],
		giftOf: [
			...new Set([
				...s.rosterSlots.flatMap((r) =>
					r.accountId === caller ? everBrought(r) : []
				),
				...Object.entries(s.claims).flatMap(([w, c]) =>
					parseClaimsHeader(c.entity?.description).giftees.includes(caller)
						? [w]
						: []
				)
			])
		].sort(),
		claimsOff: Object.fromEntries(
			liveRows(s).flatMap((r) => {
				const list = sharedListOf(r);
				return list && s.sharedLists[list]?.workspaceId
					? [[list, /** @type {const} */ ('workspace')]]
					: [];
			})
		)
	};
}
