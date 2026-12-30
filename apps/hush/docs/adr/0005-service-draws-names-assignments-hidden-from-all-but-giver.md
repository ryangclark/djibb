# ADR 0005: The service draws names; each assignment is visible only to its giver

- **Status:** Accepted; amended by GH #95, GH #112 and GH #115 (#112 and #115 provisional, revisit at build); the ✓ lock and Giving as built in S9 (GH #137); the ✓ lock's control redesigned as the Gifts button (GH #232); the gift tracker's stages and rows, then its grid (GH #226)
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
  - **Avoid last year's pairs:** a soft rule, **off by default** (GH #115). It reads the previous Exchange's assignments when there is one in Hush, so it does nothing in 2026. Last year's pairs from the spreadsheet are never typed in, because whoever typed them would learn them.
  - **Avoid swaps** (A has B and B has A): a soft rule, **off by default** (GH #115).
  - The Organizer can turn either soft rule on. The toggle says "Makes it easier to guess who drew whom in small groups": with 3 couples excluded from each other, a couple who share their names guess their own giver right 30% of the time (blind: 25%), and 50% with avoid-swaps on. With 2 couples and avoid-swaps, only two draws exist and one name gives away all four.
  - A single big loop is not required.
- Soft rules are dropped only when no draw satisfies them. If the hard rules have no solution, nothing is drawn, and the Organizer is told which participant is boxed in.
- **Forced assignments** (GH #115): before drawing, the service counts the valid draws (cheap at family size). Any assignment that is the same in every valid draw was in effect chosen by the rules, so its giver's name opening says "The rules decided this one", like a pin. The Organizer is told beforehand how many assignments the rules force and can loosen them. Hush doesn't refuse such a draw.
- **What Hush promises** (GH #115): nobody, the Organizer included, can *read* the draw. What can be *worked out* from the rules, your own name and family gossip is accepted, and Hush doesn't try to hide it.
- **Pins:** the Organizer can pin pairs by hand, and the service draws the rest around them. Assigning everyone by hand is pinning everyone. A pinned assignment shows its giver "Set by <Organizer>". If the Organizer pins their *own* giver, Hush warns them that they will know who is giving to them.
- **Timing:** names can be drawn before everyone has joined. The draw needs only participant slots, and each slot is bound to its person through its own join link (GH #112), so nobody else can join as "Grandma" and receive her assignment. A giver who joins later sees their assignment after their next `reconcile`.
- **Late joiner** (no redraw): the service picks a random giver A, who has B, and makes it A → newcomer → B. **Dropout** (no redraw): whoever had the dropout takes the dropout's giftee. Both patches obey the same rules; if they can't, Hush offers a redraw. The changed giver and the newcomer each get a name opening. A patch tells the changed giver a second pairing (in A → newcomer → B, A can work out newcomer → B). Accepted (GH #115): the Organizer's patch confirmation offers "Or redraw so nobody can work anything out".
- **Redraw:** the Organizer can redraw at any time, after confirming. Every giver is told to check their new giftee. Claims are untouched, because they belong to Wishlists (ADR 0003).
- **Undo draw:** the Organizer can ask the service to archive every assignment (they live in service-owned inboxes). Givers are told the draw was cancelled, and the Exchange's mode can change again. That is the only way to switch an assigned Exchange to open after names are drawn.
- Every draw action needs owner or co-organizer `admin` on the Exchange List (ADR 0002).

## Where things live

- **Exclusions** are lines on a participant's item in the Exchange List (`Not: <participant item id>`), so every participant can see the rules. They show the rules, not the result.
- **Inbox:** one per person.
  - The service owns it, it has `workspaceId: null` and `default_role: 'restricted'`, and its person is its only member, as `viewer`. It is created when they first join any Exchange.
  - Each assignment is one item: `name` is the giftee's participant item id, and `description` carries `Exchange: <id>`, `Drawn: <date>` and `Pinned` (when pinned). The giver's client gets the giftee's display name from the Exchange List.
  - ~~The client compares `Drawn:` with what it last showed~~ The service records that a name opening was seen (GH #125).
  - `reconcile` returns the inbox id to its own person only.
  - The inbox is the expected home for anything else the service tells one person only (reveal, notifications). From GH #112 it also receives each giver's own claims when an Exchange closes, and the owner's post-season "keep them on your list?" prompt.
  - **Assignment reveal** (GH #95): when the Organizer turns it on, or at the occasion time if they chose that, the service writes "your giver was …" into each giftee's inbox. It is a switch on the Exchange, off by default, and is the only way the full set of pairings ever leaves the service.
- **Roster** (named Draw List until GH #112): one per Exchange, owned by the service, with no members. It holds the pins, a dated log of draws and patches, each slot's join code, and each participant's verified binding (account, Wishlist, lens), which is the only source `reconcile` trusts. Pairings are not copied there, except pending ones for slots nobody has joined yet (GH #125): the service owns every inbox and reads them when it needs the full set. The Organizer's client reads pins back through a service call (owner or co-organizer only), so co-organizers work.

## Showing an assignment (GH #94)

The assignment is hidden on screen too, not just from other accounts, because the main time people look at a list together is a family chat ("pull up Grandma's list").

- **Name opening:** after a draw, redraw or patch, the giver's next open of the Exchange shows a one-time, full-screen "Open your name" moment. A pin's "Set by <Organizer>" is shown there.
- **Afterwards** nothing in Hush marks, sorts or mentions the giftee: no banner on their list, no highlight on the Exchange home. The giver can see it again under "Your name" (in the Exchange menu), behind press-and-hold.
- **No assignment-aware warning.** Claiming outside your assignment is `allow` in every Exchange (amends GH #84, which defaulted assigned Exchanges to `warn`), because a warning shown only on non-giftee lists would give the assignment away.
- **Your own claims** (amended by GH #115): a ✓ on an item says *you* claimed it, which gives the assignment away when a list is pulled up in front of family. So the ✓s are hidden behind a control in the list header:
  - **hold** to peek; **hold and slide** along the header (an unlock-style track) to keep them on; **one tap** on the lit button turns them off. Hard to turn on, easy to turn off. A single tap while off shows the hint "Hold to peek · slide to keep on".
  - On desktop: hold the mouse or `M` to peek; drag the button or `Shift+M` to keep on.
  - "Kept on" ends when you leave the Exchange, Hush goes to the background, or after a few minutes idle. The button stays lit while on.
  - The ✓s start **off** in assigned Exchanges and **on** in open ones. Same control everywhere.
  - With a screen reader on, the control is a plain "Show my claims" toggle with the same auto-off, also offered in the Exchange menu.
  - The claim sheet still says "You already claimed this", so the check happens when you act even with ✓s off. **Taken** shows regardless, since it doesn't say by whom.
- **My claims** (tab label **Giving** since GH #123) is its own tab: everything you've claimed, for everyone, in every Exchange, grouped by person with each claim's note and a rough per-person total from `Price:` lines (marked approximate). It opens only with the same hold-and-slide and locks again when you leave it, like "Your name". To be tried in the giver-view prototype (`prototype/hush-giver-view`).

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

## Amendment: the participant's screens (GH #122)

Chosen from the prototype on branch `prototype/hush-participant-screens` (variant A's shell with variant C's Exchange landing).

- **Four bottom tabs:** **Exchanges**, **Giving** (was Purchases), **My List** and **Inbox** (with an unread count). The tab was labelled "Purchases" here, then renamed **Giving** in GH #123. The domain word stays **claim**, and a claim is a plan to give, not proof of purchase. The tab keeps the hold-and-slide lock. My List is the owner's Wishlist editor (GH #123).
- **Exchange landing:** a grid of people cards, alphabetical, all alike. Your own card is muted and the giftee is never singled out. A dot on a card marks a list that changed since you last looked (GH #119).
- **Progressive disclosure:** routine actions (Unclaim, Your name, Exchange details, leaving) sit behind a ⋮ menu, and settings behind a gear. Only states that need an answer stay on screen, such as a removed item's "Still giving it / Retract".
- **Name opening:** the first time a name is available, a full-screen splash opens it once. The service marks it viewed, and from then on "Your name" lives in the Exchange's ⋮ menu, behind the same hold-to-peek. A redraw or patch brings the splash back once.

## Amendment: the Organizer's screens and the Giving tab (GH #123)

- **The Organizer works on the people grid itself.** For the Organizer and co-organizers, each person card shows its join-link status (joined, link sent, not sent, no account) and has a ⋮ with: send or copy the link, reissue, unbind, no account / has an account now, and remove (GH #117). No explainer text. Other participants see the plain grid.
- **A sticky footer**, "4 of 6 joined · Draw names…", opens a bottom sheet with the rules (couples, avoid-swaps and avoid-last-year off by default with the odds note, pins) and "Draw now". After the draw: "Nobody can see the whole draw, not even you", then "Tell everyone" (GH #119).
- **The Exchange's gear** holds the less frequent actions: co-organizers, reveal assignments on the day, close or reopen, redraw, undo draw.
- **Giving** (was Purchases) holds your claims, plus a **Maybe** section: items you're considering but haven't claimed. Maybes are private to you, so it lives in a List only you own and never in Claims(W). The whole tab sits behind the hold-and-slide lock. My List and Giving stay separate tabs for v1, because only Giving needs the lock.

## Amendment: shared devices (GH #124)

The djibb client keeps a local copy of every List it has opened (claims, Maybes, the inbox and assignments), which outlives closing the app.

- **One person at a time.** No account switcher: one would let anyone holding the device switch into your account and open your name. Switching means sign out, then sign in, which with Google is about two taps.
- **Signing out wipes the device:** the local copy, the inbox, claims, Maybes and the token. It lives behind the gear and warns "Anything not yet synced will be lost" only when unsynced changes exist.
- **"This is a shared device"** is a checkbox on the sign-in screen, off by default. When ticked, the token lasts only for that browser session and the local copy is wiped when it ends.
- **A couple sharing one email account** needs no new rule. The holder fills their own slot, and the partner's slot is marked no account (receives only), with the holder linking the partner's list. If the partner later gets their own email, their slot gets a join link (GH #117).

## Amendment: pending assignments and the seen mark (GH #125)

- **Pending assignments.** When names are drawn before a slot's person has joined, that slot's assignment waits in the roster, which has no members, so only the service can read it. When the person joins, the service moves it into their inbox, and their next open shows the name opening.
- **The seen mark is the service's.** "Got it" on the name-opening splash calls the service, which marks that assignment item in the inbox. The unbind dialog (GH #117) and the one-time splash (GH #122) read that mark. The client keeps no seen-state of its own.

## Amendment: the ✓ lock, Giving and Maybes as built (S9, GH #137)

- **The lock's scope.** One per Exchange (its people's lists included) and one for the Giving tab. Moving between people in one Exchange keeps "kept on"; any navigation outside the scope forgets it. While off, a list reads exactly as another giver sees it: your claims count among the others, and items only your claims bring ("Gone from their list") aren't listed.
- **The control** (as S9 shipped it; replaced by the GH #232 amendment below). An unlock-style track under the list's header. A press peeks only after 200 ms, so a tap never flashes the ✓s. Auto-off turns them off where they start off (assigned Exchanges, Giving) after 3 minutes idle or when Hush goes to the background; it ends a peek anywhere (idle too) and never turns them on. Leaving the window or the screen always ends a press or a held `M`. The hint fades after a few seconds. The screen-reader toggle is a visually hidden switch beside the track ("Show my claims"; "Show your gifts" on Giving, matching its track), shown when it has keyboard focus. Not yet also in an Exchange menu, since the Exchange has no ⋮ menu yet.
- **The Giving List.** Maybes live in a List the giver owns, unfiled, with no other members, found in their own catalog by a `Hush: giving` line (not `maybe`: the same List will hold the gift tracker, GH #226). It is never adopted by name.
- **Only while provably private.** djibb's `transferOwnership` needs no consent, so someone could plant a marked List on a giver (make it, add them, hand it over, stay on as admin), and an admin of one of their Lists could add the marker. So Hush uses a Giving List only while the giver is its one and only member, as owner, with no pending invites, in no Workspace, restricted to everyone else, and marked with exactly one `Hush:` kind. It checks that when it finds one, each time a remembered one opens, and again before every Maybe it writes (offline it doesn't write). One that fails is quietly forgotten, never deleted, and the next Maybe goes into a fresh one. "None found" is remembered for the session, so screens don't rescan the catalog.
- **What the lock doesn't cover.** The Giving List is an ordinary List in its owner's djibb.com catalog, so anyone looking at their djibb.com account sees their Maybes there, unlocked. It has no sections (GH #97); each row is one item (`GivingRow`: the giver's note, then `For:`, `Wishlist:`, `Item id:`, `Exchange:`, `Link:`, `Price:`). A row whose item the giver has no live claim on reads as a Maybe (a given claim from another year doesn't hide it); once claimed, the same row stays, as that claim's private companion. A Maybe is saved from the claim sheet ("Not sure yet? Save as a Maybe"); claiming one opens the normal claim sheet on that person's list, in the Exchange it was saved in while that one still brings the list. The request leaves the URL at once, so Back or a reload doesn't reopen the sheet.
- **The claim sheet respects the lock.** With the ✓s off it reads the same whether the item is yours, a Maybe or neither: one button label, the Maybe offer always there, no "You’re already getting this" or "It’s one of your Maybes", and a constant reminder to check the lock before claiming again.
- **Room for the gift tracker (GH #226).** A stage goes on that same row as a `Stage:` line, which every reader from S9 on keeps in place, and the row's notes are already the private per-gift note. Rows match claims by Wishlist and item, not by claim row, so a raised or re-made claim keeps its stage. No migration.
- **The total** is per person, over live claims only (given ones are listed apart), from each item's `Price:` text: the number by the currency sign (else the first), the middle of a range, European separators, and `CHF`, `kr` and `R$`; marked "About" and counting what had no price. Limits: "$5 each" isn't multiplied, and a lone "1.299" reads as a decimal.
- **One row per item** means one stage and one note per item: two claims on an open-ended item, or a standing list's item given again next year, would share them. GH #226 decides how to key that.

## Amendment: the ✓ lock as a Gifts button (GH #232)

Decided in the gift tracker prototype (`prototype/hush-gift-tracker`) and tried on an iPhone. It replaces the slide track and its hint everywhere this ADR mentions a hold-and-slide; the lock's scope, auto-off, defaults, keyboard shortcuts and screen-reader switch don't change. The switch stays at the top of the screen it's for, not beside the button; it reads "Show your gifts" on both screens, and the sentences below name it to a screen reader. Auto-off runs on every screen, not only those with the button: "kept on" covers a whole Exchange, whose own page has none.

- **Beside the tabs.** A round "Gifts" button in the tab bar's own row, only on screens that have the lock (Giving, a person's list). It stays in thumb reach, since hiding has to be quick, and takes no extra height.
- **Hold to peek, slide up to keep on, press to hide.** A press shows at once and raises a short "Keep on" rail; 40px up pins it. This drops the 200 ms delay, so a tap now flashes the ✓s and shows the hint. Still harder to turn on than off.
- **The icon** is a padlock with an eye in it. The eye says whether gifts show, the padlock whether they stay showing, so a peek is a locked padlock with an open eye.
- **The locked Giving tab** says "Your gifts are hidden" and how to show them, rather than masking each row: a masked list still shows who you're giving to and how far along you are.
- **Pointing at it.** Where a sentence sends someone to the button (the locked Giving tab, the locked claim sheet), it shows a small plain padlock before the word "Gifts". The eye is left out: it's too fine at text size.

Rejected:

- **A solid band above the tab bar**, with Prices and Help beside Gifts. About 67px on every such screen, always, where the slide track scrolled away. Prices and Help don't need thumb reach.
- **A double tap to keep on.** Nothing on screen teaches it. The rail does.
- **A button floating over the list.** It would cover the right-hand column of the gift tracker's grid.

## Amendment: the gift tracker's stages (GH #226)

Settles what the S9 amendment left open ("One row per item"), and replaces its "Rows match claims by Wishlist and item, not by claim row".

- **A stage belongs to a claim, not an item.** Two jars of honey claimed at different times, or a standing list's item given again next year, each keep their own. It's one more row on the giver's Giving List, beside the Maybe's, which is left as it was: the same lines plus `Claim:` (the claim row's id) and `Stage:`. Unclaiming leaves the row, so claiming again brings the stage back with the claim. Claiming one more of something already past Planned makes a new claim row rather than raising that one, so the new one starts at Planned.
- **Its id is the claim row's id.** Creating an id that exists is a quiet no-op in djibb, so two devices staging one claim can't make two rows.
- **Stages** are planned, bought, arrived, wrapped, given. They are private to the giver, and Claims(W) never changes: to everyone else the claim is still claimed until the occasion is over. The giver's own stage wins once set; until then a claim reads planned, then given after the date. So a gift marked Bought and not handed over stays under the person, past the date, until it's marked Given.
- **Moving a Maybe past Planned asks first.** It opens the normal claim sheet, which says that marking it claims it and that other givers will see the claim. The stage is set only once it's claimed, and Undo takes back both.
- **Written only when checked.** The dial moves at once, but a stage is saved under the same rule as a Maybe: the Giving List is checked private just before, so offline it isn't saved, and says so.
- **Off-list gifts and people** (shapes and readers only; nothing makes them until the grid does). A gift from no Hush list has `Person:` (a Wishlist's id, or a person row's) and no item. A person is a row with `Kind: person`, and `Wishlist:` when Hush already knows them; the rows' order in the List is the giver's own order. Neither names an item, so an S9 client skips them.

## Amendment: the gift tracker's grid (GH #226)

The Giving tab's body is now a grid: a column per person, three across, a plain list of gifts under each name. **By stage** shows the same gifts as a board. It replaces the per-person cards, the Maybe section and the Given fold.

- **Who gets a column.** People the giver added; everyone with a list in an open Exchange still to come; and anyone with a gift. In an assigned Exchange, someone shows only once there's a gift for them, because the giver gives to one person there, not to all. Someone who hasn't shared a list yet has no Wishlist to hang gifts on, so they show once they share one.
- **"?" means not sure yet.** Maybes show it, and so does an off-list gift with no `Stage:`. One tap makes an off-list one a plan. A Maybe still goes to its claim sheet, which asks first.
- **Order.** Reordering gives everyone on the grid a person row and moves those rows to the front of the List. For someone Hush knows, the row's id comes from their Wishlist's id, so two devices can't make two.
- **Given, once the occasion is over,** moves to a "Given before" list under the grid. An off-list gift for no Exchange has no date, so it stays until it's removed.
- **An off-list gift's Exchange** is the one the grid is narrowed to, else that person's next, else none.
- **While gifts are hidden,** the countdown line and the menu stay, but Reorder, Add a person and Prices are off, and any open sheet closes for good.
- **Until the person's page is built,** a name opens their list in the Exchange, a gift opens a small sheet, and + opens a sheet to type in.
- **Every write to the Giving List** goes through one queue (`givingSaver.js`): checked private first, held open until djibb has it.
- **No header block on this tab.** The grid gets the height; Settings is on the other three tabs.
