/**
 * The dashboard postcard: the page you are looking at as a clean picture to
 * share, with the private things hidden.
 *
 * Loaded on first use (DashboardPersistence.openPostcard) together with
 * share-redact.js, from the page menus and `:postcard`.
 *
 * No dependency draws the picture. The grid is copied once, every element
 * carrying the styles it is drawn with, and that copy is put in an SVG
 * <foreignObject>, which the browser paints into an <img> and then a canvas.
 * Two things follow from how that works:
 *   - nothing in the SVG can be fetched, so pictures become data: URLs first;
 *     one that cannot be read (a favicon from another host would taint the
 *     canvas) is swapped for the letter the grid draws for a missing icon;
 *   - what is not in the copy is not in the picture: the page's background
 *     image, backdrop-filter blur and hover states all come out flat.
 *
 * The live page is only read. Every switch change is a new redaction of a fresh
 * copy of the styled snapshot, so the picture never keeps what an earlier
 * switch position hid or showed.
 */
class DashboardPostcard {
    static MAX_DPR = 2;
    // A canvas past this many pixels is refused by some browsers outright.
    static MAX_PIXELS = 16_000_000;
    static PAD = 16;
    static FETCH_TIMEOUT_MS = 4000;
    static XHTML = 'http://www.w3.org/1999/xhtml';
    // Animation and transition state means nothing in a still picture and is
    // most of what getComputedStyle lists.
    static SKIP_PROPS = /^(?:transition|animation|view-timeline|scroll-timeline|cursor$|pointer-events$|will-change$)/;

    constructor(dashboard) {
        this.dash = dashboard;
        this._baselines = new Map();
        this._frame = null;
    }

