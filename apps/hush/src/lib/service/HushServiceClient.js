// @ts-check
/**
 * Client for the Hush service (Hush ADR 0002): Hush's own SvelteKit server
 * routes, deployed with this app, acting as the `a/hush` service account.
 * The client sends its user's djibb token; the service uses it only to
 * learn who is calling (`GET /auth/session`) and never stores it.
 *
 * Stub for S1: the shape later slices fill in, with no routes yet. Each
 * future call (reconcile, join, draw, seen-mark, …) becomes a method here,
 * typed by its request and response, so screens never build service URLs.
 */

/**
 * @typedef {object} HushServiceClientOptions
 * @property {() => string | null} getToken The caller's djibb Bearer token.
 * @property {string} [baseUrl] The service's origin. Defaults to Hush's own
 *   origin, since the service is Hush's server routes.
 * @property {typeof fetch} [fetch]
 */

export class HushServiceError extends Error {
	/**
	 * @param {number} status
	 * @param {string} message
	 */
	constructor(status, message) {
		super(message);
		this.name = 'HushServiceError';
		this.status = status;
	}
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
		this.#baseUrl = (baseUrl ?? globalThis.location?.origin ?? '').replace(/\/$/, '');
		this.#fetch = fetchImpl ?? ((...args) => globalThis.fetch(...args));
	}

	/**
	 * The one request path every future method goes through.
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
		if (!res.ok) throw new HushServiceError(res.status, `${res.status} ${res.statusText}`);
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
}
