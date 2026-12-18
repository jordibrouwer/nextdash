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
 * Usage heat: `:heat` in the search palette tints rows by opens in the last 90
 * days. The opens are made through the same endpoint a click reports to
 * (/api/track-open), because openLog is written by the server alone.
 */
const stamp = Date.now();
// Fresh URLs per test: a bookmark's open log outlives a re-save of its page.
let URLS = {};
const freshUrls = (tag) => ({
    often: `https://heat-often-${tag}-${stamp}.example`,
    some: `https://heat-some-${tag}-${stamp}.example`,
    never: `https://heat-never-${tag}-${stamp}.example`,
});
// Serial and in this order: the first :heat/Shift+D of the file is the one that explains itself.
test.describe.configure({ mode: 'serial' });
const headers = { 'X-NextDash-Token': WRITE_TOKEN };

test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance != null, null, { timeout: 15_000 });
    await resetDashboardData(page);
    await page.close();
});

async function seed(page, tag) {
    URLS = freshUrls(tag);
    await markWhatsNewSeen(page);
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector('#dashboard-layout .category', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId) || 1);
    const mine = new Set(Object.values(URLS));
    const existing = (await (await page.request.get(`/api/bookmarks?page=${pageId}`)).json()).filter((b) => !mine.has(b.url));
    const added = [URLS.often, URLS.some, URLS.never].map((url, i) => ({
        name: `Heat ${i}`, url, shortcut: '', category: '', openCount: 0, createdAt: Date.now(),
    }));
    const saved = await page.request.post(`/api/bookmarks?page=${pageId}`, { data: [...existing, ...added], headers });
    expect(saved.ok()).toBeTruthy();
    const list = await (await page.request.get(`/api/bookmarks?page=${pageId}`)).json();
    const open = async (url, times) => {
        for (let i = 0; i < times; i += 1) {
            const index = list.findIndex((b) => b.url === url);
            const r = await page.request.post('/api/track-open', { data: { pageId, index, url }, headers });
            expect(r.ok()).toBeTruthy();
        }
    };
    await open(URLS.often, 5);
    await open(URLS.some, 1);
    // openLog is what the Usage tab reads too: it must reach the browser.
    const after = await (await page.request.get(`/api/bookmarks?page=${pageId}`)).json();
    expect(after.find((b) => b.url === URLS.often).openLog).toHaveLength(5);
}

const heatOf = (page, url) => page.evaluate((u) => {
    const row = document.querySelector(`#dashboard-layout .bookmark-link[data-bookmark-url="${u}"]`);
    const v = row ? row.style.getPropertyValue('--heat') : null;
    return v ? Number(v) : 0;
}, url);

async function runHeat(page) {
    await page.keyboard.press('>');
    await page.waitForSelector('.search-scope-rail', { timeout: 20_000 });
    await page.keyboard.type(':heat');
    await expect(page.locator('.search-match', { hasText: /Usage heat/ })).toBeVisible();
    await page.keyboard.press('Enter');
}

const intro = (page) => page.locator('.coach-note[data-coach-note="usage-heat-intro"]');

test('Shift+D turns heat on and off, and the first time explains itself once', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(page, 'b');
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector(`#dashboard-layout .bookmark-link[data-bookmark-url="${URLS.often}"]`, { timeout: 15_000 });
    await dismissBlockingOverlays(page);
    // No row selected: focus is on the page.
    await page.evaluate(() => document.activeElement?.blur?.());

    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    await expect(intro(page)).toBeVisible();
    await expect(intro(page)).toHaveAttribute('role', 'dialog');
    await expect(intro(page)).toContainText('Rows are tinted by how often you opened them');
    await expect(intro(page).locator('kbd')).toHaveText('Shift+D');
    await expect(intro(page).getByRole('button', { name: 'Got it' })).toBeFocused();
    await intro(page).getByRole('button', { name: 'Got it' }).click();
    await expect(intro(page)).toHaveCount(0);
    // Remembered with the other one-time notes, on the server, so another browser knows too.
    await expect.poll(async () => (await (await page.request.get('/api/settings')).json()).discoverabilityState?.seenSettingPromos || [], { timeout: 10_000 })
        .toContain('usage-heat-intro');

    // Off and on again, and after a reload: no second explanation.
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    // The explainer must not come back: a sleep, because the check is that nothing appears.
    await page.waitForTimeout(500);
    await expect(intro(page)).toHaveCount(0);
    await page.reload();
    await page.waitForSelector('#dashboard-layout .category', { timeout: 15_000 });
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    // The explainer must not come back: a sleep, because the check is that nothing appears.
    await page.waitForTimeout(500);
    await expect(intro(page)).toHaveCount(0);
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
});

