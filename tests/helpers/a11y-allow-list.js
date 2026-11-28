// @ts-check
/**
 * Serious and critical axe violations that already existed when the check
 * arrived. This is a backlog, not a list of exceptions: an entry is removed
 * when its fault is fixed. No rule is switched off anywhere; an entry covers
 * one rule on the elements its selector matches, so the same fault elsewhere
 * still fails.
 */

module.exports = [
    // The dashboard grid. role="grid" > role="rowgroup" > role="rowheader" with
    // no role="row" between, and widget tiles with their own buttons, inputs and
    // links inside the grid. Fixing it means restructuring the grid's semantics
    // and the keyboard navigation that reads them.
    // Where: the dashboard (the grid element stays in the page behind Config
    // and the Inbox as well).
    { rule: 'aria-required-children', selector: '#dashboard-layout[role="grid"]' },
    // Where: each category and widget block on the dashboard.
    { rule: 'aria-required-children', selector: '#dashboard-layout .category[role="rowgroup"]' },
    // Where: each category heading on the dashboard.
    { rule: 'aria-required-parent', selector: 'h2.category-title[role="rowheader"]' },

    // Config -> Help: the "More topics" menu button stands inside the tab list.
    // Moving it out needs a wrapper and new styling for the strip.
    { rule: 'aria-required-children', selector: '.config-subtabs--more[role="tablist"]' },

    // Inbox: the date headings (h3) are direct children of role="feed", which
    // may only hold articles. Needs the headings moved or the feed role changed.
    { rule: 'aria-required-children', selector: '.inbox-feed[role="feed"]' },

    // Phone tab bar: a tab with a counter reads "Inbox, 2" while the screen
    // shows the number first and the word under it. The name starts with the
    // visible word, which is what voice control needs; axe wants the same order.
    { rule: 'label-content-name-mismatch', selector: '#mobile-tabbar button[data-tab]' },

    // Colour contrast. Theme colours are not changed here.
    // Phone, More tab: the pressed "Search first / Status first" choice is white
    // on the accent (1.6:1 on Ocean dark).
    { rule: 'color-contrast', selector: '#mobile-panel button[data-home][aria-pressed="true"]' },
    // Search panel: the labels of the search mode tabs on the accent (1.6:1,
    // phone, Ocean dark).
    { rule: 'color-contrast', selector: '#shortcut-search .search-mode-tab-label' },
    // Search panel: the group headings in the list of commands and filters (about 3:1).
    { rule: 'color-contrast', selector: '#shortcut-search .search-command-group-label' },
    // Search panel: the command count behind a group heading (about 3:1).
    { rule: 'color-contrast', selector: '#shortcut-search .search-command-group-count' },
    // Search panel: the shortcut at the right of a row, on a highlighted row of
    // a light theme (3.7:1).
    { rule: 'color-contrast', selector: '#shortcut-search .search-match-shortcut' },
];
