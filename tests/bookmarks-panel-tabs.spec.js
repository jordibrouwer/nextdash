const { test, expect } = require('./fixtures');
const { useClassicType, useGlassLook, markWhatsNewSeen } = require('./e2e-helpers');
const { openBookmarksWithHealth } = require('./helpers/bookmarks-health');

test.beforeEach(async ({ page }) => {
    await useClassicType(page);
});

/**
 * The bookmark panel's tabs: Details, Health and Usage under a head that
 * always shows the name, score, address and actions.
 */

const panel = (page) => page.locator('#config-bm-panel');
const tab = (page, name) => panel(page).locator(`[data-bm-tab-panel="${name}"]`);
const pane = (page, name) => panel(page).locator(`[data-bm-pane="${name}"]`);

const open = (page, shape) => openBookmarksWithHealth(page, shape, { view: 'library' });

async function pick(page, name) {
  await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: name }) }).first().click();
  await expect(panel(page).locator('.config-bm-panel-title')).toHaveText(name);
  await page.evaluate(() => document.activeElement?.blur?.());
}

test.describe('bookmark panel tabs', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.removeItem('nextdash.bm.panelTab'); } catch {} });
  });

  test('opens on Details, and a click switches tabs', async ({ page }) => {
    const { bookmarks } = await open(page);
    await pick(page, bookmarks[1].name);
    await expect(tab(page, 'details')).toHaveAttribute('aria-selected', 'true');
    await expect(pane(page, 'details')).toBeVisible();
    await expect(pane(page, 'health')).toBeHidden();
    await tab(page, 'health').click();
    await expect(pane(page, 'health')).toBeVisible();
    await expect(pane(page, 'details')).toBeHidden();
  });

  test('1, 2 and 3 switch tabs, and the tab stays when the row changes', async ({ page }) => {
    const { bookmarks } = await open(page);
    await pick(page, bookmarks[1].name);
    await page.keyboard.press('3');
    await expect(pane(page, 'usage')).toBeVisible();
    await pick(page, bookmarks[2].name);
    await expect(tab(page, 'usage')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('2');
    await expect(pane(page, 'health')).toBeVisible();
    // The digit went to the tab, not to the dashboard's page 2.
    expect(await page.evaluate(() => window.dashboardInstance.activeView)).toBe('library');
  });

  test('[ and ] step through the tabs', async ({ page }) => {
    const { bookmarks } = await open(page);
    await pick(page, bookmarks[1].name);
    await page.keyboard.press(']');
    await expect(pane(page, 'health')).toBeVisible();
    await page.keyboard.press(']');
    await expect(pane(page, 'usage')).toBeVisible();
    await page.keyboard.press('[');
    await expect(pane(page, 'health')).toBeVisible();
  });

  test('with the side panel closed, 1 still goes to page 1', async ({ page }) => {
    await open(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('1');
    await expect.poll(() => page.evaluate(() => window.dashboardInstance.activeView)).toBe('bookmarks');
  });

  test('2 opens the Health tab', async ({ page }) => {
    const { bookmarks } = await open(page);
    await pick(page, bookmarks[0].name);
    await expect(panel(page).locator('.health-view-score-panel')).toBeAttached();
    await page.keyboard.press('2');
    await expect(pane(page, 'health')).toBeVisible();
  });

  test('a broken bookmark marks the Health tab, and its head carries the score', async ({ page }) => {
    const { bookmarks } = await open(page);
    await pick(page, bookmarks[0].name);
    await expect(tab(page, 'health').locator('.config-bm-tab-dot')).toHaveCount(1);
    await expect(panel(page).locator('.config-bm-panel-head .config-bm-score')).toHaveText('25');
    await pick(page, bookmarks[2].name);
    await expect(tab(page, 'health').locator('.config-bm-tab-dot')).toHaveCount(0);
  });

  test('the ⋯ menu holds the rest of the actions', async ({ page }) => {
    const { bookmarks } = await open(page);
    await pick(page, bookmarks[0].name);
    const menu = panel(page).locator('[data-bm-more-menu]');
    await expect(menu).toBeHidden();
    await panel(page).locator('[data-bm-more-toggle]').click();
    await expect(menu).toBeVisible();
    await expect(menu.locator('[data-bm-health-action="snooze"]')).toBeVisible();
    await expect(menu.locator('[data-bm-panel-action="delete"]')).toBeVisible();
  });

  test('several ticked rows get one form, no tabs', async ({ page }) => {
    await open(page);
    await page.locator('#config-bm-list').click({ position: { x: 5, y: 5 } });
    for (let i = 0; i < 2; i += 1) {
      await page.keyboard.press('j');
      await page.keyboard.press('x');
    }
    await page.locator('[data-bm-selbar-action="edit"]').click();
    await expect(panel(page)).toHaveAttribute('data-bm-panel-mode', 'bulk');
    await expect(panel(page).locator('[data-bm-tab-panel]')).toHaveCount(0);
  });
});