test(':heat tints rows by opens, shows a legend, and is gone after a second :heat and a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(page, 'a');
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector(`#dashboard-layout .bookmark-link[data-bookmark-url="${URLS.often}"]`, { timeout: 15_000 });
    await dismissBlockingOverlays(page);
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);

    await runHeat(page);
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    // The explainer was answered in the test before; it does not come back here.
    await expect(page.locator('.coach-note[data-coach-note="usage-heat-intro"]')).toHaveCount(0);
    const legend = page.locator('#usage-heat-legend');
    await expect(legend).toContainText('Often');
    await expect(legend).toContainText('Rarely');

    const often = await heatOf(page, URLS.often);
    const some = await heatOf(page, URLS.some);
    expect(often).toBeGreaterThan(some);
    expect(some).toBeGreaterThan(0);
    expect(await heatOf(page, URLS.never)).toBe(0);
    await expect(page.locator(`.bookmark-link[data-bookmark-url="${URLS.often}"]`).first()).toHaveAttribute('title', '5 opens in 90 days');
    await expect(page.locator(`.bookmark-link[data-bookmark-url="${URLS.never}"]`).first()).not.toHaveAttribute('title', /opens in 90 days/);

    // Off again through the same entry point.
    await runHeat(page);
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
    await expect(legend).toHaveCount(0);
    expect(await heatOf(page, URLS.often)).toBe(0);
    await expect(page.locator(`.bookmark-link[data-bookmark-url="${URLS.often}"]`).first()).not.toHaveAttribute('title', /opens in 90 days/);

    // The legend's close button, and a reload, both leave it off.
    await runHeat(page);
    await expect(legend).toBeVisible();
    await legend.locator('.usage-heat-legend-close').click();
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
    await runHeat(page);
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    await page.reload();
    await page.waitForSelector('#dashboard-layout .category', { timeout: 15_000 });
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
    await expect(page.locator('#usage-heat-legend')).toHaveCount(0);
});


/** Opens through the endpoint a click reports to, on any page. */
async function trackOpens(request, pageId, url, times) {
    for (let i = 0; i < times; i += 1) {
        const list = await (await request.get(`/api/bookmarks?page=${pageId}`)).json();
        const index = list.findIndex((b) => b.url === url);
        const r = await request.post('/api/track-open', { data: { pageId, index, url }, headers });
        expect(r.ok()).toBeTruthy();
    }
}

const heatIn = (page, blockId, url) => page.evaluate(({ id, u }) => {
    const row = document.querySelector(`#dashboard-layout .category[data-category-id="${id}"] .bookmark-link[data-bookmark-url="${u}"]`);
    if (!row) return null;
    const v = row.style.getPropertyValue('--heat');
    return v ? Number(v) : 0;
}, { id: blockId, u: url });

