# ADR 0005: The service draws names; each assignment is visible only to its giver

- **Status:** Accepted; amended by GH #95 and GH #112 (provisional, revisit at build)
- **Date:** 2026-11-15
- **Layer:** Hush client (no protocol change)
- **Decided in:** GH #92 (map: GH #76). Builds on Hush ADR 0002 (the service owns hidden entities).

In an assigned Exchange the **Hush service** computes the draw, and **nobody, the Organizer included, can read the full set of assignments**. Each giver reads only their own, from their **inbox**: a service-owned List, one per person, kept across Exchanges and years. Every new Exchange adds just two Lists (the Exchange List and its roster), however many people take part.

## Why hide the draw from the Organizer

The Organizer is nearly always a giftee in their own Exchange. With the spreadsheet, and with apps that let organizers see pairings (Elfster), someone always knows. "Even the person running it can't see" is the point of Hush. Whatever help the Organizer needs comes from service actions that reveal nothing (patches, redraw, "can't draw" diagnostics), not from looking.

## The draw

- **Rules:**
  - No self-draw. Always on.
  - **Exclusions:** the Organizer sets them per pair. They are stored one-way, and the UI defaults to adding both directions.
  - **Avoid last year's pairs:** a soft rule. It reads the previous Exchange's assignments when there is one in Hush, so it does nothing in 2026. Last year's pairs from the spreadsheet are never typed in, because whoever typed them would learn them.
  - **Avoid swaps** (A has B and B has A): a soft rule.
  - A single big loop is not required.
- Soft rules are dropped only when no draw satisfies them. If the hard rules have no solution, nothing is drawn, and the Organizer is told which participant is boxed in.
- **Pins:** the Organizer can pin pairs by hand, and the service draws the rest around them. Assigning everyone by hand is pinning everyone. A pinned assignment shows its giver "Set by <Organizer>". If the Organizer pins their *own* giver, Hush warns them that they will know who is giving to them.
- **Timing:** names can be drawn before everyone has joined. The draw needs only participant slots, and each slot is bound to its person through its own join link (GH #112), so nobody else can join as "Grandma" and receive her assignment. A giver who joins later sees their assignment after their next `reconcile`.
- **Late joiner** (no redraw): the service picks a random giver A, who has B, and makes it A → newcomer → B. **Dropout** (no redraw): whoever had the dropout takes the dropout's giftee. Both patches obey the same rules; if they can't, Hush offers a redraw. The changed giver and the newcomer each get a name opening. A patch tells the changed giver a second pairing (in A → newcomer → B, A can work out newcomer → B); see GH #115.
- **Redraw:** the Organizer can redraw at any time, after confirming. Every giver is told to check their new giftee. Claims are untouched, because they belong to Wishlists (ADR 0003).
- **Undo draw:** the Organizer can ask the service to archive every assignment (they live in service-owned inboxes). Givers are told the draw was cancelled, and the Exchange's mode can change again. That is the only way to switch an assigned Exchange to open after names are drawn.
- Every draw action needs owner or co-organizer `admin` on the Exchange List (ADR 0002).

## Where things live

- **Exclusions** are lines on a participant's item in the Exchange List (`Not: <participant item id>`), so every participant can see the rules. They show the rules, not the result.
- **Inbox:** one per person.
  - The service owns it, it has `workspaceId: null` and `default_role: 'restricted'`, and its person is its only member, as `viewer`. It is created when they first join any Exchange.
  - Each assignment is one item: `name` is the giftee's participant item id, and `description` carries `Exchange: <id>`, `Drawn: <date>` and `Pinned` (when pinned). The giver's client gets the giftee's display name from the Exchange List.
  - The client compares `Drawn:` with what it last showed to say "check your new giftee".
  - `reconcile` returns the inbox id to its own person only.
  - The inbox is the expected home for anything else the service tells one person only (reveal, notifications). From GH #112 it also receives each giver's own claims when an Exchange closes, and the owner's post-season "keep them on your list?" prompt.
  - **Assignment reveal** (GH #95): when the Organizer turns it on, or at the occasion time if they chose that, the service writes "your giver was …" into each giftee's inbox. It is a switch on the Exchange, off by default, and is the only way the full set of pairings ever leaves the service.
- **Roster** (named Draw List until GH #112): one per Exchange, owned by the service, with no members. It holds the pins, a dated log of draws and patches, each slot's join code, and each participant's verified binding (account, Wishlist, lens), which is the only source `reconcile` trusts. Pairings are not copied there: the service owns every inbox and reads them when it needs the full set. The Organizer's client reads pins back through a service call (owner or co-organizer only), so co-organizers work.

## Showing an assignment (GH #94)

The assignment is hidden on screen too, not just from other accounts, because the main time people look at a list together is a family chat ("pull up Grandma's list").

- **Name opening:** after a draw, redraw or patch, the giver's next open of the Exchange shows a one-time, full-screen "Open your name" moment. A pin's "Set by <Organizer>" is shown there.
- **Afterwards** nothing in Hush marks, sorts or mentions the giftee: no banner on their list, no highlight on the Exchange home. The giver can see it again under "Your name" (in the Exchange menu), behind press-and-hold.
- **No assignment-aware warning.** Claiming outside your assignment is `allow` in every Exchange (amends GH #84, which defaulted assigned Exchanges to `warn`), because a warning shown only on non-giftee lists would give the assignment away.
- **Your own claims** show as a small ✓ on the item. The PR #110 review notes the ✓ itself can give an assignment away when a list is shown to others; GH #115. The full list is "My claims" in the menu, across everyone's lists rather than per person.

## Considered options

- **The Organizer sees everything** (Elfster), or **hidden by default with a recorded "peek"** (everyone sees that the Organizer looked). Both give up the one secret the Organizer has a stake in.
- **The Organizer's client computes the draw.** The Organizer could read it, or at least the code running on their device could.
- **One "Your giftee" List per giver per Exchange.** Simple, but adds N + 2 Lists every Exchange, every year, each one a new entry in that giver's djibb.com "Shared with me" (GH #109).
- **The assignment in the giver's own "Hush keys" List.** The giver would own it and could quietly rewrite it.
- **Pins in the Organizer's inbox, with no roster.** One fewer List per Exchange, but co-organizers would need copies.
- **Separate all-manual and all-drawn modes.** Pins plus a draw cover both with one model.

## Consequences

- The inbox is the one service-owned entity a person is a viewer on. Never-do #3 still holds: it hides nothing from its own person.
- Avoiding last year's pairs depends on the 2027 fork (GH #106) being able to find the previous Exchange.
- The draw is only as random as the service's RNG. Use `crypto.getRandomValues`, with retry or backtracking. At family size, a rejection-sampled permutation is fine.
