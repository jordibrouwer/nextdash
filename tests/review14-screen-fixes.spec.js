// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the fourteenth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, category, extra = {}) => ({ name, url: `https://${name.toLowerCase()}.example/`, category, ...extra });

test.beforeEach(async ({ page, request }) => {
    const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
    await post('/api/reset', { confirm: true });
    await post('/api/pages', [{ id: 1, name: 'main' }, { id: 2, name: 'second' }]);
    await post('/api/settings', { quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
    await post('/api/categories?page=1', [{ id: 'media', name: 'Media' }, { id: 'dev', name: 'Dev' }, { id: 'lab', name: 'Lab' }]);
    await post('/api/categories?page=2', [{ id: 'other', name: 'Other things' }]);
    await post('/api/bookmarks?page=1', [link('M1', 'media', { featured: true }), link('M2', 'media'), link('D1', 'dev'), link('L1', 'lab')]);
    await post('/api/bookmarks?page=2', [link('X1', 'other')]);
    await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
});

const openStats = async (page) => {
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('stats'));
    await waitForConfigReady(page);
};

test('a page switch during a category move leaves the order of the page it left', async ({ page, request }) => {
    const blocks = async () => (await (await request.get('/api/pages/1/blocks')).json()).order;
    expect((await request.put('/api/pages/1/blocks', { data: { order: ['lab', 'media', 'dev'] }, headers })).ok()).toBeTruthy();
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.data.loadPageBookmarks(1, { forceFetch: true });
        const real = d.flushPendingDashboardSaves;
        d.flushPendingDashboardSaves = async () => {
            d.flushPendingDashboardSaves = real;
            await d.flushPendingDashboardSaves();
            await d.loadPageBookmarks(2);
        };
        await window.DashboardBlockPageMove.move(d.renderCore, { id: 'media', toPageId: 2 });
    });
    expect((await blocks()).filter((id) => ['dev', 'lab', 'other', 'media'].includes(id))).toEqual(['lab', 'dev']);
    const stored = await (await request.get('/api/pages/2/blocks')).json();
    expect(stored.order).toEqual(expect.arrayContaining(['other', 'media']));
});

test('undo of a category move gives the featured card back', async ({ page, request }) => {
    await page.evaluate(async () => {
        const { renderCore } = window.dashboardInstance;
        await window.DashboardBlockPageMove.move(renderCore, { id: 'media', toPageId: 2 });
        await renderCore._lastBlockMove.restore();
    });
    const body = await (await request.get('/api/bookmarks?page=1')).json();
    const rows = Array.isArray(body) ? body : body.bookmarks;
    expect(rows.find((b) => b.name === 'M1')?.featured).toBe(true);
});

test('activity counts by calendar day, not by hours', async ({ page }) => {
    await openStats(page);
    const out = await page.evaluate(() => {
        const last = new Date();
        last.setHours(0, 0, 0, 0);
        const c = window.dashboardInstance.config;
        const at = (ms) => c.computeActivity([{ lastOpened: ms, openCount: 1 }], 7).buckets;
        return { yesterday: at(last.getTime() - 1000), today: at(last.getTime()), future: at(Date.now() + 9e7) };
    });
    expect(out.yesterday).toEqual([0, 0, 0, 0, 0, 1, 0]);
    expect(out.today).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(out.future).toEqual([0, 0, 0, 0, 0, 0, 1]);
});

test('the newest choice of feed statistics is the one drawn', async ({ page }) => {
    await openStats(page);
    await page.route('**/api/feeds/stats?**', async (route) => {
        const days = Number(new URL(route.request().url()).searchParams.get('days'));
        if (days === 7) await new Promise((done) => { setTimeout(done, 400); });
        await route.fulfill({ json: { enabled: true, days, feeds: [] } });
    });
    const days = await page.evaluate(async () => {
        const c = window.dashboardInstance.config;
        c.statsFeedsRange = 7;
        const slow = c.loadStatsFeeds();
        c.statsFeedsRange = 90;
        await c.loadStatsFeeds();
        await slow;
        return c._statsFeeds.days;
    });
    expect(days).toBe(90);
});

test('an inbox that did not load is not an empty inbox', async ({ page }) => {
    await page.route('**/api/inbox', (route) => route.fulfill({ status: 500, body: 'x' }));
    await openStats(page);
    const out = await page.evaluate(async () => {
        const c = window.dashboardInstance.config;
        await c.loadStatsInbox();
        return { figures: c.statsInboxFigures(), html: c.renderStatsInboxBody() };
    });
    expect(out.figures).toBeNull();
    expect(out.html).toContain('could not be read');
});

test('a page is restored before what stood on it', async ({ page }) => {
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('data-backups'));
    await waitForConfigReady(page);
    const order = await page.evaluate(async () => {
        const c = window.dashboardInstance.config;
        const asked = [];
        window.DashboardTrash.restore = async (id) => { asked.push(id); return {}; };
        c._trashData = { items: [{ id: 'b', kind: 'bookmark' }, { id: 'c', kind: 'category' }, { id: 'p', kind: 'page' }] };
        c._trashSelected = new Set(['b', 'c', 'p']);
        await c.restoreSelectedTrash();
        return asked;
    });
    expect(order).toEqual(['p', 'c', 'b']);
});

test('receivers that did not load are not "none", and nothing is saved over them', async ({ page }) => {
    let writes = 0;
    await page.route('**/api/webhooks**', async (route) => {
        if (route.request().method() !== 'GET') writes += 1;
        await route.fulfill({ status: 500, body: 'x' });
    });
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('data-backups'));
    await waitForConfigReady(page);
    await page.locator('[data-db-tab="webhooks"]').first().click();
    await expect(page.locator('[data-webhooks-retry]')).toBeVisible();
    await page.evaluate(() => {
        const form = document.querySelector('[data-webhook-status]').closest('form, [data-webhook-form], details') || document;
        form.querySelector('[data-webhook-field="id"]').value = 'mine';
        return window.dashboardInstance.config.handleWebhookAction('save', form);
    });
    expect(writes).toBe(0);
});

test('looking up online works again after it was off', async ({ page }) => {
    let on = false;
    let asked = 0;
    await page.route('**/api/tags/lookup', (route) => {
        asked += 1;
        return route.fulfill({ json: on ? { enabled: true, results: {} } : { enabled: false } });
    });
    await page.evaluate(() => window.TagCatalogue.ensureHosts(['https://nobody-knows-this.example/'], { overlay: false }));
    expect(asked).toBe(1);
    on = true;
    await page.evaluate(async () => {
        window.TagCatalogue.resetLookup();
        await window.TagCatalogue.ensureHosts(['https://nobody-knows-this.example/'], { overlay: false });
    });
    expect(asked).toBe(2);
});

test('a tap on an info button opens its bubble, the next one closes it', async ({ page }) => {
    const open = await page.evaluate(() => {
        const b = document.createElement('button');
        document.body.appendChild(b);
        window.FieldPopover.attach(b, () => 'Explained');
        const shown = () => { const el = document.querySelector('.field-popover'); return Boolean(el && !el.hidden); };
        // What a phone sends for one tap.
        const tap = () => {
            b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
            b.dispatchEvent(new MouseEvent('mouseenter'));
            b.focus();
            b.click();
            return shown();
        };
        return [tap(), tap()];
    });
    expect(open).toEqual([true, false]);
});
