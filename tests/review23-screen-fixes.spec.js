// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the twenty-third code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const script = (page, file) => page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'js', file) });
const MIN = 60000;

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

    test('a tab that closes during a save does not have its last drag refused', async ({ page }) => {
        const sent = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            const rev = window.nextDashPageRevs;
            const real = window.fetch;
            const seen = [];
            let answer = () => {};
            window.fetch = (url, o = {}) => {
                if (!String(url).includes('/api/bookmarks?page=1') || !o.method) return real(url, o);
                seen.push(Boolean(new Headers(o.headers).get(rev.header)));
                return o.keepalive ? Promise.resolve(new Response('{}')) : new Promise((done) => { answer = () => done(new Response('{}')); });
            };
            rev.set(1, 'r1');
            const leave = () => { d.pendingReorderSnapshot = d.bookmarks.slice(); d.persistence.flushPendingDashboardSavesOnExit(); return seen.pop(); };
            const idle = leave();
            const save = window.nextDashFetch('/api/bookmarks?page=1', { method: 'POST', body: '[]', pageRev: true });
            await new Promise((r) => setTimeout(r, 20));
            const during = leave();
            answer();
            await save;
            return { idle, during };
        });
        expect(sent).toEqual({ idle: true, during: false });
    });

    test('opting in to analytics loads the page again', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.sameDocument = true;
            w.dashboardInstance.settings.analyticsOptIn = false;
            w.DashboardAnalyticsNotice.openDetails();
        });
        await page.locator('.analytics-notice-modal').getByRole('button', { name: 'Turn on', exact: true }).click();
        await page.waitForFunction(() => !(/** @type {any} */ (window)).sameDocument && window.dashboardInstance?._bookmarksReady === true, null, { timeout: 15_000 });
        expect(page.url()).toContain('#config/behavior/privacy');
    });

    test('a refresh that failed after an add is tried again', async ({ page }) => {
        const loads = await page.evaluate(async () => {
            const w = /** @type {any} */ (window);
            const d = w.dashboardInstance;
            const real = w.fetch;
            const adds = { recentAdds: [{ name: 'Plex', key: 'k1', category: 'Apps' }] };
            w.nextDashFetchShared = (u, o) => (String(u).startsWith('/api/discovery') ? Promise.resolve(new Response(JSON.stringify(adds))) : real(u, o));
            const seen = [];
            let ok = false;
            d.data.loadAllBookmarks = async () => {};
            d.loadPageBookmarks = async (_id, o) => { seen.push(Boolean(o.quiet)); return ok; };
            await w.NotificationBell.refreshAll();
            ok = true;
            await w.NotificationBell.refreshAll();
            await w.NotificationBell.refreshAll();
            return seen;
        });
        expect(loads).toEqual([true, true]);
    });

    test('a check that could not be switched gets its box back', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-config-net-tools.js'), 'utf8');
        const code = source.match(/host\.querySelectorAll\('\[data-net-ov-enabled\]'\)\.forEach\(\(box\) => \{[\s\S]*?\n {12}\}\);/)?.[0];
        const box = await page.evaluate(async (c) => {
            const host = document.body.appendChild(document.createElement('div'));
            host.innerHTML = '<input type="checkbox" data-net-ov-enabled="c1">';
            const ov = { items: [{ checkId: 'c1', enabled: false }] };
            const run = new Function('host', 'ov', 'container', c);
            run.call({ setNetChecksEnabled: async () => {} }, host, ov, null);
            host.querySelector('input').click();
            await new Promise((r) => setTimeout(r, 10));
            const el = host.querySelector('input');
            return [el.disabled, el.checked];
        }, code);
        expect(box).toEqual([false, false]);
    });
});

