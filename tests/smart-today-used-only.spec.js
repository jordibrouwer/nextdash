// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen } = require('./e2e-helpers');

/** Today shows what you use: nothing until something was opened or pinned. */
test('Today leaves out links that were never opened', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    const names = (list) => page.evaluate((bookmarks) => {
        const d = window.dashboardInstance;
        d.settings.smartTodayPageIds = [];
        const today = d.smartCollections.getSmartCollections(bookmarks)
            .find((c) => c.id === '__smart_today__');
        return today ? today.bookmarks.map((b) => b.name).sort() : null;
    }, list);
    const never = [
        { name: 'Calendar', url: 'https://calendar.example/', openCount: 0 },
        { name: 'Mail', url: 'https://mail.example/', openCount: 0 },
    ];
    expect(await names(never)).toBeNull();
    expect(await names([
        ...never,
        { name: 'Used', url: 'https://used.example/', openCount: 1, lastOpened: Date.now() },
        { name: 'Pinned', url: 'https://pinned.example/', openCount: 0, pinned: true },
    ])).toEqual(['Pinned', 'Used']);
});