test('a long address stays on one line, so the head and tabs do not move between bookmarks', async ({ page }) => {
  const { bookmarks } = await openBookmarksWithHealth(page, (issues) => issues, {
    view: 'library',
    prepare: () => {
      const [long, short] = window.dashboardInstance.allBookmarks;
      long.url = `https://example.com/${'averyveryverylongpathsegmentwithoutanybreaks'.repeat(4)}`;
      long.name = 'A name long enough to need two lines in the panel head, easily';
      long.shortcut = 'LONGX';
      short.url = 'https://example.org/';
    },
  });
  const row = (name) => page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: name }) }).first();
  const drawer = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');
  const measure = async () => {
    const url = drawer.locator('.config-bm-panel-head .config-bm-panel-url');
    await expect(url).toBeVisible();
    return {
      url: await url.evaluate((el) => {
        // One line is under twice the font size, whatever the line height.
        const oneLine = el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).fontSize);
        return { lines: oneLine ? 1 : 2, title: el.title };
      }),
      tabs: Math.round((await drawer.locator('.config-bm-tabs').boundingBox()).y),
    };
  };
  await row('A name long enough').click();
  const long = await measure();
  const title = drawer.locator('.config-bm-panel-head .config-bm-panel-title');
  expect(await title.evaluate((el) => el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).fontSize))).toBe(true);
  await expect(title).toHaveAttribute('title', /A name long enough/);
  // The shortcut is the form's and the list's to show, not the head's.
  await expect(drawer.locator('.config-bm-panel-where')).not.toContainText('LONGX');
  await row(bookmarks[1].name).click();
  const short = await measure();
  expect(long.url.lines).toBe(1);
  // The whole address is still there, on hover.
  expect(long.url.title).toContain('averyveryverylong');
  expect(long.tabs).toBe(short.tabs);
});

test('a long address does not push the score out of the panel', async ({ page }) => {
  const { bookmarks } = await openBookmarksWithHealth(page, (issues) => issues, {
    view: 'library',
    prepare: () => {
      const b = window.dashboardInstance.allBookmarks[0];
      b.url = `https://example.com/${'averyveryverylongpathsegmentwithoutanybreaks'.repeat(4)}`;
    },
  });
  await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: bookmarks[0].name }) }).first().click();
  const panel = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');
  const score = panel.locator('.config-bm-panel-head .config-bm-score');
  await expect(score).toBeVisible();
  const [p, s] = [await panel.boundingBox(), await score.boundingBox()];
  expect(s.x + s.width).toBeLessThanOrEqual(p.x + p.width - 8);
  const head = await panel.locator('.config-bm-panel-head').boundingBox();
  expect(head.x + head.width).toBeLessThanOrEqual(p.x + p.width);
});

test('switching tabs keeps the head where it is', async ({ page }) => {
  const { bookmarks } = await openBookmarksWithHealth(page, undefined, { view: 'library' });
  await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: bookmarks[0].name }) }).first().click();
  const slab = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');
  // The side panel keeps room for its scrollbar, so a tab long enough to
  // scroll does not narrow the head and tabs above it.
  expect(await slab.evaluate((el) => getComputedStyle(el).scrollbarGutter)).toBe('stable');
  const width = async () => (await slab.locator('.config-bm-tabs').boundingBox()).width;
  await slab.locator('[data-bm-tab-panel="details"]').click();
  const before = await width();
  await slab.locator('[data-bm-tab-panel="health"]').click();
  expect(await width()).toBe(before);
});

