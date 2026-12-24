'use strict';

/**
 * The address bar: "nd" and a few letters.
 *
 * Run with: node tests/extension-omnibox.test.cjs
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const EXT = path.join(__dirname, '..', 'extension');
const CHROMIUM = 'chrome-extension://abc/';
const FIREFOX = 'moz-extension://abc/';
const SETTINGS = `${CHROMIUM}popup.html#settings`;

// Values made inside the vm context have other prototypes.
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function jsonResponse(body, status = 200) {
    return { ok: status >= 200 && status < 300, status, json: async () => structuredClone(body) };
}

function event() {
    const listeners = [];
    return { listeners, addListener: (fn) => listeners.push(fn) };
}

function bookmark(name, url, extra = {}) {
    return { name, url, pageId: 1, category: '', ...extra };
}

/** background.js with everything its importScripts names, as Chromium runs it. */
function load({
    bookmarks, serverUrl = 'http://dash.test', base = CHROMIUM, omnibox = true,
    locale = 'en',
} = {}) {
    const calls = [];
    const tabCalls = [];
    const defaults = [];
    const events = { started: event(), changed: event(), entered: event(), storage: event() };
    const sync = { extensionLocale: locale };
    if (serverUrl) sync.serverUrl = serverUrl;
    const local = {};
    const server = {
        revision: 'r1',
        pages: [{ id: 1, name: 'Home' }, { id: 2, name: 'Work' }],
        bookmarks: bookmarks || [
            bookmark('R&D <lab>', 'https://lab.lan'),
            bookmark('R&D <lab>', 'https://lab.lan', { pageId: 2 }),
            bookmark('Grafana', 'https://grafana.lan'),
            bookmark('Grayfish', 'https://grayfish.lan'),
        ],
    };
    const overrides = {};
    const hooks = {};

    const area = (data) => ({
        get: async (keys) => {
            const list = typeof keys === 'string' ? [keys] : keys;
            const found = Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
            await hooks.get?.(list);
            return found;
        },
        set: async (values) => { Object.assign(data, plain(values)); },
        remove: async (keys) => { for (const key of [].concat(keys)) delete data[key]; },
    });

    const fetch = async (input) => {
        const url = new URL(String(input));
        if (url.protocol !== 'http:') {
            return jsonResponse(JSON.parse(fs.readFileSync(path.join(EXT, url.pathname), 'utf8')));
        }
        calls.push(url.pathname);
        if (overrides[url.pathname]) return overrides[url.pathname]();
        if (url.pathname === '/api/data-revision') return jsonResponse({ revision: server.revision });
        if (url.pathname === '/api/pages') return jsonResponse(server.pages);
        if (url.pathname === '/api/categories') return jsonResponse([]);
        if (url.pathname === '/api/bookmarks') return jsonResponse(server.bookmarks);
        if (url.pathname === '/api/track-open') return jsonResponse({});
        return jsonResponse({}, 404);
    };

    const chrome = {
        storage: { sync: area(sync), local: area(local), onChanged: events.storage },
        permissions: { contains: async () => true, onAdded: event(), onRemoved: event() },
        tabs: {
            update: async (props) => { tabCalls.push(['update', plain(props)]); },
            create: async (props) => { tabCalls.push(['create', plain(props)]); },
            query: async () => [],
        },
        runtime: {
            getURL: (file) => base + file,
            sendMessage: async () => ({}),
            onMessage: event(),
            onInstalled: event(),
            onStartup: event(),
            getManifest: () => ({ action: { default_title: 'nextDash' } }),
        },
        action: { setBadgeBackgroundColor: () => {}, setBadgeText: () => {}, setTitle: () => {} },
        commands: { onCommand: event() },
        contextMenus: { onClicked: event() },
    };
    if (omnibox) {
        chrome.omnibox = {
            onInputStarted: events.started,
            onInputChanged: events.changed,
            onInputEntered: events.entered,
            setDefaultSuggestion: (suggestion) => { defaults.push(plain(suggestion)); },
        };
    }

    const context = vm.createContext({
        chrome, fetch, URL, AbortSignal, setTimeout, clearTimeout,
        console: { log() {}, warn() {}, error() {} },
    });
    context.self = context;
    const run = (file) => vm.runInContext(fs.readFileSync(path.join(EXT, file), 'utf8'), context, { filename: file });
    if (base === FIREFOX) {
        // No importScripts there: its manifest lists the same files, and each
        // has run to its end before the next one exists.
        const source = fs.readFileSync(path.join(EXT, 'background.js'), 'utf8');
        const helpers = source.match(/importScripts\(([\s\S]*?)\)/)[1];
        for (const [, file] of helpers.matchAll(/'([^']+)'/g)) run(file);
    } else {
        context.importScripts = (...files) => files.forEach(run);
    }
    run('background.js');

    const t = {
        api: context, calls, tabCalls, defaults, events, sync, local, server, overrides, hooks,
        /** One keystroke; the lists this keystroke's suggest was called with. */
        type(text) {
            const answers = [];
            events.changed.listeners[0](text, (list) => answers.push(plain(list)));
            return answers;
        },
        /** An engine over the stored copy, as omnibox.js builds it. */
        async newEngine() {
            await context.refreshSearchIndex();
            context.storedIndex = await context.readSearchIndex();
            return vm.runInContext('new ExtensionSearchEngine(storedIndex)', context);
        },
        async enter(text, disposition = 'currentTab') {
            tabCalls.length = 0;
            await context.omniboxEnter(text, disposition);
            await settle();
            return tabCalls;
        },
        tracked: () => calls.filter((c) => c === '/api/track-open').length,
    };
    return t;
}

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('the manifest names the keyword', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
    assert.deepStrictEqual(manifest.omnibox, { keyword: 'nd' });
});

