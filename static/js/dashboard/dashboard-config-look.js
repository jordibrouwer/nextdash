/**
 * Config → Appearance → Background and Surface.
 *
 * Two tabs that used to be one long panel on Look: what is behind the
 * dashboard (the source, the backdrop a theme draws, the sliders on it, the
 * pattern and the opacity) and what lies on it (depth, glow, effects, and the
 * card glass). The controls that moved keep the data-appearance-* hooks they
 * had, so bindAppearanceControls binds them as before; what is new is bound
 * here, by bindLookControls, which it calls at the end.
 *
 * The backdrop is chosen in one of three ways, and the answer is stored the way
 * the server reads it (see themeBackdrop in models.go):
 *
 *   follow      the theme's own backdrop
 *   off         none
 *   <recipe>    one of themeBackdropRecipes, in the colours of whichever theme
 *               is on screen
 *
 * Like Depth, Glow and Effects it belongs to the theme on screen, or to every
 * theme when "Use these for every theme" is ticked.
 */
(function (global) {
    'use strict';

    const DEFAULT_TUNING = { strength: 1, scale: 1, seed: 0, blur: 0, brightness: 1, saturate: 1, tint: 0, calm: 0.5 };

    /** The sliders: [key, label key, fallback label, min, max, step, unit]. */
    const TUNING_SLIDERS = [
        ['strength', 'config.backdropStrength', 'Intensity', 0, 2, 0.05],
        ['scale', 'config.backdropScale', 'Scale', 0.5, 2, 0.05],
        ['seed', 'config.backdropSeed', 'Variant', 0, 40, 1],
        ['blur', 'config.backdropBlur', 'Blur', 0, 20, 1],
        ['brightness', 'config.backdropBrightness', 'Brightness', 0.3, 1.4, 0.05],
        ['saturate', 'config.backdropSaturate', 'Saturation', 0, 2, 0.05],
        ['tint', 'config.backdropTint', 'Theme tint', 0, 0.9, 0.05],
        ['calm', 'config.backdropCalm', 'Quiet centre', 0, 1, 0.05],
    ];

    /** The CSS variable each slider drives on <html>; the seed has none. */
    const TUNING_VARS = {
        strength: ['--bd-strength', (v) => String(v)],
        scale: ['--bd-scale', (v) => String(v)],
        blur: ['--bd-blur', (v) => `${v}px`],
        brightness: ['--bd-brightness', (v) => String(v)],
        saturate: ['--bd-saturate', (v) => String(v)],
        tint: ['--bd-tint', (v) => String(v)],
    };


    function esc(config, value) {
        return config.dash.escapeHtml(String(value));
    }

    function tuningOf(config) {
        return { ...DEFAULT_TUNING, ...(config.dash.settings?.backdropTuning || {}) };
    }

    function formatTuning(key, value) {
        if (key === 'seed') return String(Math.round(value));
        if (key === 'blur') return `${Math.round(value)}px`;
        return Number(value).toFixed(2).replace(/0$/, '');
    }

    /** #rrggbb from a computed colour, or null when it is anything else. */
    function hexOf(value) {
        const v = String(value || '').trim();
        return /^#[0-9a-f]{6}$/i.test(v) ? v : null;
    }

    function channels(hex) {
        return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    }

    Object.assign(global.DashboardConfig.prototype, {

        /* ------------------------------------------------------------------ */
        /* Shared                                                             */
        /* ------------------------------------------------------------------ */

        /** The word a stored backdrop choice stands for here, for this theme. */
        backdropChoice() {
            const settings = this.dash.settings || {};
            const forced = String(settings.themeBackdrop || 'follow').toLowerCase();
            const own = settings.themeSurfacePrefs?.[this.currentThemeId()]?.backdrop;
            if (forced !== 'follow' && forced !== 'on') return forced;
            return own || 'follow';
        },

        /**
         * The drawing the Material style select shows. Install-wide in every scope: it is stored
         * in settings.materialStyle (setMaterialStyle), and the per-theme answers do not hold it.
         * A "follow the theme" here would have nothing to follow, and chose classic when picked.
         */
        materialStyleValue() {
            return this.dash.settings?.materialStyle === 'signature' ? 'signature' : 'classic';
        },

        materialStyleOptions() {
            return [['signature', 'Signature'], ['classic', 'Classic']];
        },

        /**
         * The quiet centre the slider shows: install-wide when the scope is every
         * theme, otherwise this theme's own, falling back to the install-wide one.
         */
        calmValue() {
            const settings = this.dash.settings || {};
            const own = settings.themeSurfacePrefs?.[this.currentThemeId()]?.calm;
            if (this.surfaceScope() !== 'global' && typeof own === 'number') return own;
            return tuningOf(this).calm;
        },

        /** Store the quiet centre where the scope says it belongs, and draw it. */
        setCalm(value) {
            const settings = this.dash.settings;
            if (!settings) return;
            if (this.surfaceScope() === 'global') {
                settings.backdropTuning = { ...tuningOf(this), calm: value };
            } else {
                const prefs = settings.themeSurfacePrefs || (settings.themeSurfacePrefs = {});
                const entry = prefs[this.currentThemeId()] || (prefs[this.currentThemeId()] = {});
                entry.calm = value;
            }
            void this.applyResolvedSurfaces();
        },

        /** Store a backdrop choice where the scope says it belongs, and draw it. */
        setBackdropChoice(value) {
            const settings = this.dash.settings;
            if (!settings) return;
            if (this.surfaceScope() === 'global') {
                settings.themeBackdrop = value;
            } else {
                // Same reasoning as setSurface: a forced value would outrank
                // the per-theme one and the control would look dead.
                settings.themeBackdrop = 'follow';
                const prefs = settings.themeSurfacePrefs || (settings.themeSurfacePrefs = {});
                const entry = prefs[this.currentThemeId()] || (prefs[this.currentThemeId()] = {});
                if (value === 'follow') {
                    delete entry.backdrop;
                    if (!Object.keys(entry).length) delete prefs[this.currentThemeId()];
                } else {
                    entry.backdrop = value;
                }
            }
            void this.applyResolvedSurfaces();
            this.persistAppearance();
        },

        /** Surface metadata for the theme on screen: what "follow" stands for. */
        themeOwnSurfaces() {
            return window.ThemeLoader?.surfaceMetaFor?.(this.displayTheme()) || {};
        },

        /* ------------------------------------------------------------------ */
        /* Background tab                                                     */
        /* ------------------------------------------------------------------ */

        renderAppearanceBackgroundBody() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const s = this.dash.settings || {};

            // --- the source: the background drawn over the backdrop ---
            const bgType = s.backgroundType || 'none';
            const bgTypes = [
                ['auto', t('config.backgroundAuto', 'Auto')],
                ['none', t('config.backgroundNone', 'None')],
                ['gradient', t('config.backgroundGradient', 'Gradient')],
                ['image', t('config.backgroundImage', 'Image')],
            ];
            const bgChoices = bgTypes.map(([val, label]) =>
                `<button type="button" class="config-choice${bgType === val ? ' is-active' : ''}" data-appearance-bg="${e(val)}" aria-pressed="${bgType === val}">${e(label)}</button>`).join('');
            const opacity = window.VisualSettings?.clampBackgroundOpacity
                ? window.VisualSettings.clampBackgroundOpacity(s.backgroundOpacity)
                : (Number.isFinite(Number(s.backgroundOpacity)) ? Number(s.backgroundOpacity) : 1);
            const presets = window.VisualSettings?.BACKGROUND_PRESETS || {};
            const activeGradient = s.backgroundGradient || '';
            const swatches = Object.entries(presets).map(([name, css]) =>
                `<button type="button" class="config-bg-swatch${activeGradient === name ? ' is-active' : ''}"
                         data-appearance-gradient="${e(name)}" style="background:${e(css)}"
                         aria-pressed="${activeGradient === name}"
                         aria-label="${e(t(`config.backgroundPreset.${name}`, name))}"
                         title="${e(t(`config.backgroundPreset.${name}`, name))}"></button>`).join('');
            const detail = bgType === 'auto'
                ? `<p class="config-field-hint">${e(t('config.backgroundAutoHint', 'A gradient matched to your active theme.'))}</p>`
                : bgType === 'gradient'
                    ? `<div class="config-field">
                           <span class="config-field-label">${e(t('config.backgroundGradientLabel', 'Gradient'))}</span>
                           <div class="config-bg-swatches" role="group">${swatches}</div>
                           <p class="config-field-hint">${e(t('config.backgroundGradientHint', 'Thirteen presets, from dark to light. Pair a light gradient with a light theme.'))}</p>
                       </div>`
                    : bgType === 'image'
                        ? `<div class="config-field">
                               <span class="config-field-label">${e(t('config.backgroundImageUrlLabel', 'Image URL'))}</span>
                               <input type="url" class="config-text" data-appearance-text="backgroundImageUrl"
                                      value="${e(s.backgroundImageUrl || '')}" placeholder="https://example.com/image.jpg">
                               <p class="config-field-hint">${e(t('config.backgroundImageUrlHint', 'A direct link to an image file. Lower the opacity below if it makes the bookmarks hard to read.'))}</p>
                           </div>`
                        : '';

            return `
                <div class="config-panel">
                    <h3 class="config-panel-title">${e(t('config.appearanceBackgroundTitle', 'Background'))}</h3>
                    <p class="config-panel-note">${e(t('config.appearanceBackgroundNote', 'What sits behind the bookmarks. Auto follows your theme; Gradient and Image let you choose your own, and opacity fades it back so the text stays readable. It is drawn over the backdrop below.'))}</p>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.backgroundLabel', 'Source'))}</span>
                        <div class="config-choices" role="group">${bgChoices}</div>
                        ${this.appearanceAff('backgroundType')}
                    </div>
                    ${detail}
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.backgroundOpacityLabel', 'Opacity'))}</span>
                        <input type="range" class="config-range" data-appearance-range="backgroundOpacity" min="0.65" max="1" step="0.05" value="${opacity}">
                        <span class="config-range-value">${Math.round(opacity * 100)}%</span>
                        ${this.appearanceAff('backgroundOpacity')}
                    </div>
                </div>
                ${this.renderBackdropPanel()}
                ${this.renderPatternPanel()}`;
        },

        /** The pattern drawn over the backdrop; on the Background tab and in the theme browser. */
        renderPatternPanel() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const current = this.dash.settings?.backgroundPattern || 'auto';
            const patterns = [['auto', 'Follow the theme'], ['dots', 'Dots'], ['grid', 'Grid'], ['lines', 'Lines'], ['hatch', 'Hatch'], ['none', 'None']];
            const options = patterns.map(([option, label]) =>
                `<option value="${option}"${current === option ? ' selected' : ''}>${e(t('config.backgroundPattern' + option.charAt(0).toUpperCase() + option.slice(1), label))}</option>`).join('');
            return `
                <div class="config-panel">
                    <h3 class="config-panel-title">${e(t('config.appearancePatternTitle', 'Pattern'))}</h3>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.backgroundPatternLabel', 'Pattern over it'))}</span>
                        <select class="config-select" data-appearance-select="backgroundPattern">${options}</select>
                        ${this.appearanceAff('backgroundPattern')}
                        <p class="config-panel-note">${e(t('config.backgroundPatternNote', 'A texture drawn over the backdrop. Left to the theme, there is none while a backdrop is shown; with the backdrop off, most themes ask for dots and a few for something that suits them. Pick one to draw it over anything. Lines and hatch cover more of the page than dots do.'))}</p>
                    </div>
                </div>`;
        },

        renderBackdropPanel() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const choice = this.backdropChoice();
            const mode = choice === 'off' ? 'off' : (choice === 'follow' || choice === 'on' ? 'follow' : 'pick');
            const own = this.themeOwnSurfaces();
            const modes = [
                ['follow', t('config.backdropFollow', 'Follow the theme')],
                ['pick', t('config.backdropPick', 'Choose one')],
                ['off', t('config.backdropOff', 'Off')],
            ];
            const seg = modes.map(([val, label]) =>
                `<button type="button" class="config-choice${mode === val ? ' is-active' : ''}" data-backdrop-mode="${val}" aria-pressed="${mode === val}">${e(label)}</button>`).join('');
            const scopeNote = this.surfaceScope() === 'global'
                ? t('config.backdropScopeGlobal', 'This holds for every theme.')
                : this._lookStudio
                    ? t('config.backdropScopeStudio', 'This belongs to the theme you are on. “Applies to” below makes it hold for every theme.')
                    : t('config.backdropScopeTheme', 'This belongs to the theme you are on. Tick “Use these for every theme” on the Surface tab to make it hold for all of them.');
            const followNote = own.backdrop
                ? t('config.backdropFollowNote', 'This theme draws “{recipe}”.').replace('{recipe}', (this._backdropData || this._lookStudio?.backdrops)?.labels?.[own.backdrop] || own.backdrop)
                : '';
            return `
                <div class="config-panel" data-backdrop-panel>
                    <h3 class="config-panel-title">${e(t('config.appearanceBackdropTitle', 'Backdrop'))}</h3>
                    <p class="config-panel-note">${e(t('config.appearanceBackdropNote', 'What is behind the content, under your own background image.'))}</p>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.themeBackdropLabel', 'Theme backdrop'))}</span>
                        <div class="config-choices" role="group">${seg}</div>
                        ${this.surfaceAff('themeBackdrop')}
                        ${mode === 'follow' && followNote ? `<p class="config-field-hint">${e(followNote)}</p>` : ''}
                        <p class="config-field-hint">${e(scopeNote)}</p>
                    </div>
                    ${mode === 'pick' ? `<div class="config-backdrop-picker" data-backdrop-grid role="group" aria-label="${e(t('config.backdropGridLabel', 'Backdrops'))}"></div>` : ''}
                    ${this._lookStudio ? '' : this.renderBackdropFine()}
                </div>`;
        },

        /**
         * The seven backdrop sliders and their reset, under Fine-tune in the
         * Backdrop panel. The look studio keeps them flat, in a panel of their
         * own (renderBackdropTuningPanel), and has no use for a fold.
         */
        renderBackdropFine() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const tuning = tuningOf(this);
            return this.renderFineFold({
                id: 'backdrop',
                changed: TUNING_SLIDERS.filter(([key]) => tuning[key] !== DEFAULT_TUNING[key]).length,
                body: `
                    <p class="config-field-hint">${e(t('config.backdropTuningNote', 'Intensity, scale and variant change the theme’s backdrop. Blur, brightness, saturation and tint change it and your own background image alike.'))}</p>
                    ${this.backdropTuningRows(tuning)}
                    <div class="config-field">
                        <button type="button" class="config-btn config-btn--field" data-backdrop-reset>${e(t('config.backdropTuningReset', 'Back to the defaults'))}</button>
                    </div>`,
            });
        },

        backdropTuningRows(tuning) {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const shown = (key) => (key === 'calm' ? this.calmValue() : tuning[key]);
            return TUNING_SLIDERS.map(([key, labelKey, fallback, min, max, step]) => `
                <div class="config-field config-field--slider" data-tuning-row="${key}"${shown(key) !== DEFAULT_TUNING[key] ? ' data-fine-changed' : ''}>
                    <span class="config-field-label">${e(t(labelKey, fallback))}</span>
                    <input type="range" class="config-range" data-backdrop-tuning="${key}" min="${min}" max="${max}" step="${step}" value="${shown(key)}">
                    <span class="config-range-value" data-tuning-out="${key}">${e(formatTuning(key, shown(key)))}</span>
                    ${key === 'seed' ? `<button type="button" class="config-btn config-btn--small" data-backdrop-roll aria-label="${e(t('config.backdropRoll', 'Roll a new variant'))}" title="${e(t('config.backdropRoll', 'Roll a new variant'))}">🎲</button>` : ''}
                    ${this.infoAff(`backdrop${key[0].toUpperCase()}${key.slice(1)}`)}
                </div>`).join('');
        },

        renderBackdropTuningPanel() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const rows = this.backdropTuningRows(tuningOf(this));
            return `
                <div class="config-panel" data-backdrop-tuning-panel>
                    <h3 class="config-panel-title">${e(t('config.backdropTuningTitle', 'Backdrop settings'))}</h3>
                    <p class="config-panel-note">${e(t('config.backdropTuningNote', 'Intensity, scale and variant change the theme’s backdrop. Blur, brightness, saturation and tint change it and your own background image alike.'))}</p>
                    ${rows}
                    <div class="config-field">
                        <button type="button" class="config-btn config-btn--field" data-backdrop-reset>${e(t('config.backdropTuningReset', 'Back to the defaults'))}</button>
                    </div>
                </div>`;
        },

        /**
         * The backdrop picker: short at first (this theme's own backdrop, a few like it, the ones used
         * last) and the whole library behind a button, with groups and a search. The thumbnails are
         * drawn in the colours of the theme on screen, and only once they scroll into view: a few
         * hundred of them at once is more than a slow machine wants.
         */
        async paintBackdropGrid(container, seed) {
            const grid = container.querySelector('[data-backdrop-grid]');
            if (!grid) return;
            const params = [];
            if (Number.isInteger(seed)) params.push(`seed=${seed}`);
            const themeId = this.currentThemeId?.();
            if (themeId) params.push(`theme=${encodeURIComponent(themeId)}`);
            let data = null;
            try {
                const res = await fetch(`/api/themes/backdrops${params.length ? `?${params.join('&')}` : ''}`);
                data = res.ok ? await res.json() : null;
            } catch (_) { /* the grid stays empty, which says so */ }
            if (!data || !grid.isConnected) return;
            this._backdropData = data;
            this.renderBackdropPicker(grid, data);
            const restore = this._backdropRestore;
            this._backdropRestore = null;
            if (restore) {
                const pane = grid.closest('[data-studio-pane]');
                if (pane && restore.top !== null) pane.scrollTop = restore.top;
                // The tile in the list it was clicked in: the same recipe can also stand under
                // This theme, Like it or Used lately, and the first of those is somewhere else.
                const sel = `[data-backdrop-recipe="${CSS.escape(restore.recipe)}"]`;
                const tile = (restore.inAll && grid.querySelector(`[data-backdrop-all] ${sel}`)) || grid.querySelector(sel);
                tile?.focus({ preventScroll: true });
            }
        },

        /** The recipes used last, newest first; kept in this browser only. */
        recentBackdrops() {
            try {
                const list = JSON.parse(localStorage.getItem('nextdash.backdropRecent') || '[]');
                return Array.isArray(list) ? list.filter((n) => typeof n === 'string') : [];
            } catch (_) { return []; }
        },

        rememberBackdrop(name) {
            if (!name || name === 'off' || name === 'follow' || name === 'on') return;
            try {
                const list = [name, ...this.recentBackdrops().filter((n) => n !== name)].slice(0, 8);
                localStorage.setItem('nextdash.backdropRecent', JSON.stringify(list));
            } catch (_) { /* the list is a convenience */ }
        },

        renderBackdropPicker(grid, data, opts = {}) {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const ui = opts.ui || this._backdropUI || (this._backdropUI = { open: false, cat: '', q: '' });
            const attr = opts.attr || 'data-backdrop-recipe';
            const again = () => this.renderBackdropPicker(grid, data, opts);
            const chosen = opts.chosen !== undefined ? opts.chosen : this.backdropChoice();
            const own = opts.own !== undefined ? opts.own : (this.themeOwnSurfaces().backdrop || '');
            const label = (name) => data.labels?.[name] || name;
            const catOf = (name) => data.categories?.[name] || '';
            const tile = (name, extra = '') => `<button type="button" class="config-backdrop-thumb${extra}${chosen === name ? ' is-active' : ''}" ${attr}="${e(name)}" aria-pressed="${chosen === name}" title="${e(label(name))}">
                    <span class="config-backdrop-sw" data-backdrop-lazy="${e(name)}"></span>
                    <span class="config-backdrop-name">${e(label(name))}${name === own && !extra.includes('big') ? ` <em>${e(t('config.backdropThemeMark', 'theme'))}</em>` : ''}</span>
                </button>`;
            const group = (title, names, extra = '') => names.length
                ? `<p class="config-backdrop-label">${e(title)}</p><div class="config-backdrop-row">${names.map((n) => tile(n, extra)).join('')}</div>` : '';
            // Like the theme's own: the same group, spread over the alphabet so four are four kinds.
            const ownCat = catOf(own);
            const same = data.recipes.filter((n) => n !== own && catOf(n) === ownCat).sort((x, y) => label(x).localeCompare(label(y)));
            const step = Math.max(1, Math.floor(same.length / 4));
            const related = same.filter((_, i) => i % step === 0).slice(0, 4);
            const recent = this.recentBackdrops().filter((n) => data.looks[n] && n !== own).slice(0, 4);
            const order = data.categoryOrder || [];
            const cats = order.filter((c) => data.recipes.some((n) => catOf(n) === c));
            const total = data.recipes.length;
            // Drawn again: the tiles the last drawing observed are about to go.
            grid._bdObserver?.disconnect();
            grid._bdObserver = null;
            grid.innerHTML = `
                ${opts.auto ? `<div class="config-backdrop-row"><button type="button" class="config-backdrop-thumb${chosen === '' ? ' is-active' : ''}" ${attr}="" aria-pressed="${chosen === ''}"><span class="config-backdrop-sw"></span><span class="config-backdrop-name">${e(t('config.themeCharAuto', 'Automatic'))}</span></button></div>` : ''}
                ${own && data.looks[own] ? group(opts.ownTitle || t('config.backdropOwnTitle', 'This theme'), [own], ' config-backdrop-thumb--big') : ''}
                ${group(ownCat ? t('config.backdropRelatedTitle', 'Like it') : '', related)}
                ${group(t('config.backdropRecentTitle', 'Used lately'), recent)}
                <button type="button" class="config-btn config-btn--field config-backdrop-all-toggle" data-backdrop-all-toggle aria-expanded="${ui.open}">
                    ${e(ui.open ? t('config.backdropHideAll', 'Hide all backdrops') : t('config.backdropShowAll', 'All backdrops ({n})').replace('{n}', total))}
                </button>
                ${ui.open ? `
                <div class="config-backdrop-chips" role="group" aria-label="${e(t('config.backdropGroups', 'Groups'))}">
                    ${['', ...cats].map((c) => `<button type="button" class="config-backdrop-chip${ui.cat === c ? ' is-active' : ''}" data-backdrop-cat="${e(c)}" aria-pressed="${ui.cat === c}">${e(c ? t('config.backdropCat.' + c.toLowerCase().replace(/[^a-z]+/g, '-'), c) : t('config.backdropAllGroups', 'All'))}</button>`).join('')}
                </div>
                <input type="search" class="config-input config-backdrop-search" data-backdrop-search value="${e(ui.q)}" placeholder="${e(t('config.backdropSearch', 'Search backdrops…'))}" aria-label="${e(t('config.backdropSearch', 'Search backdrops…'))}">
                <div class="config-backdrop-all" data-backdrop-all></div>
                <p class="config-field-hint" data-backdrop-count></p>` : ''}`;
            const paintLazy = (root) => {
                const paint = (el) => {
                    const look = data.looks[el.getAttribute('data-backdrop-lazy')];
                    if (!look) return;
                    el.style.cssText = `--bd-scale:0.5;--bd-strength:1;background-image:${look.image};background-size:${look.size};background-position:${look.position}`;
                    el.removeAttribute('data-backdrop-lazy');
                };
                const lazy = [...root.querySelectorAll('[data-backdrop-lazy]')];
                if (!('IntersectionObserver' in window)) { lazy.forEach(paint); return; }
                // One observer per picker: a new one per keystroke in the search
                // kept every tile it had been given, long after the tile was gone.
                if (!grid._bdObserver) {
                    const io = new IntersectionObserver((entries) => {
                        entries.forEach((en) => { if (en.isIntersecting) { paint(en.target); io.unobserve(en.target); } });
                    }, { rootMargin: '120px' });
                    grid._bdObserver = io;
                }
                lazy.forEach((el) => grid._bdObserver.observe(el));
            };
            const fillAll = () => {
                const box = grid.querySelector('[data-backdrop-all]');
                if (!box) return;
                box.querySelectorAll('[data-backdrop-lazy]').forEach((el) => grid._bdObserver?.unobserve(el));
                const q = ui.q.trim().toLowerCase();
                // A search looks through the whole library; the group only narrows the list while there is none.
                const names = data.recipes.filter((n) => (q
                    ? (label(n).toLowerCase().includes(q) || n.includes(q) || catOf(n).toLowerCase().includes(q))
                    : (!ui.cat || catOf(n) === ui.cat)));
                box.innerHTML = names.map((n) => tile(n)).join('');
                const count = grid.querySelector('[data-backdrop-count]');
                if (count) count.textContent = t('config.backdropCount', '{n} of {total}').replace('{n}', names.length).replace('{total}', total);
                paintLazy(box);
            };
            fillAll();
            paintLazy(grid);
            grid.querySelector('[data-backdrop-all-toggle]')?.addEventListener('click', () => {
                ui.open = !ui.open;
                again();
                if (ui.open) grid.querySelector('[data-backdrop-search]')?.focus({ preventScroll: true });
            });
            grid.querySelectorAll('[data-backdrop-cat]').forEach((btn) => btn.addEventListener('click', () => {
                ui.cat = btn.getAttribute('data-backdrop-cat') || '';
                again();
            }));
            grid.querySelector('[data-backdrop-search]')?.addEventListener('input', (ev) => {
                ui.q = ev.target.value;
                fillAll();
            });
        },

        /**
         * The theme editor's backdrop row: Automatic and every recipe. The
         * theme being edited is previewed on the page, so the tiles are drawn
         * in its own colours.
         */
        async paintThemeBackdropTiles(container, theme) {
            const grid = container.querySelector('[data-theme-backdrops]');
            if (!grid) return;
            const themeId = this._themeSelected || this.currentThemeId?.();
            let data = null;
            try {
                const res = await fetch(`/api/themes/backdrops${themeId ? `?theme=${encodeURIComponent(themeId)}` : ''}`);
                data = res.ok ? await res.json() : null;
            } catch (_) { /* the row stays empty */ }
            if (!data || !grid.isConnected) return;
            this._backdropData = data;
            const ui = this._themeBackdropUI || (this._themeBackdropUI = { open: false, cat: '', q: '' });
            const chosen = String(theme?.backdrop || '');
            this.renderBackdropPicker(grid, data, {
                ui, attr: 'data-theme-backdrop-tile', chosen, own: chosen && data.looks[chosen] ? chosen : '',
                ownTitle: this.t('config.backdropChosenTitle', 'Chosen'), auto: true,
            });
        },

        /* ------------------------------------------------------------------ */
        /* Surface tab                                                        */
        /* ------------------------------------------------------------------ */

        renderAppearanceSurfaceBody() {
            return `
                ${this.renderSurfacesPanel()}
                ${this.renderSurfaceScopePanel()}
                ${this.renderCardGlassPanel()}`;
        },

        /** Depth, Glow and Effects; on the Surface tab and in the theme browser. */
        renderSurfacesPanel() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const cap = (o) => o.charAt(0).toUpperCase() + o.slice(1);
            const select = (field, labelKey, label, options, optionKey, noteKey, note) => `
                <div class="config-field">
                    <span class="config-field-label">${e(t(labelKey, label))}</span>
                    <select class="config-select" data-appearance-select="${field}">
                        <option value="follow"${this.surfaceSelectValue(field) === 'follow' ? ' selected' : ''}>${e(t('config.themeSurfacesFollow', 'Follow the theme'))}</option>
                        ${options.map(([option, text]) => `<option value="${option}"${this.surfaceSelectValue(field) === option ? ' selected' : ''}>${e(t(optionKey + cap(option), text))}</option>`).join('')}
                    </select>
                    ${this.surfaceAff(field)}
                    <p class="config-panel-note">${e(t(noteKey, note))}</p>
                </div>`;
            return `
                <div class="config-panel">
                    <h3 class="config-panel-title">${e(t('config.appearanceSurfacesTitle', 'Surfaces'))}</h3>
                    <p class="config-panel-note">${e(t('config.appearanceSurfacesNote', 'How a theme is drawn, rather than which theme it is. Both apply to whichever one is on.'))}</p>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.materialStyleLabel', 'Material style'))}</span>
                        <select class="config-select" data-appearance-select="materialStyle">
                            ${this.materialStyleOptions().map(([option, text]) => `<option value="${option}"${this.materialStyleValue() === option ? ' selected' : ''}>${e(t('config.materialStyle' + cap(option), text))}</option>`).join('')}
                        </select>
                        ${this.infoAff('materialStyle')}
                        <p class="config-panel-note">${e(t('config.materialStyleNote', 'How a theme\'s material is drawn. Signature gives each material a surface of its own: glass, frost and aurora stop looking alike. Classic is the surface as it was.'))}</p>
                    </div>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.neutralAccentLabel', 'Accent of the neutrals'))}</span>
                        <select class="config-select" data-appearance-select="neutralAccent">
                            ${[['theme', 'The theme\'s own'], ['blue', 'Blue'], ['teal', 'Teal'], ['green', 'Green'], ['amber', 'Amber'], ['rose', 'Rose'], ['violet', 'Violet']].map(([option, text]) => `<option value="${option}"${(this.dash.settings?.neutralAccent || 'theme') === option ? ' selected' : ''}>${e(t('config.neutralAccent' + cap(option), text))}</option>`).join('')}
                        </select>
                        ${this.infoAff('neutralAccent')}
                        <p class="config-panel-note">${e(t('config.neutralAccentNote', 'The one colour of the neutral themes (Neutral, Stone, Gray, Zinc, Slate, Chalk, Concrete, Black). Every colour reads on every base, light and dark. Other themes keep their own accent.'))}</p>
                    </div>
                    ${select('themeDepth', 'config.themeDepthLabel', 'Depth',
                        [['flat', 'Flat'], ['soft', 'Soft'], ['rich', 'Rich'], ['vivid', 'Vivid'], ['glass', 'Glass']], 'config.themeDepth',
                        'config.themeDepthNote', 'How much of the theme is drawn behind the content: the tint in its greys, the raised surfaces, the wash behind the page. Follow the theme lets each theme bring its own.')}
                    ${select('categorySurface', 'config.categorySurfaceLabel', 'Category surface',
                        [['glass', 'Glass'], ['card', 'Card'], ['open', 'Open']], 'config.categorySurface',
                        'config.categorySurfaceNote', 'What a category and a widget sit on: a see-through pane, a solid card, or nothing at all. Follow the theme lets each theme bring its own.')}
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.widgetSurfaceLabel', 'Widget background'))}</span>
                        <select class="config-select" data-appearance-select="widgetSurface">
                            ${[['background', 'Background'], ['none', 'None']].map(([option, text]) => `<option value="${option}"${(this.dash.settings?.widgetSurface === 'none' ? 'none' : 'background') === option ? ' selected' : ''}>${e(t('config.widgetSurface' + option.charAt(0).toUpperCase() + option.slice(1), text))}</option>`).join('')}
                        </select>
                        ${this.infoAff('widgetSurface')}
                        <p class="config-panel-note">${e(t('config.widgetSurfaceNote', 'What tells a widget from a category: a header strip on its title, on every surface, and a card round it where nothing else is one. None draws it like a category.'))}</p>
                    </div>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.widgetOpacityLabel', 'Widget opacity'))}</span>
                        <span class="config-range-group">
                            <input type="range" class="config-range" data-appearance-range="widgetOpacity" min="0" max="100" step="5" value="${typeof this.dash.settings?.widgetOpacity === 'number' ? this.dash.settings.widgetOpacity : 50}">
                        <span class="config-range-value">${typeof this.dash.settings?.widgetOpacity === 'number' ? this.dash.settings.widgetOpacity : 50}%</span>
                        </span>
                        ${this.infoAff('widgetOpacity')}
                        <p class="config-panel-note">${e(t('config.widgetOpacityNote', 'How solid the card of a widget is. At 0 you see through it to the page; the title strip keeps a faint tint.'))}</p>
                    </div>
                    ${select('glowStrength', 'config.glowStrengthLabel', 'Glow',
                        [['soft', 'Soft'], ['full', 'Full'], ['off', 'Off']], 'config.glowStrength',
                        'config.glowStrengthNote', 'How far the theme’s own colour carries around a surface and around what you are acting on. Follow the theme lets each theme bring its own.')}
                    ${select('themeEffects', 'config.themeEffectsLabel', 'Effects',
                        [['full', 'Full'], ['held', 'Held back'], ['off', 'Off']], 'config.themeEffects',
                        'config.themeEffectsNote', 'How loudly a theme’s character is drawn: the shine on a lacquered surface, the glow around a neon one, the grain on a brushed one, and how round its corners are.')}
                </div>`;
        },

        /** "Use these for every theme"; the theme browser has it in its footer instead. */
        renderSurfaceScopePanel() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const s = this.dash.settings || {};
            return `
                <div class="config-panel">
                    <h3 class="config-panel-title">${e(t('config.appearanceSurfaceScopeTitle', 'Whose surfaces these are'))}</h3>
                    <p class="config-panel-note">${e(t('config.appearanceSurfaceScopeNote', 'Depth, Glow, Effects, the backdrop and the card glass can belong to the theme you are on, or to every theme.'))}</p>
                    <div class="config-field-row">
                        <label class="config-toggle">
                            <input type="checkbox" data-appearance-toggle="themeSurfacesForceAll"${s.themeSurfacesForceAll ? ' checked' : ''}>
                            <span>${e(t('config.themeSurfacesForceAllLabel', 'Use these for every theme'))}</span>
                        </label>
                        ${this.appearanceAff('themeSurfacesForceAll')}
                    </div>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.themeResetLabel', 'This theme'))}</span>
                        <button type="button" class="config-btn config-btn--field" data-appearance-action="reset-theme-surfaces">${e(t('config.themeResetToIdeal', 'Back to the theme’s own'))}</button>
                    </div>
                </div>`;
        },

        /** The glass numbers that apply now: this theme's own entry, or the forced one. */
        cardGlassEntry() {
            const settings = this.dash.settings || {};
            if (this.surfaceScope() === 'global') return settings.cardGlass || {};
            return settings.themeSurfacePrefs?.[this.currentThemeId()] || {};
        },

        renderCardGlassPanel() {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const entry = this.cardGlassEntry();
            const own = this.themeOwnSurfaces();
            const themeAlpha = Number(own.surfaceAlpha);
            const themeBlur = Number(own.surfaceBlur);
            const alpha = typeof entry.alpha === 'number' ? entry.alpha : (Number.isFinite(themeAlpha) ? themeAlpha : 1);
            const blur = typeof entry.blur === 'number' ? entry.blur : (Number.isFinite(themeBlur) ? themeBlur : 0);
            const isOwn = typeof entry.alpha === 'number' || typeof entry.blur === 'number';
            const depth = document.body?.getAttribute('data-depth');
            const seg = [['follow', t('config.glassFollow', 'Follow the theme')], ['own', t('config.glassOwn', 'Own')]].map(([val, label]) =>
                `<button type="button" class="config-choice${(isOwn ? 'own' : 'follow') === val ? ' is-active' : ''}" data-glass-mode="${val}" aria-pressed="${(isOwn ? 'own' : 'follow') === val}">${e(label)}</button>`).join('');
            // Opacity and blur are the detail; the studio shows them flat.
            const ownAttr = (k) => (typeof entry[k] === 'number' ? ' data-fine-changed' : '');
            const sliders = `
                    <div class="config-field config-field--slider"${ownAttr('alpha')}>
                        <span class="config-field-label">${e(t('config.cardGlassAlpha', 'Opacity'))}</span>
                        <input type="range" class="config-range" data-glass-range="alpha" min="0.2" max="1" step="0.05" value="${alpha}">
                        <span class="config-range-value" data-glass-out="alpha">${Math.round(alpha * 100)}%</span>
                        ${this.infoAff('cardGlassAlpha')}
                    </div>
                    <div class="config-field config-field--slider"${ownAttr('blur')}>
                        <span class="config-field-label">${e(t('config.cardGlassBlur', 'Blur'))}</span>
                        <input type="range" class="config-range" data-glass-range="blur" min="0" max="30" step="1" value="${blur}">
                        <span class="config-range-value" data-glass-out="blur">${Math.round(blur)}px</span>
                        ${this.infoAff('cardGlassBlur')}
                    </div>`;
            return `
                <div class="config-panel" data-glass-panel>
                    <h3 class="config-panel-title">${e(t('config.cardGlassTitle', 'Card glass'))}</h3>
                    <p class="config-panel-note">${e(t('config.cardGlassNote', 'How solid a pane is and how far the page is blurred behind it. Panes are only panes at depth Glass, so this shows there.'))}</p>
                    ${depth === 'glass' ? '' : `
                    <div class="config-glass-hint" data-glass-depth-hint>
                        <p class="config-field-hint">${e(t('config.cardGlassDepthHint', 'The theme on screen is not drawn at depth Glass, so nothing changes until it is.'))}</p>
                        <button type="button" class="config-btn config-btn--small" data-glass-action="depth">${e(t('config.cardGlassUseGlass', 'Use depth Glass'))}</button>
                    </div>`}
                    ${this.renderCardGlassLayoutHint(isOwn)}
                    <div class="config-field">
                        <div class="config-choices" role="group">${seg}</div>
                        ${this.infoAff('cardGlassMode')}
                    </div>
                    ${this._lookStudio ? sliders : this.renderFineFold({
                        id: 'glass',
                        changed: ['alpha', 'blur'].filter((k) => typeof entry[k] === 'number').length,
                        body: sliders,
                    })}
                    <div class="config-field-row">
                        <label class="config-toggle">
                            <input type="checkbox" data-glass-border${entry.border === 'on' ? ' checked' : ''}>
                            <span>${e(t('config.cardGlassBorder', 'A thin edge round the panes'))}</span>
                        </label>
                        ${this.infoAff('cardGlassBorder')}
                    </div>
                    <div class="config-field">
                        <span class="config-field-label">${e(t('config.cardGlassContrast', 'Text on a pane'))}</span>
                        <span class="config-glass-badge" data-glass-contrast></span>
                        ${this.infoAff('cardGlassContrast')}
                    </div>
                </div>`;
        },

        /**
         * What the layout does with card glass, when that is not obvious.
         *
         * Cards and Widgets draw a pane round every category. Default, Compact
         * and Masonry only get one once the reader picks Own numbers, and
         * Terminal, List and Launcher have none at all; without saying so the
         * sliders looked broken.
         */
        renderCardGlassLayoutHint(isOwn) {
            const t = (k, f) => this.t(k, f);
            const e = (v) => esc(this, v);
            const preset = this.dash.settings?.layoutPreset || 'default';
            const presets = window.LayoutUtils?.getLayoutPresets?.()
                || ['default', 'compact', 'cards', 'terminal', 'masonry', 'list', 'widgets', 'launcher'];
            const name = (p) => t(`config.layoutPresetName.${p}`, p);
            const columns = ['default', 'compact', 'masonry'].includes(preset);
            let text = '';
            if (columns && !isOwn) {
                text = t('config.cardGlassLayoutOwnHint', 'Your layout ({layout}) draws no cards of its own. Choose Own to give each category a glass pane, or pick a layout with cards.');
            } else if (!columns && preset !== 'cards' && preset !== 'widgets') {
                text = t('config.cardGlassLayoutNoneHint', 'Your layout ({layout}) has no panes for glass to work on; only widgets change. Cards and Widgets draw one round every category.');
            }
            // The layout itself, so its effect on the glass can be seen at once.
            // In config it saves like any setting; in the theme browser it is
            // previewed with the look until Apply.
            return `
                ${text ? `<p class="config-field-hint" data-glass-layout-hint>${e(text.replace('{layout}', name(preset)))}</p>` : ''}
                <div class="config-field">
                    <span class="config-field-label">${e(t('config.layoutPresetLabelShort', 'Layout preset'))}</span>
                    <select class="config-select" data-glass-layout>
                        ${presets.map((p) => `<option value="${e(p)}"${p === preset ? ' selected' : ''}>${e(name(p))}</option>`).join('')}
                    </select>
                    ${this.infoAff('layoutPreset')}
                </div>`;
        },

        /**
         * Store one change to the card glass where the scope says it belongs.
         * `patch` holds alpha, blur and border; null takes an answer away.
         */
        setCardGlass(patch) {
            const settings = this.dash.settings;
            if (!settings) return;
            const apply = (entry) => {
                for (const [key, value] of Object.entries(patch)) {
                    if (value === null || value === '' || value === undefined) delete entry[key];
                    else entry[key] = value;
                }
                return entry;
            };
            if (this.surfaceScope() === 'global') {
                settings.cardGlass = apply({ ...(settings.cardGlass || {}) });
            } else {
                const prefs = settings.themeSurfacePrefs || (settings.themeSurfacePrefs = {});
                const id = this.currentThemeId();
                const entry = apply({ ...(prefs[id] || {}) });
                if (Object.keys(entry).length) prefs[id] = entry; else delete prefs[id];
            }
            void this.applyResolvedSurfaces();
        },

        /** The ratio of the text colour to a pane over the backdrop, as a badge. */
        paintGlassContrast(container) {
            const badge = container.querySelector('[data-glass-contrast]');
            if (!badge) return;
            const cs = getComputedStyle(document.documentElement);
            const bg = hexOf(cs.getPropertyValue('--background-primary'));
            const surface = hexOf(cs.getPropertyValue('--background-secondary')) || bg;
            const text = hexOf(cs.getPropertyValue('--text-primary'));
            const accent = hexOf(cs.getPropertyValue('--accent-primary')) || text;
            const ratioOf = window.ThemeBrowser?.contrastRatio;
            if (!bg || !surface || !text || !ratioOf) { badge.textContent = ''; return; }

            const entry = this.cardGlassEntry();
            const own = this.themeOwnSurfaces();
            const alpha = typeof entry.alpha === 'number' ? entry.alpha
                : (Number.isFinite(Number(own.surfaceAlpha)) ? Number(own.surfaceAlpha) : 1);
            const tuning = tuningOf(this);
            // The backdrop averages out to the page colour with a little of the
            // accent in it, scaled by how strong it is drawn; the sliders then
            // lighten, darken and tint it. Close enough to say whether text
            // survives, which is all the badge claims.
            const b = channels(bg);
            const a = channels(accent);
            const k = 0.12 * tuning.strength;
            let under = b.map((v, i) => (v * (1 - k) + a[i] * k) * tuning.brightness);
            under = under.map((v, i) => v * (1 - tuning.tint) + b[i] * tuning.tint);
            const card = channels(surface).map((v, i) => v * alpha + under[i] * (1 - alpha));
            const toHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
            const ratio = ratioOf(text, toHex(card));
            if (ratio === null) { badge.textContent = ''; return; }
            const grade = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA large' : this.t('config.cardGlassLow', 'low');
            badge.textContent = `${grade} · ${ratio.toFixed(1)}:1`;
            badge.dataset.grade = ratio >= 4.5 ? 'ok' : ratio >= 3 ? 'warn' : 'bad';
        },

        /* ------------------------------------------------------------------ */
        /* Live application                                                   */
        /* ------------------------------------------------------------------ */

        /** Write the tuning to <html>; the seed is not a variable, see changeBackdropSeed. */
        applyBackdropTuning(tuning) {
            const root = document.documentElement;
            for (const [key, [name, fmt]] of Object.entries(TUNING_VARS)) {
                root.style.setProperty(name, fmt(tuning[key]));
            }
        },

        /** The seed lives in /api/theme.css: save it, then fetch that again. */
        async changeBackdropSeed(container, seed) {
            this.dash.settings.backdropTuning = { ...tuningOf(this), seed };
            await this.saveSettingsWithFeedback();
            this.reloadThemeCSS();
            void this.paintBackdropGrid(container, seed);
        },

        /* ------------------------------------------------------------------ */
        /* Binding                                                            */
        /* ------------------------------------------------------------------ */

        bindLookControls(container) {
            // "Follow the theme" is said in the theme's own numbers, which come
            // with the surface meta. It is usually in by now; when it is not,
            // draw once more as soon as it lands.
            const hasLookPanels = container.querySelector('[data-backdrop-panel], [data-glass-panel]');
            if (hasLookPanels && !window.ThemeLoader?.surfaceMetaFor?.(this.displayTheme()) && !this._lookMetaTried) {
                this._lookMetaTried = true;
                void window.ThemeLoader?.loadSurfaceMeta?.().then((meta) => {
                    if (meta) this.repaintAppearanceBody?.();
                });
            }
            container.querySelectorAll('[data-backdrop-mode]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const mode = btn.getAttribute('data-backdrop-mode');
                    if (mode === 'pick') {
                        const own = this.themeOwnSurfaces().backdrop;
                        this.setBackdropChoice(this._lastBackdropPick || own || 'mesh');
                    } else {
                        this.setBackdropChoice(mode);
                    }
                });
            });

            // The thumbnails are painted after the fetch comes back, so the
            // click is caught on the grid that holds them.
            container.querySelectorAll('[data-backdrop-grid]').forEach((grid) => {
                grid.addEventListener('click', (event) => {
                    const btn = event.target.closest('[data-backdrop-recipe]');
                    if (!btn) return;
                    this._lastBackdropPick = btn.getAttribute('data-backdrop-recipe');
                    this.rememberBackdrop(this._lastBackdropPick);
                    // The tab is painted again and its grid fills in after a fetch: remember where
                    // the reader was, so the chosen thumbnail keeps the focus and the scroll.
                    this._backdropRestore = {
                        recipe: this._lastBackdropPick,
                        top: grid.closest('[data-studio-pane]')?.scrollTop ?? null,
                        inAll: Boolean(btn.closest('[data-backdrop-all]')),
                    };
                    this.setBackdropChoice(this._lastBackdropPick);
                });
            });
            if (container.querySelector('[data-backdrop-grid]')) {
                void this.paintBackdropGrid(container, tuningOf(this).seed);
            }

            // The sliders: live while dragging, saved when let go. The seed is
            // different: its roll lives in the stylesheet, so letting go saves
            // it and fetches /api/theme.css again.
            container.querySelectorAll('[data-backdrop-tuning]').forEach((input) => {
                const key = input.getAttribute('data-backdrop-tuning');
                const out = container.querySelector(`[data-tuning-out="${key}"]`);
                input.addEventListener('input', () => {
                    const value = Number(input.value);
                    if (out) out.textContent = formatTuning(key, value);
                    if (key === 'calm') {
                        // Per theme or install-wide as the scope says; drawn by the
                        // resolved surfaces, not by the tuning variables.
                        this.setCalm(value);
                        input.closest('.config-field')?.toggleAttribute('data-fine-changed', value !== DEFAULT_TUNING.calm);
                        this.refreshFineSummary(input);
                        return;
                    }
                    const tuning = { ...tuningOf(this), [key]: value };
                    this.dash.settings.backdropTuning = tuning;
                    input.closest('.config-field')?.toggleAttribute('data-fine-changed', value !== DEFAULT_TUNING[key]);
                    this.refreshFineSummary(input);
                    if (key === 'seed') {
                        void this.paintBackdropGrid(container, value);
                    } else {
                        this.applyBackdropTuning(tuning);
                    }
                    this.paintGlassContrast(container);
                });
                input.addEventListener('change', () => {
                    if (key === 'seed') {
                        void this.changeBackdropSeed(container, Number(input.value));
                    } else {
                        void this.saveSettingsWithFeedback();
                    }
                });
            });
            const roll = container.querySelector('[data-backdrop-roll]');
            if (roll) {
                roll.addEventListener('click', () => {
                    const seed = 1 + Math.floor(Math.random() * 40);
                    const input = container.querySelector('[data-backdrop-tuning="seed"]');
                    if (input) input.value = String(seed);
                    const out = container.querySelector('[data-tuning-out="seed"]');
                    if (out) out.textContent = String(seed);
                    void this.changeBackdropSeed(container, seed);
                });
            }
            const reset = container.querySelector('[data-backdrop-reset]');
            if (reset) {
                reset.addEventListener('click', async () => {
                    const wasSeed = tuningOf(this).seed;
                    this.dash.settings.backdropTuning = { ...DEFAULT_TUNING };
                    this.applyBackdropTuning(DEFAULT_TUNING);
                    // The quiet centre goes back too, for this theme as well.
                    const resetPrefs = this.dash.settings.themeSurfacePrefs || {};
                    const resetId = this.currentThemeId();
                    if (resetPrefs[resetId] && 'calm' in resetPrefs[resetId]) {
                        delete resetPrefs[resetId].calm;
                        if (!Object.keys(resetPrefs[resetId]).length) delete resetPrefs[resetId];
                    }
                    void this.applyResolvedSurfaces();
                    await this.saveSettingsWithFeedback();
                    if (wasSeed !== 0) this.reloadThemeCSS();
                    // In the theme browser the tab is drawn again by its own
                    // repaint; in config, the Background tab is.
                    if (this._lookStudio) {
                        this._lookStudio.ui?.repaint();
                        return;
                    }
                    // Every Appearance tab draws in this body.
                    const here = this.section === 'appearance' && this.appearanceTab === 'background';
                    const body = here && document.getElementById('config-appearance-body');
                    if (body) {
                        body.innerHTML = this.renderAppearanceBackgroundBody();
                        this.bindAppearanceControls(body);
                    }
                });
            }

            // The card glass.
            container.querySelectorAll('[data-glass-mode]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (btn.getAttribute('data-glass-mode') === 'follow') {
                        this.setCardGlass({ alpha: null, blur: null });
                    } else {
                        const own = this.themeOwnSurfaces();
                        const alpha = Number(own.surfaceAlpha);
                        const blur = Number(own.surfaceBlur);
                        this.setCardGlass({
                            alpha: Number.isFinite(alpha) ? alpha : 0.6,
                            blur: Number.isFinite(blur) ? blur : 12,
                        });
                    }
                    void this.persistAppearance();
                });
            });
            container.querySelectorAll('[data-glass-range]').forEach((input) => {
                const key = input.getAttribute('data-glass-range');
                const out = container.querySelector(`[data-glass-out="${key}"]`);
                input.addEventListener('input', () => {
                    const value = Number(input.value);
                    if (out) out.textContent = key === 'alpha' ? `${Math.round(value * 100)}%` : `${Math.round(value)}px`;
                    // Moving a slider is choosing an answer of your own, so the
                    // other one is pinned to what the theme has now.
                    const entry = this.cardGlassEntry();
                    const own = this.themeOwnSurfaces();
                    const other = key === 'alpha' ? 'blur' : 'alpha';
                    const otherValue = typeof entry[other] === 'number' ? entry[other]
                        : Number(other === 'alpha' ? own.surfaceAlpha : own.surfaceBlur);
                    this.setCardGlass({ [key]: value, [other]: Number.isFinite(otherValue) ? otherValue : null });
                    container.querySelectorAll('[data-glass-range]').forEach((r) => r.closest('.config-field')
                        ?.toggleAttribute('data-fine-changed', typeof this.cardGlassEntry()[r.getAttribute('data-glass-range')] === 'number'));
                    this.refreshFineSummary(input);
                    this.paintGlassContrast(container);
                });
                input.addEventListener('change', () => { void this.saveSettingsWithFeedback(); });
            });
            // The two ways out of "nothing changes": depth Glass for this theme
            // (through setSurface, so the scope decides where it lands), and the
            // layout. In the theme browser the layout is previewed with the rest
            // of the look, and Cancel puts it back.
            container.querySelectorAll('[data-glass-action]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    this.setSurface('themeDepth', 'glass');
                    // setSurface repaints before <body> says Glass, and the
                    // hint reads <body>: draw again once it does.
                    await this.applyResolvedSurfaces();
                    this.repaintAppearanceBody();
                });
            });
            const layout = container.querySelector('[data-glass-layout]');
            if (layout) {
                layout.addEventListener('change', async () => {
                    await this.setBehavior('layoutPreset', layout.value, 'chromeRender');
                    this.repaintAppearanceBody();
                    // The repaint replaced the select; keep the keyboard on it.
                    container.querySelector('[data-glass-layout]')?.focus();
                });
            }
            const border = container.querySelector('[data-glass-border]');
            if (border) {
                border.addEventListener('change', () => {
                    this.setCardGlass({ border: border.checked ? 'on' : null });
                    void this.saveSettingsWithFeedback();
                });
            }
            this.paintGlassContrast(container);
        },
    });
    global.DashboardConfigLookReady = true;
}(typeof window !== 'undefined' ? window : globalThis));
