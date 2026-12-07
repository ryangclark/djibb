// @ts-check
import { describe, expect, it } from 'vitest';
import { createMemoryDjibb } from '../djibb/memory.js';
import { SERVICE_ACCOUNT_ID } from '../djibb/gateway.js';
import { ExecuteError, execute } from './execute.js';
import { PushRefusedError } from '../djibb/gateway.js';
import { STEP_TYPES } from './steps.js';

const ENTITY = 'l/AAAAAAAAAAAAAAAAAAAAA';
const SECTION = 'g/AAAAAAAAAAAAAAAAAAAAA';
const ITEM = 'i/AAAAAAAAAAAAAAAAAAAAA';
const ONE = { value: 0, target_value: 1, unit: '' };
/** The derived Claims ids, as the service would compute them: here, ENTITY for every W. */
const CLAIMS_AT = { claimsIds: async () => [ENTITY] };

/** The per-member role mutators the executor sends (djibb #164). */
const ROLE_MUTATORS = ['changeMemberRole', 'removeMember'];

/**
 * What each role write did, in order.
 *
 * @param {import('../djibb/memory.js').MemoryDjibb} world
 */
const memberOutcomes = (world) =>
	world.outcomes
		.filter((o) => ROLE_MUTATORS.includes(o.name))
		.map((o) => o.outcome);

/** @returns {import('./steps.js').Step[]} One of every step type, in a sensible order. */
function everyStep() {
	return [
		{
			type: 'createOwned',
			entityId: ENTITY,
			olderIds: [],
			init: {
				name: 'Hush claims',
				description: 'Hush claims for: l/W',
				sections: [{ id: SECTION, name: 'Claims' }]
			}
		},
		{
			type: 'ensureRole',
			entityId: ENTITY,
			accountId: 'a/grandma',
			role: 'viewer',
			mode: 'exact', grant: 'exchange'
		},
		{
			type: 'ensureRole',
			entityId: ENTITY,
			accountId: 'a/stray',
			role: 'checker',
			mode: 'exact', grant: 'exchange'
		},
		{ type: 'ensureAbsent', entityId: ENTITY, accountId: 'a/stray' },
		{
			type: 'ensureItem',
			entityId: ENTITY,
			item: {
				id: ITEM,
				parentId: SECTION,
				name: 'p/1',
				description: 'Exchange: l/x',
				referencesEntityId: null,
				value: ONE
			}
		},
		{
			type: 'ensureItemFields',
			entityId: ENTITY,
			itemId: ITEM,
			fields: { description: 'Exchange: l/x\nSeen' },
			plannedFrom: { description: 'Exchange: l/x' }
		},
		{
			type: 'ensureItemQuantity',
			entityId: ENTITY,
			itemId: ITEM,
			value: { ...ONE, value: 1 },
			plannedFrom: ONE
		},
		{ type: 'ensureArchived', entityId: ENTITY, itemId: ITEM },
		{
			type: 'ensureGiftees',
			entityId: ENTITY,
			wishlistId: 'l/W',
			accounts: ['a/grandma']
		},
		{
			type: 'ensureNotice',
			accountId: 'a/grandma',
			kind: 'names-drawn',
			dedupeKey: 'l/x:1'
		}
	];
}

/** @param {import('../djibb/memory.js').MemoryDjibb} world */
function stateOf(world) {
	const e = world.entities.get(ENTITY);
	return e && { rules: e.rules, elements: [...e.elements.values()] };
}

