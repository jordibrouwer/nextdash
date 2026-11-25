/**
 * The one-time note that introduces Quick launch.
 *
 * Built on the shared coach note (coach-note.js), scheduled after the others so it
 * comes when they are gone. It stands at the bottom of the window and says how to
 * open the panel: circles with the mouse, or Shift+Q. While it is up a stand-in
 * pointer draws those circles on the page and a small panel unfolds out of the
 * corner element. "More" unfolds the rest: what is in the panel, how to change
 * and close it, and where its settings are. "Customize" opens Config →
 * Appearance → Header with the Quick launch group open; "Got it" puts the note
 * away. Opening Quick launch leaves it standing, so it is still there to read
 * after trying the circles. A corner element that is switched off,
 * or not drawn (a narrow window, a touch screen), never shows the note and never
 * counts it as seen: the key and the circles are in the tour instead.
 */
(function (global) {
    'use strict';

    if (!global.CoachNote) return;

    /** Locale lookup with an English fallback, the way neighbouring notes do it. */
    function t(key, fallback) {
        const lang = global.dashboardInstance?.language;
        if (lang?.t) {
            const full = `coachNote.${key}`;
            const value = lang.t(full);
            if (value && value !== full) return value;
        }
        return fallback;
    }

    function anchor() {
        const node = document.getElementById('quick-launch-button');
        if (!node) return null;
        return global.getComputedStyle(node).display === 'none' ? null : node;
    }

    /** Config → Appearance → Header, with the Quick launch group open and in view. */
    function customize() {
        global.location.hash = '#config/appearance/header';
        let tries = 0;
        const timer = setInterval(() => {
            const panel = document.querySelector('[data-fold-key="quick-launch"]');
            if (panel) {
                clearInterval(timer);
                if (panel.classList.contains('is-folded')) panel.querySelector('.config-panel-head')?.click();
                panel.scrollIntoView({ block: 'center' });
            } else if ((tries += 1) > 40) {
                clearInterval(timer);
            }
        }, 150);
    }

    const ID = 'quick-launch-intro';
    const RING = 2 * Math.PI * 17;
    /** The stand-in pointer's circle, and how long one round of the demo takes. */
    const RADIUS = 60;
    const LOOP_MS = 7600;
    const TURN_WORDS = { 1: 'once', 1.5: 'one and a half times', 2: 'twice', 2.5: 'two and a half times', 3: 'three times' };

    let demo = null;

    const settings = () => global.dashboardInstance?.settings || {};
    const gestureOn = () => settings().quickLaunchGesture !== false;
    const turns = () => (TURN_WORDS[Number(settings().quickLaunchTurns)] ? Number(settings().quickLaunchTurns) : 1.5);
    const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));

    function still() {
        return document.body.classList.contains('no-animations')
            || global.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    }

    function make(tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined) node.textContent = content;
        return node;
    }

    function svg(tag, attributes) {
        const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
        Object.entries(attributes || {}).forEach(([name, value]) => node.setAttribute(name, value));
        return node;
    }

    function paragraph() {
        if (!gestureOn()) {
            return t('quickLaunchKeyText',
                'Press Shift+Q, or click the button in the top right corner. Your bookmarks open in the middle of the screen.');
        }
        const n = turns();
        const words = t(`quickLaunchTurns${String(n).replace('.', '_')}`, TURN_WORDS[n]);
        return fill(t('quickLaunchGestureText',
            'Move your mouse round {turns}, anywhere on the page, or press Shift+Q. No click, no button held down. Either direction works.'),
        { turns: words });
    }

    /** What "More" unfolds: a name and a line for each. */
    function moreRows() {
        const s = settings();
        const count = [2, 4, 6, 8, 9, 12].includes(Number(s.quickLaunchCount)) ? Number(s.quickLaunchCount) : 8;
        const seconds = [0, 3, 5, 10].includes(Number(s.quickLaunchAutoClose)) ? Number(s.quickLaunchAutoClose) : 5;
        return [
            [t('quickLaunchAlso', 'Also'), t('quickLaunchAlsoText', 'The button in the top right corner.')],
            [t('quickLaunchInside', 'Inside'), fill(t('quickLaunchInsideText',
                'Up to {count} bookmarks: the ones you add, then pinned, then most opened. Keys 1–{max} open one.'),
            { count, max: Math.min(9, count) })],
            [t('quickLaunchChange', 'Change it'), t('quickLaunchChangeText',
                '+ adds, × removes. Or press Shift+Q on a bookmark.')],
            [t('quickLaunchClose', 'Close'), seconds
                ? fill(t('quickLaunchCloseText', 'Esc, a click beside it, or the pointer outside for {seconds} seconds.'), { seconds })
                : t('quickLaunchCloseNeverText', 'Esc, or a click beside it.')],
            [t('quickLaunchSettings', 'Settings'), t('quickLaunchSettingsText',
                'Config → Appearance → Header: the button, the gesture, the circles and the number of bookmarks.')],
        ];
    }

    /** The ring that fills as the stand-in pointer goes round. */
    function ring() {
        const root = svg('svg', { class: 'ql-intro-ring', viewBox: '0 0 46 46', 'aria-hidden': 'true' });
        const track = svg('circle', { class: 'ql-intro-track', cx: 23, cy: 23, r: 17 });
        const value = svg('circle', {
            class: 'ql-intro-value', cx: 23, cy: 23, r: 17, transform: 'rotate(-90 23 23)',
            'stroke-dasharray': RING, 'stroke-dashoffset': still() ? 0 : RING,
        });
        const number = svg('text', { class: 'ql-intro-number', x: 23, y: 27, 'text-anchor': 'middle' });
        number.textContent = still() ? `${turns()}×` : '0';
        root.append(track, value, number);
        return { root, value, number };
    }

    function stopDemo() {
        if (!demo) return;
        global.cancelAnimationFrame(demo.frame);
        demo.layer.remove();
        demo = null;
    }

    /** A pointer that draws the circles on the page; nothing in it can be clicked or sends events. */
    function startDemo(gauge) {
        stopDemo();
        if (still()) return;
        const layer = make('div', 'ql-intro-demo');
        layer.setAttribute('aria-hidden', 'true');
        const stage = svg('svg');
        const trail = svg('path', { class: 'ql-intro-trail' });
        const pointer = svg('path', { class: 'ql-intro-pointer', d: 'M0 0 L0 20 L5.5 15 L9 23 L12.5 21.5 L9 14 L16 14 Z' });
        stage.append(trail, pointer);
        const panel = make('div', 'ql-intro-panel');
        panel.append(make('p', null, t('quickLaunchTitle', 'Quick launch')));
        const tiles = make('div');
        for (let i = 0; i < 8; i += 1) tiles.append(make('b'));
        panel.append(tiles);
        layer.append(stage, panel);
        document.body.appendChild(layer);

        const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2);
        const clamp = (p) => Math.max(0, Math.min(1, p));
        const started = global.performance.now();
        const state = { layer, frame: 0 };
        demo = state;

        const draw = (now) => {
            if (demo !== state) return;
            state.frame = global.requestAnimationFrame(draw);
            // Not over the real panel either: the reader is trying what the note says.
            const away = global.dashboardInstance?.isBookmarksView?.() !== true || global.QuickLaunch?.isOpen?.() === true;
            layer.hidden = away;
            if (away) return;
            const time = (now - started) % LOOP_MS;
            const n = turns();
            const cx = global.innerWidth / 2;
            const cy = Math.max(RADIUS + 40, global.innerHeight * 0.3);
            const done = clamp((time - 1100) / 1800);
            const angle = (q) => -Math.PI / 2 + q * n * 2 * Math.PI;
            let x = cx + RADIUS * Math.cos(angle(done));
            let y = cy + RADIUS * Math.sin(angle(done));
            if (time < 1100) {
                const k = ease(clamp((time - 300) / 800));
                x = cx - 150 + 150 * k;
                y = cy + 60 - (RADIUS + 60) * k;
            }
            pointer.setAttribute('transform', `translate(${x},${y})`);
            const from = Math.max(0, done - 0.6);
            let path = '';
            for (let i = 0; i <= 60; i += 1) {
                const q = from + ((done - from) * i) / 60;
                path += `${i ? 'L' : 'M'}${cx + RADIUS * Math.cos(angle(q))} ${cy + RADIUS * Math.sin(angle(q))}`;
            }
            trail.setAttribute('d', path);
            trail.style.opacity = done > 0 && time < 3200 ? String(time < 2900 ? 0.85 : 0.85 * (1 - (time - 2900) / 300)) : '0';

            const shown = time < 6600 ? done : 0;
            gauge.value.setAttribute('stroke-dashoffset', String(RING * (1 - shown)));
            gauge.number.textContent = shown >= 1 ? '✓' : (shown * n).toFixed(1);

            let open = 0;
            if (time >= 3000 && time < 3500) open = ease((time - 3000) / 500);
            else if (time >= 3500 && time < 5900) open = 1;
            else if (time >= 5900 && time < 6400) open = 1 - ease((time - 5900) / 500);
            // Out of the corner element and back into it.
            const dx = (global.innerWidth - 29 - cx) * (1 - open);
            const dy = (29 - cy) * (1 - open);
            panel.style.top = `${cy}px`;
            panel.style.opacity = String(Math.min(1, open * 1.4));
            panel.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${0.12 + 0.88 * open})`;
            pointer.style.opacity = open > 0.3 ? '0' : '1';
        };
        state.frame = global.requestAnimationFrame(draw);
    }

    /** The ring beside the heading, the "More" list and its button. */
    function decorate({ node, title, body }) {
        node.classList.add('ql-intro');
        const gauge = gestureOn() ? ring() : null;
        const head = make('div', 'ql-intro-head');
        const words = make('div');
        node.insertBefore(head, title);
        words.append(title, body);
        if (gauge) head.append(gauge.root);
        head.append(words);

        const list = make('dl', 'ql-intro-more');
        list.id = 'ql-intro-more';
        list.hidden = true;
        moreRows().forEach(([name, line]) => list.append(make('dt', null, name), make('dd', null, line)));
        head.after(list);

        const more = make('button', 'coach-note-skip ql-intro-more-button', t('quickLaunchMore', 'More'));
        more.type = 'button';
        more.setAttribute('aria-expanded', 'false');
        more.setAttribute('aria-controls', list.id);
        more.addEventListener('click', () => {
            list.hidden = !list.hidden;
            more.setAttribute('aria-expanded', String(!list.hidden));
            more.textContent = list.hidden ? t('quickLaunchMore', 'More') : t('quickLaunchLess', 'Less');
        });
        node.querySelector('.coach-note-actions')?.prepend(more);

        if (gauge) startDemo(gauge);
    }

    global.CoachNote.define({
        id: ID,
        localKey: 'nextdash:quick-launch-intro-seen',
        anchor,
        dock: 'bottom',
        canShow: () => global.dashboardInstance?.settings?.quickLaunchButton !== false
            && global.dashboardInstance?.isBookmarksView?.() === true,
        title: () => (gestureOn()
            ? t('quickLaunchGestureTitle', 'Draw a circle, open Quick launch')
            : t('quickLaunchTitle', 'Quick launch')),
        body: paragraph,
        decorate,
        okLabel: () => t('ok', 'Got it'),
        secondaryLabel: () => t('quickLaunchCustomize', 'Customize'),
        onSecondary: customize,
        onDone: stopDemo,
    });

    // After the others: the queue keeps the order of asking.
    global.CoachNote.schedule(ID);
})(window);
