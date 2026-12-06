import { z } from 'zod';
import type {
    MutatorReturn,
    ReadonlyJSONObject,
    ReadTransaction,
    WriteTransaction,
} from 'replicache';

import { AuthorizationRoleEnum } from '@djibb/protocol/auth/rules';
import type {
    AccountRole,
    AuthorizationRole,
    AuthorizationRules,
} from '@djibb/protocol/auth/rules';
import {
    CoreErrorCode,
    DjibbError,
    FailedPreconditionError,
    UnexpectedError,
} from '@djibb/protocol/errors';
import { DatelikeToDateSchema } from '@djibb/protocol/schema';
import type { MutatorStore } from '@djibb/protocol/list/store';

/**
 * Roles permitted to mutate list state. Anonymous (`ownerless`) lists
 * remain editable; explicit `viewer` and `restricted` cannot mutate.
 * `checker` is deliberately absent (GH #98, ADR 0021): it is a narrowed
 * writer that only appears in `CHECK_ROLES` and `APPEND_ROLES`.
 */
export const EDIT_ROLES: readonly AuthorizationRole[] = [
    AuthorizationRoleEnum.enum.admin,
    AuthorizationRoleEnum.enum.editor,
    AuthorizationRoleEnum.enum.owner,
    AuthorizationRoleEnum.enum.ownerless,
] as const;

/**
 * Roles permitted to *check off* an item: change its quantity
 * (`setItemQuantity`) — `EDIT_ROLES` plus the narrowed `checker`
 * (GH #98, ADR 0021). A checker can change any item's count; items
 * carry no author, so core cannot limit it to rows it wrote (Hush
 * ADR 0003 repairs that from the audit log). `setItemQuantity` is the
 * only mutator gated here.
 */
export const CHECK_ROLES: readonly AuthorizationRole[] = [
    ...EDIT_ROLES,
    AuthorizationRoleEnum.enum.checker,
] as const;

/**
 * Roles permitted to *append* to a list — `EDIT_ROLES` plus `checker`
 * (GH #98: "check off and append") plus `submitter` (ADR 0021). Both
 * can add items (`createListItem`) but are intentionally excluded from
 * `EDIT_ROLES`, so every structural/destructive mutator (rename,
 * delete, reorder, set-fields, auth-rules) stays closed to them. The
 * only mutator that widens its gate to `APPEND_ROLES` is
 * `createListItem`. `submitter` is used by the operator-owned
 * Contributed List (`default_role: 'submitter'`) so anonymous
 * `djibb contribute` can append without a token while no passing
 * stranger can vandalize existing contributions.
 */
export const APPEND_ROLES: readonly AuthorizationRole[] = [
    ...EDIT_ROLES,
    AuthorizationRoleEnum.enum.checker,
    AuthorizationRoleEnum.enum.submitter,
] as const;

/**
 * The narrowed writers: roles that may write *something* (`APPEND_ROLES`)
 * but sit below `EDIT_ROLES` — today `checker` and `submitter`. Derived,
 * not listed, so it can't drift from the two sets above.
 *
 * As an entity's `default_role` these are deliberate public floors: the
 * owner chose to let anyone check off and/or append, and nothing more.
 * Two consequences key off that (GH #98 follow-up):
 *
 * - The DO's push-auth reconciliation (ADR 0020) skip-and-acks a
 *   mutation from a request with no credential at all that a
 *   narrowed-writer floor denies, instead of throwing it into an infinite
 *   retry. See `handleMutation`.
 * - `createListItem` applies `SUBMITTER_APPEND_CEILING` to any appender
 *   holding one of these roles *from the floor* (not to a named member).
 */
export const NARROW_WRITE_ROLES: readonly AuthorizationRole[] =
    APPEND_ROLES.filter(role => !EDIT_ROLES.includes(role));

