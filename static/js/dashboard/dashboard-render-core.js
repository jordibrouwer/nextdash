/**
 * Dashboard grid render, categories, reorder.
 */
class DashboardRenderCore {
    /*
     * Which widget types keep a clock, and how fast they may beat.
     *
     * A table rather than a type check, because it is no longer only the
     * custom widget: a processor reading is the same shape of problem -- a
     * figure that is only true for a moment. Each floor is the interval below
     * which re-reading stops saying anything new: a second for a CPU delta,
     * and the custom widget's own thirty, which is a cache expiry as well as a
     * cadence and is deliberately left as it was.
     *
     * A type absent from here draws from what the dashboard already holds and
     * is redrawn when that arrives, so a clock on it would redraw the same
     * figures for ever.
     */
    static POLLED_WIDGET_TYPES = {
        custom: { configKey: 'ttl', floor: 30, fallback: 300 },
        cpu: { configKey: 'refreshSeconds', floor: 1, fallback: 5 },
        memory: { configKey: 'refreshSeconds', floor: 2, fallback: 10 },
        docker: { configKey: 'refreshSeconds', floor: 2, fallback: 30 },
        containers: { configKey: 'refreshSeconds', floor: 5, fallback: 30 },
        disks: { configKey: 'refreshSeconds', floor: 5, fallback: 60 },
        // No config key of its own: the cadence is the same 30 minutes the
        // header's weather line already beats at, not a second setting.
        weather: { configKey: '', floor: 300, fallback: 1800 },
        // Matches the server's own 15-minute feed cache -- polling faster
        // than that would only ever redraw the same cached answer.
        calendar: { configKey: '', floor: 300, fallback: 900 },
        rss: { configKey: '', floor: 300, fallback: 900 },
        // Its own ttl, like custom: one timer per widget on its own cadence.
        jellyfin: { configKey: 'ttl', floor: 60, fallback: 300 },
        emby: { configKey: 'ttl', floor: 60, fallback: 300 },
        plex: { configKey: 'ttl', floor: 60, fallback: 300 },
        sonarr: { configKey: 'ttl', floor: 60, fallback: 300 },
        radarr: { configKey: 'ttl', floor: 60, fallback: 300 },
        seerr: { configKey: 'ttl', floor: 60, fallback: 300 },
        // A download moves while you watch it.
        qbittorrent: { configKey: 'ttl', floor: 15, fallback: 30 },
        sabnzbd: { configKey: 'ttl', floor: 15, fallback: 30 },
        homeassistant: { configKey: 'ttl', floor: 15, fallback: 30 },
        // Beszel measures once a minute; asking faster only redraws the same answer.
        beszel: { configKey: 'ttl', floor: 30, fallback: 60 },
        'beszel-system': { configKey: 'ttl', floor: 30, fallback: 60 },
        'beszel-attention': { configKey: 'ttl', floor: 30, fallback: 60 },
        'beszel-storage': { configKey: 'ttl', floor: 30, fallback: 60 },
        // A DNS blocker counts live, but its day-strip changes by the hour.
        adguard: { configKey: 'ttl', floor: 30, fallback: 60 },
        pihole: { configKey: 'ttl', floor: 30, fallback: 60 },
        // Jellystat's figures move with plays, not by the second.
        jellystat: { configKey: 'ttl', floor: 60, fallback: 300 },
        // Subtitles arrive when Bazarr's own search runs, a few times an hour.
        bazarr: { configKey: 'ttl', floor: 60, fallback: 300 },
        // A photo list moves when photos are added; the status tile follows the jobs.
        immich: { configKey: 'ttl', floor: 60, fallback: 300 },
        'immich-slideshow': { configKey: 'ttl', floor: 60, fallback: 300 },
        'immich-albums': { configKey: 'ttl', floor: 60, fallback: 300 },
        'immich-people': { configKey: 'ttl', floor: 60, fallback: 300 },
        'immich-status': { configKey: 'ttl', floor: 30, fallback: 120 },
        // Indexer counts and pauses move over minutes.
        prowlarr: { configKey: 'ttl', floor: 60, fallback: 300 },
        // Reads the monitor loop's history, which only moves as fast as the checks run.
        nettests: { configKey: 'ttl', floor: 30, fallback: 60 },
        // nextDash's own record: a beat is as old as its pace, so a half minute is fresh enough.
        glances: { configKey: 'refreshSeconds', floor: 15, fallback: 30 },
        'jellyfin-playing': { configKey: 'ttl', floor: 5, fallback: 10 },
        'emby-playing': { configKey: 'ttl', floor: 5, fallback: 10 },
        'plex-playing': { configKey: 'ttl', floor: 5, fallback: 10 },
        unraid: { configKey: 'refreshSeconds', floor: 30, fallback: 60 },
        unraidArray: { configKey: 'refreshSeconds', floor: 30, fallback: 60 },
        unraidParity: { configKey: 'refreshSeconds', floor: 30, fallback: 60 },
        unraidShares: { configKey: 'refreshSeconds', floor: 30, fallback: 300 },
        unraidVms: { configKey: 'refreshSeconds', floor: 30, fallback: 60 },
        unraidUps: { configKey: 'refreshSeconds', floor: 30, fallback: 60 },
        unraidNotifications: { configKey: 'refreshSeconds', floor: 30, fallback: 120 },
    };

