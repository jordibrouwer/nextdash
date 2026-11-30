/**
 * How often the page asks for things, and how fast this visit loaded.
 *
 * Every timer that fetches on an open dashboard takes its interval from here, so
 * Config → About → Install can list them and "Calmer" can slow them all at
 * once. The choice is this browser's: a wall display can be calm while a laptop
 * is not. The speed figures are read from the browser's own timings and go
 * nowhere unless they are copied.
 */
(function (global) {
    'use strict';

    const KEY = 'nextdashPace';
    // The first screen is what "loading" means: what arrives later is a refresh.
    const SETTLE_MS = 3000;
    const entries = new Map();

    try { global.performance?.setResourceTimingBufferSize?.(2000); } catch (_) { /* older browser */ }

    function factor() {
        try {
            return global.localStorage?.getItem(KEY) === '2' ? 2 : 1;
        } catch (_) {
            return 1;
        }
    }

    function setCalm(on) {
        try {
            if (on) global.localStorage.setItem(KEY, '2');
            else global.localStorage.removeItem(KEY);
            return true;
        } catch (_) {
            return false;
        }
    }

    /**
     * Note a timer and say how long it should wait.
     * @param {string} id one per timer; a second call replaces the first
     * @param {number} baseMs the interval at the normal pace
     * @param {string} [name] shown as is (a widget's title); without it the
     *        list translates the id
     */
    function every(id, baseMs, name) {
        const ms = baseMs * factor();
        entries.set(id, { id, name: name || '', everyMs: ms });
        return ms;
    }

    function drop(id) {
        entries.delete(id);
    }

    /** Fastest first. */
    function list() {
        return [...entries.values()].sort((a, b) => a.everyMs - b.everyMs || a.id.localeCompare(b.id));
    }

    function perMinute() {
        return list().reduce((sum, e) => sum + 60000 / e.everyMs, 0);
    }

    /** This visit's first load, or null where the browser keeps no timings. */
    function figures() {
        const perf = global.performance;
        const nav = perf?.getEntriesByType?.('navigation')?.[0];
        if (!nav || !nav.loadEventEnd) return null;
        const until = nav.loadEventEnd + SETTLE_MS;
        const files = [nav, ...perf.getEntriesByType('resource').filter((r) => r.startTime <= until)];
        let transferred = 0;
        let cached = 0;
        let largest = { name: '', bytes: 0 };
        files.forEach((file) => {
            transferred += file.transferSize || 0;
            if (!file.transferSize && file.decodedBodySize) cached += 1;
            const bytes = file.encodedBodySize || 0;
            if (bytes > largest.bytes) {
                const path = String(file.name).split(/[?#]/)[0].replace(/\/+$/, '');
                largest = { name: path.slice(path.lastIndexOf('/') + 1), bytes };
            }
        });
        return { loadMs: Math.round(nav.loadEventEnd), requests: files.length, transferred, cached, largest };
    }

    global.NextdashPace = { every, drop, list, perMinute, factor, setCalm, figures };
}(typeof window !== 'undefined' ? window : globalThis));
