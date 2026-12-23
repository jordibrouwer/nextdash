// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays,
    prepareDashboardInteraction } = require('./e2e-helpers');

/** What the inbox and the page list may not undo, draw over or lose. */

async function openDashboard(page) {
    await page.setViewportSize({ width: 1400, height: 1000 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true
        && window.dashboardInstance?.inbox != null, null, { timeout: 20_000 });
    await prepareDashboardInteraction(page);
}

const api = (page, url, method, body) => page.evaluate(async ({ url, method, body }) => {
    const res = await window.nextDashFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: 'no-store',
    });
    return res.json().catch(() => null);
}, { url, method, body });

const inboxItems = async (page) => (await api(page, '/api/inbox', 'GET')).items || [];

async function emptyInbox(page) {
    const ids = (await inboxItems(page)).map((i) => i.id);
    if (ids.length) await api(page, '/api/inbox/batch', 'POST', { op: 'delete', ids });
}

async function openInbox(page) {
    await page.locator('#page-nav-inbox-btn').click();
    await expect(page.locator('.inbox-layout')).toBeVisible();
    // The list from before the test's own writes can be drawn first.
    await page.evaluate(() => window.dashboardInstance.inbox.loadAndRender({ refresh: true }));
}

test('Backspace and Delete in the pages filter correct the text and arm no delete', async ({ page }) => {
    await openDashboard(page);
    const pages = await api(page, '/api/pages', 'GET');
    let next = Math.max(...pages.map((p) => Number(p.id))) + 1;
    while (pages.length < 11) pages.push({ id: next, name: `medium ${next++}` });
    await api(page, '/api/pages', 'POST', pages);
    await openDashboard(page);
    const deletes = [];
    page.on('request', (r) => { if (r.method() === 'DELETE') deletes.push(r.url()); });

    await page.keyboard.press('Shift+P');
    const filter = page.locator('#page-overview-filter');
    await filter.click();
    await page.keyboard.type('medx');
    await page.keyboard.press('Backspace');
    await expect(filter).toHaveValue('med');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(filter).toHaveValue('m');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Delete');
    await expect(page.locator('.page-overview-modal-item.is-armed')).toHaveCount(0);

    // On a row the key still arms, and holding it does not confirm.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.down('Backspace');
    await page.keyboard.down('Backspace');
    await page.keyboard.down('Backspace');
    await page.keyboard.up('Backspace');
    await expect(page.locator('.page-overview-modal-item.is-armed')).toHaveCount(1);
    expect(deletes).toEqual([]);
    expect((await api(page, '/api/pages', 'GET')).length).toBe(11);
});

/** Drag the first row under the second one of the same list, and wait for the save. */
async function dragARow(page) {
    const list = await page.evaluate(() => [...document.querySelectorAll('#dashboard-layout [data-category-id]')]
        .filter((el) => el.matches('.bookmarks-list') && el.getAttribute('data-smart-collection') !== 'true'
            && el.querySelectorAll('.bookmark-link[data-bookmark-index]').length > 1)
        .map((el) => el.getAttribute('data-category-id'))[0]);
    const rows = page.locator(`.bookmarks-list[data-category-id="${list}"] .bookmark-link[data-bookmark-index]`);
    const saved = page.waitForResponse((r) => /\/api\/bookmarks\?page=\d+/.test(r.url())
        && r.request().method() === 'POST', { timeout: 10_000 });
    const box = await rows.nth(1).boundingBox();
    await rows.nth(0).dragTo(rows.nth(1), { targetPosition: { x: 20, y: (box?.height || 20) - 3 } });
    return (await saved).status();
}

for (const partly of [false, true]) {
    test(`bookmarks from a bulk promote to the open page survive a drag${partly ? ', also when part of it failed' : ''}`, async ({ page }) => {
        await openDashboard(page);
        await emptyInbox(page);
        const stamp = `${Date.now()}`;
        const urls = ['a', 'b', 'c'].map((n) => `https://bulk-${n}-${stamp}.example/`);
        for (const url of urls) await api(page, '/api/inbox', 'POST', { url, title: url });
        if (partly) {
            await page.route('**/api/bookmarks/add', (route) => (
                String(route.request().postData()).includes(urls[1])
                    ? route.fulfill({ status: 500, body: 'no' }) : route.continue()));
        }
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        await openInbox(page);
        await expect(page.locator('.inbox-item')).toHaveCount(3);
        await page.evaluate(() => {
            const inbox = window.dashboardInstance.inbox;
            inbox.items.forEach((i) => inbox.setChecked(i.id, true));
        });
        await page.locator('[data-inbox-selection="promote"]').click();
        await page.locator(`.inbox-promote-menu [data-promote-page="${pageId}"]`).click();
        await page.locator('.inbox-promote-menu [data-promote-category=""]').click();
        const want = partly ? [urls[0], urls[2]] : urls;
        await expect(page.locator('.inbox-item')).toHaveCount(partly ? 1 : 0);

        await page.getByRole('tab', { name: /, page 1$/ }).click();
        await expect(page.locator('.inbox-layout')).toHaveCount(0);
        expect(await dragARow(page)).toBe(200);
        const stored = (await api(page, `/api/bookmarks?page=${pageId}`, 'GET')).map((b) => b.url);
        for (const url of want) expect(stored).toContain(url);
        for (const url of want) await expect(page.locator(`.bookmark-link[data-bookmark-url="${url}"]`).first()).toBeVisible();
    });
}

