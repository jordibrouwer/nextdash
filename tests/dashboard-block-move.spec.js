// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent, waitForConfigReady, openConfigPanel } = require('./e2e-helpers');

const blockSel = '#dashboard-layout .category[data-category-id]:not([data-smart-collection="true"])';

/**
 * Waits until the blocks have stopped moving, as widgets land and push them
 * about: two reads of every block's box in a row that agree.
 * @param {import('@playwright/test').Page} page
 */
async function layoutSettled(page) {
    let last = null;
    await expect.poll(async () => {
        const now = await page.evaluate(() => JSON.stringify(
            [...document.querySelectorAll('#dashboard-layout .category[data-category-id]')].map((el) => {
                const r = el.getBoundingClientRect();
                return [el.getAttribute('data-category-id'), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
            })));
        const same = now === last;
        last = now;
        return same;
    }, { timeout: 10_000, intervals: [250] }).toBe(true);
}

/**
 * A box once it has stopped gliding: two reads in a row that agree.
 * @param {import('@playwright/test').Locator} locator
 */
async function settledBox(locator) {
    let last = null;
    await expect.poll(async () => {
        const now = JSON.stringify(await locator.boundingBox());
        const same = now !== 'null' && now === last;
        last = now;
        return same;
    }, { intervals: [100] }).toBe(true);
    return JSON.parse(last);
}

async function openDashboard(page) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await markWhatsNewSeen(page, { extraPromoConfirmedKeys: ['nextdash:dashboard-grid-keyboard-promo-confirmed-v1'] });
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForSelector(blockSel, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => !!window.DashboardBlockMover);
    // Widgets still load in after the first paint and move the blocks beneath them.
    await layoutSettled(page);
}

async function moveFirstToSecond(page) {
    await page.evaluate(async () => {
        const rc = window.dashboardInstance.renderCore;
        const order = rc.blockOrderFromDom();
        // The first block the reader can arrange: smart collections stay on top.
        const id = order.find((x) => !x.startsWith('__smart_'));
        await rc.commitBlockMove({ id, order: window.BlockMoveModel.insertAt(order, id, 2), width: null });
    });
}

