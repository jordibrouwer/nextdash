/**
 * Search Command: :theme
 * Changes the theme in the dashboard
 */

class SearchCommandTheme {
    constructor(language = null) {
        this.language = language;
        this.themes = [];
        this.customThemes = {};

        // Load themes on initialization
        this.loadThemes();
    }

    setLanguage(language) {
        this.language = language;
    }

    async loadThemes() {
        try {
            // Load custom themes from API
            const response = await fetch('/api/colors/custom-themes');
            if (response.ok) {
                this.customThemes = await response.json();
            } else {
                this.customThemes = {};
            }
        } catch (error) {
            console.error('Error loading custom themes:', error);
            this.customThemes = {};
        }

        // Build complete theme list
        this.themes = ['light', 'dark'];

        // Add custom themes
        if (this.customThemes && typeof this.customThemes === 'object') {
            if (Array.isArray(this.customThemes)) {
                this.themes = this.themes.concat(this.customThemes);
            } else {
                this.themes = this.themes.concat(Object.keys(this.customThemes));
            }
        }
    }

    getCurrentThemeId() {
        const dash = window.dashboardInstance;
        return document.body.getAttribute('data-theme')
            || dash?.settings?.theme
            || 'dark';
    }

    _buildThemeRow(themeId) {
        const displayName = this.getThemeDisplayName(themeId);
        const current = this.getCurrentThemeId();
        const name = themeId === current ? `${displayName} ✓` : displayName;
        return {
            name,
            shortcut: ':theme',
            stateId: `theme:${themeId}`,
            action: () => {
                const previous = window.dashboardInstance?.settings?.theme;
                const saved = this.applyTheme(themeId);
                if (window.dashboardInstance?.settings) {
                    window.dashboardInstance.settings.theme = themeId;
                }
                // A theme of the reader's own may bring a look. Only those
                // load config for it; a packaged theme has none.
                if (window.ThemeUtils?.isUserCustomThemeId?.(themeId)) {
                    void Promise.resolve(saved).then(() =>
                        window.dashboardInstance?.config?.applyThemeLookAndSave?.(themeId, previous));
                }
                return { stateId: `theme:${themeId}` };
            },
            type: 'command'
        };
    }

    handle(args) {
        // If args has one empty string, treat as no args
        const effectiveArgs = (args.length === 1 && args[0] === '') ? [] : args;

        if (effectiveArgs.length === 0) {
            return this.themes.map((themeId) => this._buildThemeRow(themeId));
        }

        const themeQuery = effectiveArgs.join(' ').toLowerCase();
        const matchingThemes = this.themes.filter((themeId) => {
            const displayName = this.getThemeDisplayName(themeId);
            return displayName.toLowerCase().startsWith(themeQuery);
        });

        return matchingThemes.map((themeId) => this._buildThemeRow(themeId));
    }

    /**
     * Get the display name for a theme ID
     * @param {string} themeId - The theme ID
     * @returns {string} The display name
     */
    getThemeDisplayName(themeId) {
        if (themeId === 'light') return 'ThinkDashboard Modern [light]';
        if (themeId === 'dark') return 'ThinkDashboard Modern [dark]';

        if (this.customThemes && typeof this.customThemes === 'object') {
            if (Array.isArray(this.customThemes)) {
                return themeId;
            }
            const themeValue = this.customThemes[themeId];
            if (themeValue && typeof themeValue === 'object' && themeValue.name) {
                return themeValue.name;
            }
            return themeValue || themeId;
        }

        return themeId;
    }

    /**
     * Apply a theme
     * @param {string} theme - The theme name to apply
     */
    async applyTheme(theme) {
        const safeTheme = theme || 'dark';
        const dash = window.dashboardInstance;
        const previous = dash?.settings?.theme;

        // Remove all theme classes
        document.body.classList.remove('dark', 'light');

        // Remove any custom theme classes
        const themeIds = Array.isArray(this.customThemes)
            ? this.customThemes
            : Object.keys(this.customThemes || {});
        themeIds.forEach(themeId => {
            document.body.classList.remove(themeId);
        });

        // Add the new theme class
        document.body.classList.add(safeTheme);
        document.body.setAttribute('data-theme', safeTheme);

        const deviceSpecific = localStorage.getItem('deviceSpecificSettings') === 'true';

        if (deviceSpecific) {
            const settings = localStorage.getItem('dashboardSettings');
            if (settings) {
                try {
                    const parsed = JSON.parse(settings);
                    // Update theme in localStorage
                    parsed.theme = safeTheme;
                    if (window.DeviceSettingsMerge?.saveDeviceLocalSettings) {
                        window.DeviceSettingsMerge.saveDeviceLocalSettings(parsed);
                    } else {
                        localStorage.setItem('dashboardSettings', JSON.stringify(parsed));
                    }
                } catch (e) {
                    console.error('Error parsing dashboard settings:', e);
                }
            }
        } else {
            // Through saveSettings, so this tab knows what the server now holds;
            // written around it, changing the value back in Config jumped back.
            const app = window.dashboardInstance;
            if (app?.settings && typeof app.saveSettings === 'function') {
                app.settings.theme = safeTheme;
                await app.saveSettings({ keys: ['theme'] });
            } else {
                try {
                    const response = await (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)('/api/settings');
                    if (response.ok) {
                        const currentSettings = await response.json();
                        currentSettings.theme = safeTheme;

                        // Save updated settings to server
                        await (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)('/api/settings', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(currentSettings)
                        });
                    }
                } catch (error) {
                    console.error('Error saving theme to server:', error);
                    if (window.dashboardInstance?.showNotification) {
                        window.dashboardInstance.showNotification('Failed to save theme to server.', 'error', { duration: 6000 });
                    }
                }
            }
        }

        // Drawn the way the Appearance picker draws it: paired with the OS
        // under Follow system, and with the theme's own Auto background.
        // ThemeLoader alone drew the half named and kept the old background.
        if (dash?.settings) dash.settings.theme = safeTheme;
        if (dash?.config?.applyThemeLive) {
            dash.config.applyThemeLive();
        } else if (dash?.initializeAutoDarkMode) {
            dash.initializeAutoDarkMode();
        } else if (window.ThemeLoader && typeof window.ThemeLoader.applyTheme === 'function') {
            const currentFontSize = window.ThemeLoader.getFontSize ? window.ThemeLoader.getFontSize() : 'm';
            window.ThemeLoader.applyTheme(safeTheme, currentFontSize);
        } else {
            console.warn('ThemeLoader not available');
        }

        const randomActive = window.ThemeIconStyling?.isRandomThemeModeActive?.(dash?.settings) === true
            || (window.ThemeUtils?.normalizeRandomThemeMode?.(dash?.settings) ?? dash?.settings?.randomThemeMode ?? 'off') !== 'off';
        if (randomActive && safeTheme !== previous && dash?.showNotification) {
            const key = 'config.randomThemeChoiceSavedHint';
            const fallback = 'Random theme is on — your choice is saved, but the display keeps picking from the pool until you turn random off.';
            let message = fallback;
            if (this.language?.t) {
                const translated = this.language.t(key);
                if (translated && translated !== key) message = translated;
            }
            dash.showNotification(message, 'info', { duration: 3500 });
        }
    }
}

// Export for use in other modules
window.SearchCommandTheme = SearchCommandTheme;
