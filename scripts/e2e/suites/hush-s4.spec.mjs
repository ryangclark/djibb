// Hush S4 done-check (issue #132), end to end on the real stack: real djibb,
// the real Hush service, four real accounts in separate browsers.
// The in-memory twin is apps/hush/src/lib/server/exchanges.test.js ("done: …").
//
//   1. The Organizer starts "Test Birthday · 2027" with three people and gets
//      two join links from the link sheet.
//   2. B and C each open their own link, see "You're joining as X", sign in,
//      say yes, and land on the grid as `viewer` (checked through djibb's
//      own pull with their own tokens, not only the UI).
//   3. B's link, reused by a fourth account, is refused: the redeem answers
//      409 `used`, and djibb (read through the Organizer) gives D no role.
//   4. B taking a second slot is refused: the UI's own /api/join answers
//      409 `elsewhere` naming Aunt May, and djibb's roster (read as the
//      service) binds Ryan's slot to nobody.
import { test, expect } from '@playwright/test';
import { newAccount, djibbRole, djibbMembers, djibbPull, closeAccounts } from '../lib/accounts.mjs';
import { rosterBindings } from '../lib/hushRoster.mjs';
import { stack } from '../lib/stack.mjs';

test.describe.configure({ mode: 'serial' });

const EXCHANGE = 'Test Birthday';
const TITLE = 'Test Birthday · 2027';
const SLOTS = ['Ryan', 'Aunt May', 'Cousin Joe'];

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
let org, b, c, d;
let exchangeId = '';
const links = /** @type {Record<string, string>} */ ({});
test.beforeAll(async ({ browser }) => {
    org = await newAccount(browser, 'organizer');
    b = await newAccount(browser, 'b');
    c = await newAccount(browser, 'c');
    d = await newAccount(browser, 'd');
    accounts.push(org, b, c, d);
});

test.afterAll(async () => {
    await closeAccounts(accounts);
});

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
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(page.getByText(`You’re joining as ${slot}.`)).toBeVisible();
    await page.getByRole('button', { name: 'Sign in to join' }).click();
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('returnTo') === '/join');
    await account.signInHush();
    // Back on /join with the code kept in this tab's session storage.
    await expect(page.getByText(`You’re joining as ${slot}.`)).toBeVisible();
    await page.getByRole('button', { name: `Yes, I’m ${slot}` }).click();
    await page.waitForURL(u => u.pathname === `/exchanges/${exchangeId.slice(2)}`);
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();
    await expect(page.getByRole('list', { name: 'People' }).getByRole('listitem')).toHaveCount(3);
}

test('Organizer starts "Test Birthday · 2027" with three people', async () => {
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
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();

    await page.getByRole('button', { name: 'Add people' }).click();
    const add = page.getByRole('dialog', { name: 'Add people' });
    for (const name of SLOTS) {
        await add.getByLabel('Their name, as everyone here calls them').fill(name);
        await add.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(add.getByText(`Added ${name}. Add another?`)).toBeVisible();
    }
    await add.getByRole('button', { name: 'Done' }).click();

    await expect(page.getByRole('list', { name: 'People' }).getByRole('listitem')).toHaveCount(3);
    await expect(page.getByText('0 of 3 joined')).toBeVisible();

    // djibb's view: the Organizer owns it and has made the service admin.
    expect(await djibbRole(org.hush.token, exchangeId, org.hush.accountId)).toBe('owner');
    expect(await djibbRole(org.hush.token, exchangeId, 'a/hush')).toBe('admin');
});

