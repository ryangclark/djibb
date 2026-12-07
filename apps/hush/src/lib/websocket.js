// Forked from apps/djibb-com/src/lib/websocket.js at main @ 76d776954 (GH #129; extraction: GH #155).
// Diff against the base: git diff 76d776954:apps/djibb-com/src/lib/websocket.js HEAD:apps/hush/src/lib/websocket.js

import { WebSocket } from 'partysocket';
import { IdTypes } from '@djibb/protocol/id';
import { WS_QUERY_CLIENT_ID } from '@djibb/protocol/websocket/constants';
import { wsOrigin } from '$lib/config';
import { RECONNECT, jitteredUrlProvider } from '$lib/reconnect.js';

/**
 * Initialize the websocket for an entity. Per ADR 0006 the URL
 * carries the Replicache `clientID` as `?c=<clientID>` so the DO can
 * tag the socket at accept time and unicast per-mutation outcomes
 * back to the originating tab.
 *
 * @param {string} entity_id
 * @param {string} [client_id] Replicache client id; when omitted the
 *   socket connects untagged and only receives `poke` broadcasts (no
 *   per-mutation outcomes).
 */
export function initialize(entity_id, client_id) {
	const path = entity_id.startsWith(`${IdTypes.template}/`)
		? 'template'
		: entity_id.startsWith(`${IdTypes.workspace}/`)
			? 'workspace'
			: 'list';
	const params = new URLSearchParams({ l: entity_id });
	if (client_id) params.set(WS_QUERY_CLIENT_ID, client_id);
	const url = `${wsOrigin}/${path}/websocket?${params.toString()}`;

	// Back off on refused handshakes (a 429 included) instead of retrying
	// flat every ~10s: see reconnect.js (GH #211).
	const { provide, onOpen } = jitteredUrlProvider(url);
	const ws = new WebSocket(provide, undefined, { ...RECONNECT });
	ws.addEventListener('open', onOpen);
	return ws;
}
