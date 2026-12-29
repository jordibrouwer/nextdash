/**
 * Bookmark link preview cards.
 *
 * The card answers three questions in a fixed order — what is this, what does
 * it say, what do I know about it — so the eye lands in the same place every
 * time. A band with no data is absent rather than blank.
 *
 * Two modes, deliberately separate. **Peek** is what hovering gives you: it
 * takes no pointer events, carries no buttons, and cannot be aimed at, so it
 * never has to chase the cursor. **Pinned** is asked for (Shift + V, or the
 * keyboard toggle): it takes focus, carries its actions in a footer, and closes
 * on Escape. Only pinned mode is allowed to ask the server for anything.
 */
class DashboardPreview {
    /**
     * The rows a card can carry, in the order it draws them.
     *
     * A reader who writes no notes should never see a note row, and one who
     * monitors nothing should never see a status row — the checklist under
     * Appearance is stored as a subset of these names.
     */
    static PARTS = ['image', 'byline', 'embed', 'description', 'note', 'tags', 'related', 'status', 'opens', 'location'];

    constructor(dashboard) {
        this.dash = dashboard;
        // The phone layout has no use for a hover card, and it comes back as the
        // window widens: the rows keep their handlers, so only the showing is
        // gated (showBookmarkPreviewCard), and a card already open goes when the
        // window narrows.
        try {
            const query = window.matchMedia?.(DashboardPreview.PHONE);
            query?.addEventListener?.('change', (event) => {
                if (event.matches) this.hideBookmarkPreviewCard?.();
            });
        } catch { /* no matchMedia */ }
    }

    /** True in the phone layout (the same width the other views fold at). */
    phoneLayout() {
        return Boolean(window.matchMedia?.(DashboardPreview.PHONE).matches);
    }

    /**
     * "off" | "hover" | "keyboard".
     *
     * `linkPreviewMode` is the setting; the old boolean is still read so an
     * install that has not been migrated yet — or a test that flips the
     * boolean — behaves as it always did.
     */
    previewMode() {
        const raw = String(this.dash.settings?.linkPreviewMode || '').trim().toLowerCase();
        if (raw === 'off' || raw === 'hover' || raw === 'keyboard') return raw;
        return this.dash.settings?.showLinkPreviewCards === true ? 'hover' : 'off';
    }

    /**
     * How long the pointer has to rest on a row before the card opens.
     *
     * Calm by default: a card that opens the moment the pointer crosses a row
     * opens on rows you were only passing over on the way somewhere else.
     * 250 ms was the default up to v1.38; an install that has it keeps it.
     */
    previewHoverDelay() {
        const stored = Number(this.dash.settings?.linkPreviewHoverDelayMs);
        return [100, 150, 250, 400].includes(stored) ? stored : 400;
    }

    /** Cards at all — by hover or by key. */
    cardsEnabled() {
        return this.previewMode() !== 'off';
    }

    /**
     * Edit mode takes the cards away: the rows are being edited, not read, and
     * a card over the block that is being changed is in the way. Only the
     * showing is held back -- the rows keep the handlers they were drawn with,
     * so when the mode ends the same rows open cards again, if the reader's
     * setting allows them, without a redraw.
     */
    suppressed() {
        // The headlines under a row are what the reader clicked for; a card
        // from the next row the pointer crosses would cover them.
        return document.body?.getAttribute('data-edit-mode') === 'on'
            || Boolean(window.FeedWatchPopover?.isOpen?.());
    }

    /** Which rows this reader asked for; everything, unless they said otherwise. */
    previewParts() {
        const raw = this.dash.settings?.linkPreviewParts;
        if (!Array.isArray(raw)) return new Set(DashboardPreview.PARTS);
        const wanted = raw.map((p) => String(p || '').trim()).filter(Boolean);
        // An empty list is a card with a header and nothing else, which is a
        // choice someone can make; only an absent list means "all".
        return new Set(wanted.filter((p) => DashboardPreview.PARTS.includes(p)));
    }

    attachBookmarkPreviewBehavior(openLink, bookmark) {
        const d = this.dash;
        const initialTitle = bookmark.previewTitle || bookmark.name || '';
        const initialDescription = bookmark.previewDesc || '';

        if (!this.cardsEnabled()) {
            openLink.title = d.buildBookmarkTooltip(bookmark, initialTitle, initialDescription);
            if (openLink.dataset.previewLoaded === 'true') return;
            // Not { once: true }: a hover during a network blip used up the
            // only attempt, and the row kept its bare tooltip until a render.
            const onEnter = async () => {
                if (openLink.dataset.previewLoaded === 'true') return;
                const preview = await this.fetchBookmarkPreviewData(openLink, bookmark);
                if (!preview) return;
                openLink.removeEventListener('mouseenter', onEnter);
                openLink.title = d.buildBookmarkTooltip(bookmark, preview.title || bookmark.name || '', preview.description || '');
            };
            openLink.addEventListener('mouseenter', onEnter);
            return;
        }

        // The native tooltip would sit on top of the card, so it goes — but it
        // was also the only description assistive tech ever got, and peek mode
        // is mouse-only. The text moves to a hidden element the row points at.
        openLink.removeAttribute('title');
        this.applyPreviewDescription(openLink, bookmark, initialTitle, initialDescription);

        if (this.previewMode() !== 'hover') return;

        openLink.addEventListener('mouseenter', async () => {
            openLink._previewHoverActive = true;
            if (openLink._previewHoverTimer) {
                clearTimeout(openLink._previewHoverTimer);
            }
            const hoverDelay = this.previewHoverDelay();
            openLink._previewHoverTimer = setTimeout(async () => {
                if (!openLink._previewHoverActive || this.previewMode() !== 'hover' || this.suppressed()
                    || this.pinnedCardOpen()) {
                    return;
                }
                const preview = await this.fetchBookmarkPreviewData(openLink, bookmark);
                // Asked again: a card can be pinned while the answer is on its way.
                if (!preview || !openLink._previewHoverActive || this.pinnedCardOpen()) return;
                this.showBookmarkPreviewCard(
                    this.buildPreviewPayload(bookmark, preview),
                    null,
                    { openLink, bookmark, mode: 'peek' }
                );
            }, hoverDelay);
        });

        // Close preview when link activated via keyboard (Enter / Space)
        openLink.addEventListener('keydown', (e) => {
            const key = e.key;
            if (key === 'Enter' || key === ' ') {
                try { this.dismissBookmarkPreviewInteractions(); } catch (_e) {}
            }
        });

        openLink.addEventListener('mouseleave', () => {
            openLink._previewHoverActive = false;
            if (openLink._previewHoverTimer) {
                clearTimeout(openLink._previewHoverTimer);
                openLink._previewHoverTimer = null;
            }
            this.scheduleHideBookmarkPreviewCard();
        });
    }

    /**
     * Give the row a description a screen reader can reach.
     *
     * With cards on, the `title` is removed — otherwise the browser tooltip
     * would sit over the card — and peek mode never opens for a keyboard user.
     * Without this, turning cards on quietly took the description away from
     * anyone not using a mouse.
     */
    applyPreviewDescription(openLink, bookmark, title, description) {
        const text = this.dash.buildBookmarkTooltip(bookmark, title, description);
        if (!String(text || '').trim()) return;
        let id = openLink.dataset.previewDescId;
        let host = id ? document.getElementById(id) : null;
        if (!host) {
            id = `bm-preview-desc-${Math.random().toString(36).slice(2, 10)}`;
            host = document.createElement('span');
            host.id = id;
            host.className = 'sr-only';
            openLink.dataset.previewDescId = id;
            openLink.appendChild(host);
        }
        host.textContent = text;
        openLink.setAttribute('aria-describedby', id);
    }


    /** A pinned card was asked for; hovering another row does not take it over. */
    pinnedCardOpen() {
        const card = this.dash.previewCardElement;
        return Boolean(card?.classList.contains('is-visible') && card.dataset.previewMode === 'pinned');
    }


    scheduleHideBookmarkPreviewCard() {
        const d = this.dash;
        if (d._previewHideTimer) {
            clearTimeout(d._previewHideTimer);
        }
        d._previewHideTimer = setTimeout(() => {
            d._previewHideTimer = null;
            // A pinned card was asked for; only Escape, a click away or the
            // toggle closes it.
            if (d.previewCardElement?.dataset.previewMode === 'pinned') return;
            this.hideBookmarkPreviewCard();
        }, 140);
    }


    /**
     * @param {{forceRefresh?: boolean, bypassMemo?: boolean}} [options]
     *   forceRefresh asks the server to read the page again. bypassMemo only
     *   skips what this page already holds — the entry on the server may have
     *   gained a picture since, and re-reading the site to learn that would be
     *   a page fetch for a file we already have.
     */
    async fetchBookmarkPreviewData(openLink, bookmark, { forceRefresh = false, bypassMemo = false } = {}) {
        /*
         * The memo answers, and only a pending picture makes it expire.
         *
         * Bypassing it whenever a picture was outstanding meant every hover
         * over a column of such bookmarks asked the server again — straight
         * through the 60-per-minute gate on this endpoint, after which the call
         * 429s, the card gets nothing and stops opening at all. So a pending
         * answer is reused too, just not forever.
         */
        const memo = openLink._previewData;
        if (!forceRefresh && !bypassMemo && memo) {
            const pending = this.previewMediaPending(memo);
            const age = Date.now() - Number(openLink._previewDataAt || 0);
            if (!pending || age < DashboardPreview.PENDING_MEMO_MS) return memo;
        }
        try {
            let preview = null;
            if (!forceRefresh && !bypassMemo && (bookmark.previewTitle || bookmark.previewDesc || bookmark.previewImage)) {
                /*
                 * The shortcut that skips the server, for a bookmark whose
                 * preview is already in hand.
                 *
                 * Every field the card can draw has to be listed here, or it
                 * silently never arrives: a bookmark fetched before a field
                 * existed has the older ones stored, takes this branch, and the
                 * newer ones read as empty forever. That is what happened to the
                 * byline and the player -- they worked only behind Refresh,
                 * which is the one path that skips this branch.
                 */
                preview = {
                    title: bookmark.previewTitle || bookmark.name || '',
                    description: bookmark.previewDesc || '',
                    image: bookmark.previewImage || '',
                    // Without this the shortcut cannot tell "no picture" from
                    // "picture not here yet", and answers the stale one forever.
                    imageSource: bookmark.previewImageSource || '',
                    siteName: bookmark.previewSiteName || '',
                    author: bookmark.previewAuthor || '',
                    publishedAt: Number(bookmark.previewPublishedAt || 0) || 0,
                    embedHtml: bookmark.previewEmbedHtml || '',
                    contentLength: Number(bookmark.previewContentLength || 0) || 0,
                    domain: this.extractDomainFromUrl(bookmark.url),
                    url: bookmark.url
                };
                /*
                 * A bookmark stored before these fields existed has none of
                 * them, and nothing on the card would ever fill them in. Ask the
                 * server once instead of leaving the card permanently thinner
                 * than the one beside it.
                 */
                if (!bookmark.previewEnriched) {
                    preview = null;
                }
                // A picture still on its way makes this answer provisional. The
                // shortcut exists to skip a round trip that would tell us
                // nothing new; here it would tell us the one thing we are
                // waiting for, so it stands aside.
                if (preview && this.previewMediaPending(preview)) {
                    preview = null;
                }

            }
            if (!preview) {
                const refreshParam = forceRefresh ? '&refresh=1' : '';
                const response = await dashFetch(`/api/bookmark-preview?url=${encodeURIComponent(bookmark.url)}${refreshParam}`);
                // A refused call is not an empty preview. Rate limiting is the
                // common one — this endpoint allows 60 a minute — and returning
                // null there took the card away entirely rather than leaving
                // the answer we already had on screen.
                if (!response.ok) return memo || null;
                preview = await response.json();
                bookmark.previewTitle = preview.title || bookmark.previewTitle || '';
                bookmark.previewDesc = preview.description || bookmark.previewDesc || '';
                bookmark.previewImage = preview.image || '';
                bookmark.previewImageSource = preview.imageSource || '';
                bookmark.previewSiteName = preview.siteName || '';
                bookmark.previewAuthor = preview.author || '';
                bookmark.previewPublishedAt = Number(preview.publishedAt || 0) || 0;
                bookmark.previewEmbedHtml = preview.embedHtml || '';
                bookmark.previewContentLength = Number(preview.contentLength || 0) || 0;
                // Marks the record as one the server has answered for since the
                // fields above existed, so the shortcut above can trust it.
                bookmark.previewEnriched = true;
                if (forceRefresh) {
                    this.persistBookmarkPreviewMetadata(bookmark);
                }
            }

            const title = preview.title || bookmark.name || '';
            const description = preview.description || '';
            if (!this.cardsEnabled()) {
                openLink.title = `${title}${description ? `\n${description}` : ''}`;
            } else {
                openLink.removeAttribute('title');
                this.applyPreviewDescription(openLink, bookmark, title, description);
            }
            openLink.dataset.previewLoaded = 'true';
            openLink._previewData = preview;
            openLink._previewDataAt = Date.now();
            return preview;
        } catch (_error) {
            // Not marked loaded: the next hover asks again.
            return null;
        }
    }


