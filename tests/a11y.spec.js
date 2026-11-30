// @ts-check
const { test, expect } = require('./fixtures');
const {
    WRITE_TOKEN, markWhatsNewSeen, prepareDashboardInteraction, dismissBlockingOverlays,
    dismissOnboardingIfPresent, waitForConfigReady,
} = require('./e2e-helpers');
const { checkA11y } = require('./helpers/a11y');

/**
 * axe-core on the dashboard, the search panel, Config and the Inbox, in one
 * dark and one light theme, on a desktop window and a phone.
 * See tests/helpers/a11y.js for what fails and what is allowed.
 */

const THEMES = ['look-ocean-dark', 'look-ocean-light'];
const CONFIG_SECTIONS = [
    'overview', 'appearance', 'behavior', 'bookmarks', 'structure', 'widgets', 'finders',
    'monitoring', 'containers', 'inbox', 'stats', 'data-backups', 'logs', 'help', 'about',
];
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const headers = { 'X-NextDash-Token': WRITE_TOKEN };

async function useTheme(page, theme) {
    const response = await page.request.post('/api/settings', { data: { theme, autoDarkMode: false }, headers });
    expect(response.ok()).toBe(true);
}

async function seedInbox(request) {
    for (const [url, title] of [
        ['https://a11y-one.example.com/article', 'An article to read'],
        ['https://a11y-two.example.com/', 'Another saved link'],
    ]) {
        const response = await request.post('/api/inbox', { data: { url, title }, headers });
        // 409: an earlier test in this file already saved it.
        expect(response.ok() || response.status() === 409, `HTTP ${response.status()}`).toBe(true);
    }
}

async function openDashboard(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await prepareDashboardInteraction(page);
    await expect(page.locator('.bookmark-link').first()).toBeVisible();
}

async function openConfig(page, section) {
    await page.evaluate((name) => window.dashboardInstance.config.openConfigView(name), section);
    await expect(page.locator('.config-view').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
}

async function openInbox(page) {
    await page.evaluate(() => window.dashboardInstance.inbox.openInboxView());
    await expect(page.locator('.inbox-layout')).toBeVisible();
    await expect(page.getByText('An article to read').first()).toBeVisible();
}

test.use({ reducedMotion: 'reduce' });

for (const theme of THEMES) {
    test.describe(`accessibility, desktop, ${theme}`, () => {
        test.beforeEach(async ({ page }) => {
            await useTheme(page, theme);
        });

        test('dashboard and search panel', { tag: '@effects' }, async ({ page }) => {
            await openDashboard(page);
            await checkA11y(page, `dashboard (${theme})`);

            await page.locator('#search-button').click();
            await expect(page.locator('#shortcut-search.show')).toBeVisible();
            await checkA11y(page, `search panel, empty (${theme})`);
            await page.keyboard.type('git');
            await expect(page.locator('#search-matches .search-match').first()).toBeVisible();
            await checkA11y(page, `search panel, results (${theme})`);
            await page.keyboard.press('Escape');
            await expect(page.locator('#shortcut-search')).not.toHaveClass(/show/);

            await page.locator('#commands-button').click();
            await expect(page.locator('#search-matches .search-match').first()).toBeVisible();
            await checkA11y(page, `search panel, commands (${theme})`);
        });

        test('Config', async ({ page }) => {
            test.setTimeout(150_000);
            await openDashboard(page);
            await waitForConfigReady(page);
            for (const section of CONFIG_SECTIONS) {
                await openConfig(page, section);
                await checkA11y(page, `Config ${section} (${theme})`);
            }
        });

        test('Inbox', async ({ page, request }) => {
            await seedInbox(request);
            await openDashboard(page);
            await openInbox(page);
            await checkA11y(page, `Inbox (${theme})`);
        });
    });

    test.describe(`accessibility, phone, ${theme}`, () => {
        test.use(PHONE);

        test.beforeEach(async ({ page }) => {
            await useTheme(page, theme);
        });

        test('dashboard, search, Config and Inbox', async ({ page, request }) => {
            test.setTimeout(90_000);
            await seedInbox(request);
            await markWhatsNewSeen(page);
            await page.goto('/');
            await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
            await dismissOnboardingIfPresent(page);
            await dismissBlockingOverlays(page);
            await expect(page.locator('#mobile-tabbar')).toBeVisible();
            await checkA11y(page, `phone dashboard (${theme})`);

            await page.locator('#mobile-tabbar [data-tab="search"]').click();
            await expect(page.locator('#search-input-mobile')).toBeVisible();
            await page.locator('#search-input-mobile').pressSequentially('git');
            await expect(page.locator('#search-matches .search-match').first()).toBeVisible();
            await checkA11y(page, `phone search (${theme})`);
            await page.locator('#search-close-mobile').click();

            for (const tab of ['status', 'more']) {
                await page.locator(`#mobile-tabbar [data-tab="${tab}"]`).click();
                await expect(page.locator('#mobile-panel')).toBeVisible();
                await checkA11y(page, `phone ${tab} tab (${theme})`);
            }

            await page.locator('#mobile-tabbar [data-tab="home"]').click();
            await openInbox(page);
            await checkA11y(page, `phone Inbox (${theme})`);

            await waitForConfigReady(page);
            for (const section of ['overview', 'appearance', 'behavior']) {
                await openConfig(page, section);
                await checkA11y(page, `phone Config ${section} (${theme})`);
            }
        });
    });
}
