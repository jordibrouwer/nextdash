/**
 * Right-click menu on a category header: rename and delete.
 *
 * Both were reachable before, but barely — rename only through a 500 ms
 * long-press nothing advertises, delete only by going to config. Now that adding
 * a category takes one gesture on the grid, the other two belonging elsewhere is
 * the odd part.
 *
 * Deliberately not part of the bookmark context menu's lazy bundle: that module
 * carries the whole bookmark editor with it, and renaming a header should not
 * fetch it. The popover markup mirrors that menu's (.move-popover) so both look
 * like one feature.
 */
// What a reader does to scroll: the wheel, a finger, a drag on the scrollbar,
// a key. Watched in the capture phase so a scroller that stops propagation
// still counts.
const SCROLL_INTENT_EVENTS = ['wheel', 'touchmove', 'pointerdown', 'keydown'];

class DashboardCategoryMenu {
    constructor(dashboard) {
        this.dash = dashboard;
        this._cleanup = null;
    }

    t(key, fallback, replacements = {}) {
        return this.dash.formatDashboardLabel(key, replacements, fallback);
    }

    close() {
        this._cleanup?.();
    }

    /**
     * Bind a header. Smart collections and the tag-filter chunks are skipped:
     * they are views over bookmarks, not stored categories, so there is nothing
     * to rename or delete.
     */
    bindCategory(categoryEl, category) {
        if (!(categoryEl instanceof HTMLElement) || categoryEl.dataset.categoryMenuBound === '1') {
            return;
        }
        if (category?.isSmartCollection || category?.isVirtualCategory) {
            return;
        }
        const titleEl = categoryEl.querySelector('.category-title');
        if (!titleEl) {
            return;
        }
        categoryEl.dataset.categoryMenuBound = '1';

        titleEl.addEventListener('contextmenu', (e) => {
            const d = this.dash;
            if (e.shiftKey) return; // escape hatch to the native menu
            if (d.uiHelpers?.isModalOpen?.()) return;
            // The long-press rename owns the header while its input is up.
            if (titleEl.querySelector('.category-rename-input')) return;
            e.preventDefault();
            e.stopPropagation();
            // The Menu key raises this event too, with no pointer behind it —
            // taken literally the menu landed in the corner of the window.
            const fromPointer = e.detail > 0 || e.clientX > 0 || e.clientY > 0;
            const box = titleEl.getBoundingClientRect();
            this.show(titleEl, category, fromPointer
                ? { x: e.clientX, y: e.clientY }
                : { x: box.left + 8, y: box.bottom });
        });
    }

    /**
     * Bind a collection header: a block too, so it has a width and, unless it
     * is generated per tag, a page to go to. Nothing to rename or delete here
     * -- a collection is edited in Config -> Collections.
     */
    bindCollection(categoryEl, collection) {
        if (!(categoryEl instanceof HTMLElement) || categoryEl.dataset.categoryMenuBound === '1') {
            return;
        }
        const titleEl = categoryEl.querySelector('.category-title');
        if (!titleEl || !collection?.id) {
            return;
        }
        categoryEl.dataset.categoryMenuBound = '1';
        titleEl.addEventListener('contextmenu', (e) => {
            const d = this.dash;
            if (e.shiftKey) return; // escape hatch to the native menu
            if (d.uiHelpers?.isModalOpen?.()) return;
            e.preventDefault();
            e.stopPropagation();
            const fromPointer = e.detail > 0 || e.clientX > 0 || e.clientY > 0;
            const box = titleEl.getBoundingClientRect();
            this.showCollection(titleEl, collection, fromPointer
                ? { x: e.clientX, y: e.clientY }
                : { x: box.left + 8, y: box.bottom });
        });
    }

    showCollection(titleEl, collection, point) {
        const d = this.dash;
        const rc = d.renderCore;
        const id = String(collection.id);
        const name = rc?.blockName?.(id) || String(collection.name || id);
        const wide = rc?.blockWidth?.(id) === 2;
        const canWiden = this.widgetCanWiden();
        const entries = [
            {
                id: 'width',
                label: wide
                    ? this.t('widgetMenuWidthOne', 'Back to one column')
                    : this.t('widgetMenuWidthTwo', 'Across two columns'),
                icon: '↔',
                key: 'W',
                detail: canWiden ? '' : this.t('widgetMenuWidthUnavailableShort', 'One column on this dashboard'),
                disabled: !canWiden && !wide,
            },
            ...this.visibleOnEntries(id),
            ...this.movePageEntries(id),
        ];
        this._openMenu({
            id: 'collection-context-menu',
            ariaLabel: this.t('collectionMenuTitle', 'Collection actions'),
            hint: name,
            entries,
            point,
            onPick: async (action) => {
                if (action === 'visible-on') {
                    this.showVisibilityPicker(titleEl, id, 'collection-context-menu', name);
                    return;
                }
                if (action === 'move-page') {
                    this.showPagePicker(titleEl, id, 'collection-context-menu', name);
                    return;
                }
                if (action === 'width' && await rc?.setBlockWidth?.(id, wide ? 1 : 2)) {
                    rc.redrawKeepingPlace(id);
                }
            },
        });
    }

