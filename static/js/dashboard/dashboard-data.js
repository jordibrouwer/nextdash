/**
 * Dashboard data — pages, settings, bookmarks loading (phase-1 PR1).
 */
function dashFetch(url, init) {
    return typeof nextDashFetch === 'function' ? nextDashFetch(url, init) : fetch(url, init);
}

class DashboardData {
    /** sessionStorage key prefix for the per-page scroll offset. */
    static SCROLL_KEY_PREFIX = 'nextdash:page-scroll:';

    constructor(dashboard) {
        this.dash = dashboard;
    }

    safeBookmarkOpenHref(url) {
        return window.BookmarkUrlUtils?.safeHttpResourceUrl?.(url) || '';
    }

    samePageId(a, b) {
        return Number(a) === Number(b);
    }

    /** What the reader dragged is saved before a bookmark is added to the page. */
    static async flushBeforeAdd(d, pageId) {
        if (!d || Number(pageId) !== Number(d.currentPageId)) return;
        try { await d.flushPendingDashboardSaves?.(); } catch { /* it reports itself */ }
    }

    /**
     * The add moved the page's revision on, and the list on screen does not
     * have the row yet. A save of that whole list would be accepted and take
     * the new bookmark away, so it is refused until the page is read again.
     */
    static holdPageAfterAdd(d, pageId) {
        if (d && Number(pageId) === Number(d.currentPageId)) window.nextDashPageRevs?.set(Number(pageId), 'unread');
    }

    needsCrossPageBookmarks() {
        const d = this.dash;
        const s = d.settings;
        if (!s) return false;
        if (s.globalShortcuts === true) return true;
        if (s.showTagCollections) return true;
        if (s.showTagCloudButton === true) return true;
        if (s.showSmartTodayCollection !== false && this._smartCollectionFilterNeedsCrossPageData(s.smartTodayPageIds)) {
            return true;
        }
        if (s.showSmartRecentCollection !== false && this._smartCollectionFilterNeedsCrossPageData(s.smartRecentPageIds)) {
            return true;
        }
        if (s.showSmartStaleCollection !== false && this._smartCollectionFilterNeedsCrossPageData(s.smartStalePageIds)) {
            return true;
        }
        if (s.showSmartMostUsedCollection === true && this._smartCollectionFilterNeedsCrossPageData(s.smartMostUsedPageIds)) {
            return true;
        }
        return false;
    }

    needsCrossPageBookmarksAtStartup() {
        const d = this.dash;
        const s = d.settings;
        if (!s) return false;
        if (s.globalShortcuts === true) return true;
        if (s.showTagCollections) return true;
        if (s.showTagCloudButton === true) return true;
        if (s.showSmartRecentCollection !== false && this._smartCollectionFilterNeedsCrossPageData(s.smartRecentPageIds)) {
            return true;
        }
        if (s.showSmartStaleCollection !== false && this._smartCollectionFilterNeedsCrossPageData(s.smartStalePageIds)) {
            return true;
        }
        if (s.showSmartMostUsedCollection === true && this._smartCollectionFilterNeedsCrossPageData(s.smartMostUsedPageIds)) {
            return true;
        }
        return false;
    }

    shouldDeferCrossPageBookmarksLoad() {
        const d = this.dash;
        const s = d.settings;
        if (!s || s.showSmartTodayCollection === false) {
            return false;
        }
        if (this.needsCrossPageBookmarksAtStartup()) {
            return false;
        }
        return this._smartCollectionFilterNeedsCrossPageData(s.smartTodayPageIds);
    }

    // Whether evaluating this collection requires bookmarks from pages other
    // than the current one. NOT the inverse of
    // dashboard-smart-collections.js's _isSmartCollectionPageAllowed — that
    // asks only "is the current page in scope", which is also true for a
    // scope spanning the current page *and* others (still needs cross-page
    // data) and for an empty/all-pages scope (always needs cross-page data).
    // Only the id/index normalization is shared, via
    // dash.smartCollections' helpers.
    _smartCollectionFilterNeedsCrossPageData(pageIds) {
        const sc = this.dash.smartCollections;
        const { currentPageId } = sc._resolveSmartCollectionPageIdentity();
        if (!Array.isArray(pageIds) || pageIds.length === 0) {
            return true;
        }
        const normalizedIds = sc._normalizeSmartCollectionPageIds(pageIds);
        if (normalizedIds.length === 0) {
            return true;
        }
        return !normalizedIds.every((id) => id === currentPageId);
    }

    deferredLoadAllBookmarks() {
        const d = this.dash;
        if (d._deferredAllBookmarksLoadInFlight) {
            return d._deferredAllBookmarksLoadInFlight;
        }
        d._deferredAllBookmarksLoadInFlight = this.loadAllBookmarks()
            .then(() => {
                if (window.BookmarkUrlUtils?.healAllowLocalBookmarksSetting?.(d.settings, d.allBookmarks)) {
                    this.saveSettings({ keys: ['allowLocalBookmarks'] }).catch(() => {});
                }
                if (d.settings?.showSmartTodayCollection !== false) {
                    d.renderDashboard({ animate: false });
                }
                if (d.searchComponent) {
                    d.updateSearchComponent();
                }
            })
            .finally(() => {
                d._deferredAllBookmarksLoadInFlight = null;
            });
        return d._deferredAllBookmarksLoadInFlight;
    }

    async withRetry(task, retries = 2, baseDelayMs = 220) {
        let lastError = null;
        for (let attempt = 0; attempt <= retries; attempt += 1) {
            try {
                return await task();
            } catch (error) {
                lastError = error;
                if (attempt >= retries) break;
                const delayMs = baseDelayMs * (2 ** attempt);
                await new Promise((resolve) => setTimeout(resolve, delayMs));
            }
        }
        throw lastError;
    }

