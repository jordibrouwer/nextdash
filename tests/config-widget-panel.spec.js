// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * What the widgets panel remembers about a widget it has already saved.
 *
 * Two things it forgot. A widget could not be renamed at all -- the row's
 * title box called a method that the panel rebuild had dropped, so every
 * rename threw and nothing was written. And the service picker came back
 * reading "Choose a service" above an address, three figures and a header that
 * Sonarr had plainly filled in, because which preset a widget was started from
 * was never stored.
 */
/**
 * Empty the page's widgets.
 *
 * The store is reset per spec file rather than per test, so without this each
 * test inherits what the ones before it added -- and every widget here is
 * added by the test that needs it. An inherited list also moves the row
 * indexes about, which is what made the last test in the file fail after the
 * four before it and pass on its own.
 */
async function clearWidgets(page) {
    await page.evaluate(async () => {
        const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const headers = {
            'Content-Type': 'application/json',
            ...(typeof nextDashWriteHeaders === 'function' ? nextDashWriteHeaders() : {}),
        };
        await f('/api/pages/1/blocks', {
            method: 'PUT', headers, body: JSON.stringify({ widgets: [] }),
        });
    });
}

async function openWidgets(page, { keep = false } = {}) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => !!window.dashboardInstance?.config, null, { timeout: 15_000 });
    // Something on a fresh store still repaints the widget panel a few seconds
    // after load, with no signal to wait on; without this the "turns Save back
    // on" tests fail under load. (Quickstart no longer reopens Overview, which
    // is what this used to say.) Waited out rather than raced.
    await page.waitForTimeout(6000);
    if (!keep) await clearWidgets(page);
    await page.evaluate(async () => { await window.dashboardInstance.config.openConfigView('widgets'); });
    await expect(page.locator('[data-widget-catalogue]')).toBeVisible();
}

/** Add a widget of one type and open its settings; returns the row index. */
async function addWidget(page, type) {
    const before = await page.locator('[data-widget-settings]').count();
    // The catalogue is an overlay, so choosing a kind is: open it, pick.
    await page.locator('[data-widget-catalogue]').click();
    await page.locator(`.modal--widget-catalogue [data-widget-option="${type}"]`).first().click();
    await page.locator(`.modal--widget-catalogue [data-widget-add="${type}"]`).click();
    // A kind with a connection (Custom, the media services) asks for it first;
    // nothing typed adds it with an empty config, as adding used to.
    if (await page.locator('[data-widget-wizard-screen="connect"]').count()) {
        await page.locator('[data-widget-wizard-finish]').click();
    }
    await expect.poll(() => page.locator('[data-widget-settings]').count()).toBe(before + 1);
    // The count arriving is not the list settling: the dashboard redraws behind
    // config and the new row is then scrolled to and its title focused. The
    // caret landing is the last of it, so it is the signal to act on.
    await expect(page.locator('.config-widget-row').last().locator('[data-widget="title"]'))
        .toBeFocused({ timeout: 10_000 });
    const toggle = page.locator('[data-widget-settings]').last();
    const index = await toggle.getAttribute('data-widget-settings');
    /*
     * Opened only when it is not already open.
     *
     * A widget arrives with its settings open since v1.7.1, and this button is
     * a toggle -- clicking it here closed the panel the helper is about to use,
     * and every test that followed sat out its timeout waiting for a field that
     * had just been hidden.
     */
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    await expect(page.locator(`[data-widget-detail="${index}"]`)).toBeVisible();
    return index;
}

/** What the server has stored for the custom widgets on page 1. */
const stored = (page) => page.evaluate(async () => {
    const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
    const blocks = await (await f('/api/pages/1/blocks')).json();
    return (blocks.widgets || []).map((w) => ({ title: w.title || '', presetId: w.config?.presetId }));
});

