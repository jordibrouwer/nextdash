// @ts-check
const { test, expect } = require('./fixtures');
const {
    WRITE_TOKEN, markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent,
    markConfigSettingPromosSeen, ensureBookmarksDashboardView,
} = require('./e2e-helpers');

/*
 * Review follow-up: the error report and its message, the bar for a server
 * that stops answering, shortcuts with modifiers only, "Also works with
 * https" and more places in the weather widget. Offline mode needs a server
 * of its own and lives in offline-mode.spec.js.
 */

async function open(page, hash = '/') {
    await markWhatsNewSeen(page);
    await page.goto(hash);
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

/** A script of this server's own that throws: the only kind the report keeps. */
async function serveThrowingScript(page, message) {
    await page.route('**/static/js/__w3-throw.js*', (route) => route.fulfill({
        status: 200, contentType: 'application/javascript',
        body: `setTimeout(function () { throw new Error(${JSON.stringify(message)}); }, 0);`,
    }));
}

async function runOwnScript(page) {
    await page.evaluate(() => new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = `/static/js/__w3-throw.js?n=${Math.random()}`;
        s.onload = () => setTimeout(resolve, 50);
        document.body.appendChild(s);
    }));
}

test.describe('Q13/Q26 the error report and "Something went wrong"', () => {
    test('an error of our own shows the message once; Copy report holds no address', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await serveThrowingScript(page, 'boom at http://nas.lan:8123/secret?token=abc');
        await open(page);
        await runOwnScript(page);
        const message = page.locator('#nd-error-message');
        await expect(message).toBeVisible();
        await expect(message).toContainText('Something went wrong');

        await message.locator('[data-error-action="copy"]').click();
        await expect(message.locator('[data-error-action="copy"]')).toHaveText('Copied');
        const text = await page.evaluate(() => navigator.clipboard.readText());
        expect(text).toContain('### nextDash error report');
        expect(text).toContain('boom at <url>');
        expect(text).not.toContain('nas.lan');
        expect(text).not.toContain(WRITE_TOKEN);

        // Closed, a second error inside the minute leaves it closed.
        await message.locator('[data-error-action="close"]').click();
        await runOwnScript(page);
        // Checking that nothing appears: past the message's 300 ms debounce.
        await page.waitForTimeout(600);
        await expect(message).toHaveCount(0);
    });

    test('an error from an extension or a cross-origin script shows nothing', async ({ page }) => {
        await open(page);
        await page.evaluate(() => {
            // What the browser hands the page for those two: an extension's
            // file, and the bare "Script error." of a script from elsewhere.
            window.dispatchEvent(new ErrorEvent('error', { message: 'ext broke', filename: 'chrome-extension://abcdef/content.js', error: new Error('ext broke') }));
            window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.', filename: '' }));
        });
        // Checking that nothing appears: past the message's 300 ms debounce.
        await page.waitForTimeout(600);
        await expect(page.locator('#nd-error-message')).toHaveCount(0);
        expect(await page.evaluate(() => window.NextdashErrorReport.errors().length)).toBe(0);
    });

    test('three messages in ten minutes and the next reload stays quiet', async ({ page }) => {
        await serveThrowingScript(page, 'loop');
        await open(page);
        await page.evaluate(() => {
            const now = Date.now();
            sessionStorage.setItem('nextdash:error-message-shown', JSON.stringify([now - 3000, now - 2000, now - 1000]));
        });
        await page.reload();
        await page.waitForFunction(() => window.NextdashErrorReport, null, { timeout: 15_000 });
        await runOwnScript(page);
        // Checking that nothing appears: past the message's 300 ms debounce.
        await page.waitForTimeout(600);
        await expect(page.locator('#nd-error-message')).toHaveCount(0);
        // Still recorded, for the report.
        expect(await page.evaluate(() => window.NextdashErrorReport.errors().length)).toBeGreaterThan(0);
    });

    test('Config → About → Copy error report copies the same report', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await open(page, '/#config/about/install');
        const button = page.locator('[data-about-action="copy-error-report"]');
        await expect(button).toBeVisible();
        await button.click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
            .toContain('### nextDash error report');
        const text = await page.evaluate(() => navigator.clipboard.readText());
        expect(text).toMatch(/- Commit: /);
        expect(text).toContain('### Switches on');
        expect(text).toContain('- none in this tab');
    });
});

