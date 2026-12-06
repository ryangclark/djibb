/**
 * The audit log's author is stamped by the server (GH #111).
 *
 * `mutations.account_id` records who wrote. It used to copy the envelope
 * `accountId` the client sent, which the DO only checked was *one of* the
 * session's accounts, so a signed-in writer could send none and leave no
 * author.
 *
 * The rule pinned here touches ONLY the audit-log author column; who a
 * mutation runs as (`ctx.accountId`), role resolution, owner selection
 * and the operator gate behave exactly as before #111:
 *   - an explicit envelope `accountId` must be an account the session
 *     holds (else refused, as before) and is the author;
 *   - no claim -> the session's resolved account: the
 *     `X-Djibb-Active-Account` header (when held), else the sole account,
 *     else the one account whose grant won role resolution; null when
 *     that is ambiguous (several accounts at the winning level, or every
 *     account at the default floor);
 *   - anonymous -> null.
 */
import {
    env,
    createExecutionContext,
    runInDurableObject,
    waitOnExecutionContext,
} from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PushRequestV1 } from 'replicache';

import worker from '../src/index';
import {
    CreateCredential,
    CreateSession,
    GetAccountById,
} from '../src/auth/d1';
import type { DjibbList } from '../src/list/durable_object';
import { newId } from '@djibb/protocol/id';
import { OPERATOR_ACCOUNT_ID } from '@djibb/protocol/list';
import type { Account } from '@djibb/protocol/account';
import { PUSH_OUTCOMES_HEADER } from '@djibb/protocol/websocket/constants';
import { ensureD1Schema, resetWorkspaceData } from './helpers/d1';

const ORIGIN = 'http://localhost:5173';
const HOST = new URL(ORIGIN).host;

beforeAll(async () => {
    await ensureD1Schema();
});
beforeEach(async () => {
    await resetWorkspaceData();
});