    async loadData(options = {}) {
        const d = this.dash;
        const { skipPageBookmarks = false } = options;
        // Read here: the flag is set further down on the first load too.
        const reload = d._settingsLoaded === true;
        const writeSeqAtStart = d._settingsWriteSeq || 0;
        const writeOnTheWire = d._settingsWriteInFlight || null;
        try {
            const [pagesRes, settingsRes, findersRes] = await Promise.all([
                fetch('/api/pages'),
                // With the token: without it the stored keys come back blank.
                dashFetch('/api/settings'),
                fetch('/api/finders')
            ]);

            if (!pagesRes.ok || !settingsRes.ok || !findersRes.ok) {
                throw new Error('Failed to load dashboard bootstrap data');
            }

            d.pages = await pagesRes.json();
            d.finders = await findersRes.json();
            
            // Load settings from server first
            let serverSettings = await settingsRes.json();

            /*
             * Unless a save from this tab crossed the read.
             *
             * The revision poll reloads settings when another device changed
             * them. Change one here while that read is on the wire and its
             * answer may be from before your save: it replaced d.settings
             * wholesale, so the header went back to the old style while the
             * server held the new one -- and stayed back, because the save had
             * already told the poll there was nothing left to fetch.
             *
             * Which way it went depends on when the write left. Sent after the
             * read, it reached the server after whatever the read saw, and its
             * answer brings back what it did not send (adoptSettingsAnswer): a
             * save sends only what changed here, so the rest of this tab's copy
             * takes the server's values from there. Already on its way
             * when the read left, either could have landed first, so wait for
             * the write and read again.
             * Not on the first load: until then this tab holds only defaults.
             */
            let settingsOutrun = false;
            if (d._settingsLoaded) {
                if ((d._settingsWriteSeq || 0) !== writeSeqAtStart) {
                    settingsOutrun = true;
                } else if (writeOnTheWire) {
                    await writeOnTheWire;
                    const again = await dashFetch('/api/settings');
                    if (again.ok) serverSettings = await again.json();
                    settingsOutrun = (d._settingsWriteSeq || 0) !== writeSeqAtStart;
                }
            }

            if (!settingsOutrun) {
                // Together with the server's settings, so no save in between
                // can send this device's look to every other one.
                if (options.leaveDeviceOnly) {
                    localStorage.setItem('deviceSpecificSettings', 'false');
                }
                // Before anything on the page changes them in place.
                this.rememberServerSettings(serverSettings);
                // Load settings from localStorage or server based on device-specific flag
                // isDeviceSpecificEnabled already reads the flag and survives a
                // browser that refuses storage; the bare read behind it threw
                // there and failed the whole dashboard load.
                let deviceSpecific = window.DeviceSettingsMerge?.isDeviceSpecificEnabled?.() === true;
                if (!deviceSpecific && !window.DeviceSettingsMerge) {
                    try {
                        deviceSpecific = localStorage.getItem('deviceSpecificSettings') === 'true';
                    } catch (_error) {
                        deviceSpecific = false;
                    }
                }
                if (deviceSpecific && window.DeviceSettingsMerge?.mergeServerAndDeviceSettings) {
                    const deviceSettings = window.DeviceSettingsMerge.getDeviceSettingsRaw?.();
                    d.settings = window.DeviceSettingsMerge.mergeServerAndDeviceSettings(serverSettings, deviceSettings);
                } else if (deviceSpecific) {
                    const deviceSettings = localStorage.getItem('dashboardSettings');
                    if (deviceSettings) {
                        try {
                            d.settings = { ...serverSettings, ...JSON.parse(deviceSettings) };
                        } catch {
                            d.settings = serverSettings;
                        }
                    } else {
                        d.settings = serverSettings;
                    }
                } else {
                    d.settings = serverSettings;
                }
                d._settingsLoaded = true;
            }
            window.DiscoverabilityState?.init?.(d.settings.discoverabilityState);
            delete d.settings._sortMigratedPageIds;
            // "Add what it finds straight away" lived in this browser until
            // 15-10-2026; an answer of on given there becomes the setting.
            try {
                const applyNow = localStorage.getItem('nextdash.tagSearch.applyNow');
                if (applyNow !== null) {
                    localStorage.removeItem('nextdash.tagSearch.applyNow');
                    if (applyNow === 'true' && d.settings.tagSearchApplyNow !== true) {
                        d.settings.tagSearchApplyNow = true;
                        void d.saveSettings?.({ keys: ['tagSearchApplyNow'] });
                    }
                }
            } catch { /* a browser refusing storage had nothing kept */ }

            if (!Array.isArray(d.settings.smartRecentPageIds)) {
                d.settings.smartRecentPageIds = [];
            }
            if (!Array.isArray(d.settings.smartTodayPageIds)) {
                d.settings.smartTodayPageIds = [];
            }
            if (!Array.isArray(d.settings.smartStalePageIds)) {
                d.settings.smartStalePageIds = [];
            }
            if (!Array.isArray(d.settings.smartMostUsedPageIds)) {
                d.settings.smartMostUsedPageIds = [];
            }
            // Left out of the response when no collection is wide (omitempty).
            if (!d.settings.collectionColumns || typeof d.settings.collectionColumns !== 'object') {
                d.settings.collectionColumns = {};
            }
            if (typeof d.settings.showSmartRecentCollection === 'undefined') {
                d.settings.showSmartRecentCollection = false;
            }
            if (typeof d.settings.showSmartTodayCollection === 'undefined') {
                d.settings.showSmartTodayCollection = true;
            }
            if (typeof d.settings.showSmartStaleCollection === 'undefined') {
                d.settings.showSmartStaleCollection = false;
            }
            if (typeof d.settings.showSmartMostUsedCollection === 'undefined') {
                d.settings.showSmartMostUsedCollection = false;
            }
            if (typeof d.settings.showRecentButton === 'undefined') {
                d.settings.showRecentButton = true;
            }
            if (typeof d.settings.showCheatSheetButton === 'undefined') {
                d.settings.showCheatSheetButton = true;
            }
            if (typeof d.settings.showEditModeButton === 'undefined') {
                d.settings.showEditModeButton = true;
            }
            if (typeof d.settings.showThemeStudioButton === 'undefined') {
                d.settings.showThemeStudioButton = true;
            }
            if (typeof d.settings.showHomeBar === 'undefined') d.settings.showHomeBar = true;
            if (typeof d.settings.quickLaunchButton === 'undefined') d.settings.quickLaunchButton = true;
            if (typeof d.settings.quickLaunchGesture === 'undefined') d.settings.quickLaunchGesture = true;
            if (typeof d.settings.quickLaunchAutoClose === 'undefined') d.settings.quickLaunchAutoClose = 5;
            if (!Array.isArray(d.settings.quickLaunchHidden)) d.settings.quickLaunchHidden = [];
            if (!Array.isArray(d.settings.quickLaunchAdded)) d.settings.quickLaunchAdded = [];
            if (typeof d.settings.showCollapseAllButton === 'undefined') {
                d.settings.showCollapseAllButton = true;
            }
            if (typeof d.settings.pasteUrlQuickAdd === 'undefined') {
                d.settings.pasteUrlQuickAdd = true;
            }
            // The inbox is always on.
            d.settings.inboxEnabled = true;
            d.settings.pasteUrlQuickAdd = true;
            if (typeof d.settings.showAddBookmarkButton === 'undefined') {
                d.settings.showAddBookmarkButton = true;
            }
            if (typeof d.settings.showLinkPreviewCards === 'undefined') {
                d.settings.showLinkPreviewCards = true;
            }
            if (![100, 150, 250, 400].includes(Number(d.settings.linkPreviewHoverDelayMs))) {
                d.settings.linkPreviewHoverDelayMs = 400;
            }
            // The mode is what the card reads; the boolean is kept in step so
            // everything still holding it — the command palette toggle, the
            // analytics flag — agrees with what the reader chose.
            if (!['off', 'hover', 'keyboard'].includes(String(d.settings.linkPreviewMode || ''))) {
                d.settings.linkPreviewMode = d.settings.showLinkPreviewCards === true ? 'hover' : 'off';
            }
            d.settings.showLinkPreviewCards = d.settings.linkPreviewMode !== 'off';
            if (typeof d.settings.updateCheckEnabled === 'undefined') {
                d.settings.updateCheckEnabled = true;
            }
            if (typeof d.settings.installPingEnabled === 'undefined') {
                d.settings.installPingEnabled = true;
            }
            if (typeof d.settings.showSiteNews === 'undefined') {
                d.settings.showSiteNews = true;
            }
            if (typeof d.settings.packedColumns === 'undefined') {
                d.settings.packedColumns = true;
            }
            d.settings.columnsPerRow = d.getNormalizedColumnsPerRow();
            if (!['comfortable', 'compact', 'dense', 'auto'].includes(String(d.settings.densityMode || ''))) {
                d.settings.densityMode = 'compact';
            }
            if (window.DashboardFont) {
                window.DashboardFont.normalizeFontSettings(d.settings);
            } else if (!d.settings.fontPreset) {
                d.settings.fontPreset = 'source-code-pro';
            }
            if (typeof d.settings.showShortcuts === 'undefined') {
                d.settings.showShortcuts = true;
            }
            // The boolean above became a three-way choice. The store derives it
            // the same way on read, so this only catches a settings object that
            // reached the page without passing through it.
            if (!d.settings.shortcutDisplay) {
                d.settings.shortcutDisplay = d.settings.showShortcuts === false ? 'never' : 'always';
            }
            if (typeof d.settings.showPinIcon === 'undefined') {
                d.settings.showPinIcon = false;
            }
            if (typeof d.settings.showNoteIcon === 'undefined') {
                d.settings.showNoteIcon = true;
            }
            if (typeof d.settings.showStatus === 'undefined') {
                d.settings.showStatus = true;
            }
            if (typeof d.settings.colorizeStatus === 'undefined') {
                d.settings.colorizeStatus = true;
            }
            if (typeof d.settings.showPing === 'undefined') {
                d.settings.showPing = true;
            }
            if (typeof d.settings.showStatusLoading === 'undefined') {
                d.settings.showStatusLoading = false;
            }
            if (typeof window.normalizeStatusOfflineRetries === 'function') {
                d.settings.statusOfflineRetries = window.normalizeStatusOfflineRetries(d.settings.statusOfflineRetries);
            } else {
                d.settings.statusOfflineRetries = 3;
            }
            if (typeof window.normalizeStatusOfflineRetryDelayMs === 'function') {
                d.settings.statusOfflineRetryDelayMs = window.normalizeStatusOfflineRetryDelayMs(d.settings.statusOfflineRetryDelayMs);
            } else {
                d.settings.statusOfflineRetryDelayMs = 450;
            }
            if (typeof window.normalizeStatusRecheckIntervalMinutes === 'function') {
                d.settings.statusRecheckIntervalMinutes = window.normalizeStatusRecheckIntervalMinutes(d.settings.statusRecheckIntervalMinutes);
            } else {
                d.settings.statusRecheckIntervalMinutes = 5;
            }
            if (typeof d.settings.onboardingCompleted === 'undefined') {
                d.settings.onboardingCompleted = true;
            }
            if (!Number.isFinite(Number(d.settings.smartRecentLimit)) || Number(d.settings.smartRecentLimit) < 0) {
                d.settings.smartRecentLimit = 50;
            } else {
                d.settings.smartRecentLimit = Number(d.settings.smartRecentLimit);
            }
            if (!Number.isFinite(Number(d.settings.smartTodayLimit)) || Number(d.settings.smartTodayLimit) < 0) {
                d.settings.smartTodayLimit = 8;
            } else {
                d.settings.smartTodayLimit = Number(d.settings.smartTodayLimit);
            }
            if (!Number.isFinite(Number(d.settings.smartStaleLimit)) || Number(d.settings.smartStaleLimit) < 0) {
                d.settings.smartStaleLimit = 50;
            } else {
                d.settings.smartStaleLimit = Number(d.settings.smartStaleLimit);
            }
            if (!Number.isFinite(Number(d.settings.smartMostUsedLimit)) || Number(d.settings.smartMostUsedLimit) < 0) {
                d.settings.smartMostUsedLimit = 25;
            } else {
                d.settings.smartMostUsedLimit = Number(d.settings.smartMostUsedLimit);
            }
            if (!d.settings.dateFormat) {
                d.settings.dateFormat = 'short-slash';
            }
            if (typeof d.settings.showTime === 'undefined') {
                d.settings.showTime = true;
            }
            if (!['24h', '12h'].includes(String(d.settings.timeFormat || ''))) {
                d.settings.timeFormat = '24h';
            }
            if (typeof d.settings.showWeatherWithDate === 'undefined') {
                d.settings.showWeatherWithDate = false;
            }
            if (!d.settings.weatherSource) {
                d.settings.weatherSource = 'manual';
            }
            if (!d.settings.weatherUnit) {
                d.settings.weatherUnit = 'celsius';
            }
            if (!Number.isFinite(Number(d.settings.weatherRefreshMinutes)) || Number(d.settings.weatherRefreshMinutes) <= 0) {
                d.settings.weatherRefreshMinutes = 30;
            } else {
                d.settings.weatherRefreshMinutes = Number(d.settings.weatherRefreshMinutes);
            }

            // Update document title based on custom title settings
            d.updateDocumentTitle();

            // Page from ?page=<id> or legacy #<1-based index>
            const hash = window.location.hash.substring(1);
            const deepLink = typeof DashboardDeepLink !== 'undefined'
                ? DashboardDeepLink.parseDashboardDeepLink()
                : null;
            let initialPageId = d.pages.length > 0 ? d.pages[0].id : 'default';
            if (deepLink?.pageId != null && d.pages.some((p) => p.id === deepLink.pageId)) {
                initialPageId = deepLink.pageId;
            } else if (hash && /^\d+$/.test(hash)) {
                const pageIndex = parseInt(hash, 10) - 1;
                if (pageIndex >= 0 && pageIndex < d.pages.length) {
                    initialPageId = d.pages[pageIndex].id;
                }
            }
            // A reload (another tab or device changed something) keeps the page
            // the reader is on. The address says less: a view's hash holds no
            // page, and a number is a place in an order that may have changed.
            if (!reload || !d.pages.some((p) => Number(p.id) === Number(d.currentPageId))) {
                if (reload) this.dropPendingPageSaves();
                d.currentPageId = initialPageId;
            }

            await window.DashboardCategorySort?.migrateLegacySortAllPages?.(d);
            
            if (!skipPageBookmarks) {
                // Load bookmarks and categories for initial page
                await this.loadPageBookmarks(d.currentPageId, { animate: true });

                if (this.needsCrossPageBookmarksAtStartup()) {
                    await this.loadAllBookmarks();
                } else {
                    d.allBookmarks = [];
                    if (this.shouldDeferCrossPageBookmarksLoad()) {
                        void this.deferredLoadAllBookmarks();
                    }
                }

                if (this.needsCrossPageBookmarksAtStartup()
                    && window.BookmarkUrlUtils?.healAllowLocalBookmarksSetting?.(d.settings, d.allBookmarks)) {
                    this.saveSettings({ keys: ['allowLocalBookmarks'] }).catch(() => {});
                }

                // Deliberately not consumed here. A deep link points at DOM —
                // a category element, a bookmark row — and none of it exists
                // during loadData(): the grid is rendered by init() afterwards.
                // Following the link at this point found nothing and announced
                // that the category had been deleted, about one sitting in
                // plain sight. init() runs it once the grid is up.

                const initialHash = window.location.hash.substring(1);
                if (initialHash === 'inbox' && d.inbox?.isEnabled?.()) {
                    await d.inbox.openInboxView();
                } else if (initialHash === 'health' || initialHash.startsWith('health/')) {
                    // The Health view's old address: the Bookmarks view, on its filter.
                    await d.health.openHealthView();
                } else if ((initialHash === 'config' || initialHash.startsWith('config/')) && d.config?.isEnabled?.()) {
                    // Bare #config means “open config”, not “open Overview”; a
                    // sectioned hash is an explicit deep link. On cold load, a
                    // stored Shift+H/I location is read here (before the lazy
                    // module loads) so sub-tabs can be buffered on the loader.
                    let section = initialHash === 'config'
                        ? undefined
                        : window.DashboardConfigLoader?.sectionFromHash?.(`#${initialHash}`);
                    if (initialHash === 'config') {
                        const stored = window.DashboardConfigLoader?.loadLastConfigLocation?.();
                        if (stored?.section) {
                            section = stored.section;
                            const prop = DashboardConfigLoader.SUB_TAB_STATE?.[stored.section];
                            if (prop && stored.subTab) {
                                d.config[prop] = stored.subTab;
                            }
                        }
                    }
                    await d.config.openConfigView(section);
                }
            }
        } catch (error) {
            // The switch says it itself.
            if (options.leaveDeviceOnly) throw error;
            const msg = d.language?.t?.('dashboard.loadFailed')
                || 'Failed to load dashboard. Please reload the page.';
            const translated = (typeof msg === 'string' && msg !== 'dashboard.loadFailed') ? msg : 'Failed to load dashboard. Please reload the page.';
            if (window.AppNotification?.showErrorWithReload) {
                window.AppNotification.showErrorWithReload(translated);
            } else {
                d.showErrorNotification(translated, { reload: true });
            }
            throw error;
        }
    }

