// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, openConfigPanel, openHelpTab, markConfigSettingPromosSeen } = require('./e2e-helpers');

async function loadDashboard(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    // The setting promos arrive 500ms after a section opens, switch sub-tabs and
    // sit over nearby controls: a race for any click that follows.
    await markConfigSettingPromosSeen(page);
}

async function openSection(page, section) {
    await page.evaluate((s) => { const c = window.dashboardInstance.config; if (s === 'appearance' || s === 'behavior') c[`${s}Tab`] = c[`${s}Tab`] || 'general'; return c.openConfigView(s); }, section);
}

async function openAppearanceTab(page, tab) {
    await openSection(page, 'appearance');
    await page.locator(`[data-appearance-tab="${tab}"]`).click();
}

test.describe('config: sections restored from the old config', () => {
    test('the rail lists every section including bookmarks, stats and help', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'overview');
        for (const s of ['overview', 'bookmarks', 'structure', 'appearance', 'behavior', 'data-backups', 'stats', 'help']) {
            await expect(page.locator(`[data-config-section="${s}"]`)).toBeVisible();
        }
    });

    test('the rail is ordered what-it-is before what-it-shows', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'overview');
        const order = await page.evaluate(() =>
            [...document.querySelectorAll('[data-config-section]')].map((b) => b.getAttribute('data-config-section')));

        // Appearance, Structure and Behavior say what the dashboard is;
        // Bookmarks is the collection it shows. Appearance opens that group
        // rather than sitting under the collection, which is where an ordering
        // by how often a section is opened had put it.
        // Watch feeds sits right after Bookmarks, then Structure and Behavior; Timeline follows Behavior, Finders, the search shortcuts, come next, and Inbox comes after them.
        expect(order.slice(0, 9)).toEqual(['overview', 'appearance', 'bookmarks', 'feed-watch', 'structure', 'behavior', 'timeline', 'finders', 'inbox']);
    });

    test('the Bookmarks view lists bookmarks and filters by search', async ({ page }) => {
        await loadDashboard(page);
        // The list is the Bookmarks view's.
        await page.evaluate(() => window.dashboardInstance.config.openLibraryView());
        await expect(page.locator('#config-bm-list')).toBeVisible();
        const rows = page.locator('#config-bm-list .config-bm-row');
        const before = await rows.count();
        expect(before).toBeGreaterThan(0);
        await page.fill('#config-bm-search', 'zzz-no-such-bookmark');
        await expect(page.locator('.config-panel-empty')).toBeVisible();
    });

    test('editing a bookmark opens the add-bookmark modal prefilled', async ({ page }) => {
        await loadDashboard(page);
        // The list is the Bookmarks view's.
        await page.evaluate(() => window.dashboardInstance.config.openLibraryView());
        await page.locator('#config-bm-list .config-bm-row').first().waitFor();
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press('j');
        await page.keyboard.press('e');
        await expect(page.locator('#bookmark-form-modal.show')).toBeVisible();
        const form = page.locator('#bookmark-form-modal .bookmark-inline-form');
        await expect(form.locator('[data-field="name"]')).not.toHaveValue('');
        await expect(form.locator('input[type="url"]')).not.toHaveValue('');
    });

    test('bookmark rows keep a readable width', async ({ page }) => {
        await loadDashboard(page);
        // The list is the Bookmarks view's.
        await page.evaluate(() => window.dashboardInstance.config.openLibraryView());
        await expect(page.locator('#config-bm-list .config-bm-row').first()).toBeVisible();
        // Polled, and the element looked up inside the poll: the list repaints
        // on its own (repaintBookmarksList), and a handle taken before one
        // measures a detached node as 0 wide. Reported as a flaky "expected
        // > 240, received 0" that passed on retry.
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('#config-bm-list .config-bm-row');
            return el ? el.getBoundingClientRect().width : 0;
        })).toBeGreaterThan(240);
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('#config-bm-list .config-bm-row .config-bm-title');
            return el ? el.scrollWidth : 0;
        })).toBeGreaterThan(0);

        // Measured against the body's own content edge, not the viewport.
        // documentElement.scrollWidth cannot see this: `html` reserves a
        // scrollbar gutter (dashboard.css) so the delta sits at -15 on a clean
        // page, and `body { overflow-x: hidden }` clips real overflow back out
        // of it — an element hanging 10px past the edge still measured -15 and
        // passed. Walking the elements reports the true worst offender, and
        // names it when it fails.
        const overflow = await page.evaluate(() => {
            const limit = document.body.clientWidth;
            let worst = 0;
            let culprit = '';
            for (const el of Array.from(document.querySelectorAll('body *'))) {
                const s = getComputedStyle(el);
                if (s.display === 'none' || s.visibility === 'hidden') continue;
                // A docked action bar slides off the edge after two seconds by
                // default, and is inert while it is away: out of reach on
                // purpose, not overflow. A slow runner measured it there.
                if (el.closest('[inert]')) continue;
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                if (r.right - limit > worst) {
                    worst = r.right - limit;
                    culprit = el.className || el.tagName;
                }
            }
            return { worst: Math.round(worst), culprit: String(culprit).slice(0, 80) };
        });
        expect(overflow, `widest element overflows: ${overflow.culprit}`).toEqual({ worst: 0, culprit: '' });
    });

    test('the stats section shows counts derived from the dashboard', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'stats');
        await expect(page.locator('.config-tiles')).toBeVisible();
        const expected = await page.evaluate(() => window.dashboardInstance.allBookmarks.length);
        await expect(page.locator('.config-tile').first()).toContainText(String(expected));
    });

    /**
     * The Ko-fi call to action carried over from the old config's help tab. Its
     * button styling comes from modal.css (shared with the what's-new modal),
     * which the dashboard loads for other reasons — so assert the animation
     * actually resolves rather than only that the markup is present.
     */
    test('the About section carries the Ko-fi support button', async ({ page }) => {
        await loadDashboard(page);
        // About is a section of its own under Help — what this thing is and who
        // wrote it is not a question about how something works.
        await openSection(page, 'about');

        const btn = page.locator('.wn-kofi-btn');
        await expect(btn).toBeVisible();
        await expect(btn).toHaveAttribute('href', 'https://ko-fi.com/jordibrw');
        // Opens in a new tab without handing the opener over.
        await expect(btn).toHaveAttribute('rel', /noopener/);
        await expect(page.locator('.wn-kofi-label')).toHaveText(/Ko-fi/);

        const styled = await page.evaluate(() => {
            const a = document.querySelector('.wn-kofi-btn');
            const star = document.querySelector('.wn-kofi-star');
            return {
                anim: getComputedStyle(a).animationName,
                starAnim: star ? getComputedStyle(star).animationName : 'none',
                stars: document.querySelectorAll('.wn-kofi-star').length,
            };
        });
        expect(styled.anim, 'the shared wn-kofi CSS did not apply').not.toBe('none');
        expect(styled.starAnim).not.toBe('none');
        expect(styled.stars).toBe(4);

        // It belongs to About, not to Help.
        await openSection(page, 'help');
        await expect(page.locator('.wn-kofi-btn')).toHaveCount(0);
    });

    test('the help section offers whats-new and the cheat sheet', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'help');
        // Both actions now live on their topic's tab rather than one long page.
        await expect(page.locator('.config-help-tips li').first()).toBeVisible();
        await page.locator('[data-help-tab="search"]').click();
        await expect(page.locator('[data-help-action="cheatsheet"]')).toBeVisible();
        // What's new is on Getting started, where a reader lands first; About
        // carries the colophon and nothing else.
        await page.locator('[data-help-tab="start"]').click();
        await expect(page.locator('[data-help-action="whats-new"]')).toBeVisible();
    });

    /**
     * Help is a set of horizontal tabs, each carrying real prose migrated from
     * the old config's help pages. Assert every tab renders content and that no
     * body falls through to a raw i18n key — the bodies are looked up by key, so
     * a missing translation would silently print "config.helpFooBody".
     */
    test('every help tab renders migrated prose', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'help');

        // Every tab, from the row or the More topics menu: against HELP_TABS
        // rather than a copy of it, since tabs have been added (inbox, stats)
        // and a hardcoded list only says the test is old.
        const tabs = await page.evaluate(() => window.DashboardConfig.HELP_TABS);
        const reachable = await page.evaluate(() => [
            ...DashboardConfig.HELP_TAB_GROUPS[0].tabs,
            ...DashboardConfig.HELP_TAB_GROUPS.slice(1).flatMap((g) => g.tabs),
        ]);
        expect([...reachable].sort()).toEqual([...tabs].sort());

        for (const tab of tabs) {
            await openHelpTab(page, tab);
            const info = await page.evaluate(() => {
                const body = document.getElementById('config-help-body');
                return { panels: body.querySelectorAll('.config-panel').length, text: body.innerText };
            });
            expect(info.panels, `${tab} rendered no panels`).toBeGreaterThan(0);
            expect(info.text.length, `${tab} is nearly empty`).toBeGreaterThan(250);
            expect(/config\.help|helpPage/.test(info.text), `${tab} shows a raw i18n key`).toBe(false);
        }
    });

    /**
     * The old help described the previous config: System/Dashboard/Extras tab
     * groups, Essentials/Advanced layers, and an explicit Save button. None of
     * that exists now, so the prose was rewritten rather than copied.
     */
    test('help does not describe the retired config UI', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'help');
        await page.locator('[data-help-tab="config"]').click();
        const text = await page.locator('#config-help-body').innerText();

        expect(text).not.toMatch(/Essentials|All sections|quick links sidebar/i);
        // It should say the opposite: saving is automatic.
        expect(text).toMatch(/no Save button|saves the moment/i);
    });

    test('monitoring has a checks tab, and the webhook on notifications', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'monitoring');
        await page.locator('[data-monitoring-tab="checks"]').click();
        await expect(page.locator('[data-behavior-field="statusRecheckIntervalMinutes"]')).toBeVisible();
        await expect(page.locator('[data-behavior-field="monitorNotifyUrl"]')).toHaveCount(0);
        await page.locator('[data-monitoring-tab="notifications"]').click();
        await expect(page.locator('[data-behavior-field="monitorNotifyUrl"]')).toBeVisible();
    });

    /**
     * Two tabs, not one: **Toolbar & tabs** carries the strip along the top —
     * page tabs, title, and the two icons on the right — and **Button bar** the
     * buttons themselves, in a main group and an extras group. They were one
     * flat run of thirteen identical toggles until the button bar was given its
     * own tab (v1.3.0).
     */
    test('the header toggles live on the toolbar tab', async ({ page }) => {
        await loadDashboard(page);
        await openAppearanceTab(page, 'header');
        for (const f of ['showPageTabs', 'showTitle', 'showConfigButton']) {
            await expect(page.locator(`[data-behavior-field="${f}"]`)).toBeVisible();
        }
    });

    test('the button toggles live on the button-bar tab', async ({ page }) => {
        await loadDashboard(page);
        await openAppearanceTab(page, 'buttonbar');
        for (const f of ['showAddBookmarkButton', 'showSearchButton', 'showRecentButton', 'showCheatSheetButton']) {
            await expect(page.locator(`[data-behavior-field="${f}"]`)).toBeVisible();
        }
    });

    /**
     * Toolbar & tabs settings live on <body> as data-* attributes that setupDOM
     * writes at startup, not values read at render time — and while config is
     * open renderDashboard re-renders this view and returns without touching the
     * header. They must therefore be applied explicitly, or a toggle does nothing
     * visible until a reload.
     */
    /**
     * Layout preset and items-per-category were in the old config and the
     * dashboard still honours both, so leaving them out made working features
     * unreachable rather than merely unconfigurable.
     */
    /**
     * Every settings panel explains what it covers, so the page reads without
     * having to click each ℹ. Privacy is the exception: it carries a longer
     * inline hint on the control itself rather than a panel note.
     */
    test('every behavior panel carries explanatory text', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'behavior');

        for (const tab of ['general', 'search', 'notices']) {
            await page.locator(`[data-behavior-tab="${tab}"]`).click();
            const panels = await page.locator('.config-panel').count();
            const notes = await page.locator('.config-panel-note').count();
            expect(notes, `${tab} has ${panels} panels but ${notes} notes`).toBeGreaterThanOrEqual(panels);
        }

        // Privacy explains itself through the control's own hint.
        await page.locator('[data-behavior-tab="privacy"]').click();
        await expect(page.locator('.config-field-hint').first()).toBeVisible();

        await openSection(page, 'monitoring');
        for (const tab of ['checks', 'notifications', 'schedules']) {
            await page.locator(`[data-monitoring-tab="${tab}"]`).click();
            const panels = await page.locator('.config-panel').count();
            const notes = await page.locator('.config-panel-note').count();
            expect(notes, `${tab} has ${panels} panels but ${notes} notes`).toBeGreaterThanOrEqual(panels);
        }

        await openSection(page, 'appearance');
        for (const tab of ['layout', 'buttonbar', 'display']) {
            await page.locator(`[data-appearance-tab="${tab}"]`).click();
            const panels = await page.locator('.config-panel').count();
            const notes = await page.locator('.config-panel-note').count();
            expect(notes, `appearance/${tab} has ${panels} panels but ${notes} notes`).toBeGreaterThanOrEqual(panels);
        }
    });

    test('the smart-collection panels explain what they do', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'structure');
        await page.locator('[data-pt-tab="collections"]').click();
        // Smart collections, tag collections, and the "Today" keyword boxes —
        // the last of which is three bare text fields without a note.
        await expect.poll(() => page.locator('.config-panel-note').count()).toBeGreaterThanOrEqual(3);
    });

    test('the layout tab offers the preset and per-category limit', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'appearance');
        await page.locator('[data-appearance-tab="layout"]').click();
        await openConfigPanel(page, 'Categories across columns');

        const preset = page.locator('[data-behavior-field="layoutPreset"]');
        const limit = page.locator('[data-behavior-field="categoryItemLimit"]');
        await expect(preset).toBeVisible();
        await expect(limit).toBeVisible();
        // All eight presets, named rather than shown as raw ids.
        expect(await preset.locator('option').count()).toBe(8);
        expect(await preset.locator('option').allTextContents()).toContain('Masonry');

        await preset.selectOption('masonry');
        await expect
            .poll(() => page.evaluate(() => document.body.getAttribute('data-layout-preset')))
            .toBe('masonry');

        // The grid class is not reapplied while config is up: renderDashboard
        // bails out unless the bookmarks view is active, so that re-rendering
        // does not strip the config view's own layout class and scatter its
        // children across grid columns. The preset therefore lands on the grid
        // when the user returns to the bookmarks view, which is what to assert.
        await page.evaluate(() => window.dashboardInstance.config.closeConfigView());
        await expect.poll(() => page.evaluate(() =>
            document.querySelector('.dashboard-grid')?.className || '')).toContain('layout-masonry');
    });

    /**
     * A <select> yields a string, but these fields are ints server-side — a
     * string fails to unmarshal and the API rejects the *entire* save with 400,
     * so an unrelated setting changed in the same breath is lost too.
     */
    test('numeric selects save as numbers, not strings', async ({ page }) => {
        const failures = [];
        page.on('response', (r) => {
            if (r.url().includes('/api/settings') && r.request().method() === 'POST' && r.status() >= 400) {
                failures.push(r.status());
            }
        });
        await loadDashboard(page);
        await openAppearanceTab(page, 'layout');
        await openConfigPanel(page, 'Categories across columns');

        await page.locator('[data-behavior-field="categoryItemLimit"]').selectOption('25');
        await expect
            .poll(() => page.evaluate(() => window.dashboardInstance.settings.categoryItemLimit))
            .toBe(25);
        expect(failures).toEqual([]);

        // And it survives a round trip to the server.
        await page.reload();
        await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0, null, { timeout: 15_000 });
        expect(await page.evaluate(() => window.dashboardInstance.settings.categoryItemLimit)).toBe(25);
    });

    test('toolbar toggles apply immediately, without a reload', async ({ page }) => {
        await loadDashboard(page);

        // Tab per setting: the button bar has its own since v1.3.0, and a
        // toggle that is not on screen cannot be clicked.
        const pairs = [
            ['buttonbar', 'showAddBookmarkButton', 'data-show-add-bookmark-button'],
            ['buttonbar', 'showSearchButton', 'data-show-search-button'],
            ['buttonbar', 'showFindersButton', 'data-show-finders-button'],
            ['buttonbar', 'showCommandsButton', 'data-show-commands-button'],
            ['buttonbar', 'showRecentButton', 'data-show-recent-button'],
            ['buttonbar', 'showCheatSheetButton', 'data-show-cheatsheet-button'],
            ['header', 'showConfigButton', 'data-show-config-button'],
            ['header', 'showTitle', 'data-show-title'],
        ];
        for (const [tab, field, attr] of pairs) {
            await openAppearanceTab(page, tab);
            await page.locator(`[data-behavior-field="${field}"]`).click();
            await expect.poll(() => page.evaluate(({ field, attr }) => {
                const setting = window.dashboardInstance.settings[field];
                return String(document.body.getAttribute(attr)) === String(setting);
            }, { field, attr }), { message: `${field} did not reach ${attr}` }).toBe(true);
        }
    });

    test('hiding page tabs takes effect at once and can be undone', async ({ page }) => {
        await loadDashboard(page);
        await openAppearanceTab(page, 'header');

        const display = () => page.evaluate(() =>
            getComputedStyle(document.getElementById('page-navigation')).display);
        const toggle = page.locator('[data-behavior-field="showPageTabs"]');

        expect(await display()).toBe('flex');
        await toggle.click();
        await expect.poll(display).toBe('none');
        await toggle.click();
        await expect.poll(display).toBe('flex');
    });

    test('page names in tabs relabels the tabs at once', async ({ page }) => {
        await loadDashboard(page);
        await openAppearanceTab(page, 'header');

        const label = () => page.evaluate(() =>
            document.querySelector('.page-nav-btn .page-tab-label')?.textContent);
        const before = await label();
        await page.locator('[data-behavior-field="showPageNamesInTabs"]').click();
        await expect.poll(label).not.toBe(before);
    });

    test('data & backups gained favicon policy and preview maintenance', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'data-backups');
        // Both moved to the Icons & previews sub-tab — see config-data-icons-tab.spec.js.
        await page.locator('[data-db-tab="icons"]').click();
        await expect(page.locator('[data-backup-select="faviconRefreshPolicy"]')).toBeVisible();
        await expect(page.locator('[data-backup-action="refresh-favicons"]')).toBeVisible();
        await expect(page.locator('[data-backup-action="clear-previews"]')).toBeVisible();
        // Delete-all moved to the Reset sub-tab — see config-data-reset.spec.js.
        await page.locator('[data-db-tab="reset"]').click();
        await expect(page.locator('[data-backup-action="delete-bookmarks"]')).toBeVisible();
    });

    test('collections expose the per-page scope pickers', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'structure');
        await page.locator('[data-pt-tab="collections"]').click();
        await expect(page.locator('[data-scope-field="smartTodayPageIds"]').first()).toBeVisible();
    });
});