describe('execute', () => {
	it('has a handler for every step type, and applies them all', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const steps = everyStep();
		expect(new Set(steps.map((s) => s.type))).toEqual(new Set(STEP_TYPES));

		/** @type {unknown[]} */
		const notices = [];
		const done = await execute(hush, steps, {
			onNotice: async (s) => void notices.push(s),
			...CLAIMS_AT
		});
		expect(done.map((d) => d.outcome)).toEqual([
			'sent',
			'changed',
			'changed',
			'changed',
			'changed',
			'changed',
			'changed',
			'changed',
			'changed',
			'sent'
		]);

		const e = world.entities.get(ENTITY);
		expect(e?.description).toBe('Hush claims for: l/W\nGiftee: a/grandma');
		expect(e?.rules.authorized_accounts).toEqual({
			[SERVICE_ACCOUNT_ID]: { role: 'owner' },
			'a/grandma': { role: 'viewer' }
		});
		const item = e?.elements.get(ITEM);
		expect(item).toMatchObject({
			description: 'Exchange: l/x\nSeen',
			archived: true
		});
		expect(item?.value.value).toBe(1);
		expect(notices).toEqual([steps[9]]);
	});

	it('is idempotent: a second run changes nothing', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const steps = everyStep().filter((s) => s.type !== 'ensureArchived');
		await execute(hush, steps, CLAIMS_AT);
		const after = structuredClone(stateOf(world));
		const again = await execute(hush, steps, CLAIMS_AT);
		expect(stateOf(world)).toEqual(after);
		expect(world.entities.size).toBe(1);
		// Role deltas read first, so a repeat writes no rules at all.
		expect(
			again
				.filter(
					(d) => d.step.type === 'ensureRole' || d.step.type === 'ensureAbsent'
				)
				.map((d) => d.outcome)
		).toEqual(['unchanged', 'changed', 'changed']);
		// Item steps read first too: already as wanted, nothing sent.
		expect(
			again
				.filter(
					(d) =>
						d.step.type === 'ensureItemFields' ||
						d.step.type === 'ensureItemQuantity'
				)
				.map((d) => d.outcome)
		).toEqual(['unchanged', 'unchanged']);
	});

	it('the notice handler is a no-op by default and the step carries no content', async () => {
		const world = createMemoryDjibb();
		const step = /** @type {import('./steps.js').Step} */ (
			everyStep().find((s) => s.type === 'ensureNotice')
		);
		const done = await execute(world.gateway(SERVICE_ACCOUNT_ID), [step]);
		expect(done).toEqual([{ step, outcome: 'sent' }]);
		expect(Object.keys(step).sort()).toEqual([
			'accountId',
			'dedupeKey',
			'kind',
			'type'
		]);
		expect(world.pushes).toEqual([]);
	});

	describe('role deltas', () => {
		/**
		 * Set one member's role straight into the world, as a human would.
		 *
		 * @param {import('../djibb/memory.js').MemoryDjibb} world
		 * @param {string} account
		 * @param {string} role
		 */
		function humanSets(world, account, role) {
			const e = /** @type {any} */ (world.entities.get(ENTITY));
			e.rules = {
				...e.rules,
				authorized_accounts: {
					...e.rules.authorized_accounts,
					[account]: { role }
				}
			};
		}

		it('never overwrite a concurrent change to a different member, with no retry', async () => {
			const world = createMemoryDjibb();
			const hush = world.gateway(SERVICE_ACCOUNT_ID);
			await hush.createOwned(ENTITY, { name: 'Shared' });
			// A co-organizer's edit to someone else lands between the
			// executor's read and its write.
			world.interleave(() => humanSets(world, 'a/aunt', 'editor'));
			const done = await execute(hush, [
				{
					type: 'ensureRole',
					entityId: ENTITY,
					accountId: 'a/grandma',
					role: 'viewer',
					mode: 'atLeast', grant: 'exchange'
				}
			]);
			expect(done[0].outcome).toBe('changed');
			// One write, applied first time: it only ever names a/grandma.
			expect(memberOutcomes(world)).toEqual(['applied']);
			expect(world.entities.get(ENTITY)?.rules.authorized_accounts).toEqual({
				[SERVICE_ACCOUNT_ID]: { role: 'owner' },
				'a/aunt': { role: 'editor' },
				'a/grandma': { role: 'viewer' }
			});
		});

		it('go stale on a concurrent change to the same member, then reread and re-resolve', async () => {
			const world = createMemoryDjibb();
			const hush = world.gateway(SERVICE_ACCOUNT_ID);
			await hush.createOwned(ENTITY, { name: 'Claims' });
			// The executor reads "not a member" and writes with expectedRole
			// null; before it lands, a/grandma becomes a checker.
			world.interleave(() => humanSets(world, 'a/grandma', 'checker'));
			const done = await execute(hush, [
				{
					type: 'ensureRole',
					entityId: ENTITY,
					accountId: 'a/grandma',
					role: 'viewer',
					mode: 'exact', grant: 'exchange'
				}
			]);
			expect(memberOutcomes(world)).toEqual(['stale', 'applied']);
			expect(done[0].outcome).toBe('changed');
			expect(
				world.entities.get(ENTITY)?.rules.authorized_accounts['a/grandma']
			).toEqual({
				role: 'viewer'
			});
		});

		it('give up as a conflict when the member keeps moving', async () => {
			const world = createMemoryDjibb();
			const hush = world.gateway(SERVICE_ACCOUNT_ID);
			await hush.createOwned(ENTITY, { name: 'Shared' });
			const roles = ['viewer', 'checker', 'editor', 'viewer'];
			humanSets(world, 'a/h0', roles[0]);
			for (const role of roles.slice(1)) {
				world.interleave(() => humanSets(world, 'a/h0', role));
			}
			const err = await execute(
				hush,
				[{ type: 'ensureAbsent', entityId: ENTITY, accountId: 'a/h0' }],
				{ maxAttempts: 2 }
			).catch((e) => e);
			expect(err).toBeInstanceOf(ExecuteError);
			expect(err.failure.code).toBe('conflict');
			expect(memberOutcomes(world)).toEqual(['stale', 'stale']);
		});

		it('never touch the owner row', async () => {
			const world = createMemoryDjibb();
			const hush = world.gateway(SERVICE_ACCOUNT_ID);
			await hush.createOwned(ENTITY, { name: 'Claims' });
			for (const step of /** @type {import('./steps.js').Step[]} */ ([
				{
					type: 'ensureAbsent',
					entityId: ENTITY,
					accountId: SERVICE_ACCOUNT_ID
				},
				{
					type: 'ensureRole',
					entityId: ENTITY,
					accountId: SERVICE_ACCOUNT_ID,
					role: 'viewer',
					mode: 'exact', grant: 'exchange'
				}
			])) {
				const err = await execute(hush, [step]).catch((e) => e);
				expect(err.failure.code).toBe('guard');
			}
			expect(world.pushes).toHaveLength(1); // the create only
		});

		it('never grant admin or owner (never-do #3)', async () => {
			const world = createMemoryDjibb();
			const hush = world.gateway(SERVICE_ACCOUNT_ID);
			await hush.createOwned(ENTITY, { name: 'Claims' });
			for (const role of ['admin', 'owner']) {
				const err = await execute(hush, [
					{
						type: 'ensureRole',
						entityId: ENTITY,
						accountId: 'a/x',
						role: /** @type {any} */ (role),
						mode: 'exact', grant: 'exchange'
					}
				]).catch((e) => e);
				expect(err.failure.code).toBe('guard');
			}
		});
	});

	it('stops at the first failure, reporting what was done', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/mallory', ENTITY);
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const err = await execute(hush, [
			{
				type: 'ensureNotice',
				accountId: 'a/x',
				kind: 'reveal',
				dedupeKey: 'k'
			},
			{
				type: 'createOwned',
				entityId: ENTITY,
				olderIds: [],
				init: { name: 'Claims' }
			},
			{
				type: 'ensureRole',
				entityId: ENTITY,
				accountId: 'a/x',
				role: 'checker',
				mode: 'exact', grant: 'exchange'
			}
		]).catch((e) => e);
		expect(err).toBeInstanceOf(ExecuteError);
		expect(err.done).toHaveLength(1);
		expect(err.failure.code).toBe('ownerCheck');
		expect(err.failure.step.type).toBe('createOwned');
		// Nothing was written into the squatter's entity.
		expect(world.entities.get(ENTITY)?.rules.authorized_accounts).toEqual({
			'a/mallory': { role: 'owner' }
		});
	});

	it("maps djibb's refusals into step error codes", async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, { name: 'Claims' });
		// Item steps read first, so a missing item is a missing step, not a
		// write djibb would ack silently.
		const gone = await execute(hush, [
			{
				type: 'ensureItemFields',
				entityId: ENTITY,
				itemId: ITEM,
				fields: { name: 'x' },
				plannedFrom: { name: 'w' }
			}
		]).catch((e) => e);
		expect(gone.failure.code).toBe('missing');
		expect(world.pushes).toHaveLength(1); // the create only

		await world.plant('a/mallory', 'l/BAAAAAAAAAAAAAAAAAAAA');
		const unreadable = await execute(hush, [
			{
				type: 'ensureRole',
				entityId: 'l/BAAAAAAAAAAAAAAAAAAAA',
				accountId: 'a/x',
				role: 'viewer',
				mode: 'exact', grant: 'exchange'
			}
		]).catch((e) => e);
		expect(unreadable.failure.code).toBe('missing');

		const forbidden = await execute(hush, [
			{
				type: 'ensureArchived',
				entityId: 'l/BAAAAAAAAAAAAAAAAAAAA',
				itemId: ITEM
			}
		]).catch((e) => e);
		// Item steps read first, so an entity the service can't read is
		// missing before anything is sent.
		expect(forbidden.failure.code).toBe('missing');
	});
});

