import { z } from 'zod';

import { NotFoundError } from '@djibb/protocol/errors';
import { AccountRoleEnum, type AuthorizationRules } from '@djibb/protocol/auth/rules';
import { ListSchema } from '@djibb/protocol/list';
import {
    assertSingleOwner,
    CorruptRulesError,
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
 * ADR 0011 §Step 7: change a member's role on an entity. Upserts the
 * grant in `authorization_rules.authorized_accounts` — if the target
 * isn't already a member, this acts as a direct add (the primary path
 * is still invite → accept via ADR 0009, but the umbrella mutator
 * collapses "add" and "modify" into a single surface for the inverse
 * of `removeMember` to target).
 *
 * Preconditions (server-checked):
 *   - actor's role must be admin or owner (`requiredRole` gate).
 *   - role argument must be an `AccountRole` (the narrow membership-
 *     legal subset: admin, checker, editor, owner, viewer). The wider
 *     `AuthorizationRoleEnum` includes `ownerless` and `restricted`
 *     which don't belong on a specific account.
 *   - granting `owner` requires the actor to be the current owner —
 *     same gate as `transferOwnership`. Admins cannot mint owners.
 *   - the single-owner invariant must hold post-write. The mutator
 *     enforces this by demoting any existing owner to `admin` if the
 *     target is being promoted to owner (mirrors `transferOwnership`).
 *   - admins cannot touch an existing owner (no demote-the-owner via
 *     this surface; that goes through `transferOwnership`).
 *   - optional `expectedRole` (compare-and-set): when present, the
 *     target's current role must equal it, with `null` meaning "not a
 *     member yet". A mismatch returns `stale` and writes nothing. Absent
 *     means no check. The mutator always sets exactly `role`; intent like
 *     "at least editor" stays in the caller (read, compare with
 *     `roleAtLeast`, write the exact role with `expectedRole`, re-read on
 *     `stale`).
 *
 * Outcomes. Retry (re-read, recompute, re-send) ONLY on `stale`:
 *   - `stale`: `expectedRole` didn't match the target's current role.
 *     The only retryable outcome.
 *   - `gone`: the entity is missing.
 *   - `auth` / `owner_protected`: a non-owner tried to change the owner
 *     or grant `owner`. Permanent.
 *   - `precondition` / `last_owner`: demoting the only owner. Use
 *     `transferOwnership` first. Permanent.
 *   - `precondition` / `single_owner`: the post-image would have two
 *     owners (thrown `SingleOwnerInvariantError`). Permanent.
 *   - `precondition` / `corrupt_rules`: the stored rules already have
 *     two owners AND this change would leave them that way. Permanent;
 *     logged server-side. A change that fixes it (e.g. the owner demoting
 *     the other owner) is applied.
 *   - Setting a role the target already has is a successful no-op.
 * The permanent refusals are skip-and-acked and reported as refusals
 * with the reason code.
 */
export const argsSchema = z.object({
    listId: ListSchema.shape.id,
    targetAccountId: z.string().min(1),
    role: AccountRoleEnum,
    expectedRole: AccountRoleEnum.nullable().optional(),
});

export type Args = z.infer<typeof argsSchema>;

export const name = 'changeMemberRole' as const;
export const requiredRole = OWNER_ROLES;