    t(key, fallback) {
        const value = this.dash.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    esc(value) {
        return this.dash.escapeHtml ? this.dash.escapeHtml(value) : String(value ?? '');
    }

    // ---- Capture: the live grid read into a styled copy -------------------

    /** Default styles of a bare element, to list only what differs from them. */
    baseline(live, pseudo) {
        // A pseudo-element is drawn as a <span>, so it is compared with one.
        const [ns, name] = pseudo ? [DashboardPostcard.XHTML, 'span'] : [live.namespaceURI, live.localName];
        const key = `${ns}|${name}`;
        let base = this._baselines.get(key);
        if (base) return base;
        if (!this._frame) {
            const frame = document.createElement('iframe');
            frame.setAttribute('aria-hidden', 'true');
            frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:0;height:0;border:0;visibility:hidden';
            document.body.appendChild(frame);
            this._frame = frame;
        }
        const doc = this._frame.contentDocument;
        const probe = doc.createElementNS(ns, name);
        doc.body.appendChild(probe);
        base = new Map();
        const cs = this._frame.contentWindow.getComputedStyle(probe);
        for (let i = 0; i < cs.length; i += 1) base.set(cs[i], cs.getPropertyValue(cs[i]));
        probe.remove();
        this._baselines.set(key, base);
        return base;
    }

    styleText(live, pseudo) {
        const cs = getComputedStyle(live, pseudo || null);
        const base = this.baseline(live, pseudo);
        let text = '';
        for (let i = 0; i < cs.length; i += 1) {
            const prop = cs[i];
            if (DashboardPostcard.SKIP_PROPS.test(prop)) continue;
            const value = cs.getPropertyValue(prop);
            if (value !== base.get(prop)) text += `${prop}:${value};`;
        }
        return text;
    }

    /** ::before and ::after that draw something (the chevrons, the // handles). */
    pseudoNode(live, which, doc) {
        const cs = getComputedStyle(live, which);
        const raw = cs.content;
        if (!raw || raw === 'none' || raw === 'normal') return null;
        const node = doc.createElement('span');
        const quoted = /^"(.*)"$/s.exec(raw);
        node.textContent = quoted ? quoted[1].replace(/\\(.)/g, '$1') : '';
        node.setAttribute('style', `${this.styleText(live, which)}content:none;`);
        node.setAttribute('data-postcard-pseudo', which);
        return node;
    }

    /**
     * Copy the live grid with every element's styles written onto it.
     * The copy mirrors the live tree node for node until redaction, which
     * changes text and attributes but never the structure.
     */
    captureTree(live) {
        const clone = live.cloneNode(false);
        const doc = clone.ownerDocument;
        if (live.nodeType !== 1) return clone;
        const tag = live.localName;
        if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return null;
        const cs = getComputedStyle(live);
        if (cs.display === 'none') return null;

        if (tag === 'canvas') {
            // A drawn widget (a chart) is only pixels in the live page.
            const picture = doc.createElement('img');
            try { picture.setAttribute('src', live.toDataURL('image/png')); } catch { /* tainted */ }
            picture.setAttribute('style', this.styleText(live));
            return picture;
        }
        if (tag === 'iframe' || tag === 'video' || tag === 'audio' || tag === 'object' || tag === 'embed') {
            const hole = doc.createElement('div');
            hole.setAttribute('style', this.styleText(live));
            return hole;
        }

        clone.removeAttribute('style');
        const style = this.styleText(live);
        if (style) clone.setAttribute('style', style);
        if (tag === 'input' || tag === 'textarea' || tag === 'select') {
            // A typed value lives on the property, not in the markup.
            if (tag === 'textarea') clone.textContent = live.value;
            else if (tag === 'input') clone.setAttribute('value', live.value);
        }
        if (tag === 'img') clone.setAttribute('src', live.currentSrc || live.src);
        clone.removeAttribute('srcset');

        const before = this.pseudoNode(live, '::before', doc);
        if (before) clone.appendChild(before);
        live.childNodes.forEach((child) => {
            if (child.nodeType === 3) clone.appendChild(child.cloneNode(false));
            else if (child.nodeType === 1) {
                const copy = this.captureTree(child);
                if (copy) clone.appendChild(copy);
            }
        });
        const after = this.pseudoNode(live, '::after', doc);
        if (after) clone.appendChild(after);
        return clone;
    }

    async fetchDataUrl(url) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), DashboardPostcard.FETCH_TIMEOUT_MS);
        try {
            const res = await fetch(url, { signal: ctrl.signal, credentials: 'same-origin' });
            if (!res.ok) return null;
            const blob = await res.blob();
            return await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(blob);
            });
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    /** The letter the grid draws where an icon is missing. */
    letterFor(img) {
        const row = img.closest('.bookmark-link, .bookmark-featured-media, .category');
        const text = row?.querySelector('.bookmark-text')?.textContent || row?.getAttribute('data-bookmark-url') || '';
        return (text.trim().replace(/^https?:\/\//i, '')[0] || '•').toUpperCase();
    }

    fallbackLetter(img) {
        const doc = img.ownerDocument;
        const span = doc.createElement('span');
        span.className = 'bookmark-icon-letter';
        span.textContent = this.letterFor(img);
        const size = /(?:^|;)width:([^;]+);/.exec(img.getAttribute('style') || '')?.[1] || '1.25em';
        span.setAttribute('style', `display:inline-flex;align-items:center;justify-content:center;`
            + `width:${size};height:${size};border-radius:4px;font-weight:600;font-size:0.8em;`
            + 'background:rgba(127,127,127,0.28);color:inherit;flex:none;');
        return span;
    }

    /**
     * Make the copy self-contained: pictures and url() backgrounds become data:
     * URLs, and the ones that cannot be read are dropped or lettered.
     */
    async inlineResources(root) {
        const cache = new Map();
        const load = (raw) => {
            const url = new URL(raw, location.href).href;
            if (!cache.has(url)) cache.set(url, url.startsWith('data:') ? Promise.resolve(url) : this.fetchDataUrl(url));
            return cache.get(url);
        };
        const jobs = [];
        root.querySelectorAll('img').forEach((img) => {
            const src = img.getAttribute('src');
            if (!src) { img.replaceWith(this.fallbackLetter(img)); return; }
            jobs.push(load(src).then((data) => {
                if (data) img.setAttribute('src', data);
                else img.replaceWith(this.fallbackLetter(img));
            }));
        });
        root.querySelectorAll('[style*="url("]').forEach((el) => {
            jobs.push((async () => {
                const css = el.getAttribute('style');
                const matches = [...css.matchAll(/url\((["']?)(.*?)\1\)/g)];
                let next = css;
                for (const m of matches) {
                    const data = m[2].startsWith('data:') ? m[2] : await load(m[2]);
                    next = data ? next.replace(m[0], `url("${data}")`) : next.replace(m[0], 'none');
                }
                el.setAttribute('style', next);
            })());
        });
        await Promise.all(jobs);
    }

    /** @font-face rules of the families the copy uses, with their files inlined. */
    async fontCss(root, liveRoot) {
        const used = new Set();
        const note = (el) => {
            const first = getComputedStyle(el).fontFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '');
            if (first) used.add(first.toLowerCase());
        };
        note(liveRoot);
        liveRoot.querySelectorAll('*').forEach(note);
        const rules = [];
        for (const sheet of document.styleSheets) {
            let list;
            try { list = sheet.cssRules; } catch { continue; }
            for (const rule of list) {
                if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
                const family = rule.style.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, '').toLowerCase();
                if (used.has(family)) rules.push({ rule, base: sheet.href || location.href });
            }
        }
        const out = await Promise.all(rules.map(async ({ rule, base }) => {
            const src = /url\((["']?)(.*?)\1\)/.exec(rule.style.getPropertyValue('src'));
            if (!src) return '';
            const data = await this.fetchDataUrl(new URL(src[2], base).href);
            if (!data) return '';
            const p = (name) => rule.style.getPropertyValue(name);
            return `@font-face{font-family:${p('font-family')};font-style:${p('font-style') || 'normal'};`
                + `font-weight:${p('font-weight') || 'normal'};`
                + `${p('unicode-range') ? `unicode-range:${p('unicode-range')};` : ''}src:url("${data}");}`;
        }));
        return out.join('');
    }

    /** The first background that is not see-through, from the grid outwards. */
    pageBackground(layout) {
        for (let el = layout; el; el = el.parentElement) {
            const color = getComputedStyle(el).backgroundColor;
            if (color && !/^rgba?\(.*?,\s*0\)$/.test(color) && color !== 'transparent') return color;
        }
        return '#ffffff';
    }

    /** Read the live page once. Returns null when there is no grid to draw. */
    async capture() {
        const layout = document.getElementById('dashboard-layout');
        if (!layout) return null;
        const rect = layout.getBoundingClientRect();
        const pad = DashboardPostcard.PAD;
        // The visible part of the grid, not the whole of a long page.
        const x0 = Math.max(rect.left, 0);
        const y0 = Math.max(rect.top, 0);
        const x1 = Math.min(rect.right, window.innerWidth);
        const y1 = Math.min(rect.bottom, window.innerHeight);
        if (x1 - x0 < 8 || y1 - y0 < 8) return null;
        const box = { width: Math.round(x1 - x0 + pad * 2), height: Math.round(y1 - y0 + pad * 2) };

        const tree = this.captureTree(layout);
        if (!tree) return null;
        // Placed so the visible part sits inside the padding.
        tree.setAttribute('style', `${tree.getAttribute('style') || ''}`
            + `position:absolute;margin:0;left:${Math.round(pad + rect.left - x0)}px;top:${Math.round(pad + rect.top - y0)}px;`
            + `width:${rect.width}px;height:${rect.height}px;`);
        await this.inlineResources(tree);
        const fonts = await this.fontCss(tree, layout);
        if (this._frame) { this._frame.remove(); this._frame = null; this._baselines.clear(); }
        return {
            tree,
            fonts,
            box,
            background: this.pageBackground(layout),
            ratio: Math.min(window.devicePixelRatio || 1, DashboardPostcard.MAX_DPR),
            page: (this.dash.pages || []).find((p) => Number(p.id) === Number(this.dash.currentPageId))?.name || '',
        };
    }

    // ---- Render: a fresh redacted copy drawn on a canvas -------------------

    /** A bare #rrggbb-ish colour's brightness, 0 (black) to 1 (white). */
    brightness(color) {
        const m = /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
        if (!m) return 1;
        return (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255;
    }

    serialize(snapshot, options) {
        const doc = document.implementation.createHTMLDocument('');
        const tree = doc.importNode(snapshot.tree, true);
        window.ShareRedact.apply(tree, options);
        const frame = doc.createElement('div');
        frame.setAttribute('xmlns', DashboardPostcard.XHTML);
        frame.setAttribute('style', `position:relative;overflow:hidden;width:${snapshot.box.width}px;`
            + `height:${snapshot.box.height}px;background:${snapshot.background};`);
        if (snapshot.fonts) {
            const style = doc.createElement('style');
            style.textContent = snapshot.fonts;
            frame.appendChild(style);
        }
        frame.appendChild(tree);
        // XML has no room for control characters the page may hold.
        const xhtml = new XMLSerializer().serializeToString(frame)
            // eslint-disable-next-line no-control-regex
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
        const { width, height } = snapshot.box;
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
            + `<foreignObject x="0" y="0" width="${width}" height="${height}">${xhtml}</foreignObject></svg>`;
    }

    loadImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('The picture could not be drawn.'));
            img.src = src;
        });
    }

    /** The PNG for these switches. */
    async render(snapshot, options) {
        const svg = this.serialize(snapshot, options);
        const img = await this.loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
        const { width, height } = snapshot.box;
        let ratio = snapshot.ratio;
        while (ratio > 1 && width * height * ratio * ratio > DashboardPostcard.MAX_PIXELS) ratio -= 0.5;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        const ctx = canvas.getContext('2d');
        ctx.scale(ratio, ratio);
        ctx.drawImage(img, 0, 0, width, height);
        if (options.mark) {
            ctx.font = '600 12px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = this.brightness(snapshot.background) > 0.5 ? 'rgba(0,0,0,0.42)' : 'rgba(255,255,255,0.5)';
            ctx.fillText('nextDash', width - 10, height - 8);
        }
        return await new Promise((resolve, reject) => {
            canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be saved.'))), 'image/png');
        });
    }

    // ---- The window -------------------------------------------------------

    static SWITCHES = [
        ['hosts', 'postcard.switchHosts', 'Addresses and hosts'],
        ['ips', 'postcard.switchIps', 'IP addresses'],
        ['notes', 'postcard.switchNotes', 'Notes'],
        ['widgetText', 'postcard.switchWidgetText', 'Widget text'],
        ['mark', 'postcard.switchMark', 'Show nextDash mark'],
    ];

    fileName(snapshot) {
        const slug = String(snapshot.page || 'dashboard').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dashboard';
        // The reader's own date; toISOString gives the one in Greenwich.
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return `nextdash-${slug}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.png`;
    }

    async open() {
        let snapshot;
        try {
            snapshot = await this.capture();
        } catch (error) {
            console.error('Postcard capture failed', error);
            snapshot = null;
        }
        if (!snapshot) {
            this.dash.showNotification?.(this.t('postcard.empty', 'There is nothing on this page to make a picture of.'), 'error', { duration: 3500 });
            return;
        }

        const options = { hosts: true, ips: true, notes: true, widgetText: true, mark: true };
        const state = { blobPromise: null, url: '', run: 0, closed: false };
        const switches = DashboardPostcard.SWITCHES.map(([key, label, fallback]) => `
            <label class="config-toggle postcard-switch">
                <input type="checkbox" data-postcard-switch="${key}" checked>
                <span>${this.esc(this.t(label, fallback))}</span>
            </label>`).join('');
        const modalHtml = `<div class="postcard-box">
            <div class="postcard-preview" data-postcard-preview aria-busy="true">
                <img class="postcard-image" alt="${this.esc(this.t('postcard.previewAlt', 'Preview of the picture'))}" hidden>
            </div>
            <p class="config-panel-note postcard-note">${this.esc(this.t('postcard.note', 'Hidden in the image only. Your dashboard is not changed.'))}</p>
            <div class="postcard-switches">${switches}</div>
            <div class="postcard-actions">
                <button type="button" class="config-btn config-btn--primary" data-postcard-action="copy">${this.esc(this.t('postcard.copy', 'Copy image'))}</button>
                <button type="button" class="config-btn" data-postcard-action="save">${this.esc(this.t('postcard.save', 'Save PNG'))}</button>
            </div>
        </div>`;
        window.AppModal.show({
            title: this.t('postcard.title', 'Share as image'),
            htmlMessage: modalHtml,
            confirmText: this.t('config.close', 'Close'),
            showCancel: false,
            modalClass: 'config-settings-jump-modal postcard-modal',
            // Wide enough that the preview can be read before it is saved.
            modalWidth: 'min(46rem, calc(100vw - 2.5rem))',
            modalMaxWidth: 'min(46rem, calc(100vw - 2.5rem))',
            onHide: () => {
                state.closed = true;
                if (state.url) URL.revokeObjectURL(state.url);
                state.url = '';
            },
        });
        const box = document.querySelector('.postcard-box');
        if (!box) return;
        const preview = box.querySelector('[data-postcard-preview]');
        const image = box.querySelector('.postcard-image');

        const refresh = () => {
            const run = ++state.run;
            preview.setAttribute('aria-busy', 'true');
            const promise = this.render(snapshot, { ...options });
            state.blobPromise = promise;
            promise.then((blob) => {
                // A newer switch position, or a closed window, wins.
                if (run !== state.run || state.closed) return;
                const next = URL.createObjectURL(blob);
                image.src = next;
                image.hidden = false;
                if (state.url) URL.revokeObjectURL(state.url);
                state.url = next;
                image.dataset.postcardBytes = String(blob.size);
                preview.setAttribute('aria-busy', 'false');
            }).catch((error) => {
                if (run !== state.run || state.closed) return;
                console.error('Postcard render failed', error);
                preview.setAttribute('aria-busy', 'false');
                this.dash.showNotification?.(this.t('postcard.failed', 'The picture could not be made.'), 'error', { duration: 3500 });
            });
        };

        box.addEventListener('change', (event) => {
            const key = event.target?.getAttribute?.('data-postcard-switch');
            if (!key) return;
            options[key] = event.target.checked;
            refresh();
        });
        box.addEventListener('click', (event) => {
            const action = event.target.closest('[data-postcard-action]')?.getAttribute('data-postcard-action');
            if (action === 'copy') this.copy(state);
            if (action === 'save') void this.save(state, snapshot);
        });
        refresh();
    }

    /** On the click itself: Safari only lets a write through that starts there. */
    copy(state) {
        const note = (text, type) => this.dash.showNotification?.(text, type, { duration: 3000 });
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
            note(this.t('postcard.copyUnsupported', 'This browser cannot copy a picture. Use Save PNG instead.'), 'error');
            return;
        }
        // The promise, not the finished blob: the click is what is trusted, and
        // the picture may still be drawing.
        const item = new ClipboardItem({ 'image/png': state.blobPromise });
        navigator.clipboard.write([item])
            .then(() => note(this.t('postcard.copied', 'Image copied.'), 'success'))
            .catch(() => note(this.t('postcard.copyFailed', 'Could not copy the image. Use Save PNG instead.'), 'error'));
    }

    async save(state, snapshot) {
        try {
            const blob = await state.blobPromise;
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = this.fileName(snapshot);
            document.body.appendChild(link);
            link.click();
            link.remove();
            // After the download has started, not before.
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch {
            this.dash.showNotification?.(this.t('postcard.saveFailed', 'The picture could not be saved.'), 'error', { duration: 3500 });
        }
    }
}

window.DashboardPostcard = DashboardPostcard;
