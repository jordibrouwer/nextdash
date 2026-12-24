/**
 * The start guide: what a fresh install opens on.
 *
 * A fresh install asks one thing first, in this window: how do you want to
 * start? Keep the example links, start with an empty page, a ready-made page
 * (homelab, media server, developer), or import; the language is picked on
 * the same screen. Closing it without choosing keeps the examples. The answer
 * is recorded by FirstStart (first-start.js), which keeps the app quiet
 * afterwards until the reader adds a link of their own.
 *
 * Then a bar sits at the bottom of the screen, "Quick start". It opens the
 * same window, only when clicked: the language, about you, your bookmarks,
 * look & learn and the next steps. The bar stays on the dashboard, on every
 * page, until every step is done or the reader closes it for good. It holds
 * the corner during the first quiet, so no other card competes with it
 * (NoticeCard.cornerIsFree); after that it yields (sg-yields) and steps aside
 * while a card is up.
 *
 * An install that answered or finished the guide before the first screen
 * existed keeps the window as it was: the example links block and the
 * ready-made pages in it, and the window opening by itself once.
 *
 * It replaces two things that used to come one after the other: the
 * first-start card ("What do you want?") and the quick-start checklist in the
 * corner. The orchestration -- when to start, what counts as finished -- is
 * still QuickStart's (dashboard-quickstart.js); this is the part you see.
 *
 * Progress lives in settings.quickStart (server-side, per install): the answer
 * to the example links, the steps done, and when it was finished.
 */
