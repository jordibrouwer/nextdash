'use strict';
/**
 * Starting, stopping, updating and removing containers from the Docker view.
 *
 * Which actions a container offers is decided in one place,
 * DockerSearchIndex.allowedActions(), so the drawer's buttons, the row keys and
 * the :docker palette can never disagree about what is possible. The server
 * checks all of it again: this only keeps the page from offering what would be
 * refused.
 *
 * Update and remove ask first; start, restart and pause do not, because each is
 * undone by pressing the key next to it.
 */
(function () {
    /**
     * The overlay's list for an update or rollback run: one row per
     * container, its steps as the server reports them, and a few log lines.
     * The running container is open; one that went well folds up, one that
     * failed stays open with the reason.
     */
    class DockerUpdateRun {
        static STEPS = {
            update: ['check', 'pull', 'compare', 'stop', 'rename', 'create', 'connect', 'start', 'remove'],
            rollback: ['check', 'tag', 'stop', 'rename', 'create', 'connect', 'start', 'remove'],
            // A compose stack's run (dashboard-docker-compose.js): the helper's steps.
            up: ['image', 'validate', 'run'],
            down: ['image', 'run'],
            pull: ['image', 'run'],
            restart: ['image', 'run'],
            // Pull and Up; named apart because `update` is the container update above.
            composeupdate: ['image', 'validate', 'pull', 'run'],
        };

        static LOG_LINES = 200;

        constructor(actions, action, containers) {
            this.actions = actions;
            this.action = action;
            this.rows = new Map();
            const host = window.ProgressOverlay?.detail?.();
            if (!host) return;
            const list = document.createElement('ol');
            list.className = 'docker-run';
            list.setAttribute('data-docker-run', '');
            containers.forEach((c) => list.appendChild(this.buildRow(c.name)));
            host.replaceChildren(list);
        }

        t(key, fallback, params) {
            return this.actions.t(key, fallback, params);
        }

        stepLabel(step) {
            const labels = {
                check: ['dockerStepCheck', 'Check the container'],
                pull: ['dockerStepPull', 'Pull the image'],
                compare: ['dockerStepCompare', 'Compare with the running image'],
                tag: ['dockerStepTag', 'Tag the previous image'],
                stop: ['dockerStepStop', 'Stop'],
                rename: ['dockerStepRename', 'Rename the old container'],
                create: ['dockerStepCreate', 'Create the new container'],
                connect: ['dockerStepConnect', 'Connect networks'],
                start: ['dockerStepStart', 'Start'],
                remove: ['dockerStepRemove', 'Remove the old container'],
                restore: ['dockerStepRestore', 'Put the previous container back'],
                image: ['dockerStepImage', 'Get the compose helper image'],
                validate: ['dockerStepValidate', 'Check the compose file'],
                run: this.action === 'down' ? ['dockerStepRunDown', 'Take the stack down']
                    : this.action === 'pull' ? ['dockerStepRunPull', 'Pull the images']
                        : this.action === 'restart' ? ['dockerStepRunRestart', 'Restart the services']
                            : ['dockerStepRunUp', 'Start the stack'],
                cleanup: ['dockerStepCleanup', 'Remove the helper'],
            };
            const [key, fallback] = labels[step] || [step, step];
            return this.t(key, fallback);
        }

        buildRow(name) {
            const item = document.createElement('li');
            item.className = 'docker-run-item';
            item.dataset.dockerRunItem = name;
            item.dataset.state = 'waiting';
            const head = document.createElement('button');
            head.type = 'button';
            head.className = 'docker-run-head';
            head.setAttribute('aria-expanded', 'false');
            const icon = document.createElement('span');
            icon.className = 'docker-run-icon';
            icon.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'docker-run-name';
            label.textContent = name;
            const status = document.createElement('span');
            status.className = 'docker-run-status';
            status.dataset.dockerRunStatus = '';
            status.textContent = this.t('dockerRunWaiting', 'Waiting');
            head.append(icon, label, status);
            const body = document.createElement('div');
            body.className = 'docker-run-body';
            body.hidden = true;
            const steps = document.createElement('ol');
            steps.className = 'docker-run-steps';
            (DockerUpdateRun.STEPS[this.action] || []).forEach((step) => steps.appendChild(this.buildStep(step)));
            const log = document.createElement('pre');
            log.className = 'docker-run-log';
            log.dataset.dockerRunLog = '';
            log.hidden = true;
            body.append(steps, log);
            head.addEventListener('click', () => this.toggle(name));
            item.append(head, body);
            this.rows.set(name, { item, head, status, body, steps, log, startedAt: 0 });
            return item;
        }

        buildStep(step) {
            const li = document.createElement('li');
            li.className = 'docker-run-step';
            li.dataset.step = step;
            li.dataset.state = 'pending';
            li.textContent = this.stepLabel(step);
            return li;
        }

        toggle(name, open) {
            const row = this.rows.get(name);
            if (!row) return;
            const next = open === undefined ? row.body.hidden : open;
            row.body.hidden = !next;
            row.head.setAttribute('aria-expanded', String(next));
        }

        begin(name) {
            const row = this.rows.get(name);
            if (!row) return;
            row.startedAt = Date.now();
            row.item.dataset.state = 'running';
            row.status.textContent = this.t('dockerRunStarting', 'Starting…');
            this.toggle(name, true);
            row.item.scrollIntoView?.({ block: 'nearest' });
        }

        event(name, ev) {
            const row = this.rows.get(name);
            if (!row) return;
            if (ev.type === 'step') {
                let li = row.steps.querySelector(`[data-step="${ev.step}"]`);
                if (!li) {
                    li = this.buildStep(ev.step);
                    row.steps.appendChild(li);
                }
                li.dataset.state = ev.state;
                if (ev.state === 'start') row.status.textContent = this.stepLabel(ev.step);
            } else if (ev.type === 'log' && ev.text) {
                const at = new Date(ev.at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                this.appendLog(row, `${at}  ${ev.text}`);
            }
        }

        appendLog(row, line) {
            row.log.hidden = false;
            const lines = row.log.textContent ? row.log.textContent.split('\n') : [];
            lines.push(line);
            row.log.textContent = lines.slice(-DockerUpdateRun.LOG_LINES).join('\n');
            row.log.scrollTop = row.log.scrollHeight;
        }

        end(name, { ok, phase, text } = {}) {
            const row = this.rows.get(name);
            if (!row) return;
            const seconds = Math.max(1, Math.round((Date.now() - row.startedAt) / 1000));
            // A step left running when the answer came was the one that broke.
            row.steps.querySelectorAll('[data-state="start"]').forEach((li) => { li.dataset.state = ok ? 'done' : 'fail'; });
            if (ok) {
                row.item.dataset.state = phase === 'already-current' ? 'current' : 'done';
                row.status.textContent = phase === 'already-current'
                    ? this.t('dockerRunAlreadyCurrent', 'Already current')
                    : this.t('dockerRunDone', 'Done in {seconds} s', { seconds });
                row.steps.querySelectorAll('[data-state="pending"]').forEach((li) => { li.dataset.state = 'skip'; });
                this.toggle(name, false);
                return;
            }
            row.item.dataset.state = 'fail';
            row.status.textContent = this.t('dockerRunFailed', 'Failed');
            if (text) {
                const error = document.createElement('p');
                error.className = 'docker-run-error';
                error.textContent = text;
                row.body.insertBefore(error, row.log);
            }
            this.toggle(name, true);
        }
    }

    class DockerActions {
        constructor(view) {
            this.view = view;
        }

        t(key, fallback, params) {
            return this.view.t(`dashboard.${key}`, fallback, params);
        }

        /** The host an action is for: '' is this machine. Read when it is chosen, never after an await. */
        activeHost() {
            return window.dockerActiveHost?.() || '';
        }

        isBusy(name, host = this.activeHost()) {
            return this.view.busy.has(this.view.busyKey(name, host));
        }

        allowed(container) {
            return window.DockerSearchIndex?.allowedActions?.(container, this.view.status?.control === true) || [];
        }

        /** Running, paused or restarting: what a remove has to stop first. */
        static isUp(c) {
            return ['running', 'paused', 'restarting'].includes(c?.state);
        }

        /**
         * Whether remove can be offered: a stopped container as it is, a
         * running one by stopping it first (runBulk). Never nextDash's own.
         */
        canRemove(c) {
            return Boolean(c) && !c.self && this.view.status?.control === true;
        }

        /** Remove one container: straight away when stopped, through runBulk when it runs. */
        removeOne(c, via) {
            if (this.allowed(c).includes('remove')) return this.run('remove', c, { via });
            return this.runBulk('remove', [c], { via });
        }

        label(action) {
            const labels = {
                start: ['dockerActionStart', 'Start'],
                stop: ['dockerActionStop', 'Stop'],
                restart: ['dockerActionRestart', 'Restart'],
                pause: ['dockerActionPause', 'Pause'],
                unpause: ['dockerActionUnpause', 'Resume'],
                up: ['dockerActionUp', 'Up'],
                down: ['dockerActionDown', 'Down'],
                pull: ['dockerActionPull', 'Pull'],
                update: ['dockerActionUpdate', 'Update'],
                remove: ['dockerActionRemove', 'Remove'],
                rollback: ['dockerActionRollback', 'Roll back'],
            };
            const [key, fallback] = labels[action] || [action, action];
            return this.t(key, fallback);
        }

        /** The buttons for the drawer header; a note instead for the own container. */
        renderButtons(host, container) {
            host.replaceChildren();
            if (container?.self) {
                const note = document.createElement('p');
                note.className = 'docker-self-note';
                note.textContent = this.t('dockerSelfNote', 'This container runs nextDash; update it from your Docker host.');
                host.appendChild(note);
                return;
            }
            this.allowed(container).forEach((action) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'docker-action-btn';
                btn.setAttribute('data-docker-action', action);
                if (action === 'update' && container.update?.status === 'available') {
                    btn.classList.add('docker-action-btn--primary');
                }
                if (action === 'remove') btn.classList.add('docker-action-btn--danger');
                btn.textContent = this.label(action);
                btn.disabled = this.isBusy(container.name);
                btn.addEventListener('click', () => { void this.run(action, container, { via: 'drawer' }); });
                host.appendChild(btn);
            });
        }

        async confirm(action, container) {
            const modal = window.AppModal;
            if (action === 'update') {
                const version = container.version || container.tag || '';
                const message = this.t('dockerConfirmUpdateBody',
                    'Update {name}{version} to the newest image? The container is recreated with the same settings.',
                    { name: container.name, version: version ? ` (${version})` : '' });
                if (typeof modal?.confirm !== 'function') return window.confirm(message);
                return Boolean(await modal.confirm({
                    title: this.t('dockerConfirmUpdateTitle', 'Update container'),
                    message,
                    confirmText: this.label('update'),
                    cancelText: this.t('dockerCancel', 'Cancel'),
                }));
            }
            // Config -> Containers can ask for stop and restart as well.
            if ((action === 'stop' || action === 'restart')
                    && this.view.dash?.settings?.dockerConfirmStopRestart === true) {
                const message = this.t(action === 'stop' ? 'dockerConfirmStopBody' : 'dockerConfirmRestartBody',
                    action === 'stop' ? 'Stop {name}?' : 'Restart {name}?', { name: container.name });
                if (typeof modal?.confirm !== 'function') return window.confirm(message);
                return Boolean(await modal.confirm({
                    title: this.label(action),
                    message,
                    confirmText: this.label(action),
                    cancelText: this.t('dockerCancel', 'Cancel'),
                }));
            }
            if (action === 'remove') {
                const message = this.t('dockerConfirmRemoveBody',
                    'Remove {name}? Its volumes and image stay.', { name: container.name });
                if (typeof modal?.confirm !== 'function') return window.confirm(message);
                return Boolean(await modal.confirm({
                    title: this.t('dockerConfirmRemoveTitle', 'Remove container'),
                    message,
                    confirmText: this.label('remove'),
                    cancelText: this.t('dockerCancel', 'Cancel'),
                    confirmClass: 'danger',
                }));
            }
            return true;
        }

        /**
         * One analytics event per action the reader took, sent where the
         * action is taken rather than in send(): a bulk run of twelve is one
         * event with a count, not twelve. Only fixed words go out -- the
         * action, how it went and where it came from -- never a container's
         * name, image or address; umami-analytics.js buckets the count.
         */
        track(action, ok, via, extra) {
            window.nextdashTrack?.('docker-action', {
                action,
                result: ok ? 'ok' : 'fail',
                ...(via ? { via } : {}),
                ...(extra || {}),
            });
        }

        /**
         * `via` says where the action came from, for track(): 'row', 'drawer',
         * 'menu', 'palette', 'bulk' or 'key'. A refused or cancelled action
         * sends nothing: it was not taken.
         */
        async run(action, container, { confirm = true, via } = {}) {
            const host = this.activeHost();
            if (!container || !this.allowed(container).includes(action)) return { ok: false };
            if (this.isBusy(container.name, host)) {
                this.notify(this.t('dockerBusy', 'Another action is still running on this container.'), 'error');
                return { ok: false };
            }
            if (confirm && !(await this.confirm(action, container))) return { ok: false };
            const result = await this.send(action, container, { host });
            this.track(action, result.ok, via);
            return result;
        }

        /**
         * `quiet` is the bulk run's: it owns the overlay and the one notice at
         * the end, so a single container's overlay and error notice would
         * only talk over it. `host` is the one the action was chosen on; the
         * reader may be on another tab, or out of the view, by now.
         */
        async send(action, container, { quiet = false, run = null, host = this.activeHost() } = {}) {
            const name = container.name;
            const recreate = action === 'update' || action === 'rollback';
            const overlay = !quiet && recreate ? window.ProgressOverlay : null;
            this.view.setBusy(name, { update: 'pulling', rollback: 'recreating' }[action] || action, host);
            // An update or rollback says what it is doing, step by step, in the
            // overlay: a bulk run hands its own list in, a single one gets one.
            let progress = run;
            if (overlay) {
                overlay.show?.(action === 'rollback'
                    ? this.t('dockerRollingBackTitle', 'Rolling back {name}', { name })
                    : this.t('dockerUpdatingTitle', 'Updating {name}', { name }), '');
                progress = new DockerUpdateRun(this, action, [container]);
            }
            progress?.begin(name);
            const url = dockerHostURL(`/api/docker/containers/${encodeURIComponent(name)}/${action}`, host);
            let res = null;
            let body = null;
            try {
                if (recreate) {
                    ({ res, body } = await this.streamAction(`${url}?stream=1`, (ev) => {
                        progress?.event(name, ev);
                        if (ev.type === 'step' && ev.state === 'start') {
                            this.view.setBusy(name, ev.step === 'pull' ? 'pulling' : 'recreating', host);
                        }
                    }));
                } else {
                    res = await window.nextDashFetch(url, { method: 'POST' });
                    body = await res.json().catch(() => null);
                }
            } catch {
                res = null;
            } finally {
                this.view.setBusy(name, null, host);
            }
            window.DockerSearchIndex?.invalidate?.();

            // Gone already: a --rm container goes by itself once it stops, and
            // Docker says so with a 404, or that the removal is under way.
            const gone = action === 'remove' && res && !res.ok && ((res.status === 404 && body?.reason !== 'unknown-host')
                || /removal of container .* is already in progress/i.test(String(body?.message || '')));
            if ((!res || !res.ok) && !gone) {
                // The overlay holds the reason; a notice as well would say it twice.
                const text = await this.explain(res, body, { quiet: quiet || Boolean(overlay), host });
                progress?.end(name, { ok: false, text });
                overlay?.settle?.(text, this.t('dockerRunClose', 'Close'));
                return { ok: false, text };
            }
            // Its tick goes with it, or one made again under the name has it.
            if (action === 'remove' && host === this.activeHost()) this.view.multi?.delete(name);
            const phase = body?.update?.phase;
            let rolledBackText = '';
            if (phase === 'rolled-back') {
                const step = body.update.failedStep || '?';
                rolledBackText = action === 'rollback'
                    ? this.t('dockerRollbackRolledBack',
                        'The rollback of {name} failed at "{step}"; the container runs as before.', { name, step })
                    : this.t('dockerUpdateRolledBack',
                        'The update of {name} failed at "{step}"; the previous container is running again.', { name, step });
                if (!quiet && !overlay) this.notify(rolledBackText, 'error');
            }
            progress?.end(name, { ok: phase !== 'rolled-back', phase, text: rolledBackText });
            if (overlay) {
                if (phase === 'rolled-back') overlay.settle?.(rolledBackText, this.t('dockerRunClose', 'Close'));
                else if (action === 'rollback') overlay.finish?.(this.t('dockerRollbackDone', '{name} runs the previous image again.', { name }));
                else overlay.finish?.(phase === 'already-current'
                    ? this.t('dockerUpdateAlreadyCurrent', '{name} already runs the newest image.', { name })
                    : this.t('dockerUpdateDone', '{name} is up to date.', { name }));
            }
            await this.refreshAfter(host);
            // An update that put the old container back did not do what was asked.
            if (phase === 'rolled-back') return { ...body, ok: false, text: rolledBackText };
            return { ok: true, ...body };
        }

        /**
         * POST that answers in NDJSON (docker_progress.go): each step and log
         * line goes to onEvent as it arrives, and the last line is the answer
         * the route would have sent plainly. A refusal before the work starts
         * still comes back as plain JSON, and is read as such.
         */
        async streamAction(url, onEvent) {
            const res = await window.nextDashFetch(url, { method: 'POST' });
            const type = res.headers?.get?.('Content-Type') || '';
            if (!type.includes('ndjson') || !res.body?.getReader) {
                return { res, body: await res.json().catch(() => null) };
            }
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let result = null;
            const take = (line) => {
                if (!line.trim()) return;
                let ev = null;
                try { ev = JSON.parse(line); } catch { return; }
                if (ev.type === 'result') result = ev;
                else onEvent?.(ev);
            };
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let at = buffer.indexOf('\n');
                while (at >= 0) {
                    take(buffer.slice(0, at));
                    buffer = buffer.slice(at + 1);
                    at = buffer.indexOf('\n');
                }
            }
            take(buffer);
            // Cut off before the answer: what happened is not known.
            if (!result) return { res: null, body: null };
            return { res: { ok: result.status < 400, status: result.status }, body: result.body || null };
        }

        /** Reads the list again after an action, unless another host is on show by now. */
        async refreshAfter(host) {
            if (host !== this.activeHost()) return;
            await this.view.refreshContainers();
            if (host === this.activeHost()) this.view.drawerRefresh?.();
        }

        async explain(res, body, { quiet = false, host = this.activeHost() } = {}) {
            const reason = body?.reason;
            if (reason === 'docker-control-off') {
                // The setting changed under an open page: show the view as it
                // now is rather than a button that keeps failing. From the
                // palette, outside the view, there is nothing to repaint.
                window.DockerSearchIndex?.invalidate?.();
                if (this.view.isActiveView() && host === this.activeHost()) {
                    await this.view.loadAndRender();
                } else {
                    this.notify(this.t('dockerReadOnly', 'Read-only — set NEXTDASH_DOCKER_CONTROL=1 to manage containers.'), 'error');
                }
                return this.t('dockerReadOnly', 'Read-only — set NEXTDASH_DOCKER_CONTROL=1 to manage containers.');
            }
            const messages = {
                'docker-self': ['dockerSelfNote', 'This container runs nextDash; update it from your Docker host.'],
                busy: ['dockerBusy', 'Another action is still running on this container.'],
                running: ['dockerRemoveRunning', 'Stop the container before removing it.'],
                'no-rollback': ['dockerRollbackNone', 'There is no update to roll back.'],
                'old-image-gone': ['dockerRollbackImageGone', 'The previous image is no longer on this host, so there is nothing to go back to.'],
                'pinned-by-digest': ['dockerRollbackPinned', 'This container is pinned to an image digest; roll it back from your Docker host.'],
                'nothing-to-skip': ['dockerSkipNothing', 'There is no update on offer to skip.'],
                'prune-running': ['dockerPruneRunning', 'A clean-up on the Disk tab is still running; try again when it is done.'],
                'network-shared': ['dockerNetworkShared', '{containers} run inside this container\'s network and would be cut off. Update them together from your Docker host.'],
                'auto-remove': ['dockerAutoRemove', 'This container is removed when it stops (--rm), so it cannot be swapped for a new one here.'],
                'local-only': ['dockerComposeLocalOnly', 'Compose runs only on the local Docker host for now.'],
                'compose-invalid': ['dockerComposeInvalid', 'docker compose rejected the file, so nothing was started.'],
                'compose-failed': ['dockerComposeFailed', 'docker compose stopped with an error (exit code {code}).'],
                'compose-no-labels': ['dockerComposeNoLabelsRun', 'Docker recorded no compose file for this stack, so compose cannot run it.'],
                'compose-too-large': ['dockerComposeTooLargeSave', 'The file is over 1 MiB, which is more than nextDash saves.'],
                'compose-backup-failed': ['dockerComposeBackupFailed', 'The backup could not be written, so the file was not changed.'],
                'compose-home-unknown': ['dockerComposeHomeUnknown', 'The compose files use ~ or ${HOME}, and nextDash cannot tell which folder that is on the host. Set NEXTDASH_COMPOSE_HOME to the home folder of the user who owns the stack, or write the full path in the file.'],
                'compose-not-utf8': ['dockerComposeNotUtf8', 'This file is not UTF-8 text, so nextDash leaves it as it is. Convert it to UTF-8 to edit it here.'],
                'compose-stale': ['dockerComposeStale', 'The file changed on disk since it was opened.'],
                'pinned-by-id': ['dockerPinnedById', 'This container was made from an image id, not a name, so there is nothing to update it to.'],
            };
            const entry = messages[reason];
            const text = entry
                ? this.t(entry[0], entry[1], { containers: (body?.containers || []).join(', '), code: body?.exitCode ?? '?' })
                : (body?.message || this.t('dockerActionFailed', 'Docker did not do that.'));
            if (!quiet) this.notify(text, 'error');
            // A failed update may have left a container under another id or
            // none; the side panel shows what is there now.
            await this.refreshAfter(host);
            return text;
        }

        /**
         * Puts a container back on the image its last update replaced, after
         * asking. Not one of allowed(): the drawer offers it only when the
         * server says the previous image is still there.
         */
        async rollback(container, offer, { via = 'drawer' } = {}) {
            const host = this.activeHost();
            if (!container || this.view.status?.control !== true || container.self) return { ok: false };
            if (this.isBusy(container.name, host)) {
                this.notify(this.t('dockerBusy', 'Another action is still running on this container.'), 'error');
                return { ok: false };
            }
            const target = offer?.toVersion || String(offer?.toImageId || '').replace(/^sha256:/, '').slice(0, 12);
            const message = this.t('dockerConfirmRollbackBody',
                'Put {name} back on {version}? The container is recreated with the same settings, and the version it leaves is skipped.',
                { name: container.name, version: target });
            const modal = window.AppModal;
            const ok = typeof modal?.confirm === 'function'
                ? await modal.confirm({
                    title: this.t('dockerConfirmRollbackTitle', 'Roll back container'),
                    message,
                    confirmText: this.label('rollback'),
                    cancelText: this.t('dockerCancel', 'Cancel'),
                })
                : window.confirm(message);
            if (!ok) return { ok: false };
            const result = await this.send('rollback', container, { host });
            this.track('rollback', result.ok, via);
            return result;
        }

        /** Whether this container's notices are muted (Config → Containers → Notifications). */
        isMuted(container) {
            const muted = this.view.dash?.settings?.dockerNotifyMuted;
            return Array.isArray(muted) && muted.includes(container?.name);
        }

        /** Mute or unmute a container's notices; a setting, so no control is needed. */
        async toggleMute(container, { via } = {}) {
            // Muting is by name and watches this host's daemon only.
            if (!container?.name || window.dockerActiveHost?.()) return false;
            return this.setMuted([container], !this.isMuted(container), { via });
        }

        /**
         * Mute or unmute several containers' notices in one settings write --
         * the selection bar's Mute, and toggleMute's one. One write rather
         * than one per container: each save sends the whole settings object,
         * and six in flight at once could land in any order.
         */
        async setMuted(containers, muting, { via } = {}) {
            const d = this.view.dash;
            const names = (containers || []).map((c) => c?.name).filter(Boolean);
            if (!d?.settings || !names.length) return false;
            const before = Array.isArray(d.settings.dockerNotifyMuted) ? d.settings.dockerNotifyMuted : [];
            d.settings.dockerNotifyMuted = muting
                ? [...before, ...names.filter((n) => !before.includes(n))]
                : before.filter((n) => !names.includes(n));
            // saveSettings resolves false on a failed save (and says so itself)
            // rather than rejecting; either way the change did not happen.
            let saved = false;
            try {
                saved = (await d.saveSettings()) !== false;
            } catch {
                this.notify(this.t('dockerMuteFailed', 'The change could not be saved.'), 'error');
            }
            this.track(muting ? 'mute' : 'unmute', saved, via, via === 'bulk' ? { count: names.length } : null);
            if (!saved) {
                d.settings.dockerNotifyMuted = before;
                return false;
            }
            if (names.length === 1) {
                this.notify(muting
                    ? this.t('dockerMuted', 'No more notices about {name}.', { name: names[0] })
                    : this.t('dockerUnmuted', 'Notices about {name} are back on.', { name: names[0] }), 'success');
            } else {
                this.notify(muting
                    ? this.t('dockerBulkMuted', 'No more notices about {count} containers.', { count: names.length })
                    : this.t('dockerBulkUnmuted', 'Notices about {count} containers are back on.', { count: names.length }), 'success');
            }
            return true;
        }

        /** Skip the update on offer, hold updates, or undo either, for the container's image. */
        async choose(container, choice, { via = 'drawer' } = {}) {
            let res = null;
            let body = null;
            try {
                res = await window.nextDashFetch('/api/docker/updates/choice', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ image: container.image, choice }),
                });
                body = await res.json().catch(() => null);
            } catch {
                res = null;
            }
            this.track(choice, Boolean(res?.ok), via);
            if (!res || !res.ok) {
                await this.explain(res, body);
                return { ok: false };
            }
            window.DockerSearchIndex?.invalidate?.();
            await this.view.refreshContainers();
            this.view.drawerRefresh?.();
            return { ok: true };
        }

        /**
         * One action over a selection: stop and update ask once, listing the
         * names. The container that is nextDash itself never gets here --
         * allowed() offers it nothing -- so stopping a selection cannot stop
         * the page doing the stopping.
         */
        async runBulk(action, containers, { via = 'bulk' } = {}) {
            // Fixed for the whole run: leaving the view or switching tabs must
            // not send the rest of the list to another machine.
            const host = this.activeHost();
            let skipped = [];
            // An update of a selection takes only what has an update on offer:
            // the rest would be pulled for nothing and reported as updated.
            // A remove takes running ones too: they are stopped first, and the
            // question says so -- the daemon refuses to remove a running one.
            const targets = containers.filter((c) => (action === 'remove'
                ? this.canRemove(c)
                : this.allowed(c).includes(action))
                && !(action === 'update' && c.update?.status !== 'available'));
            if (action === 'update') {
                // What the reader skipped or held is left out by their own choice;
                // only the ones with nothing on offer are worth naming.
                const left = containers.filter((c) => !targets.includes(c) && this.allowed(c).includes('update')
                    && !['skipped', 'held'].includes(c.update?.status));
                if (!targets.length) {
                    this.notify(this.t('dockerBulkNoUpdates', 'None of the selected containers has an update on offer.'), 'info');
                    return null;
                }
                skipped = left.map((c) => c.name);
            }
            if (!targets.length) return null;
            if (action === 'stop' || action === 'update' || action === 'remove') {
                const names = targets.map((c) => c.name).join(', ');
                const running = action === 'remove' ? targets.filter((c) => DockerActions.isUp(c)) : [];
                const message = {
                    stop: () => this.t('dockerConfirmBulkStop', 'Stop {names}?', { names }),
                    update: () => [
                        this.t('dockerConfirmBulkUpdate', 'Update {names} to their newest images?', { names }),
                        skipped.length ? this.t('dockerConfirmBulkUpdateSkipped', 'No update on offer for {names}; left out.',
                            { names: skipped.join(', ') }) : '',
                    ].filter(Boolean).join(' '),
                    remove: () => [
                        this.t('dockerConfirmBulkRemove', 'Remove {names}? Their volumes and images stay.', { names }),
                        running.length ? this.t('dockerConfirmBulkRemoveRunning', '{names} still run; they are stopped first.',
                            { names: running.map((c) => c.name).join(', ') }) : '',
                    ].filter(Boolean).join(' '),
                }[action]();
                const ok = typeof window.AppModal?.confirm === 'function'
                    ? await window.AppModal.confirm({
                        title: action === 'remove' ? this.t('dockerConfirmBulkRemoveTitle', 'Remove containers') : this.label(action),
                        message,
                        confirmText: this.label(action),
                        cancelText: this.t('dockerCancel', 'Cancel'),
                        ...(action === 'remove' ? { confirmClass: 'danger' } : {}),
                    })
                    : window.confirm(message);
                if (!ok) return null;
            }
            // One at a time: updates pull images, and the daemon does better
            // with one pull than with six fighting for the same bandwidth. The
            // overlay counts them off, since six restarts are long enough to
            // look like nothing is happening; one that fails does not stop
            // the rest, which are what a bulk action is for.
            const overlay = window.ProgressOverlay;
            const progress = (done) => this.t('dockerBulkProgress', '{done} of {total}', { done, total: targets.length });
            this.view.setBulkRunning?.(true);
            overlay?.show?.(this.label(action), progress(0));
            const run = action === 'update' && overlay ? new DockerUpdateRun(this, action, targets) : null;
            let ok = 0;
            let failed = 0;
            let current = 0;
            const failures = [];
            try {
                for (let i = 0; i < targets.length; i += 1) {
                    overlay?.update?.(i, targets.length, progress(i));
                    let result = null;
                    try {
                        if (action === 'remove' && DockerActions.isUp(targets[i])) {
                            const stopped = await this.send('stop', targets[i], { quiet: true, host });
                            result = stopped?.ok ? await this.send('remove', targets[i], { quiet: true, host }) : stopped;
                        } else {
                            result = await this.send(action, targets[i], { quiet: true, run, host });
                        }
                    } catch {
                        result = null;
                    }
                    if (result?.ok) {
                        ok += 1;
                        if (result.update?.phase === 'already-current') current += 1;
                    } else {
                        failed += 1;
                        failures.push(result?.text
                            ? `${targets[i].name}: ${result.text}`
                            : `${targets[i].name}: ${this.t('dockerActionFailed', 'Docker did not do that.')}`);
                    }
                }
                if (!run) overlay?.finish?.(progress(targets.length));
            } catch {
                overlay?.hide?.();
            } finally {
                this.view.setBulkRunning?.(false);
            }
            this.track(action, failed === 0, via, { count: targets.length });
            const summary = [this.bulkResultText(action, ok - current, failed)];
            if (current) summary.push(this.t('dockerBulkAlreadyCurrent', '{count} already current', { count: current }));
            // The reasons ride along: a bare "1 failed" says nothing about which or why.
            const text = failures.length ? `${summary.join(', ')}. ${failures.join(' ')}` : summary.join(', ');
            // An update run stays on screen with its list, each failure under
            // its own name, until the reader closes it.
            if (run) overlay?.settle?.(summary.join(', '), this.t('dockerRunClose', 'Close'));
            this.notify(text, failed ? (ok ? 'info' : 'error') : 'success');
            return { ok, failed };
        }

        /** "3 restarted, 1 failed": what a bulk run did, in one line. */
        bulkResultText(action, ok, failed) {
            const done = {
                start: ['dockerBulkStarted', '{count} started'],
                stop: ['dockerBulkStopped', '{count} stopped'],
                restart: ['dockerBulkRestarted', '{count} restarted'],
                update: ['dockerBulkUpdated', '{count} updated'],
                remove: ['dockerBulkRemoved', '{count} removed'],
            }[action] || ['dockerBulkDone', '{count} done'];
            const parts = [this.t(done[0], done[1], { count: ok })];
            if (failed) parts.push(this.t('dockerBulkFailed', '{count} failed', { count: failed }));
            return parts.join(', ');
        }

        notify(message, type) {
            if (window.AppNotification?.show) {
                window.AppNotification.show(message, type);
            }
        }
    }

    window.DockerActions = DockerActions;
    window.DockerUpdateRun = DockerUpdateRun;
})();

