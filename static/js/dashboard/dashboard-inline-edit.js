/**
 * Inline bookmark editor and related guards.
 */
class DashboardInlineEdit {
    constructor(dashboard) {
        this.dash = dashboard;
    }

    isInlineEditActive() {
        if (document.getElementById('bookmark-form-modal')?.classList.contains('show')) {
            return true;
        }
        const d = this.dash;
        return d.inlineEditingBookmarkIndex !== null || Boolean(document.querySelector('.bookmark-inline-editing'));
    }

    ensureBookmarkFormModalShell() {
        if (this._formModalShell?.isConnected) {
            return this._formModalShell;
        }
        const existing = document.getElementById('bookmark-form-modal');
        if (existing) {
            this._formModalShell = existing;
            return existing;
        }
        const d = this.dash;
        const cfg = (key, fb) => d.configLabel(key, fb);
        const shell = document.createElement('div');
        shell.id = 'bookmark-form-modal';
        shell.className = 'bookmark-form-modal modal-overlay';
        shell.setAttribute('aria-hidden', 'true');
        shell.innerHTML = `
            <div class="bookmark-form-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="bookmark-form-modal-title">
                <div class="bookmark-form-modal-header">
                    <div class="bookmark-form-modal-title-group">
                        <h2 id="bookmark-form-modal-title"></h2>
                        <span class="bookmark-form-modal-key" aria-hidden="true"></span>
                    </div>
                    <button type="button" class="bookmark-form-modal-close" aria-label="${cfg('close', 'Close')}">×</button>
                </div>
                <div class="bookmark-form-modal-body"></div>
            </div>`;
        shell.addEventListener('click', (e) => {
            if (e.target === shell) {
                void this.requestCloseBookmarkFormModal('backdrop');
            }
        });
        shell.querySelector('.bookmark-form-modal-close')?.addEventListener('click', () => {
            void this.requestCloseBookmarkFormModal('x');
        });
        document.body.appendChild(shell);
        this._formModalShell = shell;
        return shell;
    }

    async requestCloseBookmarkFormModal(via = 'cancel') {
        const dirty = this.hasInlineEditUnsavedChanges();
        if (!(await this.confirmDiscardInlineEdit())) {
            return;
        }
        this.trackBookmarkFormClose(via, dirty);
        this.closeBookmarkFormModal();
    }

    /**
     * An edit form that closes without saving, and how: the question behind one
     * edit in three never being saved. Fixed words and a time band only. A new
     * bookmark's form has no "changed" state to compare, so only edits report.
     */
    trackBookmarkFormClose(via, dirty) {
        if (this._formMode !== 'edit' || !this._formOpenedAt) return;
        const open = Date.now() - this._formOpenedAt;
        this._formOpenedAt = 0;
        window.nextdashTrack?.('bookmark:edit-close', {
            result: dirty ? 'discarded' : 'untouched',
            via,
            source: this._formSource || 'modal',
            open: open < 5000 ? '<5s' : open < 30000 ? '<30s' : open < 120000 ? '<2m' : '2m+',
        });
    }

    closeBookmarkFormModal({ silent = false, clearInboxPromote = true } = {}) {
        const d = this.dash;
        const ctx = this._formModalContext;
        const row = ctx?.row;
        const bookmarkRef = ctx?.bookmarkRef;
        if (clearInboxPromote) {
            d._pendingInboxPromoteId = null;
            d._pendingDiscoveryLink = null;
            void d.inbox?.releaseDiscoveryCategory?.();
            // The resume goes with it. Closing the form without saving is
            // someone stopping, and a flag left set would reopen triage on the
            // next unrelated bookmark they happen to create.
            d._pendingInboxTriageAdvance = false;
        }
        d._inlineEditGlobalCleanup?.();
        d._inlineEditAutoFetchClear?.();
        d._inlineEditAutoFetchClear = null;
        d._inlineEditContext = null;
        d.inlineEditingBookmarkIndex = null;
        d._inlineEditWasKeyboardSelected = false;
        this.clearInlineEditSurfaceOverrides();
        document.body.classList.remove('bookmark-form-modal-open');
        document.body.classList.remove('bookmark-inline-edit-active');
        d.keyboardNavigation?.enable?.();
        window.FocusTrapUtils?.syncDashboardInert?.();
        const shell = this._formModalShell || document.getElementById('bookmark-form-modal');
        if (this._formScrollLock) {
            window.ScrollLock?.release?.(this._formScrollLock);
            this._formScrollLock = null;
        }
        if (shell) {
            shell.classList.remove('show');
            shell.setAttribute('aria-hidden', 'true');
            shell.querySelector('.bookmark-form-modal-body')?.replaceChildren();
        }
        this._formModalContext = null;
        if (!silent && row && bookmarkRef) {
            this.restoreInlineEditRow(row, bookmarkRef);
        }
        // A refused save put the list back, or loaded the page again, while the
        // form kept the grid from being drawn.
        if (ctx?.saveFailed) d.renderDashboard?.();
    }

    /**
     * Shared bookmark form — add or edit — in a modal usable from every view.
     */
    openBookmarkFormModal(options = {}) {
        const d = this.dash;
        const isEdit = options.mode === 'edit' && (options.bookmark != null || options.bookmarkRef?.bookmark);
        window.nextdashTrack?.(isEdit ? 'modal:edit-bookmark' : 'modal:new-bookmark');
        this._formMode = isEdit ? 'edit' : 'new';
        this._formSource = options.source || 'modal';
        this._formOpenedAt = Date.now();

        d.dismissBookmarkPreviewInteractions?.();

        let bookmarkRef = options.bookmarkRef;
        let row = options.row || null;

        if (isEdit) {
            if (!bookmarkRef && options.bookmark) {
                bookmarkRef = d.resolveBookmarkReference(options.bookmark);
                if (!bookmarkRef) {
                    const pageId = Number(options.pageId || d.currentPageId || 1);
                    const idx = Number.isFinite(Number(options.index)) ? Number(options.index) : -1;
                    bookmarkRef = {
                        bookmark: { ...options.bookmark },
                        pageId,
                        index: idx,
                        // A bookmark object passed in from config/search is a copy,
                        // not the live row in d.bookmarks — remote save loads the page
                        // from the API and writes the edit back.
                        scope: 'remote',
                        original: null,
                    };
                }
            }
            if (!bookmarkRef?.bookmark) {
                return;
            }
            window.nextdashTrack?.('bookmark:edit-open', { source: options.source || 'modal' });
        } else {
            const pageId = Number(options.pageId || options.currentPageId || d.currentPageId || 1);
            // A new bookmark starts on the availability Config → Bookmarks →
            // Settings names for it, the way & already did. The form used to
            // preselect Off whatever that setting said.
            const startMode = ['off', 'periodic', 'monitor'].includes(d.settings?.newBookmarkCheckMode)
                ? d.settings.newBookmarkCheckMode
                : 'periodic';
            bookmarkRef = {
                bookmark: {
                    name: String(options.name || '').trim(),
                    url: String(options.url || '').trim(),
                    note: String(options.note || '').trim(),
                    shortcut: '',
                    category: String(options.category || ''),
                    tags: Array.isArray(options.tags) ? [...options.tags] : [],
                    icon: String(options.icon || ''),
                    pinned: false,
                    checkStatus: options.checkStatus === true || startMode !== 'off',
                    monitor: startMode === 'monitor',
                    // The configured default for a monitor, else 15 -- the same
                    // figure check-mode.js and the server both default to. The
                    // literal is only for a page where check-mode.js has not
                    // loaded, and must not disagree with it.
                    monitorIntervalMinutes: Number(d.settings?.defaultMonitorIntervalMinutes)
                        || window.CheckMode?.DEFAULT_INTERVAL_MINUTES || 15,
                },
                pageId,
                index: -1,
                scope: 'create',
                original: null,
            };
        }

        if (row?._bookmarkLongPressAbort) {
            row._bookmarkLongPressAbort.abort();
            row._bookmarkLongPressAbort = null;
        }

        const kbdNav = d.keyboardNavigation;
        d._inlineEditWasKeyboardSelected = Boolean(row)
            && kbdNav?._selectionFromKeyboard === true
            && kbdNav?.navigableElements?.[kbdNav.currentIndex] === row;

        this.ensureBookmarkFormModalShell();
        this.closeBookmarkFormModal({ silent: true, clearInboxPromote: false });

        const shell = this._formModalShell;
        const titleEl = shell.querySelector('#bookmark-form-modal-title');
        const cfg = (key, fb) => d.configLabel(key, fb);
        // Promote: an unsorted bookmark given a page, as the Inbox promotes a
        // captured link -- the same form, opened on a real page to file it on.
        const promoteTo = isEdit && Number(options.promoteToPageId) > 0 ? Number(options.promoteToPageId) : null;
        titleEl.textContent = promoteTo
            ? cfg('promoteBookmark', 'Promote bookmark')
            : isEdit
                ? cfg('editBookmark', 'Edit bookmark')
                : cfg('addNewBookmark', 'Add bookmark');

        /*
         * The way back in, next to the name.
         *
         * Every other overlay names its own key in the header, and this one
         * arrived without one -- so the only way to learn how to reach it again
         * was the cheatsheet. Not a label: the keys themselves, as they are
         * typed.
         */
        const keyEl = shell.querySelector('.bookmark-form-modal-key');
        if (keyEl) keyEl.textContent = isEdit ? ';' : ':new';

        this._formModalContext = {
            mode: isEdit ? 'edit' : 'create',
            bookmarkRef,
            row,
            promoteToPageId: promoteTo,
            onSaved: typeof options.onSaved === 'function' ? options.onSaved : null,
        };

        d.inlineEditingBookmarkIndex = isEdit && bookmarkRef.scope === 'current' ? bookmarkRef.index : null;

        shell.classList.add('show');
        shell.setAttribute('aria-hidden', 'false');
        // The dashboard stands still behind the form: a wheel over it, or over
        // a popover of its own, scrolled the page underneath. Refcounted, so a
        // dialog opened on top of the form keeps the lock too.
        if (!this._formScrollLock) {
            this._formScrollLock = window.ScrollLock?.acquire?.('bookmark-form-modal') ?? null;
        }

        const body = shell.querySelector('.bookmark-form-modal-body');
        body.innerHTML = '';

        // Before the form is drawn, not after: disabling clears the grid's
        // selection and hands the focus back to the row, which took it straight
        // off the field the form had just focused -- editing opened with the
        // focus behind the sheet.
        d.keyboardNavigation?.disable?.();
        this._renderBookmarkForm(body, bookmarkRef, row);

        window.FocusTrapUtils?.syncDashboardInert?.();
        document.body.classList.add('bookmark-form-modal-open');
    }

    openBookmarkInlineEditor(row, bookmarkRef) {
        return this.openBookmarkFormModal({ mode: 'edit', row, bookmarkRef, source: 'dashboard' });
    }

    /** Resolve a theme surface to opaque rgb() — CSS vars may be rgba or color-mix. */
    readSolidThemeSurface(varName, fallbackVar) {
        const probe = document.createElement('span');
        probe.style.cssText = [
            'position:fixed',
            'left:-9999px',
            'top:0',
            'width:1px',
            'height:1px',
            `background:var(${varName}, var(${fallbackVar}))`,
        ].join(';');
        document.body.appendChild(probe);
        const computed = getComputedStyle(probe).backgroundColor;
        probe.remove();
        const match = computed.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        return match ? `rgb(${match[1]}, ${match[2]}, ${match[3]})` : computed;
    }

    applySolidInlineEditSurfaces(row, form) {
        if (!form) {
            return;
        }
        // Remembered so the row's inline background can be taken off again on
        // close. It is set below to keep the form opaque over the blurred grid,
        // and an inline background outranks every stylesheet rule — including the
        // keyboard-selected gradient, which is why a row left with it looked
        // unselected afterwards.
        this._solidSurfaceRow = row && !row.closest('.layout-launcher') ? row : null;
        /*
         * The grounds the stylesheet chose, resolved to opaque rgb.
         *
         * They used to be named here -- the page colour for the panel, the step
         * above it for the fields -- which meant the form's whole colour scheme
         * lived in JavaScript and the stylesheet could not change it. It is
         * --bookmark-sheet-ground and --bookmark-sheet-field now: this reads what the sheet says
         * and only does the part CSS cannot, which is flattening a rgba or a
         * color-mix into something opaque enough to sit over a blurred grid.
         */
        const panelBg = this.readSolidThemeSurface('--bookmark-sheet-ground', '--background-primary');
        const fieldBg = this.readSolidThemeSurface('--bookmark-sheet-field', '--background-secondary');
        document.body.style.setProperty('--inline-edit-panel-bg', panelBg);
        document.body.style.setProperty('--inline-edit-field-bg', fieldBg);
        if (row && !row.closest('.layout-launcher')) {
            row.style.background = panelBg;
        }
        /*
         * What you type into, not what you press.
         *
         * The buttons were painted here too, and an inline background is the
         * last word in the cascade -- so the stylesheet could not fill the save
         * button, or tell any of the three apart. They sit on an opaque sheet
         * and never needed it; the fields keep it because a field is the thing
         * that has to stay readable over a blurred grid.
         */
        form.querySelectorAll(
            '.bookmark-inline-input, .bookmark-inline-select, .bookmark-inline-textarea, .bookmark-inline-icon-preview'
        ).forEach((node) => {
            node.style.background = fieldBg;
        });
    }

    clearInlineEditSurfaceOverrides() {
        document.body.style.removeProperty('--inline-edit-panel-bg');
        document.body.style.removeProperty('--inline-edit-field-bg');
        // The row keeps its own inline background until it is removed here.
        // Leaving it behind wins over the selected/hover rules, so the row still
        // takes the keyboard cursor but stops looking like it.
        if (this._solidSurfaceRow) {
            this._solidSurfaceRow.style.removeProperty('background');
            this._solidSurfaceRow = null;
        }
    }


    /**
     * Explains the availability-check modes. Shared by the inline editor and the
     * health view, because the question ("why does this row have a heartbeat and
     * that one doesn't?") arises in both places.
     */
    showCheckModeExplainer() {
        window.CheckMode?.showExplainer?.();
    }

