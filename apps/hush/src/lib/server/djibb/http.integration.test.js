// @ts-check
/**
 * The HTTP gateway against a real, local djibb (`wrangler dev`). Skipped
 * unless the environment names one; never point it at production.
 *
 *   cd packages/server-cf
 *   npx wrangler d1 migrations apply djibb-auth --local
 *   npx wrangler dev        # .dev.vars AUTHORIZED_DOMAINS must list HUSH_IT_ORIGIN
 *   npm run seed-service -- --account a/hush --name Hush --execute --local       # → HUSH_IT_SERVICE_TOKEN
 *   npm run seed-service -- --account a/mallory --name Mallory --execute --local # → HUSH_IT_OTHER_TOKEN
 *   npm run seed-service -- --account a/viewer --name Viewer --execute --local   # → HUSH_IT_VIEWER_TOKEN
 *
 *   cd apps/hush
 *   HUSH_IT_DJIBB_ORIGIN=http://localhost:8787 HUSH_IT_ORIGIN=http://localhost:5174 \
 *   HUSH_IT_SERVICE_TOKEN=… HUSH_IT_OTHER_TOKEN=… HUSH_IT_VIEWER_TOKEN=… \
 *     npx vitest run src/lib/server/djibb/http.integration.test.js
 *
 * `a/mallory` and `a/viewer` are just other accounts here (seed-service is
 * the quickest way to mint a local Bearer token for one).
 */
import { describe, expect, it } from 'vitest';
import { randomString } from '@djibb/protocol/id';
import { createHttpGateway } from './http.js';
import {
	OwnerCheckError,
	PushRefusedError,
	SERVICE_ACCOUNT_ID,
	ownerOf
} from './gateway.js';
import { ids } from '../ids.js';
import { execute } from '../reconcile/execute.js';

const env = process.env;
const ready =
	!!env.HUSH_IT_DJIBB_ORIGIN &&
	!!env.HUSH_IT_ORIGIN &&
	!!env.HUSH_IT_SERVICE_TOKEN &&
	!!env.HUSH_IT_OTHER_TOKEN &&
	!!env.HUSH_IT_VIEWER_TOKEN;

/**
 * @param {string} token
 * @param {string} accountId
 */
const gatewayAs = (token, accountId) =>
	createHttpGateway({
		baseUrl: /** @type {string} */ (env.HUSH_IT_DJIBB_ORIGIN),
		origin: /** @type {string} */ (env.HUSH_IT_ORIGIN),
		token,
		accountId
	});

