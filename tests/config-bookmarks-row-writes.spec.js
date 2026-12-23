// @ts-check
const { test, expect } = require('./fixtures');
const { openBookmarks } = require('./config-bookmarks-helpers');

/**
 * Config → Bookmarks writes the rows it changes, not the pages it read.
 *
 * Every edit here used to take the page from memory and send the whole list
 * back: a link added elsewhere since was dropped, a move the target refused
 * left the rows on no page, and an undo put back a page that had moved on.
 */

const api = (page, method, url, body) => page.evaluate(async ({ method, url, body }) => {
    const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
    const res = await f(url, {
        method, headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    return res.json().catch(() => ({}));
}, { method, url, body });

const pageUrls = (page, pid) => page.evaluate(async (p) =>
    (await (await fetch(`/api/bookmarks?page=${p}`, { cache: 'no-store' })).json()).map((b) => b.url), pid);

async function seed(page, slug, rows) {
    const stamp = Date.now();
    const out = rows.map((r, i) => ({ ...r, url: `https://${slug}-${i}-${stamp}.example/` }));
    for (const b of out) {
        await api(page, 'POST', '/api/bookmarks/add', { page: b.pageId, bookmark: { category: '', ...b }, allowDuplicate: true });
    }
    await page.evaluate(() => window.dashboardInstance.config.refreshBookmarksAfterWrite({ silent: true }));
    return out;
}

const picked = (page, urls) => page.evaluate((list) => (window.dashboardInstance.allBookmarks || [])
    .filter((b) => list.includes(b.url)), urls);

test('a delete keeps a bookmark added elsewhere after the list was read', async ({ page }) => {
    await openBookmarks(page);
    const [a] = await seed(page, 'rw-del', [{ name: 'RW del A', pageId: 1 }]);
    // Added behind Config's back: not in the list it holds.
    const late = `https://rw-late-${Date.now()}.example/`;
    await api(page, 'POST', '/api/bookmarks/add', { page: 1, bookmark: { name: 'Late', url: late, category: '' } });

    await page.evaluate(async (url) => {
        const c = window.dashboardInstance.config;
        c.confirmAction = async () => true;
        const b = (window.dashboardInstance.allBookmarks || []).find((x) => x.url === url);
        await c.deleteBookmarkByKey(c.bookmarkKey(b));
    }, a.url);

    const urls = await pageUrls(page, 1);
    expect(urls).not.toContain(a.url);
    expect(urls).toContain(late);
});

test('a move the target cannot take leaves the row where it was', async ({ page }) => {
    await openBookmarks(page);
    await page.evaluate(() => window.dashboardInstance.config.addPage());
    await page.waitForFunction(() => window.dashboardInstance.pages.length > 1, null, { timeout: 15_000 });
    const pages = await page.evaluate(() => (window.dashboardInstance.pages || []).map((p) => p.id));
    const from = pages[0];
    const to = pages[pages.length - 1];
    const [a] = await seed(page, 'rw-move', [{ name: 'RW move A', pageId: from }]);
    // The same URL already on the target.
    await api(page, 'POST', '/api/bookmarks/add', { page: to, bookmark: { name: 'Same', url: a.url, category: '' }, allowDuplicate: true });
    await page.evaluate(() => window.dashboardInstance.config.refreshBookmarksAfterWrite({ silent: true }));

    const rows = (await picked(page, [a.url])).filter((b) => Number(b.pageId) === Number(from));
    await page.evaluate(async ({ rows, to }) => {
        await window.dashboardInstance.config.bulkMove(rows, { pageId: String(to) });
    }, { rows, to });

    expect(await pageUrls(page, from)).toContain(a.url);
    await expect(page.locator('.app-notification', { hasText: 'stayed where they were' })).toBeVisible();
    await api(page, 'DELETE', `/api/pages/${to}`);
});

test('undoing a bulk pin puts back the pins and nothing else', async ({ page }) => {
    await openBookmarks(page);
    const rows = await seed(page, 'rw-pin', [{ name: 'RW pin A', pageId: 1 }, { name: 'RW pin B', pageId: 1 }]);
    const urls = rows.map((r) => r.url);
    await page.evaluate(async (list) => {
        const c = window.dashboardInstance.config;
        const b = (window.dashboardInstance.allBookmarks || []).filter((x) => list.includes(x.url));
        await c.bulkPin(b, true);
    }, urls);
    // Renamed elsewhere while the undo toast is up.
    await api(page, 'PATCH', '/api/bookmarks', { page: 1, updates: [{ url: urls[0], fields: { name: 'Renamed meanwhile' } }] });

    await page.locator('.app-notification', { hasText: 'Pins updated' }).locator('.app-notification-action').click();
    await expect.poll(async () => page.evaluate(async (list) => {
        const all = await (await fetch('/api/bookmarks?page=1', { cache: 'no-store' })).json();
        return all.filter((b) => list.includes(b.url)).map((b) => `${b.name}|${!!b.pinned}`).sort();
    }, urls)).toEqual(['RW pin B|false', 'Renamed meanwhile|false'].sort());
});

test('undoing a delete takes the entry back out of the trash', async ({ page }) => {
    await openBookmarks(page);
    const [a] = await seed(page, 'rw-trash', [{ name: 'RW trash A', pageId: 1 }]);
    await page.evaluate(async (url) => {
        const c = window.dashboardInstance.config;
        c.confirmAction = async () => true;
        const b = (window.dashboardInstance.allBookmarks || []).find((x) => x.url === url);
        await c.deleteBookmarkByKey(c.bookmarkKey(b));
    }, a.url);
    await page.locator('.app-notification', { hasText: 'Bookmark deleted' }).locator('.app-notification-action').click();
    await expect.poll(async () => (await pageUrls(page, 1)).includes(a.url)).toBe(true);
    const inTrash = await page.evaluate(async (url) => {
        const data = await (await fetch('/api/trash', { cache: 'no-store' })).json();
        return (data.items || []).some((i) => i.bookmark?.url === url);
    }, a.url);
    expect(inTrash).toBe(false);
});

test('renaming a tag touches only rows with it, and the toast takes it back', async ({ page }) => {
    await openBookmarks(page);
    const tag = `rwtag${Date.now()}`;
    const [a, b] = await seed(page, 'rw-tag', [
        { name: 'RW tag A', pageId: 1, tags: [tag, 'keep'] },
        { name: 'RW tag B', pageId: 1 },
    ]);
    await page.evaluate(async ({ from }) => {
        await window.dashboardInstance.config.rewriteTag(from, `${from}new`);
    }, { from: tag });
    const tagsOf = (url) => page.evaluate(async (u) => {
        const all = await (await fetch('/api/bookmarks?page=1', { cache: 'no-store' })).json();
        return (all.find((x) => x.url === u) || {}).tags || [];
    }, url);
    expect((await tagsOf(a.url)).sort()).toEqual(['keep', `${tag}new`].sort());
    expect(await tagsOf(b.url)).toEqual([]);

    await page.locator('.app-notification', { hasText: 'Tag renamed' }).locator('.app-notification-action').click();
    await expect.poll(async () => (await tagsOf(a.url)).sort()).toEqual(['keep', tag].sort());
});

test('duplicating a page copies its bookmarks, shortcuts and all', async ({ page }) => {
    await openBookmarks(page);
    const pid = await page.evaluate(() => Number(window.dashboardInstance.pages[0].id));
    const key = String.fromCharCode(65 + Math.floor(Math.random() * 20));
    const shortcutOwner = await page.evaluate(async (k) => {
        const all = await (await fetch('/api/bookmarks?all=true', { cache: 'no-store' })).json();
        return all.some((b) => String(b.shortcut || '').toUpperCase() === k);
    }, key);
    const [a] = await seed(page, 'rw-dup', [{ name: 'RW dup A', pageId: pid, shortcut: shortcutOwner ? '' : key }]);
    const before = await page.evaluate(() => window.dashboardInstance.pages.map((p) => p.id));
    await page.evaluate(async (id) => {
        const c = window.dashboardInstance.config;
        c.confirmAction = async () => true;
        await c.duplicatePage(id);
    }, pid);
    const added = await page.evaluate((prev) => window.dashboardInstance.pages.map((p) => p.id)
        .filter((id) => !prev.includes(id)), before);
    expect(added.length).toBe(1);
    expect(await pageUrls(page, added[0])).toContain(a.url);
    await api(page, 'DELETE', `/api/pages/${added[0]}`);
});

// A category carried onto another page is made there under its name, not
// its id: the lookup ran on the target, where it was not yet.
test('moving into a category from another page keeps its name', async ({ page }) => {
    await openBookmarks(page);
    await page.evaluate(() => window.dashboardInstance.config.addPage());
    await page.waitForFunction(() => window.dashboardInstance.pages.length > 1, null, { timeout: 15_000 });
    const pages = await page.evaluate(() => (window.dashboardInstance.pages || []).map((p) => p.id));
    const from = pages[0];
    const to = pages[pages.length - 1];
    const catId = `cat-named-${Date.now()}`;
    const cats = await page.evaluate(async (p) => (await (await fetch(`/api/categories?page=${p}`)).json()), from);
    await api(page, 'POST', `/api/categories?page=${from}`, [...cats, { id: catId, name: 'Named Cat' }]);
    const [a] = await seed(page, 'rw-catname', [{ name: 'RW cat', pageId: from, category: catId }]);
    const rows = (await picked(page, [a.url])).filter((b) => Number(b.pageId) === Number(from));
    await page.evaluate(async ({ rows, to, catId }) => {
        await window.dashboardInstance.config.bulkMove(rows, { pageId: String(to), category: catId });
    }, { rows, to, catId });
    const onTarget = await page.evaluate(async (p) => (await (await fetch(`/api/categories?page=${p}`)).json()), to);
    expect(onTarget.find((c) => c.id === catId)?.name).toBe('Named Cat');
    await api(page, 'DELETE', `/api/pages/${to}`);
});

// The CSV's Category column is read back as a name on import, so it has to
// hold the name, not the stored id.
test('the CSV export writes category names', async ({ page }) => {
    await openBookmarks(page);
    const from = await page.evaluate(() => window.dashboardInstance.pages[0].id);
    const catId = `cat-csv-${Date.now()}`;
    const cats = await page.evaluate(async (p) => (await (await fetch(`/api/categories?page=${p}`)).json()), from);
    await api(page, 'POST', `/api/categories?page=${from}`, [...cats, { id: catId, name: 'Csv Named' }]);
    const [a] = await seed(page, 'rw-csv', [{ name: 'RW csv', pageId: from, category: catId }]);
    const rows = await picked(page, [a.url]);
    const csv = await page.evaluate(async (rows) => {
        const config = window.dashboardInstance.config;
        let text = '';
        const original = config.triggerDownload.bind(config);
        config.triggerDownload = (blob) => { text = blob; };
        try {
            await config.bulkExportCsv(rows);
        } finally {
            config.triggerDownload = original;
        }
        return text.text();
    }, rows);
    expect(csv).toContain('"Csv Named"');
    expect(csv).not.toContain(catId);
});

// A deleted page's id waits in the trash; a new page must not take it, or the
// restore fails for good.
test('a new page does not reuse the id of a page in the trash', async ({ page }) => {
    await openBookmarks(page);
    await page.evaluate(() => window.dashboardInstance.config.addPage());
    await page.waitForFunction(() => window.dashboardInstance.pages.length > 1, null, { timeout: 15_000 });
    const trashedId = await page.evaluate(() => Math.max(...window.dashboardInstance.pages.map((p) => Number(p.id)).filter((id) => id < 999999)));
    await api(page, 'DELETE', `/api/pages/${trashedId}`);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        d.pages = await (await fetch('/api/pages')).json();
        await d.config.addPage();
    });
    const ids = await page.evaluate(() => window.dashboardInstance.pages.map((p) => Number(p.id)));
    expect(ids).not.toContain(trashedId);
    expect(Math.max(...ids.filter((id) => id < 999999))).toBe(trashedId + 1);
    await api(page, 'DELETE', `/api/pages/${trashedId + 1}`);
});