/**
 * The status settings are per-install, but what they do depends on each
 * bookmark's availability mode — the webhook is inert unless a bookmark is set
 * to Monitor. The tab has to say so, or the settings read as unconditional.
 */
test.describe('config: status & health explains the modes', () => {
    async function openStatus(page) {
        await loadDashboard(page);
        await openSection(page, 'monitoring');
        await page.locator('[data-monitoring-tab="checks"]').click();
    }

    test('the tab opens with all three modes and what each does', async ({ page }) => {
        await openStatus(page);
        const legend = page.locator('.config-mode-legend');
        await expect(legend).toBeVisible();
        await expect(legend.locator('.config-mode-row')).toHaveCount(3);
        for (const m of ['off', 'periodic', 'monitor']) {
            await expect(legend.locator(`.config-mode-name--${m}`)).toBeVisible();
        }
        // Each mode is described, not just named.
        for (const i of [0, 1, 2]) {
            const hint = await legend.locator('.config-mode-hint').nth(i).textContent();
            expect((hint || '').trim().length).toBeGreaterThan(15);
        }
    });

    /**
     * Four badges, not three: monitor emphasis was added to this tab after this
     * test was written, and it is Monitor-only like the webhook panel. Asserted
     * from the schema rather than as a bare number, so adding a panel that says
     * which modes it applies to does not fail the test that checks it says so.
     */
    test('every settings panel says which modes it applies to', async ({ page }) => {
        await openStatus(page);

        const expected = await page.evaluate(() => window.dashboardInstance.config
            .panelsFor('monitoring', 'checks')
            .filter((p) => p.appliesTo)
            .map((p) => p.appliesTo));

        const badges = page.locator('.config-applies-to');
        await expect(badges).toHaveCount(expected.length);
        const texts = await badges.allTextContents();
        expect(texts.map((t) => t.trim())).toEqual(expected);
        // Both kinds are represented: the Monitor-only panels and the ones that
        // Periodic also honours.
        expect(texts.some((t) => /monitor only/i.test(t))).toBe(true);
        expect(texts.some((t) => /periodic/i.test(t))).toBe(true);
    });

    test('the alerts panel spells out that Periodic never notifies', async ({ page }) => {
        await openStatus(page);
        await page.locator('[data-monitoring-tab="notifications"]').click();
        const panel = page.locator('.config-panel', { has: page.locator('[data-behavior-field="monitorNotifyUrl"]') });
        await expect(panel.locator('.config-panel-note')).toContainText(/Periodic/);
    });

    test('the legend is only on the checks tab', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'behavior');
        await expect(page.locator('.config-mode-legend')).toHaveCount(0);
        await openSection(page, 'monitoring');
        await page.locator('[data-monitoring-tab="checks"]').click();
        await expect(page.locator('.config-mode-legend')).toHaveCount(1);
        await page.locator('[data-monitoring-tab="notifications"]').click();
        await expect(page.locator('.config-mode-legend')).toHaveCount(0);
        await page.locator('[data-monitoring-tab="schedules"]').click();
        await expect(page.locator('.config-mode-legend')).toHaveCount(0);
        await openAppearanceTab(page, 'layout');
        await expect(page.locator('.config-mode-legend')).toHaveCount(0);
    });
});

