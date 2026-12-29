// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The bell row that asks to monitor a service you open often (monitor-offer-notice.js).
 */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true && window.MonitorOffer,
        null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => {
        // Marks of a probe must not reach the shared data dir.
        window.DiscoverabilityState.schedulePersist = () => {};
        window.FirstStart && (window.FirstStart.quiet = () => false);
        window.dashboardInstance.settings.enableSessionTips = true;
    });
}

const row = (page) => page.locator('.notification-bell-row[data-bell-id="monitor-offer"]');

async function openBell(page, bookmarks) {
    await page.evaluate(async (list) => {
        const d = window.dashboardInstance;
        if (list) {
            window.DiscoverabilityState.markBellRead(window.MonitorOffer.SLOT_ID, { count: 1 });
            d.allBookmarks = list.map((b) => ({ ...b, pageId: d.currentPageId }));
        }
        await window.NotificationBell.refreshAll();
        window.NotificationBell.open();
    }, bookmarks);
}

const ageSlot = (page, days) => page.evaluate((n) => {
    const { SLOT_ID } = window.MonitorOffer;
    const [host] = window.DiscoverabilityState.getBellRecord(SLOT_ID).read.ids;
    window.DiscoverabilityState.markBellRead(SLOT_ID, { count: 1, ids: [host, String(Date.now() - n * 86400000)] });
}, days);

const PAPERLESS = { name: 'Paperless', url: 'http://192.168.1.20:8000/', openCount: 5, lastOpened: 2000 };
const GITEA = { name: 'Gitea', url: 'http://gitea.lan/', openCount: 9, lastOpened: 1000 };

test('no offer below five opens, for a public site, this machine or a service already checked', async ({ page }) => {
    await load(page);
    await openBell(page, [
        { ...PAPERLESS, openCount: 4 },
        { name: 'News', url: 'https://example.com/', openCount: 50 },
        { name: 'Local', url: 'http://localhost:3000/', openCount: 50 },
        GITEA,
        { name: 'Gitea admin', url: 'http://gitea.lan/admin', monitor: true },
    ]);
    await expect(row(page)).toHaveCount(0);
});

test('No is for good for that service, and the next one waits a week', async ({ page }) => {
    await load(page);
    await openBell(page, [GITEA, PAPERLESS]);
    await expect(row(page)).toContainText('You open Paperless often');
    await row(page).getByRole('button', { name: /^No/ }).click();
    await expect(row(page)).toHaveCount(0);
    await ageSlot(page, 6);
    await openBell(page);
    await expect(row(page)).toHaveCount(0);
    await ageSlot(page, 8);
    await openBell(page);
    await expect(row(page)).toContainText('You open Gitea often');
});

test('Yes switches monitoring on for that bookmark', async ({ page }) => {
    await load(page);
    const sent = [];
    await page.route('**/api/health/check-mode', (route) => {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ json: { monitorIntervalMinutes: 15 } });
    });
    await openBell(page, [PAPERLESS]);
    await row(page).getByRole('button', { name: 'Yes, monitor it' }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ url: PAPERLESS.url, mode: 'monitor' });
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.allBookmarks[0].monitor)).toBe(true);
});
