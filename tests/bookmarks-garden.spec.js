const { test, expect } = require('./fixtures');
const { openBookmarksWithHealth } = require('./helpers/bookmarks-health');

/**
 * The plant of a monitored bookmark in the Bookmarks view: small beside the
 * name, in the side panel's head, large on the Health tab, and its stages as
 * filters in the rail. The stages themselves are health_growth_test.go's.
 */

const drawer = (page) => page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');
const plants = (page) => page.locator('#config-bm-list .config-bm-row .config-bm-plant');
const filter = (page, key) => page.locator(`#config-bm-rail [data-bm-rail="garden"][data-value="${key}"]`);
const shot = (target, name) => (process.env.GARDEN_OUT ? target.screenshot({ path: `${process.env.GARDEN_OUT}/${name}.png` }) : null);

/** The first is down, the second in bloom, the third at 41 days; the rest is not monitored. */
async function open(page, change = (issues) => issues) {
    const now = Date.now();
    const stats = (growth, downSince = 0) => ({ intervalMinutes: 5, heartbeat: [], incidents: [], totalChecks: 9, lastSample: now, growth, downSince });
    const three = [
        stats({ stage: 2, clean: 0, watched: 90, next: 60 }, now - 12 * 60000 - 5000),
        stats({ stage: 3, clean: 90, watched: 90, next: 0 }),
        stats({ stage: 2, clean: 41, watched: 41, next: 49 }),
    ];
    return openBookmarksWithHealth(page, (issues) => change(issues.map((issue, i) => (three[i]
        ? { ...issue, monitor: true, checkStatus: true, monitorStats: three[i] }
        : { ...issue, monitor: false, monitorStats: undefined }))), { view: 'library' });
}
const rowOf = (page, b) => page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: b.name }) }).first();

test('only a monitored row has a plant, and it opens the Health tab', async ({ page }) => {
    const { bookmarks } = await open(page);
    await expect(plants(page)).toHaveCount(3);
    await expect(rowOf(page, bookmarks[0]).locator('.config-bm-plant')).toHaveAttribute('title', /^Down, 12 min/);
    const mine = rowOf(page, bookmarks[2]).locator('.config-bm-plant');
    await expect(mine).toHaveAttribute('aria-label', '41 days. Fully grown · 49 days to the next stage');
    if (process.env.GARDEN_OUT) {
        // Only for a screenshot by hand: the picture is taken once the page is still.
        await page.waitForTimeout(1500);
        await shot(page, 'bm-list');
    }
    await mine.click();
    const card = drawer(page).locator('[data-bm-pane="health"] [data-bm-garden]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Fully grown');
    await expect(card).toContainText('41 days without an outage · 49 days to the next stage');
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) await page.waitForTimeout(400);
    await shot(drawer(page), 'bm-health');
});

test('the plant stands in the panel head on the other tabs, and a click goes to Health', async ({ page }) => {
    const { bookmarks } = await open(page);
    await rowOf(page, bookmarks[1]).locator('.config-bm-title').click();
    await drawer(page).locator('[data-bm-tab-panel="details"]').click();
    const plant = drawer(page).locator('.config-bm-panel-plant');
    await expect(plant).toBeVisible();
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) await page.waitForTimeout(400);
    await shot(drawer(page), 'bm-head');
    // The drawing hangs under the first line: the part over the address is its own.
    const under = await plant.locator('svg').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((y) => [0.1, 0.5, 0.9].map((x) => {
            const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
            return hit?.closest('.config-bm-panel-plant') ? 'plant' : String(hit?.className);
        })).filter((name) => name !== 'plant');
    });
    expect(under).toEqual([]);
    await plant.locator('svg').click();
    await expect(drawer(page).locator('[data-bm-tab-panel="health"]')).toHaveClass(/is-active/);
    await expect(plant).toBeHidden();
    await rowOf(page, bookmarks[3]).locator('.config-bm-title').click();
    await expect(drawer(page).locator('.config-bm-panel-title')).toContainText(bookmarks[3].name);
    await expect(plant).toHaveCount(0);
});

test('the Garden filters count, narrow the list, survive a reload and clear', async ({ page }) => {
    const { bookmarks } = await open(page);
    await expect(filter(page, 'bloom').locator('.config-bm-rail-count')).toHaveText('1');
    await expect(filter(page, 'drooping').locator('.config-bm-rail-count')).toHaveText('1');
    await expect(filter(page, 'young').locator('.config-bm-rail-count')).toHaveText('0');
    await filter(page, 'drooping').click();
    await expect(page.locator('#config-bm-list .config-bm-title')).toHaveText([bookmarks[0].name]);
    await expect(page).toHaveURL(/garden=drooping/);
    await page.reload();
    await expect(filter(page, 'drooping')).toHaveClass(/is-on/);
    await expect(page.locator('#config-bm-list .config-bm-title')).toHaveText([bookmarks[0].name]);
    await page.locator('[data-bm-rail-clear="garden"]').click();
    await expect(page).not.toHaveURL(/garden=/);
    await expect(plants(page)).toHaveCount(3);
});

