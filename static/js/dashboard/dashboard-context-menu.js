/**
 * Right-click menu on a bookmark row.
 *
 * Every action here already exists elsewhere — this is a discoverable entry point, not new
 * behaviour. Open/copy are handled locally; edit, move, tags, and delete delegate to the
 * dashboard methods the toolbar and command palette already use.
 *
 * Reuses the `.move-popover` surface so theming comes from the shared theme variables
 * (`--background-secondary`, `--border-primary`, `--accent-primary`, `--accent-danger`)
 * with no menu-specific colours of its own.
 */
class DashboardContextMenu {
    constructor(dashboard) {
        this.dash = dashboard;
        this._cleanup = null;
    }

    t(key, fallback, params) {
        const val = this.dash.language?.t ? this.dash.language.t(key) : null;
        const text = (val && val !== key) ? val : fallback;
        return params
            ? Object.entries(params).reduce(
                (acc, [name, value]) => acc.replaceAll(`{${name}}`, String(value)),
                String(text)
            )
            : text;
    }

    /** Bound once per rendered row; rows are rebuilt often, so this stays cheap. */
    bindRow(row) {
        if (!(row instanceof HTMLElement) || row.dataset.contextMenuBound === '1') return;
        row.dataset.contextMenuBound = '1';
        row.addEventListener('contextmenu', (e) => this.handleContextMenu(e, row));
    }

    handleContextMenu(e, row) {
        const d = this.dash;
        // Let the browser's own menu through while editing, so copy/paste in the
        // inline editor keeps working.
        if (row.classList.contains('bookmark-inline-editing')) return;
        if (d.uiHelpers?.isModalOpen?.()) return;
        if (e.shiftKey) return; // escape hatch to the native menu

        const bookmarkRef = this.resolveRowBookmark(row);
        if (!bookmarkRef?.bookmark) return;

        e.preventDefault();
        e.stopPropagation();
        this.show(row, bookmarkRef, this.menuPointFor(e, row));
    }

    /**
     * Where to put the menu for a contextmenu event.
     *
     * The event also arrives from the keyboard — the Menu key, or Shift+F10 —
     * and then carries no pointer position: browsers report 0/0, or a negative
     * detail, depending on which one. Taken at face value that pinned the menu
     * to the top-left corner of the window, nowhere near the row it belongs to.
     * The category header's Delete key already anchors to its own rectangle;
     * this does the same for a row.
     */
    menuPointFor(e, row) {
        const fromPointer = e.detail > 0 || e.clientX > 0 || e.clientY > 0;
        if (fromPointer) {
            return { x: e.clientX, y: e.clientY };
        }
        const box = row.getBoundingClientRect();
        return { x: box.left + 16, y: box.bottom };
    }

    resolveRowBookmark(row) {
        const d = this.dash;
        if (row?.classList?.contains('inbox-item')) {
            const id = row.getAttribute('data-inbox-id');
            const item = (d.inbox?.items || []).find((entry) => entry.id === id);
            const url = String(item?.url || row.getAttribute('data-bookmark-url') || '').trim();
            if (!url) return null;
            const name = String(
                item?.previewTitle || item?.title || item?.domain
                || row.getAttribute('data-inbox-share-name') || ''
            ).trim();
            return {
                bookmark: { name, url },
                index: -1,
                scope: 'inbox',
                pageId: 0,
                original: null,
            };
        }
        const rawIndex = row.getAttribute('data-bookmark-index');
        if (rawIndex !== null) {
            const index = Number(rawIndex);
            const bookmark = d.bookmarks?.[index];
            // `original` and `pageId` complete the shape resolveBookmarkReference()
            // returns. Callers that sync a mutation across collections write to
            // `original`, and it used to be missing here, so a keyboard-driven
            // change threw on a row that had a page-local index.
            if (bookmark) {
                return {
                    bookmark,
                    index,
                    scope: 'current',
                    pageId: Number(d.currentPageId),
                    original: { ...bookmark },
                };
            }
        }
        // Smart collections render rows without a page-local index; fall back to
        // the URL. The same URL legitimately sits on more than one page — Health
        // reports those as duplicates rather than treating them as an error — and
        // taking the current page's copy first meant a row belonging to another
        // page resolved to the wrong bookmark, on the wrong page, before delete
        // ever saw it. The row displays a name, so the copy whose name matches
        // what is on screen is the one that was clicked; list order only decides
        // when nothing distinguishes them. Same idea as multi-select's
        // bookmarkForRow, which resolves its rows this way already.
        const url = row.getAttribute('data-bookmark-url');
        if (!url) return null;
        const label = (row.querySelector('.bookmark-text')?.textContent || '').trim();
        // d.unsortedBookmarks as well: the kept rows are held apart from
        // allBookmarks so they cannot reach the dashboard's own surfaces, and
        // the Unsorted view's rows resolve through here like any other.
        const candidates = [];
        [d.bookmarks, d.allBookmarks, d.unsortedBookmarks].forEach((list) => {
            (list || []).forEach((b) => {
                if (b?.url === url && !candidates.includes(b)) candidates.push(b);
            });
        });
        if (!candidates.length) return null;
        const bookmark = (label && candidates.find((b) => String(b.name || '').trim() === label))
            || candidates[0];
        return d.resolveBookmarkReference(bookmark);
    }

    close() {
        if (this._cleanup) this._cleanup();
    }