test.describe('the widgets panel remembers a saved widget', () => {
    test('a widget can be renamed after it has been saved', async ({ page }) => {
        const errors = [];
        page.on('pageerror', (error) => errors.push(String(error)));

        await openWidgets(page);
        const index = await addWidget(page, 'health');
        const title = page.locator(`[data-widget-row="${index}"] [data-widget="title"]`);

        await title.fill('Link health');
        await title.blur();

        await expect.poll(() => stored(page)).toContainEqual(
            expect.objectContaining({ title: 'Link health' }));
        // The rename used to throw rather than fail quietly, which is why it
        // left no trace anywhere a reader would look.
        expect(errors).toEqual([]);
    });

    test('the rename survives the panel being closed and reopened', async ({ page }) => {
        await openWidgets(page);
        const index = await addWidget(page, 'health');
        const title = page.locator(`[data-widget-row="${index}"] [data-widget="title"]`);
        await title.fill('Link health');
        await title.blur();
        await expect.poll(() => stored(page)).toContainEqual(
            expect.objectContaining({ title: 'Link health' }));

        await page.reload({ waitUntil: 'networkidle' });
        await openWidgets(page, { keep: true });
        await expect(page.locator(`[data-widget-row="${index}"] [data-widget="title"]`))
            .toHaveValue('Link health');
    });

    /*
     * One preset per kind of sign-in the panel offers, because it is the save
     * path that differs between them: an API key and a username both write a
     * credential first and refuse a half-filled one, and a service that needs
     * nothing writes only the widget.
     */
    for (const [service, auth, secret] of [
        ['sonarr', 'an API key', { field: 'secret', value: 'the-key' }],
        ['adguard', 'a username and password', { field: 'basicUser', value: 'someone', also: 'a-password' }],
        ['traefik', 'nothing', null],
    ]) {
        test(`the picker still names ${service}, which signs in with ${auth}`, async ({ page }) => {
            // Two openWidgets, each waiting its 6 s out, and a reload between them: 30 s is too tight on a loaded runner.
            test.setTimeout(60_000);
            await openWidgets(page);
            const index = await addWidget(page, 'custom');
            const row = page.locator(`[data-widget-detail="${index}"]`);

            await row.locator('[data-widget-preset]').selectOption(service);
            // Named on the picker the moment it is applied, not only later:
            // it was cleared here, so the panel disowned the choice at once.
            await expect(row.locator('[data-widget-preset]')).toHaveValue(service);

            if (secret) {
                await row.locator(`[data-widget-auth="${secret.field}"]`).fill(secret.value);
                if (secret.also) await row.locator('[data-widget-auth="secret"]').fill(secret.also);
            }
            await row.locator('[data-widget-save]').click();
            await expect.poll(() => stored(page)).toContainEqual(
                expect.objectContaining({ presetId: service }));

            await page.reload({ waitUntil: 'networkidle' });
            await openWidgets(page, { keep: true });
            await page.locator(`[data-widget-settings="${index}"]`).click();
            await expect(page.locator(`[data-widget-detail="${index}"] [data-widget-preset]`))
                .toHaveValue(service);
        });
    }
});

/*
 * The refresh interval says what it is for, and what it accepts.
 *
 * It was a bare number box labelled "Ask again after (seconds)" with the range
 * nowhere on screen. Someone testing the refresh typed 5, the server dropped
 * the value as out of range, the tile fell back to five minutes, and nothing
 * said any of that had happened — which reads as a setting that will not save.
 */
// A section the panel folds by default (Connection once a widget is connected,
// Advanced always) has to be opened before its fields can be reached.
async function openSection(scope, name) {
    const details = scope.locator(`[data-widget-section="${name}"]`);
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
}

