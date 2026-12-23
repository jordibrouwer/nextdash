// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/** Fixes from the seventh code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

const commands = (page, method, args) => page.evaluate(({ m, a }) => {
    const d = window.dashboardInstance;
    const sc = d.searchComponent?.commandsComponent || window.searchComponent?.commandsComponent;
    sc._getVisiblePageCategories = () => [
        { id: 'category-1', name: 'Media', index: 1 }, { id: 'category-2', name: 'New', index: 2 }];
    d.pages = [...d.pages.filter((p) => p.name !== 'New'), { id: 77, name: 'New' }];
    return sc[m](a, '').map((r) => r.name);
}, { m: method, a: args });

test('a page or category called "New" is offered, and an id is not searched', async ({ page }) => {
    await load(page);
    expect(await commands(page, 'handleCategoryCommand', ['new'])).toContain('New');
    expect((await commands(page, 'handlePageCommand', ['new'])).some((n) => n.startsWith('New'))).toBe(true);
    expect(await commands(page, 'handleCategoryCommand', ['cat'])).toEqual([]);
    expect(await commands(page, 'handleCategoryCommand', ['category-1'])).toEqual(['Media']);
});

test('a chain of pomodoros stops with the bell, and with its widget', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(() => {
        const T = window.DashboardWidgetTimer;
        const now = Date.now();
        const cfg = T.cfgOf({ config: { mode: 'pomodoro', autoNext: true, sound: false } });
        const make = (unseen) => {
            const e = T.fresh(cfg, null, now);
            T.start(e, now);
            if (unseen) e.unseen = { phase: 'focus', at: now - 1000 };
            return e;
        };
        const put = (all) => localStorage.setItem('nextdash-timer', JSON.stringify(all));
        const get = () => JSON.parse(localStorage.getItem('nextdash-timer'));
        put({ rang: make(true), quiet: make(false) });
        T.acknowledgeAll();
        const bell = get();
        put({ gone: make(false), stays: make(false) });
        T.park(['gone']);
        const closed = get();
        return [bell.rang.endsAt, bell.quiet.endsAt > 0, closed.gone.endsAt, closed.gone.left > 0, closed.stays.endsAt > 0];
    });
    expect(out).toEqual([0, true, 0, true, true]);
});

test('a note being written survives a redraw of the grid', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const box = document.createElement('div');
        document.getElementById('dashboard-layout').appendChild(box);
        const saved = [];
        d.renderCore.saveWidgetPatch = (id, patch) => { saved.push(patch.config.text); return Promise.resolve(true); };
        window.DashboardWidgets.notes(box, { id: 'n1', type: 'notes', config: { text: 'old' } }, d);
        box.querySelector('.dashboard-widget-note-edit').click();
        const area = box.querySelector('textarea');
        // As in Safari and Firefox: an element that is removed says nothing.
        const container = document.getElementById('dashboard-layout');
        area.addEventListener('blur', (event) => { if (!container.contains(area)) event.stopImmediatePropagation(); }, { capture: true });
        area.value = 'just typed';
        const savedAtRemoval = [];
        new MutationObserver(() => {}).observe(container, { childList: true });
        const clear = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
        Object.defineProperty(container, 'innerHTML', {
            configurable: true,
            get() { return clear.get.call(this); },
            set(value) { savedAtRemoval.push(...saved); clear.set.call(this, value); },
        });
        d.renderDashboard({ incremental: false });
        delete container.innerHTML;
        return savedAtRemoval;
    });
    expect(out).toEqual(['just typed']);
});

test('ticking a box counts at once, and a quick second click is kept', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const widget = { id: 'n2', type: 'notes', config: { text: '[ ] a\n[ ] b' } };
        d.widgets = [...(d.widgets || []), widget];
        d.settings.notesEngine = 'browser';
        window.NotesEngine.render = async (_d, text) => ({ blocks: window.NotesMarkdown.parse(text), stats: window.NotesMarkdown.stats(text) });
        const waiting = [];
        d.renderCore.saveWidgetPatch = (id, patch) => {
            widget.config = { ...widget.config, ...patch.config };
            return new Promise((resolve) => { waiting.push(() => resolve(true)); });
        };
        const box = document.createElement('div');
        document.body.appendChild(box);
        window.DashboardWidgets.notes(box, widget, d);
        await new Promise((r) => { setTimeout(r, 50); });
        const input = () => box.querySelector('input[type=checkbox]');
        const stat = () => box.querySelector('.dashboard-widget-note-stats').textContent;
        input().click();
        const once = stat();
        const first = input();
        input().click();
        const same = first === input();
        waiting.forEach((done) => done());
        await new Promise((r) => { setTimeout(r, 50); });
        return { once, same, text: widget.config.text };
    });
    expect(out.once).toContain('1');
    expect(out.once).toMatch(/1.*2/);
    expect(out).toMatchObject({ same: true, text: '[ ] a\n[ ] b' });
});

