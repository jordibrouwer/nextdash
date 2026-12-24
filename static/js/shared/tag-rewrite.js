/**
 * Rename (to = a tag) or remove (to = null) a tag across every bookmark.
 *
 * Lifted out of Config's tags tab so the tag view can rename, merge and
 * remove the tag it shows without config being open. Merging is a rename onto
 * a tag that already exists: the server drops the duplicate it makes.
 *
 * On the server, on only the rows that carry it. The answer names the rows and
 * the tags they had, which is the undo.
 */
(function () {
    'use strict';

    const fetcher = () => (typeof nextDashFetch === 'function' ? nextDashFetch : fetch);

    function t(dash, key, fallback) {
        const v = dash?.language?.t?.(key);
        return v && v !== key ? v : fallback;
    }

    async function patchRows(pageId, updates) {
        if (!updates.length) return;
        const res = await fetcher()('/api/bookmarks', {
            method: 'PATCH',
            // An undo: the tag it takes off is not one the reader turned down.
            headers: { 'Content-Type': 'application/json', 'X-NextDash-Undo': '1' },
            body: JSON.stringify({ page: Number(pageId), updates }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }

    /**
     * The colour belongs to the tag: it follows a rename (a merge keeps the
     * colour of the tag it merged into), goes with a delete, and comes back
     * with the undo.
     */
    function colorMover(dash, from, saveSettings) {
        const was = String(from || '').trim().toLowerCase();
        // The colours both tags had before a change that moved one.
        let before = null;
        return async ({ to, undone }) => {
            const settings = dash?.settings;
            const save = saveSettings || (() => dash.saveSettings?.());
            const now = String(to || '').trim().toLowerCase();
            const colors = settings?.tagColors;
            if (undone) {
                if (!before) return;
                const back = { ...(colors || {}) };
                // A colour chosen for the new tag since is the reader's own.
                if (now && back[now] === before.moved) {
                    if (before.now) back[now] = before.now; else delete back[now];
                }
                back[was] = before.was;
                settings.tagColors = back;
                await save();
            } else if (colors && was !== now && Object.prototype.hasOwnProperty.call(colors, was)) {
                const moved = { ...colors };
                const color = moved[was];
                delete moved[was];
                before = { was: color, now: now ? moved[now] : undefined };
                if (now && !moved[now]) moved[now] = color;
                before.moved = now ? moved[now] : undefined;
                settings.tagColors = moved;
                await save();
            }
        };
    }

    /**
     * @returns {Promise<boolean>} true when any bookmark changed.
     * onDone({ from, to }) runs after the change and again after an undo, so
     * the caller can reload whatever it shows. Its `to` is the name as the
     * server stored it ("home lab" becomes "home-lab"), null when removed.
     */
    async function rewrite(dash, from, to, { onDone = null, saveSettings = null } = {}) {
        const colors = colorMover(dash, from, saveSettings);
        const notify = (message, type, options = {}) => dash?.showNotification?.(message, type, { duration: 3500, ...options });
        const done = async (detail) => {
            try { await colors(detail); } catch { /* saving reports its own failure */ }
            try { await onDone?.(detail); } catch { /* the caller's reload reports its own failures */ }
        };
        try {
            const res = await fetcher()('/api/tags/rewrite', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ from, to: to || '' }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const body = await res.json().catch(() => ({}));
            const changed = Array.isArray(body.changed) ? body.changed : [];
            if (!changed.length) return false;
            const stored = (typeof body.to === 'string' ? body.to : to) || null;
            const undo = new Map();
            changed.forEach((row) => {
                const pid = String(row.pageId);
                if (!undo.has(pid)) undo.set(pid, []);
                const update = { url: row.url, fields: { tags: Array.isArray(row.tags) ? row.tags : [] } };
                // Which copy, on a page that holds this URL more than once.
                if (Number(row.occurrence) > 0) update.occurrence = Number(row.occurrence);
                undo.get(pid).push(update);
            });
            notify(stored
                ? t(dash, 'config.tagRenamed', 'Tag renamed.')
                : t(dash, 'config.tagDeleted', 'Tag deleted.'), 'success', {
                duration: 8000,
                undoCallback: async () => {
                    let failed = 0;
                    for (const [pageId, updates] of undo) {
                        try { await patchRows(pageId, updates); } catch { failed += 1; }
                    }
                    // Some pages went back: the view has to show those.
                    if (failed < undo.size) await done({ from, to: stored, undone: true });
                    if (failed) {
                        notify(t(dash, 'config.bulkUndoFailed', 'Could not undo that.'), 'error');
                    } else {
                        notify(t(dash, 'config.tagRewriteUndone', 'Tags put back.'), 'success');
                    }
                },
            });
            await done({ from, to: stored, undone: false });
            return true;
        } catch {
            notify(t(dash, 'config.tagsSaveError', 'Could not update the tag.'), 'error');
            return false;
        }
    }

    window.TagRewrite = { rewrite };
})();
