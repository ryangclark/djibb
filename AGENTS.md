# AGENTS.md

Guidance for agents working in this repo.

## The work

```
What if we took the Checklist seriously?
    it's a surprisingly useful primitive
So what if we get that right
Then build specific, useful, weird clients
What then? idk probably nothing
    but i keep working on it, on them
    i see worlds in the lists.
let us do this small thing well
```

## Agent skills

### Issue tracker

Issues are tracked as GitHub issues in `ryangclark/djibb` (via the `gh` CLI). External PRs are **not** a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: shared glossary in `CONTEXT.md`, routed by `CONTEXT-MAP.md`, with per-context `CONTEXT.md` files created lazily. Skills that say `GLOSSARY.md` / `GLOSSARY-MAP.md` mean these `CONTEXT` files; never create a `GLOSSARY` file here. See `docs/agents/domain.md`.

### Local end-to-end checks

`npm run e2e` starts an isolated local djibb + djibb.com + Hush, runs the Playwright suites and tears down. See `docs/agents/local-e2e.md`.
