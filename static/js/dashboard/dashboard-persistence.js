/**
 * Pending bookmark/category saves and order flush.
 */
class DashboardPersistence {
    constructor(dashboard) {
        this.dash = dashboard;
        /*
         * A save the server refused because the page changed somewhere else
         * (write-api.js, nextDashPageRevs). The save's own handler has put
         * this tab's change back and said so; what is left is to show the
         * page as it now is.
         */
        window.addEventListener('nextdash:page-stale', (event) => {
            const pageId = Number(event?.detail?.pageId);
            if (!Number.isFinite(pageId)) return;
            // The page the toast's "Show history" opens (pageStaleToastAction).
            this._lastStalePageId = pageId;
            this.dash.data?.invalidatePageDataCache?.(pageId);
            this.reloadStalePage(pageId);
        });
    }

    /*
     * One reload for however many saves were refused, and only once they have
     * all been answered. A drag sends two saves, the second waiting on the
     * first; both are refused. Loading a page first waits for a save still on
     * its way, and a refused one rejects: the reload started from the first
     * refusal waited on the second save, was thrown out with it, and the page
     * stayed as it was while the message said it had been loaded again.
     */
    reloadStalePage(pageId) {
        clearTimeout(this._staleReloadTimer);
        this._staleReloadTimer = setTimeout(async () => {
            const d = this.dash;
            for (let attempt = 0; attempt < 3; attempt += 1) {
                await Promise.resolve(d._bookmarkOrderSaveInFlight).catch(() => {});
                await Promise.resolve(d._categoryOrderSaveInFlight).catch(() => {});
                if (pageId !== Number(d.currentPageId)) return;
                const loaded = await Promise.resolve(
                    d.data?.loadPageBookmarks?.(pageId, { forceFetch: true, quiet: true, skipInlineEditConfirm: true })
                ).catch(() => false);
                if (loaded) return;
                await new Promise((resolve) => setTimeout(resolve, 400));
            }
        }, 150);
    }

    /** The message for a save refused because the page changed elsewhere. */
    pageChangedElsewhereMessage() {
        return this.dash.formatDashboardLabel(
            'pageChangedElsewhere',
            {},
            'This page was changed somewhere else and has been loaded again. Make your change once more.'
        );
    }

    /*
     * The toast that says a save was refused offers the page's history: what
     * the other device changed, and the state from before it, are both there.
     * Asked by showNotification for every error toast; only the one that
     * carries pageChangedElsewhereMessage() gets the action.
     */
    pageStaleToastAction(message) {
        if (typeof message !== 'string' || !message.includes(this.pageChangedElsewhereMessage())) return null;
        const pageId = Number(this._lastStalePageId) || Number(this.dash.currentPageId);
        if (!Number.isFinite(pageId) || pageId <= 0 || pageId === 999999) return null;
        const key = 'dashboard.pageHistoryShow';
        const label = this.dash.language?.t?.(key);
        return {
            label: label && label !== key ? label : 'Show history',
            run: () => { void this.openPageHistory(pageId); },
        };
    }

    /** The history of a page (dashboard-page-history.js, loaded on first use). */
    async openPageHistory(pageId = Number(this.dash.currentPageId)) {
        // Its rows are drawn with the Config list styles, in the views bundle.
        await Promise.resolve(window.ViewStyles?.ensureViewStyles?.()).catch(() => {});
        if (typeof window.DashboardPageHistory !== 'function') {
            await window.LazyScript.loadScriptOnce('js/dashboard/dashboard-page-history.js', 'dashboardPageHistory',
                () => typeof window.DashboardPageHistory === 'function');
        }
        if (!this._pageHistory) this._pageHistory = new window.DashboardPageHistory(this.dash);
        return this._pageHistory.open(pageId);
    }

    /**
     * The page as a picture to share (dashboard-postcard.js, with its redaction
     * module, loaded on first use). The picture is made from a copy of the
     * page; nothing here touches the live grid.
     */
    async openPostcard() {
        await Promise.resolve(window.ViewStyles?.ensureViewStyles?.()).catch(() => {});
        const load = window.LazyScript.loadScriptOnce;
        if (typeof window.ShareRedact?.apply !== 'function') {
            await load('js/share-redact.js', 'shareRedact', () => typeof window.ShareRedact?.apply === 'function');
        }
        if (typeof window.DashboardPostcard !== 'function') {
            await load('js/dashboard/dashboard-postcard.js', 'dashboardPostcard',
                () => typeof window.DashboardPostcard === 'function');
        }
        if (!this._postcard) this._postcard = new window.DashboardPostcard(this.dash);
        return this._postcard.open();
    }

    async flushPendingDashboardSaves() {
        const d = this.dash;
        await d.flushPendingBookmarkSave();
        await this.flushPendingPreviewSave();
        await d.flushPendingCategorySave();
        await d.renderCore?.flushPendingBlockOrderSave?.();
    }


