// @ts-check
/**
 * Finding a person's Wishlist on any device (Hush ADR 0002 amendment,
 * GH #125): it is the List in their own catalog (`GET /entities`, owned
 * Lists only) whose description carries a `Hush: wishlist` line. v1 has one
 * per person. The id is remembered per account on this device so the next
 * open skips the search; sign-out's wipe forgets it.
 *
 * The catalog lists names, not descriptions, so each candidate is read once
 * to check its marker; Lists already named like a Wishlist go first. With
 * no marked List, an unmarked one named "Wishlist" is adopted (the caller
 * re-marks it) before anything new is made.
 *
 * A remembered id is dropped only when djibb says it's gone or not ours
 * (404/403), never for a missing marker, and not even then while this
 * device still has unflushed work for it: a Wishlist created offline (or
 * just before a reload) 404s until its `initList` lands, and dropping it
 * would strand that queue and make a duplicate.
 */

import { hasHushMarker } from '$lib/records/hushMarker.js';

export const WISHLIST_KIND = 'wishlist';
/** The name a new Wishlist gets. The owner can rename it on djibb.com. */
export const WISHLIST_NAME = 'Wishlist';
/** Candidates read at once while searching. */
const BATCH = 4;

/** @param {string} accountId */
const storageKey = (accountId) => `hush:wishlist:${accountId}`;

/**
 * @param {Pick<Storage, 'setItem'>} storage
 * @param {string} accountId
 * @param {string} listId
 */
export function rememberWishlist(storage, accountId, listId) {
	storage.setItem(storageKey(accountId), listId);
}

/**
 * @typedef {object} FindInput
 * @property {string} accountId
 * @property {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} storage
 * @property {() => Promise<{ id: string, type: string, name: string | null }[]>} catalog
 *   The caller's owned entities.
 * @property {(id: string) => Promise<string | null>} readDescription
 *   A List's description, or `null` when it's gone or unreadable. Throws
 *   when djibb can't be reached.
 * @property {(id: string) => boolean} hasLocalWork Whether this device holds
 *   unflushed mutations for the List (its queue hasn't reached djibb).
 */

/** @typedef {{ id: string, adopt: boolean }} Found */

/**
 * @param {FindInput} input
 * @returns {Promise<Found | null>} The Wishlist (`adopt` when it was found
 *   by name and needs its marker), or `null` when the person has none yet.
 */
export async function findWishlist({
	accountId,
	storage,
	catalog,
	readDescription,
	hasLocalWork
}) {
	const remembered = storage.getItem(storageKey(accountId));
	if (remembered) {
		/** @type {string | null} */
		let description;
		try {
			description = await readDescription(remembered);
		} catch {
			// Offline: the remembered List is still the best answer, and its
			// Replicache store already holds a local copy.
			return { id: remembered, adopt: false };
		}
		if (description !== null || hasLocalWork(remembered)) {
			return { id: remembered, adopt: false };
		}
		storage.removeItem(storageKey(accountId));
	}

	const lists = (await catalog()).filter((e) => e.type === 'list');
	const named = lists.filter((e) => e.name === WISHLIST_NAME);
	const ordered = [...named, ...lists.filter((e) => e.name !== WISHLIST_NAME)];
	for (let i = 0; i < ordered.length; i += BATCH) {
		const batch = ordered.slice(i, i + BATCH);
		const descriptions = await Promise.all(
			batch.map((e) => readDescription(e.id))
		);
		const hit = batch.find((_, j) =>
			hasHushMarker(descriptions[j], WISHLIST_KIND)
		);
		if (hit) {
			rememberWishlist(storage, accountId, hit.id);
			return { id: hit.id, adopt: false };
		}
	}
	if (named.length) {
		rememberWishlist(storage, accountId, named[0].id);
		return { id: named[0].id, adopt: true };
	}
	return null;
}
