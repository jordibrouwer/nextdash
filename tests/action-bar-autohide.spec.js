// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * A docked action bar can slide into its edge after a delay, come back when
 * the pointer touches that edge or on ' / Shift+O, and can be switched off.
 * What is checked is the state on <body> and whether the bar can be reached,
 * not how far it moved.
 */

const hidden = (page) => page.evaluate(() => document.body.hasAttribute('data-action-bar-hidden'));
const bar = (page) => page.locator('.dashboard-section.section-controls .header-shortcuts');

/** The bar's box once it has stopped moving: two reads in a row that agree. */
async function restingBox(locator) {
    let last = null;
    await expect.poll(async () => {
        const now = JSON.stringify(await locator.boundingBox());
        const same = now === last;
        last = now;
        return same;
    }, { timeout: 5_000, intervals: [100] }).toBe(true);
    return locator.boundingBox();
}

async function openDashboard(page, settings) {
    await page.setViewportSize({ width: 1500, height: 900 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    // Park the pointer in the middle, away from every edge and the bar.
    await page.mouse.move(750, 450);
    await page.evaluate(async (next) => {
        const d = window.dashboardInstance;
        // The store is shared by a file's tests, so every one starts from the same bar.
        Object.assign(d.settings, { actionBarEnabled: true, actionBarAutoHideSeconds: 0, showActionKeys: true, actionBarIntroStyle: 'off' }, next);
        await d.saveSettings?.();
        d.setupDOM?.();
    }, settings);
}

test('a left column slides away after the chosen delay', async ({ page }) => {
    // Five seconds: the count starts while openDashboard is still saving, and a slow machine takes a while over that.
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 5 });
    await expect(bar(page)).toBeVisible();
    // A fixed wait: the delay is a real time, and part-way through it the bar must still be out.
    await page.waitForTimeout(800);
    expect(await hidden(page), 'gone before its time').toBe(false);
    await expect.poll(() => hidden(page), { timeout: 10_000 }).toBe(true);
    // Out of view is out of reach.
    await expect(bar(page)).toHaveAttribute('inert', '');
});

test('always in view never slides', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 0 });
    await expect(bar(page)).toBeVisible();
    // A fixed wait: longer than any delay the other tests use, to show it never slides.
    await page.waitForTimeout(2500);
    expect(await hidden(page)).toBe(false);
});

test('touching the edge beside the bar brings it back', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);

    await page.mouse.move(1, 450);
    await expect.poll(() => hidden(page)).toBe(false);
    await expect(bar(page)).not.toHaveAttribute('inert', '');
});

test('a right column comes back at the page edge, scrollbar or not', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    // Just inside the page, where a classic scrollbar would begin.
    const edge = await page.evaluate(() => document.documentElement.clientWidth - 2);
    await page.mouse.move(edge, 450);
    await expect.poll(() => hidden(page)).toBe(false);
});

test('the far edge does nothing for a left column', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await page.mouse.move(1499, 450);
    // A fixed wait: the far edge must do nothing, so there is no change to wait for.
    await page.waitForTimeout(300);
    expect(await hidden(page)).toBe(true);
});

test('a bar in use stays where it is', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', actionBarAutoHideSeconds: 2 });
    // Moving to the bottom is itself a slide; measure where it came to rest.
    const box = await restingBox(bar(page));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // A fixed wait: longer than the 2 second delay, so a bar that slid away under the pointer shows.
    await page.waitForTimeout(3000);
    expect(await hidden(page), 'slid away under the pointer').toBe(false);

    // Leaving it starts the wait again.
    await page.mouse.move(750, 300);
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);

    // And the bottom edge beside it brings it back.
    await page.mouse.move(box.x + box.width / 2, 899);
    await expect.poll(() => hidden(page)).toBe(false);
});

test("' and Shift+O move a docked bar out and back", async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 0 });
    await page.locator('body').press("'");
    await expect.poll(() => hidden(page)).toBe(true);
    await page.keyboard.press('Shift+O');
    await expect.poll(() => hidden(page)).toBe(false);
    await page.keyboard.press('Shift+O');
    await expect.poll(() => hidden(page)).toBe(true);
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(false);
});

