/**
 * Optional write token for destructive API calls (NEXTDASH_WRITE_TOKEN).
 */
(function (global) {
    'use strict';

    function readWriteToken() {
        return document.querySelector('meta[name="nextdash-write-token"]')?.content?.trim() || '';
    }

    global.nextDashWriteHeaders = function nextDashWriteHeaders(extraHeaders) {
        const headers = { ...(extraHeaders || {}) };
        const token = readWriteToken();
        if (token) {
            headers['X-NextDash-Token'] = token;
        }
        return headers;
    };

    /*
     * The sentence in a failed answer. An /api/ failure is JSON,
     * {"error": "<sentence>", "code": "<code>"} (internal/app/api_errors.go);
     * a proxy or a route mocked in a test can still answer in plain text, and
     * that text is the sentence. Takes the raw body, or the response itself
     * (and then reads it, so the caller must not have).
     */
    global.nextDashErrorMessage = function nextDashErrorMessage(raw) {
        const text = String(raw ?? '').trim();
        if (!text.startsWith('{')) return text;
        try {
            const body = JSON.parse(text);
            const said = typeof body?.message === 'string' && body.message.trim()
                ? body.message
                : body?.error;
            return typeof said === 'string' ? said.trim() : text;
        } catch {
            return text;
        }
    };
    global.nextDashErrorText = async function nextDashErrorText(response) {
        let raw = '';
        try { raw = await response.text(); } catch { /* no body */ }
        return global.nextDashErrorMessage(raw);
    };

    /*
     * Tags a save took off a bookmark come back as refusals the server just
     * recorded (internal/app/tag_refusals.go). They go into the settings this
     * tab holds at once: its next settings save sends the whole list, and an
     * older list would quietly put the refused tags back on offer.
     */
    function takeRefusedTags(response) {
        const text = (name) => {
            const raw = String(response?.headers?.get?.(name) || '');
            // The server writes UTF-8; a header is read byte for byte as Latin-1.
            try {
                return new TextDecoder('utf-8', { fatal: true })
                    .decode(Uint8Array.from(raw, (c) => {
                        if (c.charCodeAt(0) > 255) throw new RangeError('not a byte');
                        return c.charCodeAt(0);
                    }));
            } catch {
                return raw;
            }
        };
        const read = (name) => text(name)
            .split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
        const refused = read('X-NextDash-Refused-Tags');
        // And the ones a save took back: a tag put on a bookmark again.
        const wanted = new Set(read('X-NextDash-Wanted-Tags'));
        const dash = global.dashboardInstance;
        if ((!refused.length && !wanted.size) || !dash?.settings) return;
        const list = Array.isArray(dash.settings.dismissedTagSuggestions) ? dash.settings.dismissedTagSuggestions : [];
        const next = list.filter((entry) => !wanted.has(entry))
            .concat(refused.filter((entry) => !list.includes(entry)));
        if (next.length === list.length && next.every((entry, i) => entry === list[i])) return;
        dash.settings.dismissedTagSuggestions = next;
        global.TagSuggestLive?.changed?.(dash);
    }

    /*
     * A bookmark that moved or got another address took its container link
     * along on the server (internal/app/bookmark_address_moves.go). Read back at
     * once: this tab's next settings save sends the links it holds.
     */
    function takeMovedAddresses(response) {
        if (response?.headers?.get?.('X-NextDash-Moved-Addresses') !== '1') return;
        void global.dashboardInstance?.data?.adoptMovedAddresses?.();
    }

    /*
     * The revision of each page this tab holds, as the server gave it.
     *
     * Saving a page's bookmarks or categories sends the whole list this tab
     * has. A tab that loaded the page before a phone, the extension or a
     * script added a bookmark sent its older list, and the new bookmark was
     * gone. So a read of a page answers with its revision, a save made from
     * the list in memory sends that revision back (`pageRev: true`), and the
     * server refuses the save when the page has moved on (page_rev.go).
     *
     * A write from this tab that changes a page some other way (one bookmark
     * added, edited, moved, deleted or switched to another check mode) moves
     * the page's revision too. It used to drop every revision held here, and
     * the next save went unchecked: when another device had added a bookmark
     * in the meantime, that save took it off again. Now the write answers with
     * each page's revision before and after it (page_rev.go, pageRevReport),
     * and the held one is replaced only when it is the one from before: then
     * nothing else happened to the page between this tab's read and its
     * write. A whole-list save sent without a revision (a few callers still
     * do) answers the same way. Otherwise, and after a write that does not
     * answer them, the held
     * revision stays: the next save is refused and the page is read again,
     * which costs a moment and never a bookmark.
     */
    const PAGE_REV_HEADER = 'X-NextDash-Page-Rev';
    const PAGE_REV_PREV_HEADER = 'X-NextDash-Page-Rev-Prev';
    // Held when the two reads of one page load disagree (see take).
    const UNSETTLED = 'unsettled';
    const pageRevs = new Map();
    /*
     * Counts the page loads of each page. A write sent before a load and
     * answered after it may not be in what the load read, so its answer
     * must not move the revision the load just set.
     */
    const pageLoads = new Map();
    const PAGE_LIST_SAVE = /^\/api\/(?:bookmarks|categories)\?(?:.*&)?page=(\d+)(?:&|$)/;

    global.nextDashPageRevs = {
        header: PAGE_REV_HEADER,
        /** A save of this page is on its way: the revision held here is about to move. */
        saving(pageId) {
            return pageSaveQueue.has(Number(pageId));
        },
        get(pageId) {
            return pageRevs.get(Number(pageId)) || '';
        },
        set(pageId, rev) {
            const id = Number(pageId);
            if (!Number.isFinite(id)) return;
            if (rev) pageRevs.set(id, String(rev));
            else pageRevs.delete(id);
        },
        /*
         * The revision a read of one page answered with, for a save made from
         * that read (`pageRev: nextDashPageRevs.of(response)`).
         */
        of(response) {
            return String(response?.headers?.get?.(PAGE_REV_HEADER) || '');
        },
        /*
         * From the two reads of one page load. They run side by side, so a
         * change between them gives two revisions: then neither list is known
         * to belong with the other. A revision that matches no page is held
         * then, so the next save is refused and the page read again; holding
         * none let that save through unchecked.
         */
        take(pageId, bookmarksResponse, categoriesResponse) {
            const id = Number(pageId);
            if (Number.isFinite(id)) pageLoads.set(id, (pageLoads.get(id) || 0) + 1);
            const a = bookmarksResponse?.headers?.get?.(PAGE_REV_HEADER) || '';
            const b = categoriesResponse?.headers?.get?.(PAGE_REV_HEADER) || '';
            this.set(pageId, a && a === b ? a : (a || b ? UNSETTLED : ''));
        },
    };

    // "3=ab12,7=cd34" -> Map(3 => 'ab12', 7 => 'cd34')
    function readPageRevList(value) {
        const out = new Map();
        String(value || '').split(',').forEach((entry) => {
            const at = entry.indexOf('=');
            if (at < 1) return;
            const id = Number(entry.slice(0, at).trim());
            const rev = entry.slice(at + 1).trim();
            if (Number.isFinite(id) && rev) out.set(id, rev);
        });
        return out;
    }

    /*
     * Take the revisions a write of this tab's answered with, page by page:
     * only where the held one is the one from before the write, and only when
     * the page was not loaded again while the write was on its way.
     */
    function advancePageRevs(response, loadsAtSend) {
        const prevs = readPageRevList(response?.headers?.get?.(PAGE_REV_PREV_HEADER));
        if (!prevs.size || !response.ok) return;
        const nexts = readPageRevList(response.headers.get(PAGE_REV_HEADER));
        prevs.forEach((prev, id) => {
            const next = nexts.get(id);
            if (!next || (pageLoads.get(id) || 0) !== (loadsAtSend.get(id) || 0)) return;
            if (pageRevs.get(id) === prev) pageRevs.set(id, next);
        });
    }

    // One checked save of a page at a time: the second is made from the
    // revision the first one answers with, not from the one both started on.
    const pageSaveQueue = new Map();

    /*
     * A refused save keeps the revision it was refused with. Dropping it there
     * was the obvious thing and it was wrong: the tab reloads the page next,
     * a reload first flushes whatever is still waiting to be saved, and that
     * save went out unchecked and wrote the old list over the new one after
     * all. Held on to, the old revision goes on refusing every save from this
     * tab until a fresh read of the page replaces it.
     *
     * The same for a save that failed some other way: the revision stays. If
     * the save did land, the next one is refused and the page is read again,
     * which costs a moment; guessing the other way costs a bookmark.
     *
     * `ownRev` is a save made from a read of its own rather than from the
     * lists this tab holds (`pageRev: '<revision>'`, from readPageForSave):
     * it is checked against that read, and its answer replaces the held
     * revision only when the two were the same.
     */
    function sendPageSave(url, options, pageId, ownRev) {
        const held = global.nextDashPageRevs.get(pageId);
        const rev = ownRev || held;
        if (rev) options.headers = { ...options.headers, [PAGE_REV_HEADER]: rev };
        return fetch(url, options).then(async (response) => {
            try {
                const body = await response.clone().json();
                if (response.ok && body?.rev) {
                    if (!ownRev || global.nextDashPageRevs.get(pageId) === ownRev) {
                        global.nextDashPageRevs.set(pageId, body.rev);
                    }
                } else if (response.status === 409 && body?.error === 'stale_page') {
                    global.dispatchEvent?.(new CustomEvent('nextdash:page-stale', { detail: { pageId } }));
                }
            } catch {
                // Not JSON: nothing to learn from it.
            }
            return response;
        });
    }

    /*
     * A fresh read of one page for a save made from it: the bookmarks or the
     * categories, with the revision they were read at. The save sends it back
     * (`pageRev: rev`), so a change made elsewhere between the read and the
     * save is refused instead of written over.
     */
    global.nextDashReadPageForSave = async function nextDashReadPageForSave(kind, pageId) {
        const what = kind === 'categories' ? 'categories' : 'bookmarks';
        const response = await fetch(`/api/${what}?page=${encodeURIComponent(pageId)}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const list = await response.json();
        return { list: Array.isArray(list) ? list : [], rev: response.headers.get(PAGE_REV_HEADER) || '' };
    };

    /** fetch() with X-NextDash-Token merged when configured. */
    global.nextDashFetch = function nextDashFetch(url, init) {
        const { pageRev, ...options } = { ...(init || {}) };
        const isWrite = String(options.method || 'GET').toUpperCase() !== 'GET';
        options.headers = global.nextDashWriteHeaders(options.headers);
        const path = String(url || '');
        const listSave = isWrite && pageRev ? PAGE_LIST_SAVE.exec(path) : null;
        let request;
        if (listSave) {
            const pageId = Number(listSave[1]);
            const prior = pageSaveQueue.get(pageId) || Promise.resolve();
            const ownRev = typeof pageRev === 'string' ? pageRev : '';
            request = prior.catch(() => {}).then(() => sendPageSave(url, options, pageId, ownRev));
            pageSaveQueue.set(pageId, request);
            const done = () => { if (pageSaveQueue.get(pageId) === request) pageSaveQueue.delete(pageId); };
            request.then(done, done);
        } else if (isWrite) {
            const loadsAtSend = new Map(pageLoads);
            request = fetch(url, options).then((response) => {
                try {
                    advancePageRevs(response, loadsAtSend);
                } catch {
                    // Bookkeeping only: a revision not taken costs a reload.
                }
                return response;
            });
        } else {
            request = fetch(url, options);
        }
        return request.then((response) => {
            try {
                takeRefusedTags(response);
                takeMovedAddresses(response);
            } catch {
                // Bookkeeping only: the save itself already happened.
            }
            return response;
        });
    };

    /*
     * One request per address for the GETs the page asks for over and over.
     *
     * Start-up has many readers of the same few routes -- the bell's sources,
     * the corner cards, the health badge, the net badges -- each fetching for
     * itself, and the bell looks at all of its sources again whenever a card
     * changes. A fresh install asked for the health facts ten times in its
     * first eight seconds. Callers now share one request: one still on its way,
     * or one answered less than FRESH_MS ago.
     *
     * Kept only while it is known to be right:
     *   - only a 2xx answer is kept; an error or a failed request is dropped the
     *     moment it settles, so the next caller asks again;
     *   - any write from this tab (every non-GET fetch, through nextDashFetch or
     *     not) drops everything, when it starts and again when it answers, so
     *     a read that raced the write is not kept either;
     *   - so do a change of the data revision seen here and the tab coming back
     *     into view; a live-channel event drops the reads it is about
     *     (live-channel.js);
     *   - /api/data-revision itself is only shared while on its way: it is how
     *     this tab finds changes made elsewhere, so every poll asks the server.
     * `fresh: true` always asks the server, and its answer is the one kept.
     * Each caller gets its own copy of the response, as a body can be read once.
     */
    const FRESH_MS = 4000;
    const SHARE_IN_FLIGHT_ONLY = /^\/api\/data-revision(?:[?#]|$)/;
    const shared = new Map();
    let lastRevision = '';

    /*
     * Drop what is kept: everything, or only the addresses that start with one
     * of `prefixes` (a live event names what changed, so it drops only that).
     */
    function invalidateShared(prefixes) {
        if (!Array.isArray(prefixes)) {
            shared.clear();
            return;
        }
        [...shared.keys()].forEach((key) => {
            if (prefixes.some((prefix) => key.startsWith(prefix))) shared.delete(key);
        });
    }

    // POSTs that change nothing any shared read returns: questions sent as a
    // body (icon matching, note rendering, the catalogue for a typed link) and
    // the usage counters. A route
    // that is missing here only costs a request that could have been shared.
    const READS_AS_POST = /^\/api\/(?:icon-sets\/(?:match|search)|widgets\/notes\/render|tags\/catalogue|track-[a-z]+)(?:[?#]|$)/;
    /*
     * Writes that are known to change only a few reads drop only those. Every
     * other write drops everything, which is never wrong, only a request more.
     */
    const HEALTH_READS = ['/api/bookmark-health', '/api/health', '/api/net/'];
    const WRITE_SCOPES = [
        // The statuses this tab pinged: they land in the health report only,
        // not in what the network tests measured.
        [/^\/api\/health\/statuses(?:[?#]|$)/, ['/api/bookmark-health', '/api/health']],
        // The hosts this tab has seen: discovery's own data only.
        [/^\/api\/discovery\/host-seen(?:[?#]|$)/, ['/api/discovery']],
    ];
    function pathOf(input) {
        const raw = typeof input === 'string' ? input : String(input?.url || input || '');
        try {
            return new URL(raw, global.location?.href || 'http://localhost/').pathname;
        } catch {
            return raw;
        }
    }

    /*
     * Every write this tab makes passes here. Patching fetch once is the only
     * way to see the writes that do not go through nextDashFetch (a few dozen
     * call sites post with plain fetch); the call itself is untouched.
     */
    const rawFetch = typeof global.fetch === 'function' ? global.fetch.bind(global) : null;
    if (rawFetch) {
        global.fetch = function fetchSeeingWrites(input, init) {
            const method = String(init?.method || input?.method || 'GET').toUpperCase();
            if (method === 'GET' || method === 'HEAD' || READS_AS_POST.test(pathOf(input))) {
                return rawFetch(input, init);
            }
            const path = pathOf(input);
            const scope = WRITE_SCOPES.find(([pattern]) => pattern.test(path))?.[1];
            invalidateShared(scope);
            const request = rawFetch(input, init);
            const settled = () => { invalidateShared(scope); };
            request.then(settled, settled);
            return request;
        };
    }

    // A revision that moved means something changed here or elsewhere.
    function noteRevision(response) {
        response.clone().json().then((body) => {
            const next = `${body?.revision || ''}|${body?.settingsRevision || ''}`;
            if (lastRevision && next !== lastRevision) invalidateShared();
            lastRevision = next;
        }).catch(() => {});
    }

    global.nextDashFetchShared = function nextDashFetchShared(url, init) {
        const { fresh, ...options } = init || {};
        const method = String(options.method || 'GET').toUpperCase();
        if (method !== 'GET' || options.signal || typeof fetch !== 'function') {
            return fetch(url, options);
        }
        const key = String(url);
        const now = Date.now();
        let entry = fresh ? null : shared.get(key);
        if (entry && entry.at && (SHARE_IN_FLIGHT_ONLY.test(key) || now - entry.at > FRESH_MS)) {
            entry = null;
        }
        if (!entry) {
            const pending = fetch(url, options);
            entry = { pending, at: 0 };
            shared.set(key, entry);
            const mine = entry;
            pending.then((response) => {
                if (SHARE_IN_FLIGHT_ONLY.test(key) && response.ok) noteRevision(response);
                if (shared.get(key) !== mine) return;
                if (response.ok) mine.at = Date.now();
                else shared.delete(key);
            }, () => {
                if (shared.get(key) === mine) shared.delete(key);
            });
        }
        return entry.pending.then((response) => response.clone());
    };
    global.nextDashFetchShared.invalidate = invalidateShared;
    global.nextDashFetchShared.HEALTH_READS = HEALTH_READS;

    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') invalidateShared();
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
