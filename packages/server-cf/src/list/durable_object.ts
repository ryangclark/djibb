import { DurableObject } from 'cloudflare:workers';
import type {
    MutationV1,
    PullResponseOKV1,
    PushRequestV1,
    ReadonlyJSONValue,
} from 'replicache';

import type { ReplicachePullRequest } from '../replicache';
import {
    isEntityRow,
    isEntityRowType,
    OPERATOR_ACCOUNT_ID,
    type List,
    type ListElement,
    type ListGroup,
    type ListItem,
    type Template,
    type WorkspaceEntity,
} from '@djibb/protocol/list';
import { forkContentSignature, mintArgsSignature } from '@djibb/protocol/list/fork';
import {
    executeServerMutation,
    isTerminal,
    MUTATOR_CONTRACT_LOG_TAG,
    type MutationEnvelope,
    type MutationStatus,
    parseMutationEnvelope,
} from '@djibb/protocol/list/mutators';
import {
    NARROW_WRITE_ROLES,
    OWNER_ROLES,
} from '@djibb/protocol/list/mutators/_shared';

import type { AuthorizationRole } from '@djibb/protocol/auth/rules';
import { canRead } from '../auth/resolver';
import {
    encodeWSMessage,
    WS_QUERY_CLIENT_ID,
    WS_STATE,
    type MutationOutcomeStatus,
    type PushMutationRefusal,
    type WSMessage,
} from '@djibb/protocol/websocket/constants';
import type { Bindings } from '..';
import {
    AppendLimitError,
    BadMutationError,
    DjibbError,
    NotFoundError,
    type SerializedDjibbError,
    TablesAlreadyInitializedError,
    UnauthorizedError,
    UnexpectedError,
} from '@djibb/protocol/errors';
import {
    ensureMutationsCredentialColumn,
    getChangedElements,
    getElementById,
    garbageCollectReplicacheClients,
    getEntityId,
    getListVersion,
    getMutationLog,
    type MutationLogEntry,
    getReplicacheClientGroupById,
    ensureListElementIndexes,
    ensureLastRefusalColumn,
    InitializeTables,
    setListVersion,
    setMutation,
    setReplicacheClientGroup,
} from './sql';
import { createSqlStorageEntityStore } from './store';
import { countingSqlStorage } from './countingSql';
import type { Account } from '@djibb/protocol/account';
import { tryCatch, tryCatchAsync, type Result } from '@djibb/protocol/trycatch';
import {
    CountInvitesByInviterSince,
    CountMembershipsForEntity,
    CountOutstandingInvitesByInviter,
    EmitEntityMembershipsToCatalog,
    EmitEntitySnapshotToCatalog,
    GetEntityVersion,
    GetInvitationFromIndex,
    tryClaimSlug,
} from '../derived-index/d1';
import {
    InvitationIdentityKindEnum,
    ensurePendingInvitesTable,
    preflightAcceptInvitation,
    preflightInviteByIdentity,
    type AcceptPreflightFailureReason,
    type InvitePreflightFailureReason,
} from './invitations';
import { preflightMoveList } from '@djibb/protocol/list/mutators/moveList';
import {
    CorruptRulesError,
    SingleOwnerInvariantError,
} from '@djibb/protocol/list/mutators/_shared';
import { GetAccountByEmail } from '../auth/d1';
import { GetMembership, mintPersonalWorkspaceEntity } from '../workspace/service';
import { LIST_PULL_KEYSPACES } from './pull';
import {
    applyDestructiveNotification,
    applyInvitationPostCommit,
} from './notifications';
import {
    appendKeyspacePatches,
    encodePullCookie,
    parsePullCookie,
} from '../replicache/keyspaces';
import type { AlarmEventName } from './alarm-events';
import {
    applyWorkspacePostCommit,
    cascadeArchiveSweep,
    cascadeRestoreSweep,
    hardDeleteSweep,
    type AlarmScheduler,
} from '../workspace/cascade';
import {
    emptyPostCommitIntent,
    foldCommittedMutation,
    invitationFlags,
    workspaceFlags,
} from './postCommit';

/**
 * Mutators whose push-time semantics depend on cross-target / cross-
 * entity state and need an async preflight before `handleMutation`
 * (ADR 0009 Slice 3). The preflight has D1 access; the synchronous
 * mutator does not. Failures from this preflight become structured
 * skip-and-ack outcomes rather than throws (see `_handlePush`).
 */
const PREFLIGHTED_MUTATORS: ReadonlySet<string> = new Set([
    'acceptInvitation',
    'inviteByIdentity',
    'mintFromBlank',
    'moveList',
    'setWorkspaceSlug',
]);

/**
 * Map a `setWorkspaceSlug` preflight failure code to the wire-level
 * `MutationOutcomeStatus`. Slug claim failures are all preconditions
 * from the client's perspective — the request was well-formed and
 * the caller was authorized, the state of the world just doesn't
 * allow it (slug taken / reserved / invalid / target gone).
 */
function slugReasonToOutcomeStatus(
    reason: import('@djibb/protocol/list/slug').SlugClaimFailureReason,
): MutationOutcomeStatus {
    switch (reason) {
        case 'entity_missing':
            return 'gone';
        case 'slug_invalid':
        case 'slug_reserved':
        case 'slug_taken':
            return 'precondition';
    }
}

/**
 * Map an `inviteByIdentity` preflight failure code to the wire-level
 * `MutationOutcomeStatus`. The reason string still flows verbatim
 * (alongside `message`) so the client can branch on the specific
 * cause; this mapping is purely the category bucket for clients that
 * only know the legacy outcome enum.
 */
function inviteReasonToOutcomeStatus(
    reason: InvitePreflightFailureReason
): MutationOutcomeStatus {
    switch (reason) {
        case 'unauthenticated_inviter':
        case 'session_mismatch':
            return 'auth';
        case 'entity_missing':
            return 'gone';
        case 'rate_limit_hour':
        case 'outstanding_cap':
        case 'already_member':
        case 'self_invite':
            return 'precondition';
    }
}

/**
 * Map a `moveList` preflight failure code to the wire-level
 * `MutationOutcomeStatus`. A non-member of the destination (or an
 * unauthenticated actor) is an authorization failure; a destination
 * workspace that no longer exists is `gone`.
 */
function moveReasonToOutcomeStatus(
    reason: import('@djibb/protocol/list/mutators/moveList').MovePreflightFailureReason
): MutationOutcomeStatus {
    switch (reason) {
        case 'unauthenticated_actor':
        case 'not_target_member':
            return 'auth';
        case 'target_missing':
            return 'gone';
    }
}

function acceptReasonToOutcomeStatus(
    reason: AcceptPreflightFailureReason
): MutationOutcomeStatus {
    switch (reason) {
        case 'unauthenticated_acceptor':
        case 'session_mismatch':
        case 'identity_unverified':
            return 'auth';
        case 'invitation_not_found':
            return 'gone';
        case 'invitation_not_pending':
        case 'invitation_expired':
            return 'precondition';
    }
}

/**
 * Request-scoped facts the mutation log records alongside each envelope.
 * Server-authoritative: clients can't send either.
 */
type PushAudit = {
    /** Acting issued-credential id (ADR 0022 §5); null for cookie/anonymous. */
    credentialId: string | null;
    /**
     * Audit-log author for a mutation that makes no `accountId` claim
     * (GH #111): the account the request resolved to, or null when that
     * is ambiguous or anonymous. Never read by the mutator.
     */
    resolvedAccountId: string | null;
};

const NO_PUSH_AUDIT: PushAudit = { credentialId: null, resolvedAccountId: null };

/**
 * The `mutations.account_id` author (GH #111). The envelope `accountId`
 * is a client claim: when it names an account the session holds, it is
 * the author (it is also who the mutator runs as). Otherwise (no claim,
 * or an unheld one on a path that logs before the cross-account check
 * refuses it) the server-resolved account is recorded, never the claim.
 */
function auditAuthor(
    envelope: MutationEnvelope,
    authorizedAccounts: Readonly<Account[]>,
    audit: PushAudit
): string | null {
    const claim = envelope.accountId;
    if (claim && authorizedAccounts.some(a => a.id === claim)) return claim;
    return audit.resolvedAccountId;
}

// `AlarmEventName` moved to `./alarm-events` (ADR 0026 series 1) so the
// workspace cascade module (`workspace/cascade.ts`) and the DO import it
// with no cycle. It's imported at the top of this file.

/**
 * TODO:
 * [] update to SQL - Look for `this.ctx.storage.get` and similar method calls.
 * [] top-level handlers should not throw
 */

/**
 * View a `DjibbList` DurableObjectStub as the underlying class for typing.
 * Through the stub's RPC wrapper, `handlePull`'s recursive `ReadonlyJSONValue`
 * return type blows TS's instantiation-depth limit (TS2589). The method
 * really returns a plain `Result`, and `await` passes it through whether the
 * value comes back over RPC or in-process — so the cast is sound at runtime.
 * Centralized here so the rationale lives in one place, not at every callsite.
 */
export function asLocalList(stub: unknown): DjibbList {
    return stub as DjibbList;
}

/**
 * Most open (hibernated) websockets one entity's DO accepts (GH #211
 * review). The per-IP `RL_ANON_SOCKET` bucket bounds handshake RATE, not
 * how many sockets pile up on one DO; every poke fans out to all of them,
 * so without a ceiling one IP could stack sockets on a hot DO (the homepage
 * Contributed List) and crowd out real clients. Past the cap a handshake
 * gets 503 + Retry-After and the client's backoff takes over.
 *
 * 1000 sits far under Cloudflare's per-DO hibernatable-socket limit
 * (32,768), keeps a poke's fan-out to ~1000 sends, and is ~8x a large real
 * Exchange: 30 people × 2 devices × 2 tabs on a shared Claims list ≈ 120.
 */
export const MAX_OPEN_SOCKETS_PER_ENTITY = 1000;

export class DjibbList extends DurableObject {
    id: DurableObjectId;
    sql: SqlStorage;

    /**
     * One-shot guard for {@link ensureMutationsCredentialColumn} — the
     * additive `mutations.credential_id` migration for DOs predating it
     * (ADR 0022 §5). Runs at most once per DO instance load.
     */
    private mutationsCredentialColumnEnsured = false;

    constructor(ctx: DurableObjectState, env: Bindings) {
        super(ctx, env);

        this.sql = ctx.storage.sql;

        // env.DJIBB_AUTH.prepare

        this.id = ctx.id;
        // console.log(this.id); // cd62f1a5a8e61d6c7594a12bfcbdbc77ad6dae0a73ca3b5f22bdb4e14c9879cf

        // Can we pull the ID from the request?
        // You literally can't get it from ctx.id.name within the DO, it's on their roadmap to implement...
        // Throw an error if the initialize request doesn't have an ID we can reliably get...
        // this

        // if (!this.id.name) {
        //     throw new UnexpectedError('invalid `ctx.id.name`!');
        // }

        // `blockConcurrencyWhile()` ensures no requests are delivered until
        // initialization completes.
        // We need the tables initialized to handle core operations.
        ctx.blockConcurrencyWhile(() => {
            console.log('BEGIN BLOCK_CONCURRENCY_WHILE_INITIALIZE_TABLES');
            try {
                InitializeTables(this.sql);
            } catch (error) {
                if (error instanceof TablesAlreadyInitializedError) {
                    // Expected error if we're already initialized.
                } else {
                    console.error(
                        'Unexpected error initializing tables:',
                        error
                    );

                    // Throwing is severe in a Durable Object, requiring
                    // a Worker to recreate the DO stub to use it again.
                    //
                    // But, I guess you do need to throw here.
                    throw error;
                }
            }

            // Forward-migration for ADR 0009: ensure the
            // `pending_invites` table exists on every constructor pass.
            // `IF NOT EXISTS` makes this safe for fresh DOs (where
            // `InitializeTables` just ran) and DOs that came up before
            // ADR 0009 landed (where the table was never created).
            try {
                ensurePendingInvitesTable(this.sql);
            } catch (error) {
                console.error(
                    'Unexpected error ensuring pending_invites table:',
                    error
                );
                throw error;
            }

            // Forward-migration for GH #39: create the entity DO's SQLite
            // indexes on every constructor pass. `CREATE INDEX IF NOT
            // EXISTS` makes this safe for fresh DOs and DOs that came up
            // before the indexes existed alike.
            try {
                ensureListElementIndexes(this.sql);
            } catch (error) {
                console.error(
                    'Unexpected error ensuring list_elements indexes:',
                    error
                );
                throw error;
            }

            ensureLastRefusalColumn(this.sql);
            console.log('END BLOCK_CONCURRENCY_WHILE_INITIALIZE_TABLES');

            return Promise.resolve();
        });
    }

