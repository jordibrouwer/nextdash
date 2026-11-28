package app

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

// writeCountedBackup writes an archive named for stamp that holds `bookmarks`
// bookmarks on one page, and returns its name.
func writeCountedBackup(t *testing.T, stamp string, bookmarks int) string {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	f, err := zw.Create("bookmarks-0.json")
	if err != nil {
		t.Fatal(err)
	}
	list := make([]map[string]string, bookmarks)
	for i := range list {
		list[i] = map[string]string{"name": fmt.Sprintf("b%d", i), "url": fmt.Sprintf("https://example.com/%d", i)}
	}
	if err := json.NewEncoder(f).Encode(map[string]any{"bookmarks": list}); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(autoBackupDir(), 0755); err != nil {
		t.Fatal(err)
	}
	name := autoBackupPrefix + stamp + ".zip"
	if err := os.WriteFile(filepath.Join(autoBackupDir(), name), buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	return name
}

// stampAt is the name stamp of a day at midnight UTC plus an hour offset.
func stampAt(day time.Time, hour int) string {
	return day.Add(time.Duration(hour) * time.Hour).UTC().Format(autoBackupTimeLayout)
}

func storedNames(t *testing.T) []string {
	t.Helper()
	names, err := listAutoBackupFiles()
	if err != nil {
		t.Fatal(err)
	}
	return names
}

func assertKept(t *testing.T, want []string) {
	t.Helper()
	got := storedNames(t)
	sort.Strings(got)
	w := append([]string(nil), want...)
	sort.Strings(w)
	if fmt.Sprint(got) != fmt.Sprint(w) {
		t.Fatalf("kept\n  %v\nwant\n  %v", got, w)
	}
}

// forgetCountCache drops the in-memory counts, as a restart does.
func forgetCountCache() {
	autoBackupCounts.Lock()
	autoBackupCounts.byDir = map[string]map[string]backupCount{}
	autoBackupCounts.Unlock()
}

// Daily backups for eight months: the newest three, the newest of each of the
// last four ISO weeks and of each of the last six months stay.
func TestRetentionKeepsWeeklyAndMonthlyGenerations(t *testing.T) {
	newTestHandlers(t)
	day := func(m time.Month, d int) string {
		return autoBackupPrefix + stampAt(time.Date(2026, m, d, 0, 0, 0, 0, time.UTC), 0) + ".zip"
	}
	for d := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC); !d.After(time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC)); d = d.AddDate(0, 0, 1) {
		writeCountedBackup(t, stampAt(d, 0), 100)
	}
	if err := pruneAutoBackups(); err != nil {
		t.Fatal(err)
	}
	// 31 Aug 2026 is the Monday of ISO week 36.
	assertKept(t, []string{
		day(8, 31), day(8, 30), day(8, 29), // newest three
		day(8, 23), day(8, 16), // weeks 34 and 33 (36 and 35 are already in)
		day(7, 31), day(6, 30), day(5, 31), day(4, 30), day(3, 31), // months
	})
}

// NEXTDASH_AUTO_BACKUP_KEEP still sets the newest N.
func TestRetentionNewestNFromEnvironment(t *testing.T) {
	newTestHandlers(t)
	t.Setenv("NEXTDASH_AUTO_BACKUP_KEEP", "5")
	base := time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC)
	var names []string
	for i := 0; i < 8; i++ {
		names = append(names, writeCountedBackup(t, stampAt(base, i), 100))
	}
	if err := pruneAutoBackups(); err != nil {
		t.Fatal(err)
	}
	// All in one week and one month: only the newest five.
	assertKept(t, names[3:])
}

func TestShrinkThreshold(t *testing.T) {
	cases := []struct {
		count, ref int
		want       bool
	}{
		{799, 1000, true},  // below 80% and 201 fewer
		{800, 1000, false}, // exactly 80%
		{10, 20, true},     // half, exactly ten fewer
		{11, 20, false},    // under 80% but only nine fewer
		{1000, 1000, false},
		{1200, 1000, false},
	}
	for _, c := range cases {
		if got := isShrink(c.count, c.ref); got != c.want {
			t.Errorf("isShrink(%d, %d) = %v, want %v", c.count, c.ref, got, c.want)
		}
	}
}

