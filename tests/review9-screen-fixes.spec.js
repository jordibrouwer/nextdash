// @ts-check
const { test, expect } = require('./fixtures');
const { mockDocker } = require('./helpers/docker-mock');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady,
    prepareDashboardInteraction } = require('./e2e-helpers');

/** Fixes from the ninth code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true
        && window.dashboardInstance?.inbox != null, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await prepareDashboardInteraction(page);
}

const api = (page, url, method, body) => page.evaluate(async ({ url, method, body }) => {
    const res = await window.nextDashFetch(url, { method, headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store' });
    return res.json().catch(() => null);
}, { url, method, body });

const inboxItems = async (page) => (await api(page, '/api/inbox', 'GET')).items || [];

/** The inbox with just these links in it, open. */
async function inboxWith(page, names) {
    await load(page);
    const ids = (await inboxItems(page)).map((i) => i.id);
    if (ids.length) await api(page, '/api/inbox/batch', 'POST', { op: 'delete', ids });
    const stamp = Date.now();
    for (const n of names) await api(page, '/api/inbox', 'POST', { url: `https://${n.replace(/\s/g, '-')}-${stamp}.example/`, title: n });
    await page.locator('#page-nav-inbox-btn').click();
    await expect(page.locator('.inbox-layout')).toBeVisible();
    await page.evaluate(() => window.dashboardInstance.inbox.loadAndRender({ refresh: true }));
    await expect(page.locator('.inbox-feed .inbox-item')).toHaveCount(names.length);
}

test.describe('inbox', () => {
    test('a space in the search field is a space, and a row the search hides is not selected', async ({ page }) => {
        await inboxWith(page, ['alpha', 'beta two']);
        const out = await page.evaluate(() => {
            const { inbox } = window.dashboardInstance;
            window.open = () => { throw new Error('opened a link'); };
            inbox.selectedItemId = inbox.items.find((i) => i.title === 'alpha').id;
            return inbox.selectedItemId;
        });
        expect(out).toBeTruthy();
        const search = page.locator('.inbox-search-input');
        await search.click();
        await page.keyboard.type('beta two');
        await expect(search).toHaveValue('beta two');
        await expect(page.locator('.inbox-feed .inbox-item')).toHaveCount(1);
        expect(await page.evaluate(() => {
            const { inbox } = window.dashboardInstance;
            return inbox.items.find((i) => i.id === inbox.selectedItemId)?.title ?? null;
        })).not.toBe('alpha');
    });

    test('a note typed right before Keep goes with the bookmark', async ({ page }) => {
        await inboxWith(page, ['noted']);
        await page.route(/\/api\/inbox(\?|$)/, async (route) => {
            if (route.request().method() === 'PATCH') await new Promise((r) => { setTimeout(r, 300); });
            await route.continue();
        });
        const added = [];
        page.on('request', (r) => {
            if (r.method() === 'POST' && /\/api\/bookmarks/.test(r.url())) added.push(r.postData() || '');
        });
        await page.evaluate(() => {
            const { inbox } = window.dashboardInstance;
            inbox.openDrawer(inbox.items[0].id);
        });
        const note = page.locator('[data-inbox-note]');
        await note.fill('why I saved it');
        await page.locator('[data-inbox-drawer]').getByRole('button', { name: /^Keep/ }).first().click();
        await expect.poll(() => added.join('')).toContain('why I saved it');
        await expect.poll(async () => (await inboxItems(page)).length).toBe(0);
    });

    test('a link already gone elsewhere deletes without an error', async ({ page }) => {
        await inboxWith(page, ['one', 'two', 'three']);
        const ids = (await inboxItems(page)).map((i) => i.id);
        await api(page, '/api/inbox/batch', 'POST', { op: 'delete', ids: ids.slice(0, 2) });
        const out = await page.evaluate(async ([first, second, third]) => {
            const { inbox } = window.dashboardInstance;
            await inbox.deleteItem(first);
            const batch = await inbox.batchInbox('delete', [second, third]);
            return { failed: batch.failed ?? 0, done: batch.done.length, left: inbox.items.length };
        }, ids);
        expect(out).toEqual({ failed: 0, done: 2, left: 0 });
    });

    test('duplicates taken out of the inbox by a bulk promote can be put back', async ({ page }) => {
        await inboxWith(page, ['dup']);
        const item = (await inboxItems(page))[0];
        const pageId = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        await api(page, '/api/bookmarks/add', 'POST', { page: pageId, bookmark: { name: 'dup', url: item.url, category: '' } });
        const count = () => page.evaluate(async ({ url, p }) => (await (await fetch(`/api/bookmarks?page=${p}`, { cache: 'no-store' })).json())
            .filter((b) => b.url === url).length, { url: item.url, p: pageId });
        await page.evaluate(async (target) => {
            const { inbox } = window.dashboardInstance;
            inbox.items.forEach((i) => inbox.checkedIds.add(i.id));
            await inbox.bulkPromote(target);
        }, pageId);
        const toast = page.locator('.app-notification', { has: page.locator('.app-notification-action') }).last();
        await expect(toast).toBeVisible();
        expect(await inboxItems(page)).toHaveLength(0);
        await toast.locator('.app-notification-action').click();
        await expect.poll(async () => (await inboxItems(page)).length).toBe(1);
        expect(await count()).toBe(1);
    });
});

