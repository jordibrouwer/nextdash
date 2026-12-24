'use strict';

/**
 * The extension's local copy of the bookmarks, and opening one.
 *
 * Run with: node tests/extension-index-store.test.cjs
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const EXT = path.join(__dirname, '..', 'extension');
const HOUR = 3_600_000;

// Values made inside the vm context have other prototypes.
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function jsonResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => (typeof body === 'string' ? JSON.parse(body) : structuredClone(body)),
    };
}

function event() {
    const listeners = [];
    return {
        listeners,
        addListener: (fn) => listeners.push(fn),
    };
}

function makeServer() {
    return {
        revision: 'r1',
        pages: [{ id: 1, name: 'Home' }, { id: 2, name: 'Work' }],
        categories: { 1: [{ id: 'infra', name: 'Infra' }], 2: [{ id: 'infra', name: 'Logs' }] },
        bookmarks: [
            {
                name: 'Grafana', url: 'https://grafana.lan', pageId: 1, category: 'infra', tags: ['ops'],
                note: 'n', previewDesc: 'd', openCount: 3, lastOpened: 5, icon: 'g.png',
                previewImage: 'big.png', shortcut: 'G', checkStatus: true,
            },
            { name: 'Later', url: 'https://later.example', pageId: 999999, category: '' },
        ],
    };
}

/** A background context: the helpers, the two new files and optionally background.js. */
function load({ serverUrl = 'http://dash.test', token = '', granted = true, background = false, page = false } = {}) {
    const calls = [];
    const requests = [];
    const tabCalls = [];
    const messages = [];
    const writes = [];
    const server = makeServer();
    const overrides = {};
    const events = { changed: event(), message: event(), granted: event() };
    const sync = {};
    if (serverUrl) sync.serverUrl = serverUrl;
    if (token) sync.writeToken = token;
    const local = {};
    const access = { granted };

    const area = (data, log) => ({
        get: async (keys) => {
            const list = typeof keys === 'string' ? [keys] : keys;
            return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(plain(data[k]))]));
        },
        set: async (values) => {
            log?.push(Object.keys(values));
            Object.assign(data, plain(values));
        },
        remove: async (keys) => {
            for (const key of [].concat(keys)) delete data[key];
        },
    });

    const fetch = async (input, options = {}) => {
        const url = new URL(String(input));
        const key = url.pathname + url.search;
        calls.push(key);
        requests.push({ url, options });
        const override = overrides[url.pathname];
        if (override) return override(url, options);
        if (url.pathname === '/api/data-revision') return jsonResponse({ revision: server.revision });
        if (url.pathname === '/api/pages') return jsonResponse(server.pages);
        if (url.pathname === '/api/categories') {
            const id = url.searchParams.get('page');
            return server.categories[id] ? jsonResponse(server.categories[id]) : jsonResponse({}, 404);
        }
        if (url.pathname === '/api/bookmarks') return jsonResponse(server.bookmarks);
        if (url.pathname === '/api/track-open') return jsonResponse({});
        return jsonResponse({}, 404);
    };

    const chrome = {
        storage: {
            sync: area(sync),
            local: area(local, writes),
            onChanged: events.changed,
        },
        permissions: {
            contains: async () => access.granted,
            onAdded: events.granted,
            onRemoved: event(),
        },
        tabs: {
            update: async (props) => { tabCalls.push(['update', plain(props)]); },
            create: async (props) => { tabCalls.push(['create', plain(props)]); },
            query: async () => [],
        },
        runtime: {
            sendMessage: async (message) => { messages.push(plain(message)); return { state: 'fresh' }; },
            onMessage: events.message,
            onInstalled: event(),
            onStartup: event(),
            getManifest: () => ({ action: { default_title: 'nextDash' } }),
        },
        action: {
            setBadgeBackgroundColor: () => {},
            setBadgeText: () => {},
            setTitle: () => {},
        },
        commands: { onCommand: event() },
        contextMenus: { onClicked: event() },
    };

    const context = vm.createContext({
        chrome, fetch, URL, AbortSignal, setTimeout, clearTimeout,
        console: { log() {}, warn() {}, error() {} },
    });
    const files = ['save-common.js', 'search/index-store.js', 'search/open-bookmark.js'];
    if (background) files.push('background.js');
    for (const file of files) {
        vm.runInContext(fs.readFileSync(path.join(EXT, file), 'utf8'), context, { filename: file });
    }
    // The tests of trackOpen and openBookmark run as the background unless asked.
    if (!page) context.nextDashIsBackground = true;

    return {
        api: context, calls, requests, tabCalls, messages, writes, server, overrides, events, sync, local, access,
    };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('the first refresh stores bookmarks, pages and categories', async () => {
    const t = load();
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'updated' });
    const index = plain(await t.api.readSearchIndex());
    assert.strictEqual(index.serverUrl, 'http://dash.test');
    assert.strictEqual(index.revision, 'r1');
    assert.ok(index.fetchedAt > 0);
    assert.deepStrictEqual(index.pages, [{ id: 1, name: 'Home' }, { id: 2, name: 'Work' }]);
    assert.deepStrictEqual(index.categories, { '1::infra': 'Infra', '2::infra': 'Logs' });
    assert.deepStrictEqual([...index.categoryOrder].sort(), ['1::infra', '2::infra']);
    assert.deepStrictEqual(index.bookmarks[0], {
        name: 'Grafana', url: 'https://grafana.lan', tags: ['ops'], note: 'n', previewDesc: 'd',
        openCount: 3, lastOpened: 5, pageId: 1, category: 'infra', icon: 'g.png',
    });
    assert.strictEqual(index.bookmarks[1].pageId, 999999);
    assert.ok(!t.calls.includes('/api/categories?page=999999'));
    assert.ok(t.local.searchIndexCheckedAt > 0);
    assert.deepStrictEqual(t.writes.filter((keys) => keys.includes('searchIndex')).length, 1);
    assert.ok(t.requests.every((r) => r.options.signal), 'every fetch has a timeout');
    assert.strictEqual(t.calls[0], '/api/data-revision');
});

