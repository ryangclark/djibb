import { describe, it, expect, beforeEach } from 'vitest';
import {
	beginConnect,
	takePending,
	keepPending,
	dropPending,
	googleConnectUrl,
	magicLinkRequestBody,
	safeReturnTo,
	PENDING_KEY,
	PENDING_MAX_AGE_MS,
	CLIENT_LABEL
} from './ceremony.js';
import { challengeFor } from './pkce.js';
import { MemoryStorage } from './memoryStorage.test-helper.js';

const NOW = 1_800_000_000_000;
/** @type {MemoryStorage} */ let storage;
beforeEach(() => {
	storage = new MemoryStorage();
});

describe('the pending ceremony', () => {
	it('stores a verifier whose challenge is the one returned', async () => {
		const { challenge } = await beginConnect({ storage, sharedDevice: true, returnTo: '/inbox', now: NOW });
		const pending = takePending({ storage, now: NOW + 1000 });
		expect(pending).not.toBeNull();
		expect(await challengeFor(/** @type {any} */ (pending).verifier)).toBe(challenge);
		expect(pending).toMatchObject({ sharedDevice: true, returnTo: '/inbox', startedAt: NOW });
	});

	it('can be taken once: a second return finds no verifier', async () => {
		await beginConnect({ storage, sharedDevice: false, now: NOW });
		expect(takePending({ storage, now: NOW })).not.toBeNull();
		expect(takePending({ storage, now: NOW })).toBeNull();
	});

	it('can be kept through a wait, then dropped', async () => {
		await beginConnect({ storage, sharedDevice: true, returnTo: '/inbox', now: NOW });
		const pending = /** @type {any} */ (takePending({ storage, now: NOW }));
		keepPending({ storage, pending });
		expect(takePending({ storage, now: NOW })).toEqual(pending);
		keepPending({ storage, pending });
		dropPending({ storage, pending });
		expect(storage.getItem(PENDING_KEY)).toBeNull();
	});

	it('never overwrites or drops a newer ceremony', async () => {
		await beginConnect({ storage, sharedDevice: false, now: NOW });
		const older = /** @type {any} */ (takePending({ storage, now: NOW }));
		await beginConnect({ storage, sharedDevice: false, now: NOW + 1 });
		const newer = storage.getItem(PENDING_KEY);
		keepPending({ storage, pending: older });
		dropPending({ storage, pending: older });
		expect(storage.getItem(PENDING_KEY)).toBe(newer);
	});

	it('is missing on another device (empty storage)', () => {
		expect(takePending({ storage: new MemoryStorage(), now: NOW })).toBeNull();
	});

	it('goes stale after the link and consent could have lived', async () => {
		await beginConnect({ storage, sharedDevice: false, now: NOW });
		expect(takePending({ storage, now: NOW + PENDING_MAX_AGE_MS + 1 })).toBeNull();
		expect(storage.getItem(PENDING_KEY)).toBeNull();
	});

	it('a newer attempt replaces an older one', async () => {
		await beginConnect({ storage, sharedDevice: false, now: NOW });
		const { challenge } = await beginConnect({ storage, sharedDevice: false, now: NOW + 1 });
		const pending = takePending({ storage, now: NOW + 2 });
		expect(await challengeFor(/** @type {any} */ (pending).verifier)).toBe(challenge);
	});
});

describe('ceremony requests', () => {
	it('Google starts with connect=1, the challenge and the label Hush', () => {
		const url = new URL(googleConnectUrl('https://api.djibb.com/', 'abc'));
		expect(url.origin + url.pathname).toBe('https://api.djibb.com/auth/google');
		expect(Object.fromEntries(url.searchParams)).toEqual({
			connect: '1',
			code_challenge: 'abc',
			label: 'Hush'
		});
	});

	it('the magic-link body carries origin, challenge and label', () => {
		expect(magicLinkRequestBody({ email: 'g@example.com', origin: 'https://hush.gifts', challenge: 'abc' })).toEqual({
			email: 'g@example.com',
			connect: { origin: 'https://hush.gifts', code_challenge: 'abc', label: CLIENT_LABEL }
		});
	});
});

describe('returnTo', () => {
	const ORIGIN = 'https://hush.gifts';

	it('keeps same-origin paths, with query and hash', () => {
		expect(safeReturnTo('/giving?x=1', ORIGIN)).toBe('/giving?x=1');
		expect(safeReturnTo('/inbox#top', ORIGIN)).toBe('/inbox#top');
	});

	it('refuses anything that could leave the site, or loop', () => {
		for (const bad of [
			'https://evil.example',
			'//evil.example',
			'/\\evil.example',
			'/\t/evil.example',
			'/\n/evil.example',
			'/\u0000x',
			'/x\u007f',
			'javascript:alert(1)',
			'',
			null,
			'/sign-in',
			'/accounts/verified?code=x'
		]) {
			expect(safeReturnTo(bad, ORIGIN), JSON.stringify(bad)).toBe('/');
		}
	});

	it('normalises dot segments instead of trusting them', () => {
		expect(safeReturnTo('/giving/../inbox', ORIGIN)).toBe('/inbox');
	});
});
