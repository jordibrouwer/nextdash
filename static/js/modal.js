/*
 * Where a panel came from.
 *
 * A modal opened from a button in the header band starts at that button and
 * settles into place, so the eye follows it instead of hunting for what just
 * appeared. The origin is remembered on the way in -- the click, or the key
 * that stands for the same control -- and read by whatever opens next, as long
 * as it opens promptly: a panel drawn a second later has nothing to do with
 * the last thing pressed.
 *
 * Two custom properties and one class; the movement itself is in modal.css, so
 * `prefers-reduced-motion` and the no-animations setting can take it away
 * without this file knowing about either.
 */
window.ModalOrigin = (() => {
    const MAX_AGE_MS = 600;
    let origin = null;

    /** Remember the middle of an element as where the next panel comes from. */
    function remember(element) {
        if (!element || typeof element.getBoundingClientRect !== 'function') {
            origin = null;
            return;
        }
        const rect = element.getBoundingClientRect();
        if (!rect.width && !rect.height) {
            origin = null;
            return;
        }
        origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, at: Date.now() };
    }

    /** Forget it: something else is opening, or nothing is. */
    function clear() {
        origin = null;
    }

    /**
     * Point a panel at the origin, if there is a fresh one.
     *
     * The offset is from the panel's own centre, so the transform is the same
     * whatever size the panel is and wherever it sits.
     */
    function applyTo(panel) {
        if (!panel) return false;
        panel.classList.remove('from-origin');
        panel.style.removeProperty('--modal-origin-x');
        panel.style.removeProperty('--modal-origin-y');
        if (!origin || Date.now() - origin.at > MAX_AGE_MS) {
            return false;
        }
        // Measured after the panel is laid out but before it is shown: at this
        // point it already has its size, which is what the offset is against.
        const rect = panel.getBoundingClientRect();
        const centreX = rect.left + rect.width / 2;
        const centreY = rect.top + rect.height / 2;
        panel.style.setProperty('--modal-origin-x', `${Math.round(origin.x - centreX)}px`);
        panel.style.setProperty('--modal-origin-y', `${Math.round(origin.y - centreY)}px`);
        panel.classList.add('from-origin');
        /*
         * Read a layout property, so the browser keeps the starting state.
         *
         * The caller adds `.show` in the same tick. Without a flush between
         * the two, style resolution happens once and the panel is simply born
         * at its final transform -- the transition has nothing to run from,
         * which is exactly what "no animation" looked like.
         */
        void panel.offsetWidth;
        // One panel per press.
        origin = null;
        return true;
    }

    /*
     * The band's own controls, caught on the way down.
     *
     * Delegated on the document in the capture phase: the buttons are rebuilt
     * whenever the chrome settings change, and a listener per button would
     * have to be rebuilt with them.
     */
    document.addEventListener('pointerdown', (e) => {
        const control = e.target?.closest?.(
            '.header-shortcuts .search-button, .header-actions .search-button,'
            + ' .header-destinations a, .header-destinations button'
        );
        if (control) {
            remember(control);
        } else if (!e.target?.closest?.('.modal, #shortcut-search')) {
            clear();
        }
    }, true);

    return { remember, clear, applyTo };
})();

class Modal {
    constructor(language = null) {
        this.language = language;
        this._mouseDownTarget = null;
        this.focusTrapHandler = null;
        this.previouslyFocusedElement = null;
        this.activeModalClasses = [];
        this.previousModalStyles = null;
        this.scrollLockToken = null;
        this.preventScrollHandler = null;
        this.createModalHTML();
        this.setupEventListeners();
    }

