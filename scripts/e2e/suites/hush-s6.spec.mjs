// Hush S6 done-check (issue #134), end to end on the real stack: real djibb,
// the real Hush service, three real accounts in separate browsers.
// The in-memory twin is apps/hush/src/lib/server/exchanges.test.js
// ("Hidden claims (S6)").
//
//   A = Ryan (the Organizer), whose list it is; B = Aunt May, who claims;
//   C = Cousin Joe, another giver.
//
//   1. Ryan starts an Exchange and takes "Ryan"; May and Joe join through
//      their links. Ryan adds "Ryan’s scarf" and shares his Wishlist W.
//   2. Claims(W) exists, owned by the service, `restricted`, with May and
//      Joe as `checker`s and Ryan with no role (read as the service). The
//      reconcile hands May and Joe its id, and never Ryan.
//   3. May opens Ryan's list, taps Claim, writes a note and claims. The
//      toast confirms it, and djibb (pulled with May's own token) has the
//      row: the master item id, the note, this Exchange.
//   4. Joe opens Ryan's list and sees the scarf under "Taken (1)".
//   5. Ryan's own raw pull of Claims(W) is empty (below djibb's read floor,
//      ADR 0021: no root, no rows), and his reconcile never names it.
//   6. Ryan's own list (My List, and his own card's page) shows no trace:
//      no "Taken", no note, no Claim button, the scarf still wanted.
//   7. Joe renaming (or archiving) May's claim with a raw push is refused by
//      djibb (`auth`: a checker can't edit text), and the row is unchanged.
//   8. GH #204: May, a co-admin of Joe's Wishlist, brings it here. Joe (its
//      owner, and a giver here) is kept out of its Claims and sees no claims
//      on May's card, only a note. Ryan claims an item; Joe taps "See what's
//      claimed", confirms, and sees it Taken; then stops. May, who brought
//      it, is refused (`giftee`), and Claims(W) records her as its giftee.
//   9. Joe brings his own list to a second Exchange; back in the first,
//      where he admins it and gives, his opt-in is refused (`giftee`, from
//      Claims(W)'s record) and the offer is gone.
//  10. Linking a list filed in a djibb.com Workspace is refused
//      (`in-workspace`); My List never adopts a filed "Wishlist", it makes
//      a fresh unfiled one.
import { test, expect } from '@playwright/test';
import {
    newAccount,
    djibbCatalog,
    djibbCreateList,
    djibbPull,
    djibbPush,
    djibbSetRole,
    djibbWorkspaceId,
    closeAccounts,
} from '../lib/accounts.mjs';
import { hushClaims } from '../lib/hushRoster.mjs';
import { stack } from '../lib/stack.mjs';

test.describe.configure({ mode: 'serial' });

const EXCHANGE = 'Test Birthday';
const TITLE = 'Test Birthday · 2027';
const SLOTS = ['Ryan', 'Aunt May', 'Cousin Joe'];
const ITEM = 'Ryan’s scarf';
const NOTE = 'The blue one, from the corner shop';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
let org, b, c;
let exchangeId = '';
let wishlistId = '';
let itemId = '';
let claimsId = '';
let claimId = '';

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

/** Reconcile as `account`, through the service's own route. */
async function reconcileAs(account) {
    const res = await account.page.request.post(`${stack().urls.hush}/api/exchange/reconcile`, {
        headers: { Authorization: `Bearer ${account.hush.token}` },
        data: { exchangeId },
    });
    expect(res.status()).toBe(200);
    return res.json();
}

/** Open Ryan's list from the grid, as `account`. */
async function openRyansList(account) {
    const page = account.page;
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('link', { name: 'See Ryan’s list' }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    await expect(page.getByRole('heading', { name: 'Ryan' })).toBeVisible();
}

test('Ryan starts the Exchange, May and Joe join, and Ryan shares a list with one item', async () => {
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

    // Ryan's Wishlist, one item, then shared.
    await page.goto(`${stack().urls.hush}/my-list`);
    await page.getByRole('button', { name: 'Add an item' }).click();
    const itemSheet = page.getByRole('dialog', { name: 'Add an item' });
    await itemSheet.getByLabel('Name', { exact: true }).fill(ITEM);
    await itemSheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText(ITEM)).toBeVisible();
    wishlistId = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), org.hush.accountId);
    expect(wishlistId).toMatch(/^l\//);
    await expect
        .poll(async () => (await djibbPull(org.hush.token, wishlistId)).items.map(i => i.name), { timeout: 30_000 })
        .toContain(ITEM);
    itemId = (await djibbPull(org.hush.token, wishlistId)).items.find(i => i.name === ITEM).id;

    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('button', { name: 'Share my list' }).click();
    await expect(page.getByText('Your list is shared. Everyone here can see it.')).toBeVisible();
});

