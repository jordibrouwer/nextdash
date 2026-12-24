/**
 * Incremental dashboard grid updates — patch categories in place when structure matches.
 */
class DashboardRenderIncremental {
    constructor(dashboard) {
        this.dash = dashboard;
    }

    get core() {
        return this.dash.renderCore;
    }

    tryRender(options = {}) {
        const d = this.dash;
        if (d.isInlineEditActive?.()) {
            return false;
        }
        if (options.incremental === 'settings') {
            return this.refreshSettingsDerivedDom();
        }
        if (!this.canAttemptDataPatch(options)) {
            return false;
        }
        return this.patchBookmarkData(options);
    }

    canAttemptDataPatch(options = {}) {
        const d = this.dash;
        if (options.animate === true || options.forceFull === true || options.incremental === false) {
            return false;
        }
        if (d.hasActiveTagFilters?.()) {
            return false;
        }
        const container = document.getElementById('dashboard-layout');
        if (!container) {
            return false;
        }
        // Another page's grid. Every new page has a category called "others",
        // so the structure matched, and a switch kept the page it left: its
        // folded categories, icons and sort controls on the page it opened.
        if (container.dataset.renderedPageId !== String(d.currentPageId)) {
            return false;
        }
        if (container.querySelector('.empty-state')) {
            return false;
        }
        if (!Array.isArray(d.bookmarks) || d.bookmarks.length === 0) {
            return false;
        }
        return !this.layoutSettingsChanged(container);
    }

    layoutSettingsChanged(container) {
        const d = this.dash;
        const colCount = this.core.getEffectiveColumnsPerRow();
        const packed = this.core.shouldPackDashboardColumns();
        const hasPacked = container.classList.contains('packed-columns');
        const colClass = [...container.classList].find((cls) => cls.startsWith('columns-'));
        const currentCols = colClass ? parseInt(colClass.replace('columns-', ''), 10) : null;
        const wantDensity = d.settings.densityMode || 'compact';
        const currentDensity = [...container.classList].find((cls) => cls.startsWith('density-'))?.replace('density-', '') || 'compact';
        return currentCols !== colCount
            || hasPacked !== packed
            || currentDensity !== wantDensity;
    }

    refreshSettingsDerivedDom() {
        const d = this.dash;
        const container = document.getElementById('dashboard-layout');
        if (!container || container.querySelector('.empty-state') || d.hasActiveTagFilters?.()) {
            return false;
        }

        this.core.syncDashboardGridLayout();
        document.querySelectorAll('#dashboard-layout .bookmarks-list[data-category-id]').forEach((list) => {
            const showPing = d.settings.showStatus && d.settings.showPing;
            if (showPing) {
                list.setAttribute('data-show-ping', 'true');
            } else {
                list.removeAttribute('data-show-ping');
            }
        });

        const blocks = this.core.buildCategoryColumnBlocks();
        const existingCategories = this.getExistingCategories(container);
        if (!this.categoryStructureMatches(blocks, existingCategories)) {
            return false;
        }

        const byCategoryId = new Map(blocks.map((block) => [String(block.category.id ?? ''), block]));
        const usedRows = new Set();

        container.querySelectorAll('.category[data-category-id]').forEach((categoryEl) => {
            const categoryId = String(categoryEl.getAttribute('data-category-id') ?? '');
            const block = byCategoryId.get(categoryId);
            if (!block) {
                return;
            }
            this.updateCategoryTitle(categoryEl, block.category, block.bookmarks);
            this.patchCategoryBookmarks(categoryEl, block.category, block.bookmarks, { forceRowRefresh: true, usedRows });
        });

        window.ThemeIconStyling?.applyThemeIconStylingToDocument?.(d.settings);

        this.finishIncrementalRefresh();
        return true;
    }

