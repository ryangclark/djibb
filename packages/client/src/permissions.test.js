import { describe, expect, it } from 'vitest';

import { entityCapabilities, resolveEntityRole } from './permissions.js';

/**
 * @param {Partial<import('@djibb/protocol/auth/rules').AuthorizationRules>} [overrides]
 * @returns {import('@djibb/protocol/auth/rules').AuthorizationRules}
 */
function rules(overrides = {}) {
	return {
		authorized_accounts: {},
		default_role: 'restricted',
		set_by: 'user',
		...overrides
	};
}

describe('resolveEntityRole (mirrors the server ladder, no active-account header)', () => {
	it('anonymous resolves to the default role', () => {
		expect(
			resolveEntityRole({
				rules: rules({ default_role: 'checker' }),
				workspaceId: null,
				accountIds: [],
				memberships: []
			})
		).toBe('checker');
	});

	it('an explicit grant wins over workspace membership and the floor', () => {
		expect(
			resolveEntityRole({
				rules: rules({
					default_role: 'editor',
					authorized_accounts: { 'a/me': { role: 'checker' } }
				}),
				workspaceId: 'w/1',
				accountIds: ['a/me'],
				memberships: [{ accountId: 'a/me', workspaceId: 'w/1', role: 'admin' }]
			})
		).toBe('checker');
	});

	it("workspace membership applies only to the entity's own workspace", () => {
		const input = {
			rules: rules({ default_role: 'viewer' }),
			accountIds: ['a/me'],
			memberships: [
				{ accountId: 'a/me', workspaceId: 'w/1', role: /** @type {const} */ ('editor') }
			]
		};
		expect(resolveEntityRole({ ...input, workspaceId: 'w/1' })).toBe('editor');
		expect(resolveEntityRole({ ...input, workspaceId: 'w/2' })).toBe('viewer');
		expect(resolveEntityRole({ ...input, workspaceId: null })).toBe('viewer');
	});

	it('across several accounts, an explicit grant on any account beats a workspace role', () => {
		expect(
			resolveEntityRole({
				rules: rules({ authorized_accounts: { 'a/two': { role: 'checker' } } }),
				workspaceId: 'w/1',
				accountIds: ['a/one', 'a/two'],
				memberships: [{ accountId: 'a/one', workspaceId: 'w/1', role: 'editor' }]
			})
		).toBe('checker');
	});

	it('a signed-in stranger falls to the default role', () => {
		expect(
			resolveEntityRole({
				rules: rules({ default_role: 'submitter' }),
				workspaceId: null,
				accountIds: ['a/me'],
				memberships: []
			})
		).toBe('submitter');
	});
});

describe('resolveEntityRole while the session or workspaces are unknown', () => {
	it('is unknown (null) before the session has loaded', () => {
		expect(
			resolveEntityRole({
				rules: rules({ default_role: 'checker' }),
				workspaceId: null,
				accountIds: null,
				memberships: []
			})
		).toBeNull();
	});

	it('is unknown when the role hinges on workspace memberships that have not loaded (or failed to)', () => {
		expect(
			resolveEntityRole({
				rules: rules({ default_role: 'checker' }),
				workspaceId: 'w/1',
				accountIds: ['a/me'],
				memberships: null
			})
		).toBeNull();
	});

	it('does not need memberships when an explicit grant decides it', () => {
		expect(
			resolveEntityRole({
				rules: rules({ authorized_accounts: { 'a/me': { role: 'editor' } } }),
				workspaceId: 'w/1',
				accountIds: ['a/me'],
				memberships: null
			})
		).toBe('editor');
	});

	it('does not need memberships for an entity outside any workspace, or for anonymous', () => {
		const base = { rules: rules({ default_role: 'checker' }), memberships: null };
		expect(resolveEntityRole({ ...base, workspaceId: null, accountIds: ['a/me'] })).toBe(
			'checker'
		);
		expect(resolveEntityRole({ ...base, workspaceId: 'w/1', accountIds: [] })).toBe('checker');
	});
});

describe('entityCapabilities (the protocol role sets, read in one place)', () => {
	it('a checker can check off and append, but not edit', () => {
		expect(entityCapabilities('checker')).toEqual({
			canEdit: false,
			canCheck: true,
			canAppend: true
		});
	});

	it('a submitter can only append', () => {
		expect(entityCapabilities('submitter')).toEqual({
			canEdit: false,
			canCheck: false,
			canAppend: true
		});
	});

	it('a viewer can do nothing', () => {
		expect(entityCapabilities('viewer')).toEqual({
			canEdit: false,
			canCheck: false,
			canAppend: false
		});
	});

	it('editor, owner, admin and ownerless can do everything', () => {
		for (const role of /** @type {const} */ (['editor', 'owner', 'admin', 'ownerless'])) {
			expect(entityCapabilities(role)).toEqual({
				canEdit: true,
				canCheck: true,
				canAppend: true
			});
		}
	});

	it('an unknown role shows every control and lets the server decide', () => {
		expect(entityCapabilities(null)).toEqual({
			canEdit: true,
			canCheck: true,
			canAppend: true
		});
	});
});
