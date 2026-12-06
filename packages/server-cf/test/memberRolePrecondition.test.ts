// Per-member role precondition (`expectedRole`) on `changeMemberRole` and
// `removeMember`, the protocol role order (`ROLE_RANK` / `roleAtLeast`),
// and GH #162 (a single-owner-invariant trip must skip-and-ack, not 500).
//
// Mutations set exactly the value sent; `expectedRole` is the optional
// compare-and-set guard. Intent like "at least editor" stays in the caller,
// which reads the role, compares with `roleAtLeast`, and writes the exact
// role with `expectedRole: <what it read>`. `null` means "not a member yet".

import { env, runInDurableObject } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import type { PushRequestV1, WriteTransaction } from 'replicache';

import { DjibbList } from '../src/list/durable_object';
import { IdTypes, newId } from '@djibb/protocol/id';
import {
    ROLE_RANK,
    roleAtLeast,
    type AccountRole,
    type AuthorizationRules,
} from '@djibb/protocol/auth/rules';
import * as changeMemberRole from '@djibb/protocol/list/mutators/changeMemberRole';
import * as removeMember from '@djibb/protocol/list/mutators/removeMember';
import {
    CorruptRulesError,
    findOwnerAccountId,
} from '@djibb/protocol/list/mutators/_shared';
import { countingSqlStorage } from '../src/list/countingSql';
import { ensureD1Schema, resetWorkspaceData } from './helpers/d1';

// ---------- Helpers ----------

function getListStub(suffix: string) {
    const prefixed = `${IdTypes.list}/${suffix.padEnd(21, 'a').slice(0, 21)}`;
    const id = env.DJIBB_LIST.idFromName(prefixed);
    return {
        listId: prefixed,
        stub: env.DJIBB_LIST.get(id) as DurableObjectStub<DjibbList>,
    };
}

function makePush({
    clientGroupID,
    clientID,
    name,
    mutationId,
    body,
    accountId,
}: {
    clientGroupID: string;
    clientID: string;
    name: string;
    mutationId: number;
    body: Record<string, unknown>;
    accountId: string;
}): PushRequestV1 {
    return {
        profileID: 'p_test',
        clientGroupID,
        pushVersion: 1,
        schemaVersion: '1',
        mutations: [
            {
                clientID,
                id: mutationId,
                name,
                timestamp: Date.now(),
                args: {
                    accountId,
                    timestamp_client: new Date().toISOString(),
                    ...body,
                } as any,
            },
        ],
    };
}

/**
 * Reads the list's rules and row version. "Writes nothing" compares both:
 * a refused or `stale` no-op must not bump the version either (GH #163).
 */
async function readRow(stub: DurableObjectStub<DjibbList>, listId: string) {
    return runInDurableObject(stub, async (_i, state) => {
        const row = state.storage.sql
            .exec(
                `SELECT authorization_rules, version FROM list_elements WHERE id = ?;`,
                listId
            )
            .one();
        return {
            rules: JSON.parse(
                row.authorization_rules as string
            ) as AuthorizationRules,
            version: row.version as number,
        };
    });
}

/**
 * Init a list owned by `owner`, then add `member` as an editor (no
 * precondition). Returns a `push` helper that runs one mutation as the
 * owner with an auto-incrementing mutation id.
 */