test.describe('on its own', () => {
    test.beforeEach(async ({ page }) => { await page.setContent('<div id="host"></div>'); });

    test('feed news: one timer, however many tiles wait', async ({ page }) => {
        const timers = await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.timers = 0;
            const real = w.setTimeout.bind(w);
            w.setTimeout = (f, ms) => { if (ms === 15000) { w.timers += 1; return 0; } return real(f, ms); };
            w.DashboardWidgetUtils = {};
        }).then(() => script(page, 'dashboard/dashboard-widget-feed-news.js')).then(() => page.evaluate(async () => {
            const w = /** @type {any} */ (window);
            const dash = { feedWatch: { byKey: new Map(), load: async () => false } };
            for (let i = 0; i < 3; i += 1) w.DashboardWidgets['feed-news'](document.createElement('div'), { config: {} }, dash);
            await new Promise((r) => setTimeout(r, 20));
            return w.timers;
        }));
        expect(timers).toBe(1);
    });

    test('tags: a view that only asked the catalogue does not stop the lookup', async ({ page }) => {
        await page.route('https://site.test/', (route) => route.fulfill({ contentType: 'text/html', body: '<p>x</p>' }));
        await page.goto('https://site.test/');
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.lookups = 0;
            w.fetch = async (u, o) => {
                if (u.includes('lookup')) { w.lookups += 1; return new Response(JSON.stringify({ enabled: true, results: {} })); }
                return new Response(JSON.stringify(o?.method ? { tags: [], unknown: JSON.parse(o.body).hosts } : { tags: [] }));
            };
        });
        await script(page, 'shared/tag-catalogue.js');
        const seen = await page.evaluate(async () => {
            const w = /** @type {any} */ (window);
            const ask = async (o) => { await w.TagCatalogue.ensureHosts(['https://new.example/'], o); return w.lookups; };
            return [await ask({ lookup: false }), await ask(), await ask()];
        });
        expect(seen).toEqual([0, 1, 1]);
    });

    test('a container that hardly works still has numbers on its axis', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-glances-chart.js'), 'utf8');
        const line = source.split('\n').find((l) => l.includes('if (def.unit) return'));
        expect(await page.evaluate((l) => [0.3, 4, 42.6].map((v) => new Function('value', 'def', l)(v, { unit: '%' })), line)).toEqual(['0.3%', '4%', '43%']);
    });

    test('a day between two gaps is drawn', async ({ page }) => {
        const read = (f) => require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', f), 'utf8');
        const widget = read('dashboard-widget-trend.js').match(/function sparkline\([\s\S]*?\n {4}\}/)?.[0];
        await page.addScriptTag({ content: 'window.DashboardHealthModules = {};' });
        await script(page, 'dashboard/dashboard-health.js');
        const out = await page.evaluate((code) => {
            const SVG = 'http://www.w3.org/2000/svg';
            const svg = new Function('SVG', `${code}; return sparkline([90, 91, null, 40, null, 92, 93], '');`)(SVG);
            const n = (count) => (count ? { n: 10, h: count } : { n: 0, h: 0 });
            const points = [9, 9, 0, 4, 0, 9, 9].map(n);
            const self = { trendPoints: () => points, report: { trend: points }, t: (k, f) => f, escape: String };
            Object.setPrototypeOf(self, window.DashboardHealth.prototype);
            const host = document.getElementById('host');
            host.innerHTML = window.DashboardHealth.prototype.renderTrendSparkline.call(self);
            return [svg.querySelectorAll('circle').length, host.querySelectorAll('circle').length];
        }, widget);
        expect(out).toEqual([2, 2]); // that day, and today
    });

    test('one failed check in a month is not 100.00%', async ({ page }) => {
        const source = require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-preview.js'), 'utf8');
        const code = source.match(/value: (`\$\{.*uptime30d.*toFixed\(2\)\}%`)/)?.[1];
        expect(await page.evaluate((c) => [0.99997, 1, 0.5].map((v) => new Function('health', `return ${c};`)({ uptime30d: v })), code)).toEqual(['99.99%', '100.00%', '50.00%']);
    });

    test('a snapshot keeps the numbers it rounded itself', async ({ page }) => {
        await page.evaluate((src) => {
            const w = /** @type {any} */ (window);
            w.sent = [];
            const tag = document.createElement('script');
            Object.entries({ 'data-nextdash-analytics': 'on', 'data-website-id': 'x', 'data-analytics-src': 'data:text/javascript,1' }).forEach(([k, v]) => tag.setAttribute(k, v));
            tag.textContent = src;
            w.umami = { track: (...a) => w.sent.push(a) };
            document.head.appendChild(tag);
        }, require('fs').readFileSync(path.join(__dirname, '..', 'static', 'js', 'umami-analytics.js'), 'utf8')
            .replace('let umamiReady = false', 'let umamiReady = true'));
        const total = await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.nextdashTrack('content-snapshot', { total: 100 });
            const all = JSON.stringify(w.sent);
            return all.match(/"total":("?[^,"}]+"?)/)?.[1];
        });
        expect(total).toBe('100');
    });

    test('containers in search: a failed read keeps them, an old answer does not come back', async ({ page }) => {
        await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            w.names = ['web'];
            w.gate = null;
            w.fetch = async (u) => {
                const names = w.names;
                if (u.endsWith('/status')) return names ? new Response(JSON.stringify({ socket: true })) : new Response('', { status: 502 });
                if (w.gate) await w.gate;
                return names ? new Response(JSON.stringify({ containers: names.map((name) => ({ name, state: 'running' })) })) : new Response('', { status: 502 });
            };
        });
        await script(page, 'dashboard/docker-search-index.js');
        const out = await page.evaluate(async (min) => {
            const w = /** @type {any} */ (window);
            const index = w.DockerSearchIndex;
            const names = async () => (await index.refresh()).map((c) => c.name).join();
            const seen = [await names()];
            const now = Date.now;
            Date.now = () => now() + min;
            w.names = null;
            seen.push(await names()); // both reads fail
            w.names = ['old'];
            index.invalidate();
            let open = () => {};
            w.gate = new Promise((r) => { open = () => r(undefined); });
            const slow = names();
            await new Promise((r) => setTimeout(r, 10));
            w.names = ['new'];
            index.invalidate();
            open();
            w.gate = null;
            await slow;
            seen.push(await names());
            return seen;
        }, MIN);
        expect(out).toEqual(['web', 'web', 'new']);
    });

    test('the bubble goes with the row it explains', async ({ page }) => {
        await script(page, 'dashboard/dashboard-smart-why-popover.js');
        const shown = await page.evaluate(() => {
            const w = /** @type {any} */ (window);
            const host = document.getElementById('host');
            const seen = [];
            const open = () => {
                host.innerHTML = '<button>x</button>';
                const btn = host.querySelector('button');
                w.DashboardSmartWhyPopover.attach(btn, 'why');
                btn.dispatchEvent(new MouseEvent('mouseenter'));
                btn.dispatchEvent(new FocusEvent('focus'));
            };
            const visible = () => [...document.body.children].some((n) => n !== host && n.textContent === 'why' && !n.hidden && getComputedStyle(n).display !== 'none');
            open();
            seen.push(visible());
            host.replaceChildren();
            w.dispatchEvent(new Event('resize'));
            seen.push(visible());
            open();
            w.DashboardSmartWhyPopover.hideIn?.(document.createElement('p')); // another tile
            seen.push(visible());
            w.DashboardSmartWhyPopover.hideIn?.(host);
            seen.push(visible());
            return seen;
        });
        expect(shown).toEqual([true, false, true, false]);
    });
});
