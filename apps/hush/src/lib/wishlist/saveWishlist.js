// @ts-check
/**
 * Before a Wishlist is shared, djibb has to have it: the Hush service checks
 * with djibb that this person can edit it, and refuses one that hasn't
 * arrived (GH #197). One made offline, or a moment ago, may still be queued
 * on this device, and a queue is only sent while its List is open. So the
 * caller opens it, and this waits until djibb answers with it.
 *
 * Pure over its effects; `browser.js` binds them.
 */

/** djibb doesn't have the Wishlist yet, so it can't be shared. */
export class WishlistNotSavedError extends Error {
	constructor() {
		super('The Wishlist has not reached djibb yet');
		this.name = 'WishlistNotSavedError';
	}
}

/** Long enough for a slow phone connection, short enough to watch. */
export const SAVE_TIMEOUT_MS = 15_000;
const POLL_MS = 500;

/**
 * @param {object} input
 * @param {import('./findWishlist.js').Found} input.found
 * @param {() => Promise<boolean>} input.isEmpty Whether this device's copy
 *   has nothing in it, queued work included.
 * @param {() => Promise<unknown>} input.create Queue its `initList`.
 * @param {() => void} input.sendNow Send the queue without waiting out the
 *   pause after earlier failed sends, so a second try works straight away.
 * @param {() => Promise<boolean>} input.isSaved Whether djibb has it. Throws
 *   when djibb can't be reached.
 * @param {(ms: number) => Promise<void>} [input.sleep]
 * @param {() => number} [input.now]
 * @throws {WishlistNotSavedError}
 */
export async function saveWishlist({
	found,
	isEmpty,
	create,
	sendNow,
	isSaved,
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	now = Date.now
}) {
	// djibb couldn't be asked a moment ago: say so now, don't make them wait.
	if (found.unchecked) throw new WishlistNotSavedError();
	if (!found.unsent) return;
	// Its creation was lost to a reload (GH #203): send it again.
	if (await isEmpty()) await create();
	sendNow();
	const deadline = now() + SAVE_TIMEOUT_MS;
	for (;;) {
		if (await isSaved().catch(() => false)) return;
		if (now() >= deadline) throw new WishlistNotSavedError();
		await sleep(POLL_MS);
	}
}
