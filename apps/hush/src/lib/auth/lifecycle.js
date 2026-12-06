// @ts-check
import { dropAllDatabases } from 'replicache';
import { closeAllSubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
import { tokenStore, localStore, sessionStore, notifier } from './browser.js';
import { PENDING_KEY } from './ceremony.js';
import { ACCOUNT_KEY, SHARED_MARKER_KEY } from './tokenStore.js';
import { wipeLocalData } from './wipe.js';

/**
 * Sign-in, sign-out and start-up, wired to the browser. The rules live in
 * `tokenStore.js`, `cookies.js`, `notify.js` and `wipe.js` (unit-tested);
 * this file only connects them to the real cookie jar, storage, IndexedDB,
 * other tabs and navigation.
 */

/**
 * Wipe everything this device holds for Hush.
 *
 * @param {{ keep?: string[], keepToken?: boolean }} [opts]
 */
function wipe({ keep = [], keepToken = false } = {}) {
	return wipeLocalData({
		local: localStore,
		session: sessionStore,
		keep,
		clearToken: keepToken ? () => {} : () => tokenStore.clear(),
		closeAll: closeAllSubscriptions,
		fallbackDrop: () => dropAllDatabases()
	});
}

// ─── Sign-in elsewhere ────────────────────────────────────────────────────

/** @type {Set<(accountId: string) => void>} */
const signedInListeners = new Set();

/**
 * Called when another tab of this browser finishes signing in (an emailed
 * link opened in a new tab). The token is a shared cookie, so this tab
 * already holds it.
 *
 * @param {(accountId: string) => void} listener
 * @returns {() => void} unsubscribe
 */
export function onSignedInElsewhere(listener) {
	signedInListeners.add(listener);
	return () => signedInListeners.delete(listener);
}

// ─── Actions ──────────────────────────────────────────────────────────────

/**
 * Sign out (Hush ADR 0005, GH #124). The token cookie goes first, so any
 * tab that looks finds no one signed in; then the other tabs are told
 * (they close their stores, which would otherwise block the IndexedDB
 * deletion, and leave); then this tab wipes, and only after the wipe
 * finishes does it navigate. This tab ignores its own announcement.
 *
 * Doesn't revoke the credential server-side: djibb has no self-revoke for
 * a Bearer token yet. The token is gone from this device, and it still
 * shows (revocable) in djibb.com's connected clients.
 */
export async function signOut() {
	tokenStore.clear();
	notifier.announce({ type: 'signed-out' });
	await wipe();
	globalThis.location.replace('/sign-in');
}

/**
 * Store a freshly minted credential, then tell the other tabs. The token is
 * stored first: if wiping the previous person's data then fails, the new
 * sign-in still stands. If the credential names a different account than
 * the one this device last held (an expired session, then someone else
 * signs in), the previous person's local copy is wiped: one person at a
 * time.
 *
 * @param {import('$lib/api/connect.js').MintedCredential} minted
 * @param {{ sharedDevice: boolean }} opts
 */
export async function completeSignIn(minted, { sharedDevice }) {
	const previous = tokenStore.lastAccountId();
	const credential = tokenStore.write(minted, { sharedDevice });
	if (previous && previous !== minted.accountId) {
		try {
			await wipe({ keepToken: true, keep: [ACCOUNT_KEY, SHARED_MARKER_KEY] });
		} catch (err) {
			console.error("Couldn't wipe the previous account's local data", err);
		}
	}
	notifier.announce({ type: 'signed-in', accountId: minted.accountId });
	return credential;
}

/**
 * Runs once per tab before anything reads the session. A shared-device
 * marker without its session cookie means the browser closed since that
 * sign-in, so no tab of it is left: wipe what it left behind, keeping only
 * an in-flight sign-in's verifier.
 *
 * @param {{ onSignedOutElsewhere: () => void }} handlers
 * @returns {Promise<() => void>} stops listening to other tabs
 */
export async function boot({ onSignedOutElsewhere }) {
	if (tokenStore.hasLeftoverSharedSession()) await wipe({ keep: [PENDING_KEY] });
	return notifier.listen({
		onSignedOut: async () => {
			await closeAllSubscriptions();
			onSignedOutElsewhere();
		},
		onSignedIn: (accountId) => {
			for (const listener of signedInListeners) listener(accountId);
		}
	});
}

/**
 * Keep a signed-in shell honest about who it shows. If another tab signs
 * in as someone else, or the cookie disappears or changes, leave: the
 * shell restarts for whoever (if anyone) the cookie names now.
 *
 * @param {string} accountId the account this shell booted with
 * @param {() => void} onChange
 * @returns {() => void} stop watching
 */
export function watchAccount(accountId, onChange) {
	const check = () => {
		if (tokenStore.read()?.accountId !== accountId) onChange();
	};
	const onVisible = () => {
		if (document.visibilityState === 'visible') check();
	};
	const unsubscribe = onSignedInElsewhere(check);
	globalThis.addEventListener('focus', check);
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		unsubscribe();
		globalThis.removeEventListener('focus', check);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
