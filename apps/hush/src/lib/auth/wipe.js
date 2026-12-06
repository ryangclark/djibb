// @ts-check
/**
 * Sign-out wipes the device (Hush ADR 0005, GH #124): the local copy of
 * every List (Replicache's IndexedDB stores: claims, Maybes, the inbox and
 * its assignments), the unflushed-work ledger and undo stacks in Web
 * Storage, and the token.
 *
 * Hush owns its whole origin, so "everything on this origin" is the
 * right scope: clearing both Web Storage areas and deleting every
 * IndexedDB database is simpler and harder to get wrong than listing
 * what Hush happened to write.
 */

/**
 * @typedef {object} WipeInput
 * @property {Pick<Storage, 'clear' | 'getItem' | 'setItem'>} local
 * @property {Pick<Storage, 'clear'>} session
 * @property {string[]} [keep] `localStorage` keys that survive, e.g. the
 *   pending ceremony's verifier while a sign-in is in flight.
 * @property {() => void} [clearToken] Removes the token cookie. Runs first.
 * @property {IDBFactory} [idb] Defaults to `globalThis.indexedDB`.
 * @property {() => Promise<unknown>} [closeAll] Closes open Replicache
 *   clients first. An open connection blocks `deleteDatabase`.
 * @property {() => Promise<unknown>} [fallbackDrop] For a browser without
 *   `indexedDB.databases()`: drop what Replicache knows about.
 * @property {number} [blockedTimeoutMs] How long to wait on a deletion
 *   another tab is blocking before moving on.
 */

/**
 * @param {WipeInput} input
 * @returns {Promise<{ deleted: string[], blocked: string[] }>}
 */
export async function wipeLocalData({
	local,
	session,
	keep = [],
	clearToken = () => {},
	idb = globalThis.indexedDB,
	closeAll = async () => {},
	fallbackDrop,
	blockedTimeoutMs = 3000
}) {
	// The token goes first: if anything below stalls, nobody can act as
	// this person from here any more.
	clearToken();
	const kept = keep.map((key) => /** @type {const} */ ([key, local.getItem(key)]));
	local.clear();
	session.clear();
	for (const [key, value] of kept) if (value !== null) local.setItem(key, value);

	await closeAll();

	if (!idb) return { deleted: [], blocked: [] };

	if (typeof idb.databases !== 'function') {
		await fallbackDrop?.();
		return { deleted: [], blocked: [] };
	}

	const names = (await idb.databases())
		.map((info) => info.name)
		.filter((name) => typeof name === 'string');

	const results = await Promise.all(
		names.map((name) => deleteDatabase(idb, name, blockedTimeoutMs))
	);
	return {
		deleted: names.filter((_, i) => results[i] === 'deleted'),
		blocked: names.filter((_, i) => results[i] === 'blocked')
	};
}

/**
 * Resolves `'blocked'` (rather than hanging) when another tab holds the
 * database open past the timeout. The deletion stays queued and completes
 * once that tab lets go, which the sign-out broadcast asks it to do.
 *
 * @param {IDBFactory} idb
 * @param {string} name
 * @param {number} timeoutMs
 * @returns {Promise<'deleted' | 'blocked'>}
 */
function deleteDatabase(idb, name, timeoutMs) {
	return new Promise((resolve, reject) => {
		const request = idb.deleteDatabase(name);
		/** @type {ReturnType<typeof setTimeout> | undefined} */
		let timer;
		request.onsuccess = () => {
			clearTimeout(timer);
			resolve('deleted');
		};
		request.onerror = () => {
			clearTimeout(timer);
			reject(request.error);
		};
		request.onblocked = () => {
			timer = setTimeout(() => resolve('blocked'), timeoutMs);
		};
	});
}
