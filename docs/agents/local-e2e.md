# Local e2e: the isolated stack and its Playwright suites

One command starts local djibb, djibb.com and Hush in isolation from the
owner's own dev servers, runs the Playwright suites against them, and tears
everything down. Built for agents (GH #192); humans can use it too.

## Run it

From the repo root, once:

```bash
npm install
npm run e2e:install               # Playwright's Chromium, into Playwright's cache (~/Library/Caches/ms-playwright)
npm run e2e:doctor                # check everything below before the first run
```

Then:

```bash
npm run e2e                       # doctor → start stack → run every suite → tear down; exits with Playwright's code
npm run e2e -- hush-s4            # one suite (any `playwright test` args after --)
E2E_HEADED=1 npm run e2e          # watch the browsers
```

To iterate on a suite without restarting the stack each time:

```bash
npm run e2e:stack                 # shell 1: start, print URLs, run until Ctrl-C
npm run e2e:test -- hush-s4       # shell 2: run suites against it, as often as you like
```

A reused stack keeps its D1 (accounts and lists pile up). That's harmless,
because every account is a fresh email. Restart `e2e:stack` for a clean one.

Only one stack runs at a time. A second `npm run e2e` or `e2e:stack` while
one is up refuses with "an e2e stack is already running (pid N)". Use
`npm run e2e:test` against it, or stop it first.

**Browser.** The suites use Playwright's own Chromium, the build pinned to
the installed `@playwright/test` (headless runs use its headless shell).
`npm run e2e:install` fetches both. After a Playwright upgrade, run it
again. To use installed Google Chrome instead, set
`E2E_BROWSER_CHANNEL=chrome` (any Playwright channel works). If the
browser is missing, `npm run e2e` and `npm run e2e:test` stop before
anything starts and name the install command.

## Doctor

`npm run e2e:doctor` checks the prerequisites and prints one line per
check, with a fix for each failure:

```
[e2e] doctor
   ok   node_modules           root, packages/server-cf, apps/djibb-com, apps/hush
   ok   wrangler               wrangler 4.99.0
  FAIL  browser                Playwright's Chromium (headless shell) is not installed for this Playwright version
                               fix: npm run e2e:install   (or E2E_BROWSER_CHANNEL=chrome to use installed Google Chrome)
   ok   port 8790 (worker)     free
   ok   port 9330 (inspector)  free
  FAIL  port 5190 (djibbCom)   in use by pid 36475 (node)
                               fix: stop that process, or set E2E_DJIBB_COM_PORT=<free port>
   ok   port 5191 (hush)       free
   ok   D1 migrations          19 applied to a scratch D1
```

| Check | Passes when |
|---|---|
| `node_modules` | every dependency of the root, `packages/server-cf`, `apps/djibb-com` and `apps/hush` resolves, and `playwright`, `wrangler` and `vite` are in `node_modules/.bin` |
| `wrangler` | `wrangler --version` runs |
| `browser` | the browser the suites will use (same channel and headless setting) launches and closes |
| `port …` | each stack port is free, or held by the harness: a live stack (use `npm run e2e:test`) or a crashed run's leftovers (the next start reaps them). `lsof` finds every listener, and all of them must be the harness's; if `lsof` can't see a listener, the check fails |
| `D1 migrations` | every migration applies to a scratch local D1 in a temp dir (about 3 s; `.e2e/state` is untouched) |

`npm run e2e` runs the same checks first and won't start the stack if any
fails. It skips the trial migration, because the stack's first step
applies the migrations anyway. `npm run e2e:test` checks only the browser.
`node scripts/e2e/doctor.mjs --only ports,browser` runs a subset.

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
- **Environment.** Children don't inherit your whole shell. They get an
  allowlist (`PATH`, `HOME`, `TMPDIR`, `USER`, `LOGNAME`, `SHELL`, `LANG`,
  `LC_*`, `TERM`, `NODE_*`, `npm_*`), and `VITE_*`, `PUBLIC_*`, `DJIBB_*`,
  `HUSH_*`, `CLOUDFLARE_*`, `WRANGLER_*` and `CF_*` are always dropped.
  Otherwise an exported `VITE_DJIBB_ORIGIN` would beat the generated
  `.env`. The harness's own `DJIBB_ENV_DIR` is added back. If a tool
  needs another variable, add it to `ENV_ALLOW` in `stack.mjs`.
  Two quieting switches are set on every child on purpose:
  - `NODE_OPTIONS` gets `--disable-warning=DEP0205` appended (to whatever
    you had), which silences only that one deprecation warning. The
    Playwright process gets it too.
  - `WRANGLER_HIDE_BANNER=true` drops wrangler's "⛅️ wrangler x.y (update
    available …)" banner and the update check behind it.
