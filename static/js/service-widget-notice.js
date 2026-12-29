/**
 * "Jellyfin also has a widget for your dashboard."
 *
 * A bookmark to a service at home that nextDash has a widget for, and no such
 * widget yet: one quiet row in the notifications bell offers it, with the
 * address already filled in. One service at a time and at most a new one per
 * week. "No" is for that service and for good; Config's "Bring back dismissed
 * notifications" undoes it.
 *
 * Each service is a bell source of its own, so the bell keeps the "No" apart.
 * Which one is on offer, and since when, is kept as the read mark of a row
 * that is never drawn (SLOT_ID), so it follows the reader between browsers.
 */
(function initServiceWidgetNotice(global) {
    'use strict';

    if (!global.NoticeCard?.define) return;

    // An app of the tag catalogue (internal/app/tag_apps.json) and the widget
    // that reads it. Plex is read through Tautulli, so Tautulli's address counts.
    const SERVICES = {
        jellyfin: 'jellyfin',
        emby: 'emby',
        tautulli: 'plex',
        'home-assistant': 'homeassistant',
        immich: 'immich',
        sonarr: 'sonarr',
        radarr: 'radarr',
        seerr: 'seerr',
        jellyseerr: 'seerr',
        overseerr: 'seerr',
        qbittorrent: 'qbittorrent',
        sabnzbd: 'sabnzbd',
        'adguard-home': 'adguard',
        'pi-hole': 'pihole',
        beszel: 'beszel',
        prowlarr: 'prowlarr',
        bazarr: 'bazarr',
        jellystat: 'jellystat',
    };
    const SLOT_ID = 'service-widget-slot';
    const WEEK_MS = 7 * 24 * 3600 * 1000;
    const FRESH_MS = 30 * 1000;

    let looked = null; // { at, promise }: one look serves every source of a refresh

    const dash = () => global.dashboardInstance || null;
    const rowId = (app) => `service-widget-${app}`;

    function t(key, fallback, vars = {}) {
        const value = dash()?.language?.t?.(key);
        const text = value && value !== key ? value : fallback;
        return Object.entries(vars).reduce((acc, [name, v]) => acc.replaceAll(`{${name}}`, String(v)), text);
    }

    /** The bookmarks that are one of the services, first bookmark per service. */
    function recognised(apps) {
        const items = (dash()?.allBookmarks || []).map((b) => ({ url: b.url, name: b.name || '', title: b.previewTitle || '' }));
        const found = new Map();
        global.TagSuggestions.appsAtHome(items, apps).forEach(({ item, app }) => {
            if (SERVICES[app.id] && !found.has(app.id)) {
                found.set(app.id, { app: app.id, name: app.app, type: SERVICES[app.id], server: serverOf(item.url, app) });
            }
        });
        return Object.keys(SERVICES).filter((id) => found.has(id)).map((id) => found.get(id));
    }

    /** Where the service runs: the address without the page of it, but with a path of its own (/sonarr). */
    function serverOf(url, app) {
        const parsed = new URL(url);
        const first = parsed.pathname.split('/')[1] || '';
        return parsed.origin + (app.labels.has(first.toLowerCase()) ? `/${first}` : '');
    }

    /** The kinds of widget on every page, or null when a page did not answer. */
    async function widgetTypes() {
        const d = dash();
        const types = new Set((d.widgets || []).map((w) => String(w?.type || '')));
        for (const page of d.pages || []) {
            if (String(page.id) === String(d.currentPageId) && Array.isArray(d.widgets)) continue;
            try {
                const res = await fetch(`/api/pages/${encodeURIComponent(page.id)}/blocks`, { cache: 'no-store' });
                if (!res.ok) return null;
                ((await res.json())?.widgets || []).forEach((w) => types.add(String(w?.type || '')));
            } catch {
                return null;
            }
        }
        return types;
    }

    async function look() {
        const d = dash();
        const states = global.DiscoverabilityState;
        if (!d?.settings || !states || !global.TagSuggestions?.appsAtHome) return null;
        if (global.DemoLock?.on || global.FirstStart?.quiet?.() === true) return null;
        const catalogue = await global.TagCatalogue?.load?.();
        const open = recognised(catalogue?.apps).filter((s) => !states.getBellRecord(rowId(s.app)).no?.forever);
        if (!open.length) return null;
        const types = await widgetTypes();
        if (!types) return null;
        // One widget of a service is enough: jellyfin-playing counts for Jellyfin.
        const has = (type) => [...types].some((have) => have === type || have.startsWith(`${type}-`));
        const wanted = open.filter((s) => !has(s.type));
        const [app, since] = states.getBellRecord(SLOT_ID).read?.ids || [];
        const current = wanted.find((s) => s.app === app);
        if (current) return current;
        if (!wanted.length || Date.now() - (Number(since) || 0) < WEEK_MS) return null;
        states.markBellRead(SLOT_ID, { count: 1, ids: [wanted[0].app, String(Date.now())] });
        return wanted[0];
    }

    /** The service on offer now, or null. */
    function offer() {
        if (!looked || Date.now() - looked.at > FRESH_MS) looked = { at: Date.now(), promise: look() };
        return looked.promise;
    }

    /** The Add wizard on the service's connect screen, its address filled in. */
    async function add(service) {
        looked = null;
        const config = dash()?.config;
        if (!config?.openConfigView) return;
        await config.openConfigView('widgets');
        const panel = config.instance || config;
        await panel.ensureSection?.('widgets');
        panel.openWidgetWizard?.({ type: service.type, screen: 'connect', server: service.server });
    }

    const cards = Object.keys(SERVICES).map((app) => global.NoticeCard.define({
        id: rowId(app),
        title: () => t('dashboard.serviceWidgetNoticeTitle', 'A widget for a service you use'),
        bell: {
            kind: 'quiet',
            group: 'tips',
            icon: '\u{1F9E9}',
            no: 'forever',
            state: async () => {
                const service = await offer();
                return service?.app === app ? {
                    count: 1,
                    text: t('dashboard.serviceWidgetNoticeText', '{name} also has a widget for your dashboard', { name: service.name }),
                } : null;
            },
            actions: [{
                label: () => t('dashboard.serviceWidgetNoticeAdd', 'Add the widget'),
                primary: true,
                onClick: async () => {
                    const service = await offer();
                    if (service) await add(service);
                },
            }],
            onNo: () => { looked = null; },
            onReset: () => { looked = null; },
        },
    }));

    const start = () => cards.forEach((card) => card.autoStart());
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();

    global.ServiceWidgetNotice = { SERVICES, SLOT_ID, WEEK_MS, offer, forget: () => { looked = null; } };
})(window);
