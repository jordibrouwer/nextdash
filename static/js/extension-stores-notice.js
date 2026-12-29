/**
 * The browser extension is in the Chrome Web Store and on Firefox Add-ons.
 *
 * Told in three places, all fed from here:
 *   - a small card at the top right of the dashboard, under the bell;
 *   - a tip in the bell, there until it is read or a store was opened;
 *   - a panel in Config → Overview (renderOverviewExtensionWidget), always.
 *
 * The card stays until it is answered: a store opened (from here, the bell or
 * Overview), or its ×. Nothing else closes it, and a reload brings it back. It
 * is not a corner card (.quickstart-card): those share one corner and wait for
 * each other, and this one may stand for days. It waits for the first start
 * and nothing else, shows in the bookmarks view alone, and lies under every
 * dialog and the bell's own panel.
 *
 * Neither the card nor the tip is for a phone or the demo. The tip is not for
 * someone who already saved a page with the extension either: /api/inbox-stats
 * counts what came in through it, which is the only evidence the server has.
 * The card is: that evidence cannot tell a copy from a store from one loaded by
 * hand, which never updates, so it adds a line about removing the old copy.
 */
(function initExtensionStoresNotice(global) {
    'use strict';

    const PROMO_ID = 'extension-stores-card-v1';
    // A store was opened, from any of the three places: the tip has nothing left to say.
    const TAKEN_ID = 'extension-stores-taken-v1';
    // The card's × in this browser too, for when the server could not keep it.
    const SEEN_KEY = 'nextdash:extension-stores-closed';
    const START_DELAY_MS = 3500;
    const RETRY_MS = 2000;
    const MAX_ATTEMPTS = 150;
    const TEARDOWN_MS = 260;
    const EDGE = 16;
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

    let cardEl = null;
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

    function cardAnswered() {
        if (hasSeen(PROMO_ID)) return true;
        try {
            return global.localStorage?.getItem(SEEN_KEY) === '1';
        } catch (_) {
            return false;
        }
    }

    function markCardAnswered() {
        global.DiscoverabilityState?.markSettingPromoSeen?.(PROMO_ID);
        try { global.localStorage?.setItem(SEEN_KEY, '1'); } catch (_) { /* the server keeps it */ }
    }

    function storeOpened(id, from) {
        track(id, from);
        global.DiscoverabilityState?.markSettingPromoSeen?.(TAKEN_ID);
        closeCard();
        void global.NotificationBell?.refreshAll?.();
    }

    /** null when the server cannot say: no evidence either way, so nothing is told now. */
    async function extensionUsed() {
        if (used !== null) return used;
        try {
            const res = await fetch('/api/inbox-stats');
            if (!res.ok) return null;
            const stats = await res.json();
            used = Number(stats?.bySource?.extension) > 0;
            return used;
        } catch (_) {
            return null;
        }
    }

    /** What holds for the card and the tip alike. */
    function mayTell() {
        const settings = dash()?.settings;
        if (!settings || settings.enableInboxExtensionNotice === false) return false;
        if (global.DemoLock?.on || global.isPhoneDevice?.()) return false;
        return !hasSeen(TAKEN_ID);
    }

    /** The tip: for who has yet to find the extension. */
    async function worthTelling() {
        return mayTell() && (await extensionUsed()) === false;
    }

    /** The card: once for everyone. */
    async function cardWanted() {
        return mayTell() && (await extensionUsed()) !== null;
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

    /** Under the bell, in line with its right edge; in the window's corner when there is no bell. */
    function placeCard() {
        if (!cardEl) return;
        const rect = document.querySelector('.notification-bell-button')?.getBoundingClientRect();
        const drawn = rect && rect.width > 0 && rect.bottom > 0;
        const right = drawn ? document.documentElement.clientWidth - rect.right : EDGE;
        cardEl.style.top = `${Math.round(drawn ? rect.bottom + 12 : EDGE)}px`;
        cardEl.style.right = `${Math.round(Math.max(EDGE, right))}px`;
    }

    function closeCard() {
        const el = cardEl;
        if (!el) return;
        cardEl = null;
        global.removeEventListener('resize', placeCard);
        el.classList.remove('show');
        setTimeout(() => el.remove(), TEARDOWN_MS);
    }

    function showCard() {
        if (cardEl) return;
        const el = document.createElement('section');
        el.className = 'extension-stores-card';
        el.setAttribute('aria-label', t('dashboard.extensionStoresTitle', 'nextDash is now in your browser'));
        el.innerHTML = `
            <div class="quickstart-stripe"></div>
            <div class="quickstart-inner">
                <div class="quickstart-head">
                    <p class="quickstart-title">${esc(t('dashboard.extensionStoresTitle', 'nextDash is now in your browser'))}</p>
                    <button type="button" class="quickstart-close" data-extension-close aria-label="${esc(t('dashboard.newThemesClose', 'Close'))}">×</button>
                </div>
                <p class="notice-card-text">${esc(t('dashboard.extensionStoresIntro', 'The official nextDash extension is in the Chrome Web Store and on Firefox Add-ons.'))}
                    ${esc(t('config.overviewExtensionText', 'Save pages and find your bookmarks from any tab.'))}</p>
                ${tilesHtml('card')}
                ${used ? `<p class="extension-stores-note" data-extension-old-copy>${esc(t('dashboard.extensionStoresOldCopy', 'Did you load the extension by hand before? Then remove that copy first. The one from the store updates by itself.'))}</p>` : ''}
                <p class="extension-stores-note">${esc(t('dashboard.extensionStoresNote', 'Edge, Brave and Vivaldi use the Chrome version. You can find both links again in Config → Overview.'))}</p>
            </div>`;
        el.querySelector('[data-extension-close]').addEventListener('click', () => {
            track('close');
            markCardAnswered();
            closeCard();
        });
        document.body.appendChild(el);
        cardEl = el;
        placeCard();
        global.addEventListener('resize', placeCard);
        requestAnimationFrame(() => el.classList.add('show'));
        track('shown');
    }

    /** Not during a fresh install's quiet start, nor over the animation that shows how blocks move. */
    function free() {
        const settings = dash()?.settings;
        if (!settings) return false;
        const quiet = global.FirstStart?.quiet?.(settings) ?? null;
        if (quiet === true || (quiet === null && settings.onboardingCompleted === false)) return false;
        return !document.body.classList.contains('is-block-move-intro');
    }

    function start() {
        let attempts = 0;
        const tick = async () => {
            attempts += 1;
            if (cardEl || cardAnswered()) return;
            // Asked again after the wait for the stats: the moment may have passed.
            if (free() && (await cardWanted()) && free() && !cardAnswered()) {
                showCard();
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

    global.ExtensionStoresNotice = { tilesHtml, worthTelling, cardWanted, cardAnswered, DOCS_URL, PROMO_ID, TAKEN_ID, SEEN_KEY };
}(typeof window !== 'undefined' ? window : globalThis));
