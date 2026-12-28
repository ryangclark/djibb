// Test accounts for the e2e suites: each one a fresh email, its own
// BrowserContext (cookies, storage and Replicache state never shared), and
// sign-in through djibb's dev-only magic-link seam (`_dev: true` on
// /auth/magic/request, honored only when the worker's ENV is "dev").
//
//   const ryan = await newAccount(browser, 'ryan');
//   await ryan.signInHush();          // Hush → djibb link → Connect → Hush
//   await ryan.signInDjibbCom();      // djibb.com session cookie
//   await djibbRole(ryan.hush.token, listId, ryan.hush.accountId);  // via djibb pull
import { createTransport, bearerToken } from '@djibb/client/transport';
import { newOneShotClient, pullEntity, pushMutation } from '@djibb/client/oneshot';
import { newId } from '@djibb/protocol/id';
import { stack } from './stack.mjs';

let seq = 0;
const rand255 = () => Math.floor(Math.random() * 255);
const runStamp = `${Date.now().toString(36)}${process.pid}`;

/**
 * @typedef {object} TestAccount
 * @property {string} label
 * @property {string} email
 * @property {import('@playwright/test').BrowserContext} context
 * @property {import('@playwright/test').Page} page
 * @property {{ token: string, accountId: string } | null} hush  Set by signInHush().
 * @property {(opts?: { returnTo?: string }) => Promise<{ token: string, accountId: string }>} signInHush
 * @property {(opts?: { next?: string }) => Promise<void>} signInDjibbCom
 */

/**
 * A new account in its own browser context. Nothing exists server-side until
 * it signs in (djibb creates the Account on first magic-link consume).
 *
 * @param {import('@playwright/test').Browser} browser
 * @param {string} label  Shows up in the email's local part, which djibb uses as the display name.
 * @returns {Promise<TestAccount>}
 */
export async function newAccount(browser, label) {
    const { urls } = stack();
    const email = `${label}-${runStamp}-${++seq}@example.com`.toLowerCase();
    // djibb caps magic-link requests at 20 per client IP per hour, and every
    // local request comes from ::1. `wrangler dev` takes CF-Connecting-IP
    // from the request, so each test account sends its own made-up IP on its
    // magic-link requests, and on Hush's token exchange (20 per IP per
    // minute): the per-IP caps never trip across reruns, the per-email caps
    // still apply, and server-cf is unchanged. (In production
    // Cloudflare's edge sets this header; nothing here reaches production.)
    const clientIp = `10.${rand255()}.${rand255()}.${(seq % 254) + 1}`;
    const context = await browser.newContext();
    // On the context, so a suite's own page.route on this URL goes first.
    await context.route(`${urls.worker}/auth/connect/token`, route =>
        route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': clientIp } })
    );
    // Hush's link sheet reads the clipboard only on "Copy"; grant it so a
    // suite can use either the shown URL or the copied text.
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: urls.hush });
    // No tracing.start here: Playwright's `trace: 'retain-on-failure'` already
    // records every context made from the `browser` fixture.
    const page = await context.newPage();

    /** @type {TestAccount} */
    const account = {
        label,
        email,
        context,
        page,
        hush: null,

        async signInHush({ returnTo = '/' } = {}) {
            const landing = await captureLandingUrl(page, urls.worker, label, clientIp);
            // Already on Hush's sign-in page (e.g. from a join link's "Sign in
            // to join")? Carry on from there, keeping its returnTo.
            const here = new URL(page.url());
            if (here.origin !== urls.hush || here.pathname !== '/sign-in') {
                await page.goto(`${urls.hush}/sign-in?${new URLSearchParams({ returnTo })}`);
            }
            await page.getByLabel('Your email').fill(email);
            await page.getByRole('button', { name: 'Email me a link' }).click();
            const landingUrl = await landing.url;
            landing.dispose();
            await page.getByText('Check your email').waitFor();
            // Same tab, same browser: the PKCE verifier is in this context's localStorage.
            await page.goto(landingUrl);
            await page.getByRole('button', { name: 'Sign me in' }).click();
            await page.waitForURL(u => u.pathname === '/auth/connect/consent');
            await page.getByRole('button', { name: 'Connect' }).click();
            // Back on Hush, past /accounts/verified (which trades the code for a token).
            await page.waitForURL(
                u => u.origin === urls.hush && !u.pathname.startsWith('/accounts/verified') && !u.pathname.startsWith('/sign-in'),
                { timeout: 30_000 }
            );
            const cookie = (await context.cookies(urls.hush)).find(c => c.name === 'hush_token');
            if (!cookie) throw new Error(`${label}: no hush_token cookie after the connect ceremony`);
            const stored = JSON.parse(decodeURIComponent(cookie.value));
            account.hush = { token: stored.token, accountId: stored.accountId };
            return account.hush;
        },

        async signInDjibbCom({ next = '/' } = {}) {
            const res = await context.request.post(`${urls.worker}/auth/magic/request`, {
                headers: { Origin: urls.djibbCom, 'CF-Connecting-IP': clientIp },
                data: { email, next, _dev: true },
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok() || !body.landing_url) {
                throw new Error(`${label}: magic-link dev seam gave ${res.status()} ${JSON.stringify(body)}`);
            }
            await page.goto(body.landing_url);
            await page.getByRole('button', { name: 'Sign me in' }).click();
            await page.waitForURL(u => u.origin === urls.djibbCom);
        },
    };
    return account;
}

