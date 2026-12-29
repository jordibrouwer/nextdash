/**
 * Language Module
 * Handles language selection and i18n
 */

class ConfigLanguage {
    constructor() {
        this.currentLanguage = 'en';
        this.translations = {};
        this._searchIndexRefreshTimer = null;
        this.availableLanguages = {
            'en': 'English',
            'nl': 'Dutch',
            'de': 'German',
            'fr': 'French',
            'zh': 'Chinese',
            'es': 'Spanish',
        };
    }

    /**
     * The app-version token the page was rendered with, or '' if absent.
     *
     * Locales are served by a plain file server: no content hash in the name and
     * no cache-control, so a browser is free to reuse its stored copy for as
     * long as it likes. That is exactly what happened — an updated en.json kept
     * resolving to the old strings, and a new key came back empty, which showed
     * up as an info modal with a "Got it" button and nothing above it. The
     * fingerprint changes whenever any asset does, so appending it makes the URL
     * new after a deploy and stable in between.
     */
    static assetVersion() {
        if (typeof document === 'undefined') return '';
        return document.querySelector('meta[name="nextdash-app-version"]')?.content || '';
    }

    /**
     * Load translations for a specific language
     * @param {string} lang - Language code
     */
    /**
     * Whether a config key travels in the help scope: the Help tab's prose and
     * the Overview's news stream (internal/app/locale_scope.go). The two keys the
     * server keeps in core are never in `config` here until the core load puts
     * them there, and then they are simply kept with everything else.
     */
    static isLazyConfigKey(key) {
        return key.startsWith('help') || key.startsWith('overview');
    }

    /** The URL for one scope of one language, with the deploy fingerprint. */
    static localeUrl(lang, scope) {
        const version = ConfigLanguage.assetVersion();
        const params = [];
        if (scope) params.push(`scope=${encodeURIComponent(scope)}`);
        if (version) params.push(`v=${encodeURIComponent(version)}`);
        return `/locales/${lang}.json${params.length ? `?${params.join('&')}` : ''}`;
    }

    /**
     * Load the translations the dashboard needs to draw itself.
     *
     * Not the whole file: the Help tab's prose and the Overview's news stream are
     * over a third of it, read only by the config module, which is itself loaded
     * on demand. Those keys arrive with it, through ensureHelpTranslations.
     */
    async loadTranslations(lang) {
        // Two switches quickly after each other: the last one asked for wins,
        // not the last one to arrive.
        const ticket = this._loadTicket = (this._loadTicket || 0) + 1;
        try {
            const response = await fetch(ConfigLanguage.localeUrl(lang, 'core'));
            if (response.ok) {
                const loaded = await response.json();
                if (ticket !== this._loadTicket) return;
                // Keep the Help scope if it is already in and still the right
                // language. This assignment replaces the whole bundle, so a core
                // load that lands after ensureHelpTranslations — a reload onto a
                // #config/help link, or a settings sync while config is open —
                // used to wipe the prose it had just merged in, and nothing
                // re-fetched it while the view stayed open. What the reader saw
                // was a help page of headings with no text under them.
                const keptHelp = this._helpLoadedFor === lang
                    ? Object.fromEntries(Object.entries(this.translations?.config || {})
                        .filter(([k]) => ConfigLanguage.isLazyConfigKey(k)))
                    : null;
                this.translations = loaded;
                this.currentLanguage = lang;
                // Dates and screen readers go by the page's own language.
                document.documentElement.lang = lang;
                document.documentElement.setAttribute('data-lang', lang);
                if (keptHelp && Object.keys(keptHelp).length) {
                    this.translations.config = { ...(this.translations.config || {}), ...keptHelp };
                } else {
                    this._helpLoadedFor = null;
                }
                // Asked for once, it comes along with every language after it:
                // opened by its address, Config asks before the language is known.
                if (this._helpWanted) {
                    await this.ensureHelpTranslations(lang);
                    if (ticket !== this._loadTicket) return;
                }
                this.applyTranslations();
            } else {
                console.error(`Failed to load translations for ${lang}`);
            }
        } catch (error) {
            console.error('Error loading translations:', error);
        }
    }

