// Sharing a Wishlist djibb hasn't got yet (GH #197), end to end on the real
// stack. The service checks the list with djibb, so it used to refuse the
// person's own new list as one they can't edit. The pure twin is
// apps/hush/src/lib/wishlist/saveWishlist.test.js.
import { test, expect } from '@playwright/test';
import { newId } from '@djibb/protocol/id';
import { newAccount, djibbPull, djibbRole, closeAccounts } from '../lib/accounts.mjs';
import { stack } from '../lib/stack.mjs';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
test.afterAll(async () => {
    await closeAccounts(accounts);
});

/** Someone with a place in an Exchange they organize, and no Wishlist yet. */
async function newPersonInExchange(browser, label) {
    const a = await newAccount(browser, label);
    accounts.push(a);
    const { page } = a;
    await a.signInHush({ returnTo: '/exchanges' });
    await page.getByRole('button', { name: 'Start an exchange' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start an exchange' });
    await sheet.getByRole('textbox', { name: /^Name/ }).fill('New List Day');
    await sheet.getByLabel('Date', { exact: true }).fill('2027-03-14');
    await sheet.getByLabel('Your name', { exact: true }).fill('Ryan');
    await sheet.getByRole('button', { name: 'Start it' }).click();
    await page.waitForURL(/\/exchanges\/[^/]+$/);
    const exchangeUrl = page.url();
    await page.getByRole('button', { name: 'Add people' }).click();
    const add = page.getByRole('dialog', { name: 'Add people' });
    await add.getByLabel('Their name, as everyone here calls them').fill('Ryan');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(add.getByText('Added Ryan. Add another?')).toBeVisible();
    await add.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'More for Ryan' }).click();
    await page.getByRole('menuitem', { name: 'This is me' }).click();
    await expect(page.getByText('You’re Ryan in this exchange.')).toBeVisible();
    return { a, exchangeUrl };
}

const shared = page => page.getByText('Your list is shared. Everyone here can see it.');

test('a list still queued on this device is sent, then shared, items and all', async ({ browser }) => {
    const { a, exchangeUrl } = await newPersonInExchange(browser, 'queued');
    const { page } = a;
    // Nothing they write gets through, as on a dead connection.
    const pushes = /\/push(\?|$)/;
    let held = 0;
    await page.route(pushes, route => {
        held++;
        return route.abort();
    });
    await page.goto(`${stack().urls.hush}/my-list`);
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill('A kite');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(sheet).toBeHidden(); // queued: closes once it's saved here
    const listId = await page.evaluate(k => localStorage.getItem(k), `hush:wishlist:${a.hush.accountId}`);
    await page.waitForTimeout(3000); // Replicache saves to disk on its own schedule
    expect(held).toBeGreaterThan(0);

    await page.goto(exchangeUrl);
    await page.getByRole('button', { name: 'Share my list' }).click();
    await expect(page.getByText('Your list hasn’t been saved yet.')).toBeVisible({ timeout: 25_000 });

    await page.unroute(pushes);
    await page.getByRole('dialog', { name: 'Your list' }).getByRole('button', { name: 'Share my list' }).click();
    await expect(shared(page)).toBeVisible({ timeout: 25_000 });
    expect(await djibbRole(a.hush.token, listId, 'a/hush')).toBe('admin');
    expect((await djibbPull(a.hush.token, listId)).items.map(i => i.name)).toEqual(['A kite']);
});

test('a list whose creation was lost to a reload is made, then shared', async ({ browser }) => {
    const { a } = await newPersonInExchange(browser, 'lostshare');
    const listId = newId('list');
    await a.page.evaluate(
        ([acct, id]) => {
            localStorage.setItem(`hush:wishlist:${acct}`, id);
            localStorage.setItem(`djibb.unflushed.${id}`, JSON.stringify([acct]));
        },
        [a.hush.accountId, listId],
    );
    await a.page.getByRole('button', { name: 'Share my list' }).click();
    await expect(shared(a.page)).toBeVisible({ timeout: 25_000 });
    const { root } = await djibbPull(a.hush.token, listId);
    expect(root.description).toMatch(/^Hush: wishlist$/m);
    expect(root.workspace_id ?? null).toBe(null);
});
