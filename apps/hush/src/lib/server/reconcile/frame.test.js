// @ts-check
/**
 * The pure half of reconcile: `loadSnapshot` over the in-memory gateway,
 * then `plan` and `visibleTo` over what it returned. No djibb.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryDjibb } from '../djibb/memory.js';
import { SERVICE_ACCOUNT_ID } from '../djibb/gateway.js';
import { ids } from '../ids.js';
import { loadSnapshot } from './snapshot.js';
import { plan } from './plan.js';
import { visibleTo } from './visibleTo.js';

const EXCHANGE = 'l/ExchangeListAAAAAAAA';
const ringA = { current: 'A', keys: { A: 'test-key-A-0123456789abcdef' } };
const ringB = {
	current: 'B',
	keys: { A: ringA.keys.A, B: 'test-key-B-fedcba9876543210' }
};

/** @type {import('./snapshot.js').Binding[]} */
const BINDINGS = [
	// Grandma brings W1. Mom and Dad (a couple) both bring W2. Kid has no
	// account; Mom links Kid's W3 for Kid's slot.
	{
		slotId: 'i/grandma',
		accountId: 'a/grandma',
		wishlistId: 'l/W1',
		lensId: null
	},
	{ slotId: 'i/mom', accountId: 'a/mom', wishlistId: 'l/W2', lensId: null },
	{ slotId: 'i/dad', accountId: 'a/dad', wishlistId: 'l/W2', lensId: null },
	{ slotId: 'i/kid', accountId: null, wishlistId: 'l/W3', lensId: null }
];

/**
 * A world where the service has created everything the bindings need.
 *
 * @param {import('../ids.js').Keyring} ring
 */
async function seededWorld(ring) {
	const world = createMemoryDjibb();
	const hush = world.gateway(SERVICE_ACCOUNT_ID);
	const i = ids(ring);
	await world.plant('a/grandma', EXCHANGE, 'Sherman Holiday Exchange');
	await hush.createOwned(await i.roster(EXCHANGE), { name: 'Roster' });
	for (const w of ['l/W1', 'l/W2', 'l/W3']) {
		await hush.createOwned(await i.claims(w), {
			name: 'Claims',
			description: `for ${w}`
		});
	}
	for (const a of ['a/grandma', 'a/mom', 'a/dad']) {
		await hush.createOwned(await i.inbox(a), { name: 'Inbox' });
	}
	return world;
}

/**
 * @param {import('../djibb/memory.js').MemoryDjibb} world
 * @param {import('../ids.js').Keyring} ring
 */
const load = (world, ring) =>
	loadSnapshot(world.gateway(SERVICE_ACCOUNT_ID), EXCHANGE, ids(ring), {
		parseBindings: () => BINDINGS
	});

describe('loadSnapshot', () => {
	it('reads the Exchange, roster, Claims and inboxes, with the audit logs', async () => {
		const world = await seededWorld(ringA);
		// Grandma shares the Exchange List with the service.
		const ex = /** @type {any} */ (world.entities.get(EXCHANGE));
		ex.rules.authorized_accounts[SERVICE_ACCOUNT_ID] = { role: 'admin' };

		const s = await load(world, ringA);
		expect(s.exchange?.name).toBe('Sherman Holiday Exchange');
		expect(s.roster.entity).not.toBeNull();
		expect(s.roster.audit.map((e) => e.name)).toEqual(['initList']);
		expect(Object.keys(s.claims).sort()).toEqual(['l/W1', 'l/W2', 'l/W3']);
		expect(s.claims['l/W1'].id).toBe(await ids(ringA).claims('l/W1'));
		expect(s.claims['l/W1'].audit).toHaveLength(1);
		expect(Object.keys(s.inboxes).sort()).toEqual([
			'a/dad',
			'a/grandma',
			'a/mom'
		]);
	});

	it('reads an Exchange not shared with the service as null', async () => {
		const s = await load(await seededWorld(ringA), ringA);
		expect(s.exchange).toBeNull();
	});

	it('finds entities created under an older key version', async () => {
		const world = await seededWorld(ringA);
		const s = await load(world, ringB);
		expect(s.claims['l/W1'].id).toBe(await ids(ringA).claims('l/W1'));
		expect(s.claims['l/W1'].olderIds).toEqual([
			await ids(ringB).claims('l/W1')
		]);
		expect(s.claims['l/W1'].entity).not.toBeNull();
	});

	it('treats a squatted derived id as missing', async () => {
		const world = createMemoryDjibb();
		const squatted = await ids(ringA).claims('l/W1');
		await world.plant('a/mallory', squatted);
		// Even readable by the service, it isn't the service's.
		/** @type {any} */ (world.entities.get(squatted)).rules.authorized_accounts[
			SERVICE_ACCOUNT_ID
		] = { role: 'viewer' };
		const s = await load(world, ringA);
		expect(s.claims['l/W1']).toMatchObject({
			id: squatted,
			entity: null,
			audit: []
		});
	});

	it('reads an empty roster as binding nobody', async () => {
		const world = await seededWorld(ringA);
		const s = await loadSnapshot(
			world.gateway(SERVICE_ACCOUNT_ID),
			EXCHANGE,
			ids(ringA)
		);
		expect(s.bindings).toEqual([]);
		expect(s.claims).toEqual({});
	});
});

