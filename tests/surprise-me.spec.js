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

/**
 * Extras for the rest of the entry points: tags across pages, several matching
 * categories, the dice on small categories and on keyboard focus.
 */
const TAG = `surprisetag${stamp}`;
const PAGE2_NAME = `Surprise Page ${stamp}`;
const HEADERS = { 'X-NextDash-Token': WRITE_TOKEN, 'Content-Type': 'application/json' };
const EXTRA = {
    tagOne: `https://surprise-tag-one-${stamp}.example`,
    tagTwo: `https://surprise-tag-two-${stamp}.example`,
    solo: `https://surprise-solo-${stamp}.example`,
    pairA: `https://surprise-pair-a-${stamp}.example`,
    pairB: `https://surprise-pair-b-${stamp}.example`,
    other: `https://surprise-other-cat-${stamp}.example`,
};

/** A second page, a tag on both pages, a one-row and a two-row category, a second "Surpri…" category. */
async function seedExtras(request) {
    const pages = await (await request.get('/api/pages')).json();
    let second = pages.find((p) => p.name === PAGE2_NAME);
    if (!second) {
        const id = Math.max(...pages.filter((p) => p.id < 999999).map((p) => p.id)) + 1;
        second = { id, name: PAGE2_NAME };
        expect((await request.post('/api/pages', { headers: HEADERS, data: [...pages, second] })).ok()).toBeTruthy();
    }
    const first = pages[0].id;
    const cats = await (await request.get(`/api/categories?page=${first}`)).json();
    const want = [['surprise-solo', 'Surprise Solo'], ['surprise-pair', 'Surprise Pair'], ['surprising-place', 'Surprising Place']];
    await request.post(`/api/categories?page=${first}`, {
        headers: HEADERS,
        data: [...cats.filter((c) => !want.some(([id]) => id === c.id)), ...want.map(([id, name]) => ({ id, name, icon: '' }))],
    });
    const mine = new Set(Object.values(EXTRA));
    const existing = (await (await request.get(`/api/bookmarks?page=${first}`)).json()).filter((b) => !mine.has(b.url));
    const bm = (name, url, category, tags) => ({ name, url, shortcut: '', category, tags, openCount: 0, createdAt: Date.now() });
    const res = await request.post(`/api/bookmarks?page=${first}`, {
        headers: HEADERS,
        data: [...existing,
            bm('Tag one', EXTRA.tagOne, 'surprise-solo', [TAG]),
            bm('Pair A', EXTRA.pairA, 'surprise-pair', []),
            bm('Pair B', EXTRA.pairB, 'surprise-pair', []),
            bm('Other cat', EXTRA.other, 'surprising-place', [])],
    });
    expect(res.ok()).toBeTruthy();
    const secondCats = await (await request.get(`/api/categories?page=${second.id}`)).json();
    await request.post(`/api/categories?page=${second.id}`, { headers: HEADERS, data: [...secondCats.filter((c) => c.id !== 'surprise-p2'), { id: 'surprise-p2', name: 'Surprise P2', icon: '' }] });
    const secondRows = (await (await request.get(`/api/bookmarks?page=${second.id}`)).json()).filter((b) => b.url !== EXTRA.tagTwo);
    const res2 = await request.post(`/api/bookmarks?page=${second.id}`, { headers: HEADERS, data: [...secondRows, bm('Tag two', EXTRA.tagTwo, 'surprise-p2', [TAG])] });
    expect(res2.ok()).toBeTruthy();
    return { first, second: second.id };
}

async function typeGoto(page, text) {
    await page.keyboard.press('>');
    await page.waitForSelector('.search-scope-rail', { timeout: 20_000 });
    await page.keyboard.type(text);
}

