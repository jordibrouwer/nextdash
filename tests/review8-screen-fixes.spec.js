// @ts-check
const { test, expect } = require('./fixtures');
const { mockDocker } = require('./helpers/docker-mock');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady } = require('./e2e-helpers');

/** Fixes from the eighth code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

test('a colour change from another tab never leaves an empty document to post', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    const posted = [];
    await page.route('**/api/colors', async (route) => {
        if (route.request().method() === 'POST') {
            posted.push(route.request().postDataJSON());
            return route.fulfill({ contentType: 'application/json', body: '{}' });
        }
        await new Promise((r) => { setTimeout(r, 400); });
        return route.continue();
    });
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const cfg = d.config.instance || d.config;
        await cfg.loadColorsData();
        const refresh = d.configSync.refreshAfterConfigSettingsUpdate({});
        for (let i = 0; i < 60; i += 1) {
            await new Promise((r) => { setTimeout(r, 25); });
            await cfg.saveColorsData();
            if (i > 4) break;
        }
        await refresh;
        await cfg.saveColorsData();
    });
    expect(posted.length).toBeGreaterThan(0);
    posted.forEach((body) => expect(Object.keys(body.builtIn || {}).length).toBeGreaterThan(5));
});

test('Save as theme refuses while the colours could not be read', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    await page.keyboard.press('Shift+A');
    await expect(page.locator('[data-look-studio]')).toBeVisible({ timeout: 15_000 });
    const out = await page.evaluate(async () => {
        const cfg = await window.dashboardInstance.config.load();
        const sent = [];
        cfg.writeFetch = async (url) => { sent.push(url); return new Response('{}'); };
        cfg._colorsData = { light: {}, dark: {}, builtIn: {}, custom: {}, _unloaded: true };
        cfg._lookStudio = { colorsBefore: { light: {}, dark: {}, builtIn: {}, custom: {}, _unloaded: true } };
        const id = await cfg.saveCurrentAsTheme({ name: 'X', withLook: false, withPair: false });
        return { id, sent };
    });
    expect(out).toEqual({ id: null, sent: [] });
});

test('selecting a category leaves the rows behind "+N more" alone', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const multi = d.multiSelect;
        const list = [...document.querySelectorAll('.bookmarks-list')]
            .find((l) => l.closest('.category')?.getAttribute('data-collapsed') !== 'true'
                && l.querySelectorAll('.bookmark-link[data-bookmark-index]').length >= 3);
        const rows = [...list.querySelectorAll('.bookmark-link[data-bookmark-index]')];
        const hidden = rows[rows.length - 1];
        // Every copy of it: one in a collection may still be on screen.
        multi.rows().filter((r) => multi.keyForRow(r) === multi.keyForRow(hidden)).forEach((r) => r.classList.add('is-overflow-hidden'));
        multi.selectCategory(rows[0]);
        const inCategory = [multi.has(multi.keyForRow(rows[0])), multi.has(multi.keyForRow(hidden))];
        multi.clear();
        multi.selectAllVisible();
        return [...inCategory, multi.has(multi.keyForRow(hidden))];
    });
    expect(out).toEqual([true, false, false]);
});

test('a note being written is saved when another page is opened with Back', async ({ page }) => {
    await load(page);
    const order = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const box = document.createElement('div');
        document.getElementById('dashboard-layout').appendChild(box);
        const log = [];
        d.renderCore.saveWidgetPatch = (_id, patch) => { log.push([patch.config.text, Number(d.currentPageId)]); return Promise.resolve(true); };
        window.DashboardWidgets.notes(box, { id: 'n1', type: 'notes', config: { text: 'old' } }, d);
        box.querySelector('.dashboard-widget-note-edit').click();
        const area = box.querySelector('textarea');
        area.focus();
        area.value = 'just typed';
        const from = Number(d.currentPageId);
        d.data._applyLoadedPageData = () => { log.push('page'); };
        void d.loadPageBookmarks(from + 1).catch(() => {});
        return { log: log.slice(), from };
    });
    expect(order.log).toEqual([['just typed', order.from]]);
});

test('hiding a stack leaves the timer of its members running', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    const parked = await page.evaluate(async () => {
        const cfg = window.dashboardInstance.config.instance || window.dashboardInstance.config;
        await window.dashboardInstance.config.openConfigView?.('widgets');
        const got = [];
        window.DashboardWidgetTimer.park = (ids) => got.push(...ids);
        cfg._widgetPageId = -1;
        cfg._widgetBlocks = [
            { isWidget: true, id: 'stack', type: 'stack', config: { enabled: false, members: ['t1'] } },
            { isWidget: true, id: 't1', type: 'timer', config: {} },
        ];
        await cfg.refreshDashboardBlocks();
        return got;
    });
    expect(parked).toEqual(['stack']);
});

