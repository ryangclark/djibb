import { z } from 'zod';

import { AppendLimitError, BadMutationError } from '@djibb/protocol/errors';
import { AuthorizationRoleEnum } from '@djibb/protocol/auth/rules';
import type { AuthorizationRole } from '@djibb/protocol/auth/rules';
import {
    ItemDescriptionSchema,
    ItemNameSchema,
    ListElementUnion,
    ListItemSchema,
} from '@djibb/protocol/list';
import { IdTypes } from '@djibb/protocol/id';
import { ListSchema, TemplateSchema } from '@djibb/protocol/list';
import {
    APPEND_ROLES,
    NARROW_WRITE_ROLES,
    SUBMITTER_APPEND_CEILING,
    toStoredValue,
} from './_shared';
import type { ClientMutator, Inverse, ServerMutator } from './_shared';

export const argsSchema = z.object({
    // Text is length-capped on write (`TEXT_LIMITS`).
    item: ListItemSchema.extend({
        name: ItemNameSchema,
        description: ItemDescriptionSchema.optional(),
    }),
});

export type Args = z.infer<typeof argsSchema>;

export const name = 'createListItem' as const;
// Append is the one mutation widened to `submitter` (ADR 0021) and, with
// `setItemQuantity` (`CHECK_ROLES`), one of the two widened to `checker`
// (GH #98): an append-only list (`default_role: 'submitter'`) admits new
// items, and a checker can add its own rows. Every remaining list-content
// mutator gates on `EDIT_ROLES` or tighter.
export const requiredRole = APPEND_ROLES;

export const server: ServerMutator<Args> = (
    { item },
    { store, role, nextVersion, roleFromDefaultFloor }
) => {
    // An id that already exists is a quiet no-op (GH #98 follow-up). The
    // row insert is `INSERT OR IGNORE`, but the child-ref append is not
    // keyed on the row: a create naming a different `parent_element_ref`
    // would list the existing item under a second parent (a reparent, or a
    // duplicate in the tree). A same-id repeat must stay quiet, with no
    // refusal, because idempotent callers (Hush's derived-id writes, a
    // retried push) re-send creates and expect "already there" to be fine.
    // Archived rows count as existing: re-creating one must not revive or
    // move it.
    if (store.getElementTypeAndSlot(item.id)) return;

    // Structural append-volume cap (ADR 0021 / GH #66). The anonymous
    // append vector is a narrowed writer (`submitter`, `checker`) holding
    // the entity's DEFAULT-ROLE FLOOR: a token-less stranger on a
    // `default_role: 'submitter'` or `'checker'` entity. Bound its total
    // live-item volume here — where the write actually lands — so the cap
    // holds regardless of how Replicache packs mutations into a `/push` (the
    // per-request rate limit from #14/#40 can't see per-item volume).
    // EDIT_ROLES (owner/editor/…) and NAMED narrowed writers (an explicit
    // grant or workspace role, e.g. a Hush giver) skip this: the owner
    // chose them. Permanent for this push: throw an `AppendLimitError`,
    // which the DO maps to a `precondition` outcome + skip-and-ack (see
    // `handleMutation`), so the optimistic add rolls back with a reason and
    // Replicache's pusher never wedges.
    if (
        isFloorAppender(role, roleFromDefaultFloor) &&
        store.atOrOverLiveItemLimit(SUBMITTER_APPEND_CEILING)
    ) {
        throw new AppendLimitError(
            `append limit reached: this list is capped at ${SUBMITTER_APPEND_CEILING} items for open submissions`
        );
    }
    store.insertListItem({ ...item, version: nextVersion });
    store.appendChildElementRef(item.parent_element_ref, item.id);
};

/**
 * A narrowed writer appending from the entity's public floor. `submitter`
 * is never grantable (it is a `DefaultRoleEnum` value only, not an
 * `AccountRoleEnum` one), so it is always a floor, whatever the caller
 * reports; `checker` is a floor only when the request resolved to it via
 * `default_role`.
 */
function isFloorAppender(
    role: AuthorizationRole,
    roleFromDefaultFloor: boolean
): boolean {
    if (!NARROW_WRITE_ROLES.includes(role)) return false;
    return roleFromDefaultFloor || role === AuthorizationRoleEnum.enum.submitter;
}

export const client: ClientMutator<Args> = async (tx, { item }) => {
    // Mirror the server: an id that already exists (archived or not) is a
    // quiet no-op. Touch neither the item nor any parent, so the optimistic
    // state can't show a reparent the server will never apply.
    if (await tx.get(item.id)) return;

    if (!item.parent_element_ref) {
        throw new BadMutationError('invalid `parent_element_ref`');
    }

    const rawParent = await tx.get(item.parent_element_ref);
    if (!rawParent) {
        throw new BadMutationError('parent element not found');
    }

    const parentParse = ListElementUnion.safeParse(rawParent);
    if (!parentParse.success) {
        console.error(
            '`createListItem()` parse error of raw element:',
            z.prettifyError(parentParse.error)
        );
        throw new BadMutationError('invalid element');
    }
    const parentElement = parentParse.data;

    if (
        parentElement.type !== 'list' &&
        parentElement.type !== 'template' &&
        parentElement.type !== 'group'
    ) {
        throw new BadMutationError('unexpected `parentElement.type`');
    }
    parentElement.child_element_refs.push(item.id);

    await Promise.all([
        tx.set(parentElement.id, toStoredValue(parentElement)),
        tx.set(item.id, toStoredValue(item)),
    ]);
    // Only after those land: the parent is usually the entity itself, and
    // this reads it back. Run alongside them, it read the old copy and wrote
    // that over the new child ref, so the item stayed hidden until the
    // server's pull.
    await incrementListVersion(tx);
};

async function incrementListVersion(tx: Parameters<ClientMutator<Args>>[0]) {
    // Either a list or a template owns this item; check both prefixes so
    // the optimistic client write works on either entity type.
    const entityElement =
        (await scanFirst(tx, `${IdTypes['list']}/`, ListSchema)) ??
        (await scanFirst(tx, `${IdTypes['template']}/`, TemplateSchema));
    if (!entityElement) throw new BadMutationError('entity element not found');
    entityElement.version += 1;
    return tx.set(entityElement.id, toStoredValue(entityElement));
}

/**
 * Constructive inverse: archive the just-created item. The id is
 * already in `args.item`, so no `capturePreState` is needed.
 */
export const inverse: Inverse<Args> = ({ item }) => ({
    name: 'archiveListItem',
    args: { id: item.id },
});

async function scanFirst<T>(
    tx: Parameters<ClientMutator<Args>>[0],
    prefix: string,
    schema: { safeParse: (x: unknown) => { success: boolean; data?: T } },
): Promise<T | undefined> {
    const scanResult = tx.scan({ prefix, limit: 1 });
    for await (const result of scanResult) {
        const parsed = schema.safeParse(result);
        if (parsed.success) return parsed.data;
    }
    return undefined;
}