    /**
     * Fetch the Help tab's strings and fold them in, once per language.
     *
     * Called before config renders. Failure is not fatal: t() falls back to the
     * key's own fallback text, which is the English wording — worse than a
     * translation, better than a blank panel.
     */
    async ensureHelpTranslations(lang) {
        this._helpWanted = true;
        const language = lang || this.currentLanguage;
        if (!language || this._helpLoadedFor === language) return;
        // Keyed by language. One shared promise meant a request for German
        // joined an English fetch already in flight, and when that landed it
        // merged English help prose into the German bundle and stamped it as
        // loaded -- so Help stayed English for the rest of the view, with both
        // this check and ensureHelpProse's presence check saying it was done.
        if (this._helpLoading && this._helpLoadingFor === language) {
            return this._helpLoading;
        }
        this._helpLoadingFor = language;
        this._helpLoading = (async () => {
            try {
                const res = await fetch(ConfigLanguage.localeUrl(language, 'help'));
                if (!res.ok) return;
                const extra = await res.json();
                const help = extra?.config || {};
                // The language may have changed again while this was in flight;
                // merging now would drop the wrong prose into the new bundle.
                if (this.currentLanguage && this.currentLanguage !== language) return;
                this.translations = this.translations || {};
                this.translations.config = { ...(this.translations.config || {}), ...help };
                this._helpLoadedFor = language;
            } catch {
                // Left for the next attempt; the fallbacks carry the panel.
            } finally {
                if (this._helpLoadingFor === language) {
                    this._helpLoading = null;
                    this._helpLoadingFor = null;
                }
            }
        })();
        return this._helpLoading;
    }

    /**
     * Get translated text for a key
     * @param {string} key - Translation key (e.g., 'config.title')
     * @returns {string} Translated text or key if not found
     */
    /*
     * Look a key up, treating a dot as either a level or part of a name.
     *
     * The dot was only ever a level, and the locale files do not agree: a
     * little under eighty keys are stored as one literal name with a dot in
     * it -- "widgetAbout.health" sitting directly under "config" rather than
     * a "widgetAbout" object holding "health". Walking alone never reached
     * any of them, so about three hundred translations across the four
     * languages were written, kept in step, and never once displayed. What a
     * reader saw instead was the English hardcoded beside the call, which is
     * why it looked like nobody had translated widget names, weather, layout
     * presets or background presets rather than like a lookup that misses.
     *
     * At every level the rest of the path is tried as one literal name before
     * the next dot is treated as another level. Measured across all four
     * files first: no key is reachable both ways, so nothing that resolved
     * before resolves differently now.
     */
    t(key) {
        if (typeof key !== 'string') return String(key);
        const parts = key.split('.');
        let node = this.translations ?? {};
        for (let at = 0; at < parts.length; at += 1) {
            if (node == null || typeof node !== 'object') {
                return key;
            }
            const literal = node[parts.slice(at).join('.')];
            if (typeof literal === 'string') {
                return literal;
            }
            node = node[parts[at]];
        }
        return typeof node === 'string' ? node : key;
    }

    /** Debounced search index rebuild after translated DOM text changes. */
    scheduleSearchIndexRefresh() {
        if (!document.getElementById('config-main')) return;
        clearTimeout(this._searchIndexRefreshTimer);
        this._searchIndexRefreshTimer = setTimeout(() => {
            window.ConfigSettingsSearch?.refreshIndex?.();
        }, 120);
    }

