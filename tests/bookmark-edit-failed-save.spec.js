// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, prepareDashboardInteraction } = require('./e2e-helpers');

/**
 * What the reader did in the edit form and the row menu is
 * not lost: not by a refused save, a question over the form, a page read that
 * answers late or a page change.
 */

async function open(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1500, height: 950 });
    await page.route('**/api/bookmark-preview*', (route) => route.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({ title: '' }),
    }));
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await prepareDashboardInteraction(page);
    await page.evaluate(() => document.querySelectorAll('.quickstart-card').forEach((el) => el.remove()));
}

/** A bookmark on a page; with otherPage, on a page of its own with two categories. */
async function seed(page, { otherPage = false, shortcut = '', unsorted = false } = {}) {
    return page.evaluate(async (opts) => {
        const d = window.dashboardInstance;
        const stamp = Date.now();
        let pageId = opts.unsorted ? 999999 : Number(d.currentPageId);
        let category = opts.unsorted ? '' : String(d.categories[0].id);
        if (opts.otherPage) {
            pageId = Number((await d.structureCreate.createPageFromForm(`Other ${stamp}`)).id);
            await d.structureCreate.createCategoryFromForm(pageId, 'Alpha');
            category = String((await d.structureCreate.createCategoryFromForm(pageId, 'Beta')).id);
        }
        const url = `https://edit-form-${stamp}.example/a`;
        const res = await window.nextDashFetch('/api/bookmarks/add', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ page: pageId, bookmark: { name: 'Before', url, category, shortcut: opts.shortcut } }),
        });
        if (!res.ok) throw new Error(`seed ${res.status}`);
        await d.refreshAfterBookmarkMutation({ pageIds: [pageId, d.currentPageId] });
        return { url, pageId, category };
    }, { otherPage, shortcut, unsorted });
}

const stored = (page, pageId) => page.evaluate(async (id) => (await fetch(`/api/bookmarks?page=${id}`)).json(), pageId);

async function openEdit(page, { url, pageId }) {
    await page.evaluate(({ url: u, pageId: id }) => {
        const d = window.dashboardInstance;
        const list = Number(d.currentPageId) === id ? d.bookmarks : d.allBookmarks;
        d.openBookmarkFormModal({ mode: 'edit', bookmark: list.find((b) => b.url === u) });
    }, { url, pageId });
    const form = page.locator('#bookmark-form-modal .bookmark-inline-form');
    await expect(form).toBeVisible();
    return form;
}

const modal = (page) => page.locator('#bookmark-form-modal');
const question = (page) => page.locator('#app-modal.show');
const save = (form) => form.locator('.bookmark-inline-actions .bookmark-inline-save');

for (const refusal of [
    { name: 'a server error', status: 500, body: {} },
    { name: 'a page changed elsewhere', status: 409, body: { error: 'stale_page' } },
]) {
    test(`a save refused with ${refusal.name} keeps the form, and can be saved again`, async ({ page }) => {
        await open(page);
        const row = await seed(page);
        let refused = 0;
        await page.route('**/api/bookmarks?page=*', (route) => {
            if (route.request().method() !== 'POST' || refused) return route.fallback();
            refused += 1;
            return route.fulfill({ status: refusal.status, contentType: 'application/json', body: JSON.stringify(refusal.body) });
        });
        const form = await openEdit(page, row);
        const newUrl = `${row.url}-new`;
        await form.locator('[data-field="url"]').fill(newUrl);
        await form.locator('[data-field="name"]').fill('After');
        await form.locator('[data-field="note"]').fill('typed at length');
        await save(form).click();
        await expect.poll(() => refused).toBe(1);
        // Past the reload a stale page gets.
        await page.waitForTimeout(900);
        await expect(modal(page)).toHaveClass(/show/);
        await expect(form.locator('[data-field="note"]')).toHaveValue('typed at length');
        expect((await stored(page, row.pageId)).find((b) => b.url === row.url)?.name).toBe('Before');

        await save(form).click();
        await expect(modal(page)).not.toHaveClass(/show/, { timeout: 10_000 });
        const after = await stored(page, row.pageId);
        expect(after.filter((b) => b.url === row.url)).toHaveLength(0);
        expect(after.filter((b) => b.url === newUrl).map((b) => [b.name, b.note])).toEqual([['After', 'typed at length']]);
        await expect(page.locator(`.bookmark-link[data-bookmark-url="${newUrl}"]`).first()).toBeVisible();
    });
}

test('a shortcut an Unsorted bookmark has is refused in the form', async ({ page }) => {
    await open(page);
    await seed(page, { unsorted: true, shortcut: 'QZX' });
    const row = await seed(page);
    const form = await openEdit(page, row);
    await form.locator('[data-field="shortcut"]').fill('QZX');
    await expect(form.locator('[data-field="shortcut"]')).toHaveClass(/field-conflict/);
});

