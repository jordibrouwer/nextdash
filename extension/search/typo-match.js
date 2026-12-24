/* Forgives typos in names, domains and tags. Notes and descriptions are too noisy. */

// The same separators as FuzzySearchComponent.scoreMatch.
const TYPO_WORD_SPLIT = /[\s\-_./()|+,]+/;

function typoAllowed(length) {
    if (length < 4) return 0;
    return length < 8 ? 1 : 2;
}

/**
 * Edit distance from `query` to the closest beginning of `word`, a swap of two
 * neighbours counting as one edit (optimal string alignment). Anything above
 * `allowed` only means "too far".
 */
function typoDistance(query, word, allowed) {
    // A longer beginning than this is too far by its length alone.
    const width = Math.min(word.length, query.length + allowed);
    let before = [];
    let previous = [];
    let row = [];
    for (let j = 0; j <= width; j += 1) previous[j] = j;
    for (let i = 1; i <= query.length; i += 1) {
        const char = query.charCodeAt(i - 1);
        let rowMin = i;
        row[0] = i;
        for (let j = 1; j <= width; j += 1) {
            const other = word.charCodeAt(j - 1);
            let best = previous[j - 1] + (char === other ? 0 : 1);
            if (previous[j] + 1 < best) best = previous[j] + 1;
            if (row[j - 1] + 1 < best) best = row[j - 1] + 1;
            if (i > 1 && j > 1 && char === word.charCodeAt(j - 2)
                && query.charCodeAt(i - 2) === other && before[j - 2] + 1 < best) {
                best = before[j - 2] + 1;
            }
            row[j] = best;
            if (best < rowMin) rowMin = best;
        }
        if (rowMin > allowed) return rowMin;
        [before, previous, row] = [previous, row, before];
    }
    let min = previous[0];
    for (let j = 1; j <= width; j += 1) if (previous[j] < min) min = previous[j];
    return min;
}

// Splitting every bookmark again on each keystroke is most of the work.
const typoWordCache = new WeakMap();

/** The words of a bookmark a typo may be matched against. */
function typoWords(bookmark, fold) {
    let words = typoWordCache.get(bookmark);
    if (words) return words;
    const host = String(bookmark.url || '')
        .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
        .split(/[/?#]/)[0]
        .replace(/^.*@/, '')
        .replace(/:\d*$/, '');
    const labels = fold(host).split('.');
    if (labels.length > 1) labels.pop();
    const tags = Array.isArray(bookmark.tags) ? bookmark.tags : [];
    words = [fold(bookmark.name), labels.join('.'), ...tags.map((tag) => fold(tag))]
        .join(' ')
        .split(TYPO_WORD_SPLIT)
        .filter(Boolean);
    typoWordCache.set(bookmark, words);
    return words;
}

/** The distance of one query word to one word, or null when too far. */
function typoWordFit(part, word) {
    const allowed = typoAllowed(part.length);
    if (allowed === 0) return word.startsWith(part) ? 0 : null;
    if (word.length < part.length - allowed) return null;
    // Two errors in another first letter is mostly a different word.
    const max = part[0] === word[0] ? allowed : 1;
    const distance = typoDistance(part, word, max);
    return distance <= max ? distance : null;
}

/** The smallest distance of one query word to any of the words, or null. */
function typoWordDistance(part, words, seen) {
    let best = null;
    for (const word of words) {
        // The same words come back across bookmarks.
        let distance = seen.get(word);
        if (distance === undefined) {
            distance = typoWordFit(part, word);
            seen.set(word, distance);
        }
        if (distance !== null && (best === null || distance < best)) best = distance;
        if (best === 0) break;
    }
    return best;
}

/**
 * @param {string} query
 * @param {Array} bookmarks
 * @param {(s: string) => string} fold
 * @returns {Array<{bookmark: object, distance: number}>} closest first
 */
function typoSearch(query, bookmarks, fold) {
    const parts = fold(query).split(/\s+/).filter(Boolean);
    if (!parts.length) return [];

    const seen = parts.map(() => new Map());
    const found = [];
    for (const bookmark of bookmarks) {
        const words = typoWords(bookmark, fold);
        let total = 0;
        let fits = true;
        for (let i = 0; i < parts.length; i += 1) {
            const distance = typoWordDistance(parts[i], words, seen[i]);
            if (distance === null) {
                fits = false;
                break;
            }
            total += distance;
        }
        if (fits) found.push({ bookmark, distance: total });
    }

    return found.sort((a, b) => a.distance - b.distance
        || (Number(b.bookmark.openCount) || 0) - (Number(a.bookmark.openCount) || 0)
        || String(a.bookmark.name || '').localeCompare(String(b.bookmark.name || '')));
}
