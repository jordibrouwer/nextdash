/*
 * The query someone arrived with, taken before anything can overwrite it.
 *
 * Restoring the bookmarks view replaces the hash with the page number, and that
 * happens during bootstrap -- so a search arrived at from the address bar is
 * gone by the time the router runs. Read once here, acted on once the shell is
 * up.
 */
(function captureBootSearch() {
    try {
        const hash = window.location.hash.substring(1);
        if (hash === 'search' || hash.startsWith('search?')) {
            const params = new URLSearchParams(hash.slice('search'.length).replace(/^\?/, ''));
            // web= is the address-bar web search (opensearch-web.xml); q= the
            // bookmark search. Typing into the address bar is the explicit act.
            window.__nextdashBootSearchWeb = params.has('web');
            window.__nextdashBootSearch = params.get('web') || params.get('q') || '';
        }
        // A Service popover address is rewritten away by the page restore too.
        if (hash === 'service' || hash.startsWith('service?')) {
            window.__nextdashBootService = window.location.hash;
        }
    } catch (_error) {
        // An address that cannot be parsed is not a search.
    }
})();

// Dashboard JavaScript

// Animation timing constants — adjust here to change the overall animation tempo.
function dashFetch(url, init) {
    return typeof nextDashFetch === 'function' ? nextDashFetch(url, init) : fetch(url, init);
}

const ANIM = Object.freeze({
    BOOKMARK_STAGGER_STEP:  10,   // ms added per bookmark index during enter animation
    CATEGORY_STAGGER_STEP:  16,   // ms added per category index during enter animation
    BOOKMARK_ENTER_BASE:   140,   // ms base delay before first bookmark enter animation clears
    CATEGORY_ENTER_BASE:   150,   // ms base delay before first category enter animation clears
    PAGE_TRANSITION:       250,   // ms page-transition CSS class lifetime
    BOOKMARK_MOVE_IN:      180,   // ms bookmark-move-in animation duration after reorder
    BOOKMARK_MOVE_OUT:     320,   // ms bookmark-move-out animation, must match dashboard.css
    STALE_FLASH:          2200,   // ms stale-bookmark highlight flash duration
});

/**
 * Does the viewer want motion suppressed?
 *
 * reduced-motion.css already collapses the animations themselves, but code that
 * *waits* the animation's length has to ask, or a reduced-motion user pays the
 * full delay for something they never see.
 */
function prefersReducedMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}


const _sessionTags = new Set();

class Dashboard {
    /** The views that rise in on arrival; see playViewEntrance. */
    static ENTRANCE_VIEWS = new Set(['tags', 'library', 'inbox', 'docker', 'glances']);

    /** Kept in step with --enter-scale in list-view-shell.css. */
    static ENTRANCE_SCALE = { slow: 1, normal: 0.5, fast: 0.25 };