export const server: ServerMutator<Args> = (
    { listId, targetAccountId, role: newRole, expectedRole },
    { store, role: actorRole, accountId, nextVersion }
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

    // Admins cannot touch an owner or mint a new one.
    if (
        actorRole !== 'owner' &&
        (target?.role === 'owner' || newRole === 'owner')
    ) {
        return { status: 'auth', reason: 'owner_protected' };
    }

    // Promoting to owner requires the actor to be the current owner —
    // matches `transferOwnership`. Demote any existing owner to admin
    // in the same write to preserve the single-owner invariant.
    let nextAccounts: AuthorizationRules['authorized_accounts'];
    if (newRole === 'owner') {
        if (!accountId) return { status: 'gone' };
        if (target?.role === 'owner') return; // idempotent no-op
        // Demote whoever currently holds 'owner' (if anyone) and
        // promote the target.
        nextAccounts = {};
        for (const [aid, entry] of Object.entries(
            current.authorized_accounts
        )) {
            nextAccounts[aid] =
                entry.role === 'owner' ? { role: 'admin' } : entry;
        }
        nextAccounts[targetAccountId] = { role: 'owner' };
    } else {
        // Demoting the last owner is forbidden — same posture as
        // `removeMember`. Use `transferOwnership` to hand off first.
        if (target?.role === 'owner' && countOwners(current) <= 1) {
            return { status: 'precondition', reason: 'last_owner' };
        }
        if (target?.role === newRole) return; // idempotent
        nextAccounts = {
            ...current.authorized_accounts,
            [targetAccountId]: { role: newRole },
        };
    }

    const updated: AuthorizationRules = {
        ...current,
        authorized_accounts: nextAccounts,
        // First explicit grant promotes a `defaults` rules block to
        // user-set; matches `acceptInvitation`'s posture.
        set_by: current.set_by === 'defaults' ? 'user' : current.set_by,
    };

    // Stored rules that already have two owners are corruption. Any call
    // whose post-image is valid goes through (demoting one of the owners
    // repairs it); one that would leave it corrupt is `corrupt_rules`,
    // kept apart from a client-caused `single_owner`.
    if (countOwners(updated) > 1 && countOwners(current) > 1) {
        throw new CorruptRulesError(
            'stored rules already have more than one owner'
        );
    }
    assertSingleOwner(updated);
    store.setEntityAuthorizationRules({
        entityId: listId,
        authorization_rules: updated,
        version: nextVersion,
    });
};

export const client: ClientMutator<Args> = async (
    tx,
    { listId, targetAccountId, role: newRole, expectedRole },
    { accountId, timestamp_client }
) => {
    const raw = await tx.get(listId);
    if (!raw) throw new NotFoundError(`entity "${listId}" not found`);
    const entity = raw as Record<string, unknown> & {
        version?: number;
        authorization_rules?: AuthorizationRules;
    };
    const current = entity.authorization_rules;
    if (!current) return;
    if (
        !expectedRoleHolds(
            current.authorized_accounts[targetAccountId]?.role ?? null,
            expectedRole
        )
    ) {
        return;
    }

    let nextAccounts: AuthorizationRules['authorized_accounts'];
    if (newRole === 'owner') {
        if (!accountId) return;
        nextAccounts = {};
        for (const [aid, entry] of Object.entries(
            current.authorized_accounts
        )) {
            nextAccounts[aid] =
                entry.role === 'owner' ? { role: 'admin' } : entry;
        }
        nextAccounts[targetAccountId] = { role: 'owner' };
    } else {
        nextAccounts = {
            ...current.authorized_accounts,
            [targetAccountId]: { role: newRole },
        };
    }

    const updated: AuthorizationRules = {
        ...current,
        authorized_accounts: nextAccounts,
        set_by: current.set_by === 'defaults' ? 'user' : current.set_by,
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
 * Inverse: restore the prior role, or remove the target if they weren't
 * a member before. Routes through `changeMemberRole` (self) for the
 * first case and `removeMember` for the second.
 *
 * Both carry `expectedRole: args.role` (the role the forward set), so an
 * undo after someone else changed the member comes back `stale` instead
 * of overwriting their change.
 *
 * Promote-to-owner is not undoable (returns `null`), like
 * `transferOwnership`: the forward demotes the actor to admin, so the
 * inverse would run as an admin and be refused as `owner_protected`.
 */
export const inverse: Inverse<Args> = (args, preState) => {
    if (args.role === 'owner') return null;
    const priorRole = (preState as { priorRole?: string | null } | undefined)
        ?.priorRole;
    if (!priorRole) {
        return {
            name: 'removeMember',
            args: {
                listId: args.listId,
                targetAccountId: args.targetAccountId,
                expectedRole: args.role,
            },
        };
    }
    return {
        name,
        args: {
            listId: args.listId,
            targetAccountId: args.targetAccountId,
            role: priorRole,
            expectedRole: args.role,
        },
    };
};
