// @ts-check
import { CREDENTIAL_KEY } from './tokenStore.js';
import { heartbeatIsFresh } from './peers.js';

/**
 * A tab starts and finds the shared-device marker but no token of its own.
 * Either the browser session ended (wipe what it left), or another tab is
 * still signed in (take its token). Getting this wrong deletes a live
 * person's data, so only positive evidence that nobody is left wipes:
 * a heartbeat stale for minutes, and no answer to a patient probe.
 */

/** A live tab's heartbeat says someone is there: ask for about 3 seconds. */
export const PEER_PROBE_FRESH_MS = [250, 500, 1000, 1500];
/** No heartbeat: one quick check, just in case. */
export const PEER_PROBE_STALE_MS = [250, 500];

/**
 * @param {object} input
 * @param {import('./tokenStore.js').TokenStore} input.tokenStore
 * @param {Pick<Storage, 'getItem' | 'key' | 'length'>} input.local
 * @param {Pick<Storage, 'setItem'>} input.session
 * @param {(timeoutsMs: number[]) => Promise<string | null>} input.askPeers
 * @param {() => Promise<unknown>} input.wipe
 * @param {number} [input.now]
 * @returns {Promise<'none' | 'adopted' | 'deferred' | 'wiped'>}
 *   `deferred`: someone may still be here; nothing was touched, and the
 *   caller should check again once the heartbeat could have gone stale.
 */
export async function settleLeftoverSharedSession({
	tokenStore,
	local,
	session,
	askPeers,
	wipe,
	now = Date.now()
}) {
	if (!tokenStore.hasLeftoverSharedSession()) return 'none';

	const alive = heartbeatIsFresh({ local, now });
	const raw = await askPeers(alive ? PEER_PROBE_FRESH_MS : PEER_PROBE_STALE_MS);
	if (raw) {
		session.setItem(CREDENTIAL_KEY, raw);
		return 'adopted';
	}
	if (alive) return 'deferred';

	await wipe();
	return 'wiped';
}
