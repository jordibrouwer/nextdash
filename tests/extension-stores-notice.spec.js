// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The browser extension is in the Chrome Web Store and on Firefox Add-ons:
 * a window that opens once, a tip in the bell and a panel in Config → Overview.
 */
const SEEN_KEY = 'nextdash:extension-stores-seen';
const CHROME = 'https://chromewebstore.google.com/detail/nextdash-bookmark-saver/jpgmhccpiikhmbfljlflbnpjmdjcimip';
const FIREFOX = 'https://addons.mozilla.org/firefox/addon/nextdash-bookmark-saver/';
const dialog = (page) => page.locator('#app-modal.show .extension-stores-modal');
const row = (page) => page.locator('.notification-bell-row[data-bell-id="extension-stores"]');

async function load(page, { window: showWindow = false, bySource = { paste: 3 }, settings = {} } = {}) {
    await page.setViewportSize({ width: 1500, height: 950 });
    const res = await page.request.post('/api/settings', {
        data: {
            quickStart: { dismissed: true, visitedConfig: true, seenCheatsheet: true, seenAnalyticsNotice: true, analyticsChoiceMade: true },
            discoverabilityState: { seenSettingPromos: [], bell: {} },
            enableInboxExtensionNotice: true,
            ...settings,
        },
        headers: { 'X-NextDash-Token': WRITE_TOKEN },
    });
    expect(res.ok()).toBe(true);
    await page.route('**/api/inbox-stats', (route) => route.fulfill({ json: { total: 3, bySource } }));
    // The stores themselves are never visited.
    await page.context().route(/chromewebstore\.google\.com|addons\.mozilla\.org/, (route) => route.fulfill({ body: 'store' }));
    await markWhatsNewSeen(page);
    if (showWindow) {
        // Runs after the helper's own script; only on the first load, so a reload keeps the answer.
        await page.addInitScript((key) => {
            if (sessionStorage.getItem('window-test')) return;
            sessionStorage.setItem('window-test', '1');
            localStorage.removeItem(key);
        }, SEEN_KEY);
    }
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.settings && window.ExtensionStoresNotice, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    if (!showWindow) await dismissBlockingOverlays(page);
}

async function openBell(page) {
    await page.evaluate(() => window.NotificationBell.refreshAll());
    await page.evaluate(() => window.NotificationBell.open());
}

const worthTelling = (page) => page.evaluate(() => window.ExtensionStoresNotice.worthTelling());

test.describe('the browser extension stores', () => {
    test.describe.configure({ mode: 'serial' });

    test('the window opens once, with a link to each store', async ({ page }) => {
        await load(page, { window: true });
        await expect(dialog(page)).toBeVisible({ timeout: 25_000 });
        await expect(dialog(page).locator('[data-extension-store="chrome"]')).toHaveAttribute('href', CHROME);
        await expect(dialog(page).locator('[data-extension-store="firefox"]')).toHaveAttribute('href', FIREFOX);
        // The tests run in Chromium: that store is the reader's own.
        await expect(dialog(page).locator('.extension-store.is-own')).toHaveAttribute('data-extension-store', 'chrome');
        await dialog(page).getByRole('button', { name: 'Got it' }).click();
        await expect(dialog(page)).toHaveCount(0);

        await page.reload();
        await page.waitForFunction(() => window.ExtensionStoresNotice && window.dashboardInstance?.settings);
        expect(await page.evaluate(() => window.ExtensionStoresNotice.windowAnswered())).toBe(true);
        // Closing the window is no answer to the tip.
        await openBell(page);
        await expect(row(page)).toBeVisible();
    });

    test('a store opened from the bell takes the tip away', async ({ page, context }) => {
        await load(page);
        await openBell(page);
        await expect(row(page)).toContainText('Chrome Web Store');
        const popup = context.waitForEvent('page');
        await row(page).getByRole('button', { name: 'Firefox' }).click();
        await popup;
        await expect(row(page)).toHaveCount(0);
        expect(await worthTelling(page)).toBe(false);
    });

    test('Mark read lets the tip go for good', async ({ page }) => {
        await load(page);
        await openBell(page);
        await row(page).getByRole('button', { name: 'Mark read' }).click();
        await expect(row(page)).toHaveCount(0);
        await page.evaluate(() => window.NotificationBell.refreshAll());
        await expect(row(page)).toHaveCount(0);
    });

    test('nothing for someone who uses the extension, or switched the offer off', async ({ page }) => {
        await load(page);
        expect(await worthTelling(page)).toBe(true);
        await page.evaluate(() => { window.dashboardInstance.settings.enableInboxExtensionNotice = false; });
        expect(await worthTelling(page)).toBe(false);

        await load(page, { bySource: { extension: 1 } });
        expect(await worthTelling(page)).toBe(false);
    });

    test('Overview keeps both links', async ({ page, context }) => {
        await load(page);
        await page.evaluate(() => { window.location.hash = 'config'; });
        const panel = page.locator('.config-widget--extension');
        await expect(panel.locator('[data-extension-store="chrome"]')).toHaveAttribute('href', CHROME);
        const popup = context.waitForEvent('page');
        await panel.locator('[data-extension-store="firefox"]').click();
        await popup;
        await expect(panel).toBeVisible();
        expect(await worthTelling(page)).toBe(false);
    });

    test('the empty Inbox carries the extension line, and the setting hides it', async ({ page }) => {
        await load(page);
        await page.evaluate(() => window.dashboardInstance.inbox.load());
        const line = () => page.evaluate(() => window.dashboardInstance.inbox.renderEmptyState()
            .querySelector('.inbox-empty-extension a')?.textContent || '');
        expect(await line()).toBe('Save pages here with the browser extension.');
        await page.evaluate(() => { window.dashboardInstance.settings.enableInboxExtensionNotice = false; });
        expect(await line()).toBe('');
    });
});
