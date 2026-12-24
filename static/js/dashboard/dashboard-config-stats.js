/**
 * Config → Stats, loaded when that section is opened.
 *
 * Six tabs, each answering one question: Overview (how is it going, and what
 * needs doing), Usage (what do I use, and when), Collection (what do I have),
 * Inbox (am I keeping up), Health (does everything still work) and Server (how
 * is the machine behind it doing). Every tab
 * opens with six figures and lays its panels out two to a row, so the page
 * fits on a screen or two instead of four.
 *
 * The figures come from dashboard-config-stats-figures.js and from
 * computeStats() in the config module; this file only draws them. The entry
 * points the rest of the module calls — renderStats, repaintStatsBody, the
 * loaders — stay in dashboard-config.js, and what they call into is guarded in
 * one place: renderStatsBodySafe.
 */
(function (global) {
    'use strict';

    if (typeof global.DashboardConfig !== 'function') return;

    const DAY = 86400000;

    Object.assign(global.DashboardConfig.prototype, {

        /* ------------------------------------------------------------------
         * Shared pieces
         * ------------------------------------------------------------------ */

        /**
         * When these numbers were worked out, with Refresh and CSV beside it.
         *
         * They are recomputed from whatever is in memory at render time, so the
         * page says when. It sits in the tab row: the stamp dates every tab,
         * and the two controls act on all of them.
         */
        renderStatsTimestamp() {
            const esc = (v) => this.dash.escapeHtml(v);
            const time = window.NextDashClock.formatTime(new Date(), this.dash.settings);
            return `
                <div class="config-stats-foot">
                    <p class="config-stats-updated">${esc(this.t('config.statsUpdatedAt', 'Worked out at {time}')
                        .replace('{time}', time))}</p>
                    <div class="config-stats-foot-actions">
                        <button type="button" class="config-btn config-btn--small" data-stats-action="refresh">${esc(this.t('config.statsRefresh', 'Refresh'))}</button>
                        <button type="button" class="config-btn config-btn--small" data-stats-action="export">${esc(this.t('config.statsExportCsv', 'Export as CSV'))}</button>
                    </div>
                </div>`;
        },

        /** One explanation instead of a page of zeroes. */
        renderStatsEmpty() {
            const esc = (v) => this.dash.escapeHtml(v);
            return `
                <div class="config-panel config-panel--empty-state">
                    <h3 class="config-panel-title">${esc(this.t('config.statsEmptyTitle', 'Nothing to measure yet'))}</h3>
                    <p class="config-panel-note">${esc(this.t('config.statsEmptyBody', 'Statistics fill in as you add bookmarks and start opening them. Add a few and this page will have something to say.'))}</p>
                    <div class="config-actions">
                        <button type="button" class="config-btn config-btn--primary" data-stats-action="add-bookmark">${esc(this.t('config.addBookmarkBtn', 'Add bookmark'))}</button>
                    </div>
                </div>`;
        },

        /** A copyable link to the open tab. */
        statsPanelLink(id) {
            const esc = (v) => this.dash.escapeHtml(v);
            const label = this.t('config.statsCopyLink', 'Copy a link to this tab');
            return `<button type="button" class="config-help-panel-link" data-stats-panel-link="${esc(id)}"
                    title="${esc(label)}" aria-label="${esc(label)}">🔗</button>`;
        },

        /**
         * One panel in the grid.
         *
         * `span` is its width in twelfths on a wide window (6 is half); below
         * 900px every panel takes the full row. A standing explanation goes in
         * `info`, behind the (i) beside the title, so it no longer costs every
         * panel two lines; `note` is for a line the reader needs to read the
         * figures at all.
         */
        statsPanel({ title, body, span = 6, info = '', note = '', right = '', id = '', cls = '' }) {
            const esc = (v) => this.dash.escapeHtml(v);
            const infoHtml = info
                ? `<span class="config-stats-info" tabindex="0" role="note" title="${esc(info)}" aria-label="${esc(info)}">i</span>`
                : '';
            return `
                <section class="config-panel config-stats-panel${cls ? ` ${cls}` : ''}" data-span="${span}"${id ? ` id="${esc(id)}"` : ''}>
                    <div class="config-stats-panel-head">
                        <h3 class="config-panel-title">${esc(title)}</h3>
                        ${infoHtml}
                        ${right ? `<div class="config-stats-panel-tools">${right}</div>` : ''}
                    </div>
                    ${note ? `<p class="config-panel-note">${esc(note)}</p>` : ''}
                    ${body}
                </section>`;
        },

        statsGrid(panels) {
            return `<div class="config-stats-grid">${panels.filter(Boolean).join('')}</div>`;
        },

        /**
         * The six figures a tab opens with.
         *
         * Each item: label, value, and optionally detail, a tone for a figure
         * that carries a verdict, a weekly delta, and a sparkline where the
         * install has history for it.
         */
        statsKpis(items, extraClass = '') {
            const tiles = items.map((it) => {
                const spoken = [
                    `${it.label}: ${it.value}`,
                    it.delta ? `${it.delta} ${it.deltaNote || ''}`.trim() : '',
                    it.detail || '',
                ].filter(Boolean).join('. ');
                return window.StatTile.html({
                    label: it.label,
                    value: it.value,
                    detail: it.detail || '',
                    delta: it.delta || null,
                    deltaTone: it.delta ? (it.deltaTone || 'neutral') : null,
                    deltaNote: it.delta ? (it.deltaNote || '') : null,
                    tone: it.tone || undefined,
                    size: 'md',
                    quiet: false,
                    role: 'listitem',
                    ariaLabel: spoken,
                    extraHtml: it.spark ? this.statsSpark(it.spark, it.sparkRange) : '',
                    extraClasses: ['config-tile'],
                    partClass: {
                        label: 'config-tile-label',
                        value: 'config-tile-value',
                        detail: 'config-tile-detail',
                        delta: 'config-tile-delta',
                    },
                });
            }).join('');
            return `<div class="config-tiles config-stats-kpis${extraClass ? ` ${extraClass}` : ''}" role="list">${tiles}</div>`;
        },

        /** A small line for a tile. Decorative: the tile's value says it. */
        statsSpark(values, range) {
            const vals = (values || [])
                .filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v)))
                .map(Number);
            if (vals.length < 2) return '';
            const W = 120;
            const H = 22;
            const lo = range ? range[0] : Math.min(...vals);
            const hi = range ? range[1] : Math.max(...vals);
            const span = (hi - lo) || 1;
            const pts = vals.map((v, i) => [
                (i / (vals.length - 1)) * W,
                H - 2 - ((Math.max(lo, Math.min(hi, v)) - lo) / span) * (H - 4),
            ]);
            const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
            const [lx, ly] = pts[pts.length - 1];
            return `<svg class="config-stats-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                <path d="${d} L${W} ${H} L0 ${H}Z" class="config-stats-spark-area"></path>
                <path d="${d}" class="config-stats-spark-line"></path>
                <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2" class="config-stats-spark-dot"></circle>
            </svg>`;
        },

        /**
         * A ranked or banded list of bars.
         *
         * rows: [label, count, { tone, display, goto }]. Bars scale to the
         * largest row unless `max` says otherwise (coverage scales to the whole
         * collection). A row with `goto` becomes the way into the bookmarks it
         * counts.
         */
        statsBars(rows, { max = null, axis = null, tone = '' } = {}) {
            const esc = (v) => this.dash.escapeHtml(v);
            if (!rows.length) return '';
            const top = max ?? Math.max(...rows.map(([, n]) => Number(n) || 0), 1);
            const items = rows.map(([label, value, opts = {}]) => {
                const n = Number(value) || 0;
                const pct = top ? Math.min(100, Math.round((n / top) * 100)) : 0;
                const shown = opts.display ?? this.statsNumber(n);
                const cell = opts.goto
                    ? `<button type="button" class="config-dist-label config-dist-label--link" data-stats-goto="${esc(opts.goto)}"
                            title="${esc(this.t('config.statsRowShow', 'Show these in Bookmarks'))}">${esc(label)}</button>`
                    : `<span class="config-dist-label" title="${esc(label)}">${esc(label)}</span>`;
                const t = opts.tone || tone;
                return `
                    <li class="config-dist-row">
                        ${cell}
                        <div class="config-bar config-bar--slim${n ? '' : ' config-bar--empty'}" role="img" aria-label="${esc(label)}: ${esc(String(shown))}">
                            <span class="config-bar-fill${t ? ` config-bar-fill--${t}` : ''}" style="width:${pct}%"></span>
                        </div>
                        <span class="config-dist-count">${esc(String(shown))}</span>
                    </li>`;
            }).join('');
            return `${axis ? this.statsListAxisHeader(axis[0], axis[1]) : ''}<ul class="config-dist-list">${items}</ul>`;
        },

        /**
         * Parts of one whole as a single bar with a legend.
         *
         * parts: [label, count, tone]. A zero part stays in the legend, since
         * "0 discarded" is an answer, but draws no segment.
         */
        statsStack(parts, ariaLabel) {
            const esc = (v) => this.dash.escapeHtml(v);
            const total = parts.reduce((sum, [, n]) => sum + (Number(n) || 0), 0);
            if (!total) return '';
            const segs = parts.filter(([, n]) => Number(n) > 0).map(([label, n, tone]) =>
                `<span class="config-stats-stack-seg config-stats-stack-seg--${esc(tone || 'a')}" style="flex:${Number(n)}" title="${esc(label)}: ${esc(this.statsNumber(n))}"></span>`).join('');
            const legend = parts.map(([label, n, tone]) => `
                <li><span class="config-stats-swatch config-stats-stack-seg--${esc(tone || 'a')}"></span>${esc(label)} <strong>${esc(this.statsNumber(n))}</strong></li>`).join('');
            const spoken = ariaLabel || parts.map(([label, n]) => `${label} ${n}`).join(', ');
            return `
                <div class="config-stats-stack" role="img" aria-label="${esc(spoken)}">${segs}</div>
                <ul class="config-stats-legend">${legend}</ul>`;
        },

        /**
         * A bar chart over time, one or two series, with a readout per bar.
         *
         * The <g> is the hit target and spans the full height, so a short or
         * empty bar can still be pointed at; it is focusable, so the values are
         * on the keyboard too. A screen-reader table carries the same numbers.
         * An optional line (a running total) is drawn on its own scale, whose
         * range the legend names.
         */
        statsColumns({ series, dates, labels = null, axisY, axisX, aria, line = null, lineLabel = '', height = 108 }) {
            const esc = (v) => this.dash.escapeHtml(v);
            const W = 500;
            const H = height;
            const n = dates.length;
            const slot = W / Math.max(1, n);
            const gap = n > 60 ? 1 : 3;
            const barW = Math.max(1, (slot - gap) / series.length - (series.length > 1 ? 1 : 0));
            const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Number(v) || 0)));
            const bars = dates.map((date, i) => {
                const x = i * slot;
                const values = series.map((s) => Number(s.values[i]) || 0);
                const rects = values.map((v, k) => {
                    const h = Math.round((v / max) * H);
                    return `<rect class="config-chart-bar-fill config-chart-bar-fill--${k ? 'b' : 'a'}" x="${(x + gap / 2 + k * (barW + 1)).toFixed(2)}" y="${H - h}" width="${barW.toFixed(2)}" height="${Math.max(h, v > 0 ? 2 : 0)}" rx="1"></rect>`;
                }).join('');
                const spoken = series.map((s, k) => `${values[k]} ${s.label}`).join(', ');
                const extra = series.length > 1
                    ? ` data-bar-value2="${esc(String(values[1]))}" data-bar-label2="${esc(series[1].label)}"`
                    : '';
                return `<g class="config-chart-bar" tabindex="0" role="listitem"
                           data-bar-date="${esc(date)}" data-bar-value="${esc(String(values[0]))}" data-bar-label="${esc(series[0].label)}"${extra}
                           aria-label="${esc(date)}: ${esc(spoken)}">
                    <rect class="config-chart-bar-hit" x="${x.toFixed(2)}" y="0" width="${slot.toFixed(2)}" height="${H}"></rect>
                    ${rects}
                </g>`;
            }).join('');

            let lineSvg = '';
            let lineMax = 0;
            let lineMin = 0;
            if (Array.isArray(line) && line.length === n) {
                const nums = line.map((v) => Number(v) || 0);
                lineMax = Math.max(1, ...nums);
                lineMin = Math.min(0, ...nums);
                const span = (lineMax - lineMin) || 1;
                const pts = nums.map((v, i) => `${(i * slot + slot / 2).toFixed(1)},${(H - ((v - lineMin) / span) * H).toFixed(1)}`);
                lineSvg = `<polyline class="config-stats-line config-stats-line--overlay" points="${pts.join(' ')}" fill="none"></polyline>`;
            }

            const srHead = `<th scope="col">${esc(axisX)}</th>${series.map((s) => `<th scope="col">${esc(s.label)}</th>`).join('')}${lineSvg ? `<th scope="col">${esc(lineLabel)}</th>` : ''}`;
            const srRows = dates.map((d, i) => `<tr><th scope="row">${esc(d)}</th>${series.map((s) => `<td>${esc(String(Number(s.values[i]) || 0))}</td>`).join('')}${lineSvg ? `<td>${esc(String(line[i]))}</td>` : ''}</tr>`).join('');
            const legend = series.length > 1 || lineSvg
                ? `<div class="config-chart-legend">${series.map((s, k) => `<span class="config-chart-legend-item"><span class="config-chart-swatch config-chart-swatch--${k ? 'b' : 'a'}"></span>${esc(s.label)}</span>`).join('')}${lineSvg
                    ? `<span class="config-chart-legend-item"><span class="config-chart-swatch config-chart-swatch--line"></span>${esc(lineLabel)} (${esc(this.statsNumber(lineMin))} – ${esc(this.statsNumber(lineMax))})</span>`
                    : ''}</div>`
                : '';

            // Kept for mountStatsColumns, which draws the bars with uPlot over
            // the plain chart and its table once the library is there.
            this._statsColumnSpecs = this._statsColumnSpecs || new Map();
            const key = String((this._statsColumnSeq = (this._statsColumnSeq || 0) + 1));
            this._statsColumnSpecs.set(key, { series, dates, labels, aria, line: lineSvg ? line : null, lineLabel, height });
            return `
                ${legend}
                <div class="config-stats-columns-host" data-stats-columns="${key}">
                <div class="config-chart">
                    <div class="config-chart-plot">
                        <span class="config-chart-axis-y" aria-hidden="true">
                            <span class="config-chart-axis-title">${esc(axisY)}</span>
                            <span class="config-chart-axis-ticks"><span>${esc(String(max))}</span><span>0</span></span>
                        </span>
                        <span class="config-chart-plot-area">
                            <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px" role="list" aria-label="${esc(aria)}">${bars}${lineSvg}</svg>
                            <span class="config-chart-ticks" aria-hidden="true">${this.statsActivityTicks({ dateLabels: labels || dates })}</span>
                        </span>
                    </div>
                    <p class="config-chart-axis-x" aria-hidden="true">${esc(axisX)}</p>
                    <div class="config-chart-tip" role="status" aria-live="polite" hidden></div>
                </div>
                <table class="config-sr-only">
                    <caption>${esc(aria)}</caption>
                    <thead><tr>${srHead}</tr></thead>
                    <tbody>${srRows}</tbody>
                </table>
                </div>`;
        },

        /*
         * The bar charts with uPlot (shared/nd-chart.js), in place of the plain
         * chart and its table: a bar per period (two side by side for the
         * inbox's added and triaged), a running total as a line on its own axis
         * on the right, a tooltip, a drag to zoom, and the arrow keys with the
         * period read out. The plain chart stays when uPlot cannot be loaded.
         * Called from bindStats after every paint.
         */
        async mountStatsColumns(root) {
            const hosts = [...(root || document).querySelectorAll('[data-stats-columns]')]
                .filter((host) => !host.querySelector('.nd-chart'));
            if (!hosts.length) return;
            try {
                if (!global.NdChart) {
                    await global.LazyScript.loadScriptOnce('js/shared/nd-chart.js', 'ndChart',
                        () => typeof global.NdChart !== 'undefined');
                }
                await global.NdChart.load();
            } catch {
                return;
            }
            this._statsColumnCharts = (this._statsColumnCharts || []).filter((c) => {
                if (c.plot && document.contains(c.plot.root)) return true;
                c.destroy();
                return false;
            });
            const num = (v) => this.statsNumber(Math.round(v));
            hosts.forEach((host) => {
                // Specs of a body repainted before it was drawn go too.
                for (const k of [...(this._statsColumnSpecs?.keys() || [])]) {
                    if (!document.querySelector(`[data-stats-columns="${k}"]`)) this._statsColumnSpecs.delete(k);
                }
                const specKey = host.getAttribute('data-stats-columns');
                const spec = this._statsColumnSpecs?.get(specKey);
                // Used once: every repaint added a spec and none left.
                if (host.isConnected) this._statsColumnSpecs?.delete(specKey);
                if (!host.isConnected || !spec || host.querySelector('.nd-chart')) return;
                const two = spec.series.length > 1;
                const max = Math.max(1, ...spec.series.flatMap((s) => s.values.map((v) => Number(v) || 0)));
                const lineNums = spec.line ? spec.line.map((v) => Number(v) || 0) : null;
                const series = spec.series.map((s, k) => ({
                    label: s.label, values: s.values.map((v) => Number(v) || 0), bars: true,
                    color: k ? '--text-muted' : '--accent-primary', format: num,
                    ...(two ? { align: k ? 1 : -1, barSize: 0.4 } : {}),
                }));
                if (lineNums) {
                    series.push({ label: spec.lineLabel, values: lineNums, color: '--accent-warning',
                        fill: false, width: 2, scale: 'line', format: num });
                }
                const lo = lineNums ? Math.min(0, ...lineNums) : 0;
                const hi = lineNums ? Math.max(1, ...lineNums) : 1;
                // The chart takes the plot area only: the axis names (the y
                // title beside it, the period under it) stay. Its own ticks,
                // tooltip and table replace the plain chart's.
                const area = host.querySelector('.config-chart-plot-area');
                if (!area) return;
                host.querySelector('.config-chart-axis-ticks')?.remove();
                host.querySelector('.config-chart-tip')?.remove();
                host.querySelector(':scope > table.config-sr-only')?.remove();
                this._statsColumnCharts.push(global.NdChart.chart(area, {
                    x: spec.dates.map((_, i) => i),
                    labels: spec.dates,
                    series,
                    format: { tick: num },
                    scales: { y: { range: () => [0, max * 1.1] }, ...(lineNums ? { line: { range: () => [lo, hi * 1.05] } } : {}) },
                    ...(lineNums ? { axes: { line: { format: num, width: 50 } } } : {}),
                    summary: spec.aria,
                    height: spec.height + 24,
                    axisWidth: 40,
                }));
            });
        },

        statsRangeLabel(days) {
            if (days === 365) return this.t('config.statsRangeYear', '1 year');
            return this.t('config.statsRangeDays', '{n} days').replace('{n}', String(days));
        },

        statsRangeChips(attr, current, ranges = DashboardConfig.STATS_RANGES) {
            const esc = (v) => this.dash.escapeHtml(v);
            return `<div class="config-choices config-choices--compact" role="group" aria-label="${esc(this.t('config.statsRangeGroup', 'Period'))}">${ranges.map((d) => {
                const on = d === current;
                return `<button type="button" class="config-choice${on ? ' is-active' : ''}" ${attr}="${d}" aria-pressed="${on}">${esc(this.statsRangeLabel(d))}</button>`;
            }).join('')}</div>`;
        },

        /** The noun for one bucket of the last-used and opens charts. */
        statsActivityBucketUnit() {
            const days = this.statsRange || 30;
            if (days <= 30) return this.t('config.statsAxisUnitDay', 'day');
            if (days <= 90) return this.t('config.statsAxisUnitWeek', 'week');
            return this.t('config.statsAxisUnitMonth', 'month');
        },

        /**
         * Dated ticks along the x-axis, as many as fit at the widest label, and
         * always the last one. The end labels anchor to their own edge so
         * neither hangs outside the panel.
         */
        statsActivityTicks(a) {
            const esc = (v) => this.dash.escapeHtml(v);
            const dates = a.dateLabels || [];
            const n = dates.length;
            if (!n) return '';
            const widest = dates.reduce((w, d) => Math.max(w, String(d).length), 0);
            const fits = Math.floor(440 / (widest * 6 + 16));
            const maxTicks = Math.max(2, Math.min(6, fits, n));
            const step = Math.max(1, Math.round((n - 1) / Math.max(1, maxTicks - 1)));
            const picked = [];
            for (let i = 0; i < n; i += step) picked.push(i);
            if (picked[picked.length - 1] !== n - 1) {
                // Drop the one before the last when it would crowd it.
                if (picked.length > 1 && n - 1 - picked[picked.length - 1] < step / 2) picked.pop();
                picked.push(n - 1);
            }
            const last = picked.length - 1;
            return picked.map((i, k) => {
                const pct = n === 1 ? 50 : ((i + 0.5) / n) * 100;
                const edge = k === 0 ? ' config-chart-tick--first'
                    : k === last ? ' config-chart-tick--last' : '';
                return `<span class="config-chart-tick${edge}" style="left:${pct.toFixed(2)}%">${esc(dates[i])}</span>`;
            }).join('');
        },

        /** What one bar covers, which the selected range decides. */
        statsActivityAxisXLabel(days = this.statsRange || 30) {
            if (days <= 30) return this.t('config.statsAxisPerDay', 'Day (oldest → newest)');
            if (days <= 90) return this.t('config.statsAxisPerWeek', 'Week (oldest → newest)');
            return this.t('config.statsAxisPerMonth', 'Month (oldest → newest)');
        },

        /** The chart in a sentence: the window, its total and its busiest point. */
        statsActivityShape(a) {
            const buckets = Array.isArray(a?.buckets) ? a.buckets : [];
            if (!buckets.length) return '';
            let peak = 0;
            buckets.forEach((v, i) => { if (Number(v) > Number(buckets[peak])) peak = i; });
            const label = a.dateLabels?.[peak] || a.labels?.[peak] || '';
            const total = buckets.reduce((sum, v) => sum + (Number(v) || 0), 0);
            return this.t('config.statsActivityShape',
                '{range}: {total} bookmarks used, busiest on {peak} with {n}.')
                .replace('{range}', this.statsRangeLabel(this.statsRange || 30))
                .replace('{total}', this.statsNumber(total))
                .replace('{peak}', label)
                .replace('{n}', this.statsNumber(Number(buckets[peak]) || 0));
        },

        /** One-line caption naming the scale a set of full-width bars shares. */
        statsScaleCaption(text) {
            return `<p class="config-chart-scale" aria-hidden="true">${this.dash.escapeHtml(text)}</p>`;
        },

        statsPairAxisHeader(labelText, valueText) {
            const esc = (v) => this.dash.escapeHtml(v);
            return `
                <div class="config-dist-axis config-dist-axis--pair" aria-hidden="true">
                    <span>${esc(labelText)}</span>
                    <span>${esc(valueText)}</span>
                </div>`;
        },

        statsListAxisHeader(labelText, valueText) {
            const esc = (v) => this.dash.escapeHtml(v);
            return `
                <div class="config-dist-axis" aria-hidden="true">
                    <span class="config-dist-axis-label">${esc(labelText)}</span>
                    <span class="config-dist-axis-value">${esc(valueText)}</span>
                </div>`;
        },

        /**
         * "8 of 105 shown" under a list that had to cut off, with the button
         * that shows the rest where the bookmarks list can reproduce it.
         */
        statsListTruncationNote(shown, total, cleanupKey) {
            const count = Number(total) || 0;
            if (!shown || count <= shown) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const text = this.t('config.statsListTruncated', '{shown} of {total} shown')
                .replace('{shown}', String(shown)).replace('{total}', String(count));
            const button = cleanupKey && DashboardConfig.CLEANUP_FILTERS[cleanupKey]
                ? `<button type="button" class="config-btn config-btn--small" data-cleanup-goto="${esc(cleanupKey)}">${esc(this.t('config.statsListShowAll', 'Show all in bookmarks'))}</button>`
                : '';
            return `
                <div class="config-list-truncated">
                    <span>${esc(text)}</span>
                    ${button}
                </div>`;
        },

        /** Label and value pairs: [label, value, tone, note]. */
        statsFacts(rows) {
            const esc = (v) => this.dash.escapeHtml(v);
            return `<ul class="config-stat-details">${rows.map(([label, value, tone, sub]) => `
                <li class="config-stat-detail${tone ? ` config-stat-detail--${tone}` : ''}">
                    <span>${esc(label)}${sub ? ` <span class="config-stat-detail-note">${esc(sub)}</span>` : ''}</span>
                    <span class="config-stat-penalty">${esc(String(value))}</span>
                </li>`).join('')}</ul>`;
        },

        /** The line that says a panel ignores the page filter. */
        statsScopeNote(text = '') {
            const page = this.statsScopePage();
            if (!page) return '';
            if ((this.dash.pages || []).length < 2) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            return `<p class="config-panel-note config-stats-scope-note">${esc(
                (text || this.t('config.statsScopeWholeLibrary', 'These figures cover the whole library, not just {page}.'))
                    .replace('{page}', page.name || `#${page.id}`))}</p>`;
        },

        /**
         * A counted phrase: "1 outage", "2 outages". The singular lives under
         * `${key}One`, as in renderStructureSummary.
         */
        statsCount(n, key, many, one) {
            const count = Number(n) || 0;
            return (count === 1 ? this.t(`config.${key}One`, one) : this.t(`config.${key}`, many))
                .replace('{n}', this.statsNumber(count));
        },

        /** Share of `total`, rounded. */
        statsPct(n, total) {
            return Number(total) ? Math.round((Number(n) / Number(total)) * 100) : 0;
        },

        /* ------------------------------------------------------------------
         * The body
         * ------------------------------------------------------------------ */

        renderStatsBody() {
            const s = this.computeStats();
            // Inbox and Server are server-side and still meaningful on an
            // empty dashboard.
            if (!s.total && this.statsTab !== 'inbox' && this.statsTab !== 'server' && this.statsTab !== 'feeds') {
                return this.renderStatsEmpty();
            }
            switch (this.statsTab) {
                case 'usage': return this.renderStatsUsage(s);
                case 'collection': return this.renderStatsCollection(s);
                case 'inbox': return this.renderStatsInbox();
                case 'health': return this.renderStatsHealthTab(s);
                case 'server': return this.renderStatsServer();
                case 'feeds': return this.renderStatsFeeds();
                default: return this.renderStatsOverview(s);
            }
        },

        /* ------------------------------------------------------------------
         * Overview
         * ------------------------------------------------------------------ */

        renderStatsOverview(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const h = this._statsHealth;
            const ago = this.statsScopePage() ? null : this.statsTrendPointDaysAgo(7);
            const delta = ago && Number.isFinite(Number(ago.n)) ? Number(s.total) - Number(ago.n) : 0;
            const healthySeries = this.statsHealthySeries(this._statsTrend || []).map((p) => p.pct);
            const all = this.statsScopedBookmarks();
            // The chart below draws the same thirty days, so the two agree.
            const activity30 = this.computeActivity(all, 30);
            const used30 = activity30.activeCount;
            const inbox = this.statsInboxFigures();
            const fleet = h?.fleet;
            const uptime = this.statsUptimePct(fleet?.uptime30d);

            const kpis = this.statsKpis([
                {
                    label: this.t('config.statsBookmarks', 'Bookmarks'),
                    value: this.statsNumber(s.total),
                    delta: delta ? `${delta > 0 ? '+' : '−'}${this.statsNumber(Math.abs(delta))}` : null,
                    deltaNote: this.t('config.statsDeltaWeek', 'this week'),
                    spark: this.statsScopePage() ? null : (this._statsTrend || []).slice(-30).map((p) => p.n),
                },
                this.statsHealthyKpi(h, healthySeries),
                {
                    label: this.t('config.statsUsed30', 'Used last 30 days'),
                    value: this.statsNumber(used30),
                    detail: this.t('config.statsOfTotal', 'of {n}').replace('{n}', this.statsNumber(s.total)),
                },
                {
                    label: this.t('config.statsInboxUnreadKpi', 'Inbox unread'),
                    value: inbox ? this.statsNumber(inbox.unread) : (this._statsInboxItems === null ? '—' : '…'),
                    detail: inbox && inbox.backlog
                        ? this.t('config.statsInboxOlder30', '{n} older than 30 days').replace('{n}', this.statsNumber(inbox.backlog))
                        : '',
                    tone: inbox && inbox.backlog ? 'warn' : undefined,
                },
                {
                    label: this.t('config.statsUptime30', 'Uptime 30 days'),
                    value: uptime === null ? '—' : `${this.statsNumber(uptime)}%`,
                    detail: fleet && Number(fleet.monitors)
                        ? this.statsCount(fleet.monitors, 'statsMonitorsCount', '{n} monitors', '{n} monitor')
                        : this.t('config.statsNoMonitors', 'no monitors'),
                    tone: uptime === null ? undefined : (uptime >= 99 ? 'good' : (uptime >= 95 ? 'warn' : 'bad')),
                },
                {
                    label: this.t('config.statsScoreTitle', 'Cleanup score'),
                    value: String(s.cleanup.score),
                    detail: this.t('config.statsOutOf100', 'out of 100'),
                    tone: s.cleanup.score >= 80 ? 'good' : (s.cleanup.score >= 50 ? 'warn' : 'bad'),
                },
            ], 'config-tiles--overview');

            const goto = (tab) => `<button type="button" class="config-btn config-btn--small" data-stats-tab-goto="${tab}">${esc(this.statsTabLabel(tab))} →</button>`;
            const scopeNote = this.statsScopeNote(this.t('config.statsScopeOverview',
                'Healthy, uptime, the inbox and the server cover the whole library, not just {page}.'));
            return scopeNote + kpis + this.statsGrid([
                this.renderStatsAttention(s),
                this.renderStatsScore(s),
                this.statsPanel({
                    title: this.t('config.statsLastUsed30Title', 'Bookmarks last used, 30 days'),
                    right: goto('usage'),
                    body: this.statsColumns({
                        series: [{ values: activity30.buckets, label: this.t('config.statsActivityUsedLabel', 'bookmarks last used') }],
                        dates: activity30.dateLabels,
                        axisY: this.t('config.statsAxisBookmarksUsed', 'Bookmarks'),
                        axisX: this.statsActivityAxisXLabel(30),
                        aria: this.t('config.statsSparklineAriaView', 'Bookmarks last used per period'),
                        height: 80,
                    }),
                }),
                this.statsPanel({
                    title: this.t('config.statsHealthyShareTitle', 'Healthy share'),
                    right: goto('health'),
                    body: this.renderStatsHealthLine(this._statsTrend || [], { compact: true }),
                }),
            ]);
        },

        statsHealthyKpi(h, series) {
            const label = this.t('config.statsHealthy', 'Healthy');
            if (!h) return { label, value: h === null ? '—' : '…' };
            const total = Math.max(1, h.healthy + h.broken + h.monitorDown + h.content + h.unchecked);
            const pct = Math.round((h.healthy / total) * 100);
            const bad = h.broken + h.monitorDown + h.content;
            const known = series.filter((v) => v !== null);
            return {
                label,
                value: `${pct}%`,
                detail: bad
                    ? this.t('config.statsNotAnswering', '{n} not answering').replace('{n}', this.statsNumber(bad))
                    : this.t('config.statsAllAnswering', 'everything answers'),
                // Red is for a collection in trouble; a few links out of many
                // is something to look at, not an alarm.
                tone: !bad ? 'good' : (pct >= 95 ? 'warn' : 'bad'),
                spark: known.slice(-30),
                sparkRange: [Math.min(90, ...known), 100],
            };
        },

        /** Share of successful checks in a fleet window, or null without samples. */
        statsUptimePct(window) {
            const samples = Number(window?.samples) || 0;
            if (!samples) return null;
            return Math.round((Number(window.ratio) || 0) * 1000) / 10;
        },

        /**
         * The link that has been failing longest. From the report, like the
         * count it stands beside; from the bookmarks only when no page filter
         * narrows those to a different set.
         */
        statsOldestBroken(s) {
            const h = this._statsHealth;
            if (Number(h?.oldestBrokenAt)) return { at: Number(h.oldestBrokenAt), name: h.oldestBrokenName };
            if (this.statsScopePage()) return { at: 0, name: '' };
            return { at: Number(s.oldestBrokenAt) || 0, name: s.oldestBrokenName };
        },

        /**
         * What needs doing, each with the button that does it.
         *
         * Replaces three panels that said the same things three ways. A line
         * appears only when its number is above zero: an install with nothing
         * broken is not told so in a list of things to do.
         */
        renderStatsAttention(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const h = this._statsHealth;
            const lines = [];

            const broken = Number(h?.broken || 0) + Number(h?.monitorDown || 0) + Number(h?.content || 0);
            if (broken > 0) {
                const oldest = this.statsOldestBroken(s);
                lines.push({
                    key: 'broken',
                    tone: 'bad',
                    text: oldest.at
                        ? this.statsCount(broken, 'statsAttnBrokenOldest', '{n} links are not answering. Longest: {name}, {when}.',
                            '{n} link is not answering: {name}, {when}.')
                            .replace('{name}', oldest.name || '—')
                            .replace('{when}', this.statsRelativeTime(oldest.at))
                        : this.statsCount(broken, 'statsSummaryBroken', '{n} links are not answering.', '{n} link is not answering.'),
                    button: `<button type="button" class="config-btn config-btn--small" data-stats-action="open-health-view">${esc(this.t('config.statsOpenHealthView', 'Open in Bookmarks'))}</button>`,
                });
            }

            const certs = this.statsCertificateRows();
            if (certs.length) {
                const first = certs[0];
                lines.push({
                    key: 'certs',
                    tone: first.days < 0 ? 'bad' : 'warn',
                    text: (Math.abs(first.days) === 1
                        ? (first.days < 0
                            ? this.t('config.statsAttnCertExpiredOne', 'The certificate for {host} expired yesterday.')
                            : this.t('config.statsAttnCertSoonOne', 'The certificate for {host} expires tomorrow.'))
                        : (first.days < 0
                            ? this.t('config.statsAttnCertExpired', 'The certificate for {host} expired {days} days ago.')
                            : this.t('config.statsAttnCertSoon', 'The certificate for {host} expires in {days} days.')))
                        .replace('{host}', first.host)
                        .replace('{days}', String(Math.abs(first.days)))
                        + (certs.length > 1
                            ? ` ${this.t('config.statsAttnCertMore', '{n} more within your warning window.').replace('{n}', String(certs.length - 1))}`
                            : ''),
                    button: `<button type="button" class="config-btn config-btn--small" data-stats-tab-goto="health">${esc(this.t('config.statsCleanupShow', 'Show'))}</button>`,
                });
            }

            const inbox = this.statsInboxFigures();
            if (inbox && inbox.backlog > 0) {
                lines.push({
                    key: 'inbox',
                    tone: 'warn',
                    text: this.statsCount(inbox.backlog, 'statsAttnInbox', '{n} unread inbox items are older than 30 days.',
                        '{n} unread inbox item is older than 30 days.'),
                    button: `<button type="button" class="config-btn config-btn--small" data-stats-tab-goto="inbox">${esc(this.statsTabLabel('inbox'))}</button>`,
                });
            }

            lines.push(...this.statsServerAttention());

            const never = Number(s.neverOpened) || 0;
            const once = Number(s.openedOnce) || 0;
            if (never + once > 0) {
                lines.push({
                    key: 'unused',
                    tone: 'muted',
                    // Whichever of the two is zero is left out of the line.
                    text: never && once
                        ? this.t('config.statsAttnUnused', '{never} bookmarks never opened, {once} opened only once.')
                            .replace('{never}', this.statsNumber(never))
                            .replace('{once}', this.statsNumber(once))
                        : (never
                            ? this.statsCount(never, 'statsAttnNever', '{n} bookmarks never opened.', '{n} bookmark never opened.')
                            : this.statsCount(once, 'statsAttnOnce', '{n} bookmarks opened only once.', '{n} bookmark opened only once.')),
                    button: `<button type="button" class="config-btn config-btn--small" data-cleanup-goto="${never ? 'never' : 'once'}">${esc(this.t('config.statsSummaryTidy', 'Work through them'))}</button>`,
                });
            }

            const body = lines.length
                ? `<ul class="config-stats-attention">${lines.map((l) => `
                    <li class="config-stats-attention-row config-stats-attention-row--${l.tone}" data-attention="${l.key}">
                        <span class="config-stats-attention-dot" aria-hidden="true"></span>
                        <span class="config-stats-attention-text">${esc(l.text)}</span>
                        ${l.button}
                    </li>`).join('')}</ul>`
                : `<p class="config-panel-empty">${esc(this.t('config.statsAttnNone', 'Nothing needs attention.'))}</p>`;

            const habit = this.statsHabitSentence(s);
            return this.statsPanel({
                title: this.t('config.statsAttnTitle', 'Needs attention'),
                span: 8,
                body: `${habit ? `<p class="config-panel-note config-stats-headline">${esc(habit)}</p>` : ''}${body}`,
                cls: 'config-stats-summary',
            });
        },

        /**
         * Which way of reaching for a bookmark is yours, in one sentence.
         * Scoped like every figure it is worked out from.
         */
        statsHabitSentence(s) {
            const total = Number(s.total) || 0;
            if (!total) return '';
            const shortcutPct = this.statsPct(s.withShortcut, total);
            const taggedPct = this.statsPct(s.tagged, total);
            const c = s.concentration || {};
            if (!Number(c.usedCount)) {
                return this.t('config.statsHeadlineUnused', 'Nothing has been opened yet, so there is no habit to read from this collection.');
            }
            if (shortcutPct >= 60 && shortcutPct > taggedPct) {
                return this.t('config.statsHeadlineShortcuts',
                    'You reach for bookmarks by keystroke: {pct}% carry a shortcut, against {tagPct}% carrying tags.')
                    .replace('{pct}', String(shortcutPct)).replace('{tagPct}', String(taggedPct));
            }
            if (taggedPct >= 60) {
                return this.t('config.statsHeadlineTags',
                    'You organise by tag: {pct}% of bookmarks carry one, against {shortcutPct}% carrying a shortcut.')
                    .replace('{pct}', String(taggedPct)).replace('{shortcutPct}', String(shortcutPct));
            }
            if (Number(c.share) >= 50) {
                return this.t('config.statsHeadlineNarrow',
                    'A narrow habit on a broad collection: your busiest {top} bookmarks account for {share}% of all opens.')
                    .replace('{top}', String(c.topCount)).replace('{share}', String(c.share));
            }
            return this.t('config.statsHeadlineBroad',
                'Your usage is spread out: {used} of {total} bookmarks have been opened, with no small group dominating.')
                .replace('{used}', String(c.usedCount)).replace('{total}', String(total));
        },

        renderStatsScore(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const { score, details } = s.cleanup;
            const tone = score >= 80 ? 'good' : (score >= 50 ? 'warn' : 'crit');
            const rows = details.map((d) => `
                <li class="config-stat-detail config-stat-detail--${esc(d.type)}">
                    <span>${esc(d.text)}</span>
                    ${d.penalty ? `<span class="config-stat-penalty">−${esc(String(d.penalty))}</span>` : ''}
                </li>`).join('');
            return this.statsPanel({
                title: this.t('config.statsScoreTitle', 'Cleanup score'),
                span: 4,
                info: this.t('config.statsScoreHint', 'Starts at 100 and loses points for bookmarks you never open, links gone stale, duplicate URLs and clashing shortcuts.'),
                body: `
                    <div class="config-score">
                        <span class="config-score-value config-score-value--${tone}">${esc(String(score))}</span>
                        <div class="config-bar" role="img" aria-label="${esc(this.t('config.statsScoreTitle', 'Cleanup score'))}: ${score}/100">
                            <span class="config-bar-fill config-bar-fill--${tone}" style="width:${score}%"></span>
                        </div>
                    </div>
                    <ul class="config-stat-details">${rows}</ul>`,
            });
        },

        /* ------------------------------------------------------------------
         * Usage
         * ------------------------------------------------------------------ */

        renderStatsUsage(s) {
            const all = this.statsScopedBookmarks();
            const c = s.concentration || {};
            const recent = all.filter((b) => Number(b.lastOpened || 0) >= Date.now() - 48 * 3600000).length;
            const kpis = this.statsKpis([
                {
                    label: this.t('config.statsOpensAllTime', 'Opens, all time'),
                    value: this.statsNumber(c.totalOpens || 0),
                    detail: this.statsCount(c.usedCount, 'statsBookmarksUsedN', '{n} bookmarks used', '{n} bookmark used'),
                },
                {
                    label: this.t('config.statsUsedInRange', 'Used in {range}').replace('{range}', this.statsRangeLabel(this.statsRange || 30)),
                    value: this.statsNumber(s.activity.activeCount),
                    detail: this.t('config.statsPctOfCollection', '{pct}% of the collection')
                        .replace('{pct}', String(this.statsPct(s.activity.activeCount, s.total))),
                },
                {
                    label: this.t('config.statsLast48h', 'Last 48 hours'),
                    value: this.statsNumber(recent),
                    detail: this.t('config.statsBookmarksOpened', 'bookmarks opened'),
                },
                {
                    label: this.t('config.statsTop10Share', 'Top 10 share'),
                    value: `${c.share || 0}%`,
                    detail: this.t('config.statsOfAllOpens', 'of all opens'),
                },
                {
                    label: this.t('config.statsNeverOpened', 'Never opened'),
                    value: this.statsNumber(s.neverOpened),
                    detail: `${this.statsPct(s.neverOpened, s.total)}%`,
                    tone: s.neverOpened ? 'warn' : undefined,
                },
                {
                    label: this.t('config.statsOpenedOnce', 'Opened once'),
                    value: this.statsNumber(s.openedOnce),
                    detail: `${this.statsPct(s.openedOnce, s.total)}%`,
                    tone: s.openedOnce ? 'warn' : undefined,
                },
            ]);
            return kpis + this.statsGrid([
                this.renderStatsOpens(s, all),
                this.renderStatsHeatmap(all),
                this.renderStatsCurve(all),
                this.renderStatsRecency(all),
                this.renderStatsOpenBands(all),
                ...this.renderStatsTopLists(s),
                ...this.renderStatsMovers(all),
                this.renderStatsForgotten(all),
                this.renderStatsTagOpens(all),
                this.renderStatsShortcuts(s),
                this.renderStatsOpensByPage(all),
                ...this.renderStatsOpenWays(),
            ]);
        },

        /**
         * Which chart the opens panel shows.
         *
         * The reader's own pick when they made one. Otherwise the real opens
         * from openLog once it reaches back two weeks, and the last-used chart
         * until then: two days of log drawn across a month would read as a
         * collapse in use.
         */
        statsOpensModeFor(span) {
            if (this.statsOpensMode === 'opens' || this.statsOpensMode === 'lastUsed') return this.statsOpensMode;
            return span >= 14 ? 'opens' : 'lastUsed';
        },

        renderStatsOpens(s, all) {
            const esc = (v) => this.dash.escapeHtml(v);
            const range = this.statsRange || 30;
            const log = this.statsOpenLogSeries(all, range);
            const mode = this.statsOpensModeFor(log.span);
            const modes = [
                ['opens', this.t('config.statsModeOpens', 'Opens')],
                ['lastUsed', this.t('config.statsModeLastUsed', 'Last used')],
            ].map(([key, label]) => `<button type="button" class="config-choice${mode === key ? ' is-active' : ''}" data-stats-opens-mode="${key}" aria-pressed="${mode === key}">${esc(label)}</button>`).join('');
            const right = `${this.statsRangeChips('data-stats-range', range)}<div class="config-choices config-choices--compact" role="group" aria-label="${esc(this.t('config.statsModeGroup', 'Measure'))}">${modes}</div>`;

            const dateFmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short' });
            let body;
            let title;
            let info;
            if (mode === 'opens') {
                title = this.t('config.statsOpensTitle', 'Opens over time');
                info = this.t('config.statsOpensInfo', 'Every time a bookmark was opened. nextDash keeps the last 400 days of opens per bookmark.');
                if (!log.total) {
                    body = `<p class="config-panel-empty">${esc(this.t('config.statsOpensEmpty', 'No opens recorded in this period. Opens are kept from the moment this chart arrived, so it fills in as you use your bookmarks.'))}</p>`;
                } else {
                    const labels = log.dates.map((t) => {
                        if (log.bucketDays === 1) return dateFmt.format(new Date(t));
                        const end = new Date(t);
                        end.setDate(end.getDate() + log.bucketDays - 1);
                        return `${dateFmt.format(new Date(t))} – ${dateFmt.format(end)}`;
                    });
                    const figures = [`<span><strong>${esc(this.statsNumber(log.total))}</strong> ${esc(this.t('config.statsOpensInPeriod', 'opens in this period'))}</span>`];
                    if (log.prevTotal !== null) {
                        const diff = log.total - log.prevTotal;
                        const pct = log.prevTotal ? Math.round((diff / log.prevTotal) * 100) : null;
                        figures.push(`<span class="config-stat-trend config-stat-trend--${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '▲' : '▼'} ${esc(pct === null
                            ? this.statsNumber(Math.abs(diff))
                            : `${Math.abs(pct)}%`)} ${esc(this.t('config.statsVsPrevious', 'against the {range} before').replace('{range}', this.statsRangeLabel(range)))}</span>`);
                    }
                    if (range > log.span + 1) {
                        figures.push(`<span class="config-stat-sub">${esc(this.statsCount(Math.max(1, log.span), 'statsOpensSince', 'Recorded for {n} days so far.', 'Recorded for {n} day so far.'))}</span>`);
                    }
                    body = `<div class="config-stat-figures">${figures.join('')}</div>` + this.statsColumns({
                        series: [{ values: log.buckets, label: this.t('config.statsOpensLabel', 'opens') }],
                        dates: labels,
                        axisY: this.t('config.statsAxisOpens', 'Opens'),
                        axisX: this.statsActivityAxisXLabel(range),
                        aria: this.t('config.statsOpensTitle', 'Opens over time'),
                    });
                }
            } else {
                const a = s.activity;
                title = this.t('config.statsActivityTitle', 'Bookmarks used over time');
                info = this.t('config.statsActivityNote', 'Each bar counts the bookmarks whose last use falls in that period. A bookmark appears once, on the day you last opened it.');
                const noneInPeriod = !a.buckets.length || a.buckets.every((v) => !v);
                body = noneInPeriod
                    ? `<p class="config-panel-empty">${esc(Number(a.totalOpens) > 0
                        ? this.t('config.statsNoActivity', 'No bookmarks were used in this period.')
                        : this.t('config.statsNoActivityEver', 'Nothing has been opened yet, so there is nothing to plot. This fills in as you use your bookmarks.'))}</p>`
                    : `<div class="config-stat-figures">
                            <span><strong>${esc(this.statsNumber(a.activeCount))}</strong> ${esc(this.t('config.statsBookmarksUsedWord', 'bookmarks used'))}</span>
                        </div>
                        <p class="config-chart-summary">${esc(this.statsActivityShape(a))}</p>
                        ${this.statsColumns({
                            series: [{ values: a.buckets, label: this.t('config.statsActivityUsedLabel', 'bookmarks last used') }],
                            dates: a.dateLabels,
                            axisY: this.t('config.statsAxisBookmarksUsed', 'Bookmarks'),
                            axisX: this.statsActivityAxisXLabel(range),
                            aria: this.t('config.statsSparklineAriaView', 'Bookmarks last used per period'),
                        })}`;
            }
            return this.statsPanel({ title, info, right, body, span: 12, id: 'config-stats-opens', cls: `config-stats-opens--${mode}` });
        },

        /** Weekday by hour, from openLog, in the reader's own time. */
        renderStatsHeatmap(all) {
            const esc = (v) => this.dash.escapeHtml(v);
            const { grid, total } = this.statsOpenHeatmap(all);
            const title = this.t('config.statsHeatTitle', 'When you open bookmarks');
            const info = this.t('config.statsHeatInfo', 'Opens by weekday and hour, in your own time zone.');
            const MIN = 20;
            if (total < MIN) {
                return this.statsPanel({
                    title,
                    info,
                    cls: 'config-stats-heat-panel',
                    body: `<p class="config-panel-empty config-stats-heat-empty">${esc(this.t('config.statsHeatEmpty',
                        'Fills in as you open bookmarks. {n} opens recorded so far; the pattern shows from {min}.')
                        .replace('{n}', this.statsNumber(total)).replace('{min}', String(MIN)))}</p>`,
                });
            }
            const weekday = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { weekday: 'short' });
            // 28 September 2026 is a Monday; the grid is Monday first.
            const days = [0, 1, 2, 3, 4, 5, 6].map((i) => weekday.format(new Date(2026, 8, 28 + i)));
            const max = Math.max(1, ...grid.flat());
            let busiest = [0, 0];
            grid.forEach((row, d) => row.forEach((v, hr) => { if (v > grid[busiest[0]][busiest[1]]) busiest = [d, hr]; }));
            const head = `<span></span>${Array.from({ length: 24 }, (_, hr) => `<span class="config-stats-heat-hour">${hr % 6 === 0 ? hr : ''}</span>`).join('')}`;
            const rows = grid.map((row, d) => `<span class="config-stats-heat-day">${esc(days[d])}</span>${row.map((v, hr) =>
                `<span class="config-stats-heat-cell${v ? '' : ' is-empty'}" style="--heat:${(v / max).toFixed(2)}" title="${esc(days[d])} ${hr}:00 · ${v}"></span>`).join('')}`).join('');
            const summary = this.t('config.statsHeatBusiest', 'Busiest: {day} around {hour}:00, from {n} opens.')
                .replace('{day}', days[busiest[0]]).replace('{hour}', String(busiest[1])).replace('{n}', this.statsNumber(total));
            return this.statsPanel({
                title,
                info,
                cls: 'config-stats-heat-panel',
                body: `<div class="config-stats-heat" role="img" aria-label="${esc(summary)}">${head}${rows}</div>
                    <p class="config-panel-note">${esc(summary)}</p>`,
            });
        },

        /** The running share of opens, from the busiest bookmark down. */
        renderStatsCurve(all) {
            const esc = (v) => this.dash.escapeHtml(v);
            const c = this.statsConcentrationCurve(all);
            const title = this.t('config.statsCurveTitle', 'How concentrated your use is');
            if (!c.total) {
                return this.statsPanel({
                    title,
                    body: `<p class="config-panel-empty">${esc(this.t('config.statsConcentrationEmpty', 'Nothing has been opened yet, so there is no usage to weigh up.'))}</p>`,
                });
            }
            const W = 460;
            const H = 110;
            const L = 34;
            const n = Math.max(1, c.used);
            const x = (rank) => L + (rank / n) * (W - L - 8);
            const y = (pct) => 6 + H - (pct / 100) * H;
            const d = c.points.map(([r, p], i) => `${i ? 'L' : 'M'}${x(r).toFixed(1)} ${y(p).toFixed(1)}`).join('');
            const grid = [0, 50, 100].map((t) => `<line class="config-stats-grid-line" x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"></line><text x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${t}%</text>`).join('');
            const marks = Object.entries(c.marks).map(([rank, pct]) => `<circle class="config-stats-curve-dot" cx="${x(Number(rank)).toFixed(1)}" cy="${y(pct).toFixed(1)}" r="3"></circle>`).join('');
            const ticks = [0, Math.round(n / 2), n].map((t, i) => `<text x="${x(t).toFixed(1)}" y="${H + 22}" text-anchor="${i === 0 ? 'start' : (i === 2 ? 'end' : 'middle')}">${t}</text>`).join('');
            const markRows = Object.entries(c.marks).map(([rank, pct]) => [
                this.t('config.statsConcentrationTop', 'Top {n}').replace('{n}', rank), pct, { display: `${pct}%` },
            ]);
            const top = Math.min(10, c.used);
            const sentence = this.t('config.statsConcentrationBody', 'Your top {top} bookmarks account for {share}% of all {total} opens.')
                .replace('{top}', String(top))
                .replace('{share}', String(c.points[top][1]))
                .replace('{total}', this.statsNumber(c.total));
            return this.statsPanel({
                title,
                info: this.t('config.statsCurveInfo', 'Bookmarks ranked by opens (across) against their running share of all opens (up). The dashed line is perfectly even use.'),
                body: `
                    <div class="config-stats-curve">
                        <svg viewBox="0 0 ${W} ${H + 28}" role="img" aria-label="${esc(sentence)}">
                            ${grid}
                            <path class="config-stats-curve-even" d="M${x(0)} ${y(0)} L${x(n)} ${y(100)}"></path>
                            <path class="config-stats-curve-area" d="${d} L${x(n)} ${y(0)} Z"></path>
                            <path class="config-stats-curve-line" d="${d}"></path>
                            ${marks}
                            ${ticks}
                        </svg>
                    </div>
                    <p class="config-panel-note">${esc(sentence)}</p>
                    ${this.statsBars(markRows, { max: 100 })}`,
            });
        },

        renderStatsRecency(all) {
            const labels = {
                lt7: this.t('config.statsRecLt7', 'Less than 7 days ago'),
                d7_30: this.t('config.statsRec7to30', '7 to 30 days ago'),
                d30_90: this.t('config.statsRec30to90', '30 to 90 days ago'),
                gt90: this.t('config.statsRecGt90', 'Over 90 days ago'),
                never: this.t('config.statsRecNever', 'Never'),
            };
            const tones = { d30_90: 'warn', gt90: 'warn', never: 'crit' };
            return this.statsPanel({
                title: this.t('config.statsRecencyTitle', 'Last opened'),
                info: this.t('config.statsRecencyInfo', 'Every bookmark by when it was last opened.'),
                body: this.statsBars(this.statsRecency(all).map(([k, n]) => [labels[k], n, { tone: tones[k] }]),
                    { axis: [this.t('config.statsAxisLastOpened', 'Last opened'), this.t('config.statsAxisBookmarks', 'Bookmarks')] }),
            });
        },

        renderStatsOpenBands(all) {
            const labels = {
                0: this.t('config.statsBandNever', 'Never'),
                1: this.t('config.statsBandOnce', 'Once'),
                '2-4': this.t('config.statsBand2to4', '2 to 4 times'),
                '5-9': this.t('config.statsBand5to9', '5 to 9 times'),
                '10+': this.t('config.statsBand10', '10 times or more'),
            };
            return this.statsPanel({
                title: this.t('config.statsBandsTitle', 'Times opened'),
                body: this.statsBars(this.statsOpenCountBands(all).map(([k, n]) => [labels[k], n, {
                    tone: k === '0' ? 'crit' : (k === '1' ? 'warn' : ''),
                }]), { axis: [this.t('config.statsAxisOpened', 'Opened'), this.t('config.statsAxisBookmarks', 'Bookmarks')] }),
            });
        },

        /** Most opened and most used tags, eight rows each. */
        renderStatsTopLists(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const totals = s.listTotals || {};
            const opened = s.topOpened.length
                ? this.statsBars(s.topOpened.map(([label, n]) => [label, n, { goto: `bookmark:${label}` }]),
                    { axis: [this.t('config.statsAxisBookmark', 'Bookmark'), this.t('config.statsAxisOpens', 'Opens')] })
                    + this.statsListTruncationNote(s.topOpened.length, totals.topOpened)
                : `<p class="config-panel-empty">${esc(this.t('config.statsNoOpens', 'Nothing has been opened yet.'))}</p>`;
            const tags = s.topTags.length
                ? this.statsBars(s.topTags.map(([label, n]) => [label, n, { goto: `tag:${label}` }]),
                    { axis: [this.t('config.statsAxisTag', 'Tag'), this.t('config.statsAxisBookmarks', 'Bookmarks')] })
                    + this.statsListTruncationNote(s.topTags.length, totals.topTags)
                : `<p class="config-panel-empty">${esc(this.t('config.noTagsYet', 'No tags yet.'))}</p>`;
            return [
                this.statsPanel({ title: this.t('config.statsTopOpened', 'Most opened'), body: opened }),
                this.statsPanel({ title: this.t('config.statsTopTags', 'Most used tags'), body: tags }),
            ];
        },

        /** The shortcuts that earn their keystroke, and the ones that never did. */
        renderStatsShortcuts(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const all = this.statsScopedBookmarks();
            const withShortcut = all.filter((b) => String(b.shortcut || '').trim());
            const unused = withShortcut.filter((b) => !Number(b.openCount)).length;
            const rows = [...withShortcut]
                .sort((a, b) => (Number(b.openCount) || 0) - (Number(a.openCount) || 0))
                .slice(0, DashboardConfig.STATS_LIST_LIMIT)
                .map((b) => [`${String(b.shortcut).toUpperCase()} · ${b.name || b.url}`, Number(b.openCount) || 0]);
            const body = `
                <p class="config-panel-note">${esc(this.t('config.statsShortcutCoverage', '{count} of {total} bookmarks have a shortcut ({pct}%)')
                    .replace('{count}', String(s.withShortcut))
                    .replace('{total}', String(s.total))
                    .replace('{pct}', String(this.statsPct(s.withShortcut, s.total))))}</p>
                ${rows.length
                    ? this.statsBars(rows, { axis: [this.t('config.statsColShortcut', 'Shortcut'), this.t('config.statsAxisOpens', 'Opens')] })
                    : `<p class="config-panel-empty">${esc(this.t('config.statsNoData', 'No data yet'))}</p>`}
                ${unused ? `<p class="config-panel-note">${esc(this.t('config.statsShortcutsUnused', 'Shortcuts on bookmarks never opened: {n}.')
                    .replace('{n}', this.statsNumber(unused)))}</p>` : ''}`;
            return this.statsPanel({ title: this.t('config.statsShortcutsTitle', 'Shortcuts'), body, id: 'config-stats-shortcuts' });
        },

        /**
         * What is used more than a month ago, and what less, from openLog. Two
         * panels once the log covers both months, one that says so until then.
         */
        renderStatsMovers(all) {
            const esc = (v) => this.dash.escapeHtml(v);
            const m = this.statsMovers(all);
            const info = this.t('config.statsMoversInfo', 'Opens in the last 30 days against the 30 days before. A difference of one is left out.');
            const upTitle = this.t('config.statsRisersTitle', 'Opened more than last month');
            const downTitle = this.t('config.statsFallersTitle', 'Opened less than last month');
            if (!m.ready) {
                return [this.statsPanel({
                    title: this.t('config.statsMoversTitle', 'Opened more or less than last month'),
                    info,
                    body: `<p class="config-panel-empty">${esc(this.t('config.statsMoversWaiting', 'Two months of opens are needed to compare. This fills in as you use your bookmarks.'))}</p>`,
                })];
            }
            const axis = [this.t('config.statsAxisBookmark', 'Bookmark'), this.t('config.statsAxisBeforeNow', 'Before → now')];
            const panel = (title, rows, empty, tone) => this.statsPanel({
                title,
                info,
                body: rows.length
                    ? this.statsBars(rows.slice(0, 6).map((r) => [r.name, Math.abs(r.diff), {
                        goto: `bookmark:${r.name}`, tone, display: `${this.statsNumber(r.prev)} → ${this.statsNumber(r.cur)}`,
                    }]), { axis }) + this.statsListTruncationNote(Math.min(6, rows.length), rows.length)
                    : `<p class="config-panel-empty">${esc(empty)}</p>`,
            });
            return [
                panel(upTitle, m.risers, this.t('config.statsRisersNone', 'Nothing was opened clearly more than the month before.'), 'good'),
                panel(downTitle, m.fallers, this.t('config.statsFallersNone', 'Nothing was opened clearly less than the month before.'), 'warn'),
            ];
        },

        /** Used often once, and not for a month. */
        renderStatsForgotten(all) {
            const rows = this.statsForgottenFavourites(all);
            // Nothing forgotten needs no panel: it left a hole beside its neighbour.
            if (!rows.length) return '';
            return this.statsPanel({
                title: this.t('config.statsForgottenTitle', 'Forgotten favourites'),
                info: this.t('config.statsForgottenInfo', 'Bookmarks opened five times or more, but not in the last 30 days.'),
                id: 'config-stats-forgotten',
                body: this.statsBars(rows.slice(0, 6).map((r) => [r.name, r.opens, {
                    goto: `bookmark:${r.name}`,
                    display: this.t('config.statsForgottenRow', '{n}× · {days} d').replace('{n}', this.statsNumber(r.opens)).replace('{days}', this.statsNumber(r.idleDays)),
                }]), { axis: [this.t('config.statsAxisBookmark', 'Bookmark'), this.t('config.statsAxisOpensIdle', 'Opens · days ago')] })
                    + this.statsListTruncationNote(Math.min(6, rows.length), rows.length),
            });
        },

        /** Which subjects are used, beside "Most used tags", which counts what is saved. */
        renderStatsTagOpens(all) {
            const rows = this.statsOpensPerTag(all);
            if (!rows.length) return '';
            const shown = rows.slice(0, DashboardConfig.STATS_LIST_LIMIT);
            return this.statsPanel({
                title: this.t('config.statsTagOpensTitle', 'Opens per tag'),
                info: this.t('config.statsTagOpensInfo', 'Every open of a bookmark with this tag. A bookmark with two tags counts under both.'),
                id: 'config-stats-tag-opens',
                body: this.statsBars(shown.map((r) => [r.label, r.opens, { goto: `tag:${r.label}` }]),
                    { axis: [this.t('config.statsAxisTag', 'Tag'), this.t('config.statsAxisOpens', 'Opens')] })
                    + this.statsListTruncationNote(shown.length, rows.length),
            });
        },

        /** Where an open was made, as words. */
        statsOpenSourceLabel(key) {
            const map = {
                dashboard: ['config.statsSourceDashboard', 'Dashboard'],
                search: ['config.statsSourceSearch', 'Search'],
                recent: ['config.statsSourceRecent', 'Recent'],
                config: ['config.statsSourceConfig', 'Config and Bookmarks'],
                'context-menu': ['config.statsSourceMenu', 'Right-click menu'],
                health: ['config.statsSourceHealth', 'Health'],
                shortcut: ['config.statsSourceShortcut', 'Shortcut'],
            };
            const [k, fallback] = map[key] || ['config.statsSourceOther', 'Elsewhere'];
            return this.t(k, fallback);
        },

        statsOpenMethodLabel(key) {
            const map = {
                mouse: ['config.statsMethodMouse', 'Mouse'],
                'mouse-middle': ['config.statsMethodMiddle', 'Middle click'],
                'mouse-modifier': ['config.statsMethodModifier', 'Click with a key held'],
                'keyboard-enter': ['config.statsMethodEnter', 'Enter'],
                'keyboard-shortcut': ['config.statsMethodShortcut', 'Shortcut key'],
                touch: ['config.statsMethodTouch', 'Touch'],
            };
            const [k, fallback] = map[key] || ['config.statsMethodOther', 'Not recorded'];
            return this.t(k, fallback);
        },

        /**
         * How bookmarks are opened, and finder use over time, for the period
         * of the opens chart. Counted for the whole library: an open here
         * carries no page.
         */
        renderStatsOpenWays() {
            const esc = (v) => this.dash.escapeHtml(v);
            const range = this.statsRange || 30;
            const title = this.t('config.statsWaysTitle', 'How you open bookmarks');
            const u = this._statsUsage;
            if (u === undefined || u === null) {
                return [this.statsPanel({ title, id: 'config-stats-ways', body: u === null
                    ? `<p class="config-panel-empty">${esc(this.t('config.statsLibraryUnavailable', 'These figures could not be read.'))}</p>`
                    : `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>` })];
            }
            const w = this.statsUsageWindow(u, range);
            const byCount = (counts, label) => Object.entries(counts).sort((a, b) => b[1] - a[1])
                .map(([k, n]) => [label.call(this, k), n, { display: `${this.statsNumber(n)} · ${this.statsPct(n, w.opens)}%` }]);
            const period = this.statsRangeLabel(range);
            const since = range > w.span + 1 && w.span >= 0 && Number(u.since)
                ? `<p class="config-panel-note">${esc(this.statsCount(Math.max(1, w.span), 'statsOpensSince', 'Recorded for {n} days so far.', 'Recorded for {n} day so far.'))}</p>`
                : '';
            const opensAxis = this.t('config.statsAxisOpens', 'Opens');
            const panels = [this.statsPanel({
                title,
                id: 'config-stats-ways',
                info: this.t('config.statsWaysInfo', 'Where an open was made and with what, over the period chosen above. Counted from the moment this panel arrived, for the whole library.'),
                body: w.opens
                    ? `${this.statsScopeNote()}
                        ${this.statsBars(byCount(w.sources, this.statsOpenSourceLabel), { axis: [this.t('config.statsAxisFrom', 'From'), opensAxis] })}
                        ${this.statsBars(byCount(w.methods, this.statsOpenMethodLabel), { axis: [this.t('config.statsAxisWith', 'With'), opensAxis], tone: 'b' })}${since}`
                    : `<p class="config-panel-empty">${esc(this.t('config.statsWaysEmpty', 'No opens counted in this period yet. Counting starts with the next one.'))}</p>`,
            })];
            if (w.finderUses) {
                const names = new Map((this._statsFinders || []).map((f) => [String(f.shortcut || '').trim().toLowerCase(), f.name]));
                const dateFmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short' });
                const finderTitle = this.t('config.statsFinderUseTitle', 'Finder use, {range}').replace('{range}', period);
                panels.push(this.statsPanel({
                    title: finderTitle,
                    id: 'config-stats-finder-use',
                    body: this.statsColumns({
                        series: [{ values: w.finderBuckets, label: this.t('config.statsFinderUses', 'finder uses') }],
                        dates: w.dates.map((t) => (w.bucketDays === 1
                            ? dateFmt.format(new Date(t))
                            : `${dateFmt.format(new Date(t))} – ${dateFmt.format(new Date(new Date(t).setDate(new Date(t).getDate() + w.bucketDays - 1)))}`)),
                        axisY: this.t('config.statsAxisUses', 'Uses'),
                        axisX: this.statsActivityAxisXLabel(range),
                        aria: finderTitle,
                        height: 80,
                    }) + this.statsBars(Object.entries(w.finders).sort((a, b) => b[1] - a[1]).slice(0, 5)
                        .map(([key, n]) => [names.get(key) || key, n]),
                    { axis: [this.t('config.statsAxisFinder', 'Finder'), this.t('config.statsAxisUses', 'Uses')] }),
                }));
            }
            return panels;
        },

        /** Opens by page, with the finders underneath. */
        renderStatsOpensByPage(all) {
            const pages = this.statsScopedPages();
            const tones = ['a', 'b', 'c', 'muted'];
            const parts = pages.map((p) => [
                p.name || `#${p.id}`,
                all.filter((b) => String(b.pageId) === String(p.id)).reduce((n, b) => n + (Number(b.openCount) || 0), 0),
            ]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
            const top = parts.slice(0, 3);
            const rest = parts.slice(3).reduce((n, [, v]) => n + v, 0);
            if (rest) top.push([this.t('config.statsOtherPages', 'Other pages'), rest]);
            return this.statsPanel({
                title: this.t('config.statsOpensByPage', 'Opens by page'),
                body: `${top.length ? this.statsStack(top.map(([label, n], i) => [label, n, tones[i]])) : ''}
                    <div id="config-stats-finders">${this.renderStatsFinders()}</div>`,
            });
        },

        /** Finders, with their use counts. Loaded on their own. */
        renderStatsFinders() {
            const esc = (v) => this.dash.escapeHtml(v);
            const heading = `<h4 class="config-theme-group-title">${esc(this.t('config.statsFindersTitle', 'Finders'))}</h4>`;
            if (this._statsFinders === undefined) {
                return `${heading}<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>`;
            }
            if (this._statsFinders === null) {
                return `${heading}<p class="config-panel-empty">${esc(this.t('config.statsLibraryUnavailable', 'These figures could not be read.'))}</p>`;
            }
            const finders = this._statsFinders;
            if (!finders.length) {
                return `${heading}<p class="config-panel-empty">${esc(this.t('config.findersEmpty', 'No finders yet.'))}</p>`;
            }
            const totalUses = finders.reduce((n, f) => n + (Number(f.useCount) || 0), 0);
            const rows = [...finders]
                .sort((a, b) => (Number(b.useCount) || 0) - (Number(a.useCount) || 0))
                .slice(0, 5)
                .map((f) => [f.name || '—', this.statsNumber(Number(f.useCount) || 0), '', f.shortcut ? String(f.shortcut) : '']);
            return `${heading}<p class="config-panel-note">${esc((totalUses === 1
                ? this.statsCount(finders.length, 'statsFindersOnce', '{n} finders, used once.', '{n} finder, used once.')
                : this.statsCount(finders.length, 'statsFindersLine', '{n} finders, used {uses} times.', '{n} finder, used {uses} times.'))
                .replace('{uses}', this.statsNumber(totalUses)))}</p>${this.statsFacts(rows)}`;
        },

        /* ------------------------------------------------------------------
         * Collection
         * ------------------------------------------------------------------ */

        renderStatsCollection(s) {
            const all = this.statsScopedBookmarks();
            const domains = this.statsDomains(all);
            const noPreview = all.filter((b) => !String(b.previewTitle || '').trim()
                && !String(b.previewDesc || '').trim() && !String(b.previewImage || '').trim()).length;
            const uncategorised = all.filter((b) => !b.category).length;
            const kpis = this.statsKpis([
                {
                    label: this.t('config.statsBookmarks', 'Bookmarks'),
                    value: this.statsNumber(s.total),
                },
                {
                    label: this.t('config.statsPages', 'Pages'),
                    value: this.statsNumber(s.perPage.length),
                    detail: s.emptyPages ? this.t('config.statsPlusEmpty', '+ {n} empty').replace('{n}', String(s.emptyPages)) : '',
                },
                {
                    label: this.t('config.statsCategoryCount', 'Categories'),
                    value: this.statsNumber(s.categories),
                    detail: uncategorised ? this.t('config.statsUncategorisedN', '{n} uncategorised').replace('{n}', String(uncategorised)) : '',
                },
                {
                    label: this.t('config.statsTagCount', 'Distinct tags'),
                    value: this.statsNumber(s.tagCount),
                    detail: this.statsCount(s.tagged, 'statsTaggedN', '{n} bookmarks tagged', '{n} bookmark tagged'),
                },
                {
                    label: this.t('config.statsUniqueHosts', 'Unique hosts'),
                    value: this.statsNumber(domains.unique),
                    detail: this.t('config.statsSelfHostedN', '{n} self-hosted').replace('{n}', this.statsNumber(domains.selfHosted)),
                },
                {
                    label: this.t('config.statsNoPreview', 'Without preview'),
                    value: this.statsNumber(noPreview),
                    detail: `${this.statsPct(noPreview, s.total)}%`,
                    tone: noPreview ? 'warn' : undefined,
                },
            ]);
            return kpis + this.statsGrid([
                this.renderStatsRatios(s),
                this.renderStatsCategories(s),
                this.renderStatsGrowth(),
                this.renderStatsStuck(all),
                this.renderStatsAge(all),
                this.renderStatsDomains(domains),
                this.renderStatsTagBands(all, domains),
                this.renderStatsPerPage(s),
                this.renderStatsWidgets(),
                this.renderStatsWidgetPages(),
                this.renderStatsLibrary(),
                this.renderStatsCleanup(s),
            ]);
        },

        /** Coverage bars: how much of the collection carries each thing. */
        renderStatsRatios(s) {
            const row = (label, n) => [label, n, { display: `${this.statsNumber(n)} · ${this.statsPct(n, s.total)}%` }];
            return this.statsPanel({
                title: this.t('config.statsCoverageTitle', 'Coverage'),
                body: this.statsScaleCaption(this.t('config.statsAxisShareOfCollection',
                    'Share of all {total} bookmarks — 0% to 100%').replace('{total}', String(s.total)))
                    + this.statsBars([
                        row(this.t('config.statsWithShortcut', 'With a shortcut'), s.withShortcut),
                        row(this.t('config.statsWithIcon', 'With an icon'), s.withIcon),
                        row(this.t('config.statsCheckedOrMonitored', 'Checked or monitored'), s.checked),
                        row(this.t('config.statsTaggedBookmarks', 'Tagged'), s.tagged),
                        row(this.t('config.statsWithNote', 'With a note'), s.withNote),
                    ], { max: s.total }),
            });
        },

        /**
         * Size and use per category, side by side.
         *
         * Size alone hides the interesting case, a large category nobody opens,
         * and use alone hides how much is in it. Both bars scale to their own
         * largest row, so neither looks empty beside the other.
         */
        renderStatsCategories(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const title = this.t('config.statsCategoriesTitle', 'Categories: size and use');
            const eff = new Map((s.categoryEffectiveness || []).map((c) => [c.label, c]));
            const all = s.perCategory || [];
            const rows = all.slice(0, DashboardConfig.STATS_LIST_LIMIT);
            if (!rows.length) {
                return this.statsPanel({ title, body: `<p class="config-panel-empty">${esc(this.t('config.statsNoData', 'No data yet'))}</p>` });
            }
            const maxSize = Math.max(1, ...rows.map(([, n]) => n));
            const maxUse = Math.max(0.1, ...[...eff.values()].map((c) => c.perBookmark));
            const body = `
                <div class="config-stats-pair" role="table" aria-label="${esc(title)}">
                    <div class="config-stats-pair-row config-stats-pair-head" role="row">
                        <span role="columnheader">${esc(this.t('config.statsAxisCategory', 'Category'))}</span>
                        <span role="columnheader">${esc(this.t('config.statsAxisBookmarks', 'Bookmarks'))}</span>
                        <span role="columnheader">${esc(this.t('config.statsAxisOpensPerBookmark', 'Opens per bookmark'))}</span>
                    </div>
                    ${rows.map(([label, n]) => {
                        const c = eff.get(label);
                        const per = c ? c.perBookmark : null;
                        const detail = c ? this.t('config.statsCategoryEffDetail', '{opens} opens over {count} bookmarks')
                            .replace('{opens}', String(c.opens)).replace('{count}', String(c.count)) : '';
                        const name = c
                            ? `<button type="button" class="config-dist-label config-dist-label--link" data-stats-goto="category:${esc(c.key)}" title="${esc(detail)}">${esc(label)}</button>`
                            : `<span class="config-dist-label">${esc(label)}</span>`;
                        const use = per === null
                            ? '<span class="config-dist-count">—</span>'
                            : `<span class="config-bar config-bar--slim"><span class="config-bar-fill config-bar-fill--${per < 1.5 ? 'warn' : 'b'}" style="width:${Math.round((per / maxUse) * 100)}%"></span></span><span class="config-dist-count">${esc(per.toFixed(1))}</span>`;
                        return `
                        <div class="config-stats-pair-row" role="row">
                            <span role="cell">${name}</span>
                            <span role="cell" class="config-stats-pair-cell"><span class="config-bar config-bar--slim"><span class="config-bar-fill" style="width:${Math.round((n / maxSize) * 100)}%"></span></span><span class="config-dist-count">${esc(this.statsNumber(n))}</span></span>
                            <span role="cell" class="config-stats-pair-cell">${use}</span>
                        </div>`;
                    }).join('')}
                </div>
                ${this.statsListTruncationNote(rows.length, all.length)}`;
            return this.statsPanel({
                title,
                info: this.t('config.statsCategoryEffNote', 'How often a bookmark in this category gets opened. A low figure on a large category is one you built but do not use.'),
                body,
            });
        },

        /** Added per month over twelve fixed months, with the running total. */
        renderStatsGrowth() {
            const esc = (v) => this.dash.escapeHtml(v);
            const all = this.statsScopedBookmarks();
            const g = this.statsGrowthMonths(all);
            const dated = all.length - g.undated;
            const title = this.t('config.statsGrowthTitle', 'How the collection grew');
            if (!dated) {
                return this.statsPanel({
                    title,
                    body: `<p class="config-panel-empty">${esc(this.t('config.statsGrowthNone', 'None of these bookmarks carry the date they were saved, so there is no growth to draw.'))}</p>`,
                });
            }
            const monthLabel = (key) => {
                const [year, month] = String(key).split('-');
                try {
                    return new Date(Number(year), Number(month) - 1, 1)
                        .toLocaleDateString(this.dash.settings?.language || undefined, { month: 'short' });
                } catch {
                    return key;
                }
            };
            return this.statsPanel({
                title,
                note: g.undated
                    ? this.t('config.statsGrowthPartial',
                        'Counted from the {dated} of {total} bookmarks that carry a date. Older ones were saved before nextDash recorded it.')
                        .replace('{dated}', this.statsNumber(dated)).replace('{total}', this.statsNumber(all.length))
                    : '',
                body: this.statsColumns({
                    series: [{ values: g.months.map(([, n]) => n), label: this.t('config.statsAxisAdded', 'Added') }],
                    dates: g.months.map(([key]) => monthLabel(key)),
                    axisY: this.t('config.statsAxisAdded', 'Added'),
                    axisX: this.t('config.statsAxisMonth', 'Month'),
                    aria: title,
                    line: g.running,
                    lineLabel: this.t('config.statsRunningTotal', 'Running total'),
                    height: 90,
                }),
            });
        },

        /** Saved per month, and how much of it was still opened a month later. */
        renderStatsStuck(all) {
            const esc = (v) => this.dash.escapeHtml(v);
            const d = this.statsStuck(all);
            const title = this.t('config.statsStuckTitle', 'What you save and keep using');
            const info = this.t('config.statsStuckInfo', 'Of what was saved in each month, the bookmarks opened 30 days or more after they were saved. Bookmarks younger than that are left out.');
            if (!d.added) {
                return this.statsPanel({
                    title, info,
                    body: `<p class="config-panel-empty">${esc(this.t('config.statsStuckNone', 'Nothing saved in the last twelve months is older than 30 days yet.'))}</p>`,
                });
            }
            const fmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { month: 'short' });
            return this.statsPanel({
                title,
                info,
                id: 'config-stats-stuck',
                body: `<p class="config-panel-note">${esc(this.t('config.statsStuckLine', '{pct}% still in use: {stuck} of the {added} saved were opened again after their first month.')
                    .replace('{pct}', String(d.pct)).replace('{stuck}', this.statsNumber(d.stuck)).replace('{added}', this.statsNumber(d.added)))}</p>
                    ${this.statsColumns({
                        series: [
                            { values: d.months.map((m) => m.added), label: this.t('config.statsStuckSaved', 'Saved') },
                            { values: d.months.map((m) => m.stuck), label: this.t('config.statsStuckKept', 'Still opened later') },
                        ],
                        dates: d.months.map((m) => { const [y, mo] = m.key.split('-').map(Number); return fmt.format(new Date(y, mo - 1, 1)); }),
                        axisY: this.t('config.statsAxisBookmarks', 'Bookmarks'),
                        axisX: this.t('config.statsAxisMonth', 'Month'),
                        aria: title,
                        height: 90,
                    })}`,
            });
        },

        renderStatsAge(all) {
            const labels = {
                lt30: this.t('config.statsAgeLt30', 'Under 30 days'),
                d30_90: this.t('config.statsAge30to90', '30 to 90 days'),
                d90_180: this.t('config.statsAge90to180', '90 to 180 days'),
                gt180: this.t('config.statsAgeGt180', 'Over 180 days'),
                undated: this.t('config.statsAgeUndated', 'No date'),
            };
            return this.statsPanel({
                title: this.t('config.statsAgeTitle', 'Age of the collection'),
                info: this.t('config.statsAgeInfo', 'How long ago each bookmark was saved. Bookmarks saved before nextDash recorded the date have none.'),
                body: this.statsBars(this.statsAge(all).map(([k, n]) => [labels[k], n, { tone: k === 'undated' ? 'muted' : '' }]),
                    { axis: [this.t('config.statsAxisSaved', 'Saved'), this.t('config.statsAxisBookmarks', 'Bookmarks')] }),
            });
        },

        renderStatsDomains(d) {
            const esc = (v) => this.dash.escapeHtml(v);
            const rows = d.hosts.slice(0, 6).map(([host, n]) => [host, n]);
            return this.statsPanel({
                title: this.t('config.statsDomainsTitle', 'Top domains'),
                info: this.t('config.statsDomainsInfo', 'Self-hosted counts addresses on your own network: IP addresses, localhost, and names ending in .local, .lan, .home, .internal or .ts.net.'),
                body: (rows.length
                    ? this.statsBars(rows, { axis: [this.t('config.statsAxisHost', 'Host'), this.t('config.statsAxisBookmarks', 'Bookmarks')] })
                    : `<p class="config-panel-empty">${esc(this.t('config.statsNoData', 'No data yet'))}</p>`)
                    + this.statsStack([
                        [this.t('config.statsInternet', 'Internet'), d.internet, 'b'],
                        [this.t('config.statsSelfHosted', 'Self-hosted'), d.selfHosted, 'a'],
                    ]),
            });
        },

        renderStatsTagBands(all, domains) {
            const esc = (v) => this.dash.escapeHtml(v);
            const labels = {
                0: this.t('config.statsTagsNone', 'No tags'),
                1: this.t('config.statsTagsOne', 'One tag'),
                2: this.t('config.statsTagsTwo', 'Two tags'),
                '3+': this.t('config.statsTagsThree', 'Three or more'),
            };
            const tlds = domains.tlds.slice(0, 4).map(([tld, n]) => `.${tld} ${this.statsNumber(n)}`).join(' · ');
            return this.statsPanel({
                title: this.t('config.statsTagBandsTitle', 'Tags per bookmark'),
                body: this.statsBars(this.statsTagsPerBookmark(all).map(([k, n]) => [labels[k], n, { tone: k === '0' ? 'warn' : '' }]),
                    { axis: [this.t('config.statsAxisTags', 'Tags'), this.t('config.statsAxisBookmarks', 'Bookmarks')] })
                    + (tlds ? `<p class="config-panel-note">${esc(this.t('config.statsTlds', 'Top-level domains: {list}').replace('{list}', tlds))}</p>` : ''),
            });
        },

        renderStatsPerPage(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            return this.statsPanel({
                title: this.t('config.statsPerPage', 'Bookmarks per page'),
                body: this.statsBars(s.perPage, { axis: [this.t('config.statsAxisPage', 'Page'), this.t('config.statsAxisBookmarks', 'Bookmarks')] })
                    + (s.emptyPages ? `<p class="config-panel-note config-stats-empty-pages">${esc(this.statsCount(s.emptyPages, 'statsEmptyPages', '{n} pages without bookmarks', '{n} page without bookmarks'))}</p>` : ''),
            });
        },

        /** What is in the dashboard besides bookmarks. Filled by its loader. */
        renderStatsLibrary() {
            return this.statsPanel({
                title: this.t('config.statsLibraryTitle', 'Beyond bookmarks'),
                info: this.t('config.statsLibraryHint', 'The rest of what this install holds — blocks on your pages, what feeds them, and what it keeps.'),
                body: `<div id="config-stats-library">${this.renderStatsLibraryBody()}</div>`,
            });
        },

        renderStatsLibraryBody() {
            const esc = (v) => this.dash.escapeHtml(v);
            const lib = this._statsLibrary;
            if (lib === undefined) {
                return `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>`;
            }
            if (!lib) {
                return `<p class="config-panel-empty">${esc(this.t('config.statsLibraryUnavailable', 'These figures could not be read.'))}</p>`;
            }
            // A figure that could not be fetched is left out, not shown as zero.
            // Checked before formatting: statsNumber(null) is '', which is not
            // null, so formatting first let every missing figure through.
            const rows = [];
            const add = (label, value, detail, format = true) => {
                if (value === null || value === undefined) return;
                rows.push([label, format ? this.statsNumber(value) : value, '', detail || '']);
            };
            add(this.t('config.statsLibraryFeeds', 'Watched feeds'), lib.feeds);
            add(this.t('config.statsLibrarySources', 'Import sources'), lib.sources);
            add(this.t('config.statsLibraryTrash', 'Waiting in the trash'), lib.trash);
            add(this.t('config.statsLibraryBackups', 'Automatic backups kept'), lib.backups,
                lib.backupsEnabled === false ? this.t('config.statsLibraryOff', 'switched off') : '');
            // The newest whole-page copy kept on this disk, from the health
            // report. archiveCheckedAt, which this used to read, is when the
            // archive.org index was last asked, not when anything was kept.
            const h = this._statsHealth;
            if (h && Number(h.newestCopyAt)) {
                add(this.t('config.statsLibraryNewestCopy', 'Newest local copy'),
                    this.statsRelativeTime(h.newestCopyAt), h.newestCopyName, false);
            }
            if (!rows.length) {
                return `<p class="config-panel-empty">${esc(this.t('config.statsLibraryUnavailable', 'These figures could not be read.'))}</p>`;
            }
            return this.statsFacts(rows);
        },

        /** Cleanup candidates, each with a button that opens the list behind it. */
        renderStatsCleanup(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const rows = [
                ['untagged', s.untagged, this.t('config.statsCleanupUntaggedHint', 'Harder to find by search')],
                ['once', s.openedOnce, this.t('config.statsCleanupOnceHint', 'Tried once, then dropped')],
                ['noicon', s.missingIcon, this.t('config.statsCleanupNoIconHint', 'Falls back to a letter tile')],
                ['never', s.neverOpened, this.t('config.statsCleanupNeverHint', 'Added but never used')],
                ['insecure', s.insecure, this.t('config.statsCleanupInsecureHint', 'Plain http, no encryption')],
            ].filter(([, n]) => Number(n) > 0);
            const body = rows.length
                ? `<ul class="config-stat-details config-stats-cleanup">${rows.map(([key, n, hint]) => `
                    <li class="config-stat-detail">
                        <span>${esc(this.cleanupFilterLabel(key))} <span class="config-stat-sub">${esc(hint)}</span></span>
                        <span class="config-cleanup-actions">
                            <span class="config-stat-penalty">${esc(this.statsNumber(n))}</span>
                            <button type="button" class="config-btn config-btn--small" data-cleanup-goto="${esc(key)}">${esc(this.t('config.statsCleanupShow', 'Show'))}</button>
                        </span>
                    </li>`).join('')}</ul>`
                : `<p class="config-panel-empty">${esc(this.t('config.statsCleanupNone', 'Nothing to tidy up.'))}</p>`;
            return this.statsPanel({
                title: this.t('config.statsCleanupTitle', 'Cleanup candidates'),
                info: this.t('config.statsCleanupNote', 'Each opens the matching bookmarks, where they can be tagged or removed in bulk.'),
                body,
                span: 12,
            });
        },

        /* ------------------------------------------------------------------
         * Inbox
         * ------------------------------------------------------------------ */

        /**
         * The inbox figures the tiles and the attention list share, or null
         * while the inbox has not been fetched or could not be.
         */
        statsInboxFigures() {
            if (!Array.isArray(this._statsInboxItems)) return null;
            const items = this._statsInboxItems;
            const now = Date.now();
            const unread = items.filter((it) => !Number(it?.readAt));
            const cutoff = now - 30 * DAY;
            const oldest = unread.reduce((min, it) => {
                const added = Number(it?.addedAt || 0);
                return added > 0 && added < min ? added : min;
            }, Number.POSITIVE_INFINITY);
            return {
                items,
                unread: unread.length,
                read: items.length - unread.length,
                backlog: unread.filter((it) => Number(it?.addedAt || 0) > 0 && Number(it.addedAt) < cutoff).length,
                oldestUnreadAt: Number.isFinite(oldest) ? oldest : 0,
                unreadList: unread,
            };
        },

        renderStatsInbox() {
            // The line under the tabs already says what this tab is for.
            return `
                ${this.statsScopeNote()}
                <div id="config-stats-inbox">${this.renderStatsInboxBody()}</div>`;
        },

        /** A source key as words: `keep-undo` is not something a reader said. */
        statsInboxSourceLabel(key) {
            const map = {
                extension: ['config.statsInboxSourceExtension', 'Browser extension'],
                paste: ['config.statsInboxSourcePaste', 'Pasted'],
                share: ['config.statsInboxSourceShare', 'Share sheet'],
                'keep-undo': ['config.statsInboxSourceKeepUndo', 'Back from Unsorted'],
                unsorted: ['config.statsInboxSourceUnsorted', 'Unsorted'],
                unknown: ['config.statsInboxSourceUnknown', 'Not recorded'],
            };
            const [k, fallback] = map[key] || [`config.statsInboxSource${key.charAt(0).toUpperCase()}${key.slice(1)}`, key];
            return this.t(k, fallback);
        },

        renderStatsInboxBody() {
            const esc = (v) => this.dash.escapeHtml(v);
            const f = this.statsInboxFigures();
            if (this._statsInboxItems === null) {
                return `<p class="config-panel-empty">${esc(this.t('config.statsLibraryUnavailable', 'These figures could not be read.'))}</p>`;
            }
            if (!f) {
                return `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>`;
            }
            const agg = this._statsInboxAgg || {};
            const items = f.items;
            const now = Date.now();
            const promoted = Number(agg.totalPromoted || 0);
            const deleted = Number(agg.totalDeleted || 0);
            // Promoted and deleted are the two ways a link leaves the inbox.
            // Kept is recorded on every mark-read, so it is not triage.
            const triaged = promoted + deleted;
            const conversion = triaged > 0 ? Math.round((promoted / triaged) * 100) : null;
            const avgRetention = Number(agg.retentionCount || 0) > 0
                ? Number(agg.sumRetentionMs || 0) / Number(agg.retentionCount)
                : 0;
            const flow = this.statsInboxFlow(agg);
            const range = this.statsInboxRange || 30;

            const kpis = this.statsKpis([
                {
                    label: this.t('config.statsInboxTotal', 'Inbox items'),
                    value: this.statsNumber(items.length),
                    detail: this.t('config.statsInboxUnreadRead', '{unread} unread · {read} read')
                        .replace('{unread}', this.statsNumber(f.unread)).replace('{read}', this.statsNumber(f.read)),
                },
                {
                    label: this.t('config.statsInboxBacklog', 'Unread > 30d'),
                    value: this.statsNumber(f.backlog),
                    detail: this.t('config.statsInboxOfUnread', 'of {n} unread').replace('{n}', this.statsNumber(f.unread)),
                    tone: f.backlog ? 'warn' : undefined,
                },
                {
                    label: this.t('config.statsInboxOldestUnread', 'Oldest unread'),
                    value: f.oldestUnreadAt ? this.formatDurationShort(now - f.oldestUnreadAt) : '—',
                    tone: f.oldestUnreadAt && now - f.oldestUnreadAt > 30 * DAY ? 'warn' : undefined,
                },
                {
                    label: this.t('config.statsInboxBacklogChange', 'Backlog, {range}').replace('{range}', this.statsRangeLabel(range)),
                    value: flow ? `${flow.net > 0 ? '+' : (flow.net < 0 ? '−' : '')}${this.statsNumber(Math.abs(flow.net))}` : '—',
                    detail: flow ? this.t('config.statsInboxInOut', '{in} in · {out} out')
                        .replace('{in}', this.statsNumber(flow.added)).replace('{out}', this.statsNumber(flow.triaged)) : '',
                    tone: flow && flow.net > 0 ? 'warn' : (flow && flow.net < 0 ? 'good' : undefined),
                    spark: flow ? flow.running : null,
                },
                {
                    label: this.t('config.statsInboxConvertedKpi', 'Converted'),
                    value: conversion === null ? '—' : `${conversion}%`,
                    // Without the counters "0 of 0" would be a claim.
                    detail: this._statsInboxAgg ? this.t('config.statsInboxOfTriaged', '{promoted} of {triaged} triaged')
                        .replace('{promoted}', this.statsNumber(promoted)).replace('{triaged}', this.statsNumber(triaged)) : '',
                },
                {
                    label: this.t('config.statsInboxTriageKpi', 'Time to triage'),
                    detail: this.t('config.statsInboxTriageDetail', 'on average'),
                    value: this.formatDurationShort(avgRetention),
                },
            ]);

            return kpis + this.statsGrid([
                this.renderStatsInboxTrend(flow),
                this._statsInboxAgg ? this.renderStatsInboxOutcome(agg, items) : '',
                this.renderStatsInboxAge(f),
                this.renderStatsInboxSources(agg, items),
                this.renderStatsInboxComplete(items),
            ]);
        },

        /**
         * Inbox flow per day over the inbox's own range.
         *
         * Days with no events are absent from the map, not zero, so they are
         * filled. The keys are UTC days, which is how the server buckets them,
         * and the labels are the same UTC dates.
         */
        statsInboxFlow(agg) {
            const daily = agg?.dailyBuckets && typeof agg.dailyBuckets === 'object' ? agg.dailyBuckets : null;
            if (!daily || !Object.keys(daily).length) return null;
            const days = this.statsInboxRange || 30;
            const today = Date.now();
            const iso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
            const series = [];
            for (let i = days - 1; i >= 0; i--) {
                const date = new Date(today - i * DAY);
                const b = daily[iso(date)] || {};
                series.push({
                    date,
                    added: Number(b.added || 0),
                    triaged: Number(b.promoted || 0) + Number(b.deleted || 0),
                });
            }
            let run = 0;
            const running = series.map((d) => (run += d.added - d.triaged));
            const added = series.reduce((n, d) => n + d.added, 0);
            const triaged = series.reduce((n, d) => n + d.triaged, 0);
            return { series, running, added, triaged, net: added - triaged };
        },

        renderStatsInboxTrend(flow) {
            const esc = (v) => this.dash.escapeHtml(v);
            const title = this.t('config.statsInboxTrendTitle', 'Inbox flow per day');
            const right = this.statsRangeChips('data-stats-inbox-range', this.statsInboxRange || 30, [7, 30, 90]);
            const info = this.t('config.statsInboxTrendInfo', 'What arrived against what you dealt with, recorded per day as it happened. Days are counted in UTC.');
            const panel = (body) => this.statsPanel({ title, right, info, span: 12, body, id: 'config-stats-inbox-flow' });
            // No history at all: the panel is left out, as before. An empty
            // window inside existing history is a different answer, below.
            if (!flow) return '';
            if (!flow.added && !flow.triaged) {
                return panel(`<p class="config-panel-empty">${esc(this.t('config.statsInboxTrendEmpty', 'No inbox activity in this period.'))}</p>`);
            }
            const fmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
            const addedLabel = this.t('config.statsInboxTrendAdded', 'Added');
            const triagedLabel = this.t('config.statsInboxTrendTriaged', 'Dealt with');
            return panel(`
                <div class="config-stat-figures">
                    <span><strong>${esc(this.statsNumber(flow.added))}</strong> ${esc(addedLabel.toLowerCase())}</span>
                    <span><strong>${esc(this.statsNumber(flow.triaged))}</strong> ${esc(triagedLabel.toLowerCase())}</span>
                    <span class="config-stat-trend config-stat-trend--${flow.net > 0 ? 'down' : 'up'}">${esc(flow.net > 0
                        ? this.t('config.statsInboxTrendGrowing', 'backlog grew by {n}').replace('{n}', String(flow.net))
                        : this.t('config.statsInboxTrendShrinking', 'backlog shrank by {n}').replace('{n}', String(Math.abs(flow.net))))}</span>
                </div>
                ${this.statsColumns({
                    series: [
                        { values: flow.series.map((d) => d.added), label: addedLabel },
                        { values: flow.series.map((d) => d.triaged), label: triagedLabel },
                    ],
                    dates: flow.series.map((d) => fmt.format(d.date)),
                    axisY: this.t('config.statsInboxTrendAxisY', 'Items'),
                    axisX: this.t('config.statsAxisPerDayUtc', 'Day in UTC (oldest → newest)'),
                    aria: title,
                    line: flow.running,
                    lineLabel: this.t('config.statsInboxBacklogLine', 'Backlog change, running'),
                })}`);
        },

        renderStatsInboxOutcome(agg, items) {
            const esc = (v) => this.dash.escapeHtml(v);
            const since = Number(agg.firstEventAt || 0) > 0
                ? new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'long', year: 'numeric' })
                    .format(new Date(Number(agg.firstEventAt)))
                : '';
            return this.statsPanel({
                title: this.t('config.statsInboxOutcomeTitle', 'Where everything went'),
                body: this.statsStack([
                    [this.t('config.statsInboxPromotedLong', 'Converted to a bookmark'), Number(agg.totalPromoted || 0), 'a'],
                    [this.t('config.statsInboxDeleted', 'Discarded'), Number(agg.totalDeleted || 0), 'crit'],
                    [this.t('config.statsInboxStill', 'Still in the inbox'), items.length, 'b'],
                ]) + (since ? `<p class="config-panel-note">${esc(this.t('config.statsInboxSince', 'Lifetime counters since {date}.').replace('{date}', since))}</p>` : ''),
            });
        },

        renderStatsInboxAge(f) {
            const now = Date.now();
            const bands = { lt1: 0, d1_7: 0, d7_30: 0, gt30: 0 };
            f.unreadList.forEach((it) => {
                const added = Number(it?.addedAt || 0);
                if (!added) return;
                const age = (now - added) / DAY;
                if (age < 1) bands.lt1 += 1;
                else if (age < 7) bands.d1_7 += 1;
                else if (age < 30) bands.d7_30 += 1;
                else bands.gt30 += 1;
            });
            return this.statsPanel({
                title: this.t('config.statsInboxAgeTitle', 'How long unread items have waited'),
                body: this.statsBars([
                    [this.t('config.statsInboxAgeLt1', 'Under a day'), bands.lt1],
                    [this.t('config.statsInboxAge1to7', '1 to 7 days'), bands.d1_7],
                    [this.t('config.statsInboxAge7to30', '7 to 30 days'), bands.d7_30, { tone: 'warn' }],
                    [this.t('config.statsInboxAgeGt30', 'Over 30 days'), bands.gt30, { tone: 'crit' }],
                ], { axis: [this.t('config.statsAxisWaiting', 'Waiting'), this.t('config.statsAxisItems', 'Items')] }),
            });
        },

        renderStatsInboxSources(agg, items) {
            const esc = (v) => this.dash.escapeHtml(v);
            const current = new Map();
            items.forEach((it) => {
                const key = String(it?.source || '').trim() || 'unknown';
                current.set(key, (current.get(key) || 0) + 1);
            });
            const lifetime = agg.bySource && typeof agg.bySource === 'object' ? agg.bySource : {};
            const keys = [...new Set([...current.keys(), ...Object.keys(lifetime)])]
                .sort((a, b) => (Number(lifetime[b]) || 0) - (Number(lifetime[a]) || 0));
            if (!keys.length) return '';
            const max = Math.max(1, ...keys.map((k) => Math.max(current.get(k) || 0, Number(lifetime[k]) || 0)));
            const rows = keys.map((k) => {
                const now = current.get(k) || 0;
                const ever = Number(lifetime[k]) || 0;
                return `
                    <div class="config-stats-pair-row" role="row">
                        <span role="cell" class="config-dist-label">${esc(this.statsInboxSourceLabel(k))}</span>
                        <span role="cell" class="config-stats-pair-cell"><span class="config-bar config-bar--slim"><span class="config-bar-fill config-bar-fill--b" style="width:${Math.round((now / max) * 100)}%"></span></span><span class="config-dist-count">${esc(this.statsNumber(now))}</span></span>
                        <span role="cell" class="config-stats-pair-cell"><span class="config-bar config-bar--slim"><span class="config-bar-fill" style="width:${Math.round((ever / max) * 100)}%"></span></span><span class="config-dist-count">${esc(this.statsNumber(ever))}</span></span>
                    </div>`;
            }).join('');
            const title = this.t('config.statsInboxSubSources', 'Inbox by source');
            return this.statsPanel({
                title,
                body: `<div class="config-stats-pair" role="table" aria-label="${esc(title)}">
                    <div class="config-stats-pair-row config-stats-pair-head" role="row">
                        <span role="columnheader">${esc(this.t('config.statsInboxColSource', 'Source'))}</span>
                        <span role="columnheader">${esc(this.t('config.statsInboxColCurrent', 'In inbox now'))}</span>
                        <span role="columnheader">${esc(this.t('config.statsInboxColLifetime', 'Added (lifetime)'))}</span>
                    </div>${rows}</div>`,
            });
        },

        renderStatsInboxComplete(items) {
            const total = items.length;
            const withTags = items.filter((it) => Array.isArray(it?.tags) && it.tags.some((t) => String(t || '').trim())).length;
            const withNote = items.filter((it) => String(it?.note || '').trim()).length;
            const withPreview = items.filter((it) => String(it?.previewImage || '').trim()).length;
            const row = (label, n) => [label, n, { display: `${this.statsNumber(n)} · ${this.statsPct(n, total)}%` }];
            return this.statsPanel({
                title: this.t('config.statsInboxCompleteTitle', 'How complete the items are'),
                note: this.t('config.statsInboxCompleteNote', 'Share of the {n} items in the inbox.').replace('{n}', this.statsNumber(total)),
                body: this.statsBars([
                    row(this.t('config.statsInboxWithTags', 'With tags'), withTags),
                    row(this.t('config.statsInboxWithPreview', 'With preview'), withPreview),
                    row(this.t('config.statsInboxWithNote', 'With note'), withNote),
                ], { max: Math.max(1, total) }),
            });
        },

        /* ------------------------------------------------------------------
         * Health
         * ------------------------------------------------------------------ */

        renderStatsHealthTab(s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const h = this._statsHealth;
            if (h === undefined) {
                return `<div id="config-stats-health"><p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p></div>`;
            }
            if (h === null) {
                return `<div id="config-stats-health"><p class="config-panel-empty">${esc(this.t('config.statsHealthUnavailable', 'Health data is not available.'))}</p></div>`;
            }
            const points = (h.trend && h.trend.length ? h.trend : this._statsTrend) || [];
            const series = this.statsHealthySeries(points).map((p) => p.pct);
            const fleet = h.fleet;
            const uptime = this.statsUptimePct(fleet?.uptime30d);
            const certs = this.statsCertificateRows();
            const broken = h.broken + h.monitorDown + h.content;
            const kpis = this.statsKpis([
                this.statsHealthyKpi(h, series),
                {
                    label: this.t('config.statsBroken', 'Broken'),
                    value: this.statsNumber(broken),
                    detail: broken && this.statsOldestBroken(s).at
                        ? this.t('config.statsOldestSince', 'oldest {when}').replace('{when}', this.statsRelativeTime(this.statsOldestBroken(s).at))
                        : '',
                    tone: broken ? 'bad' : 'good',
                },
                {
                    label: this.t('config.statsUptime30', 'Uptime 30 days'),
                    value: uptime === null ? '—' : `${this.statsNumber(uptime)}%`,
                    detail: fleet?.uptime30d?.samples
                        ? this.statsCount(fleet.uptime30d.samples, 'statsUptimeSamples', '{n} checks', '{n} check')
                        : this.t('config.statsNoMonitors', 'no monitors'),
                    tone: uptime === null ? undefined : (uptime >= 99 ? 'good' : (uptime >= 95 ? 'warn' : 'bad')),
                },
                {
                    label: this.t('config.statsAvgResponse', 'Average response'),
                    value: Number(fleet?.avgResponseMs) ? `${this.statsNumber(fleet.avgResponseMs)} ms` : '—',
                    detail: Number(fleet?.monitors)
                        ? this.statsCount(fleet.monitors, 'statsMonitorsCount', '{n} monitors', '{n} monitor')
                        : '',
                },
                {
                    label: this.t('config.statsCertsTitle', 'Certificates'),
                    value: this.statsNumber(certs.length),
                    detail: this.t('config.statsCertsWithin', 'expire within {days} days').replace('{days}', String(this.certWarnDays())),
                    tone: certs.some((c) => c.days < 0) ? 'bad' : (certs.length ? 'warn' : undefined),
                },
                {
                    label: this.t('config.statsHealthScore', 'Health score'),
                    value: h.avgScore === null || h.avgScore === undefined ? '—' : this.statsNumber(h.avgScore),
                    detail: this.t('config.statsHealthScoreDetail', 'average per bookmark'),
                },
            ]);
            return this.statsScopeNote() + kpis + this.statsGrid([
                this.renderStatsStatus(h, points),
                this.renderStatsTrends(points),
                this.renderStatsUptime(),
                this.renderStatsResponse(),
                this.renderStatsWorst(),
                this.renderStatsOutages(),
                this.renderStatsCertificates(certs),
                this.renderStatsIssues(h, s),
                this.renderStatsArchive(),
                this.renderStatsNotify(),
            ]);
        },

        /**
         * The healthy share as a line, by date, with gaps where a day has no
         * point. On a fixed 0–100 axis: a self-scaling one turns a two-point
         * wobble into a cliff.
         */
        renderStatsHealthLine(points, { compact = false } = {}) {
            const esc = (v) => this.dash.escapeHtml(v);
            const series = this.statsHealthySeries(points);
            const known = series.filter((p) => p.pct !== null);
            if (known.length < 2) {
                return `<p class="config-panel-note">${esc(this.t('config.statsHealthTrendWaiting',
                    'A day is recorded each time the health report runs. Once there are a few, the change over time appears here.'))}</p>`;
            }
            const first = known[0].pct;
            const last = known[known.length - 1].pct;
            const lowest = Math.min(...known.map((p) => p.pct));
            const delta = last - first;
            const days = series.length;
            const word = delta === 0
                ? this.t('config.statsHealthTrendFlat', 'unchanged over {days} recorded days')
                : (delta > 0
                    ? this.t('config.statsHealthTrendUp', 'up {points} points over {days} recorded days')
                    : this.t('config.statsHealthTrendDown', 'down {points} points over {days} recorded days'));
            const summary = word.replace('{points}', String(Math.abs(delta))).replace('{days}', String(days));

            // The plot stretches to its panel; the axis text is HTML beside
            // it, so it stays readable at any width.
            const W = 500;
            const H = compact ? 70 : 100;
            const x = (i) => (days === 1 ? W / 2 : (i / (days - 1)) * W);
            const y = (v) => H - (v / 100) * H;
            const segments = [];
            let current = [];
            series.forEach((p, i) => {
                if (p.pct === null) {
                    if (current.length) segments.push(current);
                    current = [];
                } else {
                    current.push([x(i), y(p.pct)]);
                }
            });
            if (current.length) segments.push(current);
            // A lone day between two gaps is drawn as a stub, since a polyline
            // of one point draws nothing and a circle would stretch.
            const lines = segments.map((pts) => {
                const list = pts.length > 1 ? pts : [[pts[0][0] - 1, pts[0][1]], [pts[0][0] + 1, pts[0][1]]];
                return `<polyline class="config-stats-line" points="${list.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')}" fill="none"></polyline>`;
            }).join('');
            const fmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short' });
            const grid = [0, 50, 100].map((t) => `<line class="config-stats-grid-line" x1="0" x2="${W}" y1="${y(t)}" y2="${y(t)}"></line>`).join('');
            const gaps = series.filter((p) => p.pct === null).length;
            const rows = series.map((p) => `<tr><th scope="row">${esc(fmt.format(new Date(p.t)))}</th><td>${p.pct === null ? '—' : esc(String(p.pct))}</td></tr>`).join('');
            const tone = delta > 0 ? 'good' : (delta < 0 ? 'bad' : '');
            const extras = [
                lowest < last ? this.t('config.statsHealthLowest', 'lowest {pct}%').replace('{pct}', String(lowest)) : '',
                gaps ? this.statsCount(gaps, 'statsHealthGaps', '{n} days without a report', '{n} day without a report') : '',
            ].filter(Boolean);
            const dateLabels = series.map((p) => fmt.format(new Date(p.t)));
            // Kept for mountStatsHealthLines, which draws the line with uPlot
            // over the plain chart and its table once the library is there.
            this._statsHealthLines = this._statsHealthLines || new Map();
            const key = String((this._statsHealthLineSeq = (this._statsHealthLineSeq || 0) + 1));
            this._statsHealthLines.set(key, {
                series, height: H + 22,
                summary: `${this.t('config.statsHealthTrendAria', 'Healthy share over time')}: ${summary}`,
            });
            return `
                <p class="config-stats-trend-summary${tone ? ` config-stats-trend-summary--${tone}` : ''}">
                    <strong>${esc(String(last))}%</strong> ${esc(this.t('config.statsHealthy', 'Healthy'))} · ${esc(summary)}${extras.length ? ` · ${esc(extras.join(' · '))}` : ''}
                </p>
                <div class="config-stats-healthline-host" data-stats-healthline="${key}">
                <div class="config-chart config-stats-healthline">
                    <div class="config-chart-plot">
                        <span class="config-chart-axis-y" aria-hidden="true">
                            <span class="config-chart-axis-title">%</span>
                            <span class="config-chart-axis-ticks"><span>100</span><span>0</span></span>
                        </span>
                        <span class="config-chart-plot-area">
                            <svg class="config-stats-trend-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px" role="img"
                                 aria-label="${esc(this.t('config.statsHealthTrendAria', 'Healthy share over time'))}: ${esc(summary)}">
                                ${grid}${lines}
                            </svg>
                            <span class="config-chart-ticks" aria-hidden="true">${this.statsActivityTicks({ dateLabels })}</span>
                        </span>
                    </div>
                </div>
                <table class="config-sr-only">
                    <caption>${esc(this.t('config.statsHealthTrendAria', 'Healthy share over time'))}</caption>
                    <thead><tr><th scope="col">${esc(this.t('config.statsAxisDay', 'Day'))}</th><th scope="col">%</th></tr></thead>
                    <tbody>${rows}</tbody>
                </table>
                </div>`;
        },

        /*
         * The healthy share with uPlot (shared/nd-chart.js), in place of the
         * plain chart and its table: the same fixed 0-100 axis and the same
         * gaps, plus a date axis, a tooltip, the arrow keys with the day read
         * out, and the chart's own table. The plain chart stays when the
         * library cannot be loaded. Called from bindStats after every paint.
         */
        async mountStatsHealthLines(root) {
            const hosts = [...(root || document).querySelectorAll('[data-stats-healthline]')]
                .filter((host) => !host.querySelector('.nd-chart'));
            if (!hosts.length) return;
            try {
                if (!global.NdChart) {
                    await global.LazyScript.loadScriptOnce('js/shared/nd-chart.js', 'ndChart',
                        () => typeof global.NdChart !== 'undefined');
                }
                await global.NdChart.load();
            } catch {
                return;
            }
            // Charts of a body since repainted are let go.
            this._statsHealthCharts = (this._statsHealthCharts || []).filter((c) => {
                if (c.plot && document.contains(c.plot.root)) return true;
                c.destroy();
                return false;
            });
            const pct = (v) => `${Math.round(v)}%`;
            hosts.forEach((host) => {
                for (const k of [...(this._statsHealthLines?.keys() || [])]) {
                    if (!document.querySelector(`[data-stats-healthline="${k}"]`)) this._statsHealthLines.delete(k);
                }
                const lineKey = host.getAttribute('data-stats-healthline');
                const data = this._statsHealthLines?.get(lineKey);
                if (host.isConnected) this._statsHealthLines?.delete(lineKey);
                if (!host.isConnected || !data || host.querySelector('.nd-chart')) return;
                this._statsHealthCharts.push(global.NdChart.chart(host, {
                    x: data.series.map((p) => p.t / 1000),
                    series: [{ label: this.t('config.statsHealthy', 'Healthy'), values: data.series.map((p) => p.pct), color: '--accent-primary', format: pct }],
                    format: { x: 'date', tick: pct },
                    scales: { y: { range: () => [0, 100] } },
                    summary: data.summary,
                    height: data.height,
                    axisWidth: 40,
                }));
            });
        },

        /** Every state a bookmark can be in, as one bar, and the line under it. */
        renderStatsStatus(h, points) {
            const esc = (v) => this.dash.escapeHtml(v);
            return this.statsPanel({
                title: this.t('config.statsStatusTitle', 'Status now and over time'),
                span: 12,
                info: this.t('config.statsStatusInfo', 'The line is worked out from broken, monitors down and unchecked on each recorded day, so every day is counted the same way.'),
                right: `<button type="button" class="config-btn config-btn--small" data-stats-action="open-health-view">${esc(this.t('config.statsOpenHealthView', 'Open in Bookmarks'))}</button>`,
                body: `<div id="config-stats-health">
                    ${this.statsStack([
                        [this.t('config.statsHealthy', 'Healthy'), h.healthy, 'good'],
                        [this.t('config.statsBroken', 'Broken'), h.broken, 'crit'],
                        [this.t('config.statsMonitorDown', 'Monitors down'), h.monitorDown, 'crit'],
                        [this.t('config.statsContentFailing', 'Answering, but not as expected'), h.content, 'warn'],
                        [this.t('config.statsUnchecked', 'Unchecked'), h.unchecked, 'muted'],
                    ])}
                    ${this.renderStatsHealthLine(points)}
                </div>`,
            });
        },

        /**
         * Three more counts the daily points have carried all along: the score,
         * the untagged and the monitored, each with where it started.
         */
        renderStatsTrends(points) {
            const defs = [
                ['c', this.t('config.statsHealthScore', 'Health score'), 1, [0, 100]],
                ['g', this.t('config.statsTrendUntagged', 'Without tags'), -1, null],
                ['m', this.t('config.statsTrendMonitored', 'Monitored'), 0, null],
            ];
            let days = 0;
            const tiles = defs.map(([key, label, better, range]) => {
                const series = this.statsTrendSeries(points, key);
                const known = series.filter((p) => p.v !== null);
                if (known.length < 2) return null;
                days = Math.max(days, Math.round((known[known.length - 1].t - known[0].t) / DAY) + 1);
                const last = known[known.length - 1].v;
                const diff = last - known[0].v;
                return {
                    label,
                    value: this.statsNumber(last),
                    delta: diff ? `${diff > 0 ? '+' : '−'}${this.statsNumber(Math.abs(diff))}` : null,
                    deltaTone: better && diff ? (diff * better > 0 ? 'good' : 'bad') : 'neutral',
                    detail: this.t('config.statsTrendFrom', 'was {n}').replace('{n}', this.statsNumber(known[0].v)),
                    spark: known.map((p) => p.v),
                    sparkRange: range,
                };
            }).filter(Boolean);
            if (!tiles.length) return '';
            return this.statsPanel({
                title: this.t('config.statsTrendsTitle', 'Over the last {n} days').replace('{n}', this.statsNumber(days)),
                info: this.t('config.statsTrendsInfo', 'One point a day, kept for 90 days. The change is from the first recorded day to the last.'),
                id: 'config-stats-trends',
                body: this.statsKpis(tiles),
            });
        },

        /** How fast the monitors answered, day by day. */
        renderStatsResponse() {
            const rows = this.statsResponseDays(this._statsHealth?.fleet);
            if (rows.length < 2) return '';
            const title = this.t('config.statsResponseTitle', 'Response time per day');
            const fmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short' });
            return this.statsPanel({
                title,
                info: this.t('config.statsResponseInfo', 'The average answer time of every monitor together, over the days that are kept.'),
                id: 'config-stats-response',
                body: this.statsColumns({
                    series: [{ values: rows.map((r) => r.ms), label: 'ms' }],
                    dates: rows.map((r) => fmt.format(new Date(r.t))),
                    axisY: 'ms',
                    axisX: this.t('config.statsAxisPerDay', 'Day (oldest → newest)'),
                    aria: title,
                    height: 80,
                }),
            });
        },

        /** Pooled uptime over three windows. Absent with no monitors. */
        renderStatsUptime() {
            const fleet = this._statsHealth?.fleet;
            if (!fleet || !Number(fleet.monitors)) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const windows = [
                [this.t('config.statsUptime24h', 'Last 24 hours'), fleet.uptime24h],
                [this.t('config.statsUptime7d', 'Last 7 days'), fleet.uptime7d],
                [this.t('config.statsUptime30d', 'Last 30 days'), fleet.uptime30d],
            ];
            const rows = windows.map(([label, w]) => {
                const pct = this.statsUptimePct(w);
                if (pct === null) return [label, 0, { display: this.t('config.statsUptimeNoSamples', 'nothing recorded') }];
                return [label, pct, { display: `${this.statsNumber(pct)}%`, tone: pct >= 99 ? 'good' : (pct >= 95 ? 'warn' : 'crit') }];
            });
            const checks = windows.map(([, w]) => this.statsNumber(Number(w?.samples) || 0)).join(' · ');
            return this.statsPanel({
                title: this.t('config.statsUptimeTitle', 'Uptime'),
                info: this.t('config.statsUptimeHint', 'Pooled across every monitor by check, so a service checked often does not outweigh one checked rarely.'),
                body: this.statsScaleCaption(this.t('config.statsAxisUptime', 'Share of checks that succeeded — 0% to 100%'))
                    + this.statsBars(rows, { max: 100 })
                    + `<p class="config-panel-note">${esc(this.t('config.statsUptimeChecks', '{list} checks, across {n} monitors.')
                        .replace('{list}', checks).replace('{n}', this.statsNumber(fleet.monitors)))}</p>`,
            });
        },

        /** The monitors that were down the most, from the report's own ranking. */
        renderStatsWorst() {
            const worst = this._statsHealth?.worst || [];
            if (!worst.length) return '';
            const incidents = this._statsHealth?.incidents || [];
            const rows = worst.slice(0, 5).map((w) => {
                const pct = Math.round((Number(w.ratio) || 0) * 1000) / 10;
                const outages = incidents.filter((i) => i.url === w.url).length;
                const sub = [
                    outages ? this.statsCount(outages, 'statsOutagesN', '{n} outages', '{n} outage') : '',
                    Number(w.avgMs) ? this.t('config.statsAvgMs', 'avg {n} ms').replace('{n}', this.statsNumber(w.avgMs)) : '',
                ].filter(Boolean).join(' · ');
                return [w.name || w.url, `${this.statsNumber(pct)}%`, pct >= 99 ? 'good' : (pct >= 95 ? 'warn' : 'bad'), sub];
            });
            return this.statsPanel({
                title: this.t('config.statsWorstTitle', 'Monitors with the most downtime'),
                body: this.statsPairAxisHeader(this.t('config.statsAxisMonitor', 'Monitor'), this.t('config.statsAxisUptime30', 'Uptime'))
                    + this.statsFacts(rows),
            });
        },

        /** Every recorded outage: how many, how long in all, and why. */
        renderStatsOutages() {
            const esc = (v) => this.dash.escapeHtml(v);
            const fleet = this._statsHealth?.fleet;
            if (!fleet || !Number(fleet.monitors)) return '';
            const incidents = this._statsHealth?.incidents || [];
            const total = Math.max(Number(fleet.totalIncidents) || 0, incidents.length);
            const title = this.t('config.statsOutagesTitle', 'Outages');
            if (!total) {
                return this.statsPanel({ title, body: `<p class="config-panel-empty">${esc(this.t('config.statsOutagesNone', 'No outages on record.'))}</p>` });
            }
            const downMs = incidents.reduce((n, i) => n + (Number(i.durationMs) || 0), 0);
            const hours = Math.round((downMs / 3600000) * 10) / 10;
            const reasons = new Map();
            incidents.forEach((i) => {
                const r = String(i.reason || '').trim() || this.t('config.statsReasonUnknown', 'Not recorded');
                reasons.set(r, (reasons.get(r) || 0) + 1);
            });
            const rows = [...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => [r, n, { tone: 'crit' }]);
            return this.statsPanel({
                title,
                info: this.t('config.statsOutagesInfo', 'Every outage the monitors recorded, with how long it lasted and the reason the check gave.'),
                body: `
                    <div class="config-stat-figures">
                        <span><strong>${esc(this.statsNumber(total))}</strong> ${esc(this.t('config.statsOutagesOnRecord', 'on record'))}</span>
                        <span><strong>${esc(this.statsNumber(hours))}</strong> ${esc(this.t('config.statsHoursDown', 'hours down'))}</span>
                    </div>
                    ${this.statsBars(rows, { axis: [this.t('config.statsAxisReason', 'Reason'), this.t('config.statsAxisOutages', 'Outages')] })}
                    ${incidents.length < total ? `<p class="config-panel-note">${esc(this.t('config.statsOutagesRecent', 'Hours and reasons cover the {n} most recent.').replace('{n}', String(incidents.length)))}</p>` : ''}`,
            });
        },

        /**
         * Certificates near expiry, one row per host, soonest first.
         *
         * Counted by host because ten bookmarks on one domain share one
         * certificate. Days left round down, and days since expiry round down
         * on their own elapsed value.
         */
        statsCertificateRows() {
            const certs = Object.values(this._statsHealth?.certificates || {});
            const now = Date.now();
            return certs
                .map((c) => {
                    const at = Number(c?.expiresAt) || 0;
                    if (!at) return null;
                    const days = at < now ? -Math.floor((now - at) / DAY) : Math.floor((at - now) / DAY);
                    return { host: String(c.host || ''), days, at };
                })
                .filter(Boolean)
                .sort((a, b) => a.at - b.at);
        },

        renderStatsCertificates(rows) {
            const esc = (v) => this.dash.escapeHtml(v);
            const title = this.t('config.statsCertsTitle', 'Certificates');
            const info = this.t('config.statsCertsHint', 'Only certificates near expiry are reported, one per host, and only for hosts reached over HTTPS. An empty panel means none are close.');
            if (!rows.length) {
                return this.statsPanel({
                    title,
                    info,
                    body: `<p class="config-panel-empty">${esc(this.t('config.statsCertsNone', 'No certificate expires within {days} days.').replace('{days}', String(this.certWarnDays())))}</p>`,
                });
            }
            return this.statsPanel({
                title,
                info,
                body: this.statsPairAxisHeader(this.t('config.statsAxisHost', 'Host'), this.t('config.statsAxisExpires', 'Expires'))
                    + this.statsFacts(rows.slice(0, 8).map((c) => [
                        c.host,
                        c.days < 0
                            ? this.statsCount(Math.abs(c.days), 'statsCertAgo', '{n} days ago', '{n} day ago')
                            : this.statsCount(c.days, 'statsCertIn', 'in {n} days', 'in {n} day'),
                        c.days < 0 || c.days <= 7 ? 'bad' : 'warn',
                    ])),
            });
        },

        /** Every flag the report puts on a bookmark, counted by type. */
        renderStatsIssues(h, s) {
            const esc = (v) => this.dash.escapeHtml(v);
            const flags = h.flags || {};
            const staleDays = this.bookmarkStaleDays();
            const rows = [
                [this.t('config.statsIssueStale', 'Not opened in {days} days').replace('{days}', String(staleDays)), flags.stale || 0, { tone: 'warn' }],
                [this.t('config.statsIssueNoPreview', 'Without preview'), flags['missing-preview'] || 0, { tone: 'b' }],
                [this.t('config.statsIssueUnused', 'Never opened'), flags.unused || 0, { tone: 'warn' }],
                [this.t('config.statsOrphanedCategories', 'In a category that no longer exists'), flags['orphaned-category'] || 0, { tone: 'warn' }],
                [this.t('config.statsBroken', 'Broken'), h.broken + h.monitorDown + h.content, { tone: 'crit' }],
                [this.t('config.statsDrift', 'Changed since you looked'), h.drift || 0, { tone: 'warn' }],
                [this.t('config.statsDuplicateUrls', 'Duplicate URLs'), s.duplicateUrls, { tone: 'crit' }],
                [this.t('config.statsShortcutConflicts', 'Shortcut conflicts'), s.shortcutConflicts, { tone: 'crit' }],
            ];
            const clashes = [
                ...(s.duplicateUrlList || []).slice(0, 4).map(([url, c]) => `${url.length > 40 ? `${url.slice(0, 37)}…` : url} (×${c})`),
                ...(s.shortcutConflictList || []).slice(0, 4).map(([sc, c]) => `${sc} (×${c})`),
            ];
            return this.statsPanel({
                title: this.t('config.statsIssuesTitle', 'Issues by type'),
                info: this.t('config.statsIssuesInfo', 'One bookmark can carry several of these at once, so they do not add up to the total.'),
                body: this.statsBars(rows, { axis: [this.t('config.statsAxisIssue', 'Issue'), this.t('config.statsAxisBookmarks', 'Bookmarks')] })
                    + (clashes.length ? `<p class="config-field-hint">${esc(clashes.join(', '))}</p>
                        <div class="config-actions"><button type="button" class="config-btn config-btn--small" data-stats-action="open-health">${esc(this.t('config.statsOpenInHealth', 'Open in Bookmarks'))}</button></div>` : ''),
            });
        },

        /** Local copies, and the broken links that have none. */
        renderStatsArchive() {
            const esc = (v) => this.dash.escapeHtml(v);
            const h = this._statsHealth;
            if (!h || !h.tracked) return '';
            const pct = this.statsPct(h.archived, h.tracked);
            return this.statsPanel({
                title: this.t('config.statsArchiveTitle', 'Archive coverage'),
                info: this.t('config.statsArchiveHint', 'A dead link with a copy kept here is still readable. One without it is gone.'),
                body: this.statsBars([
                    [this.t('config.statsArchived', 'With a copy kept'), h.archived, { display: `${this.statsNumber(h.archived)} / ${this.statsNumber(h.tracked)} · ${pct}%`, tone: pct >= 50 ? 'good' : 'warn' }],
                ], { max: h.tracked })
                    + (h.brokenWithoutCopy ? `<p class="config-panel-note">${esc(this.statsCount(h.brokenWithoutCopy, 'statsArchiveBrokenNoCopy',
                        '{n} broken links have no copy. If their sites do not come back, they are gone.',
                        '{n} broken link has no copy. If its site does not come back, it is gone.'))}</p>` : '')
                    + (h.newestCopyAt ? `<p class="config-panel-note">${esc(this.t('config.statsArchiveNewest', 'Newest copy: {name}, {when}.')
                        .replace('{name}', h.newestCopyName || '—').replace('{when}', this.statsRelativeTime(h.newestCopyAt)))}</p>` : ''),
            });
        },

        /* ------------------------------------------------------------------
         * Server
         * ------------------------------------------------------------------ */

        /**
         * What the Server tab and the overview's attention list read, worked
         * out once per paint from loadStatsServer's answers. Each part is null
         * when it could not be read, so a panel says why instead of zero.
         */
        statsServerFigures() {
            const srv = this._statsServer;
            if (!srv) return null;
            const now = Date.now();
            const out = { containers: null, events: null, unraid: null, backups: null };

            if (Array.isArray(srv.containers)) {
                const list = srv.containers;
                const running = list.filter((c) => c.state === 'running');
                const unhealthy = list.filter((c) => c.health === 'unhealthy');
                const updates = list.filter((c) => c.update?.status === 'available' && !c.update?.held);
                const usage = srv.usageEnabled
                    ? running.filter((c) => c.usage).map((c) => ({ name: c.name, cpu: Number(c.usage.cpu) || 0, mem: Number(c.usage.mem) || 0 }))
                    : null;
                out.containers = { list, running, unhealthy, updates, usage };
            }

            const hist = srv.history;
            if (hist && Array.isArray(hist.events)) {
                const days = Number(hist.days) || 30;
                // A restart loop is one entry standing for several crashes.
                const weight = (e) => (e.kind === 'restart-loop' ? Math.max(1, Number(e.count) || 1) : 1);
                const problem = (e) => e.kind === 'crash' || e.kind === 'restart-loop' || e.kind === 'unhealthy';
                const problems = hist.events.filter(problem);
                const crashes = hist.events.filter((e) => e.kind === 'crash' || e.kind === 'restart-loop')
                    .reduce((sum, e) => sum + weight(e), 0);
                const per = new Map();
                problems.forEach((e) => per.set(e.container, (per.get(e.container) || 0) + weight(e)));
                const updates = (hist.updates || []).filter((u) => u.kind === 'update');
                const rollbacks = (hist.updates || []).filter((u) => u.kind === 'rollback');
                // One bucket a day, oldest first, ending today.
                // By the calendar: a day is not 24 hours when the clock changes.
                const dayAt = (i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (days - 1) + i); return d; };
                const first = dayAt(0).getTime();
                const problemDays = new Array(days).fill(0);
                const updateDays = new Array(days).fill(0);
                const bucket = (at) => Math.round((new Date(Number(at)).setHours(0, 0, 0, 0) - first) / DAY);
                problems.forEach((e) => { const i = bucket(e.at); if (i >= 0 && i < days) problemDays[i] += weight(e); });
                updates.forEach((u) => { const i = bucket(u.at); if (i >= 0 && i < days) updateDays[i] += 1; });
                const lang = this.dash.settings?.language || undefined;
                const dates = problemDays.map((_, i) => {
                    try {
                        return dayAt(i).toLocaleDateString(lang, { day: 'numeric', month: 'short' });
                    } catch {
                        return String(i);
                    }
                });
                out.events = {
                    days, crashes, problems, problemDays, updateDays, dates, updates, rollbacks,
                    crashedContainers: new Set(hist.events.filter((e) => e.kind === 'crash' || e.kind === 'restart-loop').map((e) => e.container)).size,
                    restless: [...per.entries()].sort((a, b) => b[1] - a[1]),
                    perContainer: per,
                    usageDays: Array.isArray(hist.usageDays) ? hist.usageDays : [],
                    disk: hist.disk || null,
                    diskAt: Number(hist.diskAt) || 0,
                };
            }

            const u = srv.unraid;
            if (u && u.status) {
                const d = u.data || {};
                const disks = Array.isArray(d.array?.disks) ? d.array.disks : [];
                out.unraid = {
                    status: u.status,
                    array: d.array || null,
                    parity: d.parity || null,
                    vms: Array.isArray(d.vms) ? d.vms : null,
                    ups: d.ups || null,
                    notifications: d.notifications || null,
                    problemDisks: disks.filter((k) => k.problem),
                };
            }

            const b = srv.backups;
            if (b && Array.isArray(b.backups)) {
                const list = b.backups
                    .map((x) => ({ ...x, at: Date.parse(x.createdAt) || 0 }))
                    .sort((x, y) => y.at - x.at);
                const interval = Number(b.intervalDays) || 0;
                const newest = list[0] || null;
                const age = newest ? now - newest.at : 0;
                out.backups = {
                    enabled: b.enabled === true,
                    list,
                    keep: Number(b.keep) || 0,
                    interval,
                    newest,
                    oldest: list[list.length - 1] || null,
                    bytes: list.reduce((sum, x) => sum + (Number(x.size) || 0), 0),
                    age,
                    // Late once two runs have been missed: one can slip by a
                    // restart, two cannot.
                    late: b.enabled === true && interval > 0 && (!newest || age > 2 * interval * DAY),
                };
            }
            return out;
        },

        /** Sizes in the unit that fits: GB for an image store, not 37068 MB. */
        statsBytes(n) {
            const v = Number(n) || 0;
            if (global.NextDashBytes) return global.NextDashBytes.formatBytes(v);
            return typeof this.formatBytes === 'function' ? this.formatBytes(v) : `${this.statsNumber(Math.round(v / 1048576))} MB`;
        },

        /** A short age: "2 d", "5 h", "20 m". */
        statsShortAge(ms) {
            return typeof this.formatDurationShort === 'function' ? this.formatDurationShort(ms) : '';
        },

        /** The panel a part of the Server tab shows when it has nothing to draw from. */
        statsServerEmpty(title, text, goto = '', gotoLabel = '') {
            const esc = (v) => this.dash.escapeHtml(v);
            return this.statsPanel({
                title,
                body: `<p class="config-panel-empty">${esc(text)}</p>${goto
                    ? `<div class="config-actions"><button type="button" class="config-btn config-btn--small" data-stats-section-goto="${esc(goto)}">${esc(gotoLabel)}</button></div>`
                    : ''}`,
            });
        },

        renderStatsServer() {
            const esc = (v) => this.dash.escapeHtml(v);
            if (this._statsServer === undefined) {
                return `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>`;
            }
            const f = this.statsServerFigures() || {};
            const c = f.containers;
            const ev = f.events;
            const ur = f.unraid;
            const bk = f.backups;
            const none = this.t('config.statsServerNotConnected', 'not connected');
            const arrayOk = ur && ur.status === 'ok' && ur.array;

            const kpis = this.statsKpis([
                {
                    label: this.t('config.statsContainersRunning', 'Containers running'),
                    value: c ? this.statsNumber(c.running.length) : '—',
                    detail: c
                        ? this.t('config.statsContainersOf', 'of {n} · {stopped} stopped')
                            .replace('{n}', this.statsNumber(c.list.length))
                            .replace('{stopped}', this.statsNumber(c.list.length - c.running.length))
                        : none,
                    tone: c && c.list.length ? (c.running.length === c.list.length ? 'good' : undefined) : undefined,
                },
                {
                    label: this.t('config.statsContainersUnhealthy', 'Unhealthy'),
                    value: c ? this.statsNumber(c.unhealthy.length) : '—',
                    detail: c && c.unhealthy.length ? c.unhealthy.slice(0, 2).map((x) => x.name).join(', ') : '',
                    tone: c ? (c.unhealthy.length ? 'warn' : 'good') : undefined,
                },
                {
                    label: this.t('config.statsUpdatesWaiting', 'Updates waiting'),
                    value: c ? this.statsNumber(c.updates.length) : '—',
                    detail: ev
                        ? this.t('config.statsUpdatesApplied', '{n} applied in {days} days')
                            .replace('{n}', this.statsNumber(ev.updates.length)).replace('{days}', String(ev.days))
                        : '',
                    tone: c && c.updates.length ? 'warn' : undefined,
                },
                {
                    label: this.t('config.statsCrashes30', 'Crashes, 30 days'),
                    value: ev ? this.statsNumber(ev.crashes) : '—',
                    detail: ev && ev.crashes
                        ? this.statsCount(ev.crashedContainers, 'statsAcrossContainers', 'across {n} containers', 'in {n} container')
                        : '',
                    tone: ev ? (ev.crashes ? 'bad' : 'good') : undefined,
                },
                {
                    label: this.t('config.statsArrayUsed', 'Array used'),
                    value: arrayOk ? `${this.statsNumber(Math.round(ur.array.usedPct))}%` : '—',
                    detail: arrayOk
                        ? this.t('config.statsArrayFree', '{free} free · {n} disks')
                            .replace('{free}', this.statsBytes(ur.array.freeBytes)).replace('{n}', this.statsNumber(ur.array.diskCount))
                        : this.t('config.statsNoUnraid', 'no Unraid'),
                    tone: arrayOk ? (ur.array.usedPct >= 90 ? 'warn' : undefined) : undefined,
                },
                {
                    label: this.t('config.statsLastBackup', 'Last backup'),
                    value: bk && bk.newest ? this.statsShortAge(bk.age) : '—',
                    detail: bk
                        ? (bk.enabled
                            ? this.t('config.statsBackupsKeptEvery', '{n} kept · every {days} days')
                                .replace('{n}', this.statsNumber(bk.list.length)).replace('{days}', String(bk.interval))
                            : this.t('config.statsLibraryOff', 'switched off'))
                        : '',
                    tone: bk ? (bk.late ? 'bad' : (bk.enabled && bk.newest ? 'good' : 'warn')) : undefined,
                },
            ]);

            return this.statsScopeNote() + kpis + this.statsGrid([
                this.renderStatsContainerEvents(c, ev),
                this.renderStatsRestless(ev),
                this.renderStatsResources(c),
                this.renderStatsMemoryDays(ev),
                this.renderStatsDockerDisk(c, ev),
                this.renderStatsUnraidDisks(ur),
                this.renderStatsUnraid(ur),
                this.renderStatsBackups(bk),
                this.renderStatsUpdatesApplied(c, ev),
            ]);
        },

        renderStatsContainerEvents(c, ev) {
            const title = this.t('config.statsContainerEventsTitle', 'Container trouble and updates, 30 days');
            if (!ev) {
                return this.statsServerEmpty(title, this.t('config.statsContainersNone', 'Containers are not connected, so there is nothing to count.'),
                    'containers:connection', this.t('config.statsConnectContainers', 'Connect Docker'));
            }
            return this.statsPanel({
                title,
                info: this.t('config.statsContainerEventsInfo', 'Trouble is a crash, a restart loop or a container turning unhealthy. Kept for thirty days.'),
                body: this.statsColumns({
                    series: [
                        { values: ev.problemDays, label: this.t('config.statsContainerTrouble', 'Trouble') },
                        { values: ev.updateDays, label: this.t('config.statsContainerUpdates', 'Updates') },
                    ],
                    dates: ev.dates,
                    axisY: this.t('config.statsAxisEvents', 'Events'),
                    axisX: this.t('config.statsAxisDay', 'Day'),
                    aria: title,
                    height: 80,
                }),
            });
        },

        renderStatsRestless(ev) {
            const esc = (v) => this.dash.escapeHtml(v);
            if (!ev) return '';
            const rows = ev.restless.slice(0, 6).map(([name, n]) => [name, n, { tone: n >= 5 ? 'crit' : (n >= 2 ? 'warn' : '') }]);
            return this.statsPanel({
                title: this.t('config.statsRestlessTitle', 'Most restless'),
                info: this.t('config.statsRestlessInfo', 'Crashes, restart loops and turns to unhealthy per container, over thirty days.'),
                body: rows.length
                    ? this.statsBars(rows, { axis: [this.t('config.statsAxisContainer', 'Container'), this.t('config.statsAxisEvents', 'Events')] })
                    : `<p class="config-panel-empty">${esc(this.t('config.statsRestlessNone', 'No container crashed or turned unhealthy in thirty days.'))}</p>`,
            });
        },

        renderStatsResources(c) {
            const esc = (v) => this.dash.escapeHtml(v);
            if (!c) return '';
            const title = this.t('config.statsResourcesTitle', 'Resources now');
            if (!c.usage) {
                return this.statsServerEmpty(title, this.t('config.statsResourcesOff', 'Resource readings are switched off for containers.'),
                    'containers:view', this.t('config.statsOpenContainers', 'Open Containers'));
            }
            if (!c.usage.length) {
                return this.statsServerEmpty(title, this.t('config.statsResourcesPending', 'No readings yet. They arrive within a minute of a container running.'));
            }
            const top = [...c.usage].sort((a, b) => b.mem - a.mem).slice(0, 6);
            const mem = c.usage.reduce((sum, x) => sum + x.mem, 0);
            const cpu = c.usage.reduce((sum, x) => sum + x.cpu, 0);
            return this.statsPanel({
                title,
                info: this.t('config.statsResourcesInfo', 'Memory per running container at the last reading, largest first. CPU is in percent of one core, as on the Containers page.'),
                body: this.statsBars(top.map((x) => [x.name, x.mem, { display: `${this.statsBytes(x.mem)} · ${this.statsNumber(Math.round(x.cpu))}%` }]),
                    { axis: [this.t('config.statsAxisContainer', 'Container'), this.t('config.statsAxisMemoryCpu', 'Memory · CPU')] })
                    + `<p class="config-panel-note">${esc(this.t('config.statsResourcesTotal', 'All running containers: {mem} memory, {cpu}% CPU.')
                        .replace('{mem}', this.statsBytes(mem)).replace('{cpu}', this.statsNumber(Math.round(cpu))))}</p>`,
            });
        },

        /** Memory of all running containers together, averaged per day. */
        renderStatsMemoryDays(ev) {
            const esc = (v) => this.dash.escapeHtml(v);
            const days = ev?.usageDays || [];
            if (days.length < 2) return '';
            const title = this.t('config.statsMemoryDaysTitle', 'Container memory per day');
            const mb = (n) => Math.round((Number(n) || 0) / 1048576);
            const fmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short' });
            const top = days.reduce((a, b) => (Number(b.memMax) > Number(a.memMax) ? b : a));
            const label = (d) => fmt.format(new Date(`${d.date}T12:00:00`));
            return this.statsPanel({
                title,
                info: this.t('config.statsMemoryDaysInfo', 'What all running containers use together, on average over the day. Read every half minute while resource readings are on.'),
                id: 'config-stats-memory-days',
                body: this.statsColumns({
                    series: [{ values: days.map((d) => mb(d.mem)), label: 'MB' }],
                    dates: days.map(label),
                    axisY: 'MB',
                    axisX: this.t('config.statsAxisPerDay', 'Day (oldest → newest)'),
                    aria: title,
                    height: 80,
                }) + `<p class="config-panel-note">${esc(this.t('config.statsMemoryPeak', 'Highest reading: {size}, on {day}.')
                    .replace('{size}', this.statsBytes(top.memMax)).replace('{day}', label(top)))}</p>`,
            });
        },

        renderStatsDockerDisk(c, ev) {
            const esc = (v) => this.dash.escapeHtml(v);
            if (!c || !ev) return '';
            const title = this.t('config.statsDockerDiskTitle', 'Docker disk');
            const d = ev.disk;
            if (!d) {
                return this.statsServerEmpty(title, this.t('config.statsDockerDiskPending', 'Not measured yet. A measurement has been started; refresh in a minute.'),
                    'containers:view', this.t('config.statsOpenContainers', 'Open Containers'));
            }
            const rows = [
                [this.t('config.statsDiskImages', 'Images'), d.images, { display: this.statsBytes(d.images) }],
                [this.t('config.statsDiskVolumes', 'Volumes'), d.volumes, { display: this.statsBytes(d.volumes) }],
                [this.t('config.statsDiskBuildCache', 'Build cache'), d.buildCache, { display: this.statsBytes(d.buildCache), tone: 'muted' }],
                [this.t('config.statsDiskStopped', 'Stopped containers'), d.containersStopped, { display: this.statsBytes(d.containersStopped), tone: 'muted' }],
            ];
            return this.statsPanel({
                title,
                info: this.t('config.statsDockerDiskInfo', 'From the last disk measurement the Containers page keeps; a new one is taken every few hours.'),
                body: this.statsBars(rows, { axis: [this.t('config.statsAxisKind', 'Kind'), this.t('config.statsAxisSize', 'Size')] })
                    + `<p class="config-panel-note">${esc(this.t('config.statsDockerReclaimable', '{size} could be freed. Measured {when}.')
                        .replace('{size}', this.statsBytes(d.reclaimable)).replace('{when}', this.statsRelativeTime(ev.diskAt)))}</p>`,
            });
        },

        /** Why there is no Unraid panel, in the words of the overview's status. */
        statsUnraidReason(status) {
            switch (status) {
                case 'not-configured': return this.t('config.statsUnraidNotConfigured', 'No Unraid server is connected.');
                case 'unauthorized': return this.t('config.statsUnraidUnauthorized', 'The Unraid server refused the API key.');
                case 'forbidden': return this.t('config.statsUnraidForbidden', 'The API key may not read these figures.');
                case 'unsupported': return this.t('config.statsUnraidUnsupported', 'This Unraid version does not offer these figures.');
                default: return this.t('config.statsUnraidUnreachable', 'The Unraid server could not be reached.');
            }
        },

        renderStatsUnraidDisks(ur) {
            const esc = (v) => this.dash.escapeHtml(v);
            const title = this.t('config.statsUnraidDisksTitle', 'Unraid disks');
            if (!ur || ur.status !== 'ok' || !ur.array) {
                return this.statsServerEmpty(title, this.statsUnraidReason(ur?.status),
                    'unraid:connection', this.t('config.statsOpenUnraidSettings', 'Unraid settings'));
            }
            const tone = (k) => (k.tone === 'bad' ? 'crit' : (k.tone === 'warn' ? 'warn' : (k.tone === 'off' ? 'muted' : '')));
            const rows = (ur.array.disks || []).map((k) => {
                const bits = [`${this.statsNumber(Math.round(Number(k.usedPct) || 0))}%`];
                if (k.asleep) bits.push(this.t('config.statsDiskAsleep', 'asleep'));
                else if (Number.isFinite(Number(k.tempC)) && k.tempC !== null && k.tempC !== undefined) bits.push(`${k.tempC}°`);
                if (Number(k.errors)) bits.push(this.statsCount(k.errors, 'statsDiskErrors', '{n} errors', '{n} error'));
                return [k.name, Number(k.usedPct) || 0, { display: bits.join(' · '), tone: tone(k) }];
            });
            return this.statsPanel({
                title,
                info: this.t('config.statsUnraidDisksInfo', 'How full each disk is, with its temperature and read errors. Parity disks hold no files and show 0%.'),
                body: rows.length
                    ? this.statsBars(rows, { max: 100, axis: [this.t('config.statsAxisDisk', 'Disk'), this.t('config.statsAxisUsedTemp', 'Used · temperature')] })
                    : `<p class="config-panel-empty">${esc(this.t('config.statsNoData', 'No data yet'))}</p>`,
            });
        },

        renderStatsUnraid(ur) {
            if (!ur || ur.status !== 'ok') return '';
            const rows = [];
            const p = ur.parity;
            if (p) {
                if (p.running) {
                    rows.push([this.t('config.statsParityRunning', 'Parity check running'), `${this.statsNumber(p.progress)}%`, '', p.speed || '']);
                } else if (p.last) {
                    const at = Date.parse(p.last.date) || 0;
                    rows.push([
                        this.t('config.statsParityLast', 'Last parity check'),
                        at ? this.statsRelativeTime(at) : (p.last.date || '—'),
                        Number(p.last.errors) ? 'bad' : '',
                        this.statsCount(p.last.errors, 'statsParityErrors', '{n} errors', '{n} error')
                            + (p.last.durationSec ? ` · ${this.statsShortAge(p.last.durationSec * 1000)}` : '')
                            + (p.last.speed ? ` · ${p.last.speed}` : ''),
                    ]);
                }
            }
            if (ur.vms) {
                const running = ur.vms.filter((v) => v.state === 'running').length;
                rows.push([this.t('config.statsVmsRunning', 'VMs running'),
                    this.t('config.statsNofM', '{n} of {m}').replace('{n}', this.statsNumber(running)).replace('{m}', this.statsNumber(ur.vms.length))]);
            }
            const ups = ur.ups;
            if (ups) {
                rows.push([this.t('config.statsUps', 'UPS'), `${this.statsNumber(ups.charge)}%`, ups.onBattery ? 'warn' : '',
                    [ups.onBattery ? this.t('config.statsUpsOnBattery', 'on battery') : '',
                        ups.runtimeSec ? this.t('config.statsUpsRuntime', '{t} runtime').replace('{t}', this.statsShortAge(ups.runtimeSec * 1000)) : '',
                        ups.watts ? `${this.statsNumber(ups.watts)} W` : ''].filter(Boolean).join(' · ')]);
            }
            const n = ur.notifications;
            if (n) {
                rows.push([this.t('config.statsUnraidNotices', 'Unraid notices'),
                    `${this.statsCount(n.alerts, 'statsAlertsN', '{n} alerts', '{n} alert')} · ${
                        this.statsCount(n.warnings, 'statsWarningsN', '{n} warnings', '{n} warning')}`,
                    n.alerts ? 'bad' : (n.warnings ? 'warn' : '')]);
            }
            if (!rows.length) return '';
            return this.statsPanel({
                title: this.t('config.statsUnraidTitle', 'Unraid'),
                body: this.statsFacts(rows),
            });
        },

        renderStatsBackups(bk) {
            const title = this.t('config.statsBackupsTitle', 'Automatic backups');
            if (!bk) {
                return this.statsServerEmpty(title, this.t('config.statsLibraryUnavailable', 'These figures could not be read.'));
            }
            if (!bk.list.length) {
                return this.statsServerEmpty(title,
                    bk.enabled
                        ? this.t('config.statsBackupsNoneYet', 'No automatic backup has been made yet.')
                        : this.t('config.statsBackupsOff', 'Automatic backups are switched off.'),
                    'data-backups:backups', this.t('config.statsOpenBackups', 'Backups'));
            }
            const what = (b) => (b.bookmarks
                ? this.statsCount(b.bookmarks, 'statsBackupBookmarks', '{n} bookmarks', '{n} bookmark')
                : '');
            const rows = [
                // The number to keep is per kind, so "9 of 7" said nothing.
                [this.t('config.statsBackupsKept', 'Kept'), this.statsNumber(bk.list.length)],
                [this.t('config.statsBackupsNewest', 'Newest'), this.statsRelativeTime(bk.newest.at), bk.late ? 'bad' : '', what(bk.newest)],
                [this.t('config.statsBackupsOldest', 'Oldest'), this.statsRelativeTime(bk.oldest.at), '', what(bk.oldest)],
                [this.t('config.statsBackupsOnDisk', 'On disk'), this.statsBytes(bk.bytes)],
            ];
            if (bk.enabled && bk.interval) {
                const next = bk.newest.at + bk.interval * DAY;
                rows.push([this.t('config.statsBackupsNext', 'Next'),
                    next > Date.now() ? this.statsRelativeTime(next) : this.t('config.statsBackupsDue', 'due now')]);
            } else if (!bk.enabled) {
                rows.push([this.t('config.statsBackupsNext', 'Next'), this.t('config.statsLibraryOff', 'switched off'), 'warn']);
            }
            return this.statsPanel({
                title,
                right: `<button type="button" class="config-btn config-btn--small" data-stats-section-goto="data-backups:backups">${this.dash.escapeHtml(this.t('config.statsOpenBackups', 'Backups'))} →</button>`,
                body: this.statsFacts(rows),
            });
        },

        renderStatsUpdatesApplied(c, ev) {
            if (!ev) return '';
            const rows = [
                [this.t('config.statsUpdatesInDays', 'In {days} days').replace('{days}', String(ev.days)),
                    `${this.statsCount(ev.updates.length, 'statsUpdatesN', '{n} updates', '{n} update')} · ${
                        this.statsCount(ev.rollbacks.length, 'statsRollbacksN', '{n} rollbacks', '{n} rollback')}`,
                    ev.rollbacks.length ? 'warn' : ''],
            ];
            const last = [...ev.updates, ...ev.rollbacks].sort((a, b) => b.at - a.at)[0];
            if (last) {
                const from = last.fromVersion || '';
                const to = last.toVersion || '';
                rows.push([this.t('config.statsUpdatesLast', 'Last'), this.statsRelativeTime(last.at), '',
                    `${last.container}${from || to ? ` ${from || '?'} → ${to || '?'}` : ''}`]);
            }
            if (c) {
                rows.push([this.t('config.statsUpdatesWaiting', 'Updates waiting'), this.statsNumber(c.updates.length),
                    c.updates.length ? 'warn' : '', c.updates.slice(0, 4).map((x) => x.name).join(', ')]);
            }
            return this.statsPanel({
                title: this.t('config.statsUpdatesTitle', 'Container updates'),
                right: `<button type="button" class="config-btn config-btn--small" data-stats-section-goto="containers:updates">${this.dash.escapeHtml(this.t('config.statsOpenContainers', 'Open Containers'))} →</button>`,
                body: this.statsFacts(rows),
            });
        },

        /**
         * The server's lines for the overview's attention list: containers in
         * trouble, updates waiting, Unraid disks with a problem, backups late.
         */
        statsServerAttention() {
            const f = this.statsServerFigures();
            if (!f) return [];
            const esc = (v) => this.dash.escapeHtml(v);
            const show = (goto, label) => `<button type="button" class="config-btn config-btn--small" data-stats-${goto.includes(':') ? 'section' : 'tab'}-goto="${esc(goto)}">${esc(label)}</button>`;
            const serverLabel = this.statsTabLabel('server');
            const lines = [];
            const c = f.containers;
            if (c && c.unhealthy.length) {
                const first = c.unhealthy[0];
                const crashes = f.events?.perContainer?.get(first.name) || 0;
                lines.push({
                    key: 'containers-unhealthy',
                    tone: 'bad',
                    text: (c.unhealthy.length === 1
                        ? (crashes
                            ? this.statsCount(crashes, 'statsAttnUnhealthyCrashes', '{name} is unhealthy; it ran into trouble {n} times this month.',
                                '{name} is unhealthy; it ran into trouble once this month.')
                            : this.t('config.statsAttnUnhealthyOne', '{name} is unhealthy.'))
                        : this.t('config.statsAttnUnhealthyMany', '{n} containers are unhealthy, among them {name}.').replace('{n}', this.statsNumber(c.unhealthy.length)))
                        .replace('{name}', first.name),
                    button: show('server', serverLabel),
                });
            }
            if (c && c.updates.length) {
                lines.push({
                    key: 'containers-updates',
                    tone: 'warn',
                    text: (c.updates.length === 1
                        ? this.t('config.statsAttnUpdatesOne', 'An update is waiting for {name}.').replace('{name}', c.updates[0].name)
                        : this.t('config.statsAttnUpdates', '{n} container updates are waiting.').replace('{n}', this.statsNumber(c.updates.length))),
                    button: show('containers:updates', this.t('config.statsOpenContainers', 'Open Containers')),
                });
            }
            const ur = f.unraid;
            if (ur && ur.status === 'ok' && ur.problemDisks.length) {
                const k = ur.problemDisks[0];
                const what = {
                    errors: this.t('config.statsDiskProblemErrors', 'has read errors'),
                    disabled: this.t('config.statsDiskProblemDisabled', 'is disabled'),
                    missing: this.t('config.statsDiskProblemMissing', 'is missing'),
                    hot: this.t('config.statsDiskProblemHot', 'is running hot'),
                    full: this.t('config.statsDiskProblemFull', 'is {pct}% full').replace('{pct}', this.statsNumber(Math.round(Number(k.usedPct) || 0))),
                }[k.problem] || k.problem;
                lines.push({
                    key: 'unraid-disk',
                    tone: k.tone === 'bad' ? 'bad' : 'warn',
                    text: this.t('config.statsAttnDisk', 'Unraid disk {name} {what}.').replace('{name}', k.name).replace('{what}', what)
                        + (ur.problemDisks.length > 1
                            ? ` ${this.statsCount(ur.problemDisks.length - 1, 'statsAttnDiskMore', '{n} more disks need a look.', '{n} more disk needs a look.')}`
                            : ''),
                    button: show('server', serverLabel),
                });
            }
            const bk = f.backups;
            if (bk && bk.late) {
                lines.push({
                    key: 'backup-late',
                    tone: 'warn',
                    text: bk.newest
                        ? this.t('config.statsAttnBackupLate', 'The last automatic backup is {age} old; one is made every {days} days.')
                            .replace('{age}', this.statsShortAge(bk.age)).replace('{days}', String(bk.interval))
                        : this.t('config.statsAttnBackupNone', 'Automatic backups are on, but none has been made yet.'),
                    button: show('data-backups:backups', this.t('config.statsOpenBackups', 'Backups')),
                });
            }
            return lines;
        },

        /* ------------------------------------------------------------------
         * Health → Notifications, Collection → Widgets
         * ------------------------------------------------------------------ */

        renderStatsNotify() {
            const esc = (v) => this.dash.escapeHtml(v);
            const n = this._statsNotify;
            const title = this.t('config.statsNotifyTitle', 'Notifications');
            if (n === undefined) {
                return this.statsPanel({ title, body: `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>` });
            }
            const rows = [];
            const q = n?.quiet;
            if (q) {
                rows.push([this.t('config.statsNotifyOpen', 'Open alerts'), this.statsNumber(q.open || 0), q.open ? 'warn' : '',
                    this.t('config.statsNotifyOpenSub', 'still down since they were sent')]);
                rows.push([this.t('config.statsNotifyHeld', 'Held in quiet hours'), q.enabled
                    ? this.statsNumber(q.held || 0)
                    : this.t('config.statsLibraryOff', 'switched off'), '', q.quiet ? this.t('config.statsNotifyQuietNow', 'quiet right now') : '']);
            }
            const push = n?.push;
            if (push) {
                const devices = Array.isArray(push.devices) ? push.devices.length : 0;
                rows.push([this.t('config.statsNotifyPush', 'Push devices'), push.enabled
                    ? this.statsNumber(devices)
                    : this.t('config.statsLibraryOff', 'switched off')]);
            }
            const hooks = Array.isArray(n?.webhooks?.endpoints) ? n.webhooks.endpoints : null;
            if (hooks) {
                const on = hooks.filter((e) => e.enabled).length;
                rows.push([this.t('config.statsNotifyWebhooks', 'Webhooks'), hooks.length
                    ? this.t('config.statsNofMOn', '{n} of {m} on').replace('{n}', this.statsNumber(on)).replace('{m}', this.statsNumber(hooks.length))
                    : this.t('config.statsNotifyNone', 'none')]);
            }
            const st = this.dash.settings || {};
            const preset = String(st.monitorNotifyPreset || '').trim();
            rows.push([this.t('config.statsNotifyAlertRoute', 'Alert service'),
                st.monitorNotifyUrl || preset
                    ? (preset ? preset.charAt(0).toUpperCase() + preset.slice(1) : this.t('config.statsNotifyWebhook', 'webhook'))
                    : this.t('config.statsNotifyNone', 'none')]);
            const d = n?.digest;
            if (d && Number(d.generatedAt)) {
                const bits = [];
                if (d.health?.newlyBroken?.length) bits.push(this.t('config.statsDigestBroken', '{n} newly broken').replace('{n}', this.statsNumber(d.health.newlyBroken.length)));
                if (d.health?.certsExpiring?.length) bits.push(this.statsCount(d.health.certsExpiring.length, 'statsDigestCerts', '{n} certificates', '{n} certificate'));
                if (d.updates?.available?.length) bits.push(this.statsCount(d.updates.available.length, 'statsDigestUpdates', '{n} updates', '{n} update'));
                if (d.usage?.stale) bits.push(this.t('config.statsDigestStale', '{n} unused lately').replace('{n}', this.statsNumber(d.usage.stale)));
                rows.push([this.t('config.statsNotifyDigest', 'Last weekly digest'), this.statsRelativeTime(d.generatedAt), '', bits.join(' · ')]);
            }
            return this.statsPanel({
                title,
                info: this.t('config.statsNotifyInfo', 'Where notices go, and what is waiting. How many were sent is not recorded.'),
                right: `<button type="button" class="config-btn config-btn--small" data-stats-section-goto="monitoring:notifications">${esc(this.t('config.statsNotifySettings', 'Settings'))} →</button>`,
                body: this.statsFacts(rows),
            });
        },

        renderStatsWidgets() {
            const esc = (v) => this.dash.escapeHtml(v);
            const lib = this._statsLibrary;
            const title = this.t('config.statsWidgetsTitle', 'Widgets by kind');
            if (lib === undefined) {
                return this.statsPanel({ title, body: `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>` });
            }
            const types = lib?.widgetTypes || [];
            if (!lib || lib.widgets === null) {
                return this.statsPanel({ title, body: `<p class="config-panel-empty">${esc(this.t('config.statsLibraryUnavailable', 'These figures could not be read.'))}</p>` });
            }
            if (!types.length) {
                return this.statsPanel({ title, body: `<p class="config-panel-empty">${esc(this.t('config.statsWidgetsNone', 'No widgets on any page yet.'))}</p>` });
            }
            const pages = lib.widgetPages || [];
            const withWidgets = pages.filter(([, n]) => n > 0).length;
            return this.statsPanel({
                title,
                body: this.statsBars(types.slice(0, DashboardConfig.STATS_LIST_LIMIT).map(([type, n]) => [this.widgetTypeName(type), n]),
                    { axis: [this.t('config.statsAxisKind', 'Kind'), this.t('config.statsAxisWidgets', 'Widgets')] })
                    + this.statsListTruncationNote(Math.min(types.length, DashboardConfig.STATS_LIST_LIMIT), types.length)
                    + `<p class="config-panel-note">${esc(this.statsCount(lib.widgets, 'statsWidgetsSummary', '{n} widgets on {p} of {m} pages.', '{n} widget on {p} of {m} pages.')
                        .replace('{p}', this.statsNumber(withWidgets))
                        .replace('{m}', this.statsNumber(pages.length)))}</p>`,
            });
        },

        renderStatsWidgetPages() {
            const lib = this._statsLibrary;
            const pages = (lib?.widgetPages || []).filter(([, n]) => n > 0);
            if (pages.length < 2) return '';
            return this.statsPanel({
                title: this.t('config.statsWidgetPagesTitle', 'Widgets per page'),
                body: this.statsBars([...pages].sort((a, b) => b[1] - a[1]),
                    { axis: [this.t('config.statsAxisPage', 'Page'), this.t('config.statsAxisWidgets', 'Widgets')] }),
            });
        },

        /* ------------------------------------------------------------------
         * Watch feeds
         *
         * Counted on the server (feed_stats.go) and aggregated there; this only
         * draws it. Every number covers every watched feed: there is no page
         * filter for a feed, so the scope line says so.
         * ------------------------------------------------------------------ */

        renderStatsFeeds() {
            const esc = (v) => this.dash.escapeHtml(v);
            const d = this._statsFeeds;
            if (d === undefined) {
                return `<p class="config-view-loading">${esc(this.t('config.backupLoading', 'Loading…'))}</p>`;
            }
            if (!d) {
                return `<p class="config-panel-empty">${esc(this.t('config.statsFeedsFailed', 'The statistics could not be loaded.'))}</p>`;
            }
            if (d.enabled === false) {
                return `
                    <div class="config-panel config-panel--empty-state" data-stats-feeds-state="off">
                        <h3 class="config-panel-title">${esc(this.t('config.statsFeedsOffTitle', 'Statistics about watched feeds are off.'))}</h3>
                        <p class="config-panel-note">${esc(this.t('config.statsFeedsOffBody', 'Nothing is counted until you switch them on in Config → Watch feeds.'))}</p>
                        <div class="config-actions">
                            <button type="button" class="config-btn config-btn--primary" data-stats-section-goto="feed-watch:settings">${esc(this.t('config.statsFeedsOffButton', 'Open the setting'))}</button>
                        </div>
                    </div>`;
            }
            const feeds = Array.isArray(d.feeds) ? d.feeds : [];
            const anyCount = (d.daily || []).some((r) => r.published || r.read) || feeds.some((f) => f.published || f.hourTotal);
            if (!feeds.length && !anyCount) {
                return `
                    <div class="config-panel config-panel--empty-state" data-stats-feeds-state="empty">
                        <h3 class="config-panel-title">${esc(this.t('config.statsFeedsEmptyTitle', 'No watched feeds yet'))}</h3>
                        <p class="config-panel-note">${esc(this.t('config.statsFeedsEmpty', 'Nothing recorded yet. Watch a feed and the numbers fill in.'))}</p>
                    </div>`;
            }
            return `
                ${this.statsFeedsScopeNote()}
                <div id="config-stats-feeds">
                    ${this.statsFeedsKpis(d)}
                    ${this.statsGrid([
                        this.renderStatsFeedsDaily(d),
                        this.renderStatsFeedsHealth(d),
                        this.renderStatsFeedsList(d),
                        this.renderStatsFeedsHours(d),
                    ])}
                </div>`;
        },

        /** These panels ignore the page filter: a feed belongs to no page. */
        statsFeedsScopeNote() {
            if (!this.statsScopePage() || (this.dash.pages || []).length < 2) return '';
            return `<p class="config-panel-note config-stats-scope-note">${this.dash.escapeHtml(
                this.t('config.statsFeedsScope', 'These figures cover every watched feed, whatever the page filter says.'))}</p>`;
        },

        /** "3 h ago" from a time in ms, or a dash. */
        statsFeedsAgo(ms) {
            const at = Number(ms) || 0;
            if (!at) return '—';
            const m = Math.max(0, Math.round((Date.now() - at) / 60000));
            if (m < 1) return this.t('dashboard.previewAgoNow', 'just now');
            if (m < 60) return this.t('dashboard.previewAgoMinutes', '{count} min ago').replace('{count}', String(m));
            const h = Math.round(m / 60);
            if (h < 24) return this.t('dashboard.previewAgoHours', '{count} h ago').replace('{count}', String(h));
            return this.t('dashboard.previewAgoDays', '{count} d ago').replace('{count}', String(Math.round(h / 24)));
        },

        statsFeedsKpis(d) {
            const tot = d.totals || {};
            const busiest = tot.busiest || {};
            return this.statsKpis([
                { label: this.t('config.statsFeedsWatched', 'Feeds watched'), value: this.statsNumber(tot.feeds || 0) },
                { label: this.t('config.statsFeedsItemsWeek', 'Items this week'), value: this.statsNumber(tot.published || 0) },
                {
                    label: this.t('config.statsFeedsReadPct', 'Read'),
                    value: tot.published ? `${Number(tot.readPct) || 0}%` : '—',
                    detail: this.t('config.statsFeedsReadOf', '{read} of {n} this week')
                        .replace('{read}', this.statsNumber(tot.read || 0)).replace('{n}', this.statsNumber(tot.published || 0)),
                },
                { label: this.t('config.statsFeedsUnreadNow', 'Unread now'), value: this.statsNumber(tot.unreadNow || 0) },
                {
                    label: this.t('config.statsFeedsErrorsWeek', 'Errors this week'),
                    value: this.statsNumber(tot.failed || 0),
                    tone: tot.failed ? 'warn' : undefined,
                },
                {
                    label: this.t('config.statsFeedsBusiest', 'Busiest feed'),
                    value: busiest.name || '—',
                    detail: busiest.name
                        ? this.statsCount(busiest.published, 'statsFeedsBusiestItems', '{n} items this week', '{n} item this week')
                        : '',
                },
            ], 'config-stats-feeds-kpis');
        },

        renderStatsFeedsDaily(d) {
            const esc = (v) => this.dash.escapeHtml(v);
            const range = this.statsFeedsRange || 30;
            const series = this.statsFeedsSeries === 'read' ? 'read' : 'published';
            const daily = Array.isArray(d.daily) ? d.daily : [];
            const fmt = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { day: 'numeric', month: 'short' });
            const dates = daily.map((r) => fmt.format(new Date(`${r.date}T12:00:00`)));
            // A week past the kept days stands on its Monday, as the note says.
            const weekly = new Map((Array.isArray(d.weekly) ? d.weekly : []).map((r) => [r.week, Number(r[series]) || 0]));
            const values = daily.map((r) => (Number(r[series]) || 0) + (weekly.get(r.date) || 0));
            const label = series === 'read'
                ? this.t('config.statsFeedsSeriesRead', 'Read')
                : this.t('config.statsFeedsSeriesPublished', 'Published');
            const total = values.reduce((a, b) => a + b, 0);
            const aria = this.t('config.statsFeedsDailyAria', '{series} per day, {range}: {n} in all.')
                .replace('{series}', label).replace('{range}', this.statsRangeLabel(range)).replace('{n}', this.statsNumber(total));
            const seriesChips = [
                ['published', this.t('config.statsFeedsSeriesPublished', 'Published')],
                ['read', this.t('config.statsFeedsSeriesRead', 'Read')],
            ].map(([key, text]) => `<button type="button" class="config-choice${series === key ? ' is-active' : ''}" data-stats-feeds-series="${key}" aria-pressed="${series === key}">${esc(text)}</button>`).join('');
            const right = `<div class="config-choices config-choices--compact" role="group" aria-label="${esc(this.t('config.statsModeGroup', 'Measure'))}">${seriesChips}</div>${this.statsRangeChips('data-stats-feeds-range', range, [7, 14, 30, 90])}`;
            const keep = Number(d.keepDays) || 90;
            const note = range > keep
                ? this.t('config.statsFeedsKeepNote', 'Daily numbers are kept for {n} days; older days are added up per week.')
                    .replace('{n}', String(keep))
                : '';
            return this.statsPanel({
                title: this.t('config.statsFeedsDailyTitle', 'Items per day'),
                info: this.t('config.statsFeedsDailyInfo', 'Published counts the new items a check found, on the day they were published. Read counts items that turned read that day, however you read them.'),
                right,
                note,
                span: 12,
                id: 'config-stats-feeds-daily',
                cls: 'config-stats-feeds-daily',
                body: `<div data-stats-feeds-bars="${values.length}" data-stats-feeds-series-shown="${series}" data-stats-feeds-total="${total}">${this.statsColumns({
                    series: [{ label, values }],
                    dates,
                    axisY: this.t('config.statsFeedsAxisItems', 'Items'),
                    axisX: this.t('config.statsAxisPerDay', 'Day (oldest → newest)'),
                    aria,
                })}</div>`,
            });
        },

        /** A coloured dot for a feed's state, with the state in words. */
        statsFeedsDot(state) {
            const words = {
                ok: this.t('config.statsFeedsStateOk', 'Working'),
                warn: this.t('config.statsFeedsStateWarn', 'Had errors'),
                bad: this.t('config.statsFeedsStateBad', 'Not working'),
                paused: this.t('config.statsFeedsStatePaused', 'Paused'),
                muted: this.t('config.statsFeedsStateMuted', 'Muted'),
            };
            const key = words[state] ? state : 'ok';
            return `<span class="config-stats-feed-dot config-stats-feed-dot--${key}" role="img" aria-label="${this.dash.escapeHtml(words[key])}" title="${this.dash.escapeHtml(words[key])}"></span>`;
        },

        renderStatsFeedsHealth(d) {
            const esc = (v) => this.dash.escapeHtml(v);
            const h = d.health || {};
            const rows = Array.isArray(h.byFeed) ? h.byFeed : [];
            const list = rows.map((r) => {
                const codes = Object.entries(r.codes || {}).sort((a, b) => b[1] - a[1])
                    .map(([code, n]) => `<span class="config-stats-feed-code">${esc(code)} ×${esc(this.statsNumber(n))}</span>`).join(' ');
                const avg = Number(r.avgMs) > 0
                    ? this.t('config.statsFeedsAvgMs', '{n} ms').replace('{n}', this.statsNumber(Math.round(r.avgMs)))
                    : '—';
                return `<li class="config-stats-feed-health-row" data-stats-feed-health="${esc(r.bookmarkKey)}|${esc(r.feedUrl)}">
                    ${this.statsFeedsDot(r.state)}
                    <span class="config-stats-feed-name" title="${esc(r.title || r.feedUrl)}">${esc(r.name)}</span>
                    <span class="config-stats-feed-codes">${codes || esc(this.t('config.statsFeedsNoErrors', 'No errors'))}</span>
                    <span class="config-stats-feed-ms" title="${esc(this.t('config.statsFeedsAvgMsTitle', 'Average answer time'))}">${esc(avg)}</span>
                </li>`;
            }).join('');
            const sent = this.t('config.statsFeedsSent', '{push} push messages, {hooks} to webhooks and {targets} to the alert channel.')
                .replace('{push}', this.statsNumber(h.push || 0))
                .replace('{hooks}', this.statsNumber(h.webhooks || 0))
                .replace('{targets}', this.statsNumber(h.targets || 0));
            return this.statsPanel({
                title: this.t('config.statsFeedsHealthTitle', 'Health this week'),
                info: this.t('config.statsFeedsHealthInfo', 'Why checks failed over the last 7 days, and how long a feed took to answer on average.'),
                id: 'config-stats-feeds-health',
                body: `${rows.length ? `<ul class="config-stats-feed-health">${list}</ul>` : `<p class="config-panel-empty">${esc(this.t('config.statsFeedsNone', 'No feeds are watched right now.'))}</p>`}
                    <p class="config-panel-note" data-stats-feeds-sent>${esc(sent)}</p>`,
            });
        },

        renderStatsFeedsList(d) {
            const esc = (v) => this.dash.escapeHtml(v);
            const sort = ['items', 'read', 'last'].includes(this.statsFeedsSort) ? this.statsFeedsSort : 'items';
            const feeds = [...(d.feeds || [])];
            const by = {
                items: (a, b) => b.published - a.published || String(a.name).localeCompare(String(b.name)),
                read: (a, b) => b.readPct - a.readPct || b.published - a.published,
                last: (a, b) => (Number(b.lastItemAt) || 0) - (Number(a.lastItemAt) || 0),
            };
            feeds.sort(by[sort]);
            const top = Math.max(1, ...feeds.map((f) => Number(f.published) || 0));
            const chips = [
                ['items', this.t('config.statsFeedsSortItems', 'Items')],
                ['read', this.t('config.statsFeedsSortRead', 'Read %')],
                ['last', this.t('config.statsFeedsSortLast', 'Last item')],
            ].map(([key, text]) => `<button type="button" class="config-choice${sort === key ? ' is-active' : ''}" data-stats-feeds-sort="${key}" aria-pressed="${sort === key}">${esc(text)}</button>`).join('');
            const right = `<div class="config-choices config-choices--compact" role="group" aria-label="${esc(this.t('config.statsFeedsSortGroup', 'Sort by'))}">${chips}</div>`;
            const rows = feeds.map((f) => {
                const pct = Math.round(((Number(f.published) || 0) / top) * 100);
                const spoken = this.t('config.statsFeedsRowAria', '{name}: {n} items, {pct}% read, last item {ago}')
                    .replace('{name}', f.name).replace('{n}', this.statsNumber(f.published || 0))
                    .replace('{pct}', String(f.readPct || 0)).replace('{ago}', this.statsFeedsAgo(f.lastItemAt));
                return `<li>
                    <button type="button" class="config-stats-feed-row" data-stats-feed-open="${esc((f.bookmarkUrl && this.dash.feedWatch?.key?.(f.bookmarkUrl)) || f.bookmarkKey)}" data-stats-feed-url="${esc(f.feedUrl)}" aria-label="${esc(spoken)}">
                        ${this.statsFeedsDot(f.state)}
                        <span class="config-stats-feed-name" title="${esc(f.title || f.feedUrl)}">${esc(f.name)}</span>
                        <span class="config-bar config-bar--slim${f.published ? '' : ' config-bar--empty'}" aria-hidden="true"><span class="config-bar-fill" style="width:${pct}%"></span></span>
                        <span class="config-stats-feed-num">${esc(this.statsNumber(f.published || 0))}</span>
                        <span class="config-stats-feed-num">${f.published ? `${esc(String(f.readPct || 0))}%` : '—'}</span>
                        <span class="config-stats-feed-ago">${esc(this.statsFeedsAgo(f.lastItemAt))}</span>
                    </button>
                </li>`;
            }).join('');
            return this.statsPanel({
                title: this.t('config.statsFeedsListTitle', 'Per feed'),
                info: this.t('config.statsFeedsListInfo', 'Items and read share over the period chosen above. A row opens that feed in Config → Watch feeds.'),
                right,
                id: 'config-stats-feeds-list',
                body: feeds.length
                    ? `<div class="config-stats-feed-head" aria-hidden="true"><span></span><span>${esc(this.t('config.statsFeedsColFeed', 'Feed'))}</span><span></span><span>${esc(this.t('config.statsFeedsSortItems', 'Items'))}</span><span>${esc(this.t('config.statsFeedsSortRead', 'Read %'))}</span><span>${esc(this.t('config.statsFeedsSortLast', 'Last item'))}</span></div>
                        <ul class="config-stats-feed-list">${rows}</ul>`
                    : `<p class="config-panel-empty">${esc(this.t('config.statsFeedsNone', 'No feeds are watched right now.'))}</p>`,
            });
        },

        /**
         * "Most items between 08:00 and 11:00, mostly on weekdays": the
         * three-hour window that holds the most, and whether weekdays or the
         * weekend carry more than their share.
         */
        statsFeedsHourSummary(matrix) {
            const byHour = Array.from({ length: 24 }, (_, hr) => matrix.reduce((sum, row) => sum + (Number(row[hr]) || 0), 0));
            let best = 0;
            let bestSum = -1;
            for (let hr = 0; hr < 24; hr += 1) {
                const sum = byHour[hr] + byHour[(hr + 1) % 24] + byHour[(hr + 2) % 24];
                if (sum > bestSum) { bestSum = sum; best = hr; }
            }
            const pad = (n) => `${String(n % 24).padStart(2, '0')}:00`;
            const total = byHour.reduce((a, b) => a + b, 0);
            const weekday = matrix.slice(0, 5).flat().reduce((a, b) => a + (Number(b) || 0), 0);
            // Five of seven days are weekdays: well over that share is "mostly".
            let text = this.t('config.statsFeedsHoursMost', 'Most items between {from} and {to}.');
            if (total && weekday / total > 0.85) {
                text = this.t('config.statsFeedsHoursMostWeekdays', 'Most items between {from} and {to}, mostly on weekdays.');
            } else if (total && weekday / total < 0.5) {
                text = this.t('config.statsFeedsHoursMostWeekend', 'Most items between {from} and {to}, mostly at the weekend.');
            }
            return text.replace('{from}', pad(best)).replace('{to}', pad(best + 3));
        },

        renderStatsFeedsHours(d) {
            const esc = (v) => this.dash.escapeHtml(v);
            const hours = d.hours || {};
            const feeds = d.feeds || [];
            const chosen = hours.feed || '';
            const name = hours.feedLabel || '';
            const options = feeds.map((f) => {
                const id = `${f.bookmarkKey}|${f.feedUrl}`;
                return `<option value="${esc(id)}"${id === chosen ? ' selected' : ''}>${esc(f.name)}${f.title && f.title !== f.name ? ` · ${esc(f.title)}` : ''}</option>`;
            }).join('');
            const right = feeds.length > 1
                ? `<select class="config-select config-stats-feed-pick" data-stats-feeds-hour aria-label="${esc(this.t('config.statsFeedsHoursPick', 'Feed'))}">${options}</select>`
                : '';
            const title = this.t('config.statsFeedsHoursTitle', 'When {feed} publishes').replace('{feed}', name || this.t('config.statsFeedsHoursAFeed', 'a feed'));
            const matrix = Array.isArray(hours.matrix) && hours.matrix.length === 7 ? hours.matrix : Array.from({ length: 7 }, () => Array(24).fill(0));
            const total = Number(hours.total) || 0;
            const MIN = 20;
            const weekday = new Intl.DateTimeFormat(this.dash.settings?.language || undefined, { weekday: 'short' });
            // 28 September 2026 is a Monday; the grid is Monday first, as the server counts.
            const days = [0, 1, 2, 3, 4, 5, 6].map((i) => weekday.format(new Date(2026, 8, 28 + i)));
            const max = Math.max(1, ...matrix.flat().map(Number));
            const head = `<span></span>${Array.from({ length: 24 }, (_, hr) => `<span class="config-stats-heat-hour">${hr % 6 === 0 ? hr : ''}</span>`).join('')}`;
            const rows = matrix.map((row, i) => `<span class="config-stats-heat-day">${esc(days[i])}</span>${row.map((v, hr) =>
                `<span class="config-stats-heat-cell${v ? '' : ' is-empty'}" style="--heat:${(Number(v) / max).toFixed(2)}" title="${esc(days[i])} ${hr}:00 · ${Number(v) || 0}"></span>`).join('')}`).join('');
            const summary = total >= MIN ? this.statsFeedsHourSummary(matrix) : '';
            const spoken = summary || this.t('config.statsFeedsHoursCount', '{n} items by weekday and hour.').replace('{n}', this.statsNumber(total));
            const srList = matrix.map((row, i) => `<li>${esc(days[i])}: ${row.map((v, hr) => (Number(v) ? `${hr}:00 ${Number(v)}` : '')).filter(Boolean).join(', ') || '0'}</li>`).join('');
            return this.statsPanel({
                title,
                info: this.t('config.statsFeedsHoursInfo', 'Items by the weekday and hour they were published, in your own time zone, since counting began.'),
                right,
                id: 'config-stats-feeds-hours',
                cls: 'config-stats-heat-panel',
                body: total
                    ? `<div class="config-stats-heat" role="img" aria-label="${esc(spoken)}" data-stats-feeds-heat="${esc(chosen)}">${head}${rows}</div>
                        <ul class="config-sr-only">${srList}</ul>
                        ${summary ? `<p class="config-panel-note" data-stats-feeds-hours-summary>${esc(summary)}</p>` : ''}`
                    : `<p class="config-panel-empty" data-stats-feeds-heat="${esc(chosen)}">${esc(this.t('config.statsFeedsHoursEmpty', 'No dated items counted for this feed yet.'))}</p>`,
            });
        },

        /** The switches of the Watch feeds tab; bound from bindStats. */
        bindStatsFeeds(container) {
            // The figures on screen stay until the new ones arrive.
            const reload = () => { void this.loadStatsFeeds(); };
            container.querySelectorAll('[data-stats-feeds-range]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const next = Number(btn.getAttribute('data-stats-feeds-range'));
                    if (![7, 14, 30, 90].includes(next) || next === this.statsFeedsRange) return;
                    this.statsFeedsRange = next;
                    try { localStorage.setItem(DashboardConfig.STATS_FEEDS_RANGE_KEY, String(next)); } catch { /* per session then */ }
                    reload();
                });
            });
            container.querySelectorAll('[data-stats-feeds-series]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const next = btn.getAttribute('data-stats-feeds-series') === 'read' ? 'read' : 'published';
                    if (next === (this.statsFeedsSeries || 'published')) return;
                    this.statsFeedsSeries = next;
                    try { localStorage.setItem(DashboardConfig.STATS_FEEDS_SERIES_KEY, next); } catch { /* per session then */ }
                    this.repaintStatsBody();
                });
            });
            container.querySelectorAll('[data-stats-feeds-sort]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this.statsFeedsSort = btn.getAttribute('data-stats-feeds-sort');
                    this.repaintStatsBody();
                });
            });
            container.querySelector('[data-stats-feeds-hour]')?.addEventListener('change', (e) => {
                this.statsFeedsHour = e.target.value || '';
                reload();
            });
            // A row opens that feed in Config → Watch feeds, its detail unfolded.
            container.querySelectorAll('[data-stats-feed-open]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const key = btn.getAttribute('data-stats-feed-open') || '';
                    const url = btn.getAttribute('data-stats-feed-url') || '';
                    const id = `${encodeURIComponent(key)}|${encodeURIComponent(url)}`;
                    this._fw = this._fw || { open: '', cursor: '', ticked: new Set() };
                    this._fw.open = id;
                    this._fw.cursor = id;
                    // The row is in the list, whichever tab was left open.
                    this.feedWatchTab = 'feeds';
                    this.selectSection('feed-watch');
                    setTimeout(() => {
                        const row = document.querySelector(`[data-fw-row="${CSS.escape(id)}"]`);
                        row?.scrollIntoView({ block: 'center' });
                        row?.focus?.({ preventScroll: true });
                    }, 120);
                });
            });
        },

    /**
     * Per-bar readout on the activity chart.
     *
     * On a bar chart the mark is the hit target — no crosshair — so each bar
     * carries its own tooltip on hover *and* on focus, because a value that
     * only exists under a pointer is not reachable by keyboard. The screen
     * reader gets the same numbers from the bar's aria-label and the sr-only
     * table, so this layer enhances rather than gates.
     *
     * Values are written with textContent: the labels are dates we format, but
     * the rule holds regardless — never build tooltip DOM by string concat.
     */
    bindActivityChartTooltip(container) {
        // Every chart on the page, not just the first: the Inbox tab has its own
        // trend chart, and binding only container.querySelector('.config-chart')
        // would leave whichever came second inert.
        container.querySelectorAll('.config-chart').forEach((chart) => {
            this.bindOneChartTooltip(chart);
        });
    },

    bindOneChartTooltip(chart) {
        const tip = chart?.querySelector('.config-chart-tip');
        if (!chart || !tip) return;

        const openLabel = this.t('config.statsActivityUsedLabel', 'bookmarks last used');
        const hide = () => {
            tip.hidden = true;
            chart.querySelectorAll('.config-chart-bar.is-active')
                .forEach((el) => el.classList.remove('is-active'));
        };

        const show = (bar) => {
            const value = bar.getAttribute('data-bar-value') || '0';
            const value2 = bar.getAttribute('data-bar-value2');
            const date = bar.getAttribute('data-bar-date') || '';
            tip.replaceChildren();
            // Value leads, label follows: the reader already knows which bar
            // they are pointing at and wants the number.
            // Each chart names its own series on the bar; the defaults are
            // what the two charts said before they carried a label.
            const label1 = bar.getAttribute('data-bar-label') || openLabel;
            if (value2 === null) {
                const strong = document.createElement('strong');
                strong.textContent = `${value} ${label1}`;
                tip.append(strong);
            } else {
                // Two series: both are listed, each keyed by its own colour, so
                // the pointer never has to land on the right one of the pair.
                const rows = [
                    [value, bar.getAttribute('data-bar-label') || this.t('config.statsInboxTrendAdded', 'Added'), 'a'],
                    [value2, bar.getAttribute('data-bar-label2') || this.t('config.statsInboxTrendTriaged', 'Dealt with'), 'b'],
                ];
                rows.forEach(([n, label, key]) => {
                    const row = document.createElement('strong');
                    row.className = 'config-chart-tip-row';
                    const swatch = document.createElement('span');
                    swatch.className = `config-chart-swatch config-chart-swatch--${key}`;
                    const text = document.createElement('span');
                    text.textContent = `${n} ${label}`;
                    row.append(swatch, text);
                    tip.append(row);
                });
            }
            const when = document.createElement('span');
            when.textContent = date;
            tip.append(when);
            tip.hidden = false;

            chart.querySelectorAll('.config-chart-bar.is-active')
                .forEach((el) => el.classList.remove('is-active'));
            bar.classList.add('is-active');

            // Follow the bar horizontally, clamped so the box cannot hang off
            // either end of the panel.
            const barBox = bar.getBoundingClientRect();
            const chartBox = chart.getBoundingClientRect();
            const centre = barBox.left + barBox.width / 2 - chartBox.left;
            const half = tip.offsetWidth / 2;
            const clamped = Math.max(half, Math.min(centre, chartBox.width - half));
            tip.style.left = `${clamped}px`;
        };

        chart.querySelectorAll('.config-chart-bar').forEach((bar) => {
            bar.addEventListener('pointerenter', () => show(bar));
            bar.addEventListener('pointerleave', hide);
            bar.addEventListener('focus', () => show(bar));
            bar.addEventListener('blur', hide);
        });
        // The <g> elements do not tile the plot — the SVG has padding around
        // them — so leaving a bar sideways lands on the svg, not on another bar.
        // Both leave paths are needed: the bar's own, and the chart's for when
        // the pointer exits the panel altogether.
        chart.addEventListener('pointerleave', hide);
    },

    bindStats(container) {
        this.bindSubTabStrip(container, 'data-stats-tab', (tab) => {
            {
                if (tab === this.statsTab) return;
                this.statsTab = tab;
                this.restoreConfigHash();
                // Fetched on first open rather than with the section: each
                // tab's endpoint is of no use to the other tabs.
                this.loadStatsTabData(tab);
                // Only the body changes; repainting the tab strip too would
                // rebuild the buttons under the pointer that just clicked one.
                this.repaintStatsBody();
                this.syncSubTabStrip('data-stats-tab', this.statsTab);
            }
        });
        container.querySelectorAll('[data-stats-range]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const next = Number(btn.getAttribute('data-stats-range'));
                if (!next || next === this.statsRange) return;
                this.statsRange = next;
                this.saveStatsRange(next);
                this.repaintStatsBody();
            });
        });
        this.bindActivityChartTooltip(container);
        void this.mountStatsHealthLines?.(container);
        void this.mountStatsColumns?.(container);
        container.querySelectorAll('[data-stats-action]').forEach((btn) => {
            // Guarded like the panel links below, and for a sharper reason:
            // export is not idempotent, so a second listener meant a second
            // file in the user's downloads for one click.
            if (btn.dataset.statsActionBound === '1') return;
            btn.dataset.statsActionBound = '1';
            btn.addEventListener('click', () => {
                const action = btn.getAttribute('data-stats-action');
                if (action === 'export') void this.exportStatsCSV();
                // Recomputed from what is in memory, so this is a repaint
                // rather than a fetch — except for the two tabs whose figures
                // come from the server, which are dropped so they are asked for
                // again.
                if (action === 'refresh') {
                    this._statsTrend = undefined;
                    this._statsHealth = undefined;
                    this._statsInboxItems = undefined;
                    this._statsInboxAgg = undefined;
                    this._statsFinders = undefined;
                    this._statsUsage = undefined;
                    this._statsLibrary = undefined;
                    this._statsServer = undefined;
                    this._statsNotify = undefined;
                    this._statsFeeds = undefined;
                    // Refresh means "work them out again", so the memo goes too
                    // — otherwise the button would only re-fetch the two
                    // server-side tabs and hand back the same cached arithmetic
                    // for the other three.
                    this.invalidateStatsCache();
                    this.loadStatsTabData(this.statsTab);
                    this.repaintStatsBody();
                }
                // Duplicates are the actionable half of this panel, and health
                // is where they can actually be merged.
                if (action === 'open-health') this.openViewFromTile('health', 'duplicate');
                // The whole tab, not only its duplicates: broken links and
                // monitors down were listed here with no way through to the
                // view that repairs them.
                if (action === 'open-health-view') this.openViewFromTile('health');
                if (action === 'add-bookmark') this.openAddBookmarkModal();
                // The summary's own way through: the shortcut panel it names
                // lives on Activity, a tab away from where the line is read.
                if (action === 'shortcuts') {
                    this.statsTab = 'usage';
                    this.restoreConfigHash();
                    this.render();
                    setTimeout(() => document.getElementById('config-stats-shortcuts')
                        ?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
                }
            });
        });
        // Cleanup candidates hand off to the bookmarks list, which is where the
        // rows can actually be tagged or deleted.
        container.querySelectorAll('[data-cleanup-goto]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const key = btn.getAttribute('data-cleanup-goto');
                if (!key || !DashboardConfig.CLEANUP_FILTERS[key]) return;
                this.bmCleanupFilter = key;
                this.bmTagFilter = [];
                // A stale search or category from an earlier visit would narrow
                this.bmQuery = '';
                this.bmPageFilter = '';
                this.bmCategoryFilter = '';
                this.bmSelected.clear();
                this.resetBookmarkVisibleLimit();
                this._bmDuplicateUrls = null;
                void this.openLibraryView();
            });
        });
        // A statistics row that names something the bookmark list can filter by
        // hands off to it, the way the cleanup panel already does. Same reset of
        // the other filters, so what lands is the row you clicked and not that
        // row narrowed by whatever an earlier visit left behind.
        container.querySelectorAll('[data-stats-goto]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const raw = btn.getAttribute('data-stats-goto') || '';
                const split = raw.indexOf(':');
                const kind = split < 0 ? '' : raw.slice(0, split);
                const value = split < 0 ? '' : raw.slice(split + 1);
                if (!kind || !value) return;

                this.bmCleanupFilter = '';
                this.bmQuery = '';
                this.bmPageFilter = '';
                this.bmCategoryFilter = '';
                this.bmTagFilter = kind === 'tag' ? [String(value).toLowerCase()] : [];
                // A bookmark names a row rather than a tag, so it arrives as the
                // list's own search — the filter that reproduces "this row, in
                // the list where I can act on it". A category arrives as its
                // pageId::id key, which is what bookmarks carry, not its label.
                if (kind === 'bookmark') this.bmQuery = String(value);
                if (kind === 'category') this.bmCategoryFilter = String(value);
                this.bmSelected.clear();
                this.resetBookmarkVisibleLimit();
                this._bmDuplicateUrls = null;
                this._trackAction('stats-goto', { kind });
                void this.openLibraryView();
            });
        });

        // The 🔗 beside a tab's heading, same clipboard path as Help's.
        container.querySelectorAll('[data-stats-panel-link]').forEach((btn) => {
            if (btn.dataset.statsLinkBound === '1') return;
            btn.dataset.statsLinkBound = '1';
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-stats-panel-link') || this.statsTab;
                const url = `${window.location.origin}${window.location.pathname}#config/stats/${tab}`;
                void navigator.clipboard?.writeText(url)
                    .then(() => this.notify(this.t('config.helpLinkCopied', 'Link copied'), 'success'))
                    .catch(() => this.notify(this.t('config.copyFailed', 'Could not copy'), 'error'));
            });
        });

        const scopeSelect = container.querySelector('[data-stats-scope]');
        // Outside the body, so it outlives every repaint: without the guard each
        // repaint added a listener, each of which repainted, and the fourth
        // change of page drew the tab 189 times.
        if (scopeSelect && scopeSelect.dataset.statsScopeBound !== '1') {
            scopeSelect.dataset.statsScopeBound = '1';
            scopeSelect.addEventListener('change', () => {
                this.statsPageFilter = scopeSelect.value || '';
                this.repaintStatsBody();
            });
        }
        // A panel's way to another tab. Its own attribute: it shared
        // data-stats-goto with the bookmark rows, so clicking the tag "dev"
        // also set the open tab to "tag:dev".
        container.querySelectorAll('[data-stats-tab-goto]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-stats-tab-goto');
                if (!DashboardConfig.STATS_TABS.includes(tab) || tab === this.statsTab) return;
                this.statsTab = tab;
                this.restoreConfigHash();
                this.loadStatsTabData(tab);
                this.repaintStatsBody();
                this.syncSubTabStrip('data-stats-tab', this.statsTab);
            });
        });
        // "containers:updates" opens that section on that tab.
        container.querySelectorAll('[data-stats-section-goto]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const [section, tab] = String(btn.getAttribute('data-stats-section-goto') || '').split(':');
                const state = DashboardConfig.SUB_TAB_STATE[section];
                if (tab && state && DashboardConfig.SUB_TABS[section]?.includes(tab)) this[state] = tab;
                this.selectSection(section);
            });
        });
        container.querySelectorAll('[data-stats-opens-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.getAttribute('data-stats-opens-mode');
                if (mode !== 'opens' && mode !== 'lastUsed') return;
                this.statsOpensMode = mode;
                try { localStorage.setItem(DashboardConfig.STATS_OPENS_MODE_KEY, mode); } catch { /* per session then */ }
                this.repaintStatsBody();
            });
        });
        this.bindStatsFeeds?.(container);
        container.querySelectorAll('[data-stats-inbox-range]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const next = Number(btn.getAttribute('data-stats-inbox-range'));
                if (![7, 30, 90].includes(next) || next === this.statsInboxRange) return;
                this.statsInboxRange = next;
                try { localStorage.setItem(DashboardConfig.STATS_INBOX_RANGE_KEY, String(next)); } catch { /* per session then */ }
                this.repaintStatsBody();
            });
        });
        this.bindFormKeyboard(container);
    },

    buildAndDownloadStatsCSV() {
        const s = this.computeStats();
        const a = s.activity;
        const scopePage = this.statsScopePage();
        const rows = [
            ['metric', 'value'],
            // Named first: a file of counts with no scope in it is a file that
            // will be misread the week after it was exported.
            ['scope', scopePage ? (scopePage.name || `#${scopePage.id}`) : 'all pages'],
            ['bookmarks', s.total],
            ['pages', s.pages],
            ['categories', s.categories],
            ['distinct_tags', s.tagCount],
            ['tagged', s.tagged],
            ['with_shortcut', s.withShortcut],
            ['with_note', s.withNote],
            ['with_icon', s.withIcon],
            ['availability_checked', s.checked],
            ['monitored', s.monitored],
            ['never_opened', s.neverOpened],
            // The threshold is a setting (7–365 days), so naming the column
            // after 90 made the export claim something the panel above it did
            // not: with the setting on 30, both were the same number under two
            // different names.
            ['stale_days_threshold', this.bookmarkStaleDays()],
            ['stale_bookmarks', s.stale90],
            ['duplicate_urls', s.duplicateUrls],
            ['shortcut_conflicts', s.shortcutConflicts],
            ['cleanup_score', s.cleanup.score],
            // The activity panel's own figures, which the export omitted
            // entirely — the tab you are looking at contributed nothing to it.
            ['activity_range_days', this.statsRange || 30],
            ['activity_bucket_days', a.bucketDays],
            ['activity_bookmarks_used', a.activeCount],
            ['activity_opens_all_time', a.totalOpens],
            ['opens_total', s.concentration.totalOpens],
            ['bookmarks_ever_opened', s.concentration.usedCount],
            ['top10_share_of_opens_pct', s.concentration.share],
        ];
        s.perPage.forEach(([name, n]) => rows.push([`page:${name}`, n]));
        rows.push(['empty_pages', s.emptyPages || 0]);
        const scoped = this.statsScopedBookmarks();
        if (typeof this.statsRecency === 'function') {
            this.statsRecency(scoped).forEach(([k, n]) => rows.push([`last_opened_${k}`, n]));
            this.statsOpenCountBands(scoped).forEach(([k, n]) => rows.push([`opened_times_${k}`, n]));
            this.statsTagsPerBookmark(scoped).forEach(([k, n]) => rows.push([`tags_per_bookmark_${k}`, n]));
            this.statsAge(scoped).forEach(([k, n]) => rows.push([`saved_${k}`, n]));
            const d = this.statsDomains(scoped);
            rows.push(['unique_hosts', d.unique]);
            rows.push(['self_hosted', d.selfHosted]);
            d.hosts.forEach(([host, n]) => rows.push([`host:${host}`, n]));
        }
        s.perCategory.forEach(([name, n]) => rows.push([`category:${name}`, n]));
        // The untruncated lists: the rows are labelled `tag:` and `bookmark:`,
        // so stopping at the twenty the panel happens to show would be a
        // silently partial export dressed as a complete one.
        (s.topTagsAll || s.topTags).forEach(([tag, n]) => rows.push([`tag:${tag}`, n]));
        (s.topOpenedAll || s.topOpened).forEach(([name, n]) => rows.push([`bookmark_opens:${name}`, n]));
        s.categoryEffectiveness.forEach((c) => rows.push([`category_opens_per_bookmark:${c.label}`, c.perBookmark.toFixed(2)]));
        // The chart series itself, one row per bar, so the shape is reproducible
        // in a spreadsheet rather than only visible on screen.
        (a.dateLabels || []).forEach((d, i) => rows.push([`bookmarks_last_used:${d}`, a.buckets[i]]));

        // Inbox and Health are two of the five tabs and come from the server
        // rather than from computeStats(). The section loads both on the way in
        // now, so an export normally carries them — but a download fired before
        // those answered would otherwise be a complete-looking file with two
        // tabs silently missing. So the file says which it is: `included,0`
        // reads as "asked, and it is not in here".
        const inbox = this._statsInboxAgg;
        rows.push(['inbox_included', inbox ? 1 : 0]);
        rows.push(['health_included', this._statsHealth ? 1 : 0]);
        // Watch feeds is a third server tab. Off or empty it contributes
        // nothing, and `included,0` says so rather than leaving the file silent.
        const feeds = this._statsFeeds;
        const feedsIn = Boolean(feeds && feeds.enabled && (feeds.feeds || []).length);
        rows.push(['feeds_included', feedsIn ? 1 : 0]);
        if (feedsIn) {
            const tot = feeds.totals || {};
            rows.push(['feeds_period_days', feeds.days]);
            rows.push(['feeds_watched', tot.feeds || 0]);
            rows.push(['feeds_items_last_7_days', tot.published || 0]);
            rows.push(['feeds_read_last_7_days', tot.read || 0]);
            rows.push(['feeds_read_pct_last_7_days', tot.readPct || 0]);
            rows.push(['feeds_unread_now', tot.unreadNow || 0]);
            rows.push(['feeds_errors_last_7_days', tot.failed || 0]);
            rows.push(['feeds_push_last_7_days', feeds.health?.push || 0]);
            rows.push(['feeds_webhooks_last_7_days', feeds.health?.webhooks || 0]);
            (feeds.feeds || []).forEach((f) => {
                const label = f.title && f.title !== f.name ? `${f.name} · ${f.title}` : f.name;
                rows.push([`feed_items:${label}`, f.published]);
                rows.push([`feed_read:${label}`, f.read]);
                rows.push([`feed_unread:${label}`, f.unread]);
                rows.push([`feed_state:${label}`, f.state]);
            });
            (feeds.daily || []).forEach((d) => {
                rows.push([`feed_items_published:${d.date}`, d.published]);
                rows.push([`feed_items_read:${d.date}`, d.read]);
            });
        }
        if (inbox) {
            if (Array.isArray(this._statsInboxItems)) rows.push(['inbox_waiting', this._statsInboxItems.length]);
            rows.push(['inbox_added_lifetime', Number(inbox.totalAdded || 0)]);
            rows.push(['inbox_promoted_lifetime', Number(inbox.totalPromoted || 0)]);
            rows.push(['inbox_kept_lifetime', Number(inbox.totalKept || 0)]);
            rows.push(['inbox_deleted_lifetime', Number(inbox.totalDeleted || 0)]);
            Object.entries(inbox.bySource || {}).forEach(([k, n]) => rows.push([`inbox_added_from:${k}`, n]));
        }
        const health = this._statsHealth;
        if (health) {
            rows.push(['health_healthy', Number(health.healthy || 0)]);
            rows.push(['health_broken', Number(health.broken || 0)]);
            rows.push(['health_monitors_down', Number(health.monitorDown || 0)]);
            rows.push(['health_content_mismatch', Number(health.content || 0)]);
            rows.push(['health_unchecked', Number(health.unchecked || 0)]);
            if (health.avgScore !== null && health.avgScore !== undefined) rows.push(['health_score_avg', health.avgScore]);
            Object.entries(health.flags || {}).forEach(([flag, n]) => rows.push([`flag:${flag}`, n]));
            const incidents = health.incidents || [];
            rows.push(['outages_on_record', Math.max(Number(health.fleet?.totalIncidents) || 0, incidents.length)]);
            rows.push(['downtime_minutes', Math.round(incidents.reduce((n, i) => n + (Number(i.durationMs) || 0), 0) / 60000)]);
        }

        rows.push(...this.statsCsvExtraRows(scoped));

        const esc = (v) => {
            let str = String(v ?? '');
            // A spreadsheet runs a cell that starts like a formula, and these
            // carry names other people chose: page titles, feeds, hosts. A
            // leading quote mark makes it text. Numbers are left alone, so a
            // negative one stays a number.
            if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(str)) str = `'${str}`;
            return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
        };
        const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
        this.triggerDownload(new Blob([csv], { type: 'text/csv' }),
            `nextdash-stats-${new Date().toISOString().slice(0, 10)}.csv`);
    },

    /**
     * The rows of the parts that load on their own: how bookmarks are opened,
     * finders, widgets and the rest of the library, and the server. Each opens
     * with whether it is in the file.
     */
    statsCsvExtraRows(scoped) {
        const rows = [];
        if (typeof this.statsForgottenFavourites === 'function') {
            this.statsForgottenFavourites(scoped).forEach((r) => rows.push([`forgotten_favourite_days:${r.name}`, r.idleDays]));
            this.statsOpensPerTag(scoped).forEach((r) => rows.push([`tag_opens:${r.label}`, r.opens]));
            const stuck = this.statsStuck(scoped);
            stuck.months.forEach((m) => {
                rows.push([`saved_older_than_30_days:${m.key}`, m.added]);
                rows.push([`still_opened_after_30_days:${m.key}`, m.stuck]);
            });
            const usage = this._statsUsage;
            rows.push(['usage_included', usage ? 1 : 0]);
            if (usage) {
                const w = this.statsUsageWindow(usage, this.statsRange || 30);
                rows.push(['usage_period_days', this.statsRange || 30]);
                Object.entries(w.sources).forEach(([k, n]) => rows.push([`opened_from:${k}`, n]));
                Object.entries(w.methods).forEach(([k, n]) => rows.push([`opened_with:${k}`, n]));
                Object.entries(w.finders).forEach(([k, n]) => rows.push([`finder_uses_in_period:${k}`, n]));
            }
        }

        const finders = this._statsFinders;
        rows.push(['finders_included', Array.isArray(finders) ? 1 : 0]);
        (finders || []).forEach((f) => rows.push([`finder_uses:${f.name || f.shortcut}`, Number(f.useCount) || 0]));

        const lib = this._statsLibrary;
        rows.push(['library_included', lib ? 1 : 0]);
        if (lib) {
            // A part that could not be read is left out, as in the panel.
            const add = (key, v) => { if (v !== null && v !== undefined) rows.push([key, v]); };
            add('widgets', lib.widgets);
            (lib.widgetTypes || []).forEach(([type, n]) => add(`widgets:${type}`, n));
            add('watched_feeds', lib.feeds);
            add('import_sources', lib.sources);
            add('trash', lib.trash);
            add('automatic_backups', lib.backups);
        }

        const f = this.statsServerFigures();
        rows.push(['server_included', f ? 1 : 0]);
        if (f?.containers) {
            const c = f.containers;
            rows.push(['containers', c.list.length], ['containers_running', c.running.length],
                ['containers_unhealthy', c.unhealthy.length], ['container_updates_waiting', c.updates.length]);
            (c.usage || []).forEach((x) => rows.push([`container_memory_bytes:${x.name}`, x.mem]));
        }
        if (f?.events) {
            rows.push(['container_crashes_30_days', f.events.crashes], ['container_updates_applied_30_days', f.events.updates.length]);
            f.events.usageDays.forEach((d) => rows.push([`containers_memory_avg_bytes:${d.date}`, d.mem]));
        }
        if (f?.unraid?.status === 'ok' && f.unraid.array) {
            rows.push(['unraid_array_used_pct', Math.round(Number(f.unraid.array.usedPct) || 0)]);
            rows.push(['unraid_disks_with_a_problem', f.unraid.problemDisks.length]);
        }
        if (f?.backups) {
            rows.push(['backups_kept', f.backups.list.length], ['backups_bytes', f.backups.bytes]);
            if (f.backups.newest) rows.push(['backup_newest', new Date(f.backups.newest.at).toISOString()]);
        }
        return rows;
    },

    /** The report as a flat CSV, so it can be worked through in a spreadsheet. */
    /**
     * Every tab's figures, including the ones that are not on screen.
     *
     * Most tabs load their figures from the server when they are opened —
     * deliberately, so opening Statistics does not fetch what nobody asked to
     * see. The export waits for them here instead: the cost lands on the
     * button that wants them rather than on every visit, and the file says
     * `inbox_included,0` if a fetch failed rather than quietly dropping rows.
     */
    async exportStatsCSV() {
        await Promise.all([
            this._statsInboxAgg === undefined ? this.loadStatsInbox() : null,
            this._statsHealth === undefined ? this.loadStatsHealth() : null,
            this._statsFeeds === undefined ? this.loadStatsFeeds() : null,
            this._statsUsage === undefined ? this.loadStatsUsage() : null,
            this._statsFinders === undefined ? this.loadStatsFinders() : null,
            this._statsLibrary === undefined ? this.loadStatsLibrary() : null,
            this._statsServer === undefined ? this.loadStatsServer() : null,
        ].filter(Boolean)).catch(() => {});
        // The memo lives for one paint, and an export is not one: a bookmark
        // renamed or opened since the last paint would go out under its old
        // name or count.
        this.invalidateStatsCache();
        return this.buildAndDownloadStatsCSV();
    },

    /**
     * Statistics used to be one long scroll of seven panels, which buried
     * everything below the fold. The same panels are grouped into four tabs:
     * the headline numbers and score, what you open over time, what your
     * collection is made of, and what needs fixing.
     */
    renderStats() {
        this.invalidateStatsCache();
        // The renderers for this section live in dashboard-config-stats.js and
        // arrive with the first visit to it; the shell below is drawn either way
        // and renderStatsBody fills in once they are here.
        void this.ensureStatsRenderers();
        const esc = (v) => this.dash.escapeHtml(v);
        const tabs = DashboardConfig.STATS_TABS.map((tab) => {
            const active = tab === this.statsTab;
            return `<button type="button" class="config-subtab${active ? ' is-active' : ''}" role="tab" aria-selected="${active}" tabindex="${active ? 0 : -1}" aria-controls="config-stats-body" data-stats-tab="${esc(tab)}">${esc(this.statsTabLabel(tab))}</button>`;
        }).join('');

        const pages = this.dash.pages || [];
        // Offered only where there is a choice to make: on a single-page
        // install every figure is that page's already.
        const scope = pages.length > 1
            ? `<label class="config-stats-scope">
                    <span class="config-stats-scope-label">${esc(this.t('config.statsScopeLabel', 'Showing'))}</span>
                    <select class="config-select" data-stats-scope>
                        <option value=""${this.statsPageFilter ? '' : ' selected'}>${esc(this.t('config.statsScopeAll', 'All pages'))}</option>
                        ${pages.map((p) => `<option value="${esc(String(p.id))}"${String(p.id) === String(this.statsPageFilter) ? ' selected' : ''}>${esc(p.name || `#${p.id}`)}</option>`).join('')}
                    </select>
                </label>`
            : '';

        return `
            <p class="config-view-intro">${esc(this.t('config.statsIntroView', 'What is in your dashboard right now. These numbers update as you change things.'))}</p>
            <div class="config-stats-head">
                <div class="config-subtabs" role="tablist">${tabs}</div>
                ${typeof this.statsPanelLink === 'function' ? this.statsPanelLink(this.statsTab) : ''}
                ${scope}
                ${this.renderStatsTimestampSafe()}
            </div>
            ${this.renderSectionTabNote('stats', this.statsTab)}
            <div id="config-stats-body" role="tabpanel" tabindex="0">${this.renderStatsBodySafe()}</div>
        `;
    },

    saveStatsRange(days) {
        try {
            localStorage.setItem(DashboardConfig.STATS_RANGE_KEY, String(days));
        } catch {
            // localStorage unavailable — the range still applies for this visit
        }
    }

    });

    global.DashboardConfigStatsReady = true;
}(typeof window !== 'undefined' ? window : globalThis));