    patchBookmarkData() {
        const container = document.getElementById('dashboard-layout');
        if (!container) {
            return false;
        }

        const desiredBlocks = this.core.buildCategoryColumnBlocks();
        const existingCategories = this.getExistingCategories(container);
        if (!this.categoryStructureMatches(desiredBlocks, existingCategories)) {
            return false;
        }

        const focusedUrl = this.getFocusedBookmarkUrl();
        this.core.syncDashboardGridLayout();

        // One set for the whole pass: a row a category has already claimed is
        // not free for a collection lower on the page that holds it too.
        const usedRows = new Set();
        desiredBlocks.forEach((block, index) => {
            const categoryEl = existingCategories[index];
            if (!categoryEl) {
                return;
            }
            this.updateCategoryTitle(categoryEl, block.category, block.bookmarks);
            this.patchCategoryBookmarks(categoryEl, block.category, block.bookmarks, { usedRows });
        });

        this.restoreFocusedBookmark(focusedUrl);
        this.finishIncrementalRefresh();
        return true;
    }

    getExistingCategories(container) {
        // The reader lives with the distribution it inverts — this used to be a
        // second, separate implementation of the same idea.
        return this.core.readCategoryElementsInOrder(container);
    }

    categoryStructureMatches(desiredBlocks, existingCategories) {
        if (desiredBlocks.length !== existingCategories.length) {
            return false;
        }
        return desiredBlocks.every((block, index) => {
            const el = existingCategories[index];
            const wantId = String(block.category.id ?? '');
            const haveId = String(el.getAttribute('data-category-id') ?? '');
            const wantSmart = block.category.isSmartCollection === true;
            const haveSmart = el.getAttribute('data-smart-collection') === 'true';
            if (wantId !== haveId || wantSmart !== haveSmart) return false;
            // Neither a widget nor the way a category is drawn is patched below.
            if (block.widget) return el._widgetDrawn === this.core.widgetSignature(block.widget);
            const wantTiles = !wantSmart && block.category.isVirtualCategory !== true && block.category.view === 'tiles';
            return wantTiles === (el.getAttribute('data-view') === 'tiles');
        });
    }

    updateCategoryTitle(categoryEl, category, bookmarks) {
        const d = this.dash;
        const countSpan = categoryEl.querySelector('.category-title-count');
        if (countSpan && Array.isArray(bookmarks)) {
            countSpan.textContent = String(bookmarks.length);
        }
        const nameSpan = categoryEl.querySelector('.category-title-name');
        if (!nameSpan || !category.name) {
            return;
        }
        if (nameSpan.dataset.rawName !== String(category.name)) {
            window.DashboardTitleIcons.set(nameSpan, category.name, d);
            nameSpan.title = category.name;
            categoryEl.querySelector('button.category-reorder-handle')?.setAttribute(
                'aria-label',
                d.formatDashboardLabel('blockMoveHandle', { name: category.name }, 'Move {name}')
            );
        }
        // A smart collection carries its count in its name ("Today (5)") and
        // has no sort controls. A widget has nothing to sort.
        if (!category.isSmartCollection && !category.isWidget) {
            window.DashboardCategorySort?.ensureCategorySortControls?.(d, categoryEl, category, d.renderCore);
        }
        const titleEl = categoryEl.querySelector('.category-title');
        if (titleEl) {
            window.DashboardCategoryTitleFit?.fitCategoryTitle?.(titleEl);
        }
    }