    loadCollapsedStates() {
        const d = this.dash;
        try {
            const stored = localStorage.getItem('collapsedCategories');
            if (stored) {
                const parsed = JSON.parse(stored);
                // null or a string would make `key in collapsedCategories` throw and abort the render
                d.collapsedCategories = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
            }
        } catch {
            d.collapsedCategories = {};
        }
    }

    saveCollapsedStates() {
        const d = this.dash;
        try {
            localStorage.setItem('collapsedCategories', JSON.stringify(d.collapsedCategories));
        } catch {
            // localStorage unavailable (private browsing, quota exceeded) — state is kept in memory only
        }
    }

    isCurrentPageBookmarksLoad(loadId) {
        const d = this.dash;
        return loadId === d._pageBookmarksLoadId;
    }

    clonePageBookmarks(bookmarks) {
        return (Array.isArray(bookmarks) ? bookmarks : []).map((bookmark) => ({ ...bookmark }));
    }

    /*
     * A category's name is drawn translated, and saved as it was stored.
     *
     * A new page's default category is stored as the key "dashboard.others".
     * The copy held here carried "Overig" in its place, and every category save
     * sends that copy back -- so one drag stored the Dutch word, and switching
     * to English left it Dutch for good. The stored name rides along, with the
     * text it was shown as, and storedCategory() puts it back unless the name
     * was changed since.
     */
    clonePageCategories(categories) {
        const d = this.dash;
        return (Array.isArray(categories) ? categories : []).map((cat) => {
            const shown = d.language.t(cat.name) || cat.name;
            if (shown === cat.name) return { ...cat };
            return { ...cat, name: shown, _storedName: cat.name, _shownName: shown };
        });
    }

    /** A category as the server stores it: see clonePageCategories. */
    static storedCategory(cat) {
        const { _storedName, _shownName, ...row } = cat || {};
        if (_storedName && row.name === _shownName) row.name = _storedName;
        return row;
    }

    getCachedPageData(pageId) {
        const d = this.dash;
        const entry = d._pageDataCache?.get(Number(pageId));
        if (!entry) {
            return null;
        }
        /*
         * An entry with no blocks is not an answer, it is half of one.
         *
         * blocks is null here only when nothing recorded them -- a prefetch
         * that asked for the bookmarks and the categories and stopped, or a
         * load whose block request failed. A page genuinely without widgets
         * still answers with an object, so it is stored as one.
         *
         * Handing that null on made the cache worse than no cache:
         * _applyLoadedPageData guards with `blocks !== undefined`, null walks
         * through it, and the page opened with every widget gone and its block
         * order lost. A miss costs one round trip and draws the page right.
         */
        if (!entry.blocks) {
            return null;
        }
        return {
            bookmarks: this.clonePageBookmarks(entry.bookmarks),
            categories: entry.categories.map((cat) => ({ ...cat })),
            blocks: entry.blocks ? { widgets: [...(entry.blocks.widgets || [])], order: [...(entry.blocks.order || [])] } : null,
        };
    }

    setPageDataCache(pageId, bookmarks, categories, blocks = null) {
        const d = this.dash;
        if (!d._pageDataCache) {
            d._pageDataCache = new Map();
        }
        d._pageDataCache.set(Number(pageId), {
            bookmarks: this.clonePageBookmarks(bookmarks),
            categories: (Array.isArray(categories) ? categories : []).map((cat) => ({ ...cat, name: cat.name })),
            // Cached with the rest, or returning to a page would draw it with
            // no widgets and in the wrong order until something refetched.
            blocks: blocks ? { widgets: blocks.widgets || [], order: blocks.order || [] } : null,
            cachedAt: Date.now(),
        });
    }

    updatePageDataCache(pageId, partial = {}) {
        const d = this.dash;
        const pid = Number(pageId);
        if (!Number.isFinite(pid) || !d._pageDataCache?.has(pid)) {
            return;
        }
        const entry = d._pageDataCache.get(pid);
        if (Array.isArray(partial.bookmarks)) {
            entry.bookmarks = this.clonePageBookmarks(partial.bookmarks);
        }
        if (partial.blocks) {
            entry.blocks = {
                widgets: [...(partial.blocks.widgets || [])],
                order: [...(partial.blocks.order || [])],
            };
        }
        if (Array.isArray(partial.categories)) {
            entry.categories = partial.categories.map((cat) => ({ ...cat }));
        }
        entry.cachedAt = Date.now();
    }

    invalidatePageDataCache(pageId = null) {
        const d = this.dash;
        if (!d._pageDataCache) {
            return;
        }
        if (pageId == null) {
            d._pageDataCache.clear();
            return;
        }
        d._pageDataCache.delete(Number(pageId));
    }

    /**
     * @param {{fresh?: boolean}} [options] fresh: after a write of ours, so the
     *   answer cannot be one an earlier read was already waiting for.
     */
    async fetchDataRevision({ fresh = false } = {}) {
        try {
            const res = await (window.nextDashFetchShared || fetch)('/api/data-revision', { cache: 'no-store', fresh });
            if (!res.ok) {
                return null;
            }
            const body = await res.json();
            const revision = String(body?.revision || '').trim();
            // Stashed rather than returned: every caller wants the data
            // revision, and only the poll cares whether settings moved with it.
            this._lastSettingsRevision = String(body?.settingsRevision || '').trim();
            return revision || null;
        } catch {
            return null;
        }
    }

    /**
     * The page on screen was deleted elsewhere: a move still waiting to be
     * saved would be written over the page that takes its place.
     */
    dropPendingPageSaves() {
        const d = this.dash;
        clearTimeout(d.pendingReorderSave);
        clearTimeout(d._pendingCategorySave);
        clearTimeout(d.pendingPreviewSave);
        d.pendingReorderSave = null;
        d.pendingReorderSnapshot = null;
        d._pendingCategorySave = null;
        d.pendingPreviewSave = null;
    }

    /**
     * @param {{keepPageId?: number}} [options] the page whose cached copy was
     *   just read; the page on screen when it is left out.
     */
    async fetchAndStoreDataRevision({ keepPageId } = {}) {
        const d = this.dash;
        const revision = await this.fetchDataRevision();
        if (revision) {
            // Storing it says every change up to here is known. A change made
            // on another device to another page is in it too, so what this tab
            // still holds of the other pages has to go.
            const prev = String(d._serverDataRevision || '');
            if (prev && prev !== revision) {
                const keep = Number(keepPageId ?? d.currentPageId);
                [...(d._pageDataCache?.keys() || [])].filter((pid) => Number(pid) !== keep)
                    .forEach((pid) => this.invalidatePageDataCache(pid));
            }
            d._serverDataRevision = revision;
        }
        // Seeded once, from the load: the poll only reads a settings change
        // against a revision it already holds, and nothing else set one until a
        // save here -- so the first change made on another device was taken as
        // the starting point and never applied.
        if (!this.dash._serverSettingsRevision && this._lastSettingsRevision) {
            this.dash._serverSettingsRevision = this._lastSettingsRevision;
        }
        return revision;
    }

    /**
     * Compare server data revision with last seen value.
     * @returns {Promise<boolean>} true when revision changed since last sync
     */
    async syncDataRevision({ invalidateOnChange = true } = {}) {
        const revision = await this.fetchDataRevision();
        if (!revision) {
            return false;
        }
        const d = this.dash;
        const prev = String(d._serverDataRevision || '');
        const changed = Boolean(prev && prev !== revision);
        if (changed && invalidateOnChange) {
            this.invalidatePageDataCache();
        }
        d._serverDataRevision = revision;
        return changed;
    }

    /*
     * One at a time. Focus and visibilitychange are throttled to one call per
     * half second, and on a slow server a refresh outlasts that: the second
     * call ran a whole loadData and render alongside the first.
     */
    refreshIfDataRevisionChanged() {
        if (this._revisionRefresh) return this._revisionRefresh;
        this._revisionRefresh = this._refreshIfDataRevisionChangedOnce()
            .finally(() => { this._revisionRefresh = null; });
        return this._revisionRefresh;
    }