(function (global) {
    'use strict';

    const MAIN_PAGE_ID = 1;
    // The dashboard is seen on its own first: the bar comes a moment later.
    const BAR_DELAY_MS = 1100;
    const PLACE_MS = 500;
    // Three seconds after the bar is up, the first time in this browser: the modal
    // opens by itself. A test turns it off with window.__e2eStartGuideAutoOpenMs = -1.
    const AUTO_OPEN_MS = 3000;
    const DOCS_URL = 'https://nextdash.cc/docs/';
    // Set once the modal has been opened in this browser: the bar pulses on
    // every load until then, because it is for finding the bar, and stops
    // when it has been found. (A count of loads stopped it after a few
    // reloads, before anyone had looked.)
    const FOUND_KEY = 'nextdash:start-guide-found';
    const VISIBLE_STEPS = 3;
    const STARTER_IDS = ['homelab', 'media-server', 'developer'];
    const LANGUAGES = global.FirstStart?.LANGUAGES || [['en', 'English']];

    function dash() {
        return global.dashboardInstance || null;
    }

    /*
     * What the guide reports, so it can be seen where readers leave it: that it
     * opened and how, how it closed, which step was taken and how it ended. Fixed
     * words only (a step's id, a way of closing) and the steps done as a band --
     * never a name, an address or a number. `nextdashTrack` does nothing unless
     * analytics is on, and is the same call every other event goes through.
     */
    function track(name, props) {
        global.nextdashTrack?.(name, props);
    }

    function doneBand(count) {
        if (!(count > 0)) return '0';
        if (count <= 2) return '1-2';
        return count <= 5 ? '3-5' : '6+';
    }

    /** A string from the active language, or the English fallback. */
    function tr(fullKey, fallback, params) {
        const lang = dash()?.language;
        let text = fallback;
        if (lang?.t) {
            const value = lang.t(fullKey);
            if (value && value !== fullKey) text = value;
        }
        return params
            ? Object.entries(params).reduce((acc, [name, value]) => acc.replaceAll(`{${name}}`, String(value)), String(text))
            : String(text);
    }

    const tq = (key, fallback, params) => tr(`quickstart.${key}`, fallback, params);
    const tf = (key, fallback, params) => tr(`firstStart.${key}`, fallback, params);

    const esc = (value) => global.NextDashHtml.escapeHtml(String(value ?? ''));

    /**
     * The steps, in the order they are offered. `run` is what a click does; a
     * click also counts the step as done, because nothing else can tell that a
     * reader has looked at a settings page.
     */
    function buildSteps(guide) {
        const go = (hash) => () => guide.goTo(hash);
        const steps = [
            {
                id: 'tour',
                label: tq('stepTour', 'Take the 1-minute tour'),
                hint: tq('stepTourHint', 'A map of the dashboard'),
                run: () => guide.runTour(),
            },
            {
                id: 'bookmarks',
                label: tq('stepBookmarks', 'Open the Bookmarks view'),
                hint: tq('stepBookmarksHint', 'Every bookmark, searchable'),
                run: go('#bookmarks'),
            },
            {
                id: 'tags',
                label: tq('stepTags', 'Browse by tag'),
                hint: tq('stepTagsHint', 'The tag cloud and the Tags view'),
                run: () => guide.runTags(),
            },
            {
                id: 'inbox',
                label: tq('stepInbox', 'Open the Inbox view'),
                hint: tq('stepInboxHint', 'Where saved links wait to be filed'),
                run: go('#inbox'),
            },
            {
                id: 'widget',
                label: tq('stepWidget', 'Add a widget'),
                hint: tq('stepWidgetHint', 'Media, Home Assistant, notes'),
                run: go('#config/widgets'),
            },
            {
                id: 'checks',
                label: tq('stepChecks', 'Turn on status checks'),
                hint: tq('stepChecksHint', 'For a few of your links'),
                run: go('#config/monitoring/checks'),
            },
            {
                id: 'notifications',
                label: tq('stepNotifications', 'Set up notifications'),
                hint: tq('stepNotificationsHint', 'Hear when something is down'),
                run: go('#config/monitoring/notifications'),
            },
            {
                id: 'overview',
                label: tq('stepOverview', 'Open the Config settings'),
                hint: tq('stepOverviewHint', 'An overview of your install'),
                run: go('#config/overview'),
            },
            {
                id: 'cheatsheet',
                label: tq('stepCheatsheet', 'Learn the shortcuts'),
                hint: tq('stepCheatsheetHint', 'The cheat sheet, also on the ! key'),
                run: () => guide.runCheatSheet(),
            },
            {
                id: 'secondPage',
                label: tq('stepSecondPage', 'Add a second page'),
                hint: tq('stepSecondPageHint', 'Keep work and home apart'),
                run: go('#config/pages-tags'),
            },
        ];
        // Only on an Unraid server: the step has nothing to open anywhere else.
        if (guide.platform === 'unraid') {
            steps.push({
                id: 'unraid',
                label: tq('stepUnraid', 'Connect your Unraid server'),
                hint: tq('stepUnraidHint', 'See your array and shares'),
                run: go('#config/unraid'),
            });
        }
        return steps;
    }

    class StartGuide {
        constructor(dashboard, { onDone } = {}) {
            this.dash = dashboard;
            this.onDone = typeof onDone === 'function' ? onDone : () => {};
            this.bar = null;
            this.overlay = null;
            this.revealed = false;
            this.showAll = false;
            this.emptyAsk = false;
            this.busy = false;
            this.replacesMain = false;
            this.bundled = null;
            this.platform = '';
            this.starterId = '';
            this.starterServer = '';
            this.starterError = '';
            this.langTouched = false;
            this.langHintTracked = false;
            this.lastAllSet = false;
            this.langToken = 0;
            this.timers = [];
            this.scrollLockToken = null;
            this.keyHandler = (event) => this.onKey(event);
            // 'first' while the first screen is up, 'guide' for the Quick start.
            this.mode = 'guide';
            this.firstPick = '';
            this.firstError = '';
            this.firstCleared = false;
        }

        // ---- State -------------------------------------------------------------

        state() {
            const d = this.dash;
            if (!d.settings) d.settings = {};
            if (!d.settings.quickStart || typeof d.settings.quickStart !== 'object') d.settings.quickStart = {};
            // A save answered late can hand back an older copy of this object;
            // the example cloud is shown once, so the fact is kept on the guide
            // as well and put back on every read.
            if (this.tagDemoDone) d.settings.quickStart.tagDemoShown = true;
            return d.settings.quickStart;
        }

        steps() {
            return buildSteps(this);
        }

        doneSet() {
            const done = this.state().stepsDone;
            return new Set(Array.isArray(done) ? done : []);
        }

        /** `keys` when only those changed (the guide's progress); the whole copy otherwise. */
        save(keys) {
            // One after the other. Leaving the city field for °F saves twice in
            // the same moment, each with the whole copy, and the server keeps
            // whichever arrives last: the first one, with °C, sometimes did.
            // Queued, each goes out once the one before has landed, and reads
            // the settings as they are then.
            const run = () => Promise.resolve(this.dash.saveSettings?.(keys ? { keys } : undefined)).catch(() => {});
            this.saving = (this.saving || Promise.resolve()).then(run);
        }

        /** Count these steps as done, and say so on the bar. */
        markSteps(ids) {
            const set = this.doneSet();
            (Array.isArray(ids) ? ids : [ids]).forEach((id) => set.add(id));
            this.state().stepsDone = [...set];
            this.save(['quickStart']);
            this.refresh();
        }

        // ---- Showing -----------------------------------------------------------

        /** 'ask' (the first screen is due), 'chosen' or 'legacy'; see first-start.js. */
        phase() {
            return global.FirstStart?.phase?.(this.dash.settings) || 'legacy';
        }

        async show() {
            try {
                const res = await fetch('/api/page-templates/bundled');
                if (res.ok) {
                    const data = await res.json();
                    // Only main as it started can be emptied; anything somebody
                    // changed is theirs, and there is nothing to ask about it.
                    this.replacesMain = data.replacesMain === true;
                    this.bundled = data;
                    this.platform = data.platform === 'unraid' ? 'unraid' : '';
                }
            } catch { /* the steps still make sense without the choice */ }
            // Finished while this script and the templates were still loading
            // (another tab, the reader closing it): no bar. Built anyway, it
            // held the corner until the next place() took it down again.
            if (this.dash.settings?.onboardingCompleted === true) {
                this.onDone();
                return;
            }
            // The question first, on its own: the bar comes once it is answered.
            if (this.phase() === 'ask') {
                this.openFirstScreen();
                return;
            }
            this.startBar();
        }

        startBar() {
            if (this.bar) return;
            this.buildBar();
            this.timers.push(setTimeout(() => this.reveal(), BAR_DELAY_MS));
            this.timers.push(setInterval(() => this.place(), PLACE_MS));
            this.hashHandler = () => this.place();
            global.addEventListener('hashchange', this.hashHandler);
        }

        /**
         * The dashboard, on any of its pages, while the onboarding is not
         * finished. A ready-made page opens on a page of its own, and a guide
         * that vanished there would leave the reader without the next steps.
         */
        atHome() {
            const d = this.dash;
            if (d.settings?.onboardingCompleted === true) return false;
            return !d.activeView || d.activeView === 'bookmarks';
        }

        /** The bar waits for any other modal (what's new, a form) to be done. */
        reveal() {
            if (!this.bar) return;
            if ((this.dash.isModalOpen?.() || global.LookMigrationNotice?.blocking?.()) && !this.overlay) {
                this.timers.push(setTimeout(() => this.reveal(), 600));
                return;
            }
            this.revealed = true;
            this.place();
            this.pulse();
            this.scheduleAutoOpen();
        }

        /**
         * Which install the browser has found the bar on. localStorage belongs
         * to the browser, and a data folder started from scratch is a new
         * install in the same browser: a bare "found" flag kept the first
         * opening from ever happening again there. The settings file's first
         * run, written once when it is created, tells the two apart.
         */
        installMark() {
            return String(this.dash.settings?.firstRunAt || '') || '1';
        }

        hasBeenFound() {
            try { return localStorage.getItem(FOUND_KEY) === this.installMark(); } catch { return false; }
        }

        /**
         * The first time, the modal grows out of the bar on its own -- only on
         * an install from before the first screen. After the first screen the
         * window opens when the bar is clicked, never by itself.
         */
        scheduleAutoOpen(attempt = 0) {
            if (this.phase() !== 'legacy') return;
            if (this.hasBeenFound()) return;
            const wanted = global.__e2eStartGuideAutoOpenMs;
            const wait = Number.isFinite(wanted) ? wanted : AUTO_OPEN_MS;
            if (wait < 0) return;
            this.timers.push(setTimeout(() => {
                if (this.overlay || !this.revealed || this.hasBeenFound() || !this.atHome()) return;
                // Another modal (what's new, a form) has the page: try again shortly.
                if (this.dash.isModalOpen?.()) {
                    if (attempt < 20) this.scheduleAutoOpen(attempt + 1);
                    return;
                }
                this.open('auto');
            }, attempt === 0 ? wait : 1000));
        }

        place() {
            const bar = this.bar;
            if (!bar) return;
            if (this.dash.settings?.onboardingCompleted === true) {
                // Finished somewhere else (another tab, a test, a reset): let
                // QuickStart forget this instance so a restart can make a new one.
                this.teardown();
                this.onDone();
                return;
            }
            // Not on a phone: a tablet or window narrowed (or turned) to the
            // phone layout has the tab bar there, and its own first steps.
            const phone = global.MobileExperience?.isPhoneLayout?.() === true;
            const visible = this.revealed && this.atHome() && !phone;
            // Past the first start's quiet the bar stops holding the corner.
            bar.classList.toggle(global.FirstStart?.BAR_YIELDS_CLASS || 'sg-yields', global.FirstStart?.quiet?.(this.dash.settings) === false);
            bar.classList.toggle('show', visible);
            bar.toggleAttribute('inert', !visible);
            if (!visible && this.overlay) this.close({ land: false, via: 'view' });
        }

        /** Soft pulses so the eye finds the bar, until it has been opened once. */
        pulse() {
            if (this.hasBeenFound()) return;
            this.bar?.classList.add('is-pulsing');
        }

        /** Remembered per browser: the bar has been found, so it stops pulsing. */
        markFound() {
            try { localStorage.setItem(FOUND_KEY, this.installMark()); } catch { /* none */ }
            this.bar?.classList.remove('is-pulsing');
        }

        // ---- The bar -----------------------------------------------------------

        buildBar() {
            if (this.bar) return;
            const bar = document.createElement('div');
            // quickstart-card: blocks every card that is not essential (an Undo for
            // something that already happened is, and shows above the bar).
            bar.className = 'quickstart-card start-guide-bar';
            bar.setAttribute('data-start-guide-bar', '');
            bar.addEventListener('click', (event) => this.onBarClick(event));
            bar.addEventListener('animationend', (event) => {
                if (event.animationName === 'sg-land') bar.classList.remove('is-landed');
            });
            document.body.appendChild(bar);
            this.bar = bar;
            this.refresh();
        }

        progress() {
            const steps = this.steps();
            const done = this.doneSet();
            const count = steps.filter((s) => done.has(s.id)).length;
            return { total: steps.length, count };
        }

        renderBar() {
            const { total, count } = this.progress();
            const allSet = count >= total;
            this.bar.classList.toggle('is-all-set', allSet);
            const percent = Math.round((count / total) * 100);
            const progress = tq('progress', '{done} of {total} done', { done: count, total });
            if (allSet) {
                this.bar.innerHTML = `
                    <button type="button" class="sg-bar-main" data-sg-all-set>
                        <span class="sg-bar-dot" aria-hidden="true"></span>
                        <span class="sg-bar-text"><b>${esc(tq('guideAllSet', 'All set'))}</b><span>${esc(tq('guideAllSetHint', 'Close the quick start'))}</span></span>
                    </button>`;
                return;
            }
            this.bar.innerHTML = `
                <button type="button" class="sg-bar-main" data-start-guide-open aria-haspopup="dialog" aria-expanded="${this.overlay ? 'true' : 'false'}">
                    <span class="sg-bar-dot" aria-hidden="true"></span>
                    <span class="sg-bar-text"><b>${esc(tq('title', 'Quick start'))}</b><span>${esc(progress)}</span></span>
                    <span class="sg-bar-progress" aria-hidden="true"><i style="width:${percent}%"></i></span>
                </button>
                <button type="button" class="sg-bar-close" data-start-guide-close aria-label="${esc(tq('guideCloseForGood', 'Close for good'))}">×</button>
                <div class="sg-bar-confirm" data-sg-confirm hidden>
                    <p>${esc(tq('guideCloseAsk', 'Close the quick start for good? It will not come back.'))}</p>
                    <div>
                        <button type="button" class="sg-btn" data-sg-cancel-close>${esc(tq('guideKeep', 'Keep it'))}</button>
                        <button type="button" class="sg-btn sg-btn-primary" data-sg-confirm-close>${esc(tq('guideCloseForGood', 'Close for good'))}</button>
                    </div>
                </div>`;
        }

        onBarClick(event) {
            const target = event.target.closest('button');
            if (!target) return;
            if (target.hasAttribute('data-start-guide-open')) { this.open('bar'); return; }
            if (target.hasAttribute('data-start-guide-close')) {
                const ask = this.bar.querySelector('[data-sg-confirm]');
                if (ask) ask.hidden = false;
                return;
            }
            if (target.hasAttribute('data-sg-cancel-close')) {
                const ask = this.bar.querySelector('[data-sg-confirm]');
                if (ask) ask.hidden = true;
                return;
            }
            if (target.hasAttribute('data-sg-confirm-close') || target.hasAttribute('data-sg-all-set')) {
                this.complete(target.hasAttribute('data-sg-all-set') ? 'all' : 'dismissed');
            }
        }

        // ---- The modal ---------------------------------------------------------

        open(via = 'bar') {
            if (this.overlay) return;
            track('start-guide:open', { via, done: doneBand(this.progress().count) });
            if (this.mode !== 'first') this.markFound();
            const overlay = document.createElement('div');
            overlay.className = 'start-guide-overlay';
            overlay.setAttribute('data-start-guide-overlay', '');
            overlay.innerHTML = `<div class="start-guide-modal" data-start-guide-modal role="dialog" aria-modal="true" aria-labelledby="sg-title" tabindex="-1"></div>`;
            overlay.addEventListener('mousedown', (event) => {
                if (event.target === overlay) this.close({ via: 'backdrop' });
            });
            document.body.appendChild(overlay);
            this.overlay = overlay;
            this.scrollLockToken = global.ScrollLock?.acquire?.('start-guide') ?? null;
            document.addEventListener('keydown', this.keyHandler, true);
            // The panel's clicks are wired once, here, by delegation: the content
            // is drawn again on Show more and on a language change, and a
            // listener added on each draw would run the same click twice.
            this.wirePanel(overlay.querySelector('[data-start-guide-modal]'));
            this.lastAllSet = this.progress().count >= this.progress().total;
            this.renderModal();
            this.refresh();
            requestAnimationFrame(() => {
                overlay.classList.add('show');
                this.flyFromBar(overlay, 'out');
                overlay.querySelector('[data-sg-keep], [data-sg-first="keep"], [data-sg-step] button, button')?.focus({ preventScroll: true });
            });
        }

        /**
         * The modal grows out of the bar and folds back into it. Both are one
         * transform: the modal moved and scaled onto the bar's own box. Nothing
         * moves when the bar is not on screen (a notice has the corner, the
         * window is too small) or when motion is off. Answers the animation, or
         * null when there is none.
         */
        flyFromBar(overlay, direction) {
            const modal = overlay.querySelector('[data-start-guide-modal]');
            const bar = this.bar;
            if (!modal || !bar || typeof modal.animate !== 'function') return null;
            if (document.body.classList.contains('no-animations')) return null;
            if (global.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
            const from = bar.getBoundingClientRect();
            if (!from.width || getComputedStyle(bar).visibility === 'hidden') return null;
            // Layout size, not the rect: the rect still carries the entrance transform.
            const width = modal.offsetWidth;
            const height = modal.offsetHeight;
            const box = overlay.getBoundingClientRect();
            if (!width || !height) return null;
            const scale = Math.min(1, Math.max(0.08, from.width / width));
            const dx = from.left + from.width / 2 - (box.left + box.width / 2);
            const dy = from.top + from.height / 2 - (box.top + box.height / 2);
            const there = `translate(${dx}px, ${dy}px) scale(${scale})`;
            const out = direction === 'out';
            modal.style.transition = 'none';
            overlay.style.transition = 'none';
            const timing = { duration: out ? 380 : 260, easing: out ? 'cubic-bezier(0.2, 0.85, 0.25, 1)' : 'cubic-bezier(0.5, 0, 0.75, 0.4)', fill: 'both' };
            const fade = overlay.animate([{ opacity: out ? 0 : 1 }, { opacity: out ? 1 : 0 }], timing);
            const move = modal.animate(
                out
                    ? [{ transform: there, opacity: 0.35 }, { transform: 'none', opacity: 1 }]
                    : [{ transform: 'none', opacity: 1 }, { transform: there, opacity: 0.2 }],
                timing
            );
            if (out) {
                // Arrived: the page's own styles say the same, so hand over to them.
                move.addEventListener('finish', () => {
                    move.cancel();
                    fade.cancel();
                    modal.style.transition = '';
                    overlay.style.transition = '';
                });
            }
            return move;
        }

        /** Fold the modal back into the bar; the bar says where it went. */
        close({ land = true, via = 'other' } = {}) {
            const overlay = this.overlay;
            if (!overlay) return;
            // The first screen closed without an answer: that keeps the examples.
            if (this.mode === 'first' && via !== 'answered' && via !== 'teardown') {
                void this.answerFirst('keep', via);
                return;
            }
            // Closing as part of taking the guide down says nothing of its own.
            if (via !== 'teardown') track('start-guide:close', { via, done: doneBand(this.progress().count) });
            this.overlay = null;
            this.emptyAsk = false;
            document.removeEventListener('keydown', this.keyHandler, true);
            global.ScrollLock?.release?.(this.scrollLockToken);
            this.scrollLockToken = null;
            // Read the bar before refresh() redraws it; the fold ends on its box.
            const fold = this.flyFromBar(overlay, 'in');
            const finish = () => {
                overlay.classList.remove('show');
                overlay.remove();
                if (land && this.bar) {
                    this.bar.classList.remove('is-landed');
                    // Restarts the one-off glow even when it was just running.
                    void this.bar.offsetWidth;
                    this.bar.classList.add('is-landed');
                    this.bar.querySelector('[data-start-guide-open], [data-sg-all-set]')?.focus({ preventScroll: true });
                }
            };
            this.refresh();
            if (!fold) { finish(); return; }
            // Out of the way of the page while it folds: clicks reach the bar, and
            // what is folding is no longer the dialog, to a reader or to the page.
            overlay.style.pointerEvents = 'none';
            overlay.removeAttribute('data-start-guide-overlay');
            const folding = overlay.firstElementChild;
            folding?.removeAttribute('data-start-guide-modal');
            folding?.setAttribute('aria-hidden', 'true');
            fold.onfinish = finish;
            fold.oncancel = finish;
        }

        onKey(event) {
            if (!this.overlay) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                this.close({ via: 'escape' });
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = [...this.overlay.querySelectorAll('button, input, select, a[href]')]
                .filter((el) => !el.disabled && el.offsetParent !== null);
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            // Focus that fell out of the dialog (the button it was on was drawn
            // again or hidden) comes back in at the end it was heading for.
            if (!this.overlay.contains(document.activeElement) || document.activeElement === this.overlay.firstElementChild) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
                return;
            }
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }

        renderStep(step, done, hidden) {
            return `
                <li class="sg-step${done ? ' is-done' : ''}" data-sg-step="${esc(step.id)}"${hidden ? ' hidden' : ''}>
                    <button type="button" class="sg-step-button">
                        <span class="sg-check${done ? ' is-done' : ''}" aria-hidden="true"></span>
                        <span class="sg-step-body">
                            <span class="sg-step-text">${esc(step.label)}</span>
                            <span class="sg-step-hint">${esc(step.hint)}</span>
                        </span>
                    </button>
                </li>`;
        }

        renderModal() {
            const panel = this.overlay?.querySelector('[data-start-guide-modal]');
            if (!panel) return;
            if (this.mode === 'first') { this.renderFirstScreen(panel); return; }
            const d = this.dash;
            // What had focus, so it can be given back to the same control (or the
            // nearest thing) once the content is drawn again.
            const active = document.activeElement;
            const focusKey = active && panel.contains(active)
                ? ['data-sg-language', 'data-sg-name', 'data-sg-city', 'data-sg-unit', 'data-sg-keep', 'data-sg-empty', 'data-sg-starter-server', 'data-sg-starter-create', 'data-sg-lang-switch']
                    .map((attr) => (active.hasAttribute?.(attr) ? `[${attr}${attr === 'data-sg-unit' ? `="${active.getAttribute(attr)}"` : ''}]` : ''))
                    .find(Boolean) || ''
                : '';
            const steps = this.steps();
            const done = this.doneSet();
            const open = steps.filter((s) => !done.has(s.id));
            const shown = new Set(this.showAll ? steps.map((s) => s.id) : open.slice(0, VISIBLE_STEPS).map((s) => s.id));
            const hiddenCount = steps.length - shown.size;
            const lang = d.settings?.language || 'en';
            const unit = d.settings?.weatherUnit === 'fahrenheit' ? 'fahrenheit' : 'celsius';
            const city = d.settings?.weatherLocation || '';
            const name = d.settings?.greetingName || '';
            const answered = ['keep', 'empty'].includes(this.state().templatePicked);
            // After the first screen the question is answered for good: no
            // example links block and no ready-made pages, a shorter window.
            const chosen = this.phase() === 'chosen';
            const hasChoice = !chosen && this.replacesMain && !answered;
            const starter = chosen ? '' : this.renderStarter();
            const langHint = this.languageSuggestion();
            if (langHint && !this.langHintTracked) {
                this.langHintTracked = true;
                global.nextdashTrack?.('language-suggest', { action: 'shown', to: langHint[0] });
            }
            const choices = hasChoice ? `
                <div class="sg-choices">
                    <button type="button" class="sg-choice sg-choice-primary" data-sg-keep>
                        <b>${esc(tf('keepExamples', 'Keep these example links'))}</b>
                        <span>${esc(tq('guideKeepHint', 'Look around first'))}</span>
                    </button>
                    <button type="button" class="sg-choice" data-sg-empty>
                        <b>${esc(tf('startEmpty', 'Start with an empty page'))}</b>
                        <span>${esc(tf('startEmptyHint', 'Remove the example links and add your own'))}</span>
                    </button>
                </div>
                <div class="sg-empty-ask" data-sg-empty-ask${this.emptyAsk ? '' : ' hidden'}>
                    <p>${esc(tq('guideEmptyAsk', 'Remove the example links from this page?'))}</p>
                    <div>
                        <button type="button" class="sg-btn" data-sg-empty-cancel>${esc(tq('guideCancel', 'Cancel'))}</button>
                        <button type="button" class="sg-btn sg-btn-primary" data-sg-empty-confirm>${esc(tq('guideRemove', 'Remove them'))}</button>
                    </div>
                </div>
                <p class="sg-error" data-sg-error role="alert" hidden></p>` : '';
            panel.innerHTML = `
                <div class="sg-head">
                    <div class="sg-head-main">
                        <h2 id="sg-title" data-sg-title>${esc(hasChoice ? tf('titleWant', 'Welcome to nextDash') : tq('title', 'Quick start'))}</h2>
                        <p class="sg-sub">${esc(chosen
        ? tq('guideIntroChosen', 'Set the language and the weather, bring your bookmarks, and take the next steps when you like.')
        : (hasChoice ? tf('introWant', 'Your start page comes with example links. Keep them to look around, or clear them first and make it yours.') : tq('guideIntroPicked', 'Pick a ready-made page to add, or go on with your own.')))}</p>
                    </div>
                    <div class="sg-head-side">
                        <label class="sg-lang">
                            <span>${esc(tq('guideLanguage', 'Language'))}</span>
                            <select data-sg-language aria-label="${esc(tq('guideLanguage', 'Language'))}">
                                ${LANGUAGES.map(([code, name]) => `<option value="${code}"${code === lang ? ' selected' : ''}>${esc(name)}</option>`).join('')}
                            </select>
                        </label>
                        ${langHint ? `<p class="sg-lang-hint" data-sg-lang-hint>${esc(tq('guideLanguageDetected', '{language} detected', { language: langHint[1] }))} <button type="button" class="sg-link" data-sg-lang-switch="${esc(langHint[0])}">${esc(tq('guideLanguageSwitch', 'Switch'))}</button></p>` : ''}
                    </div>
                </div>
                <div class="sg-mid">
                ${hasChoice ? `<p class="sg-label sg-label-top">${esc(tq('guideExampleLinks', 'Example links'))}</p>${choices}` : starter}
                <div class="sg-minis">
                    <div class="sg-mini">
                        <p class="sg-label">${esc(tq('guideAboutYou', 'About you'))}</p>
                        <div class="sg-weather sg-name">
                            <input id="sg-name" type="text" data-sg-name autocomplete="given-name" maxlength="40" value="${esc(name)}" placeholder="${esc(tq('guideNamePlaceholder', 'Your name, e.g. Jordi'))}" aria-label="${esc(tq('guideNameLabel', 'Your name, for the greeting'))}">
                        </div>
                        <div class="sg-weather">
                            <input id="sg-city" type="text" data-sg-city autocomplete="off" value="${esc(city)}" placeholder="${esc(tq('guideCityPlaceholder', 'City, e.g. Amsterdam'))}" aria-label="${esc(tq('guideWeather', 'Weather'))}">
                            <span class="sg-seg" role="group" aria-label="${esc(tq('guideUnit', 'Temperature unit'))}">
                                <button type="button" data-sg-unit="celsius" aria-pressed="${unit === 'celsius'}">°C</button>
                                <button type="button" data-sg-unit="fahrenheit" aria-pressed="${unit === 'fahrenheit'}">°F</button>
                            </span>
                        </div>
                    </div>
                    <div class="sg-mini sg-import">
                        <p class="sg-label">${esc(tq('guideYourBookmarks', 'Your bookmarks'))}</p>
                        <button type="button" class="sg-btn" data-sg-csv title="${esc(tq('guideImportHint', 'Needs a url column; name, category, tags and notes are optional.'))}">${esc(tq('guideImportCsv', 'Import a CSV file'))}</button>
                        <input type="file" accept=".csv,text/csv" data-sg-csv-input hidden>
                        <p class="sg-links"><button type="button" class="sg-link" data-sg-import-more>${esc(tq('guideImportMoreShort', 'More ways to import'))}</button></p>
                    </div>
                    <div class="sg-mini">
                        <p class="sg-label">${esc(tq('guideLookLearn', 'Look & learn'))}</p>
                        <p class="sg-links"><button type="button" class="sg-link" data-sg-studio>${esc(tf('openStudio', 'Open the theme studio'))}</button></p>
                        <p class="sg-links"><button type="button" class="sg-link" data-sg-manual>${esc(tq('guideManualButton', 'Open the manual'))} ↗</button></p>
                    </div>
                </div>
                <div class="sg-next">
                <p class="sg-label">${esc(tq('guideNextSteps', 'Next steps'))}</p>
                <ul class="sg-steps">${steps.map((s) => this.renderStep(s, done.has(s.id), !shown.has(s.id))).join('')}</ul>
                ${hiddenCount > 0 && !this.showAll ? `<button type="button" class="sg-more" data-sg-more>${esc(tq('guideShowMore', 'Show {n} more', { n: hiddenCount }))} ▾</button>` : ''}
                ${this.showAll && steps.length > VISIBLE_STEPS ? `<button type="button" class="sg-more" data-sg-less>${esc(tq('guideShowFewer', 'Show fewer'))} ▴</button>` : ''}
                </div>
                </div>
                <div class="sg-foot">
                    <span class="sg-foot-progress" data-sg-progress>${esc(tq('progress', '{done} of {total} done', { done: this.progress().count, total: steps.length }))}</span>
                    <span class="sg-back" data-sg-back-hint><kbd>Esc</kbd> ${esc(tq('guideOr', 'or'))} <kbd>1</kbd> ${esc(tq('guideBackHint', 'brings you back to the dashboard from anywhere'))}</span>
                    ${this.progress().count >= steps.length
        ? `<button type="button" class="sg-btn sg-btn-primary" data-sg-all-set>${esc(tq('guideAllSet', 'All set'))}</button>`
        : `<button type="button" class="sg-btn" data-sg-minimise>${esc(tq('guideCloseForNow', 'Close for now'))}</button>`}
                </div>`;
            this.wireFields(panel);
            const back = (focusKey && panel.querySelector(focusKey)) || (focusKey !== null && !panel.contains(document.activeElement) ? panel : null);
            if (back && !panel.contains(document.activeElement)) back.focus({ preventScroll: true });
        }

        /** Clicks, once, by delegation. */
        wirePanel(panel) {
            panel.addEventListener('click', (event) => {
                const target = event.target.closest('button');
                if (!target) return;
                if (this.onFirstClick(target)) return;
                const switchLang = target.getAttribute('data-sg-lang-switch');
                if (switchLang && this.mode === 'first') { this.acceptLanguage(switchLang); return; }
                if (target.hasAttribute('data-sg-keep')) { void this.answer('keep'); return; }
                if (target.hasAttribute('data-sg-empty')) {
                    this.emptyAsk = true;
                    panel.querySelector('[data-sg-empty-ask]').hidden = false;
                    panel.querySelector('[data-sg-empty-confirm]')?.focus();
                    return;
                }
                if (target.hasAttribute('data-sg-empty-cancel')) {
                    this.emptyAsk = false;
                    panel.querySelector('[data-sg-empty-ask]').hidden = true;
                    panel.querySelector('[data-sg-empty]')?.focus({ preventScroll: true });
                    return;
                }
                if (target.hasAttribute('data-sg-empty-confirm')) { void this.startEmpty(); return; }
                const pick = target.getAttribute('data-sg-starter');
                if (pick) { this.pickStarter(pick); return; }
                if (target.hasAttribute('data-sg-starter-create')) { void this.createStarter(); return; }
                const switchTo = target.getAttribute('data-sg-lang-switch');
                if (switchTo) { this.acceptLanguage(switchTo); return; }
                if (target.hasAttribute('data-sg-csv')) { panel.querySelector('[data-sg-csv-input]')?.click(); return; }
                if (target.hasAttribute('data-sg-import-more')) { track('start-guide:link', { to: 'import' }); this.goTo('#config/data-backups'); return; }
                if (target.hasAttribute('data-sg-manual')) { track('start-guide:link', { to: 'manual' }); global.open(DOCS_URL, '_blank', 'noopener'); return; }
                if (target.hasAttribute('data-sg-studio')) { track('start-guide:link', { to: 'studio' }); this.openStudio(); return; }
                if (target.hasAttribute('data-sg-minimise')) { this.close({ via: 'minimise' }); return; }
                if (target.hasAttribute('data-sg-all-set')) { this.complete('all'); return; }
                if (target.hasAttribute('data-sg-more')) {
                    this.showAll = true;
                    this.renderModal();
                    return;
                }
                if (target.hasAttribute('data-sg-less')) {
                    this.showAll = false;
                    this.renderModal();
                    return;
                }
                const unit = target.getAttribute('data-sg-unit');
                if (unit) { this.saveWeather({ unit }); return; }
                const step = target.closest('[data-sg-step]');
                if (step) void this.runStep(step.getAttribute('data-sg-step'));
            });
        }

        /** The inputs, drawn again with the content, so wired again with it. */
        wireFields(panel) {
            const city = panel.querySelector('[data-sg-city]');
            city.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); this.saveWeather({ city: city.value }); }
            });
            city.addEventListener('change', () => this.saveWeather({ city: city.value }));
            const name = panel.querySelector('[data-sg-name]');
            name.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); this.saveName(name.value); }
            });
            name.addEventListener('change', () => this.saveName(name.value));
            panel.querySelector('[data-sg-language]').addEventListener('change', (event) => {
                this.langTouched = true;
                void this.setLanguage(event.target.value);
            });
            panel.querySelector('[data-sg-csv-input]')?.addEventListener('change', (event) => {
                const file = event.target.files && event.target.files[0];
                event.target.value = '';
                if (file) void this.importCsv(file);
            });
            const server = panel.querySelector('[data-sg-starter-server]');
            if (server) {
                server.addEventListener('input', () => { this.starterServer = server.value; });
                server.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); void this.createStarter(); }
                });
            }
        }

        // ---- The first screen ----------------------------------------------------

        /** The first screen: one question, in this same window. */
        openFirstScreen() {
            this.mode = 'first';
            this.firstPick = '';
            this.firstError = '';
            this.open('first');
        }

        renderLanguageSide() {
            const lang = this.dash.settings?.language || 'en';
            const langHint = this.languageSuggestion();
            if (langHint && !this.langHintTracked) {
                this.langHintTracked = true;
                global.nextdashTrack?.('language-suggest', { action: 'shown', to: langHint[0] });
            }
            return `
                    <div class="sg-head-side">
                        <label class="sg-lang">
                            <span>${esc(tq('guideLanguage', 'Language'))}</span>
                            <select data-sg-language aria-label="${esc(tq('guideLanguage', 'Language'))}">
                                ${LANGUAGES.map(([code, name]) => `<option value="${code}"${code === lang ? ' selected' : ''}>${esc(name)}</option>`).join('')}
                            </select>
                        </label>
                        ${langHint ? `<p class="sg-lang-hint" data-sg-lang-hint>${esc(tq('guideLanguageDetected', '{language} detected', { language: langHint[1] }))} <button type="button" class="sg-link" data-sg-lang-switch="${esc(langHint[0])}">${esc(tq('guideLanguageSwitch', 'Switch'))}</button></p>` : ''}
                    </div>`;
        }

        renderFirstScreen(panel) {
            const active = document.activeElement;
            const focusAttr = active && panel.contains(active)
                ? ['data-sg-language', 'data-sg-starter-server', 'data-sg-starter-create', 'data-sg-lang-switch'].find((attr) => active.hasAttribute?.(attr)) || ''
                : '';
            const focusFirst = active && panel.contains(active) ? active.getAttribute?.('data-sg-first') || '' : '';
            const card = (pick, title, hint, primary = false) => `
                        <button type="button" class="sg-choice${primary ? ' sg-choice-primary' : ''}" data-sg-first="${esc(pick)}"${this.busy ? ' disabled' : ''}>
                            <b>${esc(title)}</b>
                            <span>${esc(hint)}</span>
                        </button>`;
            const starters = this.starterTemplates();
            const picked = starters.find((t) => t.id === this.firstPick);
            const starterCards = starters.map((t) => `
                        <button type="button" class="sg-choice${t.id === this.firstPick ? ' sg-choice-primary' : ''}" data-sg-first="${esc(t.id)}" aria-pressed="${t.id === this.firstPick}"${this.busy ? ' disabled' : ''}>
                            <b>${esc(t.name)}</b>
                            <span>${(Array.isArray(t.services) ? t.services.slice(0, 3) : []).map((n) => `<i class="sg-chip">${esc(n)}</i>`).join('')}</span>
                        </button>`).join('');
            panel.innerHTML = `
                <div class="sg-head">
                    <div class="sg-head-main">
                        <h2 id="sg-title" data-sg-title>${esc(tf('welcome', 'Welcome'))}</h2>
                    </div>
                    ${this.renderLanguageSide()}
                </div>
                <div class="sg-mid" data-sg-first-screen>
                    <p class="sg-label sg-label-top">${esc(tf('howToStart', 'How do you want to start?'))}</p>
                    <div class="sg-choices">
                        ${card('keep', tf('keepExamples', 'Keep these example links'), tq('guideKeepHint', 'Look around first'), true)}
                        ${this.replacesMain ? card('empty', tf('startEmpty', 'Start with an empty page'), tf('startEmptyHint', 'Remove the example links and add your own')) : ''}
                    </div>
                    ${starters.length ? `
                    <p class="sg-label sg-label-top">${esc(tf('readyMade', 'Or a ready-made page'))}</p>
                    <div class="sg-choices" data-sg-starters>${starterCards}</div>
                    <div class="sg-starter-form" data-sg-starter-form${picked ? '' : ' hidden'}>
                        <label for="sg-starter-server">${esc(tq('guideStarterServer', 'Your server address'))}</label>
                        <input id="sg-starter-server" type="text" data-sg-starter-server autocomplete="off" value="${esc(this.starterServer)}" placeholder="192.168.1.10">
                        <button type="button" class="sg-btn sg-btn-primary" data-sg-starter-create${this.busy ? ' disabled' : ''}>${esc(tq('guideStarterCreate', 'Create page'))}</button>
                        <p class="sg-sub">${esc(this.replacesMain ? tf('readyMadeReplaces', 'Takes the place of the example links. One address fills every service; change single links later.') : tq('guideStarterHint', 'One address fills every service; change single links later.'))}</p>
                    </div>` : ''}
                    <div class="sg-choices sg-choices-one">
                        ${card('import', tf('importChoice', 'Import my bookmarks'), tf('importChoiceHint', 'A CSV file, a browser export or another app'))}
                    </div>
                    <p class="sg-error" data-sg-error role="alert"${this.firstError ? '' : ' hidden'}>${esc(this.firstError)}</p>
                </div>
                <div class="sg-foot">
                    <span class="sg-back">${esc(tf('closeKeeps', 'Closing this window keeps the example links.'))}</span>
                    <button type="button" class="sg-btn" data-sg-first-close${this.busy ? ' disabled' : ''}>${esc(tf('close', 'Keep these links'))}</button>
                </div>`;
            this.wireFirstFields(panel);
            const back = (focusAttr && panel.querySelector(`[${focusAttr}]`))
                || (focusFirst && panel.querySelector(`[data-sg-first="${CSS.escape(focusFirst)}"]`))
                || null;
            if (back && !back.disabled) back.focus({ preventScroll: true });
            else if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
        }

        wireFirstFields(panel) {
            panel.querySelector('[data-sg-language]')?.addEventListener('change', (event) => {
                this.langTouched = true;
                void this.setLanguage(event.target.value);
            });
            const server = panel.querySelector('[data-sg-starter-server]');
            if (server) {
                server.addEventListener('input', () => { this.starterServer = server.value; });
                server.addEventListener('keydown', (event) => {
                    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); void this.answerFirst(this.firstPick, 'choice'); }
                });
            }
        }

        /** A click on the first screen; true when it was one of its own. */
        onFirstClick(target) {
            if (this.mode !== 'first') return false;
            const pick = target.getAttribute('data-sg-first');
            if (pick) {
                if (STARTER_IDS.includes(pick) || this.starterTemplates().some((t) => t.id === pick)) {
                    // A ready-made page asks for the server address first.
                    this.firstPick = pick;
                    this.firstError = '';
                    this.renderFirstScreen(this.overlay.querySelector('[data-start-guide-modal]'));
                    this.overlay?.querySelector('[data-sg-starter-server]')?.focus({ preventScroll: true });
                    return true;
                }
                void this.answerFirst(pick, 'choice');
                return true;
            }
            if (target.hasAttribute('data-sg-starter-create')) { void this.answerFirst(this.firstPick, 'choice'); return true; }
            if (target.hasAttribute('data-sg-first-close')) { void this.answerFirst('keep', 'close'); return true; }
            return false;
        }

        showFirstError(message) {
            this.firstError = message;
            const el = this.overlay?.querySelector('[data-sg-error]');
            if (el) { el.textContent = message; el.hidden = false; }
        }

        /**
         * Do what the answer says, record it (FirstStart.choose), and go on to
         * the dashboard with the Quick start bar. An empty start and a
         * ready-made page clear the example links first, the inbox's included;
         * an import keeps them and opens Config -> Data & backups.
         */
        async answerFirst(picked, via) {
            if (this.busy || this.mode !== 'first' || !picked) return;
            this.busy = true;
            this.firstError = '';
            const isStarter = this.starterTemplates().some((t) => t.id === picked);
            let pageId = MAIN_PAGE_ID;
            let replaced = false;
            const failed = (message) => {
                this.busy = false;
                this.renderModal();
                this.showFirstError(message);
            };
            if (via === 'choice' && (picked === 'empty' || isStarter)) this.renderModal();
            // The address is checked before the example links go: a refused one
            // left them cleared under a button that offers to keep them.
            if (isStarter && this.replacesMain) {
                let message = '';
                try {
                    const res = await this.post('/api/onboarding/template', {
                        id: picked, server: this.starterServer.trim(), check: true,
                    });
                    if (!res.ok) {
                        try { message = String((await res.json())?.error || ''); } catch { /* no body */ }
                        message = message || tq('guideStarterFailed', 'Could not create the page');
                    }
                } catch {
                    message = tq('guideStarterFailed', 'Could not create the page');
                }
                if (message) {
                    failed(message);
                    return;
                }
            }
            try {
                if (picked === 'empty' || (isStarter && this.replacesMain)) {
                    const res = await this.post('/api/onboarding/start-empty', {});
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    this.replacesMain = false;
                    this.firstCleared = true;
                    replaced = true;
                }
            } catch {
                failed(tf('startEmptyError', 'Could not clear the page'));
                return;
            }
            if (isStarter) {
                try {
                    const res = await this.post('/api/onboarding/template', {
                        id: picked, server: this.starterServer.trim(), target: this.firstCleared ? 'main' : 'new',
                    });
                    if (!res.ok) {
                        let message = '';
                        try { message = String((await res.json())?.error || ''); } catch { /* no body */ }
                        // The examples may be gone already: the empty answer stands
                        // while the page is tried again.
                        failed(message || tq('guideStarterFailed', 'Could not create the page'));
                        return;
                    }
                    try { pageId = Number((await res.json())?.result?.pageId) || MAIN_PAGE_ID; } catch { /* main */ }
                } catch {
                    failed(tq('guideStarterFailed', 'Could not create the page'));
                    return;
                }
                if (STARTER_IDS.includes(picked)) global.nextdashTrack?.('start-template', { id: picked, replaced });
            } else if (picked === 'empty') {
                global.nextdashTrack?.('first-start:empty');
            } else if (picked === 'keep') {
                global.nextdashTrack?.('first-start:keep', { via });
            } else if (picked === 'import') {
                global.nextdashTrack?.('start-import', { via: 'first-start' });
            }
            if (replaced || isStarter) {
                try {
                    await this.showPage(MAIN_PAGE_ID);
                    if (pageId !== MAIN_PAGE_ID) await this.dash.pageNav?.requestPageNavigation?.(pageId);
                } catch { /* the page catches up on the next revision check */ }
            }
            if (global.FirstStart?.choose) await global.FirstStart.choose(picked);
            else this.recordAnswer(picked);
            this.busy = false;
            this.mode = 'guide';
            this.close({ land: false, via: 'answered' });
            this.startBar();
            if (picked === 'import') this.goTo('#config/data-backups');
            if (isStarter) this.showStarterTips(this.starterServer.trim() !== '');
            this.starterServer = '';
            this.firstPick = '';
        }

        post(path, body) {
            const api = typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
            return api(path, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body || {}),
            });
        }

        // ---- Ready-made pages and the language hint ------------------------------

        starterTemplates() {
            const list = this.bundled?.templates;
            return Array.isArray(list) ? list.filter((t) => t && typeof t.id === 'string') : [];
        }

        renderStarter() {
            const list = this.starterTemplates();
            if (!list.length) return '';
            const { locked, target } = this.starterState();
            if (locked) return '';
            const sub = target === 'main'
                ? tq('guideStarterMain', 'Fills your empty page.')
                : tq('guideStarterNew', 'Added as a new page.');
            const cards = list.map((t) => `
                    <button type="button" class="sg-choice${t.id === this.starterId ? ' sg-choice-primary' : ''}" data-sg-starter="${esc(t.id)}" aria-pressed="${t.id === this.starterId}">
                        <b>${esc(t.name)}</b>
                        <span>${(Array.isArray(t.services) ? t.services.slice(0, 3) : []).map((n) => `<i class="sg-chip">${esc(n)}</i>`).join('')}</span>
                    </button>`).join('');
            const open = !locked && this.starterId && list.some((t) => t.id === this.starterId);
            return `
                <p class="sg-label sg-label-top">${esc(tq('guideStarter', 'Start from a ready-made page'))}</p>
                <div class="sg-choices" data-sg-starters>${cards}</div>
                <p class="sg-sub" data-sg-starter-sub>${esc(sub)}</p>
                <div class="sg-starter-form" data-sg-starter-form${open ? '' : ' hidden'}>
                    <label for="sg-starter-server">${esc(tq('guideStarterServer', 'Your server address'))}</label>
                    <input id="sg-starter-server" type="text" data-sg-starter-server autocomplete="off" value="${esc(this.starterServer)}" placeholder="192.168.1.10">
                    <button type="button" class="sg-btn sg-btn-primary" data-sg-starter-create${this.busy ? ' disabled' : ''}>${esc(tq('guideStarterCreate', 'Create page'))}</button>
                    <p class="sg-sub">${esc(tq('guideStarterHint', 'One address fills every service; change single links later.'))}</p>
                    <p class="sg-error" data-sg-starter-error role="alert"${this.starterError ? '' : ' hidden'}>${esc(this.starterError)}</p>
                </div>`;
        }

        /**
         * The order is the reader's: first what happens to the example links,
         * then a ready-made page. Kept, the page goes beside them as a new
         * one; started empty, it fills the page that is left.
         */
        starterState() {
            const answered = ['keep', 'empty'].includes(this.state().templatePicked);
            return {
                locked: this.replacesMain === true && !answered,
                target: this.state().templatePicked === 'empty' ? 'main' : 'new',
            };
        }

        pickStarter(id) {
            if (this.starterState().locked) return;
            this.starterId = id;
            this.starterError = '';
            this.renderModal();
            this.overlay?.querySelector('[data-sg-starter-server]')?.focus({ preventScroll: true });
        }

        async createStarter() {
            const id = this.starterId;
            if (!id || this.busy || this.starterState().locked) return;
            const { target } = this.starterState();
            this.busy = true;
            this.starterError = '';
            const showError = (message) => {
                this.starterError = message;
                const el = this.overlay?.querySelector('[data-sg-starter-error]');
                if (el) { el.textContent = message; el.hidden = false; }
            };
            let replaced = false;
            let pageId = MAIN_PAGE_ID;
            try {
                const api = typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
                const res = await api('/api/onboarding/template', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id, server: this.starterServer.trim(), target }),
                });
                if (!res.ok) {
                    let message = '';
                    try { message = String((await res.json())?.error || ''); } catch { /* no body */ }
                    this.busy = false;
                    showError(message || tq('guideStarterFailed', 'Could not create the page'));
                    return;
                }
                try {
                    const answer = await res.json();
                    replaced = answer?.replaced === true;
                    // A page added beside main is the one to show: the reader
                    // asked for it, and landing on main would hide it.
                    pageId = Number(answer?.result?.pageId) || MAIN_PAGE_ID;
                } catch { /* treated as added */ }
            } catch {
                this.busy = false;
                showError(tq('guideStarterFailed', 'Could not create the page'));
                return;
            }
            if (STARTER_IDS.includes(id)) global.nextdashTrack?.('start-template', { id, replaced });
            const server = this.starterServer.trim() !== '';
            try {
                await this.showPage(MAIN_PAGE_ID);
                if (!replaced && pageId !== MAIN_PAGE_ID) await this.dash.pageNav?.requestPageNavigation?.(pageId);
            } catch { /* the page catches up on the next revision check */ } finally {
                this.busy = false;
                if (replaced) {
                    // The example links are gone: the same answer as Start empty.
                    this.replacesMain = false;
                    this.recordAnswer('empty');
                }
                this.starterId = '';
                this.close({ via: 'page' });
            }
            this.showStarterTips(server);
        }

        /**
         * The page is there; what to do with its links comes next, in the
         * middle of the screen where nobody can miss it: edit, delete, add.
         */
        showStarterTips(hasAddress) {
            if (!global.AppModal?.show) return;
            const key = (text) => `<kbd>${esc(text)}</kbd>`;
            const line = (label, text, keyText) => `
                <li><b>${esc(label)}</b><span>${esc(text).replace('{key}', key(keyText))}</span></li>`;
            global.nextdashTrack?.('start-template-tips', { action: 'shown' });
            global.AppModal.show({
                title: tq('guideTipsTitle', 'Your page is ready'),
                htmlMessage: `<ul class="sg-tips">
                    ${line(tq('guideTipsEdit', 'Edit'), tq('guideTipsEditText', 'Right-click a bookmark and choose Edit, or select it and press {key}.'), 'E')}
                    ${line(tq('guideTipsDelete', 'Delete'), tq('guideTipsDeleteText', 'Right-click a bookmark and choose Delete, or select it and press {key}.'), 'D')}
                    ${line(tq('guideTipsAdd', 'Add'), tq('guideTipsAddText', 'Press {key} for the full form, or paste a link anywhere on the page.'), '+')}
                    ${line(tq('guideTipsMonitor', 'Monitor'), tq('guideTipsMonitorText', 'To watch a service, right-click it, choose Checking, then Monitor and pick how often, for example every hour. The {key} view shows when one is down.'), 'Bookmarks')}
                    </ul>${hasAddress ? `<p class="sg-tips-note">${esc(tq('guideTipsAddress', 'The links use the server address you entered. Edit any link whose address is different.'))}</p>` : ''}`,
                confirmText: tq('guideTipsDone', 'Got it'),
                showCancel: false,
                modalClass: 'sg-tips-modal',
            });
        }

        /** [code, name] of the browser's language when it is offered and not the current one. */
        languageSuggestion() {
            if (this.langTouched) return null;
            const base = String(global.navigator?.language || '').toLowerCase().split(/[-_]/)[0];
            const found = LANGUAGES.find(([code]) => code === base);
            if (!found) return null;
            return found[0] === (this.dash.settings?.language || 'en') ? null : found;
        }

        acceptLanguage(code) {
            this.langTouched = true;
            global.nextdashTrack?.('language-suggest', { action: 'accepted', to: code });
            void this.setLanguage(code);
        }

        // ---- What the choices do -----------------------------------------------

        recordAnswer(picked) {
            this.state().templatePicked = picked;
            this.save(['quickStart']);
        }

        async answer(picked) {
            this.recordAnswer(picked);
            global.nextdashTrack?.('first-start:keep');
            // The guide stays: the ready-made pages below wait for this answer.
            this.renderModal();
        }

        showError(message) {
            const error = this.overlay?.querySelector('[data-sg-error]');
            if (!error) return;
            error.textContent = message;
            error.hidden = false;
        }

        async startEmpty() {
            if (this.busy) return;
            this.busy = true;
            try {
                const api = typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
                const res = await api('/api/onboarding/start-empty', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{}',
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
            } catch {
                this.busy = false;
                this.showError(tf('startEmptyError', 'Could not clear the page'));
                return;
            }
            global.nextdashTrack?.('first-start:empty');
            // The server has cleared the page by now: whatever the reload does,
            // the answer is given and the choice is over.
            try {
                await this.showPage(MAIN_PAGE_ID);
            } catch { /* the page catches up on the next revision check */ } finally {
                this.busy = false;
                this.replacesMain = false;
                this.recordAnswer('empty');
                this.renderModal();
            }
        }

        /** Bring the emptied page on screen without a reload. */
        async showPage(pageId) {
            const d = this.dash;
            // Start empty can take the starter news page away: the tabs follow.
            try {
                const res = await fetch('/api/pages', { cache: 'no-store' });
                if (res.ok) {
                    d.pages = await res.json();
                    d.pageNav?.renderPageNavigation?.();
                }
            } catch { /* the tabs catch up on the next revision check */ }
            d.data?.invalidatePageDataCache?.(pageId);
            await d.data?.loadAllBookmarks?.();
            await d.loadPageBookmarks?.(pageId, { forceFetch: true, skipInlineEditConfirm: true });
            void d.data?.fetchAndStoreDataRevision?.();
        }

        openStudio() {
            this.close({ land: false, via: 'step' });
            const d = this.dash;
            void Promise.resolve(d.config?.openThemeBrowser?.()).catch(() => {
                global.location.hash = 'config/appearance';
            });
        }

        // ---- Steps -------------------------------------------------------------

        goTo(hash) {
            this.close({ land: false, via: 'step' });
            global.location.hash = hash;
        }

        /**
         * The tag cloud, and from it the Tags view. With tags in the library it
         * is the real cloud. With none, the first time shows an example cloud
         * (once, so it does not stand in for the reader's own words), and after
         * that the step opens the Tags view itself.
         */
        runTags() {
            this.close({ land: false, via: 'step' });
            const cloud = global.DashboardTagCloud;
            if (cloud?.libraryHasTags?.() && cloud.isEligible?.()) {
                this.markSteps(['tags']);
                cloud.openModal();
                return;
            }
            if (!this.state().tagDemoShown && cloud?.openDemo) {
                this.tagDemoDone = true;
                this.state();
                this.save(['quickStart']);
                // The example is nobody's tags: the step is done when the
                // reader goes on to the Tags view, which this offers as the
                // example closes.
                if (cloud.openDemo({ onClose: (how) => (how?.toTags ? this.markSteps(['tags']) : this.offerTagsView()) })) return;
            }
            this.markSteps(['tags']);
            global.location.hash = 'tags';
        }

        /** After the example cloud: the way to the real Tags view, one click away. */
        offerTagsView() {
            global.AppNotification?.show?.(
                tq('tagDemoClosed', 'That was an example. Give bookmarks tags and your own cloud appears here.'),
                'info',
                {
                    duration: 12000,
                    actionLabel: tq('tagDemoOpenTags', 'Open Tags view'),
                    onAction: () => {
                        this.markSteps(['tags']);
                        global.location.hash = 'tags';
                    },
                },
            );
        }

        /** Every shortcut on one screen: the guide steps aside and the sheet opens over the dashboard. */
        runCheatSheet() {
            this.close({ land: false, via: 'step' });
            this.dash.showKeyboardCheatSheet?.();
        }

        async runTour() {
            this.close({ land: false, via: 'step' });
            await this.dash.promos?.openDashboardTour?.();
        }

        /**
         * A CSV the reader already has, straight from the guide. It is the
         * importer Config → Data & backups has: the same reading of the file,
         * the same question (this page or the inbox), the same de-duplication.
         * The guide steps aside first so that question is not asked on top of it.
         */
        async importCsv(file) {
            global.nextdashTrack?.('start-import', { via: 'csv' });
            this.close({ land: false, via: 'step' });
            try {
                await this.dash.config?.importBookmarksCSV?.(file);
            } catch { /* the importer says what went wrong itself */ }
        }

        async runStep(id) {
            const step = this.steps().find((s) => s.id === id);
            if (!step) return;
            track('start-guide:step', { step: id });
            // Counted before anything moves: a step that leaves the dashboard
            // is where the reader's attention goes next. Browse by tag counts
            // itself (runTags): clicking away an example is not browsing.
            if (id !== 'tags') this.markSteps([id]);
            try { await step.run(); } catch { /* a step that cannot run is not an error toast */ }
        }

        // ---- Language and weather ----------------------------------------------

        /**
         * The language, live: the same path as Config → Appearance. The
         * dictionary is loaded again, the dashboard redrawn, and this guide
         * with it, so nothing has to be reloaded to see it.
         */
        async setLanguage(lang) {
            const d = this.dash;
            if (!LANGUAGES.some(([code]) => code === lang)) return;
            const token = ++this.langToken;
            d.settings.language = lang;
            await d.language?.init?.(lang);
            // A later change started while this one was loading: it draws.
            if (token !== this.langToken) return;
            d.renderDashboard?.({ animate: false });
            this.save();
            this.refresh();
            this.renderModal();
            this.overlay?.querySelector('[data-sg-language]')?.focus({ preventScroll: true });
        }

        /**
         * The name the header greets by: the same setting as Config →
         * Appearance → Date & time, so the line redraws as it is typed in.
         */
        saveName(value) {
            const d = this.dash;
            const name = String(value || '').trim().slice(0, 40);
            if (name === (d.settings.greetingName || '')) return;
            d.settings.greetingName = name;
            this.save();
            d.renderDateWeatherLine?.();
        }

        saveWeather({ city, unit } = {}) {
            const d = this.dash;
            const s = d.settings;
            let changed = false;
            if (typeof city === 'string') {
                const value = city.trim();
                if (value !== (s.weatherLocation || '')) {
                    s.weatherLocation = value;
                    changed = true;
                }
                if (value) {
                    s.weatherSource = 'manual';
                    s.showWeatherWithDate = true;
                }
            }
            if (unit === 'celsius' || unit === 'fahrenheit') {
                if (s.weatherUnit !== unit) { s.weatherUnit = unit; changed = true; }
                this.overlay?.querySelectorAll('[data-sg-unit]').forEach((button) => {
                    button.setAttribute('aria-pressed', String(button.getAttribute('data-sg-unit') === unit));
                });
            }
            if (!changed) return;
            this.save();
            void d.refreshWeather?.(true);
            d.renderDateWeatherLine?.();
        }

        // ---- Finishing ---------------------------------------------------------

        refresh() {
            if (!this.bar) return;
            this.renderBar();
            const progress = this.overlay?.querySelector('[data-sg-progress]');
            if (progress) {
                const { total, count } = this.progress();
                progress.textContent = tq('progress', '{done} of {total} done', { done: count, total });
            }
            // The footer's button turns into "All set" when the last step is done.
            const allSet = this.progress().count >= this.progress().total;
            if (this.overlay && allSet !== this.lastAllSet) {
                this.lastAllSet = allSet;
                this.renderModal();
            }
            const done = this.doneSet();
            this.overlay?.querySelectorAll('[data-sg-step]').forEach((li) => {
                const finished = done.has(li.getAttribute('data-sg-step'));
                li.classList.toggle('is-done', finished);
                li.querySelector('.sg-check')?.classList.toggle('is-done', finished);
            });
        }

        /** Closed for good, or every step done and the bar clicked. */
        complete(how = 'dismissed') {
            track('start-guide:finish', { how, done: doneBand(this.progress().count) });
            const d = this.dash;
            const qs = this.state();
            qs.dismissed = true;
            qs.completedAt = Math.floor(Date.now() / 1000);
            if (d.settings.onboardingCompleted !== true) d.settings.onboardingCompleted = true;
            d.onboardingStartedInSession = false;
            this.save();
            this.teardown();
            this.onDone();
        }

        teardown() {
            this.close({ land: false, via: 'teardown' });
            this.timers.forEach((id) => { clearTimeout(id); clearInterval(id); });
            this.timers = [];
            if (this.hashHandler) global.removeEventListener('hashchange', this.hashHandler);
            this.bar?.remove();
            this.bar = null;
        }
    }

    global.StartGuide = StartGuide;
})(window);
