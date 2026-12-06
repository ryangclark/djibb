// @ts-check
/**
 * A cookie jar stand-in for tests, with a browser restart: session cookies
 * (no Max-Age) are dropped, persistent ones kept.
 */
export class MemoryCookieJar {
	/** @type {Map<string, { value: string, maxAgeSeconds?: number }>} */
	#cookies = new Map();
	/** @param {string} name */
	get(name) {
		return this.#cookies.get(name)?.value || null;
	}
	/** @param {string} name @param {string} value @param {{ maxAgeSeconds?: number }} attrs */
	set(name, value, { maxAgeSeconds } = {}) {
		this.#cookies.set(name, { value, maxAgeSeconds });
	}
	/** @param {string} name */
	remove(name) {
		this.#cookies.delete(name);
	}
	/** @param {string} name */
	attrs(name) {
		return this.#cookies.get(name);
	}
	/** Close and reopen the browser. */
	restart() {
		for (const [name, c] of this.#cookies) if (c.maxAgeSeconds === undefined) this.#cookies.delete(name);
	}
}
