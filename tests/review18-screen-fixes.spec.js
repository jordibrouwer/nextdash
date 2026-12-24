// @ts-check
const path = require('path');
const { test, expect } = require('./fixtures');
const { mockDocker } = require('./helpers/docker-mock');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the eighteenth code review that a wrong guess would quietly undo. */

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

/** Opens a Config section and hands back the running config. */
const config = async (page, section) => {
    await page.evaluate((s) => window.dashboardInstance.config.openConfigView(s), section);
};

test('a page opened during a refresh stays on screen', async ({ page, request }) => {
    await ready(page);
    await page.evaluate(() => window.dashboardInstance.data.fetchAndStoreDataRevision());
    expect((await request.post('/api/bookmarks?page=1', { headers, data: [link('M1'), link('Fresh')] })).ok()).toBeTruthy();
    const on = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const read = d.data.refreshPagesAndFinders.bind(d.data);
        d.data.refreshPagesAndFinders = async () => {
            const out = await read();
            await d.loadPageBookmarks(2);
            return out;
        };
        const all = d.data.loadAllBookmarks.bind(d.data);
        d.data.loadAllBookmarks = async (...args) => all(...args);
        await d.data.refreshIfDataRevisionChanged();
        return { page: Number(d.currentPageId), rows: d.bookmarks.map((b) => b.name) };
    });
    expect(on).toEqual({ page: 2, rows: ['X1', 'X2'] });
});

test('an Inbox that could not be read is tried again', async ({ page, request }) => {
    await ready(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.inbox.openInboxView();
        await d.data.fetchAndStoreDataRevision();
    });
    expect((await request.post('/api/bookmarks?page=1', { headers, data: [link('M1'), link('Fresh')] })).ok()).toBeTruthy();
    const kept = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const before = d._serverDataRevision;
        d.inbox.loadAndRender = async () => { d.inbox.instance._loadFailed = true; };
        await d.data.refreshIfDataRevisionChanged();
        return d._serverDataRevision === before;
    });
    expect(kept).toBe(true);
});

test('a row dropped by the second redraw of a drag is let go', async ({ page }) => {
    await page.setContent('<div id="list" class="bookmarks-list" data-category-id="a"><p>1</p><p>2</p></div>');
    await script(page, 'reorder.js');
    const held = await page.evaluate(() => {
        const Reorder = /** @type {any} */ (window).DragReorder || DragReorder;
        const container = document.getElementById('list');
        const row = container.firstElementChild;
        const make = () => new Reorder({ container, itemSelector: 'p', onReorder() {} });
        window.__dragReorderState = { selected: null };
        const first = make();
        first.useCoarsePointerDrag = false;
        first.selected = row;
        window.__dragReorderState.selected = row;
        first.abandonDrag();
        const second = make();
        row.remove();
        second.abandonDrag();
        return Boolean(window.__dragReorderState.selected);
    });
    expect(held).toBe(false);
});

test('"open all" in search opens web addresses only, and counts them', async ({ page }) => {
    await ready(page);
    const asked = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const Search = /** @type {any} */ (window).SearchCommandsComponent || SearchCommandsComponent;
        const opened = [];
        let direct = 0;
        d.openBookmarksInNewTabs = (list) => opened.push(...list.map((b) => b.url));
        window.open = () => { direct += 1; return null; };
        Search.prototype._openTabsAction.call({}, [{ url: 'https://a.example/' }])();
        return { opened, direct };
    });
    expect(asked).toEqual({ opened: ['https://a.example/'], direct: 0 });
});

test('a widget keeps its tiles when one refresh gets no answer', async ({ page }) => {
    await ready(page);
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const body = document.createElement('div');
        body.className = 'dashboard-widget-body';
        document.body.appendChild(body);
        const widget = { id: 'w_r18', type: 'jellystat', config: {} };
        const answer = { fetchedAt: Date.now(), items: [], libraries: [], stats: {
            days: 30, topics: ['users'], openUrl: 'http://js.example', users: [{ id: 'u1', name: 'jordi', plays: 12 }] } };
        const real = { fetch: window.fetch, next: window.nextDashFetch };
        let up = true;
        const stub = async (url, ...rest) => {
            if (!String(url).includes('/api/widgets/jellystat')) return real.fetch(url, ...rest);
            if (!up) throw new TypeError('offline');
            return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        window.fetch = stub;
        window.nextDashFetch = stub;
        const draw = async () => {
            delete d._widgetMedia;
            await window.DashboardWidgets.jellystat(body, widget, d);
            return body.textContent;
        };
        const first = await draw();
        up = false;
        const second = await draw();
        window.fetch = real.fetch;
        window.nextDashFetch = real.next;
        return { first, second };
    });
    expect(out.first).toContain('jordi');
    expect(out.second).toContain('jordi');
});

