// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the nineteenth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, url, category = 'a') => ({ name, url, category });
const script = (page, file) => page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'js', file) });
const ready = async (page) => {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
};
const config = (page, section) => page.evaluate((s) => window.dashboardInstance.config.openConfigView(s), section);

test.describe('in the app', () => {
    test.beforeEach(async ({ page, request }) => {
        const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
        await post('/api/reset', { confirm: true });
        await post('/api/pages', [{ id: 1, name: 'main' }]);
        await post('/api/settings', { globalShortcuts: false, showTagCloudButton: false, showTagCollections: false, columnsPerRow: 3,
            quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
        await post('/api/categories?page=1', [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]);
        await post('/api/bookmarks?page=1', [link('Météo', 'https://one.example/'), link('İzmir', 'https://two.example/'), link('Other', 'https://other.example/', 'b')]);
        await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
        await page.setViewportSize({ width: 1400, height: 900 });
    });

    test('the page filter and :find read past accents, and never throw', async ({ page }) => {
        await ready(page);
        const out = await page.evaluate(() => {
            const d = window.dashboardInstance;
            const filter = new window.DashboardGridFilter(d);
            // By name, once: a row can stand in a second block as well.
            const shown = (cls) => [...new Set([...document.querySelectorAll('#dashboard-layout .bookmark-link')]
                .filter((r) => !r.classList.contains(cls)).map((r) => r.querySelector('.bookmark-text')?.textContent.trim()))];
            const answers = {};
            for (const q of ['meteo', 'izmir']) {
                filter.query = q;
                filter.apply();
                answers[q] = shown('grid-filter-hidden');
            }
            filter.query = '';
            filter.apply();
            d.setup?.applyFindFilter ? d.setup.applyFindFilter('meteo') : d.applyFindFilter('meteo');
            answers.find = shown('find-hidden');
            return answers;
        });
        expect(out.meteo).toEqual([expect.stringContaining('Météo')]);
        expect(out.izmir).toEqual([expect.stringContaining('zmir')]);
        expect(out.find).toEqual([expect.stringContaining('Météo')]);
    });

    test('W while a block is held in place widens it', async ({ page }) => {
        await ready(page);
        await page.waitForFunction(() => !!window.DashboardBlockMover);
        const widths = () => page.evaluate(() => window.dashboardInstance.renderCore.blockWidth(
            document.querySelector('#dashboard-layout .category[data-category-id]').dataset.categoryId));
        expect(await widths()).toBe(1);
        const from = await page.locator('#dashboard-layout .category[data-category-id] .category-reorder-handle').first().boundingBox();
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        await page.mouse.move(from.x + 24, from.y + 14, { steps: 4 });
        await page.keyboard.press('w');
        await page.mouse.move(from.x + 5, from.y + 5, { steps: 2 });
        await page.mouse.up();
        await expect.poll(widths).toBe(2);
    });

    test('a link into Help ends the search standing there', async ({ page }) => {
        await ready(page);
        await config(page, 'help');
        await page.locator('#config-help-search').fill('certificate');
        await expect(page.locator('.config-help-result').first()).toBeAttached();
        const out = await page.evaluate(() => {
            const cfg = window.dashboardInstance.config.instance;
            const changed = cfg.applySubTabFromHash(`#config/help/${cfg.helpTab}`);
            return { changed, query: cfg.helpQuery, again: cfg.applySubTabFromHash(`#config/help/${cfg.helpTab}`) };
        });
        expect(out).toEqual({ changed: true, query: '', again: false });
    });

    test('a repaint of the news keeps the chip and lifts the intro', async ({ page }) => {
        await ready(page);
        await config(page, 'about');
        await page.evaluate(() => {
            const cfg = window.dashboardInstance.config.instance;
            cfg.aboutTab = 'news';
            cfg.render();
        });
        await expect(page.locator('[data-news-filter]').nth(1)).toBeAttached();
        const out = await page.evaluate(() => {
            const cfg = window.dashboardInstance.config.instance;
            const chip = document.querySelectorAll('[data-news-filter]')[1];
            const wanted = chip.getAttribute('data-news-filter');
            chip.focus();
            const text = () => document.getElementById('dashboard-layout').textContent.replace(/\s+/g, ' ');
            const before = text().length;
            cfg.repaintNews();
            return { same: document.activeElement?.getAttribute('data-news-filter') === wanted, grew: text().length - before };
        });
        expect(out).toEqual({ same: true, grew: 0 });
    });

    test('a chip in the Config bookmark menu is a key that works', async ({ page }) => {
        await ready(page);
        await page.evaluate(() => window.dashboardInstance.config.openLibraryView());
        await page.locator('#config-bm-list .config-bm-row .config-bm-title').first().click({ button: 'right' });
        const menu = page.locator('#config-bm-context-menu');
        await expect(menu).toBeVisible();
        await page.evaluate(() => {
            const cfg = window.dashboardInstance.config.instance;
            const own = Object.values(cfg).concat(Object.values(window.dashboardInstance.config)).find((v) => v instanceof window.DashboardConfigContextMenu);
            (own || window.DashboardConfigContextMenu.prototype).run = async (id) => { window.__ran = id; };
        });
        // No entry has this one: it stays in the menu.
        await page.keyboard.press('z');
        await expect(menu).toBeVisible();
        await page.keyboard.press('q');
        await expect(menu).toHaveCount(0);
        expect(await page.evaluate(() => window.__ran)).toBe('qr');
    });

    test('the bell keeps its place when it is drawn again', async ({ page }) => {
        await ready(page);
        await page.evaluate(async () => {
            const handles = [];
            window.__bell = handles;
            for (let i = 0; i < 12; i += 1) {
                const handle = window.NotificationBell.register({ id: `r19-${i}`, group: 'system', kind: 'quiet', icon: '•', no: 'state',
                    state: async () => ({ count: 1, ids: [`${i}`], text: `Row ${i}` }) });
                handles.push(handle);
                await handle.refresh();
            }
            window.NotificationBell.open();
        });
        const out = await page.evaluate(async () => {
            const button = document.querySelector('[data-bell-id="r19-10"] button');
            button.scrollIntoView({ block: 'center' });
            button.focus({ preventScroll: true });
            const top = () => document.querySelector('.notification-bell-body').scrollTop;
            const row = () => document.activeElement?.closest('[data-bell-id]')?.dataset.bellId;
            const before = top();
            await window.__bell[0].refresh();
            const kept = { scrolled: before > 0, same: top() === before, row: row() };
            window.__bell[10].unregister();
            return { ...kept, next: row() };
        });
        expect(out).toEqual({ scrolled: true, same: true, row: 'r19-10', next: expect.stringMatching(/^r19-/) });
    });

    test('a reminder that could not be cleared comes back in the bell', async ({ page }) => {
        await ready(page);
        const marks = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            const bookmark = { name: 'X', url: 'https://x.example/', remindAt: Date.now() - 1000, pageId: 1 };
            d.reminders.due = () => [bookmark];
            d.reminders.refreshDue = async () => [bookmark];
            d.reminders.set = async () => false;
            const seen = [];
            window.DiscoverabilityState.markBellNo = (id, mark) => { seen.push([id, mark.count]); };
            window.ReminderBellSource.refresh();
            window.NotificationBell.open();
            let row = null;
            for (let i = 0; i < 50 && !row; i += 1) {
                await new Promise((r) => { setTimeout(r, 100); });
                row = document.querySelector('[data-bell-id="reminders-due"]');
            }
            if (!row) return 'no row';
            row.querySelector('button').click();
            await new Promise((r) => { setTimeout(r, 1200); });
            return seen;
        });
        expect(marks).toContainEqual([expect.stringContaining('reminder'), 0]);
    });

    test('a held answer of a media tile keeps the age it had', async ({ page }) => {
        await ready(page);
        const text = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            const body = document.createElement('div');
            document.body.appendChild(body);
            const widget = { id: 'w_r19', type: 'jellystat', config: {} };
            const answer = { stale: true, error: 'unreachable', fetchedAt: Date.now() - 3 * 3600_000, items: [{ id: '1', title: 'x' }], libraries: [], stats: {
                days: 30, topics: ['users'], openUrl: 'http://js.example', users: [{ id: 'u1', name: 'jordi', plays: 12 }] } };
            const real = { fetch: window.fetch, next: window.nextDashFetch };
            let up = true;
            window.fetch = async (url, ...rest) => {
                if (!String(url).includes('/api/widgets/jellystat')) return real.fetch(url, ...rest);
                if (!up) throw new TypeError('offline');
                return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
            };
            window.nextDashFetch = window.fetch;
            for (const answers of [true, false]) {
                up = answers;
                delete d._widgetMedia;
                await window.DashboardWidgets.jellystat(body, widget, d);
            }
            window.fetch = real.fetch;
            window.nextDashFetch = real.next;
            return body.querySelector('.media-stale')?.textContent || 'no age';
        });
        expect(text).toMatch(/\b3\b|\b3h/);
    });
});

