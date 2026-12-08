// @ts-check
/**
 * The giver's own Giving List (Hush ADR 0005 GH #123, S9): where their
 * Maybes live, and later their gift tracker (GH #226). It is theirs, not
 * the service's: they own it, it is in no Workspace, it has no other
 * members, and Hush never shares it. So nothing in it reaches Claims(W),
 * another giver or a giftee, and a Maybe marks nothing as taken.
 *
 * Found like the Wishlist (Hush ADR 0002 GH #125): the List in the owner's
 * own catalog (`GET /entities`) whose description carries `Hush: giving`,
 * remembered per account on this device. Unlike the Wishlist, it is never
 * adopted by name, and one filed under a djibb.com Workspace is never used
 * (that Workspace's members could read it): Hush makes a fresh one instead.
 *
 * No sections: a ListGroup can't be added to an existing List (GH #97), so
 * a row's kind comes from its own lines (`GivingRow`), never its section.
 */

import { hasHushMarker } from '$lib/records/hushMarker.js';
import { formatGivingRow, parseGivingRow } from '$lib/records/givingRow.js';

/** @typedef {import('$lib/records/givingRow.js').GivingRow} GivingRow */

export const GIVING_KIND = 'giving';
/** The name a new Giving List gets, as djibb.com shows it to its owner. */
export const GIVING_NAME = 'Giving';
export const GIVING_NOTE =
	'Kept by Hush (hush.gifts): gifts you’re thinking about. Only you can see this list.';
/** Candidates read at once while searching. */
const BATCH = 4;

/** @param {string} accountId */
const storageKey = (accountId) => `hush:giving:${accountId}`;

/**
 * @param {Pick<Storage, 'setItem'>} storage
 * @param {string} accountId
 * @param {string} listId
 */
export function rememberGivingList(storage, accountId, listId) {
	storage.setItem(storageKey(accountId), listId);
}

/**
 * @typedef {object} FindInput
 * @property {string} accountId
 * @property {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} storage
 * @property {() => Promise<{ id: string, type: string, name: string | null }[]>} catalog
 *   The caller's owned entities.
 * @property {(id: string) => Promise<{ description: string, workspaceId: string | null } | null>} readDescription
 *   `null` when gone or unreadable; throws when djibb can't be reached.
 * @property {(id: string) => boolean} hasLocalWork This device holds
 *   unflushed mutations for the List (its `initList`, say).
 */

/** @param {{ description: string, workspaceId: string | null } | null} read */
const usable = (read) =>
	read !== null && !read.workspaceId && hasHushMarker(read.description, GIVING_KIND);

/**
 * @param {FindInput} input
 * @returns {Promise<string | null>} The Giving List's id, or `null` when the
 *   person has none yet.
 */
export async function findGivingList({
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
			// Offline: its Replicache store already holds a local copy.
			return remembered;
		}
		// Made on this device and not yet on djibb: it 404s until then.
		if (read === null && hasLocalWork(remembered)) return remembered;
		if (usable(read)) return remembered;
		storage.removeItem(storageKey(accountId));
	}

	const lists = (await catalog()).filter((e) => e.type === 'list');
	const ordered = [
		...lists.filter((e) => e.name === GIVING_NAME),
		...lists.filter((e) => e.name !== GIVING_NAME)
	];
	for (let i = 0; i < ordered.length; i += BATCH) {
		const batch = ordered.slice(i, i + BATCH);
		const reads = await Promise.all(batch.map((e) => readDescription(e.id)));
		const at = reads.findIndex(usable);
		if (at !== -1) {
			rememberGivingList(storage, accountId, batch[at].id);
			return batch[at].id;
		}
	}
	return null;
}

/**
 * @typedef {object} GivingEntry One live row of the Giving List.
 * @property {string} id
 * @property {string} name The item's name when it was saved.
 * @property {GivingRow} record With `wishlistId` and `itemId` always set.
 */

/**
 * The Giving List's live rows, oldest first, one per item (a second row
 * for the same item, made on another device, is ignored). Rows that name
 * no item (typed on djibb.com) are skipped. Rows are found by their parent,
 * like Claims rows (GH #206), so sections made on djibb.com don't hide them.
 *
 * @param {Record<string, any>} data The List's key → value store.
 * @param {string} listId
 * @returns {GivingEntry[]}
 */
export function givingRows(data, listId) {
	const groups = new Set([listId]);
	for (const el of Object.values(data)) {
		if (el?.type === 'group' && !el.time_deleted) groups.add(el.id);
	}
	/** @type {(GivingEntry & { at: string })[]} */
	const rows = [];
	for (const el of Object.values(data)) {
		if (!el || el.type !== 'item' || el.time_deleted) continue;
		if (!groups.has(el.parent_element_ref)) continue;
		const record = parseGivingRow(el.description);
		if (!record.wishlistId || !record.itemId) continue;
		rows.push({
			id: el.id,
			name: typeof el.name === 'string' ? el.name : '',
			record,
			at: String(el.time_created ?? '')
		});
	}
	rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
	const seen = new Set();
	return rows
		.filter((r) => {
			const key = `${r.record.wishlistId} ${r.record.itemId}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.map(({ at: _at, ...r }) => r);
}

/**
 * The row for one item, or `null`.
 *
 * @param {GivingEntry[]} rows
 * @param {string} wishlistId
 * @param {string} itemId
 */
export function maybeFor(rows, wishlistId, itemId) {
	return (
		rows.find((r) => r.record.wishlistId === wishlistId && r.record.itemId === itemId) ??
		null
	);
}

/**
 * A new row, ready for `createListItem` on the giver's own List.
 *
 * @param {{ id: string, listId: string, name: string, record: GivingRow, now: Date }} input
 */
export function newGivingItem({ id, listId, name, record, now }) {
	const at = now.toISOString();
	return {
		id,
		type: /** @type {const} */ ('item'),
		name: name.trim(),
		description: formatGivingRow(record),
		parent_element_ref: listId,
		references_entity_id: null,
		time_created: at,
		time_updated: at,
		time_deleted: null,
		value: { target_value: 1, value: 0, unit: '' },
		version: 0
	};
}
