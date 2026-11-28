// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The list is read at start, for the unread badge; the inbox module is fetched
 * only when the view is opened (dashboard-inbox-loader.js).
 */
async function waitReady(page) {
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await page.waitForFunction(() => window.dashboardInstance?.activeView !== undefined, null, { timeout: 5_000 });
}

function tracksInboxScripts(page) {
    /** @type {string[]} */
    const requested = [];
    page.on('request', (req) => {
        const url = req.url();
        if (url.includes('dashboard-inbox.js') || url.includes('dashboard-inbox-triage.js')) {
            requested.push(url);
        }
    });
    return requested;
}

test.describe('inbox lazy load', () => {
    test('the start reads the list without fetching the module, and opening fetches it', async ({ page }) => {
        await markWhatsNewSeen(page);
        await page.goto('/');
        await waitReady(page);
        // One unread link to count, saved the way the page saves one.
        const added = await page.evaluate(async () => (await nextDashFetch('/api/inbox', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: `https://lazy-badge.example.test/${Date.now()}` }),
        })).status);
        expect(added).toBeLessThan(300);

        // Counted from a fresh start.
        const requested = tracksInboxScripts(page);
        await page.reload();
        await waitReady(page);
        await page.waitForFunction(() => window.dashboardInstance.inbox.unreadCount() > 0, null, { timeout: 15_000 });
        expect(await page.evaluate(() => window.dashboardInstance.inbox.items.length)).toBeGreaterThan(0);
        expect(requested).toEqual([]);

        await page.evaluate(() => window.dashboardInstance.inbox.openInboxView());
        await expect(page.locator('.inbox-layout')).toBeVisible();
        expect(requested.some((url) => url.includes('dashboard-inbox.js'))).toBe(true);
        expect(requested.some((url) => url.includes('dashboard-inbox-triage.js'))).toBe(true);
    });
});
