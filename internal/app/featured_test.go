package app

import (
	"net/http"
	"testing"
)

func featuredURLs(rows []Bookmark) []string {
	out := []string{}
	for _, b := range rows {
		if b.Featured {
			out = append(out, b.URL)
		}
	}
	return out
}

// Featuring a second bookmark in a category hands the card over: the one that
// was just set stays, the old one is cleared, another category is untouched.
func TestPatchFeaturedKeepsOnePerCategory(t *testing.T) {
	h, store := patchTestHandlers(t)
	if err := store.SaveBookmarksByPage(9, []Bookmark{
		{Name: "A", URL: "https://a.example/", Category: "docs", Featured: true},
		{Name: "B", URL: "https://b.example/", Category: "docs"},
		{Name: "C", URL: "https://c.example/", Category: "news", Featured: true},
	}); err != nil {
		t.Fatal(err)
	}
	rec := doPatch(t, h, map[string]any{
		"page": 9,
		"updates": []map[string]any{
			{"url": "https://b.example/", "fields": map[string]any{"featured": true}},
		},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	got := featuredURLs(store.GetBookmarksByPage(9))
	if len(got) != 2 || got[0] != "https://b.example/" || got[1] != "https://c.example/" {
		t.Fatalf("featured after patch = %v, want b (docs) and c (news)", got)
	}
}

// A page save that arrives with two featured rows in one category keeps the
// first, and a tab that never saw the card cannot clear it by saving.
func TestPageSaveKeepsOneFeaturedAndCarriesIt(t *testing.T) {
	_, store := patchTestHandlers(t)
	if err := store.SaveBookmarksByPage(4, []Bookmark{
		{Name: "A", URL: "https://a.example/", Category: "docs", Featured: true},
		{Name: "B", URL: "https://b.example/", Category: "docs"},
	}); err != nil {
		t.Fatal(err)
	}
	// An old tab: it holds the page from before A was featured, and also sends
	// B featured by hand. Stored A is carried, so A and B collide; A is first.
	stale := []Bookmark{
		{Name: "A", URL: "https://a.example/", Category: "docs"},
		{Name: "B", URL: "https://b.example/", Category: "docs", Featured: true},
	}
	if _, err := store.SaveBookmarksByPageCarrying(4, stale, carryServerOwnedBookmarkFields); err != nil {
		t.Fatal(err)
	}
	if got := featuredURLs(store.GetBookmarksByPage(4)); len(got) != 1 || got[0] != "https://a.example/" {
		t.Fatalf("featured after stale save = %v, want only a", got)
	}
	// A row moved to another category leaves its card behind.
	moved := []Bookmark{
		{Name: "A", URL: "https://a.example/", Category: "news"},
		{Name: "B", URL: "https://b.example/", Category: "docs"},
	}
	if _, err := store.SaveBookmarksByPageCarrying(4, moved, carryServerOwnedBookmarkFields); err != nil {
		t.Fatal(err)
	}
	if got := featuredURLs(store.GetBookmarksByPage(4)); len(got) != 0 {
		t.Fatalf("a moved row kept its card: %v", got)
	}
}
