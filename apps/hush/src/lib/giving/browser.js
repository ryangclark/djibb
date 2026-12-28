// @ts-check
/**
 * The browser binding of `givingList.js`: find the signed-in person's own
 * Giving List in their catalog, make it the first time they save a Maybe,
 * and check it's still private to them before every write. Never shared
 * with anyone, the Hush service included.
 */

import { newId } from '@djibb/protocol/id';
import { ownCatalog, readListDescription } from '$lib/api/ownLists.js';
import { localStore } from '$lib/auth/browser.js';
import { unflushedLedger } from '$lib/replicache/ledger.js';
import { withHushMarker } from '$lib/records/hushMarker.js';
import {
	findGivingList,
	forgetGivingList,
	givingLookup,
	GIVING_KIND,
	GIVING_NAME,
	GIVING_NOTE,
	rememberGivingList,
	verifyGivingList
} from './givingList.js';
import { stageSaver } from './stageSaver.js';

/** @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntitySubscriptions} EntitySubscriptions */
/** @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle */

/** @param {string} accountId */
const io = (accountId) => ({
	accountId,
	storage: localStore,
	catalog: ownCatalog,
	readDescription: readListDescription,
	hasLocalWork: (/** @type {string} */ id) =>
		unflushedLedger.accountsFor(id).includes(accountId)
});

/**
 * Making one: unfiled (`workspaceId: null`), so it has no members but its
 * owner, and marked so every device finds it. Held open until its
 * `initList` is queued, then handed to whoever asked.
 *
 * @type {EntitySubscriptions | null}
 */
let makingWith = null;
/** Lists just made, still held open for whoever asked. @type {Map<string, EntityHandle>} */
const made = new Map();

const lookup = givingLookup({
	find: (accountId) => findGivingList(io(accountId)),
	verify: (accountId, listId) => verifyGivingList(io(accountId), listId),
	forget: (accountId) => forgetGivingList(localStore, accountId),
	async make(accountId) {
		if (!makingWith) throw new Error('No subscriptions to make the Giving List with');
		const listId = newId('list');
		const handle = makingWith.open(listId);
		try {
			rememberGivingList(localStore, accountId, listId);
			await handle.mutate.initList({
				listId,
				workspaceId: null,
				name: GIVING_NAME,
				description: withHushMarker(GIVING_NOTE, GIVING_KIND)
			});
		} catch (err) {
			handle.release();
			throw err;
		}
		// Handed to the writer as is, so the store never closes in between.
		made.set(listId, handle);
		return listId;
	}
});

/**
 * The Giving List, open, or `null` when there's none. Never makes one, and
 * remembers "none" for the session, so opening a list doesn't scan the
 * catalog every time. The caller releases the handle.
 *
 * @param {EntitySubscriptions} subscriptions
 * @param {string} accountId
 * @returns {Promise<EntityHandle | null>}
 */
export async function openGivingList(subscriptions, accountId) {
	const id = await lookup.locate(accountId);
	return id ? subscriptions.open(id) : null;
}

/**
 * The Giving List to write a Maybe to, checked private just now: `current`
 * if it still is, else another, else a new one. Throws when it can't be
 * checked (offline). Returns `current` itself when it's still the one;
 * otherwise a new handle, which the caller releases.
 *
 * @param {EntitySubscriptions} subscriptions
 * @param {string} accountId
 * @param {EntityHandle | null} current
 * @returns {Promise<EntityHandle>}
 */
export async function givingListForWrite(subscriptions, accountId, current) {
	makingWith = subscriptions;
	const id = await lookup.forWrite(accountId, current?.entityId ?? null);
	if (current && id === current.entityId) return current;
	const fresh = made.get(id);
	if (fresh) {
		made.delete(id);
		return fresh;
	}
	return subscriptions.open(id);
}

const saver = stageSaver({
	hasUnsent: (id) => unflushedLedger.accountsFor(id).length > 0
});

/**
 * Save a claim's stage on my Giving List, checked private to me just now
 * (`givingListForWrite`). Safe to leave the screen meanwhile (`stageSaver`).
 *
 * @param {EntitySubscriptions} subscriptions
 * @param {string} accountId
 * @param {EntityHandle | null} current The caller's own handle; it keeps it.
 * @param {import('./givingList.js').StagedClaim} claim
 * @param {import('./stages.js').Stage | null} stage `null` clears it.
 * @returns {Promise<{ listId: string, before: import('./stages.js').Stage | null }>}
 */
export function saveClaimStage(subscriptions, accountId, current, claim, stage) {
	const hold = current ? subscriptions.open(current.entityId) : null;
	return saver.save(
		async () => {
			try {
				const list = await givingListForWrite(subscriptions, accountId, hold);
				if (list !== hold) hold?.release();
				return list;
			} catch (err) {
				hold?.release();
				throw err;
			}
		},
		claim,
		stage
	);
}