describe('ensureRole modes', () => {
	/**
	 * A hush-owned List where a human already holds `role`.
	 *
	 * @param {string} [role]
	 */
	async function sharedWith(role) {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, { name: 'Shared' });
		if (role) setAunt(world, role);
		return { world, hush };
	}

	/**
	 * Write the aunt's role straight into the world, as a human would.
	 *
	 * @param {import('../djibb/memory.js').MemoryDjibb} world
	 * @param {string} role
	 */
	function setAunt(world, role) {
		const e = /** @type {any} */ (world.entities.get(ENTITY));
		e.rules = {
			...e.rules,
			authorized_accounts: {
				...e.rules.authorized_accounts,
				'a/aunt': { role }
			}
		};
	}

	/** @param {import('../djibb/memory.js').MemoryDjibb} world */
	const auntRole = (world) =>
		world.entities.get(ENTITY)?.rules.authorized_accounts['a/aunt']?.role;

	/** @param {import('../djibb/memory.js').MemoryDjibb} world */
	const ruleWrites = (world) =>
		world.pushes.filter((p) => ROLE_MUTATORS.includes(p.names[0])).length;

	/**
	 * @param {import('./steps.js').GrantableRole} role
	 * @param {import('./steps.js').RoleMode} mode
	 * @returns {import('./steps.js').Step}
	 */
	const grant = (role, mode) => ({
		type: 'ensureRole',
		entityId: ENTITY,
		accountId: 'a/aunt',
		role,
		mode,
		grant: 'shared-list'
	});

	it('atLeast does not demote an editor to viewer', async () => {
		const { world, hush } = await sharedWith('editor');
		const done = await execute(hush, [grant('viewer', 'atLeast')]);
		expect(done[0].outcome).toBe('unchanged');
		expect(auntRole(world)).toBe('editor');
		expect(ruleWrites(world)).toBe(0);
	});

	it('atLeast promotes a viewer to checker', async () => {
		const { world, hush } = await sharedWith('viewer');
		const done = await execute(hush, [grant('checker', 'atLeast')]);
		expect(done[0].outcome).toBe('changed');
		expect(auntRole(world)).toBe('checker');
	});

	it('atLeast grants to an account with no role', async () => {
		const { world, hush } = await sharedWith();
		const done = await execute(hush, [grant('viewer', 'atLeast')]);
		expect(done[0].outcome).toBe('changed');
		expect(auntRole(world)).toBe('viewer');
	});

	it('exact demotes', async () => {
		const { world, hush } = await sharedWith('editor');
		const done = await execute(hush, [grant('viewer', 'exact')]);
		expect(done[0].outcome).toBe('changed');
		expect(auntRole(world)).toBe('viewer');
	});

	it('atLeast treats admin and owner as above every target', async () => {
		for (const role of ['admin', 'owner']) {
			const { world, hush } = await sharedWith(role);
			const done = await execute(hush, [grant('editor', 'atLeast')]);
			expect(done[0].outcome).toBe('unchanged');
			expect(auntRole(world)).toBe(role);
			expect(ruleWrites(world)).toBe(0);
		}
	});

	it('exact on an owner is still refused', async () => {
		const { world, hush } = await sharedWith('owner');
		const err = await execute(hush, [grant('editor', 'exact')]).catch((e) => e);
		expect(err.failure.code).toBe('guard');
		expect(auntRole(world)).toBe('owner');
	});

	it('atLeast holds when a human promotes the account between the read and the write', async () => {
		const { world, hush } = await sharedWith('viewer');
		// The executor reads `viewer` and decides to write `checker`. Before
		// its write lands, a human makes the aunt an editor. The write misses
		// its CAS, and the re-read must resolve the mode again.
		world.interleave(() => setAunt(world, 'editor'));
		const done = await execute(hush, [grant('checker', 'atLeast')]);
		expect(memberOutcomes(world)).toEqual(['stale']);
		expect(done[0].outcome).toBe('unchanged');
		expect(auntRole(world)).toBe('editor');
	});

	it('exact, in the same race, sets the role on the retry (the contrast)', async () => {
		const { world, hush } = await sharedWith('viewer');
		world.interleave(() => setAunt(world, 'editor'));
		const done = await execute(hush, [grant('checker', 'exact')]);
		expect(done[0].outcome).toBe('changed');
		expect(auntRole(world)).toBe('checker');
	});

	it('refuses a step with no mode: there is no default', async () => {
		const { world, hush } = await sharedWith('viewer');
		const step = /** @type {any} */ ({
			...grant('checker', 'exact'),
			mode: undefined
		});
		const err = await execute(hush, [step]).catch((e) => e);
		expect(err.failure.code).toBe('guard');
		expect(auntRole(world)).toBe('viewer');
	});

	it('refuses a step with no grant kind: there is no default either (GH #199)', async () => {
		const { world, hush } = await sharedWith('viewer');
		const step = /** @type {any} */ ({
			...grant('checker', 'exact'),
			grant: undefined
		});
		const err = await execute(hush, [step]).catch((e) => e);
		expect(err.failure.code).toBe('guard');
		expect(auntRole(world)).toBe('viewer');
	});

	it('refuses a Claims grant that is anything but an exact checker naming its Wishlist', async () => {
		const { world, hush } = await sharedWith();
		const claims = /** @type {const} */ ({
			...grant('checker', 'exact'),
			grant: 'claims',
			wishlistId: 'l/W'
		});
		for (const bad of [
			{ ...claims, role: 'viewer' },
			{ ...claims, mode: 'atLeast' },
			{ ...claims, wishlistId: '' }
		]) {
			const err = await execute(hush, [/** @type {any} */ (bad)]).catch(
				(e) => e
			);
			expect(err.failure.code).toBe('guard');
		}
		expect(auntRole(world)).toBeUndefined();
		const done = await execute(hush, [claims]);
		expect(done[0].outcome).toBe('changed');
		expect(auntRole(world)).toBe('checker');
	});
});

