// Per-member role precondition (`expectedRole`) on `changeMemberRole` and
// `removeMember`, the protocol role order (`ROLE_RANK` / `roleAtLeast`),
// and GH #162 (a single-owner-invariant trip must skip-and-ack, not 500).
//
// Mutations set exactly the value sent; `expectedRole` is the optional
// compare-and-set guard. Intent like "at least editor" stays in the caller,
// which reads the role, compares with `roleAtLeast`, and writes the exact
// role with `expectedRole: <what it read>`. `null` means "not a member yet".

import { env, runInDurableObject } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, it, expect } from 'vitest';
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
 * Reads the list's rules and row version. "Writes nothing" is asserted on
 * the rules: the DO still bumps the row version on a `stale` no-op, which
 * is the separate bug GH #163.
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
    const seeded = await readRow(stub, listId);
    expect(seeded.rules.authorized_accounts[member]?.role).toBe('editor');

    return { listId, stub, owner, member, push };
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
        expect((await readRow(stub, listId)).rules).toEqual(before.rules);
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
        expect((await readRow(stub, listId)).rules).toEqual(before.rules);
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
        expect((await readRow(stub, listId)).rules).toEqual(before.rules);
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
        expect((await readRow(stub, listId)).rules).toEqual(before.rules);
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
        expect((await readRow(stub, listId)).rules).toEqual(before.rules);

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