    /**
     * Bind a widget header to the same menu.
     *
     * A widget block is a `.category` to the grid and to DragReorder, and from
     * here it is one more kind of block with a name, a width and a way to be
     * put away. Renaming, resizing and closing one meant three trips through
     * Config -> Widgets; they are on the header now, where the category beside
     * it has had them all along.
     */
    bindWidget(blockEl, widget) {
        if (!(blockEl instanceof HTMLElement) || blockEl.dataset.widgetMenuBound === '1') {
            return;
        }
        const titleEl = blockEl.querySelector('.category-title');
        if (!titleEl || !widget?.id) {
            return;
        }
        blockEl.dataset.widgetMenuBound = '1';

        const openFor = (e, anchorEl, rowEl) => {
            const d = this.dash;
            if (e.shiftKey) return; // escape hatch to the native menu
            if (d.uiHelpers?.isModalOpen?.()) return;
            if (titleEl.querySelector('.category-rename-input')) return;
            e.preventDefault();
            e.stopPropagation();
            // The Menu key and Shift+F10 raise this with no pointer behind them;
            // taken literally the menu lands in the corner of the window.
            const fromPointer = e.detail > 0 || e.clientX > 0 || e.clientY > 0;
            const box = anchorEl.getBoundingClientRect();
            this.showWidget(titleEl, widget, fromPointer
                ? { x: e.clientX, y: e.clientY }
                : { x: box.left + 8, y: box.bottom }, rowEl);
        };

        titleEl.addEventListener('contextmenu', (e) => openFor(e, titleEl, null));

        /*
         * The same menu from a row inside the widget.
         *
         * A row that does something should say what, wherever the reader asks --
         * and asking is right-click, or Shift+F10 with the cursor on it, both of
         * which arrive here as one event. The row's own action leads the menu;
         * the widget's actions follow it, because the block under the row is
         * still the thing being pointed at.
         */
        const bodyEl = blockEl.querySelector('.dashboard-widget-body');
        bodyEl?.addEventListener('contextmenu', (e) => {
            const rowEl = e.target instanceof Element
                ? e.target.closest('button[data-widget-action]')
                : null;
            openFor(e, rowEl || bodyEl, rowEl);
        });
    }

    /** "Edit in panel…": desktop only, and only where the edit mode exists. */
    editPanelEntry() {
        const mode = this.dash?.editMode;
        if (!mode || mode.isMobileLayout?.()) return [];
        return [{ id: 'edit-panel', label: this.t('menuEditInPanel', 'Edit in panel…'), icon: '✎' }];
    }

    /** The menu for a widget: its name, its width, and putting it away. */
    showWidget(titleEl, widget, point, rowEl = null) {
        const wide = this.widgetIsWide(widget);
        const canWiden = this.widgetCanWiden();
        const rowEntries = this.widgetRowEntries(rowEl);
        const entries = [
            ...rowEntries,
            { id: 'rename', label: this.t('widgetMenuRename', 'Rename'), icon: '✎', key: 'F2' },
            ...this.editPanelEntry(),
            {
                // The label says what the click will do, like the category's
                // spread entry above -- this list is verbs, and a tick beside a
                // constant label belongs to a radio submenu instead.
                id: 'width',
                label: wide
                    ? this.t('widgetMenuWidthOne', 'Back to one column')
                    : this.t('widgetMenuWidthTwo', 'Across two columns'),
                icon: '↔',
                key: 'W',
                detail: canWiden ? '' : this.t('widgetMenuWidthUnavailableShort', 'One column on this dashboard'),
                disabled: !canWiden && !wide,
            },
            {
                // Folding is on the header already -- click it, Enter, or the
                // fold-all key -- but the menu is where a reader looks to find
                // out what a block can do, and it was the one action missing.
                id: 'fold',
                label: this.widgetIsFolded(titleEl)
                    ? this.t('widgetMenuUnfold', 'Unfold')
                    : this.t('widgetMenuFold', 'Fold'),
                icon: '⌃',
                key: 'Enter',
            },
            /*
             * The tiles whose answer can be older than their clock says:
             * custom, and the media, Beszel and Home Assistant tiles
             * (widgetCanRefreshNow). The machine's own figures beat every few
             * seconds off nothing held back, and the rest sit behind a server
             * copy a click cannot get past, so asking again means nothing.
             *
             * It earns a place because the tile's own clock and the short hold
             * on a failure combine badly for one reader: someone who has just
             * corrected a wrong API key sees the same error for another half
             * minute with no way to hurry it. This is that way.
             */
            ...(this.dash.renderCore?.widgetCanRefreshNow?.(widget) ? [{
                id: 'refresh',
                label: this.t('widgetMenuRefresh', 'Refresh now'),
                icon: '↻',
                key: 'R',
            }] : []),
            {
                // The widget again, right after this one, with its settings and
                // its sign-in; the server makes it (duplicateWidget).
                id: 'duplicate',
                label: this.t('widgetMenuDuplicate', 'Duplicate'),
                icon: '⧉',
                key: 'D',
            },
            ...this.visibleOnEntries(widget.id),
            // Same move Config -> Widgets offers, from where the widget is.
            ...this.movePageEntries(widget.id),
            {
                // Straight to this widget's own row in Config -> Widgets, rather
                // than opening the section and hunting for it among the others.
                id: 'settings',
                label: this.t('widgetMenuSettings', 'Settings…'),
                icon: '⚙',
                key: 'S',
            },
            {
                // Closing is not deleting: the widget keeps its settings and any
                // sign-in it holds, and the Shown switch in Config -> Widgets is
                // the same flag. Deleting stays there, where the consequences
                // are spelled out.
                id: 'close',
                label: this.t('widgetMenuClose', 'Close'),
                icon: '✕',
                key: 'Delete',
                danger: true,
            },
        ];

        this._openMenu({
            id: 'widget-context-menu',
            ariaLabel: this.t('widgetMenuTitle', 'Widget actions'),
            // The row when the menu was opened on one: the hint says what is
            // being acted on, and on a row that is the row.
            hint: rowEl ? this.widgetRowName(rowEl) : this.widgetName(widget),
            entries,
            point,
            onPick: (action) => { void this.runWidgetAction(action, titleEl, widget, rowEl); },
        });
    }

