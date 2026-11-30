/**
 * The thin bar at the top when the nextDash server stops answering:
 * "Server not reachable · last updated HH:MM", gone the moment it answers.
 *
 * Before this the page had no idea: a stopped container left a dashboard that
 * looked alive and quietly failed every save and refresh.
 *
 * It listens to the page's own requests to /api/ (fetch is wrapped, the
 * answer is passed on untouched) and never raises the alarm on one of them:
 *
 *  - A request that could not reach the server, or a 502/503/504 from a proxy
 *    in front of it, only starts a check. The bar appears after two probes of
 *    /api/app-version, a few seconds apart, have failed as well.
 *  - A tab that wakes up (back from hidden, from the back/forward cache, or
 *    the laptop's network coming back) gets a grace period first: the
 *    requests it fires while Wi-Fi reconnects fail, and say nothing.
 *  - Any answer from the server, of any other status, counts as reachable.
 *
 * While the bar is up the server is probed every 5 seconds, slowing to 30, and
 * not at all while the tab is hidden.
 */
(function (global) {
    'use strict';

    const PROBE_URL = '/api/app-version';
    const CONFIRM_GAP_MS = 2500;
    const CONFIRM_PROBES = 2;
    const WAKE_GRACE_MS = 6000;
    const RETRY_MIN_MS = 5000;
    const RETRY_MAX_MS = 30000;
    const PROBE_TIMEOUT_MS = 4000;

    const rawFetch = typeof global.fetch === 'function' ? global.fetch.bind(global) : null;
    if (!rawFetch) return;

    let lastOkAt = Date.now();
    let down = false;
    let checking = false;
    let graceUntil = Date.now() + WAKE_GRACE_MS;
    let retryTimer = 0;
    let retryDelay = RETRY_MIN_MS;

    function translate(key, fallback) {
        const lang = global.dashboardInstance?.language;
        if (lang && typeof lang.t === 'function') {
            const text = lang.t(key);
            if (text && text !== key) return text;
        }
        return fallback;
    }

    function isApi(input) {
        try {
            const url = new URL(typeof input === 'string' ? input : input?.url || String(input), global.location.href);
            return url.origin === global.location.origin && url.pathname.startsWith('/api/');
        } catch (error) {
            return false;
        }
    }

    function gatewayDown(status) {
        return status === 502 || status === 503 || status === 504;
    }

    function wait(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function clockText(ms) {
        const s = global.dashboardInstance?.settings || {};
        try {
            return new Intl.DateTimeFormat(s.language || document.documentElement.lang || undefined, {
                hour: '2-digit', minute: '2-digit', hour12: s.clockFormat === '12h' ? true : (s.clockFormat === '24h' ? false : undefined),
            }).format(new Date(ms));
        } catch (error) {
            const d = new Date(ms);
            return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        }
    }

    function render() {
        let bar = document.getElementById('nd-server-unreachable');
        if (!down) {
            bar?.remove();
            document.documentElement.removeAttribute('data-server-unreachable');
            return;
        }
        if (!document.body) return;
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'nd-server-unreachable';
            bar.className = 'nd-server-unreachable';
            bar.setAttribute('role', 'status');
            bar.setAttribute('aria-live', 'polite');
            document.body.appendChild(bar);
        }
        bar.textContent = translate('dashboard.serverUnreachable', 'Server not reachable · last updated {time}')
            .replace('{time}', clockText(lastOkAt));
        document.documentElement.setAttribute('data-server-unreachable', '1');
    }

    function markOk() {
        lastOkAt = Date.now();
        retryDelay = RETRY_MIN_MS;
        clearTimeout(retryTimer);
        retryTimer = 0;
        if (down) {
            down = false;
            render();
            global.dispatchEvent(new CustomEvent('nextdash:server-reachable', { detail: { reachable: true } }));
        }
    }

    /** One probe: true when the server answered at all (bar a gateway error). */
    async function probe() {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS) : 0;
        try {
            const res = await rawFetch(PROBE_URL, { cache: 'no-store', signal: controller?.signal });
            return !gatewayDown(res.status);
        } catch (error) {
            return false;
        } finally {
            clearTimeout(timer);
        }
    }

    function scheduleRetry() {
        clearTimeout(retryTimer);
        if (document.visibilityState === 'hidden') return;
        retryTimer = setTimeout(async () => {
            retryTimer = 0;
            if (await probe()) {
                markOk();
            } else {
                retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
                scheduleRetry();
            }
        }, retryDelay);
    }

    /** A failure seen: confirm it with probes before saying anything. */
    async function suspect() {
        if (down || checking) return;
        checking = true;
        try {
            // Woken up a moment ago: let the network settle first.
            const grace = graceUntil - Date.now();
            if (grace > 0) await wait(grace);
            for (let i = 0; i < CONFIRM_PROBES; i += 1) {
                if (i > 0) await wait(CONFIRM_GAP_MS);
                if (document.visibilityState === 'hidden') return;
                if (await probe()) {
                    markOk();
                    return;
                }
            }
            down = true;
            render();
            global.dispatchEvent(new CustomEvent('nextdash:server-reachable', { detail: { reachable: false } }));
            scheduleRetry();
        } finally {
            checking = false;
        }
    }

    global.fetch = function fetchWatchingTheServer(input, init) {
        const promise = rawFetch(input, init);
        if (!isApi(input)) return promise;
        return promise.then((res) => {
            if (gatewayDown(res.status)) void suspect();
            else markOk();
            return res;
        }, (error) => {
            // A request the page cancelled says nothing about the server.
            if (error?.name !== 'AbortError') void suspect();
            throw error;
        });
    };

    function wake() {
        graceUntil = Date.now() + WAKE_GRACE_MS;
        if (down) {
            retryDelay = RETRY_MIN_MS;
            scheduleRetry();
        }
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') wake();
        else { clearTimeout(retryTimer); retryTimer = 0; }
    });
    global.addEventListener('pageshow', (event) => { if (event.persisted) wake(); });
    global.addEventListener('online', wake);

    global.NextdashServerReachability = {
        isDown: () => down,
        lastOkAt: () => lastOkAt,
    };
}(typeof window !== 'undefined' ? window : globalThis));
