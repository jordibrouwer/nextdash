// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/*
 * Keys that went to the wrong thing: the quick add line, the pages panel, the
 * icon picker and the Collection menu.
 */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

/** The quick add line, with the site's icon and title answered at once. */
async function openQuickAdd(page) {
    await page.evaluate(() => {
        window.BookmarkPreviewService = {
            fetchAndUploadFavicon: async () => '', fetchLinkPreview: async () => ({}),
        };
        document.activeElement?.blur?.();
    });
    await page.keyboard.press('&');
    await expect(page.locator('#omnibox-overlay .omnibox-input')).toBeVisible();
}

const stored = (page, url) => page.evaluate(async (wanted) => {
    const data = await (await fetch('/api/bookmarks?all=true')).json();
    return (Array.isArray(data) ? data : data.bookmarks || []).filter((b) => b.url === wanted);
}, url);

async function addPage(page, name) {
    return page.evaluate(async (title) => {
        const list = await (await fetch('/api/pages')).json();
        const id = Math.max(...list.map((p) => Number(p.id))) + 1;
        await nextDashFetch('/api/pages', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([...list, { id, name: title }]),
        });
        return id;
    }, name);
}

test.describe('quick add line', () => {
    test('a new link gets the Monitor default', async ({ page }) => {
        await load(page);
        await page.evaluate(() => { window.dashboardInstance.settings.newBookmarkCheckMode = 'monitor'; });
        await openQuickAdd(page);
        const url = `https://qa-monitor-${Date.now()}.example`;
        await page.keyboard.type(`Mon | ${url}`);
        await page.keyboard.press('Enter');
        await expect(page.locator('#omnibox-overlay')).toHaveCount(0);
        const rows = await stored(page, url);
        expect(rows).toHaveLength(1);
        expect(rows[0].monitor).toBe(true);
    });

    test('"Already saved" takes Escape and Enter itself', async ({ page }) => {
        await load(page);
        const other = await addPage(page, `Second ${Date.now()}`);
        const url = `https://qa-dup-${Date.now()}.example`;
        await page.evaluate(async ({ id, address }) => {
            await nextDashFetch('/api/bookmarks/add', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: id, bookmark: { name: 'There', url: address } }),
            });
        }, { id: other, address: url });
        await page.reload();
        await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 1);
        await dismissBlockingOverlays(page);
        await openQuickAdd(page);
        await page.keyboard.type(`Here | ${url}`);
        await page.keyboard.press('Enter');
        const dialog = page.locator('#app-modal.show');
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(page.locator('#omnibox-overlay .omnibox-input')).toBeVisible();
        expect(await stored(page, url)).toHaveLength(1);

        await page.locator('#omnibox-overlay .omnibox-input').focus();
        await page.keyboard.press('Enter');
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: 'Save anyway' }).focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await stored(page, url)).length).toBe(2);
    });
});

test.describe('pages panel', () => {
    test('Enter opens the page Tab went to, and ↑ passes hidden rows', async ({ page }) => {
        await load(page);
        const stamp = Date.now();
        for (const name of [`Aa ${stamp}`, `zz ${stamp}`, `Ab ${stamp}`]) await addPage(page, name);
        await page.reload();
        await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 3);
        await dismissBlockingOverlays(page);
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press('Shift+P');
        await expect(page.locator('.page-overview-modal')).toBeVisible();

        // One row per line, so ↑ is one step; the middle row filtered away.
        const at = await page.evaluate((s) => {
            const rows = [...document.querySelectorAll('.page-overview-modal-item')];
            const find = (name) => rows.findIndex((el) => el.textContent.includes(`${name} ${s}`));
            rows[find('zz')].hidden = true;
            return { first: find('Aa'), last: find('Ab') };
        }, stamp);
        const links = page.locator('.page-overview-modal-link');
        await links.nth(at.last).focus();
        await page.keyboard.press('ArrowLeft');
        await expect(links.nth(at.first)).toBeFocused();

        await links.nth(at.last).focus();
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate((s) => {
            const d = window.dashboardInstance;
            return d.pages.find((p) => Number(p.id) === Number(d.currentPageId))?.name === `Ab ${s}`;
        }, stamp)).toBe(true);
    });
});

test('icon picker: Enter right after typing takes the icon of the new text', async ({ page }) => {
    await load(page);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Control+Shift+KeyA');
    const form = page.locator('#bookmark-form-modal .bookmark-inline-form');
    await expect(form).toBeVisible();
    await page.route('**/api/icon-sets/search*', async (route) => {
        await new Promise((resolve) => { setTimeout(resolve, 200); });
        await route.continue();
    });
    const picked = await page.evaluate(async () => {
        const host = document.querySelector('#bookmark-form-modal .bookmark-inline-form');
        window.__picked = [];
        await window.IconSetAuto.loadPicker();
        window.IconSetPicker.open(host, {
            query: 'jellyfin', onPick: (_icon, ref) => window.__picked.push(ref.name), notify() {},
        });
        return true;
    });
    expect(picked).toBe(true);
    const field = page.locator('.icon-set-picker input');
    await expect(page.locator('[data-icon-set-option]').first()).toBeVisible();
    await field.fill('sonarr');
    await field.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__picked)).toEqual(['sonarr']);
});
