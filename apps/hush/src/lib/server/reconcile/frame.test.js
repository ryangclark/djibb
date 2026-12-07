// @ts-check
/**
 * The pure half of reconcile: `loadSnapshot` over the in-memory gateway,
 * then `plan` and `visibleTo` over what it returned. No djibb.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryDjibb } from '../djibb/memory.js';
import { SERVICE_ACCOUNT_ID } from '../djibb/gateway.js';
import { ids } from '../ids.js';
import { formatRosterSlot } from '$lib/records/rosterSlot.js';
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

/**
 * `seededWorld`, plus what `visibleTo` reads: the slots on the Exchange
 * List (shared with the service) and each one's roster line at its derived
 * id, as the BINDINGS say.
 *
 * @param {import('../ids.js').Keyring} ring
 * @param {{ world?: import('../djibb/memory.js').MemoryDjibb, removed?: string[] }} [opts]
 *   `removed`: slots whose card the Organizer deleted (their lines stay).
 */
async function rosteredWorld(ring, { world, removed = [] } = {}) {
	const w = world ?? (await seededWorld(ring));
	const i = ids(ring);
	const hush = w.gateway(SERVICE_ACCOUNT_ID);
	const at = '2026-12-06T00:00:00.000Z';
	/** @param {string} id @param {string} parent @param {string} name @param {string} description */
	const item = (id, parent, name, description) => ({
		name: /** @type {const} */ ('createListItem'),
		args: {
			item: {
				type: 'item',
				id,
				name,
				description,
				parent_element_ref: parent,
				references_entity_id: null,
				value: { value: 0, target_value: 1, unit: '' },
				time_created: at,
				time_updated: at,
				time_deleted: null,
				version: 0
			}
		}
	});
	if (!w.entities.get(EXCHANGE)) {
		await w.plant('a/grandma', EXCHANGE, 'Sherman Holiday Exchange');
	}
	w.setRole(EXCHANGE, SERVICE_ACCOUNT_ID, 'viewer');
	// Each list exists, owned by the one who brings it, with the service
	// its admin (S5): shared, where a line with an account brings it. The
	// kid's line has no account, so W3 is shared with nobody yet (S11).
	for (const [owner, list] of [
		['a/grandma', 'l/W1'],
		['a/mom', 'l/W2'],
		['a/mom', 'l/W3']
	]) {
		if (!w.entities.get(list)) await w.plant(owner, list, 'Wishlist');
		w.setRole(list, SERVICE_ACCOUNT_ID, 'admin');
	}
	w.setRole('l/W2', 'a/dad', 'admin');
	const live = BINDINGS.filter((b) => !removed.includes(b.slotId));
	await w
		.gateway('a/grandma')
		.apply(EXCHANGE, live.map((b) => item(b.slotId, EXCHANGE, b.slotId, '')));
	const roster = await i.roster(EXCHANGE);
	if (!w.entities.get(roster)) await hush.createOwned(roster, { name: 'Roster' });
	await hush.apply(
		roster,
		await Promise.all(
			BINDINGS.map(async (b) =>
				item(
					await i.rosterSlot(EXCHANGE, b.slotId),
					roster,
					b.slotId,
					formatRosterSlot({
						link: 1,
						accountId: b.accountId,
						wishlistId: b.wishlistId,
						lensId: null,
						unshared: [],
						revoked: false
					})
				)
			)
		)
	);
	return w;
}

/**
 * @param {import('../djibb/memory.js').MemoryDjibb} world
 * @param {import('../ids.js').Keyring} ring
 */
const loadRostered = (world, ring) =>
	loadSnapshot(world.gateway(SERVICE_ACCOUNT_ID), EXCHANGE, ids(ring));

