// @ts-check
/*
 * The MANUAL.md screenshot of v1.35.1: the card that comes with the holiday
 * look of December 2026. Same harness as the other specs:
 *
 *   MANUAL_SHOTS=1 NEXTDASH_DATA_DIR=<seed> PW_WORKERS=8 \
 *     npx playwright test tests/manual-screenshots-v1-35-1.spec.js
 *
 * The one shot not taken in SHOT_THEME: the card only shows over a holiday theme.
 * The server's own switch is marked done and the card left pending, so the
 * picture does not depend on the date it is taken.
 */
const { test, path, readJSON, writeJSON, prepare, snap, DESKTOP, SHOT_THEME } = require('./helpers/manual-shot-kit');

test.skip(!process.env.MANUAL_SHOTS, 'manual screenshots run on purpose only');
test.use({
    viewport: DESKTOP,
    reducedMotion: 'reduce',
    shotTheme: 'holiday-christmas-dark',
    dataTweak: {
        run(dir) {
            const file = path.join(dir, 'settings.json');
            writeJSON(file, {
                ...readJSON(file),
                holidayLookDone: true,
                // As an install that is done starting, so no other first-run card is in the way.
                onboardingCompleted: true,
                discoveryCardDone: true,
                quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep', analyticsChoiceMade: true },
                holidayLook: { pending: true, from: SHOT_THEME, previous: { theme: SHOT_THEME } },
            });
        },
    },
});
test.setTimeout(120_000);

test('16 the holiday card', async ({ page }) => {
    await prepare(page);
    // Not openDashboard(): that closes every corner card before a shot, this one too.
    await page.goto('/');
    await page.locator('.category').first().waitFor();
    const card = page.locator('.holiday-look-card');
    await card.waitFor();
    // Pacing for the capture, not a condition: the card finishes sliding in.
    await page.waitForTimeout(800);
    await snap(page, card, '16-holiday-look.jpg', { pad: 24 });
});
