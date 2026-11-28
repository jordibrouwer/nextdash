// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * Past 500 rows the ones far outside the window are not laid out (big-page.js).
 * What can be seen must never carry the class: it clips.
 */
async function open(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

const seenButFar = (page) => page.evaluate(() => [...document.querySelectorAll('.bookmark-link.row-far')]
    .filter((row) => { const r = row.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; }).length);

test('a long page skips far rows, shows near ones whole, and keeps its height', async ({ page }) => {
    await open(page);
    expect(await page.locator('.row-far').count(), 'a small page is left alone').toBe(0);

    const original = await (await page.request.get('/api/bookmarks?page=1')).json();
    const save = (rows) => page.evaluate(async (body) => (await nextDashFetch('/api/bookmarks?page=1', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })).status, rows);
    try {
        const category = original[0].category;
        const many = Array.from({ length: 700 }, (_, i) => ({
            name: `Long row ${i}`, url: `https://long-${i}.example.test/`, category, checkStatus: false, iconMode: 'letter',
        }));
        expect(await save([...original, ...many])).toBeLessThan(300);
        await open(page);
        // Every row drawn: the item limit would fold most of one category away.
        await page.evaluate(() => {
            window.dashboardInstance.settings.categoryItemLimit = 0;
            return window.dashboardInstance.renderDashboard({ animate: false, incremental: false });
        });

        await expect.poll(() => page.locator('.row-far').count()).toBeGreaterThan(200);
        await expect.poll(() => seenButFar(page)).toBe(0);
        const height = () => page.evaluate(() => document.documentElement.scrollHeight);
        // The page settles over the first frames (entry animation, the row
        // height being learnt): take it once two reads agree.
        let skipped = 0;
        await expect.poll(async () => {
            const before = skipped;
            skipped = await height();
            return skipped === before;
        }, { intervals: [500] }).toBe(true);

        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const last = page.locator('.bookmark-link', { hasText: 'Long row 699' });
        await expect(last).toBeVisible();
        await expect(last).not.toHaveClass(/row-far/);
        await expect.poll(() => seenButFar(page)).toBe(0);
        // A far row's height is taken from one drawn row, so the page may settle
        // a little as rows come into sight; it must not jump.
        expect(Math.abs((await height()) - skipped)).toBeLessThan(skipped * 0.03);
    } finally {
        await save(original);
    }
});
