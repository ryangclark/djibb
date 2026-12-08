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
 * A List's description, the Workspace it's filed under, and who can read
 * it (every authorized account's role, the default role, and how many
 * invitations are pending: djibb shows those to its owner), or `null` when
 * it's gone or no longer ours (404/403). Anything else (offline, 5xx, 429,
 * an expired sign-in) throws, for the caller to handle.
 *
 * @param {string} id
 * @returns {Promise<import('$lib/giving/givingList.js').ListRead | null>}
 */
export async function readListDescription(id) {
	try {
		const puts = await pullEntity(api, { entityId: id, profileID: 'hush' });
		const root = /** @type {Record<string, any> | undefined} */ (
			puts.find((p) => p.key === id)?.value
		);
		if (!root) return null;
		const rules = root.authorization_rules ?? {};
		/** @type {Record<string, string | null>} */
		const accounts = {};
		for (const [account, grant] of Object.entries(rules.authorized_accounts ?? {})) {
			accounts[account] = typeof grant?.role === 'string' ? grant.role : null;
		}
		return {
			description: typeof root.description === 'string' ? root.description : '',
			workspaceId:
				typeof root.workspace_id === 'string' ? root.workspace_id : null,
			accounts,
			defaultRole: typeof rules.default_role === 'string' ? rules.default_role : null,
			pendingInvites: puts.filter((p) => p.key.startsWith('pending_invites/')).length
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