test('a theme of this browser that became a pair or is gone still has colours', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(() => {
        const U = window.ThemeUtils;
        U.setCustomThemeIds(['theme-a-dark', 'theme-a-light', 'theme-b']);
        localStorage.setItem('deviceSpecificSettings', 'true');
        const pick = (theme) => {
            localStorage.setItem('dashboardSettings', JSON.stringify({ theme, autoDarkMode: false }));
            return window.ThemeLoader.getTheme();
        };
        const got = [pick('theme-a'), pick('theme-b'), pick('theme-gone')];
        localStorage.removeItem('deviceSpecificSettings');
        localStorage.removeItem('dashboardSettings');
        return got;
    });
    expect(out.slice(0, 2)).toEqual(['theme-a-dark', 'theme-b']);
    expect(out[2]).not.toContain('theme-');
});

test('copying an address works without the clipboard API, and says nothing when it did not', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
        const d = window.dashboardInstance;
        const nav = d.keyboardNavigation;
        nav.updateNavigableElements?.();
        nav.currentIndex = 0;
        const said = [];
        d.showNotification = (msg, tone) => said.push(tone);
        let works = true;
        document.execCommand = () => works;
        nav.copyUrlForCurrent();
        const first = said.length;
        works = false;
        nav.copyUrlForCurrent();
        return [first, said.length];
    });
    expect(out).toEqual([1, 1]);
});

test('Tab on the last row leaves the grid', async ({ page }) => {
    await load(page);
    await page.evaluate(() => {
        const nav = window.dashboardInstance.keyboardNavigation;
        nav.updateNavigableElements?.();
        const last = nav.navigableElements.length - 1;
        nav.currentIndex = last;
        nav.highlightCurrentElement({ keyboardNav: true });
        nav.navigableElements[last].querySelector('a.bookmark-open')?.focus();
    });
    await page.keyboard.press('Tab');
    const back = await page.evaluate(() => {
        const nav = window.dashboardInstance.keyboardNavigation;
        const last = nav.navigableElements[nav.navigableElements.length - 1];
        const at = document.activeElement;
        // Anywhere before the last row is the walk starting over.
        return at !== document.body && Boolean(last.compareDocumentPosition(at) & Node.DOCUMENT_POSITION_PRECEDING);
    });
    expect(back).toBe(false);
});

test('a chosen album outlives a list that could not be read', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    const out = await page.evaluate(async () => {
        await window.dashboardInstance.config.openConfigView?.('widgets');
        const services = (window.dashboardInstance.config.instance || window.dashboardInstance.config).constructor.MEDIA_SERVICES;
        const connect = (id, config, answer) => {
            const draft = { config: { ...config } };
            services[id].connected(draft, answer);
            return draft.config;
        };
        return [
            connect('immich', { albumId: 'a', personId: 'p' }, { albums: null, people: [] }),
            connect('qbittorrent', { category: 'films' }, { categories: null }),
            connect('qbittorrent', { category: 'films' }, { categories: [] }),
        ];
    });
    expect(out).toEqual([{ albumId: 'a' }, { category: 'films' }, {}]);
});

test('a paused slideshow stays paused, on its photo, when a photo is added', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const real = window.fetch;
        let photos = [];
        window.fetch = async (url, ...rest) => (String(url).includes('/api/widgets/immich-slideshow?')
            ? new Response(JSON.stringify({ fetchedAt: Date.now(), libraries: [{ id: 'photos', name: 'Photos' }], items: photos }), { status: 200 })
            : real(url, ...rest));
        const photo = (id) => ({ id, kind: 'photo', title: id, backdrop: `/x/${id}`, poster: `/x/${id}` });
        const box = document.createElement('div');
        document.body.appendChild(box);
        const widget = { id: 'slides-e2e', type: 'immich-slideshow', config: { server: 'http://x', transition: 'none' } };
        const draw = async (ids, config = {}) => {
            box.replaceChildren();
            photos = ids.map(photo);
            delete d._widgetMedia;
            await window.DashboardWidgets['immich-slideshow'](box, { ...widget, config: { ...widget.config, ...config } }, d);
            return [box.querySelector('.media-slides-toggle').textContent, box.querySelector('.media-slides-count').textContent];
        };
        await draw(['a', 'b', 'c']);
        box.querySelector('.media-slides-next').click();
        box.querySelector('.media-slides-toggle').click();
        return [await draw(['new', 'a', 'b', 'c']), await draw(['new', 'a', 'b', 'c'], { autoplay: false }), await draw(['new', 'a', 'b', 'c'], { autoplay: true })];
    });
    expect(out[0][0]).toBe('▶');
    expect(out[0][1]).toContain('3');
    expect(out[1][0]).toBe('▶');
    expect(out[2][0]).toBe('❚❚');
});

