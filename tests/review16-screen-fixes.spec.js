// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/** Fixes from the sixteenth code review that a wrong guess would quietly undo. */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const link = (name, category, extra = {}) => ({ name, url: `https://${name.toLowerCase()}.example/`, category, ...extra });

test.beforeEach(async ({ page, request }) => {
    const post = async (url, data) => expect((await request.post(url, { data, headers })).ok()).toBeTruthy();
    await post('/api/reset', { confirm: true });
    await post('/api/pages', [{ id: 1, name: 'main' }, { id: 2, name: 'second' }, { id: 3, name: 'third' }]);
    await post('/api/settings', { inboxEnabled: true, quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' } });
    await post('/api/categories?page=1', [{ id: 'media', name: 'Media' }]);
    await post('/api/categories?page=2', [{ id: 'media', name: 'Media' }]);
    await post('/api/categories?page=3', [{ id: 'media', name: 'Media' }]);
    await post('/api/bookmarks?page=1', [link('M1', 'media', { shortcut: 'MA' }), link('M2', 'media', { shortcut: 'MB' })]);
    await post('/api/bookmarks?page=2', [link('X1', 'media')]);
    await post('/api/bookmarks?page=3', [link('T1', 'media')]);
    const inbox = await (await request.get('/api/inbox', { headers })).json();
    for (const item of inbox.items || []) await request.delete(`/api/inbox?id=${item.id}`, { headers });
    await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
});

const fillInbox = async (request, names) => {
    for (const name of names) {
        const res = await request.post('/api/inbox', { headers, data: { url: `https://${name}.example/read`, title: name } });
        expect(res.ok()).toBeTruthy();
    }
};
const openInbox = async (page, count) => {
    await page.evaluate(async () => {
        const { inbox } = window.dashboardInstance;
        await inbox.openInboxView();
        await inbox.loadAndRender({ refresh: true });
    });
    await expect(page.locator('[data-inbox-id]')).toHaveCount(count);
};

test('a link saved elsewhere shows up in the open Inbox', async ({ page, request }) => {
    await fillInbox(request, ['one']);
    await openInbox(page, 1);
    await page.evaluate(() => window.dashboardInstance.data.fetchAndStoreDataRevision());
    await fillInbox(request, ['two']);
    // Counted at once: a preview still on its way polls the list as well.
    expect(await page.evaluate(async () => {
        const { data, inbox } = window.dashboardInstance;
        clearTimeout(inbox._previewRefreshTimer);
        await data.refreshIfDataRevisionChanged();
        return inbox.items.length;
    })).toBe(2);
});

test('a page renamed or deleted elsewhere reaches the open tab', async ({ page, request }) => {
    await page.evaluate(async () => {
        await window.dashboardInstance.loadPageBookmarks(3);
        await window.dashboardInstance.data.fetchAndStoreDataRevision();
    });
    expect((await request.post('/api/pages', { headers, data: [{ id: 1, name: 'main' }, { id: 2, name: 'renamed' }, { id: 3, name: 'third' }] })).ok()).toBeTruthy();
    expect((await request.delete('/api/pages/3', { headers })).ok()).toBeTruthy();
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.data.refreshIfDataRevisionChanged();
        return { names: d.pages.map((p) => p.name), on: Number(d.currentPageId), rows: d.bookmarks.map((b) => b.name) };
    });
    expect(out).toEqual({ names: ['main', 'renamed'], on: 1, rows: ['M1', 'M2'] });
});

test('a change that could not be read is read at the next focus', async ({ page, request }) => {
    await page.evaluate(() => window.dashboardInstance.data.fetchAndStoreDataRevision());
    expect((await request.post('/api/bookmarks?page=1', { headers, data: [link('M1', 'media'), link('Fresh', 'media')] })).ok()).toBeTruthy();
    const fail = (route) => route.fulfill({ status: 502, body: 'down' });
    await page.route('**/api/bookmarks?page=1', fail);
    await page.evaluate(() => window.dashboardInstance.data.refreshIfDataRevisionChanged().catch(() => {}));
    await page.unroute('**/api/bookmarks?page=1', fail);
    const names = await page.evaluate(async () => {
        await window.dashboardInstance.data.refreshIfDataRevisionChanged();
        return window.dashboardInstance.bookmarks.map((b) => b.name);
    });
    expect(names).toEqual(['M1', 'Fresh']);
});

