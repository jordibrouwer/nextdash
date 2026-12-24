// The highlights of v1.38.0: search in the browser extension, and three panels
// in Statistics. See tests/whats-new-media.spec.js. Run it over the seed of
// scripts/make-manual-seed.sh, never over ./data-demo.
const { expect } = require('@playwright/test');

const panel = (page, title) => page.locator('.config-stats-panel', { hasText: title });

/** Config → Statistics, on one tab, with these panels drawn and in view. */
async function openStatsPanels(page, { openDashboard, settle }, tab, titles) {
    await openDashboard(page);
    await page.locator('.config-link-anchor').click();
    await page.locator('[data-config-section="stats"]').click();
    await page.locator(`[data-stats-tab="${tab}"]`).click();
    // The tab draws again when its figures arrive, so a panel is looked up by its title.
    for (const title of titles) await expect(panel(page, title)).toBeVisible({ timeout: 15_000 });
    await settle(page);
    await panel(page, titles[0]).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // Pacing for the capture, not a condition: the charts are drawn and the scroll comes to rest.
    await page.waitForTimeout(1_200);
}

module.exports = {
    shots: [
        {
            slug: 'extension-search',
            kind: 'video',
            alt: 'The browser extension\'s popup: a search with a typing mistake finds the bookmarks, and the arrow keys walk through them',
            extension: 'popup.html',
            // The popup is 350 wide; twice that, so the text reads well in the window.
            viewport: { width: 700, height: 900 },
            target: (page) => [page.locator('#ext-search-input'), page.locator('#ext-search-hint')],
            async setup(page) {
                await page.addStyleTag({ content: 'html { zoom: 2; }' });
                await page.locator('#ext-search-input').click();
                // Pacing for the capture, not a condition: the popup is on screen before typing starts.
                await page.waitForTimeout(900);
            },
            async act(page) {
                await page.locator('#ext-search-input').pressSequentially('dokcer', { delay: 170 });
                await expect(page.locator('#ext-search-list [role="option"]').first()).toBeVisible({ timeout: 15_000 });
                // Pacing for the capture, not a condition: the results are on screen long enough to read.
                await page.waitForTimeout(1_100);
                for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp']) {
                    await page.keyboard.press(key);
                    // Pacing for the capture, not a condition: each step is seen.
                    await page.waitForTimeout(600);
                }
            },
        },
        {
            slug: 'usage-changes',
            kind: 'image',
            pad: 6,
            alt: 'Two panels in Statistics: the bookmarks opened more than last month, and the ones opened less, each with the number before and now',
            viewport: { width: 1440, height: 1100 },
            target: (page) => [panel(page, 'Opened more than last month'), panel(page, 'Opened less than last month')],
            setup: (page, kit) => openStatsPanels(page, kit, 'usage', ['Opened more than last month', 'Opened less than last month']),
        },
        {
            slug: 'keep-using',
            kind: 'image',
            pad: 6,
            alt: 'The panel What you save and keep using: per month the bookmarks saved, beside the ones still opened later',
            viewport: { width: 1440, height: 1000 },
            target: (page) => panel(page, 'What you save and keep using'),
            setup: (page, kit) => openStatsPanels(page, kit, 'collection', ['What you save and keep using']),
        },
        {
            slug: 'container-memory',
            kind: 'image',
            pad: 6,
            alt: 'The panel Container memory per day: a bar for every day, with the highest reading below',
            viewport: { width: 1440, height: 1000 },
            target: (page) => panel(page, 'Container memory per day'),
            setup: (page, kit) => openStatsPanels(page, kit, 'server', ['Container memory per day']),
        },
    ],
};
