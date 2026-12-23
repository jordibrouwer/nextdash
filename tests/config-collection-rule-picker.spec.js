// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The rule picker names the category it is offering.
 *
 * A custom collection's rules match a category by its id, which is right —
 * Bookmark.Category is always an id, never the display name. But the datalist
 * behind the value field offered that id as the whole entry and nothing else,
 * so the list read as "development" or "cat_mrjjzqik_o2rt0" with nothing to say
 * which category that is. The id is still what gets filled in; the name rides
 * along as the option's text, which is where a datalist puts a description.
 */
test('a category rule offers each id with its name beside it', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);

    await page.evaluate(() => window.dashboardInstance.config.openConfigView('structure'));
    await page.locator('[data-pt-tab="collections"]').click();

    // Rules only exist once there is a collection to hold them, so make one the
    // way the panel does.
    await page.locator('[data-collection-add]').click();
    const rule = page.locator('.config-collection-rule').first();
    await expect(rule).toBeAttached({ timeout: 10_000 });

    // A rule starts on tags; the picker under test is the category one.
    await rule.locator('select[data-rule-field]').selectOption('category');
    await expect(rule.locator('datalist option').first()).toBeAttached({ timeout: 10_000 });

    const pairs = await rule.locator('datalist option')
        .evaluateAll((nodes) => nodes.map((n) => ({ value: n.value, text: n.textContent.trim() })));

    expect(pairs.length, 'the category picker offered nothing at all').toBeGreaterThan(0);

    const named = pairs.filter((p) => p.text && p.text !== p.value);
    expect(named.length,
        `every option is a bare id: ${JSON.stringify(pairs.slice(0, 5))}`)
        .toBeGreaterThan(0);

    // And the value is still the id, because that is what the matching uses.
    const known = await page.evaluate(
        () => (window.dashboardInstance.categories || []).map((c) => String(c.id)));
    const offered = pairs.map((p) => p.value);
    expect(known.some((id) => offered.some((v) => v.endsWith(id))),
        `no offered value matches a category id: ${JSON.stringify(offered.slice(0, 5))}`).toBe(true);
});

/*
 * The server leaves out a rule without a value and answers with the shorter
 * list. Taken over, the open editor was editing a collection no longer in the
 * settings: "Saved", and gone after a reload.
 */
test('a value typed after "Add" is stored, next to an existing collection', async ({ page }) => {
    const stored = async () => (await (await page.request.get('/api/settings')).json()).collections || [];
    const store = async (collections) => {
        const res = await page.request.post('/api/settings', { headers: { 'X-NextDash-Token': WRITE_TOKEN }, data: { collections } });
        expect(res.ok()).toBe(true);
    };
    const answered = () => page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'POST');
    const value = (i) => page.locator(`[data-rule-value="${i}"]`);
    const fill = async (i, text) => {
        const done = answered();
        await value(i).fill(text);
        await value(i).blur();
        await done;
    };
    const values = (cols, id) => cols.find((c) => c.id === id)?.rules?.map((r) => r.value);

    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    const before = await stored();
    try {
        await store([{ id: 'col-first', name: 'First', logic: 'and', rules: [{ field: 'tag', operator: 'includes', value: 'one' }] }]);
        await page.evaluate(async () => {
            await window.dashboardInstance.loadData({ skipPageBookmarks: true });
            await window.dashboardInstance.config.openConfigView('structure');
        });
        await page.locator('[data-pt-tab="collections"]').click();

        let done = answered();
        await page.locator('[data-collection-add]').click();
        await done;
        await fill(0, 'two');
        await expect.poll(async () => (await stored()).length).toBe(2);
        const id = (await stored())[1].id;
        expect(values(await stored(), id)).toEqual(['two']);

        // A second rule on it, then the first one cleared and typed again.
        done = answered();
        await page.locator('[data-collection-add-rule]').click();
        await done;
        await fill(1, 'three');
        await expect.poll(async () => values(await stored(), id)).toEqual(['two', 'three']);
        await fill(0, '');
        await expect.poll(async () => values(await stored(), id)).toEqual(['three']);
        await expect(value(0)).toHaveCount(1);
        await fill(0, 'four');
        await expect.poll(async () => values(await stored(), id)).toEqual(['four', 'three']);

        // Finished, so leaving the tab has nothing to report.
        await page.locator('[data-pt-tab="pages"]').click();
        await expect(page.getByText(/^Not saved:/)).toHaveCount(0);
    } finally {
        await store(before);
    }
});
