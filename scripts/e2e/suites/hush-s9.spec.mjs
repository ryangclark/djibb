// Hush S9 done-check (issue #137), end to end on the real stack: real djibb,
// the real Hush service, two real accounts in separate browsers.
// The pure twins are apps/hush/src/lib/claims/lock.test.js (the ✓ lock),
// giverView.test.js (`lockedView`, `givingView`) and
// apps/hush/src/lib/giving/givingList.test.js (the Giving List).
//
//   A = Ryan (the Organizer), whose list it is; B = Aunt May, a giver.
//
//   1. Ryan starts an *assigned* Exchange ("Draw names"), May joins, Ryan
//      shares a scarf, a mug and a lamp.
//   2. May claims the scarf: no ✓ and no "You're getting this" until she
//      holds Gifts and slides it up. Holding alone only peeks; M peeks while
//      held; Shift+M keeps it on. Leaving the Exchange locks it again.
//   3. May saves the mug as a Maybe from the claim sheet: it goes to her
//      own Giving List (marked `Hush: giving`, unfiled, only her), and never
//      into Claims(W). Ryan can't read her Giving List.
//   4. Giving tab: hidden until hold-and-slide; then Ryan's column in the
//      gift tracker's grid (issue #226), with the scarf, and the mug with a
//      "?". Prices are off until asked for. Leaving the tab locks it again.
//   5. Claiming the Maybe goes through the normal claim sheet on Ryan's
//      list (locked: it says nothing about Maybes; the request leaves the
//      URL, so a reload doesn't reopen it); then the mug is a claim on the
//      Giving tab and no longer a Maybe.
//      Before that, the gift tracker's stages (issue #226): the scarf's dial
//      moves it on with Undo, kept on May's own list and never in
//      Claims(W); the mug's asks her to claim it first.
//      Then the rest of the grid: off-list gifts, a person in no Exchange,
//      the order, narrowing to one Exchange, the board, and removing.
//   6. A planted Giving List (Ryan on it as admin) is left alone: the next
//      Maybe goes to a fresh, private one, which a fresh device finds.
import { test, expect } from '@playwright/test';
import { newAccount, djibbPull, djibbPush, djibbCatalog, closeAccounts } from '../lib/accounts.mjs';
import { hushClaims } from '../lib/hushRoster.mjs';
import { stack } from '../lib/stack.mjs';

test.describe.configure({ mode: 'serial' });

const EXCHANGE = 'S9 Secret Santa';
const SLOTS = ['Ryan', 'Aunt May'];
const SCARF = 'Ryan’s scarf';
const MUG = 'Ryan’s mug';
const LAMP = 'Ryan’s lamp';

/** @type {import('../lib/accounts.mjs').TestAccount[]} */
const accounts = [];
let org, b;
let exchangeId = '';
let wishlistId = '';
let givingId = '';

test.beforeAll(async ({ browser }) => {
    org = await newAccount(browser, 'organizer');
    b = await newAccount(browser, 'may');
    accounts.push(org, b);
});

test.afterAll(async () => {
    await closeAccounts(accounts);
});

const exchangePath = () => `/exchanges/${exchangeId.slice(2)}`;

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

async function addItem(page, name, price) {
    await page.getByRole('button', { name: 'Add an item' }).click();
    const sheet = page.getByRole('dialog', { name: 'Add an item' });
    await sheet.getByLabel('Name', { exact: true }).fill(name);
    if (price) await sheet.getByLabel('Price', { exact: true }).fill(price);
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('list', { name: 'My List' }).getByText(name)).toBeVisible();
}

async function openRyansList(page) {
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('link', { name: 'See Ryan’s list' }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    await expect(page.getByRole('heading', { name: 'Ryan' })).toBeVisible();
}

const lockSwitch = page => page.getByRole('switch', { name: 'Show your gifts' });
const itemRow = (page, name) => page.getByRole('listitem').filter({ hasText: name });

const giftsButton = page => page.locator('[data-gifts-button]');

/** Press the Gifts button and leave the mouse down; returns where. */
async function pressGifts(page) {
    await expect(giftsButton(page)).toBeVisible();
    const box = await giftsButton(page).boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    return at;
}

/** Hold Gifts and slide it up: kept on before the release, and after it. */
async function holdAndSlide(page) {
    const { x, y } = await pressGifts(page);
    await page.mouse.move(x, y - 45, { steps: 6 });
    await expect(giftsButton(page).locator('[data-look="on"]')).toBeVisible();
    await page.mouse.up();
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'true');
}

