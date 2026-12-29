/**
 * The bell's row for a newest backup that holds far fewer bookmarks than the
 * last full one (auto_backup_retention.go).
 *
 * Such a backup is kept apart and never pushes a full one out, so nothing is
 * lost while the row waits. It asks the one question the server cannot
 * answer: was that deletion meant? "That is right" makes the smaller backup
 * the reference (POST /api/auto-backups/shrink-ok); "Backups" opens Config ->
 * Data & backups and leaves the row, where the full one can be restored.
 *
 * A quiet system row: it is a state of the person's data that stays until they
 * act. GET /api/auto-backups/shrink is a directory listing on the server (the
 * counts are cached per archive), needs the write token like the backup list,
 * and answers nothing in the demo. The bell looks at its sources a few times
 * while a page loads, so the answer is shared (nextDashFetchShared). "No"
 * holds until another backup is shrunk.
 */
(function initBackupShrinkBellSource(global) {
    'use strict';

    let handle = null;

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

    function api() {
        return typeof global.nextDashFetch === 'function' ? global.nextDashFetch : global.fetch;
    }

    async function state() {
        let body = null;
        try {
            const res = await (global.nextDashFetchShared || global.fetch)('/api/auto-backups/shrink', {
                cache: 'no-store',
                headers: global.nextDashWriteHeaders?.() || {},
            });
            body = res.ok ? await res.json() : null;
        } catch {
            body = null;
        }
        if (!body?.shrunk || !body.name) return null;
        const num = (n) => dash()?.config?.statsNumber?.(Number(n) || 0) ?? String(Number(n) || 0);
        return {
            count: 1,
            ids: [body.name],
            text: t('bell.backupShrunk', 'The newest backup has {count} bookmarks; the last full one had {full}.',
                { count: num(body.bookmarks), full: num(body.fullBookmarks) }),
            at: Date.parse(body.createdAt || '') || undefined,
            name: body.name,
        };
    }

    async function confirm(row) {
        const name = row?.entry?.name;
        if (!name) return;
        try {
            const res = await api()(`/api/auto-backups/shrink-ok?name=${encodeURIComponent(name)}`, { method: 'POST' });
            if (!res.ok) throw new Error(String(res.status));
            dash()?.showNotification?.(t('bell.backupShrunkConfirmed', 'Noted. Backups are compared with this one from now on.'), 'success');
        } catch {
            // The row slid away when the button was pressed; nothing changed, so it comes back.
            global.DiscoverabilityState?.markBellNo?.(row.source.id, { count: 0, ids: [] });
            dash()?.showNotification?.(t('bell.backupShrunkConfirmFailed', 'That could not be saved. Try again from the bell.'), 'error');
        }
        refresh();
    }

    /** Config -> Data & backups, where the full one can be restored. The row stays: nothing is answered. */
    function openBackups() {
        global.NotificationBell?.close?.();
        const config = dash()?.config;
        if (config?.openConfigView) {
            config.dbTab = 'backups';
            void config.openConfigView('data-backups');
            return;
        }
        global.location.hash = 'config/data-backups/backups';
    }

    function register() {
        if (handle || !global.NotificationBell) return;
        handle = global.NotificationBell.register({
            id: 'backup-shrunk', group: 'system', kind: 'quiet', icon: '\u{1F4E6}', no: 'state', state,
            actions: [
                { label: () => t('bell.backupShrunkRight', 'That is right'), primary: true, onClick: (row) => { void confirm(row); } },
                { label: () => t('bell.backupShrunkOpen', 'Backups'), onClick: openBackups },
            ],
        });
    }

    /** Ask the bell to look again, for instance after a backup was made. */
    function refresh() {
        void handle?.refresh();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', register, { once: true });
    } else {
        register();
    }

    global.BackupShrinkBellSource = { refresh };
}(typeof window !== 'undefined' ? window : globalThis));
