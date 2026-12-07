// Hush S7 done-check (issue #135), end to end on the real stack: real djibb,
// the real Hush service, three real accounts in separate browsers.
// The in-memory twin is apps/hush/src/lib/server/exchanges.test.js
// ("Integrity, named claims and mine (S7)").
//
//   A = Ryan (the Organizer), whose list it is; B = Aunt May and
//   C = Cousin Joe, both givers. The Exchange is open, so claims are named
//   (`Signing: now`).
//
//   1. Ryan starts the Exchange, May and Joe join, Ryan shares a list with
//      a scarf and a mug.
//   2. May claims the scarf. The service signs it (`Signed: <May>`), and
//      Joe sees "Claimed by Aunt May".
//   3. Joe zeroes May's claim with a raw push; the next reconcile restores
//      it to May's count.
//   4. Joe writes a row with a forged `Signed: <May>` by raw push; the next
//      reconcile removes it, and nobody is shown a name for it.
//   5. "Mine" for May lists only May's rows; Joe's only Joe's; Ryan is told
//      nothing.
//   6. Three reconciles at once, after another tamper, reach one end state.
//   7. With the Hush service unreachable (its API routes blocked in both
//      givers' browsers; the stack keeps running), Joe still claims the mug:
//      it lands in djibb, unsigned, and May sees it as Taken with no name.
//      Once the service is back, a reconcile signs it, and May sees Joe's
//      name.
import { test, expect } from '@playwright/test';
import { newAccount, djibbPull, djibbPush, closeAccounts } from '../lib/accounts.mjs';
import { hushClaims } from '../lib/hushRoster.mjs';
import { stack } from '../lib/stack.mjs';

test.describe.configure({ mode: 'serial' });

const EXCHANGE = 'S7 Birthday';
const TITLE = 'S7 Birthday · 2027';
const SLOTS = ['Ryan', 'Aunt May', 'Cousin Joe'];
const SCARF = 'Ryan’s scarf';
const MUG = 'Ryan’s mug';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
let org, b, c;
let exchangeId = '';
let wishlistId = '';
let claimsId = '';
let mayRow = '';
let forgedRow = '';
let sectionId = '';

test.beforeAll(async ({ browser }) => {
    org = await newAccount(browser, 'organizer');
    b = await newAccount(browser, 'may');
    c = await newAccount(browser, 'joe');
    accounts.push(org, b, c);
});

test.afterAll(async () => {
    await closeAccounts(accounts);
});

const exchangePath = () => `/exchanges/${exchangeId.slice(2)}`;
const hushApi = () => `${stack().urls.hush}/api/**`;

