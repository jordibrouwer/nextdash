// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The one-time coach note that explains how to open Quick launch. The test
 * setup marks it seen before every load (it stands over the top-right corner), so
 * each test asks for it again.
 */

const KEY = 'nextdash:quick-launch-intro-seen';
const ID = 'quick-launch-intro';
const note = (page) => page.locator(`.coach-note[data-coach-note="${ID}"]`);

async function load(page, width = 1500) {
    await page.setViewportSize({ width, height: 900 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0 && window.CoachNote, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.evaluate(() => {
        window.DiscoverabilityState.schedulePersist = () => {};
        window.dashboardInstance.settings.enableSessionTips = false;
        window.dashboardInstance.settings.quickLaunchButton = true;
        window.QuickLaunch.sync();
    });
}

async function ask(page) {
    await page.evaluate(([key, id]) => {
        localStorage.removeItem(key);
        window.DiscoverabilityState.resetSettingPromoSeen(id, { persist: false });
        window.CoachNote.schedule(id);
    }, [KEY, ID]);
}

test('the note explains the gesture and stays until it is put away', async ({ page }) => {
    await load(page);
    await ask(page);
    await expect(note(page)).toBeVisible({ timeout: 15_000 });
    await expect(note(page)).toContainText('Quick launch');
    // The key stands in the first paragraph, not behind "More".
    await expect(note(page).locator('.coach-note-body')).toContainText('Shift+Q');
    await expect(note(page).locator('.coach-note-body')).toContainText('one and a half times');
    await expect(page.locator('.ql-intro-demo')).toHaveCount(1);
    const more = note(page).locator('.ql-intro-more');
    await expect(more).toBeHidden();
    await note(page).getByRole('button', { name: 'More' }).click();
    await expect(more).toBeVisible();
    await expect(more).toContainText('Config → Appearance → Header');
    await note(page).getByRole('button', { name: 'Less' }).click();
    await expect(more).toBeHidden();
    await expect(page.locator('#quick-launch-button')).toHaveClass(/coach-note-anchor-ring/);
    // Guards that something does not happen: the note stays when no time-based rule takes it away.
    await page.waitForTimeout(1500);
    await expect(note(page)).toBeVisible();
    await note(page).getByRole('button', { name: 'Got it' }).click();
    await expect(note(page)).toHaveCount(0);
    await expect(page.locator('.ql-intro-demo')).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe('1');
    // Asked again, it does not come back.
    await page.evaluate((id) => window.CoachNote.schedule(id), ID);
    // Guards that something does not happen: asked again, the note must not come back.
    await page.waitForTimeout(2500);
    await expect(note(page)).toHaveCount(0);
});

test('Customize opens Config on the Header tab with the Quick launch group open, and counts as answered', async ({ page }) => {
    await load(page);
    await ask(page);
    await expect(note(page)).toBeVisible({ timeout: 15_000 });
    await note(page).getByRole('button', { name: 'Customize' }).click();
    await expect(page.locator('body')).toHaveAttribute('data-active-view', 'config');
    const panel = page.locator('[data-fold-key="quick-launch"]');
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveClass(/is-folded/);
    await expect(panel.locator('[data-behavior-field="quickLaunchGesture"]')).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe('1');
});

test('the note stays while a circle opens Quick launch, and after Escape closes it', async ({ page }) => {
    await load(page);
    await ask(page);
    await expect(note(page)).toBeVisible({ timeout: 15_000 });
    // Two rounds with the real pointer, clear of the note at the bottom.
    // Twelve points a round: the gesture has to be drawn within its time
    // window, and each move is a round trip that a loaded runner takes long over.
    for (let i = 0; i <= 24; i += 1) {
        const angle = (i / 12) * 2 * Math.PI;
        await page.mouse.move(750 + 90 * Math.cos(angle), 300 + 90 * Math.sin(angle));
    }
    await expect(page.locator('.quick-launch-modal')).toBeVisible();
    await expect(note(page)).toHaveCount(1);
    await expect(page.locator('.ql-intro-demo')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('.quick-launch-modal')).toBeHidden();
    await expect(note(page)).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
    // With nothing over it, Escape puts the note away as before.
    await page.keyboard.press('Escape');
    await expect(note(page)).toHaveCount(0);
});

test('without the corner element there is no note, and it is not counted as seen', async ({ page }) => {
    await load(page);
    await page.evaluate(() => { window.dashboardInstance.settings.quickLaunchButton = false; window.QuickLaunch.sync(); });
    await ask(page);
    // Guards that something does not happen: the note must not show, however long we wait.
    await page.waitForTimeout(4500);
    await expect(note(page)).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
});

test('in a narrow window the corner element is not drawn, so there is no note either', async ({ page }) => {
    await load(page, 900);
    await ask(page);
    // Guards that something does not happen: the note must not show, however long we wait.
    await page.waitForTimeout(4500);
    await expect(note(page)).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBeNull();
});
