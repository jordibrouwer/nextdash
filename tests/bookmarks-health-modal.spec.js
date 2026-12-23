const { test, expect } = require('./fixtures');
const { useClassicType } = require('./e2e-helpers');
const { openBookmarksWithHealth } = require('./helpers/bookmarks-health');

test.beforeEach(async ({ page }) => {
    await useClassicType(page);
});

/**
 * The collection health modal: one page reading of how the whole collection
 * is doing, opened from the rail's summary block or the bookmark list's `h`
 * key. Every figure comes from the stubbed report, so each test supplies the
 * summary fields the card it checks actually reads.
 */
function fullSummary(issues, extra = {}) {
  return {
    totalBookmarks: issues.length,
    healthyCount: issues.length - 1,
    brokenCount: 1,
    monitorDownCount: 0,
    uncheckedCount: 0,
    ignoredCount: 0,
    ...extra,
  };
}

test.describe('bookmarks: the collection health modal', () => {
  test('clicking the summary opens the modal with the score and the stacked bar counts', async ({ page }) => {
    const { issues } = await openBookmarksWithHealth(page, (i) => i, {
      report: (issues) => ({ summary: fullSummary(issues) }),
    });
    await page.locator('[data-bm-health-summary]').click();
    const modal = page.locator('#app-modal.show');
    await expect(modal).toBeVisible();
    const expectedScore = Math.round(((issues.length - 1) / issues.length) * 100);
    await expect(modal.locator('[data-bm-health-modal-card="score"] [data-bm-health-modal-count="score"]'))
      .toHaveText(`${expectedScore}%`);
    const stand = modal.locator('[data-bm-health-modal-card="stand"]');
    await expect(stand.locator('[data-bm-health-modal-count="healthy"]')).toHaveText(String(issues.length - 1));
    await expect(stand.locator('[data-bm-health-modal-count="broken"]')).toHaveText('1');
  });

  test('closing it during Refresh leaves it closed', async ({ page }) => {
    await openBookmarksWithHealth(page, (i) => i, { report: (issues) => ({ summary: fullSummary(issues) }) });
    await page.locator('[data-bm-health-summary]').click();
    // The refresh lands after the modal is gone.
    await page.evaluate(() => {
      const c = window.dashboardInstance.config.instance;
      c.refreshBmHealth = () => new Promise((resolve) => { window.__land = resolve; });
    });
    await page.locator('#app-modal.show [data-bm-health-modal-action="refresh"]').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#app-modal.show')).toHaveCount(0);
    await page.evaluate(async () => { window.__land(); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await expect(page.locator('#app-modal.show')).toHaveCount(0);
  });

  test('a certificate warning that could not be saved is not kept', async ({ page }) => {
    await openBookmarksWithHealth(page, (i) => i, { report: (issues) => ({ summary: fullSummary(issues) }) });
    const after = await page.evaluate(async () => {
      const d = window.dashboardInstance;
      const health = d.config.instance._bmHealthModule;
      d.settings.certWarnByHost = { 'a.example': 7 };
      d.saveSettings = async () => false;
      const wrap = document.createElement('div');
      wrap.innerHTML = '<select data-cert-warn data-cert-host="a.example"><option value="30" selected>30</option></select>';
      const answer = await health.saveExpectations(health.report.issues[0], wrap);
      return [answer, d.settings.certWarnByHost];
    });
    expect(after).toEqual(['failed', { 'a.example': 7 }]);
  });

  test('clicking Broken in the modal closes it and filters the list to 1 row', async ({ page }) => {
    await openBookmarksWithHealth(page, (i) => i, {
      report: (issues) => ({ summary: fullSummary(issues) }),
    });
    await page.locator('[data-bm-health-summary]').click();
    await page.locator('#app-modal.show [data-bm-health-modal-card="kind"] [data-bm-health-modal-filter="broken"]').click();
    await expect(page.locator('#app-modal.show')).toHaveCount(0);
    await expect(page.locator('#config-bm-list .config-bm-row')).toHaveCount(1);
  });

  test('Monitors is absent with no monitored issue', async ({ page }) => {
    await openBookmarksWithHealth(page, (i) => i, {
      report: (issues) => ({ summary: fullSummary(issues) }),
    });
    await page.locator('[data-bm-health-summary]').click();
    await expect(page.locator('#app-modal.show [data-bm-health-modal-card="monitors"]')).toHaveCount(0);
  });

  test('Monitors is present when one issue has monitor: true', async ({ page }) => {
    await openBookmarksWithHealth(
      page,
      (issues) => issues.map((issue, i) => (i === 0 ? { ...issue, monitor: true } : issue)),
      {
        report: (issues) => ({
          summary: fullSummary(issues),
          fleet: {
            monitors: 1,
            uptime24h: { ratio: 1, samples: 10 },
            uptime7d: { ratio: 1, samples: 50 },
            uptime30d: { ratio: 1, samples: 200 },
            downNow: 0,
            avgResponseMs: 120,
            worst: [],
            incidents: [],
          },
        }),
      },
    );
    await page.locator('[data-bm-health-summary]').click();
    await expect(page.locator('#app-modal.show [data-bm-health-modal-card="monitors"]')).toHaveCount(1);
  });

  test('the h key opens the modal', async ({ page }) => {
    await openBookmarksWithHealth(page, (i) => i, {
      report: (issues) => ({ summary: fullSummary(issues) }),
    });
    await page.locator('#config-bm-list').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('h');
    await expect(page.locator('#app-modal.show')).toBeVisible();
    await expect(page.locator('#app-modal.show')).toContainText('Collection health');
  });
});

test('Fix first lists two bookmarks that share an address once, not twice', async ({ page }) => {
  await openBookmarksWithHealth(page, (issues) => {
    // The second and third bookmark are one address on two pages: the same line each.
    const shared = issues[1].url;
    return issues.map((i, n) => (n === 1 || n === 2
      ? { ...i, url: shared, status: 'healthy', flags: ['duplicate'], score: 85, reasons: ['Duplicate URL in 2 bookmarks'], reasonDetails: [] }
      : i));
  }, { report: (issues) => ({ summary: fullSummary(issues) }) });
  await page.locator('[data-bm-health-summary]').click();
  const rows = page.locator('#app-modal.show [data-bm-health-modal-card="fix-first"] li');
  // The broken one, and the shared address once.
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Duplicate URL in 2 bookmarks' })).toHaveCount(1);
});

test('Collection health in the view header\'s menu opens it', async ({ page }) => {
  await openBookmarksWithHealth(page, undefined, { view: 'library' });
  await page.locator('.config-view--library .lvs-header-actions [data-bm-header-more]').click();
  const button = page.locator('.config-view--library [data-bm-header-menu] [data-bm-open-health-modal]');
  await expect(button).toBeVisible();
  await expect(button).toContainText('Collection health');
  await button.click();
  await expect(page.locator('#app-modal.show')).toContainText('Collection health');
});

test('it fits a laptop screen without scrolling, every card in view', async ({ page }) => {
  await openBookmarksWithHealth(
    page,
    (issues) => issues.map((issue, i) => (i === 0 ? { ...issue, monitor: true } : issue)),
    {
      view: 'library',
      report: (issues) => ({
        summary: fullSummary(issues),
        fleet: {
          monitors: 1,
          uptime24h: { ratio: 1, samples: 10 },
          uptime7d: { ratio: 1, samples: 50 },
          uptime30d: { ratio: 1, samples: 200 },
          downNow: 0,
          avgResponseMs: 120,
          worst: [],
          incidents: [],
        },
      }),
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  const body = page.locator('#app-modal.show .modal-body');
  await expect(body.locator('[data-bm-health-modal-card="monitors"]')).toBeVisible();
  const m = await body.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
  expect(m.sh).toBeLessThanOrEqual(m.ch + 1);
});

/*
 * A smaller window: the cards step down (tighter, more columns, smaller type)
 * until they fit, rather than the modal growing a scrollbar.
 */
for (const [width, height] of [[1100, 640], [1280, 640]]) {
  test(`at ${width}x${height} it still fits without scrolling`, async ({ page }) => {
    await openBookmarksWithHealth(
      page,
      (issues) => issues.map((issue, i) => (i === 0 ? { ...issue, monitor: true } : issue)),
      {
        view: 'library',
        report: (issues) => ({
          summary: fullSummary(issues),
          fleet: {
            monitors: 1,
            uptime24h: { ratio: 1, samples: 10 },
            uptime7d: { ratio: 1, samples: 50 },
            uptime30d: { ratio: 1, samples: 200 },
            downNow: 0,
            avgResponseMs: 120,
            worst: [],
            incidents: [],
          },
        }),
      },
    );
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
    const body = page.locator('#app-modal.show .modal-body');
    await expect(body.locator('[data-bm-health-modal-card="monitors"]')).toBeVisible();
    await expect.poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  });
}

test('+N pages opens the rest of the pages in the card, and folds them again', async ({ page }) => {
  await openBookmarksWithHealth(
    page,
    // Seven pages' worth, so two are past the five the card shows.
    (issues) => issues.map((issue, i) => ({ ...issue, pageId: 9000 + (i % 7) })),
    { view: 'library', report: (issues) => ({ summary: fullSummary(issues) }) },
  );
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  const card = page.locator('#app-modal.show [data-bm-health-modal-card="pages"]');
  const rows = card.locator('[data-bm-health-modal-page]');
  const toggle = card.locator('[data-bm-health-modal-pages-toggle]');
  await expect(rows.filter({ visible: true })).toHaveCount(5);
  await expect(toggle).toContainText('+2 pages');
  await toggle.click();
  await expect(rows.filter({ visible: true })).toHaveCount(7);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // Still one screen.
  const body = page.locator('#app-modal.show .modal-body');
  const m = await body.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
  expect(m.sh).toBeLessThanOrEqual(m.ch + 1);
  await toggle.click();
  await expect(rows.filter({ visible: true })).toHaveCount(5);
  // A page from the rest filters the list to it, like any other.
  await toggle.click();
  const last = rows.last();
  const pageId = await last.getAttribute('data-bm-health-modal-page');
  await last.click();
  await expect(page.locator('#app-modal.show')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => String(window.dashboardInstance.config.bmPageFilter))).toBe(pageId);
});

/*
 * Two tabs: the collection at a glance, then the monitors and the collection's
 * course over time, each with room for more than one screen would hold.
 */
test('Monitors & trend: the course in any series, every monitor together, remembered', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem('nextdash.bm.healthModalTab'); } catch {} });
  const day = 86400000;
  const now = Date.now();
  await openBookmarksWithHealth(
    page,
    (issues) => issues.map((issue, i) => (i === 0 ? { ...issue, monitor: true } : issue)),
    {
      view: 'library',
      report: (issues) => ({
        summary: fullSummary(issues),
        trend: [
          { t: now - 2 * day, n: 10, h: 8, c: 80, b: 2 },
          { t: now - day, n: 10, h: 9, c: 85, b: 1 },
          { t: now, n: 10, h: 10, c: 90, b: 0 },
        ],
        fleet: {
          monitors: 2,
          uptime24h: { ratio: 0.9, samples: 10 },
          uptime7d: { ratio: 0.95, samples: 50 },
          uptime30d: { ratio: 0.99, samples: 200 },
          downNow: 0,
          avgResponseMs: 120,
          worst: [{ url: 'https://slow.example.com', name: 'Slow site', ratio: 0.8, samples: 40 }],
          slower: [{ url: 'https://slow.example.com', name: 'Slow site', baselineMs: 100, recentMs: 300, changePct: 200 }],
          incidents: [{ url: 'https://slow.example.com', name: 'Slow site', start: now - 3600000, durationMs: 600000, reason: 'HTTP 502' }],
          totalIncidents: 3,
        },
      }),
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  const modal = page.locator('#app-modal.show');
  const tab = (name) => modal.locator(`[data-bm-health-modal-tab="${name}"]`);
  await expect(tab('overview')).toHaveAttribute('aria-selected', 'true');
  await expect(modal.locator('[data-bm-health-modal-card="score"]')).toBeVisible();
  await expect(modal.locator('[data-bm-health-modal-card="trend"]')).toBeHidden();

  await tab('trend').click();
  await expect(modal.locator('[data-bm-health-modal-card="score"]')).toBeHidden();
  const trend = modal.locator('[data-bm-health-modal-card="trend"]');
  await expect(trend).toBeVisible();
  // Drawn with uPlot (NdChart): the chart names its course.
  await expect(trend.locator('.nd-chart')).toHaveAttribute('aria-label', /80% → 100%/);
  await trend.locator('[data-bm-health-trend-series="broken"]').click();
  await expect(modal.locator('[data-bm-health-modal-card="trend"] .nd-chart')).toHaveAttribute('aria-label', /2 → 0/);
  await expect(modal.locator('[data-bm-health-trend-series="broken"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(modal.locator('[data-bm-health-modal-stats="trend"]')).toBeVisible();

  await tab('monitors').click();
  await expect(modal.locator('[data-bm-health-modal-stats="fleet"]')).toContainText('Outages, 30 days');
  await expect(modal.locator('[data-bm-health-modal-card="fleet-uptime"]')).toContainText('all 2 monitors');
  await expect(modal.locator('[data-bm-health-modal-card="fleet-worst"]')).toContainText('Slow site');
  await expect(modal.locator('[data-bm-health-modal-card="fleet-slower"]')).toContainText('+200%');
  const outages = modal.locator('[data-bm-health-modal-card="fleet-outages"]');
  await expect(outages).toContainText('Outages (3)');
  await expect(outages).toContainText('HTTP 502');
  await expect(outages).toContainText('2 more in the last 30 days');

  await page.keyboard.press('Escape');
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  await expect(page.locator('#app-modal.show [data-bm-health-modal-tab="monitors"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#app-modal.show [data-bm-health-modal-card="fleet-uptime"]')).toBeVisible();
});

/*
 * Smaller still: the Monitors card leaves the overview (it is whole on its own
 * tab), and in the narrow columns every figure stays inside its card. 560 high:
 * the text is Source Code Pro, wider than Inter was, and the last step needs
 * about 545px to fit without scrolling; below that the modal scrolls.
 */
test('at 1000x560 the Monitors card gives way, and nothing spills out of a card', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem('nextdash.bm.healthModalTab'); } catch {} });
  await openBookmarksWithHealth(
    page,
    (issues) => issues.map((issue, i) => (i === 0 ? { ...issue, monitor: true } : issue)),
    {
      view: 'library',
      report: (issues) => ({
        summary: fullSummary(issues),
        fleet: {
          monitors: 1,
          uptime24h: { ratio: 1, samples: 10 },
          uptime7d: { ratio: 1, samples: 50 },
          uptime30d: { ratio: 1, samples: 200 },
          downNow: 0,
          avgResponseMs: 120,
          worst: [],
          incidents: [],
        },
      }),
    },
  );
  await page.setViewportSize({ width: 1000, height: 560 });
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  const body = page.locator('#app-modal.show .modal-body');
  await expect.poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await expect(body.locator('[data-bm-health-modal-card="monitors"]')).toBeHidden();
  const spills = await body.locator('[data-bm-health-modal-pane="overview"] .bm-health-modal-card').evaluateAll((cards) =>
    cards.filter((c) => c.offsetParent).flatMap((card) => {
      const edge = card.getBoundingClientRect().right;
      return [...card.querySelectorAll('span, b, i, div')]
        .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > edge + 1)
        .map((el) => `${card.dataset.bmHealthModalCard}: ${el.className || el.tagName} "${el.textContent.trim().slice(0, 20)}"`);
    }));
  expect(spills).toEqual([]);
  await body.locator('[data-bm-health-modal-tab="monitors"]').click();
  await expect(body.locator('[data-bm-health-modal-card="fleet-uptime"]')).toBeVisible();
});

