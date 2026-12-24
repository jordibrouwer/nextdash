// Search Component JavaScript
class SearchComponent {
    /**
     * A character typed into a query: printable ASCII, and any letter, digit
     * or accent. The gates were ASCII alone, so "Météo", "Zürich" or anything
     * in Chinese could not be typed at all.
     */
    static isTypedChar(ch) {
        return typeof ch === 'string' && /^[\x20-\x7E\p{L}\p{N}\p{M}]$/u.test(ch);
    }

    /**
     * The three reasons a fuzzy result can be on screen, strongest first.
     * `key` matches the label fuzzy-search.js puts on every result.
     */
    static FUZZY_GROUPS = [
        { id: 'search_strong', key: 'strong', labelKey: 'searchGroupStrong',
          fallback: 'Best matches', defaultExpanded: true },
        { id: 'search_contains', key: 'contains', labelKey: 'searchGroupContains',
          fallback: 'Contains “{query}”', defaultExpanded: false },
        { id: 'search_elsewhere', key: 'elsewhere', labelKey: 'searchGroupElsewhere',
          fallback: 'In tags, note or url', defaultExpanded: false },
    ];

    /** Rows an open group shows before it defers to a "N more" row. */
    static FUZZY_GROUP_CAP = 12;

    /** How many query-to-pick memories are kept before the weakest are dropped. */
    static MAX_SEARCH_PICKS = 200;

    /**
     * Match a timestamp against an age word used by `opened:` and `added:`.
     *
     * `never` is only meaningful for opened — a bookmark always has a created
     * date — but it costs nothing to accept for both and reads the same way.
     */
    static matchesAgeFilter(timestamp, word, field = 'added') {
        const ts = Number(timestamp || 0);
        const key = String(word || '').toLowerCase();
        if (key === 'never') return ts === 0;
        const range = SearchComponent.parseAgeRange(key);
        if (range) {
            // `opened:>90d` is "not opened in 90 days", as :stale and the Stale
            // collection read it, so a bookmark never opened is in it.
            // -opened:never takes those out again. A missing added date is
            // unknown, never old or new.
            if (ts === 0) return range.older && field === 'opened';
            const age = Date.now() - ts;
            return range.older ? age > range.ms : age < range.ms;
        }
        const windows = {
            today: 86400000,
            week: 7 * 86400000,
            month: 30 * 86400000,
            year: 365 * 86400000,
        };
        const span = windows[key];
        if (!span) return true;      // an unknown word filters nothing
        if (ts === 0) return false;
        return (Date.now() - ts) <= span;
    }

    /**
     * `<30d`, `>90d` (also `<=`, `>=`, and w, m and y for weeks, months of 30
     * days and years of 365): how long ago, as a range. `<` is newer than that,
     * `>` older. Null for anything else. The server reads the same words
     * (search_filters.go), so the MCP search answers alike.
     */
    static parseAgeRange(word) {
        const m = /^([<>])=?(\d{1,5})([dwmy]?)$/.exec(String(word || '').toLowerCase());
        if (!m) return null;
        const unit = { '': 1, d: 1, w: 7, m: 30, y: 365 }[m[3]];
        return { older: m[1] === '>', ms: Number(m[2]) * unit * 86400000 };
    }

    static isAgeFilterValue(word, field) {
        const value = String(word || '').toLowerCase();
        return SearchComponent.AGE_FILTER_VALUES.has(value)
            || (field === 'opened' && value === 'never')
            || SearchComponent.parseAgeRange(value) !== null;
    }

    /**
     * `host:github.com` and `site:github.com` are one filter: the bookmark's
     * host contains the value (so gist.github.com is in it), with any scheme,
     * path or leading www. typed along taken off. Same in search_filters.go.
     */
    static hostFilterValue(value) {
        let v = String(value || '').trim().toLowerCase().replace(/"/g, '');
        v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
        return v.replace(/^www\./, '');
    }

    static bookmarkHost(bookmark) {
        try {
            return new URL(String(bookmark?.url || '')).hostname.toLowerCase();
        } catch {
            return '';
        }
    }

    static STATUS_FILTER_VALUES = new Set([
        'online', 'offline', 'broken', 'ok', 'pinned', 'unpinned', 'checked', 'unchecked',
        // untagged is a first-class collection rule, a stats row and a config
        // filter, and was the one tidy-up question the search bar could not ask.
        // noted is its twin: a note is the thing you left to explain the link.
        'untagged', 'tagged', 'noted', 'unnoted',
        // watched answers "which of these am I following a feed of".
        'watched', 'unwatched',
    ]);

    /**
     * Every filter key the parser understands, in one place.
     *
     * The autocomplete used to carry its own hardcoded list of four, so
     * `opened:` and `added:` worked when typed in full but were invisible to the
     * hint panel and to the incomplete/complete-query checks — the latter
     * meaning `opened:week` never counted as a finished filter and autocomplete
     * kept firing over real results.
     */
    static FILTER_KEYS = ['category', 'status', 'page', 'tag', 'opened', 'added', 'host', 'site'];

    /** A category: filter anywhere in the query, negated or not. */
    static CATEGORY_FILTER = /(?:^|[\s/])-?category:/i;

    /** Keys that are another name for one above: `site:` is `host:`. */
    static FILTER_KEY_ALIASES = { site: 'host' };

    /** Age words shared by `opened:` and `added:` — see matchesAgeFilter. */
    static AGE_FILTER_VALUES = new Set(['today', 'week', 'month', 'year']);

    static TOP_TAG_FILTER_SUGGESTIONS = 20;

    constructor(bookmarksForSearch, currentBookmarks, allBookmarks, settings = {}, language = null, finders = [], pages = []) {
        this.bookmarks = bookmarksForSearch;
        this.currentBookmarks = currentBookmarks;
        this.allBookmarks = allBookmarks;
        this.settings = settings;
        this.language = language;
        this.finders = finders;
        this.pages = pages || [];
        this.currentPageId = settings.currentPage || 1;
        this.shortcuts = new Map();
        this.currentQuery = '';
        this.searchActive = false;
        // Web search (search-web.js): the section's state, and whether this
        // session asked the web (closeSearch keeps it out of the activity log).
        this._web = null;
        this._webSearchRanThisSession = false;
        this.searchMatches = [];
        this.selectedMatchIndex = 0;
        this.selectedChipIndex = 0;
        this.matchElements = []; // Store references to DOM elements for selection highlighting
        this.selectableMatches = []; // Parallel array of match data for keyboard-selectable items
        this.emptyStateExpandedGroups = new Set(); // Tracks expanded groups in empty search state
        this.searchGroupsShowAll = new Set();      // Fuzzy groups the user opened past their cap
        this.searchPicks = this.loadSearchPicks(); // Which result these keystrokes meant before
        this.resetLegacySearchPresetsOnce();
        this.searchHistory = this.loadSearchHistory();
        this.recentCommands = this.loadRecentCommands();
        this.savedSearches = this.loadSavedSearches();
        this.lastNonCommandQuery = '';
        this._debounceTimer = null;
        this._openBookmarkTimer = null;
        /** Armed only in "delay" shortcut mode; see _maybeAutoOpenShortcut. */
        this._shortcutOpenTimer = null;

        this.commandsComponent = new window.SearchCommandsComponent(this.language, this.currentBookmarks, this.allBookmarks, (newQuery) => {
            this.currentQuery = newQuery;
            this.updateSearch();
        });
        this.commandsComponent.getRecentCommands = () => this.recentCommands;
        // How often each command was run, kept on this device only.
        this.commandUses = this.loadCommandUses();
        this.commandsComponent.getMostUsedCommands = () => this.mostUsedCommands(5);

        /*
         * Built with the finders it was handed, not with an empty list.
         *
         * updateData() sets them, and on a fresh load nothing calls it: the
         * search stack is fetched by the key that opens it, so the component is
         * constructed after the dashboard's last render rather than before it.
         * The overlay therefore opened on a collection of finders it had never
         * been told about -- "No finders set up yet" with several configured,
         * and no shortcut to complete, so `?` plus a shortcut never gained its
         * space either. Both went away on the next render, which is why it
         * looked like it only happened straight after a reload.
         */
        this.findersComponent = new window.SearchFindersComponent(this.language, this.finders || [], this.settings);

        this.fuzzySearchComponent = new window.FuzzySearchComponent(this.bookmarks, (bookmark) => this.openBookmark(bookmark));
        this.fuzzySearchComponent.updatePicks(this.searchPicks);

        this.interleaveMode = settings.interleaveMode || false;

        this.init();
    }

    resetLegacySearchPresetsOnce() {
        const migrationKey = 'nextdashSearchPresetsClearedV1';
        try {
            if (localStorage.getItem(migrationKey) === 'true') {
                return;
            }
            localStorage.removeItem('dashboardSearchHistory');
            localStorage.removeItem('dashboardSavedSearches');
            localStorage.setItem(migrationKey, 'true');
        } catch (error) {
            // Ignore localStorage errors.
        }
    }

    init() {
        this.buildShortcutsMap();
        this.setupEventListeners();
        this.scrollLockToken = null;
        this.preventScrollHandler = null;
    }

    updateData(bookmarksForSearch, currentBookmarks, allBookmarks, settings, language = null, finders = [], pages = []) {
        this.bookmarks = bookmarksForSearch;
        this.currentBookmarks = currentBookmarks;
        this.allBookmarks = allBookmarks;
        this.settings = settings;
        this.language = language || this.language;
        this.finders = finders;
        this.pages = pages || this.pages || [];
        this.commandsComponent.setLanguage(this.language);
        this.commandsComponent.setBookmarks(this.currentBookmarks, this.allBookmarks);
        this.findersComponent.setLanguage(this.language);
        this.findersComponent.setFinders(this.finders);
        this.findersComponent.setSettings(this.settings);
        this.fuzzySearchComponent.updateBookmarks(this.bookmarks);
        this.interleaveMode = settings.interleaveMode || false;
        this.currentPageId = settings.currentPage || this.currentPageId || 1;
        this.savedSearches = this.loadSavedSearches();
        this.searchPicks = this.loadSearchPicks();
        this.fuzzySearchComponent.updatePicks(this.searchPicks);
        this.buildShortcutsMap();
    }

    _getPageName(pageId) {
        if (!pageId || !Array.isArray(this.pages)) return null;
        const page = this.pages.find(p => p.id === pageId);
        return page ? page.name : null;
    }

    buildShortcutsMap() {
        this.shortcuts.clear();

        if (!Array.isArray(this.bookmarks)) {
            this.bookmarks = [];
        }
        this.bookmarks.forEach(bookmark => {
            if (bookmark.shortcut && bookmark.shortcut.trim()) {
                this.shortcuts.set(bookmark.shortcut.toLowerCase(), bookmark);
            }
        });

        if (this.searchActive) {
            this.renderSearchMatches();
        }
    }

    setupEventListeners() {
        // Setup mobile input listener
        const mobileInput = document.getElementById('search-input-mobile');
        if (mobileInput) {
            mobileInput.addEventListener('input', (e) => {
                // Mid-composition the field holds an IME candidate. Rewriting
                // the value under it reset or doubled what was being typed on
                // a CJK or predictive keyboard; compositionend syncs instead.
                if (e.isComposing) return;
                if (e.inputType === 'insertFromPaste') this._pastedQuery = true;
                // The field holds what was typed after the mode key; the mode key
                // itself is the badge, and stays in currentQuery.
                const raw = e.target.value;
                const prefix = this._hiddenModePrefix();
                const inFinderMode = this.currentQuery.startsWith('!');
                const inGlobalMode = this.currentQuery.startsWith('@');
                // Past the space a finder query is search text, so it keeps
                // its case and its punctuation -- the same split the key
                // handler makes. Before the space it is a shortcut, which is
                // uppercased on screen and matched case-insensitively.
                const inFinderText = inFinderMode && this.currentQuery.slice(1).replace(/^ /, '').includes(' ');
                const shouts = (inFinderMode && !inFinderText) || inGlobalMode;
                const value = shouts ? raw.toUpperCase() : raw;
                // A ! is the finder prefix and never part of a finder's text.
                const allowedChar = (ch) => (inFinderMode && ch === '!' ? false : (shouts
                    ? /^[A-Z0-9: /#\.\-_]$/.test(ch)
                    : SearchComponent.isTypedChar(ch)));
                // The field's value is what was typed. A paste, a swipe-typed
                // word or an autocorrection inserts several characters at
                // once, and a selection deleted takes several away: only the
                // last character, or one removal, was taken before.
                const display = this._displayQuery();
                const before = shouts ? display.toUpperCase() : display;
                if (value.length > before.length && value.startsWith(before)) {
                    for (const ch of value.slice(before.length)) {
                        if (allowedChar(ch)) this.addToQuery(ch);
                    }
                } else if (value.length < before.length && before.startsWith(value)) {
                    for (let i = value.length; i < before.length; i += 1) this.removeLastChar();
                } else if (value !== before) {
                    // An edit in the middle, or a word replaced.
                    if (!value) {
                        while (this.currentQuery.length > prefix.length) this.removeLastChar();
                    } else {
                        this.currentQuery = prefix + [...value].filter(allowedChar).join('');
                        this._scheduleUpdateSearch();
                    }
                }
                // Keep input synced
                e.target.value = this._displayQuery();
            });

            mobileInput.addEventListener('compositionend', () => {
                mobileInput.dispatchEvent(new Event('input'));
            });

            mobileInput.addEventListener('keydown', (e) => {
                // Handled here, so it does not reach the document handler as
                // well: one Enter ran the match twice -- a completion filled
                // in and then ran, a toggle flipped and flipped back.
                // keyCode 229 too: Safari sends the Enter that ends a
                // composition with isComposing already false.
                if (e.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    // A chord is not "run the chosen action": fold the menu and
                    // let the key do what it does on the result itself.
                    if (this.rowActions && (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey)) {
                        this.closeRowActions();
                    }
                    this.selectCurrentMatch();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (this.rowActions) {
                        this.closeRowActions();
                    } else if (!this.isAppModalOpen()) {
                        this.closeSearch();
                    }
                }
            });
        }

        // Add keyboard event listener
        document.addEventListener('keydown', (e) => {
            if (this._isInboxSearchContext(e)) {
                return;
            }
            // A dialog opened over the palette (the :note editor, the cheat
            // sheet) owns its keys. Enter, the arrows, Tab and Escape reached
            // the palette behind it: a newline re-ran the row and wiped the
            // note, and Escape closed both.
            if (this.searchActive && (this.isAppModalOpen() || e.target?.closest?.('#app-modal'))) {
                return;
            }
            // The modal's Escape has already hidden it (its listener runs first
            // and prevents the default); that Escape was the dialog's.
            if (this.searchActive && e.key === 'Escape' && e.defaultPrevented) {
                return;
            }

            // Don't trigger shortcuts if user is typing in an input, except when search is active and it's a navigation key
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
                if (!this.searchActive || !['ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'Tab'].includes(e.key)) {
                    return;
                }
            }

            // Don't start shortcut search with shift-modified letters (Shift+M/D/T, etc.)
            if (!this.searchActive && e.shiftKey && e.key.length === 1 && /[a-z]/i.test(e.key)) {
                return;
            }

            // Physical key codes — belt-and-suspenders for the shift-modified
            // action shortcuts, on a layout where Shift+letter produces
            // something the check above does not recognise as a letter. Every
            // Shift+letter belongs to an action, so this asks about the family
            // rather than naming its members: the list it replaced still held
            // the four keys that existed when it was written and had silently
            // fallen behind the ones added since.
            // Not when the key typed a launcher character: on AZERTY "?" is
            // Shift plus the key at the US M, and was never let through.
            if (
                !this.searchActive
                && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
                && /^Key[A-Z]$/.test(e.code || '')
                && !(e.key.length === 1 && !/^\p{L}$/u.test(e.key))
            ) {
                return;
            }

            // Don't trigger shortcuts if any modifier key is pressed
            // This allows browser shortcuts like Ctrl+W, Ctrl+R, Ctrl+Q, etc.
            //
            // Ctrl/Cmd+Enter is the exception: the grid has always honoured it to
            // force a new tab whatever the open-in-new-tab setting says, and the
            // overlay — where most opens actually happen — swallowed it here, so
            // the chord never reached handleKeyPress at all.
            const forceNewTab = (e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'Enter'
                && (this.searchActive || this.currentQuery.length > 0);
            // Alt+Enter on a web result from a site you keep opens your own
            // bookmark (handleKeyPress); that one chord is let through too.
            const selected = this.searchActive ? this.selectableMatches[this.selectedMatchIndex] : null;
            const webBookmark = e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter'
                && selected?.type === 'web-result' && Boolean(selected.bookmark);
            // A command row that has an alternative: `:related` goes to the link's
            // place on Alt+Enter, where plain Enter opens it.
            const commandAlt = e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter'
                && selected?.type === 'command';
            if (!forceNewTab && !webBookmark && !commandAlt && (e.ctrlKey || e.altKey || e.metaKey)) {
                return;
            }

            this.handleKeyPress(e);
        });

        // Paste into the open panel. The panel is not a text field on a computer (the
        // keys are read one by one), so Cmd+V had nowhere to land and a copied cron line,
        // hash or subnet could not be put in to be explained. The text goes in as if typed:
        // one line, and only the characters typing would take. The mobile field handles its
        // own pastes.
        document.addEventListener('paste', (e) => {
            if (!this.searchActive) return;
            if (e.target?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
            const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
            const line = text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
            if (!line) return;
            e.preventDefault();
            // Pasted text is a search: a shortcut inside it does not open, nor
            // one the next keys complete.
            this._pastedQuery = true;
            for (const ch of line.slice(0, 500)) {
                if (SearchComponent.isTypedChar(ch)) this.addToQuery(ch);
            }
        });

        // Close search when clicking outside
        document.addEventListener('click', (e) => {
            const searchElement = document.getElementById('shortcut-search');
            const searchContainer = document.querySelector('.search-container');
            
            if (this.searchActive && searchElement && searchContainer) {
                // If clicked on the backdrop (not on the search container)
                if (e.target === searchElement) {
                    this.closeSearch();
                }
            }
        });

        // Add search button event listener
        const searchButton = document.getElementById('search-button');
        if (searchButton) {
            searchButton.addEventListener('click', () => {
                this.openSearchInterface();
            });
        }

        // Add finders button event listener
        const findersButton = document.getElementById('finders-button');
        if (findersButton) {
            findersButton.addEventListener('click', () => {
                this._openVia = 'button';
                this._openInMode('!');
            });
        }

        // Add commands button event listener
        const commandsButton = document.getElementById('commands-button');
        if (commandsButton) {
            commandsButton.addEventListener('click', () => {
                this._openVia = 'button';
                this._openInMode(':');
            });
        }

        // Mode tab click handlers
        // Escape does it too, but a line you typed into needs a way out you can
        // point at — on touch there is no Escape at all.
        document.getElementById('search-clear')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.closeSearch();
        });

        document.querySelectorAll('.search-mode-tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.stopPropagation();
                const mode = tab.dataset.mode;
                if (mode === 'keys') {
                    // A door rather than a mode: the sheet is documentation,
                    // and the panel stays where it was behind it.
                    window.dashboardInstance?.showKeyboardCheatSheet?.();
                    return;
                }
                this._openVia = 'tab';
                if (mode === 'command') {
                    this.currentQuery = ':';
                    this.commandsComponent.resetState();
                } else if (mode === 'finder') {
                    this.currentQuery = this.finderModeQuery();
                } else if (mode === 'tag') {
                    this.currentQuery = SearchComponent.TAG_MODE_QUERY;
                    this.commandsComponent.resetState();
                } else if (mode === 'recent') {
                    this.currentQuery = SearchComponent.RECENT_MODE_QUERY;
                    this.commandsComponent.resetState();
                } else if (mode === 'assistant') {
                    this.currentQuery = SearchComponent.ASSISTANT_MODE_QUERY;
                    this.commandsComponent.resetState();
                } else {
                    this.currentQuery = '';
                    this.commandsComponent.resetState();
                }
                this.updateSearch();
            });
        });

