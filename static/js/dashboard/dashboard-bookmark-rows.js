/**
 * Bookmark row DOM, moves, popovers, metadata sync.
 */
class DashboardBookmarkRows {
    constructor(dashboard) {
        this.dash = dashboard;
    }

    /**
     * Does this bookmark take part in availability checking at all?
     *
     * Off / periodic / monitor is one three-state choice stored as two mutually
     * exclusive flags, so a monitored bookmark has `checkStatus === false`.
     * status.js owns the answer; the fallback keeps rows rendering if that
     * script has not loaded yet, and matches it exactly.
     */
    isChecked(bookmark) {
        return typeof window.bookmarkIsChecked === 'function'
            ? window.bookmarkIsChecked(bookmark)
            : Boolean(bookmark?.checkStatus || bookmark?.monitor);
    }

    bookmarkDisplayLabel(bookmark) {
        const d = this.dash;
        const name = String(bookmark?.name || '').trim();
        if (name) return name;
        const url = String(bookmark?.url || '').trim();
        if (url) {
            const host = window.BookmarkUrlUtils?.bookmarkDisplayHostnameFromUrl?.(url)
                || window.BookmarkUrlUtils?.extractDomainFromUrl?.(url);
            return host || url;
        }
        return d.bookmarkFallbackName();
    }

    /** Full URL (or name) for title/aria when the visible label is shortened to hostname. */
    bookmarkRowTooltip(bookmark) {
        const name = String(bookmark?.name || '').trim();
        if (name) return name;
        const url = String(bookmark?.url || '').trim();
        if (url) return url;
        return this.bookmarkDisplayLabel(bookmark);
    }

    /**
     * The hover tooltip: the row label plus how the bookmark has been used.
     *
     * Deliberately separate from bookmarkRowTooltip, which still feeds the
     * aria-label. A screen reader announces that label on every row it moves
     * through, so folding usage into it would read out "opened 35 times, last
     * yesterday" a hundred times while arrowing down a page. Sighted users can
     * ignore a tooltip until they want it; a screen reader user cannot. The
     * counts therefore enrich the visual affordance only.
     *
     * Never-opened bookmarks add nothing: the plain label already says what a
     * "0 times" line would, and it would be the noisiest rows that gained text.
     */
    bookmarkRowTitle(bookmark) {
        const d = this.dash;
        const base = this.bookmarkRowTooltip(bookmark);
        const opens = Number(bookmark?.openCount || 0);
        if (opens <= 0) return base;

        const countText = opens === 1
            ? d.formatDashboardLabel('previewOpenedOnce', {}, 'opened once')
            : d.formatDashboardLabel('previewOpenedMany', { count: opens }, `opened ${opens} times`);

        const last = this.formatRowLastOpened(bookmark?.lastOpened);
        const usage = last
            ? d.formatDashboardLabel('previewUsageWithLast', { count: countText, last }, `${countText} · last ${last}`)
            : countText;
        return `${base}\n${usage}`;
    }

    /** Shared last-opened label, or '' when never opened. */
    formatRowLastOpened(timestamp) {
        const d = this.dash;
        if (typeof window.formatLastOpened !== 'function') return '';
        const { label, never } = window.formatLastOpened(timestamp, {
            t: (key, fallback, params) => {
                const bare = String(key).startsWith('dashboard.') ? String(key).slice('dashboard.'.length) : key;
                return d.formatDashboardLabel(bare, params || {}, fallback);
            },
        });
        return never ? '' : label;
    }

    resolveDashboardBookmarkRow(ref, bookmark, options = {}) {
        const excludeSmart = options.excludeSmart !== false;
        const root = '#dashboard-layout';

        if (ref?.scope === 'current' && Number.isInteger(ref.index) && ref.index >= 0) {
            const rows = document.querySelectorAll(`${root} .bookmark-link[data-bookmark-index="${ref.index}"]`);
            for (const row of rows) {
                if (excludeSmart && row.closest('.category[data-smart-collection="true"]')) {
                    continue;
                }
                return row;
            }
        }

        const url = String(bookmark?.url || '').trim();
        if (!url) {
            return null;
        }
        const escaped = CSS.escape(url);
        const selector = excludeSmart
            ? `${root} .category:not([data-smart-collection="true"]) .bookmark-link[data-bookmark-url="${escaped}"]`
            : `${root} .bookmark-link[data-bookmark-url="${escaped}"]`;
        const candidates = document.querySelectorAll(selector);
        if (candidates.length === 1) {
            return candidates[0];
        }
        if (candidates.length > 1 && options.preferCategoryId != null) {
            const prefer = String(options.preferCategoryId);
            for (const row of candidates) {
                const list = row.closest('.bookmarks-list');
                if (list && String(list.getAttribute('data-category-id') ?? '') === prefer) {
                    return row;
                }
            }
        }
        return candidates[0] || null;
    }