test('triage keeps what came in since it began, and leaves Escape to a window over it', async ({ page, request }) => {
    await fillInbox(request, ['one', 'two']);
    await openInbox(page, 2);
    await page.evaluate(() => window.dashboardInstance.inbox.startTriage());
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.inbox.triage?.isOpen?.())).toBe(true);
    await page.locator('[data-triage-pile="new"]').click();
    await expect(page.locator('[data-triage-chooser]')).toHaveCount(0);
    const title = await page.evaluate(() => {
        const { inbox } = window.dashboardInstance;
        inbox.items = inbox.items.map((item) => ({ ...item, title: `Real ${item.title}` }));
        inbox.triage.advance(1);
        return inbox.triage.currentItem().title;
    });
    expect(title).toMatch(/^Real /);

    await page.evaluate(() => { void window.dashboardInstance.inbox.triage.actNote(); });
    const dialog = page.locator('#app-modal.show');
    await expect(dialog).toBeVisible();
    await dialog.locator('button:visible').last().focus();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => window.dashboardInstance.inbox.triage.isOpen())).toBe(true);
});

test('a delete leaves the cursor where it went, and takes its tick along', async ({ page, request }) => {
    await fillInbox(request, ['one', 'two', 'three', 'four']);
    await openInbox(page, 4);
    const out = await page.evaluate(async () => {
        const { inbox } = window.dashboardInstance;
        const [a, , , d] = inbox.getFilteredItems().map((i) => i.id);
        inbox.checkedIds.add(a);
        inbox.selectedItemId = a;
        const going = inbox.deleteItemWithUndo(a);
        inbox.selectedItemId = d;
        await going;
        return { stays: inbox.selectedItemId === d, ticks: inbox.checkedIds.size, hidden: inbox.offscreenCheckedCount() };
    });
    expect(out).toEqual({ stays: true, ticks: 0, hidden: 0 });
});

test('an inbox read again is not called unreadable', async ({ page, request }) => {
    await fillInbox(request, ['one']);
    await openInbox(page, 1);
    expect(await page.evaluate(async () => {
        const { inbox } = window.dashboardInstance;
        inbox._loadFailed = true;
        await inbox.fetchItems();
        return inbox._loadFailed;
    })).toBe(false);
});

test('Config does not draw itself over the page it was left for', async ({ page }) => {
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('widgets'));
    await expect(page.locator('#config-widgets-body')).toBeVisible();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route('**/api/pages/*/blocks', async (route) => { await held; await route.fallback(); });
    const drawn = await page.evaluate(() => {
        const config = window.dashboardInstance.config.instance;
        config._widgetBlocks = null;
        window.__load = config.loadWidgetsEditor();
        config.closeConfigView();
        window.__draws = 0;
        const render = config.render.bind(config);
        config.render = (...args) => { window.__draws += 1; return render(...args); };
        return true;
    });
    expect(drawn).toBe(true);
    await expect(page.locator('#config-widgets-body')).toHaveCount(0);
    release();
    await page.evaluate(() => window.__load);
    expect(await page.evaluate(() => window.__draws)).toBe(0);
});

test('a cancelled new page gives an import source its page back', async ({ page }) => {
    const back = await page.evaluate(async () => {
        await window.dashboardInstance.config.openConfigView('data-backups');
        const config = window.dashboardInstance.config.instance;
        await config.ensureSection?.('data-backups');
        const select = document.createElement('select');
        config.fillSourcePageSelect(select, 3);
        return select.dataset.lastPage;
    });
    expect(back).toBe('3');
});

const stackPage = [
    { id: 'w_000000000001', type: 'notes', title: 'One', config: { text: 'a' } },
    { id: 'w_000000000002', type: 'notes', title: 'Two', config: { text: 'b' } },
    { id: 'w_000000000003', type: 'stack', title: 'Pad', config: { members: ['w_000000000001', 'w_000000000002'] } },
];

