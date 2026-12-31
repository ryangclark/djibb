import {
    ENTITY_ROW_TYPES_SQL_LIST,
    isEntityRow,
    isEntityRowType,
    type ListElement,
    ListElementUnion,
    type ListGroup,
    type ListItem,
    ListSchema,
    type Quantity,
} from '@djibb/protocol/list';
import {
    BadMutationError,
    DjibbError,
    NotFoundError,
    ParseError,
    TablesAlreadyInitializedError,
    UnexpectedError,
    ValidationError,
} from '@djibb/protocol/errors';
import {
    type ReplicacheClientGroup,
    ReplicacheClientGroupSchema,
} from '../replicache';
import type { AuthorizationRules } from '@djibb/protocol/auth/rules';
import { DefaultAuthorizationRules } from '@djibb/protocol/list/constants';
import type {
    FieldUpdateOutcome,
    GroupFieldsBatchEntry,
    ItemFieldsBatchEntry,
    ListGroupWritableFields,
    ListItemWritableFields,
    SetMetaFieldOutcome,
} from '@djibb/protocol/list/store';
import type { MutationEnvelope, MutationStatus } from '@djibb/protocol/list/mutators';

/**
 * TODO:
 * [] split this file out into files by model (in corresponding directory)
 *      (e.g. /replicache/sql.ts, /mutators/sql.ts? )
 */

/**
 * Rows actually changed by the most recent INSERT/UPDATE/DELETE on this
 * SQLite connection, via the `changes()` function. This is the correct
 * primitive for "did my write find its row?" assertions.
 *
 * `SqlStorage.rowsWritten` is NOT: it is an I/O / billing metric that also
 * counts index-page writes, so a single-row UPDATE reports 2 the moment its
 * table carries one index — and any row-found assertion built on it starts
 * throwing bogus `NotFoundError`s. `changes()` is index-invariant and
 * returns 0 on a miss. Call it immediately after the mutating `exec`, before
 * any other statement that modifies rows runs. See GH #68.
 */
function affectedRows(sql: SqlStorage): number {
    return Number(sql.exec('SELECT changes() AS changes;').one().changes);
}

/**
 * Writes an entity-typed (list or template) row to the DO sql. Per ADR
 * 0003 the DO is authoritative for every entity field — `authorization_rules`,
 * `workspace_id`, `forked_from_id` are stored on the row itself rather than
 * overlaid from D1.
 */
export function createElement(sql: SqlStorage, element: ListElement) {
    if (!isEntityRow(element)) {
        throw new BadMutationError(
            `\`createElement()\` not supported for type "${element.type}"`
        );
    }

    // Idempotency: a duplicate init must not throw. We reject only if a
    // row exists with a *different* shape (which would indicate a real
    // bug, not a retry).
    try {
        const existing = getElementById(sql, element.id);
        if (existing) {
            return;
        }
    } catch (error) {
        if (!(error instanceof NotFoundError)) {
            throw error;
        }
    }

    sql.exec(
        `INSERT INTO list_elements (
            id,
            authorization_rules,
            child_element_refs,
            description,
            forked_from_id,
            meta,
            name,
            slot,
            time_created,
            time_updated,
            type,
            version,
            workspace_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        element.id,
        JSON.stringify(element.authorization_rules),
        JSON.stringify(element.child_element_refs),
        element.description ?? '',
        element.forked_from_id,
        element.meta ? JSON.stringify(element.meta) : null,
        element.name,
        element.slot,
        Math.floor(element.time_created.getTime() / 1000),
        Math.floor(element.time_updated.getTime() / 1000),
        element.type,
        element.version,
        element.workspace_id
    );
}

// export async function getChangedEntries(
//     executor: Executor,
//     spaceID: string,
//     prevVersion: number
// ): Promise<[key: string, value: string, deleted: boolean][]> {
//     // changes are only in the onverlay space, so we do not need to
//     // query the base space.
//     const { rows } = await executor(
//         `select key, value, deleted from entry where spaceid = $1 and version > $2`,
//         [spaceID, prevVersion]
//     );
//     return rows.map(row => [row.key, row.value, row.deleted]);
// }

export function getElementById(sql: SqlStorage, elementId: string) {
    const cursor = sql.exec(
        `SELECT *
        FROM list_elements
        WHERE id = ?
        LIMIT 1`,
        elementId
    );

    let result = cursor.next();

    if (result.done) {
        // query returned zero results
        // TODO: umm this sucks
        return undefined;
    }

    // let parseResult;

    let data: any = { ...result.value };

    // time_* columns are stored as unix seconds; the schema's
    // z.coerce.date() treats numbers as milliseconds, so convert here.
    if (typeof data.time_created === 'number') data.time_created *= 1000;
    if (typeof data.time_updated === 'number') data.time_updated *= 1000;
    if (typeof data.time_deleted === 'number') data.time_deleted *= 1000;

    // Entity-level fields are stored on the DO row per ADR 0003. Parse
    // them out of their TEXT columns; tolerate nulls for legacy rows.
    if (isEntityRowType(data.type)) {
        data.authorization_rules = data.authorization_rules
            ? JSON.parse(data.authorization_rules)
            : DefaultAuthorizationRules;
        data.workspace_id = data.workspace_id ?? null;
        data.forked_from_id = data.forked_from_id ?? null;
        // `slot` column is recent (ADR 0011); older DO storage may omit
        // it entirely. Treat undefined and null the same.
        data.slot = data.slot ?? null;
        // `cascade_source` column is recent (ADR 0008, ADR 0011 §Step
        // 10a.4a); older DO storage may omit it. Treat undefined and
        // null the same — at rest, every entity is `null`.
        data.cascade_source = data.cascade_source ?? null;
        // `meta` is a stringified JSON blob (ADR 0011 §Step 5). Parse
        // on the way out; tolerate `null` (column default) and the
        // empty-string seen on some legacy DO rows.
        data.meta =
            data.meta && typeof data.meta === 'string'
                ? JSON.parse(data.meta)
                : null;
    }

    // Default `references_entity_id` to null for items: column is recent;
    // older DO storage and direct-SQL seeds may omit it.
    if (data.type === 'item' && data.references_entity_id === undefined) {
        data.references_entity_id = null;
    }

    data.child_element_refs = JSON.parse(data.child_element_refs);
    data.value = JSON.parse(data.value);

    const parseResult = ListElementUnion.safeParse(data);

    if (!parseResult.success) {
        console.log(
            `\`getElementById()\` parse error for "${elementId}":`,
            parseResult.error.format()
        );
        console.log('parsedValue:', data);
        throw new ParseError();
    }

    return parseResult.data;
}

// ---------- Narrow CAS-pre-check readers (ADR 0014) ----------
//
// Server mutators run set-family CAS pre-checks: read the current value
// of one or two columns and compare to the mutation's `expected.*` before
// writing. These are deliberately narrow (single-row, few columns, no full
// entity parse) and exist as their own port methods so the mutator files
// stay free of raw `sql.exec` — that is what lets the mutator registry move
// to the Cloudflare-free package. Each preserves the exact WHERE clause of
// the query it replaced.

/**
 * Read an element's `type` and `slot` by id, with NO type or
 * `time_deleted` filter — used by archive/unarchive/startFresh guards
 * that must observe the row regardless of its current deletion state
 * (e.g. to reject archiving a `personal_workspace`).
 */
export function getElementTypeAndSlot(
    sql: SqlStorage,
    elementId: string
): { type?: string; slot?: string | null } | undefined {
    return sql
        .exec(
            `SELECT type, slot FROM list_elements
             WHERE id = ? LIMIT 1`,
            elementId
        )
        .toArray()[0] as { type?: string; slot?: string | null } | undefined;
}

/**
 * Read the CAS-relevant columns of a live entity row (a List/Template/
 * Workspace, per `ENTITY_ROW_TYPES`, not soft-deleted). Returns the
 * superset of columns the entity-scoped CAS checks consult; each caller
 * reads the one or two fields it needs. `undefined` ⇒ no live entity row
 * (callers treat as `gone`).
 */
export function getLiveEntityCasRow(
    sql: SqlStorage,
    entityId: string
):
    | {
          type: string;
          slot: string | null;
          name: string | null;
          description: string | null;
          authorization_rules: unknown;
          workspace_id: string | null;
      }
    | undefined {
    return sql
        .exec(
            `SELECT type, slot, name, description, authorization_rules, workspace_id
             FROM list_elements
             WHERE id = ?
               AND type IN (${ENTITY_ROW_TYPES_SQL_LIST})
               AND time_deleted IS NULL;`,
            entityId
        )
        .toArray()[0] as
        | {
              type: string;
              slot: string | null;
              name: string | null;
              description: string | null;
              authorization_rules: unknown;
              workspace_id: string | null;
          }
        | undefined;
}

