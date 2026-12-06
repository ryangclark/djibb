import { describe, it, expect, afterEach, vi } from 'vitest';
import {
	createPeers,
	startHeartbeat,
	heartbeatIsFresh,
	HEARTBEAT_KEY,
	HEARTBEAT_STALE_MS
} from './peers.js';
import { createTokenStore, CREDENTIAL_KEY, SHARED_MARKER_KEY } from './tokenStore.js';
import { MemoryStorage } from './memoryStorage.test-helper.js';

/**
 * Two "tabs" of one browser: one localStorage, a sessionStorage each, and a
 * channel name private to the test so tests can't hear each other.
 */
let n = 0;
const stops = /** @type {Array<() => void>} */ ([]);
function browser() {
	const local = new MemoryStorage();
	const channelName = `hush.auth.test.${++n}`;
	const tab = () => {
		const session = new MemoryStorage();
		const peers = createPeers({ local, session, channelName });
		return { session, peers, tokens: createTokenStore({ local, session }) };
	};
	return { local, tab };
}
/** @param {() => boolean} cond @param {number} [ms] */
const until = async (cond, ms = 1000) => {
	const start = Date.now();
	while (!cond()) {
		if (Date.now() - start > ms) throw new Error('timed out');
		await new Promise((r) => setTimeout(r, 5));
	}
};
afterEach(() => {
	stops.splice(0).forEach((s) => s());
	vi.useRealTimers();
});

const minted = { token: 'tok', accountId: 'a/x' };

describe('sign-out reaches every tab (review #1)', () => {
	it('a peer clears its own shared token and session store before it navigates', async () => {
		const { local, tab } = browser();
		const a = tab();
		const b = tab();
		a.tokens.write(minted, { sharedDevice: true });
		b.session.setItem(CREDENTIAL_KEY, /** @type {string} */ (a.session.getItem(CREDENTIAL_KEY)));
		b.session.setItem('djibb.undo:a/x:l/1', '[]');

		/** @type {unknown} */ let seenAtNavigate = 'not called';
		stops.push(
			b.peers.listen({
				onSignedOut: () => {
					seenAtNavigate = b.tokens.read();
				}
			})
		);

		a.peers.announceSignOut();
		await until(() => seenAtNavigate !== 'not called');

		expect(seenAtNavigate).toBeNull();
		expect(b.session.length).toBe(0);
		expect(local.getItem(CREDENTIAL_KEY)).toBeNull();
	});

	it('after sign-out the peer no longer hands its token to new tabs', async () => {
		const { tab } = browser();
		const a = tab();
		const b = tab();
		b.tokens.write(minted, { sharedDevice: true });
		let signedOut = false;
		stops.push(b.peers.listen({ onSignedOut: () => (signedOut = true) }));

		a.peers.announceSignOut();
		await until(() => signedOut);

		const c = tab();
		expect(await c.peers.askForSharedCredential({ timeoutsMs: [50] })).toBeNull();
	});
});

describe('handing over a shared token (review #2)', () => {
	it('a live tab answers a new tab with its token', async () => {
		const { tab } = browser();
		const a = tab();
		a.tokens.write(minted, { sharedDevice: true });
		stops.push(a.peers.listen({ onSignedOut: () => {} }));

		const raw = await tab().peers.askForSharedCredential({ timeoutsMs: [100] });
		expect(JSON.parse(/** @type {string} */ (raw)).token).toBe('tok');
	});

	it('keeps asking, so a slow (throttled) tab that answers late still counts', async () => {
		const { local, tab } = browser();
		const a = tab();
		a.tokens.write(minted, { sharedDevice: true });
		// A tab that only gets to the message after 300ms.
		const slow = new BroadcastChannel(`hush.auth.test.${n}`);
		stops.push(() => slow.close());
		slow.onmessage = (e) => {
			if (e.data?.type === 'who-has-shared')
				setTimeout(
					() => slow.postMessage({ type: 'shared-credential', raw: a.session.getItem(CREDENTIAL_KEY) }),
					300
				);
		};

		const raw = await tab().peers.askForSharedCredential({ timeoutsMs: [100, 200, 400] });
		expect(raw).not.toBeNull();
		expect(local).toBeDefined();
	});

	it('gives up with null when nobody answers in any round', async () => {
		const { tab } = browser();
		expect(await tab().peers.askForSharedCredential({ timeoutsMs: [20, 20] })).toBeNull();
	});
});

