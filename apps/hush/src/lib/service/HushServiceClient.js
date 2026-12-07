// @ts-check
/**
 * Client for the Hush service (Hush ADR 0002): Hush's own SvelteKit server
 * routes, deployed with this app, acting as the `a/hush` service account.
 * The client sends its user's djibb token; the service uses it only to
 * learn who is calling (`GET /auth/session`) and never stores it.
 *
 * Each call (reconcile, join, sign, draw, seen-mark, …) is a method here, typed
 * by its request and response, so screens never build service URLs.
 */

/**
 * @typedef {object} HushServiceClientOptions
 * @property {() => string | null} getToken The caller's djibb Bearer token.
 * @property {string} [baseUrl] The service's origin. Defaults to Hush's own
 *   origin, since the service is Hush's server routes.
 * @property {typeof fetch} [fetch]
 */

/**
 * The service's refusal reasons (`src/lib/server/exchanges.js`), which the
 * screens turn into plain words.
 *
 * @typedef {'not-found' | 'not-member' | 'not-organizer' | 'invalid-link' | 'closed' | 'used' | 'elsewhere' | 'joined' | 'gone' | 'busy' | 'slow-down' | 'not-joined' | 'cant-edit' | 'not-shareable' | 'giftee' | 'not-keeper' | 'not-linked' | 'claims-off' | 'in-workspace'} RefusalReason
 */

/**
 * @typedef {object} ExchangeView
 * @property {string} exchangeId
 * @property {boolean} open
 * @property {boolean} organizer Whether the caller organizes it.
 * @property {string | null} mySlotId
 * @property {{ id: string, visible: boolean, waitingFor: 'owner' | 'service' | null } | null} myList
 *   The list the caller shares here, whether the others can see it, and if
 *   not, what for: `owner` (only its owner can share it) or `service` (Hush
 *   isn't an admin of it yet).
 * @property {{ slotId: string, joined: boolean }[] | null} slots Organizers only.
 * @property {Visible} [visible] The hidden entities the caller may use
 *   (reconcile only).
 * @property {string[]} [seesClaims] Lists whose claims the caller opted in
 *   to see here (GH #204).
 * @property {string[]} [giftOf] Lists the caller is a giftee of (here, or
 *   recorded on their Claims from any Exchange): never offered the opt-in.
 * @property {Record<string, 'workspace'>} [claimsOff] Lists brought here
 *   whose claims are off, and why.
 */

/**
 * What the service hands a caller from `reconcile` (Hush ADR 0003
 * §Discovery): the Claims entity for every other participant's shared
 * list, keyed by that list's id, never the caller's own; and their inbox.
 *
 * @typedef {object} Visible
 * @property {Record<string, { claimsId: string, wishlistId: string }>} claims
 * @property {Record<string, string[]>} [mine] Claims id → the rows the
 *   caller wrote there, from its audit log (S7): told only to the author.
 * @property {Record<string, Record<string, number>>} [myCounts] Claims id →
 *   each of the caller's rows → the count they last wrote to it (S8): a 0
 *   there is their own Unclaim; a row reading other than this was changed
 *   by someone else, and the next reconcile restores it.
 * @property {Record<string, string[]>} [given] Claims id → the rows made in
 *   another Exchange whose occasion is over (S8): given, so last year's
 *   gift doesn't make the item look taken. Row ids only.
 * @property {Record<string, string[]>} [known] Claims id → every row the
 *   log knows of: `mine` speaks for these; a device's own claim not among
 *   them hasn't reached djibb yet.
 * @property {Record<string, Record<string, string>>} [signed] Claims id →
 *   claim row id → the signer's slot here, for claims the service vouches
 *   as signed in this Exchange (S7). The only source of a giver's name.
 * @property {string | null} inbox
 */

/**
 * @typedef {object} JoinPreview
 * @property {string} exchange e.g. "Test Birthday · 2027"
 * @property {string} organizer
 * @property {string | null} date `YYYY-MM-DD`
 * @property {string} slot
 */

export class HushServiceError extends Error {
	/**
	 * @param {number} status
	 * @param {string} message
	 * @param {{ reason?: RefusalReason | null, detail?: Record<string, string> }} [refusal]
	 */
	constructor(status, message, refusal = {}) {
		super(message);
		this.name = 'HushServiceError';
		this.status = status;
		/** The service's refusal reason, or `null` for any other failure. */
		this.reason = refusal.reason ?? null;
		/** @type {Record<string, string>} */
		this.detail = refusal.detail ?? {};
	}
}

/**
 * A refusal body, `{ error: <reason>, ...detail }`, or `null`.
 *
 * @param {string} text
 */
function refusalOf(text) {
	try {
		const body = JSON.parse(text);
		if (body && typeof body.error === 'string' && body.error !== 'service') {
			const { error, ...rest } = body;
			/** @type {Record<string, string>} */
			const detail = {};
			for (const [k, v] of Object.entries(rest)) {
				if (typeof v === 'string') detail[k] = v;
			}
			return { reason: /** @type {RefusalReason} */ (error), detail };
		}
	} catch {
		// Not JSON: not a refusal.
	}
	return null;
}