    // The DO serves every entity-row type (ADR 0011), so `_getList`
    // returns any of them — not just `List`.
    getList(args: {
        listId: string;
    }): Result<List | Template | WorkspaceEntity, SerializedDjibbError> {
        return tryCatch(() => this._getList(args));
    }

    _getList({ listId }: { listId: string }) {
        const list = getElementById(this.sql, listId);

        // Same DO machinery serves every entity-row type (list,
        // template, workspace — see ADR 0011); accept any of them.
        if (!list || !isEntityRow(list)) {
            console.log('bad entity:', list);

            throw new NotFoundError(`entity not found: ${listId}`);
        }

        return list;
    }

    /**
     * Id-independent content signature of this entity's element tree, or
     * `null` if this DO holds no readable List/Template entity (never
     * initialized, or a non-content entity row). The minting DO calls
     * this over RPC on the Blank it's being forked from to verify the
     * client's inline copy (Phase 1b — see `./fork.ts`). Returning a
     * plain string sidesteps the DO-RPC recursive-JSON serialization
     * hazard entirely.
     */
    public forkSignature(): Result<string | null, SerializedDjibbError> {
        return tryCatch(() => this._forkSignature());
    }

    private _forkSignature(): string | null {
        let elements: Array<ListElement>;
        try {
            elements = getChangedElements(this.sql, -1);
        } catch (error) {
            // An uninitialized DO has no `list_elements` table yet — that
            // is "no such Blank," not a failure.
            if (
                error
                    ?.toString()
                    .startsWith('Error: no such table: list_elements')
            ) {
                return null;
            }
            throw error;
        }

        const entity = elements.find(isEntityRow);
        if (
            !entity ||
            (entity.type !== 'template' && entity.type !== 'list')
        ) {
            return null;
        }

        const groupsById = new Map<string, ListGroup>();
        const itemsById = new Map<string, ListItem>();
        for (const el of elements) {
            if (el.type === 'group') groupsById.set(el.id, el);
            else if (el.type === 'item') itemsById.set(el.id, el);
        }

        return forkContentSignature({
            childElementRefs: entity.child_element_refs,
            groupsById,
            itemsById,
        });
    }

    /**
     * Read this entity's mutation log, newest-first, for the audit-log
     * surface. The HTTP boundary (`makeEntityRouter`) gates this to
     * `OWNER_ROLES` before calling — the log can contain PII in mutation
     * args (e.g. invited email addresses), so it is owner/admin-only.
     */
    getMutationLog(args: {
        limit?: number;
        before?: number | null;
    }): Result<MutationLogEntry[], SerializedDjibbError> {
        return tryCatch(() => getMutationLog(this.sql, args));
    }

    /**
     * Handles Pull requests by evaluating where the requesting client
     * stands (what data does it have?), and creating a patch of changes
     * to get it up to date with the Server's state.
     */
    public handlePull(args: {
        authorizedRole: AuthorizationRole;
        listId: string;
        pullRequest: ReplicachePullRequest;
    }): Result<PullResponseOKV1, SerializedDjibbError> {
        return tryCatch(() => this._handlePull(args));
    }

    private _handlePull({
        authorizedRole,
        listId,
        pullRequest,
    }: {
        authorizedRole: AuthorizationRole;
        listId: string;
        pullRequest: ReplicachePullRequest;
    }): PullResponseOKV1 {
        // View-floor reads (ADR 0021 §Decision 1, issue #13). Content
        // is emitted only to roles at or above the floor (`canRead`:
        // owner | admin | editor | checker | viewer | ownerless |
        // system). `restricted` and `submitter` sit BELOW it and get an
        // empty content patch — NOT a 403. Empty-not-403 keeps a below-
        // floor subscriber's Replicache client from retry-storming
        // (preserves the ADR 0009 no-storm property): the pull succeeds,
        // the cookie advances, the patch just carries no content keys.
        //
        // This also makes reads revocable: the cookie's prior role
        // (`previousRole`) versus the request's current `authorizedRole`
        // drives the same promotion / demotion-eviction transitions the
        // `pending_invites/*` keyspaces use — a demoted reader gets `del`
        // ops for the content they could previously see (below).
        //
        // ADR 0009 invitees still reach here with `restricted` (until
        // they Accept): now they correctly see no content, while the
        // InviteBanner renders from the invitation record, not entity
        // content. The role-gated keyspaces (`pending_invites/*`) below
        // are filtered by their own `visibleTo` predicate.

        // Cookie shape is `{v, r}` (entity version + the role this
        // client last pulled as). `null` is the canonical fresh-pull
        // form. Role transitions (promotion / demotion) are detected
        // by comparing `previousRole` against the request's current
        // `authorizedRole` to decide per-keyspace patches (ADR 0009).
        const parsedCookie = parsePullCookie(pullRequest.cookie);
        const requestVersion = parsedCookie.v;
        const previousRole = parsedCookie.r;

        let listElements: Array<ListElement>;

        // Track the resolved entity version in a local; emit the
        // role-versioned cookie shape once at the end via
        // `encodePullCookie`. `-1` is the legacy bad-version sentinel;
        // kept as the starting value so an early-return through one
        // of the catch-and-return branches surfaces unchanged.
        let resolvedEntityVersion = -1;

        // Init our response with default property values. The cookie
        // is set to the role-versioned shape just before return; -1
        // here mirrors the legacy bad-version sentinel.
        const pullResponse: PullResponseOKV1 = {
            cookie: -1,
            lastMutationIDChanges: {},
            patch: [],
        };

        try {
            listElements = getChangedElements(this.sql, requestVersion);
        } catch (error) {
            if (
                error
                    ?.toString()
                    .startsWith('Error: no such table: list_elements')
            ) {
                return pullResponse;
            }

            console.error('`getChangedElements()` error:', error);

            throw new UnexpectedError();
        }

        // Look up the Client Group for the request's `clientGroupID` value.
        // Then, loop through the Group's Clients to pull the
        // `lastMutationID` for each.
        // Replicache needs that info to confirm which mutations have
        // been canonicalized on the server.
        let replicacheClientGroup = getReplicacheClientGroupById(
            this.sql,
            pullRequest.clientGroupID
        );

        if (!replicacheClientGroup) {
            console.log(
                `\`handlePull()\` ReplicacheClientGroup not found for ID "${pullRequest.clientGroupID}"`
            );

            replicacheClientGroup = {
                accountId: null, // TODO: do we have an account ID?
                clients: [],
                id: pullRequest.clientGroupID,
            };
        }

        // Loop through the Clients in the ClientGroup. If a client's
        // `lastModifiedVersion` is greater than the `requestVersion`,
        // then we'll include that Client's last Mutation ID in the
        // Pull Response. That allows Replicache to know where that
        // client stands in comparison to the Server's authoritative
        // state.
        for (const client of replicacheClientGroup.clients) {
            if (client.lastModifiedVersion > requestVersion) {
                pullResponse.lastMutationIDChanges[client.id] =
                    client.lastMutationId;
            }
        }

        // Set the response's `cookie` value, which is the List's version.
        // Find the Version by looping through the List Elements, looking
        // for the List Itself. If not among the updated element, pull
        // the list directly.
        let foundListVersion = false;
        if (listElements.length > 0) {
            for (const element of listElements) {
                if (isEntityRowType(element.type)) {
                    foundListVersion = true;
                    resolvedEntityVersion = element.version;
                    break;
                }
            }
        }

        if (!foundListVersion) {
            // Pull the entity itself (list / template / workspace —
            // same machinery per ADR 0011).
            const entity = getElementById(this.sql, listId);

            if (!entity || !isEntityRowType(entity.type)) {
                throw new NotFoundError(`entity not found: ${listId}`);
            }
            resolvedEntityVersion = entity.version;
        }

        // ---- View-floor content gate (ADR 0021 §Decision 1 / issue
        // #13) ---- Content keys (`l/`, `i/`, `g/` …) are emitted only
        // to roles at or above the read floor. `restricted` /
        // `submitter` fall through to an empty content patch. The three
        // role transitions mirror `appendKeyspacePatches` (used below
        // for `pending_invites/*`), applied here to content's several
        // key prefixes.
        const canReadNow = canRead(authorizedRole);
        const couldReadBefore =
            previousRole != null && canRead(previousRole);

        if (canReadNow) {
            // Promotion (was below-floor, now can read): the client
            // cached no content, so a diff since `requestVersion` would
            // miss everything already at/below that version — full-sync
            // from 0 instead. A genuine fresh pull (v0) is the same
            // shape. Otherwise it's a steady-state diff over the rows
            // already fetched at `requestVersion`.
            const promotion = !couldReadBefore && requestVersion > 0;
            const contentFromScratch = requestVersion === 0 || promotion;
            const contentElements = contentFromScratch
                ? getChangedElements(this.sql, 0)
                : listElements;

            if (requestVersion === 0) {
                // Initialize a fresh client by adding a "clear" action as
                // our first patch, so we start from scratch. NOT emitted
                // on promotion (requestVersion > 0): a `clear` would also
                // wipe non-content keyspaces (`pending_invites/*`) the
                // client legitimately still holds.
                pullResponse.patch.push({
                    op: 'clear',
                });
            }

            for (const element of contentElements) {
                const key = element.id;

                if (element.time_deleted) {
                    // Don't add a "del" when building a from-scratch /
                    // promotion patch — the client holds nothing to
                    // delete yet.
                    if (contentFromScratch) continue;

                    pullResponse.patch.push({
                        key,
                        op: 'del',
                    });
                } else {
                    pullResponse.patch.push({
                        key,
                        op: 'put',
                        // The entity row is JSON at rest, but `meta`'s
                        // `Record<string, unknown>` values aren't provably
                        // `ReadonlyJSONValue` to the compiler.
                        value: {
                            ...element,
                            time_created: element.time_created.toISOString(),
                            time_deleted: null,
                            time_updated: element.time_updated.toISOString(),
                        } as ReadonlyJSONValue,
                    });
                }
            }
        } else if (couldReadBefore) {
            // Demotion: the client could read at its last pull but is now
            // below the floor (revoke / demote to restricted|submitter).
            // Evict every content key it may have cached — this is what
            // finally makes reads revocable (ADR 0021 §Decision 3). A
            // `del` for a key the client never held is a harmless no-op,
            // so we evict every id (live or tombstoned) defensively.
            for (const element of getChangedElements(this.sql, 0)) {
                pullResponse.patch.push({
                    key: element.id,
                    op: 'del',
                });
            }
        }
        // else (below-floor now and before): empty content patch — no
        // `clear`, no puts. The `pending_invites/*` keyspaces below still
        // apply and the cookie still advances, so the client neither
        // retry-storms nor sees content.

        // ADR 0009 Slice 2: append role-gated keyspaces (e.g.
        // `pending_invites/*`). The orchestration handles promotion
        // (full sync from version 0 if this role newly gained visibility),
        // demotion (emit `del` for every key the prior role could see
        // that the current role can't), and steady-state diffing.
        pullResponse.patch.push(
            ...appendKeyspacePatches({
                keyspaces: LIST_PULL_KEYSPACES,
                sql: this.sql,
                currentRole: authorizedRole,
                previousRole,
                previousVersion: requestVersion,
            })
        );

        // Emit the role-versioned cookie. The client carries it
        // verbatim into the next pull, where its `r` powers the
        // demotion-eviction path in the keyspaces orchestrator.
        pullResponse.cookie = encodePullCookie({
            v: resolvedEntityVersion,
            r: authorizedRole,
        });

        console.log(
            `Patch count to get from v${requestVersion} to v${resolvedEntityVersion}:`,
            pullResponse.patch.length
        );

        // return new Response(JSON.stringify(pullResponse), {
        //     status: 200,
        //     headers: { 'Content-Type': 'application/json' },
        // });

        return pullResponse;
    }

