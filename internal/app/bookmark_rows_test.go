package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Config → Bookmarks wrote whole pages from the list it had in memory, so a
// bookmark added elsewhere since was dropped by the next edit, and a move that
// the target refused left the rows on no page at all. These routes act on the
// named rows only, under the store lock.

func rowsReq(t *testing.T, fn http.HandlerFunc, method string, body any) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	raw, _ := json.Marshal(body)
	rec := httptest.NewRecorder()
	fn(rec, httptest.NewRequest(method, "/", bytes.NewReader(raw)))
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec, out
}

func seedPages(t *testing.T, store Store, pages map[int][]Bookmark) {
	t.Helper()
	for id, rows := range pages {
		if err := store.SaveBookmarksByPage(id, rows); err != nil {
			t.Fatal(err)
		}
	}
}

func TestPatchFieldsKeepsARowAddedElsewhere(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{7: {{Name: "A", URL: "https://a.example/"}}})
	// Added after the client read the page.
	if err := store.AddBookmarkToPage(7, Bookmark{Name: "New", URL: "https://new.example/"}); err != nil {
		t.Fatal(err)
	}
	rec, _ := rowsReq(t, h.PatchBookmarks, http.MethodPatch, map[string]any{
		"page": 7,
		"updates": []map[string]any{{"url": "https://a.example/", "fields": map[string]any{
			"name": "A2", "pinned": true, "tags": []string{"X", "y"}, "openCount": 99,
		}}},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	rows := store.GetBookmarksByPage(7)
	if len(rows) != 2 {
		t.Fatalf("rows = %d, want 2 (the new row must survive)", len(rows))
	}
	a := findByURL(rows, "https://a.example/")
	if a.Name != "A2" || !a.Pinned || len(a.Tags) != 2 || a.Tags[0] != "x" {
		t.Fatalf("a = %+v", a)
	}
	if a.OpenCount != 0 {
		t.Fatalf("openCount = %d: server-owned fields are not the client's to set", a.OpenCount)
	}
}

func TestPatchFieldsRefusesATakenShortcutAndADuplicateURL(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		7: {{Name: "A", URL: "https://a.example/"}, {Name: "B", URL: "https://b.example/"}},
		8: {{Name: "C", URL: "https://c.example/", Shortcut: "Q"}},
	})
	rec, out := rowsReq(t, h.PatchBookmarks, http.MethodPatch, map[string]any{
		"page": 7, "updates": []map[string]any{{"url": "https://a.example/", "fields": map[string]any{"shortcut": "q"}}},
	})
	if rec.Code != http.StatusConflict || out["error"] != "duplicate_shortcut" {
		t.Fatalf("shortcut: %d %v", rec.Code, out)
	}
	rec, out = rowsReq(t, h.PatchBookmarks, http.MethodPatch, map[string]any{
		"page": 7, "updates": []map[string]any{{"url": "https://a.example/", "fields": map[string]any{"url": "https://b.example/"}}},
	})
	if rec.Code != http.StatusConflict || out["error"] != "duplicate_url" {
		t.Fatalf("url: %d %v", rec.Code, out)
	}
	if a := findByURL(store.GetBookmarksByPage(7), "https://a.example/"); a == nil || a.Shortcut != "" {
		t.Fatalf("a changed by a refused patch: %+v", a)
	}
}