        document.addEventListener('theme-changed', () => {
            if (this.searchActive) {
                this.renderSearchMatches();
            }
        });
    }

    /**
     * The three keys that name a mode, and what each one opens as.
     *
     * Global search (@) is deliberately not among them: it is a scope rather
     * than a mode, has no pill in the switch, and reads as a variant of search
     * rather than as a fourth place to be.
     */
    static MODE_ENTRY = { '>': '', ':': ':', '!': '!', '/': 'tag:', '#': 'tag:', '*': '*', '=': '=' };

    static WEB_RECENT_KEY = 'nextdash.webSearchRecent';

    /*
     * The two modes that used to be buttons in the header.
     *
     * Both answer with a list of bookmarks, which is what this panel draws, so
     * folding them in costs nothing and takes two controls out of the bar. The
     * tag mode is the `tag:` filter that already existed, opened with nothing
     * typed after it; the recents mode is the one query the filter language has
     * no word for -- what you opened last.
     */
    static TAG_MODE_QUERY = 'tag:';

    static RECENT_MODE_QUERY = '*';

    /** How many of the last-opened bookmarks the recents mode lists. */
    static RECENT_MODE_LIMIT = 20;

    /** The assistant mode: `=` alone lists conversations, `=text` asks. */
    static ASSISTANT_MODE_QUERY = '=';

    /** How many conversations the bare `=` lists. */
    static ASSISTANT_MODE_LIMIT = 5;

    /**
     * True while the panel is open on a mode and nothing has been typed into
     * it yet.
     *
     * "Nothing typed" has to allow for what the mode itself put there: the ":"
     * that opens commands, and in finders the shortcut the entry completes for
     * you when only one finder is configured -- "?B " is still an empty finder
     * query, not a search for the letter B.
     */
    _isAtModeEntry() {
        const q = this.currentQuery;
        if (q === '' || q === ':' || q === '!' || q === '! ') return true;
        if (q === SearchComponent.TAG_MODE_QUERY || q === SearchComponent.RECENT_MODE_QUERY) return true;
        if (q === SearchComponent.ASSISTANT_MODE_QUERY) return true;
        return /^! ?[A-Za-z0-9]*\s?$/.test(q);
    }

    /**
     * What the tag mode lists: the bookmarks the expression selects, and in
     * front of them what could be typed next -- tags that complete the word
     * being typed, or AND and OR once a tag is done.
     */
    _tagModeMatches() {
        const parts = this._tagModeParts();
        this._tagPartsCache = { query: this.currentQuery, parts };
        return parts.bookmarks;
    }

    /** What could be typed next in tag mode, as the completions the Filters group shows. */
    _tagModeCompletions() {
        const cached = this._tagPartsCache;
        return (cached && cached.query === this.currentQuery ? cached.parts : this._tagModeParts()).completions;
    }

    /** Whether the Filters group shows its rows open in tag mode: not once a finished expression has bookmarks, or Enter would fill AND in instead of opening one. */
    _tagModeFiltersOpen() {
        const cached = this._tagPartsCache;
        const parts = cached && cached.query === this.currentQuery ? cached.parts : this._tagModeParts();
        return parts.open;
    }

    _tagModeParts() {
        const t = (key, fallback, vars = {}) => this.dashboardLabel(key, fallback, vars);
        const body = String(this.currentQuery).slice(SearchComponent.TAG_MODE_QUERY.length);
        const parsed = SearchComponent.parseTagExpression(body);
        const pool = this._collectFilterBookmarkPool();
        const out = [];
        const bookmarks = [];
        const lastToken = parsed.tokens[parsed.tokens.length - 1] || '';
        const spaced = body === '' || /\s$/.test(body);
        const lastIsOperator = SearchComponent.isTagOperator(lastToken);
        const lastIsFilter = parsed.other.includes(lastToken);
        const typing = !spaced && lastToken && !lastIsOperator && !lastIsFilter;
        const quote = (tag) => (/\s/.test(tag) ? `"${tag}"` : tag);
        const add = (completion, name) => out.push({ shortcut: '↳', name, completion, type: 'filter-completion' });

        if (typing) {
            const base = body.slice(0, body.length - lastToken.length);
            const prefix = lastToken.replace(/"/g, '').replace(/^#+/, '');
            this._getTagFilterSuggestions(pool, { prefix, limit: 12 })
                .forEach((tag) => add(`tag:${base}${quote(tag)} `, t('filterCompletionTag', 'Tag: {value}', { value: tag })));
        } else if (body === '' || lastIsOperator) {
            const glue = body === '' || spaced ? '' : ' ';
            this._getTagFilterSuggestions(pool, { limit: SearchComponent.TOP_TAG_FILTER_SUGGESTIONS })
                .forEach((tag) => add(`tag:${body}${glue}${quote(tag)} `, t('filterCompletionTag', 'Tag: {value}', { value: tag })));
        } else if (spaced && !lastIsFilter) {
            add(`tag:${body}AND `, t('filterCompletionAnd', '{op} — bookmarks that have both tags', { op: 'AND' }));
            add(`tag:${body}OR `, t('filterCompletionOr', '{op} — bookmarks that have either tag', { op: 'OR' }));
        }

        if (parsed.groups.length || parsed.not.length) {
            const filters = this._getActiveFilters(this.parseSearchFilters(parsed.other.join(' ')).filters);
            pool
                .filter((bookmark) => SearchComponent.matchesTagExpression(bookmark, parsed.groups, parsed.not)
                    && this.matchesAdvancedFilters(bookmark, filters))
                .forEach((bookmark) => bookmarks.push({ shortcut: bookmark.shortcut || 'FILTER', bookmark, type: 'bookmark' }));
        }
        // Open while a word is being typed that is not yet a whole tag, or when
        // nothing matches; closed once the expression finds bookmarks.
        const wholeTag = typing && pool.some((b) => (b.tags || []).some((tag) => String(tag).toLowerCase() === lastToken.replace(/"/g, '').replace(/^#+/, '').toLowerCase()));
        const open = !bookmarks.length || lastIsOperator || (typing && !wholeTag);
        return { completions: out, bookmarks, open };
    }

    /** The query a mode key opens its mode with. */
    _modeEntryQuery(key) {
        return key === '!' ? this.finderModeQuery() : (SearchComponent.MODE_ENTRY[key] ?? '');
    }

    /** Whether the query is in the assistant mode: it starts with `=`. */
    _isAssistantMode(query = this.currentQuery) {
        return String(query || '').startsWith(SearchComponent.ASSISTANT_MODE_QUERY);
    }

    /**
     * The rows of the assistant mode.
     *
     * Text after the `=` is a question and goes through the same command as
     * `:ask`, so the off and demo states and the panel hand-over are one piece
     * of code. A bare `=` lists the latest conversations, read once per entry
     * and drawn again when they arrive.
     */
    _assistantModeMatches() {
        // Not on a phone: the panel is made for a keyboard and a wide screen.
        if (window.MobileExperience?.isPhoneLayout?.()) return [];
        const cc = this.commandsComponent;
        const dash = window.dashboardInstance;
        const question = this.currentQuery.slice(1).trim();
        const asRow = (row) => ({ ...row, shortcut: '=' });
        const ready = !window.DemoLock?.on && dash?.settings?.aiEnabled === true;
        if (!ready || question) {
            return cc.handleAskCommand(question ? [question] : [], this.currentQuery).map(asRow);
        }
        const conversations = this._assistantConversations;
        if (!Array.isArray(conversations)) {
            this._loadAssistantConversations();
        } else if (conversations.length) {
            return conversations.slice(0, SearchComponent.ASSISTANT_MODE_LIMIT).map((c) => ({
                name: c.title || cc._t('commands.askUntitled', 'Untitled'),
                shortcut: '=',
                type: 'command',
                recent: true,
                lastOpened: c.updated,
                action: () => cc._runOverlayAction(() => window.AssistantPanel?.open?.({ conversationId: c.id })),
            }));
        }
        return [asRow({
            name: cc._t('commands.askMode', 'Ask the assistant'),
            type: 'command',
            action: () => cc._runOverlayAction(() => window.AssistantPanel?.open?.({})),
        })];
    }

    /** Fetch the conversation list once for this visit to the mode. */
    async _loadAssistantConversations() {
        if (this._assistantConversationsLoading) return;
        this._assistantConversationsLoading = true;
        let list = [];
        try {
            const fetcher = typeof window.nextDashFetch === 'function' ? window.nextDashFetch : fetch;
            const res = await fetcher('/api/ai/conversations', { cache: 'no-store' });
            const body = res.ok ? await res.json() : [];
            list = Array.isArray(body) ? body : [];
        } catch {
            list = [];
        }
        this._assistantConversationsLoading = false;
        this._assistantConversations = list;
        if (this.searchActive && this.currentQuery.trim() === SearchComponent.ASSISTANT_MODE_QUERY) {
            this.updateSearch();
        }
    }

    /** Whether the query is the recents mode rather than a search for "*". */
    _isRecentMode(query = this.currentQuery) {
        return query === SearchComponent.RECENT_MODE_QUERY;
    }

    /**
     * The bookmarks this reader opened last, newest first.
     *
     * Straight off the store rather than from the recents panel: both read the
     * same two fields, and going through the panel would mean opening it to
     * ask it a question.
     */
    _recentModeMatches() {
        const pool = Array.isArray(this.allBookmarks) && this.allBookmarks.length
            ? this.allBookmarks
            : (Array.isArray(this.bookmarks) ? this.bookmarks : []);
        return pool
            .filter((b) => Number(b?.lastOpened) > 0)
            .sort((a, b) => Number(b.lastOpened) - Number(a.lastOpened))
            .slice(0, SearchComponent.RECENT_MODE_LIMIT)
            .map((bookmark) => ({
                type: 'bookmark',
                bookmark,
                name: bookmark.name,
                shortcut: bookmark.shortcut || '',
                url: bookmark.url,
                /*
                 * The page, only when it is not the page you are standing on.
                 *
                 * Every row named its page, and on a dashboard where most of
                 * what you opened today lives on the page you are looking at
                 * that is the same word twenty times over. What is worth
                 * saying is the exception.
                 */
                meta: this._recentPageMeta(bookmark),
                lastOpened: Number(bookmark.lastOpened) || 0,
                recent: true,
            }));
    }

    /** How many of the recents are drawn as tiles rather than as rows. */
    static RECENT_TILE_COUNT = 4;

    /** The page a recent row names, or nothing when it is the current one. */
    _recentPageMeta(bookmark) {
        const name = this._getPageName(bookmark?.pageId) || null;
        if (!name) return null;
        const dash = window.dashboardInstance;
        const here = dash?.samePageId?.(bookmark.pageId, dash.currentPageId);
        return here ? null : name;
    }

    /**
     * The badge's word, in the reader's language when the key is there.
     *
     * `t()` answers with the key itself when it is missing, so `t(...) || '…'`
     * never reaches its fallback -- a key is a truthy string. The keys are
     * written in a translation round, and until then the badge has to read as
     * a word rather than as `search.unsortedBadge`.
     */
    _unsortedBadgeLabel() {
        const key = 'commands.unsortedBadge';
        const translated = this.language?.t?.(key);
        return translated && translated !== key ? translated : 'unsorted';
    }

    /**
     * True when this row stands for a bookmark kept in Unsorted.
     *
     * The page id when the match carries one, and the URL when it does not:
     * not every match type hands over the stored record -- a fuzzy hit can
     * arrive as a name and an address -- and a badge that only appears for
     * some of the ways of finding the same bookmark is worse than none.
     */
    _isUnsortedMatch(match) {
        const isUnsorted = window.UnsortedPage?.isUnsorted;
        if (typeof isUnsorted !== 'function') return false;
        if (isUnsorted(match?.bookmark) === true || isUnsorted(match) === true) {
            return true;
        }
        const url = String(match?.bookmark?.url || match?.url || '').trim();
        if (!url) return false;
        return (window.dashboardInstance?.unsortedBookmarks || [])
            .some((bookmark) => String(bookmark?.url || '').trim() === url);
    }

    /** The badge's word for a row that lives in the inbox. */
    _inboxBadgeLabel() {
        const key = 'commands.inboxBadge';
        const translated = this.language?.t?.(key);
        return translated && translated !== key ? translated : 'inbox';
    }

    /**
     * Links waiting in the inbox that match a name search, under their own
     * header.
     *
     * The inbox is not part of any bookmark pool -- a link captured an hour ago
     * is not on a page yet -- so a name search never saw it. Its own group, last,
     * because the pages you filed are what you usually mean. Snoozed items stay
     * out, as they do in the inbox's own list.
     */
    _inboxGroupRows(query) {
        const needle = String(query || '').trim().toLowerCase();
        const inbox = window.dashboardInstance?.inbox?.instance;
        if (!needle || !inbox || !Array.isArray(inbox.items)) return [];
        const hits = inbox.items.filter((item) => {
            if (!item?.url || (typeof inbox.isSnoozed === 'function' && inbox.isSnoozed(item))) return false;
            const haystack = [item.previewTitle, item.title, item.domain, item.url, item.note,
                ...(Array.isArray(item.tags) ? item.tags : [])]
                .filter(Boolean).join(' ').toLowerCase();
            return haystack.includes(needle);
        });
        if (!hits.length) return [];
        const id = 'search_inbox';
        const expanded = !this.emptyStateExpandedGroups.has(id);
        const rows = [{
            type: 'command-group-header',
            groupId: id,
            label: this.dashboardLabel('searchGroupInbox', 'In the inbox'),
            count: hits.length,
            expanded,
            _emptyStateGroup: id,
        }];
        if (!expanded) return rows;
        const items = hits.map((item) => ({
            type: 'bookmark',
            shortcut: '',
            inbox: true,
            bookmark: {
                name: item.previewTitle || item.title || item.domain || item.url,
                url: item.url,
                tags: Array.isArray(item.tags) ? item.tags : [],
                note: item.note || '',
            },
            query,
        }));
        return rows.concat(this._capGroup(items, id));
    }

    /**
     * When a bookmark was last opened, in as few characters as say it.
     *
     * A recents list without an axis is twenty names in a row: nothing says
     * whether the third one is from five minutes ago or from last week. Coarse
     * on purpose -- minutes, then hours, then the weekday, then the date --
     * because what is being answered is "roughly when", not "at what time".
     */
    _relativeWhen(timestamp) {
        const when = Number(timestamp) || 0;
        if (!when) return '';
        const now = Date.now();
        const seconds = Math.max(0, Math.round((now - when) / 1000));
        const t = (key, fallback) => {
            const value = this.language?.t?.(key);
            return value && value !== key ? value : fallback;
        };
        if (seconds < 60) return t('dashboard.recentJustNow', 'now');
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) return `${minutes}${t('dashboard.recentMinuteSuffix', 'm')}`;
        const hours = Math.round(minutes / 60);
        if (hours < 24) return `${hours}${t('dashboard.recentHourSuffix', 'h')}`;
        const date = new Date(when);
        const days = Math.round(hours / 24);
        const locale = document.documentElement.lang || undefined;
        // Inside the week the weekday reads faster than a date does; past it a
        // date is the only thing that still means something.
        if (days <= 6) return date.toLocaleDateString(locale, { weekday: 'short' });
        return date.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    }

    /**
     * True while the recents are drawn as tiles over a list.
     *
     * Only on the bare mode: the moment something is typed after the `*` the
     * list is a result set, and a result set has no "last four".
     */
    _recentTilesActive() {
        return this._isRecentMode()
            && this.searchMatches.length > SearchComponent.RECENT_TILE_COUNT;
    }

    /**
     * What finder mode looks like as a query, the moment you enter it.
     *
     * `?` on its own is a prompt for a shortcut letter, and everything typed
     * after it is read as that letter until a space arrives -- which is why a
     * space cannot simply be inserted here: an empty shortcut matches no
     * finder, so `? jordibrw.nl` searches for nothing at all.
     *
     * With exactly one finder configured there is no letter left to choose.
     * The prompt is asking a question with one possible answer, and the reader
     * who types their terms straight after the `?` is right to expect them to
     * land. So the one finder is picked here and the space it needs comes with
     * it. Two or more, and the question is real again: `?` lists them and
     * waits, as before.
     *
     * Called from all three ways in -- the `?` key, the toolbar button and the
     * mode tab -- rather than from each of them separately, so a fourth cannot
     * arrive without it.
     */
    finderModeQuery() {
        const finders = this.findersComponent?.finders;
        if (!Array.isArray(finders) || finders.length !== 1) {
            return '!';
        }
        const only = finders[0];
        return only?.shortcut ? `!${String(only.shortcut).toUpperCase()} ` : '!';
    }

    /** Open the panel on the list of what was opened last. */
    openInRecentMode() {
        this._openInMode(SearchComponent.RECENT_MODE_QUERY);
    }

    /** Open the panel on the tags, with nothing typed after the filter. */
    openInTagMode() {
        this._openInMode(SearchComponent.TAG_MODE_QUERY);
    }

    /**
     * Open the overlay directly in commands (`:`) or finders (`?`) mode.
     *
     * The prefix is set before the first updateSearch() so the open is tracked as
     * that mode — going through openSearchInterface() first would briefly run with
     * an empty query and report a plain search open as well.
     */
    _openInMode(prefix) {
        if (!this.searchActive) {
            this.searchMatches = [];
            this.selectedMatchIndex = 0;
        }
        this.commandsComponent.resetState();
        this.currentQuery = prefix === '!' ? this.finderModeQuery() : prefix;
        this._beginSearchSession();
        this.updateSearch();
        this.renderSearchMatches();
    }

    /**
     * Fire exactly one usage event for the overlay that opened: modal:search,
     * modal:commands, or modal:finders. The three are mutually exclusive, so each
     * counter reads directly without having to subtract the others.
     *
     * Every entry point — the `>`/`:`/`?` keys, the toolbar buttons, and the mode
     * tabs — funnels through updateSearch(), so tracking the mode *transition* here
     * covers them all once. Without the transition check each keystroke inside a
     * mode would fire another event; switching mode mid-session (`:` → `?`) counts
     * as a new open, and closeSearch() resets so reopening counts again.
     */
    _trackModeOpen() {
        const mode = this.currentQuery.startsWith(':')
            ? 'commands'
            : this.currentQuery.startsWith('!')
                ? 'finders'
                : this._isRecentMode()
                    ? 'recents'
                    : this.currentQuery === SearchComponent.TAG_MODE_QUERY
                        ? 'tags'
                        : 'search';
        // Taken before the early return: an opener that changed nothing must
        // not leave its word behind for the next, unrelated open.
        const via = this._openVia || 'key';
        this._openVia = null;
        if (mode === this._lastTrackedMode) return;
        this._lastTrackedMode = mode;
        // How commands and finders were reached -- a key, a toolbar button or
        // a mode tab -- is what says whether the buttons earn their place.
        window.nextdashTrack?.(`modal:${mode}`, mode === 'commands' || mode === 'finders' ? { via } : undefined);
    }

    getThemeIconStylingEntry() {
        if (window.ThemeIconStyling) {
            return window.ThemeIconStyling.getThemeIconStylingEntry(this.settings);
        }
        const currentTheme = document.documentElement.getAttribute('data-theme') || this.settings.theme || 'default';
        const map = this.settings?.themeIconStyling || {};
        const entry = map[currentTheme] || {};
        // Absent means on -- see normalizeEntry in theme-icon-styling.js.
        return {
            enabled: entry.enabled !== false,
            style: entry.style || 'muted',
            intensity: Number.isFinite(Number(entry.intensity)) ? Number(entry.intensity) : 0.5,
        };
    }

    _highlightQuery(text, query) {
        if (!query || !text) return this._escHtml(text || '');
        const lc = text.toLowerCase();
        const lcQ = query.toLowerCase();
        const idx = lc.indexOf(lcQ);
        if (idx === -1) return this._escHtml(text);
        return this._escHtml(text.slice(0, idx))
            + `<mark class="search-highlight">${this._escHtml(text.slice(idx, idx + query.length))}</mark>`
            + this._escHtml(text.slice(idx + query.length));
    }

    _escHtml(str) {
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    buildSearchBookmarkIconHtml(match) {
        if (this.settings?.showIcons === false || match?.type !== 'bookmark') {
            return '';
        }
        const iconName = (match?.bookmark?.icon || '').trim();
        if (!iconName || !/^[\w.\-]+$/.test(iconName)) {
            return '';
        }
        const entry = this.getThemeIconStylingEntry();
        const themedClass = entry.enabled ? ` icon-themed icon-themed--${entry.style || 'muted'}` : '';
        const intensityStyle = entry.enabled ? ` style="--icon-theme-intensity:${entry.intensity || 0.5};"` : '';
        return `<span class="search-match-favicon-slot${themedClass}"${intensityStyle}><img class="bookmark-icon" src="/data/icons/${iconName}" alt="" loading="lazy"></span>`;
    }

    isAppModalOpen() {
        return document.getElementById('app-modal')?.classList.contains('show') === true;
    }

    isChipMatch(match) {
        return match?.type === 'history-chips' || match?.type === 'command-chips';
    }

    applySelectedChipQuery(match) {
        const queries = match?.queries || [];
        if (!queries.length) return;
        const q = queries[this.selectedChipIndex] || queries[0];
        this.currentQuery = q;
        this.selectedChipIndex = 0;
        this.selectedMatchIndex = 0;
        this.updateSearch();
        this.updateSelectionHighlight();
    }

    _isInboxSearchTarget(el) {
        return el?.classList?.contains('inbox-search-input') || !!el?.closest?.('.inbox-search-input');
    }

    _isInboxSearchContext(e) {
        const target = e?.target;
        if (this._isInboxSearchTarget(target)) {
            return true;
        }
        return this._isInboxSearchTarget(document.activeElement);
    }

    _isInboxViewActive() {
        const dash = window.dashboardInstance;
        if (dash?.inbox?.triage?.isOpen?.()) {
            return true;
        }
        if (dash?.activeView === 'inbox') {
            return true;
        }
        return document.getElementById('dashboard-layout')?.classList.contains('inbox-layout') ?? false;
    }

    _isConfigViewActive() {
        const dash = window.dashboardInstance;
        // Closed, and only waiting on a settings save before the grid comes
        // back (closeConfigView): the keys are the dashboard's already.
        if (dash?._leavingConfig) {
            return false;
        }
        if (dash?.activeView === 'config' || dash?.activeView === 'library') {
            return true;
        }
        return document.getElementById('dashboard-layout')?.classList.contains('config-layout') ?? false;
    }

    /**
     * A full-container view (inbox, health, config) is on screen. Such a view
     * owns plain letter keys for its own shortcuts, so search must not swallow
     * them as type-to-search.
     */
    _isDashboardViewActive() {
        if (this._isInboxViewActive()) {
            return true;
        }
        if (this._isConfigViewActive()) {
            return true;
        }
        return false;
    }

    /** Whether this digit addresses a page that exists, on the view that has pages. */
    _digitNamesAPage(key) {
        const dash = window.dashboardInstance;
        if (!dash || this._isDashboardViewActive()) {
            return false;
        }
        const index = parseInt(key, 10) - 1;
        return Number.isInteger(index) && index >= 0 && index < (dash.pages?.length || 0);
    }

    _isInboxLauncherKey(e, key) {
        return key === '>'
            || key === ':'
            || key === '!'
            || e.key === '@'
            || e.key === '='
            || e.key === ','
            || e.key === '+'
            || e.key === '&'
            || e.key === '0'
            || (key >= '1' && key <= '9');
    }

    shouldDeferToDashboardOverlay() {
        const dash = window.dashboardInstance;
        if (document.body.classList.contains('bookmark-inline-edit-active')) {
            return true;
        }
        if (dash?.isInlineEditActive?.()) {
            return true;
        }
        if (dash?.isModalOpen?.()) {
            return true;
        }
        if (window.DashboardTagCloud?.modalOpen) {
            return true;
        }
        if (window.dashboardInstance?.uiHelpers?.isPageOverviewModalOpen?.()) {
            return true;
        }
        if (document.getElementById('omnibox-overlay')) {
            return true;
        }
        if (document.getElementById('move-popover') || document.getElementById('delete-popover') || document.getElementById('tag-popover')) {
            return true;
        }
        if (document.getElementById('date-popover')) {
            return true;
        }
        // The bookmark's right-click menu and its Pin submenu.
        if (document.getElementById('bookmark-context-menu') || document.getElementById('bookmark-pin-menu')) {
            return true;
        }
        return false;
    }

    handleKeyPress(e) {
        const key = e.key.toUpperCase();

        // Unfolded actions on a result own the arrows, Enter and Escape until
        // they are folded; anything else folds them and goes on as usual.
        if (this.rowActions && this.searchActive && this._handleRowActionKey(e, key)) {
            return;
        }

        // Handle special keys
        if (key === 'ESCAPE') {
            if (!this.isAppModalOpen()) {
                this.closeSearch();
            }
            return;
        }

        if (!this.searchActive && this._isInboxSearchContext(e)) {
            return;
        }

        // Search, commands and finders open from every view: the overlay is
        // how a reader gets anywhere, and a view is no reason to lose it. A
        // view that gives one of these keys a meaning of its own claims it in
        // its own handler first. Quick-add stays with the bookmark grid.
        if (!this.searchActive && window.dashboardInstance && !window.dashboardInstance.isBookmarksView()
                && !window.dashboardInstance._leavingConfig
                && e.key === '+') {
            return;
        }

        if (!this.searchActive && this._isDashboardViewActive() && !this._isInboxLauncherKey(e, key)) {
            if (e.key.length === 1 && /^[A-Za-z0-9]$/.test(e.key)) {
                return;
            }
        }

        if (!this.searchActive && this.shouldDeferToDashboardOverlay()) {
            return;
        }

        // Dashboard grid shortcuts use shift-modified letters; never open shortcut search for them.
        if (
            !this.searchActive
            && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
            && (((e.code === 'KeyM' || e.code === 'KeyD' || e.code === 'KeyT') && /^\p{L}$/u.test(e.key))
                || (key.length === 1 && /^[A-Z]$/.test(key)))
        ) {
            return;
        }

        if (!this.searchActive && key >= '1' && key <= '9' && window.dashboardInstance?.keyboardNavigation?.isGChordActive?.()) {
            return;
        }

        /*
         * A digit that names a page belongs to the page switcher.
         *
         * Both answer the same keystroke in the bubble phase on document, so
         * which one wins comes down to registration order — and the dashboard's
         * own handler stands down the moment this palette is open. Pressing 2
         * therefore threw the palette over the dashboard and did not switch the
         * page at all.
         *
         * Only on the bookmark view. On inbox, health and config a digit is a
         * launcher key with nothing else to mean, which is what the guard above
         * this one is about.
         */
        if (!this.searchActive && key >= '1' && key <= '9' && this._digitNamesAPage(key)) {
            return;
        }

        // Right on a bookmark result unfolds what can be done with it. Not on a
        // chip row or a web result, whose Right arrow already means something.
        if (key === 'ARROWRIGHT' && this.searchActive && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            const match = this.selectableMatches[this.selectedMatchIndex];
            // The recents tiles are a band whose Right arrow steps to the next tile.
            const inTileBand = this._recentTilesActive() && this.selectedMatchIndex < SearchComponent.RECENT_TILE_COUNT;
            if (!inTileBand && match?.type === 'bookmark' && match.bookmark && this.openRowActions(match)) {
                e.preventDefault();
                return;
            }
        }

        if ((key === 'ARROWLEFT' || key === 'ARROWRIGHT') && this.searchActive) {
            const match = this.selectableMatches[this.selectedMatchIndex];
            if (this.isChipMatch(match)) {
                e.preventDefault();
                const queries = match.queries || [];
                if (!queries.length) return;
                if (key === 'ARROWLEFT') {
                    this.selectedChipIndex = (this.selectedChipIndex - 1 + queries.length) % queries.length;
                } else {
                    this.selectedChipIndex = (this.selectedChipIndex + 1) % queries.length;
                }
                this.updateSelectionHighlight();
                return;
            }
        }

        // Alt+Enter on a web result from a site you already keep: open yours.
        if (key === 'ENTER' && this.searchActive && e.altKey && !e.shiftKey) {
            const selected = this.selectableMatches[this.selectedMatchIndex];
            if (selected?.type === 'web-result' && selected.bookmark) {
                e.preventDefault();
                this._activateWebMatch(selected, { alt: true });
                return;
            }
        }

        // Shift+Enter asks the web; nothing before this key does.
        if (key === 'ENTER' && this.searchActive && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
                && this._webSearchEnabled() && this._webQuery()) {
            e.preventDefault();
            // The Enter branch's housekeeping: a delayed shortcut open must not
            // fire mid-search, and a pending keystroke belongs to this query.
            this.cancelPendingShortcutOpen();
            this._flushSearchUpdate();
            void this.runWebSearch();
            return;
        }

        if (key === 'ENTER' && (this.searchActive || this.currentQuery.length > 0)) {
            e.preventDefault();
            this._flushSearchUpdate();
            this.selectCurrentMatch({ newTab: (e.ctrlKey || e.metaKey) && !e.altKey, alt: e.altKey && !e.ctrlKey && !e.metaKey });
            return;
        }
        
        if (key === 'ARROWUP' && this.searchActive) {
            e.preventDefault();
            this.navigateMatches(-1);
            window.SearchWeb?.syncPreview?.(this);
            return;
        }
        
        if (key === 'ARROWDOWN' && this.searchActive) {
            e.preventDefault();
            this.navigateMatches(1);
            window.SearchWeb?.syncPreview?.(this);
            return;
        }

        // Web results: Shift+←/→ walks the category tabs (Ctrl+arrows belong to
        // macOS), →/← open and close the preview of the selected result.
        // Only while the shown results are for the query in the panel: after
        // an edit the web has not been asked yet, and an arrow must not ask it.
        // The tabs also after a category failed (Brave's 429 on News): only
        // the mouse led back to Web.
        if ((key === 'ARROWLEFT' || key === 'ARROWRIGHT') && this.searchActive && this._web
                && this._web.status !== 'loading' && (e.shiftKey || this._web.status === 'done')
                && this._web.query === this._webQuery()
                && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const direction = key === 'ARROWRIGHT' ? 1 : -1;
            if (e.shiftKey) {
                e.preventDefault();
                this._stepWebCategory(direction);
                return;
            }
            const selected = this.selectableMatches[this.selectedMatchIndex];
            if (selected?.type === 'web-result' && window.SearchWeb) {
                e.preventDefault();
                if (direction > 0) window.SearchWeb.showPreview(this, selected);
                else window.SearchWeb.closePreview(this);
                return;
            }
        }

        // The tile band is a row, so it answers to the keys that walk a row.
        if ((key === 'ARROWLEFT' || key === 'ARROWRIGHT') && this.searchActive) {
            if (this.navigateRecentTiles(key === 'ARROWRIGHT' ? 1 : -1)) {
                e.preventDefault();
                return;
            }
        }

        /*
         * Tab walks the rail.
         *
         * It used to step down the list, which the arrows already do, and the
         * scope had no key of its own at all -- you either knew the prefix or
         * reached for the mouse. Shift+Tab walks it back.
         */
        if (key === 'TAB' && this.searchActive) {
            e.preventDefault();
            this.stepScope(e.shiftKey ? -1 : 1);
            return;
        }
        
        if (key === 'BACKSPACE' && this.searchActive) {
            e.preventDefault();
            this.removeLastChar();
            return;
        }

        /*
         * The mode keys switch mode while the panel is open and empty.
         *
         * One panel with three modes is only one panel if the keys that name
         * them keep working once you are inside it. They did not: ">" opened
         * into search and from there ":" and "?" switched, but from commands
         * or finders every mode key was typed into the query instead -- ":"
         * then "?" left ":?B ", and "?" then ">" left "?B >". The only ways
         * out were the mouse and Escape.
         *
         * Only while nothing has been typed yet. Past that the key is a
         * character, which is what makes ":new a:b" and a URL's own "?"
         * possible -- and switching mode under someone mid-sentence would
         * throw away what they had written.
         */
        /*
         * `!` is a door, not a mode.
         *
         * The rail lists it beside the kinds because that is where a reader
         * looks for it, and the key it prints has to work from inside the
         * panel as well -- it was swallowed as a character, so the one place
         * the key is advertised was the one place it did nothing. The sheet
         * opens over the panel; the panel keeps whatever was typed.
         */
        if (this.searchActive && e.key === '?' && this._isAtModeEntry()) {
            e.preventDefault();
            e.stopPropagation();
            window.dashboardInstance?.showKeyboardCheatSheet?.();
            return;
        }

        // A # starting a finder's search or a question to the assistant is text (a hashtag).
        const hashIsText = key === '#' && (this.currentQuery.startsWith('!') || this._isAssistantMode());
        if (this.searchActive && !hashIsText && Object.prototype.hasOwnProperty.call(SearchComponent.MODE_ENTRY, key) && this._isAtModeEntry()) {
            e.preventDefault();
            const next = this._modeEntryQuery(key);
            if (next !== this.currentQuery) {
                this.commandsComponent.resetState();
                this.currentQuery = next;
                this.selectedMatchIndex = 0;
                this.updateSearch();
            }
            return;
        }

        /*
         * Inside a question to the assistant, a printable character is text.
         * Same reason as the command branch below: a question holds "?", ":"
         * and "/" like any sentence.
         */
        if (this._isAssistantMode() && e.key.length === 1 && SearchComponent.isTypedChar(e.key)) {
            e.preventDefault();
            this.addToQuery(e.key);
            return;
        }

        /*
         * Inside a command, a printable character is text.
         *
         * Ahead of the launcher keys for the same reason the finder branch
         * below is: a command takes a URL, and a URL is made of the characters
         * that open modes. Typing ":new https://example.com/a?b=1" produced
         * "/:new https:/example.com/a?B b=1" -- the first slash was read as
         * the fuzzy-mode switch and moved to the front, the second was eaten,
         * and the "?" opened finders inside the command. The command branch
         * existed all along; it just sat below the launchers.
         */
        if (this.currentQuery.startsWith(':') && e.key.length === 1
                && SearchComponent.isTypedChar(e.key)) {
            e.preventDefault();
            this.addToQuery(e.key);
            return;
        }

        /*
         * Inside a finder's search text, a printable character is text.
         *
         * Ahead of the launcher keys below on purpose. `/`, `@` and `>` all
         * mean something at the start of a query, and all three turn up inside
         * an ordinary search -- a path, an address, a comparison. With this
         * branch below them, typing "a/b" into a finder moved the slash to the
         * front of the query and swallowed it, which is not a thing anyone can
         * be expected to work out.
         *
         * Only past the space: before it, every character is part of the
         * shortcut, and the launchers still have their say there.
         */
        if (this.currentQuery.startsWith('!') && this.currentQuery.slice(1).replace(/^ /, '').includes(' ')
                && e.key !== '!' && e.key.length === 1 && SearchComponent.isTypedChar(e.key)) {
            e.preventDefault();
            this.addToQuery(e.key);
            return;
        }

        // Handle > key to open normal search
        if (key === '>') {
            e.preventDefault();
            this._openedByChevron = true;
            this.openSearchInterface();
            return;
        }

        // Handle colon key — command launcher, or filter token in normal search (category:work)
        if (key === ':') {
            e.preventDefault();
            if (this.searchActive && this._isNormalSearchMode() && this.currentQuery.length > 0) {
                this.addToQuery(':');
                return;
            }
            const keyNav = window.dashboardInstance?.keyboardNavigation;
            const selected = keyNav && typeof keyNav.getSelectedBookmark === 'function'
                ? keyNav.getSelectedBookmark()
                : null;
            if (selected && selected.name) {
                this.commandsComponent.contextBookmark = selected;
            }
            this.addToQuery(':');
            return;
        }

        // # on the dashboard opens the palette on the tags, where #tag and tag
        // mean the same thing. Inside the palette it is a mode key at the entry
        // (handled above) and a character anywhere else.
        if (key === '#' && !this.searchActive) {
            const dash = window.dashboardInstance;
            if (dash && (!dash.isBookmarksView?.() || dash.config?.isActiveView?.())) return;
            e.preventDefault();
            this.openInTagMode();
            if (!this.searchActive) this.showSearch();
            return;
        }

        // / toggles dashboard tag cloud when enabled; config Tags tab uses / for its filter
        if (key === '/') {
            const dash = window.dashboardInstance;
            /*
             * `/` opens the tag cloud whether or not its button is on screen.
             *
             * It used to fall back to the panel's tag mode while the button was
             * switched off — because switching the button off used to switch the
             * whole feature off, leaving the key nothing to open. The button and
             * the feature are separate now (DashboardTagCloud.isButtonShownInSettings
             * against isFeatureAvailable), so the key reaches the cloud either
             * way and the check below hands it over. The panel's tag mode is
             * still there under its own prefix, typed inside the panel.
             */
            // Outside the bookmarks dashboard, / has nothing to filter -- and
            // without this the ineligible-tag-cloud fallback below would still
            // fall through to opening the search overlay from inside inbox or
            // health. Config keeps its own Tags-tab meaning for / on its own
            // input, unreached by this document-level listener, and the check
            // right after this one still covers it explicitly.
            if (!this.searchActive && dash && !dash.isBookmarksView()) {
                return;
            }
            if (!this.searchActive && dash?.config?.isActiveView?.()) {
                return;
            }
            if (!this.searchActive && dash && window.DashboardTagCloud?.isEligible?.()) {
                return;
            }
            // Not gated on interleaveMode. `/` is the mode switch in *both*
            // directions -- the setting flips what it switches to, not whether
            // it works -- and the "Press / to search names" hint is only ever
            // shown with the setting off. Returning here dropped the key the
            // overlay had just told the reader to press.
            e.preventDefault();
            // After a whole IPv4 address (or "mask "), / is the slash of a subnet,
            // 192.168.1.0/24, which search-tools.js answers. Everywhere else it
            // stays the mode switch below.
            if (this.searchActive && /^(?:\d{1,3}(?:\.\d{1,3}){3}|mask )$/i.test(this.currentQuery || '')) {
                this.addToQuery('/');
                return;
            }
            // The prefix leads the query: _hasModeSwitchPrefix reads the first
            // character, and the hint's own Enter action builds `/${query}`.
            // Appending would have put it where nothing reads it -- the key
            // would land in the box and still switch nothing.
            if (this.searchActive && this.currentQuery && !this._hasModeSwitchPrefix(this.currentQuery)) {
                this.currentQuery = `/${this.currentQuery}`;
                this.selectedMatchIndex = 0;
                this.updateSearch();
                this.updateSelectionHighlight();
                return;
            }
            this.addToQuery('/');
            return;
        }

        // Handle @ key to start global search
        if (e.key === '@') {
            e.preventDefault();
            this.addToQuery('@');
            return;
        }

        // Handle = key to start the assistant
        //
        // From the dashboard, like ":" and "?" open their modes. Once the bar is
        // open it is a mode key at the entry point (handled above) and text
        // anywhere else, so a "=" in a query stays a character.
        if (e.key === '=' && !this.searchActive) {
            e.preventDefault();
            this.addToQuery('=');
            return;
        }

        // Handle ? key to start finders
        //
        // Only to *start* them. Pressed again while the finder line is already
        // open it appended a second "?", and from there everything went wrong
        // at once: the guard that swallows a lone space reads what follows the
        // first "?", which was now "?" rather than empty, so spaces started
        // landing in the query -- and the whole thing, stray "?" included, was
        // searched for literally. Typing "jordibrw.nl" looked for
        // "??JORDIBRW.NL". You are already in finders; the key has nothing left
        // to do, so it does nothing.
        if (key === '!') {
            e.preventDefault();
            if (!this.currentQuery.startsWith('!')) {
                this.addToQuery('!');
                // Still through addToQuery for the `?` itself: it starts the
                // search session, resets the command state and arms the
                // shortcut open. Only the prompt it leaves behind is replaced,
                // and only when there is one finder to replace it with -- the
                // trailing space cannot be typed, because the guard in
                // addToQuery swallows a lone space after `?` (an empty
                // shortcut matches no finder).
                const entry = this.finderModeQuery();
                if (this.currentQuery.endsWith('!')) {
                    this.currentQuery = `${this.currentQuery.slice(0, -1)}${entry}`;
                    this._scheduleUpdateSearch();
                }
            }
            return;
        }

        // , opens the config view (the page overview is Shift+P). Guarded on !searchActive like the 0
        // shortcut below: these three sit above the printable-character branches,
        // so without the guard they were unreachable as characters -- ",", "+"
        // and "&" simply could not be typed into a search, a filter or a
        // ":new https://…?a=1&b=2" command.
        if (e.key === ',' && !this.searchActive) {
            e.preventDefault();
            const dash = window.dashboardInstance;
            if (dash?.config?.openConfigView) void dash.config.openConfigView();
            else window.location.href = '/config';
            return;
        }

        // + opens the full new-bookmark modal
        if (e.key === '+' && !this.searchActive) {
            e.preventDefault();
            window.dashboardInstance?.quickAddWidget?.toggle?.();
            return;
        }

        // & opens the quick-add omnibox
        if (e.key === '&' && !this.searchActive) {
            e.preventDefault();
            window.dashboardInstance?.showOmnibox?.();
            return;
        }

        // 0 is page 0 (dashboard-setup.js); it never feeds into search.
        if (e.key === '0' && !this.searchActive) {
            return;
        }

        // Handle space key for commands, finders, global search, and normal-search filters
        if (key === ' ' && (
            this.currentQuery.startsWith(':')
            || this.currentQuery.startsWith('!')
            || this.currentQuery.startsWith('@')
            || (this.searchActive && this._isNormalSearchMode())
        )) {
            e.preventDefault();
            this.addToQuery(' ');
            return;
        }

        // In global-search mode allow all printable characters
        if (this.currentQuery.startsWith('@') && e.key.length === 1) {
            e.preventDefault();
            this.addToQuery(e.key);
            return;
        }

        // Normal search: allow filter syntax (category:work) alongside shortcuts
        if (this.searchActive && this._isNormalSearchMode()) {
            if (e.key.length === 1 && SearchComponent.isTypedChar(e.key)) {
                e.preventDefault();
                this.addToQuery(e.key);
                return;
            }
        }

        /*
         * Which characters may start a query, and which may join one.
         *
         * A digit never starts one. 0-9 belong to the pages: 1-9 switch to the
         * page they number and 0 opens page 0 (Glances), and the ones with no page
         * behind them stay reserved rather than falling through to this palette
         * -- a key that switches pages on one install and opens a search box on
         * the next is a key you cannot learn. They are still typed *into* a
         * query once it is open, which is what the first branch is for.
         */
        if (this.searchActive) {
            if (!/^[A-Z0-9\-\._]$/.test(key)) {
                return;
            }
        } else {
            if (this.interleaveMode) {
                if (!/^[A-Z/\-]$/.test(key)) {
                    return;
                }
            } else {
                if (!/^[A-Z:/\-]$/.test(key)) {
                    return;
                }
            }
        }

        e.preventDefault();
        // The first letter goes in as typed. `key` is the upper-case reading the
        // checks above want, and appended as is it made every search open on a
        // capital -- "Immich" -- while the letters after it stayed as typed.
        if (this.currentQuery === '' && /^[A-Z]$/.test(key) && e.key.length === 1) {
            this.addToQuery(e.key);
            return;
        }
        this.addToQuery(key);
    }

    addToQuery(key) {
        // A space with nothing after the "?" yet has no shortcut to complete --
        // the trim below reduces to "", which no finder is ever keyed on, so
        // the space landing in the query anyway was never intentional. It left
        // "? " on screen, and everything typed next was read as literal text
        // after that space rather than as the shortcut letter it was meant to
        // be -- "?" then Space then "jordi" searched for "? jordi" and always
        // found nothing.
        if (key === ' ' && this.currentQuery.startsWith('!') && !this.currentQuery.slice(1).trim()) {
            return;
        }
        // The ! opens finders and is not part of a shortcut or a search term.
        if (key === '!' && this.currentQuery.startsWith('!')) {
            return;
        }
        this.currentQuery += key;

        // A query exists, so search is active -- say so now rather than after the
        // debounce.
        //
        // The flag was set by showSearch(), which runs from updateSearch(), which
        // is debounced. Typing therefore left `isActive()` false for the first
        // characters while the query was already collecting them, and every guard
        // that reads it -- the grid's c/g/j/k/t, the `,` `+` `&` `0` launchers,
        // the tag cloud -- let a key through that belonged to the query.
        // `:buttons cheatsheet` was the visible case: the `c` opened "add a
        // category" instead of reaching the palette, so no command taking an
        // argument that contains one of those letters could be typed at all.
        //
        // Only the flag and its bookkeeping: the overlay still appears when the
        // debounce fires, so what is on screen is unchanged.
        this._beginSearchSession();

        // Auto-convert to finder mode if space is pressed after a finder shortcut
        if (key === ' ' && this.settings.includeFindersInSearch) {
            const trimmed = this.currentQuery.trim();
            if (this.findersComponent.shortcuts.has(trimmed.toLowerCase())) {
                this.currentQuery = `!${trimmed.toUpperCase()} `;
            }
        } else if (key !== ' ' && this.currentQuery.startsWith('!')) {
            this.currentQuery = this.findersComponent.completeShortcutWithSpace(this.currentQuery);
        }

        this.commandsComponent.resetState();

        // What typing does with a shortcut is a setting: Enter opens (the
        // default), a short pause opens, or the match opens on the spot. See
        // _maybeAutoOpenShortcut.
        // An instant open has closed the search; a search update scheduled
        // after it reopened the overlay on its empty state 50 ms later.
        if (this._maybeAutoOpenShortcut()) return;
        this._scheduleUpdateSearch();
    }

    /** Milliseconds of quiet before "delay" mode opens an exact shortcut. */
    static SHORTCUT_OPEN_DELAY_MS = 400;

    /** instant | delay | enter — an unknown or absent value reads as instant. */
    shortcutOpenMode() {
        const mode = String(this.settings?.shortcutOpenMode || '').toLowerCase();
        return (mode === 'delay' || mode === 'enter') ? mode : 'instant';
    }

    cancelPendingShortcutOpen() {
        if (this._shortcutOpenTimer) {
            clearTimeout(this._shortcutOpenTimer);
            this._shortcutOpenTimer = null;
        }
    }

    /**
     * The bookmark a bare query names outright, or null.
     *
     * Both guards are the ones the original had. A longer shortcut sharing the
     * prefix means the typing may not be finished — "gh" cannot open while
     * "ghi" exists — and a finder sharing it would be shadowed by a bookmark
     * that opened first.
     */
    exactShortcutMatch() {
        const query = this._stripModeSwitchPrefix(this.currentQuery);
        const switched = this._hasModeSwitchPrefix(this.currentQuery);
        const isShortcutMode = (switched && this.interleaveMode) || (!switched && !this.interleaveMode);
        if (!isShortcutMode || !query) return null;

        const key = query.toLowerCase();
        const match = this.shortcuts.get(key);
        if (!match) return null;

        const hasLongerMatch = Array.from(this.shortcuts.keys())
            .some((shortcut) => shortcut !== key && shortcut.startsWith(key));
        if (hasLongerMatch) return null;

        const hasFinder = this.settings.includeFindersInSearch && (
            this.findersComponent.shortcuts.has(key)
            || Array.from(this.findersComponent.shortcuts.keys()).some((f) => f.startsWith(key))
        );
        if (hasFinder) return null;

        return match;
    }

    /**
     * Open on typing alone, in the two modes that ask for it.
     *
     * Instant is what the dashboard did before v1.2.0, and what it costs is
     * measurable: on an install with 200 shortcuts, eight of thirteen ordinary
     * search words were swallowed mid-word, because a shortcut fired the moment
     * the query matched it and nothing longer shared its letters — "invoice"
     * opened something at "in" and left "voice" behind. Which of your words
     * survive depends on which other bookmarks you own, and changes every time
     * you add one.
     *
     * Delay is the middle: the same open, held back until you stop typing, so a
     * word that carries on past the shortcut keeps going. It cannot rescue a
     * word typed slowly enough to fall through the pause.
     *
     * Enter was the default this paragraph was written for, and it is not any
     * more: ccba3576 put instant back, and migrateShortcutOpenModeDefaultInstant
     * moves installs sitting on "enter" or on nothing over to it once. Speed
     * won, and the swallowed word is the price — `delay` is the middle for
     * anyone who would rather not pay it.
     */
    _maybeAutoOpenShortcut() {
        this.cancelPendingShortcutOpen();
        // A phone types a word into a visible field: a shortcut firing at "gi"
        // on the way to "github" carried the reader off to another page. Opening
        // there is a tap on a row or the Enter of the keyboard.
        if (window.MobileExperience?.isPhoneLayout?.()) return;
        const mode = this.shortcutOpenMode();
        if (mode === 'enter') return;
        if (this._holdShortcuts || this._pastedQuery) return;

        const match = this.exactShortcutMatch();
        if (!match) return;

        if (mode === 'instant') {
            // Typing a shortcut and having it open is not a search, even though
            // it runs through the same query box. This used to fall through to
            // openBookmark's 'search' default and report every shortcut open
            // as a search pick.
            window.nextdashRecordKey?.(match.shortcut);
            this.openBookmark(match, { source: 'shortcut', method: 'keyboard-shortcut' });
            this.resetQuery();
            return true;
        }

        const query = this.currentQuery;
        this._shortcutOpenTimer = setTimeout(() => {
            this._shortcutOpenTimer = null;
            // The query has to be the one the timer was armed for: another key,
            // a backspace or a closed panel all mean this is no longer what the
            // user is asking for.
            if (!this.searchActive || this.currentQuery !== query || this._holdShortcuts) return;
            const stillMatching = this.exactShortcutMatch();
            if (!stillMatching) return;
            window.nextdashRecordKey?.(stillMatching.shortcut);
            this.openBookmark(stillMatching, { source: 'shortcut', method: 'keyboard-shortcut' });
            this.resetQuery();
        }, SearchComponent.SHORTCUT_OPEN_DELAY_MS);
    }

    _scheduleUpdateSearch() {
        if (this._debounceTimer) clearTimeout(this._debounceTimer);
        this._debounceTimer = setTimeout(() => {
            this._debounceTimer = null;
            this.updateSearch();
        }, 50);
    }

    _flushSearchUpdate() {
        if (!this._debounceTimer) {
            return;
        }
        clearTimeout(this._debounceTimer);
        this._debounceTimer = null;
        this.updateSearch();
    }

    _activateMatchAt(index, options = {}) {
        if (index < 0 || index >= this.selectableMatches.length) {
            return;
        }
        this.selectedMatchIndex = index;
        this.selectCurrentMatch(options);
    }

    _bindMatchKeyboardActivate(element, index) {
        element.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') {
                return;
            }
            // Space belongs to the query while one is being typed.
            //
            // The highlighted row takes focus, and a focused row is a button, so
            // Space ran the command instead of separating two words: `:buttons`
            // then a space applied the first row rather than letting the reader
            // reach `:buttons cheatsheet`. Every command that takes an argument
            // was unreachable by typing -- the same for a finder query (`?g some
            // phrase`) and a filter (`tag: two words`). Enter still activates,
            // which is the deliberate way in and the one the rest of the view
            // documents.
            if (e.key === ' ' && this._queryTakesSpace()) {
                return;
            }
            // Shift+Enter is the web's key whichever row has focus: left to
            // the document handler, or it opened the focused bookmark.
            if (e.key === 'Enter' && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
                    && this.searchActive && this._webSearchEnabled() && this._webQuery()) {
                return;
            }
            // Alt+Enter on a web result you keep opens your bookmark: also the
            // document handler's, or the focused row opened the web page.
            if (e.key === 'Enter' && e.altKey && !e.shiftKey && this.searchActive) {
                const match = this.selectableMatches[index];
                if (match?.type === 'web-result' && match.bookmark) return;
            }
            e.preventDefault();
            e.stopPropagation();
            // A keystroke still waiting for its update changes which row this
            // is: Enter right after the last letter must act on that query.
            if (e.key === 'Enter') this._flushSearchUpdate();
            // Ctrl/Cmd+Enter forces a new tab, as on the grid. The focused row
            // takes Enter before the document handler that honoured it, so
            // the chord opened in the same tab.
            this._activateMatchAt(index, {
                newTab: e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey,
                alt: e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey,
            });
        });
    }

    /**
     * Whether a space typed now is text rather than an activation.
     *
     * Command, finder and global modes are all "type an argument" modes, and a
     * normal search takes spaces too — a title is words. The exception is an
     * empty query, where there is nothing being typed and Space on a focused row
     * can only have meant "open this".
     */
    _queryTakesSpace() {
        return this.searchActive && this.currentQuery.length > 0;
    }

    /**
     * Say so when the shortcut search missed but a name search would not.
     *
     * With *Switch Search Mode* off — the default — a bare query looks for a
     * bookmark shortcut. Type a bookmark's name and there is usually no
     * shortcut by that name, so the overlay reports nothing while the bookmark
     * is sitting on the page behind it. The search knew: it looked in one of
     * its two places. This adds the other answer as one row, and names the key
     * that gets there, so the reader learns the prefix at the moment it would
     * have helped rather than in a settings panel months earlier.
     *
     * Only when there is something to point at. With no name match either,
     * "nothing found" is the honest answer and another row is noise.
     */
    _appendModeHintIfShortcutSearchMissed(searchQuery, filters) {
        if (!searchQuery || this.searchMatches.length > 0) {
            return;
        }
        const fuzzy = (this.fuzzySearchComponent?.handleFuzzy?.(searchQuery, this.bookmarks) || [])
            .filter((match) => this.matchesAdvancedFilters(match.bookmark, filters));
        if (fuzzy.length === 0) {
            return;
        }
        const count = fuzzy.length;
        const dash = window.dashboardInstance;
        // Singular and plural are separate strings rather than one with a
        // count: "1 bookmarks" is the sort of thing four locales would each
        // have to work around.
        const noun = count === 1
            ? dash?.formatDashboardLabel?.('searchModeHintOne', {}, '1 bookmark')
            : dash?.formatDashboardLabel?.('searchModeHintMany', { count }, `${count} bookmarks`);
        const label = dash?.formatDashboardLabel?.(
            'searchModeHint',
            { query: searchQuery, count: noun },
            `No shortcut "${searchQuery}" — ${noun} by that name. Press / to search names.`,
        );
        this.searchMatches.push({
            type: 'mode-hint',
            label,
            count,
            query: searchQuery,
        });
    }

    /**
     * Does this query carry the mode-switch prefix?
     *
     * `/` is it, and the only one. A second spelling was tried and taken back
     * out: `;` already opens the inline editor on the grid, and a key that
     * means one thing on the page and another in the overlay is the very
     * confusion the second key was meant to spare people.
     *
     * The helper stays even though it now tests one character, because four
     * call sites ask this question and a fifth had drifted into asking it
     * differently.
     */
    _hasModeSwitchPrefix(query) {
        return String(query || '').startsWith('/');
    }

    /** The query with its mode-switch prefix removed, if it had one. */
    _stripModeSwitchPrefix(query) {
        const text = String(query || '');
        return this._hasModeSwitchPrefix(text) ? text.slice(1) : text;
    }

    /** The page on screen. settings.currentPage does not follow a page switch. */
    _shownPageId() {
        return Number(window.dashboardInstance?.currentPageId || this.currentPageId || 0);
    }

    /** The page a bookmark is on; one that does not say is on the page on screen. */
    _bookmarkPageId(bookmark) {
        return Number(bookmark?.pageId || bookmark?.pageID) || this._shownPageId();
    }

    /** The categories of a page, as far as they are known here; null if not. */
    _pageCategoryList(pageId) {
        const dash = window.dashboardInstance;
        if (pageId === this._shownPageId()) return dash?.categories || [];
        return dash?._pageDataCache?.get(pageId)?.categories || this._pageCategories?.get(pageId) || null;
    }

    /** The name of a bookmark's category, from its id and page; '' if unknown. */
    _categoryNameFor(bookmark) {
        const key = String(bookmark?.category || '').trim();
        if (!key) return '';
        const list = this._pageCategoryList(this._bookmarkPageId(bookmark))
            || window.dashboardInstance?.categories || [];
        const cat = list.find((c) => String(c?.id) === key);
        return String(cat?.name || '').trim();
    }

    /**
     * Reads the categories of the other pages, once per search session and only
     * when a category: filter is typed: a bookmark holds its category's id, and
     * only the page's own list knows the name. The open list is drawn again when
     * they are in.
     */
    async _loadPageCategories() {
        if (this._pageCategories) return;
        const known = new Map();
        this._pageCategories = known;
        const missing = (this.pages || []).map((page) => Number(page?.id || 0))
            .filter((id) => id > 0 && !this._pageCategoryList(id));
        if (!missing.length) return;
        await Promise.all(missing.map(async (id) => {
            try {
                const res = await fetch(`/api/categories?page=${id}`);
                const list = res.ok ? await res.json() : null;
                if (Array.isArray(list)) known.set(id, list);
            } catch {
                // That page's categories stay unnamed until the next search.
            }
        }));
        if (!known.size || this._pageCategories !== known || !this.searchActive
            || !SearchComponent.CATEGORY_FILTER.test(this.currentQuery)) return;
        // A refresh in the background: the row the reader moved to stays selected.
        const picked = this.selectableMatches[this.selectedMatchIndex];
        const moved = this.selectedMatchIndex > 0;
        this.updateSearch();
        if (!moved || !picked) return;
        const again = this.selectableMatches.findIndex((m) => (picked.bookmark
            ? m.bookmark === picked.bookmark
            : m.type === picked.type && m.shortcut === picked.shortcut && m.name === picked.name));
        if (again >= 0 && again !== this.selectedMatchIndex) {
            this.selectedMatchIndex = again;
            this.updateSelectionHighlight();
        }
    }

    /** A category name as one filter word: lower case, spaces as dashes. */
    static categoryToken(name) {
        return String(name || '').trim().toLowerCase().replace(/\s+/g, '-');
    }

    _isNormalSearchMode() {
        return !this.currentQuery.startsWith(':')
            && !this.currentQuery.startsWith('!')
            && !this.currentQuery.startsWith('@')
            && !this._isAssistantMode();
    }

    _collectFilterBookmarkPool() {
        const pool = [];
        const seen = new Set();
        const add = (bookmark) => {
            if (!bookmark) return;
            // Per page: the same address may be kept on several, each copy with
            // its own tags and category.
            const id = bookmark.url ? `${this._bookmarkPageId(bookmark)}::${bookmark.url}` : null;
            if (id != null && seen.has(id)) return;
            if (id != null) seen.add(id);
            pool.push(bookmark);
        };
        // Prefer current-page copies first so status fields (checkStatus, lastChecked) stay fresh.
        [this.currentBookmarks, this.bookmarks, this.allBookmarks].forEach((list) => {
            if (Array.isArray(list)) list.forEach(add);
        });
        return pool;
    }

    _buildTagUsageCounts(pool) {
        const counts = new Map();
        pool.forEach((bookmark) => {
            for (const raw of bookmark?.tags || []) {
                const tag = String(raw || '').trim().toLowerCase();
                if (!tag) continue;
                counts.set(tag, (counts.get(tag) || 0) + 1);
            }
        });
        return counts;
    }

    /** Tags for tag: filter — top N by usage when no prefix; prefix matches any tag by name. */
    _getTagFilterSuggestions(pool, { prefix = '', limit = null } = {}) {
        const counts = this._buildTagUsageCounts(pool);
        const normalizedPrefix = String(prefix || '').toLowerCase();
        let tags = [...counts.keys()];
        if (normalizedPrefix) {
            tags = tags.filter((tag) => tag.startsWith(normalizedPrefix));
        }
        tags.sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b));
        if (limit != null) {
            tags = tags.slice(0, limit);
        }
        return tags;
    }

    /**
     * The query in words, a quoted value kept whole: `tag:"home lab"` is one
     * filter, where splitting on spaces made it a tag and a search word.
     */
    static filterTokens(text) {
        return String(text || '').match(/(?:[^\s"]+|"[^"]*"?)+/g) || [];
    }

    /**
     * Tag mode: a query that starts with `tag:`. What follows is a tag
     * expression -- tags joined with AND and OR, written the same in every
     * language -- not a search text.
     */
    static isTagModeQuery(query) {
        return String(query || '').startsWith(SearchComponent.TAG_MODE_QUERY);
    }

    static isTagOperator(token) {
        return token === 'AND' || token === 'OR';
    }

    /**
     * `docker AND linux OR network` -> [['docker', 'linux'], ['network']]:
     * OR splits the alternatives, AND (or just a space) joins what must all be
     * there, AND binds tighter. A dangling operator and the other filters
     * (`status:dead`) are set aside; the latter come back as `other`.
     */
    static parseTagExpression(body) {
        const tokens = SearchComponent.filterTokens(body);
        const groups = [];
        const other = [];
        const not = [];
        let current = [];
        tokens.forEach((token) => {
            if (token === 'OR') {
                if (current.length) groups.push(current);
                current = [];
                return;
            }
            if (token === 'AND') return;
            const negated = token.startsWith('-') && token.length > 1;
            const core = negated ? token.slice(1) : token;
            const lower = core.toLowerCase();
            if (SearchComponent.FILTER_KEYS.some((key) => key !== 'tag' && lower.startsWith(`${key}:`))) {
                other.push(token);
                return;
            }
            // `tag:x` and `#x` inside the expression name the tag x, as bare x does.
            const term = core.replace(/"/g, '').replace(/^(tag:)?#*/i, '').trim().toLowerCase();
            if (!term) return;
            if (negated) not.push(term); else current.push(term);
        });
        if (current.length) groups.push(current);
        return { groups, other, not, tokens };
    }

    /** Does a bookmark's tag list satisfy a parsed tag expression? */
    static matchesTagExpression(bookmark, groups, not = []) {
        const tags = (bookmark?.tags || []).map((tag) => String(tag).toLowerCase());
        const has = (term) => tags.some((tag) => tag.includes(term));
        if (not.some(has)) return false;
        return groups.length === 0 || groups.some((group) => group.every(has));
    }

    /** A tag as a filter, quoted when it has a space in it. */
    static tagFilter(tag) {
        return /\s/.test(tag) ? `tag:"${tag}"` : `tag:${tag}`;
    }

    parseSearchFilters(query) {
        const filters = {
            category: '',
            status: '',
            page: '',
            tag: '',
            host: '',
            // Everything above, in the negative. Custom collections have had an
            // "excludes" operator on every rule field since they were built, so
            // "dev links that are not archived" was expressible in config and
            // not in the bar — which is the shape most tidy-up questions take.
            not: {},
        };

        const parts = SearchComponent.filterTokens(query);
        const remaining = [];

        parts.forEach((part) => {
            const negated = part.startsWith('-') && part.length > 1;
            const body = negated ? part.slice(1) : part;
            const lower = body.toLowerCase();
            // `#work` (or `##work`) is `tag:work`; a lone # is a tag not yet typed.
            // #123 and #ff0000 are a number and a colour, not tags: they stay text.
            if (/^#(\d+|(?=[0-9a-f]*\d)(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8}))$/i.test(body)) {
                remaining.push(part);
                return;
            }
            if (/^#/.test(body)) {
                const tagValue = lower.replace(/^#+/, '').replace(/"/g, '');
                if (tagValue) {
                    if (negated) filters.not.tag = tagValue; else filters.tag = tagValue;
                }
                return;
            }
            const key = SearchComponent.FILTER_KEYS.find((name) => lower.startsWith(`${name}:`));
            if (!key) {
                remaining.push(part);
                return;
            }
            const value = lower.slice(key.length + 1).replace(/"/g, '');
            const target = SearchComponent.FILTER_KEY_ALIASES[key] || key;
            if (negated) {
                // An empty value ("-tag:") excludes nothing rather than
                // everything, which is what a half-typed filter should do.
                if (value) filters.not[target] = value;
                return;
            }
            filters[target] = value;
        });

        return {
            filters,
            query: remaining.join(' ').trim()
        };
    }

    _getActiveFilters(filters) {
        const active = { ...filters };
        if (active.status && !SearchComponent.STATUS_FILTER_VALUES.has(String(active.status).toLowerCase())) {
            active.status = '';
        }
        if (active.page) {
            const pageValue = String(active.page).toLowerCase();
            if (pageValue !== 'current' && pageValue !== 'all' && !/^\d+$/.test(pageValue)) {
                active.page = '';
            }
        }
        return active;
    }

    _hasActiveFilters(filters) {
        const active = this._getActiveFilters(filters);
        // `not` is an object, so a plain truthiness sweep would call an empty one
        // an active filter and treat a bare query as filtered.
        const { not = {}, ...scalars } = active;
        return Object.values(scalars).some((value) => Boolean(value))
            || Object.values(not).some((value) => Boolean(value));
    }

    _getCurrentFilterToken(rawQuery) {
        const parts = SearchComponent.filterTokens(rawQuery);
        return (parts[parts.length - 1] || '').toLowerCase();
    }

    _isIncompleteFilterQuery(rawQuery) {
        const token = this._getCurrentFilterToken(rawQuery);
        if (!token) {
            return false;
        }
        if (!token.includes(':')) {
            // An alias (site:) is not offered as a key, so its first letters
            // are an ordinary word.
            return SearchComponent.FILTER_KEYS.some((prefix) => !SearchComponent.FILTER_KEY_ALIASES[prefix] && (
                prefix.startsWith(token) || token.startsWith(prefix)
            ));
        }
        const key = token.slice(0, token.indexOf(':'));
        return SearchComponent.FILTER_KEYS.includes(key);
    }

    _isCompleteFilterQuery(raw) {
        const text = String(raw || '').trim();
        if (!text) return false;

        const parsed = this.parseSearchFilters(text);
        if (parsed.query.length > 0) return false;
        if (!this._hasActiveFilters(parsed.filters)) return false;

        const parts = SearchComponent.filterTokens(text);
        return parts.every((part) => {
            // A #tag stays open to suggestions while it is being typed.
            if (/^-?#/.test(part)) return false;
            const lower = part.toLowerCase();
            if (lower.startsWith('status:')) {
                return SearchComponent.STATUS_FILTER_VALUES.has(lower.slice(7));
            }
            if (lower.startsWith('category:')) {
                return lower.length > 'category:'.length;
            }
            if (lower.startsWith('tag:')) {
                return lower.length > 'tag:'.length;
            }
            if (lower.startsWith('page:')) {
                const pageValue = lower.slice(5);
                return pageValue === 'current' || pageValue === 'all' || /^\d+$/.test(pageValue);
            }
            if (lower.startsWith('opened:')) {
                // `never` only says anything about a bookmark that was never
                // opened, so it is accepted here but not under `added:`.
                return SearchComponent.isAgeFilterValue(lower.slice(7), 'opened');
            }
            if (lower.startsWith('added:')) {
                return SearchComponent.isAgeFilterValue(lower.slice(6), 'added');
            }
            if (lower.startsWith('host:') || lower.startsWith('site:')) {
                return SearchComponent.hostFilterValue(lower.slice(5)) !== '';
            }
            return false;
        });
    }

    /**
     * Writes down that this query led to this bookmark.
     *
     * The history kept what you typed and threw away what you then chose,
     * which is the half that would have made the ranking yours. Keyed on the
     * query rather than the bookmark: "mail" meaning Gmail says nothing about
     * what "ma" means, and guessing otherwise makes the list unpredictable in
     * exactly the way a launcher cannot afford.
     *
     * @param {{url: string}} bookmark
     */
    recordSearchPick(bookmark) {
        // A query sent to the web is kept off the server, as closeSearch() keeps it out of the activity log.
        if (this._webSearchRanThisSession) return;
        // A command's list (`:tag work`, `:stale 30`) or the recents is not a
        // search: kept, "work" would rank that bookmark first for good.
        const raw = String(this.currentQuery || '').trim();
        if (raw.startsWith(':') || raw.startsWith('!') || raw === SearchComponent.RECENT_MODE_QUERY) return;
        const url = bookmark && bookmark.url;
        const q = this.normalizePickQuery(this.currentQuery);
        if (!url || !q) return;

        const existing = this.searchPicks.find((p) => p.q === q && p.url === url);
        if (existing) {
            existing.n = (Number(existing.n) || 0) + 1;
            existing.at = Date.now();
        } else {
            this.searchPicks.unshift({ q, url, n: 1, at: Date.now() });
        }

        this.prunePicks();
        this.fuzzySearchComponent.updatePicks(this.searchPicks);
        this.saveSearchPicks();
    }

    /**
     * The query as the memory should hold it.
     *
     * "/mail tag:work" is the same intent as "mail": the prefix picks a mode
     * and the token is a filter. Stored whole, the entry would never match
     * anything typed a second time.
     *
     * @param {string} raw
     * @returns {string} lower-cased, or '' when there is nothing to remember
     */
    normalizePickQuery(raw) {
        const stripped = this._stripModeSwitchPrefix(String(raw || ''));
        const withoutFilters = stripped
            .split(/\s+/)
            .filter((token) => token && !token.includes(':'))
            .join(' ');
        return withoutFilters.trim().toLowerCase();
    }

    /**
     * Holds the memory to 200 entries, dropping the weakest.
     *
     * Weakest is the same judgement the scorer makes — how often, decayed by
     * how long ago — so what survives a flood of one-off searches is the
     * handful of queries you actually lean on.
     */
    prunePicks() {
        if (this.searchPicks.length <= SearchComponent.MAX_SEARCH_PICKS) return;
        this.searchPicks.sort((a, b) =>
            this.fuzzySearchComponent.pickScore(b) - this.fuzzySearchComponent.pickScore(a));
        this.searchPicks = this.searchPicks.slice(0, SearchComponent.MAX_SEARCH_PICKS);
    }

    /**
     * Persist the memory the way saved searches are persisted: settings, so the
     * backup carries it and a second browser inherits it, with localStorage
     * kept in step for an older tab.
     *
     * The settings write is debounced. Saved searches are an explicit act and
     * can afford a POST each; this fires on every bookmark opened from search.
     */
    saveSearchPicks() {
        try {
            localStorage.setItem('dashboardSearchPicks', JSON.stringify(this.searchPicks));
        } catch { /* private mode — the settings copy is the one that matters */ }

        const d = window.dashboardInstance;
        if (!d?.settings) return;
        d.settings.searchPicks = this.searchPicks;
        clearTimeout(this._searchPicksTimer);
        this._searchPicksTimer = setTimeout(() => {
            this._searchPicksTimer = null;
            void d.saveSettings?.({ keys: ['searchPicks'] });
        }, 2000);
        if (!this._searchPicksFlushBound) {
            this._searchPicksFlushBound = true;
            // A pick made in the last two seconds before the tab goes still saves.
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState !== 'hidden' || !this._searchPicksTimer) return;
                clearTimeout(this._searchPicksTimer);
                this._searchPicksTimer = null;
                void window.dashboardInstance?.saveSettings?.({ keys: ['searchPicks'] });
            });
        }
    }

    /** Settings first — it is the copy that travels. */
    loadSearchPicks() {
        const fromSettings = window.dashboardInstance?.settings?.searchPicks;
        if (Array.isArray(fromSettings)) return fromSettings;
        try {
            const stored = localStorage.getItem('dashboardSearchPicks');
            const parsed = stored ? JSON.parse(stored) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    /**
     * Groups fuzzy results by *why* they matched.
     *
     * A flat, score-ordered list told you nothing: `Gmail` and
     * `widGetonderzoek` were the same kind of row, and one letter filled the
     * screen with names whose only crime was holding a `g` somewhere in the
     * middle. The score already knew the difference — see the `group` label in
     * fuzzy-search.js — so the list says it out loud and collapses what you
     * almost certainly did not mean.
     *
     * The headers are the ones the empty state and the inline filters already
     * use, so expanding, counting and keyboard-activating come for free.
     *
     * @param {Array} matches - results from handleFuzzy, best-first
     * @param {string} query  - the query, for the "Contains …" label
     * @returns {Array} matches with group headers woven in, or the flat list
     */
    _groupFuzzyMatches(matches, query) {
        this._fuzzyGroupsApplied = false;
        if (!Array.isArray(matches) || matches.length === 0) return matches;

        const buckets = SearchComponent.FUZZY_GROUPS.map((group) => ({
            ...group,
            items: matches.filter((m) => (m.group || 'contains') === group.key)
        })).filter((bucket) => bucket.items.length > 0);

        if (buckets.length === 0) return matches;

        // One kind of match needs no explanation. Typing a full name should not
        // sprout a header over a single row — that trades one sort of clutter
        // for another.
        if (buckets.length === 1) {
            return this._capGroup(buckets[0].items, buckets[0].id);
        }

        const expandedOf = (bucket) => (bucket.defaultExpanded
            ? !this.emptyStateExpandedGroups.has(bucket.id)
            : this.emptyStateExpandedGroups.has(bucket.id));

        const open = new Set(buckets.filter(expandedOf).map((b) => b.id));
        // Every group shut means a screen of headers and counts over nothing,
        // which reads as "not found" while holding the answer one keystroke
        // away. The strongest group left standing opens itself.
        if (open.size === 0) open.add(buckets[0].id);

        const rows = [];
        buckets.forEach((bucket) => {
            const expanded = open.has(bucket.id);
            rows.push({
                type: 'command-group-header',
                groupId: bucket.id,
                label: this.dashboardLabel(bucket.labelKey, bucket.fallback, { query }),
                count: bucket.items.length,
                expanded,
                _emptyStateGroup: bucket.id
            });
            if (expanded) rows.push(...this._capGroup(bucket.items, bucket.id));
        });

        this._fuzzyGroupsApplied = true;
        return rows;
    }

    /**
     * Holds an open group to a screenful, with a row that says what is left.
     * Without it a prefix match on a common letter fills the overlay again,
     * which is the thing the grouping was for.
     */
    _capGroup(items, groupId) {
        const cap = SearchComponent.FUZZY_GROUP_CAP;
        if (items.length <= cap || this.searchGroupsShowAll.has(groupId)) return items;
        return [
            ...items.slice(0, cap),
            {
                type: 'group-more',
                groupId,
                count: items.length - cap,
                label: this.dashboardLabel('searchGroupMore', '{count} more', {
                    count: items.length - cap
                })
            }
        ];
    }

    /** Reveals the rest of a capped group; the cap returns when search closes. */
    showAllInGroup(groupId) {
        this.searchGroupsShowAll.add(groupId);
    }

    dashboardLabel(key, fallback, vars = {}) {
        const fullKey = key.startsWith('dashboard.') ? key : `dashboard.${key}`;
        let text = (this.language?.t?.(fullKey) && this.language.t(fullKey) !== fullKey)
            ? this.language.t(fullKey)
            : fallback;
        Object.entries(vars).forEach(([name, value]) => {
            // A function, so "$&" or "$'" in a query is text, not a pattern.
            text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), () => String(value));
        });
        return text;
    }

    formatFilterPageValueLabel(pageValue) {
        if (pageValue === 'current') {
            return this.dashboardLabel('filterPageCurrent', 'current page');
        }
        if (pageValue === 'all') {
            return this.dashboardLabel('filterPageAll', 'all pages');
        }
        return pageValue;
    }

    /**
     * One hint per filter key, in FILTER_KEYS order.
     *
     * The empty state and the inline completions each kept their own copy of
     * these, and the two had drifted: the status hint listed different values
     * in each, and neither named untagged or noted.
     */
    filterHintText(key) {
        const hints = {
            category: ['filterByCategory', 'Filter by category (example: category:work)'],
            status: ['filterByStatusFull',
                'Filter by status (online/offline/broken/ok/pinned/unpinned/checked/unchecked/tagged/untagged/noted/unnoted/watched/unwatched)'],
            page: ['filterByPage', 'Filter by page (current/all/number)'],
            tag: ['filterByTag', 'Filter by tag (example: tag:work)'],
            opened: ['filterByOpened', 'Filter by when it was last opened (never/today/week/month/year, or a range such as >90d)'],
            added: ['filterByAdded', 'Filter by when it was added (today/week/month/year, or a range such as <30d)'],
            host: ['filterByHost', 'Filter by web address (example: host:github.com; site: is the same)'],
        };
        const [labelKey, fallback] = hints[key] || [key, key];
        return this.dashboardLabel(labelKey, fallback);
    }

    /** The filter keys as completions, after whatever the query already holds. */
    getFilterHintItems(prefix = '') {
        // An alias is typed and understood, but its hint is its twin's.
        return SearchComponent.FILTER_KEYS.filter((key) => !SearchComponent.FILTER_KEY_ALIASES[key]).map((key) => ({
            shortcut: '↳',
            name: this.filterHintText(key),
            completion: `${prefix}${key}: `,
            type: 'filter-completion',
        }));
    }

    getFilterAutocompleteMatches(rawQuery) {
        const t = (key, fallback, vars = {}) => this.dashboardLabel(key, fallback, vars);

        const query = String(rawQuery || '');
        const parts = SearchComponent.filterTokens(query);
        const currentToken = (parts[parts.length - 1] || '').toLowerCase();
        const basePrefix = parts.slice(0, -1).join(' ').trim();
        const prefixWithSpace = basePrefix ? `${basePrefix} ` : '';

        const pool = this._collectFilterBookmarkPool();
        const categoryMap = new Map();
        pool.forEach((bookmark) => {
            const raw = String(bookmark?.category || '').trim();
            if (!raw) return;
            // A category is stored by id ("cat_mrjjzqik_o2rt0"); offer its name.
            const name = this._categoryNameFor(bookmark);
            if (!name) return;
            const key = SearchComponent.categoryToken(name);
            if (!categoryMap.has(key)) categoryMap.set(key, name);
        });
        const categories = [...categoryMap.keys()].sort();
        const pageIds = Array.from(new Set([
            ...pool.map((bookmark) => Number(bookmark?.pageId || bookmark?.pageID || 0)),
            ...(this.pages || []).map((page) => Number(page?.id || 0)),
            Number(this.currentPageId || 0),
        ])).filter((id) => Number.isFinite(id) && id > 0).sort((a, b) => a - b);

        const toCompletion = (token, description) => ({
            shortcut: '↳',
            name: description,
            completion: `${prefixWithSpace}${token} `,
            type: 'filter-completion'
        });

        if (/^-?#/.test(currentToken)) {
            if (/\s$/.test(query)) return [];
            const value = currentToken.replace(/^-?#+/, '').replace(/"/g, '');
            return this._getTagFilterSuggestions(pool, {
                prefix: value,
                limit: value ? 12 : SearchComponent.TOP_TAG_FILTER_SUGGESTIONS,
            }).map((tag) => ({
                shortcut: '↳',
                name: t('filterCompletionTag', 'Tag: {value}', { value: tag }),
                completion: `${prefixWithSpace}${currentToken.startsWith('-') ? '-' : ''}#${/\s/.test(tag) ? `"${tag}"` : tag} `,
                type: 'filter-completion',
            }));
        }

        if (currentToken === '' || SearchComponent.FILTER_KEYS.includes(currentToken)) {
            return this.getFilterHintItems(prefixWithSpace);
        }

        if (!currentToken.includes(':')) {
            const valueHits = [];

            if (currentToken.length >= 2) {
                const categoryHits = categories
                    .filter((category) => category.startsWith(currentToken))
                    .slice(0, 8)
                    .map((category) => toCompletion(
                        `category:${category}`,
                        t('filterCompletionCategory', 'Category: {value}', { value: categoryMap.get(category) || category })
                    ));
                valueHits.push(...categoryHits);

                const tagHits = this._getTagFilterSuggestions(pool, {
                    prefix: currentToken,
                    limit: 12,
                }).map((tag) => toCompletion(
                    SearchComponent.tagFilter(tag),
                    t('filterCompletionTag', 'Tag: {value}', { value: tag })
                ));
                valueHits.push(...tagHits);
            }

            const partialHints = currentToken.length >= 2
                ? this.getFilterHintItems(prefixWithSpace)
                    .filter((hint) => hint.completion.slice(prefixWithSpace.length).startsWith(currentToken))
                : [];

            const combined = [...valueHits, ...partialHints];
            if (combined.length > 0) {
                return combined;
            }

            return [];
        }

        if (currentToken.startsWith('category:')) {
            const value = currentToken.slice('category:'.length);
            const hits = categories
                .filter((category) => !value || category.startsWith(value))
                .slice(0, 12);
            if (hits.length === 0) return [];
            return hits.map((category) => toCompletion(
                `category:${category}`,
                t('filterCompletionCategory', 'Category: {value}', { value: categoryMap.get(category) || category })
            ));
        }

        if (currentToken.startsWith('status:')) {
            const value = currentToken.slice('status:'.length);
            const statusEntries = [
                ['online', t('filterStatusOnline', 'Reachable bookmarks')],
                ['offline', t('filterStatusOffline', 'Unreachable bookmarks')],
                ['broken', t('filterStatusBroken', 'Broken / error response')],
                ['ok', t('filterStatusOk', 'Online and not broken')],
                ['pinned', t('filterStatusPinned', 'Pinned bookmarks')],
                ['unpinned', t('filterStatusUnpinned', 'Not pinned')],
                ['checked', t('filterStatusChecked', 'Status check enabled')],
                ['unchecked', t('filterStatusUnchecked', 'Status check disabled')],
                ['watched', t('filterStatusWatched', 'A feed of it is watched')],
                ['unwatched', t('filterStatusUnwatched', 'No feed of it is watched')],
                // The parser has known these four all along; the completion
                // list was the one place that never offered them.
                ['untagged', t('filterStatusUntagged', 'Without tags')],
                ['tagged', t('filterStatusTagged', 'With at least one tag')],
                ['noted', t('filterStatusNoted', 'With a note')],
                ['unnoted', t('filterStatusUnnoted', 'Without a note')],
            ];
            return statusEntries
                .filter(([status]) => status.startsWith(value))
                .map(([status, desc]) => toCompletion(
                    `status:${status}`,
                    t('filterStatusEntry', 'status:{status} — {desc}', { status, desc })
                ));
        }

        if (currentToken.startsWith('page:')) {
            const value = currentToken.slice('page:'.length);
            const pageValues = ['current', 'all', ...pageIds.map((id) => String(id))];
            return pageValues
                .filter((pageValue) => pageValue.startsWith(value))
                .slice(0, 10)
                .map((pageValue) => toCompletion(
                    `page:${pageValue}`,
                    t('filterCompletionPage', 'Page: {value}', {
                        value: this.formatFilterPageValueLabel(pageValue),
                    })
                ));
        }

        if (currentToken.startsWith('tag:')) {
            const value = currentToken.slice('tag:'.length).replace(/"/g, '');
            const hits = this._getTagFilterSuggestions(pool, {
                prefix: value,
                limit: value
                    ? 12
                    : SearchComponent.TOP_TAG_FILTER_SUGGESTIONS,
            });
            if (hits.length === 0) return [];
            return hits.map((tag) => toCompletion(
                SearchComponent.tagFilter(tag),
                t('filterCompletionTag', 'Tag: {value}', { value: tag })
            ));
        }

        // The age words are a closed vocabulary, so they can be offered the same
        // way status values are. `never` is only on `opened:` — a bookmark has
        // no "never added" state.
        if (currentToken.startsWith('opened:') || currentToken.startsWith('added:')) {
            const key = currentToken.startsWith('opened:') ? 'opened' : 'added';
            const value = currentToken.slice(key.length + 1);
            const entries = [
                ['today', t('filterAgeToday', 'Within the last day')],
                ['week', t('filterAgeWeek', 'Within the last week')],
                ['month', t('filterAgeMonth', 'Within the last month')],
                ['year', t('filterAgeYear', 'Within the last year')],
            ];
            if (key === 'opened') {
                entries.push(['never', t('filterAgeNever', 'Never opened')]);
            }
            return entries
                .filter(([word]) => word.startsWith(value))
                .map(([word, desc]) => toCompletion(
                    `${key}:${word}`,
                    t('filterAgeEntry', '{key}:{value} — {desc}', { key, value: word, desc })
                ));
        }

        return [];
    }

    _resolveBookmarkForFilters(bookmark) {
        const url = String(bookmark?.url || '').trim();
        if (!url) {
            return bookmark;
        }
        // The fresher object of this same copy, never the copy on another page.
        const pageId = this._bookmarkPageId(bookmark);
        const same = (candidate) => candidate?.url === url && this._bookmarkPageId(candidate) === pageId;
        const fromCurrent = this.currentBookmarks?.find(same);
        if (fromCurrent) {
            return fromCurrent;
        }
        const fromSearch = this.bookmarks?.find(same);
        if (fromSearch) {
            return fromSearch;
        }
        const dash = window.dashboardInstance;
        const fromDash = dash?.bookmarks?.find(same);
        return fromDash || bookmark;
    }

    /**
     * Does one bookmark satisfy one filter key?
     *
     * Split out of matchesAdvancedFilters so the negative form can reuse it: a
     * `-tag:x` is exactly `tag:x` with the answer flipped, and writing the
     * predicate twice is how the two drift apart.
     */
    matchesFilterKey(bookmark, key, value) {
        if (!value) return true;
        const wanted = String(value).toLowerCase();

        if (key === 'category') {
            // By name as well as id: ids are generated now, and "category:vps"
            // found nothing while "category:ai" found "zoeken-ai".
            const id = String(bookmark.category || '');
            const name = this._categoryNameFor(bookmark);
            if (name) {
                return SearchComponent.categoryToken(name).includes(wanted) || name.toLowerCase().includes(wanted);
            }
            return id.toLowerCase().includes(wanted);
        }

        if (key === 'tag') {
            return (bookmark.tags || []).some((tag) => String(tag).toLowerCase().includes(wanted));
        }

        if (key === 'opened') {
            return SearchComponent.matchesAgeFilter(bookmark.lastOpened, wanted, 'opened');
        }

        if (key === 'added') {
            return SearchComponent.matchesAgeFilter(bookmark.createdAt, wanted, 'added');
        }

        if (key === 'host' || key === 'site') {
            const host = SearchComponent.hostFilterValue(wanted);
            if (!host) return true;
            return SearchComponent.bookmarkHost(bookmark).includes(host);
        }

        if (key === 'page') {
            if (wanted === 'all' || wanted === 'global') return true;
            const bookmarkPageId = this._bookmarkPageId(bookmark);
            if (wanted === 'current') {
                return !bookmarkPageId || bookmarkPageId === this._shownPageId();
            }
            if (/^\d+$/.test(wanted)) {
                return bookmarkPageId === Number(wanted);
            }
            return true;
        }

        if (key === 'status') {
            if (!SearchComponent.STATUS_FILTER_VALUES.has(wanted)) return true;
            const hasStatus = bookmark.checkStatus === true || bookmark.monitor === true;
            const isPinned = bookmark.pinned === true;
            const isBroken = Boolean(String(bookmark.lastError || '').trim())
                && !window.bookmarkErrorIgnored?.(bookmark);
            const tagCount = (bookmark.tags || []).filter((tag) => String(tag).trim()).length;
            const hasNote = Boolean(String(bookmark.note || '').trim());
            const isWatched = window.dashboardInstance?.feedWatch?.isWatched?.(bookmark) === true;
            const monitor = window.dashboardInstance?.statusMonitor;
            const reachability = typeof monitor?.getBookmarkReachability === 'function'
                ? monitor.getBookmarkReachability(bookmark)
                : null;

            // The questions that are only about the bookmark come from the
            // shared registry, so `status:untagged` here and the config list's
            // "Without tags" cannot drift apart — they used to disagree over a
            // tag that is nothing but spaces.
            if (window.BookmarkPredicates?.has?.(wanted)
                && !['checked', 'unchecked', 'pinned', 'unpinned'].includes(wanted)) {
                return window.BookmarkPredicates.match(wanted, bookmark);
            }

            switch (wanted) {
                case 'checked': return hasStatus;
                case 'unchecked': return !hasStatus;
                case 'pinned': return isPinned;
                case 'unpinned': return !isPinned;
                case 'broken': return isBroken;
                case 'ok': return hasStatus && !isBroken && reachability === 'online';
                case 'online': return reachability === 'online';
                case 'offline': return reachability === 'offline';
                case 'untagged': return tagCount === 0;
                case 'tagged': return tagCount > 0;
                case 'noted': return hasNote;
                case 'unnoted': return !hasNote;
                case 'watched': return isWatched;
                case 'unwatched': return !isWatched;
                default: return true;
            }
        }

        return true;
    }

    matchesAdvancedFilters(bookmark, filters) {
        if (!bookmark) return false;
        bookmark = this._resolveBookmarkForFilters(bookmark);

        // openCount, lastOpened and createdAt drive every smart collection and the
        // whole stats page, and were reachable from none of the filters — so
        // "added this month and never opened" was answerable in Config and not
        // from the search bar a keyboard-first user actually lives in.
        for (const key of ['category', 'status', 'tag', 'opened', 'added', 'host', 'page']) {
            if (!this.matchesFilterKey(bookmark, key, filters[key])) {
                return false;
            }
        }

        // The same predicates, inverted: a bookmark that matches an excluded
        // filter is out.
        const not = filters.not || {};
        for (const key of Object.keys(not)) {
            if (!not[key]) continue;
            if (this.matchesFilterKey(bookmark, key, not[key])) {
                return false;
            }
        }

        return true;
    }

    /**
     * The mode a query is in is shown by the badge in front of the field, so the
     * mode key itself (the : of commands, the ! of finders, the = of the assistant, the * of recents) is not printed in the
     * field. The query keeps it internally; only what is typed after it shows.
     */
    _displayQuery() {
        const q = this.currentQuery || '';
        const prefix = this._hiddenModePrefix();
        if (!prefix) return q;
        // The tag mode's "tag:" is a filter word, not a mode key: nothing
        // follows it but the tag itself, so no space is skipped there.
        return prefix === 'tag:' ? q.slice(prefix.length) : q.slice(1).replace(/^ /, '');
    }

    /** What the badge says for the current mode, and the field therefore leaves out: `:` `!` `=` `*` or `tag:`. */
    _hiddenModePrefix() {
        const q = this.currentQuery || '';
        if (q.startsWith(':') || q.startsWith('!') || q.startsWith('=') || q.startsWith('*')) return q[0];
        if (q.startsWith(SearchComponent.TAG_MODE_QUERY)) return SearchComponent.TAG_MODE_QUERY;
        return '';
    }

    removeLastChar() {
        // A lone mode key is the empty mode: backspace leaves the mode for plain
        // search, with the panel still open, as an empty field would have it.
        if (this.currentQuery === ':' || this.currentQuery === '!' || this.currentQuery === '=' || this.currentQuery === '*'
            || this.currentQuery === SearchComponent.TAG_MODE_QUERY) {
            this.currentQuery = '';
            this._pastedQuery = false;
            this.commandsComponent.resetState();
            this._scheduleUpdateSearch();
            return;
        }
        if (this.currentQuery.length > 0) {
            this.currentQuery = this.currentQuery.slice(0, -1);
            // Emptied, so what is typed next is typed by hand again.
            if (!this.currentQuery) this._pastedQuery = false;
            this.commandsComponent.resetState();
            // No resetState for finders needed as they don't have state
            if (this.currentQuery.length === 0 && !this.settings.keepSearchOpenWhenEmpty) {
                this.closeSearch();
            } else {
                this._scheduleUpdateSearch();
            }
        }
    }

    updateSearch() {
        this._trackModeOpen();
        // The conversation list is read afresh each time the mode is entered.
        if (!this._isAssistantMode()) this._assistantConversations = null;
        if (SearchComponent.CATEGORY_FILTER.test(this.currentQuery)) void this._loadPageCategories();

        // Find matching shortcuts
        this.searchMatches = [];

        /*
         * Recents: the one list the filter language cannot express.
         *
         * Everything else in this panel answers a query; this answers "what did
         * I open last", which is a fact about the store rather than about what
         * was typed. Handled first so the bare `*` is never read as a search
         * for an asterisk.
         */
        if (this._isRecentMode()) {
            this.searchMatches = this._recentModeMatches();
            if (!this.searchMatches.length) {
                this.searchMatches = [{
                    type: 'command-group-header',
                    groupId: 'recent-hint',
                    label: this.dashboardLabel('recentModeEmpty', 'Nothing opened yet'),
                    count: 0,
                    expanded: false,
                }];
            }
            this.showSearch();
            this.selectedMatchIndex = 0;
            this.renderSearchMatches();
            return;
        }

        if (this.currentQuery.startsWith('@')) {
            // Handle global search across all pages
            const query = this.currentQuery.slice(1).trim();
            if (!query) {
                this.searchMatches = [{
                    type: 'command-group-header',
                    groupId: 'global-hint',
                    label: this.dashboardLabel('globalSearchHint', 'Search across all pages — type to start'),
                    count: 0,
                    expanded: false
                }];
            } else {
                const results = this.fuzzySearchComponent.handleFuzzy(query, this.allBookmarks);
                const labelled = results.map(m => {
                    const pageName = this._getPageName(m.bookmark && m.bookmark.pageId);
                    const isCurrentPage = m.bookmark && m.bookmark.pageId === this.currentPageId;
                    const pageMeta = (pageName && !isCurrentPage) ? pageName : null;
                    const combinedMeta = [pageMeta, m.meta].filter(Boolean).join(' · ') || null;
                    return { ...m, meta: combinedMeta, type: 'global-search' };
                });
                // Searching every page makes the flat list longer still, so it
                // gets the same grouping as the single-page search.
                this.searchMatches = this._groupFuzzyMatches(labelled, query);
            }
        } else if (this.currentQuery.startsWith(':')) {
            /*
             * The bare `:` answers with the five headings, closed.
             *
             * They were opened for you, which put sixty commands on screen
             * before anything had been asked for -- a list to scroll rather
             * than a menu to read. Opening one is a keystroke, and typing past
             * the colon skips the headings altogether.
             */
            // Handle commands
            this.searchMatches = this.commandsComponent.handleCommand(this.currentQuery);
        } else if (SearchComponent.isTagModeQuery(this.currentQuery)) {
            this.searchMatches = this._tagModeMatches();
            // The last real search, for :save -- a tag search is one.
            if (this.currentQuery.length > SearchComponent.TAG_MODE_QUERY.length) this.lastNonCommandQuery = this.currentQuery;
        } else if (this.currentQuery.startsWith('!')) {
            // Handle finders
            this.searchMatches = this.findersComponent.handleQuery(this.currentQuery);
        } else if (this._isAssistantMode()) {
            this.searchMatches = this._assistantModeMatches();
        } else {
            const query = this._stripModeSwitchPrefix(this.currentQuery);
            const switched = this._hasModeSwitchPrefix(this.currentQuery);
            const isShortcutMode = (switched && this.interleaveMode) || (!switched && !this.interleaveMode);
            const parsed = this.parseSearchFilters(query);
            const searchQuery = parsed.query;
            const filters = this._getActiveFilters(parsed.filters);
            const hasActiveFilters = this._hasActiveFilters(parsed.filters);
            const filterAutocompleteMatches = this._isCompleteFilterQuery(query)
                ? []
                : this.getFilterAutocompleteMatches(query);
            const isBareFilterTokenQuery = searchQuery.length === 0
                && !hasActiveFilters
                && query.length > 0
                && (filterAutocompleteMatches.length > 0 || this._isIncompleteFilterQuery(query));

            if (isBareFilterTokenQuery) {
                this.searchMatches = [];
            } else if (searchQuery.length === 0 && !hasActiveFilters && query.length === 0) {
                this.searchMatches = this.getEmptyStateMatches();
            } else if (searchQuery.length === 0 && hasActiveFilters) {
                this.searchMatches = this._collectFilterBookmarkPool()
                    .filter((bookmark) => this.matchesAdvancedFilters(bookmark, filters))
                    .map((bookmark) => ({
                        shortcut: bookmark.shortcut || 'FILTER',
                        bookmark,
                        type: 'bookmark'
                    }));
            } else if (isShortcutMode) {
                // Handle bookmark shortcuts
                this.shortcuts.forEach((bookmark, shortcut) => {
                    if (shortcut.startsWith(searchQuery.toLowerCase()) && this.matchesAdvancedFilters(bookmark, filters)) {
                        this.searchMatches.push({ shortcut, bookmark, type: 'bookmark', query: searchQuery });
                    }
                });

                // Check if 'config' matches the current query
                if ('config'.startsWith(searchQuery.toLowerCase()) && this.matchesAdvancedFilters({ category: 'config' }, filters)) {
                    this.searchMatches.push({
                        shortcut: 'config',
                        bookmark: { name: this.language ? this.language.t('dashboard.configuration') : 'Configuration', url: '/config' },
                        type: 'config',
                        query: searchQuery
                    });
                }

                // Check if 'colors' matches the current query
                if ('colors'.startsWith(searchQuery.toLowerCase()) && this.matchesAdvancedFilters({ category: 'colors' }, filters)) {
                    this.searchMatches.push({
                        shortcut: 'colors',
                        bookmark: { name: this.language ? this.language.t('dashboard.colorCustomization') : 'Theme Customization', url: '/config#colors' },
                        type: 'colors',
                        query: searchQuery
                    });
                }

                // Sort matches by shortcut length (shorter first)
                this.searchMatches.sort((a, b) => a.shortcut.length - b.shortcut.length);

                // Add fuzzy suggestions if enabled
                if (this.settings.enableFuzzySuggestions) {
                    let fuzzyMatches = this.fuzzySearchComponent.handleFuzzy(searchQuery).filter((match) => this.matchesAdvancedFilters(match.bookmark, filters));
                    const includedUrls = new Set(this.searchMatches.map(m => m.bookmark.url));
                    let filteredFuzzy = fuzzyMatches.filter(m => !includedUrls.has(m.bookmark.url));
                    
                    // If start with option is enabled, filter further
                    if (this.settings.fuzzySuggestionsStartWith) {
                        filteredFuzzy = filteredFuzzy.filter(m => m.bookmark.name.toLowerCase().startsWith(searchQuery.toLowerCase()));
                    }
                    
                    this.searchMatches.push(...filteredFuzzy);
                }

                this._appendModeHintIfShortcutSearchMissed(searchQuery, filters);

                // Add finder matches for exact shortcut matches
                if (this.settings.includeFindersInSearch) {
                    const finder = this.findersComponent.shortcuts.get(searchQuery.toLowerCase());
                    if (finder) {
                        this.searchMatches.push({
                            name: finder.name,
                            shortcut: `!${finder.shortcut.toUpperCase()}`,
                            completion: `!${finder.shortcut.toUpperCase()} `,
                            meta: this.findersComponent.getFinderMeta(finder),
                            type: 'finder-completion'
                        });
                    }
                    this.searchMatches.push(...this.findersComponent.getFinderSuggestions(searchQuery, 4));
                }

                // Add finder matches if enabled
                if (this.settings.includeFindersInSearch && searchQuery.includes(' ')) {
                    const parts = searchQuery.split(' ');
                    const finderShortcut = parts[0].toLowerCase();
                    const finder = this.findersComponent.shortcuts.get(finderShortcut);
                    if (finder) {
                        const searchText = parts.slice(1).join(' ');
                        if (searchText === '') {
                            // If no search text, show as completion
                            this.searchMatches.push({
                                name: finder.name,
                                shortcut: `!${finder.shortcut.toUpperCase()}`,
                                completion: `!${finder.shortcut.toUpperCase()} `,
                                meta: this.findersComponent.getFinderMeta(finder),
                                type: 'finder-completion'
                            });
                        } else {
                            // If there is search text, show as ready to open
                            this.searchMatches.push({
                                name: finder.name,
                                shortcut: `!${finder.shortcut.toUpperCase()}`,
                                searchText: searchText,
                                url: finder.searchUrl.replace('%s', encodeURIComponent(searchText)),
                                meta: this.findersComponent.getFinderMeta(finder),
                                action: () => this.findersComponent.openFinder(finder, searchText),
                                type: 'finder'
                            });
                        }
                    }
                }
            } else {
                // Handle fuzzy search - only if query is not empty
                const fuzzy = this.fuzzySearchComponent.handleFuzzy(searchQuery).filter((match) => this.matchesAdvancedFilters(match.bookmark, filters));
                this.searchMatches = this._groupFuzzyMatches(fuzzy, searchQuery);
                // Not under a filter: an inbox link has no page, category or
                // status, so tag:, category: and the rest cannot speak for it,
                // and a filtered search listed every inbox hit regardless.
                if (!this._hasActiveFilters(filters)) {
                    this.searchMatches.push(...this._inboxGroupRows(searchQuery));
                }
            }

            // The last real search, for :save. Not overwritten by the empty
            // query on the way to typing ':', or there was nothing left to save.
            // As typed, with its `/` or `@`: without it, recalling a name
            // search ran a shortcut search instead.
            if (String(query || '').trim()) this.lastNonCommandQuery = this.currentQuery;
        }

        if (!this.currentQuery.startsWith(':') && !this.currentQuery.startsWith('!') && !this._isAssistantMode() && this.currentQuery.length > 0) {
            const raw = this._stripModeSwitchPrefix(this.currentQuery);
            const filterAutocompleteMatches = SearchComponent.isTagModeQuery(raw)
                ? this._tagModeCompletions()
                : (this._isCompleteFilterQuery(raw) ? [] : this.getFilterAutocompleteMatches(raw));
            if (filterAutocompleteMatches.length > 0) {
                const currentToken = this._getCurrentFilterToken(raw);
                const filtersIsExpanded = SearchComponent.isTagModeQuery(raw)
                    ? this._tagModeFiltersOpen()
                    : (currentToken.includes(':')
                        ? true
                        : !this.emptyStateExpandedGroups.has('filters'));
                const filterHeader = {
                    type: 'command-group-header',
                    groupId: 'inline_filters',
                    label: this.dashboardLabel('filtersGroupLabel', 'Filters'),
                    count: filterAutocompleteMatches.length,
                    expanded: filtersIsExpanded,
                    _emptyStateGroup: 'filters'
                };
                const seen = new Set();
                const dedupedFilters = filterAutocompleteMatches.filter((match) => {
                    const key = `${match.type}|${match.completion || match.shortcut || ''}|${match.name || ''}`;
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
                const filtersWithHeader = filtersIsExpanded
                    ? [filterHeader, ...dedupedFilters]
                    : [filterHeader];
                const bookmarkMatches = this.searchMatches.filter((match) => {
                    const key = `${match.type}|${match.completion || match.shortcut || ''}|${match.name || ''}`;
                    return !seen.has(key);
                });
                this.searchMatches = [...filtersWithHeader, ...bookmarkMatches];
            }
        }

        /*
         * One question, one list.
         *
         * A plain word used to ask the bookmarks only: whoever did not already
         * know that "inbox" is also a command, and that a finder can take the
         * word straight to another site, had to type a prefix to find out. The
         * word now asks all of them at once and the answers are stacked by
         * kind, each kind capped, with the prefix still there for anyone who
         * knows which drawer they want.
         */
        this.searchMatches = this._composeScopedSections(this.searchMatches);

        // A sum, a percentage, a unit conversion or one of the small tools
        // (search-tools.js: a hash, a subnet, a cron line) answers at the top, as the
        // first row; Enter copies the answer. Only for a plain question: the
        // command, finder, global and assistant modes (a leading =) keep their own words.
        const calc = this.currentScope() === 'all' && !String(this.currentQuery || '').startsWith('@')
            ? (window.SearchCalc?.evaluate?.(this.currentQuery) || window.SearchTools?.evaluate?.(this.currentQuery)) : null;
        if (calc) {
            this.searchMatches = [{
                type: 'finder',
                shortcut: '=',
                name: `${calc.expression} = ${calc.result}`,
                calc: true,
                action: () => this._copyCalcResult(calc.copy),
            }, ...this.searchMatches];
        }

        // No answer yet, but the query may be the start of a tool's command: help type
        // it. A whole word with nothing (or nothing useful) after it goes on top, the
        // first letters of one go under what the bookmarks found.
        if (!calc && this.currentScope() === 'all' && !String(this.currentQuery || '').startsWith('@')) {
            const hints = window.SearchTools?.suggest?.(this.currentQuery) || [];
            this.searchMatches = [...hints.filter((h) => h.top), ...this.searchMatches, ...hints.filter((h) => !h.top)];
        }

        // Always show search interface, even with no matches
        this.showSearch();
        if (this.selectedMatchIndex === -1) {
            // Keep -1 to avoid auto-selection
        } else {
            // Group headers are selectable, and index 0 is now one of them.
            // Left alone, the core flow — type, press Enter — would collapse a
            // group instead of opening the bookmark it was aiming at. Only the
            // fuzzy groups move the selection: the empty state and the inline
            // filters put a header first on purpose.
            /*
             * Counted over the rows the keyboard can land on.
             *
             * selectedMatchIndex indexes matchElements, and the headings the
             * one list puts over each kind are drawn but never pushed there --
             * so a position read off searchMatches is one too far for every
             * heading above it.
             */
            this.selectedMatchIndex = this._fuzzyGroupsApplied
                ? this._firstSelectableIndex((m) => m.type !== 'command-group-header')
                : 0;
        }
        this.renderSearchMatches();
        this._dispatchLauncherFilter();
    }

    /** The scopes the rail lists, in the order it lists them. */
    static SCOPES = [
        { id: 'all', prefix: null, labelKey: 'dashboard.scopeAll', fallback: 'everything' },
        { id: 'bookmarks', prefix: '', labelKey: 'dashboard.scopeBookmarks', fallback: 'bookmarks' },
        { id: 'commands', prefix: ':', labelKey: 'dashboard.commandsLabel', fallback: 'commands' },
        { id: 'finders', prefix: '!', labelKey: 'dashboard.findersLabel', fallback: 'finders' },
        { id: 'tags', prefix: '#', labelKey: 'dashboard.tagsLabel', fallback: 'tags' },
        { id: 'recent', prefix: '*', labelKey: 'dashboard.headerRecentsLabel', fallback: 'recents' },
    ];

    /** Sections that are headed in the one list but have no rail tab of their own. */
    static EXTRA_SECTIONS = [
        { id: 'containers', labelKey: 'dashboard.scopeContainers', fallback: 'containers' },
    ];

    /** How many rows of one kind the one list shows before it says "more". */
    static SCOPE_SECTION_CAP = 5;

    /** Which scope the panel is in, read off what is typed. */
    currentScope() {
        const q = this.currentQuery || '';
        if (this._isRecentMode()) return 'recent';
        if (q.startsWith(':')) return 'commands';
        if (q.startsWith('!')) return 'finders';
        if (this._isAssistantMode(q)) return 'assistant';
        if (q.startsWith(SearchComponent.TAG_MODE_QUERY)) return 'tags';
        return 'all';
    }

    /** True while a plain word is being answered by every kind at once. */
    _isUnifiedQuery() {
        const q = this.currentQuery || '';
        if (!q.length) return false;
        if (this.currentScope() !== 'all') return false;
        if (q.startsWith('@')) return false;
        const raw = this._stripModeSwitchPrefix(q).trim();
        if (!raw.length) return false;
        // A half-typed filter (`tag:`) is a search for a filter, not a word.
        return !this._isIncompleteFilterQuery(raw);
    }

    /**
     * Go to one kind, from the rail or from a "more" row.
     *
     * The word already typed is kept: scoping is a narrowing of the question,
     * not a new one -- switching to commands with "inbox" in the line asks the
     * commands about "inbox".
     */
    setScope(scopeId) {
        const scope = SearchComponent.SCOPES.find((sc) => sc.id === scopeId);
        if (!scope) return;
        const word = this._scopeWord();
        this.commandsComponent.resetState();
        if (scope.id === 'all') {
            this.currentQuery = word;
        } else if (scope.id === 'recent') {
            this.currentQuery = SearchComponent.RECENT_MODE_QUERY;
        } else if (scope.id === 'tags') {
            this.currentQuery = SearchComponent.TAG_MODE_QUERY + word;
        } else if (scope.id === 'finders') {
            this.currentQuery = word ? `!${word}` : this.finderModeQuery();
        } else {
            this.currentQuery = `${scope.prefix}${word}`;
        }
        this.selectedMatchIndex = 0;
        this.updateSearch();
    }

    /**
     * The word typed into the current scope, without what the scope itself put
     * in front of it.
     *
     * Only the first character used to come off, so `tag:` travelled along as
     * if it were typed: Shift+Tab from the tags opened finders on `?tag:`, and
     * a finder's own shortcut (`?G foo`) became a tag filter for "G foo".
     */
    _scopeWord() {
        const q = this._stripModeSwitchPrefix(this.currentQuery);
        if (this._isRecentMode(q)) return '';
        if (q.startsWith(SearchComponent.TAG_MODE_QUERY)) {
            return q.slice(SearchComponent.TAG_MODE_QUERY.length).trim();
        }
        if (q.startsWith('!')) {
            // Before the space a finder query is its shortcut, after it the text.
            const rest = q.slice(1).replace(/^ /, '');
            const space = rest.indexOf(' ');
            return (space >= 0 ? rest.slice(space + 1) : rest).trim();
        }
        return q.replace(/^:/, '').trim();
    }

    /**
     * The next scope along the rail, wrapping.
     *
     * The rail's own order, which is not quite the list of scopes: bookmarks
     * is a heading in the one list rather than a rail entry -- "everything"
     * already answers with them -- so Tab would otherwise stop on a rung that
     * looks exactly like the one before it.
     */
    stepScope(direction = 1) {
        const order = SearchComponent.SCOPES
            .filter((sc) => sc.id !== 'bookmarks')
            .map((sc) => sc.id);
        const at = Math.max(0, order.indexOf(this.currentScope()));
        const next = (at + direction + order.length) % order.length;
        this.setScope(order[next]);
    }

    /**
     * What the rail says: which kind the panel is in, and how many of each kind
     * the query answers. Only the counts that were actually worked out are
     * printed -- a number nobody counted is worse than no number.
     */
    _syncScopeRail() {
        const rail = document.getElementById('search-scope-rail');
        if (!rail) return;
        const counts = new Map();
        this.searchMatches.forEach((match) => {
            if (match.type === 'scope-section') counts.set(match.scope, Number(match.count) || 0);
        });
        if (!counts.size && this.currentQuery.length) {
            /*
             * One kind fills the panel, so the count is what is on screen --
             * the results themselves, not the headings over them or the chip
             * row of recent queries.
             */
            const furniture = new Set(['command-group-header', 'group-more', 'history-chips', 'command-chips', 'mode-hint']);
            counts.set(
                this.currentScope(),
                this.searchMatches.filter((match) => !furniture.has(match.type)).length,
            );
        }
        const all = [...counts.values()].reduce((sum, n) => sum + n, 0);
        rail.querySelectorAll('.search-scope-count').forEach((el) => {
            const scope = el.dataset.scopeCount;
            if (!scope) { el.textContent = ''; return; }
            const value = scope === 'all' ? all : counts.get(scope);
            el.textContent = value ? String(value) : '';
            el.closest('.search-scope')?.classList.toggle(
                'is-empty',
                this.currentQuery.length > 0 && !value && scope !== 'all' && scope !== 'recent' && scope !== 'assistant',
            );
        });
    }

    /** Rows the keyboard never lands on, so they do not count towards a position. */
    static UNSELECTABLE_TYPES = new Set(['scope-section']);

    /**
     * Where the first row answering `test` sits, counted the way the keyboard
     * counts: headings drawn between the rows are skipped rather than numbered.
     */
    _firstSelectableIndex(test) {
        let index = 0;
        for (const match of this.searchMatches) {
            if (SearchComponent.UNSELECTABLE_TYPES.has(match.type)) continue;
            if (test(match)) return index;
            index += 1;
        }
        return 0;
    }

    /**
     * How many results a run of rows stands for.
     *
     * The rows are not the results: group headings, "N more" and filter
     * completions sit among them, and a closed group or a capped one holds
     * results that are not drawn. The heading counted rows, so it read 17
     * over twelve bookmarks.
     */
    _resultCount(rows) {
        let count = 0;
        rows.forEach((row) => {
            if (row.type === 'command-group-header') {
                // An open group's rows are counted one by one below it.
                if (!row.expanded && row.groupId !== 'inline_filters') count += Number(row.count) || 0;
            } else if (row.type === 'group-more' || row.type === 'mode-hint') {
                // The hint stands for the bookmarks a name search would find.
                count += Number(row.count) || 0;
            } else if (row.type !== 'filter-completion') {
                count += 1;
            }
        });
        return count;
    }

    /** A heading in the one list: read, never selected. */
    _sectionHead(scopeId, count) {
        const scope = SearchComponent.SCOPES.find((s) => s.id === scopeId)
            || SearchComponent.EXTRA_SECTIONS.find((s) => s.id === scopeId);
        return {
            type: 'scope-section',
            scope: scopeId,
            label: this._scopeLabel(scope),
            count,
        };
    }

    _scopeLabel(scope) {
        if (!scope) return '';
        const value = this.language?.t?.(scope.labelKey);
        return value && value !== scope.labelKey ? value : scope.fallback;
    }

    /**
     * Stack the kinds under their own heading, each capped.
     *
     * The bookmark rows keep the shape they already had -- their own fuzzy
     * groups and filter completions included -- and the other kinds are added
     * after them, so nothing about a bookmark search changes except what now
     * follows it.
     */
    _composeScopedSections(bookmarkMatches) {
        if (!this._isUnifiedQuery()) return bookmarkMatches;
        /*
         * Nothing matched at all, and that has its own answer already: the
         * no-match panel names what was typed and offers the finders and the
         * way to save it as a bookmark. Stacking one heading over one finder
         * row here would replace that with something thinner.
         */
        const cap = SearchComponent.SCOPE_SECTION_CAP;
        const query = this._stripModeSwitchPrefix(this.currentQuery).trim();
        const containers = this._dockerContainerMatches(query, cap);
        if (!bookmarkMatches.length) {
            // A container alone still answers: a word that names a container
            // and no bookmark is not a miss.
            if (!containers.length) return bookmarkMatches;
            return [this._sectionHead('containers', containers.length), ...containers];
        }
        const out = [];

        if (bookmarkMatches.length) {
            out.push(this._sectionHead('bookmarks', this._resultCount(bookmarkMatches)));
            out.push(...bookmarkMatches);
        }

        const commands = this.commandsComponent?.matchCommandNames?.(query, cap) || [];
        if (commands.length) {
            const total = this.commandsComponent.countCommandNames(query);
            out.push(this._sectionHead('commands', total));
            out.push(...commands);
            if (total > commands.length) {
                out.push({ type: 'scope-more', scope: 'commands', rest: total - commands.length });
            }
        }

        const finders = this._unifiedFinderMatches(query, cap);
        if (finders.length) {
            out.push(this._sectionHead('finders', finders.length));
            out.push(...finders);
        }

        if (containers.length) {
            out.push(this._sectionHead('containers', containers.length));
            out.push(...containers);
        }

        return out.length ? out : bookmarkMatches;
    }

    /**
     * The finders a word reaches: the ones whose name it matches, and -- when
     * there is exactly one -- the offer to take the word straight there.
     */
    _unifiedFinderMatches(query, cap) {
        const finders = this.findersComponent;
        if (!finders || !Array.isArray(finders.finders) || !finders.finders.length) return [];
        const suggestions = (finders.getFinderSuggestions?.(query, cap) || [])
            .map((match) => ({ ...match, scope: 'finders' }));
        if (suggestions.length) return suggestions;

        // Nothing matched by name, so what is on offer is the search itself.
        const only = finders.finders.length === 1 ? finders.finders[0] : null;
        if (!only) return [];
        return [{
            name: only.name,
            shortcut: `!${String(only.shortcut || '').toUpperCase()}`,
            searchText: query,
            url: String(only.searchUrl || '').replace('%s', encodeURIComponent(query)),
            meta: finders.getFinderMeta?.(only) || null,
            action: () => finders.openFinder(only, query),
            type: 'finder',
            scope: 'finders',
        }];
    }

    _dispatchLauncherFilter() {
        const canonicalUrl = (raw) => {
            if (typeof BookmarkUrlUtils !== 'undefined' && typeof BookmarkUrlUtils.canonicalBookmarkURLKey === 'function') {
                return BookmarkUrlUtils.canonicalBookmarkURLKey(raw);
            }
            return String(raw || '').trim();
        };
        const urls = new Set(
            this.searchMatches
                .filter(m => m.type === 'bookmark' && m.bookmark && m.bookmark.url)
                .map(m => canonicalUrl(m.bookmark.url))
        );
        document.dispatchEvent(new CustomEvent('nextdash:launcher-filter', {
            detail: { active: this.currentQuery.length > 0, urls }
        }));
    }

    _syncDashboardInert() {
        window.FocusTrapUtils?.syncDashboardInert?.();
    }

    focusSearchPanel() {
        if (!this.searchActive) {
            return;
        }
        if (window.MobileExperience?.isMobileLayout?.()) {
            const mobileInput = document.getElementById('search-input-mobile');
            if (mobileInput) {
                mobileInput.focus({ preventScroll: true });
            }
            return;
        }
        const selected = this.matchElements[this.selectedMatchIndex];
        if (selected && typeof selected.focus === 'function') {
            selected.focus({ preventScroll: true });
            return;
        }
        const modeTab = document.querySelector('#shortcut-search .search-mode-tab.active')
            || document.querySelector('#shortcut-search .search-mode-tab');
        if (modeTab && typeof modeTab.focus === 'function') {
            modeTab.focus({ preventScroll: true });
        }
    }

    /**
     * Mark a search session open: the flag, the element to hand focus back to,
     * and the grid cursor released.
     *
     * Separate from showSearch() because the two moments are not the same one.
     * A query starts on the first keystroke; the overlay is drawn a debounce
     * later. Everything that asks "is the reader typing a query" has to be told
     * at the first moment, or it answers for the state before it.
     */
    _beginSearchSession() {
        if (this.searchActive) return;
        this._searchOpenerElement = document.activeElement;
        // Remembered before the selection is cleared, because clearing it is
        // what loses the row -- closeSearch() puts the cursor back there.
        const nav = window.dashboardInstance?.keyboardNavigation;
        this._gridCursorBeforeSearch = Number.isFinite(nav?.currentIndex) ? nav.currentIndex : -1;
        // A search opened with > or from a cursor on the grid is a search: a
        // bookmark's shortcut shows up in the results and does not open on its
        // own. Only typing with no cursor and no > opens a shortcut directly.
        this._holdShortcuts = this._openedByChevron === true || this._gridCursorBeforeSearch >= 0;
        this._openedByChevron = false;
        this._searchSessionOpen = true;
        nav?.clearSelection?.({ restoreFocus: false });
        // The open event is fired from _trackModeOpen(), which knows whether this
        // is a plain search, commands, or finders — see updateSearch().
        this.searchActive = true;
        this._refreshDockerIndex();
    }

    /**
     * Containers answer search from a cache, because search is synchronous and
     * the daemon is not. Filled when the panel opens; if the names arrive after
     * the first keystroke, the query runs again so they are not missed.
     */
    _refreshDockerIndex() {
        const index = window.DockerSearchIndex;
        if (!index?.refresh) return;
        const before = index.containers().length;
        void index.refresh().then((list) => {
            if (!this.searchActive || !this.currentQuery) return;
            if ((list?.length || 0) === before) return;
            // A refresh in the background, not a new query: the row the
            // reader moved to stays selected.
            const picked = this.selectableMatches[this.selectedMatchIndex];
            this.updateSearch();
            if (!picked) return;
            const again = this.selectableMatches.findIndex((m) => m === picked
                || (picked.bookmark && m.bookmark === picked.bookmark)
                || (m.type === picked.type && m.shortcut === picked.shortcut && m.name === picked.name));
            if (again >= 0 && again !== this.selectedMatchIndex) {
                this.selectedMatchIndex = again;
                this.updateSelectionHighlight();
            }
        }).catch(() => {});
    }

    /** Container rows for one query, shaped like any other match. */
    _dockerContainerMatches(query, cap) {
        const index = window.DockerSearchIndex;
        if (!index?.match) return [];
        return index.match(query, cap).map((container) => {
            const port = (container.ports || []).find((p) => p && p.public);
            return {
                type: 'docker-container',
                scope: 'containers',
                name: container.name,
                shortcut: container.state === 'running' ? 'UP' : String(container.state || '').toUpperCase(),
                meta: [container.image, port ? String(port.public) : ''].filter(Boolean).join(' · '),
                container,
                action: () => window.dashboardInstance?.docker?.openDockerView?.({ select: container.name }),
            };
        });
    }

    showSearch() {
        // On a phone the words typed are names: a query is a search of the
        // bookmarks, and a shortcut needs the / in front. The other way round (the
        // desktop default) a word that is no shortcut found nothing and said
        // "press / to search names", a key a phone does not have.
        // Only when the panel opens: updateSearch calls this on every keystroke, and
        // the mode a reader switched to in the session must stay.
        if (!this.searchActive && window.MobileExperience?.isPhoneLayout?.() === true) {
            this.interleaveMode = true;
        }
        this._beginSearchSession();
        // Started at the control that opened it, when there was one: see
        // ModalOrigin in modal.js.
        const container = document.querySelector('#shortcut-search .search-container');
        if (container && !container.classList.contains('from-origin')) {
            window.ModalOrigin?.applyTo?.(container);
        }
        this.searchActive = true;
        const searchElement = document.getElementById('shortcut-search');
        const queryElement = document.getElementById('search-query');
        const mobileInput = document.getElementById('search-input-mobile');

        if (searchElement && queryElement) {
            this.updateModeIndicator();
            queryElement.textContent = this._displayQuery();
            // Auto-scroll to the right to keep the cursor position visible
            queryElement.scrollLeft = queryElement.scrollWidth;
            searchElement.classList.add('show');
            this._syncDashboardInert();
            
            // Prevent body scroll. The refcount handles the overlap with an open
            // modal, which the old "only if not already hidden" guard could not:
            // it skipped the lock entirely and then had nothing to restore.
            if (!this.scrollLockToken) {
                this.scrollLockToken = window.ScrollLock?.acquire('search-overlay') ?? null;

                // Prevent scroll events outside the search modal
                this.preventScrollHandler = (e) => {
                    const searchElement = document.getElementById('shortcut-search');
                    if (searchElement && !searchElement.contains(e.target)) {
                        e.preventDefault();
                    }
                };
                document.body.addEventListener('touchmove', this.preventScrollHandler, { passive: false });
                document.body.addEventListener('wheel', this.preventScrollHandler, { passive: false });
            }
            
            // Focus mobile input to show keyboard (mobile layout only)
            if (mobileInput && window.MobileExperience?.isMobileLayout?.()) {
                mobileInput.value = this._displayQuery();
                mobileInput.focus();
            }

            requestAnimationFrame(() => {
                this.focusSearchPanel();
            });
        }
    }

    closeSearch() {
        // One record per search session, sent as it ends, rather than one per
        // keystroke: query and result count are both still moving while the
        // reader is typing, and "did it end in an open" cannot be known until
        // now anyway.
        const query = String(this.currentQuery || '').trim();
        // A session that asked the web is left out: that query went to the
        // engine on purpose, and to nowhere else.
        // A question for the assistant is left out for the same reason.
        if (query && !this._webSearchRanThisSession && !/^:ask(\s|$)/i.test(query) && !query.startsWith('=')) {
            window.nextdashTrackSearch?.(query, this._lastSearchResultCount || 0, Boolean(this._searchOpened));
        }
        this._webSearchRanThisSession = false;
        this._webAbort?.abort();
        this._webAbort = null;
        this._web = null;
        window.SearchWeb?.closePreview?.(this);
        this._searchOpened = false;
        // The row ':' was pressed on belongs to this session only.
        if (this.commandsComponent) this.commandsComponent.contextBookmark = null;
        if (this._debounceTimer) {
            clearTimeout(this._debounceTimer);
            this._debounceTimer = null;
        }
        // A pending "open after a pause" belongs to the query that is being
        // abandoned here.
        this.cancelPendingShortcutOpen();
        this.searchActive = false;
        this._holdShortcuts = false;
        // Read again next time: a category may have been renamed by then.
        this._pageCategories = null;
        // Reset so reopening the same mode counts as a new open.
        this._lastTrackedMode = null;
        this.emptyStateExpandedGroups.clear();
        this.rowActions = null;
        this._usuallyNowPick = null;
        this.searchGroupsShowAll.clear();
        document.dispatchEvent(new CustomEvent('nextdash:launcher-filter', { detail: { active: false, urls: new Set() } }));
        this.resetQuery();
        // resetQuery clears the state; the prompt is a separate element and used
        // to keep showing the query that had just been abandoned — so Escape
        // read as "did nothing" until the next key replaced the text.
        const queryElement = document.getElementById('search-query');
        if (queryElement) {
            queryElement.textContent = '';
        }
        this.updateModeIndicator();
        const searchElement = document.getElementById('shortcut-search');
        const mobileInput = document.getElementById('search-input-mobile');

        if (searchElement) {
            searchElement.classList.remove('show');
            searchElement.querySelector('.search-container')?.classList.remove('from-origin');
        }
        this._syncDashboardInert();

        
        // Restore body scroll only if this component changed it
        if (this.scrollLockToken) {
            window.ScrollLock?.release(this.scrollLockToken);
            this.scrollLockToken = null;
        }
        
        // Remove scroll prevention
        if (this.preventScrollHandler) {
            document.body.removeEventListener('touchmove', this.preventScrollHandler);
            document.body.removeEventListener('wheel', this.preventScrollHandler);
            this.preventScrollHandler = null;
        }
        
        // Blur mobile input to hide keyboard
        if (mobileInput) {
            mobileInput.blur();
            mobileInput.value = '';
        }
        
        // Clear the displayed matches
        this.renderSearchMatches();

        const opener = this._searchOpenerElement;
        this._searchOpenerElement = null;
        /*
         * Only a session that was open has focus to give back.
         *
         * closeSearch() is called on every Escape the panel might have been
         * open for -- it is cheaper than asking first -- so without this the
         * key moved focus to #search-button on a dashboard where search had
         * never been opened at all, and (since this block now puts the cursor
         * on the grid) re-selected a row the same Escape had just dropped.
         */
        const hadSession = this._searchSessionOpen === true;
        this._searchSessionOpen = false;
        if (!hadSession) {
            this._gridCursorBeforeSearch = -1;
            return;
        }
        /*
         * On the dashboard, focus belongs to the grid rather than to the button
         * the panel was opened from.
         *
         * Handing it back to #search-button left the ring on a header icon with
         * nothing selected underneath it: the next arrow key started from the
         * top of the page, and the row the reader had been on was gone. The row
         * they were on comes back; a reader who had not picked one gets the
         * first row on the page.
         */
        const cursor = this._gridCursorBeforeSearch;
        this._gridCursorBeforeSearch = -1;
        /*
         * A search typed from nowhere gives nothing back.
         *
         * With no row picked and no control that opened the panel -- the reader
         * just started typing -- there is no focus to restore. Putting the cursor
         * on the first row after Escape marked a row the reader never chose and
         * turned j and k into steps through the grid again. Focus stays off the
         * grid, as it was.
         */
        if (cursor < 0 && (!opener || opener === document.body)) {
            const active = document.activeElement;
            if (active && active !== document.body && active.closest?.('#shortcut-search')) {
                active.blur();
            }
            return;
        }
        const nav = window.dashboardInstance?.keyboardNavigation;
        if (
            window.dashboardInstance?.isBookmarksView?.() === true
            && !this.isAppModalOpen()
            && nav?.focusRowAfterOverlay?.(cursor)
        ) {
            return;
        }
        const fallback = document.getElementById('search-button');
        if (window.FocusTrapUtils?.focusIfConnected) {
            window.FocusTrapUtils.focusIfConnected(opener, fallback);
        } else if (opener?.isConnected && typeof opener.focus === 'function') {
            opener.focus({ preventScroll: true });
        } else if (fallback?.focus) {
            fallback.focus({ preventScroll: true });
        }
    }

    updateSelectionHighlight() {
        const isDesktopSearch = this.searchActive
            && window.MobileExperience?.isMobileLayout?.() !== true;
        // Update keyboard-selected class on existing elements
        this.matchElements.forEach((element, index) => {
            element.querySelectorAll('.search-history-chip.keyboard-selected-chip').forEach((chip) => {
                chip.classList.remove('keyboard-selected-chip');
            });
            const selected = index === this.selectedMatchIndex;
            element.setAttribute('tabindex', selected ? '0' : '-1');
            if (selected) {
                element.classList.add('keyboard-selected');
                const match = this.selectableMatches[index];
                if (this.isChipMatch(match)) {
                    const chips = element.querySelectorAll('.search-history-chip');
                    const chip = chips[this.selectedChipIndex] || chips[0];
                    if (chip) {
                        chip.classList.add('keyboard-selected-chip');
                    }
                }
                // Scroll the selected element into view (only vertical scroll)
                element.scrollIntoView({
                    behavior: 'instant',
                    block: 'nearest'
                    // No 'inline' option to prevent horizontal scrolling
                });
                if (isDesktopSearch && typeof element.focus === 'function') {
                    element.focus({ preventScroll: true });
                }
            } else {
                element.classList.remove('keyboard-selected');
            }
        });

        // Force horizontal scroll position to 0 to prevent drift
        const matchesContainer = document.getElementById('search-matches');
        if (matchesContainer) {
            matchesContainer.scrollLeft = 0;
        }

        // Announce selected item to screen readers
        const announceEl = document.getElementById('search-result-announce');
        if (announceEl && this.matchElements.length > 0) {
            const match = this.selectableMatches[this.selectedMatchIndex];
            let label = match?.bookmark?.name || match?.name || '';
            if (this.isChipMatch(match)) {
                const queries = match.queries || [];
                label = queries[this.selectedChipIndex] || queries[0] || label;
            }
            const pos = this.dashboardLabel('searchAnnouncePosition', '{n} of {total}', {
                n: this.selectedMatchIndex + 1,
                total: this.matchElements.length,
            });
            announceEl.textContent = label ? `${label}, ${pos}` : pos;
        }
    }

    resetQuery() {
        this.cancelPendingShortcutOpen();
        this.currentQuery = '';
        this._pastedQuery = false;
        this.searchMatches = [];
        this.selectedMatchIndex = 0;
        this.selectedChipIndex = 0;
        this.matchElements = []; // Clear element references
        this.selectableMatches = [];
    }

    updateModeIndicator() {
        const prefix = document.querySelector('.search-prefix');
        if (!prefix) return;
        const q = this.currentQuery;
        let mode, label;
        if (q.startsWith(':')) {
            mode = 'command';
            label = this.language ? this.language.t('dashboard.searchModeCommand', 'CMD') : 'CMD';
        } else if (q.startsWith('!')) {
            mode = 'finder';
            label = this.language ? this.language.t('dashboard.searchModeFinder', 'FIND') : 'FIND';
        } else if (this._isAssistantMode(q)) {
            mode = 'assistant';
            label = this.dashboardLabel('searchModeAssistant', 'ASK');
        } else if (this._isRecentMode(q)) {
            mode = 'recent';
            label = this.language ? this.language.t('dashboard.searchModeRecent', 'RECENT') : 'RECENT';
        } else if (q === SearchComponent.TAG_MODE_QUERY || q.startsWith('tag:')) {
            mode = 'tag';
            label = this.language ? this.language.t('dashboard.searchModeTag', 'TAGS') : 'TAGS';
        } else if (q.startsWith('@')) {
            mode = 'global';
            label = this.language ? this.language.t('dashboard.searchModeGlobal', 'ALL') : 'ALL';
        } else if (this._hasModeSwitchPrefix(q) && this.interleaveMode) {
            mode = 'fuzzy';
            label = this.language ? this.language.t('dashboard.searchModeFuzzy', 'FUZZY') : 'FUZZY';
        } else {
            mode = 'search';
            label = this.language ? this.language.t('dashboard.searchModeSearch', 'SEARCH') : 'SEARCH';
        }
        prefix.dataset.mode = mode;
        prefix.textContent = label;

        // The key that starts this mode, in front of the mode itself: > search,
        // : commands, ? finders, @ everywhere. Typing a bare letter still
        // searches — this says which key gets you here on purpose, and which one
        // to press when a single-letter bookmark shortcut would fire instead.
        const chevron = document.querySelector('.search-chevron');
        if (chevron) {
            const KEYS = { search: '>', command: ':', finder: '!', global: '@', fuzzy: '/', tag: '#', recent: '*', assistant: '=' };
            chevron.textContent = KEYS[mode] || '>';
            chevron.dataset.mode = mode;
        }

        // A query you can see is a query you can clear.
        const clear = document.getElementById('search-clear');
        if (clear) {
            clear.hidden = q.length === 0;
        }

        // Sync mode tab active state
        document.querySelectorAll('.search-mode-tab').forEach(tab => {
            // The cheat-sheet pill is a door, not a mode: it never becomes the
            // state the panel is in, so it carries no pressed state to sync.
            if (tab.classList.contains('search-mode-tab--door')) return;
            const isActive = tab.dataset.mode === mode;
            tab.classList.toggle('active', isActive);
            tab.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    /*
     * The list, then the web section under it.
     *
     * The core has half a dozen early returns (no matches, no finders, …) and
     * the web section belongs under every one of them -- a query nothing on the
     * dashboard matches is the one most worth asking the web about.
     */
    renderSearchMatches() {
        this._renderSearchMatchesCore();
        this._appendWebSection();
        // A render can drop the selected row -- the entry row gives way to the
        // loading state -- and an index past the end made Enter throw.
        if (this.selectedMatchIndex >= this.selectableMatches.length) {
            this.selectedMatchIndex = this.selectableMatches.length - 1;
        }
        // No selection belongs to a web search still loading for this query.
        // Once the query is edited, that search is not what the list shows, so
        // the list gets its first row back -- or Enter would do nothing.
        const loadingThisQuery = this._web?.status === 'loading' && this._web.query === this._webQuery();
        if (this.selectedMatchIndex < 0 && !loadingThisQuery && this.selectableMatches.length > 0) {
            this.selectedMatchIndex = 0;
        }
        this.updateSelectionHighlight();
        // An open preview follows the list it sits beside, or goes.
        window.SearchWeb?.syncPreview?.(this);
        // With no row left to select, the focused row was removed and focus
        // fell to the body; the web section holds it until results arrive.
        const section = document.querySelector('#search-matches .search-web');
        if (section && this.searchActive && this.selectedMatchIndex < 0
                && window.MobileExperience?.isMobileLayout?.() !== true
                && (!document.activeElement || document.activeElement === document.body)) {
            section.setAttribute('tabindex', '-1');
            section.focus({ preventScroll: true });
        }
    }

    _renderSearchMatchesCore() {
        // Captured here rather than recomputed at flush time: this is the one
        // place every branch of updateSearch() converges on before painting,
        // so it is the count the reader actually saw.
        this._lastSearchResultCount = this.searchMatches.length;
        const matchesContainer = document.getElementById('search-matches');
        if (!matchesContainer) return;
        // The list is drawn again below, which takes the unfolded actions with it.
        this.rowActions = null;

        this.updateModeIndicator();
        matchesContainer.innerHTML = '';
        this.matchElements = []; // Reset element references
        this.selectableMatches = [];

        if (this.searchMatches.length === 0) {
            /*
             * Finders with none set up.
             *
             * The generic branch below reads an empty result as "nothing
             * matched what you typed" and offers to save it as a bookmark --
             * but on a bare "?" nothing was typed, and there is nothing to
             * match against because no finder exists yet. Saying so, with the
             * way to fix it, beats "No matches found ?".
             */
            if (this.currentQuery.startsWith('!')
                && !this.findersComponent?.finders?.length) {
                const t = (key, fallback) => (this.language ? (this.language.t(key) || fallback) : fallback);

                const none = document.createElement('div');
                none.className = 'search-match search-no-match-header';
                none.innerHTML = `
                    <span class="search-match-name">
                        <span class="search-no-match-label">${t('dashboard.findersNoneTitle', 'No finders set up yet')}</span>
                        <span class="search-no-match-query">${this._escHtml(t('dashboard.findersNoneBody', 'A finder searches another site straight from here.'))}</span>
                    </span>
                `;
                matchesContainer.appendChild(none);

                const add = document.createElement('div');
                add.className = 'search-match search-hint-entry';
                add.innerHTML = `
                    <span class="search-match-shortcut search-hint-shortcut">${this._escHtml(t('dashboard.findersNoneCta', 'Add'))}</span>
                    <span class="search-match-name search-hint-name">${this._escHtml(t('dashboard.findersNoneAction', 'Add a finder in Config → Finders'))}</span>
                `;
                const openFinderConfig = async () => {
                    this.closeSearch();
                    await window.dashboardInstance?.config?.openConfigView?.('finders');
                };
                add.addEventListener('click', openFinderConfig);
                this.matchElements.push(add);
                // 'hint-finder', the type selectCurrentMatch runs the action
                // for: as 'hint' it fell through to openBookmark(undefined).
                this.selectableMatches.push({ action: openFinderConfig, type: 'hint-finder' });
                matchesContainer.appendChild(add);
                this.selectedMatchIndex = 0;
                this.updateSelectionHighlight();
                return;
            }

            // Show empty container when no matches (no message when opened from button)
            if (this.currentQuery.length > 0) {
                const t = (key, fallback) => this.language ? (this.language.t(key) || fallback) : fallback;
                // What was typed, without the finder prefix: it is the mode, not
                // part of the words, and it must not reach the page or the engine.
                const typed = this.currentQuery.trim();
                const q = typed.startsWith('!') ? typed.slice(1).trim() : typed;

                // Header: no matches
                const noMatchElement = document.createElement('div');
                noMatchElement.className = 'search-match search-no-match-header';
                noMatchElement.innerHTML = `
                    <span class="search-match-name">
                        <span class="search-no-match-label">${t('dashboard.noMatchesFound', 'No matches found')}</span>
                        <span class="search-no-match-query">&ldquo;${this._escHtml(q.slice(0, 40))}&rdquo;</span>
                    </span>
                `;
                matchesContainer.appendChild(noMatchElement);

                // Hint: add as new bookmark via :new
                const newHint = document.createElement('div');
                newHint.className = 'search-match search-hint-entry';
                newHint.innerHTML = `
                    <span class="search-match-shortcut search-hint-shortcut">:new</span>
                    <span class="search-match-name search-hint-name">${t('dashboard.hintAddBookmark', 'Add as new bookmark')}</span>
                `;
                const hintNewAction = () => {
                    const handler = this.commandsComponent?.newCommandHandler;
                    if (handler) {
                        handler.openModal({ url: q });
                        this.closeSearch();
                        return;
                    }
                    this.currentQuery = `:new ${q}`;
                    this.updateSearch();
                    const input = document.getElementById('search-input-mobile');
                    if (input) {
                        input.value = this._displayQuery();
                        input.focus();
                    }
                };
                newHint.addEventListener('click', hintNewAction);
                matchesContainer.appendChild(newHint);
                this.matchElements.push(newHint);
                this.selectableMatches.push({ type: 'hint-new', action: hintNewAction });

                // Hint: search with top finders if any exist (up to 3, sorted by use
                // count) -- gated on the setting, like every other place that
                // offers finders from plain search. Without this check the
                // hints stayed on screen even with "Include finders in search"
                // switched off.
                if (this.settings.includeFindersInSearch
                    && Array.isArray(this.finders) && this.finders.length > 0) {
                    const topFinders = [...this.finders]
                        .filter((f) => f.shortcut && f.shortcut.trim())
                        .sort((a, b) => {
                            const byCount = Number(b.useCount || 0) - Number(a.useCount || 0);
                            return byCount !== 0 ? byCount : Number(b.lastUsed || 0) - Number(a.lastUsed || 0);
                        })
                        .slice(0, 3);
                    topFinders.forEach((finder) => {
                        const finderShortcut = finder.shortcut.toUpperCase();
                        const finderShortcutHtml = this._escHtml(finderShortcut);
                        const finderHint = document.createElement('div');
                        finderHint.className = 'search-match search-hint-entry';
                        finderHint.innerHTML = `
                            <span class="search-match-shortcut search-hint-shortcut">!${finderShortcutHtml}</span>
                            <span class="search-match-name search-hint-name">${t('dashboard.hintSearchFinder', 'Search on')} ${this._escHtml(finder.name || finderShortcut)}</span>
                        `;
                        const hintFinderAction = () => {
                            this.recordSearchHistory(this.currentQuery);
                            this.findersComponent.openFinder(finder, q);
                            this.closeSearch();
                        };
                        finderHint.addEventListener('click', hintFinderAction);
                        matchesContainer.appendChild(finderHint);
                        this.matchElements.push(finderHint);
                        this.selectableMatches.push({ type: 'hint-finder', action: hintFinderAction });
                    });
                }
            } else {
                const noRecentElement = document.createElement('div');
                noRecentElement.className = 'search-match';
                noRecentElement.innerHTML = `
                    <span class="search-match-shortcut">↺</span>
                    <span class="search-match-name">${this.searchHistory.length > 0 ? (this.language ? this.language.t('dashboard.recentSearches') || 'Recent searches' : 'Recent searches') : (this.language ? this.language.t('dashboard.noRecentSearches') || 'No recent searches' : 'No recent searches')}</span>
                `;
                matchesContainer.appendChild(noRecentElement);
                this.matchElements.push(noRecentElement);
                this.selectableMatches.push({ type: 'no-recent' });
            }
            return;
        }

        // Use DocumentFragment for batch DOM operations (improves performance)
        const fragment = document.createDocumentFragment();

        /*
         * The last four, as tiles over the list.
         *
         * Nine times in ten the thing you open from recents is one of the last
         * few, and a row is a poor target for that: it is a line of text among
         * twenty identical lines. The four newest get a box, a name and the
         * time they were opened; everything older stays a row. Both kinds are
         * pushed into matchElements in order, so the keys count them as one
         * list -- see navigateMatches().
         */
        const tiles = this._recentTilesActive()
            ? (() => {
                const band = document.createElement('div');
                band.className = 'search-recent-tiles';
                fragment.appendChild(band);
                return band;
            })()
            : null;
        
        this.searchMatches.forEach((match) => {
            if (match.type === 'command-group-header') {
                const mySelectableIndex = this.matchElements.length;
                const headerEl = document.createElement('div');
                const selectedClass = mySelectableIndex === this.selectedMatchIndex ? ' keyboard-selected' : '';
                headerEl.className = `search-command-group-header${selectedClass}`;
                headerEl.setAttribute('tabindex', mySelectableIndex === this.selectedMatchIndex ? '0' : '-1');
                headerEl.innerHTML = `
                    <span class="search-command-group-arrow">${match.expanded ? '▾' : '▸'}</span>
                    <span class="search-command-group-label">${this._escHtml(match.label)}</span>
                    <span class="search-command-group-count">${match.count}</span>
                `;
                headerEl.addEventListener('click', () => {
                    if (match._emptyStateGroup) {
                        this.toggleEmptyStateGroup(match._emptyStateGroup);
                    } else {
                        this.commandsComponent.toggleGroup(match.groupId);
                    }
                    this.updateSearch();
                });
                this._bindMatchKeyboardActivate(headerEl, mySelectableIndex);
                fragment.appendChild(headerEl);
                this.matchElements.push(headerEl);
                this.selectableMatches.push(match);
                return;
            }

            /*
             * A heading, not a row: it says what the rows under it are and how
             * many there are in all. Never pushed into matchElements, so the
             * arrow keys walk results rather than stopping on the furniture.
             */
            if (match.type === 'scope-section') {
                const head = document.createElement('div');
                head.className = 'search-scope-section';
                head.innerHTML = `
                    <span class="search-scope-section-label">${this._escHtml(match.label)}</span>
                    <span class="search-scope-section-count">${Number(match.count) || 0}</span>
                `;
                fragment.appendChild(head);
                return;
            }

            // The tail of a capped section: what is left, and the way to all of it.
            if (match.type === 'scope-more') {
                const mySelectableIndex = this.matchElements.length;
                const moreEl = document.createElement('div');
                const selectedClass = mySelectableIndex === this.selectedMatchIndex ? ' keyboard-selected' : '';
                moreEl.className = `search-scope-more${selectedClass}`;
                moreEl.setAttribute('tabindex', mySelectableIndex === this.selectedMatchIndex ? '0' : '-1');
                const scope = SearchComponent.SCOPES.find((sc) => sc.id === match.scope);
                const label = this.dashboardLabel('scopeMore', '{n} more in {scope}')
                    .replace('{n}', String(match.rest))
                    .replace('{scope}', this._scopeLabel(scope));
                moreEl.innerHTML = `
                    <span class="search-scope-more-label">${this._escHtml(label)}</span>
                    <span class="search-scope-more-key">${this._escHtml(scope?.prefix || '')}</span>
                `;
                const open = () => this.setScope(match.scope);
                moreEl.addEventListener('click', open);
                this._bindMatchKeyboardActivate(moreEl, mySelectableIndex);
                fragment.appendChild(moreEl);
                this.matchElements.push(moreEl);
                this.selectableMatches.push({ ...match, action: open });
                return;
            }

            // The tail of a capped group: what is left, and the way to it.
            if (match.type === 'group-more') {
                const mySelectableIndex = this.matchElements.length;
                const moreEl = document.createElement('div');
                const selectedClass = mySelectableIndex === this.selectedMatchIndex ? ' keyboard-selected' : '';
                moreEl.className = `search-group-more command-group-child${selectedClass}`;
                moreEl.setAttribute('tabindex', mySelectableIndex === this.selectedMatchIndex ? '0' : '-1');
                moreEl.innerHTML = `
                    <span class="search-group-more-arrow">▾</span>
                    <span class="search-group-more-label">${this._escHtml(match.label)}</span>
                `;
                moreEl.addEventListener('click', () => {
                    this.showAllInGroup(match.groupId);
                    this.updateSearch();
                });
                this._bindMatchKeyboardActivate(moreEl, mySelectableIndex);
                fragment.appendChild(moreEl);
                this.matchElements.push(moreEl);
                this.selectableMatches.push(match);
                return;
            }

            // Chip strip for history / recent command items
            if (match.type === 'history-chips' || match.type === 'command-chips') {
                const mySelectableIndex = this.matchElements.length;
                const chipRow = document.createElement('div');
                const selectedClass = mySelectableIndex === this.selectedMatchIndex ? ' keyboard-selected' : '';
                chipRow.className = `search-history-chip-row command-group-child${selectedClass}`;
                // Two lists on one line: recent and most used, side by side, each
                // with its own small label. The chips stay one list for the keys.
                const sections = Array.isArray(match.sections) ? match.sections : null;
                if (sections) chipRow.classList.add('search-chip-row--split');
                const columns = [];
                if (sections) {
                    sections.forEach((section) => {
                        const col = document.createElement('div');
                        col.className = 'search-chip-col';
                        const label = document.createElement('span');
                        label.className = 'search-chip-col-label';
                        label.textContent = section.label;
                        const body = document.createElement('div');
                        body.className = 'search-chip-col-chips';
                        col.append(label, body);
                        chipRow.appendChild(col);
                        columns.push({ body, from: columns.reduce((n, c) => n + c.count, 0), count: section.count });
                    });
                }
                match.queries.forEach((q, flatIndex) => {
                    const wrap = document.createElement('div');
                    wrap.className = match.type === 'history-chips'
                        ? 'search-history-chip-wrap'
                        : 'search-history-chip-wrap search-command-chip-wrap';

                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = match.type === 'command-chips'
                        ? 'search-history-chip search-command-chip'
                        : 'search-history-chip';
                    chip.textContent = q;
                    chip.addEventListener('click', () => {
                        this.selectedChipIndex = flatIndex;
                        this.applySelectedChipQuery(match);
                    });
                    wrap.appendChild(chip);

                    if (match.type === 'history-chips') {
                        const removeBtn = document.createElement('button');
                        removeBtn.type = 'button';
                        removeBtn.className = 'search-history-chip-remove';
                        removeBtn.setAttribute('aria-label', this.historyRemoveLabel());
                        removeBtn.textContent = '×';
                        removeBtn.addEventListener('click', (e) => {
                            e.stopPropagation();
                            this.removeSearchHistoryEntry(q);
                            this.updateSearch();
                        });
                        wrap.appendChild(removeBtn);
                    }

                    const home = columns.find((c) => flatIndex >= c.from && flatIndex < c.from + c.count);
                    (home ? home.body : chipRow).appendChild(wrap);
                });
                fragment.appendChild(chipRow);
                chipRow.setAttribute('tabindex', mySelectableIndex === this.selectedMatchIndex ? '0' : '-1');
                this._bindMatchKeyboardActivate(chipRow, mySelectableIndex);
                this.matchElements.push(chipRow);
                this.selectableMatches.push(match);
                return;
            }

            const mySelectableIndex = this.matchElements.length;

            if (tiles && mySelectableIndex < SearchComponent.RECENT_TILE_COUNT) {
                const tile = document.createElement('div');
                tile.className = 'search-recent-tile'
                    + (mySelectableIndex === this.selectedMatchIndex ? ' keyboard-selected' : '');
                tile.setAttribute('tabindex', mySelectableIndex === this.selectedMatchIndex ? '0' : '-1');
                const key = match.shortcut
                    ? `<span class="search-match-shortcut">${this._escHtml(match.shortcut.toUpperCase())}</span>`
                    : '';
                // A bookmark with no icon still holds the slot: without it the
                // key slid to the left of the tile and the band read as two
                // different layouts.
                const icon = this.buildSearchBookmarkIconHtml(match)
                    || '<span class="search-match-favicon-slot" aria-hidden="true"></span>';
                tile.innerHTML = `
                    <span class="search-recent-tile-top">
                        ${icon}
                        ${key}
                    </span>
                    <span class="search-recent-tile-name" title="${this._escHtml(match.name || '')}">${this._escHtml(match.name || '')}</span>
                    <span class="search-recent-tile-when">${this._escHtml(this._relativeWhen(match.lastOpened))}${match.meta ? ` · ${this._escHtml(match.meta)}` : ''}</span>
                `;
                tile.addEventListener('click', () => this.openBookmark(match.bookmark, {
                    resultRank: mySelectableIndex, queryLength: String(this.currentQuery || '').length,
                }));
                this._bindMatchKeyboardActivate(tile, mySelectableIndex);
                tiles.appendChild(tile);
                this.matchElements.push(tile);
                this.selectableMatches.push(match);
                return;
            }

            const matchElement = document.createElement('div');
            const recentClass = match.recent ? ' search-match--recent' : '';
            const baseClass = `search-match${recentClass} ${mySelectableIndex === this.selectedMatchIndex ? 'keyboard-selected' : ''}`;
            const configClass = (match.type === 'config' || match.type === 'colors') ? ' config-entry' : '';
            const commandClass = (match.type === 'command' || match.type === 'command-completion') ? ' command-entry' : '';
            const finderClass = (match.type === 'finder' || match.type === 'finder-completion') ? ' finder-entry' : '';
            const fuzzyClass = (match.type === 'fuzzy' || match.type === 'global-search') ? ' fuzzy-entry' : '';
            const historyClass = match.type === 'history' ? ' history-entry' : '';
            const savedClass = match.type === 'saved-search' ? ' saved-search-entry' : '';
            const filterClass = match.type === 'filter-completion' ? ' filter-completion-entry' : '';
            const isNoticeRow = match.type === 'whats-new' || match.type === 'keyboard-tour';
            const whatsNewClass = isNoticeRow ? ' whats-new-entry' : '';
            // An answer (a sum, a subnet, a cron line) is read whole: it wraps instead of ending in dots.
            const calcClass = match.calc ? ' calc-entry' : '';
            const groupChildClass = (match.groupId || match.type === 'filter-completion' || isNoticeRow) ? ' command-group-child' : '';
            // Set only on rows a command handler explicitly marked as the
            // setting's present value (see _markCurrentRow / _buildOnOffRows
            // in search-commands.js) — most match types never carry it.
            const currentValueClass = match.current === true ? ' is-current-value' : '';
            matchElement.className = baseClass + configClass + commandClass + finderClass + fuzzyClass + historyClass + savedClass + filterClass + whatsNewClass + calcClass + groupChildClass + currentValueClass;
            matchElement.setAttribute('tabindex', mySelectableIndex === this.selectedMatchIndex ? '0' : '-1');
            if (match.type === 'docker-container') {
                matchElement.setAttribute('data-match-type', 'docker-container');
                matchElement.setAttribute('data-state', match.container?.state || '');
            }

            // Get the display name based on match type
            let displayName;
            if (match.type === 'fuzzy' || match.type === 'global-search') {
                displayName = this.fuzzySearchComponent.highlightFuzzyMatch(match.name, match.query);
            } else if (match.type === 'history' || match.type === 'saved-search') {
                displayName = this._escHtml(match.name);
            } else if (match.type === 'bookmark' || match.type === 'config' || match.type === 'colors') {
                displayName = this._highlightQuery(match.bookmark.name, match.query);
            } else if (match.type === 'mode-hint') {
                displayName = this._escHtml(match.label || '');
            } else {
                displayName = this._escHtml(match.name || '');
            }

            // For fuzzy/global search, don't show shortcut span to avoid empty space.
            // The mode hint has no shortcut either: it is a sentence about the
            // search, not a thing that can be opened.
            let shortcutHtml = '';
            if (match.type !== 'fuzzy' && match.type !== 'global-search' && match.type !== 'mode-hint') {
                const rawShortcut = isNoticeRow ? match.shortcut : match.shortcut.toUpperCase();
                const highlightedShortcut = match.query
                    ? this._highlightQuery(rawShortcut, match.query.toUpperCase())
                    : this._escHtml(rawShortcut);
                shortcutHtml = `<span class="search-match-shortcut">${highlightedShortcut}</span>`;
            }
            const bookmarkIconHtml = this.buildSearchBookmarkIconHtml(match);
            
            const finderUseBadge = (match.type === 'finder-completion' && match.useCount > 0)
                ? `<span class="search-match-use-count">${match.useCount}</span>`
                : '';

            const currentValueBadge = match.current === true
                ? `<span class="search-match-current-badge">${this._escHtml(this.language?.t('commands.currentBadge') || 'current')}</span>`
                : '';

            /*
             * Search is the only place outside its own view where a kept
             * bookmark turns up, so the row has to say where it came from --
             * otherwise the reader opens it, looks for it on the page it
             * seemed to belong to, and does not find it.
             */
            const unsortedBadge = this._isUnsortedMatch(match)
                ? `<span class="search-match-unsorted-badge">${this._escHtml(
                    this._unsortedBadgeLabel())}</span>`
                : '';

            const inboxBadge = match.inbox === true
                ? `<span class="search-match-unsorted-badge">${this._escHtml(
                    this._inboxBadgeLabel())}</span>`
                : '';

            const historyRemoveHtml = match.type === 'history'
                ? `<button type="button" class="search-history-remove" aria-label="${this._escHtml(this.historyRemoveLabel())}">×</button>`
                : '';

            const plainName = this._escHtml(match.bookmark?.name || match.name || '');
            const whenHtml = match.recent
                ? `<span class="search-match-when">${this._escHtml(this._relativeWhen(match.lastOpened))}</span>`
                : '';
            matchElement.innerHTML = `
                ${shortcutHtml}
                ${bookmarkIconHtml}
                <span class="search-match-name"${plainName ? ` title="${plainName}"` : ''}>${displayName}${match.meta ? `<span class="search-match-meta">${this._escHtml(match.meta)}</span>` : ''}</span>
                ${finderUseBadge}
                ${currentValueBadge}
                ${unsortedBadge}
                ${inboxBadge}
                ${whenHtml}
                ${historyRemoveHtml}
            `;

            if (match.type === 'history') {
                matchElement.querySelector('.search-history-remove')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.removeSearchHistoryEntry(match.completion || match.name);
                    this.updateSearch();
                });
            }

            // A click is Enter on this row: one dispatch, in selectCurrentMatch.
            // The click kept a copy of it that drifted -- the mode hint had no
            // branch here and opened an undefined bookmark.
            matchElement.addEventListener('click', (e) => {
                this._activateMatchAt(mySelectableIndex, {
                    newTab: Boolean(e?.ctrlKey || e?.metaKey),
                    alt: Boolean(e?.altKey) && !(e?.ctrlKey || e?.metaKey),
                });
            });
            this._bindMatchKeyboardActivate(matchElement, mySelectableIndex);

            fragment.appendChild(matchElement);
            this.matchElements.push(matchElement);
            this.selectableMatches.push(match);
        });
        
        // Batch append to DOM
        matchesContainer.appendChild(fragment);
        this._syncScopeRail();
        this.updateSelectionHighlight();
        if (this.searchActive) {
            requestAnimationFrame(() => this.focusSearchPanel());
        }
    }

    /**
     * Up and down across a band of tiles and a list under it.
     *
     * The tiles are one row, so stepping down out of any of them lands on the
     * first row of the list rather than on the tile beside it -- down means
     * down. Coming back up lands on the newest tile, which is where the
     * selection starts when the panel opens. Left and right walk the band; see
     * navigateRecentTiles().
     */
    _recentTileStep(direction) {
        const tileCount = SearchComponent.RECENT_TILE_COUNT;
        const index = this.selectedMatchIndex;
        if (direction > 0 && index < tileCount) return tileCount;
        if (direction < 0 && index === tileCount) return 0;
        return null;
    }

    /** Left and right, inside the tile band only. */
    navigateRecentTiles(direction) {
        if (!this._recentTilesActive()) return false;
        const tileCount = SearchComponent.RECENT_TILE_COUNT;
        if (this.selectedMatchIndex >= tileCount) return false;
        const next = this.selectedMatchIndex + direction;
        if (next < 0 || next >= tileCount) return true;
        this.selectedMatchIndex = next;
        this.updateSelectionHighlight();
        return true;
    }

    navigateMatches(direction) {
        const count = this.matchElements.length;
        if (count === 0) return;

        if (this._recentTilesActive()) {
            const jump = this._recentTileStep(direction);
            if (jump !== null && jump < count) {
                this.selectedMatchIndex = jump;
                this.selectedChipIndex = 0;
                this.updateSelectionHighlight();
                return;
            }
        }

        this.selectedMatchIndex += direction;

        if (this.selectedMatchIndex < 0) {
            this.selectedMatchIndex = count - 1;
        } else         if (this.selectedMatchIndex >= count) {
            this.selectedMatchIndex = 0;
        }

        const match = this.selectableMatches[this.selectedMatchIndex];
        if (!this.isChipMatch(match)) {
            this.selectedChipIndex = 0;
        } else {
            const len = match.queries?.length || 0;
            if (len > 0 && this.selectedChipIndex >= len) {
                this.selectedChipIndex = 0;
            }
        }

        this.updateSelectionHighlight();
    }

    /** Puts a calculator answer on the clipboard, with the fallback for a plain-http address. */
    _copyCalcResult(text) {
        const done = () => window.dashboardInstance?.showNotification?.(
            this.dashboardLabel('calcCopied', 'Copied {n}').replace('{n}', text), 'success');
        // A copy that fails says so and shows the text, so it can be taken by hand:
        // nothing at all reads as a key that does nothing.
        const failed = () => window.dashboardInstance?.showNotification?.(
            this.dashboardLabel('calcCopyFailed', "Couldn't copy. Here it is: {n}").replace('{n}', text), 'error', { duration: 12000 });
        const fallback = () => {
            const box = document.createElement('textarea');
            box.value = text;
            box.setAttribute('readonly', '');
            box.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
            document.body.appendChild(box);
            // Safari copies only what is focused and selected by range.
            box.focus({ preventScroll: true });
            box.select();
            box.setSelectionRange(0, text.length);
            let ok = false;
            try { ok = document.execCommand('copy'); } catch (_error) { ok = false; }
            box.remove();
            if (ok) done();
            else failed();
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).then(done, fallback);
        } else {
            fallback();
        }
    }

    selectCurrentMatch({ newTab = false, alt = false } = {}) {
        if (this.rowActions) {
            void this.runRowAction();
            return;
        }
        if (this.selectableMatches.length > 0 && this.selectedMatchIndex >= 0) {
            const selectedMatch = this.selectableMatches[this.selectedMatchIndex];
            if (String(selectedMatch?.type || '').startsWith('web-')) {
                this._activateWebMatch(selectedMatch, {});
                return;
            }
            if (selectedMatch.type === 'command-group-header') {
                if (selectedMatch._emptyStateGroup) {
                    this.toggleEmptyStateGroup(selectedMatch._emptyStateGroup);
                } else {
                    this.commandsComponent.toggleGroup(selectedMatch.groupId);
                }
                this.updateSearch();
                return;
            }
            if (selectedMatch.type === 'scope-more') {
                this.setScope(selectedMatch.scope);
                return;
            }
            if (selectedMatch.type === 'group-more') {
                this.showAllInGroup(selectedMatch.groupId);
                this.updateSearch();
                return;
            }
            if (this.isChipMatch(selectedMatch)) {
                this.applySelectedChipQuery(selectedMatch);
                return;
            }
            if (selectedMatch.type === 'config') {
                this.openConfig();
            } else if (selectedMatch.type === 'colors') {
                this.openColors();
            } else if (selectedMatch.type === 'command') {
                this.invokeCommand(selectedMatch, { altKey: alt });
            } else if (selectedMatch.type === 'command-completion') {
                this.currentQuery = selectedMatch.completion;
                this.updateSearch();
                this.selectedMatchIndex = 0; // Auto-select first match after completion
                this.updateSelectionHighlight(); // Update visual selection
            } else if (selectedMatch.type === 'finder') {
                // A calculator answer is not a finder: nothing to count as used or to remember.
                if (!selectedMatch.calc) {
                    window.nextdashRecordKey?.(selectedMatch.shortcut);
                    this.recordSearchHistory(this.currentQuery);
                }
                selectedMatch.action();
                this.closeSearch();
            } else if (selectedMatch.type === 'finder-completion') {
                this.currentQuery = selectedMatch.completion;
                this.updateSearch();
                this.selectedMatchIndex = 0; // Auto-select first match after completion
                this.updateSelectionHighlight(); // Update visual selection
            } else if (selectedMatch.type === 'fuzzy' || selectedMatch.type === 'global-search') {
                this.recordSearchHistory(this.currentQuery);
                // Through openBookmark rather than the match's own action, so
                // Ctrl/Cmd+Enter opens a new tab here as on every other row.
                this.openBookmark(selectedMatch.bookmark, {
                    newTab, resultRank: this.selectedMatchIndex, queryLength: String(this.currentQuery || '').length,
                });
            } else if (selectedMatch.type === 'docker-container') {
                this.closeSearch();
                selectedMatch.action();
            } else if (selectedMatch.type === 'mode-hint') {
                // Do the thing the hint describes rather than only naming it:
                // Enter or a click runs the same query the other way.
                this.currentQuery = `/${selectedMatch.query}`;
                // Reset before the update, which picks the first row that is not a
                // group header; after it, Enter folded "Best matches".
                this.selectedMatchIndex = 0;
                this.updateSearch();
                this.updateSelectionHighlight();
            } else if (selectedMatch.type === 'history') {
                this.currentQuery = selectedMatch.completion;
                this.selectedMatchIndex = 0;
                this.updateSearch();
                this.updateSelectionHighlight();
            } else if (selectedMatch.type === 'saved-search') {
                this.currentQuery = selectedMatch.completion;
                this.selectedMatchIndex = 0;
                this.updateSearch();
                this.updateSelectionHighlight();
            } else if (selectedMatch.type === 'filter-completion') {
                this.currentQuery = selectedMatch.completion;
                this.selectedMatchIndex = 0;
                this.updateSearch();
                this.updateSelectionHighlight();
            } else if (selectedMatch.type === 'whats-new') {
                this.closeSearch();
                window.openWhatsNewModal?.({ force: true });
            } else if (selectedMatch.type === 'keyboard-tour') {
                this.closeSearch();
                window.KeyboardTutorial?.open?.({ via: 'search' });
            } else if (selectedMatch.type === 'hint-new' || selectedMatch.type === 'hint-finder') {
                selectedMatch.action?.();
            } else {
                this.openBookmark(selectedMatch.bookmark, {
                    newTab, resultRank: this.selectedMatchIndex, queryLength: String(this.currentQuery || '').length,
                });
            }
        }
        // If no matches, do nothing (keep search open)
    }

    openBookmark(bookmark, { newTab = false, source = 'search', method, resultRank, queryLength } = {}) {
        // Read by closeSearch() when this session's search.query line goes
        // out — "did it end in an open" cannot be answered any earlier.
        this._searchOpened = true;
        // A shortcut that opened as it was typed is not a search, so it leaves
        // nothing in the history or the picks: "gh" was filling the recent
        // searches row and ranking GitHub first for anything starting "gh".
        // Nor is a random pick ("Surprise me"): it says nothing about what the
        // typed words meant, and would teach the ranking a coin toss.
        if (source !== 'shortcut' && source !== 'surprise') {
            this.recordSearchHistory(this.currentQuery);
            // The other half of the same fact: the history keeps what was
            // typed, this keeps what it turned out to mean.
            this.recordSearchPick(bookmark);
        }
        // Opening from search went uncounted before: it bypasses the dashboard row
        // handler that normally records the open. Attribute it to the search source.
        // resultRank/queryLength are the "full" open-detail extras for a search
        // pick — how far down the list someone went to reach this. Only a
        // caller that knows its position in the results passes them.
        const extra = (resultRank !== undefined || queryLength !== undefined)
            ? { resultRank, queryLength }
            : undefined;
        window.dashboardInstance?.recordBookmarkOpened?.(bookmark, undefined, source, method, extra);

        // Close search first if it's active
        if (this.searchActive) {
            this.closeSearch();
        }

        if (this._openBookmarkTimer) {
            clearTimeout(this._openBookmarkTimer);
            this._openBookmarkTimer = null;
        }

        // Waiting on the other end is the reader's business: the row it came
        // from wears a spinner and the band grows a line until this tab is
        // taken away. See markBookmarkOpening() in dashboard-visual.js.
        if (!(window.hyprMode && window.hyprMode.isEnabled())) {
            window.dashboardInstance?.visual?.markBookmarkOpening?.({
                bookmark,
                newTab: Boolean(newTab || window.opensInNewTab(this.settings)),
            });
        }

        // Small delay to ensure search is closed before opening bookmark
        this._openBookmarkTimer = setTimeout(() => {
            this._openBookmarkTimer = null;
            // Check if HyprMode is enabled
            if (window.hyprMode && window.hyprMode.isEnabled()) {
                window.hyprMode.handleBookmarkClick(bookmark.url);
            } else {
                // Create a link element to open the URL with rel attributes to prevent Referer leakage
                const link = document.createElement('a');
                link.href = bookmark.url;
                link.style.display = 'none'; // Hide the link
                // newTab forces it whatever the setting says — the same
                // promise Ctrl/Cmd+Enter makes on the grid.
                if (newTab || window.opensInNewTab(this.settings)) {
                    link.target = '_blank';
                    link.rel = 'noopener noreferrer';
                } else {
                    link.rel = 'noreferrer';
                }
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            }
        }, 100);
    }

    openConfig() {
        this.recordSearchHistory(this.currentQuery);

        // Close search first if it's active
        if (this.searchActive) {
            this.closeSearch();
        }
        
        // Navigate to config page
        setTimeout(() => {
            window.location.href = '/config';
        }, 100);
    }

    openColors() {
        this.recordSearchHistory(this.currentQuery);

        // Close search first if it's active
        if (this.searchActive) {
            this.closeSearch();
        }
        
        // Navigate to colors page
        setTimeout(() => {
            window.location.href = '/config#colors';
        }, 100);
    }

    // Public methods for external usage
    isActive() {
        return this.searchActive;
    }

    getCurrentQuery() {
        return this.currentQuery;
    }

    getMatches() {
        return this.searchMatches;
    }

    // Open search interface directly (for button click)
    openSearchInterface() {
        if (!this.searchActive) {
            this.currentQuery = '';
            this.searchMatches = [];
            this.selectedMatchIndex = 0;
            this.commandsComponent.resetState();
            this.updateSearch();
        }
    }

    /** Open search with a tag: filter (dashboard tag cloud, config tags tab, etc.). */
    openSearchWithTagFilter(tag) {
        const normalized = String(tag || '').trim().toLowerCase();
        if (!normalized) return;
        this.commandsComponent.resetState();
        this.currentQuery = SearchComponent.tagFilter(normalized);
        this.selectedMatchIndex = 0;
        this.updateSearch();
        if (!this.searchActive) {
            this.showSearch();
        }
    }

    /**
     * Open search on a query someone arrived with.
     *
     * The tag opener beside this one takes a filter; this takes what a person
     * typed somewhere else — the browser's address bar, a link they were sent,
     * a bookmark of a search they run often. Same three steps, because the
     * palette does not care where a query came from.
     */
    openSearchWithQuery(query, { web = false } = {}) {
        const text = String(query || '').trim();
        if (!text) {
            // An address with no term still means "open search", which is what
            // the palette does with an empty query anyway.
            this.openSearchInterface();
            if (!this.searchActive) this.showSearch();
            return;
        }
        this.commandsComponent.resetState();
        this.currentQuery = text;
        this.selectedMatchIndex = 0;
        this.updateSearch();
        this._widenArrivedQueryToNames(text);
        if (!this.searchActive) {
            this.showSearch();
        }
        if (web) void this.runWebSearch();
    }

    /* ---- Web search: see search-web.js and web_search.go ---- */

    _webSearchEnabled() {
        const engine = String(this.settings?.webSearchEngine || 'off');
        return engine === 'searxng' || engine === 'brave';
    }

    /** The query as the web would get it, or '' where the panel is not searching. */
    _webQuery() {
        const raw = String(this.currentQuery || '').trim();
        if (!raw || raw.startsWith(':') || raw.startsWith('!') || this._isAssistantMode(raw)) return '';
        const text = raw.replace(/^[/>*@]+/, '').trim();
        // A filter (tag mode's "tag:", "status:dead", a half-typed
        // "category:") is a question for this dashboard, not for the web.
        // parseSearchFilters takes every filter token out of the query, the
        // empty and the negated ones included, so fewer words left means one
        // was a filter.
        const words = text.split(/\s+/).filter(Boolean);
        const left = this.parseSearchFilters(text).query.split(/\s+/).filter(Boolean);
        if (left.length !== words.length) return '';
        return text.slice(0, 500);
    }

    _loadWebModule() {
        if (window.SearchWeb) return Promise.resolve(window.SearchWeb);
        return window.LazyScript.loadScriptOnce('js/search-web.js', 'searchWebModule', () => Boolean(window.SearchWeb))
            .then(() => window.SearchWeb);
    }

    async runWebSearch(category = null) {
        const query = this._webQuery();
        if (!query || !this._webSearchEnabled()) return;
        window.SearchWeb?.closePreview?.(this);
        this._webAbort?.abort();
        const controller = new AbortController();
        this._webAbort = controller;
        // Checked by closeSearch(): a query sent to the web is not also
        // written to this dashboard's activity log.
        this._webSearchRanThisSession = true;
        const previous = this._web;
        const cat = category || (previous?.query === query ? previous.category : 'web');
        this._web = { query, category: cat, status: 'loading', response: null, reason: '', categories: previous?.categories || [] };
        // No selection while loading: the render's clamp would otherwise land an
        // impatient Enter on the last list row. The answer selects a row below.
        this.selectedMatchIndex = -1;
        let mod;
        try {
            mod = await this._loadWebModule();
        } catch (_e) {
            if (controller.signal.aborted) return;
            this._web = { ...this._web, status: 'error', reason: 'engine_unreachable' };
            this._webPickedRow = this.selectedMatchIndex >= 0 ? this.selectableMatches[this.selectedMatchIndex] : null;
            this.renderSearchMatches();
            this._selectFirstWebRow();
            return;
        }
        this.renderSearchMatches();
        const status = await mod.loadStatus();
        if (controller.signal.aborted) return;
        this._web.categories = status.categories || [];
        this._recordWebRecent(query);
        try {
            const response = await mod.fetchResults(query, cat, controller.signal);
            if (controller.signal.aborted) return;
            this._web = { ...this._web, status: 'done', response };
        } catch (err) {
            if (controller.signal.aborted) return;
            this._web = { ...this._web, status: 'error', reason: err?.reason || 'engine_unreachable' };
        }
        this._webPickedRow = this.selectedMatchIndex >= 0 ? this.selectableMatches[this.selectedMatchIndex] : null;
        this.renderSearchMatches();
        this._selectFirstWebRow();
    }

    /**
     * The first web result, or the engine fallback row: -1 never outlives the
     * answer. A row picked while the answer was loading keeps the selection:
     * moved to the first web result, the next Enter opened a web page.
     */
    _selectFirstWebRow() {
        const picked = this._webPickedRow;
        if (picked) {
            const again = this.selectableMatches.findIndex((m) => m === picked
                || (m.type === picked.type && (m.url || m.id) === (picked.url || picked.id)));
            if (again >= 0) {
                this.selectedMatchIndex = again;
                this.updateSelectionHighlight();
                return;
            }
        }
        const first = this.selectableMatches.findIndex((m) => m.type === 'web-result' || m.type === 'web-fallback');
        if (first >= 0) {
            this.selectedMatchIndex = first;
            this.updateSelectionHighlight();
        }
    }

    /*
     * The last eight web queries, in this browser only.
     *
     * Never sent anywhere: the server keeps no record of a web search, and
     * this list exists so a repeat is one click rather than retyping.
     */
    _loadWebRecent() {
        try {
            const list = JSON.parse(localStorage.getItem(SearchComponent.WEB_RECENT_KEY) || '[]');
            return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q).slice(0, 8) : [];
        } catch (_e) {
            return [];
        }
    }

    _recordWebRecent(query) {
        try {
            const list = [query, ...this._loadWebRecent().filter((q) => q !== query)].slice(0, 8);
            localStorage.setItem(SearchComponent.WEB_RECENT_KEY, JSON.stringify(list));
        } catch (_e) {
            // Storage off or full: the search itself still works.
        }
    }

    _clearWebRecent() {
        try { localStorage.removeItem(SearchComponent.WEB_RECENT_KEY); } catch (_e) { /* nothing to clear */ }
    }

    getWebRecentMatches() {
        if (!this._webSearchEnabled()) return [];
        const list = this._loadWebRecent();
        if (list.length === 0) return [];
        return [
            ...list.map((query) => ({ type: 'web-recent', shortcut: '↗', name: query, query })),
            { type: 'web-recent-clear', shortcut: '×', name: this.dashboardLabel('webSearchClearRecent', 'Clear recent web searches'), _chipCount: 0 },
        ];
    }

    _stepWebCategory(direction) {
        const cats = this._web?.categories || [];
        if (cats.length < 2) return;
        const at = Math.max(0, cats.indexOf(this._web.category));
        void this.runWebSearch(cats[(at + direction + cats.length) % cats.length]);
    }

    _appendWebSection() {
        if (!this._webSearchEnabled()) return;
        const container = document.getElementById('search-matches');
        const query = this._webQuery();
        if (!container || !query) return;
        const section = document.createElement('div');
        section.className = 'search-web';
        container.appendChild(section);
        if (this._web?.query === query && window.SearchWeb) {
            window.SearchWeb.renderSection(this, section);
            return;
        }
        const engine = this.settings?.webSearchEngine === 'brave' ? 'Brave' : 'SearXNG';
        const row = document.createElement('div');
        row.className = 'search-match search-web-entry';
        row.innerHTML = `
            <span class="search-match-shortcut search-hint-shortcut">⇧↵</span>
            <span class="search-match-name">${this._escHtml(this.dashboardLabel('webSearchRow', 'Search the web: {query}', { query: query.slice(0, 60) }))}</span>
            <span class="search-web-engine">${this._escHtml(engine)}</span>`;
        // Fetching our own script is not a search; it only saves the wait.
        row.addEventListener('pointerenter', () => { void this._loadWebModule().catch(() => {}); }, { once: true });
        row.addEventListener('click', () => { void this.runWebSearch(); });
        this._bindMatchKeyboardActivate(row, this.selectableMatches.length);
        this.matchElements.push(row);
        this.selectableMatches.push({ type: 'web-entry' });
        section.appendChild(row);
    }

    _activateWebMatch(match, { alt = false } = {}) {
        switch (match?.type) {
        case 'web-entry':
            void this.runWebSearch();
            return;
        case 'web-result':
            if (alt && match.bookmark) {
                this.openBookmark(match.bookmark);
                return;
            }
            window.open(match.result.url, '_blank', 'noopener,noreferrer');
            this.closeSearch();
            return;
        case 'web-fallback':
            window.open(match.url, '_blank', 'noopener,noreferrer');
            this.closeSearch();
            return;
        case 'web-recent':
            this.currentQuery = match.query;
            this.updateSearch();
            void this.runWebSearch();
            return;
        case 'web-recent-clear':
            this._clearWebRecent();
            this.updateSearch();
            return;
        default:
        }
    }

    /**
     * Add the name matches an arrived query would otherwise never see.
     *
     * Which mode a bare query gets is a setting, and with the default —
     * *Switch Search Mode* off — a bare query looks for a shortcut. That is a
     * fair bargain while someone is typing, because they can still press `/`. It is the wrong one for a query that arrives already written:
     * the address bar (see opensearch.go), a deep link, a URL someone was
     * sent. Nobody types a bookmark's full name into their address bar hoping
     * to match a two-letter shortcut, and the failure is silent — the overlay
     * opens on a query the reader cannot revise and reports nothing found.
     *
     * The shortcut matches keep the top of the list: an exact shortcut is the
     * strongest signal there is, and leading with it costs the name matches
     * nothing now that they are present at all. Only plain queries are widened
     * — a prefix (`:`, `?`, `@`, `/`) or a filter means the query already
     * says what it wants.
     */
    _widenArrivedQueryToNames(text) {
        if (!this._isNormalSearchMode || !this._isNormalSearchMode()) {
            return;
        }
        if (/^[/;:?@>]/.test(text)) {
            return;
        }
        const parsed = this.parseSearchFilters(text);
        if (!parsed.query || this._hasActiveFilters(parsed.filters)) {
            return;
        }
        const fuzzy = this.fuzzySearchComponent?.handleFuzzy?.(parsed.query, this.bookmarks) || [];
        if (fuzzy.length === 0) {
            return;
        }
        const seen = new Set(
            (this.searchMatches || [])
                .map((match) => match.bookmark?.url)
                .filter(Boolean),
        );
        let added = 0;
        for (const match of fuzzy) {
            const url = match.bookmark?.url;
            if (!url || seen.has(url)) {
                continue;
            }
            seen.add(url);
            this.searchMatches.push({ ...match, type: 'bookmark', query: parsed.query });
            added += 1;
        }
        // updateSearch() has painted already; without a second paint the new
        // rows sat in searchMatches and the panel said "No matches found", with
        // Enter on the "new bookmark" hint.
        if (added) {
            this.renderSearchMatches();
        }
    }

    loadSearchHistory() {
        try {
            const stored = localStorage.getItem('dashboardSearchHistory');
            return stored ? JSON.parse(stored).filter((entry) => typeof entry === 'string' && entry.trim()).slice(0, 15) : [];
        } catch (error) {
            return [];
        }
    }

    saveSearchHistory() {
        // Mirrors the guard on the read side: storage can throw in private mode or
        // when the quota is full, and losing search history must not break search.
        try {
            localStorage.setItem('dashboardSearchHistory', JSON.stringify(this.searchHistory.slice(0, 15)));
        } catch {
            // Ignore storage errors.
        }
    }

    removeSearchHistoryEntry(query) {
        const cleaned = (query || '').trim();
        if (!cleaned) return;
        this.searchHistory = this.searchHistory.filter((entry) => entry !== cleaned);
        this.saveSearchHistory();
    }

    historyRemoveLabel() {
        return this.language?.t('dashboard.removeSearchHistoryEntry') || 'Remove from search history';
    }

    recordSearchHistory(query) {
        const cleanedQuery = (query || '').trim();
        if (!cleanedQuery || cleanedQuery.startsWith(':') || cleanedQuery.startsWith('!') || cleanedQuery.startsWith('=') || cleanedQuery === '/') {
            return;
        }
        const normalized = cleanedQuery.toLowerCase();
        this.searchHistory = [cleanedQuery, ...this.searchHistory.filter((entry) => entry.toLowerCase() !== normalized)].slice(0, 15);
        this.saveSearchHistory();
    }

    loadRecentCommands() {
        try {
            const stored = localStorage.getItem('dashboardRecentCommands');
            return stored
                ? JSON.parse(stored).filter((entry) => typeof entry === 'string' && entry.startsWith(':') && entry !== ':').slice(0, 5)
                : [];
        } catch (error) {
            return [];
        }
    }

    loadCommandUses() {
        try {
            const parsed = JSON.parse(localStorage.getItem('dashboardCommandUses') || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    /** The commands run most often, as ":name", most first (ties: the name). */
    mostUsedCommands(limit = 5) {
        return Object.entries(this.commandUses || {})
            .filter(([name, n]) => name && Number(n) >= 2)
            .sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]))
            .slice(0, limit)
            .map(([name]) => `:${name}`);
    }

    saveRecentCommands() {
        try {
            localStorage.setItem('dashboardRecentCommands', JSON.stringify(this.recentCommands.slice(0, 5)));
        } catch {
            // Ignore storage errors.
        }
    }

    recordRecentCommand(query) {
        let cleanedQuery = (query || '').trim();
        if (!cleanedQuery.startsWith(':') || cleanedQuery === ':') {
            return;
        }
        // The question stays out of storage: only the command is remembered.
        if (/^:ask(\s|$)/i.test(cleanedQuery)) cleanedQuery = ':ask';

        this.recentCommands = [cleanedQuery, ...this.recentCommands.filter((entry) => entry !== cleanedQuery)].slice(0, 5);
        this.saveRecentCommands();
        // The name alone is counted, never what followed it.
        const name = cleanedQuery.slice(1).split(/\s+/)[0].toLowerCase();
        if (name) {
            this.commandUses = this.commandUses || {};
            this.commandUses[name] = (Number(this.commandUses[name]) || 0) + 1;
            try { localStorage.setItem('dashboardCommandUses', JSON.stringify(this.commandUses)); } catch { /* ignore */ }
        }
    }

    /**
     * Report which command was run, so it is visible which of the ~50 commands
     * actually get used.
     *
     * The name is taken from the typed query and then checked against the
     * registered command list — that check is the point. The query is free text,
     * and match.shortcut cannot be used instead: for context commands (pin, move,
     * copy) it holds the *bookmark's* shortcut, which is user data. Anything not
     * matching a known command is dropped rather than sent.
     */
    _trackCommandUse(query) {
        const raw = String(query || '').trim();
        if (!raw.startsWith(':')) return;
        const name = raw.slice(1).split(/\s+/)[0].toLowerCase();
        if (!name) return;
        const known = this.commandsComponent?.availableCommands;
        if (!known || !Object.prototype.hasOwnProperty.call(known, name)) return;
        window.nextdashTrack?.('command', { name });
        window.nextdashRecordKey?.(':' + name);
    }

    invokeCommand(match, event = undefined) {
        const queryBefore = this.currentQuery;
        this._trackCommandUse(queryBefore);
        const result = match.action(event);
        if (result && typeof result.then === 'function') {
            result.then((resolved) => this._finishCommandInvoke(queryBefore, match, resolved))
                .catch((error) => {
                    console.warn('Command failed', error);
                    window.dashboardInstance?.showErrorNotification?.(error?.message || 'Command failed');
                });
            return;
        }
        this._finishCommandInvoke(queryBefore, match, result);
    }

    _finishCommandInvoke(queryBefore, match, result) {
        if (result === false) {
            return;
        }

        this.recordRecentCommand(queryBefore);

        if (!this.searchActive || !this.currentQuery.startsWith(':')) {
            return;
        }

        if (result && typeof result === 'object' && result.navigate) {
            return;
        }
        if (result && typeof result === 'object' && result.refresh === false) {
            return;
        }

        const stateId = (result && typeof result === 'object' && result.stateId)
            || match.stateId
            || null;
        this.refreshCommandPaletteInPlace(stateId);
    }

    /** Re-render : command rows in place so toggles show updated on/off or ✓ markers. */
    refreshCommandPaletteInPlace(stateId) {
        if (!this.searchActive || !this.currentQuery.startsWith(':')) {
            return;
        }

        this.updateSearch();

        if (stateId) {
            const idx = this.selectableMatches.findIndex((entry) => entry.stateId === stateId);
            if (idx >= 0) {
                this.selectedMatchIndex = idx;
            }
        }

        this.updateSelectionHighlight();
        this._flashCommandMatch(this.selectedMatchIndex);
    }

    _flashCommandMatch(index) {
        const el = this.matchElements[index];
        if (!el || !el.classList.contains('command-entry')) {
            return;
        }
        el.classList.remove('command-just-applied');
        void el.offsetWidth;
        el.classList.add('command-just-applied');
        el.addEventListener('animationend', () => el.classList.remove('command-just-applied'), { once: true });
    }

    toggleEmptyStateGroup(groupId) {
        if (this.emptyStateExpandedGroups.has(groupId)) {
            this.emptyStateExpandedGroups.delete(groupId);
        } else {
            this.emptyStateExpandedGroups.add(groupId);
        }
    }

    getEmptyStateMatches() {
        const t = (key, fallback, vars) => this.dashboardLabel(key, fallback, vars);
        const result = [];
        const historyMatches = this.getSearchHistoryMatches();
        const commandBadgeMatches = this.getCommandBadgeMatches();
        const savedMatches = this.getSavedSearchMatches();

        const filterItems = this.getFilterHintItems();

        const commandItems = [
            { shortcut: '↳', name: t('emptyStateCommandNew', 'Add via command'), completion: ':new ', type: 'command-completion' },
            { shortcut: '↳', name: t('emptyStateCommandTag', 'Browse by tag'), completion: ':tag ', type: 'command-completion' },
            { shortcut: '↳', name: t('emptyStateCommandNote', 'Edit note'), completion: ':note ', type: 'command-completion' },
        ];

        const finderItems = this.settings.includeFindersInSearch
            ? this.findersComponent.getTopFinders(this.finders.length || 10)
            : [];

        const whatsNewItems = typeof window.shouldShowWhatsNewInSearch === 'function' && window.shouldShowWhatsNewInSearch()
            ? [{
                type: 'whats-new',
                shortcut: '★',
                name: t('emptyStateWhatsNewItem', 'See latest release notes')
            }]
            : [];

        // Offered until it has been seen, then it goes quiet. Open for someone
        // on Hypr mode, who lives on the keyboard and is the likeliest to want
        // it; a line in a closed group for everyone else.
        const keyboardTourItems = window.KeyboardTutorial
            && !window.DiscoverabilityState?.hasSeenTip?.(window.KeyboardTutorial.TIP_ID)
            && this.settings?.enableSessionTips !== false
            ? [{
                type: 'keyboard-tour',
                shortcut: '★',
                name: t('emptyStateKeyboardTourItem', 'Take the keyboard tour')
            }]
            : [];

        const groups = [
            { id: 'whats-new', label: t('emptyStateWhatsNewLabel', "What's new"), items: whatsNewItems, defaultOpen: true },
            { id: 'keyboard-tour', label: t('emptyStateKeyboardTourLabel', 'Keyboard'), items: keyboardTourItems, defaultOpen: Boolean(window.hyprMode?.isEnabled?.()) },
            { id: 'usually-now', label: t('emptyStateUsuallyNowLabel', 'Usually now'), items: this.getUsuallyNowMatches(), defaultOpen: true },
            { id: 'recent', label: t('emptyStateRecentLabel', 'Recent'), items: historyMatches, defaultOpen: true },
            // The commands run lately and run most, as badges: open, because the
            // ones you reach for are the reason to look at an empty search.
            { id: 'recent-commands', label: t('emptyStateYourCommandsLabel', 'Your commands'), items: commandBadgeMatches, defaultOpen: true },
            { id: 'saved', label: t('emptyStateSavedLabel', 'Saved searches'), items: savedMatches, defaultOpen: false },
            { id: 'web-recent', label: t('webSearchRecentLabel', 'Recent on the web'), items: this.getWebRecentMatches(), defaultOpen: false },
            { id: 'commands', label: t('emptyStateCommandsGroupLabel', 'Commands'), items: commandItems, defaultOpen: false },
            { id: 'filters', label: t('filtersGroupLabel', 'Filters'), items: filterItems, defaultOpen: false },
            { id: 'finders', label: t('emptyStateFindersLabel', 'Finders'), items: finderItems, defaultOpen: false }
        ];

        for (const group of groups) {
            if (group.items.length === 0) continue;
            const defaultOpen = group.defaultOpen;
            const toggled = this.emptyStateExpandedGroups.has(group.id);
            const isExpanded = toggled ? !defaultOpen : defaultOpen;

            const displayCount = group.items.reduce((n, item) =>
                n + (item._chipCount != null ? item._chipCount : 1), 0);
            result.push({
                type: 'command-group-header',
                groupId: `empty_${group.id}`,
                label: group.label,
                count: displayCount,
                expanded: isExpanded,
                _emptyStateGroup: group.id
            });

            if (isExpanded) {
                result.push(...group.items);
            }
        }

        return result;
    }

    /**
     * The bookmarks usually opened at this time of day, as result rows.
     *
     * Worked out once per time the panel opens and kept until it closes, so the
     * rows do not move under the reader when an open is logged meanwhile.
     */
    getUsuallyNowMatches() {
        if (!this._usuallyNowPick) {
            const isUnsorted = window.UnsortedPage?.isUnsorted;
            const pool = this._collectFilterBookmarkPool()
                .filter((bookmark) => !(typeof isUnsorted === 'function' && isUnsorted(bookmark) === true));
            this._usuallyNowPick = window.SearchUsuallyNow?.usuallyNow?.(pool, Date.now()) || [];
        }
        return this._usuallyNowPick.map((bookmark) => ({
            shortcut: bookmark.shortcut || '',
            bookmark,
            type: 'bookmark',
            query: ''
        }));
    }

    /**
     * The grid row of a bookmark on the page in view, by address -- the same
     * way the :edit and :copy commands find the row they act on. Null for a
     * bookmark on another page: its row is not on screen to act on.
     */
    _gridRowForBookmark(bookmark) {
        const url = String(bookmark?.url || '').trim();
        if (!url) return null;
        const rows = document.querySelectorAll('#dashboard-layout .category:not([data-smart-collection="true"]) .bookmark-link[data-bookmark-url]');
        for (const row of rows) {
            if (String(row.getAttribute('data-bookmark-url') || '').trim() === url) return row;
        }
        return null;
    }

    /** What can be done with a bookmark result, in the order they are listed. */
    _rowActionList(match) {
        const t = (key, fallback) => this.dashboardLabel(key, fallback);
        const row = this._gridRowForBookmark(match.bookmark);
        const list = [
            { id: 'open', label: t('searchActionOpen', 'Open') },
            { id: 'open-tab', label: t('searchActionOpenTab', 'Open in new tab') },
            { id: 'copy-url', label: t('searchActionCopyUrl', 'Copy URL') },
        ];
        // Edit and Move work on a row, so they are offered where the row is.
        if (row) list.push({ id: 'edit', label: t('searchActionEdit', 'Edit') });
        list.push({ id: 'health', label: t('dashboard.healthOpenInHealth', 'Show in list') });
        if (row) list.push({ id: 'move', label: t('dashboard.contextMenuMove', 'Move to…') });
        return list;
    }

    /** Unfold the actions under the selected result. False when there is nothing to unfold. */
    openRowActions(match) {
        const rowEl = this.matchElements[this.selectedMatchIndex];
        // An inbox link is not a bookmark on a page: none of these actions fits it.
        if (!rowEl || !match?.bookmark || match.inbox) return false;
        const actions = this._rowActionList(match);
        const box = document.createElement('div');
        box.className = 'search-row-actions';
        box.setAttribute('role', 'menu');
        box.innerHTML = actions.map((a, i) => `<button type="button" role="menuitem" id="search-row-action-${this._escHtml(a.id)}" class="search-row-action${i === 0 ? ' is-selected' : ''}" data-row-action="${this._escHtml(a.id)}" tabindex="-1">${this._escHtml(a.label)}</button>`).join('');
        // The row keeps focus, so it says that it is open and which action is chosen.
        rowEl.setAttribute('aria-expanded', 'true');
        rowEl.setAttribute('aria-activedescendant', `search-row-action-${actions[0].id}`);
        box.querySelectorAll('[data-row-action]').forEach((btn, i) => {
            btn.addEventListener('click', (event) => {
                event.preventDefault();
                this.rowActions.index = i;
                void this.runRowAction();
            });
        });
        rowEl.after(box);
        this.rowActions = { match, actions, index: 0, el: box, rowEl };
        return true;
    }

    closeRowActions() {
        const state = this.rowActions;
        state?.el?.remove();
        state?.rowEl?.removeAttribute?.('aria-expanded');
        state?.rowEl?.removeAttribute?.('aria-activedescendant');
        this.rowActions = null;
    }

    _handleRowActionKey(e, key) {
        if (key === 'ARROWLEFT' || key === 'ESCAPE') {
            e.preventDefault();
            this.closeRowActions();
            return true;
        }
        if (key === 'ARROWUP' || key === 'ARROWDOWN') {
            e.preventDefault();
            const { actions } = this.rowActions;
            const next = (this.rowActions.index + (key === 'ARROWDOWN' ? 1 : -1) + actions.length) % actions.length;
            this.rowActions.index = next;
            this.rowActions.rowEl?.setAttribute('aria-activedescendant', `search-row-action-${actions[next].id}`);
            this.rowActions.el.querySelectorAll('[data-row-action]').forEach((btn, i) => {
                btn.classList.toggle('is-selected', i === next);
            });
            return true;
        }
        if (key === 'ENTER' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            void this.runRowAction();
            return true;
        }
        if (key === 'ARROWRIGHT') {
            e.preventDefault();
            return true;
        }
        // Typing and the rest: fold, and let the key do what it did before.
        this.closeRowActions();
        return false;
    }

    /** Run the chosen action through the entry point that already exists for it. */
    async runRowAction() {
        const state = this.rowActions;
        if (!state) return;
        const { match, actions, index } = state;
        const action = actions[index]?.id;
        const bookmark = match.bookmark;
        const dash = window.dashboardInstance;
        this.closeRowActions();
        if (action === 'open' || action === 'open-tab') {
            this.selectCurrentMatch({ newTab: action === 'open-tab' });
            return;
        }
        const row = this._gridRowForBookmark(bookmark);
        // The panel goes first: what these open sits above the grid, and must
        // not sit under the panel.
        this.closeSearch();
        if (action === 'copy-url') {
            this.commandsComponent?._copyUrlToClipboard?.(bookmark.url, row);
        } else if (action === 'health') {
            await dash?.contextMenu?.revealInHealth?.({ pageId: bookmark.pageId ?? dash.currentPageId, bookmark });
        } else if ((action === 'edit' || action === 'move') && row) {
            const ref = await dash?.contextMenu?.resolveRowBookmark?.(row);
            if (ref) await dash.contextMenu.runAction(action, row, ref);
        }
    }

    getSearchHistoryMatches() {
        const recent = this.searchHistory.slice(0, 5);
        if (recent.length === 0) return [];
        return [{
            type: 'history-chips',
            queries: recent,
            _chipCount: recent.length
        }];
    }

    /** The recent and the most used commands as one row of two labelled lists. */
    getCommandBadgeMatches() {
        const recent = this.recentCommands.slice(0, 5);
        const most = this.mostUsedCommands(5);
        if (recent.length === 0 && most.length === 0) return [];
        const sections = [];
        if (recent.length) sections.push({ label: this.dashboardLabel('emptyStateRecentCommandsLabel', 'Recent commands'), count: recent.length });
        if (most.length) sections.push({ label: this.dashboardLabel('emptyStateMostUsedCommandsLabel', 'Most used'), count: most.length });
        return [{
            type: 'command-chips',
            queries: [...recent, ...most],
            sections,
            _chipCount: recent.length + most.length
        }];
    }

    getRecentCommandMatches() {
        const recent = this.recentCommands.slice(0, 5);
        if (recent.length === 0) return [];
        return [{
            type: 'command-chips',
            queries: recent,
            _chipCount: recent.length
        }];
    }

    /**
     * Saved searches, from settings.
     *
     * They used to live only in localStorage, so a documented feature vanished
     * on a cleared cache or a different browser — and, worst of all, sat in no
     * backup: a ZIP taken the same day did not contain them. They are now part
     * of settings.json, which the backup already carries. Any localStorage
     * entries left over from before are read once and migrated up.
     */
    loadSavedSearches() {
        const fromSettings = window.dashboardInstance?.settings?.savedSearches;
        if (Array.isArray(fromSettings) && fromSettings.length) {
            return fromSettings.filter((entry) => entry && entry.name && entry.query);
        }
        try {
            const stored = localStorage.getItem('dashboardSavedSearches');
            const legacy = stored ? JSON.parse(stored).filter((entry) => entry && entry.name && entry.query) : [];
            if (legacy.length) {
                // Migrate on first read, then let the server own them.
                this.savedSearches = legacy;
                void this.saveSavedSearches();
            }
            return legacy;
        } catch (error) {
            return [];
        }
    }

    /**
     * Persist saved searches. Returns whether it actually stuck.
     *
     * Unlike history and recent commands, this one is an explicit user action
     * ("save this search"), so a silent failure would leave them believing it
     * was kept. The caller reports the outcome instead of always claiming success.
     */
    saveSavedSearches() {
        const list = this.savedSearches.slice(0, 10);
        const d = window.dashboardInstance;
        if (d?.settings) {
            d.settings.savedSearches = list;
            // Fire and forget: saveSettings reports its own failures, and the
            // caller's outcome is about whether the entry was accepted here.
            void d.saveSettings?.();
            // Kept in localStorage as well, so an older tab still sees them.
            try { localStorage.setItem('dashboardSavedSearches', JSON.stringify(list)); } catch { /* ignore */ }
            return true;
        }
        try {
            localStorage.setItem('dashboardSavedSearches', JSON.stringify(list));
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Save the current query. Returns true, or a reason string when it did not
     * happen: 'no-query' (nothing to save) or 'storage-failed' (private mode /
     * quota). The two need different messages — one is the user's situation, the
     * other is a real failure they would otherwise never hear about.
     */
    saveCurrentSearch(name = null) {
        // Only a search counts: with none, the command text itself was saved.
        const query = (this.lastNonCommandQuery || '').trim();
        if (!query) {
            return 'no-query';
        }

        const label = (name || query).trim();
        this.savedSearches = [
            { name: label, query },
            ...this.savedSearches.filter((entry) => entry.query !== query && entry.name !== label)
        ].slice(0, 10);
        return this.saveSavedSearches() ? true : 'storage-failed';
    }

    getSavedSearchMatches() {
        return this.savedSearches.map((savedSearch) => ({
            name: savedSearch.name,
            shortcut: '★',
            completion: savedSearch.query,
            type: 'saved-search',
            query: savedSearch.query
        }));
    }
}

// Export for use in other modules
window.SearchComponent = SearchComponent;