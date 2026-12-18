// The highlights of v1.36.0: pin for a while, the featured bookmark, usage
// heat and Share as image. See tests/whats-new-media.spec.js. Run it over the
// seed of scripts/make-manual-seed.sh, never over ./data-demo.
const FEATURED_URL = 'https://gitlab.com/';

const rowOf = (page, url) => page.locator(`.category:not([data-smart-collection]) .bookmark-link[data-bookmark-url="${url}"]`).first();

/** Right-click until the menu is up: a render just after load redraws the rows. */
async function openRowMenu(page, row, action) {
    for (let i = 0; i < 8; i += 1) {
        // The pointer goes to the row itself: no scrolling to it, so the page stays where the crop was measured.
        const box = await row.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
        if (await page.locator(`#bookmark-context-menu [data-action="${action}"]`).isVisible().catch(() => false)) return;
        // Pacing for the capture, not a condition: a render that lands late closes the menu again.
        await page.waitForTimeout(400);
    }
    throw new Error('the row menu did not stay open');
}

module.exports = {
    shots: [
        {
            slug: 'pin-for-a-while',
            kind: 'video',
            alt: 'The right-click menu on a bookmark with the Pin choices, and the link then showing in a Pinned for now block at the top of the page',
            viewport: { width: 1280, height: 800 },
            // The block and the category the row is in, with the column beside them for the menu.
            // Kept clear of the bottom 90px of the frame: headless Chrome leaves it grey in a recording.
            target: (page) => [
                // The top of the page, so the whole menu (it opens upwards from the row) stays in the frame.
                page.locator('.header-identity'),
                page.locator('.category[data-category-id="__smart_pinned_until__"]'),
                page.locator('.category[data-category-id="code"]'),
                page.locator('.dashboard-widget[data-widget-type="glances"]').first(),
            ],
            async setup(page, { openDashboard }) {
                await openDashboard(page);
            },
            async act(page) {
                const row = rowOf(page, 'https://gitlab.com/').locator('.bookmark-open');
                await openRowMenu(page, row, 'pin');
                await page.locator('#bookmark-context-menu [data-action="pin"]').hover();
                // Pacing for the capture, not a condition: the hover state gets time to show before the click.
                await page.waitForTimeout(500);
                await page.locator('#bookmark-context-menu [data-action="pin"]').click();
                const tonight = page.locator('#bookmark-pin-menu [data-pin-choice="tonight"]');
                await tonight.waitFor();
                await tonight.hover();
                // Pacing for the capture, not a condition: the hover state gets time to show before the click.
                await page.waitForTimeout(900);
                await tonight.click();
                await page.locator('.category[data-category-id="__smart_pinned_until__"]').waitFor();
                // Pacing for the capture, not a condition: the new section settles before the frame is taken.
                await page.waitForTimeout(1_200);
            },
        },
        {
            slug: 'featured-bookmark',
            kind: 'image',
            alt: 'A Code category on the dashboard with GitLab as a wide featured card at the top, with its picture, description and address',
            viewport: { width: 1280, height: 800 },
            target: (page) => page.locator('.category[data-category-id="code"]'),
            async setup(page, { openDashboard }) {
                await openDashboard(page);
                const row = rowOf(page, FEATURED_URL).locator('.bookmark-open');
                await openRowMenu(page, row, 'feature');
                await page.locator('#bookmark-context-menu [data-action="feature"]').click();
                await page.locator('.category[data-category-id="code"] .bookmark-link.bookmark-featured').waitFor();
                await page.locator('.bookmark-featured-image').first().waitFor();
                // Pacing for the capture, not a condition: the picture finishes loading.
                await page.waitForTimeout(1_000);
                await page.mouse.move(5, 795);
                await page.evaluate(() => window.scrollTo(0, 0));
                // Pacing for the capture, not a condition: the page settles after the scroll reset.
                await page.waitForTimeout(300);
            },
        },
        {
            slug: 'usage-heat',
            kind: 'video',
            alt: 'The dashboard with every bookmark tinted by how often it was opened, and the legend from Rarely to Often, switched on and off with Shift+D',
            viewport: { width: 1280, height: 800 },
            async setup(page, { openDashboard }) {
                await openDashboard(page);
                await page.evaluate(() => document.activeElement?.blur?.());
                // The one-time explainer, answered the way a reader answers it, before the recording.
                await page.keyboard.press('Shift+D');
                const intro = page.locator('.coach-note[data-coach-note="usage-heat-intro"]');
                await intro.getByRole('button', { name: 'Got it' }).click();
                await intro.waitFor({ state: 'detached' });
                await page.keyboard.press('Shift+D');
                await page.locator('#usage-heat-legend').waitFor({ state: 'detached' });
                // Pacing for the capture, not a condition: the last frame of the setup is a calm page.
                await page.waitForTimeout(600);
            },
            // The top of the grid, clear of the toast in the corner and of the grey bottom of a Chrome recording.
            target: (page) => [
                page.locator('#usage-heat-legend'),
                page.locator('.category').first(),
                page.locator('.category[data-category-id="code"]'),
                page.locator('.dashboard-widget[data-widget-type="glances"]').first(),
            ],
            async act(page) {
                await page.keyboard.press('Shift+D');
                await page.locator('#usage-heat-legend').waitFor();
                // Pacing for the capture, not a condition: the tinted page is on screen long enough to read.
                await page.waitForTimeout(2_200);
                await page.keyboard.press('Shift+D');
                await page.locator('#usage-heat-legend').waitFor({ state: 'detached' });
                // Pacing for the capture, not a condition: the plain page is on screen before it is tinted again.
                await page.waitForTimeout(900);
                // On again, so the last frame (the poster) is the tinted page.
                await page.keyboard.press('Shift+D');
                await page.locator('#usage-heat-legend').waitFor();
                // Pacing for the capture, not a condition: the poster frame is held.
                await page.waitForTimeout(900);
            },
        },
        {
            slug: 'share-as-image',
            kind: 'image',
            alt: 'The Share as image window with a preview of the page and switches for what to hide',
            viewport: { width: 1280, height: 800 },
            target: (page) => page.locator('#app-modal.show .modal'),
            async setup(page, { openDashboard }) {
                await openDashboard(page);
                await page.getByRole('button', { name: 'Choose a page' }).dispatchEvent('click');
                await page.locator('#page-overview-postcard').click();
                await page.locator('.postcard-box').waitFor({ timeout: 15_000 });
                await page.locator('.postcard-image:not([hidden])').waitFor({ timeout: 15_000 });
                // Pacing for the capture, not a condition: the preview picture finishes painting.
                await page.waitForTimeout(800);
            },
        },
    ],
};