export class HushServiceClient {
	/** @type {() => string | null} */
	#getToken;
	/** @type {string} */
	#baseUrl;
	/** @type {typeof fetch} */
	#fetch;

	/** @param {HushServiceClientOptions} options */
	constructor({ getToken, baseUrl, fetch: fetchImpl }) {
		this.#getToken = getToken;
		this.#baseUrl = (baseUrl ?? globalThis.location?.origin ?? '').replace(
			/\/$/,
			''
		);
		this.#fetch = fetchImpl ?? ((...args) => globalThis.fetch(...args));
	}

	/**
	 * The one request path every method goes through.
	 *
	 * @template T
	 * @param {'GET' | 'POST'} method
	 * @param {`/api/${string}`} path
	 * @param {unknown} [json]
	 * @returns {Promise<T>} `undefined` for a 204 or an empty body
	 */
	async request(method, path, json) {
		const token = this.#getToken();
		/** @type {Record<string, string>} */
		const headers = {};
		if (token) headers.Authorization = `Bearer ${token}`;
		if (json !== undefined) headers['Content-Type'] = 'application/json';
		const res = await this.#fetch(`${this.#baseUrl}${path}`, {
			method,
			headers,
			body: json === undefined ? undefined : JSON.stringify(json)
		});
		if (!res.ok) {
			const refusal = refusalOf(await res.text().catch(() => ''));
			throw new HushServiceError(
				res.status,
				refusal?.reason ?? `${res.status} ${res.statusText}`,
				refusal ?? {}
			);
		}
		// A 204, or a 200 with nothing in it, is a valid "done": not JSON.
		if (res.status === 204) return /** @type {T} */ (undefined);
		const text = await res.text();
		if (!text) return /** @type {T} */ (undefined);
		try {
			return /** @type {T} */ (JSON.parse(text));
		} catch {
			throw new HushServiceError(res.status, 'invalid JSON');
		}
	}

	/**
	 * Reconcile an Exchange and learn the caller's place in it.
	 *
	 * @param {string} exchangeId
	 * @returns {Promise<ExchangeView>}
	 */
	reconcile(exchangeId) {
		return this.request('POST', '/api/exchange/reconcile', { exchangeId });
	}

	/**
	 * A slot's join link code (Organizer and co-organizers). The same one
	 * every time until it is used, or a fresh one with `reissue`.
	 *
	 * @param {string} exchangeId
	 * @param {string} slotId
	 * @param {{ reissue?: boolean }} [opts]
	 * @returns {Promise<{ code: string, slot: string }>}
	 */
	link(exchangeId, slotId, { reissue = false } = {}) {
		return this.request('POST', '/api/exchange/link', {
			exchangeId,
			slotId,
			...(reissue ? { reissue: true } : {})
		});
	}

	/**
	 * "That's me": the Organizer takes a slot themselves.
	 *
	 * @param {string} exchangeId
	 * @param {string} slotId
	 * @returns {Promise<{ exchangeId: string, slotId: string }>}
	 */
	bindMe(exchangeId, slotId) {
		return this.request('POST', '/api/exchange/bind-me', {
			exchangeId,
			slotId
		});
	}

	/**
	 * What a join link's page shows before sign-in.
	 *
	 * @param {string} code
	 * @returns {Promise<JoinPreview>}
	 */
	previewJoin(code) {
		return this.request('POST', '/api/join/preview', { code });
	}

	/**
	 * Join through a link, as the signed-in account.
	 *
	 * @param {string} code
	 * @returns {Promise<{ exchangeId: string, slotId: string }>}
	 */
	join(code) {
		return this.request('POST', '/api/join', { code });
	}

	/**
	 * Share a list with an Exchange from the caller's place in it, or stop
	 * sharing (`null`). The service checks the caller can edit it.
	 *
	 * @param {string} exchangeId
	 * @param {string | null} wishlistId
	 * @returns {Promise<{ exchangeId: string, slotId: string, listId: string | null, visible: boolean, waitingFor: 'owner' | 'service' | null }>}
	 */
	share(exchangeId, wishlistId) {
		return this.request('POST', '/api/exchange/share', {
			exchangeId,
			wishlistId
		});
	}

	/**
	 * "Show me what's claimed" on a list the caller keeps (owner or admin),
	 * or stop (`on: false`). The service checks the caller didn't bring it.
	 *
	 * @param {string} exchangeId
	 * @param {string} wishlistId
	 * @param {boolean} on
	 * @returns {Promise<{ exchangeId: string, wishlistId: string, seesClaims: boolean }>}
	 */
	seeClaims(exchangeId, wishlistId, on) {
		return this.request('POST', '/api/exchange/see-claims', {
			exchangeId,
			wishlistId,
			on
		});
	}

	/**
	 * Sign the caller's own claim now (a named claim, S7). Refused as
	 * `not-found` until the claim has reached djibb, and for a row that
	 * isn't the caller's.
	 *
	 * @param {string} wishlistId W, whose Claims the row is in.
	 * @param {string} claimId
	 * @returns {Promise<{ claimId: string, signed: true }>}
	 */
	signClaim(wishlistId, claimId) {
		return this.request('POST', '/api/claims/sign', { wishlistId, claimId });
	}
}
