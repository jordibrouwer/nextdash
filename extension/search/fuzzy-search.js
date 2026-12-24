// Fuzzy Search Component JavaScript
class FuzzySearchComponent {
    constructor(bookmarks, openBookmarkCallback) {
        this.bookmarks = bookmarks;
        this.openBookmarkCallback = openBookmarkCallback;
    }

    updateBookmarks(bookmarks) {
        this.bookmarks = bookmarks;
    }

    /**
     * Teaches the scorer what these keystrokes have meant before.
     *
     * @param {Array<{q: string, url: string, n: number, at: number}>} picks
     */
    updatePicks(picks) {
        this.picks = new Map();
        (Array.isArray(picks) ? picks : []).forEach((entry) => {
            if (!entry || !entry.q || !entry.url) return;
            // Folded and trimmed as the lookup is, so "météo" learned is
            // found when "meteo " is typed.
            this.picks.set(`${this.pickKey(entry.q)}\n${entry.url}`, entry);
        });
    }

    /**
     * What a remembered choice is worth, as a score in its own right.
     *
     * This is a floor rather than a bonus, and the difference matters. A bonus
     * big enough to lift `Gmail` over `Mailcow` for "mail" would also lift a
     * prefix match over an exact name, and typing a thing's full name has to
     * give you that thing. A floor says instead: however the letters fall, a
     * result you have chosen for these exact keystrokes is worth at least this
     * much — and the ceiling, 1090, sits just under the 1099 an exact name
     * scores.
     *
     * @param {{n: number, at: number}} record
     * @returns {number} 0 when the record is unusable
     */
    pickScore(record) {
        if (!record) return 0;
        // Flattens at ten: the difference between never and once is the whole
        // story, the difference between forty and fifty is noise.
        const picks = Math.min(Number(record.n) || 0, 10);
        if (picks <= 0) return 0;
        const base = 800 + picks * 29;

        const at = Number(record.at) || 0;
        if (!at) return base;
        const days = (Date.now() - at) / 86400000;
        const decay = days <= 30 ? 1 : (days <= 180 ? 0.85 : 0.6);
        return base * decay;
    }

    /**
     * Scores a bookmark against a query.
     *
     * Tiers (higher = better):
     *   1000  exact name match
     *    700  name starts with query            ("yt" → "YT", "yt-dlp")
     *    500  a word inside the name starts with query  ("yt" → "YouTube", "My YT Page")
     *    300  query appears as a substring anywhere in the name
     *      0  no match
     *
     * Within each tier a ratio bonus (0-99) is added:
     *   (queryLength / nameLength) * 99  — shorter names rank first for the same query.
     *
     * @param {string} query  - lower-cased query
     * @param {string} name   - lower-cased bookmark name
     * @returns {number}  score ≥ 1 if matched, 0 if no match
     */
    scoreMatch(query, name) {
        if (!name || !query) return 0;

        const ratio = Math.min((query.length / name.length) * 99, 99);

        // Tier 1: exact
        if (name === query) return 1000 + ratio;

        // Tier 2: name prefix
        if (name.startsWith(query)) return 700 + ratio;

        // Tier 3: word-boundary prefix — any word inside the name starts with query
        const words = name.split(/[\s\-_./()|+,]+/);
        if (words.some(w => w.length > 0 && w.startsWith(query))) return 500 + ratio;

        // Tier 4: substring anywhere in the name
        if (name.includes(query)) return 300 + ratio;

        return 0;
    }