test('Claims(W) is the service’s, restricted, with May and Joe as checkers and Ryan nowhere; only the givers are told its id', async () => {
    const claims = await hushClaims(wishlistId);
    claimsId = claims.id;
    expect(claims.members).toEqual({
        'a/hush': 'owner',
        [b.hush.accountId]: 'checker',
        [c.hush.accountId]: 'checker',
    });
    expect(claims.defaultRole).toBe('restricted');
    expect(claims.items).toEqual([]);

    for (const giver of [b, c]) {
        expect((await reconcileAs(giver)).visible.claims[wishlistId]).toEqual({ claimsId, wishlistId });
    }
    const ryans = await reconcileAs(org);
    expect(ryans.visible.claims).toEqual({});
    expect(JSON.stringify(ryans)).not.toContain(claimsId);
});

test('May claims the scarf with a note', async () => {
    const page = b.page;
    await openRyansList(b);
    const list = page.getByRole('list', { name: 'Their list' });
    await expect(list.getByText(ITEM)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: `Claim ${ITEM}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await expect(sheet.getByText(ITEM)).toBeVisible();
    await sheet.getByLabel('Note (optional)').fill(NOTE);
    await page.screenshot({ path: test.info().outputPath('may-claim-sheet.png') });
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: `Claimed “${ITEM}”.` })).toBeVisible();
    // Claimed, it moves under Taken, as hers, and stays there once djibb
    // has it (GH #206: the row must survive the pull after the push).
    await expect
        .poll(async () => (await djibbPull(b.hush.token, claimsId)).items.length, { timeout: 30_000 })
        .toBe(1);
    await page.getByRole('button', { name: 'Taken (1)' }).click();
    await expect(page.getByRole('list', { name: 'Taken' }).getByText('You’re getting this')).toBeVisible();

    // djibb, pulled with May's own token: one row, the master item id, the
    // note, this Exchange, W.
    await expect
        .poll(async () => (await djibbPull(b.hush.token, claimsId)).items.length, { timeout: 30_000 })
        .toBe(1);
    const [row] = (await djibbPull(b.hush.token, claimsId)).items;
    claimId = row.id;
    expect(row.name).toBe(itemId);
    expect(row.references_entity_id).toBe(wishlistId);
    expect(row.value.value).toBe(1);
    expect(row.description).toContain(NOTE);
    expect(row.description).toContain(`Exchange: ${exchangeId}`);
    expect(row.description).toContain(`Item: ${ITEM}`);
    // The client never writes `Signed:`; since S7 the service signs a named
    // (`Sign: now`) claim with its author, and only that.
    for (const line of row.description.match(/^\s*signed\s*:.*$/gim) ?? []) {
        expect(line).toBe(`Signed: ${b.hush.accountId}`);
    }
});

test('Joe sees the scarf as Taken', async () => {
    const page = c.page;
    await openRyansList(c);
    await expect(page.getByRole('button', { name: 'Taken (1)' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list', { name: 'Their list' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Taken (1)' }).click();
    const taken = page.getByRole('list', { name: 'Taken' });
    await expect(taken.getByText(ITEM)).toBeVisible();
    await expect(taken.getByText('Taken', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('joe-sees-taken.png') });
});

test('Ryan’s own pull of Claims(W) is empty, and the service never names it to him', async () => {
    // Below djibb's read floor the patch is empty (ADR 0021), not a 403.
    expect(await djibbPull(org.hush.token, claimsId)).toEqual({ root: undefined, items: [] });
    const claims = await hushClaims(wishlistId);
    expect(claims.members[org.hush.accountId]).toBeUndefined();
    expect(claims.items.map(i => i.id)).toEqual([claimId]);
    const ryans = await reconcileAs(org);
    expect(JSON.stringify(ryans)).not.toContain(claimsId);
});

test('Ryan’s own list shows no trace of the claim', async () => {
    const page = org.page;
    await page.goto(`${stack().urls.hush}/my-list`);
    const mine = page.getByRole('list', { name: 'My List' });
    await expect(mine.getByText(ITEM)).toBeVisible();
    for (const trace of [/Taken/, /claim/i, /getting/, new RegExp(NOTE.slice(0, 12))]) {
        await expect(page.getByText(trace)).toHaveCount(0);
    }
    await page.screenshot({ path: test.info().outputPath('ryan-my-list.png') });
    // Nor on his own card's page in the Exchange (his card links to the
    // "your list" sheet, so go by URL): no Claims to open, no buttons.
    const { items } = await djibbPull(org.hush.token, exchangeId);
    const slot = items.find(i => i.name === 'Ryan').id;
    await page.goto(`${stack().urls.hush}${exchangePath()}/people/${slot.slice(2)}`);
    await expect(page.getByRole('heading', { name: 'Ryan' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(ITEM)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: /^Claim/ })).toHaveCount(0);
    await expect(page.getByText(/Taken/)).toHaveCount(0);
    await expect(page.getByText(new RegExp(NOTE.slice(0, 12)))).toHaveCount(0);
});

test('Joe’s rename (or archive) of May’s claim is refused by djibb', async () => {
    await expect(
        djibbPush(c.hush, claimsId, 'setItemFields', { id: claimId, fields: { name: 'Joe’s now', description: 'mine' } }),
    ).rejects.toMatchObject({ name: 'PushRefusedError', refusals: [expect.objectContaining({ status: 'auth' })] });
    await expect(djibbPush(c.hush, claimsId, 'archiveListItem', { id: claimId })).rejects.toMatchObject({
        name: 'PushRefusedError',
    });
    const [row] = (await djibbPull(b.hush.token, claimsId)).items;
    expect(row).toMatchObject({ id: claimId, name: itemId });
    expect(row.description).toContain(NOTE);
});

// GH #204: owners and admins of a list are kept out of its claims unless
// they opt in. Joe owns a Wishlist; May, his co-admin, brings it here as
// hers (a parent and a child, reversed). Joe gives here too.
const KITE = 'A red kite';
let joesList = '';
let joesClaims = '';

/** Open Aunt May's card (which shows Joe's list), as `account`. */
async function openMaysCard(account) {
    const page = account.page;
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('link', { name: 'See Aunt May’s list' }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    await expect(page.getByRole('heading', { name: 'Aunt May' })).toBeVisible();
}

test('May, a co-admin of Joe’s list, brings it here; Joe (its owner, a giver here) is kept out of its Claims', async () => {
    const page = c.page;
    await page.goto(`${stack().urls.hush}/my-list`);
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill(KITE);
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText(KITE)).toBeVisible();
    joesList = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), c.hush.accountId);
    await expect
        .poll(async () => (await djibbPull(c.hush.token, joesList)).items.map(i => i.name), { timeout: 30_000 })
        .toContain(KITE);

    // Joe makes May an admin of his list, and Hush its admin, as owner.
    await djibbSetRole(c.hush, joesList, b.hush.accountId, 'admin');
    await djibbSetRole(c.hush, joesList, 'a/hush', 'admin');
    const res = await b.page.request.post(`${stack().urls.hush}/api/exchange/share`, {
        headers: { Authorization: `Bearer ${b.hush.token}` },
        data: { exchangeId, wishlistId: joesList },
    });
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ listId: joesList, visible: true });

    const claims = await hushClaims(joesList);
    joesClaims = claims.id;
    expect(claims.members).toEqual({ 'a/hush': 'owner', [org.hush.accountId]: 'checker' });
    expect((await reconcileAs(c)).visible.claims[joesList]).toBeUndefined();
});

test('Ryan claims the kite on May’s card', async () => {
    const page = org.page;
    await openMaysCard(org);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(KITE)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: `Claim ${KITE}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: `Claimed “${KITE}”.` })).toBeVisible();
    await expect
        .poll(async () => (await hushClaims(joesList)).items.length, { timeout: 30_000 })
        .toBe(1);
});

