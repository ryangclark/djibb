import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import type { PushRequestV1 } from 'replicache';

import { DjibbList } from '../src/list/durable_object';
import { IdTypes, newId } from '@djibb/protocol/id';
import type { AuthorizationRole } from '@djibb/protocol/auth/rules';
import { Mutations } from '@djibb/protocol/list/mutators';

// GH #98 / ADR 0021 (amended) / Hush ADR 0003: the narrowed `checker`.
// A checker reads (view floor), appends (`createListItem`) and changes
// counts (`setItemQuantity`). Nothing else: no text edits, no archive or
// restore of items or the entity, no reorder, no auth-rules changes.

/**
 * Every mutator a checker may call. `leaveMember` and `acceptInvitation`
 * are open to every role (you can always leave, and always accept an
 * invitation addressed to you); the other two are the narrowed write.
 */
const CHECKER_ALLOWED = new Set([
    'acceptInvitation',
    'createListItem',
    'leaveMember',
    'setItemQuantity',
]);

function allows(name: string, role: AuthorizationRole): boolean {
    const entry = (Mutations as Record<string, { requiredRole: readonly string[] }>)[
        name
    ]!;
    return entry.requiredRole.includes(role);
}

describe('checker role table (GH #98)', () => {
    it('gates checker onto exactly createListItem + setItemQuantity (+ the every-role mutators)', () => {
        const allowed = Object.keys(Mutations)
            .filter(name => allows(name, 'checker'))
            .sort();
        expect(allowed).toEqual([...CHECKER_ALLOWED].sort());
    });

    it('leaves editor/owner/admin/ownerless able to create and set quantity', () => {
        for (const role of ['admin', 'editor', 'owner', 'ownerless'] as const) {
            expect(allows('createListItem', role)).toBe(true);
            expect(allows('setItemQuantity', role)).toBe(true);
            expect(allows('setItemFields', role)).toBe(true);
            expect(allows('archiveList', role)).toBe(true);
        }
    });

    it('does not widen submitter beyond append', () => {
        expect(allows('createListItem', 'submitter')).toBe(true);
        expect(allows('setItemQuantity', 'submitter')).toBe(false);
    });
});

// ─── End-to-end through the DO's push path ───────────────────────────

function getListStub(name: string) {
    const prefixed = `${IdTypes.list}/${name.padEnd(21, 'a').slice(0, 21)}`;
    const id = env.DJIBB_LIST.idFromName(prefixed);
    return {
        listId: prefixed,
        stub: env.DJIBB_LIST.get(id) as DurableObjectStub<DjibbList>,
    };
}

// Replicache mutation ids are sequential per client; anything else is
// ignored as a replay or future mutation.
const mutationSeq = new Map<string, number>();

function push(
    clientGroupID: string,
    name: string,
    args: Record<string, unknown>
): PushRequestV1 {
    const id = (mutationSeq.get(clientGroupID) ?? 0) + 1;
    mutationSeq.set(clientGroupID, id);
    return {
        profileID: 'p_test',
        clientGroupID,
        pushVersion: 1,
        schemaVersion: '1',
        mutations: [
            {
                clientID: `${clientGroupID}_c`,
                id,
                name,
                timestamp: Date.now(),
                args: {
                    accountId: null,
                    timestamp_client: new Date().toISOString(),
                    ...args,
                },
            },
        ],
    };
}

function wireItem(listId: string, name: string, description = '') {
    const now = new Date().toISOString();
    return {
        description,
        id: newId('item'),
        name,
        parent_element_ref: listId,
        references_entity_id: null,
        time_created: now,
        time_deleted: null,
        time_updated: now,
        type: 'item',
        value: { target_value: 1, value: 1, unit: 'count' },
        version: 0,
    };
}

/**
 * A Claims-shaped entity: initialised by an edit-capable role, holding
 * one item written by "another giver" (an editor here), so a checker
 * test can target a row it did not write.
 */
type CheckerKind = 'anonymous' | 'named';

