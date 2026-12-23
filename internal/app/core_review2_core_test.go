package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPreviewRefreshKeepsWhatFailedToFetch(t *testing.T) {
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.AllowLocalBookmarks = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(503) }))
	defer srv.Close()
	seed := []Bookmark{{Name: "a", URL: srv.URL + "/a", PreviewTitle: "Good", PreviewDesc: "Desc"}}
	if err := h.store.SaveBookmarksByPage(1, seed); err != nil {
		t.Fatal(err)
	}
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	for _, ctx := range []context.Context{context.Background(), cancelled} {
		req := httptest.NewRequest(http.MethodPost, "/api/previews/refresh", nil).WithContext(ctx)
		h.RefreshAllBookmarkPreviews(httptest.NewRecorder(), req)
		got := h.store.GetBookmarksByPage(1)[0]
		if got.PreviewTitle != "Good" || got.PreviewDesc != "Desc" {
			t.Fatalf("preview erased: %q %q", got.PreviewTitle, got.PreviewDesc)
		}
		if _, ok := h.storedPreview(canonicalBookmarkURLKey(seed[0].URL)); ok {
			t.Fatal("failed preview was cached")
		}
	}
}

func damage(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	broken := string(raw[:len(raw)-4])
	if err := os.WriteFile(path, []byte(broken), 0600); err != nil {
		t.Fatal(err)
	}
	return broken
}

func unchanged(t *testing.T, path, want string) {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil || string(raw) != want {
		t.Fatalf("%s was written over: %v %s", filepath.Base(path), err, raw)
	}
}

func TestDamagedFilesAreNotSavedOver(t *testing.T) {
	h := newTestHandlers(t)
	if _, err := SaveSource("gh", SourceState{Kind: "github-stars", Token: "tok1"}); err != nil {
		t.Fatal(err)
	}
	sources := damage(t, sourceStateFilePath())
	if _, err := SaveSource("rd", SourceState{Kind: "raindrop", Token: "tok2"}); err == nil {
		t.Fatal("save over a damaged sources.json succeeded")
	}
	RecordSourceRun("gh", "c", "r", nil)
	RecordSourceSeen("gh", []string{"k"})
	if ClearSourceToken("gh") == nil || DeleteSource("gh") == nil {
		t.Fatal("clear/delete on a damaged file reported success")
	}
	unchanged(t, sourceStateFilePath(), sources)

	colors := h.store.GetColors()
	colors.Custom = map[string]ThemeColors{"mine": {Name: "Mine"}}
	if err := h.store.SaveColors(colors); err != nil {
		t.Fatal(err)
	}
	colorsFile := h.store.(*FileStore).colorsFile
	brokenColors := damage(t, colorsFile)
	w := httptest.NewRecorder()
	(&Handlers{store: NewStore()}).ResetColors(w, httptest.NewRequest("POST", "/", nil))
	if w.Code == http.StatusOK {
		t.Fatal("reset over a damaged colors.json succeeded")
	}
	unchanged(t, colorsFile, brokenColors)

	if err := h.store.SavePageOrder([]int{1}); err != nil {
		t.Fatal(err)
	}
	pages := filepath.Join(ResolveDataDir(), "pages.json")
	h2 := &Handlers{store: NewStore()}
	brokenPages := damage(t, pages)
	if _, err := h2.writePageTemplate(h2.planPageTemplate(PageTemplate{Name: "New"}, nil)); err == nil {
		t.Fatal("template import over a damaged pages.json succeeded")
	}
	unchanged(t, pages, brokenPages)
}

func TestMergeDatesAndErrors(t *testing.T) {
	now := time.Now().UnixMilli()
	day := int64(86400000)
	merge := func(k, s Bookmark) Bookmark {
		mergeBookmarkMetadata(&k, []Bookmark{s})
		return k
	}
	if got := merge(Bookmark{}, Bookmark{Pinned: true, PinnedUntil: now - day}); got.Pinned {
		t.Error("an ended pin came across")
	}
	if got := merge(Bookmark{}, Bookmark{Pinned: true, PinnedUntil: now + day}); !got.Pinned || got.PinnedUntil != now+day {
		t.Errorf("temporary pin: %v %d", got.Pinned, got.PinnedUntil)
	}
	if got := merge(Bookmark{Pinned: true, PinnedUntil: now + day}, Bookmark{Pinned: true}); got.PinnedUntil != 0 {
		t.Error("a permanent pin must win")
	}
	if got := merge(Bookmark{}, Bookmark{RemindAt: now + day, RemindSentAt: 5}); got.RemindAt != now+day || got.RemindSentAt != 5 {
		t.Error("reminder lost")
	}
	if got := merge(Bookmark{LastChecked: now}, Bookmark{LastChecked: now - day, LastError: "HTTP 500"}); got.LastError != "" {
		t.Error("an older error was copied")
	}
	if got := merge(Bookmark{LastChecked: now - day}, Bookmark{LastChecked: now, LastError: "HTTP 500"}); got.LastError != "HTTP 500" || got.BrokenSince == 0 {
		t.Error("the newest error was not taken")
	}
}