async function setup(suffix: string) {
    const { listId, stub } = getListStub(suffix);
    const owner = newId('account');
    const member = newId('account');
    const clientGroupID = `cg_${suffix}`;
    const clientID = `c_${suffix}`;
    let nextId = 1;

    const push = (name: string, body: Record<string, unknown>) =>
        stub.handlePush({
            authorizedAccounts: [{ id: owner } as any],
            authorizedRole: nextId === 1 ? 'ownerless' : 'owner',
            listId,
            pushRequest: makePush({
                clientGroupID,
                clientID,
                name,
                mutationId: nextId++,
                accountId: owner,
                body,
            }),
        });

    await push('initList', { listId, workspaceId: null });
    await push('changeMemberRole', {
        listId,
        targetAccountId: member,
        role: 'editor',
    });
    const admin = newId('account');
    await push('changeMemberRole', {
        listId,
        targetAccountId: admin,
        role: 'admin',
    });
    const seeded = await readRow(stub, listId);
    expect(seeded.rules.authorized_accounts[member]?.role).toBe('editor');
    expect(seeded.rules.authorized_accounts[admin]?.role).toBe('admin');

    // Same thing as the admin, on its own Replicache client.
    let adminNextId = 1;
    const pushAsAdmin = (name: string, body: Record<string, unknown>) =>
        stub.handlePush({
            authorizedAccounts: [{ id: admin } as any],
            authorizedRole: 'admin',
            listId,
            pushRequest: makePush({
                clientGroupID: `${clientGroupID}_admin`,
                clientID: `${clientID}_admin`,
                name,
                mutationId: adminNextId++,
                accountId: admin,
                body,
            }),
        });

    return { listId, stub, owner, member, admin, push, pushAsAdmin };
}

// ---------- Role order ----------

describe('ROLE_RANK / roleAtLeast', () => {
    const ORDER: AccountRole[] = ['viewer', 'checker', 'editor', 'admin', 'owner'];

    it('ranks viewer < checker < editor < admin < owner', () => {
        for (let i = 1; i < ORDER.length; i++) {
            expect(ROLE_RANK[ORDER[i]!]).toBeGreaterThan(ROLE_RANK[ORDER[i - 1]!]);
        }
        expect(Object.keys(ROLE_RANK).sort()).toEqual([...ORDER].sort());
    });

    it('roleAtLeast holds exactly when have is at or above want', () => {
        for (const [hi, have] of ORDER.entries()) {
            for (const [wi, want] of ORDER.entries()) {
                expect(roleAtLeast(have, want), `${have} >= ${want}`).toBe(
                    hi >= wi
                );
            }
        }
    });

    it('a non-member (null) is below every role', () => {
        for (const want of ORDER) expect(roleAtLeast(null, want)).toBe(false);
    });
});

// ---------- changeMemberRole expectedRole (server) ----------

describe('changeMemberRole expectedRole precondition', () => {
    beforeAll(async () => {
        await ensureD1Schema();
    });
    beforeEach(async () => {
        await resetWorkspaceData();
    });

    it('applies when expectedRole matches the current role', async () => {
        const { listId, stub, member, push } = await setup('cmr_match');
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'admin',
            expectedRole: 'editor',
        });
        expect(result.error).toBeNull();
        const after = await readRow(stub, listId);
        expect(after.rules.authorized_accounts[member]?.role).toBe('admin');
    });

    it('returns stale and writes nothing when expectedRole mismatches', async () => {
        const { listId, stub, member, push } = await setup('cmr_mismatch');
        const before = await readRow(stub, listId);
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'admin',
            expectedRole: 'viewer',
        });
        expect(result.error).toBeNull();
        expect(await readRow(stub, listId)).toEqual(before);
    });

    it('expectedRole null on an existing member returns stale', async () => {
        const { listId, stub, member, push } = await setup('cmr_null_mem');
        const before = await readRow(stub, listId);
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'admin',
            expectedRole: null,
        });
        expect(result.error).toBeNull();
        expect(await readRow(stub, listId)).toEqual(before);
    });

    it('expectedRole null on a non-member adds them', async () => {
        const { listId, stub, push } = await setup('cmr_null_new');
        const stranger = newId('account');
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: stranger,
            role: 'checker',
            expectedRole: null,
        });
        expect(result.error).toBeNull();
        const after = await readRow(stub, listId);
        expect(after.rules.authorized_accounts[stranger]?.role).toBe('checker');
    });

    it('server mutator returns { status: "stale" } on a mismatch', () => {
        // Pure check on the server mutator's return shape, with a stub store.
        const rules: AuthorizationRules = {
            authorized_accounts: { 'a/o': { role: 'owner' }, 'a/m': { role: 'editor' } },
            default_role: 'restricted',
            set_by: 'user',
        };
        let writes = 0;
        const store = {
            getLiveEntityCasRow: () => ({ authorization_rules: JSON.stringify(rules) }),
            setEntityAuthorizationRules: () => {
                writes++;
            },
        } as any;
        const ctx = { store, role: 'owner', accountId: 'a/o', nextVersion: 9 } as any;
        expect(
            changeMemberRole.server(
                { listId: 'l/x', targetAccountId: 'a/m', role: 'admin', expectedRole: 'viewer' },
                ctx
            )
        ).toEqual({ status: 'stale' });
        expect(
            changeMemberRole.server(
                { listId: 'l/x', targetAccountId: 'a/m', role: 'admin', expectedRole: null },
                ctx
            )
        ).toEqual({ status: 'stale' });
        expect(
            removeMember.server(
                { listId: 'l/x', targetAccountId: 'a/m', expectedRole: 'viewer' },
                { ...ctx }
            )
        ).toEqual({ status: 'stale' });
        expect(writes).toBe(0);
    });
});

