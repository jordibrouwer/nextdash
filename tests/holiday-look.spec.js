// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, markWhatsNewSeen, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The holiday card of December 2026. The server switches an existing install once
 * (holiday_look.go, covered in Go); here the state it leaves is posted, and the
 * card's three answers are tried.
 */

const headers = { 'X-NextDash-Token': WRITE_TOKEN };

async function seed(page, from = 'slate-dark') {
    await page.request.post('/api/reset', { data: { confirm: true }, headers });
    const res = await page.request.post('/api/settings', {
        headers,
        data: {
            theme: 'holiday-christmas-dark',
            holidayLook: { pending: true, from, previous: { theme: from } },
            quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep', analyticsChoiceMade: true },
            discoveryCardDone: true,
            onboardingCompleted: true,
        },
    });
    expect(res.ok()).toBe(true);
}

async function load(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0 && window.HolidayLookNotice, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
}

const card = (page) => page.locator('.holiday-look-card');
const stored = async (page) => (await page.request.get('/api/settings')).json();

async function open(page) {
    await load(page);
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
}

test.describe('the holiday look card', () => {
    test.beforeEach(async ({ page }) => { await seed(page); });

    test('offers the six themes and the three answers, in order', async ({ page }) => {
        await open(page);
        await expect(card(page).locator('[data-holiday-swatch]')).toHaveCount(6);
        const names = await card(page).locator('.notice-card-actions button')
            .evaluateAll((els) => els.map((el) => el.getAttribute('data-notice-action')));
        expect(names).toEqual(['keep', 'others', 'back']);
        await expect(card(page).locator('[data-notice-action="keep"]')).toHaveClass(/quickstart-btn-primary/);
        await expect(card(page).locator('[data-notice-action="others"]')).toHaveClass(/quickstart-btn-ghost/);
        await expect(card(page).locator('[data-notice-action="back"]')).toHaveText('Back to theme Slate [dark]');
    });

    test('the way back names the theme as the theme list does, in the card and the bell', async ({ page }) => {
        // A look id spells out wrong: "look-ocean-dark" is called "Ocean [dark]".
        await page.request.post('/api/reset', { data: { confirm: true }, headers });
        await seed(page, 'look-ocean-dark');
        await open(page);
        await expect(card(page).locator('[data-notice-action="back"]')).toHaveText('Back to theme Ocean [dark]');
        await page.locator('.notification-bell-button').first().click();
        const row = page.locator('.notification-bell-row[data-bell-id="holiday-look"]');
        await expect(row.getByRole('button', { name: 'Back to theme Ocean [dark]' })).toBeVisible();
    });

    test('a swatch applies its theme and the card stays', async ({ page }) => {
        await open(page);
        await card(page).locator('[data-holiday-swatch="holiday-snow-globe-dark"]').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'holiday-snow-globe-dark');
        await expect.poll(async () => (await stored(page)).theme).toBe('holiday-snow-globe-dark');
        expect((await stored(page)).holidayLook.pending).toBe(true);
        await expect(card(page)).toBeVisible();
    });

    test('keep it closes the card for good', async ({ page }) => {
        await open(page);
        await card(page).locator('[data-notice-action="keep"]').click();
        await expect(card(page)).toHaveCount(0);
        await expect.poll(async () => (await stored(page)).holidayLook.pending).toBe(false);
        await load(page);
        expect(await page.evaluate(() => window.HolidayLookNotice.wanted())).toBe(false);
        expect((await stored(page)).theme).toBe('holiday-christmas-dark');
    });

    test('back puts the previous theme on and the card is gone', async ({ page }) => {
        await open(page);
        await card(page).locator('[data-notice-action="back"]').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'slate-dark', { timeout: 20_000 });
        const after = await stored(page);
        expect(after.theme).toBe('slate-dark');
        expect(after.holidayLook.pending).toBe(false);
        await expect(card(page)).toHaveCount(0);
    });

    test('the other themes open the studio on Holidays and close the card', async ({ page }) => {
        await open(page);
        await card(page).locator('[data-notice-action="others"]').click();
        await expect(card(page)).toHaveCount(0);
        const cards = page.locator('[data-theme-card]');
        await expect(cards.first()).toBeVisible({ timeout: 20_000 });
        await expect(cards).toHaveCount(6);
        const ids = await cards.evaluateAll((els) => els.map((el) => el.getAttribute('data-theme-card')));
        expect(ids.every((id) => id.startsWith('holiday-'))).toBe(true);
        await expect.poll(async () => (await stored(page)).holidayLook.pending).toBe(false);
    });

    test('comes before every other corner card, and lets them go once answered', async ({ page }) => {
        await open(page);
        // Taken out of the page, so that only the open question holds the corner, as it does
        // before the card is drawn. Another card, ready to show, has to wait for it.
        await card(page).evaluate((el) => el.remove());
        const free = () => page.evaluate(() => window.NoticeCard.cornerIsFree('probe-card'));
        expect(await free()).toBe(false);
        await page.evaluate(() => { window.dashboardInstance.settings.holidayLook.pending = false; });
        expect(await free()).toBe(true);
    });

    test('a browser with its own settings gets no card', async ({ page }) => {
        await open(page);
        await page.evaluate(() => localStorage.setItem('deviceSpecificSettings', 'true'));
        expect(await page.evaluate(() => window.HolidayLookNotice.wanted())).toBe(false);
    });
});
