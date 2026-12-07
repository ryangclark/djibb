/**
 * Each person in an Exchange has a colour (GH #200, look E): their card on
 * the grid and the header of their list. It comes from their slot's item id
 * alone, so it is the same on every device and in every session, and it
 * doesn't move when people are added or removed. Two people can share one.
 *
 * The palette is the block colours in app.css's `@theme`.
 */
export const PERSON_PALETTE = /** @type {const} */ ([
	'lilac',
	'teal',
	'sun',
	'coral',
	'sky',
	'mint',
	'pink'
]);

/**
 * FNV-1a over the id's UTF-16 code units: tiny, stable, and spreads
 * nanoid-style ids evenly.
 *
 * @param {string} text
 */
function hash(text) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h;
}

/**
 * The palette name for a slot, e.g. `'teal'`.
 *
 * @param {string} slotId The slot's item id (`i/…`).
 */
export function personColourName(slotId) {
	return PERSON_PALETTE[hash(slotId) % PERSON_PALETTE.length];
}

/**
 * The CSS colour for a slot: `var(--color-teal)`.
 *
 * @param {string} slotId The slot's item id (`i/…`).
 */
export function personColour(slotId) {
	return `var(--color-${personColourName(slotId)})`;
}
