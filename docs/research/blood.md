# What if one djibb client were written in Blood?

Try a tiny window that answers **“What’s next?”** Give it one List. Show the first unfinished Item, the Group path that makes its name meaningful, and its Quantity. A cook sees “Finish → Salt, 1 of 2 tsp” without scrolling back through the ingredients. Start read-only. [next.blood](blood/next.blood) reads an ordered JSON array of rows from stdin and prints one line. Each row carries `name`, `value`, `target_value` and `unit`. The [Node adapter](blood/rows.mjs) puts the Group path in the display name. The window and network integration below are proposals.

Blood already ships [a checklist demo](https://github.com/anomalyco/blood/blob/dev/pkg/ui/README.md). From its source checkout, run `blood run ui.checklist.main`. Its `draw` function describes a view of state and `on` handles messages. If we add writing, pin the displayed Item by ID across a refresh. If a collaborator finishes it while the cook reaches for the button, the click must never land on the next Item.

## Try it offline

From the repo root with workspace dependencies installed, Node 26 and [Blood 0.0.26](https://github.com/anomalyco/blood/releases/tag/v0.0.26) on PATH, run

```sh
cd docs/research/blood
blood test
printf '# Soup\n- [x] Heat water\n## Finish\n- [ ] Salt — 0.5/2 tsp\n' | node rows.mjs | blood run
```

This printed `Finish → Salt (0.5/2.0 tsp)` on Apple Silicon. Change 0.5 to 2 and you get `All done`. Change it to 3 and Salt comes back. Three Blood tests cover an overshoot, ordering and an empty List.

The adapter uses [djibb’s Markdown parser](../../packages/protocol/src/list/markdown.ts). We never serialize back to Markdown. [That encoding loses identity](../adr/0012-list-as-markdown-and-json-encoding.md), so two Items with the same name cannot safely be addressed for writes. For live reads, replace the parser with a validated pull and use the same module’s `listToModel` before flattening. Check for missing children first because that helper skips dangling references.

## How to connect it

1. Have a small JS host call [pullEntity](../../packages/client/src/oneshot.js) for a fresh snapshot. Keep credentials and HTTPS there. [Blood’s authors](https://blood-lang.org/) call it early pre-alpha and warn against production use of its TLS and cryptography.
2. Validate the snapshot with [the protocol schemas](../../packages/protocol/src/list/index.ts). Follow the root and Groups’ `child_element_refs` in order. Patch order tells us nothing about which instruction comes first. Send the window only the ordered rows it needs. A missing root means “List unavailable” because a caller below the view floor gets an empty patch. Reserve “All done” for a readable, complete tree.
3. In Blood, compare `value == target_value` for [every Quantity](../../CONTEXT.md#listitem). The same rule covers checkboxes and fractional amounts. Test the overshoot explicitly — 3 of 2 is unfinished. [Blood’s JSON derive](https://blood-lang.org/) handles the row type. Keep cross-field bounds and entity validation in the host until both implementations pass the same fixtures.

A refresh button fits [one-shot pulls](../creating-a-client.md). Live collaboration adds WebSocket pokes, incremental sync, optimistic updates and reconciliation. For a browser version, keep [the existing Replicache integration](../../packages/client/src/replicache.js) in charge of that work.

## A better test of the language than a speed benchmark

[Blood’s effects and model checker](https://blood-lang.org/) make a particular failure worth exploring. Declare a push service with `needs`, substitute a simulated transport with `provide`, and model one append with three possible outcomes — applied, refused, unknown. Check two properties across delivery, response loss and retry. One intent creates at most one Item. The client never reports a refused append as successful.

The second property fails in the current code. We tried it on Blood 0.0.26 with its `verify` library ([push.blood](blood/push/push.blood), [the model and tests](blood/push/push_tests.blood)). The shortest failing run is send, refused, reply lost, send again, and the client says “saved”.

1. The server refuses an append at the cap, advances the client’s mutation ID and [returns a refusal](../../packages/server-cf/src/list/fetch.ts) to a caller using `X-Djibb-Push-Outcomes: 1`. The response is lost.
2. The caller correctly retries with the same identity. The [Durable Object’s `handleMutation`](../../packages/server-cf/src/list/durable_object.ts) sees an old ID and acknowledges it without replaying the refusal.
3. [pushMutation](../../packages/client/src/oneshot.js) sees no refusals this time. The caller could report success even though nothing was added.

If the server remembers the refusal and replays it, both properties hold in all 52 reachable states, with up to four tries. That checks the design. The server code itself still needs a test ([#242](https://github.com/ryangclark/djibb/issues/242)). To run the model:

```sh
cd docs/research/blood/push
blood test
```

Preserve the identity across retries. For a readable List, pull and look for the intended Item ID before claiming success. A [blind submitter](../adr/0021-role-gated-reads-and-read-write-role-lattice.md) cannot do that. Show “couldn’t confirm” or design a replayable receipt.

## How far could we take a rewrite?

| Layer | First experiment | What would still need to work |
| --- | --- | --- |
| Protocol | Port one pure Quantity rule and compare results on generated inputs. | [Zod and the shared mutator registry](../adr/0014-protocol-client-backend-package-split.md) carry runtime behavior. Generating JSON types alone leaves validation and mutation semantics open. |
| Browser apps | Run that same rule as [Blood WebAssembly](https://blood-lang.org/) under the current UI. | A quantity step compiled to 2.6 KB and gave the right answers in Node. It needs a `wasm-ld` at least as new as Blood’s LLVM; LLD 19 failed and 22 worked. Measure the whole interaction including conversion across the JS boundary. Preserve keyboard behavior and [Hush’s separate entities for secret data](../adr/0027-read-secrecy-via-entity-decomposition.md). |
| Cloudflare backend | Import a precompiled module from a Worker and compare its decisions with TypeScript without issuing a second write. | [Workers supports Wasm with limited WASI](https://developers.cloudflare.com/workers/runtime-apis/webassembly/). Keep Durable Object lifecycle, SQLite, alarms, sockets and [D1 reconciliation](../adr/0007-d1-reconciliation-sweeper.md) in the host. Blood service declarations still need implementations for [the storage port](../../packages/protocol/src/list/store.ts) and [Effect-backed services](../adr/0015-effect-as-backend-spine.md). |

## Where to take it next

Build one small client core in Blood: the Quantity rule, “what’s next”, and push with safe retry. It would say what it `needs` (a way to push, storage, a clock), and each host would supply its own: a browser, a board or a test. The compiler checks that none is missing.

Those checks stop at Blood’s edge. djibb’s schemas are TypeScript, and we found nothing that generates Blood types from them. So test the core against cases generated from the protocol package. The first real use would be [Next](../../apps/next/README.md) reading one real List.

Blood 0.0.26 has no ESP32 target. Two [community ports](https://github.com/anomalyco/blood/issues/3561) report running on ESP32-S3 hardware. We haven’t tried either.

I’d take the window and the retry model independently. Both can teach us something useful even if we never ship a Blood binary. Revisit a wider port when a measured bottleneck or a demonstrated correctness win justifies maintaining the language boundary.