test.describe('containers', () => {
    const PI = 'd_0123456789ab';

    test('switching host leaves no row or menu of the old one to act on', async ({ page }) => {
        await mockDocker(page);
        let release = () => {};
        const held = new Promise((r) => { release = () => r(undefined); });
        await page.route('**/api/docker/**', async (route) => {
            const url = new URL(route.request().url());
            const json = (body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
            if (url.pathname.endsWith('/hosts')) return json({ max: 4, hosts: [{ id: PI, name: 'pi', kind: 'tcp', address: '10.0.0.2:2375', allowActions: true }] });
            if (!url.searchParams.get('host')) return route.fallback();
            await held;
            if (url.pathname.endsWith('/status')) return json({ socket: true, control: true, host: PI });
            if (url.pathname.endsWith('/containers')) return json({ available: true, containers: [], host: PI });
            return json({ images: {} });
        });
        await page.goto('/#docker');
        await expect(page.locator('#dashboard-layout')).toContainText('sonarr', { timeout: 30_000 });
        await page.locator(`[data-docker-host="${PI}"]`).click();
        await expect(page.locator('[data-docker-host-loading]')).toBeVisible();
        await page.evaluate(() => window.dashboardInstance.docker?.render?.());
        await expect(page.locator('#dashboard-layout')).not.toContainText('sonarr');
        release();
        await expect(page.locator('[data-docker-host-loading]')).toHaveCount(0);
    });

    test('a stack taken down stays reachable, and can be taken off the list', async ({ page }) => {
        await mockDocker(page);
        let down = ['media'];
        const forgets = [];
        await page.route('**/api/docker/containers', async (route) => route.fulfill({ contentType: 'application/json',
            body: JSON.stringify({ available: true, containers: [], usageEnabled: false, downStacks: down }) }));
        await page.route('**/api/docker/compose/media/forget', async (route) => {
            forgets.push(route.request().method());
            down = [];
            return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
        });
        await page.goto('/#docker');
        const line = page.locator('[data-docker-down-stack="media"]');
        await expect(line).toBeVisible({ timeout: 30_000 });
        await expect(line.locator('[data-docker-stack-files="media"]')).toBeVisible();
        await line.locator('[data-docker-down-forget]').click();
        await expect(line).toHaveCount(0);
        expect(forgets).toEqual(['POST']);
    });

    test('a disk measurement from before an action is not shown again as current', async ({ page }) => {
        await mockDocker(page);
        let reads = 0;
        await page.route('**/api/docker/disk', async (route) => { reads += 1; await route.fallback(); });
        await page.goto('/#docker/~disk');
        await expect(page.locator('[data-docker-prune]').first()).toBeVisible({ timeout: 30_000 });
        expect(reads).toBe(1);
        await page.evaluate(() => {
            const view = window.dashboardInstance.docker;
            view.disk.ensureLoaded();
            view.disk.markStale();
            view.disk.ensureLoaded();
        });
        await expect.poll(() => reads).toBe(2);
    });
});

test('Work through keeps a preview with its own bookmark after a delete', async ({ page }) => {
    await load(page);
    const keys = await page.evaluate(async () => {
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = '/static/js/dashboard/dashboard-health-focus.js';
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
        });
        const f = Object.create(window.DashboardHealthFocus.prototype);
        f.health = { canonicalUrl: (u) => u, issueKey: (i) => `${i.pageId}:${i.index}` };
        f._previews = new Map([[f.settledKey({ pageId: 1, index: 1, url: 'https://b.example' }), { title: 'B' }]]);
        // b moved up a place when a was deleted, and c took b's number.
        return [f.previewFor({ pageId: 1, index: 0, url: 'https://b.example' })?.title ?? null,
            f.previewFor({ pageId: 1, index: 1, url: 'https://c.example' })?.title ?? null];
    });
    expect(keys).toEqual(['B', null]);
});