describe('ensureGiftees (GH #204)', () => {
	const W = 'l/W';
	/** @param {string} description */
	async function claimsWith(description) {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, { name: 'Hush claims', description });
		return { world, hush };
	}
	/** @param {string[]} accounts @returns {import('./steps.js').Step} */
	const record = (accounts) => ({ type: 'ensureGiftees', entityId: ENTITY, wishlistId: W, accounts });
	/** @param {import('../djibb/memory.js').MemoryDjibb} world */
	const description = (world) => world.entities.get(ENTITY)?.description;

	it('adds only the missing giftees, never removes one, and is a no-op when all are there', async () => {
		const { world, hush } = await claimsWith(`Hush claims for: ${W}\nGiftee: a/joe`);
		const done = await execute(hush, [record(['a/may', 'a/joe'])], CLAIMS_AT);
		expect(done[0].outcome).toBe('changed');
		expect(description(world)).toBe(`Hush claims for: ${W}\nGiftee: a/joe\nGiftee: a/may`);
		const again = await execute(hush, [record(['a/may'])], CLAIMS_AT);
		expect(again[0].outcome).toBe('unchanged');
		expect(description(world)).toBe(`Hush claims for: ${W}\nGiftee: a/joe\nGiftee: a/may`);
	});

	it('merges with a giftee another reconcile recorded between its read and its write', async () => {
		const { world, hush } = await claimsWith(`Hush claims for: ${W}`);
		world.interleave(() => {
			const e = /** @type {any} */ (world.entities.get(ENTITY));
			e.description = `Hush claims for: ${W}\nGiftee: a/ann`;
		});
		await execute(hush, [record(['a/joe'])], CLAIMS_AT);
		expect(description(world)).toBe(`Hush claims for: ${W}\nGiftee: a/ann\nGiftee: a/joe`);
	});

	it('refuses an entity that isn’t that W’s Claims', async () => {
		const { world, hush } = await claimsWith('Hush claims for: l/OTHER');
		const err = await execute(hush, [record(['a/joe'])], CLAIMS_AT).catch((e) => e);
		expect(err.failure.code).toBe('guard');
		expect(description(world)).toBe('Hush claims for: l/OTHER');
	});

	it('refuses to write anywhere but the derived Claims id of the W it names, and without the ids at all', async () => {
		const { world, hush } = await claimsWith(`Hush claims for: ${W}`);
		const elsewhere = { claimsIds: async () => ['l/SomeOtherIdAAAAAAAAA'] };
		const err = await execute(hush, [record(['a/joe'])], elsewhere).catch((e) => e);
		expect(err.failure.code).toBe('guard');
		const none = await execute(hush, [record(['a/joe'])]).catch((e) => e);
		expect(none.failure.code).toBe('guard');
		expect(description(world)).toBe(`Hush claims for: ${W}`);
	});
});

