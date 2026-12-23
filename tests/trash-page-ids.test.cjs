// A new page takes no id the settings still name (dashboard-trash.js).
const assert = require('node:assert');
globalThis.window = globalThis;
require('../static/js/dashboard-trash.js');
const highest = globalThis.DashboardTrash.highestPageIdInSettings;

assert.equal(highest(null), 0);
assert.equal(highest({ smartRecentPageIds: [1, 3] }), 3);
assert.equal(highest({ collections: [{ id: 'a' }, { pageIds: ['5'] }, null] }), 5);
assert.equal(highest({ categorySpreads: { 6: { x: true } }, categorySortModes: { 7: { x: 'az' } } }), 7);
// The reserved Unsorted page and damaged values do not count.
assert.equal(highest({ smartAddedPageIds: [2, 999999, 'x', null], smartTodayPageIds: 'x' }), 2);
console.log('trash page ids ok');
