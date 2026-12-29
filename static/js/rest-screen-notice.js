/**
 * "nextDash now rests when nobody is there. Turn it off?"
 *
 * The rest screen (rest-screen.js) came switched on, also for people who
 * already had a dashboard and did not ask for it. Those get one quiet row in
 * the notifications bell with the question; a new install never does (the
 * server marks an existing one with restScreenAsk). "No" keeps the rest screen,
 * and either answer is for good.
 */
(function initRestScreenNotice(global) {
    'use strict';

    if (!global.NoticeCard?.define) return;

    const ID = 'rest-screen-ask';
    const dash = () => global.dashboardInstance || null;

    function t(key, fallback, vars = {}) {
        const value = dash()?.language?.t?.(key);
        const text = value && value !== key ? value : fallback;
        return Object.entries(vars).reduce((acc, [name, v]) => acc.replaceAll(`{${name}}`, String(v)), text);
    }

    function due() {
        const s = dash()?.settings;
        return s?.restScreenAsk === true && s.restScreenEnabled === true
            && !global.MobileExperience?.isPhoneLayout?.();
    }

    async function turnOff() {
        const d = dash();
        d.settings.restScreenEnabled = false;
        let saved = false;
        try { saved = (await d.saveSettings({ keys: ['restScreenEnabled'] })) !== false; } catch { /* told below */ }
        if (!saved) {
            d.settings.restScreenEnabled = true;
            d.showNotification?.(t('dashboard.restScreenAskFailed', 'Could not turn the rest screen off. Try it in Config → Behavior → General.'), 'error');
            return;
        }
        // Switched on again later, it is a choice: nothing to ask then.
        global.DiscoverabilityState?.markBellNo?.(ID, { count: 1, forever: true });
        d.showNotification?.(t('dashboard.restScreenAskDone', 'The rest screen is off. It is in Config → Behavior → General.'), 'success');
    }

    const card = global.NoticeCard.define({
        id: ID,
        title: () => t('dashboard.restScreenAskTitle', 'A rest screen when nobody is there'),
        bell: {
            kind: 'quiet',
            group: 'system',
            icon: '\u{1F319}',
            no: 'forever',
            state: async () => (due() ? {
                count: 1,
                text: t('dashboard.restScreenAskText', 'After {count} minutes without movement, nextDash now dims to a large clock and the state of your services. Turn this off?',
                    { count: Number(dash().settings.restScreenMinutes) || 5 }),
            } : null),
            actions: [
                { label: () => t('dashboard.restScreenAskOff', 'Turn it off'), primary: true, onClick: () => void turnOff() },
                {
                    label: () => t('dashboard.restScreenAskSettings', 'Settings'),
                    onClick: () => { global.location.hash = 'config/behavior/general'; },
                },
            ],
        },
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => card.autoStart(), { once: true });
    else card.autoStart();
})(window);