test.describe('the custom widget explains its refresh interval', () => {
    test('the field carries its range, and an ℹ that explains the choice', async ({ page }) => {
        await openWidgets(page);
        await addWidget(page, 'custom');
        await openSection(page, 'advanced');

        // The bounds and the default are on screen, not only in the validator.
        const hint = page.locator('[data-widget-field-hint="ttl"]');
        await expect(hint).toBeVisible({ timeout: 15_000 });
        await expect(hint).toContainText(/30/);
        await expect(hint).toContainText(/5 minutes|5 minuten/i);

        // The same ℹ config uses elsewhere, opening the same dialog.
        const info = page.locator('[data-widget-info="ttl"]');
        await expect(info).toBeVisible();
        await info.click();

        const dialog = page.locator('.modal-overlay:visible, .app-modal:visible').first();
        await expect(dialog).toBeVisible({ timeout: 10_000 });
        await expect(dialog).toContainText(/30 seconds|30 seconden/i);
        await expect(dialog).toContainText(/24 hours|24 uur/i);
    });
});

/*
 * How a figure is drawn, as opposed to what it says.
 *
 * A tile whose figures are all the same size is a list of numbers the reader
 * has to weigh themselves. The shape is what says which one they came for --
 * and the meter is the one with a precondition, because a bar draws a share of
 * a whole and only a percentage carries its own whole.
 */
test.describe('a figure can be given a shape', () => {
    test('the size box offers a bar on a percentage and not on a count', async ({ page }) => {
        await openWidgets(page);
        const index = await addWidget(page, 'custom');
        const row = page.locator(`[data-widget-detail="${index}"]`);
        // Glances: three percentages, so the meter is on offer from the start.
        await row.locator('[data-widget-preset]').selectOption('glances');
        const shape = row.locator('[data-custom-field="shape"]').first();
        await expect(shape).toBeVisible();
        await expect(shape.locator('option[value="meter"]')).toHaveCount(1);

        // Move that same figure off percent and the bar has to go with it: a
        // row still reading "bar" over a count promises a bar nobody draws.
        await row.locator('[data-custom-field="format"]').first().selectOption('count');
        await expect(row.locator('[data-custom-field="shape"]').first()
            .locator('option[value="meter"]')).toHaveCount(0);
    });

    test('a chosen shape is what gets stored', async ({ page }) => {
        await openWidgets(page);
        const index = await addWidget(page, 'custom');
        const row = page.locator(`[data-widget-detail="${index}"]`);
        await row.locator('[data-widget-preset]').selectOption('traefik');

        const shape = row.locator('[data-custom-field="shape"]').first();
        await shape.selectOption('large');
        await shape.blur();
        await row.locator('[data-widget-save]').click();

        await expect.poll(() => page.evaluate(async () => {
            const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const blocks = await (await f('/api/pages/1/blocks')).json();
            return ((blocks.widgets || []).at(-1)?.config?.fields || [])[0]?.shape;
        }), { timeout: 10_000 }).toBe('large');
    });
});

/*
 * Editing a figure that is already on a custom widget.
 *
 * The Save button is gated on the draft differing from what is stored, and
 * that comparison could not see inside a field: it passed each config's own
 * top-level keys to JSON.stringify as a replacer, which applies at every
 * depth, so every object inside `fields` serialised as {} and a changed path,
 * label or format compared equal to the one before it. Adding or removing a
 * field still registered, because the array's length is visible from the top --
 * which is why this looked like the panel refusing one particular widget
 * rather than a comparison that was blind.
 */
