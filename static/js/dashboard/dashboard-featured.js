/**
 * Featured bookmark.
 *
 * One bookmark per category can be drawn as a wide card at the top of it: the
 * preview picture, the name, a line or two of its description and the host. It
 * is still the same row (same click, shortcut, menu, keyboard and drag), only
 * dressed differently, so nothing here replaces behaviour; it adds elements to
 * the row populateBookmarkRowView built and the CSS lays them out.
 *
 * The write is PATCH /api/bookmarks with `fields`, like pins and reminders: a
 * tab holding an old copy of the page cannot write another bookmark back over
 * it. The server keeps one per category (enforceOneFeatured); this file does
 * the same in memory so the card moves at once.
 */
(function (global) {
    'use strict';

    // The preview endpoint is asked once per address and session: a render that
    // finds the card again must not ask the site again. An answer that failed or
    // whose picture is still on its way is asked for again by a later render, a
    // few times: a site without a preview is not asked on every one.
    const asked = new Map();
    const MAX_ASKS = 3;
    const ASK_AGAIN_MS = 2000;

    function t(key, fallback) {
        const val = global.dashboardInstance?.language?.t?.(key);
        return val && val !== key ? val : fallback;
    }

    const sameCategory = (a, b) => String(a?.category ?? '').trim() === String(b ?? '').trim();

    /** The category's card: the first featured bookmark in page order. */
    function cardFor(d, categoryId) {
        return (d.bookmarks || []).find((b) => b?.featured && sameCategory(b, categoryId)) || null;
    }

    /** Whether this bookmark is drawn as the card of the category it sits in. */
    function isCard(d, bookmark, categoryId) {
        // The launcher draws every bookmark as a small square tile; a wide card
        // there was a squeezed 88-pixel column. It stays first, as a tile.
        if (d.settings?.layoutPreset === 'launcher') return false;
        return Boolean(bookmark?.featured) && cardFor(d, categoryId) === bookmark;
    }

    const lists = (d) => [d.bookmarks, d.allBookmarks, d.unsortedBookmarks];

    function copiesOf(d, bookmark, pageId) {
        const out = new Set([bookmark]);
        lists(d).forEach((list) => (list || []).forEach((b) => {
            if (b && b.url === bookmark.url && (!b.pageId || Number(b.pageId) === Number(pageId))) out.add(b);
        }));
        return [...out];
    }

    /** Feature or stop featuring. Applied at once, put back if the write fails. */
    async function write(bookmark, featured, pageIdHint = 0) {
        const d = global.dashboardInstance;
        if (!d || !bookmark?.url) return false;
        const pageId = Number(pageIdHint || bookmark.pageId || bookmark.pageID || d.currentPageId);
        if (!pageId) return false;
        const copies = copiesOf(d, bookmark, pageId);
        // Featuring takes the place of the category's current card.
        const rivals = featured
            ? lists(d).flatMap((list) => (list || []).filter((b) => (
                b && b.featured && b.url !== bookmark.url && sameCategory(b, bookmark.category)
                && (!b.pageId || Number(b.pageId) === pageId)
            )))
            : [];
        const before = [...copies, ...rivals].map((b) => [b, Boolean(b.featured)]);
        const apply = (b, on) => { if (on) b.featured = true; else delete b.featured; };
        copies.forEach((b) => apply(b, featured));
        rivals.forEach((b) => apply(b, false));
        d.data?.invalidatePageDataCache?.(pageId);
        const fetcher = typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
        try {
            const res = await fetcher('/api/bookmarks', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ page: pageId, updates: [{ url: bookmark.url, fields: { featured } }] }),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const answer = await res.json().catch(() => ({}));
            if (answer && Number(answer.updated) === 0) throw new Error('not found');
        } catch {
            before.forEach(([b, was]) => apply(b, was));
            d.data?.invalidatePageDataCache?.(pageId);
            d.renderDashboard?.();
            d.showErrorNotification?.(t('commands.bookmarkUpdateFailed', 'Could not save the change'));
            return false;
        }
        d.renderDashboard?.();
        return true;
    }

    function hostOf(url) {
        try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
    }

    function paintPicture(media, src) {
        const img = document.createElement('img');
        img.className = 'bookmark-featured-image';
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        // A picture that rotted falls back to the flat field like no picture.
        img.addEventListener('error', () => img.remove());
        img.src = src;
        media.classList.remove('is-fallback');
        media.replaceChildren(img);
    }

    /** The large favicon (or first letter) on a flat accent field. */
    function paintFallback(media, bookmark) {
        media.classList.add('is-fallback');
        if (bookmark.icon) {
            const img = document.createElement('img');
            img.className = 'bookmark-featured-icon';
            img.alt = '';
            img.draggable = false;
            img.src = `/data/icons/${encodeURIComponent(bookmark.icon)}`;
            img.addEventListener('error', () => {
                img.remove();
                media.textContent = (String(bookmark.name || '?').charAt(0) || '?').toUpperCase();
            });
            media.replaceChildren(img);
        } else {
            media.textContent = (String(bookmark.name || '?').charAt(0) || '?').toUpperCase();
        }
    }

    /**
     * Dress the row as the category's card. Called at the end of every row
     * build; a row that is not the card is left exactly as it is.
     */
    function decorate(d, row, bookmark, categoryId) {
        if (!isCard(d, bookmark, categoryId)) return;
        const openLink = row.querySelector('.bookmark-open');
        if (!openLink) return;
        row.classList.add('bookmark-featured');
        row.setAttribute('data-featured', 'true');

        // An anchor to the same address, like the icon slot: the picture is
        // where people aim on a card, and the row's click handler knows it.
        const media = document.createElement('a');
        media.className = 'bookmark-featured-media';
        media.draggable = false;
        media.tabIndex = -1;
        media.setAttribute('aria-hidden', 'true');
        media.href = openLink.getAttribute('href') || '#';
        if (openLink.target) {
            media.target = openLink.target;
            media.rel = openLink.rel;
        }
        row.insertBefore(media, row.firstChild);

        const desc = document.createElement('span');
        desc.className = 'bookmark-featured-desc';
        const host = document.createElement('span');
        host.className = 'bookmark-featured-host';
        host.textContent = hostOf(bookmark.url);
        openLink.append(desc, host);

        const fill = (preview) => {
            const text = String(preview?.description || bookmark.previewDesc || '').trim();
            desc.textContent = text;
            desc.hidden = !text;
            const src = d.preview?.resolvePreviewImageSrc?.(preview?.image || bookmark.previewImage) || '';
            if (src) paintPicture(media, src); else paintFallback(media, bookmark);
        };
        fill(null);

        // The picture is not stored on the bookmark any more (the preview cache
        // owns it), so it comes from the same endpoint the hover card uses.
        const url = bookmark.url;
        let ask = asked.get(url);
        if ((!ask || (ask.again && ask.tries < MAX_ASKS && Date.now() - ask.at >= ASK_AGAIN_MS))
            && d.preview?.fetchBookmarkPreviewData) {
            const entry = { tries: (ask?.tries || 0) + 1, at: Date.now(), again: false };
            entry.answer = d.preview.fetchBookmarkPreviewData(openLink, bookmark).catch(() => null).then((preview) => {
                entry.again = !preview || Boolean(d.preview.previewMediaPending?.(preview));
                return preview;
            });
            asked.set(url, entry);
            ask = entry;
        }
        ask?.answer.then((preview) => {
            if (preview && row.isConnected) fill(preview);
        });
    }

    global.DashboardFeatured = { cardFor, isCard, write, decorate };
})(window);
