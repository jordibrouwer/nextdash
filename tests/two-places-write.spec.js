// @ts-check
const { test, expect } = require('./fixtures');
const {
    markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, markWidgetsTutorialSeen, WRITE_TOKEN,
} = require('./e2e-helpers');

/**
 * B4: two places write, and the one that writes last must not quietly undo the
 * other. Each test below lost data, with a 200 for an answer, before:
 *
 *   A. a tab's own single-row write (here: a check mode) dropped the page
 *      revision it held, so its next page save went unchecked and took off a
 *      bookmark another device had added;
 *   B. using a finder posted this tab's whole finder list, and Config →
 *      Finders saved its list whole, both putting back an older list;
 *   C. a settings save posted every setting this tab held;
 *   D. Config → Widgets saved the widget list it loaded.
 *   F. a helper that read the page fresh saved without the revision of that
 *      read, so a change landing in between was written over.
 *
 * "Another device" is page.request, or plain fetch: past everything the tab
 * keeps track of.
 */

const auth = { 'X-NextDash-Token': WRITE_TOKEN };

const isPageSave = (response) => response.request().method() === 'POST'
    && /\/api\/bookmarks\?(?:.*&)?page=\d+/.test(response.url());

async function openDashboard(page) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
}

/** Put the keyboard cursor on a row of a manually-ordered category with a row under it. */
async function focusMovableRow(page) {
    return page.evaluate(() => {
        const d = window.dashboardInstance;
        const kn = d.keyboardNavigation;
        kn.updateNavigableElements?.();
        const rows = kn.navigableElements || [];
        for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i];
            const list = row.closest?.('.bookmarks-list[data-category-id]');
            if (!list || list.getAttribute('data-smart-collection') === 'true') continue;
            const siblings = [...list.querySelectorAll('.bookmark-link')];
            const at = siblings.indexOf(row);
            if (siblings.length < 2 || at < 0 || at >= siblings.length - 1) continue;
            const id = list.getAttribute('data-category-id') || '';
            const mode = window.DashboardCategorySort?.getCategorySortMode?.(d, { id }) || 'order';
            if (mode !== 'order') continue;
            kn.currentIndex = i;
            kn.highlightCurrentElement?.({ keyboardNav: true });
            (row.querySelector('a') || row).focus?.();
            return { categoryId: id, url: row.getAttribute('data-bookmark-url') };
        }
        return null;
    });
}

/**
 * Change a row's check mode the way the row's menu does
 * (dashboard-context-menu.js, choose): the write, then the copies in memory.
 */
async function setCheckModeFromTab(page, url, mode) {
    return page.evaluate(async ({ target, wanted }) => {
        const d = window.dashboardInstance;
        const bookmark = d.bookmarks.find((bm) => bm.url === target);
        const index = d.bookmarks.indexOf(bookmark);
        const before = window.CheckMode.of(bookmark);
        const outcome = await window.CheckMode.apply({
            pageId: d.currentPageId, index, url: target, mode: wanted, name: bookmark.name,
        });
        window.CheckMode.assign(bookmark, wanted);
        window.CheckMode.syncLocalCopies({ pageId: d.currentPageId, url: target, mode: wanted });
        return { outcome, before };
    }, { target: url, wanted: mode });
}

async function serverHas(page, pageId, url) {
    const list = await (await page.request.get(`/api/bookmarks?page=${pageId}`)).json();
    return list.some((bm) => bm.url === url);
}

async function removeFromServer(page, pageId, url) {
    const res = await page.request.get(`/api/bookmarks?page=${pageId}`);
    const list = await res.json();
    const next = list.filter((bm) => bm.url !== url);
    if (next.length !== list.length) {
        await page.request.post(`/api/bookmarks?page=${pageId}`, { data: next, headers: auth });
    }
}

