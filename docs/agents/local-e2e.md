# Local e2e: the isolated stack and its Playwright suites

One command starts local djibb, djibb.com and Hush in isolation from the
owner's own dev servers, runs the Playwright suites against them, and tears
everything down. Built for agents (GH #192); humans can use it too.

## Run it

From the repo root, after `npm install`:

```bash
npm run e2e                       # start stack → run every suite → tear down; exits with Playwright's code
npm run e2e -- hush-s4            # one suite (any `playwright test` args after --)
E2E_HEADED=1 npm run e2e          # watch the browsers
```

To iterate on a suite without restarting the stack each time:

```bash
npm run e2e:stack                 # shell 1: start, print URLs, run until Ctrl-C
npm run e2e:test -- hush-s4       # shell 2: run suites against it, as often as you like
```

A reused stack keeps its D1. djibb allows 20 magic-link requests per IP per
hour, and the full run makes 6, so after about three reruns sign-in gets 429.
Restart `e2e:stack` (it wipes its state) or use `npm run e2e`.

Needs Google Chrome installed: the suites use system Chrome
(`channel: 'chrome'`), so no Playwright browser download is needed. Use
`E2E_BROWSER_CHANNEL=` (empty) for Playwright's bundled Chromium after
`npx playwright install chromium`.

## What it starts

| Part | URL | Log |
|---|---|---|
| djibb worker (`wrangler dev`) | http://localhost:8790 | `.e2e/logs/worker.log` |
| djibb.com (`vite dev`) | http://localhost:5190 | `.e2e/logs/djibb-com.log` |
| Hush (`vite dev`) | http://localhost:5191 | `.e2e/logs/hush.log` |

Ports can be overridden with `E2E_WORKER_PORT`, `E2E_INSPECTOR_PORT`,
`E2E_DJIBB_COM_PORT` and `E2E_HUSH_PORT`. The running stack's URLs are in
`.e2e/stack.json`. Startup applies D1 migrations, mints the `a/hush` token,
starts the three servers and waits until each one actually serves a page
(not just an open port). If a port is taken, it stops and says so: it
never kills anything it didn't start.

## Isolation and secrets

These rules hold by construction. Keep them when you change the harness.

- **Ports.** It never uses the owner's 8787, 5173, 5174 or 9229 (it refuses them).
- **State.** Its wrangler state (D1 and Durable Objects) lives in `.e2e/state/`
  via `--persist-to`. It is wiped at every start, so each run starts clean.
- **Config.** It writes its config only into `.e2e/config/` (gitignored, mode 0600):
  - The worker gets its file through `wrangler dev --env-file`. With
    `--env-file`, wrangler doesn't read `packages/server-cf/.dev.vars` at all.
  - djibb.com and Hush get theirs through `DJIBB_ENV_DIR`. Both apps'
    `vite.config.js` (`envDir`) and `svelte.config.js` (`kit.env.dir`) read
    it, so Vite and `$env/*` never open the app's own `.env`.
  - Nothing reads, copies or overwrites the owner's `.dev.vars` or `.env`.
    This was checked by running green with deliberately wrong decoy files
    in place.
- **Secrets.** Only throwaway local ones, made fresh at every start:
  - a random `HUSH_ID_KEYRING`;
  - an `a/hush` token from
    `seed-service --execute --local --persist-to .e2e/state`, which only
    exists in the isolated D1.

  It never uses `--remote`, production values or real OAuth secrets. The
  worker runs with `ENV=dev`, which turns on the magic-link dev seam that
  sign-in uses.
- **Processes.** Each server runs in its own process group. Teardown kills
  the whole group (including wrangler's `workerd`) on pass, fail or Ctrl-C,
  even during startup. If a run is killed hard (`kill -9`), the next start
  reaps its leftovers from `.e2e/pids.json`.

## Failures

- Traces, screenshots of every account's browser, and `error-context.md`
  (an accessibility snapshot of the page) go to `.e2e/artifacts/test-results/<test>/`.
- The HTML report is in `.e2e/artifacts/report`; open it with
  `npx playwright show-report .e2e/artifacts/report`.
- The server logs are in `.e2e/logs/`. They are overwritten at the next
  start, so copy them first if you need them.
- To open a trace: `npx playwright show-trace <trace.zip>`.

Read `error-context.md` first: it usually shows what the page showed
instead.

## Add a suite

Suites live in `scripts/e2e/suites/*.spec.mjs` and run one at a time against
one shared stack. Start from `hush-s4.spec.mjs`.

```js
import { test, expect } from '@playwright/test';
import { newAccount, djibbRole, closeAccounts } from '../lib/accounts.mjs';
import { stack } from '../lib/stack.mjs';

test('…', async ({ browser }) => {
    const a = await newAccount(browser, 'alice'); // fresh email, its own BrowserContext
    await a.signInHush();                          // or a.signInDjibbCom({ next: '/accounts' })
    await a.page.goto(`${stack().urls.hush}/exchanges`);
    // a.hush = { token, accountId } after signInHush
    expect(await djibbRole(a.hush.token, 'l/…', a.hush.accountId)).toBe('viewer');
    await closeAccounts([a]);
});
```

- **Accounts.** `newAccount(browser, label)` makes a new email and its own
  browser context, so cookies, storage and Replicache state are never
  shared. djibb creates the Account on its first sign-in.
  - `signInHush()` runs the real connect ceremony: Hush sign-in → djibb
    link → "Sign me in" → Connect → back on Hush. The test then reads the
    token from the `hush_token` cookie.
  - `signInDjibbCom()` signs in to djibb.com and sets its session cookie.
  - Both use djibb's dev-only magic-link seam (`_dev: true`). Hush's form
    doesn't send that flag, so the helper adds it to the outgoing request
    and keeps the `landing_url` from the response.
- **Check djibb's own state, not just the UI.** `djibbRole(token, entityId,
  accountId)` pulls the entity from djibb with that account's token and
  returns its role. For other state, use `@djibb/client` (`pullEntity`,
  `createTransport`) the same way.
- **Wait on real conditions.** Use `expect(...).toBeVisible()`,
  `waitForURL(predicate)`, or a `getByRole` locator. Don't sleep. After a
  click that navigates on the client, wait for the URL before you read
  `page.url()`.
- **Steps that depend on each other** go in `test.describe.configure({ mode:
  'serial' })`, with one `test` per assertion you want reported.
- **A real app bug that blocks a step.** Don't fix it in the suite. Mark
  that test `test.fixme` with the bug and its issue number, and file it.

## Files

```
scripts/e2e/
  stack.mjs              start/stop the stack (npm run e2e:stack)
  run.mjs                stack + playwright + teardown (npm run e2e)
  playwright.config.mjs  reads .e2e/stack.json; artifacts → .e2e/artifacts
  lib/accounts.mjs       newAccount, signInHush, signInDjibbCom, djibbRole
  lib/stack.mjs          the running stack's URLs
  lib/globalSetup.mjs    refuses to run with no live stack
  suites/*.spec.mjs      the suites
.e2e/                    gitignored: state/, config/, logs/, artifacts/, stack.json
```

The harness lives at the repo root, not inside an app, because it drives
three packages together. The older `e2e/*.sh` scripts (agent-browser,
servers started by hand) are separate, and still work against the owner's
own dev servers.
