// The featured card asks again for a preview that failed or has no picture yet,
// a few times and not on every render (dashboard/dashboard-featured.js).
const assert = require('node:assert');
globalThis.window = globalThis;
const el = () => ({
    classList: { add() {}, remove() {} }, dataset: {}, style: {}, isConnected: true,
    setAttribute() {}, getAttribute: () => '#', addEventListener() {}, append() {}, insertBefore() {},
    replaceChildren(...kids) { this.kids = kids; },
});
globalThis.document = { createElement: el };
require('../static/js/dashboard/dashboard-featured.js');

let clock = 1_000_000;
Date.now = () => clock;

async function renders(url, answers, step) {
    const bookmark = { url, name: 'A', category: 'c', featured: true };
    let asks = 0;
    let media = null;
    const d = {
        settings: {},
        bookmarks: [bookmark],
        preview: {
            resolvePreviewImageSrc: (src) => src || '',
            previewMediaPending: (p) => Boolean(p?.imageSource && !p?.image),
            fetchBookmarkPreviewData: async () => answers[Math.min(asks++, answers.length - 1)],
        },
    };
    for (let i = 0; i < 8; i += 1) {
        const row = { ...el(), querySelector: () => el(), insertBefore: (node) => { media = node; } };
        window.DashboardFeatured.decorate(d, row, bookmark, 'c');
        await new Promise((resolve) => setImmediate(resolve));
        clock += step;
    }
    return { asks, picture: media.kids?.[0]?.src || '' };
}

(async () => {
    const good = { image: '/p.png', imageSource: 'x' };
    assert.deepEqual(await renders('https://failed.example/', [null, good], 5000), { asks: 2, picture: '/p.png' });
    assert.deepEqual(await renders('https://pending.example/', [{ imageSource: 'x' }, good], 5000), { asks: 2, picture: '/p.png' });
    // A site without a preview: a complete answer once, a failing one three times.
    assert.equal((await renders('https://none.example/', [{ image: '', imageSource: '' }], 5000)).asks, 1);
    assert.equal((await renders('https://down.example/', [null], 5000)).asks, 3);
    // A burst of renders does not use the tries up.
    assert.equal((await renders('https://burst.example/', [null], 10)).asks, 1);
    console.log('featured preview asks ok');
})().catch((e) => { console.error(e); process.exit(1); });
