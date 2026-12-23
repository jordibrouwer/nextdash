package app

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const guardDamaged = `{"half": [1, 2`

func guardWrite(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

func guardUnchanged(t *testing.T, path, want string) {
	t.Helper()
	got, err := os.ReadFile(path)
	if err != nil || string(got) != want {
		t.Errorf("%s was written over: %q (%v)", filepath.Base(path), got, err)
	}
}

// A hosts or secrets file that cannot be parsed is never saved over: read as
// empty, one token save threw every host's certificate away.
func TestDockerStoresAreNotSavedOverWhenDamaged(t *testing.T) {
	hostsTestDir(t)
	host, err := addDockerHost(DockerHost{Name: "nas", Kind: "tcp", Address: "10.0.0.5:2375"}, dockerHostSecretUpdate{})
	if err != nil {
		t.Fatal(err)
	}
	good, err := os.ReadFile(dockerHostsFilePath())
	if err != nil {
		t.Fatal(err)
	}

	guardWrite(t, dockerSecretsFilePath(), guardDamaged)
	if err := saveDockerGitHubToken("tok"); err == nil {
		t.Error("a token was saved over damaged secrets")
	}
	if _, err := updateDockerHost(host.ID, DockerHost{Name: "nas2", Kind: "tcp", Address: "10.0.0.5:2375"}, dockerHostSecretUpdate{}); err == nil {
		t.Error("a host was updated over damaged secrets")
	}
	if err := removeDockerHost(host.ID); err == nil {
		t.Error("a host was removed with damaged secrets")
	}
	guardUnchanged(t, dockerSecretsFilePath(), guardDamaged)
	guardUnchanged(t, dockerHostsFilePath(), string(good))

	secrets := `{"hosts":{"d_0123456789ab":{"ca":"x"}}}`
	guardWrite(t, dockerSecretsFilePath(), secrets)
	guardWrite(t, dockerHostsFilePath(), guardDamaged)
	pruneDockerHostSecrets()
	guardUnchanged(t, dockerSecretsFilePath(), secrets)
	if _, err := addDockerHost(DockerHost{Name: "new", Kind: "tcp", Address: "10.0.0.6:2375"}, dockerHostSecretUpdate{}); err == nil {
		t.Error("a host was added over a damaged list")
	}
	guardUnchanged(t, dockerHostsFilePath(), guardDamaged)
}

func TestGlancesConfigIsNotSavedOverWhenDamaged(t *testing.T) {
	newTestHandlers(t)
	guardWrite(t, glancesConfigPath(), guardDamaged)
	glancesStore.Lock()
	_, err := readGlancesFileForWriteLocked()
	glancesStore.Unlock()
	if err == nil {
		t.Fatal("a damaged glances.json was read as the defaults before a save")
	}
}

// The holds and skips in docker-updates.json are the reader's.
func TestDockerUpdateChoicesAreNotSavedOverWhenDamaged(t *testing.T) {
	h := newTestHandlers(t)
	guardWrite(t, dockerUpdatesFilePath(), guardDamaged)
	h.markDockerImageCurrent("a:1")
	h.markDockerImageRolledBack("a:1", "sha256:a", "sha256:b")
	guardUnchanged(t, dockerUpdatesFilePath(), guardDamaged)
}

// State the server keeps for itself starts again beside the damaged file.
func TestDamagedStateFilesAreSetAside(t *testing.T) {
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	for name, c := range map[string]struct {
		path string
		save func()
	}{
		"streaks": {streaksFilePath(), func() { h.streaksTick(time.Now()) }},
		"held": {notifyHeldFilePath(), func() {
			h.holdNotices(noticeSourceMonitor, []monitorNotification{{Event: "down", Name: "x"}}, s, time.Now())
		}},
		"open": {notifyOpenFilePath(), func() {
			h.trackOpenAlerts(noticeSourceMonitor, []monitorNotification{{Event: "down", Name: "x", At: 1}})
		}},
		"discovery": {discoveryStatePath(), func() { _ = h.withDiscoveryState(func(*discoveryState) {}) }},
		"feeds":     {feedStatsFilePath(), func() { _, _ = readFeedStatsForWrite() }},
	} {
		t.Run(name, func(t *testing.T) {
			guardWrite(t, c.path, guardDamaged)
			c.save()
			guardUnchanged(t, c.path+".broken", guardDamaged)
		})
	}
}

func TestDiscoveryIsNotSavedWhenUnread(t *testing.T) {
	h := newTestHandlers(t)
	guardWrite(t, discoveryStatePath(), `{"firstRunDone":true}`)
	unreadable(t, discoveryStatePath())
	if err := h.withDiscoveryState(func(*discoveryState) {}); err == nil {
		t.Fatal("an unread state was saved")
	}
	readable(t, discoveryStatePath())
	guardUnchanged(t, discoveryStatePath(), `{"firstRunDone":true}`)
}

// Restoring a page brings a deleted bookmark back with what the server knew
// about it, from the trash entry the restore removes.
func TestPageRestoreCarriesTheTrashEntry(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	remind := time.Now().Add(24 * time.Hour).UnixMilli()
	until := time.Now().Add(48 * time.Hour).UnixMilli()
	b := hbm("B", "https://b.example", "work")
	b.OpenCount, b.LastOpened, b.RemindAt = 42, 1000, remind
	b.Pinned, b.PinnedUntil, b.Featured = true, until, true
	b.Checks = []NetCheck{{ID: "c1", Type: "tcp", Enabled: true, Port: 443}}
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"), b)
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work")}); err != nil {
		t.Fatal(err)
	}
	if err := fs.AddTrashedBookmarks([]TrashedBookmark{{ID: "t1", PageID: hp, Bookmark: b, DeletedAt: time.Now().UnixMilli()}}); err != nil {
		t.Fatal(err)
	}
	checks := map[string][]NetCheck{"t1": {{ID: "fresh", Type: "tcp"}}}
	if _, err := fs.RestorePageHistory(hp, historyEntries(fs, hp)[0].ID, false, "", checks); err != nil {
		t.Fatal(err)
	}
	got := fs.GetBookmarksByPage(hp)
	if len(got) != 2 {
		t.Fatalf("%d bookmarks", len(got))
	}
	back := got[1]
	if back.OpenCount != 42 || back.RemindAt != remind || back.PinnedUntil != until || !back.Featured {
		t.Errorf("came back bare: %+v", back)
	}
	if len(back.Checks) != 1 || back.Checks[0].ID != "fresh" {
		t.Errorf("checks = %+v, want the normalised ones", back.Checks)
	}
	if n := len(fs.GetTrashItems()); n != 0 {
		t.Errorf("%d trash entries left", n)
	}
}