test('a page with tabs is not built again for nothing, and is when a tab changed', async ({ page, request }) => {
    const put = async (widgets) => expect((await request.put('/api/pages/1/blocks', { headers, data: { widgets } })).ok()).toBeTruthy();
    await put(stackPage);
    await page.evaluate(() => window.dashboardInstance.loadPageBookmarks(1, { forceFetch: true }));
    const pad = page.locator('.dashboard-widget[data-widget-type="stack"]');
    await expect(pad).toBeVisible();
    const mark = () => pad.evaluate((el) => { el.dataset.sameNode = '1'; });
    const kept = () => pad.getAttribute('data-same-node');
    const reload = () => page.evaluate(() => window.dashboardInstance.loadPageBookmarks(1, { forceFetch: true, quiet: true, animate: false }));

    await mark();
    await reload();
    expect(await kept()).toBe('1');
    await page.evaluate(() => window.dashboardInstance.renderDashboard());
    await mark();
    await reload();
    expect(await kept()).toBe('1');

    await put(stackPage.map((w) => (w.title === 'Two' ? { ...w, title: 'Renamed' } : w)));
    await reload();
    await expect(pad).toContainText('Renamed');
});

test('a bookmark just added is not saved away by a list from before it', async ({ page, request }) => {
    const names = async () => (await (await request.get('/api/bookmarks?page=1')).json()).map((b) => b.name).sort();
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        // The page is not read again after the add, as when that read fails.
        d.data.refreshAfterBookmarkMutation = async () => {};
        d.openBookmarkFormModal({ mode: 'create' });
    });
    const form = page.locator('#bookmark-form-modal');
    await expect(form).toBeVisible();
    const old = await page.evaluate(() => window.dashboardInstance.bookmarks.map((b) => ({ ...b })).reverse());
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const field = (value) => ({ value, dataset: {}, focus() {}, select() {} });
        await d.inlineEdit.createBookmarkFromForm({ pageId: 1 }, {
            nameInput: field('Added'), urlInput: field('https://added.example/'), shortcutInput: field(''), catSelect: field('media'),
            pageSelect: field('1'), noteInput: field(''), tagsInput: field(''), pinInput: { checked: false }, iconUrlInput: field(''),
        });
    });
    expect(await names()).toEqual(['Added', 'M1', 'M2']);
    await page.evaluate((rows) => window.nextDashFetch('/api/bookmarks?page=1', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rows), pageRev: true,
    }).catch(() => {}), old);
    expect(await names()).toEqual(['Added', 'M1', 'M2']);
});

test('a shortcut is not its own clash after the page was read again', async ({ page, request }) => {
    const clash = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const at = d.bookmarks.findIndex((b) => b.name === 'M2');
        const ref = { scope: 'current', pageId: 1, index: at, bookmark: d.bookmarks[at], original: { ...d.bookmarks[at] } };
        const before = await d.inlineEdit.hasShortcutConflict('MB', ref);
        d.bookmarks = [{ name: 'New', url: 'https://new.example/', category: 'media' }, ...d.bookmarks.map((b) => ({ ...b }))];
        return { before, after: await d.inlineEdit.hasShortcutConflict('MB', ref), other: await d.inlineEdit.hasShortcutConflict('MA', ref) };
    });
    expect(clash).toEqual({ before: false, after: false, other: true });
});

test('a featured bookmark arrives on another page as an ordinary one', async ({ page, request }) => {
    expect((await request.patch('/api/bookmarks', { headers, data: { page: 1, updates: [{ url: 'https://m1.example/', fields: { featured: true } }] } })).ok()).toBeTruthy();
    expect((await (await request.get('/api/bookmarks?page=1')).json())[0].featured).toBe(true);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.loadPageBookmarks(1, { forceFetch: true });
        const index = d.bookmarks.findIndex((b) => b.name === 'M1');
        const bookmark = d.bookmarks[index];
        await d._moveBookmarkToPage({ scope: 'current', pageId: 1, index, bookmark, original: { ...bookmark } }, { ...bookmark }, 2, null);
    });
    const rows = await (await request.get('/api/bookmarks?page=2')).json();
    expect(rows.map((b) => [b.name, Boolean(b.featured)])).toEqual([['X1', false], ['M1', false]]);
});