async function linkFor(slot) {
    const page = org.page;
    await page.getByRole('button', { name: `More for ${slot}` }).click();
    await page.getByRole('menuitem', { name: `Send ${slot} their link` }).click();
    const sheet = page.getByRole('dialog', { name: `Link for ${slot}` });
    const url = sheet.getByText(/\/join#/);
    await expect(url).toBeVisible();
    const text = (await url.textContent()).trim();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    return text;
}

async function joinThrough(account, link, slot) {
    const page = account.page;
    await page.goto(link);
    await expect(page.getByText(`You’re joining as ${slot}.`)).toBeVisible();
    await page.getByRole('button', { name: 'Sign in to join' }).click();
    await page.waitForURL(u => u.pathname === '/sign-in');
    await account.signInHush();
    await page.getByRole('button', { name: `Yes, I’m ${slot}` }).click();
    await page.waitForURL(u => u.pathname === exchangePath());
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
}

/** Reconcile as `account`, through the service's own route. */
async function reconcileAs(account) {
    const res = await account.page.request.post(`${stack().urls.hush}/api/exchange/reconcile`, {
        headers: { Authorization: `Bearer ${account.hush.token}` },
        data: { exchangeId },
    });
    expect(res.status()).toBe(200);
    return res.json();
}

async function openRyansList(account) {
    const page = account.page;
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('link', { name: 'See Ryan’s list' }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    await expect(page.getByRole('heading', { name: 'Ryan' })).toBeVisible();
}

/** A row of Claims(W), as the service reads it. */
async function claimRow(id) {
    return (await hushClaims(wishlistId)).items.find(i => i.id === id);
}

/** Every `Signed:` line in a row's text. */
const signedLines = text => text.match(/^\s*signed\s*:.*$/gim) ?? [];

/** A fresh djibb item id. */
const newItemId = tag => `i/${(tag + 'X'.repeat(21)).slice(0, 21)}`;

async function addItem(page, name) {
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill(name);
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText(name)).toBeVisible();
}

test('Ryan starts the Exchange, May and Joe join, and Ryan shares a scarf and a mug', async () => {
    const page = org.page;
    await org.signInHush({ returnTo: '/exchanges' });
    await page.goto(`${stack().urls.hush}/exchanges`);
    await page.getByRole('button', { name: 'Start an exchange' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start an exchange' });
    await sheet.getByRole('textbox', { name: /^Name/ }).fill(EXCHANGE);
    await sheet.getByLabel('Date', { exact: true }).fill('2027-03-14');
    await sheet.getByLabel('Your name', { exact: true }).fill('Ryan');
    await sheet.getByRole('button', { name: 'Start it' }).click();
    await page.waitForURL(/\/exchanges\/[^/]+$/);
    exchangeId = `l/${new URL(page.url()).pathname.split('/').pop()}`;

    await page.getByRole('button', { name: 'Add people' }).click();
    const add = page.getByRole('dialog', { name: 'Add people' });
    for (const name of SLOTS) {
        await add.getByLabel('Their name, as everyone here calls them').fill(name);
        await add.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(add.getByText(`Added ${name}. Add another?`)).toBeVisible();
    }
    await add.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'More for Ryan' }).click();
    await page.getByRole('menuitem', { name: 'This is me' }).click();
    await expect(page.getByText('You’re Ryan in this exchange.')).toBeVisible();

    const mayLink = await linkFor('Aunt May');
    const joeLink = await linkFor('Cousin Joe');
    await joinThrough(b, mayLink, 'Aunt May');
    await joinThrough(c, joeLink, 'Cousin Joe');

    await page.goto(`${stack().urls.hush}/my-list`);
    await addItem(page, SCARF);
    await addItem(page, MUG);
    wishlistId = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), org.hush.accountId);
    expect(wishlistId).toMatch(/^l\//);
    await expect
        .poll(async () => (await djibbPull(org.hush.token, wishlistId)).items.map(i => i.name).sort(), {
            timeout: 30_000,
        })
        .toEqual([MUG, SCARF].sort());

    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('button', { name: 'Share my list' }).click();
    await expect(page.getByText('Your list is shared. Everyone here can see it.')).toBeVisible();
    claimsId = (await hushClaims(wishlistId)).id;
});

