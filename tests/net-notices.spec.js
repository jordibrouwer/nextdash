// @ts-check
const { test, expect } = require('./fixtures');
const { dismissOnboardingIfPresent, dismissBlockingOverlays, markWhatsNewSeen } = require('./e2e-helpers');

/**
 * The bell's rows for network checks: "down" and "back up". The bulk answer
 * of GET /api/net/checks is stubbed, since what is under test is which checks
 * make a row and what the row's buttons send.
 */

const NOW = () => Date.now();

function item(id, name, label, extra = {}) {
  return {
    pageId: 1, url: `https://${id}.example/`, name, checkId: id, type: 'tcp', label,
    enabled: true, muted: false, state: { at: NOW() - 60_000, ok: true, ms: 12 }, ...extra,
  };
}

const down = (extra = {}) => ({ state: { at: NOW() - 120_000, ok: false, class: 'refused' }, ...extra });

/** Stub the bulk list; `bulk.items` can be changed by the test, and a PUT is recorded. */
async function stubNet(page, bulk, { listFor } = {}) {
  const puts = [];
  await page.route((url) => url.pathname === '/api/net/checks', async (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const body = JSON.parse(req.postData() || '{}');
      puts.push(body);
      // What the server would do: the muted flag shows in the bulk list afterwards.
      body.checks.filter((c) => c.muted).forEach((c) => {
        const it = bulk.items.find((i) => i.checkId === c.id);
        if (it) it.muted = true;
      });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ checks: body.checks }) });
    }
    if (new URL(req.url()).search) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ checks: listFor ? listFor(new URL(req.url())) : [] }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: bulk.items, counts: {} }) });
  });
  return puts;
}

async function load(page) {
  await markWhatsNewSeen(page);
  await page.goto('/');
  await page.waitForFunction(() => window.dashboardInstance?.pages?.length > 0 && window.NotificationBell && window.NetBellSource, null, { timeout: 15_000 });
  await dismissOnboardingIfPresent(page);
  await dismissBlockingOverlays(page);
  // Marks of the bell stay in the page: the tests share ./data with the dev server.
  await page.evaluate(() => { window.DiscoverabilityState.schedulePersist = () => {}; });
}

const refresh = (page) => page.evaluate(async () => {
  // The mocked checks change with no live event to say so: drop the page's
  // shared copy of recent answers (write-api.js), as the event would.
  window.nextDashFetchShared?.invalidate?.();
  window.NetBellSource.refresh();
  await window.NotificationBell.refreshAll();
});
const row = (page, id) => page.locator(`.notification-bell-row[data-bell-id="${id}"]`);

async function openPanel(page) {
  await page.locator('.notification-bell-button').click();
  await expect(page.locator('.notification-bell-panel')).toBeVisible();
  await expect(page.locator('.notification-bell-panel')).not.toHaveClass(/is-growing/);
}

test('a down check is a row in the bell, a recovered one another; muted and unscheduled checks are left out', async ({ page }) => {
  const bulk = {
    items: [
      item('aaaaaaaaaaaa', 'Plex', 'TCP 32400', down()),
      item('bbbbbbbbbbbb', 'NAS', 'Ping', down({ muted: true })),
      item('cccccccccccc', 'Router', 'TCP 22', down({ enabled: false })),
      item('dddddddddddd', 'Wiki', 'TCP 443', { recoveredAt: NOW() - 3_600_000 }),
      item('eeeeeeeeeeee', 'Mail', 'TCP 25'),
    ],
  };
  await stubNet(page, bulk);
  await load(page);
  await refresh(page);
  await openPanel(page);

  await expect(row(page, 'net-down')).toContainText('Plex · TCP 32400 is down');
  await expect(row(page, 'net-up')).toContainText('Wiki · TCP 443 is back up');
  // Like the outage row, they list; they never count on the bell: with the
  // checks gone the badges are what they were.
  const withRows = await page.evaluate(() => window.NotificationBell.counts());
  bulk.items = [];
  await refresh(page);
  await expect(row(page, 'net-down')).toHaveCount(0);
  expect(await page.evaluate(() => window.NotificationBell.counts())).toEqual(withRows);
});

test('several down checks are one row with a count', async ({ page }) => {
  const bulk = { items: [
    item('aaaaaaaaaaaa', 'Plex', 'TCP 32400', down()),
    item('bbbbbbbbbbbb', 'NAS', 'Ping', down()),
  ] };
  await stubNet(page, bulk);
  await load(page);
  await refresh(page);
  await openPanel(page);
  await expect(row(page, 'net-down')).toContainText('2 network checks are down');
});

test('Mute sends the whole list with only that check muted, and the row goes', async ({ page }) => {
  // The second row with this address on the page: the calls must say so.
  const bulk = { items: [item('aaaaaaaaaaaa', 'Plex', 'TCP 32400', down({ occurrence: 1 }))] };
  const gets = [];
  const stored = [
    { id: 'aaaaaaaaaaaa', type: 'tcp', port: 32400, enabled: true, display: 'TCP 32400', state: { ok: false }, stats: {} },
    { id: 'ffffffffffff', type: 'ping', enabled: true, display: 'Ping' },
  ];
  const puts = await stubNet(page, bulk, { listFor: (u) => { gets.push(u.searchParams.get('occurrence')); return stored; } });
  await load(page);
  await refresh(page);
  await openPanel(page);
  await expect(row(page, 'net-down')).toBeVisible();

  await row(page, 'net-down').getByRole('button', { name: 'Mute' }).click();
  await expect.poll(() => puts.length).toBe(1);
  expect(gets).toEqual(['1']);
  expect(puts[0].occurrence).toBe(1);
  expect(puts[0].pageId).toBe(1);
  expect(puts[0].url).toBe('https://aaaaaaaaaaaa.example/');
  expect(puts[0].checks).toEqual([
    { id: 'aaaaaaaaaaaa', type: 'tcp', port: 32400, enabled: true, muted: true },
    { id: 'ffffffffffff', type: 'ping', enabled: true },
  ]);
  await expect(row(page, 'net-down')).toHaveCount(0);
});

