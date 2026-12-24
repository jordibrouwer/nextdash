// @ts-check
const { test, expect } = require('./fixtures');
const { launchConfigured, launchExtension } = require('./helpers/extension');

/** A word no other test on this worker's server uses. */
const newWord = () => Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]).join('');

/** Save bookmarks through the extension itself, then wait for its local copy. */
async function seed(serviceWorker, names) {
    const stamp = Date.now();
    const urls = names.map((_, i) => `https://ext-search-${stamp}-${i}.example.com/`);
    for (const [i, name] of names.entries()) {
        expect(await serviceWorker.evaluate(([n, u]) => quickSaveBookmark(n, u), [name, urls[i]])).toEqual({ ok: true });
    }
    await expect.poll(() => serviceWorker.evaluate(async (wanted) => {
        await refreshSearchIndex();
        const have = new Set(((await readSearchIndex())?.bookmarks || []).map((b) => b.url));
        return wanted.every((u) => have.has(u));
    }, urls)).toBe(true);
    return urls;
}

async function openPopup(context, extensionId) {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#ext-search-input')).toBeFocused();
    return popup;
}

async function openCount(request, baseURL, url) {
    const rows = await (await request.get(`${baseURL}/api/bookmarks?all=true`)).json();
    return rows.find((b) => b.url === url)?.openCount || 0;
}

const options = (page) => page.locator('#ext-search-list [role="option"]');
const goOffline = (serviceWorker) => serviceWorker.evaluate(() => {
    self.fetch = () => Promise.reject(new TypeError('offline'));
});

