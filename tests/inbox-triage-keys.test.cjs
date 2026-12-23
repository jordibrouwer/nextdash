'use strict';

/**
 * Inbox triage: a key pressed while the last card is still being saved must
 * not act on a card that was skipped.
 *
 * Run with: node tests/inbox-triage-keys.test.cjs
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.env.TRIAGE_FILE
    || path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-inbox-triage.js');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const doc = { getElementById: () => null, querySelector: () => null, addEventListener() {}, removeEventListener() {} };
const Triage = new Function('window', 'document', `${fs.readFileSync(FILE, 'utf8')};return DashboardInboxTriage;`)(
    { nextdashTrack() {} }, doc);

/** Runs the keys over cards A and B ('.' waits for the write) and says what was done. */
async function run(keys) {
    const log = [];
    const pending = new Set();
    const write = async (what) => { await wait(10); log.push(what); return true; };
    const inbox = {
        dash: {},
        claimPending(id) { if (pending.has(id)) return false; pending.add(id); return true; },
        releasePending(id) { pending.delete(id); },
        deleteItemWithUndo: (id) => write(`delete ${id}`),
        keepItem: (item) => write(`keep ${item.id}`),
        markReadReporting: (id) => write(`read ${id}`),
        promoteItem(item) { log.push(`promote ${item.id}`); },
        isActiveView: () => true, removeItemFromFeed() {}, applyItemReadLocally() {},
        async refreshBadge() {}, async loadAndRender() {},
    };
    const triage = Object.create(Triage.prototype);
    Object.defineProperty(triage, 'dash', { value: {} });
    Object.assign(triage, {
        inbox, queue: [{ id: 'A' }, { id: 'B' }], index: 0, finished: false, chooser: null,
        tally: { read: 0, kept: 0, deleted: 0, snoozed: 0 },
        overlay: { querySelector: () => null, contains: () => true },
        render() {}, syncQueueItem() {}, _trackAct() {}, close() {}, isOpen: () => true, isLayeredModalOpen: () => false,
    });
    for (const key of keys.split(' ')) {
        if (key === '.') await wait(30);
        else triage.handleKeydown({ key, target: { tagName: 'DIV' }, preventDefault() {}, stopImmediatePropagation() {} });
        await wait(1);
    }
    await wait(60);
    return log.join(', ');
}

(async () => {
    assert.strictEqual(await run('j . d d'), 'delete B', 'a skipped card was deleted');
    assert.strictEqual(await run('j . m m'), 'keep B', 'a skipped card was kept');
    assert.strictEqual(await run('d d'), 'delete A, delete B', 'two quick deletes still take two cards');
    assert.strictEqual(await run('d p'), 'delete A', 'a card on its way out was promoted');
    assert.strictEqual(await run('p'), 'promote A');
    console.log('inbox-triage-keys: 5 cases passed');
})().catch((error) => { console.error(`FAIL ${error.message}`); process.exit(1); });