test('the listeners are there as soon as the script has run', () => {
    const t = load();
    for (const name of ['started', 'changed', 'entered']) {
        assert.strictEqual(t.events[name].listeners.length, 1, name);
    }
    assert.deepStrictEqual(t.defaults, [{ description: 'Open the best nextDash match' }]);
    assert.ok(JSON.parse(fs.readFileSync(path.join(EXT, 'locales', 'en.json'), 'utf8')).omniboxDefault);
});

test('a browser without an address bar API still starts', () => {
    const t = load({ omnibox: false });
    assert.strictEqual(typeof t.api.omniboxEnter, 'function');
});

test('one suggestion per address, escaped for Chromium only', async () => {
    const t = load();
    const engine = await t.newEngine();
    const xml = plain(t.api.omniboxSuggestions(engine, 'lab', { xml: true }));
    assert.deepStrictEqual(xml, [{ content: 'https://lab.lan', description: 'R&amp;D &lt;lab&gt; — Home' }]);
    const raw = plain(t.api.omniboxSuggestions(engine, 'lab', { xml: false }));
    assert.deepStrictEqual(raw, [{ content: 'https://lab.lan', description: 'R&D <lab> — Home' }]);
});

test('quotes are escaped, control characters go, a nameless one shows its address', async () => {
    const t = load({
        bookmarks: [
            bookmark('quo "a" \'b\'\u0000\u0008\n\uFFFF\uD800 end 😀', 'https://quo.lan'),
            bookmark('', 'https://nameless.lan'),
        ],
    });
    const engine = await t.newEngine();
    assert.strictEqual(t.api.omniboxSuggestions(engine, 'quo', { xml: true })[0].description,
        'quo &quot;a&quot; &apos;b&apos; end 😀 — Home');
    assert.strictEqual(t.api.omniboxSuggestions(engine, 'nameless', { xml: false })[0].description,
        'https://nameless.lan — Home');
});

test('at most six, and none that cannot be opened', async () => {
    const t = load({
        bookmarks: [
            bookmark('item 0', 'javascript:alert(1)'),
            bookmark('item 00', ''),
            ...Array.from({ length: 9 }, (_, i) => bookmark(`item ${i + 1}`, `https://${i}.lan`)),
        ],
    });
    const list = t.api.omniboxSuggestions(await t.newEngine(), 'item', { xml: false });
    assert.strictEqual(list.length, 6);
    assert.ok(list.every((s) => s.content.startsWith('https://')));
});

test('typing suggests, escaped or not by the browser', async () => {
    for (const [base, description] of [[CHROMIUM, 'R&amp;D &lt;lab&gt; — Home'], [FIREFOX, 'R&D <lab> — Home']]) {
        const t = load({ base });
        await t.api.refreshSearchIndex();
        const answers = t.type('lab');
        await settle();
        assert.deepStrictEqual(answers, [[{ content: 'https://lab.lan', description }]]);
    }
});

test('the default suggestion takes the language, escaped for Chromium', async () => {
    const t = load();
    await settle();
    t.api.extT = () => 'A & B';
    t.events.started.listeners[0]();
    await settle();
    assert.deepStrictEqual(t.defaults.at(-1), { description: 'A &amp; B' });
});

test('the default suggestion is in the chosen language before the first search', async () => {
    const nl = JSON.parse(fs.readFileSync(path.join(EXT, 'locales', 'nl.json'), 'utf8'));
    for (const base of [CHROMIUM, FIREFOX]) {
        const t = load({ locale: 'nl', base });
        await settle();
        assert.deepStrictEqual(t.defaults.at(-1), { description: nl.omniboxDefault });
    }
    assert.notStrictEqual(nl.omniboxDefault, 'Open the best nextDash match');
});

test('starting fetches the copy without being waited for', async () => {
    const t = load();
    assert.strictEqual(t.events.started.listeners[0](), undefined);
    await settle();
    assert.ok(t.local.searchIndex);
});

test('no copy yet: suggestions wait for it', async () => {
    const t = load();
    const answers = t.type('graf');
    await settle();
    assert.strictEqual(answers.length, 1);
    assert.strictEqual(answers[0][0].content, 'https://grafana.lan');
});

