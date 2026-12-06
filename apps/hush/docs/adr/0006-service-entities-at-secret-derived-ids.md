# ADR 0006: The service finds its entities at ids derived from a secret

- **Status:** Accepted (provisional)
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

`reconcile(exchange)` only reads: from the Exchange List, roster and Claims entities it returns a list of steps (create at this id, set this role, write this pointer). A separate executor applies them, and every step is safe to repeat. Two concurrent reconciles produce the same plan, so the race needs no lock, and the planner is testable without djibb.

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
