// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the fifteenth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, category, extra = {}) => ({ name, url: `https://${name.toLowerCase()}.example/`, category, ...extra });

test.beforeEach(async ({ page, request }) => {
    const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
    await post('/api/reset', { confirm: true });
    await post('/api/pages', [{ id: 1, name: 'main' }, { id: 2, name: 'second' }, { id: 3, name: 'third' }]);
    await post('/api/settings', { quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
    await post('/api/categories?page=1', [{ id: 'media', name: 'Media' }, { id: 'dev', name: 'Dev' }]);
    await post('/api/categories?page=2', [{ id: 'other', name: 'Other things' }]);
    await post('/api/categories?page=3', [{ id: 'third', name: 'Third' }]);
    await post('/api/bookmarks?page=1', [link('M1', 'media'), link('M2', 'media'), link('D1', 'dev')]);
    await post('/api/bookmarks?page=2', [link('X1', 'other')]);
    await post('/api/bookmarks?page=3', [link('T1', 'third'), link('T2', 'third')]);
    await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
});

const widgetsOn = async (request, pageId, widgets) => {
    const res = await request.put(`/api/pages/${pageId}/blocks`, { data: { widgets }, headers });
    expect(res.ok()).toBeTruthy();
};
const order = (page) => page.evaluate(() => [...window.dashboardInstance.blockOrder]);

test('a reload keeps the page on screen, and its waiting drag stays off the page in its place', async ({ page, request }) => {
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.loadPageBookmarks(3);
        // Another device put page 3 first; the address still says #3.
        const pages = await (await fetch('/api/pages')).json();
        await window.nextDashFetch('/api/pages', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([pages.find((p) => p.id === 3), ...pages.filter((p) => p.id !== 3)]),
        });
        await d.data.loadData();
        return Number(d.currentPageId);
    });
    expect(out).toBe(3);
    const second = await (await request.get('/api/bookmarks?page=2')).json();
    expect(second.map((b) => b.name)).toEqual(['X1']);
});

test('coming back to a page draws the order it was given', async ({ page }) => {
    const given = ['dev', 'media'];
    await page.evaluate(async (order) => {
        const d = window.dashboardInstance;
        d.blockOrder = order;
        await d.renderCore.saveBlockOrder(1, order);
        await d.data.fetchAndStoreDataRevision();
        await d.loadPageBookmarks(2);
        await d.loadPageBookmarks(1);
    }, given);
    expect((await order(page)).filter((id) => given.includes(id))).toEqual(given);
});

test('a save here does not hide what another device changed on another page', async ({ page, request }) => {
    await page.evaluate(async () => {
        await window.dashboardInstance.loadPageBookmarks(2);
        await window.dashboardInstance.loadPageBookmarks(1);
    });
    await widgetsOn(request, 2, [{ id: 'w_0000000000aa', type: 'notes', title: 'From the phone', config: { text: 'hi' } }]);
    await page.evaluate(async () => {
        await window.dashboardInstance.data.fetchAndStoreDataRevision();
        await window.dashboardInstance.loadPageBookmarks(2);
    });
    await expect(page.locator('#dashboard-layout [data-widget-id="w_0000000000aa"]')).toBeVisible();
});

test('a widget changed elsewhere is drawn, and has no sort menu', async ({ page, request }) => {
    const reload = () => page.evaluate(() => window.dashboardInstance.loadPageBookmarks(1, { forceFetch: true, animate: false, quiet: true }));
    await widgetsOn(request, 1, [{ id: 'w_0000000000aa', type: 'notes', title: 'Before', config: { text: 'hi' } }]);
    await reload();
    const note = page.locator('#dashboard-layout [data-widget-id="w_0000000000aa"]');
    await expect(note).toBeVisible();
    await reload();
    await expect(note.locator('.category-sort-menu-btn')).toHaveCount(0);
    await widgetsOn(request, 1, [{ id: 'w_0000000000aa', type: 'notes', title: 'After', config: { text: 'hi' } }]);
    await reload();
    await expect(note.locator('.category-title-name')).toContainText(/after/i);
});

test(':collapse and :empty do what the row says', async ({ page }) => {
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const c = d.searchComponent.commandsComponent;
        const result = {};
        for (const [name, field, run] of [['collapse', 'alwaysCollapseCategories', 'handleCollapseCommand'], ['empty', 'hideEmptyCategories', 'handleEmptyCategoriesCommand']]) {
            for (const on of ['on', 'off']) {
                await c[run]([on])[0].action();
                result[`${name} ${on}`] = d.settings[field];
            }
        }
        result.items = c.handleItemsCommand(['2'])[0].stateId;
        return result;
    });
    expect(out).toEqual({ 'collapse on': true, 'collapse off': false, 'empty on': true, 'empty off': false, items: 'items:2' });
});

test('a tag added with :tag + is found by :tag', async ({ page }) => {
    await page.evaluate(() => {
        const d = window.dashboardInstance;
        const own = d.bookmarks.find((b) => b.name === 'M1');
        return d.searchComponent.commandsComponent._persistBookmarkField({ ...own, pageId: 1 }, { tags: ['homelab'] });
    });
    await expect.poll(() => page.evaluate(() => (window.dashboardInstance.allBookmarks || []).find((b) => b.name === 'M1')?.tags))
        .toEqual(['homelab']);
});

test('cron: 7 is Sunday, and */2 is not a restriction of the day', async ({ page }) => {
    await page.evaluate(() => window.dashboardInstance.searchComponent);
    await page.waitForFunction(() => window.SearchTools?.evaluate);
    const days = await page.evaluate(() => ['cron 0 3 * * 7', 'cron 0 3 * * 6,7', 'cron 0 0 */2 * 1'].map((q) => {
        const runs = window.SearchTools.evaluate(q).result.match(/\d{4}-\d\d-\d\d/g);
        return [...new Set(runs.map((r) => new Date(`${r}T12:00:00`).getDay()))].sort().join();
    }));
    expect(days).toEqual(['0', '0,6', '1']);
});

test('the digest window reads this week\'s, not the one the page was opened with', async ({ page }) => {
    let generatedAt = Date.now() - 8 * 86400000;
    let asked = 0;
    await page.route('**/api/digest/latest', (route) => {
        asked += 1;
        return route.fulfill({ json: { generatedAt, health: { broken: ['A'] } } });
    });
    const when = () => page.evaluate(async () => (await window.DigestNotice.summary())?.generatedAt);
    expect(await when()).toBe(generatedAt);
    generatedAt = Date.now();
    const before = asked;
    await page.evaluate(() => window.DigestNotice.openDigest());
    expect(asked).toBeGreaterThan(before);
    // What was opened is what counts as read.
    expect(await page.evaluate((at) => Object.values(localStorage).includes(String(at)), generatedAt)).toBe(true);
});

test('a site is marked read even when this page had not counted its news', async ({ page }) => {
    const posts = [];
    await page.route('**/api/feeds/watch/seen', (route) => {
        posts.push(route.request().postDataJSON());
        return route.fulfill({ json: {} });
    });
    await page.evaluate(() => window.dashboardInstance.feedWatch.markSiteRead('https://m1.example/'));
    expect(posts).toEqual([{ bookmarkUrl: 'https://m1.example/' }]);
});
