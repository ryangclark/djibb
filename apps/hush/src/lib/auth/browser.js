// @ts-check
import { bearerToken, anonymous } from '@djibb/client/transport';
import { createTokenStore } from './tokenStore.js';
import { createPeers } from './peers.js';

/**
 * The browser binding of Hush's auth pieces: the token store over real Web
 * Storage, the credential every djibb request presents, and this tab's
 * line to the other Hush tabs.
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
		clear: () => globalThis[which]?.clear(),
		key: (index) => globalThis[which]?.key(index) ?? null,
		get length() {
			return globalThis[which]?.length ?? 0;
		}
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

/** This tab's line to the other Hush tabs (see `peers.js`). */
export const peers = createPeers({ local: localStore, session: sessionStore });
