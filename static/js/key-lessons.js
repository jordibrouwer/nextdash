/**
 * Learn a key while you click.
 *
 * Do the same thing with the mouse for the fifth time and one short tip names
 * the key that does it too; after that, never again for that action. Only what
 * you really use comes by, so there is no list and no tour to sit through.
 *
 * What has a key is read from the page: a button, a page tab or an entry of the
 * right-click menu carries it in aria-keyshortcuts. BY_SELECTOR adds the few
 * header places that have a key without saying so.
 *
 * The clicks are counted in this browser; which tips were given is kept with
 * the other tips on the server. Off with "Show occasional keyboard tips", with
 * single keys switched off, on a phone and in the demo.
 */
(function initKeyLessons(global) {
    'use strict';

    const STORE_KEY = 'nextdash-key-lessons';
    const CLICKS = 5;
    const DELAY_MS = 700; // after what the click opened has come up
    const SHOW_MS = 9000;

    const BY_SELECTOR = [
        ['.library-link-anchor', 'library', 'Shift+B'],
        ['.docker-link-anchor', 'docker', 'Shift+C'],
        ['.notification-bell-button', 'bell', 'Shift+N'],
        ['#quick-launch-button', 'quick-launch', 'Shift+Q'],
        ['#whats-new-btn', 'whats-new', 'Shift+V'],
    ];

    const dash = () => global.dashboardInstance || null;

    function t(key, fallback) {
        const value = dash()?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    /** { id, key, kind } of the thing clicked, or null when it has no key. */
    function lessonFor(target) {
        const entry = target.closest('#bookmark-context-menu [data-action][aria-keyshortcuts]');
        if (entry) {
            const id = entry.getAttribute('data-action');
            // With several bookmarks ticked the keys are those of the selection.
            return id.startsWith('multi-') ? null
                : { id: `menu-${id}`, key: entry.querySelector('kbd')?.textContent || '', kind: 'row' };
        }
        const tab = target.closest('.page-nav-btn[role="tab"][aria-keyshortcuts]');
        if (tab && !tab.id) {
            // The compact switcher opens the list of pages instead of a page.
            if (dash()?.pageNav?.pageSwitcherStyle?.() === 'compact') return null;
            return { id: 'page-tab', key: tab.getAttribute('aria-keyshortcuts'), kind: 'page' };
        }
        const named = BY_SELECTOR.find(([selector]) => target.closest(selector));
        if (named) return { id: named[1], key: named[2], kind: 'button' };
        const button = target.closest('button[id][aria-keyshortcuts], a[aria-keyshortcuts]');
        if (!button) return null;
        // Several keys are a list with spaces; one is enough to learn.
        return { id: button.id || button.className.split(' ')[0], key: button.getAttribute('aria-keyshortcuts').split(' ')[0], kind: 'button' };
    }

    function wanted(lesson) {
        const d = dash();
        if (!d?.settings || d.settings.enableSessionTips === false || global.DemoLock?.on) return false;
        if (d.settings.shortcutsModifierOnly === true && !global.ShortcutGate?.labelWorks?.(lesson.key)) return false;
        if (global.MobileExperience?.shouldShowDiscoverabilityUi?.() === false) return false;
        if (global.FirstStart?.quiet?.() === true) return false;
        return Boolean(lesson.key) && !global.DiscoverabilityState?.hasSeenTip?.(`key-lesson:${lesson.id}`);
    }

    function counts() {
        try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
    }

    function save(all) {
        try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch { /* counted again next time */ }
    }

    const SENTENCES = {
        button: ['dashboard.keyLessonButton', '{key} does the same as this click.'],
        page: ['dashboard.keyLessonPage', '{key} opens this page too: every page tab has its number.'],
        row: ['dashboard.keyLessonRow', 'Without the menu: go to the bookmark with the arrow keys and press {key}.'],
    };

    function show(lesson) {
        // Something else is being said: this one waits for the next click.
        if (global.AppNotification._busy || !wanted(lesson)) return;
        const escape = global.NextDashHtml.escapeHtml;
        const text = escape(t(...SENTENCES[lesson.kind]))
            .replace('{key}', global.ShortcutFormat.keysToHtml(lesson.key));
        global.AppNotification.show(
            `<span class="app-notification-tip-label">${escape(t('dashboard.sessionTipLabel', 'Tip'))}</span> ${text}`,
            'promo', { allowHtml: true, durationMs: SHOW_MS });
        global.DiscoverabilityState?.markTipSeen?.(`key-lesson:${lesson.id}`);
        const all = counts();
        delete all[lesson.id];
        save(all);
        global.nextdashTrack?.('key-lesson', { action: lesson.id });
    }

    let pointer = 'mouse';
    document.addEventListener('pointerdown', (e) => { pointer = e.pointerType; }, true);

    // In the capture phase: a menu is gone from the page by the time its click bubbles up.
    document.addEventListener('click', (e) => {
        // No detail: Enter on a button, or a click() from a script.
        if (!e.isTrusted || !e.detail || pointer !== 'mouse' || !(e.target instanceof Element)) return;
        const lesson = lessonFor(e.target);
        if (!lesson || !wanted(lesson)) return;
        const all = counts();
        all[lesson.id] = (Number(all[lesson.id]) || 0) + 1;
        save(all);
        if (all[lesson.id] >= CLICKS) setTimeout(() => show(lesson), DELAY_MS);
    }, true);

    global.KeyLessons = { STORE_KEY, CLICKS };
})(window);
