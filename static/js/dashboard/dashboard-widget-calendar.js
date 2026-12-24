/**
 * The calendar widget: what is coming up, from the ICS feed set in Appearance
 * → Date & weather. One feed for the whole install, so this asks nothing of
 * its own besides how far ahead to look and how many rows to show.
 */
(function () {
    'use strict';

    function label(dash, key, fallback) {
        const value = dash?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    function say(body, className, text) {
        body.replaceChildren();
        const line = document.createElement('p');
        line.className = className;
        line.textContent = text;
        body.appendChild(line);
    }

    /**
     * One answer per page, held for as long as the server's own cache TTL
     * would anyway -- a repaint should not be a round trip.
     */
    async function load(dash, widget, pageId) {
        dash._widgetCalendar = dash._widgetCalendar || {};
        const key = `${pageId}:${widget.id}`;
        const held = dash._widgetCalendar[key];
        if (held && held.until > Date.now()) {
            window.WidgetState?.fromResult(widget.id, held.result, held.result?.events, window.WidgetState.meta(widget, pageId, false));
            return held.result;
        }
        try {
            const res = await fetch(`/api/widgets/calendar?pageId=${encodeURIComponent(pageId)}`
                + `&id=${encodeURIComponent(widget.id)}`
                // The reader's offset, so the server ends an all-day event at
                // local midnight before it caps the rows.
                + `&tzOffset=${new Date().getTimezoneOffset()}`);
            if (!res.ok) {
                window.WidgetState?.fromResult(widget.id, null, [], window.WidgetState.meta(widget, pageId, false));
                // What was read before is still the news; the badge says it failed.
                return held?.result ?? null;
            }
            const result = await res.json();
            // Five minutes: short enough that adding an event shows up soon,
            // long enough that a repaint never asks again for it.
            dash._widgetCalendar[key] = { result, until: Date.now() + 5 * 60 * 1000 };
            window.WidgetState?.fromResult(widget.id, result, result?.events, window.WidgetState.meta(widget, pageId, false));
            return result;
        } catch (error) {
            window.WidgetState?.fromResult(widget.id, null, [], window.WidgetState.meta(widget, pageId, false));
            return held?.result ?? null;
        }
    }

    function rowLabel(dash, event) {
        const locale = dash?.settings?.language || document.documentElement.getAttribute('data-lang') || 'en';
        const start = new Date(event.start);
        if (event.allDay) {
            // An all-day date is midnight UTC on the server. Formatted in the
            // reader's zone, west of UTC it showed the day before.
            try {
                return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(start);
            } catch (error) {
                return start.toDateString();
            }
        }
        const time = window.NextDashClock?.formatTime?.(start, dash.settings) || '';
        let day;
        try {
            day = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(start);
        } catch (error) {
            day = '';
        }
        const today = new Date();
        const isToday = start.toDateString() === today.toDateString();
        const dayText = isToday ? label(dash, 'dashboard.widgetCalendarToday', 'Today') : day;
        return time ? `${dayText} ${time}` : dayText;
    }

    /*
     * The date an event falls on, and how long it runs.
     *
     * Written out rather than relative: "Thu" answers which day of this week,
     * and a fortnight out that is the wrong question. All-day events say so
     * instead of printing a span of hours nobody set.
     */
    function dateRange(dash, event) {
        const start = new Date(Number(event?.start) || 0);
        if (!Number(event?.start)) return '';
        const locale = dash?.settings?.language || document.documentElement.getAttribute('data-lang') || 'en';
        const day = (at) => {
            try {
                return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(event?.allDay ? { timeZone: 'UTC' } : {}) }).format(at);
            } catch (error) {
                return at.toLocaleDateString();
            }
        };
        let date = day(start);
        if (event?.allDay) {
            // The end of an all-day event is the day after its last (RFC 5545).
            const last = (Number(event?.end) || 0) - 24 * 60 * 60 * 1000;
            if (last > Number(event.start)) date = `${date} – ${day(new Date(last))}`;
            return `${date} · ${label(dash, 'dashboard.widgetCalendarAllDay', 'all day')}`;
        }
        const end = Number(event?.end) || 0;
        if (end > Number(event.start)) {
            const minutes = Math.round((end - Number(event.start)) / 60000);
            const hours = Math.floor(minutes / 60);
            const rest = minutes % 60;
            const text = [
                hours ? label(dash, 'dashboard.widgetCalendarHours', '{n}h').replace('{n}', String(hours)) : '',
                rest || !hours ? label(dash, 'dashboard.widgetCalendarMinutes', '{n}m').replace('{n}', String(rest)) : '',
            ].filter(Boolean).join(' ');
            return `${date} · ${text}`;
        }
        return date;
    }

    async function render(body, widget, dash) {
        const pageId = Number(dash?.currentPageId) || Number(dash?.pages?.[0]?.id) || 1;
        say(body, 'dashboard-widget-waiting', label(dash, 'dashboard.widgetCalendarWaiting', 'Checking…'));

        const result = await load(dash, widget, pageId);
        if (!result) {
            say(body, 'dashboard-widget-empty',
                label(dash, 'dashboard.widgetCalendarUnavailable', 'Could not read the calendar feed.'));
            return;
        }
        if (result.error === 'no calendar feed set') {
            say(body, 'dashboard-widget-empty',
                label(dash, 'dashboard.widgetCalendarSetFeed', 'Set a calendar feed URL in Config.'));
            return;
        }
        if (result.error) {
            say(body, 'dashboard-widget-empty', String(result.error));
            return;
        }

        const events = Array.isArray(result.events) ? result.events : [];
        // An all-day event whose day is already over here is left out; the
        // server judges it the same way when the browser sent its offset.
        const today = new Date();
        const localDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
        const shown = events.filter((event) => !event?.allDay
            || Number(event.end || (Number(event.start) + 86400000)) > localDay);
        if (!shown.length) {
            const days = Math.max(1, Number(widget?.config?.daysAhead) || 14);
            say(body, 'dashboard-widget-empty',
                label(dash, 'dashboard.widgetCalendarNone', 'No events in the next {n} days.').replace('{n}', String(days)));
            return;
        }

        const utils = window.DashboardWidgetUtils;
        // Two files of rows once the tile is wide: an event is a title with a
        // time beside it, which is the shape that pairs.
        const list = utils?.rowList?.() || document.createElement('div');
        if (!list.className) list.className = 'dashboard-widget-rows dashboard-widget-rows--pairs';
        shown.forEach((event) => {
            const row = document.createElement('div');
            row.className = 'dashboard-widget-row';
            const name = document.createElement('span');
            name.className = 'dashboard-widget-row-name';
            name.textContent = String(event.title || '');
            const detail = document.createElement('span');
            detail.className = 'dashboard-widget-row-detail';
            detail.textContent = rowLabel(dash, event);
            row.append(name, detail);
            /*
             * The date, and how long it runs, for a tile drawn wide.
             *
             * "Thu 14:00" is enough to recognise an appointment and not enough
             * to plan around one: which Thursday, and whether it takes the
             * afternoon, are the two things a diary is read for.
             */
            const extra = dateRange(dash, event);
            if (extra) {
                const span = document.createElement('span');
                span.className = 'dashboard-widget-row-detail dashboard-widget-wide-only';
                span.textContent = extra;
                row.appendChild(span);
            }
            list.appendChild(row);
        });
        body.replaceChildren();
        const wrap = utils?.panel ? utils.panel(body) : body;
        wrap.appendChild(list);
    }

    window.DashboardWidgets = window.DashboardWidgets || {};
    window.DashboardWidgets.calendar = render;
})();
