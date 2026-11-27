package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
)

// A page save replaces the whole list with what the browser holds. A tab that
// loaded the page before a phone, the extension or a script added a bookmark
// wrote its older list back, and the new bookmark was gone without a trace:
// not on the page, not in the trash. The same went for a category.
//
// A save may now name the revision of the page it was made from
// (X-NextDash-Page-Rev). When the page has moved on, the save is refused.

func pageRevFixture(t *testing.T) (*Handlers, Store, int) {
	t.Helper()
	tmp := t.TempDir()
	t.Chdir(tmp)
	t.Setenv("NEXTDASH_DATA_DIR", tmp)
	store := NewStore()
	h := NewHandlers(store, embeddedFiles)
	pages := store.GetPages()
	if len(pages) == 0 {
		t.Fatal("expected at least one page from a fresh store")
	}
	pageID := pages[0].ID
	if err := store.SaveCategoriesByPage(pageID, []Category{{ID: "work", Name: "Work"}}); err != nil {
		t.Fatalf("seed categories: %v", err)
	}
	if err := store.SaveBookmarksByPage(pageID, []Bookmark{
		{Name: "One", URL: "https://one.example/", Category: "work"},
		{Name: "Two", URL: "https://two.example/", Category: "work"},
	}); err != nil {
		t.Fatalf("seed bookmarks: %v", err)
	}
	return h, store, pageID
}

func readPageList(t *testing.T, h *Handlers, pageID int) ([]byte, string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/bookmarks?page="+strconv.Itoa(pageID), nil)
	rec := httptest.NewRecorder()
	h.GetBookmarks(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("read status = %d, body = %s", rec.Code, rec.Body.String())
	}
	return rec.Body.Bytes(), rec.Header().Get(pageRevHeader)
}

func savePageList(h *Handlers, pageID int, body []byte, rev string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/bookmarks?page="+strconv.Itoa(pageID), bytes.NewReader(body))
	if rev != "" {
		req.Header.Set(pageRevHeader, rev)
	}
	rec := httptest.NewRecorder()
	h.SaveBookmarks(rec, req)
	return rec
}

func hasURL(list []Bookmark, url string) bool {
	for _, bm := range list {
		if bm.URL == url {
			return true
		}
	}
	return false
}

func TestStaleBookmarkSaveIsRefusedAndKeepsWhatWasAddedElsewhere(t *testing.T) {
	h, store, pageID := pageRevFixture(t)

	oldList, oldRev := readPageList(t, h, pageID)
	if oldRev == "" {
		t.Fatal("reading a page must answer with its revision")
	}

	// Somewhere else: the extension, a phone, a script.
	if err := store.AddBookmarkToPage(pageID, Bookmark{Name: "From the phone", URL: "https://phone.example/", Category: "work"}); err != nil {
		t.Fatalf("add elsewhere: %v", err)
	}

	rec := savePageList(h, pageID, oldList, oldRev)
	if rec.Code != http.StatusConflict {
		t.Fatalf("stale save status = %d, want 409, body = %s", rec.Code, rec.Body.String())
	}
	var refusal map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &refusal); err != nil || refusal["error"] != "stale_page" {
		t.Fatalf("stale save body = %s, want error stale_page", rec.Body.String())
	}
	if !hasURL(store.GetBookmarksByPage(pageID), "https://phone.example/") {
		t.Fatal("the bookmark added elsewhere is gone after a refused save")
	}
}