describe('signed-in reaches the tab that asked for the link (review #4)', () => {
	it('a shared sign-in hands its token to the waiting tab', async () => {
		const { tab } = browser();
		const waiting = tab();
		const linkTab = tab();
		let signedIn = false;
		stops.push(waiting.peers.listen({ onSignedOut: () => {}, onSignedIn: () => (signedIn = true) }));

		const credential = linkTab.tokens.write(minted, { sharedDevice: true });
		linkTab.peers.announceSignIn(credential);
		await until(() => signedIn);

		expect(waiting.tokens.read()?.token).toBe('tok');
		expect(waiting.tokens.read()?.sharedDevice).toBe(true);
	});

	it('a normal sign-in drops a stale shared token the waiting tab still holds', async () => {
		const { tab } = browser();
		const waiting = tab();
		waiting.tokens.write({ token: 'old', accountId: 'a/x' }, { sharedDevice: true });
		const linkTab = tab();
		let signedIn = false;
		stops.push(waiting.peers.listen({ onSignedOut: () => {}, onSignedIn: () => (signedIn = true) }));

		const credential = linkTab.tokens.write({ token: 'new', accountId: 'a/x' }, { sharedDevice: false });
		linkTab.peers.announceSignIn(credential);
		await until(() => signedIn);

		expect(waiting.tokens.read()?.token).toBe('new');
	});
});

describe('the shared-session heartbeat (one key per tab)', () => {
	it('is fresh while a tab keeps beating', () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const local = new MemoryStorage();
		stops.push(startHeartbeat({ local, tabId: 'a' }));
		expect(heartbeatIsFresh({ local })).toBe(true);
		vi.advanceTimersByTime(HEARTBEAT_STALE_MS * 3);
		expect(heartbeatIsFresh({ local })).toBe(true);
	});

	it('a tab that closes cleanly removes its own beat at once', () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const local = new MemoryStorage();
		const stop = startHeartbeat({ local, tabId: 'a' });
		stop();
		expect(heartbeatIsFresh({ local })).toBe(false);
		expect(local.length).toBe(0);
	});

	it('one tab closing leaves another tab\'s beat standing', () => {
		vi.useFakeTimers({ now: 1_000_000 });
		const local = new MemoryStorage();
		const stopA = startHeartbeat({ local, tabId: 'a' });
		stops.push(startHeartbeat({ local, tabId: 'b' }));
		stopA();
		expect(heartbeatIsFresh({ local })).toBe(true);
	});

	it('a beat left by a crash counts only until it goes stale', () => {
		const local = new MemoryStorage();
		local.setItem(`${HEARTBEAT_KEY}.crashed`, String(1_000_000));
		expect(heartbeatIsFresh({ local, now: 1_000_000 + HEARTBEAT_STALE_MS })).toBe(true);
		expect(heartbeatIsFresh({ local, now: 1_000_000 + HEARTBEAT_STALE_MS + 1 })).toBe(false);
	});

	it('no heartbeat at all is not fresh', () => {
		expect(heartbeatIsFresh({ local: new MemoryStorage() })).toBe(false);
	});

	it('tolerates a background tab throttled to one beat a minute', () => {
		expect(HEARTBEAT_STALE_MS).toBeGreaterThan(2 * 60_000);
		const local = new MemoryStorage();
		local.setItem(`${HEARTBEAT_KEY}.slow`, String(1_000_000));
		expect(heartbeatIsFresh({ local, now: 1_000_000 + 90_000 })).toBe(true);
	});

	it('uses the same marker key the token store sets', () => {
		expect(SHARED_MARKER_KEY).toBe('hush.sharedDevice');
	});
});