test('the same revision asks for the revision only', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    t.calls.length = 0;
    delete t.local.searchIndexCheckedAt;
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'fresh' });
    assert.deepStrictEqual(t.calls, ['/api/data-revision']);
    assert.ok(t.local.searchIndexCheckedAt > 0);
});

test('a copy older than an hour is fetched in full', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    t.calls.length = 0;
    const now = Date.now() + HOUR + 1;
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex({ now })), { state: 'updated' });
    assert.ok(t.calls.includes('/api/bookmarks?all=true'));
});

test('a new revision is fetched in full', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    t.server.revision = 'r2';
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'updated' });
    assert.strictEqual((await t.api.readSearchIndex()).revision, 'r2');
});

test('two at once share one check', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    t.calls.length = 0;
    await Promise.all([t.api.refreshSearchIndex(), t.api.refreshSearchIndex()]);
    assert.strictEqual(t.calls.filter((c) => c === '/api/data-revision').length, 1);
});

test('a failed check is released, the next one runs', async () => {
    const t = load();
    t.overrides['/api/data-revision'] = () => { throw new TypeError('Failed to fetch'); };
    const both = await Promise.all([t.api.refreshSearchIndex(), t.api.refreshSearchIndex()]);
    assert.deepStrictEqual(plain(both), [{ state: 'offline' }, { state: 'offline' }]);
    delete t.overrides['/api/data-revision'];
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'updated' });
});

test('again waits for the running check and then checks once more', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    t.calls.length = 0;
    await Promise.all([t.api.refreshSearchIndex(), t.api.refreshSearchIndex({ again: true })]);
    assert.strictEqual(t.calls.filter((c) => c === '/api/data-revision').length, 2);
});

const failures = [
    ['categories answer 500', '/api/categories', () => jsonResponse({}, 500), 'error'],
    ['fetch throws a TypeError', '/api/bookmarks', () => { throw new TypeError('Failed to fetch'); }, 'offline'],
    ['fetch times out', '/api/pages', () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); }, 'offline'],
    ['fetch is aborted', '/api/pages', () => { throw Object.assign(new Error('a'), { name: 'AbortError' }); }, 'offline'],
    ['bookmarks answer 200 with HTML', '/api/bookmarks', () => jsonResponse('<html>Sign in</html>'), 'error'],
    ['bookmarks answer an object', '/api/bookmarks', () => jsonResponse({ login: true }), 'error'],
    ['pages answer an object', '/api/pages', () => jsonResponse({}), 'error'],
    ['the revision is missing', '/api/data-revision', () => jsonResponse({ ok: true }), 'error'],
];
for (const [name, pathname, answer, state] of failures) {
    test(`${name}: ${state}, the stored copy stays`, async () => {
        const t = load();
        await t.api.refreshSearchIndex();
        const before = JSON.stringify(t.local);
        t.server.revision = 'r2';
        t.overrides[pathname] = answer;
        assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state });
        assert.strictEqual(JSON.stringify(t.local), before);
    });
}

