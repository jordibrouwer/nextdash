/**
 * Per-category bookmark sort modes (order / az / opened / added / opens / issues).
 *
 * `opened` was called `recent` and sorted on lastOpened, while Config →
 * Bookmarks used the same word for createdAt and labelled it "Recently added".
 * The old value is still accepted so stored categories keep working.
 */
(function () {
    const VALID_MODES = new Set(['order', 'az', 'opened', 'added', 'opens', 'issues']);

    function normalizeSortMode(mode) {
        const value = String(mode || 'order').toLowerCase();
        if (value === 'custom' || value === 'manual') {
            return 'order';
        }
        if (value === 'a-z' || value === 'alphabetical' || value === 'name') {
            return 'az';
        }
        if (value === 'recent' || value === 'recently' || value === 'recently-used' || value === 'rec') {
            return 'opened';
        }
        if (value === 'created' || value === 'newest') {
            return 'added';
        }
        if (value === 'most-used' || value === 'opencount') {
            return 'opens';
        }
        return VALID_MODES.has(value) ? value : 'order';
    }

    function isPersistedCategory(dash, categoryId) {
        const id = String(categoryId ?? '');
        return (dash.categories || []).some((cat) => String(cat.id) === id);
    }

    function getCategorySortMode(dash, category) {
        if (!dash || !category || category.isSmartCollection === true) {
            return 'order';
        }
        const id = String(category.id ?? '');
        if (category.sortMode != null && String(category.sortMode).trim() !== '') {
            return normalizeSortMode(category.sortMode);
        }
        if (isPersistedCategory(dash, id)) {
            const match = (dash.categories || []).find((cat) => String(cat.id) === id);
            return normalizeSortMode(match?.sortMode || 'order');
        }
        const pageKey = String(dash.currentPageId);
        const fromMap = dash.settings?.categorySortModes?.[pageKey]?.[id];
        return normalizeSortMode(fromMap || 'order');
    }

    function ensurePageSortMap(dash, pageId) {
        if (!dash.settings.categorySortModes) {
            dash.settings.categorySortModes = {};
        }
        const pageKey = String(pageId);
        if (!dash.settings.categorySortModes[pageKey]) {
            dash.settings.categorySortModes[pageKey] = {};
        }
        return dash.settings.categorySortModes[pageKey];
    }

    function setCategorySortMode(dash, categoryId, mode, options = {}) {
        const normalized = normalizeSortMode(mode);
        const id = String(categoryId ?? '');
        const current = getCategorySortMode(dash, { id });
        const next = options.toggle && current === normalized ? 'order' : normalized;
        // Every way in passes through here, so the count cannot miss one. The
        // mode is one of VALID_MODES; the category itself never goes out.
        if (next !== current) {
            window.nextdashTrack?.('category:sort', { mode: next, via: options.via || 'menu' });
        }

        if (isPersistedCategory(dash, id)) {
            const cat = (dash.categories || []).find((entry) => String(entry.id) === id);
            if (cat) {
                cat.sortMode = next;
            }
            dash.renderCore?.scheduleCategoryOrderSave?.();
            return next;
        }

        const pageMap = ensurePageSortMap(dash, dash.currentPageId);
        pageMap[id] = next;
        dash.saveSettings?.();
        return next;
    }

    function resolveFocusedCategoryId(dash) {
        const kn = dash?.keyboardNavigation;
        if (kn && Number.isFinite(kn.currentIndex) && kn.currentIndex >= 0) {
            const el = kn.navigableElements?.[kn.currentIndex];
            const fromNav = el?.closest?.('.category[data-category-id]:not([data-smart-collection="true"]):not([data-widget-id])');
            if (fromNav) {
                return fromNav.getAttribute('data-category-id') || '';
            }
        }

        const active = document.activeElement;
        const fromActive = active?.closest?.('.category[data-category-id]:not([data-smart-collection="true"]):not([data-widget-id])');
        if (fromActive) {
            return fromActive.getAttribute('data-category-id') || '';
        }

        const first = document.querySelector('.category[data-category-id]:not([data-smart-collection="true"]):not([data-widget-id])');
        return first?.getAttribute('data-category-id') || '';
    }

    function migrateLegacySortAllPages(dash) {
        if (!dash?.settings || dash.settings.categorySortModesMigrated) {
            return Promise.resolve();
        }
        if (migrateLegacySortAllPages._inFlight) {
            return migrateLegacySortAllPages._inFlight;
        }

        const fetchFn = typeof nextDashFetch === 'function' ? nextDashFetch : fetch;
        const legacy = normalizeSortMode(dash.settings.sortMethod || 'order');
        const pages = Array.isArray(dash.pages) ? dash.pages : [];

        migrateLegacySortAllPages._inFlight = (async () => {
            for (const page of pages) {
                const pageId = Number(page.id);
                if (!Number.isFinite(pageId)) {
                    continue;
                }
                try {
                    const res = await fetchFn(`/api/categories?page=${pageId}`);
                    if (!res.ok) {
                        continue;
                    }
                    const categories = await res.json();
                    let changed = false;
                    const updated = (categories || []).map((cat) => {
                        if (!cat.sortMode) {
                            changed = true;
                            return { ...cat, sortMode: legacy };
                        }
                        return cat;
                    });
                    if (!changed) {
                        continue;
                    }
                    const payload = updated.map((cat) => ({ ...cat, originalId: cat.id }));
                    const saveRes = await fetchFn(`/api/categories?page=${pageId}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload),
                        // Checked against the read above (write-api.js).
                        pageRev: window.nextDashPageRevs?.of(res) || '',
                    });
                    if (!saveRes.ok) {
                        continue;
                    }
                    dash.data?.updatePageDataCache?.(pageId, { categories: updated });
                    if (Number(dash.currentPageId) === pageId) {
                        dash.categories = dash.data?.clonePageCategories?.(updated) ?? updated;
                    }
                } catch {
                    // Best-effort per page; continue with remaining pages.
                }
            }

            delete dash.settings.sortMethod;
            delete dash.settings._sortMigratedPageIds;
            dash.settings.categorySortModesMigrated = true;
            // The deletes above never reached the server: it keeps a key a
            // save leaves out. The marker is what this pass owns.
            await dash.saveSettings?.({ keys: ['categorySortModesMigrated'] });
        })();

        return migrateLegacySortAllPages._inFlight.finally(() => {
            migrateLegacySortAllPages._inFlight = null;
        });
    }

    function label(dash, key, fallback) {
        const value = dash?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    function resolveCategoryDisplayName(dash, categoryId) {
        const id = String(categoryId ?? '');
        const fromDom = document.querySelector(
            `.category[data-category-id="${CSS.escape(id)}"]:not([data-smart-collection="true"]) .category-title-name`
        );
        if (fromDom) {
            const labelText = fromDom.title || fromDom.textContent;
            if (labelText) {
                return String(labelText).trim();
            }
        }

        const persisted = (dash?.categories || []).find((cat) => String(cat.id) === id);
        if (persisted?.name) {
            return persisted.name;
        }

        if (id === '') {
            const raw = dash?.language?.t?.('dashboard.uncategorized');
            return raw && raw !== 'dashboard.uncategorized' ? raw : 'Uncategorized';
        }

        const orphanBase = dash?.language?.t?.('dashboard.unknownCategory');
        const base = orphanBase && orphanBase !== 'dashboard.unknownCategory'
            ? orphanBase
            : 'Unknown category';
        return `${base} (${id})`;
    }

    function sortGroupAriaLabel(dash, category) {
        const categoryName = String(category?.name || resolveCategoryDisplayName(dash, category?.id ?? '')).trim();
        const groupLabel = label(dash, 'dashboard.categorySortGroupAria', 'Bookmark sort');
        if (!categoryName) {
            return groupLabel;
        }
        const withCategory = label(dash, 'dashboard.categorySortGroupForAria', 'Bookmark sort for {category}');
        return withCategory.includes('{category}')
            ? withCategory.replace('{category}', categoryName)
            : `${groupLabel} — ${categoryName}`;
    }

    // True when no bookmark can be reported as an issue: checking is off
    // globally, or no bookmark has it turned on.
    function issuesNeedChecking(dash) {
        if (dash?.settings?.showStatus === false) return true;
        const list = Array.isArray(dash?.bookmarks) ? dash.bookmarks : [];
        return !list.some((b) => b?.checkStatus || b?.monitor);
    }

    /**
     * 0 down, 1 failing or degraded, 2 certificate close to expiry, 3 fine.
     *
     * Down is what the row's own dot shows (statusMonitor), so the sort agrees
     * with what the reader sees; the other two come from the health facts the
     * dashboard already holds. A bookmark that is not checked is never an issue.
     */
    // The same window the health report warns in: certWarnDays (0 is the
    // built-in 30), overridden per host; -1 is "only once expired", -2 never.
    function certWarnsAt(dash, url, expiresAt, now) {
        let host = '';
        try { host = new URL(url).hostname.toLowerCase(); } catch { /* not a URL */ }
        const perHost = Number(dash?.settings?.certWarnByHost?.[host]) || 0;
        const days = perHost || Number(dash?.settings?.certWarnDays) || 30;
        if (days === -2) return false;
        if (days === -1) return expiresAt <= now;
        return expiresAt - now < days * 864e5;
    }

    function issueRank(dash, bookmark) {
        if (!bookmark || !(bookmark.checkStatus || bookmark.monitor)) return 3;
        if (dash?.statusMonitor?.getBookmarkReachability?.(bookmark) === 'offline') return 0;
        const facts = window.HealthFacts?.get?.(bookmark.url);
        if (facts && !facts.errorIgnored && (facts.brokenSince > 0 || facts.downSince > 0)) return 1;
        if (facts?.certExpiresAt && certWarnsAt(dash, bookmark.url, facts.certExpiresAt, Date.now())) return 2;
        return 3;
    }


    // ─── Surprise me ─────────────────────────────────────────────────────────
    // One pick for every way in: the dice in a category header and the
    // `:goto` rows. The last pick per scope lives in memory only; a reload
    // starting fresh is fine, the point is just not to repeat oneself.
    const lastSurprisePick = new Map();

    function surpriseOpen(dash, scopeKey, bookmarks) {
        const pool = (bookmarks || []).filter((b) => b && String(b.url || '').trim());
        if (pool.length === 0) {
            dash?.showNotification?.(label(dash, 'dashboard.surpriseNothing', 'Nothing to open.'), 'info');
            return null;
        }
        // A bookmark that is down is a poor surprise; the row's own status dot
        // is the source (the same one "Issues first" ranks on). When every
        // candidate is down there is nothing better to offer, so they all stay.
        const up = pool.filter((b) => dash?.statusMonitor?.getBookmarkReachability?.(b) !== 'offline');
        let candidates = up.length ? up : pool;
        const last = lastSurprisePick.get(scopeKey);
        // The same address can be in there twice, and be all there is.
        const other = candidates.filter((b) => b.url !== last);
        if (other.length) candidates = other;
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        lastSurprisePick.set(scopeKey, pick.url);
        dash.searchComponent.openBookmark(pick, { source: 'surprise' });
        return pick;
    }

    // The bookmarks a category shows, read from its rows so that what the
    // dice picks from is what the reader sees (sorted, filtered, virtual).
    function categoryRowBookmarks(dash, categoryEl) {
        const byUrl = new Map();
        (dash.bookmarks || []).forEach((b) => { if (b?.url && !byUrl.has(b.url)) byUrl.set(b.url, b); });
        const seen = new Set();
        const out = [];
        categoryEl.querySelectorAll('.bookmark-link[data-bookmark-url]').forEach((row) => {
            const url = row.getAttribute('data-bookmark-url');
            const bookmark = byUrl.get(url);
            if (bookmark && !seen.has(url)) {
                seen.add(url);
                out.push(bookmark);
            }
        });
        return out;
    }

    function createSurpriseButton(dash, categoryId) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'category-surprise-btn';
        // Shown once the rows say there are two to choose between.
        btn.hidden = true;
        btn.title = label(dash, 'dashboard.surpriseTitle', 'Surprise me');
        btn.innerHTML = '<svg viewBox="0 0 16 16" width="1em" height="1em" aria-hidden="true" focusable="false">'
            + '<rect x="2" y="2" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.4"/>'
            + '<circle cx="5.5" cy="5.5" r="1" fill="currentColor"/><circle cx="8" cy="8" r="1" fill="currentColor"/>'
            + '<circle cx="10.5" cy="10.5" r="1" fill="currentColor"/></svg>';
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const categoryEl = btn.closest('.category[data-category-id]');
            if (!categoryEl) return;
            surpriseOpen(dash, `page:${dash.currentPageId}:cat:${categoryId}`, categoryRowBookmarks(dash, categoryEl));
        });
        return btn;
    }

    // The dice is a sibling of the sort strip, not part of it: the strip's
    // width is what the header budgets for (see the sort menu spec), and the
    // dice only takes room while the header is hovered or focused.
    function syncSurpriseButton(dash, categoryEl) {
        const categoryId = String(categoryEl.getAttribute('data-category-id') ?? '');
        let btn = categoryEl.querySelector('.category-surprise-btn');
        if (!btn) {
            const controls = categoryEl.querySelector('.category-sort-controls');
            if (!controls?.parentNode) return;
            btn = createSurpriseButton(dash, categoryId);
            controls.parentNode.insertBefore(btn, controls);
        }
        const name = resolveCategoryDisplayName(dash, categoryId);
        const aria = label(dash, 'dashboard.surpriseAria', 'Surprise me: open a random bookmark from {category}');
        btn.setAttribute('aria-label', aria.replace('{category}', name));
        btn.hidden = categoryRowBookmarks(dash, categoryEl).length < 2;
    }

    function createSortControls(dash, category, renderCore) {
        const sortMode = getCategorySortMode(dash, category);
        const categoryName = String(category?.name || resolveCategoryDisplayName(dash, category?.id ?? '')).trim();
        const controls = document.createElement('span');
        controls.className = 'category-sort-controls';
        controls.setAttribute('data-sort-mode', sortMode);
        controls.setAttribute('role', 'group');
        controls.setAttribute('aria-label', sortGroupAriaLabel(dash, category));

        // `short` is for the chip in front of the ⋯, where width is scarce;
        // `full` is for the menu, which has room, and where "Rec" or "Top"
        // left the reader guessing what they would get.
        const modes = [
            { mode: 'az', short: 'A–Z', full: 'A–Z', aria: 'dashboard.categorySortAZAria' },
            {
                mode: 'opened',
                short: label(dash, 'dashboard.categorySortRecentShort', 'Rec'),
                full: label(dash, 'dashboard.sortModeOpened', 'Last opened'),
                aria: 'dashboard.categorySortRecentAria',
            },
            {
                mode: 'added',
                short: label(dash, 'dashboard.categorySortAddedShort', 'New'),
                full: label(dash, 'dashboard.sortModeAdded', 'Newest'),
                aria: 'dashboard.categorySortAddedAria',
            },
            {
                mode: 'opens',
                short: label(dash, 'dashboard.categorySortOpensShort', 'Top'),
                full: label(dash, 'dashboard.sortModeOpens', 'Most opened'),
                aria: 'dashboard.categorySortOpensAria',
            },
            {
                mode: 'issues',
                short: label(dash, 'dashboard.categorySortIssuesShort', 'Issues'),
                full: label(dash, 'dashboard.sortModeIssues', 'Issues first'),
                aria: 'dashboard.categorySortIssuesAria',
                // Without link checking nothing is ever an issue, so the order
                // would silently stay manual; say why in the menu.
                hint: issuesNeedChecking(dash)
                    ? label(dash, 'dashboard.categorySortIssuesHint', 'Needs link checking') : '',
            },
        ];

        // One button, not four. Four sort buttons on every category header —
        // and the header is repeated per category — took more width than the
        // bookmark names beside them. The active mode stays visible because it
        // is the one thing worth knowing at a glance; the rest move behind a ⋯.
        //
        // In manual order, which is the default, even that button is dropped:
        // there is no sort to report, so the header shows nothing but the ⋯.
        const active = modes.find((m) => m.mode === sortMode) || null;

        if (active) {
            const current = document.createElement('button');
            current.type = 'button';
            current.className = 'category-sort-btn is-active';
            current.textContent = active.short;
            current.setAttribute('data-sort-mode', active.mode);
            current.setAttribute('aria-pressed', 'true');
            const activeLabel = label(dash, active.aria, active.mode);
            current.setAttribute('aria-label',
                categoryName ? `${activeLabel} (${categoryName})` : activeLabel);
            // Clicking the active mode turns it off, back to manual order —
            // the same toggle the four buttons had.
            current.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                applyMode(active.mode);
            });
            controls.appendChild(current);
        }

        const menuBtn = document.createElement('button');
        menuBtn.type = 'button';
        menuBtn.className = 'category-sort-menu-btn';
        menuBtn.textContent = '⋯';
        menuBtn.setAttribute('aria-haspopup', 'menu');
        menuBtn.setAttribute('aria-expanded', 'false');
        const menuLabel = label(dash, 'dashboard.categorySortMenuAria', 'Sort this category');
        menuBtn.setAttribute('aria-label',
            categoryName ? `${menuLabel} (${categoryName})` : menuLabel);
        controls.appendChild(menuBtn);

        function applyMode(mode) {
            const next = setCategorySortMode(dash, category.id || '', mode, { toggle: true });
            const categoryEl = controls.closest('.category[data-category-id]');
            if (categoryEl) {
                updateCategorySortUi(dash, categoryEl, { ...category, sortMode: next });
            }
            renderCore?.renderDashboard?.({ animate: false });
        }

        function closeMenu() {
            controls.querySelector('.category-sort-menu')?.remove();
            menuBtn.setAttribute('aria-expanded', 'false');
            document.removeEventListener('click', onOutside, true);
        }

        function onOutside(e) {
            if (!controls.contains(e.target)) closeMenu();
        }

        // ArrowDown opens it, which is what aria-haspopup="menu" promises and
        // what every native menu button does. Only the click did before.
        menuBtn.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowDown' || e.altKey || e.ctrlKey || e.metaKey) return;
            if (controls.querySelector('.category-sort-menu')) return;
            e.preventDefault();
            e.stopPropagation();
            menuBtn.click();
        });

        menuBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (controls.querySelector('.category-sort-menu')) {
                closeMenu();
                return;
            }
            // Close any other category's menu first: two open at once reads as
            // a bug, and the outside-click handler only knows about its own.
            document.querySelectorAll('.category-sort-menu').forEach((m) => m.remove());
            document.querySelectorAll('.category-sort-menu-btn[aria-expanded="true"]')
                .forEach((b) => b.setAttribute('aria-expanded', 'false'));

            const menu = document.createElement('div');
            menu.className = 'category-sort-menu';
            menu.setAttribute('role', 'menu');

            const entries = [
                { mode: 'order', full: label(dash, 'dashboard.categorySortManualShort', 'Manual'),
                  aria: 'dashboard.categorySortManualAria' },
                ...modes,
            ];
            entries.forEach(({ mode, full, aria, hint }) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'category-sort-menu-item';
                item.setAttribute('role', 'menuitemradio');
                item.setAttribute('data-sort-mode', mode);
                const on = sortMode === mode || (mode === 'order' && !active);
                item.setAttribute('aria-checked', on ? 'true' : 'false');
                if (on) item.classList.add('is-active');
                item.textContent = full;
                if (hint) item.title = hint;
                const itemLabel = label(dash, aria, mode);
                item.setAttribute('aria-label',
                    categoryName ? `${itemLabel} (${categoryName})` : itemLabel);
                item.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    closeMenu();
                    // 'order' is the absence of a sort, so it is set rather than
                    // toggled — clicking it twice must not turn a sort back on.
                    if (mode === 'order') {
                        const next = setCategorySortMode(dash, category.id || '', 'order', { toggle: false });
                        const categoryEl = controls.closest('.category[data-category-id]');
                        if (categoryEl) {
                            updateCategorySortUi(dash, categoryEl, { ...category, sortMode: next });
                        }
                        renderCore?.renderDashboard?.({ animate: false });
                        return;
                    }
                    applyMode(mode);
                });
                menu.appendChild(item);
            });

            controls.appendChild(menu);
            menuBtn.setAttribute('aria-expanded', 'true');
            menu.querySelector('.category-sort-menu-item.is-active, .category-sort-menu-item')?.focus();
            document.addEventListener('click', onOutside, true);
        });

        controls.addEventListener('keydown', (e) => {
            const menu = controls.querySelector('.category-sort-menu');
            if (e.key === 'Escape' && menu) {
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
                menuBtn.focus();
                return;
            }
            const items = menu
                ? [...menu.querySelectorAll('.category-sort-menu-item')]
                : [...controls.querySelectorAll('.category-sort-btn, .category-sort-menu-btn')];
            const index = items.indexOf(document.activeElement);
            if (index < 0) {
                return;
            }
            const forward = menu ? 'ArrowDown' : 'ArrowRight';
            const back = menu ? 'ArrowUp' : 'ArrowLeft';
            if (e.key === forward && index < items.length - 1) {
                e.preventDefault();
                e.stopPropagation();
                items[index + 1].focus();
            } else if (e.key === back && index > 0) {
                e.preventDefault();
                e.stopPropagation();
                items[index - 1].focus();
            }
        });

        return controls;
    }

    function ensureCategorySortControls(dash, categoryEl, category, renderCore) {
        if (!categoryEl || !category || category.isSmartCollection === true) {
            return;
        }
        if (!categoryEl.querySelector('.category-sort-controls')) {
            const titleEl = categoryEl.querySelector('.category-title');
            if (!titleEl || !renderCore) {
                return;
            }
            const chevron = titleEl.querySelector('.category-chevron');
            const controls = createSortControls(dash, category, renderCore);
            // The full render builds the header as label + trailing wrapper, and
            // puts the controls and the chevron inside that wrapper. querySelector
            // finds the chevron at any depth, so inserting against titleEl threw
            // NotFoundError once the chevron moved into the wrapper -- which took
            // down the whole patch pass, leaving stale rows on screen. Insert into
            // the chevron's own parent, so both paths build the same header.
            if (chevron?.parentNode) {
                chevron.parentNode.insertBefore(controls, chevron);
            } else {
                (titleEl.querySelector('.category-title-trailing') || titleEl).appendChild(controls);
            }
        }
        updateCategorySortUi(dash, categoryEl, category);
    }

    // The issue ranks of the rows as drawn, in one string: when a check comes
    // back, comparing it with the stamp left at render time says whether the
    // order could have changed, without redrawing every category each time.
    function issueSignature(dash, categoryEl) {
        const byUrl = new Map();
        (dash.bookmarks || []).forEach((b) => { if (b?.url && !byUrl.has(b.url)) byUrl.set(b.url, b); });
        return [...categoryEl.querySelectorAll('.bookmark-link[data-bookmark-url]')]
            .map((row) => issueRank(dash, byUrl.get(row.getAttribute('data-bookmark-url'))))
            .join('');
    }

    let resortTimer = null;
    function resortIssueCategories() {
        const dash = window.dashboardInstance;
        if (!dash) return;
        const stale = [...document.querySelectorAll('.category[data-bookmark-sort="issues"]')]
            .some((el) => el.getAttribute('data-issue-sig') !== issueSignature(dash, el));
        if (!stale) return;
        // A redraw closes an open sort menu under the reader's cursor; wait.
        if (document.querySelector('.category-sort-menu')) {
            resortTimer = setTimeout(resortIssueCategories, 1000);
            return;
        }
        dash.renderCore?.renderDashboard?.({ animate: false });
    }

    // Fired by the status dot (status.js) and by the health facts index.
    window.addEventListener('nextdash:health-changed', () => {
        clearTimeout(resortTimer);
        resortTimer = setTimeout(resortIssueCategories, 400);
    });

    function updateCategorySortUi(dash, categoryEl, category) {
        if (!categoryEl || !category || category.isSmartCollection === true) {
            return;
        }
        const sortMode = getCategorySortMode(dash, category);
        categoryEl.setAttribute('data-bookmark-sort', sortMode);
        const list = categoryEl.querySelector('.bookmarks-list[data-category-id]');
        if (list) {
            list.classList.toggle('bookmarks-list--sort-active', sortMode !== 'order');
        }
        if (sortMode === 'issues') {
            categoryEl.setAttribute('data-issue-sig', issueSignature(dash, categoryEl));
        } else {
            categoryEl.removeAttribute('data-issue-sig');
        }
        const controls = categoryEl.querySelector('.category-sort-controls');
        if (controls) {
            controls.setAttribute('data-sort-mode', sortMode);
            // The strip is one button plus a ⋯, and which button that is
            // depends on the mode — so switching sort changes the markup, not
            // just a class on a button that is always there. Rebuild it.
            const rebuilt = createSortControls(dash, { ...category, sortMode }, dash.renderCore);
            controls.replaceWith(rebuilt);
        }
        syncSurpriseButton(dash, categoryEl);
    }

    function refreshAllCategorySortUi(dash, root = document) {
        if (!dash) {
            return;
        }
        const scope = root?.querySelectorAll
            ? root
            : document;
        scope.querySelectorAll('.category[data-category-id]:not([data-smart-collection="true"])').forEach((categoryEl) => {
            const categoryId = String(categoryEl.getAttribute('data-category-id') ?? '');
            const persisted = (dash.categories || []).find((cat) => String(cat.id) === categoryId);
            const category = persisted || { id: categoryId };
            updateCategorySortUi(dash, categoryEl, category);
        });
    }

    window.DashboardCategorySort = {
        normalizeSortMode,
        issueRank,
        surpriseOpen,
        getCategorySortMode,
        setCategorySortMode,
        resolveFocusedCategoryId,
        resolveCategoryDisplayName,
        migrateLegacySortAllPages,
        createSortControls,
        ensureCategorySortControls,
        updateCategorySortUi,
        refreshAllCategorySortUi,
    };
})();