// A category list that arrives after the picker moved on was shown, and then
// saved, under the page picked since.
test('the category editor ignores a list for a page it has left', async ({ page }) => {
    await openBookmarks(page);
    await page.evaluate(() => window.dashboardInstance.config.addPage());
    await page.waitForFunction(() => window.dashboardInstance.pages.length > 1, null, { timeout: 15_000 });
    const [a, b] = await page.evaluate(() => {
        const ids = window.dashboardInstance.pages.map((p) => Number(p.id)).filter((id) => id < 999999);
        return [ids[0], ids[ids.length - 1]];
    });
    const marker = `cat-slow-${Date.now()}`;
    const cats = await page.evaluate(async (p) => (await (await fetch(`/api/categories?page=${p}`)).json()), a);
    await api(page, 'POST', `/api/categories?page=${a}`, [...cats, { id: marker, name: 'Only on A' }]);
    await page.route(`**/api/categories?page=${a}`, async (route) => {
        await new Promise((r) => setTimeout(r, 600));
        return route.continue();
    });
    const shown = await page.evaluate(async ({ a, b }) => {
        const d = window.dashboardInstance;
        const c = d.config.instance || d.config._module || d.config;
        c._catPageId = a;
        c._categories = null;
        const slow = c.loadCategoriesEditor();
        await new Promise((r) => setTimeout(r, 100));
        c._catPageId = b;
        c._categories = null;
        await c.loadCategoriesEditor();
        await slow;
        return { page: c._catPageId, ids: (c._categories || []).map((x) => x.id) };
    }, { a, b });
    expect(shown.page).toBe(b);
    expect(shown.ids).not.toContain(marker);
    await api(page, 'DELETE', `/api/pages/${b}`);
});