test('the trend chart breaks where nothing was measured', async ({ page }) => {
    await page.setContent('<div id="host" style="width:600px"></div>');
    await script(page, 'shared/net-trend.js');
    const out = await page.evaluate(() => {
        const w = 900_000;
        const points = [0, 1, 2, 3, 40, 41, 42].map((n) => ({ t: n * w, w, a: 12, x: 12, f: 0 }));
        const spec = window.NetTrend.chartSpec({ range: '24h', avg: 12, points }, (k, f) => f);
        const even = window.NetTrend.chartSpec({ range: '24h', avg: 12, points: points.slice(0, 4) }, (k, f) => f);
        return { values: spec.series[0].values, text: spec.text(4), rising: spec.x.every((x, i) => !i || x > spec.x[i - 1]), summary: spec.summary, even: even.x.length };
    });
    expect(out.values).toEqual([12, 12, 12, 12, null, 12, 12, 12]);
    expect(out).toMatchObject({ rising: true, even: 4 });
    expect(out.text).toContain('no data');
    expect(out.summary).toContain('7 points');
});

test('one measurement between two gaps is drawn', async ({ page }) => {
    await page.setContent('<div id="host" style="width:600px;--accent-primary:#ff0000"></div>');
    await page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'vendor', 'uplot', '1.6.32', 'uPlot.iife.min.js') });
    await script(page, 'shared/nd-chart.js');
    const red = await page.evaluate(async () => {
        const count = async (values) => {
            const host = document.getElementById('host');
            const chart = window.NdChart.chart(host, { x: values.map((_, i) => i * 3600), series: [{ label: 'a', values, color: '--accent-primary', fill: false }], format: { x: 'time' }, height: 190 });
            await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
            const canvas = host.querySelector('canvas');
            const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
            let n = 0;
            for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 3] > 200) n += 1;
            chart.destroy();
            return n;
        };
        return { alone: await count([null, 5, null, null]), none: await count([null, null, null, null]) };
    });
    expect(red.none).toBe(0);
    expect(red.alone).toBeGreaterThan(4);
});

