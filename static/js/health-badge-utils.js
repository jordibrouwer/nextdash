/**
 * Shared health badge helpers for dashboard and config headers.
 */
(function () {
    'use strict';

    function t(language, key, fallback) {
        if (language && typeof language.t === 'function') {
            const result = language.t(key);
            if (result && result !== key) return result;
        }
        return fallback;
    }

    function summarizeHealthCounts(summary) {
        const monitorDown = Number(summary?.monitorDownCount || 0);
        const broken = Number(summary?.brokenCount || 0);
        // Drift belongs in the warning tier, not the red one: a drifted link
        // still returns 200 and looks fine, which is exactly why it never
        // reached the dashboard — it was findable only by opening Health and
        // selecting the drift filter on purpose.
        const warn = Number(summary?.duplicateCount || 0)
            + Number(summary?.shortcutConflictCount || 0)
            + Number(summary?.uncheckedCount || 0)
            + Number(summary?.staleCount || 0)
            + Number(summary?.driftCount || 0);
        return { monitorDown, broken, warn, drift: Number(summary?.driftCount || 0) };
    }

    // Accepts either the counts object or a bare broken number, so older callers
    // that pass a single count still work.
    function buildHealthPageHref(counts) {
        const c = typeof counts === 'number' ? { broken: counts } : (counts || {});
        // The Bookmarks view, on the list the most urgent count is about.
        if (Number(c.monitorDown) > 0) return '/#bookmarks?health=monitored';
        if (Number(c.broken) > 0) return '/#bookmarks?health=broken';
        return '/#bookmarks';
    }

    // The three badge kinds in descending severity. Down shares broken's red —
    // an outage is not a milder thing than a dead link — and is set apart by the
    // header animation instead, so a badge of 1.15em does not have to carry two
    // near-identical reds.
    const BADGE_META = {
        down: { cls: 'health-badge health-badge-down', ariaKey: 'dashboard.healthMonitorDownAria', ariaFallback: '{count} monitored bookmarks not responding' },
        broken: { cls: 'health-badge', ariaKey: 'dashboard.healthBrokenAria', ariaFallback: '{count} broken bookmarks' },
        warn: { cls: 'health-badge health-badge-warn', ariaKey: 'dashboard.healthWarnAria', ariaFallback: '{count} bookmarks with warnings' },
    };

    function createHealthCountBadge(count, type, language) {
        const badge = document.createElement('span');
        const n = count > 99 ? '99+' : String(count);
        const meta = BADGE_META[type] || BADGE_META.broken;
        badge.className = meta.cls;
        badge.textContent = n;
        badge.setAttribute('aria-label', t(language, meta.ariaKey, meta.ariaFallback).replace('{count}', n));
        return badge;
    }

    /**
     * `options.keepHref` leaves the anchor's href alone. The dashboard's health icon
     * opens the health view in place, so badge refreshes should not rewrite a custom
     * href set by the caller.
     */
    function applyHealthBadgeToAnchor(anchor, summary, language, options = {}) {
        if (!anchor) return null;
        const counts = summarizeHealthCounts(summary);
        const { monitorDown, broken, warn } = counts;
        anchor.querySelector('.health-badge')?.remove();
        if (!options.keepHref) {
            anchor.href = buildHealthPageHref(counts);
        }
        // One badge, most severe first: a down monitor is the most urgent thing
        // the header can report, then a dead link, then housekeeping warnings.
        if (monitorDown > 0) {
            anchor.appendChild(createHealthCountBadge(monitorDown, 'down', language));
        } else if (broken > 0) {
            anchor.appendChild(createHealthCountBadge(broken, 'broken', language));
        } else if (warn > 0) {
            anchor.appendChild(createHealthCountBadge(warn, 'warn', language));
        }
        if (typeof options.onApplied === 'function') {
            options.onApplied(counts);
        }
        return counts;
    }

    /**
     * What the health report knows about one bookmark, kept per URL.
     *
     * The report carries a row for every bookmark, not only the broken ones,
     * and the dashboard has always fetched the whole thing for the badge and
     * then read twelve counts out of it. Uptime, a certificate about to expire
     * and how long something has been failing were in that payload all along
     * and were thrown away — so the preview card had to ask for them again, or
     * go without. This keeps the four facts worth carrying and drops the rest.
     */
    let healthCertificates = {};
    let allCertificates = null;
    /** Registrations by domain, and what the lookups found beside them. */
    let healthDomains = {};
    let healthDomainSummary = null;
    const healthFacts = new Map();
    let healthFactsAt = 0;
    /** Keys of the monitored bookmarks the last report found down. */
    let healthDownKeys = [];
    /** When the server built the report these facts came from. */
    let healthFactsGeneratedAt = 0;

    /*
     * The heartbeat, as a list of states and nothing else.
     *
     * That is all the sparkline draws, and it is what lets the compact view
     * send a letter per bucket instead of an object of six fields. Both shapes
     * arrive here so a reader who has opened Health and one who has not get the
     * same bar.
     */
    const HEARTBEAT_STATES = { u: 'up', d: 'down', x: 'degraded', '.': 'empty' };

    function heartbeatFromStates(compact) {
        const text = String(compact || '');
        if (!text) return [];
        return [...text].map((letter) => HEARTBEAT_STATES[letter] || 'empty');
    }

    function heartbeatFromBuckets(buckets) {
        if (!Array.isArray(buckets)) return [];
        return buckets.map((bucket) => String(bucket?.state || 'empty'));
    }

    function factsKey(url) {
        const raw = String(url || '').trim();
        if (!raw) return '';
        const utils = window.BookmarkUrlUtils;
        if (typeof utils?.canonicalBookmarkURLKey === 'function') {
            return utils.canonicalBookmarkURLKey(raw);
        }
        // Same shape as status.js falls back to, so a browser without the
        // shared helper still matches rows to facts rather than silently
        // matching none of them.
        let t = raw.toLowerCase();
        const hash = t.indexOf('#');
        if (hash >= 0) t = t.slice(0, hash);
        return t.replace(/\/+$/, '');
    }

    /**
     * Index one report. Rows with nothing to report are skipped: a healthy
     * bookmark that is not monitored has no uptime, no certificate and no
     * failure, so storing it would be a map the size of the collection saying
     * nothing.
     */
    function rememberHealthFacts(report) {
        // Two shapes, one index: `rows` is the compact view the badge asks for,
        // `issues` the full report the health view loads. Whichever arrives
        // last is the freshest, and both say the same four things.
        const rows = Array.isArray(report?.rows) ? report.rows : null;
        const issues = Array.isArray(report?.issues) ? report.issues : [];
        const certificates = report?.certificates || {};
        /*
         * The map by host, beside the per-bookmark facts.
         *
         * A certificate belongs to a host, not to any one bookmark: ten
         * bookmarks on one domain share one expiry. The loop below attaches it
         * per bookmark for the preview card, which asks about one link; the
         * certificates widget asks the other question -- what expires soon,
         * anywhere -- and that needs the map itself.
         */
        healthCertificates = certificates;
        // Only the facts view carries every host; the full report keeps what was known.
        if (rows || report?.allCertificates || !issues.length) allCertificates = report?.allCertificates || {};
        healthDomains = report?.domains || {};
        healthDomainSummary = report?.domainSummary || null;
        healthFacts.clear();
        healthDownKeys = [];
        (rows || issues).forEach((entry) => {
            const key = factsKey(entry?.url);
            if (!key) return;
            const samples = rows
                ? Number(entry?.uptime30dSamples || 0)
                : Number(entry?.monitorStats?.uptime30d?.samples || 0);
            const ratio = rows
                ? Number(entry?.uptime30d || 0)
                : Number(entry?.monitorStats?.uptime30d?.ratio || 0);
            const cert = entry?.certHost ? certificates[entry.certHost] : null;
            /*
             * The uptime tile's three fields, beside the preview card's four.
             *
             * The tile reads what a monitored row has been doing lately — seven
             * days, whether it is down now, and the shape of the bar — and used
             * to get them only from the full report, which arrives when the
             * health view is opened and never before. So a tile added to the
             * dashboard sat empty until the reader went and opened Health once.
             * Both shapes are read here: `rows` carries the heartbeat as one
             * letter per bucket, `issues` as the buckets themselves.
             */
            const week = rows
                ? { ratio: Number(entry?.uptime7d || 0), samples: Number(entry?.uptime7dSamples || 0) }
                : {
                    ratio: Number(entry?.monitorStats?.uptime7d?.ratio || 0),
                    samples: Number(entry?.monitorStats?.uptime7d?.samples || 0),
                };
            const day = rows
                ? { ratio: Number(entry?.uptime24h || 0), samples: Number(entry?.uptime24hSamples || 0) }
                : {
                    ratio: Number(entry?.monitorStats?.uptime24h?.ratio || 0),
                    samples: Number(entry?.monitorStats?.uptime24h?.samples || 0),
                };
            const facts = {
                monitor: Boolean(entry?.monitor),
                uptime24h: day.samples > 0 ? day.ratio : null,
                uptime24hSamples: day.samples,
                uptime30d: samples > 0 ? ratio : null,
                uptimeSamples: samples,
                uptime7d: week.samples > 0 ? week.ratio : null,
                uptime7dSamples: week.samples,
                downSince: Number(rows ? entry?.downSince : entry?.monitorStats?.downSince) || 0,
                // The outage is older than the checks kept, so its start is not known.
                downSinceCut: Boolean(rows ? entry?.downSinceCut : entry?.monitorStats?.downSinceCut),
                heartbeat: rows
                    ? heartbeatFromStates(entry?.heartbeat)
                    : heartbeatFromBuckets(entry?.monitorStats?.heartbeat),
                // The garden tile's plant; null until the first check.
                growth: (rows ? entry?.growth : entry?.monitorStats?.growth) || null,
                certExpiresAt: Number(cert?.expiresAt || 0) || 0,
                brokenSince: Number(entry?.brokenSince || 0) || 0,
                lastError: String(entry?.lastError || '').trim(),
                // The report hides a failure it was told to ignore and says so here,
                // so a monitored bookmark that is down but ignored is not drawn as down.
                errorIgnored: (Array.isArray(entry?.ignoredFlags) ? entry.ignoredFlags : [])
                    .some((flag) => flag && (flag.flag === 'broken' || flag.flag === 'content')),
            };
            // A monitored bookmark is kept whatever it has to say: it is the
            // subject of the uptime tile, and one switched on this morning has
            // nothing else to report yet.
            if (!facts.monitor && facts.uptime30d === null && !facts.certExpiresAt && !facts.brokenSince) return;
            // The same address on another page, not monitored there: the
            // monitored copy is the one with uptime and an outage to tell.
            if (!facts.monitor && healthFacts.get(key)?.monitor) return;
            healthFacts.set(key, facts);
            // Down now: the bookmarks behind the red "down" count.
            if (facts.monitor && facts.downSince > 0 && !facts.errorIgnored) healthDownKeys.push(key);
        });
        healthFactsAt = Date.now();
        healthFactsGeneratedAt = Number(report?.generatedAt) || 0;
        window.dispatchEvent(new Event('nextdash:health-changed'));
    }

    /**
     * The fleet's last day, pooled the way the health view pools it: every
     * monitor's samples counted together, so a monitor checked every minute
     * weighs what its checks weigh. Null when no monitor has a sample yet.
     */
    function fleetUptime24h() {
        let up = 0;
        let total = 0;
        healthFacts.forEach((facts) => {
            if (!facts.monitor || !facts.uptime24hSamples) return;
            up += facts.uptime24h * facts.uptime24hSamples;
            total += facts.uptime24hSamples;
        });
        return total ? { ratio: up / total, samples: total } : null;
    }

    function getHealthFacts(url) {
        const key = factsKey(url);
        return key ? healthFacts.get(key) || null : null;
    }

    // Callers that ask while a read is in flight share it: one page load asked
    // for the same facts from several places.
    let healthSummaryInflight = null;

    function fetchBookmarkHealthSummary() {
        if (!healthSummaryInflight) {
            healthSummaryInflight = loadBookmarkHealthSummary().finally(() => {
                healthSummaryInflight = null;
            });
        }
        return healthSummaryInflight;
    }

    async function loadBookmarkHealthSummary() {
        // The counts, plus the few bookmarks with something to report. The full
        // report is a row per bookmark — name, tags, score, reasons — and this
        // runs on every dashboard load, so on a large collection it was
        // hundreds of kilobytes fetched to read twelve numbers.
        const response = await (window.nextDashFetchShared || fetch)('/api/bookmark-health?view=facts', { cache: 'no-store' });
        if (!response.ok) return null;
        const data = await response.json();
        // What it does carry is kept rather than dropped on the floor: the
        // preview card reads uptime and certificate expiry from here.
        rememberHealthFacts(data);
        return data?.summary || {};
    }

    window.HealthBadgeUtils = {
        summarizeHealthCounts,
        buildHealthPageHref,
        createHealthCountBadge,
        applyHealthBadgeToAnchor,
        fetchBookmarkHealthSummary,
    };

    /** Read by the preview card, and by anything else on the dashboard that
     *  wants what health knows without asking the server for it again. */
    window.HealthFacts = {
        get: getHealthFacts,
        /** The key facts are filed under, for anything joining them to bookmarks. */
        keyFor: factsKey,
        remember: rememberHealthFacts,
        /** Certificates by host, as the last report described them. */
        get certificates() { return healthCertificates; },
        /** Every host seen over TLS, however far off its expiry; null before the facts arrived. */
        get allCertificates() { return allCertificates; },
        /** Domain registrations by registrable domain, with a date to count down to. */
        get domains() { return healthDomains; },
        /** {enabled, watched, noDate} from the last report, or null before one arrived. */
        get domainSummary() { return healthDomainSummary; },
        get size() { return healthFacts.size; },
        /** Keys of the monitored bookmarks found down by the last report. */
        get downKeys() { return healthDownKeys.slice(); },
        get updatedAt() { return healthFactsAt; },
        get generatedAt() { return healthFactsGeneratedAt; },
        fleetUptime24h,
    };
})();