/**
 * Like {@link getLiveEntityCasRow} but **includes soft-deleted (trashed)
 * entities** — no `time_deleted IS NULL` filter. Used by the
 * account-deletion Phase 2 relinquish cascade (`relinquishOwnershipOnPurge`,
 * GH #64): a departing account can own or be a member of a *trashed*
 * List/Template, and its `authorization_rules` must still be rewritten so
 * the purged identity isn't left dangling on a row that could later be
 * restored. `undefined` ⇒ no such entity row at all (hard-deleted / never
 * existed), which the caller treats as a benign no-op.
 */
export function getEntityCasRow(
    sql: SqlStorage,
    entityId: string
):
    | {
          type: string;
          slot: string | null;
          name: string | null;
          description: string | null;
          authorization_rules: unknown;
          workspace_id: string | null;
      }
    | undefined {
    return sql
        .exec(
            `SELECT type, slot, name, description, authorization_rules, workspace_id
             FROM list_elements
             WHERE id = ?
               AND type IN (${ENTITY_ROW_TYPES_SQL_LIST});`,
            entityId
        )
        .toArray()[0] as
        | {
              type: string;
              slot: string | null;
              name: string | null;
              description: string | null;
              authorization_rules: unknown;
              workspace_id: string | null;
          }
        | undefined;
}

/**
 * Read the CAS-relevant columns of a live `workspace` row (`name` and the
 * stringified `meta` blob). `undefined` ⇒ no live workspace row.
 */
export function getLiveWorkspaceCasRow(
    sql: SqlStorage,
    workspaceId: string
): { name: string | null; meta: unknown } | undefined {
    return sql
        .exec(
            `SELECT name, meta FROM list_elements
             WHERE id = ?
               AND type = 'workspace'
               AND time_deleted IS NULL;`,
            workspaceId
        )
        .toArray()[0] as { name: string | null; meta: unknown } | undefined;
}

/**
 * Read a live `group` row's `parent_element_ref` for reorder CAS guards.
 * `undefined` ⇒ no live group row.
 */
export function getLiveGroupParentRef(
    sql: SqlStorage,
    groupId: string
): { parent_element_ref: unknown } | undefined {
    return sql
        .exec(
            `SELECT parent_element_ref FROM list_elements
             WHERE id = ? AND type = 'group' AND time_deleted IS NULL;`,
            groupId
        )
        .toArray()[0] as { parent_element_ref: unknown } | undefined;
}

/**
 * Read a live `item` row's CAS-relevant columns (`parent_element_ref` for
 * reorder guards, `value` for quantity guards). `undefined` ⇒ no live item
 * row.
 */
export function getLiveItemCasRow(
    sql: SqlStorage,
    itemId: string
): { parent_element_ref: unknown; value: unknown } | undefined {
    return sql
        .exec(
            `SELECT parent_element_ref, value FROM list_elements
             WHERE id = ? AND type = 'item' AND time_deleted IS NULL;`,
            itemId
        )
        .toArray()[0] as
        | { parent_element_ref: unknown; value: unknown }
        | undefined;
}

/**
 * Does this entity already hold `limit` or more live (non-archived) `item`
 * rows? Backs the structural append-volume cap (ADR 0021 / GH #66): the
 * submitter role is an append-only vector, and Replicache batches N appends
 * into one `/push` — so a per-request HTTP rate limit can't see per-item
 * volume. The mutator asks this where the write actually lands, so the
 * ceiling holds regardless of how requests are batched. `time_deleted IS
 * NULL` mirrors every other "live row" predicate here (e.g.
 * `getLiveItemCasRow`), so an archived item frees a slot back under the cap.
 *
 * An existence probe, deliberately NOT `COUNT(*)`. This runs once per
 * submitter mutation, and the whole premise of the cap is that a submitter
 * can pack N appends into a single `/push` — so a full count would have made
 * the guard its own read-amplification vector (N × scan-every-item-row
 * inside one DO tick) on exactly the request shape it defends against.
 * `LIMIT 1 OFFSET limit - 1` stops the moment the answer is known, bounding
 * each call at `limit` rows no matter how large the list grows.
 *
 * Index-backed as of GH #39: `idx_list_elements_type_time_deleted` on
 * `(type, time_deleted)` turns this into an index range that reads only up
 * to `limit` entries. This was previously avoided because adding any index
 * to `list_elements` inflates `SqlStorage.rowsWritten`, which several
 * row-found assertions here relied on; those now use `changes()` via
 * {@link affectedRows} (GH #68), so the index is safe and the OFFSET bound
 * is now a walk over the index rather than the table.
 */
export function atOrOverLiveItemLimit(sql: SqlStorage, limit: number): boolean {
    // A non-positive ceiling means "no appends allowed" — the probe below
    // can't express OFFSET -1, so answer directly.
    if (limit <= 0) return true;

    return (
        sql
            .exec(
                `SELECT 1 FROM list_elements
                 WHERE type = 'item' AND time_deleted IS NULL
                 LIMIT 1 OFFSET ?;`,
                limit - 1
            )
            .toArray().length > 0
    );
}


// Queries the database for entries with a version greater than the
// given version.
export function getChangedElements(sql: SqlStorage, previousVersion: number) {
    const result = [];

    // I don't know if this throws? Where do we get db/query errors?
    const cursor = sql.exec(
        `SELECT *
        FROM list_elements
        WHERE version > ?`,
        previousVersion
    );

    // Validate each row coming out of the db.
    // Ideally, we wouldn't have to do this because we would be
    // validating prior to writing and could therefore safely
    // assume data integrity.
    //
    // For now, though, it'll surely catch some mistakes.
    for (const row of cursor) {
        let data: any = { ...row };

        if (typeof data.time_created === 'number') data.time_created *= 1000;
        if (typeof data.time_updated === 'number') data.time_updated *= 1000;
        if (typeof data.time_deleted === 'number') data.time_deleted *= 1000;

        if (isEntityRowType(row.type)) {
            data.authorization_rules = data.authorization_rules
                ? JSON.parse(data.authorization_rules as string)
                : DefaultAuthorizationRules;
            data.workspace_id = data.workspace_id ?? null;
            data.forked_from_id = data.forked_from_id ?? null;
            data.slot = data.slot ?? null;
            data.cascade_source = data.cascade_source ?? null;
            data.meta =
                data.meta && typeof data.meta === 'string'
                    ? JSON.parse(data.meta)
                    : null;
        }

        // Default `references_entity_id` to null for items: column is recent;
        // older DO storage and direct-SQL seeds may omit it.
        if (data.type === 'item' && data.references_entity_id === undefined) {
            data.references_entity_id = null;
        }

        data.child_element_refs = JSON.parse(data.child_element_refs);
        data.value = JSON.parse(data.value);

        const parseResult = ListElementUnion.safeParse(data);

        if (!parseResult.success) {
            console.log(
                '`getChangedElements()` invalid `list_elements` row error:',
                parseResult.error.format(),
                'row:',
                row
            );

            throw new ValidationError('invalid `list_elements` row');
        }

        result.push(parseResult.data);
    }

    return result;
}

/**
 * Create the entity DO's SQLite indexes if absent (GH #39). Additive and
 * idempotent (`CREATE INDEX IF NOT EXISTS`), so it's safe to run on every
 * DO load: a fresh DO (just past {@link InitializeTables}) and a DO that
 * came up before this landed both converge to the same shape. The DO has no
 * migration framework, so this constructor-time forward-migration is how
 * existing DOs pick the indexes up — it mirrors `ensurePendingInvitesTable`.
 *
 * Indexes match this module's real query shapes, not every column:
 *  - `list_elements(type, time_deleted)` — the "live rows of a type"
 *    predicate shared by the append-cap probe ({@link atOrOverLiveItemLimit})
 *    and every entity/item type scan. `time_deleted IS NULL` is this
 *    module's most common filter.
 *  - `list_elements(version)` — {@link getChangedElements}' `version > ?`,
 *    the read run on every pull.
 *  - `replicache_clients(client_group_id)` — the per-group client fan-out
 *    ({@link getReplicacheClientGroupById}), read while assembling every
 *    pull's CVR. `id` lookups are already covered by the PRIMARY KEY.
 *
 * Safe only because the row-found assertions no longer read
 * `SqlStorage.rowsWritten` (which index-page writes inflate) — they now use
 * `changes()` via {@link affectedRows} (GH #68).
 */
export function ensureListElementIndexes(sql: SqlStorage) {
    sql.exec(
        `CREATE INDEX IF NOT EXISTS idx_list_elements_type_time_deleted
         ON list_elements(type, time_deleted);`
    );
    sql.exec(
        `CREATE INDEX IF NOT EXISTS idx_list_elements_version
         ON list_elements(version);`
    );
    sql.exec(
        `CREATE INDEX IF NOT EXISTS idx_replicache_clients_group
         ON replicache_clients(client_group_id);`
    );
}

/**
 * Initializes SQL tables and default values. Should only be run once
 * per list.
 * @param sql SQL client, written for Cloudflare's Durable Object
 * SQLite storage
 * @param listId ID of the List
 */
