/**
 * "You open Paperless often. Shall nextDash keep an eye on it?"
 *
 * A service on the home network that was opened five times or more and that
 * nothing checks yet: one quiet row in the notifications bell offers to monitor
 * it, and Yes is all it takes. The one opened last goes first, and a new offer
 * comes at most once a week. "No" is for that service and for good; Config's
 * "Bring back dismissed notifications" undoes it.
 *
 * The row has one fixed id, so the address of a service never ends up in the
 * usage figures. Which service is on offer and since when is kept as the read
 * mark of a row that is never drawn (SLOT_ID), and each refusal as the "No" of
 * another one, so both follow the reader between browsers.
 */
(function initMonitorOfferNotice(global) {
    'use strict';

    if (!global.NoticeCard?.define) return;

    const ID = 'monitor-offer';
    const SLOT_ID = 'monitor-offer-slot';
    const OPENS = 5;
    const WEEK_MS = 7 * 24 * 3600 * 1000;
    // The browser's own machine: the server would check itself instead.
    const OWN_MACHINE = /^(localhost|127\.|\[::1\])/;

    const dash = () => global.dashboardInstance || null;
    const states = () => global.DiscoverabilityState || null;
    const refusalId = (host) => `${ID}:${host}`;

    function t(key, fallback, vars = {}) {
        const value = dash()?.language?.t?.(key);
        const text = value && value !== key ? value : fallback;
        return Object.entries(vars).reduce((acc, [name, v]) => acc.replaceAll(`{${name}}`, String(v)), text);
    }

    /** Host and port of a service at home, or '' for any other address. */
    function homeHost(url) {
        try {
            const { protocol, hostname, host } = new URL(url);
            if (!/^https?:$/.test(protocol) || OWN_MACHINE.test(hostname)) return '';
            return global.TagSuggestions?.isPrivateHost?.(hostname) ? host : '';
        } catch {
            return '';
        }
    }

    /** The services that qualify, the one opened last first; one bookmark per host. */
    function candidates() {
        const all = (dash()?.allBookmarks || []).map((bookmark) => ({ bookmark, host: homeHost(bookmark.url) }))
            .filter((row) => row.host);
        // A second bookmark to a service that is checked already needs no offer.
        const checked = new Set(all.filter((r) => r.bookmark.monitor || r.bookmark.checkStatus).map((r) => r.host));
        const seen = new Set();
        return all
            .filter((r) => Number(r.bookmark.openCount) >= OPENS && !checked.has(r.host)
                && !states().getBellRecord(refusalId(r.host)).no?.forever)
            .sort((a, b) => new Date(b.bookmark.lastOpened || 0) - new Date(a.bookmark.lastOpened || 0))
            .filter((r) => !seen.has(r.host) && seen.add(r.host));
    }

    /** The service on offer now as { bookmark, host, since }, or null. */
    function offer() {
        if (!dash()?.settings || !states() || global.DemoLock?.on) return null;
        const wanted = candidates();
        const [host, since] = states().getBellRecord(SLOT_ID).read?.ids || [];
        const current = wanted.find((r) => r.host === host);
        if (current) return { ...current, since };
        if (!wanted.length || Date.now() - (Number(since) || 0) < WEEK_MS) return null;
        const now = String(Date.now());
        states().markBellRead(SLOT_ID, { count: 1, ids: [wanted[0].host, now] });
        return { ...wanted[0], since: now };
    }

    async function monitor() {
        const d = dash();
        const { bookmark } = offer() || {};
        if (!bookmark || !global.CheckMode) return;
        const mode = global.CheckMode.MONITOR;
        const pageId = d.resolveBookmarkPageId(bookmark);
        const outcome = await global.CheckMode.apply({
            pageId,
            index: d.resolveBookmarkIndexOnPage(bookmark, pageId),
            url: bookmark.url,
            mode,
            name: bookmark.name,
        });
        if (outcome !== 'changed') return;
        global.CheckMode.syncLocalCopies({ pageId, url: bookmark.url, mode });
        d.renderDashboard?.({ incremental: false });
        d.updateHealthBadge?.();
    }

    const card = global.NoticeCard.define({
        id: ID,
        title: () => t('dashboard.monitorOfferTitle', 'Monitor a service you use'),
        bell: {
            kind: 'quiet',
            group: 'tips',
            icon: '\u{1F440}',
            no: 'state',
            state: async () => {
                const on = offer();
                return on ? {
                    count: 1,
                    ids: [`${on.host}@${on.since}`],
                    text: t('dashboard.monitorOfferText', 'You open {name} often. Shall nextDash keep an eye on it?',
                        { name: on.bookmark.name || on.host }),
                } : null;
            },
            actions: [{ label: () => t('dashboard.monitorOfferYes', 'Yes, monitor it'), primary: true, onClick: () => void monitor() }],
            onNo: () => {
                const on = offer();
                if (on) states().markBellNo(refusalId(on.host), { count: 1, forever: true });
                // The slot is let go, but not its week: brought back later, the
                // same service is a new offer rather than one already refused.
                if (on) states().markBellRead(SLOT_ID, { count: 1, ids: ['-', on.since] });
            },
        },
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => card.autoStart(), { once: true });
    else card.autoStart();

    global.MonitorOffer = { ID, SLOT_ID, OPENS, offer, refusalId };
})(window);