test.describe('Q25 the server-not-reachable bar', () => {
    test('one failed request says nothing', async ({ page }) => {
        await open(page);
        let failed = false;
        await page.route('**/api/data-revision*', (route) => {
            if (failed) return route.fallback();
            failed = true;
            return route.abort('connectionrefused');
        });
        await page.evaluate(() => {
            window.__w3Down = 0;
            window.addEventListener('nextdash:server-reachable', (e) => { if (!e.detail.reachable) window.__w3Down += 1; });
            return fetch('/api/data-revision').catch(() => {});
        });
        // Past the wake-up grace and both probes.
        await page.waitForTimeout(9_500);
        await expect(page.locator('#nd-server-unreachable')).toHaveCount(0);
        // Not even for a moment.
        expect(await page.evaluate(() => window.__w3Down)).toBe(0);
    });

    test('a server that stops answering gets the bar, and it goes when it is back', async ({ page }) => {
        test.setTimeout(60_000);
        await open(page);
        await page.route('**/api/**', (route) => route.abort('connectionrefused'));
        await page.evaluate(() => fetch('/api/data-revision').catch(() => {}));
        const bar = page.locator('#nd-server-unreachable');
        await expect(bar).toBeVisible({ timeout: 20_000 });
        await expect(bar).toContainText(/Server not reachable · last updated \d{1,2}[:.]\d{2}/);
        await page.unroute('**/api/**');
        await expect(bar).toHaveCount(0, { timeout: 15_000 });
    });
});

async function openBehaviorTab(page, tab) {
    await open(page);
    await markConfigSettingPromosSeen(page);
    await page.evaluate((t) => {
        const c = window.dashboardInstance.config;
        c.behaviorTab = t;
        return c.openConfigView('behavior');
    }, tab);
    await expect(page.locator(`[data-behavior-tab="${tab}"]`)).toHaveAttribute('aria-selected', 'true');
}

test.describe('Q20 only shortcuts with Ctrl, Alt or Cmd', () => {
    test('the switch turns single keys off and the cheat sheet shows only what works', async ({ page }) => {
        await openBehaviorTab(page, 'search');
        const box = page.locator('[data-behavior-field="shortcutsModifierOnly"]').first();
        await box.click();
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.shortcutsModifierOnly)).toBe(true);
        await expect(page.locator('body')).toHaveAttribute('data-shortcut-display', 'never');

        // Back to the grid: `,` (Config) and `?` (cheat sheet) do nothing now.
        // Back by the page tab: a key would be the thing under test.
        await page.locator('[role="tab"][aria-selected="true"]').first().click();
        await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
        await ensureBookmarksDashboardView(page);
        await page.locator('body').click({ position: { x: 5, y: 300 } });
        await page.keyboard.press('?');
        // Checking that the key does nothing: give a handler time to open it.
        await page.waitForTimeout(400);
        await expect(page.locator('#app-modal.show .keyboard-cheat-sheet')).toHaveCount(0);
        await page.keyboard.press('Shift+I');
        // Checking that the key does nothing: give a handler time to switch.
        await page.waitForTimeout(400);
        expect(await page.evaluate(() => window.dashboardInstance.activeView)).not.toBe('inbox');

        // The header button still opens it, with only modifier keys in it.
        await page.locator('#help-button').click();
        const sheet = page.locator('#app-modal.show .keyboard-cheat-sheet');
        await expect(sheet).toBeVisible();
        const keys = await page.evaluate(() => {
            const d = window.dashboardInstance;
            return window.KeyboardCheatSheetRegistry.buildSections(d).flatMap((s) => s.items.map((i) => i.keys));
        });
        expect(keys.length).toBeGreaterThan(0);
        for (const k of keys) expect(k).toMatch(/Ctrl|Alt|Cmd|Esc/);
        // Escape closes a dialog as always.
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);

        // Typing in a field keeps every key.
        await page.locator('#search-button').click();
        const input = page.locator('#search-input');
        if (await input.count()) {
            await input.fill('');
            await input.pressSequentially('a,?1');
            await expect(input).toHaveValue('a,?1');
        }
    });

    test('off, the single keys work as before', async ({ page, request }) => {
        // The test above leaves it on in this file's store.
        await request.post('/api/settings', { data: { shortcutsModifierOnly: false }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
        await open(page);
        await ensureBookmarksDashboardView(page);
        await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
        await page.locator('body').click({ position: { x: 5, y: 300 } });
        // The grid's key handler arrives a moment after the rows are drawn.
        await expect(async () => {
            await page.keyboard.press('?');
            await expect(page.locator('#app-modal.show .keyboard-cheat-sheet')).toBeVisible({ timeout: 1_000 });
        }).toPass({ timeout: 15_000 });
    });
});