/**
 * The config view's CSS used fixed rem sizes, so the font-size setting swapped
 * the body class and changed nothing on screen. Measure real computed sizes:
 * the setting "applying" was never the part that was broken.
 */
test.describe('config: font size applies live', () => {
    const sizeOf = (page, sel) =>
        page.locator(sel).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

    test('choosing a larger font grows the config view without a reload', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'appearance');

        // Wait for the baseline to land before measuring — see the sibling test
        // below for why an unsynchronised read here races the class swap.
        await page.evaluate(() => window.dashboardInstance.config.setFontSize('m'));
        await expect.poll(() => page.evaluate(() =>
            document.body.classList.contains('font-size-m'))).toBe(true);
        const base = {
            title: await sizeOf(page, '.config-view-section-title'),
            nav: await sizeOf(page, '.config-nav-item'),
            panel: await sizeOf(page, '.config-panel-title'),
        };

        await openConfigPanel(page, 'Type');
        await page.locator('[data-appearance-font="xl"]').click();
        await expect.poll(() => page.evaluate(() =>
            document.body.classList.contains('font-size-xl'))).toBe(true);

        expect(await sizeOf(page, '.config-view-section-title')).toBeGreaterThan(base.title);
        expect(await sizeOf(page, '.config-nav-item')).toBeGreaterThan(base.nav);
        expect(await sizeOf(page, '.config-panel-title')).toBeGreaterThan(base.panel);
    });

    test('choosing a smaller font shrinks it again', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'appearance');
        // setFontSize swaps a body class and the size follows on the next style
        // recalc, so read the baseline only once that class has landed. Without
        // this the baseline could be measured at whatever size the view opened
        // at, which under parallel load was occasionally already smaller than
        // xs — making the shrink assertion fail on timing rather than behaviour.
        await page.evaluate(() => window.dashboardInstance.config.setFontSize('m'));
        await expect.poll(() => page.evaluate(() =>
            document.body.classList.contains('font-size-m'))).toBe(true);
        const base = await sizeOf(page, '.config-view-section-title');

        await openConfigPanel(page, 'Type');
        await page.locator('[data-appearance-font="xs"]').click();
        await expect.poll(() => page.evaluate(() =>
            document.body.classList.contains('font-size-xs'))).toBe(true);
        expect(await sizeOf(page, '.config-view-section-title')).toBeLessThan(base);
    });

    test('the size survives reopening the view', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'appearance');
        await openConfigPanel(page, 'Type');
        await page.locator('[data-appearance-font="l"]').click();
        // The class swap is what changes the size, and it lands a recalc after
        // the click — measuring straight away read the size the view still had,
        // which was whatever the previous test left behind (xs). Same race the
        // shrink test above documents.
        await expect.poll(() => page.evaluate(() =>
            document.body.classList.contains('font-size-l'))).toBe(true);
        const applied = await sizeOf(page, '.config-view-section-title');

        await openSection(page, 'overview');
        await openSection(page, 'appearance');
        expect(await sizeOf(page, '.config-view-section-title')).toBeCloseTo(applied, 0);
    });
});

