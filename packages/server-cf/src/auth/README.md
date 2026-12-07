# Auth

This directory is the worker's authentication layer: how a request becomes an
identity, and how that identity becomes a *role* on the entity it's touching.
The ADRs are the source of truth for the *why*; this README is a map of the
*what* and where it lives.

> **History note.** An earlier version of this file described an
> email/password login and a Clerk-style `org:resource:action` permission
> string. Neither shipped. The app authenticates with Google OAuth and
> magic-link, and authorization is `(Account, entity) → role` (ADR 0021), not
> capability strings. If you're looking for the old brainstorm, it's in git.

## The two halves

**Authentication** answers *who is this request?* — and its output is a single
discriminated union, the `RequestPrincipal` (`principal.ts`):

```
anonymous                         — no credential presented
session   { accounts, sessionId } — the interactive djibb-session cookie
credential{ account, credentialId } — an issued_credentials Bearer token
```

Every request funnels through one seam, `resolvePrincipal` (`resolver.ts` +
`middleware.ts`), which reads either the cookie or the `Authorization: Bearer`
header and produces exactly one of the three. There is no fourth path and no
synthesized fake session (ADR 0022 §2).

**Authorization** answers *what may this identity do here?* — `resolver.ts`
maps `(principal, entity)` to an `AuthorizationRole` via the per-account
specificity ladder (explicit per-entity grant → workspace membership →
`default_role`), with the `X-Djibb-Active-Account` header as the cross-account
tiebreak (ADR 0021). Authentication says who you are; authorization decides
what that identity may do. The two never collapse into each other.

## How an identity is minted

Three ceremonies, all landing in the same `accounts` / `sessions` /
`issued_credentials` substrate:

- **Google OAuth** (`oauth.ts`, `google.ts`) — `GET /auth/google` starts it,
  `GET /auth/google/verify` finishes it. `google.ts` is our in-house Google
  OIDC client (replaced the deprecated `arctic` dep, #52); the
  `GoogleIdentity` Effect service (`../effect/oauth.ts`) is the seam.
- **Magic-link** (`magic.ts`, ADR 0010) — `POST /auth/magic/request` mints and
  emails a single-use token; `GET /auth/magic/land` renders the click-through
  interstitial; `POST /auth/magic/consume` validates it and signs in. This is
  the identity *floor*: any email can reach an Account without a password.
- **Connect ceremony** (`connect.ts`, ADR 0024) — the off-domain path. An
  interactive ceremony whose terminal form is a **Bearer credential** instead
  of the same-site cookie, so a client on its own domain can authenticate a
  user. `POST /auth/connect/token` exchanges a single-use authorization code +
  PKCE verifier for an `issued_credentials` row (#28). `GET`/`POST
  /auth/connect/consent` is the §3 disclosure interstitial shown before any
  code is minted (#29): it discloses the connecting client and, on affirmative
  **Connect**, mints the code. (v1 is affirmative-only — no decline button;
  see ADR 0024's §3 amendment.)

Account resolution across all three is email-first, then provider `sub`, then
create (ADR 0010 option C): the same email reaches the same Account regardless
of method.

## How an identity is deleted

The connect ceremony's affirmative-only consent (ADR 0024 §3) leans on identity
deletion as a real exit path, so it's built as a **user-facing verb**
(`magic.ts` / `fetch.ts`, GH #58) — Phase 1 of a two-phase design:

- **`POST /auth/account/delete`** — **session-only** (a bearer credential must
  never delete the identity it's scoped to) and gated behind a fresh **sudo**
  step-up for *that same account*. On success it soft-deletes the account
  (`accounts.time_deleted`) and, in one atomic batch, revokes every issued
  credential, removes the account from every session (reaping sessions left
  empty; a multi-account session keeps its other accounts), and drops the
  identity's in-flight connect ceremonies (codes + pending consents). "Delete"
  is felt instantly — signed out everywhere, every connected client dead.
  (Email-keyed magic-link tokens are left alone — they can't resurrect a
  tombstoned identity, and deleting by email would be collateral on any other
  account sharing the address.)
- **Sudo mode** (`POST /auth/sudo/request` → a `purpose='sudo'` magic-link →
  consumed via `/auth/magic/consume`) — a GitHub-style re-auth. Consuming the
  link stamps the *current* session sudo-fresh (`sessions.time_sudo` +
  `sudo_account_id`, 5-minute window). It mints no session and creates no
  account; it must land in the browser holding the session, so it's same-device.
- **Phase 2 — the irreversible back half (GH #64).** A daily cron
  (`wrangler.toml` `[triggers]` → the `scheduled` handler in `src/scheduled.ts`)
  runs `PurgeTombstonedAccounts` (`d1.ts`) over every account tombstoned longer
  than the **7-day** grace window (`ACCOUNT_PURGE_GRACE_SECONDS`) and not yet
  purged (`accounts.time_purged IS NULL`, migration 0019). For each:
  1. **Relinquish entities first.** The account is removed from every shared
     List/Template it belongs to (found via the `entity_memberships` projection —
     `ListMemberEntityIdsForAccount`, live *or* trashed, no DO enumeration) by the
     `relinquishOwnershipOnPurge` DO mutator: where it's the `owner`, ownership is
     handed off to the most-senior remaining member (admin → editor → checker) or
     orphaned to `ownerless` when none remains; any other membership is simply
     dropped — so no scrubbed identity is left dangling in an entity's rules. The
     auth worker drives it exactly like the workspace cascade — a synthetic
     `handlePush` with `authorizedRole: 'system'` and a reserved
     `cg_purge:<accountId>` client group (`auth/purge.ts`), which throws on a
     non-`gone` failure. Runs *before* the scrub, bounded to a batch per tick; a
     failed relinquish leaves the account un-purged for the next tick (idempotent
     retry).
  2. **Scrub PII in place.** NULL the nullable PII columns and empty the NOT NULL
     ones (`display_name`, `provider_client_id`), keeping the row (its `id` is
     still referenced by authored content, and the tombstone keeps the re-signup
     exclusion working). Stamp `time_purged` so the sweep never re-selects it,
     and drop the account's `entity_memberships` rows. A single global reap of
     the zero-account "orphan" sessions Phase 1 leaves behind runs at the end.
- **Restore within grace (GH #64).** Because a tombstone makes ordinary
  re-signup mint a *new* identity, restore is its own path: `POST
  /auth/account/restore` (public — Phase 1 killed the session) emails a
  `purpose='restore'` magic-link; consuming it un-tombstones a within-grace,
  not-yet-purged account for the proven email and signs in. Revoked
  sessions/credentials are **not** reinstated (the user re-establishes them);
  past grace or already purged, it falls through to a normal new-identity
  sign-in. The scheduled substrate is deliberately shared with GH #15 (orphaned
  DO sweep) rather than forked.

Two guards make "deleted" actually deny even before the purge: `GetSessionById`
drops a tombstoned account from any session it loads, and
`VerifyBearerCredential` fails closed on a token whose account is tombstoned.
The djibb-native uniqueness index also excludes tombstoned rows, so a deleted
identity's email is free to sign up again.

## Rate limiting & the WAF runbook

Several abuse surfaces get an always-on, in-code throttle (GH #14, #40, #70).
They use **Workers Rate Limiting bindings** — a per-key sliding window with zero
storage cost, declared in `wrangler.toml` under `[[ratelimits]]` and enforced
through one thin helper, `src/utils/rateLimit.ts`. Per-colo, not globally exact —
irrelevant for abuse mitigation.

| binding | gates | key | why |
| --- | --- | --- | --- |
| `RL_ANON_WRITE` (60/min) | anonymous `/push`, and anonymous `/websocket` to an entity with no D1 row yet | client IP | these instantiate/mutate a DO — a `contribute`-style loop floods the namespace (#14) |
| `RL_ANON_SOCKET` (600/min) | every anonymous `/websocket` (to an existing entity, the only charge) | client IP | browsers can't send a Bearer on a handshake, so off-domain clients (Hush) open every socket anonymously; a socket to a live entity mints nothing, and a household / CGNAT egress reconnecting sockets mustn't lock itself out of sync (#211) |
| `RL_ACCT_WRITE` (600/min) | `/push` + `/websocket`, authenticated | acting account | looser: a real editor bursts several Replicache mutations |
| `RL_AUTH_IP` | OAuth callback + `DELETE /session/accounts` + `POST /connect/token` | client IP | pre/near-session auth floods (#40); the connect-ceremony token exchange mints a credential and is pre-session (#70) |

`POST /sudo/request` is **not** in that table: it sends an email, so it is gated
by the ADR 0010 D1 limiter (`checkRateLimits`, per-email + per-IP-hour) like the
rest of the magic-link path — not by an `RL_*` binding (#70).

The entity gate is by **route, not HTTP method** — Replicache inverts the usual
mapping: its read/sync path is `POST /pull` (must NOT be throttled) and the
DO-instantiating upgrade is `GET /websocket` (must BE throttled). Only `/push`
(create + append) and `/websocket` (DO instantiation) touch the DO; the read
routes (`/pull`, `''`, `/audit`, `/connected`) `throw NotFound` before touching
the stub, so they neither mint DOs nor need throttling.

Anonymous `/websocket` is charged in two places, because whether the entity
exists is only known after the D1 lookup (GH #211). The gate right after
principal resolution charges `RL_ANON_SOCKET`; the `/websocket` handler then
charges `RL_ANON_WRITE` too when the entity has no row, before it forwards to
the stub. So "anonymous can't mint DOs in bulk" holds for sockets exactly as
for `/push`, while sockets to live lists only spend the looser bucket.

The buckets bound handshake *rate*, not how many hibernated sockets pile up on
one entity. Every poke fans out to all of them, so each DO also refuses a
handshake with `503` + `Retry-After` once it holds
`MAX_OPEN_SOCKETS_PER_ENTITY` (1000) open sockets (`src/list/durable_object.ts`).
It refuses the newcomer rather than evicting an existing socket, so a flood
can't cycle live clients off the DO.

The limits in `wrangler.toml` are **starting values to tune**: brutal to a loop,
survivable for one real anonymous contributor. The over-limit response is a `429`
with
`{ error: 'rate_limited', retry_after_seconds }` + `Retry-After`, mirroring the
magic-link limiter so existing client handling (`DjibbHttpError`,
`MagicLinkRateLimitError`) applies unchanged.

What this is **not**: the D1 magic-link limiter (`checkRateLimits`, `d1.ts`)
stays scoped to the rare email path — per-request D1 writes on the hot paths
would make the DB the new bottleneck, defeating #14.

### Complementary edge layer (Cloudflare WAF — dashboard, not code)

The Workers binding is the in-code floor. The WAF is a second, edge layer that
lives in the Cloudflare dashboard (no Terraform yet — configure by hand):

- **Leave on permanently:** a WAF **rate-limiting rule** (a coarse per-IP ceiling
  well above the Workers caps, as a backstop) **+ Bot Fight Mode**. Safe defaults
  that don't break legitimate clients.
- **"I'm Under Attack" mode is a MANUAL panic switch only.** Left on permanently
  its JS challenge breaks *every non-browser client* — the `djibb` CLI, anonymous
  `contribute`, and the off-domain connect/bearer clients (#28/#29). Flip it on
  during an active attack, flip it back off when it passes.

## Files

| file | responsibility |
| --- | --- |
| `principal.ts` | the `RequestPrincipal` union — the auth seam's output type |
| `resolver.ts` | principal resolution + `(principal, entity) → role` ladder |
| `middleware.ts` | Hono adapter: runs the seam, sets `principal` on the context |
| `d1.ts` | session / credential / account row access (the D1 substrate) |
| `account-row.ts` | the `accounts` row shape + mappers |
| `oauth.ts`, `google.ts` | Google OAuth ceremony + in-house OIDC client |
| `magic.ts` | magic-link ceremony (ADR 0010) + sudo-mode step-up (#58) |
| `connect.ts` | off-domain connect ceremony: token endpoint + §3 interstitial (ADR 0024) |
| `constants.ts` | cookie names/attributes, OAuth redirect URIs |
| `errors.ts` | auth error types |
| `fetch.ts` | the `/auth/*` route table |

## Related ADRs

- **0010** — magic-link floor + interactive ceremony account resolution.
- **0021** — the read model and `(Account, entity) → role` authorization.
- **0022** — client authentication: the `issued_credentials` Bearer token and
  the one request→Account seam.
- **0024** — off-domain client sign-in: the interactive credential mint.