- **Preflight.** Before any suite runs, the stack asks the worker's
  magic-link dev seam for a link. If `ENV=dev` or `API_ORIGIN` didn't take,
  it fails there with a named cause.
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
  even during startup.
  - `.e2e/pids.json` records the harness pid and each group, with start
    times (`ps -o lstart`).
  - If a run is killed hard (`kill -9`), the next start reaps its
    leftovers. It does so only when the recorded harness is dead.
  - A group is reaped only if its leader, when still alive, has the
    recorded start time (so a reused pid is never touched) and one of its
    processes carries an e2e marker (`.e2e/` or an e2e port). A bare
    `node`, `vite` or `wrangler` is never enough.
  - An orphaned `workerd` that still holds a port is reaped too.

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

**The magic-link cap.** djibb allows 20 magic-link requests per client IP
per hour (and 3 per email per 15 minutes, with a 60 s cooldown). Locally,
every request comes from `::1`. `wrangler dev` takes `CF-Connecting-IP`
from the request, so each `newAccount` sends its own made-up `10.x.y.z` on
its magic-link requests. The per-IP cap then never trips, within a run or
across reruns on one stack (32 sign-ins on one stack were checked).
server-cf is unchanged, and in production Cloudflare's edge sets that
header itself.

Hush's token exchange (`POST /auth/connect/token`, 20 per IP per minute)
goes out with the same made-up IP, so a full run can sign in as often as it
needs to.

The per-email limits still apply. Sign each account in at most once a
minute, and make a new `newAccount` rather than signing one out and in
again. If you call `/auth/magic/request` yourself, send a
`CF-Connecting-IP` too. Without one, a run that makes more than about 20
of those calls in an hour starts getting 429 (`reason: 'ip_hour'`), and
the helper's error names it.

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
- **Check djibb's own state, not just the UI** (`lib/accounts.mjs`):
  - `djibbPull(token, id)` returns `{ root, items }` and throws on any HTTP
    refusal. A reader below djibb's read floor gets an empty patch, not a
    403 (ADR 0021), so `root` is `undefined` for them.
  - `djibbMembers(token, id)` returns `{ accountId: role }` and throws if
    the reader got no root.
  - `djibbRole(token, id, accountId)` returns the role, or `null` only when
    djibb answered and the account isn't a member.
  - To assert that someone has *no* role, read through someone who can
    read (the Organizer), not through the outsider.
- **Hush's hidden state.** `rosterBindings(exchangeId, slotIds)` in
  `lib/hushRoster.mjs` reads the Exchange's roster from djibb as `a/hush`,
  using the run's throwaway token and keyring. It returns
  `{ slotId: accountId | null }`.
- **The service's answers.** Assert the response a UI action triggers, not
  only the text it shows: use `page.waitForResponse(r => r.url() === …)`
  around the click.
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
  run.mjs                doctor + stack + playwright + teardown (npm run e2e)
  doctor.mjs             prerequisite checks (npm run e2e:doctor); the suites' browser options
  playwright.config.mjs  reads .e2e/stack.json; artifacts → .e2e/artifacts
  lib/accounts.mjs       newAccount, signInHush, signInDjibbCom, djibbPull/Members/Role
  lib/hushRoster.mjs     rosterBindings: Hush's roster, read from djibb as a/hush
  lib/stack.mjs          the running stack's URLs
  lib/globalSetup.mjs    refuses to run with no live stack
  suites/*.spec.mjs      the suites
.e2e/                    gitignored: state/, config/, logs/, artifacts/, stack.json
```

The harness lives at the repo root, not inside an app, because it drives
three packages together. The older `e2e/*.sh` scripts (agent-browser,
servers started by hand) are separate, and still work against the owner's
own dev servers. djibb.com no longer has its own Playwright setup: its
`test` script ran the leftover SvelteKit template test (a "Welcome to
SvelteKit" heading the app doesn't have), and nothing called it.