func TestMergeDuplicatesLeavesAnotherPagesCategory(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SavePage(Page{ID: 2, Name: "two"}); err != nil {
		t.Fatal(err)
	}
	h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "k", URL: "https://x.example/"}})
	h.store.SaveBookmarksByPage(2, []Bookmark{{Name: "s", URL: "https://x.example", Category: "cat-9"}})
	w := httptest.NewRecorder()
	h.MergeDuplicates(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"targetPageId":1,"targetIndex":0,"sourcePageIds":[2],"sourceIndices":[0]}`)))
	if w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	if got := h.store.GetBookmarksByPage(1)[0].Category; got != "" {
		t.Errorf("category = %q", got)
	}
}

func TestSharedTextAroundTheURL(t *testing.T) {
	for in, want := range map[string]string{
		"https://a.example/post Check this out":      "https://a.example/post",
		"Mercury https://a.example/Mercury_(planet)": "https://a.example/Mercury_(planet)",
		"(see https://a.example/post).":              "https://a.example/post",
	} {
		if got := firstHTTPURL(in); got != want {
			t.Errorf("%q -> %q", in, got)
		}
	}
	u := "https://a.example/post"
	if got := titleFromShare("", u+" Check this out", u); got != "Check this out" {
		t.Errorf("title = %q", got)
	}
}

func TestReimportMakesNoEmptyCategoryAndKeepsRowsWithoutURL(t *testing.T) {
	h := newTestHandlers(t)
	h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "a", URL: "https://a.example"}})
	h.store.SaveCategoriesByPage(1, []Category{})
	rows := []ImportedRow{{Name: "a", URL: "https://a.example", Category: "Old"}, {Name: "n1"}, {Name: "n2"}}
	if p := h.previewImport(1, rows); p.New != 2 || p.Duplicates != 1 {
		t.Errorf("preview = %+v", p)
	}
	in, skipped, ok := h.importRowsOnPage(httptest.NewRecorder(), 1, rows, map[string]bool{})
	if !ok || in != 2 || skipped != 1 {
		t.Errorf("imported %d skipped %d", in, skipped)
	}
	if got := h.store.GetCategoriesByPage(1); len(got) != 0 {
		t.Errorf("categories = %+v", got)
	}
}

func TestTitlesAreUnescaped(t *testing.T) {
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.AllowLocalBookmarks = true
	h.store.SaveSettings(s)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte("<title>Tom &amp; Jerry&#39;s</title>"))
	}))
	defer srv.Close()
	if got := h.fetchPageTitleSafeCtx(context.Background(), srv.URL); got != "Tom & Jerry's" {
		t.Errorf("title = %q", got)
	}
	row := mastodonStatusToRow(mastodonStatus{URL: "https://m.example/1", Content: "<p>It&#39;s Q&amp;A</p>"}, "")
	if row.Name != "It's Q&A" {
		t.Errorf("name = %q", row.Name)
	}
}

func TestTemplateHostKeysDoNotCollide(t *testing.T) {
	long := strings.Repeat("n", 40)
	hosts := detectTemplateHosts([]Bookmark{
		{Name: "NAS", URL: "http://192.168.1.5"}, {Name: "NAS", URL: "https://192.168.1.5:5001"}, {Name: "NAS 2", URL: "http://192.168.1.6"},
		{Name: long, URL: "http://192.168.1.7"}, {Name: long, URL: "http://192.168.1.8"},
	}, nil)
	seen := map[string]bool{}
	for _, host := range hosts {
		if seen[host.Key] || !templateVariableRE.MatchString(host.Key) {
			t.Errorf("bad key %q", host.Key)
		}
		seen[host.Key] = true
	}
}

func TestResetAllDataAppliesRuntimeSettings(t *testing.T) {
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.ServerLogEnabled = true
	h.store.SaveSettings(s)
	applyRuntimeSettings(s)
	defer serverLog.SetPaused(false)
	h.ResetAllData(httptest.NewRecorder(), httptest.NewRequest("POST", "/", strings.NewReader(`{"confirm":true}`)))
	if serverLog.Paused() == h.store.GetSettings().ServerLogEnabled {
		t.Error("server log does not follow the reset setting")
	}
}
