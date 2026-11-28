package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// B4: a write made in one place must not silently undo a write made in
// another. These cover the server half of each guard; the browser half is in
// tests/two-places-write.spec.js.

func b4Post(t *testing.T, handler http.HandlerFunc, url string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, url, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	handler(rec, req)
	return rec
}

// A single-row write answers the page's revision before and after it, and
// the two are what a read before and after it see.
func TestSingleRowWriteAnswersPageRevisions(t *testing.T) {
	h, _, pageID := pageRevFixture(t)
	_, before := readPageList(t, h, pageID)

	rec := b4Post(t, h.SetBookmarkCheckMode, "/api/health/check-mode", map[string]any{
		"pageId": pageID, "index": 0, "url": "https://one.example/", "mode": "monitor",
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("check-mode status = %d, body = %s", rec.Code, rec.Body.String())
	}
	_, after := readPageList(t, h, pageID)
	if before == after {
		t.Fatal("the check mode should move the page revision")
	}
	id := strconv.Itoa(pageID)
	if got := rec.Header().Get(pageRevPrevHeader); got != id+"="+before {
		t.Fatalf("%s = %q, want %q", pageRevPrevHeader, got, id+"="+before)
	}
	if got := rec.Header().Get(pageRevHeader); got != id+"="+after {
		t.Fatalf("%s = %q, want %q", pageRevHeader, got, id+"="+after)
	}
}

// An add reports the move too, and a write that changes nothing reports none.
func TestAddReportsMoveAndNoOpReportsNone(t *testing.T) {
	h, _, pageID := pageRevFixture(t)
	_, before := readPageList(t, h, pageID)
	rec := b4Post(t, h.AddBookmark, "/api/bookmarks/add", map[string]any{
		"page": pageID, "bookmark": map[string]any{"name": "Three", "url": "https://three.example/", "category": "work"},
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("add status = %d, body = %s", rec.Code, rec.Body.String())
	}
	_, after := readPageList(t, h, pageID)
	want := strconv.Itoa(pageID) + "=" + before
	if got := rec.Header().Get(pageRevPrevHeader); got != want {
		t.Fatalf("prev = %q, want %q", got, want)
	}
	if got := rec.Header().Get(pageRevHeader); !strings.HasSuffix(got, "="+after) {
		t.Fatalf("next = %q, want ...=%s", got, after)
	}

	// The same mode again: nothing changes, so nothing is reported.
	b4Post(t, h.SetBookmarkCheckMode, "/api/health/check-mode", map[string]any{
		"pageId": pageID, "index": 0, "url": "https://one.example/", "mode": "off",
	}, nil)
	again := b4Post(t, h.SetBookmarkCheckMode, "/api/health/check-mode", map[string]any{
		"pageId": pageID, "index": 0, "url": "https://one.example/", "mode": "off",
	}, nil)
	if got := again.Header().Get(pageRevPrevHeader); got != "" {
		t.Fatalf("an unchanged page should report no revision, got %q", got)
	}
}

// Two moves of a page in one request join only when the second starts where
// the first ended.
func TestPageRevReportJoinsOnlyAChain(t *testing.T) {
	var r pageRevReport
	r.add(PageRevMoves{1: {Prev: "a", Next: "b"}, 2: {Prev: "x", Next: "y"}})
	r.add(PageRevMoves{1: {Prev: "b", Next: "c"}, 2: {Prev: "q", Next: "z"}})
	r.add(PageRevMoves{2: {Prev: "z", Next: "w"}})
	rec := httptest.NewRecorder()
	r.write(rec)
	if got := rec.Header().Get(pageRevPrevHeader); got != "1=a" {
		t.Fatalf("prev = %q, want 1=a (page 2 broken)", got)
	}
	if got := rec.Header().Get(pageRevHeader); got != "1=c" {
		t.Fatalf("next = %q, want 1=c", got)
	}
}

// Config → Finders: a save from an older list is refused, a use is counted
// without the list, and the count does not make a Config tab stale.
func TestFindersRevisionAndUseCount(t *testing.T) {
	h, store, _ := pageRevFixture(t)
	if err := store.SaveFinders([]Finder{{Name: "Keep", Shortcut: "k", SearchUrl: "https://k.example/?q=%s"}}); err != nil {
		t.Fatal(err)
	}
	read := httptest.NewRecorder()
	h.GetFinders(read, httptest.NewRequest(http.MethodGet, "/api/finders", nil))
	rev := read.Header().Get(findersRevHeader)
	if rev == "" {
		t.Fatal("the finder read should carry a revision")
	}

	// A use, from the search box: counted, and the revision stays.
	used := b4Post(t, h.NoteFinderUsed, "/api/finders/used", map[string]string{"shortcut": "K"}, nil)
	if used.Code != http.StatusOK {
		t.Fatalf("used status = %d, body = %s", used.Code, used.Body.String())
	}
	if got := store.GetFinders()[0].UseCount; got != 1 {
		t.Fatalf("use count = %d, want 1", got)
	}
	if store.FindersRev() != rev {
		t.Fatal("a use must not move the finder revision")
	}

	// Another device adds one.
	count := len(store.GetFinders())
	other := append(store.GetFinders(), Finder{Name: "Phone", Shortcut: "p", SearchUrl: "https://p.example/?q=%s"})
	if rec := b4Post(t, h.SaveFinders, "/api/finders", other, nil); rec.Code != http.StatusOK {
		t.Fatalf("unchecked save status = %d", rec.Code)
	}

	// The Config tab saves from its first read: refused, nothing written.
	stale := b4Post(t, h.SaveFinders, "/api/finders",
		[]Finder{{Name: "Keep edited", Shortcut: "k", SearchUrl: "https://k.example/?q=%s"}},
		map[string]string{findersRevHeader: rev})
	if stale.Code != http.StatusConflict || !strings.Contains(stale.Body.String(), "stale_finders") {
		t.Fatalf("stale save = %d %s, want 409 stale_finders", stale.Code, stale.Body.String())
	}
	if n := len(store.GetFinders()); n != count+1 {
		t.Fatalf("finders after refused save = %d, want %d", n, count+1)
	}

	// From a fresh read it goes through, and keeps the stored count.
	fresh := store.FindersRev()
	list := store.GetFinders()
	list[0].UseCount = 0
	list[0].Name = "Keep edited"
	ok := b4Post(t, h.SaveFinders, "/api/finders", list, map[string]string{findersRevHeader: fresh})
	if ok.Code != http.StatusOK {
		t.Fatalf("fresh save = %d %s", ok.Code, ok.Body.String())
	}
	if got := store.GetFinders()[0]; got.Name != "Keep edited" || got.UseCount != 1 {
		t.Fatalf("saved = %+v, want the edit with the count kept", got)
	}
}

// Config → Widgets: a widget list saved from an older read is refused; the
// order alone is not checked.
func TestWidgetListRevision(t *testing.T) {
	h, store, pageID := pageRevFixture(t)
	url := "/api/pages/" + strconv.Itoa(pageID) + "/blocks"
	route := func(method string, body any, headers map[string]string) *httptest.ResponseRecorder {
		var raw []byte
		if body != nil {
			raw, _ = json.Marshal(body)
		}
		req := httptest.NewRequest(method, url, bytes.NewReader(raw))
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		router := blocksRouter(h)
		router.ServeHTTP(rec, req)
		return rec
	}
	if err := store.SavePageBlocks(pageID, []Widget{{Type: "notes", Title: "Mine"}}, nil); err != nil {
		t.Fatal(err)
	}
	read := route(http.MethodGet, nil, nil)
	rev := read.Header().Get(layoutRevHeader)
	if rev == "" {
		t.Fatalf("blocks read should carry a revision (status %d)", read.Code)
	}
	var loaded PageBlocksResponse
	_ = json.Unmarshal(read.Body.Bytes(), &loaded)

	// An order alone, from a drag anywhere: unchecked, and the widgets stay.
	if rec := route(http.MethodPut, map[string]any{"order": loaded.Order}, map[string]string{layoutRevHeader: "nope"}); rec.Code != http.StatusOK {
		t.Fatalf("order-only save = %d %s", rec.Code, rec.Body.String())
	}

	// Another device adds a widget.
	widgets, _ := store.GetPageBlocks(pageID)
	if err := store.SavePageBlocks(pageID, append(widgets, Widget{Type: "notes", Title: "Phone"}), nil); err != nil {
		t.Fatal(err)
	}

	stale := route(http.MethodPut, map[string]any{"widgets": loaded.Widgets}, map[string]string{layoutRevHeader: rev})
	if stale.Code != http.StatusConflict || !strings.Contains(stale.Body.String(), "stale_layout") {
		t.Fatalf("stale widget save = %d %s, want 409 stale_layout", stale.Code, stale.Body.String())
	}
	if got, _ := store.GetPageBlocks(pageID); len(got) != 2 {
		t.Fatalf("widgets after refused save = %d, want 2", len(got))
	}

	again := route(http.MethodGet, nil, nil)
	var now PageBlocksResponse
	_ = json.Unmarshal(again.Body.Bytes(), &now)
	ok := route(http.MethodPut, map[string]any{"widgets": now.Widgets}, map[string]string{layoutRevHeader: again.Header().Get(layoutRevHeader)})
	if ok.Code != http.StatusOK || ok.Header().Get(layoutRevHeader) == "" {
		t.Fatalf("fresh widget save = %d, rev %q", ok.Code, ok.Header().Get(layoutRevHeader))
	}
}

// A whole-list save sent without a revision is reported like a single-row
// write, so the tab that sent it can keep checking its later saves.
func TestUncheckedListSaveAnswersPageRevisions(t *testing.T) {
	h, _, pageID := pageRevFixture(t)
	body, before := readPageList(t, h, pageID)
	var list []map[string]any
	_ = json.Unmarshal(body, &list)
	list[0], list[1] = list[1], list[0]
	raw, _ := json.Marshal(list)
	rec := savePageList(h, pageID, raw, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("save = %d %s", rec.Code, rec.Body.String())
	}
	_, after := readPageList(t, h, pageID)
	id := strconv.Itoa(pageID)
	if rec.Header().Get(pageRevPrevHeader) != id+"="+before || rec.Header().Get(pageRevHeader) != id+"="+after {
		t.Fatalf("headers = %q / %q, want %s=%s / %s=%s", rec.Header().Get(pageRevPrevHeader), rec.Header().Get(pageRevHeader), id, before, id, after)
	}
}