// A restore puts the card and the end of a pin back as they were, not as they
// are now; a snapshot from before they were kept leaves them alone.
func TestPageRestoreOfCardAndPinEnd(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	a, b := hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work")
	a.Featured = true
	seedHistoryPage(t, fs, a, b)
	a.Featured, b.Featured = false, true
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{a, b}); err != nil {
		t.Fatal(err)
	}
	page, err := fs.readPageWithBookmarksLocked(hp)
	if err != nil {
		t.Fatal(err)
	}
	old := pageHistorySnapshot{Categories: historyCats(), Bookmarks: []Bookmark{hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work")}}
	fs.mutex.Lock()
	err = fs.restorePageStateLocked(hp, page, old, nil, nil)
	fs.mutex.Unlock()
	if got := featuredURLs(fs.GetBookmarksByPage(hp)); err != nil || len(got) != 1 || got[0] != b.URL {
		t.Fatalf("an old snapshot moved the card: %v (%v)", got, err)
	}
	entries := historyEntries(fs, hp)
	if len(entries) == 0 {
		t.Fatal("moving the card filed no entry")
	}
	if _, err := fs.RestorePageHistory(hp, entries[len(entries)-1].ID, false, "", nil); err != nil {
		t.Fatal(err)
	}
	if got := featuredURLs(fs.GetBookmarksByPage(hp)); len(got) != 1 || got[0] != a.URL {
		t.Fatalf("featured = %v, want A", got)
	}
}

// A file that goes between the listing and the read (a temp file, a deleted
// icon) must not fail the backup.
func TestBackupSurvivesFilesThatVanish(t *testing.T) {
	h := newTestHandlers(t)
	_ = h.store.GetPages()
	dir := filepath.Join(ResolveDataDir(), "icons")
	guardWrite(t, filepath.Join(dir, "keep.png"), "x")
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				p := filepath.Join(dir, "gone.png")
				_ = os.WriteFile(p, []byte("x"), 0o644)
				_ = os.Remove(p)
			}
		}
	}()
	defer func() { close(stop); <-done }()
	for i := 0; i < 150; i++ {
		var out bytes.Buffer
		if err := h.writeBackupZip(&out); err != nil {
			t.Fatalf("backup %d: %v", i, err)
		}
	}
}

