// @ts-check
import { getContext, setContext } from 'svelte';
import { decodeWSMessage } from '@djibb/protocol/websocket/constants';
import { initList } from '$lib/replicache/index.svelte.js';
import { initialize as initWebsocket } from '$lib/websocket.js';
import { keepSocketFresh } from '$lib/reconnect.js';

/**
 * The one door from Hush's components to djibb entity sync. Components ask
 * for an entity by id and get its live data plus its mutators; they never
 * import Replicache, the websocket, or the forked sync layer behind them.
 * That keeps the fork swappable for `@djibb/client` later (GH #155) without
 * touching a screen.
 *
 * Each entity is opened once per tab and shared by reference count, so two
 * components showing the same List share one Replicache client and one
 * socket. `closeAll` stands everything down; sign-out calls it before
 * wiping IndexedDB, because an open connection blocks the deletion.
 *
 * S1 opens nothing yet: the tabs are empty. Later slices call `open` for
 * the inbox, Wishlist, Exchange Lists and Claims.
 */

/**
 * @typedef {object} EntityHandle
 * @property {string} entityId
 * @property {Record<string, import('replicache').ReadonlyJSONValue>} data
 *   Live, reactive key→value view of the entity's store.
 * @property {ReturnType<typeof initList>['mutate']} mutate
 * @property {ReturnType<typeof initList>['syncStatus']} syncStatus
 * @property {() => Promise<boolean>} isEmpty Whether this device's copy has
 *   nothing in it, queued work included. Resolves once the copy has opened.
 * @property {() => void} sendNow Send queued work at once, without waiting out
 *   the growing pause that follows failed sends.
 * @property {() => void} release Drop this holder's reference; the entity
 *   closes when the last holder releases it.
 */

/**
 * @typedef {object} Entry
 * @property {ReturnType<typeof initList>} list
 * @property {import('partysocket').WebSocket} socket
 * @property {() => void} stopFresh Removes `keepSocketFresh`'s listeners.
 * @property {number} refs
 */

/** Every live registry in this tab, so sign-out can reach them all. */
const registries = new Set();

/**
 * @param {{ accountId: string }} input
 */
export function createEntitySubscriptions({ accountId }) {
	/** @type {Map<string, Entry>} */
	const entries = new Map();

	/**
	 * @param {string} entityId
	 * @param {{ create?: boolean }} [opts] `create: true` only when this
	 *   client is minting the entity; opening an existing one must not fire
	 *   the empty-store `initList` shortcut.
	 * @returns {EntityHandle}
	 */
	function open(entityId, { create = false } = {}) {
		let entry = entries.get(entityId);
		if (!entry) {
			const list = initList({ accountId, listId: entityId, skipClientInit: !create });
			const socket = initWebsocket(entityId, list.client.clientID);
			socket.addEventListener('message', (event) => {
				const msg = decodeWSMessage(event.data);
				if (msg?.type === 'poke') list.client.pull();
				else if (msg?.type === 'mutation_outcome') {
					list.undoRuntime.handleOutcome({
						status: msg.status,
						mutationID: msg.mutationID,
						reason: msg.reason,
						message: msg.message
					});
				}
			});
			// Pull on reopen (pokes are lost while down) and reconnect at once
			// on focus / back online (GH #211).
			const stopFresh = keepSocketFresh({ socket, pull: () => list.client.pull() });
			entry = { list, socket, stopFresh, refs: 0 };
			entries.set(entityId, entry);
		}
		entry.refs += 1;
		const held = entry;
		let released = false;
		return {
			entityId,
			get data() {
				return held.list.list;
			},
			mutate: held.list.mutate,
			syncStatus: held.list.syncStatus,
			isEmpty: () => held.list.client.query((tx) => tx.isEmpty()),
			sendNow() {
				// A failure is Replicache's to retry, as for any other push.
				held.list.client.push({ now: true }).catch(() => {});
			},
			release() {
				if (released) return;
				released = true;
				held.refs -= 1;
				if (held.refs <= 0) void close(entityId);
			}
		};
	}

	/** @param {string} entityId */
	async function close(entityId) {
		const entry = entries.get(entityId);
		if (!entry) return;
		entries.delete(entityId);
		entry.stopFresh();
		entry.socket.close(1000);
		entry.list.syncStatus.close();
		await entry.list.client.close();
	}

	async function closeAll() {
		await Promise.all([...entries.keys()].map(close));
	}

	/** Close everything and forget this registry (its owner unmounted). */
	async function dispose() {
		registries.delete(registry);
		await closeAll();
	}

	const registry = { open, closeAll, dispose };
	registries.add(registry);
	return registry;
}

/** @typedef {ReturnType<typeof createEntitySubscriptions>} EntitySubscriptions */

/** Close every open entity in this tab. Used by sign-out. */
export async function closeAllSubscriptions() {
	await Promise.all([...registries].map((r) => r.closeAll()));
	registries.clear();
}

const CONTEXT_KEY = Symbol('ENTITY_SUBSCRIPTIONS');

/** @param {EntitySubscriptions} subscriptions */
export function setEntitySubscriptions(subscriptions) {
	return setContext(CONTEXT_KEY, subscriptions);
}

/** @returns {EntitySubscriptions} */
export function getEntitySubscriptions() {
	return getContext(CONTEXT_KEY);
}