    async _refreshIfDataRevisionChangedOnce() {
        const d = this.dash;
        if (!d._bookmarksReady || d.isInlineEditActive?.()) {
            return false;
        }
        // A row in the hand belongs to the list on screen. Before the revision
        // is read, so the change is still new at the next focus.
        if (window.__dragReorderState?.selected?.isConnected) {
            return false;
        }
        const heldData = d._serverDataRevision;
        const heldSettings = d._serverSettingsRevision;
        const changed = await this.syncDataRevision({ invalidateOnChange: true });
        const readData = d._serverDataRevision;
        // Seen is not read: when what changed could not be fetched, the next
        // focus has to find it new again.
        const forgetRevision = () => {
            if (d._serverDataRevision === readData) d._serverDataRevision = heldData;
        };
        let settingsChanged = Boolean(this._lastSettingsRevision)
            && Boolean(d._serverSettingsRevision)
            && this._lastSettingsRevision !== d._serverSettingsRevision;
        // Not while the look studio is open: loading the settings replaced the
        // preview with the stored look under the open panel, and Cancel then put
        // the other device's change back. The revision is left where it was, so
        // the first poll after the studio closes applies the change.
        if (settingsChanged && d._lookStudioCommitted) {
            settingsChanged = false;
            // Remembered for saveSettings: until this change is read, a save
            // from this tab would send the other device's fields back as they were.
            d._settingsChangedElsewhere = true;
        } else {
            d._serverSettingsRevision = this._lastSettingsRevision || d._serverSettingsRevision;
            if (settingsChanged) d._settingsChangedElsewhere = false;
        }

        // A config change on another device used to be invisible here: this poll
        // reloaded bookmarks, inbox and health and never settings, while the
        // revision it polls is hashed over settings.json too. So the second
        // device kept its old chrome — theme, visible buttons, layout — until it
        // was reloaded by hand, having paid for the poll that knew.
        //
        // Routed through the same path a config save uses locally, so there is
        // one way to apply settings rather than two that can drift.
        if (settingsChanged && typeof d.configSync?.refreshAfterConfigSettingsUpdate === 'function') {
            const readSettings = d._serverSettingsRevision;
            try {
                await d.configSync.refreshAfterConfigSettingsUpdate({});
            } catch (error) {
                forgetRevision();
                if (d._serverSettingsRevision === readSettings) d._serverSettingsRevision = heldSettings;
                throw error;
            }
            return true;
        }

        if (!changed) {
            return false;
        }
        // inbox.json and trash.json are in the revision, and their tiles keep
        // one answer until something clears it: a link saved from the
        // extension or another device stayed off the Inbox tile until a reload.
        delete d._widgetInbox;
        delete d._widgetTrash;
        d.renderCore?.refreshWidgets?.('inbox');
        d.renderCore?.refreshWidgets?.('trash');
        // A block in the hand belongs to the layout that is about to be redrawn.
        window.DashboardBlockMover?.finish?.(false);
        const moved = await this.refreshPagesAndFinders();
        const inInbox = () => d.activeView === 'inbox' && Boolean(d.inbox?.isEnabled?.());
        let inboxFailed = false;
        if (inInbox()) {
            // With what changed: without it the list already held was drawn again.
            await d.inbox.loadAndRender({ refresh: true });
            inboxFailed = Boolean(d.inbox.instance?._loadFailed);
        }
        if (d.needsCrossPageBookmarks?.()) {
            await this.loadAllBookmarks();
        }
        // Which page, and whether the Inbox is on screen, is asked now: the
        // reader may have gone to another page while the lists were read.
        const pageId = moved && Number(d.currentPageId) === moved.from ? moved.to : d.currentPageId;
        // The page under the Inbox is read too, and drawn on the way back to it.
        const loaded = await this.loadPageBookmarks(pageId, {
            forceFetch: true, animate: false, quiet: true, skipRender: inInbox,
        });
        if (loaded === false) forgetRevision();
        // The page load took the revision over, the missed Inbox with it.
        if (inboxFailed) d._serverDataRevision = heldData;
        return true;
    }

    /**
     * The page tabs and the finders after a change elsewhere: both are in the
     * revision, and only a full load read them. A page added, renamed or
     * deleted on another device never reached an open tab.
     *
     * Answers with `{from, to}` when the page on screen was deleted: the page to
     * go to is the first one. The id changes with its lists, in loadPageBookmarks --
     * set here, the deleted page's bookmarks stood under the first page, and
     * the next save wrote them over it.
     */
    async refreshPagesAndFinders() {
        const d = this.dash;
        const read = (url) => fetch(url, { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null)).catch(() => null);
        const [pages, finders] = await Promise.all([read('/api/pages'), read('/api/finders')]);
        if (Array.isArray(finders) && JSON.stringify(finders) !== JSON.stringify(d.finders)) {
            d.finders = finders;
            d.updateSearchComponent?.();
        }
        // A page edit in Config that still has to be saved reads the list
        // itself, and keeps what it holds.
        if (!Array.isArray(pages) || !pages.length || !Array.isArray(d.pages)) return null;
        const config = d.config?.instance;
        if ((config?._pagesSavesWaiting || 0) > 0 || config?._pagesUnsaved?.size) return null;
        const known = (list) => list.some((p) => Number(p.id) === Number(d.currentPageId));
        const isKept = Number(d.currentPageId) === Number(window.UnsortedPage?.PAGE_ID);
        const gone = !known(pages) && !isKept;
        if (JSON.stringify(pages) !== JSON.stringify(d.pages)) {
            d.pages.splice(0, d.pages.length, ...pages);
            d.renderPageNavigation?.();
        }
        if (!gone) return null;
        this.dropPendingPageSaves();
        return { from: Number(d.currentPageId), to: Number(pages[0].id) };
    }

    _bookmarkUrlKey(url) {
        if (typeof BookmarkUrlUtils !== 'undefined' && typeof BookmarkUrlUtils.canonicalBookmarkURLKey === 'function') {
            return BookmarkUrlUtils.canonicalBookmarkURLKey(url);
        }
        return String(url || '').trim().toLowerCase();
    }

    _getPageBookmarksFromAll(pageId) {
        const d = this.dash;
        if (!Array.isArray(d.allBookmarks) || d.allBookmarks.length === 0) {
            return null;
        }
        const pid = Number(pageId);
        return d.allBookmarks.filter((bookmark) => Number(bookmark.pageId) === pid);
    }

    _bookmarkTagsKey(tags) {
        if (!Array.isArray(tags)) {
            return '';
        }
        return tags
            .map((tag) => String(tag).trim().toLowerCase())
            .filter(Boolean)
            .sort()
            .join('\0');
    }

    // Field set mirrors the Go side's bookmarkContentFingerprint and
    // bookmarkSettingsFingerprint
    // (activity_bookmark.go) — kept in sync by hand, since a field one side
    // treats as content and the other omits would let a real change through
    // undetected. Encoding (case-folding, tag sort order) differs from Go's
    // fingerprint because this one only ever compares against itself.
    _bookmarkStaleFingerprint(bookmark) {
        const name = String(bookmark?.name ?? '').trim();
        const shortcut = String(bookmark?.shortcut ?? '').trim().toUpperCase();
        // As written: the key drops what follows the #, which is part of the
        // address of an app routed by it.
        const url = String(bookmark?.url ?? '').trim();
        const category = String(bookmark?.category ?? '').trim();
        const tags = this._bookmarkTagsKey(bookmark?.tags);
        const pinned = bookmark?.pinned ? '1' : '0';
        const checkStatus = bookmark?.checkStatus ? '1' : '0';
        const icon = String(bookmark?.icon ?? '').trim();
        const note = String(bookmark?.note ?? '').trim();
        // What the server leaves out when empty reads the same as false, 0 or ''.
        const settings = ['iconMode', 'monitor', 'monitorIntervalMinutes', 'expectText', 'expectTextAbsent',
            'expectStatus', 'checkUrl', 'credentialId', 'allowInsecureTls', 'watchDrift', 'notifyMuted', 'dependsOn',
            'featured', 'pinnedUntil'].map((key) => String(bookmark?.[key] || ''));
        const ignored = bookmark?.healthIgnored?.length ? JSON.stringify(bookmark.healthIgnored) : '';
        return [name, url, shortcut, category, tags, pinned, checkStatus, icon, note, ...settings, ignored].join('\x01');
    }

    isPageBookmarksStale(pageId, bookmarks) {
        const fromAll = this._getPageBookmarksFromAll(pageId);
        if (!fromAll) {
            return false;
        }
        const current = Array.isArray(bookmarks) ? bookmarks : [];
        if (fromAll.length !== current.length) {
            return true;
        }
        const currentByUrl = new Map(current.map((bookmark) => [
            this._bookmarkUrlKey(bookmark.url),
            this._bookmarkStaleFingerprint(bookmark),
        ]));
        return fromAll.some((bookmark) => {
            const key = this._bookmarkUrlKey(bookmark.url);
            if (!currentByUrl.has(key)) {
                return true;
            }
            return currentByUrl.get(key) !== this._bookmarkStaleFingerprint(bookmark);
        });
    }

    invalidateStalePageCaches(pageId = null) {
        const d = this.dash;
        if (!d._pageDataCache?.size) {
            return;
        }
        const pageIds = pageId == null
            ? [...d._pageDataCache.keys()]
            : [Number(pageId)];
        pageIds.forEach((pid) => {
            const entry = d._pageDataCache.get(pid);
            if (entry && this.isPageBookmarksStale(pid, entry.bookmarks)) {
                d._pageDataCache.delete(pid);
            }
        });
    }

    schedulePageBookmarksHealIfNeeded() {
        const d = this.dash;
        // Healing repairs the page grid; the full-container views don't show it.
        if (!d.isBookmarksView()) {
            return;
        }
        const pid = Number(d.currentPageId);
        if (!Number.isFinite(pid) || pid < 1) {
            return;
        }
        if (!this.isPageBookmarksStale(pid, d.bookmarks)) {
            return;
        }
        if (d._pageBookmarksHealInFlight) {
            return;
        }
        d._pageBookmarksHealInFlight = true;
        void this.loadPageBookmarks(pid, { forceFetch: true, animate: false, quiet: true })
            .finally(() => {
                d._pageBookmarksHealInFlight = false;
            });
    }