test.describe('A: a tab\'s own write keeps the page check', () => {
    test('after a check-mode change, a move made behind another device\'s add is refused', async ({ page }) => {
        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const row = await focusMovableRow(page);
        test.skip(row === null, 'needs a manually-ordered category with two rows');
        const url = `https://example.com/b4-a-${Date.now()}.test`;
        let restore = null;
        try {
            const { outcome, before } = await setCheckModeFromTab(page, row.url, 'monitor');
            restore = before;
            expect(outcome).toBe('changed');

            // Another device adds a bookmark to this page.
            const added = await page.request.post('/api/bookmarks/add', {
                data: { page: pageId, bookmark: { name: 'From the phone', url, category: row.categoryId, tags: [] } },
                headers: auth,
            });
            expect(added.ok()).toBe(true);

            await focusMovableRow(page);
            const refused = page.waitForResponse(isPageSave, { timeout: 15_000 });
            await page.keyboard.press('Alt+ArrowDown');
            const response = await refused;
            expect(response.status(), 'the save is made from a page that has moved on').toBe(409);
            expect(response.request().headers()['x-nextdash-page-rev'], 'and still says so').toBeTruthy();
            expect(await serverHas(page, pageId, url), 'the bookmark from the phone stays').toBe(true);
            await expect(page.getByText(/changed somewhere else/i).first()).toBeVisible({ timeout: 10_000 });
        } finally {
            await removeFromServer(page, pageId, url);
            if (restore && restore !== 'monitor') await setCheckModeFromTab(page, row.url, restore).catch(() => {});
        }
    });

    test('after a check-mode change with nothing else in between, the move goes through', async ({ page }) => {
        await openDashboard(page);
        const row = await focusMovableRow(page);
        test.skip(row === null, 'needs a manually-ordered category with two rows');
        let restore = null;
        try {
            const { outcome, before } = await setCheckModeFromTab(page, row.url, 'monitor');
            restore = before;
            expect(outcome).toBe('changed');

            await focusMovableRow(page);
            const saved = page.waitForResponse(isPageSave, { timeout: 15_000 });
            await page.keyboard.press('Alt+ArrowDown');
            const response = await saved;
            expect(response.status(), 'the tab\'s own change is not "somewhere else"').toBe(200);
            expect(response.request().headers()['x-nextdash-page-rev']).toBeTruthy();

            // The cursor moved with the row; put it back where it was.
            const back = page.waitForResponse(isPageSave, { timeout: 15_000 });
            await page.keyboard.press('Alt+ArrowUp');
            expect((await back).status()).toBe(200);
        } finally {
            if (restore && restore !== 'monitor') await setCheckModeFromTab(page, row.url, restore).catch(() => {});
        }
    });
});

