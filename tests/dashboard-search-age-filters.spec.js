// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * `opened:` and `added:` were only half wired up.
 *
 * The parser understood them and matchesAdvancedFilters applied them, but the
 * autocomplete carried its own hardcoded list of four keys. So the two age
 * filters worked when typed out in full, while being absent from the hint panel,
 * unoffered as a prefix, and — the one that shows — never recognised as a
 * finished filter query, so the completion list kept firing on top of real
 * results instead of getting out of the way.
 */

async function openDashboard(page) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => !!window.dashboardInstance?.searchComponent, null, { timeout: 20_000 });
}

const search = (page, fn) => page.evaluate(
    // eslint-disable-next-line no-new-func
    (body) => new Function('s', `return (${body})(s);`)(window.dashboardInstance.searchComponent),
    fn.toString());

test.describe('the age filters are offered like every other filter', () => {
    test('the hint panel lists them', async ({ page }) => {
        await openDashboard(page);
        const completions = await search(page,
            (s) => s.getFilterHintItems().map((item) => item.completion.trim()));

        expect(completions).toContain('opened:');
        expect(completions).toContain('added:');
        // And the four that were always there are still there.
        expect(completions).toEqual(
            expect.arrayContaining(['category:', 'status:', 'page:', 'tag:']));
    });

    test('typing a prefix suggests them', async ({ page }) => {
        await openDashboard(page);

        const fromOpen = await search(page,
            (s) => s.getFilterAutocompleteMatches('open').map((m) => m.completion.trim()));
        expect(fromOpen).toContain('opened:');

        const fromAdd = await search(page,
            (s) => s.getFilterAutocompleteMatches('add').map((m) => m.completion.trim()));
        expect(fromAdd).toContain('added:');
    });

    test('the incomplete-query check recognises a half-typed key', async ({ page }) => {
        await openDashboard(page);
        expect(await search(page, (s) => s._isIncompleteFilterQuery('open'))).toBe(true);
        expect(await search(page, (s) => s._isIncompleteFilterQuery('opened:'))).toBe(true);
        expect(await search(page, (s) => s._isIncompleteFilterQuery('added:'))).toBe(true);
        // Something that is not a filter key at all still is not one.
        expect(await search(page, (s) => s._isIncompleteFilterQuery('zebra:'))).toBe(false);
    });

    test('a finished age filter counts as finished', async ({ page }) => {
        await openDashboard(page);
        expect(await search(page, (s) => s._isCompleteFilterQuery('opened:week'))).toBe(true);
        expect(await search(page, (s) => s._isCompleteFilterQuery('added:month'))).toBe(true);
        // `never` says something under opened:, nothing under added:.
        expect(await search(page, (s) => s._isCompleteFilterQuery('opened:never'))).toBe(true);
        expect(await search(page, (s) => s._isCompleteFilterQuery('added:never'))).toBe(false);
        // A word matchesAgeFilter does not know is not a finished query either,
        // or the completion list would go quiet on a typo.
        expect(await search(page, (s) => s._isCompleteFilterQuery('added:banana'))).toBe(false);
    });

    test('the values are suggested once the key is typed', async ({ page }) => {
        await openDashboard(page);

        const opened = await search(page,
            (s) => s.getFilterAutocompleteMatches('opened:').map((m) => m.completion.trim()));
        expect(opened).toEqual(
            ['opened:today', 'opened:week', 'opened:month', 'opened:year', 'opened:never']);

        const added = await search(page,
            (s) => s.getFilterAutocompleteMatches('added:').map((m) => m.completion.trim()));
        expect(added).toEqual(['added:today', 'added:week', 'added:month', 'added:year']);

        // And they narrow as you type, like the status values do.
        const narrowed = await search(page,
            (s) => s.getFilterAutocompleteMatches('opened:w').map((m) => m.completion.trim()));
        expect(narrowed).toEqual(['opened:week']);
    });

    test('the filters still actually filter', async ({ page }) => {
        await openDashboard(page);
        const result = await page.evaluate(() => {
            const s = window.dashboardInstance.searchComponent;
            const now = Date.now();
            const fresh = { url: 'https://fresh.example', name: 'fresh', lastOpened: now, createdAt: now };
            const old = {
                url: 'https://old.example',
                name: 'old',
                lastOpened: now - 400 * 86400000,
                createdAt: now - 400 * 86400000,
            };
            const never = { url: 'https://never.example', name: 'never', lastOpened: 0, createdAt: now };
            return {
                freshWeek: s.matchesAdvancedFilters(fresh, { opened: 'week' }),
                oldWeek: s.matchesAdvancedFilters(old, { opened: 'week' }),
                neverNever: s.matchesAdvancedFilters(never, { opened: 'never' }),
                freshNever: s.matchesAdvancedFilters(fresh, { opened: 'never' }),
                freshAddedToday: s.matchesAdvancedFilters(fresh, { added: 'today' }),
                oldAddedToday: s.matchesAdvancedFilters(old, { added: 'today' }),
            };
        });

        expect(result).toEqual({
            freshWeek: true,
            oldWeek: false,
            neverNever: true,
            freshNever: false,
            freshAddedToday: true,
            oldAddedToday: false,
        });
    });
});

