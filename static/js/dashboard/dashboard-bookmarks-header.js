/**
 * The Bookmarks view's band: Work through as its one button, the rest of
 * what Health's header offered and the view's own actions in one Collection
 * menu, and an ⓘ.
 *
 * Work through is Health's own walk (DashboardHealthFocus), handed the list as
 * this view shows it rather than as the Health view would: a thin stand-in for
 * the Health module answers getFilteredIssues from the view, and leaves the
 * Health view's address and drawing alone, since that view is not open.
 *
 * Loaded after the workbench, by ensureBookmarkRenderers.
 */
(function (global) {
    'use strict';
    if (typeof global.DashboardConfig !== 'function') return;

    Object.assign(global.DashboardConfig.prototype, {
        renderLibraryHeaderActions() {
            const esc = (v) => this.dash.escapeHtml(v);
            const t = (key, fallback) => this.t(key, fallback);
            const healthOn = this.dash.settings?.healthViewEnabled !== false;
            const help = esc(t('config.bmHelpTitle', 'How the Bookmarks view works'));
            const unchecked = this.uncheckedBookmarks?.().length || 0;
            const item = (attrs, label, key = '') => `<button type="button" role="menuitem" ${attrs}><span>${esc(label)}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}</button>`;
            const heading = (label) => `<div class="config-bm-header-menu-h" role="presentation">${esc(label)}</div>`;
            const look = healthOn ? [
                item('data-bm-open-health-modal', t('config.bmHealthModalTitle', 'Collection health'), 'h'),
                item('data-bm-rot-report', t('dashboard.healthRot', 'Rot report')),
            ] : [];
            // What the Health view's toolbar did to the whole collection, each
            // offered only while it has something to act on.
            const health = healthOn ? this._bmHealthModule : null;
            const count = (fn) => { try { return Number(fn()) || 0; } catch { return 0; } };
            const broken = health ? count(() => health.brokenCount()) : 0;
            const noPreview = health ? count(() => health.filterCount('missing-preview')) : 0;
            const dupes = health ? count(() => health.duplicateGroups().length) : 0;
            const checked = health ? count(() => health.checkedCount()) : 0;
            // Looking for tags, for the bookmarks that have none or for all of
            // them: the round the Tag suggestions tab starts, from here too.
            const untaggedCount = this.tagSearchCounts?.().untagged || 0;
            const organise = [
                item('data-bm-open-structure', t('config.bmStructureButton', 'Pages & categories'), '⇧P'),
                item('data-bm-checkup', `${t('checkup.title', 'Checkup')}…`),
                untaggedCount ? item('data-bm-header-action="tags-untagged"', `${t('config.bmFindTagsUntagged', 'Find tags for bookmarks without tags')}…`, String(untaggedCount)) : '',
                item('data-bm-header-action="tags-all"', `${t('config.bmFindTagsAll', 'Find tags for all bookmarks')}…`),
                dupes ? item('data-bm-header-action="merge"', `${t('dashboard.mergeDuplicateGroup', 'Merge duplicate group')}…`, String(dupes)) : '',
                unchecked ? item('data-bm-header-action="checking"', `${t('config.bmCheckingTitle', 'Turn on checking')}…`, String(unchecked)) : '',
            ];
            const checks = health ? [
                item('data-bm-header-action="retest"', t('dashboard.healthRetest', 'Retest all')),
                broken ? item('data-bm-header-action="open-broken"', `${t('dashboard.openBrokenLinks', 'Open broken links')}…`, String(broken)) : '',
                noPreview ? item('data-bm-header-action="fetch-previews"', `${t('dashboard.healthFetchPreviews', 'Fetch previews')}…`, String(noPreview)) : '',
                checked ? item('data-bm-header-action="check-off"', `${t('dashboard.healthCheckOff', 'Checking off')}…`) : '',
            ] : [];
            const rest = [
                item('data-bm-export', t('config.bmExportCsv', 'Export CSV')),
                healthOn ? item('data-bm-header-action="refresh"', t('config.bmKeyRefreshReport', 'refresh report').replace(/^./, (c) => c.toUpperCase()), '⇧R') : '',
                healthOn ? item('data-bm-header-action="settings"', t('config.bmHealthSettings', 'Health settings')) : '',
            ];
            // Work through is what the view is worked with; the rest is looked
            // at now and then, so it waits in one menu rather than a row of
            // equal buttons.
            return `
                <button type="button" class="lvs-action" id="config-bm-add" data-bm-add-bookmark>${esc(t('config.addBookmark', 'Add bookmark'))}</button>
                ${healthOn ? `<button type="button" class="lvs-action lvs-action--primary" data-bm-work-through
                        title="${esc(t('config.bmWorkThroughHint', 'Go through this list one bookmark at a time'))}">${esc(t('dashboard.healthFocus', 'Work through'))}<kbd>u</kbd></button>` : ''}
                <span class="config-bm-header-more">
                    <button type="button" class="lvs-action" data-bm-header-more aria-haspopup="menu" aria-expanded="false">${esc(t('config.bmCollectionMenu', 'Collection'))} <span aria-hidden="true">▾</span></button>
                    <div class="config-structure-menu config-bm-header-menu" role="menu" data-bm-header-menu hidden>
                        ${look.length ? heading(t('config.bmMenuLookAt', 'Look at')) + look.join('') + '<hr>' : ''}
                        ${heading(t('config.bmMenuOrganise', 'Organise'))}${organise.join('')}<hr>
                        ${checks.length ? heading(t('config.bmMenuChecks', 'Checks')) + checks.join('') + '<hr>' : ''}
                        ${rest.join('')}
                    </div>
                </span>
                <button type="button" class="lvs-action" data-bm-tour ${global.ViewTours?.attrs(global.DashboardConfig.LIBRARY_TOUR_TIP_ID) || ''}
                        title="${esc(t('config.bmTourHint', 'A tour of the Bookmarks view'))}">${esc(t('dashboard.inboxTour', 'Tour'))}</button>
                <button type="button" class="lvs-action view-help-btn" data-bm-help aria-haspopup="dialog" title="${help}" aria-label="${help}">ℹ</button>`;
        },

        /**
         * The tour's script, fetched on demand: a reader who has done the tour
         * never pays for it again. Named in two places, like the inbox tour's.
         */
        async loadLibraryTour() {
            if (typeof global.BookmarksTutorial !== 'undefined') return true;
            try {
                await global.LazyScript.loadScriptOnce('js/bookmarks-tutorial.js', 'bookmarksTutorialModule',
                    () => typeof global.BookmarksTutorial !== 'undefined');
                return true;
            } catch {
                // A tour that cannot be fetched is not worth an error toast.
                return false;
            }
        },

        /** The Tour button, and Config's replay: seen or not. */
        async openLibraryTour() {
            if (!(await this.loadLibraryTour())) return;
            global.BookmarksTutorial?.open?.();
        },

        /** Clicks in the band; true when one was taken. */
        handleLibraryHeaderClick(e) {
            const on = (sel) => e.target.closest(sel);
            if (on('[data-bm-header-menu] [role="menuitem"]')) this.closeLibraryHeaderMenu();
            if (on('[data-bm-add-bookmark]')) this.openAddBookmarkModal();
            else if (on('[data-bm-work-through]')) this.startLibraryWorkThrough();
            else if (on('[data-bm-rot-report]')) this._bmHealthModule?.showRotReport?.();
            else if (on('[data-bm-export]')) this.bulkExportCsv?.(this.visibleBookmarks());
            else if (on('[data-bm-help]')) this.showLibraryExplainer();
            else if (on('[data-bm-checkup]')) void window.Checkup?.open?.();
            else if (on('[data-bm-tour]')) void this.openLibraryTour();
            else if (on('[data-bm-header-more]')) {
                const button = on('[data-bm-header-more]');
                const menu = button.parentElement?.querySelector('[data-bm-header-menu]');
                if (menu?.hidden) this.openLibraryHeaderMenu(button, menu);
                else this.closeLibraryHeaderMenu();
            } else if (on('[data-bm-header-action]')) {
                const action = on('[data-bm-header-action]').getAttribute('data-bm-header-action');
                if (action === 'refresh') void this.refreshBmHealth?.({ refresh: true });
                else if (action === 'checking') this.openCheckingModal?.();
                else if (action === 'settings') void this._bmHealthModule?.openStatusHealthSettings?.();
                else if (action === 'tags-untagged') void this.runTagSearch('untagged');
                else if (action === 'tags-all') void this.runTagSearch('all');
                else void this.runLibraryCollectionAction(action);
            } else {
                return false;
            }
            return true;
        },

        /**
         * The collection-wide tools the Health view's toolbar carried, run by
         * Health's own methods. Each reloads the report, and the view hears of
         * it (onReportLoaded); what they change on the bookmarks themselves
         * is read back here.
         */
        async runLibraryCollectionAction(action) {
            const health = this._bmHealthModule;
            if (!health) return;
            if (action === 'merge') {
                const groups = (health.duplicateGroups() || []).filter((g) => (g?.bookmarks || []).length > 1);
                // One group is merged at once; more, and the list shows them,
                // each with its own Merge in the side panel's ⋯.
                if (groups.length > 1) {
                    if (this.bmCleanupFilter !== 'duplicate') this.toggleRailFilter('cleanup', 'duplicate');
                    return;
                }
                // The menu counts groups as the report has them; one that a
                // merge elsewhere left with a single bookmark is not a duplicate.
                if (!groups.length) {
                    this.notify(this.t('config.bmNoDuplicates', 'No duplicates left to merge.'), 'info');
                    return;
                }
                if (groups.length === 1) await health.mergeDuplicateGroup(groups[0]);
            } else if (action === 'retest') {
                await health.retestAll();
            } else if (action === 'open-broken') {
                await health.openBrokenLinks();
            } else if (action === 'fetch-previews') {
                await health.fetchMissingPreviews();
            } else if (action === 'check-off') {
                await health.disableAllChecking();
            } else {
                return;
            }
            await this.dash.loadAllBookmarks?.();
            this.invalidateVisibleBookmarks?.();
            this.repaintBookmarksList?.();
        },

        /** Open until a pick, Escape or a click anywhere else. */
        openLibraryHeaderMenu(button, menu) {
            this.closeLibraryHeaderMenu();
            // Drawn afresh on each opening: its counts are the report's now,
            // not the one the band was drawn with.
            const fresh = document.createElement('div');
            fresh.innerHTML = this.renderLibraryHeaderActions();
            const items = fresh.querySelector('[data-bm-header-menu]');
            if (items) menu.innerHTML = items.innerHTML;
            menu.hidden = false;
            button.setAttribute('aria-expanded', 'true');
            const menuItems = () => [...menu.querySelectorAll('[role="menuitem"]')];
            const away = (e) => {
                if (e.type === 'keydown') {
                    if (!menu.isConnected) {
                        this.closeLibraryHeaderMenu();
                        return;
                    }
                    // A letter is a key of the view (h, u): it opens something
                    // else, so the menu goes and the key goes through.
                    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                        this.closeLibraryHeaderMenu();
                        return;
                    }
                    // Up and down walk the items, Home and End jump, as a menu
                    // does: role="menu" promises it, and Tab took every item
                    // one by one.
                    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                        const list = menuItems();
                        if (!list.length) return;
                        const last = list.length - 1;
                        const i = list.indexOf(document.activeElement);
                        const next = e.key === 'Home' ? 0
                            : e.key === 'End' ? last
                                : e.key === 'ArrowDown' ? (i >= last ? 0 : i + 1)
                                    : (i <= 0 ? last : i - 1);
                        e.preventDefault();
                        e.stopImmediatePropagation();
                        list[next].focus({ preventScroll: true });
                        return;
                    }
                    if (e.key !== 'Escape') return;
                    // Escape is the menu's alone while it is open.
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    this.closeLibraryHeaderMenu();
                    button.focus();
                } else if (!e.target.closest?.('.config-bm-header-more')) {
                    this.closeLibraryHeaderMenu();
                }
            };
            document.addEventListener('pointerdown', away, true);
            window.addEventListener('keydown', away, true);
            this._libHeaderMenuAway = away;
            // The first item takes the focus, so the keys above have a place
            // to start from.
            menuItems()[0]?.focus({ preventScroll: true });
        },

        closeLibraryHeaderMenu() {
            document.querySelectorAll('[data-bm-header-menu]').forEach((m) => { m.hidden = true; });
            document.querySelectorAll('[data-bm-header-more]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
            if (this._libHeaderMenuAway) {
                document.removeEventListener('pointerdown', this._libHeaderMenuAway, true);
                window.removeEventListener('keydown', this._libHeaderMenuAway, true);
                this._libHeaderMenuAway = null;
            }
        },

        /** Health's walk over the list as this view shows it. */
        startLibraryWorkThrough() {
            const issues = () => this.visibleBookmarks().map((b) => this.bmHealthIssue(b)).filter(Boolean);
            if (!issues().length) {
                this.notify(this.t('config.bmWorkThroughEmpty', 'Nothing in this list to work through.'), 'info');
                return;
            }
            // First the pile, then the cards: a walk that opened straight onto
            // a bookmark never said what it was for.
            this.libraryFocus(issues)?.openChooser();
        },

        /**
         * The dashboard's daily review, walked here: the notice's queue on
         * Health's card, over this view.
         */
        startLibraryReviewSession({ limit } = {}) {
            const issues = () => this.visibleBookmarks().map((b) => this.bmHealthIssue(b)).filter(Boolean);
            return Boolean(this.libraryFocus(issues)?.openSession({ limit }));
        },

        /**
         * Health's walk (DashboardHealthFocus) over a thin stand-in for the
         * Health module: it answers getFilteredIssues from this view, and has
         * no view of its own to redraw or re-address.
         */
        libraryFocus(issues) {
            const health = this._bmHealthModule;
            const Focus = global.DashboardHealthFocus;
            if (!health || typeof Focus !== 'function') return null;
            const view = Object.create(health);
            // One report, the real module's: a refresh from the walk (after a
            // saved preview, say) must reach the list behind it, not settle
            // on the stand-in.
            Object.defineProperty(view, 'report', {
                get: () => health.report,
                set: (value) => { health.report = value; },
            });
            view.getFilteredIssues = issues;
            view.syncUrlState = () => {};
            view.render = () => {};
            view.closeDrawer = () => {};
            view.applyFilter = () => {};
            this._libFocus = new Focus(view);
            // Registered with the module, so a report reload remaps its queue.
            health._extraFocus = this._libFocus;
            return this._libFocus;
        },

        /** ⓘ: what the view is and how it is worked. */
        showLibraryExplainer() {
            if (typeof global.AppModal?.show !== 'function') return;
            const esc = (v) => this.dash.escapeHtml(v);
            const t = (key, fallback) => this.t(`config.${key}`, fallback);
            const row = (title, body) => `<div class="view-explain-row"><h4>${esc(title)}</h4><p>${esc(body)}</p></div>`;
            global.AppModal.show({
                title: t('bmHelpTitle', 'How the Bookmarks view works'),
                htmlMessage: `<div class="view-explain">
                    ${row(t('bmHelpListTitle', 'The list'), t('bmHelpList', 'Every bookmark, filtered from the rail on the left, grouped and sorted from the toolbar. Its colour is its state: red broken, amber worth a look, blue monitored, green checked and healthy, dashed grey not checked at all. The number at the end is its score.'))}
                    ${row(t('bmHelpPanelTitle', 'The side panel'), t('bmHelpPanel', 'Click a row to open it. Details is the bookmark itself, Health is its checks and score, Usage is how it is used. Switch with 1, 2 and 3 or [ and ].'))}
                    ${row(t('bmHelpKeysTitle', 'Keys'), t('bmHelpKeys', 'j and k move, x ticks, e edits, p re-checks, s shows the score, c the checking, f works through the list, h opens Collection health, Shift+P and Shift+C pages and categories, Shift+R refreshes the report.'))}
                    ${row(t('bmHelpWorkTitle', 'Work through'), t('bmHelpWork', 'Goes through the list as it is filtered, one bookmark at a time, with the actions for each at hand.'))}
                </div>`,
                confirmText: this.t('dashboard.healthExplainClose', 'Got it'),
                showCancel: false,
                modalClass: 'view-explain-modal',
                modalMaxWidth: 'min(34rem, calc(100vw - 2.5rem))',
            });
        },
    });

    global.DashboardBookmarksHeaderReady = true;
}(typeof window !== 'undefined' ? window : globalThis));
