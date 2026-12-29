// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The browser extension is in the Chrome Web Store and on Firefox Add-ons:
 * a card at the top right that stays until it is answered, a tip in the bell and a panel in Config → Overview.
 */
const SEEN_KEY = 'nextdash:extension-stores-closed';
const CHROME = 'https://chromewebstore.google.com/detail/nextdash-bookmark-saver/jpgmhccpiikhmbfljlflbnpjmdjcimip';
const FIREFOX = 'https://addons.mozilla.org/firefox/addon/nextdash-bookmark-saver/';
const card = (page) => page.locator('.extension-stores-card.show');
const row = (page) => page.locator('.notification-bell-row[data-bell-id="extension-stores"]');

async function load(page, { showCard = false, bySource = { paste: 3 }, settings = {} } = {}) {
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
    if (showCard) {
        // The helper's own script marks the card closed on every load; this runs after it and takes
        // that back, so what keeps the card away after its × is the answer the server holds.
        await page.addInitScript((key) => {
            localStorage.removeItem(key);
        }, SEEN_KEY);
    }
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.settings && window.ExtensionStoresNotice, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    if (!showCard) await dismissBlockingOverlays(page);
}

async function openBell(page) {
    await page.evaluate(() => window.NotificationBell.refreshAll());
    await page.evaluate(() => window.NotificationBell.open());
}

const worthTelling = (page) => page.evaluate(() => window.ExtensionStoresNotice.worthTelling());

test.describe('the browser extension stores', () => {
    test.describe.configure({ mode: 'serial' });

    test('the card stays until its × is used, also over a reload', async ({ page }) => {
        await load(page, { showCard: true });
        await expect(card(page)).toBeVisible({ timeout: 25_000 });
        await expect(card(page).locator('[data-extension-store="chrome"]')).toHaveAttribute('href', CHROME);
        await expect(card(page).locator('[data-extension-store="firefox"]')).toHaveAttribute('href', FIREFOX);
        // The tests run in Chromium: that store is the reader's own.
        await expect(card(page).locator('.extension-store.is-own')).toHaveAttribute('data-extension-store', 'chrome');
        // Neither Escape nor a click beside it is an answer.
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 500);
        await expect(card(page)).toBeVisible();
        // Another view hides it, and the bookmarks bring it back.
        await page.evaluate(() => { window.location.hash = 'config'; });
        await expect(card(page)).toBeHidden();
        await page.evaluate(() => { window.location.hash = '#1'; });
        await expect(card(page)).toBeVisible();

        await page.reload();
        await expect(card(page)).toBeVisible({ timeout: 25_000 });
        await card(page).getByRole('button', { name: 'Close' }).click();
        await expect(page.locator('.extension-stores-card')).toHaveCount(0);
        expect(await page.evaluate(() => window.ExtensionStoresNotice.cardAnswered())).toBe(true);
        await page.evaluate(() => window.DiscoverabilityState.persistNow());
        await page.reload();
        await page.waitForFunction(() => window.ExtensionStoresNotice && window.dashboardInstance?.settings);
        expect(await page.evaluate(() => window.ExtensionStoresNotice.cardAnswered())).toBe(true);
        // Closing the card is no answer to the tip.
        await openBell(page);
        await expect(row(page)).toBeVisible();
    });

    test('a store opened from the card takes the card and the tip away', async ({ page, context }) => {
        await load(page, { showCard: true });
        await expect(card(page)).toBeVisible({ timeout: 25_000 });
        const popup = context.waitForEvent('page');
        await card(page).locator('[data-extension-store="firefox"]').click();
        await popup;
        await expect(page.locator('.extension-stores-card')).toHaveCount(0);
        expect(await worthTelling(page)).toBe(false);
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

    test('no tip for someone who uses the extension, or switched the offer off', async ({ page }) => {
        await load(page);
        expect(await worthTelling(page)).toBe(true);
        await page.evaluate(() => { window.dashboardInstance.settings.enableInboxExtensionNotice = false; });
        expect(await worthTelling(page)).toBe(false);

        await load(page, { bySource: { extension: 1 } });
        expect(await worthTelling(page)).toBe(false);
    });

    test('someone who used the extension gets the card once, with the way out of an old copy', async ({ page }) => {
        await load(page, { showCard: true, bySource: { extension: 2 } });
        await expect(card(page)).toBeVisible({ timeout: 25_000 });
        await expect(card(page).locator('[data-extension-old-copy]')).toContainText('remove that copy first');
        // The tip in the bell is for who has yet to find the extension.
        await openBell(page);
        await expect(row(page)).toHaveCount(0);
        await page.evaluate(() => window.NotificationBell.close?.());
        await card(page).getByRole('button', { name: 'Close' }).click();
        await expect(page.locator('.extension-stores-card')).toHaveCount(0);
        expect(await page.evaluate(() => window.ExtensionStoresNotice.cardAnswered())).toBe(true);
    });

    test('a newcomer reads nothing about an old copy', async ({ page }) => {
        await load(page, { showCard: true });
        await expect(card(page)).toBeVisible({ timeout: 25_000 });
        await expect(card(page).locator('[data-extension-old-copy]')).toHaveCount(0);
    });

    test('no card when the server cannot say whether the extension is used', async ({ page }) => {
        await load(page);
        await page.route('**/api/inbox-stats', (route) => route.fulfill({ status: 500, body: '' }));
        await page.reload();
        await page.waitForFunction(() => window.ExtensionStoresNotice && window.dashboardInstance?.settings);
        expect(await page.evaluate(() => window.ExtensionStoresNotice.cardWanted())).toBe(false);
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
