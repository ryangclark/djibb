import { describe, it, expect, vi, beforeEach } from 'vitest';
import { settleLeftoverSharedSession, PEER_PROBE_FRESH_MS, PEER_PROBE_STALE_MS } from './sharedSession.js';
import { createTokenStore, CREDENTIAL_KEY } from './tokenStore.js';
import { HEARTBEAT_KEY, HEARTBEAT_STALE_MS } from './peers.js';
import { MemoryStorage } from './memoryStorage.test-helper.js';

const NOW = 5_000_000;
/** @type {MemoryStorage} */ let local;
/** @type {MemoryStorage} */ let session;
/** @type {ReturnType<typeof createTokenStore>} */ let tokens;

beforeEach(() => {
	local = new MemoryStorage();
	session = new MemoryStorage();
	tokens = createTokenStore({ local, session });
	// A shared sign-in happened in some tab; this tab has no token.
	createTokenStore({ local, session: new MemoryStorage() }).write(
		{ token: 'tok', accountId: 'a/x' },
		{ sharedDevice: true }
	);
});

/** @param {Partial<Parameters<typeof settleLeftoverSharedSession>[0]>} over */
function settle(over = {}) {
	return settleLeftoverSharedSession({
		tokenStore: tokens,
		local,
		session,
		askPeers: async () => null,
		wipe: vi.fn(async () => {}),
		now: NOW,
		...over
	});
}

describe('a new tab finding a shared-device marker but no token (review #2)', () => {
	it('does nothing when there is no leftover', async () => {
		const wipe = vi.fn();
		const fresh = createTokenStore({ local: new MemoryStorage(), session: new MemoryStorage() });
		expect(await settle({ tokenStore: fresh, wipe })).toBe('none');
		expect(wipe).not.toHaveBeenCalled();
	});

	it('adopts the token a live tab hands over', async () => {
		const raw = JSON.stringify({ token: 'tok', accountId: 'a/x', issuedAt: NOW, sharedDevice: true });
		const wipe = vi.fn();
		expect(await settle({ askPeers: async () => raw, wipe })).toBe('adopted');
		expect(session.getItem(CREDENTIAL_KEY)).toBe(raw);
		expect(wipe).not.toHaveBeenCalled();
	});

	it('never wipes while a heartbeat says a tab is alive, even if none answered', async () => {
		local.setItem(`${HEARTBEAT_KEY}.other-tab`, String(NOW - 30_000));
		const wipe = vi.fn();
		const askPeers = vi.fn(async () => null);
		expect(await settle({ askPeers, wipe })).toBe('deferred');
		expect(wipe).not.toHaveBeenCalled();
		// ...and it asked patiently, not once for 250ms.
		expect(askPeers).toHaveBeenCalledWith(PEER_PROBE_FRESH_MS);
	});

	it('wipes once the heartbeat is stale and nobody answers: the session really ended', async () => {
		local.setItem(`${HEARTBEAT_KEY}.crashed-tab`, String(NOW - HEARTBEAT_STALE_MS - 1));
		const wipe = vi.fn(async () => {});
		const askPeers = vi.fn(async () => null);
		expect(await settle({ askPeers, wipe })).toBe('wiped');
		expect(wipe).toHaveBeenCalledOnce();
		expect(askPeers).toHaveBeenCalledWith(PEER_PROBE_STALE_MS);
	});

	it('wipes promptly when every tab closed cleanly (no beats left)', async () => {
		const wipe = vi.fn(async () => {});
		expect(await settle({ wipe })).toBe('wiped');
		expect(wipe).toHaveBeenCalledOnce();
	});

	it('a late answer that arrives in the patient probe still wins over a stale heartbeat', async () => {
		const raw = JSON.stringify({ token: 'tok', accountId: 'a/x', issuedAt: NOW, sharedDevice: true });
		const wipe = vi.fn();
		expect(await settle({ askPeers: async () => raw, wipe })).toBe('adopted');
		expect(wipe).not.toHaveBeenCalled();
	});
});