    /**
     * What the row under the pointer offers, if anything.
     *
     * Read off the row rather than guessed: the widget wrote its action there
     * when it bound the click, so the menu names the same thing that happens on
     * a click instead of a second description that can drift from it. A row that
     * carries an address gets the second entry a bookmark row has.
     */
    widgetRowEntries(rowEl) {
        const action = rowEl?.dataset?.widgetAction;
        if (!action) {
            return [];
        }
        const entries = [{ id: 'row-open', label: action, icon: '→', key: 'Enter' }];
        if (rowEl.dataset.widgetHref) {
            entries.push({
                id: 'row-open-tab',
                label: this.t('widgetMenuOpenNewTab', 'Open in a new tab'),
                icon: '↗',
                key: 'Ctrl+Enter',
            });
        }
        entries.push({ separator: true });
        return entries;
    }

    /** The row's own text, trimmed to something a menu hint can carry. */
    widgetRowName(rowEl) {
        const text = String(rowEl?.textContent || '').trim().replace(/\s+/g, ' ');
        return text.length > 48 ? `${text.slice(0, 47)}…` : (text || '—');
    }

    /*
     * Open a row's address, if it is an address worth opening.
     *
     * The server refuses anything but http(s) when a bookmark is saved, so this
     * is not a hole being closed -- it is the check that keeps a collection
     * written before that validation, or restored from an old backup, from
     * handing window.open a javascript: or data: URL.
     */
    openWidgetHref(href) {
        const address = String(href || '').trim();
        if (!/^https?:\/\//i.test(address)) return false;
        window.open(address, '_blank', 'noopener');
        return true;
    }

    /** Whether the block behind this header is folded shut. */
    widgetIsFolded(titleEl) {
        return titleEl?.closest('.category')?.getAttribute('data-collapsed') === 'true';
    }

    /**
     * A plain letter on a focused title: the menu entry that carries that letter.
     * Returns true when the letter belonged to the title (even if the entry is
     * not on offer for it), false when the key is not one of its letters.
     * The entries run through the menu's own handlers, so a letter and a click
     * cannot end up as two behaviours.
     */
    runTitleLetter(letter, titleEl, block) {
        const d = this.dash;
        const widgetId = block?.getAttribute?.('data-widget-id');
        if (widgetId) {
            const widget = (d.widgets || []).find((w) => String(w?.id) === String(widgetId));
            if (!widget) return false;
            const map = { r: 'refresh', d: 'duplicate', s: 'settings', w: 'width' };
            const action = map[letter];
            if (!action) return false;
            if (action === 'refresh' && !d.renderCore?.widgetCanRefreshNow?.(widget)) return false;
            void this.runWidgetAction(action, titleEl, widget);
            return true;
        }
        const span = window.DashboardCategorySpan;
        const category = span?.categoryFromEl?.(d, block);
        if (!category) return false;
        const stored = category.isSmartCollection !== true && category.isVirtualCategory !== true
            && (d.categories || []).some((cat) => String(cat.id) === String(category.id));
        const map = { a: 'add-bookmark', t: 'find-tags', v: 'view', i: 'icon', w: 'spread' };
        const action = map[letter];
        if (!action) return false;
        if (!stored && action !== 'spread') return false;
        if (action === 'spread') {
            d.keyboardNavigation?.toggleFocusedBlockWidth?.();
            return true;
        }
        if (action === 'view') {
            this.toggleView(category);
            return true;
        }
        void this.runAction(action, titleEl, category);
        return true;
    }

    /** What the header shows: the widget's own title, or its type's name. */
    widgetName(widget) {
        const given = String(widget?.title || '').trim();
        return given || this.dash.renderCore?.widgetTypeLabel?.(widget?.type) || 'widget';
    }

    widgetIsWide(widget) {
        return Number(widget?.config?.columns) === 2;
    }

    /*
     * Whether there is a second column to spread into.
     *
     * The grid narrows a wide widget to what it has rather than dropping it, so
     * offering the width on a one-column dashboard would be offering a setting
     * with no visible effect. A widget that is already wide keeps the entry, so
     * a reader on a narrow window can still put it back.
     */
    widgetCanWiden() {
        return Number(this.dash.renderCore?.getEffectiveColumnsPerRow?.()) > 1;
    }

    async runWidgetAction(action, titleEl, widget, rowEl = null) {
        const d = this.dash;
        window.nextdashTrack?.('widget:context-menu', { action });

        if (action === 'edit-panel') {
            d.editMode?.openFor({ kind: 'widget', id: String(widget.id) });
            return;
        }

        if (action === 'row-open') {
            rowEl?.click();
            return;
        }
        if (action === 'row-open-tab') {
            this.openWidgetHref(rowEl?.dataset?.widgetHref);
            return;
        }
        if (action === 'fold') {
            // Through the header's own click handler, so folding from the menu
            // and folding by clicking cannot end up as two behaviours.
            titleEl?.click();
            return;
        }
        if (action === 'refresh') {
            await d.renderCore?.refreshWidgetNow?.(widget);
            return;
        }
        if (action === 'duplicate') {
            const name = this.widgetName(widget);
            const id = await d.renderCore?.duplicateWidget?.(widget,
                String(widget.title || '').trim()
                    ? this.t('widgetDuplicateTitle', '{name} (copy)', { name })
                    : '');
            if (id) {
                d.showNotification?.(this.t('widgetDuplicated', '“{name}” duplicated.', { name }), 'success');
            }
            return;
        }
        if (action === 'settings') {
            // This widget's own settings in the sheet, over the dashboard: the same
            // sheet the edit panel's Settings opens, so the reader stays where they are.
            // The widgets code loads on demand, so it is asked for first.
            const config = d.config;
            if (typeof config?.ensureSection === 'function' && await config.ensureSection('widgets')) {
                if (typeof config.openWidgetSheetOverDashboard === 'function'
                    && await config.openWidgetSheetOverDashboard(widget.id)) {
                    return;
                }
                // The sheet could not be drawn: Config → Widgets has the same fields.
                if (typeof config.openWidgetSettings === 'function') {
                    await config.openWidgetSettings(widget.id);
                    return;
                }
            }
            window.DashboardWidgetUtils?.openConfigTab?.(d, 'widgets');
            return;
        }
        if (action === 'rename') {
            this.startWidgetRename(titleEl, widget);
            return;
        }
        if (action === 'width') {
            await this.toggleWidgetWidth(widget);
            return;
        }
        if (action === 'visible-on') {
            this.showVisibilityPicker(titleEl, widget.id, 'widget-context-menu', this.widgetName(widget));
            return;
        }
        if (action === 'move-page') {
            this.showPagePicker(titleEl, widget.id, 'widget-context-menu', this.widgetName(widget));
            return;
        }
        if (action === 'close') {
            await this.closeWidget(widget);
        }
    }

    /**
     * "Show on ▸": everywhere, on the desktop only, or on the phone only.
     *
     * Same shape as "Move to page ▸" below: an entry that opens a second menu
     * where the first was. The answer is DashboardBlockVisibility's, which the
     * edit panel and Config -> Structure read and write too.
     */
    visibleOnEntries(blockId) {
        const vis = window.DashboardBlockVisibility;
        if (!vis || this.dash?.settings?.lockLayout === true) return [];
        return [{
            id: 'visible-on',
            label: this.t('blockMenuShowOn', 'Show on'),
            icon: '▭',
            submenu: true,
            detail: this.visibleOnName(vis.get(this.dash, blockId)),
        }];
    }

    visibleOnName(mode) {
        return {
            all: this.t('editMode.visibleAll', 'Everywhere'),
            desktop: this.t('editMode.visibleDesktop', 'Desktop only'),
            mobile: this.t('editMode.visibleMobile', 'Phone only'),
        }[mode] || '';
    }

    showVisibilityPicker(titleEl, blockId, menuId, hint) {
        const d = this.dash;
        const vis = window.DashboardBlockVisibility;
        if (!vis) return;
        const now = vis.get(d, blockId);
        const box = titleEl.getBoundingClientRect();
        this._openMenu({
            id: menuId,
            ariaLabel: this.t('blockMenuShowOn', 'Show on'),
            hint,
            entries: vis.MODES.map((mode) => ({
                id: mode,
                label: this.visibleOnName(mode),
                icon: mode === now ? '✓' : '',
                checked: mode === now,
            })),
            point: { x: box.left + 8, y: box.bottom },
            onPick: async (mode) => {
                if (mode === now) return;
                if (!(await vis.set(d, blockId, mode))) {
                    d.showErrorNotification?.(this.t('editMode.saveFailed', 'Could not save.'));
                    return;
                }
                d.renderDashboard?.({ animate: false });
                // A block that no longer shows here would otherwise just vanish.
                if (!vis.shownHere(mode)) {
                    d.showNotification?.(this.t('blockMenuShowOnGone',
                        'Hidden on this screen. Find it again in Config → Structure.'), 'info');
                }
            },
        });
    }

    /**
     * "Move to page ▸" for any block, or nothing where it cannot go: under
     * Lock layout, and for a tag collection, which shows wherever its tag is.
     */
    movePageEntries(blockId) {
        if (!window.DashboardBlockPageMove?.canMoveToPage?.(this.dash, blockId)) return [];
        return [{
            id: 'move-page',
            label: this.t('blockMenuMoveToPage', 'Move to page'),
            icon: '→',
            submenu: true,
        }];
    }

    /** Pages other than this one, as a second menu where the first was. */
    showPagePicker(titleEl, blockId, menuId, hint) {
        const d = this.dash;
        const here = Number(d.currentPageId);
        const pages = (Array.isArray(d.pages) ? d.pages : []).filter((page) => Number(page.id) !== here);
        if (!pages.length) {
            d.showNotification?.(this.t('blockMoveNoPages', 'There is no other page to move it to.'), 'info');
            return;
        }
        const box = titleEl.getBoundingClientRect();
        this._openMenu({
            id: menuId,
            ariaLabel: this.t('blockMenuMoveToPage', 'Move to page'),
            hint,
            entries: pages.map((page) => ({ id: String(page.id), label: String(page.name || page.id), icon: '→' })),
            point: { x: box.left + 8, y: box.bottom },
            // Through the one path every block kind takes: last on that page,
            // with an Undo notice.
            onPick: (id) => { void d.renderCore?.moveBlockToPage?.({ id: blockId, toPageId: Number(id) }); },
        });
    }

    /**
     * Rename from the header, through the editor the category next to it uses.
     *
     * An empty title is a title here: the widget falls back to its type's name,
     * which is what the placeholder in Config -> Widgets has always promised.
     */
    startWidgetRename(titleEl, widget) {
        const d = this.dash;
        const nameSpan = titleEl?.querySelector('.category-title-name');
        if (!nameSpan) return;
        d.renderCore?._startBlockRename?.(titleEl, nameSpan, {
            value: String(widget.title || ''),
            ariaKey: 'renameWidgetAria',
            ariaFallback: 'Rename widget',
            allowEmpty: true,
            displayFor: (name) => String(name || '').trim() || this.widgetName({ ...widget, title: '' }),
            onCommit: async (title) => {
                const previous = String(widget.title || '');
                widget.title = title;
                if (!await d.renderCore?.saveWidgetPatch?.(widget.id, { title })) {
                    widget.title = previous;
                    window.DashboardTitleIcons.set(nameSpan, this.widgetName(widget), d);
                }
            },
        });
    }

    /** One column to two and back, from the header or from Shift+W. */
    async toggleWidgetWidth(widget) {
        const d = this.dash;
        const wide = this.widgetIsWide(widget);
        if (!wide && !this.widgetCanWiden()) {
            d.showNotification?.(this.t('widgetMenuWidthUnavailable',
                'There is only one column to work with — a widget needs at least two to span.'), 'info');
            return false;
        }
        // undefined rather than 1: the default is the key being absent, which is
        // what the config panel and the server both store for one column.
        const next = wide ? undefined : 2;
        if (!await d.renderCore?.saveWidgetPatch?.(widget.id, { config: { columns: next } })) {
            return false;
        }
        widget.config = { ...(widget.config || {}) };
        if (next === undefined) delete widget.config.columns; else widget.config.columns = next;
        // Not renderDashboard directly: a full draw resets the scroll to the top
        // of the document, and the reader is looking at this widget.
        d.renderCore?.redrawKeepingPlace?.(widget.id);
        return true;
    }

    /**
     * Put a widget away.
     *
     * `enabled: false` is the Shown switch in Config -> Widgets, so this is the
     * same state reached from either side rather than a second kind of hidden.
     * No confirm -- nothing is lost and the toast carries the way back, both to
     * undo it here and to the switch that turns it on again later.
     */
    async closeWidget(widget) {
        const d = this.dash;
        const name = this.widgetName(widget);
        const pageId = Number(d.currentPageId);
        if (!await d.renderCore?.saveWidgetPatch?.(widget.id, { config: { enabled: false } })) {
            return false;
        }
        widget.config = { ...(widget.config || {}), enabled: false };
        window.DashboardWidgetTimer?.park?.([widget.id, ...(widget.config.members || [])]);
        d.renderCore?.redrawKeepingPlace?.(widget.id);
        // The toast carries this for anyone looking at it; the live region
        // carries it for anyone who is not. A block leaving the page is exactly
        // the kind of change a screen reader is otherwise never told about.
        d.keyboardNavigation?.announce?.(
            this.t('widgetClosedAnnounce', '{name} closed', { name }));
        d.showNotification?.(
            this.t('widgetClosed', '“{name}” closed. Switch it back on under Config → Widgets.', { name }),
            'success',
            {
                duration: 8000,
                undoCallback: async () => {
                    // The widget is on the page it was closed on: back there first.
                    if (Number(d.currentPageId) !== pageId) {
                        await d.requestPageNavigation?.(pageId);
                        if (Number(d.currentPageId) !== pageId) return;
                    }
                    if (!await d.renderCore?.saveWidgetPatch?.(widget.id, { config: { enabled: undefined } })) {
                        return;
                    }
                    widget.config = { ...(widget.config || {}) };
                    delete widget.config.enabled;
                    d.renderCore?.redrawKeepingPlace?.(widget.id);
                    d.keyboardNavigation?.announce?.(
                        this.t('widgetClosedUndone', 'Widget back on the page.'));
                    d.showNotification?.(this.t('widgetClosedUndone', 'Widget back on the page.'), 'success');
                },
            },
        );
        return true;
    }

    show(titleEl, category, point) {
        // `key` is the keyboard route to the same action, shown as a chip so the
        // menu teaches its own shortcuts. Untranslated, like every other key
        // hint in the app.
        const span = window.DashboardCategorySpan;
        const blockedReason = span?.spreadUnavailableReason(this.dash) || null;
        const canSpread = blockedReason === null;
        const isSpread = span?.isCategorySpread(this.dash, category) === true;
        // Tiles belong to a stored category: a smart collection and the list of
        // what is not filed anywhere are views over bookmarks and have no field to keep it in.
        const stored = category.isSmartCollection !== true && category.isVirtualCategory !== true
            && (this.dash.categories || []).some((cat) => String(cat.id) === String(category.id));
        const asTiles = category.view === 'tiles';
        const actions = [
            // Only for a stored category: the form files the bookmark under its id.
            ...(stored ? [{
                id: 'add-bookmark',
                label: this.t('categoryMenuAddBookmark', 'Add new bookmark'),
                icon: '+',
                key: 'A',
            }] : []),
            // A label between the bookmarks; only where the rows are in manual order.
            ...(stored && window.DashboardCategoryDividers?.canAdd?.(this.dash, String(category.id)) ? [{
                id: 'add-label',
                label: this.t('categoryMenuAddLabel', 'Add label'),
                icon: '—',
            }] : []),
            { id: 'rename', label: this.t('categoryMenuRename', 'Rename'), icon: '✎', key: 'F2' },
            ...this.editPanelEntry(),
            ...(stored ? [{
                id: 'find-tags',
                label: this.t('categoryMenuFindTags', 'Find tags for this category'),
                icon: '#',
                key: 'T',
            }] : []),
            ...(stored ? [{
                id: 'view',
                label: asTiles
                    ? this.t('categoryMenuViewRows', 'Show as rows')
                    : this.t('categoryMenuViewTiles', 'Show as tiles'),
                icon: asTiles ? '☰' : '▦',
                key: 'V',
            }] : []),
            {
                // A switch, not a size: how many columns a spread category
                // takes follows from the items-per-category limit and how many
                // bookmarks are in it, so there is nothing to choose.
                //
                // The label says what the click will do, the way Pin/Unpin does
                // one entry down in the bookmark menu — this list is verbs, and
                // a constant label with a tick beside it belongs to the radio
                // submenus instead. It is deliberately not marked `checked`:
                // paired with a label that already flips, a screen reader would
                // announce "spread across columns, ticked" for the entry that
                // undoes exactly that.
                id: 'spread',
                label: isSpread
                    ? this.t('categoryMenuUnspread', 'Back to one column')
                    : this.t('categoryMenuSpread', 'Spread across columns'),
                icon: '↔',
                key: 'W',
                detail: canSpread ? '' : this.spreadUnavailableText(blockedReason, true),
                disabled: !canSpread,
            },
            // Category.Icon has been in the model, persisted and rendered since
            // categories had icons at all — an uploaded image or an emoji, with
            // ⊣ as the fallback — and there was nowhere to set it. New
            // categories got icon:'', the config row has only a name field, and
            // the inline rename edits the name. The locale strings for this
            // control were still sitting in all four files with no caller: it
            // fell out at some point and left eight identical headers behind.
            { id: 'icon', label: this.t('categoryMenuInsertIcon', 'Insert icon…'), icon: '☺', key: 'I' },
            ...(stored ? this.visibleOnEntries(category.id) : []),
            ...this.movePageEntries(category.id),
            { id: 'add', label: this.t('categoryMenuAdd', 'Add category'), icon: '+' },
            { id: 'delete', label: this.t('categoryMenuDelete', 'Delete'), icon: '✕', danger: true, key: 'Delete' },
        ];

        this._openMenu({
            id: 'category-context-menu',
            ariaLabel: this.t('categoryMenuTitle', 'Category actions'),
            hint: String(category.name || category.id || '').trim() || '—',
            entries: actions,
            point,
            onPick: (action) => {
                if (action === 'spread') {
                    this.toggleSpread(category);
                    return;
                }
                if (action === 'view') {
                    this.toggleView(category);
                    return;
                }
                if (action === 'visible-on') {
                    this.showVisibilityPicker(titleEl, category.id, 'category-context-menu', String(category.name || category.id));
                    return;
                }
                void this.runAction(action, titleEl, category);
            },
        });
    }

    /**
     * Put an app icon at the front of the title.
     *
     * The icon is part of the title, not a field of its own: the shared app-icon
     * picker adopts the icon into data/icons/, and the name becomes
     * ":file.svg: name". Saved through the same categories payload the rename
     * uses, so there is one write path. A title that already starts with an icon
     * has it replaced rather than stacked.
     */
    async insertIcon(titleEl, category) {
        const d = this.dash;
        if (!titleEl || !category) return;
        const picker = await window.IconSetAuto?.loadPicker?.();
        if (!picker) {
            d.showErrorNotification?.(this.t('categoryIconFailed', 'Could not load the icons'));
            return;
        }
        const lead = new RegExp(`^\\s*${window.DashboardTitleIcons.TOKEN.source}\\s*`);
        picker.open(titleEl, {
            t: (key, fallback, vars) => this.t(key, fallback, vars),
            notify: (message) => d.showNotification?.(message, 'info'),
            onPick: async (file) => {
                const stored = (d.categories || []).find((c) => String(c.id) === String(category.id));
                if (!stored) return;
                const previous = String(stored.name || '');
                const next = `:${file}: ${previous.replace(lead, '')}`.trim();
                if (next === previous) return;
                stored.name = next;
                category.name = next;
                d.renderDashboard?.({ animate: false });
                let saved = false;
                try {
                    saved = (await d.renderCore?.saveCategoryOrder?.({ pageId: Number(d.currentPageId) })) !== false;
                } catch (_error) {
                    saved = false;
                }
                if (!saved) {
                    stored.name = previous;
                    category.name = previous;
                    d.renderDashboard?.({ animate: false });
                    d.showErrorNotification?.(this.t('categoryIconFailed', 'Could not save the icon'));
                }
            },
        });
    }

    /**
     * Flip spreading for one category.
     *
     * Shared with Shift+W, which is why it is a method rather than a closure in
     * the menu above.
     */
    toggleSpread(category) {
        const d = this.dash;
        const span = window.DashboardCategorySpan;
        if (!span) {
            return false;
        }
        const blocked = span.spreadUnavailableReason(d);
        if (blocked) {
            d.showNotification?.(this.spreadUnavailableText(blocked, false), 'info');
            return false;
        }
        const next = span.toggleCategorySpread(d, category.id);
        window.nextdashTrack?.('category:spread', { on: next });
        span.refreshCategorySpreadUi(d, category.id);
        return next;
    }

    /**
     * Rows or tiles for one stored category.
     *
     * Saved through the categories payload like the width and the icon, so
     * there is one write path. The attribute is written on the block at once;
     * the redraw that follows keeps the reader's place.
     */
    toggleView(category) {
        const d = this.dash;
        const stored = (d.categories || []).find((cat) => String(cat.id) === String(category.id));
        if (!stored) return;
        if (stored.view === 'tiles') {
            delete stored.view;
        } else {
            stored.view = 'tiles';
        }
        category.view = stored.view;
        const block = document.querySelector(`#dashboard-layout .category[data-category-id="${CSS.escape(String(stored.id))}"]`);
        if (block) {
            if (stored.view === 'tiles') block.setAttribute('data-view', 'tiles');
            else block.removeAttribute('data-view');
        }
        d.renderCore?.scheduleCategoryOrderSave?.();
        d.renderCore?.redrawKeepingPlace?.(stored.id);
        window.nextdashTrack?.('category:view', { tiles: stored.view === 'tiles' });
    }

    /**
     * Why spreading is out of reach, long or short.
     *
     * Short goes beside the menu entry, long into a toast — the same two
     * reasons either way, so they are written in one place.
     */
    spreadUnavailableText(reason, short) {
        if (reason === 'unlimited-items') {
            return short
                ? this.t('categorySpreadNeedsLimitShort', 'Needs an items-per-category limit')
                : this.t('categorySpreadNeedsLimit',
                    'Spreading needs a limit on items per category — that limit is what decides how many columns a category takes. Set one in Config → Appearance → Grid.');
        }
        return short
            ? this.t('categorySpreadUnavailableShort', 'One column per category here')
            : this.t('categorySpreadUnavailable',
                'There is only one column to work with — spreading needs at least two.');
    }

    _openMenu({ id, ariaLabel, hint, entries, point, onPick, focusIndex = 0 }) {
        const d = this.dash;
        this.close();

        const pop = document.createElement('div');
        pop.id = id;
        pop.className = 'move-popover bookmark-context-menu';
        pop.setAttribute('role', 'menu');
        pop.setAttribute('aria-label', ariaLabel);

        if (hint) {
            const nameHint = document.createElement('div');
            nameHint.className = 'move-popover-current-hint';
            nameHint.textContent = hint;
            pop.appendChild(nameHint);
        }

        const items = [];
        entries.forEach((action) => {
            // A rule of its own, for a menu built of two halves -- what the row
            // does, then what the block does.
            if (action.separator) {
                const rule = document.createElement('div');
                rule.className = 'move-popover-divider';
                pop.appendChild(rule);
                return;
            }
            if (action.danger) {
                const divider = document.createElement('div');
                divider.className = 'move-popover-divider';
                pop.appendChild(divider);
            }
            const item = document.createElement('div');
            item.className = 'move-popover-item'
                + (action.danger ? ' is-danger' : '')
                + (action.disabled ? ' is-disabled' : '');
            item.setAttribute('role', 'menuitem');
            item.setAttribute('data-action', action.id);
            if (action.checked) {
                item.setAttribute('aria-checked', 'true');
            }
            if (action.disabled) {
                item.setAttribute('aria-disabled', 'true');
            }

            const check = document.createElement('span');
            check.className = 'move-popover-check';
            check.textContent = action.icon || '';
            item.appendChild(check);

            const label = document.createElement('span');
            label.textContent = action.label;
            item.appendChild(label);

            if (action.detail) {
                const detail = document.createElement('span');
                detail.className = 'move-popover-item-detail';
                detail.textContent = action.detail;
                item.appendChild(detail);
            }

            if (action.submenu) {
                const caret = document.createElement('span');
                caret.className = 'move-popover-submenu-caret';
                caret.textContent = '›';
                caret.setAttribute('aria-hidden', 'true');
                item.appendChild(caret);
            }

            if (action.key) {
                const kbd = document.createElement('kbd');
                kbd.className = 'move-popover-item-key';
                kbd.textContent = action.key;
                // The chip is a label, not a second thing to read out: the item
                // already says what it does. aria-keyshortcuts is how the key
                // reaches a screen reader instead.
                kbd.setAttribute('aria-hidden', 'true');
                item.setAttribute('aria-keyshortcuts',
                    window.ShortcutFormat?.ariaKeys?.(action.key) || action.key);
                item.appendChild(kbd);
            }

            pop.appendChild(item);
            items.push(item);
        });

        document.body.appendChild(pop);
        this._positionAtPoint(pop, point);
        window.FocusTrapUtils?.syncDashboardInert?.();
        d.keyboardNavigation?.clearSelection?.({ restoreFocus: false });

        const previousFocus = document.activeElement;
        let focusedIdx = focusIndex;
        const setFocus = (idx) => {
            focusedIdx = ((idx % items.length) + items.length) % items.length;
            items.forEach((el, i) => {
                el.classList.toggle('is-focused', i === focusedIdx);
                if (i === focusedIdx) {
                    el.setAttribute('tabindex', '0');
                    el.focus({ preventScroll: true });
                } else {
                    el.setAttribute('tabindex', '-1');
                }
            });
        };

        let onOutside = null;
        // A scroll closes the menu, but only one the reader asked for. Any
        // re-render of the grid empties the column for an instant, the document
        // gets shorter, and the browser clamps scrollTop back into range --
        // which fires `scroll` just like a real one and used to take the open
        // menu down with it. Wheel, touch, pointer and key are the marks a
        // reader leaves; the clamp leaves none, so it no longer counts.
        const INTENT_WINDOW_MS = 500;
        let lastIntentAt = -Infinity;
        const markScrollIntent = () => { lastIntentAt = performance.now(); };
        const onScroll = () => {
            if (performance.now() - lastIntentAt <= INTENT_WINDOW_MS) close();
        };
        const close = () => {
            if (pop.parentNode) pop.remove();
            document.removeEventListener('keydown', onKey, true);
            if (onOutside) {
                document.removeEventListener('click', onOutside);
                document.removeEventListener('contextmenu', onOutside);
                onOutside = null;
            }
            SCROLL_INTENT_EVENTS.forEach((type) => {
                document.removeEventListener(type, markScrollIntent, true);
            });
            window.removeEventListener('resize', close);
            window.removeEventListener('scroll', onScroll, true);
            if (this._cleanup === close) this._cleanup = null;
            if (previousFocus && typeof previousFocus.focus === 'function') {
                previousFocus.focus({ preventScroll: true });
            }
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        this._cleanup = close;

        const confirm = (item) => {
            if (item.getAttribute('aria-disabled') === 'true') {
                return;
            }
            const action = item.getAttribute('data-action');
            close();
            onPick(action);
        };

        const hasSubmenu = (item) => item.querySelector('.move-popover-submenu-caret') !== null;

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus(focusedIdx + 1); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus(focusedIdx - 1); return; }
            // ArrowRight opens a submenu, the convention in every native menu.
            if (e.key === 'ArrowRight' && items[focusedIdx] && hasSubmenu(items[focusedIdx])) {
                e.preventDefault();
                e.stopImmediatePropagation();
                confirm(items[focusedIdx]);
                return;
            }
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (items[focusedIdx]) confirm(items[focusedIdx]);
            }
        };

