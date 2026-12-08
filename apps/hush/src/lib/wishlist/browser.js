// @ts-check
/**
 * The browser binding of `findWishlist`: the owner's catalog and a one-shot
 * read of a List's description, both over the Bearer token.
 */

import { ownCatalog, readListDescription } from '$lib/api/ownLists.js';
import { localStore } from '$lib/auth/browser.js';
import { unflushedLedger } from '$lib/replicache/ledger.js';
import { findWishlist } from './findWishlist.js';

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
