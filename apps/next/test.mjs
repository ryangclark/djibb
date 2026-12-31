import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { chromium } from '@playwright/test';
import { host } from './server.mjs';

test('paired screens, stale writes, nested Markdown, undo and restart', async t => {
    const dir = mkdtempSync(tmpdir() + '/next-');
    const file = dir + '/state.json';
    let server;
    t.after(() => {
        server?.close();
        rmSync(dir, { recursive: true });
    });
    async function start() {
        server = host(file).listen(0, '127.0.0.1');
        await once(server, 'listening');
        return 'http://127.0.0.1:' + server.address().port;
    }
    const url = await start();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const a = await browser.newPage({ viewport: { width: 740, height: 710 } });
    const b = await browser.newPage({ viewport: { width: 368, height: 448 } });
    for (const page of [a,b]) {
        page.setDefaultTimeout(4000);
        await page.goto(url);
        await page.getByText('Pack the mugs').waitFor();
    }
    assert.deepEqual(await b.locator('article').boundingBox(), {x:0,y:0,width:368,height:448});
    for (const selector of ['#title', '#path', 'h1', '#count', '#done', '#left']) {
        const label = await b.locator(selector).evaluate(el => ({
            size: parseFloat(getComputedStyle(el).fontSize),
            fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
        }));
        assert.ok(label.size >= 18 && label.fits, selector);
    }
    if (process.env.NEXT_SCREENSHOT) await a.screenshot({ path: process.env.NEXT_SCREENSHOT });
    const {revision} = await (await fetch(url + '/view')).json();
    await b.getByLabel('Increase').click();
    await a.getByText('2 / 4 mugs').waitFor();
    const stale = await fetch(url + '/view', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision,action:'done'})});
    assert.equal(stale.status,409);
    await a.locator('#done').click();
    await b.getByText('Grab the cocoa').waitFor();
    await a.locator('[data-action=undo]').click();
    await b.getByText('2 / 4 mugs').waitFor();
    await a.locator('#edit').click();
    await a.locator('textarea').fill('# Morning\n## Kitchen\n### Coffee\n- [ ] Grind beans\n- [ ] Pour — 1.5/2 cups');
    await a.locator('#save').click();
    await b.getByText('Kitchen / Coffee').waitFor();
    await b.locator('#done').click();
    await a.getByText('1.5 / 2 cups').waitFor();
    await a.getByLabel('Increase').click();
    await b.getByText('All done').waitFor();
    await b.locator('#done').click();
    await a.getByText('1.5 / 2 cups').waitFor();
    await browser.close();
    server.close();
    const saved = await (await fetch(await start() + '/view')).json();
    assert.equal(saved.item.quantity.value,1.5);
    assert.equal(saved.remaining,1);
});
