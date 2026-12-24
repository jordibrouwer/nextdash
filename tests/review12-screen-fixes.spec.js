// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady } = require('./e2e-helpers');

/** Fixes from the twelfth code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

/** The cursor on the first row, its actions replaced by a log. */
async function logRowActions(page) {
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.keyboardNavigation.currentIndex)).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => {
        const k = window.dashboardInstance.keyboardNavigation;
        window.__did = [];
        k.deleteCurrentBookmark = () => window.__did.push('delete');
        k.togglePinForCurrent = () => window.__did.push('pin');
    });
}

test('a key on a category title leaves the row the cursor came from alone', async ({ page }) => {
    await load(page);
    await logRowActions(page);
    await page.locator('#dashboard-layout .category[data-category-id]:not([data-smart-collection="true"]):not([data-widget-id]) .category-title').first().focus();
    await page.keyboard.press('p');
    await page.keyboard.press('Delete');
    expect(await page.evaluate(() => window.__did)).toEqual([]);
});

test('g p does not pin the row in hand', async ({ page }) => {
    await load(page);
    await logRowActions(page);
    await page.keyboard.press('g');
    await page.keyboard.press('p');
    expect(await page.evaluate(() => window.__did)).toEqual([]);
});

test('a row with an address the browser respells is still found', async ({ page }) => {
    await load(page);
    const found = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const k = d.keyboardNavigation;
        d.allBookmarks = [...(d.allBookmarks || []), { name: 'Elsewhere', url: 'https://Elsewhere.example', pageId: 2 }];
        const row = document.createElement('div');
        row.dataset.bookmarkUrl = 'https://Elsewhere.example';
        row.innerHTML = '<a class="bookmark-open" href="https://Elsewhere.example"><span class="bookmark-text">Elsewhere</span></a>';
        k.navigableElements = [row];
        k.currentIndex = 0;
        return k.getSelectedBookmark()?.name;
    });
    expect(found).toBe('Elsewhere');
});

test('a choice in the paste window stays out of the page behind it', async ({ page }) => {
    await load(page);
    await page.evaluate(() => {
        window.__behind = [];
        document.addEventListener('keydown', (e) => window.__behind.push(e.key));
        const d = window.dashboardInstance;
        window.__chooser = d.pasteChoice;
        window.__chooser.choose = (what) => { window.__chose = what; window.__chooser.close(); };
        window.__chooser.openChoiceModal('https://paste.example/');
    });
    await expect.poll(() => page.evaluate(() => Boolean(window.__chooser._keydownHandler))).toBe(true);
    await page.keyboard.press('2');
    expect(await page.evaluate(() => ({ chose: window.__chose, behind: window.__behind }))).toEqual({ chose: 'inbox', behind: [] });
});

test('a block carried sideways is no swipe', async ({ page }) => {
    await load(page);
    const blocked = await page.evaluate(() => {
        const s = window.dashboardInstance.swipeNavigation;
        const before = s.shouldBlockSwipeNavigation();
        document.body.classList.add('is-moving-block');
        const during = s.shouldBlockSwipeNavigation();
        document.body.classList.remove('is-moving-block');
        return { before, during };
    });
    expect(blocked).toEqual({ before: false, during: true });
});

test('an edit that keeps the address key still makes the page copy stale', async ({ page }) => {
    await load(page);
    const stale = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const data = d.data;
        const row = { name: 'NAS', url: 'http://nas.lan/#/dash/1', pageId: 9 };
        const check = (now) => {
            d.allBookmarks = [{ ...row, ...now }];
            return data.isPageBookmarksStale(9, [row]);
        };
        return {
            hash: check({ url: 'http://nas.lan/#/dash/2' }),
            letter: check({ iconMode: 'letter' }),
            monitor: check({ monitor: true }),
            empties: check({ monitor: false, monitorIntervalMinutes: 0, expectText: '', healthIgnored: [] }),
        };
    });
    expect(stale).toEqual({ hash: true, letter: true, monitor: true, empties: false });
});

test('the Bookmarks view opened while Config still saves stays', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    const view = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.config.openConfigView('behavior');
        const cfg = d.config.instance || d.config;
        let done;
        cfg._settingsSavePromise = new Promise((r) => { done = r; });
        cfg.closeConfigView();
        await cfg.openLibraryView();
        done();
        await new Promise((r) => setTimeout(r, 50));
        cfg._settingsSavePromise = null;
        return d.activeView;
    });
    expect(view).toBe('library');
});

test('a Glances status that arrives after the switch to another host is dropped', async ({ page }) => {
    await load(page);
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route('**/api/glances/status**', async (route) => {
        const nas = route.request().url().includes('nas');
        if (!nas) await held;
        await route.fulfill({ json: { configured: true, paused: !nas, hosts: [{ id: 'main', name: 'Main' }, { id: 'nas', name: 'NAS' }] } });
    });
    const run = page.evaluate(async () => {
        const Host = window.DashboardGlancesHost;
        const status = new window.DashboardGlancesStatus({});
        Host.set('main');
        const late = status.refresh();
        Host.set('nas');
        await status.refresh();
        window.__switched = true;
        await late;
        const paused = status.paused;
        Host.set('');
        return paused;
    });
    await page.waitForFunction(() => window.__switched === true);
    release();
    expect(await run).toBe(false);
});