/**
 * Structural append-volume cap (ADR 0021 / GH #66). A narrowed writer
 * holding the entity's *default-role floor* is the anonymous append vector
 * (the operator-owned Contributed List, `default_role: 'submitter'`, and
 * any `default_role: 'checker'` list): no account, no token, and Replicache
 * batches N appends into a single `/push`, so the per-request Workers rate
 * limit from #14/#40 (PR #65) counts a fat batch as one hit and can't bound
 * per-item volume. This ceiling is the volume counterpart to the role's
 * vandalism protection — enforced in `createListItem` where the write lands
 * (`ctx.store.countLiveListItems()`), so it holds no matter how the client
 * packs its batches. Full editors/owners (`EDIT_ROLES`) are intentionally
 * NOT capped: they own the list; only the stranger at the floor is bounded.
 * A *named* checker (an explicit grant or workspace role) is a member the
 * owner chose and is not capped either. The name predates the checker
 * floor; it is the ceiling for every floor appender.
 *
 * A STARTING VALUE to tune (like the #14/#40 rate-limit caps): high enough
 * that a real Contributed List never bumps it in normal use, low enough
 * that a runaway `djibb contribute` loop can't balloon storage. Archiving
 * an item frees a slot (the count is of *live* rows), so a curated list
 * self-heals back under the cap.
 */
export const SUBMITTER_APPEND_CEILING = 5000;

/**
 * Roles permitted to change who can access the list. Tighter than
 * `EDIT_ROLES` — an editor can mutate list state, but only
 * an admin or owner can re-grant access. `ownerless` is intentionally
 * excluded: an anonymous-edit list cannot be locked down by a passing
 * stranger; the path to claim ownership of an ownerless list goes
 * through a separate (yet-unbuilt) "claim" flow rather than a generic
 * auth-rules mutation.
 */
export const OWNER_ROLES: readonly AuthorizationRole[] = [
    AuthorizationRoleEnum.enum.admin,
    AuthorizationRoleEnum.enum.owner,
] as const;

/**
 * Roles permitted to invoke a system-only mutation — i.e. one driven
 * by another DO inside the cluster rather than by a human session.
 * The only member is `'system'` (ADR 0011 §Step 10a.3 / ADR 0008).
 *
 * The cascade-archive / cascade-restore mutators that land in 10a.4
 * and 10a.5 declare `requiredRole: SYSTEM_ROLES`. Because `'system'`
 * is structurally unreachable from any HTTP-session resolution path
 * (it's not in `AccountRoleEnum`, `DefaultRoleEnum`, or the explicit
 * `authorized_accounts` grant schema), gating on it means the
 * mutator can only fire when the caller of `handlePush` explicitly
 * passed `authorizedRole: 'system'` — which only DO-stub-to-DO-stub
 * RPC can do. Even a workspace owner cannot forge a cascade.
 */
export const SYSTEM_ROLES: readonly AuthorizationRole[] = [
    AuthorizationRoleEnum.enum.system,
] as const;

/**
 * Wire-level envelope fields carried alongside every mutation's body
 * args. Replicache forces our metadata into `args`, so on the wire
 * `accountId` and `timestamp_client` ride inside `args`. Dispatch
 * extracts them at parse time and presents them to mutators via ctx.
 */
export const MutationEnvelopeArgsSchema = z.object({
    accountId: z.string().nullable(),
    timestamp_client: DatelikeToDateSchema.nullable(),
});

export type MutationEnvelopeArgs = z.infer<typeof MutationEnvelopeArgsSchema>;

/** Context passed to every server mutator after dispatch validation. */
export type ServerMutatorCtx = {
    /**
     * The mutator storage port (ADR 0014, `MutatorStore`) — every
     * storage read/write a mutator needs goes through here. No raw
     * `SqlStorage` on the ctx: that is what keeps this type (and the
     * whole mutator registry) free of Cloudflare types so it can live
     * in `@djibb/protocol`. The backend's full `EntityStore` is a
     * structural superset, handed in at the DO call site.
     */
    store: MutatorStore;
    role: AuthorizationRole;
    accountId: string | null;
    timestamp_client: Date | null;
    nextVersion: number;
    /**
     * The caller is the platform operator (`OPERATOR_ACCOUNT_ID`). Computed
     * at the DO dispatch site, where `env` is reachable, as
     * `envelope.accountId === OPERATOR_ACCOUNT_ID`. Trustworthy because the
     * cross-account check (durable_object.ts) has already verified
     * `envelope.accountId` belongs to the session before dispatch — only
     * the operator's session can produce a true here. Mutators consult it
     * to gate privileged-only writes (e.g. `initList`'s `slot`/
     * `defaultRole`).
     */
    isOperator: boolean;
    /**
     * The request's `role` came from the entity's `default_role` (no
     * explicit grant, no workspace membership): an anonymous visitor, or
     * a signed-in account the entity doesn't name. Resolved at the HTTP
     * seam (`resolveRequestActor`) and always true for an anonymous push.
     * `createListItem` reads it to cap floor appenders (GH #98 follow-up).
     */
    roleFromDefaultFloor: boolean;
};

