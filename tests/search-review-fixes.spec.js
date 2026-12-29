// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/** Small search and palette bugs from a review, each driven by the keys a reader presses. */
async function openDashboard(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?.searchComponent != null, null, { timeout: 20_000 });
}

const sc = (page, fn, arg) => page.evaluate(`(${fn})(window.dashboardInstance.searchComponent, ${JSON.stringify(arg ?? null)})`);
const query = (page) => sc(page, (s) => s.currentQuery);
const names = (page) => sc(page, (s) => s.searchMatches.map((m) => m.bookmark?.name).filter(Boolean));

async function paste(page, text) {
    await page.evaluate((value) => {
        const data = new DataTransfer();
        data.setData('text/plain', value);
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
}

/** Replaces what search knows with these bookmarks; `opened` collects what opens. */
async function seedSearch(page, bookmarks) {
    await sc(page, (s, list) => {
        const here = Number(window.dashboardInstance.currentPageId);
        const all = list.map((b) => ({ url: `https://${b.name.toLowerCase()}.example.test`, tags: [], category: '', ...b, pageId: b.other ? 999 : here }));
        const current = all.filter((b) => b.pageId === here);
        s.updateData(all, current, all, { ...s.settings, shortcutOpenMode: 'instant', interleaveMode: false }, null, [],
            [{ id: here, name: 'Here' }, { id: 999, name: 'Other' }]);
        window.__opened = [];
        s.openBookmark = (b) => { window.__opened.push(b.name); };
    }, bookmarks);
}

test('a pasted word does not open a shortcut inside it, nor do the keys after it; typing one still does', async ({ page }) => {
    await openDashboard(page);
    await seedSearch(page, [{ name: 'Inbox app', url: 'https://in.example.test', shortcut: 'IN' }, { name: 'Voice', shortcut: 'INVX' }]);
    await sc(page, (s) => { s.shortcuts.delete('invx'); });
    await sc(page, (s) => { s.openSearchInterface(); });
    await expect(page.locator('#shortcut-search.show')).toBeVisible();
    await paste(page, 'invoice');
    expect(await query(page)).toBe('invoice');
    await page.keyboard.press('Escape');

    await sc(page, (s) => { s.openSearchInterface(); });
    await paste(page, 'i');
    await page.keyboard.type('n');
    expect(await query(page)).toBe('in');
    expect(await page.evaluate(() => window.__opened)).toEqual([]);
    await page.keyboard.press('Escape');

    await sc(page, (s) => { s.openSearchInterface(); });
    await page.keyboard.type('in');
    await expect.poll(() => page.evaluate(() => window.__opened)).toEqual(['Inbox app']);
});

test('switching to name search selects the first bookmark, not the group heading', async ({ page }) => {
    await openDashboard(page);
    await seedSearch(page, [
        { name: 'Mail' }, { name: 'Hotmail' }, { name: 'Webmail Server' }, { name: 'Zed', url: 'https://mail.example.test/zed' },
    ]);
    await sc(page, (s) => { s.openSearchInterface(); });
    await page.keyboard.type('mail');
    // The search has settled: a pending redraw would choose the row again.
    await expect.poll(() => sc(page, (s) => s.selectableMatches.some((m) => m.bookmark?.name === 'Mail') && !s._debounceTimer)).toBe(true);
    await page.keyboard.press('/');
    await expect.poll(() => query(page)).toBe('/mail');
    await expect.poll(() => names(page)).toContain('Mail');
    expect(await sc(page, (s) => s.selectableMatches[0]?.type)).toBe('command-group-header');
    expect(await sc(page, (s) => s.selectableMatches[s.selectedMatchIndex]?.bookmark?.name)).toBe('Mail');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => window.__opened)).toEqual(['Mail']);
});

test('Enter after a name opens the best bookmark, with the filters under it; a shortcut still comes first', async ({ page }) => {
    await openDashboard(page);
    await seedSearch(page, [
        { name: 'Compose docker files', tags: ['docker'] }, { name: 'Docker Hub', tags: ['docker'] },
        { name: 'Contacts' }, { name: 'Dozzle', shortcut: 'DZ' }, { name: 'DZ notes', tags: ['dzine'] },
    ]);
    const type = async (text) => {
        await page.evaluate(() => { window.__opened = []; });
        await sc(page, (s) => { s.openSearchInterface(); });
        await page.keyboard.type(text);
        await expect.poll(() => sc(page, (s) => `${s.currentQuery}${s._debounceTimer ? '...' : ''}`)).toBe(text);
    };
    await type('dock');
    const types = await sc(page, (s) => s.searchMatches.map((m) => m.groupId === 'inline_filters' ? 'filters' : (m.bookmark ? 'bookmark' : m.type)));
    expect(types.indexOf('filters'), JSON.stringify(types)).toBeGreaterThan(types.lastIndexOf('bookmark'));
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__opened)).toEqual(['Docker Hub']);

    await page.keyboard.press('Escape');
    await type('tag:dock');
    expect(await sc(page, (s) => s.selectableMatches[0]?.groupId)).toBe('inline_filters');
    await page.keyboard.press('Escape');

    // "con" also starts "config": both are listed.
    await type('con');
    await expect.poll(() => names(page)).toContain('Contacts');
    await page.keyboard.press('Escape');

    // The shortcut you typed leads, also where a tag starts with it.
    await sc(page, (s) => { s.settings.shortcutOpenMode = 'enter'; });
    await type('dz');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__opened)).toEqual(['Dozzle']);
});