describe('item steps: compare-and-set against the planned value', () => {
	const PLANNED = { target_value: 1, unit: '', value: 0 };

	/**
	 * Claims(W) with one claim row at `PLANNED`, written in djibb's
	 * canonical key order.
	 */
	async function withClaim() {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, {
			name: 'Claims',
			sections: [{ id: SECTION, name: 'Claims' }]
		});
		await execute(hush, [
			{
				type: 'ensureItem',
				entityId: ENTITY,
				item: {
					id: ITEM,
					parentId: SECTION,
					name: 'i/wish',
					description: 'Exchange: l/x',
					referencesEntityId: null,
					value: PLANNED
				}
			}
		]);
		return { world, hush };
	}

	/** @param {import('../djibb/memory.js').MemoryDjibb} world */
	const item = (world) =>
		/** @type {any} */ (world.entities.get(ENTITY)?.elements.get(ITEM));
	/** @param {import('../djibb/memory.js').MemoryDjibb} world */
	const itemWrites = (world) =>
		world.outcomes.filter(
			(o) => o.name === 'setItemQuantity' || o.name === 'setItemFields'
		);

	/** @param {number} value @returns {import('./steps.js').EnsureItemQuantityStep} */
	const restore = (value) => ({
		type: 'ensureItemQuantity',
		entityId: ENTITY,
		itemId: ITEM,
		value: { ...PLANNED, value },
		plannedFrom: PLANNED
	});

	describe('ensureItemQuantity', () => {
		it('writes with expected set to the planned value', async () => {
			const { world, hush } = await withClaim();
			const done = await execute(hush, [restore(1)]);
			expect(done[0].outcome).toBe('changed');
			expect(item(world).value.value).toBe(1);
			const sent = world.pushes.at(-1);
			expect(sent?.names).toEqual(['setItemQuantity']);
			expect(world.lastArgs()?.expected).toEqual({ quantity: PLANNED });
		});

		it('is unchanged, sending nothing, when the item is already at the value', async () => {
			const { world, hush } = await withClaim();
			const done = await execute(hush, [restore(0)]);
			expect(done[0].outcome).toBe('unchanged');
			expect(itemWrites(world)).toEqual([]);
		});

		it('never undoes a claim that lands between the read and the write', async () => {
			const { world, hush } = await withClaim();
			// A giver claims 2 just before the service's write lands.
			world.interleave(() => {
				item(world).value = { ...PLANNED, value: 2 };
			});
			const done = await execute(hush, [restore(1)]);
			expect(itemWrites(world).map((o) => o.outcome)).toEqual(['stale']);
			expect(done[0].outcome).toBe('superseded');
			expect(item(world).value.value).toBe(2);
		});

		it('leaves an item that moved before the step alone, sending nothing', async () => {
			const { world, hush } = await withClaim();
			item(world).value = { ...PLANNED, value: 3 };
			const done = await execute(hush, [restore(1)]);
			expect(done[0].outcome).toBe('superseded');
			expect(itemWrites(world)).toEqual([]);
			expect(item(world).value.value).toBe(3);
		});

		it('compares values regardless of key order', async () => {
			const { world, hush } = await withClaim();
			const done = await execute(hush, [
				{ ...restore(1), plannedFrom: { value: 0, unit: '', target_value: 1 } }
			]);
			expect(done[0].outcome).toBe('changed');
			expect(item(world).value.value).toBe(1);
		});

		it("ends as a conflict, not a loop, when djibb's stored key order defeats the CAS", async () => {
			const { world, hush } = await withClaim();
			// A row stored in another key order, which only a write outside
			// djibb's mutator path (direct SQL, a legacy row) can leave: djibb
			// compares the stored JSON string, so no expected can ever match.
			item(world).value = { value: 0, target_value: 1, unit: '' };
			const err = await execute(hush, [restore(1)], { maxAttempts: 2 }).catch(
				(e) => e
			);
			expect(err.failure.code).toBe('conflict');
			expect(err.failure.message).toMatch(/key order/);
			expect(item(world).value.value).toBe(0);
		});

		it('is missing when the item is gone', async () => {
			const { world, hush } = await withClaim();
			item(world).archived = true;
			const err = await execute(hush, [restore(1)]).catch((e) => e);
			expect(err.failure.code).toBe('missing');
		});
	});

	describe('ensureItemFields', () => {
		/** @param {string} description @returns {import('./steps.js').EnsureItemFieldsStep} */
		const sign = (description) => ({
			type: 'ensureItemFields',
			entityId: ENTITY,
			itemId: ITEM,
			fields: { description },
			plannedFrom: { description: 'Exchange: l/x' }
		});

		it('writes with expected set to the planned values of the fields it sets', async () => {
			const { world, hush } = await withClaim();
			const done = await execute(hush, [
				sign('Exchange: l/x\nSigned: a/grandma')
			]);
			expect(done[0].outcome).toBe('changed');
			expect(item(world).description).toBe('Exchange: l/x\nSigned: a/grandma');
			expect(world.lastArgs()?.expected).toEqual({
				description: 'Exchange: l/x'
			});
		});

		it('never overwrites an edit to the same field that lands between the read and the write', async () => {
			const { world, hush } = await withClaim();
			world.interleave(() => {
				item(world).description = 'Exchange: l/x\nSign: on the day';
			});
			const done = await execute(hush, [
				sign('Exchange: l/x\nSigned: a/grandma')
			]);
			expect(itemWrites(world).map((o) => o.outcome)).toEqual(['stale']);
			expect(done[0].outcome).toBe('superseded');
			expect(item(world).description).toBe('Exchange: l/x\nSign: on the day');
		});

		it('lets an edit to a different field stand, with no retry', async () => {
			const { world, hush } = await withClaim();
			world.interleave(() => {
				item(world).name = 'i/renamed';
			});
			const done = await execute(hush, [sign('Exchange: l/x\nSeen')]);
			expect(itemWrites(world).map((o) => o.outcome)).toEqual(['applied']);
			expect(done[0].outcome).toBe('changed');
			expect(item(world)).toMatchObject({
				name: 'i/renamed',
				description: 'Exchange: l/x\nSeen'
			});
		});

		it('is unchanged when the fields already hold', async () => {
			const { world, hush } = await withClaim();
			const done = await execute(hush, [
				{
					...sign('Exchange: l/x'),
					plannedFrom: { description: 'Exchange: l/x' }
				}
			]);
			expect(done[0].outcome).toBe('unchanged');
			expect(itemWrites(world)).toEqual([]);
		});

		it('refuses a step whose planned values do not cover exactly the fields it sets', async () => {
			const { world, hush } = await withClaim();
			const err = await execute(hush, [
				{ ...sign('x'), fields: { description: 'x', name: 'y' } }
			]).catch((e) => e);
			expect(err.failure.code).toBe('guard');
			expect(itemWrites(world)).toEqual([]);
		});
	});
});