test('"1d" keeps the time of day over a clock change', async ({ browser }) => {
    const context = await browser.newContext({ timezoneId: 'Europe/Amsterdam' });
    const page = await context.newPage();
    await page.setContent('<p>x</p>');
    await script(page, 'dashboard/dashboard-reminders.js');
    const hours = await page.evaluate(() => {
        const r = new window.DashboardReminders({});
        const at = (words, from) => new Date(r.parseWhen(words, from)).getHours();
        return [at('1d', new Date(2026, 9, 24, 9)), at('1w', new Date(2027, 2, 25, 9)), at('3h', new Date(2026, 5, 1, 9))];
    });
    expect(hours).toEqual([9, 9, 12]);
    await context.close();
});

test('a subscription for another server key does not count as on', async ({ page }) => {
    await page.setContent('<p>x</p>');
    const on = async (answer) => page.evaluate(async (reply) => {
        window.fetch = async () => {
            if (!reply) throw new TypeError('offline');
            return new Response(JSON.stringify({ enabled: true, publicKey: reply }));
        };
        return window.PushNotifications.isSubscribed();
    }, answer);
    await page.evaluate(() => {
        const key = new Uint8Array([1, 2, 3]).buffer;
        window.PushManager = window.PushManager || function PushManager() {};
        window.Notification = /** @type {any} */ ({ permission: 'granted' });
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
            getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ options: { applicationServerKey: key } }) } }) } });
    });
    await script(page, 'push-notifications.js');
    expect(await on('AQID')).toBe(true);
    expect(await on('BAUG')).toBe(false);
    expect(await on('')).toBe(true);
});

test('stored words that could not be read are asked for again', async ({ page }) => {
    await page.setContent('<p>x</p>');
    await page.evaluate(() => {
        let calls = 0;
        window.fetch = async () => {
            calls += 1;
            return calls === 1 ? new Response('', { status: 502 }) : new Response(JSON.stringify({ keywords: { 'http://a': ['x'] } }));
        };
    });
    await script(page, 'shared/tag-suggest-live.js');
    const out = await page.evaluate(async () => [await window.TagSuggestLive.storedKeywords(), await window.TagSuggestLive.storedKeywords()]);
    expect(out).toEqual([{}, { 'http://a': ['x'] }]);
});
