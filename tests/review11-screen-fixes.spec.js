// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady } = require('./e2e-helpers');

/** Fixes from the eleventh code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

/** Config open, and its instance reachable as window.__cfg. */
async function openConfig(page, section = 'behavior') {
    await load(page);
    await waitForConfigReady(page);
    await page.evaluate(async (s) => {
        const d = window.dashboardInstance;
        window.__cfg = d.config.instance || d.config;
        await d.config.openConfigView(s);
    }, section);
}

test.describe('Config', () => {
    test('a save that ends after moving on leaves the next view on screen', async ({ page }) => {
        await openConfig(page);
        const view = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            let done = () => {};
            window.__cfg._settingsSavePromise = new Promise((r) => { done = () => r(undefined); });
            window.__cfg.closeConfigView();
            d.setActiveView('inbox');
            done();
            await new Promise((r) => setTimeout(r, 50));
            window.__cfg._settingsSavePromise = null;
            return { view: d.activeView, leaving: d._leavingConfig };
        });
        expect(view).toEqual({ view: 'inbox', leaving: false });
    });

    test('a section whose file lands after leaving is not drawn', async ({ page }) => {
        await openConfig(page);
        const drew = await page.evaluate(async () => {
            const cfg = window.__cfg;
            const real = cfg.ensureSection;
            let land = () => {};
            const wait = new Promise((r) => { land = () => r(true); });
            let asked = () => {};
            const atSection = new Promise((r) => { asked = () => r(undefined); });
            cfg.ensureSection = () => { asked(); return wait; };
            const opening = cfg.openConfigView('containers');
            await atSection;
            window.dashboardInstance.setActiveView('bookmarks');
            let drawn = 0;
            const render = cfg.render;
            cfg.render = () => { drawn += 1; };
            land();
            await opening;
            cfg.render = render;
            cfg.ensureSection = real;
            return { drawn, hash: window.location.hash };
        });
        expect(drew.drawn).toBe(0);
        expect(drew.hash).not.toContain('containers');
    });

    test('Only changed does not follow into a section without its button', async ({ page }) => {
        await openConfig(page);
        const state = await page.evaluate(async () => {
            window.__cfg.changedOnly = true;
            window.__cfg.settingsFilter = 'x';
            await window.__cfg.openConfigView('containers');
            return [window.__cfg.changedOnly, window.__cfg.settingsFilter];
        });
        expect(state).toEqual([false, '']);
    });

    test('the server log stops being read once Config is left by the header', async ({ page }) => {
        await openConfig(page, 'logs');
        const timer = await page.evaluate(async () => {
            const cfg = window.__cfg;
            cfg.logsTab = 'server';
            cfg.logRefreshSeconds = 0.05;
            cfg.updateServerLogTimer();
            window.dashboardInstance.setActiveView('bookmarks');
            await new Promise((r) => setTimeout(r, 200));
            return cfg._logTimer;
        });
        expect(timer).toBeNull();
    });
});

test('Show in Bookmarks is a step back can undo', async ({ page }) => {
    await load(page);
    await waitForConfigReady(page);
    const steps = await page.evaluate(async () => {
        const cfg = window.dashboardInstance.config.instance || window.dashboardInstance.config;
        const before = window.history.length;
        await cfg.openLibraryOnBookmark(1, 'https://nowhere.example/');
        return { added: window.history.length - before, hash: window.location.hash };
    });
    expect(steps).toEqual({ added: 1, hash: '#bookmarks' });
});

test('the tag view opened on everything starts without the last search', async ({ page }) => {
    await load(page);
    const seen = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.setTagFilters(['zz-none']);
        const view = d.tagView?.instance || d.tagView?._module || d.tagView;
        view.query = 'foo';
        view.filter = { page: null, health: 'broken', untagged: false };
        view.rows = [{ url: 'x' }];
        view.focusIndex = 0;
        view.render();
        const rows = view.rows.length;
        view.onLeave();
        return { rows, query: view.query, health: view.filter.health };
    });
    expect(seen).toEqual({ rows: 0, query: '', health: null });
});

test('a check drawn open is not kept as a choice', async ({ page }) => {
    await openConfig(page, 'bookmarks');
    const kept = await page.evaluate(async () => {
        const cfg = window.__cfg;
        const panel = document.createElement('div');
        document.body.appendChild(panel);
        cfg.bindWorkbenchPanel(panel);
        panel.innerHTML = cfg.workbenchAcc('tests', 'run', 'Run', '', '', true);
        await new Promise((r) => setTimeout(r, 100));
        const drawn = localStorage.getItem(cfg.bmAccStoreKey('tests'));
        const open = panel.querySelector('details');
        open.open = false;
        await new Promise((r) => setTimeout(r, 100));
        return { wired: panel.dataset.bmPanelWired, drawn, closed: localStorage.getItem(cfg.bmAccStoreKey('tests')) };
    });
    expect(kept).toEqual({ wired: '1', drawn: null, closed: '[]' });
});
