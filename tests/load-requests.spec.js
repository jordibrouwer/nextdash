// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * What a page load asks the server for, and how often.
 *
 * The bell looks at every source again whenever a card changes, and each
 * source read for itself: a fresh install asked for the health facts ten
 * times in its first eight seconds. The repeated reads now share one request
 * per address (nextDashFetchShared, write-api.js). The tag catalogue, the
 * largest answer on the page, is not asked for while the first start's quiet
 * holds the row that needs it, and is revalidated rather than downloaded again.
 */

const BELL_READS = [
    '/api/bookmark-health',
    '/api/digest/latest',
    '/api/reminders/due',
    '/api/discovery',
    '/api/net/checks',
    '/api/auto-backups/shrink',
];

/*
 * The kind of install, from the page's first read of the settings on.
 * firstRunInstall belongs to the server; the saves the page makes meanwhile
 * go out without quickStart, so nothing of this reaches the store.
 */
async function asInstall(page, { quiet }) {
    const nowSec = Math.floor(Date.now() / 1000);
    const install = (settings) => {
        const quickStart = { ...(settings.quickStart || {}) };
        if (quiet) Object.assign(quickStart, { choiceAt: nowSec, ownLinkAt: 0, dismissed: false });
        return { ...settings, firstRunInstall: quiet, firstRunAt: Date.now(), quickStart };
    };
    await page.route(/\/api\/settings(\?.*)?$/, async (route) => {
        const req = route.request();
        let postData;
        if (req.method() !== 'GET') {
            const body = req.postDataJSON?.();
            if (body && typeof body === 'object' && 'quickStart' in body) {
                const { quickStart, ...rest } = body; // eslint-disable-line no-unused-vars
                postData = JSON.stringify(rest);
            }
        }
        const res = await route.fetch(postData ? { postData } : undefined);
        const json = await res.json().catch(() => null);
        if (!json || typeof json !== 'object' || Array.isArray(json)) return route.fulfill({ response: res });
        // A GET answers with the settings; a save answers with them under .settings.
        if (req.method() === 'GET') return route.fulfill({ response: res, json: install(json) });
        if (json.settings) return route.fulfill({ response: res, json: { ...json, settings: install(json.settings) } });
        return route.fulfill({ response: res });
    });
}

function countReads(page) {
    const seen = [];
    page.on('request', (req) => {
        if (req.method() !== 'GET') return;
        const { pathname } = new URL(req.url());
        seen.push(pathname);
    });
    return {
        count: (prefix) => seen.filter((p) => p.startsWith(prefix)).length,
        reset: () => { seen.length = 0; },
    };
}

async function load(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true && window.NotificationBell, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

test('the bell looking again at once asks each source once', async ({ page }) => {
    await asInstall(page, { quiet: false });
    await load(page);
    // The bell's own first look, three seconds in, is over.
    await page.waitForTimeout(3500);
    const reads = countReads(page);
    await page.evaluate(async () => {
        await window.NotificationBell.refreshAll();
        await window.NotificationBell.refreshAll();
        await window.NotificationBell.refreshAll();
    });
    for (const route of BELL_READS) {
        expect(reads.count(route), route).toBeLessThanOrEqual(1);
    }
});

test('a quiet first start does not fetch the tag catalogue; the inbox still gets it', async ({ page }) => {
    await asInstall(page, { quiet: true });
    const reads = countReads(page);
    await load(page);
    expect(await page.evaluate(() => window.FirstStart.quiet())).toBe(true);
    // Past the bell's first look and the retry for rows that waited on the settings.
    await page.waitForTimeout(5000);
    expect(reads.count('/api/tags/catalogue')).toBe(0);

    // The inbox offers tags: opening it is where the catalogue is needed.
    const catalogue = page.waitForResponse((res) => res.url().endsWith('/api/tags/catalogue') && res.request().method() === 'GET');
    await page.locator('#page-nav-inbox-btn').click();
    expect((await catalogue).ok()).toBe(true);
    await expect.poll(() => page.evaluate(() => Array.isArray(window.TagCatalogue.now?.()) && window.TagCatalogue.now().length > 0)).toBe(true);
});

test('the page asks for the tag catalogue so the browser can keep it', async ({ page }) => {
    // The browser cache is off in the test browser, so what is checked is the
    // deal itself: a validator to keep the answer by, and no "no-store".
    await asInstall(page, { quiet: false });
    const answer = page.waitForResponse((res) => res.url().endsWith('/api/tags/catalogue') && res.request().method() === 'GET', { timeout: 20_000 });
    await load(page);
    void page.evaluate(() => window.TagCatalogue.load()).catch(() => {});
    const res = await answer;
    expect(res.ok()).toBe(true);
    expect(res.headers().etag).toBeTruthy();
    expect(res.headers()['cache-control']).not.toContain('no-store');
});

test('a changed tag catalogue still arrives', async ({ page }) => {
    await load(page);
    const first = await page.request.get('/api/tags/catalogue');
    const etag = first.headers().etag;
    expect(etag).toBeTruthy();
    const same = await page.request.get('/api/tags/catalogue', { headers: { 'If-None-Match': etag } });
    expect(same.status()).toBe(304);
    // A new site in the collection changes the answer: the copy the browser
    // holds no longer matches, and the new one comes in full.
    const added = await page.request.post('/api/inbox', {
        data: { url: 'https://catalogue-changed.example/' },
        headers: { 'X-NextDash-Token': WRITE_TOKEN },
    });
    expect(added.ok()).toBe(true);
    const changed = await page.request.get('/api/tags/catalogue', { headers: { 'If-None-Match': etag } });
    expect(changed.status()).toBe(200);
    expect((await changed.json()).unknown).toContain('catalogue-changed.example');
});
