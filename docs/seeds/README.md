# Seed lists

The Markdown files here are example Lists. `djibb contribute` pushes one as a
fresh **Blank** (an ownerless Template) and appends a reference to it on the
Contributed List. `djibb promote` (operator) then references chosen Blanks
from the homepage Seed Pool. See `packages/server-cf/bin/djibb.ts`.

```sh
./djibb contribute --path docs/seeds/one-bag-weekend.md --base <url>
./djibb promote --base <url>                    # list contributed entries
./djibb promote <slug|blank-id> --base <url>    # promote one
```

## Blanks seeded before GH #96 have empty item descriptions

Until PR #151 (GH #96, merged 2026-12-06), `insertListItem` left `description`
out of its `INSERT`. Every item written through `initList` content, including
every Blank that `djibb contribute` made, was stored with an empty description,
even when the source Markdown had indented description lines under the item.
List, group and entity descriptions were not affected; only item descriptions
were.

The fix does not rewrite stored rows. Blanks contributed before the worker with
#151 was deployed **keep their empty item descriptions**. Lists minted from
them do too, because `mintFromBlank` copies the Blank as it is stored.

To repair a Blank, re-contribute it and swap the references:

1. Re-run `djibb contribute` with the original source file. This makes a
   **new** Blank (random id) with the descriptions intact, and a new entry on
   the Contributed List.
2. `djibb promote <new-blank-id>` if the old Blank was in the Seed Pool.
3. On djibb.com, remove the old entry from the Contributed List and, if it was
   promoted, from the Seed Pool. The old Blank's Durable Object is left behind;
   nothing references it.

Don't patch the old Blank in place with `setItemFields`. It is ownerless, so
the write would go through, but it changes the Blank's content after Lists
were minted from it, and a re-contribute gives the same result with no
special tooling. Lists already minted from an old Blank belong to whoever
minted them and are not repaired.