// Today can sit before a later entry: a time zone moved west, a clock set back.
func TestStreaksTickKeepsOneEntryPerDay(t *testing.T) {
	h := newTestHandlers(t)
	now := time.Date(2026, 5, 4, 12, 0, 0, 0, time.UTC)
	today := streakDateKey(now, quietLocation(h.store.GetSettings()))
	writeStreaksFile(streaksLedger{Days: []streakDay{{Date: today}, {Date: today, Bookmarks: 3}, {Date: "2026-05-05", Bookmarks: 9}}})
	h.streaksTick(now)
	h.streaksTick(now.Add(5 * time.Minute))
	l := readStreaksFile()
	if len(l.Days) != 2 || l.Days[0].Date != today || l.Days[1].Date != "2026-05-05" {
		t.Fatalf("days = %+v", l.Days)
	}
	if l.Days[0].InboxSeenAt == 0 || l.Days[1].Bookmarks != 9 {
		t.Fatalf("the tick went to the wrong day: %+v", l.Days)
	}
}

func TestIconCleanupKeepsIconsInTheTrash(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	icon := func(name string) string { return filepath.Join(fs.dataDir, "icons", name) }
	for _, name := range []string{"row.png", "page.png", "loose.png"} {
		guardWrite(t, icon(name), "x")
	}
	if err := fs.AddTrashedBookmarks([]TrashedBookmark{
		{ID: "a", PageID: 1, DeletedAt: time.Now().UnixMilli(), Bookmark: Bookmark{Name: "A", URL: "https://a.example", Icon: "row.png"}},
		{ID: "b", PageID: 2, DeletedAt: time.Now().UnixMilli(), Kind: TrashKindPage, TrashedPage: &TrashedPage{Page: Page{ID: 2}, Bookmarks: []Bookmark{{Icon: "page.png"}}}},
	}); err != nil {
		t.Fatal(err)
	}
	fs.removeUnusedIconFiles([]string{"row.png", "page.png", "loose.png"})
	for name, want := range map[string]bool{"row.png": true, "page.png": true, "loose.png": false} {
		if _, err := os.Stat(icon(name)); (err == nil) != want {
			t.Errorf("%s kept = %v, want %v", name, err == nil, want)
		}
	}
}

// One failed read of a page file must not hide the page until the next write.
func TestPagesWithOneUnreadAreNotCached(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	for _, id := range []string{"1", "2"} {
		guardWrite(t, filepath.Join(fs.dataDir, "bookmarks-"+id+".json"), `{"page":{"id":`+id+`,"name":"P`+id+`"},"bookmarks":[]}`)
	}
	_ = os.Remove(filepath.Join(fs.dataDir, "pages.json"))
	fs.mutex.Lock()
	fs.readCache.pagesOK = false
	fs.mutex.Unlock()
	path := filepath.Join(fs.dataDir, "bookmarks-2.json")
	unreadable(t, path)
	if n := len(fs.GetPages()); n != 1 {
		t.Fatalf("%d pages while one is unreadable", n)
	}
	if _, err := os.Stat(filepath.Join(fs.dataDir, "pages.json")); err == nil {
		t.Error("an order without the unread page was saved")
	}
	readable(t, path)
	if n := len(fs.GetPages()); n != 2 {
		t.Fatalf("%d pages after the read recovers, want 2", n)
	}
}

func TestDamagedBackupEntryMakesTheCountUnknown(t *testing.T) {
	path := filepath.Join(t.TempDir(), "b.zip")
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, _ := zw.CreateHeader(&zip.FileHeader{Name: "bookmarks-1.json", Method: zip.Store})
	_, _ = w.Write([]byte(`{"bookmarks":[{},{},{}]}`))
	_ = zw.Close()
	raw := buf.Bytes()
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	if n, _, ok := countBackupContentsChecked(path); !ok || n != 3 {
		t.Fatalf("intact: %d %v", n, ok)
	}
	at := bytes.Index(raw, []byte("[{}"))
	raw[at] = '('
	_ = os.WriteFile(path, raw, 0o600)
	if _, _, ok := countBackupContentsChecked(path); ok {
		t.Fatal("a damaged entry was counted")
	}
}

func TestDataRevisionMovesForCardPinEndAndReminder(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	base := hbm("A", "https://a.example", "work")
	base.Pinned = true
	for name, set := range map[string]func(*Bookmark){
		"featured": func(b *Bookmark) { b.Featured = true },
		"pin end":  func(b *Bookmark) { b.PinnedUntil = time.Now().Add(time.Hour).UnixMilli() },
		"reminder": func(b *Bookmark) { b.RemindAt = time.Now().Add(time.Hour).UnixMilli() },
	} {
		if err := fs.SaveBookmarksByPage(hp, []Bookmark{base}); err != nil {
			t.Fatal(err)
		}
		last := fs.GetDataRevision()
		changed := base
		set(&changed)
		if err := fs.SaveBookmarksByPage(hp, []Bookmark{changed}); err != nil {
			t.Fatal(err)
		}
		if fs.GetDataRevision() == last {
			t.Errorf("%s did not move the revision", name)
		}
	}
}

