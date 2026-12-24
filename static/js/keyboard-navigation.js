// Keyboard Navigation Component for Dashboard
//
// ---------------------------------------------------------------------------
// How keys are shared out, across the whole dashboard
//
// There is no router and there does not need to be one. A census of `Escape`
// and `Enter` found 67 places that test for them, but only twenty that can take
// a key away from anyone else -- the ones on `document`, in the capture phase,
// calling stopImmediatePropagation -- and every one of those twenty follows the
// same rule:
//
//     An overlay owns the keys it is open for, for exactly as long as it is
//     open. It registers on document in the capture phase when it opens,
//     swallows only what is its own, and removes the listener when it closes.
//
// That is why Escape closes the context menu without also closing the thing
// behind it, and why the same Escape travels the whole chain when nothing is
// open. Precedence is not configured anywhere: it falls out of the fact that at
// most a couple of overlays are open at once, and the innermost one registered
// last.
//
// Two things follow for anyone adding a handler:
//
//   - Pair every addEventListener with a removeEventListener on the close path.
//     A listener that outlives its overlay swallows Escape for the rest of the
//     session, and the key silently stops working. tests/keyboard-listener-
//     balance.spec.js opens and closes each overlay and fails if the count does
//     not come back.
//   - Swallow deliberately, and say why. This file takes the arrows and j/k
//     (see the ArrowDown case below): without it the row is selected and the
//     search line then types the letter, undoing the move in the same keystroke.
//
// ---------------------------------------------------------------------------
//
// Bare letters act at once. c and g used to wait out a 300 ms hold so a quick
// tap could still fall through to the shortcut search, but they were the only
// two that did: t, x and X had always fired on the first press. Two rules for
// one class of key is the harder thing to learn, and the hold cost every user
// a third of a second on the common case to keep a fallback for the rare one.
// The letters these keys take are still reachable in search: open it first
// (>, @ or /) and type.
//
// c is no longer one of them: it once added a category, and a bare letter that
// swallows the key is a letter no bookmark shortcut can start with.
const G_CHORD_MS = 3000;

class KeyboardNavigation {
    constructor(dashboard) {
        this.dashboard = dashboard;
        this.currentIndex = -1; // -1 means no element selected
        this.navigableElements = [];
        this.isEnabled = true;
        this.observer = null; // Store observer for cleanup
        this._gPressed = false;
        this._gTimeout = null;
        this._keydownHandler = null;
        this._focusInHandler = null;
        this._focusInLayout = null;
        this._pointerOverLayout = null;
        this._pointerOverHandler = null;
        this._kbdSelectionDimmed = false;
        this._kbdLiveRegion = null;
        // True only while the current selection was reached with the keyboard.
        // A pointer click focuses a row and moves currentIndex too, so the index
        // alone cannot tell the two routes apart.
        this._selectionFromKeyboard = false;

        this.init();
    }

    init() {
        this.setupEventListeners();
        // Update navigable elements when dashboard renders
        this.scheduleUpdate();
    }