async function openTaken(page) {
    const fold = page.getByRole('button', { name: /^Taken \(\d+\)$/ });
    if ((await fold.count()) && (await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
}

/**
 * The item names on a List, as `account` reads it; `null` while it 404s
 * (a List just made in the browser reaches djibb a moment later).
 */
async function namesOn(account, listId) {
    try {
        return (await djibbPull(account.hush.token, listId)).items.map(i => i.name);
    } catch {
        return null;
    }
}

/** Claims(W)'s rows claiming the item named `name` (by snapshot). */
async function rowsFor(name) {
    return (await hushClaims(wishlistId)).items.filter(i => (i.description ?? '').includes(`Item: ${name}`));
}

test('Ryan starts an assigned Exchange, May joins, and Ryan shares three things', async () => {
    const page = org.page;
    await org.signInHush({ returnTo: '/exchanges' });
    await page.goto(`${stack().urls.hush}/exchanges`);
    await page.getByRole('button', { name: 'Start an exchange' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start an exchange' });
    await sheet.getByRole('textbox', { name: /^Name/ }).fill(EXCHANGE);
    await sheet.getByLabel('Date', { exact: true }).fill('2027-12-25');
    await sheet.getByLabel('Your name', { exact: true }).fill('Ryan');
    await sheet.getByRole('button', { name: 'More options' }).click();
    await sheet.getByLabel('Draw names (Secret Santa)').check();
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

    const link = await linkFor('Aunt May');
    await b.page.goto(link);
    await expect(b.page.getByText('You’re joining as Aunt May.')).toBeVisible();
    await b.page.getByRole('button', { name: 'Sign in to join' }).click();
    await b.page.waitForURL(u => u.pathname === '/sign-in');
    await b.signInHush();
    await b.page.getByRole('button', { name: 'Yes, I’m Aunt May' }).click();
    await b.page.waitForURL(u => u.pathname === exchangePath());

    await page.goto(`${stack().urls.hush}/my-list`);
    await addItem(page, SCARF, '$20');
    await addItem(page, MUG, '$15');
    await addItem(page, LAMP, '');
    wishlistId = await page.evaluate(acct => localStorage.getItem(`hush:wishlist:${acct}`), org.hush.accountId);
    await expect
        .poll(async () => (await djibbPull(org.hush.token, wishlistId)).items.length, { timeout: 30_000 })
        .toBe(3);
    await page.goto(`${stack().urls.hush}${exchangePath()}`);
    await page.getByRole('button', { name: 'Share my list' }).click();
    await expect(page.getByText('Your list is shared. Everyone here can see it.')).toBeVisible();
});

test('assigned: no ✓ shows until hold-and-slide; a hold only peeks; M and Shift+M', async () => {
    const page = b.page;
    await openRyansList(page);
    const list = page.getByRole('list', { name: 'Their list' });
    await expect(list.getByText(SCARF)).toBeVisible({ timeout: 30_000 });
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');

    await page.getByRole('button', { name: `Claim ${SCARF}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await rowsFor(SCARF)).length, { timeout: 30_000 }).toBe(1);

    // Locked: the scarf reads as anyone else sees it. Taken, nothing more.
    await openTaken(page);
    const scarf = itemRow(page, SCARF);
    await expect(scarf.getByText('Taken')).toBeVisible();
    await expect(page.getByText('You’re getting this')).toHaveCount(0);
    await expect(page.locator('[data-my-check]')).toHaveCount(0);

    // A quick tap is a flash, then the hint.
    await giftsButton(page).click();
    await expect(page.getByText('Hold to peek · slide up to keep on')).toBeVisible();
    await expect(page.locator('[data-my-check]')).toHaveCount(0);

    // Hold: a peek, gone on letting go. Sliding less than 40px is still a peek.
    const { x, y } = await pressGifts(page);
    await expect(scarf.getByText('You’re getting this')).toBeVisible();
    await page.mouse.move(x, y - 30, { steps: 4 });
    await expect(giftsButton(page).locator('[data-look="peek"]')).toBeVisible();
    await page.mouse.up();
    await expect(page.getByText('You’re getting this')).toHaveCount(0);

    // Leaving the window mid-press hides them, and the rest of that press
    // can't bring them back.
    await pressGifts(page);
    await expect(page.locator('[data-my-check]')).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.locator('[data-my-check]')).toHaveCount(0);
    await page.mouse.move(x, y - 45, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('[data-my-check]')).toHaveCount(0);

    // M held peeks; letting go hides.
    await page.keyboard.down('m');
    await expect(page.locator('[data-my-check]')).toHaveCount(1);
    await page.keyboard.up('m');
    await expect(page.locator('[data-my-check]')).toHaveCount(0);

    // A peek never sticks: leaving the window while M is held ends it,
    // even though the page never sees the key go up.
    await page.keyboard.down('m');
    await expect(page.locator('[data-my-check]')).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.locator('[data-my-check]')).toHaveCount(0);
    await page.keyboard.up('m');

    // Hold and slide up: kept on, with the ✓. One press hides them.
    await holdAndSlide(page);
    await expect(scarf.getByText('You’re getting this')).toBeVisible();
    await expect(page.locator('[data-my-check]')).toHaveCount(1);
    await giftsButton(page).click();
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('[data-my-check]')).toHaveCount(0);

    // Shift+M keeps it on, the plain switch turns it off.
    await page.keyboard.press('Shift+M');
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await lockSwitch(page).focus();
    await page.keyboard.press('Enter');
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('leaving the Exchange locks it again', async () => {
    const page = b.page;
    await holdAndSlide(page);
    await expect(page.locator('[data-my-check]')).toHaveCount(1);
    // Within the Exchange, it stays on.
    await page.getByRole('link', { name: 'Back to the exchange' }).click();
    await page.waitForURL(u => u.pathname === exchangePath());
    await page.getByRole('link', { name: 'See Ryan’s list' }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(LAMP)).toBeVisible({ timeout: 30_000 });
    await openTaken(page);
    await expect(page.locator('[data-my-check]')).toHaveCount(1, { timeout: 30_000 });
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'true');
    // Out of it (another tab), and back: locked.
    await page.getByRole('link', { name: 'My List' }).click();
    await page.waitForURL(u => u.pathname === '/my-list');
    // No lock on this screen, so no button beside the tabs.
    await expect(giftsButton(page)).toHaveCount(0);
    await page.goBack();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(LAMP)).toBeVisible({ timeout: 30_000 });
    await openTaken(page);
    await expect(itemRow(page, SCARF).getByText('Taken')).toBeVisible({ timeout: 30_000 });
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('[data-my-check]')).toHaveCount(0);
});

/** Hush goes to the background (another app, the phone locked) and back. */
async function switchAppsAndBack(page) {
    await page.evaluate(() => {
        for (const state of ['hidden', 'visible']) {
            Object.defineProperty(document, 'hidden', { configurable: true, value: state === 'hidden' });
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
            document.dispatchEvent(new Event('visibilitychange'));
        }
        delete document.hidden;
        delete document.visibilityState;
    });
}

test('kept on, then the phone put down on the Exchange’s own page: the next list opens locked', async () => {
    const page = b.page;
    const back = async () => {
        await page.getByRole('link', { name: 'Back to the exchange' }).click();
        await page.waitForURL(u => u.pathname === exchangePath());
        // Still in the Exchange, but with no lock on this screen.
        await expect(page.getByRole('link', { name: 'See Ryan’s list' })).toBeVisible();
        await expect(giftsButton(page)).toHaveCount(0);
    };
    const reopenLocked = async () => {
        await page.getByRole('link', { name: 'See Ryan’s list' }).click();
        await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
        await expect(page.getByRole('list', { name: 'Their list' }).getByText(LAMP)).toBeVisible({ timeout: 30_000 });
        await openTaken(page);
        await expect(itemRow(page, SCARF).getByText('Taken')).toBeVisible({ timeout: 30_000 });
        await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');
        await expect(page.locator('[data-my-check]')).toHaveCount(0);
    };

    await holdAndSlide(page);
    await back();
    await switchAppsAndBack(page);
    await reopenLocked();

    // The same for a few minutes idle there.
    await page.clock.install();
    await holdAndSlide(page);
    await back();
    await page.clock.fastForward('03:01');
    await page.clock.resume();
    await reopenLocked();
});

test('by touch: tap, hold, slide, a cancelled press, a second finger, switching apps', async () => {
    const page = b.page;
    const checks = page.locator('[data-my-check]');
    const box = await giftsButton(page).boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...points) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });

    await touch('touchStart', [x, y]);
    await touch('touchEnd');
    await expect(page.getByText('Hold to peek · slide up to keep on')).toBeVisible();
    await expect(checks).toHaveCount(0);

    // The system takes the touch over (a notification, a gesture).
    await touch('touchStart', [x, y]);
    await expect(checks).toHaveCount(1);
    await touch('touchCancel');
    await expect(checks).toHaveCount(0);

    // A second finger sliding up doesn't keep them on, or outlast the first.
    await touch('touchStart', [x, y]);
    await touch('touchStart', [x, y], [x + 8, y]);
    await touch('touchMove', [x, y], [x + 8, y - 45]);
    await expect(giftsButton(page).locator('[data-look="peek"]')).toBeVisible();
    await touch('touchEnd');
    await expect(checks).toHaveCount(0);

    // Switching apps mid-press ends it, and the rest of the press is dead.
    await touch('touchStart', [x, y]);
    await expect(checks).toHaveCount(1);
    await switchAppsAndBack(page);
    await expect(checks).toHaveCount(0);
    await touch('touchMove', [x, y - 45]);
    await touch('touchEnd');
    await expect(checks).toHaveCount(0);

    // Kept on by a slide, then hidden by switching apps.
    await touch('touchStart', [x, y]);
    await touch('touchMove', [x, y - 45]);
    await touch('touchEnd');
    await expect(checks).toHaveCount(1);
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await switchAppsAndBack(page);
    await expect(checks).toHaveCount(0);
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await cdp.detach();
});

test('a Maybe goes to May’s own Giving List and never into Claims(W)', async () => {
    const page = b.page;
    const before = (await hushClaims(wishlistId)).items.map(i => i.id).sort();
    await page.getByRole('button', { name: `Claim ${MUG}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: 'Not sure yet? Save as a Maybe' }).click();
    await expect(sheet).toBeHidden();
    // Locked, the Undo toast doesn't name the item.
    await expect(page.getByRole('status').filter({ hasText: 'Done.' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: MUG })).toHaveCount(0);

    givingId = await page.evaluate(acct => localStorage.getItem(`hush:giving:${acct}`), b.hush.accountId);
    expect(givingId).toMatch(/^l\//);
    await expect
        .poll(async () => (await namesOn(b, givingId)), { timeout: 30_000 })
        .toEqual([MUG]);
    const { root } = await djibbPull(b.hush.token, givingId);
    expect(root.description).toMatch(/^Hush: giving$/m);
    expect(root.workspace_id ?? null).toBe(null);
    expect(Object.keys(root.authorization_rules?.authorized_accounts ?? {})).toEqual([b.hush.accountId]);
    await expect.poll(async () => djibbCatalog(b.hush), { timeout: 30_000 }).toContain(givingId);

    // Claims(W) is untouched: the mug is still wanted, for everyone.
    expect((await hushClaims(wishlistId)).items.map(i => i.id).sort()).toEqual(before);
    expect(await rowsFor(MUG)).toEqual([]);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(MUG)).toBeVisible();

    // The giftee can't read it at all.
    const ryanReads = await djibbPull(org.hush.token, givingId).catch(() => ({ root: undefined, items: [] }));
    expect(ryanReads.root).toBeUndefined();
    expect(ryanReads.items).toEqual([]);

    // Locked, the claim sheet doesn't say so: it reads the same for any item.
    await page.getByRole('button', { name: `Claim ${MUG}` }).click();
    await expect(sheet.getByText(/Your claims are hidden right now.*hold Gifts.*to check/s)).toBeVisible();
    await expect(sheet.getByText('It’s one of your Maybes.')).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Not sure yet? Save as a Maybe' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    // Nor for the scarf she's already getting.
    await openTaken(page);
    await page.getByRole('button', { name: `Claim ${SCARF}` }).click();
    await expect(sheet.getByText(/already getting/)).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Claim', exact: true })).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();

    // Unlocked, it does.
    await page.keyboard.press('Shift+M');
    await page.getByRole('button', { name: `Claim ${MUG}` }).click();
    await expect(sheet.getByText('It’s one of your Maybes.')).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await page.keyboard.press('Shift+M');
    await expect(lockSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('Giving: hidden until hold-and-slide, grouped by person with a total, and locks again on leaving', async () => {
    const page = b.page;
    await page.getByRole('link', { name: 'Giving' }).click();
    await page.waitForURL(u => u.pathname === '/giving');
    await expect(page.getByText('Your gifts are hidden')).toBeVisible();
    await expect(page.getByText(SCARF)).toHaveCount(0);
    await expect(page.getByText(MUG)).toHaveCount(0);

    await holdAndSlide(page);
    const ryan = page.getByRole('list', { name: 'Giving to Ryan' });
    await expect(ryan.getByText(SCARF)).toBeVisible({ timeout: 30_000 });
    await expect(ryan.getByText(`${MUG}?`)).toBeVisible();
    // Prices only when asked for; a Maybe isn't in the total.
    await expect(page.getByText('$')).toHaveCount(0);
    await fromMenu(page, 'menuitemcheckbox', 'Prices');
    await expect(ryan.getByText('~$15')).toBeVisible();
    await expect(column(page, 'Ryan').getByText('~$20')).toHaveCount(2);
    await fromMenu(page, 'menuitemcheckbox', 'Prices');
    await expect(page.getByText('$')).toHaveCount(0);

    await page.getByRole('link', { name: 'My List' }).click();
    await page.waitForURL(u => u.pathname === '/my-list');
    await page.getByRole('link', { name: 'Giving' }).click();
    await page.waitForURL(u => u.pathname === '/giving');
    await expect(page.getByText('Your gifts are hidden')).toBeVisible();
    await expect(page.getByText(SCARF)).toHaveCount(0);
});

const column = (page, name) => page.getByRole('region', { name: `For ${name}`, exact: true });

/** Pick something from the grid's one menu. */
async function fromMenu(page, role, name) {
    await page.getByRole('button', { name: 'View and options' }).click();
    await page.getByRole(role, { name, exact: true }).click();
}

/** A row of May's Giving List, by the claim it keeps the stage of. */
async function stageRows() {
    const { items } = await djibbPull(b.hush.token, givingId);
    return items
        .filter(i => /^Claim: /m.test(i.description ?? ''))
        .map(i => [i.name, /^Stage: (.*)$/m.exec(i.description)?.[1] ?? null]);
}

test('a stage dial moves a claim on, with Undo, on May’s own list only (#226)', async () => {
    const page = b.page;
    await holdAndSlide(page);
    const ryan = page.getByRole('list', { name: 'Giving to Ryan' });
    const [before] = await rowsFor(SCARF);
    await ryan.getByRole('button', { name: `${SCARF}: Planned. Move to Bought` }).click();
    await expect(ryan.getByRole('button', { name: `${SCARF}: Bought. Move to Arrived` })).toBeVisible();
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual([[SCARF, 'bought']]);

    // Three quick taps land in order; at Given it stays put, ticked.
    await ryan.getByRole('button', { name: /Move to Arrived$/ }).click();
    await ryan.getByRole('button', { name: /Move to Wrapped$/ }).click();
    await ryan.getByRole('button', { name: /Move to Given$/ }).click();
    await expect(ryan.getByRole('button', { name: `${SCARF}: Given. Move to Planned` })).toBeVisible();
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual([[SCARF, 'given']]);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(ryan.getByRole('button', { name: `${SCARF}: Wrapped. Move to Given` })).toBeVisible();
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual([[SCARF, 'wrapped']]);

    // It survives a reload, and the claim other givers see hasn't changed.
    await page.reload();
    await holdAndSlide(page);
    await expect(ryan.getByRole('button', { name: `${SCARF}: Wrapped. Move to Given` })).toBeEnabled({ timeout: 30_000 });
    const [after] = await rowsFor(SCARF);
    expect([after.id, after.value, after.description]).toEqual([before.id, before.value, before.description]);

    // Offline it isn't written: it says so, and the dial goes back.
    await page.context().setOffline(true);
    await ryan.getByRole('button', { name: `${SCARF}: Wrapped. Move to Given` }).click();
    await expect(page.getByText('Couldn’t save that. Check your connection and try again.')).toBeVisible();
    await expect(ryan.getByRole('button', { name: `${SCARF}: Wrapped. Move to Given` })).toBeVisible();
    await page.context().setOffline(false);
    expect(await stageRows()).toEqual([[SCARF, 'wrapped']]);
});

test('a stage survives leaving at once, and its row being archived on djibb.com (#226)', async () => {
    const page = b.page;
    const ryan = page.getByRole('list', { name: 'Giving to Ryan' });
    const dial = (now, next) => ryan.getByRole('button', { name: `${SCARF}: ${now}. Move to ${next}` });
    const reopen = async () => {
        await page.goto(`${stack().urls.hush}/giving`);
        await holdAndSlide(page);
    };

    // Archived on djibb.com, the stage is forgotten; a tap brings the row back.
    const row = (await djibbPull(b.hush.token, givingId)).items.find(i => /^Claim: /m.test(i.description ?? ''));
    await djibbPush(b.hush, givingId, 'archiveListItem', { id: row.id });
    await reopen();
    await expect(dial('Planned', 'Bought')).toBeEnabled({ timeout: 30_000 });
    await dial('Planned', 'Bought').click();
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual([[SCARF, 'bought']]);

    // The privacy check held up, and the tab left before it answers.
    let letGo;
    const held = new Promise(resolve => (letGo = resolve));
    const url = u => u.href.includes(givingId.slice(2)) && u.pathname.endsWith('/pull');
    await page.route(url, async route => {
        await held;
        await route.continue();
    });
    await dial('Bought', 'Arrived').click();
    await page.getByRole('link', { name: 'My List' }).click();
    await page.waitForURL(u => u.pathname === '/my-list');
    expect(await stageRows()).toEqual([[SCARF, 'bought']]);
    letGo();
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual([[SCARF, 'arrived']]);
    await page.unroute(url);

    await reopen();
    await dial('Arrived', 'Wrapped').click({ timeout: 30_000 });
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual([[SCARF, 'wrapped']]);
});

test('moving a Maybe to Bought asks to claim it first; Undo takes back both (#226)', async () => {
    const page = b.page;
    const askForMug = async () => {
        await page.goto(`${stack().urls.hush}/giving`);
        await holdAndSlide(page);
        await page
            .getByRole('list', { name: 'Giving to Ryan' })
            .getByRole('link', { name: `${MUG}: a Maybe. Claim it and mark it Bought` })
            .click({ timeout: 30_000 });
        await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
        await expect(sheet.getByText(/Marking it Bought claims it too/)).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => new URL(page.url()).search).toBe('');
    };
    const sheet = page.getByRole('dialog', { name: 'Claim it' });

    // Closing the sheet changes nothing.
    await askForMug();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    expect(await rowsFor(MUG)).toEqual([]);
    expect(await stageRows()).toEqual([[SCARF, 'wrapped']]);

    // The stage can't be saved: the claim stands, it says so, and Undo is still there.
    await askForMug();
    const giving = u => u.href.includes(givingId.slice(2));
    await page.route(giving, route => route.abort());
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText('Claimed, but couldn’t save its stage.')).toBeVisible();
    await expect.poll(async () => (await rowsFor(MUG)).map(r => r.value.value), { timeout: 30_000 }).toEqual([1]);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await rowsFor(MUG)).map(r => r.value.value), { timeout: 30_000 }).toEqual([0]);
    await page.unroute(giving);

    await askForMug();
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await rowsFor(MUG)).map(r => r.value.value), { timeout: 30_000 }).toEqual([1]);
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual(expect.arrayContaining([[MUG, 'bought']]));

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await rowsFor(MUG)).map(r => r.value.value), { timeout: 30_000 }).toEqual([0]);
    await expect.poll(stageRows, { timeout: 30_000 }).toEqual(expect.arrayContaining([[MUG, null]]));

    await page.getByRole('link', { name: 'Giving' }).click();
    await page.waitForURL(u => u.pathname === '/giving');
});

