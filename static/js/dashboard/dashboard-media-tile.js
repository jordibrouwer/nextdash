/**
 * Media tiles: a service's newest things, with posters, in one of four layouts.
 *
 * Jellyfin was the first; Sonarr and Radarr draw through the same code. A
 * service registers its id, its name and its words, and everything else --
 * the layouts, the pictures, the detail card, where a click goes -- is here.
 *
 * How wide the tile is comes from the panel's container query, not from
 * config.columns: the wide-only blocks are always built and hidden when the
 * tile is narrow, so a two-column widget on a one-column dashboard (or a
 * phone) reads as the one-column version.
 *
 * Items are buttons rather than anchors, as in the RSS tile: keyboard
 * navigation walks the buttons in a widget body, and bindRowAction's
 * data-widget-href gives back what an anchor was for.
 */
(function () {
    'use strict';

    const NARROW_STRIP = 4;
    // How long a scene's tick shows before the tile reads Home Assistant again.
    const SCENE_REDRAW_MS = 1500;
    const WIDE_STRIP = 8;

    /*
     * What every tile says, unless its service says it differently.
     *
     * {name} is the service's name. Jellyfin overrides every key with the ones
     * it shipped with in v1.19.4, so its translations keep working.
     */
    const DEFAULT_WORDS = {
        notSetUp: ['dashboard.widgetMediaNotSetUp', 'Connect {name} in this widget’s settings.'],
        notAllowed: ['dashboard.widgetMediaNotAllowed',
            '{name} is on your local network, and local addresses are not allowed yet. Allow them in Config first.'],
        refused: ['dashboard.widgetMediaRefused', '{name} refused the API key.'],
        noLibraries: ['dashboard.widgetMediaNoLibraries', 'Nothing chosen to show. Choose again in the settings.'],
        noEntities: ['dashboard.widgetMediaNoEntities', 'Nothing chosen to show. Choose again in the settings.'],
        unreachable: ['dashboard.widgetMediaUnreachable', '{name} could not be reached.'],
        justNow: ['dashboard.widgetMediaJustNow', 'just now'],
        minutesAgo: ['dashboard.widgetMediaMinutesAgo', '{n}m'],
        hoursAgo: ['dashboard.widgetMediaHoursAgo', '{n}h'],
        daysAgo: ['dashboard.widgetMediaDaysAgo', '{n}d'],
        today: ['dashboard.widgetMediaToday', 'today'],
        inDays: ['dashboard.widgetMediaInDays', 'in {n}d'],
        waiting: ['dashboard.widgetMediaWaiting', 'Loading…'],
        nothing: ['dashboard.widgetMediaNothing', 'Nothing new.'],
        groupFailed: ['dashboard.widgetMediaGroupFailed', 'This part could not be read just now. It is tried again shortly.'],
        open: ['dashboard.widgetMediaOpen', 'Open in {name}'],
        close: ['dashboard.widgetMediaClose', 'Close'],
        actionOpen: ['widgetActionMediaOpen', 'Open in {name}'],
        actionDetails: ['widgetActionMediaDetails', 'Show details'],
        perSecond: ['dashboard.widgetMediaPerSecond', '{size}/s'],
        totalsActive: ['dashboard.widgetMediaTotalsActive', '{n} downloading'],
        totalsPaused: ['dashboard.widgetMediaTotalsPaused', '{n} paused'],
        switchLabel: ['dashboard.widgetMediaSwitchLabel', '{title} on or off'],
        start: ['dashboard.widgetMediaStart', 'Start'],
        started: ['dashboard.widgetMediaStarted', '✓'],
        viewOnly: ['dashboard.widgetMediaViewOnly', 'View only'],
        switchFailed: ['dashboard.widgetMediaSwitchFailed', 'Could not switch {title}.'],
        actionFailed: ['dashboard.widgetMediaActionFailed', 'That did not work for {title}.'],
        actionSure: ['dashboard.widgetMediaActionSure', 'Sure?'],
        pause: ['dashboard.widgetMediaPause', 'Pause'],
        resume: ['dashboard.widgetMediaResume', 'Resume'],
        pauseAll: ['dashboard.widgetMediaPauseAll', 'Pause all'],
        resumeAll: ['dashboard.widgetMediaResumeAll', 'Resume all'],
        approve: ['dashboard.widgetMediaApprove', 'Approve'],
        decline: ['dashboard.widgetMediaDecline', 'Decline'],
        search: ['dashboard.widgetMediaSearch', 'Search'],
        notFound: ['dashboard.widgetMediaNotFound', 'not found'],
        valueOn: ['dashboard.widgetMediaValueOn', 'on'],
        valueOff: ['dashboard.widgetMediaValueOff', 'off'],
        valueOpen: ['dashboard.widgetMediaValueOpen', 'open'],
        valueClosed: ['dashboard.widgetMediaValueClosed', 'closed'],
        valueDetected: ['dashboard.widgetMediaValueDetected', 'detected'],
        valueClear: ['dashboard.widgetMediaValueClear', 'clear'],
        valueLocked: ['dashboard.widgetMediaValueLocked', 'locked'],
        valueUnlocked: ['dashboard.widgetMediaValueUnlocked', 'unlocked'],
        valueUnavailable: ['dashboard.widgetMediaValueUnavailable', 'unavailable'],
        playingDirect: ['dashboard.widgetMediaPlayingDirect', 'Direct play'],
        playingTranscode: ['dashboard.widgetMediaPlayingTranscode', 'Transcoding'],
        playingLeft: ['dashboard.widgetMediaPlayingLeft', '−{n} min'],
        items: ['dashboard.widgetMediaItems', '{n} items'],
        yearAgo: ['dashboard.widgetMediaYearAgo', '1 year ago'],
        yearsAgo: ['dashboard.widgetMediaYearsAgo', '{n} years ago'],
        slidePrev: ['dashboard.widgetMediaSlidePrev', 'Previous photo'],
        slideNext: ['dashboard.widgetMediaSlideNext', 'Next photo'],
        slidePause: ['dashboard.widgetMediaSlidePause', 'Pause the slideshow'],
        slidePlay: ['dashboard.widgetMediaSlidePlay', 'Play the slideshow'],
        slideCount: ['dashboard.widgetMediaSlideCount', '{n} of {total}'],
    };

    /* A glyph per kind of entity; Home Assistant's own mdi: icons would need a font. */
    const ENTITY_GLYPHS = {
        light: '💡', switch: '🔌', fan: '🌀', toggle: '⏻', scene: '🎬', script: '📜',
        temperature: '🌡', humidity: '💧', battery: '🔋', power: '⚡', energy: '⚡', illuminance: '☀',
        door: '🚪', window: '🪟', motion: '🏃', lock: '🔒', cover: '▤', sensor: '◉',
    };

    const ERROR_WORDS = {
        'system gone': 'systemGone',
        'no systems': 'noSystems',
        'not set up': 'notSetUp',
        'address not allowed': 'notAllowed',
        'key refused': 'refused',
        'no libraries': 'noLibraries',
        'no entities': 'noEntities',
        unreachable: 'unreachable',
    };

    const services = {};

    /**
     * Register a service: { id, name, words: {key: [i18nKey, fallback]},
     * emptyGroup: {groupId: [i18nKey, fallback]} }. Returns its renderer.
     *
     * A download client adds { art: false, keepOrder: true, minTtl, ttl }: no
     * pictures, the client's own order (its sort is a setting), and a faster
     * refresh than the minute a library needs.
     *
     * A service whose answer is not a list of titles (Beszel's meters) adds
     * endpoint(widget, pageId) names the address to read instead of
     * /api/widgets/<id>, for a tile fed from nextDash's own data.
     *
     * draw(wrap, dash, widget, items, result): it draws the answer itself,
     * empty answers included, and the layouts above are not used.
     */
    function register(service) {
        services[service.id] = service;
        return (body, widget, dash) => render(body, widget, dash, service);
    }

    function serviceOf(widget) {
        return services[widget?.type] || { id: widget?.type, name: widget?.type, words: {} };
    }

    function say(dash, widget, key, values = {}) {
        const service = serviceOf(widget);
        const [i18n, fallback] = service.words?.[key] || DEFAULT_WORDS[key] || [key, key];
        const value = dash?.language?.t?.(i18n);
        let text = value && value !== i18n ? value : fallback;
        Object.entries({ name: service.name, ...values }).forEach(([k, v]) => {
            text = text.replace(`{${k}}`, String(v));
        });
        return text;
    }

    function textBlock(tag, className, text) {
        const el = document.createElement(tag);
        el.className = className;
        el.textContent = String(text ?? '');
        return el;
    }

    function sayIn(body, className, text) {
        body.replaceChildren(textBlock('p', className, text));
    }

    function wideOnly(el) {
        el.classList.add('dashboard-widget-wide-only');
        return el;
    }

    function rows(widget) {
        return window.DashboardWidgetUtils?.rowLimit?.(widget, 6) || 6;
    }

    function ttlMs(widget, service = serviceOf(widget)) {
        const ttl = Number(widget?.config?.ttl);
        const floor = service.minTtl || 60;
        return (Number.isFinite(ttl) && ttl >= floor ? ttl : (service.ttl || 300)) * 1000;
    }

    /** 1536 → "1.5 KB": one decimal, in the steps a file manager uses. */
    function formatBytes(bytes) {
        let n = Math.max(0, Number(bytes) || 0);
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let unit = 0;
        while (n >= 1024 && unit < units.length - 1) {
            n /= 1024;
            unit += 1;
        }
        return unit === 0 ? `${Math.round(n)} B` : `${n.toFixed(1)} ${units[unit]}`;
    }

    function speedText(dash, widget, bytes) {
        return say(dash, widget, 'perSecond', { size: formatBytes(bytes) });
    }

    /*
     * The last answer of each tile, kept for the length of the tab.
     *
     * After a reload every tile showed its waiting line until the service
     * answered -- a quarter of a second on a LAN, a good deal more over a VPN.
     * The answer from a moment ago is a better first picture than a blank one:
     * it is drawn at once, with how old it is, and replaced the moment the real
     * one arrives. Only for HELD_MAX_AGE_MS; an older number would be a guess
     * dressed up as a reading. sessionStorage, so another tab or a later visit
     * never starts from an answer it did not see.
     */
    const HELD_MAX_AGE_MS = 10 * 60 * 1000;
    const HELD_MAX_BYTES = 200_000;
    const heldKey = (service, pageId, widget) => `nextdash:media-held:${service.id}:${pageId}:${widget.id}`;

    function readHeld(service, pageId, widget) {
        try {
            const raw = window.sessionStorage.getItem(heldKey(service, pageId, widget));
            const held = raw ? JSON.parse(raw) : null;
            if (!held || !held.result || !Number(held.at)) return null;
            if (Date.now() - held.at > HELD_MAX_AGE_MS || held.at > Date.now() + 60_000) return null;
            return held;
        } catch { return null; }
    }

    function saveHeld(service, pageId, widget, result) {
        try {
            // A failed or partial answer is not a picture worth coming back to.
            if (!result || result.error || result.partial || result.stale) return;
            const raw = JSON.stringify({ at: Date.now(), result });
            if (raw.length > HELD_MAX_BYTES) return;
            window.sessionStorage.setItem(heldKey(service, pageId, widget), raw);
        } catch { /* private mode, or full: the tile just waits as before */ }
    }

    /** One answer per widget for its own TTL, so a repaint is not a round trip. */
    async function load(dash, widget, pageId, service) {
        dash._widgetMedia = dash._widgetMedia || {};
        const key = `${service.id}:${pageId}:${widget.id}`;
        const held = dash._widgetMedia[key];
        if (held && held.until > Date.now()) {
            window.WidgetState?.fromResult(widget.id, held.result, held.result?.items, window.WidgetState.meta(widget, pageId, false));
            return held.result;
        }
        try {
            // With the write token: Home Assistant says from it whether this
            // reader may switch, and a bare fetch would always read "no".
            const send = typeof window.nextDashFetch === 'function' ? window.nextDashFetch : fetch;
            // "Refresh now" asks the service again instead of the server's
            // held answer. Once: the flag is spent by the request it caused.
            const forced = dash._widgetForce?.delete(widget.id) === true;
            // A service that reads from nextDash's own record rather than a
            // service of its own names its address (Network tests).
            const base = typeof service.endpoint === 'function'
                ? service.endpoint(widget, pageId)
                : `/api/widgets/${service.id}?pageId=${encodeURIComponent(pageId)}`
                + `&id=${encodeURIComponent(widget.id)}`;
            let res = await send(forced ? `${base}&refresh=1` : base);
            // A forced read needs the write token; a reader without one still
            // gets the ordinary answer rather than an error on the tile.
            if (forced && (res.status === 401 || res.status === 403)) res = await send(base);
            if (!res.ok) {
                window.WidgetState?.fromResult(widget.id, null, [], window.WidgetState.meta(widget, pageId, false));
                return null;
            }
            const result = await res.json();
            // A half answer is looked at again soon, as the server does.
            const keep = result.partial ? Math.min(ttlMs(widget, service), 30_000) : ttlMs(widget, service);
            dash._widgetMedia[key] = { result, at: Date.now(), until: Date.now() + keep };
            saveHeld(service, pageId, widget, result);
            window.WidgetState?.fromResult(widget.id, result, result?.items, window.WidgetState.meta(widget, pageId, false));
            return result;
        } catch (error) {
            window.WidgetState?.fromResult(widget.id, null, [], window.WidgetState.meta(widget, pageId, false));
            return null;
        }
    }

    function errorText(dash, widget, code) {
        return say(dash, widget, ERROR_WORDS[code] || 'unreachable');
    }

    function agoText(dash, widget, at) {
        const ms = Date.now() - (Number(at) || 0);
        if (!Number(at) || ms < 60_000) return say(dash, widget, 'justNow');
        const minutes = Math.floor(ms / 60_000);
        if (minutes < 60) return say(dash, widget, 'minutesAgo', { n: minutes });
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return say(dash, widget, 'hoursAgo', { n: hours });
        return say(dash, widget, 'daysAgo', { n: Math.floor(hours / 24) });
    }

    /** When something is due: "today" or "in 3d". */
    function whenText(dash, widget, at, kind) {
        // Calendar days, not spans of 24 hours: tomorrow morning is not today.
        const due = new Date(Number(at));
        const now = new Date();
        // A film's release is a bare date sent as UTC midnight: read it as that.
        const dated = kind === 'movie' && Number(at) % 86_400_000 === 0;
        const dueDay = dated
            ? Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())
            : Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
        const days = (dueDay - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000;
        if (days <= 0) return say(dash, widget, 'today');
        return say(dash, widget, 'inDays', { n: days });
    }

    /** The time word for an item: how long ago it came, or when it is due. */
    function timeText(dash, widget, item) {
        if (Number(item.when) > 0) return whenText(dash, widget, item.when, item.kind);
        return agoText(dash, widget, item.addedAt);
    }

    /** A date as the reader's own locale writes it: "5 Jul 2024". */
    function dateText(ms) {
        if (!Number(ms)) return '';
        // Immich's local time is wall-clock time labelled UTC: read it as that.
        return new Date(Number(ms)).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    }

    const isPhoto = (item) => item?.kind === 'photo' || item?.kind === 'video';

    function titleText(item) {
        // A photo's file name says nothing; the day it was taken does.
        if (isPhoto(item) && Number(item.when) > 0) return dateText(item.when);
        return item.subtitle ? `${item.title} — ${item.subtitle}` : String(item.title || '');
    }

    /** "On this day": how many years back the photo is, or nothing. */
    function yearsAgoText(dash, widget, item) {
        if (item.libraryId !== 'memories' || !Number(item.year)) return '';
        const n = new Date().getFullYear() - Number(item.year);
        if (n < 1) return '';
        return say(dash, widget, n === 1 ? 'yearAgo' : 'yearsAgo', { n });
    }

    /** m:ss for a video's length. */
    function clock(seconds) {
        const total = Math.max(0, Math.round(Number(seconds) || 0));
        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    }

    function metaText(dash, widget, item, { wide = false } = {}) {
        // A now-playing line: who, where, how, and how long still.
        if (item.method) {
            const left = Number(item.remaining) > 0
                ? say(dash, widget, 'playingLeft', { n: Math.ceil(item.remaining / 60) }) : '';
            const how = say(dash, widget, item.method === 'transcode' ? 'playingTranscode' : 'playingDirect');
            return [item.who, item.device, how, left].filter(Boolean).join(' · ');
        }
        if (isPhoto(item)) {
            return [dateText(item.when), yearsAgoText(dash, widget, item)].filter(Boolean).join(' · ');
        }
        if (item.kind === 'album') {
            return [item.count > 0 ? say(dash, widget, 'items', { n: item.count }) : '', item.who,
                Number(item.addedAt) > 0 ? agoText(dash, widget, item.addedAt) : ''].filter(Boolean).join(' · ');
        }
        if (item.kind === 'person') return '';
        const parts = [item.library];
        if (wide && item.year) parts.push(String(item.year));
        if (wide && item.genres?.length) parts.push(item.genres.slice(0, 2).join(', '));
        if (item.left) parts.push(item.left);
        else if (item.kind !== 'download') parts.push(timeText(dash, widget, item));
        if (Number(item.speed) > 0) parts.push(speedText(dash, widget, item.speed));
        if (wide && Number(item.size) > 0) parts.push(formatBytes(item.size));
        return parts.filter(Boolean).join(' · ');
    }

    /** Where a click goes: the widget's own choice, or the dashboard's. */
    function targetFor(dash, widget) {
        const chosen = String(widget?.config?.target || 'inherit');
        if (chosen === '_blank' || chosen === '_self') return chosen;
        return window.opensInNewTab(dash?.settings) ? '_blank' : '_self';
    }

    function go(dash, widget, link) {
        if (!link) return;
        if (targetFor(dash, widget) === '_blank') {
            window.open(link, '_blank', 'noopener,noreferrer');
            return;
        }
        window.location.href = link;
    }

    function initials(title) {
        return String(title || '?').split(/\s+/).filter(Boolean).slice(0, 2)
            .map((word) => word[0]).join('').toUpperCase();
    }

    /** A poster or backdrop, or the title's initials when there is none. */
    function picture(item, kind) {
        const box = document.createElement('span');
        box.className = `media-art media-art--${kind}`;
        const missing = () => {
            box.querySelector('img')?.remove();
            box.classList.add('is-missing');
            box.prepend(textBlock('span', 'media-art-initials', initials(item.title)));
        };
        const src = kind === 'backdrop' ? item.backdrop : item.poster;
        if (src) {
            const img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.addEventListener('error', missing, { once: true });
            img.src = src;
            box.appendChild(img);
        } else {
            missing();
        }
        if (item.kind === 'video') {
            box.appendChild(textBlock('span', 'media-badge media-badge--video',
                Number(item.seconds) > 0 ? `▶ ${clock(item.seconds)}` : '▶'));
        }
        if (item.played) box.appendChild(textBlock('span', 'media-badge media-badge--played', '✓'));
        if (item.paused) box.appendChild(textBlock('span', 'media-badge', '⏸'));
        if (Number(item.newCount) > 1) box.appendChild(textBlock('span', 'media-badge', `+${item.newCount}`));
        return box;
    }

    /** How far a download is: a bar, with the share for screen readers. */
    function progressBar(item) {
        const share = Math.min(1, Math.max(0, Number(item.progress) || 0));
        const bar = document.createElement('span');
        bar.className = 'media-progress';
        bar.style.setProperty('--p', String(share));
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
        return bar;
    }

    /*
     * How full something is, for the tiles that read a machine rather than a
     * library. Beszel was the first; anything else that reports a percentage
     * (a disk, a load) draws through the same two helpers.
     *
     * The tone follows the number alone: below `warn` is quiet, from `warn` is
     * a warning, from `bad` is an error. A missing value has no tone and no
     * bar -- unknown is not zero, and a bar at nought would say "fine".
     */
    function meterTone(value, warn, bad) {
        const n = Number(value);
        if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return '';
        if (n >= bad) return 'bad';
        if (n >= warn) return 'warn';
        return 'good';
    }

    /** A bar for a percentage (0..100), toned by the thresholds; null when unknown. */
    function meterBar(value, warn, bad) {
        const tone = meterTone(value, warn, bad);
        if (!tone) return null;
        const share = Math.min(1, Math.max(0, Number(value) / 100));
        const bar = document.createElement('span');
        bar.className = 'media-meter';
        bar.dataset.tone = tone;
        bar.style.setProperty('--p', String(share));
        bar.setAttribute('role', 'meter');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
        return bar;
    }

    function itemButton(dash, widget, item, className) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.dataset.mediaItem = String(item.id || '');
        button.dataset.title = titleText(item);
        const detail = widget?.config?.click === 'detail';
        const which = detail ? 'actionDetails' : 'actionOpen';
        const service = serviceOf(widget);
        const [labelKey, fallback] = service.words?.[which] || DEFAULT_WORDS[which];
        window.DashboardWidgetUtils?.bindRowAction(button, dash, {
            labelKey,
            labelFallback: fallback.replace('{name}', service.name),
            href: item.openUrl,
            run: () => (detail ? openDetail(dash, widget, item, button) : go(dash, widget, item.openUrl)),
        });
        return button;
    }

    /*
     * An entity's line: its glyph and name as one button (open or details,
     * like any line), and beside it -- not inside it -- its value, a switch or
     * a start button, so each is its own stop for the keyboard.
     */
    const entityState = new Map();

    function entityValueText(dash, widget, item) {
        if (item.unavailable) return say(dash, widget, 'valueUnavailable');
        const value = String(item.value || '');
        const pairs = {
            door: { on: 'valueOpen', off: 'valueClosed' },
            window: { on: 'valueOpen', off: 'valueClosed' },
            motion: { on: 'valueDetected', off: 'valueClear' },
            lock: { locked: 'valueLocked', unlocked: 'valueUnlocked' },
            cover: { open: 'valueOpen', closed: 'valueClosed' },
        }[item.icon] || { on: 'valueOn', off: 'valueOff' };
        return pairs[value] ? say(dash, widget, pairs[value]) : value;
    }

    function entityMessage(row, text) {
        const panel = row.closest('.media-panel') || row.parentElement;
        panel?.querySelector('.media-stale')?.remove();
        if (text) panel?.appendChild(textBlock('p', 'media-stale', text));
    }

    /**
     * Sends one action of a service tile: POST /api/widgets/<service>/action.
     *
     * The one way every tile acts (approve, pause, search, switch). The server
     * checks the write token, the widget's own switch and that the target is
     * a line it offered; this only sends, and forgets the tile's cached answer
     * so the next read asks the service again, done or not.
     *
     * @returns {Promise<{ok: boolean, answer: any}>}
     */
    async function sendAction(dash, widget, service, pageId, { action, target, arg } = {}) {
        let ok = false;
        let answer = null;
        try {
            const send = typeof window.nextDashFetch === 'function' ? window.nextDashFetch : fetch;
            const body = { pageId, id: widget.id, action, target };
            if (arg !== undefined) body.arg = arg;
            const res = await send(`/api/widgets/${service}/action`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            ok = res.ok;
            answer = ok ? await res.json().catch(() => null) : null;
        } catch (_error) {
            ok = false;
        }
        if (dash?._widgetMedia) delete dash._widgetMedia[`${service}:${pageId}:${widget.id}`];
        return { ok, answer };
    }

    // Whether the reader turned actions on for this tile. Home Assistant
    // switched before the setting existed, so only an explicit false is off.
    function actionsOn(widget, service) {
        const value = widget?.config?.actions;
        return service === 'homeassistant' ? value !== false : value === true;
    }

    async function entityAction(dash, widget, item, button, row) {
        const state = entityState.get(widget.id) || {};
        if (button.getAttribute('aria-busy') === 'true') return;
        const toggle = item.control === 'toggle';
        const before = button.getAttribute('aria-pressed');
        button.setAttribute('aria-busy', 'true');
        if (toggle) button.setAttribute('aria-pressed', before === 'true' ? 'false' : 'true');
        entityMessage(row, '');
        const { ok, answer } = await sendAction(dash, widget, 'homeassistant', state.pageId,
            { action: item.control, target: item.id });
        button.removeAttribute('aria-busy');
        if (!ok) {
            if (toggle) button.setAttribute('aria-pressed', before);
            entityMessage(row, say(dash, widget, 'switchFailed', { title: item.title }));
            return;
        }
        const changed = (answer?.states || []).find((s) => s.id === item.id);
        if (toggle && changed) {
            item.on = !!changed.on;
            item.value = changed.state;
            button.setAttribute('aria-pressed', String(item.on));
        }
        if (!toggle) {
            button.textContent = say(dash, widget, 'started');
            // A scene or script changes other things than itself: once the
            // tick has been seen, the tile reads Home Assistant again rather
            // than show the old lights until its next refresh.
            setTimeout(() => { void state.redraw?.(); }, SCENE_REDRAW_MS);
        }
    }

    /*
     * One action button of a service tile (pause, approve, search...).
     *
     * `spec` comes from the service's lineActions or clientAction: action,
     * glyph, label, and confirm for one a misclick should not do (a second
     * click within a few seconds does it). Done, the tile reads the service
     * again; refused, the line says so and the tile stays as it was.
     */
    const ACTION_ARM_MS = 4000;

    function actionButton(dash, widget, spec, target, title, messageAt) {
        const button = textBlock('button', 'media-run media-action', spec.glyph || say(dash, widget, spec.label));
        button.type = 'button';
        button.dataset.mediaAction = spec.action;
        button.dataset.mediaTarget = target;
        const label = say(dash, widget, spec.label);
        button.setAttribute('aria-label', title ? `${label}: ${title}` : label);
        button.title = label;
        let armed = 0;
        button.addEventListener('click', async (event) => {
            event.stopPropagation();
            event.preventDefault();
            if (button.getAttribute('aria-busy') === 'true') return;
            if (spec.confirm && Date.now() - armed > ACTION_ARM_MS) {
                armed = Date.now();
                button.textContent = say(dash, widget, 'actionSure');
                setTimeout(() => {
                    if (Date.now() - armed >= ACTION_ARM_MS && button.isConnected) {
                        button.textContent = spec.glyph || label;
                    }
                }, ACTION_ARM_MS);
                return;
            }
            armed = 0;
            const state = entityState.get(widget.id) || {};
            button.setAttribute('aria-busy', 'true');
            entityMessage(messageAt, '');
            const { ok } = await sendAction(dash, widget, serviceOf(widget).id, state.pageId,
                { action: spec.action, target, arg: spec.arg });
            button.removeAttribute('aria-busy');
            if (!ok) {
                button.textContent = spec.glyph || label;
                entityMessage(messageAt, say(dash, widget, 'actionFailed', { title: title || label }));
                return;
            }
            void state.redraw?.();
        });
        return button;
    }

    // The buttons a line offers, when this reader may act on this tile.
    function lineActions(widget, item) {
        const service = serviceOf(widget);
        const state = entityState.get(widget.id) || {};
        if (!state.controls || !actionsOn(widget, service.id) || typeof service.lineActions !== 'function') return [];
        return service.lineActions(item, state.result || {}) || [];
    }

    function entityRow(dash, widget, item) {
        const state = entityState.get(widget.id) || {};
        const row = document.createElement('div');
        row.className = 'media-entity';
        if (item.unavailable) row.classList.add('is-unavailable');
        if (item.missing) row.classList.add('is-missing');

        const name = itemButton(dash, widget, item, 'media-row media-row--bare media-entity-name');
        name.appendChild(textBlock('span', 'media-entity-glyph', ENTITY_GLYPHS[item.icon] || ENTITY_GLYPHS.sensor));
        const text = document.createElement('span');
        text.className = 'media-row-text';
        text.appendChild(textBlock('span', 'media-title', item.title));
        const meta = [];
        if (item.missing) meta.push(say(dash, widget, 'notFound'));
        else if (widget?.config?.showLastChanged && Number(item.addedAt) > 0) meta.push(agoText(dash, widget, item.addedAt));
        if (widget?.config?.layout === 'list') meta.unshift(item.library);
        if (meta.filter(Boolean).length) text.appendChild(textBlock('span', 'media-meta', meta.filter(Boolean).join(' · ')));
        name.appendChild(text);
        row.appendChild(name);

        let control = null;
        // Actions off for this tile: the line reads its state, no button.
        const canAct = actionsOn(widget, 'homeassistant');
        if (canAct && item.control === 'toggle') {
            control = document.createElement('button');
            control.type = 'button';
            control.className = 'media-switch';
            control.dataset.haToggle = item.id;
            control.setAttribute('aria-pressed', String(!!item.on));
            control.setAttribute('aria-label', say(dash, widget, 'switchLabel', { title: item.title }));
        } else if (canAct && item.control === 'run') {
            control = textBlock('button', 'media-run', say(dash, widget, 'start'));
            control.type = 'button';
            control.dataset.haRun = item.id;
            control.setAttribute('aria-label', `${say(dash, widget, 'start')}: ${item.title}`);
        }
        if (control) {
            if (!state.controls) {
                control.disabled = true;
                control.title = say(dash, widget, 'viewOnly');
            }
            control.addEventListener('click', (event) => {
                event.stopPropagation();
                void entityAction(dash, widget, item, control, row);
            });
            row.appendChild(control);
        } else if (!item.missing) {
            const value = textBlock('span', 'media-entity-value', entityValueText(dash, widget, item));
            value.dataset.haValue = item.id;
            row.appendChild(value);
        }
        return row;
    }

    function listRow(dash, widget, item, { extras = true } = {}) {
        if (item.kind === 'entity') return entityRow(dash, widget, item);
        const row = itemButton(dash, widget, item, 'media-row');
        const text = document.createElement('span');
        text.className = 'media-row-text';
        text.appendChild(textBlock('span', 'media-title', titleText(item)));
        if (extras) {
            text.append(
                textBlock('span', 'media-meta dashboard-widget-narrow-only', metaText(dash, widget, item)),
                wideOnly(textBlock('span', 'media-meta', metaText(dash, widget, item, { wide: true }))),
            );
            if (item.overview) text.appendChild(wideOnly(textBlock('span', 'media-overview', item.overview)));
        } else {
            text.appendChild(textBlock('span', 'media-meta', metaText(dash, widget, item)));
        }
        if (item.progress !== undefined && item.progress !== null) text.appendChild(progressBar(item));
        if (serviceOf(widget).art === false) row.classList.add('media-row--bare');
        else row.append(picture(item, 'poster'));
        row.append(text);
        const actions = lineActions(widget, item);
        if (!actions.length) return row;
        // A button cannot hold buttons: the line and its actions side by side.
        const line = document.createElement('div');
        line.className = 'media-entity media-action-line';
        row.classList.add('media-entity-name');
        line.appendChild(row);
        actions.forEach((spec) => line.appendChild(actionButton(dash, widget, spec, item.id, item.title, line)));
        return line;
    }

    /*
     * The newest `count` items, with every group given a place.
     *
     * Cutting the merged timeline at `count` let whichever library was added to
     * most recently fill every row: films newer than any episode meant a grid
     * of films, and the Series and Anime libraries never appeared. Each group
     * gets an equal share of the rows first, what is left goes to the newest of
     * the rest, and the result is put back in date order so it still reads as
     * a timeline.
     */
    function pickMixed(items, count, keepOrder = false) {
        const byGroup = new Map();
        items.forEach((item) => {
            if (!byGroup.has(item.libraryId)) byGroup.set(item.libraryId, []);
            byGroup.get(item.libraryId).push(item);
        });
        const quota = Math.max(1, Math.ceil(count / Math.max(1, byGroup.size)));
        const chosen = new Set();
        byGroup.forEach((list) => list.slice(0, quota).forEach((item) => chosen.add(item)));
        /*
         * Newest first for what has arrived; for what is still to come
         * (a calendar line carries `when`), soonest first and after the rest,
         * so a list reads "downloading now, then tomorrow, then next week".
         */
        const newest = (a, b) => {
            const aw = Number(a.when) || 0;
            const bw = Number(b.when) || 0;
            if (aw && bw) return aw - bw;
            if (aw || bw) return aw ? 1 : -1;
            return (Number(b.addedAt) || 0) - (Number(a.addedAt) || 0);
        };
        if (keepOrder) {
            // The client's order is the reader's sort; only the shares apply.
            const kept = items.filter((item) => chosen.has(item)).slice(0, count);
            items.filter((item) => !chosen.has(item)).slice(0, Math.max(0, count - kept.length))
                .forEach((item) => kept.push(item));
            return items.filter((item) => kept.includes(item));
        }
        const leftovers = items.filter((item) => !chosen.has(item)).sort(newest);
        const picked = [...chosen].sort(newest);
        // Over quota when the shares do not divide evenly: the oldest go.
        const kept = picked.slice(0, count);
        leftovers.slice(0, Math.max(0, count - kept.length)).forEach((item) => kept.push(item));
        return kept.sort(newest);
    }

    function drawList(wrap, dash, widget, items) {
        const list = document.createElement('div');
        list.className = 'media-list';
        pickMixed(items, rows(widget), serviceOf(widget).keepOrder === true)
            .forEach((item) => list.appendChild(listRow(dash, widget, item)));
        wrap.appendChild(list);
    }

    /** What an empty tab says: its own words, a failure, or nothing new. */
    function emptyText(dash, widget, result, groupId) {
        if (result?.partial) return say(dash, widget, 'groupFailed');
        const own = serviceOf(widget).emptyGroup?.[groupId];
        if (own) {
            const value = dash?.language?.t?.(own[0]);
            const days = Number(widget?.config?.days) || 7;
            return (value && value !== own[0] ? value : own[1]).replace('{days}', String(days));
        }
        return say(dash, widget, 'nothing');
    }

    function drawStrip(wrap, dash, widget, items, result, activeId) {
        const groups = Array.isArray(result?.libraries) ? result.libraries : [];
        const current = groups.some((group) => group.id === activeId) ? activeId : groups[0]?.id;

        if (groups.length > 1) {
            const tabs = document.createElement('div');
            tabs.className = 'media-tabs';
            tabs.setAttribute('role', 'tablist');
            groups.forEach((group) => {
                const tab = textBlock('button', 'media-tab', group.name);
                tab.type = 'button';
                tab.setAttribute('role', 'tab');
                tab.setAttribute('aria-selected', String(group.id === current));
                tab.dataset.mediaTab = group.id;
                tab.addEventListener('click', () => {
                    wrap.querySelectorAll('.media-tabs, .media-strip, .media-strip-list, .media-strip-empty')
                        .forEach((el) => el.remove());
                    drawStrip(wrap, dash, widget, items, result, group.id);
                    // Keeps the reader where they were: a redraw would
                    // otherwise drop keyboard focus back to the page.
                    wrap.querySelector(`[data-media-tab="${CSS.escape(group.id)}"]`)?.focus({ preventScroll: true });
                });
                tabs.appendChild(tab);
            });
            // Under a download client's totals, which stay on top.
            const top = wrap.querySelector('.media-totals');
            if (top) top.after(tabs); else wrap.prepend(tabs);
        }

        const shown = items.filter((item) => !current || item.libraryId === current)
            .slice(0, Math.min(rows(widget), WIDE_STRIP));
        if (!shown.length) {
            const empty = textBlock('p', 'dashboard-widget-empty media-strip-empty', emptyText(dash, widget, result, current));
            const tabs = wrap.querySelector('.media-tabs');
            if (tabs) tabs.after(empty); else wrap.prepend(empty);
            return;
        }
        const strip = document.createElement('div');
        if (serviceOf(widget).art === false) {
            // Lines, not posters: a list of its own, not the strip's columns.
            strip.className = 'media-list media-strip-list';
            items.filter((item) => !current || item.libraryId === current).slice(0, rows(widget))
                .forEach((item) => strip.appendChild(listRow(dash, widget, item)));
            const tabs = wrap.querySelector('.media-tabs');
            if (tabs) tabs.after(strip); else wrap.prepend(strip);
            return;
        }
        strip.className = 'media-strip';
        shown.forEach((item, at) => {
            const cell = itemButton(dash, widget, item, 'media-poster');
            if (isPhoto(item) || item.kind === 'album' || item.kind === 'person') {
                cell.append(picture(item, 'poster'));
                if (!isPhoto(item)) cell.append(textBlock('span', 'media-caption', item.title));
                const meta = metaText(dash, widget, item);
                if (meta) cell.append(wideOnly(textBlock('span', 'media-meta', meta)));
            } else {
                cell.append(
                    picture(item, 'poster'),
                    textBlock('span', 'media-caption', item.title),
                    wideOnly(textBlock('span', 'media-meta',
                        [item.year, item.left || timeText(dash, widget, item)].filter(Boolean).join(' · '))),
                );
            }
            if (item.progress !== undefined && item.progress !== null) cell.appendChild(progressBar(item));
            if (at >= NARROW_STRIP) wideOnly(cell);
            strip.appendChild(cell);
        });
        const tabs = wrap.querySelector('.media-tabs');
        if (tabs) tabs.after(strip); else wrap.prepend(strip);
    }

    function drawHero(wrap, dash, widget, items) {
        const [first, ...rest] = pickMixed(items, rows(widget), serviceOf(widget).keepOrder === true);
        const layout = document.createElement('div');
        layout.className = 'media-hero-layout';

        const hero = itemButton(dash, widget, first, 'media-hero');
        const caption = document.createElement('span');
        caption.className = 'media-hero-caption';
        caption.append(
            textBlock('span', 'media-title', titleText(first)),
            textBlock('span', 'media-meta dashboard-widget-narrow-only', metaText(dash, widget, first)),
            wideOnly(textBlock('span', 'media-meta', [metaText(dash, widget, first, { wide: true }),
                first.runtimeMinutes ? `${first.runtimeMinutes} min` : ''].filter(Boolean).join(' · '))),
        );
        if (first.overview) caption.appendChild(wideOnly(textBlock('span', 'media-overview', first.overview)));
        hero.append(picture(first, first.backdrop ? 'backdrop' : 'poster'), caption);

        const list = document.createElement('div');
        list.className = 'media-list media-list--side';
        rest.forEach((item) => list.appendChild(listRow(dash, widget, item, { extras: false })));
        layout.append(hero, list);
        wrap.appendChild(layout);
    }

    function drawGrid(wrap, dash, widget, items) {
        const grid = document.createElement('div');
        grid.className = 'media-grid';
        pickMixed(items, rows(widget), serviceOf(widget).keepOrder === true).forEach((item) => {
            const cell = itemButton(dash, widget, item, 'media-poster');
            if (isPhoto(item) || item.kind === 'album' || item.kind === 'person') {
                cell.append(picture(item, 'poster'));
                if (!isPhoto(item)) cell.append(wideOnly(textBlock('span', 'media-caption', item.title)));
                const meta = metaText(dash, widget, item);
                if (meta) cell.append(wideOnly(textBlock('span', 'media-meta', meta)));
            } else {
                cell.append(
                    picture(item, 'poster'),
                    wideOnly(textBlock('span', 'media-caption', item.title)),
                    wideOnly(textBlock('span', 'media-meta', item.library)),
                );
            }
            if (item.progress !== undefined && item.progress !== null) cell.appendChild(progressBar(item));
            grid.appendChild(cell);
        });
        wrap.appendChild(grid);
    }

    /*
     * One photo, big: the frame, and every slide of the slideshow.
     *
     * The backdrop is the large picture of a service (Immich's preview); a
     * caption is the date it was taken, when the widget is set to show one.
     */
    function slideNode(dash, widget, item) {
        const slide = itemButton(dash, widget, item, 'media-slide');
        slide.append(picture(item, 'backdrop'));
        if (widget?.config?.caption === 'date') {
            const line = metaText(dash, widget, item);
            if (line) slide.append(textBlock('span', 'media-slide-caption', line));
        }
        return slide;
    }

    function drawFrame(wrap, dash, widget, items) {
        const box = document.createElement('div');
        box.className = 'media-slides media-slides--frame';
        box.appendChild(slideNode(dash, widget, items[0]));
        wrap.appendChild(box);
    }

    /*
     * Where each slideshow was: which photo, whether it plays, and when it last
     * moved. A redraw on the next answer builds a new box, and a box that began
     * again would restart the clock (a slideshow of 120 seconds a photo on a
     * 60 second refresh would never move), forget a pause, and go back to the
     * first photo.
     */
    const slideState = new Map();

    const calmMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    /*
     * The slideshow: one clock for the widget, not for the answer.
     *
     * The answer holds every photo, so a slide costs no request but its own
     * picture, and the next one is loaded before it is needed. The clock
     * stops by itself when its tile is redrawn or removed (the box is no
     * longer in the page), waits while the tab is hidden, while the pointer is
     * over it and while the keyboard is on a control. A mouse click on a
     * button does not hold it: the button keeps focus after a click in
     * Chrome and Firefox, and a slideshow that waited for focus to leave would
     * never resume after Play. Someone who asked their system for less motion
     * starts paused, with no fade.
     */
    function drawSlides(wrap, dash, widget, items) {
        const list = items.filter((item) => item.backdrop || item.poster);
        if (!list.length) {
            wrap.appendChild(textBlock('p', 'dashboard-widget-empty', say(dash, widget, 'nothing')));
            return;
        }
        const config = widget?.config || {};
        const calm = calmMotion();
        const interval = Math.min(300, Math.max(3, Number(config.interval) || 8)) * 1000;
        const transition = calm ? 'none' : (['fade', 'slide', 'none'].includes(config.transition) ? config.transition : 'fade');
        const signature = list.map((item) => item.id).join(',');
        const saved = slideState.get(widget.id);
        const same = saved && saved.signature === signature;
        // A new photo in the album is a new list, not a new slideshow: the one
        // on screen stays, and so does a pause, until Autoplay itself is changed.
        const kept = same ? saved.index % list.length : list.findIndex((item) => saved && item.id === saved.item);
        const autoplay = config.autoplay !== false;
        const wanted = saved && saved.autoplay === autoplay ? saved.wanted : autoplay && !calm;
        const state = {
            signature,
            index: Math.max(0, kept),
            item: list[Math.max(0, kept)].id,
            autoplay,
            wanted,
            playing: list.length > 1 && wanted,
            moved: kept >= 0 ? saved.moved : Date.now(),
        };
        slideState.set(widget.id, state);
        let hovered = false;

        const box = document.createElement('div');
        box.className = 'media-slides';
        box.dataset.transition = transition;
        box.setAttribute('role', 'group');
        box.setAttribute('aria-roledescription', 'carousel');
        const stage = document.createElement('div');
        stage.className = 'media-slides-stage';
        box.appendChild(stage);

        const count = textBlock('span', 'media-slides-count', '');
        const control = (className, glyph, wordKey) => {
            const button = textBlock('button', `media-slides-btn ${className}`, glyph);
            button.type = 'button';
            button.setAttribute('aria-label', say(dash, widget, wordKey));
            return button;
        };
        const prev = control('media-slides-prev', '‹', 'slidePrev');
        const toggle = control('media-slides-toggle', state.playing ? '❚❚' : '▶', state.playing ? 'slidePause' : 'slidePlay');
        const next = control('media-slides-next', '›', 'slideNext');
        if (list.length > 1) {
            const bar = document.createElement('div');
            bar.className = 'media-slides-controls';
            bar.append(prev, toggle, count, next);
            box.appendChild(bar);
        }

        const preload = (at) => {
            const item = list[(at + list.length) % list.length];
            const src = item.backdrop || item.poster;
            if (src) { const img = new Image(); img.src = src; }
        };
        let current = null;
        const show = (to, first = false) => {
            const leaving = current;
            const hadFocus = !!leaving && leaving.contains(document.activeElement);
            const forward = first || to >= state.index;
            state.index = (to + list.length) % list.length;
            state.item = list[state.index].id;
            state.moved = Date.now();
            slideState.set(widget.id, state);
            const entering = slideNode(dash, widget, list[state.index]);
            entering.classList.add('is-entering');
            entering.dataset.direction = forward ? 'forward' : 'back';
            if (leaving) leaving.dataset.direction = entering.dataset.direction;
            current = entering;
            stage.appendChild(entering);
            const settle = () => {
                entering.classList.remove('is-entering');
                entering.classList.add('is-current');
                // Every other slide goes, however many were still on their way
                // out when a quick second click came: only the one that is
                // leaving now is allowed its transition.
                [...stage.children].forEach((node) => { if (node !== entering && node !== leaving) node.remove(); });
                if (leaving) {
                    leaving.classList.remove('is-current');
                    leaving.classList.add('is-leaving');
                    if (transition === 'none') leaving.remove();
                    else setTimeout(() => leaving.remove(), 700);
                }
                if (hadFocus) entering.focus({ preventScroll: true });
            };
            if (first || transition === 'none') settle();
            else requestAnimationFrame(() => requestAnimationFrame(settle));
            count.textContent = say(dash, widget, 'slideCount', { n: state.index + 1, total: list.length });
            preload(state.index + 1);
        };

        const setPlaying = (on) => {
            state.wanted = on;
            state.playing = on && list.length > 1;
            state.moved = Date.now();
            toggle.textContent = state.playing ? '❚❚' : '▶';
            toggle.setAttribute('aria-label', say(dash, widget, state.playing ? 'slidePause' : 'slidePlay'));
        };
        prev.addEventListener('click', () => show(state.index - 1));
        next.addEventListener('click', () => show(state.index + 1));
        toggle.addEventListener('click', () => setPlaying(!state.playing));
        box.addEventListener('pointerenter', () => { hovered = true; });
        box.addEventListener('pointerleave', () => { hovered = false; state.moved = Date.now(); });
        box.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); show(state.index - 1); }
            if (event.key === 'ArrowRight') { event.preventDefault(); show(state.index + 1); }
        });

        wrap.appendChild(box);
        show(state.index, true);
        state.moved = same ? saved.moved : Date.now();
        // A short beat, so a photo is changed within a fraction of a second of
        // being due, whichever box was drawn when it began to be due.
        const timer = setInterval(() => {
            if (!box.isConnected) { clearInterval(timer); return; }
            if (!state.playing || document.hidden || hovered) return;
            // Keyboard focus on a control holds it; a mouse click's does not.
            if (box.querySelector(':focus-visible')) return;
            if (Date.now() - state.moved >= interval) show(state.index + 1);
        }, 250);
    }

    const LAYOUTS = { list: drawList, strip: drawStrip, hero: drawHero, grid: drawGrid, frame: drawFrame, slides: drawSlides };

    /** What a service asks of its panel: square photos, round faces, how a picture fits. */
    function decorate(wrap, widget, service) {
        wrap.classList.add('media-panel');
        if (service.photos) wrap.classList.add('media-panel--photos');
        if (service.round) wrap.classList.add('media-panel--round');
        wrap.dataset.fit = widget?.config?.fit === 'contain' ? 'contain' : 'cover';
    }

    /*
     * The detail card: the facts first, the service one button away.
     *
     * A native modal dialog, like the volume confirmation in Containers: Escape
     * and the focus trap come with it, and the scroll lock watcher already
     * treats an open dialog as a reason to hold the page. Focus goes back to
     * the item it was opened from, so the keyboard stays where it was.
     */
    function openDetail(dash, widget, item, returnTo) {
        const dialog = document.createElement('dialog');
        dialog.className = 'media-detail';
        dialog.setAttribute('aria-label', titleText(item));

        const facts = [
            item.year,
            item.runtimeMinutes ? `${item.runtimeMinutes} min` : '',
            (item.genres || []).join(', '),
            item.library,
            // A photo's date is when it was taken, not when it is due.
            item.left || (Number(item.when) > 0 && !isPhoto(item)
                // A machine's is when it was last heard from.
                ? (item.kind === 'system' ? agoText(dash, widget, item.when) : whenText(dash, widget, item.when, item.kind)) : ''),
            Number(item.speed) > 0 ? speedText(dash, widget, item.speed) : '',
            Number(item.size) > 0 ? formatBytes(item.size) : '',
        ].filter(Boolean).join(' · ');

        const actions = document.createElement('div');
        actions.className = 'media-detail-actions';
        const openButton = textBlock('button', 'media-detail-btn media-detail-btn--primary', say(dash, widget, 'open'));
        openButton.type = 'button';
        openButton.dataset.mediaOpen = '';
        const closeButton = textBlock('button', 'media-detail-btn', say(dash, widget, 'close'));
        closeButton.type = 'button';
        closeButton.dataset.mediaClose = '';
        actions.append(openButton, closeButton);

        if (serviceOf(widget).art !== false) dialog.append(picture(item, item.backdrop ? 'backdrop' : 'poster'));
        dialog.append(
            textBlock('h3', 'media-detail-title', titleText(item)),
            textBlock('p', 'media-meta', facts),
        );
        if (item.overview) dialog.appendChild(textBlock('p', 'media-detail-overview', item.overview));
        dialog.appendChild(actions);

        const shut = () => {
            if (dialog.open) dialog.close();
            dialog.remove();
            returnTo?.focus?.({ preventScroll: true });
        };
        openButton.addEventListener('click', () => {
            shut();
            go(dash, widget, item.openUrl);
        });
        closeButton.addEventListener('click', shut);
        dialog.addEventListener('cancel', (event) => {
            event.preventDefault();
            shut();
        });
        // A click on the backdrop, outside the card, closes it too.
        dialog.addEventListener('click', (event) => {
            if (event.target === dialog) shut();
        });

        document.body.appendChild(dialog);
        dialog.showModal();
        openButton.focus();
    }

    /** The client's speeds and counts, above the lines. */
    function totalsLine(dash, widget, totals) {
        const parts = [`↓ ${speedText(dash, widget, totals.down)}`];
        if (Number(totals.up) > 0) parts.push(`↑ ${speedText(dash, widget, totals.up)}`);
        if (Number(totals.active) > 0) parts.push(say(dash, widget, 'totalsActive', { n: totals.active }));
        if (Number(totals.paused) > 0) parts.push(say(dash, widget, 'totalsPaused', { n: totals.paused }));
        const line = textBlock('p', 'media-totals', parts.join(' · '));
        const service = serviceOf(widget);
        const state = entityState.get(widget.id) || {};
        const spec = state.controls && actionsOn(widget, service.id) && typeof service.clientAction === 'function'
            ? service.clientAction(totals) : null;
        if (spec) {
            line.classList.add('media-action-line');
            line.appendChild(actionButton(dash, widget, spec, 'all', '', line.parentElement || line));
        }
        return line;
    }

    /** Names the control that has focus, so a redraw can give it back. */
    function focusKey(el) {
        if (el?.dataset?.mediaAction !== undefined) {
            return `[data-media-action="${CSS.escape(el.dataset.mediaAction)}"]`
                + (el.dataset.mediaTarget !== undefined ? `[data-media-target="${CSS.escape(el.dataset.mediaTarget)}"]` : '');
        }
        for (const name of ['haRun', 'haToggle', 'mediaTab', 'mediaItem']) {
            if (el?.dataset?.[name] !== undefined) {
                const attr = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
                return `[data-${attr}="${CSS.escape(el.dataset[name])}"]`;
            }
        }
        return '';
    }

    /*
     * quiet: drawn again in place (after a scene, or on the next beat of a
     * tile that already shows something), without the loading line in
     * between, on the same tab and with focus where it was.
     */
    async function render(body, widget, dash, service, { quiet = false } = {}) {
        quiet = quiet || !!body.querySelector('.media-panel');
        const pageId = Number(dash?.currentPageId) || Number(dash?.pages?.[0]?.id) || 1;
        let activeTab = body.querySelector('[data-media-tab][aria-selected="true"]')?.dataset.mediaTab;
        let focused = body.contains(document.activeElement) ? focusKey(document.activeElement) : '';
        // The answer from a moment ago, drawn at once while the real one is on its way.
        let showingHeld = false;
        if (!quiet) {
            const held = readHeld(service, pageId, widget);
            if (held) {
                // Read-only: the controls are for an answer that is current.
                paint(body, widget, dash, service, { ...held.result, controls: false }, { pageId, activeTab, focused, heldAt: held.at });
                showingHeld = true;
                quiet = true;
            }
        }
        const cleared = !quiet;
        if (cleared) sayIn(body, 'dashboard-widget-waiting', say(dash, widget, 'waiting'));
        // Drawing it (again) took the focused control away; it comes back below.
        const lost = cleared || (showingHeld && document.activeElement === document.body);

        const result = await load(dash, widget, pageId, service);
        // Where the reader is by now: a tab chosen or a click elsewhere while
        // the service was answering was undone with the state from before it.
        activeTab = body.querySelector('[data-media-tab][aria-selected="true"]')?.dataset.mediaTab || activeTab;
        const active = document.activeElement;
        if (body.contains(active)) focused = focusKey(active);
        else if (!lost || (active && active !== document.body)) focused = '';
        // No answer: what is on screen stays, with its age, rather than a blank "unreachable".
        if (!result && showingHeld) return;
        const last = entityState.get(widget.id);
        if (!result && last?.result && last.pageId === pageId && body.querySelector('.media-panel')) {
            paint(body, widget, dash, service, { ...last.result, stale: false, controls: false },
                { pageId, activeTab, focused, heldAt: last.at });
            return;
        }
        if (!result) {
            sayIn(body, 'dashboard-widget-empty', errorText(dash, widget, 'unreachable'));
            return;
        }
        paint(body, widget, dash, service, result, { pageId, activeTab, focused });
    }

    /** Draws one answer, fresh or held. */
    function paint(body, widget, dash, service, result, { pageId, activeTab, focused, heldAt = 0 }) {
        // A held answer says how old it is, in the line a stale one already uses.
        const stamp = (wrap) => {
            if (heldAt) wrap.appendChild(textBlock('p', 'media-stale', agoText(dash, widget, heldAt)));
        };
        const items = Array.isArray(result.items) ? result.items : [];
        entityState.set(widget.id, { pageId, controls: result.controls === true, result, // A stale answer is as old as the last good one, not as this fetch.
            at: heldAt || (result.stale && Number(result.fetchedAt)) || Date.now(),
            redraw: () => render(body, widget, dash, service, { quiet: true }) });
        if (result.error && !items.length) {
            sayIn(body, 'dashboard-widget-empty', errorText(dash, widget, result.error));
            return;
        }
        if (typeof service.draw === 'function') {
            const utils = window.DashboardWidgetUtils;
            const wrap = utils?.panel ? utils.panel(body) : (body.replaceChildren(), body);
            decorate(wrap, widget, service);
            service.draw(wrap, dash, widget, items, result);
            if (focused) wrap.querySelector(focused)?.focus({ preventScroll: true });
            if (result.stale) {
                wrap.appendChild(textBlock('p', 'media-stale',
                    `${errorText(dash, widget, result.error)} · ${agoText(dash, widget, result.fetchedAt)}`));
            }
            stamp(wrap);
            return;
        }
        const chosen = widget?.config?.layout || service.defaultLayout;
        const layout = LAYOUTS[chosen] ? chosen : 'list';
        const totals = result.totals && widget?.config?.hideTotals !== true
            ? totalsLine(dash, widget, result.totals) : null;
        // The strip has a tab per group, and an empty tab says why itself.
        if (!items.length && layout !== 'strip') {
            const groups = Array.isArray(result.libraries) ? result.libraries : [];
            sayIn(body, 'dashboard-widget-empty',
                emptyText(dash, widget, result, groups.length === 1 ? groups[0].id : ''));
            if (totals) body.prepend(totals);
            return;
        }

        const utils = window.DashboardWidgetUtils;
        const wrap = utils?.panel ? utils.panel(body) : (body.replaceChildren(), body);
        decorate(wrap, widget, service);
        LAYOUTS[layout](wrap, dash, widget, items, result, activeTab);
        if (totals) wrap.prepend(totals);
        if (focused) wrap.querySelector(focused)?.focus({ preventScroll: true });
        if (result.stale) {
            wrap.appendChild(textBlock('p', 'media-stale',
                `${errorText(dash, widget, result.error)} · ${agoText(dash, widget, result.fetchedAt)}`));
        }
        stamp(wrap);
    }

    window.DashboardMediaTile = {
        register,
        targetFor,
        go,
        formatBytes,
        meterTone,
        meterBar,
        // For services that draw their own answer (see register's draw).
        say,
        agoText,
        textBlock,
        wideOnly,
        itemButton,
        // For a tile that draws its own controls (the DNS pause).
        actionButton,
        sendAction,
        actionsOn,
        openDetail: (...args) => openDetail(...args),
    };
})();