async function setup(baseName: string, kind: CheckerKind) {
    const name = `${baseName}_${kind[0]}`;
    const { listId, stub } = getListStub(name);
    const cg = `cg_${name}`;
    const init = await stub.handlePush({
        authorizedAccounts: [],
        authorizedRole: 'ownerless',
        listId,
        pushRequest: push(cg, 'initList', { listId, workspaceId: null }),
    });
    expect(init.error).toBeNull();

    const othersItem = wireItem(listId, "another giver's claim");
    const created = await stub.handlePush({
        authorizedAccounts: [],
        authorizedRole: 'editor',
        listId,
        pushRequest: push(cg, 'createListItem', { item: othersItem }),
    });
    expect(created.error).toBeNull();

    // A fresh client group per call keeps each operation independent of
    // the others' acks.
    let checkerCalls = 0;
    // Anonymous on a `checker`-default floor, with no credential presented.
    const anonChecker = (mutation: string, args: Record<string, unknown>) =>
        stub.handlePush({
            authorizedAccounts: [],
            authorizedRole: 'checker',
            listId,
            pushRequest: push(`${cg}_checker_${++checkerCalls}`, mutation, args),
            credentialPresented: false,
        });
    // A NAMED checker: signed in, explicit `checker` grant (the Hush giver).
    const giver = { id: `${IdTypes.account}/giver_${name}`.slice(0, 23) } as any;
    const namedChecker = (mutation: string, args: Record<string, unknown>) =>
        stub.handlePush({
            authorizedAccounts: [giver],
            authorizedRole: 'checker',
            roleFromDefaultFloor: false,
            listId,
            pushRequest: push(`${cg}_giver_${++checkerCalls}`, mutation, args),
        });

    const row = (id: string) =>
        runInDurableObject(stub, async (_i, state) =>
            state.storage.sql
                .exec(
                    `SELECT name, description, value, time_deleted FROM list_elements WHERE id = ?;`,
                    id
                )
                .toArray()[0] as
                | {
                      name: string;
                      description: string | null;
                      value: string;
                      time_deleted: number | null;
                  }
                | undefined
        );

    const entityRow = () =>
        runInDurableObject(stub, async (_i, state) =>
            state.storage.sql
                .exec(
                    `SELECT name, description, time_deleted, authorization_rules, child_element_refs FROM list_elements WHERE id = ?;`,
                    listId
                )
                .toArray()[0] as {
                name: string;
                description: string | null;
                time_deleted: number | null;
                authorization_rules: string;
                child_element_refs: string | null;
            }
        );

    const asChecker = kind === 'named' ? namedChecker : anonChecker;
    return { listId, stub, othersItem, asChecker, row, entityRow };
}

/**
 * Whether anonymous on a `checker`-default floor with no credential, or a
 * named checker, a refusal is a permanent `auth` skip-and-ack, never a
 * thrown (retried-forever) error (ADR 0020 and its amendment).
 */
function expectRefused(result: {
    error: unknown;
    data?: { refusals?: { status: string }[] } | null;
}) {
    expect(result.error).toBeNull();
    expect(result.data?.refusals).toEqual([
        expect.objectContaining({ status: 'auth' }),
    ]);
}

