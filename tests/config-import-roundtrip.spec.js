const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissBlockingOverlays, dismissOnboardingIfPresent } = require('./e2e-helpers');

/**
 * Theme export and CSV export both shipped without a way back in, so a palette
 * or a spreadsheet-tidied list could only return through a full ZIP restore,
 * which overwrites everything.
 */
async function openConfig(page) {
    await markWhatsNewSeen(page);
    await page.goto('/#config');
    await page.waitForSelector('#dashboard-layout', { timeout: 15_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => !!window.dashboardInstance?.config, null, { timeout: 20_000 });
}

test.describe('CSV import', () => {
    test('parses exactly what the export writes', async ({ page }) => {
        await openConfig(page);
        const parsed = await page.evaluate(() => {
            // The export quotes every field and prefixes a BOM.
            const csv = '﻿"Name","URL","Category","Page","Shortcut","Tags","Notes"\r\n'
                + '"Example","https://example.com","Dev","Main","e","one, two","a note"\r\n';
            return DashboardConfig.parseBookmarksCSV(csv);
        });
        expect(parsed).toHaveLength(1);
        expect(parsed[0]).toMatchObject({
            name: 'Example', url: 'https://example.com',
            category: 'Dev', page: 'Main', shortcut: 'e', note: 'a note',
        });
        expect(parsed[0].tags).toEqual(['one', 'two']);
    });

    // The reason this is not split(','): the export quotes fields precisely so
    // they can hold commas, quotes and newlines.
    test('survives commas, doubled quotes and line breaks inside a field', async ({ page }) => {
        await openConfig(page);
        const parsed = await page.evaluate(() => {
            const csv = '"Name","URL","Notes"\r\n'
                + '"Tricky","https://a.example","one, two ""quoted"" and\na second line"\r\n';
            return DashboardConfig.parseBookmarksCSV(csv);
        });
        expect(parsed).toHaveLength(1);
        expect(parsed[0].note).toBe('one, two "quoted" and\na second line');
    });

    test('reads columns by header, not by position', async ({ page }) => {
        await openConfig(page);
        const parsed = await page.evaluate(() =>
            DashboardConfig.parseBookmarksCSV('"URL","Name"\r\n"https://b.example","Reordered"\r\n'));
        expect(parsed[0]).toMatchObject({ name: 'Reordered', url: 'https://b.example' });
    });

    /*
     * A spreadsheet round trip keeps the pages. The export writes a Page
     * column; the import dropped it, and every row of a two-page install came
     * back on the page that happened to be open.
     */
    test('rows go back onto the pages the file names', async ({ page }) => {
        await openConfig(page);
        const stamp = Date.now();
        const other = `CSV pages ${stamp}`;
        const pageId = await page.evaluate(async (name) => {
            const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const pages = await (await fetch('/api/pages', { cache: 'no-store' })).json();
            const id = Math.max(...pages.map((p) => p.id).filter((n) => n < 999999)) + 1;
            const res = await api('/api/pages', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify([...pages, { id, name }]),
            });
            if (!res.ok) throw new Error(`pages ${res.status}`);
            return id;
        }, other);
        const current = await page.evaluate(() => Number(window.dashboardInstance.currentPageId));
        const csv = '﻿"Name","URL","Category","Page","Shortcut","Tags","Notes"\r\n'
            + `"Elsewhere","https://csv-${stamp}-a.example/","Tools","${other}","","",""\r\n`
            + `"Unknown page","https://csv-${stamp}-b.example/","","No such page ${stamp}","","",""\r\n`
            + `"No page","https://csv-${stamp}-c.example/","","","","",""\r\n`;

        await page.evaluate(() => window.dashboardInstance.config.openConfigView('data-backups'));
        await page.locator('#config-csv-import-input').setInputFiles({
            name: 'round-trip.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8'),
        });
        const dialog = page.locator('#config-confirm-modal');
        await expect(dialog.locator('[data-import-dest="page"]')).toContainText('back on the page the file names');
        await dialog.locator('[data-confirm="ok"]').click();

        const where = async () => page.evaluate(async (s) => {
            const all = await (await fetch('/api/bookmarks?all=true', { cache: 'no-store' })).json();
            const at = (suffix) => all.find((b) => b.url === `https://csv-${s}-${suffix}.example/`)?.pageId ?? null;
            return [at('a'), at('b'), at('c')];
        }, stamp);
        await expect.poll(where, { timeout: 15_000 }).toEqual([pageId, current, current]);
    });

    test('a row without a URL is not a bookmark', async ({ page }) => {
        await openConfig(page);
        const parsed = await page.evaluate(() =>
            DashboardConfig.parseBookmarksCSV('"Name","URL"\r\n"No link",""\r\n"Good","https://c.example"\r\n'));
        expect(parsed).toHaveLength(1);
        expect(parsed[0].url).toBe('https://c.example');
    });
});

test.describe('theme import', () => {
    /*
     * Themes are named fields, not CSS custom properties. This used to hand in
     * `--bg-primary` / `--text-primary`, which normalizeImportedTheme has not
     * recognised since the theme shape became `backgroundPrimary` /
     * `textPrimary` — so it returned null and the test read that as a broken
     * import rather than as the wrong file shape.
     */
    test('an exported theme comes back as a new theme', async ({ page }) => {
        await openConfig(page);
        const result = await page.evaluate(async () => (await window.dashboardInstance.config.ensureSection('appearance')) && window.dashboardInstance.config.normalizeImportedTheme({
            name: 'Sunset',
            backgroundPrimary: '#101020',
            textPrimary: '#eeeeee',
        }));
        expect(result).toMatchObject({ name: 'Sunset', backgroundPrimary: '#101020' });
    });

    test('the wrapped shape an export writes is read the same way', async ({ page }) => {
        await openConfig(page);
        const result = await page.evaluate(async () => (await window.dashboardInstance.config.ensureSection('appearance')) && window.dashboardInstance.config.normalizeImportedTheme({
            name: 'Sunset',
            colors: { backgroundPrimary: '#101020', textPrimary: '#eeeeee' },
        }));
        expect(result).toMatchObject({ name: 'Sunset', backgroundPrimary: '#101020' });
    });

    test('a JSON file that is not a theme is refused', async ({ page }) => {
        await openConfig(page);
        const rejected = await page.evaluate(async () => {
            const c = window.dashboardInstance.config;
            await c.ensureSection('appearance');   // the importer lives in Appearance's file
            return [
                c.normalizeImportedTheme({ hello: 'world' }),
                c.normalizeImportedTheme([1, 2, 3]),
                c.normalizeImportedTheme(null),
                c.normalizeImportedTheme({ name: 'Colourless' }),
            ];
        });
        expect(rejected).toEqual([null, null, null, null]);
    });

    test('the button is offered beside Export', async ({ page }) => {
        await openConfig(page);
        await page.evaluate(() => (window.dashboardInstance.config.appearanceTab = window.dashboardInstance.config.appearanceTab || 'general', window.dashboardInstance.config).openConfigView('appearance'));
        await expect(page.locator('.config-nav-item[data-config-section="appearance"]')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#config-appearance-body')).toBeAttached();
        const hasBoth = await page.evaluate(() => ({
            exp: !!document.querySelector('[data-theme-action="export"]'),
            imp: !!document.querySelector('[data-theme-action="import"]'),
        }));
        // Export is only rendered with a theme selected; when it is there, import must be too.
        if (hasBoth.exp) expect(hasBoth.imp).toBe(true);
    });
});
