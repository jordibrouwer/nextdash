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
     * Tags a save took off a bookmark come back as refusals the server just
     * recorded (internal/app/tag_refusals.go). They go into the settings this
     * tab holds at once: its next settings save sends the whole list, and an
     * older list would quietly put the refused tags back on offer.
     */
    function takeRefusedTags(response) {
        const read = (name) => String(response?.headers?.get?.(name) || '')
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
     * The revision of each page this tab holds, as the server gave it.
     *
     * Saving a page's bookmarks or categories sends the whole list this tab
     * has. A tab that loaded the page before a phone, the extension or a
     * script added a bookmark sent its older list, and the new bookmark was
     * gone. So a read of a page answers with its revision, a save made from
     * the list in memory sends that revision back (`pageRev: true`), and the
     * server refuses the save when the page has moved on (page_rev.go).
     *
     * A revision is only kept while it is known to be right. A write from this
     * tab that changes a page some other way (an add, a move, a restore, an
     * import) drops them all: the next save then goes unchecked, as every save
     * did before, rather than being refused for a change this tab made itself.
     * A write that is not on the list below keeps them, so a route that is
     * missing here costs one refused save and a reload, never a lost bookmark.
     */
    const PAGE_REV_HEADER = 'X-NextDash-Page-Rev';
    const pageRevs = new Map();
    // Writes that can change the bookmarks or the categories of a page.
    const CHANGES_PAGES = [
        /^\/api\/bookmarks(?:[/?#]|$)/,
        /^\/api\/categories(?:[/?#]|$)/,
        /^\/api\/pages(?:[?#]|$)/,
        /^\/api\/pages\/template(?:[/?#]|$)/,
        /^\/api\/pages\/\d+(?:[?#]|$)/,
        /^\/api\/trash\/restore(?:[/?#]|$)/,
        /^\/api\/health\/(?!statuses(?:[?#]|$))/,
        /^\/api\/inbox(?:[/?#]|$)/,
        /^\/api\/import(?:[/?#]|$)/,
        /^\/api\/discovery(?!\/host-seen)(?:[/?#]|$)/,
        /^\/api\/reminders(?:[/?#]|$)/,
        /^\/api\/sources(?:[/?#]|$)/,
        /^\/api\/page-templates(?:[/?#]|$)/,
        /^\/api\/auto-backups(?:[/?#]|$)/,
        /^\/api\/reset(?:[/?#]|$)/,
        /^\/api\/tags\/(?!catalogue|lookup|keywords|scan)/,
        /^\/api\/ai(?:[/?#]|$)/,
        /^\/api\/mcp(?:[/?#]|$)/,
    ];
    const PAGE_LIST_SAVE = /^\/api\/(?:bookmarks|categories)\?(?:.*&)?page=(\d+)(?:&|$)/;

    global.nextDashPageRevs = {
        header: PAGE_REV_HEADER,
        get(pageId) {
            return pageRevs.get(Number(pageId)) || '';
        },
        set(pageId, rev) {
            const id = Number(pageId);
            if (!Number.isFinite(id)) return;
            if (rev) pageRevs.set(id, String(rev));
            else pageRevs.delete(id);
        },
        forget(pageId) {
            if (pageId == null) pageRevs.clear();
            else pageRevs.delete(Number(pageId));
        },
        /*
         * From the two reads of one page load. They run side by side, so a
         * change between them gives two revisions: then neither list is known
         * to belong with the other, and the page's saves go unchecked.
         */
        take(pageId, bookmarksResponse, categoriesResponse) {
            const a = bookmarksResponse?.headers?.get?.(PAGE_REV_HEADER) || '';
            const b = categoriesResponse?.headers?.get?.(PAGE_REV_HEADER) || '';
            this.set(pageId, a && a === b ? a : '');
        },
    };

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
     */
    function sendPageSave(url, options, pageId) {
        const rev = global.nextDashPageRevs.get(pageId);
        if (rev) options.headers = { ...options.headers, [PAGE_REV_HEADER]: rev };
        return fetch(url, options).then(async (response) => {
            try {
                const body = await response.clone().json();
                if (response.ok && body?.rev) {
                    global.nextDashPageRevs.set(pageId, body.rev);
                } else if (response.status === 409 && body?.error === 'stale_page') {
                    global.dispatchEvent?.(new CustomEvent('nextdash:page-stale', { detail: { pageId } }));
                }
            } catch {
                // Not JSON: nothing to learn from it.
            }
            return response;
        });
    }

    /** fetch() with X-NextDash-Token merged when configured. */
    // Counts the writes this tab has started; see nextDashFetchShared.
    let writeEpoch = 0;

    global.nextDashFetch = function nextDashFetch(url, init) {
        const { pageRev, ...options } = { ...(init || {}) };
        const isWrite = String(options.method || 'GET').toUpperCase() !== 'GET';
        if (isWrite) writeEpoch += 1;
        options.headers = global.nextDashWriteHeaders(options.headers);
        const path = String(url || '');
        const listSave = isWrite && pageRev ? PAGE_LIST_SAVE.exec(path) : null;
        let request;
        if (listSave) {
            const pageId = Number(listSave[1]);
            const prior = pageSaveQueue.get(pageId) || Promise.resolve();
            request = prior.catch(() => {}).then(() => sendPageSave(url, options, pageId));
            pageSaveQueue.set(pageId, request);
            const done = () => { if (pageSaveQueue.get(pageId) === request) pageSaveQueue.delete(pageId); };
            request.then(done, done);
        } else {
            if (isWrite && CHANGES_PAGES.some((pattern) => pattern.test(path))) {
                global.nextDashPageRevs.forget();
            }
            request = fetch(url, options);
        }
        return request.then((response) => {
            try {
                takeRefusedTags(response);
            } catch {
                // Bookkeeping only: the save itself already happened.
            }
            return response;
        });
    };

    /*
     * One request for the same GET asked twice at once.
     *
     * Start-up has several readers of the same few routes -- the update status,
     * the app discovery, the data revision -- each fetching for itself, so one
     * page load asked for the same answer two or three times, a round trip each.
     * Callers that arrive while the first is still on its way share it.
     *
     * Nothing is kept once it has answered: the next call asks the server again.
     * A request is only shared with callers that started in the same write
     * epoch: a read made after a write began (through nextDashFetch) never joins
     * one that started before it, which could answer with the state from before
     * the write. Writes made some other way are not counted; a caller that reads
     * right after one passes `fresh: true` and gets its own request.
     * Each caller gets its own copy of the response, as the body can be read once.
     */
    const inFlight = new Map();
    global.nextDashFetchShared = function nextDashFetchShared(url, init) {
        const options = init || {};
        const method = String(options.method || 'GET').toUpperCase();
        if (method !== 'GET' || options.signal || options.fresh || typeof fetch !== 'function') {
            const { fresh, ...plain } = options;
            return fetch(url, plain);
        }
        const key = `${url}|${options.cache || ''}|${writeEpoch}`;
        let pending = inFlight.get(key);
        if (!pending) {
            pending = fetch(url, options);
            inFlight.set(key, pending);
            const clear = () => { if (inFlight.get(key) === pending) inFlight.delete(key); };
            pending.then(clear, clear);
        }
        return pending.then((response) => response.clone());
    };
})(typeof window !== 'undefined' ? window : globalThis);
