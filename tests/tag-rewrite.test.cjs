// Rename/remove of a tag over every bookmark, and its undo (shared/tag-rewrite.js).
const assert = require('node:assert');
globalThis.window = globalThis;
require('../static/js/shared/tag-rewrite.js');

async function run(from, to, answer, failPages = []) {
    const out = { done: [], said: [], patches: [] };
    globalThis.nextDashFetch = async (url, options) => {
        const body = JSON.parse(options.body);
        if (url === '/api/tags/rewrite') return { ok: true, json: async () => answer };
        out.patches.push(body);
        return { ok: !failPages.includes(body.page), status: 500 };
    };
    let undo = null;
    const dash = {
        showNotification: (message, type, options) => {
            out.said.push([type, message]);
            undo = options.undoCallback || undo;
        },
    };
    await window.TagRewrite.rewrite(dash, from, to, { onDone: (detail) => { out.done.push(detail); } });
    out.said = [];
    await undo();
    return out;
}

const row = (pageId, extra = {}) => ({ pageId, url: 'https://a.example/', tags: ['lab'], ...extra });

(async () => {
    // The caller follows the name the server stored, not the one typed.
    let r = await run('lab', 'home lab', { to: 'home-lab', changed: [row(1)] });
    assert.deepEqual(r.done, [
        { from: 'lab', to: 'home-lab', undone: false },
        { from: 'lab', to: 'home-lab', undone: true },
    ]);
    // An older server does not answer it; removed is null either way.
    r = await run('lab', 'other', { changed: [row(1)] });
    assert.equal(r.done[0].to, 'other');
    for (const answer of [{ to: '', changed: [row(1)] }, { changed: [row(1)] }]) {
        r = await run('lab', null, answer);
        assert.equal(r.done[0].to, null);
    }

    // One URL twice on a page: the undo says which copy each list is for.
    r = await run('lab', 'x', { to: 'x', changed: [row(1), row(1, { occurrence: 1, tags: ['lab', 'two'] })] });
    assert.deepEqual(r.patches, [{
        page: 1,
        updates: [
            { url: 'https://a.example/', fields: { tags: ['lab'] } },
            { url: 'https://a.example/', fields: { tags: ['lab', 'two'] }, occurrence: 1 },
        ],
    }]);

    // One page refuses the undo: the others are still put back and shown.
    r = await run('lab', 'x', { to: 'x', changed: [row(1), row(2), row(3)] }, [1]);
    assert.deepEqual(r.patches.map((p) => p.page), [1, 2, 3]);
    assert.equal(r.done.at(-1).undone, true);
    assert.deepEqual(r.said, [['error', 'Could not undo that.']]);

    // Nothing went back: the view stays where it is.
    r = await run('lab', 'x', { to: 'x', changed: [row(1)] }, [1]);
    assert.equal(r.done.length, 1);
    assert.deepEqual(r.said, [['error', 'Could not undo that.']]);
    console.log('tag rewrite ok');
})().catch((e) => { console.error(e); process.exit(1); });