test('a certificate that runs out today says 0 days', async ({ page }) => {
    await ready(page);
    const text = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const body = document.createElement('div');
        document.body.appendChild(body);
        const stub = async () => new Response(JSON.stringify({ items: [
            { checkId: 'a', name: 'Cert', url: 'https://c.example', type: 'tls', enabled: true, state: { ok: true, at: Date.now() } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
        const real = { fetch: window.fetch, next: window.nextDashFetch };
        window.fetch = (url, ...rest) => (String(url).includes('/api/net/dashboard') ? stub() : real.fetch(url, ...rest));
        window.nextDashFetch = window.fetch;
        await window.DashboardWidgets.nettests(body, { id: 'w_net', type: 'nettests', config: { checks: ['a'] } }, d);
        window.fetch = real.fetch;
        window.nextDashFetch = real.next;
        return body.textContent;
    });
    expect(text).toContain('TLS0 d');
});

test('a failed domain lookup is named, not called a clean bill', async ({ page }) => {
    await ready(page);
    const text = await page.evaluate(async () => {
        const body = document.createElement('div');
        document.body.appendChild(body);
        window.HealthFacts = { domainSummary: { enabled: true, watched: 0, noDate: [], failed: ['broken.example'] }, domains: {} };
        await window.DashboardWidgets.domains(body, { id: 'w_dom', type: 'domains', config: {} }, window.dashboardInstance);
        return body.textContent;
    });
    expect(text).toContain('broken.example');
});

test('a toast is above the bookmark form, and inside an open dialog', async ({ page }) => {
    await ready(page);
    const out = await page.evaluate(async () => {
        document.body.classList.add('bookmark-form-modal-open');
        window.AppNotification.show('Not saved', 'error');
        const host = document.getElementById('app-notification');
        const z = Number(getComputedStyle(host).zIndex);
        document.body.classList.remove('bookmark-form-modal-open');
        window.AppNotification.hide();
        const dialog = document.createElement('dialog');
        document.body.appendChild(dialog);
        dialog.showModal();
        window.AppNotification.show('Copied', 'success', { replace: true });
        const inside = dialog.contains(host);
        dialog.close();
        await new Promise((r) => { setTimeout(r, 0); });
        return { z, inside, back: host.parentElement === document.body };
    });
    expect(out.z).toBeGreaterThan(10300);
    expect(out).toMatchObject({ inside: true, back: true });
});

test('a tour hands the keyboard back to what opened it', async ({ page }) => {
    await ready(page);
    await page.evaluate(() => {
        const opener = document.createElement('button');
        opener.id = 'r18-opener';
        // On the page itself, which cannot be focused while a modal is open.
        document.getElementById('dashboard-layout').appendChild(opener);
        opener.focus();
        const step = (n) => window.AppModal.show({ title: `Step ${n}`, message: 'x', confirmText: 'Next', cancelText: 'Stop',
            onConfirm: () => (n < 3 ? step(n + 1) : undefined) });
        step(1);
    });
    for (let n = 1; n <= 3; n += 1) {
        await expect(page.locator('#app-modal')).toContainText(`Step ${n}`);
        await page.locator('#app-modal .modal-button', { hasText: 'Next' }).click();
    }
    await expect(page.locator('#r18-opener')).toBeFocused();
});

test('rows the filter hides are not drawn', async ({ page }) => {
    await ready(page);
    const drawn = await page.evaluate(() => {
        const box = document.createElement('div');
        box.id = 'config-appearance-body';
        document.body.appendChild(box);
        const names = ['page-switcher-item', 'page-swipe-hint', 'config-field', 'config-field-row', 'config-chips', 'wn-update-check-header'];
        return names.filter((name) => {
            const el = document.createElement('div');
            el.className = name;
            el.hidden = true;
            box.appendChild(el);
            return getComputedStyle(el).display !== 'none';
        });
    });
    expect(drawn).toEqual([]);
});

test('the status page is not all green during maintenance', async ({ page, request }) => {
    const put = await request.put('/api/status-page', { headers, data: { enabled: true, title: 'Home', notice: '', groups: [] } });
    const { path } = await put.json();
    await page.route('**/s/*/data.json', (route) => route.fulfill({ json: {
        generatedAt: Date.now(), title: 'Home', problems: 0, anyDown: false, maintenance: [],
        groups: [{ name: 'Media', working: 1, total: 2, services: [
            { name: 'A', state: 'operational', days: [] }, { name: 'B', state: 'maintenance', days: [] }] }],
    } }));
    await page.goto(path);
    await expect(page.locator('[data-status-overall]')).toHaveClass(/unk/);
    await expect(page.locator('[data-status-overall]')).toContainText('1');
});

test('a number field sends a whole number inside its range', async ({ page }) => {
    await ready(page);
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.config.openConfigView('behavior');
        const cfg = d.config.instance;
        const sent = [];
        cfg.setBehavior = (field, value) => { sent.push(value); };
        const box = document.createElement('div');
        box.innerHTML = '<input type="number" min="1" max="10" data-behavior-type="number" data-behavior-field="statusOfflineRetries" value="2">';
        document.body.appendChild(box);
        cfg.bindControlPanels(box, 'behavior');
        const el = box.querySelector('input');
        for (const v of ['2.5', '99']) {
            el.value = v;
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return { sent, shown: el.value };
    });
    expect(out).toEqual({ sent: [3, 10], shown: '10' });
});

test('About: its buttons work, and a news filter keeps what was chosen', async ({ page }) => {
    await ready(page);
    await page.evaluate(async () => {
        const { config: c } = window.dashboardInstance;
        await c.openConfigView('about');
        const cfg = c.instance;
        cfg.aboutTab = 'news';
        cfg.render();
        window.__go = 0;
        cfg.handleOverviewGo = () => { window.__go += 1; };
    });
    await page.locator('[data-overview-go]').first().click();
    expect(await page.evaluate(() => window.__go)).toBe(1);
    const chip = page.locator('[data-news-filter]').nth(1);
    const wanted = await chip.getAttribute('data-news-filter');
    await chip.click();
    await expect(page.locator(`[data-news-filter="${wanted}"]`).first()).toHaveAttribute('aria-pressed', 'true');
});

test('the capture token can be typed in one go, and reaches the bookmarklet whole', async ({ page }) => {
    await ready(page);
    await page.evaluate(async () => {
        const { config: c } = window.dashboardInstance;
        await c.openConfigView('help');
        c.instance.switchHelpTab('inbox');
    });
    const field = page.locator('[data-capture-token]').first();
    await field.evaluate((el) => { for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true; });
    await field.click();
    await page.keyboard.type("a'b%c&d");
    await expect(field).toHaveValue("a'b%c&d");
    const token = await page.evaluate(() => {
        const code = decodeURIComponent(document.querySelector('[data-capture-bookmarklet]').value.replace(/^javascript:/, ''));
        let url = '';
        new Function('window', code)({ open: (u) => { url = u; } });
        return new URL(url).searchParams.get('token');
    });
    expect(token).toBe("a'b%c&d");
});

test('Help: a tab ends the search, and a result links to its own tab', async ({ page }) => {
    await ready(page);
    await config(page, 'help');
    await page.locator('#config-help-search').fill('certificate');
    const result = page.locator('.config-help-result[data-help-source] [data-help-panel-link]').first();
    await expect(result).toBeAttached();
    const out = await page.evaluate(async () => {
        const cfg = window.dashboardInstance.config.instance;
        const btn = document.querySelector('.config-help-result[data-help-source]:not([data-help-source="start"]) [data-help-panel-link]');
        let copied = '';
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { copied = t; } } });
        await cfg.copyHelpPanelLink(btn.getAttribute('data-help-panel-link'), btn.closest('[data-help-source]').dataset.helpSource);
        const own = btn.closest('[data-help-source]').dataset.helpSource;
        cfg.switchHelpTab(cfg.helpTab);
        return { right: copied.includes(`#config/help/${own}/`), field: document.getElementById('config-help-search').value };
    });
    expect(out).toEqual({ right: true, field: '' });
    await expect(page.locator('.config-help-result')).toHaveCount(0);
});

