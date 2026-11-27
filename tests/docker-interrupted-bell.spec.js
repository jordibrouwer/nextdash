// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * Container updates cut off halfway, in the bell. The list and the actions are
 * mocked (docker_interrupted_test.go covers the server); this checks that each
 * state gets its row and buttons, that a button posts the old container's id,
 * and that a refused action brings the row back with the reason.
 */

const DOWN = '.notification-bell-row[data-bell-id="docker-interrupted-down"]';
const STOPPED = '.notification-bell-row[data-bell-id="docker-interrupted-stopped"]';
const LEFTOVER = '.notification-bell-row[data-bell-id="docker-interrupted-leftover"]';

const item = (kase, name) => ({
    name, oldId: `${name}-old-id`, oldName: `${name}-nextdash-old-1764000000`, oldState: 'exited', at: 1764000000000, case: kase,
});

async function load(page, state) {
    state.posts = [];
    await page.route('**/api/docker/interrupted', (route) => route.fulfill({ json: { items: state.items, control: true } }));
    await page.route('**/api/docker/interrupted/*', async (route) => {
        const action = route.request().url().split('/').pop();
        const body = JSON.parse(route.request().postData() || '{}');
        state.posts.push({ action, id: body.id });
        if (state.refuse) {
            await route.fulfill({ status: 403, json: { reason: state.refuse } });
            return;
        }
        state.items = state.items.filter((i) => i.oldId !== body.id);
        await route.fulfill({ json: { ok: true } });
    });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0 && window.NotificationBell && window.DockerInterruptedBellSource, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => {
        // A "No" said in a test must not reach the shared ./data.
        window.DiscoverabilityState.schedulePersist = () => {};
    });
}

async function openFresh(page) {
    await page.evaluate(() => window.DockerInterruptedBellSource.refresh());
    await page.evaluate(() => window.NotificationBell.open());
}

test.describe('interrupted container updates in the bell', () => {
    test('each state has its row and buttons', async ({ page }) => {
        const state = { items: [item('missing', 'sonarr'), item('stopped', 'radarr'), item('leftover', 'plex')] };
        await load(page, state);
        await openFresh(page);
        const down = page.locator(DOWN);
        await expect(down).toContainText('sonarr is down');
        await expect(down.getByRole('button', { name: 'Put it back' })).toBeVisible();
        await expect(down.getByRole('button', { name: 'Start the new one' })).toHaveCount(0);
        const stopped = page.locator(STOPPED);
        await expect(stopped).toContainText('radarr');
        await expect(stopped.getByRole('button', { name: 'Put it back' })).toBeVisible();
        await expect(stopped.getByRole('button', { name: 'Start the new one' })).toBeVisible();
        const leftover = page.locator(LEFTOVER);
        await expect(leftover).toContainText('plex-nextdash-old-1764000000');
        await expect(leftover.getByRole('button', { name: 'Remove the old one' })).toBeVisible();
        await expect(leftover.getByRole('button', { name: 'Put it back' })).toHaveCount(0);
        // Only the ones that leave a service down are red.
        await expect(down).toHaveClass(/is-urgent/);
        await expect(stopped).toHaveClass(/is-urgent/);
        await expect(leftover).toHaveClass(/is-quiet/);
    });

    test('Put it back posts the old container and the row goes', async ({ page }) => {
        const state = { items: [item('missing', 'sonarr')] };
        await load(page, state);
        await openFresh(page);
        await page.locator(DOWN).getByRole('button', { name: 'Put it back' }).click();
        await expect.poll(() => state.posts).toEqual([{ action: 'restore', id: 'sonarr-old-id' }]);
        await openFresh(page);
        await expect(page.locator(DOWN)).toHaveCount(0);
    });

    test('Start the new one finishes the update', async ({ page }) => {
        const state = { items: [item('stopped', 'radarr')] };
        await load(page, state);
        await openFresh(page);
        await page.locator(STOPPED).getByRole('button', { name: 'Start the new one' }).click();
        await expect.poll(() => state.posts).toEqual([{ action: 'finish', id: 'radarr-old-id' }]);
    });

    test('without Docker control the reason is shown and the row comes back', async ({ page }) => {
        const state = { items: [item('missing', 'sonarr')], refuse: 'docker-control-off' };
        await load(page, state);
        await openFresh(page);
        await page.locator(DOWN).getByRole('button', { name: 'Put it back' }).click();
        await expect(page.locator('#app-notification')).toContainText('NEXTDASH_DOCKER_CONTROL=1');
        await openFresh(page);
        await expect(page.locator(DOWN)).toBeVisible();
    });
});