test('filters see each page\'s own copy of an address, and category: knows the other page\'s names', async ({ page }) => {
    await openDashboard(page);
    let asked = 0;
    await page.route('**/api/categories?page=999', (route) => {
        asked += 1;
        return route.fulfill({ json: [{ id: 'cat_zz9', name: 'Work stuff' }] });
    });
    const url = 'https://docs.example.test';
    await seedSearch(page, [
        { name: 'Docs home', url, tags: ['home'] },
        { name: 'Docs work', url, tags: ['work'], category: 'cat_zz9', other: true },
    ]);
    const type = async (text) => {
        await page.keyboard.press('Escape');
        await sc(page, (s) => { s.openSearchInterface(); });
        await page.keyboard.type(text);
    };
    await type('tag:work');
    await expect.poll(() => names(page)).toEqual(['Docs work']);
    await type('page:999');
    await expect.poll(() => names(page)).toEqual(['Docs work']);
    await type('page:current');
    await expect.poll(() => names(page)).toEqual(['Docs home']);
    expect(asked, 'the categories were read before a category: filter asked').toBe(0);

    await type('category:');
    await expect(page.locator('#search-matches')).toContainText('Work stuff');
    await expect(page.locator('#search-matches')).not.toContainText('cat_zz9');
    await type('category:work');
    await expect.poll(() => names(page)).toEqual(['Docs work']);
});

test(':category jumps from a row and stays there', async ({ page }) => {
    await openDashboard(page);
    // A category whose first row is not the one the cursor starts on.
    const target = await page.evaluate(() => {
        const nav = window.dashboardInstance.keyboardNavigation;
        nav.updateNavigableElements();
        nav.focusRowAfterOverlay(0);
        const start = nav.navigableElements[0].closest('.category');
        const cat = [...document.querySelectorAll('.category[data-category-id]')].find((el) => el !== start
            && el.getAttribute('data-collapsed') !== 'true' && el.querySelector('.bookmark-link[data-bookmark-index]'));
        return cat ? { id: cat.getAttribute('data-category-id'), name: cat.querySelector('.category-title-name')?.textContent.trim() } : null;
    });
    expect(target, 'the seed has only one category').toBeTruthy();
    await page.keyboard.press(':');
    await expect(page.locator('#shortcut-search.show')).toBeVisible();
    await page.keyboard.type(`category ${target.name.toLowerCase()}`);
    await expect.poll(() => sc(page, (s) => (s.selectableMatches[0]?.name || '').toLowerCase())).toContain(target.name.toLowerCase());
    await page.keyboard.press('Enter');
    await expect(page.locator('#shortcut-search.show')).toHaveCount(0);
    expect(await page.evaluate(() => {
        const nav = window.dashboardInstance.keyboardNavigation;
        return nav.navigableElements[nav.currentIndex]?.closest('.category')?.getAttribute('data-category-id');
    })).toBe(target.id);
});

test(':UNPIN, as the completion fills it in, never pins', async ({ page }) => {
    await openDashboard(page);
    const writes = await sc(page, (s) => {
        const out = [];
        window.DashboardPinUntil.write = (_b, pinned) => { out.push(pinned); };
        s.commandsComponent.contextBookmark = { name: 'X', url: 'https://x.example.test', pinned: false };
        [':unpin ', ':UNPIN '].forEach((q) => s.commandsComponent.handlePinCommand([], q)[0].action());
        return out;
    });
    expect(writes).toEqual([false, false]);
});

test('a refused :glances track is not sent along later', async ({ page }) => {
    await openDashboard(page);
    const out = await sc(page, async (s) => {
        const c = s.commandsComponent;
        const cache = { names: ['ct:a', 'ct:plex', 'ct:db'], tracked: ['ct:a'] };
        c._glancesWarm = () => cache;
        const sent = [];
        const answers = [false, true];
        const save = async (body) => { sent.push(body.trackedHistory); return { navigate: false, saved: answers.shift() }; };
        const rows = (name) => c._glancesTrackRows(true, name, (label, action) => ({ action }), save, (_k, f) => f);
        await rows('plex')[0].action();
        await rows('db')[0].action();
        return sent;
    });
    expect(out).toEqual([['ct:a', 'ct:plex'], ['ct:a', 'ct:db']]);
});

test(':glances track offers nothing while the stored list could not be read', async ({ page }) => {
    await openDashboard(page);
    await page.route('**/api/glances/containers*', (route) => route.fulfill({ json: [{ name: 'plex' }] }));
    await page.route('**/api/glances/processlist*', (route) => route.fulfill({ json: [] }));
    let status = 500;
    await page.route('**/api/glances/config*', (route) => route.fulfill({ status, json: { trackedHistory: ['ct:a'] } }));
    const rows = () => sc(page, async (s) => {
        const c = s.commandsComponent;
        c._glancesNames = null;
        window.DashboardGlancesHost ||= { url: (u) => u };
        c._glancesWarm();
        while (c._glancesNames.loading) await new Promise((r) => { setTimeout(r, 20); });
        return c._glancesTrackRows(true, '', (label, action) => ({ action }), async () => ({}), (_k, f) => f).length;
    });
    expect(await rows()).toBe(0);
    status = 200;
    expect(await rows()).toBe(1);
});
