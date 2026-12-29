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

test('the i in the header explains the plants and leaves the tile open', async ({ page }) => {
    const tile = await openGarden(page);
    const info = tile.locator('.category-title [data-garden-info]');
    const modal = page.locator('#app-modal.show');
    await info.click();
    await expect(modal).toContainText('What your plants tell you');
    // The five states, and nobody's own plant.
    await expect(modal.locator('.garden-info-steps li')).toHaveText([
        /Seedling.*at the start/s, /Young.*7 days/s, /Fully grown.*30 days/s, /In bloom.*90 days/s, /Drooping.*down right now/s,
    ]);
    await expect(modal.locator('.garden-info-mine, [aria-current]')).toHaveCount(0);
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.GARDEN_OUT}/info-widget.png` }); }
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(tile).toHaveAttribute('data-collapsed', 'false');
    // Enter on it opens the window; it does not fold the tile around it.
    await info.focus();
    await page.keyboard.press('Enter');
    await expect(modal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tile).toHaveAttribute('data-collapsed', 'false');
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) { await page.waitForTimeout(400); await tile.screenshot({ path: `${process.env.GARDEN_OUT}/info-tile.png` }); }
    // Its focus ring (4px) stays clear of the fold arrow beside it.
    const edge = async (locator) => { const box = await locator.boundingBox(); return [box?.x || 0, (box?.x || 0) + (box?.width || 0)]; };
    expect((await edge(tile.locator('.category-chevron')))[0] - (await edge(info))[1]).toBeGreaterThanOrEqual(9);
    // The header itself still folds.
    await tile.locator('.category-title-name').click();
    await expect(tile).toHaveAttribute('data-collapsed', 'true');
});

test('in a stack, without a header of its own, the i stands above the plants', async ({ page }) => {
    await openGarden(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const headers = { 'Content-Type': 'application/json', ...(window.nextDashWriteHeaders?.() || {}) };
        const id = 'w_aaaaaaaaaaaa';
        const res = await (window.nextDashFetch || fetch)(`/api/pages/${d.currentPageId}/blocks`, {
            method: 'PUT', headers, body: JSON.stringify({ widgets: [
                { id, type: 'garden', title: 'Garden', config: {} },
                { id: 'w_cccccccccccc', type: 'stack', title: 'Pad', config: { members: [id] } },
            ] }),
        });
        d.widgets = (await res.json()).widgets;
        d.renderDashboard({ animate: false, forceFull: true });
    });
    const info = page.locator('.dashboard-stack-panel [data-garden-info]');
    await expect(info).toHaveCount(1);
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) { await page.waitForTimeout(600); await page.locator('.dashboard-widget[data-widget-type="stack"]').screenshot({ path: `${process.env.GARDEN_OUT}/info-stack.png` }); }
    await info.click();
    await expect(page.locator('#app-modal.show .garden-info-steps li')).toHaveCount(5);
});

/** The dashboard scrolled to its end, as someone clicking the last tile has it. */
async function scrollDown(page) {
    await page.setViewportSize({ width: 1200, height: 420 });
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    const y = await page.evaluate(() => window.scrollY);
    expect(y).toBeGreaterThan(200);
    return y;
}

test('a plant clicked at the end of the page opens the Bookmarks view at its top', async ({ page }) => {
    const tile = await openGarden(page);
    await scrollDown(page);
    await plant(tile, 'Nextcloud').click();
    await expect(page.locator('#config-bm-list')).toBeAttached();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator('#config-bm-search')).toBeInViewport();
});

for (const [view, open] of /** @type {[string, (page: any) => Promise<any>][]} */ ([
    ['config', (page) => page.evaluate(() => document.querySelector('.config-link-anchor').click())],
    ['inbox', (page) => page.keyboard.press('Shift+I')],
])) {
    test(`${view} opens at its top too, and the dashboard comes back where it was`, async ({ page }) => {
        await openGarden(page);
        const was = await scrollDown(page);
        await open(page);
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.activeView)).toBe(view);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
        await page.goBack();
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.activeView)).toBe('bookmarks');
        await expect.poll(() => page.evaluate((y) => Math.abs(window.scrollY - y) < 60, was)).toBe(true);
    });
}
