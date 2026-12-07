// @ts-check
/**
 * The HTTP `DjibbGateway`: real djibb, as the service account.
 *
 * Built on `@djibb/client`: the transport presents the service's Bearer
 * token with an explicit `Origin` (djibb's CSRF gate refuses any non-GET
 * without an allowlisted `Origin`, Bearer or not; issue #128), and reads and
 * writes speak the one-shot Replicache protocol (`oneshot.js`).
 */

import {
	createTransport,
	bearerToken,
	DjibbHttpError
} from '@djibb/client/transport';
import { newOneShotClient, pullEntity } from '@djibb/client/oneshot';
import {
	GatewayError,
	PushRefusedError,
	assertAllowedMutation,
	callerViewOf,
	createOwnedVia,
	snapshotFromPuts
} from './gateway.js';

/** `/list/audit` serves at most 200 rows a page. */
const AUDIT_PAGE = 200;
/** A push is retried once, with the same client, on a network fault or 5xx (never a 429). */
const PUSH_ATTEMPTS = 2;

/**
 * @param {unknown} err
 * @param {number} status
 */
const isStatus = (err, status) =>
	err instanceof DjibbHttpError && err.status === status;

/**
 * @param {unknown} err
 * @param {string} what
 * @returns {never}
 */
function rethrow(err, what) {
	if (err instanceof DjibbHttpError) {
		const code =
			err.status === 404
				? 'notFound'
				: err.status === 403
					? 'forbidden'
					: err.status === 401
						? 'unauthenticated'
						: 'transport';
		throw new GatewayError(code, `${what}: ${err.message}`, {
			status: err.status,
			cause: err
		});
	}
	throw err;
}

/**
 * @param {object} config
 * @param {string} config.baseUrl The djibb API origin, e.g. `https://api.djibb.com`.
 * @param {string} config.token The service's Bearer token (a secret; never logged).
 * @param {string} config.origin Hush's own origin, an `AUTHORIZED_DOMAINS` entry.
 * @param {string} config.accountId The account the token belongs to (`a/hush`).
 * @param {typeof fetch} [config.fetch]
 * @returns {import('./gateway.js').DjibbGateway}
 */