test.describe('extension search in the popup', () => {
    test.setTimeout(60_000);

    test('typing replaces the save form with results, Escape brings it back as it was', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await seed(serviceWorker, [`${word} Alfa`]);
            const popup = await openPopup(context, extensionId);
            await expect(popup.locator('#ext-search-input')).toBeFocused();
            await expect(popup.locator('#page-select option')).not.toHaveCount(0, { timeout: 15_000 });
            await popup.locator('#bookmark-name').fill('Half typed');

            await popup.locator('#ext-search-input').focus();
            await popup.keyboard.type(word.slice(0, 7));
            await expect(popup.locator('#save-tab')).toBeHidden();
            await expect(options(popup).first()).toContainText(`${word} Alfa`);

            await popup.keyboard.press('Escape');
            await expect(popup.locator('#save-form')).toBeVisible();
            await expect(popup.locator('#ext-search-input')).toHaveValue('');
            await expect(popup.locator('#bookmark-name')).toHaveValue('Half typed');
        } finally {
            await close();
        }
    });

    test('a typo is offered under Did you mean', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await seed(serviceWorker, [`${word} Alfa`]);
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type(word.slice(0, 4) + word.slice(5));
            await expect(options(popup).first()).toContainText(`${word} Alfa`);
            await expect(popup.locator('#ext-search-list')).toContainText('Did you mean');
        } finally {
            await close();
        }
    });

    test('arrow down and Ctrl+Enter open the second result in a new tab and count it', async ({ baseURL, request }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            const urls = await seed(serviceWorker, [`${word} Een`, `${word} Twee`]);
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type(word);
            await expect(options(popup)).toHaveCount(2);
            const second = await options(popup).nth(1).innerText();
            const url = second.includes('Twee') ? urls[1] : urls[0];
            await popup.keyboard.press('ArrowDown');
            await expect(options(popup).nth(1)).toHaveAttribute('aria-selected', 'true');
            const opened = context.waitForEvent('page');
            // The popup closes itself, which can cut this key press short.
            await popup.keyboard.press('Control+Enter').catch(() => {});
            await opened;
            await expect.poll(() => openCount(request, baseURL, url)).toBe(1);
        } finally {
            await close();
        }
    });

    test('results keep coming while the server is away', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await seed(serviceWorker, [`${word} Alfa`]);
            await goOffline(serviceWorker);
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type(word);
            await expect(options(popup).first()).toContainText(`${word} Alfa`);
            await expect(popup.locator('#ext-search-status')).toContainText('Offline, last updated');
        } finally {
            await close();
        }
    });

    test('without a copy and without a server it says so and can retry', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await seed(serviceWorker, [`${word} Alfa`]);
            await serviceWorker.evaluate(async () => {
                self.realFetch = self.fetch;
                self.fetch = () => Promise.reject(new TypeError('offline'));
                await clearSearchIndex();
            });
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type(word);
            await expect(popup.locator('#ext-search-status')).toContainText('Server not reachable');
            await serviceWorker.evaluate(() => { self.fetch = self.realFetch; });
            await popup.locator('#ext-search-status button').click();
            await expect(options(popup).first()).toContainText(`${word} Alfa`);
        } finally {
            await close();
        }
    });

    // Someone who types fast on a first use: the answer comes later, the Enter counts.
    test('Enter before the bookmarks are in opens the result once they are', async ({ baseURL, request }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            const [url] = await seed(serviceWorker, [`${word} Alfa`]);
            await serviceWorker.evaluate(async () => {
                const real = self.fetch;
                self.held = new Promise((go) => { self.letGo = go; });
                self.fetch = async (input, init) => {
                    if (String(input).includes('/api/bookmarks?all')) await self.held;
                    return real(input, init);
                };
                await clearSearchIndex();
            });
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type(word);
            await expect(popup.locator('#ext-search-status')).toContainText('Loading bookmarks');
            await popup.keyboard.press('Control+Enter');
            const opened = context.waitForEvent('page');
            await serviceWorker.evaluate(() => self.letGo());
            await opened;
            await expect.poll(() => openCount(request, baseURL, url)).toBe(1);
        } finally {
            await close();
        }
    });

    test('a name with HTML in it is shown as text', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            const name = `${word} <img src=x onerror=alert(1)>`;
            await seed(serviceWorker, [name]);
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type(word);
            await expect(options(popup).first()).toContainText(name);
            await expect(popup.locator('#ext-search-list img[src="x"]')).toHaveCount(0);
        } finally {
            await close();
        }
    });

    test('text already on screen changes when the language arrives', async () => {
        const { context, close, serviceWorker, extensionId } = await launchExtension();
        try {
            await serviceWorker.evaluate(() => chrome.storage.sync.set({ extensionLocale: 'nl' }));
            await context.addInitScript(() => {
                const real = window.fetch;
                window.fetch = async (...args) => {
                    if (String(args[0]).includes('/locales/')) await new Promise((r) => { window.languageArrives = r; });
                    return real(...args);
                };
            });
            const popup = await openPopup(context, extensionId);
            await popup.keyboard.type('x');
            await expect(popup.locator('#ext-search-status')).toContainText('Enter your nextDash URL first');
            await expect(popup.locator('#ext-search-hint')).toContainText('open');
            await popup.waitForFunction(() => window.languageArrives);
            await popup.evaluate(() => window.languageArrives());
            await expect(popup.locator('#ext-search-status')).toContainText('Vul eerst je nextDash-URL in');
            await expect(popup.locator('#ext-search-hint')).toContainText('wissen');
        } finally {
            await close();
        }
    });

    test('with no server set it points to Settings', async () => {
        const { close, page } = await launchExtension();
        try {
            // The form's own message belongs to the form, not under the results.
            await expect(page.locator('#message')).toBeVisible();
            await page.locator('#ext-search-input').fill('x');
            await expect(page.locator('#message')).toBeHidden();
            await page.locator('#ext-search-input').fill('');
            await page.locator('#ext-search-input').focus();
            await page.keyboard.type('grafana');
            await page.locator('#ext-search-status button').click();
            await expect(page.locator('#settings-tab')).toBeVisible();
            await expect(page.locator('#ext-search-input')).toHaveValue('');
        } finally {
            await close();
        }
    });
});

/**
 * A copy written by hand, with the server cut off so no check replaces it: the
 * tree the sidebar draws then depends on this test alone.
 */
async function fixedIndex(serviceWorker, baseURL, index) {
    await serviceWorker.evaluate(async (data) => {
        self.fetch = () => Promise.reject(new TypeError('offline'));
        await chrome.storage.local.set({
            searchIndex: data,
            searchIndexCheckedAt: data.fetchedAt,
        });
    }, {
        serverUrl: baseURL,
        revision: 'test',
        fetchedAt: Date.now(),
        categoryOrder: Object.keys(index.categories),
        ...index,
    });
}

