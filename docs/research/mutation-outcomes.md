# Research: telling a client what happened to each pushed mutation

- **Date:** 2026-12-06
- **Question:** How should djibb's client protocol report the outcome of each pushed mutation? There are two concerns: (A) malformed or invalid args, which are caller bugs and should fail fast with a message for the developer, and (B) domain refusals the user must see, carried as a stable reason code. Three sub-questions follow: how to avoid wedging the push queue, how a caller without a websocket gets outcomes, and how outcomes relate to pull read-back.
- **Related:** GH #160, ADR 0005, ADR 0006, ADR 0009, ADR 0020
- **Status:** Findings and options only. No design has been chosen.

## Prior art (primary sources)

### Replicache: no outcome channel, only `lastMutationID`

- The server marks a mutation processed by returning "a `lastMutationID` in the `PullResponse` greater than or equal to its mutation id. Replicache will continue retrying a mutation until the server marks the mutation processed in this way." ([server-push §mutation-status](https://doc.replicache.dev/reference/server-push#mutation-status))
- "**If a mutation is invalid or cannot be handled, the server must still mark the mutation as processed** by updating the `lastMutationID`. Otherwise, the client will keep trying to send the mutation and be blocked forever." For a temporary error, the server may abort without bumping the lmid, but "Temporary errors block synchronization and thus should be used carefully." ([§error-handling](https://doc.replicache.dev/reference/server-push#error-handling), source: [`replicache-doc/docs/reference/server-push.md`](https://github.com/rocicorp/mono/blob/main/packages/replicache-doc/docs/reference/server-push.md))
- "The response body to the push endpoint is ignored." On status codes: "`401` … Replicache will reauthenticate using `getAuth`. All other status codes are considered to be errors. Replicache will exponentially back off". (same page)
- `PushResponse = ClientStateNotFoundResponse | VersionNotSupportedResponse`, which is `{error:'ClientStateNotFound'}` or `{error:'VersionNotSupported', versionType?}`. Both are protocol errors that cover the whole push. Neither reports on a single mutation. ([`pusher.ts`](https://github.com/rocicorp/mono/blob/main/packages/replicache/src/pusher.ts), `error-responses.ts`)
- Errors as data: the docs give it one sentence. A mutator that fails during rebase "may add an error message to the client view that the UI displays" ([how-it-works](https://doc.replicache.dev/concepts/how-it-works)). The BYOB sample leaves it as a TODO: "You can store state here in the database to return to clients to provide additional info about errors."
- Examples use an error-mode re-run. [`todo-row-versioning/server/src/push.ts`](https://github.com/rocicorp/todo-row-versioning/blob/main/server/src/push.ts) does `catch (e) { await processMutation(userID, push.clientGroupID, mutation, true); }`. In error mode the mutator is skipped, but `putClient(... lastMutationID: nextMutationID)` still runs.
- Rollback: "Once the authoritative server result is known, Replicache reverts the optimistic version completely." ([tutorial](https://doc.replicache.dev/tutorial/adding-mutators))

### Zero: a result for every mutation, persisted in the same transaction as the lmid bump

- [`zero-protocol/src/mutation.ts`](https://github.com/rocicorp/mono/blob/main/packages/zero-protocol/src/mutation.ts):
  ```ts
  const appErrorSchema = v.object({ error: v.literal('app'),
    // The user can return any additional data here
    message: v.string().optional(), details: jsonSchema.optional() });
  const zeroErrorSchema = v.object({ error: v.union(
    v.literal('oooMutation'), v.literal('alreadyProcessed')), details: jsonSchema.optional() });
  const mutationOkSchema = v.object({ data: jsonSchema.optional() });
  ```
  App errors and protocol errors are separate types. Failures that cover the whole push (`http`, `unsupportedPushVersion`) are now sent as a connection-level `['error', …]` message.
- Server error mode is in [`zero-server/src/process-mutations.ts`](https://github.com/rocicorp/mono/blob/main/packages/zero-server/src/process-mutations.ts). If the mutator throws, the server re-runs the transaction without the mutator. That re-run bumps the lmid and calls `writeMutationResult(makeAppErrorResponse(...))` in the same transaction. A throw before the transaction starts follows the same rule: "We still need to bump the LMID for this mutation and persist the error so that the client knows it failed." If the retry also fails, the server throws and the push is retried.
- `ApplicationError(message, {details})` is the error type mutators throw to send structured data back. Any other thrown error is wrapped in one. ([`application-error.ts`](https://github.com/rocicorp/mono/blob/main/packages/zero-protocol/src/application-error.ts))
- Client: `z.mutate(...)` returns `.client` and `.server` promises. Both resolve to `{type:'success'} | {type:'error', error}` and do not reject. "The mutation is skipped and the next mutation runs as normal. The optimistic mutation on the client will be reverted." ([docs/mutators](https://zero.rocicorp.dev/docs/mutators))
- Why the result is persisted: [`mutation-tracker.ts`](https://github.com/rocicorp/mono/blob/main/packages/zero-client/src/client/mutation-tracker.ts) settles every outstanding mutation with id ≤ lmid as a *success*. The source says: "The only way to ensure that all API server responses are received would be to have the API server write them to the DB while writing the LMID."
- zbugs puts stable codes in `details`: `MutationErrorCode = { NOT_LOGGED_IN, NOT_AUTHORIZED, NOTIFICATION_FAILED, ENTITY_NOT_FOUND }` and `new MutationError(...)` produces `details: {code, id}` ([`apps/zbugs/shared/error.ts`](https://github.com/rocicorp/mono/blob/main/apps/zbugs/shared/error.ts)). The UI reads only the `.client` result. I found no zbugs UI that maps `.server` codes to copy (partially verified).

### Others

- **PowerSync** has the closest match to djibb's skip-and-ack. "Your write endpoint tells `uploadData()` that it rejected the write, preferably with a 2xx response that includes the reason … the queue keeps moving." "To show the user why … return the reason in the 2xx response, or write it to a table that syncs back to the client." "The client has no explicit rollback operation." ([handling write validation errors](https://docs.powersync.com/handling-writes/handling-write-validation-errors))
- **Convex** uses RPC-style mutations. `ConvexError` data reaches the client on `.data`, for example `{message, code, severity}` ([application errors](https://docs.convex.dev/functions/error-handling/application-errors)). The HTTP API returns `status: "error"`, `errorMessage` and `errorData` ([http-api](https://docs.convex.dev/http-api)). This is a model for callers that don't use a websocket.
- **ElectricSQL** sends writes through the app's own API. "If the request fails, delete the local write from the optimistic state," and it rolls back individual writes ([writes guide](https://electric.ax/docs/guides/writes)). It has no protocol-level result shape.
- **Skipped: LiveStore, Triplit, Linear.** I found no primary-source design for per-mutation rejection in any of them.

## djibb today

### How it works

- Every push mutation goes through `_handlePush` and then `handleMutation` (`packages/server-cf/src/list/durable_object.ts` ~1160–1710). The async preflight (`runMutationPreflight`, ~709–900) runs for `PREFLIGHTED_MUTATORS` and returns `{status, reason, message}`.
- Interactive clients get the `mutation_outcome` websocket frame from `emitMutationOutcome` (~2482). It is unicast by clientID tag (ADR 0006), and it is dropped if no tagged socket exists.
- Non-interactive clients send `X-Djibb-Push-Outcomes`. They get back `{refusals: PushMutationRefusal[]}` (`list/fetch.ts` ~588). `@djibb/client`'s `pushMutation` turns a non-empty list into a thrown `PushRefusedError` (`packages/client/src/oneshot.js`). The `PushRefusal` typedef is in `oneshot.js`, not `types.d.ts`.
- The status taxonomy is `auth | stale | gone | precondition`, plus `skipped` on HTTP only (`packages/protocol/src/websocket/constants.ts`). Success is implicit.
- In djibb-com, `withUndo.handleOutcome` drops the matching undo and redo entries, and `UndoToast` prefers the server `message`, falling back to generic copy per status. Only workspace slug settings map a `reason` to the app's own copy (`SLUG_FAILURE_REASONS`). `append_limit` has no handling in djibb-com.

### Where each failure goes (verified against code)

| Failure | lmid acked? | WS frame | HTTP refusal |
|---|---|---|---|
| Preflight fail (invite, accept, slug, move, mint) | yes | status, reason, message | same |
| Role gate, authenticated | yes | `auth` | `auth` + reason |
| Role gate, unauthenticated | **no, throws (retry)** | `auth` | none (HTTP 4xx) |
| Terminal mutator from a bearer credential | yes | `auth` (no reason) | `auth` + reason |
| Mutator *returns* `stale` / `gone` (CAS) | yes | `stale` / `gone` | **none** (logged as `succeeded`) |
| Unknown mutator, or args fail `argsSchema` (zod) | yes | **none** | `skipped` + free-text reason |
| Envelope parse failure | yes | none | **none** |
| `AppendLimitError` | yes | `precondition`/`append_limit` | same |
| Any other `DjibbError` thrown in a mutator (`NotFoundError`, `ValidationError`, `BadMutationError`, plain `FailedPreconditionError`) | yes | **none** | **none** |
| Non-`DjibbError` (e.g. `SingleOwnerInvariantError extends Error`) | **no, 500 (retry)** | none | none (HTTP 5xx) |
| Mutation id from the past / future | past: acked; future: not | none | none |

**Corrections to the brief's known facts:**
- **Zod `argsSchema` failures do reach HTTP.** `executeServerMutation` returns `status:'skipped'` and the parse error as text, and `handleMutation` turns that into a `skipped` refusal. The failures that are fully silent are the `ValidationError`s that mutator bodies *throw* (`initList`, `mintFromBlank`, `createWorkspace`, `initFromTemplate`) and the other `DjibbError`s in the table above.
- **"Second owner" does not reach HTTP as plain success.** `SingleOwnerInvariantError` extends `Error`, so it becomes `UnexpectedError`, then HTTP 500, and Replicache retries it forever. That wedges the queue. `assertSingleOwner` also runs before the CAS check in `setListAuthRules`. #160 says this case returns plain success, so a test should settle it.

## Gaps in djibb

1. **Two transports, two different subsets.** The websocket misses args parse and envelope failures. HTTP misses `stale` and `gone`. Neither carries thrown `DjibbError`s. Nothing builds the outcome in one place.
2. **`NotFoundError` is silent.** About 20 mutators throw it when the target is missing, and that is semantically `gone`. Only CAS-aware mutators return `gone`.
3. **A CAS no-op is recorded as a commit.** A `stale` or `gone` return sets `mutationStatus='succeeded'` and `didMutate=true`. The list version bumps, the log says succeeded, and the post-commit fold runs (`setListAuthRules` is in the snapshot-dirtying set).
4. **One queue-wedge path remains.** Mutator invariant errors that aren't `DjibbError`s produce a 500 and are retried forever, which is the exact failure ADR 0020 exists to prevent.
5. **(A) is caught only on the server.** The shared client mutator wrapper passes args through without `argsSchema.parse`, and `pushMutation` sends any args. A caller bug comes back as a `skipped` refusal at best, and as nothing at worst.
6. **Status and reason are mixed together.** `skipped` is a transport artefact, not a domain category. `reason` is sometimes a stable code (`append_limit`, `slug_taken`), sometimes a role-gate sentence, and sometimes zod output. No registry of codes exists per mutator.
7. **Outcomes are fire-and-forget.** A closed tab, an untagged socket or a reconnect loses the outcome (ADR 0006 "drop"). Read-back by pull shows the rollback but never the *why*. Zero persists results for exactly this reason.
8. **The unauthenticated `auth` frame is ambiguous.** The frame fires on the throw-and-retry branch, so the client toasts `auth` for a mutation that will land later after re-auth.
9. **App copy depends on server prose.** `UndoToast` prefers `message` over reason-code mapping, which runs against "each app maps the code to its own copy".
10. **The CAS comparison depends on key order** (`JSON.stringify`, #160).

## Comparison

| | Outcome channel | Record shape | App vs protocol split | Queue rule | Non-interactive | Survives lost response |
|---|---|---|---|---|---|---|
| Replicache | none (lmid only) | n/a | protocol only (`ClientStateNotFound`, `VersionNotSupported`) | must ack invalid mutations; error mode re-run | none | n/a |
| Zero | push response + poke | `{id, result: {data?} \| {error:'app', message?, details?} \| {error:'alreadyProcessed'}}` | explicit; app codes in `details` | error-mode tx bumps lmid + writes result | `.server` promise | **yes**, result row in the lmid tx |
| PowerSync | 2xx body or synced table | app-defined | app-defined | mark complete, keep moving | response body | if written to a synced table |
| Convex | RPC result | `ConvexError.data` / `errorData` | `ConvexError` vs redacted | n/a (no queue) | HTTP API `status:'error'` | n/a |
| **djibb** | WS frame + opt-in HTTP body | `{mutationId, status, reason?, message?}` | not split (`skipped` mixes them) | skip-and-ack, except unauthenticated role gate and non-`DjibbError` | opt-in header, partial | **no** |

## Candidate designs

All three assume one fix up front: refusals are produced by a single function in `handleMutation`, so the websocket and HTTP get the same record. The designs differ in shape, how (A) is handled, and durability.

### D1: Tighten what exists

- **Record:** keep `{mutationId, status, reason, message?}`.
- **Status:** a closed category enum. `skipped` is replaced by `invalid` for (A). The (B) categories stay `auth | stale | gone | precondition`.
- **Reason:** a stable `snake_case` code, required on every refusal. Free text moves to `message`.
- **Mapping:** `NotFoundError` becomes `gone`. `ValidationError` and `BadMutationError` become `invalid`. `SingleOwnerInvariantError` becomes a `DjibbError` and maps to `invalid`. A CAS `stale` or `gone` return becomes a refusal with `didMutate=false`.
- **(A):** `pushMutation` parses `Mutations[name].argsSchema` from `@djibb/protocol` before sending and throws locally. The web wrapper does the same before calling the client mutator.
- **HTTP:** the opt-in header is unchanged.
- **Tradeoffs:** smallest change, and no wire break for djibb-com. Outcomes stay fire-and-forget (gap 7), and reason codes stay convention, not types.

### D2: Typed results in the Zero style

- **Record:** the push answers every mutation with `{id, result}`, where `result` is one of:
  - `{ok:true}`
  - `{error:'refused', category, code, details?}` for (B)
  - `{error:'invalid', issues}` for (A)
  - `{error:'protocol', kind:'unknown_mutator'|'malformed'|'already_processed'}`
- **Codes:** each mutator declares its codes in its protocol definition (`refusals: ['append_limit', …] as const`). Mutators raise them with `throw new Refusal(code, details)`, which replaces `return {status}`. Apps get a typed union of codes per mutator, and the `category` drives generic fallback copy.
- **(A):** the same shared zod schemas validate on the client, and the server re-validates as defence. The server's `invalid` carries the zod issues for developers.
- **HTTP:** explicit `ok` entries let one-shot callers confirm a write without reading it back (the Hush workaround in #160). The header could stay, or this could become a versioned push response.
- **Tradeoffs:** the clearest split between (A) and (B), and type-checked app copy. It touches every mutator that returns `stale` or `gone`, and it is a bigger change to the client API. It is still fire-and-forget over the websocket.

### D3: Errors as data, persisted with the ack

- **Record:** D1 or D2 shape, written to a DO table (`mutation_outcomes` keyed by `(clientID, mutationID)`) in the same `transactionSync` as the lmid bump. This is Zero's invariant.
- **Delivery:** the websocket frame becomes a hint. The canonical copy arrives through pull, as client-scoped keys (e.g. `outcome/<clientID>/<mid>`) in the patch, or through `GET /outcomes?client=…&since=…`.
- **HTTP:** a non-interactive caller reads the push body, or asks again after a dropped response.
- **Tradeoffs:**
  - Fixes gap 7, and unifies outcomes with read-back: the rollback and its reason arrive in the same pull.
  - Costs storage and needs GC, for example pruning a row once the client's lmid has moved past it plus a TTL. The version-lag GC from #35 is a natural place for that.
  - Reopens the append-cap growth vector unless refusals are rate-limited or capped. ADR 0021 chose *not* to log refused appends for this reason.
  - Pull patches are per client group, so outcome keys must be filtered by clientID on read.

## Open questions for the decision

- Should the unauthenticated role-gate branch emit anything, given that the mutation will retry?
- Does `invalid` reach end users at all, or is it developer-only (logs and the HTTP body)?
- Is gap 3 (a CAS no-op counted as a commit) a bug to fix regardless of which design is chosen?
