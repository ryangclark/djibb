// @ts-check
/**
 * Pure reads over a snapshot that the planner and the service's answers
 * share: is this List an Exchange, is it open, who organizes it, which
 * slots are live, and what one caller is told about it.
 */

import { hasHushMarker } from '$lib/records/hushMarker.js';

/** @typedef {import('./snapshot.js').Snapshot} Snapshot */

/**
 * The Exchange List's HushMarker kind (`records/exchangeSettings.js`).
 */
export const EXCHANGE_KIND = 'exchange';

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
	return Boolean(
		s.exchange && hasHushMarker(s.exchange.description, EXCHANGE_KIND)
	);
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
 * @typedef {object} ExchangeView
 * @property {string} exchangeId
 * @property {boolean} open
 * @property {boolean} organizer Whether the caller organizes it.
 * @property {string | null} mySlotId The caller's own slot, from the roster.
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
	return {
		exchangeId: s.exchangeId,
		open: isOpen(s),
		organizer,
		mySlotId: s.bindings.find((b) => b.accountId === caller)?.slotId ?? null,
		slots: organizer
			? [...liveSlots(s)]
					.sort()
					.map((slotId) => ({ slotId, joined: bound.has(slotId) }))
			: null
	};
}
