// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, answerNoCategory,
    markInboxTutorialSeen, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * Small celebrations: inbox zero, everything green again, bookmark milestones.
 *
 * Inbox zero goes through the real keys: the row is selected in the Inbox and
 * `d` removes it. The toast is spied on at dashboard.showNotification, which is
 * what the celebration calls; the removal's own "Removed from Inbox" toast has
 * the screen for eight seconds first, so what appears on screen is awaited
 * separately from what was asked for.
 */

async function setMode(page, mode) {
    await page.request.post('/api/settings', { data: { celebrations: mode }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
}

async function open(page, mode) {
    if (mode) await setMode(page, mode);
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await markInboxTutorialSeen(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await page.evaluate(async () => {
        const d = window.dashboardInstance;
        d.settings.inboxEnabled = true;
        // Everything the dashboard says, kept, so a spec can say what it never said.
        window.__said = [];
        const orig = d.showNotification.bind(d);
        d.showNotification = (message, ...rest) => { window.__said.push(String(message)); return orig(message, ...rest); };
        // Empty to begin with: the server is shared across this file.
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const list = await (await fetch('/api/inbox', { cache: 'no-store' })).json();
        for (const item of list.items || []) await api(`/api/inbox?id=${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        await d.inbox.loadItems();
        await d.inbox.refreshBadge();
    });
}

/** One link in the Inbox, read by the page, and the view open on it. */
async function seedAndOpen(page) {
    const url = `https://celebrate-${Date.now()}-${Math.floor(Math.random() * 1e6)}.example.com`;
    const id = await page.evaluate(async (u) => {
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const res = await api('/api/inbox', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: u, title: 'Celebrate probe' }),
        });
        const body = await res.json();
        await window.dashboardInstance.inbox.refreshBadge();
        return body?.item?.id || '';
    }, url);
    expect(id).toBeTruthy();
    await page.locator('#page-nav-inbox-btn').click();
    await page.waitForSelector(`.inbox-item[data-inbox-id="${id}"]`, { timeout: 10_000 });
    return id;
}

/** Select the row the way a person does, then remove it with the key. */
async function removeWithKey(page, id) {
    await page.locator(`.inbox-item[data-inbox-id="${id}"]`).click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('d');
    await expect.poll(() => page.evaluate((i) => !window.dashboardInstance.inbox.items.some((x) => x.id === i), id)).toBe(true);
}

// What a live ping does before the poll: forget the shared health read, so the
// next one reaches the (mocked) server instead of the few seconds it is kept.
const pollHealth = (page) => page.evaluate(() => {
    window.nextDashFetchShared?.invalidate?.(window.nextDashFetchShared.HEALTH_READS);
    return window.dashboardInstance.visual.updateHealthBadge();
});

/** The form asks about an empty category once; answer it when it does. */
const answerNoCategoryIfAsked = (page) => answerNoCategory(page);

const said = (page, text) => page.evaluate((t) => window.__said.some((m) => m.includes(t)), text);

test.describe('small celebrations', () => {
    test('inbox zero shows a message with the twinkle, once a day', async ({ page }) => {
        test.setTimeout(60_000);
        await open(page, 'quiet');
        let id = await seedAndOpen(page);
        await removeWithKey(page, id);
        // It waits for the "Removed from Inbox" notice with Undo (eight seconds) to go.
        await expect.poll(() => said(page, 'Inbox zero. Nicely done.'), { timeout: 20_000 }).toBe(true);
        // It queues behind "Removed from Inbox" (eight seconds), so wait for it on screen.
        const host = page.locator('#app-notification');
        await expect(host).toContainText('Inbox zero. Nicely done.', { timeout: 20_000 });
        await expect(host.locator('.config-new-features-panel-star')).toHaveCount(8);

        // The same day, a second time: nothing is said.
        await page.evaluate(() => { window.__said = []; });
        id = await seedAndOpen(page);
        await removeWithKey(page, id);
        await expect(page.locator('#app-notification.show.has-action')).toHaveCount(0, { timeout: 20_000 });
        // Nothing must be said: a sleep, because the check is that nothing happens.
        await page.waitForTimeout(1000);
        expect(await said(page, 'Inbox zero')).toBe(false);
    });

    test('Undo on the last Inbox item takes the celebration back', async ({ page }) => {
        test.setTimeout(60_000);
        await open(page, 'quiet');
        const id = await seedAndOpen(page);
        await removeWithKey(page, id);
        const undo = page.locator('#app-notification.show.has-action .app-notification-action:not([hidden])').first();
        await expect(undo).toBeVisible({ timeout: 5000 });
        await undo.click();
        await expect.poll(() => page.evaluate((i) => window.dashboardInstance.inbox.items.some((x) => x.id === i), id)).toBe(true);
        // Once the Undo notice has gone, when a celebration would have come:
        // still nothing said, and the day is not used up.
        await expect(page.locator('#app-notification.show.has-action')).toHaveCount(0, { timeout: 20_000 });
        // Nothing must be said: a sleep, because the check is that nothing happens.
        await page.waitForTimeout(1000);
        expect(await said(page, 'Inbox zero')).toBe(false);
        expect(await page.evaluate(() => localStorage.getItem('nextdash:celebrate:inbox'))).toBeNull();
    });

    test('an Inbox that is already empty on load says nothing', async ({ page }) => {
        await open(page, 'quiet');
        await page.reload();
        await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
        // Nothing must appear: a sleep, because the check is that nothing happens.
        await page.waitForTimeout(1500);
        await expect(page.locator('#app-notification .config-new-features-panel-star')).toHaveCount(0);
    });

    test('confetti, picked in Config, draws a canvas that goes away again', async ({ page }) => {
        test.setTimeout(60_000);
        await open(page, 'quiet');
        await page.evaluate(() => { location.hash = '#config/behavior/notices'; });
        const field = page.locator('[data-behavior-field="celebrations"]');
        await expect(field).toBeVisible({ timeout: 10_000 });
        await expect(field).toHaveValue('quiet');
        await field.selectOption('confetti');
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.settings.celebrations)).toBe('confetti');
        await page.evaluate(() => { location.hash = ''; });
        await page.waitForSelector('#dashboard-layout');

        const id = await seedAndOpen(page);
        const canvas = page.locator('canvas[data-celebrate-confetti]');
        await removeWithKey(page, id);
        // After the Undo notice of the removal has gone (eight seconds).
        await expect(canvas).toBeAttached({ timeout: 20_000 });
        await expect(canvas).toHaveCount(0, { timeout: 5000 });
        expect(await said(page, 'Inbox zero')).toBe(true);
    });

    test('reduced motion keeps the message and drops the confetti', async ({ page }) => {
        test.setTimeout(60_000);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await open(page, 'confetti');
        const id = await seedAndOpen(page);
        await page.evaluate(() => {
            window.__canvasSeen = false;
            new MutationObserver(() => { if (document.querySelector('canvas[data-celebrate-confetti]')) window.__canvasSeen = true; })
                .observe(document.body, { childList: true });
        });
        await removeWithKey(page, id);
        await expect.poll(() => said(page, 'Inbox zero'), { timeout: 20_000 }).toBe(true);
        // No confetti may be drawn: a sleep, because the check is that nothing happens.
        await page.waitForTimeout(1500);
        expect(await page.evaluate(() => window.__canvasSeen)).toBe(false);
    });

    test('off says nothing at all', async ({ page }) => {
        test.setTimeout(60_000);
        await open(page, 'off');
        const id = await seedAndOpen(page);
        await removeWithKey(page, id);
        // Past the Undo notice, when a celebration would have come.
        await expect(page.locator('#app-notification.show.has-action')).toHaveCount(0, { timeout: 20_000 });
        // Nothing must be said: a sleep, because the check is that nothing happens.
        await page.waitForTimeout(1000);
        expect(await said(page, 'Inbox zero')).toBe(false);
        await expect(page.locator('canvas[data-celebrate-confetti]')).toHaveCount(0);
    });

    test('a server without the setting reads as quiet', async ({ page }) => {
        await page.request.post('/api/settings', { data: { celebrations: '' }, headers: { 'X-NextDash-Token': WRITE_TOKEN } });
        const res = await page.request.get('/api/settings');
        expect((await res.json()).celebrations).toBe('quiet');
    });

    test('everything green again is said once the outage ends, never on first load', async ({ page }) => {
        test.setTimeout(60_000);
        let down = 0;
        await page.route('**/api/bookmark-health*', async (route) => {
            const response = await route.fetch();
            const data = await response.json();
            data.summary = { ...(data.summary || {}), monitorDownCount: down };
            await route.fulfill({ response, json: data });
        });
        await open(page, 'quiet');
        // First load with everything up: nothing.
        await pollHealth(page);
        expect(await said(page, 'back up')).toBe(false);

        down = 2;
        await pollHealth(page);
        expect(await said(page, 'back up')).toBe(false);

        down = 0;
        await pollHealth(page);
        await expect.poll(() => said(page, 'Everything is back up.')).toBe(true);
        await expect(page.locator('#app-notification')).toContainText('Everything is back up.', { timeout: 10_000 });

        // Still up on the next poll: it does not say it again.
        await page.evaluate(() => { window.__said = []; });
        await pollHealth(page);
        expect(await said(page, 'back up')).toBe(false);
    });

    test('a down bookmark that is deleted is not a recovery', async ({ page }) => {
        test.setTimeout(60_000);
        let summary = { monitorDownCount: 1, monitoredCount: 3 };
        await page.route('**/api/bookmark-health*', async (route) => {
            const response = await route.fetch();
            const data = await response.json();
            data.summary = { ...(data.summary || {}), ...summary };
            await route.fulfill({ response, json: data });
        });
        await open(page, 'quiet');
        await pollHealth(page);
        summary = { monitorDownCount: 0, monitoredCount: 2 };
        await pollHealth(page);
        expect(await said(page, 'back up')).toBe(false);

        // The next real outage is still celebrated when it ends.
        summary = { monitorDownCount: 1, monitoredCount: 2 };
        await pollHealth(page);
        summary = { monitorDownCount: 0, monitoredCount: 2 };
        await pollHealth(page);
        await expect.poll(() => said(page, 'Everything is back up.')).toBe(true);
    });

    // Seeding a hundred bookmarks through the UI is slow; the hook in
    // loadAllBookmarks only passes the count on, so the trigger is driven directly.
    test('a milestone is said once ever, and a big import says only the highest', async ({ page }) => {
        await open(page, 'quiet');
        await page.evaluate(() => ['100', '250', '500', '1000'].forEach((m) => window.DiscoverabilityState.resetSettingPromoSeen(`celebrate-bookmarks-${m}`, { persist: false })));
        const count = (n) => page.evaluate((x) => window.Celebrate.bookmarkCount(x), n);
        await count(99);
        await count(100);
        await expect.poll(() => said(page, '100 bookmarks!')).toBe(true);
        await page.evaluate(() => { window.__said = []; });
        await count(99);
        await count(101);
        expect(await page.evaluate(() => window.__said.length)).toBe(0);
        // An import from 101 to 600 passes 250 and 500 at once.
        await count(600);
        await expect.poll(() => said(page, '500 bookmarks!')).toBe(true);
        expect(await said(page, '250 bookmarks!')).toBe(false);
        await page.evaluate(() => ['100', '250', '500', '1000'].forEach((m) => window.DiscoverabilityState.resetSettingPromoSeen(`celebrate-bookmarks-${m}`, { persist: false })));
    });
});

test.describe('celebrations through the real paths', () => {
    const HEADERS = { 'X-NextDash-Token': WRITE_TOKEN, 'Content-Type': 'application/json' };
    const FILLER = 'celebrate-filler-';

    /** Non-example bookmarks over every page, as loadAllBookmarks counts them. */
    async function countAll(request) {
        const rows = await (await request.get('/api/bookmarks?all=true')).json();
        return rows.filter((b) => b.example !== true).length;
    }

    async function dropFiller(request) {
        const rows = await (await request.get('/api/bookmarks?page=1')).json();
        const kept = rows.filter((b) => !String(b.url).includes(FILLER));
        if (kept.length !== rows.length) await request.post('/api/bookmarks?page=1', { headers: HEADERS, data: kept });
    }

    test('the hundredth bookmark, added in the Add bookmark form, says "100 bookmarks!"', async ({ page }) => {
        test.setTimeout(60_000);
        try {
            // One save carries the filler: the count is 99 before the form is used.
            await dropFiller(page.request);
            const have = await countAll(page.request);
            expect(have, 'the shared data already holds 100 or more').toBeLessThan(100);
            const rows = await (await page.request.get('/api/bookmarks?page=1')).json();
            const filler = Array.from({ length: 99 - have }, (_, i) => ({
                name: `Filler ${i}`, url: `https://${FILLER}${i}.example/`, shortcut: '', category: '', openCount: 0, createdAt: Date.now(),
            }));
            const saved = await page.request.post('/api/bookmarks?page=1', { headers: HEADERS, data: [...rows, ...filler] });
            expect(saved.ok()).toBeTruthy();
            expect(await countAll(page.request)).toBe(99);

            await open(page, 'quiet');
            await page.evaluate(() => ['100', '250', '500', '1000'].forEach((m) => window.DiscoverabilityState.resetSettingPromoSeen(`celebrate-bookmarks-${m}`, { persist: false })));
            await page.evaluate(() => { window.__said = []; });

            // The form, as a person fills it in.
            await page.evaluate(async () => {
                const d = window.dashboardInstance;
                if (d.quickAddWidget?.open) { await d.quickAddWidget.open(); return; }
                await window.SearchLoader?.ensureReady?.();
                d.searchComponent?.commandsComponent?.newCommandHandler?.openModal();
            });
            await expect(page.locator('#bookmark-form-modal')).toHaveClass(/show/);
            const form = page.locator('#bookmark-form-modal .bookmark-inline-form');
            await form.locator('input[type="url"]').fill(`https://${FILLER}hundredth.example/`);
            await form.locator('[data-field="name"]').fill('The hundredth');
            await page.locator('#bookmark-form-modal .bookmark-inline-save').click();
            await answerNoCategoryIfAsked(page);
            await expect.poll(() => countAll(page.request), { timeout: 10_000 }).toBe(100);

            await expect.poll(() => said(page, '100 bookmarks!'), { timeout: 15_000 }).toBe(true);
        } finally {
            await dropFiller(page.request);
            await page.evaluate(() => ['100', '250', '500', '1000'].forEach((m) => window.DiscoverabilityState?.resetSettingPromoSeen?.(`celebrate-bookmarks-${m}`))).catch(() => {});
        }
    });

    // A question, not a verdict: what the dashboard does when the Inbox is emptied
    // on another device and this one is open. The server-side delete is the other
    // device; the page's own refresh is what reads the list again.
    test('an Inbox emptied from another device: what the open dashboard says (documents current behaviour)', async ({ page }) => {
        test.setTimeout(60_000);
        await open(page, 'quiet');
        const id = await page.evaluate(async () => {
            const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const res = await api('/api/inbox', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: `https://celebrate-remote-${Date.now()}.example.com`, title: 'Remote probe' }),
            });
            const body = await res.json();
            await window.dashboardInstance.inbox.refreshBadge();
            return body?.item?.id || '';
        });
        expect(id).toBeTruthy();
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.inbox.activeItems().length)).toBe(1);

        // The other device removes it.
        const gone = await page.request.delete(`/api/inbox?id=${encodeURIComponent(id)}`, { headers: HEADERS });
        expect(gone.ok()).toBeTruthy();
        // Time itself: the other device's removal is polled for by the app on a timer; wait out a poll to see whether it says anything.
        await page.waitForTimeout(3000);
        const idle = await said(page, 'Inbox zero');

        // This device's own refresh: opening the Inbox reads the list again.
        await page.locator('#page-nav-inbox-btn').click();
        await expect.poll(() => page.evaluate(() => window.dashboardInstance.inbox.activeItems().length), { timeout: 10_000 }).toBe(0);
        // Nothing more may be said: a sleep, because the check is about what does not happen.
        await page.waitForTimeout(2000);
        const afterOpen = await said(page, 'Inbox zero');
        console.log(`REMOTE-INBOX-ZERO idle=${idle} afterOpeningInbox=${afterOpen}`);
        // Whatever it is, it is said at most once for the one emptying.
        expect(await page.evaluate(() => window.__said.filter((m) => m.includes('Inbox zero')).length)).toBeLessThanOrEqual(1);
    });
});
