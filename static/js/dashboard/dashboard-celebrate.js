/*
 * Small celebrations: a short moment when something goes well.
 *
 * Three events, each hooked at the place that already knows the number:
 *   inbox zero   - the Inbox goes from something to nothing while this tab is
 *                  open (updateInboxTabBadge); at most once a day.
 *   all green    - the monitored bookmarks that are down go from some to none
 *                  (updateHealthBadge); once per outage by its nature.
 *   milestones   - 100, 250, 500 and 1000 bookmarks (loadAllBookmarks); each
 *                  once ever, remembered with the other one-time marks.
 * Every hook compares with the last value it saw in this page, and the first
 * value only primes it: an already empty Inbox on load, or a count that was
 * already above a milestone, never celebrates.
 *
 * Config -> Behavior -> Notifications & tips -> Small celebrations picks off / quiet / confetti.
 * This file is the small part, loaded with the page; the confetti canvas is a
 * separate file fetched the first time a celebration asks for it.
 */
(function (global) {
    'use strict';

    const MILESTONES = [100, 250, 500, 1000];
    const CONFETTI_FILE = 'js/dashboard/dashboard-celebrate-confetti.js';

    let lastInbox = null;
    // A zero waiting for an Undo notice to go (see inboxCount).
    let inboxPending = null;
    const INBOX_SETTLE_MAX_MS = 15000;
    let lastDown = null;
    let lastMonitored = 0;
    let lastTotal = null;

    function dash() { return global.dashboardInstance; }

    /** Anything but the two other words is quiet, the default (see models.go). */
    function mode() {
        const m = dash()?.settings?.celebrations;
        return m === 'off' || m === 'confetti' ? m : 'quiet';
    }

    function t(key, fallback) {
        const language = dash()?.language;
        const text = language?.t?.(key);
        return text && text !== key ? text : fallback;
    }

    function esc(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function today() {
        const n = new Date();
        return `${n.getFullYear()}-${n.getMonth() + 1}-${n.getDate()}`;
    }

    /**
     * The toast, with the twinkle, and the confetti if that is what was picked.
     * The twinkle's stylesheet rides in the views bundle, so it is fetched first:
     * this is a rare moment, and the toast should not appear without its stars.
     */
    async function celebrate(message, anchor) {
        const picked = mode();
        if (picked === 'off') return;
        try { await global.ViewStyles?.ensureViewStyles?.(); } catch { /* the toast still reads fine */ }
        const stars = global.TwinkleStars?.markup?.() || '';
        const html = `<span class="celebrate-message">${stars}${esc(message)}</span>`;
        dash()?.showNotification?.(html, 'success', { allowHtml: true, duration: 4500 });
        if (picked !== 'confetti') return;
        // Reduced motion gets the toast alone.
        if (global.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        try {
            await global.LazyScript.loadScriptOnce(CONFETTI_FILE, 'dashboardCelebrateConfetti',
                () => typeof global.CelebrateConfetti?.burst === 'function');
            global.CelebrateConfetti.burst(anchor);
        } catch { /* confetti is a garnish */ }
    }

    /** Called with the active Inbox count and whether the list has been read. */
    function inboxCount(count, loaded, anchor) {
        if (!loaded) return;
        const n = Number(count) || 0;
        const was = lastInbox;
        lastInbox = n;
        if (n > 0 && inboxPending) {
            // The last item came back (Undo, or it arrived again): no zero to mark.
            clearTimeout(inboxPending);
            inboxPending = null;
        }
        if (was === null || was <= 0 || n !== 0 || inboxPending) return;
        const key = 'nextdash:celebrate:inbox';
        try {
            if (localStorage.getItem(key) === today()) return;
        } catch { /* storage blocked: it may celebrate again, which is harmless */ }
        // The last item usually goes with a notice that offers Undo for a few
        // seconds. Celebrating at once cheered a zero that Undo then took back,
        // so wait while a notice with an action is up, and drop the moment if
        // the count rose again in the meantime.
        const started = Date.now();
        const settle = () => {
            inboxPending = null;
            if (lastInbox !== 0) return;
            const undoUp = document.querySelector('.app-notification.show.has-action');
            if (undoUp && Date.now() - started < INBOX_SETTLE_MAX_MS) {
                inboxPending = setTimeout(settle, 400);
                return;
            }
            try {
                if (localStorage.getItem(key) === today()) return;
                localStorage.setItem(key, today());
            } catch { /* see above */ }
            void celebrate(t('dashboard.celebrateInbox', 'Inbox zero. Nicely done.'), anchor);
        };
        inboxPending = setTimeout(settle, 400);
    }

    /**
     * Called with the number of monitored bookmarks that are down, and how many
     * are monitored. Fewer monitored than last time means a down one was deleted
     * or no longer watched, and that is not a recovery.
     */
    function downCount(count, anchor, monitored) {
        const n = Number(count) || 0;
        const was = lastDown;
        lastDown = n;
        const watched = Number(monitored) || 0;
        const fewer = watched < lastMonitored;
        lastMonitored = watched;
        if (was === null || was <= 0 || n !== 0 || fewer) return;
        void celebrate(t('dashboard.celebrateAllGreen', 'Everything is back up.'), anchor);
    }

    /**
     * Called with the number of bookmarks, the starter links left out. A crossing
     * by an import of many at once celebrates once, for the highest milestone it
     * passed; the lower ones are marked as seen with it.
     */
    function bookmarkCount(count) {
        const n = Number(count) || 0;
        const was = lastTotal;
        lastTotal = n;
        if (was === null || n <= was) return;
        const state = global.DiscoverabilityState;
        const crossed = MILESTONES.filter((m) => was < m && n >= m);
        if (!crossed.length || !state) return;
        const fresh = crossed.filter((m) => !state.hasSeenSettingPromo(`celebrate-bookmarks-${m}`));
        crossed.forEach((m) => state.markSettingPromoSeen(`celebrate-bookmarks-${m}`));
        if (!fresh.length) return;
        const top = fresh[fresh.length - 1];
        void celebrate(t('dashboard.celebrateMilestone', '{count} bookmarks!').replace('{count}', String(top)), null);
    }

    global.Celebrate = { inboxCount, downCount, bookmarkCount };
}(typeof window !== 'undefined' ? window : globalThis));