export function InitializeTables(
    sql: SqlStorage
    // {
    //     clientCreatedTimestamp,
    //     listId,
    //     workspaceId,
    // }: {
    //     listId: string;
    //     clientCreatedTimestamp: Date | null;
    //     workspaceId: string | null;
    // }
) {
    // Check if we have already initialized.
    let isInitialized = false;
    try {
        const cursor = sql.exec(
            `SELECT name FROM sqlite_master WHERE type='table' AND name='list_elements';`
        );

        let rawResult = cursor.raw().next();

        isInitialized = !rawResult.done;
    } catch (error) {
        console.error(`query error during initialization check`, error);
        throw new UnexpectedError();
    }

    if (isInitialized) {
        throw new TablesAlreadyInitializedError();
    }

    // Query returned zero results, which is expected.
    console.log('INITIALIZING TABLES!!');

    // Initialize list elements table, where each list element,
    // whether an item or a group of items, is stored as a row.
    sql.exec(
        `CREATE TABLE IF NOT EXISTS list_elements(
            "id" TEXT NOT NULL PRIMARY KEY,
            "authorization_rules" TEXT DEFAULT NULL, -- JSON, entity rows only (ADR 0003)
            "cascade_source" TEXT DEFAULT NULL, -- entity rows only; set by cascade-archive mutations (ADR 0008, ADR 0011 §Step 10a)
            "child_element_refs" TEXT NOT NULL DEFAULT '[]',
            "description" TEXT DEFAULT "",
            "forked_from_id" TEXT DEFAULT NULL, -- entity rows only
            "meta" TEXT DEFAULT NULL, -- entity rows only; JSON blob (ADR 0011 §Step 5)
            "name" TEXT NOT NULL,
            "parent_element_ref" TEXT DEFAULT NULL,
            "references_entity_id" TEXT DEFAULT NULL,
            "slot" TEXT DEFAULT NULL, -- entity rows only; see ADR 0011 / SlotEnum
            "time_created" INTEGER NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "time_deleted" INTEGER DEFAULT NULL,
            "time_updated" INTEGER NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "type" TEXT NOT NULL,
            "value" TEXT DEFAULT NULL, -- this is essentially a JSON column
            "version" INTEGER NOT NULL,
            "workspace_id" TEXT DEFAULT NULL -- entity rows only
        );`
    );

    // Indexes are created by `ensureListElementIndexes` (GH #39), run on
    // every DO load so fresh and pre-existing DOs converge — not here,
    // where `InitializeTables` runs at most once per DO.

    // Initialize the Mutations table, which stores actions as a
    // running history of the list.
    // NOTE: there's a lot of Replicache-specific columns here; please
    // reevaluate which are needed after some time.

    sql.exec(
        `CREATE TABLE IF NOT EXISTS mutations(
            "id" INTEGER NOT NULL,                  -- Per-client mutation ID (Replicache assigns these monotonically per client)
            "client_id" TEXT NOT NULL,              -- ID of the Replicache client that authored the mutation
            "account_id" TEXT DEFAULT NULL,         -- Author: held envelope claim, else server-resolved account (GH #111); NULL = anonymous/ambiguous
            "credential_id" TEXT DEFAULT NULL,      -- Acting issued-credential id (ADR 0022 §5); NULL for interactive sessions
            "args" TEXT DEFAULT NULL,               -- Stringified BODY args (envelope fields are NOT stored here; they have their own columns)
            "name" TEXT NOT NULL,                   -- Mutation name
            "status" TEXT NOT NULL,                 -- Status of the mutation
            "timestamp_client" INTEGER DEFAULT NULL,-- Envelope-level client clock at mutation authorship (unix seconds). Nullable for offline-queued mutations missing it.
            "timestamp_server" INTEGER NOT NULL,    -- Server clock when the mutation was logged (unix seconds)
            PRIMARY KEY (client_id, id)             -- mutation IDs are unique per client, not per DO
        );`
    );

    // Initialize key-value table, which allows us to store arbitrary
    // values, just like a key-value store.
    sql.exec(
        `CREATE TABLE IF NOT EXISTS kv(
            "key" TEXT NOT NULL PRIMARY KEY,
            "value" TEXT DEFAULT NULL
        );`
    );

    // Initialize KV with defaults values. Entity-level metadata is on
    // the entity's own list_elements row per ADR 0003.
    sql.exec(
        `INSERT INTO kv VALUES
        ("schema_version", "7");`
    );

    sql.exec(
        `CREATE TABLE IF NOT EXISTS replicache_client_groups(
            "id" TEXT NOT NULL PRIMARY KEY,
            "account_id" TEXT DEFAULT NULL,
            "time_updated" INTEGER NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`
    );

    sql.exec(
        `CREATE TABLE IF NOT EXISTS replicache_clients(
            "id" TEXT NOT NULL PRIMARY KEY,
            "client_group_id" TEXT NOT NULL,
            "last_modified_version" INTEGER NOT NULL,
            "last_mutation_id" INTEGER NOT NULL,
            "last_refusal" TEXT
        )`
    );

    // Indexes for these tables live in `ensureListElementIndexes` (GH #39).
}

// Existing Lists predate the one-shot retry receipt (GH #242).
export function ensureLastRefusalColumn(sql: SqlStorage) {
    const columns = sql.exec('PRAGMA table_info(replicache_clients)').toArray();
    if (!columns.some((column) => column.name === 'last_refusal')) {
        sql.exec('ALTER TABLE replicache_clients ADD COLUMN last_refusal TEXT');
    }
}

// function createMutation(sql: SqlStorage, mutation: Mutation) {
//     const parseResult = MutationSchema.safeParse(mutation);

//     if (!parseResult.success) {
//         console.error(
//             '`createMutation()` parse error:',
//             parseResult.error.format()
//         );
//         throw new ParseError();
//     }

//     const columnsToValues = {
//         account_id: mutation.accountId,
//         args: mutation.args,
//         client_id: mutation.clientID,
//         id: mutation.id,
//         name: mutation.name,
//         timestamp_client: mutation.timestamp_client
//             ? Math.floor(mutation.timestamp_client.getTime() / 1000)
//             : null,
//         timestamp_server: Math.floor(
//             mutation.timestamp_server.getTime() / 1000
//         ),
//     };

//     const keysArr = Object.keys(columnsToValues);

//     sql.exec(
//         `INSERT INTO mutations (
//             ${keysArr.join(', ')}
//         ) VALUES (
//             ${new Array(keysArr.length).fill('?').join(', ')}
//         )`,
//         Object.values(columnsToValues)
//     );
// }

/**
 * ID of the list/template entity this DO serves. Each DO holds exactly
 * one entity row (`type IN ('list','template')`); used by alarm-driven
 * reconciliation (ADR 0007) which has no caller-supplied entityId.
 *
 * Returns null when the schema exists but holds no entity row. Throws
 * if the `list_elements` table doesn't exist at all — that's a real
 * fault in the request path (the DO is always initialized before a push
 * queries it). The alarm dispatcher guards against the schemaless case
 * up front (`alarm()` checks the schema exists), so alarm-driven callers
 * never reach here on a brand-new or self-destructed DO.
 */
export function getEntityId(sql: SqlStorage): string | null {
    const cursor = sql.exec(
        `SELECT id
        FROM list_elements
        WHERE type IN (${ENTITY_ROW_TYPES_SQL_LIST})
        LIMIT 1;`
    );

    const result = cursor.next();
    if (result.done) return null;

    const id = result.value['id'];
    return typeof id === 'string' ? id : null;
}

export function getListVersion(sql: SqlStorage) {
    const cursor = sql.exec(
        `SELECT version
        FROM list_elements
        WHERE type IN (${ENTITY_ROW_TYPES_SQL_LIST})
        LIMIT 1;`
    );

    let result = cursor.next();

    if (result.done) {
        // TODO: remove log
        console.log('`getListVersion()` no list; returning 0');

        // query returned zero results
        return 0;
    }

    // This is worrisome? It'll throw...
    return ListSchema.shape.version.parse(result.value['version']);
}

// TODO: ensure this runs with every mutation!
export function setListVersion(sql: SqlStorage, version: number) {
    ListSchema.shape.version.parse(version);

    sql.exec(
        `UPDATE list_elements
        SET
            time_updated = CURRENT_TIMESTAMP,
            version = ?
        WHERE type IN (${ENTITY_ROW_TYPES_SQL_LIST})`,
        version
    );

    // TODO: should be able to remove this after things are stable
    const changed = affectedRows(sql);
    if (changed !== 1) {
        console.error(
            '`setListVersion()` changes got %d wanted %d',
            changed,
            1
        );
    }
}

