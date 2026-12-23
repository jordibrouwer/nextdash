/**
 * Config tab sync listeners and refresh after structure/settings changes.
 */
class DashboardConfigSync {
    constructor(dashboard) {
        this.dash = dashboard;
    }

    setupConfigStructureReloadListener() {
        const d = this.dash;
        window.addEventListener('storage', async (event) => {
            if (!event.newValue) {
                return;
            }
            if (event.key !== d.structureSyncEventKey && event.key !== d.settingsSyncEventKey) {
                return;
            }
            if (d._configReturnRefreshInFlight) {
                // A refresh is already running. The drain in its finally reads
                // this tab's sessionStorage -- which only the tab that published
                // writes to, never this one -- so the event is kept there for it;
                // dropped, the second change waited for a manual reload.
                try {
                    const pendingKey = event.key === d.structureSyncEventKey
                        ? d.pendingStructureSyncKey
                        : d.pendingSettingsSyncKey;
                    sessionStorage.setItem(pendingKey, event.newValue);
                } catch { /* private mode: the next focus poll catches most of it */ }
                return;
            }
            d._configReturnRefreshInFlight = true;
            try {
                const payload = JSON.parse(event.newValue);
                if (payload?.sourceTabId && payload.sourceTabId === d.tabId) {
                    return;
                }
                // The look studio's preview is in the settings now: read again,
                // the stored look replaced it under the open panel. Kept for
                // when the studio closes.
                if (d._lookStudioCommitted) {
                    d._settingsChangedElsewhere = true;
                    try {
                        sessionStorage.setItem(event.key === d.structureSyncEventKey
                            ? d.pendingStructureSyncKey : d.pendingSettingsSyncKey, event.newValue);
                    } catch { /* private mode: the next focus poll catches most of it */ }
                    return;
                }
                if (event.key === d.structureSyncEventKey) {
                    await this.refreshAfterConfigStructureUpdate(payload);
                    const structureTs = payload?.timestamp || Date.now();
                    d.lastAppliedStructureSyncAt = structureTs;
                    try {
                        this.clearPendingIfApplied(d.pendingStructureSyncKey, structureTs);
                        // The structure refresh is a superset of a settings refresh, so
                        // any pending settings sync at or before it is already applied.
                        const settingsPending = this.readPendingConfigSync(d.pendingSettingsSyncKey);
                        if (settingsPending && settingsPending.timestamp <= structureTs) {
                            d.lastAppliedSettingsSyncAt = Math.max(d.lastAppliedSettingsSyncAt, settingsPending.timestamp);
                            sessionStorage.removeItem(d.pendingSettingsSyncKey);
                        }
                    } catch { /* ignore */ }
                    this.showSyncToast(d.formatDashboardLabel('syncConfigChanges', {}, 'Synced config changes.'));
                    return;
                }
                if (event.key === d.settingsSyncEventKey) {
                    await this.refreshAfterConfigSettingsUpdate(payload);
                    d.lastAppliedSettingsSyncAt = payload?.timestamp || Date.now();
                    try {
                        this.clearPendingIfApplied(d.pendingSettingsSyncKey, d.lastAppliedSettingsSyncAt);
                    } catch { /* ignore */ }
                    this.showSyncToast(d.formatDashboardLabel('syncSettingsApplied', {}, 'Applied dashboard settings update.'));
                }
            } catch (error) {
                console.warn('Config sync listener failed:', error);
                d.showErrorNotification(
                    d.formatDashboardLabel('syncConfigRefreshFailed', {}, 'Failed to apply config changes from another tab.'),
                    { retry: () => this.maybeRefreshAfterConfigReturn() }
                );
            } finally {
                d._configReturnRefreshInFlight = false;
                // Drain any sync event that arrived (and was skipped) while the
                // refresh above held the in-flight guard, so a second edit isn't
                // left until the next pageshow/visibilitychange.
                //
                // In the finally, not after the try: both branches above return
                // from inside it -- the structure one explicitly, the own-tab
                // guard earlier -- and a return runs finally and then leaves the
                // function, so a drain placed after the block was never reached
                // on the very path that most needs it.
                void this.maybeRefreshAfterConfigReturn();
            }
        });
    }