test('an older keystroke that finishes later suggests nothing', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let first = true;
    t.hooks.get = async (keys) => {
        if (first && keys.includes('searchIndex')) {
            first = false;
            await held;
        }
    };
    const old = t.type('gra');
    await settle();
    const newer = t.type('gray');
    await settle();
    release();
    await settle();
    assert.deepStrictEqual(old, []);
    assert.strictEqual(newer.length, 1);
    assert.strictEqual(newer[0][0].content, 'https://grayfish.lan');
});

test('the engine is built once per stored copy', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    vm.runInContext(`
        globalThis.builds = 0;
        const Real = ExtensionSearchEngine;
        ExtensionSearchEngine = class extends Real {
            constructor(index) { super(index); globalThis.builds += 1; }
        };
    `, t.api);
    for (const text of ['g', 'gr', 'gra']) {
        t.type(text);
        await settle();
    }
    assert.strictEqual(t.api.builds, 1);

    t.local.searchIndex.fetchedAt += 1;
    t.type('graf');
    await settle();
    assert.strictEqual(t.api.builds, 2);

    t.sync.serverUrl = 'http://other.test';
    t.local.searchIndex = { ...t.local.searchIndex, serverUrl: 'http://other.test' };
    t.type('graf');
    await settle();
    assert.strictEqual(t.api.builds, 3);
});

test('Enter on a suggestion, on typed text, and on nothing found', async () => {
    const t = load();
    await t.api.refreshSearchIndex();
    assert.deepStrictEqual(await t.enter('https://grayfish.lan'), [['update', { url: 'https://grayfish.lan' }]]);
    assert.deepStrictEqual(await t.enter('lab', 'newForegroundTab'),
        [['create', { url: 'https://lab.lan', active: true }]]);
    assert.strictEqual(t.tracked(), 2);
    assert.deepStrictEqual(await t.enter('bestaatniet'), [['update', { url: 'http://dash.test/' }]]);
    assert.deepStrictEqual(await t.enter('  ', 'newBackgroundTab'),
        [['create', { url: 'http://dash.test/', active: false }]]);
    assert.strictEqual(t.tracked(), 2);
});

test('a hit that cannot be opened goes to the dashboard', async () => {
    const t = load({ bookmarks: [bookmark('bad', 'javascript:alert(1)')] });
    await t.api.refreshSearchIndex();
    assert.deepStrictEqual(await t.enter('bad'), [['update', { url: 'http://dash.test/' }]]);
});

test('Enter before there is a copy waits for it', async () => {
    const t = load();
    t.tabCalls.length = 0;
    t.events.entered.listeners[0]('grafana', 'currentTab');
    await settle();
    assert.deepStrictEqual(t.tabCalls, [['update', { url: 'https://grafana.lan' }]]);
});

test('no copy to be had: the dashboard', async () => {
    const t = load();
    t.overrides['/api/data-revision'] = () => { throw new TypeError('Failed to fetch'); };
    assert.deepStrictEqual(await t.enter('grafana'), [['update', { url: 'http://dash.test/' }]]);
});

test('no server: the address bar says to set it up, until there is one', async () => {
    const setUp = { description: 'Set up nextDash first: Enter opens the settings' };
    const normal = { description: 'Open the best nextDash match' };
    const t = load({ serverUrl: '' });
    // Before the first keystroke: Firefox reads the text as the list is drawn.
    await settle();
    assert.deepStrictEqual(t.defaults.at(-1), setUp);
    t.events.started.listeners[0]();
    t.type('graf');
    await settle();
    assert.deepStrictEqual(t.defaults.at(-1), setUp);

    t.sync.serverUrl = 'http://dash.test';
    t.events.started.listeners[0]();
    await settle();
    assert.deepStrictEqual(t.defaults.at(-1), normal);

    // Straight away on a change: Firefox draws the line before it says that
    // someone started typing.
    for (const [serverUrl, line] of [['', setUp], ['http://dash.test', normal]]) {
        t.sync.serverUrl = serverUrl;
        t.events.storage.listeners.forEach((fn) => fn({ serverUrl: { newValue: serverUrl } }, 'sync'));
        await settle();
        assert.deepStrictEqual(t.defaults.at(-1), line);
    }
    const en = JSON.parse(fs.readFileSync(path.join(EXT, 'locales', 'en.json'), 'utf8'));
    assert.strictEqual(en.omniboxNoServer, setUp.description);
});

test('no server: the settings', async () => {
    const t = load({ serverUrl: '' });
    assert.deepStrictEqual(await t.enter('grafana'), [['update', { url: SETTINGS }]]);
    assert.deepStrictEqual(await t.enter('grafana', 'newForegroundTab'),
        [['create', { url: SETTINGS, active: true }]]);
    const answers = t.type('graf');
    await settle();
    assert.deepStrictEqual(answers, [[]]);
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
