/**
 * Search Command: :remove
 * Removes bookmarks from the dashboard
 */

class SearchCommandRemove {
    constructor(language = null, updateQueryCallback = null) {
        this.language = language;
        this.updateQueryCallback = updateQueryCallback;
        this.currentBookmarks = [];
        this.allBookmarks = [];
        this.confirmationBookmark = null;
    }

    setLanguage(language) {
        this.language = language;
    }

    setBookmarks(currentBookmarks, allBookmarks) {
        this.currentBookmarks = currentBookmarks;
        this.allBookmarks = allBookmarks;
        this.resetState();
    }

    resetState() {
        this.confirmationBookmark = null;
    }

    handle(args, fullQuery) {
        // If confirmation bookmark exists but query doesn't match, reset
        if (this.confirmationBookmark && fullQuery !== ':remove ' + this.confirmationBookmark.name) {
            this.confirmationBookmark = null;
        }

        // If in confirmation mode, show Yes/No options
        if (this.confirmationBookmark) {
            return this.getConfirmationMatches();
        }

        // Parse query for current page mode (#) and fuzzy search
        const effectiveArgs = (args.length === 1 && args[0] === '') ? [] : args;
        const words = effectiveArgs.join(' ').toLowerCase().split(/\s+/).filter(Boolean);
        // A word of its own: "c# docs" is a name to look for.
        const isCurrentPageMode = words.includes('#');
        const query = words.filter((word) => word !== '#').join(' ');
        const bookmarksToSearch = isCurrentPageMode ? this.currentBookmarks : this.allBookmarks;

        return this.getBookmarkMatches(bookmarksToSearch, query);
    }

    /** Which one it is, for two bookmarks of the same name: its page and site. */
    whereOf(bookmark) {
        const page = (window.dashboardInstance?.pages || []).find((p) => Number(p?.id) === Number(bookmark?.pageId))?.name || '';
        let host = '';
        try { host = new URL(bookmark?.url).host; } catch { /* no address to name */ }
        return [page, host].filter(Boolean).join(' · ') || null;
    }

    /**
     * Get confirmation matches (Yes/No)
     * @returns {Array} Confirmation options
     */
    getConfirmationMatches() {
        return [
            {
                name: this.language ? this.language.t('others.yes') : 'Yes',
                meta: [this.confirmationBookmark.name, this.whereOf(this.confirmationBookmark)].filter(Boolean).join(' · '),
                shortcut: ':remove',
                action: () => this.removeBookmark(this.confirmationBookmark),
                type: 'command'
            },
            {
                name: this.language ? this.language.t('others.no') : 'No',
                shortcut: ':remove',
                action: () => { this.confirmationBookmark = null; },
                type: 'command'
            }
        ];
    }

    /**
     * Get bookmark matches for fuzzy search
     * @param {Array} bookmarks - Bookmarks to search in
     * @param {string} fuzzyQuery - Search query
     * @returns {Array} Bookmark matches
     */
    getBookmarkMatches(bookmarks, fuzzyQuery) {
        if (fuzzyQuery === '') {
            // Show all bookmarks from selected scope
            return bookmarks.map(bookmark => ({
                name: bookmark.name,
                meta: this.whereOf(bookmark),
                shortcut: ':remove',
                action: () => { 
                    this.confirmationBookmark = bookmark; 
                    if (this.updateQueryCallback) {
                        this.updateQueryCallback(':remove ' + bookmark.name);
                    }
                    return false; 
                },
                type: 'command'
            }));
        } else {
            // Show matching bookmarks using fuzzy search
            const matchingBookmarks = bookmarks.filter(bookmark =>
                this.fuzzyMatch(fuzzyQuery, bookmark.name)
            );

            return matchingBookmarks.map(bookmark => ({
                name: bookmark.name,
                meta: this.whereOf(bookmark),
                shortcut: ':remove',
                action: () => { 
                    this.confirmationBookmark = bookmark; 
                    if (this.updateQueryCallback) {
                        this.updateQueryCallback(':remove ' + bookmark.name);
                    }
                    return false; 
                },
                type: 'command'
            }));
        }
    }

