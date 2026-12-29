/**
 * Health, inside Config → Bookmarks.
 *
 * The Health module does the work it always did -- the report, what a filter
 * means, how a score is broken down, every action on a bookmark's health --
 * loaded without its view (dash.health.load()) and asked from here. This file
 * only joins its answers to the bookmarks, by the same URL key the preview
 * cards read health facts with, and hands them to the workbench to draw.
 *
 * Loaded after the workbench, by ensureBookmarkRenderers.
 */
(function (global) {
    'use strict';
    if (typeof global.DashboardConfig !== 'function') return;

    // The garden's stages as filters, and the days each one takes
    // (growthStages, health_growth.go).
    const BM_GARDEN = ['seedling', 'young', 'grown', 'bloom'];
    const BM_GARDEN_DAYS = [0, 7, 30, 90];
    // In a row there are 36px: less air above the plant and half the pot.
    const closeUp = (svg) => svg.replace('viewBox="0 0 90 118"', 'viewBox="7 10 76 94"');

    Object.assign(global.DashboardConfig.prototype, {
        /**
         * The Health module with its report loaded, or null when Health is
         * switched off. Loaded once; later calls wait on the same fetch.
         */
        async bmHealth() {
            if (this.dash.settings?.healthViewEnabled === false) return null;
            let health;
            try {
                health = await this.dash.health?.load?.();
            } catch {
                return null;
            }
            if (!health) return null;
            if (!this._bmHealthListening) {
                // Every later report -- a re-check, a check-mode change, saved
                // expectations, the refresh key -- redraws what reads it.
                this._bmHealthListening = true;
                health.onReportLoaded?.(() => {
                    this.rebuildBmHealthJoin(health);
                    this.repaintBmHealthDependents();
                });
            }
            if (!this._bmHealthLoading) {
                // The credential names come with it: the Expectations form
                // draws its "Sign in with" select from them.
                this._bmHealthLoading = Promise.all([health.fetchReport(), health.loadHealthCredentials?.()])
                    .then(() => this.rebuildBmHealthJoin(health))
                    .catch(() => {
                        // A failed report leaves the list as it was; the next
                        // open tries again.
                        this._bmHealthLoading = null;
                    });
            }
            await this._bmHealthLoading;
            return health;
        },

        rebuildBmHealthJoin(health) {
            this._bmHealthModule = health;
            this._bmHealthReport = health.report || null;
            // Under a Health filter the rows themselves come from the report.
            this.invalidateVisibleBookmarks?.();
            // The rail's counts are cached against this: a new report is a new count.
            this._bmHealthGen = (this._bmHealthGen || 0) + 1;
            // By page and URL first: the report has one issue per row, and keyed
            // by URL alone the copy on a later page overwrote the earlier one,
            // so the panel, the keys and work-through acted on the other page's
            // copy. The URL-only map stays as the fallback for a row the report
            // names without a page.
            const byUrl = new Map();
            const byPageUrl = new Map();
            (health.report?.issues || []).forEach((issue) => {
                const key = global.HealthFacts?.keyFor?.(issue.url);
                if (!key) return;
                if (!byUrl.has(key)) byUrl.set(key, issue);
                const pageId = Number(issue.pageId ?? issue.pageID);
                const pageKey = `${pageId}\u0000${key}`;
                if (Number.isFinite(pageId) && !byPageUrl.has(pageKey)) byPageUrl.set(pageKey, issue);
            });
            this._bmHealthByUrl = byUrl;
            this._bmHealthByPageUrl = byPageUrl;
        },

        /** The report's issue for one bookmark, or null before the report lands. */
        bmHealthIssue(b) {
            const key = global.HealthFacts?.keyFor?.(b?.url);
            if (!key) return null;
            const pageId = Number(b?.pageId);
            const own = Number.isFinite(pageId) ? this._bmHealthByPageUrl?.get(`${pageId}\u0000${key}`) : null;
            return own || this._bmHealthByUrl?.get(key) || null;
        },

        /**
         * Whether a bookmark falls under one of Health's filters, with the
         * Health module's own meaning. A bookmark the report does not know
         * (the report not loaded yet, or a bookmark added since) falls under
         * none, rather than being guessed into one.
         */
        bmHealthMatches(b, key) {
            const issue = this.bmHealthIssue(b);
            const health = this._bmHealthModule;
            if (!issue || !health) return false;
            try {
                return Boolean(health.matchesFilter(issue, key));
            } catch {
                return false;
            }
        },

        /** Every Health filter one bookmark falls under, for the rail's counts. */
        bmHealthKeys(b) {
            if (!this._bmHealthModule) return [];
            return global.DashboardConfig.HEALTH_FILTERS.filter((key) => this.bmHealthMatches(b, key));
        },

        /* ── The plant of a monitored bookmark (dashboard-widget-garden.js) ─── */

        bmPlant(b) {
            return global.DashboardWidgetGarden?.plantOf?.(b?.url) || null;
        },

        /** What the Garden filters call it: its stage, or that it droops. */
        bmGardenKey(b) {
            const plant = this.bmPlant(b);
            if (!plant) return '';
            return plant.downSince > 0 ? 'drooping' : BM_GARDEN[plant.growth.stage];
        },

        bmGardenLabel(key) {
            if (key === 'drooping') return this.t('config.bmGardenDrooping', 'Drooping');
            const stage = global.DashboardWidgetGarden?.STAGES?.[BM_GARDEN.indexOf(key)];
            return stage ? this.t(stage[0], stage[1]) : key;
        },

        /** For the sort: the longest grown first, what is down after them, the rest last. */
        bmGrowthRank(b) {
            const plant = this.bmPlant(b);
            if (!plant) return -1;
            const { stage, clean } = plant.growth;
            return (plant.downSince > 0 ? 0 : 1000) + stage * 100 + clean;
        },

        /** The Garden group's rows; '' while nothing is monitored. */
        renderBmGardenEntries(entry, counts) {
            const draw = global.DashboardWidgetGarden?.drawPlant;
            const keys = [...BM_GARDEN].reverse().concat('drooping');
            if (!draw || !(this.bmGardenFilter || keys.some((key) => counts.garden.get(key)))) return '';
            return keys.map((key) => {
                const stage = key === 'drooping' ? 2 : BM_GARDEN.indexOf(key);
                return entry('garden', key, this.bmGardenLabel(key), counts.garden.get(key) || 0, this.bmGardenFilter === key,
                    `<span class="config-bm-rail-plant" aria-hidden="true">${closeUp(draw('sunflower', stage, key === 'drooping'))}</span>`);
            }).join('');
        },

        /** The small plant at the end of a row's name, or in the panel's head. */
        renderBmPlant(b, cls) {
            const garden = global.DashboardWidgetGarden;
            const plant = this.bmPlant(b);
            if (!plant) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const { down, caption, hint } = garden.describe(this.dash, plant);
            // Not a tab stop: a list of these would put one between every two
            // rows, and the Health tab it opens has its own key.
            return `<button type="button" class="${cls}${down ? ' is-down' : ''}" data-bm-plant tabindex="-1"
                title="${esc(`${caption}\n${hint}`)}" aria-label="${esc(`${caption}. ${hint}`)}">${closeUp(garden.drawPlant(garden.kindOf(b.url), plant.growth.stage, down))}</button>`;
        },

        /** The Health tab's plant, large, with what it stands for. */
        renderBmGardenCard(b) {
            const garden = global.DashboardWidgetGarden;
            const plant = this.bmPlant(b);
            if (!plant) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const { growth } = plant;
            const { down, stage, next, caption, hint } = garden.describe(this.dash, plant);
            const line = down ? hint : [
                growth.clean > 0 ? this.t('config.bmGardenClean', '{days} without an outage').replace('{days}', caption) : caption,
                next,
            ].filter(Boolean).join(' · ');
            const grown = growth.next > 0 ? BM_GARDEN_DAYS[growth.stage + 1] - growth.next : 90;
            const steps = [1, 2, 3].map((i) => {
                const from = BM_GARDEN_DAYS[i - 1];
                const share = Math.max(0, Math.min(1, (grown - from) / (BM_GARDEN_DAYS[i] - from)));
                return `<i style="flex:${BM_GARDEN_DAYS[i] - from}"><u style="width:${Math.round(share * 100)}%"></u><b>${BM_GARDEN_DAYS[i]}</b></i>`;
            }).join('');
            return `<div class="config-bm-garden${down ? ' is-down' : ''}" data-bm-garden>
                    ${garden.drawPlant(garden.kindOf(b.url), growth.stage, down)}
                    <div>
                        <strong>${esc(down ? caption : stage)}</strong>
                        <p>${esc(line)}</p>
                        <div class="config-bm-garden-steps" aria-hidden="true">${steps}</div>
                    </div>
                </div>`;
        },

        /**
         * "Also works with https": http:// bookmarks whose own check already
         * ended on https, on the same host. The same rule as
         * httpsUpgradeTarget (health_https_upgrade.go), read from the report's
         * certHost -- the host the last hop's certificate was served for. No
         * request is made to find them.
         */
        bmHttpsCandidates() {
            const issues = Array.isArray(this._bmHealthReport?.issues) ? this._bmHealthReport.issues : [];
            const strip = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
            const seen = new Set();
            return issues.filter((issue) => {
                let u;
                try { u = new URL(String(issue.url || '')); } catch { return false; }
                if (u.protocol !== 'http:' || (u.port && u.port !== '80')) return false;
                if (issue.checkUrl || issue.certPort) return false;
                const cert = strip(issue.certHost);
                if (!cert || cert !== strip(u.hostname)) return false;
                const key = `${issue.pageId}\u0000${issue.url}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
        },

        /** The rail group: a row per bookmark with Convert, and All in the head. */
        renderBmHttpsGroup(group) {
            const list = this.bmHttpsCandidates();
            if (!list.length || typeof group !== 'function') return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const SHOWN = 8;
            const rows = list.slice(0, SHOWN).map((issue, i) => `
                <div class="config-bm-https-row">
                    <span class="config-bm-https-name" title="${esc(issue.url)}">${esc(issue.name || issue.url)}</span>
                    <button type="button" class="config-bm-rail-more" data-bm-https="${i}">${esc(this.t('config.bmHttpsConvert', 'Convert'))}</button>
                </div>`).join('');
            const more = list.length > SHOWN
                ? `<p class="config-bm-https-more">${esc(this.t('config.bmShowMore', '+{n} more').replace('{n}', String(list.length - SHOWN)))}</p>`
                : '';
            const all = `<button type="button" class="config-bm-rail-more" data-bm-https="all">${esc(this.t('config.bmHttpsAll', 'All'))}</button>`;
            const title = this.t('config.bmHttpsTitle', 'Also works with https ({n})').replace('{n}', String(list.length));
            return group(title, `<div class="config-bm-https" data-bm-https-group>${rows}${more}<p class="config-bm-https-note">${esc(this.t('config.bmHttpsNote', 'The check of these http:// bookmarks already ends on https, on the same site.'))}</p></div>`, all);
        },

        /** Convert one candidate (its index) or all of them; Undo puts them back. */
        async convertBmHttps(which) {
            const list = this.bmHttpsCandidates();
            const picked = which === 'all' ? list : [list[Number(which)]].filter(Boolean);
            if (!picked.length) return;
            const send = async (items, revert) => {
                const res = await this.writeFetch('/api/bookmarks/https-upgrade', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ revert, items }),
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const body = await res.json().catch(() => ({}));
                return {
                    done: Array.isArray(body.converted) ? body.converted : [],
                    skipped: Array.isArray(body.skipped) ? body.skipped : [],
                };
            };
            // A page holds an address once: a row whose new address is there already stays.
            const takenText = (skipped) => skipped.slice(0, 3).map((s) => {
                const page = (this.dash?.pages || []).find((p) => Number(p.id) === Number(s.pageId));
                return this.t('config.bookmarkUrlTaken', '{url} is already on {page}.')
                    .replace('{url}', () => String(s.to || '')).replace('{page}', () => String(page?.name || s.pageId));
            }).join(' ');
            const refresh = async () => {
                await this.dash.data?.adoptMovedAddresses?.();
                await this.refreshBookmarksAfterWrite?.();
                try { await this._bmHealthModule?.fetchReport?.({ refresh: true }); } catch { /* the next open tries again */ }
                this.repaintWorkbenchRail?.();
            };
            let done = [];
            let skipped = [];
            try {
                ({ done, skipped } = await send(picked.map((issue) => ({ pageId: Number(issue.pageId), url: issue.url })), false));
            } catch {
                this.notify(this.t('config.bmHttpsFailed', 'Could not convert to https.'), 'error');
                return;
            }
            await refresh();
            if (!done.length && skipped.length) {
                this.notify(takenText(skipped), 'info');
                return;
            }
            if (!done.length) {
                this.notify(this.t('config.bmHttpsNone', 'Nothing was converted: the bookmarks changed in the meantime.'), 'info');
                return;
            }
            const doneText = this.t('config.bmHttpsDone', 'Converted {n} to https.').replace('{n}', String(done.length));
            this.notify([doneText, takenText(skipped)].filter(Boolean).join(' '), 'success', {
                duration: 8000,
                undoCallback: async () => {
                    try {
                        const back = await send(done.map((d) => ({ pageId: d.pageId, url: d.to })), true);
                        if (back.skipped.length) this.notify(takenText(back.skipped), 'info');
                        else this.notify(this.t('config.bmHttpsUndone', 'Back to http.'), 'success');
                    } catch {
                        this.notify(this.t('config.bmHttpsFailed', 'Could not convert to https.'), 'error');
                    }
                    await refresh();
                },
            });
        },

        /** The filter's name as the Health view gives it. */
        bmHealthFilterLabel(key) {
            const label = this._bmHealthModule?.filterLabel?.(key);
            return label || key;
        },

        /**
         * The collection's health at the top of the rail: the rows Health's
         * own summary shows (score, trend with its sparkline, broken, uptime),
         * drawn from its shellSummary() rather than recomputed here.
         */
        renderBmHealthSummary() {
            const health = this._bmHealthModule;
            if (!health?.report) return '';
            let rows = [];
            try {
                rows = health.shellSummary() || [];
            } catch {
                return '';
            }
            const esc = (v) => this.dash.escapeHtml(v);
            // Beside Health's rows, the one it has no row for: how many
            // bookmarks nothing checks at all.
            const off = (this.configBookmarkPool?.() || this.dash.allBookmarks || [])
                .filter((b) => (global.CheckMode?.of?.(b) || 'off') === 'off').length;
            if (off) rows.push({ label: this.t('config.cleanupFilterNoCheck', 'Not checked'), value: String(off), tone: 'muted' });
            const body = rows.filter((row) => row && (row.value !== '' || row.extraNode)).map((row) => `
                <div class="config-bm-health-summary-row"${row.key ? ` data-summary-key="${esc(row.key)}"` : ''}${row.tone ? ` data-tone="${esc(row.tone)}"` : ''}>
                    <span class="config-bm-health-summary-label">${esc(row.label)}</span>
                    <span class="config-bm-health-summary-value">${esc(row.value ?? '')}</span>
                    ${row.extraNode?.outerHTML || ''}
                </div>`).join('');
            // While the server has no connection its failed checks are held back
            // (health_network_guard.go): one calm line, in the tile's own rows,
            // that goes with the next normal report.
            const down = health.report.networkDown;
            const downLine = down && Number(down.since) > 0
                ? `<div class="config-bm-health-summary-row config-bm-health-netdown" data-tone="muted" role="status">
                    <span class="config-bm-health-summary-label">${esc(this.t('config.bmNetworkDown', 'No connection from this server since {time}. Checks are paused and nothing was marked broken.')
                        .replace('{time}', new Date(Number(down.since)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })))}</span>
                </div>`
                : '';
            // No aria-label: the rows already read as text (score, trend,
            // updated), which says more than a fixed label would, and
            // role="button" is enough to announce that Enter/Space act on it.
            // .lvs-summary: Health's own tile, so a theme's edges, glow and
            // (under glass) blur reach this one the same way.
            return body || downLine ? `<div class="config-bm-health-summary lvs-summary" data-bm-health-summary
                role="button" tabindex="0">${downLine}${body}</div>` : '';
        },

        /* ── The panel's Health, Monitor and Actions parts ──────────────── */

        /**
         * The Health section's body for one bookmark: every reason with its
         * "since", the score breakdown, the check mode and the expectations
         * form -- each drawn by the Health module, exactly as its own panel
         * draws them. '' when the report does not know the bookmark, and the
         * workbench keeps its plain facts.
         */
        renderBmHealthSection(b) {
            const health = this._bmHealthModule;
            const issue = this.bmHealthIssue(b);
            if (!health || !issue) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const reasons = health.reasonEntries(issue)
                .map((entry) => `<li class="health-drawer-reason">${esc(entry.label)}</li>`).join('');
            const since = health.renderBrokenSince(issue);
            return `
                <div class="config-bm-health-why">
                    ${reasons ? `<ul class="health-drawer-reasons">${reasons}</ul>` : ''}
                    ${since ? `<p class="health-drawer-since">${since}</p>` : ''}
                </div>
                <div class="health-view-score-panel">${health.renderScorePanel(issue)}</div>
                <div class="config-bm-health-check" role="radiogroup"
                     aria-label="${esc(health.t('dashboard.healthCheckModeLabel', 'Availability checking'))}">${health.renderCheckModeChoices(issue)}</div>
                <div class="health-view-expect-panel">${health.renderExpectPanel(issue)}</div>`;
        },

        /**
         * The Health tab: a summary to take in at a glance -- the score as a
         * ring, the state in words, the reasons as chips, and for a monitored
         * bookmark its heartbeat -- and the details under it as an accordion
         * whose every head already says its answer, so a closed section still
         * informs. The parts are the Health module's own, as renderBmHealthSection
         * draws them; only the arrangement is this tab's.
         */
        renderBmHealthPane(b) {
            const health = this._bmHealthModule;
            const issue = this.bmHealthIssue(b);
            if (!health || !issue) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const t = (key, fallback) => this.t(`config.${key}`, fallback);
            const now = Date.now();
            const mode = global.CheckMode?.of?.(b) || 'off';
            const score = Number(issue.score);
            const tone = score >= 90 ? 'good' : score >= 70 ? 'warn' : 'bad';
            const entries = health.reasonEntries(issue) || [];
            const problems = entries.filter((e) => Number(e.penalty) > 0);
            // A failure told to stop being reported reads as Ignored, not as down: the
            // monitor's own numbers still say it is, so those are not what to go by.
            const errorIgnored = health.ignoredFlagsOf(issue).some((e) => e.flag === 'broken' || e.flag === 'content');
            const down = Number(issue.monitorStats?.downSince) > 0 && !errorIgnored;
            const broken = issue.status === 'broken';
            const since = Number(issue.brokenSince) > 0 ? ` · ${health.formatDuration(now - Number(issue.brokenSince))}` : '';
            const state = broken ? { cls: 'bad', label: `${t('bmHealthStateBroken', 'Broken')}${since}` }
                : down ? { cls: 'bad', label: t('bmHealthStateDown', 'Monitor down') }
                    : errorIgnored ? { cls: 'off', label: t('bmHealthStateIgnored', 'Ignored') }
                    : mode === 'off' ? { cls: 'off', label: t('cleanupFilterNoCheck', 'Not checked') }
                        : problems.length ? { cls: 'warn', label: t('bmHealthStateLook', 'Needs a look') }
                            : { cls: 'good', label: t('bmHealthStateHealthy', 'Healthy') };
            const circ = 2 * Math.PI * 26;
            const dash = Math.max(0, Math.min(100, score || 0)) / 100 * circ;
            const ring = `<svg class="config-bm-health-ring" data-tone="${tone}" viewBox="0 0 64 64" role="img"
                    aria-label="${esc(t('bmHealthScoreAria', 'Score {n} of 100').replace('{n}', String(score)))}">
                    <circle cx="32" cy="32" r="26" class="is-track"></circle>
                    <circle cx="32" cy="32" r="26" class="is-value" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 32 32)"></circle>
                    <text x="32" y="37" text-anchor="middle">${esc(String(score))}</text>
                </svg>`;
            const chips = entries.map((e) => {
                const pen = Number(e.penalty) > 0;
                return `<span class="config-bm-health-chip${pen ? ' is-bad' : ''}">${esc(e.label)}${pen ? ` −${esc(String(e.penalty))}` : ''}</span>`;
            }).join('');
            const modeLabel = global.CheckMode?.meta?.(mode)?.label || mode;
            const interval = mode === 'monitor' ? ` · ${global.CheckMode?.intervalLabel?.(global.CheckMode?.intervalOf?.(b)) || ''}` : '';
            const checked = Number(issue.lastChecked) > 0
                ? t('bmHealthChecked', 'Checked {d} ago').replace('{d}', health.formatDuration(now - Number(issue.lastChecked)))
                : '';
            const line = mode === 'off'
                ? `${esc(t('bmHealthNothingChecks', 'Nothing checks this bookmark.'))}
                    <button type="button" class="config-bm-rail-more" data-bm-health-enable>${esc(t('bmHealthTurnOn', 'Turn on checking'))}</button>`
                : esc([checked, `${modeLabel}${interval}`].filter(Boolean).join(' · '));
            const strip = issue.monitor ? `<div class="config-bm-health-strip">${health.renderMonitorStrip(issue)}</div>` : '';

            const item = (name, label, answer, body) => `<details class="config-bm-acc" data-bm-acc="${name}"${this.bmHealthAccOpen(name, problems.length > 0 || broken || down) ? ' open' : ''}>
                    <summary><span>${esc(label)}</span><span class="config-bm-acc-answer">${esc(answer)}</span></summary>
                    <div class="lvs-drawer-section-body">${body}</div>
                </details>`;
            const reasons = entries.map((e) => `<li class="health-drawer-reason">${esc(e.label)}</li>`).join('');
            const sinceLine = health.renderBrokenSince(issue);
            const monitored = issue.monitor;
            const uptime = issue.monitorStats?.uptime24h?.ratio;
            const expectSet = String(issue.checkUrl || issue.expectText || '').trim();
            /*
             * What this bookmark has been told not to report, with the way back.
             *
             * Next to the state, because an ignored bookmark reads Healthy there
             * and that is only half the truth: nothing is wrong *or* nothing is
             * being said. Each ignore gets its own line and its own button, so one
             * can be taken back without the other.
             */
            // What the report hides, plus every other ignore the bookmark carries: one
            // set on a failure that has since changed kind is still in force, and
            // would otherwise be invisible here with no way to take it back.
            const shownIgnores = new Map(health.ignoredFlagsOf(issue).map((entry) => [entry.flag, entry]));
            (Array.isArray(b?.healthIgnored) ? b.healthIgnored : []).forEach((entry) => {
                if (entry?.flag && !shownIgnores.has(entry.flag) && (!entry.until || entry.until > now)) {
                    shownIgnores.set(entry.flag, entry);
                }
            });
            const ignoredLines = [...shownIgnores.values()].map((entry) => {
                const label = health.flagLabel(entry.flag);
                const until = Number(entry.until) > 0
                    ? t('bmHealthIgnoredUntil', 'until {d}').replace('{d}', new Date(Number(entry.until)).toLocaleDateString())
                    : t('bmHealthIgnoredForGood', 'for good');
                return `<span class="config-bm-health-ignored">
                        <span>🔕 ${esc(t('bmHealthIgnoring', 'Ignoring “{flag}”').replace('{flag}', label))} · ${esc(until)}</span>
                        <button type="button" class="config-bm-rail-more" data-bm-unignore="${esc(entry.flag)}">${esc(t('bmHealthReportAgain', 'Report again'))}</button>
                    </span>`;
            }).join('');
            return `
                ${this.renderBmGardenCard(b)}
                <div class="config-bm-health-viz">
                    ${ring}
                    <div class="config-bm-health-facts">
                        <span class="config-bm-health-state is-${state.cls}">${esc(state.label)}</span>
                        ${chips ? `<span class="config-bm-health-chips">${chips}</span>` : ''}
                        ${ignoredLines}
                        <span class="config-bm-health-line">${line}</span>
                        <button type="button" class="config-btn config-btn--small bm-health-large-open" data-bm-panel-action="health-large"
                            title="${esc(t('bmLargeOpenTitle', 'Every chart of this bookmark, in large (l)'))}">${esc(t('bmLargeOpen', 'Open charts'))} ⤢</button>
                    </div>
                    ${strip}
                </div>
                <div class="config-bm-acc-list">
                    ${item('why', t('bmHealthWhy', 'Why'), problems.length
                        ? t('bmHealthProblems', '{n} to look at').replace('{n}', String(problems.length))
                        : t('bmHealthNothingWrong', 'nothing wrong'), `
                        ${reasons ? `<ul class="health-drawer-reasons">${reasons}</ul>` : `<p class="config-bm-panel-muted">${esc(t('bmHealthNothingWrong', 'nothing wrong'))}</p>`}
                        ${sinceLine ? `<p class="health-drawer-since">${sinceLine}</p>` : ''}`)}
                    ${item('score', t('bmHealthScoreBreakdown', 'Score breakdown'), String(score),
                        `<div class="health-view-score-panel">${health.renderScorePanel(issue)}</div>`)}
                    ${item('checking', t('bmFieldChecking', 'Checking'), `${modeLabel}${interval}`,
                        `<div class="config-bm-health-check" role="radiogroup" aria-label="${esc(health.t('dashboard.healthCheckModeLabel', 'Availability checking'))}">${health.renderCheckModeChoices(issue)}</div>`)}
                    ${monitored ? `<div data-bm-section="monitor">${item('monitor', t('bmSectionMonitor', 'Monitor & history'),
                        uptime != null ? t('bmHealthUptime24h', '{p}% last 24 h').replace('{p}', String(Math.round(uptime * 1000) / 10)) : '',
                        health.hasMonitorStats(issue) ? health.buildMonitorStatsHtml(issue) : '')}</div>` : ''}
                    ${monitored ? item('badge', t('bmBadge', 'Uptime badge'),
                        this.dash.settings?.uptimeBadges === true ? `${this.bmBadgeDays()} ${t('bmBadgeDaysUnit', 'days')}` : t('bmBadgeOff', 'off'),
                        this.renderBmBadgeBody(b)) : ''}
                    ${item('expectations', t('bmHealthExpectations', 'Expectations'), expectSet ? t('bmHealthExpectSet', 'set') : t('bmHealthExpectNone', 'none'),
                        `<div class="health-view-expect-panel">${health.renderExpectPanel(issue)}</div>`)}
                </div>
                ${this.renderBmNetHealthLine?.(b) || ''}`;
        },

        /** The window the badge reports, in days: 7 or 30, remembered while the page is open. */
        bmBadgeDays() {
            return this._bmBadgeDays === 7 ? 7 : 30;
        },

        /** The address a README embeds: this server, this bookmark, the chosen window. */
        bmBadgeUrl(b, days) {
            return `${global.location.origin}/badge/uptime.svg?url=${encodeURIComponent(b.url)}&days=${days}`;
        },

        /** What goes on the clipboard for one of the two formats. */
        bmBadgeSnippet(b, days, format) {
            const url = this.bmBadgeUrl(b, days);
            return format === 'html' ? `<img src="${url}" alt="Uptime">` : `![Uptime](${url})`;
        },

        /**
         * The Uptime badge section: a preview and two copy buttons while the
         * server's switch is on, and the way to the switch while it is off.
         * Only monitored bookmarks get one -- the route answers "no data" for
         * everything else, and a section that offers an empty image is a trap.
         */
        renderBmBadgeBody(b) {
            const esc = (v) => this.dash.escapeHtml(v);
            const t = (key, fallback) => this.t(`config.${key}`, fallback);
            if (this.dash.settings?.uptimeBadges !== true) {
                return `<p class="config-bm-panel-muted">${esc(t('bmBadgeOffNote',
                    'Badges are switched off. Anyone who knows a monitored address can read its badge, so the switch is yours.'))}</p>
                    <button type="button" class="config-btn config-btn--small" data-bm-badge-settings>${esc(t('bmBadgeOpenSettings', 'Open the switch'))}</button>`;
            }
            const days = this.bmBadgeDays();
            const choice = (n) => `<button type="button" class="config-btn config-btn--small${n === days ? ' is-active' : ''}"
                    data-bm-badge-days="${n}" aria-pressed="${n === days}">${esc(t('bmBadgeDaysChoice', '{n} days').replace('{n}', String(n)))}</button>`;
            return `<div class="config-bm-badge">
                    <div class="config-bm-badge-preview"><img src="${esc(this.bmBadgeUrl(b, days))}" alt="${esc(t('bmBadgePreviewAlt', 'Uptime badge preview'))}" data-bm-badge-img></div>
                    <div class="config-bm-badge-days" role="group" aria-label="${esc(t('bmBadgeWindow', 'Period'))}">${choice(7)}${choice(30)}</div>
                    <div class="config-bm-badge-copy">
                        <button type="button" class="config-btn config-btn--small" data-bm-badge-copy="markdown">${esc(t('bmBadgeCopyMarkdown', 'Copy Markdown'))}</button>
                        <button type="button" class="config-btn config-btn--small" data-bm-badge-copy="html">${esc(t('bmBadgeCopyHtml', 'Copy HTML'))}</button>
                    </div>
                    <p class="config-bm-panel-muted">${esc(t('bmBadgePublicNote', 'Public: anyone with the link can read this badge.'))}</p>
                </div>`;
        },

        /** Wire the badge section: the period, the copy buttons and the way to the switch. */
        bindBmBadge(panel, b) {
            const root = panel.querySelector('[data-bm-acc="badge"]');
            if (!root) return;
            root.querySelector('[data-bm-badge-settings]')?.addEventListener('click', () => {
                this.monitoringTab = 'checks';
                void this.openConfigView?.('monitoring');
            });
            root.querySelectorAll('[data-bm-badge-days]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this._bmBadgeDays = Number(btn.getAttribute('data-bm-badge-days')) === 7 ? 7 : 30;
                    const days = this.bmBadgeDays();
                    root.querySelectorAll('[data-bm-badge-days]').forEach((other) => {
                        const on = Number(other.getAttribute('data-bm-badge-days')) === days;
                        other.classList.toggle('is-active', on);
                        other.setAttribute('aria-pressed', String(on));
                    });
                    const img = root.querySelector('[data-bm-badge-img]');
                    if (img) img.src = this.bmBadgeUrl(b, days);
                    const answer = root.querySelector('summary .config-bm-acc-answer');
                    if (answer) answer.textContent = `${days} ${this.t('config.bmBadgeDaysUnit', 'days')}`;
                });
            });
            root.querySelectorAll('[data-bm-badge-copy]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const text = this.bmBadgeSnippet(b, this.bmBadgeDays(), btn.getAttribute('data-bm-badge-copy'));
                    try {
                        await global.navigator.clipboard.writeText(text);
                        this.notify(this.t('config.bmBadgeCopied', 'Badge copied.'), 'success');
                    } catch {
                        this.notify(this.t('config.bmBadgeCopyFailed', 'Could not copy the badge.'), 'error');
                    }
                });
            });
        },

        /** Whether an accordion section is open: the reader's last choice, else open for Why when something is wrong. */
        bmHealthAccOpen(name, troubled) {
            let stored = null;
            try {
                stored = JSON.parse(global.localStorage?.getItem('nextdash.bm.healthOpen') || 'null');
            } catch {
                stored = null;
            }
            if (Array.isArray(stored)) return stored.includes(name);
            return name === 'why' && troubled;
        },

        /** Open one accordion section of the Health tab, as `c` and "Turn on checking" do. */
        openBmHealthAcc(name) {
            const panel = this._libPanel || document.getElementById('config-bm-panel');
            const details = panel?.querySelector(`[data-bm-acc="${name}"]`);
            if (details && !details.open) details.open = true;
            details?.scrollIntoView?.({ block: 'nearest' });
            return details || null;
        },

        /** The Monitor section's body: the strip and the statistics; '' unless monitored. */
        renderBmMonitorSection(b) {
            const health = this._bmHealthModule;
            const issue = this.bmHealthIssue(b);
            if (!health || !issue?.monitor) return '';
            return health.renderMonitorStrip(issue)
                + (health.hasMonitorStats(issue) ? health.buildMonitorStatsHtml(issue) : '');
        },

        /**
         * Health's row actions. The panel's head carries Re-check itself, so
         * its ⋯ menu asks for the rest with `skip`.
         */
        /**
         * Health's actions for one bookmark, as menu buttons. `only` picks
         * some of them, in its own order, so the ⋯ menu can file them under
         * its headings; without it they come in the order below.
         */
        renderBmHealthActions(b, { skip = [], only = null } = {}) {
            const health = this._bmHealthModule;
            const issue = this.bmHealthIssue(b);
            if (!health || !issue) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const t = (key, fallback) => health.t(`dashboard.${key}`, fallback);
            const button = (action, label) => `<button type="button" class="config-btn config-btn--small" data-bm-health-action="${action}">${esc(label)}</button>`;
            const all = {
                recheck: () => button('recheck', t('healthRecheck', 'Re-check')),
                redirect: () => button('redirect', t('healthMenuRedirect', 'Detect redirect')),
                title: () => button('title', t('healthMenuTitle', 'Refresh title')),
                archive: () => button('archive', t('healthMenuArchive', 'Open archived copy')),
                'local-copy': () => button('local-copy', t('healthMenuLocalCopy', 'Save a local copy')),
                // Worded for what it silences: a failure is an error, anything else a condition.
                ignore: () => button('ignore', ['broken', 'content'].includes(health.ignoreTargetFlag(issue))
                    ? t('healthMenuIgnoreError', 'Ignore this error for good')
                    : t('healthMenuIgnore', 'Ignore this condition')),
                snooze: () => button('snooze', ['broken', 'content'].includes(health.ignoreTargetFlag(issue))
                    ? t('healthMenuSnoozeError', 'Ignore this error for 30 days')
                    : t('healthMenuSnooze', 'Snooze 30 days')),
                share: () => button('share', t('healthMenuShare', 'Share link')),
                merge: () => (this.bmHealthDuplicateGroup(b) ? button('merge', t('mergeDuplicateGroup', 'Merge duplicate group')) : ''),
            };
            return (only || Object.keys(all))
                .filter((key) => all[key] && !skip.includes(key))
                .map((key) => all[key]())
                .join('');
        },

        /** The report's duplicate group this bookmark belongs to, or null. */
        bmHealthDuplicateGroup(b) {
            const health = this._bmHealthModule;
            const keyFor = global.HealthFacts?.keyFor;
            const key = keyFor?.(b?.url);
            if (!health || !key) return null;
            return (health.duplicateGroups?.() || []).find((group) => Array.isArray(group?.bookmarks)
                && group.bookmarks.length > 1
                && keyFor(group.url || group.bookmarks[0]?.url) === key) || null;
        },

        /**
         * Health's own multi-select, ticked with the workbench's selection, so
         * its sweeps -- the pacing, the progress overlay, the confirmations,
         * the 412 that stops a local-copy run -- run unchanged. A separate
         * instance from the Health view's, whose ticks are the reader's there.
         */
        bmHealthBulkRunner() {
            const health = this._bmHealthModule;
            const MultiSelect = global.DashboardHealthMultiSelect;
            if (!health || typeof MultiSelect !== 'function') return null;
            if (this._bmHealthRunner?.health !== health) this._bmHealthRunner = new MultiSelect(health);
            const runner = this._bmHealthRunner;
            runner.selected = new Set(this.bookmarksFromKeys([...this.bmSelected])
                .map((b) => this.bmHealthIssue(b))
                .filter(Boolean)
                .map((issue) => health.issueKey(issue)));
            return runner;
        },

        /** Health's bulk actions for the bulk panel; '' when no ticked row is in the report. */
        renderBmHealthBulkActions() {
            const runner = this.bmHealthBulkRunner();
            if (!runner?.selected.size) return '';
            const esc = (v) => this.dash.escapeHtml(v);
            const t = (key, fallback, vars) => runner.t(`dashboard.${key}`, fallback, vars);
            const button = (action, label) => `<button type="button" class="config-btn config-btn--small" data-bm-health-bulk="${action}">${esc(label)}</button>`;
            const drifting = runner.driftingSelected().length;
            return `<div class="config-bm-health-bulk">${[
                button('recheck', t('healthBulkRecheck', 'Re-check')),
                button('favicons', t('healthBulkFavicon', 'Refresh favicons')),
                button('previews', t('healthBulkPreview', 'Rebuild previews')),
                button('local-copy', t('healthBulkLocalCopy', 'Save a copy on this disk')),
                button('mute', t('healthBulkMute', 'Mute alerts')),
                button('unmute', t('healthBulkUnmute', 'Unmute')),
                drifting ? button('accept-drift', t('healthBulkAcceptDrift', 'Accept drift ({count})', { count: drifting })) : '',
            ].join('')}</div>`;
        },

        async runBmHealthBulk(action) {
            const runner = this.bmHealthBulkRunner();
            if (!runner) return;
            const run = {
                recheck: () => runner.bulkRecheck(),
                favicons: () => runner.bulkRefreshFavicons(),
                previews: () => runner.bulkRebuildPreviews(),
                'local-copy': () => runner.bulkCaptureLocalCopies(),
                mute: () => runner.bulkSetMuted(true),
                unmute: () => runner.bulkSetMuted(false),
                'accept-drift': () => runner.bulkAcceptDrift(),
            }[action];
            await run?.();
        },

        /**
         * Merge through Health, then re-read the bookmarks: the merge deletes
         * rows server-side, and the list reads a pool nothing has patched.
         */
        async mergeBmDuplicateGroup(b) {
            const health = this._bmHealthModule;
            const group = this.bmHealthDuplicateGroup(b);
            if (!health || !group) return;
            await health.mergeDuplicateGroup(group);
            await this.dash.loadAllBookmarks?.();
            this.invalidateVisibleBookmarks?.();
            this.repaintBookmarksList?.();
        },

        /** Wire the parts above after the panel has been drawn. */
        bindBmHealthPanel(panel) {
            const health = this._bmHealthModule;
            const key = panel?.dataset.bmPanelKey;
            const b = key ? this.findBookmarkByKey(key) : null;
            const issue = b ? this.bmHealthIssue(b) : null;
            if (!health || !issue) return;
            const expect = panel.querySelector('[data-bm-section="health"] .health-view-expect-panel');
            const healthBody = expect?.closest('.lvs-drawer-section-body');
            if (healthBody) health.bindExpectPanel(healthBody, issue, health.issueKey(issue));
            // The accordion remembers what the reader opens, across bookmarks.
            // This tab's only: a section opened on Details was kept as a choice
            // here, and Why no longer opened by itself.
            panel.querySelectorAll('[data-bm-section="health"] [data-bm-acc]').forEach((details) => {
                // One drawn open reports a toggle as well, which is nobody's choice.
                let drawn = details.open;
                details.addEventListener('toggle', () => {
                    const byDrawing = drawn && details.open;
                    drawn = false;
                    if (byDrawing) return;
                    const open = [...panel.querySelectorAll('[data-bm-section="health"] [data-bm-acc][open]')].map((d) => d.getAttribute('data-bm-acc'));
                    try {
                        global.localStorage?.setItem('nextdash.bm.healthOpen', JSON.stringify(open));
                    } catch {
                        // Private window: the choice lasts until the next bookmark.
                    }
                });
            });
            this.bindBmBadge(panel, b);
            this.bindBmNetLine?.(panel);
            panel.querySelector('[data-bm-health-enable]')?.addEventListener('click', () => {
                this.openBmHealthAcc('checking')?.querySelector('[data-check-mode]')?.focus();
            });
            panel.querySelectorAll('[data-bm-section="health"] [data-check-mode]').forEach((el) => {
                el.addEventListener('click', () => void health.setCheckMode(issue, el.getAttribute('data-check-mode')));
            });
            panel.querySelectorAll('[data-bm-section="health"] [data-check-interval]').forEach((el) => {
                el.addEventListener('click', () => void health.setMonitorInterval(issue, Number(el.getAttribute('data-check-interval'))));
            });
            // The strip sits in the summary on top, the statistics in their
            // section: the chart binds across both.
            const monitorBody = panel.querySelector('[data-bm-section="monitor"] .lvs-drawer-section-body')
                && panel.querySelector('[data-bm-section="health"]');
            if (monitorBody) {
                health.bindMonitorChart(issue, monitorBody);
                monitorBody.querySelector('[data-monitor-export]')
                    ?.addEventListener('click', () => health.exportMonitorHistory(issue));
            }
            const run = {
                recheck: () => health.recheckIssue(issue),
                redirect: () => health.detectRedirect(issue),
                title: () => health.refreshTitle(issue),
                archive: () => health.openArchive(issue),
                'local-copy': () => health.captureLocalCopy(issue),
                ignore: () => health.toggleIgnore(issue),
                snooze: () => health.toggleIgnore(issue, { snooze: true }),
                share: () => health.shareIssue(issue),
                merge: () => this.mergeBmDuplicateGroup(b),
            };
            panel.querySelectorAll('[data-bm-unignore]').forEach((el) => {
                el.addEventListener('click', async () => {
                    const flag = el.getAttribute('data-bm-unignore');
                    const body = await health.writeIgnores(issue, { remove: [flag] });
                    if (!body) return;
                    health.dash.showNotification(
                        health.t('dashboard.healthIgnoreRemoved', 'Reporting “{flag}” again.', { flag: health.flagLabel(flag) }), 'success');
                    this.rebuildBmHealthJoin(health);
                    this.repaintBmHealthDependents();
                });
            });
            panel.querySelectorAll('[data-bm-health-action]').forEach((el) => {
                el.addEventListener('click', () => void run[el.getAttribute('data-bm-health-action')]?.());
            });
        },

        /** Re-read the report (refresh: ask the server to run the checks again). */
        async refreshBmHealth({ refresh = false } = {}) {
            let health;
            try {
                health = await this.dash.health?.load?.();
            } catch {
                return;
            }
            if (!health) return;
            await health.fetchReport({ refresh });
            this.rebuildBmHealthJoin(health);
            this.repaintBmHealthDependents();
        },

        /**
         * What draws from the join: the rail's counts and the panel always,
         * the rows only while a Health filter decides which rows there are.
         * Repainting the rows otherwise swapped them out from under a pointer
         * that had just reached one, a second after the list opened.
         */
        repaintBmHealthDependents() {
            if (this.section !== 'bookmarks' || !this.isActiveView?.()) return;
            // The checks' state is read again with the report (one bulk request).
            void this.loadBmNetIndex?.({ maxAgeMs: 5000 });
            this.repaintWorkbenchRail?.();
            if (this.bmHealthFilter || this.bmGardenFilter) this.repaintBookmarksList?.();
            else this.syncWorkbenchRowsHealth();
            this.repaintWorkbenchPanel?.();
        },

        /**
         * A new report, into the rows already drawn: their colour and their
         * score, set on the same nodes. Redrawing the rows instead is what
         * took a row away from under a pointer that had just reached it.
         */
        syncWorkbenchRowsHealth() {
            const esc = (v) => this.dash.escapeHtml(v);
            const tone = (score) => (score >= 90 ? 'good' : score >= 70 ? 'warn' : 'bad');
            // One lookup for all the rows, the same two pools findBookmarkByKey
            // searches: asking it per row walked the whole library each time.
            const byKey = new Map();
            [...(this.dash.allBookmarks || []), ...(this.dash.unsortedBookmarks || [])].forEach((b) => {
                const key = this.bookmarkKey(b);
                if (!byKey.has(key)) byKey.set(key, b);
            });
            document.querySelectorAll('#config-bm-list .config-bm-row').forEach((row) => {
                const b = byKey.get(this.bookmarkRowKey(row)) || null;
                if (!b) return;
                const status = this.workbenchRowStatus?.(b);
                if (status) row.setAttribute('data-lvs-status', status);
                else row.removeAttribute('data-lvs-status');
                if (this.bmViewColumn('growth')) {
                    const plant = this.renderBmPlant(b, 'config-bm-plant');
                    const old = row.querySelector('.config-bm-plant');
                    if (old && !plant) old.remove();
                    else if (plant) {
                        const box = document.createElement('div');
                        box.innerHTML = plant;
                        const fresh = box.firstElementChild;
                        if (!old) row.querySelector('.config-bm-name')?.append(fresh);
                        else if (old.outerHTML !== fresh.outerHTML) old.replaceWith(fresh);
                    }
                }
                const cell = row.querySelector('.config-bm-row-score');
                const issue = this.bmHealthIssue(b);
                const score = issue && Number.isFinite(Number(issue.score)) ? Number(issue.score) : null;
                const html = score == null ? '' : `<span class="config-bm-score" data-tone="${tone(score)}">${esc(String(score))}</span>`;
                if (cell && cell.innerHTML !== html) cell.innerHTML = html;
            });
        },

        /** Kicked when the list is bound: load once, repaint when it lands. */
        startBmHealth() {
            if (this._bmHealthByUrl || this._bmHealthStarted) return;
            this._bmHealthStarted = true;
            void this.bmHealth().then((health) => {
                this._bmHealthStarted = false;
                if (health) this.repaintBmHealthDependents();
            });
        },
    });

    global.DashboardConfigBookmarksHealthReady = true;
}(typeof window !== 'undefined' ? window : globalThis));
