import { z } from 'zod';

import type { AuthorizationRules } from '@djibb/protocol/auth/rules';
import { DefaultRoleEnum } from '@djibb/protocol/auth/rules';
import { UnauthorizedError, ValidationError } from '@djibb/protocol/errors';
import { findGroupTreeViolation } from '@djibb/protocol/list/groupDepth';
import { IdTypes } from '@djibb/protocol/id';
import {
    ListGroupSchema,
    ItemDescriptionSchema,
    ItemNameSchema,
    ListItemSchema,
    cappedText,
    ListSchema,
    SlotEnum,
    TemplateSchema,
} from '@djibb/protocol/list';
import type { List, Template } from '@djibb/protocol/list';
import { DEFAULT_LIST_TITLE } from '.';
import {
    EDIT_ROLES,
    MutationEnvelopeArgsSchema,
    toStoredValue,
} from './_shared';
import type { ClientMutator, Inverse, ServerMutator } from './_shared';

/**
 * Create a top-level entity — a List or a Template; the same mutator
 * serves both because a Template *is* a List (same DO, same machinery),
 * with the concrete type derived from the id prefix (`l/` vs `t/`).
 *
 * **Empty by default, content-capable on request.** With only `listId`
 * + `workspaceId` it writes an empty shell (the original behavior — every
 * existing caller keeps working untouched). When the optional content
 * fields are present (`name`, `description`, `childElementRefs`, `groups`,
 * `items`) it writes the full element tree in the same mutation, like a
 * one-shot import. This is what lets `djibb promote` mint a content-ful
 * Blank Template in a single push (Phase 2 / CONTEXT.md §Seed Pool).
 *
 * **Slot + default-role overrides.** `slot` tags a well-known singleton
 * (the global `seed_pool` List); `defaultRole` overrides the role an
 * unlisted reader gets — a `viewer` Blank is publicly readable but not
 * editable. Both are optional and default to today's behavior.
 *
 * **Operator-gated metadata.** `slot` and `defaultRole` are still
 * client-settable on the wire, but they're a squat/spam surface — an
 * anonymous caller could otherwise claim the global `seed_pool` slot or
 * mint publicly-`viewer` entities at will. The server now rejects either
 * field unless the caller is the platform operator (`ctx.isOperator`);
 * `djibb promote` is the only legitimate sender. The wire shape is
 * unchanged, so ordinary callers (who send neither field) are unaffected.
 */

// Text is length-capped on write (`TEXT_LIMITS`).
const ChildGroupSchema = ListGroupSchema.extend({
    name: cappedText('group', 'name'),
    description: cappedText('group', 'description').optional(),
    version: z.number(),
});
const ChildItemSchema = ListItemSchema.extend({
    name: ItemNameSchema,
    description: ItemDescriptionSchema.optional(),
    version: z.number(),
});

export const argsSchema = z.object({
    listId: ListSchema.shape.id,
    workspaceId: ListSchema.shape.workspace_id,

    // --- optional content (Phase 2); absent => empty shell as before ---
    name: cappedText('list', 'name').optional(),
    description: cappedText('list', 'description').optional(),
    /** Top-level child order for the entity (group + loose-item ids). */
    childElementRefs: z.array(z.string()).optional(),
    /** Group rows to write in; each `parent_element_ref` is `listId`. */
    groups: z.array(ChildGroupSchema).optional(),
    /** Item rows to write in; `parent_element_ref` is a group id or `listId`. */
    items: z.array(ChildItemSchema).optional(),

    // --- optional entity metadata (Phase 2) ---
    /** Well-known slot, e.g. `'seed_pool'`. Defaults to null (ordinary). */
    slot: SlotEnum.nullable().optional(),
    /** Override the unlisted-reader role, e.g. `'viewer'` for a Blank. */
    defaultRole: DefaultRoleEnum.optional(),
});

/**
 * Wire shape: the args object as it arrives in a Replicache mutation,
 * including envelope metadata (`accountId`, `timestamp_client`). The
 * worker parses this during init reconciliation; the DO mutator only
 * sees body args via dispatch.
 */
export const wireArgsSchema = z.object({
    ...argsSchema.shape,
    ...MutationEnvelopeArgsSchema.shape,
});

export type Args = z.infer<typeof argsSchema>;
export type WireArgs = z.infer<typeof wireArgsSchema>;

export const name = 'initList' as const;
export const requiredRole = EDIT_ROLES;

/**
 * Build the entity's auth rules. An authed creator becomes `owner`; an
 * anonymous one creates an ownerless entity. `defaultRole`, when given,
 * overrides the role an unlisted reader resolves to (e.g. `viewer`).
 */
function rulesFor(
    accountId: string | null,
    defaultRole: Args['defaultRole']
): AuthorizationRules {
    return accountId
        ? {
              authorized_accounts: { [accountId]: { role: 'owner' } },
              default_role: defaultRole ?? 'restricted',
              set_by: 'user',
          }
        : {
              authorized_accounts: {},
              default_role: defaultRole ?? 'ownerless',
              set_by: 'defaults',
          };
}

