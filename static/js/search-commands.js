// Search Commands Component JavaScript
class SearchCommandsComponent {
    /*
     * The guided tours, mirrored from DashboardConfig.GUIDED_TOURS.
     *
     * Config is lazily loaded, and this list has to be answerable before it
     * is. Kept in step by command-palette-settings.spec.js, which fails if the
     * two lists diverge.
     */
    static GUIDED_TOURS = [
        { id: 'changesTourV1', labelKey: 'config.tourChanges', label: 'What has changed' },
        { id: 'quickStart', labelKey: 'config.tourWelcome', label: 'First steps' },
        { id: 'dashboardTutorialV3', labelKey: 'config.tourDashboard', label: 'The dashboard' },
        { id: 'keyboardTutorialV1', labelKey: 'config.tourKeyboard', label: 'The keyboard' },
        { id: 'inboxTutorialV3', labelKey: 'config.tourInbox', label: 'Inbox' },
        { id: 'bookmarksTutorialV1', labelKey: 'config.tourBookmarks', label: 'Bookmarks view' },
        { id: 'containersTutorialV3', labelKey: 'config.tourContainers', label: 'Containers' },
        { id: 'glancesTutorialV1', labelKey: 'config.tourGlances', label: 'Glances' },
        { id: 'widgetsTutorialV2', labelKey: 'config.tourWidgets', label: 'Widgets' },
        { id: 'monitoringTutorialV1', labelKey: 'config.tourMonitoring', label: 'Monitoring' },
        { id: 'unraidTutorialV1', labelKey: 'config.tourUnraid', label: 'Unraid' },
        { id: 'assistantTutorialV1', labelKey: 'config.tourAssistant', label: 'AI Assistant' },
    ];

    /*
     * Other names a command answers to, spelled as typed, mapped to the one
     * name the palette lists. Also what the typo fallback measures against,
     * so ":langauge" finds LANG and one command is never offered twice.
     */
    static COMMAND_ALIASES = {
        favicon: 'favicons',
        duplicate: 'duplicates',
        previews: 'preview',
        unpin: 'pin',
        help: 'cheat',
        'whats-new': 'whatsnew',
        cat: 'category',
        language: 'lang',
        animation: 'animations',
        'lock-layout': 'locklayout',
        feeds: 'news',
        keylegend: 'legend',
        themes: 'studio',
        collection: 'collections',
        actionbar: 'action',
    };

    constructor(language = null, currentBookmarks = [], allBookmarks = [], updateQueryCallback = null) {
        this.language = language;
        this.updateQueryCallback = updateQueryCallback;
        
        // Initialize :new command handler
        this.newCommandHandler = new SearchCommandNew(language);
        
        // Initialize :remove command handler
        this.removeCommandHandler = new SearchCommandRemove(language, updateQueryCallback);
        
        // Initialize :columns command handler
        this.columnsCommandHandler = new SearchCommandColumns(language);
        
        // Initialize :fontsize command handler
        this.fontSizeCommandHandler = new SearchCommandFontSize(language);
        
        // Initialize :theme command handler
        this.themeCommandHandler = new SearchCommandTheme(language);

        // Initialize :note command handler
        this.noteCommandHandler = new SearchCommandNote(language);

        // Command groups (order matters — shown collapsed by default, max 5 for overview)
        this.commandGroups = [
            {
                id: 'bookmarks',
                label: 'Bookmarks',
                labelKey: 'commands.groupBookmarks',
                commands: [
                    'new', 'add', 'remove', 'note', 'pin', 'remind', 'related', 'move', 'edit', 'copy', 'tag',
                    'open', 'goto', 'find', 'stale', 'duplicates', 'checkup', 'archive',
                ],
            },
            {
                id: 'navigate-search',
                label: 'Search & navigate',
                labelKey: 'commands.groupNavigateSearch',
                commands: ['save', 'saved', 'history', 'sort', 'page', 'category', 'recent', 'overview', 'inbox', 'unsorted', 'news', 'cloud', 'filter'],
            },
            {
                id: 'look-and-feel',
                label: 'Look & layout',
                labelKey: 'commands.groupLookAndFeel',
                commands: [
                    'theme', 'depth', 'surface', 'widgetbg', 'widgetopacity', 'effects', 'contrast', 'backdrop', 'pattern', 'harmonize',
                    'layout', 'density', 'columns', 'width', 'fontsize', 'packed',
                    'preview', 'favicons', 'rows', 'title', 'opacity', 'animations', 'status', 'dark', 'lang',
                    'buttons', 'action', 'header', 'glow', 'buttonstyle', 'switcher', 'maxtabs', 'maxactions',
                    'clock', 'time', 'unit', 'weather', 'spacing', 'columngap', 'margins', 'highlight', 'items',
                    'collapse', 'empty', 'tags', 'shortcuts', 'locklayout', 'legend', 'heat', 'hypr', 'studio',
                ],
            },
            {
                id: 'collections',
                label: 'Smart collections',
                labelKey: 'commands.groupCollections',
                commands: ['collections'],
            },
            {
                id: 'settings-tools',
                label: 'Settings & tools',
                labelKey: 'commands.groupSettingsTools',
                commands: ['config', 'backup', 'trash', 'export', 'import', 'share', 'postcard', 'tour', 'metadata', 'health', 'docker', 'service', 'glances', 'monitor', 'reload', 'cheat', 'help', 'whatsnew', 'digest', 'changes', 'telemetry', 'ask'],
            },
        ];
        // Which groups the reader has closed. All are open to begin with: a bare
        // `:` lists the commands, with the recent and most used on top.
        this.collapsedGroups = new Set();

        // Bookmark pre-selected via keyboard when : was pressed; used to pre-fill context commands
        this.contextBookmark = null;

        // Available commands
        this.availableCommands = {
            'new': this.handleNewCommand.bind(this),
            'remove': this.handleRemoveCommand.bind(this),
            'theme': this.handleThemeCommand.bind(this),
            'depth': this.handleDepthCommand.bind(this),
            'surface': this.handleSurfaceCommand.bind(this),
            'widgetbg': this.handleWidgetBackgroundCommand.bind(this),
            'widgetopacity': this.handleWidgetOpacityCommand.bind(this),
            'effects': this.handleEffectsCommand.bind(this),
            'contrast': this.handleContrastCommand.bind(this),
            'backdrop': this.handleBackdropCommand.bind(this),
            'pattern': this.handlePatternCommand.bind(this),
            'harmonize': this.handleHarmonizeCommand.bind(this),
            'rows': this.handleRowsCommand.bind(this),
            'fontsize': this.handleFontSizeCommand.bind(this),
            'columns': this.handleColumnsCommand.bind(this),
            'width': this.handleWidthCommand.bind(this),
            'save': this.handleSaveSearchCommand.bind(this),
            'saved': this.handleSavedSearchesCommand.bind(this),
            'history': this.handleHistoryCommand.bind(this),
            'sort': this.handleSortCommand.bind(this),
            'layout': this.handleLayoutCommand.bind(this),
            'density': this.handleDensityCommand.bind(this),
            'buttons': this.handleButtonsCommand.bind(this),
            'action': this.handleActionBarCommand.bind(this),
            'actionbar': this.handleActionBarCommand.bind(this),
            'clock': this.handleClockPlacementCommand.bind(this),
            'time': this.handleTimeFormatCommand.bind(this),
            'unit': this.handleWeatherUnitCommand.bind(this),
            'weather': this.handleWeatherCommand.bind(this),
            'spacing': this.handleSpacingCommand.bind(this),
            'columngap': this.handleColumnGapCommand.bind(this),
            'margins': this.handleMarginsCommand.bind(this),
            'highlight': this.handleRowHighlightCommand.bind(this),
            'items': this.handleItemsCommand.bind(this),
            'collapse': this.handleCollapseCommand.bind(this),
            'empty': this.handleEmptyCategoriesCommand.bind(this),
            'tags': this.handleRowTagsCommand.bind(this),
            'header': this.handleHeaderCommand.bind(this),
            'glow': this.handleGlowCommand.bind(this),
            'buttonstyle': this.handleButtonStyleCommand.bind(this),
            'switcher': this.handlePageSwitcherCommand.bind(this),
            'maxtabs': this.handleMaxTabsCommand.bind(this),
            'maxactions': this.handleMaxActionsCommand.bind(this),
            'favicons': this.handleFaviconCommand.bind(this),
            'preview': this.handlePreviewCardsCommand.bind(this),
            'previews': this.handlePreviewCardsCommand.bind(this),
            'packed': this.handlePackedColumnsCommand.bind(this),
            'locklayout': this.handleLockLayoutCommand.bind(this),
            'legend': this.handleKeyLegendCommand.bind(this),
            'heat': this.handleHeatCommand.bind(this),
            'hypr': this.handleHyprModeCommand.bind(this),
            'studio': this.handleStudioCommand.bind(this),
            'postcard': this.handlePostcardCommand.bind(this),
            'unsorted': this.handleUnsortedCommand.bind(this),
            'news': this.handleNewsCommand.bind(this),
            'cloud': this.handleTagCloudCommand.bind(this),
            'goto': this.handleGotoCommand.bind(this),
            'stale': this.handleStaleCommand.bind(this),
            'duplicates': this.handleDuplicateCommand.bind(this),
            'checkup': this.handleCheckupCommand.bind(this),
            'note': this.handleNoteCommand.bind(this),
            'pin': this.handlePinCommand.bind(this),
            'unpin': this.handlePinCommand.bind(this),
            'remind': this.handleRemindCommand.bind(this),
            'related': this.handleRelatedCommand.bind(this),
            'move': this.handleMoveCommand.bind(this),
            'edit': this.handleEditCommand.bind(this),
            'copy': this.handleCopyCommand.bind(this),
            'page': this.handlePageCommand.bind(this),
            'recent': this.handleRecentCommand.bind(this),
            'overview': this.handleOverviewCommand.bind(this),
            'inbox': this.handleInboxCommand.bind(this),
            'cheat': this.handleCheatCommand.bind(this),
            'help': this.handleCheatCommand.bind(this),
            'whatsnew': this.handleWhatsNewCommand.bind(this),
            'digest': this.handleDigestCommand.bind(this),
            'ask': this.handleAskCommand.bind(this),
            'changes': this.handleChangesTourCommand.bind(this),
            'add': this.handleAddCommand.bind(this),
            'config': this.handleConfigCommand.bind(this),
            'reload': this.handleReloadCommand.bind(this),
            'tag': this.handleTagCommand.bind(this),
            'category': this.handleCategoryCommand.bind(this),
            'open': this.handleOpenCommand.bind(this),
            'find': this.handleFindCommand.bind(this),
            'health': this.handleHealthCommand.bind(this),
            'docker': this.handleDockerCommand.bind(this),
            'service': this.handleServiceCommand.bind(this),
            'glances': this.handleGlancesCommand.bind(this),
            'dark': this.handleDarkCommand.bind(this),
            'title': this.handleTitleCommand.bind(this),
            'lang': this.handleLangCommand.bind(this),
            'animations': this.handleAnimationsCommand.bind(this),
            'shortcuts': this.handleShortcutTooltipsCommand.bind(this),
            'status': this.handleStatusCommand.bind(this),
            'telemetry': this.handleTelemetryCommand.bind(this),
            'monitor': this.handleMonitorCommand.bind(this),
            'collections': this.handleCollectionsCommand.bind(this),
            'opacity': this.handleOpacityCommand.bind(this),
            'backup': this.handleBackupCommand.bind(this),
            'trash': this.handleTrashCommand.bind(this),
            'metadata': this.handleMetadataCommand.bind(this),
            'filter': this.handleFilterCommand.bind(this),
            'export': this.handleExportCommand.bind(this),
            'import': this.handleImportCommand.bind(this),
            'share': this.handleShareCommand.bind(this),
            'tour': this.handleTourCommand.bind(this),
            'archive': this.handleArchiveCommand.bind(this),
        };

        // Current page bookmarks and all bookmarks
        this.currentBookmarks = currentBookmarks;
        this.allBookmarks = allBookmarks;
    }

    setLanguage(language) {
        this.language = language;
        if (this.newCommandHandler) {
            this.newCommandHandler.setLanguage(language);
        }
        if (this.removeCommandHandler) {
            this.removeCommandHandler.setLanguage(language);
        }
        if (this.columnsCommandHandler) {
            this.columnsCommandHandler.setLanguage(language);
        }
        if (this.fontSizeCommandHandler) {
            this.fontSizeCommandHandler.setLanguage(language);
        }
        if (this.themeCommandHandler) {
            this.themeCommandHandler.setLanguage(language);
        }
        if (this.noteCommandHandler) {
            this.noteCommandHandler.setLanguage(language);
        }
    }

    /**
     * Set current page bookmarks and all bookmarks for remove command
     * @param {Array} currentBookmarks - Bookmarks from current page
     * @param {Array} allBookmarks - All bookmarks from all pages
     */
    setBookmarks(currentBookmarks, allBookmarks) {
        this.currentBookmarks = currentBookmarks;
        this.allBookmarks = allBookmarks;
        this.resetState();
        if (this.removeCommandHandler) {
            this.removeCommandHandler.setBookmarks(currentBookmarks, allBookmarks);
        }
    }

    /**
     * Reset internal state (confirmation mode, etc.)
     */
    resetState() {
        this.resetTransientState();
        this.collapsedGroups.clear();
        // contextBookmark is not reset here: this runs on every keystroke,
        // including the ':' that set it, so :pin, :tag, :move and the rest
        // never saw the selected row. The search clears it when it closes.
    }

    resetTransientState() {
        if (this.removeCommandHandler) {
            this.removeCommandHandler.resetState();
        }
    }

    _stateOnOff(enabled) {
        return enabled
            ? this._t('commands.stateOn', 'on')
            : this._t('commands.stateOff', 'off');
    }

    // Spread into a row object literal in place of a bare `name:` — sets both
    // the text marker (kept for screen readers and quick scanning while
    // typing) and `current`, which search.js reads to paint the row with the
    // same visual "current value" treatment every setting command now gets.
    _markCurrentRow(label, isCurrent) {
        return {
            name: isCurrent ? `${label} ✓` : label,
            current: isCurrent,
        };
    }

    _sortModeLabel(method) {
        // 'opened' was 'recent'; the old key is kept so translations stay put.
        const map = {
            az: ['commands.sortModeAz', 'A–Z'],
            opened: ['commands.sortModeRecent', 'Last opened'],
            added: ['commands.sortModeAdded', 'Recently added'],
            opens: ['commands.sortModeOpens', 'Most opened'],
        };
        const [key, fallback] = map[method] || ['commands.sortModeOrder', 'Manual order'];
        return this._t(key, fallback);
    }

    _formatSortPaletteLabel(method, categoryLabel) {
        const modeLabel = this._sortModeLabel(method);
        if (!categoryLabel) {
            return modeLabel;
        }
        const template = this._t('commands.sortForCategory', '{mode} — {category}');
        return template
            .replace('{mode}', modeLabel)
            .replace('{category}', categoryLabel);
    }

    _paletteRefresh(stateId, options = {}) {
        return {
            stateId,
            navigate: options.navigate === true,
            refresh: options.refresh !== false,
        };
    }

    _closeCommandPalette() {
        window.dashboardInstance?.searchComponent?.closeSearch?.();
    }

    _runOverlayAction(fn) {
        this._closeCommandPalette();
        fn();
        return { refresh: false };
    }

    /*
     * The sections config actually has, in the order the rail lists them.
     *
     * This described the config of two rewrites ago -- General settings, Theme
     * & colors, Pages, Categories, Tags, Finders, Collections -- none of which
     * is a section any more. Several are sub-tabs now, so they keep their name
     * and carry the tab they landed on; the rest are gone because the thing
     * they named is.
     *
     * `tab` is the sub-tab to open the section on. It is set before the section
     * renders, which is the contract openConfigView expects.
     */
    _CONFIG_SECTIONS = [
        { id: 'overview', labelKey: 'commands.configOverview', fallback: 'Overview' },
        { id: 'bookmarks', labelKey: 'commands.configBookmarks', fallback: 'Bookmarks' },
        { id: 'feed-watch', labelKey: 'config.sectionFeedWatch', fallback: 'Watch feeds' },
        { id: 'inbox', labelKey: 'commands.configInbox', fallback: 'Inbox' },
        { id: 'appearance', labelKey: 'commands.configAppearance', fallback: 'Appearance' },
        { id: 'structure', labelKey: 'commands.configStructure', fallback: 'Structure' },
        { id: 'behavior', labelKey: 'commands.configBehavior', fallback: 'Behavior' },
        { id: 'timeline', labelKey: 'config.sectionTimeline', fallback: 'Timeline' },
        { id: 'finders', labelKey: 'commands.configFinders', fallback: 'Finders' },
        { id: 'data-backups', labelKey: 'commands.configDataBackups', fallback: 'Data & backups' },
        { id: 'widgets', labelKey: 'commands.configWidgets', fallback: 'Widgets' },
        { id: 'containers', labelKey: 'commands.configContainers', fallback: 'Containers' },
        { id: 'unraid', labelKey: 'commands.configUnraid', fallback: 'Unraid' },
        ...(document.querySelector('meta[name="nextdash-demo"]') ? [] : [{ id: 'glances', labelKey: 'commands.configGlances', fallback: 'Glances' }]),
        { id: 'monitoring', labelKey: 'commands.configMonitoring', fallback: 'Monitoring' },
        { id: 'status-page', labelKey: 'commands.configStatusPage', fallback: 'Status page' },
        { id: 'assistant', labelKey: 'commands.configAssistant', fallback: 'AI Assistant' },
        { id: 'stats', labelKey: 'commands.configStats', fallback: 'Statistics' },
        { id: 'help', labelKey: 'commands.configHelp', fallback: 'Help' },
        { id: 'logs', labelKey: 'commands.configLogs', fallback: 'Logs' },
        { id: 'about', labelKey: 'commands.configAbout', fallback: 'About' },
        // The names that used to be sections and are now tabs, kept so typing
        // what you remember still arrives somewhere sensible.
        { id: 'categories', labelKey: 'commands.configCategories', fallback: 'Categories', section: 'structure', tab: 'categories' },
        { id: 'tags', labelKey: 'commands.configTags', fallback: 'Tags', section: 'bookmarks', tab: 'tags' },
        { id: 'pages', labelKey: 'commands.configPages', fallback: 'Pages', section: 'structure', tab: 'pages' },
        { id: 'backups', labelKey: 'commands.configBackups', fallback: 'Backups', section: 'data-backups', tab: 'backups' },
        { id: 'themes', labelKey: 'commands.configThemes', fallback: 'Themes', section: 'appearance', tab: 'general' },
    ];

    /*
     * Open a config section in place.
     *
     * Every one of these commands used to do `location.href = '/config#x'`,
     * which is wrong twice over. `/config` is the pre-v1.3 page and now answers
     * 302 to `/#config` — and a redirect whose target carries its own fragment
     * replaces the one that was asked for, so the section was dropped and all
     * eleven rows landed on Overview. It was also a full page load of a view
     * that lives in this same page.
     *
     * The sub-tab is set before the section renders, which is the order
     * openConfigView documents. The hash fallback is for a dashboard object
     * that is not there to ask.
     */
    _openConfigSection(entry) {
        this._closeCommandPalette();
        const dash = window.dashboardInstance;
        const section = entry.section || entry.id;
        const state = { 'structure': 'ptTab', appearance: 'appearanceTab', 'data-backups': 'dbTab', stats: 'statsTab', help: 'helpTab', about: 'aboutTab', bookmarks: 'bmTab', behavior: 'behaviorTab', monitoring: 'monitoringTab', widgets: 'widgetsTab', logs: 'logsTab' }[section];
        if (dash?.config?.openConfigView) {
            if (entry.tab && state) dash.config[state] = entry.tab;
            void dash.config.openConfigView(section);
            return { navigate: true };
        }
        window.location.hash = entry.tab ? `config/${section}/${entry.tab}` : `config/${section}`;
        return { navigate: true };
    }

    /** The whole section, no particular tab. */
    _openConfig() {
        this._closeCommandPalette();
        const dash = window.dashboardInstance;
        if (dash?.config?.openConfigView) {
            void dash.config.openConfigView();
            return { navigate: true };
        }
        window.location.hash = 'config';
        return { navigate: true };
    }

    _LANG_OPTIONS = [
        { id: 'en', labelKey: 'commands.langEn', fallback: 'English' },
        { id: 'nl', labelKey: 'commands.langNl', fallback: 'Nederlands' },
        { id: 'de', labelKey: 'commands.langDe', fallback: 'Deutsch' },
        { id: 'fr', labelKey: 'commands.langFr', fallback: 'Français' },
        { id: 'zh', labelKey: 'commands.langZh', fallback: '中文' },
        { id: 'es', labelKey: 'commands.langEs', fallback: 'Español' },
    ];

    _OPACITY_PRESETS = [0.65, 0.75, 0.85, 0.95, 1];

    _SMART_COLLECTIONS = [
        { id: 'today', settingKey: 'showSmartTodayCollection', labelKey: 'commands.collectionToday', fallback: 'Start today', defaultOn: true },
        { id: 'recent', settingKey: 'showSmartRecentCollection', labelKey: 'commands.collectionRecent', fallback: 'Recently opened', defaultOn: false },
        { id: 'stale', settingKey: 'showSmartStaleCollection', labelKey: 'commands.collectionStale', fallback: 'Stale bookmarks', defaultOn: false },
        { id: 'mostused', settingKey: 'showSmartMostUsedCollection', labelKey: 'commands.collectionMostUsed', fallback: 'Most used', defaultOn: false },
    ];

    _isSettingEnabled(settings, key, defaultOn = true) {
        const value = settings?.[key];
        if (typeof value === 'undefined') return defaultOn;
        return value !== false && value !== 0;
    }

    _smartCollectionEnabled(settings, entry) {
        const value = settings?.[entry.settingKey];
        if (typeof value === 'undefined') return entry.defaultOn;
        return value === true;
    }

    async _applyLanguage(dashboard, lang) {
        dashboard.settings.language = lang;
        if (dashboard.language?.init) {
            await dashboard.language.init(lang);
        }
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.updateSearchComponent === 'function') {
            dashboard.updateSearchComponent();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(`lang:${lang}`);
    }

