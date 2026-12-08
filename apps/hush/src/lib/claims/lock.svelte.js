// @ts-check
/**
 * The ✓ lock's one state for this tab (`lock.js`). Screens `enter` their
 * scope as they open; the app shell sends `leave` when a navigation lands
 * outside it, so leaving an Exchange or the Giving tab locks again.
 */

import { untrack } from 'svelte';
import { initialLock, lockReducer, showing } from './lock.js';

let state = $state.raw(initialLock);

export const claimsLock = {
	get state() {
		return state;
	},
	/** Whether the giver's own claims show right now. */
	get showing() {
		return showing(state);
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
