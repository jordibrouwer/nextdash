// @ts-check
const fs = require('fs');
const path = require('path');
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/*
 * Config -> Overview -> Streaks: the three rows, their bars and next marks,
 * and the emblem shelf. The numbers come from data/streaks.json, which is
 * written into the test server's data dir before the page loads (the server
 * reads it per request), so what is asserted is the real route and the real
 * card, not a routed response.
 */


function dayKey(offset) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Yesterday back to 20 days ago, today on top. Inbox: a gap 11 days ago, then 10 good days. Uptime: an outage 5 days ago. */
function seedLedger(ledgerPath) {
    const days = [];
    for (let offset = -20; offset <= 0; offset += 1) {
        days.push({
            date: dayKey(offset),
            inboxEmptyAtEnd: offset === -11 ? false : true,
            outageMinutes: offset === -5 ? 42 : 0,
            bookmarks: 120,
            inboxSeenAt: Date.now(),
        });
    }
    fs.writeFileSync(ledgerPath, JSON.stringify({ days }), { mode: 0o600 });
}

test.describe('Config overview streaks', () => {
    // Each worker has its own server and data dir (tests/worker-server.js).
    let ledgerPath = '';
    test.beforeEach(({ workerServer }) => {
        test.skip(!workerServer?.dataDir, 'needs a per-worker server with its own data dir');
        ledgerPath = path.join(workerServer.dataDir, 'streaks.json');
        seedLedger(ledgerPath);
    });
    test.afterEach(() => {
        if (ledgerPath) fs.rmSync(ledgerPath, { force: true });
    });

    test('three rows with bars and next marks, and a shelf of emblems', async ({ page }) => {
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.allBookmarks?.length > 0, null, { timeout: 15_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);

        await page.locator('.config-link a').click();
        await page.locator('[data-config-section="overview"]').click();

        const card = page.locator('.config-widget--streaks');
        await expect(card).toBeVisible();
        const rows = card.locator('.config-streak');
        await expect(rows).toHaveCount(3);

        // Inbox: 10 completed days since the gap, today not yet added.
        await expect(rows.nth(0).locator('.config-streak-value')).toHaveText('10 days');
        await expect(rows.nth(0).locator('.config-streak-next')).toContainText('Next mark: 30 days, 20 to go');
        await expect(rows.nth(0).locator('.config-streak-next')).toContainText('Today counts if it stays empty');
        expect(await rows.nth(0).locator('.config-streak-bar-fill').evaluate((el) => el.style.width)).toBe('33.3333%');

        // No outage: broken 5 days ago, four good days since.
        await expect(rows.nth(1).locator('.config-streak-value')).toHaveText('4 days');
        await expect(rows.nth(1).locator('.config-streak-next')).toContainText('Next mark: 7 days, 3 to go');
        expect(await rows.nth(1).locator('.config-streak-bar-fill').evaluate((el) => el.style.width)).toBe('57.1429%');

        // nextDash: a time since install and a mark to reach.
        await expect(rows.nth(2).locator('.config-streak-value')).toHaveText(/day/);
        await expect(rows.nth(2).locator('.config-streak-next')).toContainText('Next mark: 1 year');

        // Emblems: best streaks count, not only current ones.
        const emblems = card.locator('.config-emblem');
        await expect(emblems).toHaveCount(14);
        const earned = card.locator('.config-emblem.is-earned');
        // inbox 7d (best 10), no outage 7d (best 15), bookmarks 100.
        await expect(card.locator('[data-emblem="inbox-7"]')).toHaveClass(/is-earned/);
        await expect(card.locator('[data-emblem="uptime-7"]')).toHaveClass(/is-earned/);
        await expect(card.locator('[data-emblem="bookmarks-100"]')).toHaveClass(/is-earned/);
        await expect(card.locator('[data-emblem="inbox-30"]')).not.toHaveClass(/is-earned/);
        await expect(card.locator('[data-emblem="bookmarks-500"]')).not.toHaveClass(/is-earned/);
        const count = await earned.count();
        await expect(card.locator('.config-emblem-count')).toHaveText(`${count} of 14 emblems`);
        expect(count).toBeGreaterThanOrEqual(3);
    });

    test('a fresh ledger says counting starts today', async ({ page }) => {
        fs.writeFileSync(ledgerPath, JSON.stringify({ days: [{ date: dayKey(0), inboxEmptyAtEnd: true, outageMinutes: null, bookmarks: 3 }] }));
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.allBookmarks?.length > 0, null, { timeout: 15_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
        await page.locator('.config-link a').click();
        await page.locator('[data-config-section="overview"]').click();

        const card = page.locator('.config-widget--streaks');
        await expect(card).toContainText('Counting starts today.');
        await expect(card.locator('.config-streak-value').first()).toHaveText('0 days');
    });
    test('an outage today ends the uptime run: 0 days, an empty bar, and the hint says so', async ({ page }) => {
        // Twenty good days behind it, then 42 minutes of outage today.
        const days = [];
        for (let offset = -20; offset <= 0; offset += 1) {
            days.push({ date: dayKey(offset), inboxEmptyAtEnd: true, outageMinutes: offset === 0 ? 42 : 0, bookmarks: 120, inboxSeenAt: Date.now() });
        }
        fs.writeFileSync(ledgerPath, JSON.stringify({ days }), { mode: 0o600 });
        await page.goto('/');
        await page.waitForFunction(() => window.dashboardInstance?.allBookmarks?.length > 0, null, { timeout: 15_000 });
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
        await page.locator('.config-link a').click();
        await page.locator('[data-config-section="overview"]').click();

        const card = page.locator('.config-widget--streaks');
        await expect(card).toBeVisible();
        const uptime = card.locator('.config-streak').nth(1);
        await expect(uptime.locator('.config-streak-value')).toHaveText('0 days');
        await expect(uptime.locator('.config-streak-hint')).toHaveText('An outage today ended it');
        await expect(uptime.locator('.config-streak-next')).toContainText('Next mark: 7 days, 7 to go');
        expect(await uptime.locator('.config-streak-bar-fill').evaluate((el) => el.style.width)).toBe('0%');
        // The inbox row is untouched by it: twenty days, no today message about outages.
        await expect(card.locator('.config-streak').nth(0).locator('.config-streak-value')).toHaveText('20 days');
        // The emblems of the 20 good days stay earned: best streaks count.
        await expect(card.locator('[data-emblem="uptime-7"]')).toHaveClass(/is-earned/);
    });
});