/**
 * Server-side init: writes the full entity row to the DO sql. Per ADR
 * 0003 the DO is authoritative for every entity field. The worker still
 * resolves auth rules from D1 on the hot path, but D1 is now a derived
 * read index emitted by the DO post-commit, not the source of truth.
 */
export const server: ServerMutator<Args> = (
    args,
    { store, accountId, nextVersion, timestamp_client, isOperator }
) => {
    // Privileged metadata is operator-only. Reject (not silently coerce)
    // so a non-operator caller fails loudly instead of quietly minting an
    // under-privileged entity it believes is slotted/public. No ordinary
    // flow sends either field — only `djibb promote` does.
    if ((args.slot != null || args.defaultRole != null) && !isOperator) {
        throw new UnauthorizedError(
            'initList `slot`/`defaultRole` require operator privileges'
        );
    }

    const ts = timestamp_client ?? new Date();

    // Same mutator initializes both Lists and Templates; the entity
    // type comes from the ID prefix. The worker's routing already
    // rejects mismatched prefixes against the wrong endpoint.
    const isTemplate = args.listId.startsWith(`${IdTypes.template}/`);
    const entity: List | Template = {
        id: args.listId,
        authorization_rules: rulesFor(accountId, args.defaultRole),
        child_element_refs: args.childElementRefs ?? [],
        description: args.description,
        forked_from_id: null,
        meta: null,
        name: args.name || DEFAULT_LIST_TITLE,
        slot: args.slot ?? null,
        time_created: ts,
        time_deleted: null,
        time_updated: ts,
        type: isTemplate ? 'template' : 'list',
        workspace_id: args.workspaceId,
        version: 0,
    };

    // Reject a group tree that busts the nesting ceiling or forms a cycle
    // (ADR 0012 §G). The Markdown importer clamps, but a raw push doesn't —
    // this is the write-side half of the invariant.
    const violation = findGroupTreeViolation(args.childElementRefs ?? [], args.groups ?? []);
    if (violation) {
        console.error(
            `\`initList()\` group tree violation: ${violation.reason} at ${violation.groupId}`
        );
        throw new ValidationError();
    }

    // Entity first (createElement guards entity-row types), then any
    // content children at this mutation's version so a fresh pull
    // (`version > -1`) returns the whole tree.
    store.createElement(entity);
    for (const group of args.groups ?? []) {
        store.insertListGroup({ ...group, version: nextVersion });
    }
    for (const item of args.items ?? []) {
        store.insertListItem({ ...item, version: nextVersion });
    }
};

export const client: ClientMutator<Args> = async (
    tx,
    args,
    { accountId, timestamp_client }
) => {
    if (!(await tx.isEmpty())) return;

    const ts = timestamp_client ?? new Date();
    const authorizationRules = rulesFor(accountId, args.defaultRole);

    // Mirror the server mutator: derive entity type from the ID prefix
    // so a template-page init writes `type: 'template'` instead of the
    // wrong `type: 'list'`. Without this, scans by prefix `t/` produce
    // values that fail TemplateSchema parsing (type mismatch) and the
    // entity becomes invisible to downstream optimistic mutators.
    const isTemplate = args.listId.startsWith(`${IdTypes.template}/`);
    const entity: List | Template = {
        authorization_rules: authorizationRules,
        child_element_refs: args.childElementRefs ?? [],
        description: args.description,
        forked_from_id: null,
        meta: null,
        type: isTemplate ? 'template' : 'list',
        id: args.listId,
        name: args.name || DEFAULT_LIST_TITLE,
        slot: args.slot ?? null,
        time_created: ts,
        time_deleted: null,
        time_updated: ts,
        version: 1,
        workspace_id: args.workspaceId,
    };

    const violation = findGroupTreeViolation(args.childElementRefs ?? [], args.groups ?? []);
    if (violation) {
        console.error(
            `\`initList()\` group tree violation: ${violation.reason} at ${violation.groupId}`
        );
        throw new ValidationError();
    }

    const schema = isTemplate ? TemplateSchema : ListSchema;
    const parseResult = schema.safeParse(entity);
    if (!parseResult.success) {
        console.error(
            '`initList()` entity validation error:',
            z.prettifyError(parseResult.error)
        );
        throw new ValidationError();
    }

    await Promise.all([
        tx.set('m/auth_default_role', authorizationRules.default_role),
        tx.set(entity.id, toStoredValue(entity)),
        ...(args.groups ?? []).map(g => tx.set(g.id, toStoredValue(g))),
        ...(args.items ?? []).map(i => tx.set(i.id, toStoredValue(i))),
    ]);
};

/**
 * Constructive inverse: the inverse of "create the list" is
 * "archive the list." Friction-tier per ADR 0005 — list creation
 * crosses a structural threshold, so the runtime renders a confirm
 * toast on Cmd+Z (lookup table in `_shared.ts` already lists
 * `initList`). Plain `archiveList`, not unarchive — undoing a
 * creation must remove the entity, not just toggle a flag.
 */
export const inverse: Inverse<Args> = ({ listId }) => ({
    name: 'archiveList',
    args: { listId },
});
