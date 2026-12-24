// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { mockDocker } = require('./helpers/docker-mock');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the seventeenth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, extra = {}) => ({ name, url: `https://${name.toLowerCase()}.example/`, category: 'media', ...extra });
const script = (page, file) => page.addScriptTag({ path: path.join(__dirname, '..', 'static', 'js', file) });
const ready = async (page, url = '/') => {
    await page.goto(url);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
};
const namesOn = async (request, id) => (await (await request.get(`/api/bookmarks?page=${id}`)).json()).map((b) => b.name).sort();

test.beforeEach(async ({ page, request }) => {
    const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
    await post('/api/reset', { confirm: true });
    await post('/api/pages', [{ id: 1, name: 'main' }, { id: 2, name: 'second' }]);
    await post('/api/settings', { inboxEnabled: true, globalShortcuts: false, showTagCloudButton: false, showTagCollections: false,
        quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
    for (const id of [1, 2]) await post(`/api/categories?page=${id}`, [{ id: 'media', name: 'Media' }]);
    await post('/api/bookmarks?page=1', [link('M1'), link('M2')]);
    await post('/api/bookmarks?page=2', [link('X1'), link('X2')]);
    await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    await page.setViewportSize({ width: 1400, height: 900 });
});

/** A preview save armed while the move is under way, as a hover does. */
const armPreviewSave = (page) => page.evaluate(() => {
    const d = window.dashboardInstance;
    const load = d.loadAllBookmarks.bind(d);
    d.loadAllBookmarks = (...args) => {
        d.pendingPreviewSave = setTimeout(() => {}, 1_000_000);
        return load(...args);
    };
});

test('a move onto the page on screen survives a save that was waiting', async ({ page, request }) => {
    await ready(page);
    await armPreviewSave(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const [bookmark] = await (await fetch('/api/bookmarks?page=2')).json();
        await d.tagFilter.bulkMoveTagFilterToPage(1, [{ scope: 'remote', pageId: 2, index: 0, bookmark }]);
    });
    expect([await namesOn(request, 1), await namesOn(request, 2)]).toEqual([['M1', 'M2', 'X1'], ['X2']]);

    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const [bookmark] = await (await fetch('/api/bookmarks?page=2')).json();
        await d._moveBookmarkToPage({ scope: 'remote', pageId: 2, index: 0, bookmark, original: { ...bookmark } }, { ...bookmark }, 1, null);
    });
    expect([await namesOn(request, 1), await namesOn(request, 2)]).toEqual([['M1', 'M2', 'X1', 'X2'], []]);
});

test('taking a move back onto the page on screen survives a save that was waiting', async ({ page, request }) => {
    await ready(page);
    await armPreviewSave(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const [bookmark] = await (await fetch('/api/bookmarks?page=2')).json();
        await d.tagFilter.undoBulkMoveToPage([{ scope: 'current', pageId: 1, index: 0, bookmark }], 1, 2);
    });
    expect([await namesOn(request, 1), await namesOn(request, 2)]).toEqual([['M1', 'M2', 'X1'], ['X2']]);
});

test('Containers stays on screen when a bookmark changes elsewhere', async ({ page, request }) => {
    await mockDocker(page);
    await ready(page, '/#docker');
    await expect(page.locator('[data-docker-group]')).toBeVisible();
    await page.evaluate(() => window.dashboardInstance.data.fetchAndStoreDataRevision());
    expect((await request.post('/api/bookmarks?page=1', { headers, data: [link('M1'), link('Fresh')] })).ok()).toBeTruthy();
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.data.refreshIfDataRevisionChanged();
        return { view: d.activeView, rows: d.bookmarks.map((b) => b.name) };
    });
    expect(out).toEqual({ view: 'docker', rows: ['M1', 'Fresh'] });
    await expect(page.locator('[data-docker-group]')).toBeVisible();
});

test('what changed elsewhere while the Inbox was open is there on the way back', async ({ page, request }) => {
    await ready(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.loadPageBookmarks(2);
        await d.inbox.openInboxView();
        await d.data.fetchAndStoreDataRevision();
    });
    const refresh = () => page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.data.refreshIfDataRevisionChanged();
        return { view: d.activeView, on: Number(d.currentPageId), rows: d.bookmarks.map((b) => b.name) };
    });
    expect((await request.post('/api/bookmarks?page=2', { headers, data: [link('X1'), link('Fresh')] })).ok()).toBeTruthy();
    expect(await refresh()).toEqual({ view: 'inbox', on: 2, rows: ['X1', 'Fresh'] });
    expect((await request.delete('/api/pages/2', { headers })).ok()).toBeTruthy();
    expect(await refresh()).toEqual({ view: 'inbox', on: 1, rows: ['M1', 'M2'] });
});

