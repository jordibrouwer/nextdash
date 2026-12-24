// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the thirteenth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, category, extra = {}) => ({ name, url: `https://${name.toLowerCase()}.example/`, category, ...extra });

async function seed(request) {
    const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
    await post('/api/reset', { confirm: true });
    await post('/api/pages', [{ id: 1, name: 'main' }, { id: 2, name: 'second' }]);
    await post('/api/settings', { quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
    await post('/api/categories?page=1', [{ id: 'media', name: 'Media' }, { id: 'dev', name: 'Dev' }]);
    await post('/api/categories?page=2', [{ id: 'other', name: 'Other things' }]);
    await post('/api/bookmarks?page=1', [link('M1', 'media'), link('M2', 'media'), link('D1', 'dev'), link('D2', 'dev')]);
    await post('/api/bookmarks?page=2', [link('X1', 'other')]);
}

async function load(page) {
    await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

async function openConfig(page, section) {
    await page.evaluate((s) => window.dashboardInstance.config.openConfigView(s), section);
    await waitForConfigReady(page);
}

const names = async (request, page) => {
    const body = await (await request.get(`/api/bookmarks?page=${page}`)).json();
    return (Array.isArray(body) ? body : body.bookmarks).map((b) => b.name);
};
const cats = async (request, page) => (await (await request.get(`/api/categories?page=${page}`)).json()).map((c) => c.name);
const move = (page, id, to) => page.evaluate(([cid, pid]) => {
    const rc = window.dashboardInstance.renderCore;
    return window.DashboardBlockPageMove.move(rc, { id: cid, toPageId: pid });
}, [id, to]);

test.beforeEach(async ({ page, request }) => { await seed(request); await load(page); });

test('a category moved right after a drag takes its bookmarks along once', async ({ page, request }) => {
    const done = await page.evaluate(() => {
        const d = window.dashboardInstance;
        d.pendingReorderSnapshot = [...d.bookmarks];
        [d.bookmarks[2], d.bookmarks[3]] = [d.bookmarks[3], d.bookmarks[2]];
        d.renderCore.scheduleBookmarkOrderSave();
        return window.DashboardBlockPageMove.move(d.renderCore, { id: 'media', toPageId: 2 });
    });
    expect(done).toBe(true);
    expect(await names(request, 1)).toEqual(['D2', 'D1']);
    expect((await names(request, 2)).sort()).toEqual(['M1', 'M2', 'X1']);
});

test('moving a category and taking it back leave other changes standing', async ({ page, request }) => {
    const elsewhere = async (list) => request.post('/api/categories?page=1', { data: list, headers });
    // Added on the phone, and unknown to this tab.
    await elsewhere([{ id: 'media', name: 'Media' }, { id: 'dev', name: 'Dev' }, { id: 'phone', name: 'Phone' }]);
    expect(await move(page, 'media', 2)).toBe(true);
    expect(await cats(request, 1)).toEqual(['Dev', 'Phone']);
    await elsewhere([{ id: 'dev', name: 'Dev tools', originalId: 'dev' }, { id: 'phone', name: 'Phone', originalId: 'phone' }]);
    await page.evaluate(() => window.dashboardInstance.renderCore._lastBlockMove.restore());
    expect(await cats(request, 1)).toEqual(['Media', 'Dev tools', 'Phone']);
    expect((await names(request, 1)).sort()).toEqual(['D1', 'D2', 'M1', 'M2']);
});

test('a category renamed in Config is renamed on the dashboard behind it', async ({ page }) => {
    await openConfig(page, 'structure');
    await page.locator('[data-pt-tab="categories"]').first().click();
    const name = page.locator('[data-cat-row][data-cat-page="1"][data-cat-id="media"] input[type="text"]').first();
    await name.fill('Films');
    await name.press('Tab');
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.categories.map((c) => c.name))).toEqual(['Films', 'Dev']);
});

test('the page you came from stays marked when the strip is drawn in Config', async ({ page }) => {
    await openConfig(page, 'structure');
    await page.evaluate(() => window.dashboardInstance.pageNav.renderPageNavigation());
    await expect(page.locator('#page-navigation .page-nav-btn.active')).toHaveCount(1);
});

test('undo of a deleted label keeps the one added since', async ({ page }) => {
    await page.evaluate(() => {
        const d = window.dashboardInstance;
        const label = (id, name, index) => ({ id, name, index, before: '' });
        d.categories.find((c) => c.id === 'dev').dividers = [label('a', 'First', 0)];
        window.DashboardCategoryDividers.redraw(d, 'dev');
        const notify = d.showNotification.bind(d);
        d.showNotification = (text, kind, options) => { window.__undo = options?.undoCallback || window.__undo; return notify(text, kind, options); };
    });
    await page.locator('.category-divider[data-divider-id="a"]').focus();
    await page.keyboard.press('Delete');
    const left = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const dev = () => d.categories.find((c) => c.id === 'dev');
        dev().dividers = [{ id: 'b', name: 'Second', index: 1, before: '' }];
        await window.__undo();
        return dev().dividers.map((x) => x.name);
    });
    expect(left).toEqual(['First', 'Second']);
});

