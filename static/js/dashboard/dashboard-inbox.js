/**
 * Inbox page — lightweight link capture (separate from bookmarks).
 */
class DashboardInbox {
    static VIEW = 'inbox';

    /**
     * The one-time tour's tip id, repeated from inbox-tutorial.js.
     *
     * Health can leave this to its tutorial module because the health view and
     * its tutorial load together. The inbox module also loads for a paste or a
     * promote that never opens the view, so the tutorial is fetched
     * separately — and the whole point of a seen-check here is to not fetch it
     * at all once the tour is done. Both copies must stay in step.
     */
    static TUTORIAL_TIP_ID = 'inboxTutorialV3';

    constructor(dashboard) {
        this.dash = dashboard;
        this.items = [];
        this.loading = false;
        this.filter = 'all';
        this.searchQuery = '';
        this.domainFilter = '';
        /** Active tag chip filter; cleared the same way the domain filter is. */
        this.tagFilter = '';
        this.sort = 'newest';
        /** 'desc' turns a title or site sort round (a second click on its heading). */
        this.sortDir = 'asc';
        this.visibleLimit = 50;
        this.selectedItemId = null;
        /**
         * The row whose second line is open. Follows selectedItemId, except
         * when the pointer merely hovered a row: hover selects, it does not
         * open (the Health view's openKey).
         */
        this.openItemId = null;
        /** Deep-link target from `?ib_id=` — applied after the feed renders. */
        this.focusItemId = null;
        // Ids ticked for a bulk action. Kept separate from selectedItemId, which is
        // the keyboard cursor: moving the cursor must not change what is ticked.
        this.checkedIds = new Set();
        /** Last row ticked, the fixed end of a Shift-extended range. */
        this.checkAnchorId = null;
        /** Lifetime aggregate from /api/inbox-stats, loaded on first open. */
        this.stats = null;
        this.statsOpen = false;
        this._statsFailed = false;
        this.triage = typeof DashboardInboxTriage === 'function' ? new DashboardInboxTriage(this) : null;
        this._searchRenderTimer = null;
        /** The mounted ListViewShell handle, or null before the first render. */
        this.shell = null;
        this._fetchPromise = null;
        /** True after the first successful `/api/inbox` fetch this session. */
        this._itemsLoaded = false;
    }

    isEnabled() {
        return this.dash.settings?.inboxEnabled !== false;
    }

    /* ── Multi-select ──────────────────────────────────────────────────── */

    /**
     * Tick or untick one row. Re-renders only the affected card and the action
     * bar, so ticking twenty items does not rebuild the feed twenty times.
     */
    setChecked(id, on) {
        if (!id) return;
        if (on) this.checkedIds.add(id);
        else this.checkedIds.delete(id);
        const card = document.querySelector(`.inbox-item[data-inbox-id="${CSS.escape(String(id))}"]`);
        card?.classList.toggle('is-checked', on);
        const box = card?.querySelector('.inbox-item-check-input');
        if (box && box.checked !== Boolean(on)) box.checked = Boolean(on);
        this.renderBulkBar();
    }

    /** Ticked ids that are still on screen — a filter change can strand the rest. */
    checkedItems() {
        const visible = new Set(this.getFilteredItems().map((i) => i.id));
        return (this.items || []).filter((i) => this.checkedIds.has(i.id) && visible.has(i.id));
    }

    /**
     * Ticked rows the current filter is hiding.
     *
     * The bulk buttons only ever act on what checkedItems() returns, so a filter
     * change silently shrinks their reach: the count in the bar drops with no
     * explanation, and widening the filter brings the old ticks back. Naming the
     * hidden number is what makes the buttons honest about what they will touch.
     */
    offscreenCheckedCount() {
        const visible = new Set(this.getFilteredItems().map((i) => i.id));
        // Deleted on another device is gone, not hidden.
        const there = new Set(this.items.map((i) => i.id));
        let hidden = 0;
        this.checkedIds.forEach((id) => {
            if (there.has(id) && !visible.has(id)) hidden += 1;
        });
        return hidden;
    }

    /**
     * Tick (or untick) every row between the anchor and `id`, inclusive.
     *
     * Walks the filtered order rather than the DOM so the range means what the
     * user sees. Without an anchor there is no range to extend, so the caller
     * falls back to a plain toggle.
     */
    extendCheckedTo(id, on) {
        const visible = this.getFilteredItems();
        const from = visible.findIndex((item) => item.id === this.checkAnchorId);
        const to = visible.findIndex((item) => item.id === id);
        if (from < 0 || to < 0) {
            this.setChecked(id, on);
            return;
        }
        const [lo, hi] = from <= to ? [from, to] : [to, from];
        for (let i = lo; i <= hi; i += 1) {
            this.setChecked(visible[i].id, on);
        }
    }

    /** Drop the ticks the filter is hiding, keeping only what is on screen. */
    keepOnlyVisibleChecked() {
        const visible = new Set(this.getFilteredItems().map((i) => i.id));
        [...this.checkedIds].forEach((id) => {
            if (!visible.has(id)) this.checkedIds.delete(id);
        });
        this.renderBulkBar();
    }

    /**
     * Tick every row the current filter shows, or clear them when they are all
     * ticked already — so the same chord undoes itself.
     *
     * Scoped to the filtered set rather than this.items: ticking rows the user
     * cannot see would arm the bulk buttons over a selection they never made.
     */
    checkAllVisible() {
        const visible = this.getFilteredItems();
        if (!visible.length) return;
        const allChecked = visible.every((item) => this.checkedIds.has(item.id));
        visible.forEach((item) => this.setChecked(item.id, !allChecked));
    }

    clearChecked() {
        if (!this.checkedIds.size) return;
        this.checkedIds.clear();
        this.checkAnchorId = null;
        document.querySelectorAll('.inbox-item.is-checked').forEach((el) => {
            el.classList.remove('is-checked');
            const box = el.querySelector('.inbox-item-check-input');
            if (box) box.checked = false;
        });
        this.renderBulkBar();
    }

