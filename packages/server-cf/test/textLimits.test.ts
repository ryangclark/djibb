import {
    env,
    createExecutionContext,
    runInDurableObject,
    waitOnExecutionContext,
} from 'cloudflare:test';
import { beforeAll, beforeEach, describe, it, expect } from 'vitest';
import type { PushRequestV1 } from 'replicache';

import worker from '../src/index';
import { DjibbList } from '../src/list/durable_object';
import { IdTypes, newId } from '@djibb/protocol/id';
import { TEXT_LIMITS } from '@djibb/protocol/list';
import { PUSH_OUTCOMES_HEADER } from '@djibb/protocol/websocket/constants';
import { ensureD1Schema, resetWorkspaceData } from './helpers/d1';

// Item, group and list `name`/`description` are length-capped on the
// *write* path (mutator args), not on the stored-row schemas: the read
// path parses stored rows with those, so capping them would turn any
// pre-existing long row into a pull that throws forever. An over-limit
// write must skip-and-ack (ADR 0020) — refused, acked, nothing written —
// never wedge the push. `mintFromBlank` content is the exception: it must
// match the stored Blank exactly (the DO preflight proves that), so it is
// not capped, or a Blank holding long text could never be minted.

beforeAll(async () => {
    await ensureD1Schema();
});
beforeEach(async () => {
    await resetWorkspaceData();
});

function getStub(prefix: string, name: string) {
    const prefixed = `${prefix}/${name.padEnd(21, 'a').slice(0, 21)}`;
    return {
        id: prefixed,
        stub: env.DJIBB_LIST.get(
            env.DJIBB_LIST.idFromName(prefixed)
        ) as DurableObjectStub<DjibbList>,
    };
}

const listStub = (name: string) => getStub(IdTypes.list, name);

function wireItem(parentRef: string, name: string, description?: string) {
    const now = new Date().toISOString();
    return {
        id: newId('item'),
        name,
        ...(description === undefined ? {} : { description }),
        parent_element_ref: parentRef,
        references_entity_id: null,
        time_created: now,
        time_deleted: null,
        time_updated: now,
        type: 'item' as const,
        value: { target_value: 1, value: 0, unit: 'bool' },
        version: 0,
    };
}

function wireGroup(parentRef: string, name: string, description?: string) {
    const now = new Date().toISOString();
    return {
        id: newId('group'),
        child_element_refs: [] as string[],
        name,
        ...(description === undefined ? {} : { description }),
        parent_element_ref: parentRef,
        time_created: now,
        time_deleted: null,
        time_updated: now,
        type: 'group' as const,
        version: 0,
    };
}

type WireMutation = { id: number; name: string; args: Record<string, unknown> };

function push(clientGroupID: string, mutations: WireMutation[]): PushRequestV1 {
    return {
        profileID: 'p_test',
        clientGroupID,
        pushVersion: 1,
        schemaVersion: '1',
        mutations: mutations.map(m => ({
            clientID: `${clientGroupID}_c`,
            id: m.id,
            name: m.name,
            timestamp: Date.now(),
            args: {
                accountId: null,
                timestamp_client: new Date().toISOString(),
                ...m.args,
            },
        })),
    };
}

async function pushAs(
    stub: DurableObjectStub<DjibbList>,
    listId: string,
    cg: string,
    mutations: WireMutation[]
) {
    return stub.handlePush({
        authorizedAccounts: [],
        authorizedRole: 'ownerless',
        listId,
        pushRequest: push(cg, mutations),
    });
}

/** A push through the real worker `fetch` path (pre-init checks included). */
async function postPush(
    kind: 'list' | 'template',
    entityId: string,
    body: PushRequestV1
): Promise<Response> {
    const origin = 'http://localhost:5173';
    const req = new Request(
        `${origin}/${kind}/push?id=${encodeURIComponent(entityId)}`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Origin: origin,
                Host: new URL(origin).host,
                [PUSH_OUTCOMES_HEADER]: '1',
            },
            body: JSON.stringify(body),
        }
    );
    const ctx = createExecutionContext();
    const res = await worker.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx);
    return res;
}

async function storedRow(
    stub: DurableObjectStub<DjibbList>,
    id: string
): Promise<{ name: string; description: string } | null> {
    return runInDurableObject(stub, async (_i, state) => {
        const rows = state.storage.sql
            .exec(`SELECT name, description FROM list_elements WHERE id = ?;`, id)
            .toArray();
        return (rows[0] as { name: string; description: string }) ?? null;
    });
}

async function setStoredDescription(
    stub: DurableObjectStub<DjibbList>,
    id: string,
    description: string
): Promise<void> {
    await runInDurableObject(stub, async (_i, state) => {
        state.storage.sql.exec(
            `UPDATE list_elements SET description = ? WHERE id = ?;`,
            description,
            id
        );
    });
}