/** How long the sign-in form gets to send its magic-link request. */
const LANDING_TIMEOUT_MS = 15_000;

/**
 * Hush's sign-in form posts /auth/magic/request without `_dev`, so the link
 * would only go to an inbox. Add `_dev: true` on the way out and keep the
 * landing URL the dev seam returns; the page sees the same 200 either way.
 *
 * The route is installed (awaited) before the caller submits the form, and
 * `url` rejects with a named cause instead of hanging if no request comes
 * or the seam doesn't answer.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} workerOrigin
 * @param {string} label
 * @param {string} clientIp Sent as CF-Connecting-IP (see newAccount).
 * @returns {Promise<{ url: Promise<string>, dispose: () => void }>}
 */
async function captureLandingUrl(page, workerOrigin, label, clientIp) {
    const pattern = `${workerOrigin}/auth/magic/request`;
    let settle;
    const captured = new Promise((resolve, reject) => (settle = { resolve, reject }));
    await page.route(pattern, async route => {
        if (route.request().method() !== 'POST') return route.continue();
        try {
            const body = { ...route.request().postDataJSON(), _dev: true };
            const response = await route.fetch({
                postData: JSON.stringify(body),
                headers: { ...route.request().headers(), 'cf-connecting-ip': clientIp },
            });
            const json = await response.json().catch(() => null);
            await route.fulfill({ response });
            if (json?.landing_url) settle.resolve(json.landing_url);
            else
                settle.reject(
                    new Error(
                        `${label}: the magic-link dev seam answered HTTP ${response.status()} with no landing_url ` +
                            `(${JSON.stringify(json)}). 429 = magic-link rate limit; otherwise check ENV=dev in .e2e/config/server-cf.env.`
                    )
                );
        } catch (err) {
            settle.reject(new Error(`${label}: rewriting the magic-link request failed: ${err.message}`));
            await route.abort().catch(() => {});
        }
    });
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(
            () =>
                reject(
                    new Error(
                        `${label}: no magic-link request from Hush's sign-in form within ${LANDING_TIMEOUT_MS / 1000}s ` +
                            '(did "Email me a link" submit? is VITE_DJIBB_ORIGIN the e2e worker?)'
                    )
                ),
            LANDING_TIMEOUT_MS
        );
    });
    const url = Promise.race([captured, timeout]).finally(() => clearTimeout(timer));
    return { url, dispose: () => void page.unroute(pattern).catch(() => {}) };
}

/**
 * Pull an entity from djibb with an account's own Bearer token: djibb's
 * view, not any app's UI. Throws on any HTTP refusal (403/404 included).
 * A reader below djibb's read floor gets 200 with no content (ADR 0021):
 * `root` is undefined, so "no role" must be read through someone who *can*
 * read (djibbMembers throws on a missing root rather than answer null).
 *
 * @param {string} token
 * @param {string} entityId e.g. `l/…`
 * @returns {Promise<{ root: Record<string, any> | undefined, items: Record<string, any>[] }>}
 */
export async function djibbPull(token, entityId) {
    const { urls } = stack();
    const transport = createTransport({
        baseUrl: urls.worker,
        credential: bearerToken(token, { origin: urls.hush }),
    });
    const puts = await pullEntity(transport, { entityId, profileID: 'e2e' });
    return {
        root: puts.find(p => p.key === entityId)?.value,
        items: puts.map(p => p.value).filter(v => v.type === 'item' && !v.time_deleted),
    };
}

/** `{ accountId: role }` on an entity, as djibb tells the reader `token`. */
export async function djibbMembers(token, entityId) {
    const { root } = await djibbPull(token, entityId);
    if (!root) throw new Error(`djibb pull of ${entityId} returned no root entity`);
    const accounts = root.authorization_rules?.authorized_accounts ?? {};
    return Object.fromEntries(Object.entries(accounts).map(([id, v]) => [id, v?.role ?? null]));
}

