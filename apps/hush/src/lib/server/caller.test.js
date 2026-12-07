// @ts-check
import { describe, expect, it } from 'vitest';
import {
	bearerFrom,
	requireCaller,
	requireCallerWithProof
} from './caller.js';
import { createMemoryDjibb } from './djibb/memory.js';
import { SERVICE_ACCOUNT_ID } from './djibb/gateway.js';

/** @param {string | null} auth */
const req = (auth) =>
	new Request(
		'https://hush.gifts/api/whoami',
		auth ? { headers: { Authorization: auth } } : {}
	);

describe('caller identity', () => {
	const gateway = createMemoryDjibb({
		tokens: { 'tok-grandma': 'a/grandma' }
	}).gateway(SERVICE_ACCOUNT_ID);

	it('reads a Bearer token and nothing else', () => {
		expect(bearerFrom(req('Bearer abc.def'))).toBe('abc.def');
		expect(bearerFrom(req('bearer abc'))).toBe('abc');
		expect(bearerFrom(req('Basic abc'))).toBeNull();
		expect(bearerFrom(req(null))).toBeNull();
	});

	it('answers the account behind the token', async () => {
		expect(await requireCaller(req('Bearer tok-grandma'), gateway)).toBe(
			'a/grandma'
		);
	});

	it("proves the caller's role on a list with their own token, and returns no token", async () => {
		const world = createMemoryDjibb({ tokens: { 'tok-grandma': 'a/grandma' } });
		await world.plant('a/grandma', 'l/GrandmaWishlistAAAAA');
		const caller = await requireCallerWithProof(
			req('Bearer tok-grandma'),
			world.gateway(SERVICE_ACCOUNT_ID)
		);
		expect(Object.keys(caller).sort()).toEqual(['accountId', 'proveList']);
		expect(caller.accountId).toBe('a/grandma');
		expect((await caller.proveList('l/GrandmaWishlistAAAAA'))?.role).toBe('owner');
		expect(await caller.proveList('l/SomeoneElsesAAAAAAAA')).toBeNull();
		await expect(
			requireCallerWithProof(req(null), gateway)
		).rejects.toMatchObject({ status: 401 });
	});

	it('401s with no token or a token djibb does not know', async () => {
		await expect(requireCaller(req(null), gateway)).rejects.toMatchObject({
			status: 401
		});
		await expect(
			requireCaller(req('Bearer nope'), gateway)
		).rejects.toMatchObject({ status: 401 });
	});
});
