/**
 * Usage heat: a temporary tint on every bookmark row by how often it was
 * opened in the last 90 days.
 *
 * It is a view, not a setting: nothing is stored, a reload turns it off.
 * Rows are painted after the fact, by watching the grid, so the several
 * render paths (full, incremental, smart blocks) need no change and a page
 * switch recalculates by itself.
 *
 * Data: Bookmark.openLog (unix ms of recent opens). An older bookmark with an
 * openCount but no log has no dates to count, so its lifetime count stands in
 * at a quarter of its size (at least 1): it still shows, but cannot outrank a
 * link that has really been opened lately. If it carries a lastOpened older
 * than the window, it counts as 0.
 *
 * Scale: per page, by rank rather than by value, so one link opened 400 times
 * does not turn the rest cold. Each opened bookmark gets the share of the
 * page's opened bookmarks that were opened no more often than it; that share
 * is put into four steps (top 10% -> 1, then 0.75, 0.5, 0.25). Never opened
 * stays unset, so the CSS draws nothing.
 */
(function () {
    const DAY = 24 * 60 * 60 * 1000;
    const WINDOW_DAYS = 90;
    const FALLBACK_DIVISOR = 4;
    const BODY_CLASS = 'usage-heat';
    const ROW_SELECTOR = '.bookmark-link[data-bookmark-url]';

    let on = false;
    let observer = null;
    let frame = 0;

    function t(key, fallback) {
        const value = window.dashboardInstance?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    function opensInWindow(bookmark, now) {
        const log = Array.isArray(bookmark?.openLog) ? bookmark.openLog : [];
        if (log.length) {
            const since = now - WINDOW_DAYS * DAY;
            return log.reduce((n, ts) => (Number(ts) >= since ? n + 1 : n), 0);
        }
        const total = Number(bookmark?.openCount) || 0;
        if (total <= 0) return 0;
        const last = Number(bookmark?.lastOpened) || 0;
        if (last > 0 && last < now - WINDOW_DAYS * DAY) return 0;
        return Math.max(1, Math.round(total / FALLBACK_DIVISOR));
    }

    function stepFor(share) {
        if (share >= 0.9) return 1;
        if (share >= 0.7) return 0.75;
        if (share >= 0.4) return 0.5;
        return 0.25;
    }

    // url -> opens in the window, and url -> heat for this page's scale.
    function compute() {
        const d = window.dashboardInstance;
        const now = Date.now();
        const opens = new Map();
        const note = (b) => {
            const url = String(b?.url || '').trim();
            if (!url) return;
            opens.set(url, Math.max(opens.get(url) || 0, opensInWindow(b, now)));
        };
        (d?.allBookmarks || []).forEach(note);
        (d?.bookmarks || []).forEach(note);
        // The scale is the current page's; smart blocks may show rows from others.
        const pageCounts = [];
        const seen = new Set();
        (d?.bookmarks || []).forEach((b) => {
            const url = String(b?.url || '').trim();
            if (!url || seen.has(url)) return;
            seen.add(url);
            const n = opens.get(url) || 0;
            if (n > 0) pageCounts.push(n);
        });
        const heat = (n) => {
            if (n <= 0 || !pageCounts.length) return 0;
            const atMost = pageCounts.filter((c) => c <= n).length;
            return stepFor(atMost / pageCounts.length);
        };
        return { opens, heat };
    }

    function clearRow(row) {
        row.style.removeProperty('--heat');
        if (row._heatTitle !== undefined) {
            if (row._heatTitle === null) row.removeAttribute('title');
            else row.setAttribute('title', row._heatTitle);
            row._heatTitle = undefined;
            row._heatText = undefined;
        }
    }

    function paint() {
        frame = 0;
        const root = document.getElementById('dashboard-layout');
        if (!on || !root) return;
        const { opens, heat } = compute();
        root.querySelectorAll(ROW_SELECTOR).forEach((row) => {
            const url = String(row.getAttribute('data-bookmark-url') || '').trim();
            const n = opens.get(url) || 0;
            const h = heat(n);
            if (!h) {
                clearRow(row);
                return;
            }
            row.style.setProperty('--heat', String(h));
            const text = n === 1
                ? t('dashboard.usageHeatOne', '1 open in 90 days')
                : t('dashboard.usageHeatMany', '{n} opens in 90 days').replace('{n}', String(n));
            // Another title may have been set since: keep that one to restore.
            if (row._heatTitle === undefined || row.getAttribute('title') !== row._heatText) {
                row._heatTitle = row.getAttribute('title');
            }
            row._heatText = text;
            row.setAttribute('title', text);
        });
    }

    function schedule() {
        if (!on || frame) return;
        frame = requestAnimationFrame(paint);
    }

    function showLegend() {
        const root = document.getElementById('dashboard-layout');
        if (!root || document.getElementById('usage-heat-legend')) return;
        const legend = document.createElement('div');
        legend.id = 'usage-heat-legend';
        legend.className = 'usage-heat-legend';
        legend.setAttribute('role', 'note');
        const often = document.createElement('span');
        often.textContent = t('dashboard.usageHeatOften', 'Often');
        const bar = document.createElement('span');
        bar.className = 'usage-heat-legend-bar';
        bar.setAttribute('aria-hidden', 'true');
        const rarely = document.createElement('span');
        rarely.textContent = t('dashboard.usageHeatRarely', 'Rarely');
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'usage-heat-legend-close';
        close.textContent = '×';
        close.setAttribute('aria-label', t('dashboard.usageHeatClose', 'Turn usage heat off'));
        close.addEventListener('click', () => setOn(false));
        legend.append(often, bar, rarely, close);
        root.parentNode.insertBefore(legend, root);
    }

    function setOn(next, { notify = true } = {}) {
        next = !!next;
        if (next === on) return on;
        on = next;
        document.body.classList.toggle(BODY_CLASS, on);
        const root = document.getElementById('dashboard-layout');
        if (on) {
            showLegend();
            if (root && !observer) {
                observer = new MutationObserver(schedule);
                observer.observe(root, { childList: true, subtree: true });
            }
            paint();
        } else {
            observer?.disconnect();
            observer = null;
            if (frame) cancelAnimationFrame(frame);
            frame = 0;
            // The note points at the legend, which is going.
            window.CoachNote?.dismiss?.('usage-heat-intro');
            document.getElementById('usage-heat-legend')?.remove();
            root?.querySelectorAll(ROW_SELECTOR).forEach(clearRow);
        }
        if (on) explain();
        if (notify) {
            window.dashboardInstance?.showNotification?.(on
                ? t('dashboard.usageHeatOn', 'Usage heat on — opens in the last 90 days')
                : t('dashboard.usageHeatOff', 'Usage heat off'), 'success', { duration: 2000 });
        }
        return on;
    }

    /*
     * The first-use explainer is the shared coach note: it is remembered the way
     * the other one-time notes are (local key plus the synced setting promo), and
     * it points at the legend line. CoachNote.open shows it at once, past the
     * quiet first days, because it only comes after the reader turned heat on.
     */
    function explain() {
        window.CoachNote?.open?.('usage-heat-intro');
    }

    if (window.CoachNote) {
        window.CoachNote.define({
            id: 'usage-heat-intro',
            localKey: 'nextdash:usage-heat-intro-seen',
            anchor: () => document.getElementById('usage-heat-legend'),
            side: () => 'below',
            focus: true,
            outside: true,
            title: () => t('coachNote.usageHeatIntroTitle', 'Usage heat'),
            body: () => t('coachNote.usageHeatIntroBody', 'Rows are tinted by how often you opened them in the last 90 days: warm is often, cool is rarely, no tint is never. Nothing is saved \u2014 it is off again after a reload.'),
            okLabel: () => t('coachNote.usageHeatIntroOk', 'Got it'),
            // The key line sits in a flex row, the chip untranslated like the key legends.
            decorate: ({ body }) => {
                const row = document.createElement('div');
                row.className = 'usage-heat-intro-keys';
                const kbd = document.createElement('kbd');
                kbd.textContent = 'Shift+D';
                const label = document.createElement('span');
                label.textContent = t('coachNote.usageHeatIntroKeys', 'turns it on and off.');
                row.append(kbd, label);
                body.after(row);
            },
        });
    }

    window.DashboardUsageHeat = {
        isOn: () => on,
        setOn,
        toggle: () => setOn(!on),
    };
})();