/** Two pages with a category of the same id and name, and every odd case. */
function treeIndex(word) {
    const mark = (name, pageId, category) => ({
        name: `${word} ${name}`, url: `https://${word}.example.com/${encodeURIComponent(name)}`, pageId, category,
    });
    return {
        pages: [{ id: 2, name: `${word} Work` }, { id: 1, name: `${word} Home` }],
        // Not alphabetical: the server's order has to survive the storage.
        categories: { '2::infra': 'Infra', '2::apps': 'Apps', '1::infra': 'Infra' },
        bookmarks: [
            mark('unsorted', 999999, ''),
            mark('home infra', 1, 'infra'),
            mark('work infra', 2, 'infra'),
            mark('work apps', 2, 'apps'),
            mark('loose', 2, ''),
            mark('orphan', 2, 'gone'),
        ],
    };
}

async function openSidebar(context, extensionId, width = 350) {
    const sidebar = await context.newPage();
    await sidebar.setViewportSize({ width, height: 700 });
    await sidebar.goto(`chrome-extension://${extensionId}/sidebar.html`);
    await expect(sidebar.locator('#ext-search-input')).toBeFocused();
    return sidebar;
}

const pageNode = (sidebar, name) => sidebar.locator('details.side-page')
    .filter({ has: sidebar.locator(':scope > summary', { hasText: name }) });
const groupNode = (pageLocator, name) => pageLocator.locator('details.side-group')
    .filter({ has: pageLocator.page().locator(':scope > summary', { hasText: name }) });
const names = (locator) => locator.locator('.side-name').allTextContents();

test.describe('extension popup: more ways to search', () => {
    test.setTimeout(60_000);

    test('nothing about search before a server is set', async () => {
        const { close, page } = await launchExtension();
        try {
            // The strip is decided along with the card, after the settings are read.
            await expect(page.locator('body')).toHaveAttribute('data-search-tips', 'none');
            await expect(page.locator('#search-tips')).toBeHidden();
            await expect(page.locator('#search-strip')).toBeHidden();
        } finally {
            await close();
        }
    });

    test('the card makes way for a strip once closed, for good', async ({ baseURL }) => {
        const { context, close, extensionId } = await launchConfigured(baseURL);
        try {
            const popup = await openPopup(context, extensionId);
            await expect(popup.locator('#search-tips')).toContainText('nd');
            await expect(popup.locator('#search-strip')).toBeHidden();
            // Chromium has no sidebar to offer.
            await expect(popup.locator('.search-sidebar-only:visible')).toHaveCount(0);

            await popup.keyboard.type('x');
            await expect(popup.locator('#search-tips')).toBeHidden();
            await popup.keyboard.press('Escape');

            await popup.locator('#search-tips-close').click();
            await expect(popup.locator('#search-tips')).toBeHidden();
            await expect(popup.locator('#search-strip')).toContainText('nd');
            await expect(popup.locator('#ext-search-input')).toBeFocused();

            const again = await openPopup(context, extensionId);
            await expect(again.locator('#search-strip')).toBeVisible();
            await expect(again.locator('#search-tips')).toBeHidden();
        } finally {
            await close();
        }
    });

    test('with a sidebar, the card and the strip both open it', async ({ baseURL }) => {
        const { context, close, extensionId } = await launchConfigured(baseURL);
        try {
            // Firefox's API, which Chromium does not have.
            await context.addInitScript(() => {
                window.opened = 0;
                window.close = () => {};
                Object.defineProperty(chrome, 'sidebarAction', { value: { open: async () => { window.opened += 1; } } });
            });
            const popup = await openPopup(context, extensionId);
            await popup.locator('#search-tips .search-open-sidebar').click();
            expect(await popup.evaluate(() => window.opened)).toBe(1);
            await popup.locator('#search-tips-close').click();
            await popup.locator('#search-strip .search-open-sidebar').click();
            expect(await popup.evaluate(() => window.opened)).toBe(2);
        } finally {
            await close();
        }
    });
});

