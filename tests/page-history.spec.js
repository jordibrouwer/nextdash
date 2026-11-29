// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The history of a page: its earlier links and layouts in one list. Driven
 * through the ways in a reader uses -- the page menu, Find settings, the page
 * overview and the "changed somewhere else" toast -- and the Restore button.
 * The tests build on each other: one file, one data directory.
 *
 * "Another device" is page.request: past everything the tab keeps track of.
 */

const auth = { 'X-NextDash-Token': WRITE_TOKEN };
// Pictures for looking at by hand, only when a folder is named for them.
const shots = process.env.U11_SHOTS_DIR;
const picture = async (page, name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const stamp = Date.now();
const A = { name: 'Hist A', url: `https://hist-a-${stamp}.test/` };
const B = { name: 'Hist B', url: `https://hist-b-${stamp}.test/` };
const C = { name: 'Hist C', url: `https://hist-c-${stamp}.test/` };
const OTHER = { id: 1077, name: 'History other' };

async function openDashboard(page, width = 1400, height = 900) {
    await page.setViewportSize({ width, height });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
}

const list = async (page, pageId) => (await page.request.get(`/api/bookmarks?page=${pageId}`)).json();
const has = async (page, pageId, url) => (await list(page, pageId)).some((bm) => bm.url === url);
async function save(page, pageId, bookmarks) {
    const res = await page.request.post(`/api/bookmarks?page=${pageId}`, { data: bookmarks, headers: auth });
    expect(res.ok(), `saving page ${pageId}`).toBe(true);
}
async function firstCategory(page, pageId) {
    const cats = await (await page.request.get(`/api/categories?page=${pageId}`)).json();
    return cats[0]?.id || '';
}

/** Find settings → Restore an earlier state of this page. */
async function openFromFindSettings(page) {
    await waitForConfigReady(page);
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('overview'));
    await page.waitForSelector('.config-view', { timeout: 15_000 });
    await page.evaluate(() => {
        const c = window.dashboardInstance.config._module || window.dashboardInstance.config;
        return c.activateSettingsJumpEntry(c.getSettingsJumpEntries().find((e) => e.action === 'page-history'));
    });
    await expect(page.locator('.page-history-box')).toBeVisible({ timeout: 10_000 });
}

