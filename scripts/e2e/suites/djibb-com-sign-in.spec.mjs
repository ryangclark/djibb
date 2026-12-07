// Smoke check for the djibb.com sign-in helper: two accounts, two browser
// contexts, each signed in through the magic-link dev seam, each seeing only
// itself on /accounts.
import { test, expect } from '@playwright/test';
import { newAccount, closeAccounts } from '../lib/accounts.mjs';
import { stack } from '../lib/stack.mjs';

test('two accounts sign in to djibb.com in separate browsers', async ({ browser }) => {
    const a = await newAccount(browser, 'alice');
    const b = await newAccount(browser, 'bob');
    try {
        await a.signInDjibbCom({ next: '/accounts' });
        await b.signInDjibbCom({ next: '/accounts' });
        const local = acct => acct.email.split('@')[0];
        for (const [me, other] of [[a, b], [b, a]]) {
            await me.page.goto(`${stack().urls.djibbCom}/accounts`);
            await expect(me.page.getByText('Signed-in accounts')).toBeVisible();
            await expect(me.page.getByText(local(me)).first()).toBeVisible();
            await expect(me.page.getByText(local(other))).toHaveCount(0);
        }
    } finally {
        await closeAccounts([a, b]);
    }
});
