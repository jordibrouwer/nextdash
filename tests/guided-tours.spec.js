// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, prepareDashboardInteraction } = require('./e2e-helpers');
const { mockDocker } = require('./helpers/docker-mock');

/**
 * No guided tour starts by itself; the view's Tour button carries a dot until
 * the tour is seen or the view was visited three times; a tour closes when its
 * view is left; Help lists them all.
 */

const ALL = ['dashboardTutorialV3', 'inboxTutorialV3', 'bookmarksTutorialV1', 'containersTutorialV3',
    'glancesTutorialV1', 'widgetsTutorialV2', 'monitoringTutorialV1', 'unraidTutorialV1', 'assistantTutorialV1'];
const INBOX = 'inboxTutorialV3';
const anyTour = (page) => page.locator('#app-modal.show .modal[class*="-tutorial-modal"]');
const inboxTour = (page) => page.locator('#app-modal.show .inbox-tutorial-modal');
const inboxButton = (page) => page.locator('.inbox-actions-own [data-inbox-tour]');
const seen = (page, id = INBOX) => page.evaluate((tip) => window.DiscoverabilityState.hasSeenTip(tip), id);

/** The dashboard with every tour unseen, as on a first visit. */
async function openDashboard(page) {
    await page.addInitScript((ids) => { window.__e2eWantTours = ids; }, ALL);
    await mockDocker(page);
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await prepareDashboardInteraction(page);
    await page.evaluate((ids) => {
        const d = window.dashboardInstance;
        d.settings.inboxEnabled = true;
        d.settings.enableSessionTips = true;
        d.settings.enableSectionTours = true;
        d.settings.onboardingCompleted = true;
        ids.forEach((id) => window.DiscoverabilityState.forgetTip(id, { persist: false }));
    }, ALL);
}

async function visitInbox(page) {
    await page.evaluate(() => { window.location.hash = 'inbox'; });
    await expect(page.locator('.inbox-layout')).toBeVisible({ timeout: 15_000 });
}

async function leaveForDashboard(page) {
    await page.evaluate(() => window.dashboardInstance.inbox.closeInboxView());
    await expect(page.locator('body')).toHaveAttribute('data-active-view', 'bookmarks');
}

test.describe('no tour starts by itself', () => {
    test('not on the dashboard, in a view, or in a Config section', async ({ page }) => {
        test.setTimeout(60_000);
        await openDashboard(page);
        // The dashboard tour used to come 1.5 s after load.
        await page.waitForTimeout(2500);
        await expect(anyTour(page)).toHaveCount(0);
        for (const hash of ['inbox', 'bookmarks', 'docker', 'config/widgets', 'config/monitoring',
            'config/unraid', 'config/assistant']) {
            await page.evaluate((h) => { window.location.hash = h; }, hash);
            // A fixed wait: nothing must appear, so there is nothing to wait for.
            await page.waitForTimeout(1200);
            await expect(anyTour(page), hash).toHaveCount(0);
        }
    });
});

