// @ts-check
const { test, expect } = require('./fixtures');
const {
    markWhatsNewSeen,
    dismissBlockingOverlays,
    dismissOnboardingIfPresent,
    ensureSortableCategory,
    resetDashboardData,
    WRITE_TOKEN,
} = require('./e2e-helpers');

/**
 * "Issues first": a down bookmark moves to the top of its category, and goes
 * back to its manual place when it is healthy again, without a reload. The
 * ping endpoint is mocked, so the status is the one the row itself shows.
 */
test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance != null, null, { timeout: 15_000 });
    await resetDashboardData(page);
    await page.close();
});

test('Issues first lifts a down bookmark and drops it when it recovers', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.request.post('/api/settings', { data: { showStatus: true }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
    let down = true;
    await page.route('**/api/ping*', (route) => {
        const bad = down && decodeURIComponent(route.request().url()).includes('issues-bad');
        return route.fulfill({
            json: bad ? { status: 'offline', ping: null, errorDetail: 'Timeout' } : { status: 'online', ping: 12 },
        });
    });
    await markWhatsNewSeen(page);
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector('#dashboard-layout .category:not([data-smart-collection="true"])', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    const categoryId = await ensureSortableCategory(page);
    const stamp = Date.now();
    // Manual order: ok-1, ok-2, then the failing one last.
    const urls = [`https://issues-ok1-${stamp}.example`, `https://issues-ok2-${stamp}.example`, `https://issues-bad-${stamp}.example`];
    await page.evaluate(async ({ categoryId, urls }) => {
        const d = window.dashboardInstance;
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const pageId = Number(d.currentPageId) || 1;
        const existing = await (await fetch(`/api/bookmarks?page=${pageId}`)).json();
        const added = urls.map((url) => ({
            name: url.slice(8, 20), url, shortcut: '', category: categoryId, checkStatus: true, openCount: 0, createdAt: Date.now(),
        }));
        const r = await api(`/api/bookmarks?page=${pageId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([...existing, ...added]),
        });
        if (!r.ok) throw new Error(`seed ${r.status} ${await r.text()}`);
        await d.loadPageBookmarks(pageId, { forceFetch: true });
    }, { categoryId, urls });

    const category = page.locator(`#dashboard-layout .category[data-category-id="${categoryId}"]`);
    const order = async () => (await category.locator('.bookmark-link[data-bookmark-url]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-bookmark-url'))))
        .filter((u) => urls.includes(u));
    const row = (url) => category.locator(`.bookmark-link[data-bookmark-url="${url}"]`);

    await expect(row(urls[2])).toHaveClass(/status-offline/, { timeout: 15_000 });
    expect(await order()).toEqual(urls);

    await category.locator('.category-sort-menu-btn').click();
    await category.locator('.category-sort-menu-item[data-sort-mode="issues"]').click();
    await expect(category.locator('.category-sort-btn[data-sort-mode="issues"]')).toHaveText('Issues');
    await expect.poll(order).toEqual([urls[2], urls[0], urls[1]]);

    // Survives a reload: same mode, down bookmark still on top.
    await page.reload();
    await page.waitForSelector(`#dashboard-layout .category[data-category-id="${categoryId}"]`, { timeout: 15_000 });
    await expect(category.locator('.category-sort-btn[data-sort-mode="issues"]')).toHaveText('Issues');
    await expect.poll(order).toEqual([urls[2], urls[0], urls[1]]);

    // Healthy again: a fresh check, no reload.
    down = false;
    await page.evaluate(() => window.dashboardInstance.statusMonitor.refreshAllStatuses());
    await expect.poll(order, { timeout: 15_000 }).toEqual(urls);
});
