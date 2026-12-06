// @ts-check
import { CREDENTIAL_KEY } from './tokenStore.js';

/**
 * How Hush tabs in one browser keep each other in step. A shared-device
 * token lives in one tab's `sessionStorage`, which no other tab can read
 * and which raises no `storage` event, so tabs talk over a
 * `BroadcastChannel`:
 *
 * - `signed-out`: every tab drops its own token and session store, then
 *   leaves. Without that a peer would reload straight back in, and keep
 *   handing its token to new tabs.
 * - `signed-in`: the tab that asked for an emailed link learns that the
 *   link was opened in another tab, and gets the token if it's a
 *   shared-device one.
 * - `who-has-shared` / `shared-credential`: a new tab asks for the shared
 *   token instead of mistaking itself for a fresh browser session.
 *
 * Live shared-device tabs also keep a heartbeat in `localStorage`, so a
 * new tab can tell "the browser session ended" (no heartbeat for minutes)
 * from "a tab is alive but slow to answer" (fresh heartbeat).
 */

export const CHANNEL = 'hush.auth';
export const HEARTBEAT_KEY = 'hush.sharedHeartbeat';
export const HEARTBEAT_INTERVAL_MS = 10_000;
/**
 * Chrome throttles timers in long-hidden tabs to about once a minute, so a
 * live background tab can go ~60s between beats. Stale is well past that.
 */
export const HEARTBEAT_STALE_MS = 150_000;

/**
 * @typedef {{ type: 'signed-out' }
 *   | { type: 'signed-in', raw: string | null }
 *   | { type: 'who-has-shared' }
 *   | { type: 'shared-credential', raw: string }} PeerMessage
 */

/**
 * @typedef {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} KeyValueStorage
 */

/**
 * @param {object} input
 * @param {KeyValueStorage} input.local
 * @param {KeyValueStorage & Pick<Storage, 'clear'>} input.session This tab's own.
 * @param {string} [input.channelName]
 * @param {(name: string) => BroadcastChannel} [input.makeChannel]
 */
export function createPeers({
	local,
	session,
	channelName = CHANNEL,
	makeChannel = (name) => new BroadcastChannel(name)
}) {
	const available = () => typeof BroadcastChannel !== 'undefined';

	/** @param {PeerMessage} message */
	function post(message) {
		if (!available()) return;
		const channel = makeChannel(channelName);
		channel.postMessage(message);
		channel.close();
	}

	return {
		announceSignOut() {
			post({ type: 'signed-out' });
		},

		/**
		 * @param {import('./tokenStore.js').StoredCredential} credential
		 */
		announceSignIn(credential) {
			post({
				type: 'signed-in',
				raw: credential.sharedDevice ? JSON.stringify(credential) : null
			});
		},

		/**
		 * Ask open tabs for the shared token, re-asking in rounds so a tab
		 * that is throttled or busy still gets a chance to answer.
		 *
		 * @param {{ timeoutsMs?: number[] }} [opts] one entry per round
		 * @returns {Promise<string | null>} the raw stored credential
		 */
		askForSharedCredential({ timeoutsMs = [250] } = {}) {
			if (!available()) return Promise.resolve(null);
			return new Promise((resolve) => {
				const channel = makeChannel(channelName);
				/** @type {ReturnType<typeof setTimeout> | undefined} */
				let timer;
				let round = 0;
				const done = (/** @type {string | null} */ value) => {
					clearTimeout(timer);
					channel.close();
					resolve(value);
				};
				channel.onmessage = (event) => {
					/** @type {PeerMessage} */
					const message = event.data;
					if (message?.type === 'shared-credential') done(message.raw);
				};
				const ask = () => {
					if (round >= timeoutsMs.length) return done(null);
					channel.postMessage(/** @type {PeerMessage} */ ({ type: 'who-has-shared' }));
					timer = setTimeout(ask, timeoutsMs[round++]);
				};
				ask();
			});
		},

		/**
		 * Answer and obey other tabs for as long as this one is open.
		 *
		 * @param {{ onSignedOut: () => void, onSignedIn?: () => void }} handlers
		 * @returns {() => void} stop listening
		 */
		listen({ onSignedOut, onSignedIn }) {
			if (!available()) return () => {};
			const channel = makeChannel(channelName);
			channel.onmessage = (event) => {
				/** @type {PeerMessage} */
				const message = event.data;
				if (message?.type === 'signed-out') {
					// Drop this tab's own copy first: navigating with it still in
					// sessionStorage would sign straight back in.
					session.removeItem(CREDENTIAL_KEY);
					session.clear();
					local.removeItem(CREDENTIAL_KEY);
					onSignedOut();
				} else if (message?.type === 'signed-in') {
					session.removeItem(CREDENTIAL_KEY);
					if (message.raw) session.setItem(CREDENTIAL_KEY, message.raw);
					onSignedIn?.();
				} else if (message?.type === 'who-has-shared') {
					const raw = session.getItem(CREDENTIAL_KEY);
					if (raw) {
						channel.postMessage(/** @type {PeerMessage} */ ({ type: 'shared-credential', raw }));
					}
				}
			};
			return () => channel.close();
		}
	};
}

/** @typedef {ReturnType<typeof createPeers>} Peers */

/**
 * Keep this tab's "shared-device tab alive" timestamp fresh while it holds
 * a shared token. Each tab beats under its own key and removes it when it
 * stops (the caller stops on `pagehide`), so after a normal browser close
 * no beat is left and the next start can wipe at once. A beat left behind
 * by a crash only counts until it goes stale.
 *
 * @param {{ local: KeyValueStorage, tabId: string, intervalMs?: number }} input
 * @returns {() => void} stop, and remove this tab's beat
 */
export function startHeartbeat({ local, tabId, intervalMs = HEARTBEAT_INTERVAL_MS }) {
	const key = `${HEARTBEAT_KEY}.${tabId}`;
	const beat = () => local.setItem(key, String(Date.now()));
	beat();
	const id = setInterval(beat, intervalMs);
	return () => {
		clearInterval(id);
		local.removeItem(key);
	};
}

/**
 * Is any tab's beat fresh?
 *
 * @param {{ local: Pick<Storage, 'getItem' | 'key' | 'length'>, now?: number, staleAfterMs?: number }} input
 */
export function heartbeatIsFresh({ local, now = Date.now(), staleAfterMs = HEARTBEAT_STALE_MS }) {
	for (let i = 0; i < local.length; i++) {
		const key = local.key(i);
		if (!key?.startsWith(`${HEARTBEAT_KEY}.`)) continue;
		const at = Number(local.getItem(key));
		if (Number.isFinite(at) && at > 0 && now - at <= staleAfterMs) return true;
	}
	return false;
}
