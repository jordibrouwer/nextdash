/**
 * The error report, and the message an unexpected error leaves at the bottom.
 *
 * Two jobs that share one list:
 *
 *  - It keeps the last few script errors of this tab, from nextDash's own
 *    scripts only. An extension's error or a cross-origin script's ("Script
 *    error." with no file) is nobody here's to fix, so it is not kept and
 *    never shown.
 *  - Config → About → *Copy error report* and the message's *Copy report* copy
 *    the same text: the release and commit, the browser, which switches are
 *    on, and those errors. Never a secret (the write token lives in a meta tag
 *    this file does not read), never an address: every URL in a message or a
 *    stack is replaced, only the paths of nextDash's own scripts stay.
 *
 * The message ("Something went wrong", Reload, Copy report) is rate-limited:
 * once a minute at most, three times per page at most, and not at all after
 * three in ten minutes across reloads, so a page that breaks while it loads
 * cannot become a loop of reload, error, reload.
 */
(function () {
    'use strict';

    const KEEP = 10;
    const STORE_KEY = 'nextdash:client-errors';
    const SHOWN_KEY = 'nextdash:error-message-shown';
    const MIN_GAP_MS = 60_000;
    const PER_PAGE = 3;
    const LOOP_WINDOW_MS = 10 * 60_000;
    const LOOP_MAX = 3;

    const origin = window.location.origin;
    let errors = [];
    let shownThisPage = 0;
    let lastShownAt = 0;
    let inside = false;
    let pendingTimer = 0;
    let aboutInfo;

    function readSession(key, fallback) {
        try {
            const raw = sessionStorage.getItem(key);
            const parsed = raw ? JSON.parse(raw) : fallback;
            return Array.isArray(parsed) ? parsed : fallback;
        } catch (error) {
            return fallback;
        }
    }

    function writeSession(key, value) {
        try { sessionStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* private window */ }
    }

    errors = readSession(STORE_KEY, []).slice(-KEEP);

    function translate(key, fallback) {
        const lang = window.dashboardInstance?.language;
        if (lang && typeof lang.t === 'function') {
            const text = lang.t(key);
            if (text && text !== key) return text;
        }
        return fallback;
    }

    /**
     * A message or stack with nothing of the reader's in it: this server's
     * origin is dropped (so its scripts read /static/js/x.js:12:3), the asset
     * token after a script path goes, and any other address becomes <url>.
     */
    function scrub(text, limit) {
        let out = String(text || '');
        if (origin && origin !== 'null') out = out.split(origin).join('');
        out = out.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>()]+/gi, '<url>');
        out = out.replace(/(\/static\/[^\s?:'"()]+)\?[^\s:'"()]*/g, '$1');
        // A bare host:port or address is still an address.
        out = out.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<address>');
        return out.slice(0, limit);
    }

    /** True for a frame or file of this server's own scripts. */
    function ownFile(file) {
        const f = String(file || '');
        return !!f && f.startsWith(`${origin}/`);
    }

    /**
     * Whether an error is this app's. A file must be one of this server's;
     * without a file (a rejected promise), the top frame of the stack must be.
     */
    function isOwn(message, file, stack) {
        if (/^Script error\.?$/i.test(String(message || '').trim()) && !file) return false;
        if (file) return ownFile(file);
        const frames = String(stack || '').split('\n').filter((line) => /:\d+:\d+/.test(line));
        if (!frames.length) return false;
        const top = frames[0];
        if (/(chrome|moz|safari(-web)?)-extension:\/\//.test(top)) return false;
        return top.includes(`${origin}/`);
    }

    function viewWord() {
        const word = window.location.hash.replace(/^#/, '').split(/[/?&=]/)[0];
        if (/^\d{1,2}$/.test(word)) return 'page';
        return /^[a-z][a-z0-9-]{0,30}$/i.test(word) ? word.toLowerCase() : 'dashboard';
    }

    function record(kind, message, stack) {
        const entry = {
            at: Date.now(),
            kind,
            view: viewWord(),
            message: scrub(message, 300),
            stack: scrub(stack, 1200).split('\n').slice(0, 6).join('\n'),
        };
        errors.push(entry);
        errors = errors.slice(-KEEP);
        writeSession(STORE_KEY, errors);
        return entry;
    }

    function meta(name) {
        return !!document.querySelector(`meta[name="${name}"]`);
    }

    /** On/off names only: what is switched on, never a value someone typed. */
    function activeSwitches() {
        const s = window.dashboardInstance?.settings || {};
        const on = [];
        if (meta('nextdash-offline')) on.push('offline mode (NEXTDASH_OFFLINE)');
        if (meta('nextdash-telemetry-locked')) on.push('telemetry locked off');
        if (meta('nextdash-update-check-locked')) on.push('update check locked off');
        if (meta('nextdash-demo')) on.push('demo');
        if (meta('nextdash-write-token')) on.push('write token in use');
        try {
            if (window.DeviceSettingsMerge?.isDeviceSpecificEnabled?.()) on.push('settings on this device only');
        } catch (error) { /* not loaded */ }
        if (s.shortcutsModifierOnly === true) on.push('shortcuts with Ctrl, Alt or Cmd only');
        if (s.analyticsOptIn === true) on.push('analytics');
        if (s.hyprMode === true) on.push('hypr mode');
        try {
            if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) on.push('reduced motion');
        } catch (error) { /* old browser */ }
        return on;
    }

    async function loadAboutInfo() {
        if (aboutInfo !== undefined) return aboutInfo;
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 2000);
            const res = await fetch('/api/about-info', { cache: 'no-store', signal: controller.signal });
            clearTimeout(timer);
            if (res.ok) aboutInfo = await res.json();
        } catch (error) { /* no answer now; the next report asks again */ }
        return aboutInfo || null;
    }

    function formatTime(ms) {
        try {
            return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
        } catch (error) {
            return String(ms);
        }
    }

    /** The report as plain text (Markdown-friendly, for an issue). */
    async function build() {
        const info = await loadAboutInfo();
        const s = window.dashboardInstance?.settings || {};
        const unknown = 'unknown';
        const release = document.querySelector('meta[name="nextdash-release"]')?.content
            || info?.release || unknown;
        const commit = info?.buildCommit && info.buildCommit !== 'unknown' ? info.buildCommit : unknown;
        const switches = activeSwitches();
        const lines = [
            '### nextDash error report',
            `- Release: ${release}`,
            `- Commit: ${commit}${info?.buildDate ? ` (${info.buildDate})` : ''}`,
            `- Server: ${info?.os ? `${info.os}/${info.arch}` : unknown}`,
            '',
            '### Browser',
            `- ${navigator.userAgent}`,
            `- Language: ${s.language || navigator.language || unknown}`,
            `- Window: ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio || 1}x`,
            `- View: ${viewWord()}`,
            '',
            '### Switches on',
            switches.length ? switches.map((name) => `- ${name}`).join('\n') : '- none of these',
            '',
            `### Last errors (${errors.length})`,
        ];
        if (!errors.length) {
            lines.push('- none in this tab');
        } else {
            errors.slice().reverse().forEach((entry) => {
                lines.push(`- ${formatTime(entry.at)} · ${entry.kind} · ${entry.view}: ${entry.message}`);
                if (entry.stack) {
                    entry.stack.split('\n').forEach((frame) => {
                        if (frame.trim()) lines.push(`    ${frame.trim()}`);
                    });
                }
            });
        }
        return lines.join('\n');
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch (error) {
            // Plain-HTTP LAN installs have no Clipboard API.
            const area = document.createElement('textarea');
            area.value = text;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            let copied = false;
            try { copied = document.execCommand('copy'); } catch (err) { copied = false; }
            area.remove();
            return copied;
        }
    }

    /** Builds and copies the report; true when it reached the clipboard. */
    async function copy() {
        return copyText(await build());
    }

    function mayShow(now) {
        if (shownThisPage >= PER_PAGE) return false;
        if (lastShownAt && now - lastShownAt < MIN_GAP_MS) return false;
        const recent = readSession(SHOWN_KEY, []).filter((at) => now - Number(at) < LOOP_WINDOW_MS);
        if (recent.length >= LOOP_MAX) return false;
        return true;
    }

    function noteShown(now) {
        shownThisPage += 1;
        lastShownAt = now;
        const recent = readSession(SHOWN_KEY, []).filter((at) => now - Number(at) < LOOP_WINDOW_MS);
        recent.push(now);
        writeSession(SHOWN_KEY, recent);
    }

    function hide() {
        document.getElementById('nd-error-message')?.remove();
    }

    function show() {
        if (!document.body || document.getElementById('nd-error-message')) return;
        const now = Date.now();
        if (!mayShow(now)) return;
        noteShown(now);

        const bar = document.createElement('div');
        bar.id = 'nd-error-message';
        bar.className = 'nd-error-message';
        bar.setAttribute('role', 'alert');

        const text = document.createElement('span');
        text.className = 'nd-error-message-text';
        text.textContent = translate('dashboard.errorMessageText', 'Something went wrong');

        const reload = document.createElement('button');
        reload.type = 'button';
        reload.className = 'nd-error-message-btn';
        reload.dataset.errorAction = 'reload';
        reload.textContent = translate('dashboard.errorMessageReload', 'Reload');
        reload.addEventListener('click', () => window.location.reload());

        const report = document.createElement('button');
        report.type = 'button';
        report.className = 'nd-error-message-btn';
        report.dataset.errorAction = 'copy';
        report.textContent = translate('dashboard.errorMessageCopy', 'Copy report');
        report.addEventListener('click', async () => {
            const ok = await copy();
            report.textContent = ok
                ? translate('dashboard.errorMessageCopied', 'Copied')
                : translate('dashboard.errorMessageCopyFailed', 'Could not copy');
        });

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'nd-error-message-close';
        close.dataset.errorAction = 'close';
        close.setAttribute('aria-label', translate('dashboard.errorMessageClose', 'Close'));
        close.textContent = '×';
        close.addEventListener('click', hide);

        bar.append(text, reload, report, close);
        document.body.appendChild(bar);
    }

    function handle(kind, message, file, stack) {
        // An error thrown while this file draws its own message is not
        // reported again: that is how a message becomes a loop.
        if (inside) return;
        if (!isOwn(message, file, stack)) return;
        inside = true;
        try {
            record(kind, message, stack);
            // A burst of errors from one cause gets one message, drawn once
            // the burst has passed.
            clearTimeout(pendingTimer);
            pendingTimer = setTimeout(() => {
                inside = true;
                try { show(); } catch (error) { /* never report ourselves */ } finally { inside = false; }
            }, 300);
        } catch (error) {
            // Nothing: the report must never be the thing that breaks.
        } finally {
            inside = false;
        }
    }

    window.addEventListener('error', (event) => {
        // Resource load errors (an image, a stylesheet) have no message and
        // are not script errors.
        if (!event || !event.message) return;
        handle('error', event.message, event.filename, event.error?.stack || '');
    });
    window.addEventListener('unhandledrejection', (event) => {
        const reason = event?.reason;
        if (!(reason instanceof Error)) return;
        // A failed fetch is a network problem the connection bar speaks for.
        if (reason.name === 'AbortError' || /Failed to fetch|NetworkError|Load failed/i.test(reason.message || '')) return;
        handle('rejection', reason.message, '', reason.stack || '');
    });

    window.NextdashErrorReport = {
        build,
        copy,
        errors: () => errors.slice(),
        scrub,
    };
}());
