/**
 * Quick launch, the parts that need no page: which bookmarks the panel holds,
 * and when a moving mouse has drawn enough circles.
 *
 * Kept apart from quick-launch.js so both can be called on their own in a test.
 */
(function (global) {
    'use strict';

    const FULL_TURN = Math.PI * 2;
    /** A step shorter than this is a tremor, not a movement. */
    const MIN_STEP = 10;
    /** Turning only counts inside this window, in milliseconds, longer when more circles are asked. */
    const WINDOW_MS = 1600;
    const WINDOW_PER_TURN_MS = 1200;
    /** A mouse that stood still this long starts again. */
    const PAUSE_MS = 500;
    /** Nothing counts, and nothing shows, before this much has been turned one way: most of a circle. */
    const ARM_TURN = Math.PI * 1.7;
    /** A circle narrower than this is a wobble; wider than this is a sweep across the screen. */
    const MIN_SIZE = 60;
    const MAX_SIZE = 420;
    /** Narrow side against wide side: a flat loop is travel there and back. */
    const MIN_ASPECT = 0.65;
    /** How far the distance to the middle may vary on average. A drawn circle stays under it, a rectangle does not. */
    const MAX_UNEVEN = 0.08;
    /** The pointer has to go round the middle, not only change direction. */
    const MIN_AROUND = Math.PI * 1.2;
    /** A shaky moment inside a good circle is forgiven for this many steps. */
    const MAX_MISSES = 3;
    /** A turn sharper than this (115 degrees) is a reversal: a shake, not a circle. It forgets what came before. */
    const MAX_TURN = 2;

    /** An angle brought back to between -180 and 180 degrees. */
    const wrap = (angle) => {
        let delta = angle;
        while (delta > Math.PI) delta -= FULL_TURN;
        while (delta <= -Math.PI) delta += FULL_TURN;
        return delta;
    };

    /** Whether these positions lie on a circle or a round enough oval. */
    function isRound(loop) {
        const xs = loop.map((point) => point.x);
        const ys = loop.map((point) => point.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const width = Math.max(...xs) - minX;
        const height = Math.max(...ys) - minY;
        const size = Math.max(width, height);
        if (size < MIN_SIZE || size > MAX_SIZE || Math.min(width, height) / size < MIN_ASPECT) return false;
        // Measured as if the oval around the path were a circle of radius 1.
        const units = loop.map((point) => [
            (point.x - minX - width / 2) / (width / 2),
            (point.y - minY - height / 2) / (height / 2),
        ]);
        const radii = units.map(([x, y]) => Math.hypot(x, y));
        const mean = radii.reduce((sum, r) => sum + r, 0) / radii.length;
        const uneven = radii.reduce((sum, r) => sum + Math.abs(r - mean), 0) / radii.length;
        if (uneven > MAX_UNEVEN * mean) return false;
        let around = 0;
        for (let i = 1; i < units.length; i += 1) {
            around += wrap(Math.atan2(units[i][1], units[i][0]) - Math.atan2(units[i - 1][1], units[i - 1][0]));
        }
        return Math.abs(around) >= MIN_AROUND;
    }

    const hasUrl = (bookmark) => Boolean(bookmark && /^https?:/i.test(String(bookmark.url || '').trim()));
    const opens = (bookmark) => Number(bookmark?.openCount) || 0;
    const lastOpened = (bookmark) => Number(bookmark?.lastOpened) || 0;

    /**
     * The tiles, in order.
     *
     * `bookmarks` come in the order the dashboard wants them to win: the page on
     * screen first, then the rest. A bookmark whose address is already in the
     * list is skipped, so the same link on two pages is one tile.
     *
     * `added` are the addresses put in by hand. They come first, in the order
     * they were added, whatever the source and whether or not they are hidden.
     *
     * source "pinned": the pinned ones. "top": the most opened, pinned or not.
     * "mix" (the default): pinned first, then the most opened that are not
     * pinned, up to `count`.
     *
     * Returns [{ bookmark, group }] with group "added", "pinned" or "top".
     */
    function buildList(bookmarks, options) {
        const source = options?.source === 'pinned' || options?.source === 'top' ? options.source : 'mix';
        const count = Math.max(1, Math.min(12, Math.floor(Number(options?.count)) || 12));
        const hidden = new Set((options?.hidden || []).map((url) => String(url).trim()));
        const addedUrls = (options?.added || []).map((url) => String(url).trim()).filter(Boolean);
        const addedSet = new Set(addedUrls);

        const seen = new Set();
        const pool = [];
        const added = new Map();
        (Array.isArray(bookmarks) ? bookmarks : []).forEach((bookmark) => {
            if (!hasUrl(bookmark)) return;
            const url = String(bookmark.url).trim();
            if (seen.has(url)) return;
            seen.add(url);
            if (addedSet.has(url)) {
                added.set(url, bookmark);
                return;
            }
            if (hidden.has(url)) return;
            pool.push(bookmark);
        });
        const first = addedUrls.filter((url) => added.has(url))
            .map((url) => ({ bookmark: added.get(url), group: 'added' }))
            .slice(0, count);
        const room = count - first.length;
        if (room <= 0) return first;

        const mostOpened = (list) => list
            .map((bookmark, order) => ({ bookmark, order }))
            .filter((entry) => opens(entry.bookmark) > 0)
            .sort((a, b) => opens(b.bookmark) - opens(a.bookmark)
                || lastOpened(b.bookmark) - lastOpened(a.bookmark)
                || a.order - b.order)
            .map((entry) => entry.bookmark);

        const pinned = pool.filter((bookmark) => bookmark.pinned === true);
        if (source === 'pinned') {
            return first.concat(pinned.slice(0, room).map((bookmark) => ({ bookmark, group: 'pinned' })));
        }
        if (source === 'top') {
            return first.concat(mostOpened(pool).slice(0, room).map((bookmark) => ({
                bookmark,
                group: bookmark.pinned === true ? 'pinned' : 'top',
            })));
        }
        const head = pinned.slice(0, room).map((bookmark) => ({ bookmark, group: 'pinned' }));
        const rest = mostOpened(pool.filter((bookmark) => bookmark.pinned !== true))
            .slice(0, room - head.length)
            .map((bookmark) => ({ bookmark, group: 'top' }));
        return first.concat(head, rest);
    }

    /**
     * Counts the circles a pointer draws.
     *
     * feed(x, y, t) takes each pointer position and answers how far along the
     * gesture is, 0 to 1. At 1 the caller opens the panel and calls reset().
     *
     * The answer stays 0 until the last turn, or nearly, lies on a
     * circle: moving from one place to another bends and curves, but does not
     * do that. From then on the turning counts for as long as the path stays
     * round, clockwise and anticlockwise both.
     */
    function createRecognizer(initial) {
        let turns = 1.5;
        let points = [];
        let heading = 0;
        let previousDirection = null;
        let since = null;
        let misses = 0;
        let value = 0;

        function reset() {
            points = [];
            heading = 0;
            previousDirection = null;
            forget();
        }

        function forget() {
            since = null;
            misses = 0;
            value = 0;
        }

        function setTurns(next) {
            const wanted = Number(next);
            if (wanted >= 1 && wanted <= 3) turns = wanted;
        }

        function feed(x, y, now) {
            let last = points[points.length - 1];
            if (last && now - last.t > PAUSE_MS) {
                reset();
                last = null;
            }
            if (last && Math.hypot(x - last.x, y - last.y) < MIN_STEP) return value;
            if (last) {
                const direction = Math.atan2(y - last.y, x - last.x);
                if (previousDirection !== null) {
                    const delta = wrap(direction - previousDirection);
                    if (Math.abs(delta) > MAX_TURN) {
                        points = [last];
                        heading = 0;
                        last.h = 0;
                        forget();
                    } else {
                        heading += delta;
                    }
                }
                previousDirection = direction;
            }
            points.push({ x, y, t: now, h: heading });
            const windowMs = Math.max(WINDOW_MS, turns * WINDOW_PER_TURN_MS);
            points = points.filter((point) => now - point.t < windowMs);
            value = measure();
            return value;
        }

        function measure() {
            // The shortest tail that turned far enough: where it starts, any
            // travel to the circle has been left behind.
            let start = points.length - 1;
            while (start >= 0 && Math.abs(heading - points[start].h) < ARM_TURN) start -= 1;
            if (start >= 0 && isRound(points.slice(start))) {
                misses = 0;
                if (since === null) since = points[start].t;
            } else {
                misses += 1;
                if (since === null || misses > MAX_MISSES) {
                    forget();
                    return 0;
                }
            }
            const first = points.find((point) => point.t >= since);
            return Math.min(1, Math.abs(heading - first.h) / (turns * FULL_TURN));
        }

        setTurns(initial?.turns);
        return { feed, reset, setTurns, progress: () => value };
    }

    global.QuickLaunchCore = { buildList, createRecognizer };
}(window));
