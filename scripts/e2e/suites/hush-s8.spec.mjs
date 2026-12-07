// Hush S8 done-check (issue #136), end to end on the real stack: real djibb,
// the real Hush service, three real accounts in separate browsers.
// The pure twin is apps/hush/src/lib/claims/giverView.test.js; the
// service's "my counts" twin is in apps/hush/src/lib/server/exchanges.test.js.
//
//   A = Ryan (the Organizer), whose list it is; B = Aunt May and
//   C = Cousin Joe, both givers.
//
//   1. Ryan starts the Exchange (dated in the future), May and Joe join,
//      Ryan shares a scarf, a mug, a lamp and socks (as many as he likes).
//   2. May claims the scarf, then Undoes it: the row goes to 0 and the
//      scarf is wanted again. She claims it again: her own row is raised,
//      not a second one added.
//   3. May Unclaims the scarf from the row: it reads 0, a reconcile keeps
//      it at 0 (her own retraction, never "restored"), the service tells
//      her it's hers at 0, and Joe sees the scarf wanted.
//   4. Joe zeroes May's mug claim with a raw push: May still sees it as hers,
//      and her screen's reconcile restores it in djibb. Twice: the same
//      tamper after a restore is asked about again.
//   5. Open-ended socks: May and Joe each claim; both read "Still open"
//      sums, and May reads "You and 1 other".
//   6. Ryan renames the lamp after May claims it: May sees "Changed since
//      you claimed". Ryan removes it: May sees it under "Gone from their
//      list" with "Removed from the list" and its snapshot, says "Still
//      giving it", then retracts it, with Undo.
//   7. Ryan starts a second Exchange (Christmas) and shares the same list;
//      May joins. One Claims(W) for both: the mug reads taken there too.
//   8. Done: Ryan moves the first occasion into the past. May's mug claim
//      reads "You gave this", and the mug no longer looks taken, for her or
//      Joe, nor in the second Exchange (the service says the row is given,
//      naming nothing about the first Exchange).
import { test, expect } from '@playwright/test';
import { newAccount, djibbPull, djibbPush, closeAccounts } from '../lib/accounts.mjs';
import { hushClaims } from '../lib/hushRoster.mjs';
import { stack } from '../lib/stack.mjs';

test.describe.configure({ mode: 'serial' });

const EXCHANGE = 'S8 Birthday';
const SLOTS = ['Ryan', 'Aunt May', 'Cousin Joe'];
const SCARF = 'Ryan’s scarf';
const MUG = 'Ryan’s mug';
const LAMP = 'Ryan’s lamp';
const SOCKS = 'Ryan’s socks';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
let org, b, c;
let exchangeId = '';
let wishlistId = '';
let claimsId = '';
let scarfRow = '';
let mugRow = '';

test.beforeAll(async ({ browser }) => {
    org = await newAccount(browser, 'organizer');
    b = await newAccount(browser, 'may');
    c = await newAccount(browser, 'joe');
    accounts.push(org, b, c);
});

test.afterAll(async () => {
    await closeAccounts(accounts);
});

const exchangePath = (ex = exchangeId) => `/exchanges/${ex.slice(2)}`;
/** The second Exchange that brings the same list (cross-Exchange "given"). */
let secondId = '';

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

async function openRyansList(account, ex = exchangeId) {
    const page = account.page;
    await page.goto(`${stack().urls.hush}${exchangePath(ex)}`);
    await page.getByRole('link', { name: 'See Ryan’s list' }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath(ex)}/people/`));
    await expect(page.getByRole('heading', { name: 'Ryan' })).toBeVisible();
}

/** The row of Claims(W) with this id, as the service reads it. */
async function claimRow(id) {
    return (await hushClaims(wishlistId)).items.find(i => i.id === id);
}

/** Every row of Claims(W) claiming the item named `name` (by snapshot). */
async function rowsFor(name) {
    return (await hushClaims(wishlistId)).items.filter(i => (i.description ?? '').includes(`Item: ${name}`));
}

/** Open the Taken fold if it's there and closed. */
async function openTaken(page) {
    const fold = page.getByRole('button', { name: /^Taken \(\d+\)$/ });
    if ((await fold.count()) && (await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
}

/** The row (`li`) for an item on Ryan's list, wherever it sits. */
const itemRow = (page, name) => page.getByRole('listitem').filter({ hasText: name });

async function claimFromSheet(page, name, { button = 'Claim' } = {}) {
    await page.getByRole('button', { name: `Claim ${name}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: button, exact: true }).click();
    await expect(sheet).toBeHidden();
}