test.describe('a figure already on a custom widget can be edited', () => {
    /*
     * Add a custom widget with one preset's figures already filled in, saved.
     *
     * Traefik rather than AdGuard, though AdGuard is the widget this was found
     * on: saving a preset that signs in refuses a half-filled credential and
     * returns before writing anything, which would leave the button enabled
     * for a reason that has nothing to do with what these tests are about.
     */
    async function customWithFields(page) {
        const index = await addWidget(page, 'custom');
        const row = page.locator(`[data-widget-detail="${index}"]`);
        await row.locator('[data-widget-preset]').selectOption('traefik');
        await expect(row.locator('[data-custom-field="format"]').first()).toBeVisible();
        await row.locator('[data-widget-save]').click();
        // Saved and settled: from here the panel and the store agree, so
        // anything that turns the button back on is the edit under test.
        await expect(row.locator('[data-widget-save]')).toBeDisabled({ timeout: 10_000 });
        return { index, row };
    }

    for (const [what, field, act] of [
        ['its format', 'format', (box) => box.selectOption('ms')],
        ['its label', 'label', (box) => box.fill('average')],
        ['its path', 'path', (box) => box.fill('num_replaced_safebrowsing')],
    ]) {
        test(`changing ${what} turns Save back on`, async ({ page }) => {
            await openWidgets(page);
            const { row } = await customWithFields(page);

            // Through the control itself, which is what a reader touches.
            const box = row.locator(`[data-custom-field="${field}"]`).last();
            await act(box);
            await box.blur();

            await expect(row.locator('[data-widget-save]')).toBeEnabled();
        });
    }

    test('the changed format is what gets stored', async ({ page }) => {
        await openWidgets(page);
        const { row } = await customWithFields(page);

        const box = row.locator('[data-custom-field="format"]').last();
        await box.selectOption('ms');
        await box.blur();
        await row.locator('[data-widget-save]').click();

        // Saved, not merely enabled: the button going grey again is the panel
        // saying it wrote something, and it has been wrong about that before.
        await expect.poll(() => page.evaluate(async () => {
            const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const blocks = await (await f('/api/pages/1/blocks')).json();
            const fields = (blocks.widgets || []).at(-1)?.config?.fields || [];
            return fields.at(-1)?.format;
        }), { timeout: 10_000 }).toBe('ms');
    });

    test('typing a value back the way it was leaves Save off', async ({ page }) => {
        await openWidgets(page);
        const { row } = await customWithFields(page);

        const box = row.locator('[data-custom-field="label"]').last();
        const before = await box.inputValue();
        await box.fill('something else');
        await box.blur();
        await expect(row.locator('[data-widget-save]')).toBeEnabled();

        // Compared against what is stored rather than tracked with a flag, so
        // undoing an edit by hand has to count as no edit at all.
        await box.fill(before);
        await box.blur();
        await expect(row.locator('[data-widget-save]')).toBeDisabled();
    });
});

/*
 * Health loads the credential names without their details. With those cached,
 * the widget's own key read as "none" in this panel, and the next Save deleted
 * it. Plex's fixed Accept header did the same when the preset was picked again
 * and saved without a key typed.
 */
test.describe('a stored widget key survives a save', () => {
    for (const [service, repick] of [['sonarr', false], ['plex', true]]) {
        test(`${service}: Health first, then Save keeps the key`, async ({ page }) => {
            await openWidgets(page);
            const index = await addWidget(page, 'custom');
            const row = page.locator(`[data-widget-detail="${index}"]`);
            await row.locator('[data-widget-preset]').selectOption(service);
            await row.locator('[data-widget-auth="secret"]').fill('the-key');
            await row.locator('[data-widget-save]').click();
            await expect.poll(async () => page.evaluate(async () => {
                const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
                const blocks = await (await f('/api/pages/1/blocks')).json();
                return (blocks.widgets || []).at(-1)?.config?.credentialId || '';
            })).toMatch(/^widget:/);

            await page.reload({ waitUntil: 'networkidle' });
            await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
            // What opening Health does: its loader caches the names alone.
            await page.evaluate(async () => {
                const mod = await window.dashboardInstance.health.load();
                await mod.loadHealthCredentials();
            });
            // Opened in place: openWidgets reloads, and the reload took the
            // cache Health had just filled with it.
            await page.waitForFunction(() => !!window.dashboardInstance?.config, null, { timeout: 15_000 });
            await page.evaluate(async () => { await window.dashboardInstance.config.openConfigView('widgets'); });
            await expect(page.locator('[data-widget-catalogue]')).toBeVisible();
            const toggle = page.locator(`[data-widget-settings="${index}"]`);
            if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
            const again = page.locator(`[data-widget-detail="${index}"]`);
            await openSection(again, 'connection');
            if (repick) await again.locator('[data-widget-preset]').selectOption(service);
            const label = again.locator('[data-custom-field="label"]').first();
            await label.fill(`${service} figure`);
            await label.blur();
            await again.locator('[data-widget-save]').click();
            await expect(again.locator('[data-widget-save-state]')).toHaveText('Saved.', { timeout: 10_000 });

            const left = await page.evaluate(async () => {
                const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
                const blocks = await (await f('/api/pages/1/blocks')).json();
                const id = (blocks.widgets || []).at(-1)?.config?.credentialId || '';
                const creds = await (await f('/api/health/credentials')).json();
                return { id, filed: !!creds?.credentials?.[id], details: creds?.details?.[id] || null };
            });
            expect(left.id).toMatch(/^widget:/);
            expect(left.filed).toBe(true);
            // The key itself, not only a header that rides along with it.
            if (service === 'plex') expect(left.details?.query || []).not.toHaveLength(0);
            else expect((left.details?.headers || []).join(' ')).toMatch(/api-key/i);
        });
    }
});