test('claiming a Maybe goes through the normal claim sheet; then it’s a claim, not a Maybe', async () => {
    const page = b.page;
    await holdAndSlide(page);
    await page.getByRole('button', { name: `${MUG}?` }).click();
    await page.getByRole('dialog', { name: `${MUG}?` }).getByRole('link', { name: `Claim ${MUG}` }).click();
    await page.waitForURL(u => u.pathname.startsWith(`${exchangePath()}/people/`));
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    // The normal sheet, for the mug; locked here (assigned), so it says nothing about Maybes.
    await expect(sheet.getByText(MUG)).toBeVisible({ timeout: 30_000 });
    await expect(sheet.getByText(/Your claims are hidden right now/)).toBeVisible();
    // The request is gone from the URL at once: Back or a reload won't replay it.
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await sheet.getByRole('button', { name: 'Claim', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await rowsFor(MUG)).map(r => r.value.value), { timeout: 30_000 }).toEqual([1]);
    await page.reload();
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(LAMP)).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    await expect(sheet).toHaveCount(0);

    await page.getByRole('link', { name: 'Giving' }).click();
    await page.waitForURL(u => u.pathname === '/giving');
    await holdAndSlide(page);
    const ryan = page.getByRole('list', { name: 'Giving to Ryan' });
    await expect(ryan.getByText(MUG)).toBeVisible({ timeout: 30_000 });
    await expect(ryan.getByText(SCARF)).toBeVisible();
    await expect(ryan.getByText(`${MUG}?`)).toHaveCount(0);
    // The Maybe's row stays on her own list, beside the two stages (#226).
    expect((await namesOn(b, givingId)).sort()).toEqual([MUG, MUG, SCARF]);
});