test.describe('B: finders', () => {
    test('using a finder keeps a finder added elsewhere, and counts the use', async ({ page }) => {
        const stamp = Date.now();
        const before = await (await page.request.get('/api/finders')).json();
        const mine = { name: 'B4 use', shortcut: 'zq', searchUrl: `https://finder-use.test/?q=%s&s=${stamp}` };
        await page.request.post('/api/finders', { data: [...before, mine], headers: auth });
        try {
            await page.context().route('https://finder-use.test/**', (route) => route.fulfill({ status: 200, body: 'ok' }));
            await openDashboard(page);
            await page.waitForFunction(
                () => window.dashboardInstance?.searchComponent?.findersComponent?.shortcuts?.has('zq'),
                null, { timeout: 20_000 },
            );

            // Another device adds a finder after this tab read the list.
            const now = await (await page.request.get('/api/finders')).json();
            await page.request.post('/api/finders', {
                data: [...now, { name: 'B4 phone', shortcut: 'zp', searchUrl: 'https://phone.test/?q=%s' }],
                headers: auth,
            });

            const used = page.waitForRequest((r) => r.url().endsWith('/api/finders/used') && r.method() === 'POST');
            await page.keyboard.type('!');
            await page.keyboard.type('zq hello');
            await page.keyboard.press('Enter');
            const request = await used;
            expect(request.postDataJSON()).toEqual({ shortcut: 'zq' });

            await expect.poll(async () => {
                const list = await (await page.request.get('/api/finders')).json();
                return { phone: list.some((f) => f.shortcut === 'zp'), uses: list.find((f) => f.shortcut === 'zq')?.useCount || 0 };
            }, { timeout: 10_000 }).toEqual({ phone: true, uses: 1 });
        } finally {
            await page.request.post('/api/finders', { data: before, headers: auth });
        }
    });

    test('Config → Finders refuses a save over a finder changed elsewhere, and shows the banner', async ({ page }) => {
        const before = await (await page.request.get('/api/finders')).json();
        await page.request.post('/api/finders', {
            data: [
                { name: 'B4 keep', shortcut: 'zk', searchUrl: 'https://keep.test/?q=%s' },
                { name: 'B4 other', shortcut: 'zo', searchUrl: 'https://other.test/?q=%s' },
            ],
            headers: auth,
        });
        try {
            await page.setViewportSize({ width: 1280, height: 900 });
            await markWhatsNewSeen(page);
            await page.goto(`/?_=${Date.now()}#config/finders`);
            await dismissBlockingOverlays(page);
            // By the value it was drawn with: the attribute stays as typing changes the field.
            const nameField = (name) => page.locator(`#config-finders-body [data-finder="name"][value="${name}"]`);
            await expect(nameField('B4 keep')).toBeVisible({ timeout: 15_000 });

            // Another device renames the other finder.
            await page.request.post('/api/finders', {
                data: [
                    { name: 'B4 keep', shortcut: 'zk', searchUrl: 'https://keep.test/?q=%s' },
                    { name: 'B4 other renamed', shortcut: 'zo', searchUrl: 'https://other.test/?q=%s' },
                ],
                headers: auth,
            });

            const saved = page.waitForResponse((r) => r.url().endsWith('/api/finders') && r.request().method() === 'POST');
            await nameField('B4 keep').fill('B4 keep, mine');
            await nameField('B4 keep').press('Tab');
            const response = await saved;
            expect(response.status()).toBe(409);
            expect((await response.json()).error).toBe('stale_finders');

            const names = (await (await page.request.get('/api/finders')).json()).map((f) => f.name);
            expect(names, 'the rename made elsewhere stays').toContain('B4 other renamed');

            const banner = page.locator('#config-finders-body .config-stale-banner');
            await expect(banner).toContainText('Finders changed on another device.');
            // The row as it was typed here stays on screen.
            await expect(page.locator('#config-finders-body [data-finder="name"][data-index="0"]')).toHaveValue('B4 keep, mine');

            await banner.getByRole('button', { name: 'Reload list' }).click();
            await expect(banner).toHaveCount(0);
            const shown = await page.locator('#config-finders-body [data-finder="name"]').evaluateAll((els) => els.map((e) => e.value));
            expect(shown).toContain('B4 other renamed');
            expect(shown).toContain('B4 keep, mine');
        } finally {
            await page.request.post('/api/finders', { data: before, headers: auth });
        }
    });

    test('Config → Finders: quick edits all land, and Reload list keeps every refused one', async ({ page }) => {
        const before = await (await page.request.get('/api/finders')).json();
        const finder = (name, shortcut) => ({ name, shortcut, searchUrl: `https://${shortcut}.test/?q=%s` });
        await page.request.post('/api/finders', { data: [finder('R3 a', 'ra'), finder('R3 b', 'rb'), finder('R3 c', 'rc')], headers: auth });
        const server = async () => (await (await page.request.get('/api/finders')).json()).map((f) => `${f.name}/${f.shortcut}`);
        try {
            await page.setViewportSize({ width: 1280, height: 900 });
            await markWhatsNewSeen(page);
            await page.goto(`/?_=${Date.now()}#config/finders`);
            await dismissBlockingOverlays(page);
            const field = (key, i) => page.locator(`#config-finders-body [data-finder="${key}"][data-index="${i}"]`);
            await expect(field('name', 2)).toHaveValue('R3 c', { timeout: 15_000 });
            const type = (key, i, value) => field(key, i).evaluate((el, v) => {
                el.value = v;
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }, value);

            // A slow link: the second edit is made while the first is on its way.
            await page.route('**/api/finders', async (route) => {
                await new Promise((r) => setTimeout(r, 150));
                return route.continue();
            });
            await type('name', 0, 'R3 a2');
            await type('name', 1, 'R3 b2');
            await type('shortcut', 1, 'rb2');
            await expect.poll(server, { timeout: 10_000 }).toEqual(['R3 a2/ra', 'R3 b2/rb2', 'R3 c/rc']);
            await page.evaluate(() => window.dashboardInstance.config._findersSaveChain);
            const banner = page.locator('#config-finders-body .config-stale-banner');
            await expect(banner).toHaveCount(0);

            // Now a real change elsewhere, to the row edited twice here.
            const now = await (await page.request.get('/api/finders')).json();
            now[0].name = 'R3 phone';
            await page.request.post('/api/finders', { data: now, headers: auth });
            await type('shortcut', 0, 'ra2');
            await expect(banner).toHaveCount(1);
            await type('searchUrl', 0, 'https://mine.test/?q=%s');
            await type('name', 1, 'R3 b3');
            await page.locator('#config-finders-body [data-finder-delete="2"]').click();
            await page.locator('#config-confirm-modal button, #app-modal.show button').filter({ hasText: /delete/i }).last().click();
            await expect(field('name', 2)).toHaveCount(0);

            await banner.getByRole('button', { name: 'Reload list' }).click();
            await expect(banner).toHaveCount(0);
            await expect(page.locator('#config-finders-body [data-finder="name"]')).toHaveCount(2);
            await expect(field('name', 0)).toHaveValue('R3 phone');
            await expect(field('shortcut', 0)).toHaveValue('ra2');
            await expect(field('searchUrl', 0)).toHaveValue('https://mine.test/?q=%s');
            await expect(field('name', 1)).toHaveValue('R3 b3');

            // The next edit saves them all.
            await type('name', 1, 'R3 b4');
            await expect.poll(server, { timeout: 10_000 }).toEqual(['R3 phone/ra2', 'R3 b4/rb2']);
        } finally {
            await page.unroute('**/api/finders');
            await page.request.post('/api/finders', { data: before, headers: auth });
        }
    });
});