    setupEventListeners() {
        // Capture phase so we can intercept '[' before the search handler sees it.
        this._keydownHandler = (e) => {
            // Edit mode has no row cursor and opens nothing: its own keys are handled there.
            if (document.body.getAttribute('data-edit-mode') === 'on') return;
            if (!this.isEnabled) {
                return;
            }

            // A block picked up owns the arrows, Enter, W and Escape until it is
            // dropped; this handler runs first, in capture, and would move the
            // grid cursor with the same keys.
            if (window.DashboardBlockMover?.isMoving?.()) {
                return;
            }

            if (document.body.classList.contains('bookmark-inline-edit-active')) {
                return;
            }

            const inbox = this.dashboard.inbox;
            const layoutEl = document.getElementById('dashboard-layout');
            const inboxDomActive = layoutEl?.classList.contains('inbox-layout');
            if (inboxDomActive && inbox?.isEnabled?.()) {
                if (this.dashboard.activeView !== 'inbox') {
                    this.dashboard.setActiveView('inbox', { silent: true });
                }
                // The inbox's own feed owns every key while it is up.
                inbox.handleKeyboardNavigation?.(e);
                return;
            }

            const config = this.dashboard.config;
            const configDomActive = layoutEl?.classList.contains('config-layout');
            if (configDomActive && config?.isEnabled?.()) {
                // The Bookmarks view wears config's layout as well, and is
                // not to be turned into Config by a key press.
                const view = this.dashboard.activeView;
                if (view !== 'config' && view !== 'library') {
                    this.dashboard.setActiveView('config', { silent: true });
                }
                config.handleKeyboardNavigation?.(e);
                // Return either way: the bookmark grid is not on screen.
                return;
            }

            // Don't handle if user is typing in an input
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') {
                return;
            }
            if (e.target.isContentEditable) {
                return;
            }

            // Any key keeps the row cursor alive (see _touchCursor).
            this._touchCursor();

            /*
             * A key pressed inside the preview card belongs to the card.
             *
             * This handler runs in the capture phase, so a button in the card
             * cannot stop it by stopping propagation -- and Enter on the
             * card's play button both started the video and opened the
             * bookmark in a new tab behind it. The card has its own keys
             * (Escape closes, Enter plays); the grid keeps out of them.
             */
            if (e.target?.closest?.('.bookmark-preview-card')) {
                return;
            }

            // Don't handle if a modal overlay is open
            if (document.querySelector('.modal-overlay.show')) {
                return;
            }

            if (window.DashboardTagCloud?.modalOpen) {
                return;
            }

            if (window.dashboardInstance?.uiHelpers?.isPageOverviewModalOpen?.()) {
                return;
            }

            if (document.getElementById('omnibox-overlay')) {
                return;
            }

            // Action popovers manage their own keyboard — never let the grid intercept arrows/Enter
            //
            // The multi-select pair and the date popover were missing here, and
            // Escape is where that showed: they close themselves, but this
            // handler ran too and, finding a live selection, cleared it. Closing
            // the Tags popover threw away the rows you had picked to tag -- the
            // selection you opened it for. One Escape closes one thing.
            if (
                document.getElementById('tag-popover')
                || document.getElementById('move-popover')
                || document.getElementById('delete-popover')
                || document.getElementById('reminder-menu')
                || document.getElementById('related-menu')
                || document.getElementById('date-popover')
                || document.getElementById('multi-select-tags-popover')
                || document.getElementById('multi-select-check-popover')
                || document.getElementById('multi-select-feed-watch-popover')
                || document.getElementById('bookmark-context-menu')
                || document.getElementById('bookmark-check-mode-menu')
                /*
                 * Every menu _openMenu builds, by the class it stamps on all of
                 * them rather than by id.
                 *
                 * The ids above cover the popovers written one at a time; the
                 * shared builder gives its menus an id of their own and
                 * `bookmark-context-menu` only as a class, so the widget row's
                 * menu and a category's menu both fell straight through. With
                 * the cursor already cleared, Escape reached _escapeFallback(),
                 * which opens the search overlay a tick later — the menu closed
                 * itself correctly and then search took the focus anyway.
                 */
                || document.querySelector('.bookmark-context-menu')
                // The news popover traps Tab itself; the grid moving its cursor
                // under it scrolled the page, and a scroll closes the popover.
                || document.querySelector('.feed-news-pop')
            ) {
                return;
            }

            // A category's sort controls handle their own keys.
            //
            // The ⋯ button says `aria-haspopup="menu"`, which promises ArrowDown
            // opens it, and it has a listener that does exactly that — but a bare
            // arrow starts grid navigation from anywhere, and this handler runs
            // first, in capture. So the key moved the cursor to the first
            // bookmark and took focus off the button with it, and the listener
            // never ran: the menu could only ever be opened by mouse.
            if (e.target?.closest?.('.category-sort-controls')) {
                return;
            }

            // A label row between the bookmarks takes its own keys (F2, Delete,
            // Alt+↑/↓); the grid's Alt+arrow would move a bookmark instead.
            if (e.target?.closest?.('.category-divider')) {
                return;
            }

            if (typeof this.dashboard.isModalOpen === 'function' && this.dashboard.isModalOpen()) {
                return;
            }

            // Don't handle if search is active
            if (this.dashboard.searchComponent && this.dashboard.searchComponent.isActive()) {
                return;
            }

            // Ctrl/Cmd+Z — undo the last pin or move while its Undo notice is up.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyZ') {
                const d = this.dashboard;
                const host = document.querySelector('#app-notification.show.has-action');
                const text = host?.querySelector('.app-notification-text')?.textContent;
                if (host && d._keyUndoMessage && text === d._keyUndoMessage) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    d._keyUndoMessage = null;
                    this._undoHint = false;
                    host.querySelector('.app-notification-action')?.click();
                    return;
                }
            }

            // Ctrl/Cmd+C — copy URL of selected bookmark
            if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyC' && this.currentIndex >= 0) {
                e.preventDefault();
                e.stopImmediatePropagation();
                // Several rows ticked and the cursor on one of them: all their links.
                if (this._bulkSelection()) {
                    this.dashboard.multiSelect.copySelectedLinks();
                    return;
                }
                this.copyUrlForCurrent();
                return;
            }

            // Ctrl/Cmd+Enter with several rows ticked: open every one of them.
            // The browser would open only the link under the cursor.
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 'Enter'
                && this._bulkSelection()) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (!e.repeat) this.dashboard.multiSelect.openSelected();
                return;
            }

            // The row's own actions are plain letters (e m t p c r v s q d), as in
            // the Inbox: with the cursor on a bookmark they act on it, with none
            // they belong to the search line, and in a text field they are
            // characters (text fields are filtered out at the top of this handler).
            // Shift never runs a row action; see _runRowLetter for the rest.
            if (this._runRowLetter(e)) {
                return;
            }

            // Shift+T with no row in hand: the tag view of every bookmark,
            // where the ones without tags are one click away. A row in hand
            // took the key above, for its Tags popover.
            if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyT'
                && this.dashboard.isBookmarksView?.() && this.dashboard.tagView?.openAllTags) {
                e.preventDefault();
                e.stopImmediatePropagation();
                e.stopPropagation();
                window.nextdashRecordKey?.('Shift + T');
                void this.dashboard.tagView.openAllTags({ returnPageId: this.dashboard.currentPageId });
                return;
            }

            // Shift+V — the release notes: What's new, the same window as :whatsnew.
            // V for version. Free since the old row key went in v1.27.0.
            if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyV'
                && window.openWhatsNewModal) {
                e.preventDefault();
                e.stopImmediatePropagation();
                e.stopPropagation();
                if (!e.repeat) {
                    window.nextdashRecordKey?.('Shift + V');
                    void window.openWhatsNewModal({ force: true });
                }
                return;
            }

            // Shift+W — set the width of the block the cursor is in, category or
            // widget. Outside the Shift block above because that one acts on a
            // bookmark row, and a block needs no row selected.
            if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyW') {
                // The width of a block is the plain W on its title now. Shift+W
                // is only W for Watch, the news of the feeds you watch (it was
                // Shift+N). Nothing watched leaves the key alone.
                if (window.FeedWatchNews && this._anyFeedWatched()) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    e.stopPropagation();
                    if (!e.repeat) {
                        void window.FeedWatchNews.open({ source: 'button' });
                    }
                    return;
                }
                // Nothing watched yet: say what the key is for, and where to read more.
                if (window.FeedWatchNews && !this._anyFeedWatched()) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.repeat) this._noFeedsWatchedNotice();
                    return;
                }
            }

            // Alt+←/→ on a category header — reorder the category itself.
            //
            // Shift+Home already steps from a row up to its header, where F2,
            // Delete, Shift+W and Shift+F10 act on the category; there was no key
            // to move one. Reordering meant dragging the small // prefix or going
            // to config. Alt+arrow already means "move the thing under the
            // cursor" for a bookmark, so the same chord on a header is the same
            // idea one level up — left and right rather than up and down,
            // because categories sit beside each other in the grid.
            if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey
                && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                if (this.moveFocusedCategory(e.key === 'ArrowLeft' ? -1 : 1)) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    e.stopPropagation();
                    return;
                }
            }

            // Shift+Alt+← / Shift+Alt+→ on a block title — move the block to the
            // page before or after this one. One level up from Alt+arrow, which
            // moves it on this page; on a bookmark row the same chord files the
            // row into the next category (below), so it only acts here when a
            // title has focus.
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey
                && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                // A held chord would send the block on page after page.
                if (e.repeat && document.activeElement?.closest?.('.category-title')) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    return;
                }
                if (this.moveFocusedBlockToPage(e.key === 'ArrowLeft' ? -1 : 1)) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    e.stopPropagation();
                    return;
                }
            }

            // Shift+Alt+← / Shift+Alt+→ — move the focused bookmark into the
            // category beside it. Alt alone moves the category itself and the
            // plain arrows move the cursor, so the third gesture is the third
            // modifier. Without it, re-filing a row from the keyboard meant
            // Shift+M and a popover — fine once, tedious for the twenty rows a
            // tidy-up actually touches.
            if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey
                && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                if (this.moveCurrentBookmarkToAdjacentCategory(e.key === 'ArrowLeft' ? -1 : 1)) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    e.stopPropagation();
                    return;
                }
            }

            // Alt+↑ / Alt+↓ — move the focused bookmark. Alt keeps it clear of
            // the plain arrows, which move the cursor.
            if (e.altKey && !e.ctrlKey && !e.metaKey
                && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                e.preventDefault();
                e.stopImmediatePropagation();
                e.stopPropagation();
                this.moveCurrentBookmark(e.key === 'ArrowUp' ? -1 : 1);
                return;
            }

            // Shift+F — filter the page you are on. Search (>) is an overlay over
            // everything; this narrows the grid in place and keeps the
            // categories around what is left, which is what a tidy-up needs.
            if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyF') {
                e.preventDefault();
                e.stopImmediatePropagation();
                e.stopPropagation();
                this.dashboard?.gridFilter?.toggle?.();
                return;
            }

            // WAI-ARIA grid: Ctrl/Cmd+Home / Ctrl/Cmd+End — first / last bookmark
            if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'Home' || e.key === 'End')) {
                if (this.navigableElements.length === 0) {
                    return;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.key === 'Home') {
                    this.navigateCtrlHome();
                } else {
                    this.navigateCtrlEnd();
                }
                return;
            }

            // Ctrl/Cmd+A — select every visible bookmark. Handled here rather
            // than in handleKeyPress, which the modifier guard below never
            // reaches. Only while the grid has the cursor, so it keeps its
            // browser meaning everywhere else.
            if (
                (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
                && (e.key === 'a' || e.key === 'A')
                && this._gridNavActive()
                && this.dashboard?.multiSelect
            ) {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.dashboard.multiSelect.selectAllVisible();
                return;
            }

            /*
             * Ctrl/Cmd+Enter on a widget row that stands for an address.
             *
             * Above the modifier guard for the same reason Ctrl/Cmd+A is: the
             * guard below sends every chord to the browser, which is right for a
             * bookmark row -- its Enter target is a link, so the browser opens
             * the new tab itself. A widget row is a button, and nothing would
             * happen at all.
             */
            if (
                (e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'Enter')
                && this._gridNavActive()
            ) {
                const href = this.navigableElements[this.currentIndex]?.dataset?.widgetHref;
                // Through the menu's own opener, so the address is checked in
                // one place rather than twice with room to differ.
                if (href && this.dashboard?.categoryMenu?.openWidgetHref) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    this.dashboard.categoryMenu.openWidgetHref(href);
                    return;
                }
            }

            // Don't handle if modifier keys are pressed (except Shift)
            if (e.ctrlKey || e.altKey || e.metaKey) {
                return;
            }

            // '[' — the old preview key, kept working but undocumented now that
            // plain v does it. Brackets mean "previous / next sub-tab" in
            // config, and one pair of keys should not mean two things.
            if (e.key === '[' && this.currentIndex >= 0) {
                e.preventDefault();
                e.stopImmediatePropagation();
                this.togglePreviewCardForCurrent();
                return;
            }

            // A tab of a Tabs widget answers its own arrows, Home and End.
            if (e.target?.closest?.('[role="tab"].dashboard-stack-tab')
                && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;

            this.handleKeyPress(e);
        };
        document.addEventListener('keydown', this._keydownHandler, true);

        // Update navigable elements when dashboard changes
        this.observer = new MutationObserver(() => {
            this.scheduleUpdate();
        });

        const dashboardLayout = document.getElementById('dashboard-layout');
        if (dashboardLayout) {
            this.observer.observe(dashboardLayout, {
                childList: true,
                subtree: true
            });

            this._focusInLayout = dashboardLayout;
            this._focusInHandler = (e) => {
                /*
                 * Focus landing on a stop moves the cursor to it.
                 *
                 * A bookmark row delegates focus to its link, so that is what
                 * arrives here and the row above it is the stop. A widget's
                 * button is the stop itself -- and until it was one, tabbing
                 * into a widget left the cursor behind on a bookmark, so the
                 * next Enter acted somewhere else entirely.
                 *
                 * The icon is a second link to the same address, hidden from
                 * assistive tech; a mouse press on it hands focus to the name,
                 * which then arrives here as any other focus would. Not while
                 * the button is still down: moving focus then cancels the drag
                 * the press may be starting. A press that becomes a drag ends
                 * in pointercancel, and the row is redrawn after the drop.
                 */
                const icon = e.target.closest?.('a.bookmark-icon-slot');
                if (icon) {
                    const toName = () => icon.closest('.bookmark-link')
                        ?.querySelector('a.bookmark-open')?.focus({ preventScroll: true });
                    if (icon !== this._iconPressed) {
                        toName();
                        return;
                    }
                    this._iconPressed = null;
                    const done = (ev) => {
                        document.removeEventListener('pointerup', done, true);
                        document.removeEventListener('pointercancel', done, true);
                        if (ev.type === 'pointerup' && document.activeElement === icon) toName();
                    };
                    document.addEventListener('pointerup', done, true);
                    document.addEventListener('pointercancel', done, true);
                    return;
                }
                const link = e.target.closest?.('a.bookmark-open');
                const widgetButton = this._isWidgetElement(e.target)
                    ? e.target.closest('button')
                    : null;
                const row = link ? link.closest('.bookmark-link') : widgetButton;
                if (!row) {
                    return;
                }
                this.updateNavigableElements();
                const idx = this.navigableElements.indexOf(row);
                if (idx >= 0 && idx !== this.currentIndex) {
                    this.currentIndex = idx;
                    // Focus moved here by pointer or script, not by an arrow key.
                    this._selectionFromKeyboard = false;
                    this.highlightCurrentElement({ focus: false });
                }
            };
            dashboardLayout.addEventListener('focusin', this._focusInHandler);
            // The press that focuses an icon comes just before its focusin.
            this._iconPressHandler = (e) => {
                this._iconPressed = e.target.closest?.('a.bookmark-icon-slot') || null;
            };
            dashboardLayout.addEventListener('pointerdown', this._iconPressHandler, true);

            this._pointerOverLayout = dashboardLayout;
            this._pointerOverHandler = (e) => {
                if (e.pointerType && e.pointerType !== 'mouse') {
                    return;
                }
                const overRow = e.target.closest?.('.bookmark-link:not(.bookmark-inline-editing)');
                if (!overRow) {
                    return;
                }
                // Hovering the selected row is not a reason to soften it.
                if (overRow.classList.contains('keyboard-selected')) {
                    return;
                }
                this.dimKbdSelection();
            };
            dashboardLayout.addEventListener('pointerover', this._pointerOverHandler, true);
        }
    }

    dimKbdSelection() {
        if (this._kbdSelectionDimmed || this.currentIndex < 0) {
            return;
        }
        this._kbdSelectionDimmed = true;
        document.body.classList.add('bookmark-kbd-selection-dimmed');
    }

    restoreKbdSelection() {
        if (!this._kbdSelectionDimmed) {
            return;
        }
        this._kbdSelectionDimmed = false;
        document.body.classList.remove('bookmark-kbd-selection-dimmed');
    }


    _gridNavActive() {
        return this.currentIndex >= 0;
    }

    /**
     * Whether the cursor is on a bookmark, rather than somewhere else on the grid.
     *
     * The row keys -- edit, delete, tick, the popovers -- all read the selected
     * element as a bookmark: its url, its id, its category. Now that the cursor
     * also stops inside widgets, one gate answers for all of them rather than
     * each key learning the difference separately, and the key falls through to
     * whoever else wants it instead of acting on a row that is not there.
     */
    /**
     * The row's own actions, one plain letter each. The Inbox works this way
     * already: with the cursor on a row the letters act on it. Shift is never a
     * row action, so every Shift letter can be a global key.
     */
    static ROW_LETTERS = new Set(['e', 'm', 't', 'f', 'p', 'c', 'r', 'v', 's', 'q', 'd', 'w', 'z', 'l', 'o', 'b']);

    /** Without any key or click for this long, the row cursor leaves the grid (what Esc does). */
    static ROW_CURSOR_IDLE_MS = 10000;

    /** The letters of a focused block title; each is the id of the menu entry it runs. */
    static TITLE_LETTERS = {
        category: { a: 'add-bookmark', t: 'find-tags', v: 'view', i: 'icon', w: 'spread' },
        widget: { r: 'refresh', d: 'duplicate', s: 'settings', w: 'width' },
    };
    static TITLE_LETTER_SET = new Set(['a', 't', 'v', 'i', 'w', 'r', 'd', 's']);

    /** What a Shift letter does now, for the one-time line that names the plain letter. */
    static SHIFT_ON_ROW_NOTES = {
        E: 'Shift+E turns edit mode on or off',
        T: 'Shift+T opens the tags of every bookmark',
        P: 'Shift+P opens the Pages panel',
        C: 'Shift+C opens Containers',
    };

    /**
     * Which row letter this key is, or null. Matched on the character typed, so
     * it is the printed letter on any layout; a letter outside Latin (Cyrillic
     * and the like) is read off the physical key, the way Shift+M always was.
     */
    _rowLetterFor(e, letters = KeyboardNavigation.ROW_LETTERS) {
        const key = e.key;
        if (typeof key !== 'string' || key.length !== 1 || !/^\p{L}$/u.test(key)) {
            return null;
        }
        const lower = key.toLowerCase();
        if (letters.has(lower)) {
            return lower;
        }
        if (!/^[a-z]$/i.test(key) && typeof e.code === 'string' && e.code.startsWith('Key')) {
            const physical = e.code.slice(3).toLowerCase();
            return letters.has(physical) ? physical : null;
        }
        return null;
    }

    /**
     * Plain letters on a focused block title (category or widget): the same
     * letters the title's menu shows. Only while DOM focus is on the title
     * itself, never in its rename field; the row cursor stays where it is, so
     * the row letters resume as soon as focus returns to the row.
     */
    _runTitleLetter(e) {
        // Focus on the title or on anything inside it (the // handle, a sort button).
        const title = document.activeElement?.closest?.('.category-title');
        if (!title || title.classList.contains('category-title--renaming')) {
            return false;
        }
        if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) {
            return false;
        }
        const letter = this._rowLetterFor(e, KeyboardNavigation.TITLE_LETTER_SET);
        if (!letter) return false;
        const block = this.blockOfRow(title);
        if (!block || !this.dashboard.categoryMenu?.runTitleLetter) return false;
        // The title owns these letters while it has focus, offered or not: a
        // smart collection has no tags to find, and its t must not fall through
        // to the tag popover of the row the cursor is parked on.
        e.preventDefault();
        e.stopImmediatePropagation();
        e.stopPropagation();
        if (e.repeat) return true;
        if (this.dashboard.categoryMenu.runTitleLetter(letter, title, block)) {
            window.nextdashRecordKey?.(letter.toUpperCase());
        }
        return true;
    }

    /**
     * Restart the idle clock of the row cursor. Called on every key the grid
     * sees and on every cursor move; a plain setTimeout, no polling.
     */
    _touchCursor() {
        clearTimeout(this._cursorIdleTimer);
        this._cursorIdleTimer = null;
        if (this.currentIndex < 0) return;
        this._cursorIdleTimer = setTimeout(() => this._lapseCursor(), KeyboardNavigation.ROW_CURSOR_IDLE_MS);
    }

    /** True while a popover, modal, menu or inline edit is open: the cursor is in use. */
    _cursorBusy() {
        return Boolean(
            this.dashboard?.isModalOpen?.()
            || this.dashboard?.isInlineEditActive?.()
            || document.querySelector('.modal-overlay.show, #tag-popover, #move-popover, #delete-popover, #date-popover, '
                + '#multi-select-tags-popover, #multi-select-check-popover, #multi-select-feed-watch-popover, #bookmark-context-menu, #reminder-menu, #related-menu, '
                + '#bookmark-check-mode-menu, .bookmark-context-menu, .feed-news-pop')
            || document.body.classList.contains('bookmark-inline-edit-active')
            || document.querySelector('.category-title--renaming')
            || document.activeElement?.closest?.('input, textarea, select, [contenteditable="true"]')
        );
    }

    /** The idle clock ran out: leave the grid as Esc does, unless the cursor is in use. */
    _lapseCursor() {
        this._cursorIdleTimer = null;
        if (this.currentIndex < 0) return;
        if (this._cursorBusy()) {
            this._touchCursor();
            return;
        }
        // The same two steps Escape takes: the cursor goes, and the row's link
        // lets go of DOM focus, or the row would stay the cursor by focus alone.
        this.clearSelection({ restoreFocus: false });
        this._releaseGridFocus();
    }

    /** What the strip suggests for the bookmark under the cursor (see ModeStripSuggest). */
    _rowSuggestions() {
        const row = this.navigableElements[this.currentIndex];
        const bookmark = this.getSelectedBookmark?.();
        if (!row || !bookmark || !window.ModeStripSuggest) return null;
        // A new row is a new combination to look at; the same row stays as it is.
        if (row !== this._stripRow) {
            this._stripRow = row;
            this._stripSeed = (this._stripSeed || 0) + 1;
        }
        const tags = String(row.getAttribute('data-bookmark-tags') || '').split(',').map((s) => s.trim()).filter(Boolean);
        return window.ModeStripSuggest.suggest({
            tags,
            pinned: Boolean(bookmark.pinned),
            offline: row.classList.contains('status-offline'),
            video: Boolean(window.VideoLinks?.isVideoLink?.(bookmark.url)),
            unfiled: !String(bookmark.category || '').trim(),
            undo: this._undoHint === true,
        }, this._stripSeed || 0);
    }

    /** A pin or move just happened: say Ctrl/Cmd+Z undoes it, for as long as its notice shows. */
    _noteUndoable() {
        this._undoHint = true;
        clearTimeout(this._undoHintTimer);
        this._undoHintTimer = setTimeout(() => {
            this._undoHint = false;
            this._syncModeStrip();
        }, 8000);
        this._syncModeStrip();
    }

    /**
     * Tell the mode strip and the row label what the keys do right now.
     * Edit mode wins over ticked rows, which win over a bare cursor; with the
     * cursor off a bookmark row neither shows.
     */
    _syncModeStrip() {
        // The Bookmarks view has its own cursor and tells the strip itself
        // (DashboardConfig.syncBookmarkModeStrip); the grid must not clear it.
        if (['library', 'inbox', 'docker', 'tags', 'config', 'glances'].includes(this.dashboard?.activeView)) return;
        const edit = document.body?.getAttribute('data-edit-mode') === 'on';
        const count = this.dashboard?.multiSelect?.count?.() || 0;
        const onRow = this._cursorOnBookmarkRow();
        let state = null;
        let detail = null;
        if (edit) state = 'edit';
        else if (count > 0) { state = 'multi'; detail = { count }; }
        else if (onRow) {
            state = 'cursor';
            detail = { suggestions: this._rowSuggestions() };
        }
        window.ModeStrip?.set?.(state, detail);
    }

    /**
     * True when more than one row is ticked and the cursor is on the grid:
     * then the keys mean "the selection", not "this row". With one row ticked
     * they stay row keys.
     */
    _bulkSelection() {
        const multi = this.dashboard?.multiSelect;
        // Any two or more ticked rows, wherever the cursor stands: after x x x it
        // is on the next, unticked row, and the strip says "3 selected".
        return Boolean(multi) && multi.count() >= 2 && this._gridNavActive();
    }

    /**
     * Run a row action from its letter. True when the key was handled.
     *
     * Only with a bookmark under the cursor: with none the letter belongs to the
     * search line, and a widget stop never resolves to a bookmark, so it falls
     * through too. A held key is swallowed without acting, so a repeat cannot
     * pin and unpin in a burst.
     */
    _runRowLetter(e) {
        if (e.ctrlKey || e.altKey || e.metaKey) {
            return false;
        }
        // The second key of g p: the jump to the first pinned row, not the pin
        // of the row in hand.
        if (this._gPressed && !e.shiftKey && (e.key === 'p' || e.key === 'P')) {
            return false;
        }
        const inHand = () => Boolean(this._resolveActionPopoverRow() && this.getSelectedBookmark());
        if (!e.shiftKey && this._runTitleLetter(e)) {
            return true;
        }
        if (e.shiftKey) {
            this._noteShiftOnRow(e, inHand);
            return false;
        }
        const letter = this._rowLetterFor(e);
        // On a block's title the cursor is still parked on a row, but the reader
        // has left it: the row's other letters wait until focus is back there.
        if (letter && this.currentIndex >= 0 && document.activeElement?.closest?.('.category-title')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            return true;
        }
        // On a widget's row the row letters belong to no one: the cursor is on
        // the grid, so they are not a search either. Swallowed, the cursor stays.
        if (letter && this.currentIndex >= 0 && this._isWidgetElement(this.navigableElements[this.currentIndex])) {
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            return true;
        }
        if (!letter || !inHand()) {
            return false;
        }
        const swallow = () => {
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
        };
        if (e.repeat) {
            swallow();
            return true;
        }
        // Several rows ticked and the cursor on one of them: m and d are the
        // bulk move and delete, the other letters have no bulk form.
        if (this._bulkSelection()) {
            swallow();
            const multi = this.dashboard.multiSelect;
            if (letter === 'm') {
                multi.openMovePopover(this.navigableElements[this.currentIndex]);
            } else if (letter === 'd') {
                void multi.deleteSelected();
            } else {
                const tr = this.dashboard?.language?.t?.bind(this.dashboard.language);
                this.dashboard.showNotification?.(
                    (tr?.('dashboard.noBulkAction') || 'No bulk action for {key}. m moves and d deletes the {count} selected; Esc clears.')
                        .replace('{key}', letter.toUpperCase()).replace('{count}', String(multi.count())),
                    'info',
                );
            }
            return true;
        }
        // Inline edit declines when the row cannot be edited in place: then the
        // key is not ours.
        if (letter === 'e' && !this.dashboard?.tryOpenInlineBookmarkEdit?.()) {
            return false;
        }
        swallow();
        window.nextdashRecordKey?.(letter.toUpperCase());
        window.ModeStripSuggest?.recordUse?.(letter);
        switch (letter) {
            case 'm': this.openMovePopoverForCurrent(); break;
            case 'd': this.openDeletePopoverForCurrent(); break;
            case 't': this.openTagPopoverForCurrent(); break;
            // The row's tag as a filter: what plain t used to do. t is the tags
            // popover now, like the Inbox; the popover also offers each tag as a
            // filter.
            case 'f': this.filterByCurrentTag(); break;
            case 'c': this.openCheckModePopoverForCurrent(); break;
            case 'p': this.togglePinForCurrent(); break;
            case 'r': this.revealCurrentInHealth(); break;
            case 'v': this.togglePreviewCardForCurrent(); break;
            // The Service overview: health, container, timeline and logs of this bookmark in one popover.
            case 'l': void this.dashboard.service?.openForSelection({ bookmark: this.getSelectedBookmark() }); break;
            case 's': this.shareCurrent(); break;
            case 'q': this.qrCurrent(); break;
            // Remind me of this link: the Inbox's Z (snooze), for a bookmark.
            case 'z': this.openReminderMenuForCurrent(); break;
            // Related links of this bookmark: the context menu's entry, as a key.
            // Not k: j and k move the cursor down and up.
            case 'o': this.openRelatedMenuForCurrent(); break;
            // A label row above this bookmark, where its category is in manual order.
            case 'b': this.addLabelAboveForCurrent(); break;
            // Watch the feed of this bookmark .
            case 'w': void window.FeedWatchPicker?.open({ bookmark: this.getSelectedBookmark() }); break;
            default: break;
        }
        return true;
    }

    /**
     * A Shift letter pressed with a row under the cursor: the old row key. It
     * does its global job (or nothing), and says once which plain letter acts on
     * the bookmark. Shift+L and Shift+J, the old share and QR keys, still work.
     */
    _noteShiftOnRow(e, inHand) {
        if (typeof e.code !== 'string' || !e.code.startsWith('Key')) {
            return;
        }
        const L = e.code.slice(3);
        if (L !== 'L' && L !== 'J' && L !== 'M' && L !== 'Q' && L !== 'R' && !KeyboardNavigation.SHIFT_ON_ROW_NOTES[L]) {
            return;
        }
        if (!inHand()) {
            return;
        }
        if (L === 'Q') {
            // Put this bookmark in Quick launch, or take it out. With no bookmark in
            // hand Shift+Q opens the panel itself (quick-launch.js).
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            if (!e.repeat) window.QuickLaunch?.toggleBookmark?.(this.getSelectedBookmark());
            return;
        }
        if (L === 'R') {
            // Feature this bookmark at the top of its category, or stop. Only a
            // bookmark of this page has a category card; with none in hand Shift+R
            // does nothing (it used to, and said so).
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            const bookmark = this.getSelectedBookmark();
            const onPage = bookmark && (this.dashboard?.bookmarks || []).includes(bookmark);
            if (!e.repeat && onPage) {
                window.nextdashRecordKey?.('Shift + R');
                void window.DashboardFeatured?.write(bookmark, !bookmark.featured, this.dashboard?.currentPageId);
            }
            return;
        }
        if (L === 'M') {
            // The old move key. Edit mode's Shift+M alias is for no row; with a
            // bookmark in hand it must not switch the mode on: say what to press.
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            if (!e.repeat) {
                window.ShiftKeyAliases?.rowNotice('Shift+M', 'Shift+M does nothing now. For this bookmark press M.');
            }
            return;
        }
        if (L === 'L' || L === 'J') {
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            if (e.repeat) {
                return;
            }
            window.ShiftKeyAliases?.rowNotice(`Shift+${L}`, `Shift+${L} is now ${L === 'L' ? 'S' : 'Q'}`);
            if (L === 'L') this.shareCurrent(); else this.qrCurrent();
            return;
        }
        window.ShiftKeyAliases?.rowNotice(
            `Shift+${L}`,
            `${KeyboardNavigation.SHIFT_ON_ROW_NOTES[L]}. For this bookmark press ${L}.`);
    }

    _cursorOnBookmarkRow() {
        if (!this._gridNavActive()) {
            return false;
        }
        const current = this.navigableElements[this.currentIndex];
        return !!current?.classList?.contains('bookmark-link');
    }

    /**
     * Whether a bare letter may act on the grid rather than be typed.
     *
     * The dashboard has a search line that is always listening, so on this view
     * every letter is a character someone might be typing. The rule that keeps
     * the two apart is the cursor: a letter acts on the grid once a row is
     * selected, and types before that. Arrows, Home/End and Tab are the way in,
     * because none of them is a character.
     *
     * x, ; and Delete already worked this way. g, c, j and k did not, which is
     * why a search for "github" arrived as "ithub" and j moved the cursor and
     * then typed over its own selection.
     */
    _letterMayActOnGrid(key) {
        // Only letters are in question. The arrows share a case block with j and
        // k, and they are how the cursor gets into the grid in the first place —
        // gating them on the cursor already being there locks the grid shut.
        if (typeof key !== 'string' || key.length !== 1 || !/[a-z]/i.test(key)) {
            return true;
        }
        return this._gridNavActive();
    }

    _scrollBehavior() {
        return document.body?.classList.contains('no-animations') ? 'instant' : 'smooth';
    }

    _isNavigableRow(row) {
        if (!row || row.classList.contains('bookmark-inline-editing')) {
            return false;
        }
        if (row.classList.contains('recent-bookmark-link') || row.classList.contains('launcher-dim') || row.classList.contains('find-hidden')
            || row.classList.contains('grid-filter-hidden')) {
            return false;
        }
        // Rows past the category item limit are display:none; selecting one would
        // move the highlight somewhere invisible. The "+ N more" button that reveals
        // them is navigable instead (see updateNavigableElements).
        if (row.classList.contains('is-overflow-hidden')) {
            return false;
        }
        const category = row.closest('.category');
        // A collapsed category the page filter opened for its hits counts as open.
        if (category && category.getAttribute('data-collapsed') === 'true' && !category.classList.contains('grid-filter-open')) {
            return false;
        }
        return true;
    }

    /** The "+ N more" / "show less" toggle, navigable unless its category is collapsed. */
    _isNavigableShowMore(btn) {
        if (!btn) return false;
        const category = btn.closest('.category');
        if (category && category.getAttribute('data-collapsed') === 'true') {
            return false;
        }
        return true;
    }

    _isShowMoreElement(el) {
        return !!el && el.classList?.contains('category-show-more');
    }

    /** A stop inside a widget rather than a bookmark row. */
    _isWidgetElement(el) {
        return !!el?.closest?.('.dashboard-widget .dashboard-widget-body');
    }

    /**
     * Whether a widget's row or figure is worth stopping on.
     *
     * Only the ones that do something: a widget builds a <button> where there is
     * an action behind the row and a <div> where the row is a readout, so the
     * element itself says which it is. Parking the cursor on a line that answers
     * to nothing is a stop the reader has to press through twice.
     *
     * A folded widget offers nothing, the same rule a folded category follows.
     */
    _isNavigableWidgetElement(el) {
        if (!el || el.tagName !== 'BUTTON' || el.disabled) {
            return false;
        }
        const block = el.closest('.category');
        if (block && block.getAttribute('data-collapsed') === 'true') {
            return false;
        }
        // A row only a wide tile shows (dashboard-widget-wide-only) is in the
        // DOM of a narrow one too, drawn as nothing. It took a place in the
        // walk: ↓ put the cursor on a row nobody could see, and ↑ on the top
        // row found it "above".
        return el.getClientRects().length > 0;
    }

    /**
     * The cursor's place inside a widget, as something a redraw cannot destroy.
     *
     * A widget's rows are rebuilt from scratch whenever its data arrives, so the
     * element the cursor is on stops existing. What survives is which widget it
     * was and how far down that widget's own buttons the cursor had walked --
     * enough to land on the same row, or on the last one when the tile came back
     * shorter.
     *
     * Returns null when the cursor is not in a widget, which is the common case.
     */
    captureWidgetCursor() {
        if (!this._gridNavActive()) {
            return null;
        }
        const current = this.navigableElements[this.currentIndex];
        if (!this._isWidgetElement(current)) {
            return null;
        }
        const block = current.closest('.dashboard-widget');
        const body = block?.querySelector('.dashboard-widget-body');
        if (!block || !body) {
            return null;
        }
        const buttons = [...body.querySelectorAll('button')];
        return {
            widgetId: block.dataset.widgetId || '',
            at: Math.max(0, buttons.indexOf(current)),
            focused: document.activeElement === current,
        };
    }

    /** Put the cursor back where captureWidgetCursor found it. */
    restoreWidgetCursor(cursor) {
        if (!cursor?.widgetId) {
            return false;
        }
        const block = document.querySelector(
            `.dashboard-widget[data-widget-id="${CSS.escape(String(cursor.widgetId))}"]`,
        );
        const buttons = [...(block?.querySelectorAll('.dashboard-widget-body button') || [])];
        if (!buttons.length) {
            return false;
        }
        // Focus the reader gave to something else while the tile was loading is
        // theirs; the cursor follows it when that is in this tile.
        const active = document.activeElement;
        const free = !active || active === document.body;
        const target = buttons.includes(active) ? active : buttons[Math.min(cursor.at, buttons.length - 1)];
        this.updateNavigableElements();
        const index = this.navigableElements.indexOf(target);
        if (index < 0) {
            return false;
        }
        this.currentIndex = index;
        // Focus only where it had focus: a refresh landing while the reader is
        // typing elsewhere must not pull the caret into the grid.
        this.highlightCurrentElement({ focus: cursor.focused === true && free });
        return true;
    }

    /**
     * What actually takes focus for a stop.
     *
     * A bookmark row delegates to the link inside it; a show-more toggle and
     * anything in a widget are the focusable element themselves. Written once
     * because three places need the same answer and two of them used to assume
     * the bookmark case and silently skip everything else -- which left a widget
     * row selected but never focused, so the tab stop stayed on a bookmark.
     */
    _focusTargetFor(el) {
        if (!el) {
            return null;
        }
        if (this._isShowMoreElement(el) || this._isWidgetElement(el)) {
            return el;
        }
        return el.querySelector?.('a.bookmark-open') || null;
    }

    /**
     * Set the width of the block the cursor is in — a category or a widget.
     *
     * A widget block carries data-category-id too, because the grid and
     * DragReorder know it as a category, so the resolver finds it either way.
     * It is not one, though: its width is a number in its own config rather
     * than the spread flag, and asking categoryFromEl about it would invent a
     * category from a widget id and then spread nothing.
     *
     * Returns false when there was nothing to act on, so the caller can leave
     * the key to whoever else wants it rather than swallowing it — the same
     * rule the Shift+letter block follows.
     */
    toggleFocusedBlockWidth() {
        const span = window.DashboardCategorySpan;
        const d = this.dashboard;
        const blockEl = span?.resolveFocusedCategoryEl(d, { fallbackToFirst: false });
        if (!blockEl || !d.categoryMenu) {
            return false;
        }
        const collectionId = blockEl.getAttribute('data-smart-collection') === 'true'
            ? String(blockEl.getAttribute('data-category-id') || '') : '';
        if (collectionId) {
            // Two columns or one, like a widget, and the same for every page.
            const rc = d.renderCore;
            const wide = rc?.blockWidth?.(collectionId) === 2;
            if (!wide && Number(rc?.getEffectiveColumnsPerRow?.()) < 2) return false;
            void rc?.setBlockWidth?.(collectionId, wide ? 1 : 2).then((ok) => {
                if (ok) rc.redrawKeepingPlace(collectionId);
            });
            return true;
        }
        const widgetId = blockEl.getAttribute('data-widget-id');
        if (widgetId) {
            const widget = (d.widgets || []).find((w) => String(w?.id) === String(widgetId));
            if (!widget) return false;
            void d.categoryMenu.toggleWidgetWidth(widget);
            return true;
        }
        const categoryEl = blockEl;
        const category = span.categoryFromEl(d, categoryEl);
        const name = categoryEl.querySelector('.category-title-name')?.textContent?.trim() || '';
        const on = d.categoryMenu.toggleSpread(category);
        this._announceCategorySpread(name, on === true);
        return true;
    }

    /**
     * Put DOM focus on the header of the category the cursor is in.
     *
     * The row selection stays where it is: Escape or an arrow key brings you
     * straight back to it, so this is a step sideways rather than a jump.
     */
    focusCategoryHeader() {
        const span = window.DashboardCategorySpan;
        const categoryEl = span?.resolveFocusedCategoryEl(this.dashboard, { fallbackToFirst: false });
        const title = categoryEl?.querySelector('.category-title');
        if (!title || typeof title.focus !== 'function') {
            return false;
        }
        title.scrollIntoView({ block: 'nearest', behavior: this._scrollBehavior() });
        title.focus({ preventScroll: true });
        return true;
    }

    /**
     * Move the category or widget whose header has focus one place left or right.
     *
     * Only acts when a header actually has focus — otherwise Alt+arrow keeps
     * whatever meaning it has elsewhere, and a stray chord on the grid does not
     * silently reorder the page. Collections move too: their place is stored
     * per page like any block's.
     *
     * Goes through commitBlockMove, the one place a drop ends too, so the
     * order, the slide and the Undo notice are the same for both routes.
     */
    moveFocusedCategory(direction) {
        const d = this.dashboard;
        const active = document.activeElement;
        const title = active?.closest?.('.category-title');
        const categoryEl = title?.closest?.('.category');
        if (!title || !categoryEl) return false;
        // Other and an unknown category have no place of their own to move.
        if (categoryEl.matches('[data-virtual-category="true"]')) return false;

        if (d?.settings?.lockLayout) return false;
        const id = String(categoryEl.getAttribute('data-widget-id') || categoryEl.getAttribute('data-category-id') || '');
        const rc = d?.renderCore;
        if (!id || !rc) return false;
        // The order the reader sees.
        const order = rc.blockOrderFromDom();
        const from = order.indexOf(id);
        const to = from + (direction < 0 ? -1 : 1);
        if (from < 0 || to < 0 || to >= order.length) return false;
        // Read before the move: the render that follows replaces the node.
        const onHandle = !!active.closest('.category-reorder-handle');
        void rc.commitBlockMove({ id, order: window.BlockMoveModel.insertAt(order, id, to), width: null });

        // The header element is rebuilt by the render, so focus follows the
        // block rather than the node that used to hold it -- back onto the //
        // when it started there, or the next Space folded the block instead
        // of picking it up.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const header = document.querySelector(`#dashboard-layout .category[data-category-id="${CSS.escape(id)}"] .category-title`);
            const target = (onHandle && header?.querySelector('.category-reorder-handle')) || header;
            target?.focus({ preventScroll: true });
        }));
        return true;
    }

    /**
     * Move the block whose title has focus to the page before or after this
     * one, through the same path as the header menu's Move to page ▸.
     *
     * Only with focus on a title, so the chord keeps its bookmark meaning on a
     * row. Answers true for a title even when the move cannot happen (Lock
     * layout, one page, a tag collection -- each says why), so the key does
     * not fall through and file a selected bookmark instead.
     */
    moveFocusedBlockToPage(direction) {
        const d = this.dashboard;
        const title = document.activeElement?.closest?.('.category-title');
        const blockEl = title?.closest?.('#dashboard-layout .category[data-category-id]');
        if (!title || !blockEl || blockEl.matches('[data-virtual-category="true"]')) return false;
        const id = String(blockEl.getAttribute('data-widget-id') || blockEl.getAttribute('data-category-id') || '');
        if (!id) return false;
        const move = window.DashboardBlockPageMove;
        const to = move?.adjacentPageId?.(d, direction);
        if (to == null && !id.startsWith('tag:') && !d?.settings?.lockLayout) {
            d.showNotification?.(d.formatDashboardLabel?.('blockMoveNoPages', {}, 'There is no other page to move it to.')
                || 'There is no other page to move it to.', 'info');
            return true;
        }
        void d.renderCore?.moveBlockToPage?.({ id, toPageId: to });
        return true;
    }

    _announceCategorySpread(name, on) {
        const live = this._ensureKbdLiveRegion();
        const label = this.dashboard?.formatDashboardLabel?.(
            on ? 'categorySpreadOn' : 'categorySpreadOff',
            {},
            on ? 'spread across columns' : 'one column',
        ) || '';
        live.textContent = name ? `${name}: ${label}` : label;
    }

    /**
     * Say something once, to whoever is listening rather than looking.
     *
     * The live region already exists for the cursor; this hands it to the rest
     * of the dashboard, so an action whose only feedback is a toast — closing a
     * widget, say — is not silent for a reader who never sees one.
     */
    announce(message) {
        const text = String(message || '').trim();
        if (!text) return;
        const live = this._ensureKbdLiveRegion();
        // Cleared first: the same sentence twice is not re-announced otherwise.
        live.textContent = '';
        requestAnimationFrame(() => { live.textContent = text; });
    }

    _ensureKbdLiveRegion() {
        if (this._kbdLiveRegion && document.body.contains(this._kbdLiveRegion)) {
            return this._kbdLiveRegion;
        }
        let live = document.getElementById('dashboard-kbd-selection-live');
        if (!live) {
            live = document.createElement('div');
            live.id = 'dashboard-kbd-selection-live';
            live.className = 'sr-only';
            live.setAttribute('aria-live', 'polite');
            live.setAttribute('aria-atomic', 'true');
            document.body.appendChild(live);
        }
        this._kbdLiveRegion = live;
        return live;
    }

    _announceKeyboardSelection(row) {
        if (!row) {
            return;
        }
        const name = (this._isShowMoreElement(row) || this._isWidgetElement(row))
            ? row.textContent?.trim().replace(/\s+/g, ' ')
            : (row.querySelector('.bookmark-text')?.textContent?.trim()
                || row.querySelector('a.bookmark-open')?.textContent?.trim()
                || row.getAttribute('data-bookmark-url')
                || '');
        if (!name) {
            return;
        }
        const live = this._ensureKbdLiveRegion();
        const t = this.dashboard?.language?.t?.bind(this.dashboard.language);
        const template = t ? t('dashboard.keyboardSelectionAnnounce') : null;
        const msg = template && template !== 'dashboard.keyboardSelectionAnnounce'
            ? template.replace('{name}', name)
            : `${name} selected`;
        live.textContent = '';
        requestAnimationFrame(() => {
            live.textContent = msg;
        });
    }

    _handleGridArrowKey() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return false;
        }
        if (this._gridNavActive()) {
            return true;
        }
        // No bookmark selected yet: first arrow key starts grid navigation.
        this.restoreKbdSelection();
        return true;
    }

    getGridElement() {
        if (this.dashboard && typeof this.dashboard.getBookmarkGridElement === 'function') {
            return this.dashboard.getBookmarkGridElement();
        }
        const root = document.getElementById('dashboard-layout');
        if (!root) {
            return null;
        }
        return root;
    }

    syncGridActiveDescendant() {
        const grid = this.getGridElement();
        if (!grid || grid.getAttribute('role') !== 'grid') {
            return;
        }
        if (this.currentIndex >= 0 && this.currentIndex < this.navigableElements.length) {
            const openLink = this.navigableElements[this.currentIndex].querySelector?.('a.bookmark-open');
            if (openLink?.id) {
                grid.setAttribute('aria-activedescendant', openLink.id);
                return;
            }
        }
        grid.removeAttribute('aria-activedescendant');
    }

    // Cleanup method to prevent memory leaks
    cleanup() {
        if (this._keydownHandler) {
            document.removeEventListener('keydown', this._keydownHandler, true);
            this._keydownHandler = null;
        }
        if (this._focusInLayout && this._focusInHandler) {
            this._focusInLayout.removeEventListener('focusin', this._focusInHandler);
            this._focusInLayout.removeEventListener('pointerdown', this._iconPressHandler, true);
        }
        if (this._pointerOverLayout && this._pointerOverHandler) {
            this._pointerOverLayout.removeEventListener('pointerover', this._pointerOverHandler, true);
        }
        this._focusInLayout = null;
        this._focusInHandler = null;
        this._pointerOverLayout = null;
        this._pointerOverHandler = null;
        this._kbdLiveRegion = null;
        this.restoreKbdSelection();
        if (this.observer) {
            this.observer.disconnect();
            this.observer = null;
        }
        if (this.updateTimeout) {
            clearTimeout(this.updateTimeout);
            this.updateTimeout = null;
        }
        this._clearGState();
    }

    scheduleUpdate() {
        // Debounce updates to avoid excessive recalculations
        if (this.updateTimeout) {
            clearTimeout(this.updateTimeout);
        }
        
        this.updateTimeout = setTimeout(() => {
            this.updateNavigableElements();
        }, 100);
    }

    /**
     * Bookmark rows of a category. Excludes the show-more toggle so Home/End keep
     * meaning "first/last bookmark" rather than landing on the trailing button.
     */
    getCategoryRows(categoryElement) {
        if (!categoryElement) {
            return [];
        }
        return this.navigableElements.filter((row) => categoryElement.contains(row)
            && !this._isShowMoreElement(row));
    }

    getCurrentCategoryElement() {
        if (this.currentIndex < 0 || this.currentIndex >= this.navigableElements.length) {
            return null;
        }
        return this.navigableElements[this.currentIndex].closest?.('.category[role="rowgroup"]') || null;
    }

    navigateCategoryHome() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return;
        }
        const category = this.getCurrentCategoryElement();
        const rows = category ? this.getCategoryRows(category) : [];
        const target = rows[0] || this.navigableElements[0];
        this.currentIndex = Math.max(0, this.navigableElements.indexOf(target));
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigateCategoryEnd() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return;
        }
        const category = this.getCurrentCategoryElement();
        const rows = category ? this.getCategoryRows(category) : [];
        const target = rows.length ? rows[rows.length - 1] : this.navigableElements[this.navigableElements.length - 1];
        this.currentIndex = Math.max(0, this.navigableElements.indexOf(target));
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigateCtrlHome() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return;
        }
        this.currentIndex = 0;
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigateCtrlEnd() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return;
        }
        this.currentIndex = this.navigableElements.length - 1;
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigatePageUp() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return;
        }
        if (this.currentIndex < 0) {
            this.currentIndex = 0;
            this.highlightCurrentElement({ keyboardNav: true });
            return;
        }
        const current = this.navigableElements[this.currentIndex];
        const rowTop = current.getBoundingClientRect().top;
        const page = Math.max(window.innerHeight * 0.85, 240);
        let targetIndex = 0;
        for (let i = this.currentIndex - 1; i >= 0; i -= 1) {
            targetIndex = i;
            const top = this.navigableElements[i].getBoundingClientRect().top;
            if (rowTop - top >= page) {
                break;
            }
        }
        this.currentIndex = targetIndex;
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigatePageDown() {
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            return;
        }
        if (this.currentIndex < 0) {
            this.currentIndex = this.navigableElements.length - 1;
            this.highlightCurrentElement({ keyboardNav: true });
            return;
        }
        const current = this.navigableElements[this.currentIndex];
        const rowBottom = current.getBoundingClientRect().bottom;
        const page = Math.max(window.innerHeight * 0.85, 240);
        let targetIndex = this.navigableElements.length - 1;
        for (let i = this.currentIndex + 1; i < this.navigableElements.length; i += 1) {
            targetIndex = i;
            const bottom = this.navigableElements[i].getBoundingClientRect().bottom;
            if (bottom - rowBottom >= page) {
                break;
            }
        }
        this.currentIndex = targetIndex;
        this.highlightCurrentElement({ keyboardNav: true });
    }

    syncRovingTabStops(options = {}) {
        const doFocus = options.focus !== false;
        this.navigableElements.forEach((row, i) => {
            const focusTarget = this._focusTargetFor(row);
            if (!focusTarget) {
                return;
            }
            focusTarget.tabIndex = this.currentIndex >= 0
                ? (i === this.currentIndex ? 0 : -1)
                : (i === 0 ? 0 : -1);
        });
        if (
            doFocus &&
            this.currentIndex >= 0 &&
            this.currentIndex < this.navigableElements.length
        ) {
            const current = this.navigableElements[this.currentIndex];
            const focusTarget = this._focusTargetFor(current);
            if (focusTarget && typeof focusTarget.focus === 'function') {
                try {
                    focusTarget.focus({ preventScroll: true });
                } catch {
                    focusTarget.focus();
                }
            }
        }
    }

    updateNavigableElements() {
        const previousRow = this.currentIndex >= 0 && this.currentIndex < this.navigableElements.length
            ? this.navigableElements[this.currentIndex]
            : null;
        /*
         * Every stop on the grid, in DOM order.
         *
         * Bookmarks, the "+ N more" / "show less" toggles so a long category can
         * be opened from the keyboard, and what a widget offers -- its rows and
         * figures. A widget used to be a wall: the cursor walked past the block
         * and there was no key that went into it, while the same rows opened
         * with a click. They are the buttons the widget already builds, so
         * Enter on one does what clicking it does.
         *
         * One pass, because DOM order is the order arrow navigation falls back
         * on when the geometry gives no answer.
         */
        const bookmarkElements = document.querySelectorAll(
            '.bookmark-link:not(.recent-bookmark-link), .category-show-more, '
            // Any button a widget drew, rather than a list of the classes each
            // type happens to use: the tiles name their rows differently
            // (dashboard-widget-row, -health-row, -stat) and a new one would
            // arrive unreachable. A <button> in a widget body is an action by
            // construction -- the builders render a <div> where there is none.
            + '.dashboard-widget .dashboard-widget-body button'
        );
        this.navigableElements = Array.from(bookmarkElements)
            .filter((el) => {
                if (el.classList.contains('category-show-more')) {
                    return this._isNavigableShowMore(el);
                }
                if (this._isWidgetElement(el)) {
                    return this._isNavigableWidgetElement(el);
                }
                return this._isNavigableRow(el);
            });

        if (previousRow) {
            const nextIndex = this.navigableElements.indexOf(previousRow);
            if (nextIndex === -1) {
                previousRow.classList.remove('keyboard-selected');
                previousRow.removeAttribute('aria-current');
                if (previousRow.classList.contains('bookmark-link')) {
                    previousRow.setAttribute('aria-selected', 'false');
                }
                this.restoreKbdSelection();
            }
            this.currentIndex = nextIndex;
        }
        if (this.currentIndex >= this.navigableElements.length) {
            this.currentIndex = -1;
        }
        // The row under the cursor may be gone (deleted, moved away): the strip
        // and the row label follow, or they would keep saying the letters act.
        this._syncModeStrip();
        if (this.dashboard && typeof this.dashboard.syncBookmarkGridA11y === 'function') {
            this.dashboard.syncBookmarkGridA11y();
        }
        this.syncRovingTabStops({ focus: false });
        this.syncGridActiveDescendant();
    }

    handleKeyPress(e) {
        const key = e.key;

        // With the cursor on the grid a bookmark's own shortcut does not open
        // it: the letters belong to the cursor, and any other letter starts a
        // search in which the shortcut is only a result (search.js holds it).

        // G + P: jump to first pinned bookmark on the page
        if (this._gPressed && (key === 'p' || key === 'P')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            this._clearGState();
            this.jumpToPinned();
            return;
        }

        // G + 1–9: jump to nth category (includes smart collections)
        if (this._gPressed && key >= '1' && key <= '9') {
            e.preventDefault();
            e.stopImmediatePropagation();
            this._clearGState();
            this.jumpToCategory(parseInt(key, 10));
            return;
        }

        // Shift+Arrow — page navigation (dashboard.js); skip grid moves
        if (e.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
            return;
        }

        // Shift+↑/↓ — extend the multi-selection while moving the cursor.
        // Left/right are page navigation above, so only the vertical pair is
        // free to mean "extend".
        const multi = this.dashboard?.multiSelect;
        if (multi && e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown') && this._gridNavActive()) {
            e.preventDefault();
            e.stopImmediatePropagation();
            // Anchor on the row the cursor sits on, so the first Shift+Arrow
            // grows a range from here rather than from wherever a stray earlier
            // toggle happened to leave the anchor.
            const startRow = this.navigableElements[this.currentIndex];
            if (startRow && !multi.isActive()) {
                multi.toggleRow(startRow);
            }
            if (key === 'ArrowDown') {
                this.navigateDown();
            } else {
                this.navigateUp();
            }
            const endRow = this.navigableElements[this.currentIndex];
            if (endRow) {
                multi.selectRange(endRow);
            }
            return;
        }


        // Tab / Shift+Tab: linear bookmark navigation (only when a bookmark is selected)
        if (key === 'Tab' && this.currentIndex >= 0) {
            if (this.navigableElements.length === 0) {
                return;
            }
            // A block's title holds the // that picks the block up. Shift+Home
            // puts the focus on the title and leaves the cursor on its row, so
            // the walk below went on from that row and stepped past the //: the
            // handle could only be reached by tabbing through every bookmark
            // before it. On a title, Tab goes into its handle; Shift+Tab on the
            // handle comes back out to the title.
            const active = document.activeElement;
            if (!e.shiftKey) {
                const handle = active?.matches?.('.category-title')
                    ? active.querySelector('button.category-reorder-handle')
                    : null;
                // The terminal layout hides the // (display: none), and focus()
                // on a hidden button is a no-op: only swallow Tab when it took.
                if (handle) {
                    handle.focus();
                    if (document.activeElement === handle) {
                        e.preventDefault();
                        return;
                    }
                }
            } else if (active?.matches?.('button.category-reorder-handle')) {
                const title = active.closest('.category-title');
                if (title) {
                    e.preventDefault();
                    title.focus();
                    return;
                }
            }
            const atLast = this.currentIndex === this.navigableElements.length - 1;
            const atFirst = this.currentIndex === 0;
            if ((!e.shiftKey && atLast) || (e.shiftKey && atFirst)) {
                // Forward, the browser's own Tab goes on from the last row: put
                // back on the first link, the walk began again and never left.
                this.clearSelection({ restoreFocus: e.shiftKey });
                return;
            }
            e.preventDefault();
            if (e.shiftKey) {
                this.currentIndex = (this.currentIndex - 1 + this.navigableElements.length) % this.navigableElements.length;
            } else {
                this.currentIndex = (this.currentIndex + 1) % this.navigableElements.length;
            }
            this.highlightCurrentElement({ keyboardNav: true });
            return;
        }

        switch(key) {
            // j / k alongside the arrows. Config's section rail and its
            // bookmark list have had them for a while; the grid is where people
            // try them first and was the one place they did nothing.
            case 'ArrowDown':
            case 'j':
                // A bare letter belongs to whoever the reader is typing at. The
                // arrows start grid navigation from anywhere because nothing
                // else wants them; j and k are letters, so they only move once
                // the cursor is already in the grid — otherwise "jira" would
                // lose its j the way "github" used to lose its g.
                if (!this._letterMayActOnGrid(key)) {
                    break;
                }
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                // Without this the row is selected and the search line then
                // types the letter, which clears the selection again: j moved
                // the cursor and undid itself in the same keystroke.
                e.stopImmediatePropagation();
                if (this.stepDownFromTitle()) break;
                this.navigateDown();
                break;

            case 'ArrowUp':
            case 'k':
                if (!this._letterMayActOnGrid(key)) {
                    break;
                }
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
                if (this.stepUpToTitle()) break;
                this.navigateUp();
                break;

            case 'ArrowRight':
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                this.navigateRight();
                break;

            case 'ArrowLeft':
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                this.navigateLeft();
                break;

            case 'Home':
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                // Shift+Home steps out of the list and onto the header above
                // it. The header carries its own keys — rename, spread, the
                // menu — and Tab from somewhere else was the only way to reach
                // it: arrows walk bookmarks and skip straight past it.
                if (e.shiftKey) {
                    this.focusCategoryHeader();
                    break;
                }
                this.navigateCategoryHome();
                break;

            case 'End':
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                this.navigateCategoryEnd();
                break;

            case 'PageUp':
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                this.navigatePageUp();
                break;

            case 'PageDown':
                if (!this._handleGridArrowKey()) {
                    break;
                }
                e.preventDefault();
                this.navigatePageDown();
                break;

            case 'Enter':
            case ' ': // Space key
                if (!this._gridNavActive()) {
                    break;
                }
                // On a block's title or its //, the cursor is still on the row
                // it came from (↑ or Shift+Home leave it there), but the key is
                // the block's: Enter folds, Space on the // picks the block up.
                // Opening that row here, ahead of them, sent the reader off to a
                // bookmark they had walked away from.
                if (document.activeElement?.closest?.('.category-title')) {
                    break;
                }
                e.preventDefault();
                // Opening is the end of the trip the legend was there for, so it
                // goes again — it comes back on the next cursor move.
                document.body?.removeAttribute('data-grid-keys');
                this.selectCurrentElement({ newTab: e.ctrlKey || e.metaKey || e.shiftKey });
                break;

            case ';':
                if (!this._cursorOnBookmarkRow()) {
                    break;
                }
                if (this.dashboard && typeof this.dashboard.tryOpenInlineBookmarkEdit === 'function') {
                    if (this.dashboard.tryOpenInlineBookmarkEdit()) {
                        e.preventDefault();
                        e.stopImmediatePropagation();
                        e.stopPropagation();
                    }
                }
                break;

            // x toggles the row under the cursor; X takes the whole category.
            case 'x':
            case 'X':
                if (!this._cursorOnBookmarkRow() || !this.dashboard?.multiSelect
                    || document.activeElement?.closest?.('.category-title')) {
                    break;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
                {
                    const row = this.navigableElements[this.currentIndex];
                    if (!row) {
                        break;
                    }
                    if (key === 'X') {
                        this.dashboard.multiSelect.selectCategory(row);
                    } else {
                        this.dashboard.multiSelect.toggleRow(row);
                        // Advance so ticking a run of rows is x-x-x rather than
                        // x-down-x-down, matching how the inbox tick behaves.
                        if (this.currentIndex < this.navigableElements.length - 1) {
                            this.navigateDown();
                        }
                    }
                }
                break;

            case 'Delete':
                // On a block's title the key is the block's, as with Enter
                // above. Both ran: the row the cursor was parked on got its own
                // question on top, and Enter answered that one.
                if (document.activeElement?.closest?.('.category-title')) {
                    break;
                }
                if (this.dashboard?.multiSelect?.isActive()) {
                    e.preventDefault();
                    void this.dashboard.multiSelect.deleteSelected();
                    break;
                }
                if (this._cursorOnBookmarkRow()) {
                    e.preventDefault();
                    this.deleteCurrentBookmark();
                }
                break;

            case 'Escape':
                this._clearGState();
                e.preventDefault();
                // Escape drops the selection before it drops the cursor, so one
                // press does not lose both at once. Which selection that is --
                // the grid's or the Unsorted view's -- is the dashboard's to
                // answer; both are cleared the same way from here.
                if (this.dashboard?.handleSelectionEscape?.()) {
                    // Spent: the press cleared a selection, and whatever else
                    // listens for Escape -- the inbox leaving its tab or its
                    // view -- must not act on the same press as well.
                    e.stopImmediatePropagation();
                    break;
                }
                if (this.currentIndex >= 0) {
                    // Without restoreFocus the cursor simply goes: handing
                    // focus to the first row instead puts it straight back,
                    // because focusin moves the cursor to whatever takes focus.
                    this.clearSelection({ restoreFocus: false });
                    // The row's link still holds DOM focus, and the row stays lit
                    // by it (:focus-within). Let go of it, so the cursor is
                    // really off the grid: no row marked, and j and k are letters
                    // for the search again.
                    this._releaseGridFocus();
                    break;
                }
                this.clearSelection({ restoreFocus: false });
                this._escapeFallback();
                break;

            case 'g':
            case 'G':
                // Unguarded, this swallowed the first letter of every search
                // beginning with g: "github" arrived as "ithub", because the
                // chord armed itself on an idle dashboard and stopped the key
                // from reaching the search line. Every other letter on the grid
                // already asks this question first.
                if (!this._letterMayActOnGrid(key)) {
                    break;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.repeat) {
                    break;
                }
                // First g arms the chord, a second one jumps to the top. The
                // chord used to need a hold to arm; now the key does its own
                // job at once and the digit that follows finds it waiting.
                if (this._gPressed) {
                    this._performGgJump();
                } else {
                    this._activateGChordMode();
                }
                break;
        }
    }

    /**
     * Escape with nothing left to close: home, then search.
     *
     * Every overlay in the dashboard answers Escape, and the key travels the
     * whole chain when none of them is open (see the census at the top of this
     * file) -- so on a bare grid it reached this file, cleared a cursor that was
     * not there, and stopped. Two steps out of that dead end:
     *
     *   - On any page but the first, it is the way home, the same way Escape
     *     leaves config or the inbox. `1` already goes there; this is the key
     *     you press when you do not remember which page you are on.
     *   - On the first page there is nowhere further out, so it opens search --
     *     the thing you reach for when the dashboard in front of you is not
     *     what you were looking for.
     *
     * Every other reading of Escape has already had its turn by the time this
     * runs: a modal or an active search returns before handleKeyPress, the
     * multi-select clears above, and a cursor on a row is dropped first.
     */
    _escapeFallback() {
        const dash = this.dashboard;
        if (!dash || dash.isBookmarksView?.() !== true) {
            return;
        }
        // An inline edit is a thing on screen even though it is not an overlay:
        // leaving the page under it would throw the text away.
        if (dash.isInlineEditActive?.() || dash.isModalOpen?.() || dash.searchComponent?.isActive?.()) {
            return;
        }
        const first = dash.pages?.[0];
        if (first && !dash.samePageId?.(first.id, dash.currentPageId)) {
            /*
             * The ring goes with the page.
             *
             * closeSearch() hands focus back to #search-button, so the button
             * keeps the focus ring long after the panel is gone -- and pressing
             * Escape on a page while that ring sits in the header reads as "the
             * key focused search" rather than "the key went home". Nothing on
             * the header should hold focus once the page under it changes.
             */
            const dropHeaderFocus = () => {
                const active = document.activeElement;
                if (active && active !== document.body && active.closest?.('.section-controls')) {
                    active.blur();
                }
            };
            dropHeaderFocus();
            // Through the same request a tab click makes, so an unsaved inline
            // edit is confirmed and the history entry is written once. The
            // second pass is for the header the navigation redraws underneath
            // it, which can put the ring back on the button it rebuilt.
            void Promise.resolve(dash.pageNav?.requestPageNavigation?.(first.id))
                .then(dropHeaderFocus);
            return;
        }
        /*
         * Already home: the way out of the dashboard is the way into everything
         * in it.
         *
         * Opened on the next turn of the loop, not here. This runs in the
         * capture phase, and search.js has its own Escape listener further down
         * the chain -- opening the panel inside the keystroke meant the same
         * press closed it again, so the key did nothing at all.
         */
        setTimeout(() => {
            if (dash.searchComponent?.isActive?.()) return;
            dash.searchComponent?.openSearchInterface?.();
        }, 0);
    }


    _armGChordTimeout(ms) {
        if (this._gTimeout) {
            clearTimeout(this._gTimeout);
        }
        this._gTimeout = setTimeout(() => this._clearGState(), ms);
    }

    _activateGChordMode() {
        this._gPressed = true;
        this._armGChordTimeout(G_CHORD_MS);
        this._paintGChordState();
    }

    /**
     * Say on screen that g is waiting for its second key.
     *
     * For three seconds after g, the next key means something else — a second g
     * jumps to the top, p to the first pinned row, 1–9 to a category. Nothing
     * said so, so the only way to find out was to press a key and see what
     * happened. The pill is the key itself followed by an ellipsis, which needs
     * no translation.
     */
    _paintGChordState() {
        document.body?.setAttribute('data-g-chord', this._gPressed ? 'armed' : 'idle');
        if (!this._gPressed) {
            document.body?.removeAttribute('data-g-chord');
        }
    }

    _performGgJump() {
        this._clearGState();
        this.currentIndex = 0;
        this.highlightCurrentElement({ keyboardNav: true });
    }

    _clearGState() {
        this._gPressed = false;
        if (this._gTimeout) {
            clearTimeout(this._gTimeout);
            this._gTimeout = null;
        }
        this._paintGChordState();
    }

    isGChordActive() {
        return this._gPressed === true;
    }

    jumpToPinned() {
        this.updateNavigableElements();
        const pinnedRow = this.navigableElements.find((row) => {
            const idx = parseInt(row.getAttribute('data-bookmark-index'), 10);
            if (!Number.isFinite(idx) || idx < 0) return false;
            const bookmark = this.dashboard?.bookmarks?.[idx];
            return Boolean(bookmark?.pinned);
        });
        if (!pinnedRow) return;

        const idx = this.navigableElements.indexOf(pinnedRow);
        if (idx === -1) return;

        this.currentIndex = idx;
        this.highlightCurrentElement({ keyboardNav: true });
    }

    jumpToCategory(n) {
        this.updateNavigableElements();
        const categories = Array.from(
            document.querySelectorAll('.category[data-category-id]')
        ).filter(el => el.getAttribute('data-collapsed') !== 'true');

        const target = categories[n - 1];
        if (!target) return;

        const isSmartCollection = target.getAttribute('data-smart-collection') === 'true';
        // The first *navigable* row, not the first row in DOM order.
        // navigableElements excludes rows hidden by the grid or launcher filter,
        // so taking querySelector's answer meant the shortcut aborted silently
        // whenever the category's first bookmark happened to be filtered out.
        const firstRow = this.navigableElements.find(
            (row) => target.contains(row) && row.matches?.('.bookmark-link[data-bookmark-index]')
        ) || target.querySelector('.bookmark-link[data-bookmark-index]');

        if (firstRow) {
            const idx = this.navigableElements.indexOf(firstRow);
            if (idx === -1) return;

            this.currentIndex = idx;
            this.highlightCurrentElement({ keyboardNav: true });
        } else if (isSmartCollection) {
            this.clearSelection();
            target.scrollIntoView({ block: 'nearest', behavior: this._scrollBehavior() });
            const title = target.querySelector('.category-title');
            if (title && typeof title.focus === 'function') {
                title.focus({ preventScroll: true });
            }
        } else {
            return;
        }
    }

    navigateDown() {
        this.updateNavigableElements();
        
        if (this.navigableElements.length === 0) return;


        // Get current element position
        const currentElement = this.navigableElements[this.currentIndex];
        
        if (this.currentIndex === -1) {
            // No element selected, select the first one
            this.currentIndex = 0;
        } else {
            // Find the element below the current one
            const nextIndex = this.findElementBelow(currentElement);
            
            if (nextIndex !== -1) {
                this.currentIndex = nextIndex;
            } else {
                // If no element below, go to first element
                this.currentIndex = 0;
            }
        }
        
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigateUp() {
        this.updateNavigableElements();
        
        if (this.navigableElements.length === 0) return;


        // Get current element position
        const currentElement = this.navigableElements[this.currentIndex];
        
        if (this.currentIndex === -1) {
            // No element selected, select the last one
            this.currentIndex = this.navigableElements.length - 1;
        } else {
            // Find the element above the current one
            const prevIndex = this.findElementAbove(currentElement);
            
            if (prevIndex !== -1) {
                this.currentIndex = prevIndex;
            } else {
                // If no element above, go to last element
                this.currentIndex = this.navigableElements.length - 1;
            }
        }
        
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigateRight() {
        this.updateNavigableElements();
        
        if (this.navigableElements.length === 0) return;

        if (this.currentIndex === -1) {
            // No element selected, select the first one
            this.currentIndex = 0;
        } else {
            // Find the next element to the right on the same row
            const currentElement = this.navigableElements[this.currentIndex];
            const nextIndex = this.findElementRight(currentElement);
            
            if (nextIndex !== -1) {
                this.currentIndex = nextIndex;
            } else {
                // If no element to the right, wrap to beginning of next row or first element
                this.currentIndex = (this.currentIndex + 1) % this.navigableElements.length;
            }
        }
        
        this.highlightCurrentElement({ keyboardNav: true });
    }

    navigateLeft() {
        this.updateNavigableElements();
        
        if (this.navigableElements.length === 0) return;

        if (this.currentIndex === -1) {
            // No element selected, select the last one
            this.currentIndex = this.navigableElements.length - 1;
        } else {
            // Find the previous element to the left on the same row
            const currentElement = this.navigableElements[this.currentIndex];
            const prevIndex = this.findElementLeft(currentElement);
            
            if (prevIndex !== -1) {
                this.currentIndex = prevIndex;
            } else {
                // If no element to the left, wrap to end
                this.currentIndex = (this.currentIndex - 1 + this.navigableElements.length) % this.navigableElements.length;
            }
        }
        
        this.highlightCurrentElement({ keyboardNav: true });
    }

    findElementBelow(currentElement) {
        if (!currentElement) return 0;
        
        const currentRect = currentElement.getBoundingClientRect();
        const currentCenterX = currentRect.left + currentRect.width / 2;
        
        let bestMatch = -1;
        let minDistance = Infinity;
        
        this.navigableElements.forEach((element, index) => {
            if (index === this.currentIndex) return;
            
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            
            // Only consider elements below the current one
            if (rect.top > currentRect.bottom - 10) {
                const verticalDistance = rect.top - currentRect.bottom;
                const horizontalDistance = Math.abs(centerX - currentCenterX);
                
                // Prioritize vertical proximity, but consider horizontal alignment
                const distance = verticalDistance + (horizontalDistance * 0.5);
                
                if (distance < minDistance) {
                    minDistance = distance;
                    bestMatch = index;
                }
            }
        });
        
        return bestMatch;
    }

    /**
     * The block a row of the grid belongs to: a category, a collection or a
     * widget.
     */
    blockOfRow(el) {
        return el?.closest?.('.category[data-category-id], .dashboard-widget[data-widget-id]') || null;
    }

    /**
     * ↑ on the top row of a block steps onto the block's title.
     *
     * The title carries the block's own keys -- the // that picks it up, F2,
     * Shift+W, Alt+arrows, the menu -- and Shift+Home was the only key that
     * reached it, which a Mac keyboard without Home does not have. The cursor
     * stays on the row, so ↓ comes back to it and ↑ again goes on to whatever
     * is above, the way it did before. A column's top row counts as the top:
     * in a spread category every column has one.
     */
    stepUpToTitle() {
        if (this.currentIndex < 0) return false;
        const active = document.activeElement;
        if (active?.matches?.('.category-title')) return false;
        this.updateNavigableElements();
        const current = this.navigableElements[this.currentIndex];
        const block = this.blockOfRow(current);
        if (!current || !block) return false;
        const above = this.findElementAbove(current);
        if (above !== -1 && block.contains(this.navigableElements[above])) return false;
        return this.focusCategoryHeader();
    }

    /** ↓ on a title goes back to the row the cursor was on in that block. */
    stepDownFromTitle() {
        if (this.currentIndex < 0) return false;
        const title = document.activeElement;
        if (!title?.matches?.('.category-title')) return false;
        this.updateNavigableElements();
        const current = this.navigableElements[this.currentIndex];
        if (!current || !this.blockOfRow(title)?.contains(current)) return false;
        this.highlightCurrentElement({ keyboardNav: true });
        return true;
    }

    findElementAbove(currentElement) {
        if (!currentElement) return this.navigableElements.length - 1;
        
        const currentRect = currentElement.getBoundingClientRect();
        const currentCenterX = currentRect.left + currentRect.width / 2;
        
        let bestMatch = -1;
        let minDistance = Infinity;
        
        this.navigableElements.forEach((element, index) => {
            if (index === this.currentIndex) return;
            
            const rect = element.getBoundingClientRect();
            const centerX = rect.left + rect.width / 2;
            
            // Only consider elements above the current one
            if (rect.bottom < currentRect.top + 10) {
                const verticalDistance = currentRect.top - rect.bottom;
                const horizontalDistance = Math.abs(centerX - currentCenterX);
                
                // Prioritize vertical proximity, but consider horizontal alignment
                const distance = verticalDistance + (horizontalDistance * 0.5);
                
                if (distance < minDistance) {
                    minDistance = distance;
                    bestMatch = index;
                }
            }
        });
        
        return bestMatch;
    }

    findElementRight(currentElement) {
        if (!currentElement) return 0;
        
        const currentRect = currentElement.getBoundingClientRect();
        const currentCenterY = currentRect.top + currentRect.height / 2;
        
        let bestMatch = -1;
        let minDistance = Infinity;
        
        this.navigableElements.forEach((element, index) => {
            if (index === this.currentIndex) return;
            
            const rect = element.getBoundingClientRect();
            const centerY = rect.top + rect.height / 2;
            
            // Only consider elements to the right on approximately the same row
            if (rect.left > currentRect.right - 10) {
                const horizontalDistance = rect.left - currentRect.right;
                const verticalDistance = Math.abs(centerY - currentCenterY);
                
                // Only consider if roughly on the same row (within element height)
                if (verticalDistance < currentRect.height) {
                    if (horizontalDistance < minDistance) {
                        minDistance = horizontalDistance;
                        bestMatch = index;
                    }
                }
            }
        });
        
        return bestMatch;
    }

    findElementLeft(currentElement) {
        if (!currentElement) return this.navigableElements.length - 1;
        
        const currentRect = currentElement.getBoundingClientRect();
        const currentCenterY = currentRect.top + currentRect.height / 2;
        
        let bestMatch = -1;
        let minDistance = Infinity;
        
        this.navigableElements.forEach((element, index) => {
            if (index === this.currentIndex) return;
            
            const rect = element.getBoundingClientRect();
            const centerY = rect.top + rect.height / 2;
            
            // Only consider elements to the left on approximately the same row
            if (rect.right < currentRect.left + 10) {
                const horizontalDistance = currentRect.left - rect.right;
                const verticalDistance = Math.abs(centerY - currentCenterY);
                
                // Only consider if roughly on the same row (within element height)
                if (verticalDistance < currentRect.height) {
                    if (horizontalDistance < minDistance) {
                        minDistance = horizontalDistance;
                        bestMatch = index;
                    }
                }
            }
        });
        
        return bestMatch;
    }

    /**
     * Put the cursor back on the grid after an overlay closes.
     *
     * An overlay takes the selection with it when it opens (see
     * _beginSearchSession in search.js, which clears it so the highlight does
     * not sit under the panel), and handed focus back to the button it was
     * opened from -- so closing search left the ring on a header icon and the
     * next arrow key started from the top of the page again. The row you were
     * on is where you were; the first row is where a reader starts.
     *
     * @param {number} [preferredIndex] the stop to go back to, if it is still there
     * @returns {boolean} whether a stop took the cursor
     */
    focusRowAfterOverlay(preferredIndex) {
        if (this.dashboard?.isBookmarksView?.() === false) {
            return false;
        }
        this.updateNavigableElements();
        if (!this.navigableElements.length) {
            return false;
        }
        const wanted = Number(preferredIndex);
        const index = Number.isFinite(wanted) && wanted >= 0
            ? Math.min(wanted, this.navigableElements.length - 1)
            : 0;
        this.currentIndex = index;
        // The cursor arrived by keyboard: the next arrow key continues from it
        // rather than starting over.
        this._selectionFromKeyboard = true;
        this.highlightCurrentElement({ focus: true });
        return true;
    }


    highlightCurrentElement(options = {}) {
        const doFocus = options.focus !== false;
        if (this.currentIndex >= 0) {
            this.restoreKbdSelection();
        }
        // Dismiss any open keyboard-triggered preview card when moving to a new row
        if (this.dashboard && typeof this.dashboard.hideBookmarkPreviewCard === 'function') {
            this.dashboard.hideBookmarkPreviewCard();
        }

        // Remove previous highlights. aria-selected belongs to a row in the
        // grid; a widget's button is a button inside a presentation subtree, and
        // telling a screen reader it is a selected grid row would describe a
        // structure that is not there. aria-current says the same thing without
        // claiming a role.
        this.navigableElements.forEach(element => {
            element.classList.remove('keyboard-selected', 'keyboard-selected-pointer');
            element.removeAttribute('aria-current');
            // A class test rather than _isWidgetElement: this runs for every
            // stop on every cursor move, and closest() up the tree per row is a
            // walk of the whole grid per arrow key on a page of two hundred
            // bookmarks. Only a bookmark row is a row of the grid.
            if (element.classList.contains('bookmark-link')) {
                element.setAttribute('aria-selected', 'false');
            }
        });

        // Highlight current element
        if (this.currentIndex >= 0 && this.currentIndex < this.navigableElements.length) {
            const currentElement = this.navigableElements[this.currentIndex];
            currentElement.classList.add('keyboard-selected');
            // The cursor got here by a click or by focus, not by a key: it is
            // still the cursor, but a widget does not draw its ring round it.
            currentElement.classList.toggle(
                'keyboard-selected-pointer',
                options.keyboardNav !== true && this._selectionFromKeyboard === false,
            );
            currentElement.setAttribute('aria-current', 'true');
            if (currentElement.classList.contains('bookmark-link')) {
                currentElement.setAttribute('aria-selected', 'true');
            }

            // Scroll into view if needed
            currentElement.scrollIntoView({
                behavior: this._scrollBehavior(),
                block: 'nearest',
                inline: 'nearest'
            });
            if (options.keyboardNav) {
                // Records that the cursor got here by key, not by a mouse click
                // that focused the row. Consumers that restore a selection need
                // to tell those apart — see restoreInlineEditRow().
                this._selectionFromKeyboard = true;
                this._announceKeyboardSelection(currentElement);
                // The legend under the grid, if it is switched on at all, is for
                // someone who has started using the keyboard — so it appears at
                // the first move rather than sitting under the bookmarks all
                // day. See syncBookmarkGridLegend.
                document.body?.setAttribute('data-grid-keys', 'shown');
            }
            this.syncRovingTabStops({ focus: doFocus });
        } else {
            this.syncRovingTabStops({ focus: false });
        }
        this.syncGridActiveDescendant();
        this._touchCursor();
        this._syncModeStrip();
    }

    togglePreviewCardForCurrent() {
        if (this.currentIndex < 0 || this.currentIndex >= this.navigableElements.length) return;
        const dash = this.dashboard;
        if (!dash || typeof dash.showBookmarkPreviewCard !== 'function') return;

        // If card is already visible for this row, dismiss it
        if (dash.previewCardElement && dash.previewCardElement.classList.contains('is-visible')) {
            dash.hideBookmarkPreviewCard();
            return;
        }

        // Off means off; "keyboard only" is exactly this path, so it is the one
        // mode that must not be turned away here.
        if (dash.preview?.cardsEnabled?.() === false) return;

        const row = this.navigableElements[this.currentIndex];
        const openLink = row && row.querySelector('a.bookmark-open');
        if (!openLink) return;

        // Derive bookmark — prefer data-bookmark-index, fall back to URL match
        const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
        let bookmark = (Number.isFinite(bookmarkIndex) && bookmarkIndex >= 0)
            ? (dash.bookmarks || [])[bookmarkIndex]
            : null;
        if (!bookmark) {
            const url = row.dataset.bookmarkUrl || openLink.href || '';
            if (url) {
                bookmark = (dash.bookmarks || []).find(b => b.url === url)
                    || (dash.allBookmarks || []).find(b => b.url === url)
                    // Kept rows live apart from allBookmarks so they stay out
                    // of the dashboard's surfaces; the cursor still lands on
                    // them in the Unsorted view.
                    || (dash.unsortedBookmarks || []).find(b => b.url === url)
                    || null;
            }
        }
        if (!bookmark) return;

        // Asked for, so it is pinned: focusable, with its actions, closing on
        // Escape. The card anchors itself to the row.
        const show = (preview) => dash.showBookmarkPreviewCard(
            dash.preview.buildPreviewPayload(bookmark, preview),
            null,
            { openLink, bookmark, mode: 'pinned' }
        );

        if (openLink._previewData) {
            show(openLink._previewData);
            return;
        }
        dash.fetchBookmarkPreviewData(openLink, bookmark).then((preview) => {
            if (!preview) return;
            // Only show if the same row is still selected
            if (this.currentIndex >= 0 && this.navigableElements[this.currentIndex] === row) {
                show(preview);
            }
        });
    }

    copyUrlForCurrent() {
        if (this.currentIndex < 0 || this.currentIndex >= this.navigableElements.length) return;
        const row = this.navigableElements[this.currentIndex];
        const openLink = row && row.querySelector('a.bookmark-open');
        const url = (openLink && openLink.href) || row.dataset.bookmarkUrl || '';
        if (!url) return;

        const flashRow = () => {
            // Shared helper: the remove/reflow/add dance replays an animation that
            // may still be running, and was written out by hand in five places.
            this.dashboard?.bookmarkRows?.restartRowAnimation?.(row, 'bookmark-copy-flash');
        };

        const notify = () => {
            flashRow();
            if (this.dashboard && typeof this.dashboard.showNotification === 'function') {
                const _v = (this.dashboard.language && typeof this.dashboard.language.t === 'function')
                    ? this.dashboard.language.t('dashboard.urlCopied') : null;
                const msg = (_v && _v !== 'dashboard.urlCopied') ? _v : 'URL copied';
                this.dashboard.showNotification(msg, 'success', { duration: 2000 });
            }
        };
        const copyByHand = () => {
            // Without the clipboard API (plain http) or its permission.
            const focused = document.activeElement;
            const ta = document.createElement('textarea');
            ta.value = url;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            let copied = false;
            try { copied = document.execCommand('copy'); } catch { /* ignore */ }
            document.body.removeChild(ta);
            focused?.focus?.({ preventScroll: true });
            if (copied) notify();
        };
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(notify).catch(copyByHand);
        else copyByHand();
    }

    deleteCurrentBookmark() {
        if (this.currentIndex < 0 || this.currentIndex >= this.navigableElements.length) return;
        const dash = this.dashboard;
        if (!dash) return;
        const row = this.navigableElements[this.currentIndex];
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) {
            return;
        }
        const bookmarkRef = typeof dash.resolveBookmarkReference === 'function'
            ? dash.resolveBookmarkReference(bookmark)
            : null;
        if (!bookmarkRef) {
            return;
        }
        // The same confirmation Shift+D and the right-click menu use, rather
        // than the modal this took before. All three act on the row the user is
        // already looking at, from the same position, so asking in three
        // different ways was the odd part — not the popover itself. The modal
        // stays where it earns its weight: the inline editor, whose row is a
        // form at that moment, and a multi-row selection, where a popover beside
        // one row says nothing about the others.
        //
        // showDeletePopover handles a remote-scope reference as well, so this
        // covers everything the direct call below did; that call remains as the
        // fallback so Delete can never end up doing nothing at all.
        if (typeof dash.showDeletePopover === 'function' && row) {
            const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
            dash.showDeletePopover(row, bookmark, bookmarkIndex);
            return;
        }
        if (typeof dash.deleteBookmarkInline === 'function') {
            void dash.deleteBookmarkInline(bookmarkRef);
            return;
        }
        if (bookmarkRef.scope === 'current' && typeof dash.deleteBookmarkAtIndexInline === 'function') {
            void dash.deleteBookmarkAtIndexInline(bookmarkRef);
        }
    }

    getSelectedBookmark() {
        if (this.currentIndex < 0 || this.currentIndex >= this.navigableElements.length) return null;
        const dash = this.dashboard;
        if (!dash) return null;
        const row = this.navigableElements[this.currentIndex];
        const openLink = row && row.querySelector('a.bookmark-open');
        const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
        let bookmark = (Number.isFinite(bookmarkIndex) && bookmarkIndex >= 0)
            ? (dash.bookmarks || [])[bookmarkIndex]
            : null;
        if (!bookmark) {
            // The stored address first: href is the browser's spelling of it
            // (a slash added, a host in lower case) and matched nothing.
            const url = row.dataset.bookmarkUrl || (openLink && openLink.href) || '';
            if (url) {
                // The same URL may appear more than once, so prefer the copy whose
                // name matches the row being acted on — matching on URL alone
                // resolved every copy to the first one, and Delete then removed a
                // bookmark other than the selected row.
                const label = (row.querySelector('.bookmark-text')?.textContent || '').trim();
                const pick = (list) => {
                    const hits = (list || []).filter((b) => b.url === url);
                    if (hits.length <= 1) return hits[0] || null;
                    return hits.find((b) => String(b.name || '').trim() === label) || hits[0];
                };
                bookmark = pick(dash.bookmarks) || pick(dash.allBookmarks)
                    || pick(dash.unsortedBookmarks) || null;
            }
        }
        return bookmark || null;
    }

    /**
     * Open the focused row. `newTab` forces a new tab for this press alone.
     *
     * A bare .click() constructs no MouseEvent and carries no modifier, so the
     * browser could not act on one: the mouse had a per-invocation new-tab
     * (middle-click, the context menu) and the keyboard had only the global
     * openInNewTab preference.
     */
    selectCurrentElement({ newTab = false } = {}) {
        if (this.currentIndex >= 0 && this.currentIndex < this.navigableElements.length) {
            const currentElement = this.navigableElements[this.currentIndex];
            if (this._isShowMoreElement(currentElement)) {
                this.toggleShowMoreForCurrent(currentElement);
                return;
            }
            /*
             * A widget row that stands for an address opens it in a new tab.
             *
             * Plain Enter still does what a click does -- the tile's own job,
             * which for a monitored row is the health view. The address is only
             * reached deliberately, the same split a bookmark row has between
             * opening here and opening beside.
             *
             * Dispatched as window.open rather than a ctrl-click on the button:
             * the button's handler would run as well, so the reader would get
             * the tab and be moved off the dashboard at once.
             */
            const widgetHref = currentElement.dataset?.widgetHref;
            if (widgetHref && newTab) {
                window.open(widgetHref, '_blank', 'noopener');
                return;
            }
            const openLink = currentElement.querySelector && currentElement.querySelector('a.bookmark-open');
            const target = openLink || currentElement;
            if (newTab) {
                // Forwarded on a real MouseEvent, which is what the browser
                // reads to decide between this tab and a new one.
                target.dispatchEvent(new MouseEvent('click', {
                    bubbles: true, cancelable: true, view: window, ctrlKey: true, metaKey: true,
                }));
                return;
            }
            target.click();
        }
    }

    /**
     * Expand/collapse a category from the keyboard and land the selection on the
     * last bookmark before the toggle, so arrowing down continues into the rows
     * that were just revealed instead of restarting somewhere else.
     */
    toggleShowMoreForCurrent(btn) {
        const category = btn.closest('.category');
        btn.click();
        this.updateNavigableElements();

        // The button survives the toggle (its label flips), so anchor on it and
        // step back one to reach the last bookmark above it.
        let index = this.navigableElements.indexOf(btn);
        if (index < 0 && category) {
            const rebuilt = category.querySelector('.category-show-more');
            index = rebuilt ? this.navigableElements.indexOf(rebuilt) : -1;
        }
        if (index > 0) {
            this.currentIndex = index - 1;
        } else if (index === 0) {
            this.currentIndex = 0;
        }
        this.highlightCurrentElement({ keyboardNav: true });
    }

    /** Blur whatever grid row or link still has DOM focus. */
    _releaseGridFocus() {
        const active = document.activeElement;
        if (active && active !== document.body && typeof active.blur === 'function'
            && !active.closest?.('input, textarea, select, [contenteditable="true"]')
            && active.closest?.('.bookmark-link, .category-title, [data-bookmark-index]')) {
            active.blur();
        }
    }

    clearSelection(options = {}) {
        const restoreFocus = options.restoreFocus !== false;
        const hadSelection = this.currentIndex >= 0;
        if (document.body.classList.contains('bookmark-inline-edit-active')) {
            return;
        }
        this.restoreKbdSelection();
        this.navigableElements.forEach(element => {
            element.classList.remove('keyboard-selected');
            element.removeAttribute('aria-current');
            // Only a bookmark row is a row of the grid; see the highlight above.
            if (element.classList.contains('bookmark-link')) {
                element.setAttribute('aria-selected', 'false');
            }
        });
        
        this.currentIndex = -1;
        this._selectionFromKeyboard = false;
        this.syncRovingTabStops({ focus: false });
        this.syncGridActiveDescendant();
        this._syncModeStrip();

        if (hadSelection && restoreFocus) {
            const firstLink = this.navigableElements[0]?.querySelector?.('a.bookmark-open');
            if (firstLink && typeof firstLink.focus === 'function') {
                firstLink.focus({ preventScroll: true });
            }
        }
    }

    /** Restore keyboard grid selection to a bookmark row (e.g. after closing action popovers). */
    selectBookmarkRow(row, options = {}) {
        if (!row) {
            return false;
        }
        this.updateNavigableElements();
        const idx = this.navigableElements.indexOf(row);
        if (idx < 0) {
            return false;
        }
        this.currentIndex = idx;
        // A selection restored on purpose is not the stale highlight the dimming
        // is for, so it must be drawn at full strength. Rebuilding a row can fire
        // a pointerover the user never caused, which would otherwise soften the
        // row that was just selected.
        this.restoreKbdSelection();
        requestAnimationFrame(() => {
            if (this.navigableElements[this.currentIndex] === row) {
                this.restoreKbdSelection();
            }
        });
        this.highlightCurrentElement({
            focus: options.focus !== false,
            keyboardNav: false,
        });
        return true;
    }

    /** Shift+W with no feed watched: one toast that says what the key opens, and a way into Help. */
    _noFeedsWatchedNotice() {
        const d = this.dashboard;
        const t = (key, fallback) => {
            const v = d?.language?.t?.(`dashboard.${key}`);
            return v && v !== `dashboard.${key}` ? v : fallback;
        };
        d?.showNotification?.(
            t('watchNewsNone', 'Shift+W opens the news of the feeds you watch, and none are watched yet. Press w on a bookmark to watch its feed.'),
            'info',
            {
                duration: 9000,
                replace: true,
                actionLabel: t('watchNewsNoneMore', 'More info'),
                onAction: () => window.KeyboardPageHelp?.openHelp?.(d, '#config/help/monitoring/fresh'),
            },
        );
    }

    /** True once at least one bookmark has a feed watched. */
    _anyFeedWatched() {
        const byKey = this.dashboard?.feedWatch?.byKey;
        return Boolean(byKey) && [...byKey.values()].some((entry) => (entry?.feeds?.length || 0) > 0);
    }

    // Public methods
    _resolveActionPopoverRow() {
        if (this.currentIndex >= 0 && this.currentIndex < this.navigableElements.length) {
            return this.navigableElements[this.currentIndex];
        }
        const active = document.activeElement;
        const row = active?.closest?.('.bookmark-link:not(.bookmark-inline-editing)');
        if (!row) {
            return null;
        }
        this.updateNavigableElements();
        const idx = this.navigableElements.indexOf(row);
        if (idx >= 0) {
            this.currentIndex = idx;
            this.highlightCurrentElement({ focus: false });
        }
        return idx >= 0 ? row : null;
    }

    openMovePopoverForCurrent() {
        const row = this._resolveActionPopoverRow();
        if (!row) return;
        const dash = this.dashboard;
        if (!dash || typeof dash.showMovePopover !== 'function') return;
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
        dash.showMovePopover(row, bookmark, bookmarkIndex);
    }

    openDeletePopoverForCurrent() {
        const row = this._resolveActionPopoverRow();
        if (!row) return;
        const dash = this.dashboard;
        if (!dash || typeof dash.showDeletePopover !== 'function') return;
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
        dash.showDeletePopover(row, bookmark, bookmarkIndex);
    }

    openTagPopoverForCurrent() {
        const row = this._resolveActionPopoverRow();
        if (!row) return;
        const dash = this.dashboard;
        if (!dash || typeof dash.showTagPopover !== 'function') return;
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        const bookmarkIndex = parseInt(row.dataset.bookmarkIndex ?? '-1', 10);
        dash.showTagPopover(row, bookmark, bookmarkIndex);
    }

    /**
     * Alt+↑ / Alt+↓ — move the selected bookmark within its category.
     *
     * Reordering was drag-only, and the grid said so itself: the sort-locked
     * hint names dragging as the only means, while Esc could already undo a
     * drag — a keyboard affordance for an action with no keyboard entry point.
     *
     * Two invariants the drag path also honours: only in manual order, since
     * A–Z or Recent would sort the move away, and never across the pinned
     * boundary, because pinned rows are rendered as their own block above the
     * rest.
     */
    moveCurrentBookmark(direction) {
        const row = this._resolveActionPopoverRow();
        if (!row) return false;
        // .bookmarks-list, not a bare [data-category-id]: the row carries that
        // attribute too, and closest() tests the element itself first -- so this
        // used to resolve to the row, find no bookmarks inside it, and return
        // false on every press. The shortcut did nothing at all.
        const list = row.closest('.bookmarks-list[data-category-id]');
        if (!list || list.getAttribute('data-smart-collection') === 'true') return false;

        const d = this.dashboard;
        const categoryId = list.getAttribute('data-category-id') || '';
        const mode = window.DashboardCategorySort?.getCategorySortMode?.(d, { id: categoryId }) || 'order';
        if (mode !== 'order') {
            d.showNotification?.(
                d.formatDashboardLabel?.('reorderNeedsManualOrder', {},
                    'Switch this category to manual order to move bookmarks.')
                || 'Switch this category to manual order to move bookmarks.',
                'info'
            );
            return false;
        }

        // Visible rows only: a swap with one behind "show more" or hidden by a
        // filter changed nothing on screen, and after the save the moved row
        // vanished behind "+1 more".
        const rows = [...list.querySelectorAll('.bookmark-link')].filter((el) =>
            !el.classList.contains('is-overflow-hidden')
            && !el.classList.contains('find-hidden')
            && !el.classList.contains('grid-filter-hidden')
            && !el.classList.contains('launcher-dim'));
        const index = rows.indexOf(row);
        const target = index + (direction < 0 ? -1 : 1);
        if (index < 0 || target < 0 || target >= rows.length) return false;

        // Pinned rows form their own block; moving across the boundary would be
        // undone by the next render.
        const isPinned = (el) => el.classList.contains('is-pinned')
            || el.querySelector('.bookmark-pin-icon, .config-bm-pin-icon') != null
            || el.getAttribute('data-pinned') === 'true';
        if (isPinned(row) !== isPinned(rows[target])) return false;

        if (direction < 0) list.insertBefore(row, rows[target]);
        else list.insertBefore(rows[target], row);

        // The same persistence the drag path uses, so there is one writer.
        this.dashboard?.renderCore?.syncBookmarksFromDom?.()
            ?? this.dashboard?.syncBookmarksFromDom?.();
        window.nextdashTrack?.('bookmark:reorder-keyboard');
        this.updateNavigableElements?.();
        this.currentIndex = this.navigableElements.indexOf(row);
        this.highlightCurrentElement({ keyboardNav: true });
        return true;
    }

    /**
     * Move the focused bookmark into the category before or after its own.
     *
     * The categories are taken in the order they are rendered, so "the one
     * beside it" means what it looks like on screen rather than what the stored
     * order happens to be. Smart collections are skipped: they are a query, not
     * a place a bookmark can be put.
     */
    moveCurrentBookmarkToAdjacentCategory(direction) {
        const row = this._resolveActionPopoverRow();
        if (!row) return false;
        const list = row.closest('.bookmarks-list[data-category-id]');
        if (!list) return false;

        const d = this.dashboard;
        // Lists only. An unqualified [data-category-id] matches the category
        // wrapper, the list inside it *and* every row, so "the category beside
        // it" was whatever node came next in document order -- usually the next
        // bookmark in the same category, which made the move a silent no-op.
        // In reading order, as the grid shows them: in packed columns document
        // order runs down each column, so "beside" landed on the category below.
        const grid = document.getElementById('dashboard-layout');
        const ordered = d?.renderCore?.readCategoryElementsInOrder?.(grid) || [];
        const lists = (ordered.length
            ? ordered.map((cat) => cat.querySelector('.bookmarks-list[data-category-id]')).filter(Boolean)
            : [...document.querySelectorAll('#dashboard-layout .bookmarks-list[data-category-id]')])
            .filter((el) => el.getAttribute('data-smart-collection') !== 'true');
        const here = lists.indexOf(list);
        const target = lists[here + (direction < 0 ? -1 : 1)];
        if (here < 0 || !target) return false;

        const bookmark = this.getSelectedBookmark();
        // On the dashboard, not renderCore: that has no such method, and the
        // move never ran.
        const ref = d?.resolveBookmarkReference?.(bookmark);
        if (!ref?.bookmark) return false;

        const categoryId = target.getAttribute('data-category-id') || '';
        const moved = d?.bookmarkRows?.applyBookmarkCategoryMove?.(ref, categoryId)
            ?? d?.applyBookmarkCategoryMove?.(ref, categoryId);
        if (moved === false) return false;
        window.nextdashTrack?.('bookmark:move-category-keyboard');
        // The row is rebuilt by the move's own render, so the cursor is put back
        // on the bookmark rather than on the element that used to hold it.
        requestAnimationFrame(() => {
            this.updateNavigableElements?.();
            // By address: a row is a div with no href, so null matched null and
            // the cursor jumped to the first row of the page.
            const url = row.getAttribute('data-bookmark-url');
            // The moved row itself when it is still drawn, else its copy in the
            // category it went to. A collection higher up can show the same
            // bookmark, and from there the next press moved nothing.
            const sameUrl = (el) => Boolean(url) && el.getAttribute?.('data-bookmark-url') === url
                && !el.closest?.('[data-smart-collection="true"]');
            let again = this.navigableElements.indexOf(row);
            if (again < 0) {
                again = this.navigableElements.findIndex((el) => sameUrl(el)
                    && el.closest('.bookmarks-list')?.getAttribute('data-category-id') === categoryId);
            }
            if (again < 0) again = this.navigableElements.findIndex(sameUrl);
            if (again >= 0) {
                this.currentIndex = again;
                this.highlightCurrentElement({ keyboardNav: true });
            }
        });
        return true;
    }

    /**
     * Shift+P — pin or unpin the selected bookmark.
     *
     * Through the same command the palette's :pin uses, so the write, the toast
     * and the re-render stay one implementation.
     */
    togglePinForCurrent() {
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        const pins = window.DashboardPinUntil;
        if (typeof pins?.write !== 'function') return;
        // Same write the palette's :pin performs, so there is one persistence
        // path rather than a second one that could drift. It applies the flip
        // itself, optimistically, and reverts it if the write fails. P pins
        // for good; the length of a pin is chosen from the context menu.
        const wasPinned = Boolean(bookmark.pinned);
        const wasUntil = Number(bookmark.pinnedUntil) || 0;
        const done = pins.write(bookmark, !wasPinned, 0);
        // A stray p must be easy to take back: a notice with Undo, and Ctrl/Cmd+Z
        // while it is up.
        void Promise.resolve(done).then((ok) => {
            if (ok === false) return;
            const d = this.dashboard;
            const tr = d?.language?.t?.bind(d.language);
            const name = bookmark.name || bookmark.url || '';
            const template = (wasPinned ? tr?.('dashboard.unpinnedUndo') : tr?.('dashboard.pinnedUndo'))
                || (wasPinned ? 'Unpinned “{name}”' : 'Pinned “{name}”');
            const message = template.replace('{name}', name);
            d._keyUndoMessage = message;
            this._noteUndoable();
            d.showNotification?.(message, 'success', {
                duration: 8000,
                undoCallback: () => { d._keyUndoMessage = null; void pins.write(bookmark, wasPinned, wasUntil); },
            });
        });
    }

    /**
     * The row letter s (Shift+S is the mode strip's switch now) — share, or copy "name — URL" where no share sheet exists.
     *
     * Was right-click only: no command, no key, and absent from the cheat sheet,
     * even though it is the only path that copies the name with the address.
     */
    shareCurrent() {
        const row = this._resolveActionPopoverRow();
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        void this.dashboard?.contextMenu?.shareBookmark?.(bookmark, row);
    }

    /** Z — choose when to be reminded of the selected bookmark. */
    openReminderMenuForCurrent() {
        const row = this._resolveActionPopoverRow();
        const bookmark = this.getSelectedBookmark();
        const d = this.dashboard;
        if (!row || !bookmark || !d?.reminders) return;
        d.reminders.openMenu({ bookmark, pageId: Number(bookmark.pageId) || Number(d.currentPageId) }, row);
    }

    /** O — the links related to the selected bookmark (k is up, with j). */
    openRelatedMenuForCurrent() {
        const row = this._resolveActionPopoverRow();
        const bookmark = this.getSelectedBookmark();
        if (!row || !bookmark) return;
        void this.dashboard?.related?.openMenu(bookmark, row);
    }

    /** B — put a label above the selected bookmark. Only where its category is in manual order: elsewhere the menu has no such entry either. */
    addLabelAboveForCurrent() {
        const d = this.dashboard;
        const row = this._resolveActionPopoverRow();
        if (!d || !row) return;
        const slot = window.DashboardCategoryDividers?.slotAbove?.(d, row);
        if (slot) window.DashboardCategoryDividers.add(d, slot.categoryId, slot.index);
    }

    /** Shift+J — show the selected bookmark as a QR code. */
    qrCurrent() {
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        void window.BookmarkQR?.show?.(bookmark);
    }

    /**
     * Shift+R — show the selected bookmark's row in the Bookmarks view.
     *
     * Shift+H and :health open the view but carry no bookmark, so landing on
     * this particular row was a right-click-only route.
     */
    revealCurrentInHealth() {
        const row = this._resolveActionPopoverRow();
        const bookmark = this.getSelectedBookmark();
        if (!bookmark) return;
        const pageId = Number(this.dashboard?.currentPageId);
        const index = parseInt(row?.dataset?.bookmarkIndex ?? '-1', 10);
        void this.dashboard?.contextMenu?.revealInHealth?.({
            pageId, index, bookmark, scope: index >= 0 ? 'current' : 'all',
        });
    }

    /**
     * t — filter the grid to the tag on the focused row.
     *
     * Returns whether it acted, so the caller only swallows the key when there
     * was a tag to filter by. The row already carries its tags; acting on the
     * one you can see meant opening the tag cloud and hunting for it.
     */
    filterByCurrentTag() {
        const row = this._resolveActionPopoverRow();
        const raw = row?.getAttribute?.('data-bookmark-tags') || '';
        const tags = raw.split(',').map((t) => t.trim()).filter(Boolean);
        if (!tags.length) return false;
        const dash = this.dashboard;
        if (tags.length === 1 && typeof dash?.toggleTagFilter === 'function') {
            dash.toggleTagFilter(tags[0]);
            return true;
        }
        // More than one: let the user pick, through the popover that already
        // knows how to render a bookmark's tags.
        const bookmark = this.getSelectedBookmark();
        if (bookmark && typeof dash?.showTagPopover === 'function') {
            dash.showTagPopover(row, bookmark, parseInt(row.dataset.bookmarkIndex ?? '-1', 10));
            return true;
        }
        return false;
    }

    /**
     * Shift+C — availability checking for the selected bookmark.
     *
     * Delegates to the context menu rather than building a second popover: the
     * right-click route and this one open the same menu, so the options, the
     * wording and the write stay one implementation.
     */
    openCheckModePopoverForCurrent() {
        const row = this._resolveActionPopoverRow();
        if (!row) return;
        this.dashboard?.contextMenu?.openCheckModeForRow?.(row);
    }

    enable() {
        this.isEnabled = true;
    }

    disable() {
        this.isEnabled = false;
        if (document.body.classList.contains('bookmark-inline-edit-active')) {
            return;
        }
        this.clearSelection();
    }

    isNavigating() {
        return this.currentIndex !== -1;
    }

    // Select first visible bookmark after page change (no focus steal).
    resetToFirst() {
        this.restoreKbdSelection();
        this.updateNavigableElements();
        if (this.navigableElements.length === 0) {
            this.clearSelection();
            return;
        }
        this.navigableElements.forEach((element) => {
            element.classList.remove('keyboard-selected');
            element.removeAttribute('aria-current');
            if (element.classList.contains('bookmark-link')) {
                element.setAttribute('aria-selected', 'false');
            }
        });
        this.currentIndex = 0;
        const currentElement = this.navigableElements[0];
        currentElement.classList.add('keyboard-selected');
        currentElement.setAttribute('aria-current', 'true');
        if (currentElement.classList.contains('bookmark-link')) {
            currentElement.setAttribute('aria-selected', 'true');
        }
        this.syncRovingTabStops({ focus: false });
        this.syncGridActiveDescendant();
    }
}

// Export for use in other modules
window.KeyboardNavigation = KeyboardNavigation;
