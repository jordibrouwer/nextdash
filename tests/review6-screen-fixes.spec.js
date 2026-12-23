// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/** Fixes from the sixth code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

const commands = (page, method, args) => page.evaluate(({ m, a }) => {
    const sc = window.dashboardInstance.searchComponent?.commandsComponent
        || window.searchComponent?.commandsComponent;
    return sc[m](a, '').map((r) => ({ name: r.name, stateId: r.stateId, type: r.type }));
}, { m: method, a: args });

async function runCommand(page, method, args, find) {
    await page.evaluate(async ({ m, a, f }) => {
        const sc = window.dashboardInstance.searchComponent?.commandsComponent
            || window.searchComponent?.commandsComponent;
        await sc[m](a, '').find((r) => r.name.includes(f)).action();
    }, { m: method, a: args, f: find });
}

test('the uptime tile follows the fresh facts, not a report read earlier', async ({ page }) => {
    await load(page);
    const text = await page.evaluate(() => {
        const d = window.dashboardInstance;
        const url = 'https://watched.example/';
        d.allBookmarks = [{ url, name: 'Watched', monitor: true, checkStatus: true }];
        d.healthReport = { issues: [{ url, monitor: true, monitorStats: { uptime7d: { ratio: 1, samples: 5 }, heartbeat: [] } }] };
        window.HealthFacts.remember({ summary: {}, rows: [
            { url, monitor: true, uptime7d: 0.5, uptime7dSamples: 300, downSince: Date.now() - 6e4, heartbeat: 'udd' }] });
        const body = document.createElement('div');
        document.body.appendChild(body);
        window.DashboardWidgets.uptime(body, { id: 'w', config: {} }, d);
        return body.innerHTML;
    });
    expect(text).toContain('50');
});

test(':items takes whole numbers only', async ({ page }) => {
    await load(page);
    const whole = await commands(page, 'handleItemsCommand', ['7']);
    const half = await commands(page, 'handleItemsCommand', ['7.5']);
    expect(whole.length).toBeGreaterThan(0);
    expect(half.some((r) => r.name.includes('7.5'))).toBe(false);
});

test('a watch is found whatever way the server wrote its key', async ({ page }) => {
    await load(page);
    const found = await page.evaluate(() => {
        const w = window.dashboardInstance.feedWatch;
        const urls = ['https://münchen.example/a', 'http://[fd00::10]/', "https://a.example/?q='x'", 'https://a.example/?q=café'];
        w._apply({ watches: Object.fromEntries(urls.map((u, i) => [`server-key-${i}`, { bookmarkUrl: u, newCount: 1, feeds: [{}] }])) });
        return urls.map((u) => Boolean(w.byKey.get(w.key(u))));
    });
    expect(found).toEqual([true, true, true, true]);
});

test('the server names the bookmark of every watch', async ({ page }) => {
    await load(page);
    const sent = [];
    await page.route('**/api/feeds/watch/items**', (route) => {
        sent.push(new URL(route.request().url()).searchParams.get('key'));
        return route.fulfill({ contentType: 'application/json', body: '{"items":[]}' });
    });
    await page.evaluate(async () => {
        const w = window.dashboardInstance.feedWatch;
        w._apply({ watches: { other: { bookmarkUrl: 'https://münchen.example/a', newCount: 1, feeds: [{}] } } });
        await w.news(w.key('https://münchen.example/a'));
    });
    expect(sent).toEqual(['https://münchen.example/a']);
});

test.describe('the add form', () => {
    async function open(page) {
        await load(page);
        await page.route('**/api/bookmark-preview*', async (route) => {
            const url = new URL(route.request().url()).searchParams.get('url') || '';
            if (url.includes('slow')) await new Promise((r) => { setTimeout(r, 1200); });
            const title = url.includes('slow') ? 'Slow title' : url.includes('first') ? 'First title' : 'Second title';
            await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ title }) }).catch(() => {});
        });
        await page.evaluate(() => window.dashboardInstance.openBookmarkFormModal({ mode: 'create' }));
        await expect(page.locator('#bookmark-form-modal')).toHaveClass(/show/);
        const form = page.locator('#bookmark-form-modal .bookmark-inline-form');
        return { address: form.locator('[data-field="url"]'), name: form.locator('[data-field="name"]') };
    }

    test('a corrected address does not keep the name of the first one', async ({ page }) => {
        const { address, name } = await open(page);
        await address.fill('https://first.example/');
        await address.blur();
        await expect(name).toHaveValue('First title');
        await address.fill('https://second.example/');
        await expect(name).not.toHaveValue('First title');
        await address.blur();
        await expect(name).toHaveValue('Second title');
    });

    test('an answer for the address that was there before is dropped', async ({ page }) => {
        const { address, name } = await open(page);
        await address.fill('https://slow.example/');
        const asked = page.waitForRequest((r) => r.url().includes('slow.example') && r.url().includes('bookmark-preview'));
        await address.blur();
        await asked;
        await address.fill('https://other.example/typing');
        // The answer comes after 1.2 s; this guards a check that nothing happens.
        await page.waitForTimeout(1600);
        await expect(name).not.toHaveValue('Slow title');
    });

    test('a save that answers late leaves the form opened after it alone', async ({ page }) => {
        const { address, name } = await open(page);
        await page.route('**/api/bookmarks/add', async (route) => {
            await new Promise((r) => { setTimeout(r, 1000); });
            await route.continue();
        });
        await address.fill('https://first.example/late');
        await name.fill('Late');
        await page.locator('.bookmark-form-place-value').click();
        await page.locator('.bookmark-form-place-pop .bookmark-form-place-option').first().click();
        const saved = page.waitForResponse('**/api/bookmarks/add');
        await page.locator('#bookmark-form-modal .bookmark-inline-save').first().click();
        await page.evaluate(() => window.dashboardInstance.openBookmarkFormModal({ mode: 'create' }));
        await page.locator('#bookmark-form-modal [data-field="url"]').fill('https://second.example/typing');
        await saved;
        // Guards a check that nothing happens.
        await page.waitForTimeout(500);
        await expect(page.locator('#bookmark-form-modal [data-field="url"]')).toHaveValue('https://second.example/typing');
    });

    test('a name typed by hand survives a changed address', async ({ page }) => {
        const { address, name } = await open(page);
        await address.fill('https://first.example/');
        await address.blur();
        await expect(name).toHaveValue('First title');
        await name.fill('Mine');
        await address.fill('https://second.example/');
        await address.blur();
        await expect(name).toHaveValue('Mine');
    });
});

