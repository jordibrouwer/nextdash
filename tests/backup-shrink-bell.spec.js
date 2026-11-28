// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * A newest backup with far fewer bookmarks than the last full one: the bell row
 * and the mark in Config → Data & backups. The server answers are mocked
 * (auto_backup_retention_test.go covers the rotation and the routes); this
 * checks that the row says both counts, that "That is right" posts the backup's
 * name and the row goes, that there is no row when nothing shrank, and that a
 * shrunk backup is marked in the list.
 */

const ROW = '.notification-bell-row[data-bell-id="backup-shrunk"]';
const SHRUNK = 'nextdash-auto-backup-2026-11-20T030000Z.zip';
const FULL = 'nextdash-auto-backup-2026-11-13T030000Z.zip';

async function load(page, state) {
    state.posts = [];
    await page.route('**/api/auto-backups/shrink', (route) => route.fulfill({
        json: state.shrunk
            ? { shrunk: true, name: SHRUNK, createdAt: '2026-11-20T03:00:00Z', bookmarks: 120, fullName: FULL, fullBookmarks: 900 }
            : { shrunk: false },
    }));
    await page.route('**/api/auto-backups/shrink-ok*', async (route) => {
        state.posts.push(new URL(route.request().url()).searchParams.get('name'));
        state.shrunk = false;
        await route.fulfill({ json: { status: 'success' } });
    });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0 && window.NotificationBell && window.BackupShrinkBellSource, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => {
        // A "No" said in a test must not reach the shared ./data.
        window.DiscoverabilityState.schedulePersist = () => {};
    });
}

async function openFresh(page) {
    await page.evaluate(() => window.BackupShrinkBellSource.refresh());
    await page.evaluate(() => window.NotificationBell.open());
}

test.describe('a shrunk backup', () => {
    test('the bell names both counts, and That is right answers it', async ({ page }) => {
        const state = { shrunk: true };
        await load(page, state);
        await openFresh(page);
        const row = page.locator(ROW);
        await expect(row).toContainText('120');
        await expect(row).toContainText('900');
        await expect(row).toHaveClass(/is-quiet/);
        await expect(row.getByRole('button', { name: 'Backups' })).toBeVisible();
        await row.getByRole('button', { name: 'That is right' }).click();
        await expect.poll(() => state.posts).toEqual([SHRUNK]);
        await openFresh(page);
        await expect(page.locator(ROW)).toHaveCount(0);
    });

    test('no row when nothing shrank', async ({ page }) => {
        await load(page, { shrunk: false });
        await openFresh(page);
        await expect(page.locator('.notification-bell-panel')).toBeVisible();
        await expect(page.locator(ROW)).toHaveCount(0);
    });

    test('the list marks a shrunk backup and says what is kept', async ({ page }) => {
        await page.route('**/api/auto-backups', (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            return route.fulfill({
                json: {
                    enabled: true, keep: 3, keepWeeks: 4, keepMonths: 6, intervalDays: 7, dir: '/backups', insideDataDir: false,
                    backups: [
                        { name: SHRUNK, size: 2048, createdAt: '2026-11-20T03:00:00Z', bookmarks: 120, pages: 2, shrunk: true },
                        { name: FULL, size: 4096, createdAt: '2026-11-13T03:00:00Z', bookmarks: 900, pages: 2 },
                    ],
                },
            });
        });
        await load(page, { shrunk: false });
        await page.evaluate(() => window.dashboardInstance.config.openConfigView('data-backups'));
        await page.waitForSelector('#config-backup-list', { state: 'attached', timeout: 15_000 });
        const list = page.locator('#config-backup-list');
        await expect(list.locator(`[data-backup-row="${SHRUNK}"] [data-backup-shrunk]`)).toHaveCount(1);
        await expect(list.locator(`[data-backup-row="${FULL}"] [data-backup-shrunk]`)).toHaveCount(0);
        await expect(list.locator('.config-panel-note').first()).toContainText('4 weeks');
    });
});