    async prefetchPageData(pageId) {
        const d = this.dash;
        const pid = Number(pageId);
        if (!Number.isFinite(pid) || pid === Number(d.currentPageId)) {
            return;
        }
        if (d._pageDataCache?.has(pid) || d._pagePrefetchInFlight?.has(pid)) {
            return;
        }
        d._pagePrefetchInFlight.add(pid);
        try {
            // The blocks come in the same round as the rest, for the reason
            // loadPageBookmarks gives: they decide what is drawn and in what
            // order, and an entry without them is not a page.
            const [bookmarksRes, categoriesRes, blocksRes] = await Promise.all([
                fetch(`/api/bookmarks?page=${pid}`),
                fetch(`/api/categories?page=${pid}`),
                fetch(`/api/pages/${pid}/blocks`),
            ]);
            if (!bookmarksRes.ok || !categoriesRes.ok || !blocksRes.ok) {
                return;
            }
            const bookmarks = await bookmarksRes.json();
            const categories = await categoriesRes.json();
            window.nextDashPageRevs?.take(pid, bookmarksRes, categoriesRes);
            // Half a page is not worth caching: getCachedPageData would refuse
            // it anyway, and leaving no entry lets the next hover try again.
            const blocks = await blocksRes.json().catch(() => null);
            if (!blocks) {
                return;
            }
            this.setPageDataCache(pid, bookmarks, categories, blocks);
        } catch {
            // Best-effort prefetch.
        } finally {
            d._pagePrefetchInFlight.delete(pid);
        }
    }

    // Full-container views (inbox/health/config) replace the entire dashboard
    // layout. _applyLoadedPageData must not yank the user out of one, or
    // rewrite the hash out from under it, while its data loaded in the
    // background — checked with three signals below because each alone has a
    // blind spot. Every view's identity — its name, its layout class, and how
    // to recognize its hash — lives in exactly this one table so a new
    // full-container view is one row here, not three separate edits to keep
    // in sync by hand. (The original deep-link bug this guards against was
    // exactly that shape: one of several places that needed updating for a
    // view got missed.)
    static FULL_CONTAINER_VIEWS = [
        {
            view: 'inbox',
            layoutClass: 'inbox-layout',
            matchesHash: (hash) => hash === '#inbox',
            isEnabled: (d) => Boolean(d.inbox?.isEnabled?.()),
        },
        {
            view: 'config',
            layoutClass: 'config-layout',
            // Config deep links carry a section (#config/appearance), so match
            // the prefix rather than the bare hash the other two views use.
            matchesHash: (hash) => hash === '#config' || hash.startsWith('#config/'),
            isEnabled: (d) => Boolean(d.config?.isEnabled?.()),
        },
        {
            // Bookmarks, full size (#bookmarks). 'library' because 'bookmarks'
            // is the grid's own view id; drawn by the config module.
            view: 'library',
            layoutClass: 'library-layout',
            // #health and #unsorted too: the old addresses of the Health view
            // and the Inbox's Kept tab, which lead here -- a load finishing
            // before that redirect must not rewrite it to the page number.
            matchesHash: (hash) => hash === '#bookmarks' || hash.startsWith('#bookmarks/') || hash.startsWith('#bookmarks?')
                || hash === '#health' || hash.startsWith('#health/') || hash === '#unsorted',
            isEnabled: (d) => Boolean(d.config?.isEnabled?.()),
        },
        {
            view: 'docker',
            layoutClass: 'docker-layout',
            // #docker/<name> selects and opens a container, same shape as
            // health's own sub-hash.
            matchesHash: (hash) => hash === '#docker' || hash.startsWith('#docker/') || hash.startsWith('#docker?'),
            // No settings gate of its own yet — reachability is the socket and
            // control env vars the view itself checks, not something this
            // table can see — so always true, same as health's would be with
            // no setting behind it.
            isEnabled: () => true,
        },
        {
            // One machine through a Glances widget: #glances/<section>?w=&p=.
            view: 'glances',
            layoutClass: 'glances-layout',
            matchesHash: (hash) => hash === '#glances' || hash.startsWith('#glances/') || hash.startsWith('#glances?'),
            isEnabled: () => true,
        },
        {
            view: 'tags',
            layoutClass: 'tag-view-layout',
            // #tag/a+b: a tag's view, opened from the hash once the grid is up;
            // #tags, every bookmark with no tag picked.
            matchesHash: (hash) => hash === '#tags' || hash.startsWith('#tag/'),
            isEnabled: () => true,
        },
    ];

    /**
     * Remember where the user was on the page they are leaving.
     *
     * Read before the grid is swapped out — once renderDashboard has run, the
     * document height belongs to the new page and window.scrollY has already
     * been clamped to it.
     */
    rememberScrollForPage(pageId) {
        const d = this.dash;
        if (!Number.isFinite(pageId) || pageId <= 0 || d.activeView !== 'bookmarks') {
            return;
        }
        if (!d._pageScrollPositions) {
            d._pageScrollPositions = new Map();
        }
        const offset = window.scrollY || 0;
        d._pageScrollPositions.set(pageId, offset);
        // Also in sessionStorage, so the position survives a reload and a return
        // from Health, Inbox or config — the memory in the Map only ever lasted
        // as long as the page object did.
        if (!this.rememberScrollEnabled()) return;
        try {
            sessionStorage.setItem(`${DashboardData.SCROLL_KEY_PREFIX}${pageId}`, String(Math.round(offset)));
        } catch {
            // Private mode, or a full quota: losing the offset is not worth an error.
        }
    }

    /** Off puts the grid back to landing at the top on every arrival. */
    rememberScrollEnabled() {
        return this.dash.settings?.rememberScrollPosition !== false;
    }

    /**
     * Consume the remembered offset for a page, if there is one.
     *
     * Consumed, not just read: the offset describes one particular departure,
     * and leaving it behind would make a later deliberate visit to that page
     * land halfway down for no reason the user can see.
     */
    takeRememberedScroll(pageId) {
        const key = Number(pageId);
        if (!this.rememberScrollEnabled()) {
            this.dash._pageScrollPositions?.delete(key);
            return 0;
        }
        // Consumed from both stores, whichever one answered. The comment above
        // has always said this and the code never did it: the offset stayed in
        // the Map and in sessionStorage, so every later visit to that page --
        // deliberate, from a tab, from a shortcut -- jumped to where you once
        // left it, with nothing on screen explaining why.
        const stored = this.dash._pageScrollPositions?.get(key);
        this.dash._pageScrollPositions?.delete(key);
        let fromStorage = 0;
        try {
            const raw = sessionStorage.getItem(`${DashboardData.SCROLL_KEY_PREFIX}${key}`);
            const parsed = Number(raw);
            fromStorage = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
            sessionStorage.removeItem(`${DashboardData.SCROLL_KEY_PREFIX}${key}`);
        } catch {
            fromStorage = 0;
        }
        // The Map is the fast path within one session; sessionStorage is what
        // survives a reload or a trip through another view.
        return Number.isFinite(stored) ? stored : fromStorage;
    }

    _applyLoadedPageData(targetPageId, bookmarks, categories, options = {}) {
        const d = this.dash;
        const { skipRender = false, animate = false } = options;
        const previousPageId = Number(d.currentPageId);
        if (previousPageId !== targetPageId) {
            this.rememberScrollForPage(previousPageId);
        }
        // Three signals, because each alone has a blind spot:
        //  - the hash, for startup: the initial page load runs before #health/#inbox
        //    is consumed, so activeView is still 'bookmarks' and writing #<n> here
        //    would destroy the deep link before anything acted on it;
        //  - activeView, for the ordinary case;
        //  - the layout class, because this runs several awaits deep: a load that
        //    started while the grid was up can land after the user has opened a view,
        //    and would then rewrite the hash from #inbox back to #1.
        const layoutEl = document.getElementById('dashboard-layout');
        const hash = window.location.hash;
        const preserveView = DashboardData.FULL_CONTAINER_VIEWS.some(({ view, layoutClass, matchesHash, isEnabled }) => (
            matchesHash(hash)
                || Boolean(layoutEl?.classList.contains(layoutClass))
                || (d.activeView === view && isEnabled(d))
        ));

        // A freshly created empty category is held on screen against the
        // "hide empty categories" setting; that only applies to the page it was
        // made on, so leaving the page drops the pin.
        if (Number.isFinite(previousPageId) && previousPageId !== targetPageId) {
            d.pinnedEmptyCategoryId = null;
        }

        d.bookmarks = bookmarks;
        d.categories = this.clonePageCategories(categories);
        /*
         * The page's widgets and the order its blocks are drawn in.
         *
         * Both replaced together, and both cleared when the answer did not
         * arrive: an order left over from the previous page would arrange this
         * one's categories by ids that mean nothing here.
         */
        //
        // undefined means the block list was not answered for -- a dropped
        // request on a slow link. Emptying the page on that turned a lost
        // request into "this page has no widgets", which is why they sometimes
        // vanished on a reload. On the same page, keep what is on screen and
        // let the next load correct it; on a switch, what is on screen is the
        // other page's, and is cleared. A real answer, including one that
        // genuinely carries no widgets, still replaces them.
        const blocks = options.blocks;
        if (blocks !== undefined) {
            d.widgets = Array.isArray(blocks?.widgets) ? blocks.widgets : [];
            d.blockOrder = Array.isArray(blocks?.order) ? blocks.order : [];
            d._blocksPageId = targetPageId;
        } else if (d._blocksPageId != null && Number(d._blocksPageId) !== targetPageId) {
            // Not answered, on a switch: what is on screen is the page being
            // left, and it was drawn here as this one's. Nothing is better than
            // that; the next load brings this page's own.
            d.widgets = [];
            d.blockOrder = [];
        }
        // _blocksPageId still names the page the last answer was for. After an
        // unanswered switch that is another page: the writes that send the
        // whole list (saveWidgetPatch, the block order) check it, or a save
        // here would write that page's widgets over this one's.
        // 'default' is the placeholder the instance is constructed with,
        // before the first page has actually loaded — that first load is not
        // a switch away from anything, so it does not count as nav.
        if (d.currentPageId !== 'default' && d.currentPageId !== targetPageId) {
            window.nextdashTrackNav?.('page');
        }
        const switchedFrom = d.currentPageId;
        d.currentPageId = targetPageId;
        if (switchedFrom !== 'default' && switchedFrom !== targetPageId) {
            document.dispatchEvent(new CustomEvent('nextdash:page-switched', { detail: { pageId: targetPageId } }));
        }
        if (!preserveView) {
            d.setActiveView('bookmarks');
        }
        const pageIndex = d.pages.findIndex((p) => Number(p.id) === targetPageId);
        if (!preserveView && pageIndex !== -1) {
            window.location.hash = `#${pageIndex + 1}`;
        }

        const page = d.pages.find((p) => Number(p.id) === targetPageId);
        if (page) {
            d.updatePageTitle(page.name);
        }
        d.updateMiniStatusLine();
        d.updateDocumentTitle();

        if (d.searchComponent) {
            d.updateSearchComponent();
            if (!skipRender) {
                /*
                 * Arriving on another page starts at the top; reloading the page
                 * you are on stays where you are.
                 *
                 * Both cases come through here, and both used to scroll to the
                 * top first. For a page switch that is right — the offset
                 * belongs to the page being left, and the one being opened has
                 * its own remembered place. For a reload of the same page it is
                 * not: the revision poll refreshes on every focus and
                 * visibilitychange, and a monitored check writing a sample is
                 * enough to change the revision, so switching to another window
                 * and back threw the reader to the top of their own dashboard.
                 */
                const samePage = previousPageId === targetPageId;
                const restoreTo = samePage
                    ? (window.scrollY || 0)
                    : this.takeRememberedScroll(targetPageId);
                if (!samePage) {
                    window.scrollTo({ top: 0, behavior: 'instant' });
                }
                d.renderDashboard({ animate });
                // After the render, or there is nothing tall enough to scroll to
                // yet. A page that has since grown shorter clamps itself, and a
                // masonry grid measures a frame later still -- so the offset is
                // put back until it holds rather than once.
                if (restoreTo > 0) {
                    const settle = () => {
                        if (Math.abs((window.scrollY || 0) - restoreTo) <= 1) return false;
                        window.scrollTo({ top: restoreTo, behavior: 'instant' });
                        return true;
                    };
                    let attempts = 0;
                    const again = () => {
                        if (attempts >= 4 || !settle()) return;
                        attempts += 1;
                        requestAnimationFrame(again);
                    };
                    requestAnimationFrame(again);
                }

                if (d.keyboardNavigation) {
                    if (d.keyboardNavigation.isNavigating()) {
                        d.keyboardNavigation.resetToFirst();
                    } else {
                        d.keyboardNavigation.clearSelection();
                    }
                }
            }
        }

        d.setActivePageNavButton(targetPageId);

        const skipPageThemeRotate = d._pageNavIncludesViewChange === true;
        if (skipPageThemeRotate) {
            d._pageNavIncludesViewChange = false;
        }
        if (
            !skipPageThemeRotate
            && Number.isFinite(previousPageId)
            && previousPageId !== targetPageId
            && d.isBookmarksView()
        ) {
            d.visual?.onDashboardPageChanged?.(previousPageId, targetPageId);
        }

        d._bookmarksReady = true;
        this.reportHostSeen();
        if (d._pendingRecentModalRefresh && d.isRecentBookmarksModalOpen()) {
            d._pendingRecentModalRefresh = false;
            d._fillRecentBookmarksModal();
        }
    }