export function getReplicacheClientGroupById(
    sql: SqlStorage,
    clientGroupId: ReplicacheClientGroup['id']
) {
    const cursorGroup = sql.exec(
        `SELECT account_id
        FROM replicache_client_groups
        WHERE id = ?`,
        clientGroupId
    );

    const nextRow = cursorGroup.next();
    if (nextRow.done) {
        return null;
    }

    const result = {
        accountId: nextRow.value['account_id'],
        clients: [] as any, // we zod parse all this later anyway...
        cvrVersion: nextRow.value['cvr_version'],
        id: clientGroupId,
    };

    // Populate the `clients` property.
    const cursorClients = sql.exec(
        `SELECT id, last_mutation_id, last_modified_version, last_refusal
        FROM replicache_clients
        WHERE client_group_id = ?`,
        clientGroupId
    );

    for (const row of cursorClients) {
        result.clients.push({
            id: row['id'],
            lastMutationId: row['last_mutation_id'],
            lastRefusal: typeof row['last_refusal'] === 'string'
                ? JSON.parse(row['last_refusal'])
                : undefined,
            lastModifiedVersion: row['last_modified_version'],
        });
    }

    return ReplicacheClientGroupSchema.parse(result);
}

/**
 * Update an entity row's name and version. Used by `renameList`. Per
 * ADR 0003 the DO is authoritative; the post-commit emit projects the
 * new name to the D1 catalog read index.
 */
export function renameEntity(
    sql: SqlStorage,
    {
        entityId,
        name,
        version,
    }: { entityId: string; name: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            name = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST})
            AND time_deleted IS NULL;`,
        name,
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`renameEntity()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Soft-delete an entity row. Used by `archiveList`. The version bump
 * makes the next pull re-emit the row; the pull handler emits a
 * `del` op for any element with `time_deleted` set, hiding the entity
 * from clients. The catalog read index also filters out soft-deleted
 * rows, so the post-commit emit removes the entity from picker results.
 *
 * Idempotent on already-archived rows: re-archive bumps `time_deleted`
 * and `version` again, which is harmless. We don't guard against
 * double-archive because doing so would surface an error for a UI
 * gesture that's effectively a no-op.
 */
export function archiveEntity(
    sql: SqlStorage,
    {
        entityId,
        version,
        cascadeSource,
    }: {
        entityId: string;
        version: number;
        /**
         * The Workspace ID whose cascade-archive sweep is driving this
         * archive. Set only by `cascadeArchiveList` (ADR 0008 / ADR 0011
         * §Step 10a). User-driven `archiveList` omits this; the column
         * remains NULL, which is the resting state for any entity that
         * was archived by direct user intent rather than by a parent
         * Workspace's cascade. The restore predicate in 10a.5 selects
         * `WHERE cascade_source = ?`, so a NULL row is invisible to a
         * `restoreWorkspace` sweep — preserving the user's prior
         * "archive this list" intent across an unrelated workspace
         * delete/restore cycle.
         */
        cascadeSource?: string | null;
    }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            time_deleted = CURRENT_TIMESTAMP,
            cascade_source = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST});`,
        cascadeSource ?? null,
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`archiveEntity()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Restore a soft-deleted entity row by clearing `time_deleted`. Inverse
 * of `archiveEntity` for the `unarchiveList` undo path. Idempotent on
 * already-live rows.
 *
 * Also clears `cascade_source` unconditionally. A restored entity has
 * by definition come back to life independently of whatever cascade
 * archive (if any) put it under; future cascade sweeps must not pick
 * it up under an old workspace's breadcrumb. The cascade-restore path
 * (ADR 0008 / 10a.5) calls this from a `system`-role mutator that
 * scanned by `cascade_source = ?` to find this row in the first place,
 * so clearing the breadcrumb after the read is the correct ordering.
 */
export function unarchiveEntity(
    sql: SqlStorage,
    { entityId, version }: { entityId: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            time_deleted = NULL,
            cascade_source = NULL,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST});`,
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`unarchiveEntity()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Restore a soft-deleted workspace entity and demote its `slot` to
 * NULL. Used by `unarchiveList` per ADR 0008 §"Restoring a previously-
 * personal Workspace" / ADR 0011 §Step 10c — restoring a personal
 * workspace from Trash promotes the other current personal workspace
 * (minted by `startFresh`) and turns the restored one into an ordinary
 * team workspace. The "at most one personal workspace per account"
 * invariant is preserved automatically.
 *
 * Type-narrowed to `workspace` rows: misrouting against a list/template
 * id throws `NotFoundError`. Same shape as `unarchiveEntity` otherwise
 * (clears `time_deleted` + `cascade_source`, bumps version).
 */
export function unarchiveEntityAndClearSlot(
    sql: SqlStorage,
    { entityId, version }: { entityId: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            time_deleted = NULL,
            cascade_source = NULL,
            slot = NULL,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type = 'workspace';`,
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`unarchiveEntityAndClearSlot()\` workspace "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Soft-delete a single item row. Idempotent — re-archiving an
 * already-deleted row just refreshes `time_deleted` and bumps
 * `version`, mirroring `archiveEntity`'s policy. Missing rows are a
 * silent no-op (unlike `archiveEntity` which throws); item archive is
 * a frequent UI gesture that shouldn't surface NotFoundError when a
 * remote delete raced the local one.
 */
export function archiveListItem(
    sql: SqlStorage,
    { itemId, version }: { itemId: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
         SET
             time_deleted = CURRENT_TIMESTAMP,
             version = ?,
             time_updated = CURRENT_TIMESTAMP
         WHERE id = ? AND type = 'item';`,
        version,
        itemId
    );
}

/**
 * Restore a soft-deleted item row by clearing `time_deleted`.
 * Idempotent on already-live rows. Missing rows are a silent no-op.
 */
export function unarchiveListItem(
    sql: SqlStorage,
    { itemId, version }: { itemId: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
         SET
             time_deleted = NULL,
             version = ?,
             time_updated = CURRENT_TIMESTAMP
         WHERE id = ? AND type = 'item';`,
        version,
        itemId
    );
}

/** Bulk archive — applies each id independently; missing rows skipped. */
export function archiveListItems(
    sql: SqlStorage,
    { itemIds, version }: { itemIds: readonly string[]; version: number }
): void {
    for (const itemId of itemIds) {
        archiveListItem(sql, { itemId, version });
    }
}

/** Bulk restore — applies each id independently; missing rows skipped. */
export function unarchiveListItems(
    sql: SqlStorage,
    { itemIds, version }: { itemIds: readonly string[]; version: number }
): void {
    for (const itemId of itemIds) {
        unarchiveListItem(sql, { itemId, version });
    }
}

/**
 * Soft-delete a single group row. Symmetric to `archiveListItem`.
 * Does NOT cascade to child items — the cascade-on-group-delete UI
 * question (ADR 0004 §"Slice E") sits at the D.5 layer, not here.
 * Children whose `parent_element_ref` points at an archived group
 * are filtered out of the rendered tree by virtue of the parent
 * being gone; restore the group and they reappear.
 */
export function archiveListGroup(
    sql: SqlStorage,
    { groupId, version }: { groupId: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
         SET
             time_deleted = CURRENT_TIMESTAMP,
             version = ?,
             time_updated = CURRENT_TIMESTAMP
         WHERE id = ? AND type = 'group';`,
        version,
        groupId
    );
}

/** Restore a soft-deleted group row by clearing `time_deleted`. */
export function unarchiveListGroup(
    sql: SqlStorage,
    { groupId, version }: { groupId: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
         SET
             time_deleted = NULL,
             version = ?,
             time_updated = CURRENT_TIMESTAMP
         WHERE id = ? AND type = 'group';`,
        version,
        groupId
    );
}

/** Bulk archive — applies each id independently; missing rows skipped. */
export function archiveListGroups(
    sql: SqlStorage,
    { groupIds, version }: { groupIds: readonly string[]; version: number }
): void {
    for (const groupId of groupIds) {
        archiveListGroup(sql, { groupId, version });
    }
}

/** Bulk restore — applies each id independently; missing rows skipped. */
export function unarchiveListGroups(
    sql: SqlStorage,
    { groupIds, version }: { groupIds: readonly string[]; version: number }
): void {
    for (const groupId of groupIds) {
        unarchiveListGroup(sql, { groupId, version });
    }
}

/**
 * Read-modify-write a single key inside an entity row's `meta` JSON
 * column. Pass `value: null` to remove the key; if removing it
 * empties the object, the whole column is set back to NULL (so the
 * "never written" and "explicitly empty" states converge).
 *
 * Type-narrowed via `entityType` so a misrouted call against the
 * wrong entity surfaces as `gone` instead of silently mutating. The
 * DO is single-threaded so the read-modify-write isn't subject to
 * race conditions within a single mutator invocation.
 *
 * Used by `setWorkspaceImage` (writes `meta.image_url`); future
 * presentation-y setters land here too. ADR 0011 §Step 5.
 */
export function setEntityMetaField(
    sql: SqlStorage,
    {
        entityId,
        entityType,
        key,
        value,
        version,
    }: {
        entityId: string;
        entityType: 'list' | 'template' | 'workspace';
        key: string;
        value: unknown;
        version: number;
    }
): SetMetaFieldOutcome {
    const rows = sql
        .exec(
            `SELECT meta FROM list_elements
             WHERE id = ?
               AND type = ?
               AND time_deleted IS NULL;`,
            entityId,
            entityType
        )
        .toArray();
    const row = rows[0];
    if (!row) return 'gone';

    const current: Record<string, unknown> =
        row.meta && typeof row.meta === 'string'
            ? JSON.parse(row.meta as string)
            : {};
    if (value === null || value === undefined) {
        delete current[key];
    } else {
        current[key] = value;
    }
    const nextMeta =
        Object.keys(current).length === 0 ? null : JSON.stringify(current);

    sql.exec(
        `UPDATE list_elements
        SET
            meta = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type = ?
            AND time_deleted IS NULL;`,
        nextMeta,
        version,
        entityId,
        entityType
    );
    return affectedRows(sql) === 1 ? 'applied' : 'gone';
}

/**
 * Update a workspace entity row's name. Symmetric to `renameEntity` but
 * type-narrowed to `workspace` rows so a misrouted `renameWorkspace`
 * against a list/template id surfaces as `NotFoundError`. Used by
 * `renameWorkspace`.
 */
export function renameWorkspaceEntity(
    sql: SqlStorage,
    {
        workspaceId,
        name,
        version,
    }: { workspaceId: string; name: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            name = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type = 'workspace'
            AND time_deleted IS NULL;`,
        name,
        version,
        workspaceId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`renameWorkspaceEntity()\` workspace "${workspaceId}" not found (changes=${changed})`
        );
    }
}

