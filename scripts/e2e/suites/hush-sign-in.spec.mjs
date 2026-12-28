// Signing in to Hush when djibb says to wait, end to end on the real stack.
//
// djibb limits token exchanges per network, so a family joining together on
// one Wi-Fi can hit it. The refusal leaves the code unspent, so Hush waits
// and finishes the sign-in itself. The first 429s are made up here (with a
// short wait); the exchange that follows is djibb's own.
import { test, expect } from '@playwright/test';
import { newAccount, closeAccounts } from '../lib/accounts.mjs';
import { stack } from '../lib/stack.mjs';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
test.afterAll(async () => {
    await closeAccounts(accounts);
});

/** Refuse this account's next token exchange with a 429. */
async function refuseOnce(a, retryAfterSeconds) {
    const { urls } = stack();
    await a.page.route(
        `${urls.worker}/auth/connect/token`,
        route =>
            route.fulfill({
                status: 429,
                headers: {
                    'access-control-allow-origin': urls.hush,
                    'access-control-allow-credentials': 'true',
                },
                json: { error: 'rate_limited', retry_after_seconds: retryAfterSeconds },
            }),
        { times: 1 },
    );
}

const busy = a => a.page.getByText('A lot of people are signing in from your network');
const pending = a => a.page.evaluate(() => localStorage.getItem('hush.connect.pending'));

test('a rate-limited sign-in waits, then finishes by itself', async ({ browser }) => {
    const a = await newAccount(browser, 'waits');
    accounts.push(a);
    await refuseOnce(a, 3);
    const signedIn = a.signInHush({ returnTo: '/inbox' });
    await Promise.all([expect(busy(a)).toBeVisible({ timeout: 30_000 }), signedIn]);
    await expect(a.page).toHaveURL(`${stack().urls.hush}/inbox`);
    expect(await pending(a)).toBe(null);
});

test('reloading while it waits still signs in', async ({ browser }) => {
    const a = await newAccount(browser, 'reloads');
    accounts.push(a);
    await refuseOnce(a, 60); // longer than the test waits: only the reload can finish it
    const signedIn = a.signInHush({ returnTo: '/inbox' });
    await Promise.all([
        expect(busy(a))
            .toBeVisible({ timeout: 30_000 })
            .then(() => a.page.reload()),
        signedIn,
    ]);
    await expect(a.page).toHaveURL(`${stack().urls.hush}/inbox`);
    expect(await pending(a)).toBe(null);
});
