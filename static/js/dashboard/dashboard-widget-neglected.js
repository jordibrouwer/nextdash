/**
 * The neglected widget: the bookmarks you stopped opening.
 *
 * The graveyard question in reverse. Health asks which link died; this asks
 * which one you let go — and those are different bookmarks, since a page can
 * answer 200 for years while nobody visits it.
 *
 * "Neglected" is a judgement, not a field, which is why this one has the most
 * settings. A bookmark saved yesterday is not neglected for having no opens,
 * and a reference you need once a year is not neglected in month eleven. The
 * tile therefore says which threshold it used rather than leaving the reader to
 * guess why a row is on it.
 */
(function () {
    'use strict';

    const DAY = 24 * 60 * 60 * 1000;

    function label(dash, key, fallback) {
        const value = dash?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    function render(body, widget, dash) {
        const utils = window.DashboardWidgetUtils;
        // The container-query root the blocks below answer to.
        const wrap = utils?.panel ? utils.panel(body) : (body.replaceChildren(), body);
        const bookmarks = dash.allBookmarks || dash.bookmarks || null;
        if (!Array.isArray(bookmarks)) {
            const waiting = document.createElement('p');
            waiting.className = 'dashboard-widget-waiting';
            waiting.textContent = label(dash, 'dashboard.widgetNeglectedWaiting', 'Loading…');
            wrap.appendChild(waiting);
            return;
        }

        const config = widget?.config || {};
        const sinceDays = Math.min(Math.max(Number(config.sinceDays) || 180, 7), 730);
        const maxRows = Math.min(Math.max(Number(config.rows) || 5, 1), 20);
        const includeNever = config.includeNeverOpened !== false;
        const plainTag = (tag) => String(tag ?? '').trim().toLowerCase();
        const tags = Array.isArray(config.tags) ? config.tags.map(plainTag).filter(Boolean) : null;
        const pageId = Number(config.pageId) || 0;
        const cutoff = Date.now() - sinceDays * DAY;

        const candidates = bookmarks.filter((bookmark) => {
            if (pageId && Number(bookmark?.pageId) !== pageId) return false;
            if (tags?.length) {
                const own = Array.isArray(bookmark?.tags) ? bookmark.tags : [];
                if (!own.some((tag) => tags.includes(plainTag(tag)))) return false;
            }
            const lastOpened = Number(bookmark?.lastOpened) || 0;
            if (!lastOpened) {
                if (!includeNever) return false;
                /*
                 * Never opened is only neglect once there has been time to open
                 * it: a bookmark saved this morning would otherwise head the
                 * list on the day it was added. Judged on when it was saved,
                 * against the same window.
                 */
                const added = Number(bookmark?.createdAt) || 0;
                return added > 0 && added < cutoff;
            }
            return lastOpened < cutoff;
        });

        if (!candidates.length) {
            const empty = document.createElement('p');
            empty.className = 'dashboard-widget-empty';
            empty.textContent = label(dash, 'dashboard.widgetNeglectedNone',
                'Nothing has been sitting untouched for {n} days.').replace('{n}', String(sinceDays));
            wrap.appendChild(empty);
            return;
        }

        // Longest untouched first. Never-opened sorts by how long it has been
        // waiting since it was saved, which is the same question asked of a
        // bookmark that has no visits to date from.
        const age = (bookmark) => Number(bookmark?.lastOpened) || Number(bookmark?.createdAt) || 0;
        const sorted = [...candidates].sort((a, b) => age(a) - age(b));

        const head = document.createElement('div');
        head.className = 'dashboard-widget-headline';
        const count = document.createElement('span');
        count.className = 'dashboard-widget-headline-value';
        count.textContent = String(candidates.length);
        const note = document.createElement('span');
        note.className = 'dashboard-widget-headline-note';
        // The threshold is on screen, because the number means nothing without
        // it: "eleven neglected" is a different claim at 30 days than at 365.
        note.textContent = label(dash, 'dashboard.widgetNeglectedSince', 'untouched {n}d+')
            .replace('{n}', String(sinceDays));
        head.append(count, note);
        wrap.appendChild(head);

        /*
         * How the neglect breaks down, for a tile drawn wide.
         *
         * "Eleven neglected" is one number for two different things: links
         * that were opened once and then dropped, and links that were saved
         * and never opened at all. The second is the pile worth clearing.
         */
        const neverOpened = candidates.filter((bookmark) => !Number(bookmark?.lastOpened)).length;
        const oldest = sorted.length ? age(sorted[0]) : 0;
        const summary = utils?.statGrid?.([
            { value: String(candidates.length), label: label(dash, 'dashboard.widgetNeglectedTotalLabel', 'neglected') },
            { value: String(neverOpened), label: label(dash, 'dashboard.widgetNeglectedNeverLabel', 'never opened') },
            {
                value: oldest ? String(Math.floor((Date.now() - oldest) / DAY)) : '—',
                label: label(dash, 'dashboard.widgetNeglectedLongestLabel', 'longest, days'),
            },
        ]);
        if (summary) {
            summary.classList.add('dashboard-widget-wide-only');
            wrap.appendChild(summary);
        }

        // Two files of rows once the tile is wide: a name with an age beside
        // it is the shape that pairs.
        const list = utils?.rowList?.() || document.createElement('div');
        if (!list.className) list.className = 'dashboard-widget-rows dashboard-widget-rows--pairs';
        sorted.slice(0, maxRows).forEach((bookmark) => {
            const row = document.createElement('a');
            row.className = 'dashboard-widget-row';
            row.href = String(bookmark?.url || '#');
            row.rel = 'noopener noreferrer';
            if (window.opensInNewTab?.(dash.settings)) row.target = '_blank';
            // Opened from here is opened: uncounted, it stayed on this list.
            const opened = () => {
                dash.recordBookmarkOpened?.(bookmark, undefined, 'widget');
                dash.renderCore?.refreshWidgets?.('neglected');
            };
            row.addEventListener('click', () => setTimeout(opened, 0));
            row.addEventListener('auxclick', (event) => { if (event.button === 1) setTimeout(opened, 0); });

            const name = document.createElement('span');
            name.className = 'dashboard-widget-row-name';
            name.textContent = String(bookmark?.name || bookmark?.url || '');

            const detail = document.createElement('span');
            detail.className = 'dashboard-widget-row-detail';
            const openedAt = Number(bookmark?.lastOpened) || 0;
            detail.textContent = openedAt
                ? label(dash, 'dashboard.widgetNeglectedDays', '{n}d')
                    .replace('{n}', String(Math.floor((Date.now() - openedAt) / DAY)))
                : label(dash, 'dashboard.widgetNeglectedNever', 'never');

            row.append(name, detail);
            list.appendChild(row);
        });
        // What did not fit is stated rather than dropped: five rows out of
        // twelve otherwise looks exactly like five out of five.
        window.DashboardWidgetUtils?.appendOverflowRow(
            list, dash, sorted.length - maxRows, null);
        wrap.appendChild(list);
    }

    window.DashboardWidgets = window.DashboardWidgets || {};
    window.DashboardWidgets.neglected = render;
})();
