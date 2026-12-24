// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/*
 * A theme colour made with color-mix() reads back as color(srgb 0.8 0.8 0.6),
 * from 0 to 1. The chart took those for 0 to 255, so the second series of bars
 * in Statistics was black, beside a legend in another colour.
 */
test('the second series of bars has the colour its legend shows', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.allBookmarks?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => {
        const day = 86_400_000;
        const now = Date.now();
        window.dashboardInstance.allBookmarks.forEach((b, i) => {
            b.createdAt = now - (60 + (i % 3) * 30) * day;
            b.openCount = 3;
            b.lastOpened = now - day;
        });
        window.dashboardInstance.config.openConfigView('stats');
    });
    await page.locator('[data-stats-tab="collection"]').click();
    const panel = page.locator('.config-stats-panel', { hasText: 'What you save and keep using' });
    await expect(panel.locator('.nd-chart canvas')).toBeVisible();

    const colours = () => panel.evaluate((el) => {
        /** Any CSS colour as [r, g, b], read from a painted pixel. */
        const rgb = (/** @type {string} */ css) => {
            const c = document.createElement('canvas');
            c.width = c.height = 1;
            const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
            ctx.fillStyle = css;
            ctx.fillRect(0, 0, 1, 1);
            return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
        };
        const swatch = /** @type {Element} */ (el.querySelector('.config-chart-swatch--b'));
        const want = rgb(getComputedStyle(swatch).backgroundColor);
        const canvas = /** @type {HTMLCanvasElement} */ (el.querySelector('.nd-chart canvas'));
        const { data } = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).getImageData(0, 0, canvas.width, canvas.height);
        // Bars are painted at three quarters, which nothing else in the chart is.
        let same = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (Math.abs(data[i + 3] - 191) <= 2 && want.every((v, k) => Math.abs(data[i + k] - v) <= 4)) same += 1;
        }
        return { want, same };
    });
    await expect.poll(async () => (await colours()).same).toBeGreaterThan(50);
});