test('rows in the Pinned for now and Today blocks are tinted too', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(page, 'smart');
    const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId) || 1);
    // Both opened rows are pinned for a while, which lists them in "Pinned for now".
    const until = Date.now() + 3 * 864e5;
    const pinRes = await page.request.patch('/api/bookmarks', {
        headers,
        data: { page: pageId, updates: [URLS.often, URLS.some].map((url) => ({ url, fields: { pinned: true, pinnedUntil: until } })) },
    });
    expect(pinRes.ok()).toBeTruthy();
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissBlockingOverlays(page);
    const pinned = '__smart_pinned_until__';
    await expect(page.locator(`.category[data-category-id="${pinned}"] .bookmark-link[data-bookmark-url="${URLS.often}"]`)).toHaveCount(1);

    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    await expect.poll(() => heatIn(page, pinned, URLS.often)).toBeGreaterThan(0);
    const often = await heatIn(page, pinned, URLS.often);
    const some = await heatIn(page, pinned, URLS.some);
    expect(often).toBeGreaterThan(some);
    expect(some).toBeGreaterThan(0);
    // The same row in its own category carries the same tint.
    expect(await heatOf(page, URLS.often)).toBe(often);
    await expect(page.locator(`.category[data-category-id="${pinned}"] .bookmark-link[data-bookmark-url="${URLS.often}"]`)).toHaveAttribute('title', '5 opens in 90 days');

    // The Today block: opened rows score there too (if it lists them, it tints them).
    const today = '__smart_today__';
    await expect(page.locator(`.category[data-category-id="${today}"] .bookmark-link[data-bookmark-url="${URLS.often}"]`), 'Today block does not list the opened bookmark').toHaveCount(1);
    expect(await heatIn(page, today, URLS.often)).toBe(often);
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
    expect(await heatIn(page, pinned, URLS.often)).toBe(0);
    expect(await heatIn(page, today, URLS.often)).toBe(0);
});

test('switching page with heat on tints the new page by its own opens', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(page, 'pages');
    const second = await page.evaluate(async ({ stampName }) => {
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const list = await (await api('/api/pages')).json();
        const id = Math.max(...list.filter((p) => p.id < 999999).map((p) => p.id)) + 1;
        await api('/api/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([...list, { id, name: stampName }]) });
        return id;
    }, { stampName: `Heat Page ${stamp}` });
    const p2 = {
        hot: `https://heat-p2-hot-${stamp}.example`,
        warm: `https://heat-p2-warm-${stamp}.example`,
        cold: `https://heat-p2-cold-${stamp}.example`,
    };
    const saved = await page.request.post(`/api/bookmarks?page=${second}`, {
        headers,
        data: Object.values(p2).map((url, i) => ({ name: `P2 ${i}`, url, shortcut: '', category: '', openCount: 0, createdAt: Date.now() })),
    });
    expect(saved.ok()).toBeTruthy();
    await trackOpens(page.request, second, p2.hot, 3);
    await trackOpens(page.request, second, p2.warm, 1);

    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector(`#dashboard-layout .bookmark-link[data-bookmark-url="${URLS.often}"]`, { timeout: 15_000 });
    await dismissBlockingOverlays(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    await expect.poll(() => heatOf(page, URLS.often)).toBeGreaterThan(0);

    // The page tab, the way a reader switches.
    await page.getByRole('tab', { name: new RegExp(`Heat Page ${stamp}`) }).click();
    await page.waitForSelector(`#dashboard-layout .bookmark-link[data-bookmark-url="${p2.hot}"]`, { timeout: 15_000 });
    await expect(page.locator('body')).toHaveClass(/usage-heat/);
    // This page's scale: three opens is its top, one open is the middle of two.
    await expect.poll(async () => [await heatOf(page, p2.hot), await heatOf(page, p2.warm)]).toEqual([1, 0.5]);
    expect(await heatOf(page, p2.cold)).toBe(0);
    await expect(page.locator(`.bookmark-link[data-bookmark-url="${p2.hot}"]`).first()).toHaveAttribute('title', '3 opens in 90 days');

    // And back again.
    await page.getByRole('tab', { name: /main, page 1|^1$/ }).first().click();
    await page.waitForSelector(`#dashboard-layout .bookmark-link[data-bookmark-url="${URLS.often}"]`, { timeout: 15_000 });
    await expect.poll(() => heatOf(page, URLS.often)).toBeGreaterThan(0);
    expect(await heatOf(page, URLS.never)).toBe(0);
    await page.keyboard.press('Shift+D');
    await expect(page.locator('body')).not.toHaveClass(/usage-heat/);
});
