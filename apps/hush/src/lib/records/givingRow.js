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
 * That is a **Maybe**: one row per item, shown while the giver has no live
 * claim on it. The gift tracker (GH #226) keeps three more kinds of row on
 * the same List, told apart by their lines (`givingRowKind`):
 *
 * - A **claim's stage**: the lines above plus `Claim: i/…` (the claim row in
 *   Claims(W)) and `Stage: bought`. One per claim, so two claims on one
 *   item, or the same item next year, each keep their own.
 * - An **off-list gift**, on no Hush list: `Person:` says whose it is (a
 *   Wishlist `l/…`, or a person row `i/…`), then `Stage:` and the rest.
 *   With no `Stage:` the giver isn't sure about it yet: "Hat?".
 * - A **person**: `Kind: person`, named by the row's `name`; with
 *   `Wishlist:` when they're someone Hush already knows. Their order in the
 *   List is the giver's own order.
 *
 * S9's reader skips the last two (they name no item).
 *
 * No trust rules: only the owner can write their own List.
 */

import { isStage } from '$lib/giving/stages.js';
import { readRecord, writeRecord } from './codec.js';

/** @typedef {import('$lib/giving/stages.js').Stage} Stage */

/**
 * @typedef {object} GivingRow
 * @property {string} notes The giver's own note.
 * @property {string} forName
 * @property {string | null} wishlistId
 * @property {string | null} itemId
 * @property {string | null} exchangeId
 * @property {string} link `''` for none.
 * @property {string} price As typed, `''` for none.
 * @property {string | null} claimId The claim row this keeps the stage of.
 * @property {string | null} personId Whose off-list gift this is.
 * @property {boolean} person This row is a person, not a gift.
 * @property {Stage | null} stage `null`: never set.
 * @property {{ key: string, value: string }[]} extra Recognised lines this
 *   reader can't use (an unknown stage, `Person: ask Joe`, a repeated key), written back
 *   unchanged.
 */

/** @type {Record<string, string>} */
const KEYS = {
	kind: 'Kind',
	for: 'For',
	person: 'Person',
	wishlist: 'Wishlist',
	'item id': 'Item id',
	claim: 'Claim',
	exchange: 'Exchange',
	link: 'Link',
	price: 'Price',
	stage: 'Stage'
};

/** @param {string} key */
const recognise = (key) => KEYS[key.toLowerCase().replace(/\s+/g, ' ')] ?? null;

const LIST_RE = /^l\/[A-Za-z0-9_-]{1,64}$/;
const ITEM_RE = /^i\/[A-Za-z0-9_-]{1,64}$/;
const PERSON_RE = /^[li]\/[A-Za-z0-9_-]{1,64}$/;
/** Lines that hold an id. One that doesn't is the giver's own words. @type {Record<string, RegExp>} */
const IDS = {
	Wishlist: LIST_RE,
	'Item id': ITEM_RE,
	Exchange: LIST_RE,
	Claim: ITEM_RE,
	Person: PERSON_RE
};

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
		claimId: null,
		personId: null,
		person: false,
		stage: null,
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
		const unusable =
			(f.key === 'Stage' && !isStage(f.value.toLowerCase())) ||
			(f.key === 'Kind' && f.value.toLowerCase() !== 'person') ||
			(f.key in IDS && !IDS[f.key].test(f.value));
		if (f.key in first || unusable) extra.push(f);
		else first[f.key] = f.value;
	}
	return {
		notes,
		forName: first.For ?? '',
		wishlistId: first.Wishlist ?? null,
		itemId: first['Item id'] ?? null,
		exchangeId: first.Exchange ?? null,
		link: first.Link ?? '',
		price: first.Price ?? '',
		claimId: first.Claim ?? null,
		personId: first.Person ?? null,
		person: 'Kind' in first,
		stage: /** @type {Stage | null} */ (first.Stage?.toLowerCase() ?? null),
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
	add('Kind', row.person ? 'person' : null);
	add('For', row.forName);
	add('Person', row.personId);
	add('Wishlist', row.wishlistId);
	add('Item id', row.itemId);
	add('Claim', row.claimId);
	add('Exchange', row.exchangeId);
	add('Link', row.link);
	add('Price', row.price);
	add('Stage', row.stage);
	lines.push(...row.extra);
	return writeRecord({ notes: row.notes, fields: lines }, recognise);
}

/**
 * What a row is (see the header), or `null` for one Hush can't place, such
 * as a line typed on djibb.com.
 *
 * @param {GivingRow} row
 * @returns {'maybe' | 'claim' | 'gift' | 'person' | null}
 */
export function givingRowKind(row) {
	if (row.person) return 'person';
	if (row.claimId) return 'claim';
	if (row.wishlistId && row.itemId) return 'maybe';
	if (row.personId) return 'gift';
	return null;
}
