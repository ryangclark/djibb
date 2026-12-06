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
import { OwnerCheckError, SERVICE_ACCOUNT_ID, ownerOf } from './gateway.js';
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

	it('a stale setListAuthRules writes nothing and is acked as a success', async () => {
		// Pins djibb's behaviour: the opt-in refusal report carries role
		// denials, not CAS misses, so the executor verifies by reading back.
		const id = await i.roster(`l/${randomString(21)}`);
		const e = await hush().createOwned(id, { name: 'Roster' });
		const wrong = { ...e.rules, default_role: /** @type {const} */ ('viewer') };
		const next = {
			...e.rules,
			authorized_accounts: {
				...e.rules.authorized_accounts,
				'a/viewer': { role: /** @type {const} */ ('viewer') }
			}
		};
		await hush().apply(id, [
			{
				name: 'setListAuthRules',
				args: {
					listId: id,
					authorization_rules: next,
					expected: { authorization_rules: wrong }
				}
			}
		]);
		expect((await hush().readEntity(id))?.rules).toEqual(e.rules);
	});

	it('a role delta rereads and retries when the rules moved under it', async () => {
		const id = await i.roster(`l/${randomString(21)}`);
		await hush().createOwned(id, { name: 'Shared' });
		// Another writer lands between the executor's read and its write.
		const inner = hush();
		let raced = false;
		/** @type {import('./gateway.js').DjibbGateway} */
		const racing = {
			...inner,
			async apply(entityId, mutations) {
				if (!raced) {
					raced = true;
					const now = /** @type {any} */ (await inner.readEntity(entityId))
						.rules;
					await inner.apply(entityId, [
						{
							name: 'setListAuthRules',
							args: {
								listId: entityId,
								authorization_rules: {
									...now,
									authorized_accounts: {
										...now.authorized_accounts,
										'a/mallory': { role: 'checker' }
									}
								}
							}
						}
					]);
				}
				return inner.apply(entityId, mutations);
			}
		};
		const done = await execute(racing, [
			{
				type: 'ensureRole',
				entityId: id,
				accountId: 'a/viewer',
				role: 'viewer',
				mode: 'atLeast'
			}
		]);
		expect(done[0].outcome).toBe('changed');
		expect((await hush().readEntity(id))?.rules.authorized_accounts).toEqual({
			[SERVICE_ACCOUNT_ID]: { role: 'owner' },
			'a/mallory': { role: 'checker' },
			'a/viewer': { role: 'viewer' }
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
				mode: 'exact'
			},
			{
				type: 'ensureRole',
				entityId: id,
				accountId: 'a/mallory',
				role: 'checker',
				mode: 'exact'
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
				mode: 'exact'
			},
			{
				type: 'ensureRole',
				entityId,
				accountId: 'a/mallory',
				role: 'checker',
				mode: 'exact'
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
				fields: { description: 'Exchange: l/x\nSeen' }
			},
			{
				type: 'ensureItemQuantity',
				entityId,
				itemId,
				value: { ...one, value: 1 }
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
});