    /**
     * Everything the card can draw, in one place.
     *
     * Hover, the keyboard toggle and the refresh button each used to assemble
     * this by hand, which is why the card never grew a field: every addition
     * meant three edits in three files. Nothing here makes a request — the
     * status, the feed count and the health figures are read from whatever the
     * app already has in memory.
     */
    buildPreviewPayload(bookmark, preview = null) {
        const url = String(bookmark?.url || preview?.url || '');
        const tags = Array.isArray(bookmark?.tags) ? bookmark.tags.filter(Boolean) : [];
        return {
            url,
            title: this.decodeEntities(preview?.title || bookmark?.name || '').trim(),
            name: String(bookmark?.name || '').trim(),
            domain: String(preview?.domain || this.extractDomainFromUrl(url) || '').trim(),
            image: preview?.image || '',
            // Carried so the card can tell "no picture" from "picture not here
            // yet". Every shape that rebuilds a preview has to pass this on, or
            // the refill never fires and the image waits for a page reload.
            imageSource: preview?.imageSource || '',
            description: this.decodeEntities(preview?.description || '').trim(),
            note: String(bookmark?.note || '').trim(),
            tags,
            icon: String(bookmark?.icon || '').trim(),
            shortcut: String(bookmark?.shortcut || '').trim(),
            location: this.bookmarkLocationLabel(bookmark),
            openCount: Number(bookmark?.openCount || 0),
            lastOpened: bookmark?.lastOpened || null,
            createdAt: Number(bookmark?.createdAt || 0) || 0,
            siteName: this.decodeEntities(preview?.siteName || '').trim(),
            author: this.decodeEntities(preview?.author || '').trim(),
            publishedAt: Number(preview?.publishedAt || 0) || 0,
            embedHtml: String(preview?.embedHtml || ''),
            checked: this.bookmarkCheckState(bookmark),
            news: this.bookmarkNewsState(bookmark),
            health: this.bookmarkHealthState(bookmark),
            archive: this.bookmarkArchiveState(bookmark),
            netChecks: this.bookmarkNetChecks(bookmark),
        };
    }

    /**
     * The scheduled network checks of the bookmark, worst first, as the card
     * lists them: what the dashboard's row chips already read, from memory.
     * Empty while the checks are off, not loaded yet, or the bookmark has none.
     */
    bookmarkNetChecks(bookmark) {
        const badges = this.dash.netBadges;
        const M = window.NetChecksModel;
        if (!badges?.enabled?.() || !M) return [];
        const items = badges.byKey.get(badges.key(badges.pageIdOf(bookmark), bookmark?.url || '')) || [];
        const order = { down: 4, warn: 3, slow: 2, unknown: 1, ok: 0 };
        return items
            .map((item, i) => ({ item, i, state: M.badgeState(item) }))
            .sort((a, b) => ((order[b.state] ?? 0) - (order[a.state] ?? 0)) || (a.i - b.i))
            .map(({ item, state }) => ({
                id: item.checkId,
                label: item.label || M.typeName(item.type),
                type: item.type,
                state,
                ms: item.state?.ok && Number(item.state.ms) > 0 ? Math.round(item.state.ms) : 0,
                detail: item.state?.detail || '',
                spark: Array.isArray(item.spark) ? item.spark : null,
            }));
    }

    /*
     * When the web lost this page, and where the last working copy is.
     *
     * Read off the bookmark, never fetched: the card is drawn on hover and must
     * not make a request. The server fills these in while checking links.
     *
     * Separate from `health.brokenSince`, which is when this install started
     * seeing failures. For a bookmark added last week to a page that died in
     * 2019 those differ by six years, and only this one describes the page.
     */
    bookmarkArchiveState(bookmark) {
        const diedAt = Number(bookmark?.archiveDiedAt || 0) || 0;
        const snapshot = String(bookmark?.archiveSnapshotUrl || '').trim();
        if (!diedAt && !snapshot) return null;
        return { diedAt, snapshot };
    }

    /** "Work › Reference", from the page and category the bookmark sits in. */
    bookmarkLocationLabel(bookmark) {
        const d = this.dash;
        const pageId = bookmark?.pageId;
        const page = (d.pages || []).find((p) => String(p.id) === String(pageId));
        // Category is stored as an id, never the name — the same rule the rest
        // of the app follows.
        const category = (d.categories || []).find((c) => String(c.id) === String(bookmark?.category));
        const parts = [page?.name, category?.name].filter((v) => String(v || '').trim());
        return parts.join(' › ');
    }

    /**
     * What the last reachability check found, from the status cache only.
     *
     * Never triggers a ping: hovering a row must stay free. Returns null for a
     * bookmark nothing has checked.
     */
    bookmarkCheckState(bookmark) {
        const monitor = this.dash.statusMonitor;
        const url = String(bookmark?.url || '');
        if (!url) return null;
        const cached = typeof monitor?.getCachedStatus === 'function'
            ? monitor.getCachedStatus(url)
            : null;
        const state = String(cached?.status || '').toLowerCase();
        const lastChecked = Number(cached?.timestamp || bookmark?.lastChecked || 0) || 0;
        const error = String(cached?.errorDetail || bookmark?.lastError || '').trim();
        if (!state && !lastChecked && !error) return null;
        return {
            state: state === 'online' || state === 'offline' ? state : (error ? 'offline' : ''),
            ping: Number(cached?.ping || 0) || 0,
            lastChecked,
            error,
        };
    }

    /**
     * The newest items of a feed the reader watches (up to ten, newest
     * first), while its window is open. Desktop only: a touch screen has no
     * hover, and gets the strip under the row instead.
     */
    bookmarkNewsState(bookmark) {
        const watch = this.dash.feedWatch;
        if (!watch || window.FeedWatchPopover?.isTouch?.()) return null;
        if (window.matchMedia?.('(hover: none) and (pointer: coarse)').matches) return null;
        const news = watch.newsFor(bookmark);
        if (!news?.newest) return null;
        const phase = watch.windowPhase();
        if (phase !== 'open' && phase !== 'pending') return null;
        const items = (Array.isArray(news.newItems) && news.newItems.length ? news.newItems : [news.newest])
            .filter((item) => item && item.title).slice(0, 10);
        if (!items.length) return null;
        return { newCount: news.newCount, newest: items[0], items, key: watch.key(bookmark?.url) };
    }

    /**
     * A card with news is about the news: the item first (picture, headline,
     * lead, the two ways on, and a pager when the site has more than one), and
     * the site underneath as one compact line. The site's own description,
     * picture and fact rows step aside (CSS, on `has-feed-news`).
     */
    paintPreviewNews(card, preview) {
        let el = card.querySelector('.bookmark-preview-card-news');
        const news = preview?.news;
        const items = news?.items?.length ? news.items : (news?.newest ? [news.newest] : []);
        card.classList.toggle('has-feed-news', items.length > 0);
        if (!items.length) {
            if (el) {
                el.hidden = true;
                el._news = null;
            }
            return;
        }
        const d = this.dash;
        const esc = (v) => window.NextDashHtml.escapeHtml(String(v ?? ''));
        if (!el) {
            el = document.createElement('div');
            el.className = 'bookmark-preview-card-news';
            card.prepend(el);
            el.addEventListener('click', (event) => {
                const pageButton = event.target.closest('[data-feed-news-page]');
                if (pageButton) {
                    // Paging keeps the card: no hide, no bubbling to the row.
                    event.preventDefault();
                    event.stopPropagation();
                    this.stepPreviewNews(el, Number(pageButton.dataset.feedNewsPage) || 0);
                    return;
                }
                const button = event.target.closest('[data-feed-news-action]');
                if (!button) return;
                event.preventDefault();
                event.stopPropagation();
                this.runPreviewNewsAction(card, el, button.dataset.feedNewsAction);
            });
            // ← and → page through the items while the focus is inside the card
            // (a pinned card, or a button on it). On the row they stay the
            // grid's own keys: the card never sees those.
            card.addEventListener('keydown', (event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                if (!card.classList.contains('has-feed-news') || el.hidden) return;
                if ((el._news?.items?.length || 0) < 2) return;
                if (event.target?.closest?.('input, textarea, select, [contenteditable="true"], iframe')) return;
                event.preventDefault();
                event.stopPropagation();
                this.stepPreviewNews(el, event.key === 'ArrowRight' ? 1 : -1);
            });
        }
        if (el.dataset.key !== String(news.key || '')) el._page = 0;
        el.dataset.key = String(news.key || '');
        el._news = { ...news, items };
        el._page = Math.min(Math.max(0, el._page || 0), items.length - 1);

        const pager = items.length > 1
            ? `<div class="bookmark-preview-card-news-pager">`
                + `<button type="button" class="bookmark-preview-card-news-page" data-feed-news-page="-1" aria-label="${esc(d.formatDashboardLabel('feedWatchPrev', {}, 'Previous'))}">‹</button>`
                + `<span class="bookmark-preview-card-news-count" aria-live="polite"></span>`
                + `<button type="button" class="bookmark-preview-card-news-page" data-feed-news-page="1" aria-label="${esc(d.formatDashboardLabel('feedWatchNext', {}, 'Next'))}">›</button>`
                + `</div>`
            : '';
        el.innerHTML = `<div class="bookmark-preview-card-news-media"></div>`
            + `<div class="bookmark-preview-card-news-body">`
            + `<div class="bookmark-preview-card-news-top"><div class="bookmark-preview-card-news-meta"></div>${pager}</div>`
            + `<div class="bookmark-preview-card-news-title"></div>`
            + `<div class="bookmark-preview-card-news-lead"></div>`
            + `<div class="bookmark-preview-card-news-actions">`
            + `<button type="button" class="bookmark-preview-card-action" data-feed-news-action="read">${esc(d.formatDashboardLabel('feedWatchReadFull', {}, 'Open reader'))}</button>`
            + `<button type="button" class="bookmark-preview-card-action" data-feed-news-action="open">${esc(d.formatDashboardLabel('feedWatchOpenPage', {}, 'Open page'))}</button>`
            + `</div></div>`
            + this.previewNewsSiteMarkup(preview);
        el.hidden = false;
        this.paintPreviewNewsItem(el);
    }

