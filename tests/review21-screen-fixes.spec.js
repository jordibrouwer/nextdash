// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the twenty-first code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const script = (page, file) => page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'js', file) });

test.describe('in the app', () => {
    test.beforeEach(async ({ page, request }) => {
        const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
        await post('/api/reset', { confirm: true });
        await post('/api/pages', [{ id: 1, name: 'main' }]);
        await post('/api/settings', { globalShortcuts: false, columnsPerRow: 3,
            quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
        await post('/api/categories?page=1', [{ id: 'a', name: 'Alpha' }]);
        await post('/api/bookmarks?page=1', [{ name: 'One', url: 'https://one.example/', category: 'a' }]);
        await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
    });

    test('the edit panel shows the sorting a category has, whichever it is', async ({ page }) => {
        for (const mode of ['added', 'issues']) {
            await page.keyboard.press('Shift+E');
            await page.evaluate((m) => window.DashboardCategorySort.setCategorySortMode(window.dashboardInstance, 'a', m), mode);
            await page.locator('.category[data-category-id="a"] .category-title').first().click();
            await expect(page.locator('#edit-mode-panel [data-edit-field="sort"]')).toHaveValue(mode);
            await page.keyboard.press('Shift+E');
            await expect(page.locator('#edit-mode-panel [data-edit-field="sort"]')).toHaveCount(0);
        }
    });

    test('a year of statistics counts all of its days', async ({ page }) => {
        await page.evaluate(() => window.dashboardInstance.config.openConfigView('stats'));
        await page.waitForFunction(() => typeof window.dashboardInstance.config.computeActivity === 'function');
        const counted = await page.evaluate(() => [[365, 362], [365, 364], [90, 89], [365, 366]].map(([days, ago]) => window.dashboardInstance.config
            .computeActivity([{ name: 'A', url: 'https://a.example/', lastOpened: Date.now() - ago * 86400000 }], days).activeCount));
        expect(counted).toEqual([1, 1, 1, 0]);
    });

    test('surprise me twice on one address that is there twice', async ({ page }) => {
        const opened = await page.evaluate(() => {
            const urls = [];
            const dash = { searchComponent: { openBookmark: (b) => urls.push(b.url) } };
            const pool = [{ url: 'https://a.example/', pageId: 1 }, { url: 'https://a.example/', pageId: 2 }];
            for (let i = 0; i < 2; i += 1) window.DashboardCategorySort.surpriseOpen(dash, 'tag:x', pool);
            return urls;
        });
        expect(opened).toHaveLength(2);
    });

    test('the unchecked tile opens the list that holds what it counted', async ({ page }) => {
        await page.addScriptTag({ url: '/static/js/dashboard/dashboard-widget-utils.js' });
        await page.addScriptTag({ url: '/static/js/dashboard/dashboard-widget-unchecked.js' });
        const out = await page.evaluate(() => {
            const u = window.DashboardWidgetUtils;
            const filters = [];
            window.DashboardWidgetUtils = { ...u, bookmarksOf: () => [
                { name: 'Old', url: 'https://old.example/', pageId: 1, checkStatus: true, lastChecked: Date.now() - 90 * 86400000 },
                { name: 'Off', url: 'https://off.example/', pageId: 1 },
            ], openHealthFiltered: (dash, filter) => { filters.push(filter); } };
            const body = document.createElement('div');
            document.body.appendChild(body);
            window.DashboardWidgets.unchecked(body, { type: 'unchecked', config: { includeDisabled: true } }, window.dashboardInstance);
            const buttons = [...body.querySelectorAll('button')];
            buttons.forEach((b) => b.click());
            window.DashboardWidgetUtils = u;
            return { filters: [...new Set(filters)].sort(), off: buttons.some((b) => b.textContent.includes('Off')), old: buttons.some((b) => b.textContent.includes('Old')) };
        });
        expect(out).toEqual({ filters: ['monitored', 'unchecked'], off: false, old: true });
    });

    test(':sort knows the modes and their old names', async ({ page }) => {
        await page.keyboard.press(':');
        const found = await page.evaluate(() => {
            const Commands = window.dashboardInstance.searchComponent?.commandsComponent || window.dashboardInstance.searchComponent?.commands;
            const sort = window.DashboardCategorySort;
            const real = sort.resolveFocusedCategoryId;
            sort.resolveFocusedCategoryId = () => 'a';
            const count = (word) => Commands.handleSortCommand([word], `:sort ${word}`).length;
            const out = ['issues', 'recent', 'custom', 'nonsense'].map(count);
            sort.resolveFocusedCategoryId = real;
            return out;
        });
        expect(found).toEqual([1, 1, 1, 0]);
    });
});

test.describe('on its own', () => {
    test.beforeEach(async ({ page }) => {
        await page.setContent('<div id="host"></div>');
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.DashboardGlancesDom = { el: (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text) n.textContent = text; return n; } };
        });
    });

    test('backups are read again after a while', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            const el = () => document.createElement('div');
            w.reads = 0;
            w.DashboardWidgetUtils = { DAY_MS: 864e5, authFetch: async () => { w.reads += 1; return new Response(JSON.stringify({ backups: [{ createdAt: new Date().toISOString(), size: 1 }], enabled: true, intervalDays: 1, keep: 3 })); },
                label: (d, k, f) => f, panel: el, headline: el, say() {}, statGrid: el, meter: el, footnote: el, rowList: el, row: el, rowLimit: () => 3, daysSince: () => 0, bytes: String, openConfigTab() {}, appendOverflowRow() {}, asOf: () => null };
        });
        await script(page, 'dashboard/dashboard-widget-backups.js');
        const reads = await page.evaluate(async () => {
            const dash = {};
            const body = document.getElementById('host');
            const seen = [];
            const draw = async () => { await window.DashboardWidgets.backups(body, {}, dash); seen.push(window.reads); };
            await draw();
            await draw();
            const now = Date.now;
            Date.now = () => now() + 6 * 60 * 1000;
            await draw();
            Date.now = now;
            return seen;
        });
        expect(reads).toEqual([1, 1, 2]);
    });

    test('the Overview figures come from cpu and mem when quicklook is off', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.DashboardGlances = { DASH: '-', usable: (v) => v, num: (v) => (Number.isFinite(v) ? v : null), tone: () => '', formatBytes: String };
            w.DashboardGlancesSections = { register: (d) => { w.Section = d.Section; w.plugin = d.plugin; } };
        });
        await script(page, 'dashboard/dashboard-glances-overview.js');
        const out = await page.evaluate(() => {
            const section = new window.Section({ t: (k, f) => f, blockShown: () => true, tip() {}, plugins: new Set(['cpu', 'mem', 'memswap']) });
            const block = section.figures({ cpu: { total: 23 }, mem: { percent: 61 }, memswap: { percent: 4 } });
            return [...block.querySelectorAll('.glances-card-value')].slice(0, 3).map((n) => n.textContent);
        });
        expect(out).toEqual(['23%', '61%', '4%']);
        expect(await page.evaluate(() => window.plugin)).toBeUndefined();
    });

    test('a redraw leaves the focus on the row it was on, in its own table', async ({ page }) => {
        await script(page, 'dashboard/dashboard-glances-table.js');
        const kept = await page.evaluate(() => {
            const host = document.getElementById('host');
            const draw = () => {
                host.innerHTML = ['data-glances-process', 'data-glances-container'].map((attr) => ['first', 'second'].map((table) => `<table data-glances-table="${table}"><tbody><tr tabindex="0" ${attr}="7"><td>x</td></tr></tbody></table>`).join('')).join('')
                    + '<button data-glances-host-chip="7">nas</button>';
            };
            return ['[data-glances-table="second"] [data-glances-process]', '[data-glances-table="second"] [data-glances-container]', '[data-glances-host-chip]'].map((selector) => {
                draw();
                host.querySelector(selector).focus();
                window.DashboardGlancesTable.keepSortFocus(host, draw);
                return document.activeElement === host.querySelector(selector);
            });
        });
        expect(kept).toEqual([true, true, true]);
    });

    test('the side panel shows what was recorded, on the list or not', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.DashboardGlancesDrawer = class {};
            w.DashboardGlancesChart = { sinceFor: () => 1, keepFocus: (h, f) => f(), panel: () => { const p = document.createElement('p'); p.className = 'chart'; return p; } };
        });
        await script(page, 'dashboard/dashboard-glances-detail.js');
        const out = await page.evaluate(async () => {
            const host = document.getElementById('host');
            host.innerHTML = '<div data-glances-drawer-body="history"></div>';
            const item = { kind: 'container', name: 'plex' };
            const run = async (seriesNames) => {
                const self = Object.create(window.DashboardGlancesDetail.prototype);
                Object.assign(self, { item, _seq: 0, base: { panel: host }, t: (k, f) => f, _trackedState: async () => ({ list: [], denied: false }),
                    _trackPrompt: () => { const p = document.createElement('p'); p.className = 'prompt'; return p; },
                    view: { seriesNames, fetchPath: async () => ({ kind: 'ok', body: { series: {} } }) } });
                await self._loadHistory();
                return [host.querySelectorAll('.chart').length, host.querySelectorAll('.prompt').length, host.querySelector('[data-glances-track]')?.getAttribute('data-glances-track') || ''];
            };
            return [await run(['ct:plex:cpu']), await run(['ct:other:cpu'])];
        });
        expect(out).toEqual([[3, 0, 'on'], [0, 1, '']]);
    });

    test('Beszel says "fine" only of what is up', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-widget-beszel.js'), 'utf8');
        const at = source.indexOf('    function drawAttention(');
        const body = source.slice(at, source.indexOf('\n    }\n', at) + 7);
        const out = await page.evaluate((code) => {
            const draw = new Function('num', 'Tile', 'el', `${code}; return drawAttention;`)(Number,
                { say: (d, w, key, values) => `${key} ${values.n}` }, window.DashboardGlancesDom.el);
            return [{ up: 2, paused: 3 }, { up: 0, paused: 3 }].map((counts) => {
                const wrap = document.createElement('div');
                draw(wrap, {}, {}, [], { counts });
                return [wrap.textContent, wrap.querySelector('[data-state]').dataset.state];
            });
        }, body);
        expect(out).toEqual([['allFine 2', 'up'], ['countPaused 3', 'paused']]);
    });
});