// A run of shrunk backups fills only its own pile: the full ones before it
// stay, however many shrunk ones follow.
func TestShrunkBackupsDoNotPushOutFullOnes(t *testing.T) {
	h := newTestHandlers(t)
	base := time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC)
	var full, shrunk []string
	for i := 0; i < 3; i++ {
		full = append(full, writeCountedBackup(t, stampAt(base, i), 1000))
	}
	for i := 3; i < 8; i++ {
		shrunk = append(shrunk, writeCountedBackup(t, stampAt(base, i), 100))
	}
	if err := pruneAutoBackups(); err != nil {
		t.Fatal(err)
	}
	assertKept(t, append(append([]string(nil), full...), shrunk[2:]...))

	rec := httptest.NewRecorder()
	h.AutoBackupShrink(rec, httptest.NewRequest(http.MethodGet, "/api/auto-backups/shrink", nil))
	var status autoBackupShrinkStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &status); err != nil {
		t.Fatalf("%v: %s", err, rec.Body.String())
	}
	if !status.Shrunk || status.Name != shrunk[4] || status.Bookmarks != 100 || status.FullBookmarks != 1000 || status.FullName != full[2] {
		t.Fatalf("status = %+v", status)
	}

	// The listing marks them.
	rec = httptest.NewRecorder()
	h.ListAutoBackups(rec, httptest.NewRequest(http.MethodGet, "/api/auto-backups", nil))
	var list autoBackupListResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	marked := 0
	for _, b := range list.Backups {
		if b.Shrunk {
			marked++
		}
		if b.Shrunk == (b.Bookmarks == 1000) {
			t.Fatalf("%s: shrunk=%v with %d bookmarks", b.Name, b.Shrunk, b.Bookmarks)
		}
	}
	if marked != 3 {
		t.Fatalf("%d marked shrunk, want 3", marked)
	}
}

// "That is right" makes the smaller backup the reference, survives a restart,
// and a later real shrink is noticed again.
func TestConfirmedShrinkBecomesTheReference(t *testing.T) {
	h := newTestHandlers(t)
	base := time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC)
	writeCountedBackup(t, stampAt(base, 0), 1000)
	writeCountedBackup(t, stampAt(base, 1), 100)
	small := writeCountedBackup(t, stampAt(base, 2), 100)

	rec := httptest.NewRecorder()
	h.ConfirmAutoBackupShrink(rec, httptest.NewRequest(http.MethodPost, "/api/auto-backups/shrink-ok?name="+small, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("confirm = %d %s", rec.Code, rec.Body.String())
	}
	forgetCountCache() // a restart
	status, err := currentAutoBackupShrink()
	if err != nil || status.Shrunk {
		t.Fatalf("after confirm: %+v %v", status, err)
	}

	// More of the confirmed size are full, and one far below it is shrunk again.
	for i := 3; i < 6; i++ {
		writeCountedBackup(t, stampAt(base, i), 100)
	}
	later := writeCountedBackup(t, stampAt(base, 6), 40)
	status, err = currentAutoBackupShrink()
	if err != nil || !status.Shrunk || status.Name != later || status.FullBookmarks != 100 {
		t.Fatalf("a later shrink was not noticed: %+v %v", status, err)
	}
}

