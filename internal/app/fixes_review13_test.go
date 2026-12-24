package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Fixes from the thirteenth code review.

func TestReview13RedirectSuggestionIsForTheRowShown(t *testing.T) {
	h := newTestHandlers(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/b" {
			http.Redirect(w, r, "/b-new", http.StatusMovedPermanently)
			return
		}
		_, _ = w.Write([]byte("ok"))
	}))
	defer srv.Close()
	s := h.store.GetSettings()
	s.AllowLocalBookmarks = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	// The report was read when A was the first row.
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "B", URL: srv.URL + "/b"}, {Name: "A", URL: srv.URL + "/a"}}); err != nil {
		t.Fatal(err)
	}
	ask := func(address string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.AutoHealSuggest(rec, httptest.NewRequest("GET", "/x?pageId=1&index=0&redirectOnly=1&url="+url.QueryEscape(address), nil))
		return rec
	}
	if rec := ask(srv.URL + "/a"); strings.Contains(rec.Body.String(), "/b-new") {
		t.Fatalf("another row's redirect was offered: %s", rec.Body)
	}
	if rec := ask(srv.URL + "/gone"); rec.Code != http.StatusConflict {
		t.Fatalf("a row that is gone answered %d", rec.Code)
	}
}

func TestReview13StarterLinksComeBackUnderACategory(t *testing.T) {
	r := newDiscoveryRig(t)
	if err := r.h.store.ResetAllData(); err != nil {
		t.Fatal(err)
	}
	r.seedApps(discoveredApp{Name: "gitea", URL: "http://127.0.0.1:3000", Kind: "Development"})
	if rec := r.call("POST", "/api/discovery/add", map[string]any{"pageId": 1, "replaceStarter": true,
		"apps": []map[string]string{{"name": "gitea", "category": "Development"}}}); rec.Code != http.StatusOK {
		t.Fatalf("add: %d %s", rec.Code, rec.Body)
	}
	if rec := r.call("POST", "/api/discovery/undo-add", nil); rec.Code != http.StatusOK {
		t.Fatalf("undo: %d %s", rec.Code, rec.Body)
	}
	known := map[string]bool{}
	for _, c := range r.h.store.GetCategoriesByPage(1) {
		known[c.ID] = true
	}
	rows := r.h.store.GetBookmarksByPage(1)
	if len(rows) == 0 {
		t.Fatal("no starter links came back")
	}
	for _, b := range rows {
		if !known[b.Category] {
			t.Errorf("%s is under %q, which is no category", b.Name, b.Category)
		}
	}
}

