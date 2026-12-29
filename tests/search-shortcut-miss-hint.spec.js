// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * A name finds its bookmark, also when no shortcut starts with it.
 *
 * With *Switch Search Mode* off — the default — typing letters looks for a
 * bookmark shortcut. When none starts with them the list shows the bookmarks
 * with that name, the best one selected, so Enter opens it. It used to be one
 * row that said to press `/`.
 */
async function typeInSearch(page, query) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    // A rendered bookmark is not the same promise as a built search component:
    // on a loaded runner the evaluate below reached a null dashboardInstance.
    await page.waitForFunction(
        () => window.dashboardInstance?.searchComponent != null, null, { timeout: 20_000 });
    return page.evaluate((q) => {
        const s = window.dashboardInstance.searchComponent;
        s.interleaveMode = false;          // shortcut-first, the default
        s.currentQuery = q;
        s.updateSearch();
        return (s.searchMatches || []).map((m) => ({
            type: m.type,
            label: m.label || '',
            name: m.bookmark?.name || '',
        }));
    }, query);
}

test('a name that matches no shortcut lists the bookmark', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 15_000 });
    const name = await page.evaluate(() => {
        const b = (window.dashboardInstance?.bookmarks || []).find((x) => (x.name || '').length > 5);
        return b ? b.name : null;
    });
    expect(name, 'no bookmark with a long enough name').toBeTruthy();

    const matches = await typeInSearch(page, name);
    expect(matches.map((m) => m.name), `typing "${name}" gave ${JSON.stringify(matches)}`).toContain(name);
});

test('a query nothing matches lists no bookmark', async ({ page }) => {
    const matches = await typeInSearch(page, 'zzzqqxnothingmatchesthis');
    expect(matches.filter((m) => m.name)).toEqual([]);
});

/*
 * `/` switches one search between shortcut and name, in both states of
 * *Switch Search Mode*; only its meaning flips.
 */
async function openSearchAndType(page, { interleaveMode }) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(async (m) => {
        // Built from a lazily fetched bundle, so it can still be null here.
        await window.SearchLoader?.ensureReady?.();
        window.dashboardInstance.searchComponent.interleaveMode = m;
    }, interleaveMode);
    await page.keyboard.press('>');
    await expect
        .poll(() => page.evaluate(() => Boolean(window.dashboardInstance?.searchComponent?.isActive?.())),
            { timeout: 15_000 })
        .toBe(true);
    await page.keyboard.type('abc');
    return page.evaluate(() => window.dashboardInstance.searchComponent.currentQuery);
}

test('/ switches the mode with Switch Search Mode off', async ({ page }) => {
    const before = await openSearchAndType(page, { interleaveMode: false });
    expect(before).toBe('abc');

    await page.keyboard.press('/');
    const after = await page.evaluate(() => window.dashboardInstance.searchComponent.currentQuery);

    // In front, not appended: the prefix is read from the first character. A
    // trailing slash would land in the box and switch nothing.
    expect(after).toBe('/abc');
});

test('/ switches the mode with Switch Search Mode on', async ({ page }) => {
    const before = await openSearchAndType(page, { interleaveMode: true });
    expect(before).toBe('abc');

    await page.keyboard.press('/');
    const after = await page.evaluate(() => window.dashboardInstance.searchComponent.currentQuery);

    expect(after).toBe('/abc');
});

/*
 * `/` on an empty box enters tag mode now.
 *
 * It used to type the character, because at the time `/` meant nothing there.
 * When tags moved into the search panel it became that mode's prefix
 * (SearchComponent.MODE_ENTRY), and a bare `/` sitting in an empty box was
 * never useful. The mode switch itself is untouched: with something typed, `/`
 * still leads the query.
 */
test('pressing / on an empty search enters tag mode', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(async () => {
        // Built from a lazily fetched bundle, so it can still be null here.
        await window.SearchLoader?.ensureReady?.();
        window.dashboardInstance.searchComponent.interleaveMode = false;
    });
    await page.keyboard.press('>');
    await expect
        .poll(() => page.evaluate(() => Boolean(window.dashboardInstance?.searchComponent?.isActive?.())),
            { timeout: 15_000 })
        .toBe(true);

    await page.keyboard.press('/');
    const after = await page.evaluate(() => window.dashboardInstance.searchComponent.currentQuery);
    expect(after).toBe('tag:');

    // And with something typed, the key still leads the query rather than
    // replacing it.
    await page.evaluate(() => {
        const sc = window.dashboardInstance.searchComponent;
        sc.currentQuery = 'read';
        sc.updateSearch();
    });
    await page.keyboard.press('/');
    expect(await page.evaluate(
        () => window.dashboardInstance.searchComponent.currentQuery)).toBe('/read');
});
