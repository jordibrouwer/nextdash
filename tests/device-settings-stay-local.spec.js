// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * "Keep settings on this device only" kept them on the server as well.
 *
 * Every save posted the whole merged copy, this device's own choices included,
 * so a theme or a toggle set on the phone turned up in every other browser.
 * Only the keys that stay server-wide may reach /api/settings in that mode.
 */

const serverSettings = (page) => page.evaluate(async () => (await (await fetch('/api/settings')).json()));

test('device-only changes stay off the server, server-wide ones still reach it', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/#config/behavior');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.locator('[data-behavior-tab="privacy"]').click();

    const before = await serverSettings(page);
    const tips = Boolean(before.enableSessionTips);
    const updates = Boolean(before.updateCheckEnabled);
    try {
        await page.locator('[data-behavior-field="deviceSpecificSettings"]').setChecked(true);
        await page.locator('[data-behavior-tab="notices"]').click();

        await page.locator('[data-behavior-field="enableSessionTips"]').setChecked(!tips);
        // The device copy is written once the server has answered the save.
        await expect.poll(() => page.evaluate(() =>
            JSON.parse(localStorage.getItem('dashboardSettings') || '{}').enableSessionTips), { timeout: 10_000 }).toBe(!tips);
        expect((await serverSettings(page)).enableSessionTips, 'a device-only toggle reached the server').toBe(tips);

        await page.locator('[data-behavior-tab="privacy"]').click();
        await page.locator('[data-behavior-field="updateCheckEnabled"]').setChecked(!updates);
        await expect.poll(async () => (await serverSettings(page)).updateCheckEnabled, { timeout: 10_000 }).toBe(!updates);
        expect((await serverSettings(page)).enableSessionTips, 'a server-wide save carried the device toggle along').toBe(tips);
    } finally {
        await page.evaluate(async ({ tips, updates }) => {
            localStorage.removeItem('deviceSpecificSettings');
            localStorage.removeItem('dashboardSettings');
            await fetch('/api/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enableSessionTips: tips, updateCheckEnabled: updates }),
            });
        }, { tips, updates });
    }
});

async function openPrivacy(page) {
    await markWhatsNewSeen(page);
    await page.goto('/#config/behavior/privacy');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await expect(page.locator('[data-behavior-field="deviceSpecificSettings"]')).toBeVisible();
}

/** This browser on its own column count and quiet hours, as an earlier visit left them. */
async function onDeviceOnly(page, device) {
    await page.goto('/');
    await page.evaluate((own) => {
        localStorage.setItem('deviceSpecificSettings', 'true');
        localStorage.setItem('dashboardSettings', JSON.stringify(own));
    }, device);
    // Off the page: the next goto differs only in its hash and would not reload.
    await page.goto('about:blank');
}

test('switching device-only off leaves the server\'s look alone on the next save', async ({ page }) => {
    const before = await (await page.request.get('/api/settings')).json();
    const columns = before.columnsPerRow === 1 ? 2 : 1;
    const tips = Boolean(before.enableSessionTips);
    await onDeviceOnly(page, { columnsPerRow: columns, enableSessionTips: tips });
    try {
        await openPrivacy(page);
        expect(await page.evaluate(() => window.dashboardInstance.settings.columnsPerRow)).toBe(columns);

        await page.locator('[data-behavior-field="deviceSpecificSettings"]').setChecked(false);
        await expect.poll(() => page.evaluate(() => localStorage.getItem('deviceSpecificSettings'))).toBe('false');
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.columnsPerRow)).toBe(before.columnsPerRow);

        await page.locator('[data-behavior-tab="notices"]').click();
        await page.locator('[data-behavior-field="enableSessionTips"]').setChecked(!tips);
        await expect.poll(async () => (await serverSettings(page)).enableSessionTips, { timeout: 10_000 }).toBe(!tips);
        expect((await serverSettings(page)).columnsPerRow, 'the device\'s columns went to everyone').toBe(before.columnsPerRow);
    } finally {
        await page.request.post('/api/settings', { headers: { 'X-NextDash-Token': WRITE_TOKEN },
            data: { columnsPerRow: before.columnsPerRow, enableSessionTips: tips } });
    }
});

test('device-only stays on when the server cannot be read', async ({ page }) => {
    await onDeviceOnly(page, { columnsPerRow: 1 });
    await openPrivacy(page);
    await page.route('**/api/settings', (route) => (route.request().method() === 'GET'
        ? route.fulfill({ status: 500, body: 'nope' })
        : route.fallback()));
    await page.locator('[data-behavior-field="deviceSpecificSettings"]').click();
    await expect(page.getByText('Could not save.').first()).toBeVisible();
    await expect(page.locator('[data-behavior-field="deviceSpecificSettings"]')).toBeChecked();
    expect(await page.evaluate(() => localStorage.getItem('deviceSpecificSettings'))).toBe('true');
});

test('an old device copy of a server-wide list is neither shown nor sent', async ({ page }) => {
    await onDeviceOnly(page, { quietHours: [{ days: [], start: '01:00', end: '02:00', label: 'old' }] });
    await openPrivacy(page);
    expect(await page.evaluate(() => window.dashboardInstance.settings.quietHours || [])).toEqual([]);
});
