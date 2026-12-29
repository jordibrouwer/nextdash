// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The tip that names the key for something you keep doing with the mouse (key-lessons.js).
 */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true && window.KeyLessons,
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

test('the fifth click names the key once; a key press does not count and the tips switch turns it off', async ({ page }) => {
    await load(page);
    const toast = page.locator('#app-notification.show');
    const count = () => page.evaluate(() => JSON.parse(localStorage.getItem(window.KeyLessons.STORE_KEY) || '{}')['help-button'] || 0);
    const button = page.locator('#help-button');
    const click = async () => { await button.click(); await page.keyboard.press('Escape'); };

    await page.evaluate(() => { window.dashboardInstance.settings.enableSessionTips = false; });
    await click();
    expect(await count()).toBe(0);
    await page.evaluate(() => { window.dashboardInstance.settings.enableSessionTips = true; });
    await button.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    expect(await count()).toBe(0);

    for (let i = 0; i < 4; i += 1) await click();
    expect(await count()).toBe(4);
    await click();
    await expect(toast).toContainText('? does the same as this click');
    await expect(toast.locator('kbd')).toHaveText('?');
    expect(await page.evaluate(() => window.DiscoverabilityState.hasSeenTip('key-lesson:help-button'))).toBe(true);
    await click();
    expect(await count()).toBe(0);
});
