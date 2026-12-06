import { describe, it, expect, beforeEach } from 'vitest';
import {
	createTokenStore,
	CREDENTIAL_KEY,
	SHARED_MARKER_KEY,
	CREDENTIAL_TTL_MS,
	RENEW_WITHIN_MS,
	expiresAt,
	isExpired,
	needsRenewal
} from './tokenStore.js';
import { MemoryStorage } from './memoryStorage.test-helper.js';

const minted = { token: 'tok_abc', accountId: 'a/alice', credentialId: 'c/1' };
const NOW = 1_800_000_000_000;

/** @type {MemoryStorage} */ let local;
/** @type {MemoryStorage} */ let session;
/** @type {ReturnType<typeof createTokenStore>} */ let store;

beforeEach(() => {
	local = new MemoryStorage();
	session = new MemoryStorage();
	store = createTokenStore({ local, session });
});

describe('token storage modes', () => {
	it('a normal sign-in keeps the token in localStorage', () => {
		store.write(minted, { sharedDevice: false, now: NOW });
		expect(local.getItem(CREDENTIAL_KEY)).not.toBeNull();
		expect(session.getItem(CREDENTIAL_KEY)).toBeNull();
		expect(local.getItem(SHARED_MARKER_KEY)).toBeNull();
		expect(store.read()).toEqual({ ...minted, issuedAt: NOW, sharedDevice: false });
	});

	it('a shared-device sign-in keeps the token in sessionStorage only', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		expect(session.getItem(CREDENTIAL_KEY)).not.toBeNull();
		expect(local.getItem(CREDENTIAL_KEY)).toBeNull();
		expect(store.read()?.sharedDevice).toBe(true);
	});

	it('a shared-device token is gone once the browser session ends', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		// A browser restart: sessionStorage is new, localStorage persists.
		const restarted = createTokenStore({ local, session: new MemoryStorage() });
		expect(restarted.read()).toBeNull();
		expect(restarted.hasLeftoverSharedSession()).toBe(true);
	});

	it('a normal token survives a browser restart and leaves no marker', () => {
		store.write(minted, { sharedDevice: false, now: NOW });
		const restarted = createTokenStore({ local, session: new MemoryStorage() });
		expect(restarted.read()?.token).toBe('tok_abc');
		expect(restarted.hasLeftoverSharedSession()).toBe(false);
	});

	it('switching modes moves the token and never leaves a copy behind', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		store.write(minted, { sharedDevice: false, now: NOW });
		expect(session.getItem(CREDENTIAL_KEY)).toBeNull();
		expect(local.getItem(SHARED_MARKER_KEY)).toBeNull();

		store.write(minted, { sharedDevice: true, now: NOW });
		expect(local.getItem(CREDENTIAL_KEY)).toBeNull();
		expect(local.getItem(SHARED_MARKER_KEY)).toBe('1');
	});

	it('clear removes the token from both stores and the marker', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		store.clear();
		expect(store.read()).toBeNull();
		expect(store.hasLeftoverSharedSession()).toBe(false);
		expect(local.length + session.length).toBe(0);
	});

	it('a live shared session in this tab is not leftover', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		expect(store.hasLeftoverSharedSession()).toBe(false);
	});

	it('treats a corrupt or partial entry as signed out', () => {
		local.setItem(CREDENTIAL_KEY, '{not json');
		expect(store.read()).toBeNull();
		local.setItem(CREDENTIAL_KEY, JSON.stringify({ token: 'x' }));
		expect(store.read()).toBeNull();
	});
});

describe('renewing early', () => {
	const credential = { ...minted, credentialId: 'c/1', issuedAt: NOW, sharedDevice: false };

	it('expires 90 days after it was received', () => {
		expect(expiresAt(credential)).toBe(NOW + CREDENTIAL_TTL_MS);
		expect(isExpired(credential, NOW + CREDENTIAL_TTL_MS - 1)).toBe(false);
		expect(isExpired(credential, NOW + CREDENTIAL_TTL_MS)).toBe(true);
	});

	it('asks to renew only in the last 21 days', () => {
		const renewFrom = NOW + CREDENTIAL_TTL_MS - RENEW_WITHIN_MS;
		expect(needsRenewal(credential, NOW)).toBe(false);
		expect(needsRenewal(credential, renewFrom - 1)).toBe(false);
		expect(needsRenewal(credential, renewFrom)).toBe(true);
	});

	it('an expired credential is not "renew", it is sign in again', () => {
		expect(needsRenewal(credential, NOW + CREDENTIAL_TTL_MS)).toBe(false);
	});
});