test('Review opens the suggestions from the Bookmarks view', async ({ page }) => {
    await page.evaluate(() => window.dashboardInstance.config.openLibraryView());
    await page.waitForSelector('#config-bm-list');
    await page.evaluate(() => window.dashboardInstance.config.instance.openTagSuggestionsTab());
    await expect(page.locator('#config-bm-suggestions')).toBeVisible();
    expect(await page.evaluate(() => window.dashboardInstance.activeView)).toBe('config');
});

test('a featured card moved to another page comes back featured', async ({ page, request }) => {
    await request.fetch('/api/bookmarks', { method: 'PATCH', headers, data: { page: 1, updates: [{ url: 'https://m1.example/', fields: { featured: true } }] } });
    await page.evaluate(() => window.dashboardInstance.config.openLibraryView());
    await page.waitForSelector('#config-bm-list');
    await page.evaluate(async () => {
        const c = window.dashboardInstance.config.instance;
        await c.dash.loadAllBookmarks();
        const notify = c.notify.bind(c);
        c.notify = (text, kind, options) => { window.__undo = options?.undoCallback || window.__undo; return notify(text, kind, options); };
        await c.bulkMove([c.dash.allBookmarks.find((b) => b.name === 'M1')], { pageId: '2' });
        await window.__undo();
    });
    const body = await (await request.get('/api/bookmarks?page=1')).json();
    const row = (Array.isArray(body) ? body : body.bookmarks).find((b) => b.name === 'M1');
    expect(row).toMatchObject({ category: 'media', featured: true });
});

test('the second copy of a link gets its own tag', async ({ page }) => {
    await openConfig(page, 'bookmarks');
    const sent = await page.evaluate(async () => {
        const c = window.dashboardInstance.config.instance;
        const copy = (tags) => ({ name: 'Twice', url: 'https://twice.example/', pageId: 1, category: 'dev', tags });
        c.dash.allBookmarks = [copy(['code']), copy([])];
        const out = [];
        c.patchRows = async (_page, updates) => { out.push(...updates); return { updated: updates.length }; };
        c.refreshBookmarksAfterWrite = async () => {};
        await c.applyTagSuggestion({ tag: 'code', pattern: 'twice.example', keys: [c.bookmarkKey(c.dash.allBookmarks[1])] });
        return out;
    });
    expect(sent).toEqual([{ url: 'https://twice.example/', occurrence: 1, fields: { tags: ['code'] } }]);
});

test('two quick answers in the suggestions leave the page its own height', async ({ page }) => {
    await openConfig(page, 'bookmarks');
    const height = await page.evaluate(async () => {
        const c = window.dashboardInstance.config.instance;
        const wait = (ms) => () => new Promise((r) => { setTimeout(r, ms); });
        await Promise.all([c.keepTagSuggestionsPlace(null, wait(30)), c.keepTagSuggestionsPlace(null, wait(120))]);
        return document.documentElement.style.minHeight;
    });
    expect(height).toBe('');
});

test('reading pages goes on when the counts are asked for meanwhile', async ({ page }) => {
    await openConfig(page, 'bookmarks');
    const running = await page.evaluate(async () => {
        const c = window.dashboardInstance.config.instance;
        await c.ensureTagKeywords();
        c._tagScanState = { pending: 40, batch: 20, running: true, progress: '' };
        c._tagKeywordsPromise = null;
        await c.ensureTagKeywords();
        return c._tagScanState?.running;
    });
    expect(running).toBe(true);
});

test('category names asked for before a change are not kept', async ({ page }) => {
    await openConfig(page, 'bookmarks');
    let release = () => {};
    const gate = new Promise((r) => { release = () => r(null); });
    await page.route('**/api/categories?page=2', async (route) => { await gate; await route.fulfill({ json: [{ id: 'old', name: 'Old' }] }); });
    await page.evaluate(() => {
        const c = window.dashboardInstance.config.instance;
        c._bmCategoriesCache.delete('2');
        window.__asked = c.fetchBookmarkCategoriesForPage('2');
        c.invalidateBookmarkCategoriesCache(2);
    });
    release();
    expect(await page.evaluate(async () => {
        await window.__asked;
        return window.dashboardInstance.config.instance._bmCategoriesCache.has('2');
    })).toBe(false);
});