async function insertAccount(id: string = newId('account')): Promise<Account> {
    await env.DJIBB_AUTH.prepare(
        `INSERT INTO accounts (
            id, display_name, email, email_verified, flags, image,
            provider_name, provider_client_id, time_created, time_updated,
            time_deleted, user_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    )
        .bind(
            id,
            'Audit Author',
            `audit-${Math.random().toString(36).slice(2)}@example.com`,
            1,
            null,
            null,
            'google',
            'g-' + Math.random().toString(36).slice(2),
            1_700_000_000,
            1_700_000_000,
            null,
            null,
        )
        .run();
    return (await GetAccountById(env.DJIBB_AUTH, id)) as Account;
}

async function cookieFor(...accounts: Account[]): Promise<string> {
    const session = await CreateSession(env.DJIBB_AUTH, {
        accounts,
        ip_country: '',
    });
    return `djibb-session=${session.id}`;
}

/** Replicache mutation ids count up from 1 per client. */
const nextMutationId = new Map<string, number>();

function push(
    clientID: string,
    mutations: Array<{ name: string; args: Record<string, unknown> }>,
): PushRequestV1 {
    return {
        profileID: 'p_audit',
        clientGroupID: `cg_${clientID}`,
        pushVersion: 1,
        schemaVersion: '1',
        mutations: mutations.map(m => {
            const id = (nextMutationId.get(clientID) ?? 0) + 1;
            nextMutationId.set(clientID, id);
            return {
            clientID,
            id,
            name: m.name,
            timestamp: Date.now(),
            args: { timestamp_client: new Date().toISOString(), ...m.args },
            };
        }),
    };
}

async function postPush(
    listId: string,
    body: PushRequestV1,
    headers: Record<string, string> = {},
): Promise<Response> {
    const req = new Request(
        `${ORIGIN}/list/push?id=${encodeURIComponent(listId)}`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Origin: ORIGIN,
                Host: HOST,
                [PUSH_OUTCOMES_HEADER]: '1',
                ...headers,
            },
            body: JSON.stringify(body),
        },
    );
    const ctx = createExecutionContext();
    const res = await worker.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
}

function stub(listId: string): DurableObjectStub<DjibbList> {
    return env.DJIBB_LIST.get(
        env.DJIBB_LIST.idFromName(listId),
    ) as DurableObjectStub<DjibbList>;
}

type LogRow = {
    name: string;
    status: string;
    account_id: string | null;
    credential_id: string | null;
};

async function auditLog(listId: string): Promise<LogRow[]> {
    return runInDurableObject(stub(listId), async (_i, state) =>
        state.storage.sql
            .exec<LogRow>(
                `SELECT name, status, account_id, credential_id
                 FROM mutations ORDER BY rowid;`,
            )
            .toArray(),
    );
}

async function listName(listId: string): Promise<string> {
    return runInDurableObject(stub(listId), async (_i, state) =>
        state.storage.sql
            .exec<{ name: string }>(
                `SELECT name FROM list_elements WHERE id = ?;`,
                listId,
            )
            .one().name,
    );
}

/** Creates a List owned by `owner` (default_role `restricted`). */
async function createOwnedList(owner: Account, cookie: string) {
    const listId = newId('list');
    const clientID = `c_${Math.random().toString(36).slice(2)}`;
    const res = await postPush(
        listId,
        push(clientID, [
            {
                name: 'initList',
                args: { accountId: owner.id, listId, workspaceId: null },
            },
        ]),
        { Cookie: cookie },
    );
    expect(res.status).toBe(200);
    return { listId, clientID };
}

function rename(listId: string, name: string, accountId: string | null) {
    return { name: 'renameList', args: { accountId, listId, name } };
}

type Rules = {
    default_role: string;
    authorized_accounts: Record<string, { role: string }>;
};

async function entityRules(listId: string): Promise<Rules | null> {
    const row = await env.DJIBB_AUTH.prepare(
        'SELECT authorization_rules FROM workspace_entities WHERE id = ?',
    )
        .bind(listId)
        .first<{ authorization_rules: string }>();
    return row ? (JSON.parse(row.authorization_rules) as Rules) : null;
}

async function hasEntity(listId: string): Promise<boolean> {
    return runInDurableObject(stub(listId), async (_i, state) => {
        const t = state.storage.sql
            .exec(
                `SELECT 1 FROM sqlite_master WHERE type='table' AND name='list_elements';`,
            )
            .toArray();
        if (t.length === 0) return false;
        return (
            state.storage.sql
                .exec(`SELECT 1 FROM list_elements WHERE id = ?;`, listId)
                .toArray().length > 0
        );
    });
}

/** An ownerless List (anonymous create): every account sits at the floor. */
async function createOwnerlessList() {
    const listId = newId('list');
    const res = await postPush(
        listId,
        push(`c_anon_${Math.random().toString(36).slice(2)}`, [
            {
                name: 'initList',
                args: { accountId: null, listId, workspaceId: null },
            },
        ]),
    );
    expect(res.status).toBe(200);
    return listId;
}

function addItem(listId: string, accountId: string | null) {
    return {
        name: 'renameList',
        args: { accountId, listId, name: `n-${Math.random()}` },
    };
}

describe('audit log author is stamped server-side (GH #111)', () => {
    it('fills a missing envelope accountId from the signed-in principal', async () => {
        const owner = await insertAccount();
        const cookie = await cookieFor(owner);
        const { listId, clientID } = await createOwnedList(owner, cookie);

        const res = await postPush(
            listId,
            push(clientID, [rename(listId, 'renamed', null)]),
            { Cookie: cookie },
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).toBe('renamed');

        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({
            name: 'renameList',
            status: 'succeeded',
            account_id: owner.id,
        });
    });

    it('records the credential account for a Bearer write with no envelope accountId', async () => {
        const owner = await insertAccount();
        const cookie = await cookieFor(owner);
        const { listId } = await createOwnedList(owner, cookie);
        const { credentialId, token } = await CreateCredential(
            env.DJIBB_AUTH,
            { accountId: owner.id },
        );

        const res = await postPush(
            listId,
            push('c_bearer', [rename(listId, 'by-cli', null)]),
            { Authorization: `Bearer ${token}` },
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).toBe('by-cli');

        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({
            status: 'succeeded',
            account_id: owner.id,
            credential_id: credentialId,
        });
    });

    it('multi-account: with no envelope accountId, the account whose grant authorized the write is recorded', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const { listId } = await createOwnedList(a, await cookieFor(a));
        // B first, so "first account" would be the wrong answer.
        const both = await cookieFor(b, a);

        const res = await postPush(
            listId,
            push('c_multi_none', [rename(listId, 'by-a', null)]),
            { Cookie: both },
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).toBe('by-a');
        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({ status: 'succeeded', account_id: a.id });
    });

    it('multi-account: with no envelope accountId, a held X-Djibb-Active-Account is recorded', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const listId = await createOwnerlessList();
        const both = await cookieFor(a, b);

        const res = await postPush(
            listId,
            push('c_multi_hdr', [rename(listId, 'by-b', null)]),
            { Cookie: both, 'X-Djibb-Active-Account': b.id },
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).toBe('by-b');
        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({ status: 'succeeded', account_id: b.id });
    });

    it('multi-account: with no claim and every account at the default floor, the author is null (ambiguous)', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const listId = await createOwnerlessList();

        const res = await postPush(
            listId,
            push('c_multi_floor', [rename(listId, 'whose', null)]),
            { Cookie: await cookieFor(a, b) },
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).toBe('whose');
        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({ status: 'succeeded', account_id: null });
    });

    it('an explicit claim on an account the session does not hold is refused', async () => {
        const a = await insertAccount();
        const stranger = await insertAccount();
        const listId = await createOwnerlessList();

        const res = await postPush(
            listId,
            push('c_foreign', [rename(listId, 'spoofed', stranger.id)]),
            { Cookie: await cookieFor(a) },
        );
        expect(res.status).not.toBe(200);
        expect(await listName(listId)).not.toBe('spoofed');
        expect(
            (await auditLog(listId)).some(r => r.account_id === stranger.id),
        ).toBe(false);
    });

    it('anonymous writes keep a null author', async () => {
        const listId = newId('list');
        const res = await postPush(
            listId,
            push('c_anon', [
                {
                    name: 'initList',
                    args: { accountId: null, listId, workspaceId: null },
                },
                rename(listId, 'anon-rename', null),
            ]),
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).toBe('anon-rename');
        const log = await auditLog(listId);
        expect(log.map(r => r.account_id)).toEqual([null, null]);
    });

    // Finding 1: a push whose mutations claim different held accounts.
    // Every one runs as before #111 (applied) and is logged as its claim.
    it('multi-account: one push claiming two different held accounts applies both, each logged as its claim', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const listId = await createOwnerlessList();

        const res = await postPush(
            listId,
            push('c_two_claims', [addItem(listId, a.id), addItem(listId, b.id)]),
            { Cookie: await cookieFor(a, b) },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { refusals: unknown[] };
        expect(body.refusals).toEqual([]);
        const log = (await auditLog(listId)).slice(-2);
        expect(log).toEqual([
            expect.objectContaining({ status: 'succeeded', account_id: a.id }),
            expect.objectContaining({ status: 'succeeded', account_id: b.id }),
        ]);
    });

    // Finding 2: a signed-in create with no claim stays ownerless, as
    // before #111. Only the audit author is filled in.
    it('pre-init: a signed-in initList with no envelope accountId is authored by the principal but stays ownerless', async () => {
        const owner = await insertAccount();
        const cookie = await cookieFor(owner);
        const listId = newId('list');

        const res = await postPush(
            listId,
            push('c_preinit', [
                {
                    name: 'initList',
                    args: { accountId: null, listId, workspaceId: null },
                },
            ]),
            { Cookie: cookie },
        );
        expect(res.status).toBe(200);
        const [row] = await auditLog(listId);
        expect(row).toMatchObject({
            name: 'initList',
            status: 'succeeded',
            account_id: owner.id,
        });
        const rules = await entityRules(listId);
        expect(rules?.authorized_accounts).toEqual({});
        expect(rules?.default_role).toBe('ownerless');
    });

    it('pre-init: a multi-account initList with no claim is ownerless and its author null (ambiguous)', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const listId = newId('list');

        const res = await postPush(
            listId,
            push('c_preinit_multi', [
                {
                    name: 'initList',
                    args: { accountId: null, listId, workspaceId: null },
                },
            ]),
            { Cookie: await cookieFor(b, a) },
        );
        expect(res.status).toBe(200);
        const rules = await entityRules(listId);
        expect(rules?.authorized_accounts).toEqual({});
        const [row] = await auditLog(listId);
        expect(row).toMatchObject({ status: 'succeeded', account_id: null });
    });

    it('pre-init: a workspace create with no claim is refused even when the first account is a member', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const workspaceId = newId('workspace');
        await env.DJIBB_AUTH.prepare(
            `INSERT INTO entity_memberships (account_id, entity_id, role, time_updated)
             VALUES (?, ?, ?, ?)`,
        )
            .bind(a.id, workspaceId, 'editor', 1_700_000_000)
            .run();
        const listId = newId('list');

        const res = await postPush(
            listId,
            push('c_preinit_ws', [
                {
                    name: 'initList',
                    args: { accountId: null, listId, workspaceId },
                },
            ]),
            { Cookie: await cookieFor(a, b) },
        );
        expect(res.status).not.toBe(200);
        expect(await hasEntity(listId)).toBe(false);
    });

    // Finding 3: the operator gate needs an explicit operator claim.
    it('operator: a null claim from the operator session does not pass the operator gate', async () => {
        const operator = await insertAccount(OPERATOR_ACCOUNT_ID);
        const listId = newId('list');

        const res = await postPush(
            listId,
            push('c_op_null', [
                {
                    name: 'initList',
                    args: {
                        accountId: null,
                        listId,
                        workspaceId: null,
                        defaultRole: 'editor',
                    },
                },
            ]),
            { Cookie: await cookieFor(operator) },
        );
        // Whatever the refusal looks like, the privileged create must not land.
        expect(await hasEntity(listId)).toBe(false);
        expect(
            (await auditLog(listId)).filter(r => r.status === 'succeeded'),
        ).toEqual([]);
        expect([200, 401, 403]).toContain(res.status);
    });

    it('operator: an explicit operator claim from the operator session passes the operator gate', async () => {
        const operator = await insertAccount(OPERATOR_ACCOUNT_ID);
        const listId = newId('list');

        const res = await postPush(
            listId,
            push('c_op_claim', [
                {
                    name: 'initList',
                    args: {
                        accountId: OPERATOR_ACCOUNT_ID,
                        listId,
                        workspaceId: null,
                        defaultRole: 'editor',
                    },
                },
            ]),
            { Cookie: await cookieFor(operator) },
        );
        expect(res.status).toBe(200);
        expect((await entityRules(listId))?.default_role).toBe('editor');
        const [row] = await auditLog(listId);
        expect(row).toMatchObject({
            status: 'succeeded',
            account_id: OPERATOR_ACCOUNT_ID,
        });
    });

    // Finding 4: the header must not override initList's own claim.
    it('pre-init: X-Djibb-Active-Account does not override initList args.accountId', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const listId = newId('list');

        const res = await postPush(
            listId,
            push('c_preinit_hdr', [
                {
                    name: 'initList',
                    args: { accountId: a.id, listId, workspaceId: null },
                },
                rename(listId, 'after-init', a.id),
            ]),
            { Cookie: await cookieFor(a, b), 'X-Djibb-Active-Account': b.id },
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { refusals: unknown[] };
        expect(body.refusals).toEqual([]);
        expect((await entityRules(listId))?.authorized_accounts).toEqual({
            [a.id]: expect.objectContaining({ role: 'owner' }),
        });
        expect(await listName(listId)).toBe('after-init');
        const log = await auditLog(listId);
        expect(log.map(r => [r.name, r.status, r.account_id])).toEqual([
            ['initList', 'succeeded', a.id],
            ['renameList', 'succeeded', a.id],
        ]);
    });

    // Finding 5: a non-array `mutations` is a 400, not a 500.
    it('a push whose `mutations` is not an array is a 400', async () => {
        const a = await insertAccount();
        const cookie = await cookieFor(a);
        const { listId } = await createOwnedList(a, cookie);

        const res = await postPush(
            listId,
            {
                ...push('c_bad', []),
                mutations: { not: 'an array' } as never,
            },
            { Cookie: cookie },
        );
        expect(res.status).toBe(400);
    });
});