    /** The site, compact: favicon, name and status on one line, the rest muted under it. */
    previewNewsSiteMarkup(preview) {
        const d = this.dash;
        const esc = (v) => window.NextDashHtml.escapeHtml(String(v ?? ''));
        const iconSrc = this.resolvePreviewIconSrc(preview?.icon);
        const name = String(preview?.name || '').trim() || String(preview?.title || '').trim() || String(preview?.domain || '').trim();
        let status = '';
        const checked = preview?.checked;
        if (checked?.state === 'online') {
            const slow = checked.ping >= 1500;
            const label = slow
                ? d.formatDashboardLabel('previewStatusSlow', {}, 'Slow')
                : d.formatDashboardLabel('previewStatusOnline', {}, 'Online');
            status = `<span class="bookmark-preview-card-news-status is-${slow ? 'warn' : 'ok'}">${esc(label)}${checked.ping > 0 ? ` · ${esc(checked.ping)} ms` : ''}</span>`;
        } else if (checked?.state === 'offline') {
            status = `<span class="bookmark-preview-card-news-status is-bad">${esc(d.formatDashboardLabel('previewStatusOffline', {}, 'Offline'))}</span>`;
        }
        const facts = [];
        const openCount = Number(preview?.openCount || 0);
        facts.push(openCount > 0
            ? `${esc(d.formatDashboardLabel('previewFactOpens', {}, 'Opens'))} ${esc(openCount)}`
            : esc(d.formatDashboardLabel('previewNeverOpened', {}, 'Never opened')));
        const shortcut = String(preview?.shortcut || '').trim();
        if (shortcut) facts.push(`${esc(d.formatDashboardLabel('previewFactKey', {}, 'Key'))} <kbd>${esc(shortcut)}</kbd>`);
        const tags = (Array.isArray(preview?.tags) ? preview.tags.filter(Boolean) : []).slice(0, 3);
        const chips = tags.map((tag) => `<span class="bookmark-preview-card-news-tag">${esc(tag)}</span>`).join('');
        return `<div class="bookmark-preview-card-news-site">`
            + (iconSrc ? `<span class="bookmark-preview-card-news-site-fav"><img src="${esc(iconSrc)}" alt="" decoding="async"></span>` : '')
            + `<span class="bookmark-preview-card-news-site-name">${esc(name)}</span>${status}</div>`
            + `<div class="bookmark-preview-card-news-facts"><span>${facts.join(' · ')}</span>${chips}</div>`;
    }

    /** Fill the item part of the news block with the item on the current page. */
    paintPreviewNewsItem(el) {
        const d = this.dash;
        const news = el._news;
        const items = news?.items || [];
        const item = items[el._page || 0];
        if (!item) return;
        const card = el.closest('.bookmark-preview-card');
        const media = el.querySelector('.bookmark-preview-card-news-media');
        // No icon either: the site's first letter, in a quiet ring.
        const letter = () => {
            const name = card?.querySelector('.bookmark-preview-card-news-site-name')?.textContent || '';
            const first = Array.from(name.trim())[0] || '';
            if (!first) return;
            const span = document.createElement('span');
            span.className = 'bookmark-preview-card-news-fallback-letter';
            span.setAttribute('aria-hidden', 'true');
            span.textContent = first.toUpperCase();
            media.appendChild(span);
        };
        const fallback = () => {
            media.innerHTML = '';
            media.classList.add('is-fallback');
            const icon = card?.querySelector('.bookmark-preview-card-news-site-fav img')?.getAttribute('src') || '';
            if (icon) {
                const img = document.createElement('img');
                img.className = 'bookmark-preview-card-news-fallback-icon';
                img.alt = '';
                img.src = icon;
                img.addEventListener('error', () => { img.remove(); letter(); }, { once: true });
                media.appendChild(img);
            } else {
                letter();
            }
        };
        if (item.image) {
            media.classList.remove('is-fallback');
            media.innerHTML = '';
            const img = document.createElement('img');
            img.className = 'bookmark-preview-card-news-image';
            img.alt = '';
            img.decoding = 'async';
            img.addEventListener('error', fallback, { once: true });
            img.src = String(item.image);
            media.appendChild(img);
        } else {
            fallback();
        }
        const when = item.publishedAt ? ` · ${this.formatPreviewAgo(item.publishedAt)}` : '';
        // More unread than the card carries (it holds ten): the pager names the
        // total after its own count, and the head keeps only the age.
        const newLabel = d.formatDashboardLabel('feedWatchNewCount', { n: news.newCount, count: news.newCount }, `${news.newCount} new`);
        const beyondCard = Number(news.newCount) > items.length && items.length > 1;
        el.querySelector('.bookmark-preview-card-news-meta').textContent = beyondCard ? when.replace(/^ · /, '') : newLabel + when;
        el.querySelector('.bookmark-preview-card-news-title').textContent = String(item.title || '');
        const lead = el.querySelector('.bookmark-preview-card-news-lead');
        // The summary is sanitised by the server when it is stored.
        lead.innerHTML = item.summary ? String(item.summary) : '';
        lead.hidden = !item.summary;
        const count = el.querySelector('.bookmark-preview-card-news-count');
        if (count) count.textContent = `${(el._page || 0) + 1} / ${items.length}${beyondCard ? ` · ${newLabel}` : ''}`;
        el.dataset.itemId = String(item.id || '');
        const openButton = el.querySelector('[data-feed-news-action="open"]');
        if (openButton) {
            if (item.link) openButton.dataset.href = String(item.link);
            else delete openButton.dataset.href;
        }
    }

    /** One step through the items, wrapping at either end. */
    stepPreviewNews(el, step) {
        const total = el._news?.items?.length || 0;
        if (total < 2 || !step) return;
        el._page = ((el._page || 0) + step + total) % total;
        this.paintPreviewNewsItem(el);
    }

    /**
     * Open reader goes to the site's paper (the paged item's own article when
     * the reader paged on); Open page goes to the item's page, which reads the
     * site's news the way opening the bookmark does. An item without a link
     * falls back to the bookmark itself.
     */
    runPreviewNewsAction(card, el, action) {
        const ctx = card._previewContext;
        const key = el.dataset.key;
        const page = el._page || 0;
        const item = el._news?.items?.[page] || null;
        this.hideBookmarkPreviewCard();
        if (action === 'read') {
            void window.FeedWatchNews?.open(page > 0 && item?.id ? { focusKey: key, focusItemId: item.id } : { focusKey: key });
            return;
        }
        if (item?.link && typeof window.openUrl === 'function') {
            window.openUrl(String(item.link), this.dash.settings);
            if (ctx?.bookmark) this.dash.feedWatch?.markSeen?.(ctx.bookmark);
            return;
        }
        if (ctx?.openLink) {
            // Past the headlines popover: this button is the way to the site.
            ctx.openLink._feedPopoverBypass = true;
            try { ctx.openLink.click(); } finally { ctx.openLink._feedPopoverBypass = false; }
        }
    }

    /**
     * Uptime, certificate expiry and how long something has been failing.
     *
     * Read from the index the health badge fills in — the dashboard fetches the
     * whole health report on every load to put a number on that icon, and used
     * to drop everything but the counts. So these facts cost no request at all,
     * and a hover shows them as readily as a pinned card does. The health
     * view's own report is preferred when it is loaded, since it is the fresher
     * of the two.
     */
    bookmarkHealthState(bookmark) {
        const url = String(bookmark?.url || '').trim();
        if (!url) return null;
        const fromView = this.healthStateFromReport(bookmark);
        if (fromView) return fromView;
        const facts = window.HealthFacts?.get?.(url);
        if (!facts) return null;
        return {
            uptime30d: facts.uptime30d,
            uptimeSamples: facts.uptimeSamples,
            certExpiresAt: facts.certExpiresAt,
            brokenSince: facts.errorIgnored ? 0 : facts.brokenSince,
            reason: facts.errorIgnored ? '' : facts.lastError,
        };
    }

    /** The same four facts from the health view's report, when it is open. */
    healthStateFromReport(bookmark) {
        const report = this.dash.health?.report;
        const url = String(bookmark?.url || '').trim();
        if (!report || !url) return null;
        const issues = Array.isArray(report.issues) ? report.issues : [];
        const issue = issues.find((i) => String(i?.url || '').trim() === url);
        if (!issue) return null;
        const stats = issue.monitorStats || null;
        const cert = issue.certHost ? report.certificates?.[issue.certHost] : null;
        const ignored = (Array.isArray(issue.ignoredFlags) ? issue.ignoredFlags : [])
            .some((e) => e && (e.flag === 'broken' || e.flag === 'content'));
        return {
            uptime30d: stats?.uptime30d?.samples ? Number(stats.uptime30d.ratio) : null,
            uptimeSamples: Number(stats?.uptime30d?.samples || 0) || 0,
            certExpiresAt: Number(cert?.expiresAt || 0) || 0,
            brokenSince: ignored ? 0 : (Number(issue.brokenSince || 0) || 0),
            reason: ignored ? '' : String(issue.lastError || '').trim(),
        };
    }