const linksRow = (page) => page.locator('.page-history-row[data-history-kind="links"]').first();
// The dialog fades in; a shot taken before it is opaque shows it half there.
const settled = (locator) => expect.poll(() => locator.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test.describe('page history', () => {
    test('a deleted bookmark comes back at once, from the page menu', async ({ page }) => {
        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const category = await firstCategory(page, pageId);
        const base = await list(page, pageId);
        await save(page, pageId, [...base, { ...A, category }, { ...B, category }]);
        // A delete is kept even inside the minute a burst of edits lasts.
        await save(page, pageId, [...base, { ...A, category }]);
        await openDashboard(page);

        // The compact switcher's menu, as the template spec opens it.
        await page.evaluate(() => {
            const btn = document.createElement('button');
            btn.id = 'history-switcher-anchor';
            document.body.appendChild(btn);
            window.dashboardInstance.pageNav.openPageSwitcherMenu(btn);
        });
        await page.locator('.page-switcher-history').click();
        await expect(page.locator('.page-history-box')).toBeVisible({ timeout: 10_000 });
        // Styled as in Config although Config was never opened.
        expect(await page.locator('.page-history-row').first().evaluate((el) => getComputedStyle(el).display)).toBe('grid');
        await expect(page.locator('#app-modal.show .modal-title')).toContainText('History of');
        await expect(linksRow(page)).toContainText('Links');
        await expect(linksRow(page)).toContainText('brings back Hist B');
        await settled(page.locator('#app-modal'));
        await picture(page, 'u11-modal-desktop');

        await linksRow(page).locator('[data-history-restore]').click();
        // Nothing goes, so nothing is asked.
        await expect(page.locator('#page-history-confirm-modal')).toHaveCount(0);
        await expect(page.getByText(/^Restored\./).first()).toBeVisible({ timeout: 10_000 });
        await expect(page.locator('#app-modal.show')).toHaveCount(0);
        expect(await has(page, pageId, B.url)).toBe(true);
        await expect(page.locator(`.bookmark-link[data-bookmark-url="${B.url}"]`).first()).toBeAttached({ timeout: 10_000 });
    });

    test('a restore that takes something away asks first, and Cancel changes nothing', async ({ page }) => {
        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        await openFromFindSettings(page);
        // The newest row is the state the last restore replaced: without B.
        await expect(linksRow(page)).toContainText('takes away Hist B');
        await linksRow(page).locator('[data-history-restore]').click();
        const confirm = page.locator('#page-history-confirm-modal');
        await expect(confirm).toBeVisible();
        await expect(confirm).toContainText('Goes');
        await expect(confirm).toContainText('Hist B');
        await settled(page.locator('#page-history-confirm-modal'));
        await picture(page, 'u11-confirm-desktop');

        await confirm.locator('[data-confirm="cancel"]').click();
        await expect(confirm).toHaveCount(0);
        expect(await has(page, pageId, B.url), 'Cancel restored anyway').toBe(true);

        await linksRow(page).locator('[data-history-restore]').click();
        await page.locator('#page-history-confirm-modal [data-confirm="ok"]').click();
        await expect(page.locator('#page-history-confirm-modal')).toHaveCount(0);
        await expect.poll(() => has(page, pageId, B.url), { timeout: 10_000 }).toBe(false);
    });

    test('a bookmark moved to another page comes back from both, with the box on', async ({ page }) => {
        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const pages = await (await page.request.get('/api/pages')).json();
        if (!pages.some((p) => p.id === OTHER.id)) {
            const made = await page.request.post('/api/pages', { data: [...pages, OTHER], headers: auth });
            expect(made.ok()).toBe(true);
        }
        const category = await firstCategory(page, pageId);
        await save(page, pageId, [...await list(page, pageId), { ...C, category }]);
        const moved = await page.request.post('/api/bookmarks/move', {
            data: { toPage: OTHER.id, category: await firstCategory(page, OTHER.id), items: [{ pageId, url: C.url }] },
            headers: auth,
        });
        expect(moved.ok()).toBe(true);
        expect(await has(page, OTHER.id, C.url)).toBe(true);

        await openDashboard(page);
        await openFromFindSettings(page);
        await expect(linksRow(page)).toContainText('brings back Hist C');
        await expect(linksRow(page)).toContainText(OTHER.name);
        await linksRow(page).locator('[data-history-restore]').click();
        const confirm = page.locator('#page-history-confirm-modal');
        const also = confirm.locator('[data-history-also]');
        await expect(also).toBeChecked();
        await expect(confirm).toContainText(`Also restore “${OTHER.name}”`);
        await settled(page.locator('#page-history-confirm-modal'));
        await picture(page, 'u11-confirm-move-desktop');
        await confirm.locator('[data-confirm="ok"]').click();

        await expect.poll(() => has(page, pageId, C.url), { timeout: 10_000 }).toBe(true);
        expect(await has(page, OTHER.id, C.url), 'the other page still holds the moved bookmark').toBe(false);
    });

    test('the "changed somewhere else" toast opens the history', async ({ page }) => {
        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const row = await page.evaluate(() => {
            const d = window.dashboardInstance;
            const kn = d.keyboardNavigation;
            kn.updateNavigableElements?.();
            const rows = kn.navigableElements || [];
            for (let i = 0; i < rows.length; i += 1) {
                const list = rows[i].closest?.('.bookmarks-list[data-category-id]');
                if (!list || list.getAttribute('data-smart-collection') === 'true') continue;
                const siblings = [...list.querySelectorAll('.bookmark-link')];
                const at = siblings.indexOf(rows[i]);
                if (siblings.length < 2 || at < 0 || at >= siblings.length - 1) continue;
                const mode = window.DashboardCategorySort?.getCategorySortMode?.(d, { id: list.getAttribute('data-category-id') }) || 'order';
                if (mode !== 'order') continue;
                kn.currentIndex = i;
                kn.highlightCurrentElement?.({ keyboardNav: true });
                (rows[i].querySelector('a') || rows[i]).focus?.();
                return { categoryId: list.getAttribute('data-category-id') };
            }
            return null;
        });
        test.skip(row === null, 'needs a manually-ordered category with two rows');
        const url = `https://hist-phone-${stamp}.test/`;
        // Another device adds a bookmark; this tab then moves a row.
        const added = await page.request.post('/api/bookmarks/add', {
            data: { page: pageId, bookmark: { name: 'From the phone', url, category: row.categoryId, tags: [] } },
            headers: auth,
        });
        expect(added.ok()).toBe(true);
        const refused = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/bookmarks\?(?:.*&)?page=\d+/.test(r.url()), { timeout: 15_000 });
        await page.keyboard.press('Alt+ArrowDown');
        expect((await refused).status()).toBe(409);

        const link = page.locator('#app-notification .app-notification-action', { hasText: 'Show history' });
        await expect(link).toBeVisible({ timeout: 10_000 });
        await link.click();
        await expect(page.locator('.page-history-box')).toBeVisible({ timeout: 10_000 });
        await expect(page.locator('#app-modal.show .modal-title')).toContainText('History of');
    });

    test('at phone width the list and the dialog fit, from the page overview', async ({ page }) => {
        await openDashboard(page, 390, 844);
        await page.evaluate(() => window.dashboardInstance.showPageOverlay());
        await page.locator('#page-overview-history').click();
        await expect(page.locator('.page-history-box')).toBeVisible({ timeout: 10_000 });
        await expect.poll(() => noSideScroll(page), { message: 'the history scrolls sideways' }).toBe(true);
        await settled(page.locator('#app-modal'));
        await picture(page, 'u11-modal-phone');

        // The newest row is the state from before the move was restored: it takes Hist C away.
        await expect(linksRow(page)).toContainText('takes away Hist C');
        await linksRow(page).locator('[data-history-restore]').click();
        const confirm = page.locator('#page-history-confirm-modal');
        await expect(confirm).toBeVisible();
        await expect.poll(() => noSideScroll(page), { message: 'the dialog scrolls sideways' }).toBe(true);
        const box = await confirm.locator('.modal').boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
        await settled(page.locator('#page-history-confirm-modal'));
        await picture(page, 'u11-confirm-phone');
        await confirm.locator('[data-confirm="cancel"]').click();
        await expect(confirm).toHaveCount(0);
    });
});