// ---------- removeMember expectedRole (server) ----------

describe('removeMember expectedRole precondition', () => {
    beforeAll(async () => {
        await ensureD1Schema();
    });
    beforeEach(async () => {
        await resetWorkspaceData();
    });

    it('removes when expectedRole matches the current role', async () => {
        const { listId, stub, member, push } = await setup('rm_match');
        const result = await push('removeMember', {
            listId,
            targetAccountId: member,
            expectedRole: 'editor',
        });
        expect(result.error).toBeNull();
        const after = await readRow(stub, listId);
        expect(after.rules.authorized_accounts[member]).toBeUndefined();
    });

    it('returns stale and writes nothing when expectedRole mismatches', async () => {
        const { listId, stub, member, push } = await setup('rm_mismatch');
        const before = await readRow(stub, listId);
        const result = await push('removeMember', {
            listId,
            targetAccountId: member,
            expectedRole: 'viewer',
        });
        expect(result.error).toBeNull();
        expect(await readRow(stub, listId)).toEqual(before);
    });

    it('expectedRole null on an existing member returns stale', async () => {
        const { listId, stub, member, push } = await setup('rm_null_mem');
        const before = await readRow(stub, listId);
        const result = await push('removeMember', {
            listId,
            targetAccountId: member,
            expectedRole: null,
        });
        expect(result.error).toBeNull();
        expect(await readRow(stub, listId)).toEqual(before);
    });
});

// ---------- Client mutators mirror the precondition ----------

function fakeTx(initial: Record<string, unknown>) {
    const data = new Map<string, unknown>(Object.entries(initial));
    let sets = 0;
    const tx = {
        get: async (k: string) => data.get(k),
        set: async (k: string, v: unknown) => {
            sets++;
            data.set(k, v);
        },
    } as unknown as WriteTransaction;
    return { tx, data, sets: () => sets };
}