// A key typed again after a reload went out without the preset's fixed header,
// and the PUT replaced the entry: Plex lost its Accept and answered XML.
test('a key typed again keeps the preset header', async ({ page }) => {
    await openWidgets(page);
    const index = await addWidget(page, 'custom');
    const row = page.locator(`[data-widget-detail="${index}"]`);
    await row.locator('[data-widget-preset]').selectOption('plex');
    await row.locator('[data-widget-auth="secret"]').fill('first-token');
    await row.locator('[data-widget-save]').click();
    await expect.poll(async () => page.evaluate(async () => {
        const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const blocks = await (await f('/api/pages/1/blocks')).json();
        return (blocks.widgets || []).at(-1)?.config?.credentialId || '';
    })).toMatch(/^widget:/);

    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.dashboardInstance?.config, null, { timeout: 15_000 });
    await page.evaluate(async () => { await window.dashboardInstance.config.openConfigView('widgets'); });
    const toggle = page.locator(`[data-widget-settings="${index}"]`);
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    const again = page.locator(`[data-widget-detail="${index}"]`);
    await openSection(again, 'connection');
    await again.locator('[data-widget-auth="secret"]').fill('second-token');
    await again.locator('[data-widget-auth="secret"]').blur();
    // The key alone is the edit: Save comes on for it.
    await expect(again.locator('[data-widget-save]')).toBeEnabled();
    const put = page.waitForRequest((req) => req.url().includes('/api/health/credentials') && req.method() === 'PUT');
    await again.locator('[data-widget-save]').click();
    const body = JSON.parse((await put).postData() || '{}');
    expect(body.query && Object.values(body.query)).toContain('second-token');
    expect(Object.keys(body.headers || {}).join(',')).toMatch(/accept/i);
});

// The widget's own key was deleted before the page save: when that save
// failed, the widget stayed and its key was gone.
test('a failed delete keeps the widget its key', async ({ page }) => {
    await openWidgets(page);
    const index = await addWidget(page, 'custom');
    const row = page.locator(`[data-widget-detail="${index}"]`);
    await row.locator('[data-widget-preset]').selectOption('sonarr');
    await row.locator('[data-widget-auth="secret"]').fill('the-key');
    await row.locator('[data-widget-save]').click();
    const keyId = async () => page.evaluate(async () => {
        const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const blocks = await (await f('/api/pages/1/blocks')).json();
        return (blocks.widgets || []).at(-1)?.config?.credentialId || '';
    });
    await expect.poll(keyId).toMatch(/^widget:/);
    const id = await keyId();

    await page.evaluate(() => { window.dashboardInstance.config.confirmAction = async () => true; });
    await page.route('**/api/pages/*/blocks', (route) => (route.request().method() === 'GET'
        ? route.fallback() : route.fulfill({ status: 500, body: 'no' })));
    const refused = page.waitForResponse((r) => /\/api\/pages\/[^/]+\/blocks/.test(r.url())
        && r.request().method() !== 'GET');
    await page.locator(`[data-widget-delete="${index}"]`).click();
    await refused;
    await page.unroute('**/api/pages/*/blocks');
    const filed = await page.evaluate(async (wanted) => {
        const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const creds = await (await f('/api/health/credentials')).json();
        return Boolean(creds?.credentials?.[wanted]);
    }, id);
    expect(filed).toBe(true);
});

