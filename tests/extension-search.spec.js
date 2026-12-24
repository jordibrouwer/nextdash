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