    snapshotInlineEditBaseline(bookmark, pageId) {
        const tags = Array.isArray(bookmark?.tags)
            ? bookmark.tags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean)
            : [];
        return {
            name: String(bookmark?.name || '').trim(),
            url: String(bookmark?.url || '').trim(),
            shortcut: String(bookmark?.shortcut || '').trim().toUpperCase(),
            category: String(bookmark?.category ?? ''),
            icon: String(bookmark?.icon || '').trim(),
            pinned: Boolean(bookmark?.pinned),
            checkStatus: Boolean(bookmark?.checkStatus),
            monitor: Boolean(bookmark?.monitor),
            monitorIntervalMinutes: window.CheckMode.intervalOf(bookmark),
            note: String(bookmark?.note || '').trim(),
            tags,
            pageId: Number(pageId),
        };
    }


    /**
     * placeOnly re-baselines just the page and category. A place change in an
     * open form must not take the other fields' edits into the baseline: Esc
     * then dropped them unasked, and a URL edit plus a page move deleted the
     * source row by the new URL, missed it, and left a duplicate.
     */
    refreshInlineEditBaseline(bookmarkRef, fields, { placeOnly = false } = {}) {
        if (!bookmarkRef?.bookmark || !fields) {
            return;
        }
        const d = this.dash;
        const pageId = fields.pageSelect
            ? Number(fields.pageSelect.value)
            : Number(bookmarkRef.pageId || d.currentPageId);
        if (placeOnly && bookmarkRef.original) {
            bookmarkRef.original = {
                ...bookmarkRef.original,
                category: fields.catSelect.value,
                pageId: Number.isFinite(pageId) ? pageId : Number(bookmarkRef.pageId || d.currentPageId),
            };
            return;
        }
        const tags = fields.tagsInput
            ? fields.tagsInput.value.split(',').map((tag) => tag.trim().toLowerCase()).filter((tag, index, arr) => tag && arr.indexOf(tag) === index)
            : [];
        bookmarkRef.original = {
            name: fields.nameInput.value.trim(),
            url: fields.urlInput.value.trim(),
            shortcut: fields.shortcutInput.value.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5),
            category: fields.catSelect.value,
            icon: typeof fields.getPendingIcon === 'function'
                ? String(fields.getPendingIcon() || '').trim()
                : String(bookmarkRef.bookmark.icon || '').trim(),
            pinned: fields.pinInput ? fields.pinInput.checked : Boolean(bookmarkRef.bookmark.pinned),
            checkStatus: fields.statusInput.checked,
            monitor: fields.monitorInput ? fields.monitorInput.checked : Boolean(bookmarkRef.bookmark.monitor),
            monitorIntervalMinutes: fields.monitorIntervalInput
                ? Number(fields.monitorIntervalInput.value) || window.CheckMode.DEFAULT_INTERVAL_MINUTES
                : window.CheckMode.intervalOf(bookmarkRef.bookmark),
            note: fields.noteInput ? String(fields.noteInput.value || '').trim() : '',
            tags,
            pageId: Number.isFinite(pageId) ? pageId : Number(bookmarkRef.pageId || d.currentPageId),
        };
    }


    /**
     * Re-baseline after the form itself changed a select (a freshly created page
     * or category), so the new value does not read as an unsaved edit.
     */
    refreshInlineEditBaselineIfActive(bookmarkRef) {
        const fields = this.dash._inlineEditContext?.fields;
        if (fields) {
            this.refreshInlineEditBaseline(bookmarkRef, fields, { placeOnly: true });
        }
    }


    // Creating pages and categories lives in DashboardStructureCreate — the pages
    // overlay and the grid's category placeholder create the same things without
    // a bookmark involved, and must not drag this module in to do it. These stay
    // as the names the form calls them by.

    /** Turn a name into a stable, unique category id (mirrors the config rules). */
    slugCategoryId(name, taken = []) {
        return this.dash.structureCreate.slugCategoryId(name, taken);
    }


    async createPageFromForm(name) {
        return this.dash.structureCreate.createPageFromForm(name);
    }


    async createCategoryFromForm(pageId, name) {
        return this.dash.structureCreate.createCategoryFromForm(pageId, name);
    }


    hasInlineEditUnsavedChanges() {
        const d = this.dash;
        const ctx = d._inlineEditContext;
        if (!ctx?.bookmarkRef?.original || !ctx.fields) {
            return false;
        }
        const original = ctx.bookmarkRef.original;
        const fields = ctx.fields;
        const name = fields.nameInput.value.trim();
        const url = fields.urlInput.value.trim();
        const shortcut = fields.shortcutInput.value.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
        const category = fields.catSelect.value;
        const pinned = fields.pinInput ? fields.pinInput.checked : Boolean(original.pinned);
        const checkStatus = fields.statusInput.checked;
        const monitor = fields.monitorInput ? fields.monitorInput.checked : Boolean(original.monitor);
        const monitorIntervalMinutes = fields.monitorIntervalInput
            ? Number(fields.monitorIntervalInput.value) || window.CheckMode.DEFAULT_INTERVAL_MINUTES
            : window.CheckMode.intervalOf(original);
        const note = fields.noteInput ? String(fields.noteInput.value || '').trim() : String(original.note || '').trim();
        const icon = typeof fields.getPendingIcon === 'function'
            ? String(fields.getPendingIcon() || '').trim()
            : String(original.icon || '').trim();
        const tags = fields.tagsInput
            ? fields.tagsInput.value.split(',').map((tag) => tag.trim().toLowerCase()).filter((tag, index, arr) => tag && arr.indexOf(tag) === index)
            : (original.tags || []);
        const originalTags = (original.tags || []).map((tag) => String(tag).trim().toLowerCase());
        const tagsEqual = tags.length === originalTags.length
            && tags.every((tag, index) => tag === originalTags[index]);
        const targetPageId = fields.pageSelect
            ? Number(fields.pageSelect.value)
            : Number(original.pageId || ctx.bookmarkRef.pageId || d.currentPageId);
        const originalPageId = Number(original.pageId || ctx.bookmarkRef.pageId || d.currentPageId);

        return name !== String(original.name || '').trim()
            || url !== String(original.url || '').trim()
            || shortcut !== String(original.shortcut || '').trim().toUpperCase()
            || category !== String(original.category ?? '')
            || (fields.pinInput && pinned !== Boolean(original.pinned))
            || checkStatus !== Boolean(original.checkStatus)
            || monitor !== Boolean(original.monitor)
            // The interval is only a real change while monitoring is on; otherwise
            // it is a value with no effect and must not trigger an unsaved warning.
            || (monitor && monitorIntervalMinutes !== window.CheckMode.intervalOf(original))
            || (fields.noteInput && note !== String(original.note || '').trim())
            || icon !== String(original.icon || '').trim()
            || !tagsEqual
            || targetPageId !== originalPageId;
    }


    dismissInlineEditForNavigation() {
        const d = this.dash;
        // The form closes here and now: the question has been answered already,
        // and a form without a row stayed open over the page that came next.
        if (document.getElementById('bookmark-form-modal')?.classList.contains('show')) {
            this.trackBookmarkFormClose('key', this.hasInlineEditUnsavedChanges());
            this.closeBookmarkFormModal({ silent: true });
            return;
        }
        const ctx = d._inlineEditContext;
        if (ctx?.row && ctx.bookmarkRef) {
            this.cancelBookmarkInlineEdit(ctx.row, ctx.bookmarkRef);
            return;
        }
        this._abortInlineEditForRender();
    }


    async confirmInlineEditBeforeNavigation() {
        if (!this.isInlineEditActive()) {
            return true;
        }
        if (!this.hasInlineEditUnsavedChanges()) {
            this.dismissInlineEditForNavigation();
            return true;
        }
        if (!(await this.confirmDiscardInlineEdit())) {
            return false;
        }
        this.dismissInlineEditForNavigation();
        return true;
    }


    _abortInlineEditForRender() {
        const d = this.dash;
        // The bookmark form is its own sheet, not an edit in a grid row: a
        // render of the grid behind it -- a favicon refresh, a feed poll --
        // must not cancel its pending read of a new address or drop its
        // context. That is what made a changed URL sometimes not update.
        if (document.body.classList.contains('bookmark-form-modal-open')) return;
        if (d.inlineEditingBookmarkIndex !== null) {
            if (this.hasInlineEditUnsavedChanges()) {
                return;
            }
            d._inlineEditGlobalCleanup?.();
            d.inlineEditingBookmarkIndex = null;
        }
        d._inlineEditAutoFetchClear?.();
        d._inlineEditAutoFetchClear = null;
        d._inlineEditContext = null;
        this.leaveBookmarkInlineEditFocusMode();
    }


    async confirmDiscardInlineEdit() {
        const d = this.dash;
        if (!this.hasInlineEditUnsavedChanges()) {
            return true;
        }
        const message = d.formatDashboardLabel(
            'inlineEditDiscardConfirm',
            {},
            'You have unsaved inline edits. Discard and leave?'
        );
        if (window.AppModal && typeof window.AppModal.confirm === 'function') {
            return window.AppModal.confirm({
                title: d.formatDashboardLabel('inlineEditDiscardTitle', {}, 'Discard inline edits?'),
                message,
                confirmText: d.formatDashboardLabel('inlineEditDiscardConfirmBtn', {}, 'Discard'),
                cancelText: d.configLabel('cancel', 'Cancel'),
                confirmClass: 'danger',
                modalClass: 'inline-edit-discard-modal'
            });
        }
        return window.confirm(message);
    }


    /**
     * Open the inline editor for the row the keyboard is on — or the row Tab
     * focused (an `.bookmark-open` anchor), or a smart-collection row, which has
     * no `data-bookmark-index` to resolve through.
     *
     * @returns {boolean} whether an editor was opened
     */
    tryOpenInlineBookmarkEdit() {
        const d = this.dash;
        const kn = d.keyboardNavigation;
        const layout = document.getElementById('dashboard-layout');
        let el = null;
        if (layout && document.activeElement && document.activeElement.closest) {
            const hit = document.activeElement.closest('.bookmark-link');
            if (hit && layout.contains(hit) && !hit.classList.contains('recent-bookmark-link')) {
                el = hit;
            }
        }
        if (!el && kn && kn.currentIndex >= 0 && Array.isArray(kn.navigableElements)) {
            el = kn.navigableElements[kn.currentIndex];
        }
        if (!el || !el.classList.contains('bookmark-link') || el.classList.contains('bookmark-inline-editing')) {
            return false;
        }

        let bookmark = null;
        if (el.hasAttribute('data-bookmark-index')) {
            const idx = parseInt(el.getAttribute('data-bookmark-index'), 10);
            if (Number.isFinite(idx) && idx >= 0 && d.bookmarks[idx]) {
                bookmark = d.bookmarks[idx];
            }
        }
        if (!bookmark) {
            const url = String(el.getAttribute('data-bookmark-url') || '').trim();
            const cat = String(el.getAttribute('data-category-id') || '').trim();
            if (url) {
                bookmark = d.bookmarks.find(
                    (b) => String((b.url || '').trim()) === url && String(b.category || '') === cat
                ) || d.bookmarks.find((b) => String((b.url || '').trim()) === url);
            }
        }
        if (!bookmark) {
            const url = String(el.getAttribute('data-bookmark-url') || '').trim();
            const cat = String(el.getAttribute('data-category-id') || '').trim();
            // Both cross-page arrays: kept bookmarks are split out of
            // allBookmarks on load, so a row in the Unsorted view resolves
            // through the second one or not at all.
            const pools = [d.allBookmarks, d.unsortedBookmarks].filter(Array.isArray);
            if (url) {
                for (const pool of pools) {
                    bookmark = pool.find(
                        (b) => String((b.url || '').trim()) === url && String(b.category || '') === cat
                    ) || pool.find((b) => String((b.url || '').trim()) === url);
                    if (bookmark) break;
                }
            }
        }
        if (!bookmark) {
            return false;
        }
        const bookmarkRef = d.resolveBookmarkReference(bookmark);
        if (!bookmarkRef) {
            return false;
        }
        this.openBookmarkInlineEditor(el, bookmarkRef);
        return true;
    }

    isPointerInsideInlineEdit(event) {
        const editingRow = document.querySelector('.bookmark-link.bookmark-inline-editing');
        if (!editingRow) {
            return false;
        }
        const active = document.activeElement;
        if (active instanceof Node && editingRow.contains(active)) {
            return true;
        }
        const insideAuxUi = (node) => node instanceof Element && (
            node.classList?.contains('bookmark-inline-form')
            || node.classList?.contains('bookmark-inline-field')
            || node.classList?.contains('bookmark-inline-action-btn')
            || node.classList?.contains('tag-ac-dropdown')
            || node.classList?.contains('dashboard-feature-promo')
            || node.classList?.contains('dashboard-grid-kbd-promo')
            || node.closest?.('#app-modal')
        );
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        if (path.includes(editingRow) || path.some(insideAuxUi)) {
            return true;
        }
        const target = event.target;
        if (target instanceof Node && (
            editingRow.contains(target)
            || Boolean(target.closest?.(
                '.bookmark-inline-form, .bookmark-inline-action-btn, .tag-ac-dropdown, .dashboard-feature-promo, .dashboard-grid-kbd-promo, #app-modal'
            ))
        )) {
            return true;
        }
        const coords = this.getPointerClientCoords(event);
        if (coords) {
            const hit = document.elementFromPoint(coords.x, coords.y);
            if (hit instanceof Node && (
                editingRow.contains(hit)
                || Boolean(hit.closest?.(
                    '.bookmark-inline-form, .bookmark-inline-action-btn, .tag-ac-dropdown, .dashboard-feature-promo, .dashboard-grid-kbd-promo, #app-modal'
                ))
            )) {
                return true;
            }
        }
        return false;
    }


    getPointerClientCoords(event) {
        if (typeof event?.clientX === 'number' && typeof event?.clientY === 'number') {
            return { x: event.clientX, y: event.clientY };
        }
        const touch = event?.touches?.[0] || event?.changedTouches?.[0];
        if (touch && typeof touch.clientX === 'number' && typeof touch.clientY === 'number') {
            return { x: touch.clientX, y: touch.clientY };
        }
        return null;
    }


    _renderBookmarkForm(container, bookmarkRef, row) {
        const d = this.dash;
        if (!container || !bookmarkRef || !bookmarkRef.bookmark) {
            return;
        }
        const bookmark = bookmarkRef.bookmark;
        const isCreate = this._formModalContext?.mode === 'create';
        const bookmarkIndex = Number.isFinite(Number(bookmarkRef.index)) ? Number(bookmarkRef.index) : -1;
        const form = document.createElement('div');
        form.className = 'bookmark-inline-form';

        // One column in the order a bookmark is filled in: address, name, what
        // the page says, then where it goes and how it is watched. The two
        // columns this replaces grouped the fields by kind, which is not the
        // order anyone fills them in.
        const col = document.createElement('div');
        col.className = 'bookmark-inline-col bookmark-form-col';
        form.appendChild(col);
        const colWhat = col;
        const colWhere = col;

        const cfg = (key, fallback) => d.configLabel(key, fallback);


        const mkField = (labelText, inputEl, errorEl) => {
            const wrap = document.createElement('div');
            wrap.className = 'bookmark-inline-field';
            const lab = document.createElement('label');
            lab.className = 'bookmark-inline-label';
            lab.textContent = labelText;
            wrap.appendChild(lab);
            wrap.appendChild(inputEl);
            if (errorEl) wrap.appendChild(errorEl);
            return wrap;
        };

        /*
         * An ⓘ after a field's label, the one the check group has always had.
         *
         * Not a Tab stop: the text is the input's own description, so a screen
         * reader says it on the field, and the keyboard walk stays one stop per
         * field.
         */
        const addInfo = (field, fieldEl, inputEl, text) => {
            const label = fieldEl.querySelector('.bookmark-inline-label');
            if (!label) return;
            const info = document.createElement('button');
            info.type = 'button';
            info.className = 'bookmark-inline-checkmode-info bookmark-form-info';
            info.dataset.infoFor = field;
            info.tabIndex = -1;
            info.textContent = 'i';
            info.setAttribute('aria-label', text);
            info.addEventListener('click', (e) => e.preventDefault());
            label.appendChild(info);
            window.FieldPopover?.attach(info, () => text, { describes: inputEl });
        };

        // Same treatment as the shortcut warning: the message is a bubble on the
        // field, and the span behind it is the screen-reader copy. Printed under
        // the field it appeared while you were typing in it and pushed the rest
        // of the column down -- and on an empty Add form, typing anywhere at all
        // was enough to make the address complain and move everything.
        const nameError = document.createElement('span');
        nameError.className = 'bookmark-inline-conflict sr-only';
        nameError.setAttribute('role', 'status');
        nameError.setAttribute('aria-live', 'polite');

        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'bookmark-inline-input';
        // A field is found by name, not by its place in the form: the order here
        // is a layout decision and has been changed before.
        nameInput.dataset.field = 'name';
        nameInput.value = bookmark.name || '';
        const nameField = mkField(cfg('bookmarkName', 'Name'), nameInput, nameError);

        const urlError = document.createElement('span');
        urlError.className = 'bookmark-inline-conflict sr-only';
        urlError.setAttribute('role', 'status');
        urlError.setAttribute('aria-live', 'polite');

        const urlInput = document.createElement('input');
        urlInput.type = 'url';
        urlInput.className = 'bookmark-inline-input';
        urlInput.dataset.field = 'url';
        urlInput.value = bookmark.url || '';
        const urlField = mkField(cfg('urlLabelShort', 'URL'), urlInput, urlError);
        colWhat.appendChild(urlField);
        colWhat.appendChild(nameField);
        // Watch feeds: shown when the page has a feed or the bookmark is
        // watched, and written only by Save.
        const feedRowHost = document.createElement('div');
        colWhat.appendChild(feedRowHost);
        const feedRow = d.feedWatch && window.BookmarkFeedWatchRow
            ? window.BookmarkFeedWatchRow.mount(feedRowHost, {
                dash: d,
                getUrl: () => urlInput.value,
                originalUrl: isCreate ? '' : String(bookmark.url || '').trim(),
            })
            : null;
        if (feedRow) {
            urlInput.addEventListener('input', () => feedRow.reset());
            if (!isCreate) feedRow.refresh({ delay: 0 });
        } else {
            feedRowHost.hidden = true;
        }
        const nameNote = document.createElement('p');
        nameNote.className = 'bookmark-form-name-note';
        nameNote.hidden = true;
        nameField.appendChild(nameNote);
        // Filled in once syncSaveEnabled exists, further down.
        let syncSaveFromTitle = () => {};
        const title = window.BookmarkFormTitle.attach(nameInput, nameNote, {
            // A key without a locale entry answers with itself: the English
            // fallback is for that, until the docs round translates it.
            t: (key, fallback) => {
                const text = d.language?.t(key);
                return text && text !== key ? text : fallback;
            },
            onChange: () => syncSaveFromTitle(),
        });
        // Editing: the name is the bookmark's own, so the page's title is only
        // ever offered beside it, never written over it.
        if (!isCreate) nameInput.dataset.touchedByReader = '1';
        // Adding with a name the route brought along -- the inbox sends the
        // link's own title -- is the same: that name was chosen, and the page's
        // title is offered beside it.
        if (isCreate && nameInput.value.trim()) nameInput.dataset.touchedByReader = '1';
        // The caption over the preview card, set in the form's own column so the
        // two-column layout can put it above the card. Not a field label.
        const cardLabel = document.createElement('div');
        cardLabel.className = 'bookmark-form-card-label';
        cardLabel.textContent = cfg('bookmarkPreviewLabel', 'Preview on the dashboard');
        colWhat.appendChild(cardLabel);
        const cardHost = document.createElement('div');
        cardHost.className = 'bookmark-form-card';
        colWhat.appendChild(cardHost);

        let pendingIcon = String(bookmark.icon || '').trim();
        // A favicon found for the address, not stored yet: its addresses, best
        // first. Stored on save (runSave), so an address typed and never saved
        // leaves no file in data/icons.
        let pendingIconSources = [];
        // True while the icon is one this form fetched for the current address.
        let iconIsFetched = false;
        // Raised when the reader uploads, picks or clears an icon, so a page
        // still being read does not put its favicon over that.
        let iconChoiceSeq = 0;
        const iconPreview = document.createElement('div');
        iconPreview.className = 'bookmark-inline-icon-preview';

        const iconUrlInput = document.createElement('input');
        iconUrlInput.type = 'text';
        iconUrlInput.className = 'bookmark-inline-input';
        iconUrlInput.placeholder = cfg('detailIconUrlPlaceholder', 'https://.../icon.png');
        iconUrlInput.value = pendingIcon ? `/data/icons/${pendingIcon}` : '';

        const iconActions = document.createElement('div');
        iconActions.className = 'bookmark-inline-icon-actions';

        let inlineAutoFetchTimer = null;

        const uploadIconBtn = document.createElement('button');
        uploadIconBtn.type = 'button';
        uploadIconBtn.className = 'bookmark-inline-action-btn';
        uploadIconBtn.textContent = cfg('detailUploadIconBtn', 'Upload');

        const iconFileInput = document.createElement('input');
        iconFileInput.type = 'file';
        iconFileInput.accept = 'image/*,.ico,.svg,.webp';
        iconFileInput.style.display = 'none';

        const clearIconBtn = document.createElement('button');
        clearIconBtn.type = 'button';
        clearIconBtn.className = 'bookmark-inline-action-btn';
        clearIconBtn.textContent = cfg('detailClearIconBtn', 'Clear');

        const iconState = document.createElement('span');
        iconState.className = 'bookmark-inline-icon-state';

        let card = null;
        const syncIconState = () => {
            card?.setIcon(pendingIcon || pendingIconSources[0] || '');
            iconState.textContent = pendingIcon
                ? (d.language.t('config.iconSet') || 'Icon set')
                : (d.language.t('config.iconNone') || 'No icon');
            clearIconBtn.disabled = !pendingIcon;
            iconPreview.replaceChildren();
            if (pendingIcon) {
                const img = document.createElement('img');
                img.src = `/data/icons/${encodeURIComponent(pendingIcon)}`;
                img.alt = '';
                iconPreview.appendChild(img);
            } else {
                const empty = document.createElement('span');
                empty.textContent = cfg('iconNone', 'No icon');
                iconPreview.appendChild(empty);
            }
        };

        urlInput.addEventListener('blur', () => {
            if (!urlInput.dataset.touched) {
                return;
            }
            // An emptied address is back to nothing to show.
            if (!urlInput.value.trim()) {
                lastFetchedUrl = '';
                card?.setIdle();
                void refreshIconSuggestions();
                return;
            }
            if (inlineAutoFetchTimer) {
                clearTimeout(inlineAutoFetchTimer);
            }
            inlineAutoFetchTimer = setTimeout(() => {
                void runPreviewFetch();
            }, 250);
        });

        uploadIconBtn.addEventListener('click', () => {
            iconFileInput.click();
        });

        iconFileInput.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) {
                return;
            }
            uploadIconBtn.disabled = true;
            const uploadedIcon = await this.uploadBookmarkIconFile(file);
            uploadIconBtn.disabled = false;
            e.target.value = '';
            if (!uploadedIcon) {
                d.notifyConfig('iconUploadFailed', 'Icon upload failed.', 'error');
                return;
            }
            iconChoiceSeq += 1;
            pendingIcon = uploadedIcon; pendingIconSources = [];
            iconIsFetched = false;
            iconUrlInput.value = `/data/icons/${uploadedIcon}`;
            syncIconState();
            d.notifyDashboard('iconUploaded', 'Icon uploaded.', 'success');
        });

        clearIconBtn.addEventListener('click', () => {
            iconChoiceSeq += 1;
            pendingIcon = ''; pendingIconSources = [];
            iconUrlInput.value = '';
            syncIconState();
        });

        iconActions.appendChild(uploadIconBtn);
        iconActions.appendChild(clearIconBtn);
        const iconWrap = mkField(cfg('iconUrlOptional', 'Icon URL (opt)'), iconUrlInput);
        // Named so the stylesheet can put it away on a phone, where a row of
        // four icon buttons is most of a screen for a favicon that is fetched
        // for you anyway. Hidden, never removed: the input keeps the value, so
        // editing a bookmark on a phone cannot silently drop its icon.
        iconWrap.dataset.fieldBlock = 'icon';
        iconWrap.appendChild(iconPreview);
        iconWrap.appendChild(iconFileInput);
        iconWrap.appendChild(iconActions);
        // The icon URL is no longer something to type: the input stays as the
        // value the save reads, and the card (below) is what the reader sees.
        iconUrlInput.hidden = true;
        // The picker's strings live under dashboard., as the drawer's do; a
        // key not translated yet reads its English fallback, not its name.
        const iconSetT = (key, fallback, vars) => {
            const full = `dashboard.${key}`;
            const said = d.language?.t(full);
            const text = said && said !== full ? said : String(fallback);
            return text.replace(/\{(\w+)\}/g, (_, k) => (vars && k in vars ? vars[k] : `{${k}}`));
        };
        const takeSetIcon = (icon) => {
            iconChoiceSeq += 1;
            pendingIcon = icon; pendingIconSources = [];
            iconIsFetched = false;
            iconUrlInput.value = `/data/icons/${icon}`;
            syncIconState();
            void refreshIconSuggestions();
        };
        const openIconPicker = async (anchor, query) => {
            let picker = null;
            try {
                picker = await window.IconSetAuto?.loadPicker();
            } catch {
                picker = null;
            }
            picker?.open(anchor, {
                query: query || iconSetAutoName,
                t: iconSetT,
                notify: (msg, kind) => d.showNotification?.(msg, kind),
                onPick: takeSetIcon,
                // Not inside the dialog: its backdrop-filter makes it the containing block of
                // fixed boxes and it clips them, so a picker from the right column was cut off.
                container: document.body,
            });
        };
        // The app the sets match for the address, named for the picker's
        // search; and the suggestions under the address, refreshed with it.
        let iconSetAutoName = '';
        let suggestSeq = 0;
        const refreshIconSuggestions = async () => {
            const urlValue = (urlInput.value || '').trim();
            const mine = ++suggestSeq;
            let picker = null;
            try {
                picker = urlValue ? await window.IconSetAuto?.loadPicker() : null;
            } catch {
                picker = null;
            }
            if (mine !== suggestSeq || !card) return;
            if (!picker) {
                card.suggestionsHost.hidden = true;
                card.setAutoIcon(null);
                return;
            }
            const results = await picker.renderSuggestions(card.suggestionsHost, {
                url: urlValue,
                currentIcon: pendingIcon,
                t: iconSetT,
                notify: (msg, kind) => d.showNotification?.(msg, kind),
                onPick: takeSetIcon,
                onMore: (btn, name) => void openIconPicker(btn, name),
            });
            if (mine !== suggestSeq || results === null) return;
            iconSetAutoName = results?.[0]?.name || '';
            // The letter, chosen on purpose, is what the card shows too; the
            // suggestions stay, one click from changing it.
            card.setAutoIcon(bookmark.iconMode === 'letter' && !pendingIcon ? null : (results?.[0] || null));
        };
        card = window.BookmarkFormCard.mount(cardHost, {
            t: (key, fallback) => {
                if (key.startsWith('iconSet')) return iconSetT(key, fallback);
                return d.language?.t(key) || fallback;
            },
            onChooseAppIcon: (anchor) => void openIconPicker(anchor),
            onUpload: () => iconFileInput.click(),
            onFetchAgain: () => { void runPreviewFetch({ force: true }); },
            onClear: () => { iconChoiceSeq += 1; pendingIcon = ''; pendingIconSources = []; iconUrlInput.value = ''; syncIconState(); void refreshIconSuggestions(); },
            // The page's text again; an icon of the reader's own stays.
            onRetry: () => { void runPreviewFetch({ force: true, icon: false }); },
        });
        // The old icon block stays in the form as the value the save reads --
        // the URL input, the file input -- and out of sight: the card is what
        // the reader sees and acts on.
        iconWrap.hidden = true;
        cardHost.appendChild(iconWrap);
        card.setName(nameInput.value);
        nameInput.addEventListener('input', () => card.setName(nameInput.value));
        syncIconState();
        if (isCreate && !String(bookmark.url || '').trim()) card.setIdle();
        if (String(bookmark.url || '').trim()) void refreshIconSuggestions();
        if (!isCreate) {
            card.setLoading(bookmark.url || '');
            card.setPreview({
                url: bookmark.url,
                description: bookmark.previewDesc || '',
                image: bookmark.previewImage || '',
            });
        }
        let lastFetchedUrl = isCreate ? '' : String(bookmark.url || '').trim();
        // The address whose page this form has already read (its own preview
        // fetch), for which Read page has nothing to add.
        let pageReadUrl = '';
        const onPreview = (preview) => {
            // This form just read the page: Read page would only repeat it.
            pageReadUrl = urlInput.value.trim();
            card.setPreview(preview || { url: urlInput.value.trim() });
            void refreshIconSuggestions();
            title.offer(preview?.title, urlInput.value.trim(), preview?.originalTitle);
            void refreshSuggestions(Array.isArray(preview?.keywords) ? preview.keywords : []);
            feedRow?.refresh();
        };
        /*
         * One read per address, and only the latest one counts.
         *
         * A second address while the first was still being read used to be
         * skipped, and the first answer -- arriving last -- painted over the
         * card. Each read now carries a number; an answer for an address that
         * is no longer in the field is dropped.
         *
         * An icon this form fetched belongs to the address it came from, so a
         * new address replaces it. One the reader uploaded, or the one the
         * bookmark already had, is theirs and stays until Fetch again.
         */
        let fetchSeq = 0;
        // Whether this form fetched anything yet: until then the stored name and
        // icon belong to the stored address, and typing it back needs no read.
        let fetchedHere = false;
        const dropFetchedIcon = () => {
            pendingIcon = '';
            pendingIconSources = [];
            iconUrlInput.value = '';
            iconIsFetched = false;
            syncIconState();
        };
        // What was fetched belongs to the address it came from. Kept until the
        // next fetch, a corrected address saved at once took the old name and
        // icon along, and an answer still on its way filled them in.
        urlInput.addEventListener('input', () => {
            if (!lastFetchedUrl || (urlInput.value || '').trim() === lastFetchedUrl) return;
            fetchSeq += 1;
            if (fetchedHere || lastFetchedUrl !== String(bookmark.url || '').trim()) lastFetchedUrl = '';
            title.fetching();
            if (iconIsFetched) dropFetchedIcon();
        });
        const runPreviewFetch = async ({ force = false, icon = force } = {}) => {
            const urlValue = (urlInput.value || '').trim();
            if (!urlValue) return;
            if (!force && urlValue === lastFetchedUrl) return;
            lastFetchedUrl = urlValue;
            fetchedHere = true;
            const seq = ++fetchSeq;
            card.setLoading(urlValue);
            title.fetching(urlValue);
            draftKeywords = [];
            // A bookmark set to its letter gets no fetched icon unless asked
            // for with Fetch again.
            const replaceIcon = icon || ((!pendingIcon || iconIsFetched) && bookmark.iconMode !== 'letter');
            // The last address's icon is not this one's: the letter stands in
            // until the new page answers.
            if (iconIsFetched) card.setIcon('');
            const iconChoice = iconChoiceSeq;
            const { sources, preview } = await this.fetchPreviewAndIcon(urlValue, { withIcon: replaceIcon });
            if (seq !== fetchSeq || !document.contains(form)) return;
            if (replaceIcon && iconChoice === iconChoiceSeq) {
                if (sources.length) {
                    pendingIcon = '';
                    pendingIconSources = sources;
                    iconUrlInput.value = '';
                    iconIsFetched = true;
                } else if (iconIsFetched || (icon && preview?.setIcon)) {
                    // The old address's icon is not this one's -- and on Fetch
                    // again, an app the icon sets know gives up its favicon
                    // for the set icon, as a new bookmark would.
                    dropFetchedIcon();
                }
                syncIconState();
            }
            onPreview(preview);
        };

        let noteInput = document.createElement('textarea');
        noteInput.className = 'bookmark-inline-textarea';
        noteInput.value = bookmark.note || '';
        const noteField = mkField(d.language.t('bookmark.noteLabel') || 'Note', noteInput);
        noteField.dataset.fieldBlock = 'note';

        const tagsInput = document.createElement('input');
        tagsInput.type = 'text';
        tagsInput.className = 'bookmark-inline-input';
        tagsInput.placeholder = cfg('detailTagsPlaceholder', 'work, dev, personal…');
        tagsInput.value = (Array.isArray(bookmark.tags) ? bookmark.tags : []).join(', ');
        tagsInput.dataset.field = 'tags';
        const tagsField = mkField(cfg('detailTagsLabel', 'Tags'), tagsInput);
        const tagsSuggest = document.createElement('div');
        tagsSuggest.className = 'tag-suggest-chips bookmark-form-tags-suggest';
        tagsSuggest.hidden = true;
        tagsField.appendChild(tagsSuggest);
        const tagsRefresh = document.createElement('button');
        tagsRefresh.type = 'button';
        tagsRefresh.className = 'bookmark-form-tags-suggest-refresh';
        tagsRefresh.textContent = '↻';
        tagsRefresh.setAttribute('aria-label', cfg('tagSuggestRefresh', 'Suggest tags again'));
        tagsRefresh.title = cfg('tagSuggestRefresh', 'Suggest tags again');
        tagsField.appendChild(tagsRefresh);
        addInfo('tags', tagsField, tagsInput, cfg('bookmarkTagsInfo',
            'Comma-separated. Suggestions come from your rules, the catalogue, what other bookmarks on this site carry and the words on the page. ✕ turns one down for this site everywhere.'));

        /*
         * What the engine would tag this bookmark.
         *
         * The same answer Config, the inbox and Kept give, for a bookmark that
         * may not exist yet: the collection is the evidence, the address and
         * the tags in the field are the question, and the page's own words --
         * from this form's fetch, or stored for a bookmark being edited --
         * are the last source.
         */
        const currentTags = () => tagsInput.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
        let draftKeywords = [];
        // The address last searched for, so "nothing found" is said for that
        // one and the Search button comes back when the address changes.
        let searchedUrl = '';
        const refreshSuggestions = async (keywords) => {
            if (Array.isArray(keywords)) draftKeywords = keywords;
            const live = window.TagSuggestLive;
            const chips = window.TagSuggestChips;
            const url = (urlInput.value || '').trim();
            if (!live || !chips || !url) {
                chips?.render(tagsSuggest, []);
                return;
            }
            // The catalogue, and online for a site it does not know -- the
            // reader is waiting on this one link. Search below asks again.
            await live.ensureCatalogue([url]);
            if (!draftKeywords.length) {
                draftKeywords = (await live.storedKeywords())[url] || [];
            }
            if (!document.contains(form)) return;
            const offers = live.forDraft(d, { url, tags: currentTags(), keywords: draftKeywords });
            chips.render(tagsSuggest, offers, {
                limit: 3,
                label: cfg('tagSuggestLabel', 'suggested'),
                t: (key, fallback, params) => d.formatDashboardLabel(key.replace(/^dashboard\./, ''), params || {}, fallback),
                onAccept: (tag) => {
                    const tags = currentTags();
                    if (!tags.includes(tag)) tags.push(tag);
                    tagsInput.value = tags.join(', ');
                    tagsInput.dispatchEvent(new Event('input', { bubbles: true }));
                    // The chips are redrawn, and the one that had the focus
                    // goes with them; the tags field is where it belongs next.
                    tagsInput.focus({ preventScroll: true });
                    void refreshSuggestions();
                },
                onRefuse: (offer) => {
                    tagsInput.focus({ preventScroll: true });
                    void chips.refuse(d, offer, { onUpdated: () => { void refreshSuggestions(); } });
                },
            });
            if (!offers.length) showTagSearch(url);
        };
        /*
         * Nothing to suggest: offer to read the page.
         *
         * The catalogue and Wikidata have already been asked by now -- on its
         * own, when the address was filled in -- so asking them again would
         * only repeat their answer. What is left is the page itself: its
         * keywords, tags and heading, which can name a subject neither of them
         * knows (a Dutch weather site that Wikidata only calls "website").
         * Read fresh, on the progress overlay, and fed to the same chips.
         */
        const showTagSearch = (url) => {
            if (searchedUrl !== url && pageReadUrl === url) return;
            tagsSuggest.hidden = false;
            if (searchedUrl === url) {
                const none = document.createElement('span');
                none.className = 'tag-suggest-none';
                none.textContent = cfg('tagReadPageNone', 'The page does not say what it is about either.');
                tagsSuggest.replaceChildren(none);
                return;
            }
            const read = document.createElement('button');
            read.type = 'button';
            read.className = 'tag-suggest-search';
            read.setAttribute('data-tag-draft-read', '');
            read.textContent = `⌕ ${cfg('tagReadPage', 'Read page')}`;
            read.title = cfg('tagReadPageHint', 'Read this page for words that say what it is about');
            read.addEventListener('click', async (e) => {
                e.preventDefault();
                read.disabled = true;
                let keywords = [];
                const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
                const work = async () => {
                    const res = await fetcher(`/api/bookmark-preview?refresh=1&url=${encodeURIComponent(url)}`);
                    const preview = res.ok ? await res.json() : null;
                    keywords = Array.isArray(preview?.keywords) ? preview.keywords : [];
                };
                try {
                    await (window.ProgressOverlay?.run
                        ? window.ProgressOverlay.run(cfg('tagReadPageProgress', 'Reading the page…'), url, work, { delay: 0 })
                        : work());
                } catch {
                    keywords = [];
                } finally {
                    searchedUrl = url;
                }
                if (!document.contains(form)) return;
                await refreshSuggestions(keywords);
                if (tagsSuggest.isConnected && !tagsSuggest.hidden) {
                    tagsSuggest.querySelector('button')?.focus?.({ preventScroll: true });
                }
            });
            tagsSuggest.replaceChildren(read);
        };
        tagsRefresh.addEventListener('click', (e) => {
            e.preventDefault();
            void refreshSuggestions();
        });
        // Editing: the bookmark already has an address, so its suggestions are
        // there from the start, from stored words and without reading the page.
        if (!isCreate) void refreshSuggestions();
        /*
         * Adding with an address already in it -- a paste sent to Add
         * bookmark, the inbox, `:new <url>`, the extension -- reads the page
         * now. That address never had an input event, so the blur fetch below
         * gave up on it and the form stayed empty until the reader left the
         * field a second time.
         */
        if (isCreate && urlInput.value.trim()) {
            const normalized = window.BookmarkUrlUtils?.ensureHttpUrl(urlInput.value) || urlInput.value.trim();
            if (normalized !== urlInput.value) urlInput.value = normalized;
            void runPreviewFetch();
        }
        const sessionTags = new Set();
        (d.allBookmarks?.length ? d.allBookmarks : d.bookmarks ?? []).forEach((bm) => (
            (bm.tags || []).forEach((t) => sessionTags.add(t))
        ));
        if (typeof TagAutocomplete !== 'undefined') {
            TagAutocomplete.attach(tagsInput, () => {
                tagsInput.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
                    .forEach((t) => sessionTags.add(t));
                return [...sessionTags];
            });
        }

        const shortcutInput = document.createElement('input');
        shortcutInput.type = 'text';
        shortcutInput.className = 'bookmark-inline-input';
        shortcutInput.dataset.field = 'shortcut';
        shortcutInput.maxLength = 5;
        shortcutInput.value = (bookmark.shortcut || '').toUpperCase();
        // The warning about a letter appeared under the field as you typed and
        // pushed everything below it down — a form moving under the hands of the
        // person filling it in. It is a bubble on the field now, and the field
        // keeps its red border, so the signal is still immediate without the
        // layout shifting. The span stays as the screen-reader copy: a live
        // region, because the message appears while typing rather than on open.
        const shortcutConflictHint = document.createElement('span');
        shortcutConflictHint.className = 'bookmark-inline-conflict sr-only';
        shortcutConflictHint.setAttribute('role', 'status');
        shortcutConflictHint.setAttribute('aria-live', 'polite');
        let shortcutMessage = '';
        let shortcutIsConflict = false;
        const syncShortcutConflict = (value) => {
            const normalized = String(value || '').trim();
            const conflict = Boolean(normalized) && this.hasShortcutConflict(normalized, bookmarkRef);
            shortcutInput.classList.toggle('field-conflict', conflict);
            shortcutIsConflict = conflict;
            // Not a conflict but worth knowing: with a row selected the grid
            // claims c, g, j, k and x, so a bookmark on one of them answers only
            // part of the time — and on c, never.
            shortcutMessage = conflict
                ? (d.language?.t('config.shortcutConflict') || 'Shortcut already in use')
                : (window.ShortcutKeys?.gridKeyNote?.(
                    normalized, (key, fallback) => d.language?.t(key) || fallback) || '');
            shortcutConflictHint.textContent = shortcutMessage;
            if (!shortcutMessage) {
                window.FieldPopover?.hide(shortcutInput);
            } else if (document.activeElement === shortcutInput) {
                // Only while the field is being used: a message that opened on a
                // form the reader had not reached yet would be a bubble over
                // whatever they were actually looking at.
                window.FieldPopover?.show(shortcutInput, shortcutMessage, {
                    variant: conflict ? 'warning' : '',
                });
            }
        };
        window.FieldPopover?.attach(shortcutInput, () => shortcutMessage, {
            variant: () => (shortcutIsConflict ? 'warning' : ''),
            // The live region above is already the screen-reader copy; a second
            // description would say the same thing twice.
            describe: false,
        });
        shortcutInput.addEventListener('input', (e) => {
            e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
            syncShortcutConflict(e.target.value);
        });
        syncShortcutConflict(shortcutInput.value);
        const shortcutField = mkField(cfg('shortcut', 'Shortcut'), shortcutInput);
        shortcutField.appendChild(shortcutConflictHint);
        addInfo('shortcut', shortcutField, shortcutInput, cfg('bookmarkShortcutInfo',
            'Letters that open this bookmark from the dashboard. The grid keeps a few keys of its own; the field says when you pick one.'));

        // The "create" entry sits at the top of each dropdown, so adding a page or
        // category is one click away from the field it belongs to — no trip to the
        // config view mid-edit. Picking it swaps the select for a name input.
        const NEW_OPTION_VALUE = '__new__';
        // Pages and categories are made on a desktop: a phone's form has no "New…" entries.
        const isPhoneForm = window.MobileExperience?.isPhoneLayout?.() === true;

        const mkNewOption = (labelText) => {
            const o = document.createElement('option');
            o.value = NEW_OPTION_VALUE;
            o.className = 'bookmark-inline-new-option';
            o.textContent = labelText;
            return o;
        };

        const catSelect = document.createElement('select');
        catSelect.className = 'bookmark-inline-select';
        const fillCatSelect = (cats, selectedId) => {
            catSelect.replaceChildren();
            if (!isPhoneForm) catSelect.appendChild(mkNewOption(cfg('addNewCategoryOption', '➕ New category…')));
            const optEmpty = document.createElement('option');
            optEmpty.value = '';
            optEmpty.textContent = '—';
            catSelect.appendChild(optEmpty);
            let matched = false;
            (cats || []).forEach((cat) => {
                const o = document.createElement('option');
                o.value = cat.id || '';
                o.textContent = cat.name || cat.id || '';
                if (String(selectedId ?? '') === String(cat.id ?? '')) {
                    o.selected = true;
                    matched = true;
                }
                catSelect.appendChild(o);
            });
            if (!matched) {
                catSelect.value = '';
            }
            return matched;
        };
        fillCatSelect(d.categories || [], bookmark.category);
        const catField = mkField(cfg('category', 'Category'), catSelect);

        const pageSelect = document.createElement('select');
        pageSelect.className = 'bookmark-inline-select';
        const currentPageId = Number(d.currentPageId);
        const sourcePageId = Number(bookmarkRef.pageId || d.currentPageId);
        /*
         * An unsorted bookmark's own page is not in d.pages -- it is hidden, and
         * nothing on the dashboard routes to it -- so without an entry of its
         * own the select fell through to the first real page and every save
         * from the Unsorted view silently filed the bookmark. Giving it an
         * option makes staying put the default and choosing a page the
         * deliberate act that promotes it onto the dashboard.
         */
        const unsortedPageId = window.UnsortedPage?.PAGE_ID;
        const isUnsortedSource = Number.isFinite(Number(unsortedPageId))
            && sourcePageId === Number(unsortedPageId);
        const fillPageSelect = (pages, selectedId) => {
            pageSelect.replaceChildren();
            if (!isPhoneForm) pageSelect.appendChild(mkNewOption(cfg('addNewPageOption', '➕ New page…')));
            const list = Array.isArray(pages) ? pages : [];
            let matched = false;
            if (isUnsortedSource) {
                const o = document.createElement('option');
                o.value = String(unsortedPageId);
                o.textContent = d.pageNav?.unsortedPageLabel?.() || 'Unsorted';
                if (Number(selectedId) === Number(unsortedPageId)) {
                    o.selected = true;
                    matched = true;
                }
                pageSelect.appendChild(o);
            }
            list.forEach((page) => {
                const o = document.createElement('option');
                o.value = page.id;
                o.textContent = page.name || String(page.id);
                if (Number(page.id) === Number(selectedId)) {
                    o.selected = true;
                    matched = true;
                }
                pageSelect.appendChild(o);
            });
            // "New page…" is the first option, so an unmatched id would leave the
            // select showing it as the current page. Fall back to a real page.
            if (!matched && list.length > 0) {
                pageSelect.value = String(list[0].id);
            }
        };
        fillPageSelect(d.pages, sourcePageId);
        const pageField = mkField(cfg('page', 'Page'), pageSelect);

        // Tags, then where it goes, then how it is watched, then the note. The
        // flag row is created further down (it needs the bookmark state), so
        // its slot is reserved here and filled in place.
        const place = document.createElement('div');
        place.className = 'bookmark-form-place';
        place.appendChild(pageField);
        place.appendChild(catField);
        place.appendChild(shortcutField);
        const flagsRow = document.createElement('div');
        flagsRow.className = 'bookmark-form-flags-row';
        const togglesSlot = document.createComment('bookmark-inline-toggles');
        flagsRow.appendChild(togglesSlot);
        colWhere.appendChild(tagsField);
        colWhere.appendChild(place);
        colWhere.appendChild(flagsRow);
        colWhere.appendChild(noteField);
        noteInput.dataset.field = 'note';

        // When to be reminded of the link. Not part of Save: choosing a time
        // writes it at once (PATCH), like the clock on the row, so an edit that
        // is later cancelled does not take the reminder with it.
        if (!isCreate && d.reminders && bookmark?.url) {
            const remindButton = document.createElement('button');
            remindButton.type = 'button';
            remindButton.className = 'bookmark-inline-remind';
            const paintRemind = () => {
                const at = Number(bookmark.remindAt) || 0;
                remindButton.textContent = at > 0
                    ? d.reminders.t('bookmark.remindSet', 'Reminder: {time}', { time: d.reminders.formatWhen(at) })
                    : d.reminders.t('bookmark.remindNone', 'No reminder');
            };
            paintRemind();
            remindButton.addEventListener('click', () => {
                d.reminders.openMenu({ bookmark, pageId: Number(bookmark.pageId) || Number(d.currentPageId) }, remindButton, { onDone: paintRemind });
            });
            const remindField = mkField(d.reminders.t('bookmark.remindLabel', 'Remind me'), remindButton);
            remindField.dataset.fieldBlock = 'remind';
            colWhere.appendChild(remindField);
        }

        const loadCategoriesForPage = async (pageId) => (
            Number(pageId) === currentPageId
                ? (d.categories || [])
                : await fetch(`/api/categories?page=${pageId}`).then(r => r.ok ? r.json() : []).catch(() => [])
        );

        // rebaseline: the form filled this in itself. A page or category the
        // reader picked is an edit, and Escape asks before dropping it.
        const reloadCatSelectForPage = async (pageId, preferredId, { rebaseline = false } = {}) => {
            const cats = await loadCategoriesForPage(pageId);
            // Loads are not awaited in order: a promote asks for the destination
            // page's list while the remote branch asks for the source page's.
            // Whichever lands last used to win; only the selected page's counts.
            if (String(pageSelect.value) !== String(pageId)) return;
            const wanted = preferredId !== undefined ? preferredId : catSelect.value;
            let matched = fillCatSelect(cats, wanted);
            // Back on the bookmark's own page it keeps its own category, none
            // included.
            const ownPage = !isCreate && Number(pageId) === sourcePageId;
            if (!matched && ownPage) {
                matched = fillCatSelect(cats, bookmark.category);
            }
            // No match from previous page — default to first real category so bookmark doesn't land in Others
            if (!matched && !ownPage && cats.length > 0) {
                catSelect.value = cats[0].id || '';
            }
            // What cancelling "New category…" goes back to.
            lastSelected.category = catSelect.value;
            if (rebaseline && d._inlineEditContext?.fields?.catSelect === catSelect) {
                this.refreshInlineEditBaseline(bookmarkRef, d._inlineEditContext.fields, { placeOnly: true });
            }
        };

        // ─── Inline create: page / category without leaving the form ────────────
        // Each select gets a sibling row holding a name input and confirm/cancel
        // buttons. The row replaces the select in place, so the form's height and
        // the field's position never move.
        const lastSelected = { page: String(sourcePageId), category: catSelect.value };

        const mkInlineCreateRow = (kind, placeholder) => window.InlineCreateRow.create({
            kind,
            placeholder,
            labels: {
                create: cfg('create', 'Create'),
                cancel: d.formatDashboardLabel('cancel', {}, 'Cancel'),
            },
        });

        // Set once the page › category field exists: a create row that closes
        // gives the field back its place.
        let afterInlineCreate = () => {};
        const closeInlineCreate = (kind, ui, select) => {
            ui.box.hidden = true;
            ui.error.hidden = true;
            ui.input.value = '';
            select.hidden = false;
            select.value = lastSelected[kind];
            afterInlineCreate(kind, { created: false });
        };

        const openInlineCreate = (kind, ui, select) => {
            // Put the previous value back straight away rather than on close: a save
            // while this row is open must not read __new__ as the target page or
            // category. The row on screen, not the sentinel, is the pending state.
            select.value = lastSelected[kind];
            select.hidden = true;
            ui.box.hidden = false;
            ui.error.hidden = true;
            ui.input.value = '';
            ui.input.focus({ preventScroll: true });
        };

        const wireInlineCreate = (kind, ui, select, confirm) => {
            window.InlineCreateRow.wire(ui, {
                submit: async (name) => {
                    const failure = await confirm(name);
                    if (failure) {
                        return failure;
                    }
                    // Success puts the select back in the row's place; the caller's
                    // `confirm` has already refilled it with the new page/category.
                    ui.box.hidden = true;
                    ui.error.hidden = true;
                    ui.input.value = '';
                    select.hidden = false;
                    afterInlineCreate(kind, { created: true });
                    return null;
                },
                onCancel: () => closeInlineCreate(kind, ui, select),
            });
            // The form's Escape listener runs in the capture phase on document, so
            // it hands the key back here through this hook rather than racing it.
            ui.box.__closeInlineCreate = () => closeInlineCreate(kind, ui, select);
        };

        const pageCreate = mkInlineCreateRow(
            'page',
            cfg('newPageNamePlaceholder', 'Page name'),
        );
        pageField.appendChild(pageCreate.box);

        const catCreate = mkInlineCreateRow(
            'category',
            cfg('newCategoryNamePlaceholder', 'Category name'),
        );
        catField.appendChild(catCreate.box);

        wireInlineCreate('page', pageCreate, pageSelect, async (name) => {
            const created = await this.createPageFromForm(name);
            if (created.error) {
                return created.error;
            }
            fillPageSelect(d.pages, created.id);
            lastSelected.page = String(created.id);
            // A brand-new page has no categories yet, so the category select
            // resets to "—" rather than keeping the old page's choice.
            await reloadCatSelectForPage(created.id, '');
            lastSelected.category = catSelect.value;
            this.refreshInlineEditBaselineIfActive(bookmarkRef);
            return null;
        });

        wireInlineCreate('category', catCreate, catSelect, async (name) => {
            const pageId = Number(pageSelect.value) || sourcePageId;
            const created = await this.createCategoryFromForm(pageId, name);
            if (created.error) {
                return created.error;
            }
            await reloadCatSelectForPage(pageId, created.id);
            lastSelected.category = catSelect.value;
            this.refreshInlineEditBaselineIfActive(bookmarkRef);
            return null;
        });

        pageSelect.addEventListener('change', () => {
            if (pageSelect.value === NEW_OPTION_VALUE) {
                openInlineCreate('page', pageCreate, pageSelect);
                return;
            }
            lastSelected.page = pageSelect.value;
            void reloadCatSelectForPage(pageSelect.value);
        });

        // Promoting starts on the page it is being promoted to, with that
        // page's categories: saving is then the move, as picking the page by
        // hand would be. Unsorted stays in the list, for changing one's mind.
        const promoteTo = Number(this._formModalContext?.promoteToPageId);
        if (promoteTo > 0 && promoteTo !== sourcePageId
            && [...pageSelect.options].some((o) => Number(o.value) === promoteTo)) {
            pageSelect.value = String(promoteTo);
            lastSelected.page = pageSelect.value;
            void reloadCatSelectForPage(promoteTo, '', { rebaseline: true });
        }

        catSelect.addEventListener('change', () => {
            if (catSelect.value === NEW_OPTION_VALUE) {
                openInlineCreate('category', catCreate, catSelect);
                return;
            }
            lastSelected.category = catSelect.value;
        });

        /*
         * Page and category as one field. The two selects stay in the form,
         * hidden, as the value the save reads; the field writes them.
         */
        pageField.hidden = true;
        catField.hidden = true;
        const placeHost = document.createElement('div');
        const placeField = mkField(cfg('bookmarkPlaceLabel', 'Page › category'), placeHost);
        place.insertBefore(placeField, shortcutField);
        const pageNameOf = (pageId) => {
            if (isUnsortedSource && Number(pageId) === Number(unsortedPageId)) {
                return d.pageNav?.unsortedPageLabel?.() || 'Unsorted';
            }
            const found = (d.pages || []).find((p) => Number(p.id) === Number(pageId));
            return found?.name || String(pageId || '');
        };
        const placeUi = window.BookmarkFormPlace.mount(placeHost, {
            t: (key, fallback) => d.language?.t(key) || fallback,
            getLabel: () => {
                const catName = catSelect.selectedOptions?.[0]?.textContent || '—';
                return `${pageNameOf(pageSelect.value)} › ${catSelect.value ? catName : '—'}`;
            },
            getValue: () => ({ pageId: pageSelect.value, categoryId: catSelect.value }),
            getGroups: async () => {
                const pages = [...(d.pages || [])];
                const groups = await Promise.all(pages.map(async (p) => ({
                    pageId: p.id,
                    pageName: p.name || String(p.id),
                    categories: (await loadCategoriesForPage(p.id))
                        .map((c) => ({ id: c.id, name: c.name || c.id })),
                })));
                if (isUnsortedSource) {
                    groups.unshift({ pageId: unsortedPageId, pageName: pageNameOf(unsortedPageId), categories: [{ id: '', name: '—' }] });
                }
                return groups;
            },
            onPick: async (pageId, categoryId) => {
                if (String(pageSelect.value) !== String(pageId)) {
                    pageSelect.value = String(pageId);
                    lastSelected.page = String(pageId);
                    await reloadCatSelectForPage(pageId, categoryId);
                } else {
                    catSelect.value = String(categoryId);
                }
                lastSelected.category = catSelect.value;
            },
            // The two create rows the selects always had, in the field's place.
            onNewCategory: (name = '') => {
                placeUi.hideTrigger();
                openInlineCreate('category', catCreate, catSelect);
                // What was typed in the popover's filter is the name meant.
                if (name) catCreate.input.value = name;
            },
            onNewPage: () => {
                placeUi.hideTrigger();
                openInlineCreate('page', pageCreate, pageSelect);
            },
        });
        placeField.appendChild(pageCreate.box);
        placeField.appendChild(catCreate.box);
        afterInlineCreate = (kind, { created }) => {
            // A new page has no categories yet, so its first one is asked for
            // straight away rather than leaving the bookmark on "—".
            if (kind === 'page' && created) {
                openInlineCreate('category', catCreate, catSelect);
                return;
            }
            placeUi.showTrigger();
        };

        if (bookmarkRef.scope === 'remote' && sourcePageId !== currentPageId) {
            void reloadCatSelectForPage(sourcePageId, bookmark.category, { rebaseline: true }).then(() => placeUi.refresh());
        }

        // The three flags sit together as one compact row of toggle pills directly
        // under Shortcut. Stacked checkbox rows pushed the save buttons off small
        // screens and made the flags easy to miss; as pills they read as one group
        // and cost a single line.
        const suffix = bookmarkIndex >= 0 ? bookmarkIndex : `remote-${bookmarkRef.pageId}`;
        const toggleRow = document.createElement('div');
        toggleRow.className = 'bookmark-inline-toggles';
        toggleRow.setAttribute('role', 'group');
        toggleRow.setAttribute('aria-label', cfg('bookmarkFlags', 'Options'));

        const mkToggle = (id, labelText, checked, iconPath) => {
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.id = id;
            input.checked = Boolean(checked);
            input.className = 'bookmark-inline-toggle-input';

            const label = document.createElement('label');
            label.className = 'bookmark-inline-toggle';
            label.htmlFor = id;
            label.title = labelText;

            const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            icon.setAttribute('viewBox', '0 0 24 24');
            icon.setAttribute('aria-hidden', 'true');
            icon.setAttribute('focusable', 'false');
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', iconPath);
            icon.appendChild(path);

            const text = document.createElement('span');
            text.textContent = labelText;

            label.appendChild(icon);
            label.appendChild(text);
            toggleRow.appendChild(input);
            toggleRow.appendChild(label);
            // The label is the visible control -- the checkbox itself is offscreen
            // -- so anything anchored to this pill has to hang off the label.
            input._toggleLabel = label;
            return input;
        };

        const pinInput = mkToggle(
            `bookmark-inline-pin-${suffix}`,
            cfg('pinnedShort', 'Pinned'),
            bookmark.pinned,
            'M8 3h8l-1 5 3 3v1H6v-1l3-3-1-5zm4 10v8h-1v-8h1z'
        );
        const pinLabel = pinInput._toggleLabel;
        // What the pill does is a sentence people read once. On screen for good
        // it is clutter in a form of eleven fields; on hover, on focus and on tap
        // it is there when it is wanted. `attach` also leaves an sr-only copy
        // behind, so nothing is lost for a screen reader.
        window.FieldPopover?.attach(
            pinLabel,
            () => cfg('pinnedToggleHint', 'Pin this bookmark to the top of its category'),
            { describes: pinInput }
        );

        // Availability checking is one choice of three, not two overlapping flags.
        // Monitor does everything Status check does and more, so offering both as
        // independent checkboxes invited a meaningless "both on" state and left
        // people guessing at the difference.
        const checkModeRow = document.createElement('div');
        checkModeRow.className = 'bookmark-inline-checkmode';
        checkModeRow.setAttribute('role', 'radiogroup');
        checkModeRow.setAttribute('aria-label', cfg('checkModeLabel', 'Availability check'));

        const currentMode = bookmark.monitor ? 'monitor' : (bookmark.checkStatus ? 'periodic' : 'off');
        const modeDefs = [
            ['off', cfg('checkModeOff', 'Off'), cfg('checkModeOffHint', 'No availability checking.')],
            ['periodic', cfg('checkModePeriodic', 'Periodic'), cfg('checkModePeriodicHint', 'Checks once a day and flags the bookmark when it breaks.')],
            ['monitor', cfg('checkModeMonitor', 'Monitor'), cfg('checkModeMonitorHint', 'Checks on your own interval and keeps uptime history, a heartbeat and outage alerts. Includes everything Periodic does.')],
        ];
        const modeInputs = {};
        modeDefs.forEach(([value, labelText, hint]) => {
            const input = document.createElement('input');
            input.type = 'radio';
            input.name = `bookmark-inline-checkmode-${suffix}`;
            input.id = `bookmark-inline-checkmode-${value}-${suffix}`;
            input.value = value;
            input.checked = currentMode === value;
            input.className = 'bookmark-inline-checkmode-input';

            const label = document.createElement('label');
            label.className = 'bookmark-inline-checkmode-option';
            label.htmlFor = input.id;
            label.textContent = labelText;
            // A bubble rather than a native title: the same sentence, but it
            // also opens on focus and on tap, and it is styled like the rest of
            // the form instead of by the operating system.
            window.FieldPopover?.attach(label, () => hint, { describes: input });

            checkModeRow.appendChild(input);
            checkModeRow.appendChild(label);
            modeInputs[value] = input;
        });

        const readCheckMode = () => {
            for (const [value, input] of Object.entries(modeInputs)) {
                if (input.checked) return value;
            }
            return 'off';
        };
        // The two stored booleans are derived from the single choice, so they can
        // never disagree with each other.
        const statusInput = { get checked() { return readCheckMode() === 'periodic'; } };
        const monitorInput = { get checked() { return readCheckMode() === 'monitor'; } };

        const checkModeGroupLabel = cfg('checkModeLabel', 'Availability check');
        const checkModeDescription = () => {
            const def = modeDefs.find(([value]) => value === readCheckMode());
            return def ? `${checkModeGroupLabel} — ${def[1]}: ${def[2]}` : checkModeGroupLabel;
        };

        const monitorIntervalInput = document.createElement('select');
        monitorIntervalInput.id = `bookmark-inline-monitor-interval-${suffix}`;
        monitorIntervalInput.className = 'bookmark-inline-select bookmark-inline-toggle-select';
        // Abbreviated units here (not the config form's full words): the select
        // shares one line with three pills, and "15 minutes" is what pushes it
        // onto a line of its own.
        [
            [5, cfg('monitorIntervalShort5', '5m')],
            [15, cfg('monitorIntervalShort15', '15m')],
            [30, cfg('monitorIntervalShort30', '30m')],
            [60, cfg('monitorIntervalShort60', '1h')],
            [360, cfg('monitorIntervalShort360', '6h')],
            [1440, cfg('monitorIntervalShort1440', '24h')],
        ].forEach(([value, label]) => {
            const opt = document.createElement('option');
            opt.value = String(value);
            opt.textContent = label;
            monitorIntervalInput.appendChild(opt);
        });
        monitorIntervalInput.value = String(window.CheckMode.intervalOf(bookmark));
        monitorIntervalInput.setAttribute('aria-label', cfg('monitorInterval', 'Check every'));
        // The interval rides along in the same row, so turning Monitor on does not
        // reflow the form — it only reveals a select that was already accounted for.
        monitorIntervalInput.hidden = !monitorInput.checked;
        checkModeRow.appendChild(monitorIntervalInput);

        // A small info button opens the full explanation. Hover titles cover the
        // desktop case; this is the path that also works on touch.
        const checkModeInfo = document.createElement('button');
        checkModeInfo.type = 'button';
        checkModeInfo.className = 'bookmark-inline-checkmode-info bookmark-form-info';
        checkModeInfo.dataset.infoFor = 'check';
        checkModeInfo.textContent = 'i';
        checkModeInfo.title = cfg('checkModeExplainTitle', 'How availability checking works');
        checkModeInfo.setAttribute('aria-label', cfg('checkModeExplainTitle', 'How availability checking works'));
        // Hovering the i says what the choice is and what the chosen mode does --
        // the label and the line that used to sit above and below these pills.
        // Clicking it still opens the full explanation.
        window.FieldPopover?.attach(checkModeInfo, checkModeDescription);
        checkModeInfo.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.showCheckModeExplainer();
        });
        checkModeRow.appendChild(checkModeInfo);

        // Watching a feed also needs the page to be reachable, so adding a watch
        // switches the availability check to Periodic when it is off. An
        // availability check that is already on (Periodic or Monitor) is left as
        // it is, and taking the watch away again puts back only what it changed.
        {
            let setByWatch = false;
            const bookmarkWasWatched = !isCreate && Boolean(d.feedWatch?.isWatched?.(bookmark));
            const chooseMode = (value) => {
                modeInputs[value].checked = true;
                modeInputs[value].dispatchEvent(new Event('change', { bubbles: true }));
            };
            Object.values(modeInputs).forEach((input) => {
                input.addEventListener('change', () => {
                    if (!input._byWatch) setByWatch = false;
                });
            });
            feedRowHost.addEventListener('change', () => {
                if (!feedRow || bookmarkWasWatched) return;
                const adding = feedRow.intent()?.action === 'watch';
                if (adding && readCheckMode() === 'off') {
                    modeInputs.periodic._byWatch = true;
                    chooseMode('periodic');
                    modeInputs.periodic._byWatch = false;
                    setByWatch = true;
                } else if (!adding && setByWatch && readCheckMode() === 'periodic') {
                    modeInputs.off._byWatch = true;
                    chooseMode('off');
                    modeInputs.off._byWatch = false;
                    setByWatch = false;
                }
            });
        }

        Object.values(modeInputs).forEach((input) => {
            input.addEventListener('change', () => {
                monitorIntervalInput.hidden = !monitorInput.checked;
                checkModeInfo._fieldPopoverSyncDescription?.();
                // Give a freshly-chosen monitor an explicit interval, so the stored
                // bookmark states its cadence rather than relying on the default.
                if (monitorInput.checked && !Number(monitorIntervalInput.value)) {
                    monitorIntervalInput.value = String(window.CheckMode.DEFAULT_INTERVAL_MINUTES);
                }
            });
        });

        flagsRow.insertBefore(checkModeRow, togglesSlot);
        flagsRow.insertBefore(toggleRow, togglesSlot);

        const actions = document.createElement('div');
        actions.className = 'bookmark-inline-actions';

        const isValidURL = (val) => {
            if (!val) return false;
            try { const u = new URL(val); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; }
        };

        /**
         * Show or clear one field's message.
         *
         * The bubble opens by itself only for the field being used, or when a
         * save was refused -- otherwise pressing a key in the name would put a
         * bubble over the address, which nobody was looking at. Hovering or
         * focusing the field brings it back at any time, through `attach`.
         */
        const setFieldMessage = (input, host, message, { open = false } = {}) => {
            host.textContent = message;
            if (!message) {
                window.FieldPopover?.hide(input);
                return;
            }
            if (open || document.activeElement === input) {
                window.FieldPopover?.show(input, message, { variant: 'warning' });
            }
        };

        const nameErrorText = () => (nameInput.value.trim() ? '' : cfg('nameRequired', 'Name is required'));
        const urlErrorText = () => (isValidURL(urlInput.value.trim())
            ? '' : cfg('urlRequired', 'Valid URL required (e.g. https://example.com)'));

        // Only once the field has been used, or a save has been refused. The form
        // opens with the address focused and empty, and greeting someone with
        // "Valid URL required" before they have typed anything is scolding them
        // for not having started yet.
        let saveWasRefused = false;
        const askedFor = (input) => Boolean(input.dataset.touched) || saveWasRefused;
        window.FieldPopover?.attach(
            nameInput, () => (askedFor(nameInput) ? nameErrorText() : ''),
            { variant: 'warning', describe: false }
        );
        window.FieldPopover?.attach(
            urlInput, () => (askedFor(urlInput) ? urlErrorText() : ''),
            { variant: 'warning', describe: false }
        );

        const validateForm = (showErrors = false) => {
            const nameOk = Boolean(nameInput.value.trim());
            const urlOk = isValidURL(urlInput.value.trim());
            if (showErrors) saveWasRefused = true;
            if (showErrors || nameInput.dataset.touched) {
                nameInput.classList.toggle('input-error', !nameOk);
                setFieldMessage(nameInput, nameError, nameErrorText(), { open: showErrors && !nameOk });
            }
            if (showErrors || urlInput.dataset.touched) {
                urlInput.classList.toggle('input-error', !urlOk);
                // A refused save opens the address's bubble only when the name is
                // fine: two bubbles cannot show at once, and the first empty field
                // is the one to answer first.
                setFieldMessage(urlInput, urlError, urlErrorText(), { open: showErrors && nameOk && !urlOk });
            }
            return nameOk && urlOk;
        };

        const syncSaveEnabled = () => {
            const valid = validateForm();
            saveBtn.setAttribute('aria-disabled', valid ? 'false' : 'true');
            saveBtn.classList.toggle('bookmark-inline-save--invalid', !valid);
        };

        const runSave = async (e, { keepOpen = false } = {}) => {
            e.preventDefault();
            e.stopPropagation();
            if (saveBtn.dataset.saving === '1') {
                return;
            }
            if (!validateForm(true)) {
                return;
            }
            const guard = await this.confirmBookmarkFormSave({ isCreate, bookmarkRef, urlInput, pageSelect, catSelect });
            if (!guard.ok) {
                if (guard.focus === 'place') placeUi.open?.();
                return;
            }
            saveBtn.dataset.saving = '1';
            // Taken now: Create + New clears the form before the watch is written.
            const feedIntent = feedRow?.intent() || null;
            const commitFeedWatch = (saved) => window.BookmarkFeedWatchRow?.commit(d, feedIntent, saved);
            try {
                // The favicon found for this address is stored now that the
                // bookmark is; one the server cannot fetch leaves no icon.
                if (!pendingIcon && pendingIconSources.length) {
                    const stored = await this.uploadFirstBookmarkIcon(pendingIconSources);
                    pendingIcon = stored || ''; pendingIconSources = [];
                    if (pendingIcon) iconUrlInput.value = `/data/icons/${pendingIcon}`;
                }
                if (isCreate) {
                    this._allowDuplicateOnce = guard.allowDuplicate === true;
                    await this.createBookmarkFromForm(bookmarkRef, {
                        nameInput,
                        urlInput,
                        iconUrlInput,
                        shortcutInput,
                        catSelect,
                        pageSelect,
                        pinInput,
                        statusInput,
                        monitorInput,
                        monitorIntervalInput,
                        noteInput,
                        tagsInput,
                        commitFeedWatch,
                        getPendingIcon: () => pendingIcon,
                        resetPendingIcon: () => { pendingIcon = ''; pendingIconSources = []; syncIconState(); },
                        // Create + New: the next bookmark starts from nothing,
                        // not from the last one's preview, name and icon.
                        resetForNext: () => {
                            fetchSeq += 1;
                            lastFetchedUrl = '';
                            iconIsFetched = false;
                            draftKeywords = [];
                            title.reset();
                            feedRow?.clear();
                            card.setIdle();
                            card.setIcon('');
                            void refreshIconSuggestions();
                            window.TagSuggestChips?.render(tagsSuggest, []);
                        },
                    }, { keepOpen });
                } else {
                    await this.commitBookmarkInlineEdit(bookmarkRef, {
                        nameInput,
                        urlInput,
                        iconUrlInput,
                        shortcutInput,
                        catSelect,
                        pageSelect,
                        pinInput,
                        statusInput,
                        monitorInput,
                        monitorIntervalInput,
                        noteInput,
                        tagsInput,
                        commitFeedWatch,
                        getPendingIcon: () => pendingIcon,
                    }, row);
                }
                // A saved bookmark may carry new tags, and its page's words are
                // now stored: whatever holds an answer about tags drops it.
                window.TagSuggestLive?.changed?.(d);
            } finally {
                delete saveBtn.dataset.saving;
            }
        };

        const createAnotherBtn = document.createElement('button');
        createAnotherBtn.type = 'button';
        createAnotherBtn.id = 'bookmark-form-create-another';
        createAnotherBtn.className = 'bookmark-inline-action-btn bookmark-inline-create-another';
        createAnotherBtn.textContent = cfg('createAndAddAnother', 'Create + New');
        createAnotherBtn.title = cfg('createAndAddAnotherTitle', 'Save this bookmark and keep the form open to add another');
        createAnotherBtn.hidden = !isCreate;
        createAnotherBtn.addEventListener('mousedown', (e) => { e.stopPropagation(); });
        createAnotherBtn.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
        createAnotherBtn.addEventListener('click', (e) => { void runSave(e, { keepOpen: true }); });

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'bookmark-inline-action-btn bookmark-inline-save';
        // A phone's bar holds two buttons, so the label is the short one.
        const onPhone = window.MobileExperience?.isPhoneLayout?.() === true;
        // The add form and the edit form are one sheet on a phone, down to the
        // label of the button that saves.
        saveBtn.textContent = isCreate && !onPhone ? cfg('addNewBookmark', 'Add bookmark') : cfg('saveChanges', 'Save');
        saveBtn.setAttribute('aria-disabled', 'false');
        saveBtn.addEventListener('mousedown', (e) => {
            e.stopPropagation();
        });
        saveBtn.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
        });
        saveBtn.addEventListener('click', runSave);

        nameInput.addEventListener('input', () => { nameInput.dataset.touched = '1'; syncSaveEnabled(); });
        urlInput.addEventListener('input', () => { urlInput.dataset.touched = '1'; syncSaveEnabled(); });
        nameInput.addEventListener('blur', () => { nameInput.dataset.touched = '1'; validateForm(); syncSaveEnabled(); });
        urlInput.addEventListener('blur', () => {
            const normalized = window.BookmarkUrlUtils?.ensureHttpUrl(urlInput.value) || urlInput.value.trim();
            if (normalized && normalized !== urlInput.value.trim()) urlInput.value = normalized;
            urlInput.dataset.touched = '1';
            validateForm();
            syncSaveEnabled();
        });
        syncSaveEnabled();
        syncSaveFromTitle = () => syncSaveEnabled();

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'bookmark-inline-action-btn';
        cancelBtn.textContent = d.formatDashboardLabel('cancel', {}, 'Cancel');
        const stopActionPointer = (e) => {
            e.stopPropagation();
        };
        cancelBtn.addEventListener('mousedown', stopActionPointer);
        cancelBtn.addEventListener('pointerdown', stopActionPointer);
        cancelBtn.addEventListener('touchstart', stopActionPointer, { passive: true });
        cancelBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            void this.requestCloseBookmarkFormModal('cancel');
        });

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'bookmark-inline-action-btn bookmark-inline-delete';
        deleteBtn.textContent = cfg('delete', 'Delete');
        deleteBtn.hidden = isCreate;
        deleteBtn.addEventListener('mousedown', stopActionPointer);
        deleteBtn.addEventListener('pointerdown', stopActionPointer);
        deleteBtn.addEventListener('touchstart', stopActionPointer, { passive: true });
        deleteBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            d._inlineEditConfirmOpen = true;
            try {
                await this.deleteBookmarkInline(bookmarkRef);
            } finally {
                d._inlineEditConfirmOpen = false;
            }
        });

        const hint = document.createElement('span');
        hint.className = 'bookmark-inline-hint';
        // The handler below already accepts metaKey alongside ctrlKey — this
        // just makes the hint tell a Mac user which key that means.
        const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '');
        hint.textContent = isMac
            ? d.formatDashboardLabel('inlineEditHintMac', {}, '⌘+Enter to save · Esc to cancel')
            : d.formatDashboardLabel('inlineEditHint', {}, 'Ctrl+Enter to save · Esc to cancel');
        // Where you leave on the left -- the key hint when adding, Delete when
        // editing -- and the ways out on the right, with the one that saves last.
        // No key hint on a phone, and nothing to hold it: the bar is Cancel and Create.
        if (!(isCreate && onPhone)) actions.appendChild(isCreate ? hint : deleteBtn);
        const actionsEnd = document.createElement('div');
        actionsEnd.className = 'bookmark-inline-actions-end';
        actionsEnd.appendChild(cancelBtn);
        // Create + New is for a keyboard and a stream of links; a phone adds one at a time.
        if (isCreate && !onPhone) actionsEnd.appendChild(createAnotherBtn);
        actionsEnd.appendChild(saveBtn);
        actions.appendChild(actionsEnd);

        form.appendChild(actions);

        form.addEventListener('keydown', async (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void runSave(e);
            }
        });

        container.appendChild(form);
        const dialog = this._formModalShell?.querySelector('.bookmark-form-modal-dialog');
        this.applySolidInlineEditSurfaces(null, form);
        if (dialog) {
            /*
             * The sheet paints itself.
             *
             * An inline background here outranked the stylesheet, so the sheet
             * was the page colour whatever the CSS asked for. The form inside
             * it stays transparent: it is not a surface of its own, it is the
             * contents of one.
             */
            form.style.background = 'transparent';
            /*
             * Nor do the text fields keep the opaque fill applySolidInlineEditSurfaces
             * gave them: that is for a form lying over the blurred grid, and an inline
             * background outranks the sheet's own field fill. Selects keep theirs,
             * because a native list needs a background to be drawn on.
             */
            form.querySelectorAll('.bookmark-inline-input, .bookmark-inline-textarea').forEach((node) => {
                node.style.removeProperty('background');
            });
        }
        d._inlineEditContext = {
            bookmarkRef,
            row,
            fields: {
                nameInput,
                urlInput,
                shortcutInput,
                catSelect,
                pageSelect,
                pinInput,
                statusInput,
                monitorInput,
                monitorIntervalInput,
                noteInput,
                tagsInput,
                getPendingIcon: () => pendingIcon,
            },
        };
        this.refreshInlineEditBaseline(bookmarkRef, d._inlineEditContext.fields);
        // The form opens on the address, adding or editing: it is the first
        // field, the one the rest -- card, name, suggestions -- is read from,
        // and one place to start is easier to trust than two.
        urlInput.focus({ preventScroll: true });

        const onGlobalEsc = async (e) => {
            if (e.key !== 'Escape') return;
            if (!document.contains(form)) {
                globalCleanup();
                return;
            }
            // A question over the form (discard, delete, no category) owns the key.
            if (document.querySelector('#app-modal.show')) return;
            if (d.isModalOpen() && !this._formModalShell?.classList.contains('show')) return;
            // An open "New page/category" row owns Escape: it is the innermost thing
            // on screen, and this listener is in the capture phase, so without the
            // hand-off it would close the whole form before the row ever saw the key.
            // The tag dropdown closes itself on Escape, on the input's own
            // listener, which runs after this one; leave the key to it.
            if (document.querySelector('.tag-ac-dropdown')) return;
            if (window.IconSetPicker?.isOpen()) {
                e.preventDefault();
                e.stopPropagation();
                window.IconSetPicker.close();
                return;
            }
            const cardMenu = form.querySelector('.bookmark-form-card-menu:not([hidden])');
            if (cardMenu) {
                e.preventDefault();
                e.stopPropagation();
                cardMenu.__close?.();
                return;
            }
            const placePop = document.querySelector('.bookmark-form-place-pop');
            if (placePop) {
                e.preventDefault();
                e.stopPropagation();
                placePop.__close?.();
                return;
            }
            const openCreateRow = form.querySelector('.bookmark-inline-create:not([hidden])');
            if (openCreateRow) {
                e.preventDefault();
                e.stopPropagation();
                openCreateRow.__closeInlineCreate?.();
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            if (!(await this.confirmDiscardInlineEdit())) {
                return;
            }
            globalCleanup();
            this.closeBookmarkFormModal();
        };

        /*
         * Tab walks the form, and only the form.
         *
         * Left to the browser, Tab follows the whole page's order, and a
         * control outside the sheet -- the What's new star, the page tabs --
         * could come next. While the form is open it decides: its own
         * controls in their order, wrapping at both ends. A radio group is one
         * stop, as the browser has it; arrows move inside it.
         */
        const onFormTab = (e) => {
            if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
            if (!document.contains(form)) return;
            const shell = this._formModalShell;
            if (!shell?.classList.contains('show')) return;
            // A dialog or popover on top owns the key.
            if (document.querySelector('#app-modal.show, .bookmark-form-place-pop')) return;
            // The tag list takes Tab to complete what was typed.
            if (document.activeElement === tagsInput && document.querySelector('.tag-ac-dropdown .tag-ac-item-active')) return;
            // The icon picker sits in the body, outside the form: Tab wraps inside it.
            const pickerPop = document.activeElement?.closest?.('[data-icon-set-popover]');
            if (pickerPop) {
                const inner = [...pickerPop.querySelectorAll('input, button, [tabindex]')]
                    .filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0);
                if (inner.length) {
                    const i = inner.indexOf(document.activeElement);
                    e.preventDefault();
                    inner[(i + (e.shiftKey ? -1 : 1) + inner.length) % inner.length].focus();
                }
                return;
            }
            const seenRadio = new Set();
            // The form, not the whole sheet: the header's × is for the mouse;
            // Escape is its key.
            const stops = [...form.querySelectorAll('input, select, textarea, button, a[href], [tabindex]')]
                .filter((el) => !el.disabled && el.tabIndex >= 0 && !el.closest('[hidden], [inert]')
                    && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
                .filter((el) => {
                    if (el.type !== 'radio' || !el.name) return true;
                    if (seenRadio.has(el.name)) return false;
                    const group = form.querySelectorAll(`input[type="radio"][name="${el.name}"]`);
                    const checked = [...group].find((r) => r.checked) || group[0];
                    if (checked !== el) return false;
                    seenRadio.add(el.name);
                    return true;
                });
            if (!stops.length) return;
            const at = stops.indexOf(document.activeElement);
            const next = at < 0
                ? (e.shiftKey ? stops[stops.length - 1] : stops[0])
                : stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length];
            e.preventDefault();
            next.focus({ preventScroll: false });
        };

        const globalCleanup = () => {
            title.dispose();
            document.removeEventListener('keydown', onFormTab, true);
            placeUi.close();
            document.removeEventListener('keydown', onGlobalEsc, true);
            if (d._inlineEditGlobalCleanup === globalCleanup) d._inlineEditGlobalCleanup = null;
            if (d._inlineEditAutoFetchClear === clearInlineAutoFetchTimer) {
                d._inlineEditAutoFetchClear = null;
            }
        };

        const clearInlineAutoFetchTimer = () => {
            if (inlineAutoFetchTimer) {
                clearTimeout(inlineAutoFetchTimer);
                inlineAutoFetchTimer = null;
            }
        };

        d._inlineEditAutoFetchClear = clearInlineAutoFetchTimer;
        d._inlineEditGlobalCleanup = globalCleanup;
        document.addEventListener('keydown', onGlobalEsc, true);
        document.addEventListener('keydown', onFormTab, true);
    }


    /**
     * The questions a save asks before it writes.
     *
     * A bookmark needs a page, or there is nowhere to put it. One without a
     * category lands under "—", which is rarely what anyone meant, so that is
     * asked. And a link already saved is named: on another page a second copy
     * is sometimes the point, so yes or no; on the same page the server keeps
     * one, so the answer is a plain statement rather than a question it would
     * then refuse.
     *
     * Resolves { ok, allowDuplicate, focus }.
     */
    async confirmBookmarkFormSave({ isCreate, bookmarkRef, urlInput, pageSelect, catSelect }) {
        const d = this.dash;
        const cfg = (key, fallback) => d.configLabel(key, fallback);
        const modal = window.AppModal;
        const pageId = String(pageSelect?.value || '').trim();
        if (!pageId || pageId === '__new__') {
            d.showErrorNotification?.(cfg('bookmarkNeedsPage', 'A bookmark needs a page. Choose one to save it.'));
            return { ok: false, focus: 'place' };
        }

        // The server's identity for a URL: lower-casing path and query blocked
        // saves the server accepts, and a fragment slipped past to fail there.
        const canonical = window.BookmarkUrlUtils?.canonicalBookmarkURLKey;
        const norm = (u) => (typeof canonical === 'function'
            ? canonical(String(u || '').trim())
            : String(u || '').trim().replace(/\/+$/, '').toLowerCase());
        const url = norm(urlInput?.value);
        const original = bookmarkRef?.bookmark;
        const urlChanged = isCreate || norm(original?.url) !== url;
        let allowDuplicate = false;
        if (url && urlChanged) {
            const pool = [...(d.allBookmarks || []), ...(d.unsortedBookmarks || [])];
            const existing = pool.find((b) => b && b !== original && norm(b.url) === url);
            if (existing) {
                const pageOf = (b) => String(b.pageId ?? b.page ?? '');
                const pageName = (id) => (d.pages || []).find((p) => String(p.id) === String(id))?.name || '';
                const described = {
                    ...existing,
                    pageName: pageName(pageOf(existing)),
                    categoryName: (d.categories || []).find((c) => String(c.id) === String(existing.category))?.name || '',
                };
                if (pageOf(existing) === pageId) {
                    await modal?.alert?.({
                        title: cfg('duplicateTitle', 'Already saved'),
                        message: cfg('duplicateSamePage', 'This link is already on this page as “{name}”. A page keeps one copy of a link.')
                            .replace('{name}', window.DuplicateBookmarkPrompt?.displayName?.(existing) || existing.name || ''),
                    });
                    return { ok: false };
                }
                if (!(await window.DuplicateBookmarkPrompt?.confirmSecondCopy?.(described))) {
                    return { ok: false };
                }
                allowDuplicate = true;
            }
        }

        // Unsorted has no categories, so there is nothing to choose there.
        const staysUnsorted = window.UnsortedPage && pageId === String(window.UnsortedPage.PAGE_ID);
        if (!staysUnsorted && !String(catSelect?.value || '').trim() && modal?.confirm) {
            const yes = await modal.confirm({
                title: cfg('bookmarkNoCategoryTitle', 'No category'),
                message: cfg('bookmarkNoCategoryMessage', 'This bookmark has no category, so it goes under “—” on its page. Save it without one?'),
                confirmText: cfg('bookmarkNoCategorySave', 'Save without'),
                cancelText: cfg('bookmarkNoCategoryChoose', 'Choose a category'),
            });
            if (!yes) return { ok: false, focus: 'place' };
        }
        return { ok: true, allowDuplicate };
    }

    async commitBookmarkInlineEdit(bookmarkRef, fields, row) {
        const d = this.dash;
        const bookmark = bookmarkRef?.bookmark;
        if (!bookmark || !bookmarkRef) {
            return;
        }

        const name = fields.nameInput.value.trim();
        const url = fields.urlInput.value.trim();
        const shortcut = fields.shortcutInput.value.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
        const category = fields.catSelect.value;
        const sourcePageId = Number(bookmarkRef.pageId || d.currentPageId);
        const targetPageId = fields.pageSelect ? Number(fields.pageSelect.value) : null;
        const isPageMove = targetPageId !== null
            && Number.isFinite(targetPageId)
            && targetPageId !== sourcePageId;

        if (!name || !url) {
            window.nextdashTrack?.('bookmark:edit-invalid', { reason: 'name-url' });
            d.notifyDashboard('nameAndUrlRequired', 'Name and URL are required.', 'error');
            return;
        }

        if (shortcut && this.hasShortcutConflict(shortcut, bookmarkRef)) {
            window.nextdashTrack?.('bookmark:edit-invalid', { reason: 'shortcut' });
            d.notifyDashboard('shortcutMustBeUnique', 'Shortcut must be unique across all bookmarks.', 'error');
            fields.shortcutInput.focus();
            fields.shortcutInput.select();
            return;
        }

        // Counted once the form has passed its own checks: it used to fire on
        // the click, so a form refused for an empty name still read as an edit.
        window.nextdashTrack?.('bookmark:edit', { source: 'dashboard' });

        if (shortcut) {
            const finderShortcutConflict = (Array.isArray(d.finders) ? d.finders : []).some((finder) => {
                return String(finder?.shortcut || '').trim().toUpperCase() === shortcut;
            });
            if (finderShortcutConflict) {
                d.notifyConfig('shortcutFinderHint', 'Shortcut matches a finder shortcut.', 'error');
            }
        }

        const previousUrl = String(bookmark.url || '').trim();
        const parsedTags = fields.tagsInput
            ? fields.tagsInput.value.split(',').map(t => t.trim().toLowerCase()).filter((t, i, arr) => t && arr.indexOf(t) === i)
            : (bookmark.tags || []);
        const nextBookmarkState = {
            name,
            url,
            icon: typeof fields.getPendingIcon === 'function' ? fields.getPendingIcon() : bookmark.icon,
            // Carried along so a move to another page keeps the letter; the
            // server drops it when the bookmark has an icon of its own.
            iconMode: bookmark.iconMode || '',
            shortcut,
            category,
            pinned: fields.pinInput ? fields.pinInput.checked : Boolean(bookmark.pinned),
            checkStatus: fields.statusInput.checked,
            monitor: fields.monitorInput ? fields.monitorInput.checked : Boolean(bookmark.monitor),
            monitorIntervalMinutes: fields.monitorIntervalInput
                ? Number(fields.monitorIntervalInput.value) || window.CheckMode.DEFAULT_INTERVAL_MINUTES
                : (bookmark.monitorIntervalMinutes || 0),
            note: fields.noteInput ? String(fields.noteInput.value || '').trim() : String(bookmark.note || '').trim(),
            tags: parsedTags
        };

        // A new address starts over: the old one's check, error and drift
        // baseline do not describe it. Kept, a drift-watched bookmark reported
        // "Now redirects to <new host>" on its next check.
        if (url !== previousUrl) {
            Object.assign(nextBookmarkState, {
                lastChecked: 0, lastError: '', brokenSince: 0,
                driftUrl: '', driftTitle: '', driftFingerprint: '',
                driftNoticed: '', driftSince: 0, driftReason: '',
            });
        }

        if (isPageMove) {
            // The whole row with the edits on top: nextBookmarkState holds only
            // what the form edits, and the move adds it on the other page and
            // deletes this row -- opens, preview, check URL, credential, mute
            // and the health settings went with it.
            const full = { ...(bookmarkRef.original || {}), ...bookmark, ...nextBookmarkState };
            delete full.pageId;
            if (await this._moveBookmarkToPage(bookmarkRef, full, targetPageId, row)) {
                await fields.commitFeedWatch?.({ name, url });
            }
            return;
        }

        if (bookmarkRef.scope === 'current') {
            // A save already on its way that fails puts the old list back, and
            // would take this edit with it.
            await Promise.resolve(d._bookmarkOrderSaveInFlight).catch(() => {});
            const live = this.liveRowForEdit(bookmarkRef);
            if (live) {
                this.ensureBookmarkMutationSnapshot();
                const before = { ...live };
                Object.assign(live, nextBookmarkState);
                if (!(await d.saveBookmarkOrder())) {
                    // Refused: the form stays open with what was typed, on the
                    // stored row again, so Save can be pressed once more.
                    Object.keys(nextBookmarkState).forEach((key) => {
                        if (key in before) live[key] = before[key];
                        else delete live[key];
                    });
                    this.liveRowForEdit(bookmarkRef);
                    if (this._formModalContext?.bookmarkRef === bookmarkRef) {
                        this._formModalContext.saveFailed = true;
                    }
                    return;
                }
                this.finalizeInlineEditAfterSave(row, bookmarkRef, previousUrl);
                await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [sourcePageId] });
                await fields.commitFeedWatch?.({ name, url });
                return;
            }
        }

        const savedRemote = await this.saveRemoteBookmarkEdit(bookmarkRef, nextBookmarkState);
        if (!savedRemote) {
            return;
        }

        this.finalizeInlineEditAfterSave(row, bookmarkRef, previousUrl);
        await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [sourcePageId] });
        await fields.commitFeedWatch?.({ name, url });
    }


    /**
     * The row in d.bookmarks this edit is about, and the reference pointed at
     * it. A failed save or a reload replaces the rows with copies.
     */
    liveRowForEdit(bookmarkRef) {
        const d = this.dash;
        if (!Array.isArray(d.bookmarks)
            || Number(bookmarkRef.pageId || d.currentPageId) !== Number(d.currentPageId)) {
            return null;
        }
        const index = d.bookmarks[bookmarkRef.index] === bookmarkRef.bookmark
            ? bookmarkRef.index
            : d.findBookmarkIndexByReference(d.bookmarks, bookmarkRef);
        const live = index >= 0 ? d.bookmarks[index] : null;
        if (!live) return null;
        bookmarkRef.index = index;
        bookmarkRef.bookmark = live;
        return live;
    }


    async createBookmarkFromForm(bookmarkRef, fields, { keepOpen = false } = {}) {
        const d = this.dash;
        // Counted where the bookmark has been saved (bottom of this function),
        // not here: a refused or failed attempt is not a creation, and this
        // used to count every one of them on top of the saved event.

        const name = fields.nameInput.value.trim();
        let url = fields.urlInput.value.trim();
        url = window.BookmarkUrlUtils?.ensureHttpUrl?.(url) || url;
        const shortcut = fields.shortcutInput.value.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
        const category = fields.catSelect.value;
        const pageId = fields.pageSelect ? Number(fields.pageSelect.value) : Number(bookmarkRef.pageId || d.currentPageId || 1);

        if (!name || !url) {
            d.notifyDashboard('nameAndUrlRequired', 'Name and URL are required.', 'error');
            return;
        }

        const emptyRef = { bookmark: {}, pageId, index: -1, scope: 'create' };
        if (shortcut && this.hasShortcutConflict(shortcut, emptyRef)) {
            d.notifyDashboard('shortcutMustBeUnique', 'Shortcut must be unique across all bookmarks.', 'error');
            fields.shortcutInput.focus();
            return;
        }

        const bookmark = {
            name,
            url,
            note: fields.noteInput ? String(fields.noteInput.value || '').trim() : '',
            shortcut,
            category,
            pinned: fields.pinInput ? fields.pinInput.checked : false,
            tags: fields.tagsInput
                ? fields.tagsInput.value.split(',').map((t) => t.trim().toLowerCase()).filter((t, i, arr) => t && arr.indexOf(t) === i)
                : [],
            icon: typeof fields.getPendingIcon === 'function' ? fields.getPendingIcon() : '',
            createdAt: Date.now(),
        };
        if (window.CheckMode) {
            bookmark.monitorIntervalMinutes = fields.monitorIntervalInput
                ? Number(fields.monitorIntervalInput.value) || window.CheckMode.DEFAULT_INTERVAL_MINUTES
                : 0;
            const mode = fields.monitorInput?.checked ? 'monitor' : (fields.statusInput?.checked ? 'periodic' : 'off');
            window.CheckMode.assign(bookmark, mode);
        } else {
            bookmark.checkStatus = Boolean(fields.statusInput?.checked);
            bookmark.monitor = Boolean(fields.monitorInput?.checked);
            bookmark.monitorIntervalMinutes = fields.monitorIntervalInput
                ? Number(fields.monitorIntervalInput.value) || 60
                : 0;
        }

        if (!Number.isFinite(pageId) || pageId < 1) {
            d.showErrorNotification(d.formatDashboardLabel('invalidPage', {}, 'Invalid page selected.'));
            return;
        }

        try {
            // A drag still waiting to be saved goes first: see holdPageAfterAdd.
            await window.DashboardData?.flushBeforeAdd?.(d, pageId);
            const post = (allowDuplicate) => (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)('/api/bookmarks/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: pageId, bookmark, allowDuplicate: Boolean(allowDuplicate) }),
            });
            // The form already asked about a copy on another page, and got a yes.
            const allowDuplicate = this._allowDuplicateOnce === true;
            this._allowDuplicateOnce = false;
            let response = await post(allowDuplicate);
            // Same question the bookmark form and quick add ask: the link is
            // already filed somewhere else, and a second copy is sometimes the
            // point. Declining leaves the form as it was rather than erroring.
            if (response.status === 409) {
                const raw = await response.text().catch(() => '');
                const conflict = window.DuplicateBookmarkPrompt?.parse(raw);
                if (conflict && !conflict.samePage) {
                    if (!(await window.DuplicateBookmarkPrompt.confirmSecondCopy(conflict.bookmark))) {
                        d.showNotification(
                            window.DuplicateBookmarkPrompt.locationMessage(conflict.bookmark), 'info');
                        return;
                    }
                    response = await post(true);
                }
            }
            if (!response.ok) {
                throw new Error(d.formatDashboardLabel('errorCreatingBookmark', {}, 'Could not create bookmark.'));
            }
            window.DashboardData?.holdPageAfterAdd?.(d, pageId);
            // Closed while it saved, and perhaps opened for something else:
            // that form, and the inbox item it is for, are not this save's.
            const formIsOurs = !this._formModalContext || this._formModalContext.bookmarkRef === bookmarkRef;
            const onSaved = formIsOurs ? this._formModalContext?.onSaved : null;
            const pendingInboxPromoteId = formIsOurs ? d._pendingInboxPromoteId : null;

            if (keepOpen && formIsOurs) {
                const keepPage = fields.pageSelect ? String(fields.pageSelect.value) : String(pageId);
                const keepCategory = fields.catSelect ? String(fields.catSelect.value) : category;
                fields.nameInput.value = '';
                fields.urlInput.value = '';
                if (fields.shortcutInput) fields.shortcutInput.value = '';
                if (fields.noteInput) fields.noteInput.value = '';
                if (fields.tagsInput) fields.tagsInput.value = '';
                if (fields.iconUrlInput) fields.iconUrlInput.value = '';
                if (fields.pinInput) fields.pinInput.checked = false;
                if (typeof fields.resetPendingIcon === 'function') fields.resetPendingIcon();
                if (typeof fields.resetForNext === 'function') fields.resetForNext();
                if (fields.pageSelect) fields.pageSelect.value = keepPage;
                if (fields.catSelect) fields.catSelect.value = keepCategory;
                delete fields.nameInput.dataset.touched;
                delete fields.urlInput.dataset.touched;
                this.refreshInlineEditBaseline(bookmarkRef, fields);
                fields.urlInput.focus({ preventScroll: true });
            } else if (formIsOurs) {
                // Close before refresh: while the modal is open, isInlineEditActive()
                // is true and loadPageBookmarks would prompt to discard unsaved edits —
                // often behind the modal, which looks like a freeze.
                this.closeBookmarkFormModal({ silent: true, clearInboxPromote: false });
            }

            if (pendingInboxPromoteId && d.inbox) {
                d._pendingInboxPromoteId = null;
                await d.inbox.linkPromotedContainer?.(pageId, bookmark.url);
                // Saved somewhere else, the category made for it stands empty.
                await d.inbox.releaseDiscoveryCategory?.();
                await d.inbox.completePromote(pendingInboxPromoteId);
                if (bookmark.checkStatus === true || bookmark.monitor === true) {
                    d.inbox.triggerHealthCheckForUrl?.(bookmark.url);
                }
                /*
                 * Back to where the run was.
                 *
                 * Promote is the action triage exists to produce and the only
                 * one that has to tear the overlay down, because the bookmark
                 * form needs the screen. _pendingInboxTriageAdvance was written
                 * for the return trip and read nowhere, so clearing a backlog
                 * meant pressing t again after every single link and losing the
                 * queue each time.
                 *
                 * Only after a save. Cancelling the form is someone deciding to
                 * stop, and reopening the overlay would overrule that.
                 */
                if (d._pendingInboxTriageAdvance) {
                    d._pendingInboxTriageAdvance = false;
                    await d.inbox.startTriage?.({ resume: true });
                }
            }

            d.data?.invalidatePageDataCache?.(pageId);
            try {
                await d.data?.refreshAfterBookmarkMutation?.({
                    pageIds: [pageId],
                    despiteModal: keepOpen,
                });
            } catch (refreshError) {
                console.warn('Bookmark created but dashboard refresh failed:', refreshError);
            }

            d.showNotification(d.formatDashboardLabel('bookmarkCreated', {}, 'Bookmark created.'), 'success');
            window.nextdashTrack?.('bookmark-created', {
                result: 'ok',
                source: 'inline-form',
                withIcon: Boolean(bookmark.icon),
                withTags: Array.isArray(bookmark.tags) && bookmark.tags.length > 0,
                withShortcut: Boolean(bookmark.shortcut),
            });
            // The bookmark has a row now, so the feeds ticked while adding it can be watched.
            await fields.commitFeedWatch?.(bookmark);
            if (typeof onSaved === 'function') {
                await onSaved();
            }
        } catch (error) {
            d.showErrorNotification(error.message || d.formatDashboardLabel('errorCreatingBookmark', {}, 'Could not create bookmark.'));
        }
    }


    cancelBookmarkInlineEdit(row, bookmarkRef) {
        if (document.getElementById('bookmark-form-modal')?.classList.contains('show')) {
            void this.requestCloseBookmarkFormModal('key');
            return;
        }
        const d = this.dash;
        d._inlineEditGlobalCleanup?.();
        d._inlineEditAutoFetchClear?.();
        d._inlineEditAutoFetchClear = null;
        this.leaveBookmarkInlineEditFocusMode();
        d._inlineEditContext = null;
        const bookmark = bookmarkRef?.bookmark;
        if (!bookmark) {
            d.inlineEditingBookmarkIndex = null;
            d.renderDashboard({ incremental: false });
            return;
        }
        d.inlineEditingBookmarkIndex = null;
        row?.classList?.remove('bookmark-inline-editing');
        this.restoreInlineEditRow(row, bookmarkRef);
    }


    enterBookmarkInlineEditFocusMode() {
        const d = this.dash;
        document.body.classList.add('bookmark-inline-edit-active');
        d.keyboardNavigation?.disable?.();
        window.FocusTrapUtils?.syncDashboardInert?.();
    }


    leaveBookmarkInlineEditFocusMode() {
        const d = this.dash;
        document.body.classList.remove('bookmark-inline-edit-active');
        this.clearInlineEditSurfaceOverrides();
        d.keyboardNavigation?.enable?.();
        window.FocusTrapUtils?.syncDashboardInert?.();
    }


    finishInlineEditCommit(row) {
        const d = this.dash;
        const onSaved = this._formModalContext?.onSaved;
        d._inlineEditGlobalCleanup?.();
        d._inlineEditAutoFetchClear?.();
        d._inlineEditAutoFetchClear = null;
        d.inlineEditingBookmarkIndex = null;
        d._inlineEditContext = null;
        d._inlineEditWasKeyboardSelected = false;
        row?.classList?.remove('bookmark-inline-editing');
        this.closeBookmarkFormModal({ silent: true });
        if (typeof onSaved === 'function') {
            void onSaved();
        }
    }


    restoreInlineEditRow(row, bookmarkRef) {
        const d = this.dash;
        const bookmark = bookmarkRef?.bookmark;
        if (!row || !bookmark || !document.contains(row)) {
            return false;
        }
        const categoryId = bookmark.category || row.getAttribute('data-category-id') || '';
        d.populateBookmarkRowView(row, bookmark, categoryId, true);
        // populateBookmarkRowView resets the class list, multi-select mark too.
        d.multiSelect?.sync?.();
        d.destroyCategoryReorderInstances();
        d.initializeCategoryReorder();

        const kn = d.keyboardNavigation;
        d._inlineEditWasKeyboardSelected = false;
        // The row you just edited stays selected and visibly highlighted, however
        // the editor was opened. Arrow keys then move off it to the next row, the
        // same as any other selected row — you keep your place without the first
        // keypress appearing to do nothing.
        if (kn?.selectBookmarkRow?.(row, { focus: true })) {
            return true;
        }
        const openLink = row.querySelector('a.bookmark-open');
        if (openLink && typeof openLink.focus === 'function') {
            openLink.focus({ preventScroll: true });
        }
        return true;
    }


    finalizeInlineEditAfterSave(row, bookmarkRef, previousUrl) {
        const d = this.dash;
        // Not when the reader closed this form and opened another one while
        // the save was on its way.
        const open = this._formModalContext;
        if (!open || open.bookmarkRef === bookmarkRef) this.finishInlineEditCommit(row);
        d.syncEditedBookmarkAcrossCollections(bookmarkRef, previousUrl);
    }


    hasShortcutConflict(shortcut, bookmarkRef) {
        const d = this.dash;
        const normalized = String(shortcut || '').trim().toUpperCase();
        if (!normalized) {
            return false;
        }

        // The page may have been read again under the open form: the row can
        // stand somewhere else, and its own shortcut then counted against it.
        if (bookmarkRef?.scope === 'current') this.liveRowForEdit(bookmarkRef);
        const ignoreBookmarkIndex = bookmarkRef?.scope === 'current' ? bookmarkRef.index : -1;
        const localConflict = (Array.isArray(d.bookmarks) ? d.bookmarks : []).some((bookmark, index) => {
            if (index === ignoreBookmarkIndex) {
                return false;
            }
            return String(bookmark?.shortcut || '').trim().toUpperCase() === normalized;
        });
        if (localConflict) {
            return true;
        }

        // Checked on every page whatever globalShortcuts says: the server refuses
        // a shortcut another page uses either way, and caught only there, the
        // form had already closed and the edits were gone.
        const currentPageIdNumber = Number(d.currentPageId);
        // The Unsorted page's bookmarks are held apart, and count for the server too.
        const self = bookmarkRef?.scope === 'create' || bookmarkRef?.original
            ? bookmarkRef
            : { ...bookmarkRef, original: bookmarkRef?.bookmark };
        const unsortedConflict = (Array.isArray(d.unsortedBookmarks) ? d.unsortedBookmarks : []).some((bookmark) => (
            String(bookmark?.shortcut || '').trim().toUpperCase() === normalized
            && bookmark !== bookmarkRef?.bookmark
            && !d.isSameBookmarkReference(self, bookmark)
        ));
        if (unsortedConflict) {
            return true;
        }
        return (Array.isArray(d.allBookmarks) ? d.allBookmarks : []).some((bookmark) => {
            const shortcutValue = String(bookmark?.shortcut || '').trim().toUpperCase();
            if (!shortcutValue || shortcutValue !== normalized) {
                return false;
            }
            if (bookmarkRef?.scope === 'remote' && d.isSameBookmarkReference(bookmarkRef, bookmark)) {
                return false;
            }
            if (bookmarkRef?.scope === 'current' && d.isSameBookmarkReference(bookmarkRef, bookmark)) {
                return false;
            }
            const bookmarkPageId = Number(bookmark?.pageId || bookmark?.pageID || 0);
            return bookmarkPageId !== currentPageIdNumber;
        });
    }


    async uploadBookmarkIconFromUrl(iconUrl) {
        try {
            const response = await dashFetch('/api/icon/from-url', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ url: iconUrl })
            });
            if (!response.ok) {
                return '';
            }
            const result = await response.json();
            return String(result?.icon || '').trim();
        } catch (error) {
            return '';
        }
    }


    async uploadBookmarkIconFile(file) {
        const formData = new FormData();
        formData.append('icon', file);
        try {
            const response = await dashFetch('/api/icon', {
                method: 'POST',
                body: formData
            });
            if (!response.ok) {
                return '';
            }
            const result = await response.json();
            return String(result?.icon || '').trim();
        } catch (error) {
            return '';
        }
    }


    deriveFaviconFromBookmarkUrl(bookmarkUrl) {
        const safeUrl = String(bookmarkUrl || '').trim();
        if (!safeUrl) {
            return '';
        }
        try {
            const parsed = new URL(safeUrl);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                return '';
            }
            return `${parsed.protocol}//${parsed.host}/favicon.ico`;
        } catch (_error) {
            return '';
        }
    }


    /**
     * One read of the page for everything the form wants from it.
     *
     * The preview answer carries the icon's address, the title, the page's
     * own line, its image and its keywords. This used to keep the icon and
     * drop the rest, so the form asked the page once and learned one thing.
     */
    async fetchPreviewAndIcon(bookmarkUrl, { withIcon = true } = {}) {
        const safeUrl = String(bookmarkUrl || '').trim();
        if (!safeUrl) return { sources: [], preview: null };
        let preview = null;
        try {
            const res = await dashFetch(`/api/bookmark-preview?url=${encodeURIComponent(safeUrl)}`);
            if (res.ok) preview = await res.json();
        } catch (_error) {
            preview = null;
        }
        // An icon already chosen is not replaced, so it is not looked for
        // either. An app the icon sets know shows its set icon; its favicon is
        // not fetched at all (the server says so in setIcon).
        const answered = preview ? { ...preview, url: preview.url || safeUrl } : null;
        if (!withIcon || preview?.setIcon) return { sources: [], preview: answered };
        // Where the icon is, not a stored copy: the form stores it on save.
        // The page's own <link rel=icon> first (iconSource; icon is a local
        // cached path, or empty on a fresh fetch), then /favicon.ico.
        const sources = [String(preview?.iconSource || '').trim(), this.deriveFaviconFromBookmarkUrl(safeUrl)]
            .filter((src, i, all) => src && all.indexOf(src) === i);
        return { sources, preview: answered };
    }

    async fetchAndAssignFaviconForUrl(bookmarkUrl) {
        const { sources } = await this.fetchPreviewAndIcon(bookmarkUrl);
        return this.uploadFirstBookmarkIcon(sources);
    }

    /** Store the first of these icon addresses the server can fetch; '' when none. */
    async uploadFirstBookmarkIcon(sources) {
        for (const source of sources || []) {
            const icon = await this.uploadBookmarkIconFromUrl(source);
            if (icon) return icon;
        }
        return '';
    }



    ensureBookmarkMutationSnapshot() {
        const d = this.dash;
        if (!d.pendingReorderSnapshot) {
            d.pendingReorderSnapshot = d.bookmarks.map((bm) => ({ ...bm }));
        }
    }

    async confirmDeleteBookmarkInline(bookmark) {
        const d = this.dash;
        if (!bookmark) {
            return false;
        }
        if (window.AppModal && typeof window.AppModal.danger === 'function') {
            const safeName = String(bookmark.name || d.bookmarkFallbackName()).replace(/</g, '');
            return window.AppModal.danger({
                title: d.configLabel('removeBookmarkTitle', 'Remove bookmark'),
                message: d.formatDashboardLabel('deleteBookmarkConfirm', { name: safeName }, `Remove "${safeName}"?`),
                confirmText: d.configLabel('delete', 'Delete'),
                cancelText: d.formatDashboardLabel('cancel', {}, 'Cancel'),
                modalClass: 'inline-edit-confirm-modal'
            });
        }
        return window.confirm(d.configLabel('removeBookmarkMessage', 'Delete this bookmark?'));
    }


    async deleteBookmarkInline(bookmarkRef, options = {}) {
        if (!bookmarkRef?.bookmark) {
            return;
        }
        // Both branches below end in a delete, so count it once here rather than
        // in each of them.
        window.nextdashTrack?.('bookmark:delete');
        if (bookmarkRef.scope === 'current') {
            await this.deleteBookmarkAtIndexInline(bookmarkRef, options);
            return;
        }
        await this.deleteRemoteBookmarkInline(bookmarkRef, options);
    }


    async deleteBookmarkAtIndexInline(bookmarkRefOrIndex, options = {}) {
        const d = this.dash;
        const bookmarkRef = typeof bookmarkRefOrIndex === 'object' && bookmarkRefOrIndex !== null
            ? bookmarkRefOrIndex
            : {
                bookmark: d.bookmarks[bookmarkRefOrIndex],
                index: bookmarkRefOrIndex,
                scope: 'current',
                pageId: d.currentPageId,
                original: d.bookmarks[bookmarkRefOrIndex]
                    ? { ...d.bookmarks[bookmarkRefOrIndex] }
                    : null
            };
        const bookmark = bookmarkRef.bookmark;
        if (!bookmark) {
            return;
        }

        const confirmed = options.skipConfirm || await this.confirmDeleteBookmarkInline(bookmark);
        if (!confirmed) {
            return;
        }

        let deleteIndex = d.findBookmarkIndexByReference(d.bookmarks, bookmarkRef);
        // The index is only a fallback while it still names the same row: a
        // background reload can have put another one there.
        if (deleteIndex < 0 && Number.isInteger(bookmarkRef.index) && bookmarkRef.index >= 0) {
            const expected = bookmarkRef.original || bookmark;
            const at = d.bookmarks[bookmarkRef.index];
            if (at && at.url === expected.url && at.name === expected.name) {
                deleteIndex = bookmarkRef.index;
            }
        }
        if (deleteIndex < 0 || !d.bookmarks[deleteIndex]) {
            d.renderDashboard();
            d.showErrorNotification(
                d.formatDashboardLabel('bookmarkNotFoundOnSourcePage', {}, 'Could not locate bookmark on source page.')
            );
            return;
        }

        this.ensureBookmarkMutationSnapshot();
        const deletedBookmark = { ...d.bookmarks[deleteIndex] };
        const deletedIndex = deleteIndex;
        const deleteRef = {
            ...bookmarkRef,
            bookmark: d.bookmarks[deleteIndex],
            index: deleteIndex,
            pageId: Number(bookmarkRef.pageId || d.currentPageId),
            original: bookmarkRef.original || { ...deletedBookmark }
        };
        d.removeBookmarkFromAllBookmarks(deleteRef);
        d.bookmarks.splice(deleteIndex, 1);
        this.finishInlineEditCommit(d._inlineEditContext?.row);

        const saved = await d.saveBookmarkOrder();
        if (!saved) {
            // The guard the comment below already promised. Without it a failed
            // write -- which saveBookmarkOrder rolls back, leaving the bookmark
            // on the page -- still recorded a trash entry, still claimed the
            // bookmark was deleted, and offered an Undo that spliced the
            // still-present bookmark back in as a duplicate.
            d.restoreBookmarkInAllBookmarks(deletedBookmark, deleteRef.pageId);
            d.renderDashboard();
            return;
        }
        await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [deleteRef.pageId] });

        // Recorded after the page save so a delete that did not persist cannot
        // leave a phantom entry in the trash. The toast undo below is the fast
        // path; the trash is what catches it an hour later.
        await window.DashboardTrash?.record(
            [{ pageId: deleteRef.pageId, index: deletedIndex, bookmark: deletedBookmark }],
            'dashboard'
        );

        const deletedLabel = String(deletedBookmark.name || deletedBookmark.url).slice(0, 40);
        d.showNotification(
            d.formatDashboardLabel('bookmarkDeleted', { name: deletedLabel }, `"${deletedLabel}" deleted`),
            'success',
            {
                duration: 5000,
                undoCallback: () => d.multiSelect?.undoDelete?.(
                    [{ pageId: deleteRef.pageId, index: deletedIndex, bookmark: deletedBookmark }]
                )
            }
        );
    }


    async deleteRemoteBookmarkInline(bookmarkRef, options = {}) {
        const d = this.dash;
        const bookmark = bookmarkRef.bookmark;
        const confirmed = options.skipConfirm || await this.confirmDeleteBookmarkInline(bookmark);
        if (!confirmed) {
            return;
        }

        const sourcePageId = Number(bookmarkRef.pageId || 0);
        if (!Number.isFinite(sourcePageId) || sourcePageId <= 0) {
            d.showErrorNotification(
                d.formatDashboardLabel('bookmarkSourcePageUnresolved', {}, 'Unable to resolve bookmark source page.')
            );
            return;
        }

        try {
            // Single-item delete instead of a whole-list read-modify-write: the
            // old GET-splice-POST raced any concurrent write to the source page
            // landing between the read and the save, silently clobbering it.
            // DELETE /api/bookmarks matches and removes the one bookmark
            // atomically under the store's own lock, so there is no window for
            // a concurrent write to be lost.
            const deleteRes = await dashFetch('/api/bookmarks', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: sourcePageId, bookmark })
            });
            if (!deleteRes.ok) {
                if (deleteRes.status === 404) {
                    throw new Error(d.formatDashboardLabel('bookmarkNotFoundOnSourcePage', {}, 'Could not locate bookmark on source page.'));
                }
                throw new Error(d.formatDashboardLabel('saveBookmarkDeletionFailed', {}, 'Failed to save bookmark deletion.'));
            }

            d._inlineEditGlobalCleanup?.();
            d.inlineEditingBookmarkIndex = null;
            this.finishInlineEditCommit(d._inlineEditContext?.row);
            d.data?.invalidatePageDataCache?.(sourcePageId);
            await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [sourcePageId] });
            // Into the trash like a delete on the page itself; it was gone for good.
            await window.DashboardTrash?.record([{ pageId: sourcePageId, index: -1, bookmark }], 'dashboard');

            const deletedLabel = String(bookmark.name || bookmark.url).slice(0, 40);
            d.showNotification(
                d.formatDashboardLabel('bookmarkDeleted', { name: deletedLabel }, `"${deletedLabel}" deleted`),
                'success'
            );
        } catch (error) {
            d.showErrorNotification(
                error.message || d.formatDashboardLabel('deleteBookmarkFailed', {}, 'Failed to delete bookmark.')
            );
        }
    }


    async saveRemoteBookmarkEdit(bookmarkRef, editedBookmark) {
        const d = this.dash;
        const pageId = Number(bookmarkRef.pageId || 0);
        if (!Number.isFinite(pageId) || pageId <= 0) {
            d.showErrorNotification(
                d.formatDashboardLabel('bookmarkSourcePageUnresolved', {}, 'Unable to resolve bookmark source page.')
            );
            return false;
        }

        try {
            const pageResponse = await fetch(`/api/bookmarks?page=${pageId}`);
            if (!pageResponse.ok) {
                throw new Error(d.formatDashboardLabel('loadSourcePageBookmarksFailed', {}, 'Failed to load source page bookmarks.'));
            }
            const sourceBookmarks = await pageResponse.json();
            const sourceIndex = d.findBookmarkIndexByReference(sourceBookmarks, bookmarkRef);
            if (sourceIndex < 0) {
                throw new Error(d.formatDashboardLabel('bookmarkNotFoundOnSourcePage', {}, 'Could not locate original bookmark on source page.'));
            }

            sourceBookmarks[sourceIndex] = {
                ...sourceBookmarks[sourceIndex],
                name: editedBookmark.name,
                url: editedBookmark.url,
                icon: editedBookmark.icon,
                shortcut: editedBookmark.shortcut,
                category: editedBookmark.category,
                pinned: editedBookmark.pinned,
                checkStatus: editedBookmark.checkStatus,
                monitor: editedBookmark.monitor,
                monitorIntervalMinutes: editedBookmark.monitorIntervalMinutes,
                note: editedBookmark.note || '',
                tags: Array.isArray(editedBookmark.tags) ? editedBookmark.tags : []
            };
            // Present only when the address changed: the old one's check and
            // drift results do not describe the new one.
            ['lastChecked', 'lastError', 'brokenSince', 'driftUrl', 'driftTitle', 'driftFingerprint',
                'driftNoticed', 'driftSince', 'driftReason'].forEach((key) => {
                if (key in editedBookmark) sourceBookmarks[sourceIndex][key] = editedBookmark[key];
            });

            const saveResponse = await dashFetch(`/api/bookmarks?page=${pageId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(sourceBookmarks),
                // Checked against the read above (write-api.js).
                pageRev: window.nextDashPageRevs?.of(pageResponse) || ''
            });
            if (!saveResponse.ok) {
                throw new Error(d.formatDashboardLabel('saveBookmarkOnSourcePageFailed', {}, 'Failed to save bookmark on source page.'));
            }

            Object.assign(bookmarkRef.bookmark, editedBookmark);
            d.syncEditedBookmarkAcrossCollections(bookmarkRef, bookmarkRef.original?.url || '');
            d.data?.invalidatePageDataCache?.(pageId);
            void d.data?.fetchAndStoreDataRevision?.();
            return true;
        } catch (error) {
            d.showErrorNotification(
                error.message || d.formatDashboardLabel('saveBookmarkChangesFailed', {}, 'Failed to save bookmark changes.')
            );
            return false;
        }
    }


    /**
     * The category a row moved to another page should have there.
     *
     * Category ids are per page. Sent as it was, the source page's id put the
     * row under "Unknown category" on the target. An id the target has is
     * kept (the form already picked one there); otherwise the category with
     * the same name, or none.
     */
    async categoryOnPage(categoryId, targetPageId) {
        const d = this.dash;
        const id = String(categoryId || '');
        if (!id) return '';
        let target = [];
        try {
            const res = await dashFetch(`/api/categories?page=${encodeURIComponent(targetPageId)}`);
            if (res.ok) target = await res.json();
        } catch (_error) {
            target = [];
        }
        if (!Array.isArray(target)) target = [];
        if (target.some((c) => String(c.id) === id)) return id;
        const source = (d.categories || []).find((c) => String(c.id) === id);
        const name = String(source?.name || '').trim().toLowerCase();
        const match = name ? target.find((c) => String(c.name || '').trim().toLowerCase() === name) : null;
        return match ? String(match.id) : '';
    }

    async _moveBookmarkToPage(bookmarkRef, bookmarkState, targetPageId, row) {
        const d = this.dash;
        const sourcePageId = Number(bookmarkRef.pageId || d.currentPageId);
        const isCurrentScope = bookmarkRef.scope === 'current';
        const headers = { 'Content-Type': 'application/json' };

        try {
            if (row) {
                row.classList.add('bookmark-move-out');
                // Skipped under reduced motion: the animation is collapsed to a
                // frame there, so waiting its full length was a dead pause on
                // every cross-page move with nothing to show for it.
                if (typeof prefersReducedMotion !== 'function' || !prefersReducedMotion()) {
                    await new Promise(resolve => setTimeout(resolve, ANIM.BOOKMARK_MOVE_OUT));
                }
            }

            // No ensureBookmarkMutationSnapshot() here: that sets
            // d.pendingReorderSnapshot for saveBookmarkOrder()'s whole-list
            // rollback path, which this method no longer calls. Left set, an
            // unrelated debounced reorder-save (scheduleBookmarkOrderSave) could
            // still fire afterwards and flush that stale pre-move snapshot back
            // to the source page, silently undoing the delete below.

            // Single-item add + delete instead of a whole-list read-modify-write
            // on each side: two full-array snapshots taken up front raced against
            // any concurrent write to either page, and if the source save
            // succeeded but the target save failed, the bookmark vanished from
            // both lists entirely. AddBookmark/DeleteBookmark are each atomic
            // under the store's own lock, so a mid-move failure now leaves the
            // bookmark exactly where it started rather than nowhere.
            const category = await this.categoryOnPage(bookmarkState.category, targetPageId);
            // Moved onto the page on screen: see holdPageAfterAdd.
            await window.DashboardData?.flushBeforeAdd?.(d, targetPageId);
            const addRes = await dashFetch('/api/bookmarks/add', {
                method: 'POST',
                headers,
                // allowDuplicate: a move is an add followed by a delete, so
                // between the two the URL is on both pages by design. Without
                // this the cross-page duplicate check would refuse every move.
                // movedFrom: the source row's address, so its shortcut does not
                // count against itself when the same edit changed the URL.
                body: JSON.stringify({
                    page: targetPageId,
                    // The card of the category it left is not the card there.
                    bookmark: { ...bookmarkState, category, featured: false },
                    allowDuplicate: true,
                    movedFrom: bookmarkRef.original?.url ?? bookmarkRef.bookmark?.url ?? '',
                    // The source page, so the server carries the network checks
                    // of this row and not of the same address on another page.
                    movedFromPage: Number(sourcePageId) || 0,
                }),
            });
            if (!addRes.ok) {
                let message = 'Failed to save target page bookmarks.';
                try {
                    const body = await addRes.json();
                    if (body?.message) message = body.message;
                } catch { /* non-JSON error body, keep the default message */ }
                throw new Error(message);
            }
            window.DashboardData?.holdPageAfterAdd?.(d, targetPageId);

            const deleteRes = await dashFetch('/api/bookmarks', {
                method: 'DELETE',
                headers,
                // The row as it is stored, not as edited: the server finds it by
                // URL, so an edit that changed the address as well missed the
                // old row (a duplicate and an error) or hit another one.
                body: JSON.stringify({
                    page: sourcePageId,
                    bookmark: {
                        ...bookmarkState,
                        url: bookmarkRef.original?.url ?? bookmarkRef.bookmark?.url ?? bookmarkState.url,
                        name: bookmarkRef.original?.name ?? bookmarkRef.bookmark?.name ?? bookmarkState.name,
                    },
                }),
            });
            if (!deleteRes.ok) {
                // The copy on the target page is now the only way to avoid losing
                // the bookmark outright, so leave it there and surface a clear
                // error rather than trying to undo the add and risk losing both.
                throw new Error('Bookmark copied to the target page but could not be removed from the source page.');
            }

            if (isCurrentScope) {
                const removeIndex = d.findBookmarkIndexByReference(d.bookmarks, bookmarkRef);
                if (removeIndex >= 0) {
                    d.bookmarks = [...d.bookmarks];
                    d.bookmarks.splice(removeIndex, 1);
                }
            }

            const targetPage = (Array.isArray(d.pages) ? d.pages : []).find(p => Number(p.id) === targetPageId);
            const targetName = targetPage?.name
                || (targetPageId === Number(window.UnsortedPage?.PAGE_ID) && d.pageNav?.unsortedPageLabel?.())
                || String(targetPageId);

            // The move can take a while: a form opened for another bookmark
            // meanwhile is not this one's to close.
            if (!this._formModalContext || this._formModalContext.bookmarkRef === bookmarkRef) {
                d._inlineEditGlobalCleanup?.();
                d._inlineEditAutoFetchClear?.();
                d._inlineEditAutoFetchClear = null;
                d.inlineEditingBookmarkIndex = null;
                d._inlineEditContext = null;
                this.finishInlineEditCommit(row);
            }

            await d.data?.refreshAfterBookmarkMutation?.({
                pageIds: [sourcePageId, targetPageId],
            });
            d.showNotification(
                d.formatDashboardLabel('movedToCategory', { name: targetName }, `Moved to "${targetName}".`),
                'success'
            );
            return true;
        } catch (err) {
            if (row) {
                row.classList.remove('bookmark-move-out');
            }
            d.showErrorNotification(
                err.message || d.formatDashboardLabel('moveBookmarkFailed', {}, 'Failed to move bookmark.')
            );
            return false;
        }
    }


    /**
     * Long-press (not on the reorder handle) opens the inline editor.
     *
     * Listeners are hung on an AbortController owned by the row, so a rebuild
     * drops them all at once rather than leaving them on a detached node.
     *
     * @param {AbortSignal} signal
     */
    attachBookmarkRowLongPress(row, openLink, bookmarkRef, signal) {
        const longMs = DashboardInlineEdit.ROW_LONG_PRESS_MS;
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
            row.classList.remove('bookmark-longpress-armed');
            activePointerId = null;
        };

        const onPointerDown = (e) => {
            if (e.button !== undefined && e.button !== 0) {
                return;
            }
            if (e.target.closest('.bookmark-reorder-handle')) {
                return;
            }
            if (e.target.closest('.bookmark-inline-form')) {
                return;
            }
            clearTimer();
            startX = e.clientX;
            startY = e.clientY;
            activePointerId = e.pointerId;
            row.classList.add('bookmark-longpress-armed');
            timer = setTimeout(() => {
                timer = null;
                row.classList.remove('bookmark-longpress-armed');
                activePointerId = null;
                if (row.classList.contains('bookmark-inline-editing')) {
                    return;
                }
                // A drag in progress (mouse or touch) must never turn into an edit.
                if (document.body.classList.contains('bookmark-dragging')
                    || row.classList.contains('is-draggable')) {
                    return;
                }
                // A phone has no right button, and iOS never sends a contextmenu
                // event, so the menu would be out of reach there. Its first entry
                // after the press is Edit, so nothing is lost.
                if (window.MobileExperience?.isPhoneLayout?.() === true && this.dash?.contextMenu?.load) {
                    const point = { x: startX, y: startY };
                    void this.dash.contextMenu.load().then((menu) => menu.show(row, bookmarkRef, point)).catch(() => {});
                } else {
                    this.openBookmarkInlineEditor(row, bookmarkRef);
                }
                // The icon is a link to the same address, and the release that
                // ends the press lands on whichever of the two it began on.
                const links = row.querySelectorAll('a.bookmark-open, a.bookmark-icon-slot');
                const blockNav = (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    links.forEach((link) => link.removeEventListener('click', blockNav, true));
                };
                links.forEach((link) => link.addEventListener('click', blockNav, { capture: true, once: true }));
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

        /* Once a native HTML5 drag begins, the browser stops sending pointermove
           (it sends drag events instead), so the slop check above never fires and
           the long-press timer would open the editor mid-drag. Cancel on dragstart
           so a reorder never turns into an inline edit. */
        const onDragStart = () => clearTimer();

        /* Bubble phase: avoid stealing native drag from .bookmark-reorder-handle (capture broke DnD in some browsers). */
        row.addEventListener('pointerdown', onPointerDown, { capture: false, signal });
        row.addEventListener('pointermove', onPointerMove, { capture: false, signal });
        row.addEventListener('pointerup', onPointerEnd, { capture: false, signal });
        row.addEventListener('pointerleave', onPointerEnd, { capture: false, signal });
        row.addEventListener('pointercancel', onPointerEnd, { capture: false, signal });
        row.addEventListener('lostpointercapture', onPointerEnd, { capture: false, signal });
        row.addEventListener('dragstart', onDragStart, { capture: true, signal });
    }


    syncInlineEditCategoryAfterMove(categoryId, affectedRefs = []) {
        const d = this.dash;
        const ctx = d._inlineEditContext;
        if (!ctx?.fields?.catSelect || !ctx.bookmarkRef?.bookmark) {
            return;
        }

        const editingRef = ctx.bookmarkRef;
        const isAffected = (affectedRefs || []).some((ref) => (
            ref === editingRef
            || ref?.bookmark === editingRef.bookmark
            || d.isSameBookmarkReference(editingRef, ref?.bookmark)
        ));
        if (!isAffected) {
            return;
        }

        const normalizedCategoryId = String(categoryId ?? '');
        ctx.fields.catSelect.value = normalizedCategoryId;
        editingRef.bookmark.category = categoryId;
        if (editingRef.original) {
            editingRef.original.category = categoryId;
        }
    }

}

DashboardInlineEdit.ROW_LONG_PRESS_MS = 500;

window.DashboardInlineEdit = DashboardInlineEdit;