/**
 * Bump the version + time_updated on a workspace entity row without
 * changing any of its content fields. Used by `setWorkspaceSlug`
 * (ADR 0011 §Step 7b.5) — the slug itself lives D1-side only, but
 * the snapshot emit downstream of a successful claim still needs a
 * version bump so the projection writer's `excluded.version >= …`
 * guard lets the row update through (refreshing time_updated, etc).
 *
 * Type-narrowed to `workspace` rows so a misrouted call against a
 * list/template id surfaces as `NotFoundError`. Returns nothing on
 * success.
 */
export function bumpWorkspaceVersion(
    sql: SqlStorage,
    { workspaceId, version }: { workspaceId: string; version: number },
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type = 'workspace'
            AND time_deleted IS NULL;`,
        version,
        workspaceId,
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`bumpWorkspaceVersion()\` workspace "${workspaceId}" not found (changes=${changed})`,
        );
    }
}

/**
 * Update an entity row's description. Used by `setDescription`. An
 * empty string clears the description (the column defaults to ""; we
 * don't distinguish unset from empty).
 */
export function setEntityDescription(
    sql: SqlStorage,
    {
        entityId,
        description,
        version,
    }: { entityId: string; description: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            description = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST})
            AND time_deleted IS NULL;`,
        description,
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`setEntityDescription()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Replace an entity row's authorization_rules whole. Used by
 * `setListAuthRules`. Whole-replace is the simpler primitive; field-
 * by-field deltas can be layered on later if the UI needs them.
 *
 * Caller is responsible for any "do not lock yourself out" guards —
 * the SQL accepts whatever rules the mutator passes through. The DO
 * mutator is owner-gated (per `requiredRole`), so only an admin or
 * owner can issue this in the first place.
 */
export function setEntityAuthorizationRules(
    sql: SqlStorage,
    {
        entityId,
        authorization_rules,
        version,
    }: {
        entityId: string;
        authorization_rules: AuthorizationRules;
        version: number;
    }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            authorization_rules = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST})
            AND time_deleted IS NULL;`,
        JSON.stringify(authorization_rules),
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`setEntityAuthorizationRules()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Like {@link setEntityAuthorizationRules} but writes to the entity row
 * regardless of `time_deleted` — the trashed-inclusive counterpart of
 * {@link getEntityCasRow}. Used only by the account-deletion Phase 2
 * relinquish cascade (`relinquishOwnershipOnPurge`, GH #64): a purged
 * account can own or be a member of a *soft-deleted* entity, and the
 * live-only setter would match 0 rows and throw, permanently wedging the
 * account's purge. Callers pre-read the row via `getEntityCasRow`, so a
 * `changed !== 1` here is a genuine anomaly and still throws.
 */
export function setEntityAuthorizationRulesIncludingTrashed(
    sql: SqlStorage,
    {
        entityId,
        authorization_rules,
        version,
    }: {
        entityId: string;
        authorization_rules: AuthorizationRules;
        version: number;
    }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            authorization_rules = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST});`,
        JSON.stringify(authorization_rules),
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`setEntityAuthorizationRulesIncludingTrashed()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

/**
 * Re-point an entity row's `workspace_id` and bump its version. Used by
 * the `moveList` mutator (ADR 0011 §Phase 5 / "move a list between
 * workspaces"). `workspace_id` is a real top-level column — not a
 * `meta` key — so this mirrors `setEntityAuthorizationRules` (a
 * single-column UPDATE) rather than `setEntityMetaField`.
 *
 * Moving a list re-points its workspace-derived access grant: the
 * read-side fast path (`resolveSessionRole`) folds `workspace_id` into
 * the effective-role computation, so the post-commit catalog emit must
 * carry the new id for the list to appear under the destination
 * workspace (and disappear from the source). The push handler adds
 * `moveList` to `ENTITY_METADATA_MUTATORS` for exactly that reason.
 *
 * Type-narrowed to entity rows via `ENTITY_ROW_TYPES_SQL_LIST`; a
 * misrouted call against an item/group id writes zero rows and throws
 * `NotFoundError`.
 */
export function setEntityWorkspaceId(
    sql: SqlStorage,
    {
        entityId,
        workspace_id,
        version,
    }: { entityId: string; workspace_id: string; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            workspace_id = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type IN (${ENTITY_ROW_TYPES_SQL_LIST})
            AND time_deleted IS NULL;`,
        workspace_id,
        version,
        entityId
    );
    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`setEntityWorkspaceId()\` entity "${entityId}" not found (changes=${changed})`
        );
    }
}

// Narrow UPDATE for item value + version bumps. Used by the
// `setItemQuantity` mutator path.
export function setItemValueAndVersion(
    sql: SqlStorage,
    {
        itemId,
        value,
        version,
    }: { itemId: string; value: Quantity; version: number }
): void {
    sql.exec(
        `UPDATE list_elements
        SET
            value = ?,
            version = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?
            AND type = 'item'
            AND time_deleted IS NULL;`,
        JSON.stringify(value),
        version,
        itemId
    );

    const changed = affectedRows(sql);
    if (changed !== 1) {
        throw new NotFoundError(
            `\`setItemValueAndVersion()\` item "${itemId}" not found (changes=${changed})`
        );
    }
}