// An archive that cannot be read is never removed, and never takes a full
// one's place or moves the reference.
func TestUnreadableBackupNeverRemovesAFullOne(t *testing.T) {
	newTestHandlers(t)
	base := time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC)
	var full []string
	for i := 0; i < 3; i++ {
		full = append(full, writeCountedBackup(t, stampAt(base, i), 1000))
	}
	// One older than every full one and one between them and a shrunk one.
	oldest := autoBackupPrefix + stampAt(base, -1) + ".zip"
	broken := autoBackupPrefix + stampAt(base, 3) + ".zip"
	for _, name := range []string{oldest, broken} {
		if err := os.WriteFile(filepath.Join(autoBackupDir(), name), []byte("not a zip"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	after := writeCountedBackup(t, stampAt(base, 4), 100)
	if err := pruneAutoBackups(); err != nil {
		t.Fatal(err)
	}
	assertKept(t, append(append([]string(nil), full...), oldest, broken, after))
	status, err := currentAutoBackupShrink()
	if err != nil || !status.Shrunk || status.FullBookmarks != 1000 {
		t.Fatalf("the unreadable archive moved the reference: %+v %v", status, err)
	}
}

// Counts are read once per archive and kept beside the backups.
func TestBackupCountsAreCached(t *testing.T) {
	newTestHandlers(t)
	name := writeCountedBackup(t, stampAt(time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC), 0), 42)
	if c := autoBackupCountsFor([]string{name})[name]; !c.OK || c.Bookmarks != 42 {
		t.Fatalf("first count = %+v", c)
	}
	// Same size, unreadable content: a cache hit never opens it.
	path := filepath.Join(autoBackupDir(), name)
	info, _ := os.Stat(path)
	if err := os.WriteFile(path, bytes.Repeat([]byte{'x'}, int(info.Size())), 0600); err != nil {
		t.Fatal(err)
	}
	if c := autoBackupCountsFor([]string{name})[name]; !c.OK || c.Bookmarks != 42 {
		t.Fatalf("cached count = %+v", c)
	}
	forgetCountCache()
	if c := autoBackupCountsFor([]string{name})[name]; !c.OK || c.Bookmarks != 42 {
		t.Fatalf("count after a restart = %+v (not read from .counts.json)", c)
	}
}

func TestAutoBackupShrinkRoutesNeedTheWriteToken(t *testing.T) {
	h := newTestHandlers(t)
	name := writeCountedBackup(t, stampAt(time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC), 0), 10)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "secret-token")
	for _, c := range []struct {
		method, url string
		fn          http.HandlerFunc
	}{
		{http.MethodGet, "/api/auto-backups/shrink", h.AutoBackupShrink},
		{http.MethodPost, "/api/auto-backups/shrink-ok?name=" + name, h.ConfirmAutoBackupShrink},
	} {
		rec := httptest.NewRecorder()
		c.fn(rec, httptest.NewRequest(c.method, c.url, nil))
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without token = %d, want 401", c.method, c.url, rec.Code)
		}
		req := httptest.NewRequest(c.method, c.url, nil)
		req.Header.Set("X-NextDash-Token", "secret-token")
		rec = httptest.NewRecorder()
		c.fn(rec, req)
		if rec.Code != http.StatusOK {
			t.Errorf("%s %s with token = %d, want 200", c.method, c.url, rec.Code)
		}
	}
	// A bad name is refused before anything is written.
	req := httptest.NewRequest(http.MethodPost, "/api/auto-backups/shrink-ok?name=../settings.json", nil)
	req.Header.Set("X-NextDash-Token", "secret-token")
	rec := httptest.NewRecorder()
	h.ConfirmAutoBackupShrink(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("bad name = %d, want 400", rec.Code)
	}
}

// The demo never shows the row.
func TestAutoBackupShrinkQuietInTheDemo(t *testing.T) {
	h := newTestHandlers(t)
	base := time.Date(2026, 3, 10, 0, 0, 0, 0, time.UTC)
	writeCountedBackup(t, stampAt(base, 0), 1000)
	writeCountedBackup(t, stampAt(base, 1), 10)
	t.Setenv("NEXTDASH_DEMO", "1")
	rec := httptest.NewRecorder()
	h.AutoBackupShrink(rec, httptest.NewRequest(http.MethodGet, "/api/auto-backups/shrink", nil))
	var status autoBackupShrinkStatus
	_ = json.Unmarshal(rec.Body.Bytes(), &status)
	if rec.Code != http.StatusOK || status.Shrunk {
		t.Fatalf("demo: %d %+v", rec.Code, status)
	}
}
