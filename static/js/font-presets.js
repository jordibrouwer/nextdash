/**
 * Preset UI fonts + optional custom upload (via fontPreset "custom" + customFontPath).
 * Sets --font-family-dashboard (the font of the dashboard page; every other screen
 * is Inter, see font-size.css). Every preset is a local file: css/fonts.css
 * declares them all from /static/fonts, and a browser fetches one only once the
 * page uses it. Nothing is loaded from a font CDN.
 */
(function (global) {
    const PRESET_IDS = [
        'source-code-pro',
        'jetbrains-mono',
        'ibm-plex-mono',
        'inter',
        'ibm-plex-sans',
        'dm-sans',
        'system'
    ];

    const CSS_STACK = {
        'source-code-pro': "'Source Code Pro', monospace",
        'jetbrains-mono': "'JetBrains Mono', monospace",
        'ibm-plex-mono': "'IBM Plex Mono', monospace",
        inter: "'Inter', system-ui, sans-serif",
        'ibm-plex-sans': "'IBM Plex Sans', system-ui, sans-serif",
        'dm-sans': "'DM Sans', system-ui, sans-serif",
        system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
    };

    const MONO_PRESETS = new Set(['source-code-pro', 'jetbrains-mono', 'ibm-plex-mono']);

    function hasCustomFontPath(settings) {
        return !!(settings && settings.customFontPath && String(settings.customFontPath).trim());
    }

    function normalizePresetId(id, customFontPath) {
        const k = String(id || '').toLowerCase().trim();
        if (k === 'custom') {
            return customFontPath ? 'custom' : 'source-code-pro';
        }
        return PRESET_IDS.includes(k) ? k : 'source-code-pro';
    }

    /** Sync fontPreset + enableCustomFont from stored settings (legacy enableCustomFont supported). */
    function normalizeFontSettings(settings) {
        if (!settings) return;
        const path = hasCustomFontPath(settings) ? String(settings.customFontPath).trim() : '';

        if (settings.fontPreset === 'custom') {
            if (path) {
                settings.enableCustomFont = true;
            } else {
                settings.fontPreset = 'source-code-pro';
                settings.enableCustomFont = false;
            }
            return;
        }

        if (path && settings.enableCustomFont === true) {
            const preset = String(settings.fontPreset || '').toLowerCase().trim();
            if (!preset || !PRESET_IDS.includes(preset)) {
                settings.fontPreset = 'custom';
                settings.enableCustomFont = true;
                return;
            }
        }

        settings.fontPreset = normalizePresetId(settings.fontPreset, path);
        settings.enableCustomFont = false;
    }

    function resolveActiveFontPreset(settings) {
        normalizeFontSettings(settings);
        return settings?.fontPreset || 'source-code-pro';
    }

    // Raised by every choice, so a font that loads after the next one was made
    // is not put on over it.
    let fontChoice = 0;

    function applyCustomFontFile(fontPath) {
        if (!fontPath) return Promise.resolve();
        const mine = fontChoice;
        const fontName = 'CustomFont';
        const fontFace = new FontFace(fontName, `url(${fontPath}?t=${Date.now()})`);
        return fontFace
            .load()
            .then((loadedFace) => {
                if (mine !== fontChoice) return;
                document.fonts.add(loadedFace);
                document.documentElement.style.setProperty('--font-family-dashboard', `'${fontName}', monospace`);
                document.documentElement.setAttribute('data-font-preset', 'custom');
            })
            .catch((err) => {
                console.error('Error loading custom font:', err);
            });
    }

    /**
     * @param {Object} settings - fontPreset, customFontPath, enableCustomFont (legacy)
     */
    function applyMainFont(settings) {
        const s = settings || {};
        normalizeFontSettings(s);
        fontChoice += 1;

        if (s.fontPreset === 'custom' && hasCustomFontPath(s)) {
            if (global.ConfigFont && typeof global.ConfigFont.applyFont === 'function') {
                global.ConfigFont.applyFont(s.customFontPath);
            } else {
                applyCustomFontFile(s.customFontPath);
            }
            // Code and addresses go back to the default mono, as with a sans preset.
            document.documentElement.style.removeProperty('--font-family-mono');
            return;
        }

        const preset = normalizePresetId(s.fontPreset, s.customFontPath);
        document.documentElement.setAttribute('data-font-preset', preset);
        const stack = CSS_STACK[preset] || CSS_STACK.inter;
        document.documentElement.style.setProperty('--font-family-dashboard', stack);
        // A sans preset keeps code and URLs on the default mono; a mono preset takes them along.
        if (MONO_PRESETS.has(preset)) {
            document.documentElement.style.setProperty('--font-family-mono', stack.replace(/, monospace$/, '') + ', ui-monospace, monospace');
        } else {
            document.documentElement.style.removeProperty('--font-family-mono');
        }
    }

    global.DashboardFont = {
        PRESET_IDS,
        hasCustomFontPath,
        normalizePresetId,
        normalizeFontSettings,
        resolveActiveFontPreset,
        applyMainFont,
        applyCustomFontFile
    };
})(typeof window !== 'undefined' ? window : this);
