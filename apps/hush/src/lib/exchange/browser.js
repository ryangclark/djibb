// @ts-check
/**
 * The browser binding of `findExchanges`: the caller's own catalog, the
 * Lists shared with them, and a one-shot read of a List's name and
 * description, all over the Bearer token.
 */

import { pullEntity } from '@djibb/client/oneshot';
import { api, DjibbHttpError } from '$lib/api/client';
import { localStore } from '$lib/auth/browser.js';
import { findExchanges } from './exchange.js';

/** @typedef {{ id: string, type: string }} CatalogEntry */

/** @returns {Promise<CatalogEntry[]>} */
async function owned() {
	const body = /** @type {{ entities?: CatalogEntry[] }} */ (
		await api.get('/entities')
	);
	return body.entities ?? [];
}

/**
 * @param {string} accountId
 * @returns {Promise<CatalogEntry[]>}
 */
async function shared(accountId) {
	const suffix = accountId.slice(accountId.indexOf('/') + 1);
	const body = /** @type {CatalogEntry[]} */ (
		await api.get(`/a/${encodeURIComponent(suffix)}/shared`)
	);
	return Array.isArray(body) ? body : [];
}

/**
 * @param {string} id
 * @returns {Promise<import('./exchange.js').ListSummary | null>}
 */
async function readList(id) {
	try {
		const puts = await pullEntity(api, { entityId: id, profileID: 'hush' });
		const root = puts.find((p) => p.key === id)?.value;
		if (!root) return null;
		return {
			name: typeof root.name === 'string' ? root.name : '',
			description: typeof root.description === 'string' ? root.description : ''
		};
	} catch (err) {
		// Gone, or no longer shared with us: not one of our Exchanges.
		if (
			err instanceof DjibbHttpError &&
			(err.status === 404 || err.status === 403)
		)
			return null;
		throw err;
	}
}

/** @param {string} accountId */
export function findMyExchanges(accountId) {
	return findExchanges({
		accountId,
		storage: localStore,
		owned,
		shared: () => shared(accountId),
		readList
	});
}