/**
 * `accountId`'s role on an entity, read with `token` (often the account's
 * own). `null` only when djibb answers and the account isn't a member; a
 * refused read throws.
 *
 * @param {string} token
 * @param {string} entityId
 * @param {string} accountId
 * @returns {Promise<string | null>}
 */
export async function djibbRole(token, entityId, accountId) {
    return (await djibbMembers(token, entityId))[accountId] ?? null;
}

/**
 * A human's own role write on an entity they own or administer, as their
 * client sends it: `changeMemberRole` guarded by the target's current role.
 * Throws `PushRefusedError` on a refusal.
 *
 * @param {{ token: string, accountId: string }} actor  e.g. `account.hush`
 * @param {string} entityId
 * @param {string} targetAccountId
 * @param {string} role
 */
export async function djibbSetRole(actor, entityId, targetAccountId, role) {
    const { urls } = stack();
    const transport = createTransport({
        baseUrl: urls.worker,
        credential: bearerToken(actor.token, { origin: urls.hush }),
    });
    const expectedRole = await djibbRole(actor.token, entityId, targetAccountId);
    await pushMutation(transport, {
        client: newOneShotClient(),
        kind: 'list',
        entityId,
        name: 'changeMemberRole',
        args: { listId: entityId, targetAccountId, role, expectedRole },
        accountId: actor.accountId,
        profileID: 'e2e',
    });
}

/**
 * One raw mutation as `actor`'s own client would push it, outside any app's
 * UI: for checking that djibb itself refuses something (a narrowed role's
 * rename, say). Throws `PushRefusedError` when djibb reports a refusal.
 *
 * @param {{ token: string, accountId: string }} actor  e.g. `account.hush`
 * @param {string} entityId
 * @param {string} name  The mutator.
 * @param {Record<string, unknown>} args
 */
export async function djibbPush(actor, entityId, name, args) {
    const { urls } = stack();
    const transport = createTransport({
        baseUrl: urls.worker,
        credential: bearerToken(actor.token, { origin: urls.hush }),
    });
    await pushMutation(transport, {
        client: newOneShotClient(),
        kind: 'list',
        entityId,
        name,
        args,
        accountId: actor.accountId,
        profileID: 'e2e',
    });
}

/**
 * The id of an account's first Workspace (djibb mints a personal one at
 * sign-up; djibb.com files new Lists there by default).
 *
 * @param {{ token: string, accountId: string }} actor
 * @returns {Promise<string>}
 */
export async function djibbWorkspaceId(actor) {
    const { urls } = stack();
    const suffix = actor.accountId.slice(actor.accountId.indexOf('/') + 1);
    const res = await fetch(`${urls.worker}/a/${encodeURIComponent(suffix)}/workspaces`, {
        headers: { Authorization: `Bearer ${actor.token}`, Origin: urls.hush },
    });
    if (!res.ok) throw new Error(`GET workspaces: ${res.status}`);
    const rows = await res.json();
    const id = rows?.[0]?.workspace?.id;
    if (typeof id !== 'string') throw new Error('the account has no workspace');
    return id;
}

/**
 * Make a List as `actor`'s own client would, optionally filed under a
 * Workspace (as djibb.com does). Returns its id.
 *
 * @param {{ token: string, accountId: string }} actor
 * @param {{ name: string, description?: string, workspaceId?: string | null }} list
 * @returns {Promise<string>}
 */
export async function djibbCreateList(actor, { name, description = '', workspaceId = null }) {
    const id = newId('list');
    await djibbPush(actor, id, 'initList', { listId: id, workspaceId, name, description });
    return id;
}

/**
 * The ids in an account's own catalog (`GET /entities`), which lags the
 * entity itself: poll it before relying on it.
 *
 * @param {{ token: string }} actor
 * @returns {Promise<string[]>}
 */
export async function djibbCatalog(actor) {
    const { urls } = stack();
    const res = await fetch(`${urls.worker}/entities`, {
        headers: { Authorization: `Bearer ${actor.token}`, Origin: urls.hush },
    });
    if (!res.ok) throw new Error(`GET /entities: ${res.status}`);
    const body = await res.json();
    return (body?.entities ?? []).map(e => e.id);
}

/**
 * Close every account's context. Failure artifacts need nothing extra:
 * with `trace: 'retain-on-failure'` and `screenshot: 'only-on-failure'`,
 * Playwright traces and screenshots every context made from `browser`.
 *
 * @param {TestAccount[]} accounts
 */
export async function closeAccounts(accounts) {
    for (const a of accounts) await a.context.close().catch(() => {});
}