/**
 * host: / site: and age ranges (added:<30d, opened:>90d). The server's MCP
 * search reads the same words; search_filters_test.go pins that side.
 */
test.describe('host:, site: and age ranges', () => {
    test('typing site: in the panel keeps only that host', async ({ page }) => {
        await openDashboard(page);
        // A host from this install's own bookmarks, so the test needs no seed.
        const host = await page.evaluate(() => {
            const all = window.dashboardInstance.searchComponent._collectFilterBookmarkPool();
            const hosts = all.map((b) => { try { return new URL(b.url).hostname; } catch { return ''; } }).filter(Boolean);
            return hosts[0] || '';
        });
        expect(host, 'the dashboard has a bookmark with a host').not.toBe('');
        const bare = host.replace(/^www\./, '');

        await page.evaluate(() => document.body.focus());
        await page.keyboard.type(`site:${bare}`);
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.searchComponent.currentQuery)).toBe(`site:${bare}`);
        await expect.poll(() => page.evaluate(() => (window.dashboardInstance.searchComponent.searchMatches || [])
            .filter((m) => m.type === 'bookmark').length)).toBeGreaterThan(0);
        const hosts = await page.evaluate(() => (window.dashboardInstance.searchComponent.searchMatches || [])
            .filter((m) => m.type === 'bookmark')
            .map((m) => new URL(m.bookmark.url).hostname));
        for (const h of hosts) expect(h).toContain(bare);
        expect(await search(page, (s) => s._isCompleteFilterQuery('site:example.com'))).toBe(true);
    });

    test('the filters parse and match like the server', async ({ page }) => {
        await openDashboard(page);
        const result = await page.evaluate(() => {
            const s = window.dashboardInstance.searchComponent;
            const day = (n) => Date.now() - n * 86400000;
            const repo = { url: 'https://github.com/a/b', name: 'repo', createdAt: day(5), lastOpened: day(1) };
            const gist = { url: 'https://gist.github.com/x', name: 'gist', createdAt: day(200), lastOpened: day(120) };
            const docs = { url: 'https://docs.example.com/', name: 'docs', createdAt: day(200), lastOpened: 0 };
            const run = (q) => {
                const { filters } = s.parseSearchFilters(q);
                return [repo, gist, docs].filter((b) => s.matchesAdvancedFilters(b, filters)).map((b) => b.name);
            };
            return {
                site: run('site:github.com'),
                hostUrl: run('host:https://www.gist.github.com/whatever'),
                notHost: run('-host:github.com'),
                added: run('added:<30d'),
                opened: run('opened:>90d'),
                openedNotNever: run('opened:>90d -opened:never'),
                weeks: run('added:>3w'),
                complete: [s._isCompleteFilterQuery('added:<30d'), s._isCompleteFilterQuery('opened:>90d'), s._isCompleteFilterQuery('added:<x')],
                // "si" is a word, not a half-typed site:.
                siIsAWord: s._isIncompleteFilterQuery('si'),
                hints: s.getFilterHintItems().map((i) => i.completion.trim()),
            };
        });
        expect(result.site).toEqual(['repo', 'gist']);
        expect(result.hostUrl).toEqual(['gist']);
        expect(result.notHost).toEqual(['docs']);
        expect(result.added).toEqual(['repo']);
        expect(result.opened).toEqual(['gist', 'docs']);
        expect(result.openedNotNever).toEqual(['gist']);
        expect(result.weeks).toEqual(['gist', 'docs']);
        expect(result.complete).toEqual([true, true, false]);
        expect(result.siIsAWord).toBe(false);
        expect(result.hints).toContain('host:');
        expect(result.hints).not.toContain('site:');
    });
});