describe('client mutators apply the same expectedRole check', () => {
    const listId = 'l/clientxxxxxxxxxxxxxxx';
    const ctx = { accountId: 'a/o', timestamp_client: new Date() };
    const entity = () => ({
        id: listId,
        version: 3,
        authorization_rules: {
            authorized_accounts: { 'a/o': { role: 'owner' }, 'a/m': { role: 'editor' } },
            default_role: 'restricted',
            set_by: 'user',
        },
    });
    const roleOf = (data: Map<string, unknown>, aid: string) =>
        (data.get(listId) as { authorization_rules: AuthorizationRules })
            .authorization_rules.authorized_accounts[aid]?.role;

    it('changeMemberRole: match applies, mismatch and null-on-member write nothing', async () => {
        const ok = fakeTx({ [listId]: entity() });
        await changeMemberRole.client(
            ok.tx,
            { listId, targetAccountId: 'a/m', role: 'admin', expectedRole: 'editor' },
            ctx
        );
        expect(roleOf(ok.data, 'a/m')).toBe('admin');

        for (const expectedRole of ['viewer', null] as const) {
            const f = fakeTx({ [listId]: entity() });
            await changeMemberRole.client(
                f.tx,
                { listId, targetAccountId: 'a/m', role: 'admin', expectedRole },
                ctx
            );
            expect(f.sets()).toBe(0);
            expect(roleOf(f.data, 'a/m')).toBe('editor');
        }
    });

    it('changeMemberRole: expectedRole null adds a non-member', async () => {
        const f = fakeTx({ [listId]: entity() });
        await changeMemberRole.client(
            f.tx,
            { listId, targetAccountId: 'a/new', role: 'viewer', expectedRole: null },
            ctx
        );
        expect(roleOf(f.data, 'a/new')).toBe('viewer');
    });

    it('removeMember: match removes, mismatch and null-on-member write nothing', async () => {
        const ok = fakeTx({ [listId]: entity() });
        await removeMember.client(
            ok.tx,
            { listId, targetAccountId: 'a/m', expectedRole: 'editor' },
            ctx
        );
        expect(roleOf(ok.data, 'a/m')).toBeUndefined();

        for (const expectedRole of ['viewer', null] as const) {
            const f = fakeTx({ [listId]: entity() });
            await removeMember.client(
                f.tx,
                { listId, targetAccountId: 'a/m', expectedRole },
                ctx
            );
            expect(f.sets()).toBe(0);
            expect(roleOf(f.data, 'a/m')).toBe('editor');
        }
    });
});

// ---------- GH #162: single-owner invariant must skip-and-ack ----------

describe('single-owner invariant refusal (GH #162)', () => {
    beforeAll(async () => {
        await ensureD1Schema();
    });
    beforeEach(async () => {
        await resetWorkspaceData();
    });

    it('a push that would set two owners is refused, not a 500', async () => {
        const { listId, stub, owner, member, push } = await setup('so_162');
        const before = await readRow(stub, listId);

        // setListAuthRules runs `assertSingleOwner` on the incoming rules
        // block, so two owners trips the invariant inside the mutator.
        const result = await push('setListAuthRules', {
            listId,
            authorization_rules: {
                authorized_accounts: {
                    [owner]: { role: 'owner' },
                    [member]: { role: 'owner' },
                },
                default_role: 'restricted',
                set_by: 'user',
            },
        });

        // Before the fix this was an UnexpectedError (500), which
        // Replicache retries forever, wedging the client's push queue.
        expect(result.error).toBeNull();
        expect(result.data?.refusals).toEqual([
            expect.objectContaining({
                status: 'precondition',
                reason: 'single_owner',
            }),
        ]);
        // `message` is developer-only (#161) and the raw invariant text
        // can name another account, so the refusal carries none.
        expect(result.data?.refusals?.[0]?.message).toBeUndefined();
        expect(await readRow(stub, listId)).toEqual(before);

        // Skip-and-ack: the queue moves on, so the next mutation lands.
        const next = await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'viewer',
            expectedRole: 'editor',
        });
        expect(next.error).toBeNull();
        expect(
            (await readRow(stub, listId)).rules.authorized_accounts[member]?.role
        ).toBe('viewer');
    });
});

// ---------- Permanent refusals are not `stale` ----------
//
// Callers retry only on `stale`. Refusals that a re-read can never fix
// carry a non-retryable status and a stable reason code instead.

