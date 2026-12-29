// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * A release can be recorded without being announced.
 *
 * The release tag, Config → Overview → Latest update and the What's new modal
 * all read the first entry of the what's-new index, and a Go test ties the tag
 * to it — so a docs-only or maintenance release cannot simply be left out of the
 * index without rolling the other two back to the previous version. The
 * hideFromModal flag keeps the entry in the index, and out of the modal.
 */

async function loadDashboard(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.allBookmarks?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

test.describe('a release flagged hideFromModal', () => {
    test('is still the newest entry in the index when flagged', async ({ page }) => {
        await page.route('**/static/data/whats-new/index.json*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([
                {
                    id: 'v2026.09.9',
                    tag: 'v2026.09.9',
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                    hideFromModal: true,
                },
                {
                    id: 'v2026.09.2',
                    tag: 'v2026.09.2',
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                },
            ]),
        }));

        await page.goto('/');
        const index = await page.evaluate(async () => {
            const res = await fetch('/static/data/whats-new/index.json');
            return res.json();
        });
        expect(index[0].id).toBe('v2026.09.9');
        expect(index[0].hideFromModal).toBe(true);
    });

    test('names the release in Config → Help', async ({ page }) => {
        await page.route('**/static/data/whats-new/index.json*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([
                {
                    id: 'v2026.09.9',
                    tag: 'v2026.09.9',
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                    hideFromModal: true,
                },
                {
                    id: 'v2026.09.2',
                    tag: 'v2026.09.2',
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                },
            ]),
        }));

        // The panel renders the release itself, not just its tag, so the file the
        // index points at has to exist too — without this the fetch 404s and the
        // panel falls back to "Release notes are not available".
        await page.route('**/static/data/whats-new/v2026.09.9.json*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({
                tag: 'v2026.09.9',
                date: 'August 2026',
                releasedAt: '2026-08-04',
                modalLead: 'A maintenance release recorded but not announced.',
                sections: [],
            }),
        }));

        await loadDashboard(page);
        // Help's version heading reads the same index, and is where the release
        // number lives now that the overview's Latest update panel is gone —
        // it said what the update bar above it already said, with the site's
        // own post about the release a click away in its place.
        await page.evaluate(async () => {
            const c = window.dashboardInstance.config;
            await c.openConfigView('help');
            c.helpTab = 'start';
            c.render();
        });
        await expect.poll(() => page.evaluate(() =>
            document.getElementById('config-help-body')?.innerText || ''), { timeout: 15_000 })
            .toContain('2026.09.9');
    });

    test('does not appear in the What\'s new modal', async ({ page }) => {
        await page.route('**/static/data/whats-new/index.json*', (route) => route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify([
                {
                    id: 'v2026.09.9',
                    tag: 'v2026.09.9',
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                    hideFromModal: true,
                },
                {
                    id: 'v2026.09.2',
                    tag: 'v2026.09.2',
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                },
            ]),
        }));

        // Both fixture releases need a file behind them: the modal renders the
        // release it leads with, and the shipped tree carries v1.x only.
        for (const id of ['v2026.09.9', 'v2026.09.2']) {
            await page.route(`**/static/data/whats-new/${id}.json*`, (route) => route.fulfill({
                contentType: 'application/json',
                body: JSON.stringify({
                    tag: id,
                    date: 'August 2026',
                    releasedAt: '2026-08-04',
                    modalLead: `Fixture notes for ${id}.`,
                    sections: [{ title: 'Fixture', items: [{ badge: 'fix', text: 'A fixture item.' }] }],
                }),
            }));
        }

        await loadDashboard(page);
        await page.evaluate(() => window.dashboardInstance.config.openWhatsNew());
        const modal = page.locator('.whats-new-modal');
        await expect(modal).toBeVisible({ timeout: 15_000 });

        const readTags = () => modal.evaluate((m) => [...new Set(
            [...m.querySelectorAll('*')]
                .filter((e) => e.childElementCount === 0)
                .map((e) => e.textContent.trim())
                .filter((t) => /^v2026\.\d/.test(t)),
        )]);
        await expect.poll(readTags).toContain('v2026.09.2');
        // The held-back release must be absent; if it were drawn it would be
        // drawn with the rest, but give a late render a moment before looking.
        await page.waitForTimeout(400);
        const tags = await readTags();
        expect(tags).toContain('v2026.09.2');
        expect(tags).not.toContain('v2026.09.9');
    });

    // The cases above prove the mechanism against a fixture. This one asserts
    // what the shipped files do with it. v1.13.1, v1.13.5 and v1.13.6 were held
    // back when they shipped; v1.13.7 brought them back in. v1.17.5 does the
    // same for v1.17.4, v1.17.3, v1.17.1, v1.15.4 and v1.15.1: it leads the
    // modal, and every release before it shows under it; v1.18.0 leads now,
    // with v1.17.5 under it. v1.18.1 was held back; v1.18.2 leads now and
    // brings it back in, so nothing in the index is held back. v1.18.3 leads now,
    // with v1.18.2 under it. v1.18.4 leads now, with v1.18.3 under it.
    // v1.18.4.1 was held back, so v1.18.4 kept leading; v1.19.0 leads now, with
    // v1.18.4 under it, and v1.18.4.1 stays the one held back. v1.19.1 is held
    // back too, so v1.19.0 keeps leading, and so is v1.19.2. v1.19.3 was never tagged,
    // so v1.19.4 led and brought all three back in, so nothing in the index is held back.
    // v1.19.5 led, with v1.19.4 under it; v1.19.6 led with v1.19.5 under it;
    // v1.19.7 led, with v1.19.6 under it; v1.19.8 led, with v1.19.7 under it;
    // v1.19.9 led, with v1.19.8 under it. v1.19.10 was held back, so v1.19.9 kept leading, and so was v1.19.11.
    // v1.20.0 led, with v1.19.9 under it, and brought v1.19.10 and v1.19.11 back in;
    // v1.20.1 led, with v1.20.0 under it. v1.20.2 and v1.20.3 were held back, so v1.20.1 kept leading;
    // v1.25.0 led, with v1.24.0 under it (v1.24.1 and v1.24.2 stay held back); v1.26.0 led, with v1.25.0 under it; v1.27.0 led, with v1.26.0 under it (v1.26.1 stays held back); v1.27.1, v1.27.2, v1.27.3 and v1.27.4 were held back, so v1.27.0 kept leading; v1.28.0 led, with v1.27.0 under it; v1.28.1 led, with v1.28.0 under it; v1.28.2 led, with v1.28.1 under it; v1.28.3 was held back, so v1.28.2 keeps leading; v1.29.0 led, with v1.28.2 under it; v1.29.1 and v1.29.2 were held back, so v1.29.0 kept leading; v1.30.0 led, with v1.29.0 under it; v1.31.0 leads, with v1.30.0 under it.
    // v1.22.4 led and brought every held-back release into the modal; nothing is flagged hideFromModal any more. v1.22.5 led, with v1.22.4 under it; v1.23.0 led, with v1.22.5 under it; v1.24.0 leads now, with v1.23.0 under it. v1.24.1 and v1.24.2 were held back, so v1.24.0 keeps leading.
    // v1.21.0 led, with v1.20.1 under it; v1.21.1 led, with v1.21.0 under it. v1.21.2 and v1.21.3 were held back, so v1.21.1 kept leading; v1.22.0 leads now, with v1.21.1 under it. v1.22.1, v1.22.2 and v1.22.3 were held back, so v1.22.0 keeps leading.
    // v1.35.0 led, with v1.34.0 under it; v1.35.1 led, with v1.35.0 under it; v1.36.0 led, with v1.35.1 under it; v1.37.0 led, with v1.36.0 under it; v1.38.0 led, with v1.37.0 under it; v1.39.0 led, with v1.38.0 under it; v1.39.1 was held back, so v1.39.0 keeps leading.
    test('v1.39.0 leads the modal with v1.38.0, v1.37.0, v1.36.0, v1.35.1, v1.35.0, v1.34.0 and v1.33.0 under it, v1.39.1, v1.33.1, v1.29.2, v1.29.1, v1.28.3, v1.27.4, v1.27.3, v1.27.2, v1.27.1, v1.26.1, v1.25.1, v1.24.1 and v1.24.2 are held back, and every release before it shows under it', async ({ page }) => {
        await loadDashboard(page);

        const index = await page.evaluate(async () =>
            (await fetch('/static/data/whats-new/index.json')).json());

        // v1.39.1 is the newest release and held back, so v1.39.0 leads the modal; v1.27.4 and the patches before it stay held back.
        expect(index[0].tag).toBe('v1.39.1');
        expect(index.find((e) => !e.hideFromModal).tag).toBe('v1.39.0');
        expect(index.filter((e) => e.hideFromModal).map((e) => e.tag)).toEqual(['v1.39.1', 'v1.33.1', 'v1.29.2', 'v1.29.1', 'v1.28.3', 'v1.27.4', 'v1.27.3', 'v1.27.2', 'v1.27.1', 'v1.26.1', 'v1.25.1', 'v1.24.2', 'v1.24.1']);

        await page.evaluate(() => window.dashboardInstance.config.openWhatsNew());
        const modal = page.locator('.whats-new-modal');
        await expect(modal).toBeVisible({ timeout: 15_000 });

        const shownTags = () => modal.evaluate((m) => [...new Set(
            [...m.querySelectorAll('*')]
                .filter((e) => e.childElementCount === 0)
                .map((e) => e.textContent.trim())
                // Three parts or four: a hotfix tag is v1.3.3.5.
                .filter((t) => /^v\d+\.\d+\.\d+(\.\d+)?$/.test(t)),
        )]);
        await expect.poll(shownTags).toContain('v1.39.0');
        await expect.poll(shownTags).toContain('v1.37.0');
        await expect.poll(shownTags).toContain('v1.36.0');
        await expect.poll(shownTags).toContain('v1.35.1');
        await expect.poll(shownTags).toContain('v1.35.0');
        expect(await shownTags()).toContain('v1.34.0');
        expect(await shownTags()).toContain('v1.33.0');
        expect(await shownTags()).toContain('v1.32.0');
        expect(await shownTags()).toContain('v1.31.0');
        expect(await shownTags()).toContain('v1.29.0');
        expect(await shownTags()).toContain('v1.28.1');
        expect(await shownTags()).toContain('v1.28.0');
        expect(await shownTags()).toContain('v1.27.0');
        expect(await shownTags()).toContain('v1.26.0');
        expect(await shownTags()).toContain('v1.25.0');
        expect(await shownTags()).toContain('v1.24.0');
        // Held back: recorded in the index, not shown.
        expect(await shownTags()).not.toContain('v1.39.1');
        expect(await shownTags()).not.toContain('v1.33.1');
        expect(await shownTags()).not.toContain('v1.29.2');
        expect(await shownTags()).not.toContain('v1.29.1');
        expect(await shownTags()).not.toContain('v1.28.3');
        expect(await shownTags()).not.toContain('v1.27.4');
        expect(await shownTags()).not.toContain('v1.27.3');
        expect(await shownTags()).not.toContain('v1.27.2');
        expect(await shownTags()).not.toContain('v1.27.1');
        expect(await shownTags()).not.toContain('v1.26.1');
        expect(await shownTags()).not.toContain('v1.25.1');
        expect(await shownTags()).not.toContain('v1.24.1');
        expect(await shownTags()).not.toContain('v1.24.2');
        expect(await shownTags()).toContain('v1.23.0');
        expect(await shownTags()).toContain('v1.22.5');
        expect(await shownTags()).toContain('v1.22.4');
        expect(await shownTags()).toContain('v1.22.3');
        expect(await shownTags()).toContain('v1.22.2');
        expect(await shownTags()).toContain('v1.22.0');
        expect(await shownTags()).toContain('v1.21.1');
        expect(await shownTags()).toContain('v1.21.0');
        expect(await shownTags()).toContain('v1.20.1');
        expect(await shownTags()).toContain('v1.20.2');
        expect(await shownTags()).toContain('v1.20.3');
        expect(await shownTags()).toContain('v1.21.2');
        expect(await shownTags()).toContain('v1.21.3');
        expect(await shownTags()).toContain('v1.22.1');
        expect(await shownTags()).toContain('v1.22.3');
        expect(await shownTags()).toContain('v1.20.0');
        expect(await shownTags()).toContain('v1.19.9');
        expect(await shownTags()).toContain('v1.19.11');
        expect(await shownTags()).toContain('v1.19.10');
        expect(await shownTags()).toContain('v1.19.8');
        expect(await shownTags()).toContain('v1.19.7');
        expect(await shownTags()).toContain('v1.19.6');
        expect(await shownTags()).toContain('v1.19.5');
        expect(await shownTags()).toContain('v1.19.4');
        expect(await shownTags()).toContain('v1.19.2');
        expect(await shownTags()).toContain('v1.19.1');
        expect(await shownTags()).toContain('v1.18.4.1');
        expect(await shownTags()).toContain('v1.19.0');
        expect(await shownTags()).toContain('v1.18.4');
        expect(await shownTags()).toContain('v1.18.3');
        expect(await shownTags()).toContain('v1.18.2');
        expect(await shownTags()).toContain('v1.18.1');
        expect(await shownTags()).toContain('v1.18.0');
        expect(await shownTags()).toContain('v1.17.5');
        expect(await shownTags()).toContain('v1.17.4');
        expect(await shownTags()).toContain('v1.17.3');
        expect(await shownTags()).toContain('v1.17.2');
        expect(await shownTags()).toContain('v1.17.1');
        expect(await shownTags()).toContain('v1.17.0');
        expect(await shownTags()).toContain('v1.16.0');
        expect(await shownTags()).toContain('v1.15.8');
        expect(await shownTags()).toContain('v1.15.7');
        expect(await shownTags()).toContain('v1.15.6');
        expect(await shownTags()).toContain('v1.15.5');
        expect(await shownTags()).toContain('v1.15.3');
        expect(await shownTags()).toContain('v1.15.2');
        expect(await shownTags()).toContain('v1.15.0');
        expect(await shownTags()).toContain('v1.15.4');
        expect(await shownTags()).toContain('v1.15.1');

        const scrollAndRead = async () => {
            await modal.evaluate((m) => {
                const body = m.querySelector('.modal-body') || m;
                body.scrollTop = body.scrollHeight;
            });
            return shownTags();
        };
        for (const tag of ['v1.13.7', 'v1.13.6', 'v1.13.5', 'v1.13.4', 'v1.13.3', 'v1.13.2', 'v1.13.1', 'v1.13.0', 'v1.12.0', 'v1.11.8', 'v1.11.0']) {
            await expect.poll(scrollAndRead, { timeout: 20_000 }).toContain(tag);
        }
    });

    test('the release constants name v1.39.0, the release the modal leads with', async ({ page }) => {
        const stub = await page.request.get('/static/js/whats-new-stub.js');
        const src = await stub.text();
        /*
         * The release token names what the modal leads with, so it moves for a
         * release that leads and stays put for one that is held back. v1.13.1,
         * v1.13.5, v1.13.6, v1.18.4.1, v1.19.1, v1.19.2, v1.19.10, v1.19.11, v1.20.2, v1.20.3, v1.21.2 and v1.21.3 were held back
         * and were never named here (v1.19.10, v1.19.11 and now every other held-back release are shown); v1.22.4 led, so it was named; v1.22.5 led too and left the token alone; v1.23.0 leads and moves it again.
         *
         * Leaving it behind is the quiet failure this pins: every install that
         * had already read v1.21.1's notes would simply never be shown v1.39.0.
         */
        expect(src).toContain("DASHBOARD_RELEASE = '2026.12-dashboard-release-v1.39.0'");
        // The data token moves regardless: the index changed, and a browser
        // holding its old copy would never learn v1.39.1 exists.
        expect(src).toContain("NEXTDASH_WHATS_NEW_DATA_VERSION = 'whats-new-v391'");
    });
});
