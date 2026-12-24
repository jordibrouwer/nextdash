/**
 * The pieces every listing widget needs, in one place.
 *
 * Six tiles cut their list to a row count someone chose, and each of them was
 * cutting it silently: five rows shown out of twelve looked exactly like five
 * rows out of five. The number of rows is a setting about what you want to
 * *see*, so what falls outside it has to be visible too — otherwise the tile
 * quietly answers a different question than the one it appears to answer.
 */
(function () {
    'use strict';

    function label(dash, key, fallback) {
        // A missing key means "use the fallback", and it has to be checked
        // before asking: t() answers a non-string with String(key), so an
        // absent key came back as the literal text "undefined" and a caller
        // that only had a fallback to give put that on screen.
        if (typeof key !== 'string' || !key) {
            return fallback;
        }
        const value = dash?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    /**
     * A row saying what did not fit, appended only when something did not.
     *
     * Clickable when the caller says where the rest lives, because a count you
     * cannot reach is a smaller version of the same problem.
     */
    function appendOverflowRow(list, dash, hiddenCount, onOpen) {
        if (!list || !Number.isFinite(hiddenCount) || hiddenCount <= 0) return;
        const row = document.createElement(onOpen ? 'button' : 'div');
        if (onOpen) row.type = 'button';
        row.className = 'dashboard-widget-row dashboard-widget-row--more';

        const name = document.createElement('span');
        name.className = 'dashboard-widget-row-name';
        name.textContent = label(dash, 'dashboard.widgetMore', '{n} more')
            .replace('{n}', String(hiddenCount));

        row.appendChild(name);
        if (onOpen) {
            bindRowAction(row, dash, {
                labelKey: 'widgetActionOpenAll',
                labelFallback: 'Show all',
                run: onOpen,
            });
        }
        list.appendChild(row);
    }

    /*
     * Bind what a row does, and let it say so.
     *
     * A click handler is a closure: it works for the pointer and tells nothing
     * else what the row is for. The right-click menu and the keyboard both need
     * that answer -- "Open Health, broken", "Open Inbox" -- so the action is
     * written onto the element as it is bound, in one place rather than at every
     * call site remembering to do both.
     *
     * `href` is for a row that stands for an address: the menu can then offer to
     * open it in a new tab, and Ctrl/Cmd+Enter does the same from the keyboard.
     * Rows that merely lead somewhere in this app leave it empty.
     */
    function bindRowAction(element, dash, { labelKey, labelFallback, run, href } = {}) {
        if (!element || typeof run !== 'function') return element;
        element.dataset.widgetAction = label(dash, labelKey, labelFallback);
        if (href) element.dataset.widgetHref = String(href);
        element.addEventListener('click', run);
        return element;
    }

    /** The row count a widget was given, within the bounds the server enforces. */
    function rowLimit(widget, fallback) {
        const raw = Number(widget?.config?.rows);
        if (!Number.isFinite(raw)) return fallback;
        return Math.min(Math.max(Math.trunc(raw), 1), 20);
    }

    /*
     * The Bookmarks view on one health filter: where a figure on the health
     * widget leads. A filter the view has no rail row for opens it unfiltered.
     */
    function openHealthFiltered(dash, filter) {
        const opened = dash?.config?.openViewFromTile?.('health', String(filter || ''));
        if (opened && typeof opened.catch === 'function') opened.catch(() => {});
        return !!opened;
    }

    /**
     * The rows behind one host or domain. The widget has a window of its own,
     * wider than the lead the filter warns at: a name outside that is searched
     * for instead, or the filter would open a list without it.
     */
    function openHealthFor(dash, filter, name, listed) {
        if (listed || !dash?.config?.openLibraryAt) return openHealthFiltered(dash, filter);
        const opened = dash.config.openLibraryAt(name ? `#bookmarks?q=${encodeURIComponent(name)}` : '#bookmarks');
        opened?.catch?.(() => {});
        return true;
    }

    /*
     * Open a config section on one of its tabs.
     *
     * The tab travels through the hash rather than through an argument,
     * because openConfigView takes a section and reads the tab from the
     * address -- and it only does so when the hash already names the section
     * it is opening. Written first for that reason; setting the property
     * afterwards would be overwritten by the render that follows.
     */
    function openConfigTab(dash, section, tab) {
        const config = dash?.config;
        if (typeof config?.openConfigView !== 'function') {
            dash?.showView?.('config');
            return false;
        }
        if (tab) {
            try {
                const url = new URL(window.location.href);
                url.hash = `#config/${section}/${tab}`;
                // replaceState, not a navigation: config records where it
                // settled itself, and a pushState here would leave a history
                // entry for a screen that has not been drawn yet.
                window.history.replaceState(window.history.state, '', url);
            } catch (_error) {
                // A hash that cannot be written is no reason not to open the
                // section; it opens on its remembered tab instead.
            }
        }
        const opened = config.openConfigView(section);
        if (opened && typeof opened.catch === 'function') opened.catch(() => {});
        return true;
    }

    /** fetch() carrying the write token when this install has one. */
    function authFetch(url, init) {
        const send = typeof window.nextDashFetch === 'function' ? window.nextDashFetch : fetch;
        return send(url, init);
    }

    /*
     * A widget's own layout container.
     *
     * The width a widget is drawn at is not the width it asked for: the grid
     * narrows a two-column widget back to one when the dashboard is showing
     * one, and a phone never shows two at all. So the layout answers to a
     * container query on what actually happened rather than to config.columns,
     * which only records the request.
     *
     * Scoped to this element rather than to .dashboard-widget-body, so the
     * nine tiles that shipped before this keep the box they were built in.
     */
    function panel(body) {
        body.replaceChildren();
        const wrap = document.createElement('div');
        wrap.className = 'dashboard-widget-panel';
        body.appendChild(wrap);
        return wrap;
    }

    /*
     * A figure, what it counts, and a tone for what it means.
     *
     * Tone by meaning and never by size, following the health widget: nought
     * broken is the best news a dashboard can carry and still belongs in the
     * broken row. Two across a narrow tile, four across a wide one.
     */
    function statGrid(stats, action) {
        const grid = document.createElement('div');
        grid.className = 'dashboard-widget-stats';
        const cells = (stats || []).filter(Boolean);
        /*
         * Four abreast is only worth offering when there are four; three
         * figures across a wide tile would leave a gap where a fourth is not.
         *
         * The count is also written onto the element, because the stylesheet
         * cannot count children: a wide tile lays every stat grid out in four
         * columns, which left two cells of empty ground under a row of six and
         * half a row blank under a row of two. Two, three and six get a column
         * count that divides them instead.
         */
        if (cells.length >= 4 && cells.length % 4 === 0) {
            grid.classList.add('dashboard-widget-stats--wide');
        }
        if (cells.length) grid.setAttribute('data-stat-count', String(cells.length));
        cells.forEach((stat) => {
            /*
             * Built by the shared component, then given its widget names.
             *
             * The legacy classes stay on the element and on each part because
             * the widget's own sheet still owns what belongs to this setting:
             * the cell paints the ground that draws the hairline grid around
             * it, and the figures answer to a container query the statistics
             * tiles have no use for. What the shared class brings is the
             * treatment -- size, tone, the quiet nought, the delta, the key.
             */
            const cell = window.StatTile.build({
                value: stat.value,
                label: stat.label,
                tone: stat.tone,
                delta: stat.delta,
                deltaTone: stat.deltaTone,
                title: stat.title,
                key: stat.onOpen ? stat.key : null,
                onOpen: stat.onOpen,
                size: 'sm',
                extraClasses: ['dashboard-widget-stat'],
            });
            if (stat.tone) cell.classList.add(`dashboard-widget-stat--${stat.tone}`);
            const rename = (selector, legacy) => {
                const el = cell.querySelector(selector);
                if (el) el.classList.add(legacy);
            };
            rename('.stat-tile-value', 'dashboard-widget-stat-value');
            rename('.stat-tile-label', 'dashboard-widget-stat-label');
            rename('.stat-tile-delta', 'dashboard-widget-stat-delta');
            rename('.stat-tile-key', 'dashboard-widget-stat-key');
            if (stat.deltaTone) {
                cell.querySelector('.stat-tile-delta')
                    ?.classList.add(`dashboard-widget-stat-delta--${stat.deltaTone}`);
            }

            if (stat.onOpen) {
                // The grid's own description unless the figure carries one:
                // "Open Health" for a tile of health figures, "Open the trash"
                // for the trash, rather than a menu entry reading "Open".
                bindRowAction(cell, stat.dash || action?.dash, {
                    labelKey: stat.actionKey || action?.labelKey,
                    labelFallback: stat.actionLabel || action?.labelFallback || 'Open',
                    run: stat.onOpen,
                });
            }
            grid.appendChild(cell);
        });
        return grid;
    }

    /*
     * A proportion as a bar.
     *
     * Beside the figure, never instead of it: a bar says how full something is
     * at a glance and cannot say of what, and "42 of 118" is the part someone
     * repeats to themselves.
     */
    function meter(done, total, tone) {
        const wrap = document.createElement('div');
        wrap.className = 'dashboard-widget-meter';
        const fill = document.createElement('span');
        fill.className = `dashboard-widget-meter-fill dashboard-widget-meter-fill--${tone || 'good'}`;
        const share = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
        fill.style.width = `${Math.round(share * 100)}%`;
        wrap.appendChild(fill);
        return wrap;
    }

    /** The headline figure with its qualifier — the qualifier is load-bearing. */
    function headline(value, note) {
        const head = document.createElement('div');
        head.className = 'dashboard-widget-headline';
        const figure = document.createElement('span');
        figure.className = 'dashboard-widget-headline-value';
        figure.textContent = String(value);
        head.appendChild(figure);
        if (note) {
            const qualifier = document.createElement('span');
            qualifier.className = 'dashboard-widget-headline-note';
            qualifier.textContent = String(note);
            head.appendChild(qualifier);
        }
        return head;
    }

    /** A quiet closing line: what the tile assumed, or what happens next. */
    function footnote(text, tone) {
        const line = document.createElement('p');
        line.className = 'dashboard-widget-footnote';
        if (tone) line.classList.add(`dashboard-widget-footnote--${tone}`);
        line.textContent = String(text);
        return line;
    }

    /**
     * How often this tile is promised to refresh, in milliseconds.
     *
     * Read back from the render core rather than worked out again here: the
     * cadence has one owner (POLLED_WIDGET_TYPES plus the widget's own config
     * key, with its floor applied) and a second copy would drift from it.
     */
    function refreshMs(widget, dash) {
        const seconds = dash?.renderCore?.widgetPollSeconds?.(widget)
            ?? dash?.widgetPollSeconds?.(widget)
            ?? 0;
        return Number(seconds) > 0 ? Number(seconds) * 1000 : 0;
    }

    /*
     * When a polled widget last looked.
     *
     * Seven widget types refresh on a timer of their own; until now only the
     * custom one said when it had last fetched, and a cached figure that looks
     * live is worse than a stale one that admits it.
     *
     * Returns null rather than an empty line when there is no timestamp: an
     * "as of" with nothing after it reads as a figure of unknown age, which is
     * a worse claim than making none.
     *
     * intervalMs is what the widget promised itself. Past it, the line marks
     * itself -- the figure is not wrong, but it is older than the reader has
     * been led to expect, and that is worth a colour.
     */
    function asOf(dash, fetchedAt, { intervalMs = 0 } = {}) {
        const when = Number(fetchedAt);
        if (!(when > 0)) return null;

        const stale = intervalMs > 0 && Date.now() - when > intervalMs;
        const line = document.createElement('p');
        line.className = 'dashboard-widget-asof';
        if (stale) line.classList.add('dashboard-widget-asof--stale');

        const key = stale ? 'dashboard.widgetAsOfStale' : 'dashboard.widgetAsOf';
        const fallback = stale
            ? 'as of {time} — older than this widget refreshes'
            : 'as of {time}';
        line.textContent = label(dash, key, fallback)
            .replace('{time}', new Date(when).toLocaleTimeString());
        return line;
    }

    /*
     * A list of rows that becomes two columns when there is room.
     *
     * The second column of a wide widget is otherwise white space beside a
     * single file of short rows -- and a row is a name and a figure, which is
     * exactly the shape that pairs.
     */
    function rowList(wide) {
        const list = document.createElement('div');
        list.className = wide === false
            ? 'dashboard-widget-rows'
            : 'dashboard-widget-rows dashboard-widget-rows--pairs';
        return list;
    }

    /** One row: a name, and optionally the figure or verdict beside it. */
    function row(name, detail, tone, onOpen, action) {
        const element = document.createElement(onOpen ? 'button' : 'div');
        if (onOpen) element.type = 'button';
        element.className = 'dashboard-widget-row';
        if (tone) element.classList.add(`dashboard-widget-row--${tone}`);

        const title = document.createElement('span');
        title.className = 'dashboard-widget-row-name';
        title.textContent = String(name || '');
        title.title = String(name || '');
        element.appendChild(title);

        if (detail) {
            const side = document.createElement('span');
            side.className = 'dashboard-widget-row-detail';
            side.textContent = String(detail);
            element.appendChild(side);
        }
        if (onOpen) {
            bindRowAction(element, action?.dash, {
                labelKey: action?.labelKey,
                labelFallback: action?.labelFallback || 'Open',
                run: onOpen,
                href: action?.href,
            });
        }
        return element;
    }

    /** A short line where a figure would be, for waiting and for nothing-to-say. */
    function say(parent, className, text) {
        const line = document.createElement('p');
        line.className = className;
        line.textContent = String(text);
        parent.appendChild(line);
        return line;
    }

    const DAY_MS = 24 * 60 * 60 * 1000;

    /** Whole days between a timestamp and now; negative means still to come. */
    function daysSince(timestamp) {
        const value = Number(timestamp) || 0;
        if (!value) return null;
        return Math.floor((Date.now() - value) / DAY_MS);
    }

    /** A size in the unit a person would say it in. */
    function bytes(size) {
        const value = Number(size) || 0;
        if (value < 1024) return `${value} B`;
        const units = ['kB', 'MB', 'GB'];
        let scaled = value / 1024;
        let unit = 0;
        while (scaled >= 1024 && unit < units.length - 1) {
            scaled /= 1024;
            unit += 1;
        }
        return `${scaled < 10 ? scaled.toFixed(1) : Math.round(scaled)} ${units[unit]}`;
    }

    /** The hostname, for a detail column that would otherwise repeat the name. */
    function host(url) {
        try {
            return new URL(String(url)).hostname.replace(/^www\./, '');
        } catch (_error) {
            return '';
        }
    }

    /*
     * The bookmarks the dashboard has already loaded, or null while it has not.
     *
     * null and [] are different answers -- one means "ask again in a moment"
     * and the other means "there are none" -- and a tile that showed nought for
     * the first would be wrong for exactly as long as anyone was looking.
     */
    function bookmarksOf(dash) {
        const all = dash?.allBookmarks || dash?.bookmarks || null;
        return Array.isArray(all) ? all : null;
    }

    /** Whether a bookmark is on the page a widget was pointed at. 0 means all. */
    function onPage(bookmark, pageId) {
        return !pageId || Number(bookmark?.pageId) === Number(pageId);
    }

    /*
     * Where a "how full" figure turns amber and red.
     *
     * A tile that reads one machine's disks has no way to know that a 98%
     * full archive disk is fine and a 90% full system disk is not, so the two
     * limits are the reader's to move. A pair that does not make sense (a
     * missing one, or a red that comes before the amber) is ignored as a pair
     * rather than half-applied: a limit nobody asked for is worse than the
     * default.
     */
    function usageLimits(config, defaults = { warn: 85, bad: 95 }) {
        const whole = (value, min, max) => {
            const n = Number(value);
            return Number.isInteger(n) && n >= min && n <= max ? n : null;
        };
        const asked = { warn: whole(config?.warnAt, 1, 99), bad: whole(config?.criticalAt, 2, 100) };
        // One limit on its own is honoured: the other is the default, moved
        // out of the way when the one given would otherwise cross it.
        let warn = asked.warn ?? defaults.warn;
        let bad = asked.bad ?? defaults.bad;
        if (asked.warn !== null && asked.bad === null && bad <= warn) bad = Math.min(100, warn + 1);
        if (asked.bad !== null && asked.warn === null && warn >= bad) warn = Math.max(1, bad - 1);
        return bad > warn ? { warn, bad } : { ...defaults };
    }

    /** Tone for a percentage used, against limits from usageLimits. */
    function usageTone(percent, limits) {
        if (percent >= limits.bad) return 'bad';
        if (percent >= limits.warn) return 'warn';
        return 'good';
    }

    /** A bookmark whose last check failed. Empty lastError is what reachable means. */
    function isBroken(bookmark) {
        return String(bookmark?.lastError || '').trim() !== '';
    }

    window.DashboardWidgetUtils = {
        appendOverflowRow, rowLimit, label, openHealthFiltered, openHealthFor, openConfigTab, authFetch,
        bindRowAction,
        panel, statGrid, meter, headline, footnote, rowList, row, say, asOf, refreshMs,
        daysSince, bytes, host, bookmarksOf, onPage, isBroken, usageLimits, usageTone, DAY_MS,
    };
})();
