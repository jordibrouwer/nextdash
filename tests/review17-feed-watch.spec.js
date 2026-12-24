// @ts-check
const { test, expect } = require('./fixtures');
const { startStubSite, installWithBookmark, headers } = require('./helpers/feed-watch');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/** Config → Watch feeds fixes from the seventeenth code review. */
test.describe.configure({ mode: 'serial' });

let site;
test.beforeEach(async ({ page, request }) => {
    site = await startStubSite();
    await installWithBookmark(request, site);
    expect((await request.post('/api/feeds/watch', {
        headers, data: { bookmarkUrl: site.url, feeds: [{ feedUrl: `${site.base}/feed/`, intervalMinutes: 60 }] },
    })).ok()).toBe(true);
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('feed-watch'));
    await page.locator('.feed-watch-list-row [data-fwm-toggle]').click();
});
test.afterEach(async () => { await site.close(); });

test('a title rule being typed survives a repaint and a refused save', async ({ page }) => {
    const find = page.locator('[data-trf-find]');
    await find.fill('(foo');
    await find.evaluate((el) => /** @type {any} */ (el).setSelectionRange(2, 2));
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('feedwatch:changed')));
    await expect(find).toHaveValue('(foo');
    await expect(find).toBeFocused();
    expect(await find.evaluate((el) => /** @type {any} */ (el).selectionStart)).toBe(2);
    const refused = page.waitForResponse((r) => r.request().method() !== 'GET' && /\/api\/feeds\/watch/.test(r.url()));
    await page.locator('[data-trf-save]').click();
    expect((await refused).ok()).toBe(false);
    await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => r(true)); }));
    await expect(find).toHaveValue('(foo');
});

test('a stop that failed says so and keeps the feed', async ({ page }) => {
    const said = await page.evaluate(async () => {
        const config = window.dashboardInstance.config.instance;
        const out = [];
        config.confirmAction = async () => true;
        window.dashboardInstance.showNotification = (text, kind) => out.push([text, kind]);
        const real = window.nextDashFetch;
        const watch = window.dashboardInstance.feedWatch;
        const { stop, collect } = config._fwActions;
        const answers = [];
        for (const fail of [async () => new Response('no', { status: 401 }), async () => { throw new TypeError('Failed to fetch'); }]) {
            window.nextDashFetch = (url, init) => (/unwatch/.test(String(url)) ? fail() : real(url, init));
            answers.push(await stop(collect()));
        }
        window.nextDashFetch = real;
        return { answers, kinds: out.map((o) => o[1]), left: collect().length, total: watch.total };
    });
    expect(said).toEqual({ answers: [false, false], kinds: ['error', 'error'], left: 1, total: 1 });
});
