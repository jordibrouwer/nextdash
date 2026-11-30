// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * The glow a theme bleeds around a raised surface.
 *
 * Two things are being pinned here, and they failed for different reasons
 * before. The first is that the glow exists at all on more than a handful of
 * themes: the derivation used to multiply by how dark the page is, so all 109
 * light themes landed on exactly zero. The second is that it reaches the
 * classic layout, where the config view's panels carry no box-shadow of their
 * own and therefore stayed flat no matter which theme was picked.
 *
 * The themes are chosen for what they say, not for their colours: aurora-glass
 * declares a full glow, nordic-frost-light is a quiet light theme that has to
 * derive one, and porcelain-light declares -1 and must stay flat.
 */

/** Pick a theme the way a reader does: through the picker on Appearance. */
async function chooseTheme(page, themeId) {
    const list = page.locator('[data-theme-picker-list]');
    // Appearance draws its body again when a save comes back (persistAppearance),
    // and opening the tab or picking a theme each sets off one or two of those,
    // a few hundred milliseconds apart; picking another look saves once more.
    // A click on a picker that is about to be replaced opens a list that is
    // thrown away with it, and the new one is closed. So the open and the pick
    // are tried again until the pick lands on a picker that stays: the list
    // closed by the pick, and the theme stored.
    await expect(async () => {
        if (await list.isHidden()) await page.locator('[data-theme-picker-button]').click();
        await expect(list).toBeVisible({ timeout: 1000 });
        await page.locator(`[data-theme-option="${themeId}"]`).click({ timeout: 1000 });
        await expect(list).toBeHidden({ timeout: 1000 });
        expect(await page.evaluate(() => window.dashboardInstance.settings.theme)).toBe(themeId);
    }).toPass();
}

async function openAppearance(page) {
    // The Random theme promo opens under the picker a moment after Appearance does, and
    // on a slow runner it lands over the theme list and takes the click.
    await page.addInitScript(() => {
        try { localStorage.setItem('nextdash:config-setting-promo-seen-v1:random-theme-v2', '1'); } catch { /* private mode */ }
    });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => (window.dashboardInstance.config.appearanceTab = window.dashboardInstance.config.appearanceTab || 'general', window.dashboardInstance.config).openConfigView('appearance'));
    await expect(page.locator('[data-theme-picker-button]')).toBeVisible();
}

/** The glow strength and the geometry the server worked out for this theme. */
const glowTokens = (page) => page.evaluate(() => {
    const styles = getComputedStyle(document.body);
    return {
        glow: Number(styles.getPropertyValue('--theme-surface-glow').trim()),
        lift: styles.getPropertyValue('--theme-glow-lift').trim(),
    };
});

/** What a panel in the config view actually paints. */
/*
 * The shadow a config panel gets from the theme.
 *
 * Measured on a panel of its own rather than on one in Appearance: the tabs
 * there draw their panels flat, as headings over a list, so the first panel on
 * screen no longer carries the surface this is about. A probe beside the
 * config view gets exactly the theme's rule and nothing a tab adds.
 */
const panelShadow = (page) => page.evaluate(() => {
    // The glow ring and the depth ladder are the Classic drawing. Since
    // v1.22.0 the Signature style (the default) gives the pane its material's
    // own surface (theme-overlays.css), with a fixed shadow of its own. The
    // pane is read as Classic, set on the page only and not saved, and set
    // again on every read because a theme or depth change redraws it.
    for (const el of [document.documentElement, document.body]) el.setAttribute('data-material-style', 'classic');
    // Config is one pane now and its panels only carry a hairline, so the
    // surface the theme's glow reaches is the pane itself.
    const pane = document.querySelector('#dashboard-layout.config-layout > .config-view');
    return getComputedStyle(pane).boxShadow;
});

test.describe('theme glow', () => {
    let original = null;
    test.beforeEach(async ({ page }) => {
        if (original === null) {
            const res = await page.request.get('/api/settings');
            original = res.ok() ? (await res.json()).theme ?? 'dark' : 'dark';
        }
    });
    test.afterEach(async ({ page }) => {
        if (original !== null) {
            await page.request.post('/api/settings', { data: { theme: original } });
        }
    });

    test('a light theme glows as a shadow and a dark one as a halo', { tag: '@effects' }, async ({ page }) => {
        await openAppearance(page);

        await chooseTheme(page, 'aurora-glass-dark');
        const dark = await glowTokens(page);
        expect(dark.glow).toBeGreaterThan(0);
        expect(dark.lift).toBe('1');
        const darkShadow = await panelShadow(page);

        await chooseTheme(page, 'nordic-frost-light');
        const light = await glowTokens(page);
        // The whole point of the second branch: a quiet light theme derives a
        // glow of its own rather than being flat by omission.
        expect(light.glow).toBeGreaterThan(0);
        expect(light.lift).toBe('0');
        const lightShadow = await panelShadow(page);

        // Same token, two geometries — a halo sits further out than a shadow.
        expect(darkShadow).toContain('10px');
        expect(lightShadow).toContain('6px');
        expect(darkShadow).not.toBe(lightShadow);
    });

    test('a theme that asked for no glow paints none', async ({ page }) => {
        await openAppearance(page);
        await chooseTheme(page, 'porcelain-light');

        expect((await glowTokens(page)).glow).toBe(0);
        // Zero strength leaves the colour fully transparent, which is the
        // property that lets this layer ship without changing such a theme.
        const shadow = await panelShadow(page);
        expect(shadow === 'none' || /rgba?\([^)]*,\s*0\)|\/\s*0\)/.test(shadow)).toBe(true);
    });

    test('the classic layout gets the glow the config view used to miss', { tag: '@effects' }, async ({ page }) => {
        await openAppearance(page);
        await chooseTheme(page, 'aurora-glass-dark');

        // Classic is where the default sits, and where --layout-shadow-* never
        // resolves: every consumer of it is scoped to the modern layout.
        const shadow = await panelShadow(page);
        expect(shadow).not.toBe('none');
        expect(shadow).not.toBe('');
    });

    test('flat means flat', { tag: '@effects' }, async ({ page }) => {
        await openAppearance(page);
        await chooseTheme(page, 'aurora-glass-dark');
        expect(await panelShadow(page)).not.toBe('none');

        // Depth lives on Surface now.
        await page.locator('[data-appearance-tab="surface"]').click();

        const depth = page.locator('[data-appearance-select="themeDepth"]');
        const previous = await depth.inputValue();
        // What the page is drawn with, which is not what the select says: on
        // "follow" the select reads follow and the body carries the theme's
        // own answer, so that is what has to come back at the end.
        const drawnBefore = await page.evaluate(() => document.body.getAttribute('data-depth'));
        await depth.selectOption('flat');
        await expect.poll(() => page.evaluate(() => document.body.getAttribute('data-depth'))).toBe('flat');

        // A reader who asked for flat asked for no layers, glow included.
        // The pane keeps the one-pixel inset edge every pane has; flat draws no ring or bloom.
        await expect.poll(() => panelShadow(page)).toMatch(/^(none|[^,]*0px 0px 0px 1px inset)$/);

        await depth.selectOption(previous);
        await expect.poll(() => page.evaluate(
            () => document.body.getAttribute('data-depth'))).toBe(drawnBefore);
    });
});