// JSON-stringify roundtrip used by CAS comparison. Stable for the
// shapes stored in list_elements (primitives, null, Quantity object).
function eq(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Field-level item update for the `setItemFields` mutator (umbrella
 * shape per ADR 0005). Replaces the previous whole-replace
 * `updateListItem` helper.
 *
 *  - `fields`   — keys to write. Only listed columns are touched;
 *                 everything else stays as-is.
 *  - `expected` — optional CAS pre-check. If present, compares each
 *                 listed key to the current row before writing; any
 *                 mismatch no-ops the entire mutation
 *                 (all-or-nothing per envelope, ADR 0005
 *                 §"Defensive conflict policy").
 */
export function updateListItemFields(
    sql: SqlStorage,
    {
        itemId,
        fields,
        expected,
        version,
    }: {
        itemId: string;
        fields: ListItemWritableFields;
        expected?: ListItemWritableFields;
        version: number;
    }
): FieldUpdateOutcome {
    if (Object.keys(fields).length === 0) return 'applied';

    if (expected && Object.keys(expected).length > 0) {
        const rows = sql
            .exec(
                `SELECT description, name, parent_element_ref,
                        references_entity_id, value
                 FROM list_elements
                 WHERE id = ?
                   AND type = 'item'
                   AND time_deleted IS NULL;`,
                itemId
            )
            .toArray();
        if (rows.length === 0) return 'gone';
        const row = rows[0] as Record<string, unknown>;
        for (const [k, v] of Object.entries(expected)) {
            // `value` is JSON-encoded in the column; everything else is
            // a primitive comparable as-is.
            const current =
                k === 'value' && typeof row[k] === 'string'
                    ? JSON.parse(row[k] as string)
                    : row[k];
            if (!eq(current, v)) return 'stale';
        }
    }

    const setClauses: string[] = [];
    const params: unknown[] = [];

    if ('description' in fields) {
        setClauses.push('description = ?');
        params.push(fields.description ?? '');
    }
    if ('name' in fields) {
        setClauses.push('name = ?');
        params.push(fields.name);
    }
    if ('parent_element_ref' in fields) {
        setClauses.push('parent_element_ref = ?');
        params.push(fields.parent_element_ref);
    }
    if ('references_entity_id' in fields) {
        setClauses.push('references_entity_id = ?');
        params.push(fields.references_entity_id);
    }
    if ('value' in fields) {
        setClauses.push('value = ?');
        params.push(JSON.stringify(fields.value));
    }
    setClauses.push('version = ?', 'time_updated = CURRENT_TIMESTAMP');
    params.push(version);
    params.push(itemId);

    sql.exec(
        `UPDATE list_elements SET ${setClauses.join(', ')}
         WHERE id = ?
           AND type = 'item'
           AND time_deleted IS NULL;`,
        ...params
    );
    return affectedRows(sql) === 1 ? 'applied' : 'gone';
}

// Read the CAS-relevant columns for one item by id. Returns `null`
// when the row is missing / soft-deleted. Used by bulk pre-checks.
function readItemForCAS(
    sql: SqlStorage,
    itemId: string
): Record<string, unknown> | null {
    const rows = sql
        .exec(
            `SELECT description, name, parent_element_ref,
                    references_entity_id, value
             FROM list_elements
             WHERE id = ?
               AND type = 'item'
               AND time_deleted IS NULL;`,
            itemId
        )
        .toArray();
    return rows.length === 0 ? null : (rows[0] as Record<string, unknown>);
}

function checkItemCAS(
    row: Record<string, unknown>,
    expected: ListItemWritableFields
): boolean {
    for (const [k, v] of Object.entries(expected)) {
        const current =
            k === 'value' && typeof row[k] === 'string'
                ? JSON.parse(row[k] as string)
                : row[k];
        if (!eq(current, v)) return false;
    }
    return true;
}

/**
 * Bulk field-level item update for `setItemsAtomic`. All-or-nothing
 * across the batch: pre-checks every entry's `expected` against
 * current state, and if any mismatch (`stale`) or missing row
 * (`gone`) is found, no entries are written. ADR 0005
 * §"Defensive conflict policy" — the whole envelope is the unit.
 *
 * The DO is single-threaded so the two-pass (check-all then write-all)
 * doesn't race against itself. Replays interleaved with other mutators
 * are serialized by the DO input gate.
 */
export function updateListItemsFieldsAtomic(
    sql: SqlStorage,
    {
        entries,
        version,
    }: {
        entries: ItemFieldsBatchEntry[];
        version: number;
    }
): FieldUpdateOutcome {
    if (entries.length === 0) return 'applied';

    // Pass 1: CAS pre-check every entry that has `expected`. Any
    // mismatch bails the whole batch.
    for (const entry of entries) {
        if (!entry.expected || Object.keys(entry.expected).length === 0) {
            continue;
        }
        const row = readItemForCAS(sql, entry.itemId);
        if (!row) return 'gone';
        if (!checkItemCAS(row, entry.expected)) return 'stale';
    }

    // Pass 2: apply all writes. `expected` is now redundant — already
    // checked — so call the single-update helper without it.
    for (const entry of entries) {
        const outcome = updateListItemFields(sql, {
            itemId: entry.itemId,
            fields: entry.fields,
            version,
        });
        // Only `gone` is possible here (row deleted between passes —
        // impossible in a single-threaded DO call). Defensive return.
        if (outcome !== 'applied') return outcome;
    }
    return 'applied';
}

/**
 * Field-level group update for the `setGroupFields` mutator. Same
 * shape as `updateListItemFields` against the `type = 'group'` row.
 */
export function updateListGroupFields(
    sql: SqlStorage,
    {
        groupId,
        fields,
        expected,
        version,
    }: {
        groupId: string;
        fields: ListGroupWritableFields;
        expected?: ListGroupWritableFields;
        version: number;
    }
): FieldUpdateOutcome {
    if (Object.keys(fields).length === 0) return 'applied';

    if (expected && Object.keys(expected).length > 0) {
        const rows = sql
            .exec(
                `SELECT description, name, parent_element_ref
                 FROM list_elements
                 WHERE id = ?
                   AND type = 'group'
                   AND time_deleted IS NULL;`,
                groupId
            )
            .toArray();
        if (rows.length === 0) return 'gone';
        const row = rows[0] as Record<string, unknown>;
        for (const [k, v] of Object.entries(expected)) {
            if (!eq(row[k], v)) return 'stale';
        }
    }

    const setClauses: string[] = [];
    const params: unknown[] = [];

    if ('description' in fields) {
        setClauses.push('description = ?');
        params.push(fields.description ?? '');
    }
    if ('name' in fields) {
        setClauses.push('name = ?');
        params.push(fields.name);
    }
    if ('parent_element_ref' in fields) {
        setClauses.push('parent_element_ref = ?');
        params.push(fields.parent_element_ref);
    }
    setClauses.push('version = ?', 'time_updated = CURRENT_TIMESTAMP');
    params.push(version);
    params.push(groupId);

    sql.exec(
        `UPDATE list_elements SET ${setClauses.join(', ')}
         WHERE id = ?
           AND type = 'group'
           AND time_deleted IS NULL;`,
        ...params
    );
    return affectedRows(sql) === 1 ? 'applied' : 'gone';
}

function readGroupForCAS(
    sql: SqlStorage,
    groupId: string
): Record<string, unknown> | null {
    const rows = sql
        .exec(
            `SELECT description, name, parent_element_ref
             FROM list_elements
             WHERE id = ?
               AND type = 'group'
               AND time_deleted IS NULL;`,
            groupId
        )
        .toArray();
    return rows.length === 0 ? null : (rows[0] as Record<string, unknown>);
}

function checkGroupCAS(
    row: Record<string, unknown>,
    expected: ListGroupWritableFields
): boolean {
    for (const [k, v] of Object.entries(expected)) {
        if (!eq(row[k], v)) return false;
    }
    return true;
}

/**
 * Bulk field-level group update for `setGroupsAtomic`. Symmetric to
 * `updateListItemsFieldsAtomic` against `type = 'group'` rows.
 */
export function updateListGroupsFieldsAtomic(
    sql: SqlStorage,
    {
        entries,
        version,
    }: {
        entries: GroupFieldsBatchEntry[];
        version: number;
    }
): FieldUpdateOutcome {
    if (entries.length === 0) return 'applied';

    for (const entry of entries) {
        if (!entry.expected || Object.keys(entry.expected).length === 0) {
            continue;
        }
        const row = readGroupForCAS(sql, entry.groupId);
        if (!row) return 'gone';
        if (!checkGroupCAS(row, entry.expected)) return 'stale';
    }

    for (const entry of entries) {
        const outcome = updateListGroupFields(sql, {
            groupId: entry.groupId,
            fields: entry.fields,
            version,
        });
        if (outcome !== 'applied') return outcome;
    }
    return 'applied';
}

// Idempotent: replayed mutations (the server's per-client mutation ID
// tracking is currently incorrect, so pushes can be replayed) are a
// no-op instead of a UNIQUE violation.
export function insertListItem(sql: SqlStorage, item: ListItem): void {
    sql.exec(
        `INSERT OR IGNORE INTO list_elements (
            id,
            name,
            description,
            parent_element_ref,
            references_entity_id,
            time_created,
            time_updated,
            type,
            value,
            version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        item.id,
        item.name,
        item.description ?? '',
        item.parent_element_ref,
        item.references_entity_id,
        Math.floor(item.time_created.getTime() / 1000),
        Math.floor(item.time_updated.getTime() / 1000),
        item.type,
        JSON.stringify(item.value),
        item.version
    );
}

/**
 * Insert a group row. Symmetric to `insertListItem` — groups and items
 * share the `list_elements` table and differ only in which columns they
 * populate (a group carries `child_element_refs`; an item carries
 * `value` / `references_entity_id`). `INSERT OR IGNORE` keeps it
 * idempotent under mutation retry, matching `insertListItem`.
 *
 * Used by the fork path (`mintFromBlank`) to copy a Blank Template's
 * groups into a freshly-minted List in one mutation; there is no
 * standalone `createListGroup` mutator yet.
 */
export function insertListGroup(sql: SqlStorage, group: ListGroup): void {
    sql.exec(
        `INSERT OR IGNORE INTO list_elements (
            id,
            name,
            description,
            parent_element_ref,
            child_element_refs,
            time_created,
            time_updated,
            type,
            version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        group.id,
        group.name,
        group.description ?? '',
        group.parent_element_ref,
        JSON.stringify(group.child_element_refs),
        Math.floor(group.time_created.getTime() / 1000),
        Math.floor(group.time_updated.getTime() / 1000),
        group.type,
        group.version
    );
}

export function appendChildElementRef(
    sql: SqlStorage,
    parentId: string,
    childId: string
): void {
    const row = sql
        .exec(
            `SELECT child_element_refs
            FROM list_elements
            WHERE id = ? AND time_deleted IS NULL
            LIMIT 1;`,
            parentId
        )
        .next();

    if (row.done) {
        throw new NotFoundError(
            `\`appendChildElementRef()\` parent "${parentId}" not found`
        );
    }

    const raw = row.value['child_element_refs'];
    const refs: string[] = raw ? JSON.parse(raw as string) : [];
    if (refs.includes(childId)) return;

    refs.push(childId);

    sql.exec(
        `UPDATE list_elements
        SET child_element_refs = ?,
            time_updated = CURRENT_TIMESTAMP
        WHERE id = ?;`,
        JSON.stringify(refs),
        parentId
    );
}

/**
 * Move `childId` to `toIndex` within `parentId`'s `child_element_refs`
 * array. The id must already be in the array; cross-parent moves go
 * through `setItemFields` / `setGroupFields` (parent_element_ref).
 *
 * `expectedFromIndex` is the optional CAS guard used by undo —
 * silently no-ops if another client moved the same child in the
 * interim. Per ADR 0005's defensive policy.
 *
 * Bumps the parent's version because pull-rebase keys diffing off
 * entity-row version; without the bump the array change wouldn't
 * propagate.
 */
export function reorderChildElement(
    sql: SqlStorage,
    {
        parentId,
        childId,
        toIndex,
        expectedFromIndex,
        version,
    }: {
        parentId: string;
        childId: string;
        toIndex: number;
        expectedFromIndex?: number;
        version: number;
    }
): FieldUpdateOutcome {
    const rows = sql
        .exec(
            `SELECT child_element_refs FROM list_elements
             WHERE id = ? AND time_deleted IS NULL;`,
            parentId
        )
        .toArray();
    const row = rows[0];
    if (!row) return 'gone';

    const raw = row['child_element_refs'];
    const refs: string[] = raw ? JSON.parse(raw as string) : [];
    const fromIndex = refs.indexOf(childId);
    if (fromIndex === -1) return 'gone';

    if (expectedFromIndex !== undefined && fromIndex !== expectedFromIndex) {
        return 'stale';
    }

    // Clamp target into [0, len - 1]. After splice-remove the array is
    // one shorter; clamp to the post-remove length minus one.
    const removed = [...refs];
    removed.splice(fromIndex, 1);
    const clamped = Math.max(0, Math.min(toIndex, removed.length));
    if (clamped === fromIndex) return 'applied'; // no-op move

    removed.splice(clamped, 0, childId);

    sql.exec(
        `UPDATE list_elements
         SET child_element_refs = ?,
             version = ?,
             time_updated = CURRENT_TIMESTAMP
         WHERE id = ?;`,
        JSON.stringify(removed),
        version,
        parentId
    );
    return 'applied';
}

// I don't know how this function might be used yet.
// Expect changes.
//
// Consider:
// - Should we require that the element not be *already* deleted?
export function setElementAsDeleted(
    sql: SqlStorage,
    elementId: string
    // mutation: Mutation
) {
    sql.exec(
        `UPDATE list_elements SET
            time_deleted = CURRENT_TIMESTAMP
        WHERE id = ?
            AND time_deleted IS NULL`,
        elementId
        // mutation.timestamp_server
    );

    const EXPECTED_CHANGES = 1;

    return affectedRows(sql) === EXPECTED_CHANGES;

    // I think you'd call `createMutation` directly, no?
    // A deletion is a "side effect" of a mutation, so it
    // shouldn't trigger `createMutation`.
    // createMutation(sql, mutation);
}

/**
 * Append a row to the mutation log. Envelope fields land in their own
 * columns (`account_id`, `timestamp_client`, `client_id`, `id`, `name`)
 * — they are first-class. `args` carries only the per-mutator BODY (no
 * envelope re-stuffing), stringified for the audit trail.
 */
/**
 * Idempotently ensure the `mutations.credential_id` column exists (ADR
 * 0022 §5). Fresh DOs get it from the `CREATE TABLE` above, but DOs
 * initialized before this column landed won't — and the DO has no
 * migration framework. `ALTER TABLE ... ADD COLUMN` is the one safe
 * online schema change in SQLite; re-running it throws "duplicate column
 * name", which we swallow. Call once per DO load (the caller guards with
 * an in-memory flag so this is at most one cheap exec per instance).
 */
export function ensureMutationsCredentialColumn(sql: SqlStorage) {
    try {
        sql.exec('ALTER TABLE mutations ADD COLUMN credential_id TEXT DEFAULT NULL;');
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Already present — the expected steady state. Anything else is real.
        if (!/duplicate column name/i.test(message)) {
            console.log('`ensureMutationsCredentialColumn()` error:', message);
            throw new UnexpectedError();
        }
    }
}

export function setMutation(
    sql: SqlStorage,
    envelope: MutationEnvelope,
    bodyArgs: unknown,
    status: MutationStatus,
    /**
     * The acting issued-credential id (ADR 0022 §5), server-resolved at
     * the request→Account seam and threaded down request-scoped. NULL for
     * interactive sessions and anonymous requests (no token).
     */
    actingCredentialId: string | null = null,
    /**
     * The audit-log author (GH #111), chosen by the DO: the envelope's
     * held claim, else the request's resolved account (see `auditAuthor`
     * in `durable_object.ts`). Defaults to the envelope claim for callers
     * that predate the server-side stamp.
     */
    authorAccountId: string | null = envelope.accountId ?? null
) {
    if (!status) {
        throw new ValidationError('missing/invalid mutation status');
    }

    const timestampClientSec = envelope.timestamp_client
        ? Math.floor(envelope.timestamp_client.getTime() / 1000)
        : null;

    try {
        sql.exec(
            `INSERT INTO mutations (
                id,
                client_id,
                account_id,
                credential_id,
                args,
                name,
                status,
                timestamp_client,
                timestamp_server
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP);`,
            envelope.id,
            envelope.clientID,
            authorAccountId,
            actingCredentialId,
            JSON.stringify(bodyArgs ?? {}),
            envelope.name,
            status,
            timestampClientSec
        );
    } catch (error) {
        console.log('`setMutation()` query error:', error);
        throw new UnexpectedError();
    }
}

/**
 * One row of the mutation log, shaped for the audit-log read path.
 * `seq` is the SQLite rowid — an opaque, monotonically-increasing
 * insertion cursor (newer rows have larger values), used for "load
 * older" pagination without depending on clock resolution.
 *
 * `timestamp_server` is normalized to unix **seconds** here: the column
 * is written with `CURRENT_TIMESTAMP`, which SQLite stores as a UTC
 * datetime *string* despite the INTEGER affinity, so we `strftime` it
 * back to an epoch at read time. `timestamp_client` is already epoch
 * seconds (or null) as written by `setMutation`.
 */
export type MutationLogEntry = {
    seq: number;
    id: number;
    client_id: string;
    account_id: string | null;
    /** Acting issued-credential id (ADR 0022 §5); null for interactive sessions. */
    credential_id: string | null;
    name: string;
    status: string;
    /**
     * The raw stringified mutation body, exactly as stored. Kept as a
     * string (not a parsed object) deliberately: Cloudflare's RPC stub
     * typing collapses `unknown` to `never` and chokes on a recursive
     * JSON type across the DO boundary, so consumers `JSON.parse` this
     * themselves. Null when the column was empty/unparseable.
     */
    args: string | null;
    timestamp_client: number | null;
    timestamp_server: number | null;
};

/**
 * Read the entity's mutation log, newest-first, for the audit-log
 * surface (ADR 0005's history table; per-entity, owner-gated at the
 * HTTP boundary). Pass the `seq` of the last row from the previous page
 * as `before` to fetch older entries. `limit` is clamped to [1, 200].
 */
export function getMutationLog(
    sql: SqlStorage,
    opts: { limit?: number; before?: number | null } = {},
): MutationLogEntry[] {
    const limit = Math.max(1, Math.min(Math.trunc(opts.limit ?? 50), 200));
    const before =
        opts.before == null || !Number.isFinite(opts.before)
            ? null
            : Math.trunc(opts.before);

    const columns = `rowid AS seq, id, client_id, account_id, credential_id, name, status, args,
            timestamp_client,
            CAST(strftime('%s', timestamp_server) AS INTEGER) AS timestamp_server`;

    const cursor =
        before == null
            ? sql.exec(
                  `SELECT ${columns}
                    FROM mutations
                    ORDER BY rowid DESC
                    LIMIT ?`,
                  limit,
              )
            : sql.exec(
                  `SELECT ${columns}
                    FROM mutations
                    WHERE rowid < ?
                    ORDER BY rowid DESC
                    LIMIT ?`,
                  before,
                  limit,
              );

    const entries: MutationLogEntry[] = [];
    for (const row of cursor) {
        entries.push({
            seq: Number(row.seq),
            id: Number(row.id),
            client_id: String(row.client_id),
            account_id: row.account_id == null ? null : String(row.account_id),
            credential_id:
                row.credential_id == null ? null : String(row.credential_id),
            name: String(row.name),
            status: String(row.status),
            args: typeof row.args === 'string' ? row.args : null,
            timestamp_client:
                row.timestamp_client == null ? null : Number(row.timestamp_client),
            timestamp_server:
                row.timestamp_server == null ? null : Number(row.timestamp_server),
        });
    }
    return entries;
}

export function setListItemValue(sql: SqlStorage, listItem: ListItem) {
    // Lots of this will need to be stringified, no?
    // const cursor = sql.exec(
    //     `UPDATE list_elements SET
    //         child_element_refs = ?,
    //         description = ?,
    //         name = ?,
    //         parent_element_ref = ?,
    //         time_created = ?, -- not sure about this, should be checked before write, no?
    //         time_updated = ?,
    //         type = ?,
    //         value = ?,
    //         version = ?
    //     WHERE id = ?
    //         AND time_deleted = null`
    let stringified = '';
    try {
        stringified = JSON.stringify(listItem.value);
    } catch (error) {
        console.error(
            "`setListItemValue()` error stringifying list item's value:",
            error
        );
        throw new UnexpectedError();
    }

    sql.exec(
        `UPDATE list_elements SET
            time_updated = CURRENT_TIMESTAMP,
            value = ?
        WHERE id = ?
            AND time_deleted = null;`,
        stringified,
        listItem.id
    );

    const EXPECTED_CHANGES = 1;

    return affectedRows(sql) === EXPECTED_CHANGES;
}

export function setReplicacheClientGroup(
    sql: SqlStorage,
    clientGroup: ReplicacheClientGroup
) {
    // TODO: once auth is wired through push, UPDATE account_id when a
    // previously-anonymous group becomes associated with an account.
    sql.exec(
        `INSERT OR IGNORE INTO replicache_client_groups (id, account_id)
        VALUES (?, ?);`,
        clientGroup.id,
        clientGroup.accountId
    );

    for (const client of clientGroup.clients) {
        const lastRefusal = client.lastRefusal ? JSON.stringify(client.lastRefusal) : null;
        sql.exec(
            `UPDATE replicache_clients
            SET last_modified_version = ?, last_mutation_id = ?, last_refusal = ?
            WHERE id = ?;`,
            client.lastModifiedVersion,
            client.lastMutationId,
            lastRefusal,
            client.id
        );
        const updateChanges = affectedRows(sql);

        console.log(
            '`setReplicacheClientGroup()` UPDATE query changes:',
            updateChanges,
            'expected:',
            0 // would expect 1 if we already had the client in the DB
        );

        if (updateChanges === 0) {
            // Assume there was no row to update, so it's a new client.
            // Insert it.
            sql.exec(
                `INSERT INTO replicache_clients (
                    id,
                    client_group_id,
                    last_modified_version,
                    last_mutation_id,
                    last_refusal
                ) VALUES (
                    ?, ?, ?, ?, ?
                );`,
                client.id,
                clientGroup.id,
                client.lastModifiedVersion,
                client.lastMutationId,
                lastRefusal
            );

            const insertChanges = affectedRows(sql);
            const EXPECTED_CHANGES = 1;
            if (insertChanges !== EXPECTED_CHANGES) {
                console.error(
                    '`setReplicacheClientGroup()` INSERT query changes - got:',
                    insertChanges,
                    'expected:',
                    EXPECTED_CHANGES
                );
                // A new client we just tried to INSERT must land exactly one
                // row; anything else means the client group is missing state
                // a downstream pull would read as complete. Fail loudly
                // rather than swallow it.
                throw new UnexpectedError('replicache client not inserted');
            }
        }
    }
}

/**
 * Client-group id prefixes that identify a *stable, single-writer*
 * identity the platform re-uses forever, and so must NEVER be garbage-
 * collected (GH #35). These writers rely on `last_mutation_id`
 * continuity across their (possibly long-idle) lifetime: reaping one and
 * letting it return would reset the server's view to `lastMutationID: 0`
 * and re-apply already-acked mutations — the double-apply bug arch-review
 * #5 closed.
 *
 *   - `cg_cascade:<workspaceId>` — the workspace DO's cascade writer
 *     (`workspace/cascade.ts`); one row-pair per workspace, forever.
 *   - `cg_signup_<accountId>`    — the personal-workspace mint at signup
 *     (`workspace/service.ts`); one-shot but re-converges on retry.
 *   - `cg_cli:`                  — reserved for a future stable operator
 *     identity for `djibb promote` (GH #35 "Also worth deciding").
 *   - `cg_purge:<accountId>`     — the account-deletion Phase 2 purge
 *     writer (`auth/purge.ts`, GH #64) that drives
 *     `relinquishOwnershipOnPurge` into each owned entity. One row-pair
 *     per purged account per owned entity; the purge sweep is idempotent
 *     and can retry across days, so its `last_mutation_id` continuity
 *     must survive however far the list has advanced in between.
 *
 * Anonymous `contribute` / browser clients use random `cg_...` ids that
 * match none of these, so they remain eligible for GC.
 */
const GC_RESERVED_CLIENT_GROUP_PREFIXES = [
    'cg_cascade:',
    'cg_signup_',
    'cg_cli:',
    'cg_purge:',
] as const;

/**
 * Garbage-collect Replicache bookkeeping rows in the entity DO's SQLite
 * (GH #35). `handlePush` persists a `replicache_clients` +
 * `replicache_client_groups` row-pair per client; on a public write
 * surface (`djibb contribute` against a `submitter` list) every
 * contribution mints a fresh one-shot client, so the tables grow without
 * bound and nothing ever reclaims them.
 *
 * The reclamation signal is **version lag**: a one-shot writer's
 * `last_modified_version` freezes at the list version it wrote against,
 * so as the list advances it falls arbitrarily far behind, while a client
 * that keeps pushing stays current. We drop any client more than
 * `maxVersionLag` versions behind `currentVersion`, then drop any client
 * group left with no clients. This is Replicache's documented "collect
 * clients far behind the current version" pattern.
 *
 * **Residual double-apply risk (not eliminated, only bounded).** A
 * *non-reserved* interactive client that goes idle while a high-churn
 * list advances past the threshold gets reaped; if it later returns with
 * a higher local `lastMutationID`, the server (now rowless) reports 0 and
 * re-applies its already-acked mutations — the same class of bug the
 * reserved-prefix exclusion prevents for stable writers. `maxVersionLag`
 * is the only lever: set it comfortably above the max plausible
 * idle-then-return window for a real editor. A tune knob, not a proof of
 * safety — the reserved prefixes get certainty; everyone else gets a
 * threshold.
 *
 * Reserved single-writer identities (`GC_RESERVED_CLIENT_GROUP_PREFIXES`)
 * are excluded outright — see that constant. Callable every reconcile
 * tick: when `currentVersion <= maxVersionLag` the cutoff is
 * non-positive and both DELETEs no-op — e.g. a **list still younger than
 * `maxVersionLag` versions** (a workspace DO never reaches here at all:
 * `handleReconcile` early-returns when `getEntityId` finds no
 * list/template row).
 *
 * Returns the number of client + client-group rows deleted (for logging).
 */
export function garbageCollectReplicacheClients(
    sql: SqlStorage,
    currentVersion: number,
    maxVersionLag: number
): { clientsDeleted: number; clientGroupsDeleted: number } {
    const cutoff = currentVersion - maxVersionLag;
    if (cutoff <= 0) {
        // Nothing can be strictly below a non-positive cutoff
        // (`last_modified_version` is a non-negative version), so skip
        // the writes entirely.
        return { clientsDeleted: 0, clientGroupsDeleted: 0 };
    }

    // Match the reserved prefixes *literally*: `_` (and `%`) are LIKE
    // wildcards, so a bare `cg_signup_%` would spare unrelated ids — hence
    // the ESCAPE clause + escaped patterns.
    const notReserved = GC_RESERVED_CLIENT_GROUP_PREFIXES.map(
        () => `client_group_id NOT LIKE ? ESCAPE '\\'`
    ).join(' AND ');
    const reservedPatterns = GC_RESERVED_CLIENT_GROUP_PREFIXES.map(
        (p) => `${p.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`
    );

    sql.exec(
        `DELETE FROM replicache_clients
        WHERE last_modified_version < ?
            AND ${notReserved};`,
        cutoff,
        ...reservedPatterns
    );
    const clientsDeleted = affectedRows(sql);

    // Reap client groups orphaned by the delete above (no remaining
    // clients). No reserved-prefix guard needed here: reserved clients are
    // never deleted, so a reserved group always retains ≥1 client and the
    // orphan subquery already spares it (and a genuinely clientless
    // reserved group is harmless to drop — `INSERT OR IGNORE` recreates
    // it; continuity lives in the client row, not the group row).
    sql.exec(
        `DELETE FROM replicache_client_groups
        WHERE id NOT IN (
            SELECT DISTINCT client_group_id FROM replicache_clients
        );`
    );
    const clientGroupsDeleted = affectedRows(sql);

    return { clientsDeleted, clientGroupsDeleted };
}
