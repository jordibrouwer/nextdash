// @ts-check
const { test, expect } = require('./fixtures');
const { openBookmarksWithHealth } = require('./helpers/bookmarks-health');

/**
 * "Depends on" in the Health section of the bookmark panel: which bookmarks it
 * offers, what is posted, and the line a bookmark that others depend on gets.
 * What it does to the alerts is internal/app/health_depends_test.go.
 */

const section = (page, name) => page.locator(`#config-bm-panel [data-bm-section="${name}"]`);

async function openSection(page, name) {
    const tab = { edit: 'details', health: 'health', monitor: 'health' }[name];
    if (tab) {
        await page.locator(`#config-bm-panel [data-bm-tab-panel="${tab}"]`).click();
        // The Health tab folds its details: open every section of it.
        if (tab === 'health') {
            await page.locator('#config-bm-panel [data-bm-acc]').evaluateAll((all) => all.forEach((d) => { d.open = true; }));
        }
        return section(page, name);
    }
    await page.locator('#config-bm-panel [data-bm-more-toggle]').click();
    return page.locator('#config-bm-panel .config-bm-panel-head');
}

async function setUp(page, links) {
    const { bookmarks } = await openBookmarksWithHealth(page, (issues) => issues.map((issue, i) => (i === 0
        ? { ...issue, monitor: true, checkStatus: true } : issue)));
    // The first two bookmarks with a URL of their own become a service and its host.
    const [app, host, third] = bookmarks;
    await page.evaluate(({ urls, given }) => {
        window.dashboardInstance.allBookmarks.forEach((b) => {
            const at = urls.indexOf(b.url);
            b.monitor = at >= 0;
            b.dependsOn = '';
            if (at >= 0 && given[at] != null) b.dependsOn = window.BookmarkUrlUtils.canonicalBookmarkURLKey(urls[given[at]]);
        });
    }, { urls: [app, host, third].map((b) => b.url), given: links });
    await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: app.name }) }).first().click();
    const section = await openSection(page, 'health');
    return { section, app, host, third };
}

test('a monitored bookmark can be picked, and its address is posted', async ({ page }) => {
    // The third depends on the host, so it is not offered itself.
    const { section, host, third } = await setUp(page, [null, null, 1]);
    const select = section.locator('[data-depends-on]');
    const offered = await select.locator('option').allTextContents();
    expect(offered).toContain(host.name);
    expect(offered).not.toContain(third.name);
    let posted = null;
    await page.route('**/api/health/expectations', async (route) => {
        posted = route.request().postDataJSON();
        await route.fulfill({ json: { status: 'success' } });
    });
    await select.selectOption({ label: host.name });
    await section.locator('[data-expect-save]').click();
    await expect.poll(() => posted?.dependsOn).toBe(await page.evaluate((u) => window.BookmarkUrlUtils.canonicalBookmarkURLKey(u), host.url));
});

test('a bookmark others depend on says so and offers no choice', async ({ page }) => {
    const { section } = await setUp(page, [null, 0, 0]);
    await expect(section.locator('[data-depends-on-note]')).toContainText('(2)');
    await expect(section.locator('[data-depends-on]')).toHaveCount(0);
});