test('Tests opens the bookmark on its Tests tab', async ({ page }) => {
  const bulk = { items: [item('aaaaaaaaaaaa', 'Plex', 'TCP 32400', down())] };
  await stubNet(page, bulk);
  await load(page);
  await page.evaluate(() => {
    window.__opened = null;
    window.dashboardInstance.config.openLibraryOnBookmark = (...args) => { window.__opened = args; };
  });
  await refresh(page);
  await openPanel(page);
  await row(page, 'net-down').getByRole('button', { name: 'Tests' }).click();
  await expect.poll(() => page.evaluate(() => window.__opened)).toEqual([1, 'https://aaaaaaaaaaaa.example/', { tab: 'tests', focusRow: true }]);
});

test('a check that works over TCP because ICMP is blocked makes no row', async ({ page }) => {
  const bulk = { items: [item('aaaaaaaaaaaa', 'Plex', 'Ping', { type: 'ping', state: { at: NOW(), ok: true, ms: 9, detail: 'via TCP', viaTcp: true } })] };
  await stubNet(page, bulk);
  await page.route('**/api/net/capabilities', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ enabled: true, icmp: 'blocked', pingMode: 'auto', allowCustomHost: false, maxChecks: 200, scheduled: 1, typesBuilt: ['ping', 'tcp'] }),
  }));
  await load(page);
  await refresh(page);
  await openPanel(page);
  await expect(row(page, 'net-down')).toHaveCount(0);
  await expect(row(page, 'net-up')).toHaveCount(0);
});

test('No holds for this outage: not after a failed read, and a new outage of the same check shows', async ({ page }) => {
  const since = NOW() - 3_600_000;
  const bulk = { items: [item('aaaaaaaaaaaa', 'Plex', 'TCP 32400', down({ downSince: since }))] };
  await stubNet(page, bulk);
  await load(page);
  await refresh(page);
  await openPanel(page);
  await row(page, 'net-down').getByRole('button', { name: 'No', exact: true }).click();
  await expect(row(page, 'net-down')).toHaveCount(0);

  // An empty answer in between is not a recovery.
  const same = bulk.items;
  bulk.items = [];
  await refresh(page);
  bulk.items = same;
  await refresh(page);
  await expect(row(page, 'net-down')).toHaveCount(0);

  bulk.items = [item('aaaaaaaaaaaa', 'Plex', 'TCP 32400', down({ downSince: since + 1_800_000 }))];
  await refresh(page);
  await expect(row(page, 'net-down')).toHaveCount(1);
});

test('No on a bookmark that is down holds for that outage only', async ({ page }) => {
  await stubNet(page, { items: [] });
  // Served from the start: the page reads the report by itself too, and other rows of the bell do.
  let served = [];
  await page.route('**/api/bookmark-health?**', (route) => route.fulfill({ json: { rows: served, summary: { monitorDownCount: served.length } } }));
  await load(page);
  await page.waitForFunction(() => window.dashboardInstance.healthSummary, null, { timeout: 15_000 });
  const report = (rows) => {
    served = rows;
    return page.evaluate(async () => {
      window.nextDashFetchShared?.invalidate?.();
      window.dashboardInstance.healthSummary = await window.HealthBadgeUtils.fetchBookmarkHealthSummary();
      await window.NotificationBell.refreshAll();
    });
  };
  const nas = (downSince, extra = {}) => ({ url: 'https://nas.example/', monitor: true, downSince, ...extra });
  await report([nas(1000)]);
  await openPanel(page);
  await row(page, 'health-outage').getByRole('button', { name: 'No', exact: true }).click();
  await expect(row(page, 'health-outage')).toHaveCount(0);
  // Down so long that its first checks are gone: the start moves, the outage is the same.
  await report([nas(2000, { downSinceCut: true })]);
  await expect(row(page, 'health-outage')).toHaveCount(0);
  await report([nas(3000)]);
  await expect(row(page, 'health-outage')).toHaveCount(1);
});

test('a monitored bookmark keeps its facts beside an unmonitored copy, whichever comes last', async ({ page }) => {
  await stubNet(page, { items: [] });
  await load(page);
  const facts = await page.evaluate(() => {
    const monitored = { url: 'https://two.example/', monitor: true, uptime30d: 0.9, uptime30dSamples: 10, downSince: 123 };
    const plain = { url: 'https://two.example/', brokenSince: 5 };
    return [[monitored, plain], [plain, monitored]].map((rows) => {
      window.HealthFacts.remember({ rows });
      const f = window.HealthFacts.get('https://two.example/');
      return [f.monitor, f.uptime30d, f.downSince];
    });
  });
  expect(facts).toEqual([[true, 0.9, 123], [true, 0.9, 123]]);
});
