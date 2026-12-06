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
 * @param {string | null | undefined} description
 * @param {string} kind
 */
export function hasHushMarker(description, kind) {
	return readRecord(description, recognise).fields.some(
		(f) => f.value.toLowerCase() === kind.toLowerCase()
	);
}

/**
 * The description with a `Hush: <kind>` line added (if it isn't there yet).
 *
 * @param {string} description
 * @param {string} kind
 */
export function withHushMarker(description, kind) {
	const record = readRecord(description, recognise);
	if (
		!record.fields.some((f) => f.value.toLowerCase() === kind.toLowerCase())
	) {
		record.fields.push({ key: 'Hush', value: kind });
	}
	return writeRecord(record);
}