/**
 * The help was carried over from the old config's help pages, which were far
 * more detailed than the first pass of the new one. These pin the parts that
 * were actually missing rather than the wording, which translators will edit.
 */
test.describe('config help coverage', () => {
    // About left Help for a section of its own; Tips and Monitoring joined it,
    // the second because Health had grown to nine panels against a median of
    // four. Bookmarks and Containers joined later still, the first taking
    // "working through the list" with it when the standalone health view was
    // replaced by the Bookmarks view.
    const TABS = ['start', 'tips', 'config', 'organizing', 'bookmarks', 'search', 'health', 'monitoring', 'inbox', 'stats', 'data', 'containers'];

    test('every tab renders prose with no unresolved locale keys', async ({ page }) => {
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await loadDashboard(page);
        await openSection(page, 'help');
        for (const tab of TABS) {
            await openHelpTab(page, tab);
            const body = page.locator('#config-help-body');
            await expect(body.locator('.config-panel').first()).toBeVisible();
            // A missing key renders as "config.helpSomethingBody".
            await expect(body).not.toContainText(/config\.help/);
            // And no panel may be an empty shell.
            const empty = await body.locator('.config-help-prose').evaluateAll(
                (els) => els.filter((e) => !e.innerText.trim()).length);
            expect(empty).toBe(0);
        }
        expect(errors).toEqual([]);
    });

    test('search, finders and commands each get their own panel', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'help');
        await page.locator('[data-help-tab="search"]').click();
        // Finders and commands used to be one paragraph inside Search, which is
        // how they went unnoticed.
        await expect(page.locator('#config-help-body .config-panel')).toHaveCount(5);
        const body = page.locator('#config-help-body');
        // The filter syntax and the command examples are the substance here.
        await expect(body).toContainText('tag:');
        await expect(body).toContainText('category:');
        await expect(body).toContainText('%s');
        await expect(body).toContainText(':favicons fetch');
    });

    test('the help covers substantially more than a stub', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'help');
        let total = 0;
        for (const tab of TABS) {
            await openHelpTab(page, tab);
            total += await page.locator('#config-help-body').evaluate((e) => e.innerText.length);
        }
        // The first pass was ~9k characters rendered; the old config's help was
        // roughly three times that. This guards against a regression that
        // silently drops sections.
        expect(total).toBeGreaterThan(16000);
        // eslint-disable-next-line no-unused-expressions
    });

    /*
     * This used to guard the *other* config — templates/config.html — against
     * the new one retitling the prose they shared. That page was deleted and
     * its help*PageTitle keys went with it in 80f49c03, so the test was asking
     * the translator for keys nothing renders and getting their own names back.
     *
     * What is worth keeping from it is the weaker, still-true claim: Help's
     * prose arrives with the config module and reads as prose. That a section
     * shows sentences rather than key names is pinned across every section by
     * locale-keys-not-on-screen.spec.js.
     */
    test('the help prose arrives with the section', async ({ page }) => {
        await loadDashboard(page);
        await page.evaluate(() => window.dashboardInstance.config.openConfigView('help'));
        const body = page.locator('#config-help-body');
        await expect(body).toBeVisible();
        await expect(body).not.toHaveText(/^config\.[A-Za-z]+$/);
        await expect(body).toContainText(/\w+\s+\w+\s+\w+/);
    });
});