describe('permanent member refusals carry a reason, not stale', () => {
    beforeAll(async () => {
        await ensureD1Schema();
    });
    beforeEach(async () => {
        await resetWorkspaceData();
    });

    const refusal = (status: string, reason: string) => [
        expect.objectContaining({ status, reason }),
    ];

    it('changeMemberRole: admin touching the owner is auth/owner_protected', async () => {
        const { listId, stub, owner, pushAsAdmin } = await setup('perm_cmr_own');
        const before = await readRow(stub, listId);
        const result = await pushAsAdmin('changeMemberRole', {
            listId,
            targetAccountId: owner,
            role: 'viewer',
        });
        expect(result.error).toBeNull();
        expect(result.data?.refusals).toEqual(refusal('auth', 'owner_protected'));
        expect(await readRow(stub, listId)).toEqual(before);
    });

    it('changeMemberRole: admin minting an owner is auth/owner_protected', async () => {
        const { listId, member, pushAsAdmin } = await setup('perm_cmr_mint');
        const result = await pushAsAdmin('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'owner',
        });
        expect(result.data?.refusals).toEqual(refusal('auth', 'owner_protected'));
    });

    it('changeMemberRole: demoting the last owner is precondition/last_owner', async () => {
        const { listId, stub, owner, push } = await setup('perm_cmr_last');
        const before = await readRow(stub, listId);
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: owner,
            role: 'admin',
        });
        expect(result.data?.refusals).toEqual(
            refusal('precondition', 'last_owner')
        );
        expect(await readRow(stub, listId)).toEqual(before);
    });

    it('removeMember: a non-member is a quiet idempotent no-op (no expectedRole, or null)', async () => {
        const { listId, stub, push } = await setup('perm_rm_none');
        const before = (await readRow(stub, listId)).rules;
        for (const extra of [{}, { expectedRole: null }]) {
            const result = await push('removeMember', {
                listId,
                targetAccountId: newId('account'),
                ...extra,
            });
            expect(result.error).toBeNull();
            expect(result.data?.refusals ?? []).toEqual([]);
        }
        expect((await readRow(stub, listId)).rules).toEqual(before);
    });

    it('removeMember: expectedRole <role> on a non-member is stale', () => {
        const rules: AuthorizationRules = {
            authorized_accounts: { 'a/o': { role: 'owner' } },
            default_role: 'restricted',
            set_by: 'user',
        };
        const store = {
            getLiveEntityCasRow: () => ({
                authorization_rules: JSON.stringify(rules),
            }),
            setEntityAuthorizationRules: () => {
                throw new Error('must not write');
            },
        } as any;
        expect(
            removeMember.server(
                { listId: 'l/x', targetAccountId: 'a/gone', expectedRole: 'editor' },
                { store, role: 'owner', accountId: 'a/o', nextVersion: 9 } as any
            )
        ).toEqual({ status: 'stale' });
    });

    it('removeMember: admin removing the owner is auth/owner_protected', async () => {
        const { listId, stub, owner, pushAsAdmin } = await setup('perm_rm_own');
        const before = await readRow(stub, listId);
        const result = await pushAsAdmin('removeMember', {
            listId,
            targetAccountId: owner,
        });
        expect(result.data?.refusals).toEqual(refusal('auth', 'owner_protected'));
        expect(await readRow(stub, listId)).toEqual(before);
    });

    it('removeMember: removing the last owner is precondition/last_owner', async () => {
        const { listId, owner, push } = await setup('perm_rm_last');
        const result = await push('removeMember', {
            listId,
            targetAccountId: owner,
        });
        expect(result.data?.refusals).toEqual(
            refusal('precondition', 'last_owner')
        );
    });

    it('an expectedRole mismatch is the only stale: no permanent refusal', async () => {
        const { listId, member, push } = await setup('perm_stale');
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'admin',
            expectedRole: 'viewer',
        });
        expect(result.error).toBeNull();
        expect(result.data?.refusals ?? []).toEqual([]);
    });

    it('a stale no-op is logged as skipped, not succeeded (GH #163)', async () => {
        const { listId, stub, member, push } = await setup('stale_log');
        await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'admin',
            expectedRole: 'viewer',
        });
        const statuses = await runInDurableObject(stub, async (_i, state) =>
            state.storage.sql
                .exec(
                    `SELECT status FROM mutations WHERE name = 'changeMemberRole' ORDER BY timestamp_server, id;`
                )
                .toArray()
                .map(r => r.status)
        );
        // Two seeding calls applied, the stale one skipped.
        expect(statuses.at(-1)).toBe('skipped');
    });

    it('owner can repair two-owner rules by demoting one of them', async () => {
        const { listId, stub, owner, member, push } = await setup('repair');
        await corruptToTwoOwners(stub, listId, owner, member);
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'admin',
        });
        expect(result.error).toBeNull();
        expect(result.data?.refusals ?? []).toEqual([]);
        const after = await readRow(stub, listId);
        expect(after.rules.authorized_accounts[owner]?.role).toBe('owner');
        expect(after.rules.authorized_accounts[member]?.role).toBe('admin');
    });

    it('a change that leaves two-owner rules corrupt is corrupt_rules', async () => {
        const { listId, stub, owner, member, admin, push } = await setup('still_corrupt');
        await corruptToTwoOwners(stub, listId, owner, member, admin);
        const before = await readRow(stub, listId);
        const result = await push('changeMemberRole', {
            listId,
            targetAccountId: admin,
            role: 'editor',
        });
        expect(result.data?.refusals).toEqual(
            refusal('precondition', 'corrupt_rules')
        );
        expect(await readRow(stub, listId)).toEqual(before);
    });
});

