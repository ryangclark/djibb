/**
 * The audit log's author is stamped by the server (GH #111).
 *
 * `mutations.account_id` records who wrote. It used to copy the envelope
 * `accountId` the client sent, which the DO only checked was *one of* the
 * session's accounts — so a signed-in writer could send none (no author)
 * and a multi-account session could pick which account got the blame,
 * while the write itself was authorized by a different account's role.
 *
 * The rule pinned here: the author is the account the push was
 * *authorized as* — the account whose role was resolved for it:
 *   - `X-Djibb-Active-Account` (when the session holds it) names it;
 *   - else the envelope's own `accountId` names it (when held) — and the
 *     role is then resolved for *that* account, not borrowed from another;
 *   - else the most specific grant among the session's accounts (explicit
 *     > workspace), falling back to the first account at the default floor.
 * A missing envelope `accountId` is filled in with that account; one that
 * names a different (held) account is refused with skip-and-ack.
 * Anonymous writes keep a null author.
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

async function insertAccount(): Promise<Account> {
    const id = newId('account');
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

    it('multi-account: an envelope naming another held account cannot borrow the owner role', async () => {
        // Session holds A (owner) and B (no grant on this List). Before
        // #111 the push was authorized by A's owner role but logged as B.
        const a = await insertAccount();
        const b = await insertAccount();
        const { listId } = await createOwnedList(a, await cookieFor(a));
        const both = await cookieFor(a, b);

        const res = await postPush(
            listId,
            push('c_multi_b', [rename(listId, 'blamed-on-b', b.id)]),
            { Cookie: both },
        );
        expect(res.status).toBe(200);
        // Resolved as B, B is `restricted` → role gate refuses.
        expect(await listName(listId)).not.toBe('blamed-on-b');
        const body = (await res.json()) as { refusals: unknown[] };
        expect(body.refusals).toEqual([
            expect.objectContaining({ status: 'auth' }),
        ]);
        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({ status: 'skipped', account_id: b.id });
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

    it('multi-account: envelope accountId that disagrees with X-Djibb-Active-Account is refused (skip-and-ack)', async () => {
        const a = await insertAccount();
        const b = await insertAccount();
        const { listId } = await createOwnedList(a, await cookieFor(a));
        const both = await cookieFor(a, b);

        const res = await postPush(
            listId,
            push('c_multi_hdr', [rename(listId, 'mismatch', b.id)]),
            { Cookie: both, 'X-Djibb-Active-Account': a.id },
        );
        expect(res.status).toBe(200);
        expect(await listName(listId)).not.toBe('mismatch');
        const body = (await res.json()) as { refusals: unknown[] };
        expect(body.refusals).toEqual([
            expect.objectContaining({
                status: 'auth',
                reason: 'account_mismatch',
            }),
        ]);
        const last = (await auditLog(listId)).at(-1)!;
        expect(last).toMatchObject({ status: 'skipped', account_id: a.id });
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

    it('pre-init: a signed-in initList with no envelope accountId is authored (and owned) by the principal', async () => {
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
        const entity = await env.DJIBB_AUTH.prepare(
            'SELECT authorization_rules FROM workspace_entities WHERE id = ?',
        )
            .bind(listId)
            .first<{ authorization_rules: string }>();
        const rules = JSON.parse(entity!.authorization_rules);
        expect(rules.authorized_accounts[owner.id]?.role).toBe('owner');
    });
});
