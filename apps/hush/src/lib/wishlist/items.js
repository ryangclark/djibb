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

/** @param {ItemFields} a @param {ItemFields} b */
function sameFields(a, b) {
	return formatItemFields(a) === formatItemFields(b);
}

/**
 * What an edit changes: `fields` for `setItemFields`, `quantity` for
 * `setItemQuantity`, each `null` when untouched. A description whose fields
 * didn't change is left exactly as stored, hand edits and all.
 *
 * @param {Row} row
 * @param {Draft} draft
 * @returns {{ fields: { name?: string, description?: string } | null, quantity: Quantity | null }}
 */
export function itemChanges(row, draft) {
	/** @type {{ name?: string, description?: string }} */
	const fields = {};
	const name = draft.name.trim();
	if (name && name !== row.name) fields.name = name;
	if (!sameFields(row.fields, draft.fields))
		fields.description = formatItemFields(draft.fields);

	const sameWant = draft.want.count === row.want.count;
	return {
		fields: Object.keys(fields).length ? fields : null,
		quantity: sameWant ? null : writeWant(row.quantity, draft.want)
	};
}