test.describe('Q23 also works with https', () => {
    test('a bookmark whose check ended on https converts, and Undo puts it back', async ({ page, request }) => {
        // The certificate host is what a check records after following the
        // redirect (ping.go); set here as it would be after one.
        const res = await request.post('/api/bookmarks/add', {
            data: { page: 1, bookmark: { name: 'Old blog', url: 'http://blog.example/post', certHost: 'blog.example' } },
            headers: { 'X-NextDash-Token': WRITE_TOKEN },
        });
        expect(res.ok()).toBeTruthy();
        await request.post('/api/bookmarks/add', {
            data: { page: 1, bookmark: { name: 'NAS', url: 'http://nas.lan/' } },
            headers: { 'X-NextDash-Token': WRITE_TOKEN },
        });
        const stored = await (await request.get('/api/bookmarks?page=1')).json();
        test.skip(!stored.some((b) => b.certHost === 'blog.example'), 'the add route does not keep a certificate host');

        await open(page);
        await markConfigSettingPromosSeen(page);
        await page.locator('.library-link a').click();
        const group = page.locator('[data-bm-https-group]');
        await expect(group).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('.config-bm-rail-group', { has: group })).toContainText('Also works with https (1)');
        await expect(group).not.toContainText('NAS');

        await group.locator('[data-bm-https="0"]').click();
        await expect.poll(async () => (await (await request.get('/api/bookmarks?page=1')).json())
            .find((b) => b.name === 'Old blog')?.url).toBe('https://blog.example/post');
        await expect(page.locator('[data-bm-https-group]')).toHaveCount(0);

        await page.locator('.app-notification-action').click();
        await expect.poll(async () => (await (await request.get('/api/bookmarks?page=1')).json())
            .find((b) => b.name === 'Old blog')?.url).toBe('http://blog.example/post');
    });
});

function meteo(page, temps) {
    return page.route(/open-meteo\.com/, (route) => {
        const url = new URL(route.request().url());
        if (url.host.startsWith('geocoding')) {
            const name = url.searchParams.get('name') || '';
            const lat = { Leiden: 52.1, Berlin: 52.5, Paris: 48.8 }[name] || 1;
            return route.fulfill({ json: { results: [{ latitude: lat, longitude: lat, name }] } });
        }
        const lat = Number(url.searchParams.get('latitude'));
        const temp = temps[lat] ?? 0;
        const today = new Date();
        const day = (n) => { const t = new Date(today); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10); };
        return route.fulfill({ json: {
            current: { temperature_2m: temp, weather_code: 0 },
            daily: { time: [day(0), day(1), day(2)], temperature_2m_max: [1, 2, 3], temperature_2m_min: [0, 0, 0], weather_code: [0, 0, 0] },
        } });
    });
}

async function drawWeather(page, id) {
    await page.evaluate(async (wid) => {
        let host = document.getElementById('w3-weather');
        if (!host) {
            host = document.createElement('div');
            host.id = 'w3-weather';
            host.style.cssText = 'position:fixed;top:80px;left:20px;width:320px;z-index:99999;background:#222';
            document.body.appendChild(host);
        }
        await window.DashboardWidgets.weather(host, { id: wid, type: 'weather', config: { forecastRange: '3day' } }, window.dashboardInstance);
    }, id);
    return page.locator('#w3-weather');
}

test.describe('Q24 up to three places in the weather widget', () => {
    test('buttons switch the place, the choice is kept, the header keeps the first', async ({ page }) => {
        await meteo(page, { 52.1: 11, 52.5: 22, 48.8: 33 });
        await open(page);
        await page.evaluate(() => Object.assign(window.dashboardInstance.settings, {
            weatherSource: 'manual', weatherLocation: 'Leiden', weatherMorePlaces: 'Berlin; Paris; Rome',
        }));
        const tile = await drawWeather(page, 'w3a');
        const buttons = tile.locator('[data-weather-place]');
        await expect(buttons).toHaveText(['Leiden', 'Berlin', 'Paris']);
        await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'true');
        await expect(tile.locator('.dashboard-widget-weather-temp')).toHaveText('11°C');

        await buttons.nth(1).click();
        await expect(tile.locator('.dashboard-widget-weather-temp')).toHaveText('22°C');
        await expect(tile.locator('[data-weather-place="1"]')).toHaveAttribute('aria-pressed', 'true');

        // Drawn again, the tile stays on Berlin.
        await drawWeather(page, 'w3a');
        await expect(tile.locator('.dashboard-widget-weather-temp')).toHaveText('22°C');

        // The header asks for the first place only.
        const header = await page.evaluate(async () => {
            const d = window.dashboardInstance;
            const data = await d.weatherService.fetchWeather({ ...d.settings }, { useCache: false });
            return data?.locationName;
        });
        expect(header).toBe('Leiden');
    });

    test('with one place the widget has no buttons', async ({ page }) => {
        await meteo(page, { 52.1: 11 });
        await open(page);
        await page.evaluate(() => Object.assign(window.dashboardInstance.settings, {
            weatherSource: 'manual', weatherLocation: 'Leiden', weatherMorePlaces: '',
        }));
        const tile = await drawWeather(page, 'w3b');
        await expect(tile.locator('.dashboard-widget-weather-temp')).toHaveText('11°C');
        await expect(tile.locator('[data-weather-place]')).toHaveCount(0);
    });

    test('at phone width the buttons stay inside the tile', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 812 });
        await meteo(page, { 52.1: 11, 52.5: 22, 48.8: 33 });
        await open(page);
        await page.evaluate(() => Object.assign(window.dashboardInstance.settings, {
            weatherSource: 'manual', weatherLocation: 'Leiden', weatherMorePlaces: 'Berlin; Paris',
        }));
        const tile = await drawWeather(page, 'w3c');
        await expect(tile.locator('[data-weather-place]')).toHaveCount(3);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
});
