// @ts-check
const { test, expect } = require('./fixtures');
const {
    markWhatsNewSeen,
    dismissBlockingOverlays,
    dismissOnboardingIfPresent,
    WRITE_TOKEN,
} = require('./e2e-helpers');

/**
 * Featured bookmark: right-click → "Feature" draws the row as a wide card at
 * the top of its category. One per category; the same row otherwise.
 */
const CAT_ID = 'feature-zone';
const stamp = Date.now();
const URLS = {
    one: `https://feature-one-${stamp}.example/`,
    two: `https://feature-two-${stamp}.example/`,
    three: `https://feature-three-${stamp}.example/`,
};
const IMAGE = '/data/preview-images/feature-test.png';
// A 1x1 PNG: the picture only has to load.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const HEADERS = { 'X-NextDash-Token': WRITE_TOKEN, 'Content-Type': 'application/json' };

async function seed(request) {
    const cats = await (await request.get('/api/categories?page=1')).json();
    await request.post('/api/categories?page=1', {
        headers: HEADERS,
        data: [...cats.filter((c) => c.id !== CAT_ID), { id: CAT_ID, name: 'Feature Zone', icon: '' }],
    });
    const mine = new Set(Object.values(URLS));
    const existing = (await (await request.get('/api/bookmarks?page=1')).json()).filter((b) => !mine.has(b.url));
    const added = [
        // The first has a description and a picture; the others have neither.
        { name: 'Feature one', url: URLS.one, shortcut: '', category: CAT_ID, previewDesc: 'The first one has a description worth two lines.', previewImage: IMAGE, createdAt: Date.now() },
        { name: 'Feature two', url: URLS.two, shortcut: '', category: CAT_ID, createdAt: Date.now() },
        { name: 'Feature three', url: URLS.three, shortcut: '', category: CAT_ID, pinned: true, createdAt: Date.now() },
    ];
    const res = await request.post('/api/bookmarks?page=1', { headers: HEADERS, data: [...existing, ...added] });
    expect(res.ok()).toBeTruthy();
    // A page save carries `featured` from the stored row, so the card an
    // earlier test left behind is cleared the way the app clears it.
    const cleared = await request.patch('/api/bookmarks', {
        headers: HEADERS,
        data: { page: 1, updates: Object.values(URLS).map((url) => ({ url, fields: { featured: false } })) },
    });
    expect(cleared.ok()).toBeTruthy();
}

async function load(page) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(page.request);
    // The preview endpoint is what the card asks for its picture; only the
    // first address has one.
    await page.route('**/api/bookmark-preview*', (route) => {
        const hasPicture = decodeURIComponent(route.request().url()).includes('feature-one');
        return route.fulfill({
            json: hasPicture
                ? { title: 'Feature one', description: 'The first one has a description worth two lines.', image: IMAGE, imageSource: 'x', domain: 'feature-one' }
                : { title: '', description: '', image: '', imageSource: '', domain: '' },
        });
    });
    await page.route(`**${IMAGE}`, (route) => route.fulfill({ body: PNG, contentType: 'image/png' }));
    await markWhatsNewSeen(page);
    await page.goto(`/?_=${Date.now()}`);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    return page.locator(`#dashboard-layout .category[data-category-id="${CAT_ID}"]`);
}

const row = (category, url) => category.locator(`.bookmark-link[data-bookmark-url="${url}"]`);

