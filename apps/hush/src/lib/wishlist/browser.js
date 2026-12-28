// @ts-check
/**
 * The browser binding of `findWishlist` and `saveWishlist`: the owner's
 * catalog and a one-shot read of a List's description, both over the Bearer
 * token, and the mutation that makes a Wishlist.
 */

import { ownCatalog, readListDescription } from '$lib/api/ownLists.js';
import { localStore } from '$lib/auth/browser.js';
import { unflushedLedger } from '$lib/replicache/ledger.js';
import { withHushMarker } from '$lib/records/hushMarker.js';
import { findWishlist, WISHLIST_KIND, WISHLIST_NAME } from './findWishlist.js';
import { saveWishlist } from './saveWishlist.js';

/** @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle */

const WISHLIST_NOTE = 'Kept by Hush (hush.gifts). Edit it there or here.';

/** @param {string} accountId */
export function findMyWishlist(accountId) {
	return findWishlist({
		accountId,
		storage: localStore,
		catalog: ownCatalog,
		readDescription: readListDescription,
		// The unflushed-work ledger (GH #43) is staked before every mutation,
		// a List's `initList` included, and cleared only once the queue has
		// drained, so it is exactly "this device has work djibb hasn't seen".
		hasLocalWork: (id) => unflushedLedger.accountsFor(id).includes(accountId)
	});
}

/**
 * Make `opened`'s List the Wishlist: unfiled and marked.
 *
 * @param {EntityHandle} opened
 */
export function createWishlist(opened) {
	return opened.mutate.initList({
		listId: opened.entityId,
		workspaceId: null,
		name: WISHLIST_NAME,
		description: withHushMarker(WISHLIST_NOTE, WISHLIST_KIND)
	});
}

/**
 * Wait until djibb has the Wishlist. `opened` must stay open meanwhile:
 * that's what sends it.
 *
 * @param {import('./findWishlist.js').Found} found
 * @param {EntityHandle} opened
 */
export function saveMyWishlist(found, opened) {
	return saveWishlist({
		found,
		isEmpty: opened.isEmpty,
		create: () => createWishlist(opened),
		sendNow: opened.sendNow,
		isSaved: async () => (await readListDescription(found.id)) !== null
	});
}
