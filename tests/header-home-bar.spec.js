// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The home bar: a bar left of the clock that opens page 1 on the dashboard,
 * from every page and view. Config → Appearance → Header switches it off.
 */

const writeHeaders = { 'X-NextDash-Token': WRITE_TOKEN };

const bar = (page) => page.locator('#home-bar-btn');

const state = (page) => page.evaluate(() => {
    const d = window.dashboardInstance;
    return {
        view: d.activeView,
        first: Number(d.currentPageId) === Number(d.pages[0].id),
        scroll: window.scrollY,
        tags: (d._tagFilters || []).length,
    };
});

const home = { view: 'bookmarks', first: true, scroll: 0, tags: 0 };

async function open(page, hash = '') {
    await page.setViewportSize({ width: 1400, height: 800 });
    await markWhatsNewSeen(page);
    const pages = await (await page.request.get('/api/pages')).json();
    if (pages.length < 2) {
        const res = await page.request.post('/api/pages', {
            data: [...pages, { id: 2, name: 'second' }], headers: writeHeaders,
        });
        expect(res.ok()).toBe(true);
    }
    await page.goto(`/${hash}`);
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 1);
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await expect(bar(page)).toBeVisible();
}

test('from page 2 it opens page 1', async ({ page }) => {
    await open(page, '#2');
    await expect.poll(async () => (await state(page)).first).toBe(false);
    await bar(page).click();
    await expect.poll(() => state(page)).toEqual(home);
    await expect(page).toHaveURL(/#1$/);
});

test('from Config it opens page 1 on the dashboard', async ({ page }) => {
    await open(page, '#config/appearance/header');
    await expect.poll(async () => (await state(page)).view).toBe('config');
    await bar(page).click();
    await expect.poll(() => state(page)).toEqual(home);
});

test('from the tag view it drops the tags', async ({ page }) => {
    await open(page, '#1');
    await page.evaluate(() => window.dashboardInstance.setTagFilters(['nothing-has-this']));
    await expect.poll(async () => (await state(page)).view).toBe('tags');
    await bar(page).click();
    await expect.poll(() => state(page)).toEqual(home);
});

test('on page 1 already it scrolls to the top', async ({ page }) => {
    await open(page, '#1');
    await page.setViewportSize({ width: 1400, height: 300 });
    await page.evaluate(() => {
        document.body.style.minHeight = '3000px';
        window.scrollTo(0, 400);
    });
    await expect.poll(async () => (await state(page)).scroll).toBeGreaterThan(0);
    // The header scrolled away with the page, so the key press goes to the bar
    // without Playwright scrolling it into view first.
    await bar(page).evaluate((el) => el.focus({ preventScroll: true }));
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await state(page)).scroll).toBe(0);
});

test('it is a named button, 24 px wide at least, and works from the keyboard', async ({ page }) => {
    await open(page, '#2');
    await expect(page.getByRole('button', { name: /first page/i })).toBeVisible();
    const box = await bar(page).boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
    expect(box.x).toBeGreaterThanOrEqual(0);
    await bar(page).focus();
    await page.keyboard.press('Space');
    await expect.poll(() => state(page)).toEqual(home);
});

test('a phone has no home bar', async ({ page }) => {
    await open(page, '#1');
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(bar(page)).toBeHidden();
});

test('Config → Appearance → Header switches it off, and it stays off', async ({ page }) => {
    await open(page, '#config/appearance/header');
    const field = page.locator('[data-behavior-field="showHomeBar"]');
    await expect(field).toBeChecked();
    const saved = page.waitForResponse((r) => r.url().includes('/api/settings') && r.request().method() === 'POST');
    await field.uncheck();
    await saved;
    await expect(bar(page)).toBeHidden();
    await page.reload();
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 1);
    await expect(bar(page)).toBeHidden();
});
