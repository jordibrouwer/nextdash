// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * Changing the language redraws all of Config, the section rail included. The
 * rail is kept between renders, so it stayed in the old language.
 */
test('the section rail follows a language change', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/#config/behavior');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    const select = page.locator('[data-behavior-field="language"]');
    const heading = page.locator('#config-nav-heading');
    const behavior = page.locator('[data-config-section="behavior"]');
    await expect(heading).toHaveText('Config sections');

    try {
        await select.selectOption('nl');
        await expect(heading).toHaveText('Config-onderdelen');
        await expect(behavior).toContainText('Gedrag');
        await expect(page.locator('.config-view-section-title')).toHaveText('Gedrag');
    } finally {
        await select.selectOption('en');
        await expect(heading).toHaveText('Config sections');
    }
});

/**
 * The Overview's and Help's texts travel apart from the rest. Opened by its
 * address, Config asks for them before the language is known, and they stayed
 * English for the whole visit.
 */
test('the Overview is in your language when opened by its address, and after a change', async ({ page }) => {
    const save = async (language) => {
        const now = await (await page.request.get('/api/settings')).json();
        const res = await page.request.post('/api/settings', { data: { ...now, language }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
        expect(res.ok()).toBe(true);
    };
    const line = page.locator('.config-overview-extension-text');
    await markWhatsNewSeen(page);
    await save('nl');
    try {
        await page.goto('/#config/overview');
        await expect(line).toHaveText('Bewaar pagina’s en vind je bookmarks vanuit elk tabblad.');
        await dismissOnboardingIfPresent(page);
        await dismissBlockingOverlays(page);
        await page.locator('[data-config-section="behavior"]').click();
        await page.locator('[data-behavior-field="language"]').selectOption('de');
        await expect(page.locator('#config-nav-heading')).not.toHaveText('Config-onderdelen');
        await page.locator('[data-config-section="overview"]').click();
        await expect(line).toHaveText('Speichere Seiten und finde deine Lesezeichen aus jedem Tab.');
    } finally {
        await save('en');
    }
});
