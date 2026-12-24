// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the twenty-second code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const script = (page, file) => page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'js', file) });
const MIN = 60000;
const DAY = 86400000;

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

    test('a monitored link counts as checked', async ({ page }) => {
        const out = await page.evaluate(() => {
            const b = { url: 'https://a.example/', monitor: true };
            const search = window.dashboardInstance.searchComponent;
            return [...['checked', 'unchecked'].map((s) => search.matchesFilterKey(b, 'status', s)),
                ...['checked', 'unchecked'].map((s) => window.BookmarkPredicates.match(s, b))];
        });
        expect(out).toEqual([true, false, true, false]);
    });

    test('a widget that is gone is not in the attention list', async ({ page }) => {
        await page.evaluate(() => window.dashboardInstance.config.openConfigView('overview'));
        await page.waitForFunction(() => typeof window.dashboardInstance.config.overviewAttentionItems === 'function' && window.WidgetState);
        const counts = await page.evaluate(() => {
            const d = window.dashboardInstance;
            const failing = () => d.config.overviewAttentionItems().find((i) => i.action?.section === 'widgets')?.n || 0;
            d.widgets = [{ id: 'live', type: 'rss' }];
            window.WidgetState.fromResult('live', null, [], { title: 'RSS', pageId: d.currentPageId });
            const one = failing();
            window.WidgetState.fromResult('gone', null, [], { title: 'RSS', pageId: d.currentPageId });
            window.WidgetState.fromResult('lost', null, [], { title: 'RSS', pageId: 99 });
            return [one, failing()];
        });
        expect(counts).toEqual([1, 1]);
    });

    test('the wizard stays open when the widget could not be added', async ({ page }) => {
        await page.evaluate(() => window.dashboardInstance.config.openConfigView('widgets'));
        await page.waitForFunction(() => typeof window.dashboardInstance.config.finishWidgetWizard === 'function'
            && typeof window.dashboardInstance.config.addWidget === 'function', null, { timeout: 20_000 });
        const out = await page.evaluate(async () => {
            const cfg = window.dashboardInstance.config;
            const run = async (stored) => {
                const w = { type: 'custom', pageId: 1, server: 'https://api.example/', user: '', secret: 's3cret' };
                let hidden = 0;
                const modal = window.AppModal;
                window.AppModal = { ...modal, hide: () => { hidden += 1; } };
                const self = Object.assign(Object.create(cfg), {
                    _widgetWizard: w, widgetWizardProblem: () => ({}), confirmWidgetPageSwitch: async () => true,
                    widgetWizardCustomSecret: () => 's3cret', widgetWizardHeaderName: () => 'X', syncWidgetWizardConnect() {},
                    addWidget: async (type, options) => { if (stored) options.onSaved?.(); return stored; }, lastWidgetIndex: () => -1, widgetDraft: () => null,
                });
                await self.finishWidgetWizard();
                window.AppModal = modal;
                return [hidden, self._widgetWizard === w, w.busy];
            };
            return [await run(false), await run(true)];
        });
        expect(out[0]).toEqual([0, true, false]);
        expect(out[1].slice(0, 2)).toEqual([1, false]);
    });

    test('a refused reset leaves the categories spread', async ({ page }) => {
        const out = await page.evaluate(async () => {
            const dash = { settings: { categorySpreads: { 1: { a: true } } }, currentPageId: 1, categories: [], pages: [{ id: 1 }], saveSettings: async () => false };
            const refused = await window.DashboardCategorySpan.resetAllCategorySpreads(dash, 'page');
            const left = JSON.stringify(dash.settings.categorySpreads);
            dash.saveSettings = async () => true;
            return [refused, left, await window.DashboardCategorySpan.resetAllCategorySpreads(dash, 'page'), JSON.stringify(dash.settings.categorySpreads)];
        });
        expect(out).toEqual([0, '{"1":{"a":true}}', 1, '{}']);
    });

    test('renaming a category waits for the input method', async ({ page }) => {
        const names = await page.evaluate(async () => {
            const said = [];
            const title = document.querySelector('.category[data-category-id="a"] .category-title');
            const span = title.querySelector('span');
            window.dashboardInstance.renderCore._startBlockRename(title, span, { value: 'Alpha', ariaKey: 'x', ariaFallback: 'x', onCommit: async (n) => { said.push(n); } });
            const input = title.querySelector('.category-rename-input');
            input.value = 'にほ';
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
            const during = said.length;
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            return [during, said.length];
        });
        expect(names).toEqual([0, 1]);
    });

    test('a day without a report breaks the trend line', async ({ page }) => {
        await page.addScriptTag({ url: '/static/js/dashboard/dashboard-health.js' });
        const out = await page.evaluate((day) => {
            const p = (n) => ({ t: n * day, n: 10, h: 9 });
            const points = window.DashboardHealth.prototype.trendPoints.call({ report: { trend: [p(100), p(101), p(104)] } });
            return points.map((q) => [q.t / day, Boolean(q.n)]);
        }, DAY);
        expect(out).toEqual([[100, true], [101, true], [102, false], [103, false], [104, true]]);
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

    test('a failed read leaves the backups on the tile', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            const el = () => document.createElement('div');
            w.headlines = 0;
            w.down = false;
            w.DashboardWidgetUtils = { DAY_MS: 864e5, authFetch: async () => { if (w.down) throw new Error('net'); return new Response(JSON.stringify({ backups: [{ createdAt: new Date().toISOString(), size: 1 }], enabled: true, intervalDays: 1, keep: 3 })); },
                label: (d, k, f) => f, panel: el, headline: () => { w.headlines += 1; return el(); }, say() {}, statGrid: el, meter: el, footnote: el, rowList: el, row: el, rowLimit: () => 3, daysSince: () => 0, bytes: String, openConfigTab() {}, appendOverflowRow() {}, asOf: () => null };
        });
        await script(page, 'dashboard/dashboard-widget-backups.js');
        const shown = await page.evaluate(async (min) => {
            const w = /** @type {any} */ (window);
            const dash = {};
            const seen = [];
            const draw = async () => { w.headlines = 0; await w.DashboardWidgets.backups(document.getElementById('host'), {}, dash); seen.push(w.headlines > 0); };
            await draw();
            const now = Date.now;
            w.down = true;
            Date.now = () => now() + 6 * min;
            await draw(); // the read fails
            await draw(); // inside the back-off
            Date.now = now;
            return seen;
        }, MIN);
        expect(shown).toEqual([true, true, true]);
    });

    test('charts: a gap is a gap, more than one core fits, the focus stays', async ({ page }) => {
        await script(page, 'dashboard/dashboard-glances-chart.js');
        const out = await page.evaluate((min) => {
            const Chart = window.DashboardGlancesChart;
            const at = [0, 1, 2, 3, 4, 60, 61, 62, 63, 64];
            const layer = (v) => ({ name: String(v), points: at.map((m) => [m * min, v]) });
            const stacked = Chart.draw({ series: [layer(40), layer(30)], max: 100, stacked: true });
            const host = document.getElementById('host');
            const kept = ['data-glances-range-select', 'data-glances-compare', 'data-glances-snapshot'].map((attr) => {
                const draw = () => { host.innerHTML = `<button ${attr}="cpu">x</button>`; };
                draw();
                host.querySelector('button').focus();
                Chart.keepFocus(host, draw);
                return document.activeElement === host.querySelector('button');
            });
            return { polygons: stacked.svg.querySelectorAll('polygon').length, kept };
        }, MIN);
        expect(out).toEqual({ polygons: 4, kept: [true, true, true] });
    });

    test('a container above one core is drawn as what it is', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.views = [];
            w.DashboardGlancesDrawer = class {};
            w.DashboardGlancesChart = { sinceFor: () => 1, keepFocus: (h, f) => f(), panel: (s, view) => { w.views.push(view); return document.createElement('p'); } };
        });
        await script(page, 'dashboard/dashboard-glances-detail.js');
        const out = await page.evaluate(async () => {
            const w = /** @type {any} */ (window);
            const host = document.getElementById('host');
            host.innerHTML = '<div data-glances-drawer-body="history"></div>';
            const run = async (kind, key) => {
                w.views = [];
                const self = Object.create(w.DashboardGlancesDetail.prototype);
                Object.assign(self, { item: { kind, name: 'plex' }, _seq: 0, base: { panel: host }, t: (k, f) => f, _trackedState: async () => ({ list: [], denied: false }),
                    _trackPrompt: () => document.createElement('p'),
                    view: { seriesNames: [`${key}:plex:cpu`], fetchPath: async () => ({ kind: 'ok', body: { series: {} } }) } });
                await self._loadHistory();
                return w.views.slice(0, 2).map((v) => [Boolean(v.percent), v.unit || '']);
            };
            return [await run('container', 'ct'), await run('process', 'proc')];
        });
        expect(out[0][0]).toEqual([false, '%']);
        expect(out[1]).toEqual([[false, '%'], [true, '']]);
    });

    test('the side panel follows the container it shows', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.DashboardGlances = { num: (v) => (Number.isFinite(v) ? v : null), formatBytes: (v) => `${v} B` };
            w.DashboardGlancesDrawer = class {};
            w.DashboardGlancesSpecs = {};
            w.DashboardGlancesTip = { fill() {}, rows: () => [] };
        });
        await script(page, 'shared/side-panel-layout.js');
        await script(page, 'dashboard/dashboard-glances-detail.js');
        const out = await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            const host = document.getElementById('host');
            host.innerHTML = '<span class="slp-badge" data-tone="good">running</span><div data-glances-drawer-chips>CPU 1.0%</div>';
            const self = Object.create(w.DashboardGlancesDetail.prototype);
            const row = { name: 'plex', status: 'exited', cpu_percent: 42, memory_usage: 5 };
            Object.assign(self, { item: { kind: 'container', name: 'plex', row: { name: 'plex' } }, base: { panel: host }, t: (k, f) => f,
                view: { dash: { escapeHtml: String } } });
            self.update('container', [row]);
            return [host.querySelector('.slp-badge').textContent, host.querySelector('.slp-badge').dataset.tone, host.textContent.includes('42.0%')];
        });
        expect(out).toEqual(['exited', 'bad', true]);
    });

    test('feed news: a read that did not stick comes back, a failed list is not empty', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.rows = [];
            w.DashboardWidgetUtils = { bindRowAction: (r, d, o) => { if (o.href) w.rows.push(o); } };
            w.openUrl = () => {};
        });
        await script(page, 'dashboard/dashboard-widget-feed-news.js');
        const out = await page.evaluate(async () => {
            const w = /** @type {any} */ (window);
            const wait = () => new Promise((r) => setTimeout(r, 10));
            const url = 'https://a.b/';
            const item = { id: '1', bookmarkKey: url, bookmarkUrl: url, feedUrl: 'f', title: 'T', link: 'https://a.b/1', foundAt: 1, unread: true };
            const entry = (n) => ({ newCount: n, newAt: n, feeds: [{}], newest: { title: 'T' } });
            const make = (ok, saved) => ({ item, byKey: new Map(ok ? [[url, entry(1)]] : []), key: (u) => u, load: async () => ok,
                async news() { return { items: [{ ...this.item }] }; }, unreadTotal() { return 1; }, markItems: async () => saved });
            const widget = { config: { layout: 'headlines' } };
            const body = document.getElementById('host');
            const draw = async (dash) => { for (let i = 0; i < 4; i += 1) { w.rows = []; w.DashboardWidgets['feed-news'](body, widget, dash); await wait(); } return body.querySelectorAll('[data-feed-news-item]').length; };

            const refused = { feedWatch: make(true, false) };
            const seen = [await draw(refused)];
            w.rows[0].run();
            await wait();
            seen.push(await draw(refused)); // not saved: still there

            const kept = { feedWatch: make(true, true) };
            await draw(kept);
            w.rows[0].run();
            await wait();
            seen.push(await draw(kept)); // read
            kept.feedWatch.item = { ...item, unread: false };
            kept.feedWatch.byKey.set(url, entry(2));
            await draw(kept);
            kept.feedWatch.item = item;
            kept.feedWatch.byKey.set(url, entry(3));
            seen.push(await draw(kept)); // unread again elsewhere

            await draw({ feedWatch: make(false) });
            return { seen, waiting: Boolean(body.querySelector('.dashboard-widget-waiting')), empty: Boolean(body.querySelector('.dashboard-widget-empty')) };
        });
        expect(out).toEqual({ seen: [1, 1, 0, 1], waiting: true, empty: false });
    });

    test('Enter in an input method is not an answer', async ({ page }) => {
        await script(page, 'shared/inline-create-row.js');
        const out = await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            const names = [];
            const make = (tag) => document.body.appendChild(document.createElement(tag));
            const ui = { input: /** @type {HTMLInputElement} */ (make('input')), okBtn: make('button'), cancelBtn: make('button'), error: make('p') };
            ui.input.value = 'にほ';
            w.InlineCreateRow.wire(ui, { submit: async (n) => { names.push(n); } });
            ui.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
            const during = names.length;
            ui.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            return [during, names.length];
        });
        expect(out).toEqual([0, 1]);
    });

    test('a suggested place on another page has a name, or none', async ({ page }) => {
        await script(page, 'shared/destination-suggest.js');
        const out = await page.evaluate(() => {
            const all = [1, 2, 3].map((i) => ({ url: `https://a.example/${i}`, pageId: 2, category: 'category-2' }));
            const ask = (data) => window.DestinationSuggest.forBookmark({ allBookmarks: all, currentPageId: 1, categories: [], pages: [{ id: 2, name: 'Work' }], data }, { url: 'https://a.example/x' });
            const cached = ask({ getCachedPageData: () => ({ categories: [{ id: 'category-2', name: 'Docs' }] }) });
            const cold = ask({ getCachedPageData: () => null });
            return [cached.categoryLabel, cached.category, cold.categoryLabel, cold.category];
        });
        expect(out).toEqual(['Docs', 'category-2', '', 'category-2']);
    });

    test('a site nobody answered for is looked up again', async ({ page }) => {
        await page.route('https://site.test/', (route) => route.fulfill({ contentType: 'text/html', body: '<p>x</p>' }));
        await page.goto('https://site.test/');
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.lookups = [];
            w.answer = null;
            w.fetch = async (u, o) => {
                if (!u.includes('lookup')) return new Response(JSON.stringify(o?.method ? { tags: [], unknown: JSON.parse(o.body).hosts } : { tags: [] }));
                w.lookups.push(JSON.parse(o.body).hosts.join());
                return w.answer ? new Response(JSON.stringify(w.answer)) : new Response('', { status: 500 });
            };
        });
        await script(page, 'shared/tag-catalogue.js');
        const lookups = await page.evaluate(async () => {
            const w = /** @type {any} */ (window);
            const ask = () => w.TagCatalogue.ensureHosts(['https://new.example/']);
            await ask();
            w.answer = { enabled: true, results: {}, pending: true };
            await ask();
            w.answer = { enabled: true, results: {} };
            await ask();
            await ask(); // answered: not asked again
            return w.lookups.length;
        });
        expect(lookups).toBe(3);
    });

    test('99.98% up is not 100.0%', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-widget-uptime.js'), 'utf8');
        expect(source).not.toMatch(/\* 100\)\.toFixed\(1\)\}%/);
        const code = source.match(/function uptimeText\([\s\S]*?\n {4}\}/)?.[0] || 'const uptimeText = () => ""';
        expect(await page.evaluate((c) => [0.9998, 1, 0.5].map(new Function(`${c}; return uptimeText;`)()), code)).toEqual(['99.9%', '100.0%', '50.0%']);
    });
});
