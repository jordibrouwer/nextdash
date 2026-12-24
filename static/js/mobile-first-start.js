/**
 * The first start on a phone: three short steps in place of the desktop's
 * first screen (start-guide.js), which is a window of choices made for a
 * bigger screen.
 *
 *   1  How do you want to start? Keep the example links, or start empty.
 *      The language is picked here too. Closing keeps the examples.
 *   2  A first link of your own: one address field, or Skip. It is saved
 *      the way the + button saves one (POST /api/bookmarks/add), on the page
 *      that is open, under "Other" -- not in the inbox.
 *   3  Done: a button to the dashboard.
 *
 * The answer in step 1 is recorded at once by FirstStart.choose, the same
 * call the desktop makes, so turning the phone or a resize mid-way loses
 * nothing: the steps stay up, and a reload goes straight to the dashboard.
 * A link saved in step 2 asks FirstStart.check, which ends the first quiet.
 *
 * The Quick start bar waits for a desktop: opened there later, it is there.
 * QuickStart (dashboard-quickstart.js) decides when this opens; the look is
 * in mobile-experience.css (.mobile-first-start).
 */
(function (global) {
    'use strict';

    const MAIN_PAGE_ID = 1;

    function dash() {
        return global.dashboardInstance || null;
    }

    function esc(value) {
        const html = global.NextDashHtml;
        return html?.escapeHtml ? html.escapeHtml(String(value ?? '')) : String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    }

    function t(key, fallback, vars) {
        let text = fallback;
        const value = dash()?.language?.t?.(key);
        if (value && value !== key) text = value;
        return vars ? Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), text) : text;
    }

    const tm = (key, fallback, vars) => t(`mobile.firstStart.${key}`, fallback, vars);

    function api() {
        return typeof global.nextDashFetch === 'function' ? global.nextDashFetch : fetch;
    }

    function post(path, body) {
        return api()(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body || {}),
        });
    }

    /** What a refused write says when the server wants its write token. */
    function tokenMessage() {
        return tm('needsToken', 'This server asks for its write token, and this page was opened without it. Reload the page and try again.');
    }

    /**
     * The address as the + form would save it, or '' when it is not one.
     * The server has the last word (local addresses, schemes): this only
     * catches what is plainly not an address.
     */
    function normalizeAddress(raw) {
        const text = String(raw || '').trim();
        if (!text || /\s/.test(text)) return '';
        const url = global.BookmarkUrlUtils?.ensureHttpUrl?.(text) || text;
        try {
            const parsed = new URL(url);
            if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname) return '';
            return url;
        } catch {
            return '';
        }
    }

    /** The name the + form gives a link without one: its host and path. */
    function nameFor(url) {
        try {
            const parsed = new URL(url);
            const host = parsed.hostname.replace(/^www\./i, '');
            const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
            return `${host}${parsed.port ? `:${parsed.port}` : ''}${path}`;
        } catch {
            return url;
        }
    }

    class MobileFirstStart {
        constructor(dashboard, { onDone } = {}) {
            this.dash = dashboard;
            this.onDone = typeof onDone === 'function' ? onDone : () => {};
            this.step = 1;
            this.busy = false;
            this.error = '';
            this.draft = '';
            this.saved = null;
            this.replacesMain = true;
            this.root = null;
            this.scrollLockToken = null;
            this.keyHandler = (event) => this.onKey(event);
        }

        async open() {
            if (this.root) return;
            const root = document.createElement('div');
            root.className = 'mobile-first-start';
            root.setAttribute('data-mobile-first-start', '');
            root.setAttribute('role', 'dialog');
            root.setAttribute('aria-modal', 'true');
            root.setAttribute('aria-labelledby', 'mfs-title');
            root.addEventListener('click', (event) => this.onClick(event));
            root.addEventListener('change', (event) => this.onChange(event));
            root.addEventListener('submit', (event) => {
                event.preventDefault();
                void this.saveLink();
            });
            document.body.appendChild(root);
            this.root = root;
            this.scrollLockToken = global.ScrollLock?.acquire?.('mobile-first-start') ?? null;
            document.addEventListener('keydown', this.keyHandler, true);
            global.nextdashTrack?.('start-guide:open', { via: 'phone' });
            this.render();
            // Only main as it started can be emptied, as on the desktop.
            try {
                const res = await fetch('/api/page-templates/bundled');
                if (res.ok) this.replacesMain = (await res.json()).replacesMain === true;
            } catch { /* the empty choice stays offered; the server refuses it if it must */ }
            if (this.root && this.step === 1) this.render();
        }

        // ---- Drawing -------------------------------------------------------------

        render() {
            const root = this.root;
            if (!root) return;
            const focusInput = root.contains(document.activeElement) && document.activeElement?.hasAttribute?.('data-mfs-url');
            const body = this.step === 1 ? this.stepOne() : this.step === 2 ? this.stepTwo() : this.stepThree();
            const dots = [1, 2, 3].map((n) => `<i${n === this.step ? ' class="is-on"' : n < this.step ? ' class="is-done"' : ''}></i>`).join('');
            root.setAttribute('data-step', String(this.step));
            root.innerHTML = `
                <div class="mfs-sheet">
                    <div class="mfs-top">
                        <span class="mfs-dots" role="img" aria-label="${esc(tm('stepOf', 'Step {n} of 3', { n: this.step }))}">${dots}</span>
                        <button type="button" class="mfs-close" data-mfs-close aria-label="${esc(tm('close', 'Close'))}"${this.busy ? ' disabled' : ''}>&times;</button>
                    </div>
                    ${body}
                </div>`;
            if (focusInput) {
                const input = root.querySelector('[data-mfs-url]');
                input?.focus({ preventScroll: true });
                input?.setSelectionRange?.(input.value.length, input.value.length);
            }
        }

        errorLine() {
            return `<p class="mfs-error" data-mfs-error role="alert"${this.error ? '' : ' hidden'}>${esc(this.error)}</p>`;
        }

        stepOne() {
            const lang = this.dash.settings?.language || 'en';
            const languages = global.FirstStart?.LANGUAGES || [['en', 'English']];
            const off = this.busy ? ' disabled' : '';
            return `
                <h2 class="mobile-h" id="mfs-title" tabindex="-1">${esc(t('firstStart.welcome', 'Welcome'))}</h2>
                <p class="mobile-lede">${esc(t('firstStart.howToStart', 'How do you want to start?'))}</p>
                <div class="mfs-choices">
                    <button type="button" class="mfs-choice mfs-choice--primary" data-mfs-pick="keep"${off}>
                        <b>${esc(t('firstStart.keepExamples', 'Keep these example links'))}</b>
                        <span>${esc(t('quickstart.guideKeepHint', 'Look around first'))}</span>
                    </button>
                    ${this.replacesMain ? `
                    <button type="button" class="mfs-choice" data-mfs-pick="empty"${off}>
                        <b>${esc(t('firstStart.startEmpty', 'Start with an empty page'))}</b>
                        <span>${esc(t('firstStart.startEmptyHint', 'Remove the example links and add your own'))}</span>
                    </button>` : ''}
                </div>
                ${this.errorLine()}
                <label class="mfs-lang">
                    <span>${esc(t('quickstart.guideLanguage', 'Language'))}</span>
                    <select data-mfs-language${off}>
                        ${languages.map(([code, name]) => `<option value="${esc(code)}"${code === lang ? ' selected' : ''}>${esc(name)}</option>`).join('')}
                    </select>
                </label>
                <p class="mobile-note">${esc(tm('closeKeeps', 'Closing this keeps the example links.'))}</p>`;
        }

        /** Where a link saved here goes: the page that is open, under "Other". */
        place() {
            const d = this.dash;
            const id = Number(d.currentPageId) || MAIN_PAGE_ID;
            const page = (d.pages || []).find((p) => Number(p.id) === id);
            const raw = String(page?.name || '');
            const translated = raw ? d.language?.t?.(raw) : '';
            const name = translated && translated !== raw ? translated : (raw || t('dashboard.defaultPageTitle', 'Dashboard'));
            return {
                pageId: id,
                page: name,
                block: t('dashboard.uncategorized', 'Other'),
            };
        }

        stepTwo() {
            const { page, block } = this.place();
            const off = this.busy ? ' disabled' : '';
            return `
                <h2 class="mobile-h" id="mfs-title" tabindex="-1">${esc(tm('linkTitle', 'Your first link'))}</h2>
                <p class="mobile-lede">${esc(tm('linkText', 'The address of something you open often: your router, a server, a site.'))}</p>
                <form class="mfs-form" novalidate>
                    <label class="mfs-field">
                        <span>${esc(tm('linkLabel', 'Address'))}</span>
                        <input type="url" inputmode="url" data-mfs-url value="${esc(this.draft)}" autocomplete="url" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="${esc(tm('linkPlaceholder', 'nas.local:5000 or example.com'))}"${this.error ? ' aria-invalid="true"' : ''} aria-describedby="mfs-where"${off}>
                    </label>
                    <p class="mobile-note" id="mfs-where">${esc(tm('linkWhere', 'It goes on {page}, under {block}.', { page, block }))}</p>
                    ${this.errorLine()}
                    <div class="mobile-btn-row">
                        <button type="button" class="mobile-btn mobile-btn--ghost" data-mfs-skip${off}>${esc(tm('skip', 'Skip'))}</button>
                        <button type="submit" class="mobile-btn" data-mfs-save${off}>${esc(this.busy ? tm('saving', 'Saving…') : tm('save', 'Save link'))}</button>
                    </div>
                </form>`;
        }

        stepThree() {
            const saved = this.saved;
            return `
                <h2 class="mobile-h" id="mfs-title" tabindex="-1">${esc(tm('doneTitle', 'You are set'))}</h2>
                <p class="mobile-lede">${esc(saved
        ? tm('doneSaved', '{name} is on {page}, under {block}.', saved)
        : tm('doneSkipped', 'The + button adds a link whenever you like.'))}</p>
                <p class="mobile-note">${esc(tm('doneDesktop', 'On a computer, the Quick start bar has the next steps: widgets, status checks and a look of your own.'))}</p>
                <div class="mobile-btn-row">
                    <button type="button" class="mobile-btn" data-mfs-done>${esc(tm('doneButton', 'Go to the dashboard'))}</button>
                </div>`;
        }

        go(step) {
            this.step = step;
            this.error = '';
            this.render();
            global.scrollTo?.(0, 0);
            this.root?.querySelector('.mfs-sheet')?.scrollTo?.(0, 0);
            const target = step === 2 ? this.root?.querySelector('[data-mfs-url]') : this.root?.querySelector('#mfs-title');
            target?.focus({ preventScroll: true });
        }

        showError(message) {
            this.error = message;
            const el = this.root?.querySelector('[data-mfs-error]');
            if (el) {
                el.textContent = message;
                el.hidden = false;
            }
            this.root?.querySelector('[data-mfs-url]')?.setAttribute('aria-invalid', 'true');
        }

        setBusy(on) {
            this.busy = on;
            // Keep what is typed: the field is drawn again from the draft.
            const input = this.root?.querySelector('[data-mfs-url]');
            if (input) this.draft = input.value;
            this.render();
        }

        // ---- Answers -------------------------------------------------------------

        onClick(event) {
            const target = event.target instanceof Element ? event.target.closest('button') : null;
            if (!target || target.disabled) return;
            const pick = target.getAttribute('data-mfs-pick');
            if (pick) { void this.choose(pick, 'choice'); return; }
            if (target.hasAttribute('data-mfs-close')) { this.closeNow(); return; }
            if (target.hasAttribute('data-mfs-skip')) {
                global.nextdashTrack?.('first-start:link', { result: 'skipped' });
                this.go(3);
                return;
            }
            if (target.hasAttribute('data-mfs-done')) this.finish();
        }

        onChange(event) {
            if (event.target?.hasAttribute?.('data-mfs-language')) void this.setLanguage(event.target.value);
        }

        onKey(event) {
            if (!this.root || event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            this.closeNow();
        }

        /** Closed before the question is answered: that keeps the examples. */
        closeNow() {
            if (this.busy) return;
            if (this.step === 1) { void this.choose('keep', 'close'); return; }
            this.finish();
        }

        /**
         * Step 1: keep the examples, or clear them first (the same server call
         * as the desktop's Start empty), then record the answer.
         */
        async choose(picked, via) {
            if (this.busy || this.step !== 1) return;
            this.setBusy(true);
            if (picked === 'empty') {
                let status = 0;
                try {
                    const res = await post('/api/onboarding/start-empty', {});
                    status = res.status;
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                } catch {
                    this.setBusy(false);
                    this.showError(status === 401 ? tokenMessage() : t('firstStart.startEmptyError', 'Could not clear the page'));
                    return;
                }
                this.replacesMain = false;
                global.nextdashTrack?.('first-start:empty', { via: 'phone' });
                try {
                    await this.showPage(MAIN_PAGE_ID);
                } catch { /* the page catches up on the next revision check */ }
            } else {
                global.nextdashTrack?.('first-start:keep', { via: via === 'close' ? 'phone-close' : 'phone' });
            }
            if (global.FirstStart?.choose) await global.FirstStart.choose(picked);
            this.busy = false;
            if (via === 'close') { this.finish(); return; }
            this.go(2);
        }

        /** Bring the emptied page on screen without a reload (as StartGuide.showPage). */
        async showPage(pageId) {
            const d = this.dash;
            try {
                const res = await fetch('/api/pages', { cache: 'no-store' });
                if (res.ok) {
                    d.pages = await res.json();
                    d.pageNav?.renderPageNavigation?.();
                }
            } catch { /* the tabs catch up on the next revision check */ }
            d.data?.invalidatePageDataCache?.(pageId);
            await d.data?.loadAllBookmarks?.();
            await d.loadPageBookmarks?.(pageId, { forceFetch: true, skipInlineEditConfirm: true });
            void d.data?.fetchAndStoreDataRevision?.();
        }

        /** The language, live, as the desktop's first screen sets it. */
        async setLanguage(lang) {
            const d = this.dash;
            const languages = global.FirstStart?.LANGUAGES || [];
            if (!languages.some(([code]) => code === lang)) return;
            const token = (this.langToken = (this.langToken || 0) + 1);
            d.settings.language = lang;
            await d.language?.init?.(lang);
            if (token !== this.langToken) return;
            d.renderDashboard?.({ animate: false });
            global.MobileTabbar?.sync?.();
            Promise.resolve(d.saveSettings?.({ keys: ['language'] })).catch(() => {});
            this.render();
            this.root?.querySelector('[data-mfs-language]')?.focus({ preventScroll: true });
        }

        /**
         * Step 2: the address, saved as the + button saves a bookmark -- the
         * same endpoint, on the page that is open, with no category -- and
         * then the first quiet is asked whether it is over (it is: this is a
         * link of the reader's own).
         */
        async saveLink() {
            if (this.busy || this.step !== 2) return;
            const input = this.root?.querySelector('[data-mfs-url]');
            this.draft = input ? input.value : this.draft;
            if (!String(this.draft).trim()) {
                this.showError(tm('linkEmpty', 'Type an address, or skip this step.'));
                input?.focus();
                return;
            }
            const url = normalizeAddress(this.draft);
            if (!url) {
                this.showError(tm('linkInvalid', 'That is not a web address. Try one like nas.local:5000 or https://example.com.'));
                input?.focus();
                return;
            }
            const where = this.place();
            const bookmark = {
                name: nameFor(url),
                url,
                note: '',
                shortcut: '',
                category: '',
                pinned: false,
                tags: [],
                icon: '',
                createdAt: Date.now(),
            };
            if (global.CheckMode) {
                bookmark.monitorIntervalMinutes = global.CheckMode.DEFAULT_INTERVAL_MINUTES || 15;
                global.CheckMode.assign(bookmark, global.CheckMode.OFF);
            } else {
                bookmark.checkStatus = false;
            }
            this.setBusy(true);
            let res = null;
            try {
                await global.DashboardData?.flushBeforeAdd?.(this.dash, where.pageId);
                res = await post('/api/bookmarks/add', { page: where.pageId, bookmark, allowDuplicate: false });
            } catch {
                this.setBusy(false);
                this.showError(tm('saveFailed', 'The link could not be saved. Check the connection and try again.'));
                return;
            }
            if (!res.ok) {
                const message = await this.refusal(res);
                this.setBusy(false);
                this.showError(message);
                return;
            }
            global.DashboardData?.holdPageAfterAdd?.(this.dash, where.pageId);
            global.nextdashTrack?.('bookmark-created', { result: 'ok', source: 'first-start-phone', withIcon: false, withTags: false, withShortcut: false });
            try {
                await this.dash.data?.refreshAfterBookmarkAdded?.(where.pageId);
            } catch { /* the page catches up on the next revision check */ }
            try {
                await global.FirstStart?.check?.();
            } catch { /* asked again on its own timer */ }
            this.saved = { name: bookmark.name, page: where.page, block: where.block };
            this.busy = false;
            this.go(3);
        }

        /** What the server said no with, in a sentence. */
        async refusal(res) {
            if (res.status === 401) return tokenMessage();
            let body = '';
            try { body = await res.text(); } catch { /* none */ }
            if (res.status === 409) {
                let conflict = null;
                try { conflict = JSON.parse(body)?.conflict || null; } catch { /* plain text */ }
                return conflict?.pageName
                    ? tm('linkDuplicateOn', 'That link is already saved, on {page}.', { page: conflict.pageName })
                    : tm('linkDuplicate', 'That link is already saved.');
            }
            if (res.status === 400) {
                const detail = String(global.nextDashErrorMessage?.(body) ?? body).replace(/^Invalid bookmark URL:\s*/i, '').trim();
                return detail
                    ? tm('linkRefused', 'That address cannot be saved: {reason}', { reason: detail })
                    : tm('linkInvalid', 'That is not a web address. Try one like nas.local:5000 or https://example.com.');
            }
            return tm('saveFailed', 'The link could not be saved. Check the connection and try again.');
        }

        finish() {
            if (!this.root) return;
            global.nextdashTrack?.('start-guide:close', { via: 'phone', step: String(this.step) });
            document.removeEventListener('keydown', this.keyHandler, true);
            global.ScrollLock?.release?.(this.scrollLockToken);
            this.scrollLockToken = null;
            this.root.remove();
            this.root = null;
            global.MobileTabbar?.sync?.();
            this.onDone();
        }
    }

    global.MobileFirstStart = MobileFirstStart;
})(window);