async function addItem(page, name, { openEnded = false } = {}) {
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill(name);
    await sheet.getByLabel('Price', { exact: true }).fill('$20');
    if (openEnded) await sheet.getByLabel('As many as you like').check();
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText(name)).toBeVisible();
}

test('Ryan starts the Exchange, May and Joe join, and Ryan shares four things', async () => {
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
    await addItem(page, LAMP);
    await addItem(page, SOCKS, { openEnded: true });
    wishlistId = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), org.hush.accountId);
    expect(wishlistId).toMatch(/^l\//);
    await expect
        .poll(async () => (await djibbPull(org.hush.token, wishlistId)).items.length, { timeout: 30_000 })
        .toBe(4);

    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('button', { name: 'Share my list' }).click();
    await expect(page.getByText('Your list is shared. Everyone here can see it.')).toBeVisible();
    claimsId = (await hushClaims(wishlistId)).id;
});

test('May claims the scarf and Undoes it; claiming again raises her own row', async () => {
    const page = b.page;
    await openRyansList(b);
    const list = page.getByRole('list', { name: 'Their list' });
    await expect(list.getByText(SCARF)).toBeVisible({ timeout: 30_000 });

    await claimFromSheet(page, SCARF);
    const toast = page.getByRole('status').filter({ hasText: `Claimed “${SCARF}”.` });
    await expect(toast).toBeVisible();
    await expect.poll(async () => (await rowsFor(SCARF)).map(r => r.value.value), { timeout: 30_000 }).toEqual([1]);
    scarfRow = (await rowsFor(SCARF))[0].id;

    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(list.getByText(SCARF)).toBeVisible();
    await expect.poll(async () => (await claimRow(scarfRow))?.value.value, { timeout: 30_000 }).toBe(0);

    // Claim again: the same row goes back to 1; no second row.
    await claimFromSheet(page, SCARF);
    await expect.poll(async () => (await claimRow(scarfRow))?.value.value, { timeout: 30_000 }).toBe(1);
    expect((await rowsFor(SCARF)).map(r => r.id)).toEqual([scarfRow]);
    await openTaken(page);
    await expect(itemRow(page, SCARF).getByText('You’re getting this')).toBeVisible();
});

test('May Unclaims the scarf: hers at 0, kept at 0 by a reconcile, and wanted again for Joe', async () => {
    const page = b.page;
    await openTaken(page);
    await itemRow(page, SCARF).getByRole('button', { name: new RegExp(SCARF) }).first().click();
    await page.getByRole('button', { name: `Unclaim ${SCARF}` }).click();
    await expect(page.getByRole('status').filter({ hasText: `Unclaimed “${SCARF}”.` })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(SCARF)).toBeVisible();
    await expect.poll(async () => (await claimRow(scarfRow))?.value.value, { timeout: 30_000 }).toBe(0);

    // Her own retraction is never "restored"; the service says it's hers, at 0.
    const may = await reconcileAs(b);
    expect((await claimRow(scarfRow)).value.value).toBe(0);
    expect(may.visible.mine[claimsId]).toEqual([scarfRow]);
    expect(may.visible.myCounts[claimsId]).toEqual({ [scarfRow]: 0 });
    const joe = await reconcileAs(c);
    expect(joe.visible.myCounts[claimsId]).toEqual({});

    await openRyansList(b);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(SCARF)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('You’re getting this')).toHaveCount(0);

    await openRyansList(c);
    await expect(c.page.getByRole('list', { name: 'Their list' }).getByText(SCARF)).toBeVisible({ timeout: 30_000 });
});