test('a bulk promote whose re-read fails still does not let an old list through', async ({ page }) => {
    await openDashboard(page);
    await emptyInbox(page);
    const url = `https://bulk-offline-${Date.now()}.example/`;
    await api(page, '/api/inbox', 'POST', { url, title: 'offline' });
    const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
    await openInbox(page);
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    // The add lands, every read after it fails.
    await page.route('**/api/bookmarks?*', (route) => (route.request().method() === 'GET'
        ? route.abort() : route.continue()));
    await page.evaluate(async (id) => {
        const { inbox } = window.dashboardInstance;
        inbox.items.forEach((i) => inbox.setChecked(i.id, true));
        await inbox.bulkPromote(id);
    }, pageId);
    const stored = async () => (await (await page.request.get(`/api/bookmarks?page=${pageId}`)).json()).map((b) => b.url);
    expect(await stored()).toContain(url);
    await page.evaluate(() => window.dashboardInstance.saveBookmarkOrder());
    expect(await stored()).toContain(url);
});

test('an import finished after leaving does not draw over the page, and keeps dates and order', async ({ page }) => {
    await openDashboard(page);
    await emptyInbox(page);
    const now = Date.now();
    const rows = [
        { url: `https://imp-new-${now}.example/`, title: 'new', addedAt: now - 1000, readAt: now - 500 },
        { url: `https://imp-tie1-${now}.example/`, title: 'tie1', addedAt: now - 90_000_000 },
        { url: `https://imp-tie2-${now}.example/`, title: 'tie2', addedAt: now - 90_000_000, snoozedUntil: now + 86_400_000 },
        { url: `https://imp-tie1-${now}.example`, title: 'copy', addedAt: now - 95_000_000 },
    ];
    await openInbox(page);
    let release = () => {};
    const held = new Promise((r) => { release = r; });
    await page.route('**/api/inbox', async (route) => {
        if (route.request().method() === 'POST') await held;
        await route.continue();
    });
    await page.evaluate((text) => {
        const { inbox } = window.dashboardInstance;
        inbox.confirm = async () => true;
        window.__import = inbox.importFromFile(new File([text], 'inbox.json'));
    }, JSON.stringify(rows));
    await page.getByRole('tab', { name: /, page 1$/ }).click();
    await expect(page.locator('.bookmark-link').first()).toBeVisible();
    release();
    await page.evaluate(() => window.__import);
    await expect(page.locator('.inbox-layout')).toHaveCount(0);
    await expect(page.locator('.bookmark-link').first()).toBeVisible();

    const items = await inboxItems(page);
    expect(items.map((i) => i.title)).toEqual(['new', 'tie1', 'tie2']);
    expect(items.map((i) => i.addedAt)).toEqual(rows.slice(0, 3).map((r) => r.addedAt));
    expect(items[0].readAt).toBe(rows[0].readAt);
    expect(items[2].snoozedUntil).toBe(rows[2].snoozedUntil);

    // A list written by hand has no dates: the order of the file is kept.
    await page.unroute('**/api/inbox');
    await emptyInbox(page);
    await page.evaluate((s) => window.dashboardInstance.inbox.importFromFile(new File([JSON.stringify(
        ['one', 'two', 'three'].map((n) => ({ url: `https://hand-${n}-${s}.example/`, title: n, addedAt: 'yesterday' })))], 'l.json')), now);
    expect((await inboxItems(page)).map((i) => i.title)).toEqual(['one', 'two', 'three']);
});

