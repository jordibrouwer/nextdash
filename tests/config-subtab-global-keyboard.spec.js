// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady } = require('./e2e-helpers');

/**
 * Sub-tab strips already honour arrow keys when focused; these shortcuts work
 * from anywhere in the config panel so you can cycle tabs without tabbing back
 * to the strip first.
 */
async function openSection(page, section) {
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await waitForConfigReady(page);
    await page.evaluate((s) => { const c = window.dashboardInstance.config; if (s === 'appearance' || s === 'behavior') c[`${s}Tab`] = c[`${s}Tab`] || 'general'; return c.openConfigView(s); }, section);
}

test.describe('config sub-tab shortcuts from the panel', () => {
    test('Alt+Arrow cycles behavior sub-tabs', async ({ page }) => {
        await openSection(page, 'behavior');
        await expect(page.locator('[data-behavior-tab="general"][aria-selected="true"]')).toBeVisible();
        await page.locator('#config-section-panel').focus();

        await page.keyboard.press('Alt+ArrowRight');
        await expect(page.locator('[data-behavior-tab="search"][aria-selected="true"]')).toBeVisible();

        await page.keyboard.press('Alt+ArrowLeft');
        await expect(page.locator('[data-behavior-tab="general"][aria-selected="true"]')).toBeVisible();
    });

    test('[ and ] cycle Structure sub-tabs', async ({ page }) => {
        await openSection(page, 'structure');
        await expect(page.locator('[data-pt-tab="categories"][aria-selected="true"]')).toBeVisible();
        await page.locator('#config-section-panel').focus();

        await page.keyboard.press(']');
        await expect(page.locator('[data-pt-tab="pages"][aria-selected="true"]')).toBeVisible();

        await page.keyboard.press('[');
        await expect(page.locator('[data-pt-tab="categories"][aria-selected="true"]')).toBeVisible();
    });

    test('sub-tab shortcuts do nothing in sections without sub-tabs', async ({ page }) => {
        await openSection(page, 'bookmarks');
        await page.locator('#config-section-panel').focus();
        await page.keyboard.press('Alt+ArrowRight');
        await expect(page.locator('[data-config-section="bookmarks"][aria-selected="true"]')).toBeVisible();
    });

    // The key changed the address and left the old tab on screen.
    for (const [section, attr, first, second, shown] of [
        ['bookmarks', 'data-bm-tab', 'view', 'tags', ''],
        ['logs', 'data-logs-tab', 'server', 'trail', ''],
        ['about', 'data-about-tab', 'project', 'install', ''],
        ['unraid', 'data-unraid-tab', 'connection', 'how', '[data-unraid-panel="how"]'],
        ['glances', 'data-glances-tab', 'connection', 'page', '[data-glances-panel="page"]'],
        ['status-page', 'data-sp-tab', 'all', 'link', '[data-sp-panel="link"]'],
    ]) {
        test(`] draws the next tab of ${section}`, async ({ page }) => {
            await openSection(page, section);
            await expect(page.locator(`[${attr}="${first}"][aria-selected="true"]`)).toBeVisible();
            const body = () => page.locator('#config-section-panel').innerText();
            const before = await body();
            await page.locator('#config-section-panel').focus();
            await page.keyboard.press(']');
            await expect(page.locator(`[${attr}="${second}"][aria-selected="true"]`)).toBeVisible();
            await expect(page.locator(`[${attr}="${first}"][aria-selected="false"]`)).toBeVisible();
            await expect.poll(body).not.toBe(before);
            if (shown) await expect(page.locator(shown).first()).toBeVisible();
        });
    }

    test('a link to another tab of the open section draws it', async ({ page }) => {
        await openSection(page, 'data-backups');
        await page.locator('[data-db-tab="trash"]').click();
        await expect(page.locator('[data-db-tab="trash"][aria-selected="true"]')).toBeVisible();
        // What the bell's "Backups" button does: the tab, then the section.
        await page.evaluate(() => {
            const c = window.dashboardInstance.config;
            c.dbTab = 'backups';
            return c.openConfigView('data-backups');
        });
        await expect(page.locator('[data-db-tab="backups"][aria-selected="true"]')).toBeVisible();
        await expect(page.locator('[data-backup-toggle="autoBackupEnabled"]')).toBeVisible();
        expect(await page.evaluate(() => window.location.hash)).not.toContain('trash');
    });
});
