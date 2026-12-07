// @ts-check
/**
 * `visibleTo`: which derived ids a caller may hold, pure over a snapshot.
 *
 * - **Claims ids** exactly where the planner wants the caller on Claims(W)
 *   (`claimsAudiences`, the one rule for both): a live giver here, W brought
 *   by a live line and shared (S5's live rule), the caller not one of W's
 *   giftees nor anyone this roster ever brought W with (`Brought:`), nor
 *   anyone Claims(W)'s `Giftee:` record names from any Exchange, and
 *   not an owner or admin of W unless they opted in here (`Sees claims:`,
 *   GH #204); never a W filed under a Workspace, or whose rules weren't
 *   read. Keyed by the shared list a giver browses (the lens, when there
 *   is one; else W), with W beside it.
 * - **The caller's own inbox** id, and nobody else's (ADR 0005).
 *
 * Only entities the service owns: an id is handed out only after its
 * owner check passed, so a giver never writes a claim into an entity
 * someone else owns.
 */

import { claimsAudiences } from './plan.js';
import { liveRows, sharedListOf } from './view.js';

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

	/** @param {import('./snapshot.js').DerivedEntity | undefined} d */
	const owned = (d) =>
		d?.entity?.rules.authorized_accounts[serviceAccountId]?.role === 'owner'
			? d.id
			: null;

	// One pass over the roster for every W (not one per line).
	const audiences = claimsAudiences(snapshot);
	/** @type {Record<string, VisibleClaims>} */
	const out = {};
	for (const r of live) {
		const list = sharedListOf(r);
		if (!r.wishlistId || !list) continue;
		if (!audiences.get(r.wishlistId)?.includes(caller)) continue;
		const id = owned(claims[r.wishlistId]);
		if (id) out[list] = { claimsId: id, wishlistId: r.wishlistId };
	}

	return { claims: out, inbox: owned(inboxes[caller]) };
}