    /**
     * How much a bookmark has earned by being opened, 0-90.
     *
     * `openCount` and `lastOpened` are stored on every bookmark and were read
     * by the smart collections, the stats page and the `opened:` filter — by
     * everything except the search that ranks them. So the list looked the same
     * on day one and day one thousand, and two names of equal shape were
     * separated by which happened to be shorter.
     *
     * The ceiling is the point. Tiers sit 200 apart and the ratio bonus already
     * spends up to 99, so 90 is what is left: enough to settle a tie, never
     * enough to lift a name you did not type over one you did. A favourite that
     * could overturn the tiers would make the search unpredictable, which costs
     * more than it wins.
     *
     * @param {object} bookmark
     * @returns {number} 0-90
     */
    usageBonus(bookmark) {
        const opens = Number(bookmark.openCount) || 0;
        // Flattens fast: the tenth open says much less than the first.
        const frequency = Math.min(opens, 20) / 20 * 60;

        const lastOpened = Number(bookmark.lastOpened) || 0;
        let recency = 0;
        if (lastOpened > 0) {
            const days = (Date.now() - lastOpened) / 86400000;
            if (days <= 7) recency = 30;
            else if (days <= 30) recency = 15;
            else if (days <= 90) recency = 5;
        }

        return frequency + recency;
    }

    /**
     * Fuzzy match: checks if query is contained in text (case-insensitive).
     * Kept for backwards compatibility with callers outside this file.
     */
    fuzzyMatch(query, text) {
        return text.toLowerCase().includes(query.toLowerCase());
    }