    setAutoDarkMode(dashboard, enabled) {
        dashboard.settings.autoDarkMode = enabled;
        if (typeof dashboard.applyVisualSettings === 'function') {
            dashboard.applyVisualSettings();
        }
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'dark:on' : 'dark:off');
    }

    setTitleVisibility(dashboard, enabled) {
        dashboard.settings.showTitle = enabled;
        if (dashboard.visual?.updateTitleVisibility) {
            dashboard.visual.updateTitleVisibility();
        } else {
            document.body.setAttribute('data-show-title', enabled !== false);
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'title:on' : 'title:off');
    }

    setAnimationsEnabled(dashboard, enabled) {
        dashboard.settings.animationsEnabled = enabled;
        if (typeof dashboard.applyVisualSettings === 'function') {
            dashboard.applyVisualSettings();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'animations:on' : 'animations:off');
    }

    setLockLayout(dashboard, enabled) {
        dashboard.settings.lockLayout = enabled;
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        // Re-runs initializeCategoryReorder / initializeDashboardCategoryReorder,
        // same as the Config checkbox's special:'render' — the toggle takes
        // effect without a reload.
        if (typeof dashboard.renderDashboard === 'function') {
            dashboard.renderDashboard({ animate: false });
        }
        return this._paletteRefresh(enabled ? 'locklayout:on' : 'locklayout:off');
    }

    /**
     * The keyboard-shortcut popovers on the header links and the button bar.
     *
     * setupToolbarActions() rebuilds them from the setting, adding or removing
     * the listeners, so the change lands without a reload either way.
     */
    setShortcutTooltips(dashboard, enabled) {
        dashboard.settings.showShortcutTooltips = enabled;
        if (typeof dashboard.setupToolbarKbdTooltips === 'function') {
            dashboard.setupToolbarKbdTooltips();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'shortcuts:on' : 'shortcuts:off');
    }

    setStatusVisibility(dashboard, enabled) {
        dashboard.settings.showStatus = enabled;
        if (typeof dashboard.updateStatusMonitor === 'function') {
            dashboard.updateStatusMonitor();
        }
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'status:on' : 'status:off');
    }

    /**
     * Toggle privacy-friendly usage analytics.
     *
     * Unlike the other toggles this cannot take effect in place: the tracker
     * <script> is emitted server-side only when the setting is on, so turning it
     * on needs a reload to load it, and turning it off needs one to unload it.
     * Save first, then reload, so the new page reflects the choice.
     */
    setUsageAnalytics(dashboard, enabled) {
        // Not the visitor's to change in the public demo.
        if (window.DemoLock?.on) return Promise.resolve();
        dashboard.settings.analyticsOptIn = enabled;
        // Setting this deliberately is an answer, so the opt-in card must not
        // come back and ask again — least of all to someone who just turned it
        // off here. The card only ever writes this flag itself, so without this
        // a config/`:telemetry` opt-out reads as "never chose" and re-prompts.
        if (dashboard.settings.quickStart && typeof dashboard.settings.quickStart === 'object') {
            dashboard.settings.quickStart.analyticsChoiceMade = true;
            dashboard.settings.quickStart.analyticsAskAfter = 0;
        }
        const done = () => {
            dashboard.isNavigatingAway = true;
            window.location.reload();
        };
        if (typeof dashboard.saveSettings === 'function') {
            Promise.resolve(dashboard.saveSettings()).then(done).catch(done);
        } else {
            done();
        }
        return this._paletteRefresh(enabled ? 'telemetry:on' : 'telemetry:off');
    }

    setBackgroundOpacity(dashboard, opacity) {
        const value = Math.min(1, Math.max(0.65, Number(opacity) || 1));
        dashboard.settings.backgroundOpacity = value;
        if (typeof dashboard.applyVisualSettings === 'function') {
            dashboard.applyVisualSettings();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(`opacity:${value}`);
    }

    setSmartCollectionVisibility(dashboard, entry, enabled) {
        dashboard.settings[entry.settingKey] = enabled;
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(`collections:${entry.id}`);
    }

    async _downloadBackup() {
        const dashboard = window.dashboardInstance;
        const endWait = (window.ProgressOverlay?.begin || (() => () => {}))(this._t('config.waitBackupDownloadTitle', 'Making a backup…'), this._t('config.waitBackupDownloadStatus', 'Packing up your data for download'));
        try {
            const response = await fetch('/api/backup', {
                method: 'GET',
                headers: typeof nextDashWriteHeaders === 'function' ? nextDashWriteHeaders() : {},
            });
            if (!response.ok) {
                throw new Error(`Backup failed: ${response.status}`);
            }
            const now = new Date();
            const timestamp = now.toISOString().replace('T', '_').replace(/\..+/, '').replace(/:/g, '-');
            const filename = `nextDash-backup-${timestamp}.zip`;
            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.style.display = 'none';
            anchor.href = url;
            anchor.download = filename;
            document.body.appendChild(anchor);
            anchor.click();
            // Later, not at once: Safari starts the download after click().
            setTimeout(() => window.URL.revokeObjectURL(url), 10000);
            document.body.removeChild(anchor);
            try {
                localStorage.setItem('nextdash-last-backup', now.toISOString());
            } catch { /* ignore */ }
            dashboard?.showNotification?.(
                this._t('commands.exportDone', 'Backup downloaded'),
                'success'
            );
            return { refresh: false };
        } catch (error) {
            console.error('Backup export failed:', error);
            dashboard?.showNotification?.(
                this._t('commands.exportFailed', 'Backup download failed'),
                'error'
            );
            return false;
        } finally {
            endWait();
        }
    }

    _buildOnOffRows({ prefix, shortcut, enabled, apply }) {
        const rows = [];
        rows.push({
            name: `on (${enabled ? 'current' : this._stateOnOff(false)})`,
            shortcut,
            stateId: `${prefix}:on`,
            type: 'command',
            current: enabled,
            action: () => apply(true),
        });
        rows.push({
            name: `off (${enabled ? this._stateOnOff(true) : 'current'})`,
            shortcut,
            stateId: `${prefix}:off`,
            type: 'command',
            current: !enabled,
            action: () => apply(false),
        });
        return rows;
    }

    _buildButtonRow(name, settingKey, dashboard, explicitState = null) {
        const enabled = dashboard.settings[settingKey] !== false;
        return {
            name: `${name} (${this._stateOnOff(enabled)})`,
            shortcut: ':BUTTONS',
            stateId: `buttons:${name}`,
            type: 'command',
            current: enabled,
            action: () => {
                const target = explicitState !== null ? explicitState : !enabled;
                return this.setButtonVisibility(dashboard, settingKey, target, name);
            },
        };
    }

    /**
     * Handle a command query
     * @param {string} query - The full query starting with ':'
     * @returns {Array} Array of match objects with name and action
     */
    handleCommand(query) {
        if (!query.startsWith(':')) {
            return [];
        }

        // If just ":", show available commands
        if (query === ':') {
            return this.getAvailableCommands();
        }

        const afterColon = query.slice(1).trimStart();
        if (afterColon.length === 0) {
            return this.getAvailableCommands();
        }
        const parts = afterColon.split(/\s+/);
        let potentialCommand = parts[0].toLowerCase();
        // Accept common aliases but keep a single canonical command in palette lists.
        potentialCommand = SearchCommandsComponent.COMMAND_ALIASES[potentialCommand] || potentialCommand;

        // :tag:humor shorthand (same as :tag humor / :tag tag:humor)
        const tagShorthand = potentialCommand.match(/^tag:(.+)$/i);
        if (tagShorthand && this.availableCommands.tag) {
            return this.availableCommands.tag([tagShorthand[1], ...parts.slice(1)], query);
        }

        // Check if it's a complete command. Own keys only: the table is a
        // plain object, so ":constructor" and ":__proto__" found Object's own
        // members -- one threw on every keystroke, the other listed its words
        // as matches.
        if (Object.prototype.hasOwnProperty.call(this.availableCommands, potentialCommand)) {
            return this.availableCommands[potentialCommand](parts.slice(1), query);
        }

        // Check if it's the start of a command
        const matchingCommands = Object.keys(this.availableCommands).filter(cmd => 
            cmd.startsWith(potentialCommand)
        );

        if (matchingCommands.length > 0) {
            return matchingCommands.map(commandName => ({
                name: '',
                shortcut: `:${commandName.toUpperCase()}`,
                completion: `:${commandName.toUpperCase()} `,
                meta: this.aboutCommand(commandName),
                type: 'command-completion'
            }));
        }

        // Nothing starts with it: a slip of the fingers (":dokcer") still finds
        // the command it was meant to be.
        return this.suggestCommandsForTypo(potentialCommand, 3, parts.slice(1).join(' '));
    }

    /**
     * Commands within a typing slip of an unknown word.
     *
     * One swapped, missing, extra or wrong letter counts as one slip; a short
     * word gets one slip, a longer one two. The word is also held against the
     * front of each name, so a half-typed ":dokc" still points at ":docker".
     *
     * @param {string} word what was typed after the colon, lowercase
     * @param {number} limit how many rows to hand back
     * @param {string} rest arguments typed after the word, kept on the completion
     * @returns {Array} "did you mean" rows, closest first
     */
    suggestCommandsForTypo(word, limit = 3, rest = '') {
        const typed = String(word || '').toLowerCase();
        if (typed.length < 3) return [];
        const allowed = typed.length <= 4 ? 1 : 2;
        const phone = window.MobileExperience?.isPhoneLayout?.() === true;
        const aliases = SearchCommandsComponent.COMMAND_ALIASES;
        // Every spelling the palette answers to, each pointing at the name it lists.
        const spellings = new Map();
        for (const name of Object.keys(this.availableCommands)) {
            spellings.set(name, aliases[name] || name);
        }
        for (const [alias, canonical] of Object.entries(aliases)) {
            if (Object.prototype.hasOwnProperty.call(this.availableCommands, canonical)) {
                spellings.set(alias, canonical);
            }
        }
        // Best distance per listed command, so an alias never adds a second row.
        const best = new Map();
        for (const [spelling, canonical] of spellings) {
            if (phone && canonical === 'ask') continue;
            const whole = SearchCommandsComponent._editDistance(typed, spelling);
            const front = SearchCommandsComponent._editDistance(typed, spelling.slice(0, typed.length));
            // A prefix match is weaker than a whole-name match: it costs a slip more.
            const distance = Math.min(whole, front + 1);
            if (distance <= allowed && distance < (best.get(canonical) ?? Infinity)) {
                best.set(canonical, distance);
            }
        }
        const scored = [...best].map(([name, distance]) => ({ name, distance }));
        scored.sort((a, b) => a.distance - b.distance || a.name.length - b.name.length || a.name.localeCompare(b.name));
        const hint = this._t('commands.didYouMean', 'Did you mean');
        const tail = rest ? ` ${rest}` : ' ';
        return scored.slice(0, limit).map(({ name }) => ({
            name: '',
            shortcut: `:${name.toUpperCase()}`,
            completion: `:${name.toUpperCase()}${tail}`,
            meta: [hint, this.aboutCommand(name)].filter(Boolean).join(' · '),
            type: 'command-completion',
        }));
    }

    /** Damerau-Levenshtein distance: a swap of two neighbours is one slip. */
    static _editDistance(a, b) {
        const rows = a.length + 1;
        const cols = b.length + 1;
        const d = Array.from({ length: rows }, () => new Array(cols).fill(0));
        for (let i = 0; i < rows; i++) d[i][0] = i;
        for (let j = 0; j < cols; j++) d[0][j] = j;
        for (let i = 1; i < rows; i++) {
            for (let j = 1; j < cols; j++) {
                const cost = a[i - 1] === b[j - 1] ? 0 : 1;
                d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                    d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
                }
            }
        }
        return d[a.length][b.length];
    }

    /**
     * Commands whose name answers a plain word, for the one list.
     *
     * The panel used to ask this question only after a `:` had been typed, so
     * a reader who did not already know that "inbox" is also a command never
     * met it. Names are matched from the front first and then anywhere, which
     * is the order a reader expects: `:page` before `:homepage`.
     *
     * @param {string} query what was typed, without any prefix
     * @param {number} limit how many rows to hand back
     */
    matchCommandNames(query, limit = 5) {
        const needle = String(query || '').trim().toLowerCase();
        if (!needle) return [];
        // The assistant is not offered on a phone.
        const phone = window.MobileExperience?.isPhoneLayout?.() === true;
        const names = Object.keys(this.availableCommands).filter((name) => !(phone && name === 'ask'));
        const starts = names.filter((name) => name.startsWith(needle));
        const inside = names.filter((name) => !name.startsWith(needle) && name.includes(needle));
        return [...starts, ...inside].slice(0, limit).map((name) => ({
            name: '',
            shortcut: `:${name.toUpperCase()}`,
            completion: `:${name.toUpperCase()} `,
            meta: this.aboutCommand(name),
            type: 'command-completion',
            scope: 'commands',
        }));
    }

    /** What a command does, in one short sentence, for its row in a list. */
    aboutCommand(name) {
        const table = SearchCommandsComponent.COMMAND_ABOUT;
        const about = table[name] || table[SearchCommandsComponent.COMMAND_ALIASES[name]];
        return about ? this._t(about[0], about[1]) : null;
    }

    /** How many commands a plain word would answer with, uncapped. */
    countCommandNames(query) {
        const needle = String(query || '').trim().toLowerCase();
        if (!needle) return 0;
        return Object.keys(this.availableCommands)
            .filter((name) => name.includes(needle)).length;
    }

    toggleGroup(groupId) {
        if (this.collapsedGroups.has(groupId)) {
            this.collapsedGroups.delete(groupId);
        } else {
            this.collapsedGroups.add(groupId);
        }
    }

    /**
     * Get list of available commands as collapsible groups
     * @returns {Array} Array of group headers and (if expanded) command rows
     */
    getAvailableCommands() {
        // Commands that act on a specific bookmark and benefit from a pre-filled name
        const bookmarkContextCmds = new Set(['remove', 'note', 'move', 'edit', 'copy']);
        const ctxName = this.contextBookmark ? this.contextBookmark.name : null;

        const result = [];
        const recent = typeof this.getRecentCommands === 'function' ? this.getRecentCommands() : [];
        const recentSlice = recent.slice(0, 5);
        // The commands used most, by name: another way in than the last few.
        const most = (typeof this.getMostUsedCommands === 'function' ? this.getMostUsedCommands() : []).slice(0, 5);
        if (recentSlice.length > 0 || most.length > 0) {
            // One line, two lists side by side: recent and most used.
            const sections = [];
            if (recentSlice.length) sections.push({ label: this._t('commands.paletteRecentCommands', 'Recent commands'), count: recentSlice.length });
            if (most.length) sections.push({ label: this._t('commands.paletteMostUsed', 'Most used'), count: most.length });
            result.push({
                type: 'command-chips',
                queries: [...recentSlice, ...most],
                sections,
                _chipCount: recentSlice.length + most.length,
            });
        }

        for (const group of this.commandGroups) {
            const isExpanded = !this.collapsedGroups.has(group.id);
            result.push({
                type: 'command-group-header',
                groupId: group.id,
                label: this._t(group.labelKey, group.label),
                count: group.commands.length,
                expanded: isExpanded
            });
            if (isExpanded) {
                for (const cmd of group.commands) {
                    // Glances is not part of the demo.
                    if (cmd === 'glances' && document.querySelector('meta[name="nextdash-demo"]')) continue;
                    // Nor is the assistant on a phone.
                    if (cmd === 'ask' && window.MobileExperience?.isPhoneLayout?.()) continue;
                    if (Object.prototype.hasOwnProperty.call(this.availableCommands, cmd)) {
                        const useCtx = ctxName && bookmarkContextCmds.has(cmd);
                        result.push({
                            name: useCtx ? ctxName : '',
                            shortcut: `:${cmd.toUpperCase()}`,
                            completion: useCtx
                                ? `:${cmd.toUpperCase()} ${ctxName}`
                                : `:${cmd.toUpperCase()} `,
                            meta: this.aboutCommand(cmd),
                            type: 'command-completion',
                            groupId: group.id
                        });
                    }
                }
            }
        }
        return result;
    }

    /**
     * Handle the :theme command
     * @param {Array} args - Arguments after 'theme'
     * @param {string} fullQuery - The full query string
     * @returns {Array} Array of theme matches
     */
    handleThemeCommand(args, fullQuery) {
        return this.themeCommandHandler.handle(args);
    }

    handleNoteCommand(args, fullQuery) {
        return this.noteCommandHandler.handle(args, this.currentBookmarks, this.allBookmarks);
    }

    _noBookmarkSelectionRow(shortcut) {
        return [{
            name: this._t('commands.tagNoSelection', 'No bookmark selected — navigate to one first'),
            shortcut,
            type: 'command',
            action: () => ({ refresh: false }),
        }];
    }

    _resolveBookmarkActionTarget() {
        const dash = window.dashboardInstance;
        const kn = dash?.keyboardNavigation;
        if (kn && kn.currentIndex >= 0 && kn.currentIndex < kn.navigableElements.length) {
            const row = kn.navigableElements[kn.currentIndex];
            const bookmark = typeof kn.getSelectedBookmark === 'function' ? kn.getSelectedBookmark() : null;
            if (row && bookmark) {
                const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
                return {
                    row,
                    bookmark,
                    bookmarkIndex: Number.isFinite(bookmarkIndex) ? bookmarkIndex : -1,
                };
            }
        }

        const ctx = this.contextBookmark;
        const url = String(ctx?.url || '').trim();
        if (!ctx || !url || !dash) {
            return null;
        }

        // Not a smart collection's copy, which comes first and cannot be
        // edited in place.
        const rows = document.querySelectorAll('#dashboard-layout .category:not([data-smart-collection="true"]) .bookmark-link[data-bookmark-url]');
        for (const row of rows) {
            const rowUrl = String(row.getAttribute('data-bookmark-url') || '').trim();
            if (!rowUrl || rowUrl !== url) continue;
            const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
            const bookmark = Number.isFinite(bookmarkIndex) && bookmarkIndex >= 0
                ? (dash.bookmarks || [])[bookmarkIndex]
                : ctx;
            return {
                row,
                bookmark: bookmark || ctx,
                bookmarkIndex: Number.isFinite(bookmarkIndex) ? bookmarkIndex : -1,
            };
        }

        return { row: null, bookmark: ctx, bookmarkIndex: -1 };
    }

    _ensureKeyboardSelectionForRow(row) {
        const kn = window.dashboardInstance?.keyboardNavigation;
        if (!kn || !row) return;
        if (typeof kn.updateNavigableElements === 'function') {
            kn.updateNavigableElements();
        }
        const idx = kn.navigableElements.indexOf(row);
        if (idx < 0) return;
        kn.currentIndex = idx;
        if (typeof kn.highlightCurrentElement === 'function') {
            kn.highlightCurrentElement();
        }
    }

    _copyUrlToClipboard(url, row) {
        const trimmed = String(url || '').trim();
        if (!trimmed) return false;

        const flashRow = () => {
            if (!row) return;
            // Shared helper: the remove/reflow/add dance replays an animation that
            // may still be running, and was written out by hand in five places.
            window.dashboardInstance?.bookmarkRows?.restartRowAnimation?.(row, 'bookmark-copy-flash');
        };

        const done = () => {
            flashRow();
            const dash = window.dashboardInstance;
            if (dash?.showNotification) {
                const raw = this.language?.t?.('dashboard.urlCopied');
                const msg = raw && raw !== 'dashboard.urlCopied' ? raw : 'URL copied';
                dash.showNotification(msg, 'success', { duration: 2000 });
            }
        };

        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(trimmed).then(done).catch(() => {
                const ta = document.createElement('textarea');
                ta.value = trimmed;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                try { document.execCommand('copy'); } catch { /* ignore */ }
                document.body.removeChild(ta);
                done();
            });
            return true;
        }

        const ta = document.createElement('textarea');
        ta.value = trimmed;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch { /* ignore */ }
        document.body.removeChild(ta);
        done();
        return true;
    }

    handleMoveCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        const target = this._resolveBookmarkActionTarget();
        if (!target?.bookmark) {
            return this._noBookmarkSelectionRow(':MOVE');
        }

        const name = target.bookmark.name || target.bookmark.url || '';
        return [{
            name: this._t('commands.moveLabel', 'Move "{name}"…').replace('{name}', name),
            shortcut: ':MOVE',
            stateId: 'move',
            type: 'command',
            action: () => {
                if (target.row) {
                    this._ensureKeyboardSelectionForRow(target.row);
                    if (typeof dash.showMovePopover === 'function') {
                        dash.showMovePopover(target.row, target.bookmark, target.bookmarkIndex);
                    } else {
                        dash.keyboardNavigation?.openMovePopoverForCurrent?.();
                    }
                } else {
                    dash.keyboardNavigation?.openMovePopoverForCurrent?.();
                }
                return { refresh: false };
            },
        }];
    }

    handleEditCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        // `:edit mode` switches the dashboard's edit mode; plain `:edit` edits the selected bookmark.
        if ((args[0] || '').toLowerCase() === 'mode') {
            return [{
                name: this._t('commands.editModeLabel', 'Edit mode'),
                shortcut: ':EDIT',
                type: 'command',
                action: () => this._runOverlayAction(async () => {
                    dash.editMode?.toggle?.();
                }),
            }];
        }

        const target = this._resolveBookmarkActionTarget();
        if (!target?.bookmark) {
            return this._noBookmarkSelectionRow(':EDIT');
        }

        const name = target.bookmark.name || target.bookmark.url || '';
        return [{
            name: this._t('commands.editLabel', 'Edit "{name}"').replace('{name}', name),
            shortcut: ':EDIT',
            stateId: 'edit',
            type: 'command',
            action: () => {
                if (target.row) {
                    this._ensureKeyboardSelectionForRow(target.row);
                }
                const opened = typeof dash.tryOpenInlineBookmarkEdit === 'function'
                    && dash.tryOpenInlineBookmarkEdit();
                if (!opened) {
                    return false;
                }
                return { refresh: false };
            },
        }];
    }

    handleCopyCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        const target = this._resolveBookmarkActionTarget();
        if (!target?.bookmark) {
            return this._noBookmarkSelectionRow(':COPY');
        }

        const name = target.bookmark.name || target.bookmark.url || '';
        const url = String(target.bookmark.url || '').trim();
        return [{
            name: this._t('commands.copyLabel', 'Copy URL — {name}').replace('{name}', name),
            shortcut: ':COPY',
            stateId: 'copy',
            type: 'command',
            action: () => {
                if (this._copyUrlToClipboard(url, target.row)) {
                    return { refresh: false };
                }
                return false;
            },
        }];
    }

    handlePageCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash?.pages?.length) {
            return [];
        }

        const query = args.join(' ').trim();

        // `:page new <name>` creates instead of switching. It is offered as a
        // completion when the list is bare so the palette teaches the form.
        const newPage = this._parseCreateSubcommand(query);
        const switchRow = (page) => ({
            ...this._markCurrentRow(page.name || `Page ${page.id}`, dash.samePageId(page.id, dash.currentPageId)),
            shortcut: ':PAGE',
            stateId: `page:${page.id}`,
            type: 'command',
            action: () => this._switchPage(dash, page.id),
        });
        if (newPage.matched) {
            // A page may itself be called "New …": that one first.
            const named = this._namedLikeQuery(dash.pages, query).map(switchRow);
            if (!newPage.name) {
                return [...named, {
                    name: this._t('commands.pageNewHint', 'Type a name for the new page'),
                    shortcut: ':PAGE',
                    type: 'command',
                    action: () => ({ refresh: false }),
                }];
            }
            return [...named, {
                name: this._t('commands.pageNewLabel', 'Create page "{name}"').replace('{name}', newPage.name),
                shortcut: ':PAGE',
                type: 'command',
                action: async () => {
                    const created = await dash.structureCreate.createPageFromForm(newPage.name);
                    if (created.error) {
                        dash.showErrorNotification?.(created.error);
                        return { refresh: false };
                    }
                    this._closeCommandPalette();
                    await dash.requestPageNavigation(created.id);
                    return { refresh: false };
                },
            }];
        }

        if (!query) {
            const rows = dash.pages.map((page, index) => {
                const label = page.name || `Page ${index + 1}`;
                const isCurrent = dash.samePageId(page.id, dash.currentPageId);
                return {
                    ...this._markCurrentRow(label, isCurrent),
                    shortcut: ':PAGE',
                    stateId: `page:${page.id}`,
                    meta: String(index + 1),
                    type: 'command',
                    action: () => this._switchPage(dash, page.id),
                };
            });
            rows.push({
                name: this._t('commands.pageNewOption', 'New page…'),
                shortcut: ':PAGE',
                completion: ':page new ',
                type: 'command-completion',
            });
            return rows;
        }

        const parsed = parseInt(query, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= dash.pages.length && String(parsed) === query) {
            const page = dash.pages[parsed - 1];
            return [{
                name: page.name || `Page ${parsed}`,
                shortcut: ':PAGE',
                stateId: `page:${page.id}`,
                type: 'command',
                action: () => this._switchPage(dash, page.id),
            }];
        }

        const q = query.toLowerCase();
        const matches = dash.pages.filter((page) => {
            const name = String(page.name || '').toLowerCase();
            return name.includes(q) || String(page.id) === query;
        });

        if (matches.length === 0) {
            return [];
        }

        return matches.map(switchRow);
    }

    /**
     * Read a leading `new` off `:page` / `:category` arguments.
     *
     * `matched` is true for the bare word too, so `:page new` can prompt for a
     * name rather than silently searching for a page called "new". Anything
     * after it is the name, taken verbatim — names contain spaces.
     */
    _parseCreateSubcommand(query) {
        const trimmed = String(query || '').trim();
        if (!/^new(\s|$)/i.test(trimmed)) {
            return { matched: false, name: '' };
        }
        return { matched: true, name: trimmed.slice(3).trim() };
    }

    /** The pages or categories whose name starts with what was typed, "new" included. */
    _namedLikeQuery(list, query) {
        const q = String(query || '').trim().toLowerCase();
        return (list || []).filter((entry) => String(entry?.name || '').toLowerCase().startsWith(q));
    }


    async _switchPage(dashboard, pageId) {
        if (dashboard.samePageId(pageId, dashboard.currentPageId)) {
            return this._paletteRefresh(`page:${pageId}`);
        }
        try {
            await dashboard.requestPageNavigation(pageId);
        } catch {
            return false;
        }
        return this._paletteRefresh(`page:${pageId}`);
    }

    handleRecentCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        return [{
            name: this._t('commands.recentLabel', 'Open recent bookmarks'),
            shortcut: ':RECENT',
            type: 'command',
            action: () => this._runOverlayAction(() => dash.toggleRecentBookmarksModal()),
        }];
    }

    handleOverviewCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash?.pages?.length) {
            return [];
        }

        return [{
            name: this._t('commands.overviewLabel', 'Page overview'),
            shortcut: ':OVERVIEW',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                return dash.showPageOverlay().then(() => ({ refresh: false }));
            },
        }];
    }

    handleInboxCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        const inbox = dash?.inbox;
        if (!inbox?.isEnabled?.()) {
            return [{
                name: this._t('commands.inboxDisabled', 'Inbox is disabled in settings'),
                shortcut: ':INBOX',
                type: 'command',
                action: () => ({ refresh: false }),
            }];
        }

        const sub = String(args[0] || '').trim().toLowerCase();
        if (!sub || sub === 'open') {
            return [{
                name: this._t('commands.inboxOpenLabel', 'Open Inbox page'),
                shortcut: ':INBOX',
                type: 'command',
                action: () => this._runOverlayAction(async () => {
                    await inbox.openInboxView();
                }),
            }];
        }
        if (sub === 'triage' || sub.startsWith('triage')) {
            return [{
                name: this._t('commands.inboxTriageLabel', 'Triage inbox items'),
                shortcut: ':INBOX TRIAGE',
                type: 'command',
                action: () => this._runOverlayAction(async () => {
                    await inbox.startTriage();
                }),
            }];
        }
        if ('triage'.startsWith(sub)) {
            return [{
                name: '',
                shortcut: ':INBOX',
                completion: ':inbox triage ',
                type: 'command-completion',
            }];
        }
        return [{
            name: '',
            shortcut: ':INBOX',
            completion: ':inbox ',
            type: 'command-completion',
        }];
    }

    handleCheatCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        return [{
            name: window.MobileExperience?.isPhoneLayout?.()
                ? this._t('mobile.guide.title', 'What works on a phone')
                : this._t('commands.cheatLabel', 'Keyboard cheat sheet'),
            shortcut: ':CHEAT',
            type: 'command',
            action: () => this._runOverlayAction(() => dash.showKeyboardCheatSheet()),
        }];
    }

    handleWhatsNewCommand(args, fullQuery) {
        return [{
            name: this._t('commands.whatsNewLabel', "What's new"),
            shortcut: ':WHATSNEW',
            type: 'command',
            action: () => this._runOverlayAction(() => {
                window.openWhatsNewModal?.({ force: true });
            }),
        }];
    }

    // The checkup: a round through what is worth tidying on the dashboard.
    handleCheckupCommand(args, fullQuery) {
        return [{
            name: this._t('commands.checkupLabel', 'Start the checkup'),
            shortcut: ':CHECKUP',
            type: 'command',
            action: () => this._runOverlayAction(async () => {
                await window.Checkup?.open?.();
            }),
        }];
    }

    // The latest weekly digest, the same window the card and the push open.
    handleDigestCommand(args, fullQuery) {
        return [{
            name: this._t('commands.digestLabel', 'Weekly digest'),
            shortcut: ':DIGEST',
            type: 'command',
            action: () => this._runOverlayAction(async () => {
                const shown = await window.DigestNotice?.openDigest?.();
                if (!shown) {
                    window.dashboardInstance?.notifications?.notifyConfig?.('digestShowNone', 'No digest yet.', 'info');
                }
            }),
        }];
    }

    // :ask [question] -- the assistant panel; with text it opens a new
    // conversation and sends the question.
    handleAskCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (window.MobileExperience?.isPhoneLayout?.()) return [];
        if (window.DemoLock?.on) {
            return [{
                name: this._t('commands.askDemo', 'The assistant is not available in the demo'),
                shortcut: ':ASK',
                type: 'command',
                action: () => ({ refresh: false }),
            }];
        }
        if (dash?.settings?.aiEnabled !== true) {
            return [{
                name: this._t('commands.askOff', 'The assistant is off. Set it up in Config'),
                shortcut: ':ASK',
                type: 'command',
                action: () => this._runOverlayAction(() => dash?.config?.openAssistantFold?.()),
            }];
        }
        const question = (args || []).join(' ').trim();
        return [{
            name: question
                ? this._t('commands.askQuestion', 'Ask: {question}').replace('{question}', () => question)
                : this._t('commands.askOpen', 'Open the assistant'),
            shortcut: ':ASK',
            type: 'command',
            action: () => this._runOverlayAction(() => window.AssistantPanel?.open?.({ question })),
        }];
    }

    handleChangesTourCommand(args, fullQuery) {
        return [{
            name: this._t('commands.changesTourLabel', 'What has changed — the tour'),
            shortcut: ':CHANGES',
            type: 'command',
            action: () => this._runOverlayAction(() => {
                window.ChangesTour?.open?.();
            }),
        }];
    }

    handleAddCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        return [{
            name: this._t('commands.addLabel', 'Quick-add bookmark line'),
            shortcut: ':ADD',
            type: 'command',
            action: () => this._runOverlayAction(() => dash.showOmnibox()),
        }];
    }

    handleReloadCommand(args, fullQuery) {
        return [{
            name: this._t('commands.reloadLabel', 'Reload dashboard'),
            shortcut: ':RELOAD',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                window.location.reload();
                return { navigate: true };
            },
        }];
    }

    handleConfigCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        if (!dash) return [];

        const query = args.join(' ').trim().toLowerCase();
        const sectionRow = (section) => ({
            name: this._t(section.labelKey, section.fallback),
            shortcut: ':CONFIG',
            type: 'command',
            action: () => this._openConfigSection(section),
        });

        if (!query) {
            return [
                {
                    name: this._t('commands.configOpen', 'Open config'),
                    shortcut: ':CONFIG',
                    type: 'command',
                    action: () => this._openConfig(),
                },
                ...this._CONFIG_SECTIONS.map((section) => ({
                    name: this._t(section.labelKey, section.fallback),
                    shortcut: ':CONFIG',
                    completion: `:config ${section.id} `,
                    type: 'command-completion',
                })),
            ];
        }

        const exact = this._CONFIG_SECTIONS.find((section) => section.id === query);
        if (exact) {
            return [sectionRow(exact)];
        }

        const matches = this._CONFIG_SECTIONS.filter((section) => (
            section.id.startsWith(query) || section.id.includes(query)
        ));
        if (matches.length === 0) {
            return [];
        }

        return matches.map((section) => sectionRow(section));
    }

    // ─── :pin / :unpin ────────────────────────────────────────────────────────

    /** The length named after `:pin` (tonight, weekend, week), or null. */
    _pinChoice(args) {
        const word = String((args || [])[0] || '').toLowerCase();
        if (!word) return null;
        return window.DashboardPinUntil?.choices?.().find((c) => c.id === word) || null;
    }

    handlePinCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const isUnpin = /^\s*:\s*unpin\b/i.test(fullQuery);
        const ctx = this.contextBookmark;

        if (!ctx) {
            return [{
                name: this._t('commands.tagNoSelection', 'No bookmark selected — navigate to one first'),
                shortcut: isUnpin ? ':UNPIN' : ':PIN',
                action: () => true,
                type: 'command'
            }];
        }

        const currentlyPinned = Boolean(ctx.pinned);
        // A length ("tonight", "weekend", "week") always pins, or changes the
        // pin: it is not a toggle.
        const pinFor = isUnpin ? null : this._pinChoice(args);
        const willPin = isUnpin ? false : (pinFor ? true : !currentlyPinned);
        const name = ctx.name || ctx.url || '';
        const label = willPin
            ? this._t('commands.pinLabel', 'Pin "{name}"').replace('{name}', name)
            : this._t('commands.unpinLabel', 'Unpin "{name}"').replace('{name}', name);

        return [{
            name: `${label} (${this._stateOnOff(currentlyPinned)})`,
            shortcut: isUnpin ? ':UNPIN' : ':PIN',
            stateId: 'pin',
            type: 'command',
            action: () => {
                // No flip here: DashboardPinUntil.write applies it synchronously
                // before its first await, so the refresh below still sees the
                // new value — and a failed write can put it back.
                // `:pin` pins for good; `:pin tonight|weekend|week` for a while.
                const until = willPin && pinFor ? pinFor.until : 0;
                window.DashboardPinUntil?.write(ctx, willPin, until);
                return this._paletteRefresh('pin');
            }
        }];
    }

    // ─── :related ─────────────────────────────────────────────────────────────

    /**
     * `:related` lists the links that belong with the bookmark under the cursor;
     * `:related <name>` with the one found by name. Enter opens a link, Alt+Enter
     * goes to its place on the dashboard (Shift+Enter is the web). The list arrives from the server, so the
     * rows are filled in by a second draw of the palette once it has.
     */
    handleRelatedCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        const related = dash?.related;
        if (!related) return [];
        const needle = (args || []).join(' ').trim().toLowerCase();
        let target = this.contextBookmark;
        if (needle) {
            const hits = this._getTagBookmarkPool().filter((b) => String(b.name || '').toLowerCase().includes(needle));
            hits.sort((a, b) => (String(a.name || '').toLowerCase().startsWith(needle) ? 0 : 1)
                - (String(b.name || '').toLowerCase().startsWith(needle) ? 0 : 1)
                || String(a.name).length - String(b.name).length);
            target = hits[0] || null;
            if (!target) {
                return [{
                    name: this._t('commands.remindNoMatch', 'No bookmark matches "{name}"').replace('{name}', needle),
                    shortcut: ':RELATED', action: () => true, type: 'command',
                }];
            }
        }
        if (!target) {
            return [{
                name: this._t('commands.tagNoSelection', 'No bookmark selected — navigate to one first'),
                shortcut: ':RELATED', action: () => true, type: 'command',
            }];
        }
        const links = related.cached(target);
        if (!links) {
            // Ask once, then draw the query again with the answer.
            void related.for(target).then(() => {
                if (/^:related\b/i.test(dash.searchComponent?.currentQuery || '')) dash.searchComponent.updateSearch?.();
            });
            return [{
                name: this._t('commands.relatedLooking', 'Looking for links related to "{name}"…').replace('{name}', target.name || target.url),
                shortcut: ':RELATED', action: () => true, type: 'command',
            }];
        }
        if (!links.length) {
            return [{
                name: this._t('commands.relatedNone', 'No links related to "{name}"').replace('{name}', target.name || target.url),
                shortcut: ':RELATED', action: () => true, type: 'command',
            }];
        }
        return links.map((link) => ({
            name: `${link.name || link.url} (${related.reasonText(link)})`,
            shortcut: ':RELATED',
            type: 'command',
            action: (event) => this._runOverlayAction(() => related.activate(link, event)),
        }));
    }

    // ─── :remind ──────────────────────────────────────────────────────────────

    /**
     * `:remind <when>` sets a reminder on the bookmark under the cursor;
     * `:remind <name> <when>` on a bookmark found by name; `:remind` alone lists
     * the presets for the bookmark under the cursor. `:remind clear` removes it.
     *
     * The time is the last one or two words (`tomorrow`, `3h`, `next week`,
     * `24 dec`); whatever comes before it is the name.
     */
    handleRemindCommand(args, fullQuery) {
        const dash = window.dashboardInstance;
        const reminders = dash?.reminders;
        if (!reminders) return [];
        const words = (args || []).map((word) => String(word || '').trim()).filter(Boolean);
        const row = (bookmark, at, label) => ({
            name: label,
            shortcut: ':REMIND',
            type: 'command',
            action: () => this._runOverlayAction(() => {
                void reminders.set({ bookmark, pageId: Number(bookmark.pageId) || Number(dash.currentPageId) }, at);
            }),
        });
        const describe = (bookmark, at) => (at > 0
            ? this._t('commands.remindLabel', 'Remind me of "{name}" {time}')
                .replace('{name}', bookmark.name || bookmark.url).replace('{time}', reminders.formatWhen(at))
            : this._t('commands.remindClearLabel', 'Remove the reminder on "{name}"')
                .replace('{name}', bookmark.name || bookmark.url));

        // The time: the longest tail of the words that reads as one.
        let at = 0;
        let nameWords = words;
        const isClear = words[words.length - 1]?.toLowerCase() === 'clear';
        if (isClear) {
            nameWords = words.slice(0, -1);
        } else {
            for (const take of [2, 1]) {
                if (words.length < take) continue;
                const parsed = reminders.parseWhen(words.slice(-take).join(' '));
                if (parsed) { at = parsed; nameWords = words.slice(0, -take); break; }
            }
        }

        let target = null;
        if (nameWords.length) {
            const needle = nameWords.join(' ').toLowerCase();
            const pool = this._getTagBookmarkPool();
            const hits = pool.filter((b) => String(b.name || '').toLowerCase().includes(needle));
            hits.sort((a, b) => {
                const as = String(a.name || '').toLowerCase().startsWith(needle) ? 0 : 1;
                const bs = String(b.name || '').toLowerCase().startsWith(needle) ? 0 : 1;
                return as - bs || String(a.name).length - String(b.name).length;
            });
            if ((at || isClear) && hits.length) {
                return hits.slice(0, 5).map((b) => row(b, isClear ? 0 : at, describe(b, isClear ? 0 : at)));
            }
            if (!hits.length) {
                return [{
                    name: this._t('commands.remindNoMatch', 'No bookmark matches "{name}"').replace('{name}', nameWords.join(' ')),
                    shortcut: ':REMIND', action: () => true, type: 'command',
                }];
            }
            target = hits[0];
        } else {
            target = this.contextBookmark;
        }
        if (!target) {
            return [{
                name: this._t('commands.tagNoSelection', 'No bookmark selected — navigate to one first'),
                shortcut: ':REMIND', action: () => true, type: 'command',
            }];
        }
        if (isClear) return [row(target, 0, describe(target, 0))];
        if (at) return [row(target, at, describe(target, at))];
        // No time typed yet: the presets, for the bookmark found or under the cursor.
        return reminders.presets().map((p) => row(target, p.at, `${describe(target, p.at)} (${p.label})`));
    }

    // ─── :tag (browse by tag in palette; +/− mutates focused bookmark) ───────

    _t(key, fallback) {
        const v = this.language?.t?.(key);
        return v && v !== key ? v : fallback;
    }

    _normalizeTagQuery(raw) {
        let s = String(raw || '').trim().toLowerCase();
        if (s.startsWith('tag:')) {
            s = s.slice(4).trim();
        }
        return s;
    }

    _getTagBookmarkPool() {
        const dash = window.dashboardInstance;
        if (!dash) return [];
        if (dash.settings?.globalShortcuts && Array.isArray(dash.allBookmarks) && dash.allBookmarks.length) {
            return dash.allBookmarks;
        }
        const seen = new Set();
        const out = [];
        for (const bookmark of [...(this.currentBookmarks || []), ...(this.allBookmarks || [])]) {
            const url = String(bookmark?.url || '').trim();
            if (!url || seen.has(url)) continue;
            seen.add(url);
            out.push(bookmark);
        }
        return out;
    }

    _getRankedTags() {
        const counts = new Map();
        for (const bookmark of this._getTagBookmarkPool()) {
            for (const raw of bookmark?.tags || []) {
                const tag = String(raw || '').trim().toLowerCase();
                if (!tag) continue;
                counts.set(tag, (counts.get(tag) || 0) + 1);
            }
        }
        return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    }

    _bookmarkMatchesTagQuery(bookmark, tagQuery) {
        const q = this._normalizeTagQuery(tagQuery);
        if (!q) return false;
        return (bookmark?.tags || []).some((tag) => String(tag).toLowerCase().includes(q));
    }

    _getTagNameCompletionRows(partial) {
        const q = this._normalizeTagQuery(partial);
        const ranked = this._getRankedTags();
        const filtered = q
            ? ranked.filter(([tag]) => tag.includes(q))
            : ranked;
        return filtered.slice(0, 16).map(([tag, count]) => {
            const countLabel =
                count === 1
                    ? this._t('commands.tagBookmarkCountOne', '1 bookmark')
                    : this._t('commands.tagBookmarkCountMany', '{count} bookmarks').replace('{count}', String(count));
            return {
                name: `#${tag}`,
                shortcut: ':TAG',
                completion: `:tag ${tag} `,
                type: 'command-completion',
                meta: countLabel,
            };
        });
    }

    _getTagBrowseBookmarkRows(tagQuery) {
        const q = this._normalizeTagQuery(tagQuery);
        const matches = this._getTagBookmarkPool().filter((bookmark) => this._bookmarkMatchesTagQuery(bookmark, q));
        const cap = 45;

        if (!matches.length) {
            return [{
                name: this._t('commands.tagNoBookmarks', 'No bookmarks with tag “{tag}”').replace('{tag}', q || tagQuery),
                shortcut: ':TAG',
                type: 'command',
                action: () => true,
            }];
        }

        const rows = matches.slice(0, cap).map((bookmark, i) => {
            const tags = (bookmark.tags || []).filter((t) => String(t).toLowerCase().includes(q));
            return {
                name: bookmark.name || bookmark.url,
                shortcut:
                    bookmark.shortcut && String(bookmark.shortcut).trim()
                        ? String(bookmark.shortcut).trim()
                        : `#${i + 1}`,
                bookmark,
                type: 'bookmark',
                meta: tags.map((t) => `#${t}`).join(' '),
            };
        });

        if (matches.length > cap) {
            rows.push({
                name: this._t('commands.tagBrowseTruncated', 'Showing {shown} of {total} — refine the tag name')
                    .replace('{shown}', String(cap))
                    .replace('{total}', String(matches.length)),
                shortcut: '…',
                type: 'command',
                action: () => true,
            });
        }

        return rows;
    }

    _handleTagMutate(rawName, forceAdd) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const ctx = this.contextBookmark;
        const tagName = this._normalizeTagQuery(rawName);

        if (!ctx) {
            return [{
                name: this._t('commands.tagNoSelection', 'No bookmark selected — navigate to one first'),
                shortcut: ':TAG',
                action: () => true,
                type: 'command',
            }];
        }

        if (!tagName) {
            return [{
                name: this._t('commands.tagMutateNeedName', 'Type :tag +name or :tag -name to add or remove a tag'),
                shortcut: ':TAG',
                completion: ':tag +',
                type: 'command-completion',
            }];
        }

        const tags = Array.isArray(ctx.tags) ? [...ctx.tags] : [];
        const idx = tags.indexOf(tagName);
        const remove = forceAdd === false || (forceAdd !== true && idx >= 0);
        const newTags = remove ? tags.filter((t) => t !== tagName) : (idx >= 0 ? tags : [...tags, tagName]);
        const label = remove
            ? this._t('commands.tagRemoveLabel', 'Remove tag "#{tag}" from "{name}"')
                  .replace('{tag}', tagName)
                  .replace('{name}', ctx.name)
            : this._t('commands.tagAddLabel', 'Add tag "#{tag}" to "{name}"')
                  .replace('{tag}', tagName)
                  .replace('{name}', ctx.name);

        return [{
            name: label,
            shortcut: ':TAG',
            stateId: `tag:${tagName}`,
            type: 'command',
            action: () => {
                // Applies the tags at once, and remembers the old ones for a failed save.
                this._persistBookmarkField(ctx, { tags: newTags });
                return this._paletteRefresh(`tag:${tagName}`);
            },
        }];
    }

    handleTagCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const rawJoined = args.join(' ').trim();
        if (rawJoined.startsWith('+')) {
            return this._handleTagMutate(rawJoined.slice(1).trim(), true);
        }
        if (rawJoined.startsWith('-')) {
            return this._handleTagMutate(rawJoined.slice(1).trim(), false);
        }

        const tagQuery = this._normalizeTagQuery(
            args.map((part) => this._normalizeTagQuery(part)).filter(Boolean).join(' ') || rawJoined
        );

        if (!tagQuery) {
            const rows = this._getTagNameCompletionRows('');
            const ctx = this.contextBookmark;
            if (ctx) {
                const existing =
                    Array.isArray(ctx.tags) && ctx.tags.length
                        ? ctx.tags.map((t) => `#${t}`).join(' ')
                        : this._t('commands.tagNoneOnBookmark', 'none');
                rows.unshift({
                    name: `"${ctx.name}" — ${this._t('commands.tagCurrentOnBookmark', 'tags')}: ${existing}`,
                    shortcut: ':TAG',
                    completion: ':tag ',
                    type: 'command-completion',
                });
                rows.unshift({
                    name: this._t(
                        'commands.tagMutateHint',
                        'On this bookmark: :tag +name to add, :tag -name to remove'
                    ),
                    shortcut: ':TAG',
                    type: 'command',
                    action: () => true,
                });
            }
            if (!rows.length) {
                return [{
                    name: this._t('commands.tagLibraryEmpty', 'No tags yet — add tags in config → bookmarks'),
                    shortcut: ':TAG',
                    type: 'command',
                    action: () => true,
                }];
            }
            return rows;
        }

        const rows = [];
        const ranked = this._getRankedTags();
        const exactTag = ranked.some(([tag]) => tag === tagQuery);
        const prefixOnly = ranked.filter(([tag]) => tag.startsWith(tagQuery) && tag !== tagQuery);

        if (!exactTag && prefixOnly.length > 0) {
            rows.push(
                ...prefixOnly.slice(0, 8).map(([tag, count]) => {
                    const countLabel =
                        count === 1
                            ? this._t('commands.tagBookmarkCountOne', '1 bookmark')
                            : this._t('commands.tagBookmarkCountMany', '{count} bookmarks').replace(
                                  '{count}',
                                  String(count)
                              );
                    return {
                        name: `#${tag}`,
                        shortcut: ':TAG',
                        completion: `:tag ${tag} `,
                        type: 'command-completion',
                        meta: countLabel,
                    };
                })
            );
        }

        rows.push(...this._getTagBrowseBookmarkRows(tagQuery));
        return rows;
    }

    _getVisiblePageCategories() {
        const categories = [];
        document.querySelectorAll('.category[data-category-id]').forEach((el) => {
            if (el.getAttribute('data-collapsed') === 'true') {
                return;
            }
            const id = el.getAttribute('data-category-id') || '';
            const titleEl = el.querySelector('.category-title-name');
            const name = titleEl?.getAttribute('title')
                || titleEl?.textContent?.trim()
                || id;
            categories.push({
                id,
                name,
                index: categories.length + 1,
            });
        });
        return categories;
    }

    _jumpToCategoryIndex(dashboard, index) {
        // Closed first: closing puts the cursor back on the row it was on.
        this._closeCommandPalette();
        dashboard?.keyboardNavigation?.jumpToCategory?.(index);
        return { refresh: false };
    }

    handleCategoryCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const query = args.join(' ').trim();
        const categories = this._getVisiblePageCategories();

        // Before the empty check: a page with no categories is exactly when
        // `:category new <name>` is most useful.
        const newCategory = this._parseCreateSubcommand(query);
        if (newCategory.matched) {
            // One that is itself called "New" or "New …" comes first.
            const named = this._namedLikeQuery(categories, query).map((category) => ({
                name: category.name,
                shortcut: ':CATEGORY',
                meta: String(category.index),
                type: 'command',
                action: () => this._jumpToCategoryIndex(dashboard, category.index),
            }));
            if (!newCategory.name) {
                return [...named, {
                    name: this._t('commands.categoryNewHint', 'Type a name for the new category'),
                    shortcut: ':CATEGORY',
                    type: 'command',
                    action: () => ({ refresh: false }),
                }];
            }
            return [...named, {
                name: this._t('commands.categoryNewLabel', 'Create category "{name}"').replace('{name}', newCategory.name),
                shortcut: ':CATEGORY',
                type: 'command',
                action: async () => {
                    const pageId = dashboard.currentPageId;
                    const created = await dashboard.structureCreate.createCategoryFromForm(pageId, newCategory.name);
                    if (created.error) {
                        dashboard.showErrorNotification?.(created.error);
                        return { refresh: false };
                    }
                    this._closeCommandPalette();
                    // Another page was opened while it saved.
                    if (Number(dashboard.currentPageId) !== Number(pageId)) return { refresh: false };
                    // Empty categories are hidden by default; the one just made stays in view.
                    dashboard.pinnedEmptyCategoryId = created.id;
                    await dashboard.loadPageBookmarks(pageId, { skipInlineEditConfirm: true });
                    return { refresh: false };
                },
            }];
        }

        // No categories yet — the only useful thing to offer is making the first.
        if (categories.length === 0) {
            return [{
                name: this._t('commands.categoryNewFirst', 'No categories yet — create the first'),
                shortcut: ':CATEGORY',
                completion: ':category new ',
                type: 'command-completion',
            }];
        }

        if (!query) {
            const rows = categories.map((category) => ({
                name: category.name,
                shortcut: ':CATEGORY',
                meta: String(category.index),
                completion: `:category ${category.name} `,
                type: 'command-completion',
            }));
            rows.push({
                name: this._t('commands.categoryNewOption', 'New category…'),
                shortcut: ':CATEGORY',
                completion: ':category new ',
                type: 'command-completion',
            });
            return rows;
        }

        const parsed = parseInt(query, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= categories.length && String(parsed) === query) {
            const category = categories[parsed - 1];
            return [{
                name: category.name,
                shortcut: ':CATEGORY',
                meta: String(parsed),
                type: 'command',
                action: () => this._jumpToCategoryIndex(dashboard, parsed),
            }];
        }

        const q = query.toLowerCase();
        const matches = categories.filter((category) => {
            const name = String(category.name || '').toLowerCase();
            const id = String(category.id || '').toLowerCase();
            // An id is not on screen: only a whole one counts, or "cat" is every category.
            return name.includes(q) || id === q;
        });

        if (matches.length === 0) {
            return [];
        }

        return matches.map((category) => ({
            name: category.name,
            shortcut: ':CATEGORY',
            meta: String(category.index),
            type: 'command',
            action: () => this._jumpToCategoryIndex(dashboard, category.index),
        }));
    }

    // ─── :open ────────────────────────────────────────────────────────────────

    static OPEN_TABS_CAP = 15;
    static OPEN_LAST_DEFAULT = 5;
    static OPEN_LAST_MAX = 50;

    _openTabsAction(bookmarks) {
        return () => {
            // The dashboard's own way: only web addresses, and each one counts as opened.
            window.dashboardInstance?.openBookmarksInNewTabs(bookmarks);
            return { refresh: false };
        };
    }

    _buildOpenTabRows(bookmarks, labels) {
        const list = (bookmarks || []).filter((b) => b && String(b.url || '').trim());
        if (list.length === 0) return [];

        const cap = SearchCommandsComponent.OPEN_TABS_CAP;
        const rows = [];
        const n = list.length;

        if (n <= cap) {
            rows.push({
                name: labels.all(n),
                shortcut: ':OPEN',
                type: 'command',
                action: this._openTabsAction(list),
            });
        } else {
            rows.push({
                name: labels.first(cap, n),
                shortcut: ':OPEN',
                type: 'command',
                action: this._openTabsAction(list.slice(0, cap)),
            });
            rows.push({
                name: labels.all(n),
                shortcut: ':OPEN',
                type: 'command',
                action: this._openTabsAction(list),
            });
        }
        return rows;
    }

    _parseOpenLastCount(raw) {
        if (raw == null || raw === '') return SearchCommandsComponent.OPEN_LAST_DEFAULT;
        const n = parseInt(String(raw), 10);
        if (!Number.isFinite(n) || n < 1) return SearchCommandsComponent.OPEN_LAST_DEFAULT;
        return Math.min(n, SearchCommandsComponent.OPEN_LAST_MAX);
    }

    /** :open last — page-local only; see Dashboard.getRecentBookmarks (do not use allBookmarks). */
    _getRecentBookmarksForOpen(dashboard, count) {
        if (!dashboard || typeof dashboard.getRecentBookmarks !== 'function') return [];
        return dashboard.getRecentBookmarks(dashboard.bookmarks || [], count);
    }

    _openAllRows(dashboard) {
        const bookmarks = (dashboard.bookmarks || []).filter((b) => b && String(b.url || '').trim());
        if (bookmarks.length === 0) {
            return [{ name: 'No bookmarks on this page', shortcut: ':OPEN', action: () => true, type: 'command' }];
        }
        return this._buildOpenTabRows(bookmarks, {
            all: (n) => `Open all ${n} bookmark${n !== 1 ? 's' : ''} (${n} new tab${n !== 1 ? 's' : ''})`,
            first: (cap, total) => `Open first ${cap} of ${total} bookmarks (${cap} new tabs)`,
        });
    }

    _openLastRows(dashboard, requestedCount) {
        const recent = this._getRecentBookmarksForOpen(dashboard, requestedCount);
        const valid = recent.filter((b) => b && String(b.url || '').trim());
        if (valid.length === 0) {
            return [{
                name: 'No recently opened bookmarks on this page',
                shortcut: ':OPEN',
                action: () => true,
                type: 'command',
            }];
        }

        const labelCount = Math.min(requestedCount, valid.length);
        return this._buildOpenTabRows(valid, {
            all: (count) => `Open last ${labelCount} recent bookmark${count !== 1 ? 's' : ''} (${count} new tab${count !== 1 ? 's' : ''})`,
            first: (cap) => `Open first ${cap} of last ${labelCount} recent (${cap} new tabs)`,
        });
    }

    _openPinnedRows(dashboard) {
        const bookmarks = (dashboard.bookmarks || []).filter(
            (b) => b && b.pinned && String(b.url || '').trim()
        );
        if (bookmarks.length === 0) {
            return [{
                name: this._t('commands.openPinnedEmpty', 'No pinned bookmarks on this page'),
                shortcut: ':OPEN',
                type: 'command',
                action: () => ({ refresh: false }),
            }];
        }
        return this._buildOpenTabRows(bookmarks, {
            all: (n) => `Open ${n} pinned bookmark${n !== 1 ? 's' : ''} (${n} new tab${n !== 1 ? 's' : ''})`,
            first: (cap, total) => `Open first ${cap} of ${total} pinned (${cap} new tabs)`,
        });
    }

    _openTagNameCompletionRows() {
        return this._getTagNameCompletionRows('').map((row) => ({
            ...row,
            shortcut: ':OPEN',
            completion: row.completion.replace(':tag ', ':open tag '),
        }));
    }

    _bookmarksWithTagOnPage(dashboard, tagQuery) {
        const q = this._normalizeTagQuery(tagQuery);
        if (!q) return [];
        return (dashboard.bookmarks || []).filter((bookmark) => (
            bookmark
            && String(bookmark.url || '').trim()
            && (bookmark.tags || []).some((tag) => String(tag).toLowerCase() === q)
        ));
    }

    _openTagRows(dashboard, tagQuery) {
        const tagName = this._normalizeTagQuery(tagQuery);
        if (!tagName) {
            return this._openTagNameCompletionRows();
        }

        const bookmarks = this._bookmarksWithTagOnPage(dashboard, tagName);
        if (bookmarks.length === 0) {
            return [{
                name: this._t('commands.openTagEmpty', 'No bookmarks with tag “{tag}” on this page')
                    .replace('{tag}', tagName),
                shortcut: ':OPEN',
                type: 'command',
                action: () => ({ refresh: false }),
            }];
        }

        return this._buildOpenTabRows(bookmarks, {
            all: (n) => `Open ${n} bookmark${n !== 1 ? 's' : ''} with #${tagName} (${n} new tab${n !== 1 ? 's' : ''})`,
            first: (cap, total) => `Open first ${cap} of ${total} with #${tagName} (${cap} new tabs)`,
        });
    }

    /** This page's own categories, folded ones too: opening needs no block on screen. */
    _pageCategories(dashboard) {
        return (dashboard.categories || []).map((category, i) => ({
            id: String(category?.id || ''),
            name: String(category?.name || category?.id || ''),
            index: i + 1,
        }));
    }

    _bookmarksInCategoryOnPage(dashboard, categoryQuery) {
        const q = String(categoryQuery || '').trim().toLowerCase();
        if (!q) return [];
        const names = new Map(this._pageCategories(dashboard)
            .map((c) => [String(c.id), String(c.name || '').toLowerCase()]));
        return (dashboard.bookmarks || []).filter((bookmark) => {
            if (!bookmark || !String(bookmark.url || '').trim()) return false;
            const category = String(bookmark.category || '').trim().toLowerCase();
            const name = names.get(String(bookmark.category || '').trim()) || '';
            // Part of a name, never part of an id: "cat" is in every generated one.
            return category === q || (name && name.includes(q));
        });
    }

    _openCategoryCompletionRows(dashboard) {
        return this._pageCategories(dashboard).map((category) => ({
            name: category.name,
            shortcut: ':OPEN',
            completion: `:open category ${category.name} `,
            type: 'command-completion',
            meta: String(category.index),
        }));
    }

    _openCategoryRows(dashboard, categoryQuery) {
        const query = String(categoryQuery || '').trim();
        if (!query) {
            return this._openCategoryCompletionRows(dashboard);
        }

        const categories = this._pageCategories(dashboard);
        const exactCategory = categories.find((category) => (
            String(category.name || '').toLowerCase() === query.toLowerCase()
            || String(category.id || '').toLowerCase() === query.toLowerCase()
        ));
        const categoryName = exactCategory?.name || query;
        // A bookmark holds its category's id, never its name: compared with
        // the name, every category with a generated id read as empty.
        const bookmarks = exactCategory
            ? (dashboard.bookmarks || []).filter((bookmark) => (
                bookmark
                && String(bookmark.url || '').trim()
                && String(bookmark.category || '').trim() === String(exactCategory.id || '').trim()
            ))
            : this._bookmarksInCategoryOnPage(dashboard, query);

        if (bookmarks.length === 0) {
            return [{
                name: this._t('commands.openCategoryEmpty', 'No bookmarks in “{name}” on this page')
                    .replace('{name}', categoryName),
                shortcut: ':OPEN',
                type: 'command',
                action: () => ({ refresh: false }),
            }];
        }

        return this._buildOpenTabRows(bookmarks, {
            all: (n) => `Open ${n} in “${categoryName}” (${n} new tab${n !== 1 ? 's' : ''})`,
            first: (cap, total) => `Open first ${cap} of ${total} in “${categoryName}” (${cap} new tabs)`,
        });
    }

    handleOpenCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const scope = (args[0] || '').toLowerCase();

        if (!scope) {
            const completions = [
                { name: '', shortcut: ':OPEN', completion: ':open all ', type: 'command-completion' },
                { name: '', shortcut: ':OPEN', completion: ':open pinned ', type: 'command-completion' },
                { name: '', shortcut: ':OPEN', completion: ':open tag ', type: 'command-completion' },
                { name: '', shortcut: ':OPEN', completion: ':open category ', type: 'command-completion' },
                { name: '', shortcut: ':OPEN', completion: ':open last ', type: 'command-completion' },
                { name: '', shortcut: ':OPEN', completion: ':open last 5 ', type: 'command-completion' },
            ];
            return completions;
        }

        if (scope === 'tag') {
            return this._openTagRows(dashboard, args.slice(1).join(' ').trim());
        }

        if (scope === 'category' || scope === 'cat') {
            return this._openCategoryRows(dashboard, args.slice(1).join(' ').trim());
        }

        if (scope === 'pinned' || scope === 'pin') {
            if (args[1]) return [];
            return this._openPinnedRows(dashboard);
        }

        if (scope === 'all') {
            if (args[1]) return [];
            return this._openAllRows(dashboard);
        }

        if (scope === 'last' || scope === 'recent') {
            const count = this._parseOpenLastCount(args[1]);
            const rows = this._openLastRows(dashboard, count);
            if (!args[1] && rows.length > 0) {
                rows.push(
                    { name: '', shortcut: ':OPEN', completion: ':open last 3 ', type: 'command-completion' },
                    { name: '', shortcut: ':OPEN', completion: ':open last 10 ', type: 'command-completion' }
                );
            }
            return rows;
        }

        if ('all'.startsWith(scope) && scope !== 'all') {
            return [{ name: '', shortcut: ':OPEN', completion: ':open all ', type: 'command-completion' }];
        }
        if ('pinned'.startsWith(scope) && scope !== 'pinned') {
            return [{ name: '', shortcut: ':OPEN', completion: ':open pinned ', type: 'command-completion' }];
        }
        if ('tag'.startsWith(scope) && scope !== 'tag') {
            return [{ name: '', shortcut: ':OPEN', completion: ':open tag ', type: 'command-completion' }];
        }
        if (('category'.startsWith(scope) && scope !== 'category') || ('cat'.startsWith(scope) && scope !== 'cat')) {
            return [{ name: '', shortcut: ':OPEN', completion: ':open category ', type: 'command-completion' }];
        }
        if ('last'.startsWith(scope) && scope !== 'last') {
            return [
                { name: '', shortcut: ':OPEN', completion: ':open last ', type: 'command-completion' },
                { name: '', shortcut: ':OPEN', completion: ':open last 5 ', type: 'command-completion' },
            ];
        }
        if ('recent'.startsWith(scope) && scope !== 'recent') {
            return [
                { name: '', shortcut: ':OPEN', completion: ':open recent 5 ', type: 'command-completion' },
            ];
        }

        return [];
    }

    // ─── persist helper ───────────────────────────────────────────────────────

    /**
     * Write one or more fields of a bookmark, optimistically.
     *
     * The update is applied to the in-memory object first so the pin badge and
     * the palette label change under the user's hand, and reverted if the write
     * does not land. Callers used to do that flip themselves and had nothing to
     * revert with, so a failed write left the dashboard claiming a bookmark was
     * pinned when the file said otherwise — silently, on all three pin routes
     * (:pin, Shift+P and the context menu). Doing it here keeps that one
     * implementation rather than three.
     *
     * @returns {Promise<boolean>} whether the change reached the server.
     */
    async _persistBookmarkField(bookmark, updates) {
        const dash = window.dashboardInstance;
        if (!dash) return false;
        const pageId = Number(bookmark.pageId || bookmark.pageID || dash.currentPageId);
        if (!pageId) return false;

        const previous = {};
        Object.keys(updates).forEach((key) => { previous[key] = bookmark[key]; });
        Object.assign(bookmark, updates);

        const revert = (message) => {
            Object.assign(bookmark, previous);
            if (dash.bookmarks && Number(dash.currentPageId) === pageId) {
                const localIdx = dash.bookmarks.findIndex(b => b.url === bookmark.url && b.name === bookmark.name);
                if (localIdx >= 0) Object.assign(dash.bookmarks[localIdx], previous);
            }
            if (typeof dash.renderDashboard === 'function') dash.renderDashboard();
            dash.showErrorNotification?.(message);
            return false;
        };

        const failedLabel = this._t('commands.bookmarkUpdateFailed', 'Could not save the change');

        try {
            const res = await fetch(`/api/bookmarks?page=${pageId}`);
            if (!res.ok) return revert(failedLabel);
            const bookmarks = await res.json();
            const idx = bookmarks.findIndex(b => b.url === bookmark.url && b.name === bookmark.name);
            // Not on that page (moved or renamed elsewhere): posting the page
            // back unchanged answered ok, and the pin or tag was gone on reload.
            if (idx < 0) return revert(failedLabel);
            Object.assign(bookmarks[idx], updates);
            const write = await (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)(`/api/bookmarks?page=${pageId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bookmarks),
                // Checked against the read above (write-api.js).
                pageRev: window.nextDashPageRevs?.of(res) || ''
            });
            if (!write?.ok) return revert(failedLabel);
            if (dash.bookmarks && Number(dash.currentPageId) === pageId) {
                const localIdx = dash.bookmarks.findIndex(b => b.url === bookmark.url && b.name === bookmark.name);
                if (localIdx >= 0) Object.assign(dash.bookmarks[localIdx], updates);
            }
            // :tag and the search read the list of every page, which holds its
            // own copy of this bookmark.
            // Tag collections and the tag cloud are drawn from it as well.
            if (dash.data?.needsCrossPageBookmarks?.()) await dash.data.loadAllBookmarks?.();
            if (typeof dash.renderDashboard === 'function') dash.renderDashboard();
            return true;
        } catch (e) {
            return revert(failedLabel);
        }
    }

    /**
     * Handle the :fontsize command
     * @param {Array} args - Arguments after 'fontsize'
     * @param {string} fullQuery - The full query string
     * @returns {Array} Array of font size matches
     */
    handleFontSizeCommand(args, fullQuery) {
        return this.fontSizeCommandHandler.handle(args);
    }

    /**
     * Handle the :columns command
     * @param {Array} args - Arguments after 'columns'
     * @param {string} fullQuery - The full query string
     * @returns {Array} Array of column matches
     */
    handleColumnsCommand(args, fullQuery) {
        return this.columnsCommandHandler.handle(args);
    }

    handleSaveSearchCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        const searchComponent = dashboard ? dashboard.searchComponent : null;
        if (!searchComponent) {
            return [];
        }

        // Saved when the row is chosen, not while it is drawn: the list is
        // rebuilt on every keystroke, so typing ":save my" saved three junk
        // searches, and ":saved" passed through ":save" and saved too.
        const label = args.join(' ').trim();
        const query = String(searchComponent.lastNonCommandQuery || '').trim();
        if (!query) {
            return [{ name: 'No active search to save', shortcut: ':SAVE', action: () => false, type: 'command' }];
        }
        return [{
            name: `Save search “${label || query}”`,
            shortcut: ':SAVE',
            type: 'command',
            action: () => {
                const saved = searchComponent.saveCurrentSearch(label || null);
                const dash = window.dashboardInstance;
                if (saved === true) {
                    dash?.showNotification?.(`Saved search${label ? `: ${label}` : ''}`, 'success');
                    return { refresh: false };
                }
                dash?.showErrorNotification?.(saved === 'storage-failed'
                    ? 'Could not save — browser storage unavailable'
                    : 'No active search to save');
                return false;
            },
        }];
    }

    handleSavedSearchesCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        const searchComponent = dashboard ? dashboard.searchComponent : null;
        if (!searchComponent) {
            return [];
        }

        const savedSearches = searchComponent.getSavedSearchMatches();
        if (savedSearches.length === 0) {
            return [{ name: 'No saved searches yet', shortcut: ':SAVED', action: () => false, type: 'command' }];
        }

        return savedSearches.map((entry) => ({
            name: entry.name,
            shortcut: ':SAVED',
            completion: entry.completion,
            type: 'saved-search'
        }));
    }

    handleHistoryCommand(args) {
        const dashboard = window.dashboardInstance;
        const searchComponent = dashboard?.searchComponent;
        if (!searchComponent) {
            return [];
        }

        const sub = (args[0] || '').toLowerCase();
        if (sub === 'clear') {
            return [{
                name: this.language?.t('dashboard.searchHistoryClear') || 'Clear search history',
                shortcut: ':HISTORY',
                stateId: 'history:clear',
                action: () => {
                    searchComponent.searchHistory = [];
                    searchComponent.saveSearchHistory();
                    return { stateId: 'history:clear' };
                },
                type: 'command',
            }];
        }

        const history = Array.isArray(searchComponent.searchHistory) ? searchComponent.searchHistory : [];
        if (history.length === 0) {
            return [{
                name: this.language?.t('dashboard.noRecentSearches') || 'No recent searches',
                shortcut: ':HISTORY',
                action: () => false,
                type: 'command',
            }];
        }

        return history.map((entry) => ({
            name: entry,
            shortcut: ':HISTORY',
            completion: entry,
            type: 'history',
        }));
    }

    handleSortCommand(args, fullQuery) {
        const method = (args[0] || '').toLowerCase();
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }

        const categoryId = window.DashboardCategorySort?.resolveFocusedCategoryId?.(dashboard) ?? '';
        const categoryLabel = window.DashboardCategorySort?.resolveCategoryDisplayName?.(dashboard, categoryId) || '';
        const current = window.DashboardCategorySort?.getCategorySortMode?.(
            dashboard,
            { id: categoryId }
        ) || 'order';
        const validMethods = ['order', 'az', 'opened', 'added', 'opens', 'issues'];

        if (!method) {
            return validMethods.map((sortMethod) => ({
                ...this._markCurrentRow(
                    this._formatSortPaletteLabel(sortMethod, categoryLabel),
                    sortMethod === current
                ),
                shortcut: ':SORT',
                stateId: `sort:${sortMethod}`,
                completion: `:sort ${sortMethod} `,
                type: 'command',
                action: () => this.applySort(dashboard, sortMethod, categoryId),
            }));
        }

        const matches = validMethods.filter((entry) => entry.startsWith(method));
        if (matches.length === 0) {
            // The names it had before (recent, custom, …) still work.
            const known = window.DashboardCategorySort?.normalizeSortMode?.(method) || 'order';
            if (known === 'order' && !['custom', 'manual'].includes(method)) return [];
            matches.push(known);
        }

        return matches.map((sortMethod) => ({
            ...this._markCurrentRow(
                this._formatSortPaletteLabel(sortMethod, categoryLabel),
                sortMethod === current
            ),
            shortcut: ':SORT',
            stateId: `sort:${sortMethod}`,
            type: 'command',
            action: () => this.applySort(dashboard, sortMethod, categoryId),
        }));
    }

    /**
     * :width — whether the focused category spreads across columns.
     *
     * On or off, not a number: how many columns a spread category takes follows
     * from the items-per-category limit and how many bookmarks are in it.
     *
     * `all` is the escape hatch for the case the per-category rows are bad at:
     * undoing an afternoon of switching things on.
     */
    handleWidthCommand(args) {
        const dashboard = window.dashboardInstance;
        const span = window.DashboardCategorySpan;
        if (!dashboard || !span) {
            return [];
        }

        const focusedEl = span.resolveFocusedCategoryEl(dashboard);
        const blockId = focusedEl?.getAttribute('data-widget-id')
            || (focusedEl?.getAttribute('data-smart-collection') === 'true' ? focusedEl.getAttribute('data-category-id') : '');
        // A widget or collection is one or two columns wide by its own setting,
        // whatever the limit on items per category.
        const blocked = blockId
            ? (Number(dashboard.renderCore?.getEffectiveColumnsPerRow?.()) < 2 ? 'one-column' : '')
            : span.spreadUnavailableReason(dashboard);
        if (blocked) {
            return [{
                name: blocked === 'unlimited-items'
                    ? this._t('commands.widthNeedsLimit',
                        'Spreading needs a limit on items per category — that limit decides how many columns')
                    : this._t('commands.widthUnavailable',
                        'There is only one column to work with — spreading needs at least two'),
                shortcut: ':WIDTH',
                type: 'command',
                action: () => false,
            }];
        }

        const category = blockId
            ? { id: blockId, name: dashboard.renderCore?.blockName?.(blockId) || '' }
            : (focusedEl ? span.categoryFromEl(dashboard, focusedEl) : null);
        if (!category) {
            return [{
                name: this._t('commands.widthNoCategory', 'No category on this page yet'),
                shortcut: ':WIDTH',
                type: 'command',
                action: () => false,
            }];
        }

        const label = String(category.name || category.id || '').trim();
        const current = blockId
            ? dashboard.renderCore?.blockWidth?.(blockId) === 2
            : span.isCategorySpread(dashboard, category);
        const rows = [true, false].map((on) => ({
            ...this._markCurrentRow(
                this._formatSpreadPaletteLabel(on, label),
                on === current,
            ),
            shortcut: ':WIDTH',
            stateId: `width:${on ? 'on' : 'off'}`,
            completion: `:width ${on ? 'on' : 'off'} `,
            type: 'command',
            action: () => (blockId
                ? this._applyBlockWidth(dashboard, blockId, on)
                : this.applyCategorySpread(dashboard, category.id, on)),
        }));

        rows.push({
            name: this._t('commands.widthResetAll', 'Every category back to one column'),
            shortcut: ':WIDTH',
            stateId: 'width:reset',
            completion: ':width all ',
            type: 'command',
            action: () => this.applyCategorySpreadReset(dashboard),
        });

        const query = (args[0] || '').toLowerCase();
        if (!query) {
            return rows;
        }
        if ('all'.startsWith(query) || 'reset'.startsWith(query)) {
            return [rows[rows.length - 1]];
        }
        return rows.filter((row) => row.stateId === `width:${query}`
            || ('on'.startsWith(query) && row.stateId === 'width:on')
            || ('off'.startsWith(query) && row.stateId === 'width:off'));
    }

    _formatSpreadPaletteLabel(on, categoryLabel) {
        const state = on
            ? this._t('commands.widthSpreadOn', 'Spread across columns')
            : this._t('commands.widthSpreadOff', 'One column');
        if (!categoryLabel) {
            return state;
        }
        return this._t('commands.widthForCategory', '{width} — {category}')
            .replace('{width}', state)
            .replace('{category}', categoryLabel);
    }

    async _applyBlockWidth(dashboard, blockId, on) {
        const core = dashboard.renderCore;
        const width = on ? 2 : 1;
        if (core?.blockWidth?.(blockId) !== width) {
            if (await core?.setBlockWidth?.(blockId, width)) {
                core.redrawKeepingPlace?.(blockId);
            } else if (!core?.isCollectionId?.(blockId)) {
                dashboard.showErrorNotification?.(dashboard.formatDashboardLabel?.('blockWidthSaveFailed', {}, 'Could not change the width.')
                    || 'Could not change the width.');
            }
        }
        return this._paletteRefresh(`width:${on ? 'on' : 'off'}`);
    }

    applyCategorySpread(dashboard, categoryId, on) {
        const span = window.DashboardCategorySpan;
        span?.setCategorySpread(dashboard, categoryId, on);
        span?.refreshCategorySpreadUi(dashboard, categoryId);
        return this._paletteRefresh(`width:${on ? 'on' : 'off'}`);
    }

    applyCategorySpreadReset(dashboard) {
        const scope = dashboard.settings?.categorySpreadResetScope === 'all' ? 'all' : 'page';
        void window.DashboardCategorySpan?.resetAllCategorySpreads(dashboard, scope)
            .then(() => dashboard.renderDashboard?.({ animate: false, forceFull: true }));
        return this._paletteRefresh('width:reset');
    }

    applySort(dashboard, method, categoryId) {
        const normalized = window.DashboardCategorySort?.normalizeSortMode?.(method) || 'order';
        const current = window.DashboardCategorySort?.getCategorySortMode?.(
            dashboard,
            { id: categoryId }
        ) || 'order';
        const next = normalized === current && normalized !== 'order' ? 'order' : normalized;
        window.DashboardCategorySort?.setCategorySortMode?.(dashboard, categoryId, next, { via: 'command' });
        if (typeof dashboard.renderDashboard === 'function') {
            dashboard.renderDashboard();
        }
        return this._paletteRefresh(`sort:${next}`);
    }

    handleLayoutCommand(args, fullQuery) {
        const layout = (args[0] || '').toLowerCase();
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }

        const presets = window.LayoutUtils ? window.LayoutUtils.getLayoutPresets() : ['default', 'compact', 'cards', 'terminal', 'masonry', 'list', 'widgets'];
        const currentPreset = dashboard.settings.layoutPreset || 'default';
        if (!layout) {
            return presets.map((preset) => ({
                ...this._markCurrentRow(preset, preset === currentPreset),
                shortcut: ':LAYOUT',
                stateId: `layout:${preset}`,
                action: () => this.applyLayoutPreset(dashboard, preset),
                type: 'command'
            }));
        }

        const matches = presets.filter((preset) => preset.startsWith(layout));
        if (matches.length === 0) return [];

        return matches.map((preset) => ({
            ...this._markCurrentRow(preset, preset === currentPreset),
            shortcut: ':LAYOUT',
            stateId: `layout:${preset}`,
            action: () => this.applyLayoutPreset(dashboard, preset),
            type: 'command'
        }));
    }

    handleDensityCommand(args, fullQuery) {
        const density = (args[0] || '').toLowerCase();
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }

        const densityModes = ['comfortable', 'compact', 'dense', 'auto'];
        const currentDensity = dashboard.settings.densityMode || 'compact';
        if (!density) {
            return densityModes.map((mode) => ({
                ...this._markCurrentRow(mode, mode === currentDensity),
                shortcut: ':DENSITY',
                stateId: `density:${mode}`,
                action: () => this.applyDensityMode(dashboard, mode),
                type: 'command'
            }));
        }

        const matches = densityModes.filter((mode) => mode.startsWith(density));
        if (matches.length === 0) return [];

        return matches.map((mode) => ({
            ...this._markCurrentRow(mode, mode === currentDensity),
            shortcut: ':DENSITY',
            stateId: `density:${mode}`,
            action: () => this.applyDensityMode(dashboard, mode),
            type: 'command'
        }));
    }

    /**
     * The appearance settings that were only reachable through config.
     *
     * Depth, contrast, the backdrop and its texture, favicon harmonisation and
     * how far a row lights up are all things people try on, look at, and try
     * again -- which is exactly what a command palette is for and exactly what
     * a trip into config is bad at. They are one shape, so they are built from
     * one helper rather than six near-copies.
     */
    _appearanceRows({ prefix, shortcut, options, current, apply }) {
        return options.map(({ value, label }) => ({
            ...this._markCurrentRow(label || value, value === current),
            shortcut,
            stateId: `${prefix}:${value}`,
            type: 'command',
            action: () => apply(value),
        }));
    }

    /** Filters those rows by what has been typed after the command. */
    _appearanceCommand(spec, args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const typed = (args[0] || '').toLowerCase();
        const options = typed
            ? spec.options.filter(({ value }) => value.startsWith(typed))
            : spec.options;
        if (!options.length) return [];
        return this._appearanceRows({ ...spec, options, current: spec.current(dashboard) });
    }

    /**
     * Writes one appearance setting, applies it, and saves.
     *
     * Through ThemeLoader rather than by setting the attribute here: it is the
     * one place that knows what each of these does to the document, and config
     * goes through the same door. The palette must not become a second answer
     * to "what does depth mean".
     */
    _applyAppearance(dashboard, key, value, applyFn, stateId) {
        dashboard.settings[key] = value;
        applyFn?.(value);
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(stateId);
    }

    /**
     * Writes a surface (depth, glow, effects, category surface) through config's
     * own writer, loaded first if need be: it keeps the value with the theme on
     * screen, where a plain write would force it on every theme.
     */
    async _applySurface(field, value, stateId) {
        const config = await window.dashboardInstance?.config?.load?.();
        config?.setSurface?.(field, value);
        return this._paletteRefresh(stateId);
    }

    /** The surface choice in force: a forced one, then this theme's own, else follow. */
    _currentSurface(settings, field, key) {
        const forced = settings[field];
        if (forced && forced !== 'follow') return forced;
        return settings.themeSurfacePrefs?.[settings.theme || 'dark']?.[key] || 'follow';
    }

    handleDepthCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'depth',
            shortcut: ':DEPTH',
            /*
             * The same list Config offers, follow included.
             *
             * Without it the palette could not say what the setting is on: a
             * fresh install follows the theme, which is none of the four, so
             * the ✓ landed on nothing at all.
             */
            options: [
                { value: 'follow', label: t('config.themeSurfacesFollow', 'Follow the theme') },
                { value: 'flat', label: t('config.themeDepthFlat', 'Flat') },
                { value: 'soft', label: t('config.themeDepthSoft', 'Soft') },
                { value: 'rich', label: t('config.themeDepthRich', 'Rich') },
                { value: 'vivid', label: t('config.themeDepthVivid', 'Vivid') },
                { value: 'glass', label: t('config.themeDepthGlass', 'Glass') },
            ],
            current: (d) => this._currentSurface(d.settings, 'themeDepth', 'depth'),
            // Through config's own writer, so a depth picked here belongs to
            // the theme on screen exactly as it would from the Surfaces panel.
            apply: (value) => this._applySurface('themeDepth', value, `depth:${value}`),
        }, args);
    }

    /**
     * Four names for a slider.
     *
     * The setting is a lightness step in OKLCH and the config view already
     * names its bands rather than showing the number. The palette takes the
     * middle of each band, so picking the same name twice does not drift.
     */
    handleContrastCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        const bands = { soft: 0.34, normal: 0.47, high: 0.5, max: 0.56 };
        const bandOf = (gap) => {
            const value = Number(gap) || 0.47;
            if (value < 0.36) return 'soft';
            if (value < 0.48) return 'normal';
            if (value < 0.54) return 'high';
            return 'max';
        };
        return this._appearanceCommand({
            prefix: 'contrast',
            shortcut: ':CONTRAST',
            options: [
                { value: 'soft', label: t('config.inkGapSoft', 'Soft') },
                { value: 'normal', label: t('config.inkGapNormal', 'Normal') },
                { value: 'high', label: t('config.inkGapHigh', 'High') },
                { value: 'max', label: t('config.inkGapMax', 'Maximum') },
            ],
            current: (d) => bandOf(d.settings.inkGap),
            apply: (value) => this._applyAppearance(window.dashboardInstance, 'inkGap', bands[value],
                (v) => window.ThemeLoader?.applyInkGap?.(v), `contrast:${value}`),
        }, args);
    }

    handleBackdropCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'backdrop',
            shortcut: ':BACKDROP',
            options: [
                { value: 'follow', label: t('config.themeBackdropOn', 'On') },
                { value: 'off', label: t('config.themeBackdropOff', 'Off') },
            ],
            current: (d) => (d.settings.themeBackdrop === 'off' ? 'off' : 'follow'),
            apply: (value) => this._applyAppearance(window.dashboardInstance, 'themeBackdrop', value,
                (v) => window.ThemeLoader?.applyThemeBackdrop?.(v), `backdrop:${value}`),
        }, args);
    }

    handlePatternCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'pattern',
            shortcut: ':PATTERN',
            options: [
                { value: 'auto', label: t('config.backgroundPatternAuto', 'Follow the theme') },
                { value: 'dots', label: t('config.backgroundPatternDots', 'Dots') },
                { value: 'grid', label: t('config.backgroundPatternGrid', 'Grid') },
                { value: 'lines', label: t('config.backgroundPatternLines', 'Lines') },
                { value: 'hatch', label: t('config.backgroundPatternHatch', 'Hatch') },
                { value: 'none', label: t('config.backgroundPatternNone', 'None') },
            ],
            current: (d) => d.settings.backgroundPattern || 'auto',
            apply: (value) => this._applyAppearance(window.dashboardInstance, 'backgroundPattern', value,
                (v) => window.ThemeLoader?.applyBackgroundPattern?.(v), `pattern:${value}`),
        }, args);
    }

    /**
     * `:rows` — the row highlight, as an appearance command.
     *
     * Named apart from handleRowHighlightCommand below on purpose. Both were
     * called that, so the second silently replaced the first and `:ROWS` was
     * dead code that never ran; deleting either one loses a command, because
     * the two build different rows.
     */
    handleRowsCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'rows',
            shortcut: ':ROWS',
            options: [
                { value: 'subtle', label: t('config.rowHighlightSubtle', 'Subtle') },
                { value: 'strong', label: t('config.rowHighlightStrong', 'Strong') },
            ],
            current: (d) => (d.settings.rowHighlight === 'strong' ? 'strong' : 'subtle'),
            apply: (value) => this._applyAppearance(window.dashboardInstance, 'rowHighlight', value,
                () => window.dashboardInstance.setupDOM?.(), `rows:${value}`),
        }, args);
    }

    /**
     * Favicon harmonisation: whether, and how far.
     *
     * On one command because they are one question -- "what happens to my
     * icons" -- and because picking a style with it switched off is a choice
     * nobody makes on purpose, so a style turns it on.
     *
     * Routed through the config module rather than written here: harmonisation
     * is stored per theme, and which keys a write touches (a custom theme, the
     * random pool) is logic that lives there. A second copy of it in the
     * palette would drift.
     */
    handleHarmonizeCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const t = (key, fb) => this._t(key, fb);
        const entry = window.ThemeIconStyling?.getThemeIconStylingEntry?.(dashboard.settings) || {};
        const enabled = entry.enabled === true;
        const style = entry.style || 'muted';

        const apply = async (patch, stateId) => {
            const config = await dashboard.config?.load?.();
            await config?.setIconStyling?.(patch);
            return this._paletteRefresh(stateId);
        };

        const options = [
            { value: 'on', label: t('config.iconStylingOn', 'On'), current: enabled,
                patch: { enabled: true } },
            { value: 'off', label: t('config.iconStylingOff', 'Off'), current: !enabled,
                patch: { enabled: false } },
            { value: 'muted', label: t('config.iconStylingStyleMuted', 'Muted'), current: enabled && style === 'muted',
                patch: { enabled: true, style: 'muted' } },
            { value: 'tinted', label: t('config.iconStylingStyleTinted', 'Tinted'), current: enabled && style === 'tinted',
                patch: { enabled: true, style: 'tinted' } },
            { value: 'overlay', label: t('config.iconStylingStyleOverlay', 'Overlay'), current: enabled && style === 'overlay',
                patch: { enabled: true, style: 'overlay' } },
        ];

        const typed = (args[0] || '').toLowerCase();
        const shown = typed ? options.filter((o) => o.value.startsWith(typed)) : options;
        return shown.map((o) => ({
            ...this._markCurrentRow(o.label, o.current),
            shortcut: ':HARMONIZE',
            stateId: `harmonize:${o.value}`,
            type: 'command',
            action: () => apply(o.patch, `harmonize:${o.value}`),
        }));
    }

    handleButtonsCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const buttons = {
            add: 'showAddBookmarkButton',
            commands: 'showCommandsButton',
            recent: 'showRecentButton',
            finders: 'showFindersButton',
            cheatsheet: 'showCheatSheetButton',
            edit: 'showEditModeButton',
            theme: 'showThemeStudioButton',
            search: 'showSearchButton',
            tagcloud: 'showTagCloudButton',
            pages: 'showPagesButton',
            foldall: 'showCollapseAllButton',
        };

        const buttonAliases = {
            'tag-cloud': 'tagcloud',
            tags: 'tagcloud',
            'fold-all': 'foldall',
            fold: 'foldall',
            page: 'pages',
        };

        const buttonName = buttonAliases[(args[0] || '').toLowerCase()] || (args[0] || '').toLowerCase();
        const stateArg = (args[1] || '').toLowerCase();

        if (!buttonName) {
            return Object.keys(buttons).map((name) => this._buildButtonRow(name, buttons[name], dashboard));
        }

        const matchingButtons = Object.keys(buttons).filter((name) => name.startsWith(buttonName));
        if (matchingButtons.length === 0) return [];

        const explicitState = stateArg === 'on' ? true : stateArg === 'off' ? false : null;

        return matchingButtons.map((name) => this._buildButtonRow(name, buttons[name], dashboard, explicitState));
    }


    /*
     * Appearance → Header and buttons, from the palette.
     *
     * The panel's own controls are a select and six toggles; these are the
     * same six, named by what they show rather than by their setting key.
     * The three selects beside them have commands of their own -- :buttonstyle,
     * :switcher and :maxtabs -- because a value is not an on and an off.
     */
    handleHeaderCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const toggles = {
            tabs: 'showPageTabs',
            names: 'showPageNamesInTabs',
            title: 'showTitle',
            dashboard: 'showDashboardButton',
            inbox: 'showInboxButton',
            config: 'showConfigButton',
        };
        const aliases = { pagetabs: 'tabs', pagenames: 'names', home: 'dashboard' };

        const typed = aliases[(args[0] || '').toLowerCase()] || (args[0] || '').toLowerCase();
        const stateArg = (args[1] || '').toLowerCase();
        const names = Object.keys(toggles).filter((name) => !typed || name.startsWith(typed));
        if (!names.length) return [];

        const explicit = stateArg === 'on' ? true : stateArg === 'off' ? false : null;
        return names.map((name) => {
            const key = toggles[name];
            const enabled = dashboard.settings[key] !== false;
            return {
                name: `${name} (${this._stateOnOff(enabled)})`,
                shortcut: ':HEADER',
                stateId: `header:${name}`,
                type: 'command',
                current: enabled,
                action: () => this.setButtonVisibility(
                    dashboard, key, explicit !== null ? explicit : !enabled, `header-${name}`),
            };
        });
    }

    /** How much of the theme's own colour carries around a surface. */
    /** What a category and a widget sit on: Config's Category surface, by name. */
    handleSurfaceCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'surface',
            shortcut: ':SURFACE',
            options: [
                { value: 'follow', label: t('config.themeSurfacesFollow', 'Follow the theme') },
                { value: 'glass', label: t('config.categorySurfaceGlass', 'Glass') },
                { value: 'card', label: t('config.categorySurfaceCard', 'Card') },
                { value: 'open', label: t('config.categorySurfaceOpen', 'Open') },
            ],
            current: (d) => this._currentSurface(d.settings, 'categorySurface', 'catSurface'),
            apply: (value) => this._applySurface('categorySurface', value, `surface:${value}`),
        }, args);
    }

    /** How loudly a theme's character is drawn: Config's Effects. */
    handleEffectsCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'effects',
            shortcut: ':EFFECTS',
            options: [
                { value: 'follow', label: t('config.themeSurfacesFollow', 'Follow the theme') },
                { value: 'full', label: t('config.themeEffectsFull', 'Full') },
                { value: 'held', label: t('config.themeEffectsHeld', 'Held back') },
                { value: 'off', label: t('config.themeEffectsOff', 'Off') },
            ],
            current: (d) => this._currentSurface(d.settings, 'themeEffects', 'effects'),
            apply: (value) => this._applySurface('themeEffects', value, `effects:${value}`),
        }, args);
    }

    /** Whether a widget draws a background of its own: Config's Widget background. */
    handleWidgetBackgroundCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'widgetbg',
            shortcut: ':WIDGETBG',
            options: [
                { value: 'background', label: t('config.widgetSurfaceBackground', 'Background') },
                { value: 'none', label: t('config.widgetSurfaceNone', 'None') },
            ],
            current: (d) => (d.settings.widgetSurface === 'none' ? 'none' : 'background'),
            apply: (value) => this._applyAppearance(window.dashboardInstance, 'widgetSurface', value,
                (v) => window.ThemeLoader?.applyWidgetSurface?.(v), `widgetbg:${value}`),
        }, args);
    }

    /** How solid the card of a widget is: Config's Widget opacity, in steps. */
    handleWidgetOpacityCommand(args) {
        const typed = String(args[0] || '').replace('%', '');
        const steps = [0, 25, 50, 70, 85, 100];
        const parsed = parseInt(typed, 10);
        const values = typed && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100
            ? [parsed]
            : steps.filter((n) => !typed || String(n).startsWith(typed));
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const current = Number.isFinite(dashboard.settings.widgetOpacity) ? dashboard.settings.widgetOpacity : 50;
        return values.map((n) => ({
            ...this._markCurrentRow(`${n}%`, n === current),
            shortcut: ':WIDGETOPACITY',
            type: 'command',
            stateId: `widgetopacity:${n}`,
            action: () => this._applyAppearance(dashboard, 'widgetOpacity', n,
                (v) => window.ThemeLoader?.applyWidgetOpacity?.(v), `widgetopacity:${n}`),
        }));
    }

    handleGlowCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'glow',
            shortcut: ':GLOW',
            options: [
                { value: 'follow', label: t('config.themeSurfacesFollow', 'Follow the theme') },
                { value: 'off', label: t('config.glowStrengthOff', 'Off') },
                { value: 'soft', label: t('config.glowStrengthSoft', 'Soft') },
                { value: 'full', label: t('config.glowStrengthFull', 'Full') },
            ],
            current: (d) => this._currentSurface(d.settings, 'glowStrength', 'glow'),
            apply: (value) => this._applySurface('glowStrength', value, `glow:${value}`),
        }, args);
    }

    /** Plain glyphs with a rule under the current one, or a plate around each. */
    handleButtonStyleCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'buttonstyle',
            shortcut: ':BUTTONSTYLE',
            options: [
                { value: 'plain', label: t('config.headerButtonsPlain', 'Plain, underlined when current') },
                { value: 'plated', label: t('config.headerButtonsPlated', 'Each in its own box') },
            ],
            current: (d) => (d.settings.headerButtonStyle === 'plated' ? 'plated' : 'plain'),
            apply: (value) => this._applyChromeSetting('headerButtonStyle', value, `buttonstyle:${value}`),
        }, args);
    }

    /** How the pages are drawn in the middle of the header. */
    handlePageSwitcherCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._appearanceCommand({
            prefix: 'switcher',
            shortcut: ':SWITCHER',
            options: [
                { value: 'classic', label: t('config.pageSwitcherClassic', 'Numbers beside the destinations') },
                { value: 'segmented', label: t('config.pageSwitcherSegmented', 'One segmented control') },
                { value: 'text', label: t('config.pageSwitcherText', 'Plain text, underlined') },
                { value: 'compact', label: t('config.pageSwitcherCompact', 'One button with a list') },
            ],
            current: (d) => d.settings.pageSwitcherStyle || 'classic',
            apply: (value) => this._applyChromeSetting('pageSwitcherStyle', value, `switcher:${value}`),
        }, args);
    }

    /** How many page tabs the header draws before the rest fold onto the chip. */
    handleMaxTabsCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const typed = (args[0] || '').trim();
        const current = Math.min(9, Math.max(3, Math.round(Number(dashboard.settings.maxPageTabs) || 4)));
        const values = [3, 4, 5, 6, 7, 8, 9].filter((n) => !typed || String(n).startsWith(typed));
        return values.map((n) => ({
            name: `${n}${n === current ? ` (${this._t('commands.stateCurrent', 'current')})` : ''}`,
            shortcut: ':MAXTABS',
            stateId: `maxtabs:${n}`,
            type: 'command',
            current: n === current,
            action: () => this._applyChromeSetting('maxPageTabs', n, `maxtabs:${n}`),
        }));
    }

    /** How many actions stand in the bar before the rest fold behind "+N". */
    handleMaxActionsCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const typed = (args[0] || '').trim();
        const stored = Math.round(Number(dashboard.settings.maxHeaderActions));
        const current = Math.min(11, Math.max(0, Number.isFinite(stored) ? stored : 2));
        const values = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter((n) => !typed || String(n).startsWith(typed));
        return values.map((n) => ({
            name: `${n}${n === current ? ` (${this._t('commands.stateCurrent', 'current')})` : ''}`,
            shortcut: ':MAXACTIONS',
            stateId: `maxactions:${n}`,
            type: 'command',
            current: n === current,
            action: () => this._applyChromeSetting('maxHeaderActions', n, `maxactions:${n}`),
        }));
    }

    /**
     * Write a setting the header reads off <body>, and redraw the chrome.
     *
     * setupDOM writes the attributes and renderPageNavigation rebuilds the
     * tabs; config's own controls go through the same two, so the palette and
     * the panel cannot drift apart.
     */
    _applyChromeSetting(key, value, stateId) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return null;
        dashboard.settings[key] = value;
        dashboard.setupDOM?.();
        dashboard.renderPageNavigation?.();
        dashboard.pageNav?.setActivePageNavButton?.(dashboard.currentPageId);
        dashboard.saveSettings?.();
        return this._paletteRefresh(stateId);
    }


    /*
     * Where the action buttons stand, and how they behave there.
     *
     * `:buttons` says WHICH buttons are drawn; this one says where the bar is
     * and what it does once it is there -- the settings the release moved, and
     * the ones a reader is most likely to want back. Four shapes on one word:
     *
     *   :action                 the five places, the current one ticked
     *   :action left|bottom|…   go straight there
     *   :action on|off          the whole bar
     *   :action hide 0|2|5|…    seconds before a docked bar slides away
     *   :action keys on|off     the key chip on each button
     */
    handleActionBarCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const t = (key, fb) => this._t(key, fb);
        const first = (args[0] || '').toLowerCase();
        const second = (args[1] || '').toLowerCase();

        const places = [
            { value: 'right', label: t('config.actionBarRight', 'A column on the right') },
            { value: 'left', label: t('config.actionBarLeft', 'A column on the left') },
            { value: 'bottom', label: t('config.actionBarBottom', 'A dock at the bottom') },
            { value: 'header', label: t('config.actionBarHeader', 'In the header') },
            { value: 'menu', label: t('config.actionBarMenu', 'Behind one menu') },
        ];

        const stateRow = (label, on, stateId, apply) => ({
            ...this._markCurrentRow(label, on),
            shortcut: ':ACTION',
            type: 'command',
            stateId,
            action: apply,
        });

        // The bar itself, on or off.
        if (first === 'on' || first === 'off') {
            const on = first === 'on';
            return [stateRow(
                on ? t('commands.actionBarOn', 'Show the action buttons') : t('commands.actionBarOff', 'Hide the action buttons'),
                dashboard.settings.actionBarEnabled !== false === on,
                `action:enabled:${first}`,
                () => this._applyActionBarSetting('actionBarEnabled', on, `action:enabled:${first}`),
            )];
        }

        // The key chip on each button.
        if (first === 'keys') {
            const current = dashboard.settings.showActionKeys === true;
            const states = second === 'on' ? [true] : second === 'off' ? [false] : [true, false];
            return states.map((on) => stateRow(
                on ? t('commands.actionKeysOn', 'Show the key on each button') : t('commands.actionKeysOff', 'Hide the key on each button'),
                current === on,
                `action:keys:${on}`,
                () => this._applyActionBarSetting('showActionKeys', on, `action:keys:${on}`),
            ));
        }

        // How long a docked bar waits before it slides into its edge.
        if (first === 'hide') {
            const current = Number(dashboard.settings.actionBarAutoHideSeconds) || 0;
            const seconds = [0, 2, 5, 10, 30].filter((n) => !second || String(n).startsWith(second));
            return seconds.map((n) => stateRow(
                n === 0
                    ? t('config.actionBarAutoHideNever', 'Always in view')
                    : t('commands.actionBarAfterSeconds', 'Slide away after {n}s').replace('{n}', String(n)),
                current === n,
                `action:hide:${n}`,
                () => this._applyActionBarSetting('actionBarAutoHideSeconds', n, `action:hide:${n}`),
            ));
        }

        const current = dashboard.settings.actionBarPosition || 'header';
        const matches = first ? places.filter(({ value }) => value.startsWith(first)) : places;
        if (!matches.length) return [];
        return matches.map(({ value, label }) => stateRow(
            label, value === current, `action:${value}`,
            () => this._applyActionBarSetting('actionBarPosition', value, `action:${value}`),
        ));
    }

    /**
     * Write one action-bar setting and let the bar answer for it.
     *
     * The same two the panel calls: setupDOM puts the attributes on <body>,
     * and the autohide module re-reads the delay and comes out of hiding, so
     * a bar switched on while it was away is visible rather than merely set.
     */
    _applyActionBarSetting(key, value, stateId) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return null;
        dashboard.settings[key] = value;
        dashboard.setupDOM?.();
        window.ActionBarAutoHide?.sync?.();
        dashboard.saveSettings?.();
        return this._paletteRefresh(stateId);
    }


    /*
     * The settings a reader changes often, each on its own word.
     *
     * All of them are choices with two to five answers, so they share the
     * appearance-row machinery: the current answer is ticked, typing narrows,
     * Enter writes and applies. `special` says what has to be redrawn after,
     * matching what the config panel does for the same field.
     */
    _settingCommand(spec, args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const typed = (args[0] || '').toLowerCase();
        const options = typed
            ? spec.options.filter(({ value }) => String(value).toLowerCase().startsWith(typed))
            : spec.options;
        if (!options.length) return [];
        const current = dashboard.settings[spec.field];
        return options.map(({ value, label }) => ({
            ...this._markCurrentRow(label, String(current) === String(value)),
            shortcut: spec.shortcut,
            type: 'command',
            stateId: `${spec.field}:${value}`,
            action: () => this._applySettingValue(spec.field, value, spec.apply, `${spec.field}:${value}`),
        }));
    }

    /** Write a setting and redraw what reads it. */
    _applySettingValue(field, value, apply, stateId) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return null;
        dashboard.settings[field] = value;
        if (apply === 'chrome') {
            dashboard.setupDOM?.();
        } else if (apply === 'render') {
            dashboard.renderDashboard?.({ animate: false });
        } else if (apply === 'chromeRender') {
            dashboard.setupDOM?.();
            dashboard.renderDashboard?.({ animate: false });
        } else if (apply === 'datetime') {
            dashboard.renderDateWeatherLine?.();
            dashboard.refreshWeather?.(true);
        }
        dashboard.saveSettings?.();
        return this._paletteRefresh(stateId);
    }

    handleClockPlacementCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._settingCommand({
            field: 'headerClockPlacement',
            shortcut: ':CLOCK',
            apply: 'chrome',
            options: [
                { value: 'classic', label: t('config.headerClockClassic', 'Large clock, greeting beside it') },
                { value: 'beside-name', label: t('config.headerClockBesideName', 'Beside the view name') },
                { value: 'own-zone', label: t('config.headerClockOwnZone', 'In a column of their own') },
            ],
        }, args);
    }

    handleTimeFormatCommand(args) {
        return this._settingCommand({
            field: 'timeFormat',
            shortcut: ':TIME',
            apply: 'datetime',
            options: [{ value: '24h', label: '23:59' }, { value: '12h', label: '11:59 PM' }],
        }, args);
    }

    handleWeatherUnitCommand(args) {
        return this._settingCommand({
            field: 'weatherUnit',
            shortcut: ':UNIT',
            apply: 'datetime',
            options: [{ value: 'celsius', label: '°C' }, { value: 'fahrenheit', label: '°F' }],
        }, args);
    }

    /*
     * The town the weather is read from -- a name, not a choice.
     *
     * Bare, it says which town is set and offers to clear it; with words after
     * it, it sets them. Switching the line on comes with it: a town nobody can
     * see the weather of is an answer to nothing.
     */
    handleWeatherCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const t = (key, fb) => this._t(key, fb);
        const typed = String(fullQuery || '').replace(/^:\s*weather\s*/i, '').trim();
        const current = String(dashboard.settings.weatherLocation || '').trim();

        if (!typed) {
            const rows = [{
                name: current
                    ? t('commands.weatherCurrent', 'Weather from {place}').replace('{place}', current)
                    : t('commands.weatherNone', 'No town set — type one after :weather'),
                shortcut: ':WEATHER',
                type: 'command',
                stateId: `weather:${current}`,
                action: () => this._paletteRefresh(`weather:${current}`),
            }];
            if (current) {
                rows.push({
                    name: t('commands.weatherClear', 'Clear the town'),
                    shortcut: ':WEATHER',
                    type: 'command',
                    stateId: 'weather:clear',
                    action: () => this._applyWeatherLocation(''),
                });
            }
            return rows;
        }

        return [{
            name: t('commands.weatherSet', 'Read the weather from {place}').replace('{place}', typed),
            shortcut: ':WEATHER',
            type: 'command',
            stateId: `weather:set:${typed}`,
            action: () => this._applyWeatherLocation(typed),
        }];
    }

    _applyWeatherLocation(place) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return null;
        Object.assign(dashboard.settings, {
            weatherLocation: place,
            weatherSource: 'manual',
            showWeatherWithDate: place ? true : dashboard.settings.showWeatherWithDate,
        });
        dashboard.renderDateWeatherLine?.();
        dashboard.refreshWeather?.(true);
        dashboard.saveSettings?.();
        return this._paletteRefresh(`weather:${place}`);
    }

    handleSpacingCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._settingCommand({
            field: 'categorySpacing',
            shortcut: ':SPACING',
            apply: 'chromeRender',
            options: [
                { value: 'theme', label: t('config.categorySpacingTheme', 'Follow the theme') },
                { value: 'snug', label: t('config.spacingSnug', 'Snug') },
                { value: 'balanced', label: t('config.spacingBalanced', 'Balanced') },
                { value: 'airy', label: t('config.spacingAiry', 'Airy') },
            ],
        }, args);
    }

    /** The room between columns, across the page; :spacing is the room down it. */
    handleColumnGapCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._settingCommand({
            field: 'columnSpacing',
            shortcut: ':COLUMNGAP',
            apply: 'chromeRender',
            options: [
                { value: 'theme', label: t('config.columnSpacingTheme', 'Follow the theme') },
                { value: 'snug', label: t('config.spacingSnug', 'Snug') },
                { value: 'balanced', label: t('config.spacingBalanced', 'Balanced') },
                { value: 'airy', label: t('config.spacingAiry', 'Airy') },
            ],
        }, args);
    }

    handleMarginsCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._settingCommand({
            field: 'sideMargin',
            shortcut: ':MARGINS',
            apply: 'chromeRender',
            options: [
                { value: 'full', label: t('config.sideMarginFull', 'Full width') },
                { value: 'tight', label: t('config.sideMarginTight', 'Tight') },
                { value: 'snug', label: t('config.spacingSnug', 'Snug') },
                { value: 'balanced', label: t('config.spacingBalanced', 'Balanced') },
                { value: 'roomy', label: t('config.sideMarginRoomy', 'Roomy') },
                { value: 'airy', label: t('config.spacingAiry', 'Airy') },
                { value: 'spacious', label: t('config.sideMarginSpacious', 'Spacious') },
            ],
        }, args);
    }

    /** `:highlight` — the same setting, written straight rather than as a row. */
    handleRowHighlightCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._settingCommand({
            field: 'rowHighlight',
            shortcut: ':HIGHLIGHT',
            apply: 'chrome',
            options: [
                { value: 'subtle', label: t('config.rowHighlightSubtle', 'Subtle') },
                { value: 'strong', label: t('config.rowHighlightStrong', 'Strong') },
            ],
        }, args);
    }

    handleItemsCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const typed = (args[0] || '').trim();
        const current = Number(dashboard.settings.categoryItemLimit) || 0;
        const counts = [0, 5, 8, 10, 15, 20].filter((n) => !typed || String(n).startsWith(typed));
        // 1 and 2 also begin 10, 15 and 20: the number as typed comes first.
        const asked = Number(typed);
        // Whole numbers only: the server refuses a save with 7.5 in it, and with it
        // every setting changed after.
        if (typed && !counts.includes(asked) && Number.isInteger(asked) && asked >= 0 && asked <= 200) counts.unshift(asked);
        return counts.map((n) => ({
            ...this._markCurrentRow(
                n === 0
                    ? t('commands.itemsAll', 'Every bookmark in a category')
                    : t('commands.itemsBefore', '{n} before “+N more”').replace('{n}', String(n)),
                current === n,
            ),
            shortcut: ':ITEMS',
            type: 'command',
            stateId: `items:${n}`,
            action: () => this._applySettingValue('categoryItemLimit', n, 'render', `items:${n}`),
        }));
    }

    /** The two-answer settings, each drawn the same way. */
    _toggleSettingCommand({ field, shortcut, onLabel, offLabel, apply, defaultOn = true }, args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const stored = dashboard.settings[field];
        const current = defaultOn ? stored !== false : stored === true;
        const asked = (args[0] || '').toLowerCase();
        const states = asked === 'on' ? [true] : asked === 'off' ? [false] : [true, false];
        return states.map((on) => ({
            ...this._markCurrentRow(on ? onLabel : offLabel, current === on),
            shortcut,
            type: 'command',
            stateId: `${field}:${on}`,
            action: () => this._applySettingValue(field, on, apply, `${field}:${on}`),
        }));
    }

    handleCollapseCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._toggleSettingCommand({
            field: 'alwaysCollapseCategories',
            shortcut: ':COLLAPSE',
            apply: 'render',
            defaultOn: false,
            onLabel: t('commands.collapseOn', 'Start every category folded'),
            offLabel: t('commands.collapseOff', 'Start every category open'),
        }, args);
    }

    handleEmptyCategoriesCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._toggleSettingCommand({
            field: 'hideEmptyCategories',
            shortcut: ':EMPTY',
            apply: 'render',
            onLabel: t('commands.emptyHide', 'Hide categories with nothing in them'),
            offLabel: t('commands.emptyShow', 'Show every category'),
        }, args);
    }

    handleRowTagsCommand(args) {
        const t = (key, fb) => this._t(key, fb);
        return this._toggleSettingCommand({
            field: 'showRowTags',
            shortcut: ':TAGS',
            apply: 'render',
            onLabel: t('commands.rowTagsOn', 'Show tags on the rows'),
            offLabel: t('commands.rowTagsOff', 'Hide tags on the rows'),
        }, args);
    }

    /*
     * The guided tours, replayed from the palette.
     *
     * Config → Help → Guided tours is where they live; this is the same list
     * with the same effect, for a reader who already knows which one they
     * want. `:tour` alone names them all; a word picks one.
     */
    handleTourCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard?.config) return [];
        /*
         * Named here rather than read off config.
         *
         * The config module is lazily loaded, so on a dashboard nobody has
         * opened config on yet its GUIDED_TOURS list does not exist -- and a
         * command that answers with nothing until you have been somewhere else
         * is worse than no command. Replaying still goes through config, which
         * loads on the way.
         */
        const tours = SearchCommandsComponent.GUIDED_TOURS;
        const typed = (args[0] || '').toLowerCase();
        const matches = tours.filter(({ id, label }) => !typed
            || id.toLowerCase().includes(typed)
            || label.toLowerCase().startsWith(typed));
        return matches.map(({ id, labelKey, label }) => ({
            name: this._t(labelKey, label),
            shortcut: ':TOUR',
            type: 'command',
            stateId: `tour:${id}`,
            action: () => this._runOverlayAction(() => {
                if (id === 'changesTourV1' && window.ChangesTour?.open) {
                    window.ChangesTour.open();
                    return;
                }
                if (id === 'keyboardTutorialV1' && window.KeyboardTutorial?.open) {
                    window.KeyboardTutorial.open({ via: 'command' });
                    return;
                }
                if (id === 'dashboardTutorialV3' && dashboard.promos?.openDashboardTour) {
                    void dashboard.promos.openDashboardTour();
                    return;
                }
                void dashboard.config.replayTour(id);
            }),
        }));
    }

    /** Restoring from a backup lives in config; this is the way in. */
    handleImportCommand() {
        // The backup first: :import Enter has restored a backup since long
        // before a page could be a file.
        return [{
            name: this._t('commands.importLabel', 'Restore from a backup (.zip)'),
            shortcut: ':IMPORT',
            type: 'command',
            action: () => this._runOverlayAction(() => {
                window.location.hash = '#config/data-backups/backups';
            }),
        }, {
            name: this._t('commands.importPageLabel', 'Import a page from a template file'),
            shortcut: ':IMPORT',
            type: 'command',
            action: () => this._runOverlayAction(() => {
                void window.dashboardInstance?.config?.openPageTemplate?.('import');
            }),
        }];
    }

    /*
     * The page on screen as a template file, for somebody else to import.
     * Also the second row of :export, beside the whole-install backup.
     */
    _sharePageRow(shortcut) {
        const dashboard = window.dashboardInstance;
        const pageId = Number(dashboard?.currentPageId);
        if (!dashboard || !Number.isFinite(pageId) || pageId <= 0 || pageId === 999999) return null;
        const page = (dashboard.pages || []).find((p) => Number(p.id) === pageId);
        return {
            name: this._t('commands.sharePageLabel', 'Share “{name}” as a template file').replace('{name}', page?.name || ''),
            shortcut,
            type: 'command',
            action: () => this._runOverlayAction(() => {
                void dashboard.config?.openPageTemplate?.('export', pageId);
            }),
        };
    }

    handleShareCommand() {
        const row = this._sharePageRow(':SHARE');
        return row ? [row] : [];
    }

    /*
     * A copy of a page, kept on this machine.
     *
     * The bookmark the cursor is on, or the one named after the command. The
     * same endpoint Health's "save a local copy" uses, and the same answer
     * when monolith is not installed.
     */
    handleArchiveCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const t = (key, fb) => this._t(key, fb);
        const typed = String(fullQuery || '').replace(/^:\s*archive\s*/i, '').trim();
        const context = this.contextBookmark;
        const pool = Array.isArray(dashboard.allBookmarks) && dashboard.allBookmarks.length
            ? dashboard.allBookmarks
            : (dashboard.bookmarks || []);

        const targets = typed
            ? pool.filter((b) => String(b.name || '').toLowerCase().includes(typed.toLowerCase())).slice(0, 8)
            : (context ? [context] : []);

        if (!targets.length) {
            return [{
                name: typed
                    ? t('commands.archiveNoMatch', 'No bookmark of that name to save a copy of')
                    : t('commands.archiveHint', 'Type a bookmark’s name to keep a copy of its page'),
                shortcut: ':ARCHIVE',
                type: 'command-completion',
                completion: ':archive ',
            }];
        }

        return targets.map((bookmark) => ({
            name: t('commands.archiveOne', 'Keep a copy of {name}').replace('{name}', bookmark.name || bookmark.url),
            shortcut: ':ARCHIVE',
            type: 'command',
            stateId: `archive:${bookmark.id || bookmark.url}`,
            action: () => this._runOverlayAction(() => this._captureArchive(bookmark)),
        }));
    }

    async _captureArchive(bookmark) {
        const dashboard = window.dashboardInstance;
        const url = bookmark?.url;
        if (!dashboard || !url) return;
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        dashboard.showNotification?.(
            this._t('commands.archiveSaving', 'Saving a copy…'), 'info');
        try {
            const res = await fetcher(`/api/archives/capture?url=${encodeURIComponent(url)}`, { method: 'POST' });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) {
                // 412 is monolith missing, which is a setup step rather than a
                // failure of the page -- same answer Health gives.
                dashboard.showNotification?.(res.status === 412
                    ? this._t('commands.archiveMissingTool', 'monolith is not installed — see Config → Data & backups → Sources.')
                    : (body.error || this._t('commands.archiveError', 'Could not save a copy of that page.')), 'error');
                return;
            }
            dashboard.showNotification?.(
                this._t('commands.archiveDone', 'A copy is kept.'), 'success');
        } catch {
            dashboard.showNotification?.(
                this._t('commands.archiveError', 'Could not save a copy of that page.'), 'error');
        }
    }

    handleFaviconCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }

        const stateArg = (args[0] || '').toLowerCase();
        const enabled = dashboard.settings.showIcons !== false;
        const apply = (value) => this.setFaviconVisibility(dashboard, value);

        const fetchRow = {
            name: this._t('commands.faviconsFetch', 'fetch all — re-download every bookmark icon'),
            shortcut: ':FAVICONS',
            stateId: 'favicons:fetch',
            type: 'command',
            action: () => this.refetchAllFavicons(dashboard),
        };

        if (!stateArg) {
            return [...this._buildOnOffRows({ prefix: 'favicons', shortcut: ':FAVICONS', enabled, apply }), fetchRow];
        }

        if (stateArg === 'fetch' || 'fetch'.startsWith(stateArg)) {
            return [fetchRow];
        }

        if (stateArg === 'on' || 'on'.startsWith(stateArg)) {
            return [{
                name: `on (${enabled ? 'current' : 'off'})`,
                shortcut: ':FAVICONS',
                stateId: 'favicons:on',
                type: 'command',
                current: enabled,
                action: () => apply(true),
            }];
        }
        if (stateArg === 'off' || 'off'.startsWith(stateArg)) {
            return [{
                name: `off (${enabled ? 'on' : 'current'})`,
                shortcut: ':FAVICONS',
                stateId: 'favicons:off',
                type: 'command',
                current: !enabled,
                action: () => apply(false),
            }];
        }

        return [];
    }

    handlePreviewCardsCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }

        const stateArg = (args[0] || '').toLowerCase();
        const enabled = dashboard.settings.showLinkPreviewCards === true;
        const apply = (value) => this.setPreviewCardsVisibility(dashboard, value);

        if (!stateArg) {
            return this._buildOnOffRows({ prefix: 'preview', shortcut: ':PREVIEW', enabled, apply });
        }

        if (stateArg === 'on' || 'on'.startsWith(stateArg)) {
            return [{
                name: `on (${enabled ? 'current' : 'off'})`,
                shortcut: ':PREVIEW',
                stateId: 'preview:on',
                type: 'command',
                current: enabled,
                action: () => apply(true),
            }];
        }
        if (stateArg === 'off' || 'off'.startsWith(stateArg)) {
            return [{
                name: `off (${enabled ? 'on' : 'current'})`,
                shortcut: ':PREVIEW',
                stateId: 'preview:off',
                type: 'command',
                current: !enabled,
                action: () => apply(false),
            }];
        }

        return [];
    }

    handlePackedColumnsCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }

        const stateArg = (args[0] || '').toLowerCase();
        const enabled = dashboard.settings.packedColumns === true;
        const apply = (value) => this.setPackedColumnsVisibility(dashboard, value);

        if (!stateArg) {
            return this._buildOnOffRows({ prefix: 'packed', shortcut: ':PACKED', enabled, apply });
        }

        if (stateArg === 'on' || 'on'.startsWith(stateArg)) {
            return [{
                name: `on (${enabled ? 'current' : 'off'})`,
                shortcut: ':PACKED',
                stateId: 'packed:on',
                type: 'command',
                current: enabled,
                action: () => apply(true),
            }];
        }
        if (stateArg === 'off' || 'off'.startsWith(stateArg)) {
            return [{
                name: `off (${enabled ? 'on' : 'current'})`,
                shortcut: ':PACKED',
                stateId: 'packed:off',
                type: 'command',
                current: !enabled,
                action: () => apply(false),
            }];
        }

        return [];
    }


    applyLayoutPreset(dashboard, preset) {
        if (window.LayoutUtils) {
            window.LayoutUtils.applyLayoutPreset(dashboard.settings, preset, {
                syncDashboard: true,
                saveDashboard: true
            });
        } else {
            dashboard.settings.layoutPreset = preset;
            if (typeof dashboard.setupDOM === 'function') {
                dashboard.setupDOM();
            }
            if (typeof dashboard.saveSettings === 'function') {
                dashboard.saveSettings();
            }
        }
        return this._paletteRefresh(`layout:${dashboard.settings.layoutPreset || preset}`);
    }

    applyDensityMode(dashboard, mode) {
        const densityMode = ['comfortable', 'compact', 'dense', 'auto'].includes(mode) ? mode : 'compact';
        dashboard.settings.densityMode = densityMode;

        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }

        return this._paletteRefresh(`density:${densityMode}`);
    }

    toggleButtonVisibility(dashboard, settingKey, buttonId) {
        const nextValue = dashboard.settings[settingKey] === false;
        return this.setButtonVisibility(dashboard, settingKey, nextValue, buttonId);
    }

    setButtonVisibility(dashboard, settingKey, enabled, buttonId = settingKey) {
        dashboard.settings[settingKey] = enabled;
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(`buttons:${buttonId}`);
    }


    setFaviconVisibility(dashboard, enabled) {
        dashboard.settings.showIcons = enabled;
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.renderDashboard === 'function') {
            dashboard.renderDashboard();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'favicons:on' : 'favicons:off');
    }

    /**
     * Re-download the favicon of every bookmark on every page, replacing icons
     * that already exist. Reuses ConfigFaviconPrefetch — the same batching,
     * progress overlay and endpoint used after an import — so there is one
     * implementation rather than a second one for the palette.
     */
    async refetchAllFavicons(dashboard) {
        this._closeCommandPalette();
        const notify = (key, fallback, type = 'info') => {
            const raw = this.language?.t?.(`dashboard.${key}`);
            const msg = raw && raw !== `dashboard.${key}` ? raw : fallback;
            dashboard?.showNotification?.(msg, type, { duration: 4000 });
        };

        if (typeof window.ConfigFaviconPrefetch !== 'function') {
            notify('faviconsFetchUnavailable', 'Icon fetching is unavailable on this page.', 'error');
            return;
        }

        const t = (key) => this.language?.t?.(key) ?? key;
        try {
            const prefetch = new window.ConfigFaviconPrefetch(t);
            const ok = await prefetch.run(null, { refreshAll: true });
            // Icons are stored server-side; re-read so the grid shows the new ones.
            if (typeof dashboard?.loadData === 'function') {
                await dashboard.loadData();
                dashboard.renderDashboard?.();
            }
            if (ok === false) {
                notify('faviconsFetchFailed', 'Could not refresh bookmark icons', 'error');
                return;
            }
            notify('faviconsFetchDone', 'Bookmark icons refreshed', 'success');
            window.nextdashTrack?.('favicons:refresh-all');
        } catch (err) {
            console.warn('Favicon refresh failed:', err);
            notify('faviconsFetchFailed', 'Could not refresh bookmark icons', 'error');
        }
    }

    setPreviewCardsVisibility(dashboard, enabled) {
        dashboard.settings.showLinkPreviewCards = enabled;
        // The mode is what the card reads, so `:preview off` has to write it —
        // otherwise the palette says off while every row still opens a card.
        // Switching back on restores the way it was reached before, which for
        // someone who chose keyboard-only is keyboard-only: `on` means "not
        // off", not "on hover".
        if (!enabled) {
            dashboard._previewModeBeforeOff = dashboard.settings.linkPreviewMode || 'hover';
            dashboard.settings.linkPreviewMode = 'off';
        } else {
            const restored = dashboard._previewModeBeforeOff;
            dashboard.settings.linkPreviewMode =
                restored && restored !== 'off' ? restored : 'hover';
        }
        if (!enabled && typeof dashboard.dismissBookmarkPreviewInteractions === 'function') {
            dashboard.dismissBookmarkPreviewInteractions();
        }
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.renderDashboard === 'function') {
            dashboard.renderDashboard();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'preview:on' : 'preview:off');
    }

    setPackedColumnsVisibility(dashboard, enabled) {
        dashboard.settings.packedColumns = enabled;
        if (typeof dashboard.setupDOM === 'function') {
            dashboard.setupDOM();
        }
        if (typeof dashboard.renderDashboard === 'function') {
            dashboard.renderDashboard();
        }
        if (typeof dashboard.saveSettings === 'function') {
            dashboard.saveSettings();
        }
        return this._paletteRefresh(enabled ? 'packed:on' : 'packed:off');
    }

    handleGotoCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard || !dashboard.searchComponent) {
            return [];
        }
        const scope = (args[0] || '').toLowerCase();

        if (scope === 'config') {
            const section = (args[1] || '').toLowerCase();
            if (!section) {
                return [
                    {
                        name: this._t('commands.gotoConfig', 'Open config'),
                        shortcut: ':GOTO',
                        type: 'command',
                        action: () => this._openConfig(),
                    },
                    ...this._CONFIG_SECTIONS.map((entry) => ({
                        name: this._t(entry.labelKey, entry.fallback),
                        shortcut: ':GOTO',
                        completion: `:goto config ${entry.id} `,
                        type: 'command-completion',
                    })),
                ];
            }
            const exact = this._CONFIG_SECTIONS.find((entry) => entry.id === section);
            const matches = exact
                ? [exact]
                : this._CONFIG_SECTIONS.filter((entry) => entry.id.startsWith(section) || entry.id.includes(section));
            if (matches.length === 0) return [];
            return matches.map((entry) => ({
                name: this._t(entry.labelKey, entry.fallback),
                shortcut: ':GOTO',
                type: 'command',
                action: () => this._openConfigSection(entry),
            }));
        }

        if (scope === 'stats') {
            return [{
                name: this._t('commands.gotoStats', 'Open config — stats'),
                shortcut: ':GOTO',
                type: 'command',
                action: () => this._openConfigSection({ id: 'stats' }),
            }];
        }

        if (scope === 'docker') {
            return [this._dockerOpenRow()];
        }

        if (scope === 'health') {
            return [{
                name: this._t('commands.gotoHealth', 'Open the Bookmarks view on the broken ones'),
                shortcut: ':GOTO',
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    window.location.href = '/#health';
                    return { navigate: true };
                },
            }];
        }

        // :goto cat:<name> and :goto #<tag> -- the same random pick, narrowed.
        const surprise = this._gotoSurpriseRows(dashboard, args.join(' ').trim());
        if (surprise) return surprise;

        // Direct URL/domain navigation: :goto <url-or-domain>
        const rawTarget = args.join(' ').trim();
        if (rawTarget && rawTarget !== 'all' && !('all'.startsWith(rawTarget))) {
            const isUrl = /^https?:\/\//i.test(rawTarget);
            const isDomain = /^[a-z0-9-]+\.[a-z]{2,}/i.test(rawTarget);
            if (isUrl || isDomain) {
                const href = isUrl ? rawTarget : `https://${rawTarget}`;
                const openInNewTab = window.opensInNewTab(dashboard.settings, true);
                return [{
                    name: `Navigate to ${rawTarget}`,
                    shortcut: ':GOTO',
                    type: 'command',
                    action: () => {
                        if (openInNewTab) {
                            window.open(href, '_blank', 'noopener,noreferrer');
                            return { refresh: false };
                        }
                        window.location.href = href;
                        return { navigate: true };
                    }
                }];
            }
        }

        if (scope === 'all') {
            const withUrl = (dashboard.allBookmarks || []).filter((b) => b && String(b.url || '').trim());
            if (withUrl.length === 0) {
                return [{
                    name: 'No bookmarks across pages',
                    shortcut: ':GOTO',
                    type: 'command',
                    action: () => {
                        dashboard.showNotification('Nothing to open.', 'info');
                        return { refresh: false };
                    }
                }];
            }
            return [{
                name: 'Open random bookmark (all pages)',
                shortcut: ':GOTO',
                type: 'command',
                action: () => {
                    window.DashboardCategorySort.surpriseOpen(dashboard, 'all', withUrl);
                    return { refresh: false };
                }
            }];
        }
        if (!scope) {
            const pagePool = (dashboard.bookmarks || []).filter((b) => b && String(b.url || '').trim());
            const anyAll = (dashboard.allBookmarks || []).some((b) => b && String(b.url || '').trim());
            if (pagePool.length === 0 && !anyAll) {
                return [{
                    name: 'No bookmarks available',
                    shortcut: ':GOTO',
                    type: 'command',
                    action: () => {
                        dashboard.showNotification('Nothing to open.', 'info');
                        return { refresh: false };
                    }
                }];
            }
            const rows = [{
                name: 'Open random bookmark (this page)',
                shortcut: ':GOTO',
                type: 'command',
                action: () => {
                    window.DashboardCategorySort.surpriseOpen(dashboard, `page:${dashboard.currentPageId}`, dashboard.bookmarks);
                    return { refresh: false };
                }
            }];
            if (anyAll) {
                rows.push({
                    name: '',
                    shortcut: ':GOTO',
                    completion: ':goto all ',
                    type: 'command-completion'
                });
            }
            rows.push(
                { name: '', shortcut: ':GOTO', completion: ':goto cat: ', type: 'command-completion' },
                { name: '', shortcut: ':GOTO', completion: ':goto #', type: 'command-completion' },
                { name: '', shortcut: ':GOTO', completion: ':goto config ', type: 'command-completion' },
                { name: '', shortcut: ':GOTO', completion: ':goto stats ', type: 'command-completion' },
                { name: '', shortcut: ':GOTO', completion: ':goto health ', type: 'command-completion' },
                { name: '', shortcut: ':GOTO', completion: ':goto docker ', type: 'command-completion' },
            );
            return rows;
        }
        if ('cat:'.startsWith(scope) && scope !== 'cat:') {
            return [{ name: '', shortcut: ':GOTO', completion: ':goto cat:', type: 'command-completion' }];
        }
        if ('config'.startsWith(scope) && scope !== 'config') {
            return [{ name: '', shortcut: ':GOTO', completion: ':goto config ', type: 'command-completion' }];
        }
        if ('stats'.startsWith(scope) && scope !== 'stats') {
            return [{ name: '', shortcut: ':GOTO', completion: ':goto stats ', type: 'command-completion' }];
        }
        if ('health'.startsWith(scope) && scope !== 'health') {
            return [{ name: '', shortcut: ':GOTO', completion: ':goto health ', type: 'command-completion' }];
        }
        if ('docker'.startsWith(scope) && scope !== 'docker') {
            return [{ name: '', shortcut: ':GOTO', completion: ':goto docker ', type: 'command-completion' }];
        }
        if ('all'.startsWith(scope)) {
            return [{
                name: '',
                shortcut: ':GOTO',
                completion: ':goto all ',
                type: 'command-completion'
            }];
        }
        return [];
    }

    // Rows for `:goto cat:<prefix>` (this page) and `:goto #<tag>` (all pages),
    // or null when the text is neither. Completions come first so a category or
    // tag can be taken with Tab; a fully typed name gives the open row.
    _gotoSurpriseRows(dashboard, raw) {
        const countLabel = (n) => (n === 1
            ? this._t('commands.tagBookmarkCountOne', '1 bookmark')
            : this._t('commands.tagBookmarkCountMany', '{count} bookmarks').replace('{count}', String(n)));
        const hasUrl = (b) => b && String(b.url || '').trim();
        const openRow = (name, scopeKey, pool) => ({
            name,
            shortcut: ':GOTO',
            type: 'command',
            meta: countLabel(pool.length),
            action: () => {
                window.DashboardCategorySort.surpriseOpen(dashboard, scopeKey, pool);
                return { refresh: false };
            },
        });

        const catMatch = raw.match(/^cat:\s*(.*)$/i);
        if (catMatch) {
            const q = catMatch[1].trim().toLowerCase();
            const rows = [];
            for (const cat of dashboard.categories || []) {
                const name = String(cat?.name || '').trim();
                if (!name || !name.toLowerCase().startsWith(q)) continue;
                const pool = (dashboard.bookmarks || []).filter((b) => hasUrl(b) && String(b.category ?? '') === String(cat.id));
                if (pool.length === 0) continue;
                rows.push({ cat, name, pool });
            }
            // One match (or the name typed in full) is the answer; several
            // are offered as completions, since a prefix alone picks nothing.
            const exact = rows.find((r) => r.name.toLowerCase() === q);
            const chosen = exact || (rows.length === 1 ? rows[0] : null);
            if (chosen) {
                return [openRow(
                    this._t('commands.gotoRandomFrom', 'Open random bookmark from {name}').replace('{name}', chosen.name),
                    `page:${dashboard.currentPageId}:cat:${chosen.cat.id}`,
                    chosen.pool,
                )];
            }
            return rows.map((r) => ({
                name: r.name,
                shortcut: ':GOTO',
                completion: `:goto cat:${r.name}`,
                type: 'command-completion',
                meta: countLabel(r.pool.length),
            }));
        }

        const tagMatch = raw.match(/^#\s*(.*)$/);
        if (tagMatch) {
            const q = tagMatch[1].trim().toLowerCase();
            const all = (dashboard.allBookmarks && dashboard.allBookmarks.length ? dashboard.allBookmarks : dashboard.bookmarks) || [];
            const poolFor = (tag) => all.filter((b) => hasUrl(b)
                && (b.tags || []).some((t) => String(t).trim().toLowerCase() === tag));
            if (q && poolFor(q).length) {
                const pool = poolFor(q);
                return [openRow(
                    this._t('commands.gotoRandomTagged', 'Open random bookmark tagged #{tag}').replace('{tag}', q),
                    `tag:${q}`,
                    pool,
                )];
            }
            // Same ranked tag list the :tag command completes from.
            return this._getRankedTags()
                .filter(([tag]) => tag.startsWith(q))
                .slice(0, 16)
                .map(([tag, count]) => ({
                    name: `#${tag}`,
                    shortcut: ':GOTO',
                    completion: `:goto #${tag}`,
                    type: 'command-completion',
                    meta: countLabel(count),
                }));
        }
        return null;
    }

    getStaleBookmarkPaletteRows(dashboard, days) {
        const stale = typeof dashboard.getStaleBookmarksList === 'function'
            ? dashboard.getStaleBookmarksList(days)
            : [];
        const windowLabel = days ? `${days} days` : '30 days';
        if (stale.length === 0) {
            return [{
                name: `No stale bookmarks in the last ${windowLabel}`,
                shortcut: ':STALE',
                type: 'command',
                action: () => true
            }];
        }
        const cap = 45;
        const rows = stale.slice(0, cap).map((bookmark, i) => ({
            name: bookmark.name,
            shortcut: bookmark.shortcut && String(bookmark.shortcut).trim()
                ? String(bookmark.shortcut).trim()
                : `⌛${i + 1}`,
            bookmark,
            type: 'bookmark'
        }));
        if (stale.length > cap) {
            rows.push({
                name: `Showing ${cap} of ${stale.length} — open the Bookmarks view for the full list`,
                shortcut: '→',
                type: 'command',
                action: () => {
                    window.location.href = this.buildHealthViewUrl({ filter: 'stale' });
                    return { navigate: true };
                }
            });
        }
        return rows;
    }

    handleStaleCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) {
            return [];
        }
        const a0 = (args[0] || '').toLowerCase();

        // :stale <days> — numeric custom window
        const parsedDays = a0 ? parseInt(a0, 10) : NaN;
        if (!isNaN(parsedDays) && parsedDays > 0) {
            // If user typed a number, show list with that custom window
            return this.getStaleBookmarkPaletteRows(dashboard, parsedDays);
        }

        if (a0 === 'list') {
            return this.getStaleBookmarkPaletteRows(dashboard);
        }
        if (a0 && 'list'.startsWith(a0) && a0 !== 'list') {
            return [{
                name: '',
                shortcut: ':STALE',
                completion: ':stale list ',
                type: 'command-completion'
            }];
        }
        if (a0) {
            return [];
        }

        return [
            {
                name: 'Jump to Stale section (expand + scroll)',
                shortcut: ':STALE',
                type: 'command',
                action: () => {
                    if (typeof dashboard.scrollToStaleCollection === 'function') {
                        dashboard.scrollToStaleCollection();
                    }
                    return { refresh: false };
                }
            },
            {
                name: '',
                shortcut: ':STALE',
                completion: ':stale list ',
                type: 'command-completion'
            },
            {
                name: '',
                shortcut: ':STALE',
                completion: ':stale 30 ',
                type: 'command-completion'
            }
        ];
    }

    /**
     * Where a :health command lands: the Bookmarks view, which is where the
     * Health view's filters live now. Written as that view's own address
     * rather than the old #health one, so nothing is lost in a redirect -- a
     * page, a search and every health kind the list can be narrowed by.
     * `refresh` stays #health's: its redirect is what runs the scan on arrival.
     */
    buildHealthViewUrl(options = {}) {
        const filter = (options.filter || 'all').toLowerCase();
        if (options.refresh) {
            const params = new URLSearchParams({ hv_refresh: '1' });
            if (filter !== 'all') params.set('hv_filter', filter);
            return `/?${params.toString()}#health`;
        }
        const params = new URLSearchParams();
        if (filter !== 'all') params.set('health', filter);
        if (options.query && !window.DemoLock?.on) params.set('q', options.query);
        const page = options.page != null && String(options.page).trim() !== '' && String(options.page) !== 'all'
            ? `/${encodeURIComponent(String(options.page))}` : '';
        const qs = params.toString();
        return `/#bookmarks${page}${qs ? `?${qs}` : ''}`;
    }

    _handleHealthPageCommand(dashboard, pageArgs) {
        const pages = dashboard?.pages || [];
        const pageQuery = (pageArgs[0] || '').trim();

        if (!pageQuery) {
            if (pages.length === 0) return [];
            return pages.map((page, index) => ({
                name: page.name || `Page ${index + 1}`,
                shortcut: ':HEALTH',
                meta: String(index + 1),
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    window.location.href = this.buildHealthViewUrl({ page: page.id });
                    return { navigate: true };
                },
            }));
        }

        const parsed = parseInt(pageQuery, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= pages.length && String(parsed) === pageQuery) {
            const page = pages[parsed - 1];
            return [{
                name: page.name || `Page ${parsed}`,
                shortcut: ':HEALTH',
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    window.location.href = this.buildHealthViewUrl({ page: page.id });
                    return { navigate: true };
                },
            }];
        }

        const q = pageQuery.toLowerCase();
        const matches = pages.filter((page) => {
            const name = String(page.name || '').toLowerCase();
            return name.includes(q) || String(page.id) === pageQuery;
        });
        if (matches.length === 0) return [];

        return matches.map((page) => ({
            name: page.name || `Page ${page.id}`,
            shortcut: ':HEALTH',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                window.location.href = this.buildHealthViewUrl({ page: page.id });
                return { navigate: true };
            },
        }));
    }

    _dockerOpenRow() {
        return {
            name: this._t('commands.gotoDocker', 'Open containers view'),
            shortcut: ':DOCKER',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                void window.dashboardInstance?.docker?.openDockerView?.();
                return { navigate: true };
            },
        };
    }

    /**
     * :docker, :docker <name>, :docker <name> <action>.
     *
     * The names come from DockerSearchIndex's cache, filled when the panel
     * opened, and the actions from the same allowedActions() the view uses --
     * so the palette never offers what the view would refuse. Update and remove
     * open the view's own confirmation, over whatever page is showing.
     */
    handleDockerCommand(args) {
        const index = window.DockerSearchIndex;
        if (!index || index.enabled?.() === false) return [];
        const control = index.statusNow?.()?.control === true;
        const list = index.containers?.() || [];
        const nameArg = String(args[0] || '').trim();
        const complete = (c) => ({
            name: `${c.name} — ${c.state || ''}`,
            shortcut: ':DOCKER',
            completion: `:docker ${c.name} `,
            type: 'command-completion',
        });

        if (!nameArg) {
            return [this._dockerOpenRow(), ...list.slice(0, 8).map(complete)];
        }
        const exact = list.find((c) => c.name === nameArg);
        if (!exact || args.length < 2) {
            const hits = typeof index.match === 'function' ? index.match(nameArg, 8) : [];
            return hits.map(complete);
        }

        const partial = String(args[1] || '').toLowerCase();
        const labels = {
            start: this._t('dashboard.dockerActionStart', 'Start'),
            stop: this._t('dashboard.dockerActionStop', 'Stop'),
            restart: this._t('dashboard.dockerActionRestart', 'Restart'),
            pause: this._t('dashboard.dockerActionPause', 'Pause'),
            unpause: this._t('dashboard.dockerActionUnpause', 'Resume'),
            update: this._t('dashboard.dockerActionUpdate', 'Update'),
            remove: this._t('dashboard.dockerActionRemove', 'Remove'),
            open: this._t('commands.dockerOpenOne', 'Open'),
            logs: this._t('commands.dockerLogs', 'Logs of'),
        };
        const actions = [...(index.allowedActions?.(exact, control) || []), 'open', 'logs'];
        return actions
            .filter((action) => action.startsWith(partial) || labels[action].toLowerCase().startsWith(partial))
            .map((action) => ({
                name: `${labels[action]} ${exact.name}`,
                shortcut: ':DOCKER',
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    const docker = window.dashboardInstance?.docker;
                    // Open is the container's web UI when it has one -- the
                    // address set in its drawer, else its template's -- and
                    // the Containers view when it has none.
                    const webui = index.webuiHref(exact.webui, exact);
                    if (action === 'open' && webui) {
                        window.open(webui, '_blank', 'noopener');
                    } else if (action === 'open' || action === 'logs') {
                        void docker?.openDockerView?.({
                            select: exact.name,
                            section: action === 'logs' ? 'logs' : null,
                        });
                    } else {
                        void docker?.runAction?.(action, exact.name);
                    }
                    return { navigate: true };
                },
            }));
    }

    /**
     * :service, :service <text>: the Service overview of a bookmark (any http or
     * https one) or of a container, found by name. The page works out the
     * rest -- the container of a bookmark, the bookmark of a container.
     */
    handleServiceCommand(args) {
        const dash = window.dashboardInstance;
        if (!dash?.service) return [];
        const text = args.join(' ').trim().toLowerCase();
        const seen = new Set();
        const pool = [...(dash.bookmarks || []).map((b) => ({ ...b, pageId: b.pageId ?? dash.currentPageId })), ...(dash.allBookmarks || [])]
            .filter((b) => b && /^https?:\/\//i.test(String(b.url || '')))
            .filter((b) => {
                const key = String(b.url);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
        const context = this.contextBookmark && /^https?:\/\//i.test(String(this.contextBookmark.url || '')) ? this.contextBookmark : null;
        const open = (opts) => () => {
            this._closeCommandPalette();
            void dash.service.openServiceView(opts);
            return { navigate: true };
        };
        const bookmarkRow = (b) => ({
            name: `${b.name || b.url} — ${this._t('service.paletteOpen', 'Service overview')}`,
            shortcut: ':SERVICE',
            type: 'command',
            action: open({ url: b.url, page: b.pageId }),
        });
        let hits;
        if (!text) {
            hits = (context ? [context] : []).concat([...pool].sort((a, z) => (z.openCount || 0) - (a.openCount || 0)));
        } else {
            hits = pool.filter((b) => String(b.name || '').toLowerCase().includes(text) || String(b.url).toLowerCase().includes(text));
        }
        const rows = hits.slice(0, 8).map(bookmarkRow);
        // A container with no bookmark is a service too.
        const index = window.DockerSearchIndex;
        if (text && index && index.enabled?.() !== false && typeof index.match === 'function') {
            const taken = new Set(rows.map((r) => r.name));
            index.match(text, 5).forEach((c) => {
                const linked = index.bookmarkFor?.(c, dash.allBookmarks || []);
                if (linked && hits.some((b) => b.url === linked.bookmark.url)) return;
                const name = `${c.name} — ${this._t('service.paletteContainer', 'Service overview (container)')}`;
                if (!taken.has(name)) rows.push({ name, shortcut: ':SERVICE', type: 'command', action: open({ container: c.name }) });
            });
        }
        // The Containers view is showing another Docker host: its containers
        // are services too, and the palette is the one place the view's own
        // list is at hand. They name their host, since "postgres" can be on two.
        const remoteHost = window.dockerActiveHost?.();
        const remoteList = remoteHost ? dash.docker?.instance?.containers : null;
        if (text && Array.isArray(remoteList)) {
            const hostName = dash.docker.instance.currentHost?.()?.name || remoteHost;
            remoteList.filter((c) => index?.matches?.(c, text)).slice(0, 5).forEach((c) => {
                rows.push({
                    name: `${c.name} — ${this._t('service.paletteContainerOn', 'Service overview (container on {host})').replace('{host}', hostName)}`,
                    shortcut: ':SERVICE',
                    type: 'command',
                    action: open({ container: c.name, host: remoteHost }),
                });
            });
        }
        return rows.slice(0, 10);
    }

    /**
     * :glances, :glances <section>, :glances record <pace>, :glances pause|resume,
     * :glances track|untrack <name>, :glances incidents, :glances config.
     *
     * Nothing is offered in the demo, or when Glances is off (then the one row
     * leads to where it is set up). The writing ones go through the same
     * /api/glances/config the page and Config use, so the write token applies.
     */
    handleGlancesCommand(args) {
        const dash = window.dashboardInstance;
        const status = dash?.glancesStatus;
        if (!dash || !status || document.querySelector('meta[name="nextdash-demo"]')) return [];
        const t = (key, fallback, params) => {
            const text = this._t(`commands.${key}`, fallback);
            return params ? Object.entries(params).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), text) : text;
        };
        const row = (name, completionOrAction, extra = {}) => (typeof completionOrAction === 'string'
            ? { name, shortcut: ':GLANCES', completion: completionOrAction, type: 'command-completion', ...extra }
            : { name, shortcut: ':GLANCES', type: 'command', action: completionOrAction, ...extra });
        const open = (hash) => () => {
            this._closeCommandPalette();
            void dash.glances?.openGlancesView?.({ hash });
            return { navigate: true };
        };

        if (!status.configured) {
            return [row(t('glancesSetUp', 'Set up Glances'), () => {
                this._closeCommandPalette();
                void status.openGlancesPage();
                return { navigate: true };
            })];
        }

        this._glancesWarm();
        const Host = window.DashboardGlancesHost;
        const hosts = status.hosts || [];
        const sub = String(args[0] || '').toLowerCase();
        const rest = args.slice(1).join(' ').trim();
        const SECTIONS = [
            ['overview', 'Overview'], ['processes', 'Processes'], ['containers', 'Containers'], ['disks', 'Disks'],
            ['network', 'Network'], ['insights', 'Insights'], ['history', 'History'], ['alerts', 'Alerts'],
        ];
        const save = async (body, done) => {
            this._closeCommandPalette();
            let saved = false;
            try {
                const res = await window.nextDashFetch(Host.url('/api/glances/config', status.hostId), {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
                });
                if (!res.ok) throw new Error(String(res.status));
                saved = true;
                await status.refresh?.({ force: true });
                dash.showNotification?.(done, 'success');
            } catch (err) {
                const full = String(err && err.message) === '400' && body.trackedHistory;
                dash.showNotification?.(full
                    ? t('glancesTrackFull', 'Too many items are recorded (at most 15). Stop recording another one first.')
                    : t('glancesFailed', 'Glances could not be changed'), 'error');
            }
            return { navigate: false, saved };
        };

        // Look at another host: the page opens on it (or moves there when it is open).
        const lookAt = (host) => () => {
            this._closeCommandPalette();
            Host.set(host.id === hosts[0]?.id ? '' : host.id);
            void status.refresh().then(() => {
                if (dash.glances?.isActiveView?.()) void dash.glances.switchHost(host.id);
                else void dash.glances?.openGlancesView?.({});
            });
            return { navigate: true };
        };
        if (sub === 'host') {
            const want = rest.toLowerCase();
            return hosts.filter((h) => h.name.toLowerCase().includes(want))
                .map((h) => row(t('glancesHostRow', 'Look at {name}', { name: h.name }), lookAt(h),
                    { stateId: h.id === status.hostId ? `glances:host:${h.id}` : undefined }));
        }

        if (!sub) {
            return [
                row(t('glancesOpen', 'Open the Glances page'), open('#glances')),
                ...(hosts.length > 1 ? [row(t('glancesHostPick', 'Look at another host …'), ':glances host ')] : []),
                ...SECTIONS.map(([id, label]) => row(`${label}`, `:glances ${id}`)),
                row(t('glancesRecordRow', 'Record every …'), ':glances record '),
                status.paused
                    ? row(t('glancesResumeRow', 'Resume the connection'), () => save({ paused: false }, t('glancesResumed', 'Glances connected')))
                    : row(t('glancesPauseRow', 'Pause the connection'), () => save({ paused: true }, t('glancesPaused', 'Glances paused'))),
                row(t('glancesTrackRow', 'Record the history of a container or process …'), ':glances track '),
                row(t('glancesConfigRow', 'Open Config → Glances'), () => {
                    this._closeCommandPalette();
                    void dash.config?.openConfigView?.('glances');
                    return { navigate: true };
                }),
            ];
        }

        if (sub === 'pause' || sub === 'resume') {
            const pause = sub === 'pause';
            return [row(pause ? t('glancesPauseRow', 'Pause the connection') : t('glancesResumeRow', 'Resume the connection'),
                () => save({ paused: pause }, pause ? t('glancesPaused', 'Glances paused') : t('glancesResumed', 'Glances connected')))];
        }

        if (sub === 'record') {
            const PACES = [['2s', 2], ['5s', 5], ['10s', 10], ['30s', 30], ['1m', 60], ['5m', 300], ['15m', 900], ['30m', 1800], ['1h', 3600]];
            const want = rest.toLowerCase().replace(/\s+/g, '');
            return PACES.filter(([label]) => label.startsWith(want))
                .map(([label, seconds]) => row(t('glancesRecordSet', 'Record every {pace}', { pace: label }),
                    () => save({ recordEvery: seconds }, t('glancesRecordDone', 'Recording every {pace}', { pace: label })),
                    { stateId: seconds === Number(status.state?.recordEvery) ? `glances:record:${seconds}` : undefined }));
        }

        if (sub === 'track' || sub === 'untrack') {
            return this._glancesTrackRows(sub === 'track', rest, row, save, t);
        }

        if (sub === 'incidents') return [row(t('glancesIncidents', 'Open the incidents'), open('#glances/insights'))];
        if (sub === 'config') {
            return [row(t('glancesConfigRow', 'Open Config → Glances'), () => {
                this._closeCommandPalette();
                void dash.config?.openConfigView?.('glances');
                return { navigate: true };
            })];
        }

        const hits = SECTIONS.filter(([id, label]) => id.startsWith(sub) || label.toLowerCase().startsWith(sub));
        const out = hits.map(([id, label]) => row(t('glancesOpenSection', 'Open Glances — {section}', { section: label }), open(`#glances/${id}`)));
        for (const word of ['host', 'record', 'pause', 'resume', 'track', 'untrack', 'incidents', 'config']) {
            if (word === 'host' && hosts.length < 2) continue;
            if (word.startsWith(sub) && word !== sub) out.push(row('', `:glances ${word} `));
        }
        return out;
    }

    /**
     * The containers and processes Glances shows, and the ones already recorded,
     * asked at most every twenty seconds when `:glances` is typed, so the names
     * are there by the time `track` or `untrack` is.
     */
    _glancesWarm() {
        const Host = window.DashboardGlancesHost;
        const status = window.dashboardInstance?.glancesStatus;
        const hostId = status?.hostId || '';
        let cache = this._glancesNames;
        // Another host has other containers and other recordings.
        if (!cache || cache.host !== hostId) cache = this._glancesNames = { host: hostId, at: 0, names: [], tracked: [], loading: false };
        if (cache.loading || Date.now() - cache.at < 20000) return cache;
        cache.loading = true;
        void (async () => {
            try {
                const [cts, procs, cfg] = await Promise.all([
                    fetch(Host.url('/api/glances/containers', hostId)).then((r) => (r.ok ? r.json() : [])).catch(() => []),
                    fetch(Host.url('/api/glances/processlist', hostId)).then((r) => (r.ok ? r.json() : [])).catch(() => []),
                    window.nextDashFetch(Host.url('/api/glances/config', hostId)).then((r) => (r.ok ? r.json() : null)).catch(() => null),
                ]);
                const names = new Set();
                (Array.isArray(cts) ? cts : []).forEach((c) => c?.name && names.add(`ct:${c.name}`));
                (Array.isArray(procs) ? procs : []).slice(0, 60).forEach((p) => p?.name && names.add(`proc:${p.name}`));
                cache.names = [...names];
                // Null when the config could not be read: a track on top of an
                // empty list would replace the stored one.
                cache.tracked = !cfg ? null : (Array.isArray(cfg.trackedHistory) ? cfg.trackedHistory : []);
                cache.at = Date.now();
            } finally {
                cache.loading = false;
            }
        })();
        return cache;
    }

    _glancesTrackRows(adding, query, row, save, t) {
        const cache = this._glancesWarm();
        if (!cache.tracked) return [];
        const pool = adding ? cache.names.filter((k) => !cache.tracked.includes(k)) : cache.tracked;
        const want = query.toLowerCase();
        return pool.filter((k) => k.slice(k.indexOf(':') + 1).toLowerCase().includes(want)).slice(0, 10).map((key) => {
            const name = key.slice(key.indexOf(':') + 1);
            const kind = key.startsWith('ct:') ? t('glancesKindContainer', 'container') : t('glancesKindProcess', 'process');
            const shown = cache.tracked;
            const change = (on) => {
                const rest = (cache.tracked || shown).filter((k) => k !== key);
                cache.tracked = on ? [...rest, key] : rest;
                return cache.tracked;
            };
            return row(adding
                ? t('glancesTrackOne', 'Record the history of {kind} {name}', { kind, name })
                : t('glancesUntrackOne', 'Stop recording {kind} {name}', { kind, name }),
            async () => {
                // At once, so a second change made before the answer builds on
                // this one; taken back when the server refuses it.
                const result = await save({ trackedHistory: change(adding) }, adding
                    ? t('glancesTracked', 'Recording {name}', { name })
                    : t('glancesUntracked', 'Stopped recording {name}', { name }));
                if (!result.saved) change(!adding);
                return result;
            });
        });
    }

    handleHealthCommand(args, fullQuery) {
        const filters = [
            { id: 'broken', label: 'broken bookmarks' },
            { id: 'duplicate', label: 'duplicate URLs' },
            { id: 'shortcut-conflict', label: 'shortcut conflicts' },
            { id: 'unchecked', label: 'unchecked status' },
            { id: 'stale', label: 'stale bookmarks' },
            { id: 'unused', label: 'unused bookmarks' },
            { id: 'missing-preview', label: 'missing previews' },
            { id: 'healthy', label: 'healthy bookmarks' },
            { id: 'all', label: 'all bookmarks' },
        ];
        const sub = (args[0] || '').toLowerCase().trim();

        if (sub === 'page' || 'page'.startsWith(sub) && sub !== 'page' && sub.length > 0) {
            if (sub === 'page') {
                return this._handleHealthPageCommand(window.dashboardInstance, args.slice(1));
            }
            return [{
                name: '',
                shortcut: ':HEALTH',
                completion: ':health page ',
                type: 'command-completion',
            }];
        }

        if (sub === 'refresh' || sub === 'retest') {
            return [{
                name: 'Open health and re-scan all bookmarks',
                shortcut: ':HEALTH',
                type: 'command',
                action: () => {
                    window.location.href = this.buildHealthViewUrl({ refresh: true });
                    return { navigate: true };
                }
            }];
        }

        if (!sub) {
            const rows = [{
                name: 'Open the Bookmarks view on the broken ones',
                shortcut: ':HEALTH',
                type: 'command',
                action: () => {
                    window.location.href = this.buildHealthViewUrl({ filter: 'broken' });
                    return { navigate: true };
                }
            }];
            filters.forEach(({ id, label }) => {
                if (id === 'all') return;
                rows.push({
                    name: `Open health — ${label}`,
                    shortcut: ':HEALTH',
                    type: 'command',
                    action: () => {
                        window.location.href = this.buildHealthViewUrl({ filter: id });
                        return { navigate: true };
                    }
                });
            });
            rows.push({
                name: '',
                shortcut: ':HEALTH',
                completion: ':health broken ',
                type: 'command-completion'
            });
            rows.push({
                name: '',
                shortcut: ':HEALTH',
                completion: ':health page ',
                type: 'command-completion'
            });
            return rows;
        }

        const exact = filters.find((entry) => entry.id === sub);
        if (exact) {
            return [{
                name: `Open health — ${exact.label}`,
                shortcut: ':HEALTH',
                type: 'command',
                action: () => {
                    window.location.href = this.buildHealthViewUrl({ filter: exact.id });
                    return { navigate: true };
                }
            }];
        }

        const partial = filters.filter((entry) => entry.id.startsWith(sub));
        if (partial.length > 0) {
            return partial.map((entry) => ({
                name: `Open health — ${entry.label}`,
                shortcut: ':HEALTH',
                completion: `:health ${entry.id} `,
                type: 'command',
                action: () => {
                    window.location.href = this.buildHealthViewUrl({ filter: entry.id });
                    return { navigate: true };
                }
            }));
        }

        if ('refresh'.startsWith(sub) || 'retest'.startsWith(sub)) {
            return [{
                name: '',
                shortcut: ':HEALTH',
                completion: ':health refresh ',
                type: 'command-completion'
            }];
        }

        return [];
    }

    handleDuplicateCommand(args, fullQuery) {
        const dashboard = window.dashboardInstance;
        const sub = (args[0] || '').toLowerCase().trim();

        if (sub === 'open' || sub === 'config') {
            return [{
                name: 'Open Config → Bookmarks',
                shortcut: ':DUPLICATE',
                type: 'command',
                action: () => {
                    return this._openConfigSection({ id: 'bookmarks' });
                    return { navigate: true };
                }
            }];
        }

        if (sub === 'scan') {
            return [{
                name: 'Run duplicate scan',
                shortcut: ':DUPLICATE',
                type: 'command',
                action: () => {
                    this.runDuplicateScan(dashboard);
                    return { refresh: false };
                }
            }];
        }

        if (sub && sub !== 'scan') {
            const dupPrefix = fullQuery.trim().toLowerCase().startsWith(':duplicates') ? ':duplicates' : ':duplicate';
            if ('open'.startsWith(sub) && sub !== 'open') {
                return [{
                    name: '',
                    shortcut: ':DUPLICATE',
                    completion: `${dupPrefix} open `,
                    type: 'command-completion'
                }];
            }
            if ('config'.startsWith(sub) && sub !== 'config') {
                return [{
                    name: '',
                    shortcut: ':DUPLICATE',
                    completion: `${dupPrefix} config `,
                    type: 'command-completion'
                }];
            }
            return [];
        }

        const trimmed = fullQuery.replace(/\s+$/, '');
        if (trimmed === ':duplicate' || trimmed === ':duplicates') {
            const dupPrefix = trimmed.startsWith(':duplicates') ? ':duplicates' : ':duplicate';
            return [
                {
                    name: 'Scan duplicate URLs (all pages)',
                    shortcut: ':DUPLICATE',
                    type: 'command',
                    action: () => {
                        this.runDuplicateScan(dashboard);
                        return { refresh: false };
                    }
                },
                {
                    name: '',
                    shortcut: ':DUPLICATE',
                    completion: `${dupPrefix} open `,
                    type: 'command-completion'
                }
            ];
        }

        return [{
            name: 'Scan duplicate URLs (all pages)',
            shortcut: ':DUPLICATE',
            type: 'command',
            action: () => {
                this.runDuplicateScan(dashboard);
                return { refresh: false };
            }
        }];
    }

    runDuplicateScan(dashboard) {
        fetch('/api/duplicates')
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Request failed'))))
            .then((data) => {
                const groups = Array.isArray(data.duplicateUrls) ? data.duplicateUrls : [];
                const groupCount = groups.length;
                let refCount = 0;
                groups.forEach((g) => {
                    if (Array.isArray(g.bookmarks)) refCount += g.bookmarks.length;
                });
                if (!dashboard || typeof dashboard.showNotification !== 'function') {
                    return;
                }
                if (groupCount === 0) {
                    dashboard.showNotification('No duplicate URLs found.', 'success');
                } else {
                    dashboard.showNotification(
                        `${groupCount} duplicate URL group(s), ${refCount} bookmark row(s). Use Config → Bookmarks to clean up.`,
                        'warning'
                    );
                }
            })
            .catch(() => {
                if (dashboard && typeof dashboard.showNotification === 'function') {
                    dashboard.showNotification('Duplicate scan failed.', 'error');
                }
            });
    }

    /**
     * Handle the :new command
     * Opens a modal to create a new bookmark
     * @param {Array} args - Arguments after 'new'
     * @param {string} fullQuery - The full query string
     * @returns {Array} Array with single action to open modal
     */
    handleNewCommand(args, fullQuery) {
        // Update context for the new command handler
        if (this.newCommandHandler && window.dashboardInstance) {
            const currentPageId = window.dashboardInstance.currentPageId || 1;
            const categories = window.dashboardInstance.categories || [];
            const pages = window.dashboardInstance.pages || [];
            this.newCommandHandler.setContext(currentPageId, categories, pages);
        }
        
        return this.newCommandHandler.handle(args);
    }

    /**
     * Handle the :remove command
     * Shows bookmarks from all pages by default, or current page if query contains '#'
     * When a bookmark is selected, shows Yes/No confirmation
     * @param {Array} args - Arguments after 'remove'
     * @param {string} fullQuery - The full query string
     * @returns {Array} Array of bookmark matches or confirmation options
     */
    handleRemoveCommand(args, fullQuery) {
        return this.removeCommandHandler.handle(args, fullQuery);
    }

    /*
     * Light or dark, and whether the clock decides.
     *
     * It used to be the follow-the-system switch alone, which is the setting
     * and not the thing: `:dark` reads as "make it dark", and did not. The
     * first two rows are the halves of the theme you are on; the two under
     * them are the switch, saying which way it stands.
     *
     *   :dark            all four, the current answers ticked
     *   :dark dark|light the half, now
     *   :dark auto on|off  whether it follows the system
     */
    handleDarkCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const t = (key, fb) => this._t(key, fb);
        const first = (args[0] || '').toLowerCase();
        const second = (args[1] || '').toLowerCase();
        const auto = dashboard.settings.autoDarkMode === true;
        const theme = String(dashboard.settings.theme || 'dark');
        const isDark = !(theme.endsWith('-light') || theme === 'light');

        const autoRows = () => {
            const states = second === 'on' ? [true] : second === 'off' ? [false] : [true, false];
            return states.map((on) => ({
                ...this._markCurrentRow(on
                    ? t('commands.darkAutoOn', 'Follow the system, light by day and dark by night')
                    : t('commands.darkAutoOff', 'Keep the half I picked, whatever the system says'), auto === on),
                shortcut: ':DARK',
                type: 'command',
                stateId: `dark:auto:${on}`,
                action: () => this.setAutoDarkMode(dashboard, on),
            }));
        };

        const halfRow = (wantsDark) => ({
            ...this._markCurrentRow(wantsDark
                ? t('config.themeDark', 'Dark')
                : t('config.themeLight', 'Light'), isDark === wantsDark),
            shortcut: ':DARK',
            type: 'command',
            stateId: `dark:half:${wantsDark ? 'dark' : 'light'}`,
            action: () => this._applyThemeHalf(wantsDark),
        });

        if (first === 'auto' || first === 'system' || first === 'on' || first === 'off') {
            // `:dark on|off` answered the switch before this command had halves,
            // and a reader who learnt it should not find it doing something else.
            if (first === 'on' || first === 'off') {
                return [{
                    ...this._markCurrentRow(first === 'on'
                        ? t('commands.darkAutoOn', 'Follow the system, light by day and dark by night')
                        : t('commands.darkAutoOff', 'Keep the half I picked, whatever the system says'),
                    auto === (first === 'on')),
                    shortcut: ':DARK',
                    type: 'command',
                    stateId: `dark:auto:${first}`,
                    action: () => this.setAutoDarkMode(dashboard, first === 'on'),
                }];
            }
            return autoRows();
        }
        if (first === 'dark') return [halfRow(true)];
        if (first === 'light') return [halfRow(false)];
        if (first) return [];

        return [halfRow(true), halfRow(false), ...autoRows()];
    }

    /**
     * Switch to the other half of the theme you are on.
     *
     * The family's own pair, not the two legacy ids: a reader on Tarnished
     * Brass wants its light half, not "light". Through the config view's
     * quick-mode path, which knows about custom themes with only one half and
     * about the random-theme rotation.
     */
    _applyThemeHalf(wantsDark) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return null;
        const stateId = `dark:half:${wantsDark ? 'dark' : 'light'}`;
        if (dashboard.config?.setQuickMode) {
            void dashboard.config.setQuickMode(wantsDark ? 'dark' : 'light');
            return this._paletteRefresh(stateId);
        }
        const current = String(dashboard.settings.theme || 'dark');
        const swapped = window.ThemeUtils?.getPairedThemeVariant?.(current, wantsDark);
        const next = !swapped || swapped === current ? (wantsDark ? 'dark' : 'light') : swapped;
        void this.themeCommandHandler.applyTheme(next);
        return this._paletteRefresh(stateId);
    }

    handleTitleCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.showTitle !== false;
        const apply = (value) => this.setTitleVisibility(dashboard, value);
        return this._handleSimpleToggle(args, { shortcut: ':TITLE', prefix: 'title', enabled, apply });
    }

    handleAnimationsCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.animationsEnabled !== false;
        const apply = (value) => this.setAnimationsEnabled(dashboard, value);
        return this._handleSimpleToggle(args, { shortcut: ':ANIMATIONS', prefix: 'animations', enabled, apply });
    }

    handleLockLayoutCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.lockLayout === true;
        const apply = (value) => this.setLockLayout(dashboard, value);
        return this._handleSimpleToggle(args, { shortcut: ':LOCKLAYOUT', prefix: 'locklayout', enabled, apply });
    }

    handleKeyLegendCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.showGridKeyLegend === true;
        // toggleGridKeyLegend flips and announces; only call it when the asked state differs.
        const apply = (value) => {
            if (value !== enabled) void dashboard.toggleGridKeyLegend?.();
            return this._paletteRefresh(value ? 'legend:on' : 'legend:off');
        };
        return this._handleSimpleToggle(args, { shortcut: ':LEGEND', prefix: 'legend', enabled, apply });
    }

    // Usage heat is a view, not a setting: one row toggles it, `:heat on|off` is explicit.
    handleHeatCommand(args) {
        const heat = window.DashboardUsageHeat;
        if (!heat) return [];
        const arg = (args[0] || '').toLowerCase();
        const target = arg && 'on'.startsWith(arg) ? true : arg && 'off'.startsWith(arg) ? false : null;
        if (arg && target === null) return [];
        const next = target === null ? !heat.isOn() : target;
        return [{
            name: this._t(next ? 'commands.heatOn' : 'commands.heatOff', next ? 'Usage heat on' : 'Usage heat off'),
            shortcut: ':HEAT',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                heat.setOn(next);
                return { refresh: false };
            },
        }];
    }

    handleHyprModeCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.hyprMode === true;
        const apply = (value) => {
            dashboard.settings.hyprMode = value;
            window.hyprMode?.setEnabled?.(value);
            if (typeof dashboard.saveSettings === 'function') dashboard.saveSettings();
            return this._paletteRefresh(value ? 'hypr:on' : 'hypr:off');
        };
        return this._handleSimpleToggle(args, { shortcut: ':HYPR', prefix: 'hypr', enabled, apply });
    }

    // The theme browser, the same window Shift+A opens.
    handleStudioCommand() {
        const dashboard = window.dashboardInstance;
        if (!dashboard?.config?.openThemeBrowser) return [];
        return [{
            name: this._t('commands.studioLabel', 'Browse themes'),
            shortcut: ':STUDIO',
            type: 'command',
            action: () => this._runOverlayAction(() => { void dashboard.config.openThemeBrowser(); }),
        }];
    }

    // The page as a picture to share, private things hidden (dashboard-postcard.js).
    handlePostcardCommand() {
        const dashboard = window.dashboardInstance;
        if (!dashboard?.persistence?.openPostcard || !dashboard.isBookmarksView?.()) return [];
        return [{
            name: this._t('commands.postcardLabel', 'Share this page as an image'),
            shortcut: ':POSTCARD',
            type: 'command',
            action: () => this._runOverlayAction(() => { void dashboard.persistence.openPostcard(); }),
        }];
    }

    // The Bookmarks view on Unsorted, the same as Shift+U.
    handleUnsortedCommand() {
        const dashboard = window.dashboardInstance;
        if (!dashboard?.openUnsortedBookmarks) return [];
        return [{
            name: this._t('commands.unsortedLabel', 'Unsorted bookmarks'),
            shortcut: ':UNSORTED',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                void dashboard.openUnsortedBookmarks();
                return { navigate: true };
            },
        }];
    }

    // The news of the feeds you watch, the same window as Shift+N. With no feed
    // watched it points at where to start following one.
    handleNewsCommand() {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const watched = [...(dashboard.feedWatch?.byKey?.values?.() || [])].some((entry) => (entry?.feeds?.length || 0) > 0);
        if (watched && window.FeedWatchNews) {
            return [{
                name: this._t('commands.newsLabel', 'News of the feeds you watch'),
                shortcut: ':NEWS',
                type: 'command',
                action: () => this._runOverlayAction(() => { void window.FeedWatchNews.open({ source: 'button' }); }),
            }];
        }
        return [{
            name: this._t('commands.newsNone', 'No feed watched yet — open Watch feeds'),
            shortcut: ':NEWS',
            type: 'command',
            action: () => this._runOverlayAction(() => this._openConfigSection({ id: 'feed-watch' })),
        }];
    }

    // The tag cloud, the same window `/` opens.
    handleTagCloudCommand() {
        const cloud = window.DashboardTagCloud;
        if (!cloud?.isEligible?.()) return [];
        return [{
            name: this._t('commands.cloudLabel', 'Tag cloud'),
            shortcut: ':CLOUD',
            type: 'command',
            action: () => this._runOverlayAction(() => { cloud.openModal(); }),
        }];
    }

    handleShortcutTooltipsCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.showShortcutTooltips !== false;
        const apply = (value) => this.setShortcutTooltips(dashboard, value);
        return this._handleSimpleToggle(args, { shortcut: ':SHORTCUTS', prefix: 'shortcuts', enabled, apply });
    }

    handleStatusCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const enabled = dashboard.settings.showStatus !== false;
        const apply = (value) => this.setStatusVisibility(dashboard, value);
        return this._handleSimpleToggle(args, { shortcut: ':STATUS', prefix: 'status', enabled, apply });
    }

    /**
     * :monitor off — turn availability checking off for every bookmark at once.
     *
     * Deliberately not a symmetric on/off toggle like the other commands: there is
     * no sensible "monitor everything", since that would point the scheduler at
     * the whole collection. `:monitor on` therefore explains where to enable it
     * per bookmark rather than doing something drastic.
     */
    handleMonitorCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];
        const t = (key, fallback, params) => {
            const full = `dashboard.${key}`;
            let v = dashboard.language?.t?.(full);
            v = v && v !== full ? v : fallback;
            return params
                ? Object.entries(params).reduce((acc, [k, val]) => acc.replaceAll(`{${k}}`, String(val)), String(v))
                : v;
        };

        const health = dashboard.health;
        // The report is only read once something asks for it; until then the
        // bookmarks themselves say what is checked. Read as none, this said
        // nothing was monitored on every fresh page.
        const issues = Array.isArray(health?.report?.issues)
            ? health.report.issues
            : (dashboard.allBookmarks?.length ? dashboard.allBookmarks : dashboard.bookmarks || []);
        const monitored = issues.filter((i) => i?.monitor).length;
        const periodic = issues.filter((i) => i?.checkStatus && !i?.monitor).length;
        const total = monitored + periodic;

        const stateArg = (args[0] || '').toLowerCase();
        const rows = [];

        if (!stateArg || 'off'.startsWith(stateArg)) {
            rows.push(total > 0
                ? {
                    name: t('monitorCmdOff', 'off — stop checking all {total} bookmarks ({monitor} monitored)', { total, monitor: monitored }),
                    shortcut: ':MONITOR',
                    stateId: 'monitor:off',
                    type: 'command',
                    // Route through the health view so the confirmation, the
                    // refresh and the notification are identical to the button.
                    action: () => { void this._disableAllChecking(dashboard); },
                }
                : {
                    name: t('monitorCmdNone', 'off — no bookmarks have checking enabled'),
                    shortcut: ':MONITOR',
                    stateId: 'monitor:none',
                    type: 'command',
                    action: () => {},
                });
        }
        if (!stateArg || 'on'.startsWith(stateArg)) {
            // Counted the way the "unchecked" filter matches (never checked), so the
            // number in this row is the number of rows the view then shows.
            const unchecked = issues.filter((i) => !i?.lastChecked).length;
            rows.push({
                name: unchecked > 0
                    ? t('monitorCmdOn', 'on — review the {count} never-checked bookmarks in the Bookmarks view', { count: unchecked })
                    : t('monitorCmdOnNone', 'on — every bookmark has been checked at least once'),
                shortcut: ':MONITOR',
                stateId: 'monitor:on',
                type: 'command',
                // Still no "monitor everything": enabling in bulk is deliberately
                // bound to a filtered list, so this opens that list rather than
                // acting on the whole collection from a command line.
                action: unchecked > 0
                    ? () => { void this._openUncheckedInHealth(dashboard); }
                    : () => {},
            });
        }
        return rows;
    }

    /**
     * Opens the Bookmarks view on the bookmarks nothing checks, where Turn on
     * checking… offers the modes. The command stops there on purpose: the
     * modal confirms first and names its blast radius, and a command line is
     * the wrong place to skip that.
     */
    async _openUncheckedInHealth(dashboard) {
        await dashboard.config?.openViewFromTile?.('health', 'unchecked');
    }

    /** Health's own bulk disable (it confirms first). */
    async _disableAllChecking(dashboard) {
        // It counts from the report, and does nothing without one.
        if (!Array.isArray(dashboard.health?.report?.issues)) {
            try { await dashboard.health?.fetchReport?.(); } catch { /* it reports its own failure */ }
        }
        await dashboard.health?.disableAllChecking?.();
    }

    /** :telemetry on|off — privacy-friendly usage analytics (same setting as Config → General → Advanced → Privacy). */
    handleTelemetryCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        // DISABLE_TELEMETRY is an operator kill switch: the server refuses to turn
        // analytics back on, so offering an "on" row here would reload the page and
        // silently change nothing. Say why instead, matching the note in config.
        // The public demo counts itself; the setting is not the visitor's.
        const inDemo = window.DemoLock?.on === true;
        if (inDemo || document.querySelector('meta[name="nextdash-telemetry-locked"]')) {
            const t = (key, fallback) => {
                const v = dashboard.language?.t?.(`dashboard.${key}`);
                return v && v !== `dashboard.${key}` ? v : fallback;
            };
            const demoRow = () => {
                const v = dashboard.language?.t?.('demo.telemetryRow');
                return v && v !== 'demo.telemetryRow' ? v : 'off — not available in the demo';
            };
            // Only `name` is rendered in the palette, so the reason goes in it.
            return [{
                name: inDemo ? demoRow() : t('telemetryLockedRow', 'off — disabled for this server by DISABLE_TELEMETRY'),
                shortcut: ':TELEMETRY',
                stateId: 'telemetry:locked',
                type: 'command',
                action: () => {},
            }];
        }

        const enabled = dashboard.settings.analyticsOptIn === true;
        const apply = (value) => this.setUsageAnalytics(dashboard, value);
        return this._handleSimpleToggle(args, { shortcut: ':TELEMETRY', prefix: 'telemetry', enabled, apply });
    }

    _handleSimpleToggle(args, { shortcut, prefix, enabled, apply }) {
        const stateArg = (args[0] || '').toLowerCase();
        if (!stateArg) {
            return this._buildOnOffRows({ prefix, shortcut, enabled, apply });
        }
        if (stateArg === 'on' || 'on'.startsWith(stateArg)) {
            return [{
                name: `on (${enabled ? 'current' : this._stateOnOff(false)})`,
                shortcut,
                stateId: `${prefix}:on`,
                type: 'command',
                current: enabled,
                action: () => apply(true),
            }];
        }
        if (stateArg === 'off' || 'off'.startsWith(stateArg)) {
            return [{
                name: `off (${enabled ? this._stateOnOff(true) : 'current'})`,
                shortcut,
                stateId: `${prefix}:off`,
                type: 'command',
                current: !enabled,
                action: () => apply(false),
            }];
        }
        return [];
    }

    handleLangCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const query = (args[0] || '').toLowerCase();
        const current = String(dashboard.settings.language || 'en').toLowerCase();

        if (!query) {
            return this._LANG_OPTIONS.map((entry) => ({
                ...this._markCurrentRow(this._t(entry.labelKey, entry.fallback), entry.id === current),
                shortcut: ':LANG',
                stateId: `lang:${entry.id}`,
                completion: `:lang ${entry.id} `,
                type: 'command',
                action: () => this._applyLanguage(dashboard, entry.id),
            }));
        }

        const exact = this._LANG_OPTIONS.find((entry) => entry.id === query);
        if (exact) {
            return [{
                name: this._t(exact.labelKey, exact.fallback),
                shortcut: ':LANG',
                stateId: `lang:${exact.id}`,
                type: 'command',
                action: () => this._applyLanguage(dashboard, exact.id),
            }];
        }

        const matches = this._LANG_OPTIONS.filter((entry) => entry.id.startsWith(query));
        if (matches.length === 0) return [];

        return matches.map((entry) => ({
            ...this._markCurrentRow(this._t(entry.labelKey, entry.fallback), entry.id === current),
            shortcut: ':LANG',
            stateId: `lang:${entry.id}`,
            type: 'command',
            action: () => this._applyLanguage(dashboard, entry.id),
        }));
    }

    handleOpacityCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const query = (args[0] || '').toLowerCase();
        const current = Number(dashboard.settings.backgroundOpacity ?? 1);

        if (!query) {
            return this._OPACITY_PRESETS.map((value) => {
                const label = `${Math.round(value * 100)}%`;
                return {
                    ...this._markCurrentRow(label, Math.abs(value - current) < 0.001),
                    shortcut: ':OPACITY',
                    stateId: `opacity:${value}`,
                    completion: `:opacity ${Math.round(value * 100)} `,
                    type: 'command',
                    action: () => this.setBackgroundOpacity(dashboard, value),
                };
            });
        }

        const parsed = parseInt(query.replace('%', ''), 10);
        if (Number.isFinite(parsed) && parsed >= 65 && parsed <= 100) {
            const value = parsed / 100;
            return [{
                name: `${parsed}%`,
                shortcut: ':OPACITY',
                stateId: `opacity:${value}`,
                type: 'command',
                action: () => this.setBackgroundOpacity(dashboard, value),
            }];
        }

        return [];
    }

    handleCollectionsCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const collectionId = (args[0] || '').toLowerCase();
        const stateArg = (args[1] || '').toLowerCase();

        if (!collectionId) {
            return this._SMART_COLLECTIONS.map((entry) => {
                const enabled = this._smartCollectionEnabled(dashboard.settings, entry);
                const label = this._t(entry.labelKey, entry.fallback);
                return {
                    name: `${label} (${this._stateOnOff(enabled)})`,
                    shortcut: ':COLLECTIONS',
                    stateId: `collections:${entry.id}`,
                    type: 'command',
                    current: enabled,
                    action: () => this.setSmartCollectionVisibility(dashboard, entry, !enabled),
                };
            });
        }

        const entry = this._SMART_COLLECTIONS.find((item) => (
            item.id === collectionId || item.id.startsWith(collectionId)
        ));
        if (!entry) return [];

        const enabled = this._smartCollectionEnabled(dashboard.settings, entry);
        const label = this._t(entry.labelKey, entry.fallback);

        if (!stateArg) {
            return this._buildOnOffRows({
                prefix: `collections:${entry.id}`,
                shortcut: ':COLLECTIONS',
                enabled,
                apply: (value) => this.setSmartCollectionVisibility(dashboard, entry, value),
            }).map((row) => ({
                ...row,
                name: `${label} — ${row.name}`,
            }));
        }

        if (stateArg === 'on' || 'on'.startsWith(stateArg)) {
            return [{
                name: `${label} — on (${enabled ? 'current' : 'off'})`,
                shortcut: ':COLLECTIONS',
                stateId: `collections:${entry.id}:on`,
                type: 'command',
                current: enabled,
                action: () => this.setSmartCollectionVisibility(dashboard, entry, true),
            }];
        }
        if (stateArg === 'off' || 'off'.startsWith(stateArg)) {
            return [{
                name: `${label} — off (${enabled ? 'on' : 'current'})`,
                shortcut: ':COLLECTIONS',
                stateId: `collections:${entry.id}:off`,
                type: 'command',
                current: !enabled,
                action: () => this.setSmartCollectionVisibility(dashboard, entry, false),
            }];
        }

        return [];
    }

    handleBackupCommand(args, fullQuery) {
        return [{
            name: this._t('commands.backupLabel', 'Open config — backups'),
            shortcut: ':BACKUP',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                return this._openConfigSection({ id: 'backups', section: 'data-backups', tab: 'backups' });
                return { navigate: true };
            },
        }];
    }

    /**
     * :trash — the 30-day recycle bin, from the dashboard.
     *
     * Deleted bookmarks, pages and categories have been kept for 30 days for a
     * while, reachable only by mouse through Config → Data & backups → Trash.
     * There was no command, no shortcut and no cheat-sheet row, and "trash" was
     * not in the config-section list either, so even :config trash missed. The
     * manual's own line — "the undo in the toast is for the moment after; the
     * trash is for the next morning" — describes someone who is on the
     * dashboard when the next morning comes.
     */
    handleTrashCommand(args, fullQuery) {
        return [{
            name: this._t('commands.trashLabel', 'Open the trash — restore deleted items'),
            shortcut: ':TRASH',
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                // The hash the config router already understands, so this needs
                // no new target: section, then sub-tab.
                window.location.hash = '#config/data-backups/trash';
                return { navigate: true };
            },
        }];
    }

    handleMetadataCommand(args) {
        const sub = (args[0] || '').toLowerCase();

        if (!sub) {
            return [
                {
                    name: this._t('commands.metadataHealth', 'Open health — missing previews'),
                    shortcut: ':METADATA',
                    type: 'command',
                    action: () => {
                        this._closeCommandPalette();
                        window.location.href = this.buildHealthViewUrl({ filter: 'missing-preview' });
                        return { navigate: true };
                    },
                },
                {
                    name: this._t('commands.metadataConfig', 'Open config — bookmarks'),
                    shortcut: ':METADATA',
                    type: 'command',
                    action: () => {
                        this._closeCommandPalette();
                        return this._openConfigSection({ id: 'bookmarks' });
                        return { navigate: true };
                    },
                },
                {
                    name: '',
                    shortcut: ':METADATA',
                    completion: ':metadata health ',
                    type: 'command-completion',
                },
            ];
        }

        if (sub === 'health' || 'health'.startsWith(sub)) {
            if (sub !== 'health') {
                return [{ name: '', shortcut: ':METADATA', completion: ':metadata health ', type: 'command-completion' }];
            }
            return [{
                name: this._t('commands.metadataHealth', 'Open health — missing previews'),
                shortcut: ':METADATA',
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    window.location.href = this.buildHealthViewUrl({ filter: 'missing-preview' });
                    return { navigate: true };
                },
            }];
        }

        if (sub === 'config' || 'config'.startsWith(sub)) {
            if (sub !== 'config') {
                return [{ name: '', shortcut: ':METADATA', completion: ':metadata config ', type: 'command-completion' }];
            }
            return [{
                name: this._t('commands.metadataConfig', 'Open config — bookmarks'),
                shortcut: ':METADATA',
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    return this._openConfigSection({ id: 'bookmarks' });
                    return { navigate: true };
                },
            }];
        }

        return [];
    }

    handleFilterCommand(args) {
        const dashboard = window.dashboardInstance;
        if (!dashboard) return [];

        const query = args.join(' ').trim();
        const active = dashboard.normalizeTagFilters?.(dashboard._tagFilters) || dashboard._tagFilters || [];

        if (!query) {
            const rows = [];
            if (active.length > 0) {
                rows.push({
                    name: this._t('commands.filterClearActive', 'Clear tag filter — {tags}')
                        .replace('{tags}', active.map((tag) => `#${tag}`).join(', ')),
                    shortcut: ':FILTER',
                    stateId: 'filter:clear',
                    type: 'command',
                    action: () => {
                        this._closeCommandPalette();
                        dashboard.clearTagFilter?.();
                        return { refresh: false };
                    },
                });
            }
            rows.push({
                name: this._t('commands.filterClear', 'Clear tag filter'),
                shortcut: ':FILTER',
                completion: ':filter clear ',
                type: 'command-completion',
            });
            rows.push(...this._getTagNameCompletionRows('').map((row) => ({
                ...row,
                shortcut: ':FILTER',
                completion: row.completion.replace(':tag ', ':filter '),
            })));
            return rows;
        }

        if (query.toLowerCase() === 'clear') {
            return [{
                name: this._t('commands.filterClear', 'Clear tag filter'),
                shortcut: ':FILTER',
                stateId: 'filter:clear',
                type: 'command',
                action: () => {
                    this._closeCommandPalette();
                    dashboard.clearTagFilter?.();
                    return { refresh: false };
                },
            }];
        }

        const tag = this._normalizeTagQuery(query);
        if (!tag) return [];

        return [{
            name: this._t('commands.filterApply', 'Filter by #{tag}').replace('{tag}', tag),
            shortcut: ':FILTER',
            stateId: `filter:${tag}`,
            type: 'command',
            action: () => {
                this._closeCommandPalette();
                return dashboard.setTagFilters?.([tag]).then(() => ({ refresh: false }));
            },
        }];
    }

    handleExportCommand() {
        return [{
            name: this._t('commands.exportLabel', 'Download backup (.zip)'),
            shortcut: ':EXPORT',
            type: 'command',
            action: () => this._downloadBackup(),
        }, this._sharePageRow(':EXPORT')].filter(Boolean);
    }

    /**
     * Handle the :find command
     * Filters bookmark tiles on the current page; `:find clear` or another page ends it.
     * @param {Array} args - Arguments after 'find'
     * @returns {Array} Single action row or prompt
     */
    handleFindCommand(args) {
        const query = args.join(' ').trim();
        const t = (key, fb) => this.language ? (this.language.t(key) || fb) : fb;
        const dashboard = window.dashboardInstance;
        const activeFilter = String(dashboard?._findFilter || '').trim();

        if (!query) {
            const rows = [{
                name: t('dashboard.findCommandHint', 'Type text to highlight matching bookmarks on this page'),
                shortcut: ':FIND',
                type: 'command-completion',
                completion: ':find '
            }];
            if (activeFilter) {
                rows.unshift({
                    name: t('commands.findClearActive', 'Clear find filter — “{query}”').replace('{query}', activeFilter),
                    shortcut: ':FIND',
                    stateId: 'find:clear',
                    type: 'command',
                    action: () => {
                        document.dispatchEvent(new CustomEvent('nextdash:find', { detail: { query: '' } }));
                        return { stateId: 'find:clear' };
                    },
                });
            }
            rows.push({
                name: t('commands.findClear', 'Clear find filter'),
                shortcut: ':FIND',
                stateId: 'find:clear',
                type: 'command-completion',
                completion: ':find clear ',
            });
            return rows;
        }

        if (query.toLowerCase() === 'clear') {
            return [{
                name: t('commands.findClear', 'Clear find filter'),
                shortcut: ':FIND',
                stateId: 'find:clear',
                type: 'command',
                action: () => {
                    document.dispatchEvent(new CustomEvent('nextdash:find', { detail: { query: '' } }));
                    return { stateId: 'find:clear' };
                },
            }];
        }

        return [{
            name: `"${query}"`,
            shortcut: ':FIND',
            stateId: 'find',
            action: () => {
                document.dispatchEvent(new CustomEvent('nextdash:find', { detail: { query } }));
                return { stateId: 'find' };
            },
            type: 'command'
        }];
    }
}

