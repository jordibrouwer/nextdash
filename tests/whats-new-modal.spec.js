// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

async function loadDashboard(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

/** Wait until no earlier release is still being fetched into its row. */
const earlierLoaded = (page) => expect.poll(() => page.evaluate(
    () => document.querySelectorAll('[data-wn-earlier-body][data-loaded="pending"]').length)).toBe(0);

/** Wait until an element's box reads the same several times in a row (animation done). */
async function boxSettled(page, selector) {
    let last = '';
    let agreeing = 0;
    await expect.poll(async () => {
        const now = await page.evaluate((sel) => {
            const r = document.querySelector(sel)?.getBoundingClientRect();
            return r ? [r.x, r.y, r.width, r.height].map(Math.round).join(',') : '';
        }, selector);
        agreeing = now !== '' && now === last ? agreeing + 1 : 1;
        last = now;
        return agreeing;
    }, { intervals: [50] }).toBeGreaterThanOrEqual(4);
}

async function openWhatsNew(page) {
    await page.evaluate(async () => {
        await window.ensureWhatsNewLoaded?.();
        await window.openWhatsNewModal({ force: true });
    });
    await expect(page.locator('.whats-new-modal')).toBeVisible();
    await page.waitForFunction(
        () => !document.querySelector('.whats-new-modal .wn-content--loading'),
        null,
        { timeout: 15_000 }
    );
}

test.describe("what's new modal", () => {
    // The footer was sticky inside the scrolling notes and needed a black band
    // of its own to hide them passing under it. It now sits beside the scroll
    // area, unpainted, and leaves with the modal.
    test('the footer sits under the notes without a background of its own', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const foot = page.locator('.whats-new-modal > [data-wn-foot]');
        await expect(foot).toHaveCount(1);
        await expect(page.locator('.whats-new-modal .modal-body [data-wn-foot]')).toHaveCount(0);
        const bg = await foot.evaluate((el) => getComputedStyle(el).backgroundColor);
        expect(bg).toBe('rgba(0, 0, 0, 0)');
        await page.keyboard.press('Escape');
        await expect(page.locator('.whats-new-modal')).toHaveCount(0);
        await expect(page.locator('#app-modal [data-wn-foot]')).toHaveCount(0);
    });

    // The modal reports what the daily check found but no longer triggers one:
    // reading release notes and polling GitHub are separate jobs, and the manual
    // trigger lives in Config → Overview.
    test('shows the update status bar but no check button', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        await expect(page.locator('.whats-new-modal [data-wn-update-check]')).toHaveCount(1);
        await expect(page.locator('.whats-new-modal [data-wn-update-check-btn]')).toHaveCount(0);
    });

    test('the ko-fi link is safe to open externally', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        // One way to it: the bar at the bottom, which stays in view.
        const links = page.locator('.whats-new-modal .wn-kofi-btn, .whats-new-modal .wn-support-btn');
        await expect(links).toHaveCount(1);
        for (const link of await links.all()) {
            await expect(link).toHaveAttribute('href', 'https://ko-fi.com/jordibrw');
            await expect(link).toHaveAttribute('rel', /noopener/);
            await expect(link).toHaveAttribute('target', '_blank');
        }
    });

    /*
     * The modal opens on the release, not on three panels about other things.
     *
     * Measured before this changed: 283px of a 918px modal, and 32% of the
     * visible scroll area, went to an update bar, a boxed lead and a donation
     * request before the first word of a release. That is the whole reason the
     * redesign happened, so it is the thing pinned here.
     */
    test('the release is the first thing in the modal', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);

        // Above the release only the line that counts what was missed and the
        // chips that narrow it -- both about the notes, neither a panel.
        const before = await page.evaluate(() => {
            const content = document.querySelector('.whats-new-modal [data-wn-content]');
            const out = [];
            for (const el of content ? content.children : []) {
                if (el.classList.contains('wn-rel')) break;
                out.push(el.className);
            }
            return out;
        });
        expect(before.every((name) => /wn-since|wn-filter/.test(name))).toBe(true);

        // The version is the headline, and it is bigger than the text under it
        // -- "which release am I reading" used to be answered by a small chip.
        const sizes = await page.evaluate(() => {
            const px = (sel) => {
                const el = document.querySelector(sel);
                return el ? parseFloat(getComputedStyle(el).fontSize) : 0;
            };
            return { version: px('.wn-hero-version'), lead: px('.wn-hero-lead') };
        });
        expect(sizes.version).toBeGreaterThan(sizes.lead * 1.4);
    });

    /*
     * Older releases are a list of rows, opened on request.
     *
     * They used to be appended in full as you scrolled, so reaching the release
     * before last meant scrolling through the last one.
     */
    test('older releases are rows that open one at a time', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);

        const rows = page.locator('.whats-new-modal [data-wn-earlier]');
        await expect(rows.first()).toBeVisible();
        const count = await rows.count();
        expect(count).toBeGreaterThan(5);

        // Nothing is fetched until it is asked for: a reader who came for the
        // release they just installed pays for one release, not for all of them.
        const first = rows.first();
        const id = await first.getAttribute('data-wn-earlier');
        const body = page.locator(`.whats-new-modal [data-wn-earlier-body="${id}"]`);
        await expect(body).toBeHidden();
        await expect(first).toHaveAttribute('aria-expanded', 'false');

        await first.click();
        await expect(first).toHaveAttribute('aria-expanded', 'true');
        // A release with fixes only opens on their folded heading, so either will do.
        await expect(body.locator('.wn-entry, summary').filter({ visible: true }).first()).toBeVisible();

        // And it closes again without losing what it fetched.
        await first.click();
        await expect(body).toBeHidden();
    });

    /*
     * A long explanation is folded to three lines behind "more".
     *
     * The biggest release carries 110 items; unfolded they are a wall. Folded,
     * the scroll is a list of headlines with the detail on request.
     */
    // An item's bold part often carries on ("<strong>X</strong>, and Y."):
    // split at the bold, the explanation opened with a comma, a dash or a
    // lower-case word on a line of its own.
    test('no explanation starts in the middle of a sentence', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const rows = page.locator('.whats-new-modal [data-wn-earlier]');
        const count = Math.min(await rows.count(), 12);
        for (let i = 0; i < count; i += 1) await rows.nth(i).click();
        await earlierLoaded(page);
        const starts = await page.$$eval('.whats-new-modal [data-wn-entry-body]',
            // A key name (<kbd>m</kbd>) may start a sentence; a word may not.
            (els) => els.map((el) => el.innerHTML.trim()).filter((t) => /^[,;:)\-—–]|^[a-z]/.test(t)));
        expect(starts).toEqual([]);
    });

    test('a long explanation folds behind a button', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);

        // Whether the release the modal leads with happens to carry a long item
        // is a property of its prose, not of the modal: a release of six short
        // lines folds nothing, and pinned to the lead this test failed on the
        // copy rather than on the fold. So walk the earlier releases open until
        // a folded body appears -- the 110-item release is down there.
        const more = page.locator('.whats-new-modal [data-wn-entry-more]').first();
        if (await more.count() === 0) {
            const rows = page.locator('.whats-new-modal [data-wn-earlier]');
            const count = await rows.count();
            for (let i = 0; i < count; i += 1) {
                await rows.nth(i).click();
                await earlierLoaded(page);
                if (await more.count() > 0) break;
            }
        }
        await expect(more).toBeVisible();
        const body = more.locator('xpath=preceding-sibling::div[@data-wn-entry-body]');
        await expect(body).toHaveClass(/is-folded/);

        await more.click();
        await expect(body).not.toHaveClass(/is-folded/);
        await expect(more).toHaveAttribute('aria-expanded', 'true');
    });

    /*
     * New and fixed are told apart by the block they sit in, and the block
     * says so in words: no chip on every entry repeating the heading above it.
     */
    test('new and fixed are readable without colour', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const rel = page.locator('.whats-new-modal .wn-rel--headline');
        await expect(rel.locator('.wn-badge')).toHaveCount(0);
        const fixes = rel.locator('.wn-block--fix');
        if (await fixes.count()) {
            await expect(fixes.locator('.wn-group-title')).toContainText(/fixed/i);
            expect(await fixes.locator('li[data-wn-kind]').evaluateAll((els) => els.every((el) => el.dataset.wnKind === 'fix'))).toBe(true);
        }
        const added = rel.locator('.wn-block--new');
        if (await added.count()) {
            await expect(added.locator('.wn-group-title')).toContainText(/new/i);
        }
    });

    /*
     * Who made it sits under the headline release's title, with the Ko-fi
     * button beside it; the footer keeps a one-line version in view while the
     * notes scroll. The header carries only Esc.
     */
    test('the Ko-fi ask is a bar at the bottom, with a line of text beside the button', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        await expect(page.locator('.whats-new-modal .wn-dev')).toHaveCount(0);
        await expect(page.locator('.whats-new-modal > .wn-foot .wn-support-btn')).toBeVisible();
        await expect(page.locator('.whats-new-modal > .wn-foot .wn-foot-note')).toBeVisible();
        await expect(page.locator('.whats-new-modal .modal-header :is(.wn-kofi-btn, .wn-support-btn)')).toHaveCount(0);
    });

    test('a screenshot opens larger, and Escape closes only that layer', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const img = page.locator('.whats-new-modal .wn-spot .wn-media-img').first();
        test.skip(!(await img.count()), 'the newest release has no screenshot in its highlight');
        await img.click();
        await expect(page.locator('.wn-lightbox .wn-lightbox-img')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.wn-lightbox')).toHaveCount(0);
        await expect(page.locator('.whats-new-modal')).toBeVisible();
        await img.click();
        await page.locator('.wn-lightbox').click({ position: { x: 5, y: 5 } });
        await expect(page.locator('.wn-lightbox')).toHaveCount(0);
        await expect(page.locator('.whats-new-modal')).toBeVisible();
    });

    test('a fix is one line that opens to its explanation', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const row = page.locator('.whats-new-modal .wn-fix-list details.wn-fix').first();
        test.skip(!(await row.count()), 'the newest release has no fix with an explanation');
        // The fixes are folded into a block of their own, its count on the
        // summary; the rows show once it is opened.
        const block = page.locator('.whats-new-modal details.wn-block--fix').first();
        await expect(block).not.toHaveAttribute('open', /.*/);
        await expect(row).toBeHidden();
        await block.locator(':scope > summary').click();
        await expect(row).toBeVisible();
        const body = row.locator('[data-wn-entry-body]');
        await expect(body).toBeHidden();
        await row.locator('summary').click();
        await expect(body).toBeVisible();
        // New changes sit above the fixes.
        const order = await page.evaluate(() => {
            const added = document.querySelector('.whats-new-modal .wn-block--new');
            const fixed = document.querySelector('.whats-new-modal .wn-block--fix');
            if (!added || !fixed) return 'after';
            return added.compareDocumentPosition(fixed) & Node.DOCUMENT_POSITION_FOLLOWING ? 'after' : 'before';
        });
        expect(order).toBe('after');
    });

    test('the update status is announced politely', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const status = page.locator('.whats-new-modal [data-wn-update-status]');
        await expect(status).toHaveCount(1);
        await expect(status).toHaveAttribute('aria-live', 'polite');
    });

    test('shows dismiss when an update is available', async ({ page }) => {
        await loadDashboard(page);
        await page.evaluate(async () => {
            const origFetch = window.fetch;
            window.fetch = function (input, init) {
                const url = typeof input === 'string' ? input : input?.url || '';
                if (url.includes('/api/update-status')) {
                    return Promise.resolve(new Response(JSON.stringify({
                        enabled: true,
                        current: 'v2026.08.04',
                        latest: 'v9999.99.99',
                        updateAvailable: true,
                        releaseUrl: 'https://github.com/jordibrouwer/nextdash/releases/tag/v9999.99.99',
                    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
                }
                return origFetch.apply(this, arguments);
            };
            await window.nextdashRefreshUpdateStatus(true);
        });
        await openWhatsNew(page);
        await expect(page.locator('.whats-new-modal [data-wn-update-dismiss]')).toBeVisible();
    });

    /*
     * Nothing scrolls sideways.
     *
     * The Ko-fi button draws four sparkles 0.75rem outside itself. In the panel
     * it used to sit in that overhang fell inside the padding; flush against
     * the right of the footer it became eight pixels of scrollable width, and a
     * horizontal scrollbar under a modal with nothing to reach sideways for.
     */
    test('the modal never scrolls sideways', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const widths = await page.evaluate(() => {
            const body = document.querySelector('.whats-new-modal .modal-body');
            return { client: body.clientWidth, scroll: body.scrollWidth };
        });
        expect(widths.scroll).toBeLessThanOrEqual(widths.client);
    });

    /*
     * The window edge is not the modal edge, top or bottom.
     *
     * The overlay left 2rem under the modal and nothing over it while capping
     * the height at 100vh - 2rem, so a modal tall enough to reach that cap ran
     * into the top of the window and sat comfortably off the bottom.
     */
    test('there is room above the modal as well as below it', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const gaps = await page.evaluate(() => {
            const r = document.querySelector('.whats-new-modal').getBoundingClientRect();
            return { top: Math.round(r.top), bottom: Math.round(window.innerHeight - r.bottom) };
        });
        // Not symmetry: with the button bar along the bottom the modal sits
        // deliberately above it, so the gap underneath is the height of that
        // bar. What is asserted is that neither edge is touched.
        expect(gaps.top).toBeGreaterThanOrEqual(24);
        expect(gaps.bottom).toBeGreaterThanOrEqual(24);
    });

    test('uses translated close label from locales', async ({ page }) => {
        await loadDashboard(page);
        await openWhatsNew(page);
        const closeBtn = page.locator('.whats-new-modal .modal-button-name').first();
        await expect(closeBtn).not.toBeEmpty();
        await expect(closeBtn).not.toHaveText('Confirm');
    });
});