test.describe('Config', () => {
    async function open(page, section, prop, tab) {
        await load(page);
        await waitForConfigReady(page);
        await page.evaluate(async ([s, p, t]) => {
            const d = window.dashboardInstance;
            window.__cfg = d.config.instance || d.config;
            if (p) window.__cfg[p] = t;
            await d.config.openConfigView(s);
        }, [section, prop, tab]);
    }

    test('a repaint that comes after leaving is not drawn over the grid', async ({ page }) => {
        await open(page, 'structure');
        const drawn = await page.evaluate(() => {
            const cfg = window.__cfg;
            cfg.closeConfigView();
            let n = 0;
            const render = cfg.render;
            cfg.render = () => { n += 1; };
            cfg.repaintPtBody();
            cfg.repaintFindersBody();
            cfg.repaintBookmarkTagsBody();
            cfg.render = render;
            return n;
        });
        expect(drawn).toBe(0);
    });

    test('a finder saved in Config works in this tab', async ({ page }) => {
        await page.route('**/api/finders', (route) => (route.request().method() === 'POST'
            ? route.fulfill({ json: { rev: 'r2' } }) : route.fallback()));
        await open(page, 'finders');
        const names = await page.evaluate(async () => {
            const cfg = window.__cfg;
            cfg.addFindersMadeElsewhere = async () => {};
            cfg._findersLoadFailed = false;
            cfg._finders = [{ name: 'Kagi', searchUrl: 'https://kagi.example/?q=%s', shortcut: 'K' }];
            await cfg.saveFindersNow();
            return window.dashboardInstance.finders.map((f) => f.name);
        });
        expect(names).toEqual(['Kagi']);
    });

    test('the buttons of Notifications & tips work after a setting was saved', async ({ page }) => {
        await open(page, 'behavior', 'behaviorTab', 'notices');
        const asked = await page.evaluate(() => {
            const cfg = window.__cfg;
            let n = 0;
            cfg.openWhatsNew = async () => { n += 1; };
            cfg.repaintActiveControlPanels();
            document.querySelector('[data-behavior-action="whats-new"]')?.click();
            return n;
        });
        expect(asked).toBe(1);
    });

    test('the tag list is read again on the next visit, and a failed read says so', async ({ page }) => {
        let answer = { json: [{ name: 'A', url: 'https://a.example', pageId: 1, tags: ['one'] }] };
        await page.route('**/api/bookmarks?all=true', (route) => route.fulfill(answer));
        await open(page, 'bookmarks');
        const tab = (t) => page.locator(`[data-bm-tab="${t}"]`).click();
        await tab('tags');
        await expect(page.locator('[data-tag-row="one"]')).toBeVisible();
        await tab('view');
        answer = { json: [{ name: 'A', url: 'https://a.example', pageId: 1, tags: ['one', 'two'] }] };
        await tab('tags');
        await expect(page.locator('[data-tag-row="two"]')).toBeVisible();
        await tab('view');
        answer = { status: 500, body: '' };
        await page.evaluate(() => { window.__cfg._tagList = null; });
        await tab('tags');
        await expect(page.locator('#config-bm-body .config-panel-empty')).toContainText('could not be loaded');
    });

    test('a collection field being filled in survives a save, and is no setting', async ({ page }) => {
        await open(page, 'structure', 'ptTab', 'collections');
        const seen = await page.evaluate(() => {
            const cfg = window.__cfg;
            const field = document.querySelector('#config-pt-body input[type="number"][data-collection-field], #config-pt-body input[type="text"][data-collection-field]');
            field.focus();
            field.value = '7';
            const name = field.getAttribute('data-collection-field');
            cfg.repaintActiveControlPanels();
            const kept = document.activeElement?.getAttribute('data-collection-field') === name && document.activeElement.value === '7';
            const set = [];
            const setBehavior = cfg.setBehavior;
            cfg.setBehavior = async (f) => { set.push(f); };
            const host = document.createElement('div');
            host.innerHTML = '<input type="text" data-collection-field="name">';
            cfg.bindControlPanels(host, 'collection');
            host.firstChild.dispatchEvent(new Event('change'));
            cfg.setBehavior = setBehavior;
            document.activeElement.value = document.activeElement.defaultValue;
            return { kept, set };
        });
        expect(seen).toEqual({ kept: true, set: [] });
    });

    test('two quick clicks on Add page make two pages', async ({ page }) => {
        await open(page, 'structure', 'ptTab', 'pages');
        const ids = await page.evaluate(async () => {
            const cfg = window.__cfg;
            const d = window.dashboardInstance;
            const was = d.pages;
            d.pages = [{ id: 1, name: 'main' }];
            const refresh = cfg.refreshPagesInPlace;
            const save = cfg.savePages;
            cfg.refreshPagesInPlace = () => new Promise((r) => setTimeout(r, 20));
            cfg.savePages = async () => true;
            await Promise.all([cfg.addPage(), cfg.addPage()]);
            const made = d.pages.map((p) => p.id);
            Object.assign(cfg, { refreshPagesInPlace: refresh, savePages: save });
            d.pages = was;
            return made;
        });
        expect(new Set(ids).size).toBe(3);
    });
});
