package app

import (
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// A clock the tests move by hand: the burst rule is a minute long.
func historyClock(t *testing.T) func(time.Duration) {
	t.Helper()
	now := time.Now()
	pageHistoryNow = func() time.Time { return now }
	t.Cleanup(func() { pageHistoryNow = time.Now })
	return func(d time.Duration) { now = now.Add(d) }
}

const hp = 41 // a page of the tests' own

func historyCats() []Category {
	return []Category{{ID: "work", Name: "Work"}, {ID: "play", Name: "Play"}}
}

func hbm(name, url, cat string) Bookmark {
	return Bookmark{Name: name, URL: url, Category: cat}
}

func seedHistoryPage(t *testing.T, fs *FileStore, bookmarks ...Bookmark) {
	t.Helper()
	if err := fs.SaveCategoriesByPage(hp, historyCats()); err != nil {
		t.Fatal(err)
	}
	if err := fs.SaveBookmarksByPage(hp, bookmarks); err != nil {
		t.Fatal(err)
	}
	// What seeding filed is not what the tests are about.
	fs.mutex.Lock()
	fs.forgetPageHistoryLocked(hp)
	fs.mutex.Unlock()
}

func historyEntries(fs *FileStore, pageID int) []pageHistoryEntry {
	return readPageHistoryIndex(fs.pageHistoryDir(pageID)).Entries
}

func bmNames(bookmarks []Bookmark) string {
	out := make([]string, 0, len(bookmarks))
	for _, b := range bookmarks {
		out = append(out, b.Name)
	}
	return strings.Join(out, ",")
}

func historyRequest(t *testing.T, h *Handlers, method, path, body string, header map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	layoutRouter(h).ServeHTTP(rec, req)
	return rec
}

func historyTimeline(t *testing.T, h *Handlers, pageID int) []pageTimelineEntry {
	t.Helper()
	rec := historyRequest(t, h, http.MethodGet, "/api/pages/"+strconv.Itoa(pageID)+"/history", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("history = %d: %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Entries []pageTimelineEntry `json:"entries"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out.Entries
}

// A page save files the state it replaces; the saves of a burst are one entry,
// and the next one after the burst is an entry of its own.
func TestPageHistoryFilesOnePerBurst(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	advance := historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"))

	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work")}); err != nil {
		t.Fatal(err)
	}
	advance(10 * time.Second)
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A2", "https://a.example", "work"), hbm("B", "https://b.example", "work")}); err != nil {
		t.Fatal(err)
	}
	if got := len(historyEntries(fs, hp)); got != 1 {
		t.Fatalf("a burst of two saves left %d entries, want 1", got)
	}
	advance(pageHistoryBurst + time.Second)
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A3", "https://a.example", "work"), hbm("B", "https://b.example", "work")}); err != nil {
		t.Fatal(err)
	}
	entries := historyEntries(fs, hp)
	if len(entries) != 2 {
		t.Fatalf("after the burst %d entries, want 2", len(entries))
	}
	// Newest first: the state before the third save, and the one before the first.
	oldest, err := readPageHistorySnapshot(fs.pageHistoryDir(hp), entries[1].ID)
	if err != nil {
		t.Fatal(err)
	}
	if bmNames(oldest.Bookmarks) != "A" {
		t.Errorf("the burst's entry holds %q, want the state before it began (A)", bmNames(oldest.Bookmarks))
	}
}

// What the server writes by itself moves nothing in the history.
func TestPageHistoryIgnoresOpensAndChecks(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	advance := historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"))
	for i := 0; i < 3; i++ {
		advance(2 * pageHistoryBurst)
		if err := fs.TrackBookmarkOpenURL(hp, 0, "https://a.example"); err != nil {
			t.Fatal(err)
		}
		if err := fs.MutateBookmarkAt(hp, 0, func(b *Bookmark) error {
			setBookmarkCheckResult(b, time.Now().UnixMilli(), "timeout")
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	if got := len(historyEntries(fs, hp)); got != 0 {
		t.Errorf("opens and checks filed %d entries, want none", got)
	}
}

// Taking a bookmark or a category off the page files the state, burst or not.
func TestPageHistoryRemovalIsAlwaysFiled(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "play"))

	// An add opens a burst...
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "play"), hbm("C", "https://c.example", "work")}); err != nil {
		t.Fatal(err)
	}
	// ...a delete inside it is filed anyway...
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work"), hbm("C", "https://c.example", "work")}); err != nil {
		t.Fatal(err)
	}
	if got := len(historyEntries(fs, hp)); got != 2 {
		t.Fatalf("a removal inside a burst left %d entries, want 2", got)
	}
	// ...and so is a category taken away.
	if err := fs.SaveCategoriesByPage(hp, []Category{{ID: "work", Name: "Work"}}); err != nil {
		t.Fatal(err)
	}
	if got := len(historyEntries(fs, hp)); got != 3 {
		t.Fatalf("a category removal left %d entries, want 3", got)
	}
	// A rename inside the burst is not.
	if err := fs.SaveCategoriesByPage(hp, []Category{{ID: "work", Name: "Jobs"}}); err != nil {
		t.Fatal(err)
	}
	if got := len(historyEntries(fs, hp)); got != 3 {
		t.Errorf("a rename inside a burst was filed: %d entries", got)
	}
}