/** Right-click until the menu is up: a render just after load redraws the rows. */
async function menuAction(page, category, url, action) {
    await expect(async () => {
        await row(category, url).first().click({ button: 'right' });
        await expect(page.locator(`#bookmark-context-menu [data-action="${action}"]`)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
    await page.locator(`#bookmark-context-menu [data-action="${action}"]`).click();
}

const order = (category) => category.locator('.bookmarks-list > .bookmark-link').evaluateAll((els) => els.map((el) => el.getAttribute('data-bookmark-url')));

test('Feature draws a card at the top, without a second row, and it survives a reload', async ({ page }) => {
    const category = await load(page);
    await expect(category.locator('.bookmark-featured')).toHaveCount(0);

    await menuAction(page, category, URLS.one, 'feature');
    const card = category.locator('.bookmark-link.bookmark-featured');
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute('data-bookmark-url', URLS.one);
    // Above the pinned row and every other, and listed once.
    expect((await order(category))[0]).toBe(URLS.one);
    await expect(category.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`)).toHaveCount(1);
    // Picture, name, description and host.
    await expect(card.locator('img.bookmark-featured-image')).toHaveAttribute('src', IMAGE);
    await expect(card.locator('.bookmark-text')).toHaveText('Feature one');
    await expect(card.locator('.bookmark-featured-desc')).toHaveText('The first one has a description worth two lines.');
    await expect(card.locator('.bookmark-featured-host')).toHaveText(`feature-one-${stamp}.example`);

    // Stored, and read back after a reload.
    const stored = await (await page.request.get('/api/bookmarks?page=1')).json();
    expect(stored.filter((b) => b.featured).map((b) => b.url)).toEqual([URLS.one]);
    await page.reload();
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await expect(category.locator('.bookmark-link.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
    await expect(category.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`)).toHaveCount(1);
});

test('Shift+R on a selected row features it, and Shift+R again stops', async ({ page }) => {
    const category = await load(page);
    // Focus puts the keyboard cursor on the row (focusin), as Tab would.
    const selected = () => page.evaluate(() => window.dashboardInstance.keyboardNavigation.getSelectedBookmark()?.url || '');
    await category.locator(`.bookmark-link[data-bookmark-url="${URLS.two}"] .bookmark-open`).focus();
    await expect.poll(selected).toBe(URLS.two);

    await page.keyboard.press('Shift+R');
    const card = category.locator('.bookmark-link.bookmark-featured');
    await expect(card).toHaveAttribute('data-bookmark-url', URLS.two);
    expect((await order(category))[0]).toBe(URLS.two);

    await page.keyboard.press('Shift+R');
    await expect(category.locator('.bookmark-featured')).toHaveCount(0);
});

test('clicking the card opens the bookmark', async ({ page, context }) => {
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    const card = category.locator('.bookmark-link.bookmark-featured');
    await expect(card).toHaveCount(1);

    await context.route(/feature-one-\d+\.example/, (route) => route.abort());
    // The picture, not the name: the whole card is the link.
    const [request] = await Promise.all([
        context.waitForEvent('request', (r) => r.url().includes(`feature-one-${stamp}.example`)),
        card.locator('.bookmark-featured-media').click(),
    ]);
    expect(request.url()).toBe(URLS.one);
});

test('featuring another bookmark moves the card; Stop featuring restores the plain row', async ({ page }) => {
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);

    await menuAction(page, category, URLS.two, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveCount(1);
    await expect(category.locator('.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.two);
    // One is a plain row again, not a card.
    await expect(row(category, URLS.one)).not.toHaveClass(/bookmark-featured/);
    await expect(row(category, URLS.one)).toHaveCount(1);
    expect((await order(category))[0]).toBe(URLS.two);
    // No picture and no description: the flat field with the letter or favicon.
    await expect(category.locator('.bookmark-featured .bookmark-featured-media')).toHaveClass(/is-fallback/);
    await expect(category.locator('.bookmark-featured .bookmark-featured-image')).toHaveCount(0);
    const stored = await (await page.request.get('/api/bookmarks?page=1')).json();
    expect(stored.filter((b) => b.featured).map((b) => b.url)).toEqual([URLS.two]);

    await menuAction(page, category, URLS.two, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveCount(0);
    await expect(row(category, URLS.two)).toHaveCount(1);
    // Back in manual order, with the pinned row first.
    expect((await order(category))[0]).toBe(URLS.three);
    const after = await (await page.request.get('/api/bookmarks?page=1')).json();
    expect(after.filter((b) => b.featured)).toHaveLength(0);
});

test('the card keeps the row menu, which now offers Stop featuring', async ({ page }) => {
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveCount(1);
    // The row menu on the card offers the way back.
    await expect(async () => {
        await category.locator('.bookmark-featured').click({ button: 'right' });
        await expect(page.locator('#bookmark-context-menu [data-action="feature"]')).toHaveText(/Stop featuring/, { timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
});

/** The cursor on a row: focus puts it there, as Tab would. */
const cursorOn = (page, category, url) => category.locator(`.bookmark-link[data-bookmark-url="${url}"] .bookmark-open`).first().focus();
const selectedUrl = (page) => page.evaluate(() => window.dashboardInstance.keyboardNavigation.getSelectedBookmark()?.url || '');

test('j and k walk onto and off the card, and Enter opens it', async ({ page, context }) => {
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-link.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
    // The card, then the pinned row, then the rest.
    expect((await order(category))).toEqual([URLS.one, URLS.three, URLS.two]);

    await cursorOn(page, category, URLS.three);
    await expect.poll(() => selectedUrl(page)).toBe(URLS.three);
    // k: up from the first ordinary row, onto the card.
    await page.keyboard.press('k');
    await expect.poll(() => selectedUrl(page)).toBe(URLS.one);
    // j: off the card, onto the next row.
    await page.keyboard.press('j');
    await expect.poll(() => selectedUrl(page)).toBe(URLS.three);
    await page.keyboard.press('j');
    await expect.poll(() => selectedUrl(page)).toBe(URLS.two);
    await page.keyboard.press('k');
    await page.keyboard.press('k');
    await expect.poll(() => selectedUrl(page)).toBe(URLS.one);

    // Enter on the card opens the bookmark, like Enter on any row.
    await context.route(/feature-one-\d+\.example/, (route) => route.abort());
    const [request] = await Promise.all([
        context.waitForEvent('request', (r) => r.url().includes(`feature-one-${stamp}.example`)),
        page.keyboard.press('Enter'),
    ]);
    expect(request.url()).toBe(URLS.one);
});

test('moving the featured bookmark to another category: it is a plain row there and the old category has no card', async ({ page }) => {
    const OTHER = 'feature-zone-2';
    const OTHER_URL = `https://feature-other-${stamp}.example/`;
    const cats = await (await page.request.get('/api/categories?page=1')).json();
    await page.request.post('/api/categories?page=1', {
        headers: HEADERS,
        data: [...cats.filter((c) => c.id !== OTHER), { id: OTHER, name: 'Feature Zone Two', icon: '' }],
    });
    const rows = (await (await page.request.get('/api/bookmarks?page=1')).json()).filter((b) => b.url !== OTHER_URL);
    await page.request.post('/api/bookmarks?page=1', {
        headers: HEADERS,
        data: [...rows, { name: 'Feature other', url: OTHER_URL, shortcut: '', category: OTHER, createdAt: Date.now() }],
    });

    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);

    // The Move popover, from the card's own row, by its key.
    await cursorOn(page, category, URLS.one);
    await expect.poll(() => selectedUrl(page)).toBe(URLS.one);
    await page.keyboard.press('m');
    await page.locator(`.move-popover-item[data-type="category"][data-id="${OTHER}"]`).click();

    const target = page.locator(`#dashboard-layout .category[data-category-id="${OTHER}"]`);
    await expect(target.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`)).toHaveCount(1);
    await expect(category.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`)).toHaveCount(0);
    // The old category has no card.
    await expect(category.locator('.bookmark-featured')).toHaveCount(0);
    // The server clears the flag on a row that changed category (bookmark_carry.go),
    // and a reload shows the row plain in its new place.
    await expect.poll(async () => (await (await page.request.get('/api/bookmarks?page=1')).json())
        .filter((b) => b.featured).map((b) => b.url)).toEqual([]);
    await page.reload();
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await expect(target.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`)).toHaveCount(1);
    await expect(target.locator('.bookmark-featured')).toHaveCount(0);
    await expect(category.locator('.bookmark-featured')).toHaveCount(0);
});

test('undo of that move brings the card back', async ({ page }) => {
    const OTHER = 'feature-zone-2';
    const cats = await (await page.request.get('/api/categories?page=1')).json();
    await page.request.post('/api/categories?page=1', {
        headers: HEADERS,
        data: [...cats.filter((c) => c.id !== OTHER), { id: OTHER, name: 'Feature Zone Two', icon: '' }],
    });
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
    await menuAction(page, category, URLS.one, 'move');
    await page.locator(`.move-popover-item[data-type="category"][data-id="${OTHER}"]`).click();
    const stored = async () => (await (await page.request.get('/api/bookmarks?page=1')).json()).find((b) => b.url === URLS.one);
    // The move is stored before it is undone, so the server has dropped the flag.
    await expect.poll(async () => (await stored()).category).toBe(OTHER);

    await page.locator('#app-notification').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => {
        const b = await stored();
        return [b.category, Boolean(b.featured)];
    }).toEqual([CAT_ID, true]);
    await expect(category.locator('.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
});

test('right after a move to another category the moved row is not drawn as that category\'s card', async ({ page }) => {
    // The server drops the flag on a move (bookmark_carry.go); the page must too,
    // before any reload, or it draws a card the server no longer has.
    const OTHER = 'feature-zone-2';
    const OTHER_URL = `https://feature-other-${stamp}.example/`;
    const cats = await (await page.request.get('/api/categories?page=1')).json();
    await page.request.post('/api/categories?page=1', {
        headers: HEADERS,
        data: [...cats.filter((c) => c.id !== OTHER), { id: OTHER, name: 'Feature Zone Two', icon: '' }],
    });
    const rows = (await (await page.request.get('/api/bookmarks?page=1')).json()).filter((b) => b.url !== OTHER_URL);
    await page.request.post('/api/bookmarks?page=1', {
        headers: HEADERS,
        data: [...rows, { name: 'Feature other', url: OTHER_URL, shortcut: '', category: OTHER, createdAt: Date.now() }],
    });
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await cursorOn(page, category, URLS.one);
    await page.keyboard.press('m');
    await page.locator(`.move-popover-item[data-type="category"][data-id="${OTHER}"]`).click();
    const target = page.locator(`#dashboard-layout .category[data-category-id="${OTHER}"]`);
    await expect(target.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`)).toHaveCount(1);
    await expect(target.locator('.bookmark-featured')).toHaveCount(0);
});

/** Drag a row onto the lower part of another row, the way the drag spec does. */
async function dragBelow(page, from, to) {
    const fb = await from.boundingBox();
    if (!fb) throw new Error('missing box');
    await page.mouse.move(fb.x + fb.width * 0.6, fb.y + fb.height / 2);
    await page.mouse.down();
    await page.mouse.move(fb.x + fb.width * 0.6, fb.y + fb.height / 2 + 10, { steps: 4 });
    // Once the drag has started the wide card is lifted out of the list and the
    // rows below it move up, so the target is measured only now: a box taken
    // before the drag sends a slow runner's pointer past the row.
    await expect.poll(() => page.evaluate(() => Boolean(window.__dragReorderState?.selected)), { timeout: 5_000 }).toBe(true);
    const tb = await to.boundingBox();
    if (!tb) throw new Error('missing target box');
    await page.mouse.move(tb.x + tb.width * 0.5, tb.y + tb.height * 0.85, { steps: 14 });
    // Measured again where the pointer is, in case the placeholder moved the row.
    const settled = await to.boundingBox();
    if (settled) await page.mouse.move(settled.x + settled.width * 0.5, settled.y + settled.height * 0.85, { steps: 2 });
    await page.mouse.up();
}

test('dragging the card below another row in manual order keeps it the card, and a reload puts it back on top', async ({ page }) => {
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);

    await dragBelow(page, category.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`), category.locator(`.bookmark-link[data-bookmark-url="${URLS.two}"]`));
    // The drop happened: the stored order has the card's row below the other one.
    await expect.poll(async () => {
        const rows = (await (await page.request.get('/api/bookmarks?page=1')).json()).map((b) => b.url);
        return rows.indexOf(URLS.one) > rows.indexOf(URLS.two);
    }, { timeout: 10_000 }).toBe(true);

    // Still the card, still one card, nothing lost.
    await expect(category.locator('.bookmark-link.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
    expect(await order(category)).toHaveLength(3);
    const stored = (await (await page.request.get('/api/bookmarks?page=1')).json()).filter((b) => b.featured).map((b) => b.url);
    expect(stored).toEqual([URLS.one]);

    // A reload draws the card at the top again, whatever the drag did to the saved order.
    await page.reload();
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await expect(category.locator('.bookmark-link.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
    expect((await order(category))[0]).toBe(URLS.one);
});

test('right after dragging the card below another row it is still drawn at the top of its category', async ({ page }) => {
    // The card is drawn first whatever the stored order, so a drop below another
    // row must redraw at once, not leave the wide card where it was dropped.
    const category = await load(page);
    await menuAction(page, category, URLS.one, 'feature');
    await dragBelow(page, category.locator(`.bookmark-link[data-bookmark-url="${URLS.one}"]`), category.locator(`.bookmark-link[data-bookmark-url="${URLS.two}"]`));
    // The drop happened: the stored order has the card's row below the other one.
    await expect.poll(async () => {
        const rows = (await (await page.request.get('/api/bookmarks?page=1')).json()).map((b) => b.url);
        return rows.indexOf(URLS.one) > rows.indexOf(URLS.two);
    }, { timeout: 10_000 }).toBe(true);
    // No reload: the screen already shows it as the card on top.
    expect((await order(category))[0]).toBe(URLS.one);
    await expect(category.locator('.bookmark-link.bookmark-featured')).toHaveAttribute('data-bookmark-url', URLS.one);
});

test('in a category of two columns the card spans both, follows the width back to one, and goes when unfeatured', async ({ page }) => {
    const category = await load(page);
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        d.settings.layoutPreset = 'default';
        d.settings.packedColumns = false;
        d.settings.columnsPerRow = 3;
        // Three bookmarks at two per column: spread, the category takes two.
        d.settings.categoryItemLimit = 2;
        await d.saveSettings?.();
        d.renderDashboard({ animate: false, forceFull: true });
    });
    await menuAction(page, category, URLS.one, 'feature');
    const card = category.locator('.bookmark-link.bookmark-featured');
    await expect(card).toHaveAttribute('data-bookmark-url', URLS.one);

    const spread = (on) => page.evaluate(({ id, on }) => {
        const d = window.dashboardInstance;
        window.DashboardCategorySpan.setCategorySpread(d, id, on);
        window.DashboardCategorySpan.refreshCategorySpreadUi(d, id);
    }, { id: CAT_ID, on });
    const boxes = () => category.evaluate((el) => {
        const width = (sel) => Math.round(el.querySelector(sel)?.getBoundingClientRect().width || 0);
        const list = el.querySelector('.bookmarks-list');
        const pad = getComputedStyle(list);
        const inner = list.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
        const lines = [...el.querySelectorAll('.bookmarks-list > .bookmark-link:not(.bookmark-featured)')]
            .map((r) => Math.round(r.getBoundingClientRect().top));
        return {
            columns: pad.gridTemplateColumns.split(' ').length,
            cardFillsList: Math.abs(width('.bookmark-featured') - inner) <= 1,
            // The card's own picture column, not the icon column of a plain row.
            pictureIsWide: width('.bookmark-featured-media') > 100,
            restSharesALine: lines.length > 1 && lines[0] === lines[1],
        };
    });

    await spread(true);
    await expect(category).toHaveClass(/category--wide/);
    await expect.poll(boxes).toEqual({ columns: 2, cardFillsList: true, pictureIsWide: true, restSharesALine: true });

    await spread(false);
    await expect(category).not.toHaveClass(/category--wide/);
    await expect(card).toHaveCount(1);
    await expect.poll(async () => (await boxes()).cardFillsList).toBe(true);

    await spread(true);
    await expect(category).toHaveClass(/category--wide/);
    await menuAction(page, category, URLS.one, 'feature');
    await expect(category.locator('.bookmark-featured')).toHaveCount(0);
    // A plain row again, in one column like the others.
    await expect.poll(() => category.evaluate((el) => {
        const list = el.querySelector('.bookmarks-list').getBoundingClientRect().width;
        return [...el.querySelectorAll('.bookmarks-list > .bookmark-link')].every((r) => r.getBoundingClientRect().width < list * 0.6);
    })).toBe(true);
    await spread(false);
});
