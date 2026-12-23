// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent, WRITE_TOKEN } = require('./e2e-helpers');
const writeHeaders = { 'X-NextDash-Token': WRITE_TOKEN };

/**
 * Config → Structure → Pages works from the page list the tab loaded.
 *
 * A page made on another device since was not in it: Add page and Duplicate
 * handed out that page's id again, and a duplicate with its bookmarks wrote
 * them over that page's -- gone, and not in the trash. And every save sent
 * the whole stale list, so a rename made on the other device was put back by
 * the next reorder here.
 */

async function pagesTab(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 20_000 });
    await page.evaluate(() => {
        const c = window.dashboardInstance.config;
        c.ptTab = 'pages';
        return c.openConfigView('structure');
    });
    await expect(page.locator('[data-page-duplicate]').first()).toBeVisible({ timeout: 10_000 });
}

/*
 * What another device does: talk to the server from outside this tab, so
 * nothing in the tab hears of it.
 */
async function pagesElsewhere(page) {
    return (await page.request.get('/api/pages')).json();
}

async function savePagesElsewhere(page, pages) {
    const res = await page.request.post('/api/pages', { data: pages, headers: writeHeaders });
    expect(res.ok()).toBe(true);
}

async function addPageElsewhere(page, name, url) {
    const pages = await pagesElsewhere(page);
    const id = pages.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0) + 1;
    await savePagesElsewhere(page, [...pages, { id, name }]);
    const res = await page.request.post('/api/bookmarks/add', {
        headers: writeHeaders,
        data: { page: id, bookmark: { name: 'Phone link', url, category: 'others' } },
    });
    expect(res.ok()).toBe(true);
    return id;
}

async function confirmDialog(page, label) {
    const button = page.locator('#config-confirm-modal button, #app-modal.show button').filter({ hasText: label }).last();
    await expect(button).toBeVisible({ timeout: 5_000 });
    await button.click();
}

const serverPages = (page) => page.evaluate(async () =>
    (await (await fetch('/api/pages', { cache: 'no-store' })).json()).map((p) => ({ id: Number(p.id), name: p.name })));

