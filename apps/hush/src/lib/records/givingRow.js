// @ts-check
/**
 * GivingRow: one row of a giver's own Giving List (Hush ADR 0005 GH #123,
 * S9): a gift they're thinking about for someone, kept where only they can
 * read it. The row's `name` is the item's name as it was when saved; its
 * description is the giver's own note, then:
 *
 *     Ask Joe which size
 *
 *     For: Aunt May
 *     Wishlist: l/…
 *     Item id: i/…
 *     Exchange: l/…
 *     Link: https://example.com/scarf
 *     Price: about $30
 *
 * - `For:` the person's name in the Exchange it was saved from.
 * - `Wishlist:` and `Item id:` the master Wishlist item it's about: what
 *   matches it to the giver's claims (Claims(W)'s rows name the same item).
 * - `Exchange:` where it was saved, so "Claim" opens their list there.
 * - `Link:` and `Price:` a snapshot, so the Giving tab can show and total it
 *   even when the list can't be read.
 *
 * One row per item. While the giver has no claim on that item it reads as a
 * **Maybe**; once they claim it, the same row is that claim's private
 * companion. The gift tracker (GH #226) adds a `Stage:` line here (kept,
 * in place, by every reader from this one on) and uses the notes as the
 * private per-gift note; nothing else changes, so it needs no migration.
 *
 * No trust rules: only the owner can write their own List.
 */

import { readRecord, writeRecord } from './codec.js';

/**
 * @typedef {object} GivingRow
 * @property {string} notes The giver's own note.
 * @property {string} forName
 * @property {string | null} wishlistId
 * @property {string | null} itemId
 * @property {string | null} exchangeId
 * @property {string} link `''` for none.
 * @property {string} price As typed, `''` for none.
 * @property {{ key: string, value: string }[]} extra Recognised lines this
 *   reader doesn't use (a `Stage:`, a repeated key), written back unchanged.
 */

/** @type {Record<string, string>} */
const KEYS = {
	for: 'For',
	wishlist: 'Wishlist',
	'item id': 'Item id',
	exchange: 'Exchange',
	link: 'Link',
	price: 'Price',
	// Reserved for the gift tracker (GH #226): kept, not read, today.
	stage: 'Stage'
};

/** @param {string} key */
const recognise = (key) => KEYS[key.toLowerCase().replace(/\s+/g, ' ')] ?? null;

const LIST_RE = /^l\/[A-Za-z0-9_-]{1,64}$/;
const ITEM_RE = /^i\/[A-Za-z0-9_-]{1,64}$/;

/** One line, trimmed. @param {string} v */
const oneLine = (v) => v.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/** @returns {GivingRow} */
export function emptyGivingRow() {
	return {
		notes: '',
		forName: '',
		wishlistId: null,
		itemId: null,
		exchangeId: null,
		link: '',
		price: '',
		extra: []
	};
}

/**
 * @param {string | null | undefined} description
 * @returns {GivingRow}
 */
export function parseGivingRow(description) {
	const { notes, fields } = readRecord(description, recognise);
	/** @type {Record<string, string>} */
	const first = {};
	/** @type {GivingRow['extra']} */
	const extra = [];
	for (const f of fields) {
		if (f.key in first || f.key === 'Stage') extra.push(f);
		else first[f.key] = f.value;
	}
	/** @param {string | undefined} v @param {RegExp} re */
	const id = (v, re) => (v && re.test(v) ? v : null);
	return {
		notes,
		forName: first.For ?? '',
		wishlistId: id(first.Wishlist, LIST_RE),
		itemId: id(first['Item id'], ITEM_RE),
		exchangeId: id(first.Exchange, LIST_RE),
		link: first.Link ?? '',
		price: first.Price ?? '',
		extra
	};
}

/**
 * @param {GivingRow} row
 * @returns {string}
 */
export function formatGivingRow(row) {
	/** @type {{ key: string, value: string }[]} */
	const lines = [];
	/** @param {string} key @param {string | null} value */
	const add = (key, value) => {
		const v = oneLine(value ?? '');
		if (v) lines.push({ key, value: v });
	};
	add('For', row.forName);
	add('Wishlist', row.wishlistId);
	add('Item id', row.itemId);
	add('Exchange', row.exchangeId);
	add('Link', row.link);
	add('Price', row.price);
	lines.push(...row.extra);
	return writeRecord({ notes: row.notes, fields: lines }, recognise);
}
