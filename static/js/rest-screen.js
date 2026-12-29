/**
 * The rest screen: a dimmed dashboard with a large clock.
 *
 * After five minutes without mouse, key or touch (Config → Behavior → General
 * has the time and the switch) the dashboard dims until it only shines through, and a clock,
 * the weather and one line about your services stand over it. The first movement
 * brings everything back exactly as it was: nothing underneath is changed, and
 * the click or key that woke it does nothing else.
 *
 * It is always dark, also with a light theme: it is for a tablet on the wall at
 * night. The line names what is down, as the bell does; with nothing being
 * watched it stays away, and when the server does not answer it says that
 * rather than that all is well.
 */
(function initRestScreen(global) {
    'use strict';

    const LOOK_EVERY_MS = 5000;
    const FADE_MS = 400;
    const NAMES = 3;

    let lastActive = Date.now();
    let el = null; // the screen while it is up
    let leaving = null; // the one fading out, still catching the click that woke it
    let timer = null;
    let held = false; // a finger or button is down
    let mouse = null; // where the pointer last was
    let status = null; // { tone, text } or null for no line

    const dash = () => global.dashboardInstance || null;

    function t(key, fallback, vars = {}) {
        const value = dash()?.language?.t?.(key);
        const text = value && value !== key ? value : fallback;
        return Object.entries(vars).reduce((acc, [name, v]) => acc.replaceAll(`{${name}}`, String(v)), text);
    }

    /** How long to wait, or 0 when it does not come at all. */
    function waitMs() {
        const d = dash();
        // A phone puts its own screen out, and the first start is not a moment to rest.
        if (d?.settings?.restScreenEnabled !== true || global.MobileExperience?.isPhoneLayout?.() === true
            || global.FirstStart?.quiet?.() === true) return 0;
        return (Number(d.settings.restScreenMinutes) || 5) * 60_000;
    }

    /** Something is being watched, or has the keyboard where this page cannot see it. */
    function busy() {
        return document.hidden || Boolean(document.fullscreenElement)
            || document.activeElement?.tagName === 'IFRAME'
            || Boolean(document.querySelector('dialog:modal'))
            || [...document.querySelectorAll('video, audio')].some((m) => !m.paused && !m.ended);
    }

    /** The one line: what is down, all well, no contact, or nothing to say. */
    async function readStatus() {
        try {
            const [summary, net] = await Promise.all([
                global.HealthBadgeUtils.fetchBookmarkHealthSummary(),
                global.NetBellSource?.watched?.() || { total: 0, down: [] },
            ]);
            if (!summary) throw new Error('no answer');
            const facts = global.HealthFacts;
            const keys = new Set(facts?.downKeys || []);
            const names = new Set((dash()?.allBookmarks || [])
                .filter((b) => keys.has(facts.keyFor(b.url))).map((b) => b.name || b.url));
            const known = names.size;
            net.down.forEach((name) => names.add(name));
            // A bookmark that is down without a name here still counts.
            const count = names.size + Math.max(0, (Number(summary.monitorDownCount) || 0) - known);
            if (count) {
                const shown = [...names].slice(0, NAMES).join(', ') + (count > NAMES ? ' …' : '');
                return {
                    tone: 'down',
                    text: count === 1 && names.size ? t('dashboard.restScreenDownOne', '{name} is down', { name: shown })
                        : names.size ? t('dashboard.restScreenDownMany', '{count} services are down: {names}', { count, names: shown })
                            : t('dashboard.healthMonitorDownAria', '{count} monitored bookmarks not responding', { count }),
                };
            }
            return Number(summary.monitoredCount) || net.total
                ? { tone: 'ok', text: t('dashboard.restScreenOk', 'Everything is up') } : null;
        } catch {
            return { tone: 'unknown', text: t('dashboard.restScreenNoContact', 'nextDash does not answer') };
        }
    }

    function weather() {
        const d = dash();
        if (d.settings.showWeatherWithDate === false || !d.weatherData) return null;
        const parts = d.dateWeather?.getWeatherParts?.(d.weatherData);
        // The place is left out: the screen hangs where you are.
        return parts && { temp: parts.temperature, sky: parts.detail.split(' · ').slice(1).join(' · ') };
    }

    function draw() {
        if (!el) return;
        const now = new Date();
        const set = (part, text) => {
            const node = el.querySelector(`.rest-screen-${part}`);
            node.textContent = text || '';
            node.hidden = !text;
        };
        const w = weather();
        const locale = dash().settings.language || 'en';
        set('time', global.NextDashClock.formatTime(now, dash().settings));
        set('temp', w?.temp);
        set('sky', w?.sky);
        set('date', new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(now));
        el.querySelector('.rest-screen-status').hidden = !status;
        set('text', status?.text);
        el.dataset.tone = status?.tone || '';
        el.dataset.clock = dash().settings.timeFormat === '12h' ? '12h' : '24h';
        // A few pixels aside every minute, so nothing burns into a screen that is on all night.
        el.style.setProperty('--rest-x', `${(now.getMinutes() % 5) * 4}px`);
        el.style.setProperty('--rest-y', `${(now.getMinutes() % 3) * -4}px`);
    }

    async function look() {
        const mine = el;
        const next = await readStatus();
        if (el !== mine || !el) return;
        status = next;
        draw();
    }

    /** Above everything, the corner cards and what came up since included: last in the top layer. */
    function onTop() {
        if (el.matches(':popover-open')) el.hidePopover();
        el.showPopover();
    }

    /** On the minute itself, so the clock is never behind. */
    function tick() {
        clearTimeout(timer);
        timer = setTimeout(() => { onTop(); draw(); void look(); tick(); }, 60_000 - (Date.now() % 60_000) + 50);
    }

    function rest() {
        if (el || !dash()?.settings) return;
        leaving?.remove();
        leaving = null;
        status = null;
        el = document.createElement('div');
        el.className = 'rest-screen';
        // Nothing here is new to a screen reader, and any key puts it away.
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = `
            <div class="rest-screen-time"></div>
            <div class="rest-screen-side">
                <div class="rest-screen-temp"></div><div class="rest-screen-sky"></div><div class="rest-screen-date"></div>
            </div>
            <div class="rest-screen-status"><i></i><span class="rest-screen-text"></span></div>`;
        el.popover = 'manual';
        document.body.appendChild(el);
        onTop();
        draw();
        void look();
        tick();
        requestAnimationFrame(() => el?.classList.add('is-on'));
    }

    function wake() {
        if (!el) return;
        clearTimeout(timer);
        leaving = el;
        el = null;
        leaving.classList.remove('is-on');
        const gone = leaving;
        const remove = () => {
            // Not under a finger that is still down: its click would land below.
            if (held && gone.isConnected) { setTimeout(remove, 100); return; }
            gone.remove();
            if (leaving === gone) leaving = null;
        };
        setTimeout(remove, FADE_MS);
    }

    function active() {
        lastActive = Date.now();
        wake();
    }

    function onMove(e) {
        // A browser also reports a move when only the page under the pointer changed.
        if (mouse && mouse.x === e.screenX && mouse.y === e.screenY) return;
        const first = !mouse;
        mouse = { x: e.screenX, y: e.screenY };
        if (!(first && el)) active();
    }

    function onKey(e) {
        const up = Boolean(el);
        active();
        if (!up) return;
        // The key that wakes does nothing else; a browser's own Ctrl and Cmd keys still work.
        e.stopImmediatePropagation();
        if (!e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
    }

    const opts = { capture: true, passive: true };
    global.addEventListener('pointermove', onMove, opts);
    global.addEventListener('pointerdown', () => { held = true; active(); }, opts);
    ['pointerup', 'pointercancel'].forEach((type) => global.addEventListener(type, () => { held = false; }, opts));
    global.addEventListener('wheel', active, opts);
    global.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) active(); });

    setInterval(() => {
        const wait = waitMs();
        if (el) {
            if (!wait) wake();
        } else if (wait && busy()) {
            lastActive = Date.now();
        } else if (wait && Date.now() - lastActive >= wait) {
            rest();
        }
    }, LOOK_EVERY_MS);

    global.RestScreen = { rest, wake, get on() { return Boolean(el); } };
})(window);