func TestDeleteBookmarksByURLGoesToTheTrash(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{7: {{Name: "A", URL: "https://a.example/"}, {Name: "B", URL: "https://b.example/"}}})
	rec, out := rowsReq(t, h.DeleteHealthBookmarksBulk, http.MethodPost, map[string]any{
		"source": "config-bookmarks",
		"items":  []map[string]any{{"pageId": 7, "index": -1, "url": "https://b.example/"}},
	})
	if rec.Code != http.StatusOK || out["deleted"].(float64) != 1 || len(out["trashIds"].([]any)) != 1 {
		t.Fatalf("delete: %d %v", rec.Code, out)
	}
	if rows := store.GetBookmarksByPage(7); len(rows) != 1 || rows[0].Name != "A" {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestMoveBookmarksIsAllOrNothingPerRow(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		7: {{Name: "A", URL: "https://a.example/", Category: "c1"}, {Name: "B", URL: "https://b.example/"}},
		8: {{Name: "B on 8", URL: "https://b.example/"}},
	})
	rec, out := rowsReq(t, h.MoveBookmarks, http.MethodPost, map[string]any{
		"toPage": 8, "category": "c2",
		"items": []map[string]any{{"pageId": 7, "url": "https://a.example/"}, {"pageId": 7, "url": "https://b.example/"}},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	if len(out["moved"].([]any)) != 1 || len(out["skipped"].([]any)) != 1 {
		t.Fatalf("out = %v", out)
	}
	src := store.GetBookmarksByPage(7)
	dst := store.GetBookmarksByPage(8)
	if len(src) != 1 || src[0].Name != "B" {
		t.Fatalf("source = %+v: the refused row must stay where it was", src)
	}
	moved := findByURL(dst, "https://a.example/")
	if moved == nil || moved.Category != "c2" || len(dst) != 2 {
		t.Fatalf("target = %+v", dst)
	}
	first := out["moved"].([]any)[0].(map[string]any)
	if first["fromPage"].(float64) != 7 || first["category"] != "c1" {
		t.Fatalf("moved entry = %v: undo needs where it came from", first)
	}
}

func TestRewriteTagTouchesOnlyRowsWithIt(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		7: {{Name: "A", URL: "https://a.example/", Tags: []string{"old", "keep"}}, {Name: "B", URL: "https://b.example/"}},
		8: {{Name: "C", URL: "https://c.example/", Tags: []string{"old"}}},
	})
	rec, out := rowsReq(t, h.RewriteTag, http.MethodPost, map[string]any{"from": "old", "to": "new"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	changed := out["changed"].([]any)
	if len(changed) != 2 {
		t.Fatalf("changed = %v", changed)
	}
	a := findByURL(store.GetBookmarksByPage(7), "https://a.example/")
	c := findByURL(store.GetBookmarksByPage(8), "https://c.example/")
	if len(a.Tags) != 2 || a.Tags[0] != "keep" || a.Tags[1] != "new" || c.Tags[0] != "new" {
		t.Fatalf("a=%v c=%v", a.Tags, c.Tags)
	}
	rowsReq(t, h.RewriteTag, http.MethodPost, map[string]any{"from": "new"})
	if c := findByURL(store.GetBookmarksByPage(8), "https://c.example/"); len(c.Tags) != 0 {
		t.Fatalf("delete left %v", c.Tags)
	}
}

func TestRowWritesReachTheSecondCopyOfAURL(t *testing.T) {
	h, store := patchTestHandlers(t)
	// Written straight to the store: the server no longer accepts this shape,
	// but a page from before it did can still hold it.
	seedPages(t, store, map[int][]Bookmark{7: {
		{Name: "First", URL: "https://dup.example/"},
		{Name: "Second", URL: "https://dup.example/"},
	}})
	rec, _ := rowsReq(t, h.PatchBookmarks, http.MethodPatch, map[string]any{
		"page": 7, "updates": []map[string]any{{"url": "https://dup.example/", "occurrence": 1, "fields": map[string]any{"note": "second"}}},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("patch = %d %s", rec.Code, rec.Body.String())
	}
	rows := store.GetBookmarksByPage(7)
	if rows[0].Note != "" || rows[1].Note != "second" {
		t.Fatalf("notes = %q %q", rows[0].Note, rows[1].Note)
	}
	rowsReq(t, h.DeleteHealthBookmarksBulk, http.MethodPost, map[string]any{
		"items": []map[string]any{{"pageId": 7, "index": -1, "url": "https://dup.example/", "occurrence": 1}},
	})
	rows = store.GetBookmarksByPage(7)
	if len(rows) != 1 || rows[0].Name != "First" {
		t.Fatalf("after delete = %+v", rows)
	}
}

func TestMoveBookmarksKeepsRowsFromOtherPagesWhenTheTargetsOwnRowsFollow(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		7: {{Name: "A", URL: "https://a.example/"}},
		8: {{Name: "B", URL: "https://b.example/"}},
	})
	rec, _ := rowsReq(t, h.MoveBookmarks, http.MethodPost, map[string]any{
		"toPage": 8, "category": "c2",
		"items": []map[string]any{{"pageId": 7, "url": "https://a.example/"}, {"pageId": 8, "url": "https://b.example/"}},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	dst := store.GetBookmarksByPage(8)
	if len(dst) != 2 || findByURL(dst, "https://a.example/") == nil {
		t.Fatalf("target = %+v: the row from page 7 must land", dst)
	}
	if len(store.GetBookmarksByPage(7)) != 0 {
		t.Fatalf("source still holds the moved row")
	}
}

func TestMoveBookmarksTakesTheLaterCopyFirstWithAnotherURLInBetween(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{7: {
		{Name: "First", URL: "https://dup.example/"},
		{Name: "V", URL: "https://v.example/"},
		{Name: "Second", URL: "https://dup.example/"},
	}, 8: {{Name: "Other", URL: "https://other.example/"}}})
	rec, out := rowsReq(t, h.MoveBookmarks, http.MethodPost, map[string]any{
		"toPage": 8,
		"items": []map[string]any{
			{"pageId": 7, "url": "https://dup.example/", "occurrence": 0},
			{"pageId": 7, "url": "https://v.example/"},
			{"pageId": 7, "url": "https://dup.example/", "occurrence": 1},
		},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s", rec.Code, rec.Body.String())
	}
	for _, s := range out["skipped"].([]any) {
		if s.(map[string]any)["reason"] == "gone" {
			t.Fatalf("a copy was reported gone: %v", out)
		}
	}
	src := store.GetBookmarksByPage(7)
	if len(src) != 1 || src[0].Name != "First" {
		t.Fatalf("source = %+v: the later copy moves, the earlier one stays as a duplicate", src)
	}
}

func TestAddBookmarkRefusesACopyOnTheSamePageHiddenByOneElsewhere(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		1: {{Name: "U on 1", URL: "https://u.example/"}},
		2: {{Name: "U on 2", URL: "https://u.example/"}},
	})
	rec, out := rowsReq(t, h.AddBookmark, http.MethodPost, map[string]any{
		"page": 2, "allowDuplicate": true, "bookmark": map[string]any{"name": "U", "url": "https://u.example/"},
	})
	if rec.Code != http.StatusConflict || out["samePage"] != true {
		t.Fatalf("status = %d %v: page 2 already has this URL", rec.Code, out)
	}
}