test('two pages renamed at once both keep their new name', async ({ page }) => {
    await load(page);
    let stored = [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }];
    await page.route('**/api/pages', async (route) => {
        await new Promise((r) => { setTimeout(r, 80); });
        if (route.request().method() === 'POST') {
            stored = route.request().postDataJSON();
            return route.fulfill({ contentType: 'application/json', body: '{}' });
        }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(stored) });
    });
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        d.pages = [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }];
        const panel = new window.DashboardEditModePanel({ dash: d, t: (_key, fallback) => fallback });
        await Promise.all([panel.savePage({ id: 1 }, { name: 'First' }), panel.savePage({ id: 2 }, { name: 'Second' })]);
    });
    expect(stored.map((p) => p.name)).toEqual(['First', 'Second']);
});

test('a holiday theme follows the Effects switch and the day', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 5, 23, 50));
    await load(page);
    await page.evaluate(() => {
        document.documentElement.setAttribute('data-effects', 'on');
        document.body.removeAttribute('data-effects');
        document.documentElement.setAttribute('data-theme', 'holiday-paper-advent-dark');
        window.NDHolidays.apply();
        document.querySelector('.holiday-layer--back').dataset.probe = 'first';
    });
    const probe = () => page.evaluate(() => document.querySelector('.holiday-layer--back')?.dataset.probe || 'new');
    await page.evaluate(() => window.NDHolidays.apply());
    expect(await probe()).toBe('first');
    await page.clock.setFixedTime(new Date(2026, 11, 6, 0, 5));
    await page.evaluate(() => window.NDHolidays.apply());
    expect(await probe()).toBe('new');
    await page.evaluate(() => {
        document.querySelector('.holiday-layer--back').dataset.probe = 'second';
        document.documentElement.setAttribute('data-effects', 'off');
    });
    await expect.poll(probe).toBe('new');
});

test('a failed weather refresh keeps the last forecast, with its time', async ({ page }) => {
    await load(page);
    const text = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        d.settings.weatherSource = 'manual';
        d.settings.weatherLocation = 'Tokyo';
        d.settings.weatherMorePlaces = '';
        // Tomorrow already at the place, today still for the reader (or the other way round).
        const offset = 14 * 3600;
        const there = new Date(Date.now() + offset * 1000).toISOString().slice(0, 10);
        d.weatherService.setCachedForecast(d.settings, '3day', {
            locationName: 'Tokyo', current: { temperature: 21, weatherCode: 0, unitSymbol: 'C' },
            days: [{ date: there, tempMax: 24, tempMin: 18, weatherCode: 0 }], hours: null, utcOffset: offset,
        });
        d.weatherService.fetchForecast = async function no() { this.lastFetchError = 'weather_fetch_failed'; return null; };
        const box = document.createElement('div');
        document.body.appendChild(box);
        await window.DashboardWidgets.weather(box, { id: 'w', config: {} }, d);
        return { all: box.textContent, first: box.querySelector('.dashboard-widget-weather-row-label')?.textContent, age: Boolean(box.querySelector('.dashboard-widget-asof')) };
    });
    expect(text.all).toContain('21°');
    expect(text.first).toBe('Today');
    expect(text.age).toBe(true);
});

test('the stored address, typed back, is read again once the form fetched another', async ({ page }) => {
    await load(page);
    const asked = [];
    await page.route('**/api/bookmark-preview*', (route) => {
        const url = new URL(route.request().url()).searchParams.get('url') || '';
        asked.push(url);
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ title: 'Read title' }) });
    });
    await page.evaluate(() => {
        const d = window.dashboardInstance;
        const bookmark = { name: 'Mine', url: 'https://stored.example/', pageId: 1, category: '' };
        d.openBookmarkFormModal({ mode: 'edit', bookmark, pageId: 1, index: 0, source: 'service' });
    });
    const address = page.locator('#bookmark-form-modal .bookmark-inline-form [data-field="url"]');
    await expect(address).toHaveValue('https://stored.example/');
    const settle = async (url) => {
        const before = asked.length;
        await address.fill(url);
        await address.blur();
        await expect.poll(() => asked.length).toBeGreaterThan(before);
    };
    await settle('https://other.example/');
    await settle('https://stored.example/');
    await address.fill('https://stored.example/x');
    await settle('https://stored.example/');
});
