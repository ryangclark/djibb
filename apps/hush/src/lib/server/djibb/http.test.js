// @ts-check
import { describe, expect, it } from 'vitest';
import { createHttpGateway } from './http.js';
import {
	GatewayError,
	PushRefusedError,
	SERVICE_ACCOUNT_ID
} from './gateway.js';

const ID = 'l/AAAAAAAAAAAAAAAAAAAAA';

/**
 * A stub `fetch` that records each call and answers from `respond`.
 *
 * @param {(url: URL, init: RequestInit, n: number) => Response | Promise<Response>} respond
 */
function stubFetch(respond) {
	/** @type {{ url: URL, init: RequestInit, headers: Record<string, string>, body: any }[]} */
	const calls = [];
	/** @type {typeof globalThis.fetch} */
	const fetchImpl = async (
		/** @type {RequestInfo | URL} */ input,
		/** @type {RequestInit} */ init = {}
	) => {
		const url = new URL(String(input));
		const headers = /** @type {Record<string, string>} */ (init.headers ?? {});
		calls.push({
			url,
			init,
			headers,
			body: init.body ? JSON.parse(String(init.body)) : undefined
		});
		return respond(url, init, calls.length);
	};
	return { fetch: fetchImpl, calls };
}

/** @param {unknown} body @param {number} [status] */
const json = (body, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json' }
	});

/** @param {typeof fetch} fetch */
const gatewayWith = (fetch) =>
	createHttpGateway({
		baseUrl: 'http://djibb.test',
		token: 'service-token',
		origin: 'https://hush.gifts',
		accountId: SERVICE_ACCOUNT_ID,
		fetch
	});