test.describe('C: settings', () => {
    test('a settings save from an older tab keeps a setting changed elsewhere', async ({ page }) => {
        await openDashboard(page);
        const original = (await (await page.request.get('/api/settings')).json()).customTitle || '';
        const fromElsewhere = `B4 ${Date.now()}`;
        try {
            // Another device changes a setting this tab is not touching.
            const other = await page.request.post('/api/settings', { data: { customTitle: fromElsewhere }, headers: auth });
            expect(other.ok()).toBe(true);

            // This tab changes one of its own, through the save every toggle uses.
            const sent = page.waitForRequest((r) => r.url().endsWith('/api/settings') && r.method() === 'POST');
            const ok = await page.evaluate(async () => {
                const d = window.dashboardInstance;
                d.settings.showTitle = !d.settings.showTitle;
                return d.saveSettings();
            });
            expect(ok).toBe(true);
            const body = (await sent).postDataJSON();
            expect(Object.keys(body), 'only what changed here goes out').toContain('showTitle');
            expect(body).not.toHaveProperty('customTitle');

            const after = await (await page.request.get('/api/settings')).json();
            expect(after.customTitle, 'the change made elsewhere stays').toBe(fromElsewhere);
            // And the tab took it from the answer.
            expect(await page.evaluate(() => window.dashboardInstance.settings.customTitle)).toBe(fromElsewhere);
        } finally {
            await page.evaluate(async () => {
                const d = window.dashboardInstance;
                d.settings.showTitle = !d.settings.showTitle;
                await d.saveSettings();
            }).catch(() => {});
            await page.request.post('/api/settings', { data: { customTitle: original }, headers: auth });
        }
    });
});

