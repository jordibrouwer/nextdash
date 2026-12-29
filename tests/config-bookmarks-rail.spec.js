// @ts-check
const { test, expect } = require('./fixtures');
const { WRITE_TOKEN } = require('./e2e-helpers');
const { openBookmarks, openBookmarksWithRows, sidePanel } = require('./config-bookmarks-helpers');

/*
 * The bookmark list as a workbench: filters down the left, rows in the
 * middle, the bookmark (or the selection) on the right.
 */

/**
 * The e2e fixture starts with exactly one page, so "the other page keeps its
 * count" has nothing to point at. Give it a second, with one bookmark on it,
 * entirely over the API — this is fixture setup, not the thing under test.
 */
async function ensureSecondPageWithBookmark(page) {
    const pages = await (await page.request.get('/api/pages')).json();
    let second = pages[1];
    if (!second) {
        const maxId = Math.max(0, ...pages.map((p) => Number(p.id) || 0));
        second = { id: maxId + 1, name: `Page ${maxId + 1}` };
        await page.request.post('/api/pages', {
            data: [...pages, second],
            headers: { 'X-NextDash-Token': WRITE_TOKEN },
        });
    }
    const existing = await (await page.request.get(`/api/bookmarks?page=${second.id}`)).json();
    if (!existing.length) {
        await page.request.post('/api/bookmarks/add', {
            data: { page: second.id, bookmark: { name: 'Rail fixture bookmark', url: 'https://example.com/rail-fixture' } },
            headers: { 'X-NextDash-Token': WRITE_TOKEN },
        });
    }
}

test.describe('the bookmarks workbench', () => {
    test('is laid out as rail, list and panel', async ({ page }) => {
        await openBookmarks(page);
        const rail = page.locator('#config-bm-rail');
        const main = page.locator('#config-bm-workbench .config-bm-main');
        await expect(rail).toBeVisible();
        // The search field lives in the toolbar now, not the rail.
        await expect(main.locator('.config-bm-toolbar #config-bm-search')).toBeVisible();
        // The panel is the side panel the view shares with the others: it
        // opens on a row, at the right-hand edge, rather than standing as a
        // third column.
        await page.locator('#config-bm-list .config-bm-row .config-bm-title').first().click();
        const panel = sidePanel(page);
        await expect(panel).toBeVisible();

        const [r, m, p] = await Promise.all([rail, main, panel].map((l) => l.boundingBox()));
        expect(r && m && p, 'all three parts have a box').toBeTruthy();
        expect(r.x + r.width).toBeLessThanOrEqual(m.x + 1);
        expect(p.x).toBeGreaterThan(m.x);
        expect(p.x + p.width).toBeLessThanOrEqual(page.viewportSize().width);

        // Every group in full, in a narrow column: no scrollbar either way.
        const fit = await rail.evaluate((el) => ({
            vertical: el.scrollHeight <= el.clientHeight + 1,
            horizontal: el.scrollWidth <= el.clientWidth + 1,
        }));
        expect(fit).toEqual({ vertical: true, horizontal: true });
        expect(r.width).toBeLessThanOrEqual(206);
    });

    test('a page in the rail filters the list, and the other pages keep their counts', async ({ page }) => {
        await ensureSecondPageWithBookmark(page);
        await openBookmarks(page);
        const pages = page.locator('#config-bm-rail [data-bm-rail="page"]');
        expect(await pages.count(), 'the fixture has at least two pages').toBeGreaterThan(1);

        const second = pages.nth(1);
        const pageId = await second.getAttribute('data-value');
        const expected = Number(await second.locator('.config-bm-rail-count').innerText());
        const otherBefore = await pages.nth(0).locator('.config-bm-rail-count').innerText();

        await second.click();
        await expect(second).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => page.evaluate(() =>
            window.dashboardInstance.config.visibleBookmarks().length)).toBe(expected);
        const pageIds = await page.evaluate(() => [...new Set(
            window.dashboardInstance.config.visibleBookmarks().map((b) => String(b.pageId)))]);
        expect(pageIds).toEqual([pageId]);
        // Its own filter does not shrink the other entries.
        await expect(pages.nth(0).locator('.config-bm-rail-count')).toHaveText(otherBefore);

        // A token names it, and clears it.
        await page.click(`#config-bm-rail [data-bm-rail-clear="page"]`);
        await expect(second).toHaveAttribute('aria-pressed', 'false');
    });

    test('a view in the rail is the cleanup filter, and survives a reload', async ({ page }) => {
        await openBookmarks(page);
        await page.click('#config-bm-rail [data-bm-rail="cleanup"][data-value="untagged"]');
        await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('filter=untagged');
        const rows = await page.evaluate(() => window.dashboardInstance.config.visibleBookmarks()
            .every((b) => !(b.tags || []).some((t) => String(t).trim())));
        expect(rows).toBe(true);
        await page.reload();
        await page.waitForSelector('#config-bm-rail [data-bm-rail="cleanup"][data-value="untagged"][aria-pressed="true"]', { timeout: 15_000 });
    });

    test('two tags widen the list, and each is its own token', async ({ page }) => {
        await openBookmarks(page);
        const tags = page.locator('#config-bm-rail [data-bm-rail="tag"]');
        test.skip(await tags.count() < 2, 'fixture has fewer than two tags');
        const a = await tags.nth(0).getAttribute('data-value');
        const b = await tags.nth(1).getAttribute('data-value');
        await tags.nth(0).click();
        const one = await page.evaluate(() => window.dashboardInstance.config.visibleBookmarks().length);
        await page.locator(`#config-bm-rail [data-bm-rail="tag"][data-value="${b}"]`).click();
        const two = await page.evaluate(() => window.dashboardInstance.config.visibleBookmarks().length);
        expect(two).toBeGreaterThanOrEqual(one);
        await expect(page.locator(`[data-bm-rail-clear="tag:${a}"]`)).toBeVisible();
        await expect(page.locator(`[data-bm-rail-clear="tag:${b}"]`)).toBeVisible();
    });

    test('the health facet filters on what health knows', async ({ page }) => {
        // One known-broken bookmark, as the health report describes it: the
        // facet is Health's own Broken filter now, read from that report.
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.allBookmarks?.length > 0, null, { timeout: 15_000 });
        const url = await page.evaluate(() => window.dashboardInstance.allBookmarks[0].url);
        await page.route('**/api/bookmark-health**', (route) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                generatedAt: Date.now(),
                summary: { brokenCount: 1 },
                issues: [{ url, status: 'broken', flags: ['broken'], score: 20, brokenSince: Date.now() - 1000, reasons: [] }],
            }),
        }));
        await openBookmarks(page);
        const broken = page.locator('#config-bm-rail [data-bm-rail="health"][data-value="broken"]');
        await expect(broken.locator('.config-bm-rail-count')).toHaveText('1');
        await broken.click();
        await expect.poll(() => page.evaluate(() =>
            window.dashboardInstance.config.visibleBookmarks().map((b) => b.url))).toEqual([url]);
        await expect.poll(() => page.evaluate(() => window.location.hash)).toContain('health=broken');
    });

    test('a facet with nothing left is dimmed, not hidden', async ({ page }) => {
        await openBookmarks(page);
        await page.fill('#config-bm-search', 'zzzznothingmatches');
        const firstPage = page.locator('#config-bm-rail [data-bm-rail="page"]').first();
        await expect(firstPage).toHaveClass(/is-empty/);
        await expect(firstPage.locator('.config-bm-rail-count')).toHaveText('0');
    });

    test('a long category name is shown whole, wrapped rather than cut', async ({ page }) => {
        const headers = { 'X-NextDash-Token': WRITE_TOKEN };
        const pages = await (await page.request.get('/api/pages')).json();
        const pid = pages[0].id;
        const catsBefore = await (await page.request.get(`/api/categories?page=${pid}`)).json();
        const bmsBefore = await (await page.request.get(`/api/bookmarks?page=${pid}`)).json();
        const name = 'selfhost-with-a-long-name';
        const id = 'rail-long-name-fixture';
        try {
            // Fixture setup over the API: a category and one bookmark in it.
            await page.request.post(`/api/categories?page=${pid}`, {
                data: [...catsBefore, { id, name, sortMode: 'order' }], headers,
            });
            await page.request.post(`/api/bookmarks?page=${pid}`, {
                data: [...bmsBefore, { name: 'Long name fixture', url: 'https://example.com/long-name', category: id }],
                headers,
            });
            await openBookmarks(page);
            const item = page.locator(`#config-bm-rail [data-bm-rail="category"][data-value$="${id}"]`);
            await expect(item).toHaveAttribute('title', new RegExp(`${name} \\(1\\)$`));
            const label = item.locator('.config-bm-rail-label');
            await expect(label).toHaveText(new RegExp(`${name}$`));
            expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
            const rail = page.locator('#config-bm-rail');
            const fit = await rail.evaluate((el) => ({
                vertical: el.scrollHeight <= el.clientHeight + 1,
                horizontal: el.scrollWidth <= el.clientWidth + 1,
            }));
            expect(fit).toEqual({ vertical: true, horizontal: true });
            expect((await rail.boundingBox()).width).toBeLessThanOrEqual(206);
        } finally {
            await page.request.post(`/api/bookmarks?page=${pid}`, { data: bmsBefore, headers });
            await page.request.post(`/api/categories?page=${pid}`, { data: catsBefore, headers });
        }
    });
});

