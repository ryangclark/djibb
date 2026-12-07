// @ts-check
/**
 * ClaimRecord: a claim row's `description` in Claims(W) (Hush ADR 0003
 * §The shape, GH #90, #95, #114, #118). The row itself carries the rest:
 * `name` is the master Wishlist item id, `references_entity_id` is W, and
 * the Quantity's `value` is how many this giver is getting (0: retracted).
 *
 *     The blue one, from Target.
 *
 *     Exchange: l/…
 *     Sign: on the day
 *     Item: Rain jacket
 *     Item link: https://example.com/jacket
 *     Item price: about $30
 *
 * - The notes are the giver's free note ("similar from Macy's"). A checker
 *   can't edit text, so the whole description lands at creation; changing
 *   the note means retracting and claiming again (GH #90).
 * - `Exchange:` the Exchange the claim was made in. Names are shown only
 *   for claims made in the viewer's own Exchange; the service checks it
 *   against the roster (GH #114).
 * - `Sign:` when an anonymous claim gets signed: `now`, `on the day` or
 *   `never`, chosen at claim time from the Exchange's default (GH #95).
 * - `Signed:` the giver's account, written only by the service (GH #114).
 * - `Item:`, `Item link:`, `Item price:` the snapshot of the item at claim
 *   time, so its claimers can see "Changed since you claimed: was …"
 *   (GH #118). An empty link or price is "none" at claim time.
 *
 * Trust rules: any checker can create a row with any of these lines, so
 * nothing here is vouched for. `Signed:` in particular is only what the
 * row says; the service removes every `Signed:` it didn't write (S7,
 * GH #114, `withSigned`), and the UI never reads a name from it: names
 * come only from the service's reconcile answer (`visible.signed`).
 * This reader keeps only a well-formed Exchange id and account id, the
 * first of a repeated line, and one-line values, so a malformed line
 * carries nothing.
 */

import { readRecord, writeRecord } from './codec.js';

/** @typedef {import('./exchangeSettings.js').Signing} Signing */

/**
 * @typedef {object} ClaimSnapshot The item as the giver saw it when claiming.
 * @property {string} name
 * @property {string} link The main link, or `''` for none.
 * @property {string} price As typed, or `''` for none.
 */

/**
 * @typedef {object} ClaimRecord
 * @property {string} notes The giver's note.
 * @property {string | null} exchangeId
 * @property {Signing | null} sign `null`: not said (reads as the Exchange's default).
 * @property {string | null} signed Unverified: see the trust rules above.
 * @property {ClaimSnapshot | null} snapshot `null` when the row has no `Item:` line.
 * @property {{ key: string, value: string }[]} extra Recognised lines this
 *   record didn't use (a repeated key), written back unchanged.
 */

/** @type {Record<string, string>} */
const KEYS = {
	exchange: 'Exchange',
	sign: 'Sign',
	signed: 'Signed',
	item: 'Item',
	'item link': 'Item link',
	'item price': 'Item price'
};

/** @param {string} key */
const recognise = (key) =>
	KEYS[key.toLowerCase().replace(/\s+/g, ' ')] ?? null;

/** @type {readonly Signing[]} */
const SIGNS = ['now', 'on the day', 'never'];

const LIST_RE = /^l\/[A-Za-z0-9_-]{1,64}$/;
const ACCOUNT_RE = /^a\/[A-Za-z0-9_-]{1,64}$/;

/** One line, trimmed: a value can't span lines. @param {string} v */
const oneLine = (v) => v.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/** @returns {ClaimRecord} */
export function emptyClaimRecord() {
	return {
		notes: '',
		exchangeId: null,
		sign: null,
		signed: null,
		snapshot: null,
		extra: []
	};
}

/**
 * @param {string | null | undefined} description
 * @returns {ClaimRecord}
 */
export function parseClaimRecord(description) {
	const { notes, fields } = readRecord(description, recognise);
	/** @type {Record<string, string>} */
	const first = {};
	/** @type {ClaimRecord['extra']} */
	const extra = [];
	for (const f of fields) {
		if (f.key in first) extra.push(f);
		else first[f.key] = f.value;
	}
	const signText = (first.Sign ?? '').toLowerCase().replace(/\s+/g, ' ');
	return {
		notes,
		exchangeId: LIST_RE.test(first.Exchange ?? '') ? first.Exchange : null,
		sign: SIGNS.includes(/** @type {Signing} */ (signText))
			? /** @type {Signing} */ (signText)
			: null,
		signed: ACCOUNT_RE.test(first.Signed ?? '') ? first.Signed : null,
		snapshot:
			first.Item !== undefined
				? {
						name: first.Item,
						link: first['Item link'] ?? '',
						price: first['Item price'] ?? ''
					}
				: null,
		extra
	};
}

/**
 * Does the row's key run hold any `Signed:` line (well-formed or not)?
 * Only the run counts: a `Signed:` inside the notes is note text, and is
 * never read as a name.
 *
 * @param {string | null | undefined} description
 */
export function hasSignedLine(description) {
	return readRecord(description, recognise).fields.some(
		(f) => f.key === 'Signed'
	);
}

/**
 * The service's one rewrite of a claim's text (S7, GH #114): every
 * `Signed:` line removed, and, with `signer`, one `Signed: <signer>` put
 * after `Sign:` (or `Exchange:`, or first). Every other line is kept as
 * written, in order. Idempotent.
 *
 * @param {string | null | undefined} description
 * @param {string | null} signer
 * @returns {string}
 */
export function withSigned(description, signer) {
	const { notes, fields } = readRecord(description, recognise);
	const kept = fields.filter((f) => f.key !== 'Signed');
	if (signer) {
		let at = 0;
		kept.forEach((f, i) => {
			if (f.key === 'Exchange' || f.key === 'Sign') at = i + 1;
		});
		kept.splice(at, 0, { key: 'Signed', value: oneLine(signer) });
	}
	return writeRecord({ notes, fields: kept }, recognise);
}

/**
 * @param {ClaimRecord} record
 * @returns {string}
 */
export function formatClaimRecord({
	notes,
	exchangeId,
	sign,
	signed,
	snapshot,
	extra = []
}) {
	/** @type {{ key: string, value: string }[]} */
	const lines = [];
	if (exchangeId) lines.push({ key: 'Exchange', value: oneLine(exchangeId) });
	if (sign) lines.push({ key: 'Sign', value: sign });
	if (signed) lines.push({ key: 'Signed', value: oneLine(signed) });
	if (snapshot && oneLine(snapshot.name)) {
		lines.push({ key: 'Item', value: oneLine(snapshot.name) });
		if (oneLine(snapshot.link)) {
			lines.push({ key: 'Item link', value: oneLine(snapshot.link) });
		}
		if (oneLine(snapshot.price)) {
			lines.push({ key: 'Item price', value: oneLine(snapshot.price) });
		}
	}
	lines.push(...extra);
	return writeRecord({ notes, fields: lines }, recognise);
}
