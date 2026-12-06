// @ts-check
/** A Web Storage stand-in for tests. */
export class MemoryStorage {
	/** @type {Map<string, string>} */
	#map = new Map();
	get length() {
		return this.#map.size;
	}
	/** @param {string} key */
	getItem(key) {
		return this.#map.has(key) ? /** @type {string} */ (this.#map.get(key)) : null;
	}
	/** @param {string} key @param {string} value */
	setItem(key, value) {
		this.#map.set(key, String(value));
	}
	/** @param {string} key */
	removeItem(key) {
		this.#map.delete(key);
	}
	clear() {
		this.#map.clear();
	}
	/** @param {number} i */
	key(i) {
		return [...this.#map.keys()][i] ?? null;
	}
}
