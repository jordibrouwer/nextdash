// @ts-check
const { test, expect } = require('./fixtures');
const { mockDocker } = require('./helpers/docker-mock');

/** Containers view fixes from the sixteenth code review. */

const RAW = 'services:\n  db:\n    image: postgres:15\n';
const answer = {
    project: 'media', host: 'local', state: 'ok', self: false, control: true, writeToken: true, workingDir: '/opt/stacks/media',
    mismatch: false, map: [{ host: '/opt/stacks', container: '/stacks' }],
    suggest: { env: '', mount: '' },
    files: [{ id: 'c0', role: 'compose', hostPath: '/opt/stacks/media/compose.yml', state: 'ok', size: RAW.length, sha256: 'abcdef0123456789', writable: true, masked: [], yamlError: null, warnings: [], content: RAW }],
    pendingChange: false,
};
const bar = (page) => page.locator('[data-docker-bulk]');

async function openRows(page) {
    const state = await mockDocker(page);
    await page.goto('/#docker');
    await page.locator('[data-docker-group]').selectOption('none');
    await expect(page.locator('[data-docker-row]')).toHaveCount(4);
    return state;
}
const drawerOpen = (page) => page.evaluate(() => Boolean(window.dashboardInstance.docker.drawerOpen));

test('closing the stack panel ends its log stream', async ({ page }) => {
    await mockDocker(page, { compose: { media: answer } });
    await page.addInitScript(() => {
        window.__signals = [];
        const real = window.fetch.bind(window);
        window.fetch = (input, init) => {
            if (!/\/compose\/media\/logs\/stream/.test(String(input?.url || input))) return real(input, init);
            window.__signals.push(init?.signal);
            return Promise.resolve(new Response(new ReadableStream({ start() {} }), { status: 200 }));
        };
    });
    await page.goto('/#docker');
    await page.locator('[data-docker-group]').selectOption('project');
    await page.locator('[data-docker-stack-files="media"]').click();
    const panel = page.locator('[data-docker-stack-panel="media"]');
    await panel.locator('[data-slp-tab="logs"]').click();
    await expect.poll(() => page.evaluate(() => window.__signals.length)).toBe(1);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__signals.every((s) => s?.aborted === true))).toBe(true);
});

test('Enter on a button in the view presses it and opens no row', async ({ page }) => {
    await openRows(page);
    await page.keyboard.press('ArrowDown');
    await page.locator('[data-docker-tab="disk"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-docker-tab="disk"]')).toHaveAttribute('aria-selected', 'true');
    expect(await drawerOpen(page)).toBe(false);
    // On the Disk tab the arrows and Enter have no rows.
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('Enter');
    expect(await drawerOpen(page)).toBe(false);
});

test('a letter does nothing to a row a search hides', async ({ page }) => {
    const state = await openRows(page);
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => window.dashboardInstance.docker.selected)).toBe('bazarr');
    await page.locator('[data-docker-search], .docker-layout input[type="search"]').first().fill('sonarr');
    await expect(page.locator('[data-docker-row]')).toHaveCount(1);
    await page.evaluate(() => { document.activeElement?.blur?.(); window.dashboardInstance.docker.selected = 'bazarr'; });
    state.calls.length = 0;
    await page.keyboard.press('s');
    await page.keyboard.press('l');
    await page.waitForFunction(() => new Promise((r) => { requestAnimationFrame(() => r(true)); }));
    await expect(page.locator('.app-modal.show, #app-modal.show')).toHaveCount(0);
    expect(state.calls.filter((c) => c.startsWith('POST') || /logs/.test(c))).toEqual([]);
});

test('a tick a filter hides is not counted by the menu', async ({ page }) => {
    await openRows(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('x');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('x');
    await expect(bar(page)).toContainText('2 selected');
    const heads = () => page.evaluate(() => window.dashboardInstance.docker.checkedContainers().length);
    expect(await heads()).toBe(2);
    await page.locator('[data-docker-search], .docker-layout input[type="search"]').first().fill('bazarr');
    await expect(page.locator('[data-docker-row]')).toHaveCount(1);
    await page.locator('[data-docker-row="bazarr"]').click({ button: 'right' });
    const menu = page.locator('[role="menu"]:visible').first();
    await expect(menu).toBeVisible();
    await expect(menu).not.toContainText('2 ');
    await expect(menu).toContainText('bazarr');
});