// Placed on a load the bar is simply there. Its first transform used to run the
// slide's transition, which swept a right column some 200px up the screen just
// as the reader -- or a test's mouse -- aimed at a button on it.
test('a docked bar does not slide into place on a load, only out and back', { tag: '@effects' }, async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 0 });
    await page.addInitScript(() => {
        window.__barSlides = 0;
        document.addEventListener('transitionrun', (e) => {
            if (e.propertyName === 'transform' && e.target.matches?.('.header-shortcuts')) window.__barSlides++;
        }, true);
    });
    await page.reload();
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await expect(page.locator('body')).toHaveAttribute('data-action-bar', 'right');
    // A fixed wait: longer than the slide, which must not have started at all.
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.__barSlides), 'the bar slid into place on the load').toBe(0);

    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.locator('body').press("'");
    await expect.poll(() => hidden(page)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__barSlides), { message: 'hiding no longer slides' }).toBeGreaterThan(0);
});

test('in the header the keys leave the bar alone', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'header', actionBarAutoHideSeconds: 2 });
    await page.locator('body').press("'");
    await expect(bar(page)).toBeVisible();
    // A fixed wait: longer than the 2 second delay, so a bar that slid away shows.
    await page.waitForTimeout(2500);
    expect(await hidden(page)).toBe(false);
    await expect(bar(page)).toBeVisible();
});

test('switched off draws no actions, and their keys still work', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', actionBarEnabled: false });
    await expect(bar(page)).toBeHidden();
    await page.locator('body').press('?');
    await expect(page.locator('.keyboard-cheat-sheet-modal')).toBeVisible();
});

test('the delay is chosen in config and survives a reload', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 0 });
    await page.keyboard.press(',');
    await page.click('[data-config-section="appearance"]');
    await page.locator('[data-appearance-tab="buttonbar"]').click();
    await page.locator('select[data-behavior-field="actionBarAutoHideSeconds"]').selectOption('5');
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.actionBarAutoHideSeconds)).toBe(5);
    await expect(page.locator('.config-preview')).toHaveAttribute('data-preview-bar', 'sliding');

    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    expect(await page.evaluate(() => window.dashboardInstance.settings.actionBarAutoHideSeconds)).toBe(5);
});

test('the key chips switch off in config, and the keys keep working', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', showActionKeys: true });
    const chip = page.locator('#search-button .search-button-icon');
    await expect(chip).toBeVisible();

    await page.keyboard.press(',');
    await page.click('[data-config-section="appearance"]');
    await page.locator('[data-appearance-tab="buttonbar"]').click();
    await page.locator('[data-behavior-field="showActionKeys"]').uncheck();
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.showActionKeys)).toBe(false);

    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await expect(page.locator('#search-button .search-button-icon')).toBeHidden();
    await page.locator('body').press('?');
    await expect(page.locator('.keyboard-cheat-sheet-modal')).toBeVisible();
});

/*
 * A handle on the edge while the bar is away: where it comes back from, larger
 * as the pointer nears, and a click on it brings the bar back.
 */
const handle = (page) => page.locator('.action-bar-edge-handle');
const handleSize = (page) => handle(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height, right: r.right, bottom: r.bottom, left: r.left };
});

test('a handle stands on the edge the bar slid into, and only then', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
    await expect(handle(page)).toBeHidden();
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await expect(handle(page)).toBeVisible();

    const box = await handleSize(page);
    // The page's edge, which is the body's: a scrollbar gutter stands beyond
    // it, and the bar itself is placed against the same edge.
    const edge = await page.evaluate(() => document.body.getBoundingClientRect().right);
    expect(box.right, 'the handle is not on the right edge').toBeGreaterThanOrEqual(edge - 1);

    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(false);
    await expect(handle(page)).toBeHidden();
});

test('the handle grows as the pointer nears the edge', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    const far = await handleSize(page);
    expect(far.bottom, 'the handle is not on the bottom edge').toBeGreaterThanOrEqual(899);

    await page.mouse.move(750, 900 - 60);
    await expect.poll(async () => (await handleSize(page)).height).toBeGreaterThan(far.height);
    const near = await handleSize(page);
    expect(near.width).toBeGreaterThan(far.width);
});

