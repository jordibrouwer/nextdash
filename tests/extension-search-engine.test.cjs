'use strict';

/**
 * The extension ranks like the dashboard (the synced fuzzy-search.js) and adds
 * typo guesses under the real hits only when there are fewer than five.
 *
 * Run with: node tests/extension-search-engine.test.cjs
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const ctx = vm.createContext({});
for (const file of ['i18n.js', 'search/fuzzy-search.js', 'search/typo-match.js', 'search/search-engine.js']) {
    const full = path.join(__dirname, '..', 'extension', file);
    vm.runInContext(fs.readFileSync(full, 'utf8'), ctx, { filename: full });
}
const Engine = vm.runInContext('ExtensionSearchEngine', ctx);
const Fuzzy = vm.runInContext('FuzzySearchComponent', ctx);
const typoSearch = vm.runInContext('typoSearch', ctx);
const fold = (s) => Fuzzy.prototype.fold(s);

const index = {
    bookmarks: [
        { name: 'Grafana', url: 'https://grafana.lan', pageId: 1, category: 'infra' },
        { name: 'Graylog', url: 'https://logs.lan', pageId: 2, category: 'infra' },
        { name: 'Météo', url: 'https://weather.example', pageId: 1, category: '', tags: ['forecast'] },
        { name: 'Later', url: 'https://later.example', pageId: 999999, category: '', note: 'grafonola' },
    ],
    pages: [{ id: 1, name: 'Home' }, { id: 2, name: 'Work' }],
    categories: { '1::infra': 'Infra', '2::infra': 'Logs' },
};
const engine = new Engine(index);
// Arrays from the vm context have another prototype, hence Array.from.
const namesOf = (eng, q) => Array.from(eng.search(q), (r) => r.bookmark.name);
const names = (q) => namesOf(engine, q);

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('typos are forgiven', () => {
    assert.deepStrictEqual(names('grafna'), ['Grafana']);      // letter missing
    assert.deepStrictEqual(names('garfana'), ['Grafana']);     // swapped = one error
    assert.deepStrictEqual(names('meteoo'), ['Météo']);
    assert.deepStrictEqual(names('forcast'), ['Météo']);       // tag
    assert.deepStrictEqual(names('gfa'), []);                  // under 4 characters
});

test('two errors need the right first letter', () => {
    assert.strictEqual(typoSearch('xrafanna', index.bookmarks, fold).length, 0);
    assert.strictEqual(typoSearch('grafanno', index.bookmarks, fold)[0].bookmark.name, 'Grafana');
});

test('notes are left out of the typo layer', () => {
    assert.ok(!names('grafonla').includes('Later'));
});

test('every word of the query has to fit', () => {
    assert.deepStrictEqual(names('grafna weathr'), []);
    assert.deepStrictEqual(names('meteoo forcast'), ['Météo']);
});

test('the domain counts, without its last label', () => {
    assert.deepStrictEqual(names('wether'), ['Météo']);
    assert.strictEqual(typoSearch('exampel', index.bookmarks, fold).length, 0);
});

test('rows carry their place, reason and typo flag', () => {
    assert.strictEqual(engine.search('grafana')[0].place, 'Home › Infra');
    assert.strictEqual(engine.search('graylog')[0].place, 'Work › Logs');
    assert.strictEqual(engine.search('meteo')[0].place, 'Home');
    assert.strictEqual(engine.search('later')[0].place, 'Unsorted');
    assert.strictEqual(engine.search('grafana')[0].typo, false);
    assert.strictEqual(engine.search('grafana')[0].reason, '');
    assert.strictEqual(engine.search('forecast')[0].reason, '#forecast');
});

const many = (names_) => new Engine({
    bookmarks: names_.map((name, i) => ({ name, url: `https://h${i}.lan`, pageId: 1, category: '' })),
    pages: index.pages,
    categories: {},
});

test('five real hits leave no room for a guess', () => {
    const eng = many(['Proxmox 1', 'Proxmox 2', 'Proxmox 3', 'Proxmox 4', 'Proxmox 5', 'Proxnox']);
    assert.strictEqual(typoSearch('proxmox', eng.index.bookmarks, fold).length, 6);
    const rows = eng.search('proxmox');
    assert.strictEqual(rows.length, 5);
    assert.ok(rows.every((r) => !r.typo));
});

test('four real hits are followed by guesses, none twice', () => {
    const eng = many(['Proxnox', 'Proxmox 1', 'Proxmox 2', 'Proxmox 3', 'Proxmox 4']);
    const rows = eng.search('proxmox');
    assert.deepStrictEqual(Array.from(rows, (r) => r.typo), [false, false, false, false, true]);
    assert.strictEqual(rows[4].bookmark.name, 'Proxnox');
    assert.strictEqual(new Set(rows.map((r) => r.bookmark)).size, 5);
});

test('guesses order by distance, then opens, then name', () => {
    const marks = [
        { name: 'Proxnox far', url: 'https://a.lan' },
        { name: 'Proxmox close', url: 'https://e.lan' },
        { name: 'Proxnox b', url: 'https://b.lan' },
        { name: 'Proxnox a', url: 'https://c.lan' },
        { name: 'Proxnox often', url: 'https://d.lan', openCount: 3 },
    ];
    const found = typoSearch('proxmoxx', marks, fold);
    assert.deepStrictEqual(Array.from(found, (r) => r.bookmark.name),
        ['Proxmox close', 'Proxnox often', 'Proxnox a', 'Proxnox b', 'Proxnox far']);
});

test('real hits keep the dashboard order', () => {
    const bookmarks = [
        { name: 'My mail box', url: 'https://a.lan' },
        { name: 'Webmail', url: 'https://b.lan' },
        { name: 'Mail', url: 'https://c.lan' },
        { name: 'Mailcow', url: 'https://d.lan', openCount: 9 },
        { name: 'Inbox', url: 'https://mail.example' },
        { name: 'Post', url: 'https://e.lan', tags: ['mail'] },
    ];
    const eng = new Engine({ bookmarks, pages: [], categories: {} });
    const expected = Array.from(new Fuzzy(bookmarks).handleFuzzy('mail'), (r) => r.bookmark.name);
    assert.deepStrictEqual(namesOf(eng, 'mail'), expected);
    assert.deepStrictEqual(Array.from(eng.search('mail', 2), (r) => r.bookmark.name), expected.slice(0, 2));
});

test('a space after the word changes nothing', () => {
    assert.strictEqual(engine.search('grafana ')[0].typo, false);
});

test('words from different fields without a typo are not called a guess', () => {
    const rows = engine.search('meteo forecast');
    assert.strictEqual(rows[0].bookmark.name, 'Météo');
    assert.strictEqual(rows[0].typo, false);
});

test('an empty query gives nothing', () => {
    assert.deepStrictEqual(names('   '), []);
});

let failed = 0;
for (const [name, fn] of tests) {
    try {
        fn();
        console.log(`ok - ${name}`);
    } catch (err) {
        failed += 1;
        console.error(`not ok - ${name}\n  ${err.message}`);
    }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