test.describe('onboarding settings', () => {
    test('the tips toggle sits with the onboarding actions and explains itself', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'behavior');
        await page.locator('[data-behavior-tab="notices"]').click();

        const toggle = page.locator('[data-behavior-field="enableSessionTips"]');
        await expect(toggle).toBeVisible();
        // It used to be a bare checkbox among unrelated General options, with no
        // explanation of what "occasional" means.
        await expect(page.locator('.config-field-hint').filter({ hasText: /keyboard tip/i }).first()).toBeVisible();
        // The quick-start and what's-new actions belong beside it, as in the old
        // config, rather than in the Data & backups danger panel.
        await expect(page.locator('[data-behavior-action="reset-onboarding"]')).toBeVisible();
        await expect(page.locator('[data-behavior-action="whats-new"]')).toBeVisible();
    });

    test('the tips toggle saves and its actions survive a tab switch', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'behavior');
        await page.locator('[data-behavior-tab="notices"]').click();
        const toggle = page.locator('[data-behavior-field="enableSessionTips"]');
        const start = await toggle.isChecked();

        await toggle.setChecked(!start);
        await expect.poll(() => page.evaluate(async () =>
            (await (await fetch('/api/settings')).json()).enableSessionTips), { timeout: 10_000 }).toBe(!start);

        // The body is replaced wholesale on a tab switch, so the buttons have to
        // be rebound or they go dead.
        await page.locator('[data-behavior-tab="general"]').click();
        await page.locator('[data-behavior-tab="notices"]').click();
        // The two onboarding actions, and the notices panel's "Bring back
        // dismissed notifications" since the bell came.
        await expect(page.locator('[data-behavior-action]')).toHaveCount(3);
        for (const action of ['reset-onboarding', 'whats-new', 'bring-back-bell']) {
            await expect(page.locator(`[data-behavior-action="${action}"]`)).toBeVisible();
        }

        await toggle.setChecked(start);
    });

    test('the onboarding reset is no longer in the danger panel', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'data-backups');
        // Replaying the quick-start card is harmless; sitting beside "delete all
        // bookmarks" made it read as destructive.
        await expect(page.locator('[data-backup-action="reset-onboarding"]')).toHaveCount(0);
    });
});

