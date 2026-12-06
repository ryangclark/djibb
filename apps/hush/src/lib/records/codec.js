// @ts-check
/**
 * The description codec's shared core (Hush ADR 0001). Every Hush record
 * that lives in a djibb `description` (ItemFields today; ClaimRecord,
 * LensLink, ExchangeSettings, Exclusion, Assignment and HushMarker as later
 * slices need them) is free notes followed by a trailing run of
 * `Key: value` lines. This module splits and joins that shape; each record
 * module on top of it says which keys it recognises and what they mean.
 *
 * Reading is tolerant, because djibb.com shows the raw description and
 * anyone can edit it there:
 *
 * - CRLF or LF; blank lines anywhere; spaces around keys, colons and
 *   values; keys in any case.
 * - The trailing run is the longest run of key lines (and blank lines) at
 *   the end, starting at the top of the text or just after a blank line,
 *   that holds at least one recognised key. A key line straight under a
 *   line of notes stays in the notes.
 * - Only recognised keys become fields. A line in the run that merely looks
 *   like a key (`Colour: red`) is moved, verbatim, to the end of the notes,
 *   so nothing is ever lost.
 * - A recognised key with an empty value carries nothing and is dropped.
 *
 * Trust rules (e.g. "`Signed:` counts only if the service wrote it") belong
 * in the record readers built on this, never here and never in the UI.
 */

/**
 * @typedef {object} RawRecord
 * @property {string} notes Free text, trimmed. Never contains `\r`.
 * @property {{ key: string, value: string }[]} fields Recognised key lines,
 *   in order, with canonical keys and trimmed values.
 */

/**
 * Maps a key as written (already trimmed) to its canonical spelling, or
 * `null` when the record doesn't recognise it.
 *
 * @typedef {(key: string) => string | null} Recognise
 */

/**
 * A line shaped like `Key: value`. A recognised key may be followed
 * directly by its value (`Link:https://…`); any other key needs a space or
 * the end of the line after its colon, so `https://…` is not a key.
 */
const KEY_LINE = /^\s*([A-Za-z][A-Za-z0-9 _'-]{0,39}?)\s*:(.*)$/;

/**
 * @param {string} line
 * @param {Recognise} recognise
 * @returns {{ kind: 'blank' } | { kind: 'field', key: string, value: string } | { kind: 'unknown' } | { kind: 'text' }}
 */
function classify(line, recognise) {
	if (line.trim() === '') return { kind: 'blank' };
	const m = KEY_LINE.exec(line);
	if (!m) return { kind: 'text' };
	const canonical = recognise(m[1].trim());
	if (canonical) return { kind: 'field', key: canonical, value: m[2].trim() };
	return m[2] === '' || /^\s/.test(m[2])
		? { kind: 'unknown' }
		: { kind: 'text' };
}

/**
 * Notes as Hush keeps them: LF line ends, no trailing spaces on a line, and
 * no blank lines at either end.
 *
 * @param {string} notes
 */
export function normaliseNotes(notes) {
	return notes
		.split(/\r?\n/)
		.map((l) => l.trimEnd())
		.join('\n')
		.trim();
}

/**
 * Split a description into notes and recognised fields.
 *
 * @param {string | null | undefined} text
 * @param {Recognise} recognise
 * @returns {RawRecord}
 */
export function readRecord(text, recognise) {
	const lines = (text ?? '').split(/\r?\n/);
	const kinds = lines.map((l) => classify(l, recognise));

	// The candidate block: key-shaped and blank lines at the end.
	let blockStart = lines.length;
	while (blockStart > 0 && kinds[blockStart - 1].kind !== 'text')
		blockStart -= 1;

	// The run starts at the earliest key line in the block that sits at the
	// top or under a blank line and has a recognised key at or after it.
	let lastField = -1;
	for (let i = lines.length - 1; i >= blockStart; i -= 1) {
		if (kinds[i].kind === 'field') {
			lastField = i;
			break;
		}
	}
	let start = lines.length;
	if (lastField !== -1) {
		for (let i = blockStart; i <= lastField; i += 1) {
			if (kinds[i].kind === 'blank') continue;
			if (i === 0 || kinds[i - 1].kind === 'blank') {
				start = i;
				break;
			}
		}
	}

	/** @type {RawRecord['fields']} */
	const fields = [];
	/** @type {string[]} */
	const moved = [];
	for (let i = start; i < lines.length; i += 1) {
		const k = kinds[i];
		if (k.kind === 'field') {
			if (k.value !== '') fields.push({ key: k.key, value: k.value });
		} else {
			// Unknown key lines keep their place among each other, blank
			// lines included, so a paragraph break between them survives.
			moved.push(k.kind === 'blank' ? '' : lines[i].trim());
		}
	}

	// Notes keep the blank lines above the run, so the break between the
	// notes and any moved key lines stays as written.
	const notes = normaliseNotes([...lines.slice(0, start), ...moved].join('\n'));
	return { notes, fields };
}

/**
 * Join notes and fields back into a description: notes, a blank line, then
 * one `Key: value` line per field.
 *
 * @param {RawRecord} record
 * @returns {string}
 */
export function writeRecord({ notes, fields }) {
	const keyLines = fields
		.map(({ key, value }) => `${key}: ${value}`)
		.join('\n');
	return [normaliseNotes(notes), keyLines].filter(Boolean).join('\n\n');
}
