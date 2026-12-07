// @ts-check
/**
 * "Share my list" from the person's own client (S5, issue #133; GH #125):
 *
 * 1. Make the Hush service `admin` on the Wishlist, unless it already is.
 *    Only an owner or admin can; for anyone else (an editor linking a
 *    child's list, say) djibb refuses, the link still goes ahead, and the
 *    service answers `visible: false` until the owner does it.
 * 2. Ask the service to link it: it proves with this person's token that
 *    they can edit the list, records it in the roster, and gives everyone
 *    else in the Exchange `viewer`.
 *
 * Pure over its three effects, so the order and the refusal handling are
 * testable without djibb; `browser.js` binds them.
 */

import { PushRefusedError } from '@djibb/client/oneshot';

/**
 * @typedef {object} ShareDeps
 * @property {(listId: string) => Promise<string | null>} serviceRole The
 *   service's role on the list as this person reads it, or `null`.
 * @property {(listId: string, expectedRole: string | null) => Promise<void>} makeServiceAdmin
 *   `changeMemberRole(a/hush, admin)` on the list, guarded by `expectedRole`.
 * @property {(exchangeId: string, listId: string) => Promise<{ listId: string | null, visible: boolean }>} link
 *   The service's share call.
 */

/**
 * @param {ShareDeps} deps
 * @param {string} exchangeId
 * @param {string} wishlistId
 */
export async function shareMyList(deps, exchangeId, wishlistId) {
	const role = await deps.serviceRole(wishlistId);
	if (role !== 'admin') {
		try {
			await deps.makeServiceAdmin(wishlistId, role);
		} catch (err) {
			// Not allowed to (only the owner or an admin can): link anyway.
			if (!(err instanceof PushRefusedError)) throw err;
		}
	}
	return deps.link(exchangeId, wishlistId);
}
