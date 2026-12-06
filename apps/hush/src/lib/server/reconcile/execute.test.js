// @ts-check
import { describe, expect, it } from 'vitest';
import { createMemoryDjibb } from '../djibb/memory.js';
import { SERVICE_ACCOUNT_ID } from '../djibb/gateway.js';
import { ExecuteError, execute } from './execute.js';
import { STEP_TYPES } from './steps.js';

const ENTITY = 'l/AAAAAAAAAAAAAAAAAAAAA';
const SECTION = 'g/AAAAAAAAAAAAAAAAAAAAA';
const ITEM = 'i/AAAAAAAAAAAAAAAAAAAAA';
const ONE = { value: 0, target_value: 1, unit: '' };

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
				name: 'Inbox',
				description: 'Hush inbox for: a/grandma',
				sections: [{ id: SECTION, name: 'Inbox' }]
			}
		},
		{
			type: 'ensureRole',
			entityId: ENTITY,
			accountId: 'a/grandma',
			role: 'viewer',
			mode: 'exact'
		},
		{
			type: 'ensureRole',
			entityId: ENTITY,
			accountId: 'a/stray',
			role: 'checker',
			mode: 'exact'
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
			fields: { description: 'Exchange: l/x\nSeen' }
		},
		{
			type: 'ensureItemQuantity',
			entityId: ENTITY,
			itemId: ITEM,
			value: { ...ONE, value: 1 }
		},
		{ type: 'ensureArchived', entityId: ENTITY, itemId: ITEM },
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
			onNotice: async (s) => void notices.push(s)
		});
		expect(done.map((d) => d.outcome)).toEqual([
			'sent',
			'changed',
			'changed',
			'changed',
			'sent',
			'sent',
			'sent',
			'sent',
			'sent'
		]);

		const e = world.entities.get(ENTITY);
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
		expect(notices).toEqual([steps[8]]);
	});

	it('is idempotent: a second run changes nothing', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const steps = everyStep().filter((s) => s.type !== 'ensureArchived');
		await execute(hush, steps);
		const after = structuredClone(stateOf(world));
		const again = await execute(hush, steps);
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
	});

	it('the notice handler is a no-op by default and the step carries no content', async () => {
		const world = createMemoryDjibb();
		const step = everyStep()[8];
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
					mode: 'atLeast'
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
					mode: 'exact'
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
					mode: 'exact'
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
						mode: 'exact'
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
				mode: 'exact'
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
		// djibb acks a write to a missing item as a success, so the step
		// can only say it was sent.
		const gone = await execute(hush, [
			{
				type: 'ensureItemFields',
				entityId: ENTITY,
				itemId: ITEM,
				fields: { name: 'x' }
			}
		]);
		expect(gone[0].outcome).toBe('sent');
		expect(world.outcomes.at(-1)?.outcome).toBe('gone');

		await world.plant('a/mallory', 'l/BAAAAAAAAAAAAAAAAAAAA');
		const unreadable = await execute(hush, [
			{
				type: 'ensureRole',
				entityId: 'l/BAAAAAAAAAAAAAAAAAAAA',
				accountId: 'a/x',
				role: 'viewer',
				mode: 'exact'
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
		expect(forbidden.failure.code).toBe('forbidden');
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
		mode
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
});
