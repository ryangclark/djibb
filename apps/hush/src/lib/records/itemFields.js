// @ts-check
/**
 * ItemFields: a Wishlist item's notes, links and price, kept in the item's
 * `description` (Hush ADR 0001). The item's name is its plain `name`, and
 * its want-count is its Quantity (`wantCount.js`), never a description line.
 *
 *     Size M, any colour but orange.
 *
 *     Link: https://example.com/scarf
 *     Link: https://example.org/scarf
 *     Price: about $30
 *
 * `Link:` may repeat; the first is the main link. `Price:` is free text,
 * shown as typed. Suggestions use the same shape.
 *
 * ItemFields has no trust rules: whoever can edit the item can write any of
 * it. Records that do have them (ClaimRecord's `Signed:`) apply them in
 * their own reader, never in the UI.
 */

import { readRecord, writeRecord } from './codec.js';

/**
 * @typedef {object} ItemFields
 * @property {string} notes Free text: size, colour, anything.
 * @property {string[]} links In order; the first is the main link.
 * @property {string} price As typed, or `''` for none.
 * @property {{ key: string, value: string }[]} [extra] Recognised lines this
 *   record didn't use (a second `Price:`), written back unchanged so a hand
 *   edit is never lost.
 */

/** @type {Record<string, string>} */
const KEYS = { link: 'Link', price: 'Price' };

/** @param {string} key */
const recognise = (key) => KEYS[key.toLowerCase()] ?? null;

/** @returns {ItemFields} */
export function emptyItemFields() {
	return { notes: '', links: [], price: '', extra: [] };
}

/**
 * @param {string | null | undefined} description
 * @returns {ItemFields}
 */
export function parseItemFields(description) {
	const { notes, fields } = readRecord(description, recognise);
	const out = emptyItemFields();
	out.notes = notes;
	let havePrice = false;
	for (const f of fields) {
		if (f.key === 'Link') out.links.push(f.value);
		else if (f.key === 'Price' && !havePrice) {
			out.price = f.value;
			havePrice = true;
		} else out.extra?.push(f);
	}
	return out;
}

/** One line, trimmed: a value can't span lines. @param {string} v */
const oneLine = (v) => v.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/**
 * @param {ItemFields} fields
 * @returns {string}
 */
export function formatItemFields({ notes, links, price, extra = [] }) {
	const lines = [
		...links
			.map(oneLine)
			.filter(Boolean)
			.map((value) => ({ key: 'Link', value })),
		...(oneLine(price) ? [{ key: 'Price', value: oneLine(price) }] : []),
		...extra
	];
	return writeRecord({ notes, fields: lines }, recognise);
}