describe.skipIf(!ready)('http gateway against local djibb', () => {
	// A fresh key each run, so every derived id is new.
	const i = ids({ current: 'A', keys: { A: randomString(32) } });
	const hush = () =>
		gatewayAs(
			/** @type {string} */ (env.HUSH_IT_SERVICE_TOKEN),
			SERVICE_ACCOUNT_ID
		);
	const mallory = () =>
		gatewayAs(/** @type {string} */ (env.HUSH_IT_OTHER_TOKEN), 'a/mallory');
	const viewer = () =>
		gatewayAs(/** @type {string} */ (env.HUSH_IT_VIEWER_TOKEN), 'a/viewer');

	it('whoIs answers the account of a token, and null for a bad one', async () => {
		expect(
			await hush().whoIs(/** @type {string} */ (env.HUSH_IT_VIEWER_TOKEN))
		).toBe('a/viewer');
		expect(await hush().whoIs('c/not-a-token.nope')).toBeNull();
	});

	it('creating at a derived id twice gives one entity owned by the service', async () => {
		const id = await i.claims(`l/${randomString(21)}`);
		const section = await i.section(id, 'claims');
		const init = {
			name: 'Claims',
			description: 'test',
			sections: [{ id: section, name: 'Claims' }]
		};
		const first = await hush().createOwned(id, init);
		const second = await hush().createOwned(id, { ...init, name: 'Renamed?' });
		expect(ownerOf(first.rules)).toBe(SERVICE_ACCOUNT_ID);
		expect(second.name).toBe('Claims'); // the repeat initList was a no-op
		expect(second.groups.map((g) => g.id)).toEqual([section]);
		expect(second.rules).toEqual(first.rules);
		expect(first.rules.default_role).toBe('restricted');
		const log = await hush().readAudit(id);
		expect(log.map((e) => [e.name, e.accountId])).toEqual([
			['initList', SERVICE_ACCOUNT_ID],
			['initList', SERVICE_ACCOUNT_ID]
		]);
	});

	it('an entity planted at a derived id by another account makes the owner check raise', async () => {
		const id = await i.claims(`l/${randomString(21)}`);
		await mallory().createOwned(id, { name: 'Squat' });
		const err = await hush()
			.createOwned(id, { name: 'Claims' })
			.catch((e) => e);
		expect(err).toBeInstanceOf(OwnerCheckError);
		expect(err.owner).toBeNull(); // restricted: the service can't even read it
	});

	/**
	 * @param {string} entityId
	 * @param {string} account
	 * @param {'viewer' | 'checker' | 'editor'} role
	 * @param {string | null} expectedRole
	 * @returns {import('./gateway.js').Mutation}
	 */
	const setMember = (entityId, account, role, expectedRole) => ({
		name: 'changeMemberRole',
		args: { listId: entityId, targetAccountId: account, role, expectedRole }
	});

	/**
	 * The service's gateway, with another writer's mutation landing just
	 * before its first write.
	 *
	 * @param {import('./gateway.js').Mutation} other
	 * @returns {import('./gateway.js').DjibbGateway}
	 */
	function racedBy(other) {
		const inner = hush();
		let raced = false;
		return {
			...inner,
			async apply(entityId, mutations) {
				if (!raced) {
					raced = true;
					await inner.apply(entityId, [other]);
				}
				return inner.apply(entityId, mutations);
			}
		};
	}

	it('a stale expectedRole writes nothing and is acked as a success', async () => {
		// Pins djibb's behaviour (#164, #160/#161): the opt-in refusal report
		// carries role denials, not precondition misses, so the executor
		// verifies by reading back.
		const id = await i.roster(`l/${randomString(21)}`);
		const e = await hush().createOwned(id, { name: 'Roster' });
		await hush().apply(id, [setMember(id, 'a/viewer', 'viewer', 'editor')]);
		expect((await hush().readEntity(id))?.rules).toEqual(e.rules);
		await hush().apply(id, [setMember(id, 'a/viewer', 'viewer', null)]);
		expect(
			(await hush().readEntity(id))?.rules.authorized_accounts['a/viewer']
		).toEqual({
			role: 'viewer'
		});
	});

	it('a permanent refusal comes back in the push refusals with its reason code (#164)', async () => {
		const id = await i.roster(`l/${randomString(21)}`);
		await hush().createOwned(id, { name: 'Roster' });
		// Removing the only owner: refused as last_owner, and reported.
		const err = await hush()
			.apply(id, [
				{
					name: 'removeMember',
					args: {
						listId: id,
						targetAccountId: SERVICE_ACCOUNT_ID,
						expectedRole: 'owner'
					}
				}
			])
			.catch((e) => e);
		expect(err).toBeInstanceOf(PushRefusedError);
		expect(err.refusals[0]).toMatchObject({
			status: 'precondition',
			reason: 'last_owner'
		});
		expect(
			(await hush().readEntity(id))?.rules.authorized_accounts[
				SERVICE_ACCOUNT_ID
			]
		).toEqual({ role: 'owner' });
	});

	it('a concurrent change to a different member is never overwritten', async () => {
		const id = await i.roster(`l/${randomString(21)}`);
		await hush().createOwned(id, { name: 'Shared' });
		const done = await execute(
			racedBy(setMember(id, 'a/mallory', 'checker', null)),
			[
				{
					type: 'ensureRole',
					entityId: id,
					accountId: 'a/viewer',
					role: 'viewer',
					mode: 'atLeast', grant: 'exchange'
				}
			]
		);
		expect(done[0].outcome).toBe('changed');
		expect((await hush().readEntity(id))?.rules.authorized_accounts).toEqual({
			[SERVICE_ACCOUNT_ID]: { role: 'owner' },
			'a/mallory': { role: 'checker' },
			'a/viewer': { role: 'viewer' }
		});
	});

	it('a concurrent promotion of the same member goes stale, and atLeast keeps it', async () => {
		const id = await i.roster(`l/${randomString(21)}`);
		await hush().createOwned(id, { name: 'Shared' });
		// The executor reads "not a member" and writes checker with
		// expectedRole null; the race makes a/viewer an editor first.
		const done = await execute(
			racedBy(setMember(id, 'a/viewer', 'editor', null)),
			[
				{
					type: 'ensureRole',
					entityId: id,
					accountId: 'a/viewer',
					role: 'checker',
					mode: 'atLeast', grant: 'exchange'
				}
			]
		);
		expect(done[0].outcome).toBe('unchanged');
		expect(
			(await hush().readEntity(id))?.rules.authorized_accounts['a/viewer']
		).toEqual({
			role: 'editor'
		});
	});

	it("a viewer's pull of a List shows every member's account id (ADR 0002, verify at build)", async () => {
		const id = await i.roster(`l/${randomString(21)}`);
		await hush().createOwned(id, { name: 'Exchange-like List' });
		await execute(hush(), [
			{
				type: 'ensureRole',
				entityId: id,
				accountId: 'a/viewer',
				role: 'viewer',
				mode: 'exact', grant: 'exchange'
			},
			{
				type: 'ensureRole',
				entityId: id,
				accountId: 'a/mallory',
				role: 'checker',
				mode: 'exact', grant: 'exchange'
			}
		]);
		const seen = await viewer().readEntity(id);
		expect(seen?.rules.authorized_accounts).toEqual({
			[SERVICE_ACCOUNT_ID]: { role: 'owner' },
			'a/viewer': { role: 'viewer' },
			'a/mallory': { role: 'checker' }
		});
	});

	it('the executor applies every step type against real djibb, idempotently', async () => {
		const entityId = await i.inbox(`a/${randomString(8)}`);
		const section = await i.section(entityId, 'inbox');
		const itemId = await i.inboxCopy(`i/${randomString(21)}`);
		const one = { value: 0, target_value: 1, unit: '' };
		/** @type {import('../reconcile/steps.js').Step[]} */
		const steps = [
			{
				type: 'createOwned',
				entityId,
				olderIds: [],
				init: { name: 'Inbox', sections: [{ id: section, name: 'Inbox' }] }
			},
			{
				type: 'ensureRole',
				entityId,
				accountId: 'a/viewer',
				role: 'viewer',
				mode: 'exact', grant: 'exchange'
			},
			{
				type: 'ensureRole',
				entityId,
				accountId: 'a/mallory',
				role: 'checker',
				mode: 'exact', grant: 'exchange'
			},
			{ type: 'ensureAbsent', entityId, accountId: 'a/mallory' },
			{
				type: 'ensureItem',
				entityId,
				item: {
					id: itemId,
					parentId: section,
					name: 'p/1',
					description: 'Exchange: l/x',
					referencesEntityId: null,
					value: one
				}
			},
			{
				type: 'ensureItemFields',
				entityId,
				itemId,
				fields: { description: 'Exchange: l/x\nSeen' },
				plannedFrom: { description: 'Exchange: l/x' }
			},
			{
				type: 'ensureItemQuantity',
				entityId,
				itemId,
				value: { ...one, value: 1 },
				plannedFrom: one
			},
			{
				type: 'ensureNotice',
				accountId: 'a/viewer',
				kind: 'inbox-new',
				dedupeKey: 'k'
			}
		];
		await execute(hush(), steps);
		await execute(hush(), steps);

		const e = await viewer().readEntity(entityId);
		expect(e?.rules.authorized_accounts).toEqual({
			[SERVICE_ACCOUNT_ID]: { role: 'owner' },
			'a/viewer': { role: 'viewer' }
		});
		expect(e?.items).toHaveLength(1);
		expect(e?.items[0]).toMatchObject({
			id: itemId,
			description: 'Exchange: l/x\nSeen'
		});
		expect(e?.items[0].value.value).toBe(1);
		expect(e?.groups[0].childIds).toEqual([itemId]);

		await execute(hush(), [{ type: 'ensureArchived', entityId, itemId }]);
		expect((await hush().readEntity(entityId))?.items).toEqual([]);
	});

	describe('item compare-and-set', () => {
		/**
		 * An inbox with one item, `value` stored exactly as given.
		 *
		 * @param {Record<string, unknown>} value
		 */
		async function inboxWithItem(value) {
			const entityId = await i.inbox(`a/${randomString(8)}`);
			const section = await i.section(entityId, 'inbox');
			const itemId = await i.inboxCopy(`i/${randomString(21)}`);
			await hush().createOwned(entityId, {
				name: 'Inbox',
				sections: [{ id: section, name: 'Inbox' }]
			});
			const ts = new Date().toISOString();
			await hush().apply(entityId, [
				{
					name: 'createListItem',
					args: {
						item: {
							type: 'item',
							id: itemId,
							name: 'x',
							description: 'Exchange: l/x',
							parent_element_ref: section,
							references_entity_id: null,
							value,
							time_created: ts,
							time_updated: ts,
							time_deleted: null,
							version: 0
						}
					}
				}
			]);
			return { entityId, itemId };
		}
		const PLANNED = { target_value: 1, unit: '', value: 0 };

		it('a claim that lands between the read and the write is never undone', async () => {
			const { entityId, itemId } = await inboxWithItem(PLANNED);
			const inner = hush();
			let raced = false;
			/** @type {import('./gateway.js').DjibbGateway} */
			const racing = {
				...inner,
				async apply(id, mutations) {
					if (!raced) {
						raced = true;
						await inner.apply(id, [
							{
								name: 'setItemQuantity',
								args: { itemId, quantity: { ...PLANNED, value: 2 } }
							}
						]);
					}
					return inner.apply(id, mutations);
				}
			};
			const done = await execute(racing, [
				{
					type: 'ensureItemQuantity',
					entityId,
					itemId,
					value: { ...PLANNED, value: 1 },
					plannedFrom: PLANNED
				}
			]);
			expect(done[0].outcome).toBe('superseded');
			expect((await hush().readEntity(entityId))?.items[0].value.value).toBe(2);
		});

		it('an edit to the same field that lands first is never overwritten', async () => {
			const { entityId, itemId } = await inboxWithItem(PLANNED);
			await hush().apply(entityId, [
				{
					name: 'setItemFields',
					args: {
						id: itemId,
						fields: { description: 'Exchange: l/x\nSign: never' }
					}
				}
			]);
			const done = await execute(hush(), [
				{
					type: 'ensureItemFields',
					entityId,
					itemId,
					fields: { description: 'Exchange: l/x\nSigned: a/viewer' },
					plannedFrom: { description: 'Exchange: l/x' }
				}
			]);
			expect(done[0].outcome).toBe('superseded');
			expect((await hush().readEntity(entityId))?.items[0].description).toBe(
				'Exchange: l/x\nSign: never'
			);
		});

		it("pins djibb: quantities are stored in canonical key order, so a client's key order can't defeat expected", async () => {
			// Sent in another key order; djibb's arg parsing reorders it on write.
			const { entityId, itemId } = await inboxWithItem({
				value: 0,
				target_value: 1,
				unit: ''
			});
			const done = await execute(hush(), [
				{
					type: 'ensureItemQuantity',
					entityId,
					itemId,
					value: { ...PLANNED, value: 1 },
					plannedFrom: PLANNED
				}
			]);
			expect(done[0].outcome).toBe('changed');
			expect((await hush().readEntity(entityId))?.items[0].value.value).toBe(1);
		});
	});

	it("pins djibb's text cap: an over-long item is refused as a reported skip", async () => {
		const entityId = await i.inbox(`a/${randomString(8)}`);
		const section = await i.section(entityId, 'inbox');
		await hush().createOwned(entityId, {
			name: 'Inbox',
			sections: [{ id: section, name: 'Inbox' }]
		});
		const err = await execute(hush(), [
			{
				type: 'ensureItem',
				entityId,
				item: {
					id: await i.inboxCopy(`i/${randomString(21)}`),
					parentId: section,
					name: 'n'.repeat(1_001),
					description: '',
					referencesEntityId: null,
					value: { target_value: 1, unit: '', value: 0 }
				}
			}
		]).catch((e) => e);
		expect(err.failure?.code).toBe('refused');
		expect(err.failure?.cause?.refusals?.[0]?.status).toBe('skipped');
		expect((await hush().readEntity(entityId))?.items).toEqual([]);
	});

	it('reports audit times in epoch milliseconds', async () => {
		const id = await i.roster(`l/${randomString(21)}`);
		const before = Date.now();
		await hush().createOwned(id, { name: 'Roster' });
		const [entry] = await hush().readAudit(id);
		// djibb stores whole seconds, so allow the truncation.
		expect(entry.timeServer).toBeGreaterThanOrEqual(
			Math.floor(before / 1000) * 1000
		);
		expect(entry.timeServer).toBeLessThanOrEqual(Date.now() + 1000);
	});
});