test.describe('bug hunt 4: widget settings say what the tile does', () => {
    const lastStored = (page) => page.evaluate(async () => {
        const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const blocks = await (await f('/api/pages/1/blocks')).json();
        return (blocks.widgets || []).at(-1) || null;
    });

    // The tile drew bars with the key absent, while the box drew unticked.
    test('a default-on toggle draws ticked on a new widget', async ({ page }) => {
        await openWidgets(page);
        const index = await addWidget(page, 'disks');
        await expect(page.locator(`[data-widget-detail="${index}"] [data-widget-setting="showMeter"]`)).toBeChecked();
    });

    // The draft still held what was there when the panel opened.
    test('Save in the panel keeps a widget hidden from the row', async ({ page }) => {
        await openWidgets(page);
        const index = await addWidget(page, 'health');
        const row = page.locator(`[data-widget-detail="${index}"]`);
        // The switch is on the card, behind the sheet: close it, switch, reopen.
        await page.locator('.config-widget-sheet-close').click();
        await page.locator(`[data-widget-enabled="${index}"]`).uncheck();
        await expect.poll(async () => (await lastStored(page))?.config?.enabled, { timeout: 10_000 }).toBe(false);
        await page.locator(`[data-widget-settings="${index}"]`).click();
        await row.locator('[data-widget-setting="show"][value="content"]').uncheck();
        await row.locator('[data-widget-save]').click();
        await expect.poll(async () => (await lastStored(page))?.config?.show, { timeout: 10_000 })
            .toEqual(['broken', 'down', 'healthy']);
        expect((await lastStored(page))?.config?.enabled).toBe(false);
    });

    // Matched on the rail filter, "down" and "healthy" never matched.
    test('the health tile shows the figures ticked for it', async ({ page }) => {
        await openWidgets(page);
        const index = await addWidget(page, 'health');
        const row = page.locator(`[data-widget-detail="${index}"]`);
        await row.locator('[data-widget-setting="show"][value="broken"]').uncheck();
        await row.locator('[data-widget-setting="show"][value="content"]').uncheck();
        await row.locator('[data-widget-save]').click();
        await expect.poll(async () => (await lastStored(page))?.config?.show, { timeout: 10_000 })
            .toEqual(['down', 'healthy']);
        await page.goto('/');
        await expect(page.locator('.dashboard-widget-health-row')).toHaveCount(2, { timeout: 15_000 });
        const filters = await page.locator('.dashboard-widget-health-row').evaluateAll((rows) => rows.map((r) => r.dataset.healthFilter));
        expect(filters).toEqual(['monitored', 'healthy']);
    });
});

// An emptied private setting went out as an absent key, which the server reads
// as "not given to this copy", so the stored value came straight back.
test('a cleared feed list stays cleared', async ({ page }) => {
    await openWidgets(page);
    const index = await addWidget(page, 'rss');
    const panel = page.locator(`[data-widget-detail="${index}"]`);
    const feeds = panel.locator('[data-widget-setting="feedUrls"]');
    const save = panel.locator('[data-widget-save]');
    const storedFeeds = () => page.evaluate(async () => {
        const f = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const blocks = await (await f('/api/pages/1/blocks')).json();
        return (blocks.widgets || []).at(-1)?.config?.feedUrls || null;
    });

    await feeds.fill('https://example.com/feed.xml');
    await feeds.blur();
    await save.click();
    await expect.poll(storedFeeds).toEqual(['https://example.com/feed.xml']);

    await feeds.fill('');
    await feeds.blur();
    await save.click();
    await expect.poll(storedFeeds).toBeNull();
});