/** Overwrite the stored rules so `a` and `b` are both owners. */
async function corruptToTwoOwners(
    stub: DurableObjectStub<DjibbList>,
    listId: string,
    a: string,
    b: string,
    admin?: string
) {
    await runInDurableObject(stub, async (_i, state) => {
        state.storage.sql.exec(
            `UPDATE list_elements SET authorization_rules = ? WHERE id = ?;`,
            JSON.stringify({
                authorized_accounts: {
                    [a]: { role: 'owner' },
                    [b]: { role: 'owner' },
                    ...(admin ? { [admin]: { role: 'admin' } } : {}),
                },
                default_role: 'restricted',
                set_by: 'user',
            }),
            listId
        );
    });
}

// ---------- Inverses carry the precondition ----------

describe('member inverses carry expectedRole', () => {
    const listId = 'l/invxxxxxxxxxxxxxxxxxx';

    it('changeMemberRole restores the prior role only if the forward role still holds', () => {
        expect(
            changeMemberRole.inverse(
                { listId, targetAccountId: 'a/m', role: 'admin' },
                { priorRole: 'editor' }
            )
        ).toEqual({
            name: 'changeMemberRole',
            args: {
                listId,
                targetAccountId: 'a/m',
                role: 'editor',
                expectedRole: 'admin',
            },
        });
    });

    it('removing an owner is not undoable (re-adding as owner would demote the current owner)', () => {
        expect(
            removeMember.inverse(
                { listId, targetAccountId: 'a/m' },
                { priorRole: 'owner' }
            )
        ).toBeNull();
    });

    it('promote-to-owner is not undoable (the actor is now an admin)', () => {
        expect(
            changeMemberRole.inverse(
                { listId, targetAccountId: 'a/m', role: 'owner' },
                { priorRole: 'editor' }
            )
        ).toBeNull();
    });

    it('changeMemberRole on a new member undoes via removeMember guarded by the forward role', () => {
        expect(
            changeMemberRole.inverse(
                { listId, targetAccountId: 'a/m', role: 'viewer' },
                { priorRole: null }
            )
        ).toEqual({
            name: 'removeMember',
            args: { listId, targetAccountId: 'a/m', expectedRole: 'viewer' },
        });
    });

    it('removeMember re-adds only if the target is still not a member', () => {
        expect(
            removeMember.inverse(
                { listId, targetAccountId: 'a/m' },
                { priorRole: 'editor' }
            )
        ).toEqual({
            name: 'changeMemberRole',
            args: {
                listId,
                targetAccountId: 'a/m',
                role: 'editor',
                expectedRole: null,
            },
        });
    });

    it('an undo after someone else changed the role comes back stale, not an overwrite', async () => {
        await ensureD1Schema();
        await resetWorkspaceData();
        const { listId, stub, member, push } = await setup('inv_stale');
        // Forward: editor -> admin.
        const forward = {
            listId,
            targetAccountId: member,
            role: 'admin' as const,
        };
        await push('changeMemberRole', forward);
        // Someone else moves the member on.
        await push('changeMemberRole', {
            listId,
            targetAccountId: member,
            role: 'checker',
        });
        // Undo of the forward must not clobber `checker`.
        const undo = changeMemberRole.inverse(forward, {
            priorRole: 'editor',
        })!;
        await push(undo.name, undo.args as Record<string, unknown>);
        expect(
            (await readRow(stub, listId)).rules.authorized_accounts[member]?.role
        ).toBe('checker');
    });
});

