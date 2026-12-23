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
    // The server records what the page reports (the mocked "Timeout") as a
    // broken-since fact, and that read is not refreshed within this test, so
    // after the dot recovers the facts would still rank the row 1. This test is
    // about the dot, so the facts for its own rows are left out of the read.
    await page.route('**/api/bookmark-health*', async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        if (Array.isArray(data.rows)) data.rows = data.rows.filter((r) => !String(r.url).includes('issues-'));
        await route.fulfill({ response, json: data });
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
    // First the dot, then the order: the re-sort follows the status change
    // (debounced), so on a slow runner the dot is the thing to wait on.
    await expect(row(urls[2])).not.toHaveClass(/status-offline/, { timeout: 20_000 });
    await expect.poll(order, { timeout: 20_000 }).toEqual(urls);
});

/**
 * The four ranks, through the real sort menu: 0 down (the row's own dot),
 * 1 failing or degraded, 2 certificate close to expiry, 3 fine. The health
 * facts are mocked the way the all-green celebration test does it: the shared
 * read is forgotten and the next poll reaches the mock.
 */
const DAY = 864e5;
const ZONE = 'issues-rank-zone';
const HEADERS = { 'X-NextDash-Token': WRITE_TOKEN, 'Content-Type': 'application/json' };

async function seedRankZone(request, stamp) {
    const host = (k) => `issues-${k}-${stamp}.example`;
    const defs = [
        // Manual order. Pinned is last on purpose: Issues first must still put it on top.
        { k: 'fine' }, { k: 'certin' }, { k: 'certout' }, { k: 'degraded' }, { k: 'down' },
        { k: 'hostneg1' }, { k: 'hostexp1' }, { k: 'hostneg2' }, { k: 'pinned', pinned: true },
    ];
    const cats = await (await request.get('/api/categories?page=1')).json();
    await request.post('/api/categories?page=1', { headers: HEADERS, data: [...cats.filter((c) => c.id !== ZONE), { id: ZONE, name: 'Issues rank zone', icon: '' }] });
    const existing = (await (await request.get('/api/bookmarks?page=1')).json()).filter((b) => b.category !== ZONE);
    const added = defs.map((d) => ({
        name: `Rank ${d.k}`, url: `https://${host(d.k)}/`, shortcut: '', category: ZONE, checkStatus: true,
        openCount: 0, createdAt: Date.now(), pinned: Boolean(d.pinned),
    }));
    const res = await request.post('/api/bookmarks?page=1', { headers: HEADERS, data: [...existing, ...added] });
    expect(res.ok()).toBeTruthy();
    return { host, urls: Object.fromEntries(defs.map((d) => [d.k, `https://${host(d.k)}/`])) };
}

async function openWithFacts(page, stamp, host) {
    const now = Date.now();
    const rows = [
        { url: `https://${host('certin')}/`, certHost: host('certin') },
        { url: `https://${host('certout')}/`, certHost: host('certout') },
        { url: `https://${host('degraded')}/`, brokenSince: now - 3600_000 },
        { url: `https://${host('hostneg1')}/`, certHost: host('hostneg1') },
        { url: `https://${host('hostexp1')}/`, certHost: host('hostexp1') },
        { url: `https://${host('hostneg2')}/`, certHost: host('hostneg2') },
    ];
    const certificates = {
        [host('certin')]: { expiresAt: now + 10 * DAY },
        [host('certout')]: { expiresAt: now + 60 * DAY },
        // -1 ("only once expired"): five days ahead is fine, yesterday is not.
        [host('hostneg1')]: { expiresAt: now + 5 * DAY },
        [host('hostexp1')]: { expiresAt: now - DAY },
        // -2 ("never"): an expired certificate is not an issue either.
        [host('hostneg2')]: { expiresAt: now - DAY },
    };
    await page.route('**/api/bookmark-health*', async (route) => {
        // A reload while the server answers drops the request, and its response with it.
        const response = await route.fetch().catch(() => null);
        const data = await response?.json().catch(() => null);
        if (!data) { await route.abort().catch(() => {}); return; }
        await route.fulfill({ response, json: { ...data, rows, certificates } }).catch(() => {});
    });
    await page.route('**/api/ping*', (route) => {
        const bad = decodeURIComponent(route.request().url()).includes(`issues-down-${stamp}`);
        return route.fulfill({ json: bad ? { status: 'offline', ping: null, errorDetail: 'Timeout' } : { status: 'online', ping: 12 } });
    });
    await markWhatsNewSeen(page);
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    return page.locator(`#dashboard-layout .category[data-category-id="${ZONE}"]`);
}

