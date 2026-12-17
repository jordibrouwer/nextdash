// @ts-check
/*
 * The MANUAL.md screenshots of v1.36.0: Pin for a while, a featured card, usage
 * heat, the Issues first sort, the Streaks card in Overview and the Share as
 * image window. Same harness as the other specs:
 *
 *   MANUAL_SHOTS=1 NEXTDASH_DATA_DIR=<seed> PW_WORKERS=8 \
 *     npx playwright test tests/manual-screenshots-v1-36.spec.js
 *
 * Every test has a server of its own over its own copy of the seed, so a pin
 * or a card made in one never shows in another.
 */
const { test, path, readJSON, writeJSON, fs, prepare, settle, shot, snap, crop, openDashboard, DESKTOP } = require('./helpers/manual-shot-kit');

test.skip(!process.env.MANUAL_SHOTS, 'manual screenshots run on purpose only');
test.describe.configure({ mode: 'parallel' });
test.use({ viewport: DESKTOP, reducedMotion: 'reduce' });
test.setTimeout(120_000);

const row = (page, name) => page.locator('#dashboard-layout .category:not([data-smart-collection="true"]) .bookmark-link', { hasText: name }).first();

/** Right-click until the menu is up: a render just after load redraws the rows. */
async function openRowMenu(page, name, action) {
    const item = page.locator(`#bookmark-context-menu [data-action="${action}"]`);
    for (let attempt = 0; attempt < 5 && !(await item.isVisible().catch(() => false)); attempt += 1) {
        await row(page, name).click({ button: 'right' });
        await item.waitFor({ state: 'visible', timeout: 2_000 }).catch(() => {});
    }
    await item.waitFor({ state: 'visible' });
    return item;
}

test('06 Pin for a while', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    await (await openRowMenu(page, 'GitLab', 'pin')).click();
    const list = page.locator('#bookmark-pin-menu');
    await list.waitFor({ state: 'visible' });
    // Pacing for the capture, not a condition: the list finishes opening before the frame is taken.
    await page.waitForTimeout(500);
    await crop(page, [row(page, 'GitLab'), list], '06-pin-for-a-while.jpg', 24);
    await list.locator('[data-pin-choice="week"]').click();
    const block = page.locator('.category[data-category-id="__smart_pinned_until__"]');
    await block.waitFor();
    // Pacing for the capture, not a condition: the block finishes sliding in.
    await page.waitForTimeout(800);
    await snap(page, block, '06-pinned-for-now.jpg', { pad: 24 });
});

test('06 A featured card', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    await (await openRowMenu(page, 'Codeberg', 'feature')).click();
    const category = page.locator('#dashboard-layout .category[data-category-id="code"]');
    const card = category.locator('.bookmark-link.bookmark-featured');
    await card.waitFor();
    await card.locator('.bookmark-featured-media').waitFor();
    // Pacing for the capture, not a condition: the picture finishes loading.
    await page.waitForTimeout(1_200);
    await snap(page, category, '06-featured-card.jpg', { pad: 24 });
});

test('06 Usage heat', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Shift+D');
    await page.locator('body.usage-heat').waitFor();
    // The one-time explainer: a reader reads it and answers it before looking at the page.
    const intro = page.locator('.coach-note[data-coach-note="usage-heat-intro"]');
    await intro.waitFor();
    await intro.getByRole('button', { name: 'Got it' }).click();
    await intro.waitFor({ state: 'detached' });
    await page.locator('#usage-heat-legend').waitFor();
    // The toast that says it is on goes away by itself, off the rows it covers.
    await page.locator('#app-notification').waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
    await shot(page, '06-usage-heat.jpg');
});

test('09 Issues first', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    const category = page.locator('#dashboard-layout .category[data-category-id="code"]');
    await category.locator('.category-sort-menu-btn').click();
    const menu = page.locator('.category-sort-menu').first();
    await menu.waitFor({ state: 'visible' });
    // Pacing for the capture, not a condition: the menu finishes opening.
    await page.waitForTimeout(500);
    await crop(page, [category.locator('.category-title').first(), menu], '09-issues-first.jpg', 24);
});

test.describe('the Streaks card', () => {
    test.use({
        dataTweak: {
            run(dir) {
                const day = (offset) => {
                    const d = new Date();
                    d.setDate(d.getDate() + offset);
                    const pad = (n) => String(n).padStart(2, '0');
                    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                };
                // Seventy days of a ledger: an Inbox that was left full 24 days ago, one
                // outage of 38 minutes 12 days ago, and a collection that grew to 104.
                const days = [];
                for (let offset = -70; offset <= 0; offset += 1) {
                    days.push({
                        date: day(offset),
                        inboxEmptyAtEnd: offset === -24 ? false : offset === 0 ? true : offset % 9 === -3 ? true : true,
                        outageMinutes: offset === -12 ? 38 : 0,
                        bookmarks: 90 + Math.floor((offset + 70) / 5),
                        inboxSeenAt: Date.now(),
                    });
                }
                const earned = {
                    'inbox-7': day(-56),
                    'uptime-7': day(-60),
                    'uptime-30': day(-40),
                    'bookmarks-100': day(-9),
                };
                fs.writeFileSync(path.join(dir, 'streaks.json'), JSON.stringify({ days, earned }), { mode: 0o600 });
                // An install that is four months old.
                const file = path.join(dir, 'settings.json');
                writeJSON(file, { ...readJSON(file), firstRunAt: Date.now() - 128 * 86_400_000 });
            },
        },
    });

    test('18 Streaks in Overview', async ({ page }) => {
        await prepare(page);
        await openDashboard(page);
        await page.locator('.config-link-anchor').click();
        await page.locator('[data-config-section="overview"]').click();
        const card = page.locator('.config-widget--streaks');
        await card.waitFor();
        await card.scrollIntoViewIfNeeded();
        await card.locator('.config-streak').first().waitFor();
        // Pacing for the capture, not a condition: the bars finish growing.
        await page.waitForTimeout(1_200);
        await snap(page, card, '18-streaks.jpg', { pad: 24 });
    });
});

test('09 Share as image', async ({ page }) => {
    await prepare(page);
    await openDashboard(page);
    // The page switcher's menu, as a reader opens it: the switcher's own button.
    await page.keyboard.press(':');
    await page.keyboard.type('postcard');
    await page.keyboard.press('Enter');
    const box = page.locator('.postcard-box');
    await box.waitFor();
    await page.locator('.postcard-image:not([hidden])').waitFor({ timeout: 30_000 });
    // Pacing for the capture, not a condition: the picture settles in its frame.
    await page.waitForTimeout(800);
    await snap(page, page.locator('.modal.postcard-modal, #app-modal.show .modal').first(), '09-share-as-image.jpg', { pad: 24 });
});
