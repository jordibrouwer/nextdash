// @ts-check
/*
 * The MANUAL.md screenshots of v1.39: the rest screen, the two offers in the
 * bell and Depends on. Same harness as the other specs:
 *
 *   MANUAL_SHOTS=1 NEXTDASH_DATA_DIR=<seed> PW_WORKERS=8 \
 *     npx playwright test tests/manual-screenshots-v1-39.spec.js
 */
const { test, prepare, settle, crop, snap, openDashboard, DESKTOP, OUT, path } = require('./helpers/manual-shot-kit');
const { expect } = require('@playwright/test');

test.skip(!process.env.MANUAL_SHOTS, 'manual screenshots run on purpose only');
test.describe.configure({ mode: 'parallel' });
test.use({ viewport: DESKTOP, reducedMotion: 'reduce' });
test.setTimeout(120_000);

test('04 rest screen', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    await page.mouse.move(5, DESKTOP.height - 5);
    // As after the idle minutes, which a fixed clock never reaches.
    await page.evaluate(() => window.RestScreen.rest());
    await expect(page.locator('.rest-screen-text')).not.toBeEmpty();
    // Pacing for the capture, not a condition: the fade comes to rest first.
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT, '04-rest-screen.jpg'), type: 'jpeg', quality: 82 });
});

test('04 offers in the bell', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    // The seed has no service at home, so two are made up here.
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const marks = window.DiscoverabilityState;
        marks.schedulePersist = () => {};
        marks.markBellRead(window.MonitorOffer.SLOT_ID, { count: 1 });
        marks.markBellRead(window.ServiceWidgetNotice.SLOT_ID, { count: 1 });
        window.FirstStart && (window.FirstStart.quiet = () => false);
        d.allBookmarks = [
            { name: 'Paperless', url: 'http://192.168.1.20:8000/', openCount: 7, lastOpened: Date.now() },
            { name: 'Sonarr', url: 'http://192.168.1.10/sonarr/', openCount: 2 },
        ].map((b) => ({ ...b, pageId: d.currentPageId }));
        window.ServiceWidgetNotice.forget();
        await window.NotificationBell.refreshAll();
        window.NotificationBell.open();
    });
    const rows = page.locator('.notification-bell-row[data-bell-id="monitor-offer"], .notification-bell-row[data-bell-id^="service-widget-"]');
    await expect(rows).toHaveCount(2);
    // Only the two rows this is about, so they fit in one crop.
    await page.locator('.notification-bell-row:not([data-bell-id="monitor-offer"]):not([data-bell-id^="service-widget-"])').evaluateAll((all) => all.forEach((el) => el.remove()));
    // Pacing for the picture: the panel comes to rest first.
    await page.waitForTimeout(500);
    await crop(page, page.locator('.notification-bell-panel'), '04-bell-offers.jpg', 12);
});

test('12 depends on', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    await page.locator('.library-link-anchor').click();
    await settle(page);
    const row = page.locator('#config-bm-list .config-bm-row', { hasText: 'news.ycombinator.com' }).first();
    await row.locator('.config-bm-plant').click();
    const field = page.locator('[data-lvs-drawer-panel] [data-depends-on]');
    await page.locator('[data-lvs-drawer-panel] details', { has: page.locator('[data-depends-on]') }).first().locator('summary').click();
    await field.selectOption({ index: 1 });
    await field.scrollIntoViewIfNeeded();
    await snap(page, field.locator('xpath=ancestor::*[self::label or self::div][1]'), '12-depends-on.jpg', { pad: 10, keepFocus: true });
});