export function createHttpGateway({
	baseUrl,
	token,
	origin,
	accountId,
	fetch
}) {
	const transport = createTransport({
		baseUrl,
		credential: bearerToken(token, { origin }),
		fetch
	});

	/** @param {string} id */
	async function readEntity(id) {
		try {
			const puts = await pullEntity(transport, {
				entityId: id,
				profileID: 'hush-service'
			});
			return snapshotFromPuts(
				id,
				/** @type {{ key: string, value: Record<string, any> }[]} */ (puts)
			);
		} catch (err) {
			if (isStatus(err, 404)) return null;
			rethrow(err, `read ${id}`);
		}
	}

	/**
	 * One page of the log, newest first.
	 *
	 * @param {string} id
	 * @param {number | null} before
	 * @returns {Promise<{ entries: import('./gateway.js').AuditEntry[], nextBefore: number | null }>}
	 */
	async function auditPage(id, before) {
		const query = new URLSearchParams({ id, limit: String(AUDIT_PAGE) });
		if (before !== null) query.set('before', String(before));
		/** @type {{ entries: any[], nextBefore: number | null }} */
		let page;
		try {
			page = await transport.get(`/list/audit?${query}`);
		} catch (err) {
			rethrow(err, `audit ${id}`);
		}
		return {
			entries: page.entries.map((e) => ({
				seq: e.seq,
				accountId: e.account_id ?? null,
				credentialId: e.credential_id ?? null,
				name: e.name,
				status: e.status,
				args: e.args ? safeParse(e.args) : null,
				// djibb sends epoch seconds (`strftime('%s')`); the port
				// speaks milliseconds, like `Date.now()`.
				timeServer:
					typeof e.timestamp_server === 'number'
						? e.timestamp_server * 1000
						: null
			})),
			nextBefore: page.nextBefore
		};
	}

	/**
	 * @param {string} id
	 * @param {{ maxPages?: number }} [opts]
	 */
	async function readAudit(id, { maxPages = Infinity } = {}) {
		/** @type {import('./gateway.js').AuditEntry[]} */
		const newestFirst = [];
		/** @type {number | null} */
		let before = null;
		let pages = 0;
		do {
			const page = await auditPage(id, before);
			if (pages >= maxPages) {
				// djibb hands a cursor after a full last page; only a page
				// that actually holds entries past the budget is too long.
				if (page.entries.length === 0) break;
				throw new GatewayError(
					'tooLong',
					`audit ${id}: longer than ${maxPages} pages`
				);
			}
			pages++;
			newestFirst.push(...page.entries);
			before = page.nextBefore;
		} while (before !== null);
		return newestFirst.reverse();
	}

	/** @param {string} id */
	async function readRecentAudit(id) {
		return (await auditPage(id, null)).entries;
	}

	/**
	 * @param {string} id
	 * @param {import('./gateway.js').Mutation[]} mutations
	 */
	async function apply(id, mutations) {
		if (mutations.length === 0) return;
		mutations.forEach(assertAllowedMutation);
		// One identity for the whole push, reused across a retry: the DO
		// dedupes on (clientID, mutationID), so a retry of a push that
		// already committed is acked without writing twice.
		const client = newOneShotClient();
		const now = new Date();
		const body = {
			profileID: 'hush-service',
			clientGroupID: client.clientGroupID,
			pushVersion: 1,
			schemaVersion: '',
			mutations: mutations.map((m, i) => ({
				id: i + 1,
				clientID: client.clientID,
				name: m.name,
				args: { ...m.args, accountId, timestamp_client: now.toISOString() },
				timestamp: now.getTime()
			}))
		};

		/** @type {{ refusals?: import('@djibb/client/oneshot').PushRefusal[] } | undefined} */
		let result;
		for (let attempt = 1; ; attempt++) {
			try {
				result = await transport.post(
					`/list/push?id=${encodeURIComponent(id)}`,
					{
						// Opt into the refusal report (otherwise a skip-and-ack
						// looks exactly like success).
						headers: { 'X-Djibb-Push-Outcomes': '1' },
						json: body
					}
				);
				break;
			} catch (err) {
				// A network fault or a 5xx is retried once. A 429 is not: an
				// immediate retry only spends more of the rate limit, so it
				// fails now and the next reconcile tries again.
				const transient = !(err instanceof DjibbHttpError) || err.status >= 500;
				if (!transient || attempt >= PUSH_ATTEMPTS) rethrow(err, `push ${id}`);
			}
		}
		const refusals = result?.refusals ?? [];
		if (refusals.length > 0) throw new PushRefusedError(refusals);
	}

	/** @param {string} callerToken */
	async function whoIs(callerToken) {
		// A transport of its own, so the caller's token never shares state
		// with the service's. It lives only for this call.
		const caller = createTransport({
			baseUrl,
			credential: bearerToken(callerToken, { origin }),
			fetch
		});
		try {
			/** @type {{ accounts?: { id: string }[] }} */
			const session = await caller.get('/auth/session');
			const accounts = session.accounts ?? [];
			// A Bearer token is one account. Anything else is ambiguous, so
			// it identifies nobody.
			return accounts.length === 1 ? accounts[0].id : null;
		} catch (err) {
			if (isStatus(err, 401) || isStatus(err, 403)) return null;
			rethrow(err, 'whoIs');
		}
	}

	/**
	 * @param {string} callerToken
	 * @param {string} callerId
	 * @param {string} id
	 */
	async function callerView(callerToken, callerId, id) {
		// Like `whoIs`: a transport of its own, for this one read.
		const caller = createTransport({
			baseUrl,
			credential: bearerToken(callerToken, { origin }),
			fetch
		});
		try {
			const puts = await pullEntity(caller, {
				entityId: id,
				profileID: 'hush-service'
			});
			const entity = snapshotFromPuts(
				id,
				/** @type {{ key: string, value: Record<string, any> }[]} */ (puts)
			);
			return callerViewOf(entity, callerId);
		} catch (err) {
			if (isStatus(err, 401) || isStatus(err, 403) || isStatus(err, 404)) {
				return null;
			}
			rethrow(err, `callerView ${id}`);
		}
	}

	/** @type {import('./gateway.js').DjibbGateway} */
	const gateway = {
		accountId,
		readEntity,
		readAudit,
		readRecentAudit,
		apply,
		whoIs,
		callerView,
		createOwned: (id, init, opts) => createOwnedVia(gateway, id, init, opts)
	};
	return gateway;
}

/** @param {string} raw */
function safeParse(raw) {
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}