test.describe('the dot on the Tour button', () => {
    test('stays for three visits, then goes', async ({ page }) => {
        await openDashboard(page);
        for (let visit = 1; visit <= 4; visit += 1) {
            await visitInbox(page);
            if (visit <= 3) await expect(inboxButton(page), `visit ${visit}`).toHaveAttribute('data-tour-new', '');
            else await expect(inboxButton(page)).not.toHaveAttribute('data-tour-new', '');
            await leaveForDashboard(page);
        }
        expect(await seen(page)).toBe(false);
    });

    test('counts a visit that is the page load itself', async ({ page }) => {
        await openDashboard(page);
        await page.goto('/#inbox');
        await expect(page.locator('.inbox-layout')).toBeVisible({ timeout: 15_000 });
        // Only the load after this counts: it opens the view during start-up.
        await page.evaluate(() => localStorage.removeItem('nextdash:tour-visits'));
        await page.reload();
        await expect(page.locator('.inbox-layout')).toBeVisible({ timeout: 15_000 });
        const count = await page.evaluate((id) => JSON.parse(localStorage.getItem('nextdash:tour-visits') || '{}')[id], INBOX);
        expect(count).toBeGreaterThan(0);
    });

    test('goes once the tour has been seen', async ({ page }) => {
        await openDashboard(page);
        await visitInbox(page);
        await expect(inboxButton(page)).toHaveAttribute('data-tour-new', '');
        await inboxButton(page).click();
        await expect(inboxTour(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#app-modal.show')).toHaveCount(0);
        await expect(inboxButton(page)).not.toHaveAttribute('data-tour-new', '');
    });

    test('is on the Bookmarks, Containers and Config buttons too', async ({ page }) => {
        await openDashboard(page);
        for (const [hash, button] of [
            ['bookmarks', '[data-bm-tour]'],
            ['docker', '[data-docker-tour]'],
            ['config/widgets', '[data-widgets-tour]'],
            ['config/monitoring', '[data-monitoring-tour]'],
        ]) {
            await page.evaluate((h) => { window.location.hash = h; }, hash);
            await expect(page.locator(button), hash).toHaveAttribute('data-tour-new', '', { timeout: 15_000 });
        }
    });

    test('is off with the section tours switch', async ({ page }) => {
        await openDashboard(page);
        await page.evaluate(() => { window.dashboardInstance.settings.enableSectionTours = false; });
        await visitInbox(page);
        await expect(inboxButton(page)).toBeVisible();
        await expect(inboxButton(page)).not.toHaveAttribute('data-tour-new', '');
    });
});

test.describe('a tour closes when its view is left', () => {
    async function openInboxTour(page) {
        await openDashboard(page);
        await page.locator('#page-nav-inbox-btn').click();
        await expect(page.locator('.inbox-layout')).toBeVisible({ timeout: 15_000 });
        // The Tour button, unless a tour already came up on its own.
        await page.waitForTimeout(700);
        if (!(await inboxTour(page).count())) await inboxButton(page).click();
        await expect(inboxTour(page)).toBeVisible();
    }

    test('by a new address', async ({ page }) => {
        await openInboxTour(page);
        await page.evaluate(() => { window.location.hash = 'bookmarks'; });
        await expect(page.locator('body')).toHaveAttribute('data-active-view', 'library');
        await expect(page.locator('#app-modal.show')).toHaveCount(0);
        expect(await seen(page)).toBe(true);
    });

    test('by the back button', async ({ page }) => {
        await openInboxTour(page);
        await page.goBack();
        await expect(page.locator('body')).toHaveAttribute('data-active-view', 'bookmarks');
        await expect(page.locator('#app-modal.show')).toHaveCount(0);
        expect(await seen(page)).toBe(true);
    });

    test('by another Config section', async ({ page }) => {
        await openDashboard(page);
        await page.evaluate(() => { window.location.hash = 'config/widgets'; });
        await page.locator('[data-widgets-tour]').click();
        await expect(page.locator('#app-modal.show .widgets-tutorial-modal')).toBeVisible();
        await page.evaluate(() => { window.location.hash = 'config/monitoring'; });
        await expect(page.locator('#app-modal.show')).toHaveCount(0);
        expect(await seen(page, 'widgetsTutorialV2')).toBe(true);
    });
});

test.describe('Help lists every tour', () => {
    async function openList(page) {
        await openDashboard(page);
        await page.evaluate(() => { window.location.hash = 'config/help/inbox'; });
        await expect(page.locator('.config-tour-list')).toBeVisible({ timeout: 15_000 });
    }
    const row = (page, id) => page.locator(`[data-tour-row="${id}"]`);

    test('with seen state', async ({ page }) => {
        await openList(page);
        const count = await page.evaluate(() => window.dashboardInstance.config.instance.constructor.GUIDED_TOURS.length);
        await expect(page.locator('[data-tour-row]')).toHaveCount(count);
        await expect(row(page, INBOX).locator('.config-tour-state')).toHaveText('Not seen');
    });

    for (const [id, cls] of [
        ['dashboardTutorialV3', 'dashboard'], ['keyboardTutorialV1', 'keyboard'], [INBOX, 'inbox'],
        ['bookmarksTutorialV1', 'bookmarks'], ['containersTutorialV3', 'containers'],
        ['glancesTutorialV1', 'glances'], ['widgetsTutorialV2', 'widgets'],
        ['monitoringTutorialV1', 'monitoring'], ['unraidTutorialV1', 'unraid'],
        ['assistantTutorialV1', 'assistant'],
    ]) {
        test(`Start plays the ${cls} tour, and it stays up`, async ({ page }) => {
            await openList(page);
            await row(page, id).locator('button').click();
            const tour = page.locator(`#app-modal.show .${cls}-tutorial-modal`);
            await expect(tour).toBeVisible({ timeout: 15_000 });
            // A late repaint of the view must not take it down.
            await page.waitForTimeout(1000);
            await expect(tour).toBeVisible();
        });
    }
});

test.describe('a tour asked for from the dashboard, before Config has loaded', () => {
    for (const [id, cls] of [['widgetsTutorialV2', 'widgets'], ['bookmarksTutorialV1', 'bookmarks']]) {
        test(`plays the ${cls} tour`, async ({ page }) => {
            await openDashboard(page);
            await page.evaluate((tip) => { void window.dashboardInstance.config.replayTour(tip); }, id);
            await expect(page.locator(`#app-modal.show .${cls}-tutorial-modal`)).toBeVisible({ timeout: 15_000 });
        });
    }
});