test.describe('the pages list in config', () => {
    test('a duplicate does not land on a page made elsewhere', async ({ page }) => {
        await pagesTab(page);
        const sourceId = await page.evaluate(() => Number(window.dashboardInstance.pages[0].id));

        const phoneId = await addPageElsewhere(page, 'Made on the phone', 'https://phone-only.example/');
        // This tab has not heard of it.
        expect(await page.evaluate((id) => window.dashboardInstance.pages.some((p) => Number(p.id) === id), phoneId)).toBe(false);

        await page.locator(`[data-page-duplicate="${sourceId}"]`).click();
        await confirmDialog(page, /duplicate/i);
        await confirmDialog(page, /with bookmarks/i);

        // The copy exists; then nothing more is coming.
        await expect.poll(async () => (await serverPages(page)).some((p) => /copy/i.test(p.name)), { timeout: 10_000 })
            .toBe(true);
        // A check that nothing more happens: a later write that lands on the
        // phone's page has no state to wait for, only time to show up in.
        await page.waitForTimeout(1000);
        const after = await serverPages(page);
        expect(after.find((p) => p.id === phoneId)?.name).toBe('Made on the phone');
        const phoneRows = await page.evaluate(async (id) =>
            (await (await fetch(`/api/bookmarks?page=${id}`)).json()).map((b) => b.url), phoneId);
        expect(phoneRows).toEqual(['https://phone-only.example/']);
        expect(after.some((p) => p.id > phoneId && /copy/i.test(p.name))).toBe(true);
    });

    test('a rename made elsewhere survives a reorder here', async ({ page }) => {
        await pagesTab(page);
        // Two pages to swap, at least.
        if (await page.evaluate(() => window.dashboardInstance.pages.length) < 2) {
            await page.evaluate(() => window.dashboardInstance.config.addPage());
            await page.waitForFunction(() => window.dashboardInstance.pages.length >= 2);
        }
        const [first, second] = await page.evaluate(() => window.dashboardInstance.pages.slice(0, 2).map((p) => Number(p.id)));

        const current = await pagesElsewhere(page);
        await savePagesElsewhere(page, current.map((p) => (Number(p.id) === second ? { ...p, name: 'Renamed on the phone' } : p)));

        // Move the first page down, from this tab.
        await page.evaluate(() => window.dashboardInstance.config.render());
        await page.locator(`[data-page-move="down"][data-id="${first}"]`).click();

        await expect.poll(async () => (await serverPages(page)).map((p) => p.id).indexOf(first), { timeout: 10_000 })
            .toBeGreaterThan(0);
        expect((await serverPages(page)).find((p) => p.id === second)?.name).toBe('Renamed on the phone');
    });

    test('a page whose save fails is not left in the list', async ({ page }) => {
        await pagesTab(page);
        const before = await page.evaluate(() => window.dashboardInstance.pages.length);
        await page.route('**/api/pages', (route) => (route.request().method() === 'POST'
            ? route.fulfill({ status: 500, body: 'boom' })
            : route.fallback()));
        const refused = page.waitForResponse((r) => r.url().endsWith('/api/pages') && r.request().method() === 'POST');
        await page.locator('[data-page-add]').click();
        // The refused write, then a beat for what follows it.
        await refused;
        // A check that the page does NOT stay: the count equals the one from
        // before the click either way, so only time lets a wrong one show.
        await page.waitForTimeout(500);
        expect(await page.evaluate(() => window.dashboardInstance.pages.length)).toBe(before);
    });

    test('a second rename made while the first is saving is kept', async ({ page }) => {
        await pagesTab(page);
        while (await page.evaluate(() => window.dashboardInstance.pages.length) < 2) {
            await page.evaluate(() => window.dashboardInstance.config.addPage());
        }
        const [a, b] = await page.evaluate(() => window.dashboardInstance.pages.slice(0, 2).map((p) => Number(p.id)));
        const names = await serverPages(page);
        let release = () => {};
        const held = new Promise((resolve) => { release = () => resolve(null); });
        let reading = false;
        await page.route('**/api/pages', async (route) => {
            if (route.request().method() === 'GET' && !reading) {
                reading = true;
                await held;
            }
            await route.fallback();
        });
        const rename = async (id, name) => {
            const input = page.locator(`[data-page="name"][data-id="${id}"]`);
            await input.fill(name);
            await input.blur();
        };
        await rename(a, 'First renamed');
        await expect.poll(() => reading).toBe(true);
        await rename(b, 'Second renamed');
        release();
        await expect.poll(async () => (await pagesElsewhere(page)).map((p) => p.name), { timeout: 10_000 })
            .toEqual(expect.arrayContaining(['First renamed', 'Second renamed']));
        await page.evaluate(() => window.dashboardInstance.config._pagesSaveChain);
        expect((await pagesElsewhere(page)).find((p) => Number(p.id) === b)?.name).toBe('Second renamed');
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await savePagesElsewhere(page, (await pagesElsewhere(page)).map((p) => ({ ...p, name: names.find((n) => n.id === Number(p.id))?.name || p.name })));
    });

    test('a duplicate does not take the reminders and the opens along', async ({ page }) => {
        await pagesTab(page);
        const id = await addPageElsewhere(page, 'With a reminder', 'https://remind-me.example/');
        const at = Date.now() + 86_400_000;
        const set = await page.request.patch('/api/bookmarks', { headers: writeHeaders,
            data: { page: id, updates: [{ url: 'https://remind-me.example/', fields: { remindAt: at } }] } });
        expect(set.ok()).toBe(true);
        await page.evaluate(() => window.dashboardInstance.config.refreshPagesInPlace()
            .then(() => window.dashboardInstance.config.repaintPtBody()));
        await page.locator(`[data-page-duplicate="${id}"]`).click();
        await confirmDialog(page, /duplicate/i);
        await confirmDialog(page, /with bookmarks/i);
        const rows = async (pid) => (await page.request.get(`/api/bookmarks?page=${pid}`)).json();
        const copyId = async () => Math.max(...(await pagesElsewhere(page)).map((p) => Number(p.id)));
        await expect.poll(copyId, { timeout: 10_000 }).toBeGreaterThan(id);
        await expect.poll(async () => (await rows(await copyId())).length, { timeout: 10_000 }).toBe(1);
        expect((await rows(id))[0].remindAt).toBe(at);
        expect((await rows(await copyId()))[0].remindAt || 0).toBe(0);
    });
});
