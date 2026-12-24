/**
 * Watch feeds: the feeds you chose to follow, and what they have published.
 *
 * Fresh counts what any feed it can find has published, quietly. A watch is the
 * other thing: a feed followed on purpose, whose newest entries the server keeps
 * with their words so they can be read here. This holds the server's answer for
 * the length of a page view and hands it to the row badge, the hover card, the
 * news modal and the bell.
 *
 * Opening the bookmark is what clears the news, as it is for Fresh: lastOpened is
 * already kept, and a second notion of "read" would be a second thing to get wrong.
 */
class DashboardFeedWatch {
    constructor(dashboard) {
        this.dash = dashboard;
        /** canonical URL key -> { newCount, newAt, newest, feeds: [...] } */
        this.byKey = new Map();
        this.limit = 100;
        this.total = 0;
        this._loading = null;
        this._phase = 'none';
        this._remainingMs = 0;
        this._timer = null;
        this._renderQueued = false;
    }

    key(url) {
        return window.BookmarkUrlUtils?.canonicalBookmarkURLKey?.(url)
            ?? String(url || '').trim().toLowerCase();
    }

    _fetch() {
        return typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
    }

    /**
     * Watch feeds switched off for this phone (More → Watch feeds). Kept in this
     * browser, not on the server: the feeds are still watched and the server still
     * polls them, the phone just does not show or fetch any of it. Gated here, at
     * the source, so the row icon, badge, hover card, bell, news card and tab title
     * all go quiet together — they only ever read byKey.
     */
    suppressed() {
        if (window.MobileExperience?.isPhoneLayout?.() !== true) return false;
        try { return localStorage.getItem(DashboardFeedWatch.PHONE_KEY) === 'off'; } catch { return false; }
    }

    /** The switch in More. Off empties what is held at once; on fetches it again. */
    async setPhoneEnabled(on) {
        try {
            if (on) localStorage.removeItem(DashboardFeedWatch.PHONE_KEY);
            else localStorage.setItem(DashboardFeedWatch.PHONE_KEY, 'off');
        } catch { /* no storage: the switch lasts until the next load */ }
        if (!on) this._apply({});
        else await this.load({ force: true });
    }

    _apply(data) {
        // Filed under this browser's own key: the server writes some addresses
        // differently (münchen.de, a bare IPv6 host, quotes in a query), and a
        // row looked up by its address then found no watch.
        const next = this.suppressed() ? new Map() : new Map(Object.entries(data?.watches || {})
            .map(([key, entry]) => [entry?.bookmarkUrl ? this.key(entry.bookmarkUrl) : key, entry]));
        const before = JSON.stringify([...this.byKey]);
        this.byKey = next;
        this.limit = Number(data?.limit) || this.limit;
        this.total = Number(data?.total) || 0;
        if (JSON.stringify([...next]) !== before) {
            document.dispatchEvent(new CustomEvent('feedwatch:changed'));
        }
    }

    /** Fetch the watch list once per page view; `force` asks again. */
    async load({ force = false } = {}) {
        if (this._loading && !force) return this._loading;
        if (this.suppressed()) { this._apply({}); return true; }
        this._loading = (async () => {
            try {
                const res = await fetch('/api/feeds/watch');
                if (!res.ok) return false;
                this._apply(await res.json());
                return true;
            } catch {
                return false;
            } finally {
                this._loading = null;
            }
        })();
        return this._loading;
    }

    watchFor(bookmark) {
        return this.byKey.get(this.key(bookmark?.url)) || null;
    }

    isWatched(bookmark) {
        return (this.watchFor(bookmark)?.feeds?.length || 0) > 0;
    }

    _t(key, fallback) {
        const translated = this.dash?.language?.t?.(key);
        return translated && translated !== key ? translated : fallback;
    }

    /** "5 min ago", "2 h ago": the same wording the Watched feeds list uses. */
    agoText(ms) {
        const m = Math.max(0, Math.round((Date.now() - Number(ms)) / 60000));
        if (!ms) return this._t('config.feedWatchNeverChecked', 'not checked yet');
        if (m < 1) return this._t('dashboard.previewAgoNow', 'just now');
        if (m < 60) return this._t('dashboard.previewAgoMinutes', '{count} min ago').replace('{count}', String(m));
        const h = Math.round(m / 60);
        if (h < 24) return this._t('dashboard.previewAgoHours', '{count} h ago').replace('{count}', String(h));
        return this._t('dashboard.previewAgoDays', '{count} d ago').replace('{count}', String(Math.round(h / 24)));
    }

