// @ts-check
import { dropAllDatabases } from 'replicache';
import { closeAllSubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
import {
	tokenStore,
	localStore,
	sessionStore,
	announceSignOut,
	askPeersForSharedCredential,
	listenToPeers
} from './browser.js';
import { CREDENTIAL_KEY } from './tokenStore.js';
import { wipeLocalData } from './wipe.js';

/**
 * Sign-in, sign-out and start-up, wired to the browser. The rules live in
 * `tokenStore.js` and `wipe.js` (unit-tested); this file only connects them
 * to real storage, IndexedDB, other tabs and navigation.
 */

/** Wipe everything this device holds for Hush. */
function wipe() {
	return wipeLocalData({
		local: localStore,
		session: sessionStore,
		closeAll: closeAllSubscriptions,
		fallbackDrop: () => dropAllDatabases()
	});
}

/**
 * Sign out (Hush ADR 0005, GH #124): tell other tabs, wipe the local copy
 * and the token, and reload into the sign-in screen so nothing survives in
 * memory either.
 *
 * Doesn't revoke the credential server-side: djibb has no self-revoke for
 * a Bearer token yet. The token is gone from this device, and it still
 * shows (revocable) in djibb.com's connected clients.
 */
export async function signOut() {
	announceSignOut();
	await wipe();
	globalThis.location.replace('/sign-in');
}

/**
 * Store a freshly minted credential. If it names a different account than
 * the one this device last held (an expired session, then someone else
 * signs in), wipe the previous person's local copy first: one person at a
 * time.
 *
 * @param {import('$lib/api/connect.js').MintedCredential} minted
 * @param {{ sharedDevice: boolean }} opts
 */
export async function completeSignIn(minted, { sharedDevice }) {
	const previous = tokenStore.read();
	if (previous && previous.accountId !== minted.accountId) await wipe();
	return tokenStore.write(minted, { sharedDevice });
}

/**
 * Runs once per tab before anything reads the session.
 *
 * A shared-device token lives in `sessionStorage`. If the marker is here
 * but the token isn't, either the browser session ended (wipe what it left)
 * or this is a new tab beside one still signed in (take its token).
 *
 * @param {{ onSignedOutElsewhere: () => void }} handlers
 * @returns {Promise<() => void>} stops listening to other tabs
 */
export async function boot({ onSignedOutElsewhere }) {
	if (tokenStore.hasLeftoverSharedSession()) {
		const raw = await askPeersForSharedCredential();
		if (raw) sessionStore.setItem(CREDENTIAL_KEY, raw);
		else await wipe();
	}
	return listenToPeers({
		onSignedOut: async () => {
			await closeAllSubscriptions();
			onSignedOutElsewhere();
		}
	});
}