test.describe('dashboard', () => {
    test('a collection for page 1 is on page 1 only, wherever its tab stands', async ({ page }) => {
        await load(page);
        const shown = await page.evaluate(() => {
            const Proto = window.dashboardInstance.smartCollections.constructor;
            const pages = [{ id: 2 }, { id: 1 }];
            return pages.filter(({ id }) => new Proto({ currentPageId: id, pages, settings: {} })._isSmartCollectionPageAllowed([1]))
                .map((p) => p.id);
        });
        expect(shown).toEqual([1]);
    });

    test('undoing a move while its save is out stores the old order', async ({ page }) => {
        await load(page);
        const saved = await page.evaluate(() => {
            const d = window.dashboardInstance;
            const old = d.bookmarks.slice();
            const calls = [];
            d.saveBookmarkOrder = (opts) => { calls.push(opts.payload.map((b) => b.url)); return Promise.resolve(); };
            d.pendingReorderSnapshot = old.slice();
            d.bookmarks = old.slice().reverse();
            d._bookmarkOrderSaveInFlight = Promise.resolve();
            d.undoPendingReorder();
            d._bookmarkOrderSaveInFlight = null;
            return { calls, want: old.map((b) => b.url) };
        });
        expect(saved.calls).toEqual([saved.want]);
    });

    test('a mark undone on another device is not brought back later', async ({ page }) => {
        await load(page);
        const out = await page.evaluate(async () => {
            const D = window.DiscoverabilityState;
            const now = Date.now;
            D.markTipSeen('review9-tip');
            await D.persistNow?.();
            D.init({ seenTips: [] });
            const late = D.hasSeenTip('review9-tip');
            Date.now = () => now() + 60_000;
            D.init({ seenTips: [] });
            const later = D.hasSeenTip('review9-tip');
            Date.now = now;
            return { late, later };
        });
        expect(out).toEqual({ late: true, later: false });
    });

    test('Apply in the look studio stores the look though settings changed elsewhere', async ({ page }) => {
        await load(page);
        await waitForConfigReady(page);
        const before = (await api(page, '/api/settings', 'GET'));
        await page.keyboard.press('Shift+A');
        await expect(page.locator('[data-look-studio]')).toBeVisible({ timeout: 15_000 });
        await page.evaluate(async (depth) => {
            const d = window.dashboardInstance;
            const cfg = await d.config.load();
            d.settings.themeDepth = depth;
            cfg.applyStudioLook({ theme: false });
        }, 'vivid');
        // Another tab stores something else meanwhile.
        const other = await page.context().newPage();
        await other.goto('/');
        await other.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true);
        await other.evaluate(async () => {
            const d = window.dashboardInstance;
            d.settings.openInNewTab = !d.settings.openInNewTab;
            await d.saveSettings({ keys: ['openInNewTab'] });
        });
        await other.close();
        await page.evaluate(() => { window.dashboardInstance._settingsChangedElsewhere = true; });
        await page.locator('[data-studio-apply]').click();
        await expect(page.locator('[data-look-studio]')).toHaveCount(0);
        const after = await api(page, '/api/settings', 'GET');
        expect(after.themeDepth).toBe('vivid');
        expect(after.openInNewTab).toBe(!before.openInNewTab);
    });

    test('"Every theme" gives the calm back after a reload', async ({ page }) => {
        await load(page);
        await waitForConfigReady(page);
        const calm = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            const cfg = d.config.instance || d.config;
            await d.config.openConfigView?.('appearance');
            cfg.persistAppearance = () => {};
            d.settings.themeSurfacePrefs = { [cfg.currentThemeId()]: { calm: 0.9 } };
            d.settings.backdropTuning = { calm: 0.2 };
            cfg.setToggle('themeSurfacesForceAll', true);
            const on = d.settings.backdropTuning.calm;
            // What a reload leaves: the settings, nothing on the object.
            d.settings = JSON.parse(JSON.stringify(d.settings));
            delete cfg._calmBeforeForce;
            cfg.setToggle('themeSurfacesForceAll', false);
            return [on, d.settings.backdropTuning];
        });
        expect(calm).toEqual([0.9, { calm: 0.2 }]);
    });
});
