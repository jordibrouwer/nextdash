'use strict';

/**
 * Config → Widgets saving, against a fake server that keeps revisions: what is
 * stored after a failed load, a refused save, two saves at once, a late answer.
 *
 * Run with: node tests/config-widgets-save.test.cjs
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const FILE = process.env.WIDGETS_FILE
    || path.join(__dirname, '..', 'static', 'js', 'dashboard', 'dashboard-config-widgets.js');
const SOURCE = fs.readFileSync(FILE, 'utf8');
const REV = 'X-NextDash-Layout-Rev';
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

globalThis.WIDGETS_ALL_PAGES = 'all';

function setup(pages, creds = {}) {
    const srv = { pages: structuredClone(pages), creds: structuredClone(creds), log: [], fail: null, delay: null };
    const rev = (page) => JSON.stringify(srv.pages[page]);
    const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });
    const revHeader = (page) => ({ [REV]: Buffer.from(rev(page)).toString('hex') });
    const api = async (url, options = {}) => {
        const method = options.method || 'GET';
        srv.log.push(`${method} ${url}`);
        if (srv.delay) await srv.delay(method, url);
        if (srv.fail?.(method, url)) return reply(500, { error: 'x' });
        if (url.startsWith('/api/categories')) return reply(200, []);
        if (url.startsWith('/api/health/credentials')) {
            if (method === 'DELETE') delete srv.creds[decodeURIComponent(url.split('id=')[1])];
            const names = Object.fromEntries(Object.keys(srv.creds).map((id) => [id, id]));
            return reply(200, { credentials: names, details: structuredClone(srv.creds) });
        }
        const page = url.match(/pages\/(\w+)\/blocks/)[1];
        if (method === 'GET') {
            return reply(200, { widgets: srv.pages[page], order: srv.pages[page].map((w) => w.id) }, revHeader(page));
        }
        const sent = options.headers[REV];
        if (sent && sent !== revHeader(page)[REV]) return reply(409, { error: 'stale_layout' });
        srv.pages[page] = JSON.parse(options.body).widgets.map((w) => ({ ...w, id: w.id || 'new' }));
        return reply(200, {}, revHeader(page));
    };
    class DashboardConfig {}
    const doc = {
        querySelector: () => null, getElementById: () => null, querySelectorAll: () => [],
        dispatchEvent() {}, body: {},
    };
    const win = { DashboardConfig, document: doc, nextDashErrorText: async () => '' };
    new Function('window', 'document', 'fetch', 'globalThis', SOURCE)(win, doc, api, win);
    const c = new DashboardConfig();
    Object.assign(c, {
        dash: { currentPageId: 1, pages: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], escapeHtml: String },
        section: 'widgets', notes: [], widgetSelection: new Set(), _widgetPageId: 1,
        t: (key, fallback) => fallback, notify(message) { this.notes.push(message); }, writeFetch: api,
        ensureSection: async () => true, confirmAction: async () => true, isActiveView: () => true,
        repaintWidgetsBody() {}, paintWidgetOverlay() {}, fillWidgetSuggestions() {}, revealNewWidget() {},
    });
    return { c, srv };
}

const own = { 'widget:w1': { headers: ['X-Api-Key'] } };
const widget = (id, config = {}, type = 'custom') => ({ id, type, title: id, config });
const keyed = () => widget('w1', { url: 'http://x', credentialId: 'widget:w1' });
const ids = (srv, page) => srv.pages[page].map((w) => w.id);
const at = (c, id) => c._widgetBlocks.findIndex((b) => b.id === id);
const noPuts = (method) => method === 'PUT';

const cases = {
    async 'W1 settings opened from the dashboard keep the key'() {
        const { c, srv } = setup({ 1: [keyed()] }, own);
        assert.strictEqual(await c.openWidgetSheetOverDashboard('w1'), true);
        assert.strictEqual(c.widgetDraft(0).auth.kind, 'header');
        c.widgetDraft(0).config.columns = 2;
        await c.saveWidgetDraft(0);
        assert.deepStrictEqual(srv.pages[1][0].config, { url: 'http://x', credentialId: 'widget:w1', columns: 2 });
        assert.ok(srv.creds['widget:w1']);
    },

    async 'W1 a list of keys that could not be read is not "no key"'() {
        const { c, srv } = setup({ 1: [keyed()] }, own);
        srv.fail = (m, url) => url.startsWith('/api/health');
        await c.openWidgetSheetOverDashboard('w1');
        c.widgetDraft(0).config.columns = 2;
        assert.strictEqual(c.customTestPayload(0).credentialId, 'widget:w1');
        // A media panel puts its own kind of sign-in in the draft when drawn.
        c.widgetDraft(0).auth = { kind: 'header', headerName: 'X-Api-Key', secret: '', basicUser: '' };
        await c.saveWidgetDraft(0);
        assert.strictEqual(srv.pages[1][0].config.credentialId, 'widget:w1');
        assert.strictEqual(srv.pages[1][0].config.columns, 2);
        assert.ok(srv.creds['widget:w1']);
        // Asked again once it can be.
        srv.fail = null;
        await c.loadCredentialNames();
        assert.strictEqual(c.widgetDraft(0).auth.kind, 'header');
        assert.strictEqual(c.widgetDraft(0).auth.saved, true);
    },

    async 'W1 a draft made before the names arrived, then choosing Nothing'() {
        const { c, srv } = setup({ 1: [keyed()] }, own);
        await c.loadWidgetsEditor();
        c.widgetDraft(0);
        await c.loadCredentialNames();
        assert.strictEqual(c.widgetDraftDirty(0), false);
        assert.strictEqual(c.widgetDraft(0).auth.kind, 'header');
        c.setWidgetAuthKind(0, 'kind', 'none');
        await c.saveWidgetDraft(0);
        assert.strictEqual(srv.pages[1][0].config.credentialId, '');
        assert.deepStrictEqual(srv.creds, {});
    },

    async 'W1 choosing Nothing works while the names are unknown'() {
        const { c, srv } = setup({ 1: [keyed()] }, own);
        await c.loadWidgetsEditor();
        c.setWidgetAuthKind(0, 'kind', 'none');
        await c.saveWidgetDraft(0);
        assert.strictEqual(srv.pages[1][0].config.credentialId, '');
        assert.deepStrictEqual(srv.creds, {});
    },

    async 'W2 an add after a failed load does not replace the page'() {
        const { c, srv } = setup({ 1: [widget('a'), widget('b')] });
        srv.fail = (m) => m === 'GET';
        await c.loadWidgetsEditor();
        assert.strictEqual(await c.addWidget('clock'), false);
        assert.deepStrictEqual(ids(srv, 1), ['a', 'b']);
        // Readable again: read first, then added.
        srv.fail = null;
        assert.strictEqual(await c.addWidget('clock'), true);
        assert.deepStrictEqual(ids(srv, 1), ['a', 'b', 'new']);
    },

    async 'W2 no other save goes out from a list that is not the page'() {
        const { c, srv } = setup({ 1: [widget('a'), widget('b')] });
        await c.loadWidgetsEditor();
        // The list is emptied by a failed reload while the question is open.
        c.confirmAction = async () => {
            srv.fail = (m) => m === 'GET';
            c._widgetLoadedFor = null;
            await c.loadWidgetsEditor();
            return true;
        };
        await c.deleteWidget(0);
        assert.deepStrictEqual(ids(srv, 1), ['a', 'b']);
    },

    async 'W3 reset keeps the text of a note'() {
        const { c, srv } = setup({ 1: [widget('n', { text: 'long note', columns: 2 }, 'notes')] });
        await c.loadWidgetsEditor();
        c.resetWidgetToDefaults(0);
        assert.strictEqual(c.widgetHasNonDefaultSettings(0), false);
        await c.saveWidgetDraft(0);
        assert.strictEqual(srv.pages[1][0].config.text, 'long note');
        assert.strictEqual(srv.pages[1][0].config.columns, undefined);
    },

    async 'W4 a refused settings save is not written by the next save'() {
        const { c, srv } = setup({ 1: [widget('a', { url: 'http://old' }), widget('b')] });
        await c.loadCredentialNames();
        await c.loadWidgetsEditor();
        c.widgetDraft(0).config.url = 'http://bad';
        srv.fail = noPuts;
        await c.saveWidgetDraft(0);
        assert.strictEqual(c.widgetDraftDirty(0), true);
        assert.strictEqual(c.widgetDraft(0).config.url, 'http://bad');
        srv.fail = null;
        await c.renameWidget(1, 'other');
        assert.strictEqual(srv.pages[1][0].config.url, 'http://old');
        assert.strictEqual(srv.pages[1][1].title, 'other');
    },

    async 'W4 a refused rename, hide or bulk hide is not written by the next save'() {
        const { c, srv } = setup({ 1: [widget('a'), widget('b'), widget('c')] });
        await c.loadWidgetsEditor();
        srv.fail = noPuts;
        await c.renameWidget(0, 'refused');
        await c.setWidgetConfig(0, { enabled: false });
        c.widgetSelection = new Set(['a', 'b']);
        await c.runWidgetBulkAction('hide');
        srv.fail = null;
        await c.renameWidget(2, 'other');
        assert.deepStrictEqual(srv.pages[1].map((w) => [w.title, w.config]), [['a', {}], ['b', {}], ['other', {}]]);
    },

    async 'W4 only the refused edit is put back'() {
        const { c, srv } = setup({ 1: [widget('a'), widget('b')] });
        await c.loadWidgetsEditor();
        let puts = 0;
        srv.fail = (m) => m === 'PUT' && (puts += 1) === 1;
        srv.delay = () => wait(5);
        // Two edits of one widget: the first is refused, the second is not.
        await Promise.all([c.renameWidget(0, 'refused'), c.setWidgetConfig(0, { enabled: false })]);
        assert.deepStrictEqual([srv.pages[1][0].title, srv.pages[1][0].config], ['a', { enabled: false }]);
        // Two of the same field, both refused: back to what the server has.
        srv.fail = noPuts;
        await Promise.all([c.renameWidget(1, 'one'), c.renameWidget(1, 'two')]);
        assert.strictEqual(c._widgetBlocks[1].title, 'b');
    },

    async 'W4 all pages: a bulk hide keeps the page that was written'() {
        const { c, srv } = setup({ 1: [widget('a')], 2: [widget('z')] });
        c._widgetPageId = 'all';
        await c.loadWidgetsEditor();
        c.widgetSelection = new Set(['a', 'z']);
        srv.fail = (m, url) => m === 'PUT' && url.includes('/2/');
        await c.runWidgetBulkAction('hide');
        assert.strictEqual(srv.pages[1][0].config.enabled, false);
        assert.deepStrictEqual(c._widgetBlocks.map((b) => b.config), [{ enabled: false }, {}]);
    },

    async 'W5 a move from a list that is out of date writes nothing'() {
        for (const view of [1, 'all']) {
            const { c, srv } = setup({ 1: [keyed(), widget('b')], 2: [] }, own);
            c._widgetPageId = view;
            await c.loadWidgetsEditor();
            srv.pages[1][1].title = 'edited elsewhere';
            await c.moveWidgetsToPage(2, ['w1']);
            assert.deepStrictEqual([ids(srv, 1), ids(srv, 2)], [['w1', 'b'], []], `view ${view}`);
            assert.strictEqual(c._widgetsStale, true);
            assert.ok(c.notes.length);
        }
    },

    async 'W5 a removal that fails takes the copy off the destination again'() {
        const { c, srv } = setup({ 1: [keyed(), widget('b')], 2: [widget('z')] }, own);
        await c.loadWidgetsEditor();
        srv.fail = (m, url) => m === 'PUT' && url.includes('/1/');
        await c.moveWidgetsToPage(2, ['w1']);
        assert.deepStrictEqual([ids(srv, 1), ids(srv, 2)], [['w1', 'b'], ['z']]);
        assert.ok(c.notes.length);
        srv.fail = null;
        await c.moveWidgetsToPage(2, ['w1']);
        assert.deepStrictEqual([ids(srv, 1), ids(srv, 2)], [['b'], ['z', 'w1']]);
    },

    async 'W5 a removal that did go through keeps the moved widget'() {
        const { c, srv } = setup({ 1: [keyed(), widget('b')], 2: [] }, own);
        await c.loadWidgetsEditor();
        const send = c.writeFetch;
        // Stored, but the answer is lost.
        c.writeFetch = async (url, options) => {
            const res = await send(url, options);
            if (options?.method === 'PUT' && url.includes('/1/')) throw new Error('lost');
            return res;
        };
        await c.moveWidgetsToPage(2, ['w1']);
        assert.deepStrictEqual([ids(srv, 1), ids(srv, 2)], [['b'], ['w1']]);
    },

    async 'W6 quick saves on one page all land'() {
        for (const view of [1, 'all']) {
            const { c, srv } = setup({ 1: [widget('a'), widget('b')], 2: [] });
            c._widgetPageId = view;
            await c.loadWidgetsEditor();
            srv.delay = () => wait(5);
            const first = c.renameWidget(0, 'T1');
            await wait(2);
            await Promise.all([first, c.renameWidget(1, 'T2')]);
            assert.deepStrictEqual(srv.pages[1].map((w) => w.title), ['T1', 'T2'], `view ${view}`);
            assert.ok(!c._widgetsStale);
        }
    },

    async 'W6 a rename right behind an add does not drop the new widget'() {
        const { c, srv } = setup({ 1: [widget('a')] });
        await c.loadWidgetsEditor();
        srv.delay = () => wait(5);
        await Promise.all([c.addWidget('clock'), c.renameWidget(0, 'T1')]);
        assert.ok(ids(srv, 1).includes('new'));
    },

    async 'an edit made while the save runs is kept as unsaved'() {
        const { c, srv } = setup({ 1: [widget('a', { url: 'http://x', columns: 1 })] });
        await c.loadWidgetsEditor();
        c.widgetDraft(0).config.columns = 2;
        srv.delay = () => wait(5);
        const saving = c.saveWidgetDraft(0);
        await wait(2);
        c.widgetDraft(0).config.columns = 3;
        await saving;
        assert.strictEqual(srv.pages[1][0].config.columns, 2);
        assert.strictEqual(c.widgetDraft(0, { create: false })?.config.columns, 3);
        assert.ok(c.widgetDraftDirty(0));
        await c.saveWidgetDraft(0);
        assert.strictEqual(srv.pages[1][0].config.columns, 3);
        assert.ok(!c.widgetDraft(0, { create: false }));
    },

    async 'the copy that was opened is the one that opens'() {
        const { c } = setup({ 1: [widget('e')], 2: [widget('z'), widget('e')] });
        c._widgetPageId = 'all';
        await c.loadWidgetsEditor();
        const second = c._widgetBlocks.findIndex((b) => b.id === 'e' && Number(b.pageId) === 2);
        await c.toggleWidgetCard(second);
        assert.strictEqual(c.openWidgetIndex(), second);
        c._widgetSettingsOpen = second;
        const first = c._widgetBlocks.findIndex((b) => b.id === 'e' && Number(b.pageId) === 1);
        await c.toggleWidgetCard(first);
        assert.strictEqual(c.openWidgetIndex(), first);
    },

    async 'W7 a removed key is gone from the held names'() {
        const { c, srv } = setup({ 1: [keyed()] }, own);
        await c.loadCredentialNames();
        await c.loadWidgetsEditor();
        c.setWidgetAuthKind(0, 'kind', 'none');
        await c.saveWidgetDraft(0);
        assert.deepStrictEqual(srv.creds, {});
        assert.deepStrictEqual([c.dash.healthCredentials, c.dash.healthCredentialDetails], [{}, {}]);
    },

    async 'W8 an edit in All pages reaches the dashboard'() {
        const { c } = setup({ 1: [widget('a')], 2: [widget('z')] });
        c._widgetPageId = 'all';
        await c.loadWidgetsEditor();
        await c.renameWidget(at(c, 'a'), 'NEW');
        assert.strictEqual(c.dash.widgets?.[0].title, 'NEW');
    },

    async 'W9 a late list does not land on the page moved to'() {
        for (const fails of [false, true]) {
            const { c, srv } = setup({ 1: [widget('a')], 2: [widget('z')] });
            srv.delay = (m, url) => wait(url.includes('/1/') ? 20 : 2);
            srv.fail = (m, url) => fails && url.includes('/1/');
            await Promise.all([c.switchWidgetPage(1), c.switchWidgetPage(2)]);
            assert.deepStrictEqual([c._widgetPageId, c._widgetLoadedFor, c._widgetBlocks.map((b) => b.id)], [2, 2, ['z']]);
            await Promise.all([c.switchWidgetPage('all'), c.switchWidgetPage(2)]);
            assert.deepStrictEqual([c._widgetLoadedFor, c._widgetBlocks.map((b) => b.id)], [2, ['z']]);
        }
    },

    async 'W9 a late answer does not put its widgets on another dashboard page'() {
        const { c, srv } = setup({ 1: [widget('a')], 2: [widget('z')] });
        await c.loadWidgetsEditor();
        c.dash.widgets = ['page two'];
        srv.delay = () => wait(5);
        const refresh = c.refreshDashboardBlocks();
        c.dash.currentPageId = 2;
        await refresh;
        assert.deepStrictEqual(c.dash.widgets, ['page two']);
    },

    async 'a second quick edit of a widget on every page is kept'() {
        const all = { visibleOn: 'all' };
        const { c, srv } = setup({ 1: [{ ...widget('e'), ...all }], 2: [{ ...widget('e'), ...all }] });
        c._widgetPageId = WIDGETS_ALL_PAGES;
        await c.loadWidgetsEditor();
        c._widgetBlocks.forEach((b) => { b.everywhere = true; });
        srv.delay = () => wait(5);
        const edit = (title) => {
            const i = c._widgetBlocks.findIndex((b) => b.id === 'e' && Number(b.pageId) === 1);
            c._widgetBlocks = c._widgetBlocks.map((b, n) => (n === i ? { ...b, title } : b));
            return c.saveWidgetRow(i);
        };
        const first = edit('one');
        await wait(1);
        const second = edit('two');
        await Promise.all([first, second]);
        assert.strictEqual(srv.pages[1][0].title, 'two');
        assert.strictEqual(c._widgetBlocks.find((b) => Number(b.pageId) === 1).title, 'two');
    },

    async 'a move leaves a ticked widget that is on every page'() {
        const { c, srv } = setup({ 1: [widget('a'), widget('e')], 2: [widget('e')] });
        await c.loadWidgetsEditor();
        c._widgetBlocks[at(c, 'e')].everywhere = true;
        await c.moveWidgetsToPage(2, ['a', 'e']);
        assert.deepStrictEqual([ids(srv, 1), ids(srv, 2)], [['e'], ['e', 'a']]);
    },
};

(async () => {
    let failed = 0;
    for (const [name, run] of Object.entries(cases)) {
        try {
            await run();
        } catch (error) {
            failed += 1;
            console.error(`FAIL ${name}\n     ${String(error?.message || error).split('\n').slice(0, 12).join('\n     ')}`);
        }
    }
    if (failed) {
        console.error(`${failed} of ${Object.keys(cases).length} failed`);
        process.exit(1);
    }
    console.log(`config-widgets-save: ${Object.keys(cases).length} cases passed`);
})();