test('renaming a page keeps what another device changed on the others', async ({ page }) => {
    await load(page);
    const stamp = Date.now();
    await page.evaluate(async (s) => {
        const list = await (await fetch('/api/pages')).json();
        const id = Math.max(...list.map((p) => Number(p.id))) + 1;
        await nextDashFetch('/api/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify([...list, { id, name: `Old ${s}` }]) });
    }, stamp);
    await page.reload();
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true);
    await dismissBlockingOverlays(page);
    await page.evaluate(async (s) => {
        const list = await (await fetch('/api/pages')).json();
        list.find((p) => p.name === `Old ${s}`).name = `Elsewhere ${s}`;
        await nextDashFetch('/api/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(list) });
    }, stamp);
    await page.locator('#page-navigation .page-nav-btn').first().dblclick();
    const input = page.locator('.page-tab-popover-name');
    await input.fill(`Mine ${stamp}`);
    await input.press('Enter');
    await expect.poll(() => page.evaluate(async () => (await (await fetch('/api/pages', { cache: 'no-store' })).json())
        .map((p) => p.name))).toEqual(expect.arrayContaining([`Mine ${stamp}`, `Elsewhere ${stamp}`]));
});

test(':category new leaves the empty category in view and says when it exists', async ({ page }) => {
    await load(page);
    const name = `Fresh ${Date.now()}`;
    await runCommand(page, 'handleCategoryCommand', ['new', name], name);
    await expect(page.locator('#dashboard-layout .category-title-name', { hasText: name })).toBeVisible();
    // Reloaded, so the message does not wait behind "Category created.".
    await load(page);
    await runCommand(page, 'handleCategoryCommand', ['new', name], `"${name}"`);
    await expect(page.getByText('That category already exists.').first()).toBeVisible();
});

test(':category offers an existing "New …" category first', async ({ page }) => {
    await load(page);
    await runCommand(page, 'handleCategoryCommand', ['new', 'New arrivals'], '"New arrivals"');
    await expect(page.locator('#dashboard-layout .category-title-name', { hasText: 'New arrivals' })).toBeVisible();
    const rows = await commands(page, 'handleCategoryCommand', ['new', 'arr']);
    expect(rows[0].name).toBe('New arrivals');
    expect(rows).toHaveLength(2);
});

test(':monitor counts without a health report in hand', async ({ page }) => {
    await load(page);
    const rows = await page.evaluate(() => {
        const d = window.dashboardInstance;
        d.allBookmarks = [{ url: 'https://a.example', checkStatus: true, monitor: true }, { url: 'https://b.example' }];
        const sc = d.searchComponent?.commandsComponent || window.searchComponent?.commandsComponent;
        return sc.handleMonitorCommand(['off']).map((r) => r.stateId);
    });
    expect(rows).not.toContain('monitor:none');
});

test('a font that loads late is not put over the one chosen after it', async ({ page }) => {
    await load(page);
    const preset = await page.evaluate(async () => {
        let arrive;
        window.FontFace = /** @type {any} */ (function () { return { load: () => new Promise((r) => { arrive = r; }) }; });
        const root = document.documentElement;
        window.DashboardFont.applyMainFont({ fontPreset: 'custom', enableCustomFont: true, customFontPath: '/data/fonts/x.woff2' });
        window.DashboardFont.applyMainFont({ fontPreset: 'inter' });
        const chosen = root.getAttribute('data-font-preset');
        const add = document.fonts.add;
        document.fonts.add = () => document.fonts;
        arrive?.({});
        await new Promise((r) => { setTimeout(r, 20); });
        document.fonts.add = add;
        return { asked: Boolean(arrive), same: chosen === root.getAttribute('data-font-preset') };
    });
    expect(preset).toEqual({ asked: true, same: true });
});
