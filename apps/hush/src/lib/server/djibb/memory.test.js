// @ts-check
import { describe, expect, it } from 'vitest';
import { createMemoryDjibb } from './memory.js';
import {
	GatewayError,
	OwnerCheckError,
	PushRefusedError,
	SERVICE_ACCOUNT_ID,
	ownerOf
} from './gateway.js';

const ID = 'l/AAAAAAAAAAAAAAAAAAAAA';
const OLD_ID = 'l/BAAAAAAAAAAAAAAAAAAAA';
const SECTION = 'g/AAAAAAAAAAAAAAAAAAAAA';
const ITEM_ID = 'i/AAAAAAAAAAAAAAAAAAAAA';

/** @param {Promise<unknown>} p */
async function refusal(p) {
	const err = await p.then(
		() => null,
		(e) => e
	);
	expect(err).toBeInstanceOf(PushRefusedError);
	return /** @type {PushRefusedError} */ (err).refusals.map((r) => r.status);
}

describe('memory djibb: the behaviour the executor relies on', () => {
	it('makes the first creator the owner, and a repeat initList a no-op', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await world.plant(SERVICE_ACCOUNT_ID, ID, 'first');
		await world.plant(SERVICE_ACCOUNT_ID, ID, 'second');
		const e = await hush.readEntity(ID);
		expect(e?.name).toBe('first');
		expect(ownerOf(/** @type {any} */ (e).rules)).toBe(SERVICE_ACCOUNT_ID);
	});

	it("refuses another account's initList on an existing id", async () => {
		const world = createMemoryDjibb();
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		expect(await refusal(world.plant('a/mallory', ID))).toEqual(['auth']);
	});

	it('404s a push to a missing id that does not start with initList', async () => {
		const hush = createMemoryDjibb().gateway(SERVICE_ACCOUNT_ID);
		await expect(
			hush.apply(ID, [{ name: 'archiveListItem', args: { id: 'i/x' } }])
		).rejects.toMatchObject({ code: 'notFound' });
	});

	it('reads below the view floor as absent', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/mallory', ID);
		expect(await world.gateway(SERVICE_ACCOUNT_ID).readEntity(ID)).toBeNull();
		expect(
			await world.gateway(SERVICE_ACCOUNT_ID).readEntity('l/missing')
		).toBeNull();
	});

	/**
	 * @param {string} target
	 * @param {'viewer' | 'checker' | 'editor' | 'admin' | 'owner'} role
	 * @param {string | null} expectedRole
	 * @returns {import('./gateway.js').Mutation}
	 */
	const change = (target, role, expectedRole) => ({
		name: 'changeMemberRole',
		args: { listId: ID, targetAccountId: target, role, expectedRole }
	});
	/**
	 * @param {string} target
	 * @param {string | null} expectedRole
	 * @returns {import('./gateway.js').Mutation}
	 */
	const remove = (target, expectedRole) => ({
		name: 'removeMember',
		args: { listId: ID, targetAccountId: target, expectedRole }
	});
	/** @param {import('./memory.js').MemoryDjibb} world */
	const members = (world) => world.entities.get(ID)?.rules.authorized_accounts;

	it('changes one member with changeMemberRole, and a stale expectedRole writes nothing, acked like djibb', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		await hush.apply(ID, [change('a/x', 'viewer', null)]);
		expect(members(world)?.['a/x']).toEqual({ role: 'viewer' });
		// expectedRole says "not a member", but a/x is a viewer: stale, and
		// djibb acks it as a success over HTTP, so the fake does too.
		await hush.apply(ID, [change('a/x', 'editor', null)]);
		expect(world.outcomes.at(-1)?.outcome).toBe('stale');
		expect(members(world)?.['a/x']).toEqual({ role: 'viewer' });
		// A stale no-op is logged as skipped, not succeeded (#163).
		expect(world.entities.get(ID)?.audit.at(-1)?.status).toBe('skipped');
		await hush.apply(ID, [change('a/x', 'editor', 'viewer')]);
		expect(members(world)?.['a/x']).toEqual({ role: 'editor' });
	});

	it('removes one member with removeMember, under the same precondition', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		await hush.apply(ID, [change('a/x', 'checker', null)]);
		await hush.apply(ID, [remove('a/x', 'viewer')]);
		expect(world.outcomes.at(-1)?.outcome).toBe('stale');
		await hush.apply(ID, [remove('a/x', 'checker')]);
		expect(members(world)?.['a/x']).toBeUndefined();
		// Removing a non-member with expectedRole null is a quiet idempotent
		// success (#164), logged as succeeded.
		await hush.apply(ID, [remove('a/x', null)]);
		expect(world.outcomes.at(-1)?.outcome).toBe('applied');
		expect(world.entities.get(ID)?.audit.at(-1)?.status).toBe('succeeded');
		// Expecting a role from a non-member is stale, silent, and skipped.
		await hush.apply(ID, [remove('a/x', 'checker')]);
		expect(world.outcomes.at(-1)?.outcome).toBe('stale');
		expect(world.entities.get(ID)?.audit.at(-1)?.status).toBe('skipped');
	});

	it("never lets an admin touch the owner's row", async () => {
		const world = createMemoryDjibb();
		await world.plant('a/owner', ID);
		// The owner makes the service an admin (in the app, not through a
		// gateway, which never sends an admin grant).
		/** @type {any} */ (world.entities.get(ID)).rules.authorized_accounts[
			SERVICE_ACCOUNT_ID
		] = { role: 'admin' };
		const asAdmin = world.gateway(SERVICE_ACCOUNT_ID);
		// The executor never sends this; djibb refuses it anyway, and says why.
		const err = await asAdmin
			.apply(ID, [remove('a/owner', 'owner')])
			.catch((e) => e);
		expect(err.refusals).toEqual([
			{ mutationId: 1, status: 'auth', reason: 'owner_protected' }
		]);
		expect(members(world)?.['a/owner']).toEqual({ role: 'owner' });
	});

	it("refuses text over djibb's TEXT_LIMITS as a reported skip, writing nothing", async () => {
		const { world, hush } = await withItem(
			{ target_value: 1, unit: '', value: 0 },
			'a'
		);
		const err = await hush
			.apply(ID, [
				{
					name: 'setItemFields',
					args: {
						id: ITEM_ID,
						fields: { description: 'x'.repeat(20_001) },
						// expected stays uncapped, as in djibb.
						expected: { description: 'a' }
					}
				}
			])
			.catch((e) => e);
		expect(err).toBeInstanceOf(PushRefusedError);
		expect(err.refusals[0].status).toBe('skipped');
		expect(err.refusals[0].reason).toMatch(/fields\.description is too long/);
		expect((await hush.readEntity(ID))?.items[0].description).toBe('a');
		// At the limit is fine.
		await hush.apply(ID, [
			{
				name: 'setItemFields',
				args: {
					id: ITEM_ID,
					fields: { description: 'x'.repeat(20_000) },
					expected: { description: 'a' }
				}
			}
		]);
		expect((await hush.readEntity(ID))?.items[0].description).toHaveLength(
			20_000
		);
		expect(world.outcomes.at(-1)?.outcome).toBe('applied');
	});

	it("reports djibb's permanent member refusals with their reason codes", async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		/** @param {import('./gateway.js').Mutation} m */
		const refusalOf = async (m) => {
			const err = await hush.apply(ID, [m]).catch((e) => e);
			return (
				err?.refusals?.[0] && {
					status: err.refusals[0].status,
					reason: err.refusals[0].reason
				}
			);
		};
		// The only owner can't be removed or demoted, even by the owner.
		expect(await refusalOf(remove(SERVICE_ACCOUNT_ID, 'owner'))).toEqual({
			status: 'precondition',
			reason: 'last_owner'
		});
		expect(
			await refusalOf(change(SERVICE_ACCOUNT_ID, 'viewer', 'owner'))
		).toEqual({
			status: 'precondition',
			reason: 'last_owner'
		});
		// Stored rules with two owners are corruption: a change that leaves
		// them corrupt is refused...
		/** @type {any} */ (world.entities.get(ID)).rules.authorized_accounts[
			'a/twin'
		] = {
			role: 'owner'
		};
		expect(await refusalOf(change('a/x', 'viewer', null))).toEqual({
			status: 'precondition',
			reason: 'corrupt_rules'
		});
		expect(members(world)?.['a/x']).toBeUndefined();
		// ...but one that repairs them (demoting the second owner) is applied.
		await hush.apply(ID, [change('a/twin', 'viewer', 'owner')]);
		expect(world.outcomes.at(-1)?.outcome).toBe('applied');
		expect(members(world)?.['a/twin']).toEqual({ role: 'viewer' });
	});

	/**
	 * Claims with one item, created through the gateway as djibb would.
	 *
	 * @param {Record<string, unknown>} value
	 * @param {string} [description]
	 */
	async function withItem(value, description = '') {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ID, {
			name: 'Claims',
			sections: [{ id: SECTION, name: 'C' }]
		});
		await hush.apply(ID, [
			{
				name: 'createListItem',
				args: {
					item: {
						type: 'item',
						id: ITEM_ID,
						name: 'x',
						description,
						parent_element_ref: SECTION,
						references_entity_id: null,
						value,
						time_created: '2026-12-06T00:00:00.000Z',
						time_updated: '2026-12-06T00:00:00.000Z',
						time_deleted: null,
						version: 0
					}
				}
			}
		]);
		return { world, hush };
	}

	it("stores a quantity in djibb's canonical key order, so an expected built from a read matches", async () => {
		// Sent in another key order; djibb's arg parsing (zod) reorders it.
		const { world, hush } = await withItem({
			value: 0,
			target_value: 1,
			unit: ''
		});
		const read = /** @type {any} */ (
			(await hush.readEntity(ID))?.items[0].value
		);
		expect(JSON.stringify(read)).toBe('{"target_value":1,"unit":"","value":0}');
		await hush.apply(ID, [
			{
				name: 'setItemQuantity',
				// expected in yet another order: parsed too, so still a match.
				args: {
					itemId: ITEM_ID,
					quantity: { ...read, value: 1 },
					expected: { quantity: { value: 0, unit: '', target_value: 1 } }
				}
			}
		]);
		expect(world.outcomes.at(-1)?.outcome).toBe('applied');
		expect((await hush.readEntity(ID))?.items[0].value.value).toBe(1);
	});

	it('checks setItemFields expected key by key, and writes nothing on a miss', async () => {
		const { world, hush } = await withItem(
			{ target_value: 1, unit: '', value: 0 },
			'a'
		);
		const set = (/** @type {Record<string, unknown>} */ expected) =>
			hush.apply(ID, [
				{
					name: 'setItemFields',
					args: { id: ITEM_ID, fields: { description: 'b' }, expected }
				}
			]);
		await set({ description: 'zzz' });
		expect(world.outcomes.at(-1)?.outcome).toBe('stale');
		expect((await hush.readEntity(ID))?.items[0].description).toBe('a');
		// Only the listed keys are compared.
		await set({ description: 'a' });
		expect((await hush.readEntity(ID))?.items[0].description).toBe('b');
	});

	it('makes item inserts idempotent on the item id', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(ID, {
			name: 'Inbox',
			sections: [{ id: SECTION, name: 'Notes' }]
		});
		const item = (/** @type {string} */ name) => ({
			name: /** @type {const} */ ('createListItem'),
			args: {
				item: {
					type: 'item',
					id: 'i/AAAAAAAAAAAAAAAAAAAAA',
					name,
					description: '',
					parent_element_ref: SECTION,
					references_entity_id: null,
					value: { value: 0, target_value: 1, unit: '' },
					time_created: '2026-12-06T00:00:00.000Z',
					time_updated: '2026-12-06T00:00:00.000Z',
					time_deleted: null,
					version: 0
				}
			}
		});
		await hush.apply(ID, [item('first')]);
		await hush.apply(ID, [item('second')]);
		const e = await hush.readEntity(ID);
		expect(e?.items.map((i) => i.name)).toEqual(['first']);
		expect(e?.groups[0].childIds).toEqual(['i/AAAAAAAAAAAAAAAAAAAAA']);
	});

	it('reports only role denials, and still runs the rest of the push', async () => {
		const world = createMemoryDjibb();
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.apply(ID, [
			{
				name: 'changeMemberRole',
				args: {
					listId: ID,
					targetAccountId: 'a/v',
					role: 'viewer',
					expectedRole: null
				}
			}
		]);
		const viewer = world.gateway('a/v');
		const err = await viewer
			.apply(ID, [
				{
					name: 'setItemFields',
					args: { id: 'i/missing', fields: { name: 'x' } }
				},
				{ name: 'archiveListItem', args: { id: 'i/missing' } }
			])
			.catch((e) => e);
		expect(err.refusals).toEqual([
			{ mutationId: 1, status: 'auth' },
			{ mutationId: 2, status: 'auth' }
		]);
		// A missing item, by contrast, is acked silently.
		await hush.apply(ID, [
			{
				name: 'setItemFields',
				args: { id: 'i/missing', fields: { name: 'x' } }
			}
		]);
		expect(world.outcomes.at(-1)?.outcome).toBe('gone');
	});

	it('gates the audit log to owner and admin, oldest first, with the author', async () => {
		const world = createMemoryDjibb();
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		const log = await world.gateway(SERVICE_ACCOUNT_ID).readAudit(ID);
		expect(log.map((e) => [e.name, e.accountId, e.status])).toEqual([
			['initList', SERVICE_ACCOUNT_ID, 'succeeded']
		]);
		await expect(
			world.gateway('a/mallory').readAudit(ID)
		).rejects.toBeInstanceOf(GatewayError);
	});

	it('pages the audit log as djibb does: a page budget, and the newest page alone', async () => {
		const world = createMemoryDjibb({ auditPage: 2 });
		await world.plant(SERVICE_ACCOUNT_ID, ID);
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		for (let i = 0; i < 4; i++) {
			await hush.apply(ID, [
				{
					name: 'setItemQuantity',
					args: { itemId: 'i/none', quantity: { target_value: 1, unit: '', value: 1 } }
				}
			]);
		}
		// 5 entries, 2 a page: 3 pages.
		expect(await hush.readAudit(ID, { maxPages: 3 })).toHaveLength(5);
		await expect(hush.readAudit(ID, { maxPages: 2 })).rejects.toMatchObject({
			code: 'tooLong'
		});
		expect((await hush.readRecentAudit(ID)).map((e) => e.seq)).toEqual([5, 4]);
	});

	it('refuses mutators off the never-do allowlist before they are sent', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await expect(
			hush.apply(ID, [
				{ name: /** @type {any} */ ('inviteByIdentity'), args: {} }
			])
		).rejects.toMatchObject({ code: 'refusedLocally' });
		await expect(
			hush.apply(ID, [
				{ name: 'initList', args: { listId: ID, workspaceId: 'w/x' } }
			])
		).rejects.toMatchObject({ code: 'refusedLocally' });
		for (const m of /** @type {import('./gateway.js').Mutation[]} */ ([
			// Whole-set rules writes are off the list entirely.
			{ name: /** @type {any} */ ('setListAuthRules'), args: {} },
			// Never-do #3: no admin or owner grants.
			change('a/x', 'admin', null),
			change('a/x', 'owner', null),
			// Every role write carries its precondition.
			{
				name: 'changeMemberRole',
				args: { listId: ID, targetAccountId: 'a/x', role: 'viewer' }
			},
			{ name: 'removeMember', args: { listId: ID, targetAccountId: 'a/x' } }
		])) {
			await expect(hush.apply(ID, [m])).rejects.toMatchObject({
				code: 'refusedLocally'
			});
		}
		expect(world.entities.size).toBe(0);
	});

	it('answers whoIs from its token table', async () => {
		const hush = createMemoryDjibb({ tokens: { t1: 'a/grandma' } }).gateway(
			SERVICE_ACCOUNT_ID
		);
		expect(await hush.whoIs('t1')).toBe('a/grandma');
		expect(await hush.whoIs('nope')).toBeNull();
	});

	it("answers callerView as the token's own account reads the entity", async () => {
		const world = createMemoryDjibb({
			tokens: { may: 'a/may', joe: 'a/joe', x: 'a/x' }
		});
		await world.plant('a/may', ID, 'Wishlist');
		world.setRole(ID, 'a/joe', 'viewer');
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		expect(await hush.callerView('may', 'a/may', ID)).toEqual({
			role: 'owner',
			ownerId: 'a/may',
			description: '',
			workspaceId: null
		});
		expect((await hush.callerView('joe', 'a/joe', ID))?.role).toBe('viewer');
		// Below the read floor, or a token for someone else: nothing.
		expect(await hush.callerView('x', 'a/x', ID)).toBeNull();
		expect(await hush.callerView('joe', 'a/may', ID)).toBeNull();
		expect(await hush.callerView('nope', 'a/may', ID)).toBeNull();
		expect(await hush.callerView('may', 'a/may', 'l/missing')).toBeNull();
	});
});