    show(row, bookmarkRef, point) {
        const d = this.dash;
        this.close();
        d._movePopoverCleanup?.();
        d._tagPopoverCleanup?.();
        d._deletePopoverCleanup?.();
        /*
         * The multi-select tag popover too, which was missing from this list.
         *
         * It closes either way: its outside-click binding sees the right-click
         * and calls the same cleanup, which is why nothing looked wrong. But
         * every other popover here is closed by name rather than left to notice
         * for itself, and _multiSelectTagsCleanup was stored on the dash for
         * this and read by nobody. Named, it is one rule for all four.
         */
        d._multiSelectTagsCleanup?.();

        const bookmark = bookmarkRef.bookmark;
        const bookmarkIndex = bookmarkRef.scope === 'current' ? bookmarkRef.index : -1;

        /*
         * The menu owns Escape while it is up.
         *
         * Registered here rather than at module scope: this file is fetched on
         * demand, so at load time escape-owner may not be in the page yet and an
         * optional-chained call would quietly do nothing. By the time a menu is
         * being built it certainly is.
         *
         * By selector, because the menu is built and thrown away per open and
         * the dashboard and the inbox share this one id. Its own capture
         * listener still does the closing; this only tells the view underneath
         * to keep its hands off the key.
         *
         * .move-popover is the surface the move, tag and delete popovers share.
         * It belongs with whichever module ends up owning that surface -- it is
         * named here because this is where the inbox's hand-written list had
         * it, and moving it is a separate change from centralising the question.
         */
        window.EscapeOwner?.registerOwner?.('bookmark-context-menu', {
            isOpen: () => Boolean(document.querySelector('#bookmark-context-menu, .move-popover')),
        });

        const pop = document.createElement('div');
        pop.id = 'bookmark-context-menu';
        pop.className = 'move-popover bookmark-context-menu';
        pop.setAttribute('role', 'menu');
        pop.setAttribute('aria-label', this.t('dashboard.contextMenuTitle', 'Bookmark actions'));

        const nameHint = document.createElement('div');
        nameHint.className = 'move-popover-current-hint';
        nameHint.textContent = String(bookmark.name || bookmark.url || '').trim() || '—';
        pop.appendChild(nameHint);

        // Naming the current mode saves opening the submenu just to read it, the
        // same way the health view's row menu labels itself.
        const currentMode = bookmarkRef.scope === 'inbox'
            ? null
            : window.CheckMode?.meta(window.CheckMode.of(bookmark));
        // The inbox row's own actions, not just the three every link shares.
        // Right-click is the mouse user's reflex, and it used to land on a menu
        // with no way to promote, snooze, note or mark read — the four things
        // this view exists to do, reachable only from the hover-revealed row
        // buttons or a keyboard shortcut.
        const inboxItem = bookmarkRef.scope === 'inbox'
            ? (d.inbox?.items || []).find((entry) => entry.id === row?.getAttribute('data-inbox-id'))
            : null;
        // A divider opens a group: the first entry of each carries it.
        const group = (items) => items.map((item, i) => (i === 0 ? { ...item, divider: true } : item));
        const inboxActions = [
            { id: 'open-new-tab', label: this.t('dashboard.contextMenuOpenNewTab', 'Open in new tab'), icon: '↗', key: `${window.ShortcutFormat?.modifierLabel?.() || 'Ctrl'}+Enter` },
            { id: 'copy-url', label: this.t('dashboard.contextMenuCopyUrl', 'Copy URL'), icon: '⧉', key: `${window.ShortcutFormat?.modifierLabel?.() || 'Ctrl'}+C` },
            { id: 'share', label: this.shareActionLabel(), icon: '↪', key: 'S' },
            { id: 'qr', label: this.t('dashboard.contextMenuQrCode', 'QR code'), icon: '▦', key: 'Q' },
            ...group([
            { id: 'inbox-promote', label: this.t('dashboard.inboxPromote', 'Promote'), icon: '★', key: 'P' },
            // Keep's own entry: the same silent promote-to-Unsorted the triage
            // "r" key runs, reachable now without starting a triage run first.
            {
                id: 'inbox-keep',
                label: this.t('dashboard.inboxKeepToKept', 'Keep (to Unsorted)'),
                icon: '▣',
                key: 'M',
            },
            // Whichever way the row can still go: read, or back to unread. The
            // second was missing entirely — the server accepted it and nothing
            // ever sent it — so a link marked read by mistake could only be
            // deleted.
            ...(inboxItem && !inboxItem.readAt
                ? [{ id: 'inbox-read', label: this.t('dashboard.inboxMarkRead', 'Mark read'), icon: '✓', key: 'R' }]
                : []),
            ...(inboxItem && inboxItem.readAt
                ? [{ id: 'inbox-unread', label: this.t('dashboard.inboxMarkUnread', 'Mark unread'), icon: '○', key: 'U' }]
                : []),
            { id: 'inbox-snooze', label: this.t('dashboard.inboxSnooze', 'Snooze'), icon: '⏰', key: 'Z' },
            ]),
            ...group([
            { id: 'inbox-note', label: this.t('dashboard.inboxNoteAction', 'Note'), icon: '✎', key: 'N' },
            { id: 'inbox-tags', label: this.t('dashboard.inboxTagsAction', 'Tags'), icon: '#', key: 'T' },
            // buildItemShareUrl preserves the filter, sort, query and domain
            // alongside the item id, so the link reopens the view as the sender
            // had it. That work existed with no entry point offering it.
            { id: 'inbox-copy-link', label: this.t('dashboard.inboxCopyItemLink', 'Copy link to this item'), icon: '🔗', key: 'Y' },
            ]),
            { id: 'inbox-delete', label: this.t('dashboard.inboxDelete', 'Delete'), icon: '✕', danger: true, key: 'D' },
        ];
        // Right-clicking a row that is part of a selection means "act on the
        // selection" — acting on the one row under the cursor would silently
        // ignore what the user had already ticked. The entries call the same
        // multiSelect methods Shift+H and the toolbar use, so all three routes
        // share one implementation of what a bulk move or delete means.
        // Not on a tag view row: that view ticks its rows itself, and the grid's
        // selection would act on rows that are not on screen.
        const multi = bookmarkRef.scope === 'current' && !row?.closest?.('.tag-view-row')
            ? d.multiSelect
            : null;
        const rowIsSelected = !!multi && multi.has(multi.keyForRow(row));
        const selectionActions = (multi && rowIsSelected && multi.count() > 1)
            ? [
                { id: 'multi-move', label: this.t('dashboard.contextMenuMoveSelected', 'Move {count} selected…', { count: multi.count() }), icon: '→', key: 'M' },
                { id: 'multi-open', label: this.t('dashboard.contextMenuOpenSelected', 'Open {count} selected', { count: multi.count() }), icon: '↗', key: 'Ctrl+Enter' },
                { id: 'multi-copy', label: this.t('dashboard.contextMenuCopySelected', 'Copy {count} links', { count: multi.count() }), icon: '⧉', key: 'Ctrl+C' },
                { id: 'multi-clear', divider: true, label: this.t('dashboard.contextMenuClearSelection', 'Clear selection'), icon: '✕', key: 'Esc' },
                { id: 'multi-delete', label: this.t('dashboard.contextMenuDeleteSelected', 'Delete {count} selected', { count: multi.count() }), icon: '✕', danger: true, key: 'D' },
            ]
            : [];

        // With no selection yet, the menu is where a mouse-only user discovers
        // that selecting is possible at all: the keyboard route is undiscoverable
        // by definition, and ticking the first row is the step that reveals the
        // toolbar and every action on it.
        const startSelectionActions = (multi && !multi.isActive())
            ? group([
                { id: 'multi-start', label: this.t('dashboard.contextMenuSelect', 'Select'), icon: '☑', key: 'x' },
                { id: 'multi-start-category', label: this.t('dashboard.contextMenuSelectCategory', 'Select all in category'), icon: '☰', key: 'X' },
            ])
            : [];

        // `key` is the keyboard route to the same entry, shown as a chip. The
        // category menu has taught its own shortcuts this way for a while; this
        // menu had eleven entries with a key each and showed none of them, which
        // is the busiest surface in the app for finding out that a key exists.
        // Untranslated, like every other key hint.
        const mod = window.ShortcutFormat?.modifierLabel?.() || 'Ctrl';
        const canIgnoreError = Number.isInteger(bookmarkRef.index) && bookmarkRef.index >= 0;
        const singleActions = (bookmarkRef.scope === 'inbox' ? inboxActions : [
            { id: 'open-new-tab', label: this.t('dashboard.contextMenuOpenNewTab', 'Open in new tab'), icon: '↗', key: `${mod}+Enter` },
            { id: 'copy-url', label: this.t('dashboard.contextMenuCopyUrl', 'Copy URL'), icon: '⧉', key: `${mod}+C` },
            { id: 'share', label: this.shareActionLabel(), icon: '↪', key: 'S' },
            { id: 'qr', label: this.t('dashboard.contextMenuQrCode', 'QR code'), icon: '▦', key: 'Q' },
            { id: 'edit', divider: true, label: this.t('dashboard.contextMenuEdit', 'Edit'), icon: '✎', key: 'E' },
            // Pin had no pointer route at all from the grid — not a row button,
            // not an entry here — while every other one-bit row action did.
            {
                id: 'pin',
                label: !bookmarkRef.bookmark?.pinned
                    ? this.t('dashboard.contextMenuPin', 'Pin') + '…'
                    : Number(bookmarkRef.bookmark.pinnedUntil) > 0
                        ? this.t('dashboard.contextMenuPinnedUntil', 'Pinned until {time}…', { time: d.reminders?.formatWhen?.(bookmarkRef.bookmark.pinnedUntil) || '' })
                        : this.t('dashboard.contextMenuPinned', 'Pinned…'),
                icon: 'pin',
                submenu: true,
                key: 'P',
            },
            // One card per category. Shift+R on a selected row does the same.
            ...(bookmarkRef.scope === 'current' && window.DashboardFeatured ? [{
                id: 'feature',
                label: bookmarkRef.bookmark?.featured
                    ? this.t('dashboard.contextMenuUnfeature', 'Stop featuring')
                    : this.t('dashboard.contextMenuFeature', 'Feature'),
                icon: '★',
                key: 'Shift+R',
            }] : []),
            // Quick launch: in by hand or out, the same key as on the row.
            ...(window.QuickLaunch ? [{
                id: 'quick-launch',
                label: window.QuickLaunch.holds(bookmarkRef.bookmark)
                    ? this.t('dashboard.contextMenuQuickLaunchRemove', 'Remove from Quick launch')
                    : this.t('dashboard.contextMenuQuickLaunchAdd', 'Add to Quick launch'),
                icon: '\u2197',
                key: 'Shift+Q',
            }] : []),
            {
                id: 'tags',
                label: this.t('dashboard.contextMenuTags', 'Tags…'),
                icon: '#',
                key: 'T',
            },
            {
                id: 'move',
                label: this.t('dashboard.contextMenuMove', 'Move to…'),
                icon: '→',
                key: 'M',
            },
            // A label row above this bookmark, where its category is in manual order.
            ...(bookmarkRef.scope === 'current' && window.DashboardCategoryDividers?.slotAbove?.(d, row) ? [{
                id: 'add-label-above',
                label: this.t('dashboard.contextMenuAddLabelAbove', 'Add label above'),
                icon: '—',
                key: 'B',
            }] : []),
            {
                id: 'related',
                label: this.t('dashboard.contextMenuRelated', 'Related links…'),
                icon: '\u21C4',
                submenu: false,
                key: 'O',
            },
            {
                id: 'remind',
                label: Number(bookmarkRef.bookmark?.remindAt) > 0
                    ? this.t('dashboard.contextMenuReminderSet', 'Reminder: {time}…', { time: d.reminders?.formatWhen?.(bookmarkRef.bookmark.remindAt) || '' })
                    : this.t('dashboard.contextMenuRemind', 'Remind me…'),
                icon: 'remind',
                key: 'Z',
            },
            {
                id: 'feed-watch',
                label: d.feedWatch?.isWatched?.(bookmarkRef.bookmark)
                    ? this.t('dashboard.feedWatchManage', 'Watching feed…')
                    : this.t('dashboard.feedWatchStart', 'Watch this feed…'),
                icon: '◎',
                key: 'W',
            },
            ...(currentMode
                ? [{
                    id: 'check-mode',
                    divider: true,
                    label: this.t('dashboard.contextMenuCheckMode', 'Checking ({mode})…', { mode: currentMode.badge }),
                    icon: '◉',
                    submenu: true,
                    key: 'C',
                }]
                : []),
            // Offered for every bookmark, not only checked ones. The health
            // report covers the whole library — an unchecked bookmark has a row
            // there too (the `unchecked` filter and tile exist for exactly
            // that), and that row is where its checking gets turned on. Hiding
            // the entry made the destination unreachable from the one place
            // someone would look for it.
            { id: 'health', divider: !currentMode, label: this.t('dashboard.healthOpenInHealth', 'Show in list'), icon: '▤', key: 'R' },
            // Only while the bookmark has a failure to report, or has been told not to.
            // Ignore while the current failure is still reported; report again while any
            // error ignore is active, whatever kind the failure is now (an ignore set
            // on a content failure stays after the failure turns into a timeout).
            // The write names the bookmark by its place on its page; a row from another
            // page (a collection, the tag filter) has none, so it gets no entry that
            // would do nothing.
            ...(canIgnoreError && String(bookmarkRef.bookmark?.lastError || '').trim() && !window.bookmarkErrorIgnored?.(bookmarkRef.bookmark)
                ? [
                    { id: 'ignore-error', label: this.t('dashboard.contextMenuErrorIgnore', 'Ignore this error'), icon: '🔕' },
                    { id: 'snooze-error', label: this.t('dashboard.contextMenuErrorSnooze', 'Ignore this error for 30 days'), icon: '⏰' },
                ]
                : []),
            ...(canIgnoreError && window.bookmarkActiveErrorIgnores?.(bookmarkRef.bookmark)?.length
                ? [{ id: 'unignore-error', label: this.t('dashboard.contextMenuErrorReport', 'Report this error again'), icon: '🔔' }]
                : []),
            ...(d.netBadges?.hasChecks?.(bookmarkRef.bookmark)
                ? [{ id: 'net-checks', label: this.t('nettools.menuChecks', 'Network checks'), icon: '◉', key: 'N' }]
                : []),
            // Only for what is a service: a container, a monitor or a network check.
            ...(window.DashboardServiceLoader?.isService?.(d, bookmarkRef.bookmark)
                ? [{ id: 'service', label: window.DashboardServiceLoader.text(d, 'menuOpen', 'Service overview'), icon: '◈', key: 'L' }]
                : []),
            { id: 'delete', label: this.t('dashboard.contextMenuDelete', 'Delete'), icon: '✕', danger: true, key: 'D' },
        ]);

        // A selection replaces the single-row actions entirely rather than being
        // appended to them: a menu offering both would leave "Delete" and
        // "Delete 5 selected" side by side, pointing at different sets.
        // The selecting entries go before Delete, not after it: Delete opens the
        // menu's destructive zone (it is what the divider marks), and a harmless
        // "Select" sitting below that line reads as belonging to it.
        const deleteAt = singleActions.findIndex((action) => action.danger);
        const splitAt = deleteAt >= 0 ? deleteAt : singleActions.length;
        // A phone gets a shorter menu, opened with a long press: what is done
        // with a thumb (open, copy, share, edit, pin, tags, move, watch, delete).
        // No QR, no checking or network entries, no selecting, no key chips.
        const phone = window.MobileExperience?.isPhoneLayout?.() === true;
        // On the Status screen the row is a service, not a grid row: what needs
        // the grid (edit, tags, move, pin, delete) is left out there.
        // By attribute rather than by position: the screen may redraw while the menu loads.
        const fromStatus = !!row?.hasAttribute?.('data-status-row');
        const phoneKeeps = new Set(fromStatus
            ? ['open-new-tab', 'copy-url', 'share', 'feed-watch']
            : ['open-new-tab', 'copy-url', 'share', 'edit', 'pin', 'tags', 'move', 'remind', 'related', 'feed-watch', 'delete']);
        const actions = selectionActions.length
            ? selectionActions
            : phone && bookmarkRef.scope !== 'inbox'
                ? singleActions.filter((action) => phoneKeeps.has(action.id))
                : [
                    ...singleActions.slice(0, splitAt),
                    ...startSelectionActions,
                    ...singleActions.slice(splitAt),
                ];

        const items = [];
        actions.forEach((action) => {
            if (action.danger || action.divider) {
                const divider = document.createElement('div');
                divider.className = 'move-popover-divider';
                pop.appendChild(divider);
            }
            const item = document.createElement('div');
            item.className = 'move-popover-item' + (action.danger ? ' is-danger' : '');
            item.setAttribute('role', 'menuitem');
            item.setAttribute('data-action', action.id);

            const check = document.createElement('span');
            check.className = 'move-popover-check';
            // Most icons are a glyph; a named one is drawn, so that Pin is a
            // mark in the theme's colour rather than a red-and-yellow emoji.
            window.MenuIcons?.apply
                ? window.MenuIcons.apply(check, action.icon)
                : (check.textContent = action.icon);
            item.appendChild(check);

            const label = document.createElement('span');
            label.textContent = action.label;
            item.appendChild(label);

            if (action.submenu) {
                item.setAttribute('aria-haspopup', 'menu');
                // Promised by aria-haspopup and expected by anything reading the
                // menu: closed until the submenu is actually open. The entry is
                // rebuilt each time the menu opens, so `false` here is always
                // the truth at that moment.
                item.setAttribute('aria-expanded', 'false');
                const caret = document.createElement('span');
                caret.className = 'move-popover-submenu-caret';
                caret.textContent = '▸';
                caret.setAttribute('aria-hidden', 'true');
                item.appendChild(caret);
            }

            if (action.key && !phone) {
                const kbd = document.createElement('kbd');
                kbd.className = 'move-popover-item-key';
                kbd.textContent = action.key;
                // The chip is a label, not a second thing to read out: the item
                // already says what it does. Screen readers get the key from
                // aria-keyshortcuts on the item instead, which is what that
                // attribute is for.
                kbd.setAttribute('aria-hidden', 'true');
                item.setAttribute('aria-keyshortcuts',
                    window.ShortcutFormat?.ariaKeys?.(action.key) || action.key);
                item.appendChild(kbd);
            }

            pop.appendChild(item);
            items.push(item);
        });

        document.body.appendChild(pop);
        this.positionAtPoint(pop, point);
        window.FocusTrapUtils?.syncDashboardInert?.();
        d.keyboardNavigation?.clearSelection?.({ restoreFocus: false });

        const previousFocus = document.activeElement;
        let focusedIdx = 0;
        const setFocus = (idx) => {
            d.bookmarkRows?._focusActionPopoverItem?.(items, idx);
            focusedIdx = idx;
        };

        let onOutside = null;
        const close = () => {
            if (pop.parentNode) pop.remove();
            document.removeEventListener('keydown', onKey, true);
            if (onOutside) {
                document.removeEventListener('click', onOutside);
                document.removeEventListener('contextmenu', onOutside);
                onOutside = null;
            }
            window.removeEventListener('resize', close);
            window.removeEventListener('scroll', close, true);
            if (this._cleanup === close) this._cleanup = null;
            d.bookmarkRows?._restoreActionPopoverFocus?.(previousFocus, row, bookmarkIndex);
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        this._cleanup = close;

        const confirm = (item) => {
            const action = item.getAttribute('data-action');
            close();
            this.runAction(action, row, bookmarkRef, { parentPoint: point });
        };

        const onKey = (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx + 1) % items.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx - 1 + items.length) % items.length); return; }
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); if (items[focusedIdx]) confirm(items[focusedIdx]); return; }
            // ArrowRight opens a submenu — the convention in every native menu,
            // and the counterpart to the Escape-walks-back path that was already
            // here. Without it the submenu could only be entered with Enter,
            // which also happens to be how you activate an ordinary item, so
            // there was no way to tell the two apart from the keyboard.
            if (e.key === 'ArrowRight') {
                const item = items[focusedIdx];
                if (item?.getAttribute('aria-haspopup') === 'menu') {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    confirm(item);
                }
                return;
            }
            // The letter on a chip runs its entry. Any other single character is
            // swallowed: it opened the search over the menu.
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.repeat) return;
                const hit = items[phone ? -1 : this.chipIndex(actions, e)];
                if (hit) confirm(hit);
            }
        };

        items.forEach((item, idx) => {
            item.addEventListener('mouseenter', () => setFocus(idx));
            item.addEventListener('click', () => confirm(item));
        });

        document.addEventListener('keydown', onKey, true);
        // Reposition is meaningless for a pointer-anchored menu, so scroll/resize just closes it.
        window.addEventListener('resize', close);
        window.addEventListener('scroll', close, true);
        setTimeout(() => {
            onOutside = (e) => { if (!pop.contains(e.target)) close(); };
            document.addEventListener('click', onOutside);
            document.addEventListener('contextmenu', onOutside);
        }, 0);
        requestAnimationFrame(() => setFocus(0));
    }

    /**
     * Which entry's chip is this key, or -1. A plain letter is the key without
     * Shift; "Shift+R" is with it, and so is an "X" beside an "x".
     */
    chipIndex(actions, e) {
        const keys = actions.map((action) => action.key || '');
        const upper = e.key.toUpperCase();
        const lower = e.key.toLowerCase();
        const pair = keys.includes(lower);
        if (!e.shiftKey) return keys.indexOf(pair ? lower : upper);
        const shifted = keys.indexOf(`Shift+${upper}`);
        return shifted < 0 && pair && upper !== lower ? keys.indexOf(upper) : shifted;
    }

    /**
     * The pin submenu: how long. Opened from the Pin entry; Escape and ArrowLeft
     * go back to the menu it came from, like the check-mode submenu. A pinned
     * bookmark marks its current choice and gains Unpin.
     */
    showPinMenu(row, bookmarkRef, options = {}) {
        const d = this.dash;
        const bookmark = bookmarkRef.bookmark;
        const bookmarkIndex = bookmarkRef.scope === 'current' ? bookmarkRef.index : -1;
        const pins = window.DashboardPinUntil;
        if (!bookmark || !pins) return;
        const parentPoint = options.parentPoint || null;
        this.close();

        const pinned = Boolean(bookmark.pinned);
        const end = Number(bookmark.pinnedUntil) || 0;
        const entries = pins.choices().map((choice) => ({
            id: choice.id,
            label: choice.label,
            until: choice.until,
            // The stored end is a time, not a choice: tonight and the weekend can
            // be the same moment, so only "always" and a matching end are marked.
            current: pinned && (choice.until === 0 ? end === 0 : end === choice.until),
        }));
        if (pinned) entries.push({ id: 'unpin', label: this.t('dashboard.contextMenuUnpin', 'Unpin'), divider: true });

        const pop = document.createElement('div');
        pop.id = 'bookmark-pin-menu';
        pop.className = 'move-popover bookmark-context-menu';
        pop.setAttribute('role', 'menu');
        const title = this.t('dashboard.pinMenuTitle', 'Pin for');
        pop.setAttribute('aria-label', title);
        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = title;
        pop.appendChild(header);

        const items = [];
        entries.forEach((entry) => {
            if (entry.divider) {
                const rule = document.createElement('div');
                rule.className = 'move-popover-divider';
                pop.appendChild(rule);
            }
            const item = document.createElement('div');
            item.className = 'move-popover-item' + (entry.current ? ' is-current' : '');
            item.setAttribute('role', 'menuitemradio');
            item.setAttribute('aria-checked', entry.current ? 'true' : 'false');
            item.setAttribute('data-pin-choice', entry.id);
            const check = document.createElement('span');
            check.className = 'move-popover-check';
            check.textContent = entry.current ? '✓' : '';
            const label = document.createElement('span');
            label.textContent = entry.label;
            item.append(check, label);
            pop.appendChild(item);
            items.push(item);
        });

        document.body.appendChild(pop);
        this.positionAtPoint(pop, this.pointBelowRow(row));
        window.FocusTrapUtils?.syncDashboardInert?.();

        const previousFocus = document.activeElement;
        const initialIdx = Math.max(0, items.findIndex((i) => i.getAttribute('aria-checked') === 'true'));
        let focusedIdx = initialIdx;
        const setFocus = (idx) => {
            d.bookmarkRows?._focusActionPopoverItem?.(items, idx);
            focusedIdx = idx;
        };

        let onOutside = null;
        const close = () => {
            if (pop.parentNode) pop.remove();
            document.removeEventListener('keydown', onKey, true);
            if (onOutside) {
                document.removeEventListener('click', onOutside);
                document.removeEventListener('contextmenu', onOutside);
                onOutside = null;
            }
            window.removeEventListener('resize', close);
            window.removeEventListener('scroll', close, true);
            if (this._cleanup === close) this._cleanup = null;
            d.bookmarkRows?._restoreActionPopoverFocus?.(previousFocus, row, bookmarkIndex);
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        this._cleanup = close;

        const choose = (item) => {
            const id = item.getAttribute('data-pin-choice');
            close();
            const pageId = Number(bookmarkRef.pageId) || 0;
            if (id === 'unpin') {
                void pins.write(bookmark, false, 0, pageId);
                return;
            }
            const entry = entries.find((e) => e.id === id);
            if (entry) void pins.write(bookmark, true, entry.until, pageId);
        };

        const back = () => {
            close();
            if (parentPoint) this.show(row, bookmarkRef, parentPoint);
        };
        const onKey = (e) => {
            if (e.key === 'Escape' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopImmediatePropagation(); back(); return; }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx + 1) % items.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx - 1 + items.length) % items.length); return; }
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); if (items[focusedIdx]) choose(items[focusedIdx]); }
        };

        items.forEach((item, idx) => {
            item.addEventListener('mouseenter', () => setFocus(idx));
            item.addEventListener('click', () => choose(item));
        });
        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', close);
        window.addEventListener('scroll', close, true);
        setTimeout(() => {
            onOutside = (e) => { if (!pop.contains(e.target)) close(); };
            document.addEventListener('click', onOutside);
            document.addEventListener('contextmenu', onOutside);
        }, 0);
        requestAnimationFrame(() => setFocus(initialIdx));
    }

    /**
     * The check-mode submenu: the same three named options the health view
     * offers, in this menu's own surface.
     *
     * Three explicit options rather than a control that cycles, because the modes
     * are not interchangeable — periodic is cheap and answers "is this alive",
     * monitor is the tier that records uptime — so each carries its sentence
     * instead of leaving the user to guess what the next click selects.
     */
    showCheckModeMenu(row, bookmarkRef, options = {}) {
        const d = this.dash;
        const bookmark = bookmarkRef.bookmark;
        const bookmarkIndex = bookmarkRef.scope === 'current' ? bookmarkRef.index : -1;
        if (!window.CheckMode) return;
        // Where Escape should land. Opened from the parent menu it goes back
        // there, the way a native submenu does; opened straight from Shift+C
        // there is no parent to return to, so Escape just closes.
        const parentPoint = options.parentPoint || null;
        this.close();

        const active = window.CheckMode.of(bookmark);

        const pop = document.createElement('div');
        pop.id = 'bookmark-check-mode-menu';
        pop.className = 'move-popover bookmark-context-menu bookmark-check-mode-menu';
        pop.setAttribute('role', 'menu');
        pop.setAttribute('aria-label', this.t('dashboard.healthCheckModeLabel', 'Availability checking'));

        const header = document.createElement('div');
        header.className = 'move-popover-header';
        header.textContent = this.t('dashboard.healthCheckModeLabel', 'Availability checking');
        pop.appendChild(header);

        const items = [];
        window.CheckMode.options().forEach((option) => {
            const isActive = option.mode === active;
            const item = document.createElement('div');
            item.className = 'move-popover-item' + (isActive ? ' is-current' : '');
            item.setAttribute('role', 'menuitemradio');
            item.setAttribute('aria-checked', isActive ? 'true' : 'false');
            item.setAttribute('data-check-mode', option.mode);
            item.setAttribute('data-check-key', option.key);

            const check = document.createElement('span');
            check.className = 'move-popover-check';
            check.textContent = isActive ? '✓' : '';
            item.appendChild(check);

            const text = document.createElement('span');
            text.className = 'check-mode-option-text';
            const label = document.createElement('span');
            label.className = 'check-mode-option-label';
            label.textContent = option.label;
            // The accelerator is printed rather than taught elsewhere, the way the
            // health view marks its row shortcuts.
            const kbd = document.createElement('kbd');
            kbd.className = 'check-mode-option-key';
            kbd.textContent = option.key;
            label.appendChild(kbd);
            const body = document.createElement('span');
            body.className = 'check-mode-option-body';
            body.textContent = option.body;
            text.appendChild(label);
            text.appendChild(body);
            item.appendChild(text);

            pop.appendChild(item);
            items.push(item);
        });

        document.body.appendChild(pop);
        // Anchored to the row for both routes. The parent menu follows the pointer
        // because that is where the gesture happened, but this one belongs to a
        // specific bookmark — and opening it beside that row keeps mouse and
        // keyboard showing it in the same place.
        this.positionAtPoint(pop, this.pointBelowRow(row));
        window.FocusTrapUtils?.syncDashboardInert?.();

        const previousFocus = document.activeElement;
        // Captured separately from the mutable cursor below: the deferred focus
        // call runs after `focusedIdx` may already have moved, and reading it
        // there landed on whichever item the DOM happened to focus first.
        const initialIdx = Math.max(0, items.findIndex((i) => i.getAttribute('aria-checked') === 'true'));
        let focusedIdx = initialIdx;
        const setFocus = (idx) => {
            d.bookmarkRows?._focusActionPopoverItem?.(items, idx);
            focusedIdx = idx;
        };

        let onOutside = null;
        const close = () => {
            if (pop.parentNode) pop.remove();
            document.removeEventListener('keydown', onKey, true);
            if (onOutside) {
                document.removeEventListener('click', onOutside);
                document.removeEventListener('contextmenu', onOutside);
                onOutside = null;
            }
            window.removeEventListener('resize', close);
            window.removeEventListener('scroll', close, true);
            if (this._cleanup === close) this._cleanup = null;
            d.bookmarkRows?._restoreActionPopoverFocus?.(previousFocus, row, bookmarkIndex);
            window.FocusTrapUtils?.syncDashboardInert?.();
        };
        this._cleanup = close;

        const choose = async (item) => {
            const mode = item.getAttribute('data-check-mode');
            close();
            if (!mode || mode === active) return;
            window.nextdashTrack?.('bookmark:check-mode');

            const pageId = Number(bookmarkRef.pageId || d.currentPageId);
            const index = await this.resolveWriteIndex(bookmarkRef, pageId);
            if (index < 0) {
                d.showNotification?.(
                    this.t('dashboard.healthCheckModeFailed', 'Could not change availability checking'),
                    'error'
                );
                return;
            }

            const outcome = await window.CheckMode.apply({
                pageId,
                index,
                url: bookmark.url,
                mode,
                name: bookmark.name || bookmark.url,
            });
            if (outcome === 'stale') {
                // The message said the list has been refreshed.
                await d.data?.refreshAfterBookmarkMutation?.({ pageIds: [pageId] });
            }
            if (outcome !== 'changed') return;

            // Apply the new mode to every in-memory copy, and drop the page cache
            // a later read would be served from. Without it the menu reopened on
            // the pre-change mode even though the write had succeeded. Shared with
            // the health view, which needs the same sync.
            window.CheckMode.assign(bookmark, mode);
            window.CheckMode.syncLocalCopies({
                pageId,
                url: bookmark.url,
                mode,
                bookmarkRef,
            });
            // syncLocalCopies has already patched d.bookmarks, so rendering from
            // memory is correct here — no re-fetch needed.
            d.renderDashboard?.({ incremental: false });
            d.updateHealthBadge?.();
        };

        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
                // Step back out to the menu this was opened from, so Escape
                // walks the levels rather than dropping the whole stack. A
                // second Escape then closes the parent.
                if (parentPoint) {
                    this.show(row, bookmarkRef, parentPoint);
                }
                return;
            }
            // ArrowLeft leaves the submenu the same way Escape does — the pair
            // ArrowRight/ArrowLeft is how native menus are walked, and only the
            // way back existed.
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
                if (parentPoint) {
                    this.show(row, bookmarkRef, parentPoint);
                }
                return;
            }
            if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx + 1) % items.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focusedIdx - 1 + items.length) % items.length); return; }
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); if (items[focusedIdx]) void choose(items[focusedIdx]); return; }

            // Letter accelerators: o / p / m pick a mode outright. The letters come
            // from the mode names themselves and are shown on each row, so there is
            // nothing to memorise. Swallowed even when they match nothing, because
            // a bare letter would otherwise fall through to the shortcut search
            // and leave a menu open over it.
            if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                e.stopImmediatePropagation();
                const hit = items.find((el) => el.getAttribute('data-check-key') === e.key.toLowerCase());
                if (hit) void choose(hit);
                return;
            }
        };

        items.forEach((item, idx) => {
            item.addEventListener('mouseenter', () => setFocus(idx));
            item.addEventListener('click', () => void choose(item));
        });

        document.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', close);
        window.addEventListener('scroll', close, true);
        setTimeout(() => {
            onOutside = (e) => { if (!pop.contains(e.target)) close(); };
            document.addEventListener('click', onOutside);
            document.addEventListener('contextmenu', onOutside);
        }, 0);
        // Opens on the active option, so Enter alone is a no-op rather than a
        // change the user did not ask for.
        requestAnimationFrame(() => setFocus(initialIdx));
    }

    /**
     * Whether this browser can actually open a share sheet.
     *
     * Not merely a question of HTTPS: desktop Chrome on macOS and Linux, and
     * Firefox everywhere, expose no navigator.share even on a secure origin. The
     * menus ask before labelling the entry, because an item promising a share
     * dialog that silently copies instead reads as broken.
     */
    canOpenShareSheet() {
        if (typeof navigator.share !== 'function') return false;
        // Presence is not permission. Safari on macOS exposes navigator.share
        // over plain HTTP — localhost included — and then rejects every call
        // with NotAllowedError, so feature detection alone promises a sheet the
        // browser will refuse. Once a call has been refused that way, this
        // browser is treated as unable to share until the page reloads.
        return DashboardContextMenu._shareRefused !== true;
    }

    /**
     * Remember a refusal so the menu stops offering something that cannot work.
     *
     * Static rather than per-instance: the health view and the right-click menu
     * ask the same question about the same browser, and a refusal in one is a
     * refusal in the other.
     */
    static markShareRefused() {
        DashboardContextMenu._shareRefused = true;
    }

    /**
     * The label for the share entry, naming what will actually happen — the
     * share sheet where there is one, a clipboard copy where there is not.
     */
    shareActionLabel() {
        return this.canOpenShareSheet()
            ? this.t('dashboard.contextMenuShare', 'Share…')
            : this.t('dashboard.contextMenuCopyNameUrl', 'Copy name + URL');
    }

    /**
     * Hand a bookmark to the system share sheet, or the clipboard when there
     * isn't one.
     *
     * navigator.share() only exists on a secure origin, and on desktop only
     * Safari and Chromium implement it — a self-hosted dashboard on plain HTTP
     * over a LAN has no share sheet at all. So the item is always shown and the
     * fallback copies "name — URL" instead. That is deliberately not the same
     * as Copy URL one row above: the title travels with the link, which is what
     * makes it worth pasting into a chat.
     *
     * @returns {Promise<'shared'|'cancelled'|'copied'|'none'>} what actually happened
     */
    async shareBookmark(bookmark, row) {
        const url = String(bookmark?.url || '').trim();
        if (!url) return 'none';
        const title = String(bookmark?.name || '').trim();

        if (navigator.share) {
            try {
                await navigator.share(title ? { title, text: title, url } : { url });
                return 'shared';
            } catch (err) {
                // AbortError is the user closing the sheet — a completed gesture,
                // not a failure, so it must not fall through to the clipboard and
                // announce a copy nobody asked for.
                if (err?.name === 'AbortError') return 'cancelled';
                // NotAllowedError means the browser will not open a sheet here at
                // all — Safari answers that way on plain HTTP, localhost included,
                // even though navigator.share exists. Recording it re-labels the
                // entry as the copy it actually performs, so the second attempt
                // no longer promises a dialog that never appears.
                if (err?.name === 'NotAllowedError') {
                    DashboardContextMenu.markShareRefused();
                }
                // Anything else (a share target that rejects, a transient
                // failure) still falls through to the clipboard.
            }
        }

        return this.copyShareText(title ? `${title} — ${url}` : url, row) ? 'copied' : 'none';
    }

    /**
     * Clipboard write for the share fallback, with its own toast.
     *
     * Deliberately not _copyUrlToClipboard(): that one says "URL copied", which
     * would be wrong for name + URL, and this needs to report success so the
     * caller can tell a copy from a no-op.
     */
    copyShareText(text, row) {
        const d = this.dash;
        const value = String(text || '').trim();
        if (!value) return false;

        const done = () => {
            if (row) {
                // Shared helper: the remove/reflow/add dance replays an animation that
                // may still be running, and was written out by hand in five places.
                d.bookmarkRows?.restartRowAnimation?.(row, 'bookmark-copy-flash');
            }
            // Name the reason when it is the origin, because that one is fixable:
            // the browser does have a share sheet and is withholding it over
            // plain HTTP. Without this the copy looks like the share silently
            // failing, which is how this was reported.
            // Three different situations, three honest messages. A refusal is not
            // the same as a missing feature, and neither is the same as an
            // insecure address — telling someone on localhost that they need
            // localhost is worse than saying nothing.
            const refused = DashboardContextMenu._shareRefused === true;
            const insecure = !refused && window.isSecureContext === false;
            const explained = refused || insecure;
            let message;
            if (refused) {
                message = this.t(
                    'dashboard.shareCopiedUnavailable',
                    'Copied — this browser will not open a share sheet here'
                );
            } else if (insecure) {
                message = this.t(
                    'dashboard.shareCopiedInsecure',
                    'Copied — sharing needs HTTPS or localhost'
                );
            } else {
                message = this.t('dashboard.shareCopied', 'Link copied to share');
            }
            d.showNotification?.(message, 'success', { duration: explained ? 4000 : 2000 });
        };

        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(value).then(done).catch(() => {
                if (this.execCopyFallback(value)) done();
            });
            return true;
        }
        if (this.execCopyFallback(value)) {
            done();
            return true;
        }
        return false;
    }

    /** Pre-Clipboard-API copy, kept for plain-HTTP LAN installs. */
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

    /**
     * The page-local index the check-mode endpoint needs.
     *
     * A row on the current page carries its index already. Smart-collection rows
     * do not — they can come from any page — so the source page is fetched and
     * the bookmark located there, the same route remote inline edits take.
     * Returns -1 when it cannot be placed, which is a refusal rather than a
     * guess: a wrong index would rewrite a different bookmark.
     */
    async resolveWriteIndex(bookmarkRef, pageId) {
        const d = this.dash;
        if (bookmarkRef.scope === 'current' && Number.isInteger(bookmarkRef.index) && bookmarkRef.index >= 0) {
            return bookmarkRef.index;
        }
        if (!Number.isFinite(pageId) || pageId <= 0) return -1;
        try {
            const res = await fetch(`/api/bookmarks?page=${pageId}`);
            if (!res.ok) return -1;
            const sourceBookmarks = await res.json();
            const index = d.findBookmarkIndexByReference?.(sourceBookmarks, bookmarkRef);
            return Number.isInteger(index) && index >= 0 ? index : -1;
        } catch {
            return -1;
        }
    }

    /** Anchor point just under a row, used by the row-anchored submenu. */
    pointBelowRow(row) {
        const rect = row?.getBoundingClientRect?.();
        if (!rect) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
        return { x: rect.left, y: rect.bottom + 4 };
    }

    /**
     * Open the check-mode menu for a row from the keyboard (Shift+C).
     *
     * Same menu the right-click route builds, and anchored the same way, so the
     * two routes are indistinguishable once the menu is open.
     */
    openCheckModeForRow(row) {
        if (!(row instanceof HTMLElement)) return false;
        const bookmarkRef = this.resolveRowBookmark(row);
        if (!bookmarkRef?.bookmark) return false;
        this.showCheckModeMenu(row, bookmarkRef);
        return true;
    }

    /** Flip the menu back inside the viewport when opened near an edge. */
    positionAtPoint(pop, point) {
        const margin = 8;
        const popW = pop.offsetWidth || 220;
        const popH = pop.offsetHeight || 220;
        let left = point.x;
        let top = point.y;
        if (left + popW + margin > window.innerWidth) left = point.x - popW;
        if (top + popH + margin > window.innerHeight) top = point.y - popH;
        left = Math.max(margin, Math.min(left, window.innerWidth - popW - margin));
        top = Math.max(margin, Math.min(top, window.innerHeight - popH - margin));
        pop.style.left = `${Math.round(left)}px`;
        pop.style.top = `${Math.round(top)}px`;
    }

    /**
     * "Show in list": the Bookmarks view, on this bookmark's row with Health open.
     */
    async revealInHealth(bookmarkRef) {
        const pageId = Number(bookmarkRef?.pageId);
        const url = String(bookmarkRef?.bookmark?.url || '').trim();
        if (!Number.isFinite(pageId) || !url) return;
        await this.dash.config?.openLibraryOnBookmark?.(pageId, url);
    }

    /**
     * Ignore, snooze or un-ignore the failure a bookmark is showing, from its tile.
     *
     * One writer: the health view's own, so this and the `n`/`z` keys cannot
     * differ in what they store. The tile is redrawn from the refreshed copy.
     */
    async setErrorIgnore(bookmarkRef, action) {
        const d = this.dash;
        const bookmark = bookmarkRef?.bookmark;
        const pageId = Number(bookmarkRef?.pageId) || Number(d.currentPageId);
        const index = Number(bookmarkRef?.index);
        if (!bookmark?.url || !pageId || !(index >= 0)) return;
        const health = await d.health?.load?.();
        if (!health) return;
        const flag = window.bookmarkErrorFlag?.(bookmark.lastError) || 'broken';
        const target = { pageId, index, url: bookmark.url };
        if (action === 'unignore-error') {
            const active = window.bookmarkActiveErrorIgnores?.(bookmark) || [flag];
            await health.writeIgnores(target, { remove: active });
        } else {
            const untilMs = action === 'snooze-error'
                ? Date.now() + health.constructor.SNOOZE_DAYS * 24 * 60 * 60 * 1000
                : 0;
            const body = await health.writeIgnores(target, { add: [flag], untilMs });
            if (body) {
                d.showNotification(this.t('dashboard.healthIgnoreAdded', '“{flag}” hidden for this bookmark.',
                    { flag: health.flagLabel(flag) }), 'success', {
                    duration: 8000,
                    undoCallback: async () => { await health.writeIgnores(target, { remove: [flag] }); this.dash.statusMonitor?.applyCachedStatuses?.(this.dash.bookmarks || []); },
                });
            }
        }
        d.statusMonitor?.applyCachedStatuses?.(d.bookmarks || []);
    }

    runAction(action, row, bookmarkRef, options = {}) {
        const d = this.dash;
        const bookmark = bookmarkRef.bookmark;
        const bookmarkIndex = bookmarkRef.scope === 'current' ? bookmarkRef.index : -1;
        window.nextdashTrack?.('bookmark:context-menu', { action });

        switch (action) {
            case 'open-new-tab':
                if (bookmark.url) {
                    window.open(bookmark.url, '_blank', 'noopener,noreferrer');
                    d.recordBookmarkOpened?.(bookmark, bookmarkIndex >= 0 ? bookmarkIndex : undefined, 'context-menu');
                }
                break;
            case 'copy-url':
                d.searchComponent?.commandsComponent?._copyUrlToClipboard?.(bookmark.url, row);
                break;
            case 'share': {
                let shareTarget = bookmark;
                if (bookmarkRef.scope === 'inbox') {
                    const id = row.getAttribute('data-inbox-id');
                    const shareUrl = d.inbox?.buildItemShareUrl?.(id);
                    if (shareUrl) {
                        shareTarget = { name: bookmark.name, url: shareUrl };
                    }
                }
                void this.shareBookmark(shareTarget, row);
                break;
            }
            case 'qr': {
                // The saved page itself, to open on a phone. Share's deep link
                // into this dashboard's inbox is no use off the LAN.
                void window.BookmarkQR?.show?.({ name: bookmark.name, url: bookmark.url });
                break;
            }
            // The inbox row's own actions. Each defers to the method the row
            // buttons and keyboard shortcuts already call, so right-click cannot
            // drift from the other two routes.
            case 'inbox-promote':
            case 'inbox-keep':
            case 'inbox-read':
            case 'inbox-unread':
            case 'inbox-snooze':
            case 'inbox-note':
            case 'inbox-tags':
            case 'inbox-copy-link':
            case 'inbox-delete': {
                const inbox = d.inbox;
                const item = (inbox?.items || []).find(
                    (entry) => entry.id === row?.getAttribute('data-inbox-id')
                );
                if (!inbox || !item) break;
                if (action === 'inbox-promote') inbox.promoteItem(item);
                else if (action === 'inbox-keep') void inbox.runClaimed(item.id, () => inbox.keepItem(item));
                else if (action === 'inbox-read') void inbox.markReadFromKeyboard(item);
                else if (action === 'inbox-unread') void inbox.markUnreadFromRow(item);
                else if (action === 'inbox-snooze') inbox.openSnoozeMenu(item, row);
                else if (action === 'inbox-note') void inbox.editNote(item);
                else if (action === 'inbox-tags') void inbox.editTags(item);
                else if (action === 'inbox-copy-link') void inbox.copyItemLink(item.id);
                else void inbox.runClaimed(item.id, () => inbox.deleteItemWithUndo(item.id));
                break;
            }
            case 'related':
                void d.related?.openMenu(bookmark, row);
                break;
            case 'remind':
                d.reminders?.openMenu(bookmarkRef, row);
                break;
            case 'feed-watch':
                void window.FeedWatchPicker?.open({ bookmark });
                break;
            case 'edit':
                d.openBookmarkInlineEditor?.(row, bookmarkRef);
                break;
            case 'tags':
                d.showTagPopover?.(row, bookmark, bookmarkIndex);
                break;
            case 'add-label-above': {
                const slot = window.DashboardCategoryDividers?.slotAbove?.(d, row);
                if (slot) window.DashboardCategoryDividers.add(d, slot.categoryId, slot.index);
                break;
            }
            case 'move':
                void d.showMovePopover?.(row, bookmark, bookmarkIndex);
                break;
            case 'check-mode':
                this.showCheckModeMenu(row, bookmarkRef, { parentPoint: options.parentPoint });
                break;
            case 'quick-launch':
                window.QuickLaunch?.toggleBookmark?.(bookmarkRef.bookmark);
                break;
            case 'pin':
                // The length of the pin is a choice, so this opens it. The write
                // is DashboardPinUntil.write, the one :pin and the P key use too:
                // it applies the change itself and reverts it if the write fails.
                this.showPinMenu(row, bookmarkRef, { parentPoint: options.parentPoint });
                break;
            case 'feature':
                void window.DashboardFeatured?.write(bookmark, !bookmark.featured, bookmarkRef.pageId);
                break;
            case 'health':
                void this.revealInHealth(bookmarkRef);
                break;
            case 'ignore-error':
            case 'snooze-error':
            case 'unignore-error':
                void this.setErrorIgnore(bookmarkRef, action);
                break;
            case 'service':
                void d.service?.openServiceView?.({ url: bookmark.url, page: Number(bookmarkRef.pageId) || Number(d.currentPageId) });
                break;
            case 'net-checks':
                d.netBadges?.openTests(Number(bookmarkRef.pageId) || Number(d.currentPageId), bookmark.url);
                break;
            case 'delete':
                // Confirm popover rather than deleteBookmarkInline() — a menu click is
                // one gesture away from a destructive action, so it needs a second step.
                d.showDeletePopover?.(row, bookmark, bookmarkIndex);
                break;

            // The multi-select entries call the same methods the keyboard and
            // the toolbar call, so the mouse route cannot drift from them —
            // including the delete confirmation and the trash write inside
            // deleteSelected().
            case 'multi-start':
                d.multiSelect?.toggleRow(row);
                break;
            case 'multi-start-category':
                d.multiSelect?.selectCategory(row);
                break;
            case 'multi-move':
                // Anchored on the row that was right-clicked: the toolbar button
                // it normally hangs off is not what opened this menu.
                d.multiSelect?.openMovePopover(row);
                break;
            case 'multi-open':
                d.multiSelect?.openSelected();
                break;
            case 'multi-copy':
                d.multiSelect?.copySelectedLinks();
                break;
            case 'multi-clear':
                d.multiSelect?.clear();
                break;
            case 'multi-delete':
                void d.multiSelect?.deleteSelected();
                break;
            default:
                break;
        }
    }
}

window.DashboardContextMenu = DashboardContextMenu;