    setupConfigReturnRefreshListener() {
        window.addEventListener('pageshow', (event) => {
            if (event.persisted) {
                this.restoreDashboardInteractionAfterBfcache();
            }
            this.maybeRefreshAfterConfigReturn();
        });
    }


    setupDataRevisionListener() {
        const d = this.dash;
        // Alt-tabbing back can fire both visibilitychange and focus within the
        // same tick (order and pairing vary by browser), which without this
        // would cost a second /api/data-revision round-trip for every refocus.
        let lastCheckAt = 0;
        const checkRevision = () => {
            if (document.visibilityState && document.visibilityState !== 'visible') {
                return;
            }
            const now = Date.now();
            if (now - lastCheckAt < 500) {
                return;
            }
            lastCheckAt = now;
            // A failed refresh has already said so on screen.
            d.data?.refreshIfDataRevisionChanged?.()?.catch?.(() => {});
        };
        document.addEventListener('visibilitychange', checkRevision);
        window.addEventListener('focus', checkRevision);
    }


    restoreDashboardInteractionAfterBfcache() {
        const d = this.dash;
        document.querySelectorAll('#dashboard-layout .bookmark-link').forEach((row) => {
            row.classList.remove('keyboard-selected');
            row.removeAttribute('aria-current');
            row.setAttribute('aria-selected', 'false');
            const openLink = row.querySelector('a.bookmark-open');
            if (openLink) {
                openLink.tabIndex = -1;
            }
        });
        document.getElementById('bookmark-grid')?.removeAttribute('aria-activedescendant');

        d.initializeKeyboardNavigation();
        d.inbox?.clearKeyboardSelection?.();
        d.inbox?.restoreViewIfNeeded?.();
        d.keyboardNavigation?.scheduleUpdate?.();
        d.swipeNavigation?.cleanup?.();
        d.initializeSwipeNavigation();
        window.DashboardTagCloud?.init?.();
    }


    /**
     * Drop a pending marker only if it is the one just applied, or older.
     *
     * A change that arrived while a refresh ran is stashed under the same key;
     * removed unread when that refresh ended, the drain after it found nothing
     * and the second change was lost.
     */
    clearPendingIfApplied(key, appliedTs) {
        try {
            const pending = this.readPendingConfigSync(key);
            if (!pending || Number(pending.timestamp) <= Number(appliedTs)) {
                sessionStorage.removeItem(key);
            }
        } catch { /* ignore */ }
    }

    readPendingConfigSync(key) {
        try {
            const raw = sessionStorage.getItem(key);
            if (!raw) return null;
            const payload = JSON.parse(raw);
            return payload && Number(payload.timestamp) > 0 ? payload : null;
        } catch {
            return null;
        }
    }


    markPendingConfigSyncAsAppliedAfterLoad() {
        const d = this.dash;
        const structurePending = this.readPendingConfigSync(d.pendingStructureSyncKey);
        const settingsPending = this.readPendingConfigSync(d.pendingSettingsSyncKey);
        const now = Date.now();
        if (structurePending) {
            d.lastAppliedStructureSyncAt = Math.max(d.lastAppliedStructureSyncAt, structurePending.timestamp, now);
            sessionStorage.removeItem(d.pendingStructureSyncKey);
        }
        if (settingsPending) {
            d.lastAppliedSettingsSyncAt = Math.max(d.lastAppliedSettingsSyncAt, settingsPending.timestamp, now);
            sessionStorage.removeItem(d.pendingSettingsSyncKey);
        }
        if (!structurePending && !settingsPending) {
            d.lastAppliedStructureSyncAt = now;
            d.lastAppliedSettingsSyncAt = now;
        }
    }


    async reconcilePendingConfigSyncAfterLoad() {
        // Bootstrap loadData() in init() already fetched current API state. Consuming
        // pending markers here avoids a redundant re-fetch + double renderDashboard()
        // flash (empty columns) on every full reload after config edits.
        this.markPendingConfigSyncAsAppliedAfterLoad();
    }


