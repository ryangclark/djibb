/**
 * What may this session do on an entity? The client-side mirror of the
 * server's role ladder (`resolveRequestActor` in server-cf) and the
 * protocol's role sets, for presentation only: hide the controls a role
 * can't use, so a checker doesn't see an edit apply and then roll back
 * (GH #98 follow-up). The server's role gate stays the security boundary.
 *
 * The role sets come from the protocol (`EDIT_ROLES`, `CHECK_ROLES`,
 * `APPEND_ROLES`), never restated here, so a change to who may do what
 * reaches every client with no second list to update.
 */
import {
	APPEND_ROLES,
	CHECK_ROLES,
	EDIT_ROLES
} from '@djibb/protocol/list/mutators/_shared';

/**
 * @typedef {import('@djibb/protocol/auth/rules').AuthorizationRole} AuthorizationRole
 * @typedef {import('@djibb/protocol/auth/rules').AuthorizationRules} AuthorizationRules
 *
 * @typedef {object} Membership
 * @property {string} accountId
 * @property {string} workspaceId
 * @property {AuthorizationRole} role
 *
 * @typedef {object} EntityCapabilities
 * @property {boolean} canEdit Text, structure, archive, reorder, rename
 *   (`EDIT_ROLES`).
 * @property {boolean} canCheck Check off / change an item's count
 *   (`CHECK_ROLES`, `setItemQuantity`).
 * @property {boolean} canAppend Add an item (`APPEND_ROLES`,
 *   `createListItem`).
 */

/**
 * The role the server resolves for this session on an entity, or `null`
 * when it can't be known yet. Mirrors the server's no-header path (the
 * Replicache pusher sends no active-account header): an explicit grant on
 * any session account wins, then a workspace membership in the entity's
 * own workspace, then the entity's `default_role`. Anonymous (no accounts)
 * is always the default role.
 *
 * Unknown (`null`) is not "no access": `entityCapabilities(null)` shows
 * every control and lets the server decide, as the app did before roles
 * were mirrored. It is unknown while the session hasn't loaded
 * (`accountIds: null`), and while the answer hinges on workspace
 * memberships that haven't loaded or failed to (`memberships: null`) —
 * treating a failed fetch as "member of nothing" would drop a workspace
 * editor to the floor and hide every edit control.
 *
 * @param {object} input
 * @param {AuthorizationRules} input.rules The entity's rules.
 * @param {string | null} input.workspaceId The entity's workspace, if any.
 * @param {readonly string[] | null} input.accountIds Every account in the
 *   session; `null` until the session has loaded.
 * @param {readonly Membership[] | null} input.memberships The session's
 *   workspace memberships; `null` until they have loaded successfully.
 * @returns {AuthorizationRole | null}
 */
export function resolveEntityRole({ rules, workspaceId, accountIds, memberships }) {
	if (accountIds === null) return null;
	for (const accountId of accountIds) {
		const grant = rules.authorized_accounts[accountId];
		if (grant) return grant.role;
	}
	if (workspaceId && accountIds.length > 0) {
		if (memberships === null) return null;
		for (const accountId of accountIds) {
			const membership = memberships.find(
				(m) => m.accountId === accountId && m.workspaceId === workspaceId
			);
			if (membership) return membership.role;
		}
	}
	return rules.default_role;
}

/**
 * What a role may do, read off the protocol's role sets. `null` (role not
 * known yet) shows everything: the server's role gate decides.
 *
 * @param {AuthorizationRole | null} role
 * @returns {EntityCapabilities}
 */
export function entityCapabilities(role) {
	if (!role) return { canEdit: true, canCheck: true, canAppend: true };
	return {
		canEdit: EDIT_ROLES.includes(role),
		canCheck: CHECK_ROLES.includes(role),
		canAppend: APPEND_ROLES.includes(role)
	};
}