test('no server and no access', async () => {
    const none = load({ serverUrl: '' });
    assert.deepStrictEqual(plain(await none.api.refreshSearchIndex()), { state: 'no_server' });
    const blocked = load({ granted: false });
    assert.deepStrictEqual(plain(await blocked.api.refreshSearchIndex()), { state: 'no_access' });
    assert.deepStrictEqual(blocked.calls, []);
});

test('a server change during the fetch writes nothing', async () => {
    const t = load();
    t.overrides['/api/bookmarks'] = () => {
        t.sync.serverUrl = 'http://other.test';
        return jsonResponse(t.server.bookmarks);
    };
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'error' });
    assert.ok(!('searchIndex' in t.local));
});

test('a new server gets its own check while the old one still runs', async () => {
    const t = load();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    t.overrides['/api/bookmarks'] = async (url) => {
        if (url.host === 'dash.test') await held;
        return jsonResponse(t.server.bookmarks);
    };
    const old = t.api.refreshSearchIndex();
    await settle();
    t.sync.serverUrl = 'http://other.test';
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'updated' });
    release();
    assert.deepStrictEqual(plain(await old), { state: 'error' });
    assert.strictEqual(t.local.searchIndex.serverUrl, 'http://other.test');
});

test('the copy of another server is not read, and clear removes it', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    t.sync.serverUrl = 'http://other.test';
    assert.strictEqual(await t.api.readSearchIndex(), null);
    delete t.sync.serverUrl;
    assert.strictEqual(await t.api.readSearchIndex(), null);
    await t.api.clearSearchIndex();
    assert.deepStrictEqual(t.local, {});
});

test('pages without id 1: nothing is invented', async () => {
    const t = load();
    t.server.pages = [{ id: 2, name: 'Work' }];
    assert.deepStrictEqual(plain(await t.api.refreshSearchIndex()), { state: 'updated' });
    assert.ok(!t.calls.includes('/api/categories?page=1'));
});

test('javascript: and data: are not opened', async () => {
    const t = load();
    for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', ' java\tscript:alert(1)', 'data:text/html,x', '', undefined]) {
        assert.strictEqual(await t.api.openBookmark({ url, pageId: 1 }, 'currentTab'), false, String(url));
    }
    assert.deepStrictEqual(t.tabCalls, []);
    assert.deepStrictEqual(t.calls, []);
});

test('the three dispositions, and https for a bare address', async () => {
    const t = load({ token: 'secret' });
    assert.strictEqual(await t.api.openBookmark({ url: 'example.com', pageId: 2 }, 'currentTab'), true);
    await t.api.openBookmark({ url: 'https://a.test', pageId: 1 }, 'newForegroundTab');
    await t.api.openBookmark({ url: 'https://b.test', pageId: 1 }, 'newBackgroundTab');
    assert.deepStrictEqual(t.tabCalls, [
        ['update', { url: 'https://example.com' }],
        ['create', { url: 'https://a.test', active: true }],
        ['create', { url: 'https://b.test', active: false }],
    ]);
    await settle();
    const tracked = t.requests.filter((r) => r.url.pathname === '/api/track-open');
    assert.strictEqual(tracked.length, 3);
    // The stored address, not the one with https:// added.
    assert.deepStrictEqual(JSON.parse(tracked[0].options.body), { pageId: 2, url: 'example.com', index: -1 });
    assert.strictEqual(tracked[0].options.method, 'POST');
    assert.strictEqual(tracked[0].options.headers['X-NextDash-Token'], 'secret');
    assert.ok(tracked[0].options.signal);
});

test('a tab that cannot be opened gives false', async () => {
    const t = load();
    t.api.chrome.tabs.update = async () => { throw new Error('Illegal URL'); };
    assert.strictEqual(await t.api.openBookmark({ url: 'file:///etc/hosts', pageId: 1 }, 'currentTab'), false);
});

test('trackOpen does not throw', async () => {
    const t = load();
    t.overrides['/api/track-open'] = () => { throw new TypeError('Failed to fetch'); };
    await t.api.trackOpen({ url: 'https://a.test', pageId: 1 });
    await t.api.trackOpen(undefined);
});

