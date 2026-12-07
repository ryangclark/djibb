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
import { pullEntity } from '@djibb/client/oneshot';
import { stack } from './stack.mjs';

let seq = 0;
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
    const context = await browser.newContext();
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
            const landing = captureLandingUrl(page, urls.worker);
            // Already on Hush's sign-in page (e.g. from a join link's "Sign in
            // to join")? Carry on from there, keeping its returnTo.
            const here = new URL(page.url());
            if (here.origin !== urls.hush || here.pathname !== '/sign-in') {
                await page.goto(`${urls.hush}/sign-in?${new URLSearchParams({ returnTo })}`);
            }
            await page.getByLabel('Your email').fill(email);
            await page.getByRole('button', { name: 'Email me a link' }).click();
            await page.getByText('Check your email').waitFor();
            // Same tab, same browser: the PKCE verifier is in this context's localStorage.
            await page.goto(await landing);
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
                headers: { Origin: urls.djibbCom },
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

/**
 * Hush's sign-in form posts /auth/magic/request without `_dev`, so the link
 * would only go to an inbox. Add `_dev: true` on the way out and keep the
 * landing URL the dev seam returns; the page sees the same 200 either way.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} workerOrigin
 * @returns {Promise<string>}
 */
function captureLandingUrl(page, workerOrigin) {
    return new Promise((resolve, reject) => {
        const pattern = `${workerOrigin}/auth/magic/request`;
        page.route(pattern, async route => {
            if (route.request().method() !== 'POST') return route.continue();
            const body = { ...route.request().postDataJSON(), _dev: true };
            const response = await route.fetch({ postData: JSON.stringify(body) });
            const json = await response.json().catch(() => null);
            await route.fulfill({ response });
            await page.unroute(pattern);
            if (json?.landing_url) resolve(json.landing_url);
            else reject(new Error(`magic-link dev seam returned no landing_url (HTTP ${response.status()}): is ENV=dev?`));
        });
    });
}

/**
 * The account's role on an entity, read through djibb's own pull with that
 * account's Bearer token (not through any app's UI). `null`: no role, or
 * djibb refused the read.
 *
 * @param {string} token
 * @param {string} entityId e.g. `l/…`
 * @param {string} accountId e.g. `a/…`
 * @returns {Promise<string | null>}
 */
export async function djibbRole(token, entityId, accountId) {
    const { urls } = stack();
    const transport = createTransport({
        baseUrl: urls.worker,
        credential: bearerToken(token, { origin: urls.hush }),
    });
    let puts;
    try {
        puts = await pullEntity(transport, { entityId, profileID: 'e2e' });
    } catch (err) {
        if (err?.status === 403 || err?.status === 404) return null;
        throw err;
    }
    const root = puts.find(p => p.key === entityId)?.value;
    return root?.authorization_rules?.authorized_accounts?.[accountId]?.role ?? null;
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
