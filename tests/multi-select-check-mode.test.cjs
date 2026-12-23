// Checking for a selection: every write names the page the rows are from, and
// only a change the server made counts as one.
const assert = require('node:assert');
globalThis.window = globalThis;
require('../static/js/dashboard/dashboard-multi-select.js');

async function run(outcomes) {
    const seen = { pages: [], synced: [], renders: 0, refreshed: [], done: [], errors: 0 };
    const d = {
        currentPageId: 1,
        renderDashboard: () => { seen.renders += 1; },
        showGroupedNotification: (_id, n) => seen.done.push(n),
        showErrorNotification: () => { seen.errors += 1; },
        data: { refreshAfterBookmarkMutation: async (o) => { seen.refreshed.push(o.pageIds); } },
    };
    globalThis.CheckMode = {
        apply: async ({ pageId }) => {
            seen.pages.push(pageId);
            const next = outcomes[seen.pages.length - 1];
            if (next.goTo) d.currentPageId = next.goTo;
            return next.outcome;
        },
        assign: (bookmark) => seen.synced.push(`${d.currentPageId}:${bookmark.url}`),
        syncLocalCopies: ({ pageId, url }) => seen.synced.push(`${pageId}:${url}`),
    };
    const multi = Object.create(globalThis.DashboardMultiSelect.prototype);
    multi.dash = d;
    multi.t = (_key, fallback) => fallback;
    const refs = outcomes.map((_, index) => ({ scope: 'current', index, pageId: 1, bookmark: { url: `u${index}`, name: '' } }));
    await multi.setSelectedCheckMode('periodic', refs);
    return seen;
}

(async () => {
    const moved = await run([{ outcome: 'changed', goTo: 2 }, { outcome: 'changed' }]);
    assert.deepEqual(moved.pages, [1, 1]);
    assert.deepEqual(moved.synced, ['1:u0', '1:u1']);
    assert.equal(moved.renders, 0);

    const stale = await run([{ outcome: 'stale' }, { outcome: 'changed' }, { outcome: 'failed' }]);
    assert.deepEqual(stale.synced, ['1:u1']);
    assert.deepEqual(stale.done, [1]);
    assert.deepEqual(stale.refreshed, [[1]]);

    const refused = await run([{ outcome: 'refused' }, { outcome: 'refused' }]);
    assert.equal(refused.pages.length, 1);
    assert.deepEqual([refused.synced, refused.done, refused.errors], [[], [], 0]);
    console.log('multi-select check mode ok');
})().catch((error) => { console.error(error); process.exit(1); });
