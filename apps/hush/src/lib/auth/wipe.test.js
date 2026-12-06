import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { Replicache } from 'replicache';
import { wipeLocalData } from './wipe.js';
import { createTokenStore } from './tokenStore.js';
import { MemoryStorage } from './memoryStorage.test-helper.js';
import { MemoryCookieJar } from './memoryCookies.test-helper.js';

/** @param {IDBFactory} idb @param {string} name */
function openDb(idb, name) {
	return new Promise((resolve, reject) => {
		const req = idb.open(name, 1);
		req.onupgradeneeded = () => req.result.createObjectStore('kv');
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

/** @param {IDBFactory} idb */
async function databaseNames(idb) {
	return (await idb.databases()).map((d) => d.name);
}

/** @type {IDBFactory} */ let idb;
/** @type {MemoryStorage} */ let local;
/** @type {MemoryStorage} */ let session;

beforeEach(() => {
	idb = new IDBFactory();
	local = new MemoryStorage();
	session = new MemoryStorage();
});

describe('sign-out wipe', () => {
	it('deletes every IndexedDB database, clears both storages and the token', async () => {
		const cookies = new MemoryCookieJar();
		const store = createTokenStore({ cookies, local });
		store.write({ token: 't', accountId: 'a/x' }, { sharedDevice: false });
		local.setItem('djibb.unflushed:l/1:a/x', '1');
		session.setItem('djibb.undo:a/x:l/1', '[]');
		(await openDb(idb, 'rep:a/x:l/1:7')).close();
		(await openDb(idb, 'replicache-dbs-v0')).close();

		const result = await wipeLocalData({ local, session, idb, clearToken: () => store.clear() });

		expect(await databaseNames(idb)).toEqual([]);
		expect(result.deleted.sort()).toEqual(['rep:a/x:l/1:7', 'replicache-dbs-v0']);
		expect(local.length).toBe(0);
		expect(session.length).toBe(0);
		expect(store.read()).toBeNull();
	});

	it('drops the token before anything that can stall', async () => {
		const order = /** @type {string[]} */ ([]);
		await wipeLocalData({
			local,
			session,
			idb,
			clearToken: () => order.push('token'),
			closeAll: async () => {
				order.push('close');
			}
		});
		expect(order).toEqual(['token', 'close']);
	});

	it('keeps the listed localStorage keys (an in-flight sign-in) and nothing else', async () => {
		local.setItem('hush.connect.pending', '{"verifier":"v"}');
		local.setItem('hush.account', 'a/x');
		session.setItem('djibb.undo', '[]');
		await wipeLocalData({ local, session, idb, keep: ['hush.connect.pending', 'absent.key'] });
		expect(local.getItem('hush.connect.pending')).toBe('{"verifier":"v"}');
		expect(local.getItem('absent.key')).toBeNull();
		expect(local.length).toBe(1);
		expect(session.length).toBe(0);
	});

	it('closes open clients before deleting, so nothing blocks', async () => {
		const db = /** @type {IDBDatabase} */ (await openDb(idb, 'held-open'));
		let closed = false;
		const result = await wipeLocalData({
			local,
			session,
			idb,
			closeAll: async () => {
				db.close();
				closed = true;
			}
		});
		expect(closed).toBe(true);
		expect(result.blocked).toEqual([]);
		expect(await databaseNames(idb)).toEqual([]);
	});

	it('clears the token even when a database stays blocked', async () => {
		const db = /** @type {IDBDatabase} */ (await openDb(idb, 'other-tab'));
		db.onversionchange = () => {}; // a tab that ignores the request
		let tokenCleared = false;
		local.setItem('hush.account', 'a/x');
		const result = await wipeLocalData({
			local,
			session,
			idb,
			blockedTimeoutMs: 20,
			clearToken: () => (tokenCleared = true)
		});
		expect(result.blocked).toEqual(['other-tab']);
		expect(tokenCleared).toBe(true);
		expect(local.getItem('hush.account')).toBeNull();
		db.close();
	});

	it('wipes a real Replicache store, closed first by closeAll', async () => {
		// Replicache opens IndexedDB through the global, so this case uses
		// the global fake (installed by `fake-indexeddb/auto` above).
		const global = globalThis.indexedDB;
		const rep = new Replicache({
			name: 'a/x:l/1',
			kvStore: 'idb',
			mutators: {
				/** @param {import('replicache').WriteTransaction} tx */
				put: async (tx) => tx.set('k', 'v')
			},
			pullInterval: null,
			pusher: async () => ({ httpRequestInfo: { httpStatusCode: 200, errorMessage: '' } }),
			puller: async () => ({ httpRequestInfo: { httpStatusCode: 200, errorMessage: '' } })
		});
		await rep.mutate.put();
		await new Promise((r) => setTimeout(r, 50)); // let it persist
		expect((await databaseNames(global)).length).toBeGreaterThan(0);

		await wipeLocalData({ local, session, idb: global, closeAll: () => rep.close() });

		expect(await databaseNames(global)).toEqual([]);
	});

	it('uses the fallback where indexedDB.databases() is missing', async () => {
		let dropped = false;
		const noList = /** @type {IDBFactory} */ (
			/** @type {unknown} */ ({ deleteDatabase: () => {} })
		);
		await wipeLocalData({
			local,
			session,
			idb: noList,
			fallbackDrop: async () => {
				dropped = true;
			}
		});
		expect(dropped).toBe(true);
	});
});
