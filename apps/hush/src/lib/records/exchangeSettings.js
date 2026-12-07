// @ts-check
/**
 * ExchangeSettings: an Exchange's settings, kept in its Exchange List's
 * `description` until djibb has a List `meta` mutator (GH #105; Hush ADR
 * 0002 §Consequences, GH #125).
 *
 *     Under $40 please.
 *
 *     Date: 2027-03-14
 *     Time zone: America/Denver
 *     Mode: open
 *     Signing: now
 *     Organizer: Ryan
 *     Hush: exchange
 *
 * - `Date:` the occasion, an ISO calendar date. The Exchange's year is this
 *   date's year; the List's name is the lasting name, without a year.
 * - `Time zone:` an IANA zone the Organizer sets; "on the day" uses it.
 * - `Mode:` `open` (everyone gives to anyone) or `assigned` (names drawn).
 * - `Signing:` the default for new claims, `now`, `on the day` or `never`
 *   (Hush ADR 0003, GH #95).
 * - `Organizer:` the name the join page shows before sign-in (GH #117). The
 *   service can't look up another account's name, so the Organizer's
 *   client writes it here.
 * - `Hush: exchange` is the HushMarker line, kept so the Exchanges tab can
 *   find the List (GH #125).
 *
 * Trust rules (in this reader, never in the UI):
 *
 * - Only the owner and co-organizers can change these: participants are
 *   `viewer`s, below djibb's edit gate. Anyone who can edit can still type
 *   anything on djibb.com, so a value Hush can't use reads as its safe
 *   default (no date, no time zone, open, the mode's signing default),
 *   never as an error.
 * - Each value is one line, so no field can smuggle in another.
 */

import { readRecord, writeRecord } from './codec.js';

/** @typedef {'open' | 'assigned'} ExchangeMode */
/** @typedef {'now' | 'on the day' | 'never'} Signing */

/**
 * @typedef {object} ExchangeSettings
 * @property {string} notes
 * @property {string | null} date `YYYY-MM-DD`, or `null` for none.
 * @property {string | null} timeZone An IANA zone, or `null` for none.
 * @property {ExchangeMode} mode
 * @property {Signing} signing
 * @property {string} organizer The Organizer's name as the join page shows it.
 * @property {{ key: string, value: string }[]} extra Recognised lines this
 *   record didn't use (the `Hush:` marker, a repeated key), written back
 *   unchanged.
 */

/** The longest Organizer name kept. */
export const ORGANIZER_MAX = 40;

/** @type {readonly ExchangeMode[]} */
export const MODES = ['open', 'assigned'];
/** @type {readonly Signing[]} */
export const SIGNINGS = ['now', 'on the day', 'never'];

/** @type {Record<string, string>} */
const KEYS = {
	date: 'Date',
	'time zone': 'Time zone',
	mode: 'Mode',
	signing: 'Signing',
	organizer: 'Organizer',
	hush: 'Hush'
};

/** @param {string} key */
const recognise = (key) => KEYS[key.toLowerCase().replace(/\s+/g, ' ')] ?? null;

/**
 * The signing default for a mode: assigned Exchanges sign on the day, so a
 * named claim can't give the draw away before the occasion (ADR 0003, GH
 * #95); open ones sign now, as the family spreadsheet did.
 *
 * @param {ExchangeMode} mode
 * @returns {Signing}
 */
export function defaultSigning(mode) {
	return mode === 'assigned' ? 'on the day' : 'now';
}

/** @param {string} value */
function readDate(value) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!m) return null;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const at = new Date(Date.UTC(y, mo - 1, d));
	return at.getUTCFullYear() === y &&
		at.getUTCMonth() === mo - 1 &&
		at.getUTCDate() === d
		? value
		: null;
}

/** @param {string} value */
export function isTimeZone(value) {
	if (!value || (!value.includes('/') && value !== 'UTC')) return false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: value });
		return true;
	} catch {
		return false;
	}
}

/** One line, trimmed: a value can't span lines. @param {string} v */
const oneLine = (v) => v.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/**
 * @param {string | null | undefined} description
 * @returns {ExchangeSettings}
 */
export function parseExchangeSettings(description) {
	const { notes, fields } = readRecord(description, recognise);
	/** @type {Record<string, string>} */
	const first = {};
	/** @type {ExchangeSettings['extra']} */
	const extra = [];
	for (const f of fields) {
		if (f.key === 'Hush' || f.key in first) extra.push(f);
		else first[f.key] = f.value;
	}
	const modeText = (first.Mode ?? '').toLowerCase();
	const mode = /** @type {ExchangeMode} */ (
		MODES.includes(/** @type {ExchangeMode} */ (modeText)) ? modeText : 'open'
	);
	const signingText = (first.Signing ?? '').toLowerCase().replace(/\s+/g, ' ');
	const signing = SIGNINGS.includes(/** @type {Signing} */ (signingText))
		? /** @type {Signing} */ (signingText)
		: defaultSigning(mode);
	const zone = first['Time zone'] ?? '';
	return {
		notes,
		date: first.Date ? readDate(first.Date) : null,
		timeZone: isTimeZone(zone) ? zone : null,
		mode,
		signing,
		organizer: oneLine(first.Organizer ?? '').slice(0, ORGANIZER_MAX),
		extra
	};
}

/**
 * The description for these settings, always with the `Hush: exchange`
 * marker (added once, if `extra` doesn't carry it already).
 *
 * @param {ExchangeSettings} settings
 * @returns {string}
 */
export function formatExchangeSettings({
	notes,
	date,
	timeZone,
	mode,
	signing,
	organizer,
	extra = []
}) {
	const lines = [];
	if (date) lines.push({ key: 'Date', value: oneLine(date) });
	if (timeZone) lines.push({ key: 'Time zone', value: oneLine(timeZone) });
	lines.push({ key: 'Mode', value: mode });
	lines.push({ key: 'Signing', value: signing });
	const name = oneLine(organizer).slice(0, ORGANIZER_MAX);
	if (name) lines.push({ key: 'Organizer', value: name });
	const marked = extra.some(
		(f) => f.key === 'Hush' && f.value.toLowerCase() === 'exchange'
	);
	lines.push(...extra);
	if (!marked) lines.push({ key: 'Hush', value: 'exchange' });
	return writeRecord({ notes, fields: lines }, recognise);
}

/**
 * Is this an Exchange List's description? Only a `Hush: exchange` line in
 * the record's trailing key run counts, never one quoted in the notes, so
 * pasting the line into a List's notes doesn't make it an Exchange. Stricter
 * than `hasHushMarker` on purpose: the service decides what it administers
 * from this.
 *
 * @param {string | null | undefined} description
 */
export function isExchangeDescription(description) {
	return readRecord(description, recognise).fields.some(
		(f) => f.key === 'Hush' && f.value.toLowerCase() === 'exchange'
	);
}

/**
 * How an Exchange is titled on screen: its lasting name, then its year
 * ("Test Birthday · 2027"). The year is data, never part of the name.
 *
 * @param {string} name
 * @param {Pick<ExchangeSettings, 'date'>} settings
 */
export function exchangeTitle(name, { date }) {
	return date ? `${name} · ${date.slice(0, 4)}` : name;
}