test('Joe sees no claims on his own list by default, opts in, then sees it Taken; then stops', async () => {
    const page = c.page;
    await openMaysCard(c);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(KITE)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('This is a list you look after.', { exact: false })).toBeVisible();
    await expect(page.getByText(/Taken/)).toHaveCount(0);
    expect(await djibbPull(c.hush.token, joesClaims)).toEqual({ root: undefined, items: [] });
    await page.screenshot({ path: test.info().outputPath('joe-keeper-note.png') });

    await page.getByRole('button', { name: 'See what’s claimed' }).click();
    const confirm = page.getByRole('dialog', { name: 'See what’s claimed?' });
    const answered = page.waitForResponse(
        r => r.url() === `${stack().urls.hush}/api/exchange/see-claims` && r.request().method() === 'POST',
    );
    await confirm.getByRole('button', { name: 'Yes, show me' }).click();
    const res = await answered;
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ exchangeId, wishlistId: joesList, seesClaims: true });
    await expect(page.getByRole('button', { name: 'Taken (1)' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Taken (1)' }).click();
    await expect(page.getByRole('list', { name: 'Taken' }).getByText('Taken', { exact: true })).toBeVisible();
    expect((await hushClaims(joesList)).members[c.hush.accountId]).toBe('checker');
    await page.screenshot({ path: test.info().outputPath('joe-sees-taken-after-opt-in.png') });

    // Stop: the role goes, and the reconcile no longer names the Claims.
    await page.getByRole('button', { name: 'Stop seeing claims' }).click();
    await expect(page.getByText('This is a list you look after.', { exact: false })).toBeVisible();
    expect((await hushClaims(joesList)).members[c.hush.accountId]).toBeUndefined();
    expect((await reconcileAs(c)).visible.claims[joesList]).toBeUndefined();
});

test('May, who brought the list, can never opt in, though she admins it', async () => {
    const res = await b.page.request.post(`${stack().urls.hush}/api/exchange/see-claims`, {
        headers: { Authorization: `Bearer ${b.hush.token}` },
        data: { exchangeId, wishlistId: joesList, on: true },
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ error: 'giftee' });
    expect((await hushClaims(joesList)).members[b.hush.accountId]).toBeUndefined();
    expect(await djibbPull(b.hush.token, joesClaims)).toEqual({ root: undefined, items: [] });
    // Claims(W) itself records who it's for, for every Exchange to see.
    expect((await hushClaims(joesList)).description).toContain(`Giftee: ${b.hush.accountId}`);
});

test('Joe brings his own list to a second Exchange; back in the first, his opt-in is refused (giftee)', async () => {
    const page = c.page;
    await page.goto(`${stack().urls.hush}/exchanges`);
    await page.getByRole('button', { name: 'Start an exchange' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start an exchange' });
    await sheet.getByRole('textbox', { name: /^Name/ }).fill('Joe’s birthday');
    await sheet.getByLabel('Date', { exact: true }).fill('2027-05-01');
    await sheet.getByLabel('Your name', { exact: true }).fill('Joe');
    await sheet.getByRole('button', { name: 'Start it' }).click();
    await page.waitForURL(/\/exchanges\/[^/]+$/);
    const second = `l/${new URL(page.url()).pathname.split('/').pop()}`;
    await page.getByRole('button', { name: 'Add people' }).click();
    const add = page.getByRole('dialog', { name: 'Add people' });
    await add.getByLabel('Their name, as everyone here calls them').fill('Joe');
    await add.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(add.getByText('Added Joe. Add another?')).toBeVisible();
    await add.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'More for Joe' }).click();
    await page.getByRole('menuitem', { name: 'This is me' }).click();
    await expect(page.getByText('You’re Joe in this exchange.')).toBeVisible();

    const shared = await page.request.post(`${stack().urls.hush}/api/exchange/share`, {
        headers: { Authorization: `Bearer ${c.hush.token}` },
        data: { exchangeId: second, wishlistId: joesList },
    });
    expect(shared.status()).toBe(200);
    // The second Exchange recorded Joe as a giftee on the one Claims(W).
    expect((await hushClaims(joesList)).description).toContain(`Giftee: ${c.hush.accountId}`);

    // Back in the first, Joe admins the list and gives there: still refused.
    const res = await page.request.post(`${stack().urls.hush}/api/exchange/see-claims`, {
        headers: { Authorization: `Bearer ${c.hush.token}` },
        data: { exchangeId, wishlistId: joesList, on: true },
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ error: 'giftee' });
    expect((await hushClaims(joesList)).members[c.hush.accountId]).toBeUndefined();
    const view = await reconcileAs(c);
    expect(view.visible.claims[joesList]).toBeUndefined();
    expect(view.giftOf).toContain(joesList);
    // And the offer isn't shown on May's card any more.
    await openMaysCard(c);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(KITE)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'See what’s claimed' })).toHaveCount(0);
});

