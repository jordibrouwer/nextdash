// @ts-check
const base = require('@playwright/test');
const { startWorkerServer } = require('./worker-server');
const { markWhatsNewSeen } = require('./e2e-helpers');

const { expect } = base;

/** The demo bar and a visitor who only looks, on a demo server of its own. */
const test = base.test.extend({
    demo: [async ({}, use, workerInfo) => {
        const server = await startWorkerServer(4000 + workerInfo.workerIndex, { NEXTDASH_DEMO: '1', NEXTDASH_DISABLE_PREFETCH: '1' });
        await use(server);
        await server.stop();
    }, { scope: 'worker' }],
});

async function open(page, demo) {
    await page.goto(`${demo.baseURL}/`);
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await expect(page.locator('[data-demo-reset]')).toHaveText(/\d/);
}

for (const [name, minutes] of [['ahead', 40], ['behind', -60]]) {
    test(`the countdown follows the server when the visitor's clock is ${name}`, async ({ page, demo }) => {
        await page.addInitScript((shift) => {
            const now = Date.now;
            Date.now = () => now() + shift;
        }, minutes * 60000);
        const status = await (await page.request.get(`${demo.baseURL}/api/demo`)).json();
        const left = Math.ceil((status.resetAt - Date.now()) / 60000);
        await open(page, demo);
        const shown = Number((await page.locator('[data-demo-reset]').textContent())?.match(/\d+/)?.[0]);
        expect(Math.abs(shown - left)).toBeLessThanOrEqual(1);
    });
}

test('looking at the demo does not arm the idle reset, or change a page', async ({ page, demo }) => {
    const status = async () => (await page.request.get(`${demo.baseURL}/api/demo`)).json();
    const before = await status();
    /** @type {string[]} */
    const saves = [];
    page.on('request', (r) => {
        if (r.method() !== 'GET' && /\/api\/(categories|bookmarks|pages)/.test(r.url())) saves.push(r.url());
    });
    await open(page, demo);
    // The saves a page sends by itself wait about a second.
    await page.waitForTimeout(4000);
    expect((await status()).resetAt).toBe(before.resetAt);
    expect(saves).toEqual([]);
});

test('the demo bar and its explanation speak the visitor\'s language', async ({ page, demo }) => {
    await markWhatsNewSeen(page);
    const save = (language) => page.request.post(`${demo.baseURL}/api/settings`, { data: { language } });
    expect((await save('nl')).ok()).toBe(true);
    try {
        const nl = await (await page.request.get(`${demo.baseURL}/locales/nl.json`)).json();
        await open(page, demo);
        await expect(page.locator('.demo-bar-shared')).toContainText(nl.demo.barShared);
        await expect(page.locator('.demo-bar-install')).toContainText(nl.demo.barInstall);
        await page.evaluate(() => window.DemoLock.explain('test'));
        await expect(page.locator('#demo-lock-popover')).toContainText(nl.demo.lockedTitle);
    } finally {
        await save('en');
    }
});
