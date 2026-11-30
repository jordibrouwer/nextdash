// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * Changing the language redraws all of Config, the section rail included. The
 * rail is kept between renders, so it stayed in the old language.
 */
test('the section rail follows a language change', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/#config/behavior');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    const select = page.locator('[data-behavior-field="language"]');
    const heading = page.locator('#config-nav-heading');
    const behavior = page.locator('[data-config-section="behavior"]');
    await expect(heading).toHaveText('Config sections');

    try {
        await select.selectOption('nl');
        await expect(heading).toHaveText('Config-onderdelen');
        await expect(behavior).toContainText('Gedrag');
        await expect(page.locator('.config-view-section-title')).toHaveText('Gedrag');
    } finally {
        await select.selectOption('en');
        await expect(heading).toHaveText('Config sections');
    }
});
