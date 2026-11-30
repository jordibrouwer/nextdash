/**
 * Config → About: the tab strip's wiring, the diagnostics and the licence list.
 *
 * Moved out of dashboard-config.js verbatim: same methods, same prototype, same
 * order. Only the moment the file arrives has changed — it is fetched when this
 * section is opened rather than on every visit to any other one.
 *
 * The bodies are not re-indented. Several of them build markup from multi-line
 * template literals, and shifting every line four spaces to the right would
 * change the strings they produce.
 */
(function (global) {
    'use strict';

    if (typeof global.DashboardConfig !== 'function') return;

    Object.assign(global.DashboardConfig.prototype, {

    /** The two About tabs, plus the buttons the news tab carries. */
    bindAboutTabs(container) {
        const body = container.querySelector('#config-view-body') || container;
        if (body.dataset.aboutBound === '1') return;
        body.dataset.aboutBound = '1';
        // `toggle` does not bubble, so it is caught on the way down.
        body.addEventListener('toggle', (e) => {
            if (this.section === 'about' && e.target.matches?.('[data-about-credits]') && e.target.open) void this.loadLicences();
        }, true);
        body.addEventListener('click', (e) => {
            if (this.section !== 'about') return;
            const tab = e.target.closest('[data-about-tab]');
            if (tab) {
                this.aboutTab = DashboardConfig.normalizeAboutTab(tab.getAttribute('data-about-tab'));
                this._trackAction('subtab', { section: 'about', tab: this.aboutTab, via: 'click' });
                this.render();
                this.restoreConfigHash();
                return;
            }
            const chip = e.target.closest('[data-news-filter]');
            if (chip) {
                const next = window.DashboardNewsStream?.SOURCES?.includes(chip.getAttribute('data-news-filter'))
                    ? chip.getAttribute('data-news-filter')
                    : 'all';
                this.newsFilter = this.newsFilter === next ? 'all' : next;
                this.render();
                return;
            }
            if (e.target.closest('[data-about-action="copy-diagnostics"]')) {
                void this.copyDiagnostics();
                return;
            }
            if (e.target.closest('[data-about-action="calmer"]')) {
                // The timers are set when the page starts, so it starts again.
                if (window.NextdashPace?.setCalm(window.NextdashPace.factor() === 1)) window.location.reload();
                return;
            }
            if (e.target.closest('[data-about-action="copy-speed"]')) {
                void this.copySpeed();
                return;
            }
            if (e.target.closest('[data-about-action="copy-error-report"]')) {
                void this.copyErrorReport();
                return;
            }
            const go = e.target.closest('[data-overview-go]');
            if (go) this.handleOverviewGo(go);
        });
    },

    /**
     * The Markdown a bug report needs. Counts and on/off names only: never a
     * bookmark name or address, the data path, a token or a setting's value.
     */
    buildDiagnostics() {
        const info = this._aboutInfo || {};
        const status = this._updateStatus || {};
        const s = this.computeStats();
        const settings = this.dash.settings || {};
        const features = Object.entries(DashboardConfig.HELP_PANEL_FEATURES)
            .filter(([, f]) => f.isOn(settings))
            .map(([key]) => this.t(key, key));
        const unknown = 'unknown';
        const lines = [
            '### nextDash',
            `- Release: ${status.current || info.release || unknown}`,
            `- Build: ${[info.buildVersion, info.buildCommit].filter((v) => v && v !== 'unknown').join(' ') || unknown}${info.buildDate ? ` (${info.buildDate})` : ''}`,
            status.latest ? `- Latest on GitHub: ${status.latest}` : '',
            '',
            '### Environment',
            `- Platform: ${info.os ? `${info.os}/${info.arch}` : unknown}`,
            `- Go: ${info.goVersion || unknown}`,
            `- Uptime: ${info.uptimeSeconds !== undefined ? DashboardConfig.formatUptime(info.uptimeSeconds) : unknown}`,
            `- Data size: ${info.dataBytes ? this.formatBytes(info.dataBytes) : unknown}`,
            '',
            '### Counts',
            `- Pages: ${(this.dash.pages || []).length}`,
            `- Categories: ${s.categories}`,
            `- Bookmarks: ${(this.dash.allBookmarks || []).length}`,
            `- Widgets: ${this._statsLibrary && this._statsLibrary.widgets !== null ? this._statsLibrary.widgets : unknown}`,
            `- Tags: ${s.tagCount}`,
            '',
            '### Features on',
            features.length ? features.map((f) => `- ${f}`).join('\n') : '- none of the optional ones',
            '',
            '### Browser',
            `- ${navigator.userAgent}`,
            `- Language: ${navigator.language || unknown}`,
            `- Screen: ${window.innerWidth}x${window.innerHeight}`,
            `- Theme: ${settings.theme || unknown}`,
        ];
        return lines.filter((l, i) => l !== '' || lines[i - 1] !== '').join('\n');
    },

    async copyDiagnostics() {
        const text = this.buildDiagnostics();
        let copied = false;
        try {
            await navigator.clipboard.writeText(text);
            copied = true;
        } catch {
            // Plain-HTTP LAN installs have no Clipboard API.
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            try { copied = document.execCommand('copy'); } catch { copied = false; }
            area.remove();
        }
        this.notify(copied
            ? this.t('config.aboutDiagCopied', 'Diagnostics copied.')
            : this.t('config.aboutDiagFailed', 'Could not copy. Select the text and copy it by hand.'), copied ? 'success' : 'error');
    },

    /** A refresh interval in words: 10 s, 5 min, 1 h. */
    paceInterval(ms) {
        const seconds = Math.round(ms / 1000);
        if (seconds < 120) return this.t('config.paceEverySeconds', 'every {n} s').replace('{n}', String(seconds));
        if (seconds < 7200) return this.t('config.paceEveryMinutes', 'every {n} min').replace('{n}', String(Math.round(seconds / 60)));
        return this.t('config.paceEveryHours', 'every {n} h').replace('{n}', String(Math.round(seconds / 3600)));
    },

    paceName(entry) {
        if (entry.name) return entry.name;
        const names = {
            status: this.t('config.paceStatus', 'Status checks'),
            bell: this.t('config.paceBell', 'Notifications'),
            reminders: this.t('config.paceReminders', 'Reminders'),
            feeds: this.t('config.paceFeeds', 'Watch feeds'),
            glances: this.t('config.paceGlances', 'Glances status'),
            health: this.t('config.paceHealth', 'Health count'),
            weather: this.t('config.paceWeather', 'Weather'),
        };
        return names[entry.id] || entry.id;
    },

    speedRows() {
        const f = window.NextdashPace?.figures();
        if (!f) return [];
        return [
            ['load', this.t('config.speedLoaded', 'Loaded in'), `${(f.loadMs / 1000).toFixed(1)} s`],
            ['requests', this.t('config.speedRequests', 'Requests'), String(f.requests)],
            ['transferred', this.t('config.speedTransferred', 'Fetched'), this.formatBytes(f.transferred) || '0 B'],
            ['largest', f.largest.name || this.t('config.speedLargest', 'Largest file'), this.formatBytes(f.largest.bytes) || '0 B'],
        ];
    },

    /** About → Install: how fast this visit loaded, and what keeps asking. */
    renderSpeedPanel() {
        const pace = window.NextdashPace;
        if (!pace) return '';
        const esc = (v) => this.dash.escapeHtml(v);
        const tiles = this.speedRows().map(([id, label, value]) => `
            <div class="config-about-fact" data-speed-fact="${id}">
                <span class="config-about-fact-label">${esc(label)}</span>
                <span class="config-about-fact-value">${esc(value)}</span>
            </div>`).join('');
        const rows = pace.list().map((entry) => `
            <li class="config-pace-row"><span>${esc(this.paceName(entry))}</span><span>${esc(this.paceInterval(entry.everyMs))}</span></li>`).join('');
        const rate = Math.round(pace.perMinute() * 10) / 10;
        const calm = pace.factor() > 1;
        return `
            <div class="config-panel config-panel--plain" data-speed-panel>
                <h3 class="config-panel-title">${esc(this.t('config.speedTitle', 'This tab'))}</h3>
                <p class="config-panel-note">${esc(this.t('config.speedNote',
                    'The first load of this visit, measured by your browser and kept in it. Files from the browser cache count as nothing fetched, so a first visit shows more.'))}</p>
                ${tiles ? `<div class="config-about-facts">${tiles}</div>` : ''}
                <h4 class="config-pace-title">${esc(this.t('config.paceTitle', 'What refreshes · {n} per minute').replace('{n}', String(rate)))}</h4>
                <ul class="config-pace-list">${rows}</ul>
                <div class="config-actions">
                    <button type="button" class="config-btn" data-about-action="calmer" aria-pressed="${calm}">${esc(calm
                        ? this.t('config.paceNormal', 'Normal pace again')
                        : this.t('config.paceCalmer', 'Calmer (2× slower)'))}</button>
                    <button type="button" class="config-btn" data-about-action="copy-speed">${esc(this.t('config.speedCopy', 'Copy figures'))}</button>
                </div>
                <p class="config-field-hint">${esc(this.t('config.paceHint',
                    'Calmer holds for this browser only and reloads the page. What you have open, such as Containers or a log, keeps its own pace.'))}</p>
            </div>`;
    },

    async copySpeed() {
        const text = [
            ...this.speedRows().map(([, label, value]) => `${label}: ${value}`),
            ...window.NextdashPace.list().map((entry) => `${this.paceName(entry)}: ${this.paceInterval(entry.everyMs)}`),
        ].join('\n');
        let copied = false;
        try {
            await navigator.clipboard.writeText(text);
            copied = true;
        } catch {
            // Plain-HTTP LAN installs have no Clipboard API.
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            try { copied = document.execCommand('copy'); } catch { copied = false; }
            area.remove();
        }
        this.notify(copied
            ? this.t('config.speedCopied', 'Figures copied.')
            : this.t('config.aboutDiagFailed', 'Could not copy. Select the text and copy it by hand.'), copied ? 'success' : 'error');
    },

    /** The same report the "Something went wrong" message copies (error-report.js). */
    async copyErrorReport() {
        const copied = window.NextdashErrorReport ? await window.NextdashErrorReport.copy() : false;
        this.notify(copied
            ? this.t('config.aboutErrorReportCopied', 'Error report copied.')
            : this.t('config.aboutDiagFailed', 'Could not copy. Select the text and copy it by hand.'), copied ? 'success' : 'error');
    },

    /** Fetch the licence list the first time the credits are opened. */
    async loadLicences() {
        if (this._licences !== undefined) return;
        try {
            const res = await fetch('/static/data/licenses.json');
            this._licences = res.ok ? await res.json() : null;
        } catch {
            this._licences = null;
        }
        const target = document.querySelector('[data-about-licences]');
        if (target) target.innerHTML = this.renderLicenceList();
    }

    });

    global.DashboardConfigAboutReady = true;
}(typeof window !== 'undefined' ? window : globalThis));
