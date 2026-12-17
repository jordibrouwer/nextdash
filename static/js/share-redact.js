/**
 * ShareRedact: hide the private things in a copy of the dashboard.
 *
 * ShareRedact.apply(root, { hosts, ips, notes, widgetText }) walks a CLONE of
 * the page (never the live one) and replaces what each switch names with a
 * neutral placeholder of roughly the same length. Text and attributes alike:
 * the clone may end up in a picture today (the dashboard postcard), but a
 * presentation mode would show it as a page, where a title or href that still
 * carries the address is as good as the text.
 *
 * Replaced, not blurred: a CSS filter has to survive being rendered into an
 * image; a placeholder is text and survives everything. The elements stay, so a
 * caller can keep matching a clone to its live page node by node.
 *
 * Independent of the postcard modal on purpose: it knows the page's markup and
 * nothing about who asked.
 */
(function (global) {
    'use strict';

    const OFF = Object.freeze({ hosts: false, ips: false, notes: false, widgetText: false });
    const DOT = '•';

    // The attributes that hold layout or identity, not content. Everything else
    // (href, title, aria-label, data-*) can carry an address and is scanned.
    const SKIP_ATTRS = new Set(['class', 'id', 'style', 'role', 'type', 'xmlns', 'd', 'viewbox', 'points', 'tabindex', 'draggable']);
    // Pictures are loaded, not read; the renderer swaps them for data: URLs.
    const PICTURE_ATTRS = new Set(['src', 'srcset']);
    const SKIP_TEXT_PARENTS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT']);

    const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
    // Names that only exist on a home network, with or without a port.
    const PRIVATE_HOST_RE = /(?<![\w.-])(?:localhost|(?:[a-z0-9-]+\.)+(?:lan|local|home|internal|intranet|corp|localdomain|home\.arpa))(?::\d{1,5})?(?![\w-])/gi;
    const IPV4_RE = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?![\d.]*\d)/g;
    // IPv6 is only matched in its compressed (with ::) or full eight-group form:
    // a clock such as 12:30:45 has neither and is not an address.
    const IPV6_RE = /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?|::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}))(?![\w:])/gi;

    function bullets(length) {
        return DOT.repeat(Math.max(4, Math.min(14, length)));
    }

    /** A word-shaped placeholder for a whole piece of text: spaces stay, letters go. */
    function maskText(text) {
        return String(text).replace(/\S+/g, (word) => DOT.repeat(Math.min(word.length, 12)));
    }

    function escapeRegExp(value) {
        return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function validIPv4(match) {
        const [address] = match.split(':');
        return address.split('.').every((part) => Number(part) <= 255);
    }

    /**
     * The hosts the page itself names: every absolute link in the clone. These
     * are what a bookmark called after its host ("git.example.com") repeats in
     * its text, so they are looked for as words and not only inside URLs.
     */
    function knownHosts(root) {
        const hosts = new Set();
        const add = (raw) => {
            if (!raw || !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) return;
            try {
                const host = new URL(raw).hostname.replace(/^www\./, '').toLowerCase();
                if (host.length >= 3) hosts.add(host);
            } catch { /* not an address */ }
        };
        root.querySelectorAll('[href],[data-bookmark-url],[data-url]').forEach((el) => {
            add(el.getAttribute('href'));
            add(el.getAttribute('data-bookmark-url'));
            add(el.getAttribute('data-url'));
        });
        return hosts;
    }

    /** The rules for one apply() call: text in, text out, counting what it hid. */
    function buildRules(root, options, counts) {
        const rules = [];
        if (options.hosts) {
            const hit = (match) => { counts.hosts += 1; return bullets(match.length); };
            const hosts = [...knownHosts(root)].sort((a, b) => b.length - a.length);
            // Longest first, so a host is not eaten piecemeal by its own parent domain.
            const known = hosts.length
                ? new RegExp(`(?<![\\w.-])(?:${hosts.map(escapeRegExp).join('|')})(?::\\d{1,5})?(?![\\w-])`, 'gi')
                : null;
            rules.push((text) => text.replace(URL_RE, hit));
            rules.push((text) => text.replace(PRIVATE_HOST_RE, hit));
            if (known) rules.push((text) => text.replace(known, hit));
        }
        if (options.ips) {
            const hit = (match) => { counts.ips += 1; return bullets(match.length); };
            rules.push((text) => text.replace(IPV4_RE, (m) => (validIPv4(m) ? hit(m) : m)));
            rules.push((text) => text.replace(IPV6_RE, hit));
        }
        return (text) => rules.reduce((value, rule) => rule(value), text);
    }

    function textNodes(scope) {
        const out = [];
        const doc = scope.ownerDocument || document;
        const walker = doc.createTreeWalker(scope, 4 /* SHOW_TEXT */);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (!SKIP_TEXT_PARENTS.has(node.parentElement?.tagName)) out.push(node);
        }
        return out;
    }

    function maskScope(scope, counts, key) {
        textNodes(scope).forEach((node) => {
            if (node.nodeValue.trim()) {
                node.nodeValue = maskText(node.nodeValue);
                counts[key] += 1;
            }
        });
        scope.querySelectorAll('[title],[aria-label]').forEach((el) => {
            ['title', 'aria-label'].forEach((name) => {
                if (el.hasAttribute(name)) el.setAttribute(name, maskText(el.getAttribute(name)));
            });
        });
    }

    /**
     * Hide what the switches name, in place, on `root` (a detached clone).
     * Returns how many places each switch changed, so a caller can tell
     * "nothing private here" from "the rule did not run".
     */
    function apply(root, options = {}) {
        const opts = { ...OFF, ...options };
        const counts = { hosts: 0, ips: 0, notes: 0, widgetText: 0 };
        if (!root || typeof root.querySelectorAll !== 'function') return counts;

        // Notes and widget text first: masked text has nothing left for the
        // address rules to find, and the counts stay honest per switch.
        if (opts.notes) {
            root.querySelectorAll('.bookmark-note-badge').forEach((badge) => {
                ['data-note-tooltip', 'title', 'aria-label'].forEach((name) => {
                    if (badge.hasAttribute(name)) {
                        badge.setAttribute(name, maskText(badge.getAttribute(name)));
                        counts.notes += 1;
                    }
                });
            });
            root.querySelectorAll('[data-widget-type="notes"] .dashboard-widget-body, .bookmark-note-text')
                .forEach((scope) => maskScope(scope, counts, 'notes'));
        }
        if (opts.widgetText) {
            // The body only: a widget's title is the one thing that stays readable.
            root.querySelectorAll('.dashboard-widget .category-body')
                .forEach((scope) => maskScope(scope, counts, 'widgetText'));
        }

        const rewrite = buildRules(root, opts, counts);
        if (opts.hosts || opts.ips) {
            textNodes(root).forEach((node) => {
                const next = rewrite(node.nodeValue);
                if (next !== node.nodeValue) node.nodeValue = next;
            });
            root.querySelectorAll('*').forEach((el) => {
                // Snapshot: setAttribute below must not disturb the iteration.
                [...el.attributes].forEach((attr) => {
                    const name = attr.name.toLowerCase();
                    if (SKIP_ATTRS.has(name)) return;
                    if (PICTURE_ATTRS.has(name) && /^(?:img|source|image)$/i.test(el.tagName)) return;
                    const next = rewrite(attr.value);
                    if (next !== attr.value) el.setAttribute(attr.name, next);
                });
            });
        }
        return counts;
    }

    global.ShareRedact = Object.freeze({ apply, maskText });
})(typeof window !== 'undefined' ? window : globalThis);