// Firefox and Chrome make a popup 600px high at most. What does not fit there
// scrolls, and where scrollbars take room the page got one sideways as well.
test.describe('extension popup: fits without scrolling', () => {
    test.setTimeout(60_000);

    const overflow = (popup) => popup.evaluate(() => {
        const box = document.querySelector('.container');
        const root = document.documentElement;
        return {
            page: Math.max(root.scrollHeight - 600, root.scrollWidth - 350, 0),
            down: box.scrollHeight - box.clientHeight,
            sideways: box.scrollWidth - box.clientWidth,
        };
    });

    for (const locale of ['en', 'nl', 'de', 'fr', 'es', 'zh']) {
        test(`the first card, the form and Settings (${locale})`, async ({ baseURL }) => {
            const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
            try {
                await serviceWorker.evaluate((l) => chrome.storage.sync.set({ extensionLocale: l }), locale);
                await context.addInitScript(() => {
                    Object.defineProperty(chrome, 'sidebarAction', { value: { open: async () => {} } });
                });
                const popup = await openPopup(context, extensionId);
                await popup.setViewportSize({ width: 350, height: 600 });
                await expect(popup.locator('html')).toHaveAttribute('lang', locale);
                await expect(popup.locator('#search-tips .search-open-sidebar')).toBeVisible();
                await popup.locator('#bookmark-url').fill('https://fits.example.com/');
                await expect(popup.locator('#ext-preview-strip-section')).toBeVisible();
                expect(await overflow(popup)).toEqual({ page: 0, down: 0, sideways: 0 });

                await popup.locator('#search-tips-close').click();
                await popup.locator('.tab-button[data-tab="settings"]').click();
                await expect(popup.locator('#settings-form')).toBeVisible();
                expect(await overflow(popup)).toEqual({ page: 0, down: 0, sideways: 0 });

                // More than fits: it scrolls inside the popup, never sideways.
                await popup.locator('.tab-button[data-tab="save"]').click();
                await popup.locator('#ext-more-options > summary').click();
                const tall = await overflow(popup);
                expect(tall.down).toBeGreaterThan(0);
                expect([tall.page, tall.sideways]).toEqual([0, 0]);
                await popup.locator('#save-inbox-btn').scrollIntoViewIfNeeded();
                await expect(popup.locator('#save-inbox-btn')).toBeInViewport();
            } finally {
                await close();
            }
        });
    }
});

