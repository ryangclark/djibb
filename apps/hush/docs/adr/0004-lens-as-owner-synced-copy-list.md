# ADR 0004: A lens is a copy List kept in step by its owner's client

- **Status:** Accepted; amended by GH #123
- **Date:** 2026-11-15
- **Layer:** Hush client (no protocol change)
- **Decided in:** GH #91 (map: GH #76). Builds on Hush ADR 0001 (item fields) and ADR 0003 (one Claims entity per Wishlist).

djibb grants read access per entity, so an audience either reads a whole List or none of it. To show part of a Wishlist to one audience, Hush uses a **lens**: a separate List owned by the Wishlist's owner, holding **copies** of the chosen master items. The owner's Hush client keeps the copies in step with the master. The master Wishlist is always the source of truth, and claims always anchor to master item ids, so taken-ness is shared across every lens and every Exchange.

## The shape

- **A lens** is a List owned by the Wishlist's owner and named for its audience ("For the Shermans"). Its `description` carries a `Wishlist: <master id>` line. It is long-lived: it can serve several Exchanges and carry over to next year's fork. With no lens, a participant's shared list is the Wishlist itself.
- **A lens item** is a copy of a master item (name, description, Quantity) plus a `Source: <master item id>` line, using the ADR 0001 module. Givers' clients read `Source:` to find the item's claims in Claims(W).
- **Sync:** the owner edits only the master in Hush. Lens copies are read-only in Hush's UI, and the owner's client rewrites them on every master edit, plus a full re-sync from the master on open (to catch edits made elsewhere, e.g. djibb.com).
- **Inclusion:** each lens has a setting, "everything except what I hide" (the default; new master items appear) or "only what I pick".
- **Owner-marked taken:** on the master item, `value = target_value` (djibb's "done" convention, shown checked on djibb.com). Open-ended items store `target_value: 1`, so marked means `value: 1`. The mark is copied to lens copies with the other fields. `value` is otherwise unused on wishlist items, because claims live in Claims.
- **Linking a lens:** the service reads the lens with the caller's token, confirms the caller owns it, follows `Wishlist:` and confirms the caller owns the master too (Hush ADR 0002, ADR 0003).

## A lens is a relevance filter, not a secret

Claims(W) is shared by givers across every Exchange that W feeds (ADR 0003), so a giver can technically read claim rows on items outside their lens: a master item id, a count and the claim's note. Item text never leaks; claim notes can. Hush shows only claims on items in the viewer's lens. **An owner who needs real privacy from an audience keeps a second Wishlist**, which gets its own Claims entity and leaks nothing.

## Considered options

- **Separate Wishlists per audience, with no master.** Simple, but an item wanted by two audiences becomes two items with separate claims, so taken-ness doesn't carry across. That fails the "one wishlist feeding several Exchanges" goal.
- **A server-side projection** (djibb filtering one entity per audience). Core work and a sub-entity authorization layer, which ADR 0027 rules out.
- **Claims per lens, with the service mirroring counts** (to make a lens a real secret). Brings back the copy lag that ADR 0003 rejected.

## Consequences

- Edits made outside Hush reach lens copies only on the owner's next open in Hush.
- Lens items have their own ids, so anything item-addressed (claims, suggestions) must go through `Source:` to the master id.

## Amendment: My List and lenses on screen (GH #123)

Chosen from the prototype on branch `prototype/hush-participant-screens` (`owner-organizer-screens.PROTOTYPE.html`), mixing variants A, B and C.

- **My List** is a list of rows. Tapping a row opens a short bottom sheet (name, price, how many, links). Each row's ⋮ holds the less frequent actions: Hide from <audience>, Mark received, Remove. There is no "Edit" step. "+ Add an item" floats above the tab bar in thumb reach. The header ⋮ holds Paste from a spreadsheet (GH #121), Received items and **Manage visibility…**.
- **Pills preview audiences:** "Everyone" plus one pill per lens, shown by name. The UI never says "lens". In v1 a lens is made automatically, one per Exchange, the first time the owner hides something from that Exchange, and it carries over when next year's Exchange is started from this one. Lenses not tied to an Exchange (e.g. a list embedded on a family website) would fit the same pill row later; they are out of scope for v1.
- **Manage visibility…** is a full-screen grid, items × audiences, with a checkbox per cell (variant C's columns). It's for occasional bulk changes, not the default view.
- **Removing an item** happens right away, with a 10-second Undo. No quiet grace period (resolves the question left open by GH #118). Unarchiving later clears givers' "Removed" state, since that state is derived.
