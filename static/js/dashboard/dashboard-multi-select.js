/**
 * Multi-select on the bookmark grid.
 *
 * The dashboard could already act on many bookmarks at once, but only through a
 * tag filter — bulk move and bulk delete lived in dashboard-tag-filter.js and
 * had no entry point unless the bookmarks happened to share a tag. Selecting
 * three arbitrary rows and moving them meant three separate Shift+M rounds.
 *
 * Selection is held as a Set of stable keys rather than DOM nodes or array
 * indices: the grid re-renders on nearly every mutation, and a full render
 * replaces every row element, so node references would go stale and indices
 * would silently point at a different bookmark after a move or delete.
 */
class DashboardMultiSelect {
    constructor(dashboard) {
        this.dash = dashboard;
        this.selected = new Set();
        // Anchor for Shift+↑/↓ range extension, as a key like the selection.
        this.anchorKey = null;
        this._toolbar = null;
    }

    /**
     * A stable identity for a row: page plus URL plus name.
     *
     * The URL alone is not enough — the same URL can legitimately appear twice
     * on a page, and keying on it would make both rows select together. Name is
     * what the row's own delete path already uses to disambiguate duplicates.
     */
    keyFor(bookmark, pageId) {
        if (!bookmark) {
            return '';
        }
        const page = Number(pageId ?? bookmark.pageId ?? this.dash.currentPageId ?? 0);
        const url = String(bookmark.url || '').trim();
        const name = String(bookmark.name || '').trim();
        return `${page}\u0000${url}\u0000${name}`;
    }

    keyForRow(row) {
        if (!row) {
            return '';
        }
        const bookmark = this.bookmarkForRow(row);
        return bookmark ? this.keyFor(bookmark) : '';
    }

    /**
     * Resolve a row element back to its bookmark.
     *
     * Mirrors keyboard-navigation's getSelectedBookmark: prefer the index the
     * renderer stamped, fall back to a URL match narrowed by the visible label
     * so duplicate URLs resolve to the row actually being acted on.
     */
    bookmarkForRow(row) {
        const d = this.dash;
        if (!row || !d) {
            return null;
        }
        const index = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
        if (Number.isFinite(index) && index >= 0 && (d.bookmarks || [])[index]) {
            return d.bookmarks[index];
        }
        const openLink = row.querySelector('a.bookmark-open');
        const url = row.dataset.bookmarkUrl || openLink?.href || '';
        if (!url) {
            return null;
        }
        const label = (row.querySelector('.bookmark-text')?.textContent || '').trim();
        const pick = (list) => {
            const hits = (list || []).filter((b) => b.url === url);
            if (hits.length <= 1) return hits[0] || null;
            return hits.find((b) => String(b.name || '').trim() === label) || hits[0];
        };
        return pick(d.bookmarks) || pick(d.allBookmarks) || null;
    }

    isActive() {
        return this.selected.size > 0;
    }

    has(key) {
        return this.selected.has(key);
    }

    count() {
        return this.selected.size;
    }

    /** Every currently visible row element, in grid order. */
    rows() {
        return Array.from(
            document.querySelectorAll('#dashboard-layout .bookmark-link[data-bookmark-index]')
        );
    }

    /**
     * Whether a row can be picked in bulk: the same rule the keyboard uses. A
     * row behind "+N more", in a folded category or hidden by a filter is not
     * on screen, and Shift+D deleted it along with the ones that were.
     */
    _isPickable(row) {
        const nav = this.dash.keyboardNavigation;
        if (nav?._isNavigableRow) return nav._isNavigableRow(row);
        return !row.matches('.is-overflow-hidden, .grid-filter-hidden, .find-hidden, .launcher-dim');
    }

    /**
     * Row keys in grid order, one entry per distinct bookmark.
     *
     * A bookmark shown in a smart collection is rendered twice — once in the
     * collection, once in its own category. Selection is keyed rather than
     * per-element, so both copies resolve to the same entry and light up
     * together; deduplicating here keeps the position walk in range and
     * select-all counting bookmarks rather than rows.
     */
    uniqueRowKeys() {
        const seen = new Set();
        this.rows().filter((row) => this._isPickable(row)).forEach((row) => {
            const key = this.keyForRow(row);
            if (key) {
                seen.add(key);
            }
        });
        return Array.from(seen);
    }

    toggleRow(row) {
        const key = this.keyForRow(row);
        if (!key) {
            return;
        }
        if (this.selected.has(key)) {
            this.selected.delete(key);
            if (this.anchorKey === key) {
                this.anchorKey = null;
            }
        } else {
            this.selected.add(key);
            this.anchorKey = key;
        }
        this.sync();
    }

    /**
     * Select every row between the anchor and the given row, inclusive.
     *
     * Without an anchor the range has no meaning, so this degrades to a plain
     * toggle rather than doing nothing.
     */
    selectRange(row) {
        const key = this.keyForRow(row);
        if (!key) {
            return;
        }
        const keys = this.uniqueRowKeys();
        const to = keys.indexOf(key);
        const from = this.anchorKey ? keys.indexOf(this.anchorKey) : -1;
        if (to < 0 || from < 0) {
            this.toggleRow(row);
            return;
        }
        const [lo, hi] = from <= to ? [from, to] : [to, from];
        for (let i = lo; i <= hi; i += 1) {
            if (keys[i]) {
                this.selected.add(keys[i]);
            }
        }
        this.sync();
    }

    /** Select every row in the category containing the given row. */
    selectCategory(row) {
        const list = row?.closest('.bookmarks-list');
        if (!list) {
            return;
        }
        const rows = Array.from(list.querySelectorAll('.bookmark-link[data-bookmark-index]'))
            .filter((r) => this._isPickable(r));
        const keys = rows.map((r) => this.keyForRow(r)).filter(Boolean);
        // Selecting an already fully selected category clears it, so the same
        // keystroke undoes itself.
        const allSelected = keys.length > 0 && keys.every((k) => this.selected.has(k));
        keys.forEach((k) => {
            if (allSelected) {
                this.selected.delete(k);
            } else {
                this.selected.add(k);
            }
        });
        this.anchorKey = allSelected ? null : (keys[keys.length - 1] || null);
        this.sync();
    }

    selectAllVisible() {
        const keys = this.uniqueRowKeys();
        const allSelected = keys.length > 0 && keys.every((k) => this.selected.has(k));
        if (allSelected) {
            this.clear();
            return;
        }
        keys.forEach((k) => this.selected.add(k));
        this.anchorKey = keys[keys.length - 1] || null;
        this.sync();
    }

    clear() {
        if (!this.selected.size && !this._toolbar) {
            return;
        }
        this.selected.clear();
        this.anchorKey = null;
        this.sync();
    }

    /**
     * Resolve the selection to live bookmark references for a mutation.
     *
     * Keys are matched against the current arrays every time rather than cached,
     * because the selection outlives the renders between selecting and acting.
     */
    resolveRefs() {
        const d = this.dash;
        const refs = [];
        const seen = new Set();
        (d.bookmarks || []).forEach((bookmark, index) => {
            const key = this.keyFor(bookmark, d.currentPageId);
            if (!this.selected.has(key) || seen.has(key)) {
                return;
            }
            seen.add(key);
            refs.push({
                scope: 'current',
                index,
                pageId: Number(d.currentPageId),
                bookmark,
                original: { ...bookmark },
            });
        });
        return refs;
    }