// ---------- Corrupt stored rules (already two owners) ----------

describe('corrupt stored rules', () => {
    beforeAll(async () => {
        await ensureD1Schema();
    });
    beforeEach(async () => {
        await resetWorkspaceData();
    });

    it('findOwnerAccountId throws CorruptRulesError, not the post-image invariant error', () => {
        expect(() =>
            findOwnerAccountId({
                authorized_accounts: {
                    'a/x': { role: 'owner' },
                    'a/y': { role: 'owner' },
                },
                default_role: 'restricted',
                set_by: 'user',
            })
        ).toThrow(CorruptRulesError);
    });

    it('a mutation over already-corrupt rules skip-and-acks as corrupt_rules and logs loudly', async () => {
        const { listId, stub, owner, member, push } = await setup('corrupt');
        // Corrupt the stored rules directly: two owners.
        await runInDurableObject(stub, async (_i, state) => {
            state.storage.sql.exec(
                `UPDATE list_elements SET authorization_rules = ? WHERE id = ?;`,
                JSON.stringify({
                    authorized_accounts: {
                        [owner]: { role: 'owner' },
                        [member]: { role: 'owner' },
                    },
                    default_role: 'restricted',
                    set_by: 'user',
                }),
                listId
            );
        });

        const errorSpy = vi.spyOn(console, 'error');
        try {
            const result = await push('transferOwnership', {
                listId,
                toAccountId: member,
            });
            expect(result.error).toBeNull();
            expect(result.data?.refusals).toEqual([
                expect.objectContaining({
                    status: 'precondition',
                    reason: 'corrupt_rules',
                }),
            ]);
            expect(result.data?.refusals?.[0]?.message).toBeUndefined();
            expect(
                errorSpy.mock.calls.some(args =>
                    args.some(
                        a =>
                            typeof a === 'string' &&
                            a.includes('corrupt') &&
                            a.includes(listId)
                    )
                )
            ).toBe(true);
        } finally {
            errorSpy.mockRestore();
        }
    });
});

// ---------- Write-then-no-op guard ----------
//
// A mutator that writes and then returns `stale`/`gone`/a refusal would be
// rolled back by the DO (#163). The DO counts the rows the mutator changed
// (`countingSqlStorage`) and test/setup.ts fails any test that trips it.

describe('countingSqlStorage (write-contract guard input)', () => {
    beforeAll(async () => {
        await ensureD1Schema();
    });

    it('counts rows actually changed, not statements run', async () => {
        const { listId, stub } = await setup('counting_sql');
        const counts = await runInDurableObject(stub, async (_i, state) => {
            const counting = countingSqlStorage(state.storage.sql);
            counting.sql.exec(`SELECT id FROM list_elements;`).toArray();
            const afterRead = counting.rowsChanged();
            counting.sql.exec(
                `UPDATE list_elements SET name = name WHERE id = 'nope';`
            );
            const afterNoMatch = counting.rowsChanged();
            counting.sql.exec(
                `UPDATE list_elements SET name = name WHERE id = ?;`,
                listId
            );
            return { afterRead, afterNoMatch, afterOne: counting.rowsChanged() };
        });
        expect(counts).toEqual({ afterRead: 0, afterNoMatch: 0, afterOne: 1 });
    });
});