    async flushPendingPreviewSave() {
        const d = this.dash;
        if (!d.pendingPreviewSave) {
            return;
        }
        clearTimeout(d.pendingPreviewSave);
        d.pendingPreviewSave = null;
        await this.saveBookmarkPreviewMetadataNow();
    }


    flushPendingDashboardSavesOnExit() {
        const d = this.dash;
        const hadReorder = Boolean(d.pendingReorderSnapshot) || Boolean(d._bookmarkOrderSaveInFlight);
        const hadPreview = Boolean(d.pendingPreviewSave);
        const hadCategory = Boolean(d._pendingCategorySave);
        if (d.pendingReorderSave) {
            clearTimeout(d.pendingReorderSave);
            d.pendingReorderSave = null;
        }
        if (d.pendingPreviewSave) {
            clearTimeout(d.pendingPreviewSave);
            d.pendingPreviewSave = null;
        }
        if (d._pendingCategorySave) {
            clearTimeout(d._pendingCategorySave);
            d._pendingCategorySave = null;
        }
        const pendingBlocks = d._pendingBlockOrder;
        if (d._pendingBlockOrderSave) {
            clearTimeout(d._pendingBlockOrderSave);
            d._pendingBlockOrderSave = null;
        }
        d._pendingBlockOrder = null;
        if (!hadReorder && !hadPreview && !hadCategory && !pendingBlocks) {
            return;
        }

        const headers = typeof nextDashWriteHeaders === 'function'
            ? nextDashWriteHeaders({ 'Content-Type': 'application/json' })
            : { 'Content-Type': 'application/json' };

        // A category or widget dragged in the last second before the tab went.
        if (pendingBlocks && Number.isFinite(pendingBlocks.pageId) && pendingBlocks.order.length) {
            try {
                fetch(`/api/pages/${pendingBlocks.pageId}/blocks`, {
                    method: 'PUT',
                    headers,
                    body: JSON.stringify({ order: pendingBlocks.order }),
                    keepalive: true
                }).catch(() => {});
            } catch (_error) {
                // Best-effort on tab close; ignore network errors.
            }
        }
        const pageId = Number(d.currentPageId);
        // The revision these lists were read at: a tab that is closing cannot
        // be told its save was refused, but it must not write an older page
        // over a newer one either. Only the first of the two saves carries
        // it: that save moves the page, and the second would be refused for
        // this tab's own change. The same goes for a save still on its way
        // when the tab closes: the server has moved the page, this tab has not
        // heard, and the drag made since was refused.
        const knownRev = window.nextDashPageRevs?.saving?.(pageId) ? '' : (window.nextDashPageRevs?.get(pageId) || '');
        let pageHeaders = knownRev ? { ...headers, [window.nextDashPageRevs.header]: knownRev } : headers;

        if ((hadReorder || hadPreview) && Array.isArray(d.bookmarks) && Number.isFinite(pageId)) {
            try {
                // Without what the server keeps for itself (it puts those back,
                // see carryServerOwnedBookmarkFields): a keepalive body is capped
                // at 64 KB in all, and the open log alone ran a busy page past
                // it, so the last reorder was refused as the tab closed.
                const rows = d.bookmarks.map(({ openLog, openCount, lastOpened, lastChecked, lastError, brokenSince, ...rest }) => rest);
                void fetch(`/api/bookmarks?page=${pageId}`, {
                    method: 'POST',
                    headers: pageHeaders,
                    body: JSON.stringify(rows),
                    keepalive: true
                }).catch(() => {});
                pageHeaders = headers;
            } catch (_error) {
                // Best-effort on tab close; ignore network errors.
            }
        }

        if (hadCategory && Array.isArray(d.categories) && Number.isFinite(pageId)) {
            try {
                const categoryPayload = d.categories.map((c) => ({ ...DashboardData.storedCategory(c), originalId: c.id }));
                fetch(`/api/categories?page=${pageId}`, {
                    method: 'POST',
                    headers: pageHeaders,
                    body: JSON.stringify(categoryPayload),
                    keepalive: true
                }).catch(() => {});
            } catch (_error) {
                // Best-effort on tab close; ignore network errors.
            }
        }
    }


