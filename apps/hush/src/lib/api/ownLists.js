// @ts-check
/**
 * Reading the signed-in person's own catalog, for finding the Lists Hush
 * keeps for them by their `Hush:` marker (Hush ADR 0002 GH #125): the
 * Wishlist (`wishlist/browser.js`) and the Giving List (`giving/browser.js`).
 * Both over the Bearer token.
 */

import { pullEntity } from '@djibb/client/oneshot';
import { api, DjibbHttpError } from '$lib/api/client';

/**
 * The caller's owned entities (`GET /entities`).
 *
 * @returns {Promise<{ id: string, type: string, name: string | null }[]>}
 */
export async function ownCatalog() {
	const body =
		/** @type {{ entities?: { id: string, type: string, name: string | null }[] }} */ (
			await api.get('/entities')
		);
	return body.entities ?? [];
}

/**
 * A List's description and the Workspace it's filed under, or `null` when
 * it's gone or no longer ours (404/403). Anything else (offline, 5xx, 429,
 * an expired sign-in) throws, for the caller to handle.
 *
 * @param {string} id
 * @returns {Promise<{ description: string, workspaceId: string | null } | null>}
 */
export async function readListDescription(id) {
	try {
		const puts = await pullEntity(api, { entityId: id, profileID: 'hush' });
		const root = puts.find((p) => p.key === id)?.value;
		if (!root) return null;
		return {
			description: typeof root.description === 'string' ? root.description : '',
			workspaceId:
				typeof root.workspace_id === 'string' ? root.workspace_id : null
		};
	} catch (err) {
		if (
			err instanceof DjibbHttpError &&
			(err.status === 404 || err.status === 403)
		)
			return null;
		throw err;
	}
}