    /** Paint selection state onto the grid and refresh the toolbar. */
    sync() {
        const rows = this.rows();
        rows.forEach((row) => {
            const key = this.keyForRow(row);
            const on = !!key && this.selected.has(key);
            row.classList.toggle('is-multi-selected', on);
            if (on) {
                row.setAttribute('data-multi-selected', 'true');
            } else {
                row.removeAttribute('data-multi-selected');
            }
        });
        document.body.classList.toggle('has-multi-selection', this.isActive());
        this.renderToolbar();
        this.dash.keyboardNavigation?._syncModeStrip?.();
    }

    /**
     * Drop keys that no longer match any bookmark on the page.
     *
     * Called after a render so a deleted or moved-away bookmark does not keep a
     * phantom entry in the count.
     */
    prune() {
        if (!this.selected.size) {
            return;
        }
        const d = this.dash;
        const live = new Set((d.bookmarks || []).map((b) => this.keyFor(b, d.currentPageId)));
        let changed = false;
        this.selected.forEach((key) => {
            if (!live.has(key)) {
                this.selected.delete(key);
                changed = true;
            }
        });
        if (changed && this.anchorKey && !this.selected.has(this.anchorKey)) {
            this.anchorKey = null;
        }
        this.sync();
    }

    t(key, fallback) {
        const value = this.dash.language?.t ? this.dash.language.t(key) : null;
        return (value && value !== key) ? value : fallback;
    }

