/**
 * First-run quick start and the post-onboarding what's-new prompt.
 */
class DashboardPromos {
    constructor(dashboard) {
        this.dash = dashboard;
    }

    /**
     * May unprompted UI take the screen right now?
     *
     * The single answer for every module that wants to show something the user
     * did not ask for — the what's-new prompt here, the occasional keyboard tip
     * in dashboard-keyboard-tip.js. Both used to keep their own copy of these
     * checks and their own retry loop; the copies had already drifted (the tip
     * knew about .quickstart-card, this one did not).
     *
     * Note this is NOT an initialization milestone: it is a condition that goes
     * false again whenever a modal opens or an inline edit starts, so callers
     * still poll rather than awaiting a one-shot "ready" signal. Deliberately
     * kept separate from the deep-link and data-loaded waits, which answer
     * genuinely different questions.
     *
     * `options.ignoreQuickstart` exists for the what's-new prompt: it and the
     * start guide bar can legitimately share a first run, where a tip cannot.
     */
    canShowUnpromptedUi(options = {}) {
        const d = this.dash;
        if (window.MobileExperience?.shouldShowDiscoverabilityUi?.() === false) return false;
        // A fresh install is quiet until its first own link (first-start.js);
        // past it, an unfinished Quick start no longer holds anything back.
        const quiet = window.FirstStart?.quiet?.(d.settings) ?? null;
        if (quiet === true) return false;
        if (quiet === null && d.onboardingStartedInSession) return false;
        if (quiet === null && !d.settings?.onboardingCompleted) return false;
        if (document.body.classList.contains('bookmark-inline-edit-active')) return false;
        if (typeof d.isModalOpen === 'function' && d.isModalOpen()) return false;
        if (!options.ignoreQuickstart && document.querySelector('.quickstart-card:not(.sg-yields)')) return false;
        return true;
    }


    canShowPostOnboardingPrompts() {
        // The what's-new prompt predates the start guide bar check and has
        // always been allowed to run alongside it; keeping that exemption here
        // rather than in the shared primitive.
        return this.canShowUnpromptedUi({ ignoreQuickstart: true });
    }


    shouldShowWhatsNewPrompt() {
        const d = this.dash;
        if (typeof window.openWhatsNewModal !== 'function') return false;
        try {
            const release = window.NEXTDASH_WHATS_NEW_RELEASE;
            const lastSeen = window.DiscoverabilityState?.getLastWhatsNewRelease?.()
                || localStorage.getItem('nextdash:last-whats-new-dashboard-release');
            if (release && lastSeen === release) return false;
            if (!release && lastSeen) return false;
            this.captureUpdatedFrom(lastSeen, release);
        } catch {
            return false;
        }
        return true;
    }


    /**
     * Remember which version this install came from, once per page load, while
     * the old one is still on record: closing the modal overwrites it. The
     * "Updated from X to Y" card reads this. A new install (nothing on record),
     * an unparsable token, the demo and an unchanged version record nothing.
     */
    captureUpdatedFrom(lastSeen, release) {
        if (window.__nextdashUpdatedFrom || window.DemoLock?.on) return;
        if (!lastSeen || !release) return;
        const from = String(lastSeen).match(/v\d+(?:\.\d+)+$/)?.[0];
        const to = String(release).match(/v\d+(?:\.\d+)+$/)?.[0];
        if (!from || !to || from === to) return;
        window.__nextdashUpdatedFrom = { from, to };
    }


