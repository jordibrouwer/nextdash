/**
 * The card that comes with the holiday theme of December 2026.
 *
 * The server puts an existing install in Christmas Classic once (holiday_look.go) and leaves
 * settings.holidayLook = { pending: true, from, previous }. This card says so, shows the six
 * holiday themes as swatches, and takes one of three answers: browse the others in the theme
 * studio, keep it, or put the old look back. The x is Keep it. Ignored, it comes back on the
 * next load. The bell carries the same answers, so a phone with corner cards hidden has them too.
 */
(function (global) {
    'use strict';

    const PREFIX = 'holiday-';
    const WATCH_MS = 1000;
    // Name, and the page colour of the dark and the light half (models.go).
    const THEMES = [
        ['christmas', 'Christmas Classic', '#0A2318', '#F6F2EA'],
        ['northern-lights', 'Northern Lights', '#050816', '#EEE6F7'],
        ['gingerbread', 'Gingerbread Village', '#1E130C', '#DCEEF7'],
        ['snow-globe', 'Snow Globe', '#0C1E3E', '#E3EEF8'],
        ['paper-advent', 'Paper Advent', '#1C0F08', '#F3E6CF'],
        ['nutcracker', 'Nutcracker Theatre', '#1C0409', '#F6ECDC'],
    ];

    let watch = null;

    function dash() {
        return global.dashboardInstance || null;
    }

    function t(key, fallback) {
        const lang = dash()?.language;
        if (!lang?.t) return fallback;
        const value = lang.t(key);
        return value && value !== key ? value : fallback;
    }

    function theme() {
        return String(dash()?.settings?.theme || '');
    }

    /** Still to be answered, on a browser that follows the server's theme. */
    function wanted() {
        let own = false;
        try { own = global.localStorage.getItem('deviceSpecificSettings') === 'true'; } catch { /* no storage, no own settings */ }
        return !own && dash()?.settings?.holidayLook?.pending === true && theme().startsWith(PREFIX);
    }

    function previousName() {
        const from = dash()?.settings?.holidayLook?.from || '';
        return global.LookMigrationNotice?.nameOf?.(from) || from;
    }

    // The names are the theme list's ("Ocean [dark]" for look-ocean-dark), so it
    // is loaded before the card or the bell row is drawn, when the dashboard is there.
    async function loadNames() {
        try { await dash()?.config?.loadThemeList?.(); } catch { /* the id, spelled out, will do */ }
    }

    function backLabel() {
        return t('dashboard.holidayLookBack', 'Back to theme {theme}').replace('{theme}', previousName());
    }

    function keepLabel() {
        return t('dashboard.holidayLookKeep', 'Keep it');
    }

    function othersLabel() {
        return t('dashboard.holidayLookOthers', 'Show the other holiday themes');
    }

    /** In January the question still stands, but the holidays are not coming. */
    function isOver() {
        return new Date().getMonth() !== 11;
    }

    function bodyText() {
        return isOver()
            ? t('dashboard.holidayLookBodyAfter', 'The holidays are over. Keep the holiday theme, or go back to your own.')
            : t('dashboard.holidayLookBody', 'The holidays are coming and nextDash is not letting that pass quietly!');
    }

    function stopWatching() {
        if (watch) clearInterval(watch);
        watch = null;
    }

    function answer() {
        stopWatching();
        const d = dash();
        if (!d?.settings?.holidayLook?.pending) return;
        d.settings.holidayLook.pending = false;
        Promise.resolve(d.saveSettings?.({ keys: ['holidayLook'] })).catch(() => {});
    }

    function keep(handle) {
        answer();
        handle?.close?.();
    }

    function others(handle) {
        keep(handle);
        const config = dash()?.config;
        if (config?.openThemeBrowser) void Promise.resolve(config.openThemeBrowser({ archetype: 'holidays' })).catch(() => {});
    }

    async function back(handle) {
        try {
            const res = await fetchWithToken('/api/holiday-look/restore', { method: 'POST' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } catch {
            const message = t('dashboard.holidayLookError', 'Your old theme could not be put back. Try again.');
            if (handle?.element) handle.showError(message);
            else dash()?.showNotification?.(message, 'error');
            return;
        }
        // The whole look came back on the server; draw it from there.
        global.location.reload();
    }

    function fetchWithToken(url, init) {
        return typeof global.nextDashFetch === 'function' ? global.nextDashFetch(url, init) : fetch(url, init);
    }

    function swatches(handle) {
        const actions = handle?.element?.querySelector('.notice-card-actions');
        if (!actions) return;
        const half = /(^|-)light$/.test(theme()) ? 'light' : 'dark';
        const row = document.createElement('div');
        row.className = 'holiday-look-swatches';
        THEMES.forEach(([key, name, dark, light]) => {
            const button = document.createElement('button');
            const id = `${PREFIX}${key}-${half}`;
            button.type = 'button';
            button.className = 'holiday-look-swatch';
            button.dataset.holidaySwatch = id;
            button.title = name;
            button.setAttribute('aria-label', name);
            button.setAttribute('aria-pressed', String(id === theme()));
            button.style.backgroundColor = half === 'light' ? light : dark;
            button.addEventListener('click', async () => {
                await dash()?.config?.applyThemeChoice?.(id);
                row.querySelectorAll('button').forEach((el) => el.setAttribute('aria-pressed', String(el === button)));
            });
            row.appendChild(button);
        });
        actions.before(row);
    }

    // A theme of the reader's own choosing is an answer too (the server records the same).
    function watchTheme(handle) {
        stopWatching();
        watch = setInterval(() => {
            if (!handle.element) { stopWatching(); return; }
            // The studio previews themes; only what stays after it counts.
            if (document.querySelector('.look-studio-open') || theme().startsWith(PREFIX)) return;
            keep(handle);
        }, WATCH_MS);
    }

    // Keep it is the answer that stands out; the way back is a text link.
    const ANSWERS = [
        { name: 'keep', primary: true, label: keepLabel, run: keep },
        { name: 'others', label: othersLabel, run: others },
        { name: 'back', quiet: true, label: backLabel, run: back },
    ];

    const card = global.NoticeCard?.define({
        id: 'holiday-look',
        showDelayMs: 1500,
        title: () => t('dashboard.holidayLookTitle', 'Ho ho... your dashboard dressed up'),
        body: () => bodyText(),
        canShow: async () => {
            if (!wanted()) return false;
            await loadNames();
            return true;
        },
        dismissLabel: keepLabel,
        onDismiss: () => answer(),
        onShown: (handle) => { swatches(handle); watchTheme(handle); },
        actions: ANSWERS.map(({ run, ...action }) => ({ ...action, onClick: run })),
        bell: {
            kind: 'urgent',
            group: 'system',
            icon: '*',
            no: 'forever',
            onNo: () => answer(),
            state: async () => {
                if (!wanted()) return null;
                await loadNames();
                return { count: 1, text: bodyText(), kind: isOver() ? 'quiet' : undefined };
            },
            // Labels as functions: the bell reads them when it draws the row, after the names are in.
            actions: ANSWERS.map(({ run, name, primary, label }) => ({
                name,
                primary,
                label,
                onClick: () => run(card),
            })),
        },
    });

    function start() {
        card?.autoStart();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
        start();
    }

    // Every other corner card waits while the question is open (NoticeCard.cornerIsFree).
    global.HolidayLookNotice = { wanted, blocking: wanted };
})(window);
