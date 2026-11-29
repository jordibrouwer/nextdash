// The highlights of v1.35.0: the emergency page (the downloaded file itself)
// and the history of a page. See tests/whats-new-media.spec.js.
module.exports = {
    shots: [
        {
            slug: 'emergency-page',
            kind: 'image',
            alt: 'The emergency page opened from the downloaded file: every link grouped by page and category, with a search box',
            async setup(page, { openDashboard, settle }) {
                await openDashboard(page);
                await page.locator('.config-link-anchor').click();
                await page.locator('[data-config-section="data-backups"]').click();
                await page.locator('.config-subtab', { hasText: 'Backups' }).first().click();
                await settle(page);
                const [download] = await Promise.all([
                    page.waitForEvent('download'),
                    page.locator('[data-backup-action="emergency-export"]').click(),
                ]);
                const file = `${await download.path()}.html`;
                await download.saveAs(file);
                await page.goto(`file://${file}`);
                await page.locator('input').first().waitFor();
            },
        },
        {
            slug: 'page-history',
            kind: 'video',
            alt: 'The history of a page: Restore on the newest row brings a deleted bookmark back onto the dashboard',
            async setup(page, { openDashboard, settle }) {
                await openDashboard(page);
                await page.locator('.library-link-anchor').click();
                const row = page.locator('#config-bm-list .config-bm-row', { hasText: 'github.com' }).first();
                await row.waitFor();
                await settle(page);
                await row.click();
                await page.keyboard.press('Escape');
                await page.keyboard.press('d');
                await page.locator('#config-confirm-modal [data-confirm="ok"]').click();
                await page.locator('#app-notification.show').waitFor({ state: 'hidden', timeout: 20_000 }).catch(() => {});
                await page.keyboard.press('1');
                await page.locator('#dashboard-layout .bookmark-link').first().waitFor();
                await settle(page);
                // The delete's own toast would sit over the restore.
                await page.getByText('Bookmark deleted').first().waitFor({ state: 'hidden', timeout: 40_000 });
                // The window itself, as History… and Find settings both open it.
                await page.evaluate(() => window.dashboardInstance.persistence.openPageHistory());
                await page.locator('.page-history-box').waitFor();
                // Pacing for the capture, not a condition: the window finishes rising.
                await page.waitForTimeout(900);
            },
            async act(page) {
                // Pacing for the capture, not a condition: the list is read before the click.
                await page.waitForTimeout(1_200);
                await page.locator('.page-history-box').getByRole('button', { name: 'Restore' }).first().click();
                // Pacing for the capture, not a condition: the bookmark is seen back.
                await page.waitForTimeout(2_800);
            },
        },
    ],
};