    constructor(dashboard) {
        this.dash = dashboard;
        // Cmd/Ctrl+Z undoes the last block move while its Undo notice is up --
        // a move on the page or a move to another page, which brings its own
        // `restore` because putting it back takes the server's help.
        if (!dashboard._blockUndoKeyBound) {
            dashboard._blockUndoKeyBound = true;
            document.addEventListener('keydown', (e) => {
                if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'z') return;
                if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
                const snapshot = this._lastBlockMove;
                const host = document.querySelector('#app-notification.show.has-action');
                // Only while this move's own notice is up, not an unrelated one.
                if (!snapshot?.message || !host
                    || host.querySelector('.app-notification-text')?.textContent !== snapshot.message) return;
                e.preventDefault();
                window.AppNotification?.hide?.();
                void (snapshot.restore ? snapshot.restore() : this.restoreBlockMove(snapshot));
            });
        }
    }

    /*
     * One column is for a phone held upright, not for any narrow window.
     *
     * The 767px line used to stack every window below it, so a desktop window
     * with room for two or three columns got one long list. A narrow desktop
     * window now keeps the columns that fit (see _columnsThatFit); only a
     * touch screen in portrait always stacks.
     */
    shouldStackDashboardCategories() {
        return (
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(max-width: 767px) and (orientation: portrait) and (pointer: coarse)').matches
        );
    }


    getEffectiveColumnsPerRow() {
        if (this.shouldStackDashboardCategories()) {
            return 1;
        }
        // The ceiling first, so every caller (the grid class, the column
        // distribution, a resize) measures against the room the setting asks for.
        const wanted = this.getNormalizedColumnsPerRow();
        this._applyContainerCeiling(wanted);
        return Math.min(wanted, this._columnsThatFit());
    }


    /*
     * How many columns of at least --dashboard-column-min fit side by side.
     *
     * Measured on the grid's container, not the grid: the grid's own width is
     * capped from the column count, which would make the answer confirm
     * itself. Nothing measurable yet (hidden, not laid out): no limit.
     */
    _columnsThatFit() {
        const grid = document.getElementById('dashboard-layout');
        // The container, not the parent: <main> stands between them and has no
        // padding of its own to count.
        const box = grid?.closest('.container') || grid?.parentElement;
        if (!grid || !box) return Infinity;
        const boxStyle = getComputedStyle(box);
        const gridStyle = getComputedStyle(grid);
        const width = box.clientWidth
            - parseFloat(boxStyle.paddingLeft || '0') - parseFloat(boxStyle.paddingRight || '0')
            - parseFloat(gridStyle.paddingLeft || '0') - parseFloat(gridStyle.paddingRight || '0');
        if (!(width > 0)) return Infinity;
        const min = parseFloat(gridStyle.getPropertyValue('--dashboard-column-min')) || 250;
        const gap = parseFloat(gridStyle.columnGap) || 16;
        return Math.max(1, Math.floor((width + gap) / (min + gap)));
    }


    /*
     * Room for the columns the reader asked for.
     *
     * The page is a container with a ceiling of 1600px, and the side margin
     * comes out of it, so five columns barely fit and six never did, on any
     * screen: the setting offered 6 and drew 4 or 5. The ceiling now follows
     * the setting: it stays 1600px for anything up to four columns and grows
     * to what the asked-for columns need at their minimum width, so a wider
     * window really gets the extra columns. A narrower window still keeps only
     * the columns that fit (_columnsThatFit), because the container never
     * exceeds the window.
     *
     * Set on the root so the header containers and every view line up with the
     * grid instead of the grid alone growing past them.
     */
    _applyContainerCeiling(wanted) {
        const grid = document.getElementById('dashboard-layout');
        const box = grid?.closest('.container') || grid?.parentElement;
        if (!grid || !box) return;
        const boxStyle = getComputedStyle(box);
        const gridStyle = getComputedStyle(grid);
        const padding = parseFloat(boxStyle.paddingLeft || '0') + parseFloat(boxStyle.paddingRight || '0')
            + parseFloat(gridStyle.paddingLeft || '0') + parseFloat(gridStyle.paddingRight || '0');
        const min = parseFloat(gridStyle.getPropertyValue('--dashboard-column-min')) || 250;
        const gap = parseFloat(gridStyle.columnGap) || 16;
        const need = Math.ceil(wanted * min + Math.max(0, wanted - 1) * gap + padding);
        // Written only when it changes: the keyboard and the block mover ask
        // for the column count all the time, and an unchanged write would
        // still dirty the style and force a layout pass on the next measure.
        const value = `${Math.max(1600, need)}px`;
        const rootStyle = document.documentElement.style;
        if (rootStyle.getPropertyValue('--dashboard-container-max') !== value) {
            rootStyle.setProperty('--dashboard-container-max', value);
        }
    }


    shouldPackDashboardColumns() {
        const d = this.dash;
        if (this.shouldStackDashboardCategories()) {
            return false;
        }
        return d.settings.packedColumns === true;
    }


    getNormalizedColumnsPerRow() {
        const d = this.dash;
        const parsed = parseInt(String(d.settings.columnsPerRow), 10);
        return Math.max(1, Math.min(8, Number.isFinite(parsed) ? parsed : 3));
    }


    syncDashboardGridLayout() {
        const d = this.dash;
        const grid = document.getElementById('dashboard-layout');
        if (!grid) {
            return null;
        }
        // #dashboard-layout is shared with inbox, health and config, and the
        // className assignment below is a replace, not an add — running this
        // while one of those is on screen strips its layout class and re-roles
        // the container as a grid, scattering the view's children across
        // columns. Guarded here rather than only at the call sites so a new
        // caller cannot reintroduce the bug: every path that legitimately needs
        // the grid re-synced runs while the bookmarks view is up.
        if (typeof d.isBookmarksView === 'function' && !d.isBookmarksView()) {
            return null;
        }

        const configuredColCount = this.getNormalizedColumnsPerRow();
        d.settings.columnsPerRow = configuredColCount;
        const colCount = this.getEffectiveColumnsPerRow();
        const packed = this.shouldPackDashboardColumns();
        const packedClass = packed ? ' packed-columns' : '';

        // The masonry shape has to survive this assignment. className is a
        // replace, and every settings refresh runs through here — including the
        // one behind a window resize. Losing the class left the categories as
        // bare flex children of a row that no longer had columns in it: a dozen
        // categories squeezed side by side, each a few characters wide.
        const masonryClass = packed && grid.classList.contains('packed-masonry') ? ' packed-masonry' : '';
        grid.className = `dashboard-grid columns-${colCount} layout-${d.settings.layoutPreset || 'default'} density-${d.settings.densityMode || 'compact'}${packedClass}${masonryClass}`;
        grid.setAttribute('role', 'grid');
        grid.setAttribute(
            'aria-label',
            d.language?.t('dashboard.bookmarksGridLabel') || 'Bookmarks'
        );
        grid.style.setProperty('--packed-columns', String(colCount));
        document.body.setAttribute(
            'data-dashboard-stack-categories',
            this.shouldStackDashboardCategories() ? 'true' : 'false'
        );
        const colMin = 'var(--dashboard-column-min, 250px)';
        const colMax = 'var(--dashboard-column-max, 300px)';
        grid.style.setProperty(
            '--dashboard-grid-max-width',
            `calc(${colCount} * ${colMax} + ${Math.max(0, colCount - 1)} * var(--gap, 1.5rem))`
        );

        if (packed) {
            grid.style.removeProperty('grid-template-columns');
        } else if (colCount === 1) {
            grid.style.gridTemplateColumns = 'minmax(0, 1fr)';
        } else {
            grid.style.gridTemplateColumns = `repeat(${colCount}, minmax(${colMin}, ${colMax}))`;
        }

        return { grid, colCount, packed };
    }


    _distributeDashboardColumnBlocks(container, columnBlocks, { animate = false, gridLayout = null } = {}) {
        if (!container || !columnBlocks.length) {
            return;
        }

        const colCount = gridLayout?.colCount ?? this.getEffectiveColumnsPerRow();
        const shouldPackColumns = gridLayout?.packed ?? this.shouldPackDashboardColumns();

        if (shouldPackColumns) {
            this._distributePackedColumns(container, columnBlocks, { animate, colCount });
            return;
        }

        columnBlocks.forEach((el, i) => {
            if (animate) {
                el.style.setProperty('--stagger-index', String(i));
                const categoryEnterDelay = (i * ANIM.CATEGORY_STAGGER_STEP) + ANIM.CATEGORY_ENTER_BASE;
                setTimeout(() => el.classList.remove('animate-enter'), categoryEnterDelay);
            }
            container.appendChild(el);
        });
    }


    /**
     * Packed layout, in one of two shapes.
     *
     * Packed columns exists so categories of unequal height sit against each
     * other instead of every grid row growing to its tallest member. It does
     * that by filling a fixed set of columns round-robin — category 1 in column
     * 1, category 2 in column 2 — which is cheap, stable, and the reason a
     * category could never be wider than the column it sits in.
     *
     * So while nothing is wider than one column, that is exactly what happens:
     * the layout below is the one this mode has always had.
     *
     * A category set wider changes the problem. Breaking the row into bands was
     * tried and left a hole the height of the tallest column beside the wide
     * block. Instead the whole page switches to a grid: every category spans as
     * many short rows as it is tall and `grid-auto-flow: dense` fills what is
     * left, so a wide block takes its columns wherever it fits and the ones
     * after it carry on beside and beneath it.
     *
     * Two shapes, one switch, and one reader (below) that tells them apart by
     * what is actually in the DOM rather than by asking the settings again.
     */
    _distributePackedColumns(container, columnBlocks, { animate = false, colCount = 1 } = {}) {
        const spanOf = (el) => window.DashboardCategorySpan?.effectiveSpanFromElement(el) || 1;
        const anyWide = columnBlocks.some((el) => spanOf(el) > 1);

        const stagger = (el, i) => {
            if (!animate) {
                return;
            }
            el.style.setProperty('--stagger-index', String(i));
            const categoryEnterDelay = (i * ANIM.CATEGORY_STAGGER_STEP) + ANIM.CATEGORY_ENTER_BASE;
            setTimeout(() => el.classList.remove('animate-enter'), categoryEnterDelay);
        };

        container.classList.toggle('packed-masonry', anyWide);

        if (anyWide) {
            columnBlocks.forEach((el, i) => {
                stagger(el, i);
                container.appendChild(el);
            });
            // Heights can only be measured once the elements are in the
            // document, so the packing is a step after the layout, not part of
            // it. The observer keeps it true as categories grow and shrink.
            window.DashboardPackedMasonry?.observe(container);
            return;
        }

        window.DashboardPackedMasonry?.disconnect();
        const columns = Array.from({ length: colCount }, () => {
            const col = document.createElement('div');
            col.className = 'dashboard-column';
            return col;
        });
        columnBlocks.forEach((el, i) => {
            stagger(el, i);
            columns[i % colCount].appendChild(el);
        });
        columns.forEach((col) => container.appendChild(col));
    }

    /**
     * The rendered categories, in the order they are stored in.
     *
     * Keyed on what the DOM holds, not on the settings: columns mean the
     * round-robin layout and have to be read back round-robin, anything else is
     * already in order. That is what keeps the two shapes from drifting apart —
     * a reader that asked the settings could be told one thing while looking at
     * the other.
     *
     * It used to exist twice and the two disagreed: the incremental render read
     * packed columns round-robin (correctly), while the drag-and-drop sync read
     * them in plain document order — column by column. Since those are not each
     * other's inverse, every category drag in packed mode rewrote the order into
     * one that redistributed differently, and the arrangement scrambled.
     */
    readCategoryElementsInOrder(container) {
        if (!container) {
            return [];
        }
        const columns = Array.from(container.querySelectorAll(':scope > .dashboard-column'));
        if (!columns.length) {
            return Array.from(container.querySelectorAll(':scope > .category[data-category-id]'));
        }

        const perColumn = columns.map((col) => Array.from(col.querySelectorAll(':scope > .category[data-category-id]')));
        const rows = Math.max(...perColumn.map((items) => items.length), 0);
        const ordered = [];
        for (let row = 0; row < rows; row += 1) {
            perColumn.forEach((items) => {
                if (items[row]) {
                    ordered.push(items[row]);
                }
            });
        }
        return ordered;
    }


    /**
     * Planned category/smart-collection blocks for the main grid (no DOM).
     * @returns {{ category: object, bookmarks: object[] }[]}
     */
    buildCategoryColumnBlocks() {
        const d = this.dash;
        const groupedBookmarks = this.groupBookmarksByCategory();
        const columnBlocks = [];

        const smartCollections = d.getSmartCollections(d.getSmartCollectionSourceBookmarks());
        smartCollections.forEach((collection) => {
            if (!Array.isArray(collection.bookmarks) || collection.bookmarks.length === 0) {
                return;
            }
            if (window.DashboardBlockVisibility?.drawn(d, collection.id) === false) return;
            const collectionBookmarks = d._sortSmartCollectionBookmarks(collection);
            columnBlocks.push({
                category: {
                    id: collection.id,
                    name: collection.name,
                    icon: collection.icon,
                    isSmartCollection: true,
                    customCollection: collection.customCollection || null,
                },
                bookmarks: collectionBookmarks,
            });
        });

        /*
         * Widgets are blocks like any other, so they go in this same list.
         *
         * Pushed before the categories rather than after, because the stored
         * order sorts everything at the end -- and what happens to a widget the
         * order does not name should be "it appears", not "it appears last for
         * ever". Anything not in the order keeps the position it is pushed in.
         */
        const heldInStacks = this.stackMemberIds();
        (d.widgets || []).forEach((widget) => {
            // Switched off: kept in the order and out of the grid, so turning it
            // back on returns it to the place the reader put it rather than to
            // the end.
            if (widget?.config?.enabled === false) return;
            // In a stack's tabs: drawn there, not here. Still in the order, so
            // taking it out of the stack puts it back where it stood.
            if (heldInStacks.has(widget.id)) return;
            // Outside its window of the day, or off today: kept in the order
            // and out of the grid, like a widget that is switched off.
            if (!this.widgetIsScheduledNow(widget)) return;
            // Kept for the other kind of screen: out of the grid here, in the
            // order, and still on the grid while editing.
            if (window.DashboardBlockVisibility?.drawn(d, widget.id) === false) return;
            columnBlocks.push({
                widget,
                category: {
                    id: widget.id,
                    name: widget.title || '',
                    isWidget: true,
                },
                bookmarks: [],
            });
        });

        d.categories.forEach((category) => {
            const id = String(category.id);
            const categoryBookmarks = this.sortBookmarks(groupedBookmarks[id] || [], category);
            // A category the user just made is empty by definition, so "hide empty
            // categories" would swallow it and the create would read as a no-op.
            // It stays visible until something is filed in it or the page is left.
            const justCreated = d.pinnedEmptyCategoryId != null
                && String(d.pinnedEmptyCategoryId) === id;
            if (d.settings.hideEmptyCategories && categoryBookmarks.length === 0 && !justCreated) {
                return;
            }
            if (window.DashboardBlockVisibility?.drawn(d, id) === false) return;
            columnBlocks.push({ category, bookmarks: categoryBookmarks });
        });

        const uncategorizedBookmarks = groupedBookmarks[''] || [];
        if (uncategorizedBookmarks.length > 0) {
            const _unc = d.language.t('dashboard.uncategorized');
            const uncategorizedCategory = {
                id: '',
                name: _unc !== 'dashboard.uncategorized' ? _unc : 'Uncategorized',
                isVirtualCategory: true,
            };
            columnBlocks.push({
                category: uncategorizedCategory,
                bookmarks: this.sortBookmarks(uncategorizedBookmarks, uncategorizedCategory),
            });
        }

        const knownCategoryIds = new Set(d.categories.map((c) => String(c.id)));
        const orphanLabelBase = (() => {
            const raw = d.language.t('dashboard.unknownCategory');
            return raw && raw !== 'dashboard.unknownCategory' ? raw : 'Unknown category';
        })();
        Object.keys(groupedBookmarks).forEach((key) => {
            const id = String(key);
            if (id === '' || knownCategoryIds.has(id)) {
                return;
            }
            const orphanBookmarks = groupedBookmarks[id];
            if (!Array.isArray(orphanBookmarks) || orphanBookmarks.length === 0) {
                return;
            }
            columnBlocks.push({
                category: {
                    id,
                    name: `${orphanLabelBase} (${id})`,
                    icon: '⚠',
                    isVirtualCategory: true,
                },
                bookmarks: this.sortBookmarks(orphanBookmarks, { id }),
            });
        });

        this.watchWidgetSchedules();
        return this.applyBlockOrder(columnBlocks);
    }

    /*
     * One widget, as a block in the grid.
     *
     * Built with the same outer element and classes a category block uses, for
     * two reasons that are really one: the masonry layout measures blocks by
     * those classes, and DragReorder finds them by them. A widget that looked
     * different from the outside would need its own answer to both.
     *
     * The body is rendered by whatever handles that type, or left as a notice
     * when nothing does -- a block that draws nothing at all is a hole in the
     * grid with no way to select or remove it.
     */
    createWidgetElement(widget) {
        const d = this.dash;
        const block = document.createElement('div');
        // `.category` deliberately: the masonry layout measures blocks by that
        // class and DragReorder selects by it, so a widget that called itself
        // something else would need its own answer to both. The second class is
        // what the styling and the block builder tell them apart by.
        block.className = 'category dashboard-widget';
        // A rowgroup like the category block beside it: the header below is a
        // rowheader, and the grid around them expects the pair.
        block.setAttribute('role', 'rowgroup');
        block.dataset.categoryId = widget.id;
        window.DashboardBlockVisibility?.mark(d, block, widget.id);
        if (window.NDShine) window.NDShine.seed(block, widget.id);
        block.dataset.widgetId = widget.id;
        block.dataset.widgetType = widget.type || '';
        this.markWidgetDrawn(widget, block);

        /*
         * How wide this widget is drawn.
         *
         * Two at most: a widget is a summary, and one wide enough to need three
         * columns is a view that has not admitted it yet. The block already
         * carries the `category` class, so it reuses the span rule the grid has
         * for a wide category rather than growing a second way to be wide.
         *
         * A dashboard showing one column has nothing to spread into, so the
         * widget falls back to that one column rather than disappearing —
         * which is what a category does in the same situation, and the setting
         * lives on a screen nobody opens on the phone where it would bite.
         */
        const span = this.widgetColumnSpan(widget);
        block.classList.toggle('category--wide', span > 1);
        if (span > 1) {
            block.style.setProperty('--category-span', String(span));
        } else {
            block.style.removeProperty('--category-span');
        }

        /*
         * The header, built exactly as a category's is.
         *
         * Not approximately: an h2.category-title holding a
         * .category-title-label, whose "// " prefix is itself the drag handle --
         * that is what DragReorder's handleSelector grabs, and it is what makes
         * a widget feel like the blocks beside it rather than something bolted
         * on. A div with the right class name looked similar and inherited none
         * of the type, the spacing or the grab cursor.
         */
        const title = document.createElement('h2');
        title.className = 'category-title';

        const labelWrap = document.createElement('span');
        labelWrap.className = 'category-title-label';

        const prefix = document.createElement('button');
        prefix.type = 'button';
        // In the tab order, straight after the title: Space on it picks the block up.
        prefix.tabIndex = 0;
        prefix.className = 'category-reorder-handle';
        prefix.append(this.reorderGlyph('widget'), ' ');
        prefix.setAttribute('aria-label', d.formatDashboardLabel('blockMoveHandle', { name: widget.title || this.widgetTypeLabel(widget.type) }, 'Move {name}'));
        // Dragging the handle must not do whatever clicking the header does.
        prefix.addEventListener('click', (e) => e.stopPropagation());
        prefix.addEventListener('mousedown', (e) => e.stopPropagation());
        labelWrap.appendChild(prefix);

        const name = document.createElement('span');
        name.className = 'category-title-name';
        const label = widget.title || this.widgetTypeLabel(widget.type);
        // Lower-cased like every other block title, so one heading in the grid
        // does not shout.
        window.DashboardTitleIcons.set(name, label, d);
        name.title = label;
        labelWrap.appendChild(name);

        title.appendChild(labelWrap);

        /*
         * Collapsing, on the same terms as a category.
         *
         * A widget is a summary, and a dashboard carrying several of them has
         * the same problem a dashboard of long categories has: the block you
         * want is below the fold because the ones above it are open. The state
         * lives in the same `collapsedCategories` map under the same page-scoped
         * key, because the block already calls itself a category to the grid and
         * to DragReorder -- a second store would be a second thing to prune when
         * a page is deleted, and staleCollapsedKeys already prunes this one.
         *
         * Widget ids are prefixed `w_`, so they cannot collide with a category
         * id in that map.
         */
        const collapsedKey = `${d.currentPageId}:${widget.id}`;
        const isCollapsed = d.collapsedCategories?.[collapsedKey] === true;
        block.setAttribute('data-collapsed', isCollapsed ? 'true' : 'false');

        const titleDomId = `widget-title-${String(widget.id).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
        title.id = titleDomId;
        block.setAttribute('aria-labelledby', titleDomId);
        title.setAttribute('role', 'rowheader');
        title.tabIndex = 0;
        title.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');

        const trailingWrap = document.createElement('span');
        trailingWrap.className = 'category-title-trailing';
        // A type with something to explain puts a button before the chevron.
        trailingWrap.innerHTML = window.DashboardWidgets?.[widget.type]?.headerButton?.(d) || '';
        const chevron = document.createElement('span');
        chevron.className = 'category-chevron';
        chevron.setAttribute('aria-hidden', 'true');
        trailingWrap.appendChild(chevron);
        title.appendChild(trailingWrap);

        const setWidgetCollapsed = (collapsed) => {
            block.setAttribute('data-collapsed', collapsed ? 'true' : 'false');
            title.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            if (!d.collapsedCategories || typeof d.collapsedCategories !== 'object') {
                d.collapsedCategories = {};
            }
            d.collapsedCategories[collapsedKey] = collapsed;
            d.saveCollapsedStates();
            window.nextdashTrack?.(collapsed ? 'widget:collapse' : 'widget:expand', { type: widget.type || 'unknown' });
        };

        title.addEventListener('click', () => {
            setWidgetCollapsed(block.getAttribute('data-collapsed') !== 'true');
        });
        /*
         * The header's keys, the category's keys.
         *
         * Fold on Enter or Space, rename on F2, close on Delete, and the menu
         * on Shift+F10 or the Menu key -- the same keys a category header
         * answers to, because a reader who has learned them there has learned
         * them for every block on the page. Shift+W for the width is not here:
         * it is answered where the category's is, in keyboard-navigation.js,
         * which sees the key first and would otherwise swallow it.
         */
        title.addEventListener('keydown', (e) => {
            const menu = d.categoryMenu;
            // Nothing here acts while the header is being renamed: the input
            // sits inside this element, so every key typed into it bubbles out
            // to here -- and Delete would then close the widget mid-rename.
            if (e.target.closest('input, textarea')) return;
            // The handle has its own keys (the mover's); none of these are its.
            if (e.target.closest('.category-reorder-handle')) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setWidgetCollapsed(block.getAttribute('data-collapsed') !== 'true');
                return;
            }
            if (e.key === 'F2' && !title.classList.contains('category-title--renaming')) {
                e.preventDefault();
                menu?.startWidgetRename?.(title, widget);
                return;
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                void menu?.closeWidget?.(widget);
                return;
            }
            if (e.key === 'F10' && e.shiftKey) {
                e.preventDefault();
                const box = title.getBoundingClientRect();
                menu?.showWidget?.(title, widget, { x: box.left + 8, y: box.bottom });
            }
        });
        // Renaming, by the two pointer gestures a category header answers to.
        // The long press blocks the click it ends with, so holding the header
        // renames instead of folding it.
        this._attachBlockTitleLongPress(title, () => d.categoryMenu?.startWidgetRename?.(title, widget));
        title.addEventListener('dblclick', (e) => {
            if (e.target.closest('.category-reorder-handle')) return;
            e.preventDefault();
            e.stopPropagation();
            d.categoryMenu?.startWidgetRename?.(title, widget);
        });

        block.appendChild(title);

        const body = document.createElement('div');
        body.className = 'dashboard-widget-body';
        /*
         * Presentation, deliberately.
         *
         * What a widget draws is figures and buttons, not rows of a grid, and
         * the keyboard stops inside it are those buttons themselves. Leaving the
         * subtree in the grid's structure would have a screen reader announce
         * them as cells of a table that does not exist -- the bookmark list
         * under a category does the same thing for the same reason.
         */
        body.setAttribute('role', 'presentation');
        const renderer = window.DashboardWidgets?.[widget.type];
        if (typeof renderer === 'function') {
            renderer(body, widget, d);
        } else {
            body.textContent = d.language?.t?.('dashboard.widgetUnknown') || 'This widget is not available.';
            body.classList.add('dashboard-widget-body--empty');
        }

        // Wrapped in the same .category-body a category uses, so the collapse
        // animation is the one already written rather than a second one that
        // would have to be kept in step with it. refreshWidgets still finds the
        // body by its own class and redraws into it.
        const bodyWrap = document.createElement('div');
        bodyWrap.className = 'category-body';
        bodyWrap.appendChild(body);
        /*
         * Which widgets get used, not just placed.
         *
         * One listener on the body rather than one per renderer, so a new
         * widget type is counted without remembering to. Only the type and
         * whether a link or a button was hit go out -- never the address,
         * the label or anything the widget is showing.
         */
        bodyWrap.addEventListener('click', (e) => {
            const hit = e.target.closest?.('a[href], button, [role="button"]');
            if (!hit || !bodyWrap.contains(hit)) return;
            window.nextdashTrack?.('widget:click', {
                type: widget.type || 'unknown',
                target: hit.matches('a[href]') ? 'link' : 'button',
            });
        });
        block.appendChild(bodyWrap);
        d.categoryMenu?.bindWidget?.(block, widget);
        // Only the custom tile has a clock; the others are redrawn by whatever
        // changed their data. Starting it here rather than at the end of a
        // render means a widget added or edited in config gets one too.
        // The table decides which types keep one; the rest get none.
        this.startWidgetTimer(widget);
        return block;
    }

    /*
     * Redraw the widgets of one type, in place.
     *
     * Called when the data behind a widget arrives -- the health report lands
     * after the first paint -- so it fills in rather than the whole grid being
     * rebuilt for one block. A full render here would also throw away the
     * DragReorder instances mid-drag.
     */
    /*
     * A custom tile's own clock.
     *
     * Every other widget reads something nextDash already holds, so a repaint
     * brings it up to date and no timer is needed. The custom tile is the only
     * one that asks the outside world, and nothing on a dashboard left open
     * ever asked again -- its ttl was a cache expiry, not a schedule, so the
     * figures stayed at whatever they were when the page loaded.
     *
     * One timer per widget rather than one shared tick, because the presets set
     * that ttl per service with a reason: 60s for a download speed, 300s for a
     * queue, 3600s for a speed test that only runs hourly. A single tick on the
     * shortest of those would redraw the hourly tile 1,440 times a day and make
     * its own setting meaningless.
     */
    startWidgetTimer(widget) {
        if (!widget || !widget.id || !this.widgetPollSpec(widget)) return;
        this._widgetTimers = this._widgetTimers || new Map();
        // Drawn again -- a repaint, a drag ending, a health figure arriving --
        // is not a second clock. Without this every redraw would double the
        // requests the tile makes from then on.
        this.stopWidgetTimer(widget.id);

        const timer = setInterval(() => {
            void this.tickWidget(widget);
        }, window.NextdashPace?.every(`widget:${widget.id}`, this.widgetPollSeconds(widget) * 1000,
            widget.title || widget.config?.title || this.widgetTypeLabel(widget.type)) ?? this.widgetPollSeconds(widget) * 1000);
        this._widgetTimers.set(widget.id, timer);
    }

    /** What this type's clock is called and how fast it may run, or null. */
    widgetPollSpec(widget) {
        return DashboardRenderCore.POLLED_WIDGET_TYPES[widget?.type] || null;
    }

    /** The cadence this tile actually beats at, its floor applied. */
    widgetPollSeconds(widget) {
        const spec = this.widgetPollSpec(widget);
        if (!spec) return 0;
        // A stored 0 means "as fast as allowed", not "unset": `|| fallback`
        // would quietly turn it into the default and the floor would never
        // apply.
        const raw = Number(widget?.config?.[spec.configKey]);
        const asked = Number.isFinite(raw) && raw > 0 ? raw : spec.fallback;
        return Math.max(asked, spec.floor);
    }

    /*
     * One beat: forget what this tile held, and draw it again.
     *
     * A hidden tab asks nothing. A dashboard open on a second monitor would
     * otherwise keep questioning a service of the reader's own all day, and the
     * health badge already pauses for the same reason. Nothing is caught up on
     * the way back either: the tile shows what it had until its next beat,
     * which is better than every tile saying "Loading..." at once the moment
     * someone returns to the tab.
     */
    async tickWidget(widget) {
        if (document.visibilityState !== 'visible') return;
        // A slow service must not stack beats, or an old answer lands after a new one.
        // A Map of the running beat, so a manual refresh can wait for it.
        this._widgetTicking = this._widgetTicking || new Map();
        if (this._widgetTicking.has(widget.id)) return;
        const run = this.runWidgetTick(widget);
        this._widgetTicking.set(widget.id, run);
        try {
            await run;
        } finally {
            if (this._widgetTicking.get(widget.id) === run) this._widgetTicking.delete(widget.id);
        }
    }

    async runWidgetTick(widget) {
        const d = this.dash;
        const pageId = Number(d?.currentPageId) || Number(d?.pages?.[0]?.id) || 1;
        if (d._widgetCustom) delete d._widgetCustom[`${pageId}:${widget.id}`];
        // The system and media tiles cache their reading per widget, and a
        // beat that did not drop it would redraw the same figure for ever --
        // or, for a media tile kept a TTL from its answer, every other beat.
        [d._widgetSystem, d._widgetMedia].filter(Boolean).forEach((held) => {
            Object.keys(held)
                .filter((key) => key.endsWith(`:${widget.id}`))
                .forEach((key) => delete held[key]);
        });

        const block = this.widgetBlockEl(widget.id);
        const body = block?.querySelector('.dashboard-widget-body');
        // Gone from the page: the tile was closed or the reader moved on, and
        // the clock has nothing left to draw into.
        if (!body) {
            this.stopWidgetTimer(widget.id);
            return;
        }
        const cursor = d.keyboardNavigation?.captureWidgetCursor?.() || null;
        await window.DashboardWidgets?.[widget.type]?.(body, widget, d);
        if (cursor) d.keyboardNavigation?.restoreWidgetCursor?.(cursor);
    }

    stopWidgetTimer(id) {
        const timer = this._widgetTimers?.get(id);
        if (timer) {
            clearInterval(timer);
            this._widgetTimers.delete(id);
            window.NextdashPace?.drop(`widget:${id}`);
        }
    }

    /* Every clock at once: leaving the dashboard, or rebuilding the grid. */
    stopWidgetTimers() {
        this._widgetTimers?.forEach((timer, id) => {
            clearInterval(timer);
            window.NextdashPace?.drop(`widget:${id}`);
        });
        this._widgetTimers?.clear();
    }

    widgetTimerCount() {
        return this._widgetTimers?.size || 0;
    }

    // The custom widget's own names, kept because callers and tests were
    // written against them. Same map, same clocks.
    startCustomWidgetTimer(widget) { return this.startWidgetTimer(widget); }

    tickCustomWidget(widget) { return this.tickWidget(widget); }

    stopCustomWidgetTimer(id) { return this.stopWidgetTimer(id); }

    stopCustomWidgetTimers() { return this.stopWidgetTimers(); }

    /*
     * Ask this tile's service again, now.
     *
     * refresh=1 is the one request here that costs a call at somebody else's
     * service with this install's stored credential on it, so the server keeps
     * it behind the write token -- and it is the only thing that gets past the
     * thirty seconds a failure is held for. That hold is right: it stops a
     * service that is down being retried by every open dashboard. It is wrong
     * only for the reader who has just fixed the reason it was failing, which
     * is who reaches for this.
     */
    async refreshCustomWidgetNow(widget) {
        if (!widget || widget.type !== 'custom' || !widget.id) return;
        const d = this.dash;
        const pageId = Number(d?.currentPageId) || Number(d?.pages?.[0]?.id) || 1;

        const block = this.widgetBlockEl(widget.id);
        const body = block?.querySelector('.dashboard-widget-body');
        if (!body) return;

        // A beat already under way finishes first, and none starts while this
        // runs: otherwise the beat's older answer could be drawn last, over
        // the one the reader just asked for.
        this._widgetTicking = this._widgetTicking || new Map();
        const pending = this._widgetTicking.get(widget.id);
        if (pending) await pending.catch(() => {});
        let release;
        const mine = new Promise((resolve) => { release = resolve; });
        this._widgetTicking.set(widget.id, mine);
        try {
            await this._refreshCustomWidgetBody(widget, d, pageId, body);
        } finally {
            if (this._widgetTicking.get(widget.id) === mine) this._widgetTicking.delete(widget.id);
            release();
        }
        // The clock restarts from now, so pressing this does not leave a beat
        // arriving a second later.
        this.startCustomWidgetTimer(widget);
    }

    /*
     * "Refresh now" for every tile that keeps a clock.
     *
     * Custom has its own (above): it holds a failure for thirty seconds and the
     * answer lives in its own store. The rest all go through runWidgetTick,
     * which forgets what the tile held and draws it again; a service-backed
     * tile is told to skip the server's held answer as well, so the click asks
     * the service and not a copy that is up to a TTL old. Same rules as a beat
     * otherwise: it waits for one already running, holds the others off while
     * it runs, and restarts the clock from now.
     */
    /*
     * A second copy of a widget, standing right after it.
     *
     * The server makes it: this browser holds a widget with its addresses left
     * out, and a copy written from that would have no server, no feeds and no
     * sign-in. What comes back is the page as stored, so the grid is drawn from
     * the same answer a reload would give. Resolves to the new id, or null.
     */
    async duplicateWidget(widget, title) {
        const d = this.dash;
        const pageId = Number(d.currentPageId);
        if (!widget?.id || !Number.isFinite(pageId)) return null;
        if (this.blocksBelongElsewhere?.()) return null;
        // A drag still waiting out its debounce would write the old order,
        // without the copy, after this.
        await this.flushPendingBlockOrderSave?.();
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const headers = { 'Content-Type': 'application/json' };
        if (typeof nextDashWriteHeaders === 'function') Object.assign(headers, nextDashWriteHeaders());
        try {
            const res = await fetcher(`/api/pages/${pageId}/widgets/${encodeURIComponent(widget.id)}/duplicate`, {
                method: 'POST', headers, body: JSON.stringify({ title }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const made = await res.json();
            // Re-read with this browser's own rights: the answer above is the
            // whole widget, and the grid should hold what a read would give it.
            const read = await fetcher(`/api/pages/${pageId}/blocks`);
            const blocks = read.ok ? await read.json() : made;
            if (!this.onSamePage(pageId)) return made.id || null;
            d.widgets = blocks.widgets || [];
            d.blockOrder = blocks.order || [];
            d.data?.updatePageDataCache?.(pageId, { blocks: { widgets: d.widgets, order: d.blockOrder } });
            // Config's cached list lacks the copy; a save from it would delete it.
            this.forgetWidgetConfigCache?.();
            this.forgetWidgetCaches?.();
            d.renderDashboard?.({ animate: false, forceFull: true });
            return made.id || null;
        } catch (_error) {
            d.showErrorNotification?.(d.formatDashboardLabel?.('widgetDuplicateFailed', {},
                'Could not duplicate the widget.') || 'Could not duplicate the widget.');
            return null;
        }
    }

    /*
     * Read this page's blocks again from the server and draw the grid from them.
     * For a change made on the server's side of things (a restored layout) that
     * this browser did not make itself. False when the reader has moved to
     * another page meanwhile or the read failed.
     */
    async reloadPageBlocks(pageId = Number(this.dash.currentPageId)) {
        const d = this.dash;
        try {
            const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const res = await fetcher(`/api/pages/${pageId}/blocks`);
            if (!res.ok || !this.onSamePage(pageId)) return false;
            const blocks = await res.json();
            d.widgets = blocks.widgets || [];
            d.blockOrder = blocks.order || [];
            d.data?.updatePageDataCache?.(pageId, { blocks: { widgets: d.widgets, order: d.blockOrder } });
            this.forgetWidgetConfigCache?.();
            this.forgetWidgetCaches?.();
            d.renderDashboard?.({ animate: false, forceFull: true });
            return true;
        } catch (_error) {
            return false;
        }
    }

    /*
     * Which tiles a click can truly bring up to date: the ones whose answer
     * can be older than their clock says. Custom holds a failure for thirty
     * seconds; the media, Beszel and Home Assistant tiles come through the
     * server's copy of a service's answer, kept for up to a TTL, which a forced
     * read skips. The machine's own figures (processor, memory, disks, Docker)
     * beat every few seconds off nothing held back, so a button there would
     * only win a moment. Weather, calendar and RSS hold a server copy for a
     * quarter of an hour that a click cannot get past, and Glances and Unraid
     * keep theirs elsewhere.
     */
    widgetCanRefreshNow(widget) {
        if (!widget?.id || !this.widgetPollSpec(widget)) return false;
        return /^(custom|jellyfin|emby|plex|sonarr|radarr|seerr|qbittorrent|sabnzbd|homeassistant|beszel|adguard|pihole|jellystat|bazarr|prowlarr|immich)/
            .test(String(widget.type));
    }

    async refreshWidgetNow(widget) {
        if (!this.widgetCanRefreshNow(widget)) return;
        if (widget.type === 'custom') return this.refreshCustomWidgetNow(widget);
        const d = this.dash;
        this._widgetTicking = this._widgetTicking || new Map();
        const pending = this._widgetTicking.get(widget.id);
        if (pending) await pending.catch(() => {});
        d._widgetForce = d._widgetForce || new Set();
        d._widgetForce.add(widget.id);
        const run = this.runWidgetTick(widget);
        this._widgetTicking.set(widget.id, run);
        try {
            await run;
        } finally {
            if (this._widgetTicking.get(widget.id) === run) this._widgetTicking.delete(widget.id);
            // Spent by the request, or unused by a tile that never asks one.
            d._widgetForce.delete(widget.id);
        }
        this.startWidgetTimer(widget);
    }

    async _refreshCustomWidgetBody(widget, d, pageId, body) {
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            const url = `/api/widgets/custom?pageId=${encodeURIComponent(pageId)}`
                + `&id=${encodeURIComponent(widget.id)}&refresh=1`;
            const res = await fetcher(url);
            if (res.ok) {
                // Written straight into the tile's own store, so the redraw
                // below reads this answer rather than asking a second time and
                // spending another call at the service.
                const result = await res.json();
                d._widgetCustom = d._widgetCustom || {};
                // An error is kept 30 s, as dashboard-widget-custom.js does.
                const ttl = result?.error ? 30000 : Math.max(Number(widget?.config?.ttl) || 300, 30) * 1000;
                d._widgetCustom[`${pageId}:${widget.id}`] = { result, until: Date.now() + ttl };
            }
        } catch (_error) {
            // The redraw below says whatever the tile can say; a failed ask is
            // not worth a second message on top of the one it will show.
        }

        const cursor = d.keyboardNavigation?.captureWidgetCursor?.() || null;
        await window.DashboardWidgets?.custom?.(body, widget, d);
        if (cursor) d.keyboardNavigation?.restoreWidgetCursor?.(cursor);
    }

    /* How many are running -- for the test that one tile keeps one clock. */
    customWidgetTimerCount() {
        return this.widgetTimerCount();
    }

    /*
     * Forget what the widgets cached, so the next draw asks again.
     *
     * The tiles that fetch keep their answer on the dashboard object: sources
     * runs hourly, the trend is a day's granularity, and re-fetching per render
     * would be traffic for figures that cannot have changed. That is right
     * while nothing changes and wrong the moment someone adds or edits a widget
     * in config — the tile would redraw from the answer it had before the
     * settings existed, and read as though the change did nothing.
     *
     * Cleared by name rather than by a general "clear everything": each of
     * these belongs to one tile, and a tile that starts caching something else
     * has to say so here.
     */
    /**
     * The trash and duplicates tiles, after bookmarks were deleted, restored
     * or moved on the dashboard. They cached their answer until a widget edit
     * in Config, so the count, the "empties on" date and the duplicate groups
     * stayed as they were.
     */
    refreshBookmarkTiles() {
        const d = this.dash;
        delete d._widgetTrash;
        delete d._widgetDuplicates;
        this.refreshWidgets('trash');
        this.refreshWidgets('duplicates');
    }

    forgetWidgetCaches() {
        const d = this.dash;
        delete d._widgetSources;
        delete d._widgetMedia;
        delete d._widgetFeeds;
        delete d._widgetTrend;
        delete d._widgetInbox;
        delete d._widgetTrash;
        delete d._widgetDuplicates;
        delete d._widgetBackups;
        delete d._widgetSystem;
        /*
         * The custom tiles too.
         *
         * Their cache expires on its own ttl, which is why it was left out --
         * and that is right while nothing changes and wrong for exactly the
         * reason this function exists: after an edit the tile would redraw
         * from the answer it fetched under the old address for up to an hour,
         * and read as though the change did nothing.
         */
        delete d._widgetCustom;
        // The calendar tile's own client-side cache, keyed by widget rather
        // than by feed -- a changed daysAhead/rows would otherwise redraw
        // from the answer fetched under the old setting for up to five
        // minutes, same as the custom tile above.
        delete d._widgetCalendar;
        // And the RSS tile's, for the same reason: an edited feed list has to
        // be read again rather than drawn from the old one's articles.
        delete d._widgetRss;
    }

    refreshWidgets(type) {
        const d = this.dash;
        /*
         * Where the keyboard was, before the rows it was on are replaced.
         *
         * The badge's report lands every few seconds on an install that
         * monitors anything, and each arrival redraws these bodies -- so a
         * reader sitting on a row inside a tile lost the cursor to a refresh
         * they never asked for, and the next arrow key started over at the top
         * of the grid. The row objects cannot survive the redraw; their place
         * in the tile can.
         */
        const cursor = d.keyboardNavigation?.captureWidgetCursor?.() || null;
        document.querySelectorAll(`.dashboard-widget[data-widget-type="${CSS.escape(String(type))}"], .dashboard-widget-member[data-widget-type="${CSS.escape(String(type))}"]`)
            .forEach((block) => {
                const widget = (d.widgets || []).find((w) => w.id === block.dataset.widgetId);
                const body = block.querySelector('.dashboard-widget-body');
                const renderer = window.DashboardWidgets?.[type];
                if (!widget || !body || typeof renderer !== 'function') return;
                body.classList.remove('dashboard-widget-body--empty');
                renderer(body, widget, d);
            });
        if (cursor) d.keyboardNavigation?.restoreWidgetCursor?.(cursor);
    }

    /**
     * The columns this widget may occupy, bounded by what the grid has.
     *
     * Never more than two, and never more than the dashboard is showing: at one
     * column the answer is one, so the widget narrows instead of vanishing.
     */
    widgetColumnSpan(widget) {
        const asked = Number(widget?.config?.columns);
        if (!Number.isFinite(asked) || asked <= 1) return 1;
        const available = Number(this.getEffectiveColumnsPerRow?.()) || 1;
        return Math.max(1, Math.min(2, Math.trunc(asked), available));
    }

    /**
     * Whether a widget's own schedule (showFrom/showUntil/showDays) has it on
     * the dashboard at this moment, by the browser's clock. No schedule is
     * always on.
     */
    widgetIsScheduledNow(widget, now = new Date()) {
        const c = widget?.config || {};
        const days = Array.isArray(c.showDays) ? c.showDays : [];
        const clock = /^(\d\d):(\d\d)$/;
        const from = clock.exec(String(c.showFrom || ''));
        const until = clock.exec(String(c.showUntil || ''));
        const at = now.getHours() * 60 + now.getMinutes();
        const start = from && until ? Number(from[1]) * 60 + Number(from[2]) : 0;
        const end = from && until ? Number(until[1]) * 60 + Number(until[2]) : 0;
        const overnight = start > end;
        // The day belongs to where the window starts: Friday 22:00-02:00 is
        // still on at Saturday 01:00.
        const dayIndex = (now.getDay() + (overnight && at < end ? 6 : 0)) % 7;
        if (days.length && !days.includes(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][dayIndex])) return false;
        if (!from || !until || start === end) return true;
        return overnight ? at >= start || at < end : at >= start && at < end;
    }

    /*
     * The dashboard follows the clock: once a minute, when any widget has a
     * schedule and what is on the page no longer matches it, the grid is drawn
     * again. A tab left open overnight shows the morning's widgets in the
     * morning. One timer for the page, and none while nothing is scheduled.
     */
    watchWidgetSchedules() {
        const d = this.dash;
        const scheduled = (d.widgets || []).filter((w) => w?.config?.showFrom || w?.config?.showDays);
        if (!scheduled.length) {
            if (this._scheduleTimer) { clearInterval(this._scheduleTimer); this._scheduleTimer = null; }
            return;
        }
        this._scheduleSignature = scheduled.map((w) => `${w.id}:${this.widgetIsScheduledNow(w) ? 1 : 0}`).join('|');
        if (this._scheduleTimer) return;
        this._scheduleTimer = setInterval(() => {
            if (document.visibilityState !== 'visible') return;
            const now = (d.widgets || []).filter((w) => w?.config?.showFrom || w?.config?.showDays);
            const signature = now.map((w) => `${w.id}:${this.widgetIsScheduledNow(w) ? 1 : 0}`).join('|');
            if (signature === this._scheduleSignature) return;
            // Not under someone's hands: a menu, a rename, a drag or a dialog
            // open, or another view on screen. The change waits for the next
            // minute rather than redrawing the grid out from under them.
            const busy = d.activeView !== 'bookmarks'
                || document.getElementById('widget-context-menu')
                || document.querySelector('.category-rename-input, #app-modal.show, .category-menu')
                || window.__dragReorderState?.selected;
            if (busy) return;
            this._scheduleSignature = signature;
            const y = window.scrollY || 0;
            d.renderDashboard?.({ animate: false, forceFull: true });
            window.scrollTo(0, y);
        }, 60_000);
    }

    /**
     * The ids held in tabs by a stack that is on the page. A stack that is
     * switched off holds nothing: its widgets are back in the grid, since a
     * hidden stack would otherwise take its members out of sight with it. The
     * same goes for a stack outside its window of the day or off today.
     */
    stackMemberIds() {
        const held = new Set();
        (this.dash.widgets || []).forEach((widget) => {
            if (widget?.type !== 'stack' || widget?.config?.enabled === false) return;
            if (!this.widgetIsScheduledNow(widget)) return;
            (Array.isArray(widget.config?.members) ? widget.config.members : [])
                .forEach((id) => held.add(String(id)));
        });
        return held;
    }

    /**
     * Where a widget is drawn: its block, or, when a stack holds it, the panel
     * of the tab it is in. Beats, refreshes and redraws all look it up here.
     */
    widgetBlockEl(id) {
        const key = CSS.escape(String(id));
        return document.querySelector(
            `.dashboard-widget[data-widget-id="${key}"], .dashboard-widget-member[data-widget-id="${key}"]`);
    }

    /** A readable name for a type, for a widget with no title of its own. */
    widgetTypeLabel(type) {
        const d = this.dash;
        const key = `dashboard.widgetType.${type}`;
        const label = d.language?.t?.(key);
        return label && label !== key
            ? label
            : (DashboardRenderCore.WIDGET_TYPE_NAMES[type] || String(type || 'widget'));
    }

    /** Names in English for the types whose name is not translated yet. */
    static WIDGET_TYPE_NAMES = {
        containers: 'Container list',
        notes: 'Notes',
        stack: 'Tabs',
        clock: 'Clock',
        countdown: 'Countdown',
        timer: 'Timer',
        garden: 'Garden',
        'feed-news': 'Watch feeds news',
        jellyfin: 'Jellyfin',
        emby: 'Emby',
        plex: 'Plex',
        sonarr: 'Sonarr',
        radarr: 'Radarr',
        seerr: 'Seerr',
        qbittorrent: 'qBittorrent',
        sabnzbd: 'SABnzbd',
        homeassistant: 'Home Assistant',
        beszel: 'Beszel systems',
        'beszel-system': 'Beszel system',
        'beszel-attention': 'Beszel attention',
        'beszel-storage': 'Beszel storage',
        adguard: 'AdGuard Home',
        pihole: 'Pi-hole',
        jellystat: 'Jellystat',
        bazarr: 'Bazarr',
        prowlarr: 'Prowlarr',
        immich: 'Immich photos',
        'immich-slideshow': 'Immich slideshow',
        'immich-albums': 'Immich albums',
        'immich-people': 'Immich people',
        'immich-status': 'Immich status',
        nettests: 'Network tests',
        glances: 'Glances',
        'jellyfin-playing': 'Jellyfin — now playing',
        'emby-playing': 'Emby — now playing',
        'plex-playing': 'Plex — now playing',
        unraid: 'Unraid',
        unraidArray: 'Unraid array',
        unraidParity: 'Parity',
        unraidShares: 'Shares',
        unraidVms: 'VMs',
        unraidUps: 'UPS',
        unraidNotifications: 'Unraid notifications',
    };

    /*
     * Put the blocks in the order the reader arranged them.
     *
     * The stored order is a single list of ids -- categories and widgets
     * together -- because a widget that could only be ordered among widgets
     * could never sit between two categories, which is the whole point of it
     * being a block.
     *
     * Three things this must not do, each of which would be worse than an
     * unordered grid: lose a block the order does not mention, draw one twice,
     * or move a collection the reader never placed on this page.
     */
    applyBlockOrder(blocks) {
        const order = this.dash.blockOrder;
        if (!Array.isArray(order) || order.length === 0) return blocks;

        // A collection is placed per page like any block, but one with no
        // place in this page's order yet keeps the place collections always
        // had: first, as built. The virtual categories (Other, an unknown id)
        // are not the reader's to arrange; built last, they stay at the end.
        // Lumped with the collections they all went to the top, so Other
        // jumped above every category the reader arranged.
        const named = new Set(order.map(String));
        const unplaced = blocks.filter((b) => b.category?.isSmartCollection && !named.has(String(b.category.id)));
        const virtual = blocks.filter((b) => !b.category?.isSmartCollection && b.category?.isVirtualCategory);
        const movable = blocks.filter((b) => !b.category?.isVirtualCategory
            && !(b.category?.isSmartCollection && !named.has(String(b.category.id))));

        const byId = new Map();
        movable.forEach((block) => byId.set(String(block.category?.id ?? ''), block));

        const sorted = [];
        order.forEach((id) => {
            const block = byId.get(String(id));
            if (!block) return;
            byId.delete(String(id));
            sorted.push(block);
        });
        // Whatever the order did not name keeps its own order, after the rest --
        // a category added since the last drag appears rather than vanishing.
        byId.forEach((block) => sorted.push(block));

        return [...unplaced, ...sorted, ...virtual];
    }


    renderDashboard(options = {}) {
        const d = this.dash;
        this.pruneStaleCategoryViewState();
        const blockForInlineEdit = d.isInlineEditActive() && options.despiteModal !== true;
        if (d.activeView === 'inbox' && d.inbox?.isEnabled?.()) {
            d.data?.schedulePageBookmarksHealIfNeeded?.();
            if (blockForInlineEdit) {
                return;
            }
            d.inbox.render();
            return;
        }
        // A data change while a tag's view is open redraws the view.
        if (d.activeView === 'tags' && d.tagView) {
            if (blockForInlineEdit) {
                return;
            }
            d.tagView.render();
            return;
        }
        // The Bookmarks view ('library') is the config module's too.
        if ((d.activeView === 'config' || d.activeView === 'library') && d.config?.isEnabled?.()) {
            if (blockForInlineEdit) {
                return;
            }
            d.config.render();
            return;
        }
        // Containers and Glances draw themselves; a change to the bookmarks
        // underneath is there when the reader goes back to them.
        if ((d.activeView === 'docker' && d.docker?.isEnabled?.())
            || (d.activeView === 'glances' && (d.glances?.isEnabled?.()
                // Its "not set up yet" page is a page too.
                || document.getElementById('dashboard-layout')?.classList.contains('glances-layout')))) {
            return;
        }
        // A view whose feature is switched off falls back to bookmarks rather
        // than rendering nothing.
        if (d.activeView !== 'bookmarks') {
            d.setActiveView('bookmarks');
        }
        d.data?.schedulePageBookmarksHealIfNeeded?.();
        // Before anything is drawn: a pin that has ended is not one, and the
        // clock for the next end is set from what is on the page now.
        window.DashboardPinUntil?.sync(d);
        if (blockForInlineEdit) {
            if (options.incremental === 'status') {
                d.statusMonitor?.refreshAllStatuses?.();
            }
            return;
        }
        if (options.incremental === 'status') {
            d.statusMonitor?.refreshAllStatuses?.();
            return;
        }
        if (
            options.incremental !== false
            && options.animate !== true
            && d.renderIncremental?.tryRender?.(options)
        ) {
            // The incremental path rebuilds rows too, so the selection needs the
            // same repaint the full render gets below. This is the common route
            // — most mutations never reach the full rebuild.
            d.multiSelect?.prune();
            // msSinceRender (the "full" open-detail extra) measures from here:
            // the grid the reader is looking at, whichever path last painted it.
            d._bookmarkGridRenderedAt = Date.now();
            return;
        }
        const animate = options && options.animate === true;
        d._renderAnimationsEnabled = animate;
        d._bookmarkGridRenderedAt = Date.now();
        const container = document.getElementById('dashboard-layout');
        if (!container) return;
        container.classList.remove('inbox-layout', 'config-layout');
        // Which page this grid is, for the incremental path: a block of the
        // same id on another page is not the same block.
        container.dataset.renderedPageId = String(d.currentPageId);

        d._abortInlineEditForRender();
        window.DashboardSmartWhyPopover?.hide?.();
        // The rows go without a mouseleave: the peek card stayed up, pinned
        // to a row no longer in the page.
        d.preview?.hideBookmarkPreviewCard?.();

        // A note being written is saved as if the reader had clicked elsewhere:
        // Safari and Firefox fire no blur for an element that is removed, and
        // the text went with it.
        const writing = document.activeElement;
        if (writing?.matches?.('.dashboard-widget-note-area') && container.contains(writing)) writing.blur();

        // Clear container
        container.innerHTML = '';
        d._categoryListsCache = null;
        /*
         * packed-masonry goes with them.
         *
         * It is added by _distributePackedColumns, which the empty-state branch
         * below returns before ever reaching -- so a page whose last bookmark
         * was just deleted kept the masonry grid, and the "this page is empty"
         * panel was laid out as a single ~290px column track in a 1400px
         * window instead of spanning the page.
         */
        container.classList.remove('page-transition', 'packed-masonry');

        // Widgets, or a category just made and pinned on screen, are something
        // to draw: returning here for want of bookmarks left an RSS or weather
        // widget on an otherwise empty page never drawn.
        // So is a collection scoped to this page -- one moved here: the
        // reader put it on this page. One shown on every page does not count,
        // or no new page would ever offer its empty state.
        const scopedCollectionHere = () => (d.getSmartCollections?.(d.getSmartCollectionSourceBookmarks()) || [])
            .some((c) => c.bookmarks?.length > 0
                && (window.DashboardBlockPageMove?.collectionPageList?.(d, c.id)?.get?.() || []).length > 0);
        const hasOtherBlocks = () => (Array.isArray(d.widgets) && d.widgets.some((w) => w?.config?.enabled !== false))
            || d.pinnedEmptyCategoryId != null || scopedCollectionHere();
        if ((!Array.isArray(d.bookmarks) || d.bookmarks.length === 0) && !hasOtherBlocks()) {
            const hasBookmarksOnOtherPages = Array.isArray(d.allBookmarks) && d.allBookmarks.length > 0;
            const currentPage = d.pages.find(p => p.id === d.currentPageId);
            const pageName = currentPage ? d.escapeHtml(currentPage.name) : '';

            const addLabel = d.buildEmptyStateAddLabel();
            const addHint = d.buildEmptyStateAddHint();
            const showKeyboardActions = d.shouldShowEmptyStateKeyboardActions();
            const emptyPageText = d.language?.t('dashboard.emptyPage') || 'This page is empty';
            const searchLabel = d.language?.t('dashboard.searchLabel') || 'Search';
            const commandNewLabel = d.language?.t('dashboard.emptyStateCommandNew') || 'Add via command';
            const commandTagLabel = d.language?.t('dashboard.emptyStateCommandTag') || 'Browse by tag';
            const esc = (value) => d.escapeHtml(value);
            const searchActionHtml = showKeyboardActions
                ? `<button class="empty-state-action-btn" id="empty-state-search" type="button"><kbd>&gt;</kbd> ${esc(searchLabel)}</button>`
                : `<button class="empty-state-action-btn" id="empty-state-search" type="button">${esc(searchLabel)}</button>`;
            const commandNewHtml = showKeyboardActions
                ? `<button class="empty-state-action-btn" id="empty-state-command-new" type="button"><kbd>:new</kbd> ${esc(commandNewLabel)}</button>`
                : '';
            const commandTagHtml = showKeyboardActions
                ? `<button class="empty-state-action-btn" id="empty-state-command-tag" type="button"><kbd>:tag</kbd> ${esc(commandTagLabel)}</button>`
                : '';

            if (hasBookmarksOnOtherPages) {
                container.innerHTML = `
                    <div class="empty-state empty-state--page">
                        <div class="empty-state-label">// ${pageName}</div>
                        <div class="empty-state-text" data-i18n="dashboard.emptyPage">${esc(emptyPageText)}</div>
                        <div class="empty-state-actions">
                            <button class="empty-state-action-btn empty-state-action-btn--primary" id="empty-state-new-bookmark" type="button">${esc(addLabel)}</button>
                            ${searchActionHtml}
                            ${commandNewHtml}
                            ${commandTagHtml}
                            <button class="empty-state-action-btn" id="empty-state-template" type="button">${esc(d.language?.t('dashboard.emptyStateFromTemplate') || 'Start from a template…')}</button>
                        </div>
                        <p class="empty-state-hint">${esc(addHint)}</p>
                    </div>
                `;
                // An empty page is the one a template can fill in place:
                // there is nothing on it to merge with.
                container.querySelector('#empty-state-template')?.addEventListener('click', () => {
                    void d.config?.openPageTemplate?.('import', { intoPage: Number(d.currentPageId) });
                });
                container.querySelector('#empty-state-new-bookmark')?.addEventListener('click', () => {
                    d.openEmptyStateAdd();
                });
                container.querySelector('#empty-state-search')?.addEventListener('click', () => {
                    d.searchComponent?.openSearchInterface();
                });
                container.querySelector('#empty-state-command-new')?.addEventListener('click', () => {
                    d.openEmptyStateCommand(':new');
                });
                container.querySelector('#empty-state-command-tag')?.addEventListener('click', () => {
                    d.openEmptyStateCommand(':tag');
                });
            } else {
                const freshText = d.language?.t('dashboard.emptyFresh') || 'No bookmarks yet';
                const searchFreshHtml = showKeyboardActions
                    ? `<button class="empty-state-action-btn" id="empty-state-search-fresh" type="button"><kbd>&gt;</kbd> ${esc(searchLabel)}</button>`
                    : `<button class="empty-state-action-btn" id="empty-state-search-fresh" type="button">${esc(searchLabel)}</button>`;
                container.innerHTML = `
                    <div class="empty-state empty-state--fresh">
                        <div class="empty-state-text" data-i18n="dashboard.emptyFresh">${esc(freshText)}</div>
                        <div class="empty-state-actions">
                            <button class="empty-state-action-btn empty-state-action-btn--primary" id="empty-state-new-bookmark-fresh" type="button">${esc(addLabel)}</button>
                            ${searchFreshHtml}
                        </div>
                        <p class="empty-state-hint">${esc(addHint)}</p>
                        <div class="empty-state-links">
                            <button class="empty-state-link" id="empty-state-add-modal-fresh" type="button" data-i18n="dashboard.emptyStateAddBookmark">${esc(d.language?.t('dashboard.emptyStateAddBookmark') || 'Add a bookmark')}</button>
                            <a class="empty-state-link" href="/config#bookmarks" data-i18n="dashboard.emptyStateManageBookmarks">${esc(d.language?.t('dashboard.emptyStateManageBookmarks') || 'Manage bookmarks in config')}</a>
                            <a class="empty-state-link" href="/config#backups" data-i18n="config.importDescription">${esc(d.language?.t('config.importDescription') || 'Import your data')}</a>
                            <button class="empty-state-link" id="empty-state-template-fresh" type="button">${esc(d.language?.t('dashboard.emptyStateFromTemplate') || 'Start from a template…')}</button>
                        </div>
                    </div>
                `;
                container.querySelector('#empty-state-new-bookmark-fresh')?.addEventListener('click', () => {
                    d.openEmptyStateAdd();
                });
                container.querySelector('#empty-state-add-modal-fresh')?.addEventListener('click', () => {
                    d.openEmptyStateAdd();
                });
                container.querySelector('#empty-state-template-fresh')?.addEventListener('click', () => {
                    void d.config?.openPageTemplate?.('import', { intoPage: Number(d.currentPageId) });
                });
                container.querySelector('#empty-state-search-fresh')?.addEventListener('click', () => {
                    d.searchComponent?.openSearchInterface();
                });
            }
            if (d.language && typeof d.language.applyTranslations === 'function') {
                d.language.applyTranslations();
            }
            d.updateSearchComponent();
            return;
        }

        // Every clock stops before the blocks are rebuilt, and each widget that
        // survives starts its own again on the way through createWidgetElement.
        // Stopping per removed widget instead would mean knowing which ones went
        // -- and a widget closed in config is gone from the list by now.
        this.stopCustomWidgetTimers();
        const columnBlocks = this.buildCategoryColumnBlocks().map((block) => (
            block.widget
                ? this.createWidgetElement(block.widget)
                : this.createCategoryElement(block.category, block.bookmarks)
        ));

        const gridLayout = this.syncDashboardGridLayout();
        this._distributeDashboardColumnBlocks(container, columnBlocks, { animate, gridLayout });
        // After layout: the "+" goes in whichever header ends the grid, and that
        // depends on how the columns packed, not on the order of the blocks.
        d.categoryAdd?.placeTrigger(container);

        if (animate) {
            requestAnimationFrame(() => {
                container.classList.add('page-transition');
                setTimeout(() => container.classList.remove('page-transition'), ANIM.PAGE_TRANSITION);
            });
        }

        // Enable realtime drag-and-drop sorting within each category
        this.initializeCategoryReorder();
        window.DashboardCategorySort?.refreshAllCategorySortUi?.(d, container);
        this.initializeDashboardCategoryReorder();

        d.updateSearchComponent();
        d.syncBookmarkGridA11y();
        d.reapplyFindFilter?.();
        d.keyboardNavigation?.scheduleUpdate?.();
        // A render replaces every row element, so the selection has to be
        // repainted onto the new nodes and any key that no longer matches a
        // bookmark dropped.
        d.multiSelect?.prune();
        
        // Initialize or update status monitoring after rendering
        if (d.statusMonitor) {
            // Check if this is the first time initializing or just updating bookmarks
            if (d.statusMonitorInitialized) {
                // Just update bookmarks without clearing cache
                d.statusMonitor.updateBookmarks(d.bookmarks);
            } else {
                // First time initialization
                d.statusMonitor.init(d.bookmarks);
                d.statusMonitorInitialized = true;
            }
        }

        window.DashboardCategoryTitleFit?.ensureResizeObserver?.();
        window.DashboardCategoryTitleFit?.scheduleFitAllCategoryTitles?.(container);
        // Measured, so it has to wait for the rows to be laid out.
        requestAnimationFrame(() => window.DashboardCategorySpan?.syncWideColumnTracks(container));
    }


    groupBookmarksByCategory() {
        const d = this.dash;
        const grouped = {};
        
        d.bookmarks.forEach(bookmark => {
            const categoryId = String(bookmark.category ?? '').trim();
            if (!grouped[categoryId]) {
                grouped[categoryId] = [];
            }
            grouped[categoryId].push(bookmark);
        });

        // Bookmarks are kept in the order they appear in the JSON file
        // No sorting applied - respects the order from data/bookmarks-X.json

        return grouped;
    }


    sortBookmarks(bookmarks, categoryContext) {
        // The featured card sits above everything, pinned rows included, and is
        // not part of the sort. Only a real category has one: a block that lists
        // bookmarks from elsewhere (Today, Pinned for now, a tag view) passes no
        // category and shows it as a plain row.
        const list = Array.isArray(bookmarks) ? bookmarks : [];
        const card = categoryContext != null ? list.find((bookmark) => bookmark?.featured) : null;
        if (!card) return this._sortBookmarkRows(list, categoryContext);
        return [card, ...this._sortBookmarkRows(list.filter((bookmark) => bookmark !== card), categoryContext)];
    }


    _sortBookmarkRows(bookmarks, categoryContext) {
        const d = this.dash;
        const sorted = [...(Array.isArray(bookmarks) ? bookmarks : [])];
        const category = typeof categoryContext === 'object' && categoryContext !== null
            ? categoryContext
            : (categoryContext != null ? { id: categoryContext } : null);
        const method = window.DashboardCategorySort?.getCategorySortMode(d, category) || 'order';
        // In manual order the pinned rows keep the order they were given: sorted
        // A–Z here, a pinned row moved with Alt+arrow or a drag was saved and
        // then drawn straight back where it had been.
        // A pin with an end time is listed in the "Pinned for now" block and keeps
        // its place here, so it is not at the top twice.
        const hoisted = (bookmark) => (window.DashboardPinUntil?.hoists
            ? window.DashboardPinUntil.hoists(bookmark) : Boolean(bookmark?.pinned));
        const pinned = sorted.filter(hoisted);
        if (method !== 'order') {
            pinned.sort((a, b) => (a?.name || '').localeCompare(b?.name || '', undefined, { sensitivity: 'base' }));
        }
        const regular = sorted.filter((bookmark) => !hoisted(bookmark));

        if (method === 'az') {
            return [
                ...pinned,
                ...regular.sort((a, b) => (a?.name || '').localeCompare(b?.name || '', undefined, { sensitivity: 'base' }))
            ];
        }

        // 'opened' was called 'recent', which Config used for createdAt under
        // the label "Recently added" — the same word meaning two things in two
        // surfaces of the same app. normalizeSortMode still accepts the old
        // value, so stored categories keep working.
        if (method === 'opened') {
            return [
                ...pinned,
                ...regular.sort((a, b) => (b?.lastOpened || 0) - (a?.lastOpened || 0))
            ];
        }

        // createdAt was written on every create path and read by nothing.
        if (method === 'added') {
            return [
                ...pinned,
                ...regular.sort((a, b) => (b?.createdAt || 0) - (a?.createdAt || 0))
            ];
        }

        if (method === 'opens') {
            return [
                ...pinned,
                ...regular.sort((a, b) => (b?.openCount || 0) - (a?.openCount || 0))
            ];
        }

        // Stable sort: equal ranks keep the manual order they came in.
        if (method === 'issues') {
            const rank = window.DashboardCategorySort.issueRank;
            const ranked = regular.map((b, i) => ({ b, i, r: rank(d, b) }));
            ranked.sort((x, y) => (x.r - y.r) || (x.i - y.i));
            return [...pinned, ...ranked.map((e) => e.b)];
        }

        if (method === 'custom') {
            return [...pinned, ...regular];
        }

        return [...pinned, ...regular];
    }


    // Collapse or expand every category on the current page at once.
    // Smart toggle: if any category is open, collapse all; otherwise expand all.
    // Pass `collapse` (true/false) to force a direction.
    toggleAllCategoriesCollapsed(collapse) {
        const d = this.dash;
        const grid = document.getElementById('dashboard-layout');
        if (!grid) return;
        const cats = Array.from(grid.querySelectorAll('.category[data-category-id]'));
        if (cats.length === 0) return;

        const target = typeof collapse === 'boolean'
            ? collapse
            : cats.some((el) => el.getAttribute('data-collapsed') !== 'true'); // any open → collapse

        cats.forEach((el) => {
            const id = el.getAttribute('data-category-id') || '';
            const isSmart = el.getAttribute('data-smart-collection') === 'true';
            const key = isSmart ? `smart:${id}` : `${d.currentPageId}:${id}`;
            el.setAttribute('data-collapsed', target ? 'true' : 'false');
            const title = el.querySelector('.category-title');
            if (title) title.setAttribute('aria-expanded', target ? 'false' : 'true');
            d.collapsedCategories[key] = target;
        });
        d.saveCollapsedStates();
        window.nextdashTrackNav?.(target ? 'category-collapse' : 'category-expand', 'all');
    }

    initializeCategoryReorder() {
        const d = this.dash;
        this.destroyCategoryReorderInstances();

        // Label rows between the bookmarks, before the lists get their drag
        // handlers: both render paths end here.
        window.DashboardCategoryDividers?.bind?.(d);
        window.DashboardCategoryDividers?.decorate?.(d);

        if (typeof DragReorder === 'undefined') {
            return;
        }

        const categoryLists = this._getCategoryLists();
        categoryLists.forEach((listElement) => {
            if (listElement.getAttribute('data-smart-collection') === 'true') {
                return;
            }
            const categoryId = listElement.getAttribute('data-category-id') || '';
            const sortMode = d.settings?.lockLayout ? 'locked' : (window.DashboardCategorySort?.getCategorySortMode(d, { id: categoryId }) || 'order');
            if (sortMode !== 'order') {
                // Manual drag is disabled while A–Z / Recent sorting owns the order —
                // a dragged row would just be re-sorted away. Explain why instead of
                // doing nothing: hint on hover and a one-off toast on a drag attempt.
                this.attachSortLockedDragHint(listElement, sortMode);
                return;
            }

            // Back to manual order: the list is draggable again, so the hint
            // that said it was not has to go. Without this it survived on the
            // reused element -- a tooltip telling you to switch to manual order
            // while you already had, over a list that dragged perfectly well.
            if (listElement._sortLockedHintMode) {
                listElement._sortLockedHintMode = null;
                listElement._sortLockedHintText = '';
                listElement.removeAttribute('title');
            }

            const coarsePointerDrag = (() => {
                try {
                    return Number(navigator.maxTouchPoints) > 0 && window.matchMedia('(pointer: coarse)').matches;
                } catch {
                    return false;
                }
            })();
            const reorderInstance = new DragReorder({
                container: listElement,
                itemSelector: '.bookmark-link',
                // The featured card is always drawn first: dragged, it only
                // jumped back.
                fixedSelector: '.bookmark-featured',
                /* Whole row is the drag handle so a bookmark can be grabbed anywhere.
                   The row's <a> has draggable=false (see createBookmarkRow) so the
                   browser's native link-drag can't hijack the reorder. The 500 ms
                   long-press editor still works: HTML5 drag only starts once the
                   pointer moves, and any move >8 px cancels the long-press timer. */
                // On a touch screen the whole row as handle took every touch
                // as a drag: the page locked its scroll at touchstart, so a
                // swipe that began on a row could not scroll. There the grip
                // over the icon drags, the rest of the row scrolls, and a long
                // press still opens the editor.
                handleSelector: coarsePointerDrag ? '.bookmark-reorder-handle' : null,
                longPressMs: 0,
                delegateItemDragOver: true,
                onReorder: () => {
                    window.nextdashTrack?.('bookmark:reorder');
                    this.syncBookmarksFromDom();
                    // A row dragged across a label changes group: read the slots back.
                    window.DashboardCategoryDividers?.syncFromDom?.(d);
                }
            });

            d.categoryReorderInstances.push(reorderInstance);
        });
        this.ensureBookmarkDragOverRelay();
    }

    /**
     * Categories sorted A–Z / Recent can't be reordered by hand (the sort would undo
     * it). Rows there aren't draggable, so a drag looks like "nothing happens". Mark
     * the list so CSS shows a not-allowed cursor + hover tooltip, and show a single
     * toast the first time the user tries to drag a row in it.
     */
    attachSortLockedDragHint(listElement, sortMode) {
        const d = this.dash;
        if (!listElement) {
            return;
        }
        // Keyed on the mode rather than a plain "already done" flag. The
        // incremental render reuses this element, so a bare flag meant the hint
        // was written once and never again: switching A-Z to Recent left the
        // tooltip naming A-Z for the rest of the session.
        if (listElement._sortLockedHintMode === sortMode) {
            return;
        }
        const rebinding = Boolean(listElement._sortLockedHintMode);
        listElement._sortLockedHintMode = sortMode;

        const modeLabel = {
            opened: d.formatDashboardLabel('sortModeRecent', {}, 'Recent'),
            added: d.formatDashboardLabel('sortModeAdded', {}, 'Newest'),
            opens: d.formatDashboardLabel('sortModeOpens', {}, 'Most opened'),
        }[sortMode] || d.formatDashboardLabel('sortModeAZ', {}, 'A–Z');
        // 'locked' isn't a sort mode: it's the Lock layout setting, so it gets
        // its own wording instead of "Sorted by locked — switch to manual order".
        const hint = sortMode === 'locked'
            ? d.formatDashboardLabel(
                'reorderLayoutLockedHint',
                {},
                'Layout is locked — turn off Lock layout in Config → Behavior to drag bookmarks.'
            )
            : d.formatDashboardLabel(
                'reorderSortLockedHint',
                { mode: modeLabel },
                `Sorted by ${modeLabel} — switch this category to manual order to drag bookmarks.`
            );
        /*
         * A title on the list is a tooltip on every row inside it: the browser
         * walks up to the nearest ancestor that has one, so a sort-locked
         * category put this grey box over every preview card it opened. Only
         * where no card is coming, then — and the hint is not lost either way,
         * because dragging one of these rows raises it as a notification, which
         * is the moment the question is actually asked.
         */
        if (!d.preview?.cardsEnabled?.()) {
            listElement.setAttribute('title', hint);
        } else {
            listElement.removeAttribute('title');
        }

        // Read from the element rather than from this call's closure: the
        // listeners below are attached once, and a later mode change refreshes
        // the wording without rebinding them.
        listElement._sortLockedHintText = hint;

        if (rebinding) {
            return;
        }

        const showHintToast = () => {
            const now = Date.now();
            if (d._sortLockedToastAt && now - d._sortLockedToastAt < 4000) {
                return;
            }
            d._sortLockedToastAt = now;
            d.showNotification?.(listElement._sortLockedHintText || hint, 'info');
        };

        // Only a genuine drag gesture (press + move past a small threshold) gets the
        // toast — a plain click that opens the bookmark must stay silent. The rows
        // aren't draggable here, so we detect the intent from raw pointer events.
        let startX = 0;
        let startY = 0;
        let armed = false;
        listElement.addEventListener('pointerdown', (e) => {
            if (e.button !== undefined && e.button !== 0) {
                return;
            }
            if (e.target?.closest?.('.category-sort-controls, .bookmark-inline-form')) {
                return;
            }
            armed = Boolean(e.target?.closest?.('.bookmark-link.reorder-item'));
            startX = e.clientX;
            startY = e.clientY;
        });
        listElement.addEventListener('pointermove', (e) => {
            if (!armed) {
                return;
            }
            if (Math.abs(e.clientX - startX) > 8 || Math.abs(e.clientY - startY) > 8) {
                armed = false;
                showHintToast();
            }
        });
        const disarm = () => { armed = false; };
        listElement.addEventListener('pointerup', disarm);
        listElement.addEventListener('pointercancel', disarm);
        listElement.addEventListener('pointerleave', disarm);
    }

    /**
     * HTML5 dragover does not bubble from bookmark rows across category headers / column gaps.
     * Single document-level relay uses elementFromPoint so drops into other columns work.
     */

    ensureBookmarkDragOverRelay() {
        const d = this.dash;
        if (d._bookmarkDragRelayHandler) {
            return;
        }
        // Only the placeholder moves during the drag; the dragged row is pulled out
        // of layout (display:none) so inserting it never changes a column's height.
        // Moving the real row live caused a feedback loop: the height change shifted
        // the layout under a still cursor, elementFromPoint then hit a different row,
        // and the row ping-ponged between columns — the flicker. The row is dropped
        // into the placeholder's slot at dragend (commitBookmarkDragPlaceholder).
        d._bookmarkDragRelayHandler = (e) => {
            const dragged = window.__dragReorderState && window.__dragReorderState.selected;
            if (!dragged || !e.dataTransfer) {
                return;
            }
            if (!dragged.classList || !dragged.classList.contains('bookmark-link')) {
                return;
            }
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';

            if (!window.__dragReorderState.placeholder) {
                const ph = document.createElement('div');
                ph.className = 'bookmark-drop-placeholder';
                ph.setAttribute('aria-hidden', 'true');
                window.__dragReorderState.placeholder = ph;
            }
            const placeholder = window.__dragReorderState.placeholder;

            // Take the dragged row out of the flow so hit-testing is stable. Its
            // display is restored when the drop is committed.
            if (dragged.style.display !== 'none') {
                dragged.style.display = 'none';
            }

            const el = document.elementFromPoint(e.clientX, e.clientY);
            if (!el) {
                return;
            }
            const targetList = el.closest('.bookmarks-list[data-category-id]');
            if (!targetList || targetList.getAttribute('data-smart-collection') === 'true') {
                return;
            }
            const targetItem = el.closest('.bookmark-link.reorder-item');

            if (targetItem && targetItem !== dragged) {
                // Insert the placeholder before or after the hovered row depending on
                // which half of it the cursor is over.
                const rect = targetItem.getBoundingClientRect();
                const after = e.clientY > rect.top + rect.height / 2;
                const ref = after ? targetItem.nextSibling : targetItem;
                if (placeholder.parentNode !== targetItem.parentNode || placeholder.nextSibling !== ref) {
                    targetItem.parentNode.insertBefore(placeholder, ref);
                }
            } else if (!targetItem && placeholder.parentNode !== targetList) {
                // Empty area of a list: park the placeholder at the end.
                targetList.appendChild(placeholder);
            }
        };
        document.addEventListener('dragover', d._bookmarkDragRelayHandler, { capture: true, passive: false });

        // At drop, move the hidden dragged row into the placeholder's slot and show
        // it again, before reorder.js's dragend removes the placeholder and reads the
        // DOM order for the sync. Capture phase runs ahead of the row's own dragend.
        d._bookmarkDragCommitHandler = () => {
            const dragged = window.__dragReorderState && window.__dragReorderState.selected;
            const placeholder = window.__dragReorderState && window.__dragReorderState.placeholder;
            if (dragged && dragged.classList && dragged.classList.contains('bookmark-link')) {
                if (placeholder && placeholder.parentNode) {
                    placeholder.parentNode.insertBefore(dragged, placeholder);
                }
                dragged.style.display = '';
            }
        };
        document.addEventListener('dragend', d._bookmarkDragCommitHandler, { capture: true });
        document.addEventListener('drop', d._bookmarkDragCommitHandler, { capture: true });
    }


    initializeDashboardCategoryReorder() {
        const d = this.dash;
        this.destroyDashboardCategoryReorderInstances();

        // The "//" handle stays visible either way (see layout-locked in
        // dashboard.css) so it does not sit there offering a grab cursor that
        // no longer drags anything.
        document.body.classList.toggle('layout-locked', Boolean(d.settings?.lockLayout));

        // Attached under Lock layout too: the mover refuses a pick-up itself,
        // and Space on the handle says why instead of doing nothing.
        const grid = document.getElementById('dashboard-layout');
        if (!grid) return;

        // Blocks are moved by DashboardBlockMover: the page holds still and a
        // landing box shows the result, instead of DragReorder shuffling the DOM.
        d._blockMoverDetach?.();
        d._blockMoverDetach = window.DashboardBlockMover?.attach(grid) || null;
    }


    destroyCategoryReorderInstances() {
        const d = this.dash;
        if (d._bookmarkDragRelayHandler) {
            document.removeEventListener('dragover', d._bookmarkDragRelayHandler, { capture: true, passive: false });
            d._bookmarkDragRelayHandler = null;
        }
        if (d._bookmarkDragCommitHandler) {
            document.removeEventListener('dragend', d._bookmarkDragCommitHandler, { capture: true });
            document.removeEventListener('drop', d._bookmarkDragCommitHandler, { capture: true });
            d._bookmarkDragCommitHandler = null;
        }
        if (!Array.isArray(d.categoryReorderInstances)) {
            d.categoryReorderInstances = [];
            return;
        }

        d.categoryReorderInstances.forEach((instance) => {
            if (instance && typeof instance.destroy === 'function') {
                instance.destroy();
            }
        });
        d.categoryReorderInstances = [];
    }


    destroyDashboardCategoryReorderInstances() {
        const d = this.dash;
        d._blockMoverDetach?.();
        d._blockMoverDetach = null;
    }


    _getCategoryLists() {
        const d = this.dash;
        if (!d._categoryListsCache) {
            d._categoryListsCache = Array.from(document.querySelectorAll('.bookmarks-list[data-category-id]'));
        }
        return d._categoryListsCache;
    }


    syncBookmarksFromDom() {
        const d = this.dash;
        const previousBookmarks = d.bookmarks.map((bookmark) => ({ ...bookmark }));
        const nextBookmarks = [];
        const movedElements = [];
        let bookmarkCursor = 0;
        // Set when the drop moved a featured card or left it below another row.
        let cardNeedsRedraw = false;

        const categoryLists = this._getCategoryLists();
        categoryLists.forEach((listElement) => {
            if (listElement.getAttribute('data-smart-collection') === 'true') {
                return;
            }
            const categoryId = listElement.getAttribute('data-category-id') || '';
            let listBookmarks = [...listElement.querySelectorAll('.bookmark-link[data-bookmark-index]')];
            // A list shown sorted (A–Z, newest, most opened…) is drawn in that
            // order, not its own; read from the screen, a drag anywhere on the
            // page stored the sorted order over its hand-made one. Its rows keep
            // their stored order instead.
            const category = (d.categories || []).find((c) => String(c.id) === categoryId) || { id: categoryId };
            const mode = window.DashboardCategorySort?.getCategorySortMode?.(d, category) || 'order';
            if (mode !== 'order') {
                const at = (el) => parseInt(el.getAttribute('data-bookmark-index'), 10);
                listBookmarks = listBookmarks.sort((a, b) => at(a) - at(b));
            }

            listBookmarks.forEach((bookmarkElement) => {
                const oldBookmarkIndex = parseInt(bookmarkElement.getAttribute('data-bookmark-index'), 10);
                if (Number.isNaN(oldBookmarkIndex) || !previousBookmarks[oldBookmarkIndex]) {
                    return;
                }

                const bookmark = previousBookmarks[oldBookmarkIndex];
                const movedAcrossCategories = (bookmark.category || '') !== categoryId;
                const next = { ...bookmark, category: categoryId };
                if (bookmark.featured) {
                    if (movedAcrossCategories) {
                        // The card belongs to the category it was featured in;
                        // the server drops it on a move (bookmark_carry.go).
                        delete next.featured;
                        cardNeedsRedraw = true;
                    } else if (bookmarkElement !== listBookmarks[0]) {
                        // Dropped below another row: the card is drawn first
                        // whatever the order, so the screen has to catch up.
                        cardNeedsRedraw = true;
                    }
                }
                nextBookmarks.push(next);
                bookmarkElement.setAttribute('data-bookmark-index', String(bookmarkCursor));
                bookmarkElement.setAttribute('data-category-id', categoryId);
                if (movedAcrossCategories) {
                    movedElements.push(bookmarkElement);
                }
                bookmarkCursor += 1;
            });
        });

        // A category shown only on the other kind of device is not drawn: its
        // bookmarks keep their place in the list, in their own order.
        const undrawn = new Set((d.categories || [])
            .filter((c) => window.DashboardBlockVisibility?.drawn(d, c.id) === false)
            .map((c) => String(c.id)));
        if (undrawn.size) {
            nextBookmarks.push(...previousBookmarks.filter((b) => undrawn.has(String(b.category || ''))));
        }

        if (nextBookmarks.length === 0 || nextBookmarks.length !== previousBookmarks.length) {
            this.renderDashboard();
            return;
        }

        if (!d.pendingReorderSnapshot) {
            d.pendingReorderSnapshot = previousBookmarks.map((bookmark) => ({ ...bookmark }));
        }

        d.bookmarks = nextBookmarks;
        if (cardNeedsRedraw) {
            this.scheduleBookmarkOrderSave();
            this.renderDashboard({ animate: false });
            return;
        }
        movedElements.forEach((element) => {
            element.classList.add('bookmark-move-in');
            setTimeout(() => element.classList.remove('bookmark-move-in'), ANIM.BOOKMARK_MOVE_IN);
        });
        d.updateSearchComponent();
        if (d.statusMonitor) {
            d.statusMonitor.updateBookmarks(d.bookmarks);
        }
        this.scheduleBookmarkOrderSave();
    }


    /*
     * The new order, with the blocks that are not on screen kept in place.
     *
     * The DOM is the right source for what moved -- it is where the drag
     * happened -- but it is not the whole list. A category with no bookmarks in
     * it is not rendered at all under "hide empty categories", and a smart
     * collection is rendered but is not the reader's to arrange. Writing the
     * DOM order as the complete order therefore did two wrong things at once:
     * it dropped the unrendered categories to the end, and every block after
     * them shifted -- which is why a widget dropped in second place came back
     * fourth.
     *
     * So the DOM decides the order of what it holds, and everything else keeps
     * its position relative to the block it used to follow.
     */
    /**
     * The "//" of a block title, in a span of its own. The handle's text stays
     * "// "; the span is what keyboard focus tints, so the tint sits on the
     * two slashes and not on the space after them.
     */
    reorderGlyph(kind) {
        const glyph = document.createElement('span');
        glyph.className = 'category-reorder-glyph';
        if (kind === 'widget') {
            // A widget's handle is drawn over the slashes: a small panel with a
            // filled side, so a block that is not a list of links says so before
            // it is read. The slashes stay, hidden, to keep the box the same.
            glyph.classList.add('category-reorder-glyph--widget');
        }
        glyph.textContent = '//';
        return glyph;
    }

    /** The blocks as the grid currently holds them, top to bottom. */
    blockOrderFromDom() {
        const grid = document.getElementById('dashboard-layout');
        if (!grid) return [];
        // Through the shared reader: in packed columns document order runs
        // column by column, which is not the order the blocks are stored in.
        const els = this.readCategoryElementsInOrder(grid)
            // Views over bookmarks have no place of their own (see applyBlockOrder).
            .filter((el) => !el.matches?.('[data-virtual-category="true"]'));
        return els
            .map((el) => String(el.getAttribute('data-widget-id')
                || el.getAttribute('data-category-id') || ''))
            .filter(Boolean);
    }

    mergeBlockOrderFromDom(domIds) {
        const previous = Array.isArray(this.dash.blockOrder) ? this.dash.blockOrder : [];
        if (!domIds.length) return previous;

        const onScreen = new Set(domIds);
        const merged = [];
        let cursor = 0;

        previous.forEach((id) => {
            if (onScreen.has(id)) {
                // Take the next one the DOM has, which is what the drag decided.
                if (cursor < domIds.length) merged.push(domIds[cursor++]);
                return;
            }
            // Not rendered -- an empty category, say. It keeps the slot it had
            // rather than being pushed to the end.
            merged.push(id);
        });

        // Anything the DOM holds that the previous order did not know about,
        // and anything left over: appended rather than lost.
        while (cursor < domIds.length) merged.push(domIds[cursor++]);

        const seen = new Set();
        return merged.filter((id) => {
            if (!id || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }

    /** 1 or 2: wide means a two-column widget or collection, or a spread category. */
    blockWidth(id) {
        const d = this.dash;
        if (this.isCollectionId(id)) return Number(d.settings?.collectionColumns?.[String(id)]) === 2 ? 2 : 1;
        const widget = (d.widgets || []).find((w) => String(w?.id) === String(id));
        if (widget) return Number(widget.config?.columns) === 2 ? 2 : 1;
        const category = (d.categories || []).find((c) => String(c.id) === String(id)) || { id };
        return window.DashboardCategorySpan?.isCategorySpread?.(d, category) ? 2 : 1;
    }

    /*
     * Every block move ends here: a drop, a keyboard drop, Alt+arrow.
     *
     * Order first (the category list follows it, as moveFocusedCategory always
     * did), width second, one redraw, one slide, one notification with Undo.
     * The snapshot taken before is the whole undo.
     *
     * The order save is debounced and swallows its own failure (see
     * saveBlockOrder), so a failed save is not reported here; the existing
     * behaviour stays: the next load shows the old order.
     */
    async commitBlockMove({ id, order, width = null, announce = true }) {
        const d = this.dash;
        const snapshot = {
            id,
            // Whose order this is: Undo puts it back on this page or not at all.
            pageId: Number(d.currentPageId),
            order: [...(d.blockOrder?.length ? d.blockOrder : this.blockOrderFromDom())],
            categories: [...(d.categories || [])],
            width: this.blockWidth(id),
            // Which load of the page this was taken from: after a background
            // reload it is an old copy, and putting it back would undo what
            // another device changed since.
            loadId: d._pageBookmarksLoadId,
        };
        const first = this.captureBlockRects();

        d.blockOrder = this.mergeBlockOrderFromDom(order);
        const at = new Map(d.blockOrder.map((bid, i) => [String(bid), i]));
        d.categories = [...(d.categories || [])].sort(
            (a, b) => (at.get(String(a.id)) ?? Infinity) - (at.get(String(b.id)) ?? Infinity));
        this.scheduleBlockOrderSave();
        // Moving a widget leaves the category list as it was: nothing to write.
        if (d.categories.some((c, i) => c !== snapshot.categories[i])) this.scheduleCategoryOrderSave();

        let widthChanged = false;
        if (width != null && width !== snapshot.width) {
            widthChanged = await this.setBlockWidth(id, width);
        }
        // A collection's width is a settings save, which reports its own
        // failure: said here as well, the reader got two errors for one.
        if (width != null && width !== snapshot.width && !widthChanged && !this.isCollectionId(id)) {
            // The order stays; the width is back where it was. saveWidgetPatch
            // already put its local change back when the write failed.
            d.showErrorNotification?.(d.formatDashboardLabel?.('blockWidthSaveFailed', {}, 'Could not change the width.')
                || 'Could not change the width.');
        }
        this.redrawKeepingPlace(id);
        this.animateBlocksFrom(first);
        this.flashBlock(id);

        if (announce) {
            const name = this.blockName(id);
            const place = window.BlockMoveModel.describePlace(d.blockOrder, String(id), (bid) => this.blockName(bid));
            let message = place.key === 'first'
                ? d.formatDashboardLabel?.('blockMovedFirst', { name }, `Moved ${name} · first on the page`)
                : d.formatDashboardLabel?.('blockMoved', { name, after: place.name }, `Moved ${name} · after ${place.name}`);
            if (widthChanged && width === 2 && snapshot.width !== 2) {
                message += this.isCategoryBlockId(id)
                    ? ` · ${d.formatDashboardLabel?.('blockWidthSpread', {}, 'spread')}`
                    : ` · ${d.formatDashboardLabel?.('blockWidthWide', {}, '2 columns')}`;
            }
            snapshot.message = message;
            this._lastBlockMove = snapshot;
            d.showNotification?.(message, 'success', {
                actionLabel: d.formatDashboardLabel?.('undo', {}, 'Undo') || 'Undo',
                onAction: () => void this.restoreBlockMove(snapshot),
                duration: 6000,
            });
        }
        return true;
    }

    async setBlockWidth(id, width) {
        if (this.isCollectionId(id)) return this.setCollectionWidth(id, width);
        if (this.isWidgetId(id)) {
            return this.saveWidgetPatch(id, { config: { columns: width === 2 ? 2 : undefined } });
        }
        window.DashboardCategorySpan?.setCategorySpread?.(this.dash, id, width === 2);
        return true;
    }

    async restoreBlockMove(snapshot) {
        const d = this.dash;
        if (!snapshot) return;
        // The snapshot is that page's order and categories; written here it
        // would replace this page's with them. Leaving the page drops the
        // Undo (forgetBlockMoveOnLeave), so this is the backstop.
        if (Number(snapshot.pageId) !== Number(d.currentPageId)) {
            if (this._lastBlockMove === snapshot) this._lastBlockMove = null;
            return;
        }
        if (snapshot.loadId !== d._pageBookmarksLoadId) {
            if (this._lastBlockMove === snapshot) this._lastBlockMove = null;
            d.showNotification?.(d.formatDashboardLabel?.('blockMoveUndoStale', {},
                'The page was reloaded since; nothing was put back.')
                || 'The page was reloaded since; nothing was put back.', 'info');
            return;
        }
        const first = this.captureBlockRects();
        d.blockOrder = [...snapshot.order];
        d.categories = [...snapshot.categories];
        this.scheduleBlockOrderSave();
        this.scheduleCategoryOrderSave();
        if (this.blockWidth(snapshot.id) !== snapshot.width) await this.setBlockWidth(snapshot.id, snapshot.width);
        this._lastBlockMove = null;
        this.redrawKeepingPlace(snapshot.id);
        this.animateBlocksFrom(first);
    }

    /*
     * Going to another page ends the Undo of a move on this one: its notice
     * goes, and Cmd/Ctrl+Z no longer reaches it. A move to another page keeps
     * its Undo -- that one is put back through the server from any page.
     */
    forgetBlockMoveOnLeave(targetPageId) {
        const snapshot = this._lastBlockMove;
        if (!snapshot || snapshot.restore || Number(snapshot.pageId) === Number(targetPageId)) return;
        this._lastBlockMove = null;
        const host = document.querySelector('#app-notification.show.has-action');
        if (host && host.querySelector('.app-notification-text')?.textContent === snapshot.message) {
            window.AppNotification?.hide?.();
        }
    }

    /*
     * To another page: a category, a widget or a collection, through the one
     * path in dashboard-block-page-move.js. Lands last there, with an Undo
     * notice (and Cmd/Ctrl+Z while it is up) like a move on the page.
     */
    async moveBlockToPage(options) {
        return window.DashboardBlockPageMove?.move?.(this, options) ?? false;
    }

    isWidgetId(id) {
        return (this.dash.widgets || []).some((w) => String(w?.id) === String(id));
    }

    /** A collection's block id: built-in, the reader's own, or one per tag. */
    isCollectionId(id) {
        return /^(__smart_|custom:|tag:)/.test(String(id ?? ''));
    }

    /** A category, whose wide is "spread" rather than two columns. */
    isCategoryBlockId(id) {
        return !this.isCollectionId(id) && !this.isWidgetId(id);
    }

    /*
     * One width per collection, whatever page it is on: the reader made it
     * wide, not this page. Off is the absence of an entry, as for spread.
     */
    async setCollectionWidth(id, width) {
        const d = this.dash;
        const key = String(id);
        const previous = { ...(d.settings.collectionColumns || {}) };
        const next = { ...previous };
        if (width === 2) next[key] = 2; else delete next[key];
        d.settings.collectionColumns = next;
        // saveSettings reports its own failure and answers false.
        if (await d.saveSettings?.() === false) {
            d.settings.collectionColumns = previous;
            return false;
        }
        return true;
    }

    blockName(id) {
        const d = this.dash;
        if (this.isCollectionId(id)) {
            // Its name is built per render (counts, translated titles), so the
            // header holds the one the reader sees -- less the count a built-in
            // one carries, which is not part of its name ("Moved Stale", not
            // "Moved Stale (12)").
            const nameEl = document.querySelector(`#dashboard-layout .category[data-category-id="${CSS.escape(String(id))}"] .category-title-name`);
            const shown = nameEl?.title || nameEl?.textContent?.trim() || String(id);
            return String(id).startsWith('__smart_') ? shown.replace(/\s*\(\d+\)$/, '') : shown;
        }
        const widget = (d.widgets || []).find((w) => String(w?.id) === String(id));
        if (widget) return widget.title || String(widget.type || id);
        const category = (d.categories || []).find((c) => String(c.id) === String(id));
        return category?.name || String(id);
    }

    /** Every block in the grid, keyed by id. */
    gridBlocks() {
        const map = new Map();
        document.querySelectorAll('#dashboard-layout .category[data-category-id], #dashboard-layout .dashboard-widget[data-widget-id]')
            .forEach((el) => {
                const bid = String(el.getAttribute('data-widget-id') || el.getAttribute('data-category-id') || '');
                if (bid && !map.has(bid)) map.set(bid, el);
            });
        return map;
    }

    captureBlockRects() {
        const rects = new Map();
        this.gridBlocks().forEach((el, bid) => rects.set(bid, el.getBoundingClientRect()));
        return rects;
    }

    /* FLIP: each block starts where it was and slides to where it is. */
    animateBlocksFrom(first) {
        if (!first?.size || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        this.gridBlocks().forEach((el, bid) => {
            const was = first.get(bid);
            if (!was) return;
            const now = el.getBoundingClientRect();
            const dx = was.left - now.left;
            const dy = was.top - now.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
                { duration: 200, easing: 'cubic-bezier(.2,.7,.2,1)' });
        });
    }

    flashBlock(id) {
        const el = this.gridBlocks().get(String(id));
        if (!el) return;
        el.classList.add('is-move-landed');
        setTimeout(() => el.classList.remove('is-move-landed'), 1200);
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > window.innerHeight) {
            el.scrollIntoView({ block: 'nearest', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
    }

    /*
     * Persist the block order, debounced like the category order beside it.     *
     * Its own timer rather than riding along with the category save: the two
     * write different files' worth of state through different routes, and a
     * failure in one should not swallow the other.
     */
    scheduleBlockOrderSave() {
        const d = this.dash;
        if (d._pendingBlockOrderSave) clearTimeout(d._pendingBlockOrderSave);
        // The page and the order as they are now. Read when the timer fired,
        // a page switch inside the second wrote the new page's order to itself
        // and the drag was lost -- and nothing flushed it on a switch or on
        // closing the tab.
        // Not an order that is another page's: see blocksBelongElsewhere.
        if (this.blocksBelongElsewhere()) return;
        d._pendingBlockOrder = { pageId: Number(d.currentPageId), order: [...(d.blockOrder || [])] };
        d._pendingBlockOrderSave = setTimeout(() => {
            void this.flushPendingBlockOrderSave();
        }, 1000);
    }

    /** Write a block order still waiting out its debounce, now. */
    async flushPendingBlockOrderSave() {
        const d = this.dash;
        if (d._pendingBlockOrderSave) {
            clearTimeout(d._pendingBlockOrderSave);
            d._pendingBlockOrderSave = null;
        }
        const pending = d._pendingBlockOrder;
        d._pendingBlockOrder = null;
        if (pending) await this.saveBlockOrder(pending.pageId, pending.order);
    }

    /** True when the widgets on screen were loaded for another page. */
    blocksBelongElsewhere() {
        const d = this.dash;
        return d._blocksPageId != null && Number(d._blocksPageId) !== Number(d.currentPageId);
    }

    /** A copy of the widget with the patch applied. */
    patchedWidget(widget, patch) {
        const next = { ...widget };
        if ('title' in patch) next.title = String(patch.title ?? '');
        if ('visibleOn' in patch) {
            if (patch.visibleOn === 'desktop' || patch.visibleOn === 'mobile') next.visibleOn = patch.visibleOn;
            else delete next.visibleOn;
        }
        if ('everywhere' in patch) {
            // Off and on again starts the skip list over.
            // False is sent, not left out: the server keeps the setting of a save that omits it.
            next.everywhere = patch.everywhere === true;
            delete next.everywhereSkip;
        }
        if (patch.config) {
            const config = { ...(widget.config || {}), ...patch.config };
            // undefined means "back to the default", and the default is the key
            // being absent -- the same thing the config panel writes.
            Object.keys(patch.config).forEach((key) => {
                if (patch.config[key] === undefined) delete config[key];
            });
            next.config = config;
        }
        return next;
    }

    /*
     * One widget changed on the dashboard: write it, and keep config in step.
     *
     * The dashboard can now rename a widget, set its width and close it from
     * the header, which used to be three trips through Config -> Widgets. All
     * three land here so there is one place that knows how a widget is written
     * from the grid.
     *
     * Only `widgets` goes on the wire, the way saveBlockOrder sends only
     * `order`: the handler keeps whichever half it is not given, so a drag
     * whose debounce is still running is not undone by this write and vice
     * versa.
     *
     * Returns false when nothing was saved, with the change already rolled back
     * -- a caller that has drawn the new state optimistically has to put the old
     * one back, and every one of them does.
     */
    async saveWidgetPatch(widgetId, patch) {
        const d = this.dash;
        const pageId = Number(d.currentPageId);
        const widgets = Array.isArray(d.widgets) ? d.widgets : [];
        const index = widgets.findIndex((w) => String(w?.id) === String(widgetId));
        if (!Number.isFinite(pageId) || index < 0) return false;
        // The list is another page's (this page's blocks did not load): sent
        // here it would replace this page's widgets with it.
        if (this.blocksBelongElsewhere()) {
            d.showErrorNotification?.(d.formatDashboardLabel?.('widgetsNotLoaded', {},
                'This page\'s widgets did not load; reload the page to change them.')
                || 'This page\'s widgets did not load; reload the page to change them.');
            return false;
        }

        // Shown at once; the stored list replaces it when the write has answered.
        const before = widgets[index];
        widgets[index] = this.patchedWidget(before, patch);
        d.widgets = widgets;
        this.markWidgetDrawn(widgets[index]);

        const job = { pageId, id: String(widgetId), patch, before };
        if (!this._widgetSaves) this._widgetSaves = [];
        this._widgetSaves.push(job);
        // One at a time: two made from the same read would refuse each other.
        const run = (this._widgetSaveChain || Promise.resolve()).then(() => this.writeWidgetPatch(job));
        this._widgetSaveChain = run.catch(() => {});
        return run;
    }

    /*
     * The page's widgets are read fresh and only the changed one is patched
     * into them. The copy on screen can be old -- another device added a widget,
     * or a widget on every page was edited elsewhere -- and written back whole
     * it undid that. The revision refuses the write if the list changed between
     * the read and the save; then it is read once more.
     */
    async writeWidgetPatch(job) {
        const d = this.dash;
        const { pageId, id, patch } = job;
        let stored = null;
        let before = null;
        let next = null;
        try {
            const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            for (let attempt = 0; attempt < 2; attempt += 1) {
                const read = await fetcher(`/api/pages/${pageId}/blocks`, { cache: 'no-store', fresh: true });
                if (!read.ok) throw new Error(`HTTP ${read.status}`);
                const widgets = (await read.json()).widgets || [];
                const index = widgets.findIndex((w) => String(w?.id) === id);
                if (index < 0) {
                    // Removed elsewhere: saving it would bring it back.
                    stored = widgets;
                    throw new Error('gone');
                }
                before = widgets[index];
                next = this.patchedWidget(before, patch);
                widgets[index] = next;
                const headers = { 'Content-Type': 'application/json' };
                if (typeof nextDashWriteHeaders === 'function') Object.assign(headers, nextDashWriteHeaders());
                const rev = read.headers?.get?.('X-NextDash-Layout-Rev');
                if (rev) headers['X-NextDash-Layout-Rev'] = rev;
                const res = await fetcher(`/api/pages/${pageId}/blocks`, {
                    method: 'PUT', headers, body: JSON.stringify({ widgets }),
                });
                if (res.status === 409 && attempt === 0) continue;
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const answer = await res.json().catch(() => null);
                stored = Array.isArray(answer?.widgets) ? answer.widgets : widgets;
                break;
            }
        } catch (_error) {
            this._widgetSaves = this._widgetSaves.filter((j) => j !== job);
            // The changes still waiting were made on top of this one: what
            // they go back to when they fail too must not hold it.
            this._widgetSaves.filter((j) => j.pageId === pageId && j.id === id)
                .reduce((base, j) => {
                    j.before = base;
                    return this.patchedWidget(base, j.patch);
                }, job.before);
            this.takeStoredWidgets(pageId, stored
                || (d.widgets || []).map((w) => (String(w?.id) === id ? job.before : w)));
            d.showErrorNotification?.(d.formatDashboardLabel?.('widgetSaveFailed', {},
                'Could not save the widget.') || 'Could not save the widget.');
            return false;
        }

        this._widgetSaves = this._widgetSaves.filter((j) => j !== job);
        this.takeStoredWidgets(pageId, stored);
        // Not when another device had changed this widget too: that part is
        // stored and not on screen, and the next refresh has to draw it.
        if (this.onSamePage(pageId) && this.widgetSignature(before) === this.widgetSignature(job.before)) {
            this.markWidgetDrawn((d.widgets || []).find((w) => String(w?.id) === id));
        }
        // blockOrder belongs to whichever page is loaded now, and writing it
        // under this page's id would cache an order from elsewhere.
        if (this.onSamePage(pageId)) {
            d.data?.updatePageDataCache?.(pageId, { blocks: { widgets: d.widgets, order: d.blockOrder || [] } });
        } else {
            d.data?.invalidatePageDataCache?.(pageId);
        }
        // A widget on every page is written to the other pages by the server, so
        // what those pages hold in the cache is out of date now.
        if (next.everywhere || before.everywhere) {
            [...(d._pageDataCache?.keys() || [])].filter((pid) => Number(pid) !== pageId)
                .forEach((pid) => d.data?.invalidatePageDataCache?.(pid));
        }
        this.forgetWidgetConfigCache();
        return true;
    }

    /*
     * What a widget's block was drawn from. The incremental render patches
     * bookmark rows only, so it compares this to see that a widget was changed
     * on another device and leaves that to a full render.
     */
    markWidgetDrawn(widget, block = null) {
        if (!widget) return;
        const own = (id) => document.querySelector(
            `#dashboard-layout .dashboard-widget[data-widget-id="${CSS.escape(String(id))}"]`);
        const el = block || own(widget.id);
        if (el) {
            el._widgetDrawn = this.widgetSignature(widget);
            return;
        }
        // In a stack's tab: the stack's block is what is compared.
        const stack = (this.dash.widgets || []).find((w) => w?.type === 'stack'
            && (w.config?.members || []).some((id) => String(id) === String(widget.id)));
        const holder = stack && own(stack.id);
        if (holder) holder._widgetDrawn = this.widgetSignature(stack);
    }

    /**
     * A widget as one string to compare. Without the fields the page keeps on
     * it while it runs (_stackTimers), and without those the server leaves out
     * of a read without the write token (withheldWidgetKeys in Go): a save
     * brings them in and the next page load does not. A stack counts the
     * widgets in its tabs, which have no block of their own.
     */
    widgetSignature(widget) {
        const all = this.dash.widgets || [];
        const members = widget?.type === 'stack' && Array.isArray(widget.config?.members)
            ? widget.config.members.map((id) => all.find((w) => String(w?.id) === String(id)) || null) : [];
        return JSON.stringify([widget, ...members].map((w) => {
            if (!w?.config) return w;
            const config = { ...w.config };
            ['server', 'credentialId', 'feedUrls', 'userId', 'requestedBy', 'entities', 'systems', 'system',
                'libraries', 'albumId', 'personId'].forEach((key) => delete config[key]);
            if (w.type === 'custom') delete config.url;
            return { ...w, config };
        }), (key, value) => {
            if (key.startsWith('_')) return undefined;
            // Sorted: a patch puts a new key last, the server gives it its place.
            return value && typeof value === 'object' && !Array.isArray(value)
                ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]])) : value;
        });
    }

    /*
     * Make the list on screen the one that is stored, with the changes still
     * waiting their turn on top. Not when another page is loaded now: d.widgets
     * is then that page's.
     */
    takeStoredWidgets(pageId, widgets) {
        const d = this.dash;
        if (!this.onSamePage(pageId) || this.blocksBelongElsewhere()) return;
        d.widgets = widgets.map((widget) => (this._widgetSaves || [])
            .filter((j) => j.pageId === pageId && j.id === String(widget?.id))
            .reduce((w, j) => this.patchedWidget(w, j.patch), widget));
    }

    /*
     * Redraw the grid without moving the page under the reader.
     *
     * A widget changing width or leaving the page reflows every block after it,
     * so the draw has to be a full one -- and a full draw starts at the top of
     * the document with a scroll position of zero. The reader was looking at a
     * widget halfway down; putting the scroll back is what makes the change
     * happen where they are looking instead of sending them back up to find it.
     *
     * Focus is restored too, so Shift+W twice in a row acts on the same header
     * rather than on nothing the second time. Written by hand rather than
     * through scrollIntoView: the reader's offset is the thing to preserve, not
     * the block's position in the viewport.
     */
    redrawKeepingPlace(blockId, { forceFull = true } = {}) {
        const d = this.dash;
        const selector = blockId
            ? `#dashboard-layout .category[data-category-id="${CSS.escape(String(blockId))}"]`
            : null;
        const before = selector ? document.querySelector(selector) : null;
        const hadFocus = before ? document.activeElement?.closest?.(selector) != null : false;
        // The title or its //: a move dropped with the keyboard leaves the focus
        // on the handle, and putting it back on the title instead took the next
        // Space away from the block it had just placed.
        const focusTarget = document.activeElement?.matches?.('.category-reorder-handle')
            ? '.category-title .category-reorder-handle'
            : '.category-title';
        const scrollY = window.scrollY || 0;
        // Where the block sat in the viewport, which is the thing to keep. The
        // absolute offset alone is not enough: the blocks after this one reflow,
        // so the same offset can put a different part of the page under the
        // reader's eyes.
        const anchorTop = before ? before.getBoundingClientRect().top : null;

        d.renderDashboard?.({ animate: false, forceFull });

        // Returns whether it had to move anything, which is what tells the
        // caller the layout is still settling.
        const settle = () => {
            const el = selector ? document.querySelector(selector) : null;
            let moved = false;
            if (el && anchorTop !== null) {
                const drift = el.getBoundingClientRect().top - anchorTop;
                if (Math.abs(drift) > 1) {
                    window.scrollBy({ top: drift, behavior: 'instant' });
                    moved = true;
                }
            } else if (Math.abs((window.scrollY || 0) - scrollY) > 1) {
                // The block is gone -- it was just closed -- so the offset is
                // all there is to go on.
                window.scrollTo({ top: scrollY, behavior: 'instant' });
                moved = true;
            }
            if (hadFocus) {
                el?.querySelector(focusTarget)?.focus({ preventScroll: true });
            }
            return moved;
        };

        /*
         * Once now, then every frame until the page stops moving.
         *
         * The grid is masonry and packed mode positions its blocks inside a
         * requestAnimationFrame, so right after the draw the document is a
         * different height than it will be a frame or two later -- and a browser
         * clamps the scroll to whatever fits in the meantime. Correcting only
         * once writes a position the page is about to outgrow, which is the jump
         * the reader sees. So the correction repeats while it still finds drift,
         * and stops as soon as it does not.
         *
         * Bounded, because a layout that never settles must not turn into a
         * scroll that never stops. In the test fixture the first pass is enough
         * on both the plain grid and in packed mode; the loop is here for the
         * pages where it is not, and costs a single measurement when it is.
         */
        settle();
        let attempts = 0;
        const again = () => {
            if (attempts >= 6 || !settle()) return;
            attempts += 1;
            requestAnimationFrame(again);
        };
        requestAnimationFrame(again);
    }

    /** Whether the dashboard still shows the page a write started on. */
    onSamePage(pageId) {
        return Number(this.dash.currentPageId) === Number(pageId);
    }

    /*
     * Drop what Config -> Widgets is holding, so it reloads.
     *
     * That panel skips its fetch while `_widgetLoadedFor` still names the page
     * it has -- which is what makes it fast, and what would otherwise show the
     * reader the rows as they were before this change. Opening config is the
     * moment the answer has to be right, and it cannot know a write happened
     * here.
     */
    forgetWidgetConfigCache() {
        const config = this.dash.config?.instance || this.dash.config;
        if (!config) return;
        config._widgetBlocks = null;
        config._widgetLoadedFor = null;
    }

    /*
     * The Structure table's category lists are one read of every page; a
     * category moved to another page from here changes two of them behind
     * its back, and a later rename there would post the stale list.
     */
    forgetStructureCategoryLists() {
        this.dash.config?.instance?.forgetCategoryLists?.();
    }

    async saveBlockOrder(pageId, order) {
        if (!Number.isFinite(pageId) || !Array.isArray(order) || order.length === 0) return;
        try {
            const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const headers = { 'Content-Type': 'application/json' };
            if (typeof nextDashWriteHeaders === 'function') Object.assign(headers, nextDashWriteHeaders());
            // Only the order: the widgets themselves did not change, and sending
            // a stale copy of them would undo an edit made while this was
            // waiting out its debounce.
            const res = await fetcher(`/api/pages/${pageId}/blocks`, {
                method: 'PUT', headers, body: JSON.stringify({ order }),
            });
            // The copy kept for coming back to this page would draw the old
            // order, and the next move would save it. A refused save leaves it.
            if (res?.ok) {
                const d = this.dash;
                if (this.onSamePage(pageId) && !this.blocksBelongElsewhere()) {
                    d.data?.updatePageDataCache?.(pageId, { blocks: { widgets: d.widgets || [], order } });
                } else {
                    d.data?.invalidatePageDataCache?.(pageId);
                }
            }
        } catch {
            // The order on screen is what the reader arranged; a failed save
            // means the next load reverts it, which is visible and recoverable.
            // Interrupting a drag with an error is not.
        }
    }


    scheduleCategoryOrderSave() {
        const d = this.dash;
        if (d._pendingCategorySave) clearTimeout(d._pendingCategorySave);
        d._pendingCategorySave = setTimeout(() => {
            d._pendingCategorySave = null;
            const pageId = Number(d.currentPageId);
            const payload = (d.categories || []).map((category) => ({ ...category }));
            void this.saveCategoryOrder({ pageId, payload });
        }, 1000);
    }


    async saveCategoryOrder(options = {}) {
        const d = this.dash;
        const pageId = Number(options.pageId ?? d.currentPageId);
        if (!Number.isFinite(pageId)) {
            return;
        }

        const sourceCategories = Array.isArray(options.payload) ? options.payload : d.categories;
        const payload = (sourceCategories || []).map((category) => ({ ...DashboardData.storedCategory(category), originalId: category.id }));

        if (payload.length === 0 && Array.isArray(d.bookmarks)) {
            const bookmarksStillReferenceCategories = d.bookmarks.some(
                (bookmark) => String(bookmark?.category || '').trim() !== ''
            );
            if (bookmarksStillReferenceCategories) {
                return;
            }
        }

        const saveTask = (async () => {
            try {
                const res = await dashFetch(`/api/categories?page=${pageId}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    pageRev: true
                });
                if (res.status === 409) {
                    const refusal = await res.clone().json().catch(() => null);
                    if (refusal?.error === 'stale_page') {
                        // Its own sentence: the page has been loaded again,
                        // and "Please try again" is added below.
                        const stale = new Error(d.persistence?.pageChangedElsewhereMessage?.() || 'This page was changed somewhere else.');
                        stale.pageStale = true;
                        throw stale;
                    }
                }
                if (!res.ok) throw new Error('Save failed');
                d.data?.updatePageDataCache?.(pageId, { categories: payload });
            } catch (err) {
                d.showErrorNotification(err.pageStale
                    ? err.message
                    : `${err.message || 'Failed to save category order.'} Please try again.`);
                throw err;
            }
        })();

        d._categoryOrderSaveInFlight = saveTask;
        // False on a failed save, so a caller can put its change back; the
        // error was swallowed and the try/catch rollbacks around it never ran.
        try {
            await saveTask;
            return true;
        } catch (_err) {
            // Notification shown in saveTask.
            return false;
        } finally {
            if (d._categoryOrderSaveInFlight === saveTask) {
                d._categoryOrderSaveInFlight = null;
            }
        }
    }


    _attachCategoryTitleLongPress(titleEl, nameSpan, category) {
        this._attachBlockTitleLongPress(titleEl, () => this._startCategoryRename(titleEl, nameSpan, category));
    }

    /*
     * Hold the header to rename it, for a category and for a widget alike.
     *
     * The gesture is the whole of what is shared -- the timer, the movement
     * slop, the parts of the header that must not arm it, and the one-shot
     * click blocker that stops the press from also folding the block. What is
     * renamed is the caller's business.
     */
    _attachBlockTitleLongPress(titleEl, startRename) {
        const longMs = window.DashboardInlineEditLoader?.ROW_LONG_PRESS_MS
            ?? window.DashboardInlineEdit?.ROW_LONG_PRESS_MS ?? 500;
        const slop = 8;
        let timer = null;
        let startX = 0;
        let startY = 0;
        let activePointerId = null;

        const clearTimer = () => {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            titleEl.classList.remove('category-title-longpress-armed');
            activePointerId = null;
        };

        const isExcludedTarget = (target) => Boolean(
            target?.closest?.('.category-sort-controls, .smart-collection-why-btn, .category-rename-input, .category-reorder-handle')
        );

        const onPointerDown = (e) => {
            if (e.button !== undefined && e.button !== 0) {
                return;
            }
            if (isExcludedTarget(e.target)) {
                return;
            }
            if (titleEl.classList.contains('category-title--renaming')) {
                return;
            }
            clearTimer();
            startX = e.clientX;
            startY = e.clientY;
            activePointerId = e.pointerId;
            titleEl.classList.add('category-title-longpress-armed');
            timer = setTimeout(() => {
                timer = null;
                titleEl.classList.remove('category-title-longpress-armed');
                activePointerId = null;
                if (titleEl.classList.contains('category-title--renaming')) {
                    return;
                }
                startRename();
                const blockClick = (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                };
                titleEl.addEventListener('click', blockClick, { capture: true, once: true });
            }, longMs);
        };

        const onPointerMove = (e) => {
            if (activePointerId !== null && e.pointerId !== activePointerId) {
                return;
            }
            if (!timer) {
                return;
            }
            const dx = Math.abs(e.clientX - startX);
            const dy = Math.abs(e.clientY - startY);
            if (dx > slop || dy > slop) {
                clearTimer();
            }
        };

        const onPointerEnd = (e) => {
            if (activePointerId !== null && e.pointerId !== activePointerId) {
                return;
            }
            clearTimer();
        };

        titleEl.addEventListener('pointerdown', onPointerDown);
        titleEl.addEventListener('pointermove', onPointerMove);
        titleEl.addEventListener('pointerup', onPointerEnd);
        titleEl.addEventListener('pointerleave', onPointerEnd);
        titleEl.addEventListener('pointercancel', onPointerEnd);
        titleEl.addEventListener('lostpointercapture', onPointerEnd);
    }


    _startCategoryRename(titleEl, nameSpan, category) {
        const d = this.dash;
        // Uncategorized and orphan headers are synthesized views, not stored
        // categories (see the category-menu's identical guard) — renaming one
        // would fabricate a real category from a virtual one.
        if (category?.isVirtualCategory) return;
        const previousName = category.name;

        this._startBlockRename(titleEl, nameSpan, {
            value: category.name,
            ariaKey: 'renameCategoryAria',
            ariaFallback: 'Rename category',
            // A category has to be called something: an empty name would leave a
            // header with nothing in it and a category nothing can name.
            allowEmpty: false,
            onCommit: async (newName) => {
                category.name = newName;
                // The header keeps the object it was drawn with, and a reload of
                // the same page replaces d.categories with new ones while the
                // incremental render keeps the header: renamed there, the save
                // sent the old name. The stored one is found by id.
                const stored = d.categories.find((c) => String(c.id) === String(category.id));
                if (stored) {
                    stored.name = newName;
                } else {
                    // Orphan categories (bookmarks referencing a non-existent category ID) are not
                    // in d.categories, so the save would skip them. Add the category first.
                    d.categories.push({ id: category.id, name: newName });
                }
                if ((await this.saveCategoryOrder()) === false) {
                    // The header showed the new name over a save that failed.
                    category.name = previousName;
                    if (stored) {
                        stored.name = previousName;
                    } else {
                        d.categories = d.categories.filter((c) => String(c.id) !== String(category.id));
                    }
                    d.renderDashboard?.({ animate: false });
                }
            },
        });
    }

    /*
     * The inline rename on a block header, whatever kind of block it is.
     *
     * One editor rather than two: a category and a widget both put an input
     * where their name is, both commit on Enter and on blur, both put the old
     * text back on Escape, and both have to re-fit the title afterwards. What
     * differs is what the name is saved to, and whether an empty one is a name
     * at all -- a widget with no title falls back to its type, which is what the
     * placeholder in Config -> Widgets has always said.
     */
    _startBlockRename(titleEl, nameSpan, {
        value, ariaKey, ariaFallback, allowEmpty = false, displayFor = (name) => name, onCommit,
    }) {
        const d = this.dash;
        if (titleEl.querySelector('.category-rename-input')) return;

        const originalName = String(value ?? '');
        titleEl.classList.add('category-title--renaming');

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'category-rename-input';
        input.value = originalName;
        input.setAttribute('aria-label', d.formatDashboardLabel(ariaKey, {}, ariaFallback));
        nameSpan.replaceWith(input);
        input.focus();
        input.select();

        let done = false;

        const commit = async () => {
            if (done) return;
            done = true;
            titleEl.classList.remove('category-title--renaming');
            const newName = input.value.trim();
            input.replaceWith(nameSpan);
            const unchanged = newName === originalName || (!newName && !allowEmpty);
            if (unchanged) {
                window.DashboardTitleIcons.set(nameSpan, displayFor(originalName), d);
                window.DashboardCategoryTitleFit?.fitCategoryTitle?.(titleEl);
                return;
            }
            // On screen before the write: the header is what the reader just
            // typed into, and a name that only appears once the server has
            // answered reads as a rename that did not take.
            window.DashboardTitleIcons.set(nameSpan, displayFor(newName), d);
            await onCommit(newName);
            window.DashboardCategoryTitleFit?.fitCategoryTitle?.(titleEl);
        };

        const cancel = () => {
            if (done) return;
            done = true;
            titleEl.classList.remove('category-title--renaming');
            input.replaceWith(nameSpan);
            window.DashboardTitleIcons.set(nameSpan, displayFor(originalName), d);
            window.DashboardCategoryTitleFit?.fitCategoryTitle?.(titleEl);
        };

        input.addEventListener('keydown', (e) => {
            // Enter and Escape belong to the input method while it is composing.
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        });
        input.addEventListener('blur', commit);
    }


    scheduleBookmarkOrderSave(options = {}) {
        const d = this.dash;
        if (d.pendingReorderSave) {
            clearTimeout(d.pendingReorderSave);
            d.pendingReorderSave = null;
        }

        const successMessage = typeof options.successMessage === 'string' && options.successMessage.trim()
            ? options.successMessage.trim()
            : d.formatDashboardLabel('bookmarkOrderSaved', {}, 'Bookmark order saved.');

        d.pendingReorderSave = setTimeout(() => {
            d.pendingReorderSave = null;
            void d.saveBookmarkOrder({
                successMessage,
                showReorderSavedToast: true
            });
        }, 1000);
    }


    async flushPendingBookmarkSave(options = {}) {
        const d = this.dash;
        if (d.pendingReorderSave) {
            clearTimeout(d.pendingReorderSave);
            d.pendingReorderSave = null;
        }
        if (d.pendingReorderSnapshot) {
            await d.saveBookmarkOrder({
                successMessage: options.successMessage,
                showReorderSavedToast: options.showReorderSavedToast ?? false
            });
            return;
        }
        if (d._bookmarkOrderSaveInFlight) {
            // A failed save has said so itself; the page being opened still opens.
            await Promise.resolve(d._bookmarkOrderSaveInFlight).catch(() => {});
        }
    }


    async flushPendingCategorySave() {
        const d = this.dash;
        if (d._pendingCategorySave) {
            clearTimeout(d._pendingCategorySave);
            d._pendingCategorySave = null;
            const pageId = Number(d.currentPageId);
            const payload = (d.categories || []).map((category) => ({ ...category }));
            await this.saveCategoryOrder({ pageId, payload });
            return;
        }
        if (d._categoryOrderSaveInFlight) {
            await Promise.resolve(d._categoryOrderSaveInFlight).catch(() => {});
        }
    }


    undoPendingReorder() {
        const d = this.dash;
        if (!d.pendingReorderSnapshot) {
            return;
        }

        if (d.pendingReorderSave) {
            clearTimeout(d.pendingReorderSave);
            d.pendingReorderSave = null;
        }

        d.bookmarks = [...d.pendingReorderSnapshot];
        d.pendingReorderSnapshot = null;
        this.renderDashboard();
        // The save of the order taken back is out already: the old one follows it.
        if (d._bookmarkOrderSaveInFlight) {
            void d.saveBookmarkOrder({ pageId: d.currentPageId, payload: d.bookmarks });
        }
    }


    // Page+category-scoped key for remembering which capped categories the user
    // expanded, mirroring how collapsedCategories keys are scoped.
    _overflowKey(category) {
        const d = this.dash;
        return `${d.currentPageId}:${category.id ?? ''}`;
    }

    _loadExpandedOverflow() {
        const d = this.dash;
        if (d._expandedOverflowCategories) return d._expandedOverflowCategories;
        let parsed = {};
        try {
            const raw = localStorage.getItem('expandedOverflowCategories');
            if (raw) parsed = JSON.parse(raw) || {};
        } catch { parsed = {}; }
        d._expandedOverflowCategories = (parsed && typeof parsed === 'object') ? parsed : {};
        return d._expandedOverflowCategories;
    }

    _saveExpandedOverflow() {
        const d = this.dash;
        try {
            localStorage.setItem('expandedOverflowCategories', JSON.stringify(d._expandedOverflowCategories || {}));
        } catch {
            // localStorage unavailable — state kept in memory only
        }
    }

    /**
     * Drops remembered expand/collapse state for pages that no longer exist.
     *
     * Both stores are keyed "pageId:categoryId" and nothing ever removed an
     * entry, so every deleted page left its rows behind for good. Only page ids
     * are checked, never category ids: the categories of other pages are not
     * loaded here, and pruning on that would throw away live state.
     *
     * Runs once per session — this is housekeeping, not a hot path.
     */
    pruneStaleCategoryViewState() {
        const d = this.dash;
        if (d._prunedCategoryViewState) return;
        const pages = Array.isArray(d.pages) ? d.pages : [];
        if (!pages.length) return;
        d._prunedCategoryViewState = true;

        const known = new Set(pages.map((p) => String(p.id)));
        const isStale = (key) => {
            const sep = String(key).indexOf(':');
            if (sep < 0) return false; // legacy un-scoped key — leave alone
            return !known.has(String(key).slice(0, sep));
        };

        const overflow = this._loadExpandedOverflow();
        let overflowChanged = false;
        Object.keys(overflow).forEach((key) => {
            if (isStale(key)) { delete overflow[key]; overflowChanged = true; }
        });
        if (overflowChanged) this._saveExpandedOverflow();

        const collapsed = d.collapsedCategories;
        if (collapsed && typeof collapsed === 'object') {
            let collapsedChanged = false;
            Object.keys(collapsed).forEach((key) => {
                if (isStale(key)) { delete collapsed[key]; collapsedChanged = true; }
            });
            if (collapsedChanged) {
                try {
                    localStorage.setItem('collapsedCategories', JSON.stringify(collapsed));
                } catch {
                    // localStorage unavailable — in-memory prune still applies
                }
            }
        }
    }

    /**
     * Cap a category's bookmark list at settings.categoryItemLimit, hiding the
     * overflow rows behind a "show more / show less" toggle. Idempotent: safe to
     * call repeatedly on the same list (the incremental render path re-runs it
     * after patching rows), because it clears any prior marks/button first.
     */
    applyCategoryItemLimit(bookmarksList, category) {
        const d = this.dash;
        if (!bookmarksList) return;

        // Clear previous state so re-runs start clean.
        bookmarksList.querySelectorAll('.bookmark-link.is-overflow-hidden').forEach((row) => {
            row.classList.remove('is-overflow-hidden');
        });
        const existingBtn = bookmarksList.parentElement?.querySelector(':scope > .category-show-more');
        if (existingBtn) existingBtn.remove();
        const staleBtn = bookmarksList.querySelector(':scope > .category-show-more');
        if (staleBtn) staleBtn.remove();

        const configured = Number(d.settings.categoryItemLimit);
        if (!Number.isFinite(configured) || configured <= 0) return;

        const rows = Array.from(bookmarksList.querySelectorAll(':scope > .bookmark-link'));

        // The limit caps the height of a column, not the number of bookmarks in
        // a category — that is what it is for: keeping one big category from
        // towering over its neighbours. A spread category fills every column it
        // was given before it grows any taller, so it may show its limit once
        // per column. Cutting at the plain limit instead would make it half as
        // tall as its neighbours and hide bookmarks the space was made for.
        //
        // Computed from the category and the row count rather than read off the
        // element: while a category is being built its list is not attached yet.
        const span = window.DashboardCategorySpan?.effectiveCategorySpan(d, category, rows.length) || 1;
        const limit = configured * span;

        if (rows.length <= limit) return;

        const overflowStore = this._loadExpandedOverflow();
        const key = this._overflowKey(category);
        const expanded = overflowStore[key] === true;

        const hiddenCount = rows.length - limit;

        const applyVisibility = () => {
            rows.forEach((row, i) => {
                row.classList.toggle('is-overflow-hidden', !expandedRef.value && i >= limit);
            });
        };
        const expandedRef = { value: expanded };
        applyVisibility();

        const t = (k, fb) => { const v = d.language?.t?.(k); return (v && v !== k) ? v : (fb ?? k); };
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'category-show-more';
        const syncBtnLabel = () => {
            btn.textContent = expandedRef.value
                ? t('dashboard.categoryShowLess', 'show less')
                : t('dashboard.categoryShowMore', '+ {n} more').replace('{n}', String(hiddenCount));
            btn.setAttribute('aria-expanded', expandedRef.value ? 'true' : 'false');
        };
        syncBtnLabel();
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            expandedRef.value = !expandedRef.value;
            const store = this._loadExpandedOverflow();
            if (expandedRef.value) {
                store[key] = true;
            } else {
                delete store[key];
            }
            this._saveExpandedOverflow();
            applyVisibility();
            syncBtnLabel();
        });
        bookmarksList.appendChild(btn);
    }


    createCategoryElement(category, bookmarks) {
        const d = this.dash;
        const animate = d._renderAnimationsEnabled === true;
        const categoryDiv = document.createElement('div');
        categoryDiv.className = 'category';
        if (animate) {
            categoryDiv.classList.add('animate-enter');
        }
        categoryDiv.setAttribute('data-category-id', category.id || '');
        window.DashboardBlockVisibility?.mark(d, categoryDiv, category.id || '');
        if (window.NDShine) window.NDShine.seed(categoryDiv, category.id || category.name);
        categoryDiv.setAttribute('role', 'rowgroup');
        const isSmartCollection = category.isSmartCollection === true;
        const initialSortMode = window.DashboardCategorySort?.getCategorySortMode(d, category) || 'order';
        if (!isSmartCollection) {
            categoryDiv.setAttribute('data-bookmark-sort', initialSortMode);
        }
        if (isSmartCollection) {
            categoryDiv.setAttribute('data-smart-collection', 'true');
        }
        // Tiles are a choice of a stored category; rows are everything else.
        if (!isSmartCollection && category.isVirtualCategory !== true && category.view === 'tiles') {
            categoryDiv.setAttribute('data-view', 'tiles');
        }
        // Other and an unknown category are views over bookmarks, built last
        // on every render (applyBlockOrder): there is no place of theirs to move.
        const isVirtualBlock = category.isVirtualCategory === true && !isSmartCollection;
        if (isVirtualBlock) {
            categoryDiv.setAttribute('data-virtual-category', 'true');
        }
        const collapsedKey = isSmartCollection
            ? `smart:${category.id}`
            : `${d.currentPageId}:${category.id}`;
        let isCollapsed;
        if (d.settings.alwaysCollapseCategories) {
            isCollapsed = true;
        } else if (collapsedKey in d.collapsedCategories) {
            isCollapsed = d.collapsedCategories[collapsedKey];
        } else if (!isSmartCollection && category.id in d.collapsedCategories) {
            // Migrate legacy bare-key entry to page-scoped key on first render
            isCollapsed = d.collapsedCategories[category.id];
            d.collapsedCategories[collapsedKey] = isCollapsed;
            delete d.collapsedCategories[category.id];
            d.saveCollapsedStates();
        } else {
            isCollapsed = false;
        }
        categoryDiv.setAttribute('data-collapsed', isCollapsed ? 'true' : 'false');

        // Category title
        const titleElement = document.createElement('h2');
        titleElement.className = isSmartCollection ? 'category-title smart-collection-title' : 'category-title';
        const titleDomId = `category-title-${String(category.id || 'uncategorized').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
        titleElement.id = titleDomId;
        categoryDiv.setAttribute('aria-labelledby', titleDomId);
        titleElement.setAttribute('role', 'rowheader');
        titleElement.tabIndex = 0;
        titleElement.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
        titleElement.innerHTML = '';

        const labelWrap = document.createElement('span');
        labelWrap.className = 'category-title-label';

        // The "//" prefix doubles as the handle DashboardBlockMover picks the
        // block up from -- a category's and a collection's alike, since both
        // are placed per page. A view over bookmarks keeps the "//" for the
        // look, as plain text: not a button, not a tab stop.
        const prefixSpan = document.createElement(isVirtualBlock ? 'span' : 'button');
        prefixSpan.append(this.reorderGlyph(), ' ');
        if (isVirtualBlock) {
            prefixSpan.className = 'category-reorder-handle is-static';
            prefixSpan.setAttribute('aria-hidden', 'true');
        } else {
            prefixSpan.type = 'button';
            prefixSpan.tabIndex = 0;
            prefixSpan.setAttribute('aria-label', d.formatDashboardLabel('blockMoveHandle', { name: category.name }, 'Move {name}'));
            prefixSpan.className = 'category-reorder-handle';
            // Dragging the handle must not toggle collapse or start a rename.
            prefixSpan.addEventListener('click', (e) => e.stopPropagation());
            prefixSpan.addEventListener('mousedown', (e) => e.stopPropagation());
            prefixSpan.addEventListener('dblclick', (e) => e.stopPropagation());
        }
        labelWrap.appendChild(prefixSpan);

        const trailingWrap = document.createElement('span');
        trailingWrap.className = 'category-title-trailing';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'category-title-name';
        window.DashboardTitleIcons.set(nameSpan, category.name, d);
        nameSpan.title = category.name;

        labelWrap.appendChild(nameSpan);

        if (!isSmartCollection && window.DashboardCategorySort?.createSortControls) {
            trailingWrap.appendChild(window.DashboardCategorySort.createSortControls(d, category, this));
        }

        // How many bookmarks the category holds. Always built and shown only
        // when body[data-cat-count="on"] says so (category-header.css), so the
        // setting is a repaint. A smart collection already carries its count
        // in its name.
        if (!isSmartCollection) {
            const countSpan = document.createElement('span');
            countSpan.className = 'category-title-count';
            countSpan.textContent = String(Array.isArray(bookmarks) ? bookmarks.length : 0);
            trailingWrap.appendChild(countSpan);
        }

        const chevron = document.createElement('span');
        chevron.className = 'category-chevron';
        chevron.setAttribute('aria-hidden', 'true');
        trailingWrap.appendChild(chevron);

        if (isSmartCollection) {
            const whyHint = d.getSmartCollectionWhyHint(category.id, category);
            if (whyHint) {
                const whyBtn = document.createElement('button');
                whyBtn.type = 'button';
                whyBtn.className = 'smart-collection-why-btn';
                whyBtn.textContent = 'ℹ';
                whyBtn.setAttribute(
                    'aria-label',
                    d.formatDashboardLabel('smartWhyAria', {}, 'Why am I seeing this collection?')
                );
                window.DashboardSmartWhyPopover?.attach?.(whyBtn, whyHint);
                whyBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                });
                trailingWrap.appendChild(whyBtn);
            }
        }

        titleElement.appendChild(labelWrap);
        titleElement.appendChild(trailingWrap);

        const setCategoryCollapsed = (collapsed) => {
            categoryDiv.setAttribute('data-collapsed', collapsed ? 'true' : 'false');
            titleElement.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            d.collapsedCategories[collapsedKey] = collapsed;
            d.saveCollapsedStates();
            window.nextdashTrackNav?.(collapsed ? 'category-collapse' : 'category-expand');
        };

        titleElement.addEventListener('click', (e) => {
            if (e.target.closest('.category-sort-controls')) {
                return;
            }
            setCategoryCollapsed(categoryDiv.getAttribute('data-collapsed') !== 'true');
        });
        titleElement.addEventListener('keydown', (e) => {
            if (e.target.closest('.category-sort-controls')) {
                return;
            }
            // The rename input is a child of this header, so its keys bubble
            // out to here: without this, Delete while renaming deletes the
            // category the reader is in the middle of naming.
            if (e.target.closest('input, textarea')) {
                return;
            }
            // The handle has its own keys (the mover's); none of these are its.
            if (e.target.closest('.category-reorder-handle')) {
                return;
            }
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setCategoryCollapsed(categoryDiv.getAttribute('data-collapsed') !== 'true');
                return;
            }
            // Renaming was long-press, double-click or right-click only — three
            // pointer gestures and no key, in a keyboard-first app. F2 is the
            // rename key every file manager has taught.
            if (e.key === 'F2' && !titleElement.classList.contains('category-title--renaming')) {
                e.preventDefault();
                this._startCategoryRename(titleElement, nameSpan, category);
                return;
            }
            // Delete deletes, here as on a bookmark row — it used to open the
            // menu instead, which is the one place in the app where the key
            // meant "show me the options". The confirm and the undo are the
            // menu's, so nothing about the deletion itself is duplicated.
            if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                void d.categoryMenu?.runAction?.('delete', titleElement, category);
                return;
            }
            // Shift+F10 and the Menu key are what opens a context menu from the
            // keyboard everywhere else; the bookmark rows answer to them too,
            // through the browser's own contextmenu event.
            if (e.key === 'F10' && e.shiftKey) {
                e.preventDefault();
                const box = titleElement.getBoundingClientRect();
                d.categoryMenu?.show?.(titleElement, category, {
                    x: box.left + 8, y: box.bottom,
                });
            }
        });

        if (!isSmartCollection) {
            this._attachCategoryTitleLongPress(titleElement, nameSpan, category);
            titleElement.addEventListener('dblclick', (e) => {
                if (e.target.closest('.category-sort-controls, .smart-collection-why-btn')) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                this._startCategoryRename(titleElement, nameSpan, category);
            });
        }

        categoryDiv.appendChild(titleElement);

        // Bookmarks list
        const bookmarksList = document.createElement('div');
        bookmarksList.className = 'bookmarks-list';
        const categorySortMode = window.DashboardCategorySort?.getCategorySortMode(d, category) || 'order';
        if (!isSmartCollection && categorySortMode !== 'order') {
            bookmarksList.classList.add('bookmarks-list--sort-active');
        }
        bookmarksList.setAttribute('data-category-id', category.id || '');
        bookmarksList.setAttribute('data-bookmarks-list', 'true');
        bookmarksList.setAttribute('role', 'presentation');
        if (d.settings.showStatus && d.settings.showPing) {
            bookmarksList.setAttribute('data-show-ping', 'true');
        }
        if (isSmartCollection) {
            bookmarksList.setAttribute('data-smart-collection', 'true');
        }

        bookmarks.forEach((bookmark, index) => {
            const bookmarkElement = d.createBookmarkElement(bookmark, category.id || '', true);
            if (animate) {
                bookmarkElement.classList.add('animate-enter');
                bookmarkElement.style.setProperty('--item-index', String(index));
                const bookmarkEnterDelay = (index * ANIM.BOOKMARK_STAGGER_STEP) + ANIM.BOOKMARK_ENTER_BASE;
                setTimeout(() => bookmarkElement.classList.remove('animate-enter'), bookmarkEnterDelay);
            }
            bookmarksList.appendChild(bookmarkElement);
        });

        // Cap long categories: hide rows past the limit behind a "show more" toggle
        // so one big category doesn't tower over the others. Smart collections have
        // their own limits, so they skip it.
        if (!isSmartCollection) {
            this.applyCategoryItemLimit(bookmarksList, category);
        }

        if (bookmarks.length === 0) {
            const t = (key, fallback) => { const v = d.language?.t?.(key); return (v && v !== key) ? v : (fallback ?? key); };
            if (isSmartCollection) {
                const emptyMessages = {
                    '__smart_today__':     t('dashboard.smartEmptyToday',    'No bookmarks scheduled for today'),
                    '__smart_recent__':    t('dashboard.smartEmptyRecent',   'No bookmarks opened recently'),
                    '__smart_stale__':     t('dashboard.smartEmptyStale',    'No stale bookmarks'),
                    '__smart_most_used__': t('dashboard.smartEmptyMostUsed', 'No bookmarks opened yet'),
                };
                const msg = emptyMessages[category.id] || t('dashboard.smartEmptyGeneric', 'No bookmarks');
                const emptyEl = document.createElement('div');
                emptyEl.className = 'smart-collection-empty';
                emptyEl.textContent = msg;
                bookmarksList.appendChild(emptyEl);
            } else {
                const emptyEl = document.createElement('div');
                emptyEl.className = 'empty-state--category';
                const textSpan = document.createElement('span');
                textSpan.className = 'empty-state--category-text';
                textSpan.textContent = t('dashboard.emptyCategoryText', 'no bookmarks');
                const addBtn = document.createElement('button');
                addBtn.type = 'button';
                addBtn.className = 'empty-state--category-btn';
                addBtn.textContent = t('dashboard.emptyStateAddAction', '+ bookmark');
                emptyEl.appendChild(textSpan);
                emptyEl.appendChild(addBtn);
                addBtn.addEventListener('click', () => {
                    window.dashboardInstance?.quickAddWidget?.open();
                });
                bookmarksList.appendChild(emptyEl);
            }
        }

        const categoryBody = document.createElement('div');
        categoryBody.className = 'category-body';
        categoryBody.appendChild(bookmarksList);
        categoryDiv.appendChild(categoryBody);
        // Spread across columns — last, because it also puts the marker in the
        // header, and the header does not exist until here.
        window.DashboardCategorySpan?.applyCategorySpan(d, categoryDiv, category, bookmarks.length);
        if (isSmartCollection) d.categoryMenu?.bindCollection?.(categoryDiv, category);
        else d.categoryMenu?.bindCategory(categoryDiv, category);
        return categoryDiv;
    }

}

window.DashboardRenderCore = DashboardRenderCore;