describe('final refusals (djibb #164)', () => {
	/**
	 * The service's gateway with `apply` replaced for role writes.
	 *
	 * @param {import('../djibb/memory.js').MemoryDjibb} world
	 * @param {(entityId: string, mutations: import('../djibb/gateway.js').Mutation[]) => Promise<void>} onRoleWrite
	 * @returns {import('../djibb/gateway.js').DjibbGateway}
	 */
	function intercepting(world, onRoleWrite) {
		const inner = world.gateway(SERVICE_ACCOUNT_ID);
		return {
			...inner,
			async apply(entityId, mutations) {
				if (ROLE_MUTATORS.includes(mutations[0]?.name))
					return onRoleWrite(entityId, mutations);
				return inner.apply(entityId, mutations);
			}
		};
	}

	it('a permanent refusal is final: never retried, mapped with its reason', async () => {
		const world = createMemoryDjibb();
		await world
			.gateway(SERVICE_ACCOUNT_ID)
			.createOwned(ENTITY, { name: 'Claims' });
		// Stored rules with two owners: djibb refuses every member write as
		// corrupt_rules, and a re-read would see the same thing forever.
		/** @type {any} */ (world.entities.get(ENTITY)).rules.authorized_accounts[
			'a/twin'
		] = {
			role: 'owner'
		};
		const err = await execute(
			world.gateway(SERVICE_ACCOUNT_ID),
			[
				{
					type: 'ensureRole',
					entityId: ENTITY,
					accountId: 'a/x',
					role: 'viewer',
					mode: 'exact', grant: 'exchange'
				}
			],
			{ maxAttempts: 5 }
		).catch((e) => e);
		expect(err).toBeInstanceOf(ExecuteError);
		expect(err.failure).toMatchObject({
			code: 'corrupt',
			reason: 'corrupt_rules'
		});
		expect(memberOutcomes(world)).toEqual([
			{ status: 'precondition', reason: 'corrupt_rules' }
		]);
	});

	it.each([
		['auth', 'owner_protected', 'guard'],
		['precondition', 'last_owner', 'guard'],
		['precondition', 'single_owner', 'guard'],
		['precondition', 'corrupt_rules', 'corrupt']
	])(
		'%s/%s is final, sent once, mapped to %s',
		async (status, reason, code) => {
			const world = createMemoryDjibb();
			await world
				.gateway(SERVICE_ACCOUNT_ID)
				.createOwned(ENTITY, { name: 'Shared' });
			let sends = 0;
			const gw = intercepting(world, async () => {
				sends++;
				throw new PushRefusedError([
					{ mutationId: 1, status: /** @type {any} */ (status), reason }
				]);
			});
			const err = await execute(gw, [
				{
					type: 'ensureRole',
					entityId: ENTITY,
					accountId: 'a/x',
					role: 'checker',
					mode: 'atLeast', grant: 'exchange'
				}
			]).catch((e) => e);
			expect(sends).toBe(1);
			expect(err.failure).toMatchObject({ code, reason });
		}
	);

	it('ensureAbsent on a non-member is unchanged before anything is sent', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, { name: 'Claims' });
		const done = await execute(hush, [
			{ type: 'ensureAbsent', entityId: ENTITY, accountId: 'a/x' }
		]);
		expect(done[0].outcome).toBe('unchanged');
		expect(memberOutcomes(world)).toEqual([]);
	});

	it('re-checks a grant’s premise just before writing it, and skips it as superseded when it no longer holds', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/may', ENTITY, 'Wishlist');
		world.setRole(ENTITY, SERVICE_ACCOUNT_ID, 'admin');
		/** @type {string[]} */
		const asked = [];
		const done = await execute(
			world.gateway(SERVICE_ACCOUNT_ID),
			[
				{ type: 'ensureRole', entityId: ENTITY, accountId: 'a/joe', role: 'viewer', mode: 'atLeast', grant: 'exchange' },
				{ type: 'ensureRole', entityId: ENTITY, accountId: 'a/ann', role: 'viewer', mode: 'atLeast', grant: 'exchange' },
				{ type: 'ensureAbsent', entityId: ENTITY, accountId: 'a/x', onlyIf: 'viewer' }
			],
			{
				premise: async (step) => {
					asked.push(step.accountId);
					return step.accountId !== 'a/joe';
				}
			}
		);
		expect(asked).toEqual(['a/joe', 'a/ann']);
		expect(done.map((d) => d.outcome)).toEqual(['superseded', 'changed', 'unchanged']);
		const rules = world.entities.get(ENTITY)?.rules.authorized_accounts;
		expect(rules?.['a/joe']).toBeUndefined();
		expect(rules?.['a/ann']).toEqual({ role: 'viewer' });
	});

	it('ensureAbsent onlyIf viewer removes a viewer, and leaves a human-granted editor alone', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/may', ENTITY, 'Wishlist');
		world.setRole(ENTITY, SERVICE_ACCOUNT_ID, 'admin');
		world.setRole(ENTITY, 'a/joe', 'viewer');
		world.setRole(ENTITY, 'a/ann', 'editor');
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const done = await execute(hush, [
			{
				type: 'ensureAbsent',
				entityId: ENTITY,
				accountId: 'a/joe',
				onlyIf: 'viewer'
			},
			{
				type: 'ensureAbsent',
				entityId: ENTITY,
				accountId: 'a/ann',
				onlyIf: 'viewer'
			},
			// The owner is never touched: onlyIf viewer makes it a quiet no-op.
			{
				type: 'ensureAbsent',
				entityId: ENTITY,
				accountId: 'a/may',
				onlyIf: 'viewer'
			}
		]);
		expect(done.map((d) => d.outcome)).toEqual([
			'changed',
			'unchanged',
			'unchanged'
		]);
		const rules = world.entities.get(ENTITY)?.rules.authorized_accounts;
		expect(rules?.['a/joe']).toBeUndefined();
		expect(rules?.['a/ann']).toEqual({ role: 'editor' });
		expect(rules?.['a/may']).toEqual({ role: 'owner' });
	});

	it('ensureAbsent onlyIf viewer re-checks on a re-read: a promotion that lands mid-retry survives', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/may', ENTITY, 'Wishlist');
		world.setRole(ENTITY, SERVICE_ACCOUNT_ID, 'admin');
		world.setRole(ENTITY, 'a/joe', 'viewer');
		world.interleave(() => world.setRole(ENTITY, 'a/joe', 'editor'));
		const done = await execute(world.gateway(SERVICE_ACCOUNT_ID), [
			{
				type: 'ensureAbsent',
				entityId: ENTITY,
				accountId: 'a/joe',
				onlyIf: 'viewer'
			}
		]);
		expect(memberOutcomes(world)).toEqual(['stale']);
		expect(done[0].outcome).toBe('unchanged');
		expect(
			world.entities.get(ENTITY)?.rules.authorized_accounts['a/joe']
		).toEqual({ role: 'editor' });
	});

	it('a concurrent removal comes back stale (djibb checks expectedRole first), and ends with the member gone', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, { name: 'Claims' });
		/** @type {any} */ (world.entities.get(ENTITY)).rules.authorized_accounts[
			'a/x'
		] = {
			role: 'checker'
		};
		world.interleave(() => {
			delete (
				/** @type {any} */ (world.entities.get(ENTITY)).rules
					.authorized_accounts['a/x']
			);
		});
		const done = await execute(hush, [
			{ type: 'ensureAbsent', entityId: ENTITY, accountId: 'a/x' }
		]);
		expect(memberOutcomes(world)).toEqual(['stale']);
		// Over HTTP the executor can't tell its remove from the concurrent one:
		// the member is gone as it wanted, so it counts the step as done.
		expect(done[0].outcome).toBe('changed');
		expect(
			world.entities.get(ENTITY)?.rules.authorized_accounts['a/x']
		).toBeUndefined();
	});
});

