# The Hush service

Hush's own server code (Hush ADR 0002): SvelteKit server routes acting as
the `a/hush` djibb account, which owns every entity that hides something
from a participant. Everything under `src/lib/server/` is server-only;
SvelteKit refuses to bundle it into client code.

```
server/
  service.js          composition root: the only module that reads the secrets
  caller.js           caller identity: Bearer → whoIs → account id, token dropped
  ids.js              derived ids (ADR 0006): HMAC over kind + source, key version first;
                      also join-link secrets (never stored)
  joinCode.js         join codes: format, parse, constant-time check (S4)
  exchanges.js        the Exchange calls: reconcile, link, preview, join, "that's me",
                      share (bring a shared list, S5), see-claims (a keeper's
                      opt-in, GH #204), sign (a named claim, S7)
  respond.js          JSON route shape: body parsing, Refusal → status, no request logging
  rateLimit.js        the per-caller rate-limit seam (not enforced yet)
  djibb/
    gateway.js        the DjibbGateway port: types, errors, never-do allowlist, createOwned
    http.js           adapter: real djibb over @djibb/client (Bearer + Origin)
    memory.js         adapter: in-memory djibb for pure tests
  reconcile/
    steps.js          the closed Step union
    snapshot.js       loadSnapshot: every read
    plan.js           plan(snapshot, now), planBind/planReissue/planRelease: pure
    integrity.js      Claims(W) from its audit log: authors, count restore,
                      Signed: repair, "mine", named claims (S7): pure
    repair.js         runs the repairs after the role plan: batched per
                      Claims, restores re-checked, never fails a reconcile
    view.js           isOpen, isOrganizer, exchangeView: pure
    visibleTo.js      visibleTo(snapshot, caller): pure
    execute.js        the executor: idempotent steps, role deltas with reread
```

Secrets live on the Hush Worker only: `DJIBB_SERVICE_TOKEN` (from
`seed-service`) and `HUSH_ID_KEYRING` (`{"current":"A","keys":{"A":"…"}}`).
Locally they go in `apps/hush/.env` (gitignored); never in djibb's
`.dev.vars`.

Tests: `npm test` runs everything against the in-memory gateway. The HTTP
gateway's integration test runs against a local `wrangler dev` djibb when
the `HUSH_IT_*` variables are set; see the header of
`djibb/http.integration.test.js`.

## Review checklist: the service must never

From ADR 0002 §"The service must never", with its amendments. Tick each
for every change under `src/lib/server/`. Where code enforces an item, the
enforcing place is named; the rest is on the reviewer.

- [ ] **1. Be the operator or hold any privilege an ordinary account lacks.**
      `SERVICE_ACCOUNT_ID` is `a/hush`, never `a/djibb`; `seed-service`
      refuses the operator. Enforced: `assertAllowedMutation` refuses
      `initList` with `slot` or `defaultRole` (operator-only fields).
- [ ] **2. Be a member of any Wishlist or shared list**, except `admin` on
      a shared list linked to an active Exchange, used only to grant and
      revoke `viewer` (GH #125). It reads participants, never items: no step
      reads or copies a Wishlist's items, and `loadSnapshot` keeps only a
      shared list's rules and its role log (`sharedLists`; other audit
      entries, whose args hold item text, are dropped as read). Grants go
      out only where the service is `admin` (`canShare`) **and** the account
      that linked the list is `admin` or `owner` there now
      (`linkerMayShare`): the service being admin for one Exchange is not
      the owner's consent to another. Revokes are `ensureAbsent` with
      `onlyIf: 'viewer'`, planned only for a `viewer` the role log says the
      service granted (`grantedByService`), and owed from the roster
      (`Unshared:` tombstones, removed slots until `Revoked: yes`), never
      from a call's memory; a tombstone is owed to every account the
      roster has bound, live or removed. Every plan runs through
      `executePlan`, whose `premise` re-reads the roster and the list just
      before each shared-list grant (`grantWanted`), so a stale reconcile
      can't grant after a write-off. A share call never links a Hush-managed
      entity (`not-shareable`).