test.describe('the Views and the groups under them', () => {
    const rows = [
        { name: 'One', url: 'https://one.example/', pageId: 1, category: 'a', tags: ['x'] },
        { name: 'Two', url: 'https://two.example/', pageId: 1, category: 'a', tags: ['x'] },
        { name: 'Three', url: 'https://three.example/', pageId: 1, category: 'a', tags: [] },
    ];

    test('All counts what it would show, under a view and with another filter on', async ({ page }) => {
        await openBookmarksWithRows(page, rows);
        const all = page.locator('#config-bm-rail [data-bm-rail="cleanup"][data-value=""]');
        await expect(all.locator('.config-bm-rail-count')).toHaveText('3');
        await expect(all).not.toHaveClass(/is-empty/);
        // A view narrows the list, not what All leads back to.
        await page.locator('#config-bm-rail [data-bm-rail="cleanup"][data-value="untagged"]').click();
        await expect(page.locator('#config-bm-list .config-bm-row')).toHaveCount(1);
        await expect(all.locator('.config-bm-rail-count')).toHaveText('3');
        await all.click();
        // A tag does narrow it: All stays within the other filters.
        await page.locator('#config-bm-rail [data-bm-rail="tag"][data-value="x"]').click();
        await expect(all.locator('.config-bm-rail-count')).toHaveText('2');
    });

    test('every group stands clear of the one above it', async ({ page }) => {
        await openBookmarksWithRows(page, rows);
        // Polled: the view's stylesheet can land after its rows, and the rail
        // is drawn again when the health report comes in.
        const smallest = () => page.locator('#config-bm-rail .config-bm-rail-group').evaluateAll((list) => {
            const gaps = list.slice(1).map((group, i) => Math.round(group.getBoundingClientRect().top - list[i].getBoundingClientRect().bottom));
            return gaps.length > 1 ? Math.min(...gaps) : -1;
        });
        await expect.poll(smallest).toBeGreaterThanOrEqual(8);
    });
});