    async maybeRefreshAfterConfigReturn() {
        const d = this.dash;
        if (!d._configRefreshReady || d._configReturnRefreshInFlight || d._lookStudioCommitted) {
            return;
        }

        // A marker this tab wrote itself is not news to it.
        //
        // publishConfigSync stores the payload twice: in localStorage, whose
        // event fires only in *other* tabs, and in sessionStorage, so a tab
        // hidden during the write still picks the change up on return. The
        // storage handler drops its own tab's payload by sourceTabId; this one
        // did not, and a tab is never hidden during its own write — so after
        // any save it read its own marker back and ran the whole refresh
        // (loadData, loadPageBookmarks, renderDashboard, the health report) on
        // every visibilitychange, for a change it had already applied.
        const ownTab = (entry) => Boolean(entry?.sourceTabId) && entry.sourceTabId === d.tabId;
        const structurePending = this.readPendingConfigSync(d.pendingStructureSyncKey);
        const settingsPending = this.readPendingConfigSync(d.pendingSettingsSyncKey);
        if (ownTab(structurePending)) {
            try { sessionStorage.removeItem(d.pendingStructureSyncKey); } catch { /* ignore */ }
        }
        if (ownTab(settingsPending)) {
            try { sessionStorage.removeItem(d.pendingSettingsSyncKey); } catch { /* ignore */ }
        }
        const structureTs = ownTab(structurePending) ? 0 : (structurePending?.timestamp || 0);
        const settingsTs = ownTab(settingsPending) ? 0 : (settingsPending?.timestamp || 0);

        if (structureTs <= d.lastAppliedStructureSyncAt && settingsTs <= d.lastAppliedSettingsSyncAt) {
            return;
        }

        d._configReturnRefreshInFlight = true;
        try {
            let structureApplied = false;
            if (structureTs > d.lastAppliedStructureSyncAt) {
                await this.refreshAfterConfigStructureUpdate(structurePending || {});
                d.lastAppliedStructureSyncAt = structureTs;
                this.clearPendingIfApplied(d.pendingStructureSyncKey, structureTs);
                structureApplied = true;
                // The structure refresh is a superset of the settings refresh (same
                // loadData + re-render), so a settings sync at or before it is already
                // applied — consume its marker instead of running a second full reload.
                if (settingsTs > 0 && settingsTs <= structureTs) {
                    d.lastAppliedSettingsSyncAt = Math.max(d.lastAppliedSettingsSyncAt, settingsTs);
                    this.clearPendingIfApplied(d.pendingSettingsSyncKey, structureTs);
                }
                this.showSyncToast(d.formatDashboardLabel('syncConfigChanges', {}, 'Synced config changes.'));
            }

            if (settingsTs > d.lastAppliedSettingsSyncAt) {
                await this.refreshAfterConfigSettingsUpdate(settingsPending || {});
                d.lastAppliedSettingsSyncAt = settingsTs;
                this.clearPendingIfApplied(d.pendingSettingsSyncKey, settingsTs);
                if (!structureApplied) {
                    this.showSyncToast(d.formatDashboardLabel('syncSettingsApplied', {}, 'Applied dashboard settings update.'));
                }
            }
        } finally {
            d._configReturnRefreshInFlight = false;
        }
    }


    /**
     * A toast when another tab pushes config or settings across.
     *
     * Gated on settings.showSyncToasts, which the server has never had: the
     * client invented the key, defaulted it to false, and the toggle in config
     * wrote a value the save dropped — so the toast has been off for everyone
     * since the setting appeared, and could not be switched on. The setting is
     * gone; this keeps the behaviour people actually have, and the callers stay
     * as they are so turning it back on is a one-line change here rather than a
     * hunt through four files.
     */
    showSyncToast(message) {
        const d = this.dash;
        if (!d.settings?.showSyncToasts) {
            return;
        }
        const now = Date.now();
        if (now - d.lastSyncToastAt < 2000) {
            return;
        }
        d.lastSyncToastAt = now;
        d.showNotification(message, 'success');
    }


    async refreshAfterConfigStructureUpdate(payload = {}) {
        await this._refreshAfterConfigUpdate({
            payload,
            renderOptions: { animate: false },
            updateHealthBadge: true,
            failureMessage: 'Failed to sync config changes. Please try again.',
            warnLabel: 'Config structure refresh failed:',
            retry: () => this.refreshAfterConfigStructureUpdate(payload)
        });
    }