test('linking a list filed in a djibb.com Workspace is refused (in-workspace), and nothing changes', async () => {
    const workspaceId = await djibbWorkspaceId(b.hush);
    const filed = await djibbCreateList(b.hush, { name: 'Filed list', workspaceId });
    const res = await b.page.request.post(`${stack().urls.hush}/api/exchange/share`, {
        headers: { Authorization: `Bearer ${b.hush.token}` },
        data: { exchangeId, wishlistId: filed },
    });
    expect(res.status()).toBe(422);
    expect(await res.json()).toEqual({ error: 'in-workspace' });
    expect((await reconcileAs(b)).myList?.id).toBe(joesList);
});

test('My List never adopts a djibb.com "Wishlist" filed in a Workspace: it makes a fresh, unfiled one', async ({ browser }) => {
    const dana = await newAccount(browser, 'dana');
    accounts.push(dana);
    await dana.signInHush();
    const workspaceId = await djibbWorkspaceId(dana.hush);
    const filed = await djibbCreateList(dana.hush, { name: 'Wishlist', workspaceId });
    // Wait for the catalog to list it, so the search really sees it.
    await expect.poll(() => djibbCatalog(dana.hush), { timeout: 30_000 }).toContain(filed);

    const page = dana.page;
    await page.goto(`${stack().urls.hush}/my-list`);
    await expect(page.getByText('Your list is empty')).toBeVisible({ timeout: 30_000 });
    const mine = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), dana.hush.accountId);
    expect(mine).toMatch(/^l\//);
    expect(mine).not.toBe(filed);
    // djibb has it (pushed from this device), unfiled.
    await expect
        .poll(
            async () => {
                // Before this device's first push the list doesn't exist on
                // djibb yet and pull 404s; expect.poll doesn't retry a throw.
                const pulled = await djibbPull(dana.hush.token, mine).catch(e => {
                    if (e?.status === 404) return null;
                    throw e;
                });
                const root = pulled?.root;
                return root ? (root.workspace_id ?? null) : 'not there yet';
            },
            { timeout: 30_000 },
        )
        .toBeNull();
    // The filed one was left alone: not marked as Hush's.
    expect((await djibbPull(dana.hush.token, filed)).root?.description ?? '').not.toMatch(/Hush: wishlist/);
});

