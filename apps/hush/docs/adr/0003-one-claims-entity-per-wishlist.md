# ADR 0003: One Claims entity per Wishlist, with integrity from a narrowed checker and service repair

- **Status:** Accepted; amended by GH #95, GH #112, GH #114 and GH #118 (provisional, revisit at build); owner proof settled at build (S5, GH #133); Claims(W) and the claim row settled at build (S6, GH #134)
- **Date:** 2026-11-15
- **Layer:** Hush client. Depends on three core changes: GH #98 (narrow checker, amending ADR 0021), GH #96 (`createListItem` keeps `description`) and GH #111 (the audit log records the authenticated author).
- **Decided in:** GH #89 (map: GH #76). Builds on ADR 0027 (read secrecy via entity decomposition) and Hush ADR 0002 (the service owns hidden entities).

Each Wishlist has exactly **one Claims entity**, shared by every Exchange that Wishlist feeds, so taken-ness is shared across Exchanges with no ledger, no copy step and no lag. The Hush service owns it. Givers are narrowed `checker`s on it, and the Wishlist's owner has no role on it. Integrity and attribution come from the narrowed role plus the service reading the Claims entity's audit log. No fingerprints, no cryptography.

## The shape

- **Claims(W)** belongs to Wishlist W. It is owned by the Hush service, has `workspaceId: null` and `default_role: 'restricted'`, and names W (the link lives on the hidden side).
- **Members:** every participant of every **active** Exchange where W is linked, as `checker`, **except W's giftees** (the accounts bound to the participants who brought W). Nobody else. Amended by GH #112, see below.
- **Owner proof:** linking a shared list goes through the service, which uses the caller's token once to confirm they can edit W (and the lens, if any), then discards it. The service records the binding in the Exchange's **roster** (GH #112) and writes a display pointer onto their participant item in the Exchange List.
- **Anchor:** claims point at **master Wishlist item ids**, even when a giver browses a lens. A lens must map each item back to its master item id.
- **Discovery:** `reconcile(exchange)` returns the Claims id for every other participant's Wishlist in that Exchange, never the caller's own.
- **A claim row** is one item, written through the same parse/write module as items (Hush ADR 0001):
  - `name` = the Wishlist item id; `references_entity_id` = W;
  - `value` = how many this giver is getting (default 1); **retracting** sets it to 0;
  - `description` lines:
    - `Exchange: <id>`: names are shown only for claims made in the viewer's own Exchange;
    - ~~`By: <account id>`: named claims only;~~ merged into `Signed:` (GH #114);
    - `Sign: now | on the day | never`: when an anonymous claim gets signed, chosen at claim time with the Exchange's default (GH #95);
    - `Signed: <account id>`: written only by the service (was `Revealed:`, GH #95);
    - ~~a **revealed** marker~~: dropped (GH #114); delivery is detected in the inbox instead.

    Any checker can create a row with any of these lines, so the service treats `By:`, `Signed:` and the revealed marker as untrusted unless the audit log shows it wrote them. They stay in text, and the service removes any `Signed:` it didn't write (GH #114, below).
- **Notes:** a claim's optional free note ("the blue one from Target", "similar from Macy's") is the notes part of its `description`. The UI offers the item's links as quick picks that fill it in. A checker cannot edit text, so the whole description lands at creation (needs GH #96 fixed), and changing a note means retracting and claiming again (GH #90).
- **Anonymous claims** are claims without `Signed:`. Pulls never reveal a row's writer.
- **Sections:** the service creates Claims(W) with two ListGroups in the same `initList` call: **Claims** and **Suggestions** (GH #93). A row's section says what kind it is; there is no marker line. No other section exists until one is chosen, because a ListGroup can't be added to an existing List (GH #97). The service sends no `defaultRole` (setting it is operator-only); a signed-in creator's default is already `restricted`.

## Suggestions (GH #93)

- A **suggestion** is a row in the Suggestions section, in the Wishlist item shape (Hush ADR 0001: name, notes, `Link:`, `Price:`, want-count in Quantity), plus `Exchange:` and, when named, `Signed:` (GH #114). Named or anonymous follows the claim default for the suggester's Exchange.
- Any giver on Claims(W) can add one. Every giver on W sees it, across all of W's Exchanges, whichever lens they browse. The owner sees no sign of it.
- Claims on a suggestion are ordinary rows in the Claims section, with `name` set to the suggestion row's id. Taken-ness works the same as for items.
- **Edit and remove go through the service:** it checks in the audit log that the caller wrote the suggestion, then applies `setItemFields` or archives it. If the service is down, adding still works and only editing waits. A removed suggestion keeps its claims, and Hush shows it as "Removed by its suggester · N claimed".
- Hidden tips attached to the owner's items are not in v1.
- Rejected: a separate service-owned Suggestions List per Wishlist (N more Lists, and it still needs narrowed givers), and suggestions private to their suggester (nobody else can buy toward them or avoid duplicating them).

## Integrity and attribution

- **Narrowed `checker`** (GH #98, amending ADR 0021): read, `createListItem`, `setItemQuantity`, nothing else. A created row can still carry any `description`, including service-only lines (see GH #114). No text edits, no archiving of claims or of the entity. Items carry no author, so core cannot limit a checker to *their own* rows.
- **The service fills that gap from the audit log.** Each entity's `mutations` table records a writer's `account_id`, readable by the owner and any `admin`. Hidden entities have no admins (ADR 0002 never-do #3), so only the service reads it. **Today that `account_id` is whatever the client's envelope declares, and it may be null** (GH #111); everything below depends on fixing that. Using it, the service:
  - restores claim counts changed by anyone other than the claim's author (at `reconcile`);
  - removes any `Signed:` line it didn't write itself (GH #114; was: checks `By:` against the author);
  - answers "which of these claims are mine?" for the caller only (the client also keeps its own claim ids in the giver's private "Hush keys" List);
  - performs a **signing**: on the author's request (or at the occasion, for `Sign: on the day`), it verifies authorship and writes `Signed:` on that one claim.

  These carve out exceptions to ADR 0002's never-do list (with GH #95's additions: delivering reveals, and rewriting a claim's `Sign:` timing at its giver's request): "never reveal who wrote anything" now excepts signing your own claim at your request, and "never write a claim" now excepts restoring a tampered claim and writing `Signed:`.

## Considered options

- **One Claims entity per Exchange × Wishlist, plus an identity-free taken ledger written by the service.** Names never cross Exchanges, but twice the entities, and the copy step lags until a reconcile. That is exactly the window in which double-buys happen. The accepted cost of the chosen design: givers in one Exchange can technically read *named* claims from another Exchange. That is a name the giver chose to show, and Hush doesn't display it.
- **Salted fingerprints for anonymous claims** (from GH #84). Revealing one claim exposed the giver's whole secret, and fixing that made the reveal forgeable unless every giver had a keypair. The audit log already gives the service unforgeable authorship.
- **Relying on the UI alone, without #98.** Any giver could rename, rewrite or archive any claim, or archive the whole Claims entity.

## Consequences

- GH #98 is a **hard v1 blocker**, with its scope widened to include append.
- Repair waits until the next reconcile. Prevention of count tampering would need items to record an author in core, which is not pursued.
- `mutations.account_id` is not checked against the caller today: only a declared id the session isn't signed in as is rejected, and a missing one passes. GH #111 is a hard v1 blocker.

## Amendment: signing and reveal (GH #95)

Two acts that were both called "reveal" are now separate:

- **Signing** lets the *other givers* know who made an anonymous claim. It is the `Signed:` line above (formerly `Revealed:`). Each claim records when it gets signed, `now`, `on the day` or `never`, with the Exchange's default (assigned Exchanges default to `on the day`, so the draw can't leak before the occasion). A checker can't edit text, so a later change goes through the service. A named claim counts as signed from the start.
- **Reveal** lets the *giftee* learn who gave to them. A **claim reveal** covers signed claims only: the service copies each one (item, giver, note) into the giftee's **inbox** (Hush ADR 0005). Triggers are the occasion time, the Organizer's "reveal all" and the giver's "reveal now". None of them can reveal an unsigned claim, so anonymity stays the giver's choice, even though the service could read authorship from the audit log.

**Rejected: ADR 0027's timing dial** (switching the giftee's role on the claims entity from `restricted` to `viewer`). Claims(W) is shared by every Exchange and every year and holds the Suggestions section, so giving the owner read access would show them every claim and suggestion ever made on W, including future ones. Hush reveals by copying into the inbox, never by changing a role.

## Amendment: giftees, the roster, active Exchanges and claim status (GH #112)

Provisional, revisit at build. Found by the agent review of PR #110.

- **The giftee follows the participant, not W's owner.** W's **giftees** are the accounts bound to the participants who brought W to an Exchange, and those are who Claims(W) leaves out. Linking W needs edit access, not ownership. A parent links a child's list for the child's participant: if the child has no account, nobody is left out and the parent is an ordinary giver; if the child has one, the child is left out even if they edit W. A couple are two participants who both link one W, so both are its giftees.
- **Membership comes only from the roster.** The service builds Claims membership from the bindings it recorded in the Exchange's roster (ADR 0005), never from the Exchange List, which the Organizer can edit. So an Organizer can't quietly repoint a participant at an alt account to read their own Claims. Adding a visible extra participant remains possible and is accepted: everyone sees it, and it gets drawn.
- **Only active Exchanges count.** An Exchange closes about 30 days after its occasion date or when the Organizer closes it; a standing list never closes. On close, its givers are removed from every Claims entity they aren't in through another active Exchange (the view floor stops their reads), and each giver's own claims are copied into their inbox as a lasting record. A closed Exchange can be reopened until next year's is forked from it.
- **Claim status is derived, never set by a giver.** A claim is **claimed** until its Exchange's occasion date passes, then **given**; count 0 is **retracted**. On a standing list (no date) a claim stays claimed until the owner archives the item. **Taken** counts claimed rows only, so a gift given in 2026 doesn't make the item look taken in 2027. After the occasion the owner's inbox gets a "From <Exchange>: <items>, keep them on your list?" prompt, naming no givers unless a claim reveal already did.
- **Revealed** is a separate marker, not a status: the service writes it when a claim reveal delivers a claim, so a later `reconcile` never delivers it twice. Dropped by GH #114: the inbox copy's id is derived from the claim id, so a delivered claim is one the inbox already holds.

## Amendment: where vouched-for facts live (GH #114)

- **Name lines stay in the claim's text; there is no service-only List.** A checker writes text only when creating a row, and only its own, so every forged line sits on the forger's own claim. `Signed: <me>` on my own claim is just signing. The only harmful forgery names someone else, and the service removes it the next time it sees the claim (when a claim is made, or at `reconcile`). A forged name can show until then. Accepted: the worst case is a family member blaming someone else for a few minutes, and a separate service-written List would be a whole extra entity per Wishlist that every client must read beside Claims(W).
- **`By:` is merged into `Signed:`.** A named claim is a claim with `Sign: now`. The client tells the service when it makes the claim, and the service writes `Signed:` straight away. The repair rule becomes "remove every `Signed:` the service didn't write". If the service is down, a named claim shows as anonymous until it is back, so failures err toward privacy. `Sign:` (timing) and `Exchange:` (on suggestions) stay author-written. The service checks `Exchange:` against the roster.
- **The revealed marker is dropped.** Under Hush ADR 0006 a claim's inbox copy has an id derived from the claim id, so delivering it twice converges, and "was it revealed?" means "does the inbox hold that item?". Nothing about reveals is written into Claims(W).
- **"Which claims are mine" comes from the service.** It answers from the audit log (GH #111), only to the author's own token. The Hush client may cache the answer, never as the truth.

## Amendment: when the item changes, disappears, or the claim was a mistake (GH #118)

The giftee learns nothing from any of this. They edit, archive and delete freely, exactly as they would if nothing were claimed. Every state below is derived on the giver's side from the claim and the current item.

- **Snapshot.** A claim saves the item's name, link and price in its own text at claim time. When the item no longer matches, its claimers see "Changed since you claimed: was …".
- **Over-claimed.** When the want-count drops below the claimed count, nothing is retracted automatically. Claimers see "More claimed than wanted (2 of 1)", everyone else sees the item as taken, and the givers sort it out.
- **Removed.** When an item is archived, deleted, or drops out of the lens a giver browses before the occasion, the claim stays and shows "Removed from the list" with its snapshot, plus "Still giving it" and "Retract". It ends as given or retracted, never deleted. On a standing list, archiving still means given, shown as "Marked received". Because the state is derived, an owner who unarchives clears the warning. A grace period before claimers see "Removed", so a giftee can have second thoughts quietly, is left open.
- **Mistakes.** "Claim" shows Undo for about 10 seconds, and "Unclaim" stays in My claims. Both set the count to 0 (retracted). Retracted rows are hidden from other givers. Claiming again raises the giver's own row, found through the service's "which claims are mine", rather than adding a row.

## Amendment: owner proof and shared-list reads, as built (S5, GH #133)

- **The proof** is one pull of the list with the caller's own token (`gateway.callerView`): the caller must hold `editor` or above as an explicit member (a `default_role` proves nothing). The same read refuses a Hush-managed entity (`not-shareable`): the Exchange List itself, anything the service owns (rosters, Claims, inboxes), and any list marked with a Hush kind other than `wishlist`. The token reaches the share call only as a closure (`requireCallerWithProof`) and is never stored or returned.
- **Linking needs edit access; sharing needs the owner's say.** A link is recorded for any editor, but the service grants `viewer` on it only while the account that linked it holds `admin` or `owner` on the list, read live from its rules at every reconcile. The service being `admin` on a list (granted by its owner for one Exchange) is not that owner's consent to another Exchange an editor links it into. An editor's link becomes visible on its own if the owner promotes them, and is revoked if a linker is demoted. A parent linking a child's list is therefore shared only once the owner makes them an admin.
- **The display pointer** is the participant item's `references_entity_id` on the Exchange List, set to the shared list (the lens if any, else the Wishlist). No description line, so exclusions (`Not:`) and other lines stay untouched. `reconcile` repairs it from the roster; Hush never trusts it for access.
- **Making the service `admin`** happens only after the service accepts the link and answers `waitingFor: 'service'`: the owner's client then sends a one-shot `changeMemberRole` (expected role read first; re-read and re-sent once on `stale` or a read-back that doesn't show it) and links again. Only djibb refusing it for the person's role (`auth`, including `owner_protected`) shows "only the owner can share it".
- **Grants** are `viewer` (`atLeast`) for every other live participant, never for the accounts who brought that list, and only while the Exchange is open.
- **Revocation is owed by the roster, never by a call's memory.** Relinking or "Stop sharing" leaves the old list as an `Unshared:` tombstone on the line; a removed slot keeps its line. Every reconcile plans the revokes they are owed, and writes the debt off (clears the tombstone, or marks the line `Revoked: yes`) only when a later reconcile reads them done. So a revoke undone by a reconcile that raced it, or a share call that died after its roster write, is finished by the next reconcile; and a removed slot costs nothing once marked. A tombstone is owed to every account the roster has bound, live slot or removed, so a giver removed in the same window as the unshare is still revoked even after their own line is written off.
- **A grant re-checks its premise just before it is written.** Reconciles aren't serialized, so one that read the roster before an unshare or a removal could otherwise grant after a later reconcile wrote the revokes off. The executor asks, once per list per run, for a fresh read of the Exchange, its roster and the list's rules, and skips (`superseded`) a `viewer` grant unless the list is still brought by a live line whose linker may share it and the account is still a live giver who didn't bring it. The window left is between that read and the grant. Revokes run on a closed Exchange too, and "Stop sharing" works there. Revoking everything when an Exchange closes is left to S18 (close and season end).
- **Only what the service granted is revoked.** A revoke is `ensureAbsent` with `onlyIf: 'viewer'`, planned only when the list's audit log shows the service's own `changeMemberRole` to `viewer` as the latest change that could have set that account's role. A human's grant, even a repeat of the same role, a whole-set rewrite, or an accepted invitation, keeps it. The service reads that log as the list's `admin`, keeping only the rule-changing entries.
- **Known limits.** The service keeps no index of a list's Exchanges (GH #196). An Exchange that revokes takes `viewer` back from someone who also reads that list through another active Exchange. They get it back only when that other Exchange next reconciles, which needs someone to open it, and the two Exchanges can keep re-granting and revoking until one of them stops linking the list. The service's own `admin` on a list nobody links any more stays until closing is built. A revoked viewer keeps whatever their device already synced of the list; djibb stops sending updates but can't erase a local copy.

## Amendment: Claims(W) and the claim row, as built (S6, GH #134)

- **When Claims(W) is made.** By the first reconcile, share call or join (each reads the Claims) that finds a live roster line bringing W, while the Exchange is open: one `initList` named `Hush claims`, described `Hush claims for: W`, with its **Claims** and **Suggestions** sections at derived ids. No `defaultRole` is sent; the service's floor is already `restricted`.
- **Linked is enough.** Givers become `checker`s on Claims(W) as soon as W is linked, whether or not W is shared with them yet (an editor's link, or the service not yet `admin`). Claims hide nothing from givers, so this needs no owner consent; it only means the Claim button works the moment the list opens.
- **Who is left out.** W's giftees (accounts bound to live lines that bring W), and, erring toward privacy, any account a line of this roster has brought W with, live or removed, now or as an `Unshared:` tombstone. So one of a couple who stops sharing the list the other still brings isn't made a giver on it (until the tombstone is written off; see GH #205). Anyone left out who holds any role there loses it, open or closed.
- **Revocation** uses the S5 debts: a tombstoned W's Claims owes every account the roster has bound; a removed slot owes its account's role on every Claims this Exchange brings, and its own W's Claims owes everyone. Every role on Claims(W) is the service's to take back (it alone grants there), so a revoke is plain `ensureAbsent`, planned for any account this Exchange doesn't want there. A debt is written off only when both the list and its Claims were read and show it paid. The same cross-Exchange limit as shared lists applies (GH #196), and here it is a privacy gap: someone who brings W in one Exchange can be a giver on Claims(W) in another where someone else brings it (GH #204).
- **Grants say what they grant.** Every `ensureRole` carries `grant: 'exchange' | 'shared-list' | 'claims'`, and the executor's premise is chosen by it (GH #199): shared-list grants re-check `grantWanted`; Claims grants re-check that the account is a live giver who isn't (and wasn't, here) W's giftee, **before and again after** the write. The second read closes the race in which a giver links W between the first read and the grant: their own share call may have read Claims(W) before the grant landed and seen nothing to remove, but a read made after the grant sees them as a giftee and takes the role straight back.
- **Discovery.** `reconcile` answers `visible.claims`: for each other live line's shared list, `{ claimsId, wishlistId }`, keyed by the list a giver browses. Live lines only; never a W the caller's own lines have brought; never an entity the service doesn't own. A reconcile that created Claims(W) reads it back first, so the id is usable in the same answer.
- **The claim row** (`records/claimRecord.js`, `claims/claims.js`): `name` the master item id, `references_entity_id` W, Quantity `value` the count with `target_value: 1`, all in the Claims section. Description: the note, then `Exchange:`, `Sign:` (the Exchange's `Signing:` default; no picker yet), and the #118 snapshot as `Item:`, `Item link:` and `Item price:` (left out when empty). Never `Signed:`: only the service writes it (S7).
- **"Which claims are mine"** is, until S7's service answer, a per-device cache of the claim ids this device wrote (`hush:claims:<account>` in local storage). It holds ids only, and is never treated as the truth.
- **Taken and status** come from the pure `giverView` (`claims/giverView.js`), reused by S8, S9 and S13. S6 renders the claim, "Taken" and "1 of 2 claimed". A claim is given once its own Exchange's date has passed (compared as UTC dates; the Exchange's time zone is S8's); claims from an Exchange the viewer doesn't know count as claimed.
- **Known limits until S7.** A checker can still change any row's count (djibb can't tell rows apart by author), so a giver could zero another's claim; S7's reconcile repairs it from the audit log. A forged `Signed:` line shows nothing in S6, which reads no names.