    /**
     * Load the health report once, for a card that was asked for.
     *
     * Hovering is free by design, so this runs in pinned mode only, and only
     * when neither the health view's report nor the badge's index has the
     * answer already — which on a dashboard showing the health icon is never.
     */
    async ensureHealthFactsLoaded() {
        const d = this.dash;
        if (d.health?.report) return false;
        // Normally the badge has already filled the index, and this does
        // nothing. It is here for a dashboard with the health icon switched
        // off, where nothing else fetches the report.
        if (window.HealthFacts?.size > 0) return false;
        if (typeof d.health?.fetchReport !== 'function') return false;
        if (this._healthFactsTried) return false;
        this._healthFactsTried = true;
        try {
            await d.health.fetchReport();
            return true;
        } catch (_error) {
            return false;
        }
    }


    persistBookmarkPreviewMetadata(bookmark) {
        const d = this.dash;
        if (!bookmark) return;

        const updatedUrl = String(bookmark.url || '').trim();
        if (!updatedUrl) return;

        (d.bookmarks || []).forEach((bm) => {
            if (String(bm.url || '').trim() === updatedUrl) {
                bm.previewTitle = bookmark.previewTitle || '';
                bm.previewDesc = bookmark.previewDesc || '';
                bm.previewImage = bookmark.previewImage || '';
                bm.previewImageSource = bookmark.previewImageSource || '';
                bm.previewSiteName = bookmark.previewSiteName || '';
                bm.previewAuthor = bookmark.previewAuthor || '';
                bm.previewPublishedAt = Number(bookmark.previewPublishedAt || 0) || 0;
                bm.previewEmbedHtml = bookmark.previewEmbedHtml || '';
                bm.previewContentLength = Number(bookmark.previewContentLength || 0) || 0;
                bm.previewEnriched = !!bookmark.previewEnriched;
            }
        });
        (d.allBookmarks || []).forEach((bm) => {
            if (String(bm.url || '').trim() === updatedUrl) {
                bm.previewTitle = bookmark.previewTitle || '';
                bm.previewDesc = bookmark.previewDesc || '';
                bm.previewImage = bookmark.previewImage || '';
                bm.previewImageSource = bookmark.previewImageSource || '';
                bm.previewSiteName = bookmark.previewSiteName || '';
                bm.previewAuthor = bookmark.previewAuthor || '';
                bm.previewPublishedAt = Number(bookmark.previewPublishedAt || 0) || 0;
                bm.previewEmbedHtml = bookmark.previewEmbedHtml || '';
                bm.previewContentLength = Number(bookmark.previewContentLength || 0) || 0;
                bm.previewEnriched = !!bookmark.previewEnriched;
            }
        });

        if (d.pendingPreviewSave) {
            clearTimeout(d.pendingPreviewSave);
        }
        d.pendingPreviewSave = setTimeout(() => {
            d.pendingPreviewSave = null;
            void d.saveBookmarkPreviewMetadataNow();
        }, 1000);
    }


    async refreshVisibleBookmarkPreview() {
        const d = this.dash;
        const card = d.previewCardElement;
        const ctx = card?._previewContext;
        if (!card || !ctx?.openLink || !ctx?.bookmark) return false;

        const refreshBtn = card.querySelector('[data-preview-action="refresh"]');
        refreshBtn?.classList.add('is-loading');
        refreshBtn?.setAttribute('disabled', 'true');

        try {
            delete ctx.openLink._previewData;
            delete ctx.openLink.dataset.previewLoaded;
            const preview = await this.fetchBookmarkPreviewData(ctx.openLink, ctx.bookmark, { forceRefresh: true });
            if (!preview) return false;
            // Closed meanwhile, or showing another row: the answer is stored,
            // but this card is no longer the one it was asked for.
            const now = card._previewContext;
            if (!card.classList.contains('is-visible') || now?.openLink !== ctx.openLink) return false;

            this.showBookmarkPreviewCard(
                this.buildPreviewPayload(ctx.bookmark, preview),
                null,
                { ...ctx, mode: now.mode || 'pinned' }
            );
            return true;
        } finally {
            refreshBtn?.classList.remove('is-loading');
            refreshBtn?.removeAttribute('disabled');
        }
    }