test('a rename in a tab and one in Config do not undo each other', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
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
        const cfg = await d.config.load();
        d.pages = [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }];
        const panel = new window.DashboardEditModePanel({ dash: d, t: (_key, fallback) => fallback });
        const tab = panel.savePage({ id: 1 }, { name: 'First' });
        d.pages.find((p) => p.id === 2).name = 'Second';
        await Promise.all([tab, cfg.savePages([2])]);
    });
    expect(stored.map((p) => p.name)).toEqual(['First', 'Second']);
});

test('Enter that picks a word in an input method does not take a tag', async ({ page }) => {
    await load(page);
    const chosen = await page.evaluate(() => {
        const fake = { _dropdown: {}, _activeIndex: 0, _items: () => [1], _highlightActive() {} };
        let prevented = false;
        window.TagAutocomplete.prototype._handleKeydown.call(fake, { key: 'ArrowDown', isComposing: true, keyCode: 229, preventDefault() { prevented = true; }, stopPropagation() {} });
        return prevented;
    });
    expect(chosen).toBe(false);
});

test('a swipe under a phone sheet does not change the page', async ({ page }) => {
    await load(page);
    const out = await page.evaluate(() => {
        const swipe = Object.create(window.SwipeNavigation.prototype, { dashboard: { value: window.dashboardInstance } });
        const before = swipe.shouldBlockSwipeNavigation();
        document.body.setAttribute('data-mobile-panel', 'more');
        const during = swipe.shouldBlockSwipeNavigation();
        document.body.removeAttribute('data-mobile-panel');
        return [before, during];
    });
    expect(out).toEqual([false, true]);
});

test('"Use these for every theme" keeps the glass and backdrop on screen, and lets go again', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    const out = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const cfg = d.config.instance || d.config;
        await d.config.openConfigView?.('appearance');
        cfg.persistAppearance = () => {};
        const id = cfg.currentThemeId();
        d.settings.themeSurfacePrefs = { [id]: { alpha: 0.4, border: 'on', backdrop: 'mesh', calm: 0.9 } };
        d.settings.backdropTuning = { calm: 0.2 };
        d.settings.themeBackdrop = 'follow';
        const read = () => [d.settings.cardGlass, d.settings.themeBackdrop, d.settings.backdropTuning.calm];
        cfg.setToggle('themeSurfacesForceAll', true);
        const on = JSON.parse(JSON.stringify(read()));
        cfg.setToggle('themeSurfacesForceAll', false);
        return { on, off: read().slice(1) };
    });
    expect(out.on).toEqual([{ alpha: 0.4, border: 'on' }, 'mesh', 0.9]);
    expect(out.off).toEqual(['follow', 0.2]);
});

test('a compose file with Windows line endings opens unchanged and keeps them', async ({ page }) => {
    const raw = 'services:\r\n  db:\r\n    image: postgres:15\r\n';
    const state = await mockDocker(page, { compose: { media: {
        project: 'media', host: 'local', state: 'ok', self: false, control: true, writeToken: true, workingDir: '/opt/stacks/media',
        mismatch: false, map: [{ host: '/opt/stacks', container: '/stacks' }], suggest: null,
        files: [{ id: 'c0', role: 'compose', hostPath: '/opt/stacks/media/compose.yml', state: 'ok', size: 60, sha256: 'abc',
            writable: true, masked: [], yamlError: null, warnings: [], content: raw }],
    } } });
    state.composeRaw = { c0: raw };
    await page.goto('/#docker');
    await page.locator('[data-docker-group]').selectOption('project');
    await page.locator('[data-docker-stack-files="media"]').click();
    const panel = page.locator('[data-docker-stack-panel="media"]');
    await panel.locator('[data-slp-tab="compose"]').click();
    await panel.locator('[data-docker-compose-edit="c0"]').click();
    const area = panel.locator('[data-docker-compose-editor]');
    await area.press('End');
    await area.press('x');
    await area.press('Backspace');
    await expect(panel.locator('[data-docker-compose-dirty]')).toBeHidden();
    await area.fill('services:\n  db:\n    image: postgres:16\n');
    await expect(panel.locator('[data-docker-compose-chg-add]')).toHaveText('+1');
    await panel.locator('[data-docker-compose-save]').click();
    await expect.poll(() => state.composeSaves?.length).toBe(1);
    expect(state.composeSaves[0].content).toBe(raw.replace('15', '16'));
});
