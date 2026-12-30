# Hush context

Hush (hush.gifts) is a gift-exchange client over the djibb protocol: year-round wishlists, and exchanges where what's being got for someone stays hidden from them. Shared domain language (List, Workspace, …) lives in the root [`CONTEXT.md`](../../CONTEXT.md).

## Language

### Exchanges

**Exchange**:
One occasion's round of giving among its participants, e.g. "Sherman Holiday Exchange · 2026". Its lasting name carries over to next year's Exchange; its year or date is data, not part of the name.
_Avoid_: group, exchange group, circle, family, Secret Santa

**Active / closed**:
Whether an Exchange is still running. It closes some weeks after its occasion, or when its Organizer closes it, and can be reopened until next year's Exchange is started from it. A standing list never closes.
_Avoid_: open (that's a mode), archived, finished

**Participant**:
A person taking part in an Exchange, under a display name that belongs to that Exchange ("Grandma" here, "Linda" elsewhere). A participant who brings no shared list is a giver only. Each participant is one person; a couple are two participants. A participant without an account (usually a child, whose parent links their list) receives only and is never drawn as a giver. One account fills at most one participant per Exchange.
_Avoid_: member (that's djibb's sharing word)

**Organizer**:
The person who runs an Exchange, usually also a participant. Not the same thing as djibb's `admin` or `owner` roles.
_Avoid_: host, admin

**Co-organizer**:
Someone the Organizer has made a second runner of the Exchange, with the same powers.
_Avoid_: admin, helper

**Join link**:
A one-time link for one participant's place in an Exchange. Whoever opens it becomes that participant. The Organizer sends each one privately and can copy it again or reissue it until it's used. **Unbinding** a participant frees their place and issues a fresh link.
_Avoid_: invite (that's djibb's emailed invitation), code

**Assigned / open**:
The two modes of an Exchange. In an assigned Exchange each giver has a giftee; in an open one everyone gives to anyone.
_Avoid_: secret mode, free-for-all (fine in UI copy), Secret Santa (fine in UI copy)

**Draw**:
Creating an Exchange's assignments at random. The Organizer can also set them by hand.

**Assignment**:
One giver→giftee pairing in an assigned Exchange. Known only to its giver (and, for a pin, the Organizer), until an assignment reveal tells the giftee.
_Avoid_: match, pairing

**Name opening**:
The one-time moment a giver first sees their assignment, after a draw, a redraw, or a change that gives them a new giftee. Afterwards Hush shows the assignment only when the giver asks, so a list can be looked at with others without giving it away.
_Avoid_: reveal (that's what the giftee gets), unwrap

**Exclusion**:
A rule that one participant doesn't draw another. One-way; a couple is two exclusions. Visible to every participant.
_Avoid_: restriction, block

**Pin**:
An assignment the Organizer sets by hand; the draw fills in the rest around it. Its giver is told the Organizer set it.
_Avoid_: manual match, fixed pair

**Redraw**:
Making all of an Exchange's assignments again. Adding a late joiner or removing a dropout changes one giver's assignment instead, without a redraw.
_Avoid_: reshuffle

**Giver / giftee**:
Roles within an Exchange. In an open Exchange everyone is both. A Wishlist's giftees are the participants who bring it, not necessarily its owner.
_Avoid_: buyer, recipient, Santa

### Lists and items

**Wishlist**:
A person's long-lived List of the things they'd like, kept all year round. A List used as a wishlist, not a new kind of entity.
_Avoid_: gift list, registry

**Owner**:
The person who keeps a Wishlist. Same word as djibb's `owner` role. Not always its giftee: a parent can keep a child's Wishlist.

**Shared list**:
The list a participant brings to an Exchange: their Wishlist, or a lens of it. The other participants read it through ordinary djibb sharing.
_Avoid_: entry, lens (for the role)

**Lens**:
A List showing a chosen part of someone's Wishlist to one audience, kept in step with it by its owner. Named for its audience ("For the Shermans") and reusable across Exchanges and years. Shown in the app by its name only; the word "lens" never appears on screen. Today each one is made for an Exchange, the first time its owner hides something from that Exchange.
_Avoid_: filter, view, sub-list

**Item**:
One thing on a Wishlist or shared list.
_Avoid_: wish, gift idea

**Open-ended item**:
An item with no set count: any number of givers can each claim some, and it's taken only when its owner says so.
_Avoid_: unlimited, recurring

**Maybe**:
An item a giver is considering for someone but hasn't claimed. Private to that giver: it marks nothing as taken and nobody else sees it.
_Avoid_: idea (that's a Suggestion), saved, shortlist

**Suggestion**:
An item someone else adds for a giftee, hidden from that giftee. Only the person who suggested it can change or remove it.
_Avoid_: hidden item, idea

**Section**:
A ListGroup inside a List, so that "group" here never means people.
_Avoid_: group

### Claims

**Claim**:
A giver's mark that they're getting an item, hidden from its giftee. One state: no separate "reserved" or "purchased".
Not djibb's "claim" (accepting an invitation, or claiming an entity).
_Avoid_: reservation, purchase, bought (fine in UI copy)

**Claimed / given / retracted**:
The states of a claim, which follow from the Exchange, never set by the giver. A claim is claimed until the occasion date is over (in the Exchange's time zone), then given. One taken back is retracted, and hidden from everyone.
_Avoid_: purchased, delivered, done

**Stage**:
Where a giver's own gift has got to: planned, bought, arrived, wrapped or given. Each claim has its own, private to its giver, and it changes nothing about the claim: other givers still see only claimed or given.
_Avoid_: status, progress

**Off-list gift**:
A gift a giver tracks that comes from no Hush list. Private to them, and never a claim. It has a stage once it’s a plan; until then it shows with a “?”, as a Maybe does.
_Avoid_: custom gift, manual item

**Unclaim**:
A giver taking back their own claim, which makes it retracted. Claiming the same item again brings that claim back rather than adding another.
_Avoid_: cancel, delete (a claim is never deleted)

**Named / anonymous claim**:
A named claim shows its giver to other givers; an anonymous one shows no one until its giver signs it.

**Signing**:
An anonymous claim's giver letting the other givers know it's theirs. Only the giver decides: now, on the day, or never. A named claim is one signed now, from the start. The giftee learns nothing from signing.
_Avoid_: reveal (that's what the giftee gets), unmasking

**Inbox**:
A person's own place for things Hush tells only them, such as their assignment in each Exchange. One per person, kept across Exchanges and years.
_Avoid_: mailbox, notifications

**Reveal**:
A giftee learning who gave to them, delivered to their inbox. Two kinds: a **claim reveal** tells them who got which item, and covers signed claims only; an **assignment reveal** tells them who drew their name.
_Avoid_: item reveal, gifter reveal, signing (that's for the other givers)

**Taken**:
An item whose claimed (not yet given) claims cover its count, or which its owner has marked taken. An open-ended item is taken only when its owner marks it.
_Avoid_: purchased, claimed (for the item)
