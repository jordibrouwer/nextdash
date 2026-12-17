// @ts-check
const { test, expect } = require('./fixtures');
const { WRITE_TOKEN, markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * Pin for a while: the menu asks how long, the bookmark shows in the
 * "Pinned for now" block, and when the end passes it is an ordinary row again.
 *
 * The clock is installed at noon today so "until tonight" is always ahead of
 * the server's real clock too (the server only cleans up past the real time).
 */
const STRIP = '.category[data-category-id="__smart_pinned_until__"]';
const IN_CATEGORY = '.category:not([data-smart-collection]) .bookmark-link';

/** The first ordinary row, followed by its address from then on: "first" moves. */
async function firstRow(page) {
    const url = await page.locator(IN_CATEGORY).first().getAttribute('data-bookmark-url');
    return { url, row: page.locator(`${IN_CATEGORY}[data-bookmark-url="${url}"] .bookmark-open`).first() };
}

/** Where a row sits among the ordinary rows of its own category. */
async function placeOf(page, url) {
    return page.evaluate((u) => {
        const link = [...document.querySelectorAll('.category:not([data-smart-collection]) .bookmark-link')].find((el) => el.getAttribute('data-bookmark-url') === u);
        const cat = link?.closest('.category');
        return cat ? { cat: cat.getAttribute('data-category-id'), at: [...cat.querySelectorAll('.bookmark-link')].indexOf(link) } : null;
    }, url);
}

/** Pins are stored; each test starts with none. */
async function clearPins(request) {
    const rows = await (await request.get('/api/bookmarks?page=1')).json();
    const updates = rows.filter((b) => b.pinned).map((b) => ({ url: b.url, fields: { pinned: false, pinnedUntil: 0 } }));
    if (!updates.length) return;
    const res = await request.patch('/api/bookmarks', { data: { page: 1, updates }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
    expect(res.ok()).toBe(true);
}

async function open(page) {
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    await page.clock.install({ time: noon });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

/**
 * Right-click until the menu is up. A render that lands just after the page is
 * ready redraws the rows and closes a menu opened on the old one.
 */
async function openRowMenu(page, row) {
    await expect(async () => {
        await row.click({ button: 'right' });
        await expect(page.locator('#bookmark-context-menu [data-action="pin"]')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    await page.locator('#bookmark-context-menu [data-action="pin"]').click();
}

test.beforeEach(async ({ request }) => { await clearPins(request); });

test('Until tonight puts the bookmark in the block, and midnight takes it out', async ({ page }) => {
    await open(page);
    await expect(page.locator(STRIP)).toHaveCount(0);

    const { url, row } = await firstRow(page);
    const before = await placeOf(page, url);
    await openRowMenu(page, row);
    await page.locator('#bookmark-pin-menu [data-pin-choice="tonight"]').click();

    await expect(page.locator(STRIP)).toBeVisible();
    await expect(page.locator(`${STRIP} .bookmark-link[data-bookmark-url="${url}"]`)).toHaveCount(1);
    // It keeps its own place too: the same row is in its category as well.
    await expect(page.locator(`${IN_CATEGORY}[data-bookmark-url="${url}"]`)).toHaveCount(1);
    expect(await placeOf(page, url)).toEqual(before);

    // The server holds the end time, not just the page.
    const stored = await (await page.request.get('/api/bookmarks?page=1')).json();
    const saved = stored.find((b) => b.url === url);
    expect(saved.pinned).toBe(true);
    expect(saved.pinnedUntil).toBeGreaterThan(Date.now());

    // Past midnight: the timer draws the page again without the pin.
    await page.clock.fastForward('13:00:00');
    await expect(page.locator(STRIP)).toHaveCount(0);
    const pinned = await page.evaluate((u) => window.dashboardInstance.bookmarks.find((b) => b.url === u)?.pinned, url);
    expect(pinned).toBeFalsy();
});

test('Unpin in the submenu takes it out of the block', async ({ page }) => {
    await open(page);
    const { row } = await firstRow(page);
    await openRowMenu(page, row);
    await page.locator('#bookmark-pin-menu [data-pin-choice="week"]').click();
    await expect(page.locator(STRIP)).toBeVisible();

    // The block's rows are real rows: the same menu opens on them.
    await page.locator(`${STRIP} .bookmark-link .bookmark-open`).first().click({ button: 'right' });
    await expect(page.locator('#bookmark-context-menu [data-action="pin"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#bookmark-context-menu')).toHaveCount(0);

    await openRowMenu(page, row);
    await expect(page.locator('#bookmark-pin-menu [data-pin-choice="week"]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('#bookmark-pin-menu [data-pin-choice="unpin"]').click();
    await expect(page.locator(STRIP)).toHaveCount(0);
});

/** The server's copy of one bookmark. */
async function stored(page, url) {
    const rows = await (await page.request.get('/api/bookmarks?page=1')).json();
    return rows.find((b) => b.url === url);
}

test('P on a timed pin unpins it, and Undo brings back the pin and the same end time', async ({ page }) => {
    await open(page);
    const { url, row } = await firstRow(page);
    await openRowMenu(page, row);
    await page.locator('#bookmark-pin-menu [data-pin-choice="week"]').click();
    await expect(page.locator(STRIP)).toBeVisible();
    const before = await stored(page, url);
    expect(before.pinned).toBe(true);
    expect(before.pinnedUntil).toBeGreaterThan(Date.now());

    // Focus puts the keyboard cursor on the row, as Tab would.
    const selected = () => page.evaluate(() => window.dashboardInstance.keyboardNavigation.getSelectedBookmark()?.url || '');
    await page.locator(`${IN_CATEGORY}[data-bookmark-url="${url}"] .bookmark-open`).focus();
    await expect.poll(selected).toBe(url);
    await page.keyboard.press('p');

    await expect(page.locator(STRIP)).toHaveCount(0);
    await expect.poll(async () => (await stored(page, url)).pinned).toBeFalsy();
    expect((await stored(page, url)).pinnedUntil || 0).toBe(0);

    // The notice offers Undo: the pin comes back with its own end, not "always".
    const undo = page.locator('#app-notification.show.has-action .app-notification-action');
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(page.locator(STRIP)).toBeVisible();
    await expect(page.locator(`${STRIP} .bookmark-link[data-bookmark-url="${url}"]`)).toHaveCount(1);
    await expect.poll(async () => (await stored(page, url)).pinned).toBe(true);
    expect((await stored(page, url)).pinnedUntil).toBe(before.pinnedUntil);
});

for (const id of ['tonight', 'weekend', 'week']) {
    test(`:pin ${id} from the palette pins the selected row until the ${id} end`, async ({ page }) => {
        await open(page);
        const { url } = await firstRow(page);
        const selected = () => page.evaluate(() => window.dashboardInstance.keyboardNavigation.getSelectedBookmark()?.url || '');
        await page.locator(`${IN_CATEGORY}[data-bookmark-url="${url}"] .bookmark-open`).focus();
        await expect.poll(selected).toBe(url);

        await page.keyboard.press(':');
        await page.keyboard.type(`pin ${id}`, { delay: 40 });
        await expect.poll(() => page.evaluate(() => {
            const s = window.dashboardInstance.searchComponent;
            const row = s.selectableMatches?.[s.selectedMatchIndex];
            return `${s.currentQuery}|${row?.name || row?.label || ''}`;
        })).toMatch(/^:pin .*\|.*pin/i);
        await page.keyboard.press('Enter');

        await expect.poll(async () => (await stored(page, url)).pinned, { timeout: 10_000 }).toBe(true);
        const want = await page.evaluate((w) => window.DashboardPinUntil.choices().find((c) => c.id === w).until, id);
        expect((await stored(page, url)).pinnedUntil).toBe(want);
        // Tonight, weekend and week are three different ends unless today is Sunday.
        expect(want).toBeGreaterThan(Date.now());
        await expect(page.locator(`${STRIP} .bookmark-link[data-bookmark-url="${url}"]`)).toHaveCount(1);
    });
}
