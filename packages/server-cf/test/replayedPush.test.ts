import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { MutationV1, PushRequestV1 } from 'replicache';

import { newId } from '@djibb/protocol/id';
import { DjibbList } from '../src/list/durable_object';

// A browser resends a push whose response it never saw, often with newer
// changes on the end, and sometimes after a newer push has already landed.
// What djibb has already taken must stay taken: once, and in order.

const clientID = 'c_replay';

function setup(name: string) {
    const listId = `l/${name.padEnd(21, 'a').slice(0, 21)}`;
    const stub = env.DJIBB_LIST.get(
        env.DJIBB_LIST.idFromName(listId)
    ) as DurableObjectStub<DjibbList>;
    const itemId = newId('item');
    const at = new Date().toISOString();
    const mutation = (id: number, name: string, args: object): MutationV1 => ({
        clientID,
        id,
        name,
        timestamp: 0,
        args: { accountId: null, timestamp_client: at, ...args },
    });
    const init = mutation(1, 'initList', { listId, workspaceId: null });
    const create = mutation(2, 'createListItem', {
        item: {
            id: itemId, type: 'item', name: 'Hat', parent_element_ref: listId,
            references_entity_id: null, time_created: at, time_updated: at,
            time_deleted: null, value: { target_value: 1, value: 0, unit: 'bool' },
            version: 0,
        },
    });
    const rename = (id: number, to: string) =>
        mutation(id, 'setItemFields', { id: itemId, fields: { name: to } });
    const push = async (...mutations: MutationV1[]) => {
        const pushRequest: PushRequestV1 = {
            profileID: 'p_test', clientGroupID: 'cg_replay', pushVersion: 1,
            schemaVersion: '1', mutations,
        };
        const result = await stub.handlePush({
            authorizedAccounts: [], authorizedRole: 'ownerless', listId, pushRequest,
        });
        expect(result.error).toBeNull();
    };
    const state = () =>
        runInDurableObject(stub, (_, ctx) => ({
            name: ctx.storage.sql
                .exec('SELECT name FROM list_elements WHERE id = ?;', itemId)
                .one()['name'],
            last: ctx.storage.sql
                .exec('SELECT last_mutation_id AS n FROM replicache_clients WHERE id = ?;', clientID)
                .one()['n'],
            version: ctx.storage.sql
                .exec('SELECT version FROM list_elements WHERE id = ?;', listId)
                .one()['version'],
        }));
    return { init, create, rename, push, state };
}

describe('a push sent again', () => {
    it('after a newer one landed: the next change still goes through', async () => {
        const { init, create, rename, push, state } = setup('replay_alone');
        await push(init, create);
        await push(rename(3, 'Red hat'));
        await push(rename(4, 'Blue hat'));
        await push(rename(3, 'Red hat'));
        expect(await state()).toMatchObject({ name: 'Blue hat', last: 4 });
        await push(rename(5, 'Green hat'));
        expect(await state()).toMatchObject({ name: 'Green hat', last: 5 });
    });

    it('with changes djibb already has: none of them runs twice', async () => {
        const { init, create, rename, push, state } = setup('replay_batch');
        await push(init, create);
        await push(rename(3, 'Red hat'), rename(4, 'Blue hat'));
        const before = await state();
        await push(rename(3, 'Red hat'), rename(4, 'Blue hat'));
        expect(await state()).toEqual(before);
        await push(rename(3, 'Red hat'), rename(4, 'Blue hat'), rename(5, 'Green hat'));
        expect(await state()).toMatchObject({ name: 'Green hat', last: 5 });
    });
});
