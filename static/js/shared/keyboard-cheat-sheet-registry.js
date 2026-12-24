/**
 * The single declarative source for every cheat sheet row.
 *
 * The modal, the printable PDF, and the validation scripts all build from this
 * list, so a shortcut cannot say one thing in the app and another on the sheet
 * taped to someone's monitor. Rows for the health, inbox, and triage views are
 * not repeated here — those come from KeyboardViewLegends, which the inline
 * legends under each view render from as well.
 *
 * Shape:
 *   section := { id, titleKey, titleFallback, contextId?, when?, rows|legend }
 *   row     := { keys, cheatKey, fallback, when?, print? }
 *
 * `when(ctx)` decides whether a section or row applies; ctx is
 * { dash, activeView, ... } built by buildContext(). A row with
 * `print: true` is also part of the one-page printable sheet, which is a
 * deliberate curated subset rather than the full list — see
 * scripts/generate-cheatsheet.cjs.
 */
(function (global) {
    'use strict';

    /** Rows a section pulls from KeyboardViewLegends instead of listing itself. */
    const LEGEND_SOURCES = {
        INBOX_VIEW: 'INBOX_VIEW',
        INBOX_TRIAGE: 'INBOX_TRIAGE',
    };

    const SECTIONS = [
        {
            id: 'sectionNavigation',
            titleKey: 'sectionNavigation',
            titleFallback: 'Navigation',
            contextId: 'bookmarks',
            rows: [
                { keys: '1–9', cheatKey: 'navPageTab', fallback: 'Switch to bookmark page', print: true, printKeys: '1–9' },
                {
                    keys: 'Shift + I',
                    cheatKey: 'navInboxView',
                    fallback: 'Open Inbox — links saved to read later',
                    when: (ctx) => ctx.inboxEnabled && ctx.inboxInPageTabs,
                    print: true,
                    printFallback: 'Open Inbox',
                },
                {
                    keys: 'Shift + G',
                    cheatKey: 'navGlancesView',
                    fallback: 'Open Glances — the host\'s live statistics and history',
                    when: (ctx) => ctx.glancesEnabled,
                    print: true,
                    printFallback: 'Open Glances',
                },
                {
                    keys: 'Shift + B',
                    cheatKey: 'navHealthView',
                    fallback: 'Open the Bookmarks view, the whole list',
                    print: true,
                    printFallback: 'Bookmarks',
                },
                {
                    keys: 'Shift + U',
                    cheatKey: 'navUnsortedView',
                    fallback: 'Open the Bookmarks view on Unsorted — kept links waiting for a page',
                    when: (ctx) => ctx.configEnabled,
                    print: true,
                    printFallback: 'Bookmarks, unsorted',
                },
                {
                    keys: 'Shift + C',
                    cheatKey: 'navDockerView',
                    fallback: 'Open Containers — what runs on the Docker host',
                    when: (ctx) => ctx.dockerEnabled,
                    print: true,
                    printFallback: 'Open Containers',
                },
                {
                    keys: ',',
                    cheatKey: 'navSettingsView',
                    fallback: 'Open config — settings, pages, and bookmarks',
                    when: (ctx) => ctx.configEnabled,
                    print: true,
                    printFallback: 'Open config',
                },
                {
                    keys: 'Shift + A',
                    cheatKey: 'navThemeBrowser',
                    fallback: 'Open the theme browser — pick or preview a theme without opening config',
                    when: (ctx) => ctx.configEnabled,
                    print: true,
                    printFallback: 'Open the theme browser',
                },
                {
                    keys: 'Shift + Q',
                    cheatKey: 'navQuickLaunch',
                    fallback: 'Quick launch — your bookmarks in a panel in the middle. With a bookmark under the cursor it adds or removes that bookmark',
                    print: true,
                    printFallback: 'Quick launch',
                },
                {
                    keys: 'Shift + K',
                    cheatKey: 'navDashboardTour',
                    fallback: 'Take the dashboard tour again',
                    print: true,
                    printFallback: 'Dashboard tour',
                },
                {
                    keys: 'Shift + T',
                    cheatKey: 'navAllTags',
                    fallback: 'Open the tag view of every bookmark \u2014 with no bookmark focused; on a bookmark T opens its tags',
                    print: true,
                    printFallback: 'Tag view of every bookmark',
                },
                { keys: 'Shift + ← / →', cheatKey: 'navPrevNextPage', fallback: 'Previous / next page', print: true },
                { keys: 'Shift + P', cheatKey: 'navPageOverview', fallback: 'Page overview with bookmark counts', print: true, printFallback: 'Page overview' },
                { keys: 'n', cheatKey: 'navPageOverviewNewPage', fallback: 'Create a new page from the page overview' },
                { keys: "' or Shift + O", cheatKey: 'navToggleActionBar', fallback: 'Slide a docked action bar out of view, or bring it back', print: true, printFallback: 'Show or hide the action bar' },
                { keys: '<', cheatKey: 'navOpenConfig', fallback: 'Open config (< is Shift+,; in config < returns here)' },
                { keys: '.', cheatKey: 'navCollapseAll', fallback: 'Collapse or expand all categories' },
                { keys: 'Shift + S', cheatKey: 'navToggleModeStrip', fallback: 'Show or hide the mode strip on the page-name line, in every view' },
                { keys: 'Shift + H', cheatKey: 'navToggleGridLegend', fallback: 'Show or hide the key legend under the bookmarks' },
                { keys: 'Shift + D', cheatKey: 'navUsageHeat', fallback: 'Tint the rows by how often they were opened in the last 90 days; again to turn it off', printFallback: 'Usage heat on or off' },
                { keys: 'Shift + R (on a row)', cheatKey: 'navFeature', fallback: 'Feature the selected bookmark as a card at the top of its category; again to stop', printFallback: 'Feature the selected bookmark' },
                { keys: 'Shift + E', cheatKey: 'navEditMode', fallback: 'Edit mode — switch the dashboard into an editing state with a panel for categories, widgets and pages (whatever is selected)' },
                { keys: 'Esc (in edit mode)', cheatKey: 'navEditModeEsc', fallback: 'In edit mode: close a dialog, then leave a panel field, then leave the mode' },
                { keys: 'Shift + N', cheatKey: 'navNotificationCenter', fallback: 'Open the notification center, the bell; again to close it', print: true, printFallback: 'Open the notification center' },
                { keys: 'Shift + W', cheatKey: 'navFeedNews', fallback: 'Open the news of the feeds you watch, once at least one is watched', print: true, printFallback: 'Open the feed news' },
                { keys: 'Shift + V', cheatKey: 'navWhatsNew', fallback: "Open what's new release notes" },
                { keys: '↑ / ↓  ·  k / j', cheatKey: 'navFocusUpDown', fallback: 'Move focus up / down through bookmarks', print: true, printKeys: '↑ ↓ ← →  ·  k j', printFallback: 'Move focus' },
                { keys: '← / →', cheatKey: 'navFocusLeftRight', fallback: 'Move focus left / right in grid' },
                { keys: 'Home / End', cheatKey: 'navCategoryHomeEnd', fallback: 'First / last bookmark in the focused category' },
                { keys: 'Shift + Home', cheatKey: 'navCategoryHeader', fallback: 'Jump from the list up to its category header, where F2, W and the menu live; on a block\u2019s top row, \u2191 does the same', print: true, printFallback: 'Focus the header, or \u2191 on its top row' },
                { keys: 'Ctrl + Home / End', cheatKey: 'navGridHomeEnd', fallback: 'First / last bookmark on the page' },
                { keys: 'Page Up / Page Down', cheatKey: 'navPageScroll', fallback: 'Jump one screen up / down through bookmarks' },
                { keys: 'Tab / Shift+Tab', cheatKey: 'navTabLinear', fallback: 'Step linearly through all bookmarks' },
                { keys: 'G + 1–9', cheatKey: 'navGotoCategory', fallback: 'Jump to first bookmark in nth category or smart collection' },
                { keys: 'G + P', cheatKey: 'navGotoPinned', fallback: 'Jump to first pinned bookmark on the page' },
                { keys: 'Enter / Space', cheatKey: 'navOpenFocused', fallback: 'Open focused bookmark', print: true },
                { keys: 'Shift + F', cheatKey: 'navGridFilter', fallback: 'Filter the page you are on in place — the layout, the cursor and any selection stay put, and empty categories are hidden while it is open' },
                { keys: '↓ / Enter (page filter)', cheatKey: 'navGridFilterEnter', fallback: 'In the page filter: put the cursor on the first row left; Enter on a single hit opens it' },
                { keys: 'Esc', cheatKey: 'navEscClear', fallback: 'Clear selection / close overlay; undo an unsaved bookmark drag', print: true, printFallback: 'Clear selection / close overlay' },
            ],
        },
        {
            id: 'sectionBookmarks',
            titleKey: 'sectionBookmarks',
            titleFallback: 'Bookmarks',
            contextId: 'bookmarks',
            rows: [
                { keys: '&', cheatKey: 'bmQuickAdd', fallback: 'Quick-add — type name | url | shortcut in one line' },
                { keys: 'Ctrl + V', cheatKey: 'bmPasteUrlModal', fallback: 'Paste a URL to open the new-bookmark modal pre-filled' },
                { keys: '+', cheatKey: 'bmNewBookmarkModal', fallback: 'Open full new-bookmark modal on the dashboard' },
                { keys: 'Ctrl + Shift + A', cheatKey: 'bmNewBookmarkModalGlobal', fallback: 'Open full new-bookmark modal from anywhere' },
                { keys: 'E', cheatKey: 'bmInlineEdit', fallback: 'Inline-edit focused bookmark', print: true, printFallback: 'Inline-edit focused bookmark' },
                { keys: 'M', cheatKey: 'bmQuickMove', fallback: 'Quick-move focused bookmark — choose category or page; Esc close restores selection on same row' },
                { keys: 'D', cheatKey: 'bmQuickDelete', fallback: 'Quick-delete focused bookmark — confirm in popover; Esc close restores selection on same row' },
                { keys: 'T', cheatKey: 'bmQuickTag', fallback: 'Quick-tag focused bookmark — ↑/↓ navigate; Enter/Space toggles tag and advances; ✓ shows tags on bookmark; Esc close restores selection on same row' },
                { keys: 'C', cheatKey: 'bmQuickCheckMode', fallback: 'Availability checking for focused bookmark — o off, p periodic, m monitor; ↑/↓ and Enter also work; Esc closes' },
                { keys: 'P', cheatKey: 'bmTogglePin', fallback: 'Pin or unpin the focused bookmark', print: true },
                { keys: 'Ctrl/Cmd + Enter', cheatKey: 'bmOpenNewTab', fallback: 'Open the focused bookmark — or the highlighted search result — in a new tab, whatever the open-in-new-tab setting says', print: true },
                { keys: 'Alt + ↑ / ↓', cheatKey: 'bmMoveRow', fallback: 'Move the focused bookmark within its category (manual order only)' },
                { keys: 'Shift + Alt + ← / →', cheatKey: 'bmMoveToCategory', fallback: 'Move the focused bookmark into the category beside it, in the order the page shows them (smart collections are skipped)', printFallback: 'Move bookmark to the next category' },
                { keys: 'Alt + ← / → on block title', cheatKey: 'bmMoveCategory', fallback: 'Move the focused category, widget or collection one place left or right', print: true, printFallback: 'Move block one place' },
                { keys: 'Shift + Alt + ← / → on block title', cheatKey: 'bmMoveBlockToPage', fallback: 'Move the focused category, widget or collection to the previous or next page; it lands last there, and Undo brings it back', print: true, printFallback: 'Move block to the previous / next page' },
                { keys: 'Tab on block title', cheatKey: 'bmTitleToHandle', fallback: 'Go from a category, widget or collection title to its //; Shift+Tab goes back' },
                { keys: 'Space on //', cheatKey: 'bmPickUpBlock', fallback: 'Pick up the focused category, widget or collection with Space; the arrows then move the landing box', print: true, printFallback: 'Pick up block, then arrows, W, Enter' },
                { keys: '← → ↑ ↓ while picked up', cheatKey: 'bmBlockArrows', fallback: 'Move the landing box one place sideways or one row up or down', printFallback: 'Move the landing box' },
                { keys: 'W while picked up', cheatKey: 'bmBlockWidth', fallback: 'Switch the landing box between one column and wide' },
                { keys: 'Enter / Esc while picked up', cheatKey: 'bmBlockDrop', fallback: 'Enter drops it where the box is; Esc cancels', printFallback: 'Enter drops, Esc cancels' },
                { keys: 'Esc', cheatKey: 'bmEscSearch', fallback: 'With the cursor on a bookmark the letters act on it; Esc, or ten idle seconds, hands them back to the search line', print: true, printFallback: 'Leave the grid to search' },
                { keys: 'M / D with rows ticked', cheatKey: 'bmBulkLetters', fallback: 'With several rows ticked: move or delete all of them; Ctrl/Cmd + Enter opens them, Ctrl/Cmd + C copies the links' },
                { keys: 'Ctrl/Cmd + Z after P or M', cheatKey: 'bmRowUndo', fallback: 'Undo the last pin or move while its notice shows' },
                { keys: 'Ctrl/Cmd + Z', cheatKey: 'bmBlockUndo', fallback: 'Undo the last block move, on this page or to another, while the notice shows', printFallback: 'Undo the last block move' },
                { keys: 'F2 on category', cheatKey: 'bmRenameCategoryKey', fallback: 'Rename the focused category header' },
                {
                    keys: 'W on block title',
                    cheatKey: 'bmCategoryWidth',
                    fallback: 'Spread the focused category across columns, or put it back',
                    print: true,
                    printFallback: 'Spread category across columns',
                },
                { keys: 'A / T / V / I on category title', cheatKey: 'bmCategoryLetters', fallback: 'On a focused category title: add a bookmark, find tags, switch rows and tiles, insert an icon (W spreads it)' },
                { keys: 'R / D / S on widget title', cheatKey: 'bmWidgetLetters', fallback: 'On a focused widget title: refresh now, duplicate, open its settings (W changes its width)' },
                { keys: 'Shift + F10 on category', cheatKey: 'bmCategoryMenuKey', fallback: 'Open the category menu — rename, spread, add or delete (the Menu key does the same)' },
                { keys: 'Delete on category', cheatKey: 'bmCategoryDeleteKey', fallback: 'Delete the focused category — confirm first; its bookmarks are kept' },
                { keys: 'S', cheatKey: 'bmShare', fallback: 'Share the focused bookmark, or copy its name and URL where no share sheet exists', print: true, printFallback: 'Share the focused bookmark — copies name + URL where there is no share sheet' },
                { keys: 'Q', cheatKey: 'bmQrCode', fallback: 'Show the focused bookmark as a QR code, to open it on a phone', print: true, printFallback: 'QR code of the focused bookmark' },
                { keys: 'Z', cheatKey: 'bmRemind', fallback: 'Remind me of the focused bookmark: pick a time' },
                { keys: 'O', cheatKey: 'bmRelated', fallback: 'Related links of the focused bookmark: the links that belong with it' },
                { keys: 'B', cheatKey: 'bmLabelAbove', fallback: 'Put a label above the focused bookmark, where its category is in manual order' },
                { keys: '↓ · arrows · Alt + ← / →', cheatKey: 'bmIconPicker', fallback: 'In the app icon picker: from the search into the grid, move over the icons, then the variant of the one you are on; Enter chooses', printFallback: 'Icon picker: grid, icons, variant' },
                { keys: 'L', cheatKey: 'bmService', fallback: 'Open the Service overview of the focused bookmark: health, container, timeline and logs in one popover' },
                { keys: 'W', cheatKey: 'bmWatchFeed', fallback: 'Watch the focused bookmark’s feed, or change or stop watching it', print: true, printFallback: 'Watch the bookmark’s feed' },
                { keys: 'R', cheatKey: 'bmRevealHealth', fallback: 'Open the focused bookmark in the Bookmarks view, on its Health tab', print: true, printFallback: 'Show in the Bookmarks view' },
                { keys: 'F', cheatKey: 'bmFilterTag', fallback: 'Filter the grid to the focused bookmark\u2019s tag; several tags open the picker', print: true },
                { keys: 'Ctrl + C', cheatKey: 'bmCopyUrl', fallback: 'Copy URL of focused bookmark (row flashes green)' },
                { keys: 'V', cheatKey: 'bmTogglePreview', fallback: 'Toggle hover preview card on focused bookmark' },
                { keys: 'Enter on "+ N more"', cheatKey: 'bmShowMoreToggle', fallback: 'Expand or collapse a long category — selection returns to the last bookmark above the toggle' },
                { keys: 'Delete', cheatKey: 'bmDelete', fallback: 'Delete focused bookmark — confirm in the popover beside it; with a selection open, deletes everything selected' },
                { keys: 'Right-click bookmark', cheatKey: 'bmContextMenu', fallback: 'Menu with open in new tab, copy URL, share, QR code, edit, pin, tags, move, checking, Show in list, select, delete (Shift + right-click for the browser menu)', printFallback: 'Row menu: open, copy, edit, tags, move, delete' },
                { keys: 'Double-click page tab', cheatKey: 'bmRenamePageTab', fallback: 'Rename page tab — also set emoji icon and colour dot' },
                { keys: 'Long-press category (~500 ms)', cheatKey: 'bmRenameCategory', fallback: 'Rename category header (not on sort buttons)' },
                { keys: 'Right-click category', cheatKey: 'bmCategoryMenu', fallback: 'Right-click a category header to rename, add, or delete it' },
                { keys: 'Drag left strip', cheatKey: 'bmDragReorder', fallback: 'Reorder a bookmark within or across categories' },
                { keys: 'Drag // in category or widget title', cheatKey: 'bmDragCategory', fallback: 'Move a category, widget or collection: the page holds still and a dashed box shows where it lands. Drop on the line between two columns for wide, in a column for one column; W or Shift switches; Esc cancels', print: true, printFallback: 'Drag // to move, drop on the column line for wide' },
            ],
        },
        /*
         * A block of its own, because a widget is a block of its own.
         *
         * The keys are the ones the grid and a category header already use --
         * that is the point of them -- but a reader looking for "how do I get
         * into that tile" will not find the answer under bookmark actions.
         */
        {
            id: 'sectionWidgets',
            titleKey: 'sectionWidgets',
            titleFallback: 'Widgets on the page',
            contextId: 'bookmarks',
            rows: [
                { keys: '↑ ↓ ← →', cheatKey: 'wgMove', fallback: 'Walk into a widget and through its rows, the same as through bookmarks — rows that do nothing are skipped', print: true, printFallback: 'Move through a widget\u2019s rows' },
                { keys: 'Enter', cheatKey: 'wgOpen', fallback: 'Do what clicking the row does — open Health on that figure, the inbox, the source', print: true },
                { keys: 'Ctrl/Cmd + Enter', cheatKey: 'wgOpenNewTab', fallback: 'Open the address a row stands for in a new tab, where it has one (the uptime rows do)' },
                { keys: 'Shift + F10 on row', cheatKey: 'wgRowMenu', fallback: 'Menu for the row and its widget — the row\u2019s own action first, then rename, width, close (right-click does the same)' },
                { keys: 'Shift + Home', cheatKey: 'wgHeader', fallback: 'Step from a widget row up to its header, where the widget\u2019s own keys act; on its top row, \u2191 does the same' },
                { keys: 'Enter / Space on header', cheatKey: 'wgFold', fallback: 'Fold the widget shut, or open it again; . folds every block on the page', print: true, printFallback: 'Fold a widget' },
                { keys: '← → Home End on tab', cheatKey: 'wgTabs', fallback: 'Move between the tabs of a Tabs widget: ← and → one tab, Home the first, End the last', print: true, printFallback: 'Switch tab in a Tabs widget' },
                { keys: 'F2 on widget', cheatKey: 'wgRename', fallback: 'Rename the widget — an empty name falls back to the type\u2019s own', print: true, printFallback: 'Rename widget' },
                { keys: 'W on widget', cheatKey: 'wgWidth', fallback: 'One column or two, the same key a category uses for its width', print: true, printFallback: 'Widget across two columns' },
                { keys: 'Delete on widget', cheatKey: 'wgClose', fallback: 'Close the widget — it keeps its settings, and Config → Widgets switches it back on', print: true, printFallback: 'Close widget (Config → Widgets brings it back)' },
                { keys: 'Long-press widget title', cheatKey: 'wgRenameHold', fallback: 'Rename it with the pointer, as on a category header (double-click does the same)' },
                { keys: 'Ctrl/Cmd + Enter in a note', cheatKey: 'wgNoteSave', fallback: 'Save the note you are writing in a Notes widget', print: true, printFallback: 'Save a note' },
                { keys: 'Escape in a note', cheatKey: 'wgNoteCancel', fallback: 'Leave the note without saving the edit' },
            ],
        },
        // A mode of its own rather than more bookmark actions: every row here acts
        // on the selection, not on the focused bookmark, and the keys mean nothing
        // until one is open.
        {
            id: 'sectionMultiSelect',
            titleKey: 'sectionMultiSelect',
            titleFallback: 'Selecting several bookmarks',
            contextId: 'bookmarks',
            rows: [
                { keys: 'x', cheatKey: 'msToggleRow', fallback: 'Tick the focused bookmark and move to the next — so a run of rows is x-x-x', print: true, printFallback: 'Tick bookmark and advance' },
                { keys: 'X', cheatKey: 'msSelectCategory', fallback: 'Tick every bookmark in the focused category', print: true, printFallback: 'Tick whole category' },
                { keys: 'Shift + ↑ / ↓', cheatKey: 'msExtendRange', fallback: 'Extend the selection a row at a time' },
                { keys: 'Ctrl/Cmd + A', cheatKey: 'msSelectAll', fallback: 'Tick every bookmark currently on screen' },
                { keys: 'Alt + click', cheatKey: 'msCtrlClick', fallback: 'Add or remove a single bookmark with the mouse' },
                { keys: 'Shift + click', cheatKey: 'msShiftClick', fallback: 'Extend the selection to the clicked bookmark' },
                { keys: 'Click', cheatKey: 'msPlainClick', fallback: 'With a selection open, a plain click clears it instead of opening the bookmark' },
                { keys: 'Esc', cheatKey: 'msClear', fallback: 'Clear the selection' },
                { keys: 'Delete', cheatKey: 'msDelete', fallback: 'Delete everything selected — one confirmation for the whole set; recoverable from the trash' },
            ],
        },
        {
            id: 'sectionLibraryView',
            titleKey: 'sectionLibraryView',
            titleFallback: 'Bookmarks view',
            contextId: 'library',
            when: (ctx) => ctx.configEnabled,
            print: true,
            rows: [
                { keys: 'j / k', cheatKey: 'lvMove', fallback: 'Move through the list', print: true },
                { keys: 'Enter / o', cheatKey: 'lvOpen', fallback: 'Open the bookmark under the cursor', print: true },
                { keys: 'i', cheatKey: 'lvPanel', fallback: 'Open or close the side panel', print: true },
                { keys: '1 / 2 / 3 / 4  ·  [ / ]', cheatKey: 'lvPanelTabs', fallback: 'Details, Health, Usage or Tests in the side panel' },
                { keys: 'e', cheatKey: 'lvEdit', fallback: 'Edit in the full dialog, as on the dashboard', print: true },
                { keys: 'x / Shift + X', cheatKey: 'lvSelect', fallback: 'Select a row / a range of rows' },
                { keys: 'Ctrl/Cmd + A', cheatKey: 'lvSelectAll', fallback: 'Select every bookmark shown' },
                { keys: 'd', cheatKey: 'lvDelete', fallback: 'Delete the bookmark (undo is offered)' },
                { keys: 'g / End', cheatKey: 'lvFirstLast', fallback: 'First / last row' },
                { keys: '/', cheatKey: 'lvSearch', fallback: 'Search the list', print: true },
                { keys: 't', cheatKey: 'lvTags', fallback: 'Edit the tags of the bookmark in the side panel' },
                { keys: 'm / p / f', cheatKey: 'lvRowLetters', fallback: 'Move (the side panel, on its Page field) / pin or unpin / filter the list by the bookmark\'s tag' },
                { keys: 'y / #', cheatKey: 'lvFindTags', fallback: 'Find tags for the bookmark / for its category' },
                { keys: 'b / w', cheatKey: 'lvOnlyCategoryPage', fallback: 'Show only the bookmark\'s category / its page' },
                { keys: 'v', cheatKey: 'lvHealthDetails', fallback: 'Health details of the bookmark' },
                { keys: 'Ctrl/Cmd + Enter  ·  Ctrl/Cmd + C', cheatKey: 'lvNewTabCopy', fallback: 'Open in a new tab / copy the address, as on the dashboard' },
                { keys: 's / q', cheatKey: 'lvShareQr', fallback: 'Share the bookmark / show it as a QR code' },
                { keys: 'u', cheatKey: 'lvWorkThrough', fallback: 'Work through the list one bookmark at a time', print: true },
                { keys: 'h', cheatKey: 'lvCollectionHealth', fallback: 'Collection health: score, what is wrong, monitors and trend', print: true },
                { keys: 'l', cheatKey: 'lvHealthLarge', fallback: 'That bookmark\'s health in large: uptime, response time, every check' },
                { keys: 'Shift + H', cheatKey: 'lvLegend', fallback: 'Show or hide the key legend under the list, as on the dashboard' },
                { keys: 'Shift + S', cheatKey: 'lvModeStrip', fallback: 'Show or hide the mode strip beside the page name, in every view' },
                { keys: 'a', cheatKey: 'lvAddSuggested', fallback: 'Add the suggested tag to the bookmark under the cursor' },
                { keys: '← / →  ·  + / −  ·  0 (a chart)', cheatKey: 'lvChart', fallback: 'On a focused chart: walk the readings (Shift for ten), zoom in or out around one, 0 for the whole range', printFallback: 'A chart: walk, zoom, whole range' },
                { keys: 'r', cheatKey: 'lvRecheck', fallback: 'Re-check the bookmark now' },
                { keys: 'c', cheatKey: 'lvChecking', fallback: 'Its checking, in the Health tab' },
                { keys: 'n / z', cheatKey: 'lvIgnoreSnooze', fallback: 'Ignore / snooze what the report says about it' },
                { keys: 'Shift + F10', cheatKey: 'lvMenu', fallback: 'The row menu (the Menu key does the same)' },
                { keys: 'Esc', cheatKey: 'lvEsc', fallback: 'Clear the selection, close the panel, then leave the view' },
            ],
        },
        {
            id: 'sectionTagView',
            titleKey: 'sectionTagView',
            titleFallback: 'Tag view',
            contextId: 'tag-view',
            print: true,
            rows: [
                { keys: 'j / k  ·  ↑ / ↓  ·  g / G', cheatKey: 'tvMove', fallback: 'Move through the rows / first or last row', print: true },
                { keys: 'Enter', cheatKey: 'tvOpen', fallback: 'Open the bookmark under the cursor', print: true },
                { keys: 'i', cheatKey: 'tvPanel', fallback: 'Open or close the side panel' },
                { keys: 'x', cheatKey: 'tvSelect', fallback: 'Select a row, for the bulk actions' },
                { keys: 'e', cheatKey: 'tvEdit', fallback: 'Edit the bookmark' },
                { keys: 'a', cheatKey: 'tvAddTags', fallback: 'Add the suggested tags to the bookmark under the cursor', print: true },
                { keys: '/', cheatKey: 'tvSearch', fallback: 'Search within these bookmarks' },
                { keys: 'p / t / m', cheatKey: 'tvRowKeys', fallback: 'On a row, as on the dashboard: pin, tags, move' },
                { keys: 'd / c / r / s / q / w', cheatKey: 'tvRowKeysMore', fallback: 'On a row: delete, check mode, show in list, share, QR code, watch feed' },
                { keys: 'Ctrl/Cmd + Enter', cheatKey: 'tvNewTab', fallback: 'Open the row in a new tab' },
                { keys: 'Shift + H', cheatKey: 'tvLegend', fallback: 'Show or hide the key legend, as on the dashboard' },
                { keys: 'Shift + S', cheatKey: 'tvModeStrip', fallback: 'Show or hide the mode strip beside the page name, in every view' },
                { keys: 'Delete', cheatKey: 'tvDelete', fallback: 'Delete the bookmark (undo is offered)' },
                { keys: 'Ctrl + C', cheatKey: 'tvCopyUrl', fallback: 'Copy the URL of the row under the cursor' },
                { keys: 'Esc', cheatKey: 'tvEsc', fallback: 'Close the panel, clear the selection, then leave the view', print: true },
            ],
        },
        {
            id: 'sectionInboxView',
            titleKey: 'sectionInboxView',
            titleFallback: 'Inbox view',
            contextId: 'inbox',
            when: (ctx) => ctx.inboxEnabled,
            legend: LEGEND_SOURCES.INBOX_VIEW,
            print: true,
            // The inline legend under the feed also shows a `dblclick` row, which
            // is a mouse gesture rather than a shortcut. It stays out of the cheat
            // sheet, matching what the modal has always listed.
        },
        {
            id: 'sectionInboxTriage',
            titleKey: 'sectionInboxTriage',
            titleFallback: 'Inbox triage',
            contextId: 'inbox-triage',
            when: (ctx) => ctx.inboxEnabled,
            legend: LEGEND_SOURCES.INBOX_TRIAGE,
            print: true,
        },
        {
            id: 'sectionDockerView',
            titleKey: 'sectionDockerView',
            titleFallback: 'Containers view',
            contextId: 'docker',
            when: (ctx) => ctx.dockerEnabled,
            print: true,
            rows: [
                { keys: 'j / k  ·  ↑ / ↓', cheatKey: 'dkMove', fallback: 'Move through the containers', print: true },
                { keys: 'Enter', cheatKey: 'dkOpen', fallback: 'Open the container\'s side panel', print: true },
                { keys: '/', cheatKey: 'dkSearch', fallback: 'Search the containers' },
                { keys: 'x / Space', cheatKey: 'dkSelect', fallback: 'Tick or untick the selected container, for the selection bar' },
                { keys: 'Shift+↑ / ↓', cheatKey: 'dkSelectRange', fallback: 'Tick the containers you move over' },
                { keys: 'Ctrl/Cmd+A', cheatKey: 'dkSelectAll', fallback: 'Tick every container the filter shows; again to clear' },
                { keys: 's / r / p', cheatKey: 'dkRun', fallback: 'Start or stop / restart / pause the selected container', print: true },
                { keys: 'u', cheatKey: 'dkUpdate', fallback: 'Update the selected container', print: true },
                { keys: 'd / ⌫ / Delete', cheatKey: 'dkRemove', fallback: 'Remove the selected container, or the ticked ones (asks first)' },
                { keys: 'l', cheatKey: 'dkLogs', fallback: 'The logs window of the selected container, following live', print: true },
                { keys: '← / →  ·  + / −  ·  0 (a chart)', cheatKey: 'dkChart', fallback: 'On a chart in Resources: walk the readings (Shift for ten), zoom in or out around one, 0 for the whole hour', printFallback: 'A chart: walk, zoom, whole hour' },
                { keys: 'm', cheatKey: 'dkMute', fallback: 'Mute or unmute the selected container\u2019s notices' },
                { keys: '[ / ]', cheatKey: 'dkDisk', fallback: 'Switch between the container list and Disk', print: true },
                { keys: 'w / y', cheatKey: 'dkWebCopy', fallback: 'Open the container\'s web UI / copy its ID' },
                { keys: 'Ctrl/Cmd + C', cheatKey: 'dkCopyName', fallback: 'Copy the selected container\'s name' },
                { keys: 'Shift + H', cheatKey: 'dkLegend', fallback: 'Show or hide the key legend, as on the dashboard' },
                { keys: 'Shift + S', cheatKey: 'dkModeStrip', fallback: 'Show or hide the mode strip beside the page name, in every view' },
                { keys: 'Esc', cheatKey: 'dkEsc', fallback: 'Clear the selection, close the panel, then leave the view' },
            ],
        },
        {
            id: 'sectionGlancesView',
            titleKey: 'sectionGlancesView',
            titleFallback: 'Glances view',
            contextId: 'glances',
            when: (ctx) => ctx.glancesEnabled,
            rows: [
                { keys: 'o / p / c / d / n / i / h / a / m', cheatKey: 'glSection', fallback: 'Open Overview, Processes, Containers, Disks, Network, Insights, History, Alerts or Hosts (m, with several hosts)', print: true, printFallback: 'Switch section (m: Hosts)' },
                { keys: '[ / ]', cheatKey: 'glStep', fallback: 'The previous or next section' },
                { keys: ', / .', cheatKey: 'glRange', fallback: 'On a graph under the pointer: a shorter or longer range' },
                { keys: 'r', cheatKey: 'glRefresh', fallback: 'Read the host now' },
                { keys: '/', cheatKey: 'glSearch', fallback: 'Search the processes' },
                { keys: 'Esc', cheatKey: 'glEsc', fallback: 'Close the side panel, then leave the view' },
                { keys: 'Shift + H', cheatKey: 'glLegend', fallback: 'Show or hide the key legend, as on the dashboard' },
                { keys: 'Shift + S', cheatKey: 'glModeStrip', fallback: 'Show or hide the mode strip beside the page name, in every view' },
            ],
        },
        {
            id: 'sectionBell',
            titleKey: 'sectionBell',
            titleFallback: 'Notifications bell',
            contextId: 'bell',
            rows: [
                { keys: 'Shift + N', cheatKey: 'bellToggle', fallback: 'Open the notifications bell; the same key closes it' },
                { keys: 'Tab', cheatKey: 'bellTab', fallback: 'Move between the rows and their buttons; Enter or Space presses one' },
                { keys: 'Esc', cheatKey: 'bellEsc', fallback: 'Close the bell' },
            ],
        },
        {
            id: 'sectionConfigView',
            titleKey: 'sectionConfigView',
            titleFallback: 'Config view',
            contextId: 'config',
            when: (ctx) => ctx.configEnabled,
            rows: [
                { keys: '1–9', cheatKey: 'cvSectionJump', fallback: 'Switch to a bookmark page (1–9)' },
                { keys: 'j / k', cheatKey: 'cvSectionJk', fallback: 'Previous / next section in the left rail', print: true, printFallback: 'Previous / next section' },
                { keys: 'g / End', cheatKey: 'cvSectionFirstLast', fallback: 'Jump to the first / last section' },
                { keys: '← / → (section rail)', cheatKey: 'cvSectionRail', fallback: 'Move between sections when the section rail is focused (↑ / ↓ on desktop)' },
                { keys: 'Alt + ← / →', cheatKey: 'cvSubTab', fallback: 'Previous / next sub-tab in the current section' },
                { keys: '[ / ]', cheatKey: 'cvSubTabBrackets', fallback: 'Previous / next sub-tab in the current section', print: true, printFallback: 'Previous / next sub-tab' },
                { keys: '← / → (sub-tabs)', cheatKey: 'cvSubTabRail', fallback: 'Move between sub-tabs when a sub-tab strip is focused' },
                { keys: '← / → (choice row)', cheatKey: 'cvChoiceRow', fallback: 'Move between options in a choice group; Space selects' },
                { keys: 'Home / End (slider)', cheatKey: 'cvRangeHomeEnd', fallback: 'Jump to min or max on a focused opacity or intensity slider' },
                { keys: '↑ / ↓ (list rows)', cheatKey: 'cvListMove', fallback: 'Move between rows of a list, with focus in the list or on the page — the Structure lists, Finders, Tags, Widgets and Custom themes' },
                { keys: 'Enter / Space (list row)', cheatKey: 'cvListEdit', fallback: 'Focus the first field in the selected list row' },
                { keys: 'g / End (list row)', cheatKey: 'cvListFirstLast', fallback: 'Jump to the first / last row in one of those lists' },
                { keys: '/ (Bookmarks → Tags)', cheatKey: 'cvListFilter', fallback: 'Focus the tag filter while on the Tags sub-tab' },
                { keys: 'j / k (list page)', cheatKey: 'cvListJk', fallback: "Move between rows on a list page (Structure, Finders, Tags, Widgets, Custom themes, Watch feeds); j / k are the rows' keys there" },
                { keys: 'e / y / d / u / n / t / s / c / w / h / x / r / o (list row)', cheatKey: 'cvListLetters', fallback: "On a list row: e edit, y duplicate, d delete; u / n move a page or theme, t page template, s theme export or widget settings, c a tag's colour, w spread a category, h widget shown, x select, r restore, o download a backup" },
                { keys: 'Alt + ↑ / ↓', cheatKey: 'cvSectionAlt', fallback: 'Alt + ↑ / ↓ steps through the sections from any page, including list pages' },
                { keys: 'j / k / m / p / d (Watch feeds)', cheatKey: 'cvFeedKeys', fallback: 'Watch feeds: j / k move, Enter details, m mute, p pause, d stop watching, Esc drops the cursor' },
                { keys: 'Ctrl/Cmd + A (Bookmarks)', cheatKey: 'cvSelectAll', fallback: 'In the Bookmarks list: tick every bookmark the filters show' },
                { keys: 'e / d / u / n (Status page)', cheatKey: 'cvStatusPageLetters', fallback: 'Status page, on a service row or a group grip: e names it, d removes it, u / n move it up / down' },
                { keys: 'Shift + H', cheatKey: 'cvLegendToggle', fallback: 'Show or hide the key legend of this page' },
                { keys: 'Shift + S', cheatKey: 'cvModeStrip', fallback: 'Show or hide the mode strip beside the page name, in every view' },
                { keys: '?', cheatKey: 'cvCheatSheet', fallback: 'Open this sheet: keys and help for the page you are on' },
                { keys: 'Ctrl/Cmd + Shift + K', cheatKey: 'cvSettingsJump', fallback: 'Find a setting, section, or help topic', print: true, printFallback: 'Find a setting' },
                { keys: ', / <', cheatKey: 'cvClose', fallback: 'Open config from anywhere; Esc leaves it', print: true, printKeys: ', / <', printFallback: 'Open config' },
                { keys: 'Esc', cheatKey: 'cvEsc', fallback: 'Close bookmark editor, clear list selection, or exit config', print: true, printFallback: 'Close editor or exit config' },
            ],
        },
        {
            // The theme browser (Shift + A) is a panel over any view, so it
            // has no context of its own to lead with.
            id: 'sectionThemeBrowser',
            titleKey: 'sectionThemeBrowser',
            titleFallback: 'Theme browser',
            when: (ctx) => ctx.configEnabled,
            print: true,
            rows: [
                { keys: '← / →', cheatKey: 'tbTabs', fallback: 'Previous / next tab — Themes, Backdrop, Surface, Headers, Layout, Looks', print: true, printFallback: 'Previous / next tab' },
                { keys: '↑ ↓ ← → (theme card)', cheatKey: 'tbWalk', fallback: 'Walk the grid of theme cards, each previewed on the page as focus lands on it; ↑ from the top row goes back to the search field', printKeys: '↑ ↓ ← →', printFallback: 'Walk the theme cards, previewing each' },
                { keys: 'Enter / Space (theme card)', cheatKey: 'tbPick', fallback: 'Choose the focused theme; nothing is stored until Apply', print: true, printKeys: 'Enter', printFallback: 'Choose the focused theme' },
                { keys: 'e (theme card)', cheatKey: 'tbEdit', fallback: 'Edit the focused theme, or recolour a packaged one, in the panel', print: true, printKeys: 'e', printFallback: 'Edit or recolour the focused theme' },
                { keys: '\\ (hold)', cheatKey: 'tbCompare', fallback: 'Show the look from before the browser opened, for as long as you hold it', print: true, printKeys: '\\', printFallback: 'Compare with before (hold)' },
                { keys: '← / → (left edge)', cheatKey: 'tbWiden', fallback: 'On the panel\u2019s left edge: wider or narrower (Shift for bigger steps); Home gives the default width, End the widest', print: true, printFallback: 'Widen or narrow the panel' },
                { keys: '⌘/Ctrl + Enter', cheatKey: 'tbApply', fallback: 'Apply: keep the theme, the look and any colour changes', print: true, printFallback: 'Apply' },
                { keys: 'Esc', cheatKey: 'tbEsc', fallback: 'Cancel: put back everything changed in the browser and close it', print: true, printFallback: 'Cancel and close' },
            ],
        },
        {
            id: 'sectionSearchModes',
            titleKey: 'sectionSearchModes',
            titleFallback: 'Search modes',
            rows: [
                {
                    keys: 'type',
                    cheatKey: 'smTypeToFilter',
                    fallback: 'Just type — letters go to the search line and narrow the list. Nothing opens until Enter',
                    print: true,
                    printFallback: 'Type to filter the list',
                },
                {
                    keys: 'Enter',
                    cheatKey: 'smEnterOpens',
                    fallback: 'Open the top result. A bookmark shortcut is an exact match, so its letters + Enter open it',
                    print: true,
                    printFallback: 'Open the top result',
                },
                { keys: '>', cheatKey: 'smRegularSearch', fallback: 'Regular search — filter bookmarks on current page by name', print: true, printFallback: 'Search' },
                // Web search: only listed with an engine on, where the keys do something.
                { keys: 'Shift + Enter', cheatKey: 'smWebSearch', fallback: 'Search the web for what you typed, in the panel', printFallback: 'Search the web for what you typed', when: (ctx) => ctx.webSearchOn },
                { keys: 'Shift + ← / →', cheatKey: 'smWebCategory', fallback: 'Web results: the previous or next category (Web, News, Video…)', printFallback: 'Web results: previous or next category', when: (ctx) => ctx.webSearchOn },
                { keys: 'Alt + Enter', cheatKey: 'smWebOpenBookmark', fallback: 'Web results: open your own bookmark for that site instead', printFallback: 'Web result: open your own bookmark', when: (ctx) => ctx.webSearchOn },
                {
                    keys: 'Shift + X (no row selected)',
                    cheatKey: 'smToggleSearchMode',
                    fallback: 'Switch search mode — whether letters find names or shortcuts; the same setting as Behavior → Keyboard & search, changed where you are standing',
                    print: true,
                    printFallback: 'Switch search mode',
                },
                {
                    keys: '/',
                    cheatKey: 'smTagCloudSlash',
                    fallback: 'Open tag word cloud (desktop); arrow keys select tag or clear filter, Enter apply, Esc close; inside the search overlay it searches the other way instead',
                    when: (ctx) => ctx.tagCloudShortcutVisible,
                },
                { keys: '@', cheatKey: 'smGlobalSearch', fallback: 'Global search — fuzzy search across all pages at once; result shows page name as context' },
                { keys: ':', cheatKey: 'smCommandPalette', fallback: 'Command palette — 5 collapsible groups at lone : ; recent commands at top; toggles stay open after Enter', print: true, printFallback: 'Commands' },
                { keys: '!', cheatKey: 'smFinders', fallback: 'Finders — e.g. ! g query to search Google', print: true, printFallback: 'Finders' },
                { keys: '=', cheatKey: 'smAssistant', fallback: 'AI Assistant — ask a question; latest conversations at a lone =', print: true, printFallback: 'Assistant' },
                { keys: '#', cheatKey: 'smTagMode', fallback: 'The tags — # opens the palette on the tags, from the dashboard or at the start of the palette (/ works inside it too); #tag and tag are the same, in any search (mail #work = mail tag:work); join tags with AND or OR (AND first), e.g. docker AND linux OR news; the words are the same in every language', print: true, printFallback: 'Tags: AND / OR' },
                { keys: '*', cheatKey: 'smRecentPanel', fallback: 'Recent bookmarks panel', print: true, printFallback: 'Recent bookmarks' },
                { keys: '[ / ] or Page Up / Page Down (recent)', cheatKey: 'smRecentPages', fallback: 'Recent bookmarks — an earlier or later page of ten' },
                { keys: 'mode chips', cheatKey: 'smModeChips', fallback: 'Click › search · : commands · ! finders · = assistant at the top of the overlay to switch mode instantly', printFallback: 'Click ›, :, ! or = to switch mode' },
                { keys: '→ / ← (bookmark result)', cheatKey: 'smResultActions', fallback: 'On a bookmark result, unfold its actions — open, open in a new tab, copy URL, edit, show in list, move; ← or Esc folds them' },
                { keys: '← / → (chip row)', cheatKey: 'smEmptyStateChips', fallback: 'Empty overlay — with a recent-search or recent-command chip row highlighted, cycle chips and Enter applies' },
                { keys: 'category: / tag: / page: / status: / host:', cheatKey: 'smFieldFilters', fallback: 'Filter results by field directly in the search bar; status: also takes untagged, tagged, noted, unnoted; host: (or site:) takes part of a web address' },
                { keys: 'added:<30d / opened:>90d', cheatKey: 'smAgeRanges', fallback: 'A range instead of a word: < newer, > older, in d, w, m or y; opened:>90d includes what was never opened' },
                { keys: '-tag: / -category: / -status:', cheatKey: 'smNegatedFilters', fallback: 'A leading minus excludes instead of selects, on every filter key' },
            ],
        },
        {
            id: 'sectionCommandsBookmarks',
            // On paper the four command groups are one list: a heading for every
            // three rows costs more page than the rows do.
            printTitle: 'Command palette  ( : )',
            titleKey: 'sectionCommandsBookmarks',
            titleFallback: 'Commands — bookmarks',
            rows: [
                { keys: ':new / :add', cheatKey: 'cbNew', fallback: 'Open new-bookmark modal (+ / Ctrl+Shift+A) or quick-add omnibox (&)' },
                { keys: ':note', printOmit: true, cheatKey: 'cbNote', fallback: 'Edit note on the focused bookmark' },
                { keys: ':move / :edit / :copy', cheatKey: 'cbMoveEditCopy', fallback: 'Move, inline-edit, or copy URL of the keyboard-selected bookmark' },
                { keys: ':pin / :unpin', printOmit: true, cheatKey: 'cbPin', fallback: 'Toggle pin flag on the focused bookmark' },
                { keys: ':pin tonight / weekend / week', printOmit: true, cheatKey: 'cbPinFor', fallback: 'Pin the focused bookmark for a while; it goes back to normal when the time is up' },
                { keys: ':tag', cheatKey: 'cbTagList', fallback: 'List all tags in the command palette (dashboard layout unchanged)' },
                { keys: ':tag <name>', printOmit: true, cheatKey: 'cbTagBrowse', fallback: 'Browse bookmarks by tag in the palette — :tag work or :tag:work' },
                { keys: ':tag +name / :tag -name', printOmit: true, cheatKey: 'cbTagMutate', fallback: 'Add or remove a tag on the focused bookmark — :tag +name / :tag -name' },
                { keys: ':category / :cat', cheatKey: 'cbCategory', fallback: 'Jump to a category or smart collection by number or name' },
                { keys: ':category new <name>', printOmit: true, cheatKey: 'cbCategoryNew', fallback: 'Create a category on the current page (c does the same)' },
                { keys: ':filter <tag> / :filter clear', cheatKey: 'cbFilter', fallback: 'Open the tag view for a tag, or clear it' },
                { keys: ':remove', printOmit: true, cheatKey: 'cbRemove', fallback: 'Delete the focused bookmark' },
                { keys: ':find <text> / :find clear', cheatKey: 'cbFind', fallback: 'Filter bookmark tiles on the current page — :find clear removes the filter' },
                { keys: ':open all / :open pinned', cheatKey: 'cbOpenAll', fallback: 'Open every bookmark or pinned bookmarks on the current page (capped at 15)' },
                { keys: ':open tag <name> / :open category <name>', printOmit: true, cheatKey: 'cbOpenTagCat', fallback: 'Open bookmarks matching a tag or category on the current page' },
                { keys: ':open last [n]', printOmit: true, cheatKey: 'cbOpenLast', fallback: 'Open the N most recently opened bookmarks on this page (default 5, max 50; tab batch capped at 15; :open recent is an alias)' },
                { keys: ':goto <url or domain>', cheatKey: 'cbGoto', fallback: 'Navigate directly — full URLs open as-is, bare domains get https:// prepended' },
                { keys: ':goto config / stats / health / docker', printOmit: true, cheatKey: 'cbGotoNav', fallback: 'Quick navigation to config, stats, the Bookmarks view on broken ones, or Containers' },
                { keys: ':goto cat:<name> / :goto #<tag>', cheatKey: 'cbGotoRandom', fallback: 'Open a random bookmark from a category on this page, or with a tag on any page', printFallback: 'Open a random bookmark from a category or tag' },
                { keys: ':duplicate / :duplicates', cheatKey: 'cbDuplicates', fallback: 'Find bookmarks with duplicate URLs across all pages (opens the Bookmarks view on duplicates)', printFallback: 'Find duplicate URLs across all pages' },
                { keys: ':history / :history clear', printOmit: true, cheatKey: 'cbHistory', fallback: 'Browse recent searches from the command bar / wipe all search history' },
                { keys: ':checkup', printOmit: true, cheatKey: 'cbCheckup', fallback: 'A round through what is worth tidying — broken, doubled and unused bookmarks, empty categories, widgets that fail' },
                { keys: ':stale <days>', printOmit: true, cheatKey: 'cbStale', fallback: 'Show bookmarks not opened in <days> days (default 30)' },
                { keys: ':health [filter]', cheatKey: 'caHealth', fallback: 'Open the Bookmarks view on a health filter — broken / duplicate / stale; refresh re-scans' },
                { keys: ':health page [n]', printOmit: true, cheatKey: 'cbHealthPage', fallback: 'Open the Bookmarks view on one page' },
                { keys: ':save / :saved', printOmit: true, cheatKey: 'cbSave', fallback: 'Save the current search query / show saved searches' },
            ],
        },
        {
            id: 'sectionCommandsNavigation',
            printMergeInto: 'sectionCommandsBookmarks',
            titleKey: 'sectionCommandsNavigation',
            titleFallback: 'Commands — navigation',
            rows: [
                { keys: ':page', cheatKey: 'cnPage', fallback: 'Switch page by name or number — palette stays open, ✓ on current page' },
                { keys: ':page new <name>', printOmit: true, cheatKey: 'cnPageNew', fallback: 'Create a page and go to it (n in the page overview does the same)' },
                { keys: ':inbox', cheatKey: 'cnInbox', fallback: 'Open Inbox (Shift + I)', print: true },
                { keys: ':docker [name]', cheatKey: 'cnDocker', fallback: 'Open Containers, or find a container and start, stop or update it from the palette' },
                { keys: ':glances [section]', cheatKey: 'cnGlances', fallback: 'Open the Glances page or one of its sections; :glances host, record, pause, resume, track and untrack change what it shows or records', when: (ctx) => ctx.glancesEnabled },
                { keys: ':inbox triage', printOmit: true, cheatKey: 'cnInboxTriage', fallback: 'Triage inbox items one by one' },
                { keys: ':recent', cheatKey: 'cnRecent', fallback: 'Open recent bookmarks modal (same as *)' },
                { keys: ':remind', cheatKey: 'cnRemind', fallback: 'Set a reminder on a bookmark (:remind tomorrow, :remind clear)' },
                { keys: ':related', cheatKey: 'cnRelated', fallback: 'List the links that belong with a bookmark' },
                { keys: ':overview', printOmit: true, cheatKey: 'cnOverview', fallback: 'Open page overview with bookmark counts (same as Shift+P)' },
                { keys: ':cheat / :help', cheatKey: 'cnCheat', fallback: 'Open keyboard cheat sheet (same as ? or F1)', print: true, printFallback: 'Open cheat sheet' },
                { keys: ':whatsnew', printOmit: true, cheatKey: 'cnWhatsnew', fallback: "Open what's new release notes" },
                { keys: ':digest', printOmit: true, cheatKey: 'cnDigest', fallback: 'Open the latest weekly digest' },
                { keys: ':reload', printOmit: true, cheatKey: 'cnReload', fallback: 'Reload the dashboard' },
                { keys: ':config [section]', cheatKey: 'cnConfig', fallback: 'Open config or a tab — bookmarks, backups, stats, …', print: true, printKeys: ':config', printFallback: 'Open config' },
            ],
        },
        {
            id: 'sectionCommandsAppearance',
            printMergeInto: 'sectionCommandsBookmarks',
            titleKey: 'sectionCommandsAppearance',
            titleFallback: 'Commands — appearance',
            rows: [
                { keys: ':layout <preset>', cheatKey: 'caLayout', fallback: 'Switch layout — default / compact / cards / masonry / list / launcher' },
                { keys: ':layoutversion <mode>', printOmit: true, cheatKey: 'caLayoutversion', fallback: 'Switch layout version — classic / modern / toggle (not the same as :layout presets)' },
                { keys: ':theme <name>', cheatKey: 'caTheme', fallback: 'Switch colour theme' },
                { keys: ':density <mode>', printOmit: true, cheatKey: 'caDensity', fallback: 'Change density — comfortable / compact / dense' },
                { keys: ':columns <n>', cheatKey: 'caColumns', fallback: 'Set number of columns (1–8)' },
                { keys: ':fontsize <size>', printOmit: true, cheatKey: 'caFontsize', fallback: 'Change font size' },
                { keys: ':favicons on/off', cheatKey: 'caFavicons', fallback: 'Toggle favicons on/off' },
                { keys: ':favicons fetch', printOmit: true, cheatKey: 'caFaviconsFetch', fallback: 'Re-download every bookmark icon across all pages (replaces existing icons)' },
                { keys: ':preview on/off', printOmit: true, cheatKey: 'caPreview', fallback: 'Toggle hover preview cards' },
                { keys: ':packed on/off', printOmit: true, cheatKey: 'caPacked', fallback: 'Toggle packed (variable-width) columns' },
                { keys: ':sort <method>', printOmit: true, cheatKey: 'caSort', fallback: 'Sort focused category (shows category name) — order / az / recent' },
                { keys: ':dark / :title / :lang', printOmit: true, cheatKey: 'caDisplayToggles', fallback: 'Toggle dark mode, dashboard title visibility, or UI language' },
                { keys: ':animations / :status / :opacity', printOmit: true, cheatKey: 'caDisplayMore', fallback: 'Toggle animations, status monitor, or background opacity' },
                { keys: ':heat [on / off]', cheatKey: 'caHeat', fallback: 'Tint the rows by how often they were opened in the last 90 days; nothing is saved', printFallback: 'Usage heat on the rows' },
                { keys: ':collections', printOmit: true, cheatKey: 'caCollections', fallback: 'Toggle smart collections (today, recent, stale, most used)' },
            ],
        },
        {
            id: 'sectionCommandsTools',
            printMergeInto: 'sectionCommandsBookmarks',
            titleKey: 'sectionCommandsTools',
            titleFallback: 'Commands — tools',
            rows: [
                { keys: ':backup / :export', cheatKey: 'ctBackup', fallback: 'Open config backups or download a ZIP backup immediately' },
                { keys: ':postcard', cheatKey: 'ctPostcard', fallback: 'Share this page as a picture to copy or save, with addresses, notes and widget text hidden on request' },
                { keys: ':share / :import', cheatKey: 'ctSharePage', fallback: 'Share this page as a template file / import one as a new page', printFallback: 'Share or import a page template' },
                { keys: ':trash', cheatKey: 'ctTrash', fallback: 'Open the trash — deleted bookmarks, pages and categories wait 30 days', print: true, printFallback: 'Open the trash' },
                { keys: ':metadata', printOmit: true, cheatKey: 'ctMetadata', fallback: 'Open the Bookmarks view on missing previews, or Config → Bookmarks' },
                { keys: ':monitor off', printOmit: true, cheatKey: 'ctMonitor', fallback: 'Turn availability checking off for every bookmark at once (asks for confirmation first)' },
                { keys: ':telemetry on / off', printOmit: true, cheatKey: 'ctTelemetry', fallback: 'Turn privacy-friendly analytics on or off (same as Config → General → Advanced → Privacy; reloads the page)' },
            ],
        },
        {
            id: 'sectionFeedNews',
            titleKey: 'sectionFeedNews',
            titleFallback: 'The news (watched feeds)',
            rows: [
                { keys: 'j / k', cheatKey: 'fnMove', fallback: 'In the news: the next or previous item (on the front page, the next or previous row)', print: true, printFallback: 'In the news: next / previous item' },
                { keys: '← / →', cheatKey: 'fnStep', fallback: 'In an article: the previous or next item' },
                { keys: 'Esc', cheatKey: 'fnClose', fallback: 'Close the news at once; the Index button goes back to the front page' },
            ],
        },
        {
            id: 'sectionOther',
            titleKey: 'sectionOther',
            titleFallback: 'Other',
            rows: [
                { keys: '? or F1', cheatKey: 'otCheatSheet', fallback: 'This cheat sheet', print: true, printKeys: '? / F1', printFallback: 'Keyboard cheat sheet', printSection: 'sectionNavigation', printAt: 6 },
                { keys: '★ (corner button)', cheatKey: 'otWhatsNew', fallback: "Open what's new release notes" },
                { keys: 'Ctrl + V (dashboard)', cheatKey: 'otPasteUrlDashboard', fallback: 'Paste URL anywhere on the dashboard to quick-add a bookmark' },
                { keys: 'config → Help → Keyboard', cheatKey: 'otConfigKeyboard', fallback: 'Open the keyboard cheat sheet — all shortcuts use fixed defaults' },
            ],
        },
    ];

    /**
     * Flatten the dashboard's feature flags once, so `when` guards stay pure
     * data-in/boolean-out and can be evaluated without a live dashboard.
     */
    function buildContext(dash) {
        const d = dash || {};
        return {
            dash: d,
            activeView: d.activeView || 'bookmarks',
            inboxEnabled: Boolean(d.inbox?.isEnabled?.()),
            inboxInPageTabs: d.settings?.inboxShowInPageTabs !== false,
            healthEnabled: Boolean(d.health?.isEnabled?.()),
            dockerEnabled: Boolean(d.docker?.isEnabled?.()),
            glancesEnabled: Boolean(d.glances?.isEnabled?.()),
            configEnabled: Boolean(d.config?.isEnabled?.()),
            webSearchOn: ['searxng', 'brave'].includes(d.settings?.webSearchEngine),
            tagCloudShortcutVisible: Boolean(d.isTagCloudDesktopShortcutVisible?.()),
            triageOpen: Boolean(d.inbox?.triage?.isOpen?.()),
            modifierOnly: d.settings?.shortcutsModifierOnly === true,
        };
    }

    /** Which section a cheat sheet opened from this view should lead with. */
    function activeContextId(ctx) {
        if (ctx.triageOpen) return 'inbox-triage';
        if (ctx.activeView === 'inbox') return 'inbox';
        if (ctx.activeView === 'library') return 'library';
        if (ctx.activeView === 'tags') return 'tag-view';
        if (ctx.activeView === 'docker') return 'docker';
        if (ctx.activeView === 'glances') return 'glances';
        if (ctx.activeView === 'config') return 'config';
        return 'bookmarks';
    }

    /** Same rule as ShortcutGate.labelWorks, for a test without the page. */
    function keyLabelWorks(keys) {
        if (global.ShortcutGate?.labelWorks) return global.ShortcutGate.labelWorks(keys);
        const text = String(keys || '');
        return /\b(Ctrl|Control|Alt|Option|Cmd|Command|Meta)\b|⌘|⌥|⌃/i.test(text) || /^\s*Esc\b/i.test(text);
    }

    function legendRowsFor(name) {
        const legends = global.KeyboardViewLegends;
        return (legends && legends[name]) || [];
    }

    /**
     * Build the visible sections for a dashboard.
     *
     * @param {object} dash live dashboard instance (or a mock in tests)
     * @param {(cheatKey: string, fallback: string) => string} labelFor
     * @returns {{ id: string, title: string, contextId?: string, items: {keys: string, description: string}[] }[]}
     */
    function buildSections(dash, labelFor) {
        const ctx = buildContext(dash);
        const label = typeof labelFor === 'function' ? labelFor : (_key, fallback) => fallback;
        const out = [];

        for (const section of SECTIONS) {
            if (typeof section.when === 'function' && !section.when(ctx)) {
                continue;
            }

            let items;
            if (section.legend) {
                const rows = legendRowsFor(section.legend);
                if (!rows.length) continue;
                items = rows.map((row) => ({
                    keys: row.keys,
                    description: label(row.cheatKey, row.fallback),
                }));
                for (const extra of section.extraRows || []) {
                    items.splice(extra.at, 0, {
                        keys: extra.keys,
                        description: label(extra.cheatKey, extra.fallback, { flatKey: extra.flatKey }),
                    });
                }
            } else {
                items = section.rows
                    .filter((row) => typeof row.when !== 'function' || row.when(ctx))
                    .map((row) => ({
                        keys: row.keys,
                        description: label(row.cheatKey, row.fallback),
                    }));
            }

            // "Only shortcuts with Ctrl, Alt or Cmd": a key that is off is
            // not offered (shortcut-gate.js).
            if (ctx.modifierOnly) items = items.filter((item) => keyLabelWorks(item.keys));
            if (!items.length) continue;
            out.push({
                id: section.id,
                title: label(section.titleKey, section.titleFallback),
                contextId: section.contextId,
                items,
            });
        }

        return out;
    }

    /**
     * The printed sheet carries every key the modal does — and, of the command
     * palette, only what earns its space.
     *
     * It used to be a curated subset — rows marked `print: true` — because it
     * had to fit one A4, and the budget was policed at 70 rows. That made the
     * sheet a second, smaller product: a key added to the app was in the modal
     * and not on the paper, and which keys made the cut was decided by whoever
     * ran out of page first. The sheet runs to as many pages as the app has
     * keys now, and `print` no longer gates anything.
     *
     * The one exception is `printOmit`, and it is deliberately narrow: the
     * palette has fifty-odd entries, most of them a one-off toggle or a variant
     * of a command already on the list, and a page of those crowds out the keys
     * someone printed the sheet for. Every omission is written on the row it
     * omits, so it can be argued with. Keyboard shortcuts are never omitted.
     *
     * `printFallback` and `printKeys` survive as what they always were: the
     * short wording for paper, where a row has one. A printFallback is the
     * label, not a fallback for one — which is why it is used directly rather
     * than handed to `label()`. Passed through, it lost every time: the callers
     * resolve a cheatKey against the locale first, and that key is always
     * present. The short wording is English-only, which the sheet already is —
     * it is generated from locales/en.json alone.
     */
    /** A printed row's own short wording, or the translated one where it has none. */
    function printLabel(label, row) {
        return row.printFallback || label(row.cheatKey, row.fallback);
    }

    function buildPrintSections(labelFor) {
        const label = typeof labelFor === 'function' ? labelFor : (_key, fallback) => fallback;
        const out = [];

        for (const section of SECTIONS) {
            let items = [];
            if (section.legend) {
                // A legend row may carry print wording of its own, for the same
                // reason a registry row can: the modal's sentence is written to
                // be read once, and on paper it costs three lines.
                items = legendRowsFor(section.legend).map((row) => ({
                    keys: row.keys,
                    description: printLabel(label, row),
                }));
            } else {
                items = (section.rows || [])
                    .filter((row) => !row.printSection && !row.printOmit)
                    .map((row) => ({
                        keys: row.printKeys || row.keys,
                        description: printLabel(label, row),
                    }));
            }
            if (!items.length) continue;
            const target = section.printMergeInto
                ? out.find((candidate) => candidate.id === section.printMergeInto)
                : null;
            if (target) {
                target.items.push(...items);
                continue;
            }
            out.push({
                id: section.id,
                title: section.printTitle || label(section.titleKey, section.titleFallback),
                items,
            });
        }

        // A few rows print under a different heading than they live in — the
        // cheat sheet key reads better with Navigation even though the modal
        // files it under Other. `printAt` keeps it in its usual reading position
        // rather than stranding it at the end of the section.
        for (const section of SECTIONS) {
            for (const row of section.rows || []) {
                if (!row.printSection) continue;
                const target = out.find((s) => s.id === row.printSection);
                if (!target) continue;
                const item = {
                    keys: row.printKeys || row.keys,
                    description: printLabel(label, row),
                };
                if (Number.isInteger(row.printAt)) {
                    target.items.splice(row.printAt, 0, item);
                } else {
                    target.items.push(item);
                }
            }
        }

        return out;
    }

    /**
     * Every locale key the registry can ask for, split by where it lives.
     * `cheatsheet` keys sit under dashboard.cheatsheet.*; `flat` keys are read
     * straight off dashboard.* because they are shared with the inline legends.
     */
    function collectLocaleKeys() {
        const cheatsheet = new Set();
        const flat = new Set();
        for (const section of SECTIONS) {
            cheatsheet.add(section.titleKey);
            for (const row of section.rows || []) cheatsheet.add(row.cheatKey);
            for (const extra of section.extraRows || []) {
                (extra.flatKey ? flat : cheatsheet).add(extra.cheatKey);
            }
        }
        return { cheatsheet: [...cheatsheet], flat: [...flat] };
    }

    global.KeyboardCheatSheetRegistry = {
        SECTIONS,
        buildContext,
        activeContextId,
        buildSections,
        buildPrintSections,
        collectLocaleKeys,
    };
}(typeof window !== 'undefined' ? window : globalThis));
