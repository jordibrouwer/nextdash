// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the twentieth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, url, category = 'a') => ({ name, url, category });
const script = (page, file) => page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'js', file) });
const ready = async (page) => {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
};

test.describe('in the app', () => {
    test.beforeEach(async ({ page, request }) => {
        const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
        await post('/api/reset', { confirm: true });
        await post('/api/pages', [{ id: 1, name: 'main' }, { id: 2, name: 'work' }]);
        await post('/api/settings', { globalShortcuts: false, columnsPerRow: 3,
            quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' },
            dockerBookmarkLinks: { sonarr: '1::https://one.example/' } });
        await post('/api/categories?page=1', [{ id: 'a', name: 'Alpha' }]);
        await post('/api/bookmarks?page=1', [link('One', 'https://one.example/'), link('Other', 'https://other.example/')]);
        await post('/api/bookmarks?page=2', [link('Work', 'https://work.example/')]);
        await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    });

    test('a moved bookmark takes its container link along, in this tab too', async ({ page, request }) => {
        await ready(page);
        const held = () => page.evaluate(() => window.dashboardInstance.settings.dockerBookmarkLinks?.sonarr);
        expect(await held()).toBe('1::https://one.example/');
        await page.evaluate(() => window.nextDashFetch('/api/bookmarks/move', { method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ toPage: 2, items: [{ pageId: 1, url: 'https://one.example/' }] }) }));
        await expect.poll(held).toBe('2::https://one.example/');
        await page.evaluate(() => window.dashboardInstance.saveSettings());
        const stored = await (await request.get('/api/settings', { headers })).json();
        expect(stored.dockerBookmarkLinks.sonarr).toBe('2::https://one.example/');
    });

    test('the last language asked for wins, and the page says so', async ({ page }) => {
        await ready(page);
        const out = await page.evaluate(async () => {
            const language = window.dashboardInstance.language;
            const real = window.fetch;
            window.fetch = async (url, init) => {
                if (String(url).includes('/locales/de.json')) await new Promise((r) => { setTimeout(r, 400); });
                return real(url, init);
            };
            await Promise.all([language.loadTranslations('de'), language.loadTranslations('nl')]);
            window.fetch = real;
            return [language.currentLanguage, document.documentElement.lang, document.documentElement.getAttribute('data-lang')];
        });
        expect(out).toEqual(['nl', 'nl', 'nl']);
    });

    test('a tile that was loading leaves the tab and the focus chosen meanwhile', async ({ page }) => {
        await ready(page);
        const out = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            const block = document.createElement('div');
            block.className = 'dashboard-widget';
            block.dataset.widgetId = 'w_r20';
            block.innerHTML = '<div class="dashboard-widget-body"></div>';
            document.getElementById('dashboard-layout').appendChild(block);
            const field = document.createElement('input');
            document.body.appendChild(field);
            const body = block.firstElementChild;
            const widget = { id: 'w_r20', type: 'jellyfin', config: { layout: 'strip' } };
            const library = (id) => ({ id, name: `Library ${id}` });
            const answer = { items: ['1', '2'].map((id) => ({ id: `i${id}`, title: `Item ${id}`, library: id, libraryId: id })), libraries: [library('1'), library('2')] };
            const real = { fetch: window.fetch, next: window.nextDashFetch };
            let gate = Promise.resolve();
            window.fetch = async (url, ...rest) => {
                if (!String(url).includes('/api/widgets/jellyfin')) return real.fetch(url, ...rest);
                await gate;
                return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
            };
            window.nextDashFetch = window.fetch;
            const draw = () => { delete d._widgetMedia; return window.DashboardWidgets.jellyfin(body, widget, d); };
            const tabs = () => [...body.querySelectorAll('[data-media-tab]')];
            await draw();
            const count = tabs().length;
            tabs()[0]?.focus();
            let open;
            gate = new Promise((r) => { open = r; });
            const drawing = draw();
            tabs()[1]?.click();
            field.focus();
            open();
            await drawing;
            const chosen = tabs().map((tab) => tab.getAttribute('aria-selected'));
            d.keyboardNavigation?.restoreWidgetCursor({ widgetId: 'w_r20', at: 0, focused: true });
            const stays = document.activeElement === field;
            field.blur();
            const moved = d.keyboardNavigation?.restoreWidgetCursor({ widgetId: 'w_r20', at: 0, focused: true });
            Object.assign(window, { fetch: real.fetch, nextDashFetch: real.next });
            return { count, chosen, stays, moved };
        });
        expect(out.count).toBeGreaterThan(1);
        expect(out.chosen[1]).toBe('true');
        expect(out).toMatchObject({ stays: true, moved: true });
    });
});

