/**
 * The browser extension is in the Chrome Web Store and on Firefox Add-ons.
 *
 * Told in three places, all fed from here:
 *   - a window in the middle of the dashboard, once per install;
 *   - a tip in the bell, there until it is read or a store was opened;
 *   - a panel in Config → Overview (renderOverviewExtensionWidget), always.
 *
 * The window counts as answered the moment it is shown, so closing it any way
 * at all leaves it answered. It waits for the same free moment a corner card
 * does (NoticeCard.cornerIsFree: no other dialog, not in the first start's
 * quiet, bookmarks view, not the demo). Neither the window nor the tip is for
 * a phone, or for someone who already saved a page with the extension:
 * /api/inbox-stats counts what came in through it, which is the only evidence
 * the server has.
 */
(function initExtensionStoresNotice(global) {
    'use strict';

    const PROMO_ID = 'extension-stores-v1';
    // A store was opened, from any of the three places: the tip has nothing left to say.
    const TAKEN_ID = 'extension-stores-taken-v1';
    // The window's answer in this browser too, for when the server could not keep it.
    const SEEN_KEY = 'nextdash:extension-stores-seen';
    const START_DELAY_MS = 3500;
    const RETRY_MS = 2000;
    const MAX_ATTEMPTS = 150;
    const DOCS_URL = 'https://nextdash.cc/docs/browser-extension-and-capture.html';

    const STORES = {
        chrome: {
            name: 'Chrome',
            store: 'Chrome Web Store',
            icon: '/static/img/extension/chrome.png',
            url: 'https://chromewebstore.google.com/detail/nextdash-bookmark-saver/jpgmhccpiikhmbfljlflbnpjmdjcimip',
        },
        firefox: {
            name: 'Firefox',
            store: 'Firefox Add-ons',
            icon: '/static/img/extension/firefox.png',
            url: 'https://addons.mozilla.org/firefox/addon/nextdash-bookmark-saver/',
        },
    };

    let shown = false;
    let used = null; // cached for the session once /api/inbox-stats answers

    function dash() {
        return global.dashboardInstance || null;
    }

    function t(key, fallback) {
        const lang = dash()?.language;
        if (!lang?.t) return fallback;
        const value = lang.t(key);
        return value && value !== key ? value : fallback;
    }

    function esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function track(action, from) {
        global.nextdashTrack?.('extension-stores', from ? { action, from } : { action });
    }

    /** The store this browser installs from; '' for one that takes neither (Safari). */
    function ownStore() {
        const ua = String(global.navigator?.userAgent || '');
        if (/Firefox\//.test(ua)) return 'firefox';
        return /Chrome\//.test(ua) ? 'chrome' : '';
    }

    function hasSeen(id) {
        return global.DiscoverabilityState?.hasSeenSettingPromo?.(id) === true;
    }

    function windowAnswered() {
        if (hasSeen(PROMO_ID)) return true;
        try {
            return global.localStorage?.getItem(SEEN_KEY) === '1';
        } catch (_) {
            return false;
        }
    }

    function markWindowAnswered() {
        global.DiscoverabilityState?.markSettingPromoSeen?.(PROMO_ID);
        try { global.localStorage?.setItem(SEEN_KEY, '1'); } catch (_) { /* the server keeps it */ }
    }

    function storeOpened(id, from) {
        track(id, from);
        global.DiscoverabilityState?.markSettingPromoSeen?.(TAKEN_ID);
        void global.NotificationBell?.refreshAll?.();
    }

    async function extensionUsed() {
        if (used !== null) return used;
        try {
            const res = await fetch('/api/inbox-stats');
            if (!res.ok) return true; // no evidence either way: say nothing now
            const stats = await res.json();
            used = Number(stats?.bySource?.extension) > 0;
            return used;
        } catch (_) {
            return true;
        }
    }

    /** What holds for the window and the tip alike. */
    async function worthTelling() {
        const settings = dash()?.settings;
        if (!settings || settings.enableInboxExtensionNotice === false) return false;
        if (global.DemoLock?.on || global.isPhoneDevice?.()) return false;
        if (hasSeen(TAKEN_ID)) return false;
        return !(await extensionUsed());
    }

    /** The two store links. `from` names the place, for the statistics. */
    function tilesHtml(from) {
        const own = ownStore();
        const tiles = Object.entries(STORES).map(([id, s]) => `
            <a class="extension-store${id === own ? ' is-own' : ''}" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer"
               data-extension-store="${id}" data-extension-from="${esc(from)}">
                <img src="${esc(s.icon)}" alt="" width="28" height="28">
                <span><b>${esc(s.name)}</b><small>${esc(s.store)}</small></span>
            </a>`).join('');
        return `<div class="extension-stores">${tiles}</div>`;
    }

    // One listener for the tiles wherever they are drawn; the link does the opening.
    function onStoreClick(event) {
        const link = event.target?.closest?.('[data-extension-store]');
        if (link) storeOpened(link.getAttribute('data-extension-store'), link.getAttribute('data-extension-from'));
    }
    document.addEventListener('click', onStoreClick);
    // A middle click opens the store in a background tab, and sends no click.
    document.addEventListener('auxclick', (event) => { if (event.button === 1) onStoreClick(event); });

    function openDocs() {
        track('docs');
        global.open(DOCS_URL, '_blank', 'noopener');
    }

    function show() {
        if (!global.AppModal || shown) return;
        shown = true;
        markWindowAnswered();
        track('shown');
        const search = esc(t('dashboard.extensionStoresPointSearch', 'Type {key} and a space in the address bar to search'))
            .replace('{key}', '<kbd>nd</kbd>');
        global.AppModal.show({
            title: t('dashboard.extensionStoresTitle', 'nextDash is now in your browser'),
            htmlMessage: `
                <div class="extension-stores-window">
                    <div class="extension-stores-pitch">
                        <div>
                            <p>${esc(t('dashboard.extensionStoresIntro', 'The official nextDash extension is in the Chrome Web Store and on Firefox Add-ons.'))}</p>
                            <ul>
                                <li>${esc(t('dashboard.extensionStoresPointSave', 'Save the page you are on from the toolbar'))}</li>
                                <li>${esc(t('dashboard.extensionStoresPointFind', 'Find your bookmarks from any tab'))}</li>
                                <li>${search}</li>
                            </ul>
                        </div>
                        <img src="/static/img/extension/search.webp" width="700" height="678"
                             alt="${esc(t('dashboard.extensionStoresImageAlt', 'The extension’s popup, with bookmarks found for “dock”'))}">
                    </div>
                    ${tilesHtml('window')}
                    <p class="extension-stores-note">${esc(t('dashboard.extensionStoresNote', 'Edge, Brave and Vivaldi use the Chrome version. You can find both links again in Config → Overview.'))}</p>
                    <p class="extension-stores-note extension-stores-marks">${esc(t('dashboard.extensionStoresMarks', 'Chrome is a trademark of Google LLC. Firefox is a trademark of the Mozilla Foundation.'))}</p>
                </div>`,
            confirmText: t('dashboard.extensionStoresHow', 'How it works'),
            cancelText: t('dashboard.extensionStoresGotIt', 'Got it'),
            modalClass: 'extension-stores-modal',
            modalMaxWidth: '42rem',
            initialFocusSelector: '#modal-actions .modal-button:last-child',
            onConfirm: openDocs,
        });
    }

    function start() {
        let attempts = 0;
        const free = () => global.AppModal && global.NoticeCard?.cornerIsFree?.('extension-stores') === true;
        const tick = async () => {
            attempts += 1;
            if (shown || windowAnswered()) return;
            // Asked again after the wait for the stats: the moment may have passed.
            if (free() && (await worthTelling()) && free() && !windowAnswered()) {
                show();
                return;
            }
            if (attempts < MAX_ATTEMPTS) setTimeout(tick, RETRY_MS);
        };
        setTimeout(tick, START_DELAY_MS);
    }

    function bellAction(id) {
        return {
            name: id,
            label: STORES[id].name,
            iconSrc: STORES[id].icon,
            primary: ownStore() === id,
            marksRead: true,
            onClick: () => {
                global.open(STORES[id].url, '_blank', 'noopener');
                storeOpened(id, 'bell');
            },
        };
    }

    // A tip in the bell, in every view; it stays until it is read or a store was opened.
    const card = global.NoticeCard.define({
        id: 'extension-stores',
        title: () => t('dashboard.extensionStoresTitle', 'nextDash is now in your browser'),
        bell: {
            kind: 'tip',
            group: 'tips',
            icon: '\u{1F9E9}',
            no: 'forever',
            state: async () => ((await worthTelling()) ? {
                count: 1,
                text: t('dashboard.extensionStoresIntro', 'The official nextDash extension is in the Chrome Web Store and on Firefox Add-ons.'),
            } : null),
            actions: [bellAction('chrome'), bellAction('firefox')],
        },
    });

    function init() {
        card.autoStart();
        start();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }

    global.ExtensionStoresNotice = { tilesHtml, worthTelling, windowAnswered, DOCS_URL, PROMO_ID, TAKEN_ID, SEEN_KEY };
}(typeof window !== 'undefined' ? window : globalThis));