test.describe('extension sidebar', () => {
    test.setTimeout(60_000);

    test('an empty field shows the pages with their categories, each page its own', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, treeIndex(word));
            const sidebar = await openSidebar(context, extensionId);
            await expect(sidebar.locator('.side-page > summary .side-title'))
                .toHaveText([`${word} Work`, `${word} Home`, 'Unsorted']);
            const work = pageNode(sidebar, `${word} Work`);
            const home = pageNode(sidebar, `${word} Home`);
            await expect(work.locator('.side-group > summary .side-title'))
                .toHaveText(['Infra', 'Apps', 'No Category']);

            // Nothing is drawn for a category that was never opened.
            await expect(sidebar.locator('.side-row')).toHaveCount(0);
            await groupNode(work, 'Infra').locator('summary').click();
            await expect(groupNode(work, 'Infra').locator('.side-name')).toHaveText([`${word} work infra`]);
            await expect(groupNode(home, 'Infra').locator('.side-row')).toHaveCount(0);
            await groupNode(home, 'Infra').locator('summary').click();
            await expect(groupNode(home, 'Infra').locator('.side-name')).toHaveText([`${word} home infra`]);

            await groupNode(work, 'No Category').locator('summary').click();
            await expect.poll(() => names(groupNode(work, 'No Category')))
                .toEqual([`${word} loose`, `${word} orphan`]);

            const unsorted = pageNode(sidebar, 'Unsorted');
            await unsorted.locator('summary').click();
            await expect(unsorted.locator('.side-name')).toHaveText([`${word} unsorted`]);
        } finally {
            await close();
        }
    });

    test('what was opened and closed is remembered per page', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, treeIndex(word));
            const sidebar = await openSidebar(context, extensionId);
            const work = pageNode(sidebar, `${word} Work`);
            const home = pageNode(sidebar, `${word} Home`);
            await groupNode(work, 'Infra').locator('summary').click();
            await home.locator(':scope > summary').click();
            await expect.poll(() => serviceWorker.evaluate(async () => (
                await chrome.storage.local.get('sidebarCollapsed')).sidebarCollapsed))
                .toEqual({ 'c:2::infra': false, 'p:1': true });

            await sidebar.reload();
            await expect(home).not.toHaveAttribute('open', /.*/);
            await expect(work).toHaveAttribute('open', '');
            await expect(groupNode(work, 'Infra').locator('.side-name')).toHaveText([`${word} work infra`]);
            await home.locator(':scope > summary').click();
            // The same category id on the other page is its own.
            await expect(groupNode(home, 'Infra')).not.toHaveAttribute('open', /.*/);
        } finally {
            await close();
        }
    });

    test('typing shows results and Escape brings the browsing back', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, treeIndex(word));
            const sidebar = await openSidebar(context, extensionId);
            await groupNode(pageNode(sidebar, `${word} Work`), 'Apps').locator('summary').click();
            await sidebar.locator('#ext-search-input').focus();
            await sidebar.keyboard.type(`${word} apps`);
            await expect(options(sidebar).first()).toContainText(`${word} work apps`);
            await expect(sidebar.locator('#sidebar-browse')).toBeHidden();
            await sidebar.keyboard.press('Escape');
            await expect(sidebar.locator('#ext-search-list')).toBeHidden();
            await expect(sidebar.locator('#sidebar-browse .side-name')).toHaveText([`${word} work apps`]);
        } finally {
            await close();
        }
    });

    test('a row opens by keyboard here, and with Ctrl or the middle button in a new tab', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, treeIndex(word));
            const sidebar = await openSidebar(context, extensionId);
            await sidebar.evaluate(() => {
                window.opened = [];
                chrome.tabs.update = async ({ url }) => { window.opened.push(['current', url]); };
                chrome.tabs.create = async ({ url, active }) => { window.opened.push([active, url]); };
            });
            const group = groupNode(pageNode(sidebar, `${word} Work`), 'Apps');
            await group.locator('summary').focus();
            await sidebar.keyboard.press('Enter');
            const row = group.locator('.side-row');
            await expect(row).toHaveCount(1);
            await sidebar.keyboard.press('Tab');
            await expect(row).toBeFocused();
            await sidebar.keyboard.press('Enter');
            await row.click();
            await row.click({ modifiers: ['ControlOrMeta'] });
            await row.click({ button: 'middle' });
            const url = `https://${word}.example.com/work%20apps`;
            await expect.poll(() => sidebar.evaluate(() => window.opened))
                .toEqual([['current', url], ['current', url], [true, url], [false, url]]);
            await expect(row).toBeVisible();
        } finally {
            await close();
        }
    });

    test('a name with HTML in it is shown as text', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        const name = `${word} <img src=x onerror=alert(1)>`;
        try {
            await fixedIndex(serviceWorker, baseURL, {
                pages: [{ id: 1, name: `${word} <b>page</b>` }],
                categories: { '1::a': '<i>cat</i>' },
                bookmarks: [{ name, url: 'https://html.example.com/', pageId: 1, category: 'a' }],
            });
            const sidebar = await openSidebar(context, extensionId);
            await groupNode(pageNode(sidebar, word), '<i>cat</i>').locator('summary').click();
            await expect(sidebar.locator('.side-name')).toHaveText([name]);
            await expect(sidebar.locator('#sidebar-browse img, #sidebar-browse b, #sidebar-browse i')).toHaveCount(0);
        } finally {
            await close();
        }
    });

    test('a bookmark added on the server shows up on focus and leaves the place as it was', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await seed(serviceWorker, Array.from({ length: 12 }, (_, i) => `${word} ${i}`));
            const sidebar = await openSidebar(context, extensionId);
            await sidebar.setViewportSize({ width: 350, height: 240 });
            const group = sidebar.locator('details.side-group', { has: sidebar.locator('summary') })
                .filter({ hasText: 'No Category' }).first();
            await group.locator('summary').click();
            const row = group.locator('.side-row', { hasText: `${word} 8` });
            await row.focus();
            const scrolled = await sidebar.locator('#sidebar-browse').evaluate((el) => el.scrollTop);
            expect(scrolled).toBeGreaterThan(0);

            // Nothing changed: the same nodes stay.
            await sidebar.evaluate(() => { document.activeElement.dataset.probe = 'same'; });
            const check = () => sidebar.waitForEvent('console', (m) => m.text() === 'sidebar refreshed');
            await sidebar.evaluate(() => window.addEventListener('nextdash:refreshed', () => console.log('sidebar refreshed')));
            let done = check();
            await sidebar.evaluate(() => window.dispatchEvent(new Event('focus')));
            await done;
            await expect(sidebar.locator('[data-probe="same"]')).toBeFocused();

            // Behind the extension's back, so only the focus can bring it in.
            const added = await serviceWorker.evaluate(async ([name, url]) => {
                const { serverUrl } = await chrome.storage.sync.get('serverUrl');
                return (await postAddBookmark(serverUrl, 1, name, url, '', '', [], {})).ok;
            }, [`${word} late`, `https://${word}.example.com/late`]);
            expect(added).toBe(true);
            await expect(group.locator('.side-row', { hasText: `${word} late` })).toHaveCount(0);
            done = check();
            await sidebar.evaluate(() => window.dispatchEvent(new Event('focus')));
            await done;
            await expect(group.locator('.side-row', { hasText: `${word} late` })).toHaveCount(1);
            await expect(group).toHaveAttribute('open', '');
            await expect(row).toBeFocused();
            expect(await sidebar.locator('#sidebar-browse').evaluate((el) => el.scrollTop)).toBe(scrolled);
        } finally {
            await close();
        }
    });

    test('it refreshes every minute while it is visible', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, treeIndex(word));
            const sidebar = await context.newPage();
            await sidebar.clock.install();
            await sidebar.goto(`chrome-extension://${extensionId}/sidebar.html`);
            await expect(sidebar.locator('.side-page')).toHaveCount(3);
            await sidebar.evaluate(() => {
                window.checks = 0;
                window.addEventListener('nextdash:refreshed', () => { window.checks += 1; });
            });
            await sidebar.clock.runFor(61_000);
            await expect.poll(() => sidebar.evaluate(() => window.checks)).toBeGreaterThan(0);
        } finally {
            await close();
        }
    });

    test('offline with an empty field says so, above the tree', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, treeIndex(word));
            const sidebar = await openSidebar(context, extensionId);
            await expect(sidebar.locator('#ext-search-status')).toContainText('Offline, last updated');
            await expect(sidebar.locator('.side-page')).toHaveCount(3);
        } finally {
            await close();
        }
    });

    test('with no server set the Settings button opens the popup settings in a tab', async () => {
        const { context, close, extensionId } = await launchExtension();
        try {
            const sidebar = await openSidebar(context, extensionId);
            await expect(sidebar.locator('#ext-search-status')).toContainText('Enter your nextDash URL first');
            const opened = context.waitForEvent('page');
            await sidebar.locator('#ext-search-status button').click();
            await expect.poll(async () => (await opened).url())
                .toBe(`chrome-extension://${extensionId}/popup.html#settings`);
        } finally {
            await close();
        }
    });

    test('5,000 bookmarks draw no rows until a category is opened', async ({ baseURL }) => {
        const { context, close, serviceWorker, extensionId } = await launchConfigured(baseURL);
        const word = newWord();
        try {
            await fixedIndex(serviceWorker, baseURL, {
                pages: [{ id: 1, name: `${word} Big` }],
                categories: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`1::c${i}`, `Cat ${i}`])),
                bookmarks: Array.from({ length: 5000 }, (_, i) => ({
                    name: `${word} ${i}`, url: `https://big.example.com/${i}`, pageId: 1, category: `c${i % 10}`,
                })),
            });
            const sidebar = await openSidebar(context, extensionId);
            await expect(sidebar.locator('.side-group')).toHaveCount(10);
            await expect(sidebar.locator('.side-row')).toHaveCount(0);
            await groupNode(pageNode(sidebar, word), 'Cat 3').locator('summary').click();
            await expect(sidebar.locator('.side-row')).toHaveCount(500);
        } finally {
            await close();
        }
    });
});
