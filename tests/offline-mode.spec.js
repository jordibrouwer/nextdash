// @ts-check
const { test, expect } = require('@playwright/test');
const { E2E_WEB_SERVER_ENV, markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');
const { startWorkerServer } = require('./worker-server');

/*
 * NEXTDASH_OFFLINE=1: a server of its own, since the variable is read at
 * start. Privacy says so and greys out what it closed, the weather asks no
 * one, and the browser's CSP leaves the outside hosts out.
 */

let server;
test.beforeAll(async ({}, info) => {
    server = await startWorkerServer(900 + info.workerIndex, { ...E2E_WEB_SERVER_ENV, NEXTDASH_OFFLINE: '1' });
});
test.afterAll(async () => { await server?.stop(); });

test('Privacy says offline mode is on and what it closed', async ({ page }) => {
    const outside = [];
    page.on('request', (req) => {
        const host = new URL(req.url()).host;
        if (!host.startsWith('localhost') && !host.startsWith('127.0.0.1')) outside.push(req.url());
    });
    await markWhatsNewSeen(page);
    const res = await page.goto(`${server.baseURL}/`);
    expect(res?.headers()['content-security-policy'] || '').not.toContain('open-meteo');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    // The weather says why it is empty instead of asking Open-Meteo.
    const weather = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        const data = await d.weatherService.fetchWeather({ ...d.settings, weatherSource: 'manual', weatherLocation: 'Leiden' }, { useCache: false });
        return { data, error: d.weatherService.lastFetchError, text: d.dateWeather?.getWeatherErrorMessage?.(d.weatherService.lastFetchError) };
    });
    expect(weather.data).toBeNull();
    expect(weather.error).toBe('offline_mode');
    expect(weather.text).toContain('offline');

    await page.evaluate(() => {
        const c = window.dashboardInstance.config;
        c.behaviorTab = 'privacy';
        return c.openConfigView('behavior');
    });
    const line = page.locator('[data-offline-status]');
    await expect(line).toBeVisible();
    await expect(line).toContainText('Offline mode: on (NEXTDASH_OFFLINE)');
    await expect(line).toContainText('weather');
    for (const field of ['installPingEnabled', 'analyticsOptIn', 'updateCheckEnabled', 'showSiteNews']) {
        await expect(page.locator(`[data-behavior-field="${field}"]`).first()).toBeDisabled();
    }
    expect(outside).toEqual([]);
});