    /**
     * Async preflight for mutators that need cross-DO / cross-entity
     * D1 state to make their decision (ADR 0009 Slice 3; ADR 0011
     * §Step 7b.5 for `setWorkspaceSlug`). The single-entity DO has
     * no synchronous SQL access to D1, but `_handlePush` is async —
     * so checks that need D1 (invitation rate limits, identity
     * resolution, slug uniqueness across other workspaces) live
     * HERE, inside the DO, just before the synchronous mutator
     * runs. Previously the preflight lived
     * at the HTTP `/push` boundary and rejected the whole push with
     * a structured 4xx; that wedged Replicache's retry loop on
     * permanent failures (no client-side API drops a pending
     * mutation). Moving preflight into the DO lets us skip-and-ack
     * the failed mutation — the lastMutationID advances, the push
     * succeeds at the HTTP layer, and the failure surfaces over the
     * outcome channel as a typed `{status, reason, message}` payload.
     *
     * Returns:
     *   - `{ ok: true }` to let `handleMutation` run normally.
     *   - `{ ok: false, ... }` so the caller can skip-and-ack and
     *     emit a structured outcome. The status maps onto the
     *     existing `MutationOutcomeStatus` taxonomy (`auth` for
     *     identity / session failures, `gone` for target-missing,
     *     `precondition` for everything else).
     */
    private async runMutationPreflight(
        mutation: MutationV1,
        authorizedAccounts: Readonly<Account[]>,
        authorizedRole: AuthorizationRole
    ): Promise<
        | { ok: true }
        | {
              ok: false;
              status: MutationOutcomeStatus;
              reason: string;
              message: string;
          }
    > {
        const d1 = (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH;
        const sessionAccountIds = authorizedAccounts.map(a => a.id);
        const args = (mutation.args ?? {}) as Record<string, unknown>;

        if (mutation.name === 'mintFromBlank') {
            // Server-authoritative half of the hybrid fork copy (Phase
            // 1b). The client already wrote the Blank's groups/items
            // optimistically (inline, client-chosen ids). Here, before
            // the synchronous mutator commits, read the *real* Blank DO
            // and verify the submitted content faithfully matches it —
            // so `forked_from_id` is authoritative for content-at-birth.
            // On mismatch we skip-and-ack (the optimistic mint rolls
            // back via the outcome channel) rather than silently
            // accepting a list whose lineage is a lie.
            const blankId =
                typeof args.blankId === 'string' ? args.blankId : '';
            if (!blankId) return { ok: true }; // argsSchema will reject

            const env = this.env as { DJIBB_LIST: DurableObjectNamespace };
            const blankStub = env.DJIBB_LIST.get(
                env.DJIBB_LIST.idFromName(blankId)
            ) as unknown as DurableObjectStub<DjibbList>;

            const sigResult = await blankStub.forkSignature();
            if (sigResult.error) {
                return {
                    ok: false,
                    status: 'precondition',
                    reason: 'blank_unreadable',
                    message: `Could not read Blank "${blankId}" to verify the mint.`,
                };
            }
            if (sigResult.data === null) {
                return {
                    ok: false,
                    status: 'gone',
                    reason: 'blank_missing',
                    message: `Blank "${blankId}" was not found; cannot mint from it.`,
                };
            }

            const submittedSig = mintArgsSignature(args);
            // Malformed args: defer to the mutator's argsSchema to reject
            // with a precise error rather than guessing here.
            if (submittedSig === null) return { ok: true };

            if (submittedSig !== sigResult.data) {
                return {
                    ok: false,
                    status: 'precondition',
                    reason: 'blank_content_mismatch',
                    message: `Minted content does not match Blank "${blankId}".`,
                };
            }
            return { ok: true };
        }

        if (mutation.name === 'inviteByIdentity') {
            const kindParsed = InvitationIdentityKindEnum.safeParse(
                args.identity_kind
            );
            if (!kindParsed.success) return { ok: true }; // mutator's argsSchema rejects
            const identity_value =
                typeof args.identity_value === 'string'
                    ? args.identity_value
                    : '';
            const inviter_account_id =
                typeof args.accountId === 'string' ? args.accountId : null;

            // Read the entity's current rules straight from the DO sql.
            // No D1 round-trip for this lookup; the DO is authoritative.
            const entityId = getEntityId(this.sql);
            const entity = entityId
                ? getElementById(this.sql, entityId)
                : null;
            const rules =
                entity && isEntityRow(entity)
                    ? entity.authorization_rules
                    : null;

            const result = await preflightInviteByIdentity(
                {
                    countInvitesByInviterSince: (a, since) =>
                        CountInvitesByInviterSince(d1, a, since),
                    countOutstandingInvitesByInviter: a =>
                        CountOutstandingInvitesByInviter(d1, a),
                    getAccountIdByEmail: async email => {
                        if (!email) return null;
                        const account = await GetAccountByEmail(d1, email);
                        return account?.id ?? null;
                    },
                },
                {
                    inviter_account_id,
                    identity_kind: kindParsed.data,
                    identity_value,
                    authorization_rules: rules,
                    sessionAccountIds,
                    nowSeconds: Math.floor(Date.now() / 1000),
                }
            );
            if (result.ok) return { ok: true };
            return {
                ok: false,
                status: inviteReasonToOutcomeStatus(result.reason),
                reason: result.reason,
                message: result.message,
            };
        }

        if (mutation.name === 'setWorkspaceSlug') {
            // ADR 0011 §Step 7b.5: the preflight is the actual D1
            // write — `tryClaimSlug` runs an atomic guarded UPDATE
            // against the `UNIQUE(type, slug)` index, so by the time
            // the synchronous mutator runs the slug column on the D1
            // catalog has already swapped (or the mutation gets
            // skip-and-ack'd here with a structured outcome). The
            // mutator's role is purely to bump version + time_updated
            // on the DO entity row so the post-commit snapshot emit
            // fires.
            //
            // The role gate has to be replicated here. The
            // synchronous mutator dispatcher (`handleMutation`)
            // checks `requiredRole` AFTER the preflight has already
            // run, so without this guard a non-admin caller could
            // vandalize the slug (the mutator's own write would be
            // rejected but the preflight's D1 UPDATE already
            // committed). Same pattern the invitation preflight uses
            // for its session check.
            if (!OWNER_ROLES.includes(authorizedRole)) {
                return {
                    ok: false,
                    status: 'auth',
                    reason: 'unauthorized_role',
                    message: `Role "${authorizedRole}" cannot change a workspace slug; admin or owner required.`,
                };
            }
            const workspaceId =
                typeof args.workspaceId === 'string' ? args.workspaceId : '';
            const newSlug =
                typeof args.slug === 'string' ? args.slug : '';
            if (!workspaceId || !newSlug) {
                // Malformed args; let the mutator's argsSchema reject.
                return { ok: true };
            }
            const result = await tryClaimSlug(
                d1,
                workspaceId,
                'workspace',
                newSlug,
            );
            if (result.ok) return { ok: true };
            return {
                ok: false,
                status: slugReasonToOutcomeStatus(result.reason),
                reason: result.reason,
                message: result.message,
            };
        }

        if (mutation.name === 'moveList') {
            // ADR 0011 §Phase 5: the cross-entity rule — "actor must be
            // a member of the destination workspace" — can't run in the
            // synchronous DO mutator (no D1 access), so it lives here.
            // The mutator itself still enforces the list-local checks
            // (OWNER_ROLES, well-formed target, target ≠ current).
            const target_workspace_id =
                typeof args.workspace_id === 'string' ? args.workspace_id : '';
            if (!target_workspace_id) {
                // Malformed args; let the mutator's argsSchema reject.
                return { ok: true };
            }
            const actor_account_id =
                typeof args.accountId === 'string' ? args.accountId : null;

            const result = await preflightMoveList(
                {
                    getMembership: (a, w) => GetMembership(d1, a, w),
                    targetWorkspaceExists: async w =>
                        (await GetEntityVersion(d1, w)) !== null,
                },
                {
                    actor_account_id,
                    target_workspace_id,
                    sessionAccountIds,
                }
            );
            if (result.ok) return { ok: true };
            return {
                ok: false,
                status: moveReasonToOutcomeStatus(result.reason),
                reason: result.reason,
                message: result.message,
            };
        }

        if (mutation.name === 'acceptInvitation') {
            const kindParsed = InvitationIdentityKindEnum.safeParse(
                args.identity_kind
            );
            if (!kindParsed.success) return { ok: true };
            const identity_value =
                typeof args.identity_value === 'string'
                    ? args.identity_value
                    : '';
            const acceptor_account_id =
                typeof args.accountId === 'string' ? args.accountId : null;
            const target_id =
                typeof args.listId === 'string' ? args.listId : '';

            const result = await preflightAcceptInvitation(
                {
                    getInvitationFromIndex: (targetId, kind, value) =>
                        GetInvitationFromIndex(d1, {
                            targetId,
                            identity_kind: kind,
                            identity_value: value,
                        }),
                },
                {
                    acceptor_account_id,
                    target_id,
                    identity_kind: kindParsed.data,
                    identity_value,
                    sessionAccounts: authorizedAccounts.map(a => ({
                        id: a.id,
                        email: a.email,
                        email_verified: a.email_verified,
                    })),
                    nowSeconds: Math.floor(Date.now() / 1000),
                }
            );
            if (result.ok) return { ok: true };
            return {
                ok: false,
                status: acceptReasonToOutcomeStatus(result.reason),
                reason: result.reason,
                message: result.message,
            };
        }

        return { ok: true };
    }

    /**
     * Handles a Push request from Replicache by evaluating each of
     * the request's mutations.
     */
    /**
     * Best-effort mutation-log write with the acting credential id (ADR
     * 0022 §5). Ensures the `credential_id` column exists once per DO
     * instance (the additive migration for DOs that predate it) before
     * delegating to {@link setMutation}. Safe to call only once the
     * `mutations` table exists — i.e. from inside the push loop, after the
     * first mutation has lazily initialized the schema.
     */
    private logMutationOutcome(
        envelope: MutationEnvelope,
        bodyArgs: unknown,
        status: MutationStatus,
        authorizedAccounts: Readonly<Account[]>,
        audit: PushAudit
    ) {
        if (!this.mutationsCredentialColumnEnsured) {
            ensureMutationsCredentialColumn(this.sql);
            this.mutationsCredentialColumnEnsured = true;
        }
        setMutation(
            this.sql,
            envelope,
            bodyArgs,
            status,
            audit.credentialId,
            auditAuthor(envelope, authorizedAccounts, audit)
        );
    }

    public handlePush(args: {
        authorizedAccounts: Readonly<Account[]>;
        authorizedRole: AuthorizationRole;
        listId: string;
        pushRequest: PushRequestV1;
        /**
         * The acting issued-credential id (ADR 0022 §5), resolved at the
         * request→Account seam. Request-scoped (same for every mutation in
         * the push) and server-authoritative — clients can't send it.
         * NULL for interactive sessions / anonymous requests.
         */
        actingCredentialId?: string | null;
        /**
         * Audit-log author for mutations with no `accountId` claim (GH
         * #111): the account the request resolved to, or null when that is
         * ambiguous or anonymous. Recorded in `mutations.account_id` only;
         * it never changes who a mutation runs as. Direct-RPC callers omit
         * it (null), which records the envelope's own claim as before.
         */
        resolvedAccountId?: string | null;
        /**
         * `authorizedRole` came from the entity's `default_role` rather than
         * an explicit grant or workspace membership (`resolveRequestActor`).
         * An anonymous push is always at the floor, whatever this says.
         * Direct-RPC callers omit it (false). GH #98 follow-up: drives the
         * floor-appender cap and the narrowed-floor auth ack.
         */
        roleFromDefaultFloor?: boolean;
        /**
         * The request presented a session cookie or `Authorization` header,
         * valid or not (`presentsCredential`). Defaults to TRUE, the safe
         * side: only a caller that positively knows no credential was sent
         * may unlock the narrowed-floor auth ack (ADR 0020 amendment).
         */
        credentialPresented?: boolean;
    }) {
        return tryCatchAsync(this._handlePush(args));
    }

    public async _handlePush({
        authorizedAccounts,
        authorizedRole,
        listId,
        pushRequest,
        actingCredentialId = null,
        resolvedAccountId = null,
        roleFromDefaultFloor = false,
        credentialPresented = true,
    }: {
        authorizedAccounts: Readonly<Account[]>;
        authorizedRole: AuthorizationRole;
        listId: string;
        pushRequest: PushRequestV1;
        actingCredentialId?: string | null;
        resolvedAccountId?: string | null;
        roleFromDefaultFloor?: boolean;
        credentialPresented?: boolean;
    }) {
        const audit: PushAudit = {
            credentialId: actingCredentialId,
            resolvedAccountId,
        };
        // console.log('args:', arguments);

        // let list: List;

        // try {
        //     // HMM instead we just need the next_mutation_id
        //     // so can we just pull that from the mutations table?
        //     const element = getElementById(this.sql, listId);

        //     if (element?.type === 'list') {
        //         list = element;
        //         console.log('`handlePush()` we got a list:', list);
        //     } else {
        //         // TODO: remove log
        //         console.log('WE HAVE NO LIST?!');

        //         // this.dropTables();

        //         throw new UnexpectedError();
        //     }
        // } catch (error) {
        //     // Tables are now initialized in the constructor
        //     // if (
        //     //     error?.toString() ===
        //     //         'Error: no such table: list_elements: SQLITE_ERROR' &&
        //     //     pushRequest.mutations.length > 0 &&
        //     //     pushRequest.mutations[0].id === 1 &&
        //     //     pushRequest.mutations[0].name === 'initList'
        //     // ) {
        //     //     list = this.handleInitList(listId, pushRequest);
        //     // } else
        //     if (error instanceof BadMutationError) {
        //         // TODO: figure out what led us to here, and what needs doing about it.
        //         // Probably need to skip this mutation...? hmm
        //         this.dropTables();
        //         throw error;
        //     } else if (error instanceof DjibbError) {
        //         throw error;
        //     } else {
        //         console.log('unhandled error getting the List itself:', error);
        //         throw error;
        //     }
        // }

        let listVersion = getListVersion(this.sql);

        let replicacheClientGroup;
        try {
            replicacheClientGroup = getReplicacheClientGroupById(
                this.sql,
                pushRequest.clientGroupID
            );
        } catch (error) {
            // TODO: update the logic below, probably dont need it?
            // if (
            //     error?.toString() ===
            //     'Error: no such table: replicache_client_groups: SQLITE_ERROR'
            // ) {
            //     this.dropTables();
            // }
            console.log(
                `\`handlePush()\` unexpected error getting replicacheClientGroup "${pushRequest.clientGroupID}":`,
                error
            );

            throw new UnexpectedError();
        }

        if (!replicacheClientGroup) {
            console.log(
                `\`handlePush()\` no Client Group found for ID "${pushRequest.clientGroupID}"`
            );

            replicacheClientGroup = {
                accountId: null,
                clients: [],
                id: pushRequest.clientGroupID,
            };
        }

        console.log(
            `begin processing ${pushRequest.mutations.length} mutations`
        );


        // What this push's committed mutations imply for the post-commit
        // tail — the entity-snapshot emit (ADR 0003), the workspace
        // cascade + hard-delete clock (ADR 0008), and the invitation /
        // ownership notifications (ADR 0009, ADR 0011). Accumulated by a
        // pure fold in `./postCommit` (ADR 0026 series 3) so the loop
        // below keeps only its Replicache bookkeeping; the trigger rules
        // themselves live next to the tails they feed.
        let intent = emptyPostCommitIntent();

        // Skip-and-ack refusals, returned to callers that opt in via the
        // `X-Djibb-Push-Outcomes` header (see `list/fetch.ts`). Replicache's
        // own pusher never opts in and keeps the empty-body 200 it expects.
        const refusals: PushMutationRefusal[] = [];

        for (let i = 0; i < pushRequest.mutations.length; i++) {
            const mutation = pushRequest.mutations[i];

            // Could move the parsing from handleMutation up to here, but...
            if (!mutation) throw new BadMutationError();

            console.log(
                `processing mutation #${i + 1}: ${mutation.name} next mutation: ${pushRequest.mutations?.[i + 1]?.name || 'NULL'}`
            );

            // Pull the ReplicacheClient for this mutation's Client ID.
            // Initialize it, if needed. We'll persist it later.
            let replicacheClient = replicacheClientGroup.clients.find(
                client => client.id === mutation.clientID
            );

            if (!replicacheClient) {
                console.log(
                    `\`handlePush()\` ReplicacheClient not found for "${mutation.clientID}". Initializing! (btw, mutation.id is ${mutation.id}.)`
                );

                replicacheClient = {
                    id: mutation.clientID,
                    // Default to 0. I think that should be fine... There's a
                    // possibility we should default to the `mutation.id`, but
                    // I don't know enough. Leave it like this for now.
                    lastMutationId: 0,
                    lastModifiedVersion: 0,
                };

                // Should we set `replicacheClient` into `replicacheClientGroup.clients` here...?
                replicacheClientGroup.clients.push(replicacheClient);
            }

            // Each mutation is created by a ReplicacheClient. We want
            // to ensure we process each mutation in order, just like
            // they happened on the Client. Replicache helps us do
            // just that by assigning each Mutation an ID on the frontend.
            // The ID is a number that is incremented for each Mutation,
            // just like an auto-increment column in SQL.
            //
            // On the backend, we track the last Mutation ID each
            // ReplicacheClient we've processed. That way, we can check
            // that each Mutation we're about to process is the right
            // one, and not one out of order. Move in sync!
            //
            // Calculate the expected Mutation ID for this Client by
            // simply adding 1 to the last known ID.
            const expectedMutationId = replicacheClient.lastMutationId + 1;

            // A lost reply can cause a one-shot client to send the same
            // push again. Replay its refusal without repeating side effects
            // or rewinding the cursor for older mutations in the batch.
            if (mutation.id < expectedMutationId) {
                if (replicacheClient.lastRefusal?.mutationId === mutation.id) {
                    refusals.push(replicacheClient.lastRefusal);
                }
                continue;
            }

            // `nextVersion` is the list version that this mutation
            // will produce if it succeeds. It's independent of the
            // per-client mutation ID.
            const nextVersion = listVersion + 1;

            // Async preflight for mutators that depend on D1 state
            // (invitation-family per ADR 0009 Slice 3, setWorkspaceSlug
            // per ADR 0011 §Step 7b.5). On failure: skip-and-ack the
            // mutation, emit a structured outcome with the reason
            // string + human-readable message, persist a 'skipped'
            // log row, and continue. The lastMutationID advances so
            // Replicache stops retrying; the failure surfaces over
            // the outcome channel rather than as a wedged push.
            if (
                expectedMutationId === mutation.id &&
                PREFLIGHTED_MUTATORS.has(mutation.name)
            ) {
                const preflight = await this.runMutationPreflight(
                    mutation,
                    authorizedAccounts,
                    authorizedRole
                );
                if (!preflight.ok) {
                    this.emitMutationOutcome(
                        mutation.clientID,
                        mutation.id,
                        preflight.status,
                        {
                            reason: preflight.reason,
                            message: preflight.message,
                        }
                    );
                    // Persist a skipped envelope so the mutation log
                    // captures the rejection (same posture as
                    // `handleMutation`'s skipped path). Best-effort.
                    const envelopeResult = parseMutationEnvelope(mutation);
                    if (envelopeResult.ok) {
                        const { envelope, rawBody } = envelopeResult.mutation;
                        try {
                            this.logMutationOutcome(
                                envelope,
                                rawBody,
                                'skipped',
                                authorizedAccounts,
                                audit
                            );
                        } catch (error) {
                            console.log(
                                '`_handlePush()` preflight skip setMutation log error:',
                                error?.toString()
                            );
                        }
                    }
                    // Advance lastMutationID just like `handleMutation`
                    // does for skipped/unauthorized envelopes — without
                    // this, Replicache would retry the push forever.
                    replicacheClient.lastMutationId = mutation.id;
                    replicacheClient.lastModifiedVersion = listVersion;
                    replicacheClient.lastRefusal = {
                        mutationId: mutation.id,
                        status: preflight.status,
                        reason: preflight.reason,
                        message: preflight.message,
                    };
                    refusals.push(replicacheClient.lastRefusal);
                    console.log({
                        ackedMutationId: mutation.id,
                        didMutate: false,
                        listVersion,
                        preflightReason: preflight.reason,
                    });
                    continue;
                }
            }

            const { ackedMutationId, didMutate, refusal } = this.handleMutation(
                authorizedAccounts,
                authorizedRole,
                expectedMutationId,
                mutation,
                nextVersion,
                audit,
                roleFromDefaultFloor,
                credentialPresented
            );

            if (didMutate) {
                listVersion = nextVersion;
                // Every trigger rule (which mutators dirty the snapshot,
                // what arms the hard-delete clock, which args become an
                // invite email) lives in the fold. `didMutate` is the gate:
                // a skipped / stale / unauthorized mutation must never fire
                // an email or arm a clock.
                intent = foldCommittedMutation(intent, mutation, listId);
            }
            // Only ever forward. An id from the past is one the client sent
            // again: going back to it would run what followed it a second
            // time, and leave this client's next mutation reading as from
            // the future, refused for good.
            if (
                ackedMutationId !== null &&
                ackedMutationId > replicacheClient.lastMutationId
            ) {
                replicacheClient.lastMutationId = ackedMutationId;
                replicacheClient.lastRefusal = refusal;
                replicacheClient.lastModifiedVersion = listVersion;
            }
            if (refusal) refusals.push(refusal);
            console.log({ ackedMutationId, didMutate, listVersion });
        }

        // Save the Replicache Client Group.
        setReplicacheClientGroup(this.sql, replicacheClientGroup);

        setListVersion(this.sql, listVersion);

        // Emit current entity snapshot to the D1 read index (ADR 0003).
        // Synchronous on the request: the worker's middleware reads D1
        // for auth on subsequent requests, so the next round-trip needs
        // D1 to be caught up. The push path is fire-and-pray on failure
        // — the DO is already committed and authoritative, and the
        // reconciliation alarm (ADR 0007) repairs persistent drift.
        // We catch here rather than letting the throw mark the push
        // failed, since a successful mutation should still ack to the
        // client even if its D1 projection lagged.
        if (intent.entityMetadataMutated) {
            try {
                await this.emitEntitySnapshot(listId);
            } catch (error) {
                console.error(
                    `\`emitEntitySnapshot()\` D1 emit failed for "${listId}":`,
                    error
                );
            }
        }

        // Post-commit invitation/ownership tail (ADR 0009, ADR 0011
        // §Decision C), extracted to `./notifications` (ADR 0026 series
        // 2). Folds, in order: MarkInvitationsAccepted (BEFORE the
        // reconciler's diff so accepted rows aren't misread as revoked),
        // the invitations-index reconcile, the invite emails, and the
        // ownership-transfer emails. Runs AFTER `emitEntitySnapshot`
        // above. All effects are fire-and-pray / best-effort — the DO is
        // authoritative and the reconciliation alarm (ADR 0007) repairs
        // drift.
        await applyInvitationPostCommit(
            {
                sql: this.sql,
                d1: (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH,
                env: this.env as Bindings,
                authorizedAccounts,
                // Keep the notification emails off the push's critical path
                // — the ack should not wait on an outbound send (plus its
                // retry backoff). `waitUntil` keeps the DO alive until they
                // settle after the response.
                waitUntil: promise => this.ctx.waitUntil(promise),
            },
            invitationFlags(intent, listId)
        );

        // ADR 0008 workspace post-commit tail (§Step 10a/10b/10c),
        // extracted to `workspace/cascade.ts` (ADR 0026 series 1). Folds
        // the cascade-archive/restore triggers, the startFresh personal-
        // workspace mint, and the hard-delete clock arm/clear. Runs AFTER
        // `emitEntitySnapshot` so the workspace's own `time_deleted` is in
        // the catalog before any child sweep begins. The mint is injected
        // (the DO owns the DJIBB_LIST binding + Account shaping); every
        // block swallows its own failure so a scheduling blip doesn't fail
        // the already-committed push.
        await applyWorkspacePostCommit(
            {
                scheduler: this.alarmScheduler,
                hardDeleteDelayMs: DjibbList.HARD_DELETE_DELAY_MS,
                mintPersonalWorkspace: async (actor) => {
                    await mintPersonalWorkspaceEntity(
                        (this.env as Bindings).DJIBB_LIST,
                        {
                            id: actor.accountId,
                            display_name: actor.displayName,
                        } as Account
                    );
                },
            },
            workspaceFlags(intent, listId)
        );

        // Destructive-action notification (ADR 0023 §2, issue #18). When
        // this push *directly* armed the clock — an `archiveList`/
        // `startFresh` on this entity, not undone in the same push — email
        // the owner a heads-up with the restore link and the hard-purge
        // deadline, so an unattended client's silent destroy doesn't lapse
        // unnoticed. Gated on `harddeleteDirect` so a workspace archive's
        // cascade sweep (which pushes `cascadeArchiveList` into each child
        // DO — see `workspace/cascade.ts`) does NOT fan out one email per
        // swept child. Owner-only, best-effort, detached via `ctx.waitUntil`
        // (same as the emails above) so the ack never waits on a send.
        // Because the arm signal is captured post-commit, this fires the
        // same regardless of how the push was authed — token or session.
        await applyDestructiveNotification(
            {
                sql: this.sql,
                env: this.env as Bindings,
                waitUntil: promise => this.ctx.waitUntil(promise),
            },
            {
                entityId: listId,
                armed:
                    intent.harddelete === 'arm' && intent.harddeleteDirect,
                recoverableUntil: Date.now() + DjibbList.HARD_DELETE_DELAY_MS,
            }
        );

        // Bootstrap the reconciliation alarm per ADR 0007. Idempotent;
        // ensureReconcileAlarm() no-ops when an alarm is already
        // scheduled. Runs on every push so a DO that came up before
        // ADR 0007 (or one whose alarm storage was cleared by a
        // migration) picks the schedule back up on its next touch.
        await this.ensureReconcileAlarm();

        this.poke();

        // Replicache itself ignores the push response body — the worker only
        // serializes this for callers that opted in with the
        // `X-Djibb-Push-Outcomes` header (see `list/fetch.ts`). Flat and
        // primitive-only so it survives the DO RPC boundary.
        return { refusals };
    }

    /**
     * This must handle its own errors, because we will skip any failed
     * mutations yet log them still, otherwise Replicache will continue
     * to send the mutation.
     */
    handleMutation(
        authorizedAccounts: Readonly<Account[]>,
        authorizedRole: AuthorizationRole,
        expectedMutationId: number,
        mutation: MutationV1,
        nextVersion: number,
        audit: PushAudit = NO_PUSH_AUDIT,
        roleFromDefaultFloor = false,
        credentialPresented = true
    ): {
        ackedMutationId: number | null;
        didMutate: boolean;
        refusal?: PushMutationRefusal;
    } {
        // Replays have already been handled by the caller.
        if (expectedMutationId !== mutation.id) {
            console.log(
                `Mutation from the future! Expected "${expectedMutationId}" Got "${mutation.id}"`
            );
            return {
                ackedMutationId: null,
                didMutate: false,
            };
        }

        // Parse the wire envelope first so envelope-level checks
        // (cross-account auth, log persistence) read from a typed
        // shape instead of re-fishing fields out of `mutation.args`.
        const envelopeResult = parseMutationEnvelope(mutation);
        if (!envelopeResult.ok) {
            console.log(
                `\`handleMutation()\` envelope parse failed: ${envelopeResult.reason}`
            );
            // Skip-and-ack: malformed envelopes can't be replayed
            // usefully, and not acking would wedge the client.
            return { ackedMutationId: mutation.id, didMutate: false };
        }
        const { envelope, rawBody } = envelopeResult.mutation;

        // Cross-account check: a mutation may claim an `accountId`
        // (for offline / multi-account flows). If it does, that account
        // must be one the session is signed in as. Envelope-level
        // concern, handled before execute. The claim is also the audit
        // author; an unclaimed mutation is logged under the request's
        // resolved account instead (`auditAuthor`, GH #111).
        if (
            envelope.accountId &&
            !authorizedAccounts.some(a => a.id === envelope.accountId)
        ) {
            throw new UnauthorizedError(`${envelope.id} not authorized`);
        }

        // Terminal-mutator client gate (ADR 0023 §4 / issue #17). A
        // terminal mutator (`isTerminal` — currently `transferOwnership`)
        // is irreversible and non-consensual; until step-up auth ships it
        // must not be reachable by a non-interactive client. The acting
        // credential id distinguishes them: it is set only when the actor
        // is an issued bearer credential (CLI, future email-LLM/agent),
        // and `null` for interactive sessions and anonymous requests. So
        // a bearer-credential caller is refused here while a human in the
        // web app is unaffected. Permanent denial: emit `auth` and
        // skip-and-ack (ADR 0020) rather than throw, so a retrying client
        // can't wedge its push.
        if (audit.credentialId !== null && isTerminal(envelope.name)) {
            this.emitMutationOutcome(envelope.clientID, envelope.id, 'auth');
            try {
                this.logMutationOutcome(
                    envelope,
                    rawBody,
                    'skipped',
                    authorizedAccounts,
                    audit
                );
            } catch (error) {
                console.log(
                    '`handleMutation()` terminal-guard skip setMutation log error:',
                    error?.toString()
                );
            }
            return {
                ackedMutationId: mutation.id,
                didMutate: false,
                refusal: {
                    mutationId: envelope.id,
                    status: 'auth',
                    reason: 'terminal_mutator_requires_interactive_client',
                },
            };
        }

        // An anonymous request has no account to hold a grant, so its role
        // is always the entity's `default_role`.
        const atDefaultFloor =
            roleFromDefaultFloor || authorizedAccounts.length === 0;

        let mutationStatus: MutationStatus = 'unknown';
        // Set by the append-cap branch below: a refused append must not
        // write a mutation-log row (see the comment there).
        let suppressMutationLog = false;
        // The skip-and-ack fact, surfaced to opt-in (non-interactive)
        // callers via the `/push` response body. Interactive clients read
        // the same fact off the `mutation_outcome` websocket frame.
        let refusal: PushMutationRefusal | undefined;

        try {
            // Count the rows the mutator actually changes (an UPDATE that
            // matched nothing counts 0), for the write-contract check below.
            const counting = countingSqlStorage(this.sql);
            let result = executeServerMutation(envelopeResult.mutation, {
                store: createSqlStorageEntityStore(counting.sql),
                role: authorizedRole,
                nextVersion,
                // Privileged-write gate: only an EXPLICIT operator claim
                // from a session that holds the operator account. Never
                // inferred from the request's resolved account (GH #111),
                // so a null claim is never the operator. (The cross-account
                // check above already refused an unheld claim; the `some`
                // keeps the gate self-evidently safe on its own.)
                isOperator:
                    envelope.accountId === OPERATOR_ACCOUNT_ID &&
                    authorizedAccounts.some(
                        a => a.id === OPERATOR_ACCOUNT_ID
                    ),
                roleFromDefaultFloor: atDefaultFloor,
            });

            // Write contract (#163): any outcome other than `applied` means
            // "wrote nothing", so it rolls the version back and skips the
            // post-commit fold. A mutator that wrote rows and then reported
            // a no-op or refusal would leave a write at a version that gets
            // reused. The rows are already written, so commit it as applied
            // (consistent data, fold runs) and log the bug loudly.
            // `test/setup.ts` fails any test that logs this tag.
            const rowsChanged = counting.rowsChanged();
            const declared = result.ok ? result.outcome : result.status;
            if (rowsChanged > 0 && declared !== 'applied') {
                console.error(
                    `${MUTATOR_CONTRACT_LOG_TAG} "${envelope.name}" changed ${rowsChanged} row(s) then returned "${declared}"; committed as applied`
                );
                result = { ok: true, status: 'succeeded', outcome: 'applied' };
            }

            if (result.ok) {
                // Only an `applied` outcome changed anything. A `stale` or
                // `gone` no-op is `skipped`: no version bump, no
                // post-commit fold, and the audit row says so (GH #163).
                mutationStatus =
                    result.outcome === 'applied' ? 'succeeded' : 'skipped';
                // Surface failure outcomes (CAS-stale, target-gone)
                // over the per-mutation outcome channel so the client's
                // undo runtime (B.2) can update its toast / abort
                // pending retry. Successes are implicit — no emit.
                if (result.outcome !== 'applied') {
                    this.emitMutationOutcome(
                        envelope.clientID,
                        envelope.id,
                        result.outcome
                    );
                }
            } else if (result.status === 'unauthorized') {
                console.log(
                    `\`handleMutation()\` unauthorized: ${result.reason}`
                );
                // The role gate denied this mutation. How we respond turns
                // on whether the denial is PERMANENT or may be TRANSIENT
                // (an expired session). Full rationale + rejected
                // alternatives: ADR 0020.
                //
                // Permanent when the actor is authenticated (below), or
                // when a request that presented NO credential at all is
                // denied by a narrowed-writer floor (`checker`/`submitter`
                // as the entity's `default_role`, GH #98 follow-up). That
                // floor is deliberate: the owner let strangers check off
                // or append and nothing more, so a rename/edit/archive/
                // reorder from a credential-free visitor will never
                // succeed, and throwing would jam their queue with every
                // later allowed check-off stuck behind it.
                //
                // It must not catch ADR 0020's case. An expired/revoked
                // session cookie or bearer token resolves to the same
                // empty `authorizedAccounts`, and an `accountId: null`
                // envelope doesn't rule it out (oneshot/CLI/off-domain
                // clients send null; djibb.com does before its session
                // loads). So the discriminator is `credentialPresented`,
                // set at the HTTP seam from the raw request: any session
                // cookie (even blank, which is what the worker sets after
                // rejecting one) or any `Authorization` header keeps the
                // throw. Floors that grant no write at all (`restricted`,
                // `viewer`) keep it too.
                const deniedByNarrowedFloor =
                    !credentialPresented &&
                    authorizedAccounts.length === 0 &&
                    envelope.accountId === null &&
                    NARROW_WRITE_ROLES.includes(authorizedRole);
                if (authorizedAccounts.length > 0 || deniedByNarrowedFloor) {
                    // Authenticated actor whose role genuinely can't run
                    // this mutation (e.g. a signed-in viewer, or an editor
                    // whose access was revoked while offline), or a
                    // credential-free visitor above a narrowed floor.
                    // PERMANENT:
                    // emit `auth` for the undo runtime's toast, then
                    // skip-and-ack — advance lastMutationID, write no rows.
                    // Replicache reconciles on the next pull (the optimistic
                    // write rolls back) instead of wedging the push in an
                    // infinite 403 retry. The write gate already rejected
                    // the change; acking only says "processed, no effect,"
                    // never "applied."
                    this.emitMutationOutcome(
                        envelope.clientID,
                        envelope.id,
                        'auth'
                    );
                    mutationStatus = 'skipped';
                    refusal = {
                        mutationId: envelope.id,
                        status: 'auth',
                        reason: result.reason,
                    };
                } else {
                    // Unauthenticated request (no session — `HandleSession`
                    // blanks an expired/invalid cookie to null rather than
                    // throwing). This can be an OWNER whose token expired
                    // while editing offline; their role resolves to the
                    // entity's `default_role` (`restricted` on an owned
                    // list) and the gate denies. Skip-and-ack here would
                    // silently DISCARD real offline edits. Throw instead:
                    // Replicache keeps the mutation pending and retries, so
                    // once the user re-authenticates (fresh cookie) the very
                    // same push lands with no data loss. The genuinely-
                    // anonymous doomed-init case (homepage example Blank) is
                    // prevented client-side (skipClientInit gated on
                    // `?new=1`), so it never reaches here to wedge the loop.
                    // Credential-free denials by a narrowed floor are
                    // acked above, not thrown.
                    this.emitMutationOutcome(
                        envelope.clientID,
                        envelope.id,
                        'auth'
                    );
                    throw new UnauthorizedError(result.reason);
                }
            } else if (result.status === 'refused') {
                // The mutator refused for good (an `auth` or `precondition`
                // the caller can't fix by re-reading, e.g. an admin
                // touching the owner, or removing the last owner). Report it
                // with its reason code and skip-and-ack: advance
                // lastMutationID, write no rows. Only `stale` is retryable.
                console.log(
                    `\`handleMutation()\` refused "${envelope.name}": ${result.outcome}/${result.reason}`
                );
                this.emitMutationOutcome(
                    envelope.clientID,
                    envelope.id,
                    result.outcome,
                    { reason: result.reason }
                );
                mutationStatus = 'skipped';
                refusal = {
                    mutationId: envelope.id,
                    status: result.outcome,
                    reason: result.reason,
                };
            } else {
                console.log(
                    `\`handleMutation()\` skipped "${envelope.name}": ${result.reason}`
                );
                mutationStatus = 'skipped';
                refusal = {
                    mutationId: envelope.id,
                    status: 'skipped',
                    reason: result.reason,
                };
            }
        } catch (error) {
            console.error(
                `\`handleMutation()\` error executing "${envelope.name}":`,
                error
            );

            if (error instanceof UnauthorizedError) {
                throw error;
            } else if (error instanceof AppendLimitError) {
                // Structural cap refusal (ADR 0021 append-volume / GH #66):
                // the mutator rejected because the entity is at its item
                // ceiling for open (`submitter`) submissions. This is
                // permanent for this push — surface it over the outcome
                // channel as `precondition` (the taxonomy's "outstanding-cap"
                // status; see websocket/constants.ts) so the client rolls the
                // optimistic add back with a reason, then skip-and-ack below
                // (advance lastMutationID, write no rows) so Replicache's
                // pusher doesn't wedge on a retried 4xx. `append_limit` is the
                // structured reason code the client keys its copy off — keyed
                // to this specific subclass, so a future mutator throwing a
                // plain `FailedPreconditionError` isn't mislabeled as a cap.
                this.emitMutationOutcome(
                    envelope.clientID,
                    envelope.id,
                    'precondition',
                    { reason: 'append_limit', message: error.message }
                );
                mutationStatus = 'skipped';
                refusal = {
                    mutationId: envelope.id,
                    status: 'precondition',
                    reason: 'append_limit',
                    message: error.message,
                };
                // Do NOT log this one. The shared tail below writes a
                // `mutations` row carrying the full serialized args, and
                // nothing prunes that table — so logging a refusal would
                // leave the exact storage-growth vector the cap exists to
                // close: a submitter looping over-cap appends would still
                // grow the DO by one full-payload row per attempt, forever.
                // A refused append changed nothing about the entity, so
                // there is no audit fact to record.
                suppressMutationLog = true;
            } else if (error instanceof SingleOwnerInvariantError) {
                // The mutation's post-image would leave two owners (GH
                // #162). Permanent for this push, so refuse it as
                // `precondition` with the `single_owner` reason and
                // skip-and-ack (advance lastMutationID, write no rows).
                // The mutators assert before writing, so nothing was
                // applied. Unlike the append cap this one is logged: only
                // admins/owners can reach it, so it's an audit fact, not
                // a growth vector. No `message`: it's developer-only
                // (#161) and the invariant text can name other accounts.
                this.emitMutationOutcome(
                    envelope.clientID,
                    envelope.id,
                    'precondition',
                    { reason: 'single_owner' }
                );
                mutationStatus = 'skipped';
                refusal = {
                    mutationId: envelope.id,
                    status: 'precondition',
                    reason: 'single_owner',
                };
            } else if (error instanceof CorruptRulesError) {
                // The STORED rules already break the single-owner
                // invariant: server-side corruption, not a client mistake.
                // A 500 would wedge the push queue forever, so skip-and-ack
                // with `corrupt_rules`, and log loudly with the entity id
                // so it shows up and can be repaired by hand.
                let entityId = '(unknown entity)';
                try {
                    entityId = getEntityId(this.sql) ?? entityId;
                } catch {
                    // keep the placeholder; the log still fires
                }
                console.error(
                    `corrupt authorization_rules on ${entityId} (mutation "${envelope.name}"): ${error.message}`
                );
                this.emitMutationOutcome(
                    envelope.clientID,
                    envelope.id,
                    'precondition',
                    { reason: 'corrupt_rules' }
                );
                mutationStatus = 'skipped';
                refusal = {
                    mutationId: envelope.id,
                    status: 'precondition',
                    reason: 'corrupt_rules',
                };
            } else if (error instanceof DjibbError) {
                mutationStatus = 'skipped';
            } else {
                mutationStatus = 'error';
                throw new UnexpectedError();
            }
        }

        // Server-internal (`system`) pushes are not a Replicache queue:
        // nothing wedges behind them, and their callers (the purge sweep,
        // the workspace cascades) reuse a deterministic clientID + mutation
        // id on retry. Skip-and-acking a refusal here would advance
        // lastMutationID, so the retry is acked as already-processed and
        // the caller counts a refused write as done (e.g. a purge scrubbing
        // an account the DO still lists as owner). Fail the push instead;
        // nothing is acked or logged and the caller retries.
        if (refusal && authorizedRole === 'system') {
            throw new UnexpectedError(
                `system mutation "${envelope.name}" refused: ${refusal.status}/${refusal.reason ?? ''}`
            );
        }

        // Best-effort log of skipped/succeeded mutations. Envelope
        // fields land in their dedicated columns; only the body is
        // serialized into `args`.
        if (
            !suppressMutationLog &&
            (mutationStatus === 'succeeded' || mutationStatus === 'skipped')
        ) {
            try {
                this.logMutationOutcome(
                    envelope,
                    rawBody,
                    mutationStatus,
                    authorizedAccounts,
                    audit
                );
            } catch (error) {
                console.log(
                    '`handleMutation()` setMutation log error:',
                    error?.toString()
                );
            }
        }

        return {
            ackedMutationId: mutation.id,
            didMutate: mutationStatus === 'succeeded',
            refusal,
        };
    }

    public fetch(request: Request) {
        // TODO: not sure this works with the new Hono routing?
        if (request.method === 'GET' && request.url.includes('websocket')) {
            return this.handleWebSocket(request);
        }

        return new Response('invalid Durable Object fetch request', {
            status: 400,
        });
    }

    /**
     * Handles requests for initiating a websocket connection.
     *
     * Calling `acceptWebSocket()` informs the runtime that this WebSocket
     * is to begin terminating request within the Durable Object. It has
     * the effect of "accepting" the connection, and allowing the
     * WebSocket to send and receive messages. Unlike `ws.accept()`,
     * `ctx.acceptWebSocket(ws)` informs the Workers Runtime that the
     * WebSocket is "hibernatable", so the runtime does not need to pin
     * this Durable Object to memory while the connection is open. During
     * periods of inactivity, the Durable Object can be evicted from
     * memory, but the WebSocket connection will remain open. If at some
     * later point the WebSocket receives a message, the runtime will
     * recreate the Durable Object (run the `constructor`) and deliver
     * the message to the appropriate handler.
     * @see https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/
     */
    public async handleWebSocket(request: Request): Promise<Response> {
        // Requests to the websocket endpoint should be an "upgrade"
        // request. Check for the corresponding header.
        const headerUpgrade = request.headers.get('Upgrade');
        if (headerUpgrade !== 'websocket') {
            console.log('missing websocket upgrade header!');

            return new Response(
                'Expected request header `Upgrade: websocket`.',
                { status: 426 }
            );
        }

        // Get the client's security key, which is an important part of
        // the WebSocket handshake.
        const headerSecWebSocketKey = request.headers
            .get('Sec-WebSocket-Key')
            ?.trim();

        // Prevent abuse by giving us a SUPER long key to process.
        // I think the general key length is 24.
        const MAX_LENGTH_SEC_KEY = 30;

        if (
            !headerSecWebSocketKey ||
            headerSecWebSocketKey.length > MAX_LENGTH_SEC_KEY
        ) {
            return new Response(
                'Expected request header `Sec-WebSocket-Key`.',
                { status: 400 }
            );
        }

        // Per-entity open-socket ceiling; see MAX_OPEN_SOCKETS_PER_ENTITY.
        // Refuse the newcomer rather than evict an existing socket, so a
        // flood can't cycle live clients off the DO.
        if (this.ctx.getWebSockets().length >= MAX_OPEN_SOCKETS_PER_ENTITY) {
            return new Response('Too many open sockets for this entity.', {
                status: 503,
                headers: { 'Retry-After': '60' },
            });
        }

        // The Websocket standard requires that the WebSocket server
        // jump through some security hoops to help ensure that the
        // client has made a request to a good WebSocket server, which
        // would of course have the below GUID, and know to append that
        // GUID to the request's `Sec-WebSocket-Key` header.
        //
        // It seems this part of the handshake helps prevent cached
        // responses to a WebSocket request, while also demonstrating
        // that the server knows a thing or two about WebSockets.
        const WEB_SOCKET_SECURITY_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

        // Concatenate the request's key with the GUID, then encode it
        // for hashing (also called calculating a "digest").
        const combinedKeyEncoded = new TextEncoder().encode(
            headerSecWebSocketKey + WEB_SOCKET_SECURITY_GUID
        );

        const hashedBuffer = await crypto.subtle.digest(
            'SHA-1',
            combinedKeyEncoded
        );

        // Convert the Array Buffer to a Base64-encoded string.
        // https://stackoverflow.com/questions/9267899/arraybuffer-to-base64-encoded-string
        let binary = '';
        const bytes = new Uint8Array(hashedBuffer);
        for (const byte of bytes) {
            binary += String.fromCharCode(byte);
        }
        const wsAcceptKey = btoa(binary);

        // Create the two ends of a WebSocket connection.
        const webSocketPair = new WebSocketPair();
        const [client, server] = Object.values(webSocketPair);

        if (!server) {
            throw new UnexpectedError('bad server from WebSocketPair');
        }

        // Read `?c=<clientID>` to tag this socket at accept time. Per
        // ADR 0006, the tag is what `getWebSockets(clientID)` keys
        // off when emitting per-mutation outcomes. Untagged upgrades
        // are accepted (graceful-deploy invariant) — old clients
        // that don't supply `c` keep working for poke broadcasts;
        // they just don't receive outcomes.
        const url = new URL(request.url);
        const clientID = url.searchParams.get(WS_QUERY_CLIENT_ID);
        if (clientID && clientID.length > 0 && clientID.length <= 128) {
            this.ctx.acceptWebSocket(server, [clientID]);
        } else {
            this.ctx.acceptWebSocket(server);
        }

        return new Response(null, {
            headers: {
                'Sec-WebSocket-Accept': wsAcceptKey,
            },
            status: 101,
            webSocket: client,
        });
    }

    /**
     * Emit a snapshot of the entity row to the D1 catalog read index.
     * Per ADR 0003 the DO is the single writer for entity metadata; D1
     * is a derived projection. The emit is current-state UPSERT, not a
     * diff event — the catalog only needs latest state. When the event
     * bus arrives this becomes one subscriber on a fan-out.
     *
     * Throws on D1 emit failure so callers can decide how to react —
     * the push-path caller logs and moves on (fire-and-pray; the DO
     * is already committed, the alarm sweeper will catch persistent
     * drift), while the alarm-path caller lets the throw bubble to
     * its retry-backoff handler. Previously this method swallowed
     * the error itself, which silently masked emit failures from the
     * alarm path's retry logic (ADR 0007).
     *
     * The "entity row missing in this DO's own sql" branch is a
     * separate concern: it's an invariant violation, not a transient
     * fault, so retry would not help. Logged-and-returned, not
     * thrown.
     */
    /**
     * Count the membership rows in D1 for this entity. Used by the
     * alarm to detect the "snapshot emit succeeded but membership emit
     * failed" gap (ADR 0011 §Step 7). Returns 0 on read failure — the
     * comparison upstream will treat that as drift and re-emit, which
     * is the recoverable posture.
     */
    private async countD1Memberships(entityId: string): Promise<number> {
        try {
            return await CountMembershipsForEntity(
                (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH,
                entityId
            );
        } catch (error) {
            console.warn(
                `\`countD1Memberships()\` read failed for "${entityId}":`,
                error
            );
            return 0;
        }
    }

    private async emitEntitySnapshot(entityId: string): Promise<void> {
        const entity = getElementById(this.sql, entityId);
        if (!entity || !isEntityRow(entity)) {
            console.warn(
                `\`emitEntitySnapshot()\` no entity row for "${entityId}"`
            );
            return;
        }

        const d1 = (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH;
        const timeUpdated = Math.floor(entity.time_updated.getTime() / 1000);
        await EmitEntitySnapshotToCatalog(d1, {
            id: entity.id,
            workspace_id: entity.workspace_id,
            type: entity.type,
            name: entity.name,
            description: entity.description ?? null,
            forked_from_id: entity.forked_from_id,
            meta: entity.meta,
            // ADR 0011 §Step 7b.5: slug is optional on the DO entity
            // row (lists/templates currently leave it unset); the
            // projection writer defaults to the id suffix when absent.
            slug: (entity as { slug?: string }).slug,
            slot: entity.slot,
            // ADR 0008 / ADR 0011 §Step 10a.4a: cascade_source lives
            // on the DO row alongside time_deleted; the row is
            // authoritative and the snapshot just mirrors it.
            cascade_source:
                (entity as { cascade_source?: string | null })
                    .cascade_source ?? null,
            authorization_rules: entity.authorization_rules,
            time_created: Math.floor(entity.time_created.getTime() / 1000),
            time_updated: timeUpdated,
            time_deleted: entity.time_deleted
                ? Math.floor(entity.time_deleted.getTime() / 1000)
                : null,
            version: entity.version,
        });

        // ADR 0011 §Step 7: emit the membership projection alongside
        // the entity snapshot. Same fire-and-pray posture — failure is
        // logged by the caller and recovered by the next emit / the
        // reconciliation sweeper. Cheap to over-emit: even mutators
        // that don't touch `authorization_rules` re-publish the same
        // membership rows.
        await EmitEntityMembershipsToCatalog(d1, {
            entityId: entity.id,
            authorizedAccounts: entity.authorization_rules.authorized_accounts,
            timeUpdated,
        });
    }

    /**
     * Reconciliation cadence per ADR 0007. The healthy interval is
     * 24h — the synchronous post-commit emit handles freshness, so
     * the alarm only buys recovery time after a missed emit. The
     * retry path uses exponential backoff from 5min and caps at the
     * healthy interval, so a partial-D1 outage doesn't quietly
     * stockpile retry attempts.
     *
     * Exposed as static so tests can reference them without
     * instantiating the DO.
     */
    static readonly RECONCILE_HEALTHY_MS = 24 * 60 * 60 * 1000;
    static readonly RECONCILE_RETRY_INITIAL_MS = 5 * 60 * 1000;
    /**
     * Version-lag threshold for the Replicache client-table GC folded
     * into reconcile (GH #35). A client whose `last_modified_version` is
     * more than this many versions behind the list's current version is
     * reaped along with any client group it empties. Set it comfortably
     * above the max plausible idle-then-return window for a real editor:
     * reaping a non-reserved client that later returns re-opens the
     * double-apply risk (see `garbageCollectReplicacheClients`), so this
     * threshold is the only guard for the non-reserved class — a tune
     * knob, not a proof of safety. A starting value like the rate-limit
     * caps. `static` so tests can drive it down without faking versions.
     */
    static REPLICACHE_CLIENT_GC_MAX_VERSION_LAG = 1000;
    /** Storage key holding the next retry interval (ms) after a
     *  failed alarm-driven emit. Absent ⇒ last run succeeded. */
    static readonly RECONCILE_RETRY_KEY = 'reconcile:nextRetryMs';

    // ADR 0011 §Step 10a.2 / ADR 0008 §"Hard-delete: per-DO
    // self-destruct via the alarm dispatcher": multi-event alarm
    // dispatcher. The DO has one Cloudflare alarm slot; the dispatcher
    // tracks any number of independent timed events via prefixed
    // storage keys and arms the slot to fire at the earliest pending
    // due time.
    //
    // Event identity → handler is wired in `runAlarmEvent` below. The
    // events that exist today / will exist:
    //   - reconcile        (ADR 0007; here from day one)
    //   - cascade-archive  (ADR 0008, lands in 10a.4 on the Workspace DO)
    //   - cascade-restore  (ADR 0008, lands in 10a.5)
    //   - harddelete       (ADR 0008, lands in 10a.6/10b on every DO)
    //
    // Storage shape: `alarm:<name>:at` → number (ms epoch). Reconcile-
    // specific retry-state (`RECONCILE_RETRY_KEY`) is handler-internal
    // and lives outside the `alarm:` prefix.
    static readonly ALARM_EVENT_KEY_PREFIX = 'alarm:';

    private alarmEventKey(name: AlarmEventName): string {
        return `${DjibbList.ALARM_EVENT_KEY_PREFIX}${name}:at`;
    }

    /**
     * Schedule (or reschedule) an event for `dueAt` ms epoch. Idempotent
     * across re-arming — overwrites any prior due time for the same
     * event. Re-arms the Cloudflare alarm to the earliest pending event
     * after the write.
     */
    private async scheduleEvent(
        name: AlarmEventName,
        dueAt: number
    ): Promise<void> {
        await this.ctx.storage.put(this.alarmEventKey(name), dueAt);
        await this.rearmAlarm();
    }

    /**
     * Cancel a pending event. Re-arms the Cloudflare alarm to the next
     * earliest remaining event (or clears it entirely if none remain).
     */
    private async cancelEvent(name: AlarmEventName): Promise<void> {
        await this.ctx.storage.delete(this.alarmEventKey(name));
        await this.rearmAlarm();
    }

    /**
     * Narrow view of this DO's multi-event scheduler, injected into the
     * workspace cascade free functions (`workspace/cascade.ts`, ADR 0026
     * series 1). `schedule`/`cancel` bind to `scheduleEvent`/
     * `cancelEvent`; tests drive the free functions with a fake in-memory
     * scheduler instead.
     */
    private get alarmScheduler(): AlarmScheduler {
        return {
            schedule: (name, dueAtMs) => this.scheduleEvent(name, dueAtMs),
            cancel: (name) => this.cancelEvent(name),
        };
    }

    /**
     * Read every pending event → due-time. Returns an empty Map when
     * nothing is scheduled (the legacy-fire fallback case in `alarm()`
     * relies on this).
     */
    private async readPendingAlarmEvents(): Promise<
        Map<AlarmEventName, number>
    > {
        const entries = await this.ctx.storage.list({
            prefix: DjibbList.ALARM_EVENT_KEY_PREFIX,
        });
        const result = new Map<AlarmEventName, number>();
        for (const [key, dueAt] of entries) {
            const match = key.match(/^alarm:(.+):at$/);
            if (!match || typeof dueAt !== 'number') continue;
            result.set(match[1] as AlarmEventName, dueAt);
        }
        return result;
    }

    /**
     * Set the Cloudflare alarm to the earliest pending event's due
     * time. If nothing is pending, clear the alarm. The dispatcher
     * calls this after every event-list mutation; handlers usually
     * don't need to call it directly (they `scheduleEvent` or
     * `cancelEvent`, which call this internally).
     */
    private async rearmAlarm(): Promise<void> {
        const pending = await this.readPendingAlarmEvents();
        if (pending.size === 0) {
            await this.ctx.storage.deleteAlarm();
            return;
        }
        const earliest = Math.min(...pending.values());
        await this.ctx.storage.setAlarm(earliest);
    }

    /**
     * Schedule the first reconciliation alarm if one isn't already
     * scheduled. Called at the tail of every successful push so a
     * freshly-created DO picks up the schedule on its first
     * interaction; a pre-existing DO that came up before ADR 0007
     * also picks it up on its next push. Idempotent — checks the
     * reconcile event key, not the bare Cloudflare alarm, so the
     * presence of an unrelated event (cascade-archive, harddelete)
     * does not suppress reconcile scheduling.
     */
    private async ensureReconcileAlarm(): Promise<void> {
        const existing = await this.ctx.storage.get<number>(
            this.alarmEventKey('reconcile')
        );
        if (existing !== undefined) return;
        await this.scheduleEvent(
            'reconcile',
            Date.now() + DjibbList.RECONCILE_HEALTHY_MS
        );
    }

    /**
     * True if this DO's SQLite schema exists. A DO is initialized lazily
     * on its first push (which creates `list_elements`); before that —
     * and after a hard-delete `deleteAll()` drops the schema — the table
     * is absent. The alarm dispatcher guards on this so handlers never
     * query entity rows against a schemaless DO.
     */
    private isInitialized(): boolean {
        const cursor = this.sql.exec(
            `SELECT 1
            FROM sqlite_master
            WHERE type = 'table' AND name = 'list_elements'
            LIMIT 1;`
        );
        return !cursor.next().done;
    }

    /**
     * Alarm dispatcher (ADR 0011 §Step 10a.2 / ADR 0008). Cloudflare
     * fires this on the single per-DO alarm slot; we route to whatever
     * events are due, then re-arm to the next earliest.
     *
     * Legacy-fire fallback: a pre-existing DO whose alarm was scheduled
     * before this refactor has a Cloudflare alarm but no `alarm:*:at`
     * storage keys. We treat that empty-state fire as a reconcile so
     * reconcile coverage is preserved at deploy time. `handleReconcile`
     * writes its next-fire key, so subsequent fires go through the
     * normal dispatcher path.
     *
     * Handlers are responsible for re-scheduling themselves (or
     * canceling, in the terminal case). The dispatcher does not
     * re-arm a handler after firing it — calling `scheduleEvent` /
     * `cancelEvent` inside the handler does that.
     */
    async alarm(): Promise<void> {
        // A schemaless DO is either uninitialized or has hard-deleted
        // itself (`deleteAll()` drops the schema). A stray alarm fire —
        // e.g. one already in flight when `deleteAll()` ran — has nothing
        // to act on. Clear the alarm and no-op rather than letting a
        // handler query a `list_elements` table that isn't there (which
        // would throw "no such table" and, if it re-armed, resurrect the
        // storage we just wiped). The request path keeps SQL strict; this
        // is the one place a missing schema is expected.
        if (!this.isInitialized()) {
            await this.ctx.storage.deleteAlarm();
            return;
        }

        const now = Date.now();
        const pending = await this.readPendingAlarmEvents();

        if (pending.size === 0) {
            console.warn(
                '`alarm()` legacy fire (no pending events); running reconcile'
            );
            await this.handleReconcile();
            return;
        }

        for (const [name, dueAt] of pending) {
            if (dueAt > now) continue;
            // A terminal handler (hard-delete) wipes all DO storage,
            // including the `pending` keys we're iterating. Stop here so
            // remaining due events don't run against a destroyed DO.
            const destroyed = await this.runAlarmEvent(name);
            if (destroyed) return;
        }
    }

    /**
     * Route a single due event to its handler. Every `AlarmEventName`
     * has a concrete handler as of ADR 0011 §Step 10b-clock; the
     * switch is exhaustive (TypeScript enforces it).
     *
     * Returns `true` if the handler self-destructed the DO (terminal),
     * signaling `alarm()` to stop dispatching further due events.
     */
    private async runAlarmEvent(name: AlarmEventName): Promise<boolean> {
        switch (name) {
            case 'reconcile':
                await this.handleReconcile();
                return false;
            case 'cascade-archive':
                await this.handleCascadeArchive();
                return false;
            case 'cascade-restore':
                await this.handleCascadeRestore();
                return false;
            case 'harddelete':
                return this.handleHardDelete();
        }
    }

    /**
     * Reconciliation handler. Per ADR 0007:
     *
     *   1. Look up this DO's entity ID. If there isn't one, the DO
     *      was scheduled before it owned an entity (shouldn't
     *      happen, but defensive); skip and re-arm at healthy.
     *   2. Read D1's current version. If it matches the DO's (and
     *      membership counts match too — §7), nothing to do —
     *      re-arm at the healthy cadence.
     *   3. Otherwise (drift or missing row) call the same
     *      `emitEntitySnapshot()` the push path uses. The version-
     *      guarded upsert handles concurrent writers.
     *   4. On success: clear retry state, re-arm at healthy.
     *      On failure: re-arm at the retry interval (exp backoff
     *      capped at healthy) so a transient outage doesn't stick.
     *
     * The handler is the only writer of `RECONCILE_RETRY_KEY`. Push
     * handlers don't touch retry state — a fresh successful push
     * implicitly proves D1 is reachable, but we wait until the next
     * alarm to observe that rather than racing it.
     *
     * Re-schedules itself via `scheduleEvent('reconcile', ...)` at
     * the tail. Pre-refactor (10a.2) this method was the entire
     * `alarm()`; it's now invoked by the dispatcher above.
     *
     * Not marked `private` so reconcile-specific tests can invoke it
     * directly — testing `alarm()` itself would require scheduling
     * reconcile at a past dueAt to satisfy the dispatcher's
     * `if (dueAt > now) continue` filter, which conflates handler
     * semantics with dispatcher semantics. Dispatcher-routing tests
     * go through `alarm()`; reconcile-internal tests go through
     * `handleReconcile()`.
     */
    /**
     * Workspace cascade-archive sweep (ADR 0008, ADR 0011 §Step 10a.4b).
     *
     * Runs only on workspace-typed DOs: the trigger in `_handlePush`
     * only enqueues this event when an `archiveList` against a
     * workspace-prefix id commits. The handler reads this workspace's
     * child entities from the D1 catalog
     * (`workspace_entities WHERE workspace_id = self AND time_deleted
     * IS NULL AND cascade_source IS NULL`) in batches of N=10 and
     * dispatches a `cascadeArchiveList` push to each child's DO via
     * synthetic-client RPC (`cascade:<workspaceId>:<deletionTsMs>`
     * clientID per ADR 0008).
     *
     * Self-progressing without an explicit cursor: each successful
     * cascade-archive sets the child's `time_deleted` and
     * `cascade_source`, removing it from the next batch's SELECT.
     * A failed cascade leaves the child visible to the next tick,
     * which re-tries on the next alarm — at-least-once delivery.
     *
     * State-driven mid-sweep restore (ADR 0008 §"Restore"): if the
     * workspace's own `time_deleted` is null when the handler fires
     * (a `restoreWorkspace` raced in between the user's Delete and
     * this tick), the sweep aborts. 10a.5 turns that abort into the
     * inverse sweep.
     *
     * Re-arms itself for "immediate" (`Date.now()`) when a batch was
     * non-empty, so subsequent ticks continue draining. Cancels the
     * event when the catalog query returns empty — the campaign is
     * either complete or the workspace was restored.
     */
    static readonly CASCADE_ARCHIVE_BATCH_SIZE = 10;

    async handleCascadeArchive(): Promise<void> {
        return cascadeArchiveSweep({
            sql: this.sql,
            d1: (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH,
            listNs: (this.env as { DJIBB_LIST: DurableObjectNamespace })
                .DJIBB_LIST,
            scheduler: this.alarmScheduler,
            batchSize: DjibbList.CASCADE_ARCHIVE_BATCH_SIZE,
        });
    }

    /**
     * Workspace cascade-restore sweep (ADR 0008, ADR 0011 §Step 10a.5).
     *
     * Mirror of `handleCascadeArchive`. Drains children whose
     * `cascade_source` matches this workspace's id and whose
     * `time_deleted` is still set — i.e. the ones this specific
     * deletion-then-restore campaign needs to flip back.
     *
     * Skip semantics (preserved from the archive side, by SQL design):
     *
     *   - `cascade_source IS NULL` (user-archived before the workspace
     *     was deleted) → excluded from the batch. The user's prior
     *     intent — "this list belongs in the trash" — survives the
     *     workspace round-trip.
     *   - `cascade_source != self` (cascaded under a different
     *     workspace) → excluded. Each workspace restores only what
     *     it archived.
     *   - `time_deleted IS NULL` (already restored or never archived)
     *     → excluded. Idempotent against partial-restore retries.
     *
     * Mid-restore re-archive: the handler reads the workspace's own
     * `time_deleted` first. If non-null (a fresh `archiveList` raced
     * ahead of this tick), the sweep cancels; the `_handlePush`
     * trigger has already re-enqueued cascade-archive for the
     * resumption.
     *
     * Cursorless, like the archive side: each successful restore
     * clears the child's `cascade_source`, dropping it from the next
     * batch's SELECT. Re-arms on any non-empty batch; cancels on
     * empty.
     */
    async handleCascadeRestore(): Promise<void> {
        return cascadeRestoreSweep({
            sql: this.sql,
            d1: (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH,
            listNs: (this.env as { DJIBB_LIST: DurableObjectNamespace })
                .DJIBB_LIST,
            scheduler: this.alarmScheduler,
            batchSize: DjibbList.CASCADE_ARCHIVE_BATCH_SIZE,
        });
    }

    /**
     * Hard-delete delay per ADR 0008 / ADR 0011 §Step 10b. 30 days from
     * the soft-delete event. Exposed as a `static` so tests can monkey-
     * patch it down to milliseconds without faking timers — every
     * `scheduleEvent('harddelete', ...)` reads it fresh from the class.
     */
    static HARD_DELETE_DELAY_MS = 30 * 24 * 60 * 60 * 1000;

    /**
     * Hard-delete handler (ADR 0008 §"Hard-delete: per-DO self-destruct
     * via the alarm dispatcher", ADR 0011 §Step 10b-clock). Fires 30d
     * after the entity was soft-deleted. Self-destructs the DO:
     *
     *   1. Re-read the entity's `time_deleted`. If null, the entity was
     *      restored between the unarchive's `cancelEvent('harddelete')`
     *      write and this alarm tick — safety net, cancel and return.
     *      (`cancelEvent` is idempotent against a missing key; we still
     *      call it explicitly to clean up the `alarm:harddelete:at`
     *      storage row this fire originated from, which Cloudflare's
     *      alarm dispatch does not auto-clear.)
     *   2. Purge the D1 catalog row (`workspace_entities` per ADR 0003).
     *      This is the read index every list/picker/Trash UI consults;
     *      once gone, the entity stops appearing anywhere.
     *   3. `ctx.storage.deleteAll()` — wipes the DO's SQLite + KV
     *      storage including the alarm-event keys and the Cloudflare
     *      alarm itself. No further re-scheduling.
     *
     * If the D1 delete fails, we re-arm at a short backoff rather than
     * call `deleteAll`. A vanished DO with a live catalog row would
     * be worse than a soft-deleted entity sitting in limbo a little
     * longer.
     *
     * Workspace vs. child entity: same handler. The 10a cascade-archive
     * sweep arms each child's own `harddelete` clock (because
     * `cascadeArchiveList` runs through the same _handlePush trigger
     * path as `archiveList`), so every cascaded child self-destructs
     * 30d after the workspace was deleted, independently of the
     * workspace's own self-destruct. The workspace DO's own clock
     * fires at the same time (give or take async drift in the cascade
     * fan-out), so the whole tree drains together.
     */
    async handleHardDelete(): Promise<boolean> {
        return hardDeleteSweep({
            sql: this.sql,
            d1: (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH,
            scheduler: this.alarmScheduler,
            deleteAllStorage: () => this.ctx.storage.deleteAll(),
        });
    }

    async handleReconcile(): Promise<void> {
        const entityId = getEntityId(this.sql);
        if (!entityId) {
            console.warn(
                '`handleReconcile()` no entity row; re-arming at healthy'
            );
            await this.scheduleEvent(
                'reconcile',
                Date.now() + DjibbList.RECONCILE_HEALTHY_MS
            );
            return;
        }

        const entity = getElementById(this.sql, entityId);
        const doVersion =
            entity && isEntityRowType(entity.type)
                ? entity.version
                : null;

        let nextDelayMs = DjibbList.RECONCILE_HEALTHY_MS;
        try {
            const d1Version = await GetEntityVersion(
                (this.env as { DJIBB_AUTH: D1Database }).DJIBB_AUTH,
                entityId
            );

            // ADR 0011 §Step 7: also check the memberships projection
            // for drift. The entity row + memberships are emitted as
            // two sequential D1 writes from `emitEntitySnapshot()`; if
            // the first succeeds and the second fails, versions match
            // but memberships are stale and the steady-state skip
            // below would miss it. Count-only check — same shape as
            // the version check, cheap enough to run every alarm.
            const expectedMembershipCount = entity && isEntityRow(entity)
                ? Object.keys(
                      entity.authorization_rules.authorized_accounts
                  ).length
                : 0;
            const d1MembershipCount = await this.countD1Memberships(entityId);
            const membershipsDrifted =
                d1MembershipCount !== expectedMembershipCount;

            if (
                d1Version !== null &&
                d1Version === doVersion &&
                !membershipsDrifted
            ) {
                // Steady state — D1 already mirrors the DO. The
                // skip path is the 99% case and what makes the
                // alarm budget cheap. ADR 0007.
                console.log(
                    `\`handleReconcile()\` no drift (v=${doVersion}); skipping emit`
                );
            } else {
                console.log(
                    `\`handleReconcile()\` drift: do=${doVersion} d1=${d1Version}; emitting`
                );
                await this.emitEntitySnapshot(entityId);
                // emitEntitySnapshot throws on D1 failure; the throw
                // propagates to the outer catch below, which records
                // the retry interval and re-arms at backoff. A
                // persistent emit failure now drives the retry loop
                // instead of silently waiting 24h for the next pass.
            }

            await this.ctx.storage.delete(DjibbList.RECONCILE_RETRY_KEY);
        } catch (error) {
            console.error('`handleReconcile()` threw:', error);
            // First failure: store the initial interval. Subsequent
            // consecutive failures: double the previous, capped at
            // the healthy cadence. Matches ADR 0007's "starting at
            // 5 minutes" phrasing.
            const prev = await this.ctx.storage.get<number>(
                DjibbList.RECONCILE_RETRY_KEY
            );
            nextDelayMs =
                prev === undefined
                    ? DjibbList.RECONCILE_RETRY_INITIAL_MS
                    : Math.min(prev * 2, DjibbList.RECONCILE_HEALTHY_MS);
            await this.ctx.storage.put(
                DjibbList.RECONCILE_RETRY_KEY,
                nextDelayMs
            );
        }

        // Replicache client-table GC (GH #35). Local SQLite only, so it
        // runs every tick independent of the D1 drift check above (and of
        // whether that threw). Guarded so a GC failure can't derail the
        // reconcile re-arm — an unswept row-pair is cheap; a stalled
        // reconcile clock is not.
        try {
            const { clientsDeleted, clientGroupsDeleted } =
                garbageCollectReplicacheClients(
                    this.sql,
                    getListVersion(this.sql),
                    DjibbList.REPLICACHE_CLIENT_GC_MAX_VERSION_LAG
                );
            if (clientsDeleted > 0 || clientGroupsDeleted > 0) {
                console.log(
                    `\`handleReconcile()\` GC reaped ${clientsDeleted} replicache_clients, ${clientGroupsDeleted} client_groups`
                );
            }
        } catch (error) {
            console.error(
                '`handleReconcile()` replicache client GC threw:',
                error
            );
        }

        await this.scheduleEvent('reconcile', Date.now() + nextDelayMs);
    }

    /**
     * Pokes each open websocket client with a typed `{type:'poke'}`
     * message to indicate their Replicache should Pull. Wire format
     * migrated to JSON in B.1 (ADR 0006); the previous plain-string
     * `'pull pls'` payload is gone.
     */
    poke() {
        const websockets = this.ctx.getWebSockets();
        console.log('`poke()` running! Websocket count:', websockets.length);

        const payload = encodeWSMessage({ type: 'poke' });
        for (const ws of websockets) {
            if (ws.readyState === WS_STATE.OPEN) {
                ws.send(payload);
            }
        }
    }

    /**
     * Unicast a per-mutation outcome to the originating client over
     * the websocket(s) tagged with its clientID at accept time
     * (ADR 0006). Silent-drop if the client connected without a tag —
     * supports graceful deploy across the wire-format migration. Only
     * called for failure outcomes; success is implicit per ADR 0005.
     *
     * `reason` / `message` are optional structured + human-readable
     * extras attached by preflight-driven failures (ADR 0009 Slice 3
     * redo). The legacy outcome callers (CAS-stale / target-gone /
     * role-gate inside the mutator) omit them.
     */
    private emitMutationOutcome(
        clientID: string,
        mutationID: number,
        status: MutationOutcomeStatus,
        extras?: { reason?: string; message?: string }
    ): void {
        const targets = this.ctx.getWebSockets(clientID);
        if (targets.length === 0) return;

        const payload: WSMessage = {
            type: 'mutation_outcome',
            mutationID,
            status,
            ...(extras?.reason !== undefined && { reason: extras.reason }),
            ...(extras?.message !== undefined && { message: extras.message }),
        };
        const encoded = encodeWSMessage(payload);
        for (const ws of targets) {
            if (ws.readyState === WS_STATE.OPEN) {
                ws.send(encoded);
            }
        }
    }

    /**
     * Wrangler invokes `webSocketClose` if the client closes the
     * connection.
     */
    async webSocketClose(
        ws: WebSocket,
        code: number,
        reason: string,
        wasClean: boolean
    ) {
        console.log('`webSocketClose()` running!', { code, reason, wasClean });

        ws.close(code, 'Durable Object is closing WebSocket');
    }

    webSocketError(ws: WebSocket, error: any) {
        console.error('`webSocketError()` running! error:', error);
    }

    // private withErrorHandling<T>(fn: () => T) {
    //     try {
    //         // const result = fn();
    //         // return new Response(JSON.stringify(result), {
    //         //     status: 200,
    //         //     headers: { 'Content-Type': 'application/json' },
    //         // });
    //         return fn();
    //     } catch (error) {
    //         return ErrorToResponse(error);
    //     }
    // }
}