func TestAddBookmarkMoveWithAShortcutDoesNotConflictWithItself(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		1: {{Name: "W", URL: "https://w.example/", Shortcut: "w"}},
		2: {{Name: "Other", URL: "https://o.example/"}},
	})
	rec, _ := rowsReq(t, h.AddBookmark, http.MethodPost, map[string]any{
		"page": 2, "allowDuplicate": true, "movedFrom": "https://w.example/", "movedFromPage": 1,
		"bookmark": map[string]any{"name": "W", "url": "https://w.example/", "shortcut": "w"},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d %s: the source row of a move is not a shortcut conflict", rec.Code, rec.Body.String())
	}
}

// A move to a page that does not exist used to succeed: the add took the row
// and the delete then emptied the source, leaving it where nothing draws it.
func TestAddBookmarkRefusesAPageThatDoesNotExist(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{2: {{Name: "Other", URL: "https://o.example/"}}})
	if h.pageExists(4242) {
		t.Fatal("page 4242 exists; pick another id")
	}
	rec, _ := rowsReq(t, h.AddBookmark, http.MethodPost, map[string]any{
		"page": 4242, "bookmark": map[string]any{"name": "Lost", "url": "https://lost.example/"},
	})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d %s: there is no page 4242", rec.Code, rec.Body.String())
	}
	if n := len(store.GetBookmarksByPage(4242)); n != 0 {
		t.Fatalf("page 4242 holds %d rows", n)
	}
}

