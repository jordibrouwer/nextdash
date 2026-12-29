// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The bell row that offers a widget for a service you have a bookmark to
 * (service-widget-notice.js): one service at a time, a new one at most once a
 * week, "No" for good per service, and the wizard opens with the address in it.
 */

const row = (page, app) => page.locator(`.notification-bell-row[data-bell-id="service-widget-${app}"]`);
const rows = (page) => page.locator('.notification-bell-row[data-bell-id^="service-widget-"]');

const JELLYFIN = { name: 'Films', url: 'http://jellyfin.home.lan:8096/web/index.html#/home' };
const SONARR = { name: 'Sonarr', url: 'http://192.168.1.10/sonarr/calendar' };

async function load(page, bookmarks, widgets = []) {
    await page.route('**/api/pages/*/blocks', (route) => (route.request().method() === 'GET'
        ? route.fulfill({ json: { widgets, order: [] } }) : route.continue()));
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true && window.ServiceWidgetNotice, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(({ list, kinds }) => {
        // Marks of a probe must not reach the shared data dir.
        window.DiscoverabilityState.schedulePersist = () => {};
        window.DiscoverabilityState.markBellRead(window.ServiceWidgetNotice.SLOT_ID, { count: 1 });
        window.FirstStart && (window.FirstStart.quiet = () => false);
        const d = window.dashboardInstance;
        d.allBookmarks = list.map((b) => ({ ...b, pageId: d.currentPageId }));
        d.widgets = kinds;
    }, { list: bookmarks, kinds: widgets });
}

async function openBell(page) {
    await page.evaluate(async () => {
        window.ServiceWidgetNotice.forget();
        await window.NotificationBell.refreshAll();
        window.NotificationBell.open();
    });
}

/** The current offer was made this many days ago. */
const age = (page, days) => page.evaluate((n) => {
    const { SLOT_ID } = window.ServiceWidgetNotice;
    const [app] = window.DiscoverabilityState.getBellRecord(SLOT_ID).read.ids;
    window.DiscoverabilityState.markBellRead(SLOT_ID, { count: 1, ids: [app, String(Date.now() - n * 86400000)] });
}, days);

test('one service at a time; No is for good and the next one waits a week', async ({ page }) => {
    await load(page, [SONARR, JELLYFIN]);
    await openBell(page);
    await expect(row(page, 'jellyfin')).toContainText('Jellyfin also has a widget');
    await expect(rows(page)).toHaveCount(1);

    await row(page, 'jellyfin').getByRole('button', { name: /^No/ }).click();
    await expect(rows(page)).toHaveCount(0);
    await age(page, 6);
    await openBell(page);
    await expect(rows(page)).toHaveCount(0);
    await age(page, 8);
    await openBell(page);
    await expect(row(page, 'sonarr')).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
});

test('no offer for a widget that is there, a public site or a port alone', async ({ page }) => {
    await load(page, [
        JELLYFIN,
        { name: 'Sonarr', url: 'https://sonarr.tv/' },
        { name: 'Something', url: 'http://192.168.1.10:7878/' },
    ], [{ id: 'w1', type: 'jellyfin-playing' }]);
    await openBell(page);
    await expect(rows(page)).toHaveCount(0);
});

test('Add the widget opens the connect screen with the address, and nothing is added yet', async ({ page }) => {
    await load(page, [SONARR]);
    await openBell(page);
    await row(page, 'sonarr').getByRole('button', { name: 'Add the widget' }).click();
    await expect(page.locator('[data-widget-wizard-screen="connect"][data-type="sonarr"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-widget-wizard-server]')).toHaveValue('http://192.168.1.10/sonarr');
    await expect(page.locator('[data-widget-wizard-secret]')).toBeFocused();
    expect(await page.evaluate(() => window.dashboardInstance.config.instance?._widgetWizard?.server
        ?? window.dashboardInstance.config._widgetWizard?.server)).toBe('http://192.168.1.10/sonarr');
});
