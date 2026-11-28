// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen } = require('./e2e-helpers');

/**
 * nextDashFetchShared: one request for the same GET asked twice at once, but
 * never an answer that started before a write of ours.
 */
test('callers at the same moment share a request; a write in between splits them', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => typeof window.nextDashFetchShared === 'function');

    let hits = 0;
    await page.route('**/api/shared-probe', async (route) => {
        if (route.request().method() === 'GET') {
            hits += 1;
            const n = hits;
            await new Promise((r) => setTimeout(r, 200));
            return route.fulfill({ json: { n } });
        }
        return route.fulfill({ json: { ok: true } });
    });

    const together = await page.evaluate(async () => {
        const [a, b] = await Promise.all([
            window.nextDashFetchShared('/api/shared-probe', { cache: 'no-store' }).then((r) => r.json()),
            window.nextDashFetchShared('/api/shared-probe', { cache: 'no-store' }).then((r) => r.json()),
        ]);
        return [a.n, b.n];
    });
    expect(together[0]).toBe(together[1]);
    expect(hits).toBe(1);

    hits = 0;
    const split = await page.evaluate(async () => {
        const first = window.nextDashFetchShared('/api/shared-probe', { cache: 'no-store' }).then((r) => r.json());
        await window.nextDashFetch('/api/shared-probe', { method: 'POST', body: '{}' });
        const second = window.nextDashFetchShared('/api/shared-probe', { cache: 'no-store' }).then((r) => r.json());
        const fresh = window.nextDashFetchShared('/api/shared-probe', { cache: 'no-store', fresh: true }).then((r) => r.json());
        return (await Promise.all([first, second, fresh])).map((x) => x.n);
    });
    // Three requests: the one before the write, the one after it, and the fresh one.
    expect(new Set(split).size).toBe(3);
    expect(hits).toBe(3);
});

async function ready(page) {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForFunction(() => typeof window.nextDashFetchShared === 'function');
}

test('an answer just given is reused; any write makes the next read ask again', async ({ page }) => {
    await ready(page);
    let hits = 0;
    let value = 'before';
    await page.route('**/api/shared-probe', (route) => {
        if (route.request().method() === 'GET') {
            hits += 1;
            return route.fulfill({ json: { value, n: hits } });
        }
        value = 'after';
        return route.fulfill({ json: { ok: true } });
    });
    const read = () => page.evaluate(() => window.nextDashFetchShared('/api/shared-probe', { cache: 'no-store' }).then((r) => r.json()));

    const a = await read();
    const b = await read();
    // One request, and each caller read a body of its own.
    expect(hits).toBe(1);
    expect(b).toEqual(a);

    // A write sent with plain fetch, not nextDashFetch, counts as well.
    await page.evaluate(() => fetch('/api/shared-probe', { method: 'POST', body: '{}' }));
    const c = await read();
    expect(hits).toBe(2);
    expect(c.value).toBe('after');
});

test('an error is not kept, and the data revision is always asked for', async ({ page }) => {
    await ready(page);
    let hits = 0;
    await page.route('**/api/shared-probe', (route) => {
        hits += 1;
        return hits === 1 ? route.fulfill({ status: 500, body: 'no' }) : route.fulfill({ json: { ok: true } });
    });
    const status = () => page.evaluate(() => window.nextDashFetchShared('/api/shared-probe').then((r) => r.status));
    expect(await status()).toBe(500);
    expect(await status()).toBe(200);
    expect(hits).toBe(2);

    let revisions = 0;
    await page.route('**/api/data-revision', (route) => {
        revisions += 1;
        return route.fulfill({ json: { revision: String(revisions) } });
    });
    const rev = () => page.evaluate(() => window.nextDashFetchShared('/api/data-revision', { cache: 'no-store' }).then((r) => r.json()));
    const r1 = await rev();
    const r2 = await rev();
    // The poll that finds changes made elsewhere sees each one.
    expect(r2.revision).not.toBe(r1.revision);
});

test('a moved data revision drops what was kept', async ({ page }) => {
    await ready(page);
    let hits = 0;
    let revision = 'one';
    await page.route('**/api/shared-probe', (route) => { hits += 1; return route.fulfill({ json: { n: hits } }); });
    await page.route('**/api/data-revision', (route) => route.fulfill({ json: { revision } }));
    const probe = () => page.evaluate(() => window.nextDashFetchShared('/api/shared-probe').then((r) => r.json()));
    const rev = () => page.evaluate(() => window.nextDashFetchShared('/api/data-revision').then((r) => r.json()));
    await rev();
    await probe();
    await probe();
    expect(hits).toBe(1);
    // Another device changed something: the next read is a new one.
    revision = 'two';
    await rev();
    // The new revision is read from the answer a moment after it arrives.
    await expect.poll(async () => { await probe(); return hits; }).toBe(2);
});