// An open names its row by URL; a stale index (an unsaved drag, a row added
// elsewhere) must not credit the bookmark that now sits there.
func TestTrackOpenCreditsTheBookmarkByURL(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{7: {
		{Name: "A", URL: "https://a.example/"},
		{Name: "B", URL: "https://b.example/"},
	}})
	rec, _ := rowsReq(t, h.TrackBookmarkOpen, http.MethodPost, map[string]any{"pageId": 7, "index": 0, "url": "https://b.example/"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	rows := store.GetBookmarksByPage(7)
	if rows[0].OpenCount != 0 || rows[1].OpenCount != 1 {
		t.Fatalf("open counts = %d, %d: the open went to the wrong row", rows[0].OpenCount, rows[1].OpenCount)
	}
}

// A re-check names its row; the ping must use that copy's rules, not those of
// the first copy of the URL on another page.
func TestPingTargetIsTheNamedRow(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		1: {{Name: "Monitored", URL: "https://p.example/"}},
		2: {{Name: "Other", URL: "https://o.example/"}, {Name: "Plain", URL: "https://p.example/"}},
	})
	req := httptest.NewRequest(http.MethodGet, "/api/ping?url=https://p.example/&page=2&index=1", nil)
	if bm, ok := h.pingTarget(req, "https://p.example/"); !ok || bm.Name != "Plain" {
		t.Fatalf("target = %q %v, want the copy on page 2", bm.Name, ok)
	}
	// An index that names another address falls back to the first copy.
	req = httptest.NewRequest(http.MethodGet, "/api/ping?url=https://p.example/&page=2&index=0", nil)
	if bm, _ := h.pingTarget(req, "https://p.example/"); bm.Name != "Monitored" {
		t.Fatalf("target = %q, want the first copy", bm.Name)
	}
}

// The page that gains rows is written before the one that loses them, so a
// write that fails half-way leaves a duplicate, never rows on neither page.
func TestPageWriteOrderPutsTheTargetFirst(t *testing.T) {
	changed := map[int][]Bookmark{
		2: {{URL: "https://keep.example/"}},
		3: {{URL: "https://a.example/"}, {URL: "https://b.example/"}, {URL: "https://c.example/"}},
		4: {{URL: "https://x.example/"}},
	}
	before := map[int]int{2: 3, 3: 1, 4: 1}
	got := pageWriteOrder(changed, func(id int) int { return before[id] })
	if len(got) != 3 || got[0] != 3 || got[2] != 2 {
		t.Fatalf("order = %v, want the target (3) first and the source (2) last", got)
	}
}

// AddBookmark looks for the URL before it writes, outside the store lock. Two
// adds of one URL arriving together both saw it missing and both landed, and
// the page then refused every save as a duplicate. The store checks again
// under its lock.
func TestAddBookmarkToPageRefusesAURLAlreadyThere(t *testing.T) {
	_, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{7: {{Name: "A", URL: "https://a.example/"}}})
	if err := store.AddBookmarkToPage(7, Bookmark{Name: "A again", URL: "https://A.example"}); !errors.Is(err, ErrBookmarkDuplicateURL) {
		t.Fatalf("err = %v, want ErrBookmarkDuplicateURL", err)
	}
	if rows := store.GetBookmarksByPage(7); len(rows) != 1 {
		t.Fatalf("rows = %+v, want the one", rows)
	}
}
