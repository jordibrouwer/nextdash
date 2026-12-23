// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The corner card that introduces edit mode and its key (Shift+M).
 *
 * Everyone is asked once. A new install waits a day; an upgrade, or an install
 * without the first-run stamp, is asked at the next quiet moment.
 */
const PROMO_ID = 'edit-mode-hint-v1';
const DAY = 24 * 60 * 60 * 1000;

async function load(page, settings = {}) {
    await page.setViewportSize({ width: 1500, height: 900 });
    // The analytics question is a corner card and holds the corner against this
    // one; on a fresh data directory (CI) it is still to be answered.
    await page.request.post('/api/settings', {
        data: { quickStart: { dismissed: true, visitedConfig: true, seenCheatsheet: true, seenAnalyticsNotice: true, analyticsChoiceMade: true } },
        headers: { 'X-NextDash-Token': WRITE_TOKEN },
    });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.editMode, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(({ id, settings }) => {
        window.DiscoverabilityState.schedulePersist = () => {};
        window.DiscoverabilityState.noteTipCardShown(0, { persist: false });
        localStorage.removeItem('nextdash:last-corner-card-at');
        window.DiscoverabilityState?.resetSettingPromoSeen?.(id, { persist: false });
        Object.assign(window.dashboardInstance.settings, { firstRunInstall: false, firstRunAt: 0 }, settings);
    }, { id: PROMO_ID, settings });
}

const card = (page) => page.locator('.edit-mode-notice-card');

test.describe('the edit mode hint', () => {
    test('it names the key, and Try edit mode switches the mode on and is not asked again', async ({ page }) => {
        await load(page);
        expect(await page.evaluate(() => window.DashboardEditModeNotice.render())).toBe(true);
        await expect(card(page)).toBeVisible();
        await expect(card(page)).toContainText('Shift+E');
        await card(page).locator('[data-em-action="open"]').click();
        await expect(card(page)).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.body.getAttribute('data-edit-mode'))).toBe('on');
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(false);
    });

    test('it comes by itself, and nothing waits for it while the tip slot is taken', async ({ page }) => {
        await page.clock.install();
        await load(page);
        await expect.poll(async () => {
            // Another card may have the corner first on this install; answer for it.
            await page.evaluate(() => {
                document.querySelectorAll('.quickstart-card:not(.edit-mode-notice-card)').forEach((el) => el.remove());
                localStorage.removeItem('nextdash:last-corner-card-at');
            });
            await page.clock.runFor(5000);
            return card(page).count();
        }, { timeout: 20_000 }).toBe(1);
    });

    test('No thanks closes it for good', async ({ page }) => {
        await load(page);
        expect(await page.evaluate(() => window.DashboardEditModeNotice.render())).toBe(true);
        await card(page).locator('[data-em-action="dismiss"]').first().click();
        await expect(card(page)).toHaveCount(0);
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(false);
    });

    test('a new install waits a day, an upgrade does not', async ({ page }) => {
        await load(page, { firstRunInstall: true, firstRunAt: Date.now() });
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(false);
        await page.evaluate((ago) => { window.dashboardInstance.settings.firstRunAt = Date.now() - ago; }, DAY + 60_000);
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(true);
    });

    test('it waits until three minutes after the latest corner card', async ({ page }) => {
        await load(page);
        await page.evaluate(() => localStorage.setItem('nextdash:last-corner-card-at', String(Date.now() - 60_000)));
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(false);
        await page.evaluate(() => localStorage.setItem('nextdash:last-corner-card-at', String(Date.now() - 181_000)));
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(true);
    });

    test('showing any corner card starts the three minutes', async ({ page }) => {
        await load(page);
        await page.evaluate(() => localStorage.removeItem('nextdash:last-corner-card-at'));
        await page.evaluate(() => window.DashboardEditModeNotice.render());
        await expect(card(page)).toBeVisible();
        const at = await page.evaluate(() => Number(localStorage.getItem('nextdash:last-corner-card-at')));
        expect(Date.now() - at).toBeLessThan(10_000);
    });

    test('it is not shown while the mode is already on', async ({ page }) => {
        await load(page);
        await page.evaluate(() => window.dashboardInstance.editMode.enter());
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(false);
    });

    test('it shares the one tip slot: a week between two tip cards', async ({ page }) => {
        await load(page);
        await page.evaluate(() => window.DiscoverabilityState.noteTipCardShown(Date.now() - 2 * 24 * 3600 * 1000, { persist: false }));
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(false);
        await page.evaluate(() => window.DiscoverabilityState.noteTipCardShown(Date.now() - 8 * 24 * 3600 * 1000, { persist: false }));
        expect(await page.evaluate(() => window.DashboardEditModeNotice.shouldShow())).toBe(true);
    });

    test('drawing it starts the tip slot', async ({ page }) => {
        await load(page);
        expect(await page.evaluate(() => window.DiscoverabilityState.getTipCardShownAt())).toBe(0);
        await page.evaluate(() => window.DashboardEditModeNotice.render());
        await expect(card(page)).toBeVisible();
        expect(Date.now() - await page.evaluate(() => window.DiscoverabilityState.getTipCardShownAt())).toBeLessThan(10_000);
    });
});