/** Context passed to every client mutator (Replicache transaction). */
export type ClientMutatorCtx = {
    accountId: string | null;
    timestamp_client: Date | null;
};

/**
 * Outcome a server mutator may surface up the call stack. Per ADR
 * 0005's defensive policy, set-family CAS-stale and target-gone are
 * structured outcomes — not exceptions. Mutators return `void` (or
 * `undefined`) for the implicit `'applied'` case; CAS-aware mutators
 * return the explicit status when their write was a no-op.
 *
 * The runtime's outcome channel (B.1, ADR 0006) maps these onto
 * `MutationOutcomeStatus` for the client's outcome listener (B.2).
 *
 * `stale` is the only retryable status: a caller re-reads and recomputes.
 * A refusal that a re-read can never fix (role or state the caller can't
 * change by retrying) returns `auth` or `precondition` with a stable
 * `reason` code instead (#161). The DO skip-and-acks those and reports
 * them as refusals; apps map the code to their own wording.
 */
export type ServerMutatorOutcome =
    | undefined
    | void
    | { status: 'stale' | 'gone' }
    | { status: 'auth' | 'precondition'; reason: string };

export type ServerMutator<A> = (
    args: A,
    ctx: ServerMutatorCtx
) => ServerMutatorOutcome;
export type ClientMutator<A> = (
    tx: WriteTransaction,
    args: A,
    ctx: ClientMutatorCtx
) => MutatorReturn;

/**
 * Snapshot of fields the inverse will need to restore. Returned by
 * `capturePreState` at forward-fire time and threaded back into
 * `inverse` so it can populate restore values and `expected` (CAS).
 *
 * Per ADR 0005, only set-family mutators export `capturePreState`;
 * constructive and archive/restore mutators don't need pre-state —
 * the inverse is fully determined by the forward args.
 */
export type PreState = Record<string, unknown>;

/**
 * Reads the fields the inverse will need from the Replicache cache,
 * at forward-fire time. Set-family mutators only. Returns an object
 * whose keys exactly match the keys present in `args.fields` (for
 * umbrella shape) or the single field key (for narrow shape).
 *
 * See ADR 0005 §"Pre-state capture" and `docs/adding-a-mutator.md`
 * step 5.
 */
export type CapturePreState<A> = (
    tx: ReadTransaction,
    args: A
) => Promise<PreState>;

/**
 * Picks the inverse mutator and its args for a given forward call.
 * Returns `null` when the action is intentionally not undoable; the
 * runtime treats `null` as a silent skip (the action just doesn't
 * enter the user's undo history).
 *
 *  - Constructive mutators: ignore `preState`; the id is in `args`.
 *  - Archive/restore mutators: ignore `preState`; the pair is the
 *    mirror mutator (`archiveListItem` ↔ `unarchiveListItem`).
 *  - Set-family mutators: read `preState` to populate the restore
 *    fields + `expected` (CAS).
 *
 * Required by ADR 0005 — every mutator declares an inverse. The type
 * is exported from A.0 so subsequent mutator PRs can layer onto it;
 * A.6 makes the export required at compile time across the registry.
 */
export type Inverse<A> = (
    args: A,
    preState?: PreState
) => { name: string; args: unknown } | null;

/**
 * Mutators that warrant a two-step confirm-toast on undo. Crossing
 * either an authority threshold (auth-rules change) or a structural
 * threshold (list creation) lands a mutator on this list. The undo
 * runtime (ADR 0005 §"Friction tiers") consults this when deciding
 * whether to render a plain undo toast or a confirm-prompt variant.
 *
 * Names are wire names. A.0 keeps this informational; B.2 wires the
 * lookup; A.6 will assert every entry is a valid key of `Mutations`.
 */
export const FRICTION_TIER_MUTATORS: readonly string[] = [
    'setListAuthRules',
    'initList',
    'initFromTemplate',
    'mintFromBlank',
    'transferOwnership',
] as const;

