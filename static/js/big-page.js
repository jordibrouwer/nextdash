/**
 * A page of hundreds of rows: rows well outside the window are not laid out.
 *
 * Every redraw and every question about a size made the browser lay out all of
 * them again, and just after loading, a keystroke waited seconds for that.
 * `content-visibility: auto` lets it skip a row's inside while the row is far
 * away. It also clips what sticks out of a row (hit areas, tooltips, glows), so
 * a row carries the class only while it is far: what can be seen never has it.
 *
 * Below the limit nothing here happens at all.
 */
(function (global) {
    'use strict';

    const LIMIT = 500;
    // The first screenfuls are drawn as always; the observer takes it from there.
    const DRAWN_AT_ONCE = 150;
    const FAR = 'row-far';
    // Tiles, cards and the launcher size their rows by what is in them.
    const UNEVEN = '.layout-tiles, .layout-cards, .layout-launcher, [data-view="tiles"]';

    let root = null;
    let rows = null;
    let watcher = null;

    // What a far row is taken to be: the height of one that is drawn, so the
    // page does not grow or shrink as rows come into sight.
    let rowHeight = 0;

    // contain-intrinsic-size speaks of the content box: the padding comes on
    // top of it, so it is taken off the drawn height here.
    // Once: writing it restyles every row, so it is not chased as rows of
    // slightly different heights pass by.
    function measure(row) {
        if (rowHeight) return;
        const style = getComputedStyle(row);
        const px = (name) => parseFloat(style[name]) || 0;
        const height = row.offsetHeight
            ? parseFloat(style.height) - (style.boxSizing === 'border-box'
                ? px('paddingTop') + px('paddingBottom') + px('borderTopWidth') + px('borderBottomWidth') : 0)
            : 0;
        if (height <= 0) return;
        rowHeight = height;
        root.style.setProperty('--row-far-height', `${height}px`);
    }

    function onSight(entries) {
        const drawn = entries.find((entry) => entry.isIntersecting && entry.boundingClientRect.height > 0);
        if (drawn) measure(drawn.target);
        entries.forEach((entry) => {
            entry.target.classList.toggle(FAR, !entry.isIntersecting);
        });
    }

    function take(row, index) {
        if (row.closest(UNEVEN)) return;
        if (index >= DRAWN_AT_ONCE) row.classList.add(FAR);
        watcher.observe(row);
    }

    function stop() {
        if (!watcher) return;
        watcher.disconnect();
        watcher = null;
        Array.from(rows).forEach((row) => row.classList.remove(FAR));
    }

    function start() {
        // One window height beyond each edge, so a row is whole before it shows.
        watcher = new IntersectionObserver(onSight, { rootMargin: '100% 0px' });
        Array.from(rows).forEach(take);
    }

    function onChange(records) {
        if (rows.length <= LIMIT) {
            stop();
            return;
        }
        if (!watcher) {
            start();
            return;
        }
        const all = Array.from(rows);
        const position = new Map(all.map((row, index) => [row, index]));
        records.forEach((record) => {
            record.removedNodes.forEach((node) => {
                if (node.nodeType !== 1) return;
                if (node.classList.contains('bookmark-link')) watcher.unobserve(node);
                node.querySelectorAll('.bookmark-link').forEach((row) => watcher.unobserve(row));
            });
            record.addedNodes.forEach((node) => {
                if (node.nodeType !== 1) return;
                const added = node.classList.contains('bookmark-link') ? [node] : node.querySelectorAll('.bookmark-link');
                added.forEach((row) => {
                    if (position.has(row)) take(row, position.get(row));
                });
            });
        });
    }

    function bind() {
        root = document.getElementById('dashboard-layout');
        if (!root || !global.IntersectionObserver) return;
        // Live, so counting costs nothing on a small page.
        rows = root.getElementsByClassName('bookmark-link');
        new MutationObserver(onChange).observe(root, { childList: true, subtree: true });
        onChange([]);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
    else bind();
}(typeof window !== 'undefined' ? window : globalThis));
