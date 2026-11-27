/**
 * What the guided tours share: none starts by itself, so the view's own Tour
 * button carries a dot until the tour is seen or the view has been visited
 * three times; and a tour on screen closes when the view it was opened on is
 * left, which counts as seen.
 */
(function (global) {
    'use strict';

    const VISITS_KEY = 'nextdash:tour-visits';
    const DOT_VISITS = 3;

    /** The view (or Config section) a visit counts for, per tour with a Tour button. */
    const HOMES = {
        inbox: 'inboxTutorialV3',
        library: 'bookmarksTutorialV1',
        docker: 'containersTutorialV3',
        glances: 'glancesTutorialV1',
        'config:widgets': 'widgetsTutorialV2',
        'config:monitoring': 'monitoringTutorialV1',
        'config:unraid': 'unraidTutorialV1',
        'config:assistant': 'assistantTutorialV1',
    };

    // Per browser. Kept in memory as well, for a browser that refuses storage.
    let visits = null;

    function readVisits() {
        if (visits) return visits;
        visits = {};
        try {
            const stored = JSON.parse(global.localStorage.getItem(VISITS_KEY) || '{}');
            if (stored && typeof stored === 'object') visits = stored;
        } catch { /* storage refused or unreadable: count from here */ }
        return visits;
    }

    function countVisit(id) {
        const all = readVisits();
        // One past the limit is all that ever needs telling apart.
        all[id] = Math.min((Number(all[id]) || 0) + 1, DOT_VISITS + 1);
        try {
            global.localStorage.setItem(VISITS_KEY, JSON.stringify(all));
        } catch { /* kept in memory only */ }
    }

    // Handed in by the callers: a view opened during start-up is switched to
    // before window.dashboardInstance is set.
    let dash = null;
    const dashboard = () => dash || global.dashboardInstance;

    /** Where the reader is: the view, and in Config the section as well. */
    function place() {
        const d = dashboard();
        const view = d?.activeView || 'bookmarks';
        return view === 'config' ? `config:${d.config?.instance?.section || ''}` : view;
    }

    function tourShowing() {
        const panel = global.document.querySelector('#app-modal.show .modal');
        return Boolean(panel) && [...panel.classList].some((name) => name.endsWith('-tutorial-modal'));
    }

    let last = 'bookmarks';
    let openedAt = null;

    /** A tour just went up, here. */
    function opened() {
        openedAt = place();
    }

    /**
     * Called wherever the view or the Config section changes. Closing the window
     * is a dismissal like Escape, so the tour records itself as seen.
     */
    function moved(from) {
        if (from) dash = from;
        const here = place();
        if (openedAt !== null && here !== openedAt) {
            openedAt = null;
            if (tourShowing()) global.AppModal?.hide?.();
        }
        if (here !== last) {
            last = here;
            if (HOMES[here]) countVisit(HOMES[here]);
        }
        refresh();
    }

    /** "Replay tours and tips": the visits start over with the seen list. */
    function reset() {
        visits = {};
        try {
            global.localStorage.removeItem(VISITS_KEY);
        } catch { /* kept in memory only */ }
        refresh();
    }

    function needsDot(id) {
        const settings = dashboard()?.settings;
        if (!settings || settings.enableSessionTips === false || settings.enableSectionTours === false) return false;
        if (global.MobileExperience?.shouldShowDiscoverabilityUi?.() === false) return false;
        if (global.DiscoverabilityState?.hasSeenTip?.(id) !== false) return false;
        return (Number(readVisits()[id]) || 0) <= DOT_VISITS;
    }

    function dotLabel() {
        const key = 'config.tourDotLabel';
        const value = dashboard()?.language?.t?.(key);
        return value && value !== key ? value : 'Not seen yet';
    }

    function paint(button) {
        const on = needsDot(button.getAttribute('data-tour-dot'));
        button.toggleAttribute('data-tour-new', on);
        if (on) button.setAttribute('aria-description', dotLabel());
        else button.removeAttribute('aria-description');
    }

    /** Make a button built as an element the Tour button of this tour. */
    function mark(button, id) {
        button.setAttribute('data-tour-dot', id);
        paint(button);
    }

    /** The same, for a button written as markup. */
    function attrs(id) {
        const dot = needsDot(id) ? ` data-tour-new aria-description="${global.NextDashHtml.escapeHtml(dotLabel())}"` : '';
        return `data-tour-dot="${id}"${dot}`;
    }

    function refresh() {
        global.document.querySelectorAll('[data-tour-dot]').forEach(paint);
    }

    global.ViewTours = { opened, moved, mark, attrs, refresh, reset, needsDot };
}(typeof window !== 'undefined' ? window : globalThis));