    /**
     * The action bar for ticked rows, shown only when something is ticked.
     *
     * These act on the selection, where the toolbar's "Mark all read" acts on
     * everything — the distinction the inbox was missing: no way to act on five
     * specific items without touching the rest.
     */
    renderBulkBar() {
        this.syncModeStrip?.();
        // The panel steps aside once a real selection exists, so the bulk bar
        // it would cover stays reachable (Containers does the same).
        if (this.checkedIds.size >= 2) this.closeDrawer();
        const container = document.getElementById('dashboard-layout');
        if (!container || !this.isActiveView()) return;
        const existing = container.querySelector('.inbox-selection-bar');
        const count = this.checkedItems().length;
        if (!count) {
            existing?.remove();
            return;
        }

        const bar = existing || document.createElement('div');
        if (!existing) {
            bar.className = 'inbox-selection-bar';
            bar.setAttribute('role', 'toolbar');
            bar.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-inbox-selection]');
                if (!btn) {
                    return;
                }
                const action = btn.getAttribute('data-inbox-selection');
                if (action === 'read') {
                    void this.bulkMarkRead();
                } else if (action === 'delete') {
                    void this.bulkDelete();
                } else if (action === 'clear') {
                    this.clearChecked();
                } else if (action === 'snooze') {
                    this.openSnoozeMenu(null, btn, this.checkedItems());
                } else if (action === 'open') {
                    this.bulkOpen();
                } else if (action === 'copy') {
                    void this.bulkCopyLinks();
                } else if (action === 'promote') {
                    this.openBulkPromoteMenu(btn);
                } else if (action === 'keep-visible') {
                    this.keepOnlyVisibleChecked();
                } else if (action === 'suggest') {
                    this.openSuggestPopover(btn);
                } else if (action === 'keep') {
                    void this.bulkKeep();
                } else if (action === 'tags') {
                    void this.bulkTags();
                } else if (action === 'select-all') {
                    // What the filter shows, and a second press clears it --
                    // the same toggle Ctrl/Cmd+A is.
                    this.checkAllVisible();
                }
            });
            // Between the toolbar row and the body, which is where it sat when
            // the toolbar was the view's own. Outside the body deliberately: a
            // render must not throw away the bar and its listener.
            (this.shell?.toolbarRow || container.querySelector('.inbox-toolbar'))?.after(bar);
        }
        const hidden = this.offscreenCheckedCount();
        const offscreen = hidden
            ? `<span class="inbox-selection-offscreen">
                    <span class="inbox-selection-offscreen-text">${this.escape(this.t(
                        'dashboard.inboxSelectedOffscreen',
                        '{count} not shown by the current filter',
                        { count: hidden }
                    ))}</span>
                    <button type="button" class="inbox-bulk-btn" data-inbox-selection="keep-visible">${this.escape(
                        this.t('dashboard.inboxKeepVisible', 'Select only these')
                    )}</button>
               </span>`
            : '';

        bar.innerHTML = `
            <span class="inbox-selection-count">${this.escape(
                this.t('dashboard.inboxSelectedCount', '{count} selected', { count })
            )}</span>
            ${offscreen}
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="select-all">${this.escape(this.t('dashboard.unsortedSelectAll', 'Select all'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="promote">${this.escape(this.t('dashboard.inboxPromote', 'Promote'))}</button>
            ${this.keptEnabled() ? `<button type="button" class="inbox-bulk-btn" data-inbox-selection="keep">${this.escape(this.t('dashboard.inboxTriageKeep', 'Keep'))}</button>` : ''}
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="tags">${this.escape(this.t('dashboard.inboxSelectionTags', 'Tags'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="open">${this.escape(this.t('dashboard.inboxSelectionOpen', 'Open'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="copy">${this.escape(this.t('dashboard.inboxSelectionCopy', 'Copy links'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="suggest">${this.escape(this.t('dashboard.unsortedSelectSuggest', 'Suggest tags'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="read">${this.escape(this.t('dashboard.inboxMarkRead', 'Mark read'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="snooze">${this.escape(this.t('dashboard.inboxSnooze', 'Snooze'))}</button>
            <button type="button" class="inbox-bulk-btn inbox-bulk-btn--danger" data-inbox-selection="delete">${this.escape(this.t('dashboard.inboxDelete', 'Delete'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-selection="clear">${this.escape(this.t('dashboard.inboxSelectionClear', 'Clear selection'))}</button>
        `;
    }

    /**
     * Keep every ticked link: each one onto the kept page, then the batch out
     * of the queue in one write. Links already filed on a page are counted
     * apart and leave the queue too, as a single Keep of one does; links
     * already kept are not copied twice, and undo leaves those copies alone.
     */
    async bulkKeep() {
        // One run at a time: a second click while the first is still adding
        // took the same ticked links, and its "still in the Inbox" was false.
        if (this._bulkKeeping) return;
        this._bulkKeeping = true;
        try {
            await this._bulkKeepOnce();
        } finally {
            this._bulkKeeping = false;
        }
    }

    async _bulkKeepOnce() {
        const targets = this.checkedItems();
        if (!targets.length || !this.keptEnabled()) return;
        const d = this.dash;
        this._trackAction('bulk-keep', { size: this._countBucket(targets.length) });
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            if (!d._unsortedPageId) {
                const res = await fetch('/api/unsorted');
                if (!res.ok) throw new Error('unsorted lookup failed');
                d._unsortedPageId = (await res.json()).page.id;
            }
        } catch {
            d.showNotification(this.t('dashboard.inboxKeepFailed', 'Could not keep this link'), 'error');
            return;
        }
        const leaving = [];
        const leavingSnaps = [];
        const made = [];
        const elsewhereIds = new Set();
        let failed = 0;
        for (const item of targets) {
            try {
                const res = await fetcher('/api/bookmarks/add', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ page: d._unsortedPageId, bookmark: this.keptBookmarkFor(item) }),
                });
                if (res.ok) {
                    made.push(JSON.parse(JSON.stringify(item)));
                } else if (res.status === 409) {
                    const body = await res.json().catch(() => null);
                    const onKept = body?.samePage === true
                        || Number(body?.conflict?.pageId) === Number(d._unsortedPageId);
                    if (!onKept) elsewhereIds.add(item.id);
                } else {
                    failed += 1;
                    continue;
                }
                leaving.push(item.id);
                leavingSnaps.push(JSON.parse(JSON.stringify(item)));
            } catch {
                failed += 1;
            }
        }
        // Only what the batch actually took counts as kept and comes back on
        // undo: a failed batch said "Kept N", and its undo put back rows that
        // had never left and deleted the kept copies.
        let left = [];
        if (leaving.length) {
            const outcome = d.settings?.inboxDeleteAfterPromote === false
                ? await this.batchInboxSafe('read', leaving)
                : await this.batchInboxSafe('delete', leaving, { reason: 'promote' });
            left = outcome.done || [];
        }
        const leftSet = new Set(left);
        const leftSnaps = leavingSnaps.filter((snap) => leftSet.has(snap.id));
        const filedElsewhere = left.filter((id) => elsewhereIds.has(id)).length;
        const stuck = leaving.length - left.length;
        this.clearChecked();
        await d.loadAllBookmarks?.();
        this.syncBadge();
        this.bumpKeptCounters();
        if (this.isActiveView()) this.render();
        const kept = left.length - filedElsewhere;
        if (kept) {
            d.showNotification(
                this.t('dashboard.inboxBulkKept', 'Kept {count} — in Bookmarks → Unsorted', { count: kept }),
                'success',
                {
                    duration: 8000,
                    // Every entry that left the inbox comes back, including
                    // those already on the kept page; only the copies this
                    // keep made are taken off it.
                    undoCallback: () => this.undoBulkKeep(leftSnaps, made.filter((snap) => leftSet.has(snap.id)).map((snap) => snap.url)),
                }
            );
        }
        if (filedElsewhere) {
            d.showNotification(
                this.t('dashboard.inboxPromoteDuplicate', '{count} were already saved as bookmarks',
                    { count: filedElsewhere }),
                'info', kept ? { duration: 4000 } : {
                    // The entries went with their notes and tags; nothing was
                    // made, so nothing is taken off a page.
                    duration: 8000,
                    undoCallback: () => this.undoBulkKeep(leftSnaps, []),
                });
        }
        if (failed) {
            d.showErrorNotification?.(
                this.t('dashboard.inboxBulkKeepPartial', '{count} could not be kept', { count: failed }));
        }
        if (stuck) {
            d.showErrorNotification?.(
                this.t('dashboard.inboxBulkKeepCleanupFailed', '{count} were saved as bookmarks but are still in the Inbox', { count: stuck }));
        }
    }

    /** Back into the queue, and the kept copies this made off the kept page. */
    async undoBulkKeep(snapshots, madeUrls = null) {
        const d = this.dash;
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const pageId = Number(d._unsortedPageId) || 999999;
        const keptEntries = d.settings?.inboxDeleteAfterPromote === false;
        const made = madeUrls ? new Set(madeUrls) : null;
        let back = 0;
        for (const snap of snapshots) {
            try {
                if (keptEntries) {
                    // Only what the keep marked read: one already read before
                    // went back into the unread count and the badge.
                    if (!snap.readAt) await this.markUnread(snap.id);
                } else if (!(await this.restoreItem(snap))) {
                    continue;
                }
                // Only a copy this keep made; one already there stays.
                if (!made || made.has(snap.url)) {
                    await fetcher('/api/bookmarks', {
                        method: 'DELETE',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ page: pageId, bookmark: { url: snap.url } }),
                    });
                }
                back += 1;
            } catch {
                // Counted below; the link is still kept.
            }
        }
        await d.loadAllBookmarks?.();
        this.syncBadge();
        if (this.isActiveView()) await this.loadAndRender({ refresh: true });
        d.showNotification(
            back
                ? this.t('dashboard.inboxSelectionDeleteRestored', 'Restored {count} links', { count: back })
                : this.t('dashboard.inboxUndoFailed', 'Could not restore'),
            back ? 'success' : 'error', { duration: 3000 });
    }

    /**
     * Tag every ticked link at once. What is typed is added to what each link
     * has; a tag written with a leading minus is taken off instead, so one
     * dialog can both add and clear across the selection.
     */
    async bulkTags() {
        const targets = this.checkedItems();
        if (!targets.length) return;
        const typed = await this.promptTags('', {
            label: this.t('dashboard.inboxBulkTagsLabel',
                'Tags to add to {count} links, separated by commas. Put - in front to remove one.',
                { count: targets.length }),
            items: targets,
        });
        if (typed === null) return;
        const words = typed.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean);
        const removeTags = words.filter((tag) => tag.startsWith('-')).map((tag) => tag.slice(1).trim()).filter(Boolean);
        const addTags = words.filter((tag) => !tag.startsWith('-'));
        if (!addTags.length && !removeTags.length) return;
        this._trackAction('bulk-tags', { size: this._countBucket(targets.length) });
        const { done, failed } = await this.batchInboxSafe('tag', targets.map((item) => item.id),
            { addTags, removeTags });
        if (this.isActiveView()) this.render();
        if (done.length) {
            this.dash.showNotification(
                this.t('dashboard.inboxBulkTagsSaved', 'Tagged {count} links', { count: done.length }),
                'success', { duration: 3000 });
        }
        if (failed) {
            this.dash.showErrorNotification?.(this.t('dashboard.inboxTagsFailed', 'Could not save tags'));
        }
    }

    /**
     * Open every ticked link in a new tab.
     *
     * The most natural inbox bulk action and the one that was missing: the view
     * exists to work through links, and there was no way to open five at once.
     * Marked read as they go, because opening is what "read" means here — the
     * same rule openItem() applies to a single row.
     */
    bulkOpen() {
        const targets = this.checkedItems();
        if (!targets.length) return;
        this._trackAction('bulk-open', { size: this._countBucket(targets.length) });
        /*
         * Only what the browser actually opened is marked read. One click
         * allows one popup; the rest are blocked -- and with 'noopener'
         * window.open answers null either way, so every ticked link was
         * marked read while one tab opened. Opened plainly and cut loose from
         * this page after, the answer says which ones got through.
         */
        const opened = [];
        targets.forEach((item) => {
            const href = this.dash.safeBookmarkOpenHref?.(item.url) || item.url;
            if (!href) return;
            const tab = window.open(href, '_blank');
            if (!tab) return;
            try { tab.opener = null; } catch { /* cross-origin already: nothing to cut */ }
            opened.push(item);
        });
        const blocked = targets.length - opened.length;
        if (blocked > 0) {
            this.dash.showNotification?.(
                this.t('dashboard.inboxBulkOpenBlocked', 'The browser blocked {count} tabs — allow pop-ups for this site to open them all', { count: blocked }),
                'warning'
            );
        }
        const unread = opened.filter((item) => !item.readAt);
        if (unread.length) {
            void Promise.allSettled(unread.map((item) => this.markRead(item.id)))
                .then(() => {
                    if (this.isActiveView()) this.render();
                });
        }
    }

    /**
     * Promote every ticked link to a bookmark on one page.
     *
     * Promoting is what this view exists to produce, and it was single-row only:
     * ten links from the same docs site meant ten trips through the bookmark
     * form to say the same thing ten times. The per-row promote still opens the
     * full form — that is right for one link you want to name and file properly
     * — so this is the other half rather than a replacement: pick the
     * destination once, and the titles the inbox already captured are used as-is.
     */
    async bulkPromote(pageId, category = '') {
        const targets = this.checkedItems();
        if (!targets.length) return;
        this._trackAction('bulk-promote', { size: this._countBucket(targets.length) });
        const d = this.dash;

        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const results = await Promise.allSettled(targets.map(async (item) => {
            const snapshot = JSON.parse(JSON.stringify(item));
            const add = (allowDuplicate) => fetcher('/api/bookmarks/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    page: Number(pageId),
                    ...(allowDuplicate ? { allowDuplicate: true } : {}),
                    bookmark: {
                        name: String(item.previewTitle || item.title || item.domain || item.url).slice(0, 500),
                        url: item.url,
                        category: String(category || ''),
                        tags: Array.isArray(item.tags) ? item.tags : [],
                        // What the item carried, as a single promote and Keep
                        // already carry it: the note written while reading it
                        // was dropped at exactly the moment it was filed.
                        note: item.note || '',
                        icon: item.icon || '',
                        previewTitle: item.previewTitle || '',
                        previewDesc: item.previewDesc || '',
                        previewImage: item.previewImage || '',
                        createdAt: Date.now(),
                    },
                }),
            });
            let res = await add(false);
            let keptCopy = null;
            if (res.ok) this.holdPageUntilRead(pageId);
            // A copy kept in Unsorted is the link waiting to be filed, not a
            // bookmark already saved: refused over it, the promote filed
            // nothing and still took the entry. It is filed and the kept copy
            // goes, as promoting from the Unsorted view does.
            if (res.status === 409) {
                const body = await res.clone().json().catch(() => ({}));
                const unsortedId = Number(d._unsortedPageId) || 999999;
                if (body?.error === 'duplicate_url' && body.samePage !== true
                    && Number(body?.conflict?.pageId) === unsortedId) {
                    res = await add(true);
                    if (res.ok) {
                        this.holdPageUntilRead(pageId);
                        // Read whole before it goes, so an undo can put it
                        // back with its note and tags: the delete is not a
                        // trip to the trash.
                        const keptUrl = body.conflict.url || item.url;
                        keptCopy = await fetcher(`/api/bookmarks?page=${unsortedId}`)
                            .then((r) => (r.ok ? r.json() : []))
                            .then((rows) => (Array.isArray(rows) ? rows : []).find((b) => b.url === keptUrl) || null)
                            .catch(() => null);
                        await fetcher('/api/bookmarks', {
                            method: 'DELETE',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ page: unsortedId, bookmark: { url: body.conflict.url || item.url } }),
                        }).catch(() => {});
                    }
                }
            }
            // A link already saved as a bookmark is not a failure of this
            // promote — it is the reason the inbox entry can go. Counted apart
            // from real errors below so the message can say which happened.
            if (res.status === 409) {
                const gone = await this.completePromote(item.id, { skipRender: true });
                return { snapshot, duplicate: true, stayed: gone === false };
            }
            if (!res.ok) throw new Error(`promote HTTP ${res.status}`);
            // Only clear the inbox entry once its bookmark exists, so a failure
            // leaves the link here to try again rather than losing it. A
            // cleanup that failed leaves it filed and still listed: counted
            // apart, and kept out of the undo, which would put back an entry
            // that never left.
            const removed = await this.completePromote(item.id, { skipRender: true });
            return { snapshot, duplicate: false, keptCopy, stuck: removed === false };
        }));

        const settled = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
        const duplicates = settled.filter((r) => r?.duplicate).length;
        const stuck = settled.filter((r) => r?.stuck).length;
        const promoted = settled.length - duplicates - stuck;
        const failed = results.length - settled.length;
        this.clearChecked();
        // Whatever part of it worked: the page's list in this tab does not
        // have the new bookmarks yet, and the next save of it took them off.
        await d.data?.refreshAfterBookmarkMutation?.({ pageId: Number(pageId) });
        // Once, at the end: each row used to redraw the list as its own
        // promote landed, a few hundred times over on a big selection.
        if (this.isActiveView()) {
            await this.loadAndRender({ refresh: true });
        } else {
            await this.refreshBadge();
        }

        if (promoted) {
            const made = settled.filter((r) => !r.duplicate && !r.stuck).map((r) => r.snapshot);
            const keptCopies = settled.filter((r) => !r.duplicate && !r.stuck && r.keptCopy).map((r) => r.keptCopy);
            d.showNotification?.(
                this.t('dashboard.inboxPromotedCount', 'Promoted {count} links', { count: promoted }),
                'success',
                {
                    duration: 8000,
                    undoCallback: () => this.undoBulkPromote(made, Number(pageId), keptCopies),
                }
            );
        }
        if (duplicates) {
            d.showNotification?.(
                this.t('dashboard.inboxPromoteDuplicate', '{count} were already saved as bookmarks',
                    { count: duplicates }),
                'info',
                {
                    duration: 8000,
                    // Their entries, with notes and tags; the bookmarks that
                    // were there already stay.
                    undoCallback: () => this.undoBulkKeep(
                        settled.filter((r) => r.duplicate && !r.stayed).map((r) => r.snapshot), []),
                }
            );
        }
        if (failed) {
            d.showErrorNotification?.(
                this.t('dashboard.inboxPromotePartial', '{count} could not be promoted', { count: failed })
            );
        }
        if (stuck) {
            d.showErrorNotification?.(
                this.t('dashboard.inboxBulkKeepCleanupFailed', '{count} were saved as bookmarks but are still in the Inbox', { count: stuck }));
        }
    }

    /**
     * A bookmark was just added to the page this tab holds, and its list does
     * not have it yet. The add moved the held revision on (write-api.js), so a
     * whole-list save would be accepted and take the bookmark off again. A
     * revision that matches no page has it refused until the page is read.
     */
    holdPageUntilRead(pageId) {
        if (Number(pageId) !== Number(this.dash.currentPageId)) return;
        window.nextDashPageRevs?.set(pageId, 'unread');
    }

    /**
     * Take a bulk promote back: the bookmarks it made come off the page and
     * the inbox entries return. The entry goes back first, so a failure in
     * between leaves the link in two places rather than none.
     */
    async undoBulkPromote(snapshots, pageId, keptCopies = []) {
        const d = this.dash;
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        // The kept copies a promote replaced go back to Unsorted as they were.
        const unsortedId = Number(d._unsortedPageId) || 999999;
        for (const copy of keptCopies) {
            await fetcher('/api/bookmarks/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: unsortedId, bookmark: copy, allowDuplicate: true }),
            }).catch(() => {});
        }
        const keptEntries = d.settings?.inboxDeleteAfterPromote === false;
        let back = 0;
        for (const snap of snapshots) {
            try {
                if (keptEntries) {
                    // Only what the promote marked read: one already read before
                    // went back into the unread count and the badge.
                    if (!snap.readAt) await this.markUnread(snap.id);
                } else if (!(await this.restoreItem(snap))) {
                    continue;
                }
                await fetcher('/api/bookmarks', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ page: pageId, bookmark: { url: snap.url } }),
                });
                back += 1;
            } catch {
                // Counted below; the bookmark is still filed.
            }
        }
        await d.loadAllBookmarks?.();
        if (this.isActiveView()) {
            await this.loadAndRender({ refresh: true });
        } else {
            await this.refreshBadge();
        }
        d.showNotification(
            back
                ? this.t('dashboard.inboxSelectionDeleteRestored', 'Restored {count} links', { count: back })
                : this.t('dashboard.inboxUndoFailed', 'Could not restore'),
            back ? 'success' : 'error',
            { duration: 3000 }
        );
    }

    /** Pick the page the ticked links become bookmarks on. */
    openBulkPromoteMenu(anchor) {
        this.closeSnoozeMenu();
        const d = this.dash;
        const pages = Array.isArray(d.pages) ? d.pages : [];
        if (!pages.length) return;

        const menu = document.createElement('div');
        menu.className = 'inbox-snooze-menu inbox-promote-menu';
        menu.setAttribute('role', 'menu');
        const option = (attrs, label) => `
            <button type="button" class="inbox-snooze-option" role="menuitem" ${attrs}>${this.escape(label)}</button>`;
        const title = (text) => `<p class="inbox-promote-menu-title">${this.escape(text)}</p>`;
        const pageLabel = (page) => d.pageNav?.pageLabel?.(page.id) || page.name || String(page.id);

        // Which step is showing: a page's categories that arrive after the
        // reader went back, or on to another page, are not for this step.
        let step = 0;
        const showPages = () => {
            step += 1;
            menu.innerHTML = title(this.t('dashboard.inboxPromoteToPage', 'Promote to page'))
                + pages.map((page) => option(`data-promote-page="${this.escape(String(page.id))}"`,
                    pageLabel(page))).join('');
        };
        /*
         * Then the category: a batch filed loose on a page is a batch still to
         * be sorted, only somewhere else.
         */
        const showCategories = async (page) => {
            const turn = (step += 1);
            menu.innerHTML = title(pageLabel(page))
                + option('data-promote-back', `← ${this.t('dashboard.inboxPromoteToPage', 'Promote to page')}`);
            const categories = await this.categoriesOnPage(page);
            if (!menu.isConnected || turn !== step) return;
            menu.innerHTML += categories.map((category) => option(
                `data-promote-category="${this.escape(category.id)}" data-page="${this.escape(String(page.id))}"`,
                category.label)).join('')
                + option(`data-promote-category="" data-page="${this.escape(String(page.id))}"`,
                    this.t('dashboard.unsortedMoveNoCategory', 'No category'));
        };
        showPages();

        document.body.appendChild(menu);
        this._snoozeMenu = menu;

        const rect = anchor?.getBoundingClientRect?.();
        if (rect) {
            menu.style.left = `${Math.round(rect.left)}px`;
            const below = rect.bottom + 6;
            menu.style.top = below + menu.offsetHeight > window.innerHeight - 8
                ? `${Math.round(rect.top - menu.offsetHeight - 6)}px`
                : `${Math.round(below)}px`;
        }

        menu.addEventListener('click', (e) => {
            e.stopPropagation();
            if (e.target.closest('[data-promote-back]')) {
                showPages();
                return;
            }
            const pageBtn = e.target.closest('[data-promote-page]');
            if (pageBtn) {
                const page = pages.find((p) => String(p.id) === pageBtn.getAttribute('data-promote-page'));
                if (page) void showCategories(page);
                return;
            }
            const catBtn = e.target.closest('[data-promote-category]');
            if (!catBtn) return;
            this.closeSnoozeMenu();
            void this.bulkPromote(catBtn.getAttribute('data-page'), catBtn.getAttribute('data-promote-category'));
        });

        // Held where closeSnoozeMenu can take them off, as the snooze menu's
        // are: the outside listener outlived every close but its own, and with
        // no Escape of its own the view's handler cleared the ticks and left
        // this menu floating over nothing selected.
        const onOutside = (e) => {
            if (!menu.contains(e.target) && e.target !== anchor) {
                this.closeSnoozeMenu();
            }
        };
        this._snoozeOutside = onOutside;
        this._snoozeEsc = (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopImmediatePropagation();
            this.closeSnoozeMenu();
            anchor?.focus?.({ preventScroll: true });
        };
        document.addEventListener('keydown', this._snoozeEsc, true);
        setTimeout(() => {
            if (this._snoozeOutside === onOutside) document.addEventListener('click', onOutside, true);
        }, 0);
    }

    /**
     * Every ticked link's URL, one per line, on the clipboard.
     *
     * Same shape as multi-select's copySelectedLinks, execCommand fallback
     * included: the Clipboard API is unavailable on plain-HTTP LAN installs,
     * which is exactly where a self-hosted dashboard often runs.
     */
    async bulkCopyLinks() {
        const targets = this.checkedItems();
        const urls = targets.map((item) => String(item.url || '').trim()).filter(Boolean);
        if (!urls.length) return;
        this._trackAction('bulk-copy', { size: this._countBucket(urls.length) });

        const text = urls.join('\n');
        const done = () => this.dash.showNotification?.(
            this.t('dashboard.inboxCopiedLinks', 'Copied {count} links', { count: urls.length }),
            'success',
            { duration: 2500 }
        );
        const failed = () => this.dash.showErrorNotification?.(
            this.t('dashboard.inboxCopyFailed', 'Could not copy links to clipboard.')
        );

        if (navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                done();
                return;
            } catch {
                // Falls through to the execCommand path below.
            }
        }
        if (this.execCopyFallback(text)) done();
        else failed();
    }

    /*
     * Which way the backlog is going, in one line.
     *
     * The server keeps a bucket per day for four hundred days -- added,
     * promoted, deleted, kept -- and this panel never touched it, so the inbox
     * could say how many but never whether it was gaining on the pile. The
     * chart that answers it lives in Config and is better than anything that
     * fits here, so this states the week and points at it.
     */
    weekTrendFromStats(stats) {
        const buckets = stats?.dailyBuckets;
        if (!buckets || typeof buckets !== 'object') {
            return null;
        }
        const cutoff = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
        let added = 0;
        let handled = 0;
        for (const [day, counts] of Object.entries(buckets)) {
            if (day < cutoff) continue;
            added += Number(counts?.added) || 0;
            handled += (Number(counts?.promoted) || 0)
                + (Number(counts?.deleted) || 0)
                + (Number(counts?.kept) || 0);
        }
        // A week with nothing in it has no direction worth reporting.
        return added || handled ? { added, handled } : null;
    }

    /*
     * Of the links that were decided on, how many became bookmarks.
     *
     * Promoted and deleted are the two ways a link leaves, and they are the
     * whole denominator. Kept is deliberately not in it: the server writes a
     * kept event on every mark-read, and a link marked read is still sitting
     * in the inbox waiting to be decided on. Counting it here contradicted the
     * label beside the figure, and double-counted every link that was read
     * before it was promoted -- which is why the stub of 40 added links could
     * report 43 decisions.
     */
    promoteRateFromStats(stats) {
        const promoted = Number(stats?.totalPromoted) || 0;
        const triaged = promoted + (Number(stats?.totalDeleted) || 0);
        return triaged ? Math.round((promoted / triaged) * 100) : null;
    }

    /**
     * A row's tags, as chips that filter.
     *
     * InboxLink.Tags has been a real field all along — normalised on add and
     * restore, and the extension can send them — but nothing rendered them, so
     * a link could be filed with tags the user was never shown. Clicking one
     * filters to it, the way the domain button beside them already works.
     */
    renderItemTags(item) {
        const tags = Array.isArray(item?.tags) ? item.tags.filter(Boolean) : [];
        if (!tags.length) return '';
        const chips = tags.map((tag) => `
            <button type="button" class="inbox-item-tag" data-inbox-tag="${this.escape(tag)}"
                title="${this.escape(this.t('dashboard.inboxFilterByTag', 'Show only #{tag}', { tag }))}">#${this.escape(tag)}</button>
        `).join('');
        return `<p class="inbox-item-tags">${chips}</p>`;
    }

    /**
     * What this link would be called, offered on the row.
     *
     * The same engine Config → Bookmarks → Suggestions runs, through the one
     * adapter (shared/tag-suggest-live.js). A link in the queue is the moment
     * a tag is cheapest to accept -- it travels to Kept with the link when it
     * is kept, and to the bookmark when it is promoted -- and the only way to
     * ask before was to leave the queue for config.
     */
    fillSuggestChips(card, item) {
        const host = card.querySelector('[data-inbox-suggest]');
        const live = window.TagSuggestLive;
        if (!host) return;
        host.replaceChildren();
        if (!live) return;
        const offers = live.forInboxItem(this.dash, item).slice(0, 2);
        if (!offers.length) return;
        window.TagSuggestChips.render(host, offers, {
            limit: 2,
            t: (key, fallback, params) => this.t(key, fallback, params),
            onAccept: (tag) => { void this.acceptSuggestedTag(item, tag); },
            onRefuse: (offer) => { void this.dismissSuggestedTag(offer); },
        });
    }

    /** Take one, through the path that already writes an item's tags. */
    async acceptSuggestedTag(item, tag) {
        if (!item || !tag) return;
        const current = Array.isArray(item.tags) ? item.tags : [];
        if (current.includes(tag)) return;
        try {
            // Added on the server, not sent as the whole list: two chips
            // clicked quickly each sent the list without the other's tag, and
            // the second write dropped the first.
            const { failed } = await this.batchInbox('tag', [item.id], { addTags: [tag] });
            if (failed) throw new Error('tag not applied');
            // The engine answered before this write; the row it just tagged
            // would go on offering the tag it now carries.
            window.TagSuggestLive?.changed?.(this.dash);
            if (this.isActiveView()) this.render();
        } catch {
            this.dash.showErrorNotification?.(this.t('dashboard.inboxTagsFailed', 'Could not save tags'));
        }
    }

    /**
     * What the engine would call the ticked rows, and what it would write.
     *
     * Shown before it writes: a tag
     * applied to twenty rows is not something to discover afterwards. Each
     * line is a tag and the number of ticked rows it covers, ticked on --
     * accepting them is why the reader came -- and unticking one leaves those
     * rows alone.
     */
    openSuggestPopover(anchorEl) {
        const d = this.dash;
        const live = window.TagSuggestLive;
        const targets = this.checkedItems();
        if (!targets.length || !anchorEl || !live) return;
        d._closeActionPopovers?.();

        const byTag = new Map();
        targets.forEach((item) => {
            live.forInboxItem(d, item).slice(0, 2).forEach((offer) => {
                const rows = byTag.get(offer.tag) || [];
                rows.push(item);
                byTag.set(offer.tag, rows);
            });
        });
        if (!byTag.size) {
            d.showNotification(
                this.t('dashboard.unsortedSuggestNone', 'Nothing to propose for these'),
                'info', { duration: 3000 });
            return;
        }

        const pop = document.createElement('div');
        pop.className = 'move-popover unsorted-suggest-popover';
        pop.id = 'inbox-suggest-popover';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', this.t('dashboard.unsortedSuggestTitle', 'Suggested tags'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = this.t('dashboard.unsortedSuggestCount',
            `Suggested for ${targets.length}`, { count: targets.length });
        pop.appendChild(header);

        const list = document.createElement('div');
        list.className = 'unsorted-suggest-list';
        pop.appendChild(list);

        const close = () => {
            pop.remove();
            document.removeEventListener('click', onOutside, true);
            document.removeEventListener('keydown', onKey, true);
        };
        const onOutside = (event) => {
            if (pop.contains(event.target) || anchorEl.contains(event.target)) return;
            close();
        };
        const onKey = (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopImmediatePropagation();
            close();
        };
        // The view binds its own Escape when it opens, before any menu exists,
        // so without this the key would close the whole inbox and leave the
        // popover standing over it.
        window.EscapeOwner?.registerOwner?.('inbox-suggest-popover', {
            isOpen: () => pop.isConnected,
            handleEscape: close,
        });

        const chosen = new Map();
        [...byTag.entries()]
            .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
            .forEach(([tag, rows]) => {
                chosen.set(tag, rows);
                const line = document.createElement('label');
                line.className = 'move-popover-item unsorted-suggest-item';
                const box = document.createElement('input');
                box.type = 'checkbox';
                box.className = 'unsorted-suggest-check';
                box.checked = true;
                box.addEventListener('change', () => {
                    if (box.checked) chosen.set(tag, rows);
                    else chosen.delete(tag);
                });
                const name = document.createElement('span');
                name.className = 'unsorted-suggest-tag';
                name.textContent = `#${tag}`;
                const count = document.createElement('span');
                count.className = 'unsorted-suggest-rows';
                count.textContent = String(rows.length);
                line.append(box, name, count);
                list.appendChild(line);
            });

        const apply = document.createElement('button');
        apply.type = 'button';
        apply.className = 'unsorted-suggest-apply';
        apply.textContent = this.t('dashboard.unsortedSuggestApply', 'Apply');
        apply.addEventListener('click', (event) => {
            event.preventDefault();
            const picked = [...chosen.entries()];
            close();
            void this.applySuggestions(picked);
        });
        pop.appendChild(apply);

        document.body.appendChild(pop);
        if (typeof d.bookmarkRows?._positionActionPopoverBeside === 'function') {
            d.bookmarkRows._positionActionPopoverBeside(pop, anchorEl);
        }
        setTimeout(() => document.addEventListener('click', onOutside, true), 0);
        document.addEventListener('keydown', onKey, true);
    }

    /**
     * Write the accepted tags, one batch per tag.
     *
     * The batch adds a tag on the server, where a PATCH per item sent the
     * whole list: a tag written to the same link in between -- a chip clicked,
     * another tab -- was overwritten, the race acceptSuggestedTag already
     * closed. It is also one request per tag rather than one per link.
     */
    async applySuggestions(picked) {
        if (!picked?.length) return;
        const tagged = new Set();
        const missed = new Set();
        for (const [tag, rows] of picked) {
            const ids = rows
                .map((row) => this.items.find((entry) => entry.id === row.id))
                .filter((item) => item && !(Array.isArray(item.tags) ? item.tags : []).includes(tag))
                .map((item) => item.id);
            if (!ids.length) continue;
            const { done } = await this.batchInboxSafe('tag', ids, { addTags: [tag] });
            const doneSet = new Set(done);
            ids.forEach((id) => (doneSet.has(id) ? tagged : missed).add(id));
        }
        // A link that took one tag and missed another counts as tagged.
        const ok = tagged.size;
        const failed = [...missed].filter((id) => !tagged.has(id)).length;
        window.TagSuggestLive?.invalidate?.();
        this._trackAction('bulk-suggest', { size: this._countBucket(ok) });
        this.clearChecked();
        if (this.isActiveView()) this.render();
        this.dash.showNotification(
            failed
                ? this.t('dashboard.unsortedSuggestDoneSome',
                    `Tagged ${ok}, ${failed} failed`, { count: ok, failed })
                : this.t('dashboard.unsortedSuggestDone', `Tagged ${ok} bookmark(s)`, { count: ok }),
            failed && !ok ? 'error' : (failed ? 'warning' : 'success'),
            { duration: 3000 });
    }

    /** Turn one down, in the list config reads and writes. */
    async dismissSuggestedTag(offer) {
        await window.TagSuggestChips?.refuse(this.dash, offer, {
            onUpdated: () => { if (this.isActiveView()) this.render(); },
        });
    }

    /* ── Tag suggestions in the rows ──────────────────────────────────── */

    /**
     * The best tag on offer for a row, or null: what the Bookmarks view shows
     * in its Tags column (shared/tag-offer-row.js), from the engine the
     * drawer's chips use. One per row; the drawer shows the rest.
     */
    rowOffer(item) {
        return this.rowOffers(item)[0] || null;
    }

    /** Every tag on offer for a row, best first: the chip, then `+N`'s popover. */
    rowOffers(item) {
        const live = window.TagSuggestLive;
        if (!item || !live || !window.TagOfferRow) return [];
        return window.TagOfferRow.pickAll(live.forInboxItem(this.dash, item), item.tags);
    }

    /** The Tags cell: the row's own tags, `+n` for the rest, then the offer. */
    rowTagsHtml(item) {
        const esc = (v) => this.escape(v);
        const tags = (Array.isArray(item?.tags) ? item.tags : []).map((tag) => String(tag).trim()).filter(Boolean);
        const offers = this.rowOffers(item);
        const opts = { esc, t: (key, fallback) => this.t(key, fallback), data: 'inbox' };
        const chips = tags.map((tag) => `<span class="inbox-row-tag">${esc(tag)}</span>`).join('')
            + (tags.length ? '<span class="inbox-row-tag inbox-row-tag--more" hidden></span>' : '')
            + (offers.length ? window.TagOfferRow.chipHtml(offers[0], opts) + window.TagOfferRow.moreHtml(offers.length, opts) : '');
        return `<span class="inbox-item-tagcell">${chips}</span>`;
    }

    fitRowTags(list) {
        const kit = window.TagOfferRow;
        if (!kit || !list) return;
        const refit = () => kit.fit([...list.querySelectorAll('.inbox-item-tagcell')],
            { tag: '.inbox-row-tag', more: '.inbox-row-tag--more' });
        refit();
        this._tagFitObserver?.disconnect();
        this._tagFitObserver = kit.observe(list, refit);
    }

    offerPairs(items) {
        return (items || []).map((item) => [item, this.rowOffer(item)]).filter(([, offer]) => offer);
    }

    syncOfferCount(host, filtered) {
        window.TagOfferRow?.renderCount(host, this.offerPairs(filtered).length, {
            t: (key, fallback) => this.t(key, fallback),
            data: 'inbox',
            // Read at the click: the list may have moved on since this was drawn.
            onAddAll: () => void this.addRowOffers(this.offerPairs(this.getFilteredItems())),
            refused: window.TagSuggestLive?.refusedCount?.(this.dash) || 0,
            onRefused: () => void window.TagSuggestLive?.openRefused?.(this.dash),
        });
    }

    /**
     * Put the offered tags on, one batch per tag (the batch adds the same
     * tags to every id it is given), and offer the undo.
     */
    async addRowOffers(pairs) {
        const byTag = new Map();
        pairs.forEach(([item, offer]) => {
            const tag = String(offer?.tag || '').toLowerCase();
            if (!item?.id || !tag) return;
            byTag.set(tag, [...(byTag.get(tag) || []), item.id]);
        });
        if (!byTag.size) return;
        const write = (undo) => Promise.all([...byTag].map(([tag, ids]) => this.batchInbox('tag', ids, undo
            ? { removeTags: [tag] }
            : { addTags: [tag] })));
        const settle = () => {
            window.TagSuggestLive?.changed?.(this.dash);
            if (this.isActiveView()) this.render();
        };
        let results;
        try {
            results = await write(false);
        } catch {
            this.dash.showErrorNotification?.(this.t('dashboard.inboxTagsFailed', 'Could not save tags'));
            settle();
            return;
        }
        settle();
        const count = results.reduce((sum, { done }) => sum + done.length, 0);
        if (!count) return;
        this.dash.showNotification?.((count === 1
            ? this.t('dashboard.inboxOffersAddedOne', '1 link got a tag.')
            : this.t('dashboard.inboxOffersAddedMany', '{n} links got a tag.').replace('{n}', String(count))), 'success', {
            duration: 8000,
            undoCallback: async () => {
                try {
                    await write(true);
                } finally {
                    settle();
                }
            },
        });
    }

    /** Turned down here is turned down everywhere: the one refusal list. */
    refuseRowOffer(item) {
        const offer = this.rowOffer(item);
        if (offer) void this.dismissSuggestedTag(offer);
    }

    /**
     * Copy a shareable link to one item.
     *
     * buildItemShareUrl already existed and already preserved filter, sort,
     * query and domain alongside the id — but its only caller was the bookmark
     * context menu's Share, so nothing in the inbox itself offered it.
     */
    async copyItemLink(id) {
        const url = this.buildItemShareUrl(id);
        if (!url) return;
        const done = () => this.dash.showNotification?.(
            this.t('dashboard.inboxCopiedItemLink', 'Link copied'),
            'success',
            { duration: 2500 }
        );
        if (navigator.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(url);
                done();
                return;
            } catch {
                // Falls through to the execCommand path.
            }
        }
        if (this.execCopyFallback(url)) done();
        else this.dash.showErrorNotification?.(this.t('dashboard.inboxCopyFailed', 'Could not copy links to clipboard.'));
    }

    /** Pre-Clipboard-API copy, kept for plain-HTTP LAN installs. */
    execCopyFallback(value) {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch {
            ok = false;
        }
        ta.remove();
        return ok;
    }

    async bulkMarkRead() {
        const targets = this.checkedItems().filter((i) => !i.readAt);
        if (!targets.length) return;
        this._trackAction('bulk-read', { size: this._countBucket(targets.length) });
        // The results were discarded outright, so a selection that failed to
        // save reported nothing at all — the ticks cleared and the rows simply
        // stayed unread.
        const { failed } = await this.batchInboxSafe('read', targets.map((item) => item.id));
        this.clearChecked();
        if (this.isActiveView()) {
            this.render();
        }
        if (failed) {
            this.dash.showNotification(
                this.t('dashboard.inboxMarkAllReadPartial', 'Marked read, {count} failed', { count: failed }),
                'info',
                { duration: 3000 }
            );
        }
    }

    async bulkSnooze(items, until) {
        const targets = (items || []).filter(Boolean);
        if (!targets.length || !until) return;
        this._trackAction('bulk-snooze', { size: this._countBucket(targets.length) });
        // Reported for the same reason bulkMarkRead reports: discarding the
        // results meant a selection that failed to save said nothing at all —
        // the ticks cleared and the rows simply stayed awake.
        const { failed } = await this.batchInboxSafe('snooze', targets.map((item) => item.id),
            { snoozedUntil: Number(until) });
        this.clearChecked();
        if (this.isActiveView()) {
            this.render();
        } else {
            await this.refreshBadge();
        }
        if (failed) {
            this.dash.showNotification(
                this.t('dashboard.inboxSnoozePartial', 'Snoozed, {count} failed', { count: failed }),
                'info',
                { duration: 3000 }
            );
        }
    }

    /**
     * Delete every ticked row. Confirmed first; snapshots allow one Undo to restore
     * the whole batch, matching Clear read.
     */
    async bulkDelete() {
        const targets = this.checkedItems();
        if (!targets.length) return;
        const message = this.t(
            'dashboard.inboxSelectionDeleteConfirm',
            'Delete {count} selected items?',
            { count: targets.length }
        );
        const ok = await this.confirmBulkDelete(message);
        if (!ok) return;
        this._trackAction('bulk-delete', { size: this._countBucket(targets.length) });
        const d = this.dash;
        const copies = targets.map((item) => JSON.parse(JSON.stringify(item)));
        const { done } = await this.batchInboxSafe('delete', targets.map((item) => item.id));
        // Only the items that really went are snapshotted: undoing a partial
        // batch used to re-PUT the survivors too, restoring items that were
        // never deleted.
        const went = new Set(done);
        const snapshots = copies.filter((item) => went.has(item.id));
        const removed = snapshots.length;
        const failed = targets.length - removed;
        this.clearChecked();
        if (this.isActiveView()) {
            this.render();
        } else {
            await this.refreshBadge();
        }
        if (!removed) {
            d.showNotification(this.t('dashboard.inboxDeleteFailed', 'Could not delete'), 'error');
            return;
        }
        if (failed) {
            // Named rather than folded into the success count: the ticks are
            // already cleared, so a silent partial leaves no way to tell which
            // rows still need dealing with.
            d.showNotification(
                this.t('dashboard.inboxSelectionDeletePartial', '{count} could not be deleted', { count: failed }),
                'info',
                { duration: 4000 }
            );
        }
        d.showNotification(
            this.t('dashboard.inboxSelectionDeleteDone', 'Removed {count} selected items', { count: removed }),
            'success',
            {
                duration: 8000,
                undoCallback: async () => {
                    const restores = await Promise.allSettled(snapshots.map((snap) => this.restoreItem(snap)));
                    const back = restores.filter((r) => r.status === 'fulfilled' && r.value).length;
                    // A full inbox is the one failure worth naming: it explains
                    // why undo did nothing and what to do about it, where the
                    // generic message leaves the user guessing.
                    const full = restores.some((r) => r.status === 'rejected' && r.reason?.atCapacity);
                    if (this.isActiveView()) {
                        await this.loadAndRender();
                    } else {
                        await this.refreshBadge();
                    }
                    let message = this.t('dashboard.inboxUndoFailed', 'Could not restore');
                    if (back) {
                        message = this.t('dashboard.inboxSelectionDeleteRestored', 'Restored {count} links', { count: back });
                    } else if (full) {
                        message = this.t('dashboard.inboxUndoFullInbox', 'Inbox is full — could not restore');
                    }
                    d.showNotification(message, back ? 'success' : 'error', { duration: 3000 });
                },
            }
        );
    }

    confirmBulkDelete(message) {
        if (typeof window.AppModal?.show !== 'function') {
            return Promise.resolve(window.confirm(message));
        }
        return new Promise((resolve) => {
            window.AppModal.show({
                title: this.t('dashboard.inboxDelete', 'Delete'),
                message,
                confirmText: this.t('dashboard.inboxDelete', 'Delete'),
                confirmClass: 'modal-button--danger',
                onConfirm: () => resolve(true),
                onCancel: () => resolve(false),
                onHide: () => resolve(false),
            });
        });
    }

    /* ── View state: URL and persistence ───────────────────────────────── */

    static FILTERS = new Set(['all', 'unread', 'snoozed', 'noted', 'suggested']);
    static SORTS = new Set(['newest', 'oldest', 'title', 'domain']);
    static STATE_KEY = 'nextdash:inbox-view-state';

    /** Lowercase filter label for breadcrumbs. */
    filterLabel(filter = this.filter) {
        const labels = {
            all: this.t('dashboard.inboxFilterAll', 'All'),
            unread: this.t('dashboard.inboxFilterUnread', 'Unread'),
            snoozed: this.t('dashboard.inboxFilterSnoozed', 'Snoozed'),
            noted: this.t('dashboard.inboxFilterNoted', 'With note'),
            suggested: this.t('dashboard.inboxFilterSuggested', 'With a tag suggestion'),
        };
        return labels[filter] || String(filter || '');
    }

    /* ── Explaining the view ───────────────────────────────────────────── */

    /**
     * One sentence saying what the active filter selects.
     *
     * The inbox pills read more plainly than health's did — nobody has to be told
     * what "Unread" means — so these notes carry the part the label cannot: what
     * happens to a row afterwards, and why the list is ordered the way it is. A
     * note that only restated its pill would be the noise it looks like.
     */
    filterExplanation(filter = this.filter) {
        const notes = {
            unread: this.t('dashboard.inboxNoteUnread', 'Links you have not opened or kept yet. Opening one marks it read; keeping it with r marks it read without opening.'),
            snoozed: this.t('dashboard.inboxNoteSnoozed', 'Set aside until a time you picked, soonest first. These are hidden from the other filters until they wake, and Wake now brings one back early.'),
            noted: this.t('dashboard.inboxNoteNoted', 'Links you left a note on — the reason you saved it, for when the title alone no longer says.'),
            suggested: this.t('dashboard.inboxNoteSuggested', 'Links with a tag on offer. Click the dashed chip to add the tag, or × to turn it down.'),
            /*
             * No note for All, as in Health: it cost a line above every row
             * to describe the list the reader is already looking at, and put
             * the inbox's first row lower than Health's.
             */
        };
        return notes[filter] || '';
    }

    /** The explanation line under the toolbar. */
    renderFilterNote() {
        const text = this.filterExplanation();
        if (!text) return null;
        const note = document.createElement('p');
        // Shared class styles it; the view-specific one stays as this view's hook.
        note.className = 'view-filter-note inbox-filter-note';
        note.textContent = text;
        return note;
    }

    /**
     * "How this works", behind the ℹ in the toolbar.
     *
     * Covers what the inbox is for and what each action does to a row, rather
     * than which key presses it — the legend under the list already owns the
     * keyboard. Paste routing is described in terms of the setting that decides
     * it rather than repeating the setting's own wording, which lives in config.
     */
    showInboxExplainer() {
        if (typeof window.AppModal?.show !== 'function') return;
        window.nextdashTrack?.('inbox:explainer');

        const esc = (v) => this.escape(v);
        const section = (title, body) => `<div class="view-explain-row inbox-explain-row">
            <h4>${esc(title)}</h4><p>${esc(body)}</p>
        </div>`;

        const html = `<div class="inbox-explain">
            ${section(
                this.t('dashboard.inboxExplainWhatTitle', 'What the inbox is for'),
                this.t('dashboard.inboxExplainWhat', 'A holding area for links worth keeping before you know where they belong. Paste a URL onto the dashboard and it lands here, becomes a bookmark, or asks you which — whichever you chose under Behavior. The browser extension can save here too, and a URL already in the inbox is turned away rather than duplicated.')
            )}
            ${section(
                this.t('dashboard.inboxExplainReadTitle', 'Read and unread'),
                this.t('dashboard.inboxExplainRead', 'A new link stays unread until you open it or keep it with r. Read links stay in the list — being read is not a reason to remove something — and Clear read deletes them in one go when you are done with them. The tab badge counts only what is unread and awake.')
            )}
            ${section(
                this.t('dashboard.inboxExplainSnoozeTitle', 'Snoozing'),
                this.t('dashboard.inboxExplainSnooze', 'Snoozing hides a link until a time you pick, so the list stays down to what you can act on now. Sleeping links are left out of every count and filter except Snoozed, and reappear on their own once the time passes.')
            )}
            ${section(
                this.t('dashboard.inboxExplainPromoteTitle', 'Promoting to a bookmark'),
                this.t('dashboard.inboxExplainPromote', 'Promote turns a link into a real bookmark, opening the full form with the page and category left for you to choose. The inbox entry goes once the bookmark is saved, so nothing ends up filed in two places.')
            )}
            ${section(
                this.t('dashboard.inboxExplainTriageTitle', 'Working through the backlog'),
                this.t('dashboard.inboxExplainTriage', 'Triage walks the list one link at a time without the mouse. Sorting oldest first is the other way through it: an inbox is cleared from the bottom, where the links you have been avoiding are. Filter, sort and search all appear in the address bar, so any view can be bookmarked or shared.')
            )}
        </div>`;

        window.AppModal.show({
            title: this.t('dashboard.inboxExplainTitle', 'How the inbox works'),
            htmlMessage: html,
            confirmText: this.t('dashboard.inboxExplainClose', 'Got it'),
            // Informational only: a Cancel button would suggest the explanation
            // could be declined.
            showCancel: false,
            modalClass: 'view-explain-modal inbox-explain-modal',
            // One column of prose: 34rem keeps lines inside the range the eye
            // tracks comfortably, matching the health explainer.
            modalMaxWidth: 'min(34rem, calc(100vw - 2.5rem))',
        });
    }

    /** Breadcrumb trail for the panel head — `inbox › filter` or `inbox › domain`. */
    headerBreadcrumb() {
        const root = this.t('dashboard.inboxPageTitle', 'Inbox').toLowerCase();
        const domain = String(this.domainFilter || '').trim();
        if (domain) {
            return `${root} › ${domain.toLowerCase()}`;
        }
        if (this.filter === 'all') {
            return root;
        }
        const label = this.filterLabel().toLowerCase();
        return label ? `${root} › ${label}` : root;
    }

    /**
     * The same trail without its root, for the collapsed shell header.
     *
     * headerBreadcrumb() still prefixes "inbox" because the browser tab title
     * is built from it (dashboard-page-nav.js:120) and a tab reading just
     * "Unread" says nothing. In the header the crumb sits beside a .lvs-title
     * that already says Inbox, so the prefix read "Inbox inbox". Default state
     * is empty: nothing to say rather than the title twice.
     */
    shellBreadcrumb() {
        const domain = String(this.domainFilter || '').trim();
        if (domain) return domain.toLowerCase();
        if (this.filter === 'all') return '';
        return this.filterLabel().toLowerCase();
    }

    /**
     * Restore filter and sort, URL first and stored state second.
     *
     * A link someone shared has to win over what this browser last did, or the
     * link does not describe what the recipient sees. Search is deliberately not
     * persisted — a stored query would silently hide most of the inbox on the
     * next visit, with only a small input to explain why.
     */
    restoreViewState() {
        let fromUrl = false;
        try {
            const params = new URL(window.location.href).searchParams;
            const filter = (params.get('ib_filter') || '').toLowerCase();
            if (DashboardInbox.FILTERS.has(filter)) {
                this.filter = filter;
                fromUrl = true;
            }
            const sort = (params.get('ib_sort') || '').toLowerCase();
            if (DashboardInbox.SORTS.has(sort)) {
                this.sort = sort;
                this.sortDir = params.get('ib_dir') === 'desc' ? 'desc' : 'asc';
                fromUrl = true;
            }
            const query = params.get('ib_q');
            if (typeof query === 'string' && query.trim() !== '') {
                this.searchQuery = query.trim();
                fromUrl = true;
            }
            const domain = (params.get('ib_domain') || '').trim().toLowerCase();
            if (domain) {
                this.domainFilter = domain;
                fromUrl = true;
            }
            const tag = (params.get('ib_tag') || '').trim().toLowerCase();
            if (tag) {
                this.tagFilter = tag;
                fromUrl = true;
            }
            const itemId = (params.get('ib_id') || '').trim();
            if (itemId) {
                this.focusItemId = itemId;
                fromUrl = true;
            }
        } catch { /* a malformed URL just means no deep link */ }

        if (fromUrl) return;

        // Config → Inbox can fix the filter and the order the view opens on;
        // 'last' is what this browser did the time before.
        const s = this.dash.settings || {};
        const fixedFilter = DashboardInbox.FILTERS.has(s.inboxViewFilter) ? s.inboxViewFilter : null;
        const fixedSort = DashboardInbox.SORTS.has(s.inboxViewSort) ? s.inboxViewSort : null;
        if (fixedFilter) this.filter = fixedFilter;
        if (fixedSort) this.sort = fixedSort;
        try {
            const stored = JSON.parse(localStorage.getItem(DashboardInbox.STATE_KEY) || '{}');
            if (!fixedFilter && DashboardInbox.FILTERS.has(stored.filter)) this.filter = stored.filter;
            if (!fixedSort && DashboardInbox.SORTS.has(stored.sort)) {
                this.sort = stored.sort;
                this.sortDir = stored.sortDir === 'desc' ? 'desc' : 'asc';
            }
            // A stored site can name a host that has since left the inbox;
            // pruneDomainFilter() drops it on the next render rather than
            // filtering the feed down to nothing.
            const domain = String(stored.domain || '').trim().toLowerCase();
            if (domain) this.domainFilter = domain;
        } catch { /* unreadable storage falls back to the defaults */ }
    }

    /**
     * Remember filter, sort and site for the next visit. Best-effort by design.
     *
     * The site filter is stored for the same reason the other two are: it is an
     * explicit choice made in a visible control that keeps saying what it is doing.
     * Search is still left out — a stored query hides most of the inbox behind a
     * small input that is easy to miss.
     */
    persistViewState() {
        try {
            localStorage.setItem(
                DashboardInbox.STATE_KEY,
                JSON.stringify({ filter: this.filter, sort: this.sort, sortDir: this.sortDir, domain: this.domainFilter || '' })
            );
        } catch { /* private mode / full quota: the view still works */ }
    }

    /**
     * Keep the address bar describing the current view so it can be copied and
     * shared. replaceState, not pushState: a filter click is not a navigation
     * step, and Back should leave the inbox rather than walk its filter history.
     */
    syncUrlState() {
        if (!this.isActiveView()) return;
        try {
            const url = new URL(window.location.href);
            const params = url.searchParams;
            const setOrDelete = (key, value, isDefault) => {
                if (value && !isDefault) params.set(key, value);
                else params.delete(key);
            };
            setOrDelete('ib_filter', this.filter, this.filter === 'all');
            setOrDelete('ib_sort', this.sort, this.sort === 'newest');
            setOrDelete('ib_dir', this.sortDir, this.sortDir !== 'desc');
            // In the public demo what a visitor types stays out of the address:
            // the replay recorder reads it, and it is theirs, not the demo's.
            const keepTyped = !window.DemoLock?.on;
            setOrDelete('ib_q', String(this.searchQuery || '').trim(), !keepTyped || !String(this.searchQuery || '').trim());
            setOrDelete('ib_domain', String(this.domainFilter || '').trim(), !keepTyped || !String(this.domainFilter || '').trim());
            setOrDelete('ib_tag', String(this.tagFilter || '').trim(), !keepTyped || !String(this.tagFilter || '').trim());
            setOrDelete('ib_id', String(this.focusItemId || '').trim(), !String(this.focusItemId || '').trim());
            const query = params.toString();
            history.replaceState(history.state, '', `${url.pathname}${query ? `?${query}` : ''}#inbox`);
        } catch { /* history is unavailable in some embedded contexts */ }
    }

    /** A shareable dashboard URL that opens this row in the inbox view. */
    buildItemShareUrl(itemOrId) {
        const item = typeof itemOrId === 'object' && itemOrId
            ? itemOrId
            : (this.items || []).find((entry) => entry.id === itemOrId);
        const id = String(item?.id || itemOrId || '').trim();
        if (!id) {
            return '';
        }
        const url = new URL(`${window.location.origin}${window.location.pathname}`);
        url.hash = 'inbox';
        url.searchParams.set('ib_id', id);
        if (this.filter !== 'all') {
            url.searchParams.set('ib_filter', this.filter);
        }
        if (this.sort !== 'newest') {
            url.searchParams.set('ib_sort', this.sort);
        }
        if (this.sortDir === 'desc') {
            url.searchParams.set('ib_dir', 'desc');
        }
        const query = String(this.searchQuery || '').trim();
        if (query) {
            url.searchParams.set('ib_q', query);
        }
        const domain = String(this.domainFilter || '').trim();
        if (domain) {
            url.searchParams.set('ib_domain', domain);
        }
        const tag = String(this.tagFilter || '').trim();
        if (tag) {
            url.searchParams.set('ib_tag', tag);
        }
        return url.toString();
    }

    /**
     * Report an inbox triage action. Tracked at the user-action layer rather than in
     * markRead()/patchSnooze(), so a bulk run fires one event with a size bucket
     * instead of one per item.
     */
    _trackAction(action, extra) {
        window.nextdashTrack?.('inbox:' + action, extra);
    }

    /** Bucket a count so bulk sizes stay low-cardinality. */
    _countBucket(n) {
        const count = Number(n) || 0;
        if (count <= 1) return '1';
        if (count <= 5) return '2-5';
        if (count <= 20) return '6-20';
        return '20+';
    }

    isActiveView() {
        return this.dash.activeView === DashboardInbox.VIEW;
    }

    t(key, fallback, params) {
        const d = this.dash;
        if (params && typeof d.formatDashboardLabel === 'function') {
            // formatDashboardLabel prepends 'dashboard.' itself, so hand it the bare
            // tail — passing the full key double-prefixes it and the lookup misses.
            const bare = String(key).startsWith('dashboard.') ? String(key).slice('dashboard.'.length) : key;
            const text = d.formatDashboardLabel(bare, params, fallback);
            if (text && text !== bare && text !== key) {
                return text;
            }
            // No translation: interpolate the fallback here rather than surface a raw
            // `{count}`.
            return Object.entries(params).reduce(
                (acc, [name, value]) => acc.replaceAll(`{${name}}`, String(value)),
                String(fallback || '')
            );
        }
        const raw = d.language?.t?.(key);
        return raw && raw !== key ? raw : fallback;
    }

    escape(text) {
        return this.dash.escapeHtml ? this.dash.escapeHtml(text) : String(text || '');
    }

    formatUrlDisplay(url) {
        return window.DashboardInboxLoader.formatUrlDisplay(url);
    }

    unreadCount() {
        // A snoozed link is deliberately out of sight, so it must not drive the
        // unread badge — it would nag for something the user chose to defer.
        // The examples of a new install do not count either (isStarterLink).
        return this.activeItems().filter((item) => !item.readAt
            && !window.DashboardInboxLoader?.isStarterLink?.(item)).length;
    }

    /**
     * The items the "all" filter would show: everything awake.
     *
     * Snoozing is a promise that a link is out of the way until its wake time, and
     * every visible number has to keep that promise or they contradict each other.
     * This is the one definition of "in the inbox right now" that the tiles, the
     * header badge and the feed all count from.
     */
    activeItems() {
        return (this.items || []).filter((item) => !this.isSnoozed(item));
    }

    /**
     * How many rows a filter pill or tile would actually show.
     *
     * The tiles double as filters, so a tile reading 12 that opens a list of 9 is
     * the tile lying about where it leads. Deliberately ignores the search box and
     * the site select: those narrow the list the counts describe, and folding them
     * in would leave every tile reading 0 or 1 mid-search with no way to see what
     * is being hidden. Health counts its pills the same way.
     */
    filterCount(filter) {
        // Through the same site, tag and search narrowing the list itself goes
        // through, so a pill never promises rows the view will not show: with a
        // search on it used to read "All 12" above a single matching row.
        const narrow = (list) => this.narrowItems(list).length;
        if (filter === 'snoozed') {
            return narrow((this.items || []).filter((item) => this.isSnoozed(item)));
        }
        const active = this.activeItems();
        if (filter === 'unread') {
            return narrow(active.filter((item) => !item.readAt));
        }
        if (filter === 'noted') {
            return narrow(active.filter((item) => String(item.note || '').trim()));
        }
        if (filter === 'suggested') {
            return narrow(active.filter((item) => this.rowOffer(item)));
        }
        return narrow(active);
    }

    /**
     * Server-side preview enrichment runs just after an item is added. An item with
     * neither a preview title nor image that was added in the last ~45s is treated as
     * still enriching — long enough to cover a slow fetch, short enough that a link
     * that genuinely has no preview does not pulse forever.
     */
    isPreviewPending(item) {
        if (item.previewImage || item.previewTitle) {
            return false;
        }
        const added = Number(item.addedAt || 0);
        if (!added) {
            return false;
        }
        return Date.now() - added < 45000;
    }

    /**
     * If any visible item is still enriching, poll once after a short delay so the
     * preview appears without the user reloading. Self-cancelling: it only reschedules
     * while something is pending and the view is still open.
     */
    schedulePreviewRefresh() {
        if (this._previewRefreshTimer) {
            return;
        }
        const pending = (this.items || []).some((item) => this.isPreviewPending(item));
        if (!pending || !this.isActiveView()) {
            return;
        }
        this._previewRefreshTimer = setTimeout(async () => {
            this._previewRefreshTimer = null;
            if (!this.isActiveView()) {
                return;
            }
            try {
                await this.fetchItems();
            } catch {
                return;
            }
            this.render();
        }, 4000);
    }

    /**
     * Re-render exactly when the soonest snoozed item is due to wake, so a deferred
     * link resurfaces on its own without a reload. One timer for the nearest wake;
     * re-armed on every render.
     */
    scheduleWakeRefresh() {
        if (this._wakeTimer) {
            clearTimeout(this._wakeTimer);
            this._wakeTimer = null;
        }
        if (!this.isActiveView()) {
            return;
        }
        const now = Date.now();
        const nextWake = (this.items || [])
            .map((item) => Number(item.snoozedUntil || 0))
            .filter((ts) => ts > now)
            .sort((a, b) => a - b)[0];
        if (!nextWake) {
            return;
        }
        // Cap the delay so a far-future snooze does not overflow the timer; it will
        // be re-scheduled on the next render long before then.
        const delay = Math.min(nextWake - now + 250, 6 * 3600000);
        this._wakeTimer = setTimeout(() => {
            this._wakeTimer = null;
            if (this.isActiveView()) {
                this.render();
                this.dash.pageNav?.updateInboxTabBadge?.();
            }
        }, delay);
    }

    /*
     * Every write to /api/inbox goes through here, so a list fetch can tell
     * that one happened while it was on the wire. Counted on the way out and
     * on the way back: the write may reach the server before or after the read.
     */
    async _inboxWrite(url, init) {
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        this._mutationSeq = (this._mutationSeq || 0) + 1;
        try {
            return await fetcher(url, init);
        } finally {
            this._mutationSeq += 1;
        }
    }

    /**
     * Remember a read or unread this tab just wrote, stamped with the write
     * counter as it stood once the write came back.
     *
     * A list read sent before that moment may not have seen the write, so
     * fetchItems lays the local state over it. One sent after has, and from
     * then on the server is the truth -- including a read or unread made on
     * another device later. The overrides used to have no end: marked unread
     * here and read on the phone, the link stayed unread in this tab until a
     * reload, and the other way round.
     */
    _rememberReadState(ids, read) {
        if (!this._localRead) this._localRead = new Map();
        if (!this._deliberateUnread) this._deliberateUnread = new Map();
        const seq = this._mutationSeq || 0;
        const at = Date.now();
        ids.forEach((id) => {
            if (read) {
                this._deliberateUnread.delete(id);
                this._localRead.set(id, { seq, at });
            } else {
                this._localRead.delete(id);
                this._deliberateUnread.set(id, seq);
            }
        });
    }

    async fetchItems() {
        if (this._fetchPromise) {
            return this._fetchPromise;
        }
        this._fetchPromise = (async () => {
            try {
                const readList = async () => {
                    const res = await fetch('/api/inbox');
                    if (!res.ok) {
                        throw new Error(`inbox HTTP ${res.status}`);
                    }
                    return res.json();
                };
                // A snapshot taken before a delete, snooze or note that landed
                // while it was on the wire put the deleted row back (and a
                // second delete then 404'd). Read again once when that happened.
                let seqAtStart = this._mutationSeq || 0;
                let data = await readList();
                if ((this._mutationSeq || 0) !== seqAtStart) {
                    seqAtStart = this._mutationSeq || 0;
                    data = await readList();
                }
                this.items = Array.isArray(data.items) ? data.items : [];
                this._loadFailed = false;
                this.items.forEach((item) => {
                    // A read or unread this tab wrote outranks a snapshot that
                    // left before the write came back; a later one has seen it,
                    // and the override is spent. See _rememberReadState.
                    const unreadSeq = this._deliberateUnread?.get(item.id);
                    if (unreadSeq !== undefined) {
                        if (seqAtStart >= unreadSeq) {
                            this._deliberateUnread.delete(item.id);
                        } else {
                            item.readAt = 0;
                            return;
                        }
                    }
                    const local = this._localRead?.get(item.id);
                    if (local) {
                        if (seqAtStart >= local.seq) {
                            this._localRead.delete(item.id);
                        } else if (!item.readAt) {
                            item.readAt = local.at;
                        }
                    }
                });
                this._itemsLoaded = true;
                delete this.dash._widgetInbox;
                window.TagSuggestLive?.autoSearch?.(this.dash);
                return this.items;
            } finally {
                this._fetchPromise = null;
            }
        })();
        return this._fetchPromise;
    }

    async loadItems() {
        if (!this.isEnabled()) {
            this.items = [];
            return [];
        }
        try {
            const before = JSON.stringify(this.items || []);
            const items = await this.fetchItems();
            // A read in the background reached the list but not the screen:
            // the open view kept drawing what it had until something else
            // re-rendered it. Redrawn only when the list really changed, since
            // most callers render right after anyway.
            if (this.isActiveView() && JSON.stringify(this.items || []) !== before) this.render();
            return items;
        } catch {
            // One failed refresh keeps the list it had. Emptied while
            // _itemsLoaded stayed true, the view showed "No links yet" and
            // every delete or keep after it reported a failure.
            if (!this._itemsLoaded) this.items = [];
            return this.items || [];
        }
    }

    async refreshBadge() {
        await this.loadItems();
        this.dash.pageNav?.updateInboxTabBadge?.();
    }

    async addFromUrl(url, options = {}) {
        const d = this.dash;
        // A pasted "github.com/x" has no scheme, which the server refuses;
        // the bookmark form adds one, and so does this now.
        const raw = String(url || '').trim();
        const trimmed = (raw && window.BookmarkUrlUtils?.ensureHttpUrl?.(raw)) || raw;
        if (!trimmed) {
            return null;
        }
        try {
            const res = await this._inboxWrite('/api/inbox', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    url: trimmed,
                    source: options.source || 'paste',
                    // The endpoint takes these too, and options was already
                    // threaded through for `source` — a caller that knows the
                    // page title or wants the link tagged had no way to say so.
                    // Omitted rather than sent empty so the server's own
                    // fallbacks (title from the domain) still apply.
                    ...(options.title ? { title: String(options.title).trim() } : {}),
                    ...(options.note ? { note: String(options.note).trim() } : {}),
                    ...(Array.isArray(options.tags) && options.tags.length
                        ? { tags: options.tags }
                        : {}),
                }),
            });
            if (res.status === 409) {
                const body = await res.json().catch(() => ({}));
                // quiet: a caller adding several links reports once, itself.
                if (options.quiet) return body?.item || null;
                const msg = this.t('dashboard.inboxDuplicate', 'Already in Inbox');
                d.showNotification(msg, 'info', { duration: 3500 });
                if (body?.item?.id) {
                    if (!this.isActiveView()) {
                        await this.openInboxView();
                    }
                    // Saved from elsewhere: this list may not have it yet.
                    await this.refreshBadge();
                    this.focusItem(body.item.id);
                } else {
                    await this.refreshBadge();
                }
                return body?.item || null;
            }
            if (!res.ok) {
                throw new Error(`inbox add HTTP ${res.status}`);
            }
            const body = await res.json();
            const item = body?.item || null;
            await this.refreshBadge();
            if (options.quiet) return item;
            const toastMsg = this.t('dashboard.inboxAddedToast', 'Added to Inbox');
            d.showNotification(toastMsg, 'success', { duration: 3000 });
            // Adding at the cap pushes the oldest links out. That used to happen
            // in silence — saved items simply stopped existing — so it is named
            // at the moment it is caused, where the user can still act on it.
            const evicted = Number(body?.evicted) || 0;
            if (evicted > 0) {
                d.showNotification(
                    evicted === 1
                        ? this.t('dashboard.inboxEvictedOne', 'Inbox is full — the oldest link was removed')
                        : this.t('dashboard.inboxEvictedCount', 'Inbox is full — the {count} oldest links were removed', { count: evicted }),
                    'info',
                    { duration: 6000 }
                );
            }
            if (this.isActiveView()) {
                await this.loadAndRender();
            }
            return item;
        } catch (error) {
            console.error('Inbox add failed:', error);
            if (options.quiet) return null;
            d.showNotification(
                this.t('dashboard.inboxAddFailed', 'Could not save to Inbox'),
                'error'
            );
            return null;
        }
    }

    async deleteItem(id, options = {}) {
        // reason=promote lets the server attribute the delete as a conversion
        // (vs. a plain discard) in the durable inbox stats aggregate.
        const reasonParam = options.reason === 'promote' ? '&reason=promote' : '';
        const res = await this._inboxWrite(`/api/inbox?id=${encodeURIComponent(id)}${reasonParam}`, { method: 'DELETE' });
        // 404: deleted on another device already, which is what was asked for.
        if (!res.ok && res.status !== 404) {
            throw new Error(`inbox delete HTTP ${res.status}`);
        }
        this.items = this.items.filter((item) => item.id !== id);
        this.checkedIds?.delete(id);
        this.dash.pageNav?.updateInboxTabBadge?.();
    }

    /**
     * One action over many items, in one request (BatchInbox in Go). Every
     * bulk path used to send a request per item, and each one rewrote the
     * whole inbox file. Local state is updated here for the ids the server
     * found; the rest come back as `missing`, which for a delete is as good.
     */
    async batchInbox(op, ids, extra = {}) {
        const res = await this._inboxWrite('/api/inbox/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ op, ids, ...extra }),
        });
        if (!res.ok) throw new Error(`inbox batch HTTP ${res.status}`);
        const body = await res.json().catch(() => ({}));
        const missing = new Set(Array.isArray(body.missing) ? body.missing : []);
        // A link already gone needs no deleting: it leaves this list as well.
        const done = op === 'delete' ? [...ids] : ids.filter((id) => !missing.has(id));
        const doneSet = new Set(done);
        const now = Date.now();
        if (op === 'delete') {
            this.items = this.items.filter((item) => !doneSet.has(item.id));
        } else {
            this.items.forEach((item) => {
                if (!doneSet.has(item.id)) return;
                if (op === 'read') {
                    if (!item.readAt) item.readAt = now;
                } else if (op === 'unread') {
                    item.readAt = 0;
                } else if (op === 'snooze') {
                    item.snoozedUntil = Number(extra.snoozedUntil) > now ? Number(extra.snoozedUntil) : 0;
                } else if (op === 'tag') {
                    const drop = new Set((extra.removeTags || []).map((tag) => String(tag).toLowerCase()));
                    const next = (Array.isArray(item.tags) ? item.tags : [])
                        .filter((tag) => !drop.has(String(tag).toLowerCase()));
                    (extra.addTags || []).forEach((tag) => {
                        const clean = String(tag).trim().toLowerCase();
                        if (clean && !next.includes(clean)) next.push(clean);
                    });
                    item.tags = next;
                }
            });
        }
        if (op === 'read' || op === 'unread') this._rememberReadState(done, op === 'read');
        this.dash.pageNav?.updateInboxTabBadge?.();
        return { done, failed: ids.length - done.length };
    }

    /** batchInbox that reports a failed request as every id failing. */
    async batchInboxSafe(op, ids, extra) {
        try {
            return await this.batchInbox(op, ids, extra);
        } catch {
            return { done: [], failed: ids.length };
        }
    }

    async restoreItem(snapshot) {
        if (!snapshot?.id || !snapshot?.url) {
            return null;
        }
        const res = await this._inboxWrite('/api/inbox', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ item: snapshot }),
        });
        if (res.status === 409) {
            // The inbox filled up while the undo toast was on screen, so there
            // is no room to put the item back. Flagged rather than thrown as a
            // generic failure: the caller has to tell the user why undo did
            // nothing, and "inbox is full" is actionable where "could not
            // restore" is not.
            const err = new Error('inbox at capacity');
            err.atCapacity = true;
            throw err;
        }
        if (!res.ok) {
            throw new Error(`inbox restore HTTP ${res.status}`);
        }
        const body = await res.json();
        const item = body?.item || null;
        if (item) {
            const existing = this.items.findIndex((entry) => entry.id === item.id);
            if (existing >= 0) {
                this.items[existing] = item;
            } else {
                this.items.unshift(item);
            }
            this.dash.pageNav?.updateInboxTabBadge?.();
        }
        // Put back at the cap, an undo pushes the oldest link out. The server
        // says how many; unread, the dropped row stayed drawn and answered 404
        // when opened. Named, and the list read again once the caller is done.
        const evicted = Number(body?.evicted) || 0;
        if (evicted > 0) {
            this.dash.showNotification?.(
                evicted === 1
                    ? this.t('dashboard.inboxEvictedOne', 'Inbox is full — the oldest link was removed')
                    : this.t('dashboard.inboxEvictedCount', 'Inbox is full — the {count} oldest links were removed', { count: evicted }),
                'info',
                { duration: 6000 }
            );
            setTimeout(() => {
                if (this.isActiveView()) void this.loadAndRender({ refresh: true });
                else void this.refreshBadge();
            }, 0);
        }
        return item;
    }

    /**
     * The row the cursor should land on once `id` is gone: the one after it, or
     * the one before when it was last. Null when it was the only row.
     *
     * Read from the filtered order rather than the DOM so it is right even when
     * the caller renders later (or not at all).
     */
    neighbourItemId(id) {
        const visible = this.getFilteredItems();
        const index = visible.findIndex((item) => item.id === id);
        if (index < 0) {
            return this.selectedItemId;
        }
        const next = visible[index + 1] || visible[index - 1];
        return next ? next.id : null;
    }

    /** True when no action is in flight for id yet, and marks one as started. */
    claimPending(id) {
        this._pendingIds = this._pendingIds || new Set();
        if (this._pendingIds.has(id)) return false;
        this._pendingIds.add(id);
        return true;
    }

    releasePending(id) {
        this._pendingIds?.delete(id);
    }

    /**
     * Run fn for id unless an action on id is already in flight. For the
     * buttons and menus: a double-click deleted twice ("Could not delete"
     * after a delete that worked) or kept twice.
     */
    runClaimed(id, fn) {
        if (!this.claimPending(id)) return Promise.resolve(false);
        return Promise.resolve()
            .then(fn)
            .finally(() => this.releasePending(id));
    }

    async deleteItemWithUndo(id, options = {}) {
        const d = this.dash;
        const snapshot = this.items.find((item) => item.id === id);
        // reason=promote deletes are the tail of a promote, already counted there.
        if (snapshot && options.reason !== 'promote') {
            this._trackAction('delete');
        }
        if (!snapshot) {
            return false;
        }
        const copy = JSON.parse(JSON.stringify(snapshot));
        // Worked out before the delete, while the row is still in the list:
        // afterwards there is nothing to take a position from. Without this the
        // cursor was simply dropped, so a run of deletes meant delete, hunt for
        // your place, arrow back down — the main friction in keyboard triage.
        const selectedBefore = this.selectedItemId;
        const nextSelectedId = selectedBefore === id ? this.neighbourItemId(id) : selectedBefore;
        try {
            await this.deleteItem(id);
            // Moved on while the delete was running: the cursor stays there.
            if (this.selectedItemId === selectedBefore) this.selectedItemId = nextSelectedId;
            if (this.isActiveView() && !options.skipRender) {
                this.render();
            }
            if (!options.silent) {
                const msg = this.t('dashboard.inboxDeletedToast', 'Removed from Inbox');
                d.showNotification(msg, 'success', {
                    duration: 8000,
                    undoCallback: async () => {
                        try {
                            await this.restoreItem(copy);
                            if (this.isActiveView()) {
                                await this.loadAndRender();
                            } else {
                                await this.refreshBadge();
                            }
                            d.showNotification(
                                this.t('dashboard.inboxUndoRestored', 'Restored to Inbox'),
                                'success',
                                { duration: 3000 }
                            );
                        } catch (err) {
                            d.showNotification(
                                err?.atCapacity
                                    ? this.t('dashboard.inboxUndoFullInbox', 'Inbox is full — could not restore')
                                    : this.t('dashboard.inboxUndoFailed', 'Could not restore'),
                                'error'
                            );
                        }
                    },
                });
            }
            return true;
        } catch {
            if (!options.silent) {
                d.showNotification(this.t('dashboard.inboxDeleteFailed', 'Could not delete'), 'error');
            }
            return false;
        }
    }

    /**
     * Mark one item read on the server.
     *
     * Throws on failure, the same as patchSnooze and deleteItem. It used to
     * toast and return instead, which resolved — so every caller treated a
     * failed write as a success: the row greyed out, markAllRead's
     * partial-failure branch could never fire, and the user got an error toast
     * immediately followed by "Marked 1 read" about the same item. The row came
     * back unread on the next reload.
     *
     * Reporting is left to the caller for the same reason: a bulk run of twenty
     * failures should say so once, not stack twenty identical toasts.
     */
    async markRead(id) {
        const res = await this._inboxWrite('/api/inbox', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, readAt: Date.now() }),
        });
        if (!res.ok) {
            throw new Error(`inbox mark read HTTP ${res.status}`);
        }
        const item = this.items.find((entry) => entry.id === id);
        if (item) {
            item.readAt = Date.now();
        }
        this._rememberReadState([id], true);
        this.dash.pageNav?.updateInboxTabBadge?.();
    }

    /**
     * Put a link back to unread.
     *
     * The server has always accepted it — PatchInboxItem clamps a readAt of 0 or
     * less back to 0 — and no client route ever sent it. Unread is the whole
     * notion of "not dealt with yet" in the inbox, and it was the one state that
     * only went one way: snoozing, notes, tags and deletes are all reversible.
     * The only escape was Clear read, which removes the link.
     */
    async markUnread(id) {
        const res = await this._inboxWrite('/api/inbox', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, readAt: 0 }),
        });
        if (!res.ok) {
            throw new Error(`inbox mark unread HTTP ${res.status}`);
        }
        const item = this.items.find((entry) => entry.id === id);
        if (item) {
            item.readAt = 0;
        }
        // Remembered, because a list read already on the wire -- the poll
        // after a capture, an R refresh, the first load -- still carries the
        // old stamp, and the row silently flipped to read again.
        this._rememberReadState([id], false);
        this.dash.pageNav?.updateInboxTabBadge?.();
    }

    /** markUnread with the row repaint and the error toast the row paths need. */
    async markUnreadFromRow(item) {
        if (!item?.id || !item.readAt) return;
        this._trackAction('mark-unread');
        try {
            await this.markUnread(item.id);
            if (this.isActiveView()) {
                this.render();
            }
        } catch (_error) {
            this.dash.showNotification?.(
                this.t('dashboard.inboxMarkUnreadFailed', 'Could not mark it unread'),
                'error'
            );
        }
    }

    /**
     * markRead plus the single-item error toast, for the paths that act on one
     * row and have nobody else to report for them. Returns whether it landed,
     * so a caller only updates the row when the write actually happened.
     */
    async markReadReporting(id) {
        try {
            await this.markRead(id);
            return true;
        } catch {
            this.dash.showNotification?.(
                this.t('dashboard.inboxMarkReadFailed', 'Could not mark as read'),
                'error'
            );
            return false;
        }
    }

    applySettingsChange() {
        const d = this.dash;
        if (!this.isEnabled()) {
            if (d.activeView === DashboardInbox.VIEW) {
                d.pageNav?.restoreBookmarksViewForPage?.(d.currentPageId);
            }
            return;
        }
        d.pageNav?.updateInboxTabBadge?.();
    }

    /**
     * Make the address bar say #inbox. This is the moment the inbox's URL is
     * final, so it is also the moment worth remembering: a push here is what
     * lets Back leave the view. The filters that land later through
     * syncUrlState stay replaceState -- they are not places you navigated to.
     */
    restoreInboxHash() {
        const wanted = '#inbox';
        if (window.location.hash === wanted) return;
        const next = `${window.location.pathname}${window.location.search}${wanted}`;
        if (!window.DashboardHistory?.pushLocation?.(next)) {
            history.replaceState(history.state, '', next);
        }
    }

    restoreViewIfNeeded() {
        if (!this.isActiveView() || !this.isEnabled()) {
            return;
        }
        this.restoreInboxHash();
        this.dash.pageNav?.setActiveInboxTab?.();
        const container = document.getElementById('dashboard-layout');
        if (!container?.classList.contains('inbox-layout')) {
            void this.loadAndRender();
        }
    }

    /**
     * File a kept link where its neighbours are, if they agree on a place.
     *
     * @returns {Promise<boolean|'cleanup-failed'>} true when the link was filed
     *   and the inbox entry dealt with; 'cleanup-failed' when it was filed but
     *   the entry could not be removed; false when nothing agreed and the
     *   ordinary Keep must run instead.
     */
    async autoFileKept(item) {
        const d = this.dash;
        const found = window.DestinationSuggest?.forBookmark?.(d, { url: item?.url });
        if (!found) return false;
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            const res = await fetcher('/api/bookmarks/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    page: found.pageId,
                    bookmark: {
                        name: String(item.previewTitle || item.title || item.url).slice(0, 500),
                        url: item.url,
                        category: found.category || '',
                        note: item.note || '',
                        tags: Array.isArray(item.tags) ? item.tags : [],
                        icon: item.icon || '',
                        previewTitle: item.previewTitle || '',
                        previewDesc: item.previewDesc || '',
                        previewImage: item.previewImage || '',
                    },
                }),
            });
            if (res.status !== 409 && !res.ok) return false;
            if (res.ok) this.holdPageUntilRead(found.pageId);
            if (res.status === 409) {
                // Every 409 read as "filed there": a copy on another page, or a
                // shortcut clash, said "Filed on X" with nothing filed on X.
                const body = await res.json().catch(() => ({}));
                if (body?.samePage !== true) {
                    if (body?.error !== 'duplicate_url') return false;
                    const removed = await this.completePromote(item.id);
                    this.syncBadge();
                    if (removed) this.announceAlreadyFiled(item, body.conflict || {});
                    // Filed either way: false would send keepItem on to add a
                    // second copy to the kept page.
                    return removed ? true : 'cleanup-failed';
                }
            }
            const place = found.categoryLabel
                ? `${found.pageLabel} / ${found.categoryLabel}`
                : found.pageLabel;
            const removed = await this.completePromote(item.id);
            await d.data?.refreshAfterBookmarkMutation?.({ pageId: found.pageId, repaintActiveView: false });
            this.syncBadge();
            if (!removed) return 'cleanup-failed';
            d.showNotification(
                this.t('dashboard.inboxAutoFiled', `Filed on ${place}`, { place }),
                'success', { duration: 5000 });
            return true;
        } catch {
            return false;
        }
    }

    /**
     * The shipped catalogue and the words read from pages, once per tab,
     * shared with config's own panel. No online lookup: opening the view is
     * not a search the reader started.
     */
    ensureSuggestCatalogue() {
        const live = window.TagSuggestLive;
        // A quiet lookup (TagCatalogue.autoLookup) lands after the view is
        // drawn; the Tags column is redrawn when it does.
        if (!this._catalogueListening && window.TagCatalogue?.onChange) {
            this._catalogueListening = true;
            window.TagCatalogue.onChange(() => {
                live?.invalidate?.();
                const typing = document.activeElement?.matches?.('input, textarea, [contenteditable="true"]');
                if (this.isActiveView() && !typing) this.render();
            }, { wait: 250 });
        }
        if (this._catalogueAsked || !live?.ensureCatalogue) return;
        this._catalogueAsked = true;
        void Promise.all([live.ensureCatalogue(), live.storedKeywords?.()]).then(() => {
            live.invalidate?.();
            if (this.isActiveView()) this.render();
        }).catch(() => {});
    }

    async openInboxView() {
        const d = this.dash;
        if (!this.isEnabled()) {
            return false;
        }
        this.ensureSuggestCatalogue();
        if (d.activeView === DashboardInbox.VIEW) {
            return true;
        }
        // The loader's openInboxView awaits these too, but a paste of a link
        // already in the Inbox, and triage, open the view from here and skipped
        // it: the list painted as bare markup until another view fetched them.
        await window.ViewStyles?.ensureViewStyles?.();
        if ((d.isInlineEditActive() || d.docker?.hasUnsavedEdit?.()) && !(await d.confirmInlineEditBeforeNavigation())) {
            return false;
        }
        d._abortInlineEditForRender?.();
        d.keyboardNavigation?.clearSelection?.({ restoreFocus: false });
        this.clearKeyboardSelection();
        d.setActiveView(DashboardInbox.VIEW);
        window.nextdashTrack?.('view:inbox');
        d.pageNav?.setActiveInboxTab?.();
        d.pageNav?.updateDocumentTitle?.();
        d.pageNav?.markInboxTabDiscovered?.();
        // Before the first render, so the view is built in the requested shape
        // rather than rendering the default and then rearranging itself.
        this.restoreViewState();
        const hadList = this._itemsLoaded === true;
        await this.loadAndRender();
        // Left while it loaded: the address belongs to the view showing now.
        if (!this.isActiveView()) {
            this.reportCaptureOutcome();
            return false;
        }
        // The list from the badge's last read is drawn at once; a link added
        // since (the extension, another tab) comes in with this read, which
        // redraws only if the list changed (loadItems).
        if (hadList) void this.loadItems();
        this.restoreInboxHash();
        this.syncUrlState();
        // A link shared from the phone lands here through /share, which can only
        // answer with a redirect — so the outcome travels in the URL and is
        // reported once, on arrival.
        this.reportCaptureOutcome();
        return true;
    }

    /**
     * Say what happened to a shared link, then take the marker out of the URL.
     *
     * Removed after reporting so a reload — or a bookmark of this address — does
     * not claim a save that happened once, minutes ago.
     */
    reportCaptureOutcome() {
        let outcome = '';
        try {
            outcome = new URL(window.location.href).searchParams.get('captured') || '';
        } catch {
            return;
        }
        if (!outcome) return;

        const messages = {
            ok: [this.t('dashboard.inboxCapturedOk', 'Saved to your inbox'), 'success'],
            duplicate: [this.t('dashboard.inboxCapturedDuplicate', 'That link was already in your inbox'), 'info'],
            nourl: [this.t('dashboard.inboxCapturedNoUrl', 'No web address was found in what was shared'), 'warning'],
            full: [this.t('dashboard.inboxCapturedFull', 'Your inbox is full — clear some links first'), 'warning'],
            denied: [this.t('dashboard.inboxCapturedDenied', 'This nextDash needs a capture token to accept shared links'), 'error'],
            error: [this.t('dashboard.inboxCapturedError', 'That link could not be saved'), 'error'],
        };
        const [message, tone] = messages[outcome] || messages.error;
        this.dash.showNotification?.(message, tone, { duration: 4000 });

        try {
            const url = new URL(window.location.href);
            url.searchParams.delete('captured');
            history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
        } catch {
            // A URL we cannot rewrite is not worth failing the view over.
        }
    }

    /**
     * The Tour button: the tour, whether or not it has been seen. Loaded on
     * demand, so a session that never asks for it never fetches it.
     */
    async openTour() {
        if (typeof window.InboxTutorial === 'undefined') {
            try {
                await window.LazyScript.loadScriptOnce('js/inbox-tutorial.js', 'inboxTutorialModule',
                    () => typeof window.InboxTutorial !== 'undefined');
            } catch {
                return;
            }
        }
        this._trackAction('tour');
        window.InboxTutorial?.open?.();
    }

    async leaveInboxView(pageId) {
        const d = this.dash;
        this._teardownLoadMoreObserver();
        this.onLeaveDrawer();
        this._destroyShell();
        this.clearKeyboardSelection();
        d.setActiveView('bookmarks');
        return d.loadPageBookmarks(pageId, { skipInlineEditConfirm: true });
    }

    closeInboxView() {
        const d = this.dash;
        if (d.activeView !== DashboardInbox.VIEW) {
            return false;
        }
        this._teardownLoadMoreObserver();
        this.onLeaveDrawer();
        this._destroyShell();
        this.clearKeyboardSelection();
        const restored = d.pageNav?.restoreBookmarksViewForPage?.(d.currentPageId) ?? false;
        if (restored) {
            d.keyboardNavigation?.scheduleUpdate?.();
        }
        return restored;
    }

    setupEscapeShortcut() {
        const d = this.dash;
        if (this._escapeHandler) {
            document.removeEventListener('keydown', this._escapeHandler, true);
        }
        this._escapeHandler = (e) => {
            if (e.key !== 'Escape') return;
            if (this.triage?.isOpen?.()) return;
            if (d.activeView !== DashboardInbox.VIEW) return;
            if (window.DashboardTagCloud?.modalOpen) return;
            if (d.isModalOpen()) return;
            /*
             * A menu layered over the view owns Escape while it is up.
             *
             * This handler sits on document in the capture phase and is bound
             * when the view opens -- before any menu exists -- so it saw the key
             * first and stopped it dead. The row's context menu never got its
             * own Escape and stayed on screen, and the next right-click was then
             * read as the click that dismisses it rather than one that opens it:
             * the menu went away and no new one arrived.
             *
             * This used to name the menus it knew about, which meant the snooze
             * picker -- added later, on nobody's list -- had the same bug: one
             * press closed the picker and left the inbox as well. The question
             * is now "is anything on top of me", and each menu answers for
             * itself in shared/escape-owner.js.
             */
            if (window.EscapeOwner?.current?.()) return;
            if (d.searchComponent?.isActive()) return;
            if (d.isInlineEditActive()) return;
            const tag = document.activeElement?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) {
                return;
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            // The side panel is the innermost thing on the queue.
            if (this._drawer?.isOpen()) {
                this.closeDrawer();
                return;
            }
            /*
             * One layer per press: the ticks first, then the view, back to
             * the dashboard page that was on screen.
             */
            if (this.checkedIds.size) {
                this.clearChecked();
                return;
            }
            this.closeInboxView();
        };
        document.addEventListener('keydown', this._escapeHandler, true);
    }

    bindPointerNavigation(container) {
        if (!container) {
            return;
        }
        if (this._pointerContainer === container && this._pointerHandler) {
            return;
        }
        if (this._pointerContainer && this._pointerHandler) {
            this._pointerContainer.removeEventListener('pointerover', this._pointerHandler, true);
        }
        this._pointerContainer = container;
        this._pointerHandler = (e) => {
            if (!this.isActiveView()) {
                return;
            }
            if (e.pointerType && e.pointerType !== 'mouse') {
                return;
            }
            const card = e.target.closest?.('.inbox-item');
            const id = card?.dataset?.inboxId;
            if (!id || id === this.selectedItemId) {
                return;
            }
            // Hover selects; only a click or the keyboard opens the second line.
            this._pointerSelecting = true;
            try {
                this.selectItemById(id);
            } finally {
                this._pointerSelecting = false;
            }
        };
        container.addEventListener('pointerover', this._pointerHandler, true);
    }

    unbindPointerNavigation() {
        if (this._pointerContainer && this._pointerHandler) {
            this._pointerContainer.removeEventListener('pointerover', this._pointerHandler, true);
        }
        this._pointerContainer = null;
        this._pointerHandler = null;
    }

    selectItemById(id) {
        const nextId = String(id || '').trim();
        if (!nextId) {
            return;
        }
        this.selectedItemId = nextId;
        this.applyKeyboardSelection();
    }

    handleKeyboardNavigation(e) {
        const d = this.dash;
        if (!this.isActiveView() || !this.isEnabled()) {
            return false;
        }
        if (this.triage?.isOpen?.()) {
            return false;
        }
        // A dialog over the inbox owns its keys. This handler runs in the
        // grid's capture phase, before the dialog's own: Enter opened the
        // drawer behind a confirm, d deleted the row it was asking about, and
        // Escape cleared the ticks while the bulk-delete dialog stayed open.
        if (d.isModalOpen?.()) {
            return false;
        }
        // An open snooze menu owns the arrow keys: this handler runs first and
        // would otherwise consume them to move the row cursor behind the menu,
        // leaving the menu's own navigation dead.
        if (this._snoozeMenu?.isConnected) {
            return false;
        }
        if (window.DashboardTagCloud?.modalOpen) {
            return false;
        }
        if (d.searchComponent?.isActive?.()) {
            return false;
        }
        if (d.isInlineEditActive?.()) {
            return false;
        }
        const typingTarget = e.target?.tagName === 'INPUT'
            || e.target?.tagName === 'TEXTAREA'
            || e.target?.isContentEditable;

        // Ctrl/Cmd+A ticks every visible row, the one chord this view claims —
        // and only while the feed has the cursor, so it keeps its browser
        // meaning everywhere else. Handled before the modifier guard below,
        // which nothing else gets past. Matches the health view.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
            && (e.key === 'a' || e.key === 'A') && !typingTarget) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.checkAllVisible();
            return true;
        }

        // The two chords of the dashboard's row menu: Ctrl/Cmd+Enter opens the link
        // in a new tab, Ctrl/Cmd+C copies its address. Only with the cursor on a
        // row and none of them in a text field or a button.
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !typingTarget
            && (e.key === 'Enter' || e.code === 'KeyC') && this.selectedItemId) {
            const row = this.items.find((entry) => entry.id === this.selectedItemId);
            if (row?.url && (e.key === 'Enter' || !String(window.getSelection?.() || '').length)) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.key === 'Enter') {
                    if (!e.repeat) window.open(row.url, '_blank', 'noopener,noreferrer');
                } else {
                    this.dash.searchComponent?.commandsComponent?._copyUrlToClipboard?.(row.url,
                        document.querySelector(`[data-inbox-id="${CSS.escape(String(row.id))}"]`));
                }
                return true;
            }
        }

        // Shift+H switches the key legend under the list, here as on the dashboard.
        if (e.shiftKey && e.code === 'KeyH' && !e.ctrlKey && !e.altKey && !e.metaKey && !typingTarget) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!e.repeat) void this.toggleKeyLegend();
            return true;
        }

        if (e.ctrlKey || e.altKey || e.metaKey) {
            return false;
        }

        const target = e.target;
        const tag = target?.tagName;
        const isInboxSearch = target?.classList?.contains('inbox-search-input');
        const listNavKeys = new Set(['ArrowDown', 'ArrowUp', 'Enter']);
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
            if (!isInboxSearch || !listNavKeys.has(e.key)) {
                return false;
            }
        }

        // A key pressed while focus sits on a row control (an action button)
        // belongs to that control — without this, a letter shortcut typed while
        // tabbed into the actions would also fire the row-level action.
        const onRowControl = Boolean(
            target?.closest?.('.inbox-item')
            && target?.matches?.('button, a, input, select')
        );

        // View-level keys, handled before the empty-list guard below: they are
        // about the view rather than a row, so they have to keep working when a
        // filter or search has left nothing on screen. Escape in particular was
        // unreachable exactly when it was needed — the bulk bar hides itself once
        // the ticked rows are filtered out, but the ticks are still set, and this
        // was the only way to clear them.
        // Escape drops the selection before it closes anything else: an
        // accidental tick should be cheap to undo.
        if (e.key === 'Escape' && this.checkedIds.size) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.clearChecked();
            return true;
        }
        // Refreshing the list is the header's button and the command palette;
        // Shift+R is not a view, so it is no key of this one.

        const cards = this.getVisibleItemCards();
        if (!cards.length) {
            // t starts triage over whatever the filter currently selects, so on
            // an empty list there is genuinely nothing to start — but the keys
            // above had to come first.
            return false;
        }

        // Shift+arrow extends the tick range as it moves, the keyboard twin of
        // Shift+click. Handled before the plain arrows below, which would
        // otherwise swallow it and just move the cursor.
        if (e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!this.checkAnchorId && this.selectedItemId) {
                this.checkAnchorId = this.selectedItemId;
                this.setChecked(this.selectedItemId, true);
            }
            // No wrap: at the first row, Shift+ArrowUp used to jump to the last
            // one and tick every row in between -- one keystroke turning a
            // single selection into the whole inbox, with Delete right there.
            const moved = this.moveKeyboardSelection(e.key === 'ArrowDown' ? 1 : -1, cards, { wrap: false });
            if (moved && this.selectedItemId) {
                this.extendCheckedTo(this.selectedItemId, true);
            }
            return true;
        }

        if (e.key === 'ArrowDown' || e.key === 'j') {
            if (e.key === 'j' && onRowControl) return false;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (isInboxSearch) {
                target.blur();
            }
            this.moveKeyboardSelection(1, cards);
            return true;
        }
        if (e.key === 'ArrowUp' || e.key === 'k') {
            if (e.key === 'k' && onRowControl) return false;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (isInboxSearch) {
                target.blur();
            }
            this.moveKeyboardSelection(-1, cards);
            return true;
        }
        if (onRowControl) {
            return false;
        }
        const selected = this.selectedItemId
            ? this.items.find((entry) => entry.id === this.selectedItemId)
            : null;
        // Enter shows the details, as in Health and Containers; o and Space
        // open the link.
        if (e.key === 'Enter' && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.openDrawer(selected.id);
            return true;
        }
        if ((e.key === ' ' || e.key === 'o') && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.openItem(selected);
            return true;
        }
        if (e.key === 'p' && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.promoteItem(selected);
            return true;
        }
        // Keep, from the list: m, "move to Unsorted", the dashboard's move letter.
        // (It was Shift+K; Shift is only for views.)
        if (e.key === 'm' && selected && this.keptEnabled()) {
            e.preventDefault();
            e.stopImmediatePropagation();
            // A held key repeats, and the row stays selected until the write
            // comes back: once per row, not once per keystroke.
            if (e.repeat || !this.claimPending(selected.id)) return true;
            void this.keepItem(selected).finally(() => this.releasePending(selected.id));
            return true;
        }
        if ((e.key === 'r') && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            void this.markReadFromKeyboard(selected);
            return true;
        }
        if (e.key === 'n' && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            void this.editNote(selected);
            return true;
        }
        // Same key the health view uses to tick a row, so the two feeds share one
        // vocabulary rather than each inventing their own.
        if (e.key === 'x' && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.setChecked(selected.id, !this.checkedIds.has(selected.id));
            this.checkAnchorId = selected.id;
            // Advance after ticking, as the health view does: marking a run of
            // rows is x x x rather than x j x j.
            const next = this.neighbourItemId(selected.id);
            if (next && next !== selected.id) {
                this.selectedItemId = next;
                this.applyKeyboardSelection();
            }
            return true;
        }
        if (e.key === 'z' && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (this.isSnoozed(selected)) {
                void this.wakeItem(selected);
            } else {
                // The panel's Snooze button when it is open, else the row.
                const anchor = (this._drawer?.isOpen()
                    && this._drawer.base.panel?.querySelector('[data-inbox-drawer-action="snooze"]'))
                    || document.querySelector(`[data-inbox-id="${CSS.escape(selected.id)}"]`);
                this.openSnoozeMenu(selected, anchor);
            }
            return true;
        }
        if ((e.key === 'd' || e.key === 'Delete') && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            // As for Shift+K: a second DELETE for the same row got a 404 and a
            // "Could not delete" straight after "Removed from Inbox".
            if (e.repeat || !this.claimPending(selected.id)) return true;
            void this.deleteItemWithUndo(selected.id).finally(() => this.releasePending(selected.id));
            return true;
        }
        /*
         * Two actions that were reachable only by right-click.
         *
         * Both shipped as context-menu entries and nothing else -- no row
         * button, no key -- so on a phone, where there is no right-click at
         * all, neither could be done. `u` for unread and `l` for labels; `g` is
         * taken by "go to first" and `t` by triage.
         */
        if (e.key === 'u' && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            void this.markUnreadFromRow(selected);
            return true;
        }
        // t: tags, as on the dashboard and in the Bookmarks view. l is the old
        // key and says so for a couple of releases.
        if ((e.key === 't' || e.key === 'l') && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.key === 'l') window.ShiftKeyAliases?.notice('l', 't');
            void this.editTags(selected);
            return true;
        }
        // s: share, q: QR code, y: copy the link to this item -- every action of
        // the row menu has a key.
        if ((e.key === 's' || e.key === 'q' || e.key === 'y') && selected) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const name = selected.previewTitle || selected.title || selected.url;
            if (e.key === 's') {
                const shareUrl = this.buildItemShareUrl?.(selected.id);
                const row = document.querySelector(`[data-inbox-id="${CSS.escape(String(selected.id))}"]`);
                void this.dash.contextMenu?.shareBookmark?.(shareUrl ? { name, url: shareUrl } : { name, url: selected.url }, row);
            } else if (e.key === 'q') {
                void window.BookmarkQR?.show?.({ name, url: selected.url });
            } else {
                void this.copyItemLink?.(selected.id);
            }
            return true;
        }
        // a: the tag on offer in this row, as a click on its chip.
        if (e.key === 'a' && selected && this.rowOffer(selected)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            void this.addRowOffers([[selected, this.rowOffer(selected)]]);
            return true;
        }
        if (e.key === 'g' || e.key === 'Home') {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.selectedItemId = cards[0]?.dataset?.inboxId || null;
            this.applyKeyboardSelection(cards);
            return true;
        }
        if (e.key === 'End') {
            e.preventDefault();
            e.stopImmediatePropagation();
            this.selectedItemId = cards[cards.length - 1]?.dataset?.inboxId || null;
            this.applyKeyboardSelection(cards);
            return true;
        }
        // f: work through the list, as in the Bookmarks view. t started it
        // before; with no row in hand it still does, and says so.
        if ((e.key === 'f' || e.key === 't') && !onRowControl) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.key === 't') window.ShiftKeyAliases?.notice('t', 'f');
            void this.startTriage();
            return true;
        }
        return false;
    }

    /** Drop one row and refresh summary tiles without rebuilding the whole feed. */
    removeItemFromFeed(id) {
        const sid = String(id || '');
        if (!sid) {
            return;
        }
        document.querySelector(`[data-inbox-id="${CSS.escape(sid)}"]`)?.remove();
        this.refreshInboxSummary();
        this._drawer?.refresh();
        const container = document.getElementById('dashboard-layout');
        if (this.isActiveView() && container && !container.querySelector('.inbox-item')) {
            if (!this.getFilteredItems().length) {
                this.render();
            }
        }
    }

    /**
     * After a light-weight note edit. The row no longer shows the note -- the
     * side panel does -- so there is nothing in the row to patch.
     */
    syncItemNoteInFeed() {
        this._drawer?.refresh();
    }

    /** Mark an item read without opening it — the keyboard "keep" action. */
    async markReadFromKeyboard(item) {
        if (item.readAt) {
            return;
        }
        this._trackAction('mark-read');
        // Only grey the row out once the write landed — it used to do so
        // regardless, so a failed PATCH left a row that looked read until the
        // next reload put it back.
        if (await this.markReadReporting(item.id)) {
            this.applyItemReadLocally(item.id);
        }
    }

    /** Row class + header tiles/toolbar after a read without a full re-render. */
    applyItemReadLocally(id) {
        const card = document.querySelector(`[data-inbox-id="${CSS.escape(String(id))}"]`);
        card?.classList.remove('is-unread');
        card?.classList.add('is-read');
        const item = this.items.find((entry) => entry.id === String(id));
        const status = item ? this.inboxRowStatus(item) : null;
        if (status) card?.setAttribute('data-lvs-status', status);
        else card?.removeAttribute('data-lvs-status');
        this.refreshInboxSummary();
        this._drawer?.refresh();
    }

    /**
     * Sync the shell's counts, its summary and the ⋯ menu with this.items after
     * a lightweight mutation (mark read, open) rather than rebuilding the feed.
     */
    refreshInboxSummary() {
        const container = document.getElementById('dashboard-layout');
        if (!container?.classList.contains('inbox-layout') || !this.isActiveView()) {
            return;
        }
        const shell = this.shell;
        if (!shell) {
            return;
        }

        // Same definitions render() uses, or a mark-read would quietly restate the
        // counts under a different rule than the ones drawn a moment ago.
        shell.setCounts({
            all: this.filterCount('all'),
            unread: this.filterCount('unread'),
            snoozed: this.filterCount('snoozed'),
            noted: this.filterCount('noted'),
            suggested: this.filterCount('suggested'),
        });
        shell.setSummary(this.shellSummary());
        this.syncRailFilters();
        // Mark all read and Clear read appear and disappear with what is left to
        // do, and both live in the menu now — rebuilt whole rather than patched
        // button by button, which is what the two branches here used to be.
        this.renderToolbarMenu(this.getFilteredItems());
    }

    /* ── Snooze ────────────────────────────────────────────────────────────── */

    /**
     * Preset snooze durations. Each resolves to an absolute wake time at call time
     * (so "tomorrow" is anchored to the real clock, not a fixed offset).
     */
    snoozeDurations() {
        const now = new Date();
        const at = (d) => d.getTime();
        const laterToday = new Date(now.getTime() + 3 * 3600000);
        const tomorrowMorning = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
        const weekend = (() => {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 0, 0, 0);
            // 6 = Saturday. Advance to the next Saturday (at least one day out).
            do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 6);
            return d;
        })();
        const nextWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 9, 0, 0, 0);
        return [
            { key: '3h', label: this.t('dashboard.inboxSnooze3h', 'In 3 hours'), until: at(laterToday) },
            { key: 'tomorrow', label: this.t('dashboard.inboxSnoozeTomorrow', 'Tomorrow'), until: at(tomorrowMorning) },
            { key: 'weekend', label: this.t('dashboard.inboxSnoozeWeekend', 'This weekend'), until: at(weekend) },
            { key: 'week', label: this.t('dashboard.inboxSnoozeNextWeek', 'Next week'), until: at(nextWeek) },
        ];
    }

    /** yyyy-mm-dd in local time, which is what <input type="date"> expects. */
    dateInputValue(ts) {
        const d = new Date(Number(ts) || Date.now());
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    /**
     * yyyy-mm-dd back to a timestamp at 09:00 local, matching the presets.
     *
     * Built from parts rather than parsed: `new Date('2026-08-01')` is UTC
     * midnight, which lands on the previous day for anyone west of Greenwich.
     */
    parseDateInput(value) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
        if (!m) return 0;
        const [, y, mo, d] = m;
        const at = new Date(Number(y), Number(mo) - 1, Number(d), 9, 0, 0, 0);
        return Number.isNaN(at.getTime()) ? 0 : at.getTime();
    }

    /**
     * Small popover of preset durations anchored to the Snooze button.
     *
     * `bulkTargets` reuses the same menu for the selection bar, so one date
     * picker and one preset list serve both paths rather than drifting apart.
     * `options.onApplied` runs after a single-item snooze (triage) instead of
     * the default full re-render path.
     */
    openSnoozeMenu(item, anchor, bulkTargets = null, options = {}) {
        this.closeSnoozeMenu();
        const menu = document.createElement('div');
        menu.className = 'inbox-snooze-menu';
        menu.setAttribute('role', 'menu');
        // Presets cover the common cases; the date field covers everything else.
        // Without it there is no way to park a link beyond "next week" at all.
        const minDate = this.dateInputValue(Date.now() + 86400000);
        menu.innerHTML = this.snoozeDurations()
            .map((d) => `<button type="button" class="inbox-snooze-option" role="menuitem" data-snooze-until="${d.until}">${this.escape(d.label)}</button>`)
            .join('')
            + `<div class="inbox-snooze-custom">
                <label class="inbox-snooze-custom-label" for="inbox-snooze-date">${this.escape(
                    this.t('dashboard.inboxSnoozeCustom', 'Pick a date')
                )}</label>
                <input type="date" id="inbox-snooze-date" class="inbox-snooze-date" min="${minDate}"
                    aria-label="${this.escape(this.t('dashboard.inboxSnoozeCustom', 'Pick a date'))}">
            </div>`;
        document.body.appendChild(menu);
        this._snoozeMenu = menu;

        // Position under the anchor, flipped up when there is no room below.
        const rect = anchor?.getBoundingClientRect?.();
        if (rect) {
            menu.style.left = `${Math.round(rect.left)}px`;
            const below = rect.bottom + 6;
            if (below + menu.offsetHeight > window.innerHeight - 8) {
                menu.style.top = `${Math.round(rect.top - menu.offsetHeight - 6)}px`;
            } else {
                menu.style.top = `${Math.round(below)}px`;
            }
        }

        const apply = (until) => {
            this.closeSnoozeMenu();
            if (Array.isArray(bulkTargets)) {
                void this.bulkSnooze(bulkTargets, until);
            } else if (typeof options.onApplied === 'function') {
                void (async () => {
                    const value = Number(until);
                    if (!(value > Date.now())) {
                        return;
                    }
                    this._trackAction('snooze');
                    const d = this.dash;
                    const before = Number(item.snoozedUntil) || 0;
                    try {
                        await this.patchSnooze(item.id, value);
                        d.pageNav?.updateInboxTabBadge?.();
                        await options.onApplied(item, value);
                        d.showNotification(
                            this.t('dashboard.inboxSnoozedToast', 'Snoozed until {time}', {
                                time: this.formatSnoozeWake(value),
                            }),
                            'success',
                            {
                                duration: 6000,
                                undoCallback: async () => {
                                    try {
                                        await this.patchSnooze(item.id, before > Date.now() ? before : 0);
                                        d.pageNav?.updateInboxTabBadge?.();
                                        if (this.isActiveView()) {
                                            this.render();
                                        }
                                    } catch {
                                        d.showNotification(
                                            this.t('dashboard.inboxSnoozeFailed', 'Could not snooze the link'),
                                            'error'
                                        );
                                    }
                                },
                            }
                        );
                    } catch {
                        d.showNotification(this.t('dashboard.inboxSnoozeFailed', 'Could not snooze the link'), 'error');
                    }
                })();
            } else {
                void this.snoozeItem(item, until);
            }
        };

        menu.querySelectorAll('[data-snooze-until]').forEach((btn) => {
            btn.addEventListener('click', () => {
                apply(Number(btn.getAttribute('data-snooze-until')) || 0);
            });
        });
        const dateInput = menu.querySelector('.inbox-snooze-date');
        dateInput?.addEventListener('change', () => {
            const until = this.parseDateInput(dateInput.value);
            // An empty or past date is a mis-tap, not an instruction to wake now.
            if (!until || until <= Date.now()) return;
            apply(until);
        });
        // The picker's own Escape/Enter must not reach the menu's global handlers.
        dateInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') return;
            e.stopPropagation();
        });

        menu.querySelector('.inbox-snooze-option')?.focus({ preventScroll: true });

        // Dismiss on outside click or Escape.
        this._snoozeOutside = (e) => {
            if (!menu.contains(e.target) && !anchor?.contains?.(e.target)) {
                this.closeSnoozeMenu();
            }
        };
        this._snoozeEsc = (e) => {
            if (e.key === 'Escape') {
                e.stopImmediatePropagation();
                this.closeSnoozeMenu();
                anchor?.focus?.({ preventScroll: true });
                return;
            }
            // role="menu" promises arrow navigation; without it the presets were
            // reachable only by Tab, which the menu role tells readers not to use.
            // The date field is the last stop so a custom date stays keyboard-only.
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
                return;
            }
            if (!menu.contains(document.activeElement)) {
                return;
            }
            const stops = [...menu.querySelectorAll('[role="menuitem"]')];
            if (dateInput) {
                stops.push(dateInput);
            }
            if (!stops.length) {
                return;
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            const last = stops.length - 1;
            const current = stops.indexOf(document.activeElement);
            const next = e.key === 'Home' ? 0
                : e.key === 'End' ? last
                    : e.key === 'ArrowDown' ? (current >= last ? 0 : current + 1)
                        : (current <= 0 ? last : current - 1);
            stops[next]?.focus({ preventScroll: true });
        };
        setTimeout(() => document.addEventListener('click', this._snoozeOutside, true), 0);
        document.addEventListener('keydown', this._snoozeEsc, true);
        // The picker is on top of the inbox, so it takes Escape and the view
        // stays. _snoozeEsc above still does the closing.
        window.EscapeOwner?.registerOwner?.('inbox-snooze-menu', {
            isOpen: () => Boolean(document.querySelector('.inbox-snooze-menu')),
        });
    }

    closeSnoozeMenu() {
        if (this._snoozeOutside) {
            document.removeEventListener('click', this._snoozeOutside, true);
            this._snoozeOutside = null;
        }
        if (this._snoozeEsc) {
            document.removeEventListener('keydown', this._snoozeEsc, true);
            this._snoozeEsc = null;
        }
        this._snoozeMenu?.remove();
        this._snoozeMenu = null;
    }

    /** Persist a snooze wake time (or 0 to wake) via PATCH. */
    async patchSnooze(id, snoozedUntil) {
        const res = await this._inboxWrite('/api/inbox', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, snoozedUntil }),
        });
        if (!res.ok) {
            throw new Error(`inbox snooze HTTP ${res.status}`);
        }
        const body = await res.json().catch(() => ({}));
        const stored = this.items.find((entry) => entry.id === id);
        if (stored) {
            stored.snoozedUntil = Number(body?.item?.snoozedUntil || 0);
        }
        return stored;
    }

    async snoozeItem(item, until) {
        const d = this.dash;
        if (!(Number(until) > Date.now())) {
            return;
        }
        this._trackAction('snooze');
        // A link already asleep goes back to its own wake time on undo, not
        // awake: the menu is offered on snoozed rows too.
        const before = Number(item.snoozedUntil) || 0;
        const undoUntil = () => (before > Date.now() ? before : 0);
        try {
            await this.patchSnooze(item.id, until);
            this.dash.pageNav?.updateInboxTabBadge?.();
            if (this.isActiveView()) {
                this.render();
            }
            d.showNotification(
                this.t('dashboard.inboxSnoozedToast', 'Snoozed until {time}', { time: this.formatSnoozeWake(until) }),
                'success',
                {
                    duration: 6000,
                    undoCallback: async () => {
                        try {
                            await this.patchSnooze(item.id, undoUntil());
                            this.dash.pageNav?.updateInboxTabBadge?.();
                            if (this.isActiveView()) this.render();
                        } catch {
                            d.showNotification(this.t('dashboard.inboxSnoozeFailed', 'Could not snooze the link'), 'error');
                        }
                    },
                }
            );
        } catch {
            d.showNotification(this.t('dashboard.inboxSnoozeFailed', 'Could not snooze the link'), 'error');
        }
    }

    async wakeItem(item) {
        const d = this.dash;
        this._trackAction('wake');
        try {
            await this.patchSnooze(item.id, 0);
            this.dash.pageNav?.updateInboxTabBadge?.();
            if (this.isActiveView()) {
                this.render();
            }
            d.showNotification(this.t('dashboard.inboxWokeToast', 'Back in the Inbox'), 'success', { duration: 2500 });
        } catch {
            d.showNotification(this.t('dashboard.inboxWakeFailed', 'Could not wake the link'), 'error');
        }
    }

    /** Human-readable wake time: a weekday + time, or "today HH:MM" when soon. */
    formatSnoozeWake(ts) {
        const value = Number(ts || 0);
        if (!value) return '';
        const wake = new Date(value);
        const now = new Date();
        const sameDay = wake.getFullYear() === now.getFullYear()
            && wake.getMonth() === now.getMonth()
            && wake.getDate() === now.getDate();
        const time = window.NextDashClock.formatTime(wake, this.dash?.settings);
        if (sameDay) {
            return this.t('dashboard.inboxSnoozeWakeToday', 'today {time}', { time });
        }
        const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        const isTomorrow = wake.getFullYear() === tomorrow.getFullYear()
            && wake.getMonth() === tomorrow.getMonth()
            && wake.getDate() === tomorrow.getDate();
        if (isTomorrow) {
            return this.t('dashboard.inboxSnoozeWakeTomorrow', 'tomorrow {time}', { time });
        }
        const day = wake.toLocaleDateString(this.localeTag(), { weekday: 'short', day: 'numeric', month: 'short' });
        return `${day} ${time}`;
    }

    /** AppModal.confirm when present, window.confirm as the fallback. */
    async confirm(title, message, { danger = false } = {}) {
        if (typeof window.AppModal?.confirm === 'function') {
            return Boolean(await window.AppModal.confirm({
                title: title || '',
                message,
                confirmText: danger
                    ? this.t('dashboard.inboxClearReadAction', 'Clear')
                    : this.t('dashboard.inboxConfirmAction', 'Confirm'),
                cancelText: this.t('dashboard.healthCancel', 'Cancel'),
                confirmClass: danger ? 'danger' : '',
            }));
        }
        return window.confirm(message);
    }

    /**
     * Mark every unread item in the current view read in one go. Scoped to the
     * active filter/search (getFilteredItems) so the button does what the list
     * shows, not silently more.
     */
    async markAllRead() {
        const targets = this.getFilteredItems().filter((item) => !item.readAt);
        if (!targets.length) {
            return;
        }
        // One event for the whole run — markRead() per item would spam.
        this._trackAction('mark-all-read', { size: this._countBucket(targets.length) });
        // This branch was unreachable until markRead started throwing: it
        // resolved on failure too, so `failed` was always zero and the toast
        // claimed the whole batch had been marked.
        const { done, failed } = await this.batchInboxSafe('read', targets.map((item) => item.id));
        if (this.isActiveView()) {
            this.render();
        }
        // The way back, like Clear read's: marking a whole filtered list read
        // is one keystroke, and each of those links was unread for a reason.
        const undoCallback = done.length ? async () => {
            const back = await this.batchInboxSafe('unread', done);
            if (this.isActiveView()) this.render();
            this.dash.showNotification(
                back.done.length
                    ? this.t('dashboard.inboxMarkAllReadUndone', 'Marked {count} unread again', { count: back.done.length })
                    : this.t('dashboard.inboxUndoFailed', 'Could not restore'),
                back.done.length ? 'success' : 'error',
                { duration: 3000 }
            );
        } : null;
        this.dash.showNotification(
            failed
                ? this.t('dashboard.inboxMarkAllReadPartial', 'Marked read, {count} failed', { count: failed })
                : this.t('dashboard.inboxMarkAllReadDone', 'Marked {count} read', { count: targets.length }),
            failed ? 'info' : 'success',
            { duration: undoCallback ? 8000 : 3000, undoCallback }
        );
    }

    /**
     * Delete every read item. Snapshots them first so a single Undo can restore the
     * whole batch — a destructive bulk action needs an escape hatch.
     *
     * Snoozed rows are spared. They are invisible here, they are not counted by the
     * button that starts this, and deleting something the user deferred to a later
     * date — without it ever appearing in the confirm count — is the kind of
     * surprise an Undo should not have to be the answer to.
     */
    async clearReadItems() {
        // The rows on screen, not every awake read row: deleting past the edge of
        // a search or a site filter is not what the button in that view offers.
        const targets = this.getFilteredItems().filter((item) => item.readAt);
        if (!targets.length) {
            return;
        }
        this._trackAction('clear-read', { size: this._countBucket(targets.length) });
        const confirmed = await this.confirm(
            this.t('dashboard.inboxClearRead', 'Clear read'),
            this.t('dashboard.inboxClearReadConfirm', 'Remove {count} read links from the Inbox?', { count: targets.length }),
            { danger: true }
        );
        if (!confirmed) {
            return;
        }
        const d = this.dash;
        const copies = targets.map((item) => JSON.parse(JSON.stringify(item)));
        const { done } = await this.batchInboxSafe('delete', targets.map((item) => item.id));
        // Snapshot only what really went, the same way bulkDelete does: undoing
        // a partial batch used to re-PUT the survivors too, and the restore
        // count then claimed more links came back than were ever deleted.
        const went = new Set(done);
        const snapshots = copies.filter((item) => went.has(item.id));
        const removed = snapshots.length;
        if (this.isActiveView()) {
            this.render();
        } else {
            await this.refreshBadge();
        }
        if (!removed) {
            d.showNotification(this.t('dashboard.inboxClearReadFailed', 'Could not clear read links'), 'error');
            return;
        }
        d.showNotification(
            this.t('dashboard.inboxClearReadDone', 'Removed {count} read links', { count: removed }),
            'success',
            {
                duration: 8000,
                undoCallback: async () => {
                    const restores = await Promise.allSettled(snapshots.map((snap) => this.restoreItem(snap)));
                    const back = restores.filter((r) => r.status === 'fulfilled' && r.value).length;
                    if (this.isActiveView()) {
                        await this.loadAndRender();
                    } else {
                        await this.refreshBadge();
                    }
                    d.showNotification(
                        back
                            ? this.t('dashboard.inboxClearReadRestored', 'Restored {count} links', { count: back })
                            : this.t('dashboard.inboxUndoFailed', 'Could not restore'),
                        back ? 'success' : 'error',
                        { duration: 3000 }
                    );
                },
            }
        );
    }

    getVisibleItemCards() {
        return Array.from(document.querySelectorAll('.inbox-feed .inbox-item'));
    }

    moveKeyboardSelection(delta, cards, { wrap = true } = {}) {
        const list = Array.isArray(cards) && cards.length ? cards : this.getVisibleItemCards();
        if (!list.length) {
            return false;
        }
        let index = this.selectedItemId
            ? list.findIndex((card) => card.dataset.inboxId === this.selectedItemId)
            : -1;
        if (index < 0) {
            index = delta > 0 ? 0 : list.length - 1;
        } else {
            index += delta;
            if (index < 0) {
                // Wrapping is right for a plain arrow -- running off the top
                // brings you to the bottom. It is wrong while extending a
                // selection, where it would sweep the whole list in one press.
                if (!wrap) return false;
                index = list.length - 1;
            } else if (index >= list.length) {
                if (!wrap) return false;
                index = 0;
            }
        }
        this.selectedItemId = list[index]?.dataset?.inboxId || null;
        this.applyKeyboardSelection(list);
        // An open panel follows the cursor, as in Containers and Health.
        if (this._drawer?.isOpen() && this.selectedItemId) this.openDrawer(this.selectedItemId);
        return true;
    }

    /**
     * What the mode strip says in the Inbox: the cursor on a row with letters that
     * suit it, or the number of rows ticked. Nothing when the Inbox is not shown.
     */
    syncModeStrip() {
        const strip = window.ModeStrip;
        if (!strip || !this.isActiveView?.()) return;
        const count = this.checkedIds?.size || 0;
        if (count > 0) { strip.set('multi', { count }); return; }
        const item = this.selectedItemId ? this.items.find((entry) => entry.id === this.selectedItemId) : null;
        if (!item || !window.ModeStripSuggest) { strip.set(null); return; }
        if (item.id !== this._stripId) {
            this._stripId = item.id;
            this._stripSeed = (this._stripSeed || 0) + 1;
        }
        strip.set('cursor', {
            suggestions: window.ModeStripSuggest.suggestInbox({
                unread: !item.readAt,
                offer: Boolean(this.rowOffer?.(item)),
                kept: this.keptEnabled?.(),
            }, this._stripSeed || 0),
        });
    }

    applyKeyboardSelection(cards) {
        this.syncModeStrip?.();
        const list = Array.isArray(cards) && cards.length ? cards : this.getVisibleItemCards();
        if (!this._pointerSelecting) this.openItemId = this.selectedItemId;
        list.forEach((card) => {
            const selected = card.dataset.inboxId === this.selectedItemId;
            card.toggleAttribute('data-inbox-open', Boolean(this.openItemId) && card.dataset.inboxId === this.openItemId);
            card.classList.toggle('keyboard-selected', selected);
            // aria-current, not aria-selected: an <article> has no selected
            // state in ARIA, so the attribute was dropped and the row a screen
            // reader was sitting on read no differently from the rest.
            if (selected) {
                card.setAttribute('aria-current', 'true');
            } else {
                card.removeAttribute('aria-current');
            }
            if (selected) {
                card.scrollIntoView({
                    block: 'nearest',
                    behavior: document.body?.classList.contains('no-animations') ? 'instant' : 'smooth',
                });
            }
        });
    }

    clearKeyboardSelection() {
        this.selectedItemId = null;
        window.ModeStrip?.set?.(this.checkedIds?.size ? 'multi' : null, this.checkedIds?.size ? { count: this.checkedIds.size } : undefined);
        this.openItemId = null;
        document.querySelectorAll('.inbox-item[data-inbox-open]').forEach((card) => card.removeAttribute('data-inbox-open'));
        this.unbindPointerNavigation();
        this.closeSnoozeMenu();
        if (this._previewRefreshTimer) {
            clearTimeout(this._previewRefreshTimer);
            this._previewRefreshTimer = null;
        }
        if (this._wakeTimer) {
            clearTimeout(this._wakeTimer);
            this._wakeTimer = null;
        }
        document.querySelectorAll('.inbox-item.keyboard-selected').forEach((card) => {
            card.classList.remove('keyboard-selected');
            card.removeAttribute('aria-current');
        });
    }

    syncKeyboardSelectionAfterRender() {
        // The panel shows the item as the list now has it.
        this._drawer?.refresh();
        // Before the search field's early way out: a row the search hid stayed
        // selected, and d deleted it unseen.
        const cards = this.getVisibleItemCards();
        if (!this.selectedItemId || !cards.some((card) => card.dataset.inboxId === this.selectedItemId)) {
            this.selectedItemId = null;
        }
        if (document.activeElement?.classList?.contains('inbox-search-input')) {
            return;
        }
        this.applyKeyboardSelection(cards);
    }

    /**
     * The durable lifetime aggregate behind /api/inbox-stats.
     *
     * Fetched lazily and only when the panel is open, because it answers a
     * different question from the feed and most visits never ask it. Kept as
     * null on failure so the panel can say so rather than render zeros as if
     * they were real.
     */
    async loadStats() {
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            const res = await fetcher('/api/inbox-stats');
            if (!res.ok) throw new Error(`inbox stats HTTP ${res.status}`);
            this.stats = await res.json();
            this._statsFailed = false;
        } catch {
            this.stats = null;
            this._statsFailed = true;
        }
        if (this.isActiveView()) {
            this.render();
        }
    }

    /** Toggle the stats panel, loading the aggregate the first time it opens. */
    toggleStats() {
        this.statsOpen = !this.statsOpen;
        window.nextdashTrack?.('inbox:stats-toggle', { open: this.statsOpen });
        if (this.statsOpen && !this.stats && !this._statsFailed) {
            void this.loadStats();
            return;
        }
        this.render();
    }

    /** "3d" / "5h" / "20m", matching the config stats panel's format. */
    formatRetention(ms) {
        const n = Number(ms);
        if (!Number.isFinite(n) || n <= 0) return '—';
        const days = n / 86400000;
        if (days >= 1) return this.t('dashboard.inboxStatsDays', '{n}d', { n: Math.round(days) });
        const hours = n / 3600000;
        if (hours >= 1) return this.t('dashboard.inboxStatsHours', '{n}h', { n: Math.round(hours) });
        return this.t('dashboard.inboxStatsMinutes', '{n}m', { n: Math.max(1, Math.round(n / 60000)) });
    }

    /**
     * Lifetime figures for this inbox: how much comes in, how much becomes a
     * bookmark, and how long things sit here.
     *
     * The endpoint has existed all along but was only ever read by the config
     * view. "Am I actually promoting these, or just hoarding them" is the
     * inbox's own question, and answering it needed no new backend — the same
     * way the health view puts its fleet panel in the view rather than in
     * config.
     */
    renderStatsPanel() {
        if (!this.statsOpen) return null;

        const panel = document.createElement('section');
        panel.className = 'inbox-stats';
        panel.setAttribute('aria-label', this.t('dashboard.inboxStatsTitle', 'Inbox statistics'));

        if (this._statsFailed) {
            panel.innerHTML = `<p class="inbox-stats-empty">${this.escape(
                this.t('dashboard.inboxStatsFailed', 'Could not load statistics')
            )}</p>`;
            return panel;
        }
        if (!this.stats) {
            panel.innerHTML = `<p class="inbox-stats-empty">${this.escape(
                this.t('dashboard.inboxLoading', 'Loading…')
            )}</p>`;
            return panel;
        }

        const s = this.stats;
        const added = Number(s.totalAdded) || 0;
        const promoted = Number(s.totalPromoted) || 0;
        const deleted = Number(s.totalDeleted) || 0;
        const retentionCount = Number(s.retentionCount) || 0;
        const avgRetention = retentionCount
            ? Number(s.sumRetentionMs) / retentionCount
            : 0;
        const promoteRate = this.promoteRateFromStats(s);

        // The hint is read, not hovered. As a title it was unreachable from the
        // keyboard and on touch, which is where "Promote rate 55%" beside
        // "Added 19" is at its most misleading — the rate is not 6 of 19.
        const stat = (label, value, hint = '') => `
            <div class="inbox-stat">
                <span class="inbox-stat-label">${this.escape(label)}</span>
                <span class="inbox-stat-value">${this.escape(String(value))}</span>
                ${hint ? `<span class="inbox-stat-hint">${this.escape(hint)}</span>` : ''}
            </div>`;

        const trend = this.weekTrendFromStats(s);
        const trendLine = trend
            ? `<p class="inbox-stats-trend" data-inbox-trend>${this.escape(
                this.t('dashboard.inboxStatsWeek', '{added} arrived and {handled} were dealt with this week.')
                    .replace('{added}', String(trend.added))
                    .replace('{handled}', String(trend.handled))
            )} <button type="button" class="inbox-stats-trend-link" data-inbox-trend-more>${this.escape(
                this.t('dashboard.inboxStatsWeekMore', 'See the trend')
            )}</button></p>`
            : '';

        const since = Number(s.firstEventAt) || 0;
        const sinceLine = since
            ? `<p class="inbox-stats-since">${this.escape(
                this.t('dashboard.inboxStatsSince', 'Since {date}', {
                    date: new Date(since).toLocaleDateString(this.localeTag()),
                })
            )}</p>`
            : '';

        panel.innerHTML = `
            <div class="inbox-stats-grid">
                ${stat(this.t('dashboard.inboxStatsAdded', 'Added'), added)}
                ${stat(this.t('dashboard.inboxStatsPromoted', 'Promoted'), promoted)}
                ${stat(this.t('dashboard.inboxStatsDeleted', 'Deleted'), deleted)}
                ${promoteRate === null
                    ? ''
                    : stat(
                        this.t('dashboard.inboxStatsPromoteRate', 'Promote rate'),
                        `${promoteRate}%`,
                        this.t('dashboard.inboxStatsPromoteRateHint',
                            'Of the links you decided on, how many became bookmarks')
                    )}
                ${stat(
                    this.t('dashboard.inboxStatsRetention', 'Average stay'),
                    this.formatRetention(avgRetention),
                    this.t('dashboard.inboxStatsRetentionHint',
                        'How long a link sits here before you deal with it')
                )}
            </div>
            ${trendLine}
            ${sinceLine}`;
        // The chart itself lives in Config -> Statistics -> Inbox, which draws
        // the same buckets over a period you can pick. Building a second one in
        // a panel this size would be a worse copy of it.
        panel.querySelector('[data-inbox-trend-more]')?.addEventListener('click', () => {
            window.DashboardWidgetUtils?.openConfigTab?.(this.dash, 'stats', 'inbox');
        });
        return panel;
    }

    /**
     * Re-fetch the feed on demand.
     *
     * loadAndRender has always accepted `refresh`, but nothing ever passed it:
     * after the first load the list only changed through the preview poll or the
     * view's own mutations, so a link added from the extension or another tab
     * never appeared. Bound to R, as in the health view.
     */
    async refreshFromKeyboard() {
        window.nextdashTrack?.('inbox:refresh');
        await this.loadAndRender({ refresh: true });
        this.dash.showNotification?.(
            this.t('dashboard.inboxRefreshed', 'Inbox refreshed'),
            'success',
            { duration: 1500 }
        );
    }

    async loadAndRender({ refresh = false } = {}) {
        const needsFetch = refresh || !this._itemsLoaded;
        this.loading = needsFetch && !(this.items && this.items.length);
        if (this.loading) {
            this.render();
        }
        if (needsFetch) {
            try {
                await this.fetchItems();
                this._loadFailed = false;
            } catch {
                // Recorded so render() can tell "the load failed" from "there is
                // nothing here". Without it an unreachable server produced an
                // empty list, and the empty state told the user their inbox was
                // empty and invited them to add to it.
                this._loadFailed = true;
                if (!this.items?.length) {
                    this.items = [];
                }
            }
        }
        this.loading = false;
        if (this.focusItemId) {
            if (!this.prepareItemFocus(this.focusItemId)) {
                this.dash.showNotification?.(
                    this.t('dashboard.inboxDeepLinkNotFound', 'That inbox link is no longer available'),
                    'info'
                );
                this.focusItemId = null;
            }
        }
        this.render();
    }

    /** True while an item is snoozed into the future (hidden from the main list). */
    isSnoozed(item) {
        return Number(item?.snoozedUntil || 0) > Date.now();
    }

    /** The row's glow (list-view-shell.css): unread stands out, the rest is quiet. */
    inboxRowStatus(item) {
        if (this.isSnoozed(item)) return 'muted';
        // Config → Inbox can draw every row the same.
        if (!item?.readAt) return this.dash.settings?.inboxViewUnreadMark === false ? null : 'info';
        return null;
    }

    snoozedCount() {
        return (this.items || []).filter((item) => this.isSnoozed(item)).length;
    }

    /**
     * Resolve a stored icon filename to a loadable src, matching the dashboard and
     * health view: bare filenames are served from /data/icons/; absolute and
     * root-relative URLs are left as-is. Returns '' when there is no icon.
     */
    resolveIconSrc(icon) {
        const value = String(icon || '').trim();
        if (!value) {
            return '';
        }
        if (/^(https?:|data:|\/)/i.test(value)) {
            return value;
        }
        return `/data/icons/${encodeURIComponent(value)}`;
    }

    /**
     * Items added in the last 7 days — the "this week" summary tile.
     *
     * Snoozed items are left out even though nothing filters to this tile: it sits
     * in a row with three that do, and counting a link the other three have agreed
     * to hide made one tile in four answer a different question.
     */
    weekAddedCount() {
        const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
        // Narrowed like the tiles beside it: four numbers in one row that answer
        // to different sets of rows is what makes a summary unreadable.
        return this.narrowItems(this.activeItems())
            .filter((item) => Number(item.addedAt || 0) >= cutoff).length;
    }

    /**
     * Absolute added date for a row, e.g. "3 Jul". The year is added only when the
     * item is not from the current year, so recent links stay compact. Sits beside
     * the relative "3d ago" label — one answers "how long ago", the other "when".
     */
    formatAddedDate(ts) {
        const value = Number(ts || 0);
        if (!value) {
            return '';
        }
        const date = new Date(value);
        const opts = { day: 'numeric', month: 'short' };
        if (date.getFullYear() !== new Date().getFullYear()) {
            opts.year = 'numeric';
        }
        return date.toLocaleDateString(this.localeTag(), opts);
    }

    /**
     * What the active pill selects, before the site, tag and search controls
     * narrow it any further.
     *
     * Split out of getFilteredItems so the domain picker and the pill counts can
     * ask the same question without repeating the rule — the picker used to read
     * this.items directly, which is how a site whose only link was asleep stayed
     * on offer and then answered with "no matching links".
     */
    filterBaseItems() {
        const list = Array.isArray(this.items) ? this.items.slice() : [];
        if (this.filter === 'snoozed') {
            // Snoozed view: only sleeping items, soonest to wake first.
            return list
                .filter((item) => this.isSnoozed(item))
                .sort((a, b) => Number(a.snoozedUntil || 0) - Number(b.snoozedUntil || 0));
        }
        // All / Unread hide anything still snoozed; an elapsed snooze reappears.
        const awake = list.filter((item) => !this.isSnoozed(item));
        if (this.filter === 'unread') {
            return awake.filter((item) => !item.readAt);
        }
        if (this.filter === 'noted') {
            return awake.filter((item) => String(item.note || '').trim());
        }
        if (this.filter === 'suggested') {
            return awake.filter((item) => this.rowOffer(item));
        }
        return awake;
    }

    /**
     * Apply the site, tag and search controls to a list.
     *
     * `skip` leaves one of them out, which is what lets the site picker count
     * what each option would yield without counting itself away to one.
     */
    narrowItems(items, skip = '') {
        let list = items;
        const domainWant = skip === 'domain' ? '' : String(this.domainFilter || '').trim().toLowerCase();
        if (domainWant) {
            list = list.filter((item) => this.itemDomain(item) === domainWant);
        }
        const tagWant = String(this.tagFilter || '').trim().toLowerCase();
        if (tagWant) {
            list = list.filter((item) => (Array.isArray(item.tags) ? item.tags : [])
                .some((tag) => String(tag).toLowerCase() === tagWant));
        }
        const query = String(this.searchQuery || '').trim().toLowerCase();
        if (query) {
            list = list.filter((item) => {
                const haystack = [
                    item.url,
                    item.title,
                    item.previewTitle,
                    // The fetched summary, under the name the API actually
                    // sends: this read item.previewDescription for a day, a key
                    // that is never on the object, so the one consumer of the
                    // summary matched nothing at all.
                    item.previewDesc,
                    item.domain,
                    item.note,
                    // Tags were stored and never searched, so a link findable by
                    // its tag in principle was not findable in practice.
                    ...(Array.isArray(item.tags) ? item.tags : []),
                ].filter(Boolean).join(' ').toLowerCase();
                return haystack.includes(query);
            });
        }
        return list;
    }

    getFilteredItems() {
        return this.sortItems(this.narrowItems(this.filterBaseItems()));
    }

    /** Whether a site, tag or search control is currently holding rows back. */
    isNarrowed() {
        return Boolean(String(this.domainFilter || '').trim()
            || String(this.tagFilter || '').trim()
            || String(this.searchQuery || '').trim());
    }

    /**
     * The locale the app is set to, for the date and time formatters.
     *
     * Left to the browser they answered in whatever language the browser is in,
     * so a Dutch dashboard printed English month names. Same source the clock in
     * the header reads.
     */
    localeTag() {
        const d = this.dash;
        return String(d?.settings?.language
            || document.documentElement.getAttribute('data-lang')
            || 'en');
    }

    /**
     * Distinct site hosts on offer in the domain filter, with how many rows each
     * one would leave — the site list is scoped to the active pill, so it never
     * offers a site the pill itself has already filtered away.
     */
    domainOptions() {
        const scope = this.narrowItems(this.filterBaseItems(), 'domain');
        const counts = new Map();
        scope.forEach((item) => {
            const host = this.itemDomain(item);
            if (host) {
                counts.set(host, (counts.get(host) || 0) + 1);
            }
        });
        // A site chosen earlier stays listed even when the search has narrowed it
        // to nothing, or picking it would remove the control that undoes it.
        const chosen = String(this.domainFilter || '').trim().toLowerCase();
        if (chosen && !counts.has(chosen)) {
            counts.set(chosen, 0);
        }
        return [...counts.entries()]
            .sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }))
            .map(([host, count]) => ({ host, count }));
    }

    /** Just the hosts on offer, for the code that only needs to know what exists. */
    uniqueDomains() {
        return this.domainOptions().map((entry) => entry.host);
    }

    /** Every host stored in the inbox, asleep or awake. */
    allDomains() {
        const hosts = new Set();
        (this.items || []).forEach((item) => {
            const host = this.itemDomain(item);
            if (host) {
                hosts.add(host);
            }
        });
        return [...hosts];
    }

    /**
     * Drop a site filter that no longer matches anything.
     *
     * The select is built from the hosts present right now, so deleting or
     * snoozing the last item from the selected site removes its <option> while
     * `domainFilter` still holds the host. The control then falls back to
     * displaying "All sites" while the filter is very much still applied: an empty
     * list, and nothing on screen admitting why. Clearing it keeps the control and
     * the filter describing the same thing.
     */
    pruneDomainFilter() {
        const want = String(this.domainFilter || '').trim().toLowerCase();
        if (!want) {
            return false;
        }
        // An empty list before the first fetch is "not known yet", not "no such
        // site": pruning against it would throw away a filter restored from
        // storage or a shared link during the loading render, before the items
        // that justify it have arrived.
        if (this.loading || !this._itemsLoaded) {
            return false;
        }
        // Against every stored host rather than the ones the active pill shows:
        // a site whose links are all asleep is still a site in the inbox, and
        // clearing the filter under the user would be the wrong answer to it.
        if (this.allDomains().includes(want)) {
            return false;
        }
        this.domainFilter = '';
        return true;
    }

    /**
     * Adjust filter/search/domain/limit so `id` will appear in the next render.
     * Returns false when the item does not exist.
     */
    prepareItemFocus(id) {
        const sid = String(id || '').trim();
        if (!sid) {
            return false;
        }
        const item = (this.items || []).find((entry) => entry.id === sid);
        if (!item) {
            return false;
        }

        if (this.isSnoozed(item)) {
            this.filter = 'snoozed';
        } else {
            if (this.filter === 'snoozed') {
                this.filter = 'all';
            }
            if (this.filter === 'unread' && item.readAt) {
                this.filter = 'all';
            }
            if (this.filter === 'noted' && !String(item.note || '').trim()) {
                this.filter = 'all';
            }
            if (this.filter === 'suggested' && !this.rowOffer(item)) {
                this.filter = 'all';
            }
        }
        this.searchQuery = '';
        this.domainFilter = '';
        this.tagFilter = '';

        let filtered = this.getFilteredItems();
        let index = filtered.findIndex((entry) => entry.id === sid);
        if (index < 0) {
            this.filter = 'all';
            this.searchQuery = '';
            this.domainFilter = '';
            this.tagFilter = '';
            filtered = this.getFilteredItems();
            index = filtered.findIndex((entry) => entry.id === sid);
        }
        if (index < 0) {
            return false;
        }
        if (index >= this.visibleLimit) {
            this.visibleLimit = Math.ceil((index + 1) / 50) * 50;
        }

        this.focusItemId = sid;
        this.selectedItemId = sid;
        return true;
    }

    /**
     * Scroll to, select, and highlight one item. Adjusts filter/search/domain so
     * the row is visible — used for `?ib_id=` deep links and duplicate paste.
     */
    focusItem(id, { updateUrl = true } = {}) {
        if (!this.prepareItemFocus(id)) {
            return false;
        }
        if (updateUrl) {
            this.syncUrlState();
        }
        if (this.isActiveView()) {
            this.render();
        }
        return true;
    }

    applyPendingItemFocus() {
        const id = this.focusItemId;
        if (!id) {
            return;
        }
        const card = document.querySelector(`[data-inbox-id="${CSS.escape(String(id))}"]`);
        if (!card) {
            return;
        }
        // Consumed here, once the focus has actually landed. Leaving it set made
        // the request permanent: every later render re-selected and re-flashed
        // this row, yanking the cursor back from wherever the user had arrowed
        // to, and every later loadAndRender re-ran prepareItemFocus — which
        // clears searchQuery and domainFilter unconditionally. Undoing a bulk
        // delete therefore threw away the active search and site filter.
        this.focusItemId = null;
        this.selectedItemId = id;
        this.applyKeyboardSelection();
        this.highlightItem(id);
    }

    /**
     * The sort modes. "Snoozed" keeps its own soonest-to-wake order — sorting a
     * wake queue by title would hide the only thing that matters about it.
     *
     * Oldest-first is the one that earns its place: an inbox is worked from the
     * bottom, and without it a backlog is only reachable by scrolling past
     * everything newer.
     */
    sortItems(items) {
        if (this.filter === 'snoozed') return items;
        const sorted = [...items];
        const added = (item) => Number(item.addedAt || 0);
        // A second click on the Title or Site heading turns that order round.
        const dir = this.sortDir === 'desc' ? -1 : 1;
        const byTitle = (a, b) => dir * this.displayTitle(a).localeCompare(this.displayTitle(b), undefined, { sensitivity: 'base' });
        switch (this.sort) {
            case 'oldest':
                return sorted.sort((a, b) => added(a) - added(b));
            case 'title':
                // Newest breaks a tie so two identically-titled captures keep a
                // stable order across re-renders.
                return sorted.sort((a, b) => byTitle(a, b) || added(b) - added(a));
            case 'domain':
                return sorted.sort((a, b) => dir * this.itemDomain(a).localeCompare(this.itemDomain(b), undefined, { sensitivity: 'base' })
                    || added(b) - added(a));
            case 'newest':
            default:
                return sorted.sort((a, b) => added(b) - added(a));
        }
    }

    /** Sorting on a date is what the date groups already say; anything else is flat. */
    isGroupedSort() {
        return this.sort === 'newest' || this.sort === 'oldest' || this.filter === 'snoozed';
    }

    /** The text a title sort compares — the same string the row shows. */
    displayTitle(item) {
        // The row puts the page's own title first; sorted the other way round,
        // the list read as unsorted.
        return String(item?.previewTitle || item?.title || item?.domain || item?.url || '').trim();
    }

    /** Host for domain sort, falling back to the raw URL for unparseable input. */
    itemDomain(item) {
        const raw = String(item?.domain || '').trim();
        if (raw) return raw.toLowerCase();
        try {
            return new URL(String(item?.url || '')).hostname.replace(/^www\./, '').toLowerCase();
        } catch {
            return String(item?.url || '').toLowerCase();
        }
    }

    getDateGroupKey(ts) {
        const value = Number(ts || 0);
        if (!value) {
            return 'older';
        }
        const date = new Date(value);
        const now = new Date();
        // Calendar days, not 24-hour steps: the day the clocks go back has 25
        // hours, and midnight minus 24h then lands at 01:00 on the day before.
        const y = now.getFullYear();
        const m = now.getMonth();
        const dd = now.getDate();
        const startOfToday = new Date(y, m, dd).getTime();
        const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        if (startOfDate >= startOfToday) {
            return 'today';
        }
        if (startOfDate >= new Date(y, m, dd - 1).getTime()) {
            return 'yesterday';
        }
        if (startOfDate >= new Date(y, m, dd - 7).getTime()) {
            return 'week';
        }
        return 'older';
    }

    getDateGroupLabel(key) {
        const labels = {
            today: this.t('dashboard.inboxGroupToday', 'Today'),
            yesterday: this.t('dashboard.inboxGroupYesterday', 'Yesterday'),
            week: this.t('dashboard.inboxGroupThisWeek', 'This week'),
            older: this.t('dashboard.inboxGroupOlder', 'Older'),
        };
        return labels[key] || labels.older;
    }

    groupFilteredItems(items) {
        // The snoozed view groups by when items wake, not when they were added.
        if (this.filter === 'snoozed') {
            return this.groupSnoozedItems(items);
        }
        // Under a title or domain sort the date headings would cut the ordering
        // into pieces — an A–Z list restarting at every "Yesterday" is not sorted
        // in any sense the user asked for. One unlabelled group keeps it whole.
        if (!this.isGroupedSort()) {
            return items.length ? [{ key: 'flat', label: '', items }] : [];
        }
        // In the order the sort runs: oldest first puts the backlog on top,
        // or the groups ran against the rows and shift-click and the cursor
        // after a delete walked a different order than the one on screen.
        const order = this.sort === 'oldest'
            ? ['older', 'week', 'yesterday', 'today']
            : ['today', 'yesterday', 'week', 'older'];
        const buckets = new Map(order.map((key) => [key, []]));
        items.forEach((item) => {
            const key = this.getDateGroupKey(item.addedAt);
            buckets.get(key)?.push(item);
        });
        return order
            .map((key) => ({ key, label: this.getDateGroupLabel(key), items: buckets.get(key) || [] }))
            .filter((group) => group.items.length > 0);
    }

    /** Bucket snoozed items by how soon they wake: later today, tomorrow, this week, later. */
    groupSnoozedItems(items) {
        const now = new Date();
        const y = now.getFullYear();
        const m = now.getMonth();
        const dd = now.getDate();
        const startOfToday = new Date(y, m, dd).getTime();
        // Calendar days, as in getDateGroupKey: a 25-hour day put tomorrow's
        // wake under "This week".
        const startOfTomorrow = new Date(y, m, dd + 1).getTime();
        const startInAWeek = new Date(y, m, dd + 7).getTime();
        const order = ['wakeToday', 'wakeTomorrow', 'wakeWeek', 'wakeLater'];
        const labels = {
            wakeToday: this.t('dashboard.inboxSnoozeGroupToday', 'Later today'),
            wakeTomorrow: this.t('dashboard.inboxSnoozeGroupTomorrow', 'Tomorrow'),
            wakeWeek: this.t('dashboard.inboxSnoozeGroupThisWeek', 'This week'),
            wakeLater: this.t('dashboard.inboxSnoozeGroupLater', 'Later'),
        };
        const bucketFor = (ts) => {
            const wake = Number(ts || 0);
            const wakeDay = new Date(new Date(wake).getFullYear(), new Date(wake).getMonth(), new Date(wake).getDate()).getTime();
            if (wakeDay <= startOfToday) return 'wakeToday';
            if (wakeDay <= startOfTomorrow) return 'wakeTomorrow';
            if (wakeDay <= startInAWeek) return 'wakeWeek';
            return 'wakeLater';
        };
        const buckets = new Map(order.map((key) => [key, []]));
        items.forEach((item) => buckets.get(bucketFor(item.snoozedUntil))?.push(item));
        return order
            .map((key) => ({ key, label: labels[key], items: buckets.get(key) || [] }))
            .filter((group) => group.items.length > 0);
    }

    async startTriage({ resume = false } = {}) {
        if (!this.isEnabled()) {
            return false;
        }
        // Triage shows one link at a time over the list; the panel's one link goes.
        this.closeDrawer();
        if (!this.isActiveView()) {
            const opened = await this.openInboxView();
            if (!opened) {
                return false;
            }
        }
        /*
         * What is left to read, not everything on screen.
         *
         * The queue was getFilteredItems(), so on the default All filter an
         * inbox of five unread and thirty-five read handed back all forty --
         * links already dealt with, presented again as work. The manual has
         * promised "unread items one by one" in three places since the feature
         * shipped; this is the code catching up with it.
         *
         * The active filter still applies. Triage started from a tag or from
         * Snoozed walks the unread items of that selection rather than
         * quietly widening to the whole inbox, because the list in front of
         * you is what you asked to work through.
         */
        // The run starts on a choice of pile (see DashboardInboxTriage); the
        // list as filtered is one of them. A save after Promote comes back to
        // the pile it left rather than to the choice again.
        if (resume && this.triage?.canResume?.()) {
            return this.triage.resume();
        }
        return this.triage?.openChooser() ?? false;
    }

    formatRelativeTime(ts) {
        const value = Number(ts || 0);
        if (!value) {
            return '';
        }
        const diff = Date.now() - value;
        const minutes = Math.floor(diff / 60000);
        if (minutes < 1) {
            return this.t('dashboard.inboxTimeJustNow', 'just now');
        }
        if (minutes < 60) {
            return this.t('dashboard.inboxTimeMinutes', '{count}m ago', { count: minutes });
        }
        const hours = Math.floor(minutes / 60);
        if (hours < 48) {
            return this.t('dashboard.inboxTimeHours', '{count}h ago', { count: hours });
        }
        const days = Math.floor(hours / 24);
        return this.t('dashboard.inboxTimeDays', '{count}d ago', { count: days });
    }

    /**
     * The "nothing here" panel, worded for the filter that came up empty.
     *
     * An empty Unread list is the goal, not a dead end, and "No matching links"
     * reads like a failed search in the one case where the user has just finished
     * the job. A live search or site filter is the exception: there the reason the
     * list is empty is the query, not the state of the inbox, so it says so.
     */
    renderEmptyState() {
        const messages = {
            all: [
                this.t('dashboard.inboxEmptyAll', 'Inbox zero'),
                this.t('dashboard.inboxEmptyAllHint', 'Nothing is waiting. Paste a URL onto the dashboard to save one for later.'),
            ],
            unread: [
                this.t('dashboard.inboxEmptyUnread', 'No unread links'),
                this.t('dashboard.inboxEmptyUnreadHint', "You're all caught up. Read links stay in All until you clear them."),
            ],
            snoozed: [
                this.t('dashboard.inboxEmptySnoozed', 'Nothing is snoozed'),
                this.t('dashboard.inboxEmptySnoozedHint', 'Snooze a link with z to set it aside until a time you pick. It comes back on its own.'),
            ],
            noted: [
                this.t('dashboard.inboxEmptyNoted', 'No links with a note'),
                this.t('dashboard.inboxEmptyNotedHint', 'Press n on a link to record why you saved it, for when the title alone no longer says.'),
            ],
            // Taking the last offer empties this filter. It fell back to the
            // All copy, which announced "Inbox zero" over a full inbox.
            suggested: [
                this.t('dashboard.inboxEmptySuggested', 'No tags on offer'),
                this.t('dashboard.inboxEmptySuggestedHint', 'Every suggestion here has been taken or turned down. Find tags in the ⋯ menu looks for more.'),
            ],
        };
        const [title, hint] = messages[this.filter] || messages.all;
        /*
         * A narrowing the reader just applied, so the empty result is about
         * that and not about the inbox being clear.
         *
         * This counted the search box and the site filter and forgot the tag
         * filter, while isNarrowed() a few hundred lines up counts all three --
         * so clicking a tag nothing carries answered "Inbox zero, nothing is
         * waiting" while the links sat there, hidden by the filter.
         */
        const narrowed = this.isNarrowed();
        // Inbox zero only: pure markup, since this state is rebuilt on every render.
        const extensionLine = !narrowed && this.filter === 'all'
            && this.dash.settings?.enableInboxExtensionNotice !== false
            ? `<p class="inbox-empty-extension"><a href="http://www.nextdash.cc/docs/browser-extension-and-capture.html" target="_blank" rel="noopener noreferrer">${
                this.escape(this.t('dashboard.inboxEmptyExtensionLine', 'Save pages here with the browser extension.'))}</a></p>`
            : '';

        const empty = document.createElement('div');
        empty.className = 'inbox-empty-state';
        empty.innerHTML = `
            <p class="inbox-empty-title">${this.escape(narrowed ? this.t('dashboard.inboxNoMatches', 'No matching links') : title)}</p>
            <p class="inbox-empty-hint">${this.escape(narrowed ? this.t('dashboard.inboxNoMatchesHint', 'Try another filter or search term') : hint)}</p>
            ${narrowed ? `<button type="button" class="inbox-empty-clear" data-inbox-clear-filters>${
                this.escape(this.t('dashboard.inboxClearFilters', 'Clear filters'))}</button>` : ''}
            ${extensionLine}
        `;
        if (extensionLine && !DashboardInbox._emptyLineTracked) {
            DashboardInbox._emptyLineTracked = true;
            window.nextdashTrack?.('inbox-ext-cta', { action: 'empty-line-seen' });
        }
        // Offered only where there is something to clear, and it clears all
        // three: telling someone which of the filters is the one hiding their
        // links is work the view can do for them.
        // Through applyViewChange, so the address and the stored state are
        // cleared as well: rendering alone left ib_domain, ib_q and ib_tag in
        // the URL, and a reload put the filters straight back.
        empty.querySelector('[data-inbox-clear-filters]')?.addEventListener('click', () => {
            const box = document.querySelector('[data-inbox-search]');
            if (box) box.value = '';
            this.applyViewChange(
                { searchQuery: '', domainFilter: '', tagFilter: '' },
                { via: 'empty-state', action: 'clear-filters', track: false },
            );
        });
        return empty;
    }

    /**
     * Keyboard cheatsheet under the feed, mirroring the health view. One copy at the
     * bottom; hidden from assistive tech since the actions it describes are the row
     * buttons a screen reader already reaches.
     *
     * The first few keys stand; the rest open behind a button. Twenty chips
     * under every list was more legend than list on a short screen.
     */
    static LEGEND_SHOWN = 6;

    static LEGEND_OPEN_KEY = 'nextdash.inbox.legendOpen';

    /** Shift+H: the key legend under the list, off and on; what it was set to comes back. */
    async toggleKeyLegend() {
        const d = this.dash;
        d.settings = d.settings || {};
        const current = d.settings.inboxViewKeyLegend || 'below';
        const next = current === 'off' ? (this._legendWas && this._legendWas !== 'off' ? this._legendWas : 'below') : 'off';
        if (current !== 'off') this._legendWas = current;
        d.settings.inboxViewKeyLegend = next;
        try {
            if ((await d.saveSettings()) === false) throw new Error('not saved');
        } catch (_err) {
            d.settings.inboxViewKeyLegend = current;
            d.showNotification?.(d.t?.('dashboard.gridKeyLegendToggleFailed', 'Could not save the key legend setting') || 'Could not save the key legend setting', 'error');
            return;
        }
        document.querySelectorAll('.inbox-legend-wrap').forEach((el) => el.remove());
        if (next !== 'off') {
            const body = document.querySelector('.inbox-feed')?.parentElement || document.querySelector('.inbox-layout');
            const feed = document.querySelector('.inbox-feed') || document.querySelector('.inbox-list');
            const legend = this.renderLegend();
            if (feed && next === 'above') feed.before(legend);
            else if (feed) feed.after(legend);
            else body?.appendChild(legend);
        }
        d.showNotification?.(next === 'off'
            ? (d.t?.('dashboard.gridKeyLegendOff', 'Key legend off') || 'Key legend off')
            : (d.t?.('dashboard.gridKeyLegendOn', 'Key legend on') || 'Key legend on'), 'success', { duration: 2000 });
    }

    renderLegend() {
        const wrap = document.createElement('div');
        wrap.className = 'inbox-legend-wrap';
        const legend = document.createElement('p');
        legend.className = 'inbox-legend';
        legend.setAttribute('aria-hidden', 'true');
        const keys = window.KeyboardViewLegends
            ? window.KeyboardViewLegends.toLegendPairs(
                window.KeyboardViewLegends.INBOX_VIEW,
                (key, fallback) => this.t(`dashboard.${key}`, fallback),
            )
            : [];
        // Shift+K does nothing with Unsorted switched off, so the legend
        // should not offer it either.
        if (!this.keptEnabled()) {
            const at = keys.findIndex(([k]) => k === 'm');
            if (at !== -1) keys.splice(at, 1);
        }
        // A double click follows Config → Inbox: the link, or its note.
        if (keys.length > 2) {
            const dblNote = this.dash.settings?.inboxViewDblClick === 'note';
            keys.splice(3, 0, ['dblclick', dblNote
                ? this.t('dashboard.inboxKeyNote', 'note')
                : this.t('dashboard.inboxKeyDblClick', 'open')]);
        }
        // One key more than the limit is not worth a button of its own.
        const shown = keys.length <= DashboardInbox.LEGEND_SHOWN + 1 ? keys.length : DashboardInbox.LEGEND_SHOWN;
        legend.innerHTML = keys
            .map(([k, label], i) => `<span${i >= shown ? ' class="inbox-legend-extra"' : ''}><kbd>${this.escape(k)}</kbd> ${this.escape(label)}</span>`)
            .join('');
        wrap.appendChild(legend);
        const more = keys.length - shown;
        if (more <= 0) return wrap;
        let open = false;
        try { open = localStorage.getItem(DashboardInbox.LEGEND_OPEN_KEY) === '1'; } catch { /* closed */ }
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'inbox-legend-more';
        toggle.setAttribute('data-inbox-legend-more', '');
        // The legend is hidden from assistive tech and the row keys would
        // swallow Enter on a focused toggle: it is a mouse control, as the
        // legend it opens is a sighted one.
        toggle.tabIndex = -1;
        toggle.setAttribute('aria-hidden', 'true');
        const paint = () => {
            wrap.classList.toggle('is-open', open);
            toggle.setAttribute('aria-expanded', String(open));
            toggle.textContent = open
                ? this.t('dashboard.inboxLegendFewer', 'Fewer keys')
                : this.t('dashboard.inboxLegendMore', '{count} more keys', { count: more });
        };
        toggle.addEventListener('click', () => {
            open = !open;
            try { localStorage.setItem(DashboardInbox.LEGEND_OPEN_KEY, open ? '1' : '0'); } catch { /* this visit only */ }
            paint();
        });
        paint();
        wrap.appendChild(toggle);
        return wrap;
    }

    _teardownLoadMoreObserver() {
        this._loadMoreObserver?.disconnect?.();
        this._loadMoreObserver = null;
    }

    /**
     * Loads the next page of rows when the sentinel nears the viewport, matching
     * the health view. Uses the document scroll — no nested feed scrollbar.
     */
    _bindLoadMoreObserver(sentinel, filteredLength) {
        this._teardownLoadMoreObserver();
        if (!sentinel || this.visibleLimit >= filteredLength) return;

        if (typeof IntersectionObserver !== 'function') {
            return;
        }

        this._loadMoreObserver = new IntersectionObserver((entries) => {
            if (!this.isActiveView()) return;
            if (!entries.some((entry) => entry.isIntersecting)) return;
            const total = this.getFilteredItems().length;
            if (this.visibleLimit >= total) {
                this._teardownLoadMoreObserver();
                return;
            }
            // A feed says when it is loading; without it the rows simply appear
            // and a screen reader has nothing to relate them to.
            document.querySelector('.inbox-feed')?.setAttribute('aria-busy', 'true');
            this.visibleLimit = Math.min(total, this.visibleLimit + 50);
            this.render();
        }, { root: null, rootMargin: '320px 0px' });
        this._loadMoreObserver.observe(sentinel);
    }

    _appendLoadMoreFallback(container, filteredLength) {
        if (this.visibleLimit >= filteredLength) return;
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'inbox-load-more-btn';
        const remaining = filteredLength - this.visibleLimit;
        more.textContent = this.t('dashboard.inboxLoadMore', 'Show {count} more', { count: remaining });
        more.addEventListener('click', () => {
            this.visibleLimit = Math.min(filteredLength, this.visibleLimit + 50);
            this.render();
        });
        container.appendChild(more);
    }

    scheduleSearchRender() {
        if (this._searchRenderTimer) {
            clearTimeout(this._searchRenderTimer);
        }
        this._searchRenderTimer = setTimeout(() => {
            this._searchRenderTimer = null;
            // Left within the 80 ms: render() would mount the inbox shell over
            // whatever view is showing now.
            if (!this.isActiveView()) return;
            // searchQuery is already assigned by the input handler above; the
            // patch carries nothing new, which is why action is passed explicitly
            // instead of being derived from the (empty) patch's keys. persist:
            // false keeps search out of localStorage, same as before. track:
            // false keeps this path silent for analytics, same as before —
            // search never fired an event pre-consolidation.
            this.applyViewChange({}, { via: 'search', action: 'search', persist: false, track: false });
        }, 80);
    }

    /* ── The shared list-view shell ────────────────────────────────────── */

    /**
     * The rail rows: the old filter pills and the old summary tiles, merged.
     *
     * Every row is declared, always. Which ones are worth showing changes with
     * the data and with the search box, and a rail whose rows come and go would
     * have to be rebuilt mid-keystroke — the exact rebuild this whole change
     * exists to stop. syncRailFilters() hides them instead.
     */
    shellFilterRows() {
        return [
            { key: 'all', label: this.t('dashboard.inboxFilterAll', 'All'), tile: true },
            { key: 'unread', label: this.t('dashboard.inboxFilterUnread', 'Unread'), tile: true },
            { key: 'snoozed', label: this.t('dashboard.inboxFilterSnoozed', 'Snoozed'), tile: true },
            { key: 'noted', label: this.t('dashboard.inboxFilterNoted', 'With note') },
            { key: 'suggested', label: this.t('dashboard.inboxFilterSuggested', 'With a tag suggestion') },
        ];
    }

    /**
     * "This week" as a readout rather than a filter.
     *
     * It is the one old tile with no filter behind it, so it keeps no
     * data-inbox-tile: a hook that promises a filter it cannot deliver is worse
     * than no hook.
     */
    shellSummary() {
        return [{
            key: 'week',
            label: this.t('dashboard.inboxTileThisWeek', 'This week'),
            value: this.weekAddedCount(),
        }];
    }

    shellConfig() {
        return {
            id: 'inbox',
            title: this.t('dashboard.inboxPageTitle', 'Inbox'),
            description: this.t('dashboard.inboxPageSubtitle', 'Links saved to read or review later'),
            t: (key, fallback) => this.t(key, fallback),
            activeFilter: this.filter,
            // Specs select `[data-inbox-filter="all"] .inbox-filter-count`, so
            // the old class names ride along with the shell's own.
            filterClass: 'inbox-filter-btn',
            filterCountClass: 'inbox-filter-count',
            filters: this.shellFilterRows().map((row) => ({
                key: row.key,
                label: row.label,
                count: this.filterCount(row.key),
                dataAttrs: row.tile
                    ? { 'data-inbox-filter': row.key, 'data-inbox-tile': row.key }
                    : { 'data-inbox-filter': row.key },
            })),
            summary: this.shellSummary(),
            onFilter: (key, via) => this.applyFilter(key, via),
        };
    }

    /** Mounts the shell once; later renders reuse it and repaint only the body. */
    mountShell() {
        const container = document.getElementById('dashboard-layout');
        if (!container || typeof window.ListViewShell === 'undefined') return null;
        if (this.shell && container.contains(this.shell.root)) {
            return this.shell;
        }
        // A handle whose root is no longer here belongs to a view that replaced
        // the layout without going through closeInboxView — health opened from
        // the module, say. Its scroll listener is still on window, so it has to
        // be let go rather than simply overwritten.
        this._destroyShell();
        container.innerHTML = '';
        container.className = 'inbox-layout';
        // Not a feed: this element holds the header, the rail, the toolbar and
        // the legend as well as the rows, and a feed whose children are anything
        // but articles is read out as one. The role goes on the list itself.
        ['aria-colcount', 'aria-rowcount', 'role', 'aria-label', 'data-i18n-aria']
            .forEach((name) => container.removeAttribute(name));
        // The sort and site selects hand focus back here so the row shortcuts
        // stop being swallowed; without a tabindex that focus() does nothing.
        container.tabIndex = -1;
        this.shell = window.ListViewShell.mount(container, this.shellConfig());
        /*
         * Two of everything above the body, side by side and one of them
         * hidden.
         *
         * The tabs hold different things -- a search box with a caret in it, a
         * sort and a grouping -- and rebuilding either on every switch would
         * lose what was typed into it. So each tab owns a host of its own and
         * the switch only flips which is shown.
         */
        this._ownToolbar = document.createElement('div');
        this._ownToolbar.className = 'inbox-toolbar-own';
        this.shell.toolbar.append(this._ownToolbar);
        this._ownActions = document.createElement('div');
        this._ownActions.className = 'inbox-actions-own';
        this.shell.headerActions.append(this._ownActions);
        this._ownBody = document.createElement('div');
        this._ownBody.className = 'inbox-body-own';
        // Each body is the panel its tab controls, so a screen reader moving
        // off the strip lands in the list the strip just named.
        this._ownBody.id = 'inbox-panel-triage';
        this._ownBody.setAttribute('role', 'tabpanel');
        this.shell.body.append(this._ownBody);
        this.buildToolbar(this._ownToolbar);
        this.buildHeaderActions(this._ownActions);
        return this.shell;
    }

    _destroyShell() {
        this._removeRailOutside();
        this.shell?.destroy?.();
        this.shell = null;
    }

    _removeRailOutside() {
        if (!this._railOutside) return;
        document.removeEventListener('pointerdown', this._railOutside, true);
        this._railOutside = null;
    }

    /**
     * The categories a page holds.
     *
     * The page on screen is already loaded, so it is read from what the
     * dashboard has. Every other page is asked for -- reading them off the
     * bookmarks that carry them showed an id where a name belongs, and left
     * out every category nobody has filed anything in yet, which on a page
     * made for the purpose is all of them. The bookmarks stay as the fallback
     * for a request that does not answer.
     */
    async categoriesOnPage(page) {
        const d = this.dash;
        const byId = new Map();
        if (String(d.currentPageId) === String(page.id)) {
            (d.categories || []).filter((c) => !c.isSmartCollection).forEach((c) => {
                if (c?.id) byId.set(String(c.id), String(c.name || c.id));
            });
        } else {
            try {
                const res = await fetch(`/api/categories?page=${encodeURIComponent(page.id)}`);
                if (res.ok) {
                    const list = await res.json();
                    (Array.isArray(list) ? list : []).forEach((category) => {
                        if (category?.isSmartCollection || !category?.id) return;
                        byId.set(String(category.id), String(category.name || category.id));
                    });
                }
            } catch { /* the bookmarks below are the fallback */ }
        }
        (d.allBookmarks || [])
            .filter((bookmark) => String(bookmark?.pageId) === String(page.id))
            .forEach((bookmark) => {
                const id = String(bookmark?.category || '').trim();
                if (id && !byId.has(id)) byId.set(id, id);
            });
        return [...byId.entries()]
            .map(([id, label]) => ({ id, label }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }

    /* ── Keep ──────────────────────────────────────────────────────────────── */

    /**
     * Whether Keep is on: a kept link waits in Bookmarks → Unsorted until it
     * is promoted onto a page.
     *
     * Read from the setting rather than from a module: this is asked while
     * the view is being built.
     */
    keptEnabled() {
        return this.dash.settings?.unsortedEnabled !== false;
    }

    /** The header badge, after anything that moved the count. */
    syncBadge() {
        // The Inbox widget's rows come from the same list; its cache was only
        // ever cleared by a Config → Widgets save.
        delete this.dash._widgetInbox;
        this.dash.pageNav?.updateInboxTabBadge?.();
    }

    /**
     * Config → Inbox: the rail on the left, or folded behind a Filters button
     * that lays it over the page -- the Bookmarks view's sheet, at every width.
     */
    applyRailSetting(shell) {
        const folded = this.dash.settings?.inboxViewRail === 'folded';
        shell.root.classList.toggle('is-rail-folded', folded);
        if (!folded) shell.root.classList.remove('is-rail-open');
        let toggle = this._ownToolbar?.querySelector('[data-inbox-rail-toggle]');
        if (folded && !toggle && this._ownToolbar) {
            toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'lvs-action inbox-rail-toggle';
            toggle.setAttribute('data-inbox-rail-toggle', '');
            toggle.textContent = this.t('dashboard.inboxFiltersButton', 'Filters');
            toggle.addEventListener('click', () => {
                const open = !shell.root.classList.contains('is-rail-open');
                shell.root.classList.toggle('is-rail-open', open);
                toggle.setAttribute('aria-expanded', String(open));
            });
            // A pick in the rail, or a click anywhere else, lays it away again.
            shell.rail.addEventListener('click', (e) => {
                if (e.target.closest('button')) shell.root.classList.remove('is-rail-open');
            });
            // Held on the view and dropped with the shell, or every mount
            // would leave one behind, holding the old shell.
            this._removeRailOutside();
            this._railOutside = (e) => {
                if (!shell.root.classList.contains('is-rail-open')) return;
                if (shell.rail.contains(e.target) || toggle.contains(e.target)) return;
                shell.root.classList.remove('is-rail-open');
            };
            document.addEventListener('pointerdown', this._railOutside, true);
            this._ownToolbar.insertBefore(toggle, this._ownToolbar.firstChild);
        }
        if (toggle) toggle.hidden = !folded;
    }

    /**
     * The toolbar, built once.
     *
     * This is what retires the caret workaround: the search box is created here
     * and never touched by render(), so there is no rebuilt input to put the
     * caret back into. Only the two selects' contents are refreshed, by
     * syncToolbar().
     */
    buildToolbar(host) {
        const searchLabel = this.escape(this.t('dashboard.inboxSearchPlaceholder', 'Search inbox…'));
        host.innerHTML = `
            <select class="inbox-domain-select" data-inbox-domain-filter hidden
                    aria-label="${this.escape(this.t('dashboard.inboxDomainFilterLabel', 'Filter by site'))}"></select>
            <input type="search" class="inbox-search-input" data-inbox-search
                   value="${this.escape(this.searchQuery)}" placeholder="${searchLabel}"
                   autocomplete="off" spellcheck="false" aria-label="${searchLabel}">
            <select class="inbox-sort-select" data-inbox-sort
                    aria-label="${this.escape(this.t('dashboard.inboxSortLabel', 'Sort inbox'))}"></select>
        `;
        this.bindToolbar(host);
        this.syncToolbar();
    }

    bindToolbar(host) {
        const sortSelect = host.querySelector('.inbox-sort-select');
        sortSelect?.addEventListener('change', (e) => {
            this.applyViewChange({ sort: e.target.value || 'newest', sortDir: 'asc' }, { via: 'select' });
            // Same reason as the health view: a focused SELECT swallows every row
            // shortcut, so j/k/p/d would go dead until the user clicked away.
            document.getElementById('dashboard-layout')?.focus({ preventScroll: true });
        });

        const domainSelect = host.querySelector('.inbox-domain-select');
        domainSelect?.addEventListener('change', (e) => {
            // The patch carries the real hostname the user picked, which must
            // never reach analytics (umami-analytics.js's no-PII contract).
            // action/props restore the historical 'inbox:filter' event name
            // and the static 'domain' marker the rail's filter click reports.
            this.applyViewChange(
                { domainFilter: String(e.target.value || '').trim().toLowerCase() },
                { via: 'select', action: 'filter', props: { filter: 'domain' } },
            );
            document.getElementById('dashboard-layout')?.focus({ preventScroll: true });
        });

        const searchInput = host.querySelector('.inbox-search-input');
        searchInput?.addEventListener('input', (e) => {
            this.searchQuery = e.target.value;
            this.visibleLimit = 50;
            this.scheduleSearchRender();
        });
        searchInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
                return;
            }
            if (e.ctrlKey || e.altKey || e.metaKey) {
                return;
            }
            e.stopPropagation();
        });
    }

    /** Refresh what the two selects offer, without replacing the controls. */
    syncToolbar() {
        const host = this.shell?.toolbar;
        if (!host) return;

        const domainSelect = host.querySelector('.inbox-domain-select');
        if (domainSelect) {
            const entries = this.domainOptions();
            domainSelect.hidden = entries.length === 0;
            // Each option says how many rows it would leave, so the choice is
            // made before the click rather than found out after it.
            domainSelect.innerHTML = [
                `<option value="">${this.escape(this.t('dashboard.inboxDomainAll', 'All sites'))}</option>`,
                ...entries.map(({ host: name, count }) =>
                    `<option value="${this.escape(name)}">${this.escape(`${name} (${count})`)}</option>`),
            ].join('');
            domainSelect.value = String(this.domainFilter || '');
        }

        const sortSelect = host.querySelector('.inbox-sort-select');
        if (sortSelect) {
            // Snoozed keeps its own soonest-to-wake order, so there is nothing
            // left to sort by — the control goes rather than lying.
            sortSelect.hidden = this.filter === 'snoozed';
            sortSelect.innerHTML = [
                ['newest', this.t('dashboard.inboxSortNewest', 'newest first')],
                ['oldest', this.t('dashboard.inboxSortOldest', 'oldest first')],
                ['title', this.t('dashboard.inboxSortTitle', 'title')],
                ['domain', this.t('dashboard.inboxSortDomain', 'site')],
            ].map(([value, label]) =>
                `<option value="${value}">${this.escape(label)}</option>`).join('');
            sortSelect.value = this.sort;
        }
    }

    /**
     * Triage, the ⋯ menu and the ℹ, in the shell's header.
     *
     * Nine controls stood between the filters and the first link, of which
     * Triage is the one anyone comes here for — so it keeps the first slot and
     * its own styling, the way Work through does in the health view, and the ℹ
     * stays because it explains the view rather than acting on it. Export,
     * import and the counts wait behind the ⋯.
     *
     * The wrap around button and menu is what anchors it: positioned against
     * the header instead, a menu lands at the far edge of the window.
     */
    buildHeaderActions(host) {
        const moreLabel = this.escape(this.t('dashboard.inboxToolbarMore', 'More actions'));
        const helpLabel = this.escape(this.t('dashboard.inboxHelpHint', 'How the inbox works'));
        host.innerHTML = `
            <button type="button" class="lvs-action lvs-action--primary inbox-triage-btn inbox-triage-btn--primary">${this.escape(this.t('dashboard.inboxTriage', 'Triage'))}<kbd>f</kbd></button>
            <button type="button" class="lvs-action inbox-tour-btn" data-inbox-tour ${window.ViewTours?.attrs(DashboardInbox.TUTORIAL_TIP_ID) || ''}
                    title="${this.escape(this.t('dashboard.inboxTourHint', 'A short tour of the inbox'))}">${this.escape(this.t('dashboard.inboxTour', 'Tour'))}</button>
            <span class="inbox-menu-wrap">
                <button type="button" class="lvs-action lvs-action--overflow inbox-toolbar-more" data-inbox-toolbar-more
                        aria-haspopup="menu" aria-expanded="false"
                        title="${moreLabel}" aria-label="${moreLabel}">⋯</button>
                <div class="inbox-menu" role="menu" hidden data-inbox-menu aria-label="${moreLabel}"></div>
            </span>
            <button type="button" class="lvs-action view-help-btn inbox-help-btn" data-inbox-help
                    aria-haspopup="dialog" title="${helpLabel}" aria-label="${helpLabel}">ℹ</button>
        `;
        this.bindHeaderActions(host);
    }

    bindHeaderActions(host) {
        host.querySelector('.inbox-triage-btn')?.addEventListener('click', () => {
            void this.startTriage();
        });
        host.querySelector('[data-inbox-help]')?.addEventListener('click', () => {
            this.showInboxExplainer();
        });
        host.querySelector('[data-inbox-tour]')?.addEventListener('click', () => {
            void this.openTour();
        });

        const moreBtn = host.querySelector('[data-inbox-toolbar-more]');
        const moreMenu = host.querySelector('[data-inbox-menu]');
        if (!moreBtn || !moreMenu) return;
        const closeMore = () => {
            moreMenu.hidden = true;
            moreBtn.setAttribute('aria-expanded', 'false');
        };
        moreBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = moreMenu.hidden;
            moreMenu.hidden = !open;
            moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (!open) return;
            const onOutside = (event) => {
                if (moreMenu.contains(event.target) || event.target === moreBtn) return;
                closeMore();
                document.removeEventListener('click', onOutside, true);
            };
            setTimeout(() => document.addEventListener('click', onOutside, true), 0);
        });
        // Escape closes it, and an action inside it closes it too: the menu is a
        // way to reach a button, not a place to stay.
        moreMenu.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                closeMore();
                moreBtn.focus({ preventScroll: true });
            }
        });
        moreMenu.addEventListener('click', (e) => {
            if (e.target.closest('button')) closeMore();
        });
    }

    /**
     * Tick the whole filtered list from the menu.
     *
     * Ctrl/Cmd+A already did this, which left it reachable only to somebody who
     * had read the cheat sheet. Same toggle as the chord, so button and keys
     * stay one behaviour, and the label says which way the next click goes.
     *
     * Left out when the filters leave nothing: a Select all over an empty list
     * has nothing to select.
     */
    renderSelectAllButton(rows) {
        const count = rows.length;
        if (!count) return '';
        const all = rows.every((item) => this.checkedIds.has(item.id));
        const label = all
            ? this.t('dashboard.inboxDeselectAll', 'Deselect all')
            : this.t('dashboard.inboxSelectAll', 'Select all ({count})', { count });
        const hint = all
            ? this.t('dashboard.inboxDeselectAllHint', 'Untick every link the current filter shows')
            : this.t('dashboard.inboxSelectAllHint', 'Tick every link the current filter shows');
        return `<button type="button" class="inbox-bulk-btn" data-inbox-select-all
            title="${this.escape(hint)}">${this.escape(label)}</button>`;
    }

    /**
     * Fill the ⋯ menu. Its contents depend on the rows on screen — "Mark all
     * read" is pointless with nothing unread — so this runs per render, while
     * the menu element itself (and its open/closed state) is left alone.
     */
    renderToolbarMenu(filtered) {
        const menu = this.shell?.headerActions?.querySelector('[data-inbox-menu]');
        if (!menu) return;
        const rows = filtered || [];
        const unread = rows.filter((item) => !item.readAt).length;
        // "Clear read" only ever removes awake rows, so a snoozed read item must
        // not be what makes the button appear.
        const readCount = rows.filter((item) => item.readAt).length;

        // "Mark all read" acts on the rows the filters leave, which under a
        // search or a site filter is not all of them — so the label stops
        // saying "all".
        const narrowed = this.isNarrowed();
        const markReadLabel = narrowed
            ? this.t('dashboard.inboxMarkShownRead', 'Mark shown read')
            : this.t('dashboard.inboxMarkAllRead', 'Mark all read');
        const markReadHint = narrowed
            ? this.t('dashboard.inboxMarkShownReadHint', 'Marks the {count} links this view shows, not the whole inbox', { count: unread })
            : this.t('dashboard.inboxMarkAllReadHint', 'Marks every unread link in the inbox');

        menu.innerHTML = `
            ${this.renderSelectAllButton(rows)}
            ${unread > 0 ? `<button type="button" class="inbox-bulk-btn" data-inbox-bulk="read" title="${this.escape(markReadHint)}">${this.escape(markReadLabel)}</button>` : ''}
            ${readCount > 0 ? `<button type="button" class="inbox-bulk-btn" data-inbox-bulk="clear-read">${this.escape(narrowed ? this.t('dashboard.inboxClearReadShown', 'Clear read here') : this.t('dashboard.inboxClearRead', 'Clear read'))}</button>` : ''}
            <button type="button" class="inbox-bulk-btn" data-inbox-find-tags title="${this.escape(this.t('dashboard.inboxFindTagsHint', 'The catalogue, then Wikidata for sites it does not know'))}">${this.escape(this.t('dashboard.inboxFindTags', 'Find tags'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-export="csv" title="${this.escape(this.t('dashboard.inboxExportCsvHint', 'Download filtered list as CSV'))}">${this.escape(this.t('dashboard.inboxExportCsv', 'CSV'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-export="json" title="${this.escape(this.t('dashboard.inboxExportJsonHint', 'Download filtered list as JSON'))}">${this.escape(this.t('dashboard.inboxExportJson', 'JSON'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-import title="${this.escape(this.t('dashboard.inboxImportHint', 'Read a JSON file exported from an inbox back in'))}">${this.escape(this.t('dashboard.inboxImport', 'Import'))}</button>
            <button type="button" class="inbox-bulk-btn" data-inbox-stats aria-expanded="${this.statsOpen ? 'true' : 'false'}" aria-controls="inbox-stats-panel" title="${this.escape(this.t('dashboard.inboxStatsHint', 'How much of this inbox you actually turn into bookmarks'))}">${this.escape(this.t('dashboard.inboxStats', 'Stats'))}</button>
            <button type="button" class="inbox-bulk-btn inbox-menu-narrow-only" data-inbox-menu-help>${this.escape(this.t('dashboard.inboxHelpHint', 'How the inbox works'))}</button>
        `;
        menu.querySelector('[data-inbox-select-all]')?.addEventListener('click', () => {
            this.checkAllVisible();
            // setChecked only redraws the bulk bar, so the entry that was just
            // clicked would keep reading "Select all" over a fully ticked list
            // until the next full render.
            this.renderToolbarMenu(this.getFilteredItems());
        });
        menu.querySelector('[data-inbox-bulk="read"]')?.addEventListener('click', () => {
            void this.markAllRead();
        });
        menu.querySelector('[data-inbox-bulk="clear-read"]')?.addEventListener('click', () => {
            void this.clearReadItems();
        });
        // The round the Tag suggestions tab runs for the inbox, from here: what
        // it finds stands in the rows as chips, under "With a tag suggestion".
        menu.querySelector('[data-inbox-find-tags]')?.addEventListener('click', () => {
            // Forwarded by the config loader, which fetches the module first.
            void this.dash.config?.runTagSearch?.('inbox');
        });
        menu.querySelector('[data-inbox-export="csv"]')?.addEventListener('click', () => {
            this.exportFilteredCsv();
        });
        menu.querySelector('[data-inbox-export="json"]')?.addEventListener('click', () => {
            this.exportFilteredJson();
        });
        menu.querySelector('[data-inbox-import]')?.addEventListener('click', () => {
            this.openImportPicker();
        });
        menu.querySelector('[data-inbox-stats]')?.addEventListener('click', () => {
            this.toggleStats();
        });
        // Only rendered below 720px, where the ℹ button folds away — see
        // .inbox-menu-narrow-only in dashboard-inbox.css.
        menu.querySelector('[data-inbox-menu-help]')?.addEventListener('click', () => {
            this.showInboxExplainer();
        });
    }

    /**
     * Hide the rail rows nothing is under.
     *
     * Snoozed and With note only appear when something is in that state, or
     * while one of them is the active filter — so the row the reader is
     * standing on cannot vanish from under them.
     */
    syncRailFilters() {
        const rail = this.shell?.rail;
        if (!rail) return;
        const show = {
            all: true,
            // Unread says nothing All does not while every link is unread:
            // two rows with the same number. It stays when it is the filter.
            unread: this.filterCount('unread') !== this.filterCount('all') || this.filter === 'unread',
            snoozed: this.snoozedCount() > 0 || this.filter === 'snoozed',
            noted: this.filterCount('noted') > 0 || this.filter === 'noted',
            suggested: this.filterCount('suggested') > 0 || this.filter === 'suggested',
        };
        Object.entries(show).forEach(([key, on]) => {
            const btn = rail.querySelector(`[data-inbox-filter="${key}"]`);
            if (btn) btn.hidden = !on;
        });
    }

    /**
     * One reset-and-render for every axis. The handlers used to differ on which
     * of these steps they performed, which showed up as ticks surviving a sort
     * but not a filter.
     */
    applyViewChange(patch, options = {}) {
        const {
            via = 'unknown',
            action = Object.keys(patch)[0] || 'change',
            resetSelection = true,
            persist = true,
            // What analytics sees. Defaults to the patch itself, but a caller
            // whose patch carries a raw value that must never reach analytics
            // (e.g. a real hostname) can pass a small redacted stand-in here
            // instead of letting the patch leak straight into _trackAction.
            props = patch,
            // Some axes (search) fire no analytics event at all, by design.
            track = true,
        } = options;
        Object.assign(this, patch);
        if (track) {
            this._trackAction(action, { ...props, via });
        }
        this.visibleLimit = 50;
        if (resetSelection) {
            // Ticks from the previous view would act on rows the user can no
            // longer see, so a view change starts the selection over.
            this.checkedIds.clear();
            // The anchor a Shift+click range counts from belongs to the selection
            // it was made in. Left standing across a view change, a later
            // Shift+click ticked everything back to a row this view never showed.
            this.checkAnchorId = null;
            this.focusItemId = null;
        }
        if (persist) {
            this.persistViewState();
        }
        this.syncUrlState();
        this.render();
        this.dash.pageNav?.updatePageTitle?.();
        this.dash.pageNav?.updateDocumentTitle?.();
    }

    /** What a rail filter does. A method rather than a closure so the shell can call it. */
    applyFilter(key, via) {
        // The shell calls a pointer press "click"; this view has always reported
        // it as "pill", and the analytics stream is read against that name.
        this.applyViewChange({ filter: key || 'all' }, { via: via === 'click' ? 'pill' : (via || 'pill') });
    }

    /**
     * After a Find tags round: the links it found a tag for, each with its
     * chip. Opens the view first when the round ran from elsewhere.
     */
    async showSuggested() {
        window.TagSuggestLive?.invalidate?.();
        if (this.dash.activeView !== DashboardInbox.VIEW && !(await this.openInboxView())) return;
        if (this.filter === 'suggested') {
            this.render();
            return;
        }
        this.applyViewChange({ filter: 'suggested' }, { via: 'find-tags' });
    }

    render() {
        const d = this.dash;
        // The view was left while a load or an import ran: drawing now would
        // put the inbox over whatever is showing.
        if (!this.isActiveView()) return;
        const shell = this.mountShell();
        if (!shell) {
            return;
        }
        this.applyRailSetting(shell);
        const container = document.getElementById('dashboard-layout');
        // Up front, not only at the end: the empty-list branches return early
        // while still saying "N asleep, wakes at …", and with no timer set the
        // last snoozed link never came back on its own.
        this.scheduleWakeRefresh();

        d._abortInlineEditForRender?.();

        // The sentinel from the previous render is about to be thrown away with
        // the body's contents; an observer still watching it would keep the
        // detached node alive and never fire again.
        this._teardownLoadMoreObserver();

        // Before anything reads the filter state: a site filter left pointing at a
        // host that is no longer here would silently empty the feed, and the
        // breadcrumb below would still name the vanished site.
        if (this.pruneDomainFilter()) {
            this.syncUrlState();
        }

        const filtered = this.getFilteredItems();

        // The chrome is updated in place. Nothing above the body is rebuilt, so
        // the search box keeps its value, its focus and its caret through a
        // render triggered by a keystroke.
        shell.setActive(this.filter);
        shell.setCounts({
            all: this.filterCount('all'),
            unread: this.filterCount('unread'),
            snoozed: this.filterCount('snoozed'),
            noted: this.filterCount('noted'),
            suggested: this.filterCount('suggested'),
        });
        shell.setSummary(this.shellSummary());
        shell.setBreadcrumb(this.shellBreadcrumb());
        this.syncRailFilters();
        this.syncToolbar();
        this.renderToolbarMenu(filtered);
        // Above the early exits: the bar sits outside the body, so a render that
        // returns early would otherwise leave a stale one behind.
        this.renderBulkBar();

        const body = this._ownBody || shell.body;
        // Scrolled down, a redraw threw the reader back to the top.
        shell.holdHeight?.();
        body.innerHTML = '';

        // What the active filter selects, in a sentence. Rendered before the
        // loading and empty branches below so the explanation is there while the
        // list is still arriving, and on a filter that turned up nothing — where
        // "what was being looked for" is the only useful thing left to say.
        const note = this.renderFilterNote();
        if (note) body.appendChild(note);

        // Above the loading and empty branches below: the lifetime figures are
        // about the inbox as a whole, so they stay readable while the feed is
        // arriving and on a filter that matched nothing.
        const stats = this.renderStatsPanel();
        if (stats) {
            stats.id = 'inbox-stats-panel';
            body.appendChild(stats);
        }

        if (this.loading) {
            const loading = document.createElement('p');
            loading.className = 'inbox-empty';
            // The entrance waits for the rows behind this (playViewEntrance).
            loading.dataset.viewLoading = '';
            loading.textContent = this.t('dashboard.inboxLoading', 'Loading…');
            body.appendChild(loading);
            this.syncKeyboardSelectionAfterRender();
            return;
        }

        // Checked before the empty state, because a failed load also leaves the
        // list empty and the two mean opposite things: one says there is nothing
        // to do, the other that we do not know. Same three-part panel the health
        // view uses, retry included.
        if (this._loadFailed && !this.items.length) {
            const failed = document.createElement('div');
            failed.className = 'inbox-empty-state';
            failed.innerHTML = `
                <p class="inbox-empty-title">${this.escape(this.t('dashboard.inboxLoadFailed', 'Unable to load the inbox'))}</p>
                <p class="inbox-empty-hint">${this.escape(this.t('dashboard.inboxLoadFailedHint', 'Check that the server is reachable and try again.'))}</p>
                <button type="button" class="inbox-retry-btn">${this.escape(this.t('dashboard.inboxRetry', 'Retry'))}</button>
            `;
            failed.querySelector('.inbox-retry-btn')?.addEventListener('click', () => {
                void this.loadAndRender({ refresh: true });
            });
            body.appendChild(failed);
            this.syncKeyboardSelectionAfterRender();
            return;
        }

        if (!this.items.length) {
            const empty = document.createElement('div');
            empty.className = 'inbox-empty-state';
            empty.innerHTML = `
                <p class="inbox-empty-title">${this.escape(this.t('dashboard.inboxEmpty', 'No links yet'))}</p>
                <p class="inbox-empty-hint">${this.escape(this.t('dashboard.inboxEmptyHint', 'Paste a URL with Ctrl+V to add a link'))}</p>
            `;
            body.appendChild(empty);
            this.syncKeyboardSelectionAfterRender();
            this.announceListState(0);
            return;
        }

        if (!filtered.length) {
            body.appendChild(this.renderEmptyState());
            // The empty view is where a sleeping link is most confusing: the row
            // the reader is looking for exists, and nothing here says where.
            const sleepingHere = this.renderSnoozedFooter();
            if (sleepingHere) body.appendChild(sleepingHere);
            this.syncKeyboardSelectionAfterRender();
            // Announced here as well as at the end: a filter or search that
            // matches nothing returns early, and "no results" is precisely the
            // outcome a screen-reader user most needs told.
            this.announceListState(0);
            return;
        }

        const visible = filtered.slice(0, this.visibleLimit);
        const groups = this.groupFilteredItems(visible);
        const list = document.createElement('div');
        list.className = 'feed-list inbox-feed';
        // The feed is the list of rows and nothing else. The date groups between
        // it and the articles are there for the eye — made presentational so the
        // articles read as the feed's own children, which is what lets a screen
        // reader say "3 of 120" while the rest is still behind the sentinel.
        list.setAttribute('role', 'feed');
        list.setAttribute('aria-label', this.t('dashboard.inboxPageTitle', 'Inbox'));
        list.setAttribute('aria-busy', 'false');
        let position = 0;
        groups.forEach((group) => {
            const section = document.createElement('section');
            section.className = 'inbox-date-group';
            section.setAttribute('role', 'presentation');
            // A flat sort has no heading; an empty <h3> would leave its margin
            // behind as a gap above the first row.
            section.innerHTML = group.label
                ? `<h3 class="inbox-date-group-title">${this.escape(group.label)}</h3>`
                : '';
            const groupList = document.createElement('div');
            groupList.className = 'inbox-date-group-items';
            groupList.setAttribute('role', 'presentation');
            group.items.forEach((item) => {
                position += 1;
                const card = this.createItemElement(item);
                card.setAttribute('aria-posinset', String(position));
                card.setAttribute('aria-setsize', String(filtered.length));
                groupList.appendChild(card);
            });
            section.appendChild(groupList);
            list.appendChild(section);
        });
        const offers = document.createElement('div');
        offers.className = 'inbox-offers';
        body.appendChild(offers);
        this.syncOfferCount(offers, filtered);
        body.appendChild(this.renderColumnHeads());
        this.registerColumnResize(body);
        body.appendChild(list);
        this.fitRowTags(list);

        if (filtered.length > this.visibleLimit) {
            const sentinel = document.createElement('div');
            sentinel.className = 'inbox-load-sentinel';
            sentinel.setAttribute('aria-hidden', 'true');
            body.appendChild(sentinel);
            this._bindLoadMoreObserver(sentinel, filtered.length);
            // No IntersectionObserver: the button is the way to reach the rest.
            if (!this._loadMoreObserver) {
                this._appendLoadMoreFallback(body, filtered.length);
            }
        }

        const sleeping = this.renderSnoozedFooter();
        if (sleeping) body.appendChild(sleeping);

        // Config → Inbox: the legend under the list (as it was), above it, or off.
        const legendAt = this.dash.settings?.inboxViewKeyLegend || 'below';
        if (legendAt === 'above') {
            const legend = this.renderLegend();
            legend.classList.add('is-above');
            body.insertBefore(legend, body.querySelector('.inbox-offers, .inbox-colhead, .inbox-feed') || body.firstChild);
        } else if (legendAt !== 'off') {
            body.appendChild(this.renderLegend());
        }

        if (body.querySelector('.inbox-feed')) {
            this.bindPointerNavigation(container);
        }

        this.syncKeyboardSelectionAfterRender();
        this.schedulePreviewRefresh();
        this.scheduleWakeRefresh();
        this.applyPendingItemFocus();
        this.announceListState(filtered.length);
    }

    /**
     * A line under the list for the links that are asleep.
     *
     * Outside its own tile a snoozed link is invisible: it is in no count, no
     * filter and no export, so "I saved that" and "it is not here" were both
     * true with nothing on screen to reconcile them. Says how many and when the
     * first one is due, and hands over to the Snoozed filter.
     */
    renderSnoozedFooter() {
        if (this.filter === 'snoozed') return null;
        const sleeping = (this.items || []).filter((item) => this.isSnoozed(item));
        if (!sleeping.length) return null;
        const next = sleeping
            .map((item) => Number(item.snoozedUntil || 0))
            .filter((ts) => ts > 0)
            .sort((a, b) => a - b)[0];

        const note = document.createElement('p');
        note.className = 'inbox-snoozed-note';
        const text = document.createElement('span');
        text.textContent = next
            ? this.t('dashboard.inboxSnoozedFooter', '{count} links are asleep, the first until {time}', {
                count: sleeping.length,
                time: this.formatSnoozeWake(next),
            })
            : this.t('dashboard.inboxSnoozedFooterPlain', '{count} links are asleep', { count: sleeping.length });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'inbox-snoozed-note-btn';
        btn.dataset.inboxSnoozedNote = '';
        btn.textContent = this.t('dashboard.inboxSnoozedFooterShow', 'Show them');
        btn.addEventListener('click', () => {
            this.filter = 'snoozed';
            this._trackAction('filter', { filter: 'snoozed', via: 'footer' });
            this.visibleLimit = 50;
            this.checkedIds.clear();
            // The anchor a Shift+click range counts from belongs to the selection
            // it was made in. Left standing across a filter change, a later
            // Shift+click ticked everything back to a row this view never showed.
            this.checkAnchorId = null;
            this.focusItemId = null;
            this.persistViewState();
            this.syncUrlState();
            this.render();
        });
        note.append(text, btn);
        return note;
    }

    /**
     * Say how many rows the current filter and search leave, for screen readers.
     *
     * The list changes under the user constantly — a debounced search, the wake
     * timer, the preview poll, a filter pill — and none of it was announced, so
     * filtering to Unread gave no indication of what happened. Mirrors the
     * pattern already in templates/dashboard.html for search results.
     */
    announceListState(count) {
        const container = document.getElementById('dashboard-layout');
        if (!container) return;
        let live = container.querySelector('.inbox-live-region');
        if (!live) {
            live = document.createElement('div');
            live.className = 'sr-only inbox-live-region';
            live.setAttribute('aria-live', 'polite');
            live.setAttribute('aria-atomic', 'true');
            container.appendChild(live);
        }
        const message = count === 1
            ? this.t('dashboard.inboxAnnounceOne', '1 link')
            : this.t('dashboard.inboxAnnounceCount', '{count} links', { count });
        // Only on change: repeating the same string does not re-announce in some
        // readers, and re-announcing an unchanged count on every poll would be
        // noise in the ones where it does.
        if (live.textContent !== message) {
            live.textContent = message;
        }
    }

    /**
     * The column headings over the rows, on line 1's grid: the tick and icon
     * tracks stay blank, then what, where and when. Where goes when Config ->
     * Inbox hides the address, as the rows' cell does.
     *
     * Each heading sorts: Title and Site by themselves, a second click turning
     * the order round; Added between newest and oldest first. The toolbar's
     * select follows. Snoozed keeps its wake order, so its headings are text.
     */
    renderColumnHeads() {
        const head = document.createElement('div');
        head.className = 'inbox-colhead lvs-colhead';
        const address = this.dash.settings?.inboxViewAddress || 'domain';
        const cells = [
            ['', ''],
            ['', ''],
            ['inbox-colhead-title', this.t('dashboard.inboxExportColTitle', 'Title'), 'title'],
        ];
        if (address !== 'hidden') {
            cells.push(['inbox-colhead-site', address === 'full'
                ? this.t('config.bmDetailsAddress', 'Address')
                : this.t('config.bmGroupBySite', 'Site'), 'domain']);
        }
        cells.push(['inbox-colhead-tags', this.t('dashboard.inboxColTags', 'Tags')]);
        cells.push(['inbox-colhead-when', this.t('dashboard.inboxExportColAdded', 'Added'), 'added']);
        const sortable = this.filter !== 'snoozed';
        // Site, Tags and Added take a drag handle; Title gives way (column-resize.js).
        const resizeId = { 'inbox-colhead-title': null, 'inbox-colhead-site': 'site', 'inbox-colhead-tags': 'tags', 'inbox-colhead-when': 'when' };
        const CR = window.ColumnResize;
        cells.forEach(([cls, label, key]) => {
            const span = document.createElement('span');
            if (cls) span.className = cls;
            if (!label) span.setAttribute('aria-hidden', 'true');
            const rid = CR ? resizeId[cls] : null;
            if (rid) span.classList.add('cr-col');
            if (CR && cls === 'inbox-colhead-title') span.setAttribute('data-cr-flex', '');
            if (!key || !sortable) {
                span.textContent = label;
                if (rid) span.appendChild(CR.handle('inbox', rid));
                head.appendChild(span);
                return;
            }
            const state = this.headingSortState(key);
            if (state) span.setAttribute('data-lvs-sort', state);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'lvs-colhead-sort';
            btn.setAttribute('data-inbox-sort-head', key);
            btn.textContent = label;
            btn.addEventListener('click', () => this.sortByHeading(key));
            span.appendChild(btn);
            if (rid) span.appendChild(CR.handle('inbox', rid));
            head.appendChild(span);
        });
        return head;
    }

    /**
     * Saved column widths (column-resize.js): --inbox-cols on the list's body,
     * read by the heading's grid and by every row's first line.
     */
    registerColumnResize(body) {
        const CR = window.ColumnResize;
        if (!CR) return;
        const base = ['1.1rem', '1.4rem', 'minmax(0, 1.6fr)', 'minmax(0, 1fr)', 'minmax(0, 1fr)', 'auto'];
        const ids = ['', '', 'title', 'site', 'tags', 'when'];
        const paint = (el, widths) => {
            if (!el) return;
            if (Object.keys(widths).length) el.style.setProperty('--inbox-cols', CR.template('inbox', base, ids));
            else el.style.removeProperty('--inbox-cols');
        };
        CR.register('inbox', {
            label: this.t('dashboard.resizeColumn', 'Resize column'),
            freeze: true,
            apply: (widths) => paint(document.querySelector('.inbox-colhead')?.parentElement, widths),
            refit: () => window.TagOfferRow?.fit([...document.querySelectorAll('.inbox-item-tagcell')],
                { tag: '.inbox-row-tag', more: '.inbox-row-tag--more' }),
        });
        paint(body, CR.get('inbox'));
    }

    /** 'ascending', 'descending', or '' when the list is not sorted by this heading. */
    headingSortState(key) {
        if (key === 'added') {
            if (this.sort === 'newest') return 'descending';
            return this.sort === 'oldest' ? 'ascending' : '';
        }
        if (this.sort !== key) return '';
        return this.sortDir === 'desc' ? 'descending' : 'ascending';
    }

    sortByHeading(key) {
        let patch;
        if (key === 'added') {
            patch = { sort: this.sort === 'newest' ? 'oldest' : 'newest', sortDir: 'asc' };
        } else if (this.sort === key) {
            patch = { sortDir: this.sortDir === 'desc' ? 'asc' : 'desc' };
        } else {
            patch = { sort: key, sortDir: 'asc' };
        }
        this.applyViewChange(patch, { via: 'heading', action: 'sort' });
        // The list was rebuilt; keep the keyboard on the heading it used.
        document.querySelector(`.inbox-colhead [data-inbox-sort-head="${key}"]`)?.focus();
    }

    createItemElement(item) {
        const d = this.dash;
        const card = document.createElement('article');
        // feed-row is the shared card; the unread edge is the shared modifier.
        // One line since the side panel came, so not the feed-row--grid columns.
        card.className = 'feed-row inbox-item' + (item.readAt ? ' is-read' : ' is-unread');
        card.dataset.inboxId = item.id;
        card.dataset.bookmarkUrl = item.url || '';
        card.dataset.inboxShareName = item.previewTitle || item.title || item.domain || '';
        card.tabIndex = -1;

        const fromDiscovery = item.source === 'discovery';
        // A proposal from app discovery is named after its container, not the
        // page title: "New app: Sonarr".
        const title = fromDiscovery
            ? this.t('discovery.inbox.title', 'New app: {name}', { name: item.title || item.containerName || '' })
            : (item.previewTitle || item.title || item.domain || item.url);
        // Config → Inbox: the site (as it was), the whole address, or none.
        const address = this.dash.settings?.inboxViewAddress || 'domain';
        const domain = address === 'hidden' ? ''
            : (address === 'full' ? this.formatUrlDisplay(item.url) : (item.domain || this.formatUrlDisplay(item.url)));
        const timeLabel = this.formatRelativeTime(item.addedAt);
        const addedLabel = this.formatAddedDate(item.addedAt);
        const snoozed = this.isSnoozed(item);
        if (snoozed) {
            card.classList.add('is-snoozed');
        }
        // A freshly-added item enriches its preview server-side; until that lands the
        // placeholder shows a "fetching preview" pulse rather than a bare link glyph.
        const enriching = this.isPreviewPending(item);
        // Icon like the health view: the stored favicon first (served from
        // /data/icons/), the preview image as a secondary, and the link glyph last.
        // The <img> carries the fallback chain in data-* so its error handler can
        // step down without re-rendering the row.
        const iconSrc = this.resolveIconSrc(item.icon);
        const previewSrc = String(item.previewImage || '').trim();
        let thumb;
        if (iconSrc || previewSrc) {
            const primary = iconSrc || previewSrc;
            const fallback = iconSrc && previewSrc ? previewSrc : '';
            thumb = `<div class="inbox-item-thumb" aria-hidden="true"><img class="inbox-item-thumb-img" src="${this.escape(primary)}" alt="" loading="lazy"${fallback ? ` data-fallback="${this.escape(fallback)}"` : ''}></div>`;
        } else {
            thumb = `<div class="inbox-item-thumb inbox-item-thumb--placeholder${enriching ? ' inbox-item-thumb--loading' : ''}" aria-hidden="true">🔗</div>`;
        }

        const checked = this.checkedIds.has(item.id);
        if (checked) {
            card.classList.add('is-checked');
        }
        // An article in a feed is announced by its own name; without one the row
        // is read as an unlabelled group and the title arrives a beat later.
        const titleId = `inbox-item-title-${item.id}`;
        card.setAttribute('aria-labelledby', titleId);
        // The row's glow (list-view-shell.css): unread stands out, the rest is quiet.
        const status = this.inboxRowStatus(item);
        if (status) card.setAttribute('data-lvs-status', status);

        /*
         * One line: what, where, when. The ways out of the inbox -- Open,
         * Promote, Keep -- are the side panel's buttons, as Open, Edit and
         * Re-check are in the Bookmarks view; the keys still work on the row.
         */
        const when = snoozed
            ? this.t('dashboard.inboxSnoozedUntil', 'Sleeping until {time}', { time: this.formatSnoozeWake(item.snoozedUntil) })
            : timeLabel;
        card.innerHTML = `
            <div class="inbox-item-line1">
                <label class="inbox-item-check">
                    <input type="checkbox" class="inbox-item-check-input"${checked ? ' checked' : ''}
                        aria-label="${this.escape(this.t('dashboard.inboxSelectItem', 'Select {title}', { title }))}">
                </label>
                ${thumb}
                ${fromDiscovery
                    ? this.discoveryTitleHtml(item, titleId)
                    : `<h3 class="inbox-item-title" id="${this.escape(titleId)}">${this.escape(title)}</h3>`}
                ${domain ? `<button type="button" class="inbox-item-domain inbox-item-domain-btn" data-inbox-domain="${this.escape(this.itemDomain(item))}">${this.escape(domain)}</button>` : ''}
                ${fromDiscovery ? this.discoveryActionsHtml() : this.rowTagsHtml(item)}
                <span class="inbox-item-when"${addedLabel && !snoozed ? ` title="${this.escape(this.t('dashboard.inboxAddedOn', 'Added on {date}', { date: addedLabel }))}"` : ''}>${this.escape(when)}</span>
            </div>
        `;

        // Icon fallback chain: if the favicon fails, drop to the preview image
        // (data-fallback); if that fails too — or there was none — show the link
        // glyph, matching the health view's icon fallback.
        const thumbImg = card.querySelector('.inbox-item-thumb-img');
        thumbImg?.addEventListener('error', () => {
            const fallback = thumbImg.getAttribute('data-fallback');
            if (fallback) {
                thumbImg.removeAttribute('data-fallback');
                thumbImg.src = fallback;
                return;
            }
            const slot = thumbImg.parentElement;
            thumbImg.remove();
            if (slot) {
                slot.classList.add('inbox-item-thumb--placeholder');
                slot.textContent = '🔗';
            }
        });

        const checkInput = card.querySelector('.inbox-item-check-input');
        // Shift extends from the last row ticked, so a contiguous run is two
        // clicks rather than one per row. Read on click (change carries no
        // modifier state) and applied in change, which still fires after it.
        let shiftHeld = false;
        checkInput?.addEventListener('click', (e) => { shiftHeld = e.shiftKey; });
        checkInput?.addEventListener('change', () => {
            if (shiftHeld && this.checkAnchorId && this.checkAnchorId !== item.id) {
                this.extendCheckedTo(item.id, checkInput.checked);
            } else {
                this.setChecked(item.id, checkInput.checked);
            }
            shiftHeld = false;
            this.checkAnchorId = item.id;
        });
        // The checkbox is inside the row, which opens on click — without this,
        // ticking a box would also launch the link.
        card.querySelector('.inbox-item-check')?.addEventListener('click', (e) => e.stopPropagation());

        card.querySelector('.inbox-item-domain-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const host = String(e.currentTarget.getAttribute('data-inbox-domain') || '').trim().toLowerCase();
            if (!host) {
                return;
            }
            // The patch carries the real hostname the user clicked, which must
            // never reach analytics (umami-analytics.js's no-PII contract).
            // action/props restore the historical 'inbox:filter' event name
            // and the static 'domain' marker, matching the domain select above.
            this.applyViewChange(
                { domainFilter: host, filter: 'all' },
                { via: 'domain-click', action: 'filter', props: { filter: 'domain' } },
            );
        });

        // Pointer-hover selection is handled once at the container level via
        // bindPointerNavigation (pointerover); a per-card mouseenter would be a
        // redundant second binding for the same behaviour.

        // A tag on offer, taken or turned down; the row's own click (select,
        // open the panel) does not follow.
        card.querySelector('[data-inbox-offer-add]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            void this.addRowOffers([[item, this.rowOffer(item)]]);
        });
        card.querySelector('[data-inbox-offer-refuse]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.refuseRowOffer(item);
        });
        card.querySelector('[data-inbox-offers-more]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            window.TagOfferRow?.openPopover(e.currentTarget, this.rowOffers(item), {
                t: (key, fallback) => this.t(key, fallback),
                onAdd: (offer) => void this.addRowOffers([[item, offer]]),
                onRefuse: (offer) => void this.dismissSuggestedTag(offer),
            });
        });

        card.querySelector('[data-inbox-discovery-promote]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            void this.promoteItem(item);
        });
        card.querySelector('[data-inbox-discovery-ignore]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            void this.ignoreDiscoveryItem(item);
        });

        card.addEventListener('click', (e) => {
            if (e.target.closest('.inbox-action-btn, .inbox-item-domain-btn, .inbox-item-check, .tag-offer, .tag-offer-more, a')) {
                return;
            }
            this.selectItemById(item.id);
            // Config → Inbox can have a click only select the row; an open
            // panel follows it either way.
            if (this.dash.settings?.inboxViewClick !== 'select' || this._drawer?.isOpen()) {
                this.openDrawer(item.id);
            }
        });
        card.addEventListener('dblclick', (e) => {
            if (e.target.closest('.inbox-action-btn')) {
                return;
            }
            e.preventDefault();
            // Open the link, or (Config → Inbox) its note, ready to type in.
            if (this.dash.settings?.inboxViewDblClick === 'note') this.openNote(item.id);
            else this.openItem(item);
        });

        d.contextMenu?.bindRow?.(card);

        return card;
    }

    /**
     * What a proposal from app discovery adds to its row: where it came from,
     * its kind, and the two answers -- Promote, or Ignore for good.
     */
    /**
     * A proposal from app discovery in the title column: the app's name, and
     * under it a pill that says where it came from, with its kind. The
     * heading keeps the whole "New app: …" for a screen reader.
     */
    discoveryTitleHtml(item, titleId) {
        const name = item.title || item.containerName || '';
        const kind = window.AppDiscoveryCard?.kindLabel?.(item.appKind)
            || this.t(`discovery.kind.${String(item.appKind || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`, item.appKind || 'Apps');
        const full = this.t('discovery.inbox.title', 'New app: {name}', { name });
        return `<div class="inbox-item-titlecell">
                <h3 class="inbox-item-title" id="${this.escape(titleId)}" aria-label="${this.escape(full)}">${this.escape(name)}</h3>
                <span class="inbox-item-discovery">
                    <span class="inbox-item-discovery-source">${this.escape(this.t('discovery.inbox.source', 'found on this server'))}</span>
                    <span class="inbox-item-discovery-kind">${this.escape(kind)}</span>
                </span>
            </div>`;
    }

    /** Its two answers, in the tags column: an app has no tags to offer yet. */
    discoveryActionsHtml() {
        return `<span class="inbox-item-discovery-actions">
                <button type="button" class="inbox-action-btn inbox-discovery-btn inbox-discovery-btn--primary" data-inbox-discovery-promote>${this.escape(this.t('discovery.inbox.promote', 'Promote'))}</button>
                <button type="button" class="inbox-action-btn inbox-discovery-btn" data-inbox-discovery-ignore>${this.escape(this.t('discovery.inbox.ignore', 'Ignore'))}</button>
            </span>`;
    }

    /** Ignore a proposal: the container is never proposed again. */
    async ignoreDiscoveryItem(item) {
        const d = this.dash;
        const name = item?.containerName;
        if (!name) return;
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            const res = await api('/api/discovery/ignore', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            });
            if (!res.ok) throw new Error(String(res.status));
        } catch {
            d.showNotification(this.t('discovery.inbox.ignoreFailed', 'Could not ignore this app'), 'error');
            return;
        }
        if (d.settings) {
            const list = Array.isArray(d.settings.discoveryIgnored) ? d.settings.discoveryIgnored : [];
            if (!list.includes(name)) d.settings.discoveryIgnored = [...list, name];
        }
        // After the list is read again: the one here still holds the proposal.
        if (this.isActiveView()) await this.loadAndRender({ refresh: true });
        else await this.refreshBadge();
        this.syncBadge();
    }

    /**
     * After a promoted proposal is saved: tie its container to the new
     * bookmark, so the Containers view and later runs know it has one.
     */
    async linkPromotedContainer(pageId, url) {
        const d = this.dash;
        const name = d._pendingDiscoveryLink;
        d._pendingDiscoveryLink = null;
        if (!name || !url) return;
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        try {
            const res = await api('/api/discovery/link', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, pageId: Number(pageId), url }),
            });
            if (!res.ok) return;
            const { key } = await res.json();
            if (d.settings && key) {
                d.settings.dockerBookmarkLinks = { ...(d.settings.dockerBookmarkLinks || {}), [name]: key };
            }
        } catch { /* the Containers drawer can still set the link by hand */ }
    }

    /**
     * The category a proposal's kind names on a page: one with that name
     * (any case), else a new one, made now so the form can preselect it.
     */
    async discoveryCategoryFor(pageId, label) {
        const d = this.dash;
        const name = String(label || '').trim();
        if (!name) return '';
        try {
            const res = await fetch(`/api/categories?page=${encodeURIComponent(pageId)}`, { cache: 'no-store' });
            const list = res.ok ? await res.json() : [];
            const hit = (Array.isArray(list) ? list : []).find((c) => String(c?.name || '').trim().toLowerCase() === name.toLowerCase());
            if (hit) return String(hit.id);
        } catch { /* fall through to creating it */ }
        const created = await d.structureCreate?.createCategoryFromForm?.(Number(pageId), name);
        if (!created || created.error) return '';
        // Made for this form only: closing it without a bookmark in it takes
        // the category away again (releaseDiscoveryCategory).
        d._pendingDiscoveryCategory = { pageId: Number(pageId), id: String(created.id) };
        return String(created.id);
    }

    /**
     * The form a found app opened has closed. A category made for it that is
     * still empty goes again: Cancel left an empty "Media" on the dashboard.
     */
    async releaseDiscoveryCategory() {
        const d = this.dash;
        const made = d._pendingDiscoveryCategory;
        d._pendingDiscoveryCategory = null;
        if (!made) return;
        try {
            const res = await fetch(`/api/bookmarks?page=${encodeURIComponent(made.pageId)}`, { cache: 'no-store' });
            if (!res.ok) return;
            const list = await res.json();
            if (!Array.isArray(list) || list.some((b) => String(b?.category ?? '') === made.id)) return;
        } catch {
            return;
        }
        await d.structureCreate?.removeEmptyCategory?.(made.pageId, made.id);
        if (Number(made.pageId) === Number(d.currentPageId) && !this.isActiveView()) {
            d.renderDashboard?.({ animate: false });
        }
    }

    /**
     * A tag chip is a filter you can click, and clicking the active one clears
     * it again -- the same shape as the domain button.
     */
    filterByTag(raw) {
        const tag = String(raw || '').trim().toLowerCase();
        if (!tag) return;
        this.tagFilter = this.tagFilter === tag ? '' : tag;
        this.filter = 'all';
        this.visibleLimit = 50;
        this.checkedIds.clear();
        // The anchor a Shift+click range counts from belongs to the selection
        // it was made in. Left standing across a filter change, a later
        // Shift+click ticked everything back to a row this view never showed.
        this.checkAnchorId = null;
        this.focusItemId = null;
        this._trackAction('filter', { filter: 'tag', via: 'tag-click' });
        this.syncUrlState();
        this.render();
        this.dash.pageNav?.updatePageTitle?.();
    }

    /* ── Side panel ────────────────────────────────────────────────────── */

    /** The side panel (dashboard-inbox-drawer.js), built on first use. */
    get drawer() {
        if (!this._drawer && typeof window.InboxDrawer === 'function') {
            this._drawer = new window.InboxDrawer(this);
        }
        return this._drawer;
    }

    itemById(id) {
        return (this.items || []).find((entry) => entry.id === id) || null;
    }

    /** Show one item in the side panel, selecting (and opening) its row. */
    openDrawer(id, { section = null } = {}) {
        const item = this.itemById(id);
        const drawer = this.drawer;
        if (!item || !drawer) return;
        if (id !== this.selectedItemId || this.openItemId !== id) this.selectItemById(id);
        drawer.open(item, { section });
    }

    /** The side panel on the item's note, with the caret in it. */
    openNote(id) {
        this.openDrawer(id, { section: 'note' });
        const input = this._drawer?.base?.panel?.querySelector('[data-inbox-note]');
        input?.focus({ preventScroll: true });
    }

    closeDrawer() {
        if (!this._drawer?.isOpen()) return;
        this._drawer.close();
        this.onDrawerClosed();
    }

    onDrawerClosed() {}

    /** Leaving the view: the panel lives on <body>, so it goes explicitly. */
    onLeaveDrawer() {
        this._drawer?.destroy();
        this._drawer = null;
    }

    openItem(item) {
        const url = String(item?.url || '').trim();
        if (!url) {
            return;
        }
        window.open(url, '_blank', 'noopener,noreferrer');
        // Opening a read link again wrote a fresh read stamp, a PATCH for
        // nothing that also moved the date the link was read.
        if (item.readAt) return;
        // The link is already open either way; only the read mark is in doubt,
        // so the row is updated when the write lands rather than optimistically.
        void this.markReadReporting(item.id).then((ok) => {
            if (ok) {
                this.applyItemReadLocally(item.id);
            }
        });
    }

    /** The kept-page bookmark an inbox item becomes: everything it carried. */
    keptBookmarkFor(item) {
        return {
            name: String(item.previewTitle || item.title || item.url).slice(0, 500),
            url: item.url,
            category: '',
            /*
             * Everything the inbox item had carries over.
             *
             * Keep used to send the name and the address alone, so
             * the note someone wrote while filing it and the tags
             * they gave it were dropped at the exact moment they
             * said "keep this" -- the one action that promises the
             * link is being held on to. The preview and the icon
             * ride along too: the inbox already fetched them, and
             * without them the Unsorted view asks the same sites
             * for the same answers again.
             */
            note: item.note || '',
            tags: Array.isArray(item.tags) ? item.tags : [],
            icon: item.icon || '',
            previewTitle: item.previewTitle || '',
            previewDesc: item.previewDesc || '',
            previewImage: item.previewImage || '',
        };
    }

    /**
     * The silent promote: "Keep" from inbox triage. Unlike promoteItem() this
     * never opens the bookmark form -- there is no category to choose, that is
     * the entire point of Unsorted. Resolves the Unsorted page id once per
     * session and caches it, matching bulkPromote's page-id-known model.
     */
    async keepItem(item) {
        const d = this.dash;
        // With keeping off there is nowhere for this to land.
        if (!this.keptEnabled()) return false;
        this._trackAction('keep');
        // Where the link is on screen *now*: the write below re-renders the
        // queue, and the row the flight starts from is gone by the time it
        // lands.
        const flightFrom = this.keepFlightSource(item);
        // The entry as it is now, for the undo: its id, when it was added,
        // whether it was read and when it wakes all go back as they were.
        const snapshot = JSON.parse(JSON.stringify(item));
        /*
         * Straight to where the rest of the site lives, when the reader asked
         * for that.
         *
         * Keeping is a decision postponed, and for a link from a site whose
         * other dozen links all sit in one category the postponement is
         * bookkeeping: the answer is already in the collection. With the
         * setting off -- the default -- nothing here changes, and a link the
         * collection says nothing about lands on the kept page either way.
         */
        if (d.settings?.keepAutoFile) {
            const filed = await this.autoFileKept(item);
            if (filed === 'cleanup-failed') return false;
            if (filed) return true;
        }
        try {
            if (!d._unsortedPageId) {
                const res = await fetch('/api/unsorted');
                if (!res.ok) throw new Error('unsorted lookup failed');
                const data = await res.json();
                d._unsortedPageId = data.page.id;
            }
            const doFetch = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
            const response = await doFetch('/api/bookmarks/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    page: d._unsortedPageId,
                    bookmark: this.keptBookmarkFor(item),
                }),
            });
            // A 409 is not a failure, it is the reason the inbox entry can go
            // -- but where the link already is decides what to say. On the
            // kept page itself it is kept, and the copy there is not this
            // call's to take back on undo. Filed on a real page it was never
            // waiting for a decision: the toast names the page instead of
            // sending the reader to a tab it is not on.
            let createdCopy = response.ok;
            if (response.status === 409) {
                const body = await response.json().catch(() => null);
                const conflict = body?.conflict || {};
                const onKept = body?.samePage === true
                    || Number(conflict.pageId) === Number(d._unsortedPageId);
                if (!onKept && body?.error === 'duplicate_url') {
                    const removed = await this.completePromote(item.id);
                    if (removed) this.announceAlreadyFiled(snapshot, conflict);
                    return removed;
                }
                createdCopy = false;
            } else if (!response.ok) {
                throw new Error('bookmark create failed');
            }
            // Off as soon as the link is safely kept, not after the reloads
            // below: on a large collection those take long enough that a
            // flight starting at the end reads as the click not having worked.
            this.startKeepFlight(flightFrom);
            // Keep is the one action that adds to the kept page, and nothing
            // else on this path reloads the bookmarks: Bookmarks → Unsorted
            // would not have it until the next reload.
            await d.loadAllBookmarks?.();
            this.syncBadge();
            if (!(await this.completePromote(item.id))) {
                return false;
            }
            this.announceKeep(snapshot, { createdCopy });
            return true;
        } catch (_error) {
            d.showNotification(this.t('dashboard.inboxKeepFailed', 'Could not keep this link'), 'error');
            return false;
        }
    }

    /* ── What Keep looks like ─────────────────────────────────────────────── */

    /**
     * The box the flight starts from: the triage card when it is up, the
     * row otherwise. Null when neither is on screen -- a keep from the row
     * menu of a row scrolled away still lands, it just does not fly.
     */
    keepFlightSource(item) {
        const card = document.querySelector('#inbox-triage-overlay .inbox-triage-card');
        const el = card || document.querySelector(`.inbox-item[data-inbox-id="${CSS.escape(String(item?.id || ''))}"]`);
        const rect = el?.getBoundingClientRect?.();
        if (!rect || rect.width < 1 || rect.height < 1) return null;
        return {
            left: rect.left, top: rect.top, width: rect.width, height: rect.height,
            title: item?.previewTitle || item?.title || item?.url || '',
        };
    }

    /**
     * Say where the link went, three ways at once.
     *
     * Keep took the row out of the queue and said nothing, so the link simply
     * vanished and where it had gone was a tab the reader had to know to look
     * at. Now a copy of the row flies to that tab, the count there steps up,
     * and a toast names the place -- with the way back on it, because a keep
     * made with one key is a keep made by accident often enough.
     */
    startKeepFlight(from) {
        const target = this.keepFlightTarget();
        if (from && target) this.flyToKept(from, target);
        else this.bumpKeptCounters();
    }

    /** The words, once the queue has caught up with the keep. */
    announceKeep(item, { createdCopy = true } = {}) {
        const d = this.dash;
        d.showNotification(
            this.t('dashboard.inboxKeptToast', 'Kept — in Bookmarks → Unsorted'),
            'success',
            {
                duration: 6000,
                undoCallback: () => this.undoKeep(item, { createdCopy }),
            }
        );
    }

    /**
     * Keep on a link the collection already has on a page: the inbox entry
     * goes, nothing is kept, and the toast says where the link lives. Undo
     * puts the entry back in the queue and touches nothing else.
     */
    announceAlreadyFiled(item, conflict = {}) {
        const d = this.dash;
        const place = conflict.pageName || String(conflict.pageId || '');
        d.showNotification(
            place
                ? this.t('dashboard.inboxKeepAlreadyFiled', 'Already filed on {page}', { page: place })
                : this.t('dashboard.inboxKeepAlreadyFiledSomewhere', 'Already filed on a page'),
            'info',
            {
                duration: 6000,
                undoCallback: () => this.undoKeep(item, { createdCopy: false }),
            }
        );
    }

    /** Where the flight lands: the triage card's own counter, else the tab. */
    keepFlightTarget() {
        const inCard = document.querySelector('#inbox-triage-overlay .inbox-triage-kept-count');
        if (inCard) return inCard;
        // Kept links wait in Bookmarks → Unsorted: the row flies to its icon.
        return document.querySelector('.library-link-anchor, .library-link a') || null;
    }

    flyToKept(from, target) {
        this.flyTo(from, target, () => this.bumpKeptCounters());
    }

    /**
     * A copy of a row, flying from where it was to where it went.
     *
     * Keep sends a row to the Bookmarks icon, where Unsorted is. `land` runs
     * when it arrives, or straight away when there is nothing to animate.
     */
    flyTo(from, target, land) {
        const to = target?.getBoundingClientRect?.();
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        if (!from || !to || reduced || !to.width || typeof document.body.animate !== 'function') {
            land?.();
            return;
        }
        const ghost = document.createElement('div');
        ghost.className = 'keep-flight';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.textContent = from.title;
        Object.assign(ghost.style, {
            left: `${from.left}px`,
            top: `${from.top}px`,
            width: `${from.width}px`,
            height: `${Math.min(from.height, 64)}px`,
        });
        document.body.appendChild(ghost);
        const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
        const dy = (to.top + to.height / 2) - (from.top + Math.min(from.height, 64) / 2);
        const animation = ghost.animate([
            { transform: 'translate(0, 0) scale(1)', opacity: 0.95 },
            { transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 24}px) scale(0.6)`, opacity: 0.85, offset: 0.55 },
            { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0.2 },
        ], { duration: 620, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' });
        const done = () => {
            ghost.remove();
            land?.();
        };
        animation.onfinish = done;
        animation.oncancel = done;
    }

    /** One element steps up, visibly. */
    bump(el) {
        if (!el) return;
        el.classList.remove('is-bumped');
        // A reflow between the two, so a second move in quick succession
        // bumps again rather than finding the class already set.
        void el.offsetWidth;
        el.classList.add('is-bumped');
        setTimeout(() => el.classList.remove('is-bumped'), 900);
    }

    /** The count the link landed in steps up, visibly. */
    bumpKeptCounters() {
        const counts = [
            document.querySelector('#inbox-triage-overlay .inbox-triage-kept-count'),
        ].filter(Boolean);
        const total = (this.dash.unsortedBookmarks || []).length;
        counts.forEach((el) => {
            if (el.classList.contains('inbox-triage-kept-count')) {
                el.textContent = this.t('dashboard.inboxTriageKeptCount', `Kept ${total}`, { count: total });
            }
            this.bump(el);
        });
    }

    /**
     * Take a keep back: the link returns to the queue with what was written
     * about it, and leaves the kept page.
     */
    async undoKeep(item, { createdCopy = true } = {}) {
        const d = this.dash;
        const fetcher = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const headers = { 'Content-Type': 'application/json' };
        try {
            /*
             * The entry itself comes back, as the bulk undo does it. Added anew
             * it had a new id and today's date, lost when it was read or would
             * wake, counted as a new "added", and at the cap pushed an old link
             * out; with entries kept after promote it was only marked read, so
             * the add was refused and the link stayed read.
             */
            if (this.dash.settings?.inboxDeleteAfterPromote === false && item.id) {
                if (!item.readAt) await this.markUnread(item.id);
            } else if (item.id) {
                // Throws on a full inbox: the kept copy is then the only one,
                // and must stay.
                await this.restoreItem(item);
            } else {
                const added = await this._inboxWrite('/api/inbox', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        url: item.url,
                        title: item.title || item.previewTitle || '',
                        note: item.note || '',
                        tags: Array.isArray(item.tags) ? item.tags : [],
                        source: item.source || 'keep-undo',
                    }),
                });
                if (!added.ok) {
                    const body = await added.json().catch(() => null);
                    if (!(added.status === 409 && body?.error === 'duplicate_url')) {
                        throw new Error(`inbox HTTP ${added.status}`);
                    }
                }
            }
            // Only the copy this keep made: one that was already on the kept
            // page, with its own note and tags, was there before and stays.
            if (createdCopy) {
                const pageId = Number(d._unsortedPageId) || 999999;
                await fetcher('/api/bookmarks', {
                    method: 'DELETE',
                    headers,
                    body: JSON.stringify({ page: pageId, bookmark: { url: item.url } }),
                });
            }
            await d.loadAllBookmarks?.();
            this.syncBadge();
            if (this.isActiveView()) await this.loadAndRender({ refresh: true });
        } catch {
            d.showNotification(this.t('dashboard.inboxKeepUndoFailed', 'Could not take the keep back'), 'error');
        }
    }

    async promoteItem(item) {
        // A second click while the first still looks up the category made
        // that category twice.
        if (this._promoting) return;
        this._promoting = true;
        try {
            await this.promoteItemNow(item);
        } finally {
            this._promoting = false;
        }
    }

    async promoteItemNow(item) {
        const d = this.dash;
        // The inbox's main conversion: a captured link becoming a real bookmark.
        this._trackAction('promote');
        const handler = d.searchComponent?.commandsComponent?.newCommandHandler
            || await d.newBookmarkHandler?.();
        if (!handler) {
            d.showNotification(this.t('dashboard.inboxPromoteFailed', 'Could not open bookmark form'), 'error');
            return;
        }
        d._pendingInboxPromoteId = item.id;
        const options = {
            url: item.url,
            name: item.previewTitle || item.title || '',
            note: item.note || '',
            // The tags given in the queue, by hand or by a suggestion chip.
            // Left out, the form opened with an empty field and the save
            // dropped them unless the reader typed them in again.
            tags: Array.isArray(item.tags) ? item.tags : [],
        };
        d._pendingDiscoveryLink = null;
        d._pendingDiscoveryCategory = null;
        if (item.source === 'discovery') {
            // A found app: its container's name, its kind as the category on
            // the page last viewed, its set icon, and a status check.
            const pageId = Number(d.currentPageId) || 1;
            const kind = window.AppDiscoveryCard?.kindLabel?.(item.appKind)
                || this.t(`discovery.kind.${String(item.appKind || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`, item.appKind || 'Apps');
            options.name = item.title || item.containerName || options.name;
            options.pageId = pageId;
            options.category = await this.discoveryCategoryFor(pageId, kind);
            options.icon = item.icon || '';
            options.checkStatus = true;
            d._pendingDiscoveryLink = item.containerName || null;
            d._pendingInboxPromoteId = item.id;
        }
        handler.openModal(options);
    }

    /**
     * Fire-and-forget a one-off server-side health check for a just-created
     * bookmark URL (used after an inbox promote). The server pings the URL and
     * writes the result into the health cache so the Health view reflects it
     * immediately instead of showing the bookmark as unchecked/missing. Failures
     * are swallowed — this is a best-effort nicety, not part of the promote.
     */
    triggerHealthCheckForUrl(url) {
        const target = String(url || '').trim();
        if (!target) {
            return;
        }
        const doFetch = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        Promise.resolve()
            .then(() => doFetch('/api/health/check-url', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: target }),
            }))
            .catch(() => {});
    }

    /**
     * Clear the inbox entry once its bookmark exists. True when the entry is
     * gone (or is meant to stay, read). False when the delete failed: the
     * bookmark is saved, and the caller must not report the link as kept
     * out of the inbox while it is still there.
     */
    async completePromote(id, { skipRender = false } = {}) {
        if (this.dash.settings?.inboxDeleteAfterPromote === false) {
            // Best-effort: the entry stays by choice, and a failed read mark
            // is not worth turning a successful promote into an error.
            try {
                await this.markRead(id);
                if (!skipRender && this.isActiveView()) this.applyItemReadLocally(id);
            } catch { /* the promote itself succeeded */ }
            return true;
        }
        try {
            await this.deleteItem(id, { reason: 'promote' });
        } catch {
            if (!skipRender) {
                this.dash.showNotification(
                    this.t('dashboard.inboxPromoteCleanupFailed', 'Saved as a bookmark, but it could not be removed from the Inbox'),
                    'error');
            }
            return false;
        }
        if (!skipRender && this.isActiveView()) {
            try {
                await this.loadAndRender();
            } catch { /* the entry is gone; the list catches up on the next load */ }
        }
        return true;
    }

    /**
     * Add or edit the note on an item. The backend already stores a per-item note
     * (PATCH /api/inbox), it just had no way in from the list. clearNote=1 lets an
     * emptied field actually blank the note rather than being ignored as "unset".
     */
    async editNote(item, options = {}) {
        if (!item) {
            return;
        }
        const current = String(item.note || '');
        let next = current;
        do {
            next = await this.promptNote(next);
            if (next === null || next === current) {
                return;
            }
            // Refused or failed: the dialog again, with what was typed in it.
        } while (!(await this.saveNote(item, next, options)));
    }

    /**
     * Store a note: the dialog's and the side panel's, which edits it in
     * place. quiet: no toast, for a save the panel shows by itself.
     */
    async saveNote(item, next, options = {}) {
        if (!item) return false;
        const clearParam = next.trim() === '' ? '?clearNote=1' : '';
        try {
            const res = await this._inboxWrite(`/api/inbox${clearParam}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: item.id, note: next }),
            });
            if (res.status === 400) {
                // The server says what is wrong with it: too long.
                const reason = await window.nextDashErrorText?.(res);
                this.dash.showNotification(reason
                    || this.t('dashboard.inboxNoteFailed', 'Could not save the note'), 'error');
                return false;
            }
            if (!res.ok) {
                throw new Error(`note HTTP ${res.status}`);
            }
            const stored = this.items.find((entry) => entry.id === item.id);
            if (stored) {
                stored.note = next.trim();
            }
            if (this.isActiveView()) {
                if (options.skipRender) {
                    this.syncItemNoteInFeed(item.id);
                } else {
                    this.render();
                }
            }
            if (!options.quiet) {
                this.dash.showNotification(
                    next.trim()
                        ? this.t('dashboard.inboxNoteSaved', 'Note saved')
                        : this.t('dashboard.inboxNoteCleared', 'Note removed'),
                    'success',
                    { duration: 2500 }
                );
            }
            return true;
        } catch {
            this.dash.showNotification(this.t('dashboard.inboxNoteFailed', 'Could not save the note'), 'error');
            return false;
        }
    }

    /**
     * Edit a row's tags.
     *
     * A comma-separated field rather than the bookmark tag popover: an inbox
     * item is undecided by definition, so there is rarely an existing tag list
     * to pick from, and typing two words beats opening a chooser that is empty
     * for most people.
     */
    async editTags(item) {
        if (!item) return;
        const current = (Array.isArray(item.tags) ? item.tags : []).join(', ');
        const next = await this.promptTags(current, { items: [item] });
        if (next === null) return;

        const tags = next.split(',')
            .map((tag) => tag.trim().toLowerCase())
            .filter((tag, i, all) => tag && all.indexOf(tag) === i);
        if (tags.join(',') === (Array.isArray(item.tags) ? item.tags : []).join(',')) {
            return;
        }

        try {
            const res = await this._inboxWrite('/api/inbox', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                // Sent even when empty: the server takes a null/absent tags field
                // as "unchanged", so clearing every tag has to send [].
                body: JSON.stringify({ id: item.id, tags }),
            });
            if (!res.ok) throw new Error(`tags HTTP ${res.status}`);
            const stored = this.items.find((entry) => entry.id === item.id);
            if (stored) stored.tags = tags;
            if (this.isActiveView()) this.render();
            this.dash.showNotification(
                tags.length
                    ? this.t('dashboard.inboxTagsSaved', 'Tags saved')
                    : this.t('dashboard.inboxTagsCleared', 'Tags removed'),
                'success',
                { duration: 2000 }
            );
        } catch {
            this.dash.showErrorNotification?.(
                this.t('dashboard.inboxTagsFailed', 'Could not save tags')
            );
        }
    }

    /**
     * The tags dialog, for one link or a ticked selection (`items`).
     *
     * It offers what the bookmark form offers: tags that already exist as you
     * type (TagAutocomplete), and the suggestion engine's chips for the links
     * being tagged (TagSuggestLive / TagSuggestChips). Taking a chip writes it
     * into the field rather than saving, so the dialog stays the one place
     * where the change is decided. The chips sit above the field: the
     * completion list opens below it on focus and would cover them.
     */
    promptTags(current, { label: labelText = '', items = [] } = {}) {
        const modal = window.AppModal;
        if (!modal || typeof modal.show !== 'function') {
            const value = window.prompt(this.t('dashboard.inboxTagsPrompt', 'Tags'), current);
            return Promise.resolve(value === null ? null : value);
        }
        return new Promise((resolve) => {
            const label = this.escape(labelText
                || this.t('dashboard.inboxTagsLabel', 'Tags for this link, separated by commas'));
            const placeholder = this.escape(this.t('dashboard.inboxTagsPlaceholder', 'reading, work, later'));
            let input = null;
            const done = (value) => {
                if (input && typeof TagAutocomplete !== 'undefined') TagAutocomplete.detach(input);
                resolve(value);
            };
            modal.show({
                title: this.t('dashboard.inboxTagsTitle', 'Inbox tags'),
                htmlMessage: `
                    <label class="inbox-note-modal-label" for="inbox-tags-modal-input">${label}</label>
                    <span id="inbox-tags-modal-suggest" class="tag-suggest-chips inbox-tags-modal-suggest" hidden></span>
                    <input id="inbox-tags-modal-input" class="inbox-note-modal-input" type="text" placeholder="${placeholder}">
                `,
                confirmText: this.t('dashboard.inboxTagsSave', 'Save tags'),
                cancelText: this.t('dashboard.healthCancel', 'Cancel'),
                initialFocusSelector: '#inbox-tags-modal-input',
                onConfirm: () => done(input ? input.value : ''),
                onCancel: () => done(null),
            });
            input = document.getElementById('inbox-tags-modal-input');
            if (!input) return;
            input.value = current;
            this.attachTagAutocomplete(input);
            this.renderTagDialogSuggestions(document.getElementById('inbox-tags-modal-suggest'), input, items);
        });
    }

    /**
     * Every tag in use, on bookmarks and in the inbox, plus what is typed --
     * the same pool the bookmark form completes from.
     */
    attachTagAutocomplete(input) {
        if (typeof TagAutocomplete === 'undefined') return;
        const d = this.dash;
        const pool = new Set();
        (d.allBookmarks?.length ? d.allBookmarks : d.bookmarks ?? [])
            .forEach((bm) => (bm.tags || []).forEach((tag) => pool.add(String(tag).toLowerCase())));
        (this.items || []).forEach((entry) => (entry.tags || []).forEach((tag) => pool.add(String(tag).toLowerCase())));
        TagAutocomplete.attach(input, () => {
            input.value.split(',').map((tag) => tag.trim().replace(/^-/, '').toLowerCase()).filter(Boolean)
                .forEach((tag) => pool.add(tag));
            return [...pool];
        });
    }

    /**
     * The engine's offers for the links in the dialog. For a selection, each
     * link's top offers are pooled and the ones most links share come first --
     * the same pooling the selection's Suggest popover uses.
     */
    renderTagDialogSuggestions(host, input, items) {
        const live = window.TagSuggestLive;
        const chips = window.TagSuggestChips;
        if (!host || !live || !chips || !items.length) return;
        const typedTags = () => input.value.split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean);
        const draw = () => {
            const byTag = new Map();
            items.forEach((entry) => {
                live.forInboxItem(this.dash, entry).slice(0, 2).forEach((offer) => {
                    const seen = byTag.get(offer.tag);
                    if (seen) seen.count += 1;
                    else byTag.set(offer.tag, { offer, count: 1 });
                });
            });
            const typed = new Set(typedTags());
            const offers = [...byTag.values()]
                .sort((a, b) => b.count - a.count)
                .map((entry) => entry.offer)
                .filter((offer) => !typed.has(offer.tag));
            chips.render(host, offers, {
                limit: items.length > 1 ? 5 : 3,
                label: this.t('config.tagSuggestLabel', 'suggested'),
                t: (key, fallback, params) => this.t(key, fallback, params),
                onAccept: (tag) => {
                    const tags = typedTags();
                    if (!tags.includes(tag)) tags.push(tag);
                    input.value = tags.join(', ');
                    input.focus();
                    draw();
                },
                onRefuse: (offer) => {
                    void window.TagSuggestChips.refuse(this.dash, offer, { onUpdated: draw });
                },
            });
        };
        draw();
    }

    /** Textarea modal → the entered note, or null if the user cancelled. */
    promptNote(current) {
        const modal = window.AppModal;
        if (!modal || typeof modal.show !== 'function') {
            const value = window.prompt(this.t('dashboard.inboxNotePrompt', 'Note'), current);
            return Promise.resolve(value === null ? null : value);
        }
        return new Promise((resolve) => {
            const label = this.escape(this.t('dashboard.inboxNoteLabel', 'Add a note for this link'));
            const placeholder = this.escape(this.t('dashboard.inboxNotePlaceholder', 'Why you saved it, what to do with it…'));
            modal.show({
                title: this.t('dashboard.inboxNoteTitle', 'Inbox note'),
                htmlMessage: `
                    <label class="inbox-note-modal-label" for="inbox-note-modal-input">${label}</label>
                    <textarea id="inbox-note-modal-input" class="inbox-note-modal-input" rows="4" placeholder="${placeholder}"></textarea>
                `,
                confirmText: this.t('dashboard.inboxNoteSave', 'Save note'),
                cancelText: this.t('dashboard.healthCancel', 'Cancel'),
                initialFocusSelector: '#inbox-note-modal-input',
                onConfirm: () => {
                    const input = document.getElementById('inbox-note-modal-input');
                    resolve(input ? input.value : '');
                },
                onCancel: () => resolve(null),
            });
            // htmlMessage sets innerHTML but a textarea's value can't be expressed as
            // an attribute reliably (newlines, quotes), so seed it after mount.
            const input = document.getElementById('inbox-note-modal-input');
            if (input) {
                input.value = current;
            }
        });
    }

    /**
     * Name the download after everything that decided its contents.
     *
     * The filter and the site were in the name and the search term was not, so
     * two exports of two different lists — a search and the same view without it
     * — landed in the downloads folder under one name, the second as "(1)".
     */
    exportFileName(ext) {
        const slug = (value) => String(value || '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 24);
        const parts = ['nextdash-inbox', this.filter];
        const domain = slug(this.domainFilter);
        if (domain) parts.push(domain);
        const tag = slug(this.tagFilter);
        if (tag) parts.push(`tag-${tag}`);
        const query = slug(this.searchQuery);
        if (query) parts.push(`q-${query}`);
        parts.push(new Date().toISOString().slice(0, 10));
        return `${parts.filter(Boolean).join('-')}.${ext}`;
    }

    csvField(value) {
        let text = String(value ?? '');
        if (/^[=+\-@\t\r]/.test(text)) {
            text = `'${text}`;
        }
        return `"${text.replace(/"/g, '""')}"`;
    }

    downloadExportFile(filename, content, mime) {
        try {
            const blob = new Blob([content], { type: mime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            console.error('inbox export failed', error);
            this.dash.showNotification?.(
                this.t('dashboard.inboxExportFailed', 'Could not create the export file.'),
                'error'
            );
        }
    }

    exportFilteredCsv() {
        const items = this.getFilteredItems();
        if (!items.length) {
            this.dash.showNotification?.(
                this.t('dashboard.inboxExportEmpty', 'Nothing to export in this view.'),
                'info'
            );
            return;
        }
        const header = [
            this.t('dashboard.inboxExportColTitle', 'Title'),
            this.t('dashboard.inboxExportColUrl', 'URL'),
            this.t('dashboard.inboxExportColDomain', 'Domain'),
            this.t('dashboard.inboxExportColDescription', 'Description'),
            this.t('dashboard.inboxExportColNote', 'Note'),
            this.t('dashboard.inboxExportColTags', 'Tags'),
            this.t('dashboard.inboxExportColAdded', 'Added'),
            this.t('dashboard.inboxExportColRead', 'Read'),
            this.t('dashboard.inboxExportColSnoozedUntil', 'Snoozed until'),
            this.t('dashboard.inboxExportColSource', 'Source'),
        ];
        const rows = items.map((item) => [
            item.previewTitle || item.title || '',
            item.url || '',
            this.itemDomain(item),
            item.previewDesc || '',
            item.note || '',
            (Array.isArray(item.tags) ? item.tags : []).join(' '),
            item.addedAt ? new Date(item.addedAt).toISOString() : '',
            item.readAt ? new Date(item.readAt).toISOString() : '',
            item.snoozedUntil ? new Date(item.snoozedUntil).toISOString() : '',
            item.source || '',
        ]);
        const csv = '﻿' + [header, ...rows]
            .map((row) => row.map((cell) => this.csvField(cell)).join(','))
            .join('\r\n');
        this.downloadExportFile(this.exportFileName('csv'), csv, 'text/csv;charset=utf-8');
        this._trackAction('export-csv', { size: this._countBucket(items.length) });
    }

    exportFilteredJson() {
        const items = this.getFilteredItems();
        if (!items.length) {
            this.dash.showNotification?.(
                this.t('dashboard.inboxExportEmpty', 'Nothing to export in this view.'),
                'info'
            );
            return;
        }
        const payload = items.map((item) => ({
            id: item.id,
            url: item.url,
            title: item.title || '',
            previewTitle: item.previewTitle || '',
            domain: this.itemDomain(item),
            previewDesc: item.previewDesc || '',
            note: item.note || '',
            tags: Array.isArray(item.tags) ? item.tags : [],
            addedAt: item.addedAt || 0,
            readAt: item.readAt || 0,
            snoozedUntil: item.snoozedUntil || 0,
            source: item.source || '',
        }));
        this.downloadExportFile(
            this.exportFileName('json'),
            `${JSON.stringify(payload, null, 2)}\n`,
            'application/json;charset=utf-8'
        );
        this._trackAction('export-json', { size: this._countBucket(items.length) });
    }

    /**
     * Open a file picker and read an exported inbox back in.
     *
     * The export was one-way: a list could leave as JSON and had no way back, so
     * moving an inbox between installs, or restoring one without a full backup,
     * was not possible. Accepts what exportFilteredJson writes, and a bare array
     * of {url, title, …} with it, since that is what a hand-written list is.
     */
    openImportPicker() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json,.json';
        input.style.display = 'none';
        input.addEventListener('change', () => {
            const file = input.files?.[0];
            input.remove();
            if (file) void this.importFromFile(file);
        });
        document.body.appendChild(input);
        input.click();
    }

    /** Rows out of an import file, or null when the file is not one. */
    parseImportPayload(text) {
        let data;
        try {
            data = JSON.parse(text);
        } catch {
            return null;
        }
        const rows = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : null);
        if (!rows) return null;
        // Unix ms, or 0 for a list without dates.
        const stamp = (value) => {
            const ms = Math.trunc(Number(value));
            return Number.isSafeInteger(ms) && ms > 0 ? ms : 0;
        };
        return rows
            .map((row) => ({
                url: String(row?.url || '').trim(),
                title: String(row?.title || row?.previewTitle || '').trim(),
                note: String(row?.note || '').trim(),
                tags: Array.isArray(row?.tags) ? row.tags.map((tag) => String(tag)) : [],
                addedAt: stamp(row?.addedAt),
                readAt: stamp(row?.readAt),
                snoozedUntil: stamp(row?.snoozedUntil),
                source: 'import',
            }))
            .filter((row) => row.url);
    }

    async importFromFile(file) {
        const text = await file.text().catch(() => '');
        const rows = this.parseImportPayload(text);
        if (!rows) {
            this.dash.showNotification?.(
                this.t('dashboard.inboxImportInvalid', 'That file is not an inbox export.'),
                'error'
            );
            return;
        }
        if (!rows.length) {
            this.dash.showNotification?.(
                this.t('dashboard.inboxImportEmpty', 'No links in that file.'),
                'info'
            );
            return;
        }
        const confirmed = await this.confirm(
            this.t('dashboard.inboxImport', 'Import'),
            this.t('dashboard.inboxImportConfirm', 'Add {count} links from {name} to the inbox?', {
                count: rows.length,
                name: file.name,
            })
        );
        if (!confirmed) return;

        this._trackAction('import', { size: this._countBucket(rows.length) });
        let added = 0;
        let duplicates = 0;
        let failed = 0;
        let evicted = 0;
        // The first of two rows with one address is the one that goes in, as
        // the server decides it; the list is sent from the end.
        const seen = new Set();
        const send = this.dash.settings?.inboxDedupeUrls === false ? rows : rows.filter((row) => {
            const key = row.url.replace(/#.*$/, '').replace(/\/$/, '');
            if (seen.has(key)) {
                duplicates += 1;
                return false;
            }
            seen.add(key);
            return true;
        });
        // Last row first: of links with the same date, or none, the one added
        // last is on top, so the list keeps the order of the file.
        for (const row of send.slice().reverse()) {
            // One at a time and in order: there is no bulk endpoint. The inbox
            // has no cap, except in the public demo (demoInboxLimit), where an
            // add at the limit pushes the oldest link out; counted, so the
            // summary does not claim a clean import there.
            try {
                const res = await this._inboxWrite('/api/inbox', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(row),
                });
                if (res.ok) {
                    added += 1;
                    const body = await res.json().catch(() => ({}));
                    evicted += Number(body?.evicted) || 0;
                    continue;
                }
                const body = await res.json().catch(() => ({}));
                if (body?.error === 'duplicate_url') {
                    duplicates += 1;
                } else {
                    failed += 1;
                }
            } catch {
                failed += 1;
            }
        }

        await this.loadAndRender({ refresh: true });
        this.dash.pageNav?.updateInboxTabBadge?.();

        // One line that accounts for every row in the file, rather than a bare
        // "done" over an import that skipped half of it.
        const parts = [this.t('dashboard.inboxImportAdded', '{count} added', { count: added })];
        if (duplicates) {
            parts.push(this.t('dashboard.inboxImportDuplicates', '{count} already here', { count: duplicates }));
        }
        if (failed) {
            parts.push(this.t('dashboard.inboxImportFailed', '{count} failed', { count: failed }));
        }
        if (evicted) {
            parts.push(this.t('dashboard.inboxImportEvicted', '{count} oldest removed to make room', { count: evicted }));
        }
        this.dash.showNotification?.(parts.join(' · '), failed || evicted ? 'warning' : 'success');
    }

    highlightItem(id) {
        const card = document.querySelector(`[data-inbox-id="${CSS.escape(String(id))}"]`);
        if (!card) {
            return;
        }
        card.classList.add('inbox-item--highlight', 'feed-row--highlight');
        card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        setTimeout(() => card.classList.remove('inbox-item--highlight', 'feed-row--highlight'), 1800);
    }
}
