/**
 * Pinning for a while.
 *
 * A pin can carry `pinnedUntil` (unix ms; absent is "until unpinned"). While it
 * runs the bookmark stays in its normal place and is also listed in the "Pinned
 * for now" block above the categories (dashboard-smart-collections.js); when the
 * end passes it is simply not pinned any more. The server says the same when it
 * serves the page (expireBookmarkPins), so a reload and an open tab agree.
 *
 * This file is the choices, the one write every pin route shares, and the clock
 * that lets an open dashboard notice the end without a reload. The write is
 * PATCH /api/bookmarks with `fields`, like reminders: a tab holding an old copy
 * of the page cannot write another bookmark back over it.
 */
(function (global) {
    'use strict';

    // setTimeout keeps a delay in a signed 32-bit number; a longer one fires at once.
    const MAX_DELAY = 2 ** 31 - 1;
    // Never sleep longer than this: after a laptop wakes the timer is late, and a
    // short cap makes it look again soon after.
    const RECHECK_MS = 60 * 60 * 1000;
    let timer = null;

    function t(key, fallback) {
        const val = global.dashboardInstance?.language?.t?.(key);
        return val && val !== key ? val : fallback;
    }

    /** The four choices, resolved to a time on the real clock. */
    function choices(now = new Date()) {
        const endOfDay = (offsetDays) => new Date(
            now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, 23, 59, 59, 999
        ).getTime();
        // Sunday night is the end of the weekend; on a Sunday that is today.
        const toSunday = (7 - now.getDay()) % 7;
        return [
            { id: 'tonight', label: t('dashboard.pinUntilTonight', 'Until tonight'), until: endOfDay(0) },
            { id: 'weekend', label: t('dashboard.pinUntilWeekend', 'Until the weekend is over'), until: endOfDay(toSunday) },
            { id: 'week', label: t('dashboard.pinForWeek', 'For a week'), until: endOfDay(7) },
            { id: 'always', label: t('dashboard.pinAlways', 'Always'), until: 0 },
        ];
    }

    const isTimed = (b, now = Date.now()) => Boolean(b?.pinned) && Number(b.pinnedUntil) > now;

    /** A pin that ends hoists nothing: the block above the grid shows it. */
    const hoists = (b) => Boolean(b?.pinned) && !(Number(b.pinnedUntil) > 0);

    const lists = (d) => [d.bookmarks, d.allBookmarks, d.unsortedBookmarks];

    /** Unpin, in memory, what has ended. True when something changed. */
    function expireLocal(d, now = Date.now()) {
        let changed = false;
        lists(d).forEach((list) => (list || []).forEach((b) => {
            if (b && Number(b.pinnedUntil) > 0 && Number(b.pinnedUntil) <= now) {
                b.pinned = false;
                delete b.pinnedUntil;
                changed = true;
            }
        }));
        return changed;
    }

    /** Called by every render: drop what ended and wait for the next end. */
    function sync(d) {
        const now = Date.now();
        expireLocal(d, now);
        if (timer) { clearTimeout(timer); timer = null; }
        let next = Infinity;
        lists(d).forEach((list) => (list || []).forEach((b) => {
            const end = Number(b?.pinnedUntil) || 0;
            if (b?.pinned && end > now && end < next) next = end;
        }));
        if (next === Infinity) return;
        const delay = Math.min(next - now + 50, RECHECK_MS, MAX_DELAY);
        timer = setTimeout(() => {
            timer = null;
            // Re-arms through the render; a recheck that found nothing ended
            // still arms the next one.
            if (expireLocal(d)) d.renderDashboard?.({ incremental: false });
            else sync(d);
        }, delay);
    }

    function copiesOf(d, bookmark, pageId) {
        const out = new Set([bookmark]);
        lists(d).forEach((list) => (list || []).forEach((b) => {
            if (b && b.url === bookmark.url && (!b.pageId || Number(b.pageId) === Number(pageId))) out.add(b);
        }));
        return [...out];
    }

    /**
     * Pin (with an end, or 0 for always) or unpin. Applied at once and put back
     * if the write fails. Resolves to true when it was saved.
     */
    async function write(bookmark, pinned, until = 0, pageIdHint = 0) {
        const d = global.dashboardInstance;
        if (!d || !bookmark?.url) return false;
        const pageId = Number(pageIdHint || bookmark.pageId || bookmark.pageID || d.currentPageId);
        if (!pageId) return false;
        const end = pinned ? Math.max(0, Math.floor(Number(until) || 0)) : 0;
        const copies = copiesOf(d, bookmark, pageId);
        const before = copies.map((b) => [b, Boolean(b.pinned), b.pinnedUntil]);
        const apply = (b, isPinned, endAt) => {
            b.pinned = isPinned;
            if (isPinned && endAt > 0) b.pinnedUntil = endAt; else delete b.pinnedUntil;
        };
        copies.forEach((b) => apply(b, pinned, end));
        // A page held in the cache must not bring the old pin back when it is
        // opened and saved.
        d.data?.invalidatePageDataCache?.(pageId);
        const fetcher = typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
        try {
            const res = await fetcher('/api/bookmarks', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: pageId, updates: [{ url: bookmark.url, fields: { pinned, pinnedUntil: end } }] }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const answer = await res.json().catch(() => ({}));
            if (answer && Number(answer.updated) === 0) throw new Error('not found');
        } catch {
            before.forEach(([b, wasPinned, wasEnd]) => apply(b, wasPinned, Number(wasEnd) || 0));
            d.data?.invalidatePageDataCache?.(pageId);
            d.renderDashboard?.();
            d.showErrorNotification?.(t('commands.bookmarkUpdateFailed', 'Could not save the change'));
            return false;
        }
        d.renderDashboard?.();
        return true;
    }

    global.DashboardPinUntil = { choices, isTimed, hoists, expireLocal, sync, write };
})(window);