/*
 * The course over time can be read, not only seen: a tooltip on the day under
 * the pointer, the arrow keys with the day read out under the chart, a table
 * for a screen reader -- and the plain chart when uPlot cannot be loaded.
 */
async function openTrend(page) {
  const day = 86400000;
  const now = Date.now();
  await openBookmarksWithHealth(page, (issues) => issues, {
    view: 'library',
    report: (issues) => ({
      summary: fullSummary(issues),
      trend: [0, 1, 2, 3, 4].map((k) => ({ t: now - (4 - k) * day, n: 10, h: 6 + k, c: 80, b: 4 - k })),
    }),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  const modal = page.locator('#app-modal.show');
  await modal.locator('[data-bm-health-modal-tab="trend"]').click();
  return modal.locator('[data-bm-health-modal-card="trend"]');
}

test.describe('the course over time, drawn with uPlot', () => {
  test('a tooltip on the pointed day, and the arrow keys read the days out', async ({ page }) => {
    const trend = await openTrend(page);
    const chart = trend.locator('.nd-chart');
    await expect(chart.locator('canvas')).toHaveCount(1);
    await chart.locator('.u-over').hover();
    await expect(chart.locator('.nd-chart-tip')).toContainText('%');

    await chart.focus();
    await page.keyboard.press('End');
    const last = await chart.locator('.nd-chart-readout').textContent();
    expect(last).toContain('100%');
    await page.keyboard.press('Home');
    await expect(chart.locator('.nd-chart-readout')).toContainText('60%');
    await expect(chart.locator('table.nd-chart-table tbody tr')).toHaveCount(5);
  });

  // The screen-reader table is out of sight; it must not stretch the dialog
  // into a long empty scroll below the footer.
  test('the hidden table adds no empty scroll to the dialog', async ({ page }) => {
    const day = 86400000;
    const now = Date.now();
    await openBookmarksWithHealth(page, (issues) => issues, {
      view: 'library',
      report: (issues) => ({
        summary: fullSummary(issues),
        trend: Array.from({ length: 60 }, (_, k) => ({ t: now - (59 - k) * day, n: 10, h: 6, c: 80, b: 4 })),
      }),
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#config-bm-list').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('h');
    const modal = page.locator('#app-modal.show');
    await modal.locator('[data-bm-health-modal-tab="trend"]').click();
    await expect(modal.locator('[data-bm-health-modal-card="trend"] table.nd-chart-table tbody tr')).toHaveCount(60);
    const overrun = await modal.locator('.modal-body').evaluate((body) => {
      const foot = body.querySelector('.bm-health-modal-footer');
      const end = foot.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop;
      return body.scrollHeight - end;
    });
    expect(overrun).toBeLessThan(24);
  });

  test('without uPlot the plain chart stays', async ({ page }) => {
    await page.route('**/vendor/uplot/**', (route) => route.abort());
    const trend = await openTrend(page);
    await expect(trend.locator('svg.bm-health-modal-trend-chart')).toHaveAttribute('aria-label', /60% → 100%/);
    // A fixed wait: the chart must never replace the plain one, so there is nothing to wait for.
    await page.waitForTimeout(500);
    await expect(trend.locator('.nd-chart')).toHaveCount(0);
  });
});

/*
 * Outages read per monitor: how often and how long in all, a lane per monitor
 * over the 30 days, and the list by day behind "Show list".
 */
test('outages: per monitor, on a timeline, and the list on request', async ({ page }) => {
  const hour = 3600000;
  const now = Date.now();
  const incident = (name, ago, hours, reason = 'Timeout') => ({
    url: `https://${name}.example.com`, name, start: now - ago, durationMs: hours * hour, reason,
  });
  await openBookmarksWithHealth(page, (issues) => issues, {
    view: 'library',
    report: (issues) => ({
      summary: fullSummary(issues),
      fleet: {
        monitors: 3,
        uptime24h: { ratio: 0.9, samples: 10 }, uptime7d: { ratio: 0.95, samples: 50 }, uptime30d: { ratio: 0.99, samples: 200 },
        incidents: [
          incident('prowlarr', 2 * hour, 3),
          incident('tower', 2 * hour, 1),
          incident('prowlarr', 5 * 24 * hour, 5),
          incident('seerr', 9 * 24 * hour, 1, 'HTTP 502'),
        ],
        totalIncidents: 4,
      },
    }),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.dashboardInstance.config.openBmHealthModal());
  const modal = page.locator('#app-modal.show');
  await modal.locator('[data-bm-health-modal-tab="monitors"]').click();
  const card = modal.locator('[data-bm-health-modal-card="fleet-outages"]');

  // Who first, worst first: prowlarr twice and eight hours in all.
  const summary = card.locator('.bm-health-outage-summary');
  await expect(summary).toBeVisible();
  await expect(summary.locator('.bm-health-outage-name').first()).toHaveText('prowlarr');
  await expect(summary).toContainText('2×');
  await expect(summary).toContainText('8h');

  // One lane per monitor, one bar per outage.
  await expect(card.locator('.bm-health-outage-lane')).toHaveCount(3);
  await expect(card.locator('.bm-health-outage-lane').first().locator('.bm-health-outage-track i')).toHaveCount(2);

  // The list is there on request, by day.
  const list = card.locator('.bm-health-outage-list');
  await expect(list).toBeHidden();
  await card.locator('[data-bm-health-outage-list] summary').click();
  await expect(list).toBeVisible();
  await expect(list.locator('.bm-health-outage-row')).toHaveCount(4);
  await expect(list).toContainText('HTTP 502');
});

/*
 * Every monitor, per day: the course behind the uptime figures, a bar a day in
 * the colour of its share and the mean response as a line, read out by the
 * keys.
 */
async function openFleetDays(page) {
  const day = 86400000;
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const at = (ago) => today.getTime() - ago * day;
  await openBookmarksWithHealth(page, (issues) => issues, {
    view: 'library',
    report: (issues) => ({
      summary: fullSummary(issues),
      fleet: {
        monitors: 2,
        uptime24h: { ratio: 1, samples: 10 }, uptime7d: { ratio: 0.98, samples: 50 }, uptime30d: { ratio: 0.99, samples: 200 },
        days: [
          { d: at(3), n: 400, u: 400, p: 120 },
          { d: at(2), n: 400, u: 350, p: 300 },
          { d: at(1), n: 400, u: 396, p: 150 },
          { d: at(0), n: 200, u: 200, p: 110 },
        ],
      },
    }),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#config-bm-list').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('h');
  const modal = page.locator('#app-modal.show');
  await modal.locator('[data-bm-health-modal-tab="trend"]').click();
  return { modal, card: modal.locator('[data-bm-health-modal-card="fleet-days"]') };
}

// The overview's score over time, with uPlot: the lowest day marked and read
// out, and the plain chart when the library is blocked.
test.describe('the score over time, drawn with uPlot', () => {
  async function openScore(page) {
    const day = 86400000;
    const now = Date.now();
    await openBookmarksWithHealth(page, (issues) => issues, {
      view: 'library',
      report: (issues) => ({
        summary: fullSummary(issues),
        trend: [0, 1, 2, 3, 4].map((k) => ({ t: now - (4 - k) * day, n: 10, h: [8, 6, 7, 9, 10][k], c: 80, b: 0 })),
      }),
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#config-bm-list').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('h');
    return page.locator('#app-modal.show [data-bm-health-modal-card="score"]');
  }

  test('the lowest day is marked and read out', async ({ page }) => {
    const card = await openScore(page);
    const chart = card.locator('[data-bm-score-plot] .nd-chart');
    await expect(chart.locator('canvas')).toHaveCount(1);
    await expect(chart).toHaveAttribute('aria-label', /from 80% to 100%/);
    await chart.focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await expect(chart.locator('.nd-chart-readout')).toContainText(/60% · lowest/);
    await page.keyboard.press('End');
    await expect(chart.locator('.nd-chart-readout')).toContainText('100%');
    await expect(chart.locator('.nd-chart-readout')).not.toContainText('lowest');
    // The low point is a mark of its own on the chart, not only in the words.
    const mark = await page.evaluate(() => {
      const plot = window.dashboardInstance.config._bmScoreChart.plot;
      return { size: plot.series[2].points.size, values: plot.data[2].filter((v) => v !== null) };
    });
    expect(mark).toEqual({ size: 7, values: [60] });
  });

  test('without uPlot the plain score chart stays', async ({ page }) => {
    await page.route('**/vendor/uplot/**', (route) => route.abort());
    const card = await openScore(page);
    await expect(card.locator('svg.bm-health-modal-score-chart polyline')).toHaveCount(1);
    // A fixed wait: the chart must never replace the plain one, so there is nothing to wait for.
    await page.waitForTimeout(500);
    await expect(card.locator('.nd-chart')).toHaveCount(0);
  });
});

test.describe('every monitor, per day', () => {
  test('a bar a day with the response beside it, read out by the keys', async ({ page }) => {
    const { card } = await openFleetDays(page);
    const chart = card.locator('.nd-chart');
    await expect(chart.locator('canvas')).toHaveCount(1);
    await expect(chart).toHaveAttribute('aria-label', /lowest 87\.5%/);
    await expect(chart.locator('table.nd-chart-table tbody tr')).toHaveCount(30);
    await chart.focus();
    await page.keyboard.press('End');
    await expect(chart.locator('.nd-chart-readout')).toContainText(/100% · 110 ms · 200 checks/);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(chart.locator('.nd-chart-readout')).toContainText(/87\.5% · 300 ms · 400 checks/);
    await page.keyboard.press('Home');
    await expect(chart.locator('.nd-chart-readout')).toContainText('no checks');
  });

  test('without uPlot the plain bars stay', async ({ page }) => {
    await page.route('**/vendor/uplot/**', (route) => route.abort());
    const { card } = await openFleetDays(page);
    await expect(card.locator('svg.bm-health-modal-fleet-days rect')).toHaveCount(4);
    await expect(card.locator('svg.bm-health-modal-fleet-days rect[data-tone="bad"]')).toHaveCount(1);
    // A fixed wait: the chart must never replace the plain one, so there is nothing to wait for.
    await page.waitForTimeout(500);
    await expect(card.locator('.nd-chart')).toHaveCount(0);
  });
});
