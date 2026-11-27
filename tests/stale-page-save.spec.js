// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * A tab that is behind does not write its old page over a newer one.
 *
 * Saving a page sends the whole list the tab holds. A bookmark added from a
 * phone, the extension or a script while the tab stayed open was not in that
 * list, so the tab's next save (a drag, Alt+↓) took it off the page again,
 * with a 200 for an answer and nothing in the trash.
 *
 * The page now has a revision (internal/app/page_rev.go). The dashboard sends
 * the one its list was read at, the server refuses a save made from an older
 * page, and the tab says so and loads the page again.
 */

const isPageSave = (response) => response.request().method() === 'POST'
    && /\/api\/bookmarks\?(?:.*&)?page=\d+/.test(response.url());

async function openDashboard(page) {
    await page.setViewportSize({ width: 1400, height: 900 });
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
 * Add a bookmark the way another device would: straight to the server, past
 * everything this tab keeps track of. Plain fetch on purpose -- nextDashFetch
 * is the tab's own write path, and a write through it is one the tab knows of.
 */
async function addBehindTheTabsBack(page, pageId, name, url, category) {
    await page.evaluate(async (args) => {
        const headers = typeof nextDashWriteHeaders === 'function'
            ? nextDashWriteHeaders({ 'Content-Type': 'application/json' })
            : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/bookmarks/add', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                page: args.pageId,
                bookmark: { name: args.name, url: args.url, category: args.category, tags: [] },
            }),
        });
        if (!res.ok) throw new Error(`add failed: ${res.status}`);
    }, { pageId, name, url, category });
}

async function serverHas(page, pageId, url) {
    return page.evaluate(async (args) => {
        const res = await fetch(`/api/bookmarks?page=${args.pageId}`, { cache: 'no-store' });
        const list = res.ok ? await res.json() : [];
        return list.some((bm) => bm.url === args.url);
    }, { pageId, url });
}

/** Take the test's bookmark off the page again; the data folder is shared. */
async function removeFromServer(page, pageId, url) {
    await page.evaluate(async (args) => {
        const res = await fetch(`/api/bookmarks?page=${args.pageId}`, { cache: 'no-store' });
        if (!res.ok) return;
        const list = await res.json();
        const next = list.filter((bm) => bm.url !== args.url);
        if (next.length === list.length) return;
        const headers = typeof nextDashWriteHeaders === 'function'
            ? nextDashWriteHeaders({ 'Content-Type': 'application/json' })
            : { 'Content-Type': 'application/json' };
        await fetch(`/api/bookmarks?page=${args.pageId}`, { method: 'POST', headers, body: JSON.stringify(next) });
    }, { pageId, url }).catch(() => {});
}

test.describe('saving a page from a tab that is behind', () => {
    test('a move made after another device added a bookmark is refused, and the bookmark stays', async ({ page }) => {
        const url = `https://example.com/stale-page-${Date.now()}.test`;
        const name = `Added elsewhere ${Date.now()}`;

        await openDashboard(page);
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const row = await focusMovableRow(page);
        test.skip(row === null, 'needs a manually-ordered category with two rows');

        try {
            // The tab read the page; now the page moves on without it.
            await addBehindTheTabsBack(page, pageId, name, url, row.categoryId);
            expect(await page.evaluate(
                (target) => window.dashboardInstance.bookmarks.some((bm) => bm.url === target), url,
            ), 'the tab must still be showing the page from before the add').toBe(false);

            // Focus again: the add ran in the page and may have moved it.
            await focusMovableRow(page);
            const refused = page.waitForResponse(isPageSave, { timeout: 15_000 });
            await page.keyboard.press('Alt+ArrowDown');
            const response = await refused;

            expect(response.status(), 'a save made from the older page').toBe(409);
            expect((await response.json()).error).toBe('stale_page');
            expect(response.request().headers()['x-nextdash-page-rev'], 'the save names the revision it was made from').toBeTruthy();

            // Nothing was written: the bookmark from the other device is there.
            expect(await serverHas(page, pageId, url)).toBe(true);

            // The reader is told, and the page is loaded again with it on it.
            await expect(page.getByText(/changed somewhere else/i).first()).toBeVisible({ timeout: 10_000 });
            await expect.poll(() => page.evaluate(
                (target) => window.dashboardInstance.bookmarks.some((bm) => bm.url === target), url,
            ), { timeout: 15_000 }).toBe(true);
            await expect(page.locator(`#dashboard-layout .bookmark-link[data-bookmark-url="${url}"]`).first())
                .toBeVisible({ timeout: 10_000 });

            // And the same move, made again from the page as it now is, goes through.
            const again = await focusMovableRow(page);
            expect(again).not.toBeNull();
            const accepted = page.waitForResponse(isPageSave, { timeout: 15_000 });
            await page.keyboard.press('Alt+ArrowDown');
            expect((await accepted).status()).toBe(200);
            expect(await serverHas(page, pageId, url), 'the accepted save kept the bookmark too').toBe(true);
        } finally {
            await removeFromServer(page, pageId, url);
        }
    });

    test('a move in a tab that is up to date is saved as before', async ({ page }) => {
        await openDashboard(page);
        const row = await focusMovableRow(page);
        test.skip(row === null, 'needs a manually-ordered category with two rows');

        const saved = page.waitForResponse(isPageSave, { timeout: 15_000 });
        await page.keyboard.press('Alt+ArrowDown');
        const response = await saved;

        expect(response.status()).toBe(200);
        expect((await response.json()).rev, 'the answer carries the page\'s new revision').toBeTruthy();

        // Put it back, so the page is as the next spec expects it.
        const back = page.waitForResponse(isPageSave, { timeout: 15_000 });
        await page.keyboard.press('Alt+ArrowUp');
        expect((await back).status(), 'the second save is made from the first one\'s answer').toBe(200);
    });
});
