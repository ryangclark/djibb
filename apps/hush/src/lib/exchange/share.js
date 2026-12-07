// @ts-check
/**
 * "Share my list" from the person's own client (S5, issue #133; GH #125):
 *
 * 1. Ask the service to link the Wishlist. It proves with this person's
 *    token that they can edit it, records it in the roster, and shares it
 *    if it can. Nothing is granted before the link is accepted.
 * 2. Only if the service answers `waitingFor: 'service'` (it isn't `admin`
 *    on the list yet) make it `admin`, then link again so it shares. The
 *    grant reads the service's role first and sends it as `expectedRole`;
 *    on `stale`, or if a read-back doesn't show it, it re-reads and re-sends
 *    once.
 * 3. Only djibb refusing the grant for this person's role (`auth`,
 *    including `owner_protected`) means "only the owner can share it"; any
 *    other failure is an ordinary error.
 *
 * Pure over its effects, so the order and the refusal handling are
 * testable without djibb; `browser.js` binds them.
 */

import { PushRefusedError } from '@djibb/client/oneshot';

/**
 * @typedef {{ listId: string | null, visible: boolean, waitingFor: 'owner' | 'service' | null }} Linked
 */

/**
 * @typedef {object} ShareDeps
 * @property {(exchangeId: string, listId: string) => Promise<Linked>} link
 *   The service's share call.
 * @property {(listId: string) => Promise<string | null>} serviceRole The
 *   service's role on the list as this person reads it, or `null`.
 * @property {(listId: string, expectedRole: string | null) => Promise<void>} makeServiceAdmin
 *   `changeMemberRole(a/hush, admin)` on the list, guarded by `expectedRole`.
 */

/** djibb refused the grant for this person's role. */
const refusedForRole = (/** @type {unknown} */ err) =>
	err instanceof PushRefusedError &&
	err.refusals.some((r) => r.status === 'auth');

const isStale = (/** @type {unknown} */ err) =>
	err instanceof PushRefusedError &&
	err.refusals.some((r) => r.status === 'stale');

/**
 * Make the service `admin`, confirmed by reading back.
 *
 * @param {ShareDeps} deps
 * @param {string} listId
 * @returns {Promise<'admin' | 'refused'>}
 */
async function grantServiceAdmin(deps, listId) {
	for (let sends = 0; ; sends++) {
		const role = await deps.serviceRole(listId);
		if (role === 'admin') return 'admin';
		// One send, and one re-send after a lost race.
		if (sends >= 2) {
			throw new Error('Hush could not be made an admin of the list');
		}
		try {
			await deps.makeServiceAdmin(listId, role);
		} catch (err) {
			if (refusedForRole(err)) return 'refused';
			if (!isStale(err)) throw err;
		}
	}
}

/**
 * @param {ShareDeps} deps
 * @param {string} exchangeId
 * @param {string} wishlistId
 * @returns {Promise<Linked>}
 */
export async function shareMyList(deps, exchangeId, wishlistId) {
	const linked = await deps.link(exchangeId, wishlistId);
	if (linked.waitingFor !== 'service') return linked;
	if ((await grantServiceAdmin(deps, wishlistId)) === 'refused') {
		return { ...linked, waitingFor: 'owner' };
	}
	return deps.link(exchangeId, wishlistId);
}
