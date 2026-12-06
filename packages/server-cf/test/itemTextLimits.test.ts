import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import type { PushRequestV1 } from 'replicache';

import { DjibbList } from '../src/list/durable_object';
import { IdTypes, newId } from '@djibb/protocol/id';
import { ITEM_TEXT_LIMITS } from '@djibb/protocol/list';

// Item `name`/`description` had no length limit, so an anonymous submitter
// (append-only Contributed List, a Hush claim) could store megabytes of
// text per item. The limits live on the *write* path (mutator args), not on
// `ListItemSchema` itself: the read path parses stored rows with that
// schema, so capping it would turn any pre-existing long row into a pull
// that throws forever. An over-limit write must skip-and-ack (ADR 0020) —
// refused, acked, nothing written — never wedge the push.

function getStub(name: string) {
    const prefixed = `${IdTypes.list}/${name.padEnd(21, 'a').slice(0, 21)}`;
    return {
        id: prefixed,
        stub: env.DJIBB_LIST.get(
            env.DJIBB_LIST.idFromName(prefixed)
        ) as DurableObjectStub<DjibbList>,
    };
}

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

function push(
    clientGroupID: string,
    mutations: Array<{ id: number; name: string; args: Record<string, unknown> }>
): PushRequestV1 {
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
    mutations: Array<{ id: number; name: string; args: Record<string, unknown> }>
) {
    return stub.handlePush({
        authorizedAccounts: [],
        authorizedRole: 'ownerless',
        listId,
        pushRequest: push(cg, mutations),
    });
}

async function storedItem(
    stub: DurableObjectStub<DjibbList>,
    itemId: string
): Promise<{ name: string; description: string } | null> {
    return runInDurableObject(stub, async (_i, state) => {
        const rows = state.storage.sql
            .exec(
                `SELECT name, description FROM list_elements WHERE id = ?;`,
                itemId
            )
            .toArray();
        return (rows[0] as { name: string; description: string }) ?? null;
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

const LONG_NAME = 'n'.repeat(ITEM_TEXT_LIMITS.name + 1);
const LONG_DESCRIPTION = 'd'.repeat(ITEM_TEXT_LIMITS.description + 1);

describe('item text limits', () => {
    it('exports one constant with the limits', () => {
        expect(ITEM_TEXT_LIMITS).toEqual({ name: 1_000, description: 20_000 });
    });

    it('accepts an item exactly at both limits', async () => {
        const { id: listId, stub } = getStub('limitsatmax');
        const cg = 'cg_limits_atmax';
        await pushAs(stub, listId, cg, [
            { id: 1, name: 'initList', args: { listId, workspaceId: null } },
        ]);

        const item = wireItem(
            listId,
            'n'.repeat(ITEM_TEXT_LIMITS.name),
            'd'.repeat(ITEM_TEXT_LIMITS.description)
        );
        const res = await pushAs(stub, listId, cg, [
            { id: 2, name: 'createListItem', args: { item } },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals ?? []).toEqual([]);
        expect((await storedItem(stub, item.id))?.name).toHaveLength(
            ITEM_TEXT_LIMITS.name
        );
    });

    it.each(['name', 'description'])(
        'createListItem with an over-limit %s skip-and-acks and writes nothing',
        async field => {
            const { id: listId, stub } = getStub(`limitscreate${field}`);
            const cg = `cg_limits_create_${field}`;
            await pushAs(stub, listId, cg, [
                { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            ]);

            const text =
                field === 'name'
                    ? { name: LONG_NAME, description: undefined }
                    : { name: 'ok', description: LONG_DESCRIPTION };
            const tooLong = wireItem(listId, text.name, text.description);
            const after = wireItem(listId, 'next');
            const res = await pushAs(stub, listId, cg, [
                { id: 2, name: 'createListItem', args: { item: tooLong } },
                { id: 3, name: 'createListItem', args: { item: after } },
            ]);

            // Not wedged: the push succeeds, the refused mutation is acked,
            // and the next mutation in the same push still applies.
            expect(res.error).toBeNull();
            expect(res.data?.refusals).toEqual([
                expect.objectContaining({ mutationId: 2, status: 'skipped' }),
            ]);
            expect(await lastMutationId(stub, `${cg}_c`)).toBe(3);
            expect(await storedItem(stub, tooLong.id)).toBeNull();
            expect((await storedItem(stub, after.id))?.name).toBe('next');
        }
    );

    it('setItemFields with an over-limit description skip-and-acks', async () => {
        const { id: listId, stub } = getStub('limitssetfields');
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
                args: { id: item.id, fields: { description: LONG_DESCRIPTION } },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual([
            expect.objectContaining({ mutationId: 3, status: 'skipped' }),
        ]);
        expect(await lastMutationId(stub, `${cg}_c`)).toBe(3);
        expect((await storedItem(stub, item.id))?.description).toBe('short');
    });

    it('setItemsAtomic with an over-limit name skip-and-acks', async () => {
        const { id: listId, stub } = getStub('limitssetatomic');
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
                args: { items: [{ id: item.id, fields: { name: LONG_NAME } }] },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals).toEqual([
            expect.objectContaining({ mutationId: 3, status: 'skipped' }),
        ]);
        expect((await storedItem(stub, item.id))?.name).toBe('Plain');
    });

    it('a CAS `expected` may still carry a pre-existing over-limit value', async () => {
        // Undo of an edit to an item stored before the limit sends the old
        // (long) value as `expected`. Bounding `expected` would refuse that
        // undo, so only the value being written is capped.
        const { id: listId, stub } = getStub('limitsexpected');
        const cg = 'cg_limits_expected';
        const item = wireItem(listId, 'Plain', 'short');
        await pushAs(stub, listId, cg, [
            { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            { id: 2, name: 'createListItem', args: { item } },
        ]);
        await runInDurableObject(stub, async (_i, state) => {
            state.storage.sql.exec(
                `UPDATE list_elements SET description = ? WHERE id = ?;`,
                LONG_DESCRIPTION,
                item.id
            );
        });

        const res = await pushAs(stub, listId, cg, [
            {
                id: 3,
                name: 'setItemFields',
                args: {
                    id: item.id,
                    fields: { description: 'trimmed' },
                    expected: { description: LONG_DESCRIPTION },
                },
            },
        ]);
        expect(res.error).toBeNull();
        expect(res.data?.refusals ?? []).toEqual([]);
        expect((await storedItem(stub, item.id))?.description).toBe('trimmed');
    });

    it('initList content with an over-limit item skip-and-acks the whole init', async () => {
        const { id: listId, stub } = getStub('limitsinit');
        const item = wireItem(listId, 'ok', LONG_DESCRIPTION);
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
        expect(res.data?.refusals).toEqual([
            expect.objectContaining({ mutationId: 1, status: 'skipped' }),
        ]);
        expect(await storedItem(stub, item.id)).toBeNull();
    });
});
