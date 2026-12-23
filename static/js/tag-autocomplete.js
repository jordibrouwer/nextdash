/**
 * TagAutocomplete
 * Dropdown autocomplete for comma-separated tag inputs.
 *
 * Usage:
 *   // Comma-separated multi-value input (e.g. bookmark tags):
 *   TagAutocomplete.attach(inputEl, () => ['work', 'dev', 'personal']);
 *   // Single-value input (e.g. a collection rule value):
 *   TagAutocomplete.attach(inputEl, () => ['work', 'dev'], { single: true });
 *   TagAutocomplete.detach(inputEl);
 */
class TagAutocomplete {
    /**
     * @param {HTMLInputElement} input
     * @param {() => string[]} getTagsFn
     * @param {{single?: boolean}} [options] single: treat the input as one
     *   value instead of a comma-separated list (no trailing comma is added).
     */
    constructor(input, getTagsFn, options = {}) {
        this._input = input;
        this._getTagsFn = getTagsFn;
        this._single = Boolean(options.single);
        this._dropdown = null;
        this._activeIndex = -1;

        this._onInput = this._handleInput.bind(this);
        this._onKeydown = this._handleKeydown.bind(this);
        this._onBlur = this._handleBlur.bind(this);
        this._onScroll = this._reposition.bind(this);

        input.addEventListener('input', this._onInput);
        input.addEventListener('keydown', this._onKeydown);
        input.addEventListener('blur', this._onBlur);
        input.addEventListener('focus', this._onInput);
    }

    // ── Public ────────────────────────────────────────────────────────────────

    static attach(input, getTagsFn, options = {}) {
        TagAutocomplete.detach(input);
        input._tagAutocomplete = new TagAutocomplete(input, getTagsFn, options);
    }

    static detach(input) {
        if (input._tagAutocomplete) {
            input._tagAutocomplete._destroy();
            delete input._tagAutocomplete;
        }
    }

    // ── Event handlers ────────────────────────────────────────────────────────

    _handleInput() {
        const token = this._currentToken();
        // Keep each suggestion's original casing (e.g. uppercase shortcuts like
        // "G", "GI") while matching case-insensitively. Dedup on the lowercased
        // form so "Dev" and "dev" don't both appear.
        const seen = new Set();
        const known = (this._getTagsFn() || []).filter(t => {
            const lower = String(t).toLowerCase();
            if (seen.has(lower)) return false;
            seen.add(lower);
            return true;
        });
        const used = this._usedTags();
        const isUsed = t => used.includes(String(t).toLowerCase());

        if (!token) {
            const candidates = known
                .filter(t => !isUsed(t))
                .sort((a, b) => a.localeCompare(b))
                .slice(0, 8);
            if (candidates.length === 0) { this._close(); return; }
            this._open(candidates, '');
            return;
        }

        const candidates = known.filter(t => {
            const lower = String(t).toLowerCase();
            return lower.startsWith(token) && lower !== token && !isUsed(t);
        }).sort((a, b) => a.localeCompare(b)).slice(0, 8);

        if (candidates.length === 0) { this._close(); return; }
        this._open(candidates, token);
    }

    _handleKeydown(e) {
        if (!this._dropdown) return;
        // While an input method is composing, these keys are its own.
        if (e.isComposing || e.keyCode === 229) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            this._activeIndex = Math.min(this._activeIndex + 1, this._items().length - 1);
            this._highlightActive();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            this._activeIndex = Math.max(this._activeIndex - 1, 0);
            this._highlightActive();
        } else if ((e.key === 'Tab' || (e.key === 'Enter' && !this._currentToken())) && this._activeIndex < 0) {
            // Enter with nothing typed and nothing chosen is the form's Enter
            // (save, apply): taking the first suggestion added a tag nobody
            // asked for, and the save never happened.
            // Nothing chosen in the list: Tab moves on, the way it does
            // everywhere else. Taking the first entry unasked filled in tag
            // after tag and kept the keyboard in this field.
            this._close();
        } else if (e.key === 'Tab' || e.key === 'Enter') {
            const items = this._items();
            const target = items[this._activeIndex] ?? items[0];
            if (target) {
                e.preventDefault();
                this._accept(target.dataset.tag);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            // This Escape closes the list, not the dialog the field is in.
            e.stopPropagation();
            this._close();
        }
    }