describe('every write is confirmed by reading back', () => {
	const MALLORY_LIST = 'l/MalloryListAAAAAAAAA';

	/**
	 * A list Mallory owns, which the service can read but not write
	 * (viewer), holding one item of Mallory's.
	 */
	async function readOnlyList() {
		const world = createMemoryDjibb();
		const mallory = world.gateway('a/mallory');
		await mallory.createOwned(MALLORY_LIST, {
			name: 'Shared',
			sections: [{ id: SECTION, name: 'Wishes' }]
		});
		/** @type {any} */ (
			world.entities.get(MALLORY_LIST)
		).rules.authorized_accounts[SERVICE_ACCOUNT_ID] = { role: 'viewer' };
		await execute(mallory, [
			{
				type: 'ensureItem',
				entityId: MALLORY_LIST,
				item: {
					id: ITEM,
					parentId: SECTION,
					name: 'Scarf',
					description: '',
					referencesEntityId: null,
					value: ONE
				}
			}
		]);
		return world;
	}

	/**
	 * The service's gateway over a transport that loses the response to a
	 * push that committed as a refusal: the retry, with the same client and
	 * mutation ids, is acked as already processed, so `apply` resolves
	 * cleanly. This is what the HTTP adapter's same-client retry can do
	 * after a network fault or a 5xx.
	 *
	 * @param {import('../djibb/memory.js').MemoryDjibb} world
	 * @returns {import('../djibb/gateway.js').DjibbGateway}
	 */
	function losingRefusals(world) {
		const inner = world.gateway(SERVICE_ACCOUNT_ID);
		return {
			...inner,
			async apply(entityId, mutations) {
				try {
					await inner.apply(entityId, mutations);
				} catch (err) {
					if (!(err instanceof PushRefusedError)) throw err;
					// Response lost; the retry is acked with no refusals.
				}
			}
		};
	}

	/** @type {import('./steps.js').EnsureItemStep} */
	const newItem = {
		type: 'ensureItem',
		entityId: MALLORY_LIST,
		item: {
			id: 'i/ServiceItemAAAAAAAAA',
			parentId: SECTION,
			name: 'p/1',
			description: '',
			referencesEntityId: null,
			value: ONE
		}
	};

	it('ensureItem fails, not "sent", when a lost refusal means nothing was created', async () => {
		const world = await readOnlyList();
		const err = await execute(losingRefusals(world), [newItem]).catch((e) => e);
		expect(err).toBeInstanceOf(ExecuteError);
		expect(err.failure.code).toBe('unconfirmed');
		expect(
			world.entities.get(MALLORY_LIST)?.elements.has(newItem.item.id)
		).toBe(false);
	});

	it('ensureArchived fails, not "sent", when a lost refusal means nothing was archived', async () => {
		const world = await readOnlyList();
		const err = await execute(losingRefusals(world), [
			{ type: 'ensureArchived', entityId: MALLORY_LIST, itemId: ITEM }
		]).catch((e) => e);
		expect(err.failure.code).toBe('unconfirmed');
		expect(world.entities.get(MALLORY_LIST)?.elements.get(ITEM)?.archived).toBe(
			false
		);
	});

	it('ensureItem is unchanged, sending nothing, when the item is already there', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, {
			name: 'Inbox',
			sections: [{ id: SECTION, name: 'Inbox' }]
		});
		const step = { ...newItem, entityId: ENTITY };
		expect((await execute(hush, [step]))[0].outcome).toBe('changed');
		const pushes = world.pushes.length;
		expect((await execute(hush, [step]))[0].outcome).toBe('unchanged');
		expect(world.pushes.length).toBe(pushes);
	});

	it('ensureItem fails when an archived item sits at the id (djibb never re-creates it)', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, {
			name: 'Inbox',
			sections: [{ id: SECTION, name: 'Inbox' }]
		});
		const step = { ...newItem, entityId: ENTITY };
		await execute(hush, [
			step,
			{ type: 'ensureArchived', entityId: ENTITY, itemId: step.item.id }
		]);
		const err = await execute(hush, [step]).catch((e) => e);
		expect(err.failure.code).toBe('unconfirmed');
	});

	it('ensureArchived is unchanged, sending nothing, when the item is already gone', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ENTITY, { name: 'Inbox' });
		const done = await execute(hush, [
			{ type: 'ensureArchived', entityId: ENTITY, itemId: ITEM }
		]);
		expect(done[0].outcome).toBe('unchanged');
		expect(world.pushes).toHaveLength(1); // the create only
	});

	it('role and item-field steps already confirm: a lost refusal is retried, then reported', async () => {
		const world = await readOnlyList();
		// The service is only a viewer, so its member write is refused. The
		// first refusal is lost; the read-back shows nothing changed; the next
		// attempt goes out on a fresh client and its refusal is final.
		let lost = false;
		const inner = world.gateway(SERVICE_ACCOUNT_ID);
		/** @type {import('../djibb/gateway.js').DjibbGateway} */
		const gw = {
			...inner,
			async apply(entityId, mutations) {
				try {
					await inner.apply(entityId, mutations);
				} catch (err) {
					if (lost) throw err;
					lost = true;
				}
			}
		};
		const err = await execute(gw, [
			{
				type: 'ensureRole',
				entityId: MALLORY_LIST,
				accountId: 'a/x',
				role: 'viewer',
				mode: 'atLeast', grant: 'exchange'
			}
		]).catch((e) => e);
		expect(err.failure.code).toBe('forbidden');
	});
});