    /**
     * The host this dashboard was opened on, told to the server once per load
     * when it changed: links that app discovery makes to a container's port
     * then open where the Containers view's links open.
     */
    reportHostSeen() {
        const d = this.dash;
        if (this._hostSeenReported || !d?.settings) return;
        this._hostSeenReported = true;
        const host = String(window.location.hostname || '').replace(/^\[|\]$/g, '');
        if (!host || host === d.settings.dockerHostSeen) return;
        d.settings.dockerHostSeen = host;
        const api = typeof window.nextDashFetch === 'function' ? window.nextDashFetch : fetch;
        // The answer is read, though nothing uses it: a body left unread kept
        // the request open, so the page never went quiet on the network.
        Promise.resolve(api('/api/discovery/host-seen', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host }),
        })).then((res) => res?.text?.()).catch(() => {});
    }

    async loadPageBookmarks(pageId, options = {}) {
        const d = this.dash;
        const {
            rethrow = false,
            skipInlineEditConfirm = false,
            // True, or a function asked at the moment of drawing.
            skipRender = false,
            animate = false,
            forceFetch = false,
            /*
             * A load nobody asked for stays quiet when it fails.
             *
             * The heal after a render and the revision poll both reload the page
             * behind the reader's back, at whatever moment they happen to run --
             * a restarted container, a laptop waking up, a tailnet reconnecting.
             * Each failure raised a toast for something that repairs itself on
             * the next render, so a moment's interruption read as a fault in the
             * page. A load the reader started -- opening a page, pressing Retry
             * -- still says so, because there they are waiting for an answer.
             */
            quiet = false,
        } = options;
        const targetPageId = Number(pageId);
        if (!Number.isFinite(targetPageId)) {
            if (rethrow) {
                throw new Error('Invalid page id for loadPageBookmarks');
            }
            return false;
        }

        if (!skipInlineEditConfirm && d.isInlineEditActive() && d.hasInlineEditUnsavedChanges()) {
            if (!(await d.confirmInlineEditBeforeNavigation())) {
                if (rethrow) {
                    throw new Error('loadPageBookmarks cancelled: unsaved inline edits');
                }
                return false;
            }
        }

        // A background reload never cancels one the reader started. Sharing
        // the load id, the revision poll on window focus bumped it after a tab
        // click, the click's load gave up, and the old page was redrawn.
        if (quiet && (d._foregroundPageLoads || 0) > 0) {
            return false;
        }
        // A note being written goes with its page. Left by Back or a swipe, no
        // click took the focus away first, and by the time the page was drawn
        // its widgets were gone: the save found nothing to save to.
        const writing = document.activeElement;
        if (!quiet && targetPageId !== Number(d.currentPageId) && writing?.matches?.('.dashboard-widget-note-area')) {
            writing.blur();
        }
        const loadId = ++d._pageBookmarksLoadId;
        d.renderCore?.forgetBlockMoveOnLeave?.(targetPageId);
        if (!quiet) {
            d._foregroundPageLoads = (d._foregroundPageLoads || 0) + 1;
        }

        try {
            d._abortInlineEditForRender();
            await d.flushPendingDashboardSaves();
            if (!this.isCurrentPageBookmarksLoad(loadId)) {
                return false;
            }

            let useForceFetch = forceFetch;
            if (!useForceFetch) {
                const revisionChanged = await this.syncDataRevision({ invalidateOnChange: true });
                if (revisionChanged) {
                    useForceFetch = true;
                }
            }

            let bookmarks;
            let categories;
            let blocks = null;
            let cached = !useForceFetch ? this.getCachedPageData(targetPageId) : null;
            if (cached && this.isPageBookmarksStale(targetPageId, cached.bookmarks)) {
                this.invalidatePageDataCache(targetPageId);
                cached = null;
            }
            if (cached) {
                bookmarks = cached.bookmarks;
                categories = cached.categories;
                blocks = cached.blocks;
            } else {
                const [bookmarksRes, categoriesRes, blocksRes] = await Promise.all([
                    fetch(`/api/bookmarks?page=${targetPageId}`),
                    fetch(`/api/categories?page=${targetPageId}`),
                    // In the same round rather than after it: the blocks decide
                    // what is drawn and in what order, so fetching them later
                    // would mean rendering once without them and again with.
                    fetch(`/api/pages/${targetPageId}/blocks`),
                ]);

                if (!this.isCurrentPageBookmarksLoad(loadId)) {
                    return false;
                }
                if (!bookmarksRes.ok || !categoriesRes.ok) {
                    // Named, because "it failed" is what the reader was left
                    // with: a 500 from the server, a 401 after a token change
                    // and a container that is not there yet all read alike.
                    const failed = !bookmarksRes.ok ? bookmarksRes : categoriesRes;
                    throw new Error(`HTTP ${failed.status}`);
                }

                bookmarks = await bookmarksRes.json();
                categories = await categoriesRes.json();
                // What the lists were read at, for the saves made from them.
                window.nextDashPageRevs?.take(targetPageId, bookmarksRes, categoriesRes);
                // A failure here is not a failure of the page: widgets are an
                // addition, and a dashboard that will not load because a block
                // list could not be read is a worse trade than one without its
                // widgets for a moment.
                //
                // But null has to mean "not answered", not "no widgets": it used
                // to reach _applyLoadedPageData as an empty widget list, so one
                // dropped request emptied the page of its widgets until the next
                // reload. Undefined says the answer never came, and the widgets
                // already on screen are kept.
                blocks = blocksRes.ok ? await blocksRes.json().catch(() => undefined) : undefined;
                if (!this.isCurrentPageBookmarksLoad(loadId)) {
                    return false;
                }
                this.setPageDataCache(targetPageId, bookmarks, categories, blocks);
            }
            await this.fetchAndStoreDataRevision({ keepPageId: targetPageId });
            // A later load may have started while the revision was on its way:
            // the older one drew its page over the newer and moved the hash
            // back to it.
            if (!this.isCurrentPageBookmarksLoad(loadId)) {
                return false;
            }

            this._applyLoadedPageData(targetPageId, bookmarks, categories, {
                skipRender: typeof skipRender === 'function' ? skipRender() : skipRender, animate, blocks,
            });
            return true;
        } catch (error) {
            if (!this.isCurrentPageBookmarksLoad(loadId)) {
                return false;
            }
            if (rethrow) {
                throw error;
            }
            const reason = String(error?.message || '').trim();
            if (quiet) {
                // Console rather than screen: this one is worth finding when
                // something is wrong, and not worth interrupting for.
                console.warn('nextDash: background page load failed', reason || error);
                return false;
            }
            const base = d.formatDashboardLabel(
                'loadPageBookmarksFailed', {}, 'Failed to load bookmarks for this page.');
            d.showErrorNotification(
                reason ? `${base} (${reason})` : base,
                {
                    retry: () => this.loadPageBookmarks(targetPageId),
                }
            );
            return false;
        } finally {
            if (!quiet) {
                d._foregroundPageLoads -= 1;
            }
        }
    }

    loadAllBookmarks(options = {}) {
        const d = this.dash;
        const loadId = (d._allBookmarksLoadId = (d._allBookmarksLoadId || 0) + 1);
        d._allBookmarksLoad = this._loadAllBookmarksOnce(loadId, options);
        return d._allBookmarksLoad;
    }

    async _loadAllBookmarksOnce(loadId, options = {}) {
        const d = this.dash;
        const { rethrow = false } = options;
        try {
            const allBookmarksRes = await fetch('/api/bookmarks?all=true');
            if (!allBookmarksRes.ok) {
                throw new Error('Failed to load all bookmarks');
            }
            /*
             * Split on the way in, so every surface that reads allBookmarks is
             * right by construction.
             *
             * A bookmark kept from the inbox lives on the hidden unsorted page
             * and belongs to one view. It was reaching config's bookmark list,
             * the tag cloud, the smart collections and the health badge simply
             * because they all read this array -- gating each of them would be
             * a dozen places to remember and one to forget. The unsorted rows
             * are kept beside it instead, for the two surfaces that may see
             * them: the Unsorted view, and search when the reader allows it.
             */
            const loaded = await allBookmarksRes.json();
            // A newer load started while this one was on its way: its answer
            // is the newer one. Several callers do not wait, so two can be in
            // flight, and the older landing last dropped a bookmark just added.
            // Its caller waits for that one instead, so it reads the list it
            // was waiting for.
            if (loadId !== d._allBookmarksLoadId) {
                return d._allBookmarksLoad;
            }
            const rows = Array.isArray(loaded) ? loaded : [];
            const isUnsorted = (bookmark) => window.UnsortedPage?.isUnsorted?.(bookmark) === true;
            // The starter links are not the user's own, so they do not count.
            window.Celebrate?.bookmarkCount(rows.filter((bookmark) => bookmark.example !== true).length);
            d.allBookmarks = rows.filter((bookmark) => !isUnsorted(bookmark));
            d.unsortedBookmarks = rows.filter(isUnsorted);
            // Its answers are kept by position in the list that was just replaced.
            window.TagSuggestLive?.invalidate?.();
            window.TagSuggestLive?.autoSearch?.(d);
            // Startup skips this whole load when no setting needs other pages'
            // bookmarks; readers of unsortedBookmarks (the Unsorted widget) ask
            // this flag before trusting an empty list.
            d._unsortedLoaded = true;
            d.pageNav?.updateInboxTabBadge?.();
            this.invalidateStalePageCaches();

            const currentPageId = Number(d.currentPageId);
            // A page deleted on another device is about to be left; asking for
            // it again only brings a 404.
            const deleted = Array.isArray(d.pages) && d.pages.length > 0
                && currentPageId !== Number(window.UnsortedPage?.PAGE_ID)
                && !d.pages.some((page) => Number(page.id) === currentPageId);
            if (Number.isFinite(currentPageId) && !deleted
                && this.isPageBookmarksStale(currentPageId, d.bookmarks)
                && !d._pageBookmarksHealInFlight) {
                await this.loadPageBookmarks(currentPageId, {
                    forceFetch: true,
                    skipRender: true,
                    rethrow: options.rethrow,
                });
            }

            // Update search component with all bookmarks
            if (d.searchComponent) {
                d.updateSearchComponent();
            }
        } catch (error) {
            // Superseded: the newer load answers, failure or not.
            if (loadId !== d._allBookmarksLoadId) {
                return d._allBookmarksLoad;
            }
            if (rethrow) {
                throw error;
            }
            d.showErrorNotification(
                d.formatDashboardLabel('refreshGlobalShortcutsFailed', {}, 'Failed to refresh global shortcuts.'),
                {
                    retry: () => this.loadAllBookmarks(),
                }
            );
        }
    }

    /**
     * Reload bookmark data and repaint every surface that reads it — grid, config
     * bookmarks list, inbox, search — after add/edit/delete.
     */
    async refreshAfterBookmarkMutation(options = {}) {
        const d = this.dash;
        const pageIds = this._bookmarkMutationPageIds(options);
        const {
            animate = false,
            repaintActiveView = true,
            despiteModal = false,
        } = options;

        pageIds.forEach((pid) => this.invalidatePageDataCache(pid));
        d.renderCore?.refreshBookmarkTiles?.();

        await this.loadAllBookmarks();

        const currentPageId = Number(d.currentPageId);
        if (pageIds.includes(currentPageId)) {
            await this.loadPageBookmarks(currentPageId, {
                forceFetch: true,
                animate,
                skipInlineEditConfirm: true,
                skipRender: true,
            });
        }

        await this.fetchAndStoreDataRevision();

        d.updateSearchComponent?.();

        if (repaintActiveView) {
            this.repaintBookmarkMutationSurfaces({ animate, despiteModal });
        } else {
            d.config?.repaintBookmarksList?.();
        }

        d.updateHealthBadge?.();
    }

    _bookmarkMutationPageIds(options = {}) {
        const d = this.dash;
        if (Array.isArray(options.pageIds) && options.pageIds.length > 0) {
            return [...new Set(
                options.pageIds
                    .map((id) => Number(id))
                    .filter((id) => Number.isFinite(id) && id > 0)
            )];
        }
        const single = Number(options.pageId ?? d.currentPageId);
        return Number.isFinite(single) && single > 0 ? [single] : [];
    }

    repaintBookmarkMutationSurfaces({ animate = false, despiteModal = false } = {}) {
        const d = this.dash;

        d.config?.repaintBookmarksList?.();

        // Not `incremental: false`. Every add/edit/delete/move/tag change comes
        // through here, and forcing the full rebuild threw away the grid, every
        // DragReorder instance, the scroll position and the focused row for
        // what is usually a single changed row. The incremental path decides
        // for itself: canAttemptDataPatch() bails on a layout-settings change
        // and categoryStructureMatches() bails when categories were added,
        // removed or reordered, both falling through to the full render below.
        const renderOpts = { animate, despiteModal };

        if (d.activeView === 'inbox' && d.inbox?.isEnabled?.()) {
            if (d.isInlineEditActive() && !despiteModal) {
                return;
            }
            d.inbox.render?.();
            return;
        }
        // The Bookmarks view ('library') is the config module's too.
        if ((d.activeView === 'config' || d.activeView === 'library') && d.config?.isEnabled?.()) {
            if (d.isInlineEditActive() && !despiteModal) {
                return;
            }
            d.config.render?.();
            return;
        }
        d.renderDashboard?.(renderOpts);
    }

    /**
     * Refresh dashboard data after a bookmark was added/updated on a page.
     * Invalidates the per-page cache so category columns match smart collections.
     */
    async refreshAfterBookmarkAdded(pageId, options = {}) {
        return this.refreshAfterBookmarkMutation({ ...options, pageId });
    }

    /**
     * A repaired or converted address moves along in the settings that hold
     * bookmark addresses, on the server. Read those here too, or this tab goes
     * on with the old address and a later save of one of them puts it back.
     */
    async adoptMovedAddresses() {
        try {
            const res = await fetch('/api/settings', { cache: 'no-store' });
            if (!res.ok) return;
            const fresh = await res.json();
            const moved = {};
            for (const key of ['quickLaunchAdded', 'quickLaunchHidden', 'dockerBookmarkLinks']) {
                if (fresh?.[key] !== undefined) moved[key] = fresh[key];
            }
            this.adoptSettingsAnswer(moved, {}, {
                partial: true, deviceOnly: window.DeviceSettingsMerge?.isDeviceSpecificEnabled?.() === true,
            });
        } catch { /* read again on the next load */ }
    }

    /**
     * What the server last said each setting was, as JSON, for saveSettings.
     *
     * Kept as strings, not as the object: d.settings is that object on the
     * first load, and the page goes on to change it in place.
     */
    rememberServerSettings(settings) {
        this._serverSettingsCopy = new Map();
        this._refusedSettings = new Map();
        if (!settings || typeof settings !== 'object') return;
        for (const [key, value] of Object.entries(settings)) {
            this._serverSettingsCopy.set(key, JSON.stringify(value));
        }
    }

    /**
     * Save the settings.
     *
     * With no options every field goes out, as Config has always saved. With
     * `{ keys: [...] }` only those do: for the saves the page makes on its own
     * (a tip seen, a migration, the search picks), which used to post this
     * tab's whole copy, so a tab loaded earlier put back whatever had been
     * changed since in another tab, through the API or the MCP switches.
     *
     * With no options, only what changed here goes out: the keys whose value
     * differs from what the server last said (_serverSettingsCopy). The whole
     * object went, and a tab loaded earlier put back every setting changed
     * since on another device or through the API (B4). The same key changed
     * in two places: the last save wins. `{ full: true }` sends every field,
     * as before; so does a tab that has not read the settings yet.
     */
    async saveSettings(options) {
        const d = this.dash;
        const onlyKeys = Array.isArray(options?.keys) ? options.keys : null;
        let endTurn = null;
        try {
            // A change from another device waited while the look studio was open.
            // Read it first: this save sends every field, and would put it back.
            if (d._settingsChangedElsewhere && !d._lookStudioCommitted) {
                await this.refreshIfDataRevisionChanged();
            }
            // One write at a time, each compared once the one before has
            // answered: a toggle switched back while the first save was on its
            // way matched the old copy and was never sent. Taken after the
            // reload above, which may save by itself.
            const turn = this._settingsSaveTurn;
            this._settingsSaveTurn = new Promise((resolve) => { endTurn = resolve; });
            if (turn) await turn;
            const copy = this._serverSettingsCopy;
            const changedOnly = !onlyKeys && options?.full !== true && copy instanceof Map && copy.size > 0;
            let payload = typeof sanitizeSettingsForPersist === 'function'
                ? sanitizeSettingsForPersist(d.settings)
                : d.settings;
            /*
             * While the theme browser is open, the look on screen is a preview.
             *
             * Its fields are sent as they were when it opened, and everything
             * else as it is now: a favourite starred or a setting changed
             * elsewhere still saves, but the preview only lands on Apply.
             * Gated here rather than in the browser's controls, so a save from
             * anywhere on the page cannot store it half-way.
             */
            const committed = d._lookStudioCommitted;
            if (committed) {
                payload = { ...payload };
                committed.keys.forEach((key) => {
                    if (Object.prototype.hasOwnProperty.call(committed.values, key)) {
                        payload[key] = committed.values[key];
                    } else {
                        delete payload[key];
                    }
                });
            }
            /*
             * Counted and kept for loadData, at the moment the write leaves.
             *
             * A settings read sent before this write and answered after it
             * left cannot say whether it saw it; one sent after does. See the
             * matching comment in loadData.
             */
            d._settingsWriteSeq = (d._settingsWriteSeq || 0) + 1;
            /*
             * On "Keep settings on this device only", only the server-wide keys
             * go out. The whole merged copy did, so a theme or toggle set here
             * turned up in every other browser. The server keeps what a save
             * leaves out, and this device's own keys go to the local copy below.
             */
            let serverPayload = payload;
            if (onlyKeys) {
                // The server keeps what a save leaves out (mergeSettingsFromBody).
                serverPayload = {};
                for (const key of onlyKeys) {
                    if (Object.prototype.hasOwnProperty.call(payload, key)) serverPayload[key] = payload[key];
                }
            } else if (changedOnly) {
                serverPayload = DashboardData.changedSettings(
                    payload, copy, d.settings, committed?.keys, this._refusedSettings);
            }
            const deviceOnly = window.DeviceSettingsMerge?.isDeviceSpecificEnabled?.() === true;
            if (deviceOnly) {
                const wide = serverPayload;
                serverPayload = {};
                for (const key of window.DeviceSettingsMerge.GLOBAL_SERVER_SETTING_KEYS) {
                    if (Object.prototype.hasOwnProperty.call(wide, key)) serverPayload[key] = wide[key];
                }
            }
            const sentBody = JSON.stringify(serverPayload);
            // As it left: the payload shares its lists with d.settings, and one
            // edited while the save is on its way was not sent.
            const sent = JSON.parse(sentBody);
            const write = dashFetch('/api/settings', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: sentBody
            });
            const landed = write.then(() => {}, () => {});
            d._settingsWriteInFlight = landed;
            landed.then(() => {
                if (d._settingsWriteInFlight === landed) d._settingsWriteInFlight = null;
            });
            const response = await write;
            
            if (!response.ok) {
                throw new Error('Failed to save settings');
            }

            // The server drops collections it cannot store — no name, or no
            // rule with a value — and used to do so behind a plain "success",
            // so the row stayed on screen and was gone after a reload with
            // nothing said. Report it instead.
            //
            // Reporting only: the row is deliberately left on screen. A
            // half-filled collection is the normal state between clicking "Add
            // collection" and typing the rule value, and removing it there
            // would take the editor away mid-edit.
            let movedElsewhere = false;
            try {
                const body = await response.clone().json();
                const dropped = Array.isArray(body?.droppedCollections) ? body.droppedCollections : [];
                if (dropped.length) {
                    d._droppedCollections = dropped;
                } else if ('collections' in sent) {
                    // Finished since, and stored: nothing left to report.
                    d._droppedCollections = null;
                }
                /*
                 * Take back what the server actually stored.
                 *
                 * Several settings are clamped on the way in -- an archive URL
                 * with no {url} placeholder becomes the default, counts are
                 * pulled into range. Keeping the typed value meant the field
                 * went on showing something the server had refused, under a
                 * "Saved" indicator, until the next reload put it right.
                 *
                 * Only the keys that came back and only where they differ, so
                 * this cannot clobber a change made while the save was in
                 * flight with a value from before it. Compared with what this
                 * save sent, so a device-only key keeps this device's value.
                 */
                if (body?.settings && typeof body.settings === 'object') {
                    for (const [key, value] of Object.entries(body.settings)) {
                        // The row being filled in stays (see above).
                        if (DashboardData.lostRows(key, sent[key], value)) continue;
                        if (key in d.settings && d.settings[key] !== value
                            && JSON.stringify(d.settings[key]) !== JSON.stringify(value)
                            && JSON.stringify(sent[key]) === JSON.stringify(d.settings[key])) {
                            d.settings[key] = value;
                        }
                    }
                    movedElsewhere = this.adoptSettingsAnswer(body.settings, sent, {
                        partial: Boolean(onlyKeys) || changedOnly, deviceOnly,
                    });
                }
            } catch { /* a body we cannot read must not fail an accepted save */ }
            endTurn();


            // Also save device-local subset when device-specific is enabled.
            // The server already accepted the settings by this point, so a failure
            // here (private mode, quota exceeded) must not surface as "failed to
            // save" — that would tell the user their change was lost when it was
            // not. The device-local copy is a mirror, not the source of truth.
            try {
                const deviceSpecific = window.DeviceSettingsMerge?.isDeviceSpecificEnabled?.() === true
                    || localStorage.getItem('deviceSpecificSettings') === 'true';
                if (deviceSpecific && window.DeviceSettingsMerge?.saveDeviceLocalSettings) {
                    window.DeviceSettingsMerge.saveDeviceLocalSettings(payload);
                } else if (deviceSpecific) {
                    localStorage.setItem('dashboardSettings', JSON.stringify(payload));
                }
            } catch (storageError) {
                console.warn('Device-local settings mirror failed:', storageError);
            }
            void d.inbox?.syncWithSettings?.();
            /*
             * Adopt the fingerprint this save just produced.
             *
             * The revision poll compares the server's settingsRevision against
             * _serverSettingsRevision, and nothing recorded a save made *here* --
             * so the next focus or tab-switch saw its own change as somebody
             * else's and ran a full settings refresh against itself. That
             * replaces d.settings wholesale and re-renders, which throws away a
             * field typed but not yet committed: type a weather location, glance
             * at another window, come back to an empty box.
             *
             * Awaited before publishing, so a listener that polls on the message
             * sees the updated value rather than the one it replaces.
             *
             * Not when the answer showed settings changed elsewhere since this
             * tab read them: the old fingerprint is kept, so the next focus or
             * tab-switch reloads them and redraws, as for any change made on
             * another device.
             */
            try {
                await this.fetchDataRevision({ fresh: true });
                if (this._lastSettingsRevision && !movedElsewhere) {
                    d._serverSettingsRevision = this._lastSettingsRevision;
                }
            } catch { /* the poll corrects itself on its next pass */ }
            // Other tabs hold their own copy of settings; tell them it moved.
            d.configSync?.publishConfigSync?.('settings');
            return true;
        } catch (error) {
            console.warn('Save settings failed:', error);
            d.showErrorNotification(
                d.formatDashboardLabel('saveSettingsFailed', {}, 'Failed to save settings.')
            );
            // Reported here as before, and also returned so a caller that wants
            // to say something of its own can tell success from failure — the
            // swallowed rejection made every save look like it worked.
            return false;
        } finally {
            endTurn?.();
        }
    }

    /**
     * Bring the server's answer to a save into this tab. Returns whether a
     * setting turned out to have changed elsewhere.
     *
     * The sent keys are now what the server holds. After a save of only some
     * keys, the rest of the answer is news too: a setting this tab has not
     * touched since it last read it takes the server's value, so a later save
     * of the whole object (Config) does not put the old one back. One changed
     * here and not yet saved keeps this tab's value.
     *
     * The three switches below are left out: GET reports them as in effect
     * (off under DISABLE_TELEMETRY and in the demo), the save answers with
     * what is stored.
     */
    adoptSettingsAnswer(answer, sent, { partial = false, deviceOnly = false } = {}) {
        const d = this.dash;
        const copy = this._serverSettingsCopy;
        if (!copy || !answer || typeof answer !== 'object' || !d.settings) return false;
        const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
        const refused = this._refusedSettings || (this._refusedSettings = new Map());
        for (const key of Object.keys(sent || {})) {
            // A list the server stored without its unfinished row: remembered as
            // sent, so later saves leave it out until it is edited. The answer
            // has no key for a list that is empty.
            const lost = DashboardData.lostRows(key, sent[key], answer[key]);
            copy.set(key, JSON.stringify(has(answer, key) ? answer[key] : lost ? [] : sent[key]));
            if (lost) refused.set(key, JSON.stringify(sent[key]));
            else refused.delete(key);
        }
        if (!partial || copy.size === 0) return false;
        const effective = DashboardData.EFFECTIVE_SETTING_KEYS;
        const shared = deviceOnly ? new Set(window.DeviceSettingsMerge?.GLOBAL_SERVER_SETTING_KEYS || []) : null;
        let moved = false;
        for (const [key, value] of Object.entries(answer)) {
            if (has(sent || {}, key) || effective.has(key) || (shared && !shared.has(key))) continue;
            const known = copy.get(key);
            const now = JSON.stringify(value);
            if (now === known) continue;
            if (JSON.stringify(d.settings[key]) !== known) continue;
            d.settings[key] = value;
            copy.set(key, now);
            moved = true;
        }
        return moved;
    }
}

