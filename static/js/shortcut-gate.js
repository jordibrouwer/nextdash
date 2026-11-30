/**
 * Config → Behavior → Keyboard → "Only shortcuts with Ctrl, Alt or Cmd".
 *
 * nextDash answers a great many single keys: a bookmark's letters, 1–9 for the
 * pages, ? for the cheat sheet, Shift + a letter for the views. For someone
 * who uses a screen reader, a voice-control tool or a browser extension with
 * its own single-key commands, those keys collide. With the switch on, this
 * listener stands in front of every other one (window, capture phase, added
 * before the rest) and stops a key without Ctrl, Alt or Cmd from reaching
 * them, except:
 *
 *  - while typing: an input, a textarea, a select or an editable element gets
 *    every key, as always;
 *  - Escape and Tab, always: closing and moving focus are not shortcuts;
 *  - Enter, Space and the arrow, Home/End and Page keys while a dialog, menu or
 *    list box is open, or focus is inside one: those keys are how it is used.
 *
 * Only propagation is stopped, never the browser's own default, so a focused
 * button still answers Enter and the page still scrolls with Space.
 *
 * Where the keys are advertised -- the cheat sheet, the letters on the rows,
 * the key legends, the header popovers -- reads the same setting
 * (keyboard-cheat-sheet-registry.js, dashboard-setup.js, dashboard-toolbar.js).
 */
(function (global) {
    'use strict';

    const DIALOG_KEYS = new Set([
        'Enter', ' ', 'Spacebar', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Home', 'End', 'PageUp', 'PageDown',
    ]);
    const ALWAYS = new Set(['Escape', 'Esc', 'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead']);
    const DIALOG_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"], .modal.show';

    function enabled() {
        return global.dashboardInstance?.settings?.shortcutsModifierOnly === true;
    }

    function typing(target) {
        if (!target || target.nodeType !== 1) return false;
        if (target.isContentEditable) return true;
        const tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    }

    function inDialog(target) {
        if (target?.closest?.(DIALOG_SELECTOR)) return true;
        try {
            if (global.dashboardInstance?.isModalOpen?.()) return true;
        } catch (error) { /* not ready */ }
        return !!document.querySelector('dialog[open], [aria-modal="true"]');
    }

    /** True when this key press is one the switch leaves alone. */
    function allowed(event) {
        if (event.ctrlKey || event.altKey || event.metaKey) return true;
        if (ALWAYS.has(event.key)) return true;
        if (event.isComposing) return true;
        const target = event.target;
        if (typing(target)) return true;
        if (DIALOG_KEYS.has(event.key) && inDialog(target)) return true;
        return false;
    }

    function gate(event) {
        if (!enabled() || allowed(event)) return;
        event.stopImmediatePropagation();
    }

    global.addEventListener('keydown', gate, true);
    global.addEventListener('keypress', gate, true);

    /** A key label from the cheat sheet ("Ctrl + V", "Shift + I", "?") still works. */
    function labelWorks(keys) {
        const text = String(keys || '');
        if (/\b(Ctrl|Control|Alt|Option|Cmd|Command|Meta)\b|⌘|⌥|⌃/i.test(text)) return true;
        return /^\s*Esc\b/i.test(text);
    }

    global.ShortcutGate = { enabled, allowed, labelWorks };
}(typeof window !== 'undefined' ? window : globalThis));
