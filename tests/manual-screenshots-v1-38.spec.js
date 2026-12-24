// @ts-check
/*
 * The MANUAL.md screenshots of v1.38.0: the panel "What you save and keep
 * using" and the browser extension's search, in its popup and its sidebar.
 * Same harness as the other specs:
 *
 *   MANUAL_SHOTS=1 NEXTDASH_DATA_DIR=<seed> PW_WORKERS=8 \
 *     npx playwright test tests/manual-screenshots-v1-38.spec.js
 *
 * The extension runs in a Chromium of its own, in a window: extensions do not
 * load headless. The sidebar is Firefox's, but its page is the same file.
 */
const { test, path, fs, OUT, prepare, settle, crop, openDashboard, DESKTOP } = require('./helpers/manual-shot-kit');
const { expect } = require('@playwright/test');
const { launchConfigured } = require('./helpers/extension');

test.skip(!process.env.MANUAL_SHOTS, 'manual screenshots run on purpose only');
test.describe.configure({ mode: 'parallel' });
test.use({ viewport: DESKTOP, reducedMotion: 'reduce' });
test.setTimeout(120_000);

test('18 what you save and keep using', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    await page.locator('.config-link-anchor').click();
    await page.locator('[data-config-section="stats"]').click();
    await page.locator('.config-subtab', { hasText: 'Collection' }).first().click();
    // The tab draws again when its figures arrive, so the panel is looked up by its title.
    const panel = page.locator('.config-stats-panel', { hasText: 'What you save and keep using' });
    await expect(panel).toContainText('still in use');
    await settle(page);
    await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    // Pacing for the capture, not a condition: the scroll comes to rest before the frame is taken.
    await page.waitForTimeout(500);
    await crop(page, [panel], '18-keep-using.jpg', 12);
});

/** A page of the extension at twice the pixels, dark as the other shots. */
async function extensionPage(launched, file, width, height) {
    const page = await launched.context.newPage();
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    const cdp = await launched.context.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    await page.goto(`chrome-extension://${launched.extensionId}/${file}`);
    return { page, cdp };
}

async function capture({ page, cdp }, name, width, last) {
    // Pacing for the capture, not a condition: icons and fonts are drawn before the frame is taken.
    await page.waitForTimeout(700);
    const height = await page.locator(last).evaluate((el) => Math.ceil(el.getBoundingClientRect().bottom) + 12);
    const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg', quality: 88, clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
}

test('21 extension search', async ({ baseURL }) => {
    const launched = await launchConfigured(baseURL);
    try {
        const popup = await extensionPage(launched, 'popup.html', 350, 640);
        await popup.page.locator('#ext-search-input').fill('dock');
        await expect(popup.page.locator('#ext-search-list [role="option"]').first()).toBeVisible({ timeout: 15_000 });
        await capture(popup, '21-extension-search.jpg', 350, '#ext-search-hint');
    } finally {
        await launched.close();
    }
});

test('21 extension sidebar', async ({ baseURL }) => {
    const launched = await launchConfigured(baseURL);
    try {
        const sidebar = await extensionPage(launched, 'sidebar.html', 350, 760);
        await expect(sidebar.page.locator('#sidebar-browse summary').first()).toBeVisible({ timeout: 15_000 });
        await capture(sidebar, '21-extension-sidebar.jpg', 350, '#sidebar-browse > :last-child');
    } finally {
        await launched.close();
    }
});
