package app

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// importTestInstall is an install with two pages: the first one, and "Work".
func importTestInstall(t *testing.T) (*Handlers, int, int) {
	t.Helper()
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	h := NewHandlers(NewStore(), nil)
	first := h.store.GetPages()[0].ID
	second := first + 1
	body, _ := json.Marshal(append(h.store.GetPages(), Page{ID: second, Name: "Work"}))
	rec := httptest.NewRecorder()
	h.SavePages(rec, httptest.NewRequest(http.MethodPost, "/api/pages", strings.NewReader(string(body))))
	if rec.Code != http.StatusOK {
		t.Fatalf("save pages: %d %s", rec.Code, rec.Body.String())
	}
	return h, first, second
}

func postImportRows(t *testing.T, h *Handlers, pageID int, rows []map[string]any) map[string]int {
	t.Helper()
	body, _ := json.Marshal(map[string]any{"pageId": pageID, "bookmarks": rows})
	rec := httptest.NewRecorder()
	h.ImportBrowserBookmarks(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/import-browser", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("import: %d %s", rec.Code, rec.Body.String())
	}
	var out map[string]int
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return out
}

func pageHoldsURL(h *Handlers, pageID int, url string) bool {
	for _, b := range h.store.GetBookmarksByPage(pageID) {
		if b.URL == url {
			return true
		}
	}
	return false
}

/*
A CSV the app exported comes back onto the pages it names.

The export writes a Page column; the import used to drop it and put every row
on the page it was sent to, so a spreadsheet round trip of a two-page install
came back as one page.
*/
func TestImportRowsGoOntoThePageTheyName(t *testing.T) {
	h, first, work := importTestInstall(t)
	firstName := h.store.GetPages()[0].Name
	out := postImportRows(t, h, first, []map[string]any{
		{"name": "On work", "url": "https://work.example/", "category": "Tools", "page": "Work"},
		{"name": "Case and space", "url": "https://case.example/", "page": "  wORK "},
		{"name": "By number", "url": "https://number.example/", "page": fmt.Sprint(work)},
		{"name": "On first", "url": "https://first.example/", "page": firstName},
		{"name": "No page", "url": "https://nopage.example/"},
		{"name": "Unknown page", "url": "https://unknown.example/", "page": "Somewhere else"},
	})
	if out["imported"] != 6 {
		t.Fatalf("tally = %v", out)
	}
	for _, url := range []string{"https://work.example/", "https://case.example/", "https://number.example/"} {
		if !pageHoldsURL(h, work, url) {
			t.Errorf("%s is not on Work", url)
		}
	}
	for _, url := range []string{"https://first.example/", "https://nopage.example/", "https://unknown.example/"} {
		if !pageHoldsURL(h, first, url) {
			t.Errorf("%s is not on the page the import was sent to", url)
		}
	}
	// The category lands on the page its row went to.
	found := false
	for _, c := range h.store.GetCategoriesByPage(work) {
		found = found || c.Name == "Tools"
	}
	if !found {
		t.Error("the category Tools was not made on Work")
	}
	// No page is made for a name the install does not have.
	if n := len(h.store.GetPages()); n != 2 {
		t.Errorf("%d pages after the import, want 2", n)
	}
	// A second run of the same file skips every row, on every page.
	again := postImportRows(t, h, first, []map[string]any{
		{"name": "On work", "url": "https://work.example/", "page": "Work"},
		{"name": "No page", "url": "https://nopage.example/"},
	})
	if again["imported"] != 0 || again["skipped"] != 2 {
		t.Errorf("second run = %v", again)
	}
}

type webhookSink struct {
	srv   *httptest.Server
	mu    sync.Mutex
	types []string
	data  []map[string]any
}

func newWebhookSink(t *testing.T) *webhookSink {
	t.Helper()
	s := &webhookSink{}
	s.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var d webhookDelivery
		_ = json.Unmarshal(body, &d)
		s.mu.Lock()
		s.types = append(s.types, d.Type)
		s.data = append(s.data, d.Data)
		s.mu.Unlock()
	}))
	t.Cleanup(s.srv.Close)
	return s
}

