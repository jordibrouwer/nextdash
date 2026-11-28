package app

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

var undoKeyInPage = regexp.MustCompile(`name="undo" value="([0-9a-f]+)"`)

func captureAndKey(t *testing.T, h *Handlers, query string) (string, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.AddCapture(rec, httptest.NewRequest(http.MethodGet, "/add?"+query, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("/add?%s = %d", query, rec.Code)
	}
	body := rec.Body.String()
	m := undoKeyInPage.FindStringSubmatch(body)
	if m == nil {
		t.Fatalf("no Never mind form on the page: %s", body)
	}
	return body, m[1]
}

func postUndo(h *Handlers, key string, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/add/undo", strings.NewReader(url.Values{"undo": {key}}.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.AddCaptureUndo(rec, req)
	return rec
}

func inboxHas(h *Handlers, rawURL string) bool {
	for _, item := range h.store.GetInboxItems() {
		if item.URL == rawURL {
			return true
		}
	}
	return false
}

// The page after a save links back to the address and offers "Never mind",
// a POST form; the key in it removes that one item, once.
func TestAddCaptureNeverMindRemovesOnlyThatSave(t *testing.T) {
	h, _ := healthTestStore(t, `{"id":1,"name":"Page 1","bookmarks":[]}`)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "")
	captureUndos.reset()

	captureAndKey(t, h, "url=https://example.com/keep&title=Keep")
	body, key := captureAndKey(t, h, "url=https://example.com/oops&title=Oops")
	if !strings.Contains(body, `<a href="https://example.com/oops" rel="noopener noreferrer">`) {
		t.Errorf("no link back to the saved address: %s", body)
	}
	if !strings.Contains(body, `<form method="post" action="/add/undo">`) || !strings.Contains(body, "Never mind") {
		t.Errorf("no Never mind form: %s", body)
	}
	if strings.Contains(body, "undo="+key) {
		t.Error("the key must not be in a URL")
	}

	rec := postUndo(h, key, map[string]string{"Sec-Fetch-Site": "same-origin"})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Oops") {
		t.Fatalf("undo = %d %s", rec.Code, rec.Body.String())
	}
	if inboxHas(h, "https://example.com/oops") {
		t.Error("the undone link is still in the inbox")
	}
	if !inboxHas(h, "https://example.com/keep") {
		t.Error("undo took the other link with it")
	}

	// Once only.
	if again := postUndo(h, key, nil); again.Code != http.StatusGone {
		t.Errorf("a second press = %d, want 410", again.Code)
	}
	// A key nobody was given does nothing.
	if guess := postUndo(h, strings.Repeat("a", 48), nil); guess.Code != http.StatusGone || !inboxHas(h, "https://example.com/keep") {
		t.Errorf("an unknown key = %d", guess.Code)
	}
}

func TestAddCaptureNeverMindRunsOut(t *testing.T) {
	h, _ := healthTestStore(t, `{"id":1,"name":"Page 1","bookmarks":[]}`)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "")
	captureUndos.reset()
	clock := time.Now()
	captureUndos.now = func() time.Time { return clock }
	t.Cleanup(func() { captureUndos.now = time.Now; captureUndos.reset() })

	_, key := captureAndKey(t, h, "url=https://example.com/late")
	clock = clock.Add(captureUndoTTL + time.Second)
	if rec := postUndo(h, key, nil); rec.Code != http.StatusGone {
		t.Fatalf("undo after the time = %d, want 410", rec.Code)
	}
	if !inboxHas(h, "https://example.com/late") {
		t.Error("a late undo removed the link")
	}
}