test.describe('moving blocks on the dashboard', () => {
    test('the predicted rectangle is where the block ends up', async ({ page }) => {
        await openDashboard(page);
        const { id, predicted } = await page.evaluate(async () => {
            const grid = document.getElementById('dashboard-layout');
            const rc = window.dashboardInstance.renderCore;
            const order = rc.blockOrderFromDom();
            const id = order.find((x) => !x.startsWith('__smart_'));
            const target = window.BlockMoveModel.insertAt(order, id, 2);
            const predicted = window.DashboardBlockMover.predictRect(grid, target, id, 1);
            await rc.commitBlockMove({ id, order: target, width: null, announce: false });
            return { id, predicted };
        });
        // The block glides to its place. Measure once the glide is over and
        // nothing moves: after a fixed 400 ms a slow runner was still halfway.
        await page.waitForFunction(() => [...document.querySelectorAll('#dashboard-layout .category[data-category-id]')]
            .every((el) => el.getAnimations().every((a) => a.playState !== 'running' && !a.pending)));
        await layoutSettled(page);
        const actual = await page.evaluate((blockId) => {
            const grid = document.getElementById('dashboard-layout');
            const g = grid.getBoundingClientRect();
            const b = grid.querySelector(`.category[data-category-id="${CSS.escape(blockId)}"]`).getBoundingClientRect();
            return { x: b.left - g.left, y: b.top - g.top, w: b.width, h: b.height };
        }, id);
        for (const k of ['x', 'y', 'w', 'h']) {
            expect(Math.abs(predicted[k] - actual[k])).toBeLessThanOrEqual(2);
        }
    });

    test('undo puts order and width back in one step', async ({ page }) => {
        await openDashboard(page);
        const before = await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom());
        await moveFirstToSecond(page);
        const toast = page.locator('#app-notification.has-action').filter({ hasText: 'Moved' });
        await expect(toast).toBeVisible();
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom())).toEqual(before);
    });

    test('undo of a move with a width change restores order and width', async ({ page }) => {
        await openDashboard(page);
        const before = await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom());
        const wid = before.find((x) => x.startsWith('w_'));
        expect(wid).toBeTruthy();
        await page.evaluate(async (id) => {
            const rc = window.dashboardInstance.renderCore;
            const order = rc.blockOrderFromDom();
            await rc.commitBlockMove({ id, order: window.BlockMoveModel.insertAt(order, id, 3), width: 2 });
        }, wid);
        const toast = page.locator('#app-notification.has-action').filter({ hasText: '2 columns' });
        await expect(toast).toBeVisible();
        expect(await page.evaluate((id) => window.dashboardInstance.renderCore.blockWidth(id), wid)).toBe(2);
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom())).toEqual(before);
        await expect.poll(() => page.evaluate((id) => window.dashboardInstance.renderCore.blockWidth(id), wid)).toBe(1);
    });

    test('Cmd/Ctrl+Z undoes the last move while its notice is up', async ({ page }) => {
        await openDashboard(page);
        const before = await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom());
        await moveFirstToSecond(page);
        await expect(page.locator('#app-notification.has-action')).toBeVisible();
        await page.locator('body').click({ position: { x: 5, y: 5 } });
        await page.keyboard.press('ControlOrMeta+z');
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom())).toEqual(before);
    });

    async function handleBox(page, index) {
        return page.locator(`${blockSel} .category-reorder-handle`).nth(index).boundingBox();
    }

    test('the page does not move while a block is carried', async ({ page }) => {
        await openDashboard(page);
        const rectsBefore = await page.evaluate(() => [...document.querySelectorAll('#dashboard-layout .category[data-category-id]')]
            .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top]; }));
        const from = await handleBox(page, 0);
        const to = await page.locator(blockSel).nth(2).boundingBox();
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width * 0.75, to.y + 20, { steps: 8 });
        await expect(page.locator('.block-landing')).toBeVisible();
        const rectsDuring = await page.evaluate(() => [...document.querySelectorAll('#dashboard-layout .category[data-category-id]')]
            .map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top]; }));
        expect(rectsDuring).toEqual(rectsBefore);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.locator('.block-landing')).toHaveCount(0);
    });

    test('the landing box is where the block lands', async ({ page }) => {
        await openDashboard(page);
        const id = await page.locator(blockSel).first().getAttribute('data-category-id');
        const from = await handleBox(page, 0);
        const to = await page.locator(blockSel).nth(2).boundingBox();
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width * 0.75, to.y + 20, { steps: 8 });
        // The box glides to its place; measure it once it is there.
        const box = await settledBox(page.locator('.block-landing'));
        await page.mouse.up();
        await expect(page.locator('.block-landing')).toHaveCount(0);
        const landed = await settledBox(page.locator(`#dashboard-layout .category[data-category-id="${id}"]`));
        expect(Math.abs(box.x - landed.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(box.y - landed.y)).toBeLessThanOrEqual(2);
        expect(Math.abs(box.width - landed.width)).toBeLessThanOrEqual(2);
    });

    test('Escape and a drop outside the grid change nothing', async ({ page }) => {
        await openDashboard(page);
        const before = await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom());
        const from = await handleBox(page, 0);
        const to = await page.locator(blockSel).nth(2).boundingBox();
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width * 0.75, to.y + 20, { steps: 6 });
        await page.mouse.move(5, 5, { steps: 4 });
        await page.mouse.up();
        expect(await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom())).toEqual(before);
    });

    test('a seam makes the block wide, W turns it back', async ({ page }) => {
        await openDashboard(page);
        const from = await handleBox(page, 0);
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        const seam = page.locator('.block-seam').first();
        const s = await seam.boundingBox();
        await page.mouse.move(s.x + s.width / 2, s.y + 60, { steps: 6 });
        await expect(page.locator('.block-landing')).toHaveAttribute('data-width', '2');
        await page.keyboard.press('w');
        await expect(page.locator('.block-landing')).toHaveAttribute('data-width', '1');
        await page.keyboard.press('Escape');
        await page.mouse.up();
    });

    test('W during a drag holds through the next small move', async ({ page }) => {
        await openDashboard(page);
        const from = await handleBox(page, 0);
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        await page.mouse.move(from.x + 8, from.y + 6, { steps: 2 });
        const landing = page.locator('.block-landing');
        await expect(landing).toBeVisible();
        const was = await landing.getAttribute('data-width');
        const toggled = was === '2' ? '1' : '2';
        await page.keyboard.press('w');
        await expect(landing).toHaveAttribute('data-width', toggled);
        await page.mouse.move(from.x + 10, from.y + 6);
        await page.mouse.move(from.x + 10, from.y + 8);
        await expect(landing).toHaveAttribute('data-width', toggled);
        await page.keyboard.press('Escape');
        await page.mouse.up();
    });

    test('a jiggle on the handle of a spread category leaves it spread', async ({ page }) => {
        await openDashboard(page);
        const catSel = `${blockSel}:not(.dashboard-widget):not([data-widget-id])`;
        const id = await page.locator(catSel).first().getAttribute('data-category-id');
        await page.evaluate(async (cid) => {
            const rc = window.dashboardInstance.renderCore;
            await rc.setBlockWidth(cid, 2);
            rc.redrawKeepingPlace(cid);
        }, id);
        const width = () => page.evaluate((cid) => window.dashboardInstance.renderCore.blockWidth(cid), id);
        expect(await width()).toBe(2);
        await layoutSettled(page);
        const orderBefore = await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom());
        const h = await page.locator(`${catSel}[data-category-id="${id}"] .category-reorder-handle`).boundingBox();
        await page.mouse.move(h.x + 4, h.y + 4);
        await page.mouse.down();
        await page.mouse.move(h.x + 6, h.y + 4);
        await page.mouse.up();
        // A fixed wait: nothing may change after a press that did not move, so there
        // is no event to wait for.
        await page.waitForTimeout(300);
        expect(await width()).toBe(2);
        expect(await page.evaluate(() => window.dashboardInstance.renderCore.blockOrderFromDom())).toEqual(orderBefore);
        await expect(page.locator('#app-notification.show').filter({ hasText: 'Moved' })).toHaveCount(0);
    });

    test('another pointer lifting or cancelling does not drop the carried block', async ({ page }) => {
        await openDashboard(page);
        const from = await handleBox(page, 0);
        const to = await page.locator(blockSel).nth(2).boundingBox();
        await page.mouse.move(from.x + 4, from.y + 4);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width * 0.75, to.y + 20, { steps: 6 });
        await expect(page.locator('.block-landing')).toBeVisible();
        await page.evaluate(() => {
            const at = { bubbles: true, pointerType: 'touch', pointerId: 99, clientX: 5, clientY: 5 };
            document.dispatchEvent(new PointerEvent('pointerup', at));
            document.dispatchEvent(new PointerEvent('pointercancel', at));
        });
        await expect(page.locator('.block-landing')).toBeVisible();
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(page.locator('.block-landing')).toHaveCount(0);
    });

    test('a long press with touch carries the block and offers a width toggle', async ({ page }) => {
        await openDashboard(page);
        const from = await handleBox(page, 0);
        const to = await page.locator(blockSel).nth(2).boundingBox();
        await page.evaluate(({ x, y }) => {
            const h = document.querySelector('#dashboard-layout .category:not([data-smart-collection="true"]) .category-reorder-handle');
            h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, button: 0, clientX: x, clientY: y }));
        }, { x: from.x + 4, y: from.y + 4 });
        // A fixed wait: the press has to be held past the long-press threshold before
        // the block lets go of its place.
        await page.waitForTimeout(450);
        await page.evaluate(({ x, y }) => {
            document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', pointerId: 7, clientX: x, clientY: y }));
        }, { x: to.x + to.width * 0.75, y: to.y + 20 });
        await expect(page.locator('.block-landing')).toBeVisible();
        await expect(page.locator('.block-landing-width')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.locator('.block-landing')).toHaveCount(0);
    });

    test('a touch that moves before the press is long enough does not carry', async ({ page }) => {
        await openDashboard(page);
        const from = await handleBox(page, 0);
        await page.evaluate(({ x, y }) => {
            const h = document.querySelector('#dashboard-layout .category:not([data-smart-collection="true"]) .category-reorder-handle');
            h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, button: 0, clientX: x, clientY: y }));
            document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', pointerId: 7, clientX: x + 30, clientY: y + 30 }));
        }, { x: from.x + 4, y: from.y + 4 });
        // A fixed wait: the long-press threshold has to pass without the block
        // being carried, so there is nothing to wait for.
        await page.waitForTimeout(500);
        await expect(page.locator('.block-landing')).toHaveCount(0);
    });

    test('with the layout locked a block cannot be picked up', async ({ page }) => {
        await openDashboard(page);
        const setLock = (value) => page.evaluate(async (v) => {
            const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const current = await (await api('/api/settings')).json();
            current.lockLayout = v;
            await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(current) });
        }, value);
        await setLock(true);
        try {
            await openDashboard(page);
            await expect(page.locator('body.layout-locked')).toHaveCount(1);
            const from = await handleBox(page, 0);
            const to = await page.locator(blockSel).nth(2).boundingBox();
            await page.mouse.move(from.x + 4, from.y + 4);
            await page.mouse.down();
            await page.mouse.move(to.x + to.width * 0.75, to.y + 20, { steps: 6 });
            await expect(page.locator('.block-landing')).toHaveCount(0);
            await page.mouse.up();
        } finally {
            await setLock(false);
        }
    });

    test('the grip carries a block under a header style other than the theme\'s', async ({ page }) => {
        await openDashboard(page);
        await waitForConfigReady(page);
        await page.evaluate(() => window.dashboardInstance.config.openConfigView('appearance'));
        await page.waitForSelector('#config-appearance-body', { timeout: 20_000 });
        await page.click('[data-appearance-tab="display"]');
        const style = page.locator('[data-behavior-field="categoryHeaderStyle"]');
        await openConfigPanel(page, style);
        await style.selectOption('underlined');
        await expect.poll(() => page.getAttribute('body', 'data-cat-head')).toBe('underlined');
        try {
            await openDashboard(page);
            // The name sits right after the grip: with the grip zero wide it covered it.
            await expect(page.locator(`${blockSel} .category-title-name`).first()).toBeVisible();
            const from = await handleBox(page, 0);
            expect(from.width).toBeGreaterThan(8);
            const to = await page.locator(blockSel).nth(2).boundingBox();
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(to.x + to.width * 0.75, to.y + 20, { steps: 8 });
            await expect(page.locator('.block-landing')).toBeVisible();
            await page.keyboard.press('Escape');
            await page.mouse.up();
        } finally {
            await page.evaluate(() => window.dashboardInstance.config.openConfigView('appearance'));
            await page.click('[data-appearance-tab="display"]');
            await style.selectOption('theme');
            // Follow the theme: the header the theme states, if any.
            await expect.poll(() => page.evaluate(() => document.body.getAttribute('data-cat-head') === window.ThemeLoader.resolveCatHead('theme', document.body.getAttribute('data-theme')))).toBe(true);
        }
    });
});