// A restore puts categories and bookmarks back together, takes the server's
// own fields from the rows as they are now, keeps none of them in the file,
// and can itself be undone.
func TestPageHistoryRestoreKeepsServerOwnedData(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	advance := historyClock(t)
	seedHistoryPage(t, fs, hbm("Alpha", "https://a.example", "work"), hbm("Beta", "https://b.example", "play"))

	// Server-owned data on A, written the way the server writes it.
	if err := fs.TrackBookmarkOpenURL(hp, 0, "https://a.example"); err != nil {
		t.Fatal(err)
	}
	if err := fs.MutateBookmarkAt(hp, 0, func(b *Bookmark) error {
		b.PreviewTitle = "A preview"
		b.DriftNoticed = "changed"
		setBookmarkCheckResult(b, 1234, "")
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	// Rename A, drop the Play category and B with it.
	// As the page save route makes it: what the server owns is carried.
	if _, _, err := fs.SaveBookmarksByPageCarryingAt(hp, []Bookmark{hbm("Alpha renamed", "https://a.example", "work")}, carryServerOwnedBookmarkFields, ""); err != nil {
		t.Fatal(err)
	}
	advance(time.Second)
	if err := fs.SaveCategoriesByPage(hp, []Category{{ID: "work", Name: "Work"}}); err != nil {
		t.Fatal(err)
	}
	// After all that the server checks A again.
	if err := fs.MutateBookmarkAt(hp, 0, func(b *Bookmark) error {
		setBookmarkCheckResult(b, 5678, "")
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	entries := historyEntries(fs, hp)
	if len(entries) < 2 {
		t.Fatalf("want two entries, have %d", len(entries))
	}
	target := entries[len(entries)-1] // the seeded state
	raw := readGzip(t, filepath.Join(fs.pageHistoryDir(hp), target.ID+".json.gz"))
	for _, field := range []string{"openCount", "openLog", "lastChecked", "previewTitle", "driftNoticed"} {
		if strings.Contains(raw, field) {
			t.Errorf("the snapshot keeps the server's %s: %s", field, raw)
		}
	}

	if _, err := fs.RestorePageHistory(hp, target.ID, false, "", nil); err != nil {
		t.Fatal(err)
	}
	cats := fs.GetCategoriesByPage(hp)
	bms := fs.GetBookmarksByPage(hp)
	if len(cats) != 2 || bmNames(bms) != "Alpha,Beta" {
		t.Fatalf("restored %d categories and %q", len(cats), bmNames(bms))
	}
	ids := map[string]bool{}
	for _, c := range cats {
		ids[c.ID] = true
	}
	for _, b := range bms {
		if !ids[b.Category] {
			t.Errorf("%s points at category %q, which the page does not have", b.Name, b.Category)
		}
	}
	a := bms[0]
	if a.OpenCount != 1 || len(a.OpenLog) != 1 || a.LastChecked != 5678 || a.PreviewTitle != "A preview" || a.DriftNoticed != "changed" {
		t.Errorf("the server's own fields were not kept: %+v", a)
	}
	// The state the restore replaced is the newest entry, inside the burst.
	after := historyEntries(fs, hp)
	if len(after) != len(entries)+1 {
		t.Errorf("the restore did not keep what it replaced: %d entries, had %d", len(after), len(entries))
	}
}

func readGzip(t *testing.T, path string) string {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Errorf("%s is %v, want 0600", path, info.Mode().Perm())
	}
	return string(raw)
}

// A restore made from an older revision is refused; one made from the current
// one answers the move, so the tab can keep saving.
func TestPageHistoryRestoreChecksTheRevision(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work"))
	old := fs.PageRev(hp)
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work")}); err != nil {
		t.Fatal(err)
	}
	id := historyEntries(fs, hp)[0].ID
	path := "/api/pages/41/history/" + id + "/restore"

	rec := historyRequest(t, h, http.MethodPost, path, "", map[string]string{pageRevHeader: old})
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "stale_page") {
		t.Fatalf("a restore from an older revision = %d %s, want 409 stale_page", rec.Code, rec.Body.String())
	}
	if bmNames(fs.GetBookmarksByPage(hp)) != "A" {
		t.Fatal("a refused restore wrote the page")
	}

	now := fs.PageRev(hp)
	rec = historyRequest(t, h, http.MethodPost, path, "", map[string]string{pageRevHeader: now})
	if rec.Code != http.StatusOK {
		t.Fatalf("restore = %d: %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get(pageRevPrevHeader); got != "41="+now {
		t.Errorf("%s = %q, want 41=%s", pageRevPrevHeader, got, now)
	}
	if got := rec.Header().Get(pageRevHeader); got != "41="+fs.PageRev(hp) {
		t.Errorf("%s = %q, want the new revision", pageRevHeader, got)
	}
	// The old revision, which another tab still holds, is refused now.
	if _, _, err := fs.SaveBookmarksByPageCarryingAt(hp, []Bookmark{hbm("A", "https://a.example", "work")}, nil, now); !errors.Is(err, ErrPageStale) {
		t.Errorf("a save from before the restore = %v, want ErrPageStale", err)
	}
}

// A move files both pages under one group; restoring the source with its group
// takes the bookmark off the target again, and without it leaves the target.
func TestPageHistoryMoveRestoresBothPages(t *testing.T) {
	for _, alsoGroup := range []bool{true, false} {
		h := newTestHandlers(t)
		fs := h.store.(*FileStore)
		historyClock(t)
		seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work"))
		const target = 42
		if err := fs.SaveCategoriesByPage(target, []Category{{ID: "inbox", Name: "Inbox"}}); err != nil {
			t.Fatal(err)
		}
		if _, err := fs.MutateBookmarkPagesRevs([]int{hp, target}, func(lists map[int][]Bookmark) (map[int][]Bookmark, error) {
			moved := lists[hp][1]
			moved.Category = "inbox"
			return map[int][]Bookmark{hp: lists[hp][:1], target: append(lists[target], moved)}, nil
		}); err != nil {
			t.Fatal(err)
		}
		src, dst := historyEntries(fs, hp), historyEntries(fs, target)
		if len(src) != 1 || len(dst) != 1 || src[0].Group == "" || src[0].Group != dst[0].Group {
			t.Fatalf("a move filed %+v and %+v, want one entry each under one group", src, dst)
		}
		timeline := historyTimeline(t, h, hp)
		if len(timeline) != 1 || len(timeline[0].Group) != 1 || timeline[0].Group[0].PageID != target || timeline[0].Group[0].Removes == nil {
			t.Fatalf("the list does not name the other page of the move: %+v", timeline)
		}
		if _, err := fs.RestorePageHistory(hp, src[0].ID, alsoGroup, "", nil); err != nil {
			t.Fatal(err)
		}
		if got := bmNames(fs.GetBookmarksByPage(hp)); got != "A,B" {
			t.Errorf("alsoGroup=%v: source holds %q, want A,B", alsoGroup, got)
		}
		want := "B"
		if alsoGroup {
			want = ""
		}
		if got := bmNames(fs.GetBookmarksByPage(target)); got != want {
			t.Errorf("alsoGroup=%v: target holds %q, want %q", alsoGroup, got, want)
		}
	}
}

// 20 per page, 30 days, and about 5 MB: the oldest go first.
func TestPageHistoryLimits(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	advance := historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"))
	save := func(i int) {
		t.Helper()
		advance(2 * pageHistoryBurst)
		if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A"+strconv.Itoa(i), "https://a.example", "work")}); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < pageHistoryPerPage+5; i++ {
		save(i)
	}
	if got := len(historyEntries(fs, hp)); got != pageHistoryPerPage {
		t.Fatalf("kept %d, want %d", got, pageHistoryPerPage)
	}
	files, _ := os.ReadDir(fs.pageHistoryDir(hp))
	if len(files) != pageHistoryPerPage+1 {
		t.Errorf("%d files beside the index for %d entries: dropped ones were left behind", len(files)-1, pageHistoryPerPage)
	}

	advance(pageHistoryMaxAge)
	save(99)
	if got := len(historyEntries(fs, hp)); got != 1 {
		t.Errorf("after 30 days %d entries are kept, want only the new one", got)
	}

	old := pageHistoryMaxBytes
	t.Cleanup(func() { pageHistoryMaxBytes = old })
	size := historyEntries(fs, hp)[0].Size
	pageHistoryMaxBytes = 3*size + size/2
	for i := 0; i < 6; i++ {
		save(100 + i)
	}
	if got := len(historyEntries(fs, hp)); got != 3 {
		t.Errorf("with room for three and a half, %d entries are kept", got)
	}
}

// Bringing a bookmark back takes its trash entry for that page out of the trash.
func TestPageHistoryRestoreDropsTheTrashEntry(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work"))
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work")}); err != nil {
		t.Fatal(err)
	}
	if err := fs.AddTrashedBookmarks([]TrashedBookmark{
		{ID: "t1", PageID: hp, Bookmark: hbm("B", "https://b.example", "work")},
		{ID: "t2", PageID: 7, Bookmark: hbm("B", "https://b.example", "work")},
		{ID: "t3", PageID: hp, Bookmark: hbm("C", "https://c.example", "work")},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := fs.RestorePageHistory(hp, historyEntries(fs, hp)[0].ID, false, "", nil); err != nil {
		t.Fatal(err)
	}
	left := map[string]bool{}
	for _, item := range fs.GetTrashItems() {
		left[item.ID] = true
	}
	if left["t1"] || !left["t2"] || !left["t3"] {
		t.Errorf("trash after the restore: %v, want t2 and t3 only", left)
	}
}

// A credential deleted since is not brought back by its id.
func TestPageHistoryRestoreDropsAMissingCredential(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	known := map[string]bool{"kept": true}
	pageHistoryCredentialKnown = func(id string) bool { return known[id] }
	t.Cleanup(func() {
		pageHistoryCredentialKnown = func(id string) bool { _, ok := lookupHealthCredential(id); return ok }
	})
	a, b := hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work")
	a.CredentialID, b.CredentialID = "kept", "gone"
	seedHistoryPage(t, fs, a, b)
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work")}); err != nil {
		t.Fatal(err)
	}
	if _, err := fs.RestorePageHistory(hp, historyEntries(fs, hp)[0].ID, false, "", nil); err != nil {
		t.Fatal(err)
	}
	got := fs.GetBookmarksByPage(hp)
	if got[0].CredentialID != "kept" || got[1].CredentialID != "" {
		t.Errorf("credentials after restore: %q, %q; want kept and none", got[0].CredentialID, got[1].CredentialID)
	}
}

// An example row stays one while it is untouched; one brought back is not.
func TestPageHistoryRestoreSettlesExamples(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	a, b := hbm("A", "https://a.example", "work"), hbm("B", "https://b.example", "work")
	seedHistoryPage(t, fs, a, b)
	fs.mutex.Lock()
	page, _ := fs.readPageWithBookmarksLocked(hp)
	markSeedExamples(page.Bookmarks)
	if err := writeIndentJSONFile(filepath.Join(fs.dataDir, "bookmarks-41.json"), page); err != nil {
		t.Fatal(err)
	}
	fs.invalidateReadCache()
	fs.mutex.Unlock()

	// Delete B (A stays the untouched example), then restore.
	if err := fs.MutateBookmarksOnPage(hp, func(list []Bookmark) ([]Bookmark, error) { return list[:1], nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := fs.RestorePageHistory(hp, historyEntries(fs, hp)[0].ID, false, "", nil); err != nil {
		t.Fatal(err)
	}
	got := fs.GetBookmarksByPage(hp)
	if !got[0].Example || got[1].Example {
		t.Errorf("examples after restore: A=%v B=%v, want A only", got[0].Example, got[1].Example)
	}
}

// The list leaves out an entry that is the page as it is now, and an entry
// of the Unsorted page does not exist.
func TestPageHistoryListHidesTheCurrentStateAndUnsorted(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	advance := historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"))
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A2", "https://a.example", "work")}); err != nil {
		t.Fatal(err)
	}
	advance(2 * pageHistoryBurst)
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work")}); err != nil {
		t.Fatal(err)
	}
	if got := len(historyEntries(fs, hp)); got != 2 {
		t.Fatalf("%d entries filed, want 2", got)
	}
	timeline := historyTimeline(t, h, hp)
	if len(timeline) != 1 || timeline[0].Renamed == nil || timeline[0].Renamed.Names[0] != "A2" {
		t.Errorf("the list shows %+v, want only the A2 state", timeline)
	}

	if err := fs.SaveBookmarksByPage(unsortedPageID, []Bookmark{hbm("U", "https://u.example", "")}); err != nil {
		t.Fatal(err)
	}
	if err := fs.SaveBookmarksByPage(unsortedPageID, []Bookmark{}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(fs.pageHistoryDir(unsortedPageID)); !os.IsNotExist(err) {
		t.Errorf("the Unsorted page has a history: %v", err)
	}
}

// Gone with its page, with delete-all and with a reset; never in a backup, and
// removed when one is restored; not kept in the demo.
func TestPageHistoryLifetime(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	file := func() {
		t.Helper()
		seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"))
		if err := fs.SaveBookmarksByPage(hp, []Bookmark{}); err != nil {
			t.Fatal(err)
		}
		if len(historyEntries(fs, hp)) != 1 {
			t.Fatal("nothing filed")
		}
	}
	gone := func(what string) {
		t.Helper()
		if _, err := os.Stat(fs.pageHistoryDir(hp)); !os.IsNotExist(err) {
			t.Errorf("after %s the history is still there", what)
		}
	}

	file()
	zipped := backupZipNames(t, h)
	for name := range zipped {
		if strings.HasPrefix(name, pageHistoryDirName) {
			t.Errorf("the backup carries %s", name)
		}
	}
	if policy, ok := dataFilePolicyOf(pageHistoryDirName); !ok || policy != dataCache {
		t.Errorf("page-history policy = %v %v, want dataCache", policy, ok)
	}
	if err := removeImportOrphans(fs.dataDir, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(fs.pageHistoryRoot()); !os.IsNotExist(err) {
		t.Error("a backup restore left the page history behind")
	}

	file()
	if err := fs.DeletePage(hp); err != nil {
		t.Fatal(err)
	}
	gone("deleting the page")

	file()
	if err := fs.DeleteAllBookmarks(); err != nil {
		t.Fatal(err)
	}
	gone("delete-all")

	file()
	if err := fs.ResetAllData(); err != nil {
		t.Fatal(err)
	}
	gone("a reset")

	t.Setenv("NEXTDASH_DEMO", "1")
	if err := fs.SaveCategoriesByPage(hp, historyCats()); err != nil {
		t.Fatal(err)
	}
	_ = fs.SaveBookmarksByPage(hp, []Bookmark{hbm("A", "https://a.example", "work")})
	_ = fs.SaveBookmarksByPage(hp, []Bookmark{})
	gone("writes in the demo")
}

// Both routes need the write token.
func TestPageHistoryRoutesNeedWriteAccess(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	historyClock(t)
	seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"))
	if err := fs.SaveBookmarksByPage(hp, []Bookmark{}); err != nil {
		t.Fatal(err)
	}
	id := historyEntries(fs, hp)[0].ID
	t.Setenv("NEXTDASH_WRITE_TOKEN", "tok")
	if rec := historyRequest(t, h, http.MethodGet, "/api/pages/41/history", "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("list without the token = %d", rec.Code)
	}
	if rec := historyRequest(t, h, http.MethodPost, "/api/pages/41/history/"+id+"/restore", "", nil); rec.Code != http.StatusUnauthorized {
		t.Errorf("restore without the token = %d", rec.Code)
	}
	if len(fs.GetBookmarksByPage(hp)) != 0 {
		t.Error("a restore without the token wrote the page")
	}
	rec := historyRequest(t, h, http.MethodGet, "/api/pages/41/history", "", map[string]string{"X-NextDash-Token": "tok"})
	if rec.Code != http.StatusOK {
		t.Errorf("list with the token = %d", rec.Code)
	}
}

// A category brought back stands where it stood among the blocks.
func TestPageHistoryRestorePutsACategoryBackInPlace(t *testing.T) {
	got := placeReturningCategories(
		[]string{"w_x", "work"},
		[]string{"play", "w_x", "work"},
		[]Category{{ID: "work"}},
		[]Category{{ID: "play"}, {ID: "work"}},
	)
	if strings.Join(got, ",") != "play,w_x,work" {
		t.Errorf("order = %v", got)
	}
	got = placeReturningCategories([]string{"work", "w_x"}, []string{"work", "play", "w_x"}, []Category{{ID: "work"}}, []Category{{ID: "work"}, {ID: "play"}})
	if strings.Join(got, ",") != "work,play,w_x" {
		t.Errorf("order = %v", got)
	}
}
