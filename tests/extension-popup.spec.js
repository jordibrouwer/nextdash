// @ts-check
const { test, expect } = require('./fixtures');
const { WRITE_TOKEN } = require('./e2e-helpers');
const { launchExtension, launchConfigured } = require('./helpers/extension');

test.describe('extension popup', () => {
    test.setTimeout(60_000);

    test('the saved panel is out of sight until a bookmark is saved', async () => {
        const { close, page } = await launchExtension();
        try {
            // A rule that lost its selector line swallowed the .hidden rule after it:
            // the panel then stood open under the buttons from the first look.
            await expect(page.locator('#save-success-panel')).toHaveClass(/hidden/);
            await expect(page.locator('#save-success-panel')).toBeHidden();
        } finally {
            await close();
        }
    });

    // Where the address bar sends you while no server is set.
    test('popup.html#settings opens on the Settings tab', async () => {
        const { close, page } = await launchExtension();
        try {
            await page.goto(page.url() + '#settings');
            await page.reload();
            await expect(page.locator('#settings-tab')).toBeVisible();
            await expect(page.locator('#save-tab')).toBeHidden();
        } finally {
            await close();
        }
    });

    test('light or dark: the system decides until one is chosen, and Reset gives it back', async () => {
        const { context, close, extensionId, page } = await launchExtension();
        const background = (p) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
        const [LIGHT, DARK] = ['rgb(255, 255, 255)', 'rgb(0, 0, 0)'];
        try {
            await page.emulateMedia({ colorScheme: 'light' });
            await expect.poll(() => background(page)).toBe(LIGHT);
            await page.emulateMedia({ colorScheme: 'dark' });
            await expect.poll(() => background(page)).toBe(DARK);

            await page.locator('.tab-button[data-tab="settings"]').click();
            await page.locator('#color-scheme').selectOption('light');
            await expect.poll(() => background(page)).toBe(LIGHT);

            // Another page of the extension, such as the sidebar, and one that is open already.
            const sidebar = await context.newPage();
            await sidebar.emulateMedia({ colorScheme: 'light' });
            await sidebar.goto(`chrome-extension://${extensionId}/sidebar.html`);
            await page.locator('#color-scheme').selectOption('dark');
            await expect.poll(() => background(sidebar)).toBe(DARK);

            await page.reload();
            await expect(page.locator('#color-scheme')).toHaveValue('dark');
            await page.emulateMedia({ colorScheme: 'light' });
            expect(await background(page)).toBe(DARK);

            await page.locator('.tab-button[data-tab="settings"]').click();
            await page.locator('#reset-settings-btn').click();
            await expect(page.locator('#color-scheme')).toHaveValue('');
            await expect.poll(() => background(page)).toBe(LIGHT);
        } finally {
            await close();
        }
    });

    test('loads popup, saves settings, and saves a bookmark', async ({ baseURL }) => {
        const { close, extensionId, page } = await launchConfigured(baseURL);
        try {
            expect(extensionId).toBeTruthy();
            // The shared preview and icon code sends the token through
            // nextDashWriteHeaders, which only the dashboard used to define:
            // every preview and icon upload from the extension got 401.
            await expect.poll(() => page.evaluate(() =>
                globalThis.nextDashWriteHeaders?.()['X-NextDash-Token'] || ''), { timeout: 5_000 }).toBe(WRITE_TOKEN);

            await page.locator('.tab-button[data-tab="save"]').click();
            await expect(page.locator('#page-select option')).not.toHaveCount(0, { timeout: 15_000 });

            const bookmarkUrl = `https://extension-smoke-${Date.now()}.example.com/`;
            await page.locator('#bookmark-url').fill(bookmarkUrl);
            await page.locator('#bookmark-name').fill('Extension smoke');
            await page.locator('#save-form button[type="submit"]').click();

            await expect(page.locator('#save-success-panel:not(.hidden)')).toBeVisible({ timeout: 15_000 });
            await expect(page.locator('#save-success-text')).toContainText(/saved/i);
        } finally {
            await close();
        }
    });

    /*
     * A first setup: type the address, reload the pages, pick a default page.
     * Its categories came from the stored address, and nothing is stored before
     * Save Settings, so the list stayed empty until the popup was reopened.
     */
    test('a first setup lists the default page categories before and after saving', async ({ baseURL }) => {
        const { close, page } = await launchExtension();
        try {
            await page.locator('.tab-button[data-tab="settings"]').click();
            await page.locator('#server-url').fill(baseURL);
            await page.locator('#write-token').fill(WRITE_TOKEN);
            await page.locator('#reload-pages-btn').click();
            await expect(page.locator('#default-page option')).not.toHaveCount(0, { timeout: 15_000 });

            const pageId = await page.locator('#default-page option').first().getAttribute('value');
            await page.locator('#default-page').selectOption(pageId);
            // "No Category" plus at least one real category.
            await expect.poll(() => page.locator('#default-category option').count(), { timeout: 10_000 }).toBeGreaterThan(1);

            await page.locator('#settings-form button[type="submit"]').click();
            await expect(page.locator('.message.success')).toBeVisible({ timeout: 15_000 });
            await expect.poll(() => page.locator('#default-category option').count(), { timeout: 10_000 }).toBeGreaterThan(1);
        } finally {
            await close();
        }
    });

    /*
     * An icon upload stores a file in data/icons that only a saved bookmark
     * refers to. The popup asked for one on every open and every edit of the
     * address, so each popup closed without saving left one behind.
     */
    test('the popup stores an icon only when it saves', async ({ baseURL }) => {
        const { context, close, extensionId } = await launchConfigured(baseURL);
        try {
            const popup = await context.newPage();
            const uploads = [];
            await popup.route('**/api/icon/from-url', (route) => {
                uploads.push(route.request().postData());
                return route.continue();
            });
            await popup.goto(`chrome-extension://${extensionId}/popup.html`);
            await expect(popup.locator('#page-select option')).not.toHaveCount(0, { timeout: 15_000 });
            await popup.locator('#bookmark-url').fill(`https://extension-icon-${Date.now()}.example.com/`);
            await popup.locator('#bookmark-name').fill('Icon on save');
            // No upload should happen yet: wait past the 450 ms debounce, and
            // the preview fetch behind it, to be sure none is coming.
            await popup.waitForTimeout(1500);
            expect(uploads).toEqual([]);

            await popup.locator('#save-form button[type="submit"]').click();
            await expect(popup.locator('#save-success-panel:not(.hidden)')).toBeVisible({ timeout: 15_000 });
            expect(uploads.length).toBe(1);
        } finally {
            await close();
        }
    });

    // Enter goes out before the 450 ms wait that clears the last address's draft.
    test('Enter right after another address saves nothing fetched for the last one', async ({ baseURL }) => {
        const { context, close, extensionId } = await launchConfigured(baseURL);
        try {
            const popup = await context.newPage();
            await popup.goto(`chrome-extension://${extensionId}/popup.html`);
            await expect(popup.locator('#page-select option')).not.toHaveCount(0, { timeout: 15_000 });
            const url = `https://extension-enter-${Date.now()}.example.com/`;
            await popup.evaluate(() => {
                extDraftState = { forUrl: 'https://last.example/', icon: 'last.png', iconSource: '',
                    previewTitle: 'Last page', previewDesc: 'Last', previewImage: '' };
            });
            const sent = popup.waitForRequest((r) => r.url().endsWith('/api/bookmarks/add'));
            await popup.locator('#bookmark-name').fill('Enter');
            await popup.locator('#bookmark-url').fill(url);
            await popup.locator('#bookmark-url').press('Enter');
            const { bookmark } = (await sent).postDataJSON();
            expect(bookmark.url).toBe(url);
            expect(bookmark.previewTitle || '').toBe('');
            expect(bookmark.icon || '').toBe('');
        } finally {
            await close();
        }
    });

    // The panel is shown and hidden through the `hidden` attribute that popup.js sets.
    // A `hidden` class beside it only held while popup.css lost its .hidden rule;
    // once the rule was back, the warning could never show.
    test('typing an address that is already on the page shows the duplicate warning', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        try {
            const url = `https://extension-dup-${Date.now()}.example.com/`;
            expect(await serviceWorker.evaluate((u) => quickSaveBookmark('Dup', u), url)).toEqual({ ok: true });
            const popup = await context.newPage();
            await popup.goto(`chrome-extension://${extensionId}/popup.html`);
            await expect(popup.locator('#page-select option')).not.toHaveCount(0, { timeout: 15_000 });
            await expect(popup.locator('#bookmark-url-duplicate-panel')).toBeHidden();
            await popup.locator('#bookmark-url').fill(url);
            await expect(popup.locator('#bookmark-url-duplicate-panel')).toBeVisible({ timeout: 10_000 });
        } finally {
            await close();
        }
    });

    // The server never takes a link twice on one page, so the popup offers no
    // way to; and a preview fetched for one address is not kept for the next.
    test('a same-page duplicate is refused even with duplicates allowed', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        try {
            const url = `https://extension-dup-allowed-${Date.now()}.example.com/`;
            expect(await serviceWorker.evaluate((u) => quickSaveBookmark('Dup', u), url)).toEqual({ ok: true });
            await serviceWorker.evaluate(() => chrome.storage.sync.set({ extensionAllowDuplicateUrls: true }));
            const popup = await context.newPage();
            await popup.goto(`chrome-extension://${extensionId}/popup.html`);
            await expect(popup.locator('#page-select option')).not.toHaveCount(0, { timeout: 15_000 });
            await popup.locator('#bookmark-url').fill(url);
            await expect(popup.locator('#bookmark-url-duplicate-panel')).toBeVisible({ timeout: 10_000 });
            await expect(popup.getByRole('button', { name: 'Save anyway' })).toHaveCount(0);
        } finally {
            await close();
        }
    });

    // Quick save (keyboard command, context menu) checks for a duplicate
    // before it fetches the icon: a duplicate is not saved, so its icon file
    // would refer to nothing.
    test('quick save of a duplicate stores no icon', async ({ baseURL }) => {
        const { close, serviceWorker } = await launchConfigured(baseURL);
        try {
            const url = `https://extension-quick-${Date.now()}.example.com/`;
            const first = await serviceWorker.evaluate((u) => quickSaveBookmark('Quick save', u), url);
            expect(first).toEqual({ ok: true });

            const second = await serviceWorker.evaluate(async (u) => {
                const asked = [];
                const realFetch = self.fetch;
                self.fetch = (input, init) => {
                    asked.push(String(input instanceof Request ? input.url : input));
                    return realFetch(input, init);
                };
                try {
                    const result = await quickSaveBookmark('Quick save', u);
                    return { result, asked };
                } finally {
                    self.fetch = realFetch;
                }
            }, url);
            expect(second.result).toEqual({ ok: false, reason: 'duplicate' });
            expect(second.asked.filter((a) => a.includes('/api/icon/from-url'))).toEqual([]);
        } finally {
            await close();
        }
    });

    /*
     * An install that has the address but not the browser's permission for it,
     * as an update from the all-sites manifest can leave behind.
     */
    test('without permission for the server the popup asks for it', async ({ baseURL }) => {
        const { close, page, serviceWorker } = await launchExtension({ granted: false });
        try {
            await serviceWorker.evaluate((url) => chrome.storage.sync.set({ serverUrl: url }), baseURL);
            await page.reload();
            await expect(page.locator('#access-panel')).toBeVisible();
            await expect(page.locator('#access-text')).toContainText(new URL(baseURL).origin);
            await expect.poll(() => serviceWorker.evaluate(() => chrome.action.getBadgeText({}))).toBe('?');

            // The click asks for the server's origin, and for nothing wider.
            await page.evaluate(() => {
                chrome.permissions.request = (what) => {
                    window.asked = what;
                    return Promise.resolve(false);
                };
            });
            await page.locator('#access-allow-btn').click();
            const { hostname, protocol } = new URL(baseURL);
            await expect.poll(() => page.evaluate(() => window.asked)).toEqual({ origins: [`${protocol}//${hostname}/*`] });

            const result = await serviceWorker.evaluate(() => quickSaveBookmark('No access', 'https://no-access.example.com/'));
            expect(result).toEqual({ ok: false, reason: 'no_access' });
            // No page to show it on: the popup tells it on the next open.
            await page.reload();
            await expect(page.locator('#quick-save-result')).toContainText('Not allowed yet');
        } finally {
            await close();
        }
    });

    /** A page of our own to save from, and what the quick save wrote on it. */
    async function openSourcePage(context, serviceWorker) {
        const url = `https://extension-source-${Date.now()}-${Math.random().toString(36).slice(2)}.example.com/`;
        const source = await context.newPage();
        await source.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Source</title>' }));
        await source.goto(url);
        const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).id, url);
        const message = () => serviceWorker.evaluate(async (id) => {
            const [{ result }] = await chrome.scripting.executeScript({
                target: { tabId: id },
                func: () => globalThis.nextDashQuickSaveToast?.textContent || '',
            });
            return result;
        }, tabId);
        return { url, source, tab: { id: tabId }, message };
    }

    test('a quick save says in words how it ended, on the page', async ({ baseURL }) => {
        const { context, close, serviceWorker } = await launchConfigured(baseURL);
        try {
            const { url, source, tab, message } = await openSourcePage(context, serviceWorker);
            const save = (fn) => serviceWorker.evaluate(([f, u, t]) => self[f]('Words', u, t), [fn, url, tab]);

            expect(await save('quickSaveBookmark')).toEqual({ ok: true });
            await expect(source.locator('#nextdash-quick-save-toast')).toBeAttached();
            expect(await message()).toMatch(/^Saved to \S/);

            expect(await save('quickSaveBookmark')).toEqual({ ok: false, reason: 'duplicate' });
            expect(await message()).toMatch(/^Already there: \S/);

            expect(await save('quickSaveToInbox')).toEqual({ ok: true });
            expect(await message()).toBe('Saved to Inbox');

            await serviceWorker.evaluate(() => chrome.storage.sync.set({ writeToken: 'wrong' }));
            expect((await save('quickSaveToInbox')).ok).toBe(false);
            expect(await message()).toContain('Not allowed');

            // Nothing listens on the discard port.
            await serviceWorker.evaluate(() => chrome.storage.sync.set({ serverUrl: 'http://127.0.0.1:9' }));
            expect(await save('quickSaveBookmark')).toEqual({ ok: false, reason: 'resolve' });
            expect(await message()).toBe('Server not reachable');
            expect(await save('quickSaveToInbox')).toEqual({ ok: false, reason: 'network' });
            expect(await message()).toBe('Server not reachable');
        } finally {
            await close();
        }
    });

    // One question to the server, not the page's bookmarks and then all of them.
    test('a quick save downloads no bookmark list and still gets a free shortcut', async ({ baseURL, request }) => {
        const { close, serviceWorker } = await launchConfigured(baseURL);
        try {
            const url = `https://extension-lean-${Date.now()}.example.com/`;
            const name = 'Zyxwv Lean';
            const { result, asked } = await serviceWorker.evaluate(async ([n, u]) => {
                // The search copy is brought up to date after a save, which waits
                // for none of it. Its requests are not the save's.
                await refreshSearchIndex();
                self.refreshSearchIndex = async () => ({ state: 'fresh' });
                const seen = [];
                const realFetch = self.fetch;
                self.fetch = (input, init) => {
                    seen.push(`${init?.method || 'GET'} ${String(input)}`);
                    return realFetch(input, init);
                };
                try {
                    return { result: await quickSaveBookmark(n, u), asked: seen };
                } finally {
                    self.fetch = realFetch;
                }
            }, [name, url]);
            expect(result).toEqual({ ok: true });
            expect(asked.filter((a) => /^GET \S+\/api\/bookmarks(\?|$)/.test(a))).toEqual([]);
            expect(asked.filter((a) => a.includes('/api/bookmarks/quick-check'))).toHaveLength(1);

            const all = await (await request.get('/api/bookmarks?all=true')).json();
            const saved = all.find((bookmark) => bookmark.url === url);
            expect(saved.shortcut).toMatch(/^Z/);
        } finally {
            await close();
        }
    });

    // Saving while the server was away stored '' over the default page.
    test('saving settings without loaded lists keeps the stored defaults', async ({ baseURL }) => {
        const { close, page, serviceWorker } = await launchConfigured(baseURL);
        const stored = () => serviceWorker.evaluate(() => chrome.storage.sync.get(['defaultPage', 'defaultCategory']));
        const save = () => page.evaluate(() => saveSettings(new Event('submit')));
        try {
            await serviceWorker.evaluate(() => chrome.storage.sync.set({ defaultPage: '1', defaultCategory: 'kept' }));
            await page.route('**/api/pages', (route) => route.abort());
            await page.reload();
            await page.locator('.tab-button[data-tab="settings"]').click();
            await expect(page.locator('#server-url')).toHaveValue(baseURL);
            await save();
            expect(await stored()).toEqual({ defaultPage: '1', defaultCategory: 'kept' });

            // "No Category", chosen from a loaded list, is a choice.
            await page.unroute('**/api/pages');
            await page.locator('#reload-pages-btn').click();
            await expect.poll(() => page.locator('#default-category option').count()).toBeGreaterThan(0);
            await page.locator('#default-category').selectOption('');
            await save();
            expect(await stored()).toEqual({ defaultPage: '1', defaultCategory: '' });

            // Another server's page id means nothing there.
            await page.locator('#server-url').fill('http://127.0.0.1:9');
            await save();
            expect(await stored()).toEqual({});
        } finally {
            await close();
        }
    });

    test('a page and category chosen on the Save tab survive a visit to Settings', async ({ baseURL }) => {
        const { close, page } = await launchConfigured(baseURL);
        try {
            const pages = [{ id: 1, name: 'One' }, { id: 2, name: 'Two' }];
            await page.route('**/api/pages', (route) => route.fulfill({ json: pages }));
            await page.route('**/api/categories?page=*', (route) => route.fulfill({ json: [{ id: 'c1', name: 'C1' }, { id: 'c2', name: 'C2' }] }));
            await page.reload();
            await expect(page.locator('#page-select option')).toHaveCount(2);
            await expect(page.locator('#category-select option')).toHaveCount(3);
            await page.locator('#page-select').selectOption('2');
            await expect(page.locator('#category-select')).toHaveValue('');
            await page.locator('#category-select').selectOption('c2');
            await page.locator('.tab-button[data-tab="settings"]').click();
            await expect(page.locator('#default-category option')).toHaveCount(3);
            await page.locator('.tab-button[data-tab="save"]').click();
            await page.evaluate(() => loadPages());
            await expect(page.locator('#page-select')).toHaveValue('2');
            await expect(page.locator('#category-select')).toHaveValue('c2');
        } finally {
            await close();
        }
    });

    test('a second copy is confirmed for the address it was asked about', async ({ baseURL }) => {
        const { close, page } = await launchConfigured(baseURL);
        try {
            const sent = [];
            await page.route('**/api/bookmarks/add', (route) => {
                sent.push(route.request().postDataJSON());
                return route.fulfill({ status: 409, json: { error: 'duplicate_url', samePage: false, conflict: { pageName: 'Elsewhere' } } });
            });
            const save = (url) => page.evaluate((u) => performSave(extServerUrl, '1', 'N', u, '', '', []), url);
            await save('https://a.example/');
            await save('https://b.example/');
            expect(sent.map((s) => s.allowDuplicate)).toEqual([false, false]);
            await save('https://b.example/');
            expect(sent.map((s) => s.allowDuplicate)).toEqual([false, false, false, true]);
        } finally {
            await close();
        }
    });

    // Chrome gives the context menu no link text.
    test('a link saved without a name takes the title of its page', async ({ baseURL, request }) => {
        const { close, serviceWorker } = await launchConfigured(baseURL);
        try {
            const run = (name, url, title) => serviceWorker.evaluate(async ([n, u, t]) => {
                const real = BookmarkPreviewService.fetchLinkPreview;
                BookmarkPreviewService.fetchLinkPreview = async () => ({ title: t });
                try { return await quickSaveBookmark(n, u); } finally { BookmarkPreviewService.fetchLinkPreview = real; }
            }, [name, url, title]);
            const stamp = Date.now();
            const urls = ['title', 'bare', 'named'].map((s) => `https://extension-${s}-${stamp}.example.com/`);
            expect(await run('', urls[0], 'Qwert page')).toEqual({ ok: true });
            expect(await run('', urls[1], '')).toEqual({ ok: true });
            expect(await run('Link text', urls[2], 'Qwert page')).toEqual({ ok: true });
            const all = await (await request.get('/api/bookmarks?all=true')).json();
            const names = urls.map((u) => all.find((b) => b.url === u));
            expect(names.map((b) => b.name)).toEqual(['Qwert page', urls[1], 'Link text']);
            expect(names[0].shortcut).toMatch(/^Q/);
        } finally {
            await close();
        }
    });
});