    /**
     * Put moved bookmarks back where they were.
     *
     * Works from the snapshot the move took rather than by moving again: a
     * second move would fire its own toast and its own analytics event, and
     * would file everything into one category — which is exactly what an undo
     * of a bulk move must not do, since the rows came from several.
     */
    /** undoBookmarkCategoryMove through /api/bookmarks/move, one call per category. */
    async undoBookmarkCategoryMoveOnServer(entries) {
        const d = this.dash;
        const groups = new Map();
        entries.forEach(({ ref, category }) => {
            const pageId = Number(ref.pageId || d.currentPageId);
            const key = `${pageId}::${category ?? ''}`;
            if (!groups.has(key)) groups.set(key, { pageId, category: category ?? '', items: [] });
            groups.get(key).items.push({ pageId, url: ref.bookmark.url });
        });
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            for (const group of groups.values()) {
                const res = await api('/api/bookmarks/move', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ toPage: group.pageId, category: group.category, items: group.items }),
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
            }
        } catch (_error) {
            d.showErrorNotification?.(d.formatDashboardLabel?.('bookmarkOrderSaveFailed', {}, 'Failed to save bookmark order.')
                || 'Failed to save bookmark order.');
        }
        await this.restoreFeaturedAfterUndo(entries);
        await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [...new Set([...groups.values()].map((g) => g.pageId))] });
    }

    /** A move takes the card off a bookmark; its undo puts it back. */
    async restoreFeaturedAfterUndo(entries) {
        for (const { ref, featured } of entries) {
            if (!featured) continue;
            await window.DashboardFeatured?.write?.(ref.bookmark, true, Number(ref.pageId || this.dash.currentPageId));
        }
    }

    undoBookmarkCategoryMove(previous) {
        const d = this.dash;
        const entries = (previous || []).filter((entry) => entry?.ref?.bookmark);
        if (!entries.length) return;

        // The toast outlives a page switch, and the objects it holds belong to
        // the page that was loaded then: changing them and saving the page on
        // screen did nothing at all. Off that page, the server moves them back.
        // The same after a reload of this page (a focus that found a new
        // revision): d.bookmarks holds new objects, and the old ones changed
        // nothing on screen or on disk.
        const current = Number(d.currentPageId);
        if (entries.some(({ ref }) => Number(ref.pageId || current) !== current || !d.bookmarks.includes(ref.bookmark))) {
            void this.undoBookmarkCategoryMoveOnServer(entries);
            return;
        }

        d.ensureBookmarkMutationSnapshot();
        entries.forEach(({ ref, category }) => {
            ref.bookmark.category = category;
            if (ref.original) {
                ref.original.category = category;
            }
        });
        d.scheduleBookmarkOrderSave();
        if (!d.isInlineEditActive()) {
            d.renderDashboard({ animate: false });
        }
        if (entries.some((entry) => entry.featured)) {
            // The category has to be stored before the card can be: the
            // server keeps a card only in the category it was featured in.
            void d.flushPendingBookmarkSave().then(() => this.restoreFeaturedAfterUndo(entries));
        }
    }

    applyBookmarkCategoryMove(bookmarkRefs, categoryId, { notify = true, count } = {}) {
        const d = this.dash;
        const refs = (Array.isArray(bookmarkRefs) ? bookmarkRefs : [bookmarkRefs])
            .map((entry) => (entry?.bookmark ? entry : this.resolveBookmarkReference(entry)))
            .filter((ref) => ref && ref.scope === 'current' && ref.bookmark);

        if (!refs.length) {
            return false;
        }

        // One event per move, with a bucketed size so a bulk move from the tag
        // filter does not fire once per bookmark. Never the category name.
        window.nextdashTrack?.('bookmark:move', { size: refs.length <= 1 ? '1' : (refs.length <= 5 ? '2-5' : (refs.length <= 20 ? '6-20' : '20+')) });

        const cat = (d.categories || []).find((item) => String(item.id) === String(categoryId));
        const catName = cat?.name || categoryId;
        const affectedCount = Number.isFinite(count) ? count : refs.length;

        d.ensureBookmarkMutationSnapshot();
        // What each bookmark was filed under before this move. Deleting a row has
        // offered eight seconds of Undo for a long time; moving one — or twenty,
        // from the tag filter — offered nothing, and a bulk move to the wrong
        // category lost every original category with no way back.
        const previous = refs.map((ref) => ({ ref, category: ref.bookmark.category, featured: Boolean(ref.bookmark.featured) }));
        // A featured bookmark is the card of the category it was featured in;
        // the server drops the flag when the category changes
        // (bookmark_carry.go), so drop it here too, or the row is drawn as the
        // card of its new category until the next reload.
        let droppedCard = false;
        refs.forEach((ref) => {
            const moved = String(ref.bookmark.category) !== String(categoryId);
            ref.bookmark.category = categoryId;
            if (moved && ref.bookmark.featured) {
                delete ref.bookmark.featured;
                droppedCard = true;
            }
            if (ref.original) {
                ref.original.category = categoryId;
                if (moved) delete ref.original.featured;
            }
        });

        d.syncInlineEditCategoryAfterMove(categoryId, refs);
        // Moving the card's row in the DOM would carry the card look along.
        const reparented = droppedCard ? false : this.reparentBookmarkRowsInDom(refs, categoryId);
        d.scheduleBookmarkOrderSave();

        if (!d.isInlineEditActive() && !reparented) {
            d.renderDashboard({ animate: false });
        } else if (!d.isInlineEditActive() && reparented) {
            d.renderCore.syncDashboardGridLayout();
            d.syncBookmarkGridA11y?.();
        }

        if (notify) {
            const groupKey = `move-category:${categoryId}`;
            // Long enough to be caught, matching the delete toast: an undo nobody
            // can reach is the same as no undo.
            const duration = 8000;
            const undoCallback = () => this.undoBookmarkCategoryMove(previous);
            if (affectedCount > 1) {
                d.showGroupedNotification(
                    groupKey,
                    affectedCount,
                    (n) => d.formatDashboardLabel(
                        'tagFilterMovedToCategory',
                        { count: n, name: catName },
                        `Moved ${n} bookmark(s) to "${catName}"`
                    ),
                    'success',
                    { duration, undoCallback }
                );
            } else {
                const movedMessage = d.formatDashboardLabel(
                    'movedToCategory',
                    { name: catName },
                    `Moved to "${catName}"`
                );
                // Ctrl/Cmd+Z answers this notice too (keyboard-navigation.js).
                d._keyUndoMessage = movedMessage;
                d.keyboardNavigation?._noteUndoable?.();
                d.showNotification(movedMessage, 'success', { duration, undoCallback });
            }
        }

        return true;
    }


    /**
     * Retag rows in place when there is no target list to move them into.
     *
     * Private to reparentBookmarkRowsInDom's fallback — it reads as public API
     * and had a delegate on the dashboard to match, which nothing ever called.
     */
    _updateBookmarkRowsCategoryInDom(refs, categoryId) {
        const normalizedCategoryId = String(categoryId ?? '');
        (refs || []).forEach((ref) => {
            const bookmark = ref?.bookmark;
            if (!bookmark) {
                return;
            }

            const row = this.resolveDashboardBookmarkRow(ref, bookmark);
            if (row) {
                row.setAttribute('data-category-id', normalizedCategoryId);
            }
        });
    }


    reparentBookmarkRowsInDom(refs, categoryId) {
        const normalizedCategoryId = String(categoryId ?? '');
        const targetList = document.querySelector(
            `.bookmarks-list[data-category-id="${CSS.escape(normalizedCategoryId)}"]`
        );
        if (!targetList) {
            this._updateBookmarkRowsCategoryInDom(refs, categoryId);
            return false;
        }

        let moved = 0;
        const sources = new Set();
        (refs || []).forEach((ref) => {
            const bookmark = ref?.bookmark;
            if (!bookmark) {
                return;
            }

            const row = this.resolveDashboardBookmarkRow(ref, bookmark);
            if (!row) {
                return;
            }

            row.setAttribute('data-category-id', normalizedCategoryId);
            if (row.parentElement !== targetList) {
                if (row.parentElement) sources.add(row.parentElement);
                targetList.appendChild(row);
            }
            moved += 1;
        });

        // The target's "no bookmarks" placeholder goes now that it has one.
        if (moved > 0) {
            targetList.querySelectorAll('.empty-state--category').forEach((node) => node.remove());
        }
        // A list the move emptied needs the placeholder (or hiding) a full
        // render gives it: answering false sends the caller there.
        const emptiedSource = [...sources].some((list) => !list.querySelector('.bookmark-link'));
        return moved > 0 && moved === (refs || []).length && !emptiedSource;
    }


    collectBookmarkCategoryIds(bookmarks = []) {
        const ids = new Set();
        (bookmarks || []).forEach((entry) => {
            const bookmark = entry?.bookmark ?? entry;
            if (!bookmark) {
                return;
            }
            ids.add(String(bookmark.category ?? '').trim());
        });
        return ids;
    }


    formatMovePopoverCurrentCategoriesHint(categoryIds) {
        const d = this.dash;
        const ids = [...(categoryIds || [])];
        if (!ids.length) {
            return d.formatDashboardLabel('movePopoverCurrentCategory', { name: '—' }, 'Current category: —');
        }

        const names = ids.map((id) => {
            if (!id) {
                return d.configLabel('noCategory', 'No category');
            }
            const cat = (d.categories || []).find((item) => String(item.id) === String(id));
            return cat?.name || id;
        });

        if (names.length === 1) {
            return d.formatDashboardLabel(
                'movePopoverCurrentCategory',
                { name: names[0] },
                `Current category: ${names[0]}`
            );
        }

        return d.formatDashboardLabel(
            'movePopoverCurrentCategories',
            { names: names.join(', ') },
            `Current categories: ${names.join(', ')}`
        );
    }


    canonicalBookmarkURLKey(raw) {
        if (typeof BookmarkUrlUtils !== 'undefined' && typeof BookmarkUrlUtils.canonicalBookmarkURLKey === 'function') {
            return BookmarkUrlUtils.canonicalBookmarkURLKey(raw);
        }
        return String(raw || '').trim();
    }


    resolveBookmarkPageId(bookmark) {
        const d = this.dash;
        const explicit = Number(bookmark?.pageId || bookmark?.pageID || 0);
        if (Number.isFinite(explicit) && explicit > 0) {
            return explicit;
        }
        return Number(d.currentPageId);
    }


    bookmarkMatchesCanonicalUrl(candidate, bookmark) {
        const key = this.canonicalBookmarkURLKey(bookmark?.url || '');
        if (!key) {
            return false;
        }
        return this.canonicalBookmarkURLKey(candidate?.url || '') === key;
    }


    resolveBookmarkIndex(bookmark) {
        const d = this.dash;
        const pageId = this.resolveBookmarkPageId(bookmark);
        if (pageId !== Number(d.currentPageId)) {
            return -1;
        }

        let idx = d.bookmarks.indexOf(bookmark);
        if (idx >= 0) {
            return idx;
        }
        if (!bookmark?.url) {
            return -1;
        }
        const key = this.canonicalBookmarkURLKey(bookmark.url);
        const matches = [];
        d.bookmarks.forEach((b, i) => {
            if (this.canonicalBookmarkURLKey(b.url) === key) matches.push(i);
        });
        if (matches.length <= 1) {
            return matches.length ? matches[0] : -1;
        }
        // The same URL can sit on a page more than once, and a detached copy of
        // a row — what the smart collections hand back — has no identity to match
        // on. Taking the first hit would resolve every copy to the same entry, so
        // a delete from such a row removed the wrong bookmark. Narrow with the
        // fields that actually distinguish them before falling back.
        const narrowed = matches.find((i) => this.sameBookmarkContent(d.bookmarks[i], bookmark));
        return narrowed !== undefined ? narrowed : matches[0];
    }


    /** Do two bookmark objects describe the same row, beyond a shared URL? */
    sameBookmarkContent(a, b) {
        if (!a || !b) return false;
        const norm = (v) => String(v ?? '');
        return norm(a.name) === norm(b.name)
            && norm(a.category) === norm(b.category)
            && norm(a.shortcut) === norm(b.shortcut)
            && norm(a.icon) === norm(b.icon)
            && Number(a.createdAt || 0) === Number(b.createdAt || 0)
            && (a.tags || []).join(',') === (b.tags || []).join(',');
    }


    resolveBookmarkIndexOnPage(bookmark, pageId) {
        const d = this.dash;
        const pid = Number(pageId);
        if (!Number.isFinite(pid) || pid <= 0) {
            return -1;
        }

        const matches = (candidate) => {
            if (candidate === bookmark) {
                return true;
            }
            const candidatePageId = Number(candidate?.pageId || candidate?.pageID || 0);
            if (candidatePageId > 0 && candidatePageId !== pid) {
                return false;
            }
            return this.bookmarkMatchesCanonicalUrl(candidate, bookmark);
        };

        if (pid === Number(d.currentPageId) && Array.isArray(d.bookmarks)) {
            const refIdx = d.bookmarks.indexOf(bookmark);
            if (refIdx >= 0) {
                return refIdx;
            }
            const idx = d.bookmarks.findIndex(matches);
            if (idx >= 0) {
                return idx;
            }
        }

        const pool = Array.isArray(d.allBookmarks) && d.allBookmarks.length > 0
            ? d.allBookmarks
            : (pid === Number(d.currentPageId) ? d.bookmarks : []);
        let pageIndex = 0;
        let urlFallback = -1;
        for (const candidate of pool) {
            const candidatePageId = Number(candidate?.pageId || candidate?.pageID || pid);
            if (candidatePageId !== pid) {
                continue;
            }
            if (candidate === bookmark) {
                return pageIndex;
            }
            if (urlFallback < 0 && this.bookmarkMatchesCanonicalUrl(candidate, bookmark)) {
                urlFallback = pageIndex;
            }
            pageIndex += 1;
        }
        return urlFallback;
    }


    populateBookmarkRowView(row, bookmark, categoryId, allowInlineEdit) {
        const d = this.dash;
        if (row._bookmarkLongPressAbort) {
            row._bookmarkLongPressAbort.abort();
            row._bookmarkLongPressAbort = null;
        }
        const bookmarkRef = this.resolveBookmarkReference(bookmark);
        const bookmarkIndex = bookmarkRef?.scope === 'current' ? bookmarkRef.index : -1;
        row.classList.remove('bookmark-inline-editing');
        row.innerHTML = '';
        row.className = 'bookmark-link reorder-item is-idle';
        row.setAttribute('role', 'row');
        row.setAttribute('data-bookmark-url', bookmark.url || '');
        const tagList = (bookmark.tags || [])
            .map((raw) => String(raw || '').trim().toLowerCase())
            .filter(Boolean);
        if (tagList.length) {
            row.setAttribute('data-bookmark-tags', tagList.join(','));
        } else {
            row.removeAttribute('data-bookmark-tags');
        }
        if (bookmarkIndex >= 0) {
            row.setAttribute('data-bookmark-index', String(bookmarkIndex));
        } else {
            row.removeAttribute('data-bookmark-index');
        }
        row.setAttribute('data-category-id', categoryId);
        // What the keyboard move reads to keep pinned rows above the rest; the
        // pin badge it looked for is only drawn when the icon setting is on.
        if (bookmark.pinned) row.setAttribute('data-pinned', 'true');
        else row.removeAttribute('data-pinned');
        d.contextMenu?.bindRow(row);

        const lead = document.createElement('div');
        lead.className = 'bookmark-lead';
        lead.setAttribute('role', 'presentation');
        const reorderHandle = document.createElement('div');
        reorderHandle.className = 'bookmark-reorder-handle';
        const dragLabel = d.formatDashboardLabel('dragToReorderAria', {}, 'Drag to reorder');
        // Hidden from assistive tech rather than labelled: it is a plain div with
        // no role, no tab stop and nothing a key can do to it, so the label was
        // announced by nothing and only promised an affordance that is not there.
        // The keyboard route to the same result is Alt+↑/↓ on the row, which the
        // cheat sheet lists. The title stays — that is the mouse user's tooltip.
        reorderHandle.setAttribute('aria-hidden', 'true');
        reorderHandle.title = dragLabel;
        lead.appendChild(reorderHandle);

        // Kept in scope past the block below: the play mark rides this slot's
        // corner, and it is decided further down, once the address has been
        // read. Null when favicons are off, which is the mark's other home.
        let iconSlot = null;
        if (d.settings.showIcons !== false) {
            // A link of its own, to the same address as the name: the icon is
            // where people aim. Being a real anchor keeps Cmd/Ctrl+click,
            // middle click and the browser's link menu working as on the name.
            // Hidden from assistive tech and out of the tab order, since the
            // name already is that link. The href is filled in once the name's
            // has been sanitised, below.
            iconSlot = document.createElement('a');
            iconSlot.className = 'bookmark-icon-slot';
            iconSlot.draggable = false;
            iconSlot.tabIndex = -1;
            iconSlot.setAttribute('aria-hidden', 'true');
            lead.appendChild(iconSlot);

            const createLetterAvatar = () => {
                const letter = document.createElement('span');
                letter.className = 'bookmark-icon-letter';
                const label = this.bookmarkDisplayLabel(bookmark);
                letter.textContent = (label.charAt(0) || '?').toUpperCase();
                return letter;
            };

            if (bookmark.icon) {
                const placeholder = document.createElement('span');
                placeholder.className = 'icon-placeholder';
                iconSlot.appendChild(placeholder);

                const iconImg = document.createElement('img');
                iconImg.src = `/data/icons/${encodeURIComponent(bookmark.icon)}`;
                iconImg.className = 'bookmark-icon';
                iconImg.alt = '';
                iconImg.loading = 'lazy';
                // Off the main thread: one synchronous decode per favicon during
                // paint is visible jank on a page with hundreds of rows. The
                // preview card already does this.
                iconImg.decoding = 'async';
                iconImg.draggable = false;
                iconImg.addEventListener('load', () => placeholder.remove());
                iconImg.addEventListener('error', () => {
                    placeholder.remove();
                    iconImg.remove();
                    iconSlot.appendChild(createLetterAvatar());
                });
                iconSlot.appendChild(iconImg);
                const entry = window.ThemeIconStyling.getThemeIconStylingEntry(d.settings);
                if (entry.enabled) {
                    window.ThemeIconStyling.applyThemeIconStylingToElement(iconSlot, entry);
                }
            } else {
                const letter = createLetterAvatar();
                iconSlot.appendChild(letter);
                // No icon of its own: the app's set icon, where the sets know
                // the address (icon-set-auto.js swaps the letter) -- unless the
                // letter was chosen on purpose.
                if (bookmark.url && window.IconSetAuto && bookmark.iconMode !== 'letter') {
                    letter.setAttribute('data-icon-auto-url', bookmark.url);
                    window.IconSetAuto.queue(letter);
                    const entry = window.ThemeIconStyling.getThemeIconStylingEntry(d.settings);
                    if (entry.enabled) {
                        window.ThemeIconStyling.applyThemeIconStylingToElement(iconSlot, entry);
                    }
                }
            }
        }
        row.appendChild(lead);

        const openLink = document.createElement('a');
        openLink.className = 'bookmark-open';
        /* Anchors are natively draggable; left on, grabbing the row would start a
           useless "drag the URL" gesture instead of the DragReorder move. The whole
           row is the reorder handle (see initializeCategoryReorder), so the link
           itself must not be draggable. */
        openLink.draggable = false;
        const safeHref = d.safeBookmarkOpenHref(bookmark.url);
        openLink.href = safeHref || '#';
        openLink.id = this.bookmarkCellId(bookmark, bookmarkIndex, categoryId);
        openLink.setAttribute('role', 'gridcell');
        // Constant: the grid is one column wide. Stamped here so syncBookmarkGridA11y
        // does not have to find this element again on every render to rewrite it.
        // The column count belongs to the grid; ARIA does not allow it on a cell.
        openLink.setAttribute('aria-colindex', '1');
        /* Roving tabindex: only the arrow-selected row’s link is in tab order (see KeyboardNavigation). */
        openLink.tabIndex = -1;
        const displayLabel = this.bookmarkDisplayLabel(bookmark);
        const textSpan = document.createElement('span');
        textSpan.className = 'bookmark-text';
        textSpan.textContent = displayLabel;
        // Only when no card is coming. The card removes the title from the
        // anchor, but a title on a descendant wins over an absent one on its
        // parent — so setting it here unconditionally put the grey native box
        // on top of the card it was meant to make way for. The text itself is
        // not lost: applyPreviewDescription moves it to the hidden element the
        // row points at with aria-describedby.
        if (!d.preview?.cardsEnabled?.()) {
            textSpan.title = this.bookmarkRowTitle(bookmark);
        }
        openLink.appendChild(textSpan);

        this.ensureBookmarkOpenDelegation();

        if (window.opensInNewTab(d.settings)) {
            openLink.target = '_blank';
            openLink.rel = 'noopener noreferrer';
        }
        if (iconSlot) {
            iconSlot.href = openLink.getAttribute('href');
            if (openLink.target) {
                iconSlot.target = openLink.target;
                iconSlot.rel = openLink.rel;
            }
        }

        d.attachBookmarkPreviewBehavior(openLink, bookmark);

        row.appendChild(openLink);

        if (d.settings.showStatus && this.isChecked(bookmark) && d.settings.showPing) {
            const statusBadge = document.createElement('span');
            statusBadge.className = 'status-text bookmark-superscript-badge is-empty';
            statusBadge.setAttribute('aria-hidden', 'true');
            row.appendChild(statusBadge);
        }

        // Mark the mode on the row rather than deciding here how loud it should
        // be: `body[data-monitor-emphasis]` makes that call in CSS, so changing
        // the setting is a repaint instead of a re-render.
        if (bookmark?.monitor) {
            row.setAttribute('data-check-mode', 'monitor');
        } else {
            row.removeAttribute('data-check-mode');
        }

        const shortcutSpan = document.createElement('span');
        shortcutSpan.className = 'bookmark-shortcut';
        shortcutSpan.setAttribute('role', 'presentation');
        // Built whenever the bookmark has one, whatever the setting says. Which
        // of the three display modes is in force is a body attribute the CSS
        // reads, so switching modes repaints instead of re-rendering the grid --
        // the same reasoning as data-check-mode a few lines up.
        const shortcutText = bookmark.shortcut && String(bookmark.shortcut).trim()
            ? String(bookmark.shortcut).toUpperCase()
            : '';
        shortcutSpan.textContent = shortcutText;
        if (!shortcutText) {
            shortcutSpan.classList.add('is-empty');
            shortcutSpan.setAttribute('aria-hidden', 'true');
            delete openLink.dataset.shortcut;
        } else {
            shortcutSpan.dataset.shortcut = shortcutText;
            // Also on the name, which is what the "hover" mode draws it from.
            // That mode floats the label over the right end of the name and
            // must stop exactly where the name's column stops -- short of the
            // response time, which has a column of its own. Being a pseudo of
            // the name element makes that true by construction, where an
            // offset measured from the row's edge has to keep adding up the
            // padding, the gap and a column width, and would come apart the
            // first time one of the three changed.
            openLink.dataset.shortcut = shortcutText;
        }
        {
            // Announced whenever the bookmark has a shortcut, including under
            // "never". Hiding the label was always a decision about what the
            // grid looks like -- the shortcut itself keeps working in every
            // mode, so a screen reader that never sees the label is exactly the
            // one that needs to be told the shortcut is there.
            let linkLabel = this.bookmarkRowTooltip(bookmark);
            if (shortcutText) {
                const shortcutPrefix = d.language?.t('dashboard.shortcutAriaPrefix') || 'shortcut';
                linkLabel = `${linkLabel}, ${shortcutPrefix} ${shortcutText}`;
            }
            openLink.setAttribute('aria-label', linkLabel);
        }
        row.appendChild(shortcutSpan);

        // Built only when it draws something. The empty span used to be created
        // anyway and hidden with `display: none`, which reserves nothing —
        // measured, removing 368 of them moved no row by a pixel.
        if (d.settings.showPinIcon === true && bookmark.pinned) {
            const pinBadge = document.createElement('span');
            pinBadge.className = 'bookmark-pin-badge bookmark-superscript-badge';
            pinBadge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4"/><path d="M9 15l-4.5 4.5"/><path d="M14.5 4l5.5 5.5"/></svg>';
            pinBadge.title = d.formatDashboardLabel('pinnedBookmarkTitle', {}, 'Pinned');
            pinBadge.setAttribute('aria-label', d.formatDashboardLabel('pinnedBookmarkAria', {}, 'Pinned bookmark'));
            pinBadge.setAttribute('role', 'img');
            openLink.appendChild(pinBadge);
        }

        const openCount = Number(bookmark.openCount || 0);
        if (openCount > 0) {
            const openCountBadge = document.createElement('span');
            openCountBadge.className = 'bookmark-open-count';
            openCountBadge.textContent = openCount >= 1000 ? `${Math.floor(openCount / 1000)}k` : String(openCount);
            const openCountLabel = openCount === 1
                ? d.formatDashboardLabel('openCountOnce', {}, 'Opened once')
                : d.formatDashboardLabel('openCountMany', { count: openCount }, `Opened ${openCount} times`);
            openCountBadge.title = openCountLabel;
            openCountBadge.setAttribute('aria-label', openCountLabel);
            row.appendChild(openCountBadge);
        }

        // News from a feed the reader chose to watch. The count badge, and the
        // way to the headlines behind it, stay for as long as the news is unread.
        // While the news window is open the row also calls attention to itself:
        // a pulse, a stripe, a bold name and the newest headline. Once it has
        // closed the row is quiet but still clickable; the news itself stays
        // until the bookmark is opened.
        const news = d.feedWatch?.newsFor?.(bookmark) || null;
        const newsPhase = news ? d.feedWatch.windowPhase() : 'none';
        const showNews = Boolean(news);
        const loudNews = showNews && (newsPhase === 'open' || newsPhase === 'pending');
        if (showNews) {
            if (loudNews) {
                row.classList.add('has-feed-news');
                if (news.muted) row.classList.add('is-feed-muted');
            }
            const newsBadge = document.createElement('span');
            newsBadge.className = 'bookmark-news-badge bookmark-superscript-badge';
            // A muted feed still counts, but does not pulse; neither does a quiet one.
            if (news.muted) newsBadge.classList.add('is-muted');
            if (!loudNews) newsBadge.classList.add('is-calm');
            newsBadge.textContent = news.newCount > 9 ? '9+' : String(news.newCount);
            const newsLabel = d.formatDashboardLabel('feedWatchBadge', { count: news.newCount },
                `${news.newCount} new from a watched feed`);
            newsBadge.title = newsLabel;
            newsBadge.setAttribute('aria-label', newsLabel);
            newsBadge.setAttribute('role', 'img');
            // On a touch screen the badge opens the headlines instead of the site.
            window.FeedWatchPopover?.attach(newsBadge, bookmark, openLink);
            openLink.appendChild(newsBadge);
            // The newest headline under the name; the badge already says how many,
            // so a screen reader skips it. CSS drops it where there is no room.
            const headline = loudNews ? String(news.newest?.title || '').trim() : '';
            if (headline) {
                const newsLine = document.createElement('span');
                newsLine.className = 'bookmark-news-line';
                newsLine.setAttribute('aria-hidden', 'true');
                newsLine.textContent = headline;
                openLink.classList.add('has-news-line');
                openLink.appendChild(newsLine);
            }
        }
        // A watched bookmark without news says so with a small feed glyph after
        // its name; with news the badge takes that place.
        if (!showNews && d.settings.showFeedWatchIcon !== false) {
            const icon = this.feedWatchIcon(bookmark);
            if (icon) textSpan.after(icon);
        }
        /*
         * A row that plays something says so.
         *
         * Read from the address rather than from a preview: the badge has to
         * be there when the grid draws, and a bookmark carries no field for
         * it. The card's play button asks the same question, so the two can
         * never disagree about which rows are video.
         *
         * It rides the favicon's corner, the way a video service draws play
         * over a thumbnail. The row is already a tight line -- name, response
         * time, shortcut -- and a bordered chip after the name pushed all of
         * that along for a mark that is worth a glance, not a column. The
         * corner costs the line nothing, because the icon is already there.
         *
         * With favicons off there is no corner, so the mark goes back beside
         * the name -- bare: a glyph in the accent colour, no box of its own.
         */
        if (d.settings.showVideoIcon !== false && window.VideoLinks?.isVideoLink?.(bookmark?.url)) {
            const videoBadge = document.createElement('span');
            /*
             * Not an SVG.
             *
             * The pin and the note draw a stroked icon, which needs its own
             * size and stroke rules to be visible; this one is a solid shape,
             * and at badge size it disappeared under some themes. Both forms
             * below take their colour from the element, so every theme --
             * terminal, carbon, light -- draws them the same way.
             */
            const videoLabel = d.formatDashboardLabel('videoBookmarkBadge', {}, 'Plays a video');
            videoBadge.title = videoLabel;
            videoBadge.setAttribute('aria-label', videoLabel);
            videoBadge.setAttribute('role', 'img');
            if (iconSlot) {
                // No character on the icon: the triangle is drawn in CSS and
                // sized to the icon. A character is sized by the font, and a
                // browser's minimum font size grew it -- and the disc around
                // it -- until it covered the favicon it sits on.
                videoBadge.className = 'bookmark-video-badge is-on-icon';
                iconSlot.appendChild(videoBadge);
            } else {
                videoBadge.textContent = '▶';
                videoBadge.className = 'bookmark-video-badge is-bare';
                openLink.appendChild(videoBadge);
            }
        }

        const hasNote = bookmark && String(bookmark.note || '').trim();
        if (d.settings.showNoteIcon !== false && hasNote) {
            const noteBadge = document.createElement('span');
            noteBadge.className = 'bookmark-note-badge bookmark-superscript-badge';
            const label = d.language?.t('bookmark.hasNote') || 'Has note';
            const noteText = String(bookmark.note || '').trim();
            const tooltipText = noteText.length > 200 ? noteText.slice(0, 200) + '…' : noteText;
            noteBadge.setAttribute('data-note-tooltip', tooltipText);
            noteBadge.setAttribute('role', 'img');
            noteBadge.setAttribute('aria-label', label);
            noteBadge.appendChild(d.createNoteBadgeSvg());
            openLink.appendChild(noteBadge);
        }

        // The time the reader asked to be reminded of this link, as a small clock.
        const remindBadge = d.reminders?.badgeFor?.(bookmark);
        if (remindBadge) openLink.appendChild(remindBadge);

        // Tag chips, inside the link rather than as a grid column of their own:
        // the row is a subgrid whose columns line up across every category, so a
        // new column would shift every row on the page. Off by default — a row
        // with several tags is noticeably busier, and the whole point of the
        // grid is that it stays scannable.
        d.netBadges?.decorate(row, bookmark);
        this.renderRowTags(row, openLink, bookmark);

        if (allowInlineEdit && bookmarkRef) {
            const ac = new AbortController();
            row._bookmarkLongPressAbort = ac;
            d.attachBookmarkRowLongPress(row, openLink, bookmarkRef, ac.signal);
        }
        this.restoreBookmarkRowStatus(row, bookmark);
        window.DashboardFeatured?.decorate(d, row, bookmark, categoryId);
        row.setAttribute('data-render-fp', this.bookmarkRenderFingerprint(bookmark));
    }


    /**
     * The feed glyph for a watched row, or null: a dot and two arcs in the
     * secondary text colour. Muted gets a strike, a feed that stopped or fails
     * gets a warning dot. It only informs, so the row's own taps stay as they are.
     */
    feedWatchIcon(bookmark) {
        const info = this.dash.feedWatch?.rowIconFor?.(bookmark);
        if (!info) return null;
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 12 12');
        svg.setAttribute('width', '12');
        svg.setAttribute('height', '12');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        const add = (tag, attrs) => {
            const el = document.createElementNS(NS, tag);
            Object.keys(attrs).forEach((k) => el.setAttribute(k, attrs[k]));
            svg.appendChild(el);
        };
        add('circle', { cx: '2.4', cy: '9.6', r: '1.2', fill: 'currentColor', stroke: 'none' });
        add('path', { d: 'M1.2 5.2a5.6 5.6 0 0 1 5.6 5.6' });
        add('path', { d: 'M1.2 1.4a9.4 9.4 0 0 1 9.4 9.4' });
        if (info.state === 'muted') add('path', { d: 'M1 11L11 1', class: 'bookmark-feed-icon-strike' });
        const wrap = document.createElement('span');
        wrap.className = `bookmark-feed-icon is-${info.state}`;
        wrap.setAttribute('role', 'img');
        wrap.setAttribute('aria-label', info.label);
        wrap.title = info.label;
        wrap.appendChild(svg);
        if (info.state === 'unhealthy') {
            const dot = document.createElement('span');
            dot.className = 'bookmark-feed-icon-dot';
            wrap.appendChild(dot);
        }
        return wrap;
    }

    /**
     * What the watched-news marks on a row depend on: the count, the newest
     * item (a sixth arrival keeps the count at five), the window and whether
     * this is a touch screen. Only rows with news pay for the window lookup.
     */
    feedWatchFingerprint(bookmark) {
        const watch = this.dash.feedWatch;
        const news = watch?.newsFor?.(bookmark);
        if (!news) {
            // The feed glyph shows what the row knows about the watch.
            const icon = this.dash.settings?.showFeedWatchIcon !== false ? watch?.rowIconFor?.(bookmark) : null;
            return icon ? `i:${icon.label}` : '0';
        }
        const touch = window.FeedWatchPopover?.isTouch?.() ? 't' : 'd';
        return `${news.newCount}:${news.newest?.id || ''}:${watch.windowPhase()}:${touch}`;
    }

    bookmarkRenderFingerprint(bookmark) {
        if (!bookmark) {
            return '';
        }
        const d = this.dash;
        const showIcons = d?.settings?.showIcons !== false ? '1' : '0';
        const iconEntry = window.ThemeIconStyling
            ? window.ThemeIconStyling.getThemeIconStylingEntry(d.settings)
            : { enabled: false };
        const iconStylingKey = iconEntry.enabled
            ? `${iconEntry.style}:${iconEntry.intensity}`
            : 'off';
        return [
            bookmark.url || '',
            bookmark.name || '',
            bookmark.shortcut || '',
            bookmark.category || '',
            bookmark.icon || '',
            bookmark.pinned ? '1' : '0',
            // Drawn as a card, so a row that gained or lost it is redrawn.
            bookmark.featured ? '1' : '0',
            // The mode, not just `checkStatus`: switching Periodic → Monitor
            // clears that flag and sets `monitor`, so a fingerprint reading one
            // flag stayed identical across the change and the incremental
            // renderer skipped the row — the new badge never appeared.
            window.CheckMode?.of?.(bookmark) || (bookmark.checkStatus ? 'periodic' : 'off'),
            String(bookmark.note || '').trim(),
            (bookmark.tags || []).join(','),
            String(bookmark.openCount || 0),
            // Watched news is drawn on the row, and so is the window it sits in; a
            // row whose count changed or was cleared by opening it has to be
            // redrawn by the incremental renderer.
            this.feedWatchFingerprint(bookmark),
            d?.reminders?.fingerprintFor?.(bookmark) || '0',
            showIcons,
            iconStylingKey,
        ].join('\u0001');
    }


    /**
     * The focused row's tags, as the same chip the inbox and Config rows use.
     *
     * Rendered into the link so the subgrid is untouched, and capped: past two
     * or three the chips stop being a glance and start being a second line of
     * text competing with the name.
     */
    renderRowTags(row, openLink, bookmark) {
        const d = this.dash;
        openLink.querySelector('.bookmark-tag-strip')?.remove();
        // What the row's network checks show, drawn into the same cluster as
        // the tags: problems first, then the tags, the rest as "+n".
        const nets = d.netBadges?.chipItems?.(row, bookmark) || [];
        row._netFp = d.netBadges?.fingerprint?.(row, bookmark);
        const tags = d.settings?.showRowTags === true
            ? (bookmark?.tags || []).map((t) => String(t || '').trim()).filter(Boolean)
            : [];
        if (!tags.length && !nets.length) return;

        // Tags alone keep their own limit. With checks in the cluster a
        // problem takes a place of its own, and without tags three checks fit.
        const max = Number(d.settings?.rowTagsMax) || 2;
        const cap = nets.length ? (tags.length ? max + 1 : 3) : max;
        const entries = [
            ...nets.map((item) => ({ kind: 'net', item })),
            ...tags.map((tag) => ({ kind: 'tag', tag })),
        ];
        const strip = document.createElement('span');
        strip.className = 'bookmark-tag-strip';
        // The row's aria-label already names the tags; the checks name themselves.
        if (nets.length) strip.dataset.net = 'true';
        else strip.setAttribute('aria-hidden', 'true');
        entries.slice(0, cap).forEach((entry) => {
            if (entry.kind === 'net') {
                strip.appendChild(d.netBadges.chip(entry.item));
                return;
            }
            const chip = document.createElement('span');
            chip.className = 'bookmark-tag-chip';
            chip.textContent = entry.tag;
            if (nets.length) chip.setAttribute('aria-hidden', 'true');
            window.TagColors?.paint(chip, entry.tag);
            strip.appendChild(chip);
        });
        if (entries.length > cap) {
            const hidden = entries.slice(cap);
            if (nets.length) {
                strip.appendChild(d.netBadges.moreChip(hidden));
            } else {
                const more = document.createElement('span');
                more.className = 'bookmark-tag-chip bookmark-tag-chip--more';
                more.textContent = `+${hidden.length}`;
                strip.appendChild(more);
            }
        }
        openLink.appendChild(strip);
    }

    restoreBookmarkRowStatus(row, bookmark) {
        const d = this.dash;
        if (!d.statusMonitor || !d.settings.showStatus || !this.isChecked(bookmark) || !row) {
            return;
        }
        const cached = d.statusMonitor.getCachedStatus(bookmark.url);
        if (cached) {
            const pingText = d.settings.showPing && cached.ping ? `${cached.ping}ms` : '';
            d.statusMonitor.setBookmarkStatus(row, cached.status, pingText);
            return;
        }
        const persisted = d.statusMonitor.getPersistedStatus(bookmark);
        if (persisted) {
            d.statusMonitor.setBookmarkStatus(row, persisted, '');
            return;
        }
        // No cache yet (or URL changed): run a fresh check so status color returns without page refresh.
        d.statusMonitor.refreshBookmarkStatus(bookmark.url);
    }


    resolveBookmarkReference(bookmark) {
        const d = this.dash;
        if (!bookmark) {
            return null;
        }
        const bookmarkIndex = this.resolveBookmarkIndex(bookmark);
        if (bookmarkIndex >= 0 && d.bookmarks[bookmarkIndex]) {
            return {
                scope: 'current',
                index: bookmarkIndex,
                pageId: Number(d.currentPageId),
                bookmark: d.bookmarks[bookmarkIndex],
                original: { ...d.bookmarks[bookmarkIndex] }
            };
        }

        const sourcePageId = Number(bookmark.pageId || bookmark.pageID || 0);
        if (!Number.isFinite(sourcePageId) || sourcePageId <= 0) {
            return null;
        }
        return {
            scope: 'remote',
            pageId: sourcePageId,
            bookmark,
            original: { ...bookmark }
        };
    }


    isSameBookmarkReference(bookmarkRef, candidate) {
        const d = this.dash;
        if (!bookmarkRef || !candidate) {
            return false;
        }
        const refPageId = Number(bookmarkRef.pageId || d.currentPageId);
        const candidatePageId = Number(candidate.pageId || candidate.pageID || d.currentPageId);
        if (refPageId !== candidatePageId) {
            return false;
        }
        const original = bookmarkRef.original || {};
        const originalUrl = String(original.url || '').trim();
        const originalName = String(original.name || '').trim();
        const candidateUrl = String(candidate.url || '').trim();
        const candidateName = String(candidate.name || '').trim();
        return originalUrl === candidateUrl && originalName === candidateName;
    }


    /*
     * These two lived in the inline-edit module, which loads on demand. Until
     * it had, the lazy loader answered the question with a promise, which is
     * truthy, so a tag change from the Tags popover synced its fields into
     * every bookmark in memory: the whole library briefly carried one name.
     * The tag view opens without that module, so it showed there first.
     */
    _shouldSyncBookmarkMutation(bookmarkRef, candidate, previousUrlTrimmed) {
        const d = this.dash;
        if (!bookmarkRef || !candidate) {
            return false;
        }
        const updatedPageId = Number(bookmarkRef.pageId || d.currentPageId);
        const candidatePageId = Number(candidate.pageId || candidate.pageID || 0);
        if (candidatePageId !== updatedPageId) {
            return false;
        }
        const candidateUrl = String(candidate.url || '').trim();
        return d.isSameBookmarkReference(bookmarkRef, candidate)
            || (previousUrlTrimmed && candidateUrl === previousUrlTrimmed);
    }


    _applyBookmarkMutationFields(target, source) {
        if (!target || !source) {
            return;
        }
        target.name = source.name;
        target.url = source.url;
        target.icon = source.icon;
        target.shortcut = source.shortcut;
        target.category = source.category;
        target.pinned = source.pinned;
        target.checkStatus = source.checkStatus;
        target.monitor = source.monitor;
        target.monitorIntervalMinutes = source.monitorIntervalMinutes;
        target.note = source.note || '';
        target.tags = Array.isArray(source.tags) ? [...source.tags] : [];
    }


    syncEditedBookmarkAcrossCollections(bookmarkRef, previousUrl = '') {
        const d = this.dash;
        if (!bookmarkRef || !bookmarkRef.bookmark) {
            return;
        }
        const updated = bookmarkRef.bookmark;
        const updatedPageId = Number(bookmarkRef.pageId || d.currentPageId);
        const previousUrlTrimmed = String(previousUrl || '').trim();
        const updatedUrlTrimmed = String(updated.url || '').trim();

        const syncList = (list) => {
            if (!Array.isArray(list)) {
                return;
            }
            list.forEach((bookmark) => {
                if (!d._shouldSyncBookmarkMutation(bookmarkRef, bookmark, previousUrlTrimmed)) {
                    return;
                }
                d._applyBookmarkMutationFields(bookmark, updated);
            });
        };

        if (updatedPageId === Number(d.currentPageId)) {
            syncList(d.bookmarks);
        }
        syncList(d.allBookmarks);
        // The kept bookmarks are held in their own array (see loadAllBookmarks),
        // so an edit that skipped it left search offering the old name until the
        // next full load.
        syncList(d.unsortedBookmarks);

        if (updatedUrlTrimmed && previousUrlTrimmed && updatedUrlTrimmed !== previousUrlTrimmed) {
            bookmarkRef.original.url = updated.url;
        }
        bookmarkRef.original.name = updated.name;
        bookmarkRef.original.shortcut = updated.shortcut;
        bookmarkRef.original.category = updated.category;
        bookmarkRef.original.note = updated.note || '';
        bookmarkRef.original.tags = Array.isArray(updated.tags) ? [...updated.tags] : [];
    }


    removeBookmarkFromAllBookmarks(bookmarkRef) {
        const d = this.dash;
        if (!bookmarkRef) {
            return;
        }
        const pageId = Number(bookmarkRef.pageId || d.currentPageId);
        // Both cross-page arrays: the kept bookmarks live apart from
        // allBookmarks, and a delete that only walked one of them left the
        // other still offering the row.
        [d.allBookmarks, d.unsortedBookmarks].forEach((list) => {
            if (!Array.isArray(list)) {
                return;
            }
            for (let i = list.length - 1; i >= 0; i -= 1) {
                const candidate = list[i];
                const candidatePageId = Number(candidate?.pageId || candidate?.pageID || 0);
                if (candidatePageId !== pageId) {
                    continue;
                }
                if (this.isSameBookmarkReference(bookmarkRef, candidate)) {
                    list.splice(i, 1);
                }
            }
        });
    }


    /**
     * Drop a bookmark from every in-memory copy the dashboard holds, matched by
     * page and URL rather than by array index.
     *
     * The health view deletes through its own endpoint and hands back only a
     * pageId + URL — it has no live reference into d.bookmarks, and the index in
     * its (possibly minutes-old) report cannot be trusted to still point at the
     * same row. Matching on the URL is what lets a delete made in that view
     * reach the dashboard grid without a page reload.
     */
    removeBookmarkByUrl(pageId, url) {
        const d = this.dash;
        const key = String(url || '').trim();
        if (!key) return false;
        const pid = Number(pageId);
        let removed = false;

        const purge = (list) => {
            if (!Array.isArray(list)) return;
            for (let i = list.length - 1; i >= 0; i -= 1) {
                const candidate = list[i];
                const candidatePid = Number(candidate?.pageId ?? candidate?.pageID ?? d.currentPageId);
                if (Number.isFinite(pid) && candidatePid !== pid) continue;
                if (String(candidate?.url || '').trim() === key) {
                    list.splice(i, 1);
                    removed = true;
                }
            }
        };

        // Only touch d.bookmarks when it is the page being edited, so a delete on
        // another page does not disturb the current view's array.
        if (Number.isFinite(pid) && Number(d.currentPageId) === pid) {
            purge(d.bookmarks);
        }
        purge(d.allBookmarks);
        purge(d.unsortedBookmarks);
        return removed;
    }

    restoreBookmarkInAllBookmarks(bookmark, pageId) {
        const d = this.dash;
        if (!bookmark) {
            return;
        }
        const pid = Number(pageId || d.currentPageId);
        /*
         * Back where it came from, which for a kept bookmark is not
         * allBookmarks.
         *
         * The two arrays are split by page on load precisely so the dashboard's
         * surfaces cannot see the unsorted page; an undone delete that pushed a
         * kept bookmark into allBookmarks would put it on all of them at once,
         * and nothing would take it out again until the next full load.
         */
        const list = window.UnsortedPage?.isUnsorted?.({ pageId: pid })
            ? d.unsortedBookmarks
            : d.allBookmarks;
        if (!Array.isArray(list)) {
            return;
        }
        const ref = {
            bookmark,
            pageId: pid,
            original: { ...bookmark },
            scope: 'current',
            index: -1
        };
        const exists = list.some((candidate) => (
            d._shouldSyncBookmarkMutation(ref, candidate, String(bookmark.url || '').trim())
        ));
        if (!exists) {
            list.push({ ...bookmark, pageId: pid });
        }
    }


    findBookmarkIndexByReference(list, bookmarkRef) {
        const original = bookmarkRef?.original || {};
        const originalUrl = String(original.url || '').trim();
        const originalName = String(original.name || '').trim();
        const originalShortcut = String(original.shortcut || '').trim().toUpperCase();
        const originalCategory = String(original.category || '').trim();

        let index = list.findIndex((bookmark) => {
            return String(bookmark?.url || '').trim() === originalUrl
                && String(bookmark?.name || '').trim() === originalName
                && String(bookmark?.shortcut || '').trim().toUpperCase() === originalShortcut
                && String(bookmark?.category || '').trim() === originalCategory;
        });
        if (index >= 0) return index;

        index = list.findIndex((bookmark) => {
            return String(bookmark?.url || '').trim() === originalUrl
                && String(bookmark?.name || '').trim() === originalName;
        });
        if (index >= 0) return index;

        return list.findIndex((bookmark) => String(bookmark?.url || '').trim() === originalUrl);
    }


    createBookmarkElement(bookmark, categoryId, allowInlineEdit = true) {
        const row = document.createElement('div');
        this.populateBookmarkRowView(row, bookmark, categoryId, allowInlineEdit);
        return row;
    }


    createRecentBookmarkElement(bookmark) {
        const d = this.dash;
        const link = document.createElement('a');
        const safeHref = d.safeBookmarkOpenHref(bookmark.url);
        link.href = safeHref || '#';
        link.className = 'bookmark-link recent-bookmark-link';

        const displayLabel = this.bookmarkDisplayLabel(bookmark);
        const textWrapper = document.createElement('span');
        textWrapper.className = 'bookmark-text recent-bookmark-text';
        textWrapper.textContent = displayLabel;
        // The meta line beside this shows the category, so the counts are new
        // information here — unlike the recent-opened modal, which prints its
        // own recency and open count on every row.
        if (!d.preview?.cardsEnabled?.()) {
            textWrapper.title = this.bookmarkRowTitle(bookmark);
        }
        link.appendChild(textWrapper);

        const meta = document.createElement('span');
        meta.className = 'bookmark-shortcut recent-bookmark-meta';
        meta.textContent = bookmark.category || d.configLabel('noCategory', 'No category');
        link.appendChild(meta);

        if (window.opensInNewTab(d.settings)) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
        }

        const recordOpen = () => d.recordBookmarkOpened(
            bookmark,
            this.resolveBookmarkIndex(bookmark)
        );
        link.addEventListener('click', (e) => {
            if (!safeHref) {
                e.preventDefault();
                return;
            }
            recordOpen();
        });
        link.addEventListener('auxclick', (e) => {
            if (e.button === 1) {
                if (!safeHref) {
                    e.preventDefault();
                    return;
                }
                recordOpen();
            }
        });

        return link;
    }

    static OPEN_TABS_CAP = 15;
    static OPEN_LAST_DEFAULT = 5;
    static RECENT_MODAL_DISPLAY_LIMIT = 10;


    syncBookmarkMetadataAcrossViews(updatedBookmark, pageId) {
        const d = this.dash;
        if (!updatedBookmark) {
            return;
        }

        const pid = Number(pageId);
        const key = this.canonicalBookmarkURLKey(updatedBookmark.url || '');
        if (!key) {
            return;
        }

        const count = updatedBookmark.openCount;
        const opened = updatedBookmark.lastOpened;
        const log = Array.isArray(updatedBookmark.openLog) ? updatedBookmark.openLog : null;

        if (pid === Number(d.currentPageId) && Array.isArray(d.bookmarks)) {
            d.bookmarks.forEach((bm) => {
                if (this.canonicalBookmarkURLKey(bm.url) === key) {
                    bm.openCount = count;
                    bm.lastOpened = opened;
                    if (log) bm.openLog = log.slice();
                }
            });
        }

        if (Array.isArray(d.allBookmarks)) {
            d.allBookmarks.forEach((bm) => {
                const bmPageId = Number(bm.pageId || bm.pageID || 0);
                if (bmPageId !== pid) {
                    return;
                }
                if (this.canonicalBookmarkURLKey(bm.url) !== key) {
                    return;
                }
                bm.openCount = count;
                bm.lastOpened = opened;
                if (log) bm.openLog = log.slice();
            });
        }
    }




    syncBookmarkGridA11y() {
        const d = this.dash;
        const grid = this.getBookmarkGridElement();
        if (!grid || grid.getAttribute('role') !== 'grid') {
            return;
        }

        // Exactly one row has to be reachable by Tab. Every row is built with
        // tabIndex -1 for the roving tab stop, and KeyboardNavigation only hands
        // one of them a 0 once it has walked the grid — which it does on the
        // first arrow key, not on a render. So from the first paint until an
        // arrow key was pressed, Tab skipped the entire grid: fourteen bookmarks
        // and no way into them from the keyboard. This runs on every render, so
        // it is the one place that can promise it.
        const openLinks = [...grid.querySelectorAll('.bookmark-link a.bookmark-open')];
        if (openLinks.length && !openLinks.some((link) => link.tabIndex === 0)) {
            // The row the cursor is on when there is one, not simply the first:
            // a full render rebuilds every row at -1, and putting the stop back
            // on row 0 would walk the tab position away from where the user was
            // every time anything on the page changed. The `keyboard-selected`
            // class is no use here — KeyboardNavigation re-applies it after this
            // runs — but its index survives the render, and it re-syncs anyway
            // on its next update, so an off-by-one against a show-more toggle
            // corrects itself.
            const cursor = d.keyboardNavigation?.currentIndex ?? -1;
            const target = (cursor >= 0 && openLinks[cursor]) || openLinks[0];
            target.tabIndex = 0;
        }

        const rowgroups = grid.querySelectorAll('.category[role="rowgroup"]');
        let totalRows = 0;
        rowgroups.forEach((group) => {
            const rows = group.querySelectorAll('.bookmark-link[data-bookmark-url]');
            // aria-rowcount belongs to the grid, not to a rowgroup — the role
            // does not carry it, so a per-category count was written and then
            // ignored.
            group.removeAttribute('aria-rowcount');
            // aria-colindex/colcount are constant — one column, always — so they
            // are stamped once in populateBookmarkRowView instead. Setting them
            // here meant a querySelector per row on every render, every
            // incremental render, every tag-filter change and every keyboard
            // rebuild, to write the same two values back.
            //
            // The index counts through the whole grid rather than restarting per
            // category: it is read against the grid's aria-rowcount, so starting
            // over made the first row of every category "row 1 of 14".
            rows.forEach((row, idx) => {
                row.setAttribute('aria-rowindex', String(totalRows + idx + 1));
            });
            totalRows += rows.length;
        });

        grid.setAttribute('aria-rowcount', String(totalRows));
        const layoutCols = typeof d.getEffectiveColumnsPerRow === 'function'
            ? d.getEffectiveColumnsPerRow()
            : 1;
        grid.setAttribute('aria-colcount', String(Math.max(1, layoutCols)));
        grid.setAttribute(
            'aria-label',
            d.language?.t('dashboard.bookmarksGridLabel') || 'Bookmarks'
        );

        // Runs on every render, so it is where the live status line can notice
        // the grid changed size. It rewrites nothing when the text is the same.
        d.updateMiniStatusLine?.();
        this.syncBookmarkGridLegend(grid);
    }

    /**
     * The key legend under the grid.
     *
     * Health and inbox have carried one under their feed since they were built.
     * The dashboard had none, so the only way to learn the keys was the cheat
     * sheet behind `!` — but the dashboard is also the shortest view, and a
     * ten-entry legend under seven bookmarks reads as clutter rather than help.
     *
     * So it is grouped into three lines, on for fresh installs, and the rows
     * that presume the keyboard is in use (`more`) stay hidden until it is:
     * KeyboardNavigation stamps data-grid-keys on <body> at the first cursor
     * move and clears it again on Enter, when the reader has arrived where
     * they were going. Shift+H switches the whole legend off and on.
     *
     * Rebuilt only when the text changes: this runs on every render, and the
     * legend is constant unless the language does.
     */
    syncBookmarkGridLegend(grid) {
        const d = this.dash ?? this;
        const host = grid?.parentElement;
        if (!grid || !host || !window.KeyboardViewLegends) {
            return;
        }
        // Existing installs keep it off: it is on only where it was switched
        // on or the install is new.
        if (d.settings?.showGridKeyLegend !== true) {
            host.querySelector(':scope > .dashboard-legend')?.remove();
            return;
        }
        const rows = window.KeyboardViewLegends.DASHBOARD_VIEW;
        // One wrapping line, in the order of the rows (their priority): what fits on
        // the first row is what matters most. The rows that presume the keyboard
        // wait until the cursor has moved.
        const spans = rows.map((row) => {
            const label = d.formatDashboardLabel?.(row.legendKey, {}, row.fallback) ?? row.fallback;
            const more = row.more ? ' class="dashboard-legend-more"' : '';
            return `<span${more}><kbd>${d.escapeHtml(row.keys)}</kbd> ${d.escapeHtml(label)}</span>`;
        }).join('');
        const html = `<span class="dashboard-legend-line">${spans}</span>`;
        let legend = host.querySelector(':scope > .dashboard-legend');
        if (!legend) {
            legend = document.createElement('p');
            legend.className = 'dashboard-legend';
            // Decorative twice over: every key is in the cheat sheet, and the
            // rows themselves announce what they do.
            legend.setAttribute('aria-hidden', 'true');
            grid.after(legend);
        }
        if (legend.dataset.rendered !== html) {
            legend.innerHTML = html;
            legend.dataset.rendered = html;
        }
    }

    /**
     * Same sort/filter as {@link getRecentBookmarks}, then drops rows without a URL.
     * Pass the same bookmark array you would pass to {@link getRecentBookmarks} (page-local:
     * `d.bookmarks`, not `d.allBookmarks`).
     */

    bookmarkCellId(bookmark, bookmarkIndex, categoryId) {
        const d = this.dash;
        const pageId = Number(d.currentPageId) || 0;
        const cat = String(categoryId ?? 'x').replace(/[^a-zA-Z0-9_-]/g, '') || 'x';
        if (bookmarkIndex >= 0) {
            return `bookmark-cell-p${pageId}-${cat}-i${bookmarkIndex}`;
        }
        const url = String(bookmark?.url || '').trim();
        const seed = url || String(bookmark?.name || 'bookmark');
        return `bookmark-cell-p${pageId}-${cat}-u${this._hashForA11yId(seed)}`;
    }


    _hashForA11yId(value) {
        const str = String(value || '');
        let hash = 0;
        for (let i = 0; i < str.length; i += 1) {
            hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
        }
        return Math.abs(hash).toString(36) || '0';
    }


    getBookmarkGridElement() {
        const root = document.getElementById('dashboard-layout');
        if (!root) {
            return null;
        }
        return root;
    }


    async showMovePopover(anchorEl, bookmark, bookmarkIndex) {
        const d = this.dash;
        if (d._movePopoverCleanup) {
            d._movePopoverCleanup();
            d._movePopoverCleanup = null;
            return;
        }
        /*
         * A bookmark from another page -- a tag view or smart collection row.
         * The list below is this page's categories and moves by this page's
         * index, so it would have filed the bookmark under a category it
         * cannot reach. The tag filter's move knows other pages: it offers
         * pages only, and moves the bookmark from where it is.
         */
        const remoteRef = this.resolveBookmarkReference(bookmark);
        if (remoteRef?.scope === 'remote' && d.tagFilter?.showTagFilterBulkMovePopover) {
            d.tagFilter.showTagFilterBulkMovePopover(anchorEl, {
                refs: [remoteRef],
                onMoveToPage: async (id) => {
                    await d.tagFilter.bulkMoveTagFilterToPage(id, [remoteRef]);
                    d.renderDashboard?.({ animate: false });
                },
                onMoveToCategory: (id) => d.applyBookmarkCategoryMove?.([remoteRef], id, { count: 1 }),
            });
            return;
        }
        /*
         * Which press this is, claimed before the await below.
         *
         * The guard above is the only thing stopping two popovers, and it is
         * checked before the one await in this function -- the fetch for the
         * Unsorted page id, taken once per session. Two presses that both start
         * before it resolves both find _movePopoverCleanup still null, both
         * reach document.body.appendChild, and both register a capture-phase
         * keydown listener; only the second is stored, so one Escape closes one
         * of them and the survivor goes on swallowing Escape and the arrows for
         * the rest of the session. Holding Shift+M down is enough.
         *
         * So a newer press supersedes an older one that has not drawn yet --
         * the same generation guard loadPageBookmarks uses for its own loads.
         */
        const openId = (d._movePopoverOpenId || 0) + 1;
        d._movePopoverOpenId = openId;
        this._closeDeletePopover();
        this._closeTagPopover();

        const t = (key, fallback) => {
            const val = d.language?.t ? d.language.t(key) : null;
            return (val && val !== key) ? val : fallback;
        };

        const realCategories = (d.categories || []).filter(c => !c.isSmartCollection);
        const otherPages = (d.pages || []).filter(p => String(p.id) !== String(d.currentPageId));

        const pop = document.createElement('div');
        pop.id = 'move-popover';
        pop.className = 'move-popover';
        pop.setAttribute('role', 'listbox');
        pop.setAttribute('aria-label', t('dashboard.movePopoverTitle', 'Move to…'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = t('dashboard.movePopoverTitle', 'Move to…');
        pop.appendChild(header);

        const currentCategoryIds = this.collectBookmarkCategoryIds([bookmark]);
        const currentHint = document.createElement('div');
        currentHint.className = 'move-popover-current-hint';
        currentHint.textContent = this.formatMovePopoverCurrentCategoriesHint(currentCategoryIds);
        pop.appendChild(currentHint);

        const items = [];

        if (realCategories.length > 0) {
            const catLabel = document.createElement('div');
            catLabel.className = 'move-popover-section-label';
            catLabel.textContent = t('dashboard.movePopoverCategorySection', 'Category');
            pop.appendChild(catLabel);

            realCategories.forEach(cat => {
                const isCurrent = currentCategoryIds.has(String(cat.id));
                const item = document.createElement('div');
                item.className = 'move-popover-item' + (isCurrent ? ' is-current' : '');
                item.setAttribute('role', 'option');
                item.setAttribute('data-type', 'category');
                item.setAttribute('data-id', String(cat.id));
                item.setAttribute('aria-selected', String(isCurrent));

                const check = document.createElement('span');
                check.className = 'move-popover-check';
                check.textContent = isCurrent ? '✓' : '';
                item.appendChild(check);

                const label = document.createElement('span');
                label.textContent = cat.name;
                item.appendChild(label);

                pop.appendChild(item);
                items.push(item);
            });
        }

        if (otherPages.length > 0) {
            const divider = document.createElement('div');
            divider.className = 'move-popover-divider';
            pop.appendChild(divider);

            const pageLabel = document.createElement('div');
            pageLabel.className = 'move-popover-section-label';
            pageLabel.textContent = t('dashboard.movePopoverPageSection', 'Page');
            pop.appendChild(pageLabel);

            otherPages.forEach(page => {
                const item = document.createElement('div');
                item.className = 'move-popover-item';
                item.setAttribute('role', 'option');
                item.setAttribute('data-type', 'page');
                item.setAttribute('data-id', String(page.id));
                item.setAttribute('aria-selected', 'false');

                const check = document.createElement('span');
                check.className = 'move-popover-check';
                check.textContent = '';
                item.appendChild(check);

                const label = document.createElement('span');
                label.textContent = page.name;
                item.appendChild(label);

                pop.appendChild(item);
                items.push(item);
            });
        }

        // Fetched once per session and cached on d -- same pattern as the
        // Keep action in dashboard-inbox.js, both need "the id of the
        // Unsorted page" and neither should pay for a GET on every popover open.
        if (!d._unsortedPage) {
            try {
                const res = await fetch('/api/unsorted');
                if (res.ok) {
                    const data = await res.json();
                    d._unsortedPage = data.page;
                }
            } catch (_error) {
                // Best effort -- Unsorted just doesn't appear as a target this
                // time; Move to... still works for categories and other pages.
            }
        }

        if (d._unsortedPage && String(d._unsortedPage.id) !== String(d.currentPageId)) {
            const divider = document.createElement('div');
            divider.className = 'move-popover-divider';
            pop.appendChild(divider);

            const item = document.createElement('div');
            item.className = 'move-popover-item';
            item.setAttribute('role', 'option');
            item.setAttribute('data-type', 'page');
            item.setAttribute('data-id', String(d._unsortedPage.id));
            item.setAttribute('aria-selected', 'false');

            const check = document.createElement('span');
            check.className = 'move-popover-check';
            item.appendChild(check);

            const label = document.createElement('span');
            label.textContent = t('dashboard.unsortedPageName', 'Unsorted');
            item.appendChild(label);

            pop.appendChild(item);
            items.push(item);
        }

        if (items.length === 0) return;
        // Someone pressed again while the fetch above was in flight: that press
        // is the one drawing a popover, and this one stops here.
        if (d._movePopoverOpenId !== openId) return;

        document.body.appendChild(pop);
        this._positionActionPopoverBeside(pop, anchorEl);
        window.FocusTrapUtils?.syncDashboardInert?.();
        window.dashboardInstance?.keyboardNavigation?.clearSelection?.({ restoreFocus: false });

        const previousFocus = document.activeElement;
        let focusedIdx = items.findIndex(i => i.classList.contains('is-current'));
        if (focusedIdx < 0) focusedIdx = 0;

        const setFocus = (idx) => {
            this._focusActionPopoverItem(items, idx);
            focusedIdx = idx;
        };
        setFocus(focusedIdx);

        let unbindOutside = null;
        let unbindPosition = null;
        const close = () => {
            if (pop.parentNode) {
                pop.remove();
            }
            this._restoreActionPopoverFocus(previousFocus, anchorEl, bookmarkIndex);
            unbindPosition?.();
            unbindPosition = null;
            document.removeEventListener('keydown', onKey, true);
            unbindOutside?.();
            unbindOutside = null;
            if (d._movePopoverCleanup === close) {
                d._movePopoverCleanup = null;
            }
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        unbindPosition = this._attachActionPopoverPositioning(pop, anchorEl);
        d._movePopoverCleanup = close;

        const confirm = (item) => {
            const type = item.getAttribute('data-type');
            const id = item.getAttribute('data-id');
            if (type === 'category' && item.classList.contains('is-current')) {
                return;
            }
            close();
            if (type === 'category') {
                this._quickMoveToCategory(bookmark, id);
            } else if (type === 'page') {
                // The full reference: without the source row's address the
                // server drops its network checks and re-sends its reminder.
                const bookmarkRef = this.resolveBookmarkReference(bookmark)
                    || { index: bookmarkIndex, scope: 'current' };
                d._moveBookmarkToPage(bookmarkRef, { ...bookmark }, Number(id), anchorEl);
            }
        };

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx + 1) % items.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx - 1 + items.length) % items.length); return; }
            if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (items[focusedIdx]) confirm(items[focusedIdx]); return; }
        };

        items.forEach((item, idx) => {
            item.addEventListener('mouseenter', () => setFocus(idx));
            item.addEventListener('click', () => confirm(item));
        });

        document.addEventListener('keydown', onKey, true);
        unbindOutside = this._bindActionPopoverOutsideClose(pop, close, { anchorEl });
        requestAnimationFrame(() => setFocus(focusedIdx));
    }


    showTagPopover(anchorEl, bookmark, bookmarkIndex) {
        const d = this.dash;
        if (d._tagPopoverCleanup) {
            d._tagPopoverCleanup();
            d._tagPopoverCleanup = null;
            return;
        }
        this._closeMovePopover();
        this._closeDeletePopover();

        const bookmarkRef = this.resolveBookmarkReference(bookmark);
        if (!bookmarkRef?.bookmark || !anchorEl) {
            return;
        }

        const t = (key, fallback) => {
            const val = d.language?.t ? d.language.t(key) : null;
            return (val && val !== key) ? val : fallback;
        };

        const pop = document.createElement('div');
        pop.id = 'tag-popover';
        pop.className = 'move-popover tag-popover';
        pop.setAttribute('role', 'listbox');
        pop.setAttribute('tabindex', '-1');
        pop.setAttribute('aria-activedescendant', '');
        pop.setAttribute('aria-label', t('dashboard.tagPopoverTitle', 'Tags…'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = t('dashboard.tagPopoverTitle', 'Tags…');
        pop.appendChild(header);

        const bookmarkName = String(bookmarkRef.bookmark.name || bookmarkRef.bookmark.url || '').trim();
        const nameHint = document.createElement('div');
        nameHint.className = 'move-popover-current-hint tag-popover-bookmark-name';
        nameHint.textContent = bookmarkName || '—';
        pop.appendChild(nameHint);

        const tagsHint = document.createElement('div');
        tagsHint.className = 'tag-popover-current-tags';
        pop.appendChild(tagsHint);

        const emptyHint = document.createElement('div');
        emptyHint.className = 'tag-popover-empty-hint';
        emptyHint.hidden = true;
        pop.appendChild(emptyHint);

        const items = [];
        const tagRows = this._collectRankedTagsForPopover(bookmarkRef.bookmark);

        /*
         * What the engine would tag this row, above the full list.
         *
         * Config, the inbox, Kept and the bookmark form all offer it; the one
         * place a bookmark is tagged straight from the grid did not. Taking
         * one is the same click as any other row here.
         */
        /*
         * The Suggested section is always there, so a search has somewhere to
         * say what it is doing. It opens with what is already known, looks
         * the site up (catalogue, then online) if that is nothing, and offers
         * Read page when the lookup finds nothing either. Progress is shown
         * here rather than on the overlay, which would cover the popover.
         */
        const suggested = document.createElement('div');
        suggested.className = 'tag-popover-suggested';
        const suggestedLabel = document.createElement('div');
        suggestedLabel.className = 'move-popover-section-label';
        suggestedLabel.textContent = t('dashboard.tagPopoverSuggestedSection', 'Suggested');
        const suggestedBody = document.createElement('div');
        suggested.append(suggestedLabel, suggestedBody);
        pop.appendChild(suggested);

        const sourceOf = (offer) => {
            const kind = offer?.reason?.kind;
            if (kind === 'app') return String(offer.reason.app || '');
            if (kind === 'home') return t('dashboard.tagSourceHome', 'your home network');
            if (kind === 'online') return t('dashboard.tagSourceOnline', 'Wikidata');
            if (kind === 'catalogue') return t('dashboard.tagSourceCatalogue', 'catalogue');
            if (kind === 'text') return t('dashboard.tagSourcePage', 'the page');
            if (kind === 'rule') return t('dashboard.tagSourceRule', 'your rule');
            return t('dashboard.tagSourceYours', 'your tags');
        };
        const offerItem = (offer) => {
            const item = document.createElement('div');
            item.className = 'move-popover-item tag-popover-suggested-item';
            item.id = `tag-popover-sugg-${offer.tag.replace(/[^a-z0-9_-]/g, '-')}`;
            item.setAttribute('role', 'option');
            item.setAttribute('data-tag', offer.tag);
            item.setAttribute('aria-selected', 'false');
            const check = document.createElement('span');
            check.className = 'move-popover-check';
            const text = document.createElement('span');
            text.className = 'tag-popover-item-label';
            text.textContent = `#${offer.tag}`;
            const source = document.createElement('span');
            source.className = 'tag-popover-item-source';
            source.textContent = sourceOf(offer);
            item.append(check, text, source);
            return item;
        };
        const statusRow = (text, { bar = false } = {}) => {
            const row = document.createElement('div');
            row.className = 'tag-popover-status';
            row.setAttribute('role', 'status');
            const words = document.createElement('span');
            words.textContent = text;
            row.appendChild(words);
            if (bar) {
                const track = document.createElement('span');
                track.className = 'tag-popover-status-bar';
                row.appendChild(track);
            }
            return row;
        };
        const readPageItem = () => {
            const item = document.createElement('div');
            item.className = 'move-popover-item tag-popover-action';
            item.id = 'tag-popover-read-page';
            item.setAttribute('role', 'option');
            item.setAttribute('data-action', 'read-page');
            const check = document.createElement('span');
            check.className = 'move-popover-check';
            check.textContent = '⌕';
            const text = document.createElement('span');
            text.className = 'tag-popover-item-label';
            text.textContent = t('dashboard.tagPopoverReadPage', 'Read page');
            item.append(check, text);
            return item;
        };

        const initialOffers = (window.TagSuggestLive?.forDashBookmark?.(d, bookmarkRef.bookmark) || []).slice(0, 3);
        // How many of `items` (at its start) belong to Suggested.
        let suggestedCount = 0;
        initialOffers.forEach((offer) => {
            const item = offerItem(offer);
            suggestedBody.appendChild(item);
            items.push(item);
            suggestedCount += 1;
        });

        if (tagRows.length > 0) {
            const sectionLabel = document.createElement('div');
            sectionLabel.className = 'move-popover-section-label';
            sectionLabel.textContent = t('dashboard.tagPopoverAllTagsSection', 'All tags');
            pop.appendChild(sectionLabel);

            tagRows.forEach(({ tag, count }) => {
                const item = document.createElement('div');
                item.className = 'move-popover-item';
                item.id = `tag-popover-opt-${tag.replace(/[^a-z0-9_-]/g, '-')}`;
                item.setAttribute('role', 'option');
                item.setAttribute('data-tag', tag);
                item.setAttribute('aria-selected', 'false');

                const check = document.createElement('span');
                check.className = 'move-popover-check';
                check.textContent = '';
                item.appendChild(check);

                const label = document.createElement('span');
                label.className = 'tag-popover-item-label';
                label.textContent = `#${tag}`;
                item.appendChild(label);

                if (count > 0) {
                    const meta = document.createElement('span');
                    meta.className = 'tag-popover-item-meta';
                    meta.textContent = count === 1
                        ? t('dashboard.tagPopoverCountOne', '1 bookmark')
                        : t('dashboard.tagPopoverCountMany', '{count} bookmarks').replace('{count}', String(count));
                    item.appendChild(meta);
                }

                pop.appendChild(item);
                items.push(item);
            });
        } else {
            emptyHint.hidden = false;
            emptyHint.textContent = t(
                'dashboard.tagPopoverLibraryEmpty',
                'No tags yet — add tags in config → bookmarks'
            );
        }

        document.body.appendChild(pop);
        this._positionActionPopoverBeside(pop, anchorEl);
        window.FocusTrapUtils?.syncDashboardInert?.();
        window.dashboardInstance?.keyboardNavigation?.clearSelection?.({ restoreFocus: false });

        const previousFocus = document.activeElement;
        let focusedIdx = 0;

        const bookmarkHasTag = (tag) => (bookmarkRef.bookmark.tags || [])
            .map((raw) => String(raw || '').trim().toLowerCase())
            .filter(Boolean)
            .includes(tag);

        const syncTagItemStates = () => {
            items.forEach((item) => {
                // Read page is an action, not a tag: no tick to keep in step.
                if (item.hasAttribute('data-action')) return;
                const tag = item.getAttribute('data-tag') || '';
                const onBookmark = bookmarkHasTag(tag);
                item.classList.toggle('is-current', onBookmark);
                item.setAttribute('aria-selected', String(onBookmark));
                const check = item.querySelector('.move-popover-check');
                if (check) {
                    check.textContent = onBookmark ? '✓' : '';
                }
            });
            this._renderTagPopoverCurrentTags(tagsHint, bookmarkRef.bookmark, t);
        };

        syncTagItemStates();

        const setFocus = (idx) => {
            if (!items.length) {
                pop.removeAttribute('aria-activedescendant');
                return;
            }
            focusedIdx = ((idx % items.length) + items.length) % items.length;
            const target = items[focusedIdx];
            items.forEach((el, i) => {
                el.classList.toggle('is-focused', i === focusedIdx);
            });
            pop.setAttribute('aria-activedescendant', target.id);
            target.scrollIntoView({ block: 'nearest' });
            pop.focus({ preventScroll: true });
        };

        const trapPopoverFocus = () => {
            const active = document.activeElement;
            if (active instanceof HTMLElement && !pop.contains(active)) {
                active.blur();
            }
            if (items.length > 0) {
                setFocus(focusedIdx);
            } else {
                pop.focus({ preventScroll: true });
            }
        };

        // Open at the top of the list: the header, the tags already on the row
        // and the suggestions are what to read first. Starting on the row's
        // own first tag scrolled a long library down to it and hid all three;
        // the ✓ already marks which tags the row has.
        focusedIdx = 0;

        let unbindOutside = null;
        let unbindPosition = null;
        let toggleInFlight = false;
        // Whether the reader has moved the cursor themselves (keys or mouse).
        let readerMoved = false;

        const close = () => {
            if (pop.parentNode) {
                pop.remove();
            }
            this._restoreActionPopoverFocus(previousFocus, anchorEl, bookmarkIndex);
            unbindPosition?.();
            unbindPosition = null;
            document.removeEventListener('keydown', onKey, true);
            unbindOutside?.();
            unbindOutside = null;
            if (d._tagPopoverCleanup === close) {
                d._tagPopoverCleanup = null;
            }
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        unbindPosition = this._attachActionPopoverPositioning(pop, anchorEl);
        d._tagPopoverCleanup = close;

        const toggleTag = async (item, { advance = false } = {}) => {
            if (item?.getAttribute('data-action') === 'read-page') {
                void readPage();
                return false;
            }
            const tag = String(item?.getAttribute('data-tag') || '').trim().toLowerCase();
            if (!tag || toggleInFlight) {
                return false;
            }
            toggleInFlight = true;
            try {
                const ok = await this._quickToggleBookmarkTag(bookmarkRef, tag, anchorEl);
                if (ok) {
                    syncTagItemStates();
                    if (advance && items.length > 1) {
                        setFocus(focusedIdx + 1);
                    } else {
                        trapPopoverFocus();
                    }
                }
                return ok;
            } finally {
                toggleInFlight = false;
            }
        };

        const onKey = (e) => {
            if (!document.getElementById('tag-popover')) {
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
                return;
            }
            if (!items.length) {
                return;
            }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopImmediatePropagation();
                readerMoved = true;
                setFocus(focusedIdx + 1);
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopImmediatePropagation();
                readerMoved = true;
                setFocus(focusedIdx - 1);
                return;
            }
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (items[focusedIdx]) {
                    void toggleTag(items[focusedIdx], { advance: true });
                }
            }
        };

        // By the item, not its place: Suggested can grow or shrink after the
        // popover opens, and every index after it moves.
        const wire = (item) => {
            item.addEventListener('mouseenter', () => {
                readerMoved = true;
                setFocus(items.indexOf(item));
            });
            item.addEventListener('click', (e) => {
                e.preventDefault();
                void toggleTag(item, { advance: false });
            });
        };
        items.forEach(wire);

        /*
         * Put new rows into Suggested: nodes are what it shows (a status line
         * is not something to land on), focusable the ones the keyboard
         * reaches. The focus stays on the row it was on.
         */
        const setSuggested = (nodes, focusable = []) => {
            const current = items[focusedIdx] || null;
            items.splice(0, suggestedCount, ...focusable);
            suggestedCount = focusable.length;
            suggestedBody.replaceChildren(...nodes);
            focusable.forEach(wire);
            syncTagItemStates();
            // Untouched, the popover's first row is the one to land on -- now
            // a suggestion, or Read page. Once the reader has moved, they stay
            // where they went.
            const at = current ? items.indexOf(current) : -1;
            focusedIdx = readerMoved && at >= 0 ? at : 0;
            if (items.length) setFocus(focusedIdx);
        };
        const showOffers = (offers) => {
            const rows = offers.map(offerItem);
            setSuggested(rows, rows);
        };
        const offerReadPage = () => {
            const row = readPageItem();
            setSuggested([row], [row]);
        };

        const url = String(bookmarkRef.bookmark.url || '').trim();
        const live = window.TagSuggestLive;
        const readPage = async () => {
            setSuggested([statusRow(t('dashboard.tagPopoverReading', 'Reading the page…'), { bar: true })]);
            let keywords = [];
            try {
                const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
                const res = await fetcher(`/api/bookmark-preview?refresh=1&url=${encodeURIComponent(url)}`);
                const preview = res.ok ? await res.json() : null;
                keywords = Array.isArray(preview?.keywords) ? preview.keywords : [];
            } catch {
                keywords = [];
            }
            if (!pop.isConnected) return;
            // The words are stored with the preview now; everything that
            // reads them should read them again.
            live?.forgetKeywords?.();
            const offers = (live?.forDraft?.(d, {
                url,
                tags: bookmarkRef.bookmark.tags || [],
                keywords,
            }) || []).slice(0, 3);
            if (offers.length) showOffers(offers);
            else setSuggested([statusRow(t('dashboard.tagPopoverReadNone', 'The page does not say what it is about either.'))]);
        };
        // Nothing known yet: look the site up, then offer to read the page.
        if (!initialOffers.length && url && live?.ensureCatalogue) {
            setSuggested([statusRow(t('dashboard.tagPopoverLooking', 'Looking this site up…'), { bar: true })]);
            void live.ensureCatalogue([url], { overlay: false }).then(() => {
                if (!pop.isConnected) return;
                const offers = (live.forDashBookmark?.(d, bookmarkRef.bookmark) || []).slice(0, 3);
                if (offers.length) showOffers(offers);
                else offerReadPage();
            }).catch(() => {
                if (pop.isConnected) offerReadPage();
            });
        }

        // Document capture only. A second capture listener on the popover never
        // ran: document is the outer node, so it handles the key first and every
        // branch of onKey calls stopImmediatePropagation.
        document.addEventListener('keydown', onKey, true);
        trapPopoverFocus();
        unbindOutside = this._bindActionPopoverOutsideClose(pop, close, { anchorEl });
        requestAnimationFrame(() => {
            trapPopoverFocus();
            requestAnimationFrame(() => trapPopoverFocus());
        });
    }


    showDeletePopover(anchorEl, bookmark, bookmarkIndex) {
        const d = this.dash;
        if (d._deletePopoverCleanup) {
            d._deletePopoverCleanup();
            d._deletePopoverCleanup = null;
            return;
        }
        this._closeMovePopover();
        this._closeTagPopover();

        const bookmarkRef = typeof this.resolveBookmarkReference === 'function'
            ? this.resolveBookmarkReference(bookmark)
            : null;
        if (!bookmarkRef?.bookmark || !anchorEl) {
            return;
        }

        const t = (key, fallback) => {
            const val = d.language?.t ? d.language.t(key) : null;
            return (val && val !== key) ? val : fallback;
        };

        const pop = document.createElement('div');
        pop.id = 'delete-popover';
        pop.className = 'move-popover delete-popover';
        pop.setAttribute('role', 'listbox');
        pop.setAttribute('aria-label', t('dashboard.deletePopoverTitle', 'Delete bookmark'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = t('dashboard.deletePopoverTitle', 'Delete bookmark');
        pop.appendChild(header);

        const currentHint = document.createElement('div');
        currentHint.className = 'move-popover-current-hint';
        const bookmarkName = String(bookmarkRef.bookmark.name || bookmarkRef.bookmark.url || '').trim();
        currentHint.textContent = d.formatDashboardLabel(
            'deletePopoverBookmarkHint',
            { name: bookmarkName || '—' },
            `"${bookmarkName || '—'}"`
        );
        pop.appendChild(currentHint);

        const items = [];
        const makeItem = (action, label, { danger = false } = {}) => {
            const item = document.createElement('div');
            item.className = 'move-popover-item' + (danger ? ' is-danger' : '');
            item.setAttribute('role', 'option');
            item.setAttribute('data-action', action);
            item.setAttribute('aria-selected', 'false');

            const check = document.createElement('span');
            check.className = 'move-popover-check';
            check.textContent = danger ? '✕' : '';
            item.appendChild(check);

            const text = document.createElement('span');
            text.textContent = label;
            item.appendChild(text);

            pop.appendChild(item);
            items.push(item);
            return item;
        };

        makeItem('confirm', t('dashboard.deletePopoverConfirm', 'Delete'), { danger: true });
        makeItem('cancel', t('dashboard.deletePopoverCancel', 'Cancel'));

        document.body.appendChild(pop);
        this._positionActionPopoverBeside(pop, anchorEl);
        window.FocusTrapUtils?.syncDashboardInert?.();
        window.dashboardInstance?.keyboardNavigation?.clearSelection?.({ restoreFocus: false });

        const previousFocus = document.activeElement;
        let focusedIdx = 0;
        const setFocus = (idx) => {
            this._focusActionPopoverItem(items, idx, { syncAriaSelected: true });
            focusedIdx = idx;
        };
        setFocus(focusedIdx);

        let unbindOutside = null;
        let unbindPosition = null;
        const close = () => {
            if (pop.parentNode) {
                pop.remove();
            }
            this._restoreActionPopoverFocus(previousFocus, anchorEl, bookmarkIndex);
            unbindPosition?.();
            unbindPosition = null;
            document.removeEventListener('keydown', onKey, true);
            unbindOutside?.();
            unbindOutside = null;
            if (d._deletePopoverCleanup === close) {
                d._deletePopoverCleanup = null;
            }
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        unbindPosition = this._attachActionPopoverPositioning(pop, anchorEl);
        d._deletePopoverCleanup = close;

        const confirm = (item) => {
            const action = item.getAttribute('data-action');
            if (action === 'cancel') {
                close();
                return;
            }
            if (action !== 'confirm') {
                return;
            }
            close();
            const ref = bookmarkRef.scope === 'current' && Number.isInteger(bookmarkIndex) && bookmarkIndex >= 0
                ? { ...bookmarkRef, index: bookmarkIndex, scope: 'current' }
                : bookmarkRef;
            void d.deleteBookmarkInline(ref, { skipConfirm: true });
        };

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx + 1) % items.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx - 1 + items.length) % items.length); return; }
            if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (items[focusedIdx]) confirm(items[focusedIdx]); return; }
        };

        items.forEach((item, idx) => {
            item.addEventListener('mouseenter', () => setFocus(idx));
            item.addEventListener('click', () => confirm(item));
        });

        document.addEventListener('keydown', onKey, true);
        unbindOutside = this._bindActionPopoverOutsideClose(pop, close, { anchorEl });
        requestAnimationFrame(() => setFocus(focusedIdx));
    }


    _quickMoveToCategory(bookmark, categoryId) {
        const ref = this.resolveBookmarkReference(bookmark);
        if (!ref) {
            return;
        }
        this.applyBookmarkCategoryMove(ref, categoryId);
    }


    _quickToggleBookmarkTag(bookmarkRef, tagName, anchorEl) {
        const d = this.dash;
        const tag = String(tagName || '').trim().toLowerCase();
        if (!tag || !bookmarkRef?.bookmark) {
            return Promise.resolve(false);
        }

        const bookmark = bookmarkRef.bookmark;
        const tags = (Array.isArray(bookmark.tags) ? bookmark.tags : [])
            .map((raw) => String(raw || '').trim().toLowerCase())
            .filter(Boolean);
        const idx = tags.indexOf(tag);
        const previousTags = [...tags];
        const newTags = idx >= 0 ? tags.filter((t) => t !== tag) : [...tags, tag];
        const pageId = Number(bookmarkRef.pageId || d.currentPageId);

        if (bookmarkRef.scope === 'current') {
            d.inlineEdit?.ensureBookmarkMutationSnapshot?.();
        }

        const applyTags = (tagList) => {
            bookmark.tags = [...tagList];
            if (bookmarkRef.original) {
                bookmarkRef.original.tags = [...tagList];
            }
            d.syncEditedBookmarkAcrossCollections(bookmarkRef, String(bookmark.url || '').trim());
            if (anchorEl instanceof HTMLElement) {
                if (tagList.length) {
                    anchorEl.setAttribute('data-bookmark-tags', tagList.join(','));
                } else {
                    anchorEl.removeAttribute('data-bookmark-tags');
                }
            }
        };

        applyTags(newTags);

        const persist = (async () => {
            if (bookmarkRef.scope === 'current') {
                return d.saveBookmarkOrder({ pageId });
            }
            const inlineEdit = d.inlineEdit;
            if (inlineEdit?.saveRemoteBookmarkEdit) {
                return inlineEdit.saveRemoteBookmarkEdit(bookmarkRef, {
                    ...bookmark,
                    tags: newTags,
                });
            }
            return false;
        })();

        return persist
            .then((ok) => {
                if (ok) {
                    void d.data?.fetchAndStoreDataRevision?.();
                    // Every answer about this row's tags is stale now.
                    window.TagSuggestLive?.changed?.(d);
                    d.renderDashboard({ incremental: false });
                    return true;
                }
                applyTags(previousTags);
                if (bookmarkRef.scope === 'current') {
                    d.pendingReorderSnapshot = null;
                }
                return false;
            })
            .catch(() => {
                applyTags(previousTags);
                if (bookmarkRef.scope === 'current') {
                    d.pendingReorderSnapshot = null;
                }
                return false;
            });
    }


    _collectRankedTagsForPopover(bookmark) {
        const d = this.dash;
        const counts = new Map();
        const pool = Array.isArray(d.allBookmarks) && d.allBookmarks.length
            ? d.allBookmarks
            : (d.bookmarks || []);
        for (const entry of pool) {
            for (const raw of entry?.tags || []) {
                const tag = String(raw || '').trim().toLowerCase();
                if (!tag) continue;
                counts.set(tag, (counts.get(tag) || 0) + 1);
            }
        }
        for (const raw of bookmark?.tags || []) {
            const tag = String(raw || '').trim().toLowerCase();
            if (!tag) continue;
            if (!counts.has(tag)) {
                counts.set(tag, 0);
            }
        }
        return [...counts.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([tag, count]) => ({ tag, count }));
    }


    _renderTagPopoverCurrentTags(container, bookmark, t) {
        const tags = (Array.isArray(bookmark?.tags) ? bookmark.tags : [])
            .map((raw) => String(raw || '').trim().toLowerCase())
            .filter(Boolean);
        container.replaceChildren();
        const label = document.createElement('span');
        label.className = 'tag-popover-current-tags-label';
        label.textContent = t('dashboard.tagPopoverCurrentTags', 'On this bookmark:');
        container.appendChild(label);
        if (!tags.length) {
            const none = document.createElement('span');
            none.className = 'tag-popover-current-tags-none';
            none.textContent = t('dashboard.tagPopoverNoTags', 'none');
            container.appendChild(none);
            return;
        }
        tags.forEach((tag) => {
            const chip = document.createElement('span');
            chip.className = 'bookmark-tag-chip tag-popover-current-chip';
            chip.textContent = `#${tag}`;
            container.appendChild(chip);
        });
    }


    _closeMovePopover() {
        const d = this.dash;
        if (d._movePopoverCleanup) {
            d._movePopoverCleanup();
            d._movePopoverCleanup = null;
        }
    }


    _closeDeletePopover() {
        const d = this.dash;
        if (d._deletePopoverCleanup) {
            d._deletePopoverCleanup();
            d._deletePopoverCleanup = null;
        }
    }


    _closeTagPopover() {
        const d = this.dash;
        if (d._tagPopoverCleanup) {
            d._tagPopoverCleanup();
            d._tagPopoverCleanup = null;
        }
    }


    _closeActionPopovers() {
        this._closeMovePopover();
        this._closeDeletePopover();
        this._closeTagPopover();
    }


    _positionActionPopoverBeside(pop, anchorEl) {
        if (!(pop instanceof HTMLElement) || !(anchorEl instanceof HTMLElement)) {
            return;
        }
        const rect = anchorEl.getBoundingClientRect();
        if (rect.width < 1 && rect.height < 1) {
            return;
        }
        const popW = pop.offsetWidth || 220;
        const popH = pop.offsetHeight || 120;
        const placement = window.DashboardPromoPlacement?.positionBesideAnchor(rect, popW, popH)
            || { left: rect.right + 8, top: rect.top, width: popW };
        pop.style.left = `${Math.round(placement.left)}px`;
        pop.style.top = `${Math.round(placement.top)}px`;
    }


    _attachActionPopoverPositioning(pop, anchorEl) {
        this._positionActionPopoverBeside(pop, anchorEl);
        // One reposition per frame. Scroll fires far faster than the popover can
        // move, and each run reads offsetWidth/offsetHeight and then writes two
        // styles — a forced reflow per event for as long as a popover is open.
        let rafId = 0;
        const reposition = () => {
            if (rafId) return;
            rafId = requestAnimationFrame(() => {
                rafId = 0;
                this._positionActionPopoverBeside(pop, anchorEl);
            });
        };
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            window.removeEventListener('resize', reposition);
            window.removeEventListener('scroll', reposition, true);
        };
    }


    /**
     * Close a popover when the next pointer gesture lands outside it.
     *
     * Bound on the next tick, or the very click that opened the popover closes
     * it again. `contextmenu` as well as `click`, because a right-click
     * elsewhere opens the native menu without ever producing a click — the row
     * popovers used to stay open behind it, which the bookmark context menu had
     * already fixed for itself.
     *
     * @returns {() => void} unbind
     */
    _bindActionPopoverOutsideClose(pop, close, { anchorEl = null } = {}) {
        /*
         * Bound at once. It used to wait a tick, so the click that opened the
         * popover could not close it; but input runs before timers, and a click
         * a few milliseconds after the popover appeared was handled while
         * nothing listened. An event that began before the popover did is the
         * opener's, and is skipped by its time stamp instead.
         */
        const openedAt = performance.now();
        const handler = (e) => {
            if (e.timeStamp < openedAt) return;
            if (pop.contains(e.target)) return;
            // The anchor's own gesture is what toggles the popover; letting
            // this handler see it too would close and reopen in one click.
            if (anchorEl && (e.target === anchorEl || anchorEl.contains(e.target))) return;
            close();
        };
        document.addEventListener('click', handler, true);
        document.addEventListener('contextmenu', handler, true);

        return () => {
            document.removeEventListener('click', handler, true);
            document.removeEventListener('contextmenu', handler, true);
        };
    }


    /**
     * Move the highlight to one item of a popover.
     *
     * Two patterns, picked by the container's role, because the two ARIA
     * widgets disagree about where focus belongs:
     *
     *  - `role="listbox"`: focus stays on the box and `aria-activedescendant`
     *    names the active option. Individually focusing options is what a
     *    listbox is specifically not supposed to do, and the tag popover was
     *    already doing it the right way while Move, Delete and the tag-filter
     *    move popover — the same surface, to a user — did not.
     *  - anything else (the context menus, `role="menu"`): roving tabindex on
     *    the item itself, which is the convention there.
     */
    _focusActionPopoverItem(items, idx, { syncAriaSelected = false } = {}) {
        const target = items[idx];
        const listbox = target?.closest?.('[role="listbox"]') || null;

        items.forEach((el, i) => {
            el.classList.toggle('is-focused', i === idx);
            el.tabIndex = listbox ? -1 : (i === idx ? 0 : -1);
            if (syncAriaSelected) {
                el.setAttribute('aria-selected', String(i === idx));
            }
        });

        if (!target) {
            listbox?.removeAttribute('aria-activedescendant');
            return;
        }
        target.scrollIntoView({ block: 'nearest' });

        if (!listbox) {
            target.focus({ preventScroll: true });
            return;
        }
        if (!target.id) {
            target.id = `action-popover-opt-${idx}-${Math.random().toString(36).slice(2, 8)}`;
        }
        listbox.setAttribute('aria-activedescendant', target.id);
        if (!listbox.hasAttribute('tabindex')) {
            listbox.tabIndex = -1;
        }
        listbox.focus({ preventScroll: true });
    }


    /**
     * Replay a one-shot row animation.
     *
     * The remove/reflow/add dance is needed to restart an animation that may
     * already be running — clicking the same bookmark twice, copying twice — and
     * it was written out by hand in five places. The forced reflow is the point,
     * not an oversight: without it the browser coalesces the class removal and
     * addition and nothing replays.
     *
     * The listener removes the class again, which is why reduced motion collapses
     * these to 0.01ms rather than `animation: none` (see dashboard.css): an
     * animation that never starts fires no `animationend`, and the class would
     * stay on the row for the rest of the session.
     */
    /**
     * One click/auxclick pair for the whole grid instead of two per row.
     *
     * Everything the per-row handlers closed over is recoverable from the row
     * itself — the link's href is already the sanitised one, and the bookmark
     * resolves the way every other row-driven action resolves it. Bound once on
     * #dashboard-layout, which outlives every repaint, so rows carry no click
     * listeners of their own at all.
     */
    ensureBookmarkOpenDelegation() {
        const d = this.dash;
        const grid = document.getElementById('dashboard-layout');
        if (!grid || grid.dataset.bookmarkOpenDelegated === '1') {
            return;
        }
        grid.dataset.bookmarkOpenDelegated = '1';

        // The icon (and a featured card's picture) is a second anchor to the
        // same address, so it opens, ticks and records exactly as the name does.
        const linkSelector = 'a.bookmark-open, a.bookmark-icon-slot, a.bookmark-featured-media';
        const resolve = (e) => {
            const link = e.target instanceof Element
                ? e.target.closest(linkSelector)
                : null;
            if (!link || !grid.contains(link)) return null;
            const row = link.closest('.bookmark-link');
            if (!row) return null;
            // '#' is what populateBookmarkRowView writes when the URL did not
            // survive sanitising, so it means "nothing safe to open".
            const rawHref = link.getAttribute('href');
            return { link, row, safeHref: rawHref && rawHref !== '#' ? link.href : '' };
        };

        // Set on pointerdown and read back by the click it precedes, so a tap
        // can be told apart from a mouse click without a third listener: touch
        // fires pointerdown too, but leaves no other trace on the click event
        // that follows it.
        const pointerTypeByLink = new WeakMap();
        grid.addEventListener('pointerdown', (e) => {
            const link = e.target instanceof Element ? e.target.closest(linkSelector) : null;
            if (link) pointerTypeByLink.set(link, e.pointerType);
        });

        const recordOpen = (row, method, newTab) => {
            const bookmark = d.multiSelect?.bookmarkForRow?.(row);
            if (!bookmark) return;
            const index = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
            const renderedAt = d._bookmarkGridRenderedAt;
            // Sent unconditionally; trackBookmarkOpen only lets these through
            // when the reader has the "full" open detail level on.
            const extra = {
                newTab: Boolean(newTab),
                category: bookmark.category || '',
                rowIndex: index >= 0 ? index : undefined,
                msSinceRender: typeof renderedAt === 'number' ? Date.now() - renderedAt : undefined,
            };
            d.recordBookmarkOpened(bookmark, index >= 0 ? index : undefined, 'dashboard', method, extra);
        };

        // A plain click's method: a tap if pointerdown just saw one on this
        // link, keyboard-enter if the click carries no detail — Enter on a
        // focused anchor synthesises exactly that — and mouse otherwise.
        const plainClickMethod = (e, link) => {
            if (pointerTypeByLink.get(link) === 'touch') return 'touch';
            if (e.detail === 0) return 'keyboard-enter';
            return 'mouse';
        };

        grid.addEventListener('click', (e) => {
            const hit = resolve(e);
            if (!hit) return;
            const { row, safeHref } = hit;

            const multi = d.multiSelect;

            // Cmd+click on a Mac, Ctrl+click everywhere else: the browser's own
            // "open in a new tab", and a gesture people use without thinking.
            // This used to tick the row instead, with preventDefault — so the
            // one modifier every link on the web honours did the opposite of
            // what it does everywhere else, and on a Mac Ctrl+click opened our
            // row menu on top of it, since that is the platform's secondary
            // click. The open is recorded here, because letting the default
            // through means the anchor's own handler never runs.
            if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
                if (!safeHref) {
                    e.preventDefault();
                    return;
                }
                recordOpen(row, 'mouse-modifier', true);
                d.visual?.markBookmarkOpening?.({ row, newTab: true });
                return;
            }

            // Alt+click ticks a row, Shift+click extends from the anchor. Alt
            // took over from Cmd/Ctrl: it is the one modifier no browser and
            // neither platform has already spoken for on a link.
            if (multi && (e.altKey || e.shiftKey)) {
                e.preventDefault();
                e.stopPropagation();
                if (e.shiftKey) {
                    multi.selectRange(row);
                } else {
                    multi.toggleRow(row);
                }
                return;
            }
            // A plain click with a selection open clears it rather than opening,
            // so a stray click cannot silently act on rows the user forgot were
            // ticked.
            if (multi?.isActive()) {
                e.preventDefault();
                e.stopPropagation();
                multi.clear();
                return;
            }
            if (!safeHref) {
                e.preventDefault();
                return;
            }
            recordOpen(row, plainClickMethod(e, hit.link), hit.link.target === '_blank');
            // Hypr mode hands the address to the window manager and this tab
            // stays put, so there is nothing to wait for.
            if (!(window.hyprMode && window.hyprMode.isEnabled())) {
                d.visual?.markBookmarkOpening?.({
                    row,
                    newTab: hit.link.target === '_blank',
                });
            }
            if (grid.classList.contains('layout-launcher')) {
                this.restartRowAnimation(row, 'bookmark-pulse');
            }
            if (window.hyprMode && window.hyprMode.isEnabled()) {
                e.preventDefault();
                window.hyprMode.handleBookmarkClick(safeHref);
            }
        });

        grid.addEventListener('auxclick', (e) => {
            if (e.button !== 1) return;
            const hit = resolve(e);
            if (!hit) return;
            if (!hit.safeHref) {
                e.preventDefault();
                return;
            }
            recordOpen(hit.row, 'mouse-middle', true);
            if (window.hyprMode && window.hyprMode.isEnabled()) {
                e.preventDefault();
                window.hyprMode.handleBookmarkClick(hit.safeHref);
            }
        });
    }


    restartRowAnimation(row, className) {
        if (!(row instanceof HTMLElement) || !className) {
            return;
        }
        row.classList.remove(className);
        void row.offsetWidth;
        row.classList.add(className);
        row.addEventListener('animationend', () => row.classList.remove(className), { once: true });
    }


    _restoreActionPopoverFocus(previousFocus, anchorEl, bookmarkIndex = -1) {
        const d = this.dash;
        const kn = d.keyboardNavigation || window.dashboardInstance?.keyboardNavigation;

        let row = anchorEl?.classList?.contains?.('bookmark-link')
            ? anchorEl
            : anchorEl?.closest?.('.bookmark-link:not(.bookmark-inline-editing)');
        if (!row?.isConnected && Number.isFinite(bookmarkIndex) && bookmarkIndex >= 0) {
            row = document.querySelector(`.bookmark-link[data-bookmark-index="${bookmarkIndex}"]`);
        }
        if (!row?.isConnected && anchorEl?.dataset?.bookmarkUrl) {
            const url = anchorEl.dataset.bookmarkUrl;
            row = document.querySelector(`.bookmark-link[data-bookmark-url="${CSS.escape(url)}"]`);
        }

        if (kn && typeof kn.selectBookmarkRow === 'function' && kn.selectBookmarkRow(row, { focus: true })) {
            return;
        }

        const restoreTarget = (previousFocus && previousFocus.isConnected)
            ? previousFocus
            : anchorEl;
        if (restoreTarget?.isConnected) {
            restoreTarget.focus({ preventScroll: true });
            return;
        }

        // Everything the popover was anchored to is gone — the usual cause is
        // the row itself having just been deleted. Focusing a detached element
        // is a no-op, which would leave focus on <body>: the next Tab starts
        // from the top of the page and arrow keys reach nothing. Hand it to the
        // first row still on the grid, or to the grid itself if the page is now
        // empty.
        const firstRow = document.querySelector('#dashboard-layout .bookmark-link a.bookmark-open');
        if (firstRow) {
            firstRow.tabIndex = 0;
            firstRow.focus({ preventScroll: true });
            return;
        }
        const grid = document.getElementById('dashboard-layout');
        if (grid) {
            if (!grid.hasAttribute('tabindex')) {
                grid.tabIndex = -1;
            }
            grid.focus({ preventScroll: true });
        }
    }

}

window.DashboardBookmarkRows = DashboardBookmarkRows;
