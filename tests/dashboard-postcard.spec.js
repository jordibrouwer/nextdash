// @ts-check
const { test, expect } = require('./fixtures');
const {
    markWhatsNewSeen,
    dismissBlockingOverlays,
    dismissOnboardingIfPresent,
    WRITE_TOKEN,
} = require('./e2e-helpers');

/**
 * The dashboard postcard: the page as a picture to share, with the private
 * things hidden. Two parts: the redaction module on a fixture (it is the part
 * that protects people, so its rules are pinned one switch at a time), and the
 * way a reader uses it -- the page menu, the window, Save PNG.
 */

const stamp = Date.now();
const HEADERS = { 'X-NextDash-Token': WRITE_TOKEN, 'Content-Type': 'application/json' };
const HOST = 'nas.home.lan';
const IP = '192.168.1.20';
const NAME = `NAS ${IP}`;
const URL_ = `http://${HOST}:5000/admin`;
const CAT = 'postcard-zone';

async function openDashboard(page) {
    await page.setViewportSize({ width: 1400, height: 900 });
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('#dashboard-layout', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    await page.waitForFunction(() => window.dashboardInstance?._bookmarksReady === true, null, { timeout: 20_000 });
}

async function seed(request) {
    const cats = await (await request.get('/api/categories?page=1')).json();
    await request.post('/api/categories?page=1', {
        headers: HEADERS,
        data: [...cats.filter((c) => c.id !== CAT), { id: CAT, name: 'Postcard Zone', icon: '' }],
    });
    const existing = (await (await request.get('/api/bookmarks?page=1')).json()).filter((b) => b.url !== URL_);
    const res = await request.post('/api/bookmarks?page=1', {
        headers: HEADERS,
        data: [...existing, { name: NAME, url: URL_, shortcut: '', category: CAT, note: 'router at 10.0.0.1', createdAt: stamp }],
    });
    expect(res.ok()).toBeTruthy();
}

// What a row, a card and two widgets hold, in the markup the grid draws.
const FIXTURE = `
<div id="postcard-fixture">
  <div class="bookmark-link" data-bookmark-url="${URL_}">
    <a class="bookmark-open" href="${URL_}" title="${URL_}" aria-label="${NAME}">
      <span class="bookmark-text">${NAME}</span>
      <span class="bookmark-featured-host">${HOST}</span>
      <span class="bookmark-note-badge" data-note-tooltip="login on 10.0.0.1"></span>
    </a>
  </div>
  <div class="dashboard-widget" data-widget-type="notes">
    <h2 class="category-title"><span class="category-title-name">Scratch</span></h2>
    <div class="category-body"><div class="dashboard-widget-body"><p>ping 172.16.0.9 later</p></div></div>
  </div>
  <div class="dashboard-widget" data-widget-type="custom">
    <h2 class="category-title"><span class="category-title-name">Weather</span></h2>
    <div class="category-body"><span>Rainfall twelve millimetres</span></div>
  </div>
  <p class="loose">Clock 12:30:45, build v1.2.3, v6 2001:db8::1</p>
</div>`;

/** Clone the live fixture, redact the clone, and report what is left in it. */
async function redact(page, options) {
    return page.evaluate(({ markup, opts }) => {
        document.getElementById('postcard-fixture')?.remove();
        const holder = document.createElement('div');
        holder.innerHTML = markup;
        document.body.appendChild(holder);
        const live = document.getElementById('postcard-fixture');
        const clone = live.cloneNode(true);
        const counts = window.ShareRedact.apply(clone, opts);
        const attrs = [...clone.querySelectorAll('*')]
            .flatMap((el) => [...el.attributes].map((a) => a.value)).join('\n');
        const out = { text: clone.textContent, attrs, counts, liveText: live.textContent, liveHtml: live.innerHTML };
        holder.remove();
        return out;
    }, { markup: FIXTURE, opts: options });
}

const ALL = { hosts: true, ips: true, notes: true, widgetText: true };

test.describe('share-redact', () => {
    test.beforeEach(async ({ page }) => {
        await openDashboard(page);
        // The module is lazy: this is what the first use of the window loads.
        await page.addScriptTag({ url: await page.evaluate(() => window.NEXTDASH_ASSETS?.['js/share-redact.js'] || '/static/js/share-redact.js') });
    });

    test('with every switch on, no address, host, note or widget text is left in text or attributes', async ({ page }) => {
        const r = await redact(page, ALL);
        const everything = `${r.text}\n${r.attrs}`;
        for (const secret of [IP, HOST, '10.0.0.1', '172.16.0.9', 'Rainfall', '2001:db8::1']) {
            expect(everything, secret).not.toContain(secret);
        }
        // The title attribute held the whole URL.
        expect(r.attrs).not.toContain('http://');
        // Titles stay; so do a clock, a version and the words around an address.
        expect(r.text).toContain('Scratch');
        expect(r.text).toContain('Weather');
        expect(r.text).toContain('12:30:45');
        expect(r.text).toContain('v1.2.3');
        expect(r.counts.hosts).toBeGreaterThan(0);
        expect(r.counts.ips).toBeGreaterThan(0);
    });

    test('addresses and hosts off: the host and the URL stay, the IP still goes', async ({ page }) => {
        const r = await redact(page, { ...ALL, hosts: false });
        expect(r.text).toContain(HOST);
        expect(r.attrs).toContain(URL_);
        expect(r.text).not.toContain(IP);
    });

    test('IP addresses off: the IP in a name stays, the host still goes', async ({ page }) => {
        const r = await redact(page, { ...ALL, ips: false, notes: false, widgetText: false });
        expect(r.text).toContain(IP);
        expect(r.text).toContain('172.16.0.9');
        expect(`${r.text}\n${r.attrs}`).not.toContain(HOST);
    });

    test('notes off keeps the note, widget text off keeps the widget', async ({ page }) => {
        const notesOff = await redact(page, { ...ALL, hosts: false, ips: false, notes: false });
        expect(notesOff.attrs).toContain('login on 10.0.0.1');
        expect(notesOff.text).not.toContain('Rainfall');
        const widgetOff = await redact(page, { ...ALL, hosts: false, ips: false, widgetText: false });
        expect(widgetOff.text).toContain('Rainfall');
        expect(widgetOff.attrs).not.toContain('login on 10.0.0.1');
    });

    test('with every switch off nothing changes', async ({ page }) => {
        const r = await redact(page, {});
        expect(r.text).toContain(IP);
        expect(r.text).toContain(HOST);
        expect(r.text).toContain('Rainfall');
        expect(r.counts).toEqual({ hosts: 0, ips: 0, notes: 0, widgetText: 0 });
    });

    test('the live page is not touched', async ({ page }) => {
        const r = await redact(page, ALL);
        expect(r.liveText).toContain(IP);
        expect(r.liveText).toContain(HOST);
        expect(r.liveText).toContain('Rainfall');
        expect(r.liveHtml).toContain(URL_);
        expect(r.liveHtml).toContain('login on 10.0.0.1');
    });
});

test.describe('dashboard postcard', () => {
    test.beforeEach(async ({ page }) => {
        await seed(page.request);
        await openDashboard(page);
    });

    // The reader's way in: the header's page button, then the page menu.
    async function openFromPageMenu(page) {
        await page.getByRole('button', { name: 'Choose a page' }).dispatchEvent('click');
        await page.locator('#page-overview-postcard').click();
        await expect(page.locator('.postcard-box')).toBeVisible({ timeout: 15_000 });
    }

    const previewImage = (page) => page.locator('.postcard-image:not([hidden])');
    const previewBytes = (page) => page.locator('.postcard-image').evaluate((img) => Number(/** @type {HTMLElement} */ (img).dataset.postcardBytes));

    test('Share as image opens a window with a picture of the page', async ({ page }) => {
        await openFromPageMenu(page);
        await expect(page.locator('#app-modal.show .modal-title')).toContainText('Share as image');
        await expect(previewImage(page)).toBeVisible({ timeout: 15_000 });
        const size = await previewImage(page).evaluate((img) => ({ w: /** @type {HTMLImageElement} */ (img).naturalWidth, h: /** @type {HTMLImageElement} */ (img).naturalHeight }));
        expect(size.w).toBeGreaterThan(100);
        expect(size.h).toBeGreaterThan(50);
        await expect(page.locator('[data-postcard-switch]')).toHaveCount(5);
        for (const box of await page.locator('[data-postcard-switch]').all()) await expect(box).toBeChecked();
        await expect(page.locator('.postcard-note')).toContainText('your dashboard is not changed');
    });

    test('the page switcher menu and :postcard open the same window', async ({ page }) => {
        await page.evaluate(() => {
            const btn = document.createElement('button');
            btn.id = 'postcard-switcher-anchor';
            document.body.appendChild(btn);
            window.dashboardInstance.pageNav.openPageSwitcherMenu(btn);
        });
        await page.locator('.page-switcher-postcard').click();
        await expect(page.locator('.postcard-box')).toBeVisible({ timeout: 15_000 });
        await page.locator('#modal-actions .modal-button').click();
        await expect(page.locator('#app-modal.show')).toHaveCount(0);

        await page.keyboard.press('>');
        await page.waitForSelector('.search-scope-rail', { timeout: 20_000 });
        await page.keyboard.type(':postcard');
        await expect(page.locator('.search-match', { hasText: /Share this page as an image/ })).toBeVisible();
        await page.keyboard.press('Enter');
        await expect(page.locator('.postcard-box')).toBeVisible({ timeout: 15_000 });
        await expect(previewImage(page)).toBeVisible({ timeout: 15_000 });
    });

    test('a switch redraws the picture, and the dashboard keeps its real text', async ({ page }) => {
        await openFromPageMenu(page);
        await expect(previewImage(page)).toBeVisible({ timeout: 15_000 });
        const src = () => page.locator('.postcard-image').getAttribute('src');
        const before = await src();
        const sizeBefore = await previewBytes(page);

        await page.locator('[data-postcard-switch="ips"]').uncheck();
        await expect.poll(src, { timeout: 15_000 }).not.toBe(before);
        // The name shows its address again, so the picture is not the same one.
        await expect.poll(() => previewBytes(page)).not.toBe(sizeBefore);
        const without = await src();

        await page.locator('[data-postcard-switch="ips"]').check();
        await expect.poll(src, { timeout: 15_000 }).not.toBe(without);
        await expect.poll(() => previewBytes(page)).toBe(sizeBefore);

        // Behind the window the live grid never changed.
        await expect(page.locator(`#dashboard-layout .bookmark-text`, { hasText: NAME }).first()).toBeAttached();
        const live = await page.evaluate(() => document.getElementById('dashboard-layout').innerHTML);
        expect(live).toContain(HOST);
        expect(live).toContain('10.0.0.1');
    });

    test('Save PNG downloads a real PNG', async ({ page }) => {
        await openFromPageMenu(page);
        await expect(previewImage(page)).toBeVisible({ timeout: 15_000 });
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('[data-postcard-action="save"]').click(),
        ]);
        expect(download.suggestedFilename()).toMatch(/^nextdash-.*\.png$/);
        const path = await download.path();
        const bytes = require('fs').readFileSync(path);
        expect(bytes.length).toBeGreaterThan(1000);
        expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        // After the download the dashboard still shows the real host.
        await expect(page.locator('#dashboard-layout').getByText(NAME).first()).toBeAttached();
        expect(await page.evaluate(() => document.getElementById('dashboard-layout').innerHTML)).toContain(HOST);
    });

    test('nothing of the postcard loads with the page', async ({ page }) => {
        const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
        expect(loaded.some((n) => /share-redact|dashboard-postcard/.test(n))).toBe(false);
        expect(await page.evaluate(() => typeof window.ShareRedact)).toBe('undefined');
        await openFromPageMenu(page);
        expect(await page.evaluate(() => typeof window.ShareRedact?.apply)).toBe('function');
    });
});
