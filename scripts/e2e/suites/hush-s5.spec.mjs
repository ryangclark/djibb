// Hush S5 done-check (issue #133), end to end on the real stack: real djibb,
// the real Hush service, four real accounts in separate browsers.
// The in-memory twin is apps/hush/src/lib/server/exchanges.test.js
// ("Bring a shared list; read the others' lists (S5)").
//
//   1. The Organizer starts an Exchange with three people and takes "Ryan"
//      ("This is me"); Aunt May and Cousin Joe join through their links.
//   2. Each of the three adds an item to My List and taps "Share my list".
//      The service answers 200 with `visible: true`, and djibb shows the
//      service as `admin` on each Wishlist.
//   3. Each of the three opens the other two's lists from the grid and sees
//      their items; djibb shows them as `viewer` on each.
//   4. An outsider, signed in, pulls each Wishlist and gets nothing.
//   5. Aunt May linking Cousin Joe's Wishlist (which she can only view) is
//      refused 403 `cant-edit`; the roster still records her own.
//   6. Cousin Joe stops sharing: the others lose `viewer` on his list.
//   7. An editor's link shares nothing: Joe makes Aunt May an editor of his
//      list (Hush is still admin there) and she links it; Ryan gets no role.
//      Promoted to admin, the next reconcile shares it; demoted, it's revoked.
//   (The reconcile race and a share call dying mid-way are covered in
//   apps/hush/src/lib/server/exchanges.test.js.)
import { test, expect } from '@playwright/test';
import { newAccount, djibbRole, djibbPull, djibbSetRole, closeAccounts } from '../lib/accounts.mjs';
import { rosterLines } from '../lib/hushRoster.mjs';
import { stack } from '../lib/stack.mjs';

test.describe.configure({ mode: 'serial' });

const EXCHANGE = 'Test Birthday';
const TITLE = 'Test Birthday · 2027';
const SLOTS = ['Ryan', 'Aunt May', 'Cousin Joe'];

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
let org, b, c, outsider;
/** Slot name → its account. */
const who = /** @type {Record<string, any>} */ ({});
/** Slot name → the Wishlist id it shares. */
const wishlist = /** @type {Record<string, string>} */ ({});
let exchangeId = '';

test.beforeAll(async ({ browser }) => {
    org = await newAccount(browser, 'organizer');
    b = await newAccount(browser, 'may');
    c = await newAccount(browser, 'joe');
    outsider = await newAccount(browser, 'outsider');
    accounts.push(org, b, c, outsider);
    Object.assign(who, { Ryan: org, 'Aunt May': b, 'Cousin Joe': c });
});

test.afterAll(async () => {
    await closeAccounts(accounts);
});

const exchangePath = () => `/exchanges/${exchangeId.slice(2)}`;

/** The link sheet's URL for one person, from the Organizer's grid. */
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

/** Open a join link signed out, sign in from it, and say yes. */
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

test('the Organizer starts the Exchange and takes a place; two more join', async () => {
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
    await expect(page.getByRole('list', { name: 'People' }).getByRole('listitem')).toHaveCount(3);

    await page.getByRole('button', { name: 'More for Ryan' }).click();
    await page.getByRole('menuitem', { name: 'This is me' }).click();
    await expect(page.getByText('You’re Ryan in this exchange.')).toBeVisible();

    const mayLink = await linkFor('Aunt May');
    const joeLink = await linkFor('Cousin Joe');
    await joinThrough(b, mayLink, 'Aunt May');
    await joinThrough(c, joeLink, 'Cousin Joe');
});

for (const slot of SLOTS) {
    test(`${slot} adds an item and shares their Wishlist`, async () => {
        const account = who[slot];
        const page = account.page;
        await page.goto(`${stack().urls.hush}/my-list`);
        await page.getByRole('button', { name: 'Add an item' }).click();
        const sheet = page.getByRole('dialog', { name: 'Add an item' });
        await sheet.getByLabel('Name', { exact: true }).fill(`${slot}’s wish`);
        await sheet.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(page.getByRole('list', { name: 'My List' }).getByText(`${slot}’s wish`)).toBeVisible();

        // Wait until djibb has the Wishlist and its item (the write is queued
        // through Replicache), so sharing reads what the person sees.
        const id = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), account.hush.accountId);
        expect(id).toMatch(/^l\//);
        await expect
            .poll(async () => (await djibbPull(account.hush.token, id)).items.map(i => i.name), { timeout: 30_000 })
            .toContain(`${slot}’s wish`);
        wishlist[slot] = id;

        await page.goto(`${stack().urls.hush}${exchangePath()}`);
        // The client links first; Hush isn't an admin of the new Wishlist
        // yet, so the service asks for that, the owner's client grants it,
        // and links again.
        /** @type {any[]} */
        const answers = [];
        const onResponse = async r => {
            if (r.url() === `${stack().urls.hush}/api/exchange/share` && r.request().method() === 'POST') {
                answers.push({ status: r.status(), body: await r.json().catch(() => null) });
            }
        };
        page.on('response', onResponse);
        await page.getByRole('button', { name: 'Share my list' }).click();
        await expect(page.getByText('Your list is shared. Everyone here can see it.')).toBeVisible();
        page.off('response', onResponse);
        expect(answers.map(a => [a.status, a.body?.waitingFor ?? null])).toEqual([
            [200, 'service'],
            [200, null],
        ]);
        expect(answers.at(-1).body).toMatchObject({ listId: id, visible: true });

        // djibb: the owner made the service admin; the owner is still owner.
        expect(await djibbRole(account.hush.token, id, 'a/hush')).toBe('admin');
        expect(await djibbRole(account.hush.token, id, account.hush.accountId)).toBe('owner');
    });
}