    /** Why a feed failed, in words; '' when the server left no code. */
    errorReason(feed) {
        const code = String(feed?.lastError || '');
        if (!code) return '';
        const status = Number(feed.lastStatus) || 0;
        if (code === 'http-404') return this._t('config.feedWatchErr404', 'Not found (404)');
        if (code === 'http-410') return this._t('config.feedWatchErr410', 'Gone (410)');
        if (code === 'timeout') return this._t('config.feedWatchErrTimeout', 'Timed out');
        if (code === 'unreachable') return this._t('config.feedWatchErrUnreachable', 'Could not connect');
        if (code === 'not-a-feed') return this._t('config.feedWatchErrNotFeed', 'No longer a feed');
        if (code === 'refused') return this._t('config.feedWatchErrRefused', 'Address not allowed');
        if (code.startsWith('http-')) return this._t('config.feedWatchErrHttp', 'Server error ({status})').replace('{status}', String(status || code.slice(5)));
        return '';
    }

    /**
     * What the small feed icon on a watched row says: its state (ok, muted or
     * unhealthy) and the sentence for it. Null for a bookmark nobody watches.
     */
    rowIconFor(bookmark) {
        const entry = this.watchFor(bookmark);
        const feeds = entry?.feeds || [];
        if (!feeds.length) return null;
        const sick = feeds.find((f) => f.retired === true || f.paused === true || Number(f.failures) > 0 || f.lastError);
        const parts = [];
        let state = 'ok';
        if (sick) {
            state = 'unhealthy';
            const stopped = sick.retired === true || sick.paused === true;
            parts.push(stopped ? this._t('dashboard.feedWatchRowPaused', 'Paused') : this._t('dashboard.feedWatchRowFailing', 'Not responding'));
            const reason = this.errorReason(sick);
            if (reason) parts.push(reason);
        } else {
            if (entry.muted === true) state = 'muted';
            const minutes = Math.min(...feeds.map((f) => Number(f.intervalMinutes) || 60));
            const checked = Math.min(...feeds.map((f) => Number(f.checkedAt) || 0));
            const every = this._t('dashboard.feedWatchRowEvery', 'every {interval}')
                .replace('{interval}', window.FeedWatchPicker?.intervalWords?.(minutes) || '');
            const head = feeds.length > 1
                ? this._t(state === 'muted' ? 'dashboard.feedWatchRowMutedMany' : 'dashboard.feedWatchRowMany',
                    state === 'muted' ? 'Watching {count} feeds, muted' : 'Watching {count} feeds').replace('{count}', String(feeds.length))
                : this._t(state === 'muted' ? 'dashboard.feedWatchRowMuted' : 'dashboard.feedWatchRow',
                    state === 'muted' ? 'Watching, muted' : 'Watching');
            parts.push(head, every, this._t('dashboard.feedWatchRowChecked', 'checked {ago}').replace('{ago}', this.agoText(checked)));
        }
        return { state, label: parts.join(' · ') };
    }

    /** What is new for this bookmark, or null when nothing is. */
    newsFor(bookmark) {
        const entry = this.watchFor(bookmark);
        if (!entry || !(Number(entry.newCount) > 0)) return null;
        return {
            newCount: Number(entry.newCount),
            newest: entry.newest || null,
            // Up to three unread items, newest first (the hover card pages them).
            newItems: Array.isArray(entry.newItems) ? entry.newItems : [],
            newAt: Number(entry.newAt) || 0,
            muted: entry.muted === true,
        };
    }

    totalNew() {
        let sum = 0;
        this.byKey.forEach((entry) => { sum += Number(entry.newCount) || 0; });
        return sum;
    }

    /**
     * How many bookmarks have news. A muted feed counts in the badges and the
     * paper but never calls out, so `loud` leaves it out for the bell.
     */
    sitesWithNews({ loud = false } = {}) {
        let n = 0;
        this.byKey.forEach((entry) => {
            if (Number(entry.newCount) > 0 && !(loud && entry.muted === true)) n += 1;
        });
        return n;
    }