test('another page sends messages to the background', async () => {
    const t = load({ page: true });
    await t.api.openBookmark({ url: 'example.com', pageId: 2, name: 'x' }, 'newForegroundTab');
    assert.deepStrictEqual(plain(await t.api.requestIndexRefresh()), { state: 'fresh' });
    assert.deepStrictEqual(t.messages, [
        { type: 'nextdash:track-open', bookmark: { pageId: 2, url: 'example.com' } },
        { type: 'nextdash:search-refresh' },
    ]);
    assert.deepStrictEqual(t.calls, []);
    t.api.chrome.runtime.sendMessage = async () => { throw new Error('no receiver'); };
    assert.deepStrictEqual(plain(await t.api.requestIndexRefresh()), { state: 'error' });
});

function ask(t, message) {
    return new Promise((resolve) => {
        const open = t.events.message.listeners[0](message, {}, (answer) => resolve(plain(answer)));
        if (open !== true) resolve(open);
    });
}

test('background: the two messages are answered, others left alone', async () => {
    const t = load({ background: true, page: true });
    assert.strictEqual(t.api.nextDashIsBackground, true);
    assert.strictEqual(t.events.message.listeners.length, 1);
    assert.deepStrictEqual(await ask(t, { type: 'nextdash:search-refresh' }), { state: 'updated' });
    await ask(t, { type: 'nextdash:track-open', bookmark: { pageId: 1, url: 'https://a.test' } });
    assert.ok(t.calls.includes('/api/track-open'));
    assert.strictEqual(await ask(t, { type: 'other' }), undefined);
    assert.strictEqual(await ask(t, null), undefined);
});

test('background: another server drops the copy and fetches again', async () => {
    const t = load({ background: true });
    await t.api.refreshSearchIndex();
    t.sync.serverUrl = 'http://other.test';
    const changed = (oldValue, newValue) => t.events.changed.listeners.forEach(
        (fn) => fn({ serverUrl: { oldValue, newValue } }, 'sync'));
    changed('http://dash.test', 'http://other.test');
    await settle();
    assert.strictEqual(t.local.searchIndex.serverUrl, 'http://other.test');

    delete t.sync.serverUrl;
    changed('http://other.test', undefined);
    await settle();
    assert.ok(!('searchIndex' in t.local));
});

test('background: a trailing slash is the same server', async () => {
    const t = load({ background: true });
    await t.api.refreshSearchIndex();
    t.calls.length = 0;
    t.events.changed.listeners.forEach((fn) => fn(
        { serverUrl: { oldValue: 'http://dash.test', newValue: 'http://dash.test/' } }, 'sync'));
    await settle();
    assert.deepStrictEqual(t.calls, []);
    assert.ok(t.local.searchIndex);
});

test('background: granted access refreshes', async () => {
    const t = load({ background: true });
    t.events.granted.listeners.forEach((fn) => fn({}));
    await settle();
    assert.ok(t.local.searchIndex);
});

test('background: a save refreshes, and a failing refresh leaves it saved', async () => {
    const t = load({ background: true });
    // What the save itself does is covered elsewhere.
    vm.runInContext(`
        resolveSaveTarget = async () => ({ pageId: '1', category: '', pageName: 'Home', categoryName: '' });
        quickCheckBookmark = async () => null;
        fetchBookmarkExtras = async () => ({});
        postAddBookmark = async () => ({ ok: true, status: 201 });
        reportQuickSave = async () => {};
    `, t.api);
    assert.deepStrictEqual(plain(await t.api.quickSaveBookmark('A', 'https://a.test')), { ok: true });
    await settle();
    assert.ok(t.local.searchIndex);

    // A refresh that never answers does not hold the save up.
    t.overrides['/api/data-revision'] = () => new Promise(() => {});
    assert.deepStrictEqual(plain(await t.api.quickSaveBookmark('A', 'https://a.test')), { ok: true });
});

(async () => {
    let failed = 0;
    for (const [name, fn] of tests) {
        try {
            await fn();
            console.log(`ok - ${name}`);
        } catch (error) {
            failed += 1;
            console.log(`FAIL - ${name}\n  ${error.stack || error.message}`);
        }
    }
    console.log(`\n${tests.length - failed}/${tests.length} passed`);
    process.exitCode = failed ? 1 : 0;
})();