test('May claims the scarf; the service signs it, and Joe sees her name', async () => {
    const page = b.page;
    await openRyansList(b);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(SCARF)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: `Claim ${SCARF}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: `Claimed “${SCARF}”.` })).toBeVisible();

    // The service signs it once it reaches djibb (the sign call).
    await expect
        .poll(async () => (await hushClaims(wishlistId)).items.map(i => signedLines(i.description)), {
            timeout: 30_000,
        })
        .toEqual([[`Signed: ${b.hush.accountId}`]]);
    const [row] = (await hushClaims(wishlistId)).items;
    mayRow = row.id;
    sectionId = row.parent_element_ref;
    expect(row.value.value).toBe(1);

    await openRyansList(c);
    await c.page.getByRole('button', { name: 'Taken (1)' }).click();
    await expect(c.page.getByRole('list', { name: 'Taken' }).getByText('Claimed by Aunt May')).toBeVisible();
    await c.page.screenshot({ path: test.info().outputPath('joe-sees-may-named.png') });
});

test('Joe zeroes May’s claim with a raw push; the next reconcile restores it', async () => {
    await djibbPush(c.hush, claimsId, 'setItemQuantity', {
        itemId: mayRow,
        quantity: { target_value: 1, unit: '', value: 0 },
    });
    await expect.poll(async () => (await claimRow(mayRow))?.value.value, { timeout: 30_000 }).toBe(0);
    await reconcileAs(org);
    expect((await claimRow(mayRow)).value.value).toBe(1);
});

test('a forged `Signed: <May>` on Joe’s own row is removed by the next reconcile', async () => {
    forgedRow = newItemId('JoeForged');
    const at = new Date().toISOString();
    await djibbPush(c.hush, claimsId, 'createListItem', {
        item: {
            type: 'item',
            id: forgedRow,
            name: 'i/' + 'Z'.repeat(21),
            description: `Blame May\n\nExchange: ${exchangeId}\nSign: never\nSigned: ${b.hush.accountId}\nItem: ${SCARF}`,
            parent_element_ref: sectionId,
            references_entity_id: wishlistId,
            value: { target_value: 1, unit: '', value: 1 },
            time_created: at,
            time_updated: at,
            time_deleted: null,
            version: 0,
        },
    });
    await expect.poll(async () => Boolean(await claimRow(forgedRow)), { timeout: 30_000 }).toBe(true);
    expect(signedLines((await claimRow(forgedRow)).description)).toEqual([`Signed: ${b.hush.accountId}`]);

    const view = await reconcileAs(b);
    const forged = await claimRow(forgedRow);
    expect(signedLines(forged.description)).toEqual([]);
    expect(forged.description).toContain('Blame May');
    // Nobody is told a name for it; May's own claim keeps hers.
    expect(view.visible.signed[claimsId]).toEqual({ [mayRow]: expect.stringMatching(/^i\//) });
    expect(signedLines((await claimRow(mayRow)).description)).toEqual([`Signed: ${b.hush.accountId}`]);
});

test('“mine” for May lists only May’s rows, Joe’s only Joe’s, and Ryan is told nothing', async () => {
    const may = await reconcileAs(b);
    expect(may.visible.mine[claimsId]).toEqual([mayRow]);
    const joe = await reconcileAs(c);
    expect(joe.visible.mine[claimsId]).toEqual([forgedRow]);
    const ryan = await reconcileAs(org);
    expect(JSON.stringify(ryan)).not.toContain(claimsId);
    expect(JSON.stringify(ryan)).not.toContain(mayRow);
});

test('three reconciles at once, after another tamper, reach one end state', async () => {
    await djibbPush(c.hush, claimsId, 'setItemQuantity', {
        itemId: mayRow,
        quantity: { target_value: 1, unit: '', value: 7 },
    });
    await expect.poll(async () => (await claimRow(mayRow))?.value.value, { timeout: 30_000 }).toBe(7);
    const views = await Promise.all([reconcileAs(org), reconcileAs(b), reconcileAs(c)]);
    expect(views).toHaveLength(3);
    const { items } = await hushClaims(wishlistId);
    expect(items.map(i => i.id).sort()).toEqual([mayRow, forgedRow].sort());
    expect((await claimRow(mayRow)).value.value).toBe(1);
    expect(signedLines((await claimRow(mayRow)).description)).toEqual([`Signed: ${b.hush.accountId}`]);
    expect(signedLines((await claimRow(forgedRow)).description)).toEqual([]);
    // And a fourth finds nothing left to do: the same answer again.
    const again = await reconcileAs(b);
    expect(again.visible.mine).toEqual(views[1].visible.mine);
    expect(again.visible.signed).toEqual(views[1].visible.signed);
});

test('with the service unreachable, Joe’s claim still lands, unsigned, and May sees it with no name', async () => {
    // Both givers have Ryan's list open (with the service's answer) first.
    await openRyansList(b);
    await expect(b.page.getByRole('button', { name: 'Taken (1)' })).toBeVisible({ timeout: 30_000 });
    await openRyansList(c);
    await expect(c.page.getByRole('list', { name: 'Their list' }).getByText(MUG)).toBeVisible({ timeout: 30_000 });

    // The service goes away for both: every Hush API call fails at the network.
    for (const who of [b, c]) await who.page.route(hushApi(), route => route.abort('connectionrefused'));
    const signTried = c.page.waitForRequest(r => r.url() === `${stack().urls.hush}/api/claims/sign`);

    await c.page.getByRole('button', { name: `Claim ${MUG}` }).click();
    const sheet = c.page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(c.page.getByRole('status').filter({ hasText: `Claimed “${MUG}”.` })).toBeVisible();
    await signTried;

    // It's in djibb (Joe's own write), and nobody signed it.
    await expect
        .poll(async () => (await hushClaims(wishlistId)).items.length, { timeout: 30_000 })
        .toBe(3);
    const mugRow = (await hushClaims(wishlistId)).items.find(i => ![mayRow, forgedRow].includes(i.id));
    expect(mugRow.value.value).toBe(1);
    expect(signedLines(mugRow.description)).toEqual([]);

    // May, live on Ryan's list, sees the mug taken, and no name on it.
    await expect(b.page.getByRole('button', { name: 'Taken (2)' })).toBeVisible({ timeout: 30_000 });
    await b.page.getByRole('button', { name: 'Taken (2)' }).click();
    const taken = b.page.getByRole('list', { name: 'Taken' });
    await expect(taken.getByText(MUG)).toBeVisible();
    await expect(taken.getByText(/Claimed by/)).toHaveCount(0);
    await b.page.screenshot({ path: test.info().outputPath('may-sees-anonymous-while-down.png') });

    // The service is back: the next reconcile signs the named claim.
    for (const who of [b, c]) await who.page.unroute(hushApi());
    await reconcileAs(org);
    expect(signedLines((await claimRow(mugRow.id)).description)).toEqual([`Signed: ${c.hush.accountId}`]);
    await openRyansList(b);
    await b.page.getByRole('button', { name: 'Taken (2)' }).click();
    await expect(b.page.getByRole('list', { name: 'Taken' }).getByText('Claimed by Cousin Joe')).toBeVisible();
});