    newestNewAt({ loud = false } = {}) {
        let at = 0;
        this.byKey.forEach((entry) => {
            if (Number(entry.newCount) > 0 && !(loud && entry.muted === true)) at = Math.max(at, Number(entry.newAt) || 0);
        });
        return at;
    }

    async candidates(url) {
        const res = await fetch(`/api/feeds/watch/candidates?url=${encodeURIComponent(url)}`);
        if (!res.ok) return { feeds: [] };
        return res.json();
    }

    /**
     * Set the whole set of feeds watched for one bookmark.
     * @returns {Promise<{ok: boolean, error?: string, feedUrl?: string, watch?: object}>}
     */
    async save(url, feeds) {
        let res;
        try {
            res = await this._fetch()('/api/feeds/watch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // seed: the feed's newest entries start as news, so the popover has something to show.
                body: JSON.stringify({ bookmarkUrl: url, feeds, seed: true }),
            });
        } catch {
            return { ok: false, error: 'network' };
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, error: data?.error || String(res.status), feedUrl: data?.feedUrl };
        await this.load({ force: true });
        return { ok: true, watch: data?.watch };
    }

    async unwatch(url) {
        let res;
        try {
            res = await this._fetch()('/api/feeds/unwatch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookmarkUrl: url }),
            });
        } catch {
            return false;
        }
        if (res.ok) await this.load({ force: true });
        return res.ok;
    }

    /**
     * Change one watched feed: interval, mute, pause or word filters. Only the
     * fields given change; the answer replaces the local copy.
     * @returns {Promise<{ok: boolean, error?: string}>}
     */
    async updateFeed(bookmarkUrl, feedUrl, fields) {
        let res;
        try {
            res = await this._fetch()('/api/feeds/watch/feed', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookmarkUrl, feedUrl, ...fields }),
            });
        } catch {
            return { ok: false, error: 'network' };
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, error: data?.error || String(res.status) };
        await this.load({ force: true });
        return { ok: true };
    }

    /** Every feed watched for these bookmarks gets one interval. */
    async setIntervalFor(bookmarkUrls, intervalMinutes) {
        let res;
        try {
            res = await this._fetch()('/api/feeds/watch/interval', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookmarkUrls, intervalMinutes }),
            });
        } catch {
            return { ok: false, changed: 0 };
        }
        const data = await res.json().catch(() => ({}));
        if (res.ok) await this.load({ force: true });
        return { ok: res.ok, changed: Number(data?.changed) || 0 };
    }

    /**
     * The newest item of a watched bookmark, for the Bookmarks view: when it
     * was published, its headline, and whether it is still unread.
     * @returns {{at: number, title: string, unread: boolean}|null}
     */
    latestFor(bookmark) {
        const entry = this.watchFor(bookmark);
        if (!entry || !Number(entry.latestAt)) return null;
        return {
            at: Number(entry.latestAt),
            title: String(entry.latestTitle || ''),
            unread: Number(entry.newCount) > 0,
        };
    }

    /** Ask a paused feed again right now. */
    async retry(url, feedUrl) {
        let res;
        try {
            res = await this._fetch()('/api/feeds/watch/retry', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookmarkUrl: url, feedUrl }),
            });
        } catch {
            return false;
        }
        if (res.ok) await this.load({ force: true });
        return res.ok;
    }

    /**
     * The row was opened. The server recomputes the count from lastOpened, so
     * this is only the local half, as for Fresh.
     */
    markOpened(bookmark) {
        const key = this.key(bookmark?.url);
        const entry = this.byKey.get(key);
        if (!entry || !(Number(entry.newCount) > 0)) return;
        this.byKey.set(key, { ...entry, newCount: 0, newest: null });
        this._evaluateWindow();
        // The tab title and the rows follow now, not at the next poll.
        document.dispatchEvent(new CustomEvent('feedwatch:changed'));
    }

    windowMs() {
        const minutes = Number(this.dash?.settings?.feedWatchWindowMinutes) || 60;
        return minutes * 60 * 1000;
    }

    /**
     * Where the "news is open for you" window stands: none, pending (news came
     * while the tab was hidden), open or closed. Kept per device.
     */
    _evaluateWindow() {
        const model = window.FeedWatchWindow;
        if (!model) return this._phase;
        let stored = null;
        try { stored = JSON.parse(localStorage.getItem('nextdash.feedWatchWindow') || 'null'); } catch { /* no storage */ }
        const result = model.next(stored, {
            newestNewAt: this.newestNewAt(),
            now: Date.now(),
            visible: document.visibilityState !== 'hidden',
            windowMs: this.windowMs(),
        });
        // Only when it changed: this runs for every row of a render.
        const same = (a, b) => (a?.newestNewAt || 0) === (b?.newestNewAt || 0) && (a?.startedAt || 0) === (b?.startedAt || 0);
        if (!same(stored, result.stored) || (!stored && result.stored) || (stored && !result.stored)) {
            try {
                if (result.stored) localStorage.setItem('nextdash.feedWatchWindow', JSON.stringify(result.stored));
                else localStorage.removeItem('nextdash.feedWatchWindow');
            } catch { /* no storage */ }
        }
        const changed = result.phase !== this._phase;
        this._phase = result.phase;
        this._remainingMs = result.remainingMs;
        if (changed) document.dispatchEvent(new CustomEvent('feedwatch:changed'));
        return this._phase;
    }

    windowPhase() { return this._evaluateWindow(); }

    /** The length of the window in ms, for the bar. */
    windowLength() { return this.windowMs(); }

    windowRemainingMs() {
        this._evaluateWindow();
        return this._remainingMs;
    }

    /**
     * Keep the window honest: re-evaluate when the tab comes back, and on a
     * slow tick (a fast one while the news modal is open, for its bar).
     */
    start() {
        if (this._timer !== null) return;
        // The server polls each feed at most hourly; this only picks up what it
        // found, so a slow client tick is enough.
        setInterval(() => {
            if (document.visibilityState !== 'hidden') void this.load({ force: true });
        }, window.NextdashPace?.every('feeds', 5 * 60 * 1000) ?? 5 * 60 * 1000);
        const refreshSignals = () => {
            this._evaluateWindow();
            const open = this._phase === 'open' || this._phase === 'pending';
            window.FeedWatchTabBadge?.set(open ? this.totalNew() : 0);
        };
        document.addEventListener('feedwatch:changed', refreshSignals);
        // ?news=1 is where a push notification lands.
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.get('news') === '1') {
                url.searchParams.delete('news');
                history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
                void window.FeedWatchNews?.open();
            }
        } catch { /* no URL */ }
        document.addEventListener('visibilitychange', () => {
            this._evaluateWindow();
            if (document.visibilityState === 'visible') {
                void this.load({ force: true });
            }
        });
        const queueRender = () => {
            if (this._renderQueued) return;
            this._renderQueued = true;
            requestAnimationFrame(() => {
                this._renderQueued = false;
                // Not under a row being dragged: once it is let go.
                if (window.__dragReorderState?.selected?.isConnected) {
                    setTimeout(queueRender, 1000);
                    return;
                }
                // Config → Watch feeds paints its own list; drawing the whole
                // section again took the field being typed in away.
                if (this.dash?.activeView === 'config' && this.dash.config?.instance?.section === 'feed-watch') return;
                // Keeps the reader's place: a watch saved from the modal must
                // not throw the page back to the top.
                const rc = this.dash?.renderCore;
                if (rc?.redrawKeepingPlace) rc.redrawKeepingPlace(null, { forceFull: false });
                else this.dash?.renderDashboard?.();
            });
        };
        document.addEventListener('feedwatch:changed', queueRender);
        // The first load answered before this listened: the rows drawn so far
        // do not know which bookmarks are watched.
        if (this.byKey.size) queueRender();
        const tick = () => {
            this._evaluateWindow();
            const fast = window.FeedWatchNews?.isOpen?.();
            this._timer = setTimeout(tick, fast ? 1000 : 30000);
        };
        tick();
        refreshSignals();
    }

    /** Mark a bookmark's news read: locally at once, then on the server. */
    markSeen(bookmark) {
        const key = this.key(bookmark?.url);
        const entry = this.byKey.get(key);
        if (!entry || !(Number(entry.newCount) > 0)) return;
        this.byKey.set(key, { ...entry, newCount: 0, newest: null });
        document.dispatchEvent(new CustomEvent('feedwatch:changed'));
        void this._fetch()('/api/feeds/watch/seen', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookmarkUrl: bookmark.url }),
        }).catch(() => {});
    }

    /** Every unread item across the watched feeds. */
    unreadTotal() { return this.totalNew(); }

    /**
     * Mark single items read or unread. The count moves at once; the answer
     * from the server (which knows the rule) replaces it.
     */
    async markItems(bookmarkUrl, feedUrl, ids, read) {
        const key = this.key(bookmarkUrl);
        const entry = this.byKey.get(key);
        if (!entry || !Array.isArray(ids) || !ids.length) return false;
        const step = read ? -ids.length : ids.length;
        const guess = Math.max(0, (Number(entry.newCount) || 0) + step);
        this.byKey.set(key, { ...entry, newCount: guess, newest: guess > 0 ? entry.newest : null });
        document.dispatchEvent(new CustomEvent('feedwatch:changed'));
        let res;
        try {
            res = await this._fetch()('/api/feeds/watch/read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookmarkUrl, feedUrl, ids, read: read === true }),
            });
        } catch {
            res = null;
        }
        await this.load({ force: true });
        return !!res?.ok;
    }

    /** One site's news is read; the same as opening its bookmark. */
    async markSiteRead(bookmarkUrl) {
        const key = this.key(bookmarkUrl);
        const entry = this.byKey.get(key);
        if (Number(entry?.newCount) > 0) {
            this.byKey.set(key, { ...entry, newCount: 0, newest: null });
            document.dispatchEvent(new CustomEvent('feedwatch:changed'));
        }
        // Sent whatever this page counted: the news window can show an item
        // found after the page last looked.
        try {
            await this._fetch()('/api/feeds/watch/seen', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookmarkUrl }),
            });
        } catch { /* the load below shows what the server holds */ }
        await this.load({ force: true });
    }

    /** Everything is read, on every watched site. */
    async markAllRead() {
        this.byKey.forEach((entry, key) => {
            if (Number(entry.newCount) > 0) this.byKey.set(key, { ...entry, newCount: 0, newest: null });
        });
        document.dispatchEvent(new CustomEvent('feedwatch:changed'));
        let res;
        try {
            res = await this._fetch()('/api/feeds/watch/seen', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ all: true }),
            });
        } catch {
            res = null;
        }
        await this.load({ force: true });
        return !!res?.ok;
    }

    /** The unread items, newest first; one bookmark's when `key` is given. */
    async items(key = '') {
        try {
            const address = this.byKey.get(key)?.bookmarkUrl || key;
            const res = await fetch(`/api/feeds/watch/items${key ? `?key=${encodeURIComponent(address)}` : ''}`);
            if (!res.ok) return [];
            return (await res.json()).items || [];
        } catch {
            return [];
        }
    }

    /**
     * What the news modal lists: the new items, then the feeds' other current
     * entries ("earlier"), so there is more to read than what was just found.
     * @returns {Promise<{items: object[], earlier: object[]}>}
     */
    async news(key = '') {
        try {
            // The server makes its own key of what it is asked for.
            const address = this.byKey.get(key)?.bookmarkUrl || key;
            const res = await fetch(`/api/feeds/watch/items${key ? `?key=${encodeURIComponent(address)}` : ''}`);
            if (!res.ok) return { items: [], earlier: [], failed: true };
            const data = await res.json();
            return { items: data.items || [], earlier: (data.recent || []).map((r) => ({ ...r, earlier: true })) };
        } catch {
            return { items: [], earlier: [], failed: true };
        }
    }

    /** Check every watch now, whatever its interval. */
    async pollNow() {
        const res = await this._fetch()('/api/feeds/watch/poll', { method: 'POST' });
        if (!res.ok) return null;
        const data = await res.json();
        this._apply({ watches: data.watches, limit: this.limit, total: this.total });
        await this.load({ force: true });
        return { polled: Number(data.polled) || 0, fresh: Number(data.fresh) || 0 };
    }
}

DashboardFeedWatch.PHONE_KEY = 'nextdash:mobile-watch-feeds';
window.DashboardFeedWatch = DashboardFeedWatch;
