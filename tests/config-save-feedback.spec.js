// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, openConfigPanel } = require('./e2e-helpers');

/**
 * Settings in this view save the moment they change, with no Save button, so the
 * save state is the only thing that confirms a change landed. It also has to be
 * readable from the bottom of a long tab — a confirmation you must scroll back
 * up to read confirms nothing.
 */
async function openDisplayTab(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => (window.dashboardInstance.config.appearanceTab = window.dashboardInstance.config.appearanceTab || 'general', window.dashboardInstance.config).openConfigView('appearance'));
    // showRecentButton sits on the Button bar tab ("Button bar — extras"),
    // not on Display; the setting has moved twice and this helper follows it.
    await page.locator('[data-appearance-tab="buttonbar"]').click();
    await expect(page.locator('[data-behavior-field="showRecentButton"]')).toBeVisible();
}

const state = page => page.locator('#config-save-state');

test.describe('config save feedback', () => {
    test('changing a setting confirms it was saved', async ({ page }) => {
        await openDisplayTab(page);
        await expect(state(page)).toBeHidden();
        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await expect(state(page)).toHaveClass(/is-saved/);
        await expect(state(page)).toContainText(/saved/i);
    });

    test('a failed save says so and does not claim success', async ({ page }) => {
        await openDisplayTab(page);
        await page.route('**/api/settings', (route) => route.request().method() === 'POST'
            ? route.fulfill({ status: 500, body: 'nope' })
            : route.fallback());

        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await expect(state(page)).toHaveClass(/is-error/);
        await expect(state(page)).not.toHaveClass(/is-saved/);
    });

    test('the confirmation clears itself so it cannot go stale', async ({ page }) => {
        await openDisplayTab(page);
        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await expect(state(page)).toHaveClass(/is-saved/);
        // Fades after a couple of seconds; an error would not.
        await expect(state(page)).toBeHidden({ timeout: 6000 });
    });

    test('an error stays put instead of fading', async ({ page }) => {
        await openDisplayTab(page);
        await page.route('**/api/settings', (route) => route.request().method() === 'POST'
            ? route.fulfill({ status: 500, body: 'nope' })
            : route.fallback());
        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await expect(state(page)).toHaveClass(/is-error/);
        await expect(state(page)).toHaveClass(/is-error/);
    });

    test('it is readable from the bottom of a long tab', async ({ page }) => {
        await page.setViewportSize({ width: 1100, height: 640 });
        await openDisplayTab(page);
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

        /*
         * Confirm the premise, which changed with the shell.
         *
         * The section header used to scroll away, so an indicator living up
         * there would have been unreadable. It is a sticky band now and stays
         * put — so what this test is really about is the page being scrolled
         * well past the control being changed, with the indicator still in
         * view. Asserting the old premise read the sticky header as a failure.
         */
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        const title = page.locator('.config-view-section-title');
        expect(await title.evaluate((el) => el.getBoundingClientRect().bottom))
            .toBeLessThan(await page.evaluate(() => window.innerHeight / 2));

        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await expect(state(page)).toHaveClass(/is-saved/);

        // Fixed to the viewport, so it stays in view wherever the page is
        // scrolled — including after the repaint that follows a save.
        const inView = await state(page).evaluate((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
        });
        expect(inView).toBe(true);
    });

    test('appearance changes report their save too', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
        await page.evaluate(() => (window.dashboardInstance.config.appearanceTab = window.dashboardInstance.config.appearanceTab || 'general', window.dashboardInstance.config).openConfigView('appearance'));
        await openConfigPanel(page, 'Type');
        await page.locator('[data-appearance-font="l"]').click();
        await expect(state(page)).toHaveClass(/is-saved/);
    });


    /**
     * `#dashboard-layout` animates with a transform when a view opens, and a
     * transformed ancestor becomes the containing block for position:fixed —
     * which parked the indicator far below the viewport for the length of that
     * animation. It therefore has to live outside that container.
     */
    test('the indicator is not trapped by the view transform', async ({ page }) => {
        await openDisplayTab(page);
        const parent = await state(page).evaluate((el) => el.parentElement.tagName);
        expect(parent).toBe('BODY');

        // Save immediately after a view switch, while the transform is running.
        await page.evaluate(() => (window.dashboardInstance.config.appearanceTab = window.dashboardInstance.config.appearanceTab || 'general', window.dashboardInstance.config).openConfigView('appearance'));
        await page.locator('[data-appearance-tab="buttonbar"]').click();
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await page.waitForSelector('#config-save-state.is-saved');

        const r = await state(page).evaluate((el) => {
            const b = el.getBoundingClientRect();
            return { top: b.top, bottom: b.bottom, vh: window.innerHeight };
        });
        expect(r.bottom).toBeLessThanOrEqual(r.vh);
        expect(r.top).toBeGreaterThanOrEqual(0);
    });

    test('leaving config takes the indicator with it', async ({ page }) => {
        await openDisplayTab(page);
        await page.locator('[data-behavior-field="showRecentButton"]').click();
        await expect(state(page)).toHaveClass(/is-saved/);

        await page.evaluate(() => window.dashboardInstance.config.closeConfigView());
        await expect(page.locator('#config-save-state')).toHaveCount(0);
    });

    test('it is announced to assistive tech', async ({ page }) => {
        await openDisplayTab(page);
        await expect(state(page)).toHaveAttribute('role', 'status');
        await expect(state(page)).toHaveAttribute('aria-live', 'polite');
    });

    /*
     * The panel is drawn again when a save returns. The focus was put back on
     * the next field, without what had been typed in it by then.
     */
    test('text typed while the field before it saves stays, and is saved', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
        await page.evaluate(async () => {
            const d = window.dashboardInstance;
            d.settings.monitorNotifyPreset = 'pushover';
            await d.saveSettings();
            d.config.monitoringTab = 'notifications';
            await d.config.openConfigView('monitoring');
        });
        const token = page.locator('[data-behavior-field="monitorNotifyPushoverToken"]');
        const user = page.locator('[data-behavior-field="monitorNotifyPushoverUserKey"]');
        await expect(token).toBeVisible();

        // The first save is let go on its own; one the repaint itself sets off
        // waits, or its answer would put the lost text back.
        const gates = [0, 1].map(() => {
            let open = () => {};
            const held = new Promise((resolve) => { open = () => resolve(null); });
            return { held, open };
        });
        let posts = 0;
        await page.route('**/api/settings', async (route) => {
            if (route.request().method() === 'POST') await gates[Math.min(posts++, 1)].held;
            await route.fallback();
        });
        try {
            await token.fill('app-token');
            await token.press('Tab');
            await user.focus();
            await page.keyboard.type('u8f');
            // Chrome fires `change` on a field as it is taken off the page,
            // which stores the text by luck. Not counted on here.
            await user.evaluate((el) => {
                window.__drawnBefore = el;
                window.addEventListener('change', (e) => { if (e.target === el) e.stopImmediatePropagation(); }, true);
            });
            gates[0].open();
            await page.waitForFunction(() => window.__drawnBefore.isConnected === false);
            await expect(user).toBeFocused();
            await expect(user).toHaveValue('u8f');
            await page.keyboard.type('rest');
            gates[1].open();
            await expect(user).toHaveValue('u8frest');
            // Left without another key press: the browser fires no change for it.
            await user.blur();
            await expect.poll(async () => page.evaluate(async () =>
                window.dashboardInstance.settings.monitorNotifyPushoverUserKey)).toBe('u8frest');
            await expect(state(page)).toHaveClass(/is-saved/);
        } finally {
            gates.forEach((gate) => gate.open());
            await page.evaluate(async () => {
                const d = window.dashboardInstance;
                Object.assign(d.settings, { monitorNotifyPreset: '', monitorNotifyPushoverToken: '', monitorNotifyPushoverUserKey: '' });
                await d.saveSettings();
            });
        }
    });
});