/*
 * Whether the server left out rows it was sent: a rule without a value, a
 * collection without rules, a window without a time.
 */
DashboardData.lostRows = function lostRows(key, sent, stored) {
    if (!['collections', 'maintenanceWindows', 'quietHours'].includes(key)) return false;
    if (!Array.isArray(sent)) return false;
    const kept = Array.isArray(stored) ? stored : [];
    if (kept.length < sent.length) return true;
    return key === 'collections' && sent.some((col) => {
        const now = kept.find((c) => c?.id === col?.id);
        return (now?.rules?.length || 0) < (col?.rules?.length || 0);
    });
};

DashboardData.EFFECTIVE_SETTING_KEYS = new Set(['analyticsOptIn', 'installPingEnabled', 'updateCheckEnabled']);

/*
 * The part of a settings payload that differs from what the server last said.
 *
 * A key the page deleted from its settings (or set to undefined) is sent as an empty value of its
 * kind ({}, [], '', false, 0): the server keeps a key a save leaves out, and
 * the old value came back on the next load. Not the keys a save never sends
 * (sanitizeSettingsForPersist) nor the ones the look studio holds back.
 *
 * `refused` holds lists as they were sent when the server left out a row that
 * is not finished. Unedited since, such a list differs from the server's for
 * that row only; sent again with every save, it put back the whole list over
 * one changed on another device.
 */
DashboardData.changedSettings = function changedSettings(payload, copy, settings, heldBack = [], refused = null) {
    const out = {};
    for (const [key, value] of Object.entries(payload || {})) {
        if (value === undefined) continue;
        const now = JSON.stringify(value);
        if (now !== copy.get(key) && now !== refused?.get(key)) out[key] = value;
    }
    const held = new Set(heldBack || []);
    const persisted = (key) => {
        const probe = typeof sanitizeSettingsForPersist === 'function'
            ? sanitizeSettingsForPersist({ [key]: true })
            : { [key]: true };
        return Object.prototype.hasOwnProperty.call(probe, key);
    };
    for (const [key, known] of copy) {
        if ((settings || {})[key] !== undefined || held.has(key) || !persisted(key)) continue;
        if (DashboardData.EFFECTIVE_SETTING_KEYS.has(key)) continue;
        let was;
        try { was = JSON.parse(known); } catch { continue; }
        if (was == null) continue;
        const empty = Array.isArray(was) ? [] : ({ object: {}, string: '', boolean: false, number: 0 })[typeof was];
        if (empty !== undefined && JSON.stringify(empty) !== known) out[key] = empty;
    }
    return out;
};

window.DashboardData = DashboardData;