test('Joe zeroes May’s mug claim: May still sees it as hers, and her screen gets it restored', async () => {
    const page = b.page;
    await openRyansList(b);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(MUG)).toBeVisible({ timeout: 30_000 });
    await claimFromSheet(page, MUG);
    await expect.poll(async () => (await rowsFor(MUG)).map(r => r.value.value), { timeout: 30_000 }).toEqual([1]);
    mugRow = (await rowsFor(MUG))[0].id;
    // Let her named claim's sign call finish first (it repairs too, S7), so
    // only her screen's own reconcile can restore the row below.
    await expect
        .poll(async () => (await claimRow(mugRow))?.description.includes(`Signed: ${b.hush.accountId}`), {
            timeout: 30_000,
        })
        .toBe(true);

    await djibbPush(c.hush, claimsId, 'setItemQuantity', {
        itemId: mugRow,
        quantity: { target_value: 1, unit: '', value: 0 },
    });
    await expect.poll(async () => (await claimRow(mugRow))?.value.value, { timeout: 30_000 }).toBe(0);
    const reconciled = page.waitForRequest(r => r.url().endsWith('/api/exchange/reconcile'));

    // Her open screen (its last answer says she wrote 1) still reads it as
    // hers, and asks for the reconcile that puts it back.
    await openTaken(page);
    await expect(itemRow(page, MUG).getByText('You’re getting this')).toBeVisible({ timeout: 30_000 });
    await reconciled;
    await expect.poll(async () => (await claimRow(mugRow))?.value.value, { timeout: 30_000 }).toBe(1);

    // The same tamper again: her screen asks again (the mismatch cleared
    // once the restore reached it), and it's restored again. The restore
    // reaches her open screen by a poke and pull; give it a moment.
    await page.waitForTimeout(2_000);
    const again = page.waitForRequest(r => r.url().endsWith('/api/exchange/reconcile'));
    await djibbPush(c.hush, claimsId, 'setItemQuantity', {
        itemId: mugRow,
        quantity: { target_value: 1, unit: '', value: 0 },
    });
    await expect.poll(async () => (await claimRow(mugRow))?.value.value, { timeout: 30_000 }).toBe(0);
    await again;
    await expect.poll(async () => (await claimRow(mugRow))?.value.value, { timeout: 30_000 }).toBe(1);
});

test('open-ended socks: “Still open · N so far”, and “You and 1 other”', async () => {
    await openRyansList(c);
    await expect(c.page.getByRole('list', { name: 'Their list' }).getByText(SOCKS)).toBeVisible({ timeout: 30_000 });
    await claimFromSheet(c.page, SOCKS);
    await expect(itemRow(c.page, SOCKS).getByText('You’re getting this')).toBeVisible();

    const page = b.page;
    await openRyansList(b);
    const socks = itemRow(page, SOCKS);
    await expect(socks.getByText('Still open · 1 so far')).toBeVisible({ timeout: 30_000 });
    await claimFromSheet(page, SOCKS);
    await expect(socks.getByText('You and 1 other')).toBeVisible();
    // Never taken by claims: still in "Their list".
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(SOCKS)).toBeVisible();
});

test('the lamp: changed since May claimed it, then removed, kept, and retracted with Undo', async () => {
    const page = b.page;
    await openRyansList(b);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(LAMP)).toBeVisible({ timeout: 30_000 });
    await claimFromSheet(page, LAMP);
    await expect.poll(async () => (await rowsFor(LAMP)).length, { timeout: 30_000 }).toBe(1);
    const lampRow = (await rowsFor(LAMP))[0].id;

    // Ryan renames it (as any edit of his own list): May sees what it was.
    const lamp = (await djibbPull(org.hush.token, wishlistId)).items.find(i => i.name === LAMP);
    await djibbPush(org.hush, wishlistId, 'setItemFields', { id: lamp.id, fields: { name: 'Ryan’s desk lamp' } });
    await openTaken(page);
    await expect(page.getByText(`Changed since you claimed: was “${LAMP}”`)).toBeVisible({ timeout: 30_000 });

    // Ryan removes it from his list, through My List.
    await org.page.goto(`${stack().urls.hush}/my-list`);
    await org.page.getByRole('button', { name: 'More for Ryan’s desk lamp' }).click();
    await org.page.getByRole('menuitem', { name: 'Remove' }).click();
    await expect
        .poll(async () => (await djibbPull(org.hush.token, wishlistId)).items.some(i => i.id === lamp.id), {
            timeout: 30_000,
        })
        .toBe(false);

    const gone = page.getByRole('list', { name: 'Gone from their list' });
    await expect(gone.getByText(LAMP)).toBeVisible({ timeout: 30_000 });
    await expect(gone.getByText('$20 · Removed from the list')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('may-sees-removed.png') });

    await gone.getByRole('button', { name: 'Still giving it' }).click();
    await expect(gone.getByText('You’re still giving it')).toBeVisible();
    await gone.getByRole('button', { name: `Retract your claim on ${LAMP}` }).click();
    const toast = page.getByRole('status').filter({ hasText: `Unclaimed “${LAMP}”.` });
    await expect(toast).toBeVisible();
    await expect(gone).toHaveCount(0);
    await expect.poll(async () => (await claimRow(lampRow))?.value.value, { timeout: 30_000 }).toBe(0);
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('list', { name: 'Gone from their list' }).getByText(LAMP)).toBeVisible();
    await expect.poll(async () => (await claimRow(lampRow))?.value.value, { timeout: 30_000 }).toBe(1);
});