    /**
     * Extracts the host from a URL string for secondary-field matching.
     * @param {string} url
     * @returns {string|null}
     */
    _extractDomain(url) {
        if (!url) return null;
        const m = url.match(/^https?:\/\/([^/?#]+)/i);
        if (m) return m[1];
        // bare domain or path — return the part before the first slash
        return url.split('/')[0] || null;
    }

    /**
     * Handle fuzzy search query — returns results sorted by relevance score.
     * Also searches URL domain, tags, note and the fetched page description
     * as secondary fields (lower score).
     * @param {string} query - The search query (without the '/' prefix)
     * @returns {Array} Array of match objects sorted best-first
     */
    handleFuzzy(query, bookmarks = null) {
        if (!query.trim()) return [];

        const q = this.fold(query);
        const pickQ = this.pickKey(query);

        const scored = [];
        for (const bookmark of (bookmarks || this.bookmarks)) {
            const name = this.fold(bookmark.name);
            let score = this.scoreMatch(q, name);
            let meta = null;
            // Why this matched, not just how well. The score cannot be read
            // backwards into a reason: an exact domain match is 1000 * 0.3 =
            // 300, the same number a mid-name substring earns. Only the branch
            // that sets the score knows which field it looked at.
            //
            // Tiers 1-3 are all "you typed the start of something" — the name,
            // or a word inside it. Tier 4 is the query buried mid-word, which
            // is what made one letter fill the screen with names nobody would
            // call a match. Within this branch the score is unscaled, so 500 is
            // a clean line: tier 4 tops out at 300 + 99.
            let group = score >= 500 ? 'strong' : (score > 0 ? 'contains' : null);

            if (score === 0) {
                // Secondary: URL domain (scores scaled to 60-300 to stay below name matches)
                const domain = this._extractDomain((bookmark.url || '').toLowerCase());
                if (domain) {
                    const urlScore = this.scoreMatch(q, domain);
                    if (urlScore > 0) {
                        score = Math.max(1, Math.floor(urlScore * 0.3));
                        meta = bookmark.url;
                        group = 'elsewhere';
                    }
                }
            }

            if (score === 0) {
                // Secondary: tags (scores scaled to 50-250)
                const tags = Array.isArray(bookmark.tags) ? bookmark.tags : [];
                for (const tag of tags) {
                    const tagScore = this.scoreMatch(q, this.fold(tag));
                    if (tagScore > 0) {
                        score = Math.max(1, Math.floor(tagScore * 0.25));
                        meta = `#${tag}`;
                        group = 'elsewhere';
                        break;
                    }
                }
            }

            if (score === 0) {
                // Secondary: note substring (flat score of 40)
                const note = this.fold(bookmark.note);
                if (note && note.includes(q)) {
                    score = 40;
                    group = 'elsewhere';
                    meta = bookmark.note.length > 60
                        ? bookmark.note.substring(0, 60) + '…'
                        : bookmark.note;
                }
            }

            if (score === 0) {
                // Tertiary: the fetched page description, scored below the note
                // because it is the site's words rather than the user's. It is
                // fetched for every bookmark and was searched by nothing, yet it
                // often holds what you remember about a page whose title is
                // unhelpful — "Untitled", "Dashboard", "Login".
                const desc = this.fold(bookmark.previewDesc);
                if (desc && desc.includes(q)) {
                    score = 25;
                    group = 'elsewhere';
                    meta = bookmark.previewDesc.length > 60
                        ? bookmark.previewDesc.substring(0, 60) + '…'
                        : bookmark.previewDesc;
                }
            }

            // A tag typed in full is a word you chose for this bookmark, so it
            // is a best match, not a loose "in tags" hit: with a bookmark that
            // has the same word in its name, the tagged one used to sit
            // folded away under "In tags, note or url". Part of a tag stays
            // in that group. Ranked at the bottom of the strong tier, below
            // a name that starts with the word.
            if (group !== 'strong') {
                const exactTag = (Array.isArray(bookmark.tags) ? bookmark.tags : [])
                    .find((tag) => this.fold(tag) === q);
                if (exactTag) {
                    score = Math.max(score, 500);
                    group = 'strong';
                    meta = meta || `#${exactTag}`;
                }
            }

            if (score === 0) continue;
            score += this.usageBonus(bookmark);

            // A choice you made for these exact keystrokes outranks where the
            // letters happen to fall — and when it does, it is announced as a
            // best match. Left in a folded group, the highest-scoring result
            // would render below the group it had just beaten, which is the
            // one place it must never be.
            const remembered = this.pickScore(
                this.picks?.get(`${pickQ}\n${bookmark.url}`));
            if (remembered > score) {
                score = remembered;
                group = 'strong';
            }

            scored.push({ bookmark, score, meta, group });
        }

        scored.sort((a, b) => b.score - a.score);

        return scored.map(({ bookmark, meta, group }) => ({
            name: bookmark.name,
            shortcut: '',
            action: () => this.openBookmarkCallback(bookmark),
            type: 'fuzzy',
            bookmark,
            query,
            meta,
            group
        }));
    }

    _escHtml(str) {
        return window.NextDashHtml.escapeHtml(str);
    }

    /**
     * Highlights the best matching substring in fuzzy search results.
     * Prefers highlighting the earliest word-boundary match over a random substring.
     * @param {string} name  - The bookmark name (original casing)
     * @param {string} query - The fuzzy search query
     * @returns {string} HTML string with highlighted match
     */
    /**
     * Lower case without accents, so "meteo" finds "Météo" and "Météo" finds
     * "meteo". Precomposed letters keep their length, which the highlight
     * relies on.
     */
    pickKey(value) {
        return this.fold(String(value || '').trim().replace(/\s+/g, ' '));
    }

    fold(value) {
        return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase();
    }

    highlightFuzzyMatch(name, query) {
        if (!query) return this._escHtml(name);
        const folded = this.fold(name);
        // Folded only when that keeps the positions: a decomposed name would
        // shift every index after its first accent.
        const lowerName = folded.length === name.length ? folded : name.toLowerCase();
        const lowerQuery = folded.length === name.length ? this.fold(query) : query.toLowerCase();

        // Prefer highlighting from a word boundary
        const wordBoundaryIdx = lowerName.search(
            new RegExp(`(?:^|[\\s\\-_./()|+,])${lowerQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
        );
        const matchIdx = wordBoundaryIdx >= 0
            ? lowerName.indexOf(lowerQuery, wordBoundaryIdx)
            : lowerName.indexOf(lowerQuery);

        if (matchIdx === -1) return this._escHtml(name);
        const before = name.substring(0, matchIdx);
        const highlighted = name.substring(matchIdx, matchIdx + query.length);
        const after = name.substring(matchIdx + query.length);
        return `${this._escHtml(before)}<span class="fuzzy-highlight">${this._escHtml(highlighted)}</span>${this._escHtml(after)}`;
    }
}

// Export for use in other modules
// The extension's service worker has no window.
(typeof window !== 'undefined' ? window : globalThis).FuzzySearchComponent = FuzzySearchComponent;