func TestBookmarkSaveWithCurrentRevisionGoesThroughAndAnswersTheNewOne(t *testing.T) {
	h, store, pageID := pageRevFixture(t)

	body, rev := readPageList(t, h, pageID)
	var list []Bookmark
	if err := json.Unmarshal(body, &list); err != nil {
		t.Fatal(err)
	}
	list[0].Name = "One, renamed"
	next, _ := json.Marshal(list)

	rec := savePageList(h, pageID, next, rev)
	if rec.Code != http.StatusOK {
		t.Fatalf("save status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var answer map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	newRev, _ := answer["rev"].(string)
	if newRev == "" || newRev == rev {
		t.Fatalf("answered rev = %q (was %q), want a new one", newRev, rev)
	}
	if got := store.PageRev(pageID); got != newRev {
		t.Fatalf("stored rev = %q, answered %q", got, newRev)
	}
	// And the next save from the same tab, made from that answer, goes through.
	if rec := savePageList(h, pageID, next, newRev); rec.Code != http.StatusOK {
		t.Fatalf("second save status = %d, body = %s", rec.Code, rec.Body.String())
	}
}

// Clients that do not send a revision (scripts, the extension, older tabs)
// keep the behaviour they had.
func TestBookmarkSaveWithoutRevisionIsNotChecked(t *testing.T) {
	h, store, pageID := pageRevFixture(t)
	oldList, _ := readPageList(t, h, pageID)
	if err := store.AddBookmarkToPage(pageID, Bookmark{Name: "From the phone", URL: "https://phone.example/", Category: "work"}); err != nil {
		t.Fatal(err)
	}
	if rec := savePageList(h, pageID, oldList, ""); rec.Code != http.StatusOK {
		t.Fatalf("save without a revision = %d, want 200, body = %s", rec.Code, rec.Body.String())
	}
}

// Opening a bookmark and a check result are written into the page file, and
// neither is a change to the page: a tab must not be told it is out of date
// because somebody clicked a link.
func TestPageRevisionIgnoresOpensAndCheckResults(t *testing.T) {
	h, store, pageID := pageRevFixture(t)
	_, rev := readPageList(t, h, pageID)

	if err := store.TrackBookmarkOpen(pageID, 0); err != nil {
		t.Fatal(err)
	}
	if err := store.MutateBookmarkAt(pageID, 1, func(bm *Bookmark) error {
		bm.LastChecked = 1234
		bm.LastError = "timeout"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if got := store.PageRev(pageID); got != rev {
		t.Fatalf("rev moved from %q to %q on an open and a check result", rev, got)
	}
}

func readCategoryList(t *testing.T, h *Handlers, pageID int) ([]byte, string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/categories?page="+strconv.Itoa(pageID), nil)
	rec := httptest.NewRecorder()
	h.GetCategories(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("read status = %d, body = %s", rec.Code, rec.Body.String())
	}
	return rec.Body.Bytes(), rec.Header().Get(pageRevHeader)
}

func saveCategoryList(h *Handlers, pageID int, body []byte, rev string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/categories?page="+strconv.Itoa(pageID), bytes.NewReader(body))
	if rev != "" {
		req.Header.Set(pageRevHeader, rev)
	}
	rec := httptest.NewRecorder()
	h.SaveCategories(rec, req)
	return rec
}

func TestStaleCategorySaveIsRefusedAndKeepsTheCategoryMadeElsewhere(t *testing.T) {
	h, store, pageID := pageRevFixture(t)

	oldList, oldRev := readCategoryList(t, h, pageID)
	if oldRev == "" {
		t.Fatal("reading a page's categories must answer with its revision")
	}
	if _, bmRev := readPageList(t, h, pageID); bmRev != oldRev {
		t.Fatalf("bookmarks and categories of one page answered different revisions: %q and %q", bmRev, oldRev)
	}

	if err := store.SaveCategoriesByPage(pageID, []Category{{ID: "work", Name: "Work"}, {ID: "phone", Name: "From the phone"}}); err != nil {
		t.Fatal(err)
	}

	rec := saveCategoryList(h, pageID, oldList, oldRev)
	if rec.Code != http.StatusConflict {
		t.Fatalf("stale save status = %d, want 409, body = %s", rec.Code, rec.Body.String())
	}
	found := false
	for _, cat := range store.GetCategoriesByPage(pageID) {
		found = found || cat.ID == "phone"
	}
	if !found {
		t.Fatal("the category made elsewhere is gone after a refused save")
	}
}

func TestCategorySaveWithCurrentRevisionAnswersTheNewOne(t *testing.T) {
	h, store, pageID := pageRevFixture(t)
	_, rev := readCategoryList(t, h, pageID)

	rec := saveCategoryList(h, pageID, []byte(`[{"id":"work","name":"Work"},{"id":"play","name":"Play"}]`), rev)
	if rec.Code != http.StatusOK {
		t.Fatalf("save status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var answer map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	newRev, _ := answer["rev"].(string)
	if newRev == "" || newRev == rev || newRev != store.PageRev(pageID) {
		t.Fatalf("answered rev = %q (was %q, stored %q)", newRev, rev, store.PageRev(pageID))
	}
	// A bookmark save made from the list the tab already holds needs that
	// answer: the page's revision covers both.
	body, _ := readPageList(t, h, pageID)
	if rec := savePageList(h, pageID, body, newRev); rec.Code != http.StatusOK {
		t.Fatalf("bookmark save after a category save = %d, body = %s", rec.Code, rec.Body.String())
	}
}