test('a click on the handle brings the bar back', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    // Dispatched rather than clicked: the pointer on the handle already
    // brings the bar back, and this is about the click on its own.
    await handle(page).dispatchEvent('click');
    await expect.poll(() => hidden(page)).toBe(false);
});

test('no handle for a bar in the header', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'header', actionBarAutoHideSeconds: 2 });
    await expect(bar(page)).toBeVisible();
    // A fixed wait: a handle would only show once the delay is up, so give the delay time to pass.
    await page.waitForTimeout(2500);
    await expect(handle(page)).toBeHidden();
});

// Browsing is not a reason to bring the bar back. Only a load, the pointer at
// its edge, focus moving into it and ' / Shift+O are.
test('a slid-away bar stays away while you browse the views', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);

    const steps = [
        ['Shift+B', 'library'],
        ['Escape', 'bookmarks'],
        ['Shift+I', 'inbox'],
        ['Escape', 'bookmarks'],
        [',', 'config'],
        ['Escape', 'bookmarks'],
    ];
    for (const [key, view] of steps) {
        await page.keyboard.press(key);
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.activeView), { message: `${key} did not reach ${view}` })
            .toBe(view);
        // A fixed wait: the bar must stay away after the browse, so there is nothing to wait for.
        await page.waitForTimeout(400);
        expect(await hidden(page), `the bar came back after ${key}`).toBe(true);
    }
});

test('a page switch leaves a slid-away bar where it is', async ({ page }) => {
    // The shared data has one page; a second is added for this test and
    // removed again, so the digit key has somewhere to go.
    const NAME = 'action-bar-page-switch';
    const pages = async (edit) => page.evaluate(async ({ name, add }) => {
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const list = await (await api('/api/pages')).json();
        const rest = list.filter((p) => p.name !== name);
        const next = add ? [...rest, { id: Math.max(...rest.map((p) => p.id)) + 1, name }] : rest;
        await api('/api/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) });
    }, { name: NAME, add: edit });

    await page.goto('/');
    await pages(true);
    try {
        await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
        expect(await page.evaluate(() => window.dashboardInstance.pages.length)).toBeGreaterThan(1);
        await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);

        const before = await page.evaluate(() => window.dashboardInstance.currentPageId);
        await page.keyboard.press('2');
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.currentPageId)).not.toBe(before);
        // A fixed wait: the bar must stay away after the page switch, so there is nothing to wait for.
        await page.waitForTimeout(400);
        expect(await hidden(page), 'the bar came back after a page switch').toBe(true);
    } finally {
        await pages(false);
    }
});

/*
 * Called by the pointer, the bar answers the pointer: a band along the edge
 * rather than a line, a moment's rest before it comes, a margin around it
 * that still counts as on it, and a short wait once the pointer has left.
 */
const settle = (page) => restingBox(bar(page));

test('called by the edge, it goes soon after the pointer leaves it', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 10 });
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(true);
    const edge = await page.evaluate(() => document.documentElement.clientWidth - 1);
    await page.mouse.move(edge, 450);
    await expect.poll(() => hidden(page)).toBe(false);
    const box = await settle(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(750, 450);
    // Not the ten second delay: well under two seconds.
    await expect.poll(() => hidden(page), { timeout: 2000 }).toBe(true);
});

test('the edge is a band: a little way in still calls the bar', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await page.mouse.move(18, 450);
    await expect.poll(() => hidden(page)).toBe(false);
});

test('the whole edge counts, not only the stretch beside the bar', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await page.mouse.move(2, 60);
    await expect.poll(() => hidden(page)).toBe(false);
});

test('a quick pass across the edge leaves the bar away', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    // Down into the band and straight back out, faster than the rest it asks for.
    await page.mouse.move(750, 895);
    await page.mouse.move(750, 450);
    // A fixed wait: a pass must do nothing, so there is no change to wait for.
    await page.waitForTimeout(400);
    expect(await hidden(page), 'a quick pass called the bar').toBe(true);
});

test('resting on the handle brings the bar back without a click', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    // Onto the handle and no further: no click.
    const box = await handle(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => hidden(page)).toBe(false);
});

test('leaving the window through the edge beside the bar calls it', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    const edge = await page.evaluate(() => document.documentElement.clientWidth);
    // Two moves: inside, short of the band, then past the window's edge.
    await page.mouse.move(edge - 60, 450);
    await page.mouse.move(edge + 40, 450);
    await expect.poll(() => hidden(page)).toBe(false);
});

