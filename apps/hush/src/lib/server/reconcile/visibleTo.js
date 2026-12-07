// @ts-check
/**
 * `visibleTo`: which derived ids a caller may hold, pure over a snapshot.
 *
 * - **Claims ids** for every *other* participant's Wishlist in the
 *   Exchange, never one the caller is a giftee of (ADR 0003 §Discovery,
 *   GH #112: W's giftees are the accounts bound to the participants who
 *   brought W). Keyed by the shared list a giver browses (the lens, when
 *   there is one; else W), with W beside it, so the client can find the
 *   Claims for the list on screen.
 * - **The caller's own inbox** id, and nobody else's (ADR 0005).
 *
 * Only while the list is shared: the service is `admin` there and a live
 * line that brings it is by an account that is `admin` or `owner` there
 * now (S5's rule). Claims rows copy the list's content, so they need the
 * owner's say just as the list does.
 *
 * Only the roster's lines on live slots count (ADR 0002 GH #112): a caller
 * whose slot was removed gets nothing, and so does a Wishlist only a
 * removed line brought. Only entities the service owns: an id is handed
 * out only after its owner check passed, so a giver never writes a claim
 * into an entity someone else owns. Erring toward privacy, a Wishlist any
 * line of this roster has bound the caller to (live or removed, brought
 * now or as a tombstone) is never handed to them.
 */

import { everBrought } from '$lib/records/rosterSlot.js';
import { canShare, linkerMayShare, liveRows, sharedListOf } from './view.js';

/**
 * @typedef {object} VisibleClaims
 * @property {string} claimsId Claims(W).
 * @property {string} wishlistId W, the master Wishlist (claims point at its items).
 */

/**
 * @typedef {object} Visible
 * @property {Record<string, VisibleClaims>} claims Keyed by the shared list.
 * @property {string | null} inbox
 */

/**
 * @param {import('./snapshot.js').Snapshot} snapshot
 * @param {string} caller The caller's account id (from `whoIs`).
 * @returns {Visible}
 */
export function visibleTo(snapshot, caller) {
	const { claims, inboxes, serviceAccountId } = snapshot;
	const live = liveRows(snapshot);
	if (!live.some((r) => r.accountId === caller)) {
		return { claims: {}, inbox: null };
	}

	/** Lists the caller is (or was, here) a giftee of (GH #205). */
	const own = new Set(
		snapshot.rosterSlots.flatMap((r) =>
			r.accountId === caller ? everBrought(r) : []
		)
	);

	/** @param {import('./snapshot.js').DerivedEntity | undefined} d */
	const owned = (d) =>
		d?.entity?.rules.authorized_accounts[serviceAccountId]?.role === 'owner'
			? d.id
			: null;

	/**
	 * The owner's say (S5's live rule): Claims rows copy W's content, so a
	 * list's Claims are handed out only while the list itself is shared.
	 *
	 * @param {string} list
	 */
	const shared = (list) =>
		canShare(snapshot, list) &&
		live.some(
			(l) =>
				sharedListOf(l) === list && linkerMayShare(snapshot, list, l.accountId)
		);

	/** @type {Record<string, VisibleClaims>} */
	const out = {};
	for (const r of live) {
		const list = sharedListOf(r);
		if (!r.wishlistId || !list || own.has(r.wishlistId) || own.has(list)) {
			continue;
		}
		if (!shared(list)) continue;
		const id = owned(claims[r.wishlistId]);
		if (id) out[list] = { claimsId: id, wishlistId: r.wishlistId };
	}

	return { claims: out, inbox: owned(inboxes[caller]) };
}
