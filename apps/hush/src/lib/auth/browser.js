// @ts-check
import { bearerToken, anonymous } from '@djibb/client/transport';
import { createTokenStore, CREDENTIAL_KEY } from './tokenStore.js';

/**
 * The browser binding of Hush's auth pieces: the token store over real Web
 * Storage, the credential every djibb request presents, and the channel
 * Hush tabs use to keep each other in step.
 */

/**
 * Lazy so importing this module never touches `window` (the server build
 * still bundles it, even though Hush renders client-side only).
 *
 * @param {'localStorage' | 'sessionStorage'} which
 * @returns {Storage}
 */
function lazyStorage(which) {
	return /** @type {Storage} */ ({
		getItem: (key) => globalThis[which]?.getItem(key) ?? null,
		setItem: (key, value) => globalThis[which]?.setItem(key, value),
		removeItem: (key) => globalThis[which]?.removeItem(key),
		clear: () => globalThis[which]?.clear()
	});
}

export const localStore = lazyStorage('localStorage');
export const sessionStore = lazyStorage('sessionStorage');

export const tokenStore = createTokenStore({ local: localStore, session: sessionStore });

/**
 * How this tab presents itself to djibb right now: the stored Bearer token,
 * or nothing. Read per request, so a renewal takes effect on the next call.
 * (`Origin` is a forbidden header in browsers and is silently dropped; the
 * browser sends Hush's real origin, which is what the worker checks.)
 *
 * @returns {import('@djibb/client/transport').Credential}
 */
export function djibbCredential() {
	const origin = globalThis.location?.origin ?? '';
	const stored = tokenStore.read();
	return stored ? bearerToken(stored.token, { origin }) : anonymous({ origin });
}

// ─── Tabs ─────────────────────────────────────────────────────────────────

const CHANNEL = 'hush.auth';

/**
 * @typedef {{ type: 'signed-out' }
 *   | { type: 'who-has-shared' }
 *   | { type: 'shared-credential', raw: string }} PeerMessage
 */

/** @param {PeerMessage} message */
function post(message) {
	if (typeof BroadcastChannel === 'undefined') return;
	const channel = new BroadcastChannel(CHANNEL);
	channel.postMessage(message);
	channel.close();
}

/** Tell every other Hush tab that this person signed out. */
export function announceSignOut() {
	post({ type: 'signed-out' });
}

/**
 * A shared-device token lives in one tab's `sessionStorage`, so a second
 * tab opened in the same browser session starts without it, and would
 * otherwise take the leftover marker as "the session ended" and wipe the
 * first tab's data. Ask the open tabs first; one that holds the token
 * hands it over.
 *
 * @param {number} [timeoutMs]
 * @returns {Promise<string | null>} the raw stored credential, or null
 */
export function askPeersForSharedCredential(timeoutMs = 250) {
	if (typeof BroadcastChannel === 'undefined') return Promise.resolve(null);
	return new Promise((resolve) => {
		const channel = new BroadcastChannel(CHANNEL);
		const done = (/** @type {string | null} */ value) => {
			clearTimeout(timer);
			channel.close();
			resolve(value);
		};
		const timer = setTimeout(() => done(null), timeoutMs);
		channel.onmessage = (event) => {
			/** @type {PeerMessage} */
			const message = event.data;
			if (message?.type === 'shared-credential') done(message.raw);
		};
		channel.postMessage(/** @type {PeerMessage} */ ({ type: 'who-has-shared' }));
	});
}

/**
 * Answer other tabs for as long as this one is open.
 *
 * @param {{ onSignedOut: () => void }} handlers
 * @returns {() => void} stop listening
 */
export function listenToPeers({ onSignedOut }) {
	if (typeof BroadcastChannel === 'undefined') return () => {};
	const channel = new BroadcastChannel(CHANNEL);
	channel.onmessage = (event) => {
		/** @type {PeerMessage} */
		const message = event.data;
		if (message?.type === 'signed-out') {
			onSignedOut();
		} else if (message?.type === 'who-has-shared') {
			const raw = sessionStore.getItem(CREDENTIAL_KEY);
			if (raw) channel.postMessage(/** @type {PeerMessage} */ ({ type: 'shared-credential', raw }));
		}
	};
	return () => channel.close();
}
