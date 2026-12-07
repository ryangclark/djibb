// @ts-check
/**
 * The browser binding of `findWishlist`: the owner's catalog and a one-shot
 * read of a List's description, both over the Bearer token.
 */

import { pullEntity } from '@djibb/client/oneshot';
import { api, DjibbHttpError } from '$lib/api/client';
import { localStore } from '$lib/auth/browser.js';
import { unflushedLedger } from '$lib/replicache/ledger.js';
import { findWishlist } from './findWishlist.js';

/** @returns {Promise<{ id: string, type: string, name: string | null }[]>} */
async function catalog() {
	const body =
		/** @type {{ entities?: { id: string, type: string, name: string | null }[] }} */ (
			await api.get('/entities')
		);
	return body.entities ?? [];
}

/**
 * A List's description and the Workspace it's filed under.
 *
 * @param {string} id
 * @returns {Promise<{ description: string, workspaceId: string | null } | null>}
 */
async function readDescription(id) {
	try {
		const puts = await pullEntity(api, { entityId: id, profileID: 'hush' });
		const root = puts.find((p) => p.key === id)?.value;
		if (!root) return null;
		return {
			description: typeof root.description === 'string' ? root.description : '',
			workspaceId:
				typeof root.workspace_id === 'string' ? root.workspace_id : null
		};
	} catch (err) {
		// Gone, or no longer ours: not the Wishlist. Anything else (offline,
		// 5xx, 429, an expired sign-in) the caller handles.
		if (
			err instanceof DjibbHttpError &&
			(err.status === 404 || err.status === 403)
		)
			return null;
		throw err;
	}
}

/** @param {string} accountId */
export function findMyWishlist(accountId) {
	return findWishlist({
		accountId,
		storage: localStore,
		catalog,
		readDescription,
		// The unflushed-work ledger (GH #43) is staked before every mutation,
		// a List's `initList` included, and cleared only once the queue has
		// drained, so it is exactly "this device has work djibb hasn't seen".
		hasLocalWork: (id) => unflushedLedger.accountsFor(id).includes(accountId)
	});
}