// Two quick settings saves could land in either order; the older snapshot
// landing last put the first change back and dropped the second.
test('settings saves land in the order they were made', async ({ page }) => {
    await openBookmarks(page);
    let first = true;
    await page.route('**/api/settings', async (route) => {
        if (route.request().method() === 'POST' && first) {
            first = false;
            await new Promise((r) => setTimeout(r, 700));
        }
        return route.continue();
    });
    const before = await page.evaluate(() => Boolean(window.dashboardInstance.settings.showCheatSheetButton));
    await page.evaluate(async (start) => {
        const d = window.dashboardInstance;
        const c = d.config.instance || d.config._module || d.config;
        d.settings.showCheatSheetButton = !start;
        const one = c.saveSettingsWithFeedback();
        await new Promise((r) => setTimeout(r, 50));
        d.settings.showCheatSheetButton = start;
        const two = c.saveSettingsWithFeedback();
        await Promise.all([one, two]);
    }, before);
    const stored = await page.evaluate(async () => Boolean((await (await fetch('/api/settings')).json()).showCheatSheetButton));
    expect(stored).toBe(before);
});

// One page refused and the toast still said every bookmark was done.
test('a bulk edit a page refused does not claim success, and undoes the rest', async ({ page }) => {
    await openBookmarks(page);
    await page.evaluate(() => window.dashboardInstance.config.addPage());
    await page.waitForFunction(() => window.dashboardInstance.pages.length > 1, null, { timeout: 15_000 });
    const other = await page.evaluate(() => Math.max(...window.dashboardInstance.pages.map((p) => Number(p.id)).filter((id) => id < 999999)));
    const rows = await seed(page, 'rw-part', [{ name: 'Part A', pageId: 1 }, { name: 'Part B', pageId: other }]);
    await page.route('**/api/bookmarks', async (route) => {
        const req = route.request();
        if (req.method() === 'PATCH' && req.postDataJSON().page === other) return route.fulfill({ status: 500, body: 'no' });
        return route.continue();
    });
    const toasts = await page.evaluate(async (urls) => {
        const d = window.dashboardInstance;
        const c = d.config;
        const seen = [];
        c.notify = (message, type, options = {}) => seen.push({ type, undo: options.undoCallback });
        const wanted = () => d.allBookmarks.filter((b) => urls.includes(b.url));
        await c.bulkPin(wanted(), true);
        const pinned = () => wanted().map((b) => b.pinned === true);
        const after = pinned();
        const types = seen.map((s) => s.type);
        await seen[0].undo();
        return { types, after, undone: pinned() };
    }, rows.map((r) => r.url));
    expect(toasts.types).toEqual(['error']);
    expect(toasts.after.filter(Boolean)).toHaveLength(1);
    expect(toasts.undone).toEqual([false, false]);
    await page.unroute('**/api/bookmarks');
    await api(page, 'DELETE', `/api/pages/${other}`);
});

