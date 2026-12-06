// @ts-check
import { dropAllDatabases } from 'replicache';
import { closeAllSubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
import { tokenStore, localStore, sessionStore, peers } from './browser.js';
import { PENDING_KEY } from './ceremony.js';
import { startHeartbeat, HEARTBEAT_STALE_MS } from './peers.js';
import { settleLeftoverSharedSession } from './sharedSession.js';
import { wipeLocalData } from './wipe.js';

/**
 * Sign-in, sign-out and start-up, wired to the browser. The rules live in
 * `tokenStore.js`, `peers.js`, `sharedSession.js` and `wipe.js` (all
 * unit-tested); this file only connects them to real storage, IndexedDB,
 * other tabs and navigation.
 */

/**
 * Wipe everything this device holds for Hush.
 *
 * @param {{ keep?: string[] }} [opts]
 */
function wipe({ keep = [] } = {}) {
	return wipeLocalData({
		local: localStore,
		session: sessionStore,
		keep,
		closeAll: closeAllSubscriptions,
		fallbackDrop: () => dropAllDatabases()
	});
}

// ─── Heartbeat ────────────────────────────────────────────────────────────

/** @type {(() => void) | null} */
let stopHeartbeat = null;
const tabId = globalThis.crypto?.randomUUID?.() ?? String(Math.random()).slice(2);

/** Beat while this tab holds a shared-device token; stop otherwise. */
function syncHeartbeat() {
	const shared = tokenStore.read()?.sharedDevice === true;
	if (shared && !stopHeartbeat) stopHeartbeat = startHeartbeat({ local: localStore, tabId });
	if (!shared && stopHeartbeat) {
		stopHeartbeat();
		stopHeartbeat = null;
	}
}

/**
 * A tab going away (closed, browser quit, or navigating off to the
 * ceremony) removes its beat, so a restart finds none and wipes promptly.
 * Coming back from the back-forward cache resumes it.
 */
function trackPageLifecycle() {
	globalThis.addEventListener?.('pagehide', () => {
		stopHeartbeat?.();
		stopHeartbeat = null;
	});
	globalThis.addEventListener?.('pageshow', syncHeartbeat);
}

// ─── Sign-in elsewhere ────────────────────────────────────────────────────

/** @type {Set<() => void>} */
const signedInListeners = new Set();

/**
 * Called when another tab of this browser finishes signing in (an emailed
 * link opened in a new tab). By then this tab holds the token too.
 *
 * @param {() => void} listener
 * @returns {() => void} unsubscribe
 */
export function onSignedInElsewhere(listener) {
	signedInListeners.add(listener);
	return () => signedInListeners.delete(listener);
}

// ─── Actions ──────────────────────────────────────────────────────────────

/**
 * Sign out (Hush ADR 0005, GH #124): tell other tabs (each drops its own
 * token and leaves), wipe the local copy and the token, and reload into
 * the sign-in screen so nothing survives in memory either.
 *
 * Doesn't revoke the credential server-side: djibb has no self-revoke for
 * a Bearer token yet. The token is gone from this device, and it still
 * shows (revocable) in djibb.com's connected clients.
 */
export async function signOut() {
	peers.announceSignOut();
	stopHeartbeat?.();
	stopHeartbeat = null;
	await wipe();
	globalThis.location.replace('/sign-in');
}

/**
 * Store a freshly minted credential and tell the other tabs. If it names a
 * different account than the one this device last held (an expired
 * session, then someone else signs in), wipe the previous person's local
 * copy first: one person at a time.
 *
 * @param {import('$lib/api/connect.js').MintedCredential} minted
 * @param {{ sharedDevice: boolean }} opts
 */
export async function completeSignIn(minted, { sharedDevice }) {
	const previous = tokenStore.read();
	if (previous && previous.accountId !== minted.accountId) await wipe();
	const credential = tokenStore.write(minted, { sharedDevice });
	syncHeartbeat();
	peers.announceSignIn(credential);
	return credential;
}

/**
 * Settle a shared-device marker with no token in this tab. Only a stale
 * heartbeat plus silence wipes, and the wipe keeps an in-flight sign-in's
 * verifier. When a live tab might still be there, nothing is touched and
 * the question is asked again once its heartbeat could have gone stale.
 *
 * @returns {Promise<Awaited<ReturnType<typeof settleLeftoverSharedSession>>>}
 */
async function settleSharedSession() {
	const outcome = await settleLeftoverSharedSession({
		tokenStore,
		local: localStore,
		session: sessionStore,
		askPeers: (timeoutsMs) => peers.askForSharedCredential({ timeoutsMs }),
		wipe: () => wipe({ keep: [PENDING_KEY] })
	});
	if (outcome === 'deferred') {
		setTimeout(async () => {
			// A late token means this tab should show the signed-in shell.
			if ((await settleSharedSession()) === 'adopted') globalThis.location.reload();
		}, HEARTBEAT_STALE_MS + 1000);
	}
	return outcome;
}

/**
 * Runs once per tab before anything reads the session.
 *
 * @param {{ onSignedOutElsewhere: () => void }} handlers
 * @returns {Promise<() => void>} stops listening to other tabs
 */
export async function boot({ onSignedOutElsewhere }) {
	await settleSharedSession();
	syncHeartbeat();
	trackPageLifecycle();
	return peers.listen({
		onSignedOut: async () => {
			// `peers` has already dropped this tab's token and session store.
			stopHeartbeat?.();
			stopHeartbeat = null;
			await closeAllSubscriptions();
			onSignedOutElsewhere();
		},
		onSignedIn: () => {
			syncHeartbeat();
			for (const listener of signedInListeners) listener();
		}
	});
}
