// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, waitForConfigReady } = require('./e2e-helpers');

/** Fixes from the tenth code review that a wrong guess would quietly undo. */

async function load(page) {
    await markWhatsNewSeen(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
}

test.describe('scheduled checks', () => {
    /** The Config view with its checks module, and an answer per bookmark. */
    async function withChecks(page) {
        await load(page);
        await waitForConfigReady(page);
        const puts = [];
        const held = { release: () => {} };
        const wait = new Promise((r) => { held.release = () => r(undefined); });
        await page.route(/\/api\/net\//, async (route) => {
            const url = new URL(route.request().url());
            const json = (body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
            if (url.pathname.endsWith('/run')) { await wait; return json({ ok: true }); }
            if (url.pathname.endsWith('/checks')) {
                if (route.request().method() === 'PUT') {
                    const body = route.request().postDataJSON();
                    puts.push(body);
                    return json({ checks: body.checks });
                }
                const of = url.searchParams.get('url') || '';
                return json({ checks: [{ id: `c-${of}`, type: 'tcp', port: 22, enabled: true }], items: [] });
            }
            return json({});
        });
        await page.evaluate(async () => { await window.dashboardInstance.config.openConfigView?.('bookmarks'); });
        await page.waitForFunction(() => {
            const d = window.dashboardInstance;
            return typeof (d.config.instance || d.config).refreshBmNetChecks === 'function';
        });
        return { puts, held };
    }

    test('a test that ends after moving on leaves the other bookmark its checks', async ({ page }) => {
        const { puts, held } = await withChecks(page);
        const run = page.evaluate(async () => {
            const cfg = window.dashboardInstance.config.instance || window.dashboardInstance.config;
            const X = { pageId: 1, url: 'X' };
            const Y = { pageId: 1, url: 'Y' };
            await cfg.loadBmNetChecks(X);
            const btn = document.createElement('button');
            btn.setAttribute('data-net-id', 'c-X');
            const testing = cfg.runBmNetAction(X, 'retest', btn);
            await cfg.loadBmNetChecks(Y);
            window.__movedOn = true;
            await testing;
            const mute = document.createElement('button');
            mute.setAttribute('data-net-id', 'c-Y');
            await cfg.runBmNetAction(Y, 'mute', mute);
            return cfg._bmNet.key;
        });
        await page.waitForFunction(() => window.__movedOn === true);
        held.release();
        expect(await run).toContain('Y');
        expect(puts).toHaveLength(1);
        expect(puts[0].checks.map((c) => [c.id, c.muted])).toEqual([['c-Y', true]]);
    });

    test('a list that was never read cannot be saved', async ({ page }) => {
        const { puts } = await withChecks(page);
        await page.evaluate(async () => {
            const cfg = window.dashboardInstance.config.instance || window.dashboardInstance.config;
            await cfg.runBmNetAction({ pageId: 1, url: 'Z' }, 'mute', document.createElement('button'));
        });
        expect(puts).toEqual([]);
    });
});

test('a refused tag with an accent is kept as it was written', async ({ page }) => {
    await load(page);
    const list = await page.evaluate(async () => {
        const d = window.dashboardInstance;
        d.settings.dismissedTagSuggestions = ['b.nl|café'];
        const bytes = (text) => String.fromCharCode(...new TextEncoder().encode(text));
        const real = window.fetch;
        window.fetch = async () => new Response('[]', { headers: {
            'X-NextDash-Refused-Tags': bytes('site.nl|muziekcafé'), 'X-NextDash-Wanted-Tags': bytes('b.nl|café') } });
        try {
            await window.nextDashFetch('/api/bookmarks?page=1', { method: 'POST', body: '[]' });
        } finally {
            window.fetch = real;
        }
        return d.settings.dismissedTagSuggestions;
    });
    expect(list).toEqual(['site.nl|muziekcafé']);
});

test.describe('notifications', () => {
    test('a grouped message leaves the toast on screen alone', async ({ page }) => {
        await load(page);
        const text = await page.evaluate(() => {
            const N = window.AppNotification;
            N.hide();
            N._busy = false;
            N.show('Deleted Router', 'success', { onAction: () => {}, actionLabel: 'Undo' });
            N.showGrouped('k', (n) => `Pinned ${n}`);
            N.showGrouped('k', (n) => `Pinned ${n}`);
            return document.querySelector('#app-notification').textContent;
        });
        expect(text).toContain('Deleted Router');
    });

    test('a message that takes the slot between two toasts stays', async ({ page }) => {
        await load(page);
        await page.evaluate(() => {
            const N = window.AppNotification;
            N.hide();
            N._busy = false;
            N.show('one');
            N.show('two');
            N._advance();
            N.show('Could not save', 'error', { replace: true });
        });
        // Fixed wait, a negative check: the older toast came a quarter of a second later.
        await page.waitForTimeout(600);
        await expect(page.locator('#app-notification')).toContainText('Could not save');
    });
});

test("What's New opening by itself leaves an open dialog alone", async ({ page }) => {
    await load(page);
    const text = await page.evaluate(async () => {
        await window.ensureWhatsNewLoaded();
        // An update: the release on screen was not read yet.
        window.DiscoverabilityState.getLastWhatsNewRelease = () => 'v0.0.1';
        window.AppModal.show({ title: 'Mine', htmlMessage: '<p>mine</p>' });
        const modal = document.getElementById('app-modal');
        await window.openWhatsNewModal({ ifBlockingModalOpen: () => modal.classList.contains('show') });
        return modal.classList.contains('show') ? modal.textContent : 'closed';
    });
    expect(text).toContain('mine');
});