/*
 * The star sits in the bottom-right corner, and the toast at the bottom edge.
 *
 * It was bottom-left, where the page's own content starts; the actions it
 * belongs beside are all at the right end of the bar. The notification host is
 * pinned to that same corner and stands at the bottom edge like the corner
 * cards; while a toast shows it may cover the star.
 */
test('the what\'s-new button is in the bottom-right corner, the toast at the bottom edge', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    const fab = await page.evaluate(() => {
        const r = document.getElementById('whats-new-btn').getBoundingClientRect();
        return {
            fromRight: Math.round(document.body.clientWidth - r.right),
            fromBottom: Math.round(window.innerHeight - r.bottom),
            fromLeft: Math.round(r.left),
        };
    });
    expect(fab.fromRight, 'the star is not in the right corner').toBeLessThan(40);
    expect(fab.fromBottom, 'the star is not at the bottom').toBeLessThan(40);
    expect(fab.fromLeft, 'the star is still on the left').toBeGreaterThan(200);

    await page.evaluate(() => window.dashboardInstance.showNotification('Bookmark deleted.', 'success'));
    await expect.poll(() => page.evaluate(
        () => document.getElementById('app-notification')?.classList.contains('show') === true,
    )).toBe(true);
    await boxSettled(page, '#app-notification');

    const toast = await page.evaluate(() => {
        const r = document.getElementById('app-notification').getBoundingClientRect();
        return {
            gap: Math.round(window.innerHeight - r.bottom),
            edge: Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize) || 16),
        };
    });
    // At the bottom edge, the 1rem every corner card keeps -- not a row above it.
    expect(toast.gap).toBeLessThanOrEqual(toast.edge + 1);
});

test('Esc sits in the header right corner', async ({ page }) => {
    await loadDashboard(page);
    await openWhatsNew(page);
    await boxSettled(page, '.modal.whats-new-modal .modal-header');
    const x = await page.evaluate(() => {
        const m = document.querySelector('.modal.whats-new-modal');
        const box = (sel) => m.querySelector(sel).getBoundingClientRect();
        const header = box('.modal-header');
        const pad = parseFloat(getComputedStyle(m.querySelector('.modal-header')).paddingRight) || 0;
        return {
            headEsc: Math.round(box('.modal-header .wn-modal-close').right),
            corner: Math.round(header.right - pad),
        };
    });
    expect(Math.abs(x.headEsc - x.corner)).toBeLessThanOrEqual(2);
});