test('the link sheet gives two different join links, the same one on "copy again"', async () => {
    links['Aunt May'] = await linkFor('Aunt May');
    links['Cousin Joe'] = await linkFor('Cousin Joe');
    expect(links['Aunt May']).toMatch(/^http:\/\/localhost:\d+\/join#.+/);
    expect(links['Cousin Joe']).not.toBe(links['Aunt May']);
    expect(await linkFor('Aunt May')).toBe(links['Aunt May']);
});

test('B joins through their own link and lands on the grid as viewer', async () => {
    await joinThrough(b, links['Aunt May'], 'Aunt May');
    expect(await djibbRole(b.hush.token, exchangeId, b.hush.accountId)).toBe('viewer');
});

test('C joins through their own link and lands on the grid as viewer', async () => {
    await joinThrough(c, links['Cousin Joe'], 'Cousin Joe');
    expect(await djibbRole(c.hush.token, exchangeId, c.hush.accountId)).toBe('viewer');
    // The Organizer's grid catches up: two of three joined.
    await expect(org.page.getByText('2 of 3 joined')).toBeVisible({ timeout: 30_000 });
});

test("B's link reused by a fourth account is refused", async () => {
    const page = d.page;
    await d.signInHush();
    await page.goto(links['Aunt May']);
    await expect(page.getByRole('heading', { name: 'This link can’t be used' })).toBeVisible();
    await expect(page.getByText('Someone has already joined with this link.')).toBeVisible();

    // The redeem itself is refused too, not only the preview.
    const code = new URL(links['Aunt May']).hash.slice(1);
    const res = await page.request.post(`${stack().urls.hush}/api/join`, {
        headers: { Authorization: `Bearer ${d.hush.token}` },
        data: { code },
    });
    expect(res.status()).toBe(409);
    expect(await res.json()).toEqual({ error: 'used' });

    // djibb, through the Organizer (who can read the members): D has no role.
    const members = await djibbMembers(org.hush.token, exchangeId);
    expect(members).not.toHaveProperty(d.hush.accountId);
    // D's own pull answers with no content at all: below djibb's read floor
    // the patch is empty by design (ADR 0021), not a 403.
    expect(await djibbPull(d.hush.token, exchangeId)).toEqual({ root: undefined, items: [] });
});

test('B taking a second slot is refused', async () => {
    links.Ryan = await linkFor('Ryan');
    const page = b.page;
    await page.goto(links.Ryan);
    await expect(page.getByText('You’re joining as Ryan.')).toBeVisible();

    // The service's own answer to the UI's join, not just the copy it shows.
    const joined = page.waitForResponse(r => r.url() === `${stack().urls.hush}/api/join` && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Yes, I’m Ryan' }).click();
    const res = await joined;
    expect(res.status()).toBe(409);
    expect(await res.json()).toEqual({ error: 'elsewhere', slot: 'Aunt May' });
    await expect(page.getByRole('heading', { name: 'This link can’t be used' })).toBeVisible();
    await expect(page.getByText('You’ve already joined this exchange as Aunt May.')).toBeVisible();

    // djibb: B's role is unchanged, and the roster (read as the service)
    // binds Aunt May → B, Cousin Joe → C, and Ryan → nobody.
    expect(await djibbRole(b.hush.token, exchangeId, b.hush.accountId)).toBe('viewer');
    const { items } = await djibbPull(org.hush.token, exchangeId);
    const slotId = name => {
        const item = items.find(i => i.name === name);
        if (!item) throw new Error(`no slot item named ${name} on ${exchangeId}`);
        return item.id;
    };
    const ids = Object.fromEntries(SLOTS.map(n => [n, slotId(n)]));
    expect(await rosterBindings(exchangeId, Object.values(ids))).toEqual({
        [ids['Aunt May']]: b.hush.accountId,
        [ids['Cousin Joe']]: c.hush.accountId,
        [ids.Ryan]: null,
    });

    // The Organizer's view (the service's reconcile, and the grid) agrees.
    const view = await org.page.request.post(`${stack().urls.hush}/api/exchange/reconcile`, {
        headers: { Authorization: `Bearer ${org.hush.token}` },
        data: { exchangeId },
    });
    expect(view.status()).toBe(200);
    expect((await view.json()).slots).toContainEqual({ slotId: ids.Ryan, joined: false });
    await org.page.reload();
    await expect(org.page.getByText('2 of 3 joined')).toBeVisible();
});
