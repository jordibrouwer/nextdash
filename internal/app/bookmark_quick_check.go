package app

import (
	"encoding/json"
	"net/http"
	"strings"
	"unicode"
)

/*
QuickCheckBookmark answers the two questions a save from outside the dashboard
has before it writes: is this address filed already, and which shortcut for the
name is still free. The browser extension used to download the page's bookmarks
and then every bookmark there is to work both out itself.

It only reads. AddBookmark refuses a duplicate URL or a taken shortcut all the
same, so an answer that has gone stale costs a refusal, never a second copy.
*/
func (h *Handlers) QuickCheckBookmark(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	rawURL := strings.TrimSpace(r.URL.Query().Get("url"))
	if rawURL == "" {
		http.Error(w, "URL is required", http.StatusBadRequest)
		return
	}

	answer := map[string]any{
		"duplicate": false,
		"shortcut":  suggestBookmarkShortcut(r.URL.Query().Get("name"), h.store.GetAllBookmarks()),
	}
	if existing := findBookmarkByURLKey(h.store, canonicalBookmarkURLKey(rawURL)); existing != nil {
		answer["duplicate"] = true
		answer["conflict"] = map[string]any{
			"pageId":       existing.PageID,
			"pageName":     pageNameForID(h.store, existing.PageID),
			"categoryName": categoryNameForID(h.store, existing.PageID, existing.Category),
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(answer)
}

const bookmarkShortcutMaxLength = 5

// shortcutCandidate keeps the A-Z and 0-9 of a text, upper-cased and cut to the
// length a shortcut takes: the rule the extension's shortcut field applies.
func shortcutCandidate(text string) string {
	var out []rune
	for _, r := range strings.ToUpper(text) {
		if r <= unicode.MaxASCII && (r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			out = append(out, r)
			if len(out) == bookmarkShortcutMaxLength {
				break
			}
		}
	}
	return string(out)
}

// suggestBookmarkShortcut is the first free shortcut made from the name: its
// first one to five letters, then the initials of its words. "" when all are
// taken.
func suggestBookmarkShortcut(name string, bookmarks []Bookmark) string {
	used := make(map[string]bool, len(bookmarks))
	for _, bookmark := range bookmarks {
		if shortcut := normalizeShortcut(bookmark.Shortcut); shortcut != "" {
			used[shortcut] = true
		}
	}

	var candidates []string
	letters := shortcutCandidate(name)
	for length := 1; length <= len(letters); length++ {
		candidates = append(candidates, letters[:length])
	}
	if words := strings.Fields(name); len(words) >= 2 {
		var initials strings.Builder
		for _, word := range words {
			if first := shortcutCandidate(word); first != "" {
				initials.WriteString(first[:1])
			}
		}
		candidates = append(candidates, shortcutCandidate(initials.String()))
	}

	for _, candidate := range candidates {
		if candidate != "" && !used[candidate] {
			return candidate
		}
	}
	return ""
}
