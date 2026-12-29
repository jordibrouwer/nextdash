// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * A command in a list says what it does: a name alone (":DOCKER") or its
 * group ("Settings & tools") told nobody that it shows your containers.
 */
test('every command has a sentence of its own, and the lists show it', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    await page.keyboard.press(':');
    const docker = page.locator('.search-match').filter({ has: page.locator('.search-match-shortcut', { hasText: /^:DOCKER$/ }) });
    await expect(docker.locator('.search-match-meta')).toHaveText('Show your containers');

    const missing = await page.evaluate(() => {
        const commands = window.dashboardInstance.searchComponent.commandsComponent;
        return Object.keys(commands.availableCommands).filter((name) => !commands.aboutCommand(name));
    });
    expect(missing).toEqual([]);

    // A plain word lists commands under its bookmarks, with the same sentence.
    const rows = await page.evaluate(() => window.dashboardInstance.searchComponent.commandsComponent.matchCommandNames('docker'));
    expect(rows[0]).toMatchObject({ shortcut: ':DOCKER', meta: 'Show your containers' });
});
