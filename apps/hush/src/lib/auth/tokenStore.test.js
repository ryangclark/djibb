import { describe, it, expect, beforeEach } from 'vitest';
import {
	createTokenStore,
	TOKEN_COOKIE,
	SHARED_MARKER_KEY,
	ACCOUNT_KEY,
	CREDENTIAL_TTL_MS,
	RENEW_WITHIN_MS,
	expiresAt,
	isExpired,
	needsRenewal
} from './tokenStore.js';
import { MemoryStorage } from './memoryStorage.test-helper.js';
import { MemoryCookieJar } from './memoryCookies.test-helper.js';

const minted = { token: 'tok_abc', accountId: 'a/alice', credentialId: 'c/1' };
const NOW = 1_800_000_000_000;

/** @type {MemoryCookieJar} */ let cookies;
/** @type {MemoryStorage} */ let local;
/** @type {ReturnType<typeof createTokenStore>} */ let store;

beforeEach(() => {
	cookies = new MemoryCookieJar();
	local = new MemoryStorage();
	store = createTokenStore({ cookies, local });
});

describe('the token lives in one cookie on the Hush origin', () => {
	it('a normal sign-in is a persistent cookie running to the token expiry', () => {
		store.write(minted, { sharedDevice: false, now: NOW });
		expect(cookies.attrs(TOKEN_COOKIE)?.maxAgeSeconds).toBe(CREDENTIAL_TTL_MS / 1000);
		expect(store.read()).toEqual({ ...minted, issuedAt: NOW, sharedDevice: false });
	});

	it('a shared-device sign-in is a session cookie (no Max-Age)', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		expect(cookies.attrs(TOKEN_COOKIE)?.maxAgeSeconds).toBeUndefined();
		expect(store.read()?.sharedDevice).toBe(true);
	});

	it('never puts the token in localStorage', () => {
		store.write(minted, { sharedDevice: false, now: NOW });
		store.write(minted, { sharedDevice: true, now: NOW });
		for (let i = 0; i < local.length; i++) {
			expect(local.getItem(/** @type {string} */ (local.key(i)))).not.toContain('tok_abc');
		}
	});

	it('a normal sign-in survives a browser restart', () => {
		store.write(minted, { sharedDevice: false, now: NOW });
		cookies.restart();
		expect(store.read()?.token).toBe('tok_abc');
		expect(store.hasLeftoverSharedSession()).toBe(false);
	});

	it('a shared-device sign-in ends with the browser, and the marker says so', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		expect(store.hasLeftoverSharedSession()).toBe(false); // alive: cookie present
		cookies.restart();
		expect(store.read()).toBeNull();
		expect(store.hasLeftoverSharedSession()).toBe(true);
	});

	it('switching modes moves the marker with it', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		expect(local.getItem(SHARED_MARKER_KEY)).toBe('1');
		store.write(minted, { sharedDevice: false, now: NOW });
		expect(local.getItem(SHARED_MARKER_KEY)).toBeNull();
	});

	it('remembers which account this device last held, without the token', () => {
		store.write(minted, { sharedDevice: false, now: NOW });
		expect(local.getItem(ACCOUNT_KEY)).toBe('a/alice');
		expect(store.lastAccountId()).toBe('a/alice');
	});

	it('clear removes the cookie, the marker and the account', () => {
		store.write(minted, { sharedDevice: true, now: NOW });
		store.clear();
		expect(store.read()).toBeNull();
		expect(store.hasLeftoverSharedSession()).toBe(false);
		expect(store.lastAccountId()).toBeNull();
		expect(local.length).toBe(0);
	});

	it('treats a corrupt or partial cookie as signed out', () => {
		cookies.set(TOKEN_COOKIE, '{not json', {});
		expect(store.read()).toBeNull();
		cookies.set(TOKEN_COOKIE, JSON.stringify({ token: 'x' }), {});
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
