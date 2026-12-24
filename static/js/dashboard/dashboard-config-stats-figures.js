/**
 * Config → Statistics, the figures behind the panels.
 *
 * Pure functions over bookmarks, health points and timestamps: no DOM, no
 * fetch, no translation. The renderers in dashboard-config-stats.js draw what
 * these return, and the tests call them directly with hand-built data, so a
 * figure can be checked without drawing the panel it sits in.
 *
 * Loaded with the renderers, just before them.
 */
(function (global) {
    'use strict';

    if (typeof global.DashboardConfig !== 'function') return;

    const DAY = 86400000;

    /** Local midnight of the day holding `ts`. */
    const dayStart = (ts) => {
        const d = new Date(ts);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    };

    /** Whole local days from `from` to `to`, safe across a clock change. */
    const daysBetween = (from, to) => Math.round((dayStart(to) - dayStart(from)) / DAY);

    /*
     * A day the server keys on midnight UTC, as local midnight of that same
     * date. Read as a moment, it is still the evening before in the Americas,
     * and every point was drawn a day early.
     */
    const utcDay = (t) => {
        const d = new Date(Number(t));
        return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
    };

    /** How far back the server keeps opens (openLogMaxAgeDays). */
    const OPEN_LOG_DAYS = 400;

    const openLogOf = (b) => (Array.isArray(b?.openLog) ? b.openLog : [])
        .map(Number)
        .filter((ts) => Number.isFinite(ts) && ts > 0);

    /*
     * Hosts that live on the reader's own network rather than the internet:
     * addresses, and the names home networks and tailnets hand out.
     */
    const SELF_HOSTED_SUFFIXES = ['.local', '.lan', '.home', '.internal', '.home.arpa', '.ts.net', '.localhost'];
    const isIPv4 = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
    // A name without a dot ("http://nas") exists only on the reader's own network.
    const isSelfHosted = (host) => !host.includes('.')
        || isIPv4(host)
        || host.startsWith('[')
        || SELF_HOSTED_SUFFIXES.some((suffix) => host.endsWith(suffix));

    Object.assign(global.DashboardConfig.prototype, {

        /**
         * The healthy share per recorded day, one slot per calendar day.
         *
         * Worked out from broken, monitors down and unchecked rather than from
         * the stored healthy count: that count changed meaning in August 2026,
         * when stale and unused stopped counting against a bookmark, so the
         * old points read 28% for a collection with one broken link. The three
         * counts it is worked out from were recorded the same way all along.
         * A day without a point is a gap (null), not a straight line.
         */
        statsHealthySeries(points) {
            const list = (Array.isArray(points) ? points : [])
                .filter((p) => Number(p?.t) > 0)
                .map((p) => ({ ...p, t: utcDay(p.t) }))
                .sort((a, b) => a.t - b.t);
            if (!list.length) return [];
            const first = Number(list[0].t);
            const last = Number(list[list.length - 1].t);
            const out = [];
            const length = daysBetween(first, last) + 1;
            for (let i = 0; i < length; i++) {
                const at = new Date(first);
                at.setDate(at.getDate() + i);
                out.push({ t: at.getTime(), pct: null });
            }
            list.forEach((p) => {
                const n = Number(p.n) || 0;
                if (!n) return;
                const bad = (Number(p.b) || 0) + (Number(p.d) || 0) + (Number(p.u) || 0);
                const slot = out[daysBetween(first, Number(p.t))];
                if (slot) slot.pct = Math.max(0, Math.round(((n - bad) / n) * 100));
            });
            return out;
        },

        /**
         * Opens per period from each bookmark's openLog.
         *
         * The real series: every open, when it happened. Buckets are days up
         * to a month, weeks up to three months and 30-day blocks beyond, the
         * same as the last-used chart, so switching between the two keeps the
         * bars in the same places. `span` is how far back the log reaches,
         * which decides whether this chart is worth showing by default, and
         * `prevTotal` is only given when the log covers the previous window
         * in full: a half-recorded period compared against a whole one would
         * always look like growth.
         */
        statsOpenLogSeries(bookmarks, days, now = Date.now()) {
            const range = Number(days) || 30;
            const bucketDays = range <= 30 ? 1 : (range <= 90 ? 7 : 30);
            const bucketCount = Math.max(1, Math.ceil(range / bucketDays));
            const start = new Date(dayStart(now));
            start.setDate(start.getDate() - (bucketCount * bucketDays - 1));
            const startAt = start.getTime();
            // The oldest bucket can begin before the range does.
            const from = new Date(dayStart(now));
            from.setDate(from.getDate() - (range - 1));
            const fromAt = from.getTime();
            const prevStart = new Date(fromAt);
            prevStart.setDate(prevStart.getDate() - range);
            const prevAt = prevStart.getTime();

            const buckets = new Array(bucketCount).fill(0);
            let total = 0;
            let prev = 0;
            let oldest = 0;
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                openLogOf(b).forEach((ts) => {
                    if (ts > now) return;
                    if (!oldest || ts < oldest) oldest = ts;
                    if (ts >= fromAt) {
                        const idx = Math.min(bucketCount - 1, Math.floor(daysBetween(startAt, ts) / bucketDays));
                        buckets[idx] += 1;
                        total += 1;
                    } else if (ts >= prevAt) {
                        prev += 1;
                    }
                });
            });
            const dates = buckets.map((_, i) => {
                const d = new Date(startAt);
                d.setDate(d.getDate() + i * bucketDays);
                return Math.max(d.getTime(), fromAt);
            });
            const span = oldest ? Math.floor((now - oldest) / DAY) : 0;
            return {
                buckets,
                dates,
                bucketDays,
                span,
                total,
                // Never for a window that starts before what is kept: opens
                // older than that are dropped only when the bookmark is next
                // opened, so a few stragglers can pose as a full period.
                prevTotal: oldest && oldest < prevAt + DAY && daysBetween(prevAt, now) <= OPEN_LOG_DAYS ? prev : null,
            };
        },

        /** The last day of a bar: the day before the next one starts, as the oldest bar can be a short one. */
        statsBucketEnd(series, i) {
            const next = series.dates[i + 1];
            const end = new Date(next || series.dates[i]);
            end.setDate(end.getDate() + (next ? -1 : series.bucketDays - 1));
            return end;
        },

        /** Opens by weekday (Monday first) and hour, in the reader's own time. */
        statsOpenHeatmap(bookmarks) {
            const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
            let total = 0;
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                openLogOf(b).forEach((ts) => {
                    const d = new Date(ts);
                    grid[(d.getDay() + 6) % 7][d.getHours()] += 1;
                    total += 1;
                });
            });
            return { grid, total };
        },

        /** Every bookmark by how long ago it was last opened. */
        statsRecency(bookmarks, now = Date.now()) {
            const bands = { lt7: 0, d7_30: 0, d30_90: 0, gt90: 0, never: 0 };
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const last = Number(b?.lastOpened) || 0;
                if (!last) { bands.never += 1; return; }
                const age = (now - last) / DAY;
                if (age < 7) bands.lt7 += 1;
                else if (age < 30) bands.d7_30 += 1;
                else if (age < 90) bands.d30_90 += 1;
                else bands.gt90 += 1;
            });
            return Object.entries(bands);
        },

        /** Every bookmark by how many times it has been opened. */
        statsOpenCountBands(bookmarks) {
            const bands = { 0: 0, 1: 0, '2-4': 0, '5-9': 0, '10+': 0 };
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const n = Number(b?.openCount) || 0;
                if (n <= 0) bands[0] += 1;
                else if (n === 1) bands[1] += 1;
                else if (n < 5) bands['2-4'] += 1;
                else if (n < 10) bands['5-9'] += 1;
                else bands['10+'] += 1;
            });
            return ['0', '1', '2-4', '5-9', '10+'].map((k) => [k, bands[k]]);
        },

        /**
         * The running share of all opens, bookmark by bookmark from the busiest.
         *
         * One number ("the top ten take 39%") answers one cut; the curve shows
         * every cut at once, and how far it bows from the diagonal is how
         * narrow the habit is.
         */
        statsConcentrationCurve(bookmarks) {
            const opens = (Array.isArray(bookmarks) ? bookmarks : [])
                .map((b) => Number(b?.openCount) || 0)
                .filter((n) => n > 0)
                .sort((a, b) => b - a);
            const total = opens.reduce((sum, n) => sum + n, 0);
            const points = [[0, 0]];
            let running = 0;
            opens.forEach((n, i) => {
                running += n;
                points.push([i + 1, total ? Math.round((running / total) * 100) : 0]);
            });
            const marks = {};
            [1, 5, 10, 20].forEach((rank) => {
                if (rank <= opens.length) marks[rank] = points[rank][1];
            });
            return { points, marks, total, used: opens.length };
        },

        /** Hosts, the self-hosted share and the top-level domains. */
        statsDomains(bookmarks) {
            const hosts = new Map();
            const tlds = new Map();
            let selfHosted = 0;
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                let host = '';
                try {
                    host = new URL(String(b?.url || '')).hostname.toLowerCase();
                } catch {
                    return;
                }
                if (!host) return;
                host = host.replace(/^www\./, '');
                hosts.set(host, (hosts.get(host) || 0) + 1);
                if (isSelfHosted(host)) {
                    selfHosted += 1;
                    return;
                }
                const tld = host.split('.').pop();
                if (tld) tlds.set(tld, (tlds.get(tld) || 0) + 1);
            });
            const byCount = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1);
            const counted = [...hosts.values()].reduce((sum, n) => sum + n, 0);
            return {
                hosts: [...hosts.entries()].sort(byCount),
                unique: hosts.size,
                selfHosted,
                internet: counted - selfHosted,
                tlds: [...tlds.entries()].sort(byCount),
            };
        },

        /** How long ago bookmarks were saved, with the ones that carry no date. */
        statsAge(bookmarks, now = Date.now()) {
            const bands = { lt30: 0, d30_90: 0, d90_180: 0, gt180: 0, undated: 0 };
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const at = Number(b?.createdAt) || 0;
                if (!at) { bands.undated += 1; return; }
                const age = (now - at) / DAY;
                if (age < 30) bands.lt30 += 1;
                else if (age < 90) bands.d30_90 += 1;
                else if (age < 180) bands.d90_180 += 1;
                else bands.gt180 += 1;
            });
            return Object.entries(bands);
        },

        /** Bookmarks by how many tags they carry. */
        statsTagsPerBookmark(bookmarks) {
            const bands = { 0: 0, 1: 0, 2: 0, '3+': 0 };
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const n = (Array.isArray(b?.tags) ? b.tags : []).filter((t) => String(t || '').trim()).length;
                if (n >= 3) bands['3+'] += 1;
                else bands[n] += 1;
            });
            return ['0', '1', '2', '3+'].map((k) => [k, bands[k]]);
        },

        /**
         * Added per calendar month over the last twelve, empty months kept.
         *
         * The old series listed only months that had something in them, so a
         * quiet month vanished and its neighbours closed up as if it had never
         * been. `running` is the dated collection's size at the end of each
         * month, counting what was added before the window too.
         */
        statsGrowthMonths(bookmarks, now = Date.now()) {
            const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const end = new Date(now);
            const months = [];
            for (let i = 11; i >= 0; i--) {
                months.push([key(new Date(end.getFullYear(), end.getMonth() - i, 1)), 0]);
            }
            const index = new Map(months.map(([k], i) => [k, i]));
            const firstKey = months[0][0];
            let before = 0;
            let undated = 0;
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const at = Number(b?.createdAt) || 0;
                if (!at) { undated += 1; return; }
                const k = key(new Date(at));
                if (index.has(k)) months[index.get(k)][1] += 1;
                else if (k < firstKey) before += 1;
            });
            let sum = before;
            const running = months.map(([, n]) => (sum += n));
            return { months, running, undated };
        },

        /**
         * One count from the daily health points, a slot per calendar day.
         *
         * `key` is the point's own short name: g untagged, m monitored, c the
         * average score. The server leaves a zero out, so a missing count is
         * zero, except for a day from before it was recorded: untagged came
         * together with opens, and a score is never zero for a real collection.
         */
        statsTrendSeries(points, key) {
            const list = (Array.isArray(points) ? points : [])
                .filter((p) => Number(p?.t) > 0 && Number(p.n) > 0)
                .map((p) => {
                    const missing = p[key] === undefined || p[key] === null;
                    const unrecorded = missing && (key === 'c' || (key === 'g' && p.o === undefined));
                    return { t: utcDay(p.t), v: unrecorded ? null : Number(p[key]) || 0 };
                })
                .sort((a, b) => a.t - b.t);
            if (!list.length) return [];
            const first = list[0].t;
            const out = [];
            const length = daysBetween(first, list[list.length - 1].t) + 1;
            for (let i = 0; i < length; i++) {
                const at = new Date(first);
                at.setDate(at.getDate() + i);
                out.push({ t: at.getTime(), v: null });
            }
            list.forEach((p) => { out[daysBetween(first, p.t)].v = p.v; });
            return out;
        },

        /** Average answer time per day over every monitor, from the fleet's days. */
        statsResponseDays(fleet) {
            return (Array.isArray(fleet?.days) ? fleet.days : [])
                .filter((d) => Number(d?.d) > 0 && Number(d.p) > 0)
                .map((d) => ({ t: utcDay(d.d), ms: Number(d.p) }))
                .sort((a, b) => a.t - b.t);
        },

        /** Bookmarks opened five times or more, and not at all for thirty days. */
        statsForgottenFavourites(bookmarks, now = Date.now()) {
            return (Array.isArray(bookmarks) ? bookmarks : [])
                .filter((b) => (Number(b?.openCount) || 0) >= 5
                    && Number(b.lastOpened) > 0 && now - Number(b.lastOpened) >= 30 * DAY)
                .sort((a, b) => Number(b.openCount) - Number(a.openCount) || Number(a.lastOpened) - Number(b.lastOpened))
                .map((b) => ({
                    name: String(b.name || b.url || ''),
                    opens: Number(b.openCount),
                    idleDays: Math.floor((now - Number(b.lastOpened)) / DAY),
                }));
        },

        /**
         * Opens in the last thirty days against the thirty before, per
         * bookmark. `ready` is false until the log covers both, since a half
         * recorded month makes everything a riser. A change of one is noise.
         */
        statsMovers(bookmarks, now = Date.now()) {
            const start = new Date(dayStart(now));
            start.setDate(start.getDate() - 29);
            const at = start.getTime();
            start.setDate(start.getDate() - 30);
            const prevAt = start.getTime();
            let oldest = 0;
            const rows = [];
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                let cur = 0;
                let prev = 0;
                openLogOf(b).forEach((ts) => {
                    if (ts > now) return;
                    if (!oldest || ts < oldest) oldest = ts;
                    if (ts >= at) cur += 1;
                    else if (ts >= prevAt) prev += 1;
                });
                if (Math.abs(cur - prev) >= 2) rows.push({ name: String(b.name || b.url || ''), cur, prev, diff: cur - prev });
            });
            return {
                ready: oldest > 0 && oldest < prevAt + DAY,
                risers: rows.filter((r) => r.diff > 0).sort((a, b) => b.diff - a.diff || b.cur - a.cur),
                fallers: rows.filter((r) => r.diff < 0).sort((a, b) => a.diff - b.diff || b.prev - a.prev),
            };
        },

        /** Opens per tag; a bookmark with two tags counts under both. */
        statsOpensPerTag(bookmarks) {
            const by = new Map();
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const names = new Map((Array.isArray(b?.tags) ? b.tags : [])
                    .map((t) => String(t || '').trim()).filter(Boolean).map((t) => [t.toLowerCase(), t]));
                names.forEach((label, key) => {
                    const row = by.get(key) || { label, opens: 0, count: 0 };
                    row.opens += Number(b.openCount) || 0;
                    row.count += 1;
                    by.set(key, row);
                });
            });
            return [...by.values()].filter((r) => r.opens > 0)
                .sort((a, b) => b.opens - a.opens || b.count - a.count);
        },

        /**
         * Of what was saved in each of the last twelve months, how much was
         * still being opened a month or more after it was saved.
         *
         * A bookmark younger than thirty days cannot have answered yet, so it
         * is in neither figure.
         */
        statsStuck(bookmarks, now = Date.now()) {
            const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const end = new Date(now);
            const months = [];
            for (let i = 11; i >= 0; i--) {
                months.push({ key: key(new Date(end.getFullYear(), end.getMonth() - i, 1)), added: 0, stuck: 0 });
            }
            const index = new Map(months.map((m) => [m.key, m]));
            (Array.isArray(bookmarks) ? bookmarks : []).forEach((b) => {
                const at = Number(b?.createdAt) || 0;
                if (!at || now - at < 30 * DAY) return;
                const month = index.get(key(new Date(at)));
                if (!month) return;
                month.added += 1;
                if ((Number(b.lastOpened) || 0) - at >= 30 * DAY) month.stuck += 1;
            });
            const added = months.reduce((n, m) => n + m.added, 0);
            const stuck = months.reduce((n, m) => n + m.stuck, 0);
            return { months, added, stuck, pct: added ? Math.round((stuck / added) * 100) : 0 };
        },

        /**
         * The counters of /api/usage-stats over the last `days`: opens by where
         * and by what they were made with, finder uses by shortcut, and finder
         * uses per bucket, in the buckets of the opens chart.
         */
        statsUsageWindow(usage, days, now = Date.now()) {
            const range = Number(days) || 30;
            const bucketDays = range <= 30 ? 1 : (range <= 90 ? 7 : 30);
            const bucketCount = Math.max(1, Math.ceil(range / bucketDays));
            const start = new Date(dayStart(now));
            start.setDate(start.getDate() - (bucketCount * bucketDays - 1));
            const startAt = start.getTime();
            const from = new Date(dayStart(now));
            from.setDate(from.getDate() - (range - 1));
            const fromAt = from.getTime();
            const sources = {};
            const methods = {};
            const finders = {};
            const finderBuckets = new Array(bucketCount).fill(0);
            const add = (into, from) => Object.entries(from || {}).forEach(([k, n]) => {
                into[k] = (into[k] || 0) + (Number(n) || 0);
            });
            Object.entries(usage?.days || {}).forEach(([date, row]) => {
                const [y, m, d] = date.split('-').map(Number);
                const at = new Date(y, m - 1, d).getTime();
                if (!(at >= fromAt) || at > now) return;
                add(sources, row?.sources);
                add(methods, row?.methods);
                add(finders, row?.finders);
                const uses = Object.values(row?.finders || {}).reduce((sum, n) => sum + (Number(n) || 0), 0);
                finderBuckets[Math.min(bucketCount - 1, Math.floor(daysBetween(startAt, at) / bucketDays))] += uses;
            });
            const sum = (o) => Object.values(o).reduce((n, v) => n + v, 0);
            return {
                sources, methods, finders, finderBuckets, bucketDays,
                opens: sum(sources),
                finderUses: sum(finders),
                dates: finderBuckets.map((_, i) => {
                    const at = new Date(startAt);
                    at.setDate(at.getDate() + i * bucketDays);
                    return Math.max(at.getTime(), fromAt);
                }),
                span: Number(usage?.since) > 0 ? Math.floor((now - Number(usage.since)) / DAY) : 0,
            };
        },
    });

    global.DashboardConfigStatsFiguresReady = true;
}(typeof window !== 'undefined' ? window : globalThis));