        items.forEach((item, idx) => {
            item.addEventListener('mouseenter', () => setFocus(idx));
            item.addEventListener('click', () => confirm(item));
        });

        document.addEventListener('keydown', onKey, true);
        // Registered after onKey on purpose: the keys the menu handles itself
        // stop there, so moving through the menu never reads as scroll intent.
        SCROLL_INTENT_EVENTS.forEach((type) => {
            document.addEventListener(type, markScrollIntent, { capture: true, passive: true });
        });
        window.addEventListener('resize', close);
        window.addEventListener('scroll', onScroll, true);
        setTimeout(() => {
            onOutside = (e) => { if (!pop.contains(e.target)) close(); };
            document.addEventListener('click', onOutside);
            document.addEventListener('contextmenu', onOutside);
        }, 0);
        requestAnimationFrame(() => setFocus(focusIndex));
    }

    _positionAtPoint(pop, point) {
        const margin = 8;
        const rect = pop.getBoundingClientRect();
        let left = point.x;
        let top = point.y;
        if (left + rect.width + margin > window.innerWidth) {
            left = Math.max(margin, window.innerWidth - rect.width - margin);
        }
        if (top + rect.height + margin > window.innerHeight) {
            top = Math.max(margin, window.innerHeight - rect.height - margin);
        }
        pop.style.left = `${Math.max(margin, left)}px`;
        pop.style.top = `${Math.max(margin, top)}px`;
    }

    /**
     * Drop the trash entry for a category the undo has just put back, so it does
     * not sit in the trash shadowing a live category.
     *
     * Best-effort: a stale entry is untidy, a failed undo is not.
     */
    async _dropCategoryTrashEntry(pageId, categoryId) {
        try {
            const data = await window.DashboardTrash?.list?.();
            const hit = (data?.items || []).find((item) => item.kind === 'category'
                && Number(item.pageId) === Number(pageId)
                && String(item.trashedCategory?.category?.id || '') === String(categoryId));
            if (hit) {
                await window.DashboardTrash.remove(hit.id);
            }
        } catch (_error) {
            /* leave it; the restore itself already succeeded */
        }
    }

    async runAction(action, titleEl, category) {
        const d = this.dash;
        window.nextdashTrack?.('category:context-menu', { action });

        if (action === 'edit-panel') {
            d.editMode?.openFor({ kind: 'category', id: String(category.id) });
            return;
        }

        if (action === 'add') {
            d.categoryAdd?.open();
            return;
        }

        if (action === 'add-bookmark') {
            // The same form the + button opens, with this category already chosen.
            void d.openBookmarkFormModal?.({
                mode: 'create',
                category: String(category.id),
                pageId: d.currentPageId,
                source: 'category-menu',
            });
            return;
        }

        if (action === 'add-label') {
            window.DashboardCategoryDividers?.add?.(d, String(category.id));
            return;
        }

        if (action === 'rename') {
            // Reuse the long-press editor rather than a second rename surface, so
            // both routes commit through the same code.
            const nameSpan = titleEl.querySelector('.category-title-name');
            if (nameSpan) {
                d.renderCore?._startCategoryRename?.(titleEl, nameSpan, category);
            }
            return;
        }

        if (action === 'find-tags') {
            // Page and id together: the same name can exist on two pages.
            const list = (d.allBookmarks || []).filter((b) => b.url
                && String(b.pageId) === String(d.currentPageId)
                && String(b.category) === String(category.id));
            if (!list.length) {
                d.showNotification?.(this.t('categoryMenuFindTagsEmpty',
                    'There are no bookmarks in this category to look for tags for.'), 'info');
                return;
            }
            window.nextdashTrack?.('category-find-tags', { via: 'header' });
            await d.config?.runTagSearch?.(list);
            return;
        }

        if (action === 'icon') {
            await this.insertIcon(titleEl, category);
            return;
        }

        if (action === 'move-page') {
            this.showPagePicker(titleEl, String(category.id), 'category-context-menu',
                String(category.name || category.id || '').trim() || '—');
            return;
        }

        if (action === 'delete') {
            const pageId = d.currentPageId;
            const name = String(category.name || category.id || '');
            const count = d.structureCreate.countBookmarksInCategory(category.id);
            // The bookmarks survive but lose their category and reappear under
            // "unknown category" — invisible from here, so it goes in the prompt.
            const message = count > 0
                ? this.t(
                    'categoryDeleteWithBookmarks',
                    'Delete “{name}”? Its {n} bookmarks are kept but lose their category.',
                    { name, n: count },
                )
                : this.t('categoryDeleteConfirm', 'Delete “{name}”?', { name });
            const ok = typeof window.AppModal?.danger === 'function'
                ? await window.AppModal.danger({
                    title: this.t('categoryMenuDelete', 'Delete'),
                    message,
                    confirmText: this.t('categoryMenuDelete', 'Delete'),
                })
                : window.confirm(message);
            if (!ok) {
                return;
            }
            await this.finishCategoryDelete(pageId, category);
        }
    }

    /**
     * What follows a confirmed category delete, for every caller of it: the
     * write, the redraw of the page in view, and the Undo that restores the
     * list. Resolves true when the category is gone.
     */
    async finishCategoryDelete(pageId, category) {
        const d = this.dash;
        const result = await d.structureCreate.deleteCategory(pageId, category.id);
        if (result.error) {
            d.showErrorNotification?.(result.error);
            return false;
        }
        if (Number(d.currentPageId) === Number(pageId)) {
            await d.loadPageBookmarks(pageId, { skipInlineEditConfirm: true });
        } else {
            d.data?.invalidatePageDataCache?.(pageId);
        }

        // Deleting from a right-click menu is one slip away from a misclick,
        // so the confirm is not the only safety net.
        d.showNotification?.(
            this.t('categoryDeleted', 'Category deleted.'),
            'success',
            {
                duration: 8000,
                undoCallback: async () => {
                    const undone = await d.structureCreate.restoreCategories(pageId, result.before, category.id);
                    if (undone.error) {
                        d.showErrorNotification?.(undone.error);
                        return;
                    }
                    // Only redraw the page it is on: loading pageId from
                    // another page jumped the reader back to it.
                    if (Number(d.currentPageId) === Number(pageId)) {
                        await d.loadPageBookmarks(pageId, { skipInlineEditConfirm: true });
                    } else {
                        d.data?.invalidatePageDataCache?.(pageId);
                    }
                    // Restored through the categories endpoint, so its trash
                    // entry now shadows a live category. Dropping it goes
                    // straight through the trash module, which config does
                    // not need to be loaded for.
                    await this._dropCategoryTrashEntry(pageId, category.id);
                    await d.config?.instance?.refreshTrashIfVisible?.();
                    d.showNotification?.(
                        this.t('categoryDeleteUndone', 'Category restored.'),
                        'success',
                    );
                },
            },
        );
        return true;
    }
}

window.DashboardCategoryMenu = DashboardCategoryMenu;