describe('visibleTo', () => {
	it("gives a giver the Claims of every other participant's shared Wishlist, never their own, keyed by the list they browse", async () => {
		const i = ids(ringA);
		const s = await loadRostered(await rosteredWorld(ringA), ringA);
		const w2 = await i.claims('l/W2');
		expect(visibleTo(s, 'a/grandma')).toEqual({
			claims: {
				'l/W2': { claimsId: w2, wishlistId: 'l/W2' }
			},
			mine: { [w2]: [] },
			myCounts: { [w2]: {} },
			known: { [w2]: [] },
			signed: { [w2]: {} },
			given: { [w2]: [] },
			inbox: await i.inbox('a/grandma')
		});
	});

	describe('follows the run’s outcome, not only the snapshot (GH #208)', () => {
		/**
		 * @param {string} entityId
		 * @param {import('./execute.js').StepResult['outcome']} outcome
		 * @returns {import('./execute.js').StepResult}
		 */
		const granted = (entityId, outcome) => ({
			step: {
				type: 'ensureRole',
				entityId,
				accountId: 'a/grandma',
				role: 'checker',
				mode: 'exact',
				grant: 'claims',
				wishlistId: 'l/W2'
			},
			outcome
		});

		it('hands out no id for a grant the executor skipped (superseded)', async () => {
			const s = await loadRostered(await rosteredWorld(ringA), ringA);
			const w2 = await ids(ringA).claims('l/W2');
			expect(visibleTo(s, 'a/grandma', [granted(w2, 'changed')]).claims).toHaveProperty('l/W2');
			const v = visibleTo(s, 'a/grandma', [granted(w2, 'superseded')]);
			expect(v.claims).toEqual({});
			expect(v.mine).toEqual({});
			expect(JSON.stringify(v)).not.toContain(w2);
		});

		it('hands out no id for a grant taken back after its check, or a revoke this run', async () => {
			const s = await loadRostered(await rosteredWorld(ringA), ringA);
			const w2 = await ids(ringA).claims('l/W2');
			/** @type {import('./execute.js').StepResult} */
			const takenBack = {
				step: { type: 'ensureAbsent', entityId: w2, accountId: 'a/grandma' },
				outcome: 'changed'
			};
			expect(
				visibleTo(s, 'a/grandma', [granted(w2, 'changed'), takenBack]).claims
			).toEqual({});
			expect(visibleTo(s, 'a/grandma', [takenBack]).claims).toEqual({});
			// Someone else's revoke leaves the caller's id alone.
			expect(
				visibleTo(s, 'a/grandma', [
					{
						step: { type: 'ensureAbsent', entityId: w2, accountId: 'a/mom' },
						outcome: 'changed'
					}
				]).claims
			).toHaveProperty('l/W2');
		});
	});

	it('leaves both of a couple out of the Claims of the Wishlist they both bring', async () => {
		const s = await loadRostered(await rosteredWorld(ringA), ringA);
		for (const who of ['a/mom', 'a/dad']) {
			expect(Object.keys(visibleTo(s, who).claims)).toEqual(['l/W1']);
		}
	});

	it('hands out no Claims for a list that isn’t shared: the service not admin, or a linker who isn’t admin or owner', async () => {
		const world = await rosteredWorld(ringA);
		world.setRole('l/W2', SERVICE_ACCOUNT_ID, 'viewer');
		world.setRole('l/W1', 'a/grandma', null);
		world.setRole('l/W1', 'a/someone', 'owner');
		world.setRole('l/W1', 'a/grandma', 'editor');
		const s = await loadRostered(world, ringA);
		expect(visibleTo(s, 'a/grandma').claims).toEqual({});
		expect(visibleTo(s, 'a/mom').claims).toEqual({});
	});

	it('gives each caller only their own inbox', async () => {
		const i = ids(ringA);
		const s = await loadRostered(await rosteredWorld(ringA), ringA);
		expect(visibleTo(s, 'a/mom').inbox).toBe(await i.inbox('a/mom'));
		expect(visibleTo(s, 'a/dad').inbox).toBe(await i.inbox('a/dad'));
	});

	it('gives a caller with no binding nothing, even a member of the Exchange List', async () => {
		const world = await rosteredWorld(ringA);
		world.setRole(EXCHANGE, 'a/aunt', 'viewer');
		const s = await loadRostered(world, ringA);
		expect(visibleTo(s, 'a/aunt')).toEqual({
			claims: {},
			mine: {},
			myCounts: {},
			known: {},
			signed: {},
			given: {},
			inbox: null
		});
		expect(Object.keys(visibleTo(s, 'a/grandma').claims)).not.toEqual([]);
	});

	it('gives a caller whose slot was removed nothing, and nobody the Wishlist only a removed slot brought', async () => {
		const world = await rosteredWorld(ringA, { removed: ['i/grandma'] });
		const s = await loadRostered(world, ringA);
		expect(visibleTo(s, 'a/grandma')).toEqual({
			claims: {},
			mine: {},
			myCounts: {},
			known: {},
			signed: {},
			given: {},
			inbox: null
		});
		// W1 was grandma's: only her removed line brought it.
		expect(visibleTo(s, 'a/mom').claims['l/W1']).toBeUndefined();
	});

	it('never hands out an id the service does not own', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const i = ids(ringA);
		await world.plant('a/mallory', await i.claims('l/W1'));
		await hush.createOwned(await i.claims('l/W2'), { name: 'Claims' });
		const s = await loadRostered(
			await rosteredWorld(ringA, { world }),
			ringA
		);
		const w2 = await i.claims('l/W2');
		expect(visibleTo(s, 'a/grandma')).toEqual({
			claims: {
				'l/W2': { claimsId: w2, wishlistId: 'l/W2' }
			},
			mine: { [w2]: [] },
			myCounts: { [w2]: {} },
			known: { [w2]: [] },
			signed: { [w2]: {} },
			given: { [w2]: [] },
			inbox: null
		});
		expect(visibleTo(s, 'a/mom').claims).toEqual({});
	});
});