    /**
     * Apply translations to elements with data-i18n attribute
     */
    applyTranslations() {
        // Handle standard data-i18n
        const elements = document.querySelectorAll('[data-i18n]');
        elements.forEach(element => {
            const key = element.getAttribute('data-i18n');
            const translation = this.t(key);
            if (translation === key) {
                // Missing key: keep existing template text instead of showing raw i18n key.
                return;
            }
            if (element.hasAttribute('aria-label')) {
                element.setAttribute('aria-label', translation);
            } else if (/<[a-z][\s\S]*>/i.test(translation)) {
                // Only use innerHTML for translations that intentionally carry markup
                // (e.g. <kbd>, <strong>); plain labels use textContent to stay safe.
                element.innerHTML = translation;
            } else {
                element.textContent = translation;
            }
        });

        // Handle data-i18n-placeholder
        const placeholderElements = document.querySelectorAll('[data-i18n-placeholder]');
        placeholderElements.forEach(element => {
            const key = element.getAttribute('data-i18n-placeholder');
            const translation = this.t(key);
            if (translation === key) {
                return;
            }
            element.placeholder = translation;
        });

        // Handle data-i18n-tooltip
        const toolbarKbdTooltipIds = new Set([
            'quick-add-toolbar-btn',
            'search-button',
            'commands-button',
            'finders-button',
            'recent-bookmarks-button',
            'help-button',
            'collapse-all-button',
            'page-overview-header-btn',
            'tag-cloud-toggle-btn',
        ]);
        const tooltipElements = document.querySelectorAll('[data-i18n-tooltip]');
        tooltipElements.forEach(element => {
            if (toolbarKbdTooltipIds.has(element.id)) return;
            const key = element.getAttribute('data-i18n-tooltip');
            const translation = this.t(key);
            if (translation === key) {
                return;
            }
            element.setAttribute('data-tooltip', translation);
        });
        toolbarKbdTooltipIds.forEach((id) => {
            document.getElementById(id)?.removeAttribute('data-tooltip');
        });

        document.querySelectorAll('[data-i18n-aria]').forEach((element) => {
            const key = element.getAttribute('data-i18n-aria');
            const translation = this.t(key);
            if (translation === key) return;
            element.setAttribute('aria-label', translation);
        });

        const mgr = window.configManager;
        if (mgr?.settings && mgr.settingsData) {
            mgr.settings.updateLayoutDensityPreview(
                mgr.settingsData.layoutPreset || 'default',
                mgr.settingsData.densityMode || 'compact'
            );
        }
        if (document.getElementById('config-main')) {
            window.ConfigSettingsSearch?.relocateForLayout?.();
            window.ConfigSettingsSearch?.syncMobileLayout?.({ rebuildIndex: false });
            // Tips are injected, not data-i18n markup, so applyTranslations does not
            // reach them; re-render so a language switch updates them too.
            window.ConfigHelpTips?.render?.({ t: (key) => this.t(key) });
            this.scheduleSearchIndexRefresh();
            const tab = window.configManager?.ui?._currentTab;
            if (tab) {
                window.configManager.ui.updateTabSaveMode(tab);
            }
        }
        // Everything that draws words of its own (theme-group-words.js) reads
        // the new language from here, on the dashboard as well as in config.
        document.dispatchEvent(new CustomEvent('nextdash:translations-applied', { detail: { language: this } }));
    }

    /**
     * Setup language selector
     */
    setupLanguageSelector() {
        const languageSelect = document.getElementById('language-select');
        if (!languageSelect) return;

        // Populate options
        languageSelect.innerHTML = '';
        const nameKeys = {
            en: 'config.languageNameEn',
            nl: 'config.languageNameNl',
            de: 'config.languageNameDe',
            fr: 'config.languageNameFr',
            zh: 'config.languageNameZh',
            es: 'config.languageNameEs',
        };
        Object.keys(this.availableLanguages).forEach(lang => {
            const option = document.createElement('option');
            option.value = lang;
            const labelKey = nameKeys[lang];
            const label = labelKey ? this.t(labelKey) : '';
            option.textContent = label && label !== labelKey ? label : this.availableLanguages[lang];
            languageSelect.appendChild(option);
        });

        // Set current value
        languageSelect.value = this.currentLanguage;

    }



    /**
     * Initialize with current language
     * @param {string} lang - Current language
     */
    async init(lang) {
        this.currentLanguage = lang;
        await this.loadTranslations(lang);
    }
}