test('a Hush Wishlist that ended up in a workspace: My List offers a new one, copies the items, and leaves the old list', async ({ browser }) => {
    const eve = await newAccount(browser, 'eve');
    accounts.push(eve);
    await eve.signInHush();
    const workspaceId = await djibbWorkspaceId(eve.hush);
    const old = await djibbCreateList(eve.hush, {
        name: 'Wishlist',
        description: 'Kept by Hush.\n\nHush: wishlist',
        workspaceId,
    });
    const at = new Date().toISOString();
    await djibbPush(eve.hush, old, 'createListItem', {
        item: {
            type: 'item',
            id: `i/${'E'.repeat(21)}`,
            name: 'A green umbrella',
            description: 'Link: https://example.com/umbrella',
            parent_element_ref: old,
            references_entity_id: null,
            value: { target_value: 1, max_value: 1, value: 0, unit: '' },
            time_created: at,
            time_updated: at,
            time_deleted: null,
            version: 0,
        },
    });
    await expect.poll(() => djibbCatalog(eve.hush), { timeout: 30_000 }).toContain(old);

    const page = eve.page;
    await page.goto(`${stack().urls.hush}/my-list`);
    await expect(page.getByText('Your list is in a djibb.com workspace', { exact: false })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('list', { name: 'My List' }).getByText('A green umbrella')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('eve-filed-wishlist.png') });
    await page.getByRole('button', { name: 'Start a new Hush Wishlist' }).click();
    const confirm = page.getByRole('dialog', { name: 'Start a new Hush Wishlist?' });
    await confirm.getByRole('button', { name: 'Start it' }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByText('Your list is in a djibb.com workspace', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'My List' }).getByText('A green umbrella')).toBeVisible();

    const fresh = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), eve.hush.accountId);
    expect(fresh).toMatch(/^l\//);
    expect(fresh).not.toBe(old);
    await expect
        .poll(async () => {
            const { root, items } = await djibbPull(eve.hush.token, fresh);
            return root ? { filed: root.workspace_id ?? null, items: items.map(i => [i.name, i.description]) } : null;
        }, { timeout: 30_000 })
        .toEqual({ filed: null, items: [['A green umbrella', 'Link: https://example.com/umbrella']] });
    // The old list is still there on djibb.com, as it was.
    expect((await djibbPull(eve.hush.token, old)).items.map(i => i.name)).toEqual(['A green umbrella']);
});