test('Escape on the discard question answers the question, and only that', async ({ page }) => {
    await open(page);
    const form = await openEdit(page, await seed(page));
    await form.locator('[data-field="name"]').fill('Changed');
    await page.keyboard.press('Escape');
    await expect(question(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    // Guards something that must not happen: the same Escape asking the question again.
    await page.waitForTimeout(300);
    await expect(question(page)).toHaveCount(0);
    await expect(modal(page)).toHaveClass(/show/);

    await form.locator('.bookmark-inline-delete').click();
    await expect(question(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    await expect(modal(page)).toHaveClass(/show/);
});

test('leaving with unsaved edits asks once and takes the form along', async ({ page }) => {
    await open(page);
    const form = await openEdit(page, await seed(page));
    await form.locator('[data-field="name"]').fill('Changed');
    await page.evaluate(() => { void window.dashboardInstance.confirmInlineEditBeforeNavigation(); });
    await expect(question(page)).toBeVisible();
    await page.locator('#modal-actions button').first().click();
    await expect(modal(page)).not.toHaveClass(/show/);
    // Guards something that must not happen: a second question after the form went.
    await page.waitForTimeout(300);
    await expect(question(page)).toHaveCount(0);
});

test('an icon cleared while the page is being read stays cleared', async ({ page }) => {
    await open(page);
    const form = await openEdit(page, await seed(page));
    let answer = () => {};
    const held = new Promise((resolve) => { answer = () => resolve(undefined); });
    let asked = 0;
    await page.unroute('**/api/bookmark-preview*');
    await page.route('**/api/bookmark-preview*', async (route) => {
        asked += 1;
        await held;
        await route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({ title: 'Late', iconSource: 'https://late.example/icon.png' }),
        });
    });
    const uploads = [];
    await page.route('**/api/icon/from-url', (route) => {
        uploads.push(route.request().postDataJSON().url);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ icon: 'late.png' }) });
    });
    await form.locator('[data-field="url"]').fill(`https://late-${Date.now()}.example/`);
    await form.locator('[data-field="name"]').focus();
    await expect.poll(() => asked).toBeGreaterThan(0);
    // The hidden Clear button the card's own Clear stands for.
    await form.locator('.bookmark-inline-icon-actions button').nth(1).evaluate((el) => {
        /** @type {HTMLButtonElement} */ (el).disabled = false;
        /** @type {HTMLButtonElement} */ (el).click();
    });
    answer();
    // Guards something that must not happen: the late answer putting its icon back.
    await page.waitForTimeout(500);
    await save(form).click();
    await expect(modal(page)).not.toHaveClass(/show/, { timeout: 10_000 });
    expect(uploads).toEqual([]);
});

test('a bookmark of another page keeps its category, and a pick is asked about', async ({ page }) => {
    await open(page);
    const row = await seed(page, { otherPage: true });
    const form = await openEdit(page, row);
    const place = form.locator('.bookmark-form-place-value');
    await expect(place).toContainText('› Beta');
    await place.click();
    const pop = page.locator('.bookmark-form-place-pop');
    await pop.locator('[data-place-create="category"]').click();
    await form.locator('.bookmark-inline-create:not([hidden]) .bookmark-inline-create-input').press('Escape');
    await expect(place).toContainText('› Beta');

    // Nothing was changed, so nothing is asked.
    expect(await page.evaluate(() => window.dashboardInstance.hasInlineEditUnsavedChanges())).toBe(false);
    await place.click();
    await pop.locator('.bookmark-form-place-option', { hasText: 'Alpha' }).first().click();
    await expect(place).toContainText('› Alpha');
    await page.keyboard.press('Escape');
    await expect(question(page)).toBeVisible();
});

test('a letter on the row menu runs its entry, another one does nothing', async ({ page }) => {
    await open(page);
    const row = await seed(page);
    const link = page.locator(`.bookmark-link[data-bookmark-url="${row.url}"]`).first();
    await expect(link).toHaveAttribute('data-context-menu-bound', '1');
    await link.click({ button: 'right' });
    const menu = page.locator('#bookmark-context-menu');
    await expect(menu).toBeVisible();
    await page.keyboard.press('j');
    await page.keyboard.press('/');
    // Guards something that must not happen: the menu closing or the search opening.
    await page.waitForTimeout(200);
    await expect(menu).toBeVisible();
    expect(await page.evaluate(() => Boolean(window.dashboardInstance.searchComponent?.isActive?.()))).toBe(false);
    await page.keyboard.press('e');
    await expect(menu).toHaveCount(0);
    await expect(modal(page)).toHaveClass(/show/);
});
