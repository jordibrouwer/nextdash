/**
 * Docker detail drawer — the sections behind a container row: overview,
 * network, volumes, resources, environment, logs and what's changed.
 *
 * The panel is the shared ListViewDrawer; this fills it with a container's
 * sections. dashboard-docker.js owns the hash (#docker/<name>) and the
 * selectContainer()/closeDrawer() entry points. Every value reaches the page through textContent or a DOM
 * node built by hand — release bodies are markdown with no sanitizer in this
 * repo, so nothing here ever touches innerHTML with data from the server.
 */

const DOCKER_SECTIONS_KEY = 'nextdash.docker.sections';
const DOCKER_SECTIONS_DEFAULT = ['overview'];
const DOCKER_SECTION_KEYS = ['overview', 'health', 'updates', 'timeline', 'network', 'custom', 'bookmark', 'volumes', 'resources', 'env', 'logs', 'changes'];

/** fetch() that never throws and answers null on anything but a 2xx JSON body. */
async function dockerDrawerFetchJSON(url, init) {
    try {
        const res = await fetch(url, init);
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    }
}

/** Same, but through nextDashFetch: env values and logs sit behind the write token. */
async function dockerDrawerFetchJSONAuth(url) {
    try {
        const res = await window.nextDashFetch(url);
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    }
}

function dockerFormatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    const mib = bytes / (1024 * 1024);
    if (mib < 1024) return `${mib.toFixed(1)} MiB`;
    return `${(mib / 1024).toFixed(1)} GiB`;
}