    renderToolbar() {
        const container = document.getElementById('dashboard-layout');
        if (!container) {
            return;
        }
        const count = this.selected.size;
        if (!count) {
            this._toolbar?.remove();
            this._toolbar = null;
            return;
        }

        let bar = this._toolbar;
        if (!bar || !bar.isConnected) {
            bar = document.createElement('div');
            bar.className = 'multi-select-toolbar';
            bar.setAttribute('role', 'toolbar');
            bar.setAttribute('aria-label', this.t('dashboard.multiSelectToolbarAria', 'Selection actions'));
            // Before the grid, not inside it. #dashboard-layout carries
            // role="grid", whose children must be rows or rowgroups — a
            // role="toolbar" among them is invalid. It also laid out wrong:
            // the grid is a flex row, so a full-width bar was squeezed into a
            // narrow vertical strip beside the columns instead of sitting above
            // them. Sticky positioning is unaffected; the scrolling ancestor is
            // the same either way.
            (container.parentElement || container).insertBefore(bar, container);
            this._toolbar = bar;
        }

        bar.replaceChildren();

        const label = document.createElement('span');
        label.className = 'multi-select-count';
        label.textContent = this.t('dashboard.multiSelectCount', '{count} selected')
            .replace('{count}', String(count));
        bar.appendChild(label);

        const addButton = (text, className, onClick) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `multi-select-btn ${className}`.trim();
            btn.textContent = text;
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                onClick(btn);
            });
            bar.appendChild(btn);
            return btn;
        };

        // The popover's own close() restores focus to its anchor, but while it
        // is open #dashboard-layout (which this toolbar lives inside) is marked
        // inert for the focus trap, and that inert flag is cleared by an async
        // MutationObserver — so a focus-based reset here would race it and
        // frequently land on <body> instead of the button. Watching the popover
        // element's own removal from the DOM sidesteps that race entirely.
        const markExpandedUntilPopoverCloses = (btn, popoverId) => {
            // Some of these calls refuse silently (no selection left, nothing to
            // move to) and never create the popover at all — nothing to watch
            // for then, and marking expanded with no close to ever fire would
            // leave the flag stuck true.
            if (!document.getElementById(popoverId)) {
                return;
            }
            btn.setAttribute('aria-expanded', 'true');
            const observer = new MutationObserver(() => {
                if (!document.getElementById(popoverId)) {
                    observer.disconnect();
                    btn.setAttribute('aria-expanded', 'false');
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        };

        const popup = (btn, popoverId) => {
            btn.setAttribute('aria-haspopup', 'true');
            btn.setAttribute('aria-expanded', 'false');
            return () => markExpandedUntilPopoverCloses(btn, popoverId);
        };
        // Pin and checking were per-row only, and both are what you set while
        // laying out a page: twenty rows meant twenty menus. Pin reads the
        // selection first, so a mixed set pins rather than toggling each row
        // into the opposite of what its neighbour just became.
        const allPinned = this.resolveRefs().every((ref) => ref.bookmark?.pinned);
        // Tags sits beside Move, which already carries the category choice in
        // its popover: the one field a cleanup wants to set in bulk that had
        // no route here -- the row's own Shift+T popover is single-bookmark.
        const handlers = {
            move: (btn) => { this.openMovePopover(btn); },
            tags: (btn) => { this.openTagsPopover(btn); },
            pin: () => { void this.setSelectedPinned(!allPinned); },
            checking: (btn) => { this.openCheckModePopover(btn); },
            open: () => { this.openSelected(); },
            copy: () => { this.copySelectedLinks(); },
            recheck: () => { void this.recheckSelected(); },
            icons: () => { void this.fetchSelected('icons'); },
            previews: () => { void this.fetchSelected('previews'); },
            export: () => { void this.exportSelected(); },
            delete: () => { void this.deleteSelected(); },
            clear: () => {
                this.clear();
                this.dash.keyboardNavigation?.restoreKbdSelection?.();
            },
        };
        const popovers = {
            move: ['multi-select-move-btn', 'move-popover'],
            tags: ['multi-select-tags-btn', 'multi-select-tags-popover'],
            checking: ['multi-select-check-btn', 'multi-select-check-popover'],
        };
        const BA = window.BulkActions;
        const t = (key, fallback) => this.t(key, fallback);
        BA.forSurface(BA.DASHBOARD).forEach((action) => {
            if (action.id === 'recheck' && !this.healthChecksOn()) return;
            const text = action.id === 'pin' && allPinned
                ? BA.label('pin', t, {}, ['dashboard.multiSelectUnpin', 'Unpin'])
                : BA.label(action.id, t, { n: count });
            const [cls, popoverId] = popovers[action.id] || [action.danger ? 'danger' : '', null];
            let afterOpen = null;
            const btn = addButton(text, cls, (b) => {
                handlers[action.id]?.(b);
                afterOpen?.();
            });
            btn.dataset.bulkAction = action.id;
            if (popoverId) afterOpen = popup(btn, popoverId);
        });

        // Following feeds is not a BulkActions entry: it needs the watch module
        // and a bookmark with a web address, so the button is only drawn when
        // both are there.
        if (this.watchableRefs().length && this.dash.feedWatch && window.FeedWatchPicker?.intervals) {
            const watchBtn = addButton(t('dashboard.feedWatchBulkButton', 'Watch feeds…'), '', (b) => {
                this.openFeedWatchPopover(b);
                after();
            });
            watchBtn.dataset.multiAction = 'watch-feeds';
            const after = popup(watchBtn, 'multi-select-feed-watch-popover');
        }
    }

    /** The selected bookmarks that have a web address a feed could be found on. */
    watchableRefs(refs = this.resolveRefs()) {
        return refs.filter((ref) => /^https?:\/\//i.test(String(ref.bookmark?.url || '').trim()));
    }

    /**
     * Follow the selection's feeds from one small popover: pick how often, then
     * Watch feeds (sequential, one bookmark at a time, since finding a feed is a
     * request to that site) or Set all (only the interval of the bookmarks that
     * are already watched). Only the first feed a page advertises is followed;
     * more of them go through the bookmark's own picker.
     */
    openFeedWatchPopover(anchorEl) {
        const d = this.dash;
        const watch = d.feedWatch;
        const refs = this.watchableRefs();
        const intervals = window.FeedWatchPicker?.intervals || [];
        if (!refs.length || !anchorEl || !watch || !intervals.length) return;
        d._closeActionPopovers?.();

        const pop = document.createElement('div');
        pop.id = 'multi-select-feed-watch-popover';
        pop.className = 'move-popover feed-watch-bulk';
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-label', this.t('dashboard.feedWatchBulkLabel', 'Watch feeds'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = this.t('dashboard.feedWatchBulkHeader', 'Watch feeds for {count} bookmark(s)')
            .replace('{count}', String(refs.length));
        pop.appendChild(header);

        const field = document.createElement('div');
        field.className = 'feed-watch-bulk-field';
        const label = document.createElement('label');
        label.htmlFor = 'feed-watch-bulk-interval';
        label.textContent = this.t('dashboard.feedWatchCheck', 'Check');
        const select = document.createElement('select');
        select.id = 'feed-watch-bulk-interval';
        select.setAttribute('data-feed-watch-bulk-interval', '');
        intervals.forEach((i) => {
            const option = document.createElement('option');
            option.value = String(i.minutes);
            option.textContent = this.t(i.label[0], i.label[1]);
            option.selected = i.minutes === 60;
            select.appendChild(option);
        });
        field.append(label, select);
        pop.appendChild(field);

        const alreadyWatched = refs.filter((ref) => watch.isWatched(ref.bookmark));
        const actions = document.createElement('div');
        actions.className = 'feed-watch-bulk-actions';
        const watchBtn = document.createElement('button');
        watchBtn.type = 'button';
        watchBtn.className = 'feed-watch-bulk-primary';
        watchBtn.setAttribute('data-feed-watch-bulk-run', '');
        watchBtn.textContent = this.t('dashboard.feedWatchBulkRun', 'Watch feeds');
        const setBtn = document.createElement('button');
        setBtn.type = 'button';
        setBtn.className = 'feed-watch-bulk-secondary';
        setBtn.setAttribute('data-feed-watch-bulk-set', '');
        setBtn.disabled = !alreadyWatched.length;
        const paintSet = () => {
            const chosen = select.options[select.selectedIndex]?.textContent || '';
            setBtn.textContent = this.t('dashboard.feedWatchBulkSetAll', 'Set all to {interval}').replace('{interval}', chosen);
            setBtn.title = alreadyWatched.length
                ? this.t('dashboard.feedWatchBulkSetHint', 'Changes {count} bookmark(s) that are already watched')
                    .replace('{count}', String(alreadyWatched.length))
                : this.t('dashboard.feedWatchBulkSetNone', 'None of the selected bookmarks is watched yet');
        };
        select.addEventListener('change', paintSet);
        paintSet();
        actions.append(watchBtn, setBtn);
        pop.appendChild(actions);

        const progress = document.createElement('div');
        progress.className = 'feed-watch-bulk-progress';
        progress.setAttribute('data-feed-watch-bulk-progress', '');
        progress.setAttribute('role', 'status');
        progress.setAttribute('aria-live', 'polite');
        pop.appendChild(progress);
        const report = document.createElement('ul');
        report.className = 'feed-watch-bulk-report';
        report.setAttribute('data-feed-watch-bulk-report', '');
        pop.appendChild(report);

        let unbindOutside = null;
        let running = false;
        const close = () => {
            pop.remove();
            unbindOutside?.();
            unbindOutside = null;
            document.removeEventListener('keydown', onKey, true);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
                anchorEl.focus?.({ preventScroll: true });
            }
        };

        const run = async (mode) => {
            if (running) return;
            running = true;
            watchBtn.disabled = true;
            setBtn.disabled = true;
            select.disabled = true;
            report.replaceChildren();
            try {
                await this.watchSelected(refs, Number(select.value) || 60, {
                    onlyWatched: mode === 'set',
                    onProgress: (line) => { progress.textContent = line; },
                    onItem: (ref, text) => {
                        const li = document.createElement('li');
                        li.textContent = `${ref.bookmark.name || ref.bookmark.url} · ${text}`;
                        report.appendChild(li);
                    },
                });
            } finally {
                running = false;
                watchBtn.disabled = false;
                select.disabled = false;
                setBtn.disabled = !refs.some((ref) => watch.isWatched(ref.bookmark));
            }
        };
        watchBtn.addEventListener('click', () => { void run('watch'); });
        setBtn.addEventListener('click', () => { void run('set'); });

        document.body.appendChild(pop);
        document.addEventListener('keydown', onKey, true);
        unbindOutside = d.bookmarkRows?._bindActionPopoverOutsideClose?.(pop, close, { anchorEl });
        const rect = anchorEl.getBoundingClientRect();
        pop.style.position = 'fixed';
        pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 8))}px`;
        pop.style.top = `${Math.max(8, rect.top - pop.offsetHeight - 8)}px`;
        select.focus({ preventScroll: true });
    }

    /**
     * Watch the first advertised feed of each bookmark at one interval, or with
     * `onlyWatched` just change the interval of those already watched. Already
     * watched bookmarks only ever get the interval; a bookmark with no feed is
     * counted, not failed; the 100-feed limit ends the run.
     */
    async watchSelected(refs, minutes, { onlyWatched = false, onProgress, onItem } = {}) {
        const watch = this.dash.feedWatch;
        if (!watch) return;
        const t = (key, fallback, vars) => this.t(key, fallback)
            .replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
        const total = refs.length;
        let done = 0;
        let noFeed = 0;
        let failed = 0;
        let started = 0;
        let changed = 0;
        const paint = () => {
            const parts = [t('dashboard.feedWatchBulkProgress', '{done} of {total}', { done, total })];
            if (noFeed) parts.push(t('dashboard.feedWatchBulkNoFeed', '{count} had no feed', { count: noFeed }));
            if (failed) parts.push(t('dashboard.feedWatchBulkFailed', '{count} failed', { count: failed }));
            onProgress?.(parts.join(' · '));
        };
        const word = (i) => this.t(i.label[0], i.label[1]);
        const interval = (window.FeedWatchPicker?.intervals || []).find((i) => i.minutes === minutes);
        const everyText = interval ? word(interval) : `${minutes} min`;

        // Bookmarks that are already watched only get the new interval, in one call.
        const watched = refs.filter((ref) => watch.isWatched(ref.bookmark));
        if (watched.length) {
            const result = await watch.setIntervalFor(watched.map((ref) => ref.bookmark.url), minutes);
            watched.forEach((ref) => {
                done += 1;
                if (result.ok) changed += 1; else failed += 1;
                onItem?.(ref, result.ok ? t('dashboard.feedWatchBulkChanged', 'now {interval}', { interval: everyText.toLowerCase() })
                    : t('dashboard.feedWatchBulkItemFailed', 'could not be saved'));
            });
            paint();
        }

        let hardFailures = 0;
        let limited = false;
        if (!onlyWatched) {
            const rest = refs.filter((ref) => !watch.isWatched(ref.bookmark));
            for (let i = 0; i < rest.length; i += 1) {
                const ref = rest[i];
                if (limited || hardFailures >= 2) {
                    onItem?.(ref, t('dashboard.feedWatchBulkSkipped', 'not tried'));
                    continue;
                }
                const found = await watch.candidates(ref.bookmark.url).catch(() => ({ feeds: [] }));
                const first = (found?.feeds || [])[0];
                if (!first?.url) {
                    done += 1;
                    noFeed += 1;
                    onItem?.(ref, t('dashboard.feedWatchBulkItemNoFeed', 'no feed found'));
                    paint();
                    continue;
                }
                const result = await watch.save(ref.bookmark.url, [{ feedUrl: first.url, intervalMinutes: minutes }]);
                done += 1;
                if (result.ok) {
                    started += 1;
                    hardFailures = 0;
                    onItem?.(ref, t('dashboard.feedWatchBulkItemWatching', 'watching {feed}', { feed: first.title || first.url }));
                } else if (result.error === 'limit') {
                    limited = true;
                    failed += 1;
                    onItem?.(ref, t('dashboard.feedWatchLimit', 'You are watching {limit} feeds, the most nextDash follows', { limit: watch.limit }));
                } else if (result.error === 'not-a-feed') {
                    noFeed += 1;
                    onItem?.(ref, t('dashboard.feedWatchBulkItemNoFeed', 'no feed found'));
                } else {
                    failed += 1;
                    hardFailures += 1;
                    onItem?.(ref, t('dashboard.feedWatchBulkItemFailed', 'could not be saved'));
                }
                paint();
            }
        }
        paint();
        const summary = [];
        if (started) summary.push(t('dashboard.feedWatchBulkStarted', 'Watching {count} bookmark(s) · checked every {interval}', { count: started, interval: window.FeedWatchPicker?.intervalWords?.(minutes) || everyText }));
        if (changed) summary.push(t('dashboard.feedWatchBulkChangedCount', 'Interval changed on {count} bookmark(s)', { count: changed }));
        if (limited) summary.push(t('dashboard.feedWatchLimit', 'You are watching {limit} feeds, the most nextDash follows', { limit: watch.limit }));
        this.dash.showNotification?.(
            summary.join(' · ') || (failed ? t('dashboard.feedWatchFailed', 'Could not save the watch') : t('dashboard.feedWatchBulkNothing', 'No feeds found')),
            (failed || limited) && !started && !changed ? 'error' : 'success',
            { duration: 4000 }
        );
    }

    /**
     * Tag the whole selection from one popover.
     *
     * Modelled on the row's own tag popover rather than config's text field:
     * here the tags already exist and the question is which of them apply, so a
     * list you click beats typing names you have to spell correctly.
     *
     * A tag is shown in one of three states across the selection — on every
     * bookmark, on some, on none — because "add" and "remove" mean different
     * things for a mixed selection and the button has to say which it will do.
     */
    openTagsPopover(anchorEl) {
        const d = this.dash;
        const refs = this.resolveRefs();
        if (!refs.length || !anchorEl) {
            return;
        }
        d._closeActionPopovers?.();

        const known = new Set();
        (d.allBookmarks?.length ? d.allBookmarks : d.bookmarks || []).forEach((bm) => {
            (bm.tags || []).forEach((raw) => {
                const tag = String(raw || '').trim().toLowerCase();
                if (tag) known.add(tag);
            });
        });

        const pop = document.createElement('div');
        pop.id = 'multi-select-tags-popover';
        pop.className = 'move-popover tag-popover';
        pop.setAttribute('role', 'listbox');
        pop.setAttribute('aria-label', this.t('dashboard.multiSelectTagsTitle', 'Tag selection…'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = this.t('dashboard.multiSelectTagsTitle', 'Tag selection…');
        pop.appendChild(header);

        let unbindOutside = null;
        let unbindPosition = null;
        const close = () => {
            pop.remove();
            unbindOutside?.();
            unbindOutside = null;
            unbindPosition?.();
            unbindPosition = null;
            document.removeEventListener('keydown', onKey, true);
            if (d._multiSelectTagsCleanup === close) {
                d._multiSelectTagsCleanup = null;
            }
        };
        const openedAt = performance.now();
        const onKey = (e) => {
            // The key that opened it began before it did.
            if (e.timeStamp < openedAt) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        };

        /*
         * What the engine would tag the selection, above the library.
         *
         * Each offer stands against particular rows -- the ones on the site
         * that agrees on it -- so it says how many of the selection it is for,
         * and a click tags only those. The same section, label and look as the
         * row's own Shift+T popover.
         */
        const total = refs.length;
        const live = window.TagSuggestLive;
        const offeredTo = new Map();
        if (live?.forDashBookmark) {
            refs.forEach((ref) => {
                live.forDashBookmark(d, ref.bookmark).forEach((offer) => {
                    const keys = offeredTo.get(offer.tag) || new Set();
                    keys.add(this.keyFor(ref.bookmark, d.currentPageId));
                    offeredTo.set(offer.tag, keys);
                });
            });
        }
        const top = [...offeredTo.entries()]
            .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
            .slice(0, 3);
        if (top.length) {
            const suggested = document.createElement('div');
            suggested.className = 'tag-popover-suggested';
            const label = document.createElement('div');
            label.className = 'move-popover-section-label';
            label.textContent = this.t('dashboard.tagPopoverSuggestedSection', 'Suggested');
            suggested.appendChild(label);
            top.forEach(([tag, keys]) => {
                const item = document.createElement('div');
                item.className = 'move-popover-item tag-popover-suggested-item';
                item.setAttribute('role', 'option');
                item.setAttribute('data-tag', tag);
                item.setAttribute('aria-selected', 'false');
                const check = document.createElement('span');
                check.className = 'move-popover-check';
                const text = document.createElement('span');
                text.className = 'tag-popover-item-label';
                text.textContent = `#${tag}`;
                item.append(check, text);
                if (keys.size < total) {
                    const meta = document.createElement('span');
                    meta.className = 'tag-popover-item-meta';
                    meta.textContent = this.t('dashboard.multiSelectTagsPartial', 'on {count} of {total}')
                        .replace('{count}', String(keys.size))
                        .replace('{total}', String(total));
                    item.appendChild(meta);
                }
                item.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    close();
                    void this.applyTagToSelection(tag, 'add', { onlyKeys: keys });
                });
                suggested.appendChild(item);
            });
            pop.appendChild(suggested);
            if (known.size) {
                const all = document.createElement('div');
                all.className = 'move-popover-section-label';
                all.textContent = this.t('dashboard.tagPopoverAllTagsSection', 'All tags');
                pop.appendChild(all);
            }
        }

        if (!known.size) {
            const empty = document.createElement('div');
            empty.className = 'tag-popover-empty-hint';
            empty.textContent = this.t(
                'dashboard.multiSelectTagsEmpty',
                'No tags yet — add one from a bookmark first'
            );
            pop.appendChild(empty);
        }

        [...known].sort().forEach((tag) => {
            const on = refs.filter((ref) => (ref.bookmark.tags || [])
                .map((raw) => String(raw || '').trim().toLowerCase())
                .includes(tag)).length;

            // A div, not a button: every other popover item in the app is one,
            // and .move-popover-item styles only colour and spacing — a button
            // brings the browser's own background, border and font with it, which
            // is why these rows stood out against the theme.
            const item = document.createElement('div');
            item.className = 'move-popover-item';
            item.setAttribute('role', 'option');
            item.setAttribute('data-tag', tag);
            // All → removing, none → adding, some → adding to the rest. The
            // count says which, so nobody has to guess what the click does.
            const state = on === total ? 'all' : (on === 0 ? 'none' : 'some');
            item.classList.toggle('is-current', state === 'all');
            item.setAttribute('aria-selected', String(state === 'all'));

            const check = document.createElement('span');
            check.className = 'move-popover-check';
            check.textContent = state === 'all' ? '✓' : (state === 'some' ? '–' : '');
            item.appendChild(check);

            const label = document.createElement('span');
            label.className = 'tag-popover-item-label';
            label.textContent = `#${tag}`;
            item.appendChild(label);

            // The reach reads as secondary metadata, the same slot the row
            // popover uses for its "n bookmarks" count.
            if (state === 'some') {
                const meta = document.createElement('span');
                meta.className = 'tag-popover-item-meta';
                meta.textContent = this.t('dashboard.multiSelectTagsPartial', 'on {count} of {total}')
                    .replace('{count}', String(on))
                    .replace('{total}', String(total));
                item.appendChild(meta);
            }

            item.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                close();
                void this.applyTagToSelection(tag, state === 'all' ? 'remove' : 'add');
            });
            pop.appendChild(item);
        });

        document.body.appendChild(pop);

        // The shared helper centres the popover on its anchor, which is right for
        // a bookmark row but not here: the toolbar sits at the top-left, so a tall
        // tag list centred on a short button rides up over the bar it came from.
        // Align its top to the button and let it grow downward instead.
        const pad = window.DashboardPromoPlacement?.VIEWPORT_PAD ?? 8;
        const reposition = () => {
            d._positionActionPopoverBeside?.(pop, anchorEl);
            const rect = anchorEl.getBoundingClientRect();
            const maxTop = window.innerHeight - pop.offsetHeight - pad;
            pop.style.top = `${Math.round(Math.max(pad, Math.min(rect.top, maxTop)))}px`;
        };
        reposition();
        window.FocusTrapUtils?.syncDashboardInert?.();

        // Anchored to a toolbar button that scrolls with the grid, so it has to
        // follow it. The row popovers already do; this one bound nothing at all
        // and drifted away from the button it belongs to.
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        unbindPosition = () => {
            window.removeEventListener('resize', reposition);
            window.removeEventListener('scroll', reposition, true);
        };

        // contextmenu as well as click, and the anchor matched by containment
        // rather than identity so an icon added to the button later cannot make
        // its own click close and reopen the popover.
        unbindOutside = d.bookmarkRows._bindActionPopoverOutsideClose(pop, close, { anchorEl });
        document.addEventListener('keydown', onKey, true);
        d._multiSelectTagsCleanup = close;
    }

    /**
     * Add or remove one tag across the selection in a single page write.
     *
     * Per-bookmark saves would be one request each and could leave the set half
     * tagged if one failed; the grid writes a whole page at a time anyway.
     */
    async applyTagToSelection(tag, mode, { onlyKeys = null } = {}) {
        const d = this.dash;
        // A suggestion is for some of the selection only: onlyKeys narrows
        // the write, the rollback and the undo to those rows.
        const refs = this.resolveRefs()
            .filter((ref) => !onlyKeys || onlyKeys.has(this.keyFor(ref.bookmark, d.currentPageId)));
        if (!refs.length || !tag) {
            return;
        }
        const previous = refs.map((ref) => [...(ref.bookmark.tags || [])]);

        d.ensureBookmarkMutationSnapshot?.();
        let changed = 0;
        refs.forEach((ref) => {
            const tags = (ref.bookmark.tags || [])
                .map((raw) => String(raw || '').trim().toLowerCase())
                .filter(Boolean);
            const has = tags.includes(tag);
            if (mode === 'remove' && has) {
                ref.bookmark.tags = tags.filter((t) => t !== tag);
                changed += 1;
            } else if (mode === 'add' && !has) {
                ref.bookmark.tags = [...tags, tag];
                changed += 1;
            }
        });
        if (!changed) {
            return;
        }

        d.renderDashboard?.({ incremental: false });
        const saved = await d.saveBookmarkOrder();
        if (!saved) {
            // Put the old tags back: the write is what makes this real, and a
            // grid showing tags the server rejected is worse than no change.
            refs.forEach((ref, i) => { ref.bookmark.tags = previous[i]; });
            d.pendingReorderSnapshot = null;
            d.renderDashboard?.({ incremental: false });
            return;
        }
        void d.data?.fetchAndStoreDataRevision?.();
        window.TagSuggestLive?.changed?.(d);
        // The same eight seconds a move and a delete offer. Twenty rows tagged
        // in one click is one misclick, and putting it right by hand means
        // finding every row again.
        const pageId = Number(d.currentPageId);
        const snapshot = refs.map((ref, i) => ({ ref, pageId, url: ref.bookmark.url, tags: previous[i] }));
        d.showGroupedNotification?.(
            // Adding one tag and removing another are not one sum.
            `multi-select-tags:${mode}:${tag}`,
            changed,
            (n) => (mode === 'remove'
                ? this.t('dashboard.multiSelectTagsRemoved', 'Removed “{tag}” from {count} bookmark(s)')
                : this.t('dashboard.multiSelectTagsAdded', 'Tagged {count} bookmark(s) “{tag}”'))
                .replace('{count}', String(n))
                .replace('{tag}', tag),
            'success',
            {
                actionLabel: this.t('dashboard.undo', 'Undo'),
                onAction: () => { void this.undoTagChange(snapshot); },
            }
        );
    }

    /**
     * Put back the tags each bookmark had before the batch.
     *
     * From the snapshot rather than by applying the opposite change: removing a
     * tag the user had already put on some of the rows themselves would take it
     * off those too, and "undo" would quietly do more than it undid.
     */
    async undoTagChange(snapshot) {
        const d = this.dash;
        if (!Array.isArray(snapshot) || !snapshot.length) return;
        // Written on the server by URL, not by changing the objects the toast
        // holds: any reload since (a focus that found a new revision, a page
        // switch and back) replaced d.bookmarks, so those objects were no
        // longer on screen and the save wrote the page unchanged.
        const byPage = new Map();
        snapshot.forEach(({ ref, pageId, url, tags }) => {
            const id = Number(pageId ?? d.currentPageId);
            const address = url ?? ref?.bookmark?.url;
            if (!address) return;
            if (!byPage.has(id)) byPage.set(id, []);
            byPage.get(id).push({ url: address, fields: { tags: [...(tags || [])] } });
        });
        const api = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        let failed = false;
        for (const [page, updates] of byPage) {
            try {
                const res = await api('/api/bookmarks', {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json', 'X-NextDash-Undo': '1' },
                    body: JSON.stringify({ page, updates }),
                });
                if (!res.ok) failed = true;
            } catch (_error) {
                failed = true;
            }
        }
        if (failed) {
            d.showErrorNotification?.(this.t('dashboard.multiSelectTagsUndoFailed', 'Could not put the tags back'));
        }
        await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [...byPage.keys()] });
        window.TagSuggestLive?.changed?.(d);
    }

    /**
     * Availability checking for the whole selection.
     *
     * The three modes come from CheckMode so the wording and the cadence rules
     * are the ones the row menu and the config form already use. Applied one
     * bookmark at a time because that is the endpoint's shape — the health view
     * does the same for its own bulk switch — with a single toast at the end
     * rather than one per row.
     */
    openCheckModePopover(anchorEl) {
        const d = this.dash;
        const refs = this.resolveRefs();
        if (!refs.length || !anchorEl || !window.CheckMode) return;
        d._closeActionPopovers?.();

        const pop = document.createElement('div');
        pop.id = 'multi-select-check-popover';
        pop.className = 'move-popover bookmark-context-menu bookmark-check-mode-menu';
        pop.setAttribute('role', 'menu');
        pop.setAttribute('aria-label', this.t('dashboard.healthCheckModeLabel', 'Availability checking'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = this.t('dashboard.multiSelectCheckingHeader', 'Checking for {count} bookmark(s)')
            .replace('{count}', String(refs.length));
        pop.appendChild(header);

        /*
         * Escape closed this one; clicking away did not. Every other action
         * popover binds the shared outside-click close, and this was the one
         * that never did -- so the Checking list sat over the page until you
         * found the key, and a click meant to dismiss it went to whatever was
         * underneath instead.
         */
        let unbindOutside = null;
        const close = () => {
            pop.remove();
            unbindOutside?.();
            unbindOutside = null;
            document.removeEventListener('keydown', onKey, true);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            }
        };

        window.CheckMode.options().forEach((option) => {
            const item = document.createElement('div');
            item.className = 'move-popover-item';
            item.setAttribute('role', 'menuitem');
            item.setAttribute('data-check-mode', option.mode);
            item.tabIndex = 0;

            const text = document.createElement('span');
            text.className = 'check-mode-option-text';
            const label = document.createElement('span');
            label.className = 'check-mode-option-label';
            label.textContent = option.label;
            const body = document.createElement('span');
            body.className = 'check-mode-option-body';
            body.textContent = option.body;
            text.appendChild(label);
            text.appendChild(body);
            item.appendChild(text);

            const choose = () => {
                close();
                void this.setSelectedCheckMode(option.mode, refs);
            };
            item.addEventListener('click', choose);
            item.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    choose();
                }
            });
            pop.appendChild(item);
        });

        document.body.appendChild(pop);
        document.addEventListener('keydown', onKey, true);
        unbindOutside = d.bookmarkRows?._bindActionPopoverOutsideClose?.(pop, close, { anchorEl });
        const rect = anchorEl.getBoundingClientRect();
        pop.style.position = 'fixed';
        pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 8))}px`;
        pop.style.top = `${Math.max(8, rect.top - pop.offsetHeight - 8)}px`;
        pop.querySelector('.move-popover-item')?.focus({ preventScroll: true });
    }

    async setSelectedCheckMode(mode, refs) {
        const d = this.dash;
        const targets = (refs && refs.length ? refs : this.resolveRefs())
            .filter((ref) => ref?.bookmark?.url && ref.scope === 'current');
        if (!targets.length || !window.CheckMode) return;

        // The page the refs are from: the reader can switch pages between two writes.
        const pageId = Number(targets[0].pageId || d.currentPageId);
        let changed = 0;
        let stale = false;
        let refused = false;
        for (const ref of targets) {
            const outcome = await window.CheckMode.apply({
                pageId,
                index: ref.index,
                url: ref.bookmark.url,
                mode,
                name: ref.bookmark.name || ref.bookmark.url,
            });
            if (outcome === 'refused') {
                refused = true;
                break;
            }
            if (outcome === 'stale') stale = true;
            if (outcome !== 'changed') continue;
            window.CheckMode.syncLocalCopies({ pageId, url: ref.bookmark.url, mode });
            changed += 1;
        }
        if (stale) {
            // The message said the list has been refreshed.
            await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [pageId] });
        } else if (changed && pageId === Number(d.currentPageId)) {
            d.renderDashboard?.({ incremental: false });
        }
        d.updateHealthBadge?.();
        if (!changed) {
            // Stale and refused have had their own message.
            if (stale || refused) return;
            d.showErrorNotification?.(this.t('dashboard.healthCheckModeFailed', 'Could not change availability checking'));
            return;
        }
        d.showGroupedNotification?.(
            'multi-select-check-mode',
            changed,
            (n) => this.t('dashboard.multiSelectCheckingDone', 'Checking changed on {count} bookmark(s)')
                .replace('{count}', String(n)),
            'success'
        );
    }

    /** Pin or unpin every selected bookmark in one write. */
    async setSelectedPinned(pinned) {
        const d = this.dash;
        const refs = this.resolveRefs();
        if (!refs.length) return;
        const previous = refs.map((ref) => Boolean(ref.bookmark?.pinned));
        if (previous.every((was) => was === pinned)) return;

        d.ensureBookmarkMutationSnapshot?.();
        refs.forEach((ref) => { ref.bookmark.pinned = pinned; });
        d.renderDashboard?.({ incremental: false });
        const saved = await d.saveBookmarkOrder();
        if (!saved) {
            refs.forEach((ref, i) => { ref.bookmark.pinned = previous[i]; });
            d.pendingReorderSnapshot = null;
            d.renderDashboard?.({ incremental: false });
            return;
        }
        void d.data?.fetchAndStoreDataRevision?.();
        d.showGroupedNotification?.(
            `multi-select-pin:${pinned ? 'on' : 'off'}`,
            refs.length,
            (n) => (pinned
                ? this.t('dashboard.multiSelectPinned', 'Pinned {count} bookmark(s)')
                : this.t('dashboard.multiSelectUnpinned', 'Unpinned {count} bookmark(s)')).replace('{count}', String(n)),
            'success'
        );
    }

    openMovePopover(anchorEl) {
        const d = this.dash;
        const refs = this.resolveRefs();
        if (!refs.length || !d.tagFilter?.showTagFilterBulkMovePopover) {
            return;
        }
        d.tagFilter.showTagFilterBulkMovePopover(anchorEl, {
            refs,
            // Resolved again on the pick: a refresh while the popover was open
            // replaces d.bookmarks, and the refs from opening it point at rows
            // no longer on the page -- "Moved N" and nothing moved.
            onMoveToCategory: (categoryId) => {
                const live = this.resolveRefs();
                if (!live.length) return;
                d.applyBookmarkCategoryMove(live, categoryId, { count: live.length });
                this.clear();
            },
            onMoveToPage: (pageId) => {
                void this.moveSelectedToPage(pageId);
            },
        });
    }

    /**
     * Move the selection to another page.
     *
     * Delegates to the tag filter's page move, which already handles fetching
     * the target page, appending, saving both sides and rolling back on error.
     * The refs are passed in; swapping the tag filter's own reader for the
     * move left a stale one installed when two moves overlapped.
     */
    async moveSelectedToPage(pageId, refs) {
        const d = this.dash;
        if (this._movingToPage) {
            return;
        }
        const resolved = refs || this.resolveRefs();
        if (!resolved.length || !d.tagFilter?.bulkMoveTagFilterToPage) {
            return;
        }
        this._movingToPage = true;
        window.nextdashTrack?.('multi-select:move-page', { count: resolved.length });
        let moved = false;
        try {
            moved = await d.tagFilter.bulkMoveTagFilterToPage(pageId, resolved);
        } finally {
            this._movingToPage = false;
        }
        // Nothing moved: the ticks stay, to try again.
        if (moved) this.clear();
    }

    /** Re-check is offered where the checks are: off with the Health view. */
    healthChecksOn() {
        return this.dash.settings?.healthViewEnabled !== false;
    }

    /**
     * The selection as the stored rows the Bookmarks view's sweeps act on.
     *
     * Those sweeps (Config's bulkFavicons, bulkPreviews, bulkExportCsv) know a
     * bookmark by its object in allBookmarks, which carries its page and counts
     * copies of one URL. The grid's rows are another copy of the same list, so
     * each is matched by URL and by which copy it is on its page. allBookmarks
     * is read fresh: startup skips it when nothing needs other pages.
     */
    async storedSelection() {
        const d = this.dash;
        const refs = this.resolveRefs();
        if (!refs.length) return [];
        await d.loadAllBookmarks?.();
        const canon = (url) => window.BookmarkUrlUtils?.canonicalBookmarkURLKey?.(String(url || '')) || String(url || '');
        const pageId = Number(d.currentPageId);
        const stored = (d.allBookmarks || []).filter((b) => Number(b.pageId) === pageId);
        const grid = d.bookmarks || [];
        return refs.map((ref) => {
            const url = canon(ref.bookmark?.url);
            const copy = grid.slice(0, ref.index).filter((b) => canon(b.url) === url).length;
            return stored.filter((b) => canon(b.url) === url)[copy] || null;
        }).filter(Boolean);
    }

    /** Fetch icons or previews for the rows that have none, as the Bookmarks view does. */
    async fetchSelected(kind) {
        const picked = await this.storedSelection();
        if (!picked.length) return;
        window.nextdashTrack?.(`multi-select:${kind}`, { count: picked.length });
        const config = this.dash.config;
        if (kind === 'icons') await config?.bulkFavicons?.(picked);
        else await config?.bulkPreviews?.(picked);
    }

    /** The Bookmarks view's CSV, for the rows ticked here. */
    async exportSelected() {
        const picked = await this.storedSelection();
        if (!picked.length) return;
        await this.dash.config?.bulkExportCsv?.(picked);
    }

    /**
     * Re-check each ticked row, one at a time.
     *
     * Health's own re-check, row by row behind the counting bar: each is a
     * probe of somebody else's server, and twenty at once looks like a burst.
     * The rows' dots repaint from the page reload at the end.
     */
    async recheckSelected() {
        const d = this.dash;
        const refs = this.resolveRefs().filter((ref) => String(ref.bookmark?.url || '').trim());
        if (!refs.length) return;
        window.nextdashTrack?.('multi-select:recheck', { count: refs.length });
        const result = await window.BulkSweep.run(refs, {
            title: this.t('dashboard.bulkRecheckTitle', 'Re-checking…'),
            // The outcome, not 'ok' regardless: a re-check refused by the ping
            // limit was counted as done and never retried.
            run: async (ref) => (await d.health.recheckIssue({
                url: ref.bookmark.url,
                pageId: ref.pageId,
                index: ref.index,
                name: ref.bookmark.name,
            }, { silent: true })) ?? 'failed',
            done: (ok) => this.t('dashboard.healthBulkRecheckDone', 'Re-checked {count} bookmark(s)')
                .replace('{count}', String(ok)),
            t: (key, fallback) => this.t(key, fallback),
            notify: (summary, type) => d.showNotification?.(summary, type),
        });
        if (result.ok) {
            await d.refreshAfterBookmarkMutation?.({ pageId: d.currentPageId, repaintActiveView: true });
            d.updateHealthBadge?.();
        }
    }

    openSelected() {
        const d = this.dash;
        const bookmarks = this.resolveRefs().map((ref) => ref.bookmark).filter((b) => b?.url);
        if (!bookmarks.length) {
            return;
        }
        d.openBookmarksInNewTabs?.(bookmarks);
    }

    /**
     * Pre-Clipboard-API copy, kept for plain-HTTP LAN installs.
     * A local copy of dashboard-context-menu.js's execCopyFallback rather than
     * a cross-module call: that module is behind a lazy bundle loader on some
     * builds, and pulling the whole bookmark-editor bundle in just for this
     * would be the wrong tradeoff for a few lines with no shared state.
     */
    execCopyFallback(value) {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        document.body.removeChild(ta);
        return ok;
    }

    copySelectedLinks() {
        const d = this.dash;
        const urls = this.resolveRefs()
            .map((ref) => String(ref.bookmark?.url || '').trim())
            .filter(Boolean);
        if (!urls.length) {
            return;
        }
        const text = urls.join('\n');
        const notify = () => {
            d.showNotification?.(
                this.t('dashboard.multiSelectCopied', '{count} link(s) copied')
                    .replace('{count}', String(urls.length)),
                'success'
            );
        };
        const failed = () => {
            d.showErrorNotification?.(
                this.t('dashboard.multiSelectCopyFailed', 'Could not copy links to clipboard.')
            );
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).then(notify).catch(() => {
                if (this.execCopyFallback(text)) notify();
                else failed();
            });
            return;
        }
        if (this.execCopyFallback(text)) {
            notify();
            return;
        }
        failed();
    }

    /**
     * Undo of a delete, for every route that records into the trash.
     *
     * The trash puts the rows back: a page save drops their network checks and
     * lets an already sent reminder go again, and after a page switch it would
     * write them onto the wrong page. What the trash cannot restore is spliced
     * back into the page on screen and saved.
     */
    async undoDelete(entries) {
        const d = this.dash;
        const pageIds = [...new Set(entries.map((entry) => Number(entry.pageId)))];
        // A queued reorder save still holds the list without these rows.
        await d.flushPendingBookmarkSave?.();
        const missed = await this.restoreFromTrash(entries);
        if (missed.length < entries.length) {
            await d.data?.refreshAfterBookmarkMutation?.({ pageIds });
        }
        if (!missed.length) {
            return;
        }
        const here = missed.filter((entry) => Number(entry.pageId) === Number(d.currentPageId));
        if (here.length < missed.length) {
            d.showErrorNotification?.(
                this.t('dashboard.multiSelectUndoFailed', 'Could not restore the bookmarks; they are in the trash')
            );
        }
        if (!here.length) {
            return;
        }
        here.forEach((entry) => {
            d.bookmarks.splice(entry.index, 0, entry.bookmark);
            d.restoreBookmarkInAllBookmarks(entry.bookmark, entry.pageId);
        });
        d.pendingReorderSnapshot = null;
        try {
            // saveBookmarkOrder answers false rather than throwing. Dropping
            // the trash entries after a failed save lost the rows from the page
            // and the trash both.
            if (await d.saveBookmarkOrder() !== false) {
                await this.dropRestoredTrashEntries(here);
            }
            await d.data?.refreshAfterBookmarkMutation?.({ pageIds });
        } catch (_error) {
            // saveBookmarkOrder surfaces its own errors and reverts.
        }
    }

    /** Restore entries through the trash. Answers the ones it could not. */
    async restoreFromTrash(entries) {
        // Lowest index first, so each row lands on the place it held.
        const order = [...entries].sort((a, b) => a.index - b.index);
        let items;
        try {
            items = (await window.DashboardTrash.list())?.items || [];
        } catch (_error) {
            return order;
        }
        const missed = [];
        const used = new Set();
        for (const entry of order) {
            const same = items.filter((item) => item.kind !== 'category'
                && !used.has(item.id)
                && Number(item.pageId) === Number(entry.pageId)
                && String(item.bookmark?.url || '') === String(entry.bookmark?.url || ''));
            const hit = same.find((item) => item.bookmark?.name === entry.bookmark?.name) || same[0];
            if (!hit) {
                missed.push(entry);
                continue;
            }
            used.add(hit.id);
            try {
                await window.DashboardTrash.restore(hit.id);
            } catch (_error) {
                missed.push(entry);
            }
        }
        return missed;
    }

    /**
     * Drop the trash entries an undo has just made redundant.
     *
     * The fallback undo restores through saveBookmarkOrder, so without this the
     * bookmarks come back on the page *and* stay in the trash. Matched on page
     * and URL rather than on id, because record() assigns those server-side and
     * does not hand them back.
     *
     * Best-effort, like the category undo: a stale entry is untidy, a blocked
     * undo is not.
     */
    async dropRestoredTrashEntries(entries) {
        try {
            const data = await window.DashboardTrash?.list?.();
            const items = data?.items || [];
            for (const entry of entries) {
                const hit = items.find((item) => item.kind !== 'category'
                    && Number(item.pageId) === Number(entry.pageId)
                    && String(item.bookmark?.url || '') === String(entry.bookmark?.url || ''));
                if (hit) {
                    await window.DashboardTrash.remove(hit.id);
                }
            }
        } catch (_error) {
            /* leave them; the restore itself already succeeded */
        }
    }

    async deleteSelected() {
        const d = this.dash;
        let refs = this.resolveRefs();
        if (!refs.length) {
            return;
        }
        const count = refs.length;

        const message = this.t('dashboard.multiSelectDeleteConfirm', 'Delete {count} bookmark(s)?')
            .replace('{count}', String(count));
        let confirmed = false;
        if (window.AppModal?.danger) {
            confirmed = await window.AppModal.danger({
                title: this.t('dashboard.multiSelectDeleteTitle', 'Delete selected bookmarks'),
                message,
                confirmText: this.t('delete', 'Delete'),
                cancelText: this.t('dashboard.cancel', 'Cancel'),
            });
        } else {
            confirmed = window.confirm(message);
        }
        if (!confirmed) {
            return;
        }
        // Again after the dialog: a background refresh while it was open
        // replaces d.bookmarks, and the old indexes then spliced other rows.
        refs = this.resolveRefs();
        if (!refs.length) {
            return;
        }

        // Capture for the trash before the splices renumber everything.
        const trashed = refs.map((ref) => ({
            pageId: Number(ref.pageId ?? d.currentPageId),
            index: ref.index,
            bookmark: { ...ref.bookmark },
        }));

        d.ensureBookmarkMutationSnapshot();
        // The page list as it was before the splices below. saveBookmarkOrder
        // clears d.pendingReorderSnapshot on both outcomes, so the rollback path
        // needs its own copy.
        const beforeDelete = d.pendingReorderSnapshot
            ? d.pendingReorderSnapshot.map((bm) => ({ ...bm }))
            : null;
        [...refs].sort((a, b) => b.index - a.index).forEach((ref) => {
            d.removeBookmarkFromAllBookmarks(ref);
            d.bookmarks.splice(ref.index, 1);
        });

        d._inlineEditGlobalCleanup?.();
        d.inlineEditingBookmarkIndex = null;
        this.clear();
        d.renderDashboard();

        const saved = await d.saveBookmarkOrder();
        if (!saved) {
            // The rows are already spliced out and the selection already
            // cleared, so a silent return left the user watching bookmarks
            // vanish with no sign the write failed. Put them back and say so.
            //
            // Restored from the pre-delete copy rather than by re-splicing:
            // saveBookmarkOrder's own error path has usually already rolled
            // d.bookmarks back to that same state, so splicing the deleted rows
            // in again inserted every one of them a second time -- and the next
            // write of any kind then persisted the duplicates.
            if (beforeDelete) {
                d.bookmarks = beforeDelete.map((bm) => ({ ...bm }));
            }
            // allBookmarks has no snapshot of its own, so it is repaired here.
            [...trashed].sort((a, b) => a.index - b.index).forEach((entry) => {
                d.restoreBookmarkInAllBookmarks(entry.bookmark, entry.pageId);
            });
            d.pendingReorderSnapshot = null;
            d.renderDashboard();
            d.showErrorNotification?.(
                this.t('dashboard.multiSelectDeleteFailed', 'Could not delete the selected bookmarks')
            );
            return;
        }
        await window.DashboardTrash?.record(trashed, 'dashboard-multi-select');
        d.showGroupedNotification?.(
            'multi-select-delete',
            count,
            (n) => this.t('dashboard.multiSelectDeleted', 'Deleted {count} bookmark(s)')
                .replace('{count}', String(n)),
            'success',
            {
                // Same fast path the single delete offers (see
                // deleteBookmarkInline): the trash catches it an hour later,
                // the toast catches it now. Ascending index order, because
                // each splice shifts everything after it.
                duration: 8000,
                undoCallback: () => this.undoDelete(trashed)
            }
        );
    }
}

window.DashboardMultiSelect = DashboardMultiSelect;