test('a page deleted elsewhere is left again when the first try fails', async ({ page, request }) => {
    await ready(page);
    await page.evaluate(async () => {
        await window.dashboardInstance.loadPageBookmarks(2);
        await window.dashboardInstance.data.fetchAndStoreDataRevision();
    });
    expect((await request.delete('/api/pages/2', { headers })).ok()).toBeTruthy();
    const fail = (route) => route.fulfill({ status: 502, body: 'down' });
    await page.route('**/api/bookmarks?page=1', fail);
    const refresh = () => page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.data.refreshIfDataRevisionChanged().catch(() => {});
        return { on: Number(d.currentPageId), rows: d.bookmarks.map((b) => b.name) };
    });
    // Never the deleted page's rows under the first page.
    expect(await refresh()).toEqual({ on: 2, rows: ['X1', 'X2'] });
    await page.unroute('**/api/bookmarks?page=1', fail);
    expect(await refresh()).toEqual({ on: 1, rows: ['M1', 'M2'] });
});

test('a redraw during a touch drag does not leave the page dragging', async ({ page }) => {
    await page.setContent('<div id="list" class="bookmarks-list" data-category-id="a"><p>1</p><p>2</p></div>');
    await script(page, 'reorder.js');
    const out = await page.evaluate(() => {
        const Reorder = /** @type {any} */ (window).DragReorder || DragReorder;
        const it = new Reorder({ container: '#list', itemSelector: 'p', itemClass: 'item' });
        it.useCoarsePointerDrag = true;
        it.touchSourceElement = document.querySelector('p');
        it.startTouchDrag();
        const during = document.body.classList.contains('bookmark-dragging');
        it.destroy();
        return [during, document.body.classList.contains('bookmark-dragging'), window.__dragReorderState.selected];
    });
    expect(out).toEqual([true, false, null]);
});

test('Containers keys leave a hidden row alone, and Enter opens what was found', async ({ page }) => {
    await mockDocker(page);
    await ready(page, '/#docker');
    await page.locator('[data-docker-group]').selectOption('none');
    await expect(page.locator('[data-docker-row]')).toHaveCount(4);
    await page.evaluate(() => { window.dashboardInstance.docker.selected = 'bazarr'; });
    const search = page.locator('[data-docker-search]').first();
    await search.fill('sonarr');
    await expect(page.locator('[data-docker-row]')).toHaveCount(1);
    await page.evaluate(() => { window.dashboardInstance.docker.selected = 'bazarr'; /** @type {any} */ (document.activeElement)?.blur?.(); });
    await page.keyboard.press('x');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => {
        const { docker } = window.dashboardInstance;
        return { ticked: docker.checkedContainers().length, open: Boolean(docker.drawerOpen) };
    })).toEqual({ ticked: 0, open: false });
    // A letter with no row to act on goes to the dashboard search; closed again.
    await page.evaluate(() => window.dashboardInstance.searchComponent?.closeSearch?.());
    await search.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => [window.dashboardInstance.docker.selected, Boolean(window.dashboardInstance.docker.drawerOpen)])).toEqual(['sonarr', true]);
});

test('a Docker host that could not be saved gives its button back', async ({ page }) => {
    await page.route('**/api/docker/hosts**', (route) => (route.request().method() === 'GET'
        ? route.fulfill({ contentType: 'application/json', body: '{"max":4,"hosts":[]}' }) : route.abort()));
    await ready(page, '/#config/containers/connection');
    await page.locator('[data-docker-host-add]').click();
    const form = page.locator('[data-docker-host-form]');
    await form.locator('[data-docker-host-field="name"]').fill('pi');
    await form.locator('[data-docker-host-field="address"]').fill('192.168.1.20:2375');
    await form.locator('[data-docker-host-save]').click();
    await expect(form).toContainText('That did not work');
    await expect(form.locator('[data-docker-host-save]')).toBeEnabled();
    await expect(form.locator('[data-docker-host-field="name"]')).toHaveValue('pi');
});

test('five bookmarks opened at once count as opened', async ({ page }) => {
    await ready(page);
    const counts = await page.evaluate(() => {
        const d = window.dashboardInstance;
        window.open = () => null;
        d.openBookmarksInNewTabs([...d.bookmarks, { name: 'bad', url: 'javascript:void 0' }]);
        return d.bookmarks.map((b) => [b.openCount, b.lastOpened > 0]);
    });
    expect(counts).toEqual([[1, true], [1, true]]);
});

