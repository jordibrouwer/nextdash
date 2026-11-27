// @ts-check
const { test, expect } = require('./fixtures');

test('a "new" label is only for an install older than the section', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    const labels = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        await d.config.openConfigView('overview');
        const ask = (firstRunAt) => {
            Object.assign(d.settings, { firstRunInstall: false, firstRunAt });
            return d.config.isNewSection('status-page');
        };
        return { older: ask(0), later: ask(Date.parse('2099-01-01')) };
    });
    expect(labels).toEqual({ older: true, later: false });
});