    patchCategoryBookmarks(categoryEl, category, bookmarks, options = {}) {
        const d = this.dash;
        const list = categoryEl.querySelector('.bookmarks-list[data-category-id]');
        if (!list) {
            return;
        }

        const isSmartCollection = category.isSmartCollection === true;
        const showPing = d.settings.showStatus && d.settings.showPing;
        if (showPing) {
            list.setAttribute('data-show-ping', 'true');
        } else {
            list.removeAttribute('data-show-ping');
        }

        const rowsByUrl = new Map();
        list.querySelectorAll('.bookmark-link[data-bookmark-url]').forEach((row) => {
            const url = this.normalizeUrl(row.getAttribute('data-bookmark-url'));
            if (url) {
                const rows = rowsByUrl.get(url);
                if (rows) {
                    rows.push(row);
                } else {
                    rowsByUrl.set(url, [row]);
                }
            }
        });

        const usedRows = options.usedRows || new Set();
        const fragment = document.createDocumentFragment();

        // data-bookmark-index is a page-global index (matches the full render's
        // resolveBookmarkIndex); readers like keyboard-nav/search index d.bookmarks by it.
        const applyBookmarkIndex = (row, pageIndex) => {
            if (pageIndex >= 0) {
                row.setAttribute('data-bookmark-index', String(pageIndex));
            } else {
                row.removeAttribute('data-bookmark-index');
            }
        };

        bookmarks.forEach((bookmark) => {
            // resolveBookmarkIndex, not indexOf: smart collections render the
            // objects from d.allBookmarks, which are different instances than the
            // ones in d.bookmarks even for the same bookmark. Identity matching
            // dropped the attribute from every smart-collection row, and the
            // Shift+M / Shift+D / Shift+T handlers then bailed silently because
            // getSelectedBookmark() could not resolve the row.
            const pageIndex = d.bookmarkRows.resolveBookmarkIndex(bookmark);
            const urlKey = this.normalizeUrl(bookmark?.url);
            let row = null;
            if (urlKey) {
                const rows = rowsByUrl.get(urlKey);
                if (rows) {
                    row = rows.find((candidate) => !usedRows.has(candidate)) || null;
                }
            }
            if (!row && pageIndex >= 0) {
                const byIndex = list.querySelector(`.bookmark-link[data-bookmark-index="${pageIndex}"]`);
                row = usedRows.has(byIndex) ? null : byIndex;
            }
            if (!row && urlKey) {
                row = [...document.querySelectorAll(
                    '#dashboard-layout .category:not([data-smart-collection="true"]) .bookmark-link[data-bookmark-url]'
                )].find((el) => (
                    this.normalizeUrl(el.getAttribute('data-bookmark-url')) === urlKey
                    && !usedRows.has(el)
                )) || null;
            }
            const fingerprint = d.bookmarkRows.bookmarkRenderFingerprint(bookmark);

            if (row) {
                usedRows.add(row);
                if (row.classList.contains('bookmark-inline-editing') || row.querySelector('.bookmark-inline-form')) {
                    d.populateBookmarkRowView(row, bookmark, category.id || '', !isSmartCollection);
                    applyBookmarkIndex(row, pageIndex);
                    fragment.appendChild(row);
                    return;
                }
                const needsRefresh = options.forceRowRefresh
                    || row.getAttribute('data-render-fp') !== fingerprint
                    || String(row.getAttribute('data-category-id') ?? '') !== String(category.id ?? '');
                if (needsRefresh) {
                    d.populateBookmarkRowView(row, bookmark, category.id || '', !isSmartCollection);
                }
                applyBookmarkIndex(row, pageIndex);
                fragment.appendChild(row);
                return;
            }

            row = d.createBookmarkElement(bookmark, category.id || '', !isSmartCollection);
            usedRows.add(row);
            applyBookmarkIndex(row, pageIndex);
            fragment.appendChild(row);
        });

        list.querySelectorAll('.bookmark-link[data-bookmark-url]').forEach((row) => {
            if (!usedRows.has(row) && !fragment.contains(row)) {
                row.remove();
            }
        });
        list.querySelectorAll('.smart-collection-empty, .empty-state--category').forEach((el) => el.remove());
        list.appendChild(fragment);

        if (bookmarks.length === 0 && !isSmartCollection) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'empty-state--category';
            const textSpan = document.createElement('span');
            textSpan.className = 'empty-state--category-text';
            const t = (key, fallback) => {
                const v = d.language?.t?.(key);
                return v && v !== key ? v : fallback;
            };
            textSpan.textContent = t('dashboard.emptyCategoryText', 'no bookmarks');
            emptyEl.appendChild(textSpan);
            // Same "+ bookmark" the full render offers. Without it, emptying a
            // category by deleting its last row left a different, actionless
            // empty state than reloading the page produced — the one moment the
            // offer is most useful.
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'empty-state--category-btn';
            addBtn.textContent = t('dashboard.emptyStateAddAction', '+ bookmark');
            addBtn.addEventListener('click', () => {
                window.dashboardInstance?.quickAddWidget?.open();
            });
            emptyEl.appendChild(addBtn);
            list.appendChild(emptyEl);
        }

