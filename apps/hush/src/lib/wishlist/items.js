// @ts-check
/**
 * My List's rows, read from the Wishlist's live store, and the writes an
 * edit turns into. Pure: the screen hands in the store and calls the
 * mutators with what comes back.
 */

import { parseItemFields, formatItemFields } from '$lib/records/itemFields.js';
import {
	readWant,
	writeWant,
	isReceived,
	newQuantity
} from '$lib/records/wantCount.js';

/** @typedef {import('$lib/records/itemFields.js').ItemFields} ItemFields */
/** @typedef {import('$lib/records/wantCount.js').Want} Want */
/** @typedef {import('@djibb/protocol/list').Quantity} Quantity */

/**
 * @typedef {object} Row
 * @property {string} id
 * @property {string} name
 * @property {string} description As stored, so an unedited one is never rewritten.
 * @property {ItemFields} fields
 * @property {Want} want
 * @property {Quantity} quantity
 * @property {boolean} received The owner's taken mark.
 */

/**
 * @typedef {object} Draft What the item sheet edits.
 * @property {string} name
 * @property {ItemFields} fields
 * @property {Want} want
 */

/**
 * Live items in list order. Sections (made on djibb.com) are walked in
 * place; Hush shows one flat list.
 *
 * @param {Record<string, any>} data The entity's key → value store.
 * @param {string} listId
 * @returns {Row[]}
 */
export function wishlistRows(data, listId) {
	/** @type {Row[]} */
	const rows = [];
	const seen = new Set();
	/** @param {string[] | undefined} refs */
	const walk = (refs) => {
		for (const ref of refs ?? []) {
			const el = data[ref];
			if (!el || el.time_deleted || seen.has(ref)) continue;
			seen.add(ref);
			if (el.type === 'group') walk(el.child_element_refs);
			else if (el.type === 'item' && el.value) {
				rows.push({
					id: el.id,
					name: el.name,
					description: el.description ?? '',
					fields: parseItemFields(el.description),
					want: readWant(el.value),
					quantity: el.value,
					received: isReceived(el.value)
				});
			}
		}
	};
	walk(data[listId]?.child_element_refs);
	return rows;
}

/**
 * A new Wishlist item, ready for `createListItem`. Times are ISO strings so
 * the mutation args stay plain JSON; the item schema reads them as dates.
 *
 * @param {{ id: string, listId: string, now: Date } & Draft} input
 */
export function newWishlistItem({ id, listId, name, fields, want, now }) {
	const at = now.toISOString();
	return {
		id,
		type: /** @type {const} */ ('item'),
		name: name.trim(),
		description: formatItemFields(fields),
		parent_element_ref: listId,
		references_entity_id: null,
		time_created: at,
		time_updated: at,
		time_deleted: null,
		value: writeWant(newQuantity(), want),
		version: 0
	};
}

/**
 * Copies of a Wishlist's items for a new Wishlist, ready for
 * `createListItem`, in the same order: the same name, description (notes,
 * links, price, hand edits and all) and Quantity (want-count and received
 * mark), under fresh ids. Used to start a new Hush Wishlist when the old
 * one is filed in a djibb.com Workspace (GH #204); the old one is left as
 * it is.
 *
 * @param {Row[]} rows
 * @param {{ listId: string, makeId: () => string, now: Date }} input
 */
export function copiedItems(rows, { listId, makeId, now }) {
	const at = now.toISOString();
	return rows.map((row) => ({
		id: makeId(),
		type: /** @type {const} */ ('item'),
		name: row.name,
		description: row.description,
		parent_element_ref: listId,
		references_entity_id: null,
		time_created: at,
		time_updated: at,
		time_deleted: null,
		value: { ...row.quantity },
		version: 0
	}));
}

/** @param {ItemFields} a @param {ItemFields} b */
function sameFields(a, b) {
	return formatItemFields(a) === formatItemFields(b);
}

/**
 * @typedef {object} Changes One guarded `setItemFields` write.
 * @property {{ name?: string, description?: string, value?: Quantity }} fields
 *   Only what the edit changed.
 * @property {{ name?: string, description?: string, value?: Quantity }} expected
 *   Those same keys as they were when the sheet opened: the server's
 *   compare-and-set, so a change made elsewhere meanwhile is never reverted.
 */

/**
 * What an edit changes, diffed against the row as it was when the sheet
 * opened (not as it is now), or `null` for nothing. A description whose
 * fields didn't change is left exactly as stored, hand edits and all.
 *
 * @param {Row} opened The row snapshot taken when the sheet opened.
 * @param {Draft} draft
 * @returns {Changes | null}
 */
export function itemChanges(opened, draft) {
	/** @type {Changes} */
	const out = { fields: {}, expected: {} };
	const name = draft.name.trim();
	if (name && name !== opened.name.trim()) {
		out.fields.name = name;
		out.expected.name = opened.name;
	}
	if (!sameFields(opened.fields, draft.fields)) {
		out.fields.description = formatItemFields(draft.fields);
		out.expected.description = opened.description;
	}
	if (draft.want.count !== opened.want.count) {
		out.fields.value = writeWant(opened.quantity, draft.want);
		out.expected.value = opened.quantity;
	}
	return Object.keys(out.fields).length ? out : null;
}

/**
 * Whether a field this edit writes has changed elsewhere since the sheet
 * opened (or the item is gone). The screen says so instead of writing; the
 * `expected` guard covers the race the screen can't see.
 *
 * @param {Row | null} live The row as it is now.
 * @param {Changes} changes
 */
export function editConflict(live, changes) {
	if (!live) return true;
	/** @type {Record<string, unknown>} */
	const now = {
		name: live.name,
		description: live.description,
		value: live.quantity
	};
	return Object.entries(changes.expected).some(
		([k, v]) => JSON.stringify(now[k]) !== JSON.stringify(v)
	);
}
