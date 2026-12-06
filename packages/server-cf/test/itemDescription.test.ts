import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import type { PushRequestV1 } from 'replicache';

import { DjibbList, asLocalList } from '../src/list/durable_object';
import { IdTypes, newId } from '@djibb/protocol/id';

// GH #96: `insertListItem` left the `description` column out of its INSERT,
// so an item's description was silently dropped on every path that seeds
// items through it — `createListItem`, `initList` content, and
// `mintFromBlank`. A Hush claim's description (note + `Exchange:`/`By:`
// lines) has to land via `createListItem` itself, since givers can't follow
// up with `setItemFields`.

function getStub(prefix: string, name: string) {
    const prefixed = `${prefix}/${name.padEnd(21, 'a').slice(0, 21)}`;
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

async function storedDescription(
    stub: DurableObjectStub<DjibbList>,
    itemId: string
): Promise<unknown> {
    return runInDurableObject(stub, async (_i, state) =>
        state.storage.sql
            .exec(`SELECT description FROM list_elements WHERE id = ?;`, itemId)
            .one().description
    );
}

async function pulledItem(
    stub: DurableObjectStub<DjibbList>,
    listId: string,
    itemId: string
): Promise<unknown> {
    const result = await asLocalList(stub).handlePull({
        authorizedRole: 'ownerless',
        listId,
        pullRequest: {
            pullVersion: 1,
            profileID: 'p_test',
            clientGroupID: 'cg_desc_pull',
            cookie: null,
            schemaVersion: '1',
        },
    });
    expect(result.error).toBeNull();
    const entry = result.data!.patch.find(
        p => p.op === 'put' && p.key === itemId
    );
    return entry?.op === 'put' ? entry.value : undefined;
}

const CLAIM_DESCRIPTION =
    'The blue one, size M.\nExchange: Family 2026\nBy: Alex';

describe('item description survives insert (GH #96)', () => {
    it('createListItem writes the description and a pull returns it', async () => {
        const { id: listId, stub } = getStub(IdTypes.list, 'desccreate');
        const cg = 'cg_desc_create';

        const init = await stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId,
            pushRequest: push(cg, [
                { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            ]),
        });
        expect(init.error).toBeNull();

        const item = wireItem(listId, 'Sweater', CLAIM_DESCRIPTION);
        const create = await stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId,
            pushRequest: push(cg, [
                { id: 2, name: 'createListItem', args: { item } },
            ]),
        });
        expect(create.error).toBeNull();

        expect(await storedDescription(stub, item.id)).toBe(CLAIM_DESCRIPTION);
        expect(await pulledItem(stub, listId, item.id)).toMatchObject({
            id: item.id,
            description: CLAIM_DESCRIPTION,
        });
    });

    it('createListItem without a description stores the column default', async () => {
        const { id: listId, stub } = getStub(IdTypes.list, 'descnone');
        const cg = 'cg_desc_none';

        await stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId,
            pushRequest: push(cg, [
                { id: 1, name: 'initList', args: { listId, workspaceId: null } },
            ]),
        });

        const item = wireItem(listId, 'Plain');
        const create = await stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId,
            pushRequest: push(cg, [
                { id: 2, name: 'createListItem', args: { item } },
            ]),
        });
        expect(create.error).toBeNull();
        expect(await storedDescription(stub, item.id)).toBe('');
    });

    it('initList content seeds item descriptions', async () => {
        const { id: listId, stub } = getStub(IdTypes.list, 'descinit');
        const item = wireItem(listId, 'Seeded', 'seeded description');

        const init = await stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId,
            pushRequest: push('cg_desc_init', [
                {
                    id: 1,
                    name: 'initList',
                    args: {
                        listId,
                        workspaceId: null,
                        name: 'Seeded list',
                        childElementRefs: [item.id],
                        groups: [],
                        items: [item],
                    },
                },
            ]),
        });
        expect(init.error).toBeNull();

        expect(await storedDescription(stub, item.id)).toBe('seeded description');
        expect(await pulledItem(stub, listId, item.id)).toMatchObject({
            description: 'seeded description',
        });
    });

    it('mintFromBlank copies item descriptions from a described Blank', async () => {
        // Blank: a Template seeded via initList content with a described item.
        const { id: blankId, stub: blankStub } = getStub(
            IdTypes.template,
            'descblank'
        );
        const blankItem = wireItem(blankId, 'Pack socks', 'wool, not cotton');
        const seed = await blankStub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId: blankId,
            pushRequest: push('cg_desc_blank', [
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
            ]),
        });
        expect(seed.error).toBeNull();

        // Mint: a faithful inline copy (fresh ids), description included.
        const { id: listId, stub } = getStub(IdTypes.list, 'descmint');
        const mintedItem = wireItem(listId, 'Pack socks', 'wool, not cotton');
        const mint = await stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'ownerless',
            listId,
            pushRequest: push('cg_desc_mint', [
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
            ]),
        });
        expect(mint.error).toBeNull();
        // Fork verification must accept it (Blank signature carries the
        // description too) — no skip-and-ack refusal.
        expect(mint.data?.refusals ?? []).toEqual([]);

        expect(await storedDescription(stub, mintedItem.id)).toBe(
            'wool, not cotton'
        );
        expect(await pulledItem(stub, listId, mintedItem.id)).toMatchObject({
            description: 'wool, not cotton',
        });
    });
});