    constructor() {
        this.bookmarks = [];
        this._bookmarksReady = false;
        /** All pages — search / global shortcuts; not for getRecentBookmarks (page-local recent UX). */
        this.allBookmarks = [];
        // Bookmarks kept on the hidden unsorted page, held apart so the
        // dashboard's own surfaces cannot see them (see loadAllBookmarks).
        this.unsortedBookmarks = [];
        this.finders = [];
        this.categories = [];
        this.collapsedCategories = {};
        this.pages = [];
        this.currentPageId = 'default';
        // Id of a just-created category that must stay on screen even though it
        // is empty and "hide empty categories" is on. Cleared when the page
        // changes; see buildCategoryColumnBlocks.
        this.pinnedEmptyCategoryId = null;
        this.settings = {
            currentPage: 'default',
            theme: 'tarnished-brass-dark',
            openInNewTab: true,
            openLinksNewTabMobile: false,
            restScreenEnabled: false, // on once the settings say so
            restScreenMinutes: 5,
            hideToastsMobile: true,
            hideCornerCardsMobile: true,
            mobileHome: 'search',
            showFeedWatchIcon: true,
            feedWatchOpenOnReturn: false,
            feedStatsEnabled: true,
            feedStatsKeepDays: 90,
            showGridKeyLegend: true,
            showModeStrip: true,
            shortcutsModifierOnly: false,
            columnsPerRow: 3,
            fontSize: 'm',
            showTitle: true,
            showDate: true,
            showTime: true,
            timeFormat: '24h',
            showConfigButton: true,
            showRecentButton: false,

            showCheatSheetButton: false,
            showEditModeButton: true,
            showThemeStudioButton: true,
            showHomeBar: true,
            quickLaunchButton: true,
            quickLaunchGesture: true,
            quickLaunchTurns: 1.5,
            quickLaunchSource: 'mix',
            quickLaunchCount: 8,
            quickLaunchAutoClose: 5,
            quickLaunchHidden: [],
            quickLaunchAdded: [],
            showCollapseAllButton: false,
            showAddBookmarkButton: true,
            showStatus: true,
            colorizeStatus: true,
            showPing: false,
            statusOfflineRetries: 3,
            statusOfflineRetryDelayMs: 450,
            statusRecheckIntervalMinutes: 5,
            globalShortcuts: true,
            hyprMode: false,
            enableCustomFavicon: false,
            customFaviconPath: '',
            themeIconStyling: {},
            language: 'en',
            interleaveMode: false,
            showPageTabs: true,
            enableFuzzySuggestions: false,
            fuzzySuggestionsStartWith: false,
            keepSearchOpenWhenEmpty: false,
            showIcons: true,
            showLinkPreviewCards: true,
            linkPreviewMode: 'hover',
            linkPreviewParts: null,
            linkPreviewHoverDelayMs: 400,
            showSiteNews: true,
            categorySortModesMigrated: true,
            layoutPreset: 'masonry',
            densityMode: 'auto',
            categorySpacing: 'theme',
            columnSpacing: 'theme',
            sideMargin: 'balanced',
            packedColumns: true,
            defaultCategorySpread: false,
            categorySpreadResetScope: 'page',
            backgroundType: 'none',
            backgroundOpacity: 1,
            fontWeight: 'normal',
            fontPreset: 'source-code-pro',
            autoDarkMode: true,
            showSmartRecentCollection: false,
            showSmartTodayCollection: true,
            showSmartStaleCollection: false,
            showSmartMostUsedCollection: false,
            smartTodayLimit: 8,
            smartRecentLimit: 50,
            smartStaleLimit: 50,
            smartMostUsedLimit: 25,
            categoryItemLimit: 15,
            smartTodayWorkKeywords: 'calendar,mail,gmail,outlook,notion,docs,drive,github,gitlab,jira,slack,teams',
            smartTodayEveningKeywords: 'youtube,spotify,netflix,reddit',
            smartTodayWeekendKeywords: 'news,weather,maps',
            smartTodayPageIds: [],
            smartRecentPageIds: [],
            smartStalePageIds: [],
            smartMostUsedPageIds: [],
            // Collections drawn two columns wide, by id; absent is one column.
            collectionColumns: {},
            dateFormat: 'short-slash',
            showWeatherWithDate: true,
            weatherSource: 'manual',
            weatherMorePlaces: '',
            weatherLocation: '',
            weatherUnit: 'celsius',
            notesProcessing: 'server',
            weatherRefreshMinutes: 30,
            shortcutDisplay: 'always',
            showPinIcon: false,
            showNoteIcon: true
        };
        // Ensure any active preview is removed when navigating away; warn if inline edit is active
        window.addEventListener('beforeunload', (e) => {
            try { this.dismissBookmarkPreviewInteractions(); } catch (_e) {}
            if (this.inlineEditingBookmarkIndex !== null) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
        window.addEventListener('pagehide', (event) => {
            this.flushPendingDashboardSavesOnExit();
            if (event.persisted) {
                return;
            }
            this.teardownDashboardTimers();
            this.keyboardNavigation?.cleanup?.();
            this.swipeNavigation?.cleanup?.();
            window.DashboardTagCloud?.destroy?.();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                void this.flushPendingDashboardSaves();
                return;
            }
            this.renderDateWeatherLine();
            this.updateHealthBadge();
            void this.docker?.updateNavBadge?.();
            this.inbox?.restoreViewIfNeeded?.();
            this.maybeRefreshAfterConfigReturn();
        });
        this.searchComponent = null;
        this.statusMonitor = null;
        this.statusMonitorInitialized = false;
        this.keyboardNavigation = null;
        this.swipeNavigation = null;
        this.categoryReorderInstances = [];
        this._categoryListsCache = null;
        this._tagFilters = [];
        this._pendingCategoryOrderFromDrop = null;
        this._pendingCategorySave = null;
        this._categoryOrderSaveInFlight = null;
        this.pendingReorderSave = null;
        this.pendingReorderSnapshot = null;
        this._bookmarkOrderSaveInFlight = null;
        this.pendingPreviewSave = null;
        this._movePopoverCleanup = null;
        this._deletePopoverCleanup = null;
        this.notificationTimeout = null;
        this.structureSyncEventKey = 'nextdash:config-structure-sync';
        this.settingsSyncEventKey = 'nextdash:config-settings-sync';
        this.pendingStructureSyncKey = 'nextdash:pending-dashboard-structure-sync';
        this.pendingSettingsSyncKey = 'nextdash:pending-dashboard-settings-sync';
        this.tabId = `dash-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        this.lastSyncToastAt = 0;
        this.lastAppliedStructureSyncAt = 0;
        this.lastAppliedSettingsSyncAt = 0;
        this._configRefreshReady = false;
        /** Once true, bare `#config` hash opens Overview instead of restoring Shift+H/I location. */
        this._configInitialHashRouted = false;
        this._configReturnRefreshInFlight = false;
        this._pageBookmarksLoadId = 0;
        /** @type {Map<number, { bookmarks: object[], categories: object[], cachedAt: number }>} */
        this._pageDataCache = new Map();
        this._pagePrefetchInFlight = new Set();
        this.language = new ConfigLanguage();
        this.data = new DashboardData(this);
        this.configSync = new DashboardConfigSync(this);
        this.pageNav = new DashboardPageNav(this);
        this.tagFilter = new DashboardTagFilter(this);
        this.multiSelect = new DashboardMultiSelect(this);
        // Narrowing the page you are on, as opposed to searching everything.
        this.gridFilter = typeof DashboardGridFilter === 'function'
            ? new DashboardGridFilter(this)
            : null;
        this.structureCreate = new DashboardStructureCreate(this);
        this.categoryAdd = new DashboardCategoryAdd(this);
        this.categoryMenu = new DashboardCategoryMenu(this);
        this.editMode = typeof DashboardEditMode === 'function' ? new DashboardEditMode(this) : null;
        this.inlineEdit = typeof window.createDashboardInlineEditLoader === 'function'
            ? window.createDashboardInlineEditLoader(this)
            : new DashboardInlineEdit(this);
        this.toolbar = new DashboardToolbar(this);
        this.smartCollections = new DashboardSmartCollections(this);
        this.feedWatch = typeof DashboardFeedWatch === 'function' ? new DashboardFeedWatch(this) : null;
        this.netBadges = typeof DashboardNetBadges === 'function' ? new DashboardNetBadges(this) : null;
        this.reminders = typeof DashboardReminders === 'function' ? new DashboardReminders(this) : null;
        this.related = typeof DashboardRelated === 'function' ? new DashboardRelated(this) : null;
        this.bookmarkRows = new DashboardBookmarkRows(this);
        this.renderCore = new DashboardRenderCore(this);
        this.renderIncremental = new DashboardRenderIncremental(this);
        this.notifications = new DashboardNotifications(this);
        this.visual = new DashboardVisual(this);
        this.dateWeather = new DashboardDateWeather(this);
        this.preview = new DashboardPreview(this);
        this.recent = new DashboardRecent(this);
        this.promos = new DashboardPromos(this);
        this.uiHelpers = new DashboardUiHelpers(this);
        this.contextMenu = typeof window.createDashboardContextMenuLoader === 'function'
            ? window.createDashboardContextMenuLoader(this)
            : new DashboardContextMenu(this);
        this.setup = new DashboardSetup(this);
        this.persistence = new DashboardPersistence(this);
        this.inbox = typeof window.createDashboardInboxLoader === 'function'
            ? window.createDashboardInboxLoader(this)
            : new DashboardInbox(this);
        this.health = typeof window.createDashboardHealthLoader === 'function'
            ? window.createDashboardHealthLoader(this)
            : (typeof DashboardHealth === 'function' ? new DashboardHealth(this) : null);
        this.docker = typeof window.createDashboardDockerLoader === 'function'
            ? window.createDashboardDockerLoader(this)
            : null;
        // Whether page 0 exists and how the machine is: small, always there.
        this.glancesStatus = typeof window.DashboardGlancesStatus === 'function'
            ? new window.DashboardGlancesStatus(this)
            : null;
        this.glances = typeof window.createDashboardGlancesLoader === 'function'
            ? window.createDashboardGlancesLoader(this)
            : null;
        this.tagView = typeof window.createDashboardTagViewLoader === 'function'
            ? window.createDashboardTagViewLoader(this)
            : null;
        // One screen per service (#service); the page itself loads on first open.
        this.service = typeof window.createDashboardServiceLoader === 'function'
            ? window.createDashboardServiceLoader(this)
            : null;
        // Config is loaded on first open (dashboard-config-loader.js); the stub
        // answers the shell's pre-open calls so this stays a plain assignment.
        this.config = typeof window.createDashboardConfigLoader === 'function'
            ? window.createDashboardConfigLoader(this)
            : null;
        this.pasteChoice = new DashboardPasteChoice(this);
        this.linkDrop = new DashboardLinkDrop(this);
        this.activeView = 'bookmarks';
        document.body?.setAttribute('data-active-view', 'bookmarks');
        this.weatherService = typeof window.WeatherService === 'function' ? new window.WeatherService() : null;
        this.weatherRefreshTimer = null;
        this.dateTimeRefreshTimer = null;
        this.weatherData = null;
        this.weatherLastError = null;
        this.inlineEditingBookmarkIndex = null;
        this.onboardingStartedInSession = false;
        this._postOnboardingPromptsTimer = null;
        this._postOnboardingPromptsAttempts = 0;
        this._postOnboardingWhatsNewAbortAttempts = 0;
        this.init();
    }
    
    createNoteBadgeSvg() {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.innerHTML = `
            <path d="M7.5 4.75h7l3.75 3.75V19A1.25 1.25 0 0 1 17 20.25H7A1.25 1.25 0 0 1 5.75 19V6A1.25 1.25 0 0 1 7 4.75Z"></path>
            <path d="M14.5 4.75V8.5h3.75"></path>
            <path d="M8.75 11h6.5"></path>
            <path d="M8.75 14h5.25"></path>
        `;
        return svg;
    }


    isCoarsePointer() {
        return window.matchMedia('(hover: none) and (pointer: coarse)').matches
            || window.matchMedia('(max-width: 768px)').matches;
    }

    async init() {
        try {
            await this.loadData();
            this.applyVisualSettings();
            this.initializeAutoDarkMode();
            this.visual.setupThemeIconStylingListener?.();
            this.loadCollapsedStates();
            await this.language.init(this.settings.language);
            // Expose instance before mobile / i18n helpers (refresh runs before status monitor).
            window.dashboardInstance = this;
            window.MobileExperience?.initDashboard?.();
            this.setupDOM();
            this.initializeSearchComponent();
            this.initializeStatusMonitor();
            this.initializeKeyboardNavigation();
            this.initializeSwipeNavigation();
            this.initializeHyprMode();
            this.renderPageNavigation();
            void (this.inbox.syncWithSettings?.() ?? this.inbox.loadItems?.()).then(() => {
                this.pageNav?.updateInboxTabBadge?.();
            });
            this.renderDashboard({ animate: true });
            // Watched news arrives after the first paint on purpose: it is a small
            // count on a row, and not worth holding the grid for.
            void this.feedWatch?.load().then(() => this.feedWatch.start());
            // After the grid exists, not during loadData(). A deep link resolves
            // against the DOM — a category element, a bookmark row — so running
            // it before the first render could only ever fail, and did: it
            // reported the category as deleted while it was on screen.
            void this.consumeDashboardDeepLink();
            this.setupPageShortcuts();
            this.setupReorderUndoShortcut();
            this.setupPasteToQuickAdd();
            this.linkDrop.bind();
            this.inbox.setupEscapeShortcut();
            this.docker?.setupEscapeShortcut();
            this.glances?.setupEscapeShortcut();
            this.glancesStatus?.start();
            this.config?.setupEscapeShortcut();
            void this.docker?.renderNavButton?.();
            if (typeof QuickAddWidget === 'function') {
                this.quickAddWidget = new QuickAddWidget(this);
            }
            this.setupToolbarActions();
            window.DashboardTagCloud?.init?.();
            this.refreshAddBookmarkToolbarLabel();
            this.setupHeaderEnhancements();
            this.setupConfigStructureReloadListener();
            this.setupConfigReturnRefreshListener();
            this.setupDataRevisionListener();
            this.setupExtensionBookmarkSavedListener();

            this.analytics = new BookmarkAnalytics();
            this.setupBookmarkTracking();
            // Once, per tab: which page this load landed on. Without a session
            // id nothing later — an open, a search — can be related back to it.
            window.nextdashTrackSession?.(this.currentPageId);

            /*
             * Back and Forward.
             *
             * A popstate that changes the hash fires hashchange too, so the
             * same address would be routed twice for one press. Routing has to
             * happen inside the restore guard -- every view opener writes its
             * own URL when it settles, and an unguarded write pushes a fresh
             * entry, which is Back walking in place -- so popstate takes the
             * route and hands hashchange a claim to skip.
             *
             * Skipping matters beyond tidiness: requestPageNavigation awaits
             * confirmInlineEditBeforeNavigation() before it changes the view,
             * so a second run would ask a second time and show two discard
             * dialogs for one press.
             *
             * The claim is keyed on the address rather than on a bare flag, so
             * it cannot swallow an unrelated hashchange, and it is cleared on a
             * timer in case a popstate arrives without the hashchange it was
             * waiting for (the hash did not change, only the query string).
             */
            this._routeClaim = null;
            const claimRoute = () => {
                this._routeClaim = `${window.location.pathname}${window.location.search}${window.location.hash}`;
                const claimed = this._routeClaim;
                setTimeout(() => {
                    if (this._routeClaim === claimed) this._routeClaim = null;
                }, 0);
            };
            window.addEventListener('hashchange', () => {
                const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
                if (this._routeClaim === here) {
                    this._routeClaim = null;
                    return;
                }
                void this.routeFromHash();
            });
            window.addEventListener('popstate', (event) => {
                /*
                 * Only a landing on an entry this app pushed is Back or
                 * Forward. A bare `location.hash = '#1'` fires popstate with
                 * the same shape, and treating that as a navigation let a
                 * stale numeric hash pull the user out of the inbox -- which
                 * is exactly what the digit branch exists to prevent.
                 */
                if (!window.DashboardHistory?.isOwnEntry?.(event.state)) return;
                claimRoute();
                // The Service popover closes on Back, and swallows the route its own close caused.
                if (this.service?.handleRoute?.(window.location.hash.substring(1))) return;
                void window.DashboardHistory.runRestore(() => this.routeFromHash());
            });

            this._configRefreshReady = true;
            await this.reconcilePendingConfigSyncAfterLoad();
            void window.nextdashRefreshUpdateStatus?.(false);

            // Hash routing for config/inbox/health is applied at the end of init:
            // during bootstrap loadData() the fragment can still be empty even when
            // the navigation target is /#config, so a stored Shift+H/I location must
            // be applied here once the shell (and lazy config module) are ready.
            const bootHash = window.location.hash.substring(1);
            /*
             * A search arrived at from outside is always a fresh page.
             *
             * hashchange fires on a change, never on the way in -- and the
             * address bar, a shared link and a bookmarked query are all
             * arrivals. Read from the copy taken at load rather than from the
             * address bar: restoring the bookmarks view rewrites the hash to
             * the page number long before this runs, so by now the query is
             * gone. Acted on here because only now are the bookmarks loaded and
             * the palette has something to search.
             */
            if (window.__nextdashBootSearch !== undefined) {
                const query = window.__nextdashBootSearch;
                const web = window.__nextdashBootSearchWeb === true;
                delete window.__nextdashBootSearch;
                delete window.__nextdashBootSearchWeb;
                // search.js is its own lazy bundle (see search-loader.js) --
                // this.searchComponent is only guaranteed to exist once it has
                // loaded and initializeSearchComponent() has run. Reaching here
                // before that finished used to drop the query silently: the
                // optional chain no-opped, and there was nothing left to retry
                // once the bundle did arrive, since the query above was already
                // deleted. SearchLoader.ensureReady() is the same load-then-wire
                // pairing loadThenOpen() uses for a keypress that beats the
                // bundle; resolving with undefined (no search in this build,
                // or bundling off with the component already built) falls back
                // to whatever this.searchComponent already is.
                if (window.SearchLoader) {
                    void window.SearchLoader.ensureReady().then((search) => {
                        (search || this.searchComponent)?.openSearchWithQuery?.(query, { web });
                    });
                } else {
                    this.searchComponent?.openSearchWithQuery?.(query, { web });
                }
            }
            /*
             * The other two views the comment above names.
             *
             * loadData() opens them from the hash, but that runs before init()
             * renders the grid — so an arrival on #health raced its own
             * dashboard: sometimes the view stood, sometimes the grid painted
             * over it, and sometimes the layout stayed while activeView fell
             * back to bookmarks. That third state is the worst of the three,
             * because render() begins with `if (!this.isActiveView()) return`
             * — the view was on screen and could no longer redraw, so changing
             * the filter left the explanation above the list describing the
             * filter before it.
             *
             * Opening here instead puts them where config already was: after
             * the grid, where there is nothing left to paint over them. The
             * guard is the same one the hashchange route uses, so a view
             * loadData did manage to open is not opened twice.
             */
            if (bootHash === 'inbox' && this.activeView !== 'inbox' && this.inbox?.isEnabled?.()) {
                await this.inbox.openInboxView();
            } else if (bootHash === 'health' || bootHash.startsWith('health/')) {
                // The Health view's old address: the Bookmarks view, on its filter.
                await this.health.openHealthView();
            } else if ((bootHash === 'docker' || bootHash.startsWith('docker/') || bootHash.startsWith('docker?'))
                && this.activeView !== 'docker') {
                // A malformed escape in a pasted address throws; inside init
                // that replaced the whole dashboard with the fatal-error page.
                let select = null;
                if (bootHash.startsWith('docker/')) {
                    const raw = bootHash.slice('docker/'.length);
                    try {
                        select = decodeURIComponent(raw);
                    } catch {
                        select = raw;
                    }
                }
                const filter = bootHash.startsWith('docker?')
                    ? new URLSearchParams(bootHash.slice('docker?'.length)).get('filter')
                    : null;
                await this.docker?.openDockerView?.({ select, filter });
            } else if ((bootHash === 'glances' || bootHash.startsWith('glances/') || bootHash.startsWith('glances?'))
                && this.activeView !== 'glances') {
                await this.glances?.openGlancesView?.({ hash: `#${bootHash}` });
            } else if ((bootHash === 'bookmarks' || bootHash.startsWith('bookmarks/') || bootHash.startsWith('bookmarks?'))
                && this.activeView !== 'library' && this.config?.isEnabled?.()) {
                await this.config.openLibraryView();
            } else if (bootHash === 'unsorted') {
                // The Inbox's Kept tab's old address: Bookmarks → Unsorted now.
                await this.openUnsortedBookmarks({ replace: true });
            } else if (window.__nextdashBootService || bootHash === 'service' || bootHash.startsWith('service?')) {
                const raw = String(window.__nextdashBootService || window.location.hash).replace(/^#service\??/, '');
                delete window.__nextdashBootService;
                const q = new URLSearchParams(raw);
                // fromHash: the address was rewritten by the restore, so put it back first.
                const ref = { url: q.get('url') || '', page: Number(q.get('page')) || 0, container: q.get('container') || '', host: q.get('host') || '' };
                const q2 = new URLSearchParams();
                if (ref.url) { q2.set('url', ref.url); if (ref.page) q2.set('page', String(ref.page)); } else if (ref.container) { q2.set('container', ref.container); if (ref.host) q2.set('host', ref.host); }
                history.replaceState(history.state, '', `${window.location.pathname}${window.location.search}#service?${q2.toString()}`);
                await this.service?.openServiceView?.({ ...ref, fromHash: true });
            } else if (bootHash === 'tags' && this.activeView !== 'tags') {
                await this.tagView?.openAllTags?.({ fromHash: true });
            } else if (bootHash.startsWith('tag/') && this.activeView !== 'tags') {
                // A tag's view, from a shared link or a reload.
                const tags = window.TagViewModel?.tagsFromHash?.(bootHash) || [];
                const mode = window.TagViewModel?.modeFromHash?.(bootHash) || 'any';
                if (tags.length) await this.tagView?.openTagView?.(tags, { fromHash: true, mode });
            }

            if (this.config?.isEnabled?.()
                && (bootHash === 'config' || bootHash.startsWith('config/'))) {
                if (this.activeView !== 'config') {
                    let section = bootHash === 'config'
                        ? undefined
                        : window.DashboardConfigLoader?.sectionFromHash?.(window.location.hash);
                    if (bootHash === 'config') {
                        const stored = window.DashboardConfigLoader?.loadLastConfigLocation?.();
                        if (stored?.section) {
                            section = stored.section;
                            const prop = window.DashboardConfigLoader.SUB_TAB_STATE?.[stored.section];
                            if (prop && stored.subTab) {
                                this.config[prop] = stored.subTab;
                            }
                        }
                    }
                    await this.config.openConfigView(section);
                } else if (window.DashboardConfigLoader?.isGenericConfigHash?.(window.location.hash)) {
                    this.config?.restoreConfigSectionFromHash?.();
                }
                this._configInitialHashRouted = true;
            }

            this.updateMiniStatusLine();
            // Feature-adoption snapshot, once settings are resolved.
            window.nextdashTrackSettings?.(this.settings);
            // The size of the install, as a second event: the two together are
            // past Umami's 50 properties, and they answer different questions.
            window.nextdashTrackContent?.();
            this.initializeOnboarding();
            // A fresh install past its quiet (first-start.js) does not wait
            // for the Quick start to be finished; one in it waits for the
            // end of the quiet, which schedules this itself.
            const quiet = window.FirstStart?.quiet?.(this.settings) ?? null;
            if (window.MobileExperience?.shouldShowDiscoverabilityUi?.() !== false
                && (quiet === false || (quiet === null && !this.onboardingStartedInSession))) {
                // No delay passed on purpose: 900ms is already the default,
                // and naming it here shadows the faster path the scheduler
                // takes when there is an unseen release to show.
                this.schedulePostOnboardingPrompts({ resetAttempts: true });
            }
        } catch (error) {
            this._renderBootstrapFatalError();
            return;
        } finally {
            if (window.SkeletonLoading && typeof window.SkeletonLoading.finish === 'function') {
                window.SkeletonLoading.finish();
            } else {
                document.body.classList.remove('loading');
            }
        }
    }

    _renderBootstrapFatalError() {
        window.dashboardInstance = this;
        const container = document.getElementById('dashboard-layout');
        if (!container) {
            return;
        }
        container.setAttribute('aria-busy', 'false');
        container.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'empty-state dashboard-bootstrap-error';
        wrap.setAttribute('role', 'alert');

        const message = document.createElement('p');
        message.className = 'empty-state-text';
        message.textContent = this.formatDashboardLabel(
            'loadFailed',
            {},
            'Failed to load dashboard. Please reload the page.'
        );
        wrap.appendChild(message);

        const reloadBtn = document.createElement('button');
        reloadBtn.type = 'button';
        reloadBtn.className = 'empty-state--category-btn';
        reloadBtn.textContent = this.formatDashboardLabel('reloadPage', {}, 'Reload page');
        reloadBtn.addEventListener('click', () => window.location.reload());
        wrap.appendChild(reloadBtn);

        container.appendChild(wrap);
    }


    /**
     * Bookmarks → Unsorted: where a kept link waits for a page, and where it
     * is promoted from. The Inbox's Kept tab was this list a second time;
     * every way that led there -- Shift+U, #unsorted, the widget, the Keep
     * notice -- comes here.
     */
    async openUnsortedBookmarks({ replace = false, url = '' } = {}) {
        const target = '#bookmarks?filter=unsorted';
        if (window.location.hash !== target) {
            if (replace) {
                history.replaceState(history.state, '', `${window.location.pathname}${window.location.search}${target}`);
            } else {
                history.pushState(history.state, '', `${window.location.pathname}${window.location.search}${target}`);
            }
        }
        if (this.activeView === 'library') {
            this.config?.instance?.applyLibraryHash?.(target);
        } else {
            await this.config?.openLibraryView?.();
        }
        // One bookmark asked for (the Unsorted widget's rows): its side panel.
        const wanted = String(url || '').trim();
        const config = this.config?.instance;
        const bookmark = wanted
            ? (this.unsortedBookmarks || []).find((b) => String(b?.url || '').trim() === wanted)
            : null;
        if (bookmark && config?.focusWorkbenchPanel) {
            config.focusWorkbenchPanel(config.bookmarkKey(bookmark));
        }
        return true;
    }

    showNotification(message, type = 'error', { undoCallback = null, duration = 5000, onAction = null, actionLabel = null, durationMs = null, allowHtml = false } = {}) {
        return this.notifications.showNotification(...arguments);
    }

    showGroupedNotification(key, count, buildMessage, type = 'success', options = {}) {
        return this.notifications.showGroupedNotification(...arguments);
    }

    showErrorNotification(message, options = {}) {
        return this.notifications.showErrorNotification(...arguments);
    }

    tDashboard(key, fallback = '') {
        return this.notifications.tDashboard(...arguments);
    }

    tConfig(key, fallback = '') {
        return this.notifications.tConfig(...arguments);
    }

    notifyDashboard(key, fallback, type = 'success', options = {}) {
        return this.notifications.notifyDashboard(...arguments);
    }

    notifyConfig(key, fallback, type = 'success', options = {}) {
        return this.notifications.notifyConfig(...arguments);
    }

    applyVisualSettings() {
        return this.visual.applyVisualSettings(...arguments);
    }

    applyBackground() {
        return this.visual.applyBackground(...arguments);
    }

    initializeAutoDarkMode() {
        return this.visual.initializeAutoDarkMode(...arguments);
    }

    getPairedThemeVariant(themeId, wantsDark) {
        return this.visual.getPairedThemeVariant(...arguments);
    }

    applyFontSize() {
        return this.visual.applyFontSize(...arguments);
    }

    applyAnimations() {
        return this.visual.applyAnimations(...arguments);
    }

    updateTitleVisibility() {
        return this.visual.updateTitleVisibility(...arguments);
    }

    updateConfigButtonVisibility() {
        return this.visual.updateConfigButtonVisibility(...arguments);
    }

    updateHealthDashboardVisibility() {
        return this.visual.updateHealthDashboardVisibility(...arguments);
    }

    async updateHealthBadge() {
        return this.visual.updateHealthBadge(...arguments);
    }

    updatePageTabsVisibility() {
        return this.visual.updatePageTabsVisibility(...arguments);
    }

    updateDateVisibility() {
        return this.visual.updateDateVisibility(...arguments);
    }

    shouldRenderDateBlock() {
        return this.visual.shouldRenderDateBlock(...arguments);
    }

    clearDateTimeRefreshTimer() {
        return this.dateWeather.clearDateTimeRefreshTimer(...arguments);
    }

    scheduleDateTimeRefresh() {
        return this.dateWeather.scheduleDateTimeRefresh(...arguments);
    }

    clearWeatherRefreshTimer() {
        return this.dateWeather.clearWeatherRefreshTimer(...arguments);
    }

    scheduleWeatherRefresh() {
        return this.dateWeather.scheduleWeatherRefresh(...arguments);
    }

    formatDateLine(date) {
        return this.dateWeather.formatDateLine(...arguments);
    }

    formatShortDate(date) {
        return this.dateWeather.formatShortDate(...arguments);
    }

    formatTimeLine(date) {
        return this.dateWeather.formatTimeLine(...arguments);
    }

    renderDateWeatherLine() {
        return this.dateWeather.renderDateWeatherLine(...arguments);
    }

    showDatePopover() {
        return this.dateWeather.showDatePopover(...arguments);
    }

    formatWeatherText(weatherData) {
        return this.dateWeather.formatWeatherText(...arguments);
    }

    getWeatherIconMarkup(weatherCode) {
        return this.dateWeather.getWeatherIconMarkup(...arguments);
    }

    getWeatherConditionLabel(weatherCode) {
        return this.dateWeather.getWeatherConditionLabel(...arguments);
    }

    async refreshWeather(forceRefresh = false) {
        return this.dateWeather.refreshWeather(...arguments);
    }

    attachBookmarkPreviewBehavior(openLink, bookmark) {
        return this.preview.attachBookmarkPreviewBehavior(...arguments);
    }

    scheduleHideBookmarkPreviewCard() {
        return this.preview.scheduleHideBookmarkPreviewCard(...arguments);
    }

    async fetchBookmarkPreviewData(openLink, bookmark, { forceRefresh = false } = {}) {
        return this.preview.fetchBookmarkPreviewData(...arguments);
    }

    persistBookmarkPreviewMetadata(bookmark) {
        return this.preview.persistBookmarkPreviewMetadata(...arguments);
    }

    async refreshVisibleBookmarkPreview() {
        return this.preview.refreshVisibleBookmarkPreview(...arguments);
    }

    extractDomainFromUrl(url) {
        return this.preview.extractDomainFromUrl(...arguments);
    }

    formatPreviewLastOpened(diffDays) {
        return this.preview.formatPreviewLastOpened(...arguments);
    }

    formatPreviewUsageText(openCount, lastOpened) {
        return this.preview.formatPreviewUsageText(...arguments);
    }

    ensureBookmarkPreviewCard() {
        return this.preview.ensureBookmarkPreviewCard(...arguments);
    }

    showBookmarkPreviewCard(preview, event, context = null) {
        return this.preview.showBookmarkPreviewCard(...arguments);
    }

    positionBookmarkPreviewCard(anchor, event = null) {
        return this.preview.positionBookmarkPreviewCard(...arguments);
    }

    buildPreviewPayload(bookmark, preview = null) {
        return this.preview.buildPreviewPayload(...arguments);
    }

    hideBookmarkPreviewCard() {
        return this.preview.hideBookmarkPreviewCard(...arguments);
    }

    dismissBookmarkPreviewInteractions() {
        return this.preview.dismissBookmarkPreviewInteractions(...arguments);
    }

    getRecentBookmarksWithUrls(bookmarks, limit) {
        return this.recent.getRecentBookmarksWithUrls(...arguments);
    }

    sameBookmarkList(a, b) {
        return this.recent.sameBookmarkList(...arguments);
    }

    buildOpenTabsPlans(bookmarks, labelKeys) {
        return this.recent.buildOpenTabsPlans(...arguments);
    }

    openBookmarksInNewTabs(bookmarks) {
        return this.recent.openBookmarksInNewTabs(...arguments);
    }

    safeHttpBookmarkHref(raw) {
        return this.recent.safeHttpBookmarkHref(...arguments);
    }

    isRecentBookmarksModalOpen() {
        return this.recent.isRecentBookmarksModalOpen(...arguments);
    }

    toggleRecentBookmarksModal() {
        return this.recent.toggleRecentBookmarksModal(...arguments);
    }

    _fillRecentBookmarksModal() {
        return this.recent._fillRecentBookmarksModal(...arguments);
    }

    _setupRecentModalKeyboardNav(body) {
        return this.recent._setupRecentModalKeyboardNav(...arguments);
    }

    _cleanupRecentModalKeyHandler() {
        return this.recent._cleanupRecentModalKeyHandler(...arguments);
    }

    getRecentBookmarks(bookmarks, limit = 10) {
        return this.recent.getRecentBookmarks(...arguments);
    }

    buildBookmarkTooltip(bookmark, previewTitle, previewDescription) {
        return this.recent.buildBookmarkTooltip(...arguments);
    }

    recordBookmarkOpened(bookmark, bookmarkIndex) {
        return this.recent.recordBookmarkOpened(...arguments);
    }

    canShowUnpromptedUi(options = {}) {
        return this.promos.canShowUnpromptedUi(...arguments);
    }

    canShowPostOnboardingPrompts() {
        return this.promos.canShowPostOnboardingPrompts(...arguments);
    }

    shouldShowWhatsNewPrompt() {
        return this.promos.shouldShowWhatsNewPrompt(...arguments);
    }

    schedulePostOnboardingPrompts(options = {}) {
        return this.promos.schedulePostOnboardingPrompts(...arguments);
    }

    runPostOnboardingPrompts(options = {}) {
        return this.promos.runPostOnboardingPrompts(...arguments);
    }

    maybeShowWhatsNew() {
        return this.promos.maybeShowWhatsNew(...arguments);
    }

    showWhatsNewModal(options = {}) {
        return this.promos.showWhatsNewModal(...arguments);
    }

    initializeOnboarding() {
        return this.promos.initializeOnboarding(...arguments);
    }


    formatDashboardLabel(key, replacements = {}, fallback = '') {
        return this.uiHelpers.formatDashboardLabel(...arguments);
    }

    configLabel(key, fallback = '') {
        return this.uiHelpers.configLabel(...arguments);
    }

    bookmarkFallbackName() {
        return this.uiHelpers.bookmarkFallbackName(...arguments);
    }

    escapeHtml(value) {
        return this.uiHelpers.escapeHtml(...arguments);
    }


    isVisibleBlockingOverlay(el) {
        return this.uiHelpers.isVisibleBlockingOverlay(...arguments);
    }

    isModalOpen() {
        return this.uiHelpers.isModalOpen(...arguments);
    }

    getKeyboardCheatSheetItems() {
        return this.uiHelpers.getKeyboardCheatSheetItems(...arguments);
    }

    showKeyboardCheatSheet() {
        return this.uiHelpers.showKeyboardCheatSheet(...arguments);
    }

    async showPageOverlay() {
        return this.uiHelpers.showPageOverlay(...arguments);
    }

    showOmnibox() {
        return this.uiHelpers.showOmnibox(...arguments);
    }

    setupDOM() {
        return this.setup.setupDOM(...arguments);
    }

    getHeaderContainer() {
        return this.setup.getHeaderContainer(...arguments);
    }

    initializeSearchComponent() {
        return this.setup.initializeSearchComponent(...arguments);
    }

    updateSearchComponent() {
        return this.setup.updateSearchComponent(...arguments);
    }

    applyFindFilter(query) {
        return this.setup.applyFindFilter(...arguments);
    }

    reapplyFindFilter() {
        return this.setup.reapplyFindFilter();
    }

    initializeStatusMonitor() {
        return this.setup.initializeStatusMonitor(...arguments);
    }

    initializeKeyboardNavigation() {
        return this.setup.initializeKeyboardNavigation(...arguments);
    }

    initializeSwipeNavigation() {
        return this.setup.initializeSwipeNavigation(...arguments);
    }

    _updatePageSwipeHint() {
        return this.setup._updatePageSwipeHint(...arguments);
    }

    initializeHyprMode() {
        return this.setup.initializeHyprMode(...arguments);
    }

    updateStatusMonitor() {
        return this.setup.updateStatusMonitor(...arguments);
    }

    setupPageShortcuts() {
        return this.setup.setupPageShortcuts(...arguments);
    }

    setupExtensionBookmarkSavedListener() {
        return this.setup.setupExtensionBookmarkSavedListener(...arguments);
    }


    teardownDashboardTimers() {
        return this.setup.teardownDashboardTimers(...arguments);
    }




    getInlineContextTipsForCurrentPage() {
        return this.setup.getInlineContextTipsForCurrentPage(...arguments);
    }

    setupBookmarkTracking() {
        return this.setup.setupBookmarkTracking(...arguments);
    }

    async flushPendingDashboardSaves() {
        return this.persistence.flushPendingDashboardSaves(...arguments);
    }

    async flushPendingPreviewSave() {
        return this.persistence.flushPendingPreviewSave(...arguments);
    }

    flushPendingDashboardSavesOnExit() {
        return this.persistence.flushPendingDashboardSavesOnExit(...arguments);
    }

    async saveBookmarkPreviewMetadataNow() {
        return this.persistence.saveBookmarkPreviewMetadataNow(...arguments);
    }

    async saveBookmarkOrder(options = {}) {
        return this.persistence.saveBookmarkOrder(...arguments);
    }

    safeBookmarkOpenHref(url) {
        return this.data.safeBookmarkOpenHref(...arguments);
    }

    samePageId(a, b) {
        return this.data.samePageId(...arguments);
    }

    /**
     * Switch the active shell view and optionally apply random-theme-on-view.
     * @param {string} view
     * @param {{ silent?: boolean }} [options] Pass silent:true for internal
     *   activeView sync that is not a user navigation (keyboard DOM repair).
     */
    /**
     * Route to whatever the hash names. Registered on hashchange, and
     * reached again through popstate so Back and Forward land here too.
     * Branches that open a view return their promise, so a popstate
     * restore can hold its guard until the view has actually settled.
     */
    routeFromHash() {
            const hash = window.location.hash.substring(1);
            if (hash === 'inbox') {
                if (this.activeView !== 'inbox') {
                    return this.inbox?.openInboxView?.();
                }
                return;
            }
            /*
             * A search is a place you can be sent to.
             *
             * Every other view has an address -- #inbox, #health, #config --
             * and search did not, so a query could not be shared, bookmarked
             * or reached from outside the page. That last one is what makes
             * the browser's address bar usable as a nextDash search box; see
             * opensearch.xml.
             */
            if (hash === 'search' || hash.startsWith('search?')) {
                const params = new URLSearchParams(hash.slice('search'.length).replace(/^\?/, ''));
                const web = params.has('web');
                const query = params.get('web') || params.get('q') || '';
                // Same lazy-bundle race as the boot-search path above.
                if (window.SearchLoader) {
                    void window.SearchLoader.ensureReady().then((search) => {
                        (search || this.searchComponent)?.openSearchWithQuery?.(query, { web });
                    });
                } else {
                    this.searchComponent?.openSearchWithQuery?.(query, { web });
                }
                return;
            }
            // Every bookmark, no tag picked: #tags.
            if (hash === 'tags') {
                return this.tagView?.openAllTags?.({ fromHash: true });
            }
            // A tag's view: #tag/a+b. While it is open a new address is a new
            // set of tags, not a new view.
            if (hash.startsWith('tag/')) {
                const tags = window.TagViewModel?.tagsFromHash?.(hash) || [];
                const mode = window.TagViewModel?.modeFromHash?.(hash) || 'any';
                if (!tags.length) return;
                if (this.activeView === 'tags') {
                    return this.tagView?.updateTags?.(tags, { fromHash: true, mode });
                }
                return this.tagView?.openTagView?.(tags, { fromHash: true, mode });
            }
            // The Health view's old address: the Bookmarks view, on its filter.
            if (hash === 'health' || hash.startsWith('health/')) {
                return this.health?.openHealthView?.();
            }
            if (hash === 'docker' || hash.startsWith('docker/') || hash.startsWith('docker?')) {
                let select = null;
                if (hash.startsWith('docker/')) {
                    const raw = hash.slice('docker/'.length);
                    // A malformed escape throws; a raw name is the better guess.
                    try { select = decodeURIComponent(raw); } catch { select = raw; }
                }
                const filter = hash.startsWith('docker?')
                    ? new URLSearchParams(hash.slice('docker?'.length)).get('filter')
                    : null;
                if (this.activeView !== 'docker') {
                    return this.docker?.openDockerView?.({ select, filter });
                }
                if (select) this.docker?.selectContainer?.(select, { openDrawer: true });
                if (filter) this.docker?.applyFilter?.(filter);
                return;
            }
            // One service: #service?url=…&page=… or #service?container=…
            if (hash === 'service' || hash.startsWith('service?')) {
                const q = new URLSearchParams(hash.slice('service'.length).replace(/^\?/, ''));
                return this.service?.openServiceView?.({
                    url: q.get('url') || '', page: q.get('page') || '',
                    container: q.get('container') || '', host: q.get('host') || '', fromHash: true,
                });
            }
            // The Glances view: a new section or widget while it is open is
            // followed in place; the view parses its own address.
            if (hash === 'glances' || hash.startsWith('glances/') || hash.startsWith('glances?')) {
                return this.glances?.openGlancesView?.({ hash: `#${hash}` });
            }
            // The Bookmarks view: its filters ride in the query, so a change
            // while it is open is a change of filters, not a new view.
            if (hash === 'bookmarks' || hash.startsWith('bookmarks/') || hash.startsWith('bookmarks?')) {
                if (this.activeView !== 'library') {
                    return this.config?.openLibraryView?.();
                }
                this.config?.instance?.applyLibraryHash?.(`#${hash}`);
                return;
            }
            // The Kept tab's old address, so every saved link keeps working.
            if (hash === 'unsorted') {
                return this.openUnsortedBookmarks({ replace: true });
            }
            if (hash === 'config' || hash.startsWith('config/')) {
                const genericConfig = hash === 'config';
                const deferRestore = genericConfig && !this._configInitialHashRouted;
                if (this.activeView !== 'config') {
                    return Promise.resolve(this.config?.openConfigView?.()).then(() => {
                        if (deferRestore) {
                            this.config?.restoreConfigSectionFromHash?.();
                        }
                        this._configInitialHashRouted = true;
                    });
                } else {
                    this.config?.restoreConfigSectionFromHash?.();
                    this._configInitialHashRouted = true;
                }
                return;
            }
            if (hash && /^\d+$/.test(hash)) {
                /*
                 * A numeric hash while a full-container view is open is normally
                 * stale -- the view owns the layout and rewrites the hash back.
                 * But when it arrives through Back or Forward it is the
                 * navigation itself, and reverting it left the button doing
                 * nothing at all.
                 */
                const restoring = window.DashboardHistory?.isRestoring?.() === true;
                if (!restoring && this.activeView === 'inbox') {
                    this.inbox?.restoreInboxHash?.();
                    return;
                }
                if (!restoring && this.activeView === 'docker') {
                    this.docker?.restoreDockerHash?.();
                    return;
                }
                if (!restoring && this.activeView === 'library') {
                    this.config?.instance?.restoreConfigHash?.();
                    return;
                }
                const pageIndex = parseInt(hash, 10) - 1;
                if (pageIndex >= 0 && pageIndex < this.pages.length) {
                    const page = this.pages[pageIndex];
                    // Returning to the same page id from a view still has to
                    // rebuild: the view owned the whole container.
                    if (!this.samePageId(page.id, this.currentPageId)
                        || !this.isBookmarksView()) {
                        return this.requestPageNavigation(page.id);
                    }
                }
            }
    }

    /**
     * What Escape drops, one level per press.
     *
     * The grid's multi-select and the Unsorted view's selection are two objects
     * with the same shape, and Escape has to mean the same thing over both --
     * so the key's handler asks here rather than naming one of them.
     *
     * @returns {boolean} whether the press was spent on a selection.
     */
    handleSelectionEscape() {
        // A popover the selection opened is the top layer: Escape closes that
        // first and leaves the ticks alone, the way the row menus behave. Only
        // the next press drops the selection.
        if (this.multiSelect?.isActive?.()) {
            this.multiSelect.clear();
            return true;
        }
        return false;
    }

    setActiveView(view, options = {}) {
        const previous = this.activeView;
        if (previous === view) {
            return previous;
        }
        // Leaving the grid for a view: where you were on the page is worth
        // keeping, and this is the only moment the offset still belongs to the
        // bookmarks layout: the lines below change the view, which the keeping
        // checks, and the page's height with it. Coming back restores it — see
        // restoreBookmarksViewForPage.
        if (previous === 'bookmarks') {
            this.data?.rememberScrollForPage?.(Number(this.currentPageId));
        }
        this.activeView = view;
        // CSS that belongs to one view only (the grid's key legend) keys off this.
        document.body?.setAttribute('data-active-view', view);
        window.nextdashTrackNav?.('view', view);
        // A tour left behind closes; a view with a Tour button counts a visit.
        window.ViewTours?.moved(this);
        // Leaving config stamps where you were, whichever route took you out —
        // the header buttons and page tabs switch view without config being
        // asked, and the five-minute expiry is measured from this moment rather
        // than from your last click inside it.
        if (previous === 'config') {
            this.config?.instance?.saveLastConfigLocation?.();
        }
        // Every view opens at its top. The window kept the offset of what was
        // left, so a view opened from the end of the dashboard showed its end.
        // The dashboard has its own offset, put back when it returns.
        if (view !== 'bookmarks' && window.scrollY > 0) {
            window.scrollTo({ top: 0, behavior: 'instant' });
        }
        // The containers drawer sits on <body>, outside the layout the next
        // view repaints, so leaving has to take it down explicitly.
        if (previous === 'docker' && view !== 'docker') {
            this.docker?.instance?.onLeave?.();
        }
        // Its polling timers stop with it, whichever route took the layout.
        if (previous === 'glances' && view !== 'glances') {
            this.glances?.instance?.onLeave?.();
        }
        // The preview card belongs to the grid row under the pointer. A view
        // that replaces the grid takes that row away without a mouseleave, and
        // the card stayed over the new view until something else closed it.
        this.preview?.hideBookmarkPreviewCard?.();
        // The Bookmarks view's side panel sits on <body> too.
        if (previous === 'library' && view !== 'library') {
            this.config?.instance?.leaveLibraryView?.();
        }
        if (previous === 'inbox' && view !== 'inbox') {
            this.inbox?.instance?.onLeaveDrawer?.();
        }
        // The tag view's tags are the view: leaving it, whichever way, ends them.
        if (previous === 'tags' && view !== 'tags') {
            this.tagView?.onLeave?.();
        }
        if (!options.silent) {
            this.visual?.onActiveViewChanged?.(previous, view);
        }
        this.playViewEntrance(view);
        return previous;
    }

    /**
     * The list views rise in on arrival: header, rail and toolbar, then the
     * rows one after another (list-view-shell.css). An attribute on <body>
     * rather than a class on the layout, which each view rewrites as it
     * mounts; whatever the view paints in the window animates.
     */
    playViewEntrance(view) {
        const body = document.body;
        clearTimeout(this._viewEntranceTimer);
        if (!Dashboard.ENTRANCE_VIEWS.has(view) || body.classList.contains('no-animations')
            || body.classList.contains('no-view-animations')) {
            delete body.dataset.viewEntering;
            return;
        }
        body.dataset.viewEntering = view;
        // Long enough for the last row to land at the chosen pace.
        const scale = Dashboard.ENTRANCE_SCALE[body.dataset.animationSpeed] ?? Dashboard.ENTRANCE_SCALE.normal;
        const hold = Math.round(900 * scale) + 100;
        /*
         * A view that loads its code on first use, or a slow machine, paints its
         * header and rows after the switch. Ending the window on the clock alone
         * let it close before anything was there and the view just appeared; so
         * while no view content is on screen yet, the window stays open (for at
         * most 5 seconds). A view that draws its header and a "Loading…" line
         * first marks that line data-view-loading: the rows are still to come.
         */
        const painted = '.lvs-header, .config-bm-row, .inbox-item, .docker-row, .glances-card, .tag-view-row';
        const giveUpAt = Date.now() + 5000;
        let waited = false;
        const close = () => {
            if (body.dataset.viewEntering !== view) return;
            const pending = !document.querySelector(painted) || document.querySelector('[data-view-loading]');
            if (pending && Date.now() < giveUpAt) {
                waited = true;
                this._viewEntranceTimer = setTimeout(close, 50);
                return;
            }
            if (waited) {
                // It has just arrived: give it the whole window from here.
                waited = false;
                this._viewEntranceTimer = setTimeout(close, hold);
                return;
            }
            // The rows may have been painted in the same busy stretch that ran
            // this timer: let two frames pass first, so the browser has styled
            // them while the attribute still stands and the animation starts.
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (body.dataset.viewEntering === view) delete body.dataset.viewEntering;
            }));
        };
        this._viewEntranceTimer = setTimeout(close, hold);
    }

    /**
     * True when the bookmark grid for a page is on screen, rather than one of the
     * full-container views (inbox, health). Prefer this over `activeView !== 'inbox'`:
     * that phrasing quietly means "bookmarks" and grows wrong with each new view.
     */
    isBookmarksView() {
        return this.activeView === 'bookmarks';
    }

    needsCrossPageBookmarks() {
        return this.data.needsCrossPageBookmarks(...arguments);
    }

    needsCrossPageBookmarksAtStartup() {
        return this.data.needsCrossPageBookmarksAtStartup(...arguments);
    }

    shouldDeferCrossPageBookmarksLoad() {
        return this.data.shouldDeferCrossPageBookmarksLoad(...arguments);
    }

    _smartCollectionFilterNeedsCrossPageData(pageIds) {
        return this.data._smartCollectionFilterNeedsCrossPageData(...arguments);
    }

    deferredLoadAllBookmarks() {
        return this.data.deferredLoadAllBookmarks(...arguments);
    }

    async withRetry(task, retries = 2, baseDelayMs = 220) {
        return this.data.withRetry(...arguments);
    }

    async loadData() {
        return this.data.loadData(...arguments);
    }

    loadCollapsedStates() {
        return this.data.loadCollapsedStates(...arguments);
    }

    saveCollapsedStates() {
        return this.data.saveCollapsedStates(...arguments);
    }

    isCurrentPageBookmarksLoad(loadId) {
        return this.data.isCurrentPageBookmarksLoad(...arguments);
    }

    async loadPageBookmarks(pageId, options = {}) {
        return this.data.loadPageBookmarks(...arguments);
    }

    async loadAllBookmarks(options = {}) {
        return this.data.loadAllBookmarks(...arguments);
    }

    async refreshAfterBookmarkMutation(options = {}) {
        // Tags, addresses and opens feed the related links; what was asked is stale.
        this.related?.forget();
        return this.data.refreshAfterBookmarkMutation(...arguments);
    }

    async saveSettings() {
        return this.data.saveSettings(...arguments);
    }

    /**
     * Flip which way a bare query in the search overlay is read.
     *
     * Off — the default — letters look for a bookmark shortcut and `/` looks
     * for a name. On, the reverse. Which one you want depends on what you are
     * doing rather than on how you like your dashboard set up, so it is worth
     * a key as well as a setting: Shift+X here, the checkbox in
     * Behavior → Search, and both write the same stored value.
     *
     * The search component reads `settings.interleaveMode` when it opens, so
     * the running overlay is told directly rather than waiting for a reload.
     */
    async toggleSearchMode() {
        this.settings = this.settings || {};
        const next = !this.settings.interleaveMode;
        this.settings.interleaveMode = next;
        if (this.searchComponent) {
            this.searchComponent.interleaveMode = next;
        }
        try {
            // saveSettings resolves false on a failed save rather than rejecting.
            if ((await this.saveSettings()) === false) throw new Error('not saved');
        } catch (err) {
            // Put it back rather than leaving the screen saying one thing and
            // the stored settings another.
            this.settings.interleaveMode = !next;
            if (this.searchComponent) {
                this.searchComponent.interleaveMode = !next;
            }
            this.showNotification(
                this.t?.('dashboard.searchModeToggleFailed', 'Could not save the search mode')
                    || 'Could not save the search mode',
                'error',
            );
            return;
        }
        const label = next
            ? (this.t?.('dashboard.searchModeNames', 'Search mode: letters find names')
                || 'Search mode: letters find names')
            : (this.t?.('dashboard.searchModeShortcuts', 'Search mode: letters find shortcuts')
                || 'Search mode: letters find shortcuts');
        this.showNotification(label, 'success', { duration: 2000 });
    }
    /**
     * Shift+H: switch the key legend under the grid off or on.
     *
     * The same stored value as Behavior -> General -> Show grid key legend, so
     * the key and the checkbox cannot disagree. Switching it off is the point
     * of the key: the legend teaches while you are learning, and then it is in
     * the way.
     */
    async toggleGridKeyLegend() {
        this.settings = this.settings || {};
        const next = this.settings.showGridKeyLegend !== true;
        this.settings.showGridKeyLegend = next;
        try {
            // saveSettings resolves false on a failed save rather than rejecting.
            if ((await this.saveSettings()) === false) throw new Error('not saved');
        } catch (err) {
            this.settings.showGridKeyLegend = !next;
            this.showNotification(
                this.t?.('dashboard.gridKeyLegendToggleFailed', 'Could not save the key legend setting')
                    || 'Could not save the key legend setting',
                'error',
            );
            return;
        }
        this.renderDashboard?.({ animate: false });
        const label = next
            ? (this.t?.('dashboard.gridKeyLegendOn', 'Key legend on') || 'Key legend on')
            : (this.t?.('dashboard.gridKeyLegendOff', 'Key legend off') || 'Key legend off');
        this.showNotification(label, 'success', { duration: 2000 });
    }

    setupConfigStructureReloadListener() {
        return this.configSync.setupConfigStructureReloadListener(...arguments);
    }

    setupConfigReturnRefreshListener() {
        return this.configSync.setupConfigReturnRefreshListener(...arguments);
    }

    setupDataRevisionListener() {
        return this.configSync.setupDataRevisionListener(...arguments);
    }

    restoreDashboardInteractionAfterBfcache() {
        return this.configSync.restoreDashboardInteractionAfterBfcache(...arguments);
    }

    readPendingConfigSync(key) {
        return this.configSync.readPendingConfigSync(...arguments);
    }

    markPendingConfigSyncAsAppliedAfterLoad() {
        return this.configSync.markPendingConfigSyncAsAppliedAfterLoad(...arguments);
    }

    async reconcilePendingConfigSyncAfterLoad() {
        return this.configSync.reconcilePendingConfigSyncAfterLoad(...arguments);
    }

    async maybeRefreshAfterConfigReturn() {
        return this.configSync.maybeRefreshAfterConfigReturn(...arguments);
    }

    showSyncToast(message) {
        return this.configSync.showSyncToast(...arguments);
    }

    async refreshAfterConfigStructureUpdate(payload = {}) {
        return this.configSync.refreshAfterConfigStructureUpdate(...arguments);
    }

    async refreshAfterConfigSettingsUpdate(payload = {}) {
        return this.configSync.refreshAfterConfigSettingsUpdate(...arguments);
    }

    async requestPageNavigation(pageId) {
        return this.pageNav.requestPageNavigation(...arguments);
    }

    updatePageTitle(pageName) {
        return this.pageNav.updatePageTitle(...arguments);
    }

    updateDocumentTitle() {
        return this.pageNav.updateDocumentTitle(...arguments);
    }

    allowsPageTabInlineEdit() {
        return this.pageNav.allowsPageTabInlineEdit(...arguments);
    }

    setActivePageNavButton(pageId) {
        return this.pageNav.setActivePageNavButton(...arguments);
    }

    renderPageNavigation() {
        return this.pageNav.renderPageNavigation(...arguments);
    }

    _renderPageTabContent(btn, page, index) {
        return this.pageNav._renderPageTabContent(...arguments);
    }

    _positionPageTabPopover(popover, anchorEl, { initial = false } = {}) {
        return this.pageNav._positionPageTabPopover(...arguments);
    }

    _startPageTabRename(btn, page, index) {
        return this.pageNav._startPageTabRename(...arguments);
    }

    async consumeDashboardDeepLink() {
        return this.pageNav.consumeDashboardDeepLink(...arguments);
    }

    expandCategoryForDeepLink(categoryId) {
        return this.pageNav.expandCategoryForDeepLink(...arguments);
    }

    findBookmarkRowForDeepLink(link) {
        return this.pageNav.findBookmarkRowForDeepLink(...arguments);
    }

    focusDashboardDeepLinkTarget(link) {
        return this.pageNav.focusDashboardDeepLinkTarget(...arguments);
    }

    normalizeTagFilters(tags) {
        return this.tagFilter.normalizeTagFilters(...arguments);
    }

    tagFiltersKey(tags) {
        return this.tagFilter.tagFiltersKey(...arguments);
    }

    tagFiltersEqual(a, b) {
        return this.tagFilter.tagFiltersEqual(...arguments);
    }

    hasActiveTagFilters(tags = this._tagFilters) {
        return this.tagFilter.hasActiveTagFilters(...arguments);
    }

    formatTagFilterTagsLabel(tags = this._tagFilters) {
        return this.tagFilter.formatTagFilterTagsLabel(...arguments);
    }

    formatTagFilterTagsListForMessage(tags = this._tagFilters) {
        return this.tagFilter.formatTagFilterTagsListForMessage(...arguments);
    }

    _syncTagFilterDomAttributes() {
        return this.tagFilter._syncTagFilterDomAttributes(...arguments);
    }

    async setTagFilters(tags, { animate = true } = {}) {
        return this.tagFilter.setTagFilters(...arguments);
    }

    async toggleTagFilter(tag, { animate = true } = {}) {
        return this.tagFilter.toggleTagFilter(...arguments);
    }

    async removeTagFilter(tag, { animate = true } = {}) {
        return this.tagFilter.removeTagFilter(...arguments);
    }

    clearTagFilter() {
        return this.tagFilter.clearTagFilter(...arguments);
    }

    getBookmarksForTagFilters(tags = this._tagFilters) {
        return this.tagFilter.getBookmarksForTagFilters(...arguments);
    }

    getBookmarksForTagFilter(tag) {
        return this.tagFilter.getBookmarksForTagFilter(...arguments);
    }

    formatTagFilterCountLabel(count) {
        return this.tagFilter.formatTagFilterCountLabel(...arguments);
    }

    getTagFilterMatchedBookmarksWithUrls() {
        return this.tagFilter.getTagFilterMatchedBookmarksWithUrls(...arguments);
    }

    buildTagFilterOpenPlans() {
        return this.tagFilter.buildTagFilterOpenPlans(...arguments);
    }

    copyTagFilterLinksToClipboard() {
        return this.tagFilter.copyTagFilterLinksToClipboard(...arguments);
    }

    getTagFilterBookmarkRefs() {
        return this.tagFilter.getTagFilterBookmarkRefs(...arguments);
    }

    async bulkDeleteTagFilterBookmarks() {
        return this.tagFilter.bulkDeleteTagFilterBookmarks(...arguments);
    }

    bulkMoveTagFilterToCategory(categoryId) {
        return this.tagFilter.bulkMoveTagFilterToCategory(...arguments);
    }

    async bulkMoveTagFilterToPage(targetPageId) {
        return this.tagFilter.bulkMoveTagFilterToPage(...arguments);
    }

    showTagFilterBulkMovePopover(anchorEl) {
        return this.tagFilter.showTagFilterBulkMovePopover(...arguments);
    }

    isInlineEditActive() {
        return this.inlineEdit.isInlineEditActive(...arguments);
    }

    hasInlineEditUnsavedChanges() {
        return this.inlineEdit.hasInlineEditUnsavedChanges(...arguments);
    }

    dismissInlineEditForNavigation() {
        return this.inlineEdit.dismissInlineEditForNavigation(...arguments);
    }

    async confirmInlineEditBeforeNavigation() {
        // The Containers view's compose editor holds text of its own to lose.
        if (this.docker?.hasUnsavedEdit?.() && !(await this.docker.confirmLeaveEdit())) return false;
        return this.inlineEdit.confirmInlineEditBeforeNavigation(...arguments);
    }

    _abortInlineEditForRender() {
        return this.inlineEdit._abortInlineEditForRender(...arguments);
    }

    async confirmDiscardInlineEdit() {
        return this.inlineEdit.confirmDiscardInlineEdit(...arguments);
    }

    openBookmarkFormModal(options) {
        return this.inlineEdit.openBookmarkFormModal(...arguments);
    }

    tryOpenInlineBookmarkEdit() {
        return this.inlineEdit.tryOpenInlineBookmarkEdit(...arguments);
    }

    openBookmarkInlineEditor(row, bookmarkRef) {
        return this.inlineEdit.openBookmarkInlineEditor(...arguments);
    }

    async commitBookmarkInlineEdit(bookmarkRef, fields, row) {
        return this.inlineEdit.commitBookmarkInlineEdit(...arguments);
    }

    cancelBookmarkInlineEdit(row, bookmarkRef) {
        return this.inlineEdit.cancelBookmarkInlineEdit(...arguments);
    }

    enterBookmarkInlineEditFocusMode() {
        return this.inlineEdit.enterBookmarkInlineEditFocusMode(...arguments);
    }

    leaveBookmarkInlineEditFocusMode() {
        return this.inlineEdit.leaveBookmarkInlineEditFocusMode(...arguments);
    }

    hasShortcutConflict(shortcut, bookmarkRef) {
        return this.inlineEdit.hasShortcutConflict(...arguments);
    }

    async uploadBookmarkIconFromUrl(iconUrl) {
        return this.inlineEdit.uploadBookmarkIconFromUrl(...arguments);
    }

    async uploadBookmarkIconFile(file) {
        return this.inlineEdit.uploadBookmarkIconFile(...arguments);
    }

    deriveFaviconFromBookmarkUrl(bookmarkUrl) {
        return this.inlineEdit.deriveFaviconFromBookmarkUrl(...arguments);
    }

    async fetchAndAssignFaviconForUrl(bookmarkUrl) {
        return this.inlineEdit.fetchAndAssignFaviconForUrl(...arguments);
    }

    ensureBookmarkMutationSnapshot() {
        return this.inlineEdit.ensureBookmarkMutationSnapshot(...arguments);
    }

    _shouldSyncBookmarkMutation(bookmarkRef, candidate, previousUrlTrimmed) {
        return this.bookmarkRows._shouldSyncBookmarkMutation(...arguments);
    }

    _applyBookmarkMutationFields(target, source) {
        return this.bookmarkRows._applyBookmarkMutationFields(...arguments);
    }

    async confirmDeleteBookmarkInline(bookmark) {
        return this.inlineEdit.confirmDeleteBookmarkInline(...arguments);
    }

    async deleteBookmarkInline(bookmarkRef, options = {}) {
        return this.inlineEdit.deleteBookmarkInline(...arguments);
    }

    async deleteBookmarkAtIndexInline(bookmarkRefOrIndex, options = {}) {
        return this.inlineEdit.deleteBookmarkAtIndexInline(...arguments);
    }

    async deleteRemoteBookmarkInline(bookmarkRef, options = {}) {
        return this.inlineEdit.deleteRemoteBookmarkInline(...arguments);
    }

    async saveRemoteBookmarkEdit(bookmarkRef, editedBookmark) {
        return this.inlineEdit.saveRemoteBookmarkEdit(...arguments);
    }

    async _moveBookmarkToPage(bookmarkRef, bookmarkState, targetPageId, row) {
        return this.inlineEdit._moveBookmarkToPage(...arguments);
    }

    attachBookmarkRowLongPress(row, openLink, bookmarkRef, signal) {
        return this.inlineEdit.attachBookmarkRowLongPress(...arguments);
    }

    syncInlineEditCategoryAfterMove(categoryId, affectedRefs = []) {
        return this.inlineEdit.syncInlineEditCategoryAfterMove(...arguments);
    }

    setupToolbarActions() {
        return this.toolbar.setupToolbarActions(...arguments);
    }

    setupToolbarKbdTooltips() {
        return this.toolbar.setupToolbarKbdTooltips(...arguments);
    }

    setupHeaderEnhancements() {
        return this.toolbar.setupHeaderEnhancements(...arguments);
    }

    /**
     * Publishes how tall the button bar is, so the toast can clear it.
     *
     * Both are fixed to the same corner when the bar sits bottom-right, and the
     * toast was landing on top of it -- a shown toast takes pointer events, so
     * the dock's buttons were unclickable for the twelve seconds a tip is up.
     * A fixed offset would be a guess: the bar is one row of buttons or two,
     * depending on how many are switched on and how wide the window is.
     *
     * Measured and published rather than computed in CSS, the same way
     * list-view-shell.js publishes --lvs-header-height, and re-measured when
     * the bar's own box changes so a wrap to a second row is followed.
     */
    publishButtonBarHeight() {
        const bar = document.querySelector('.button-container');
        if (!bar) {
            document.body.style.removeProperty('--button-bar-height');
            return;
        }
        const publish = () => {
            const height = Math.round(bar.getBoundingClientRect().height);
            document.body.style.setProperty('--button-bar-height', `${height}px`);
        };
        publish();
        if (this._buttonBarObserver) return;
        if (typeof ResizeObserver !== 'function') return;
        // Guarded on the height it already published: a ResizeObserver that
        // writes a property the observed element's layout depends on will call
        // itself forever otherwise.
        this._buttonBarObserver = new ResizeObserver(() => {
            const height = Math.round(bar.getBoundingClientRect().height);
            const current = document.body.style.getPropertyValue('--button-bar-height');
            if (current === `${height}px`) return;
            document.body.style.setProperty('--button-bar-height', `${height}px`);
        });
        this._buttonBarObserver.observe(bar);
    }

    syncHeaderActionOverflow() {
        return this.toolbar.syncHeaderActionOverflow(...arguments);
    }

    closeHeaderActionMenu() {
        return this.toolbar.closeHeaderActionMenu(...arguments);
    }

    syncTagCloudButtonPlacement() {
        return this.toolbar.syncTagCloudButtonPlacement(...arguments);
    }

    refreshAddBookmarkToolbarLabel() {
        return this.toolbar.refreshAddBookmarkToolbarLabel(...arguments);
    }

    setupReorderUndoShortcut() {
        return this.toolbar.setupReorderUndoShortcut(...arguments);
    }

    setupPasteToQuickAdd() {
        return this.toolbar.setupPasteToQuickAdd(...arguments);
    }

    openEmptyStateAdd() {
        return this.toolbar.openEmptyStateAdd(...arguments);
    }

    openEmptyStateCommand(commandPrefix) {
        return this.toolbar.openEmptyStateCommand(...arguments);
    }

    shouldShowEmptyStateKeyboardActions() {
        return this.toolbar.shouldShowEmptyStateKeyboardActions(...arguments);
    }

    buildEmptyStateAddLabel() {
        return this.toolbar.buildEmptyStateAddLabel(...arguments);
    }

    buildEmptyStateAddHint() {
        return this.toolbar.buildEmptyStateAddHint(...arguments);
    }

    updateMiniStatusLine() {
        return this.toolbar.updateMiniStatusLine(...arguments);
    }

    isTagCloudDesktopShortcutVisible() {
        return this.toolbar.isTagCloudDesktopShortcutVisible(...arguments);
    }

    isTagCloudTipRelevant() {
        return this.toolbar.isTagCloudTipRelevant(...arguments);
    }

    smartCollectionsNeedRefreshAfterOpen() {
        return this.smartCollections.smartCollectionsNeedRefreshAfterOpen(...arguments);
    }

    _sortSmartCollectionBookmarks(collection) {
        return this.smartCollections._sortSmartCollectionBookmarks(...arguments);
    }

    refreshSmartCollectionSections() {
        return this.smartCollections.refreshSmartCollectionSections(...arguments);
    }

    getSmartCollections(bookmarks) {
        return this.smartCollections.getSmartCollections(...arguments);
    }

    _smartWhyT(key, fallback, vars = {}) {
        return this.smartCollections._smartWhyT(...arguments);
    }

    _getCurrentPageDisplayName() {
        return this.smartCollections._getCurrentPageDisplayName(...arguments);
    }

    _formatSmartWhyLimitSuffix(settingsKey, defaultLimit = 0) {
        return this.smartCollections._formatSmartWhyLimitSuffix(...arguments);
    }

    getSmartCollectionWhyHint(collectionId, category = {}) {
        return this.smartCollections.getSmartCollectionWhyHint(...arguments);
    }

    _evaluateCollection(collection, bookmarks) {
        return this.smartCollections._evaluateCollection(...arguments);
    }

    getSmartStartTodayBookmarks(bookmarks) {
        return this.smartCollections.getSmartStartTodayBookmarks(...arguments);
    }

    getSmartStartKeywordBoosts(hour, day) {
        return this.smartCollections.getSmartStartKeywordBoosts(...arguments);
    }

    parseSmartKeywordList(raw, firstBoost = 4, restBoost = 3) {
        return this.smartCollections.parseSmartKeywordList(...arguments);
    }

    isCurrentPageBookmark(bookmark) {
        return this.smartCollections.isCurrentPageBookmark(...arguments);
    }

    getSmartCollectionSourceBookmarks() {
        return this.smartCollections.getSmartCollectionSourceBookmarks(...arguments);
    }

    getStaleBookmarksList(days) {
        return this.smartCollections.getStaleBookmarksList(...arguments);
    }

    scrollToStaleCollection() {
        return this.smartCollections.scrollToStaleCollection(...arguments);
    }

    _isSmartCollectionPageAllowed(pageIds) {
        return this.smartCollections._isSmartCollectionPageAllowed(...arguments);
    }

    refreshSmartCollectionsAfterOpen(url) {
        return this.smartCollections.refreshSmartCollectionsAfterOpen(...arguments);
    }

    applyBookmarkCategoryMove(bookmarkRefs, categoryId, { notify = true, count } = {}) {
        return this.bookmarkRows.applyBookmarkCategoryMove(...arguments);
    }

    collectBookmarkCategoryIds(bookmarks = []) {
        return this.bookmarkRows.collectBookmarkCategoryIds(...arguments);
    }

    formatMovePopoverCurrentCategoriesHint(categoryIds) {
        return this.bookmarkRows.formatMovePopoverCurrentCategoriesHint(...arguments);
    }

    canonicalBookmarkURLKey(raw) {
        return this.bookmarkRows.canonicalBookmarkURLKey(...arguments);
    }

    resolveBookmarkPageId(bookmark) {
        return this.bookmarkRows.resolveBookmarkPageId(...arguments);
    }

    bookmarkMatchesCanonicalUrl(candidate, bookmark) {
        return this.bookmarkRows.bookmarkMatchesCanonicalUrl(...arguments);
    }

    resolveBookmarkIndex(bookmark) {
        return this.bookmarkRows.resolveBookmarkIndex(...arguments);
    }

    resolveBookmarkIndexOnPage(bookmark, pageId) {
        return this.bookmarkRows.resolveBookmarkIndexOnPage(...arguments);
    }

    populateBookmarkRowView(row, bookmark, categoryId, allowInlineEdit) {
        return this.bookmarkRows.populateBookmarkRowView(...arguments);
    }

    restoreBookmarkRowStatus(row, bookmark) {
        return this.bookmarkRows.restoreBookmarkRowStatus(...arguments);
    }

    resolveBookmarkReference(bookmark) {
        return this.bookmarkRows.resolveBookmarkReference(...arguments);
    }

    isSameBookmarkReference(bookmarkRef, candidate) {
        return this.bookmarkRows.isSameBookmarkReference(...arguments);
    }

    syncEditedBookmarkAcrossCollections(bookmarkRef, previousUrl = '') {
        return this.bookmarkRows.syncEditedBookmarkAcrossCollections(...arguments);
    }

    removeBookmarkFromAllBookmarks(bookmarkRef) {
        return this.bookmarkRows.removeBookmarkFromAllBookmarks(...arguments);
    }

    removeBookmarkByUrl(pageId, url) {
        return this.bookmarkRows.removeBookmarkByUrl(pageId, url);
    }

    restoreBookmarkInAllBookmarks(bookmark, pageId) {
        return this.bookmarkRows.restoreBookmarkInAllBookmarks(...arguments);
    }

    findBookmarkIndexByReference(list, bookmarkRef) {
        return this.bookmarkRows.findBookmarkIndexByReference(...arguments);
    }

    createBookmarkElement(bookmark, categoryId, allowInlineEdit = true) {
        return this.bookmarkRows.createBookmarkElement(...arguments);
    }

    createRecentBookmarkElement(bookmark) {
        return this.bookmarkRows.createRecentBookmarkElement(...arguments);
    }

    syncBookmarkMetadataAcrossViews(updatedBookmark, pageId) {
        return this.bookmarkRows.syncBookmarkMetadataAcrossViews(...arguments);
    }

    syncBookmarkGridA11y() {
        return this.bookmarkRows.syncBookmarkGridA11y(...arguments);
    }

    bookmarkCellId(bookmark, bookmarkIndex, categoryId) {
        return this.bookmarkRows.bookmarkCellId(...arguments);
    }

    _hashForA11yId(value) {
        return this.bookmarkRows._hashForA11yId(...arguments);
    }

    getBookmarkGridElement() {
        return this.bookmarkRows.getBookmarkGridElement(...arguments);
    }

    showMovePopover(anchorEl, bookmark, bookmarkIndex) {
        return this.bookmarkRows.showMovePopover(...arguments);
    }

    showDeletePopover(anchorEl, bookmark, bookmarkIndex) {
        return this.bookmarkRows.showDeletePopover(...arguments);
    }

    showTagPopover(anchorEl, bookmark, bookmarkIndex) {
        return this.bookmarkRows.showTagPopover(...arguments);
    }

    _quickMoveToCategory(bookmark, categoryId) {
        return this.bookmarkRows._quickMoveToCategory(...arguments);
    }

    _closeMovePopover() {
        return this.bookmarkRows._closeMovePopover(...arguments);
    }

    _closeDeletePopover() {
        return this.bookmarkRows._closeDeletePopover(...arguments);
    }

    _closeActionPopovers() {
        return this.bookmarkRows._closeActionPopovers(...arguments);
    }

    _positionActionPopoverBeside(pop, anchorEl) {
        return this.bookmarkRows._positionActionPopoverBeside(...arguments);
    }

    _attachActionPopoverPositioning(pop, anchorEl) {
        return this.bookmarkRows._attachActionPopoverPositioning(...arguments);
    }

    _focusActionPopoverItem(items, idx, { syncAriaSelected = false } = {}) {
        return this.bookmarkRows._focusActionPopoverItem(...arguments);
    }

    _restoreActionPopoverFocus(previousFocus, anchorEl) {
        return this.bookmarkRows._restoreActionPopoverFocus(...arguments);
    }

    /**
     * The bookmark form's handler, with the search bundle fetched first when
     * it is not there yet.
     *
     * The form lives in the search stack, which loads on its own schedule.
     * Every route in -- inbox promote, paste, the toolbar, health and config's
     * edit buttons -- read the handler straight off searchComponent, so in the
     * seconds before the bundle landed each one said "not available" or did
     * nothing. Resolves with undefined only when the bundle cannot load.
     */
    async newBookmarkHandler() {
        const now = this.searchComponent?.commandsComponent?.newCommandHandler;
        if (now) return now;
        await window.SearchLoader?.ensureReady?.();
        return this.searchComponent?.commandsComponent?.newCommandHandler;
    }

    shouldStackDashboardCategories() {
        return this.renderCore.shouldStackDashboardCategories(...arguments);
    }

    getEffectiveColumnsPerRow() {
        return this.renderCore.getEffectiveColumnsPerRow(...arguments);
    }

    shouldPackDashboardColumns() {
        return this.renderCore.shouldPackDashboardColumns(...arguments);
    }

    getNormalizedColumnsPerRow() {
        return this.renderCore.getNormalizedColumnsPerRow(...arguments);
    }

    syncDashboardGridLayout() {
        return this.renderCore.syncDashboardGridLayout(...arguments);
    }

    _distributeDashboardColumnBlocks(container, columnBlocks, { animate = false, gridLayout = null } = {}) {
        return this.renderCore._distributeDashboardColumnBlocks(...arguments);
    }

    renderDashboard(options = {}) {
        const out = this.renderCore.renderDashboard(...arguments);
        // A render rebuilds every row, so an active page filter has to be laid
        // over the new ones or the bar would claim to be filtering nothing.
        this.gridFilter?.reapply?.();
        // The Quick launch corner shows the first of the bookmarks: a pin, a delete or
        // an edit that redraws the page changes which ones those are.
        window.QuickLaunch?.refreshCorner?.();
        return out;
    }

    groupBookmarksByCategory() {
        return this.renderCore.groupBookmarksByCategory(...arguments);
    }

    sortBookmarks(bookmarks) {
        return this.renderCore.sortBookmarks(...arguments);
    }

    initializeCategoryReorder() {
        return this.renderCore.initializeCategoryReorder(...arguments);
    }

    ensureBookmarkDragOverRelay() {
        return this.renderCore.ensureBookmarkDragOverRelay(...arguments);
    }

    initializeDashboardCategoryReorder() {
        return this.renderCore.initializeDashboardCategoryReorder(...arguments);
    }

    toggleAllCategoriesCollapsed() {
        return this.renderCore.toggleAllCategoriesCollapsed(...arguments);
    }

    destroyCategoryReorderInstances() {
        return this.renderCore.destroyCategoryReorderInstances(...arguments);
    }

    destroyDashboardCategoryReorderInstances() {
        return this.renderCore.destroyDashboardCategoryReorderInstances(...arguments);
    }

    _getCategoryLists() {
        return this.renderCore._getCategoryLists(...arguments);
    }

    syncBookmarksFromDom() {
        return this.renderCore.syncBookmarksFromDom(...arguments);
    }

    scheduleCategoryOrderSave() {
        return this.renderCore.scheduleCategoryOrderSave(...arguments);
    }

    async saveCategoryOrder(options = {}) {
        return this.renderCore.saveCategoryOrder(...arguments);
    }

    _startCategoryRename(titleEl, nameSpan, category) {
        return this.renderCore._startCategoryRename(...arguments);
    }

    scheduleBookmarkOrderSave(options = {}) {
        return this.renderCore.scheduleBookmarkOrderSave(...arguments);
    }

    async flushPendingBookmarkSave(options = {}) {
        return this.renderCore.flushPendingBookmarkSave(...arguments);
    }

    async flushPendingCategorySave() {
        return this.renderCore.flushPendingCategorySave(...arguments);
    }

    undoPendingReorder() {
        return this.renderCore.undoPendingReorder(...arguments);
    }

    createCategoryElement(category, bookmarks) {
        return this.renderCore.createCategoryElement(...arguments);
    }
}

window.Dashboard = Dashboard;

// Initialize dashboard when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    new Dashboard();
});