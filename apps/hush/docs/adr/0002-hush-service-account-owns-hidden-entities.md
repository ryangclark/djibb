# ADR 0002: A Hush service account owns every hidden entity

- **Status:** Accepted; amended by Hush ADR 0003 (GH #89, #93) and ADR 0005 (GH #92), see "Amendments" below; GH #112 amendments re-checked and settled at build (S4, GH #132)
- **Date:** 2026-11-15
- **Layer:** Hush client (no protocol change; one operator CLI chore)
- **Decided in:** GH #88 (map: GH #76). Facts from [research for GH #79](https://github.com/ryangclark/djibb/blob/research/service-identity-options/docs/research/service-identity-options.md).

Hush runs its own small backend service whose djibb account **owns every entity that hides something from a participant**: Claims, any shared taken ledger, and per-giver draw results (the exact set is decided by GH #89 and GH #92). No human participant owns or administers a hidden entity.

## Why

- **The Organizer is usually also a giftee.** An entity's owner can read it and its audit log, which records who wrote each row. With human owners, someone else would have to own the hidden entities for the Organizer's wishlist, and every human owner could see behind anonymous claims on the lists they own.
- **Hush users hold Bearer tokens, and `transferOwnership` refuses Bearer tokens.** A human who creates a hidden entity cannot cleanly hand it over. The `changeMemberRole(role: 'owner')` path that bypasses this looks like an oversight and is not relied on.
- A service also makes a draw that no participant (including the Organizer) can read in full *possible*. Whether v1 uses that is GH #92's call.

## How it works

- **Runs as** Hush's own SvelteKit server routes, deployed with the app. Its token is a server-only secret. No cron, no separate Worker, nothing inside `server-cf`.
- **Account:** a dedicated account (e.g. `a/hush`) with no email and no sign-in method. Nobody can sign in as it, so it cannot be deleted or purged, which keeps owned entities from passing to a giver or going ownerless.
- **Token:** non-expiring, minted once by the operator with a `seed-service` command generalised from `seed-operator`. That command does not exist yet (GH #108, a production blocker). Rotating means revoking and re-seeding. Never the operator account.
- **Triggers:** djibb sends no events, so clients call the service at the moments that matter (a participant links a shared list, the Organizer adds or removes someone, the draw). There is also an idempotent `reconcile(exchange)` that any participant's client calls when opening an Exchange. It rebuilds the membership every hidden entity should have from the Exchange's roster (GH #112) and repairs drift, including drift in the Exchange List's display copy. No polling. It is a read-only planner whose steps an executor applies idempotently, and it finds every entity at an id derived from a secret (Hush ADR 0006, GH #113).
- **Caller identity:** the client sends its user's djibb token. The service uses it only for `GET /auth/session`, then discards it. Permissions are checked by reading the Exchange List with the service's own token: the Organizer's client adds the service as `viewer` on each Exchange List it creates. Any member may reconcile. Organizer-only actions require owner or co-organizer `admin` on the Exchange.
- **If the service is down,** claiming still works: givers write to Claims directly. Only setup changes wait.

## The service must never

1. be the operator or hold any privilege an ordinary account lacks;
2. be a member of any Wishlist or shared list (it reads participants, never items). Loosened by GH #125: it is `admin` on shared lists linked to an active Exchange, only to grant and revoke `viewer`;
3. grant anyone `admin` on a hidden entity (`setListAuthRules` lets an admin replace the owner), or give a giftee any role on an entity hidden from them;
4. file a hidden entity under a Workspace (always `workspaceId: null`);
5. invite by email (per-inviter caps would choke a shared account). Joining uses per-slot join links instead (GH #112), so djibb's invite-email link problem (GH #99) doesn't block joining;
6. reveal who wrote anything (its API never returns audit-log data);
7. store a user's token;
8. write a claim (givers write their own). Identity-free "taken" marks on a shared ledger are left to GH #89.

## Considered options

- **No service, human-owned hidden entities.** Nothing to deploy, but at least one participant per Exchange can see behind the secrecy, the draw is readable by the Organizer, and purge hand-offs land on givers.
- **A module inside `server-cf`.** One deploy and direct DO access, but client rules end up in the shared backend, with more authority than needed.
- **A 90-day token via the connect ceremony.** Needs a human every season. Claims and reconcile are needed all year.

## Consequences

- One secret opens every hidden entity, and the operator can read everything regardless. "Hidden" means hidden from participants, not from the platform.
- Assumes a `viewer` pulling the Exchange List sees member account ids (earlier decisions rely on this too). Verify at build.
- Exchange settings (occasion date, mode, signing default, assignment-reveal switch) need somewhere to live on the Exchange List; there is no List `meta` mutator yet (GH #105), so they use a `description` convention until there is.

## Amendments

From Hush ADR 0003 (GH #89):

- **Caller tokens:** besides `GET /auth/session`, the service uses the caller's token once when they link a shared list, to prove they own it (and its master Wishlist). It still never stores the token.
- **Exchange Lists:** the service is `editor`, not `viewer`, so it can write each participant's shared-list pointer after that ownership proof. (Superseded by GH #112 below: `admin` while the Exchange is open.)
- **Never-do #6** excepts signing your *own* claim at your request (or on the day, as you chose), and delivering signed claims and assignments to a giftee's inbox in a reveal (GH #95), after the service verifies authorship in the audit log.
- **Never-do #8** excepts restoring a claim tampered with by someone other than its author, writing a claim's `Signed:` line (formerly `Revealed:`), rewriting its `Sign:` timing at its giver's request (GH #95, #112). Since GH #114 it also removes `Signed:` lines it didn't write; the revealed marker is gone.

From Hush ADR 0005 (GH #92):

- **Draw results** are not one entity per giver. Each person has one service-owned **inbox** (that person as `viewer`) holding their assignments across all Exchanges, plus one memberless **roster** per Exchange (named Draw List until GH #112) for pins, the draw log and the verified bindings. The service computes every draw; the Organizer cannot read the full set.

From GH #93 (recorded in Hush ADR 0003, §Suggestions):

- **Never-do #8** also excepts editing or archiving a suggestion at its suggester's request, after verifying authorship in the audit log.

From GH #112 (provisional, revisit at build):

- **The roster** is the only source the service trusts for who is in an Exchange: each participant's bound account and linked Wishlist (and lens), recorded after the edit-access proof. The Exchange List holds display data only.
- **The service is `admin` on an Exchange List while the Exchange is open**, so redeeming a join link adds the joiner at once. When the Exchange closes it drops to `viewer` and revokes unused join links; reopening restores `admin`. "No human administers a hidden entity" is unchanged: the Exchange List is the Organizer's own visible List, and the service never uses an admin's power to replace the owner. (Corrected by GH #125: djibb's `setListAuthRules` does let an admin rewrite the owner row, GH #127. Accepted for v1.) Never-do #3 is unchanged.
- **Join links:** the service mints a one-time join code per participant slot and records it in the roster. Redeeming it binds the redeemer's account to that slot. The Organizer can reissue it.
- **Handing out join links (GH #117):**
  - **Sending:** the Organizer sends each slot's link one-to-one through their phone's share sheet. The share text says the link is for that one person. Hush sends nothing itself.
  - **Getting a link again:** until a link is redeemed, the Organizer or a co-organizer can copy it again through a service call. Reissuing kills the old link, and closing the Exchange kills them all.
  - **Before sign-in**, a link shows only the Exchange name, the Organizer's first name, the occasion date and the slot's name, never the participants, any Wishlist or whether names are drawn. Before binding, a "You're joining as Grandma: yes / no" check.
  - **One account fills at most one slot per Exchange.** A second redemption is refused with a prompt to switch accounts. A slot with no account (a child) gets no link, receives only, and is never drawn as a giver. When that child later gets an account, the slot gets a link and the child is added as an editor on their list; ownership stays put until someone asks.
  - **Unbind:** the Organizer can unbind a slot. The service removes that account from the Exchange and from every Claims entity it reached only through that slot, then reissues the link. If the person already saw a name opening, the dialog says so and offers a redraw (the GH #115 pattern).

## Amendment: notifications are a seam, delivered in-app in v1 (GH #119)

- **One seam.** The service raises notification events through a single `notify(account, kind)`, with kinds such as names-drawn, reminder, reveal and inbox-new. v1 delivers them only in the app: the inbox tab's unread count and "what's new" marks.
- **Content-free.** A notification never carries a name, an item or an assignment. Anything sent outside the app only ever says "You have something new in Hush", with a link. Every future channel adapter (email, SMS, push) inherits this.
- **No scheduler.** The service stays call-driven. Moments that depend on the date (a reminder a week out, reveal day) are raised when the Organizer acts, or picked up by the next `reconcile`. The Organizer's screen offers "Tell everyone" at those moments: a share-sheet message for the family chat that the Organizer sends themselves.
- **"What's new" marks every changed list**, not just the giver's giftee's, so the mark can't point at an assignment (GH #115).
- **Deferred:** which outside channel, where its addresses come from (asked at join, never kept in the roster), and opt-outs. These are on the map's fog.

## Amendment: reading each other's lists, admins, closing and settings (GH #125)

- **The service grants read access to shared lists.** When a participant links a shared list (their Wishlist or a lens), their client also makes the service `admin` on it. From then on the service grants `viewer` to the Exchange's participants from the roster, so someone who joins can read everyone's list at once, without waiting for each owner to open Hush. Closing the Exchange revokes those grants, along with the service's own `admin` where no other active Exchange needs it. A shared list hides nothing from givers, so this gives the service no secret access.
- **An admin can replace the owner** in djibb today (GH #127). The service and co-organizers are admins on Exchange Lists, and the service is admin on shared lists. Accepted for v1: co-organizers are chosen family members, and the service never does it. GH #127 asks for a core guard.
- **Closing happens lazily:** at the first open of the Exchange (by anyone) after its date plus about 30 days, or when the Organizer closes it. An Exchange nobody opens has nothing to protect.
- **Exchange settings:** the Organizer sets the Exchange's time zone, and "on the day" uses it. Only the owner and co-organizers change settings.
- **Personal Lists** (a person's Wishlist and Maybe List) are theirs, not the service's, so their client finds them by a `Hush:` marker line in the owner's own catalog (`GET /entities`) and creates them if they're missing. v1 supports one Wishlist per person, plus lenses. Client-scoped slots (GH #126) would replace marker lines when a second client needs the same thing.

## Amendment: the GH #112 decisions, re-checked at build (S4, GH #132)

S1–S3 kept every GH #112 decision; S4 settles how they are built. The two one-way doors (the giftee follows the participant; the roster is the only source of who is in an Exchange) stand unchanged.

- **The Organizer's client makes the service `admin`.** The service never grants `admin` (never-do #3 is enforced on every role write), so the Organizer's client sends `changeMemberRole(a/hush, admin, expectedRole: null)` right after its `initList`. "Open" means exactly this: the List carries the `Hush: exchange` marker and the service is `admin` on it.
- **Join codes are derived, not stored.** A link's secret is an HMAC under the ADR 0006 keyring over the Exchange, the slot and a generation number: `join:<exchange>:<slot>:<n>`, 21 characters with the key version first. The roster stores only the generation (`Link: n`), so "copy again" recomputes the same link, reissuing bumps `n` (killing the old link), and no join code exists anywhere at rest. The code is `<exchange suffix>.<slot suffix>.<generation>.<secret>`: the ids and the generation ride along, so the secret is checked with no reads at all and a forged code is refused before the service touches djibb; only then is the generation compared with the roster's `Link:` (none of them is secret; every participant reads the Exchange List). An Exchange the service can't read answers as an invalid link, never an error, so a probe can't tell a private List from a missing one. It travels in the URL fragment (`/join#…`), which browsers never send to a server, then in request bodies; it is compared in constant time and never logged. A key rotation keeps unused links working, because the secret names its key version.
- **The roster's shape.** A memberless List at `roster(exchange)` with no sections, holding one item per slot that has needed a write, at a derived id `rosterSlot(exchange, slot)`, named for the slot, with `Link:`, `Account:`, `Wishlist:` and `Lens:` lines (the RosterSlot record). Only lines at their derived ids in a roster the service owns are read. A slot with no line is on link 1 and unbound. No sections, because a ListGroup can't be added later (GH #97) and pins, draw logs and pending assignments can be told apart by their own derived ids instead.
- **One account per slot, one slot per account.** A join is a compare-and-set on the slot's line (or a create at its derived id, which can't land twice), then a read-back: if someone else's account is there, the join is refused as used. If the same account landed in two slots at once, each join that sees the other backs out of its own slot, so at most one survives. Opening your own link again is not a reuse.
- **A binding on a removed slot binds nobody.** If the Organizer deletes a card, the account bound to it can join another slot (a re-added card), and the old line is no one's place and grants nothing.
- **The marker counts only in the settings' key run.** A `Hush: exchange` line quoted in a List's notes doesn't make it an Exchange.
- **Rate limits.** djibb limits by principal, so all service writes share `a/hush`'s budget. Each service route checks a per-caller budget (per client address for the join preview, tighter for reissuing a link) through one seam (`rateLimit.js`). Production enforcement is a follow-up; until then the seam lets everything through.
- **The join page's Organizer name** comes from the Exchange settings (`Organizer:`), written by the Organizer's client from their own display name: the service can't look up another account's name.
- **"That's me".** The Organizer (or a co-organizer) can take a slot themselves without a link.
- **Inboxes wait.** ADR 0005 creates a person's inbox when they first join any Exchange, but a ListGroup can't be added to an existing List (GH #97), so it is created by the slice that settles the inbox's sections, not at join.
- **Finding Exchanges.** A participant's client finds Exchanges by the `Hush: exchange` marker among the Lists it owns (`GET /entities`) and those shared with it (`GET /a/<suffix>/shared`), plus the ones it made or joined on this device.
- **Exchange settings** (the ExchangeSettings record): `Date:` (ISO date; the List's name stays the lasting name and the year is shown from the date), `Time zone:`, `Mode:`, `Signing:` (default `now` in open Exchanges, `on the day` in assigned ones), `Organizer:` and the marker. A value Hush can't use reads as its safe default.