test('each of the three sees the other two’s Wishlists from the grid', async () => {
    for (const slot of SLOTS) {
        const account = who[slot];
        const page = account.page;
        for (const other of SLOTS.filter(s => s !== slot)) {
            await page.goto(`${stack().urls.hush}${exchangePath()}`);
            await page.getByRole('link', { name: `See ${other}’s list` }).click();
            await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
            await expect(page.getByRole('heading', { name: other })).toBeVisible();
            await expect(page.getByRole('list', { name: 'Their list' }).getByText(`${other}’s wish`)).toBeVisible({
                timeout: 30_000,
            });
            // djibb, read through the list's owner: a plain viewer.
            expect(await djibbRole(who[other].hush.token, wishlist[other], account.hush.accountId)).toBe('viewer');
        }
    }
});

test('an account outside the Exchange gets nothing when it pulls them', async () => {
    await outsider.signInHush();
    for (const slot of SLOTS) {
        // Below djibb's read floor the patch is empty (ADR 0021), not a 403.
        expect(await djibbPull(outsider.hush.token, wishlist[slot])).toEqual({ root: undefined, items: [] });
        expect(await djibbRole(who[slot].hush.token, wishlist[slot], outsider.hush.accountId)).toBeNull();
    }
    // Nor can it link anything to the Exchange.
    const res = await outsider.page.request.post(`${stack().urls.hush}/api/exchange/share`, {
        headers: { Authorization: `Bearer ${outsider.hush.token}` },
        data: { exchangeId, wishlistId: wishlist['Aunt May'] },
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ error: 'not-member' });
});

test('linking a list you can’t edit is refused', async () => {
    // Aunt May can view Cousin Joe's Wishlist, but not edit it.
    const res = await b.page.request.post(`${stack().urls.hush}/api/exchange/share`, {
        headers: { Authorization: `Bearer ${b.hush.token}` },
        data: { exchangeId, wishlistId: wishlist['Cousin Joe'] },
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ error: 'cant-edit' });

    // The roster (read as the service) still records each one's own list.
    const { items } = await djibbPull(org.hush.token, exchangeId);
    const ids = Object.fromEntries(SLOTS.map(n => [n, items.find(i => i.name === n).id]));
    const lines = await rosterLines(exchangeId, Object.values(ids));
    for (const slot of SLOTS) {
        expect(lines[ids[slot]]).toMatchObject({ accountId: who[slot].hush.accountId, wishlistId: wishlist[slot] });
        // And the display pointer on the grid matches.
        expect(items.find(i => i.id === ids[slot]).references_entity_id).toBe(wishlist[slot]);
    }
});

test('stopping sharing takes viewer back from the others', async () => {
    const page = c.page;
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('button', { name: 'Your list in this exchange' }).click();
    const sheet = page.getByRole('dialog', { name: 'Your list' });
    await expect(sheet.getByText(/can see your wishlist/)).toBeVisible();
    await sheet.getByRole('button', { name: 'Stop sharing it here' }).click();
    const stopped = page.waitForResponse(r => r.url() === `${stack().urls.hush}/api/exchange/share` && r.request().method() === 'POST');
    await sheet.getByRole('button', { name: 'Stop sharing', exact: true }).click();
    expect((await stopped).status()).toBe(200);
    await expect(page.getByText('Your list isn’t shared here any more.')).toBeVisible();

    for (const other of ['Ryan', 'Aunt May']) {
        expect(await djibbRole(c.hush.token, wishlist['Cousin Joe'], who[other].hush.accountId)).toBeNull();
    }
    // The other two still read each other.
    expect(await djibbRole(b.hush.token, wishlist['Aunt May'], org.hush.accountId)).toBe('viewer');
});

/** Reconcile as `account`, through the service's own route. */
async function reconcileAs(account) {
    const res = await account.page.request.post(`${stack().urls.hush}/api/exchange/reconcile`, {
        headers: { Authorization: `Bearer ${account.hush.token}` },
        data: { exchangeId },
    });
    expect(res.status()).toBe(200);
    return res.json();
}

test('an editor’s link shares nothing, though Hush is still admin on that list for its owner', async () => {
    const joes = wishlist['Cousin Joe'];
    // Hush stayed admin on Joe's list after he stopped sharing it. Joe makes
    // Aunt May an editor of it (a parent and a child, say).
    expect(await djibbRole(c.hush.token, joes, 'a/hush')).toBe('admin');
    await djibbSetRole(c.hush, joes, b.hush.accountId, 'editor');

    const res = await b.page.request.post(`${stack().urls.hush}/api/exchange/share`, {
        headers: { Authorization: `Bearer ${b.hush.token}` },
        data: { exchangeId, wishlistId: joes },
    });
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ listId: joes, visible: false, waitingFor: 'owner' });
    // Linked (the grid points at it), but Ryan gets nothing on Joe's list.
    expect(await djibbRole(c.hush.token, joes, org.hush.accountId)).toBeNull();
    expect((await reconcileAs(b)).myList).toEqual({ id: joes, visible: false, waitingFor: 'owner' });
    expect(await djibbRole(c.hush.token, joes, org.hush.accountId)).toBeNull();

    // Joe makes May an admin: the next reconcile shares it.
    await djibbSetRole(c.hush, joes, b.hush.accountId, 'admin');
    await reconcileAs(org);
    expect(await djibbRole(c.hush.token, joes, org.hush.accountId)).toBe('viewer');

    // Joe demotes her again: the next reconcile takes it back.
    await djibbSetRole(c.hush, joes, b.hush.accountId, 'editor');
    await reconcileAs(org);
    expect(await djibbRole(c.hush.token, joes, org.hush.accountId)).toBeNull();
});
