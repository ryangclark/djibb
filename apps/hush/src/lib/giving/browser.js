// @ts-check
/**
 * The browser binding of `givingList.js`: find the signed-in person's own
 * Giving List in their catalog, and make it the first time they save a
 * Maybe. Never shared with anyone, the Hush service included.
 */

import { newId } from '@djibb/protocol/id';
import { ownCatalog, readListDescription } from '$lib/api/ownLists.js';
import { localStore } from '$lib/auth/browser.js';
import { unflushedLedger } from '$lib/replicache/ledger.js';
import { withHushMarker } from '$lib/records/hushMarker.js';
import {
	findGivingList,
	GIVING_KIND,
	GIVING_NAME,
	GIVING_NOTE,
	rememberGivingList
} from './givingList.js';

/** @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntitySubscriptions} EntitySubscriptions */
/** @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle */

/** @param {string} accountId */
export function findMyGivingList(accountId) {
	return findGivingList({
		accountId,
		storage: localStore,
		catalog: ownCatalog,
		readDescription: readListDescription,
		hasLocalWork: (id) => unflushedLedger.accountsFor(id).includes(accountId)
	});
}

/** One making at a time per tab, so two quick Maybes make one List. */
/** @type {Promise<string> | null} */
let making = null;

/**
 * The Giving List, open; or `null` when there's none and `create` is off.
 * With `create`, it is made: unfiled (`workspaceId: null`), so it has no
 * members but its owner, and marked so every device finds it. The caller
 * releases the handle.
 *
 * @param {EntitySubscriptions} subscriptions
 * @param {string} accountId
 * @param {{ create?: boolean }} [opts]
 * @returns {Promise<EntityHandle | null>}
 */
export async function openGivingList(subscriptions, accountId, { create = false } = {}) {
	if (making) return subscriptions.open(await making);
	const found = await findMyGivingList(accountId);
	if (found) return subscriptions.open(found);
	if (!create) return null;
	if (making) return subscriptions.open(await making);
	const listId = newId('list');
	const handle = subscriptions.open(listId);
	making = (async () => {
		rememberGivingList(localStore, accountId, listId);
		await handle.mutate.initList({
			listId,
			workspaceId: null,
			name: GIVING_NAME,
			description: withHushMarker(GIVING_NOTE, GIVING_KIND)
		});
		return listId;
	})();
	try {
		await making;
	} catch (err) {
		handle.release();
		throw err;
	} finally {
		making = null;
	}
	return handle;
}
