/**
 * Lazy loader for the inbox view.
 *
 * dashboard-inbox.js and its triage and drawer are some 370 KB, so none of it
 * is fetched until the inbox is opened or asked to do something. What the page
 * needs before that -- the list, for the unread badge, search and tag
 * suggestions -- is read here; the module takes the list over when it arrives.
 */
class DashboardInboxLoader {
    static VIEW = 'inbox';

    constructor(dashboard) {
        this.dash = dashboard;
        this._module = null;
        this._loadPromise = null;
        this._escapeHandler = null;
        this._bootstrapPromise = null;
        this._items = [];
        this._loaded = false;
        this._wasEnabled = false;
        this._fetchPromise = null;
    }

    isEnabled() {
        return this.dash.settings?.inboxEnabled !== false;
    }

    isActiveView() {
        return this.dash.activeView === DashboardInboxLoader.VIEW;
    }

    get instance() {
        return this._module;
    }

    get items() {
        return this._module ? this._module.items : this._items;
    }

    set items(value) {
        if (this._module) this._module.items = value;
        else this._items = value;
    }

    get _itemsLoaded() {
        return this._module ? this._module._itemsLoaded : this._loaded;
    }

    set _itemsLoaded(value) {
        if (this._module) this._module._itemsLoaded = value;
        else this._loaded = value;
    }

    isSnoozed(item) {
        return Number(item?.snoozedUntil || 0) > Date.now();
    }

    activeItems() {
        return (this.items || []).filter((item) => !this.isSnoozed(item));
    }

    /** Read the list. The module's own read, once it is here. */
    loadItems() {
        if (this._module) return this._module.loadItems();
        if (!this.isEnabled()) {
            this._items = [];
            return Promise.resolve([]);
        }
        if (this._fetchPromise) return this._fetchPromise;
        this._fetchPromise = (async () => {
            try {
                const res = await fetch('/api/inbox');
                if (!res.ok) throw new Error(`inbox HTTP ${res.status}`);
                const data = await res.json();
                // Opened while this was on the wire: the module reads for itself.
                if (this._module) return this._module.loadItems();
                this._items = Array.isArray(data.items) ? data.items : [];
                this._loaded = true;
                delete this.dash._widgetInbox;
                window.TagSuggestLive?.autoSearch?.(this.dash);
                return this._items;
            } catch {
                // One failed read keeps the list there was.
                return this.items || [];
            } finally {
                this._fetchPromise = null;
            }
        })();
        return this._fetchPromise;
    }

    async refreshBadge() {
        await this.loadItems();
        this.dash.pageNav?.updateInboxTabBadge?.();
    }

    /** A pasted address, short enough to read. */
    static formatUrlDisplay(url) {
        try {
            const parsed = new URL(url);
            const path = parsed.pathname + parsed.search;
            const compact = parsed.host + (path && path !== '/' ? path : '');
            return compact.length > 72 ? `${compact.slice(0, 69)}…` : compact;
        } catch {
            const raw = String(url || '');
            return raw.length > 72 ? `${raw.slice(0, 69)}…` : raw;
        }
    }

    formatUrlDisplay(url) {
        return DashboardInboxLoader.formatUrlDisplay(url);
    }

    async _loadDependencies() {
        const load = window.LazyScript.loadScriptOnce;
        // The view mounts onto the shared shell, so the shell has to exist
        // before the module constructs. It normally rides in with the page, but
        // a stripped or slow boot must not leave the inbox with no chrome.
        if (typeof window.ListViewShell === 'undefined') {
            await load('js/shared/list-view-shell.js', 'listViewShell',
                () => typeof window.ListViewShell !== 'undefined');
        }
        // Tested as bare globals rather than window properties, which is how
        // these two classes are declared.
        if (typeof DashboardInboxTriage === 'undefined') {
            await load('js/dashboard/dashboard-inbox-triage.js', 'dashboardInboxTriage',
                () => typeof DashboardInboxTriage === 'function');
        }
        // What the inbox puts in the side panel. The panel itself
        // (list-view-drawer.js) is on every page already.
        if (typeof window.InboxDrawer !== 'function') {
            await load('js/dashboard/dashboard-inbox-drawer.js', 'dashboardInboxDrawer',
                () => typeof window.InboxDrawer === 'function');
        }
        if (typeof DashboardInbox === 'undefined') {
            await load('js/dashboard/dashboard-inbox.js', 'dashboardInboxModule',
                () => typeof DashboardInbox === 'function');
        }
    }

    load() {
        if (!this.isEnabled()) {
            return Promise.resolve(null);
        }
        if (this._module) return Promise.resolve(this._module);
        if (this._loadPromise) return this._loadPromise;

        this._loadPromise = this._loadDependencies().then(() => {
            if (typeof DashboardInbox !== 'function') {
                throw new Error('inbox module loaded without defining DashboardInbox');
            }
            this._module = new DashboardInbox(this.dash);
            this._module.items = this._items;
            this._module._itemsLoaded = this._loaded;
            this._teardownEscapeShortcut();
            this._module.setupEscapeShortcut?.();
            return this._module;
        }).catch((err) => {
            this._loadPromise = null;
            throw err;
        });

        return this._loadPromise;
    }