    /**
     * Turn the entities a page's own markup carries back into characters.
     *
     * Titles and descriptions come from `content="…"` attributes, where an
     * apostrophe is written `&#39;`. The server unescapes what it fetches now,
     * but every preview stored before this release still holds the entity, and
     * the card sets text rather than markup — so it would print it as written.
     * A table plus numeric escapes rather than innerHTML: this is text from
     * someone else's page and it never becomes markup on the way through.
     */
    decodeEntities(value) {
        const text = String(value ?? '');
        if (!text.includes('&')) return text;
        const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
        return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body) => {
            if (body[0] === '#') {
                const code = body[1] === 'x' || body[1] === 'X'
                    ? parseInt(body.slice(2), 16)
                    : parseInt(body.slice(1), 10);
                return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                    ? String.fromCodePoint(code)
                    : whole;
            }
            const hit = named[body.toLowerCase()];
            return hit === undefined ? whole : hit;
        });
    }

    extractDomainFromUrl(url) {
        try {
            return new URL(url).hostname || '';
        } catch (_error) {
            return '';
        }
    }


    /**
     * A day count rendered as "3 days ago" / "2 months ago".
     *
     * Kept for the recent-opened modal, which counts minutes and hours itself
     * and hands down a day count once it passes 24h. The preview card no longer
     * uses it: it needs the calendar-day boundary the shared formatLastOpened
     * applies, which a plain day count cannot express.
     */
    formatPreviewLastOpened(diffDays) {
        const d = this.dash;
        if (diffDays === 0) {
            return d.formatDashboardLabel('previewLastOpenedToday', {}, 'today');
        }
        if (diffDays === 1) {
            return d.formatDashboardLabel('previewLastOpenedYesterday', {}, 'yesterday');
        }
        if (diffDays < 7) {
            return d.formatDashboardLabel('previewLastOpenedDaysAgo', { count: diffDays }, `${diffDays} days ago`);
        }
        const weeks = Math.floor(diffDays / 7);
        if (diffDays < 30) {
            return weeks === 1
                ? d.formatDashboardLabel('previewLastOpenedWeekAgo', {}, '1 week ago')
                : d.formatDashboardLabel('previewLastOpenedWeeksAgo', { count: weeks }, `${weeks} weeks ago`);
        }
        const months = Math.floor(diffDays / 30);
        if (diffDays < 365) {
            return months === 1
                ? d.formatDashboardLabel('previewLastOpenedMonthAgo', {}, '1 month ago')
                : d.formatDashboardLabel('previewLastOpenedMonthsAgo', { count: months }, `${months} months ago`);
        }
        const years = Math.floor(diffDays / 365);
        return years === 1
            ? d.formatDashboardLabel('previewLastOpenedYearAgo', {}, '1 year ago')
            : d.formatDashboardLabel('previewLastOpenedYearsAgo', { count: years }, `${years} years ago`);
    }


    /**
     * "opened 35 times · last yesterday" for the preview card.
     *
     * The last-opened half goes through the shared formatLastOpened rather than
     * a local day count. Dividing elapsed milliseconds by a day, as this did,
     * measures elapsed hours and not calendar days: something opened at 23:00
     * last night still reported "today" until 23:00 the next day. The shared
     * formatter counts the day boundary crossed, so it says "yesterday" — and
     * says it in the same words Health and the config editor use.
     */
    formatPreviewUsageText(openCount, lastOpened) {
        const d = this.dash;
        const countText = openCount === 1
            ? d.formatDashboardLabel('previewOpenedOnce', {}, 'opened once')
            : d.formatDashboardLabel('previewOpenedMany', { count: openCount }, `opened ${openCount} times`);
        if (!lastOpened) {
            return countText;
        }
        const lastText = this.formatLastOpenedShared(lastOpened);
        if (!lastText) {
            return countText;
        }
        return d.formatDashboardLabel(
            'previewUsageWithLast',
            { count: countText, last: lastText },
            `${countText} · last ${lastText}`
        );
    }

    /**
     * The shared last-opened label, or '' when the bookmark has never been
     * opened. Dashboard labels are stored unprefixed, so the "dashboard." that
     * formatLastOpened asks for is stripped before the lookup.
     */
    formatLastOpenedShared(timestamp) {
        const d = this.dash;
        if (typeof window.formatLastOpened !== 'function') return '';
        const { label, never } = window.formatLastOpened(timestamp, {
            t: (key, fallback, params) => {
                const bare = String(key).startsWith('dashboard.') ? String(key).slice('dashboard.'.length) : key;
                return d.formatDashboardLabel(bare, params || {}, fallback);
            },
        });
        return never ? '' : label;
    }

    /*
     * "March 2019", for something that happened long ago.
     *
     * Not formatPreviewAgo: "6 years ago" is a worse answer than a date when the
     * question is when a page stopped existing. Month and year rather than a
     * full date because the archive's precision is a sampling interval, not a
     * moment -- claiming a day would be claiming more than is known.
     */
    formatPreviewDate(timestamp) {
        const at = Number(timestamp || 0);
        if (!at) return '';
        try {
            return new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
        } catch {
            return new Date(at).toISOString().slice(0, 7);
        }
    }

    /** "2 min ago" / "just now", for a timestamp the card reports on. */
    formatPreviewAgo(timestamp) {
        const d = this.dash;
        const at = Number(timestamp || 0);
        if (!at) return '';
        const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
        if (seconds < 60) return d.formatDashboardLabel('previewAgoJustNow', {}, 'just now');
        const minutes = Math.floor(seconds / 60);
        if (minutes < 60) return d.formatDashboardLabel('previewAgoMinutes', { count: minutes }, `${minutes} min ago`);
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return d.formatDashboardLabel('previewAgoHours', { count: hours }, `${hours} h ago`);
        const days = Math.floor(hours / 24);
        return this.formatPreviewLastOpened(days);
    }


    /**
     * The card's markup, shared by the live card and the sample drawn in the
     * setting — so what the checklist previews is the card itself, not a
     * drawing of it that can drift.
     */
    static cardMarkup() {
        return `
            <div class="bookmark-preview-card-head">
                <span class="bookmark-preview-card-fav" hidden><img alt="" loading="lazy" decoding="async" /></span>
                <div class="bookmark-preview-card-headtext">
                    <div class="bookmark-preview-card-title"></div>
                    <div class="bookmark-preview-card-domain"></div>
                    <div class="bookmark-preview-card-byline" hidden></div>
                </div>
                <span class="bookmark-preview-card-pill" hidden></span>
            </div>
            <div class="bookmark-preview-card-embed" hidden></div>
            <div class="bookmark-preview-card-image-wrap" hidden><img class="bookmark-preview-card-image" alt="" loading="lazy" decoding="async" /></div>
            <div class="bookmark-preview-card-description" hidden></div>
            <p class="bookmark-preview-card-empty" hidden></p>
            <div class="bookmark-preview-card-note" hidden>
                <b class="bookmark-preview-card-note-label"></b>
                <span class="bookmark-preview-card-note-text"></span>
            </div>
            <div class="bookmark-preview-card-tags" hidden></div>
            <div class="bookmark-preview-card-related" hidden></div>
            <dl class="bookmark-preview-card-facts" hidden></dl>
            <div class="bookmark-preview-card-foot" hidden>
                <button type="button" class="bookmark-preview-card-action" data-preview-action="copy"></button>
                <button type="button" class="bookmark-preview-card-action" data-preview-action="refresh"></button>
                <button type="button" class="bookmark-preview-card-action" data-preview-action="edit"></button>
                <button type="button" class="bookmark-preview-card-action" data-preview-action="net" hidden></button>
                <span class="bookmark-preview-card-esc">esc</span>
            </div>
        `;
    }

    ensureBookmarkPreviewCard() {
        const d = this.dash;
        if (d.previewCardElement) {
            return d.previewCardElement;
        }
        const card = document.createElement('div');
        card.className = 'bookmark-preview-card';
        card.id = 'bookmark-preview-card';
        // Named blocks with `hidden`, rather than seven siblings each toggled
        // through style.display: a band that has nothing to say is absent, and
        // whether it is absent is one attribute rather than an inline style.
        card.innerHTML = DashboardPreview.cardMarkup();
        const image = card.querySelector('.bookmark-preview-card-image');
        if (image) {
            // A hot-linked og:image rots at least as fast as the page behind
            // it. Without this the card drew the broken-image glyph in a
            // 150px band — the one kind of rot this app should never show.
            image.addEventListener('error', () => {
                card.querySelector('.bookmark-preview-card-image-wrap').hidden = true;
                image.removeAttribute('src');
            });
        }
        card.querySelector('.bookmark-preview-card-foot')?.addEventListener('click', (e) => {
            const button = e.target.closest('[data-preview-action]');
            if (!button) return;
            e.preventDefault();
            e.stopPropagation();
            this.runPreviewCardAction(button.dataset.previewAction);
        });
        /*
         * A peek card with a play button has to be reachable.
         *
         * The card takes no pointer events while it is only being read, so the
         * pointer crossing it never has to push it out of the way. A poster
         * changes that for itself (see the CSS), and the pointer on its way
         * there leaves the row -- which would close the card before the click
         * lands. Entering the card cancels that close; leaving it starts the
         * timer again, the way leaving the row does.
         */
        card.addEventListener('mouseenter', () => {
            if (this.dash._previewHideTimer) {
                clearTimeout(this.dash._previewHideTimer);
                this.dash._previewHideTimer = null;
            }
        });
        card.addEventListener('mouseleave', () => {
            /*
             * Take the focus back off the player on the way out.
             *
             * A click inside the frame hands the keyboard to the provider, and
             * every key after that -- Escape included -- goes there instead of
             * here. Leaving the card is the moment the reader is done with the
             * player, so the card takes the focus back and Escape closes it
             * again. A pinned card is not scheduled to hide; only the focus
             * moves.
             */
            const frame = card.querySelector('.bookmark-preview-card-embed-frame');
            if (frame && document.activeElement === frame) {
                frame.blur?.();
                card.focus?.({ preventScroll: true });
            }
            this.scheduleHideBookmarkPreviewCard();
        });
        card.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            const openLink = card._previewContext?.openLink;
            this.hideBookmarkPreviewCard();
            openLink?.focus?.();
        });
        /*
         * A click away closes a pinned card.
         *
         * The comment on the hide timer has promised this for a while and
         * nothing did it: a card asked for could only be closed with Escape or
         * the key that opened it. With a player on the card that gap bites --
         * a click inside the frame gives the keyboard to the provider, and
         * then Escape is not an answer either. mousedown rather than click, so
         * the card is gone before whatever was underneath reacts.
         */
        document.addEventListener('mousedown', (event) => {
            if (card.dataset.previewMode !== 'pinned') return;
            if (!card.classList.contains('is-visible')) return;
            if (event.target?.closest?.('.bookmark-preview-card')) return;
            this.hideBookmarkPreviewCard();
        });
        document.body.appendChild(card);
        d.previewCardElement = card;
        return card;
    }

    /** Copy, refresh and edit, from a pinned card's footer. */
    runPreviewCardAction(action) {
        const d = this.dash;
        const ctx = d.previewCardElement?._previewContext;
        const bookmark = ctx?.bookmark;
        if (!bookmark) return;
        if (action === 'refresh') {
            void this.refreshVisibleBookmarkPreview();
            return;
        }
        if (action === 'copy') {
            const url = String(bookmark.url || '');
            void navigator.clipboard?.writeText?.(url);
            d.showNotification?.(
                d.formatDashboardLabel('previewCopied', {}, 'Link copied'),
                'success'
            );
            return;
        }
        if (action === 'net') {
            this.hideBookmarkPreviewCard();
            d.netBadges?.openTests(d.netBadges.pageIdOf(bookmark), bookmark.url);
            return;
        }
        if (action === 'edit') {
            const row = ctx.openLink?.closest?.('.bookmark-link') || null;
            const ref = d.resolveBookmarkReference?.(bookmark);
            this.hideBookmarkPreviewCard();
            if (row && ref) {
                d.openBookmarkInlineEditor(row, ref);
            }
        }
    }


    /**
     * Draw the card for one bookmark.
     *
     * `context.mode` is 'peek' (hover: nothing to aim at, no footer) or
     * 'pinned' (asked for: focusable, actions, Escape closes). `anchor` is the
     * element the card sits beside — the row — so the card is placed once and
     * holds still.
     */
    /*
     * The picture is fetched by the server after the card has been drawn, so a
     * preview can arrive complete except for it. That is the trade the design
     * took — the card never waits on someone else's host — but it means "no
     * image yet" and "no image at all" look identical, and only the source
     * address tells them apart.
     */
    /*
     * How long a pending answer is reused before the card asks again.
     *
     * Long enough that sweeping the mouse across a column costs one request per
     * bookmark rather than one per pass, short enough that a picture landing in
     * the background is on screen the next time you look at that row. The
     * endpoint allows 60 requests a minute and shares that budget with
     * everything else behind the SSRF gate.
     */
    static get PENDING_MEMO_MS() { return 15_000; }

    previewMediaPending(preview) {
        return !!(preview?.imageSource && !preview?.image);
    }

    /*
     * Fill the picture in while the card is still open.
     *
     * Without this the card was right once and stale forever: the first hover
     * cached a preview with no image on the element and on the bookmark, and
     * every later hover answered from that cache, so the picture only appeared
     * after a page reload. Modelled on the health-facts refill below — ask
     * again, and repaint only if the same card is still on screen.
     */
    schedulePendingMediaRefill(card, context) {
        const { openLink, bookmark } = context || {};
        if (!openLink || !bookmark) return;

        // Bounded: a source that 404s stays pending for as long as the server's
        // backoff lasts, and retrying it on a timer forever is not free.
        // Once. The background fetch takes about as long as one round trip, and
        // a second timer per card is how a handful of open cards turned into a
        // rate-limited flood.
        if (openLink._previewMediaRefillDone) return;
        openLink._previewMediaRefillDone = true;

        window.clearTimeout(openLink._previewMediaTimer);
        openLink._previewMediaTimer = window.setTimeout(async () => {
            // forceRefresh bypasses the memo without asking the server to parse
            // the page again: the entry it holds already has the picture if the
            // background fetch has landed.
            const fresh = await this.fetchBookmarkPreviewData(openLink, bookmark, { bypassMemo: true });
            if (!fresh || this.previewMediaPending(fresh)) return;
            const ctx = card._previewContext;
            if (!card.classList.contains('is-visible') || ctx?.openLink !== openLink) return;
            this.paintPreviewCard(card, this.buildPreviewPayload(bookmark, fresh), { mode: ctx.mode });
        }, 1200);
    }

    showBookmarkPreviewCard(preview, event = null, context = null) {
        if (this.suppressed() || this.phoneLayout()) return;
        /*
         * No card for a row that is no longer on screen. A view that replaces
         * the grid takes the hovered row away without a mouseleave, so its
         * hover timer still fires -- and the card of a bookmark nobody can see
         * opened over the new view and stayed, with no row left to leave.
         */
        const row = context?.openLink;
        if (row && (!row.isConnected || !row.getClientRects().length)) return;
        const card = this.ensureBookmarkPreviewCard();
        const mode = context?.mode === 'pinned' ? 'pinned' : 'peek';

        if (context?.openLink && context?.bookmark) {
            card._previewContext = {
                openLink: context.openLink,
                bookmark: context.bookmark,
                mode,
            };
        }

        this.paintPreviewCard(card, preview, { mode });
        card.classList.add('is-visible');
        document.body.classList.add('preview-card-active');
        this.positionBookmarkPreviewCard(context?.openLink || null, event);

        if (this.previewMediaPending(preview) && card._previewContext) {
            this.schedulePendingMediaRefill(card, card._previewContext);
        }

        if (mode === 'pinned') {
            /*
             * The play button takes the focus when there is one, so the
             * keyboard path is Shift+V then Enter rather than Shift+V, Tab,
             * Tab, Enter. Escape still closes the card from either.
             */
            const poster = card.querySelector('.bookmark-preview-card-poster');
            (poster || card).focus?.();
            // The one place the card may ask the server: the figures the health
            // report holds, fetched once and redrawn when they land.
            void this.ensureHealthFactsLoaded().then((loaded) => {
                const ctx = card._previewContext;
                if (!loaded || !ctx?.bookmark || !card.classList.contains('is-visible')) return;
                this.paintPreviewFacts(card, this.buildPreviewFacts(
                    this.buildPreviewPayload(ctx.bookmark, ctx.openLink?._previewData || null),
                    this.previewParts()
                ));
            });
        }
    }

    /**
     * Fill one card element from a payload.
     *
     * Separate from showing it so the setting can draw the same card from a
     * real bookmark as the checklist is flipped — the one setting you otherwise
     * have to leave the screen and hover something to understand.
     */
    /**
     * Who published it, who wrote it, and when.
     *
     * One line under the address rather than three rows in the facts list: a
     * byline is read as a sentence, and splitting it into labelled fields makes
     * three lines out of what a reader takes in at a glance. Any of the three
     * may be missing, so the separators are drawn between what is actually
     * there.
     */
    paintPreviewByline(card, preview, want) {
        const el = card.querySelector('.bookmark-preview-card-byline');
        if (!el) return;
        const d = this.dash;
        const bits = [];
        if (want.has('byline')) {
            const site = String(preview?.siteName || '').trim();
            const author = String(preview?.author || '').trim();
            const published = Number(preview?.publishedAt || 0) || 0;
            /*
             * A site name earns its place by saying something the address does
             * not. "example.com · Example" is a stutter; "arstechnica.com · Ars
             * Technica" is not, because the name carries the spacing and capitals
             * the domain had to drop. So the name is kept whenever it differs
             * from the bare domain as written -- and only skipped when it is the
             * same string in the same shape.
             */
            const bare = String(preview?.domain || '').toLowerCase()
                .replace(/^www\./, '').split('.')[0] || '';
            if (site && site.toLowerCase() !== bare) {
                bits.push(site);
            }
            if (author) {
                bits.push(d.formatDashboardLabel('previewByAuthor', { author }, `By ${author}`));
            }
            if (published) {
                const when = new Date(published);
                if (!Number.isNaN(when.getTime())) {
                    bits.push(when.toLocaleDateString(undefined,
                        { year: 'numeric', month: 'short', day: 'numeric' }));
                }
            }
        }
        el.textContent = bits.join(' · ');
        el.hidden = bits.length === 0;
    }

    /**
     * The provider's own player, for the handful of sites that offer one.
     *
     * This is markup written by someone else, so it never touches the page's
     * DOM: it goes into a sandboxed iframe through srcdoc, which gives it its
     * own origin and no access to the dashboard around it. allow-scripts and
     * allow-same-origin are deliberately not combined -- together they let the
     * frame reach back out and undo the sandbox.
     *
     * Only opened on a pinned card. A player that starts loading because the
     * pointer crossed a link would have every hover talking to YouTube.
     */
    /** Remove the player and end whatever it was doing. */
    clearPreviewEmbed(card) {
        const el = card?.querySelector?.('.bookmark-preview-card-embed');
        if (!el) return;
        el.innerHTML = '';
        delete el.dataset.embedKey;
        el.hidden = true;
    }

    paintPreviewEmbed(card, preview, want, title, mode) {
        const el = card.querySelector('.bookmark-preview-card-embed');
        if (!el) return;
        if (!want.has('embed')) {
            this.clearPreviewEmbed(card);
            return;
        }
        /*
         * A player the reader asks for, rather than one that starts itself.
         *
         * The frame used to appear only on a pinned card, because a player
         * that loads when the pointer crosses a link has the dashboard
         * talking to YouTube on every hover. The poster keeps that promise
         * and still makes the video one click away: it is the preview picture
         * this card already holds, with a play button over it, and nothing
         * reaches the provider until that button is pressed.
         */
        const source = this.videoPlayerSource(preview);
        if (source && !el.querySelector('iframe')) {
            this.paintPreviewPoster(card, el, preview, source, title);
            return;
        }
        const html = String(preview?.embedHtml || '');
        const pinned = mode === 'pinned';
        if (!html || !pinned) {
            this.clearPreviewEmbed(card);
            return;
        }
        /*
         * Rebuilding an identical frame would restart the video on every
         * repaint -- and the card repaints for reasons that have nothing to do
         * with the player, such as a health figure arriving.
         */
        if (el.dataset.embedKey === html && el.querySelector('iframe')) {
            el.hidden = false;
            return;
        }
        /*
         * Take the player's address out of the provider's markup and build the
         * frame here, rather than putting their HTML into the page.
         *
         * The first attempt wrapped their markup in a sandboxed srcdoc frame,
         * which drew a black rectangle: measured against the real player,
         * allow-scripts without allow-same-origin gives the frame a null origin,
         * and YouTube's player will not initialise without storage. The three
         * variants side by side -- no same-origin: no video, no thumbnail;
         * with same-origin: plays; unsandboxed: plays.
         *
         * So the wrapper is gone and only the src survives the trip. What
         * actually confines this frame is frame-src in the CSP, which admits a
         * named list of providers and nothing else -- a stronger boundary than
         * a sandbox attribute, because the page cannot talk it out of the way.
         * Nothing the provider wrote is executed as markup: an href that is not
         * https, or points somewhere frame-src does not allow, yields no frame.
         */
        const src = this.embedPlayerSource(html);
        if (!src) {
            this.clearPreviewEmbed(card);
            return;
        }
        const frame = document.createElement('iframe');
        frame.className = 'bookmark-preview-card-embed-frame';
        frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        frame.setAttribute('loading', 'lazy');
        frame.setAttribute('allowfullscreen', '');
        frame.setAttribute('allow', 'accelerometer; encrypted-media; picture-in-picture; fullscreen');
        frame.title = String(title || '');
        frame.src = src;
        el.innerHTML = '';
        el.appendChild(frame);
        el.dataset.embedKey = html;
        el.hidden = false;
    }

    /**
     * Where this card's video plays, or '' when it is not a video.
     *
     * The provider's own oEmbed markup first, because it is what the provider
     * chose to hand out. Its absence is not an answer, though: a preview
     * stored before the server asked for oEmbed carries none, and a provider
     * may stop advertising it -- so the address itself is asked second. Both
     * routes end at a host frame-src already admits.
     */
    videoPlayerSource(preview) {
        // The address decides what is a video, the same way the row's mark
        // does -- a provider's oEmbed frame is not evidence of one, and a page
        // that is not a video must not offer a play button.
        if (!window.VideoLinks?.isVideoLink?.(preview?.url || '')) return '';
        const fromProvider = this.embedPlayerSource(String(preview?.embedHtml || ''));
        if (fromProvider) return fromProvider;
        return window.VideoLinks?.videoEmbedSource?.(preview?.url || '') || '';
    }

    /**
     * The poster: the picture this card already has, with a play button.
     *
     * A button rather than a click handler on the picture, so the keyboard
     * reaches it: on a pinned card Tab or Shift+V lands here and Enter starts
     * the video, which is the whole keyboard path.
     */
    paintPreviewPoster(card, el, preview, source, title) {
        const d = this.dash;
        const image = String(preview?.image || '').trim();
        const key = `poster:${source}`;
        if (el.dataset.embedKey === key && el.querySelector('.bookmark-preview-card-poster')) {
            el.hidden = false;
            return;
        }

        const label = d.formatDashboardLabel('previewPlayVideo', {}, 'Play video');
        const poster = document.createElement('button');
        poster.type = 'button';
        poster.className = 'bookmark-preview-card-poster';
        poster.title = label;
        poster.setAttribute('aria-label', label);
        if (image) {
            const picture = document.createElement('img');
            picture.className = 'bookmark-preview-card-poster-image';
            picture.src = image;
            picture.alt = '';
            picture.loading = 'lazy';
            picture.decoding = 'async';
            poster.appendChild(picture);
        } else {
            poster.classList.add('is-bare');
        }
        const mark = document.createElement('span');
        mark.className = 'bookmark-preview-card-poster-play';
        mark.setAttribute('aria-hidden', 'true');
        mark.innerHTML = '<svg viewBox="0 0 24 24" focusable="false"><path d="M8 5.5l11 6.5l-11 6.5z"/></svg>';
        poster.appendChild(mark);

        poster.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.playPreviewVideo(card, source, title);
        });
        /*
         * Enter here plays; it must not also open the row behind the card.
         *
         * The grid's own key handler listens on the document and acts on the
         * selected row, so an Enter that bubbles out of this button both
         * started the video and opened the link in a new tab. Space is caught
         * for the same reason, and because a page that scrolls under an open
         * card is its own small betrayal.
         */
        poster.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            this.playPreviewVideo(card, source, title);
        });

        el.innerHTML = '';
        el.appendChild(poster);
        el.dataset.embedKey = key;
        el.hidden = false;

        /*
         * One picture, not two.
         *
         * The poster is the card's own preview image with a play button over
         * it, so leaving the image band underneath drew the same frame twice
         * -- one of them inert. The band comes back on the next paint of a
         * card that has no video, which is where it belongs.
         */
        const band = card.querySelector('.bookmark-preview-card-image-wrap');
        if (band) band.hidden = true;
    }

    /**
     * Swap the poster for the player, and keep the card open.
     *
     * Pinning is the point: a peek card closes when the pointer leaves it, and
     * a video that stops because your hand moved is worse than no video. The
     * frame autoplays because the reader just pressed play -- the click is the
     * consent the browser's own autoplay rules ask for.
     */
    playPreviewVideo(card, source, title) {
        const el = card.querySelector('.bookmark-preview-card-embed');
        if (!el || !source) return;

        const frame = document.createElement('iframe');
        frame.className = 'bookmark-preview-card-embed-frame';
        frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        frame.setAttribute('allowfullscreen', '');
        frame.setAttribute('allow', 'autoplay; accelerometer; encrypted-media; picture-in-picture; fullscreen');
        frame.title = String(title || '');
        frame.src = this.autoplayed(source);
        /*
         * A way out that does not depend on the keyboard.
         *
         * Once the pointer lands inside the player, the frame has the focus
         * and it belongs to the provider: Escape goes to YouTube, not to this
         * page, and the card cannot hear it. So the player carries its own
         * close -- and the card takes the focus back when the pointer leaves
         * it, which is what makes Escape work again.
         */
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'bookmark-preview-card-embed-close';
        const closeLabel = this.dash.formatDashboardLabel('previewStopVideo', {}, 'Stop the video');
        close.title = closeLabel;
        close.setAttribute('aria-label', closeLabel);
        close.textContent = '✕';
        close.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.hideBookmarkPreviewCard();
            card._previewContext?.openLink?.focus?.();
        });

        el.innerHTML = '';
        el.appendChild(frame);
        el.appendChild(close);
        el.dataset.embedKey = `player:${source}`;
        el.hidden = false;

        /*
         * The still picture goes while the player is up: it is the same frame
         * of the same video, and two of them stacked reads as a card that has
         * not noticed what it is doing.
         */
        const picture = card.querySelector('.bookmark-preview-card-image-wrap');
        if (picture) picture.hidden = true;

        const context = card._previewContext;
        if (context) context.mode = 'pinned';
        this.applyPreviewCardMode(card, 'pinned');
        // The related chips were drawn to be read; a pinned card's are buttons.
        this.paintPreviewRelated(card, this.previewParts());
        card.focus?.();
    }

    /** The same address, asked to start playing. */
    autoplayed(source) {
        try {
            const url = new URL(source);
            url.searchParams.set('autoplay', '1');
            return url.href;
        } catch (_error) {
            return source;
        }
    }

    /**
     * The player's address, from the provider's markup.
     *
     * Parsed rather than inserted: the markup is written by whichever site the
     * bookmark points at, and this is the one value taken from it. Anything that
     * is not an https iframe source is refused, so a provider that answered with
     * something other than a player gets no frame at all.
     */
    embedPlayerSource(html) {
        const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
        const src = parsed.querySelector('iframe[src]')?.getAttribute('src') || '';
        // Markup with no frame in it is not a player. Left to the resolver
        // below, '' becomes the dashboard's own address, which on an https
        // install is a perfectly valid https URL and passed for one.
        if (!src) return '';
        try {
            const url = new URL(src, window.location.href);
            return url.protocol === 'https:' ? url.href : '';
        } catch (_error) {
            return '';
        }
    }

    paintPreviewCard(card, preview, { mode = 'peek', parts = null } = {}) {
        const d = this.dash;
        const want = parts || this.previewParts();

        const text = (selector, value) => {
            const el = card.querySelector(selector);
            if (!el) return null;
            const shown = String(value || '').trim();
            el.textContent = shown;
            el.hidden = !shown;
            return el;
        };

        const title = String(preview?.title || '').trim()
            || String(preview?.url || '').trim()
            || d.formatDashboardLabel('previewUntitledLink', {}, 'Untitled link');
        card.querySelector('.bookmark-preview-card-title').textContent = title;
        text('.bookmark-preview-card-domain', this.formatPreviewAddress(preview));

        const favWrap = card.querySelector('.bookmark-preview-card-fav');
        const favImg = favWrap?.querySelector('img');
        const iconSrc = this.resolvePreviewIconSrc(preview?.icon);
        if (favWrap && favImg) {
            favWrap.hidden = !iconSrc;
            if (iconSrc) favImg.src = iconSrc;
            else favImg.removeAttribute('src');
        }

        this.paintPreviewPill(card, preview, want);

        const imageWrap = card.querySelector('.bookmark-preview-card-image-wrap');
        const imageEl = card.querySelector('.bookmark-preview-card-image');
        // A card with news leads with the news picture; the page's own picture
        // stays off it (it was the cropped logo in a side column).
        const hasNews = Boolean(preview?.news?.newest);
        const image = want.has('image') && !hasNews ? this.resolvePreviewImageSrc(preview?.image) : '';
        if (image) {
            imageEl.alt = title;
            imageEl.src = image;
            // Shown once it loads: a card with no picture is a normal card,
            // never a broken one.
            imageWrap.hidden = false;
        } else {
            imageEl.removeAttribute('src');
            imageEl.alt = '';
            imageWrap.hidden = true;
        }

        this.paintPreviewByline(card, preview, want);
        this.paintPreviewEmbed(card, preview, want, title, mode);
        this.paintPreviewNews(card, preview);

        const description = want.has('description') ? String(preview?.description || '').trim() : '';
        text('.bookmark-preview-card-description', description);

        // The note is the one line on the card nobody else could have written,
        // and it used to be the faintest thing on it. Clamped by CSS only — the
        // 140-character cut in JavaScript landed mid-word for no reason.
        const noteText = want.has('note') ? String(preview?.note || '').trim() : '';
        const noteEl = card.querySelector('.bookmark-preview-card-note');
        if (noteEl) {
            noteEl.hidden = !noteText;
            noteEl.querySelector('.bookmark-preview-card-note-label').textContent =
                d.formatDashboardLabel('previewYourNote', {}, 'Your note');
            noteEl.querySelector('.bookmark-preview-card-note-text').textContent = noteText;
        }

        const tagsEl = card.querySelector('.bookmark-preview-card-tags');
        const tags = want.has('tags') && Array.isArray(preview?.tags) ? preview.tags.filter(Boolean) : [];
        if (tagsEl) {
            tagsEl.innerHTML = '';
            tags.forEach((tag) => {
                const chip = document.createElement('span');
                chip.className = 'bookmark-tag-chip';
                chip.textContent = tag;
                window.TagColors?.paint(chip, tag);
                tagsEl.appendChild(chip);
            });
            tagsEl.hidden = tags.length === 0;
        }

        this.paintPreviewRelated(card, want);

        const facts = this.buildPreviewFacts(preview, want);
        this.paintPreviewFacts(card, facts);
        card.dataset.previewNet = want.has('status') && preview?.netChecks?.length ? '1' : '';

        // A link with no description, no picture and nothing to report would
        // otherwise be a title over empty space.
        const emptyEl = card.querySelector('.bookmark-preview-card-empty');
        if (emptyEl) {
            const bare = !description && !image && !noteText && !tags.length && !facts.length;
            emptyEl.textContent = bare
                ? d.formatDashboardLabel('previewNoDescription', {}, 'No description was fetched from this page.')
                : '';
            emptyEl.hidden = !bare;
        }

        this.applyPreviewCardMode(card, mode);
    }

    /**
     * The "Related" row: a few chips for the links that belong with this one.
     * Filled when the server answers, after the rest of the card is drawn, so it
     * never holds the card back; a card that has moved on to another bookmark by
     * then is left alone. A peek card takes no pointer events, so its chips are
     * only read; a pinned card's are buttons.
     */
    paintPreviewRelated(card, want) {
        const row = card.querySelector('.bookmark-preview-card-related');
        if (!row) return;
        row.innerHTML = '';
        row.hidden = true;
        const related = this.dash.related;
        const bookmark = card._previewContext?.bookmark;
        const token = {};
        card._relatedToken = token;
        if (!related || !want.has('related') || !bookmark?.url) return;
        const mode = card._previewContext.mode;
        void related.for(bookmark).then((links) => {
            if (card._relatedToken !== token || !card.classList.contains('is-visible')) return;
            if (card._previewContext?.bookmark !== bookmark || !links.length) return;
            const label = document.createElement('span');
            label.className = 'bookmark-preview-card-related-label';
            label.textContent = this.dash.formatDashboardLabel('previewRelated', {}, 'Related');
            row.appendChild(label);
            related.chips(links, { clickable: mode === 'pinned' }).forEach((chip) => row.appendChild(chip));
            row.hidden = false;
            // The row made the card taller after it was placed: keep it on screen.
            const anchor = card._previewContext?.openLink;
            if (anchor) this.positionBookmarkPreviewCard(anchor);
        });
    }

    /** Peek takes no pointer events and carries no actions; pinned does both. */
    applyPreviewCardMode(card, mode) {
        const d = this.dash;
        card.dataset.previewMode = mode;
        card.classList.toggle('is-pinned', mode === 'pinned');
        const foot = card.querySelector('.bookmark-preview-card-foot');
        if (foot) {
            foot.hidden = mode !== 'pinned';
            if (mode === 'pinned') {
                foot.querySelector('[data-preview-action="copy"]').textContent =
                    d.formatDashboardLabel('previewActionCopy', {}, 'Copy');
                foot.querySelector('[data-preview-action="refresh"]').textContent =
                    d.formatDashboardLabel('previewActionRefresh', {}, 'Refresh');
                foot.querySelector('[data-preview-action="edit"]').textContent =
                    d.formatDashboardLabel('previewActionEdit', {}, 'Edit');
                // Only a bookmark with checks has somewhere to go.
                const net = foot.querySelector('[data-preview-action="net"]');
                if (net) {
                    net.textContent = d.formatDashboardLabel('previewActionNet', {}, 'Network checks');
                    net.hidden = card.dataset.previewNet !== '1';
                }
            }
        }
        if (mode === 'pinned') {
            card.setAttribute('role', 'dialog');
            card.setAttribute('aria-label', d.formatDashboardLabel('previewCardAria', {}, 'Bookmark preview'));
            card.setAttribute('tabindex', '-1');
        } else {
            card.removeAttribute('role');
            card.removeAttribute('aria-label');
            card.removeAttribute('tabindex');
        }
    }

    /** The address, once — the domain, with the path when there is one. */
    formatPreviewAddress(preview) {
        const domain = String(preview?.domain || '').trim();
        const url = String(preview?.url || '').trim();
        if (!domain) return url;
        try {
            const parsed = new URL(url);
            const path = `${parsed.pathname}${parsed.search}`.replace(/\/$/, '');
            const host = parsed.host || domain;
            return path && path !== '/' ? `${host}${path}` : host;
        } catch (_error) {
            return domain;
        }
    }

    /** Bare filenames are served from /data/icons/, as everywhere else. */
    /*
     * The card draws the cached copy, and only that.
     *
     * This used to be safeHttpResourceUrl, which exists to reject javascript:
     * and data: and so demands an http(s) address. Once the image became a path
     * on our own origin that call mangled it: ensureHttpUrl prepended a scheme
     * and turned /data/preview-images/x.png into the host "data". The card drew
     * nothing and asked DNS about a hostname that does not exist.
     *
     * Nothing else is accepted. A stored remote address is not merely
     * unnecessary now that media is cached — drawing one is the leak the cache
     * exists to close, so it is refused here rather than sanitised.
     */
    resolvePreviewImageSrc(image) {
        const value = String(image || '').trim();
        const prefix = '/data/preview-images/';
        if (!value.startsWith(prefix)) return '';
        const name = value.slice(prefix.length);
        if (!name || name.includes('/') || name.includes('..')) return '';
        return value;
    }

    resolvePreviewIconSrc(icon) {
        const value = String(icon || '').trim();
        if (!value) return '';
        if (/^(https?:|data:|\/)/i.test(value)) return value;
        return `/data/icons/${encodeURIComponent(value)}`;
    }

    /** The status pill: the question the rest of the app exists to answer. */
    paintPreviewPill(card, preview, parts) {
        const d = this.dash;
        const pill = card.querySelector('.bookmark-preview-card-pill');
        if (!pill) return;
        const checked = parts.has('status') ? preview?.checked : null;
        if (!checked) {
            pill.hidden = true;
            pill.className = 'bookmark-preview-card-pill';
            return;
        }
        let tone = 'unknown';
        let label = d.formatDashboardLabel('previewStatusUnchecked', {}, 'Not checked');
        if (checked.state === 'online') {
            // Slow is still online — but "2.4 s" beside a green dot reads as
            // fine, and it is the thing worth noticing.
            const slow = checked.ping >= 1500;
            tone = slow ? 'warn' : 'ok';
            label = slow
                ? d.formatDashboardLabel('previewStatusSlow', {}, 'Slow')
                : d.formatDashboardLabel('previewStatusOnline', {}, 'Online');
        } else if (checked.state === 'offline') {
            tone = 'bad';
            label = d.formatDashboardLabel('previewStatusOffline', {}, 'Offline');
        }
        pill.className = `bookmark-preview-card-pill is-${tone}`;
        pill.textContent = label;
        pill.hidden = false;
    }

    /**
     * The facts strip: label, value, and a tone for the values that carry one.
     *
     * Every row is optional and every row is derived from what is already in
     * memory. "Never opened" is a row rather than nothing — it is the most
     * interesting state a bookmark can be in, and the old card hid it.
     */
    buildPreviewFacts(preview, parts = null) {
        const d = this.dash;
        const want = parts || this.previewParts();
        const rows = [];
        const checked = preview?.checked;
        if (want.has('status') && checked) {
            if (checked.state === 'offline') {
                rows.push({
                    label: d.formatDashboardLabel('previewFactFailing', {}, 'Failing'),
                    value: checked.error || d.formatDashboardLabel('previewStatusOffline', {}, 'Offline'),
                    muted: preview.health?.brokenSince
                        ? this.formatPreviewAgo(preview.health.brokenSince)
                        : this.formatPreviewAgo(checked.lastChecked),
                    tone: 'bad',
                });
            } else if (checked.ping > 0 || checked.lastChecked) {
                rows.push({
                    label: d.formatDashboardLabel('previewFactChecked', {}, 'Checked'),
                    value: checked.ping > 0 ? `${checked.ping} ms` : '—',
                    muted: this.formatPreviewAgo(checked.lastChecked),
                    tone: checked.ping >= 1500 ? 'warn' : 'good',
                });
            }
        }
        /*
         * When the web lost this page, beside how long it has been failing here.
         *
         * Only for a link that is actually failing: a working page has no death
         * to report, and the archive's view of a page that briefly 500'd is not
         * news. It sits directly under the failure it explains, because "failing
         * since Tuesday" and "gone since 2019" only make sense together.
         */
        const archive = want.has('status') ? preview?.archive : null;
        if (archive?.diedAt && checked?.state === 'offline') {
            rows.push({
                label: d.formatDashboardLabel('previewFactGoneSince', {}, 'Gone from the web'),
                value: this.formatPreviewDate(archive.diedAt),
                muted: archive.snapshot
                    ? d.formatDashboardLabel('previewFactArchiveHasCopy', {}, 'the archive has a copy')
                    : '',
                tone: 'bad',
            });
        }

        const health = want.has('status') ? preview?.health : null;
        if (health?.uptime30d !== null && health?.uptime30d !== undefined && health?.uptimeSamples) {
            rows.push({
                label: d.formatDashboardLabel('previewFactUptime', {}, 'Uptime'),
                // 100% is for no failure at all.
                value: `${(Number(health.uptime30d) < 1 ? Math.min(99.99, Number(health.uptime30d) * 100) : 100).toFixed(2)}%`,
                muted: d.formatDashboardLabel('previewFactUptimeWindow', {}, 'over 30 days'),
            });
        }
        if (health?.certExpiresAt) {
            const days = Math.round((health.certExpiresAt - Date.now()) / 86400000);
            if (days <= 30) {
                rows.push({
                    label: d.formatDashboardLabel('previewFactCert', {}, 'Cert'),
                    value: d.formatDashboardLabel('previewFactCertExpires', { count: days }, `Expires in ${days} days`),
                    tone: days <= 14 ? 'bad' : 'warn',
                });
            }
        }
        /*
         * The network checks, one line each with the last day beside the value.
         * Three at most, worst first; the rest is a count. Read from what the
         * row chips already hold, so a hover asks the server for nothing.
         */
        if (want.has('status') && Array.isArray(preview?.netChecks) && preview.netChecks.length) {
            const trend = window.NetTrend;
            preview.netChecks.slice(0, 3).forEach((check) => {
                const value = check.state === 'down'
                    ? d.formatDashboardLabel('previewNetDown', {}, 'Down')
                    : (check.ms > 0 ? (trend?.formatMs?.(check.ms) || `${check.ms} ms`) : check.detail);
                rows.push({
                    label: check.label,
                    value,
                    spark: trend?.hasSpark?.(check.spark)
                        ? trend.sparkSvg(check.spark, { width: 72, height: 18, label: d.formatDashboardLabel('previewNetSpark', {}, 'Response time, last 24 hours, now') })
                        : '',
                    tone: { down: 'bad', warn: 'warn', slow: 'warn' }[check.state] || '',
                });
            });
            if (preview.netChecks.length > 3) {
                rows.push({
                    label: d.formatDashboardLabel('previewNetMore', { count: preview.netChecks.length - 3 }, `+${preview.netChecks.length - 3} more checks`),
                    value: '',
                });
            }
        }
        if (want.has('opens')) {
            const openCount = Number(preview?.openCount || 0);
            if (openCount > 0) {
                rows.push({
                    label: d.formatDashboardLabel('previewFactOpens', {}, 'Opens'),
                    value: String(openCount),
                    muted: preview?.lastOpened ? this.formatLastOpenedShared(preview.lastOpened) : '',
                });
            } else {
                // The old card hid this row entirely, so the state worth acting
                // on was the one state it never showed.
                rows.push({
                    label: d.formatDashboardLabel('previewFactOpens', {}, 'Opens'),
                    value: d.formatDashboardLabel('previewNeverOpened', {}, 'Never opened'),
                    // When it was saved, not when it was last anything — "never
                    // opened · just now" reads as a contradiction.
                    muted: preview?.createdAt
                        ? d.formatDashboardLabel('previewSavedAgo', { ago: this.formatPreviewAgo(preview.createdAt) },
                            `saved ${this.formatPreviewAgo(preview.createdAt)}`)
                        : '',
                    tone: 'warn',
                });
            }
        }
        if (want.has('location')) {
            const shortcut = String(preview?.shortcut || '').trim();
            const location = String(preview?.location || '').trim();
            if (shortcut || location) {
                rows.push({
                    label: d.formatDashboardLabel('previewFactKey', {}, 'Key'),
                    value: shortcut,
                    key: Boolean(shortcut),
                    muted: location,
                });
            }
        }
        return rows;
    }

    paintPreviewFacts(card, rows) {
        const list = card.querySelector('.bookmark-preview-card-facts');
        if (!list) return;
        list.innerHTML = '';
        rows.forEach((row) => {
            const dt = document.createElement('dt');
            dt.textContent = row.label;
            const dd = document.createElement('dd');
            if (row.tone) dd.classList.add(`is-${row.tone}`);
            if (row.spark) {
                const spark = document.createElement('span');
                spark.className = 'bookmark-preview-card-spark';
                spark.innerHTML = row.spark;
                dd.appendChild(spark);
            }
            if (row.value) {
                const strong = document.createElement(row.key ? 'kbd' : 'b');
                strong.textContent = row.value;
                dd.appendChild(strong);
            }
            if (row.muted) {
                const muted = document.createElement('span');
                muted.className = 'bookmark-preview-card-muted';
                muted.textContent = row.value ? ` · ${row.muted}` : row.muted;
                dd.appendChild(muted);
            }
            list.appendChild(dt);
            list.appendChild(dd);
        });
        list.hidden = rows.length === 0;
    }


    /** The category or widget a row stands in. */
    previewColumnOf(row) {
        return row?.closest?.('.category') || null;
    }

    /** Whether a card at this place would lie over another category or widget. */
    coversNeighbour(row, x, y, width, height) {
        const own = this.previewColumnOf(row);
        if (!own) return false;
        return [...document.querySelectorAll('.category')].some((block) => {
            if (block === own || block.contains(own) || own.contains(block)) return false;
            const r = block.getBoundingClientRect();
            return r.width > 0 && r.height > 0
                && r.left < x + width && r.right > x && r.top < y + height && r.bottom > y;
        });
    }

    /**
     * Place the card near its row, once: beside it over empty space, else
     * under it.
     *
     * It used to be repositioned on every pixel of mousemove, so reaching it
     * meant chasing something that moved away, and on a dense grid it slid
     * across the rows underneath. Anchored to the row it describes, it holds
     * still — the keyboard path already did exactly this.
     */
    positionBookmarkPreviewCard(anchor, event = null) {
        const d = this.dash;
        const card = d.previewCardElement;
        if (!card) return;
        const margin = 12;
        const gap = 16;

        // offsetWidth/Height ignore the open animation's scale transform, which
        // made the card look narrower than it ends up and the flip miscount.
        card.classList.remove('is-narrow');
        card.style.maxWidth = '';
        let width = card.offsetWidth || 360;
        let height = card.offsetHeight || 140;
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = window.innerHeight;

        const row = anchor?.closest?.('.bookmark-link') || anchor || null;
        const box = row?.getBoundingClientRect?.();
        let left;
        let top;
        if (box && box.width) {
            const right = box.right + gap;
            const toLeft = box.left - width - gap;
            const fitsRight = right + width <= vw - margin;
            const fitsLeft = toLeft >= margin;
            const besideTop = Math.min(Math.max(margin, box.top), Math.max(margin, vh - height - margin));
            const free = (x) => !this.coversNeighbour(row, x, besideTop, width, height);
            const fitsBelow = () => box.bottom + gap + height <= vh - margin;
            const fitsAbove = () => box.top - gap - height >= margin;
            top = box.top;
            if (fitsRight && free(right)) {
                left = right;
            } else if (fitsLeft && free(toLeft)) {
                left = toLeft;
            } else {
                // Beside it stands another category, or nothing fits there. So
                // under the row (above near the bottom edge), within its own
                // column: it covers rows of the list you are in, and a peek
                // lets the pointer through to those. A card with its picture
                // on the left is wider than a column; it goes on top then.
                const column = this.previewColumnOf(row)?.getBoundingClientRect();
                if (column && width > column.width && column.width >= 260) {
                    card.classList.add('is-narrow');
                    card.style.maxWidth = `${Math.floor(column.width)}px`;
                    width = card.offsetWidth || width;
                    height = card.offsetHeight || height;
                }
                if (fitsBelow() || fitsAbove() || !(fitsRight || fitsLeft)) {
                    left = column ? Math.max(column.left, Math.min(box.left, column.right - width)) : box.left;
                    top = fitsBelow() || !fitsAbove() ? box.bottom + gap : box.top - height - gap;
                } else {
                    // Too tall for above and below: covering a neighbour is
                    // better than covering the row itself.
                    card.classList.remove('is-narrow');
                    card.style.maxWidth = '';
                    width = card.offsetWidth || width;
                    height = card.offsetHeight || height;
                    left = fitsRight ? right : toLeft;
                }
            }
        } else {
            const x = Number(event?.clientX ?? vw / 2);
            const y = Number(event?.clientY ?? vh / 2);
            left = x + gap;
            if (left + width > vw - margin) left = x - width - gap;
            top = y + gap;
        }

        left = Math.min(Math.max(margin, left), Math.max(margin, vw - width - margin));
        top = Math.min(Math.max(margin, top), Math.max(margin, vh - height - margin));

        card.style.left = `${left}px`;
        card.style.top = `${top}px`;
    }


    hideBookmarkPreviewCard() {
        const d = this.dash;
        if (!d.previewCardElement) return;
        /*
         * Tear the player down rather than hide it. display:none stops a frame
         * being drawn, not being alive: it keeps its connection to the provider
         * and keeps playing, so a card dismissed during a video goes on making
         * sound from nowhere. Emptying the container is what actually ends it.
         */
        this.clearPreviewEmbed(d.previewCardElement);
        d.previewCardElement.classList.remove('is-visible', 'is-pinned');
        d.previewCardElement.dataset.previewMode = '';
        d.previewCardElement._previewContext = null;
        d._previewCardHovered = false;
        document.body.classList.remove('preview-card-active');
    }


    dismissBookmarkPreviewInteractions() {
        const hoverLinks = document.querySelectorAll('.bookmark-open');
        hoverLinks.forEach((linkEl) => {
            if (linkEl && linkEl._previewHoverTimer) {
                clearTimeout(linkEl._previewHoverTimer);
                linkEl._previewHoverTimer = null;
            }
            if (linkEl) {
                linkEl._previewHoverActive = false;
            }
        });
        this.hideBookmarkPreviewCard();
    }

}

DashboardPreview.PHONE = '(max-width: 767px)';
window.DashboardPreview = DashboardPreview;