test('a slight overshoot past the bar does not send it away', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await page.mouse.move(1, 450);
    await expect.poll(() => hidden(page)).toBe(false);
    const box = await settle(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // Just past its right side, inside the margin.
    await page.mouse.move(box.x + box.width + 25, box.y + box.height / 2);
    // A fixed wait: longer than the wait after leaving, so a bar that went shows.
    await page.waitForTimeout(1200);
    expect(await hidden(page), 'an overshoot counted as leaving').toBe(false);
});

test('called but never reached, it goes again', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 10 });
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(true);
    await page.mouse.move(1, 450);
    await expect.poll(() => hidden(page)).toBe(false);
    await page.mouse.move(750, 450);
    await expect.poll(() => hidden(page), { timeout: 3000 }).toBe(true);
});

test('a pointer parked on the edge does not call the bar again and again', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    // On the edge far above the bar: it comes, is never reached, and goes.
    await page.mouse.move(2, 20);
    await expect.poll(() => hidden(page)).toBe(false);
    await expect.poll(() => hidden(page), { timeout: 3000 }).toBe(true);
    // Small moves along the edge do not bring it straight back.
    await page.mouse.move(3, 24);
    await page.mouse.move(2, 28);
    // A fixed wait: longer than the rest the band asks for.
    await page.waitForTimeout(500);
    expect(await hidden(page), 'it came back without the pointer leaving the edge').toBe(true);
});

// Called by a key, the bar stays: the reader may be about to use it with the
// keys. The key again, or the pointer passing over it and leaving, lets it go.
test("brought back by ' it stays until the key again", async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(false);
    // A fixed wait: longer than the 2 second delay, so a bar that slid away although a key called it shows.
    await page.waitForTimeout(3500);
    expect(await hidden(page), 'slid away although a key called it').toBe(false);
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(true);
});

test('brought back by Shift+O it goes once the pointer has passed over it', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'left', actionBarAutoHideSeconds: 2 });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await page.keyboard.press('Shift+O');
    await expect.poll(() => hidden(page)).toBe(false);
    const box = await restingBox(bar(page));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // A fixed wait: longer than the 2 second delay, so a bar that slid away under the pointer shows.
    await page.waitForTimeout(3000);
    expect(await hidden(page), 'slid away under the pointer').toBe(false);

    // Leaving hands it back to the delay.
    await page.mouse.move(750, 450);
    // A fixed wait: the delay starts again on leaving, and part-way through it the bar must still be out.
    await page.waitForTimeout(1200);
    expect(await hidden(page), 'gone before its time').toBe(false);
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
});

// The intro (actionBarIntroStyle, off by default): the buttons animate in the
// chosen style whenever the bar comes into view -- after a load, and back from the edge.
const introPlayed = (page) => page.evaluate(() => window.ActionBarAutoHide.introPlayed());
const swelling = (page) => page.locator('.dashboard-section.section-controls .header-shortcuts .action-bar-intro');

test('switched off, nothing swells', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2 });
    await expect(bar(page)).toBeVisible();
    // A fixed wait: an intro would start within moments of the load, and proving none does needs time to pass.
    await page.waitForTimeout(600);
    expect(await introPlayed(page)).toBe(false);
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    const edge = await page.evaluate(() => document.documentElement.clientWidth - 1);
    await page.mouse.move(edge, 450);
    await expect.poll(() => hidden(page)).toBe(false);
    await expect(swelling(page)).toHaveCount(0);
});

test('switched on, the buttons swell after a load', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'header', actionBarIntroStyle: 'swell' });
    await expect.poll(() => introPlayed(page)).toBe(true);
    // And on every load, not once.
    await page.reload();
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await expect.poll(() => introPlayed(page)).toBe(true);
    await page.evaluate(async () => {
        window.dashboardInstance.settings.actionBarIntroStyle = 'off';
        await window.dashboardInstance.saveSettings?.();
    });
});