/**
 * The right-click menu on a container row.
 *
 * Built on the same `.move-popover` surface as the bookmark row's menu, so it
 * looks and moves the same: arrow keys, Enter, Escape, a click outside. Every
 * entry is something the drawer or a row key already does -- this is one more
 * way in, not new behaviour.
 */
(function () {
    class DockerRowMenu {
        constructor(view) {
            this.view = view;
            this._cleanup = null;
        }

        t(key, fallback, params) {
            return this.view.t(`dashboard.${key}`, fallback, params);
        }

        close() {
            if (this._cleanup) this._cleanup();
        }

        /** Right-click on one of several ticked rows: the selection bar's actions. */
        bulkEntries() {
            const view = this.view;
            const actions = view.actions;
            const picked = view.checkedContainers();
            const control = view.status?.control === true;
            const icons = { start: '▶', stop: '■', restart: '↻', update: '⇡', remove: '✕' };
            const list = [];
            if (control) {
                ['start', 'stop', 'restart', 'update'].forEach((a) => {
                    if (picked.some((c) => actions?.allowed(c).includes(a))) list.push({ id: a, label: actions.label(a), icon: icons[a] });
                });
            }
            const mutable = picked.filter((c) => !c.self);
            if (mutable.length && !window.dockerActiveHost?.()) {
                const muting = mutable.some((c) => !actions?.isMuted(c));
                list.push(muting
                    ? { id: 'mute', label: this.t('dockerMenuMute', 'Mute notifications'), icon: '🔕', divider: list.length > 0 }
                    : { id: 'mute', label: this.t('dockerMenuUnmute', 'Unmute notifications'), icon: '🔔', divider: list.length > 0 });
            }
            list.push({ id: 'clear', label: this.t('inboxSelectionClear', 'Clear selection'), icon: '✕' });
            if (picked.some((c) => actions?.canRemove(c))) {
                list.push({ id: 'remove', label: actions.label('remove'), icon: icons.remove, key: '⌫', danger: true });
            }
            return list;
        }

        entries(c) {
            const actions = this.view.actions;
            const allowed = actions ? actions.allowed(c) : [];
            const keys = { start: 's', stop: 's', restart: 'r', pause: 'p', unpause: 'p', update: 'u', remove: 'D' };
            const icons = { start: '▶', stop: '■', restart: '↻', pause: '⏸', unpause: '▶', update: '⇡', remove: '✕' };
            const list = [{ id: 'open', label: this.t('dockerMenuDetails', 'Details'), icon: 'ⓘ', key: 'Enter' }];
            allowed.filter((a) => a !== 'remove').forEach((a) => {
                list.push({ id: a, label: actions.label(a), icon: icons[a], key: keys[a] });
            });
            list.push({ id: 'logs', label: this.t('dockerMenuLogs', 'Show logs'), icon: '≡', divider: true, key: 'L' });
            const webui = this.webuiFor(c);
            if (webui) list.push({ id: 'webui', label: this.t('dockerLinkWebUI', 'Web UI'), icon: '↗', key: 'W' });
            if (!c.self && !window.dockerActiveHost?.()) {
                list.push(actions?.isMuted(c)
                    ? { id: 'mute', label: this.t('dockerMenuUnmute', 'Unmute notifications'), icon: '🔔', key: 'M' }
                    : { id: 'mute', label: this.t('dockerMenuMute', 'Mute notifications'), icon: '🔕', key: 'M' });
            }
            list.push({ id: 'service', label: this.view.t('service.menuOpen', 'Service overview'), icon: '◈' });
            list.push({ id: 'copy-name', label: this.t('dockerMenuCopyName', 'Copy name'), icon: '⧉', key: `${window.ShortcutFormat?.modifierLabel?.() || 'Ctrl'}+C` });
            list.push({ id: 'copy-id', label: this.t('dockerMenuCopyId', 'Copy ID'), icon: '⧉', key: 'Y' });
            // A running one too: removing it stops it first, after asking.
            if (actions?.canRemove(c)) {
                list.push({ id: 'remove', label: actions.label('remove'), icon: icons.remove, key: keys.remove, danger: true });
            }
            return list;
        }

        webuiFor(c) {
            const index = window.DockerSearchIndex;
            if (c.webui) return index.webuiHref(c.webui, c);
            const port = index.firstWebPort(c);
            return port ? index.portHref(port.public) : '';
        }

        open(c, point) {
            this.close();
            window.EscapeOwner?.registerOwner?.('docker-row-menu', {
                isOpen: () => Boolean(document.getElementById('docker-row-menu')),
            });

            const pop = document.createElement('div');
            pop.id = 'docker-row-menu';
            pop.className = 'move-popover bookmark-context-menu docker-row-menu';
            pop.setAttribute('role', 'menu');
            pop.setAttribute('aria-label', this.t('dockerMenuTitle', 'Container actions'));

            // On one of several ticked rows the menu is for all of them.
            // As the bulk actions take them: a tick a filter hides does not count.
            const ticked = this.view.multi?.has(c.name) ? this.view.checkedContainers().length : 0;
            const bulk = ticked > 1;
            const head = document.createElement('div');
            head.className = 'move-popover-current-hint';
            head.textContent = bulk
                ? this.t('dockerBulkSelected', '{count} selected', { count: ticked })
                : c.name;
            pop.appendChild(head);

            const items = [];
            (bulk ? this.bulkEntries() : this.entries(c)).forEach((entry) => {
                if (entry.divider || entry.danger) {
                    const divider = document.createElement('div');
                    divider.className = 'move-popover-divider';
                    pop.appendChild(divider);
                }
                const item = document.createElement('div');
                item.className = 'move-popover-item' + (entry.danger ? ' is-danger' : '');
                item.setAttribute('role', 'menuitem');
                item.setAttribute('data-docker-menu-action', entry.id);
                const icon = document.createElement('span');
                icon.className = 'move-popover-check';
                icon.textContent = entry.icon || '';
                const label = document.createElement('span');
                label.textContent = entry.label;
                item.append(icon, label);
                if (entry.key) {
                    const kbd = document.createElement('kbd');
                    kbd.className = 'move-popover-item-key';
                    kbd.textContent = entry.key;
                    kbd.setAttribute('aria-hidden', 'true');
                    item.appendChild(kbd);
                }
                pop.appendChild(item);
                items.push(item);
            });

            document.body.appendChild(pop);
            this.position(pop, point);

            let focused = 0;
            const setFocus = (idx) => {
                focused = idx;
                items.forEach((el, i) => {
                    el.classList.toggle('is-focused', i === idx);
                    el.tabIndex = i === idx ? 0 : -1;
                });
                items[idx]?.focus({ preventScroll: true });
            };

            let onOutside = null;
            const close = () => {
                pop.remove();
                document.removeEventListener('keydown', onKey, true);
                if (onOutside) {
                    document.removeEventListener('click', onOutside);
                    document.removeEventListener('contextmenu', onOutside);
                }
                window.removeEventListener('resize', close);
                window.removeEventListener('scroll', close, true);
                if (this._cleanup === close) this._cleanup = null;
            };
            this._cleanup = close;

            const run = (item) => {
                const id = item.getAttribute('data-docker-menu-action');
                close();
                void (bulk ? this.view.runBulkAction(id) : this.run(id, c));
            };
            const onKey = (e) => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
                if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focused + 1) % items.length); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); setFocus((focused - 1 + items.length) % items.length); return; }
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopImmediatePropagation(); if (items[focused]) run(items[focused]); }
            };
            items.forEach((item, idx) => {
                item.addEventListener('mouseenter', () => setFocus(idx));
                item.addEventListener('click', () => run(item));
            });
            document.addEventListener('keydown', onKey, true);
            window.addEventListener('resize', close);
            window.addEventListener('scroll', close, true);
            setTimeout(() => {
                onOutside = (e) => { if (!pop.contains(e.target)) close(); };
                document.addEventListener('click', onOutside);
                document.addEventListener('contextmenu', onOutside);
            }, 0);
            requestAnimationFrame(() => setFocus(0));
        }

        /** Kept on screen: flipped left or up when the cursor is near an edge. */
        position(pop, point) {
            const margin = 8;
            const w = pop.offsetWidth || 220;
            const h = pop.offsetHeight || 220;
            let left = point.x;
            let top = point.y;
            if (left + w + margin > window.innerWidth) left = point.x - w;
            if (top + h + margin > window.innerHeight) top = point.y - h;
            left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));
            top = Math.max(margin, Math.min(top, window.innerHeight - h - margin));
            pop.style.left = `${Math.round(left)}px`;
            pop.style.top = `${Math.round(top)}px`;
        }

        async run(id, c) {
            const view = this.view;
            if (id === 'open') {
                view.selectContainer(c.name, { openDrawer: true });
            } else if (id === 'logs') {
                view.selectContainer(c.name, { openDrawer: true, section: 'logs' });
            } else if (id === 'service') {
                void view.dash?.service?.openServiceView?.({ container: c.name, host: window.dockerActiveHost?.() || '' });
            } else if (id === 'webui') {
                window.open(this.webuiFor(c), '_blank', 'noopener');
            } else if (id === 'mute') {
                await view.actions?.toggleMute(c, { via: 'menu' });
                view.drawerRefresh?.();
            } else if (id === 'copy-name' || id === 'copy-id') {
                const text = id === 'copy-name' ? c.name : c.id;
                try {
                    await navigator.clipboard.writeText(text);
                    window.AppNotification?.show?.(this.t('dockerMenuCopied', 'Copied'), 'success');
                } catch {
                    window.AppNotification?.show?.(this.t('dockerMenuCopyFailed', 'Could not copy'), 'error');
                }
            } else if (id === 'remove') {
                await view.actions?.removeOne(c, 'menu');
            } else {
                await view.actions?.run(id, c, { via: 'menu' });
            }
        }
    }

    window.DockerRowMenu = DockerRowMenu;
})();
