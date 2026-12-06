/**
 * Push-auth reconciliation on a narrowed-writer floor, end to end through
 * the worker (ADR 0020 amendment, GH #98 follow-up).
 *
 * On a `checker`-default list a denied mutation from a caller with NO
 * credential at all (no session cookie, no `Authorization` header) is a
 * genuinely anonymous visitor reaching above the floor: skip-and-ack with
 * an `auth` refusal, so their queue can't jam.
 *
 * A caller that PRESENTED a credential the worker couldn't validate (an
 * expired/revoked bearer token, an expired session cookie, or the blanked
 * cookie the worker sets after rejecting one) also resolves to anonymous,
 * but may be a real editor whose token lapsed. Oneshot/CLI/off-domain
 * clients send `accountId: null`, so the envelope's cross-account guard
 * can't catch them. That case must keep ADR 0020's throw, so the work
 * stays pending until the client re-authenticates.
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
import { CreateSession, GetAccountById } from '../src/auth/d1';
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
            'Floor Test',
            `floor-${Math.random().toString(36).slice(2)}@example.com`,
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

async function cookieFor(account: Account): Promise<string> {
    const session = await CreateSession(env.DJIBB_AUTH, {
        accounts: [account],
        ip_country: '',
    });
    return `djibb-session=${session.id}`;
}

const nextMutationId = new Map<string, number>();

function push(
    clientID: string,
    mutations: Array<{ name: string; args: Record<string, unknown> }>,
): PushRequestV1 {
    return {
        profileID: 'p_floor',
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

async function listName(listId: string): Promise<string> {
    return runInDurableObject(
        env.DJIBB_LIST.get(
            env.DJIBB_LIST.idFromName(listId),
        ) as DurableObjectStub<DjibbList>,
        async (_i, state) =>
            state.storage.sql
                .exec<{ name: string }>(
                    `SELECT name FROM list_elements WHERE id = ?;`,
                    listId,
                )
                .one().name,
    );
}

/**
 * An owned list with `default_role: 'checker'`, optionally naming `giver`
 * as an explicit checker (the Hush Claims shape).
 */
async function checkerFloorList(giver?: Account) {
    const owner = await insertAccount();
    const ownerCookie = await cookieFor(owner);
    const listId = newId('list');
    const ownerClient = `c_owner_${Math.random().toString(36).slice(2)}`;
    const authorized_accounts: Record<string, { role: string }> = {
        [owner.id]: { role: 'owner' },
    };
    if (giver) authorized_accounts[giver.id] = { role: 'checker' };
    const res = await postPush(
        listId,
        push(ownerClient, [
            {
                name: 'initList',
                args: { accountId: owner.id, listId, workspaceId: null },
            },
            {
                name: 'setListAuthRules',
                args: {
                    accountId: owner.id,
                    listId,
                    authorization_rules: {
                        authorized_accounts,
                        default_role: 'checker',
                        set_by: 'user',
                    },
                },
            },
        ]),
        { Cookie: ownerCookie },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ refusals: [] });
    return { listId, before: await listName(listId) };
}

function anonRename(listId: string) {
    return push(`c_visitor_${Math.random().toString(36).slice(2)}`, [
        { name: 'renameList', args: { accountId: null, listId, name: 'Hijacked' } },
    ]);
}

describe('narrowed-floor auth reconciliation over HTTP (GH #98 follow-up)', () => {
    it('no credential at all → 200 with an auth refusal (acked, queue unjammed)', async () => {
        const { listId, before } = await checkerFloorList();

        const res = await postPush(listId, anonRename(listId));

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            refusals: [expect.objectContaining({ status: 'auth' })],
        });
        expect(await listName(listId)).toBe(before);
    });

    it('an expired/revoked Bearer token → throws (not acked), so the client re-authenticates', async () => {
        const { listId, before } = await checkerFloorList();

        const res = await postPush(listId, anonRename(listId), {
            Authorization: 'Bearer djibb_expired_or_revoked_token',
        });

        expect(res.status).not.toBe(200);
        expect(await listName(listId)).toBe(before);
    });

    it('an expired session cookie → throws (not acked)', async () => {
        const { listId, before } = await checkerFloorList();

        const res = await postPush(listId, anonRename(listId), {
            Cookie: 'djibb-session=s/expired_session_id_aaaaa',
        });

        expect(res.status).not.toBe(200);
        expect(await listName(listId)).toBe(before);
    });

    it('the blanked cookie the worker sets after rejecting one → still throws (the retry must not be acked)', async () => {
        const { listId, before } = await checkerFloorList();

        const res = await postPush(listId, anonRename(listId), {
            Cookie: 'djibb-session=',
        });

        expect(res.status).not.toBe(200);
        expect(await listName(listId)).toBe(before);
    });

    it('a named checker (explicit grant, signed in) → 200 with an auth refusal', async () => {
        const giver = await insertAccount();
        const { listId, before } = await checkerFloorList(giver);

        const res = await postPush(
            listId,
            push(`c_giver_${Math.random().toString(36).slice(2)}`, [
                {
                    name: 'renameList',
                    args: { accountId: giver.id, listId, name: 'Hijacked' },
                },
            ]),
            { Cookie: await cookieFor(giver) },
        );

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            refusals: [expect.objectContaining({ status: 'auth' })],
        });
        expect(await listName(listId)).toBe(before);
    });
});