describe('plan', () => {
	it('is pure: the same snapshot gives the same plan, and reads nothing', async () => {
		const world = await seededWorld(ringA);
		const s = await load(world, ringA);
		const frozen = structuredClone(s);
		const now = new Date('2026-12-06T12:00:00Z');
		const pushesBefore = world.pushes.length;
		expect(plan(s, now)).toEqual(plan(s, now));
		expect(s).toEqual(frozen);
		expect(world.pushes.length).toBe(pushesBefore);
	});

	it('plans nothing for an Exchange the service cannot read', async () => {
		const s = await load(await seededWorld(ringA), ringA);
		expect(plan(s, new Date())).toEqual([]);
	});
});

describe('visibleTo', () => {
	it("gives a giver the Claims of every other participant's Wishlist, never their own", async () => {
		const i = ids(ringA);
		const s = await load(await seededWorld(ringA), ringA);
		expect(visibleTo(s, 'a/grandma')).toEqual({
			claims: [await i.claims('l/W2'), await i.claims('l/W3')].sort(),
			inbox: await i.inbox('a/grandma')
		});
	});

	it('leaves both of a couple out of the Claims of the Wishlist they both bring', async () => {
		const i = ids(ringA);
		const s = await load(await seededWorld(ringA), ringA);
		for (const who of ['a/mom', 'a/dad']) {
			expect(visibleTo(s, who).claims).toEqual(
				[await i.claims('l/W1'), await i.claims('l/W3')].sort()
			);
		}
	});

	it('gives each caller only their own inbox', async () => {
		const i = ids(ringA);
		const s = await load(await seededWorld(ringA), ringA);
		expect(visibleTo(s, 'a/mom').inbox).toBe(await i.inbox('a/mom'));
		expect(visibleTo(s, 'a/dad').inbox).toBe(await i.inbox('a/dad'));
	});

	it('gives a caller with no binding nothing, even a member of the Exchange List', async () => {
		const world = await seededWorld(ringA);
		const ex = /** @type {any} */ (world.entities.get(EXCHANGE));
		ex.rules.authorized_accounts['a/aunt'] = { role: 'viewer' };
		const s = await load(world, ringA);
		expect(visibleTo(s, 'a/aunt')).toEqual({ claims: [], inbox: null });
		expect(visibleTo(s, 'a/grandma').claims.length).toBeGreaterThan(0);
	});

	it('never hands out an id the service does not own', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const i = ids(ringA);
		await world.plant('a/mallory', await i.claims('l/W2'));
		await hush.createOwned(await i.claims('l/W3'), { name: 'Claims' });
		const s = await load(world, ringA);
		expect(visibleTo(s, 'a/grandma')).toEqual({
			claims: [await i.claims('l/W3')],
			inbox: null
		});
	});
});
