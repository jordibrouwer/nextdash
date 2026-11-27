// @ts-check
const { test, expect } = require('./fixtures');
const { WRITE_TOKEN, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The first start (B12): one question on a fresh install, the Quick start
 * window only when its bar is clicked, and a quiet app until the reader adds
 * a link of their own or three days have passed. An install that is not on
 * the first screen's path behaves as before.
 */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };
const DAY_S = 24 * 60 * 60;

/** A fresh install as the server writes it: nothing answered yet. */
async function freshInstall(page, request, { quickStart = {}, settings = {}, whatsNewSeen = true } = {}) {
    expect((await request.post('/api/reset', { data: { confirm: true }, headers })).ok()).toBe(true);
    expect((await request.post('/api/settings', {
        data: {
            onboardingCompleted: false,
            discoveryCardDone: true,
            quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: '', ...quickStart },
            ...settings,
        },
        headers,
    })).ok()).toBe(true);
    await page.setViewportSize({ width: 1400, height: 900 });
    // Quick to notice an own link, so the test does not wait half a minute.
    await page.addInitScript(() => { window.__e2eFirstStartPollMs = 300; });
    if (whatsNewSeen) await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
}

const firstScreen = (page) => page.locator('[data-sg-first-screen]');
const bar = (page) => page.locator('[data-start-guide-bar]');
const modal = (page) => page.locator('[data-start-guide-modal]');
const stored = async (request) => (await (await request.get('/api/settings')).json());

/** A tip in the bell, the kind of thing the quiet holds back. */
async function addTipProbe(page) {
    await page.evaluate(async () => {
        window.DiscoverabilityState.schedulePersist = () => {};
        window.NotificationBell.register({
            id: 'probe-first-start-tip', group: 'tips', kind: 'tip', icon: '*', no: 'forever',
            state: async () => ({ count: 1, text: 'a tip' }),
        });
        await window.NotificationBell.refreshAll();
    });
}

const tipCount = (page) => page.evaluate(() => window.NotificationBell.counts().grey);

test.describe('the first screen', () => {
    test('a fresh install opens on one question, with the language beside it, and nothing else', async ({ page, request }) => {
        await freshInstall(page, request);
        await expect(firstScreen(page)).toBeVisible({ timeout: 10_000 });
        await expect(modal(page).locator('h2')).toHaveText('Welcome');
        await expect(modal(page)).toContainText('How do you want to start?');
        await expect(modal(page).locator('[data-sg-language]')).toBeVisible();
        for (const pick of ['keep', 'empty', 'homelab', 'media-server', 'developer', 'import']) {
            await expect(modal(page).locator(`[data-sg-first="${pick}"]`)).toBeVisible();
        }
        // Nothing behind it asks for attention: no bar, no corner card, no
        // Quick launch corner, no tip in the bell.
        await addTipProbe(page);
        await page.waitForTimeout(1500);
        await expect(bar(page)).toHaveCount(0);
        await expect(page.locator('.notice-card.show, .coach-note')).toHaveCount(0);
        expect(await page.evaluate(() => document.body.getAttribute('data-quick-launch-button'))).toBe('false');
        expect(await tipCount(page)).toBe(0);
    });

    test('closing it without choosing keeps the examples, and it does not come back', async ({ page, request }) => {
        await freshInstall(page, request);
        await expect(firstScreen(page)).toBeVisible({ timeout: 10_000 });
        const links = await page.locator('#dashboard-layout .bookmark-link').count();
        await page.keyboard.press('Escape');
        await expect(modal(page)).toHaveCount(0);
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        await expect.poll(async () => (await stored(request)).quickStart.templatePicked).toBe('keep');
        expect((await stored(request)).quickStart.choiceAt).toBeGreaterThan(0);
        expect(await page.locator('#dashboard-layout .bookmark-link').count()).toBe(links);

        await page.reload();
        await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true);
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        await expect(firstScreen(page)).toHaveCount(0);
    });

    test('Start with an empty page clears the example links and goes on to the bar', async ({ page, request }) => {
        await freshInstall(page, request);
        await modal(page).locator('[data-sg-first="empty"]').click();
        await expect(modal(page)).toHaveCount(0);
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        await expect(page.locator('#dashboard-layout .bookmark-link')).toHaveCount(0);
        expect((await stored(request)).quickStart.templatePicked).toBe('empty');
    });

    test('a ready-made page asks for the address and takes the place of the examples', async ({ page, request }) => {
        await freshInstall(page, request);
        await modal(page).locator('[data-sg-first="homelab"]').click();
        await modal(page).locator('[data-sg-starter-server]').fill('192.168.1.10');
        await modal(page).locator('[data-sg-starter-create]').click();
        await expect(firstScreen(page)).toHaveCount(0);
        await expect.poll(async () => (await stored(request)).quickStart.templatePicked).toBe('homelab');
        const main = await (await request.get('/api/bookmarks?page=1')).json();
        expect(main.some((b) => String(b.url).includes('192.168.1.10'))).toBe(true);
    });

    test('Import keeps the examples and opens Config → Data & backups', async ({ page, request }) => {
        await freshInstall(page, request);
        await modal(page).locator('[data-sg-first="import"]').click();
        await expect(page).toHaveURL(/#config\/data-backups/);
        expect((await stored(request)).quickStart.templatePicked).toBe('import');
    });
});