test.describe('statistics tabs', () => {
    const TABS = ['overview', 'usage', 'collection', 'inbox', 'health', 'server', 'feeds'];

    test('the section is split into tabs instead of one long scroll', async ({ page }) => {
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await loadDashboard(page);
        await openSection(page, 'stats');
        await expect(page.locator('[data-stats-tab]')).toHaveCount(TABS.length);

        for (const tab of TABS) {
            await page.locator(`[data-stats-tab="${tab}"]`).click();
            const body = page.locator('#config-stats-body');
            await expect(body.locator('.config-panel').first()).toBeVisible();
            // A missing key renders as "config.statsSomething".
            await expect(body).not.toContainText(/config\.stats/);
        }
        expect(errors).toEqual([]);
    });

    test('each tab shows its own panels and only those', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'stats');

        // The CSV export and headline tiles belong to Overview.
        await page.locator('[data-stats-tab="overview"]').click();
        await expect(page.locator('[data-stats-action="export"]')).toHaveCount(1);
        await expect(page.locator('.config-tiles')).toBeVisible();

        // The range picker drives the activity chart, so it lives there. Export
        // does not: it sits in the foot beside the "worked out at" stamp, on
        // every sub-tab, because it carries all of their figures.
        await page.locator('[data-stats-tab="usage"]').click();
        await expect(page.locator('[data-stats-range]').first()).toBeVisible();
        await expect(page.locator('[data-stats-action="export"]')).toHaveCount(1);

        await page.locator('[data-stats-tab="health"]').click();
        await expect(page.locator('#config-stats-health')).toBeVisible();
        await expect(page.locator('[data-stats-range]')).toHaveCount(0);
    });

    test('overview leads with what needs attention', async ({ page }) => {
        await loadDashboard(page);
        await page.evaluate(() => {
            window.dashboardInstance.allBookmarks.forEach((b, i) => {
                b.openCount = [12, 30, 5, 0, 8][i % 5];
                b.lastOpened = b.openCount ? Date.now() - i * 3600000 : 0;
            });
        });
        await openSection(page, 'stats');
        const body = page.locator('#config-stats-body');
        // Three panels that said the same things three ways became one list
        // of what to do, with the habit sentence as its note.
        const titles = body.locator('.config-panel-title');
        await expect(titles.first()).toContainText(/Needs attention/i);
        await expect(body).not.toContainText(/Personal usage insights/i);
        await expect(body).not.toContainText(/Status checks are enabled for/);
    });

    test('an overview panel jumps to the tab that shows the detail', async ({ page }) => {
        await loadDashboard(page);
        await page.evaluate(() => {
            window.dashboardInstance.allBookmarks.forEach((b, i) => { b.openCount = 5 + i; });
        });
        await openSection(page, 'stats');
        const goto = page.locator('[data-stats-tab-goto]').first();
        const target = await goto.getAttribute('data-stats-tab-goto');
        await goto.click();
        await expect.poll(() => page.evaluate(() =>
            window.dashboardInstance.config.statsTab)).toBe(target);
    });

    test('usage carries shortcut and finder usage', async ({ page }) => {
        await page.route('**/api/finders', async (route) => {
            if (route.request().method() !== 'GET') return route.fallback();
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
                { id: '1', name: 'Degoogle', searchUrl: 'https://x/?q=%s', shortcut: 'd', useCount: 10 },
                { id: '2', name: '4get', searchUrl: 'https://y/?q=%s', shortcut: 'g', useCount: 2 },
            ]) });
        });
        await loadDashboard(page);
        await page.evaluate(() => {
            window.dashboardInstance.allBookmarks.forEach((b, i) => {
                b.openCount = 30 - i;
                b.shortcut = `S${i}`;
            });
        });
        await openSection(page, 'stats');
        await page.locator('[data-stats-tab="usage"]').click();

        const body = page.locator('#config-stats-body');
        await expect(body.locator('.config-panel-title').filter({ hasText: /shortcuts/i })).toHaveCount(1);
        // Finders are their own resource, fetched separately from the bookmarks
        // the rest of the stats derive from.
        await expect(body).toContainText('Degoogle', { timeout: 10_000 });
        await expect(page.locator('#config-stats-finders')).toContainText('2 finders, used 12 times');
    });

    test('health carries status, issues by type and no settings panel', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'stats');
        await page.locator('[data-stats-tab="health"]').click();
        const titles = await page.locator('#config-stats-body .config-panel-title').allTextContents();
        // Rot, conflicts and duplicates folded into one count per issue type;
        // Search & status showed settings, not figures, and went.
        expect(titles.join(' | ')).toMatch(/Status now and over time/i);
        expect(titles.join(' | ')).toMatch(/Issues by type/i);
        expect(titles.join(' | ')).not.toMatch(/search/i);
        await expect(page.locator('#config-stats-health')).toBeVisible();
    });

    test('conflicts names what actually clashes, not just a count', async ({ page }) => {
        await loadDashboard(page);
        await page.evaluate(() => {
            const d = window.dashboardInstance;
            const url = d.allBookmarks[0].url;
            d.allBookmarks.push({ name: 'Dup A', url, pageId: 1, shortcut: 'zz' });
            d.allBookmarks.push({ name: 'Dup B', url: 'https://clash.example.com', pageId: 1, shortcut: 'zz' });
        });
        await openSection(page, 'stats');
        await page.locator('[data-stats-tab="health"]').click();

        const body = page.locator('#config-stats-body');
        // A count alone says there is a problem; the value says which.
        await expect(body).toContainText('zz (×2)');
        await expect(body).toContainText(/Duplicate URLs/);
        await expect(body).toContainText(/Shortcut conflicts/);
        // Only offered when there is something to merge.
        await expect(page.locator('[data-stats-action="open-health"]')).toBeVisible();
    });

    test('inbox sits between content and health, with both its blocks', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'stats');
        const order = await page.locator('[data-stats-tab]')
            .evaluateAll((els) => els.map((e) => e.getAttribute('data-stats-tab')));
        expect(order).toEqual(['overview', 'usage', 'collection', 'inbox', 'health', 'server', 'feeds']);

        await page.locator('[data-stats-tab="inbox"]').click();
        // The snapshot comes from /api/inbox and the lifetime counters from
        // /api/inbox-stats; neither can be derived from the other.
        const body = page.locator('#config-stats-body');
        await expect(body.locator('.config-panel').first()).toBeVisible();
        await expect(body).not.toContainText(/config\.stats/);
        await expect.poll(() => body.locator('.config-tile').count(),
            { timeout: 10_000 }).toBeGreaterThan(0);
    });

    test('changing the range keeps you on the usage tab', async ({ page }) => {
        await loadDashboard(page);
        await openSection(page, 'stats');
        await page.locator('[data-stats-tab="usage"]').click();
        // Only the body repaints: rebuilding the tab strip would replace the
        // button under the pointer that just clicked it.
        await page.locator('[data-stats-range]').nth(1).click();
        await expect.poll(() => page.evaluate(() =>
            window.dashboardInstance.config.statsTab)).toBe('usage');
        await expect(page.locator('[data-stats-range]').first()).toBeVisible();
    });

    test('the old config keeps its own lowercase quick-link labels', async ({ page }) => {
        await loadDashboard(page);
        // templates/config.html still renders statsNav*; the tabs use their own
        // keys so restyling one page cannot degrade the other.
        const labels = await page.evaluate(() => {
            const t = window.dashboardInstance.language.t.bind(window.dashboardInstance.language);
            return { nav: t('config.statsNavOverview'), tab: t('config.statsTabOverview') };
        });
        expect(labels.nav).toBe('overview');
        expect(labels.tab).toBe('Summary');
    });
});

