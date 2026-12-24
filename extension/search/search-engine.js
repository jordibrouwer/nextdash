/* The one search the popup, address bar and sidebar use. Needs fuzzy-search.js,
 * typo-match.js and i18n.js loaded first. */

const EXT_SEARCH_FEW_HITS = 5;

class ExtensionSearchEngine {
    constructor(index) {
        this.index = index;
        this.pageNames = new Map((index.pages || []).map((page) => [String(page.id), page.name]));
        this.fuzzy = new FuzzySearchComponent(index.bookmarks || []);

        // Every keystroke folds every name again; remember the answers.
        const fold = this.fuzzy.fold.bind(this.fuzzy);
        const folded = new Map();
        this.fuzzy.fold = (value) => {
            let result = folded.get(value);
            if (result === undefined) {
                result = fold(value);
                folded.set(value, result);
            }
            return result;
        };
    }

    search(query, limit = 50) {
        const text = String(query).trim();
        if (!text) return [];
        const hits = this.fuzzy.handleFuzzy(text);
        const rows = hits.slice(0, limit).map((hit) => this.row(hit.bookmark, hit.meta || '', false));

        if (hits.length < EXT_SEARCH_FEW_HITS) {
            const listed = new Set(hits.map((hit) => hit.bookmark));
            for (const { bookmark, distance } of typoSearch(text, this.fuzzy.bookmarks, this.fuzzy.fold)) {
                if (rows.length >= limit) break;
                if (!listed.has(bookmark)) rows.push(this.row(bookmark, '', distance > 0));
            }
        }
        return rows;
    }

    row(bookmark, reason, typo) {
        return { bookmark, place: this.place(bookmark), reason, typo };
    }

    place(bookmark) {
        const page = this.pageNames.get(String(bookmark.pageId));
        // A page the server does not list is the hidden Unsorted one.
        if (page === undefined) return extT('placeUnsorted', 'Unsorted');
        const category = bookmark.category
            ? this.index.categories?.[`${bookmark.pageId}::${bookmark.category}`]
            : '';
        return category ? `${page} › ${category}` : page;
    }
}