    async saveBookmarkPreviewMetadataNow() {
        const d = this.dash;
        if (!Array.isArray(d.bookmarks) || !Number.isFinite(Number(d.currentPageId))) {
            return;
        }
        try {
            const response = await dashFetch(`/api/bookmarks?page=${d.currentPageId}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(d.bookmarks),
                pageRev: true
            });
            if (response.status === 409) {
                // Nobody asked for this save, so nobody is told it was
                // refused: the page changed elsewhere and is loaded again,
                // and the previews are fetched for it as for any page.
                const refusal = await response.clone().json().catch(() => null);
                if (refusal?.error === 'stale_page') return;
            }
            if (!response.ok) {
                throw new Error('Failed to save bookmark preview metadata');
            }
            d.data?.updatePageDataCache?.(Number(d.currentPageId), { bookmarks: d.bookmarks });
            void d.data?.fetchAndStoreDataRevision?.();
        } catch (_error) {
            d.showErrorNotification(
                d.formatDashboardLabel(
                    'saveBookmarkPreviewFailed',
                    {},
                    'Failed to save bookmark preview metadata.'
                )
            );
        }
    }


    async saveBookmarkOrder(options = {}) {
        const d = this.dash;
        const pageId = Number(options.pageId ?? d.currentPageId);
        if (!Number.isFinite(pageId)) {
            return false;
        }

        const hasExplicitPayload = Array.isArray(options.payload);
        // Snapshot an explicit payload at call time (the caller's array may mutate
        // before the queued save runs). The implicit d.bookmarks path is read below,
        // after awaiting the prior save, so it reflects any post-failure rollback.
        const explicitPayload = hasExplicitPayload ? [...options.payload] : null;

        const priorSave = d._bookmarkOrderSaveInFlight;
        const saveTask = (async () => {
            if (priorSave) {
                try {
                    await priorSave;
                } catch (_error) {
                    // Prior save already notified; continue with latest payload.
                }
            }
            const source = hasExplicitPayload ? explicitPayload : d.bookmarks;
            const payload = source.map((bookmark) => ({ ...bookmark }));
            try {
                const response = await dashFetch(`/api/bookmarks?page=${pageId}`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(payload),
                    pageRev: true
                });

                if (!response.ok) {
                    let message = d.formatDashboardLabel(
                        'bookmarkOrderSaveFailed',
                        {},
                        'Failed to save bookmark order.'
                    );
                    try {
                        const errorBody = await response.json();
                        if (response.status === 409 && errorBody?.error === 'duplicate_shortcut') {
                            message = d.formatDashboardLabel(
                                'shortcutConflictOnBookmark',
                                { shortcut: String(errorBody.shortcut || '') },
                                `Shortcut "${errorBody.shortcut}" already exists on another bookmark.`
                            );
                        } else if (response.status === 409 && errorBody?.error === 'stale_page') {
                            message = this.pageChangedElsewhereMessage();
                        } else if (errorBody?.message) {
                            message = String(errorBody.message);
                        }
                    } catch (error) {
                        // Ignore parse issues and keep fallback message.
                    }
                    throw new Error(message);
                }

                // Cleared only when nothing newer is waiting: a drag made while
                // this save was on the wire has its own timer and snapshot, and
                // nulling them dropped that drag, and left its timer to post
                // whichever page was showing when it fired.
                if (pageId === Number(d.currentPageId) && !d.pendingReorderSave) {
                    d.pendingReorderSnapshot = null;
                }

                // Not awaited: with a snapshot pending it can reload the page,
                // whose flush waits on this very save -- a promise that waited
                // on itself, and every later page switch hung.
                if (d.settings.globalShortcuts) {
                    void d.loadAllBookmarks();
                }
                d.data?.updatePageDataCache?.(pageId, { bookmarks: payload });
                void d.data?.fetchAndStoreDataRevision?.();

                if (options.showReorderSavedToast && options.successMessage) {
                    d.showNotification(options.successMessage, 'success', { duration: 2000 });
                }
            } catch (error) {
                if (pageId === Number(d.currentPageId) && d.pendingReorderSnapshot) {
                    d.bookmarks = [...d.pendingReorderSnapshot];
                    d.renderDashboard();
                }
                if (pageId === Number(d.currentPageId)) {
                    // A drag made while this save was in flight armed a timer;
                    // left running, it posted the rolled-back list and said
                    // "Bookmark order saved" right after "Changes were reverted".
                    if (d.pendingReorderSave) clearTimeout(d.pendingReorderSave);
                    d.pendingReorderSave = null;
                    d.pendingReorderSnapshot = null;
                }
                const revertSuffix = d.formatDashboardLabel(
                    'bookmarkOrderChangesReverted',
                    {},
                    'Changes were reverted.'
                );
                const baseMessage = error.message || d.formatDashboardLabel(
                    'bookmarkOrderSaveFailed',
                    {},
                    'Failed to save bookmark order.'
                );
                d.showErrorNotification(`${baseMessage} ${revertSuffix}`);
                throw error;
            }
        })();

        d._bookmarkOrderSaveInFlight = saveTask;
        try {
            await saveTask;
            return true;
        } catch (_error) {
            return false;
        } finally {
            if (d._bookmarkOrderSaveInFlight === saveTask) {
                d._bookmarkOrderSaveInFlight = null;
            }
        }
    }

}

window.DashboardPersistence = DashboardPersistence;