test.describe('on its own', () => {
    test.beforeEach(async ({ page }) => { await page.setContent('<div id="host"></div><input id="search">'); });

    test('an opened drive stays open over the next reading', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text) n.textContent = text; return n; };
            w.DashboardGlancesDom = { el };
            w.DashboardGlances = { DASH: '-', usable: (v) => v, num: (v) => v, realFilesystems: () => [] };
            w.DashboardGlancesSections = { register: (d) => { w.Section = d.Section; } };
        });
        await script(page, 'dashboard/dashboard-glances-disks.js');
        const out = await page.evaluate(() => {
            const section = new window.Section({ t: (k, f) => f });
            const host = document.getElementById('host');
            const drive = (name) => ({ DeviceName: name, 5: { name: 'Reallocated', raw: '0' } });
            const data = { fs: [], diskio: [], smart: [drive('/dev/sda'), drive('/dev/sdb')] };
            section.render(host, data);
            const second = host.querySelectorAll('details')[1];
            second.open = true;
            second.querySelector('summary').focus();
            section.render(host, data);
            const now = [...host.querySelectorAll('details')];
            return [now.map((d) => d.open), now[1].contains(document.activeElement)];
        });
        expect(out).toEqual([[false, true], true]);
    });

    test('containers sort by how long they run', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.DashboardGlancesDom = { el() {} };
            w.DashboardGlancesSections = { register: (d) => { w.Section = d.Section; } };
        });
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-glances-containers.js'), 'utf8');
        await page.addScriptTag({ content: source.replace('class GlancesContainers {', 'window.COLUMNS = COLUMNS; class GlancesContainers {') });
        const order = await page.evaluate(() => {
            const column = window.COLUMNS.find((c) => c.key === 'uptime');
            const key = (uptime) => column.sort({ uptime });
            const words = ['10 days', '2 days', '3 weeks', 'About an hour', '6 mins', '5 minutes', 'yesterday', 'Less than a second'];
            return { none: key(''), order: words.filter((w) => key(w) !== null).sort((a, b) => (key(a) < key(b) ? -1 : 1)) };
        });
        expect(order).toEqual({ none: null, order: ['Less than a second', '5 minutes', '6 mins', 'About an hour', 'yesterday', '2 days', '10 days', '3 weeks'] });
    });

    test('a refused read of a container is not "never recorded"', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.DashboardGlancesDom = { el: (tag, cls, text) => { const n = document.createElement(tag); n.className = cls || ''; if (text) n.textContent = text; return n; } };
            w.DashboardGlances = function DashboardGlances() {};
            w.DashboardGlancesHost = { url: (u) => u };
            w.DashboardGlancesChart = { sinceFor: () => 1, keepFocus: (b, f) => f(), panel: (s, v, a, o) => { w.pick = o.onRange; const p = document.createElement('p'); p.className = 'chart'; return p; } };
            w.LazyScript = { loadScriptOnce: async () => {} };
            w.mode = 'good';
            w.reads = 0;
            w.fetch = async (url) => {
                if (String(url).includes('docker-link')) return new Response(JSON.stringify({ same: true, matches: [{ docker: 'x', glances: 'x' }] }));
                w.reads += 1;
                await new Promise((r) => { setTimeout(r, 30); });
                if (w.mode === 'bad') return new Response('', { status: 429 });
                return new Response(JSON.stringify({ series: { 'ct:x:cpu': [] } }));
            };
        });
        await script(page, 'dashboard/dashboard-glances-embed.js');
        const out = await page.evaluate(async () => {
            const host = document.getElementById('host');
            const shown = () => [host.querySelectorAll('.chart').length, host.querySelectorAll('[data-glances-embed-empty]').length];
            await window.DashboardGlancesEmbed.mount(host, { dash: { glancesStatus: { configured: true } }, t: (k, f) => f, dockerName: 'x' });
            const wait = () => new Promise((r) => { setTimeout(r, 200); });
            window.mode = 'bad';
            window.pick();
            await wait();
            const refused = shown();
            window.mode = 'good';
            const before = window.reads;
            window.pick();
            window.pick();
            await wait();
            return { refused, reads: window.reads - before };
        });
        expect(out).toEqual({ refused: [3, 0], reads: 6 });
    });

    test('a calendar says how long, and until which day', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-widget-calendar.js'), 'utf8');
        await page.addScriptTag({ content: source.replace('    function dateRange', '    window.dateRange = dateRange;\n    function dateRange') });
        const out = await page.evaluate(() => {
            const at = Date.UTC(2026, 11, 24, 9);
            const long = (minutes) => window.dateRange({}, { start: at, end: at + minutes * 60_000 });
            const day = 86_400_000;
            const whole = (days) => window.dateRange({}, { allDay: true, start: Date.UTC(2026, 11, 24), end: Date.UTC(2026, 11, 24) + days * day });
            return [long(45), long(90), long(120), whole(1), whole(7)];
        });
        expect(out[0]).toContain('45m');
        expect(out[1]).toContain('1h 30m');
        expect(out[2]).toMatch(/2h(?! \d)/);
        expect(out[3]).not.toContain('–');
        expect(out[4]).toMatch(/24.*–.*30/);
    });

    test('a failed read keeps the events and the news that were there', async ({ page }) => {
        await script(page, 'dashboard/dashboard-widget-calendar.js');
        await script(page, 'dashboard/dashboard-widget-rss.js');
        const out = await page.evaluate(async () => {
            window.fetch = async () => { throw new Error('offline'); };
            const texts = [];
            const result = { events: [{ title: 'Dentist', start: Date.now() + 3_600_000, end: Date.now() + 7_200_000 }], items: [{ title: 'Dentist', link: 'https://e.example/' }] };
            for (const name of ['calendar', 'rss']) {
                const held = { '1:w': { until: Date.now() - 1, result } };
                const body = document.createElement('div');
                await window.DashboardWidgets[name](body, { id: 'w', config: {} }, { currentPageId: 1, settings: {}, _widgetCalendar: held, _widgetRss: held });
                texts.push(body.textContent.includes('Dentist'));
            }
            return texts;
        });
        expect(out).toEqual([true, true]);
    });

    test('a tab that is away for a while keeps its place', async ({ page }) => {
        await script(page, 'dashboard/dashboard-widget-stack.js');
        const out = await page.evaluate(() => {
            const store = {};
            Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } });
            let on = true;
            window.DashboardBlockVisibility = { drawn: (_dash, id) => id !== 'c' };
            const dash = { widgets: ['a', 'b', 'c'].map((id) => ({ id, type: 'rss', config: {} })), renderCore: { widgetIsScheduledNow: (x) => x.id !== 'b' || on, stopWidgetTimer() {}, widgetTypeLabel: (t) => t } };
            const body = document.getElementById('host');
            const draw = () => window.DashboardWidgets.stack(body, { id: 's', config: { members: ['a', 'b', 'c'] } }, dash);
            const picked = () => [...body.querySelectorAll('.dashboard-stack-tab')].map((t) => t.getAttribute('aria-selected'));
            draw();
            body.querySelectorAll('button')[1].click();
            on = false;
            draw();
            const without = picked();
            on = true;
            draw();
            return [without, picked()];
        });
        expect(out).toEqual([['true'], ['false', 'true']]);
    });

    test('a failed icon refresh says so', async ({ page }) => {
        await script(page, 'shared/config-favicon-prefetch.js');
        const out = await page.evaluate(async () => {
            window.nextDashErrorText = async () => 'unauthorized';
            const run = async (pages, status) => {
                window.fetch = async (url) => (url === '/api/pages' ? new Response(JSON.stringify(pages)) : new Response('{}', { status }));
                return new window.ConfigFaviconPrefetch((k) => k).run(null, { refreshAll: true });
            };
            return [await run([{ id: 1 }], 401), await run([], 200)];
        });
        expect(out).toEqual([false, true]);
    });

    test('a settings answer from before a change does not undo it', async ({ page }) => {
        await page.evaluate(() => {
            const store = {};
            Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } } });
        });
        await script(page, 'discoverability-state.js');
        const out = await page.evaluate(() => {
            const D = window.DiscoverabilityState;
            const server = { lastWhatsNewRelease: 'v1.0.0', seenTips: [], seenSettingPromos: ['old'] };
            D.init(server);
            D.markSettingPromoSeen('promo');
            D.setLastWhatsNewRelease('v1.1.0');
            D.noteTipCardShown(5);
            D.init(server);
            const kept = [D.hasSeenSettingPromo('promo'), D.hasSeenSettingPromo('old'), D.getLastWhatsNewRelease(), D.getTipCardShownAt()];
            D.resetSettingPromoSeen('promo');
            D.init(server);
            return { kept, reset: D.hasSeenSettingPromo('promo') };
        });
        expect(out).toEqual({ kept: [true, true, 'v1.1.0', 5], reset: false });
    });

    test('a site DNS did not answer for is looked up again', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'shared', 'tag-catalogue.js'), 'utf8');
        await page.evaluate(() => {
            const store = {};
            Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } });
            window.lookups = [];
            window.fetch = async (url, init) => {
                const hosts = init?.body ? JSON.parse(String(init.body)).hosts : [];
                if (!String(url).includes('lookup')) return new Response(JSON.stringify({ tags: [], unknown: hosts }));
                window.lookups.push(hosts);
                return new Response(JSON.stringify({ enabled: true, results: {}, pending: 0, unresolved: hosts.filter((h) => h.startsWith('dns')) }));
            };
        });
        await page.addScriptTag({ content: source.replace('AUTO_DEBOUNCE_MS = 5000', 'AUTO_DEBOUNCE_MS = 5') });
        const out = await page.evaluate(async () => {
            for (let i = 0; i < 2; i += 1) {
                window.TagCatalogue.autoLookup(['https://dns.example.org/', 'https://nothing.example.org/']);
                await new Promise((r) => { setTimeout(r, 150); });
            }
            return window.lookups;
        });
        expect(out.map((hosts) => hosts.length)).toEqual([2, 1]);
        expect(out[1][0]).toContain('dns');
    });

    test('a typed port 80 is kept', async ({ page }) => {
        await script(page, 'first-start-templates.js');
        const out = await page.evaluate(() => ['nas:80', 'nas:8080', 'nas', '[::1]'].map((s) => window.FirstStartTemplates.expandDefault('http://{server}:8096', s)));
        expect(out).toEqual(['http://nas:80', 'http://nas:8080', 'http://nas:8096', 'http://[::1]:8096']);
    });

    test(':remove reads "#" as its own word and tells two of a name apart', async ({ page }) => {
        await script(page, 'search-commands/search-commands-remove.js');
        const out = await page.evaluate(() => {
            window.dashboardInstance = { pages: [{ id: 1, name: 'main' }, { id: 2, name: 'work' }] };
            const remove = new window.SearchCommandRemove(null, () => {});
            const all = [{ name: 'C# docs', pageId: 2, url: 'https://c.example/' }, { name: 'Router', pageId: 1, url: 'https://r1.example/' }, { name: 'Router', pageId: 2, url: 'https://r2.example/' }];
            remove.setBookmarks(all.filter((b) => b.pageId === 1), all);
            const ask = (words) => remove.handle(words.split(' '), `:remove ${words}`);
            return { sharp: ask('C# docs').map((m) => m.name), here: ask('# router').length, meta: ask('router').map((m) => m.meta) };
        });
        expect(out).toEqual({ sharp: ['C# docs'], here: 1, meta: ['main · r1.example', 'work · r2.example'] });
    });

    test('a pile that is gone takes the old "No" along', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.no = { count: 45, ids: [] };
            w.DiscoverabilityState = { hasSeenSettingPromo: () => false, getBellRecord: () => ({ no: w.no }), markBellNo: (id, mark) => { w.no = mark; } };
            w.NoticeCard = { define: () => ({ autoStart() {} }) };
        });
        await script(page, 'kept-pile-notice.js');
        const out = await page.evaluate(async () => {
            const pile = (n) => Array.from({ length: n }, () => ({ createdAt: 1 }));
            const after = async (loaded, n) => {
                window.dashboardInstance = { _unsortedLoaded: loaded, unsortedBookmarks: pile(n) };
                await window.DashboardKeptPileNotice.state();
                return window.no.count;
            };
            return [await after(false, 0), await after(true, 30), await after(true, 2)];
        });
        expect(out).toEqual([45, 45, 0]);
    });

    test('after December the holiday theme asks quietly', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.NoticeCard = { define: (spec) => { w.spec = spec; return { autoStart() {}, element: null }; } };
            w.dashboardInstance = { settings: { theme: 'holidays-snow-dark', holidayLook: { pending: true, from: 'x', previous: { theme: 'x' } } } };
        });
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'holiday-look-notice.js'), 'utf8');
        const prefix = /PREFIX = '([^']+)'/.exec(source)?.[1];
        const out = {};
        for (const [name, when] of /** @type {[string, string][]} */ ([['december', '2026-12-24T12:00:00'], ['january', '2027-01-09T12:00:00']])) {
            await page.clock.setFixedTime(new Date(when));
            await page.addScriptTag({ content: source });
            out[name] = await page.evaluate(async (start) => {
                window.dashboardInstance.settings.theme = `${start}snow-dark`;
                const row = await window.spec.bell.state();
                return [row?.kind || window.spec.bell.kind, /coming/.test(row?.text || ''), row?.text === window.spec.body()];
            }, prefix);
        }
        expect(out).toEqual({ december: ['urgent', true, true], january: ['quiet', false, true] });
    });
});