    createModalHTML() {
        if (document.getElementById('app-modal')) {
            this.modal = document.getElementById('app-modal');
            this.modalPanel = this.modal.querySelector('.modal');
            this.ensureModalStructure();
            return;
        }

        const modalHTML = `
            <div id="app-modal" class="modal-overlay" role="presentation">
                <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
                    <div class="modal-header">
                        <span class="modal-title" id="modal-title"></span>
                    </div>
                    <div class="modal-body">
                        <div class="modal-text" id="modal-text"></div>
                    </div>
                    <div class="modal-actions" id="modal-actions">
                    </div>
                    <div class="modal-esc-hint" id="modal-esc-hint" aria-hidden="true"></div>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', modalHTML);
        this.modal = document.getElementById('app-modal');
        this.modalPanel = this.modal.querySelector('.modal');
        this.modal.setAttribute('aria-hidden', 'true');
    }

    ensureModalStructure() {
        if (!document.getElementById('app-modal')) {
            this.createModalHTML();
            return;
        }

        this.modal = document.getElementById('app-modal');
        this.modalPanel = this.modal.querySelector('.modal');
        if (!this.modalPanel) {
            this.modal.remove();
            this.activeModalClasses = [];
            this.createModalHTML();
            return;
        }

        if (!this.modalPanel.querySelector('.modal-header')) {
            const header = document.createElement('div');
            header.className = 'modal-header';
            header.innerHTML = '<span class="modal-title" id="modal-title"></span>';
            this.modalPanel.insertBefore(header, this.modalPanel.firstChild);
        } else if (!document.getElementById('modal-title')) {
            const title = document.createElement('span');
            title.className = 'modal-title';
            title.id = 'modal-title';
            this.modalPanel.querySelector('.modal-header')?.appendChild(title);
        }

        let body = this.modalPanel.querySelector('.modal-body');
        if (!body) {
            body = document.createElement('div');
            body.className = 'modal-body';
            const actions = this.modalPanel.querySelector('.modal-actions');
            this.modalPanel.insertBefore(body, actions || null);
        }

        if (!document.getElementById('modal-text')) {
            const text = document.createElement('div');
            text.className = 'modal-text';
            text.id = 'modal-text';
            body.appendChild(text);
        }

        if (!document.getElementById('modal-actions')) {
            const actions = document.createElement('div');
            actions.className = 'modal-actions';
            actions.id = 'modal-actions';
            this.modalPanel.appendChild(actions);
        }

        if (!document.getElementById('modal-esc-hint')) {
            const hint = document.createElement('div');
            hint.className = 'modal-esc-hint';
            hint.id = 'modal-esc-hint';
            hint.setAttribute('aria-hidden', 'true');
            this.modalPanel.appendChild(hint);
        }
    }

    setupEventListeners() {
        if (!this.modal) {
            return;
        }
        // Close modal when clicking outside
        this.modal.addEventListener('mousedown', (e) => {
            this._mouseDownTarget = e.target;
        });

        this.modal.addEventListener('click', (e) => {
            if (e.target === this.modal && this._mouseDownTarget === this.modal) {
                // A window that has to be answered is not closed by a click beside it.
                if (this._mandatory) return;
                this.hide();
            }
        });

        // Close modal with Escape key and implement focus trap
        this.focusTrapHandler = (e) => {
            if (this.modal && this.modal.classList.contains('show')) {
                if (e.key === 'Escape') {
                    // Escape that cancels an IME composition is not a close request.
                    if (e.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    e.stopPropagation();
                    // A window that has to be answered stays until its own button.
                    if (this._mandatory) return;
                    this.hide();
                    return;
                }
                if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') {
                    // Config command palette handles Enter on its filter input (list selection).
                    if (this.modalPanel?.classList.contains('config-command-palette-modal')) {
                        return;
                    }
                    // Do not auto-confirm from arbitrary modal inputs (accidental submit risk).
                    return;
                }
                if (e.key === 'Tab') {
                    this.handleTabKey(e);
                }
            }
        };
        
        document.addEventListener('keydown', this.focusTrapHandler);
    }

    _setBackgroundInert() {
        window.FocusTrapUtils?.syncDashboardInert?.();
    }

    handleTabKey(e) {
        if (window.FocusTrapUtils?.trapTabKey(e, this.modalPanel || this.modal)) {
            return;
        }
    }

    _t(key, fallback) {
        if (!this.language) return fallback;
        const val = this.language.t(key);
        return val !== key ? val : fallback;
    }

    show(options) {
        const {
            title = this._t('dashboard.confirmTitle', 'Confirm'),
            message = this._t('dashboard.confirmMessage', 'Are you sure?'),
            htmlMessage = null,
            confirmText = this._t('dashboard.confirmTitle', 'Confirm'),
            cancelText = this._t('dashboard.cancel', 'Cancel'),
            confirmClass = '',
            onConfirm = () => {},
            onCancel = () => {},
            showCancel = true,
            modalClass = '',
            modalMaxWidth = '',
            modalWidth = '',
            initialFocusSelector = null,
            onHide = null,
            mandatory = false
        } = options;
        // Escape and the backdrop do not close it; only its own button does.
        this._mandatory = mandatory === true;

        this.ensureModalStructure();

        // A caller whose window is still open is told it went: without this a
        // second show() swapped the callbacks and the first caller's confirm()
        // waited for ever.
        if (typeof this._onHideCallback === 'function') {
            const replaced = this._onHideCallback;
            this._onHideCallback = null;
            // A caller's callback that throws must not stop the new modal.
            try {
                replaced({ reason: 'replaced' });
            } catch (error) {
                console.error('Modal onHide failed', error);
            }
        }
        this._onHideCallback = typeof onHide === 'function' ? onHide : null;

        const titleEl = document.getElementById('modal-title');
        const textEl = document.getElementById('modal-text');
        const actionsContainer = document.getElementById('modal-actions');
        if (!titleEl || !textEl || !actionsContainer) {
            return;
        }

        /*
         * Anything a previous caller hung in the header goes with it.
         *
         * One #app-modal serves every panel, and show() only ever replaced the
         * title -- so a key chip and a close button added beside it by the
         * cheat sheet were still there when What's New reused the shell, which
         * showed its reader two "Esc x" buttons and the cheat sheet's "!".
         * Callers mark what they add with data-modal-header-extra; clearing it
         * here means a new caller cannot inherit the last one's furniture.
         */
        titleEl.parentElement?.querySelectorAll('[data-modal-header-extra]')
            .forEach((node) => node.remove());

        // Set content
        titleEl.textContent = title;
        if (htmlMessage !== null) {
            textEl.innerHTML = htmlMessage;
        } else {
            textEl.textContent = message;
        }

        // Clear and set actions
        actionsContainer.innerHTML = '';

        // Confirm button (styled like search matches)
        const confirmButton = document.createElement('button');
        confirmButton.type = 'button';
        confirmButton.className = `modal-button ${confirmClass}`;
        const confirmName = document.createElement('span');
        confirmName.className = 'modal-button-name';
        confirmName.textContent = confirmText;
        confirmButton.appendChild(confirmName);
        confirmButton.onclick = () => this._closeWith('confirm', onConfirm);
        actionsContainer.appendChild(confirmButton);

        // Cancel button
        if (showCancel) {
            const cancelButton = document.createElement('button');
            cancelButton.type = 'button';
            cancelButton.className = 'modal-button';
            const cancelName = document.createElement('span');
            cancelName.className = 'modal-button-name';
            cancelName.textContent = cancelText;
            cancelButton.appendChild(cancelName);
            cancelButton.onclick = () => this._closeWith('cancel', onCancel);
            actionsContainer.appendChild(cancelButton);
        }

        // ESC hint
        const escHintEl = document.getElementById('modal-esc-hint');
        if (escHintEl) {
            const hintText = this._t('dashboard.escToClose', 'to close');
            escHintEl.innerHTML = this._mandatory ? '' : `<kbd>ESC</kbd> ${hintText}`;
        }

        // Show modal
        if (this.activeModalClasses.length > 0) {
            this.modalPanel.classList.remove(...this.activeModalClasses);
        }
        this.activeModalClasses = modalClass ? modalClass.split(/\s+/).filter(Boolean) : [];
        if (this.activeModalClasses.length > 0) {
            this.modalPanel.classList.add(...this.activeModalClasses);
        }
        if (window.MobileExperience?.isMobileLayout?.()) {
            this.modalPanel.classList.add('modal--mobile-sheet');
        } else {
            this.modalPanel.classList.remove('modal--mobile-sheet');
        }

        // Over an open dialog: that one's width is not the one to go back to.
        if (this.previousModalStyles) {
            this.modalPanel.style.maxWidth = this.previousModalStyles.maxWidth;
            this.modalPanel.style.width = this.previousModalStyles.width;
        }
        this.previousModalStyles = {
            maxWidth: this.modalPanel.style.maxWidth,
            width: this.modalPanel.style.width
        };
        if (modalMaxWidth) {
            this.modalPanel.style.maxWidth = modalMaxWidth;
        }
        if (modalWidth) {
            this.modalPanel.style.width = modalWidth;
        }

        /*
         * Opened from a control: start there.
         *
         * A panel that fades in at the centre leaves the reader looking for
         * where it came from. Started from the button that was pressed, the
         * eye follows it -- so the modal carries the offset to its origin as
         * two custom properties and the CSS runs the 160ms back to zero.
         *
         * Only for a control in the header band: a modal opened from a row, a
         * menu or a key has no single point to grow out of, and inventing one
         * would point at the wrong place.
         */
        window.ModalOrigin?.applyTo?.(this.modalPanel);

        this.modal.classList.add('show');
        this.modal.setAttribute('aria-hidden', 'false');
        this._setBackgroundInert();
        
        // Store the element that triggered the modal so we can return focus
        // (show() over an already-open modal must not overwrite it with an element inside)
        if (!this.modal.contains(document.activeElement)) this.previouslyFocusedElement = document.activeElement;
        
        // Prevent body scroll. Reusing the existing token when the overlay is
        // already open matters: show() over an open modal shares this one
        // overlay, so it will only ever be matched by a single hide().
        this.scrollLockToken = window.ScrollLock?.acquire(this.scrollLockToken || 'app-modal')
            ?? null;

        // Prevent scroll events
        if (!this.preventScrollHandler) {
            this.preventScrollHandler = (e) => {
                if (e.target.closest('.modal')) return;
                e.preventDefault();
            };
            document.body.addEventListener('touchmove', this.preventScrollHandler, { passive: false });
            document.body.addEventListener('wheel', this.preventScrollHandler, { passive: false });
        }
        
        // Focus initial element or confirm button for keyboard navigation.
        // Defer past the current frame so the modal is laid out and focusable
        // before we focus it — a double rAF waits for the 'show' class to take
        // effect without depending on a fixed transition duration.
        this._focusInitialElement(initialFocusSelector, confirmButton);
    }

    _afterNextPaint(callback) {
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => requestAnimationFrame(callback));
        } else {
            setTimeout(callback, 100);
        }
    }

    _focusInitialElement(initialFocusSelector, confirmButton) {
        this._afterNextPaint(() => {
            if (!this.modal?.classList.contains('show')) {
                return;
            }
            if (initialFocusSelector) {
                const initialEl = this.modal.querySelector(initialFocusSelector);
                if (initialEl && typeof initialEl.focus === 'function') {
                    /*
                     * Until it takes, as below. Opened again right after it
                     * closed, the overlay is still fading back from
                     * visibility: hidden two frames in, and a single focus()
                     * did nothing: the pages panel reopened with the cursor
                     * on no page at all.
                     */
                    let tries = 0;
                    const attempt = () => {
                        if (!this.modal?.classList.contains('show') || !initialEl.isConnected) return;
                        initialEl.focus();
                        if (document.activeElement !== initialEl) {
                            if (tries < 6) {
                                tries += 1;
                                setTimeout(attempt, 50);
                            }
                            return;
                        }
                        if (typeof initialEl.setSelectionRange === 'function' && typeof initialEl.value === 'string') {
                            const len = initialEl.value.length;
                            initialEl.setSelectionRange(len, len);
                        }
                    };
                    attempt();
                    return;
                }
            }
            const panel = this.modalPanel || this.modal;
            const focusable = window.FocusTrapUtils?.getFocusableElements?.(panel) || [];
            const target = focusable[0] || confirmButton;
            if (!target || typeof target.focus !== 'function') return;
            /*
             * Until it takes.
             *
             * The overlay fades in with a visibility transition, and at its
             * start the panel is still visibility: hidden -- focus() on it is
             * a no-op then, silently. Two frames were usually enough and not
             * always: a dialog opened from inside the bookmark form kept the
             * focus in the field behind it, so Enter answered nothing. A few
             * tries across the fade settle it.
             */
            let tries = 0;
            const attempt = () => {
                if (!this.modal?.classList.contains('show')) return;
                if (panel.contains(document.activeElement)) return;
                target.focus({ preventScroll: true });
                if (document.activeElement !== target && tries < 6) {
                    tries += 1;
                    setTimeout(attempt, 50);
                }
            };
            attempt();
        });
    }

    /*
     * A button's way out: the window goes, the button's own handler runs, and
     * only then onHide, told which button it was.
     *
     * onHide used to run first, inside hide(), so a caller that settles on
     * onHide (a confirm answered false, a tour marked dismissed) had already
     * settled before it heard it was Confirm or Next -- the Inbox's bulk
     * Delete never deleted, and every tour reported "dismissed" at step 1.
     */
    _closeWith(reason, handler) {
        const onHideCallback = this._onHideCallback;
        this._onHideCallback = null;
        const opener = this.previouslyFocusedElement;
        this.hide();
        try {
            const out = typeof handler === 'function' ? handler() : undefined;
            if (out && typeof out.then === 'function') {
                out.catch((error) => console.error('Modal handler failed', error));
            }
        } finally {
            // The next step of the same tour: nothing had focus in between, so
            // closing that one goes back to what opened the first.
            const next = this.previouslyFocusedElement;
            if (opener && this.modal?.classList.contains('show') && (!next || next === document.body)) {
                this.previouslyFocusedElement = opener;
            }
            if (typeof onHideCallback === 'function') onHideCallback({ reason });
        }
    }

    // reason reaches onHide: 'dismiss' here (Escape, the backdrop, a caller's
    // own hide), 'confirm' or 'cancel' from a button, 'replaced' from show().
    hide() {
        this._mandatory = false;
        if (typeof this._onHideCallback === 'function') {
            const callback = this._onHideCallback;
            this._onHideCallback = null;
            // Caught, so a throwing callback cannot leave the modal shown,
            // the page scroll-locked and the background inert.
            try {
                callback({ reason: 'dismiss' });
            } catch (error) {
                console.error('Modal onHide failed', error);
            }
        }

        // Move focus out of the modal before hiding it. Setting aria-hidden
        // while a descendant still holds focus triggers a Chrome console
        // warning (focus must not be hidden from assistive tech).
        const opener = this.previouslyFocusedElement;
        this.previouslyFocusedElement = null;
        if (this.modal && this.modal.contains(document.activeElement)) {
            if (window.FocusTrapUtils?.focusIfConnected) {
                window.FocusTrapUtils.focusIfConnected(opener);
            } else if (opener?.isConnected && typeof opener.focus === 'function') {
                opener.focus({ preventScroll: true });
            }
            // The opener may not accept focus (e.g. <body> without tabindex),
            // in which case focus stays on the modal descendant — blur it so
            // nothing focused remains inside the aria-hidden overlay.
            if (this.modal.contains(document.activeElement)
                && typeof document.activeElement.blur === 'function') {
                document.activeElement.blur();
            }
        }

        if (this.modal) {
            this.modal.classList.remove('show');
            // The origin belongs to one opening: closing with the class still
            // on would send the panel back into a button that may not be the
            // one it came from next time.
            this.modalPanel?.classList.remove('from-origin');
            this.modal.setAttribute('aria-hidden', 'true');
            this._setBackgroundInert();
            if (this.activeModalClasses.length > 0) {
                this.modalPanel.classList.remove(...this.activeModalClasses);
            }
            this.activeModalClasses = [];
            this.modalPanel.classList.remove('modal--mobile-sheet');

            if (this.previousModalStyles) {
                this.modalPanel.style.maxWidth = this.previousModalStyles.maxWidth;
                this.modalPanel.style.width = this.previousModalStyles.width;
                this.previousModalStyles = null;
            }
        }
        // Restore body scroll
        if (this.scrollLockToken) {
            window.ScrollLock?.release(this.scrollLockToken);
            this.scrollLockToken = null;
        }

        // Remove scroll prevention
        if (this.preventScrollHandler) {
            document.body.removeEventListener('touchmove', this.preventScrollHandler);
            document.body.removeEventListener('wheel', this.preventScrollHandler);
            this.preventScrollHandler = null;
        }
        
        // Return focus to the element that triggered the modal. When focus was
        // inside the modal we already restored it synchronously above; this
        // re-affirms it after the DOM settles (and covers openers that were not
        // focused at hide time).
        if (window.FocusTrapUtils?.focusIfConnected) {
            setTimeout(() => {
                window.FocusTrapUtils.focusIfConnected(opener);
            }, 0);
        } else if (opener?.isConnected && typeof opener.focus === 'function') {
            setTimeout(() => {
                opener.focus({ preventScroll: true });
            }, 0);
        }
    }

    // Convenience methods for common modal types
    // Settled however the window goes: Escape and the backdrop used to leave
    // the promise pending, and a caller awaiting it (a Health row marked busy
    // until the answer) stayed stuck until a reload.
    confirm(options) {
        return new Promise((resolve) => {
            const callerOnHide = options?.onHide;
            this.show({
                ...options,
                onConfirm: () => resolve(true),
                onCancel: () => resolve(false),
                onHide: (info) => {
                    if (typeof callerOnHide === 'function') callerOnHide(info);
                    resolve(false);
                }
            });
        });
    }

    alert(options) {
        return new Promise((resolve) => {
            const callerOnHide = options?.onHide;
            this.show({
                ...options,
                showCancel: false,
                confirmText: options.confirmText || this._t('dashboard.ok', 'OK'),
                onConfirm: () => resolve(true),
                onHide: (info) => {
                    if (typeof callerOnHide === 'function') callerOnHide(info);
                    resolve(false);
                }
            });
        });
    }

    danger(options) {
        return this.confirm({
            ...options,
            confirmClass: 'danger'
        });
    }

    // Method to update language after initialization
    setLanguage(language) {
        this.language = language;
    }
}

// Create global modal instance
window.AppModal = new Modal();