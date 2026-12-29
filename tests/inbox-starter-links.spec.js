// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/** The example links of a new install are in the inbox, and in no number on the header. */
test('the inbox badge counts what you saved, not the examples', async ({ page }) => {
    const link = (id, url) => ({ id, url, title: id, addedAt: Date.now(), source: 'paste', tags: [] });
    let items = [link('inl_startera', 'https://a.example/'), link('inl_starterb', 'https://b.example/')];
    await page.route('**/api/inbox', (route) => (route.request().method() === 'GET'
        ? route.fulfill({ json: { version: 1, items } })
        : route.fallback()));
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.inbox?._itemsLoaded === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    const badge = page.locator('#page-inbox-badge');
    await expect(badge).not.toHaveClass(/is-inbox-badge-visible/);
    await expect(badge).toHaveText('');
    items = [link('inl_0123456789ab', 'https://mine.example/'), ...items];
    await page.evaluate(() => window.dashboardInstance.inbox.refreshBadge());
    await expect(badge).toHaveText('1');

    // The same once the view is open and its own module does the counting.
    await page.locator('#page-nav-inbox-btn').click();
    await page.waitForFunction(() => window.dashboardInstance.inbox.instance);
    expect(await page.evaluate(() => window.dashboardInstance.inbox.unreadCount())).toBe(1);
    expect(await page.evaluate(() => window.dashboardInstance.inbox.items.length)).toBe(3);
});

test('saving a setting does not read the inbox again', async ({ page }) => {
    let reads = 0;
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.inbox?._itemsLoaded === true, null, { timeout: 20_000 });
    page.on('request', (req) => { if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/inbox') reads += 1; });
    await page.evaluate(() => window.dashboardInstance.saveSettings());
    expect(reads).toBe(0);
});