test('one failed weather refresh keeps the weather, other settings do not', async ({ page }) => {
    await ready(page);
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        Object.assign(d.settings, { showDate: true, showWeatherWithDate: true, weatherSource: 'manual', weatherLocation: 'Leiden' });
        d.shouldRenderDateBlock = () => true;
        d.renderDateWeatherLine = () => {};
        const w = d.weatherService;
        const module = d.dateWeather;
        const good = { locationName: 'Leiden', temperature: 7, weatherCode: 1, unitSymbol: '°C' };
        w.fetchWeather = async () => { w.lastFetchError = null; return good; };
        await module.refreshWeather(true);
        w.fetchWeather = async () => { throw new Error('offline'); };
        await module.refreshWeather(true);
        const kept = d.weatherData?.temperature;
        w.fetchWeather = async () => { w.lastFetchError = 'weather_fetch_failed'; return null; };
        await module.refreshWeather(true);
        const keptToo = d.weatherData?.temperature;
        d.settings.weatherLocation = 'Delft';
        await module.refreshWeather(true);
        return [kept, keptToo, d.weatherData, d.weatherLastError];
    });
    expect(out).toEqual([7, 7, null, 'weather_fetch_failed']);
});

test('the clock moves on the minute', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-12-24T12:00:50') });
    await ready(page);
    const delays = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const seen = [];
        const real = window.setTimeout;
        const realInterval = window.setInterval;
        const left = 60_000 - (Date.now() % 60_000);
        // @ts-ignore
        window.setTimeout = (fn, ms, ...rest) => { seen.push(ms); return real(fn, ms, ...rest); };
        // @ts-ignore
        window.setInterval = (fn, ms, ...rest) => { seen.push(ms); return realInterval(fn, ms, ...rest); };
        d.dateWeather.scheduleDateTimeRefresh();
        window.setTimeout = real;
        window.setInterval = realInterval;
        return { off: Math.abs(seen[0] - left), many: seen.length };
    });
    expect(delays.many).toBe(1);
    expect(delays.off).toBeLessThan(500);
});

test('Unraid times round up to the hour, and Shift+Tab leaves a dropdown backwards', async ({ page }) => {
    await page.setContent('<p></p>');
    await script(page, 'dashboard/dashboard-widget-unraid.js');
    await script(page, 'select.js');
    expect(await page.evaluate(() => [3570, 7170, 86399, 3569, 0].map(window.DashboardUnraid.durationText))).toEqual(['1 h 0 m', '2 h 0 m', '24 h 0 m', '59 min', '0 min']);
    const focused = await page.evaluate(async () => {
        document.body.insertAdjacentHTML('beforeend',
            '<div style="position:fixed;top:0;left:0;z-index:99999"><button id="a17">a</button><select id="b17"><option>1</option><option>2</option></select><button id="c17">c</button></div>');
        const Select = /** @type {any} */ (window).CustomSelect || CustomSelect;
        const select = new Select(document.getElementById('b17'));
        const tab = async (shiftKey) => {
            select.open();
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true }));
            await new Promise((r) => { setTimeout(r, 20); });
            return document.activeElement?.id;
        };
        return [await tab(true), await tab(false)];
    });
    expect(focused).toEqual(['a17', 'c17']);
});

test('two apps under one .co.uk name do not make every .co.uk a home address', async ({ page }) => {
    await page.setContent('<p></p>');
    await script(page, 'shared/tag-suggestions.js');
    const apps = require('../internal/app/tag_apps.json');
    const keys = await page.evaluate((list) => {
        const urls = ['https://jellyfin.smith.co.uk/', 'https://sonarr.smith.co.uk/', 'https://www.tesco.co.uk/', 'https://monzo.co.uk/'];
        return window.TagSuggestions.suggest(urls.map((url, i) => ({ key: url, url, name: `n${i}`, tags: [] })),
            { catalogue: [{ tag: 'self-hosted', hosts: [], aliases: ['selfhosted'] }], apps: list })
            .flatMap((s) => (s.tag === 'self-hosted' ? s.keys : []));
    }, Array.isArray(apps) ? apps : apps.apps);
    expect(keys.some((k) => /smith/.test(k))).toBe(true);
    expect(keys.filter((k) => /tesco|monzo/.test(k))).toEqual([]);
});

test('an app card closed while it was still looking stays closed', async ({ page }) => {
    await ready(page);
    const out = await page.evaluate(async () => {
        if (!window.AppDiscoveryCard) {
            await new Promise((resolve) => {
                const s = document.createElement('script');
                s.src = '/static/js/app-discovery-card.js';
                s.onload = resolve;
                document.head.appendChild(s);
            });
        }
        const real = window.fetch;
        let answer = /** @type {any} */ (null);
        // @ts-ignore
        window.fetch = (url, init) => (/\/api\/discovery$/.test(String(url)) && !init?.method
            ? new Promise((resolve) => { answer = () => resolve(new Response(JSON.stringify({ enabled: true, docker: true, running: true }))); })
            : /\/api\/discovery/.test(String(url)) ? Promise.resolve(new Response('{}')) : real(url, init));
        const card = new window.AppDiscoveryCard(window.dashboardInstance, { onDone() {} });
        card.update({ enabled: true, running: true });
        clearTimeout(card.pollTimer);
        const polling = card.poll();
        await card.close();
        answer();
        await polling;
        window.fetch = real;
        const open = Boolean(card.overlay);
        card.teardown();
        return open;
    });
    expect(out).toBe(false);
});
