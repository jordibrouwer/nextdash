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
