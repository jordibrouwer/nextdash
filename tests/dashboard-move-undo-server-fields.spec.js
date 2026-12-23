// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays } = require('./e2e-helpers');

/**
 * Network checks and reminders are the server's: a row keeps them through a
 * move or a delete undo only when the dashboard tells the server which stored
 * row it means. And editing a bookmark from another page leaves it there.
 */

const STAMP = Date.now();

async function openDashboard(page, path = '/') {
    await page.setViewportSize({ width: 1500, height: 950 });
    await markWhatsNewSeen(page);
    await page.goto(path);
    if (path !== '/') await page.reload();
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
}

/** A second page, and on either page bookmarks with a net check and a reminder. */
async function seed(page, rows) {
    return page.evaluate(async (rows) => {
        const d = window.dashboardInstance;
        const call = async (url, method, body) => {
            const res = await nextDashFetch(url, {
                method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            });
            if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
            return res.json().catch(() => ({}));
        };
        const list = await (await fetch('/api/pages')).json();
        let other = list.find((p) => p.name === 'Server fields other');
        if (!other) {
            other = { id: Math.max(...list.filter((p) => p.id < 999999).map((p) => p.id)) + 1, name: 'Server fields other' };
            await call('/api/pages', 'POST', [...list, other]);
        }
        const here = Number(d.currentPageId);
        await call(`/api/categories?page=${other.id}`, 'POST', [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }]);
        for (const row of rows) {
            const pageId = row.other ? Number(other.id) : here;
            await call('/api/bookmarks/add', 'POST', {
                page: pageId,
                bookmark: { name: row.name, url: row.url, category: row.category || '', tags: row.tags || [] },
            });
            await call('/api/net/checks', 'PUT', { pageId, url: row.url, checks: [{ type: 'tcp', port: 443, enabled: false }] });
            await call('/api/bookmarks', 'PATCH', {
                page: pageId, updates: [{ url: row.url, fields: { remindAt: Date.now() + 86_400_000 } }],
            });
        }
        return { here, other: Number(other.id) };
    }, rows);
}

const read = (page, pageId) => page.evaluate(
    async (id) => (await (await fetch(`/api/bookmarks?page=${id}`, { cache: 'no-store' })).json()), pageId);

/** The stored row has its check and its reminder still. */
async function expectKept(page, pageId, url) {
    await expect.poll(async () => {
        const row = (await read(page, pageId)).find((b) => b.url === url);
        return row ? { checks: (row.checks || []).map((c) => c.type), reminded: Number(row.remindAt) > 0 } : null;
    }, { timeout: 10_000 }).toEqual({ checks: ['tcp'], reminded: true });
}

const rowOf = (page, name) => page.locator('.bookmark-link', { hasText: name }).first();
const undo = (page) => page.locator('#app-notification').getByRole('button', { name: 'Undo' });

async function menu(page, name, action) {
    await rowOf(page, name).click({ button: 'right' });
    await page.locator(`#bookmark-context-menu [data-action="${action}"]`).click();
}

async function selectRows(page, names) {
    await page.evaluate((wanted) => {
        const rows = [...document.querySelectorAll('.bookmark-link[data-bookmark-index]')];
        wanted.forEach((name) => {
            window.dashboardInstance.multiSelect.toggleRow(rows.find((r) => r.textContent.includes(name)));
        });
    }, names);
}

const pair = (tag) => ['A', 'B'].map((x) => ({
    name: `${tag} ${x} ${STAMP}`, url: `https://${tag}-${x.toLowerCase()}-${STAMP}.example.com/`,
}));

test.describe('network checks and reminders', () => {
    test('survive a move to another page from the row menu', async ({ page }) => {
        const [row] = pair('menumove');
        await openDashboard(page);
        const ids = await seed(page, [row]);
        await openDashboard(page);

        await menu(page, row.name, 'move');
        await page.locator(`#move-popover .move-popover-item[data-type="page"][data-id="${ids.other}"]`).click();

        await expectKept(page, ids.other, row.url);
    });

    test('survive a bulk move and its undo', async ({ page }) => {
        const rows = pair('bulkmove');
        await openDashboard(page);
        const ids = await seed(page, rows);
        await openDashboard(page);

        await selectRows(page, rows.map((r) => r.name));
        await menu(page, rows[0].name, 'multi-move');
        await page.locator(`#move-popover .move-popover-item[data-type="page"][data-id="${ids.other}"]`).click();
        for (const row of rows) await expectKept(page, ids.other, row.url);

        await undo(page).click();
        for (const row of rows) await expectKept(page, ids.here, row.url);
    });

    test('come back with the undo of a delete, in the same place', async ({ page }) => {
        const rows = pair('delete');
        await openDashboard(page);
        const ids = await seed(page, rows);
        await openDashboard(page);
        const before = (await read(page, ids.here)).map((b) => b.url);

        await menu(page, rows[0].name, 'delete');
        await page.locator('#delete-popover [data-action="confirm"]').click();
        await expect.poll(async () => (await read(page, ids.here)).map((b) => b.url)).not.toContain(rows[0].url);
        await undo(page).click();

        await expectKept(page, ids.here, rows[0].url);
        expect((await read(page, ids.here)).map((b) => b.url)).toEqual(before);
        await expect.poll(() => page.evaluate(async (url) => ((await window.DashboardTrash.list()).items || [])
            .filter((i) => i.bookmark?.url === url).length, rows[0].url)).toBe(0);
    });

    test('come back with the undo of a selection delete', async ({ page }) => {
        const rows = pair('bulkdelete');
        await openDashboard(page);
        const ids = await seed(page, rows);
        await openDashboard(page);
        const before = (await read(page, ids.here)).map((b) => b.url);

        await selectRows(page, rows.map((r) => r.name));
        await menu(page, rows[0].name, 'multi-delete');
        await page.locator('#app-modal .modal-button', { hasText: 'Delete' }).click();
        await expect.poll(async () => (await read(page, ids.here)).map((b) => b.url)).not.toContain(rows[0].url);
        await undo(page).click();

        for (const row of rows) await expectKept(page, ids.here, row.url);
        expect((await read(page, ids.here)).map((b) => b.url)).toEqual(before);
    });
});

test.describe('editing a bookmark that lives on another page', () => {
    for (const [label, category] of [['its category', 'second'], ['having none', '']]) {
        test(`leaves it on that page, ${label} kept`, async ({ page }) => {
            const tag = `editfar${category || 'none'}${STAMP}`;
            const row = { name: `Far ${tag}`, url: `https://${tag}.example.com/`, other: true, category, tags: [tag] };
            await openDashboard(page);
            const ids = await seed(page, [row]);
            await openDashboard(page, `/#tag/${tag}`);

            await page.locator('#dashboard-layout .tag-view-row', { hasText: row.name })
                .click({ button: 'right' });
            await page.locator('#bookmark-context-menu [data-action="edit"]').click();
            const form = page.locator('#bookmark-form-modal.show');
            await expect(form).toBeVisible();
            // The page's own categories have arrived.
            await expect(form.locator('select option[value="second"]')).toHaveCount(1);
            await form.locator('[data-field="note"]').first().fill('edited');
            await page.keyboard.press('ControlOrMeta+Enter');
            if (!category) await page.getByRole('button', { name: 'Save without' }).click();

            await expect.poll(async () => (await read(page, ids.other)).find((b) => b.url === row.url)?.note,
                { timeout: 10_000 }).toBe('edited');
            const stored = (await read(page, ids.other)).find((b) => b.url === row.url);
            expect(stored.category || '').toBe(category);
        });
    }
});