func TestReview13MergeTakesTheLinksAlong(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SavePage(Page{ID: 2, Name: "two"}); err != nil {
		t.Fatal(err)
	}
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "Movies", URL: "http://media.lan/x"}}); err != nil {
		t.Fatal(err)
	}
	if err := h.store.SaveBookmarksByPage(2, []Bookmark{{Name: "Movies", URL: "http://media.lan/x/"}}); err != nil {
		t.Fatal(err)
	}
	s := h.store.GetSettings()
	s.DockerBookmarkLinks = map[string]string{"jelly": "2::http://media.lan/x/"}
	s.QuickLaunchAdded = []string{"http://media.lan/x/"}
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.MergeDuplicates(rec, httptest.NewRequest("POST", "/x", strings.NewReader(`{"targetPageId":1,"targetIndex":0,"sourcePageIds":[2],"sourceIndices":[0]}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("merge: %d %s", rec.Code, rec.Body)
	}
	s = h.store.GetSettings()
	if got := s.DockerBookmarkLinks["jelly"]; got != "1::http://media.lan/x" {
		t.Errorf("container link is %q", got)
	}
	if len(s.QuickLaunchAdded) != 1 || s.QuickLaunchAdded[0] != "http://media.lan/x" {
		t.Errorf("quick launch is %v", s.QuickLaunchAdded)
	}
}

func TestReview13CulpritIsOfTheMomentItself(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	hs := newGlancesHost("peak")
	now := time.Now()
	slot := now.Add(-3 * 24 * time.Hour).Truncate(15 * time.Minute)
	for at := now.Add(-6 * 24 * time.Hour); at.Before(now); at = at.Add(30 * time.Second) {
		a, b, cpu := 1.0, 1.0, 5.0
		if !at.Before(slot) && at.Before(slot.Add(15*time.Minute)) {
			a, cpu = 60, 95
		}
		if !at.Before(slot.Add(15*time.Minute)) && at.Before(slot.Add(30*time.Minute)) {
			b, cpu = 70, 80
		}
		hs.record(at.UnixMilli(), map[string]float64{"cpu": cpu, "ct:culprit:cpu": a, "ct:next:cpu": b})
	}
	for _, s := range glancesComputeSpikes(hs.snapshot(), now.Add(-6*24*time.Hour).UnixMilli(), now) {
		if s.At >= slot.UnixMilli() && s.At < slot.Add(15*time.Minute).UnixMilli() && s.Culprit != "culprit" {
			t.Errorf("the spike is blamed on %q", s.Culprit)
		}
	}
}

func TestReview13HeldBackNoticeSurvivesARestart(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	hs := newGlancesHost("nas")
	at := time.Now().UnixMilli()
	const key = "down\x00"
	feed := func(h *glancesHost, bad bool, n int) {
		for range n {
			at += 5000
			for _, ev := range h.observe(at, []glancesObservation{{Kind: "down", Bad: bad}}) {
				if !h.notices.allow(ev, time.UnixMilli(at)) && ev.Opened && h.notices.isMuted(key) {
					h.setIncidentQuiet(key, true)
				}
			}
		}
	}
	feed(hs, true, 3)
	feed(hs, false, 4)
	feed(hs, true, 3)
	if !hs.notices.isMuted(key) {
		t.Fatal("the second opening was not held back")
	}
	again := newGlancesHost("nas")
	again.loadIncidents()
	again.notices.Lock()
	_, carried := again.notices.carried[key]
	again.notices.Unlock()
	if carried {
		t.Error("the opening nobody was told of counts as announced")
	}
}

func TestReview13CopyKeepsItsDate(t *testing.T) {
	newTestHandlers(t)
	if err := os.MkdirAll(localArchiveDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	taken := time.Date(2025, 11, 19, 8, 30, 15, 0, time.UTC)
	// Written again by a restore: the file's own time is now.
	if err := os.WriteFile(filepath.Join(localArchiveDir(), localArchiveName("https://example.com/a", taken)), []byte("<html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	got := listLocalArchives("")
	if len(got) != 1 || got[0].At != taken.UnixMilli() {
		t.Fatalf("listed as %+v, want %d", got, taken.UnixMilli())
	}
}

func TestReview13LocalAddressGoesToTheTrash(t *testing.T) {
	h := newTestHandlers(t)
	set := func(on bool) {
		s := h.store.GetSettings()
		s.AllowLocalBookmarks = on
		if err := h.store.SaveSettings(s); err != nil {
			t.Fatal(err)
		}
	}
	set(false)
	add := func(address string) int {
		body, _ := json.Marshal(map[string]any{"items": []map[string]any{
			{"pageId": 1, "index": 0, "bookmark": map[string]any{"name": "nas", "url": address}},
			{"pageId": 1, "index": 1, "bookmark": map[string]any{"name": "ok", "url": "https://example.org"}},
		}})
		rec := httptest.NewRecorder()
		h.AddTrashItems(rec, httptest.NewRequest("POST", "/api/trash", strings.NewReader(string(body))))
		return rec.Code
	}
	if code := add("javascript:alert(1)"); code != http.StatusBadRequest {
		t.Fatalf("a script address answered %d", code)
	}
	if code := add("http://192.168.1.5"); code != http.StatusOK {
		t.Fatalf("answered %d", code)
	}
	id := ""
	for _, item := range h.store.GetTrashItems() {
		if item.Bookmark.Name == "nas" {
			id = item.ID
		}
	}
	restore := func() int {
		rec := httptest.NewRecorder()
		h.RestoreTrashItem(rec, httptest.NewRequest("POST", "/api/trash/restore", strings.NewReader(`{"id":"`+id+`"}`)))
		return rec.Code
	}
	if code := restore(); code != http.StatusBadRequest {
		t.Fatalf("restored with local bookmarks off: %d", code)
	}
	set(true)
	if code := restore(); code != http.StatusOK {
		t.Fatalf("the refused restore lost it: %d", code)
	}
}

func TestReview13DailyBackupIsDaily(t *testing.T) {
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.AutoBackupEnabled, s.AutoBackupIntervalDays = true, 1
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	if err := h.writeAutoBackup(); err != nil {
		t.Fatal(err)
	}
	names, _ := listAutoBackupFiles()
	stamp := func(at time.Time) {
		if err := os.Chtimes(filepath.Join(autoBackupDir(), names[0]), at, at); err != nil {
			t.Fatal(err)
		}
	}
	stamp(time.Now().Add(-24*time.Hour + 2*time.Second))
	if !h.autoBackupDue() {
		t.Error("not due at the check a day later")
	}
	stamp(time.Now().Add(-18 * time.Hour))
	if h.autoBackupDue() {
		t.Error("due after 18 hours")
	}
	stamp(time.Now().AddDate(1, 0, 0))
	if !h.autoBackupDue() {
		t.Error("a backup from next year holds off every other")
	}
}

func TestReview13HalfWrittenBackupsElsewhereAreSwept(t *testing.T) {
	dir := t.TempDir()
	old := time.Now().Add(-48 * time.Hour)
	below := filepath.Join(dir, "mine")
	if err := os.Mkdir(below, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{filepath.Join(dir, ".tmp-123"), filepath.Join(below, ".tmp-456")} {
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, old, old); err != nil {
			t.Fatal(err)
		}
	}
	if n := removeStaleTempFilesIn(dir, time.Now()); n != 1 {
		t.Fatalf("removed %d", n)
	}
	if _, err := os.Stat(filepath.Join(below, ".tmp-456")); err != nil {
		t.Error("a file in the reader's own folder went too")
	}
}