test(':goto #tag opens a bookmark carrying the tag, from either page, and a partial tag lists completions', async ({ page }) => {
    await seedExtras(page.request);
    await load(page);
    // The other page's bookmarks arrive with the deferred all-pages load.
    await expect.poll(() => page.evaluate((u) => (window.dashboardInstance.allBookmarks || []).some((b) => b.url === u), EXTRA.tagTwo), { timeout: 15_000 }).toBe(true);

    // A partial tag is completed, not opened: the open row needs the whole tag.
    await typeGoto(page, `:goto #${TAG.slice(0, 12)}`);
    const completion = page.locator('.search-match', { hasText: `#${TAG}` });
    await expect(completion).toBeVisible();
    await expect(completion).toContainText('2 bookmarks');
    expect(await opened(page)).toHaveLength(0);

    // Finish the tag by typing on: the rest of the name, then the whole thing is the answer.
    await page.keyboard.type(TAG.slice(12));
    const row = page.locator('.search-match', { hasText: `Open random bookmark tagged #${TAG}` });
    await expect(row).toBeVisible();
    await expect(row).toContainText('2 bookmarks');
    await page.keyboard.press('Enter');
    await expect.poll(() => opened(page)).toHaveLength(1);
    const first = (await opened(page))[0];
    expect([EXTRA.tagOne, EXTRA.tagTwo]).toContain(first);

    // Again: the same scope never repeats, so the other page's bookmark (or this one's) comes up.
    await typeGoto(page, `:goto #${TAG}`);
    await expect(page.locator('.search-match', { hasText: `Open random bookmark tagged #${TAG}` })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect.poll(() => opened(page)).toHaveLength(2);
    const second = (await opened(page))[1];
    expect([EXTRA.tagOne, EXTRA.tagTwo].sort()).toEqual([first, second].sort());
});

test(':goto cat: lists the matching categories as completions when several match', async ({ page }) => {
    await seedExtras(page.request);
    await load(page);
    await typeGoto(page, ':goto cat:surpri');
    const rows = page.locator('.search-match');
    for (const name of ['Surprise Zone', 'Surprising Place', 'Surprise Pair']) {
        await expect(rows.filter({ hasText: name }).first()).toBeVisible();
    }
    // Completions only: nothing is opened until one name is taken.
    await expect(page.locator('.search-match', { hasText: 'Open random bookmark from' })).toHaveCount(0);
    expect(await opened(page)).toHaveLength(0);
});

test('the dice is absent on a category with one bookmark and present with two', async ({ page }) => {
    await seedExtras(page.request);
    const zone = await load(page);
    const solo = page.locator('#dashboard-layout .category[data-category-id="surprise-solo"]');
    const pair = page.locator('#dashboard-layout .category[data-category-id="surprise-pair"]');
    await expect(solo.locator('.bookmark-link[data-bookmark-url]')).toHaveCount(1);
    await expect(pair.locator('.bookmark-link[data-bookmark-url]')).toHaveCount(2);

    await solo.locator('.category-title').hover();
    await expect(solo.locator('.category-surprise-btn')).toBeHidden();
    await pair.locator('.category-title').hover();
    await expect(pair.locator('.category-surprise-btn')).toBeVisible();
    await expect(zone.locator('.category-surprise-btn')).toHaveAttribute('aria-label', /Surprise Zone/);
});

test('with nothing to pick from the surprise says "Nothing to open." and opens nothing', async ({ page }) => {
    await load(page);
    // No row or command reaches this: the dice needs two rows and the :goto rows need a
    // non-empty pool. The shared pick function is the one place that answers it.
    await page.evaluate(() => window.DashboardCategorySort.surpriseOpen(window.dashboardInstance, 'empty-scope', []));
    await expect(page.locator('#app-notification')).toContainText('Nothing to open.');
    expect(await opened(page)).toHaveLength(0);
});

test('the dice shows when the category header gets keyboard focus', async ({ page }) => {
    await seedExtras(page.request);
    await load(page);
    const pair = page.locator('#dashboard-layout .category[data-category-id="surprise-pair"]');
    await page.evaluate(() => document.activeElement?.blur());
    const dice = pair.locator('.category-surprise-btn');
    await expect(dice).toBeAttached();
    // At rest it has no room and no colour.
    expect(await dice.evaluate((el) => getComputedStyle(el).opacity)).toBe('0');

    // Shift+Home on a row steps onto its category's header: the keyboard's way in.
    await pair.locator(`.bookmark-link[data-bookmark-url="${EXTRA.pairA}"] .bookmark-open`).focus();
    await page.keyboard.press('Shift+Home');
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[data-category-id="surprise-pair"] .category-title')))).toBe(true);
    await expect.poll(() => dice.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeGreaterThan(0.5);
    expect(await dice.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(8);
});
