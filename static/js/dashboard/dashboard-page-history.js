/**
 * The history of one page: its earlier links (bookmarks and categories, kept
 * together) and its earlier layouts, as one timeline, newest first.
 *
 * Loaded on first use (DashboardPersistence.openPageHistory), from the Config
 * finder, the page menu and the "changed somewhere else" toast. Each row says
 * what restoring it would change against the page as it is now; the server
 * leaves out a row that would change nothing. A restore that only brings
 * things back happens at once. One that takes something away asks first, and
 * says what comes back and what goes. A restore keeps the state it replaces,
 * so it is in the list again to be undone.
 */
class DashboardPageHistory {
    static UNSORTED_PAGE_ID = 999999;

    constructor(dashboard) {
        this.dash = dashboard;
    }

    t(key, fallback, vars = {}) {
        const value = this.dash.language?.t?.(key);
        let text = value && value !== key ? value : fallback;
        Object.entries(vars).forEach(([name, v]) => {
            text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(v));
        });
        return text;
    }

    esc(value) {
        return this.dash.escapeHtml ? this.dash.escapeHtml(value) : String(value ?? '');
    }

    fetcher() {
        return typeof window.nextDashFetch === 'function' ? window.nextDashFetch : fetch;
    }

    notify(message, type = 'info') {
        this.dash.showNotification?.(message, type, { duration: 3500 });
    }

    pageName(pageId) {
        return (this.dash.pages || []).find((p) => Number(p.id) === Number(pageId))?.name || '';
    }

    relative(when) {
        const mins = Math.round((Date.now() - Number(when)) / 60000);
        if (!Number.isFinite(mins)) return '';
        if (mins < 1) return this.t('config.backupJustNow', 'just now');
        if (mins < 60) return this.t('config.backupMinutesAgo', '{n} min ago', { n: mins });
        const hours = Math.round(mins / 60);
        if (hours < 24) return this.t('config.backupHoursAgo', '{n}h ago', { n: hours });
        return this.t('config.backupDaysAgo', '{n}d ago', { n: Math.round(hours / 24) });
    }

    /** "A, B, C +4 more" from a { names, count } sample. */
    sample(s, decorate = (n) => n) {
        if (!s?.names?.length) return '';
        const shown = s.names.map(decorate).join(', ');
        const more = (s.count || 0) - s.names.length;
        return more > 0 ? `${shown} ${this.t('dashboard.pageHistoryMore', '+{n} more', { n: more })}` : shown;
    }

    categoryName(name) {
        return this.t('dashboard.pageHistoryCategory', '{name} (category)', { name });
    }

    summary(e) {
        const parts = [];
        if (e.brings) parts.push(this.t('dashboard.pageHistoryBrings', 'brings back {names}', { names: this.sample(e.brings) }));
        if (e.removes) parts.push(this.t('dashboard.pageHistoryRemoves', 'takes away {names}', { names: this.sample(e.removes) }));
        if (e.categoriesBack) parts.push(this.t('dashboard.pageHistoryBrings', 'brings back {names}', { names: this.sample(e.categoriesBack, (n) => this.categoryName(n)) }));
        if (e.categoriesGone) parts.push(this.t('dashboard.pageHistoryRemoves', 'takes away {names}', { names: this.sample(e.categoriesGone, (n) => this.categoryName(n)) }));
        if (e.renamed) parts.push(this.t('dashboard.pageHistoryRenamed', 'names {names} as before', { names: this.sample(e.renamed) }));
        if (e.edited) parts.push(this.t('dashboard.pageHistoryEdited', 'undoes {n} edits', { n: e.edited }));
        if (e.reordered && !parts.length) {
            parts.push(e.kind === 'layout'
                ? this.t('dashboard.pageHistoryLayoutOrder', 'puts the blocks in another order')
                : this.t('dashboard.pageHistoryLinksOrder', 'puts the bookmarks in another order'));
        }
        if (!parts.length) {
            parts.push(e.kind === 'layout'
                ? this.t('dashboard.pageHistoryLayoutSettings', 'changes widget settings')
                : this.t('dashboard.pageHistoryLinksSettings', 'changes bookmark settings'));
        }
        const others = (e.group || []).map((g) => g.pageName).filter(Boolean);
        if (others.length) parts.push(this.t('dashboard.pageHistoryMove', 'moved to or from {pages}', { pages: others.join(', ') }));
        return parts.join(' · ');
    }

    takesAway(e) {
        return Boolean(e?.removes || e?.categoriesGone);
    }

    async load(pageId) {
        const res = await this.fetcher()(`/api/pages/${pageId}/history`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()).entries || [];
    }

    async open(pageId) {
        pageId = Number(pageId);
        if (!Number.isFinite(pageId) || pageId <= 0 || pageId === DashboardPageHistory.UNSORTED_PAGE_ID) return;
        let entries;
        try {
            entries = await this.load(pageId);
        } catch {
            this.notify(this.t('dashboard.pageHistoryError', 'Could not read the history of this page.'), 'error');
            return;
        }
        const page = this.pageName(pageId);
        const body = entries.length
            ? `<ul class="config-settings-jump-results page-history-list" role="list">${entries.map((e) => `
                <li class="config-settings-jump-result page-history-row" role="listitem" data-history-kind="${this.esc(e.kind)}">
                    <span class="page-history-row-head">
                        <span class="page-history-kind page-history-kind--${this.esc(e.kind)}">${this.esc(e.kind === 'layout'
                            ? this.t('dashboard.pageHistoryKindLayout', 'Layout')
                            : this.t('dashboard.pageHistoryKindLinks', 'Links'))}</span>
                        <span class="config-settings-jump-result-title">${this.esc(this.relative(e.at))}</span>
                    </span>
                    <span class="config-settings-jump-result-sub page-history-summary">${this.esc(this.summary(e))}</span>
                    <button type="button" class="config-btn config-btn--small page-history-restore" data-history-restore="${this.esc(e.id)}">${this.esc(this.t('dashboard.pageHistoryRestore', 'Restore'))}</button>
                </li>`).join('')}</ul>`
            : `<p class="config-settings-jump-empty">${this.esc(this.t('dashboard.pageHistoryNone',
                'No earlier states yet. They are kept when the bookmarks, categories or widgets of this page change.'))}</p>`;
        window.AppModal.show({
            title: this.t('dashboard.pageHistoryTitle', 'History of “{page}”', { page }),
            htmlMessage: `<div class="page-history-box"><p class="config-panel-note">${this.esc(this.t('dashboard.pageHistoryNote',
                'Links are the bookmarks and categories of this page; Layout is its widgets and the order of its blocks. Restoring keeps the state it replaces, so you can go back.'))}</p>${body}</div>`,
            confirmText: this.t('config.close', 'Close'),
            showCancel: false,
            modalClass: 'config-settings-jump-modal keyboard-cheat-sheet-modal page-history-modal',
        });
        // Inside the message, which is new on every show: AppModal's own panel is shared.
        document.querySelector('.page-history-box')?.addEventListener('click', (event) => {
            const button = event.target.closest('[data-history-restore]');
            if (!button) return;
            const entry = entries.find((e) => e.id === button.getAttribute('data-history-restore'));
            if (entry) void this.restore(pageId, entry, button);
        });
    }

    async restore(pageId, entry, button) {
        const groupChanges = (entry.group || []).length > 0;
        let alsoGroup = groupChanges;
        if (this.takesAway(entry) || (entry.group || []).some((g) => this.takesAway(g))) {
            const answer = await this.confirm(pageId, entry);
            if (!answer.ok) return;
            alsoGroup = answer.alsoGroup;
        }
        if (button) button.disabled = true;
        const headers = { 'Content-Type': 'application/json' };
        const held = window.nextDashPageRevs?.get?.(pageId);
        if (entry.kind === 'links' && held) headers['X-NextDash-Page-Rev'] = held;
        let res;
        try {
            res = await this.fetcher()(`/api/pages/${pageId}/history/${encodeURIComponent(entry.id)}/restore`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ alsoGroup }),
            });
        } catch {
            res = null;
        }
        if (res?.status === 409) {
            // The page moved on while the list was open: read it and the list again.
            this.notify(this.t('dashboard.pageHistoryStale', 'This page changed in the meantime. Its history has been read again.'), 'error');
            this.dash.data?.invalidatePageDataCache?.(pageId);
            if (pageId === Number(this.dash.currentPageId)) {
                await this.dash.data?.loadPageBookmarks?.(pageId, { forceFetch: true, quiet: true, skipInlineEditConfirm: true });
            }
            await this.open(pageId);
            return;
        }
        if (!res?.ok) {
            if (button) button.disabled = false;
            this.notify(this.t('dashboard.pageHistoryRestoreError', 'Could not restore that state.'), 'error');
            return;
        }
        const result = await res.json().catch(() => ({}));
        window.AppModal.hide();
        if (result.kind === 'layout') {
            await this.dash.renderCore?.reloadPageBlocks?.(pageId);
        } else {
            const pages = Array.isArray(result.pages) && result.pages.length ? result.pages : [pageId];
            pages.forEach((id) => this.dash.data?.invalidatePageDataCache?.(Number(id)));
            const current = Number(this.dash.currentPageId);
            if (pages.some((id) => Number(id) === current)) {
                await this.dash.data?.loadPageBookmarks?.(current, { forceFetch: true, quiet: true, skipInlineEditConfirm: true });
            }
            if (this.dash.settings?.globalShortcuts) void this.dash.loadAllBookmarks?.();
        }
        this.notify(this.t('dashboard.pageHistoryRestored', 'Restored. The state it replaced is in the history, if you want it back.'), 'success');
    }

    /** Lines for one page's part of the confirm dialog. */
    changeLines(e) {
        const back = [this.sample(e.brings), this.sample(e.categoriesBack, (n) => this.categoryName(n))].filter(Boolean).join(', ');
        const gone = [this.sample(e.removes), this.sample(e.categoriesGone, (n) => this.categoryName(n))].filter(Boolean).join(', ');
        const rows = [];
        if (back) rows.push(`<li><strong>${this.esc(this.t('dashboard.pageHistoryConfirmBack', 'Comes back'))}:</strong> ${this.esc(back)}</li>`);
        if (gone) rows.push(`<li><strong>${this.esc(this.t('dashboard.pageHistoryConfirmGoes', 'Goes'))}:</strong> ${this.esc(gone)}</li>`);
        if (!rows.length) rows.push(`<li>${this.esc(this.summary({ ...e, group: [] }))}</li>`);
        return `<ul class="page-history-confirm-list">${rows.join('')}</ul>`;
    }

    /*
     * Built like Config's confirmAction -- its own overlay over the history,
     * which stays open behind it -- with room for a list and, for a move, a
     * checkbox per other page.
     */
    confirm(pageId, entry) {
        document.getElementById('page-history-confirm-modal')?.remove();
        const page = this.pageName(pageId);
        // One checkbox for the other pages of the move, which the server puts
        // back together or not at all; what each would change under it.
        const others = entry.group || [];
        const groups = others.length ? `
            <label class="page-history-confirm-also">
                <input type="checkbox" data-history-also checked>
                <span>${this.esc(this.t('dashboard.pageHistoryConfirmAlso', 'Also restore “{page}”', {
                    page: others.map((g) => g.pageName || String(g.pageId)).join('”, “'),
                }))}</span>
            </label>
            <div class="page-history-confirm-other">${others.map((g) => this.changeLines(g)).join('')}</div>` : '';
        document.body.insertAdjacentHTML('beforeend', `
            <div id="page-history-confirm-modal" class="modal-overlay" aria-hidden="false">
                <div class="modal page-history-confirm" role="dialog" aria-modal="true" aria-labelledby="page-history-confirm-title">
                    <div class="modal-header">
                        <span class="modal-title" id="page-history-confirm-title">${this.esc(this.t('dashboard.pageHistoryConfirmTitle', 'Restore this state of “{page}”?', { page }))}</span>
                    </div>
                    <div class="modal-body">
                        ${this.changeLines(entry)}
                        ${groups}
                    </div>
                    <div class="modal-actions">
                        <button type="button" class="modal-button" data-confirm="cancel">
                            <span class="modal-button-name">${this.esc(this.t('config.confirmCancel', 'Cancel'))}</span>
                        </button>
                        <button type="button" class="modal-button danger" data-confirm="ok">
                            <span class="modal-button-name">${this.esc(this.t('dashboard.pageHistoryRestore', 'Restore'))}</span>
                        </button>
                    </div>
                </div>
            </div>`);
        const overlay = document.getElementById('page-history-confirm-modal');
        requestAnimationFrame(() => overlay.classList.add('show'));
        const previouslyFocused = document.activeElement;
        return new Promise((resolve) => {
            let done = false;
            const finish = (ok) => {
                if (done) return;
                done = true;
                const also = overlay.querySelector('[data-history-also]');
                const alsoGroup = also ? also.checked : false;
                document.removeEventListener('keydown', onKey, true);
                overlay.remove();
                if (previouslyFocused?.isConnected) previouslyFocused.focus?.();
                resolve({ ok, alsoGroup });
            };
            const onKey = (e) => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
                else if (e.key === 'Tab') window.FocusTrapUtils?.trapTabKey?.(e, overlay.querySelector('.modal') || overlay);
            };
            // Capture phase: the history behind it listens for Escape too.
            document.addEventListener('keydown', onKey, true);
            overlay.querySelector('[data-confirm="ok"]').addEventListener('click', () => finish(true));
            overlay.querySelector('[data-confirm="cancel"]').addEventListener('click', () => finish(false));
            overlay.addEventListener('click', (e) => { if (e.target === overlay) finish(false); });
            overlay.querySelectorAll('[data-history-also]').forEach((box) => {
                box.addEventListener('change', () => overlay.querySelector('.page-history-confirm-other')?.classList.toggle('is-off', !box.checked));
            });
            overlay.querySelector('[data-confirm="ok"]').focus();
        });
    }
}

window.DashboardPageHistory = DashboardPageHistory;