async function lastMutationId(
    stub: DurableObjectStub<DjibbList>,
    clientID: string
): Promise<number> {
    return runInDurableObject(stub, async (_i, state) => {
        const rows = state.storage.sql
            .exec(
                `SELECT last_mutation_id FROM replicache_clients WHERE id = ?;`,
                clientID
            )
            .toArray();
        return Number(rows[0]?.last_mutation_id ?? 0);
    });
}

const over = (n: number) => 'x'.repeat(n + 1);
const ITEM_LONG_NAME = over(TEXT_LIMITS.item.name);
const ITEM_LONG_DESC = over(TEXT_LIMITS.item.description);

const skipped = (mutationId: number) => [
    expect.objectContaining({ mutationId, status: 'skipped' }),
];

describe('text limits: the constant', () => {
    it('exports one constant for list, group and item text', () => {
        expect(TEXT_LIMITS).toEqual({
            list: { name: 200, description: 10_000 },
            group: { name: 1_000, description: 20_000 },
            item: { name: 1_000, description: 20_000 },
        });
    });
});

describe('item text limits', () => {
    it('accepts an item exactly at both limits', async () => {
        const { id: listId, stub } = listStub('limitsatmax');
        const cg = 'cg_limits_atmax';
        await pushAs(stub, listId, cg, [
            { id: 1, name: 'initList', args: { listId, workspaceId: null } },
        ]);

        const item = wireItem(
            listId,
            'n'.repeat(TEXT_LIMITS.item.name),
            'd'.repeat(TEXT_LIMITS.item.description)
        );
        const res = await pushAs(stub, listId, cg, [
            { id: 2, name: 'createListItem', args: { item } },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals ?? []).toEqual([]);
        expect((await storedRow(stub, item.id))?.name).toHaveLength(
            TEXT_LIMITS.item.name
        );
    });

    it.each(['name', 'description'])(
        'createListItem with an over-limit %s skip-and-acks and writes nothing',
        async field => {
            const { id: listId, stub } = listStub(`limitscreate${field}`);
            const cg = `cg_limits_create_${field}`;
            await pushAs(stub, listId, cg, [
                { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            ]);

            const tooLong =
                field === 'name'
                    ? wireItem(listId, ITEM_LONG_NAME)
                    : wireItem(listId, 'ok', ITEM_LONG_DESC);
            const after = wireItem(listId, 'next');
            const res = await pushAs(stub, listId, cg, [
                { id: 2, name: 'createListItem', args: { item: tooLong } },
                { id: 3, name: 'createListItem', args: { item: after } },
            ]);

            // Not wedged: the push succeeds, the refused mutation is acked,
            // and the next mutation in the same push still applies.
            expect(res.error).toBeNull();
            expect(res.data?.refusals).toEqual(skipped(2));
            expect(await lastMutationId(stub, `${cg}_c`)).toBe(3);
            expect(await storedRow(stub, tooLong.id)).toBeNull();
            expect((await storedRow(stub, after.id))?.name).toBe('next');
        }
    );

    it('setItemFields with an over-limit description skip-and-acks', async () => {
        const { id: listId, stub } = listStub('limitssetfields');
        const cg = 'cg_limits_setfields';
        const item = wireItem(listId, 'Plain', 'short');
        await pushAs(stub, listId, cg, [
            { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            { id: 2, name: 'createListItem', args: { item } },
        ]);

        const res = await pushAs(stub, listId, cg, [
            {
                id: 3,
                name: 'setItemFields',
                args: { id: item.id, fields: { description: ITEM_LONG_DESC } },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual(skipped(3));
        expect(await lastMutationId(stub, `${cg}_c`)).toBe(3);
        expect((await storedRow(stub, item.id))?.description).toBe('short');
    });

    it('setItemsAtomic with an over-limit name skip-and-acks', async () => {
        const { id: listId, stub } = listStub('limitssetatomic');
        const cg = 'cg_limits_setatomic';
        const item = wireItem(listId, 'Plain');
        await pushAs(stub, listId, cg, [
            { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            { id: 2, name: 'createListItem', args: { item } },
        ]);

        const res = await pushAs(stub, listId, cg, [
            {
                id: 3,
                name: 'setItemsAtomic',
                args: { items: [{ id: item.id, fields: { name: ITEM_LONG_NAME } }] },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual(skipped(3));
        expect((await storedRow(stub, item.id))?.name).toBe('Plain');
    });

    it('trimming a pre-cap long description works; undoing the trim is refused', async () => {
        // An item stored before the cap may hold a long description. A
        // forward edit that trims it names the long value only in
        // `expected` (uncapped), so it applies. Its undo would write the
        // long value back through `fields` (capped), so it is refused:
        // undo cannot restore over-limit text. The client refuses that
        // undo up front with a clear error (see @djibb/client tests).
        const { id: listId, stub } = listStub('limitsexpected');
        const cg = 'cg_limits_expected';
        const item = wireItem(listId, 'Plain', 'short');
        await pushAs(stub, listId, cg, [
            { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            { id: 2, name: 'createListItem', args: { item } },
        ]);
        await setStoredDescription(stub, item.id, ITEM_LONG_DESC);

        const trim = await pushAs(stub, listId, cg, [
            {
                id: 3,
                name: 'setItemFields',
                args: {
                    id: item.id,
                    fields: { description: 'trimmed' },
                    expected: { description: ITEM_LONG_DESC },
                },
            },
        ]);
        expect(trim.error).toBeNull();
        expect(trim.data?.refusals ?? []).toEqual([]);
        expect((await storedRow(stub, item.id))?.description).toBe('trimmed');

        const undo = await pushAs(stub, listId, cg, [
            {
                id: 4,
                name: 'setItemFields',
                args: {
                    id: item.id,
                    fields: { description: ITEM_LONG_DESC },
                    expected: { description: 'trimmed' },
                },
            },
        ]);
        expect(undo.error).toBeNull();
        expect(undo.data?.refusals).toEqual(skipped(4));
        expect((await storedRow(stub, item.id))?.description).toBe('trimmed');
    });

    it('initList content with an over-limit item skip-and-acks the whole init', async () => {
        const { id: listId, stub } = listStub('limitsinit');
        const item = wireItem(listId, 'ok', ITEM_LONG_DESC);
        const res = await pushAs(stub, listId, 'cg_limits_init', [
            {
                id: 1,
                name: 'initList',
                args: {
                    listId,
                    workspaceId: null,
                    name: 'Seeded',
                    childElementRefs: [item.id],
                    groups: [],
                    items: [item],
                },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual(skipped(1));
        expect(await storedRow(stub, item.id)).toBeNull();
    });
});

describe('first-mutation over-limit content through the worker', () => {
    it('an over-limit initList for a new list is acked as a refusal, not a 400', async () => {
        // The worker's pre-init check reads only the envelope fields it
        // needs; content validation is the DO's, which skip-and-acks. A
        // 400 here would never be acked, so Replicache would retry it
        // forever.
        const listId = newId('list');
        const item = wireItem(listId, 'ok', ITEM_LONG_DESC);
        const res = await postPush(
            'list',
            listId,
            push('cg_limits_fetch_init', [
                {
                    id: 1,
                    name: 'initList',
                    args: {
                        listId,
                        workspaceId: null,
                        name: 'Seeded',
                        childElementRefs: [item.id],
                        groups: [],
                        items: [item],
                    },
                },
            ])
        );

        expect(res.status).toBe(200);
        expect(((await res.json()) as { refusals: unknown[] }).refusals).toEqual(
            skipped(1)
        );
        const stub = env.DJIBB_LIST.get(
            env.DJIBB_LIST.idFromName(listId)
        ) as DurableObjectStub<DjibbList>;
        expect(await lastMutationId(stub, 'cg_limits_fetch_init_c')).toBe(1);
    });

    it('still rejects a first mutation whose listId does not match the URL', async () => {
        const listId = newId('list');
        const res = await postPush(
            'list',
            listId,
            push('cg_limits_fetch_mismatch', [
                {
                    id: 1,
                    name: 'initList',
                    args: { listId: newId('list'), workspaceId: null },
                },
            ])
        );
        expect(res.status).toBe(400);
    });
});

describe('mintFromBlank is not capped', () => {
    it('mints a Blank that holds an over-limit item description', async () => {
        // The Blank was stored before the cap (simulated by writing the
        // long text straight into its row). A mint must copy it exactly
        // to pass fork verification, so the mint's content can't be capped.
        const { id: blankId, stub: blankStub } = getStub(
            IdTypes.template,
            'limitsblank'
        );
        const blankItem = wireItem(blankId, 'Pack socks', 'short');
        const seed = await pushAs(blankStub, blankId, 'cg_limits_blank', [
            {
                id: 1,
                name: 'initList',
                args: {
                    listId: blankId,
                    workspaceId: null,
                    name: 'Packing',
                    childElementRefs: [blankItem.id],
                    groups: [],
                    items: [blankItem],
                },
            },
        ]);
        expect(seed.error).toBeNull();
        await setStoredDescription(blankStub, blankItem.id, ITEM_LONG_DESC);

        const { id: listId, stub } = listStub('limitsmint');
        const mintedItem = wireItem(listId, 'Pack socks', ITEM_LONG_DESC);
        const mint = await pushAs(stub, listId, 'cg_limits_mint', [
            {
                id: 1,
                name: 'mintFromBlank',
                args: {
                    listId,
                    workspaceId: null,
                    blankId,
                    name: 'Packing',
                    childElementRefs: [mintedItem.id],
                    groups: [],
                    items: [mintedItem],
                },
            },
        ]);
        expect(mint.error).toBeNull();
        expect(mint.data?.refusals ?? []).toEqual([]);
        expect((await storedRow(stub, mintedItem.id))?.description).toBe(
            ITEM_LONG_DESC
        );
    });
});

describe('group text limits', () => {
    it.each(['name', 'description'])(
        'initList content with an over-limit group %s skip-and-acks',
        async field => {
            const { id: listId, stub } = listStub(`limitsgroupinit${field}`);
            const group =
                field === 'name'
                    ? wireGroup(listId, over(TEXT_LIMITS.group.name))
                    : wireGroup(listId, 'ok', over(TEXT_LIMITS.group.description));
            const res = await pushAs(stub, listId, `cg_limits_ginit_${field}`, [
                {
                    id: 1,
                    name: 'initList',
                    args: {
                        listId,
                        workspaceId: null,
                        name: 'Seeded',
                        childElementRefs: [group.id],
                        groups: [group],
                        items: [],
                    },
                },
            ]);
            expect(res.error).toBeNull();
            expect(res.data?.refusals).toEqual(skipped(1));
            expect(await storedRow(stub, group.id)).toBeNull();
        }
    );

    async function listWithGroup(name: string) {
        const { id: listId, stub } = listStub(name);
        const group = wireGroup(listId, 'Group', 'short');
        const cg = `cg_${name}`;
        const init = await pushAs(stub, listId, cg, [
            {
                id: 1,
                name: 'initList',
                args: {
                    listId,
                    workspaceId: null,
                    name: 'Seeded',
                    childElementRefs: [group.id],
                    groups: [group],
                    items: [],
                },
            },
        ]);
        expect(init.data?.refusals ?? []).toEqual([]);
        return { listId, stub, group, cg };
    }

    it('accepts a group exactly at both limits', async () => {
        const { listId, stub, group, cg } = await listWithGroup('limitsgroupmax');
        const res = await pushAs(stub, listId, cg, [
            {
                id: 2,
                name: 'setGroupFields',
                args: {
                    id: group.id,
                    fields: {
                        name: 'n'.repeat(TEXT_LIMITS.group.name),
                        description: 'd'.repeat(TEXT_LIMITS.group.description),
                    },
                },
            },
        ]);
        expect(res.data?.refusals ?? []).toEqual([]);
        expect((await storedRow(stub, group.id))?.name).toHaveLength(
            TEXT_LIMITS.group.name
        );
    });

    it('setGroupFields with an over-limit name skip-and-acks', async () => {
        const { listId, stub, group, cg } = await listWithGroup('limitsgroupset');
        const res = await pushAs(stub, listId, cg, [
            {
                id: 2,
                name: 'setGroupFields',
                args: {
                    id: group.id,
                    fields: { name: over(TEXT_LIMITS.group.name) },
                },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual(skipped(2));
        expect((await storedRow(stub, group.id))?.name).toBe('Group');
    });

    it('setGroupsAtomic with an over-limit description skip-and-acks', async () => {
        const { listId, stub, group, cg } = await listWithGroup('limitsgroupatomic');
        const res = await pushAs(stub, listId, cg, [
            {
                id: 2,
                name: 'setGroupsAtomic',
                args: {
                    groups: [
                        {
                            id: group.id,
                            fields: {
                                description: over(TEXT_LIMITS.group.description),
                            },
                        },
                    ],
                },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual(skipped(2));
        expect((await storedRow(stub, group.id))?.description).toBe('short');
    });
});

describe('list text limits', () => {
    it.each([
        ['renameList', (listId: string) => ({ listId, name: over(TEXT_LIMITS.list.name) })],
        [
            'setDescription',
            (listId: string) => ({
                listId,
                description: over(TEXT_LIMITS.list.description),
            }),
        ],
        [
            'initList',
            (listId: string) => ({
                listId,
                workspaceId: null,
                name: over(TEXT_LIMITS.list.name),
            }),
        ],
    ] as const)('%s over the list limit skip-and-acks', async (name, args) => {
        const { id: listId, stub } = listStub(`limitslist${name}`);
        const cg = `cg_limits_list_${name}`;
        const mutations: WireMutation[] =
            name === 'initList'
                ? [{ id: 1, name, args: args(listId) }]
                : [
                      { id: 1, name: 'initList', args: { listId, workspaceId: null } },
                      { id: 2, name, args: args(listId) },
                  ];
        const res = await pushAs(stub, listId, cg, mutations);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual(skipped(mutations.length));
    });
});