- [ ] **3. Grant anyone `admin` on a hidden entity, or give a giftee any
      role on an entity hidden from them.** Enforced: `ensureRole` takes
      only `viewer | checker | editor` (`GRANTABLE_ROLES`, checked at run
      time too), the gateway refuses a `changeMemberRole` to `admin` or
      `owner`, and role deltas never touch an owner's row (GH #127).
      Giftees (S6): the planner never makes W's giftees, or anyone this
      roster has brought W with, a `checker` on Claims(W) (`claimers`), and
      takes any role they hold away (`keptOut`), open or closed. Every
      Claims grant is `grant: 'claims'` and is re-checked against a fresh
      roster read both before and after it lands (`claimsGrantWanted` in
      `executePlan`), so a giver who links W mid-run is taken straight
      back out. `visibleTo` never hands a giftee their own Claims id, and
      hands out ids only for live lines, under the same rule as the
      planner (`claimsAudience`). Keepers (GH #204): no Exchange grants
      anything on Claims(W) to an `owner` or `admin` of W (read live from
      W's rules) unless they opted in here (`Sees claims:`, through
      `/api/exchange/see-claims`, with a fresh owner proof by their own
      token); never for anyone who brought W. An unreadable W, or one
      filed under a Workspace, grants nothing; a filed W can't be linked
      (`in-workspace`). Cross-Exchange giftees: Claims(W)'s description
      is an add-only `Giftee:` record (`ensureGiftees`, the one
      `setDescription` the service sends, guarded in
      `assertAllowedMutation`), written before any grant; every planner,
      `seeClaims` and `visibleTo` honour it, and a run that records a
      giftee sweeps any role they hold.
- [ ] **4. File a hidden entity under a Workspace.** Enforced:
      `initListMutation` always sends `workspaceId: null`, and
      `assertAllowedMutation` refuses anything else.
- [ ] **5. Invite by email.** Enforced: invitation mutators are not on
      `ALLOWED_MUTATORS`. Joining is by join link (GH #112).
- [ ] **6. Reveal who wrote anything.** No route returns audit-log data;
      `AuditEntry` stays inside the service. Exceptions (ADR 0003): signing
      your own claim at your request, delivering signed claims and
      assignments to a giftee's inbox in a reveal, and "which claims are
      mine" to the author's own token, each after checking authorship in
      the audit log. As built (S7): `visible.mine` lists only the caller's
      own rows (`minesOf`), only for Claims ids handed to them, and
      `visible.myCounts` (S8) only the count the caller last wrote to each
      of those rows (`myCountsOf`), never anyone else's write, and
      `visible.given` (S8) only live row ids made in another Exchange
      whose occasion is over, never that Exchange's id, name, date or
      people (`loadSnapshot` keeps only its date and zone,
      `otherExchanges`; bounded, round-robin per author; a failed read
      leaves it unknown and never fails the reconcile);
      `visible.signed` names only rows the service signs (`signerOf`: its
      own `Signed:`, or a `Sign: now` row's author), never an anonymous
      one; `/api/claims/sign` answers `not-found` alike for "not yours",
      "not there yet" and "not ours".
- [ ] **7. Store a user's token.** Enforced by shape: `requireCaller`
      returns only the account id; `whoIs` builds a one-call transport.
      Never log a request's headers. The one other use (ADR 0003): once, to
      prove a caller can edit the Wishlist they link, then dropped. Enforced
      by shape: `requireCallerWithProof` returns the account id and a
      `proveList` closure (`gateway.callerView`, one pull: role, owner and
      description, never items), never the token.
- [ ] **8. Write a claim.** Givers write their own. Exceptions (ADR 0003,
      GH #93, #95, #114): restoring a claim changed by someone other than
      its author, writing or removing `Signed:` lines, rewriting `Sign:`
      timing at its giver's request, and editing or archiving a suggestion
      at its suggester's request after checking authorship. As built (S7,
      `reconcile/integrity.js`): a restore sets a row back to exactly its
      author's last written Quantity (author = first succeeded create);
      the only text rewrite is `withSigned` (every `Signed:` out, one
      `Signed: <author>` in for `Sign: now` or the author's request), on
      rows whose text isn't already the service's (read exactly as the
      service last wrote it), never past djibb's text cap. Both
      compare-and-set; a restore is skipped if the newest log page shows its
      author wrote since. At most 20 rows per Claims a run (restores and
      signings before strips), run apart from the role
      steps (`repair.js`), so a failed repair never fails a reconcile.

And from ADR 0006 and the 2026-12-05 design review:

- [ ] **Never write into an entity at a derived id that the service
      doesn't own.** Enforced: `createOwned` reads the rules back and
      raises `OwnerCheckError`; `loadSnapshot` treats a squatted id as
      missing and `visibleTo` hands out only owned ids.
- [ ] **Never replace a rule set whole.** Enforced: `setListAuthRules` is
      off `ALLOWED_MUTATORS`. Role changes are one member at a time
      (`changeMemberRole`/`removeMember`, djibb #164), each carrying
      `expectedRole` (the gateway refuses one without it), and confirmed by
      reading back.
- [ ] **Every grant says what it grants** (GH #199). `ensureRole` carries
      `grant: 'exchange' | 'shared-list' | 'claims'`; the executor refuses
      one without it, and `executePlan` picks the premise by it, never by
      the role or the entity. A Claims grant is always `checker`, `exact`,
      and names its Wishlist.
- [ ] **Never demote a human on a List people also edit.** Every
      `ensureRole` states its mode, and the executor has no default:
  - `atLeast` on the Exchange List and participants' shared lists. A role
    at or above the target (djibb's `roleAtLeast`: `viewer` < `checker` <
    `editor` < `admin` < `owner`) is left alone, re-checked on every re-read,
    so a promotion that lands mid-retry survives.
  - `exact` on the service's own hidden entities (Claims, inboxes,
    rosters), where only the service decides roles.
  - The one planned exception is the service's own drop from `admin` to
    `viewer` on a closed Exchange List: `exact`, on its own row only.
- [ ] **Never overwrite a claim or an edit that landed after the
      snapshot.** Enforced: `ensureItemQuantity` and `ensureItemFields`
      carry `plannedFrom`, write only while the item still reads that way,
      send it as djibb's `expected`, and confirm by reading back. An item
      that moved is `superseded`, left for the next reconcile.
- [ ] **Never put content in a notice.** Enforced by type: `ensureNotice`
      carries an account, a kind and a dedupe key, nothing else.
- [ ] **Never read the keyring or the token from `$env` outside
      `service.js`.**
- [ ] **Never store, log or echo a join code** (S4). Enforced by shape:
      the secret is derived (`ids.joinSecret`) from the roster's `Link:`
      generation and never written anywhere; codes travel in the URL
      fragment and request bodies, never a URL path or query; `respond.js`
      logs only an error's name, code and message, and no refusal carries
      a code. Only the Organizer and co-organizers get one
      (`linkForSlot`), and its secret is checked with `sameSecret`
      (constant time) before anything is read from djibb.
- [ ] **Every service route checks its rate limit** (`rateLimit.js`):
      per account, per client address for the join preview, tighter for
      reissue. The default limiter enforces nothing yet (follow-up).
- [ ] **Never trust the Exchange List for who is in an Exchange.** Only
      the roster's lines at their derived ids (`parseRoster`), in a roster
      the service owns, bind anyone; the Exchange List gives display names
      and live slots only.
- [ ] **Never log cookies or whole request headers** in a server route,
      hook or error handler (from S1, #156). The app's `hush_token` cookie
      holds the user's djibb token and is `Path=/`, so the browser sends it
      with every request to the service's routes too, even though the
      service reads only `Authorization`. Log named, non-secret fields; never
      `request.headers`, `cookies.getAll()` or the raw `Cookie` header.
