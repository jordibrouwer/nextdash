// @ts-check
const { test, expect } = require('./fixtures');
const {
    markWhatsNewSeen,
    dismissBlockingOverlays,
    dismissOnboardingIfPresent,
    resetDashboardData,
    WRITE_TOKEN,
} = require('./e2e-helpers');

/**
 * "Surprise me": the dice in a category header and `:goto cat:<name>` share one
 * pick. Opens are caught at the anchor click (what openBookmark ends in), so no
 * tab opens; Math.random is pinned so the pick is the first candidate.
 */
const CAT_ID = 'surprise-zone';
const stamp = Date.now();
const URLS = {
    bad: `https://surprise-bad-${stamp}.example`,
    one: `https://surprise-one-${stamp}.example`,
    two: `https://surprise-two-${stamp}.example`,
};
const OTHER_URL = `https://surprise-other-${stamp}.example`;

test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance != null, null, { timeout: 15_000 });
    await resetDashboardData(page);
    await page.close();
});

async function load(page) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.request.post('/api/settings', { data: { showStatus: true }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
    await page.route('**/api/ping*', (route) => {
        const bad = decodeURIComponent(route.request().url()).includes('surprise-bad');
        return route.fulfill({
            json: bad ? { status: 'offline', ping: null, errorDetail: 'Timeout' } : { status: 'online', ping: 12 },
        });
    });
    await page.addInitScript(() => {
        // @ts-ignore
        window.__opened = [];
        HTMLAnchorElement.prototype.click = function () { window.__opened.push(this.href); };
    });
    await markWhatsNewSeen(page);
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector('#dashboard-layout .category:not([data-smart-collection="true"])', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    await page.evaluate(async ({ urls, otherUrl }) => {
        const d = window.dashboardInstance;
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const json = { 'Content-Type': 'application/json' };
        const pageId = Number(d.currentPageId) || 1;
        const cats = await (await fetch(`/api/categories?page=${pageId}`)).json();
        await api(`/api/categories?page=${pageId}`, {
            method: 'POST',
            headers: json,
            body: JSON.stringify([...cats.filter((c) => c.id !== 'surprise-zone'), { id: 'surprise-zone', name: 'Surprise Zone', icon: '' }]),
        });
        // Earlier tests leave their seed behind: replace it, or the duplicate URL is a 409.
        const mine = new Set([...Object.values(urls), otherUrl]);
        const existing = (await (await fetch(`/api/bookmarks?page=${pageId}`)).json()).filter((b) => !mine.has(b.url));
        // The down one is first: with random pinned to 0 it is what a plain pick would return.
        const added = [urls.bad, urls.one, urls.two].map((url, i) => ({
            name: `Surprise ${i}`, url, shortcut: '', category: 'surprise-zone', checkStatus: true, openCount: 0, createdAt: Date.now(),
        }));
        added.push({ name: 'Surprise other', url: otherUrl, shortcut: '', category: '', openCount: 0, createdAt: Date.now() });
        const r = await api(`/api/bookmarks?page=${pageId}`, {
            method: 'POST', headers: json, body: JSON.stringify([...existing, ...added]),
        });
        if (!r.ok) throw new Error(`seed ${r.status}`);
        await d.loadPageBookmarks(pageId, { forceFetch: true });
        Math.random = () => 0;
    }, { urls: URLS, otherUrl: OTHER_URL });

    const category = page.locator(`#dashboard-layout .category[data-category-id="${CAT_ID}"]`);
    await expect(category.locator(`.bookmark-link[data-bookmark-url="${URLS.bad}"]`)).toHaveClass(/status-offline/, { timeout: 15_000 });
    return category;
}

const opened = (page) => page.evaluate(() => window.__opened.map((u) => u.replace(/\/$/, '')));

test('the dice opens a bookmark from its own category, skipping a down one, never twice in a row', async ({ page }) => {
    const category = await load(page);
    const dice = category.locator('.category-surprise-btn');
    await expect(dice).toHaveAttribute('aria-label', 'Surprise me: open a random bookmark from Surprise Zone');
    await expect(dice).toHaveAttribute('title', 'Surprise me');

    await category.locator('.category-title').hover();
    await expect(dice).toBeVisible();
    await dice.click();
    await expect.poll(() => opened(page)).toHaveLength(1);
    // Down bookmark skipped although random is 0 and it is first in the category.
    expect((await opened(page))[0]).toBe(URLS.one);

    await category.locator('.category-title').hover();
    await dice.click();
    await expect.poll(() => opened(page)).toHaveLength(2);
    // Same scope, so not the same bookmark again.
    expect((await opened(page))[1]).toBe(URLS.two);
});

test(':goto cat:<prefix> opens one from that category', async ({ page }) => {
    await load(page);
    await page.keyboard.press('>');
    await page.waitForSelector('.search-scope-rail', { timeout: 20_000 });
    await page.keyboard.type(':goto cat:surprise z');
    const row = page.locator('.search-match', { hasText: 'Open random bookmark from Surprise Zone' });
    await expect(row).toBeVisible();
    await expect(row).toContainText('3 bookmarks');
    await page.keyboard.press('Enter');
    await expect.poll(() => opened(page)).toHaveLength(1);
    const [url] = await opened(page);
    expect([URLS.one, URLS.two]).toContain(url);
    expect(url).not.toBe(OTHER_URL);
});