    /**
     * Fuzzy match: checks if query is contained in text (case-insensitive)
     * @param {string} query - The search query
     * @param {string} text - The text to search in
     * @returns {boolean} True if text contains query
     */
    fuzzyMatch(query, text) {
        query = query.toLowerCase();
        text = String(text || '').toLowerCase();
        return text.includes(query);
    }

    /**
     * Remove a bookmark from the current page, with undo toast.
     * @param {Object} bookmark - The bookmark to remove
     */
    /** A translation, or the English fallback when the key is missing (t() answers the key). */
    tr(key, fallback) {
        const value = this.language ? this.language.t(key) : null;
        return value && value !== key ? value : fallback;
    }

    async removeBookmark(bookmark) {
        const dash = window.dashboardInstance;
        // The bookmark's own page: the list offers every page, and deleting on
        // the page showing answered 404, or took the copy of the same address
        // that happened to be here.
        const currentPageId = Number(bookmark?.pageId ?? (dash ? dash.currentPageId : 1));

        // Where the row sat, so the trash can put it back in its place.
        let deletedIndex = -1;
        try {
            const snapRes = await fetch(`/api/bookmarks?page=${currentPageId}`);
            if (snapRes.ok) {
                const rows = await snapRes.json();
                const same = (row) => row?.url === bookmark?.url;
                // By name as well first: the row the server deletes.
                if (Array.isArray(rows)) {
                    deletedIndex = rows.findIndex((row) => same(row) && row?.name === bookmark?.name);
                    if (deletedIndex < 0) deletedIndex = rows.findIndex(same);
                }
            }
        } catch (_) { /* the trash then appends it */ }

        try {
            const response = await (typeof nextDashFetch === 'function' ? nextDashFetch : fetch)('/api/bookmarks', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: currentPageId, bookmark })
            });

            if (!response.ok) {
                dash?.showErrorNotification?.(this.tr('commands.removeFailed', 'Could not remove the bookmark'));
                return;
            }

            this.confirmationBookmark = null;

            // The delete has happened: a reload that fails must not also
            // skip the trash entry and the undo toast below.
            if (dash) {
                try {
                    await dash.loadAllBookmarks();
                    await dash.loadPageBookmarks(dash.currentPageId);
                } catch (reloadError) {
                    console.error('Reload after delete failed:', reloadError);
                }
            }

            // Into the trash like every other delete: without it the bookmark
            // was gone for good once the toast closed. The undo restores that
            // one entry; posting the page as it was before overwrote every
            // change made to the page in the meantime.
            await window.DashboardTrash?.record(
                [{ pageId: currentPageId, index: deletedIndex, bookmark }],
                'command'
            );
            const undoCallback = window.DashboardTrash ? async () => {
                try {
                    if (await window.DashboardTrash.restoreEntries([{ pageId: currentPageId, bookmark }]) && dash) {
                        await dash.loadAllBookmarks();
                        await dash.loadPageBookmarks(dash.currentPageId);
                        dash.showNotification(
                            (this.language ? this.language.t('others.undone') : null) || 'Undone.',
                            'success'
                        );
                    }
                } catch (_) { /* still in the trash, to restore by hand */ }
            } : null;

            const deletedName = bookmark.name || bookmark.url || 'Bookmark';
            const message = this.tr('commands.removedBookmark', '"{name}" removed').replace('{name}', deletedName);
            if (dash) {
                dash.showNotification(message, 'success', { undoCallback, duration: 8000 });
            }
        } catch (error) {
            console.error('Error deleting bookmark:', error);
        }
    }
}

// Export for use in other modules
window.SearchCommandRemove = SearchCommandRemove;