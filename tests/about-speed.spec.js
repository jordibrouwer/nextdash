// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * Config → About → Install: this visit's load figures and what keeps asking,
 * with a switch that slows every one of those timers (pace.js).
 */
async function openInstall(page) {
    await page.waitForSelector('[data-about-tab="install"]');
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.locator('[data-about-tab="install"]').click();
    await expect(page.locator('[data-speed-panel]')).toBeVisible();
}

const bellEvery = (page) => page.evaluate(() => window.NextdashPace.list().find((e) => e.id === 'bell')?.everyMs);

test('the figures are shown, and Calmer doubles the intervals until put back', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/#config/about');
    await openInstall(page);

    await expect(page.locator('[data-speed-fact="load"]')).toContainText(/\d s/);
    await expect(page.locator('[data-speed-fact="requests"]')).toContainText(/\d/);
    await expect(page.locator('.config-pace-row').first()).toBeVisible();
    const normal = await bellEvery(page);
    expect(normal).toBeGreaterThan(0);

    await page.locator('[data-about-action="calmer"]').click();
    await expect.poll(() => bellEvery(page).catch(() => null), { timeout: 15_000 }).toBe(normal * 2);

    await openInstall(page);
    await expect(page.locator('[data-about-action="calmer"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-about-action="calmer"]').click();
    await expect.poll(() => bellEvery(page).catch(() => null), { timeout: 15_000 }).toBe(normal);
});
