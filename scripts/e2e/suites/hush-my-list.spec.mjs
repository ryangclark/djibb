// My List's first visit cut short (GH #203), end to end on the real stack.
//
// The first visit remembers the new Wishlist's id and stakes "unflushed
// work" for it before the `initList` itself is saved or sent. A reload in
// between used to leave an id that exists nowhere, and My List waited on it
// for good. That gap is a few milliseconds, so the first test sets up what it
// leaves behind instead of racing it. The pure twin is
// apps/hush/src/lib/wishlist/findWishlist.test.js (`unsent`).
import { test, expect } from '@playwright/test';
import { newId } from '@djibb/protocol/id';
import { newAccount, djibbPull, djibbCatalog, closeAccounts } from '../lib/accounts.mjs';
import { stack } from '../lib/stack.mjs';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
test.afterAll(async () => {
    await closeAccounts(accounts);
});

const remembered = a =>
    a.page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), a.hush.accountId);

async function newPerson(browser, label) {
    const a = await newAccount(browser, label);
    accounts.push(a);
    // Anywhere but My List, which would make the Wishlist.
    await a.signInHush({ returnTo: '/inbox' });
    return a;
}

/** It opens, takes an item, and is the one Wishlist djibb has for them. */
async function expectWorkingList(a, listId) {
    const { page } = a;
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill('A kite');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText('A kite')).toBeVisible();
    expect(await remembered(a)).toBe(listId);
    await expect
        .poll(async () => (await djibbPull(a.hush.token, listId).catch(() => null))?.items.map(i => i.name), {
            timeout: 30_000,
        })
        .toEqual(['A kite']);
    const { root } = await djibbPull(a.hush.token, listId);
    expect(root.description).toMatch(/^Hush: wishlist$/m);
    expect(root.workspace_id ?? null).toBe(null);
    await expect
        .poll(async () => (await djibbCatalog(a.hush)).filter(id => id.startsWith('l/')), { timeout: 30_000 })
        .toEqual([listId]);
}

/** What a first visit cut short leaves behind: an id and a claim, no List. */
async function loseTheCreate(a) {
    const listId = newId('list');
    await a.page.evaluate(
        ([acct, id, ledgerKey]) => {
            localStorage.setItem(`hush:wishlist:${acct}`, id);
            localStorage.setItem(ledgerKey, JSON.stringify([acct]));
        },
        [a.hush.accountId, listId, `djibb.unflushed.${listId}`],
    );
    return listId;
}

test('a first visit whose create was lost makes the list on the next one', async ({ browser }) => {
    const a = await newPerson(browser, 'lost');
    const listId = await loseTheCreate(a);
    await a.page.goto(`${stack().urls.hush}/my-list`);
    await expectWorkingList(a, listId);
});

test('reloading as soon as the id is remembered still ends with one working list', async ({ browser }) => {
    const a = await newPerson(browser, 'reload');
    await a.page.goto(`${stack().urls.hush}/my-list`, { waitUntil: 'commit' });
    await a.page.waitForFunction(k => localStorage.getItem(k), `hush:wishlist:${a.hush.accountId}`, { polling: 5 });
    const listId = await remembered(a);
    await a.page.goto(`${stack().urls.hush}/my-list`);
    await expectWorkingList(a, listId);
});

test('when djibb can’t be asked, it offers another try rather than an empty list', async ({ browser }) => {
    const a = await newPerson(browser, 'down');
    const { page } = a;
    await loseTheCreate(a);
    const djibb = `${stack().urls.worker}/**`;
    await page.route(djibb, route => route.abort());
    await page.goto(`${stack().urls.hush}/my-list`);
    await expect(page.getByText('Can’t open your list')).toBeVisible();
    await expect(page.getByText('Your list is empty')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add an item' })).toHaveCount(0);

    await page.unroute(djibb);
    await page.getByRole('button', { name: 'try again' }).click();
    await expect(page.getByRole('button', { name: 'Add an item' })).toBeVisible();
    await expectWorkingList(a, await remembered(a));
});

test('an item added while nothing gets through shows straight away', async ({ browser }) => {
    const a = await newPerson(browser, 'offline');
    const { page } = a;
    const pushes = /\/push(\?|$)/;
    await page.route(pushes, route => route.abort());
    await page.goto(`${stack().urls.hush}/my-list`);
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill('A drum');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText('A drum')).toBeVisible();
    await page.unroute(pushes);
});