func (s *webhookSink) settle() ([]string, []map[string]any) {
	time.Sleep(700 * time.Millisecond)
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.types...), append([]map[string]any(nil), s.data...)
}

/*
An import is one webhook event with its count.

Before, an import sent nothing at all, and a whole-list save of 150 new
bookmarks sent 150 bookmark.added of which the webhooks' 120 a minute let 120
through. An import of 150 now arrives as one bookmark.imported, at a receiver
that takes everything and at one that only asked for bookmark.added; one that
asked for health events hears nothing.
*/
func TestAnImportIsOneWebhookEventWithItsCount(t *testing.T) {
	h, first, work := importTestInstall(t)
	defer webhookAllowLocalForTest(true)()
	webhookOutboundLimiter.reset()
	t.Cleanup(webhookOutboundLimiter.reset)
	all, added, health := newWebhookSink(t), newWebhookSink(t), newWebhookSink(t)
	for id, ep := range map[string]WebhookEndpoint{
		"all":    {URL: all.srv.URL, Enabled: true},
		"added":  {URL: added.srv.URL, Enabled: true, Events: []string{webhookEventBookmarkAdded}},
		"health": {URL: health.srv.URL, Enabled: true, Events: []string{webhookEventHealthDown}},
	} {
		if _, _, err := saveWebhookEndpoint(id, ep); err != nil {
			t.Fatal(err)
		}
	}

	rows := []map[string]any{}
	for i := 0; i < 150; i++ {
		page := ""
		if i%3 == 0 {
			page = "Work"
		}
		rows = append(rows, map[string]any{"name": "r", "url": fmt.Sprintf("https://r%d.example/", i), "page": page})
	}
	rows = append(rows, map[string]any{"name": "bad", "url": "not a url"})
	if out := postImportRows(t, h, first, rows); out["imported"] != 150 {
		t.Fatalf("tally = %v", out)
	}

	for name, sink := range map[string]*webhookSink{"all": all, "added": added} {
		types, data := sink.settle()
		if len(types) != 1 || types[0] != webhookEventBookmarksImported {
			t.Fatalf("%s receiver got %v, want one %s", name, types, webhookEventBookmarksImported)
		}
		d := data[0]
		if d["count"] != float64(150) || d["invalid"] != float64(1) || d["pageId"] != float64(first) {
			t.Fatalf("%s receiver data = %v", name, d)
		}
		pages, _ := d["pageIds"].([]any)
		// In the order the file first names them: row 0 is on Work.
		if len(pages) != 2 || pages[0] != float64(work) || pages[1] != float64(first) {
			t.Fatalf("%s receiver pageIds = %v", name, d["pageIds"])
		}
	}
	if types, _ := health.settle(); len(types) != 0 {
		t.Fatalf("the health-only receiver got %v", types)
	}

	// An import that added nothing says nothing.
	postImportRows(t, h, first, rows[:5])
	if types, _ := all.settle(); len(types) != 1 {
		t.Fatalf("a run that added nothing sent %v", types[1:])
	}
}

// A single add still sends its own bookmark.added, and no import event.
func TestASingleAddKeepsItsOwnWebhookEvent(t *testing.T) {
	h, first, _ := importTestInstall(t)
	defer webhookAllowLocalForTest(true)()
	webhookOutboundLimiter.reset()
	t.Cleanup(webhookOutboundLimiter.reset)
	sink := newWebhookSink(t)
	if _, _, err := saveWebhookEndpoint("all", WebhookEndpoint{URL: sink.srv.URL, Enabled: true}); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"page": first, "bookmark": map[string]any{"name": "One", "url": "https://one.example/"}})
	rec := httptest.NewRecorder()
	h.AddBookmark(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/add", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("add: %d %s", rec.Code, rec.Body.String())
	}
	types, data := sink.settle()
	if len(types) != 1 || types[0] != webhookEventBookmarkAdded || data[0]["url"] != "https://one.example/" {
		t.Fatalf("got %v %v", types, data)
	}
}
