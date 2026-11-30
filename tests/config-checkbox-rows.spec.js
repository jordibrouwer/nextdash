// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady } = require('./e2e-helpers');

/**
 * Config has two row shapes and they are not interchangeable:
 *
 *   .config-field      — a labelled control. The label sits in the grid's first
 *                        column, beside a select or a text input.
 *   .config-field-row  — a checkbox. The label belongs inside the <label>, so
 *                        the words are part of the click target.
 *
 * "Follow system dark mode" used the first for a checkbox, which detached the
 * two: the text rendered in the label column while the <label> wrapped only the
 * box. It looked like a different kind of row than the checkboxes around it,
 * and clicking the words did nothing at all.
 */

async function openAppearance(page, tab) {
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await waitForConfigReady(page);
    await page.evaluate(() => (window.dashboardInstance.config.appearanceTab = window.dashboardInstance.config.appearanceTab || 'general', window.dashboardInstance.config).openConfigView('appearance'));
    await page.waitForSelector('.config-view', { timeout: 15_000 });
    if (tab) {
        await page.locator(`[data-appearance-tab="${tab}"]`).click();
        await expect(page.locator(`[data-appearance-tab="${tab}"]`)).toHaveAttribute('aria-selected', 'true');
    }
}

test.describe('checkboxes use one row shape', () => {
    /**
     * The whole point of the split, asserted where it is cheapest to check: no
     * checkbox anywhere in the view sits in a `.config-field`.
     */
    test('no checkbox is rendered in a labelled-control row', async ({ page }) => {
        await openAppearance(page);

        // Walk every Appearance tab plus the Behavior and Monitoring tabs, since both draw
        // checkboxes and only one of them goes through the schema -- and the
        // Inbox section, which took the inbox's checkboxes out of Behavior.
        const offenders = [];
        for (const [section, tabs, attr] of [
            ['appearance', ['general', 'layout', 'display', 'header', 'buttonbar', 'datetime'], 'data-appearance-tab'],
            ['behavior', ['general', 'search', 'notices', 'privacy'], 'data-behavior-tab'],
            // Watch feeds is a section without a tab strip: one pass, no click.
            ['feed-watch', [''], ''],
            ['monitoring', ['checks', 'notifications', 'schedules'], 'data-monitoring-tab'],
            ['inbox', ['collecting', 'list', 'panel', 'icon'], 'data-inbox-tab'],
        ]) {
            await page.evaluate((s) => { const c = window.dashboardInstance.config; if (s === 'appearance' || s === 'behavior') c[`${s}Tab`] = c[`${s}Tab`] || 'general'; return c.openConfigView(s); }, section);
            for (const tab of tabs) {
                if (attr) {
                    await page.locator(`[${attr}="${tab}"]`).click();
                    await expect(page.locator(`[${attr}="${tab}"]`)).toHaveAttribute('aria-selected', 'true');
                } else {
                    await expect(page.locator(`[data-config-section="${section}"]`)).toHaveAttribute('aria-selected', 'true');
                }
                const found = await page.evaluate(({ s, t }) => {
                    const out = [];
                    document.querySelectorAll('#config-section-panel .config-field').forEach((row) => {
                        const box = row.querySelector('input[type="checkbox"]');
                        if (!box) return;
                        const name = box.getAttribute('data-appearance-toggle')
                            || box.getAttribute('data-behavior-field')
                            || box.getAttribute('data-backup-toggle') || '?';
                        out.push(`${s}/${t}: ${name}`);
                    });
                    return out;
                }, { s: section, t: tab });
                offenders.push(...found);
            }
        }

        expect(offenders, `checkboxes in a .config-field row:\n${offenders.join('\n')}`).toEqual([]);
    });

    /**
     * The consequence, not just the markup: the label has to toggle the box.
     * This is what was actually broken.
     */
    test('clicking a checkbox label toggles it', async ({ page }) => {
        await openAppearance(page);

        // One field, where there used to be two: the other was "Show
        // background dots", a checkbox for something the theme already decides,
        // and it went with the setting. What this guards is the row shape, not
        // the count.
        for (const field of ['autoDarkMode']) {
            const box = page.locator(`[data-appearance-toggle="${field}"]`);
            const before = await box.isChecked();
            await page.locator('.config-field-row', { has: box }).locator('label span').first().click();
            await expect(box, `clicking the "${field}" label did not toggle it`)
                .toBeChecked({ checked: !before });
            // Put it back, so the run leaves no changed settings behind.
            await page.locator('.config-field-row', { has: box }).locator('label span').first().click();
            await expect(box).toBeChecked({ checked: before });
        }
    });

    test('the label text lives inside the label element', async ({ page }) => {
        await openAppearance(page);

        const detached = await page.evaluate(() => {
            const out = [];
            document.querySelectorAll('#config-section-panel input[type="checkbox"]').forEach((box) => {
                const label = box.closest('label.config-toggle');
                // Every checkbox is wrapped, and that wrapper carries the text.
                if (!label || !label.textContent.trim()) {
                    out.push(box.getAttribute('data-appearance-toggle')
                        || box.getAttribute('data-behavior-field') || '?');
                }
            });
            return out;
        });

        expect(detached, `checkboxes with no label text of their own:\n${detached.join('\n')}`).toEqual([]);
    });

    /**
     * Checkboxes in one panel line up with each other. A `.config-field`
     * checkbox is indented into the grid's control column while a
     * `.config-field-row` one starts at the panel's edge, so a panel holding
     * both had two different left edges.
     *
     * Read on Display, whose panels carry three and six boxes: the theme panel
     * has a single checkbox, where a spread is zero however it is rendered.
     *
     * A `.config-checkset` is exempt from the panel-wide rule and measured on
     * its own: it is a deliberate grid — eight short labels choosing the rows of
     * the preview card — where one column would be a long thin run. The rule
     * still holds inside it, one column at a time, so a stray box there is
     * caught as readily as anywhere else.
     */
    test('checkbox rows in one panel share a left edge', async ({ page }) => {
        await openAppearance(page, 'display');

        const panels = await page.evaluate(() =>
            [...document.querySelectorAll('#config-section-panel .config-panel')]
                .map((p) => ({
                    title: p.querySelector('.config-panel-title')?.textContent?.trim() || '?',
                    lefts: [...p.querySelectorAll('input[type="checkbox"]')]
                        .filter((b) => !b.closest('.config-checkset'))
                        .map((b) => Math.round(b.getBoundingClientRect().left)),
                    // Grouped by row, so each column is checked against itself.
                    checksetRows: [...p.querySelectorAll('.config-checkset')].map((set) => {
                        const byTop = new Map();
                        [...set.querySelectorAll('input[type="checkbox"]')].forEach((b) => {
                            const r = b.getBoundingClientRect();
                            const top = Math.round(r.top);
                            if (!byTop.has(top)) byTop.set(top, []);
                            byTop.get(top).push(Math.round(r.left));
                        });
                        return [...byTop.values()];
                    }).flat(),
                }))
                .filter((p) => p.lefts.length > 1 || p.checksetRows.length));

        expect(panels.length, 'no panel with several checkboxes was found').toBeGreaterThan(0);
        for (const p of panels) {
            if (p.lefts.length > 1) {
                const spread = Math.max(...p.lefts) - Math.min(...p.lefts);
                expect(spread, `"${p.title}" starts its boxes at ${p.lefts.join(', ')}`).toBeLessThanOrEqual(1);
            }
            // Within a checkset, every row starts its columns at the same places.
            const columnSets = p.checksetRows.filter((row) => row.length > 1);
            for (let i = 1; i < columnSets.length; i += 1) {
                if (columnSets[i].length !== columnSets[0].length) continue;
                columnSets[i].forEach((left, col) => {
                    expect(Math.abs(left - columnSets[0][col]),
                        `"${p.title}" checkset column ${col} moves between rows`).toBeLessThanOrEqual(1);
                });
            }
        }
    });

    /** The ℹ/↺ pair still belongs to the row after the change. */
    test('the affordances stay with the setting', async ({ page }) => {
        await openAppearance(page);
        const row = page.locator('.config-field-row', {
            has: page.locator('[data-appearance-toggle="autoDarkMode"]'),
        });
        await expect(row.locator('[data-info-field="autoDarkMode"]')).toHaveCount(1);
    });
});
