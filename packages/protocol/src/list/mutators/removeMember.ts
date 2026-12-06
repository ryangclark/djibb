import { z } from 'zod';

import { NotFoundError } from '@djibb/protocol/errors';
import {
    AccountRoleEnum,
    type AuthorizationRules,
} from '@djibb/protocol/auth/rules';
import { ListSchema } from '@djibb/protocol/list';
import {
    countOwners,
    expectedRoleHolds,
    OWNER_ROLES,
    parseStoredAuthorizationRules,
    toStoredValue,
} from './_shared';
import type {
    CapturePreState,
    ClientMutator,
    Inverse,
    ServerMutator,
} from './_shared';

/**
 * ADR 0011 §Step 7: admin-initiated removal of a member from an
 * entity's `authorization_rules.authorized_accounts`. Symmetric to the
 * legacy `RemoveMember` HTTP endpoint, but routed through the DO so the
 * authoritative rules JSON and the `entity_memberships` projection stay
 * coherent in one commit.
 *
 * Preconditions (server-checked):
 *   - actor's role must be admin or owner (`requiredRole` gate).
 *   - a target that isn't in `authorized_accounts` is a no-op success.
 *   - cannot remove the last owner (the single-owner invariant allows
 *     zero owners, but losing the principal silently strips the entity
 *     of any "claim ownership" path; we require an explicit
 *     `transferOwnership` first).
 *   - admins cannot remove owners — the principal-vs-non-principal
 *     distinction lives at this gate, not at the DO sql layer.
 *   - optional `expectedRole` (compare-and-set): when present, the
 *     target's current role must equal it (`null` = "not a member").
 *     A mismatch returns `stale` and writes nothing. Absent means no
 *     check. Same contract as `changeMemberRole`'s `expectedRole`.
 *
 * Outcomes. Retry (re-read, recompute, re-send) ONLY on `stale`:
 *   - `stale`: `expectedRole` didn't match (including `expectedRole:
 *     <role>` on a non-member). The only retryable outcome.
 *   - `gone`: the entity is missing.
 *   - Removing a non-member (no `expectedRole`, or `null`) is a quiet
 *     idempotent success.
 *   - `auth` / `owner_protected`: a non-owner tried to remove the owner.
 *     Permanent.
 *   - `precondition` / `last_owner`: removing the only owner. Use
 *     `transferOwnership` first. Permanent.
 * The permanent refusals are skip-and-acked and reported as refusals
 * with the reason code.
 *
 * Constructive shape — no pre-state needed; the prior role is recovered
 * via `capturePreState` so the inverse can restore the exact grant.
 * Not in `FRICTION_TIER_MUTATORS` yet; revisit when the members UI
 * surfaces this action.
 */
export const argsSchema = z.object({
    listId: ListSchema.shape.id,
    targetAccountId: z.string().min(1),
    expectedRole: AccountRoleEnum.nullable().optional(),
});

export type Args = z.infer<typeof argsSchema>;

export const name = 'removeMember' as const;
export const requiredRole = OWNER_ROLES;

export const server: ServerMutator<Args> = (
    { listId, targetAccountId, expectedRole },
    { store, role, nextVersion }
) => {
    const row = store.getLiveEntityCasRow(listId);
    const current = row
        ? parseStoredAuthorizationRules(row.authorization_rules)
        : null;
    if (!current) return { status: 'gone' };

    const target = current.authorized_accounts[targetAccountId];
    if (!expectedRoleHolds(target?.role ?? null, expectedRole)) {
        return { status: 'stale' };
    }
    // Idempotent: removing a non-member succeeds quietly (double-clicks,
    // two admins at once, CLI re-runs). `expectedRole: null` agrees with
    // "not a member", so it lands here too; `expectedRole: <role>` on a
    // non-member was already `stale` above.
    if (!target) return;

    // Admins cannot remove owners; only an owner can demote the
    // principal (and only via `transferOwnership`, not removal).
    if (target.role === 'owner' && role !== 'owner') {
        return { status: 'auth', reason: 'owner_protected' };
    }

    // Cannot remove the last owner — would leave the entity ownerless
    // with no recovery path through this mutator. Use `transferOwnership`
    // to hand the principal off first.
    if (target.role === 'owner' && countOwners(current) <= 1) {
        return { status: 'precondition', reason: 'last_owner' };
    }

    const nextAccounts = { ...current.authorized_accounts };
    delete nextAccounts[targetAccountId];

    const updated: AuthorizationRules = {
        ...current,
        authorized_accounts: nextAccounts,
    };

    store.setEntityAuthorizationRules({
        entityId: listId,
        authorization_rules: updated,
        version: nextVersion,
    });
};

export const client: ClientMutator<Args> = async (
    tx,
    { listId, targetAccountId, expectedRole },
    { timestamp_client }
) => {
    const raw = await tx.get(listId);
    if (!raw) throw new NotFoundError(`entity "${listId}" not found`);
    const entity = raw as Record<string, unknown> & {
        version?: number;
        authorization_rules?: AuthorizationRules;
    };
    const current = entity.authorization_rules;
    if (!current) return;
    const targetRole = current.authorized_accounts[targetAccountId]?.role;
    if (!expectedRoleHolds(targetRole ?? null, expectedRole)) return;
    if (!targetRole) return;

    const nextAccounts = { ...current.authorized_accounts };
    delete nextAccounts[targetAccountId];
    const updated: AuthorizationRules = {
        ...current,
        authorized_accounts: nextAccounts,
    };

    const ts = timestamp_client ?? new Date();
    await tx.set(
        listId,
        toStoredValue({
            ...entity,
            authorization_rules: updated,
            time_updated: ts.toISOString(),
            version: (entity.version ?? 0) + 1,
        })
    );
};

export const capturePreState: CapturePreState<Args> = async (
    tx,
    { listId, targetAccountId }
) => {
    const raw = await tx.get(listId);
    if (!raw) return {};
    const entity = raw as Record<string, unknown> & {
        authorization_rules?: AuthorizationRules;
    };
    const priorRole =
        entity.authorization_rules?.authorized_accounts[targetAccountId]
            ?.role ?? null;
    return { priorRole };
};

/**
 * Inverse: re-add the target with the role they had before removal.
 * Surfaced through `changeMemberRole` (the role-set mutator) — it
 * upserts the grant whether or not it was there before, which is the
 * shape we want here.
 *
 * Returns `null` when the target wasn't a member at forward-fire time
 * (nothing to undo) or when the rules block has changed shape in a way
 * we can't safely reverse.
 *
 * Carries `expectedRole: null` (the target should still be absent), so an
 * undo after someone else re-added them comes back `stale` instead of
 * overwriting their grant.
 *
 * Removing an owner is not undoable (`null`): re-adding them as `owner`
 * goes through the promote path, which demotes whoever owns it now.
 * Matches `changeMemberRole`'s promote-to-owner inverse.
 */
export const inverse: Inverse<Args> = (args, preState) => {
    const priorRole = (preState as { priorRole?: string | null } | undefined)
        ?.priorRole;
    if (!priorRole || priorRole === 'owner') return null;
    return {
        name: 'changeMemberRole',
        args: {
            expectedRole: null,
            listId: args.listId,
            targetAccountId: args.targetAccountId,
            role: priorRole,
        },
    };
};
