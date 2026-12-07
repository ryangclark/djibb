# ADR 0006: The service finds its entities at ids derived from a secret

- **Status:** Accepted (provisional); the audit-log and race rules re-checked at build (S7, GH #135)
- **Date:** 2026-12-05
- **Layer:** Hush service (no protocol change)
- **Decided in:** GH #113 (map: GH #76). Builds on Hush ADR 0002 (the service owns hidden entities), ADR 0003 (one Claims entity per Wishlist) and ADR 0005 (inboxes and rosters).

The Hush service keeps no store of its own, yet must map each Wishlist to its Claims entity, each account to its inbox and each Exchange to its roster, and must never create two of any of them when calls race. It does this by **computing** each entity's id from a secret key and the source id, so finding an entity and creating it are the same operation.

## The shape

- **Derived ids.** `Claims(W) = l/` + `enc(HMAC(key, "claims:" + W))`, likewise `"inbox:" + accountId` and `"roster:" + exchangeListId`, encoded into djibb's 21-character URL alphabet. The **first character is the key version**, leaving 20 characters of HMAC output.
- **Why it is exactly-once.** djibb names an entity's Durable Object by the id the client sends, and a repeated `initList` at an existing id is a no-op (`createElement`'s idempotency guard). Two racing creates land on the same object and the second does nothing.
- **Why the key is secret.** djibb makes the first creator of an id its owner. A plain hash of W would let anyone, the giftee included, compute Claims(W)'s id and create it first, owning the hidden entity. Without the key nobody can predict an id before the service creates it; once created, sharing it (for example with givers through `reconcile`) is harmless.
- **Owner check after every create.** The service reads the entity's authorization rules back and refuses to use it unless the service is `owner`. A failed check raises an alert; it never writes claims into an entity someone else owns.
- **Sections are derived too.** Groups inside a new entity (e.g. Claims(W)'s Suggestions section) get derived ids, so a repeated create converges instead of adding a second section.
- **Every entity names its source.** Claims(W) already names W (ADR 0003); inboxes name their account and rosters their Exchange List the same way. This is the recovery path below.

## Reconcile is a planner plus an executor

`loadSnapshot(exchange)` does all the reading: the Exchange List, roster and Claims entities and their audit logs. The planner is pure over that snapshot and returns a list of steps (create at this id, add or remove this role, write this pointer or notice). A separate executor applies them, and every step is safe to repeat. Two reconciles over the same snapshot produce the same plan, so the planner is testable without djibb; the race needs no lock because the steps are deltas (see Amendment).

## Audit logs: no cursor in v1

The service does not remember how far it has read each audit log. Claims logs are tens of rows per Wishlist per year, so it re-reads the whole log and makes every write it derives from it idempotent. A cursor is added only if a log grows large, and then on the roster, not in a new entity.

## Failure modes

- **Key lost.** Every derived id is unreachable by computation. Recovery: list the service's own entities through `GET /entities` (owner-only, accepts Bearer tokens) and rebuild the mapping from each entity's source line. The catalog lags, so it is never the hot path.
- **Key leaked.** An attacker could pre-create entities for future Wishlists; the owner check catches it. Bump the key version: new entities use the new key, existing ones are found under the old version until migrated.
- **Squatted id.** Only possible with the key; caught by the owner check.

## Considered options

- **A service-owned registry List** mapping source ids to entities. Lookup-then-create races and needs its own exactly-once machinery, and it is one more entity to keep in step. Rejected.
- **Look up via the catalog.** The catalog is a derived index that lags the Durable Object, so two racing creates both miss and both create. Rejected for the hot path; kept for recovery.
- **A plain (unkeyed) hash of the source id.** Exactly-once, but anyone can squat the id first. Rejected.

## Consequences

- The HMAC key is as long-lived as the service account's token (ADR 0002) and is stored beside it.
- A djibb gap found here, a different account's `initList` landing in the window before the catalog knows an entity exists, is filed as GH #116, not a Hush blocker: derived ids keep Hush out of it.

## Amendment (2026-12-05, design review)

- **Role steps are deltas.** `ensureRole(entity, account, role)` and `ensureAbsent(entity, account)`, never a whole rule set. The executor reads the rules, applies the delta and calls `setListAuthRules` with `expected`; on a stale refusal it rereads and retries. `setListAuthRules` replaces the rule set whole and humans edit the same lists, so a whole-set write would clobber their changes.
- **Same plan needs the same snapshot.** Two concurrent reconciles agree only if they read the same state. What makes a race safe is the delta steps plus the `expected` retry, not identical plans.
- **The planner is pure; `loadSnapshot` reads.** The original "`reconcile(exchange)` only reads" meant the planner writes nothing; the reads all happen in `loadSnapshot`, which is also the only place that knows about re-reading audit logs.
- **Notices are plan steps.** `ensureNotice(account, kind, dedupeKey)` writes at a derived item id, so a re-run never notifies twice. Notices carry no names, items or assignments.

## Amendment (S4, GH #132)

- **Roster lines are derived too:** `rosterSlot(exchange, slot)` is the item id of a slot's line in its roster, so a first write that races converges on one item.
- **Join-link secrets use the same keyring** but are not ids: `join:<exchange>:<slot>:<generation>`, the key version first, never stored (Hush ADR 0002, S4 amendment). The code carries the generation in the clear (`<exchange>.<slot>.<generation>.<secret>`), so the service checks the HMAC before any read and only then compares the generation with the roster. The `join:` prefix keeps them apart from every id kind.

## Amendment (S7, GH #135): audit logs and the race, re-checked at build

- **No cursor, still, with a budget.** A full reconcile reads each Claims(W) and its whole log once, and everything derived from a log in that run (count restores, `Signed:` repair, "mine", named claims) shares that one read. A log the run didn't read (`audited: false`: the join, link and share calls) plans nothing: an empty log there means "not read", never "nobody wrote". The one read is capped at 10 pages (2,000 entries) per Claims; a log of exactly that many is fine. Past it, the log is skipped (no repair, "mine" or names for that W) and the rest of the reconcile answers as usual. Real logs are tens of rows per Wishlist per year. The cap bounds what a read costs, **not** the attack: one giver pushing ~2,000 mutations switches those features off for that W for good, because the log never shrinks. That is a known v1 limit (bad faith inside one's own Exchange, out of scope like a sock puppet), surfaced as a structured `ALERT` line in the Workers logs on every reconcile that hits it. A checkpointed cursor kept on the service's side (GH #199) is required before X for this reason, so this section's "no cursor in v1" holds only until then. The only other log read is one newest page per Claims, just before a restore (below).
- **The planner stays read-only.** The integrity rules are pure over the snapshot's entity and log (`reconcile/integrity.js`) and emit only `ensureItemQuantity` and `ensureItemFields` from the closed union. They are planned apart from the role plan (`planRepairs`), at most 20 rows per Claims a run, chosen by worth (restores and signings before cosmetic strips) so low-sorting forged rows can't starve them, and run after it by a repair runner that batches each Claims' writes into one push and never fails the reconcile.
- **Two concurrent reconciles: same plan, one end state.** Both read the same entity and log, so they plan the same steps (tested). Each write is compare-and-set on what it was planned from: the first to land writes; djibb skips the other's write, and both read the row back as wanted. So a tampered count is restored once and a forged line removed once, whichever runs first (tested in memory, and three reconciles at once end to end).
- **Correction: compare-and-set alone doesn't protect the author.** An earlier draft of this amendment said a giver's own write between the read and the restore always wins. It doesn't when the author writes the very value the restore was planned from (C zeroes B's row, the reconcile reads 0, then B retracts to 0): the row still reads as planned, so a compare-and-set restore would undo B. Just before writing, the runner reads the newest audit page and skips a restore whose author wrote to the row after the last entry the plan saw, or whenever that page doesn't reach back far enough to tell. The window left is between that page read and the push.
