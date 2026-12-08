// @ts-check
/**
 * What the claim sheet says (GH #90, #118, #208; the ✓ lock, S9). With
 * the lock off ("locked") the sheet reads the same whether the item is
 * already yours, one of your Maybes, or neither: no "You’re already
 * getting this", no "It’s one of your Maybes", one button label, and the
 * Maybe offer always there (saving one twice is harmless). Only what
 * everyone sees on the list ("Already taken") shows. In its place, a
 * constant reminder to check the lock before claiming again.
 */

/**
 * @typedef {object} ClaimSheetCopy
 * @property {{ tone: 'ink' | 'warn', text: string } | null} status
 * @property {boolean} maybeNote Say "It’s one of your Maybes."
 * @property {boolean} lockNote Say the claims are hidden; check the lock.
 * @property {string} button The Claim button's label.
 * @property {boolean} offerMaybe Offer "Save as a Maybe".
 */

/**
 * @param {{ locked: boolean, yours: number, addsToYours: boolean, taken: boolean, maybe: boolean }} s
 *   `yours`: how many you're getting in live claims.
 * @returns {ClaimSheetCopy}
 */
export function claimSheetCopy({ locked, yours, addsToYours, taken, maybe }) {
	const takenNote = taken
		? { tone: /** @type {const} */ ('warn'), text: 'Already taken. Claim anyway if you’ve already got one.' }
		: null;
	if (locked) {
		return { status: takenNote, maybeNote: false, lockNote: true, button: 'Claim', offerMaybe: true };
	}
	if (yours > 0) {
		return {
			status: {
				tone: 'ink',
				text: `You’re already getting ${yours > 1 ? yours : 'this'}. ${
					addsToYours ? 'Claiming again adds to yours.' : 'This one will be a separate claim.'
				}`
			},
			maybeNote: false,
			lockNote: false,
			button: 'Claim another',
			offerMaybe: false
		};
	}
	return {
		status: takenNote,
		maybeNote: maybe,
		lockNote: false,
		button: taken ? 'Claim anyway' : 'Claim',
		offerMaybe: !maybe
	};
}

/** The lock reminder the sheet shows while your claims are hidden. */
export const LOCKED_SHEET_NOTE =
	'Your claims are hidden right now. If you might have claimed this already, close this and hold the lock to check.';