func TestMoveAndTrashRestoreKeepOneFeatured(t *testing.T) {
	h, store := patchTestHandlers(t)
	if err := store.SaveBookmarksByPage(9, []Bookmark{
		{Name: "A", URL: "https://a.example/", Category: "docs", Featured: true},
		{Name: "B", URL: "https://b.example/", Category: "news", Featured: true},
	}); err != nil {
		t.Fatal(err)
	}
	body := `{"toPage":9,"category":"news","items":[{"pageId":9,"url":"https://a.example/"}]}`
	rec := httptest.NewRecorder()
	h.MoveBookmarks(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/move", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("move: %d %s", rec.Code, rec.Body)
	}
	if got := featuredURLs(store.GetBookmarksByPage(9)); len(got) != 1 || got[0] != "https://b.example/" {
		t.Fatalf("featured after the move = %v, want B", got)
	}

	if err := store.AddTrashedBookmarks([]TrashedBookmark{{ID: "x", PageID: 9, DeletedAt: time.Now().UnixMilli(),
		Bookmark: Bookmark{Name: "C", URL: "https://c.example/", Category: "news", Featured: true}}}); err != nil {
		t.Fatal(err)
	}
	rec = httptest.NewRecorder()
	h.RestoreTrashItem(rec, httptest.NewRequest(http.MethodPost, "/api/trash/restore", strings.NewReader(`{"id":"x"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	if got := featuredURLs(store.GetBookmarksByPage(9)); len(got) != 1 || got[0] != "https://b.example/" {
		t.Fatalf("featured after the restore = %v, want B", got)
	}
}

func TestPatchAppliesEveryUpdateAndChecksNames(t *testing.T) {
	h, store := patchTestHandlers(t)
	if err := store.SaveBookmarksByPage(9, []Bookmark{{Name: "A", URL: "https://a.example/", Category: "docs"}}); err != nil {
		t.Fatal(err)
	}
	const url = "https://a.example/"
	rec := doPatch(t, h, map[string]any{"page": 9, "updates": []map[string]any{
		{"url": url, "addTags": []string{"one"}},
		{"url": url, "addTags": []string{"two"}, "name": "  "},
	}})
	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	got := store.GetBookmarksByPage(9)[0]
	if len(got.Tags) != 2 || got.Name != "A" {
		t.Fatalf("tags %v, name %q", got.Tags, got.Name)
	}
	rec = doPatch(t, h, map[string]any{"page": 9, "updates": []map[string]any{
		{"url": url, "name": strings.Repeat("n", bookmarkNameMaxLength+1)},
	}})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("a name over the limit gave %d", rec.Code)
	}
}

func TestWebhookKeyIsShownOnlyWhenNew(t *testing.T) {
	h := newTestHandlers(t)
	put := func(body string) string {
		rec := httptest.NewRecorder()
		h.WebhooksHandler(rec, httptest.NewRequest(http.MethodPut, "/api/webhooks", strings.NewReader(body)))
		var out struct {
			Secret string `json:"secret"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		return out.Secret
	}
	if put(`{"id":"n8n","url":"https://x.example/","enabled":true}`) == "" {
		t.Error("a new receiver did not show its key")
	}
	if put(`{"id":"n8n","url":"https://x.example/","label":"renamed","enabled":true}`) != "" {
		t.Error("a rename handed the key out again")
	}
}

func TestHealthReportReadsAnEndedPinAsNone(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	b := hbm("A", "https://a.example", "work")
	b.Pinned, b.PinnedUntil = true, time.Now().Add(-time.Hour).UnixMilli()
	page := PageWithBookmarks{Page: Page{ID: 1, Name: "main"}, Categories: historyCats(), Bookmarks: []Bookmark{b}}
	raw, _ := json.Marshal(page)
	guardWrite(t, filepath.Join(fs.dataDir, "bookmarks-1.json"), string(raw))
	fs.InvalidateReadCache()
	if n := h.buildBookmarkHealthReport().Summary.PinnedCount; n != 0 {
		t.Fatalf("%d pinned, want 0", n)
	}
}

// A held list that cannot be read lets the notice through instead of losing it.
func TestNoticeIsSentWhenItCannotBeHeld(t *testing.T) {
	h := newTestHandlers(t)
	held := []monitorNotification{{Event: "down", Name: "x"}}
	if !h.holdNotices(noticeSourceMonitor, held, h.store.GetSettings(), time.Now()) {
		t.Fatal("a readable list did not hold it")
	}
	unreadable(t, notifyHeldFilePath())
	if h.holdNotices(noticeSourceMonitor, held, h.store.GetSettings(), time.Now()) {
		t.Fatal("reported as held while the list could not be read")
	}
}