test('Config: include switches, the notification state and the chosen chip read right', async ({ page }) => {
    await ready(page);
    await config(page, 'behavior');
    const out = await page.evaluate(() => {
        const cfg = window.dashboardInstance.config.instance;
        const Config = cfg.constructor;
        const text = (v) => { cfg.dash.settings.backupExcludeSecrets = v; return cfg.settingsJumpValueText('backupExcludeSecrets'); };
        const left = text(true);
        const kept = text(false);
        const isOn = Object.values(Config).concat(Object.getOwnPropertyNames(Config).map((k) => {
            try { return Config[k]; } catch { return null; }
        })).find((v) => v?.['config.helpNotificationsTitle']?.isOn)?.['config.helpNotificationsTitle'].isOn;
        const box = document.createElement('div');
        box.innerHTML = '<button data-behavior-field="x" data-behavior-value="a"></button><button data-behavior-field="x" data-behavior-value="b"></button>';
        document.body.appendChild(box);
        box.lastElementChild.focus();
        const restore = cfg.captureControlPanelFocus();
        document.activeElement.blur();
        restore?.();
        return {
            differ: left !== kept, left, off: cfg.changedValueText(false),
            notify: isOn ? [isOn({}), isOn({ monitorNotifyUrl: 'https://n.example' })] : null,
            chip: document.activeElement?.getAttribute('data-behavior-value'),
        };
    });
    expect(out.left).toBe(out.off);
    expect(out).toMatchObject({ differ: true, chip: 'b' });
    if (out.notify) expect(out.notify).toEqual([false, true]);
});