/*
 * What each command does, by its name: the line under it in every list. A new
 * command gets one here (tests/command-about.spec.js asks for it).
 */
SearchCommandsComponent.COMMAND_ABOUT = {
    new: ['commands.aboutNew', 'Add a bookmark, with every field'],
    add: ['commands.aboutAdd', 'Add a bookmark quickly, on one line'],
    remove: ['commands.aboutRemove', 'Delete a bookmark'],
    note: ['commands.aboutNote', "Read or write a bookmark's note"],
    pin: ['commands.aboutPin', 'Pin a bookmark, for good or for a while'],
    unpin: ['commands.aboutUnpin', 'Unpin a bookmark'],
    remind: ['commands.aboutRemind', 'Set or clear a reminder on a bookmark'],
    related: ['commands.aboutRelated', 'Show the links that belong with a bookmark'],
    move: ['commands.aboutMove', 'Move a bookmark to another category or page'],
    edit: ['commands.aboutEdit', 'Edit a bookmark, or switch edit mode'],
    copy: ['commands.aboutCopy', "Copy a bookmark's address"],
    tag: ['commands.aboutTag', 'Browse tags, or add and remove one'],
    open: ['commands.aboutOpen', 'Open several bookmarks at once'],
    goto: ['commands.aboutGoto', 'Go to an address or a part of the app'],
    find: ['commands.aboutFind', 'Show only matching bookmarks on this page'],
    stale: ['commands.aboutStale', 'List bookmarks you have not opened in a while'],
    duplicates: ['commands.aboutDuplicates', 'List addresses you saved more than once'],
    checkup: ['commands.aboutCheckup', 'One guided round of tidying up'],
    archive: ['commands.aboutArchive', "Keep a local copy of a bookmark's page"],
    save: ['commands.aboutSave', 'Save this search to use again'],
    saved: ['commands.aboutSaved', 'Your saved searches'],
    history: ['commands.aboutHistory', 'What you searched for before'],
    sort: ['commands.aboutSort', 'Sort the bookmarks in a category'],
    page: ['commands.aboutPage', 'Switch to another page, or create one'],
    category: ['commands.aboutCategory', 'Jump to a category, or create one'],
    recent: ['commands.aboutRecent', 'Bookmarks you opened recently'],
    overview: ['commands.aboutOverview', 'All your pages side by side'],
    inbox: ['commands.aboutInbox', 'Links you saved to look at later'],
    unsorted: ['commands.aboutUnsorted', 'Kept bookmarks without a place on a page'],
    news: ['commands.aboutNews', 'News from the feeds you watch'],
    cloud: ['commands.aboutCloud', 'All your tags in one window'],
    filter: ['commands.aboutFilter', 'Show the bookmarks with a tag'],
    theme: ['commands.aboutTheme', 'Choose a color theme'],
    depth: ['commands.aboutDepth', 'How far categories stand off the page'],
    surface: ['commands.aboutSurface', 'What categories and widgets sit on'],
    widgetbg: ['commands.aboutWidgetbg', 'Give widgets a background, or none'],
    widgetopacity: ['commands.aboutWidgetopacity', 'How solid widgets are'],
    effects: ['commands.aboutEffects', "How strongly the theme's effects show"],
    contrast: ['commands.aboutContrast', 'How much text stands out'],
    backdrop: ['commands.aboutBackdrop', "The theme's drawing behind the page"],
    pattern: ['commands.aboutPattern', 'Dots, lines or a grid in the background'],
    harmonize: ['commands.aboutHarmonize', 'Color the icons to match the theme'],
    layout: ['commands.aboutLayout', 'Choose how the grid is laid out'],
    density: ['commands.aboutDensity', 'How close together the rows stand'],
    columns: ['commands.aboutColumns', 'How many columns the page has'],
    width: ['commands.aboutWidth', 'Spread a category over several columns'],
    fontsize: ['commands.aboutFontsize', 'Make text larger or smaller'],
    packed: ['commands.aboutPacked', 'Stack categories tightly, without gaps'],
    preview: ['commands.aboutPreview', 'The card you get when you hover a bookmark'],
    favicons: ['commands.aboutFavicons', 'Show website icons, or fetch them again'],
    rows: ['commands.aboutRows', 'How strongly the row you are on lights up'],
    title: ['commands.aboutTitle', 'Show or hide the dashboard title'],
    opacity: ['commands.aboutOpacity', 'How visible the background is'],
    animations: ['commands.aboutAnimations', 'Turn movement on or off'],
    status: ['commands.aboutStatus', 'Show whether sites are online'],
    dark: ['commands.aboutDark', 'Switch between light and dark'],
    lang: ['commands.aboutLang', 'Change the language'],
    buttons: ['commands.aboutButtons', 'Choose the action buttons you see'],
    actionbar: ['commands.aboutAction', 'Where the action bar stands, and when it hides'],
    action: ['commands.aboutAction', 'Where the action bar stands, and when it hides'],
    header: ['commands.aboutHeader', 'Choose what the header shows'],
    glow: ['commands.aboutGlow', 'How strongly things glow'],
    buttonstyle: ['commands.aboutButtonstyle', 'How the header buttons look'],
    switcher: ['commands.aboutSwitcher', 'How the page switcher looks'],
    maxtabs: ['commands.aboutMaxtabs', 'How many page tabs fit in the header'],
    maxactions: ['commands.aboutMaxactions', 'How many action buttons fit in the header'],
    clock: ['commands.aboutClock', 'Where the clock stands'],
    time: ['commands.aboutTime', '24-hour or 12-hour time'],
    unit: ['commands.aboutUnit', 'Weather in °C or °F'],
    weather: ['commands.aboutWeather', 'Choose the town for the weather'],
    spacing: ['commands.aboutSpacing', 'The space between categories'],
    columngap: ['commands.aboutColumngap', 'The space between columns'],
    margins: ['commands.aboutMargins', 'The space beside the page'],
    highlight: ['commands.aboutHighlight', 'How strongly the row you are on lights up'],
    items: ['commands.aboutItems', 'How many bookmarks a category shows'],
    collapse: ['commands.aboutCollapse', 'Start with categories folded or open'],
    empty: ['commands.aboutEmpty', 'Show or hide empty categories'],
    tags: ['commands.aboutTags', 'Show or hide tags on the rows'],
    shortcuts: ['commands.aboutShortcuts', 'Show the shortcut when you hover a header link'],
    locklayout: ['commands.aboutLocklayout', 'Stop things from being dragged by accident'],
    legend: ['commands.aboutLegend', 'Show or hide the keys under the page'],
    heat: ['commands.aboutHeat', 'Color bookmarks by how often you open them'],
    hypr: ['commands.aboutHypr', 'Turn Hypr mode on or off'],
    studio: ['commands.aboutStudio', 'Make your own look'],
    collections: ['commands.aboutCollections', 'Turn Today, Most used and the like on or off'],
    config: ['commands.aboutConfig', 'Open the settings'],
    backup: ['commands.aboutBackup', 'Open your backups'],
    trash: ['commands.aboutTrash', 'Bring back what you deleted'],
    export: ['commands.aboutExport', 'Download a backup of everything'],
    import: ['commands.aboutImport', 'Restore a backup, or add a page from a file'],
    share: ['commands.aboutShare', 'Save this page as a file for someone else'],
    postcard: ['commands.aboutPostcard', 'Share this page as an image'],
    tour: ['commands.aboutTour', 'Replay a guided tour'],
    metadata: ['commands.aboutMetadata', 'Bookmarks that have no preview yet'],
    health: ['commands.aboutHealth', 'Which bookmarks are broken or need a look'],
    docker: ['commands.aboutDocker', 'Show your containers'],
    service: ['commands.aboutService', 'Everything about one service in one window'],
    glances: ['commands.aboutGlances', 'How busy your server is'],
    monitor: ['commands.aboutMonitor', 'How many sites are checked, or stop checking'],
    reload: ['commands.aboutReload', 'Load the page again'],
    cheat: ['commands.aboutCheat', 'All keyboard shortcuts'],
    whatsnew: ['commands.aboutWhatsnew', 'What changed in the latest version'],
    digest: ['commands.aboutDigest', 'Your week in a short summary'],
    changes: ['commands.aboutChanges', 'A tour of what changed'],
    telemetry: ['commands.aboutTelemetry', 'Turn sharing usage figures on or off'],
    ask: ['commands.aboutAsk', 'Ask the assistant a question'],
};

// Export for use in other modules
window.SearchCommandsComponent = SearchCommandsComponent;