// Every operation runs twice: as an anonymous visitor on a `checker`
// floor (no credential presented), and as a NAMED checker, a signed-in
// account with an explicit `checker` grant (the Hush giver). Both refusal
// paths are permanent `auth` skip-and-acks.
for (const kind of ['anonymous', 'named'] as const) {
    describe(`checker (${kind}): allowed operations (GH #98)`, () => {
        it('creates its own claim item', async () => {
            const { listId, asChecker, row } = await setup('chk_create', kind);
            const claim = wireItem(listId, 'item/the-wishlist-item', 'Sign: never');

            const result = await asChecker('createListItem', { item: claim });

            expect(result.error).toBeNull();
            const stored = await row(claim.id);
            expect(stored?.name).toBe('item/the-wishlist-item');
            expect(stored?.time_deleted).toBeNull();
            // The description persisting is GH #96 (createListItem drops it on
            // insert), not a role concern; not asserted here.
        });

        it('sets the quantity of its own claim item', async () => {
            const { listId, asChecker, row } = await setup('chk_qty_own', kind);
            const claim = wireItem(listId, 'mine');
            expect((await asChecker('createListItem', { item: claim })).error).toBeNull();

            const result = await asChecker('setItemQuantity', {
                itemId: claim.id,
                quantity: { target_value: 1, value: 0, unit: 'count' },
            });

            expect(result.error).toBeNull();
            expect(JSON.parse((await row(claim.id))!.value).value).toBe(0);
        });

        it("can set the quantity of another giver's item: items carry no author, so core cannot tell (Hush ADR 0003; the service repairs it)", async () => {
            const { othersItem, asChecker, row } = await setup('chk_qty_other', kind);

            const result = await asChecker('setItemQuantity', {
                itemId: othersItem.id,
                quantity: { target_value: 1, value: 3, unit: 'count' },
            });

            expect(result.error).toBeNull();
            expect(JSON.parse((await row(othersItem.id))!.value).value).toBe(3);
        });
    });

    describe(`checker (${kind}): refused operations (GH #98)`, () => {
        it('cannot rename the entity', async () => {
            const { listId, asChecker, entityRow } = await setup('chk_rename', kind);
            const before = (await entityRow()).name;

            expectRefused(await asChecker('renameList', { listId, name: 'Hijacked' }));

            expect((await entityRow()).name).toBe(before);
        });

        it('cannot change the entity description', async () => {
            const { listId, asChecker, entityRow } = await setup('chk_desc', kind);
            const before = (await entityRow()).description;

            expectRefused(
                await asChecker('setDescription', { listId, description: 'Hijacked' })
            );

            expect((await entityRow()).description).toBe(before);
        });

        it("cannot edit another giver's item text", async () => {
            const { othersItem, asChecker, row } = await setup('chk_edit_other', kind);

            expectRefused(
                await asChecker('setItemFields', {
                    id: othersItem.id,
                    fields: { name: 'rewritten', description: 'Signed: someone' },
                })
            );

            expect((await row(othersItem.id))?.name).toBe(othersItem.name);
        });

        it('cannot edit the text of its own item either (no text edits at all)', async () => {
            const { listId, asChecker, row } = await setup('chk_edit_own', kind);
            const claim = wireItem(listId, 'mine');
            expect((await asChecker('createListItem', { item: claim })).error).toBeNull();

            expectRefused(
                await asChecker('setItemFields', {
                    id: claim.id,
                    fields: { name: 'renamed' },
                })
            );

            expect((await row(claim.id))?.name).toBe('mine');
        });

        it('cannot bulk-edit items (setItemsAtomic)', async () => {
            const { othersItem, asChecker, row } = await setup('chk_bulk', kind);

            expectRefused(
                await asChecker('setItemsAtomic', {
                    items: [
                        {
                            id: othersItem.id,
                            fields: { value: { target_value: 1, value: 0, unit: 'count' } },
                        },
                    ],
                })
            );

            expect(JSON.parse((await row(othersItem.id))!.value).value).toBe(1);
        });

        it('cannot archive an item', async () => {
            const { othersItem, asChecker, row } = await setup('chk_arch_item', kind);

            expectRefused(await asChecker('archiveListItem', { id: othersItem.id }));
            expectRefused(await asChecker('archiveListItems', { ids: [othersItem.id] }));

            expect((await row(othersItem.id))?.time_deleted).toBeNull();
        });

        it('cannot unarchive an item', async () => {
            const { listId, stub, othersItem, asChecker, row } = await setup('chk_unarch_item', kind);
            const archived = await stub.handlePush({
                authorizedAccounts: [],
                authorizedRole: 'editor',
                listId,
                pushRequest: push(`cg_chk_unarch_item_${kind}`, 'archiveListItem', {
                    id: othersItem.id,
                }),
            });
            expect(archived.error).toBeNull();

            expectRefused(await asChecker('unarchiveListItem', { id: othersItem.id }));

            expect((await row(othersItem.id))?.time_deleted).not.toBeNull();
        });

        it('cannot reorder items', async () => {
            const { listId, stub, othersItem, asChecker, entityRow } =
                await setup('chk_reorder', kind);
            const second = wireItem(listId, 'second');
            expect(
                (
                    await stub.handlePush({
                        authorizedAccounts: [],
                        authorizedRole: 'editor',
                        listId,
                        pushRequest: push(`cg_chk_reorder_${kind}`, 'createListItem', {
                            item: second,
                        }),
                    })
                ).error
            ).toBeNull();
            const refs = async () =>
                JSON.parse((await entityRow()).child_element_refs ?? '[]');
            expect(await refs()).toEqual([othersItem.id, second.id]);

            expectRefused(
                await asChecker('reorderListItem', { id: second.id, toIndex: 0 })
            );

            expect(await refs()).toEqual([othersItem.id, second.id]);
        });

        it('cannot archive the entity', async () => {
            const { listId, asChecker, entityRow } = await setup('chk_arch_list', kind);

            expectRefused(await asChecker('archiveList', { listId }));

            expect((await entityRow()).time_deleted).toBeNull();
        });

        it('cannot unarchive the entity', async () => {
            const { listId, stub, asChecker, entityRow } = await setup('chk_unarch_list', kind);
            const archived = await stub.handlePush({
                authorizedAccounts: [],
                authorizedRole: 'editor',
                listId,
                pushRequest: push(`cg_chk_unarch_list_${kind}`, 'archiveList', { listId }),
            });
            expect(archived.error).toBeNull();
            expect((await entityRow()).time_deleted).not.toBeNull();

            expectRefused(await asChecker('unarchiveList', { listId }));

            expect((await entityRow()).time_deleted).not.toBeNull();
        });

        it('cannot change the auth rules', async () => {
            const { listId, asChecker, entityRow } = await setup('chk_rules', kind);
            const before = (await entityRow()).authorization_rules;

            expectRefused(
                await asChecker('setListAuthRules', {
                    listId,
                    authorization_rules: {
                        authorized_accounts: {},
                        default_role: 'editor',
                        set_by: 'user',
                    },
                })
            );

            expect((await entityRow()).authorization_rules).toBe(before);
        });
    });
}