export type FrictionTier = 'two-step-confirm';

export function isFrictionTier(name: string): boolean {
    return FRICTION_TIER_MUTATORS.includes(name);
}

/**
 * Mutators that are genuinely *irreversible* — they sit **outside** the
 * inverse-required undo path (ADR 0005) rather than declaring a real
 * inverse. ADR 0023 §4 / issue #17: this turns "destructive =
 * recoverable" from a review convention into a structural property. An
 * ordinary mutator still cannot ship without an `inverse` (the
 * `MutatorModule` contract makes a missing `inverse` a compile error);
 * a genuinely-terminal op must be *explicitly* listed here, making the
 * opt-out auditable in one place instead of hiding behind a quiet
 * `inverse: () => null`.
 *
 * Membership has a second consequence enforced at dispatch (ADR 0023
 * §4): a terminal mutator is not reachable by a non-interactive client
 * (one acting through an issued bearer credential) until step-up auth
 * ships. `transferOwnership` is terminal *and* non-consensual, so an
 * unattended token must not be able to fire it with no human in the
 * loop and no undo. The DO's `handleMutation` rejects a terminal
 * mutator whenever an acting credential id is present.
 *
 * Names are wire names; every entry must be a valid key of `Mutations`
 * (asserted by `terminalMarker.test.ts`). Other genuinely-terminal
 * operations — hard-purge and cascade hard-delete (ADR 0008) — are
 * *not* registry mutators (they run on the Workspace DO alarm), so they
 * are terminal-by-construction at that layer and intentionally absent
 * from this registry-scoped set.
 */
export const TERMINAL_MUTATORS: readonly string[] = [
    'transferOwnership',
    // Account-deletion Phase 2 (GH #64). Force-transfers or orphans a
    // purged owner's entity; irreversible (ownership doesn't come back
    // when a within-grace restore un-tombstones the account, because
    // relinquish only runs *after* the grace window). System-only
    // (`SYSTEM_ROLES`), so the credential-reachability consequence of
    // this list is moot — it's listed for the auditable one-place record
    // of genuinely-terminal registry mutators.
    'relinquishOwnershipOnPurge',
] as const;

export function isTerminal(name: string): boolean {
    return TERMINAL_MUTATORS.includes(name);
}

/**
 * Mutators whose rapid same-target repeats should coalesce into a
 * single undo entry. ADR 0005 §"Reorder coalescing": dragging an
 * item from row 0 → row 2 → row 5 inside the 500ms window is one
 * undo gesture, not three.
 *
 * Set membership alone doesn't define the merge rule — that's
 * mutator-specific. The current set is reorder-only; both reorder
 * mutators share the same merge rule (preserve original `toIndex` of
 * the inverse, refresh `expected.fromIndex` from the latest
 * forward). If a new coalescing candidate emerges with a different
 * shape, the merge rule needs to fork.
 */
export const COALESCING_MUTATORS: readonly string[] = [
    'reorderListItem',
    'reorderListGroup',
] as const;

/** Window in milliseconds within which same-target repeats coalesce. */
export const COALESCE_WINDOW_MS = 500;

/**
 * The full module-level contract every mutator file must export. Used
 * by the `Mutations` registry's `satisfies` clause to enforce the
 * full surface at compile time, including the `inverse` requirement
 * from ADR 0005. Forgetting `inverse` becomes a build error from A.6
 * forward.
 *
 * `capturePreState` stays optional — only set-family mutators need
 * pre-state capture; constructive and archive/restore don't.
 */
export type MutatorModule<A = unknown> = {
    name: string;
    requiredRole: readonly AuthorizationRole[];
    argsSchema: z.ZodType<A>;
    server: ServerMutator<A>;
    client: ClientMutator<A>;
    inverse: Inverse<A>;
    capturePreState?: CapturePreState<A>;
};

/** Replicache values must be plain JSON; round-trip strips Date instances. */
export function toStoredValue(value: unknown): ReadonlyJSONObject {
    return JSON.parse(JSON.stringify(value));
}

/**
 * Read a stored `authorization_rules` SQL value as rules. The column is
 * JSON-TEXT at rest, so a non-string is structurally impossible — surface
 * that loudly instead of casting an arbitrary blob into the rules shape (it
 * also lets the callers drop the old `as unknown as AuthorizationRules`).
 */
