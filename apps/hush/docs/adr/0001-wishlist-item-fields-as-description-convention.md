# ADR 0001: Wishlist item fields as a description convention, as a trial run for item `meta`

- **Status:** Accepted
- **Date:** 2026-11-15
- **Layer:** Hush client (no protocol change)
- **Decided in:** GH #87 (map: GH #76)

A Hush wishlist item has a name, one or more links, a price, notes and a want-count. A djibb ListItem carries only `name`, `description`, one Quantity and one pointer, and has no item-level `meta` ([research for GH #77](https://github.com/ryangclark/djibb/blob/research/listitem-wishlist-fit/docs/research/listitem-wishlist-fit.md)). We store the extra fields as a **client convention inside `description`** instead of adding an item `meta` bag to the protocol now. Item `meta` will probably be needed one day, but nobody knows its shape yet. This convention is a deliberate, cheap way to find that shape out from real family use before anything is committed to the protocol.

## The shape

- **name:** plain text, never a markdown link, so it reads cleanly wherever an item is quoted.
- **want-count:** stored in the item's Quantity, not in `description`: a fixed count of N is `target_value: N, max_value: N`, defaulting to 1. The schema also requires a `unit`. `Quantity.value` is not the want-count; on wishlist items it is reserved for the owner's taken mark (ADR 0004). Open-ended ("as many as you like") leaves out `max_value`; Hush reads "no max" as open-ended.
- **description:** free notes first (size and colour go here), then a blank line, then a trailing run of recognised `Key: value` lines:

  ```
  Size M, any colour but orange.

  Link: https://example.com/scarf
  Link: https://example.org/scarf
  Price: about $30
  ```

  `Link:` may repeat, and the first one is the main link. `Price:` is free text shown as typed, with US dollars assumed and no sorting. The parser only takes recognised keys from that trailing run, and anything else is notes, so nothing is ever lost. There is no version marker; the parser is tolerant instead.
- **No** picture field and no "most wanted" flag: list order is priority.
- **Suggestions** use the same shape.

Parsing and writing live in **one Hush module**. Hush's form never shows the raw string, but djibb.com's edit panel does, so an owner can edit it there; the tolerant parser is what keeps that safe. Each `Key: value` line corresponds to one future `meta` key.

## Considered options

- **Item-level `meta` now.** Typed and cleaner, but a protocol change (schema, table column, `setItemFields` field set, insert path) placed in front of the build, made while we still don't know which fields matter.
- **Main link as a markdown link in `name`.** It would be clickable on djibb.com, but the name and link would be tied together and Hush would have to parse the name as well. Rejected because wishlists live in Hush and djibb.com isn't a target surface.

## Consequences

- On djibb.com the raw `description`, `Key: value` lines included, is shown and editable in the item edit panel (`EditPanel.svelte`). The parser must accept whatever comes back.
- `createListItem` currently drops `description` on insert (GH #96). Under this convention every item depends on `description`, so fix that bug as a build slice rather than working around it. For claims it is a hard v1 blocker, because a checker has no follow-up `setItemFields` (ADR 0003).
- **When to move to `meta`:** a second client needs to read these fields, or the server does (budget filters, link previews), or the field set has stopped changing after family use. Moving costs a protocol ADR plus a one-time migration of existing wishlists, and the single module makes the client side a swap.

## Amendment: coming from the family spreadsheet (GH #121)

A one-time move, not a sync. Year-to-year continuity inside Hush needs none of it: Wishlists are year-round, and next year's Exchange is started from last year's.

- **Paste or start from scratch.** An owner either starts an empty Wishlist or pastes rows copied from their sheet tab. Hush reads the columns into the fields above (name, `Link:`, `Price:`, notes, want-count) and shows a preview with a checkbox per row before anything is saved. No Sheets API (Drive scopes and Google's app verification), no CSV upload.
- **Each owner imports their own list,** or a parent imports their child's. Never the Organizer for everyone, since whoever imports becomes the owner.
- **Purchased is not imported.** Rows marked Purchased, and struck-through rows (read from the clipboard's HTML when possible), start unticked. Claims start fresh with each Exchange, and the owner never learns who bought what.
- **Cutover:** once the family switches, the sheet becomes view-only history. No running both, because two places to claim means double-buys.
