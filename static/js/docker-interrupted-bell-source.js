/**
 * The bell's rows for container updates nextDash was stopped in the middle of.
 *
 * An update renames the old container to <name>-nextdash-old-<time>, makes the
 * new one and then removes the old one. When nextDash stops in between, the
 * server finds what was left (GET /api/docker/interrupted, docker_interrupted.go)
 * and these rows offer the way out. Nothing happens until a button is pressed:
 *
 *   - down: nothing runs under the name. Red; "Put it back" restores the old one.
 *   - stopped: the new container was made but never started. Red; "Put the old
 *     one back", or "Start the new one", which also removes the old one.
 *   - leftover: the update finished but the old container stayed. A quiet row;
 *     "Remove the old one".
 *
 * A row covers every container in its state; a button acts on all of them.
 * Pressing one needs Docker control (NEXTDASH_DOCKER_CONTROL=1) and the write
 * token, like every other container action; without control the row still
 * says what happened.
 */
(function initDockerInterruptedBellSource(global) {
    'use strict';

    const handles = [];
    let inflight = null;
    let inflightAt = 0;

    function dash() {
        return global.dashboardInstance || null;
    }

    function t(key, fallback, vars) {
        const lang = dash()?.language;
        let text = fallback;
        if (lang?.t) {
            const value = lang.t(key);
            if (value && value !== key) text = value;
        }
        return vars
            ? Object.entries(vars).reduce((acc, [name, value]) => acc.replaceAll(`{${name}}`, String(value)), text)
            : text;
    }

    /** The list, shared by the three rows of one refresh so it is asked for once. */
    function load() {
        if (inflight && Date.now() - inflightAt < 2000) return inflight;
        inflightAt = Date.now();
        inflight = global.fetch('/api/docker/interrupted', { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((body) => (Array.isArray(body?.items) ? body.items : []))
            .catch(() => []);
        return inflight;
    }

    function rowState(items, one, many) {
        if (!items.length) return null;
        return {
            count: items.length,
            ids: items.map((i) => i.oldName),
            text: items.length === 1
                ? t(one.key, one.fallback, { name: items[0].name, old: items[0].oldName })
                : t(many.key, many.fallback, { count: items.length, names: items.map((i) => i.name).join(', ') }),
            items: items.map((i) => ({ id: i.oldId, name: i.name, old: i.oldName })),
        };
    }

    const of = (kind) => async () => rowState((await load()).filter((i) => i.case === kind), ...TEXTS[kind]);

    const TEXTS = {
        missing: [
            { key: 'bell.dockerInterruptedDownOne', fallback: '{name} is down: its update was cut off. The previous container waits as {old}.' },
            { key: 'bell.dockerInterruptedDownMany', fallback: '{count} containers are down after an update was cut off: {names}' },
        ],
        stopped: [
            { key: 'bell.dockerInterruptedStoppedOne', fallback: 'The update of {name} was cut off: the new container never started, and the previous one waits as {old}.' },
            { key: 'bell.dockerInterruptedStoppedMany', fallback: '{count} updates were cut off before the new container started: {names}' },
        ],
        leftover: [
            { key: 'bell.dockerInterruptedLeftoverOne', fallback: '{name} was updated, but its previous container {old} was left behind.' },
            { key: 'bell.dockerInterruptedLeftoverMany', fallback: '{count} updated containers left their previous container behind: {names}' },
        ],
    };

    function notify(text, type) {
        dash()?.showNotification?.(text, type);
    }

    /** Run one action on every container of the row, then look again. */
    async function act(row, action) {
        const items = row?.entry?.items || [];
        const api = typeof global.nextDashFetch === 'function' ? global.nextDashFetch : global.fetch;
        let failed = null;
        for (const item of items) {
            try {
                const res = await api(`/api/docker/interrupted/${action}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id: item.id }),
                });
                if (!res.ok) {
                    const body = await res.json().catch(() => ({}));
                    failed = { item, reason: body?.reason || body?.message || String(res.status) };
                    break;
                }
            } catch (err) {
                failed = { item, reason: String(err?.message || err) };
                break;
            }
        }
        if (failed) {
            // The row slid away when the button was pressed; it comes back,
            // since nothing was resolved.
            global.DiscoverabilityState?.markBellNo?.(row.source.id, { count: 0, ids: [] });
            const text = failed.reason === 'docker-control-off'
                ? t('bell.dockerInterruptedNoControl', 'Docker control is off, so nextDash cannot change {name}. Turn it on with NEXTDASH_DOCKER_CONTROL=1, or rename {old} back to {name} in Docker yourself.', { name: failed.item.name, old: failed.item.old })
                : t('bell.dockerInterruptedFailed', '{name} could not be changed: {reason}', { name: failed.item.name, reason: failed.reason });
            notify(text, 'error');
        } else if (items.length) {
            notify(action === 'restore'
                ? t('bell.dockerInterruptedRestored', 'The previous container is back.')
                : t('bell.dockerInterruptedFinished', 'The update is finished; the previous container was removed.'), 'success');
        }
        refresh();
    }

    const restore = { label: () => t('bell.dockerInterruptedRestore', 'Put it back'), primary: true, onClick: (row) => { void act(row, 'restore'); } };

    function register() {
        if (handles.length || !global.NotificationBell) return;
        handles.push(global.NotificationBell.register({
            id: 'docker-interrupted-down', group: 'system', kind: 'urgent', icon: '\u{1F433}', no: 'state', state: of('missing'),
            actions: [restore],
        }));
        handles.push(global.NotificationBell.register({
            id: 'docker-interrupted-stopped', group: 'system', kind: 'urgent', icon: '\u{1F433}', no: 'state', state: of('stopped'),
            actions: [
                restore,
                { label: () => t('bell.dockerInterruptedStartNew', 'Start the new one'), onClick: (row) => { void act(row, 'finish'); } },
            ],
        }));
        handles.push(global.NotificationBell.register({
            id: 'docker-interrupted-leftover', group: 'system', kind: 'quiet', icon: '\u{1F433}', no: 'state', state: of('leftover'),
            actions: [
                { label: () => t('bell.dockerInterruptedRemoveOld', 'Remove the old one'), primary: true, onClick: (row) => { void act(row, 'finish'); } },
            ],
        }));
    }

    /** Ask the bell to look again. */
    function refresh() {
        inflight = null;
        handles.forEach((h) => { void h.refresh(); });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', register, { once: true });
    } else {
        register();
    }

    global.DockerInterruptedBellSource = { refresh };
}(typeof window !== 'undefined' ? window : globalThis));