test('Issues first ranks down, failing, certificate soon, fine; per-host -1 and -2 are honoured; a pin stays on top', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const stamp = Date.now();
    const { host, urls } = await seedRankZone(page.request, stamp);
    await page.request.post('/api/settings', {
        headers: HEADERS,
        data: { showStatus: true, certWarnDays: 0, certWarnByHost: { [host('hostneg1')]: -1, [host('hostexp1')]: -1, [host('hostneg2')]: -2 } },
    });
    const category = await openWithFacts(page, stamp, host);
    await expect(category.locator(`.bookmark-link[data-bookmark-url="${urls.down}"]`)).toHaveClass(/status-offline/, { timeout: 15_000 });
    // The health facts have arrived when the index holds the degraded row.
    await expect.poll(() => page.evaluate((u) => Boolean(window.HealthFacts?.get(u)?.brokenSince), urls.degraded), { timeout: 15_000 }).toBe(true);

    const order = () => category.locator('.bookmark-link[data-bookmark-url]').evaluateAll((els) => els.map((e) => e.getAttribute('data-bookmark-url')));
    // Manual order: a pinned row is on top there too, the rest as they were saved.
    expect(await order()).toEqual([urls.pinned, ...Object.values(urls).filter((u) => u !== urls.pinned)]);

    await category.locator('.category-sort-menu-btn').click();
    await category.locator('.category-sort-menu-item[data-sort-mode="issues"]').click();
    // pinned (always on top), 0 down, 1 degraded, 2 certificate soon (default 30 days) and the
    // expired one whose host says "only once expired", then 3 in manual order.
    await expect.poll(order).toEqual([
        urls.pinned, urls.down, urls.degraded, urls.certin, urls.hostexp1,
        urls.fine, urls.certout, urls.hostneg1, urls.hostneg2,
    ]);

    // The ranks themselves, as the sort reads them.
    const ranks = await page.evaluate((u) => {
        const d = window.dashboardInstance;
        const by = (url) => d.bookmarks.find((b) => b.url === url);
        return Object.fromEntries(Object.entries(u).map(([k, url]) => [k, window.DashboardCategorySort.issueRank(d, by(url))]));
    }, urls);
    expect(ranks).toMatchObject({ down: 0, degraded: 1, certin: 2, hostexp1: 2, fine: 3, certout: 3, hostneg1: 3, hostneg2: 3, pinned: 3 });
});

test('Issues first menu item says it needs link checking when checking is off, and not when it is on', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const stamp = Date.now();
    const { host } = await seedRankZone(page.request, stamp);
    const item = (category) => category.locator('.category-sort-menu-item[data-sort-mode="issues"]');

    await page.request.post('/api/settings', { headers: HEADERS, data: { showStatus: false } });
    let category = await openWithFacts(page, stamp, host);
    await category.locator('.category-sort-menu-btn').click();
    await expect(item(category)).toHaveAttribute('title', 'Needs link checking');

    await page.request.post('/api/settings', { headers: HEADERS, data: { showStatus: true } });
    await page.reload();
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    category = page.locator(`#dashboard-layout .category[data-category-id="${ZONE}"]`);
    await category.locator('.category-sort-menu-btn').click();
    await expect(item(category)).toBeVisible();
    await expect(item(category)).not.toHaveAttribute('title', /link checking/);
});