/*
 * Config is the width of the page, and its rail is the one health draws.
 *
 * It was capped at 1040px under a header that runs the width of the grid, and
 * its rail had a type scale, a set of greys and an idea of "active" all of its
 * own — three views with one job and three answers. Read both off the page
 * rather than asserting literals: what matters is that they agree.
 */
test('config spans the page and its rail matches the list views', async ({ page }) => {
    await loadDashboard(page);
    await openSection(page, 'overview');
    await expect(page.locator('.config-view')).toBeVisible();

    const width = await page.evaluate(() => {
        const box = (sel) => {
            const r = document.querySelector(sel).getBoundingClientRect();
            return { x: Math.round(r.x), right: Math.round(r.right) };
        };
        return { view: box('.config-view'), header: box('.header-top') };
    });
    expect(width.view, 'config sits in a narrower column than its own header')
        .toEqual(width.header);

    const rows = await page.evaluate(() => {
        const read = (el) => {
            const c = window.getComputedStyle(el);
            return { padding: c.padding, fontSize: c.fontSize, radius: c.borderTopLeftRadius };
        };
        // A probe for the shell's row: health is not open, so its own rail is
        // not on the page to measure. The row in force on both sides: since
        // v1.22.0 the Signature style gives a list view's rail row the
        // material's item corner only where it is lit (theme-overlays.css),
        // and a row at rest has no ground for a corner to show on.
        const probe = document.createElement('button');
        probe.className = 'lvs-filter is-active';
        document.querySelector('.config-nav').appendChild(probe);
        const shell = read(probe);
        probe.remove();
        return { config: read(document.querySelector('.config-nav-item.is-active')), shell };
    });
    expect(rows.config, 'the config rail is drawn differently from the list views')
        .toEqual(rows.shell);
});