test.describe('the Quick start afterwards', () => {
    test('the window opens only from the bar, without the example links block or the ready-made pages', async ({ page, request }) => {
        await freshInstall(page, request);
        await modal(page).locator('[data-sg-first="keep"]').click();
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        // The old guide opened by itself three seconds after the bar.
        await page.waitForTimeout(4500);
        await expect(modal(page)).toHaveCount(0);

        await bar(page).locator('[data-start-guide-open]').click();
        await expect(modal(page)).toBeVisible();
        await expect(modal(page).locator('[data-sg-keep], [data-sg-empty], [data-sg-starters]')).toHaveCount(0);
        await expect(modal(page).locator('.sg-sub').first()).not.toContainText(/example links/i);
        for (const label of ['About you', 'Your bookmarks', 'Look & learn', 'Next steps']) {
            await expect(modal(page)).toContainText(new RegExp(label, 'i'));
        }
        await expect(modal(page).locator('[data-sg-language]')).toBeVisible();
    });
});

test.describe('the quiet after the first screen', () => {
    test('nothing is offered until a link of the reader\'s own arrives, then it all comes', async ({ page, request }) => {
        await freshInstall(page, request, { whatsNewSeen: false });
        await modal(page).locator('[data-sg-first="keep"]').click();
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        await addTipProbe(page);
        await page.waitForTimeout(2500);
        expect(await tipCount(page)).toBe(0);
        await expect(page.locator('.whats-new-modal')).toHaveCount(0);
        expect(await page.evaluate(() => document.body.getAttribute('data-quick-launch-button'))).toBe('false');
        await expect(bar(page)).not.toHaveClass(/sg-yields/);

        // A link the reader saves (the extension's route, the inbox).
        expect((await request.post('/api/inbox', {
            data: { url: 'https://my-own-link.example/', title: 'Mine' }, headers,
        })).ok()).toBe(true);

        await expect.poll(() => page.evaluate(() => window.FirstStart.quiet()), { timeout: 10_000 }).toBe(false);
        expect((await stored(request)).quickStart.ownLinkAt).toBeGreaterThan(0);
        await expect.poll(() => tipCount(page)).toBeGreaterThan(0);
        // What's new, which waited, comes now; the corner button with it.
        await expect(page.locator('.whats-new-modal')).toBeVisible({ timeout: 15_000 });
        expect(await page.evaluate(() => document.body.getAttribute('data-quick-launch-button'))).toBe('true');
        await expect(bar(page)).toHaveClass(/sg-yields/);
    });

    test('an example link opened is not an own link: the quiet holds', async ({ page, request }) => {
        await freshInstall(page, request);
        await modal(page).locator('[data-sg-first="keep"]').click();
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        const main = await (await request.get('/api/bookmarks?page=1')).json();
        // The same rows, saved again in another order: moved, not added.
        expect((await request.post('/api/bookmarks?page=1', { data: [...main].reverse(), headers })).ok()).toBe(true);
        await page.waitForTimeout(1500);
        expect(await page.evaluate(() => window.FirstStart.quiet())).toBe(true);
        expect((await stored(request)).quickStart.ownLinkAt || 0).toBe(0);
    });

    test('three days after the choice the quiet is over, own link or not', async ({ page, request }) => {
        await freshInstall(page, request, {
            quickStart: { templatePicked: 'keep', choiceAt: Math.floor(Date.now() / 1000) - 3 * DAY_S - 60 },
        });
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        await expect(firstScreen(page)).toHaveCount(0);
        expect(await page.evaluate(() => window.FirstStart.quiet())).toBe(false);
        await addTipProbe(page);
        await expect.poll(() => tipCount(page)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.body.getAttribute('data-quick-launch-button'))).toBe('true');
        // The bar is still there, but no longer holds back the corner cards.
        await expect(bar(page)).toHaveClass(/sg-yields/);
        expect(await page.evaluate(() => window.NoticeCard.cornerIsFree('probe-card'))).toBe(true);
    });

    test('a day after the choice, without an own link, it is still quiet', async ({ page, request }) => {
        await freshInstall(page, request, {
            quickStart: { templatePicked: 'keep', choiceAt: Math.floor(Date.now() / 1000) - DAY_S },
        });
        await expect(bar(page)).toBeVisible({ timeout: 10_000 });
        expect(await page.evaluate(() => window.FirstStart.quiet())).toBe(true);
        expect(await page.evaluate(() => window.NoticeCard.cornerIsFree('probe-card'))).toBe(false);
    });
});

test.describe('an install from before the first screen', () => {
    test('is not quiet and keeps the old guide: no first screen, the window opens by itself with the ready-made pages', async ({ page, request }) => {
        // As the fixtures leave it: answered under the old guide, no choiceAt.
        await page.addInitScript(() => { window.__e2eStartGuideAutoOpenMs = 1500; });
        await freshInstall(page, request, { quickStart: { templatePicked: 'keep' } });
        expect(await page.evaluate(() => window.FirstStart.phase())).toBe('legacy');
        expect(await page.evaluate(() => window.FirstStart.quiet())).toBe(null);
        await expect(modal(page)).toBeVisible({ timeout: 15_000 });
        await expect(firstScreen(page)).toHaveCount(0);
        await expect(modal(page).locator('[data-sg-starters]')).toBeVisible();
    });

    test('with its onboarding done, tips and corner cards come as they always did', async ({ page, request }) => {
        await freshInstall(page, request, { quickStart: { templatePicked: 'keep', dismissed: true }, settings: { onboardingCompleted: true } });
        await expect(bar(page)).toHaveCount(0);
        await addTipProbe(page);
        await expect.poll(() => tipCount(page)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.body.getAttribute('data-quick-launch-button'))).toBe('true');
        expect(await page.evaluate(() => window.NoticeCard.cornerIsFree('probe-card'))).toBe(true);
    });
});