export function parseStoredAuthorizationRules(raw: unknown): AuthorizationRules {
    if (typeof raw !== 'string') {
        throw new UnexpectedError('authorization_rules not stored as JSON text');
    }
    return JSON.parse(raw);
}

// ---------- Single-owner invariant (ADR 0011 §Decision C) ----------

/**
 * Every entity has at most one principal owner. The `'owner'` role is
 * the unique-per-entity transferable principal; non-principal
 * collaborators with the same powers go through the `'admin'` role.
 * Ownerless entities (`default_role: 'ownerless'`) carry zero owners.
 *
 * Enforcing the invariant in one place lets every rules-writing path
 * (`setListAuthRules`, `acceptInvitation`, `transferOwnership`, and any
 * future grant mutator) share the same gate.
 */

/**
 * Count the accounts holding `role: 'owner'` in a rules block. Used by
 * the single-owner invariant guard and by `transferOwnership`'s
 * "current owner" lookup.
 */
export function countOwners(rules: AuthorizationRules): number {
    let n = 0;
    for (const a of Object.values(rules.authorized_accounts)) {
        if (a.role === 'owner') n += 1;
    }
    return n;
}

/**
 * Return the account ID currently holding `'owner'` in `rules`, or
 * `null` if the entity is ownerless. Throws `CorruptRulesError` when
 * the stored rules already violate the invariant — that state should be
 * impossible because every rules-writing path runs through
 * `assertSingleOwner`.
 */
export function findOwnerAccountId(
    rules: AuthorizationRules
): string | null {
    let owner: string | null = null;
    for (const [accountId, a] of Object.entries(rules.authorized_accounts)) {
        if (a.role !== 'owner') continue;
        if (owner !== null) {
            throw new CorruptRulesError(
                `multiple owners on entity rules (at least "${owner}" and "${accountId}")`
            );
        }
        owner = accountId;
    }
    return owner;
}

/**
 * Throw if `rules` would have two or more `'owner'` accounts. Use this
 * at the top of every server mutator that writes `authorization_rules`.
 * Pure check on the post-image — does not consult the DO sql.
 *
 * Zero owners is valid: an entity can be ownerless (`default_role:
 * 'ownerless'`) or admin-managed before a principal is ever assigned.
 * The "exactly-one" version is the post-principal shape; the
 * "at-most-one" check is the broader invariant the system upholds.
 */
export function assertSingleOwner(rules: AuthorizationRules): void {
    const n = countOwners(rules);
    if (n > 1) {
        throw new SingleOwnerInvariantError(
            `single-owner invariant: rules would set ${n} owners`
        );
    }
}

/**
 * Ownership-succession order for an owner-departure event (account
 * deletion Phase 2, GH #64). When a purged account is the principal
 * `'owner'` of a shared entity, ownership is force-transferred to the
 * most-senior *remaining* member. Only `EDIT_ROLES` collaborators are
 * eligible successors — promoting a `checker`/`viewer`/`submitter`/
 * `restricted` to `owner` would hand powers they were never granted, so
 * those roles are deliberately absent: an entity whose only survivors
 * are below `EDIT_ROLES` is orphaned (made ownerless) rather than
 * surprise-promoted.
 *
 * Earlier entries are more senior: `admin` (the co-principal with full
 * powers), then `editor`. `checker` left this list with GH #98: it can
 * only check off and append. On a Hush Claims entity the checkers are
 * givers, and a giver who inherited ownership could rewrite every claim.
 */
export const OWNER_SUCCESSION_ORDER: readonly AuthorizationRole[] = [
    AuthorizationRoleEnum.enum.admin,
    AuthorizationRoleEnum.enum.editor,
] as const;

/**
 * Pick the account that should inherit ownership from a departing owner,
 * or `null` if no remaining member is an eligible successor (see
 * {@link OWNER_SUCCESSION_ORDER}). `rules` must already have the
 * departing account removed from `authorized_accounts`. Ties within a
 * seniority tier break on the lowest account id, so the choice is
 * deterministic (the same input always yields the same successor —
 * important for an idempotent, retry-safe purge sweep).
 */