test('the intro waits until the what’s new modal is closed', async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
    // An install that last read an older release gets the notes on its next load.
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await page.evaluate(async () => {
        window.DiscoverabilityState?.setLastWhatsNewRelease?.('2026.08-dashboard-release-v1.3.0');
        window.dashboardInstance.settings.actionBarIntroStyle = 'swell';
        await window.dashboardInstance.saveSettings?.();
    });
    await dismissOnboardingIfPresent(page);
    // setBehavior resolves after the save, so the reload below finds it written.
    await page.evaluate(() => window.dashboardInstance.config.setBehavior('onboardingCompleted', true, ''));
    await page.goto('/');

    const modal = page.locator('.whats-new-modal');
    await expect(modal).toBeVisible({ timeout: 20_000 });
    // A fixed wait: the intro must not play under the modal, so there is nothing to wait for.
    await page.waitForTimeout(1000);
    expect(await introPlayed(page), 'played under the modal').toBe(false);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect.poll(() => introPlayed(page), { timeout: 4000 }).toBe(true);
    await page.evaluate(async () => {
        window.dashboardInstance.settings.actionBarIntroStyle = 'off';
        await window.dashboardInstance.saveSettings?.();
    });
});

test('coming back from the edge swells the buttons again', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'right', actionBarAutoHideSeconds: 2, actionBarIntroStyle: 'swell' });
    await expect.poll(() => hidden(page), { timeout: 4000 }).toBe(true);
    await expect(swelling(page)).toHaveCount(0);
    const edge = await page.evaluate(() => document.documentElement.clientWidth - 1);
    await page.mouse.move(edge, 450);
    await expect.poll(() => hidden(page)).toBe(false);
    expect(await swelling(page).count()).toBeGreaterThan(0);
});

test("brought back by ' the buttons swell too", async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom', actionBarIntroStyle: 'swell' });
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(true);
    await expect(swelling(page)).toHaveCount(0);
    await page.keyboard.press("'");
    await expect.poll(() => hidden(page)).toBe(false);
    expect(await swelling(page).count()).toBeGreaterThan(0);
});

for (const style of ['swell-middle', 'swell-together', 'unfold', 'accordion']) {
    test(`the ${style} style plays on the bar`, async ({ page }) => {
        await openDashboard(page, { actionBarPosition: 'bottom', actionBarIntroStyle: style });
        await page.keyboard.press("'");
        await expect.poll(() => hidden(page)).toBe(true);
        await page.keyboard.press("'");
        await expect(bar(page)).toHaveAttribute('data-intro-style', style);
        expect(await swelling(page).count()).toBeGreaterThan(0);
    });
}

test('the style is picked from a select in config', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom' });
    await page.keyboard.press(',');
    await page.click('[data-config-section="appearance"]');
    await page.locator('[data-appearance-tab="buttonbar"]').click();
    const select = page.locator('select[data-behavior-field="actionBarIntroStyle"]');
    // The ℹ beside the setting.
    await expect(page.locator('.config-info-btn[data-info-field="actionBarIntroStyle"]')).toBeVisible();
    // The bar plays the animation itself; config does not draw it a second time.
    await expect(page.locator('[data-behavior-field="actionBarIntroStyle"] .setting-art-intro')).toHaveCount(0);

    await select.selectOption('accordion');
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.actionBarIntroStyle)).toBe('accordion');
    await expect(select).toHaveValue('accordion');
    await page.evaluate(async () => {
        window.dashboardInstance.settings.actionBarIntroStyle = 'off';
        await window.dashboardInstance.saveSettings?.();
    });
});

test('a style picked in config plays on the bar at once, and the next one too', async ({ page }) => {
    await openDashboard(page, { actionBarPosition: 'bottom' });
    await page.keyboard.press(',');
    await page.click('[data-config-section="appearance"]');
    await page.locator('[data-appearance-tab="buttonbar"]').click();
    const select = page.locator('select[data-behavior-field="actionBarIntroStyle"]');

    await select.selectOption('unfold');
    await expect(bar(page)).toHaveAttribute('data-intro-style', 'unfold');
    await expect(bar(page)).not.toHaveAttribute('data-intro-style', 'unfold', { timeout: 4000 });

    await select.selectOption('swell-together');
    await expect(bar(page)).toHaveAttribute('data-intro-style', 'swell-together');
    expect(await swelling(page).count()).toBeGreaterThan(0);

    await select.selectOption('off');
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.actionBarIntroStyle)).toBe('off');
});