// Category ids are made up (cat-…): the list sorted and searched on them, and
// one failed read left them on screen as names.
test('category names sort and search the list, and a failed read is asked again', async ({ page }) => {
    await openBookmarks(page);
    const cats = await page.evaluate(async () => (await (await fetch('/api/categories?page=1')).json()));
    await api(page, 'POST', '/api/categories?page=1', [...cats, { id: 'cat-r3-1', name: 'Zoo r3' }, { id: 'cat-r3-2', name: 'Apps r3' }]);
    const [zoo, apps] = await seed(page, 'rw-cat', [
        { name: 'One', pageId: 1, category: 'cat-r3-1' }, { name: 'Two', pageId: 1, category: 'cat-r3-2' },
    ]);
    let fail = true;
    await page.route('**/api/categories?page=1', (route) => (fail ? route.fulfill({ status: 503, body: '' }) : route.continue()));
    const look = () => page.evaluate(async (urls) => {
        const d = window.dashboardInstance;
        const c = d.config;
        const list = () => c.visibleBookmarks().map((b) => b.url).filter((u) => urls.includes(u));
        c.bmGroup = '';
        c.bmSort = 'category';
        c.bmQuery = '';
        const old = list();
        await c.loadMissingBookmarkCategories();
        // No repaint in between: the names alone must renew the list.
        const sorted = list();
        c.bmQuery = 'apps r3';
        const found = list();
        c.bmQuery = '';
        return { old, sorted, found, cached: c._bmCategoriesCache.has('1') };
    }, [zoo.url, apps.url]);
    await page.evaluate(() => {
        const d = window.dashboardInstance;
        d.categories = [];
        d.config.invalidateBookmarkCategoriesCache(1);
    });
    const failed = await look();
    expect(failed.cached).toBe(false);
    expect(failed.sorted).toEqual([zoo.url, apps.url]);
    fail = false;
    const read = await look();
    expect(read.old, 'the ids stand in until then').toEqual([zoo.url, apps.url]);
    expect(read.sorted).toEqual([apps.url, zoo.url]);
    expect(read.found).toEqual([apps.url]);
    await page.unroute('**/api/categories?page=1');
    await api(page, 'POST', '/api/categories?page=1', cats);
});