describe('createOwned', () => {
	it('creates at the id twice and ends with one entity owned by the service', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		const init = {
			name: 'Claims',
			sections: [{ id: SECTION, name: 'Claims' }]
		};
		const first = await hush.createOwned(ID, init);
		const second = await hush.createOwned(ID, init);
		expect(world.entities.size).toBe(1);
		expect(ownerOf(first.rules)).toBe(SERVICE_ACCOUNT_ID);
		expect(second).toEqual(first);
		expect(second.groups.map((g) => g.id)).toEqual([SECTION]);
		expect(second.rules.default_role).toBe('restricted');
	});

	it('raises the owner check on an entity planted by another account', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/mallory', ID);
		const err = await world
			.gateway(SERVICE_ACCOUNT_ID)
			.createOwned(ID, { name: 'Claims' })
			.catch((e) => e);
		expect(err).toBeInstanceOf(OwnerCheckError);
		expect(err.entityId).toBe(ID);
	});

	it('raises the owner check on a planted entity the service can read but does not own', async () => {
		const world = createMemoryDjibb();
		const mallory = world.gateway('a/mallory');
		await world.plant('a/mallory', ID);
		await mallory.apply(ID, [
			{
				name: 'changeMemberRole',
				args: {
					listId: ID,
					targetAccountId: SERVICE_ACCOUNT_ID,
					role: 'editor',
					expectedRole: null
				}
			}
		]);
		const err = await world
			.gateway(SERVICE_ACCOUNT_ID)
			.createOwned(ID, { name: 'Claims' })
			.catch((e) => e);
		expect(err).toBeInstanceOf(OwnerCheckError);
		expect(err.owner).toBe('a/mallory');
	});

	it('finds an entity it owns under an older key version instead of creating', async () => {
		const world = createMemoryDjibb();
		const hush = world.gateway(SERVICE_ACCOUNT_ID);
		await hush.createOwned(OLD_ID, { name: 'Old claims' });
		const found = await hush.createOwned(
			ID,
			{ name: 'Claims' },
			{ olderIds: [OLD_ID] }
		);
		expect(found.id).toBe(OLD_ID);
		expect(world.entities.has(ID)).toBe(false);
	});

	it('ignores an older-version id held by someone else and creates at the current one', async () => {
		const world = createMemoryDjibb();
		await world.plant('a/mallory', OLD_ID);
		const found = await world
			.gateway(SERVICE_ACCOUNT_ID)
			.createOwned(ID, { name: 'Claims' }, { olderIds: [OLD_ID] });
		expect(found.id).toBe(ID);
	});
});