/*
 * The rail is a list, not a plate.
 *
 * theme-character.css raises every named surface on the depths that have one,
 * which is right for a tile and wrong for a 200px column of rows: at ten rows
 * tall the cast read as a hard rule down both sides with a glow on it. Read it
 * off both rails rather than asserting a literal — what matters is that config
 * and the list views answer the same.
 */
test('neither rail carries a raised plate', async ({ page }) => {
    await loadDashboard(page);
    await openSection(page, 'overview');
    await page.evaluate(() => document.body.setAttribute('data-depth', 'glass'));
    // Any transition the depth change started has run out before it is read.
    await expect.poll(() => page.evaluate(() =>
        document.querySelector('.config-nav-column .lvs-group').getAnimations().length)).toBe(0);

    const config = await page.evaluate(() => {
        const c = window.getComputedStyle(document.querySelector('.config-nav-column .lvs-group'));
        return { shadow: c.boxShadow, blur: c.backdropFilter };
    });
    expect(config.shadow, 'the config rail is a raised plate').toBe('none');
    expect(config.blur, 'the config rail is frosted glass').toBe('none');

    // The shell's own rail answers the same, which is what keeps them alike.
    const shell = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.className = 'lvs-group';
        const rail = document.createElement('div');
        rail.className = 'lvs-rail';
        rail.appendChild(probe);
        document.querySelector('.config-view').appendChild(rail);
        const c = window.getComputedStyle(probe);
        const out = { shadow: c.boxShadow, blur: c.backdropFilter };
        rail.remove();
        return out;
    });
    expect(shell, 'the two rails are drawn differently').toEqual(config);
});