describe('http gateway', () => {
	it('sends the Bearer token with an Origin header on every write', async () => {
		const { fetch, calls } = stubFetch(() => json({ refusals: [] }));
		await gatewayWith(fetch).apply(ID, [
			{ name: 'archiveListItem', args: { id: 'i/x' } }
		]);
		expect(calls[0].headers.Authorization).toBe('Bearer service-token');
		expect(calls[0].headers.Origin).toBe('https://hush.gifts');
		expect(calls[0].headers['X-Djibb-Push-Outcomes']).toBe('1');
		expect(calls[0].init.credentials).toBe('omit');
	});

	it('applies n mutations as one push from one client, mutationIDs 1..n', async () => {
		const { fetch, calls } = stubFetch(() => json({ refusals: [] }));
		await gatewayWith(fetch).apply(ID, [
			{ name: 'archiveListItem', args: { id: 'i/a' } },
			{ name: 'archiveListItem', args: { id: 'i/b' } },
			{ name: 'archiveListItem', args: { id: 'i/c' } }
		]);
		expect(calls).toHaveLength(1);
		expect(calls[0].url.pathname).toBe('/list/push');
		expect(calls[0].url.searchParams.get('id')).toBe(ID);
		const { mutations, clientGroupID } = calls[0].body;
		expect(clientGroupID).toBeTruthy();
		expect(mutations.map((/** @type {any} */ m) => m.id)).toEqual([1, 2, 3]);
		expect(
			new Set(mutations.map((/** @type {any} */ m) => m.clientID)).size
		).toBe(1);
		expect(
			mutations.every(
				(/** @type {any} */ m) => m.args.accountId === SERVICE_ACCOUNT_ID
			)
		).toBe(true);
	});

	it('retries a failed push once with the same client', async () => {
		const { fetch, calls } = stubFetch((_u, _i, n) =>
			n === 1 ? new Response('boom', { status: 502 }) : json({ refusals: [] })
		);
		await gatewayWith(fetch).apply(ID, [
			{ name: 'archiveListItem', args: { id: 'i/a' } }
		]);
		expect(calls).toHaveLength(2);
		expect(calls[1].body.mutations[0].clientID).toBe(
			calls[0].body.mutations[0].clientID
		);
		expect(calls[1].body.clientGroupID).toBe(calls[0].body.clientGroupID);
	});

	it('a retry after a lost response is acked with no refusals, so callers must read back', async () => {
		// The first attempt committed (as a refusal) but its response was
		// lost to a 502; djibb acks the retry as already processed.
		const { fetch, calls } = stubFetch((_u, _i, n) =>
			n === 1 ? new Response('lost', { status: 502 }) : json({ refusals: [] })
		);
		await expect(
			gatewayWith(fetch).apply(ID, [
				{ name: 'archiveListItem', args: { id: 'i/a' } }
			])
		).resolves.toBeUndefined();
		expect(calls).toHaveLength(2);
	});

	it('does not retry a 429: it fails at once as a transport error', async () => {
		const { fetch, calls } = stubFetch(
			() =>
				new Response('slow down', {
					status: 429,
					headers: { 'Retry-After': '30' }
				})
		);
		const err = await gatewayWith(fetch)
			.apply(ID, [{ name: 'archiveListItem', args: { id: 'i/a' } }])
			.catch((e) => e);
		expect(calls).toHaveLength(1);
		expect(err).toBeInstanceOf(GatewayError);
		expect(err).toMatchObject({ code: 'transport', status: 429 });
	});

	it('throws PushRefusedError for a skip-and-ack refusal', async () => {
		const { fetch } = stubFetch(() =>
			json({ refusals: [{ mutationId: 1, status: 'stale' }] })
		);
		const err = await gatewayWith(fetch)
			.apply(ID, [{ name: 'archiveListItem', args: { id: 'i/a' } }])
			.catch((e) => e);
		expect(err).toBeInstanceOf(PushRefusedError);
		expect(err.refusals[0].status).toBe('stale');
	});

	it('refuses a never-do mutator without sending anything', async () => {
		const { fetch, calls } = stubFetch(() => json({}));
		await expect(
			gatewayWith(fetch).apply(ID, [
				{ name: /** @type {any} */ ('transferOwnership'), args: {} }
			])
		).rejects.toBeInstanceOf(GatewayError);
		expect(calls).toHaveLength(0);
	});

	it('reads an entity from a pull, and a 404 or an empty patch as null', async () => {
		const row = {
			id: ID,
			type: 'list',
			name: 'Claims',
			description: 'Hush claims for: l/w',
			child_element_refs: ['g/x'],
			authorization_rules: {
				authorized_accounts: { 'a/hush': { role: 'owner' } },
				default_role: 'restricted',
				set_by: 'user'
			}
		};
		const group = {
			id: 'g/x',
			type: 'group',
			name: 'Claims',
			parent_element_ref: ID,
			child_element_refs: []
		};
		const { fetch } = stubFetch((url) => {
			const id = url.searchParams.get('id');
			if (id === ID)
				return json({
					patch: [
						{ op: 'clear' },
						{ op: 'put', key: ID, value: row },
						{ op: 'put', key: 'g/x', value: group }
					]
				});
			if (id === 'l/empty') return json({ patch: [] });
			return json({ error: 'NotFoundError' }, 404);
		});
		const gw = gatewayWith(fetch);
		const e = await gw.readEntity(ID);
		expect(e?.rules).toEqual(row.authorization_rules);
		expect(e?.groups.map((g) => g.id)).toEqual(['g/x']);
		expect(await gw.readEntity('l/empty')).toBeNull();
		expect(await gw.readEntity('l/missing')).toBeNull();
	});

	it('reads the whole audit log across pages, oldest first', async () => {
		const page = (
			/** @type {number[]} */ seqs,
			/** @type {number | null} */ nextBefore
		) =>
			json({
				entries: seqs.map((seq) => ({
					seq,
					account_id: 'a/x',
					credential_id: null,
					name: 'createListItem',
					status: 'applied',
					args: JSON.stringify({ seq })
				})),
				nextBefore
			});
		const { fetch, calls } = stubFetch((url) =>
			url.searchParams.get('before') === null
				? page([5, 4, 3], 3)
				: page([2, 1], null)
		);
		const log = await gatewayWith(fetch).readAudit(ID);
		expect(log.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
		expect(log[0].args).toEqual({ seq: 1 });
		expect(calls[0].url.searchParams.get('limit')).toBe('200');
		expect(calls[1].url.searchParams.get('before')).toBe('3');
	});

	it('stops at a page budget with a tooLong GatewayError, and reads one newest page on its own', async () => {
		const page = (
			/** @type {number[]} */ seqs,
			/** @type {number | null} */ nextBefore
		) =>
			json({
				entries: seqs.map((seq) => ({
					seq,
					account_id: 'a/x',
					credential_id: null,
					name: 'setItemQuantity',
					status: 'succeeded',
					args: JSON.stringify({ seq })
				})),
				nextBefore
			});
		const pages = stubFetch((url) =>
			url.searchParams.get('before') === null ? page([5, 4], 4) : page([3, 2], 2)
		);
		await expect(
			gatewayWith(pages.fetch).readAudit(ID, { maxPages: 2 })
		).rejects.toMatchObject({ name: 'GatewayError', code: 'tooLong' });
		// The budget's pages, plus one to see whether anything is past it.
		expect(pages.calls).toHaveLength(3);

		// Exactly the budget: djibb still hands a cursor after a full last
		// page, and the page after it is empty. That isn't too long.
		const exact = stubFetch((url) => {
			const before = url.searchParams.get('before');
			return before === null
				? page([4, 3], 3)
				: before === '3'
					? page([2, 1], 1)
					: page([], null);
		});
		expect(
			(await gatewayWith(exact.fetch).readAudit(ID, { maxPages: 2 })).map((e) => e.seq)
		).toEqual([1, 2, 3, 4]);

		const recent = stubFetch(() => page([5, 4], 4));
		const newest = await gatewayWith(recent.fetch).readRecentAudit(ID);
		expect(newest.map((e) => e.seq)).toEqual([5, 4]);
		expect(recent.calls).toHaveLength(1);
	});

	it('reports audit times in epoch milliseconds (djibb sends seconds)', async () => {
		const entry = (
			/** @type {number} */ seq,
			/** @type {number | null} */ t
		) => ({
			seq,
			account_id: 'a/x',
			credential_id: null,
			name: 'initList',
			status: 'succeeded',
			args: null,
			timestamp_server: t
		});
		const { fetch } = stubFetch(() =>
			json({
				entries: [entry(2, null), entry(1, 1796500000)],
				nextBefore: null
			})
		);
		const log = await gatewayWith(fetch).readAudit(ID);
		expect(log.map((e) => e.timeServer)).toEqual([1796500000000, null]);
		expect(
			new Date(/** @type {number} */ (log[0].timeServer)).getUTCFullYear()
		).toBe(2026);
	});

	it('maps a 403 on the audit log to a forbidden GatewayError', async () => {
		const { fetch } = stubFetch(() => json({}, 403));
		await expect(gatewayWith(fetch).readAudit(ID)).rejects.toMatchObject({
			code: 'forbidden'
		});
	});

	it("asks /auth/session with the caller's own token, not the service's", async () => {
		const { fetch, calls } = stubFetch((_url, init) => {
			const auth = /** @type {Record<string, string>} */ (init.headers)
				.Authorization;
			return auth === 'Bearer caller-token'
				? json({ accounts: [{ id: 'a/grandma' }] })
				: json({ error: 'unauthenticated' }, 401);
		});
		const gw = gatewayWith(fetch);
		expect(await gw.whoIs('caller-token')).toBe('a/grandma');
		expect(calls[0].url.pathname).toBe('/auth/session');
		expect(calls[0].headers.Authorization).toBe('Bearer caller-token');
		expect(await gw.whoIs('stale-token')).toBeNull();
	});

	it("reads the caller's own role by pulling with the caller's token, not the service's", async () => {
		const puts = [
			{
				op: 'put',
				key: ID,
				value: {
					id: ID,
					name: 'Wishlist',
					description: '',
					authorization_rules: {
						authorized_accounts: {
							'a/may': { role: 'owner' },
							'a/joe': { role: 'viewer' }
						},
						default_role: 'restricted',
						set_by: 'user'
					},
					child_element_refs: []
				}
			}
		];
		const { fetch, calls } = stubFetch((_url, init) => {
			const auth = /** @type {Record<string, string>} */ (init.headers)
				.Authorization;
			if (auth === 'Bearer outsider-token') return json({ patch: [] });
			if (auth === 'Bearer gone-token') return json({}, 404);
			return json({ patch: puts });
		});
		const gw = gatewayWith(fetch);
		expect(await gw.callerView('may-token', 'a/may', ID)).toEqual({
			role: 'owner',
			ownerId: 'a/may',
			description: '',
			workspaceId: null
		});
		expect(calls[0].url.pathname).toBe('/list/pull');
		expect(calls[0].url.searchParams.get('id')).toBe(ID);
		expect(calls[0].headers.Authorization).toBe('Bearer may-token');
		expect((await gw.callerView('joe-token', 'a/joe', ID))?.role).toBe('viewer');
		// Below the read floor the patch is empty: nothing at all.
		expect(await gw.callerView('outsider-token', 'a/x', ID)).toBeNull();
		expect(await gw.callerView('gone-token', 'a/x', ID)).toBeNull();
		expect(calls.every((c) => c.headers.Authorization !== 'Bearer service-token')).toBe(true);
	});
});