    _handleBlur() {
        // Delay so a mousedown on a dropdown item fires before close
        setTimeout(() => this._close(), 120);
    }

    // ── Dropdown ──────────────────────────────────────────────────────────────

    _open(candidates, token) {
        if (!this._dropdown) {
            this._dropdown = document.createElement('ul');
            this._dropdown.className = 'tag-ac-dropdown';
            this._dropdown.setAttribute('role', 'listbox');
            document.body.appendChild(this._dropdown);
            window.addEventListener('scroll', this._onScroll, true);
        }

        this._dropdown.innerHTML = '';
        // Something typed: its first completion is the likely one, and Tab or
        // Enter takes it. Nothing typed -- the list just opened because the
        // field has the focus -- nothing is chosen, so Tab moves on.
        this._activeIndex = token ? 0 : -1;

        candidates.forEach((tag, i) => {
            const li = document.createElement('li');
            li.className = 'tag-ac-item' + (token && i === 0 ? ' tag-ac-item-active' : '');
            li.setAttribute('role', 'option');
            li.dataset.tag = tag;

            if (token) {
                // Bold the matching prefix
                const bold = document.createElement('strong');
                bold.textContent = tag.slice(0, token.length);
                li.appendChild(bold);
                li.appendChild(document.createTextNode(tag.slice(token.length)));
            } else {
                li.textContent = tag;
            }

            li.addEventListener('mousedown', (e) => {
                e.preventDefault(); // keep focus on input
                this._accept(tag);
            });
            this._dropdown.appendChild(li);
        });

        this._reposition();
    }

    _reposition() {
        if (!this._dropdown) return;
        const rect = this._input.getBoundingClientRect();
        this._dropdown.style.left = rect.left + 'px';
        this._dropdown.style.top = rect.bottom + 'px';
        this._dropdown.style.width = rect.width + 'px';
    }

    _close() {
        if (this._dropdown) {
            this._dropdown.remove();
            this._dropdown = null;
            window.removeEventListener('scroll', this._onScroll, true);
        }
        this._activeIndex = -1;
    }

    _items() {
        return this._dropdown ? [...this._dropdown.querySelectorAll('.tag-ac-item')] : [];
    }

    _highlightActive() {
        this._items().forEach((li, i) => {
            li.classList.toggle('tag-ac-item-active', i === this._activeIndex);
        });
    }

    _accept(tag) {
        if (this._single) {
            this._input.value = tag;
        } else {
            const val = this._input.value;
            const lastComma = val.lastIndexOf(',');
            const prefix = lastComma >= 0 ? val.slice(0, lastComma + 1) + ' ' : '';
            const prevParts = prefix.split(',').map(t => t.trim()).filter(Boolean);
            prevParts.push(tag);
            this._input.value = prevParts.join(', ') + ', ';
        }
        this._input.selectionStart = this._input.selectionEnd = this._input.value.length;
        this._close();
        this._input.dispatchEvent(new Event('input', { bubbles: true }));
        this._input.focus();
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    _currentToken() {
        const val = this._input.value;
        if (this._single) return val.trim().toLowerCase();
        const lastComma = val.lastIndexOf(',');
        const raw = lastComma >= 0 ? val.slice(lastComma + 1) : val;
        return raw.trimStart().toLowerCase();
    }

    _usedTags() {
        if (this._single) return [];
        const val = this._input.value;
        const lastComma = val.lastIndexOf(',');
        const prefix = lastComma >= 0 ? val.slice(0, lastComma) : '';
        return prefix.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
    }

    // ── Cleanup ───────────────────────────────────────────────────────────────

    _destroy() {
        this._input.removeEventListener('input', this._onInput);
        this._input.removeEventListener('keydown', this._onKeydown);
        this._input.removeEventListener('blur', this._onBlur);
        this._input.removeEventListener('focus', this._onInput);
        this._close();
    }
}

window.TagAutocomplete = TagAutocomplete;
