/**
 * The first start of a fresh install, and the quiet that follows it.
 *
 * A fresh install asks one question first (start-guide.js draws it): keep the
 * example links, start empty, a ready-made page, or import. After the answer
 * the app stays quiet -- no bell tips, coach notes, corner cards, "new"
 * labels, What's New, apps card, Quick launch corner or intros -- until the
 * reader adds a link of their own, or for three days after the answer,
 * whichever comes first. Ignoring everything still ends in a normal app.
 *
 * `quiet()` is the one check. Every source of unprompted attention asks it:
 *
 *   true   hold back
 *   false  this install is past its quiet: go ahead, and do not wait for
 *          the onboarding to be finished (the Quick start bar may stay)
 *   null   an install this does not apply to (upgraded, or set up before the
 *          first screen existed): keep the check you had
 *
 * Which install is which (`phase()`):
 *   'legacy'  not written fresh (settings.firstRunInstall), or it answered or
 *             finished the start guide before there was a first screen
 *   'ask'     fresh and not answered yet: the first screen is due
 *   'chosen'  answered (settings.quickStart.choiceAt)
 *
 * The answer itself (`choose`) is a server call that notes every address
 * there is at that moment; POST /api/onboarding/own-link later finds the
 * first one that was not there (first_start.go). The phone's three steps
 * (mobile-first-start.js) call `choose` the same way, and `check` once their
 * first link is saved.
 *
 * When the quiet ends while the page is open, 'nextdash:quiet-ended' is sent
 * on document, once, so whatever was held back can look again.
 */
(function (global) {
    'use strict';

    const QUIET_MS = 3 * 24 * 60 * 60 * 1000;
    // How often an open page asks whether a link of the reader's own turned up.
    // A test shortens it with window.__e2eFirstStartPollMs.
    const POLL_MS = 30000;
    const ENDED_EVENT = 'nextdash:quiet-ended';
    // The Quick start bar, once the quiet is over, stops holding the corner:
    // it carries this class, and the corner's blockers pass over it.
    const BAR_YIELDS_CLASS = 'sg-yields';
    // The languages the first screen offers, on the desktop (start-guide.js)
    // and on a phone (mobile-first-start.js).
    const LANGUAGES = [
        ['en', 'English'], ['nl', 'Nederlands'], ['de', 'Deutsch'],
        ['fr', 'Français'], ['zh', '中文'], ['es', 'Español'],
    ];

    let timer = null;
    let wasQuiet = false;
    let endedSent = false;
    let checking = null;

    function settings() {
        return global.dashboardInstance?.settings || null;
    }

    function quickStart(s) {
        return s && s.quickStart && typeof s.quickStart === 'object' ? s.quickStart : {};
    }

    function phase(s = settings()) {
        if (!s || s.firstRunInstall !== true) return 'legacy';
        const qs = quickStart(s);
        if (Number(qs.choiceAt) > 0) return 'chosen';
        if (s.onboardingCompleted === true || qs.dismissed === true || qs.templatePicked) return 'legacy';
        return 'ask';
    }

    /** Unix ms the quiet ends at; 0 when it is over or never applied. */
    function quietEndsAt(s = settings()) {
        const p = phase(s);
        if (p === 'chosen') {
            const qs = quickStart(s);
            if (Number(qs.ownLinkAt) > 0) return 0;
            return Number(qs.choiceAt) * 1000 + QUIET_MS;
        }
        // Not answered yet (the first screen never reached, or a phone not
        // opened yet): three days from the install, so it does not last forever.
        if (p === 'ask') return (Number(s.firstRunAt) || 0) + QUIET_MS;
        return 0;
    }

    /** The one check; see the top of this file. */
    function quiet(s = settings()) {
        if (!s || phase(s) === 'legacy') return null;
        const isQuiet = Date.now() < quietEndsAt(s);
        if (isQuiet) wasQuiet = true;
        return isQuiet;
    }

    function api() {
        return typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
    }

    function sendEnded() {
        if (endedSent || !wasQuiet) return;
        endedSent = true;
        stop();
        try { document.dispatchEvent(new CustomEvent(ENDED_EVENT)); } catch { /* none */ }
    }

    /** Ask the server once whether a link of the reader's own is there now. */
    async function check() {
        const s = settings();
        if (quiet(s) !== true) { sendEnded(); return; }
        if (phase(s) !== 'chosen') return;
        if (checking) return checking;
        checking = (async () => {
            try {
                const res = await api()('/api/onboarding/own-link', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{}',
                });
                if (!res.ok) return;
                const at = Number((await res.json())?.ownLinkAt) || 0;
                if (at > 0 && s.quickStart && typeof s.quickStart === 'object') s.quickStart.ownLinkAt = at;
            } catch { /* asked again on the next tick */ } finally {
                checking = null;
            }
            if (quiet(settings()) !== true) sendEnded();
        })();
        return checking;
    }

    function stop() {
        if (timer) clearInterval(timer);
        timer = null;
    }

    /** Called once settings are loaded: watch for the end of the quiet. */
    function start() {
        if (timer || quiet() !== true) return;
        const wanted = global.__e2eFirstStartPollMs;
        const every = Number.isFinite(wanted) && wanted > 0 ? wanted : POLL_MS;
        timer = setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            void check();
        }, every);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && timer) void check();
        });
    }

    /**
     * Record the answer to the first screen: 'keep', 'empty', 'import', or a
     * ready-made page's id. Call it after the answer has done its work on the
     * pages. Resolves to the quickStart object as stored.
     */
    async function choose(picked) {
        const d = global.dashboardInstance;
        const s = d?.settings;
        if (!s) return null;
        if (!s.quickStart || typeof s.quickStart !== 'object') s.quickStart = {};
        try {
            const res = await api()('/api/onboarding/choice', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ picked }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const stored = (await res.json())?.quickStart || {};
            s.quickStart.choiceAt = Number(stored.choiceAt) || Math.floor(Date.now() / 1000);
            s.quickStart.templatePicked = stored.templatePicked || picked;
        } catch {
            // Not recorded on the server: the page still moves on, and the
            // settings save carries the answer (without the note of what was
            // there, the quiet then simply lasts its three days).
            s.quickStart.choiceAt = Math.floor(Date.now() / 1000);
            s.quickStart.templatePicked = picked;
            Promise.resolve(d.saveSettings?.({ keys: ['quickStart'] })).catch(() => {});
        }
        start();
        return s.quickStart;
    }

    global.FirstStart = {
        QUIET_MS, ENDED_EVENT, BAR_YIELDS_CLASS, LANGUAGES,
        phase, quiet, quietEndsAt, choose, start, check,
    };
})(window);