        // Re-apply the per-category item cap after patching rows — otherwise the
        // "show more" toggle and hidden-overflow state would be lost on every
        // incremental update. Shared with the full-render path (idempotent).
        if (!isSmartCollection) {
            this.core.applyCategoryItemLimit(list, category);
        }
    }

    normalizeUrl(url) {
        return String(url || '').trim().toLowerCase();
    }

    getFocusedBookmarkUrl() {
        const active = document.activeElement;
        const row = active?.closest?.('.bookmark-link[data-bookmark-url]');
        if (!row) {
            const selected = document.querySelector('#dashboard-layout .bookmark-link.keyboard-selected[data-bookmark-url]');
            return selected ? this.normalizeUrl(selected.getAttribute('data-bookmark-url')) : '';
        }
        return this.normalizeUrl(row.getAttribute('data-bookmark-url'));
    }

    restoreFocusedBookmark(urlKey) {
        if (!urlKey) {
            return;
        }
        const row = [...document.querySelectorAll('#dashboard-layout .bookmark-link[data-bookmark-url]')]
            .find((el) => this.normalizeUrl(el.getAttribute('data-bookmark-url')) === urlKey);
        if (!row) {
            return;
        }
        row.classList.add('keyboard-selected');
        row.setAttribute('aria-current', 'true');
        const openLink = row.querySelector('a.bookmark-open');
        if (openLink) {
            openLink.tabIndex = 0;
            if (document.activeElement === document.body || document.activeElement === document.getElementById('dashboard-layout')) {
                openLink.focus({ preventScroll: true });
            }
        }
        const grid = document.getElementById('bookmark-grid') || document.getElementById('dashboard-layout');
        const cellId = openLink?.id;
        if (grid && cellId) {
            grid.setAttribute('aria-activedescendant', cellId);
        }
    }

    finishIncrementalRefresh() {
        const d = this.dash;
        const container = document.getElementById('dashboard-layout');
        d._categoryListsCache = null;
        d._renderAnimationsEnabled = false;
        this.core.initializeCategoryReorder();
        this.core.initializeDashboardCategoryReorder();
        window.DashboardCategorySort?.refreshAllCategorySortUi?.(d, container);
        // A patch changes what a category holds, and how wide a spread category
        // is follows from that count — so a category that has just grown past
        // its limit takes its extra column here rather than at the next reload.
        const widthChanged = window.DashboardCategorySpan?.refreshAllCategorySpans(d, container) || [];
        if (window.DashboardCategorySpan?.settleSpanChange(d, widthChanged)) {
            return;
        }
        // A patched category is a different height — a bookmark added or gone —
        // and in the masonry shape the height is what its place is made of.
        window.DashboardPackedMasonry?.schedule();
        // A patched row can be the widest one in its list, which decides where
        // the columns of a wide category fall.
        requestAnimationFrame(() => window.DashboardCategorySpan?.syncWideColumnTracks(container));
        window.DashboardCategoryTitleFit?.scheduleFitAllCategoryTitles?.(container);
        d.updateSearchComponent?.();
        d.syncBookmarkGridA11y?.();
        d.reapplyFindFilter?.();
        d.keyboardNavigation?.scheduleUpdate?.();
        if (d.statusMonitor) {
            if (d.statusMonitorInitialized) {
                d.statusMonitor.updateBookmarks(d.bookmarks);
            } else {
                d.statusMonitor.init(d.bookmarks);
                d.statusMonitorInitialized = true;
            }
        }
    }
}

window.DashboardRenderIncremental = DashboardRenderIncremental;