    schedulePostOnboardingPrompts(options = {}) {
        const d = this.dash;
        clearTimeout(d._postOnboardingPromptsTimer);
        let delay = 900;
        if (options.afterOnboarding) delay = 600;
        // An explicit delay is a retry asking to be tried again later, so it
        // wins. Callers scheduling the first run must NOT pass the default:
        // naming 900 here reaches this branch and skips the one below, which is
        // how the prefetch and the fast path sat dead for a while.
        else if (Number.isFinite(options.delay)) delay = options.delay;
        else if (this.shouldShowWhatsNewPrompt()) {
            // A release the reader has not seen: show it now rather than after
            // the better part of a second. The 900ms was chosen for a prompt
            // that might not appear at all, and on an upgraded install it read
            // as the dashboard settling and then interrupting.
            //
            // The modal's own code is fetched on first open, so it is asked for
            // here: the request overlaps the short wait instead of following it.
            window.ensureWhatsNewLoaded?.();
            delay = 120;
        }
        if (options.resetAttempts === true) {
            d._postOnboardingPromptsAttempts = 0;
        }
        d._postOnboardingPromptsTimer = setTimeout(() => {
            this.runPostOnboardingPrompts();
        }, delay);
    }


    /**
     * Retries while a modal or inline edit blocks the view; what's new is the
     * only prompt left, so there is no ordering to arbitrate.
     */
    runPostOnboardingPrompts() {
        const d = this.dash;
        const maxWaitAttempts = 50;

        if (!this.canShowPostOnboardingPrompts()) {
            d._postOnboardingPromptsAttempts = (d._postOnboardingPromptsAttempts || 0) + 1;
            if (d._postOnboardingPromptsAttempts < maxWaitAttempts) {
                this.schedulePostOnboardingPrompts({ delay: 600 });
                return;
            }
            d._postOnboardingPromptsAttempts = 0;
            return;
        }
        d._postOnboardingPromptsAttempts = 0;

        this.maybeShowWhatsNew();
    }

    async loadDashboardTour() {
        if (typeof window.DashboardTutorial !== 'undefined') return true;
        try {
            await window.LazyScript.loadScriptOnce('js/dashboard-tutorial.js', 'dashboardTutorialModule',
                () => typeof window.DashboardTutorial !== 'undefined');
            return true;
        } catch {
            // A tour that cannot be fetched is not worth an error toast.
            return false;
        }
    }

    /** Config → Onboarding and the command palette: the tour, seen or not. */
    async openDashboardTour() {
        if (!(await this.loadDashboardTour())) return false;
        return window.DashboardTutorial?.open?.() === true;
    }


    maybeShowWhatsNew() {
        const d = this.dash;
        // Every demo visitor is new; release notes for a version they never
        // ran would be the first thing they read.
        if (window.DemoLock?.on) return;
        if (!this.canShowPostOnboardingPrompts() || !this.shouldShowWhatsNewPrompt()) return;
        this.showWhatsNewModal({ force: false });
    }


    showWhatsNewModal(options = {}) {
        const d = this.dash;
        if (typeof window.openWhatsNewModal !== 'function') {
            return;
        }
        const force = options.force === true;
        window.openWhatsNewModal({
            force,
            ifBlockingModalOpen: force ? undefined : () => d.isModalOpen(),
            onClose: () => {
                // The card that names the versions comes after the notes, not on them.
                window.DashboardUpdatedNotice?.scheduleAfterWhatsNew?.();
            },
        });
    }


    initializeOnboarding() {
        const d = this.dash;
        if (typeof window.QuickStart !== 'function') {
            d.onboardingStartedInSession = false;
            return;
        }
        const quickStart = new window.QuickStart(d);
        d.quickStart = quickStart;
        // Kept for compatibility: post-onboarding prompts and toolbar hints gate on
        // this flag so they don't overlap with first-run quick-start.
        d.onboardingStartedInSession = quickStart.shouldStart();
        quickStart.start();
        this.watchFirstStartQuiet();
    }

    /**
     * A fresh install's quiet (first-start.js) can end while the page is
     * open: a link of the reader's own, or the third day. What's new, which
     * gave up waiting, is asked for again then.
     */
    watchFirstStartQuiet() {
        if (!window.FirstStart || this._watchingQuiet) return;
        this._watchingQuiet = true;
        document.addEventListener(window.FirstStart.ENDED_EVENT, () => {
            if (window.MobileExperience?.shouldShowDiscoverabilityUi?.() === false) return;
            this.schedulePostOnboardingPrompts({ resetAttempts: true });
        });
        window.FirstStart.start();
    }


}

window.DashboardPromos = DashboardPromos;