test('a note over the limit is refused with the reason and stays in the dialog', async ({ page }) => {
    await openDashboard(page);
    await emptyInbox(page);
    await api(page, '/api/inbox', 'POST', { url: `https://note-${Date.now()}.example/`, title: 'note' });
    await openInbox(page);
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await page.evaluate(() => {
        const { inbox } = window.dashboardInstance;
        void inbox.editNote(inbox.items[0]);
    });
    const input = page.locator('#inbox-note-modal-input');
    await input.fill('n'.repeat(20_001));
    await page.locator('#app-modal').getByRole('button', { name: 'Save note' }).click();
    await expect(page.locator('.app-notification', { hasText: 'too long' })).toBeVisible();
    await expect(input).toBeVisible();
    expect((await input.inputValue()).length).toBe(20_001);
    await input.fill('n'.repeat(20_000));
    await page.locator('#app-modal').getByRole('button', { name: 'Save note' }).click();
    await expect.poll(async () => (await inboxItems(page))[0].note?.length).toBe(20_000);
    await expect(page.locator('#app-modal.show')).toHaveCount(0);
});

test('undo of a category delete keeps what changed on the page since', async ({ page }) => {
    await openDashboard(page);
    const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
    const url = `/api/categories?page=${pageId}`;
    await api(page, url, 'POST', [...await api(page, url, 'GET'),
        { id: 'undo-a', name: 'Undo A' }, { id: 'undo-b', name: 'Undo B' }]);
    await api(page, '/api/bookmarks/add', 'POST', { page: pageId,
        bookmark: { name: 'In A', url: `https://in-a-${Date.now()}.example/`, category: 'undo-a' } });
    await openDashboard(page);
    const at = (await api(page, url, 'GET')).findIndex((c) => c.id === 'undo-a');
    await page.evaluate(() => { window.AppModal.danger = async () => true; });
    const title = page.locator('.category[data-category-id="undo-a"] .category-title').first();
    await title.scrollIntoViewIfNeeded();
    await title.click({ button: 'right' });
    await page.locator('#category-context-menu [role="menuitem"]', { hasText: 'Delete' }).click();
    const toast = page.locator('.app-notification', { hasText: 'Category deleted' });
    await expect(toast).toBeVisible();

    // Elsewhere: B renamed and C added. And once more between the undo's read
    // and its save, which the revision check has to catch.
    const change = (name) => api(page, url, 'GET').then((list) => api(page, url, 'POST',
        [...list.map((c) => (c.id === 'undo-b' ? { ...c, name } : c)).filter((c) => c.id !== 'undo-c'),
            { id: 'undo-c', name: 'Undo C' }]));
    await change('B renamed');
    let raced = false;
    await page.route(`**${url}`, async (route) => {
        if (!raced && route.request().method() === 'POST') {
            raced = true;
            await change('B again');
        }
        await route.continue();
    });
    await toast.locator('.app-notification-action').click();
    await expect(page.locator('.app-notification', { hasText: 'Category restored' })).toBeVisible();
    await page.unroute(`**${url}`);
    const list = await api(page, url, 'GET');
    expect(list.findIndex((c) => c.id === 'undo-a')).toBe(at);
    expect(list.find((c) => c.id === 'undo-b').name).toBe('B again');
    expect(list.some((c) => c.id === 'undo-c')).toBe(true);
    await expect(page.locator('.category[data-category-id="undo-a"] .bookmark-link')).toHaveCount(1);
});

test('triage ends when the last card is deleted, also with a skipped card behind it', async ({ page }) => {
    await openDashboard(page);
    await emptyInbox(page);
    for (const n of ['x', 'y']) await api(page, '/api/inbox', 'POST', { url: `https://tri-${n}-${Date.now()}.example/`, title: n });
    await openInbox(page);
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    await page.keyboard.press('f');
    await page.locator('[data-triage-pile="list"]').click();
    await expect(page.locator('[data-triage="keep"] kbd')).toHaveText('m');
    await page.keyboard.press('j');
    await page.keyboard.press('d');
    await expect(page.locator('.inbox-triage-done')).toBeVisible();
});

test('two widget changes that both fail leave the widget as it is stored', async ({ page }) => {
    await openDashboard(page);
    const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
    await api(page, `/api/pages/${pageId}/blocks`, 'PUT', { widgets: [{ type: 'health', title: 'Old' }] });
    await openDashboard(page);
    await page.route('**/api/pages/*/blocks', (route) => route.abort());
    const got = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const id = d.widgets[0].id;
        const saves = await Promise.all([
            d.renderCore.saveWidgetPatch(id, { title: 'New' }),
            d.renderCore.saveWidgetPatch(id, { config: { columns: 2 } }),
        ]);
        const w = d.widgets.find((x) => x.id === id);
        return { saves, title: w.title, columns: w.config?.columns ?? null };
    });
    expect(got).toEqual({ saves: [false, false], title: 'Old', columns: null });
});
