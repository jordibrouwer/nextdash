// @ts-check
/*
 * The MANUAL.md screenshots of the Garden (§16.7): the widget and the plant on
 * the Health tab. Same harness as the other specs:
 *
 *   MANUAL_SHOTS=1 NEXTDASH_DATA_DIR=<seed> PW_WORKERS=8 \
 *     npx playwright test tests/manual-screenshots-garden.spec.js
 *
 * The seed holds thirty days of checks, too few for a plant in bloom, so the
 * growth is made up here. The drawings come from scripts/make-garden-drawings.cjs.
 */
const { test, prepare, settle, crop, snap, openDashboard, DESKTOP, NOW } = require('./helpers/manual-shot-kit');
const { expect } = require('@playwright/test');

test.skip(!process.env.MANUAL_SHOTS, 'manual screenshots run on purpose only');
test.describe.configure({ mode: 'parallel' });
test.use({ viewport: DESKTOP, reducedMotion: 'reduce' });
test.setTimeout(120_000);

const at = (stage, clean, next, watched = 90) => ({ stage, clean, next, watched });
// Every state once at least, the drooping one included.
const GROWTH = {
    'github.com': at(3, 90, 0),
    'news.ycombinator.com': at(2, 29, 54),
    'gitlab.com': at(2, 41, 49, 41),
    'lobste.rs': at(1, 11, 19, 11),
    'home-assistant.io': at(3, 90, 0),
    'tailscale.com': at(3, 90, 0),
    'docs.docker.com': at(0, 3, 4, 3),
    'hackaday.com': at(1, 16, 14, 16),
    'jellyfin.org': at(3, 90, 0),
    'selfh.st': at(2, 63, 27, 63),
    'torproject.org': at(2, 0, 60),
};
const DOWN = 'torproject.org';

async function growGarden(page) {
    await page.route(/\/api\/bookmark-health(\?|$)/, async (route) => {
        const response = await route.fetch();
        const body = await response.json().catch(() => null);
        if (!body) return route.fulfill({ response });
        for (const row of [...(body.rows || []), ...(body.issues || [])]) {
            const host = new URL(row.url).hostname.replace(/^www\./, '');
            const growth = GROWTH[host];
            if (!growth || !(row.monitor || row.monitorStats)) continue;
            const facts = { growth, downSince: host === DOWN ? NOW.getTime() - 42 * 60_000 : 0 };
            Object.assign(body.rows?.includes(row) ? row : (row.monitorStats = row.monitorStats || {}), facts);
        }
        return route.fulfill({ response, json: body });
    });
}

test('16 garden widget', async ({ page }) => {
    await prepare(page);
    await growGarden(page);
    await openDashboard(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const headers = { 'Content-Type': 'application/json', ...(window.nextDashWriteHeaders?.() || {}) };
        await (window.nextDashFetch || fetch)(`/api/pages/${d.currentPageId}/blocks`, {
            method: 'PUT', headers, body: JSON.stringify({ widgets: [{ type: 'garden', title: 'Garden', config: { rows: 12 } }] }),
        });
    });
    await openDashboard(page);
    const tile = page.locator('.dashboard-widget[data-widget-type="garden"]');
    await expect(tile.locator('.dashboard-garden-plant')).toHaveCount(Object.keys(GROWTH).length);
    await tile.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await settle(page);
    // Pacing for the capture, not a condition: the scroll comes to rest first.
    await page.waitForTimeout(700);
    await crop(page, [tile], '16-garden-widget.jpg', 8);
});

test('16 garden on the health tab', async ({ page }) => {
    await prepare(page);
    await growGarden(page);
    await openDashboard(page);
    await page.locator('.library-link-anchor').click();
    const row = page.locator('#config-bm-list .config-bm-row', { hasText: 'news.ycombinator.com' }).first();
    await row.locator('.config-bm-plant').click();
    const card = page.locator('[data-bm-pane="health"] [data-bm-garden]');
    await expect(card).toContainText('29 days without an outage');
    // Pacing for the picture: the panel comes to rest first.
    await page.waitForTimeout(1_200);
    await snap(page, page.locator('[data-lvs-drawer-panel]').first(), '16-garden-health-tab.jpg', { pad: 0, maxHeight: 482 });
});
