// @ts-check
/**
 * The ✓ lock's one state for this tab (`lock.js`). Screens `enter` their
 * scope as they open; the app shell sends `leave` when a navigation lands
 * outside it, so leaving an Exchange or the Giving tab locks again.
 */

import { untrack } from 'svelte';
import { initialLock, lockReducer, showing } from './lock.js';

let state = $state.raw(initialLock);
/** How many screens have the lock up: two while one replaces another. */
let offers = $state(0);

export const claimsLock = {
	get state() {
		return state;
	},
	/** Whether the giver's own claims show right now. */
	get showing() {
		return showing(state);
	},
	/** Whether the screen has the lock, so the tab bar shows its button. */
	get offered() {
		return offers > 0;
	},
	/** A screen has the lock, until it calls what this returns. */
	offer() {
		offers += 1;
		return () => {
			offers -= 1;
		};
	},
	/** @param {import('./lock.js').LockEvent} event */
	send(event) {
		// Untracked: an effect that sends (a screen's `default`) mustn't
		// re-run because the lock changed.
		const before = untrack(() => state);
		const after = lockReducer(before, event);
		if (JSON.stringify(after) !== JSON.stringify(before)) state = after;
	}
};
