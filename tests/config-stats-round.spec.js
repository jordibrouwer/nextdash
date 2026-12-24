// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/** What the statistics review of December 2026 fixed and added. */

const DAY = 86400000;

async function openStats(page) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('stats'));
    await page.waitForFunction(() => window.DashboardConfigStatsReady === true
        && window.DashboardConfigStatsFiguresReady === true, null, { timeout: 20_000 });
    await page.waitForFunction(() => {
        const c = window.dashboardInstance.config;
        return c._statsHealth !== undefined && c._statsInboxItems !== undefined && c._statsTrend !== undefined;
    }, null, { timeout: 20_000 });
}

/** Put data in place and draw one tab. */
const show = (page, tab, fields = {}, bookmarks = null) => page.evaluate(({ tab, fields, bookmarks }) => {
    const d = window.dashboardInstance;
    const pageId = d.pages?.[0]?.id ?? 1;
    if (bookmarks) d.allBookmarks = bookmarks.map((b) => ({ pageId, tags: [], ...b }));
    Object.assign(d.config, fields);
    d.config.statsTab = tab;
    d.config.repaintStatsBody();
}, { tab, fields, bookmarks });

const usageOf = (days) => ({ since: Date.now() - 60 * DAY, days });
const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test.describe('statistics: fixes', () => {
    test('choosing a page repaints once, however often it is done', async ({ page }) => {
        await openStats(page);
        const other = await page.evaluate(() => {
            const d = window.dashboardInstance;
            if (d.pages.length < 2) d.pages = [...d.pages, { id: 9901, name: 'Probe page' }];
            const c = d.config;
            c.render();
            const real = c.repaintStatsBody;
            window.__repaints = 0;
            c.repaintStatsBody = function (...args) { window.__repaints += 1; return real.apply(this, args); };
            return String(d.pages[1].id);
        });
        const select = page.locator('[data-stats-scope]');
        for (const value of [other, '', other, '']) await select.selectOption(value);
        expect(await page.evaluate(() => window.__repaints)).toBe(4);
    });

    test('a change of page in the overview says what it does not reach', async ({ page }) => {
        await openStats(page);
        await page.evaluate(() => {
            const d = window.dashboardInstance;
            if (d.pages.length < 2) d.pages = [...d.pages, { id: 9901, name: 'Probe page' }];
            // A page with nothing on it shows the empty state, not figures.
            d.allBookmarks = [...(d.allBookmarks || []),
                { name: 'Probe', url: 'https://probe.example', pageId: d.pages[1].id, tags: [], openCount: 0 }];
            d.config.render();
        });
        await expect(page.locator('.config-stats-scope-note')).toHaveCount(0);
        await page.locator('[data-stats-scope]').selectOption({ index: 2 });
        await expect(page.locator('.config-stats-scope-note')).toContainText('whole library');
    });

    test('the last-used chart counts local calendar days', async ({ page }) => {
        await openStats(page);
        const out = await page.evaluate(() => {
            const at = new Date(2026, 8, 28, 9).getTime();
            const real = Date.now;
            Date.now = () => at;
            try {
                // Yesterday evening is less than 24 hours ago, and still yesterday.
                const a = window.dashboardInstance.config.computeActivity([
                    { lastOpened: new Date(2026, 8, 27, 22).getTime() },
                    { lastOpened: at - 60000 },
                    { lastOpened: at + 5 * 86400000 },
                    { lastOpened: new Date(2026, 8, 21, 23).getTime() },
                ], 7);
                return { buckets: a.buckets, active: a.activeCount };
            } finally { Date.now = real; }
        });
        expect(out).toEqual({ buckets: [0, 0, 0, 0, 0, 1, 2], active: 3 });
    });

    test('a comparison needs a previous period inside the kept days', async ({ page }) => {
        await openStats(page);
        const out = await page.evaluate(() => {
            const now = new Date(2026, 8, 28, 14).getTime();
            const log = [];
            for (let i = 0; i < 900; i++) log.push(now - i * 86400000);
            const c = window.dashboardInstance.config;
            return [30, 90, 365].map((n) => c.statsOpenLogSeries([{ openLog: log }], n, now).prevTotal !== null);
        });
        expect(out).toEqual([true, true, false]);
    });

    test('an inbox and finders that could not be read are not shown as empty', async ({ page }) => {
        await openStats(page);
        // Only the reads of Statistics: the dashboard needs both to start.
        await page.route(/\/api\/inbox(\?.*)?$/, (r) => r.fulfill({ status: 500, body: '' }));
        await page.route('**/api/finders', (r) => r.fulfill({ status: 500, body: '' }));
        await page.evaluate(async () => {
            const c = window.dashboardInstance.config;
            await Promise.all([c.loadStatsInbox(), c.loadStatsFinders()]);
        });
        await page.locator('[data-stats-tab="inbox"]').click();
        await expect(page.locator('#config-stats-body')).toContainText('could not be read');
        await page.locator('[data-stats-tab="usage"]').click();
        await expect(page.locator('#config-stats-body')).toContainText('could not be read');
        await expect(page.locator('#config-stats-body')).not.toContainText('No finders yet');
    });

    test('one of something is written in the singular', async ({ page }) => {
        await openStats(page);
        const base = await page.evaluate(() => window.dashboardInstance.config._statsHealth || {});
        await show(page, 'overview', {
            _statsHealth: { certificates: {}, ...base, broken: 1, oldestBrokenAt: 0, brokenWithoutCopy: 1 },
        }, [{ url: 'https://b.example', name: 'B', openCount: 0 }]);
        await expect(page.locator('[data-attention="broken"]')).toContainText('1 link is not answering');
        // Nothing was opened exactly once, so the line does not say "0".
        await expect(page.locator('#config-stats-body')).toContainText('1 bookmark never opened.');
        await expect(page.locator('#config-stats-body')).not.toContainText('0 opened only once');
    });

    test('the inbox range is remembered', async ({ page }) => {
        const buckets = { [new Date().toISOString().slice(0, 10)]: { added: 2, deleted: 1, promoted: 0 } };
        await page.route('**/api/inbox-stats', (r) => r.fulfill({
            json: { totalAdded: 2, totalDeleted: 1, totalPromoted: 0, bySource: { manual: 2 }, dailyBuckets: buckets },
        }));
        await openStats(page);
        await page.locator('[data-stats-tab="inbox"]').click();
        await page.locator('[data-stats-inbox-range="90"]').click();
        await page.reload();
        await page.waitForFunction(() => !!window.dashboardInstance?.config, null, { timeout: 20_000 });
        expect(await page.evaluate(() => window.dashboardInstance.config.statsInboxRange)).toBe(90);
    });

    test('a name in the export cannot run as a formula', async ({ page }) => {
        await openStats(page);
        await show(page, 'usage', {
            _statsUsage: usageOf({ [today()]: { sources: { search: 3 }, methods: { touch: 3 }, finders: { gh: 2 } } }),
            _statsFinders: [{ name: 'GitHub', shortcut: 'gh', useCount: 7 }],
        }, [{ url: 'https://a.example', name: 'A', openCount: 2, tags: ['a\rb'] }]);
        const csv = await page.evaluate(async () => {
            const c = window.dashboardInstance.config;
            window.dashboardInstance.pages[0].name = '=HYPERLINK("https://x.example")';
            c.statsPageFilter = String(window.dashboardInstance.pages[0].id);
            let captured = null;
            c.triggerDownload = (blob) => { captured = blob; };
            await c.exportStatsCSV();
            return captured ? captured.text() : '';
        });
        const cells = csv.split('\n').flatMap((l) => l.split(','));
        expect(cells.filter((c) => /^"?[=+@]/.test(c))).toEqual([]);
        expect(csv).toContain(`"'=HYPERLINK`);
        expect(csv).toMatch(/"tag[^"\n]*a\rb"/);
        for (const row of ['opened_from:search,3', 'opened_with:touch,3', 'finder_uses:GitHub,7', 'usage_included,1', 'library_included,', 'server_included,']) {
            expect(csv).toContain(row);
        }
    });
});

test.describe('statistics: health days west of UTC', () => {
    test.use({ timezoneId: 'America/New_York' });
    test('a daily point stands on its own date', async ({ page }) => {
        await openStats(page);
        const days = await page.evaluate(() => {
            const c = window.dashboardInstance.config;
            const at = (d) => Date.UTC(2026, 8, d);
            const points = [{ t: at(1), n: 10, u: 1, c: 80, o: 4, g: 3 }, { t: at(3), n: 10, u: 1, c: 90, o: 5 }];
            return {
                healthy: c.statsHealthySeries(points).map((p) => new Date(p.t).getDate()),
                untagged: c.statsTrendSeries(points, 'g').map((p) => p.v),
                response: c.statsResponseDays({ days: [{ d: at(2), p: 40 }] }).map((p) => new Date(p.t).getDate()),
            };
        });
        expect(days).toEqual({ healthy: [1, 2, 3], untagged: [3, null, 0], response: [2] });
    });
});

test.describe('statistics: new figures', () => {
    test('figures answer from their data', async ({ page }) => {
        await openStats(page);
        const out = await page.evaluate(() => {
            const c = window.dashboardInstance.config;
            const DAY = 86400000;
            const now = new Date(2026, 8, 28, 14).getTime();
            const times = (n, ago) => new Array(n).fill(now - ago * DAY);
            const movers = c.statsMovers([
                { name: 'up', openLog: [...times(5, 2), ...times(1, 40)] },
                { name: 'down', openLog: [...times(1, 2), ...times(6, 40), now - 59 * DAY] },
                { name: 'noise', openLog: [...times(2, 2), ...times(1, 40)] },
            ], now);
            return {
                ready: movers.ready,
                risers: movers.risers.map((r) => [r.name, r.prev, r.cur]),
                fallers: movers.fallers.map((r) => [r.name, r.prev, r.cur]),
                tooShort: c.statsMovers([{ name: 'x', openLog: times(5, 3) }], now).ready,
                forgotten: c.statsForgottenFavourites([
                    { name: 'old', openCount: 9, lastOpened: now - 45 * DAY },
                    { name: 'recent', openCount: 9, lastOpened: now - 5 * DAY },
                    { name: 'rare', openCount: 2, lastOpened: now - 45 * DAY },
                ], now),
                tags: c.statsOpensPerTag([
                    { openCount: 4, tags: ['Go', 'go', 'web'] }, { openCount: 3, tags: ['go'] }, { openCount: 0, tags: ['idle'] },
                ]).map((r) => [r.label.toLowerCase(), r.opens]),
                stuck: (({ added, stuck, pct }) => ({ added, stuck, pct }))(c.statsStuck([
                    { createdAt: now - 90 * DAY, lastOpened: now - 10 * DAY },
                    { createdAt: now - 90 * DAY, lastOpened: now - 85 * DAY },
                    { createdAt: now - 5 * DAY, lastOpened: now },
                ], now)),
            };
        });
        expect(out).toEqual({
            ready: true,
            risers: [['up', 1, 5]],
            fallers: [['down', 7, 1]],
            tooShort: false,
            forgotten: [{ name: 'old', opens: 9, idleDays: 45 }],
            tags: [['go', 7], ['web', 4]],
            stuck: { added: 2, stuck: 1, pct: 50 },
        });
    });

    test('the new panels are drawn on their tabs', async ({ page }) => {
        await openStats(page);
        const now = Date.now();
        await show(page, 'usage', {
            statsRange: 30,
            _statsUsage: usageOf({ [today()]: { sources: { dashboard: 3, shortcut: 1 }, methods: { mouse: 4 }, finders: { gh: 2 } } }),
            _statsFinders: [{ name: 'GitHub', shortcut: 'GH', useCount: 2 }],
        }, [{ url: 'https://a.example', name: 'Old friend', openCount: 9, lastOpened: now - 45 * DAY, createdAt: now - 90 * DAY, tags: ['go'] }]);
        await expect(page.locator('#config-stats-ways')).toContainText('Dashboard');
        await expect(page.locator('#config-stats-ways')).toContainText('3 · 75%');
        await expect(page.locator('#config-stats-finder-use')).toContainText('GitHub');
        await expect(page.locator('#config-stats-forgotten')).toContainText('Old friend');
        await expect(page.locator('#config-stats-tag-opens')).toContainText('go');

        await show(page, 'collection');
        await expect(page.locator('#config-stats-stuck')).toContainText('100% still in use');

        const t = (ago) => Math.floor(now / DAY) * DAY - ago * DAY;
        const base = await page.evaluate(() => window.dashboardInstance.config._statsHealth || {});
        await show(page, 'health', {
            _statsTrend: [{ t: t(2), n: 10, c: 80, g: 5, o: 1, m: 2 }, { t: t(0), n: 10, c: 90, g: 3, o: 1, m: 2 }],
            _statsHealth: { ...base, trend: [{ t: t(2), n: 10, c: 80, g: 5, o: 1, m: 2 }, { t: t(0), n: 10, c: 90, g: 3, o: 1, m: 2 }],
                fleet: { monitors: 1, windows: {}, days: [{ d: t(1), n: 3, u: 3, p: 40 }, { d: t(0), n: 3, u: 3, p: 60 }] } },
        });
        await expect(page.locator('#config-stats-trends')).toContainText('+10');
        await expect(page.locator('#config-stats-trends')).toContainText('−2');
        await expect(page.locator('#config-stats-response')).toBeVisible();
    });
});