    /**
     * Called after settings are known. Reads the list, so the unread count is
     * right without opening the view; the module is not fetched for it.
     */
    bootstrap() {
        if (!this.isEnabled()) {
            return Promise.resolve(null);
        }
        if (this._bootstrapPromise) return this._bootstrapPromise;
        this._wasEnabled = true;
        this._bootstrapPromise = this.loadItems()
            .catch(() => null)
            .finally(() => {
                this._bootstrapPromise = null;
            });
        return this._bootstrapPromise;
    }

    /**
     * After a settings save, and when the page has its settings: the list is
     * read when it is not here yet, or when the inbox was just switched on.
     * Saving any other setting changes nothing in it.
     */
    syncWithSettings() {
        if (!this.isEnabled()) {
            this._wasEnabled = false;
            return Promise.resolve(null);
        }
        if (this._wasEnabled && this._itemsLoaded) return Promise.resolve(null);
        return this.bootstrap();
    }

    async openInboxView(...args) {
        // The view stylesheets ride in one bundle nothing requests until a view
        // is actually opened — the module itself may load earlier, for a badge
        // that paints nothing. Awaited, so the view does not paint unstyled.
        await window.ViewStyles?.ensureViewStyles?.();
        if (!this.isEnabled()) {
            return false;
        }
        let mod;
        try {
            mod = await this.load();
        } catch (err) {
            const msg = this.dash?.language?.t?.('dashboard.inboxLoadFailed');
            const text = (typeof msg === 'string' && msg !== 'dashboard.inboxLoadFailed')
                ? msg
                : 'Could not open inbox. Check your connection and try again.';
            if (window.AppNotification?.showError) {
                window.AppNotification.showError(text);
            } else {
                this.dash?.showErrorNotification?.(text);
            }
            throw err;
        }
        if (!mod) return false;
        return mod.openInboxView(...args);
    }

    closeInboxView(...args) {
        return this._module?.closeInboxView?.(...args);
    }

    restoreViewIfNeeded(...args) {
        if (!this.isActiveView() || !this.isEnabled()) {
            return;
        }
        if (this._module) {
            return this._module.restoreViewIfNeeded(...args);
        }
        void this.load().then((mod) => mod?.restoreViewIfNeeded?.(...args));
    }

    restoreInboxHash(...args) {
        return this._module?.restoreInboxHash?.(...args);
    }

    /** Unread badge reads this before the view opens; safe default is zero. */
    unreadCount() {
        return this.ownItems().filter((item) => !item.readAt).length;
    }

    /**
     * One of the example links a new install finds in its inbox
     * (default_inbox_seed.go). They are in the list, and in no count that asks
     * for attention: a number on the header means something you saved.
     */
    static isStarterLink(item) {
        return /^inl_starter[a-z]$/.test(String(item?.id || ''));
    }

    /** Everything awake that the reader saved: what the header badge counts. */
    ownItems() {
        return this.activeItems().filter((item) => !DashboardInboxLoader.isStarterLink(item));
    }

    setupEscapeShortcut() {
        window.LazyScript.bindStubEscape(this);
    }

    _teardownEscapeShortcut() {
        window.LazyScript.unbindStubEscape(this);
    }
}

/*
 * Calls made from elsewhere on the page that have nothing to do while the module
 * is not here: no selection to clear, no view to repaint, no promote running.
 * Answered with nothing, so they do not fetch it.
 */
const QUIET_UNTIL_LOADED = new Set([
    'applySettingsChange', 'buildItemShareUrl', 'clearKeyboardSelection',
    'handleKeyboardNavigation', 'headerBreadcrumb', 'releaseDiscoveryCategory',
]);

function createInboxLoader(dashboard) {
    const stub = new DashboardInboxLoader(dashboard);
    return new Proxy(stub, {
        get(target, prop, receiver) {
            if (prop in target) return Reflect.get(target, prop, receiver);
            const mod = target.instance;
            if (mod) {
                const value = mod[prop];
                return typeof value === 'function' ? value.bind(mod) : value;
            }
            if (prop === 'triage') return undefined;
            if (QUIET_UNTIL_LOADED.has(prop)) return () => undefined;
            if (!target.isEnabled()) {
                return typeof prop === 'string' && prop.startsWith('load') ? () => Promise.resolve([]) : undefined;
            }
            return (...args) => target.load().then((loaded) => {
                if (!loaded) return undefined;
                const value = loaded[prop];
                return typeof value === 'function' ? value.apply(loaded, args) : value;
            });
        },
        set(target, prop, value, receiver) {
            if (prop in target) return Reflect.set(target, prop, value, receiver);
            const mod = target.instance;
            if (mod) {
                mod[prop] = value;
                return true;
            }
            return Reflect.set(target, prop, value, receiver);
        },
    });
}

window.DashboardInboxLoader = DashboardInboxLoader;
window.createDashboardInboxLoader = createInboxLoader;
