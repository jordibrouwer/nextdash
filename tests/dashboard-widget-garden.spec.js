// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * The garden tile: a plant per monitored bookmark, its stage from the facts, a
 * drooping one while the service is down. How a stage is worked out from the
 * history is internal/app/health_growth_test.go.
 */

const growth = (stage, clean, next, watched = 90) => ({ stage, clean, next, watched });
const SERVICES = [
    { name: 'Proxmox', growth: growth(3, 90, 0) },
    { name: 'Jellyfin', growth: growth(3, 90, 0) },
    { name: 'Pi-hole', growth: growth(3, 90, 0) },
    { name: 'Immich', growth: growth(2, 41, 49, 41) },
    { name: 'Nextcloud', growth: growth(2, 1, 1), tags: ['Files'] },
    { name: 'Gitea', growth: growth(1, 11, 19, 11) },
    { name: 'Vaultwarden', growth: growth(0, 2, 5, 2) },
    { name: 'Sonarr', growth: growth(2, 0, 60), down: 12 },
    { name: 'Radarr' }, // monitored today: no check yet, so no growth
];
const urlOf = (s) => `https://${s.name.toLowerCase()}.home.example/`;

async function openGarden(page, config = {}) {
    await page.route('**/api/bookmark-health?*view=facts*', (route) => route.fulfill({ json: {
        generatedAt: Date.now(),
        summary: { monitoredCount: SERVICES.length },
        rows: SERVICES.map((s) => ({ url: urlOf(s), monitor: true, growth: s.growth, downSince: s.down ? Date.now() - s.down * 60000 - 5000 : 0 })),
    } }));
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(async ({ list, settings }) => {
        const d = window.dashboardInstance;
        const headers = { 'Content-Type': 'application/json', ...(window.nextDashWriteHeaders?.() || {}) };
        const res = await (window.nextDashFetch || fetch)(`/api/pages/${d.currentPageId}/blocks`, {
            method: 'PUT', headers, body: JSON.stringify({ widgets: [{ type: 'garden', title: 'Garden', config: settings }] }),
        });
        d.widgets = (await res.json()).widgets;
        d.allBookmarks = list;
        d.renderDashboard({ animate: false, forceFull: true });
        await window.HealthBadgeUtils?.fetchBookmarkHealthSummary?.();
        d.renderCore.refreshWidgets('garden');
    }, { list: SERVICES.map((s) => ({ name: s.name, url: urlOf(s), tags: s.tags || [], pageId: 1, monitor: true })), settings: config });
    const tile = page.locator('.dashboard-widget[data-widget-type="garden"]');
    await expect(tile.locator('.dashboard-garden-plant').first()).toBeVisible();
    return tile;
}
const plant = (tile, name) => tile.locator('.dashboard-garden-plant', { hasText: name });

test('each service is a plant at its stage, with the days without an outage', async ({ page }) => {
    const tile = await openGarden(page, { rows: 20 });
    await expect(tile.locator('.dashboard-garden-plant')).toHaveCount(SERVICES.length);
    await expect(plant(tile, 'Proxmox')).toHaveAttribute('data-stage', '3');
    await expect(plant(tile, 'Proxmox')).toContainText('90+ days');
    await expect(plant(tile, 'Immich')).toContainText('41 days');
    // Set back by an outage, not new: it says one day, not "New".
    await expect(plant(tile, 'Nextcloud').locator('.dashboard-garden-days')).toHaveText('1 day');
    await expect(plant(tile, 'Vaultwarden')).toContainText('New, 2 days');
    await expect(plant(tile, 'Radarr')).toHaveAttribute('data-stage', '0');
    await expect(plant(tile, 'Radarr').locator('.dashboard-garden-days')).toHaveText('New');
    await expect(plant(tile, 'Sonarr')).toContainText('Down, 12 min');
    await expect(plant(tile, 'Sonarr')).toHaveClass(/dashboard-widget-row--bad/);
    await expect(plant(tile, 'Immich')).toHaveAttribute('aria-label', /Fully grown · 49 days to the next stage/);
    if (process.env.GARDEN_OUT) await tile.screenshot({ path: `${process.env.GARDEN_OUT}/garden-tile.png` });
});

test('a service that is down always gets a place, and the rest is counted', async ({ page }) => {
    const tile = await openGarden(page, { rows: 3 });
    await expect(tile.locator('.dashboard-garden-plant .dashboard-garden-name')).toHaveText(['Proxmox', 'Jellyfin', 'Sonarr']);
    await expect(tile.locator('.dashboard-widget-row--more')).toContainText('6');
});

test('tags choose the plants, whatever their capitals', async ({ page }) => {
    const tile = await openGarden(page, { tags: ['files'] });
    await expect(tile.locator('.dashboard-garden-name')).toHaveText(['Nextcloud']);
});

test('every kind draws at every stage, standing and drooping, without a broken number', async ({ page }) => {
    await openGarden(page);
    const bad = await page.evaluate(() => {
        const { KINDS, drawPlant } = window.DashboardWidgetGarden;
        const out = [];
        for (const kind of KINDS) for (const stage of [0, 1, 2, 3]) for (const down of [false, true]) {
            const svg = drawPlant(kind, stage, down);
            const host = document.createElement('div');
            host.innerHTML = svg;
            if (/NaN|undefined|Infinity/.test(svg) || host.querySelectorAll('svg > *').length < 5) out.push([kind, stage, down]);
        }
        return out;
    });
    expect(bad).toEqual([]);
    if (process.env.GARDEN_OUT) {
        await page.evaluate(() => {
            const { KINDS, drawPlant } = window.DashboardWidgetGarden;
            document.body.innerHTML = `<div id="sheet" style="display:grid;grid-template-columns:repeat(8,110px);background:#2b3a24;width:880px">${
                KINDS.flatMap((k) => [false, true].flatMap((d) => [0, 1, 2, 3].map((s) => drawPlant(k, s, d)))).join('')}</div>`;
        });
        await page.locator('#sheet').screenshot({ path: `${process.env.GARDEN_OUT}/garden-sheet.png` });
    }
});

test('a plant opens its bookmark in the Bookmarks view', async ({ page }) => {
    const tile = await openGarden(page);
    await plant(tile, 'Immich').click();
    await expect(page).toHaveURL(/#bookmarks\?q=Immich/);
});

test('a garden with nothing monitored says how to plant something', async ({ page }) => {
    await openGarden(page);
    await page.evaluate(() => {
        const d = window.dashboardInstance;
        d.allBookmarks = [];
        d.renderCore.refreshWidgets('garden');
    });
    await expect(page.locator('.dashboard-widget[data-widget-type="garden"] .dashboard-widget-empty')).toContainText('Set a bookmark to Monitor');
});