/** May's off-list gifts and people, as djibb has them. */
async function trackerRows() {
    const { items } = await djibbPull(b.hush.token, givingId);
    return items
        .filter(i => /^(Person: |Kind: person)/m.test(i.description ?? ''))
        .map(i => `${i.name}${/^Kind: person/m.test(i.description) ? ' (person)' : ''} ${/^Stage: (.*)$/m.exec(i.description)?.[1] ?? '-'}`)
        .sort();
}
/** Whether May's browser still holds work for her Giving List that djibb hasn't taken. */
const unsent = page =>
    page.evaluate(id => Object.keys(localStorage).some(k => k.includes('unflushed') && k.includes(id)), givingId);
const columnNames = page => page.getByRole('region', { name: /^For / }).evaluateAll(els => els.map(e => e.getAttribute('aria-label').slice(4)));

test('the grid: off-list gifts, and a person in no Exchange (#226)', async () => {
    const page = b.page;
    // One after another, on the same line; "?" is not sure yet.
    await column(page, 'Ryan').getByRole('button', { name: 'Add a gift for Ryan' }).click();
    const sheet = page.getByRole('dialog', { name: 'For Ryan' });
    await page.keyboard.type('Socks');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Hat?');
    await page.keyboard.press('Enter');
    await expect(sheet.getByText('Added “Hat?”')).toBeVisible();
    await sheet.getByRole('button', { name: 'Done' }).click();
    const ryan = page.getByRole('list', { name: 'Giving to Ryan' });
    await expect(ryan.getByRole('listitem')).toContainText([SCARF, MUG, 'Socks', 'Hat?']);
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(['Hat -', 'Socks planned']);
    // Nothing off-list reaches Claims(W).
    expect(JSON.stringify((await hushClaims(wishlistId)).items)).not.toMatch(/Socks|Hat/);

    // One tap makes a plan of it; Undo puts the "?" back.
    await ryan.getByRole('button', { name: 'Hat: not sure yet. Plan it' }).click();
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(['Hat planned', 'Socks planned']);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(ryan.getByText('Hat?')).toBeVisible();
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(['Hat -', 'Socks planned']);

    // Someone in no Exchange: added, then ready to type.
    await fromMenu(page, 'menuitem', 'Add a person');
    await page.getByRole('dialog', { name: 'Add a person' }).getByLabel('Name').fill('Robin');
    await page.keyboard.press('Enter');
    const robin = page.getByRole('dialog', { name: 'For Robin' });
    await expect(robin).toBeVisible();
    await page.keyboard.type('Coffee set');
    await page.keyboard.press('Enter');
    await expect(robin.getByText('Added “Coffee set”')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(column(page, 'Robin').getByText('Coffee set')).toBeVisible();
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(['Coffee set planned', 'Hat -', 'Robin (person) -', 'Socks planned']);

    // Typed just as the network goes, with the last one still on its way:
    // both are kept, and sent once it's back.
    // (Only djibb is cut off: Vite reloads the page when it's back online.)
    const djibb = u => u.href.includes(givingId.slice(2));
    const push = u => djibb(u) && u.pathname.endsWith('/push');
    const cutOff = () => page.route(djibb, route => route.abort());
    const backOnline = () => page.unroute(djibb);
    await page.route(push, route => route.abort());
    await column(page, 'Robin').getByRole('button', { name: 'Add a gift for Robin' }).click();
    await page.keyboard.type('Tea');
    await page.keyboard.press('Enter');
    await expect.poll(() => unsent(page)).toBe(true);
    await cutOff();
    await page.keyboard.type('Cake');
    await page.keyboard.press('Enter');
    await expect(robin.getByText('Added “Cake”')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.unroute(push);
    await backOnline();
    await expect
        .poll(trackerRows, { timeout: 30_000 })
        .toEqual(['Cake planned', 'Coffee set planned', 'Hat -', 'Robin (person) -', 'Socks planned', 'Tea planned']);

    // Offline with nothing on its way: it names each one, to try again.
    await expect.poll(() => unsent(page), { timeout: 30_000 }).toBe(false);
    await cutOff();
    await column(page, 'Robin').getByRole('button', { name: 'Add a gift for Robin' }).click();
    for (const name of ['Lost', 'Found?']) {
        await page.keyboard.type(name);
        await page.keyboard.press('Enter');
    }
    await expect(robin.getByRole('alert')).toContainText('“Lost”, “Found?”');
    expect(await trackerRows()).not.toContain('Lost planned');
    await backOnline();
    await robin.getByRole('button', { name: 'Try again' }).click();
    await expect(robin.getByRole('alert')).toHaveCount(0);
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(expect.arrayContaining(['Found -', 'Lost planned']));
    await page.keyboard.press('Escape');

    // A stage picked in a gift's sheet closes it, so Undo is in reach.
    await page.getByRole('button', { name: 'Lost', exact: true }).click();
    await page.getByRole('dialog', { name: 'Lost' }).getByRole('button', { name: 'Wrapped' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(trackerRows, { timeout: 30_000 }).toContain('Lost wrapped');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(trackerRows, { timeout: 30_000 }).toContain('Lost planned');
});

test('the grid: my own order, one Exchange, and by stage (#226)', async () => {
    const page = b.page;
    expect(await columnNames(page)).toEqual(['Robin', 'Ryan']);
    await fromMenu(page, 'menuitem', 'Reorder');
    const order = page.getByRole('dialog', { name: 'Your order' });
    await order.getByRole('button', { name: 'Move Robin down' }).click();
    await order.getByRole('button', { name: 'Close' }).click();
    await expect.poll(() => columnNames(page)).toEqual(['Ryan', 'Robin']);
    await expect
        .poll(async () => {
            const { root, items } = await djibbPull(b.hush.token, givingId);
            const people = new Map(items.filter(i => /^Kind: person/m.test(i.description ?? '')).map(i => [i.id, i.name]));
            return root.child_element_refs.flatMap(id => people.get(id) ?? []);
        }, { timeout: 30_000 })
        .toEqual(['Ryan', 'Robin']);

    // The countdown narrows it to one Exchange, and back.
    await page.getByRole('button', { name: new RegExp(`^${EXCHANGE}`) }).click();
    await page.getByRole('menuitemradio', { name: new RegExp(`^${EXCHANGE}`) }).click();
    await expect.poll(() => columnNames(page)).toEqual(['Ryan']);
    await page.getByRole('button', { name: new RegExp(`^${EXCHANGE}`) }).click();
    await page.getByRole('menuitemradio', { name: 'Every exchange' }).click();
    await expect.poll(() => columnNames(page)).toEqual(['Ryan', 'Robin']);

    // By stage, the same gifts; an arrow moves one on.
    await fromMenu(page, 'menuitemradio', 'By stage');
    const lane = name => page.getByRole('list', { name, exact: true });
    await expect(lane('Not sure').getByRole('listitem')).toHaveCount(2);
    await expect(lane('Wrapped').getByText(SCARF)).toBeVisible();
    await lane('Planned').getByRole('button', { name: 'Move Socks to Bought' }).click();
    await expect(lane('Bought').getByText('Socks')).toBeVisible();
    await expect.poll(trackerRows, { timeout: 30_000 }).toContain('Socks bought');
    await fromMenu(page, 'menuitemradio', 'Everyone');

    // It's all there after a reload, in that order, hidden to start.
    await page.reload();
    await expect(page.getByText('Your gifts are hidden')).toBeVisible();
    await page.getByRole('button', { name: 'View and options' }).click();
    for (const name of ['Reorder', 'Add a person']) await expect(page.getByRole('menuitem', { name })).toBeDisabled();
    await expect(page.getByRole('menuitemcheckbox', { name: 'Prices' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await holdAndSlide(page);
    await expect.poll(() => columnNames(page), { timeout: 30_000 }).toEqual(['Ryan', 'Robin']);

    // Hiding the gifts closes an open one for good.
    await page.getByRole('button', { name: 'Coffee set', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Coffee set' })).toBeVisible();
    await switchAppsAndBack(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await holdAndSlide(page);
    await expect(column(page, 'Robin')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the grid: removing a gift, or a person with their gifts, and Undo (#226)', async () => {
    const page = b.page;
    await page.getByRole('button', { name: 'Hat?', exact: true }).click();
    await page.getByRole('dialog', { name: 'Hat?' }).getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Removed “Hat”.')).toBeVisible();
    await expect.poll(trackerRows, { timeout: 30_000 }).not.toContain('Hat -');

    await column(page, 'Robin').getByRole('button', { name: 'Robin', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Robin' }).click();
    await expect(column(page, 'Robin')).toHaveCount(0);
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(['Ryan (person) -', 'Socks bought']);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(column(page, 'Robin').getByText('Coffee set')).toBeVisible({ timeout: 30_000 });

    // Gone for good, so the rest of the suite counts what it always did.
    await column(page, 'Robin').getByRole('button', { name: 'Robin', exact: true }).click();
    await page.getByRole('button', { name: 'Remove Robin' }).click();
    await page.getByRole('button', { name: 'Socks', exact: true }).click();
    await page.getByRole('dialog', { name: 'Socks' }).getByRole('button', { name: 'Remove' }).click();
    await expect.poll(trackerRows, { timeout: 30_000 }).toEqual(['Ryan (person) -']);
});

// A planted Giving List. djibb's transferOwnership needs no consent: Ryan
// could make a marked "Giving" List, add May, hand it to her and stay on as
// admin. That transfer can't be driven here (djibb refuses it from a bearer
// credential, which is all these accounts hold), so this builds the same end
// state directly: May's marked, owned Giving List with Ryan on it as admin.
// Hush must stop using it, never write another Maybe there, and start a
// fresh, private one; nothing is deleted.
test('a Giving List someone else is on is left alone: the next Maybe goes to a fresh, private one', async () => {
    const page = b.page;
    await djibbPush(b.hush, givingId, 'changeMemberRole', {
        listId: givingId,
        targetAccountId: org.hush.accountId,
        role: 'admin',
        expectedRole: null,
    });
    await expect
        .poll(async () => (await namesOn(org, givingId))?.sort(), { timeout: 30_000 })
        .toEqual([MUG, MUG, 'Ryan', SCARF].sort());

    await openRyansList(page);
    await expect(page.getByRole('list', { name: 'Their list' }).getByText(LAMP)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: `Claim ${LAMP}` }).click();
    const sheet = page.getByRole('dialog', { name: 'Claim it' });
    await sheet.getByRole('button', { name: 'Not sure yet? Save as a Maybe' }).click();
    await expect(sheet).toBeHidden();

    const fresh = await page.evaluate(acct => localStorage.getItem(`hush:giving:${acct}`), b.hush.accountId);
    expect(fresh).toMatch(/^l\//);
    expect(fresh).not.toBe(givingId);
    await expect
        .poll(async () => (await namesOn(b, fresh)), { timeout: 30_000 })
        .toEqual([LAMP]);
    const { root } = await djibbPull(b.hush.token, fresh);
    expect(Object.keys(root.authorization_rules?.authorized_accounts ?? {})).toEqual([b.hush.accountId]);

    // Ryan sees nothing new on the one he's on, and can't read the fresh one.
    expect((await namesOn(org, givingId)).sort()).toEqual([MUG, MUG, 'Ryan', SCARF].sort());
    const ryanReads = await djibbPull(org.hush.token, fresh).catch(() => ({ root: undefined, items: [] }));
    expect(ryanReads.root).toBeUndefined();
    expect(ryanReads.items).toEqual([]);

    // A fresh device (nothing remembered) finds the private one, never the planted one.
    await page.evaluate(acct => localStorage.removeItem(`hush:giving:${acct}`), b.hush.accountId);
    await page.goto(`${stack().urls.hush}/giving`);
    await holdAndSlide(page);
    await expect(page.getByRole('list', { name: 'Giving to Ryan' }).getByText(`${LAMP}?`)).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(acct => localStorage.getItem(`hush:giving:${acct}`), b.hush.accountId)).toBe(fresh);
});