export function pickSuccessorAccountId(
    rules: AuthorizationRules
): string | null {
    let best: { accountId: string; rank: number } | null = null;
    for (const [accountId, grant] of Object.entries(
        rules.authorized_accounts
    )) {
        const rank = OWNER_SUCCESSION_ORDER.indexOf(grant.role);
        if (rank === -1) continue; // not an eligible successor role
        if (
            best === null ||
            rank < best.rank ||
            (rank === best.rank && accountId < best.accountId)
        ) {
            best = { accountId, rank };
        }
    }
    return best?.accountId ?? null;
}

/**
 * Pure rules transform for account-deletion Phase 2 (GH #64): remove a
 * departing account from an entity's `authorization_rules` and, if it
 * held `'owner'`, either force-transfer ownership to the most-senior
 * remaining member ({@link pickSuccessorAccountId}) or — when no
 * eligible member remains — orphan the entity to `default_role:
 * 'ownerless'`. Shared by the `relinquishOwnershipOnPurge` server and
 * client mutators so both sides compute the identical post-image.
 *
 * A no-op (returns the input unchanged) when the account isn't a member
 * — the D1 `entity_memberships` projection that drives the purge can lag
 * the DO's authoritative rules, so the sweep must tolerate targeting an
 * entity the account no longer belongs to.
 */
export function relinquishOwnership(
    rules: AuthorizationRules,
    departingAccountId: string
): AuthorizationRules {
    const departing = rules.authorized_accounts[departingAccountId];
    if (!departing) return rules;

    const remaining = { ...rules.authorized_accounts };
    delete remaining[departingAccountId];

    const next: AuthorizationRules = {
        ...rules,
        authorized_accounts: remaining,
    };

    // Removing a non-owner member is the whole change.
    if (departing.role !== 'owner') return next;

    // Another owner remains (rules that already had two owners): no
    // succession. Promoting a successor would produce two owners again
    // and the purge would be refused on every retry.
    if (countOwners(next) >= 1) {
        assertSingleOwner(next);
        return next;
    }

    const successor = pickSuccessorAccountId(next);
    if (successor) {
        next.authorized_accounts = {
            ...remaining,
            [successor]: { role: AuthorizationRoleEnum.enum.owner },
        };
    } else {
        // No eligible member to inherit — orphan the entity. Making it
        // ownerless (rather than leaving a dangling non-ownerless
        // default with no owner) keeps the model coherent: the entity
        // behaves like any anonymous world-editable list, and its data
        // survives for the grace-window's tail rather than vanishing.
        next.default_role = AuthorizationRoleEnum.enum.ownerless;
    }

    assertSingleOwner(next);
    return next;
}

/**
 * Thrown when a mutation's post-image would violate the single-owner
 * invariant (`assertSingleOwner`).
 *
 * A `FailedPreconditionError` (412) subclass so the DO dispatch
 * skip-and-acks it with a `precondition` refusal (reason code
 * `single_owner`) instead of a 500. It used to extend plain `Error`,
 * which `handleMutation` turned into an `UnexpectedError` 500 that
 * Replicache retries forever, wedging every mutation queued behind it on
 * that client (GH #162). The UI never offers a way to build invalid
 * rules, so this firing still means a caller bug; it just no longer
 * blocks the queue.
 */
export class SingleOwnerInvariantError extends FailedPreconditionError {}

/**
 * Thrown when the *stored* rules already break the single-owner
 * invariant (`findOwnerAccountId` found two owners). That is server-side
 * corruption, not something the client asked for, so it is kept apart
 * from `SingleOwnerInvariantError`. The DO still skip-and-acks it (a 500
 * would wedge the push queue) with reason `corrupt_rules`, and logs it
 * with `console.error` naming the entity so it surfaces in logs.
 */
export class CorruptRulesError extends DjibbError {
    constructor(message: string) {
        super(message, CoreErrorCode.UnexpectedError, 500);
    }
}

/**
 * The `expectedRole` precondition shared by `changeMemberRole` and
 * `removeMember`. `undefined` means no check. Otherwise the target's
 * current role must equal it exactly, with `null` meaning "not a member".
 */
export function expectedRoleHolds(
    current: AccountRole | null,
    expected: AccountRole | null | undefined
): boolean {
    return expected === undefined || current === expected;
}
