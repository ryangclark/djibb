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
 * would strand that queue and make a duplicate. That one comes back as
 * `unsent`: "unflushed work" is staked before the `initList` is saved, so a
 * reload in between leaves an id that exists nowhere (GH #203). The caller
 * sends the `initList` again, for the same id, if its own copy is empty.
 *
 * Lists filed under a djibb.com Workspace (GH #204): their Workspace's
 * members hold roles Hush can't see, so claims on them can't be kept
 * secret, and the service won't link one. So:
 *
 * - a List is never *adopted* by name while it is filed (a djibb.com
 *   "Wishlist" usually is: djibb.com files new Lists in the person's
 *   Workspace); with no unfiled one, Hush makes a fresh, unfiled Wishlist;
 * - a *marked* Wishlist its owner later filed is still theirs (making a
 *   second one would strand its items): it is returned with `filed: true`,
 *   so My List can say why it can't be shared, and an unfiled marked one
 *   wins over it;
 * - a remembered List that is filed and unmarked is forgotten, and the
 *   search runs again.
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
 * @property {(id: string) => Promise<{ description: string, workspaceId: string | null } | null>} readDescription
 *   A List's description and the Workspace it's filed under, or `null`
 *   when it's gone or unreadable. Throws when djibb can't be reached.
 * @property {(id: string) => boolean} hasLocalWork Whether this device holds
 *   unflushed mutations for the List (its queue hasn't reached djibb).
 */

/**
 * `filed: true` (present only then): a marked Wishlist filed under a
 * djibb.com Workspace, which can't be shared to an Exchange. A djibb List
 * can't leave a Workspace, so My List offers a new, unfiled Wishlist with
 * copies of its items (`copiedItems`).
 *
 * `unsent: true` (present only then): djibb says it isn't there, and this
 * device has unflushed work for it, perhaps its creation.
 *
 * `unchecked: true` (present only then): djibb couldn't be reached, so
 * whether it exists is unknown. Never create it on this answer: over a List
 * that does exist, that shows an empty one until the real one arrives.
 *
 * @typedef {{ id: string, adopt: boolean, filed?: true, unsent?: true, unchecked?: true }} Found
 */

/**
 * @param {string} id
 * @param {boolean} adopt
 * @param {{ workspaceId: string | null } | null} read
 * @returns {Found}
 */
const found = (id, adopt, read) =>
	read?.workspaceId ? { id, adopt, filed: true } : { id, adopt };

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
		/** @type {{ description: string, workspaceId: string | null } | null} */
		let read;
		try {
			read = await readDescription(remembered);
		} catch {
			// Offline: the remembered List is still the best answer, and its
			// Replicache store already holds a local copy.
			return { id: remembered, adopt: false, unchecked: true };
		}
		if (read === null && hasLocalWork(remembered)) {
			return { id: remembered, adopt: false, unsent: true };
		}
		// Filed and unmarked (an earlier adoption of a djibb.com List): not
		// one Hush can use; search again.
		const filedUnmarked =
			read?.workspaceId && !hasHushMarker(read.description, WISHLIST_KIND);
		if (read !== null && !filedUnmarked) {
			return found(remembered, false, read);
		}
		storage.removeItem(storageKey(accountId));
	}

	const lists = (await catalog()).filter((e) => e.type === 'list');
	const named = lists.filter((e) => e.name === WISHLIST_NAME);
	const ordered = [...named, ...lists.filter((e) => e.name !== WISHLIST_NAME)];
	/** A marked Wishlist its owner filed: used only if no unfiled one is marked. */
	/** @type {Found | null} */
	let filedMarked = null;
	/** Unfiled Lists named "Wishlist", in catalog order: adoption candidates. */
	/** @type {string[]} */
	const adoptable = [];
	for (let i = 0; i < ordered.length; i += BATCH) {
		const batch = ordered.slice(i, i + BATCH);
		const reads = await Promise.all(batch.map((e) => readDescription(e.id)));
		for (let j = 0; j < batch.length; j++) {
			const read = reads[j];
			if (!read) continue;
			if (hasHushMarker(read.description, WISHLIST_KIND)) {
				if (!read.workspaceId) {
					rememberWishlist(storage, accountId, batch[j].id);
					return { id: batch[j].id, adopt: false };
				}
				filedMarked ??= found(batch[j].id, false, read);
			} else if (batch[j].name === WISHLIST_NAME && !read.workspaceId) {
				adoptable.push(batch[j].id);
			}
		}
	}
	if (filedMarked) {
		rememberWishlist(storage, accountId, filedMarked.id);
		return filedMarked;
	}
	if (adoptable.length) {
		rememberWishlist(storage, accountId, adoptable[0]);
		return { id: adoptable[0], adopt: true };
	}
	return null;
}