// A post another site makes is refused, and a GET is never a delete.
func TestAddCaptureNeverMindRefusesCrossSite(t *testing.T) {
	h, _ := healthTestStore(t, `{"id":1,"name":"Page 1","bookmarks":[]}`)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "")
	captureUndos.reset()
	_, key := captureAndKey(t, h, "url=https://example.com/csrf")
	if rec := postUndo(h, key, map[string]string{"Sec-Fetch-Site": "cross-site"}); rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site post = %d, want 403", rec.Code)
	}
	if !inboxHas(h, "https://example.com/csrf") {
		t.Fatal("a cross-site post removed the link")
	}
	// The refusal did not spend the key: the page's own button still works.
	if rec := postUndo(h, key, map[string]string{"Sec-Fetch-Site": "same-origin"}); rec.Code != http.StatusOK {
		t.Fatalf("own post after a refused one = %d", rec.Code)
	}

	// The key counts only in the form body: one in a link does nothing.
	_, key = captureAndKey(t, h, "url=https://example.com/linked")
	inURL := httptest.NewRecorder()
	h.AddCaptureUndo(inURL, httptest.NewRequest(http.MethodPost, "/add/undo?undo="+key, nil))
	if inURL.Code != http.StatusGone || !inboxHas(h, "https://example.com/linked") {
		t.Fatalf("a key in the URL = %d", inURL.Code)
	}
}

// Saved to a page (write token and setting): the undo removes that bookmark,
// and leaves it alone once it was changed.
func TestAddCaptureNeverMindOnAPage(t *testing.T) {
	t.Setenv("NEXTDASH_WRITE_TOKEN", "write-secret")
	h, dir := healthRecheckTestHandlers(t, `{}`)
	if err := os.WriteFile(filepath.Join(dir, "pages.json"), []byte(`{"order":[1]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "bookmarks-1.json"), []byte(`{"page":{"id":1,"name":"Work"},"categories":[],"bookmarks":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(h.store.(*FileStore).settingsFile, []byte(`{"captureToPage":true}`), 0o644); err != nil {
		t.Fatal(err)
	}
	h.store.(*FileStore).readCache = storeReadCache{}
	captureUndos.reset()

	body, key := captureAndKey(t, h, "url=https://example.com/onpage&title=On+page&page=work&token=write-secret")
	if !strings.Contains(body, "Saved as a bookmark") {
		t.Fatalf("not saved to the page: %s", body)
	}
	if rec := postUndo(h, key, nil); rec.Code != http.StatusOK {
		t.Fatalf("undo = %d %s", rec.Code, rec.Body.String())
	}
	if n := len(h.store.GetBookmarksByPage(1)); n != 0 {
		t.Fatalf("%d bookmarks left on the page, want 0", n)
	}

	// Changed since: a new bookmark at the same address is not the one saved.
	_, key = captureAndKey(t, h, "url=https://example.com/again&page=work&token=write-secret")
	bms := h.store.GetBookmarksByPage(1)
	if len(bms) != 1 {
		t.Fatalf("bookmarks = %d", len(bms))
	}
	if err := h.store.DeleteBookmarkFromPage(1, bms[0]); err != nil {
		t.Fatal(err)
	}
	if err := h.store.AddBookmarkToPage(1, Bookmark{Name: "Mine", URL: "https://example.com/again", CreatedAt: 1}); err != nil {
		t.Fatal(err)
	}
	if rec := postUndo(h, key, nil); rec.Code != http.StatusConflict {
		t.Fatalf("undo of a changed bookmark = %d, want 409", rec.Code)
	}
	if n := len(h.store.GetBookmarksByPage(1)); n != 1 {
		t.Fatal("undo removed a bookmark it did not save")
	}
}

// Nothing saved, nothing to take back.
func TestAddCaptureDuplicateHasNoNeverMind(t *testing.T) {
	h, _ := healthTestStore(t, `{"id":1,"name":"Page 1","bookmarks":[]}`)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "")
	captureAndKey(t, h, "url=https://example.com/twice")
	rec := httptest.NewRecorder()
	h.AddCapture(rec, httptest.NewRequest(http.MethodGet, "/add?url=https://example.com/twice", nil))
	if strings.Contains(rec.Body.String(), "/add/undo") {
		t.Fatalf("a duplicate offered Never mind: %s", rec.Body.String())
	}
}