test('the tabs are equal and stay put while switching', async ({ page }) => {
  const { bookmarks } = await openBookmarksWithHealth(page, undefined, { view: 'library' });
  await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: bookmarks[0].name }) }).first().click();
  const slab = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');
  const boxes = () => slab.locator('[data-bm-tab-panel]').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.width)];
  }));
  await slab.locator('[data-bm-tab-panel="details"]').click();
  const first = await boxes();
  expect(new Set(first.map(([, w]) => w)).size).toBe(1);
  for (const name of ['health', 'usage', 'details']) {
    await slab.locator(`[data-bm-tab-panel="${name}"]`).click();
    expect(await boxes()).toEqual(first);
  }
});

test('Open, Edit and Re-check sit on one row; the Service overview link has a row of its own below', async ({ page }) => {
  const { bookmarks } = await openBookmarksWithHealth(page, undefined, { view: 'library' });
  await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: bookmarks[0].name }) }).first().click();
  const host = page.locator('.lvs-drawer-host[data-lvs-drawer="library"]');
  const actions = host.locator('.config-bm-panel-actions');
  const buttons = actions.locator(':scope > .config-btn');
  const count = await buttons.count();
  expect(count).toBeGreaterThanOrEqual(2);
  expect(count).toBeLessThanOrEqual(3);
  await expect(buttons.nth(1)).toHaveText('Edit');
  const tops = await buttons.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await expect(actions.locator('kbd')).toHaveCount(0);
  await expect(host.locator('.config-bm-tabs kbd')).toHaveCount(0);
  // The overview link: not one of the row's buttons, under it, and not the same size.
  const service = host.locator('.config-bm-panel-service[data-bm-panel-action="service"]');
  await expect(service).toContainText('Service overview');
  const row = await actions.boundingBox();
  const link = await service.boundingBox();
  expect(link.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
  expect(link.width).toBeGreaterThan(row.width * 0.9);
});

test('the head is set off from the tabs by room and a line', async ({ page }) => {
  const { bookmarks } = await openBookmarksWithHealth(page, undefined, { view: 'library' });
  await page.locator('#config-bm-list .config-bm-row', { has: page.locator('.config-bm-title', { hasText: bookmarks[0].name }) }).first().click();
  const slab = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');
  const head = slab.locator('.config-bm-panel-head');
  expect(await head.evaluate((el) => getComputedStyle(el).borderBottomStyle)).toBe('solid');
  const buttons = await slab.locator('.config-bm-panel-actions').boundingBox();
  const tabs = await slab.locator('.config-bm-tabs').boundingBox();
  expect(tabs.y - (buttons.y + buttons.height)).toBeGreaterThanOrEqual(12);
});

