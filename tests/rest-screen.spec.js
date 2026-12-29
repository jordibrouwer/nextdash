// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The rest screen (rest-screen.js): it comes up after the set idle time, says
 * what is down, and the movement, key or click that wakes it does nothing else.
 */

const screen = (page) => page.locator('.rest-screen.is-on');
const line = (page) => page.locator('.rest-screen-status');

async function load(page, { summary = { monitoredCount: 2 }, bookmarks = [], ok = true } = {}) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true && window.RestScreen, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.route('**/api/net/checks', (route) => route.fulfill({ json: { items: [] } }));
    await page.route('**/api/bookmark-health?view=facts', (route) => (ok
        ? route.fulfill({ json: { summary, issues: [] } }) : route.fulfill({ status: 502, body: '' })));
    await page.evaluate((list) => {
        const d = window.dashboardInstance;
        d.allBookmarks = list;
        d.settings.restScreenEnabled = false;
        Object.defineProperty(window.HealthFacts, 'downKeys', { get: () => list.map((b) => window.HealthFacts.keyFor(b.url)) });
        d.settings.showWeatherWithDate = true;
        d.weatherData = { temperature: 4, weatherCode: 3, unitSymbol: 'C', locationName: 'Here' };
    }, bookmarks);
    await page.mouse.move(300, 300);
}

test('it comes up when idle, never when off, and the first movement takes it away', async ({ page }) => {
    await load(page);
    // Guards a check that nothing appears: one look of the timer, with the setting off.
    await page.waitForTimeout(6000);
    await expect(screen(page)).toHaveCount(0);
    await page.evaluate(() => { window.dashboardInstance.settings.restScreenEnabled = true; window.dashboardInstance.settings.restScreenMinutes = 0.01; });
    await expect(screen(page)).toBeVisible({ timeout: 12_000 });
    await expect(line(page)).toHaveText('Everything is up');
    await expect(page.locator('.rest-screen-temp')).toHaveText('4°C');
    await page.evaluate(() => { window.dashboardInstance.settings.restScreenMinutes = 60; });
    // Pacing for the screenshot: the dimming comes to rest first.
    await page.waitForTimeout(1600);
    await page.screenshot({ path: test.info().outputPath('rest-ok.png') });
    await page.mouse.move(320, 320);
    await expect(page.locator('.rest-screen')).toHaveCount(0);
});

test('it names what is down, and says so when the server does not answer', async ({ page }) => {
    await load(page, {
        summary: { monitoredCount: 5, monitorDownCount: 2 },
        bookmarks: [{ name: 'Paperless', url: 'http://paperless.lan/' }, { name: 'Gitea', url: 'http://gitea.lan/' }],
    });
    await page.evaluate(() => window.RestScreen.rest());
    await expect(line(page)).toHaveText('2 services are down: Paperless, Gitea');
    await page.setViewportSize({ width: 800, height: 1100 });
    // Pacing for the screenshot: the dimming comes to rest first.
    await page.waitForTimeout(1600);
    await page.screenshot({ path: test.info().outputPath('rest-down-portrait.png') });
    await page.evaluate(() => window.RestScreen.wake());
    await page.unroute('**/api/bookmark-health?view=facts');
    // A minute later in real life: an answer seconds old would still be shared.
    await page.evaluate(() => window.nextDashFetchShared.invalidate());
    await page.route('**/api/bookmark-health?view=facts', (route) => route.fulfill({ status: 502, body: '' }));
    await page.evaluate(() => window.RestScreen.rest());
    await expect(line(page)).toHaveText('nextDash does not answer');
});

test('nothing watched: no line; the key and the click that wake it do nothing else', async ({ page }) => {
    await load(page, { summary: {} });
    const rest = () => page.evaluate(() => window.RestScreen.rest());
    await rest();
    await expect(screen(page)).toBeVisible();
    await expect(line(page)).toBeHidden();
    await page.keyboard.press('?');
    await expect(page.locator('.rest-screen')).toHaveCount(0);
    expect(await page.evaluate(() => window.dashboardInstance.isModalOpen())).toBeFalsy();

    // The pointer already stands on the button, so the click is the first sign of life.
    await page.locator('#help-button').hover();
    await rest();
    await expect(screen(page)).toBeVisible();
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('.rest-screen')).toHaveCount(0);
    expect(await page.evaluate(() => window.dashboardInstance.isModalOpen())).toBeFalsy();
});

test('the choice in Config is kept as a number', async ({ page }) => {
    await load(page);
    const saved = [];
    await page.route('**/api/settings', (route) => {
        if (route.request().method() === 'GET') return route.continue();
        saved.push(route.request().postDataJSON());
        return route.fulfill({ json: { status: 'success' } });
    });
    await page.evaluate(() => { window.dashboardInstance.settings.restScreenEnabled = true; window.location.hash = 'config/behavior/general'; });
    await page.locator('select[data-behavior-field="restScreenMinutes"], select[data-field="restScreenMinutes"], [data-setting-field="restScreenMinutes"] select').first().selectOption('10');
    await expect.poll(() => saved.some((s) => s.restScreenMinutes === 10)).toBe(true);
});

test('an existing install is asked in the bell, and Turn it off is saved', async ({ page }) => {
    await load(page);
    const saved = [];
    await page.route('**/api/settings', (route) => {
        if (route.request().method() === 'GET') return route.continue();
        saved.push(route.request().postDataJSON());
        return route.fulfill({ json: { status: 'success' } });
    });
    const row = page.locator('.notification-bell-row[data-bell-id="rest-screen-ask"]');
    const open = (ask) => page.evaluate(async (value) => {
        window.DiscoverabilityState.schedulePersist = () => {};
        window.FirstStart && (window.FirstStart.quiet = () => false);
        Object.assign(window.dashboardInstance.settings, { restScreenEnabled: true, restScreenMinutes: 5, restScreenAsk: value });
        await window.NotificationBell.refreshAll();
        window.NotificationBell.open();
    }, ask);
    await open(false);
    await expect(row).toHaveCount(0);
    await open(true);
    await expect(row).toContainText('After 5 minutes without movement');
    await row.getByRole('button', { name: 'Turn it off' }).click();
    await expect.poll(() => saved.some((s) => s.restScreenEnabled === false)).toBe(true);
    await expect(row).toHaveCount(0);
});
