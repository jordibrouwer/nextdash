// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * A release is not published until the three places a reader meets it agree:
 * the version the overview reports, the spotlight that says what is new, and
 * the What's new modal. This is that check for v1.3.2, done through the views
 * rather than by reading the files.
 */

async function openOverview(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('overview'));
    await page.waitForSelector('.config-overview-panels', { timeout: 15_000 });
}

/**
 * The stream is on About now, not on the overview (v1.10.0).
 *
 * The overview says what the collection is; the news it used to open with --
 * release rows, spotlights and the site's posts -- is a page of its own, with
 * the unread count and the per-source filter. Through the tab itself, because
 * openConfigView resets which one is showing.
 */
async function openNews(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => window.dashboardInstance.config.openConfigView('about'));
    await page.click('[data-about-tab="news"]');
    await page.waitForSelector('.config-news-panel', { timeout: 15_000 });
}

/**
 * Version-agnostic on purpose: it reads the release the app itself reports, so
 * shipping v1.3.4 does not send someone editing a spec named after v1.3.2.
 */
test.describe('the current release as the reader meets it', () => {
    test('the release number is on the page, once', async ({ page }) => {
        // The update bar reads GitHub; a rate limit or an offline runner would
        // otherwise decide whether this test passes. What is under test is the
        // page, not the network, so the answer is stubbed.
        await page.route('**/api/update-status*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ current: 'v1.3.3', latest: 'v1.3.3', checkedAt: Date.now(), upToDate: true }),
        }));
        await openOverview(page);

        // The update bar is a notice now, drawn only when there is a newer
        // release, so on a current install the version lives in the Version
        // panel -- About has no version line by decision, and this is the one
        // place in config that names the running release.
        const panel = page.locator('.config-widget--version');
        await expect(panel).toContainText('v1.3.3', { timeout: 15_000 });
        await expect(panel.locator('.config-widget-dot')).toHaveClass(/config-widget-dot--good/);
        await expect(page.locator('.config-overview-panels')).not.toContainText('Latest update');
    });

    test('behind the newest release, the panel says which one is out', async ({ page }) => {
        await page.route('**/api/update-status*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                enabled: true, current: 'v1.3.3', latest: 'v1.4.0', updateAvailable: true,
                releaseUrl: 'https://github.com/jordibrouwer/nextdash/releases/tag/v1.4.0', checkedAt: Date.now(),
            }),
        }));
        await openOverview(page);

        const panel = page.locator('.config-widget--version');
        await expect(panel.locator('.config-widget-dot')).toHaveClass(/config-widget-dot--crit/, { timeout: 15_000 });
        await expect(panel.locator('.config-overview-version--behind a')).toHaveText('v1.4.0');
    });

    // GitHub's hourly limit was why the check "did not work" for users, and
    // "Could not reach GitHub" said nothing about it.
    test('a failed check says why, and when it asks again', async ({ page }) => {
        const retryAt = new Date(2026, 9, 6, 17, 11).getTime();
        await page.route('**/api/update-status*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                enabled: true, current: 'v1.3.3', checkedAt: Date.now(),
                error: 'GitHub API rate limit reached (HTTP 403)', errorCode: 'rate-limited', retryAt,
            }),
        }));
        await openOverview(page);

        const reason = page.locator('.config-widget--version .config-overview-version-error');
        const time = await page.evaluate((ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), retryAt);
        await expect(reason).toContainText('hourly request limit', { timeout: 15_000 });
        await expect(reason).toContainText(time);
        await expect(reason).toContainText('Config → Containers');
        await expect(page.locator('.config-widget--version .config-widget-dot')).not.toHaveClass(/--good|--crit/);
    });

    test('the stream leads with the release and its new setting', async ({ page }) => {
        await openNews(page);
        const currentTag = String(await page.evaluate(() => window.NEXTDASH_WHATS_NEW_RELEASE)).replace(/^.*-v/, 'v');
        /*
         * The dated stream, not the back catalogue under it: About draws both
         * as .config-news-stream, and only the first is the one a release
         * arrives in.
         */
        const stream = page.locator('.config-news-panel .config-news-stream').first();
        await expect(stream).toBeVisible({ timeout: 15_000 });
        // The carousel is gone: what was one of forty-nine spotlights is now a
        // dated row beside the release it shipped in.
        await expect(page.locator('.config-new-features-panel')).toHaveCount(0);
        await expect(stream).toContainText(currentTag);

        // A feature row leads where its own button says it does — read from the
        // button rather than named here, so the spec survives the next release
        // putting a different feature at the top.
        const button = page.locator('.config-news-panel .config-news-item[data-news-source="feature"] .config-news-go').first();
        const target = JSON.parse(await button.getAttribute('data-overview-go'));
        await button.click();
        // Two shapes lead somewhere different: a section stays inside config,
        // while a view leaves it for health or the inbox. Which one the top
        // feature uses is the release's business, not this spec's.
        if (target.editMode) {
            // The feature is edit mode itself: the button leaves config and switches the mode on.
            await expect(page.locator('body[data-edit-mode="on"]')).toHaveCount(1, { timeout: 10_000 });
        } else if (target.openBookmarkForm) {
            // A third shape: the feature is the bookmark form itself, so the
            // button leaves config and opens it.
            await expect(page.locator('#bookmark-form-modal')).toHaveClass(/show/, { timeout: 10_000 });
        } else if (target.closeConfig) {
            // The grid is what closing config reveals; it has no `dashboard-layout` class.
            await expect(page.locator('#dashboard-layout.config-layout')).toHaveCount(0, { timeout: 10_000 });
        } else if (target.view) {
            // Health has no view of its own: it opens the Bookmarks view, whose layout is called library.
            const layout = ['health', 'bookmarks'].includes(target.view) ? 'library' : target.view;
            await expect.poll(() => page.evaluate(() =>
                document.getElementById('dashboard-layout')?.className || ''), { timeout: 10_000 })
                .toContain(`${layout}-layout`);
        } else {
            await expect.poll(() => page.evaluate(() => window.dashboardInstance.config.section), { timeout: 10_000 })
                .toBe(target.section);
        }
    });

    test('the modal opens on the current release and reads as prose', async ({ page }) => {
        await openOverview(page);
        const currentTag = String(await page.evaluate(() => window.NEXTDASH_WHATS_NEW_RELEASE)).replace(/^.*-v/, 'v');
        await page.evaluate(() => window.dashboardInstance.config.openWhatsNew());
        const modal = page.locator('.whats-new-modal');
        await expect(modal).toBeVisible({ timeout: 15_000 });
        await expect(modal).toContainText(currentTag, { timeout: 15_000 });

        const text = await modal.innerText();
        // The modal is written for the reader: no filenames, no identifiers,
        // and no Docs section — release plumbing lives in the changelog.
        expect(text.match(/[\w-]+\.(js|css|go|json)\b/) || []).toEqual([]);
        expect((text.match(/\b\w+\(\)/) || [])).toEqual([]);
        expect(text).not.toMatch(/^Docs$/m);
    });
});