test.describe('bookmark panel: scrolling stays in it', () => {
  const drawer = (page) => page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer');

  async function wheelOverDrawer(page) {
    const box = await drawer(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 600);
    // Wheel scrolling settles over a few frames.
    // A fixed wait: the page behind must not move, so there is no change to wait for.
    await page.waitForTimeout(300);
  }

  test('scrolling past the end of the panel leaves the list where it is', async ({ page }) => {
    const { bookmarks } = await open(page);
    // Short enough that the panel scrolls (the fixture sets its own size on load).
    await page.setViewportSize({ width: 1280, height: 520 });
    // Room for the page to scroll, whatever the shared data dir holds.
    await page.evaluate(() => { document.body.style.minHeight = '6000px'; });
    await pick(page, bookmarks[1].name);
    const before = await page.evaluate(() => window.scrollY);
    await wheelOverDrawer(page);
    expect(await drawer(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });

  test('scrolled content stops short of its top and bottom edges', async ({ page }) => {
    // What's new would open over the drawer on the first load.
    await markWhatsNewSeen(page);
    const { bookmarks } = await open(page);
    // The session tip comes up over the bottom of the screen at a moment of
    // its own (at most one a day, so sometimes not at all); compared while it
    // fades in, the strips differ. Off for this test.
    await page.evaluate(() => {
        window.dashboardInstance.settings.enableSessionTips = false;
        // One may already be up from the load.
        window.AppNotification?.hide?.();
    });
    await page.setViewportSize({ width: 1280, height: 520 });
    await pick(page, bookmarks[1].name);
    // The drawer slides in: let it settle before measuring its edge.
    const frame = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer-frame');
    let last = null;
    await expect.poll(async () => {
      const now = JSON.stringify(await frame.boundingBox());
      const same = now === last;
      last = now;
      return same;
    }, { timeout: 5_000, intervals: [100] }).toBe(true);
    // And nothing in it is still fading or moving: the edges are compared pixel for pixel.
    await expect.poll(() => page.locator('.lvs-drawer-host[data-lvs-drawer="library"]').evaluate((host) =>
      host.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).length),
    { timeout: 5_000 }).toBe(0);
    await expect(page.locator('#app-notification.show')).toHaveCount(0);
    const box = await frame.boundingBox();
    // The middle of each edge, from the edge a few pixels in: the corners are
    // rounded, and scrolled content has to stop short of the edge.
    const strip = (y) => ({ x: Math.round(box.x + box.width * 0.2), y: Math.round(y), width: Math.round(box.width * 0.6), height: 5 });
    const edges = async () => [
      await page.screenshot({ clip: strip(box.y) }),
      await page.screenshot({ clip: strip(box.y + box.height - 5) }),
    ];
    const [top0, bottom0] = await edges();
    await drawer(page).evaluate((el) => { el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2); });
    const [top1, bottom1] = await edges();
    expect(top1.equals(top0), 'content drawn over the top edge').toBe(true);
    expect(bottom1.equals(bottom0), 'content drawn over the bottom edge').toBe(true);
  });

  test('a panel too short to scroll does not pass the wheel on either', async ({ page }) => {
    const { bookmarks } = await open(page);
    await page.evaluate(() => { document.body.style.minHeight = '6000px'; });
    await pick(page, bookmarks[1].name);
    // Only the head left: the panel has nothing to scroll.
    await drawer(page).evaluate((el) => el.querySelectorAll('[data-bm-pane], .config-bm-panel-tabs').forEach((n) => { n.style.display = 'none'; }));
    expect(await drawer(page).evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
    const before = await page.evaluate(() => window.scrollY);
    await wheelOverDrawer(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });
});

test('the side panel wears the theme like the summary tile: edges, cast and gloss', { tag: '@effects' }, async ({ page }) => {
  // A look with a gloss and a rim to wear: Neutral, the fresh install's, is ink,
  // which draws neither.
  await useGlassLook(page);
  const { bookmarks } = await open(page);
  await page.evaluate(() => { document.body.dataset.depth = 'rich'; });
  await pick(page, bookmarks[1].name);
  const frame = page.locator('.lvs-drawer-host[data-lvs-drawer="library"] .lvs-drawer-frame');
  const lookAgainst = (probeClass) => frame.evaluate((el, cls) => {
    const probe = document.createElement('div');
    probe.className = cls;
    probe.style.visibility = 'hidden';
    document.body.appendChild(probe);
    const tile = getComputedStyle(probe).backgroundImage;
    probe.remove();
    const cs = getComputedStyle(el);
    return { image: cs.backgroundImage, tile, shadow: cs.boxShadow };
  }, probeClass);

  // Since v1.22.0 the Signature style (the default) draws the panel as one of the
  // small layers that rest on the page, with the material's texture and rim, the
  // same as the quick-start card and the toast (theme-overlays.css).
  const signature = await lookAgainst('quickstart-card');
  expect(signature.image).toBe(signature.tile);
  expect(signature.image).not.toBe('none');
  expect(signature.shadow).toContain('inset');

  // Under Classic it still wears the summary tile's depth: edges, cast and gloss.
  await page.evaluate(async () => {
    await window.ThemeLoader.applySurfacesForTheme(window.dashboardInstance.settings.theme,
      { ...window.dashboardInstance.settings, materialStyle: 'classic', themeSurfacesForceAll: true });
    document.body.dataset.depth = 'rich';
  });
  const look = await lookAgainst('lvs-summary');
  expect(look.image).toBe(look.tile);
  expect(look.image).not.toBe('none');
  expect(look.shadow).toContain('inset');
});