/** An axis label: short, so four of them fit beside a narrow chart. */
function dockerShortFigure(value) {
    const v = Number(value) || 0;
    if (v >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(1)}G`;
    if (v >= 1024 ** 2) return `${Math.round(v / 1024 ** 2)}M`;
    if (v >= 1024) return `${Math.round(v / 1024)}K`;
    return String(Math.round(v * 10) / 10);
}

function dockerFormatCpu(pct) {
    return Number.isFinite(pct) ? `${pct.toFixed(1)} %` : '—';
}

function dockerFormatDate(value) {
    if (!value) return '';
    const ms = typeof value === 'number' ? value * 1000 : Date.parse(value);
    if (!Number.isFinite(ms)) return String(value);
    return new Date(ms).toLocaleString();
}

const DOCKER_LINK_KEYS = { source: 'dockerLinkSource', registry: 'dockerLinkRegistry', webui: 'dockerLinkWebUI' };

/**
 * Renders a release body (markdown, untrusted) as plain text with bare
 * https:// URLs turned into real links. Headings and list markers stay as
 * literal characters — there is no markdown renderer here on purpose.
 */
function renderReleaseText(body) {
    const wrap = document.createElement('div');
    wrap.className = 'docker-release-body';
    const urlRe = /https:\/\/[^\s<>()"']+/g;
    String(body || '').split('\n').forEach((line) => {
        const p = document.createElement('div');
        p.className = 'docker-release-line';
        let last = 0;
        for (const m of line.matchAll(urlRe)) {
            p.append(document.createTextNode(line.slice(last, m.index)));
            const a = document.createElement('a');
            a.href = m[0];
            a.textContent = m[0];
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            p.append(a);
            last = m.index + m[0].length;
        }
        p.append(document.createTextNode(line.slice(last)));
        wrap.append(p);
    });
    return wrap;
}

class DockerDrawer {
    constructor(view) {
        this.view = view;
        this._name = null;
        this._detail = null;
        this._statsTimer = null;
        this._logsLoaded = false;
        this._changesLoaded = false;
        this._healthLoaded = false;
        this._els = null;
        // The panel itself -- host, placement, phone fullscreen, ScrollLock and
        // remembered sections -- is the shared one (list-view-drawer.js); this
        // class fills it with a container's sections.
        this.base = new window.ListViewDrawer({
            id: 'docker',
            storageKey: DOCKER_SECTIONS_KEY,
            defaultSections: DOCKER_SECTIONS_DEFAULT,
            closeLabel: this.t('dockerDrawerClose', 'Close'),
            onClose: () => this._onBaseClosed(),
            // Discarded for good: the given-up text must not ask again over the next panel.
            guardClose: (proceed) => this.guardStack(() => { this._compose?.discard?.(); proceed(); }),
            // As in Bookmarks and Inbox: a press beside the panel closes it, a
            // press on another row moves it there, unless Config keeps it open.
            closeOnOutside: (target) => this.view.dash?.settings?.dockerViewCloseOutside !== false
                && !target.closest('.docker-row'),
        });
    }

    t(key, fallback, params) {
        return this.view.t(`dashboard.${key}`, fallback, params);
    }

    isOpen() {
        return this.base.isOpen();
    }

    /** Config -> Containers: how many lines the Logs section asks for. */
    logLines() {
        const n = Number(this.view.dash?.settings?.dockerLogLines);
        return [100, 200, 500, 1000].includes(n) ? n : 200;
    }

    /**
     * The stack panel holds an editor with unsaved text: asks once, naming what
     * is lost, then runs proceed. true = proceed runs later (or never, on
     * Cancel); false = nothing to ask, the caller carries on itself.
     */
    guardStack(proceed) {
        const c = this._compose;
        if (!c || !c.hasUnsaved?.() || !this.isOpen()) return false;
        void c.confirmLeave().then((ok) => { if (ok) proceed(); });
        return true;
    }

    /** container: a row summary ({name, state, health, …}) or a bare name string. */
    open(container) {
        const name = typeof container === 'string' ? container : container?.name;
        if (!name) return;
        if (this.guardStack(() => { this._compose?.discard?.(); this.open(container); })) return;
        this._compose?.close?.();
        this._stopResourcePolling();
        this._destroyCharts();
        this._name = name;
        this._detail = null;
        this._logsLoaded = false;
        this._changesLoaded = false;
        this._healthLoaded = false;
        this._timelineLoaded = false;
        // A bare name (the stack panel's back link, a :docker command) is looked up in
        // the list: the skeleton's image and project chips come from the summary.
        const summary = typeof container === 'string'
            ? ((this.view.containers || []).find((c) => c.name === name) || { name })
            : container;
        this._buildSkeleton(summary);
        void this._loadDetail(name);
    }

    /** Opens one section on arrival, as :docker <name> logs asks: a tab, or a part of Overview. */
    openSection(key) {
        const panel = this.base.panel;
        if (!panel) return;
        const tab = panel.querySelector(`[data-slp-tab="${CSS.escape(key)}"]`);
        if (tab) {
            tab.click();
            return;
        }
        panel.querySelector('[data-slp-tab="overview"]')?.click();
        const acc = panel.querySelector(`[data-slp-acc="${CSS.escape(key)}"]`);
        if (acc) {
            acc.open = true;
            acc.scrollIntoView?.({ block: 'nearest' });
        }
    }

    close() {
        this._compose?.close?.();
        this._stopResourcePolling();
        this._destroyCharts();
        this._name = null;
        this._detail = null;
        this._els = null;
        // Silent: the view closing the drawer already knows it did.
        this.base.close({ silent: true });
    }

    /** The panel's own close button: the view drops its selection as well. */
    _onBaseClosed() {
        this._compose?.close?.();
        this._stopResourcePolling();
        this._destroyCharts();
        this._name = null;
        this._detail = null;
        this._els = null;
        this.view.closeDrawer();
    }

    refresh() {
        if (!this.isOpen() || !this._name) return;
        void this._loadDetail(this._name);
    }

    /* ── Building the panel ───────────────────────────────────────────── */

    _buildSkeleton(summary) {
        const els = { sections: {} };
        this._summary = summary;
        this.base.open(summary.name, {
            title: summary.name,
            build: (panel, ctx) => {
                // The Containers specs and styles still address these.
                panel.setAttribute('data-docker-drawer', '');
                panel.classList.add('docker-drawer', 'config-bm-drawer');
                // The layout carries its own name, as in the Bookmarks view.
                ctx.heading.hidden = true;
                panel.insertAdjacentHTML('beforeend', this._layout(summary));
                this._fillIcon(panel, summary);
                this._fillActions(panel, summary);
                panel.querySelectorAll('[data-docker-body]').forEach((body) => {
                    els.sections[body.getAttribute('data-docker-body')] = body;
                });
                window.SidePanelLayout.bind(panel, {
                    group: 'docker',
                    onAction: (action) => this._act(action),
                    onTab: (name) => {
                        // Only a click lands here; the tab shown on arrival
                        // is loaded below without counting as a choice.
                        window.nextdashTrack?.('docker:drawer-tab', { tab: name });
                        this._onTab(name);
                    },
                });
            },
        });
        this._els = els;
        this._wireOverviewNetworkVolumesEnv(els);
        this._wireResources(els);
        this._wireLogs(els);
        this._wireChanges(els);
        this._wireHealth(els, summary);
        this._wireTimeline(els);
        // The tab on show loads what it needs now, as a click on it would.
        this._onTab(window.SidePanelLayout.activeTab('docker', this._tabs()));
    }

    /**
     * The head's icon, with a pencil for choosing another: an app icon from
     * the picker, the plain letter, or back to the automatic one.
     */
    _fillIcon(panel, summary) {
        const host = panel.querySelector('[data-docker-drawer-icon]');
        if (!host) return;
        host.replaceChildren(this.view.containerIconEl(summary, 'docker-drawer-icon-img'));
        if (summary.self || window.dockerActiveHost?.()) return;

        const pencil = document.createElement('button');
        pencil.type = 'button';
        pencil.className = 'docker-drawer-icon-pencil';
        pencil.setAttribute('data-docker-icon-menu', '');
        pencil.setAttribute('aria-haspopup', 'menu');
        pencil.setAttribute('aria-expanded', 'false');
        pencil.setAttribute('aria-label', this.t('dockerIconMenu', 'Change icon'));
        pencil.textContent = '✎';

        const menu = document.createElement('div');
        menu.className = 'config-bm-more-menu docker-drawer-icon-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        const close = (focus = true) => {
            menu.hidden = true;
            pencil.setAttribute('aria-expanded', 'false');
            if (focus) pencil.focus();
        };
        const item = (label, attr, fn) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'config-btn config-btn--small';
            b.setAttribute('role', 'menuitem');
            b.setAttribute(attr, '');
            b.textContent = label;
            b.addEventListener('click', (e) => {
                e.preventDefault();
                close(false);
                fn();
            });
            menu.appendChild(b);
        };
        item(this.t('iconSetChoose', 'Choose app icon…'), 'data-docker-icon-choose', () => void this._chooseContainerIcon(summary, pencil));
        item(this.t('dockerIconLetter', 'Use letter'), 'data-docker-icon-letter', () => void this._saveContainerIcon('letter'));
        item(this.t('dockerIconAutomatic', 'Automatic'), 'data-docker-icon-auto', () => void this._saveContainerIcon(''));

        pencil.addEventListener('click', (e) => {
            e.preventDefault();
            const open = menu.hidden;
            menu.hidden = !open;
            pencil.setAttribute('aria-expanded', String(open));
            if (open) menu.querySelector('button')?.focus();
        });
        menu.addEventListener('keydown', (e) => {
            const items = [...menu.querySelectorAll('button')];
            const i = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const step = e.key === 'ArrowDown' ? 1 : -1;
                items[(i + step + items.length) % items.length]?.focus();
            } else if (e.key === 'Escape') {
                // The innermost thing open: the drawer stays.
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        });
        menu.addEventListener('focusout', (e) => {
            if (!host.contains(e.relatedTarget)) close(false);
        });
        host.append(pencil, menu);
    }

    async _chooseContainerIcon(summary, anchor) {
        let picker = null;
        try {
            picker = await window.IconSetAuto?.loadPicker();
        } catch {
            picker = null;
        }
        picker?.open(anchor, {
            query: summary.icon?.name || summary.name || '',
            container: document.body,
            t: (key, fallback, vars) => this.t(key, fallback, vars),
            notify: (msg, kind) => this.view.dash?.showNotification?.(msg, kind),
            onPick: (icon) => void this._saveContainerIcon(icon),
        });
    }

    /** 'letter', a file in data/icons/, or '' for the automatic icon. */
    async _saveContainerIcon(value) {
        const name = this._name;
        const d = this.view.dash;
        if (!name || !d) return;
        const all = { ...(d.settings?.dockerContainerIcons || {}) };
        if (value) all[name] = value;
        else delete all[name];
        const before = d.settings.dockerContainerIcons;
        // The whole map, {} included: a key left out of a save keeps the
        // server's old value.
        d.settings.dockerContainerIcons = all;
        try {
            if ((await d.saveSettings()) === false) throw new Error('not saved');
        } catch {
            d.settings.dockerContainerIcons = before;
            d.showNotification?.(this.t('dockerIconSaveFailed', 'Could not save the icon.'), 'error');
            return;
        }
        await this.view.loadAndRender?.();
        if (name !== this._name) return;
        const fresh = (this.view.containers || []).find((c) => c.name === name);
        if (fresh) this.open(fresh);
    }

    /** The project chip opens the stack's files; the way in when the list is not grouped. */
    _projectChip(esc, project) {
        const tip = this.t('dockerComposeOpenTip', 'Open the compose stack panel: services, compose file, .env, logs and backups');
        return `<button type="button" class="config-bm-details-chip is-link docker-project-chip" data-slp-action="open-stack"
            title="${esc(tip)}" aria-label="${esc(`${this.t('dockerComposeStackLabel', 'Compose stack {name}', { name: project })}. ${tip}`)}">${esc(this.t('dockerComposeStackLabel', 'Compose stack {name}', { name: project }))} ›</button>`;
    }

    /**
     * The stack side panel: the project's compose file and .env. One panel at a
     * time, so it takes the drawer's place; its back link returns to the
     * container it came from, when there was one.
     */
    openStack(project, { members = null, backName = null } = {}) {
        if (!project) return;
        if (this.guardStack(() => { this._compose?.discard?.(); this.openStack(project, { members, backName }); })) return;
        this._compose?.close?.();
        this._stopResourcePolling();
        this._destroyCharts();
        this._name = null;
        this._detail = null;
        this._els = null;
        const list = members || (this.view.containers || []).filter((c) => c.composeProject === project);
        this._compose = new window.DockerComposeFiles(this.view);
        this.base.open(`stack:${project}`, {
            title: project,
            build: (panel, ctx) => {
                panel.setAttribute('data-docker-stack-panel', project);
                panel.classList.add('docker-drawer', 'config-bm-drawer');
                ctx.heading.hidden = true;
                panel.insertAdjacentHTML('beforeend', this._compose.layout(project, list, backName));
                this._compose.mount(panel, project, {
                    onBack: () => {
                        if (backName) this.open(backName);
                        else this.view.closeDrawer();
                    },
                });
            },
        });
    }

    _tabs() {
        return [
            { name: 'overview', label: this.t('dockerSectionOverview', 'Overview') },
            { name: 'resources', label: this.t('dockerSectionResources', 'Resources') },
            { name: 'logs', label: this.t('dockerSectionLogs', 'Logs') },
            { name: 'changes', label: this.t('dockerSectionChanges', 'Changes') },
        ];
    }

    /** The Bookmarks side panel's layout (shared/side-panel-layout.js). */
    _layout(summary) {
        const L = window.SidePanelLayout;
        const esc = (v) => this.view.escape ? this.view.escape(v) : String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
        const state = String(summary.state || '');
        const tone = state === 'running' ? 'good' : (state === 'paused' || state === 'restarting' ? 'warn' : (state ? 'bad' : 'muted'));
        const ports = (summary.ports || []).filter((p) => p && p.public)
            .map((p) => `${p.public} → ${p.private}`).slice(0, 2).join(', ');
        const where = [summary.status, ports, summary.health].filter(Boolean).join(' · ');
        const webui = window.DockerSearchIndex.webuiHref(summary.webui, summary);
        L.moreLabel = this.t('dockerMoreActions', 'More actions');
        const head = L.head(esc, {
            icon: '<span class="docker-drawer-icon" data-docker-drawer-icon></span>',
            title: summary.name,
            badge: { text: summary.state || '', tone },
            more: [
                ...(summary.self || window.dockerActiveHost?.() ? [] : [{ action: 'mute', label: this._muteLabel(summary) }]),
                { action: 'copy-name', label: this.t('dockerCopyName', 'Copy name') },
            ],
            // The address under the name, as the Bookmarks view shows a
            // bookmark's; your own one is tagged, and the tag opens Custom.
            url: webui,
            urlTag: webui && summary.webuiCustom ? {
                action: 'edit-webui',
                attr: 'data-docker-webui-tag',
                label: this.t('dockerSectionCustom', 'Custom'),
                title: this.t('dockerWebUILabel', 'Web UI address'),
            } : null,
            where,
            actions: [
                ...(webui ? [{ action: 'webui', label: this.t('dockerLinkWebUI', 'Open web UI'), primary: true }] : []),
                { action: 'service', label: this.view.t('service.openPage', 'Service overview') },
            ],
        });
        // The reference as the container was made from it, tag included.
        const image = String(summary.image || '');
        const chips = [
            image ? L.chip(esc, image) : '',
            summary.update?.status === 'available' ? L.chip(esc, this.t('dockerUpdateAvailable', 'update available'), 'is-tag') : '',
            summary.composeProject ? this._projectChip(esc, summary.composeProject) : '',
        ].join('');
        const summaryBlock = L.viz(`<div class="config-bm-details-chips">${chips}</div>`);
        const body = (key) => `<div class="docker-section-body" data-docker-body="${key}"></div>`;
        const acc = (key, label, open = false) => L.acc(esc, 'docker', key, label, '', body(key), open)
            .replace('<details ', `<details data-docker-section="${key}" `);
        const tabs = this._tabs();
        const pane = (name, html) => L.pane(esc, 'docker', tabs, name, html)
            .replace('<section ', `<section data-docker-section="${name}" `);
        return `${head}${L.tabs(esc, 'docker', tabs)}
            ${pane('overview', `${summaryBlock}${L.accList([
                acc('overview', this.t('dockerSectionDetails', 'Details'), true),
                acc('health', this.t('dockerSectionHealth', 'Health')),
                acc('updates', this.t('dockerSectionUpdates', 'Updates')),
                acc('timeline', this.t('dockerSectionTimeline', 'Timeline')),
                acc('network', this.t('dockerSectionNetwork', 'Network')),
                acc('custom', this.t('dockerSectionCustom', 'Custom')),
                acc('bookmark', this.t('dockerSectionBookmark', 'Bookmark')),
                acc('volumes', this.t('dockerSectionVolumes', 'Volumes')),
                acc('env', this.t('dockerSectionEnv', 'Environment')),
            ])}`)}
            ${pane('resources', body('resources'))}
            ${pane('logs', body('logs'))}
            ${pane('changes', body('changes'))}`;
    }

    /**
     * The container's actions, DockerActions' own buttons: Restart and Update
     * beside Open web UI, the rest under ⋯. Moved, not copied, so each keeps
     * the handler DockerActions gave it.
     */
    _fillActions(panel, summary) {
        const head = panel.querySelector('.config-bm-panel-head');
        let row = head?.querySelector('.config-bm-panel-actions');
        if (head && !row) {
            row = document.createElement('div');
            row.className = 'config-bm-panel-actions';
            head.appendChild(row);
        }
        const menu = head?.querySelector('[data-slp-more-menu]');
        if (!row || !menu) return;
        row.setAttribute('data-docker-drawer-actions', '');
        row.classList.add('docker-drawer-actions');
        const scratch = document.createElement('div');
        this.view.actions?.renderButtons(scratch, summary);
        [...scratch.children].forEach((el) => {
            const action = el.getAttribute('data-docker-action');
            if (el.tagName === 'BUTTON') {
                el.classList.add('config-btn', 'config-btn--small');
                if (el.classList.contains('docker-action-btn--primary')) el.classList.add('config-btn--primary');
                if (el.classList.contains('docker-action-btn--danger')) el.classList.add('config-btn--danger');
            }
            if (!action || action === 'restart' || action === 'update') row.appendChild(el);
            else menu.insertBefore(el, menu.firstChild);
        });
        menu.setAttribute('data-docker-drawer-more', '');
        panel.querySelector('.slp-badge')?.setAttribute('data-docker-state', '');
    }

    _muteLabel(summary) {
        return this.view.actions?.isMuted(summary)
            ? this.t('dockerMenuUnmute', 'Unmute notifications')
            : this.t('dockerMenuMute', 'Mute notifications');
    }

    async _toggleMute() {
        const summary = this._summary || {};
        if (!(await this.view.actions?.toggleMute(summary, { via: 'drawer' }))) return;
        const item = this.base.panel?.querySelector('[data-slp-action="mute"]');
        if (item) item.textContent = this._muteLabel(summary);
        if (this._detail) this._renderOverview(this._els?.sections.overview, this._detail);
    }

    _act(action) {
        const summary = this._summary || {};
        // Mute reports itself through the shared docker-action event.
        if (action !== 'mute') window.nextdashTrack?.('docker:drawer-action', { action });
        if (action === 'mute') {
            void this._toggleMute();
            return;
        }
        if (action === 'open-stack') {
            if (summary.composeProject) this.openStack(summary.composeProject, { backName: summary.name });
            return;
        }
        if (action === 'service') {
            void this.view.dash?.service?.openServiceView?.({ container: summary.name, host: window.dockerActiveHost?.() || '' });
            return;
        }
        if (action === 'webui') {
            const href = window.DockerSearchIndex.webuiHref(summary.webui, summary);
            if (href) window.open(href, '_blank', 'noopener,noreferrer');
        } else if (action === 'edit-webui') {
            this.openSection('custom');
        } else if (action === 'copy-name') {
            void navigator.clipboard?.writeText?.(String(summary.name || ''));
            this.view.dash?.showNotification?.(this.t('dockerNameCopied', 'Name copied'), 'success', { duration: 2000 });
        }
    }

    /** A tab shown: what it holds loads now; Resources polls only while on show. */
    _onTab(name) {
        this._onSectionToggle('resources', name === 'resources');
        if (name === 'logs' || name === 'changes') this._onSectionToggle(name, true);
    }

    _onSectionToggle(key, open) {
        if (!this._els) return;
        if (key === 'logs' && open && !this._logsLoaded) {
            this._logsLoaded = true;
            void this._loadLogs();
        }
        if (key === 'changes' && open && !this._changesLoaded) {
            this._changesLoaded = true;
            void this._loadChanges();
        }
        if (key === 'resources') {
            if (open && this.isOpen()) {
                // Fetched while the first figures are asked for, so the hour
                // is drawn with uPlot from the first answer on.
                this._ensureCharts();
                this._startResourcePolling();
            }
            else this._stopResourcePolling();
        }
    }

    /* ── Overview / network / volumes / env — filled from the detail body ── */

    _wireOverviewNetworkVolumesEnv() {
        // Nothing to wire ahead of data; _renderDetail() fills these bodies once
        // the detail response lands.
    }

    async _loadDetail(name) {
        // The panel this is for: the same name may be open for another host by the time it answers.
        const els = this._els;
        const data = await dockerDrawerFetchJSON(dockerHostURL(`/api/docker/containers/${encodeURIComponent(name)}`));
        if (name !== this._name || !els || els !== this._els) return;
        this._detail = data;
        this._renderDetail(data);
    }

    _renderDetail(detail) {
        const els = this._els;
        if (!els) return;
        this._renderOverview(els.sections.overview, detail);
        this._renderNetwork(els.sections.network, detail);
        // The web address by hand is kept by container name, for this host.
        const remoteHost = Boolean(window.dockerActiveHost?.());
        const customAcc = els.sections.custom?.closest('[data-slp-acc]');
        if (customAcc) customAcc.hidden = remoteHost;
        if (!remoteHost) this._renderCustom(els.sections.custom, detail);
        this._renderBookmark(els.sections.bookmark, detail);
        this._renderVolumes(els.sections.volumes, detail);
        this._renderEnv(els.sections.env, detail);
        this._showHealth(Boolean(detail?.health));
        this._renderUpdates(els.sections.updates, detail);

        const pill = this.base.panel?.querySelector('[data-docker-state]');
        if (pill && detail?.state) pill.textContent = detail.state;

    }

    _fieldRow(body, labelKey, labelFallback, value) {
        if (!value) return;
        const row = document.createElement('div');
        row.className = 'docker-field-row';
        const label = document.createElement('span');
        label.className = 'docker-field-label';
        label.textContent = this.t(labelKey, labelFallback);
        const val = document.createElement('span');
        val.className = 'docker-field-value';
        val.textContent = value;
        row.append(label, val);
        body.appendChild(row);
    }

    _renderOverview(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        this._fieldRow(body, 'dockerFieldImage', 'Image', detail.image);
        this._fieldRow(body, 'dockerFieldVersion', 'Version', detail.version);
        this._fieldRow(body, 'dockerFieldCreated', 'Created', dockerFormatDate(detail.created));
        // Measured in the background (docker_sizes.go): none before the first.
        if (detail.size) {
            this._fieldRow(body, 'dockerFieldSize', 'Size',
                window.DashboardDocker.sizeTitle(detail.size, (key, fallback, params) => this.view.t(key, fallback, params)));
        }
        if (this._els?.sizeEl) this._els.sizeEl.textContent = window.DashboardDocker.formatSize(detail.size);
        this._fieldRow(body, 'dockerFieldRestart', 'Restart policy', detail.restartPolicy);
        this._fieldRow(body, 'dockerFieldProject', 'Project', detail.composeProject);
        this._fieldRow(body, 'dockerFieldHealth', 'Health', detail.health);
        if (!detail.self && !window.dockerActiveHost?.()) {
            const settings = this.view.dash?.settings || {};
            const state = settings.dockerNotify === false
                ? this.t('dockerNotifyOff', 'off')
                : (this.view.actions?.isMuted(detail) ? this.t('dockerNotifyMuted', 'muted') : this.t('dockerNotifyOn', 'on'));
            this._fieldRow(body, 'dockerFieldNotifications', 'Notifications', state);
            body.lastElementChild?.querySelector('.docker-field-value')?.setAttribute('data-docker-notify-state', '');
        }
        if (detail.source) {
            const link = document.createElement('a');
            link.href = detail.source;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.setAttribute('data-docker-link', 'source');
            link.className = 'docker-overview-link';
            link.textContent = this.t('dockerLinkSource', 'Source');
            body.appendChild(link);
        }
    }

    _renderNetwork(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        (detail.ports || []).filter((p) => p && p.public).forEach((p) => {
            const row = document.createElement('div');
            row.className = 'docker-network-row';
            row.textContent = `${p.private}${p.type ? `/${p.type}` : ''} → ${p.public}`;
            body.appendChild(row);
        });
        (detail.networks || []).forEach((n) => {
            const row = document.createElement('div');
            row.className = 'docker-network-row';
            row.textContent = `${n.name}: ${n.ip || ''}`;
            body.appendChild(row);
        });
    }

    /*
     * Custom: a web address of the reader's own, in place of the template's.
     *
     * Kept in settings by container name, and applied by the server to webui,
     * so the drawer's button, the palette's open and the widget all follow it
     * without knowing it exists. Empty is the default.
     */
    _renderCustom(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        const custom = String(detail.webuiCustom || '');
        const fallback = String(detail.webuiDefault || '');

        const label = document.createElement('label');
        label.className = 'docker-field-label';
        label.textContent = this.t('dockerWebUILabel', 'Web UI address');
        const input = document.createElement('input');
        input.type = 'url';
        input.className = 'config-text docker-webui-input';
        input.setAttribute('data-docker-webui-input', '');
        input.value = custom;
        input.placeholder = fallback || 'https://';
        input.spellcheck = false;
        label.appendChild(input);

        const hint = document.createElement('p');
        hint.className = 'docker-webui-hint';
        hint.textContent = fallback
            ? this.t('dockerWebUIHintDefault', 'Empty uses the default: {address}', { address: fallback })
            : this.t('dockerWebUIHintNone', 'This container names no web UI of its own. [IP] stands for this server.');

        const error = document.createElement('p');
        error.className = 'docker-webui-error';
        error.setAttribute('data-docker-webui-error', '');
        error.hidden = true;
        error.textContent = this.t('dockerWebUIInvalid', 'Enter a web address starting with http:// or https://.');
        input.addEventListener('input', () => { error.hidden = true; });

        const row = document.createElement('div');
        row.className = 'docker-webui-actions';
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'config-btn config-btn--small config-btn--primary';
        save.setAttribute('data-docker-webui-save', '');
        save.textContent = this.t('dockerWebUISave', 'Save');
        save.addEventListener('click', () => {
            const value = input.value.trim();
            if (value && !DockerDrawer.isWebAddress(value)) {
                error.hidden = false;
                input.focus();
                return;
            }
            void this._saveWebUI(value);
        });
        row.appendChild(save);
        if (custom) {
            const reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'config-btn config-btn--small';
            reset.setAttribute('data-docker-webui-reset', '');
            reset.textContent = this.t('dockerWebUIReset', 'Back to the default');
            reset.addEventListener('click', () => void this._saveWebUI(''));
            row.appendChild(reset);
        }
        body.append(label, hint, error, row);
    }

    /**
     * Bookmark: the one this container's web UI is saved as -- its name,
     * address, what its checks say and how it was found -- with a way to
     * open it, and the choice of another or none.
     */
    _renderBookmark(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        const index = window.DockerSearchIndex;
        const d = this.view.dash;
        const summary = index?.onActiveHost?.((this.view.containers || []).find((c) => c.name === detail.name) || detail) || detail;
        const linked = index?.bookmarkFor?.(summary, d?.allBookmarks || []);
        const card = document.createElement('div');
        card.className = 'docker-bm-card';
        card.setAttribute('data-docker-bm-card', '');
        if (linked) {
            const b = linked.bookmark;
            const state = index.bookmarkHealth(b);
            const name = document.createElement('strong');
            name.className = 'docker-bm-card-name';
            name.textContent = b.name || b.url;
            const url = document.createElement('span');
            url.className = 'docker-bm-card-url';
            url.textContent = b.url;
            const meta = document.createElement('span');
            meta.className = `docker-bm-card-meta is-${state}`;
            meta.setAttribute('data-docker-bm-state', state);
            meta.textContent = `${this.view.bookmarkWords().state[state]} · ${this.view.bookmarkWords().via[linked.via] || ''}`;
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'config-btn config-btn--small';
            openBtn.setAttribute('data-docker-bm-open', '');
            openBtn.textContent = this.t('dockerBookmarkOpen', 'Open in Bookmarks');
            openBtn.addEventListener('click', () => void d?.config?.openLibraryOnBookmark?.(b.pageId, b.url, { tab: 'details', focusRow: true }));
            card.append(name, url, meta, openBtn);
        } else {
            const none = document.createElement('p');
            none.className = 'docker-webui-hint';
            none.textContent = this.t('dockerBookmarkNoneFound', 'No bookmark is linked. Pick one below, or save the web UI as a bookmark.');
            card.appendChild(none);
        }
        body.append(card, this._bookmarkPicker(detail));
    }

    /**
     * Linked bookmark: the one the table's dot reports on. Automatic names
     * what the view found (or that it found none); No bookmark stops it
     * guessing; any bookmark can be picked by hand.
     */
    _bookmarkPicker(detail) {
        const d = this.view.dash;
        const index = window.DockerSearchIndex;
        const wrap = document.createElement('label');
        wrap.className = 'docker-field-label docker-bm-link';
        wrap.textContent = this.t('dockerBookmarkLabel', 'Linked bookmark');
        const select = document.createElement('select');
        select.className = 'config-select';
        select.setAttribute('data-docker-bm-link', '');
        const summary = index?.onActiveHost?.((this.view.containers || []).find((c) => c.name === detail.name) || detail) || detail;
        // The key this container is stored under: bare on this host, "<hostId>::<name>" on another.
        const linkKey = index?.linkKey?.(summary) || detail.name;
        const bookmarks = (d?.allBookmarks || []).filter((b) => b?.url);
        const links = d?.settings?.dockerBookmarkLinks || {};
        const auto = index?.bookmarkFor?.(summary, bookmarks, { ...links, [linkKey]: undefined });
        const option = (value, text) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = text;
            return o;
        };
        select.append(
            option('', auto
                ? this.t('dockerBookmarkAuto', 'Automatic: {name}', { name: auto.bookmark.name || auto.bookmark.url })
                : this.t('dockerBookmarkAutoNone', 'Automatic: none found')),
            option('-', this.t('dockerBookmarkNone', 'No bookmark')),
        );
        const seen = new Set();
        bookmarks.slice().sort((a, b) => String(a.name || a.url).localeCompare(String(b.name || b.url))).forEach((b) => {
            const key = index.bookmarkKey(b);
            if (seen.has(key)) return;
            seen.add(key);
            // Name and host: the whole address made the list as wide as its
            // longest link. The title keeps the address.
            let host = '';
            try { host = new URL(b.url).host; } catch { host = b.url; }
            const o = option(key, b.name && b.name !== host ? `${b.name} · ${host}` : host);
            o.title = b.url;
            select.append(o);
        });
        select.value = links[linkKey] && [...select.options].some((o) => o.value === links[linkKey]) ? links[linkKey] : '';
        select.addEventListener('change', () => void this._saveBookmarkLink(linkKey, select.value));
        wrap.appendChild(select);
        return wrap;
    }

    async _saveBookmarkLink(name, value) {
        const d = this.view.dash;
        if (!name || !d) return;
        const all = { ...(d.settings?.dockerBookmarkLinks || {}) };
        if (value) all[name] = value;
        else delete all[name];
        const before = d.settings.dockerBookmarkLinks;
        d.settings.dockerBookmarkLinks = all;
        try {
            if ((await d.saveSettings()) === false) throw new Error('not saved');
        } catch {
            d.settings.dockerBookmarkLinks = before;
            d.showNotification?.(this.t('dockerBookmarkSaveFailed', 'Could not save the link.'), 'error');
            return;
        }
        this.view.render?.();
    }

    /** The same rule the server keeps: http or https, with [IP] allowed for the host. */
    static isWebAddress(value) {
        try {
            const parsed = new URL(String(value).replace('[IP]', 'host'));
            return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.host);
        } catch {
            return false;
        }
    }

    async _saveWebUI(value) {
        const name = this._name;
        const d = this.view.dash;
        if (!name || !d) return;
        const all = { ...(d.settings?.dockerWebUIs || {}) };
        if (value) all[name] = value;
        else delete all[name];
        const before = d.settings.dockerWebUIs;
        d.settings.dockerWebUIs = all;
        try {
            // saveSettings resolves false on a failed save rather than rejecting.
            if ((await d.saveSettings()) === false) throw new Error('not saved');
        } catch {
            d.settings.dockerWebUIs = before;
            d.showNotification?.(this.t('dockerWebUISaveFailed', 'Could not save the address.'), 'error');
            return;
        }
        d.showNotification?.(value
            ? this.t('dockerWebUISaved', 'Web UI address saved')
            : this.t('dockerWebUICleared', 'Back to the default address'), 'success', { duration: 2000 });
        // The list and the drawer read webui from the server, which now
        // answers with the new address; the drawer is rebuilt from that row
        // so its Open web UI button appears, goes or points anew.
        await this.view.loadAndRender?.();
        if (name !== this._name) return;
        const fresh = (this.view.containers || []).find((c) => c.name === name);
        if (fresh) this.open(fresh);
        else await this._loadDetail(name);
    }

    _renderVolumes(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        /*
         * One block per mount: where it appears in the container, then where
         * it comes from. A long path breaks after a slash, never mid-name.
         */
        const pathEl = (cls, value) => {
            const el = document.createElement('span');
            el.className = cls;
            String(value || '').split('/').forEach((part, i) => {
                if (i) el.append('/', document.createElement('wbr'));
                el.append(part);
            });
            return el;
        };
        (detail.mounts || []).forEach((m) => {
            const row = document.createElement('div');
            row.className = 'docker-volume-row';
            row.setAttribute('data-docker-mount', m.destination || '');
            const head = document.createElement('div');
            head.className = 'docker-volume-head';
            head.appendChild(pathEl('docker-volume-dest', m.destination));
            const tags = document.createElement('span');
            tags.className = 'docker-volume-tags';
            if (m.type) {
                const type = document.createElement('span');
                type.className = 'docker-volume-tag';
                type.textContent = m.type;
                tags.appendChild(type);
            }
            if (m.readOnly) {
                const ro = document.createElement('span');
                ro.className = 'docker-volume-tag docker-volume-readonly';
                ro.textContent = this.t('dockerFieldReadOnly', 'Read-only');
                tags.appendChild(ro);
            }
            head.appendChild(tags);
            const from = document.createElement('div');
            from.className = 'docker-volume-source';
            from.append(`${this.t('dockerMountFrom', 'from')} `, pathEl('', m.source || m.name));
            row.append(head, from);
            body.appendChild(row);
        });
    }

    _renderEnv(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        (detail.envNames || []).forEach((name) => {
            const row = document.createElement('div');
            row.className = 'docker-env-row';
            const label = document.createElement('code');
            label.className = 'docker-env-name';
            label.textContent = name;
            row.appendChild(label);

            const reveal = document.createElement('button');
            reveal.type = 'button';
            reveal.setAttribute('data-docker-env-reveal', name);
            reveal.className = 'config-btn config-btn--small docker-env-reveal';
            reveal.textContent = this.t('dockerEnvReveal', 'Show value');
            reveal.addEventListener('click', () => this._revealEnv(name, row, reveal));
            row.appendChild(reveal);

            body.appendChild(row);
        });
    }

    async _revealEnv(name, row, button) {
        button.disabled = true;
        const containerName = this._name;
        const data = await dockerDrawerFetchJSONAuth(
            dockerHostURL(`/api/docker/containers/${encodeURIComponent(containerName)}/env/${encodeURIComponent(name)}`)
        );
        if (containerName !== this._name || !row.isConnected) return;
        // A value that could not be read is not an empty one: say so, and
        // leave the button to try again.
        if (!data || typeof data.value !== 'string') {
            button.disabled = false;
            button.title = this.t('dockerEnvUnreadable', 'The value could not be read. Reading values needs the write token.');
            this.view.dash?.showNotification?.(button.title, 'error');
            return;
        }
        const value = document.createElement('code');
        value.setAttribute('data-docker-env-value', '');
        value.className = 'docker-env-value';
        value.textContent = data?.value ?? '';
        button.replaceWith(value);
    }

    /* ── Resources ─────────────────────────────────────────────────────── */

    _wireResources(els) {
        const body = els.sections.resources;
        body.replaceChildren();
        const cpu = document.createElement('div');
        cpu.className = 'docker-resource-row';
        const cpuLabel = document.createElement('span');
        cpuLabel.textContent = this.t('dockerColCpu', 'CPU');
        const cpuVal = document.createElement('span');
        cpuVal.setAttribute('data-docker-cpu', '');
        cpuVal.textContent = '—';
        cpu.append(cpuLabel, cpuVal);

        const mem = document.createElement('div');
        mem.className = 'docker-resource-row';
        const memLabel = document.createElement('span');
        memLabel.textContent = this.t('dockerSortMem', 'Memory');
        const memVal = document.createElement('span');
        memVal.setAttribute('data-docker-mem', '');
        memVal.textContent = '—';
        mem.append(memLabel, memVal);

        // What the container wrote, from the last background measurement.
        const size = document.createElement('div');
        size.className = 'docker-resource-row';
        const sizeLabel = document.createElement('span');
        sizeLabel.textContent = this.t('dockerFieldSize', 'Size');
        const sizeVal = document.createElement('span');
        sizeVal.setAttribute('data-docker-size', '');
        sizeVal.textContent = window.DashboardDocker.formatSize(this._summary?.size);
        size.append(sizeLabel, sizeVal);

        // Network and disk, as rates: the sampler's last reading, since a
        // rate needs two -- a dash until there is one.
        const ioRow = (label, attr) => {
            const row = document.createElement('div');
            row.className = 'docker-resource-row';
            const name = document.createElement('span');
            name.textContent = label;
            const val = document.createElement('span');
            val.setAttribute(attr, '');
            val.textContent = '—';
            row.append(name, val);
            return [row, val];
        };
        const [net, netVal] = ioRow(this.t('dockerFieldNetwork', 'Network'), 'data-docker-net');
        const [disk, diskVal] = ioRow(this.t('dockerFieldDiskIO', 'Disk I/O'), 'data-docker-diskio');

        // The last hour, under the figures: filled by _renderCharts once the
        // first answer with history lands.
        const charts = document.createElement('div');
        charts.className = 'docker-charts';
        charts.setAttribute('data-docker-charts', '');

        // What Glances recorded about it, when Config → Glances says it is the same machine.
        const glances = document.createElement('div');
        glances.className = 'docker-glances';
        glances.hidden = true;
        body.append(cpu, mem, size, net, disk, charts, glances);
        void this._mountGlances(glances);
        els.netEl = netVal;
        els.diskIoEl = diskVal;
        els.cpuEl = cpuVal;
        els.memEl = memVal;
        els.sizeEl = sizeVal;
        els.chartsEl = charts;
    }

    /** Glances' own record of this container, drawn under the figures; nothing when the two are not one machine. */
    async _mountGlances(host) {
        const dash = this.view.dash;
        // The link is with this machine's Docker: a name it shares with a container elsewhere is another container.
        if (!dash?.glancesStatus?.configured || !this._name || this.view.isRemote()) return;
        try {
            await window.LazyScript.loadScriptOnce('js/dashboard/dashboard-glances-embed.js', 'dashboardGlancesEmbed',
                () => typeof window.DashboardGlancesEmbed !== 'undefined');
            await window.DashboardGlancesEmbed.mount(host, {
                dash, dockerName: this._name, t: (key, fallback, params) => this.view.t(key, fallback, params),
            });
        } catch {
            /* the figures above stand on their own */
        }
    }

    _startResourcePolling() {
        this._stopResourcePolling();
        this._statsBeat = 0;
        this._history = null;
        // Each beat is a stats call to the daemon: none while the tab is hidden.
        // One at a time. The daemon holds a stats call for a second or two for
        // its second reading; on a busy host that ran past the 2 s beat, calls
        // piled up, and an older answer landing later drew over a newer one.
        const tick = () => {
            if (document.visibilityState !== 'visible') return;
            if (this._statsInflight) return;
            this._statsInflight = true;
            void this._loadStats().finally(() => { this._statsInflight = false; });
        };
        tick();
        this._statsTimer = setInterval(tick, 2000);
    }

    _stopResourcePolling() {
        if (this._statsTimer) {
            clearInterval(this._statsTimer);
            this._statsTimer = null;
        }
    }

    async _loadStats() {
        const name = this._name;
        if (!name) return;
        const els = this._els;
        /*
         * The hour moves once every thirty seconds on the server, so it is
         * asked for on the first beat and every fifteenth after -- the beats
         * between only need the figures, which also become the chart's "now".
         */
        this._statsBeat = (this._statsBeat || 0) + 1;
        const withHistory = this._statsBeat % 15 === 1 || this._history?.name !== name;
        const query = withHistory ? '?history=1' : '';
        const data = await dockerDrawerFetchJSON(dockerHostURL(`/api/docker/containers/${encodeURIComponent(name)}/stats${query}`));
        if (name !== this._name || els !== this._els || !this._els) return;
        if (this._els.cpuEl) this._els.cpuEl.textContent = dockerFormatCpu(data?.cpuPercent);
        if (this._els.memEl) {
            this._els.memEl.textContent = `${dockerFormatBytes(data?.memoryUsed)} / ${dockerFormatBytes(data?.memoryLimit)}`;
        }
        if (withHistory && data) {
            this._history = { name, enabled: data.historyEnabled !== false, points: Array.isArray(data.history) ? data.history : [] };
        }
        if (this._history?.name === name && data) {
            this._renderIO();
            this._renderCharts(data);
        }
    }

    /** Network and disk from the newest sampled point: rates need two readings. */
    _renderIO() {
        const last = this._history?.enabled ? this._history.points[this._history.points.length - 1] : null;
        const rate = (v) => (v > 0 ? `${dockerFormatBytes(v)}/s` : '0 B/s');
        if (this._els?.netEl) {
            this._els.netEl.textContent = last
                ? this.t('dockerNetRates', '↓ {in} · ↑ {out}', { in: rate(last.netIn), out: rate(last.netOut) })
                : '—';
        }
        if (this._els?.diskIoEl) {
            this._els.diskIoEl.textContent = last
                ? this.t('dockerDiskRates', 'read {read} · write {write}', { read: rate(last.diskRead), write: rate(last.diskWrite) })
                : '—';
        }
    }

    /*
     * The last hour, under the figures: four charts sharing one cursor.
     *
     * Drawn with uPlot through NdChart (shared/nd-chart.js), which brings the
     * hover, a drag to zoom, the arrow keys and a table for a screen reader.
     * Both are fetched the first time the tab is opened; until they are there
     * -- or if they cannot be -- the charts are the plain SVG they always were.
     */
    _renderCharts(now) {
        const host = this._els?.chartsEl;
        if (!host) return;
        const { enabled, points } = this._history;
        const note = (text) => {
            this._destroyCharts();
            host.replaceChildren();
            const p = document.createElement('p');
            p.className = 'docker-chart-note';
            p.setAttribute('data-docker-chart-note', '');
            p.textContent = text;
            host.appendChild(p);
        };
        if (!enabled) {
            note(this.t('dockerChartsOff', 'History is off — switch it on in Config → Containers.'));
            return;
        }
        const nowMs = Date.now();
        const series = points.concat([{ t: nowMs, cpu: Number(now.cpuPercent) || 0, mem: Number(now.memoryUsed) || 0 }]);
        if (points.length < 2) {
            note(this.t('dockerChartsCollecting', 'Collecting — the chart fills in over the next minutes.'));
            return;
        }
        const defs = [
            ['cpu', this.t('dockerChartCpu', 'CPU · last hour'), series, (p) => p.cpu, (v) => dockerFormatCpu(v)],
            ['mem', this.t('dockerChartMemory', 'Memory · last hour'), series, (p) => p.mem, (v) => dockerFormatBytes(v)],
            // In and out together, read and written together: one line each,
            // the split is in the figures above. Sampled points only -- the
            // figure "now" has no rate of its own.
            ['net', this.t('dockerChartNetwork', 'Network · last hour'), points,
                (p) => (p.netIn || 0) + (p.netOut || 0), (v) => `${dockerFormatBytes(v)}/s`],
            ['disk', this.t('dockerChartDiskIO', 'Disk I/O · last hour'), points,
                (p) => (p.diskRead || 0) + (p.diskWrite || 0), (v) => `${dockerFormatBytes(v)}/s`],
        ];
        if (!(window.NdChart?.chart && window.uPlot) && !this._chartsFailed) {
            // Still arriving: drawn when it has, rather than as SVG first and
            // then again a moment later.
            this._ensureCharts();
            const name = this._name;
            this._chartsLoading?.then(() => {
                if (this._name === name && this._els && this._history) this._renderCharts(now);
            });
            return;
        }
        if (this._chartsFailed) {
            this._destroyCharts();
            host.replaceChildren(...defs.map(([key, title, list, valueOf, format]) =>
                this._chart(key, title, list, valueOf, format, nowMs)));
            return;
        }
        // Another container, or the plain charts from before uPlot arrived:
        // start the four over rather than updating someone else's.
        if (this._chartsFor !== this._name || !host.querySelector('[data-nd-chart]')) {
            this._destroyCharts();
            host.replaceChildren();
            this._chartsFor = this._name;
        }
        this._charts = this._charts || {};
        for (const [key, title, list, valueOf, format] of defs) {
            const values = list.map(valueOf);
            const peak = this.t('dockerChartPeak', 'peak {value}', { value: format(Math.max(...values, 0)) });
            const spec = {
                x: list.map((p) => p.t / 1000),
                series: [{ label: title, values, color: '--accent-primary', format }],
                format: { x: 'time', y: format, tick: (v) => dockerShortFigure(v) },
                scales: { y: { range: (u, min, max) => [0, max > 0 ? max * 1.15 : 1] } },
                sync: 'docker-drawer',
                summary: `${title}, ${peak}`,
                height: 96,
                axisWidth: 40,
            };
            let entry = this._charts[key];
            if (!entry) {
                const fig = document.createElement('figure');
                fig.className = 'docker-chart';
                fig.setAttribute('data-docker-chart', key);
                fig.setAttribute('data-nd-chart', '');
                const head = document.createElement('figcaption');
                head.className = 'docker-chart-head';
                const name = document.createElement('span');
                name.textContent = title;
                const top = document.createElement('span');
                top.className = 'docker-chart-peak';
                head.append(name, top);
                const plot = document.createElement('div');
                fig.append(head, plot);
                host.appendChild(fig);
                entry = { top, handle: window.NdChart.chart(plot, spec) };
                this._charts[key] = entry;
            } else {
                entry.handle.update(spec);
            }
            entry.top.textContent = peak;
        }
    }

    /** NdChart and uPlot, fetched once; a failure leaves the plain charts. */
    _ensureCharts() {
        if (this._chartsLoading || this._chartsFailed) return;
        this._chartsLoading = window.LazyScript.loadScriptOnce('js/shared/nd-chart.js', 'ndChart',
            () => typeof window.NdChart !== 'undefined')
            .then(() => window.NdChart.load())
            .catch(() => { this._chartsFailed = true; });
    }

    _destroyCharts() {
        Object.values(this._charts || {}).forEach((entry) => entry.handle.destroy());
        this._charts = {};
        this._chartsFor = null;
    }

    _chart(key, title, series, valueOf, format, nowMs) {
        const W = 300;
        const H = 56;
        const start = nowMs - 3_600_000;
        const values = series.map(valueOf);
        const peak = Math.max(...values, 0);
        const top = peak > 0 ? peak * 1.15 : 1;
        const xy = series.map((p) => {
            const x = Math.max(0, Math.min(W, ((p.t - start) / 3_600_000) * W));
            const y = H - (valueOf(p) / top) * (H - 2);
            return [x.toFixed(1), y.toFixed(1)];
        });
        const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
        const area = `${line} L${xy[xy.length - 1][0]} ${H} L${xy[0][0]} ${H} Z`;

        const wrap = document.createElement('figure');
        wrap.className = 'docker-chart';
        wrap.setAttribute('data-docker-chart', key);
        const head = document.createElement('figcaption');
        head.className = 'docker-chart-head';
        const name = document.createElement('span');
        name.textContent = title;
        const top_ = document.createElement('span');
        top_.className = 'docker-chart-peak';
        top_.textContent = this.t('dockerChartPeak', 'peak {value}', { value: format(peak) });
        head.append(name, top_);

        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.setAttribute('class', 'docker-chart-svg');
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', `${title}, ${top_.textContent}`);
        const fill = document.createElementNS(ns, 'path');
        fill.setAttribute('class', 'docker-chart-area');
        fill.setAttribute('d', area);
        const stroke = document.createElementNS(ns, 'path');
        stroke.setAttribute('class', 'docker-chart-line');
        stroke.setAttribute('d', line);
        stroke.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.append(fill, stroke);

        const axis = document.createElement('div');
        axis.className = 'docker-chart-axis';
        const from = document.createElement('span');
        from.textContent = this.t('dockerChartFrom', '−60 min');
        const to = document.createElement('span');
        to.textContent = this.t('dockerChartNow', 'now');
        axis.append(from, to);

        wrap.append(head, svg, axis);
        return wrap;
    }

    /* ── Logs ──────────────────────────────────────────────────────────── */

    _wireLogs(els) {
        const body = els.sections.logs;
        body.replaceChildren();

        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.setAttribute('data-docker-logs-refresh', '');
        refresh.className = 'config-btn config-btn--small docker-logs-refresh';
        refresh.textContent = this.t('dockerLogsRefresh', 'Refresh');
        refresh.addEventListener('click', () => void this._loadLogs());
        body.appendChild(refresh);

        // The quick look stays here; reading, following and searching happen in
        // the logs window.
        const open = document.createElement('button');
        open.type = 'button';
        open.setAttribute('data-docker-logs-open', '');
        open.className = 'config-btn config-btn--small docker-logs-refresh';
        open.textContent = this.t('dockerLogsOpen', 'Open logs window');
        open.addEventListener('click', () => this.view.openLogs?.(this._summary || this._name));
        body.appendChild(open);

        const pre = document.createElement('pre');
        pre.setAttribute('data-docker-logs', '');
        pre.className = 'docker-logs';
        body.appendChild(pre);

        els.logsEl = pre;
    }

    async _loadLogs() {
        const name = this._name;
        if (!name) return;
        const els = this._els;
        const data = await dockerDrawerFetchJSONAuth(dockerHostURL(`/api/docker/containers/${encodeURIComponent(name)}/logs?tail=${this.logLines()}`));
        if (name !== this._name || els !== this._els || !this._els?.logsEl) return;
        // A log that could not be read says so, rather than looking empty.
        this._els.logsEl.textContent = Array.isArray(data?.lines)
            ? data.lines.join('\n')
            : this.t('dockerLogsUnreachable', 'The log could not be reached.');
    }

    /* ── Updates ───────────────────────────────────────────────────────── */

    /*
     * Where the container's image stands, the reader's say over it (skip the
     * version on offer, hold updates), what updates did, and a way back from
     * the last one while its previous image is still on the host.
     */
    _renderUpdates(body, detail) {
        if (!body || !detail) return;
        body.replaceChildren();
        const u = detail.update || {};
        // Skip, hold, rollback and the history are this install's own, for this host.
        const remoteHost = Boolean(window.dockerActiveHost?.());
        const control = this.view.status?.control === true && !detail.self && !remoteHost;
        const actions = this.view.actions;

        const status = document.createElement('p');
        status.className = 'docker-updates-status';
        status.setAttribute('data-docker-updates-status', '');
        const texts = {
            available: this.t('dockerUpdatesAvailable', 'A newer image is available.'),
            skipped: this.t('dockerUpdatesSkipped', 'A newer image is available; this version is skipped.'),
            held: this.t('dockerUpdatesHeld', 'A newer image is available; updates are held.'),
            current: this.t('dockerUpdatesCurrent', 'Up to date.'),
        };
        let text = texts[u.status] || this.t('dockerUpdatesUnknown', 'Not known — no check has compared this image yet.');
        // Pulled already, not yet recreated: there is no version on offer to
        // skip, only a container to put on the image that is here.
        if (u.recreate && u.status === 'available') {
            text = this.t('dockerUpdatesRecreate', 'A newer image is already on this host; updating recreates the container on it.');
        }
        if (u.held && u.status !== 'held') text += ` ${this.t('dockerUpdatesHeldNote', 'Updates are held.')}`;
        // Another host: the check is nextDash's, the updating is not.
        if (remoteHost && (u.status === 'available' || u.recreate)) {
            text = this.t('dockerUpdatesRemote', 'A newer image is available. Update it on that host: nextDash only shows the state.');
        }
        status.textContent = text;
        body.appendChild(status);

        // Automatic updates: this container, in the nightly window set in
        // Config -> Containers, with a rollback if it does not keep running.
        if (control && !window.dockerActiveHost?.()) {
            const d = this.view.dash;
            const from = String(d.settings?.dockerAutoUpdateFrom ?? 3).padStart(2, '0');
            const to = String(d.settings?.dockerAutoUpdateTo ?? 5).padStart(2, '0');
            const wrap = document.createElement('label');
            wrap.className = 'docker-auto-update';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.setAttribute('data-docker-auto-update', '');
            box.checked = this.view.isAutoUpdated(detail);
            box.addEventListener('change', async () => {
                const ok = await this.view.setAutoUpdate([detail.name], box.checked);
                if (!ok) box.checked = !box.checked;
            });
            const text = document.createElement('span');
            text.textContent = this.t('dockerAutoUpdateLabel', 'Update automatically');
            const note = document.createElement('small');
            note.className = 'docker-auto-update-note';
            note.textContent = d.settings?.dockerUpdateInterval && d.settings.dockerUpdateInterval !== 'off'
                ? this.t('dockerAutoUpdateNote', 'Between {from}:00 and {to}:00, when a check finds a newer image. Rolled back if it stops, restarts or turns unhealthy within 5 minutes.', { from, to })
                : this.t('dockerAutoUpdateNeedsCheck', 'Needs the update check on in Config → Containers: it is what finds a newer image.');
            wrap.append(box, text, note);
            body.appendChild(wrap);
        }

        const summary = this._summary?.name === detail.name ? { ...this._summary, ...detail } : detail;
        const button = (choice, label, primary = false) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `config-btn config-btn--small${primary ? ' config-btn--primary' : ''}`;
            b.setAttribute('data-docker-update-choice', choice);
            b.textContent = label;
            b.addEventListener('click', () => void actions?.choose(summary, choice));
            return b;
        };
        if (control) {
            const row = document.createElement('div');
            row.className = 'docker-updates-actions';
            if (u.status === 'available' && !u.recreate) row.appendChild(button('skip', this.t('dockerUpdateSkip', 'Skip this version')));
            if (u.skippedDigest) row.appendChild(button('unskip', this.t('dockerUpdateUnskip', 'Undo skip')));
            row.appendChild(u.held
                ? button('unhold', this.t('dockerUpdateUnhold', 'Resume updates'))
                : button('hold', this.t('dockerUpdateHold', 'Hold updates')));
            if (detail.rollback) {
                const target = detail.rollback.toVersion || String(detail.rollback.toImageId || '').replace(/^sha256:/, '').slice(0, 12);
                const back = document.createElement('button');
                back.type = 'button';
                back.className = 'config-btn config-btn--small';
                back.setAttribute('data-docker-rollback', '');
                back.textContent = this.t('dockerRollbackTo', 'Roll back to {version}', { version: target });
                back.title = this.t('dockerRollbackHint', 'Undo the update of {date}', { date: dockerFormatDate(detail.rollback.at / 1000) });
                back.addEventListener('click', () => void actions?.rollback(summary, detail.rollback));
                row.appendChild(back);
            }
            body.appendChild(row);
        }

        if (remoteHost) return;
        const history = Array.isArray(detail.updateHistory) ? detail.updateHistory : [];
        const heading = document.createElement('p');
        heading.className = 'docker-field-label';
        heading.textContent = this.t('dockerUpdateHistory', 'History');
        body.appendChild(heading);
        if (!history.length) {
            const none = document.createElement('p');
            none.className = 'docker-changes-empty';
            none.textContent = this.t('dockerUpdateHistoryNone', 'No updates from here yet.');
            body.appendChild(none);
            return;
        }
        const short = (id) => String(id || '').replace(/^sha256:/, '').slice(0, 12);
        const list = document.createElement('ul');
        list.className = 'docker-update-history';
        list.setAttribute('data-docker-update-history', '');
        history.forEach((e) => {
            const li = document.createElement('li');
            li.setAttribute('data-kind', e.kind);
            const what = document.createElement('span');
            what.className = 'docker-update-history-what';
            const verb = e.kind === 'rollback'
                ? this.t('dockerUpdateHistoryRolledBack', 'Rolled back')
                : this.t('dockerUpdateHistoryUpdated', 'Updated');
            what.textContent = `${verb} ${e.fromVersion || short(e.fromImageId)} → ${e.toVersion || short(e.toImageId)}`;
            const when = document.createElement('span');
            when.className = 'docker-health-when';
            when.textContent = dockerFormatDate(e.at / 1000);
            li.append(what, when);
            list.appendChild(li);
        });
        body.appendChild(list);
    }

    /* ── Timeline ──────────────────────────────────────────────────────── */

    /*
     * What happened to the container, newest first: starts and stops,
     * crashes with their exit code, health changes, pauses, and the updates
     * and rollbacks. Recorded by the server from Docker's events; asked for
     * when the part is opened.
     */
    _wireTimeline(els) {
        const acc = els.sections.timeline?.closest('[data-slp-acc]');
        if (!acc) return;
        // The timeline is written from this install's own event watcher.
        acc.hidden = Boolean(window.dockerActiveHost?.());
        if (acc.hidden) return;
        const load = () => {
            if (this._timelineLoaded || !acc.open) return;
            this._timelineLoaded = true;
            void this._loadTimeline();
        };
        acc.addEventListener('toggle', load);
        load();
    }

    async _loadTimeline() {
        const name = this._name;
        if (!name) return;
        const els = this._els;
        const data = await dockerDrawerFetchJSON(`/api/docker/containers/${encodeURIComponent(name)}/timeline`);
        if (name !== this._name || els !== this._els || !this._els?.sections.timeline) return;
        this._renderTimeline(this._els.sections.timeline, data);
    }

    _renderTimeline(body, data) {
        body.replaceChildren();
        const entries = Array.isArray(data?.entries) ? data.entries : [];
        if (!entries.length) {
            const none = document.createElement('p');
            none.className = 'docker-changes-empty';
            none.textContent = data
                ? this.t('dockerTimelineNone', 'Nothing recorded yet. nextDash writes down what happens from now on.')
                : this.t('dockerTimelineFailed', 'The timeline could not be read.');
            body.appendChild(none);
            return;
        }
        const words = {
            start: [this.t('dockerTimelineStart', 'Started'), 'good'],
            stop: [this.t('dockerTimelineStop', 'Stopped'), 'muted'],
            exit: [this.t('dockerTimelineExit', 'Exited on its own'), 'muted'],
            crash: [this.t('dockerTimelineCrash', 'Crashed'), 'bad'],
            'restart-loop': [this.t('dockerTimelineLoop', 'Kept restarting'), 'bad'],
            'update-interrupted': [this.t('dockerTimelineInterrupted', 'Update cut off'), 'warn'],
            unhealthy: [this.t('dockerTimelineUnhealthy', 'Turned unhealthy'), 'bad'],
            healthy: [this.t('dockerTimelineHealthy', 'Healthy again'), 'good'],
            pause: [this.t('dockerTimelinePause', 'Paused'), 'warn'],
            unpause: [this.t('dockerTimelineUnpause', 'Resumed'), 'good'],
            update: [this.t('dockerTimelineUpdate', 'Updated'), 'accent'],
            rollback: [this.t('dockerTimelineRollback', 'Rolled back'), 'warn'],
        };
        const list = document.createElement('ol');
        list.className = 'docker-timeline';
        entries.forEach((e) => {
            const [label, tone] = words[e.kind] || [e.kind, 'muted'];
            const li = document.createElement('li');
            li.className = 'docker-timeline-entry';
            li.setAttribute('data-docker-timeline-entry', '');
            li.setAttribute('data-kind', e.kind);
            li.setAttribute('data-tone', tone);
            const dot = document.createElement('span');
            dot.className = 'docker-timeline-dot';
            dot.setAttribute('aria-hidden', 'true');
            const what = document.createElement('span');
            what.className = 'docker-timeline-what';
            what.textContent = e.detail ? `${label} — ${e.detail}` : label;
            const when = document.createElement('time');
            when.className = 'docker-health-when';
            when.dateTime = new Date(e.at).toISOString();
            when.textContent = dockerFormatDate(e.at / 1000);
            li.append(dot, what, when);
            list.appendChild(li);
        });
        body.appendChild(list);
    }

    /* ── Health ────────────────────────────────────────────────────────── */

    /*
     * The healthcheck's last checks, newest first. Only a container with a
     * healthcheck has the part at all; the checks load when it is opened
     * (behind the write token, as logs are: a check's output is a command's).
     */
    _wireHealth(els, summary) {
        const acc = els.sections.health?.closest('[data-slp-acc]');
        if (!acc) return;
        els.healthAcc = acc;
        acc.addEventListener('toggle', () => {
            if (acc.open) this._maybeLoadHealth();
        });
        this._showHealth(Boolean(summary?.health));
    }

    _showHealth(has) {
        const acc = this._els?.healthAcc;
        if (!acc) return;
        acc.hidden = !has;
        if (has && acc.open) this._maybeLoadHealth();
    }

    _maybeLoadHealth() {
        if (this._healthLoaded || this._els?.healthAcc?.hidden) return;
        this._healthLoaded = true;
        void this._loadHealth();
    }

    async _loadHealth() {
        const name = this._name;
        if (!name) return;
        const els = this._els;
        const data = await dockerDrawerFetchJSONAuth(dockerHostURL(`/api/docker/containers/${encodeURIComponent(name)}/health`));
        if (name !== this._name || els !== this._els || !this._els?.sections.health) return;
        this._renderHealth(this._els.sections.health, data);
    }

    _renderHealth(body, data) {
        body.replaceChildren();
        if (!data) {
            const msg = document.createElement('p');
            msg.className = 'docker-changes-empty';
            msg.textContent = this.t('dockerHealthUnavailable', 'The checks could not be read.');
            body.appendChild(msg);
            return;
        }
        this._fieldRow(body, 'dockerFieldHealth', 'Health', data.status);
        if (data.failingStreak > 0) {
            this._fieldRow(body, 'dockerHealthFailingLabel', 'Failing',
                this.t('dockerHealthFailing', '{count} in a row', { count: data.failingStreak }));
        }
        if (data.command) {
            const label = document.createElement('div');
            label.className = 'docker-health-label';
            label.textContent = this.t('dockerHealthCommand', 'The check');
            const cmd = document.createElement('code');
            cmd.className = 'docker-health-command';
            cmd.setAttribute('data-docker-health-command', '');
            cmd.textContent = data.command;
            body.append(label, cmd);
        }
        const checks = Array.isArray(data.checks) ? data.checks : [];
        if (!checks.length) {
            const msg = document.createElement('p');
            msg.className = 'docker-changes-empty';
            msg.textContent = this.t('dockerHealthNoChecks', 'No checks have run yet.');
            body.appendChild(msg);
            return;
        }
        const recent = document.createElement('div');
        recent.className = 'docker-health-label';
        recent.textContent = this.t('dockerHealthRecent', 'Last checks');
        body.appendChild(recent);
        const list = document.createElement('ol');
        list.className = 'docker-health-checks';
        checks.forEach((check) => {
            const ok = check.exitCode === 0;
            const item = document.createElement('li');
            item.className = 'docker-health-check';
            item.setAttribute('data-docker-health-check', ok ? 'pass' : 'fail');
            const head = document.createElement('div');
            head.className = 'docker-health-check-head';
            const mark = document.createElement('span');
            mark.className = 'docker-health-mark';
            mark.textContent = ok ? '✓' : '✗';
            const when = document.createElement('span');
            when.className = 'docker-health-when';
            when.textContent = dockerFormatDate(check.start);
            head.append(mark, when);
            // The exit code after the time, so every time starts in one column.
            if (!ok) {
                const code = document.createElement('span');
                code.className = 'docker-health-exit';
                code.textContent = this.t('dockerHealthExit', 'exit {code}', { code: check.exitCode });
                head.appendChild(code);
            }
            item.appendChild(head);
            if (check.output) {
                const out = document.createElement('pre');
                out.className = 'docker-health-output';
                out.textContent = check.output;
                item.appendChild(out);
            }
            list.appendChild(item);
        });
        body.appendChild(list);
    }

    /* ── Changes ───────────────────────────────────────────────────────── */

    _wireChanges(els) {
        const body = els.sections.changes;
        body.replaceChildren();
        const list = document.createElement('div');
        list.setAttribute('data-docker-changes', '');
        list.className = 'docker-changes';
        body.appendChild(list);
        els.changesEl = list;
    }

    async _loadChanges() {
        const name = this._name;
        if (!name) return;
        const els = this._els;
        const data = await dockerDrawerFetchJSON(dockerHostURL(`/api/docker/containers/${encodeURIComponent(name)}/changelog`));
        if (name !== this._name || els !== this._els || !this._els?.changesEl) return;
        this._renderChanges(this._els.changesEl, data);
    }

    _renderChanges(list, data) {
        DockerDrawer.renderChanges(list, data, { t: (key, fallback) => this.t(key, fallback), summary: this._summary });
    }

    /**
     * The Changes list, drawn into `list`: the one renderer the drawer and the
     * Service overview share. `t(key, fallback)` answers the dashboard.* labels.
     */
    static renderChanges(list, data, { t, summary } = {}) {
        list.replaceChildren();
        const releases = Array.isArray(data?.releases) ? data.releases : [];

        if (!releases.length) {
            const msg = document.createElement('p');
            msg.className = 'docker-changes-empty';
            const reasons = {
                'rate-limited': ['dockerChangesRateLimited', 'GitHub is limiting requests right now; try again later.'],
                'auth-failed': ['dockerChangesAuthFailed', 'GitHub turned down the token set under Config → Containers; check or remove it there.'],
            };
            const [key, fallback] = reasons[data?.reason] || ['dockerNoChanges', 'No release notes found — the links below go to the project.'];
            msg.textContent = t(key, fallback);
            list.appendChild(msg);
        }

        releases.forEach((rel) => {
            const item = document.createElement('div');
            item.className = 'docker-release';

            const heading = document.createElement('div');
            heading.className = 'docker-release-heading';
            heading.textContent = rel.name || rel.tag || '';
            item.appendChild(heading);

            if (rel.published) {
                const meta = document.createElement('div');
                meta.className = 'docker-release-meta';
                meta.textContent = dockerFormatDate(rel.published);
                item.appendChild(meta);
            }

            item.appendChild(renderReleaseText(rel.body));
            list.appendChild(item);
        });

        const links = document.createElement('div');
        links.className = 'docker-changes-links';
        (Array.isArray(data?.links) ? data.links : []).forEach((link) => {
            const a = document.createElement('a');
            let href = link.url || '';
            if (link.kind === 'webui') href = window.DockerSearchIndex.webuiHref(href, summary);
            a.href = href;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.setAttribute('data-docker-link', link.kind);
            a.className = 'docker-changes-link';
            const labelKey = DOCKER_LINK_KEYS[link.kind] || 'dockerLinkSource';
            a.textContent = t(labelKey, link.kind);
            links.appendChild(a);
        });
        list.appendChild(links);
    }
}

window.DockerDrawer = DockerDrawer;