    async refreshAfterConfigSettingsUpdate(payload = {}) {
        await this._refreshAfterConfigUpdate({
            payload,
            renderOptions: { animate: false, incremental: false },
            updateHealthBadge: false,
            failureMessage: 'Failed to apply settings update. Please try again.',
            warnLabel: 'Config settings refresh failed:',
            retry: () => this.refreshAfterConfigSettingsUpdate(payload)
        });
    }


    async _refreshAfterConfigUpdate({ renderOptions, updateHealthBadge, failureMessage, warnLabel, retry }) {
        const d = this.dash;
        if (d.isInlineEditActive()) {
            if (!(await d.confirmInlineEditBeforeNavigation())) {
                return;
            }
        }
        try {
            d.data?.invalidatePageDataCache?.();
            await d.loadData({ skipPageBookmarks: true });
            if (d.settings.language && d.settings.language !== d.language.currentLanguage) {
                await d.language.loadTranslations(d.settings.language);
            }
            d.applyVisualSettings();
            // colors.json is in the settings fingerprint, so this may be a
            // theme made or changed in another tab: its CSS block is not on
            // the page (every colour gone), and this tab's colour document
            // is stale -- its next save deleted the theme made elsewhere.
            await window.VisualSettings?.reloadThemeCSS?.();
            const cfg = d.config?.instance || d.config;
            if (cfg && !cfg._lookStudio && !cfg._colorsSavePromise) {
                cfg._themeList = null;
                // Read again now: Follow system pairs halves by these ids, and
                // an open theme editor is drawn from them below.
                await cfg.reloadColorsData?.();
            }
            void window.ThemeLoader?.refreshSurfaceMeta?.();
            d.initializeAutoDarkMode();
            d.setupDOM();
            d.updateStatusMonitor();
            await d.withRetry(
                () => d.loadPageBookmarks(d.currentPageId, { rethrow: true, skipRender: true }),
                2,
                220
            );
            if (d.needsCrossPageBookmarks()) {
                await d.withRetry(() => d.loadAllBookmarks({ rethrow: true }), 2, 220);
            } else {
                d.allBookmarks = [];
                // Cleared together: they are two halves of one load, and a
                // stale unsorted half would keep answering search after the
                // rest had gone.
                d.unsortedBookmarks = [];
            }
            d.renderPageNavigation();
            d.inbox?.applySettingsChange?.();
            d.renderDashboard(renderOptions);
            if (d.searchComponent) {
                d.updateSearchComponent();
            }
            if (d.statusMonitor && d.settings.showStatus) {
                d.statusMonitor.refreshAllStatuses();
            }
            if (updateHealthBadge) {
                d.updateHealthBadge();
            }
        } catch (error) {
            console.warn(warnLabel, error);
            d.showErrorNotification(
                d.formatDashboardLabel('syncConfigRefreshFailed', {}, failureMessage),
                { retry }
            );
            throw error;
        }
    }

    /**
     * Announce a config change to the other tabs.
     *
     * The listener above, the pending-marker drain and their tests all existed;
     * nothing ever published. A second tab therefore kept showing the old pages,
     * categories and settings until it was reloaded by hand — the exact case
     * this module was written for. The specs did not catch it because they write
     * the markers themselves, so they pass with or without a publisher.
     *
     * `kind` is 'structure' (pages, categories, bookmarks) or 'settings'.
     */
    publishConfigSync(kind = 'structure') {
        const d = this.dash;
        const eventKey = kind === 'settings' ? d.settingsSyncEventKey : d.structureSyncEventKey;
        const pendingKey = kind === 'settings' ? d.pendingSettingsSyncKey : d.pendingStructureSyncKey;
        if (!eventKey) return;

        const payload = JSON.stringify({ sourceTabId: d.tabId, timestamp: Date.now() });
        try {
            // A storage event only fires in *other* tabs, which is what makes
            // this work without echoing back into the tab that wrote it.
            localStorage.setItem(eventKey, payload);
            // Kept so a tab that was hidden during the write still picks the
            // change up when it comes back, via maybeRefreshAfterConfigReturn.
            sessionStorage.setItem(pendingKey, payload);
        } catch { /* private mode or a full quota must not fail the save */ }
    }

}

window.DashboardConfigSync = DashboardConfigSync;