test('a second Exchange brings the same list: May’s claim from the first makes the mug taken there too', async () => {
    const page = org.page;
    await page.goto(`${stack().urls.hush}/exchanges`);
    await page.getByRole('button', { name: 'Start an exchange' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start an exchange' });
    await sheet.getByRole('textbox', { name: /^Name/ }).fill('S8 Christmas');
    await sheet.getByLabel('Date', { exact: true }).fill('2027-12-25');
    await sheet.getByLabel('Your name', { exact: true }).fill('Ryan');
    await sheet.getByRole('button', { name: 'Start it' }).click();
    await page.waitForURL(u => /\/exchanges\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith(exchangeId.slice(2)));
    secondId = `l/${new URL(page.url()).pathname.split('/').pop()}`;

    await page.getByRole('button', { name: 'Add people' }).click();
    const add = page.getByRole('dialog', { name: 'Add people' });
    for (const name of ['Ryan', 'Aunt May']) {
        await add.getByLabel('Their name, as everyone here calls them').fill(name);
        await add.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(add.getByText(`Added ${name}. Add another?`)).toBeVisible();
    }
    await add.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'More for Ryan' }).click();
    await page.getByRole('menuitem', { name: 'This is me' }).click();
    await expect(page.getByText('You’re Ryan in this exchange.')).toBeVisible();
    const link = await linkFor('Aunt May');

    // May is signed in already: straight to "that's me".
    await b.page.goto(link);
    await b.page.getByRole('button', { name: 'Yes, I’m Aunt May' }).click();
    await b.page.waitForURL(u => u.pathname === exchangePath(secondId));

    await page.goto(`${stack().urls.hush}${exchangePath(secondId)}`);
    await page.getByRole('button', { name: 'Share my list' }).click();
    await expect(page.getByText('Your list is shared. Everyone here can see it.')).toBeVisible();

    // One Claims(W) for both: the mug, claimed in the first, is taken here.
    await openRyansList(b, secondId);
    await expect(b.page.getByRole('button', { name: /^Taken/ })).toBeVisible({ timeout: 30_000 });
    await openTaken(b.page);
    await expect(b.page.getByRole('list', { name: 'Taken' }).getByText(MUG)).toBeVisible();
});

test('done: with the occasion in the past, May’s claim reads given and the mug no longer looks taken', async () => {
    // Before: Joe sees the mug taken (May's claim).
    await openRyansList(c);
    await expect(c.page.getByRole('button', { name: /^Taken/ })).toBeVisible({ timeout: 30_000 });
    await openTaken(c.page);
    await expect(c.page.getByRole('list', { name: 'Taken' }).getByText(MUG)).toBeVisible();

    // Ryan moves the date back.
    const page = org.page;
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('button', { name: 'Exchange settings' }).click();
    const sheet = page.getByRole('dialog', { name: 'Exchange settings' });
    await sheet.getByLabel('Date', { exact: true }).fill('2026-11-01');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet).toBeHidden();

    await openRyansList(b);
    const list = b.page.getByRole('list', { name: 'Their list' });
    await expect(list.getByText(MUG)).toBeVisible({ timeout: 30_000 });
    await expect(itemRow(b.page, MUG).getByText('You gave this')).toBeVisible();
    await expect(b.page.getByRole('button', { name: /^Taken/ })).toHaveCount(0);
    await b.page.screenshot({ path: test.info().outputPath('may-sees-given.png') });

    await openRyansList(c);
    await expect(c.page.getByRole('list', { name: 'Their list' }).getByText(MUG)).toBeVisible({ timeout: 30_000 });
    await expect(itemRow(c.page, MUG).getByText(/Taken/)).toHaveCount(0);

    // And in the second Exchange (still to come): the service says the
    // first Exchange's claim is given, so the mug is wanted there again.
    const view = await (
        await b.page.request.post(`${stack().urls.hush}/api/exchange/reconcile`, {
            headers: { Authorization: `Bearer ${b.hush.token}` },
            data: { exchangeId: secondId },
        })
    ).json();
    expect(view.visible.given[claimsId]).toContain(mugRow);
    expect(JSON.stringify(view)).not.toContain(exchangeId);
    await openRyansList(b, secondId);
    await expect(b.page.getByRole('list', { name: 'Their list' }).getByText(MUG)).toBeVisible({ timeout: 30_000 });
    await expect(itemRow(b.page, MUG).getByText('You gave this')).toBeVisible();
    await expect(b.page.getByRole('button', { name: /^Taken/ })).toHaveCount(0);
    await b.page.screenshot({ path: test.info().outputPath('may-sees-given-across-exchanges.png') });
});