test('the check filter is in the address, and a link without it clears it', async ({ page }) => {
    await openBookmarks(page);
    const out = await page.evaluate(() => {
        const c = window.dashboardInstance.config;
        c.bmCheckFilter = 'tls';
        const query = c.bookmarksFilterQuery();
        const moved = c.applyBookmarksFiltersFromHash('#config/bookmarks?health=broken');
        const cleared = c.bmCheckFilter;
        c.applyBookmarksFiltersFromHash(`#config/bookmarks${query}`);
        return { query, moved, cleared, back: c.bmCheckFilter };
    });
    expect(out.query).toContain('check=tls');
    expect(out).toMatchObject({ moved: true, cleared: '', back: 'tls' });
});

// A featured card stays behind when its row changes category; the undo of the
// bulk move has to bring it back.
test('undoing a bulk category change puts the featured card back', async ({ page }) => {
    await openBookmarks(page);
    const stamp = Date.now();
    const cats = await page.evaluate(async () => (await (await fetch('/api/categories?page=1')).json()));
    await api(page, 'POST', '/api/categories?page=1', [...cats, { id: `cat-fa-${stamp}`, name: 'Fa' }, { id: `cat-fb-${stamp}`, name: 'Fb' }]);
    const [a] = await seed(page, 'rw-feat', [{ name: 'RW feat', pageId: 1, category: `cat-fa-${stamp}` }]);
    await api(page, 'PATCH', '/api/bookmarks', { page: 1, updates: [{ url: a.url, fields: { featured: true } }] });
    await page.evaluate(() => window.dashboardInstance.config.refreshBookmarksAfterWrite({ silent: true }));
    const stored = () => page.evaluate(async (url) => {
        const row = (await (await fetch('/api/bookmarks?page=1', { cache: 'no-store' })).json()).find((b) => b.url === url);
        return [row.category, Boolean(row.featured)];
    }, a.url);
    expect(await stored()).toEqual([`cat-fa-${stamp}`, true]);
    await page.evaluate(async ({ rows, to }) => {
        const c = window.dashboardInstance.config;
        const mutate = c.mutateSelected.bind(c);
        c.mutateSelected = async (...args) => (window.__undo = await mutate(...args));
        try { await c.bulkMove(rows, { category: to }); } finally { delete c.mutateSelected; }
    }, { rows: await picked(page, [a.url]), to: `cat-fb-${stamp}` });
    expect(await stored()).toEqual([`cat-fb-${stamp}`, false]);
    await page.evaluate(() => window.dashboardInstance.config.bulkUndo(window.__undo, 'x', 'x', 'x', 'x')());
    expect(await stored()).toEqual([`cat-fa-${stamp}`, true]);
});
