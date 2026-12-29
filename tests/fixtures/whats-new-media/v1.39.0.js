// The highlights of v1.39.0: the Garden widget and the rest screen. See
// tests/whats-new-media.spec.js. Run it over the seed of
// scripts/make-manual-seed.sh, never over ./data-demo.
const { expect } = require('@playwright/test');

/** Stage, days without an outage and days to the next stage, per host. */
const at = (stage, clean, next, watched = 90) => ({ stage, clean, next, watched });
// Every stage at least once, the drooping one included.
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
        const now = await page.evaluate(() => Date.now()).catch(() => Date.now());
        for (const row of [...(body.rows || []), ...(body.issues || [])]) {
            const host = new URL(row.url).hostname.replace(/^www\./, '');
            const growth = GROWTH[host];
            if (!growth || !(row.monitor || row.monitorStats)) continue;
            const facts = { growth, downSince: host === DOWN ? now - 42 * 60_000 : 0 };
            if (body.rows?.includes(row)) Object.assign(row, facts);
            else row.monitorStats = { ...row.monitorStats, ...facts };
        }
        return route.fulfill({ response, json: body });
    });
}

const garden = (page) => page.locator('.dashboard-widget[data-widget-type="garden"]');

module.exports = {
    shots: [
        {
            slug: 'garden',
            kind: 'image',
            pad: 6,
            alt: 'The Garden widget: eleven monitored bookmarks, each a plant with its name and its days without an outage, one of them drooping',
            viewport: { width: 1440, height: 1000 },
            target: garden,
            async setup(page, { openDashboard, settle }) {
                await growGarden(page);
                await openDashboard(page);
                // Room for all of them: the widget shows nine by default.
                await page.evaluate(async () => {
                    const url = `/api/pages/${window.dashboardInstance.currentPageId}/blocks`;
                    const now = await (await fetch(url)).json();
                    const widgets = (now.widgets || []).map((w) => (w.type === 'garden' ? { ...w, config: { ...w.config, rows: 12 } } : w));
                    const headers = { 'Content-Type': 'application/json', ...(window.nextDashWriteHeaders?.() || {}) };
                    await (window.nextDashFetch || fetch)(url, { method: 'PUT', headers, body: JSON.stringify({ ...now, widgets }) });
                });
                await openDashboard(page);
                await expect(garden(page).locator('.dashboard-garden-plant')).toHaveCount(Object.keys(GROWTH).length);
                await garden(page).evaluate((el) => el.scrollIntoView({ block: 'center' }));
                await settle(page);
            },
        },
        {
            slug: 'rest-screen',
            kind: 'image',
            alt: 'The rest screen: a large clock over the dimmed dashboard, with the temperature, the weather, the date and Everything is up',
            // Still: the picture is of the screen that any movement closes.
            keepPointer: true,
            async setup(page, { openDashboard }) {
                await openDashboard(page);
                await page.evaluate(() => window.RestScreen.rest());
                await expect(page.locator('.rest-screen-text')).not.toBeEmpty();
                // Pacing for the capture, not a condition: the dimming comes to rest.
                await page.waitForTimeout(900);
            },
        },
    ],
};