test.describe('D: Config → Widgets', () => {
    test('a widget list saved over a widget added elsewhere is refused, with the banner', async ({ page }) => {
        await markWhatsNewSeen(page);
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
        await markWidgetsTutorialSeen(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.pages[0].id));
        const blocksUrl = `/api/pages/${pageId}/blocks`;
        const original = await (await page.request.get(blocksUrl, { headers: auth })).json();
        try {
            await page.request.put(blocksUrl, { data: { widgets: [{ type: 'notes', title: 'B4 mine', config: {} }] }, headers: auth });
            await page.evaluate(() => window.dashboardInstance.config.openConfigView('widgets'));
            const shownBox = page.locator('#config-widgets-body [data-widget-enabled="0"], #config-widgets-body [data-widget-enabled]').first();
            await expect(shownBox).toBeVisible({ timeout: 15_000 });

            // Another device adds a widget to the same page.
            const now = await (await page.request.get(blocksUrl, { headers: auth })).json();
            await page.request.put(blocksUrl, {
                data: { widgets: [...now.widgets, { type: 'notes', title: 'B4 phone', config: {} }] },
                headers: auth,
            });

            const saved = page.waitForResponse((r) => r.url().endsWith(blocksUrl) && r.request().method() === 'PUT');
            await shownBox.click();
            const response = await saved;
            expect(response.status()).toBe(409);
            expect((await response.json()).error).toBe('stale_layout');

            const titles = (await (await page.request.get(blocksUrl, { headers: auth })).json()).widgets.map((w) => w.title);
            expect(titles, 'the widget added elsewhere stays').toContain('B4 phone');

            const banner = page.locator('#config-widgets-body .config-stale-banner');
            await expect(banner).toContainText('Widgets changed on another device.');
            await banner.getByRole('button', { name: 'Reload list' }).click();
            await expect(banner).toHaveCount(0);
            await expect(page.locator('#config-widgets-body [data-widget-enabled]')).toHaveCount(2);
        } finally {
            await page.request.put(blocksUrl, { data: { widgets: original.widgets || [] }, headers: auth });
        }
    });
});

test.describe('F: a save made from a fresh read', () => {
    test('a new category is refused when the page changed between the read and the save', async ({ page }) => {
        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const original = await (await page.request.get(`/api/categories?page=${pageId}`)).json();
        // Another device writes the page while the helper's save is on its way.
        await page.route(`**/api/categories?page=${pageId}`, async (route) => {
            if (route.request().method() === 'POST') {
                const cats = await (await page.request.get(`/api/categories?page=${pageId}`)).json();
                await page.request.post(`/api/categories?page=${pageId}`, {
                    data: [...cats, { id: 'b4phone', name: 'B4 phone' }], headers: auth,
                });
            }
            await route.continue();
        });
        try {
            const saved = page.waitForResponse((r) => r.url().includes(`/api/categories?page=${pageId}`) && r.request().method() === 'POST');
            await page.evaluate((pid) => window.dashboardInstance.structureCreate._createCategoryFromForm(pid, 'B4 mine'), pageId);
            const response = await saved;
            expect(response.status(), 'checked against the read it was made from').toBe(409);
            const ids = (await (await page.request.get(`/api/categories?page=${pageId}`)).json()).map((c) => c.id);
            expect(ids, 'the category made elsewhere stays').toContain('b4phone');
        } finally {
            await page.unroute(`**/api/categories?page=${pageId}`);
            await page.request.post(`/api/categories?page=${pageId}`, { data: original, headers: auth });
        }
    });
});
