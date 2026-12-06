// @ts-check
/**
 * HushMarker: the `Hush: <kind>` line that marks a person's own Lists, so
 * their client can find them in their own catalog (`GET /entities`) on any
 * device (Hush ADR 0002 amendment, GH #125). v1 kinds: `wishlist` (S3);
 * later `maybe`. Client-scoped slots (GH #126) would replace this.
 *
 * The marker says only "Hush made this for its owner". It carries no trust:
 * the catalog already lists only Lists the caller owns.
 */

import { readRecord, writeRecord } from './codec.js';

/** @param {string} key */
const recognise = (key) => (key.toLowerCase() === 'hush' ? 'Hush' : null);

/**
 * True when any line, on its own, is `Hush: <kind>` (any case or spacing).
 * Deliberately looser than the trailing key run: the marker must survive
 * whatever an owner writes around it on djibb.com, or Hush would lose the
 * List and make another.
 *
 * @param {string | null | undefined} description
 * @param {string} kind
 */
export function hasHushMarker(description, kind) {
	const want = kind.toLowerCase();
	return (description ?? '').split(/\r?\n/).some((line) => {
		const m = /^\s*hush\s*:\s*(.*?)\s*$/i.exec(line);
		return m !== null && m[1].toLowerCase() === want;
	});
}

/**
 * The description with a `Hush: <kind>` line added (if it isn't there yet).
 *
 * @param {string} description
 * @param {string} kind
 */
export function withHushMarker(description, kind) {
	if (hasHushMarker(description, kind)) return description;
	const record = readRecord(description, recognise);
	record.fields.push({ key: 'Hush', value: kind });
	return writeRecord(record, recognise);
}