test('sorted by growth: the longest first, what is down after them, the rest last', async ({ page }) => {
    const { bookmarks } = await open(page);
    await page.locator('#config-bm-group').selectOption('');
    await page.locator('#config-bm-sort').selectOption('growth');
    const names = page.locator('#config-bm-list .config-bm-title');
    await expect(names.nth(0)).toHaveText(bookmarks[1].name);
    await expect(names.nth(1)).toHaveText(bookmarks[2].name);
    await expect(names.nth(2)).toHaveText(bookmarks[0].name);
});

test('with nothing monitored there is no plant and no Garden group', async ({ page }) => {
    await open(page, (issues) => issues.map((issue) => ({ ...issue, monitor: false, monitorStats: undefined })));
    await expect(page.locator('#config-bm-rail [data-bm-rail="health"]').first()).toBeVisible();
    await expect(plants(page)).toHaveCount(0);
    await expect(page.locator('#config-bm-rail [data-bm-rail="garden"]')).toHaveCount(0);
});

for (const width of [1500, 390]) {
    test(`the plant is whole and keeps the row its height at ${width}px`, async ({ page }) => {
        const { bookmarks } = await open(page);
        await page.setViewportSize({ width, height: 900 });
        const plain = await rowOf(page, bookmarks[3]).boundingBox();
        for (const b of bookmarks.slice(0, 3)) {
            const row = rowOf(page, b);
            const box = await row.evaluate((el) => {
                const name = el.querySelector('.config-bm-name').getBoundingClientRect();
                const plant = el.querySelector('.config-bm-plant svg').getBoundingClientRect();
                const title = el.querySelector('.config-bm-title').getBoundingClientRect();
                return {
                    height: Math.round(el.getBoundingClientRect().height),
                    whole: plant.top >= name.top - 0.5 && plant.bottom <= name.bottom + 0.5 && plant.right <= name.right + 0.5,
                    clear: plant.left >= title.right - 1 && title.width > 40,
                };
            });
            expect(box).toEqual({ height: Math.round(plain?.height || 0), whole: true, clear: true });
        }
        if (process.env.GARDEN_OUT) {
            // Only for a screenshot by hand: the picture is taken once the page is still.
            await page.waitForTimeout(1500);
            await shot(page, `bm-${width}`);
        }
    });
}

test('the i on the Health tab starts with this bookmark, the one in the rail does not', async ({ page }) => {
    const { bookmarks } = await open(page, (issues) => issues.map((issue, i) => (i === 2
        // Set back by an outage 29 days ago: fully grown, and 54 days to go.
        ? { ...issue, monitorStats: { ...issue.monitorStats, growth: { stage: 2, clean: 29, watched: 90, next: 54 } } } : issue)));
    const modal = page.locator('#app-modal.show');
    const current = modal.locator('.garden-info-steps li[aria-current]');

    await page.locator('#config-bm-rail .config-bm-rail-title [data-garden-info]').click();
    await expect(modal.locator('.garden-info-steps li')).toHaveCount(5);
    await expect(modal.locator('.garden-info-mine')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    await rowOf(page, bookmarks[2]).locator('.config-bm-plant').click();
    const card = drawer(page).locator('[data-bm-pane="health"] [data-bm-garden]');
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) { await page.waitForTimeout(500); await shot(drawer(page), 'info-card'); }
    await card.locator('[data-garden-info]').click();
    await expect(modal.locator('.garden-info-mine')).toContainText(`${bookmarks[2].name}: Fully grown`);
    await expect(modal.locator('.garden-info-mine')).toContainText('29 days without an outage · 54 days to the next stage');
    await expect(modal.locator('.garden-info-mine')).toContainText('It kept part of its growth');
    await expect(current).toContainText('Fully grown');
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) { await page.waitForTimeout(600); await shot(page, 'info-health'); }
    // Escape closes the window, not the panel under it.
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(card).toBeVisible();

    await page.keyboard.press('Escape');
    await rowOf(page, bookmarks[0]).locator('.config-bm-plant').click();
    await card.locator('[data-garden-info]').click();
    await expect(modal.locator('.garden-info-mine')).toContainText(`${bookmarks[0].name}: Drooping`);
    await expect(current).toHaveCount(1);
    await expect(current).toContainText('Drooping');
    await page.setViewportSize({ width: 390, height: 800 });
    // Only for a screenshot by hand: the picture is taken once the page is still.
    if (process.env.GARDEN_OUT) { await page.waitForTimeout(600); await shot(page, 'info-phone'); }
    expect(await modal.locator('.garden-info').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
