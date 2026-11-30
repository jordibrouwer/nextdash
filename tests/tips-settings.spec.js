// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * Config → Behavior → Onboarding: whether keyboard tips come, and whether a
 * section offers its tour on the first visit. Both are read where the thing is
 * decided, so the tests set the setting and ask that decision.
 */

async function open(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

test.describe('tips settings', () => {
    test('a tip is spaced a day apart, whatever an older install stored', async ({ page }) => {
        await open(page);
        const allowed = (stored, agoMs) => page.evaluate(({ stored, agoMs }) => {
            // A setting from before the choice was removed must not change the pace.
            window.dashboardInstance.settings.sessionTipsFrequency = stored;
            const state = window.DiscoverabilityState;
            const exported = state.exportState();
            exported.tipsShownAt = [Date.now() - agoMs];
            exported.tipsNotBefore = 0;
            state.init(exported);
            return state.tipsAllowedNow();
        }, { stored, agoMs });
        const DAY = 24 * 60 * 60 * 1000;
        expect(await allowed('', 2 * DAY)).toBe(true);
        expect(await allowed('', 0.5 * DAY)).toBe(false);
        expect(await allowed('weekly', 2 * DAY)).toBe(true);
    });

    test('the Tips and tours group carries the tips and the tours switches, and no pace', async ({ page }) => {
        await open(page);
        await page.evaluate(async () => {
            const c = window.dashboardInstance.config;
            c.behaviorTab = 'notices';
            await c.openConfigView('behavior');
        });
        const group = page.locator('#config-section-panel');
        await expect(group.locator('[data-behavior-field="enableSessionTips"]')).toBeVisible();
        await expect(group.locator('[data-behavior-field="enableSectionTours"]')).toBeVisible();
        // The bell holds two tips a day: there is no pace to choose any more.
        await expect(group.locator('[data-behavior-field="sessionTipsFrequency"]')).toHaveCount(0);
    });

    for (const [name, on] of [['marks an unseen tour while the switch is on', true], ['draws no dot once the switch is off', false]]) {
        test(`section tours: ${name}`, async ({ page }) => {
            // The fixture keeps every tour seen unless a spec asks for it.
            await page.addInitScript(() => { window.__e2eWantTours = ['monitoringTutorialV1']; });
            await open(page);
            await page.evaluate((enabled) => {
                const d = window.dashboardInstance;
                d.settings.enableSessionTips = true;
                d.settings.enableSectionTours = enabled;
                window.DiscoverabilityState.forgetTip('monitoringTutorialV1', { persist: false });
            }, on);
            await page.evaluate(async () => { await window.dashboardInstance.config.openConfigView('monitoring'); });
            const button = page.locator('[data-monitoring-tour]');
            await expect(button).toBeVisible({ timeout: 15_000 });
            if (on) await expect(button).toHaveAttribute('data-tour-new', '');
            else await expect(button).not.toHaveAttribute('data-tour-new', '');
        });
    }
});
