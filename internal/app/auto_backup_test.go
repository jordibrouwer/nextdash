package app

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// newTestHandlers points the data dir at a temp directory and returns a Handlers
// backed by a freshly initialized store.
func newTestHandlers(t *testing.T) *Handlers {
	t.Helper()
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	// The outbound limiter is shared by every test in this binary, and its
	// window is a minute -- long enough that a full run exhausts it and later
	// tests fail on "outbound rate limit exceeded" instead of on their own
	// subject. Each test starts with an empty window.
	globalOutboundLimiter.reset()
	h := &Handlers{store: NewStore()}
	// The same register main.go builds. Two of the importers moved out of the
	// package-level table and into here, so a Handlers without this answers
	// "Unknown source kind" for them -- which is true of a hand-built one and
	// not of the running app.
	h.registerHandlerSources()
	return h
}

func TestWriteAutoBackupRotatesToThree(t *testing.T) {
	h := newTestHandlers(t)

	// Create more than the limit; names are timestamped, so force distinct names
	// by writing directly with controlled filenames after building a real ZIP.
	data, err := h.buildBackupZip()
	if err != nil {
		t.Fatalf("buildBackupZip: %v", err)
	}
	if err := os.MkdirAll(autoBackupDir(), 0755); err != nil {
		t.Fatal(err)
	}
	// Four in one ISO week (Monday 5 to Thursday 8 January): the weekly and
	// monthly generations are the newest of them, so only the newest three
	// stay. Spread a week apart, as they were, all four are now kept.
	stamps := []string{
		"2026-01-05T000000Z",
		"2026-01-06T000000Z",
		"2026-01-07T000000Z",
		"2026-01-08T000000Z",
	}
	for _, s := range stamps {
		name := autoBackupPrefix + s + ".zip"
		if err := os.WriteFile(filepath.Join(autoBackupDir(), name), data, 0644); err != nil {
			t.Fatal(err)
		}
	}

	if err := pruneAutoBackups(); err != nil {
		t.Fatalf("pruneAutoBackups: %v", err)
	}

	names, err := listAutoBackupFiles()
	if err != nil {
		t.Fatal(err)
	}
	if len(names) != maxAutoBackups() {
		t.Fatalf("kept %d backups, want %d", len(names), maxAutoBackups())
	}
	// Newest-first; oldest (Jan 05) must be gone, newest (Jan 08) present.
	if names[0] != autoBackupPrefix+"2026-01-08T000000Z.zip" {
		t.Fatalf("newest = %q, want Jan 08", names[0])
	}
	for _, n := range names {
		if n == autoBackupPrefix+"2026-01-05T000000Z.zip" {
			t.Fatalf("oldest backup was not pruned")
		}
	}
}

func TestWriteAutoBackupCreatesAndPrunes(t *testing.T) {
	h := newTestHandlers(t)

	// No sleeps: uniqueAutoBackupName disambiguates same-second writes.
	for i := 0; i < 4; i++ {
		if err := h.writeAutoBackup(); err != nil {
			t.Fatalf("writeAutoBackup #%d: %v", i, err)
		}
	}

	names, err := listAutoBackupFiles()
	if err != nil {
		t.Fatal(err)
	}
	if len(names) != maxAutoBackups() {
		t.Fatalf("kept %d backups, want %d", len(names), maxAutoBackups())
	}
}

func TestWriteAutoBackupSameSecondDoesNotOverwrite(t *testing.T) {
	h := newTestHandlers(t)

	// Three writes within (almost certainly) the same second must produce three
	// distinct files, not one overwritten file.
	for i := 0; i < 3; i++ {
		if err := h.writeAutoBackup(); err != nil {
			t.Fatalf("writeAutoBackup #%d: %v", i, err)
		}
	}
	names, err := listAutoBackupFiles()
	if err != nil {
		t.Fatal(err)
	}
	if len(names) != 3 {
		t.Fatalf("got %d distinct backups, want 3 (same-second overwrite?)", len(names))
	}
	seen := map[string]bool{}
	for _, n := range names {
		if !autoBackupNameRe.MatchString(n) {
			t.Fatalf("name %q does not match the auto-backup pattern", n)
		}
		if seen[n] {
			t.Fatalf("duplicate name %q", n)
		}
		seen[n] = true
	}
}

func TestAutoBackupExcludedFromRegularBackup(t *testing.T) {
	h := newTestHandlers(t)

	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}

	data, err := h.buildBackupZip()
	if err != nil {
		t.Fatalf("buildBackupZip: %v", err)
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range zr.File {
		if len(f.Name) >= len(autoBackupDirName) && f.Name[:len(autoBackupDirName)] == autoBackupDirName {
			t.Fatalf("regular backup contains auto-backup entry: %q", f.Name)
		}
	}
}

func TestDownloadAutoBackupRejectsBadNames(t *testing.T) {
	h := newTestHandlers(t)

	bad := []string{
		"",
		"../settings.json",
		"foo/bar.zip",
		"nextdash-auto-backup-2026-01-01T000000Z.zip/../x",
		"settings.json",
		"nextdash-auto-backup-bad.zip",
	}
	for _, name := range bad {
		req := httptest.NewRequest(http.MethodGet, "/api/auto-backups/download?name="+name, nil)
		rec := httptest.NewRecorder()
		h.DownloadAutoBackup(rec, req)
		if rec.Code == http.StatusOK {
			t.Fatalf("name %q was accepted, want rejection", name)
		}
	}
}

func TestDownloadAutoBackupServesValidFile(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}
	names, err := listAutoBackupFiles()
	if err != nil || len(names) == 0 {
		t.Fatalf("no backup created: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/auto-backups/download?name="+names[0], nil)
	rec := httptest.NewRecorder()
	h.DownloadAutoBackup(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/zip" {
		t.Fatalf("content-type = %q, want application/zip", ct)
	}
	if rec.Body.Len() == 0 {
		t.Fatal("empty backup body")
	}
}

func TestDeleteAutoBackupRemovesFile(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}
	names, err := listAutoBackupFiles()
	if err != nil || len(names) == 0 {
		t.Fatalf("no backup created: %v", err)
	}

	req := httptest.NewRequest(http.MethodDelete, "/api/auto-backups?name="+names[0], nil)
	rec := httptest.NewRecorder()
	h.DeleteAutoBackup(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	remaining, err := listAutoBackupFiles()
	if err != nil {
		t.Fatal(err)
	}
	if len(remaining) != 0 {
		t.Fatalf("remaining = %d, want 0", len(remaining))
	}
}

func TestDeleteAutoBackupRejectsBadNames(t *testing.T) {
	h := newTestHandlers(t)

	bad := []string{"", "../settings.json", "foo/bar.zip", "settings.json", "nextdash-auto-backup-bad.zip"}
	for _, name := range bad {
		req := httptest.NewRequest(http.MethodDelete, "/api/auto-backups?name="+name, nil)
		rec := httptest.NewRecorder()
		h.DeleteAutoBackup(rec, req)
		if rec.Code == http.StatusOK {
			t.Fatalf("name %q was accepted, want rejection", name)
		}
	}
}

func TestDeleteAutoBackupMissingReturns404(t *testing.T) {
	h := newTestHandlers(t)
	name := autoBackupPrefix + "2026-01-01T000000Z.zip"
	req := httptest.NewRequest(http.MethodDelete, "/api/auto-backups?name="+name, nil)
	rec := httptest.NewRecorder()
	h.DeleteAutoBackup(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
}

func TestRestoreAutoBackupRoundTrip(t *testing.T) {
	h := newTestHandlers(t)

	// Use two valid theme IDs (invalid ones are reset on read). Set the first,
	// back it up, then switch to the second on disk.
	const backedUpTheme = "kelp-drift-dark"
	const changedTheme = "cherry-graphite-dark"

	original := h.store.GetSettings()
	original.Theme = backedUpTheme
	if err := h.store.SaveSettings(original); err != nil {
		t.Fatalf("SaveSettings: %v", err)
	}
	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}
	names, err := listAutoBackupFiles()
	if err != nil || len(names) == 0 {
		t.Fatalf("no backup: %v", err)
	}

	// Mutate so on-disk state differs from the backup.
	changed := h.store.GetSettings()
	changed.Theme = changedTheme
	if err := h.store.SaveSettings(changed); err != nil {
		t.Fatalf("SaveSettings (mutate): %v", err)
	}
	if h.store.GetSettings().Theme != changedTheme {
		t.Fatal("expected mutation to take effect")
	}

	req := httptest.NewRequest(http.MethodPost, "/api/auto-backups/restore?name="+names[0], nil)
	rec := httptest.NewRecorder()
	h.RestoreAutoBackup(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body: %s)", rec.Code, rec.Body.String())
	}

	// The store reads from disk, so the restored theme should match the backup.
	if got := h.store.GetSettings().Theme; got != backedUpTheme {
		t.Fatalf("after restore theme = %q, want %q", got, backedUpTheme)
	}
}

func TestRestoreAutoBackupRejectsBadNames(t *testing.T) {
	h := newTestHandlers(t)
	bad := []string{"", "../settings.json", "foo/bar.zip", "nextdash-auto-backup-bad.zip"}
	for _, name := range bad {
		req := httptest.NewRequest(http.MethodPost, "/api/auto-backups/restore?name="+name, nil)
		rec := httptest.NewRecorder()
		h.RestoreAutoBackup(rec, req)
		if rec.Code == http.StatusOK {
			t.Fatalf("name %q was accepted, want rejection", name)
		}
	}
}

// The rotation and the interval used to be constants. Both are answers to
// questions an operator or a user asks — how much disk, how often — so both are
// configurable, and neither may be set to something that quietly stops backups.
func TestAutoBackupKeepFromEnvironment(t *testing.T) {
	if got := maxAutoBackups(); got != defaultMaxAutoBackups {
		t.Fatalf("unset keep = %d, want the default %d", got, defaultMaxAutoBackups)
	}

	t.Setenv("NEXTDASH_AUTO_BACKUP_KEEP", "7")
	if got := maxAutoBackups(); got != 7 {
		t.Fatalf("keep = %d, want 7", got)
	}

	// Nonsense falls back rather than switching rotation off or letting a
	// runaway value fill the disk.
	for _, raw := range []string{"0", "-3", "banana", "9999"} {
		t.Setenv("NEXTDASH_AUTO_BACKUP_KEEP", raw)
		if got := maxAutoBackups(); got != defaultMaxAutoBackups {
			t.Fatalf("keep for %q = %d, want the default %d", raw, got, defaultMaxAutoBackups)
		}
	}
}

func TestAutoBackupIntervalFromSettings(t *testing.T) {
	h := newTestHandlers(t)

	if got := h.autoBackupInterval(); got != autoBackupInterval {
		t.Fatalf("unset interval = %v, want the weekly default %v", got, autoBackupInterval)
	}

	settings := h.store.GetSettings()
	settings.AutoBackupIntervalDays = 1
	if err := h.store.SaveSettings(settings); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	if got := h.autoBackupInterval(); got != 24*time.Hour {
		t.Fatalf("interval = %v, want 24h", got)
	}

	// Out of range is the default, not a backup every ten minutes.
	settings.AutoBackupIntervalDays = 999
	if err := h.store.SaveSettings(settings); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	if got := h.autoBackupInterval(); got != autoBackupInterval {
		t.Fatalf("interval for 999 days = %v, want the weekly default", got)
	}
}

// A restore replaces everything. The copy of what it replaced is taken on the
// path both the ZIP import and the restore commit through, so neither can lose
// the current state to a misclick.
func TestRestoreWritesSafetyBackupFirst(t *testing.T) {
	h := newTestHandlers(t)

	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}
	names, err := listAutoBackupFiles()
	if err != nil || len(names) != 1 {
		t.Fatalf("setup: %d backups, %v", len(names), err)
	}
	restoreFrom := names[0]

	req := httptest.NewRequest(http.MethodPost, "/api/auto-backups/restore?name="+restoreFrom, nil)
	rec := httptest.NewRecorder()
	h.RestoreAutoBackup(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("restore status = %d, body = %s", rec.Code, rec.Body.String())
	}

	after, err := listAutoBackupFiles()
	if err != nil {
		t.Fatal(err)
	}
	// The archive that was restored, plus the copy taken of what it replaced.
	if len(after) < 2 {
		t.Fatalf("after restore there are %d backups, want at least 2 — the safety copy was not written", len(after))
	}
}

func TestAutoBackupDueWhenEmpty(t *testing.T) {
	h := newTestHandlers(t)
	if !h.autoBackupDue() {
		t.Fatal("expected a backup to be due when none exist")
	}
}

func TestAutoBackupNotDueAfterRecentBackup(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}
	if h.autoBackupDue() {
		t.Fatal("did not expect a backup to be due right after one was made")
	}
}

/*
 * The panel is told where the backups are, and whether that is inside the data
 * directory they back up.
 *
 * NEXTDASH_AUTO_BACKUP_DIR was documented in the README and the manual and
 * appeared nowhere in the app, so the panel could say how old the newest backup
 * was and never where it lived. Unset, they land in data/auto-backups/ -- and
 * the one failure a backup exists for takes them with it.
 */
func TestAutoBackupListSaysWhereTheBackupsAre(t *testing.T) {
	h := newTestHandlers(t)

	// Unset: inside the data directory, which is the arrangement worth warning
	// about.
	rec := httptest.NewRecorder()
	h.ListAutoBackups(rec, httptest.NewRequest(http.MethodGet, "/api/auto-backups", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	var inside autoBackupListResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &inside); err != nil {
		t.Fatal(err)
	}
	if inside.Dir == "" {
		t.Error("the answer does not say where the backups are")
	}
	if !inside.InsideDataDir {
		t.Errorf("dir = %q, which is the default inside the data directory, and it was not flagged", inside.Dir)
	}

	// Moved elsewhere, which is what the variable is for.
	elsewhere := t.TempDir()
	t.Setenv("NEXTDASH_AUTO_BACKUP_DIR", elsewhere)
	rec = httptest.NewRecorder()
	h.ListAutoBackups(rec, httptest.NewRequest(http.MethodGet, "/api/auto-backups", nil))
	var outside autoBackupListResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &outside); err != nil {
		t.Fatal(err)
	}
	if outside.Dir != elsewhere {
		t.Errorf("dir = %q, want %q", outside.Dir, elsewhere)
	}
	if outside.InsideDataDir {
		t.Error("a directory outside the data directory was flagged as inside it")
	}
}

// With the rotation full, the safety copy taken before a restore pruned the
// oldest backup -- which was the archive being restored.
func TestRestoringTheOldestBackupKeepsIt(t *testing.T) {
	h := newTestHandlers(t)
	t.Setenv("NEXTDASH_AUTO_BACKUP_KEEP", "1")
	if err := h.writeAutoBackup(); err != nil {
		t.Fatalf("writeAutoBackup: %v", err)
	}
	names, err := listAutoBackupFiles()
	if err != nil || len(names) != 1 {
		t.Fatalf("setup: %d backups, %v", len(names), err)
	}
	// Dated a year back, so it is unmistakably the oldest in the rotation.
	restoreFrom := autoBackupPrefix + time.Now().UTC().AddDate(-1, 0, 0).Format(autoBackupTimeLayout) + ".zip"
	if err := os.Rename(filepath.Join(autoBackupDir(), names[0]), filepath.Join(autoBackupDir(), restoreFrom)); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/auto-backups/restore?name="+restoreFrom, nil)
	rec := httptest.NewRecorder()
	h.RestoreAutoBackup(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("restore status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(filepath.Join(autoBackupDir(), restoreFrom)); err != nil {
		t.Fatalf("the restored archive is gone: %v", err)
	}
}

// The same-second counter must order numerically after the bare name; filename
// order put "-2" before the bare name and "-10" before "-2".
func TestAutoBackupOrderSameSecondCounter(t *testing.T) {
	const p = "nextdash-auto-backup-2026-01-02T030405Z"
	names := []string{p + "-2.zip", p + ".zip", "nextdash-auto-backup-2026-01-02T030406Z.zip", p + "-10.zip", "nextdash-auto-backup-2026-01-02T030404Z-3.zip"}
	sortAutoBackupsNewestFirst(names)
	want := []string{
		"nextdash-auto-backup-2026-01-02T030406Z.zip",
		p + "-10.zip", p + "-2.zip", p + ".zip",
		"nextdash-auto-backup-2026-01-02T030404Z-3.zip",
	}
	for i := range want {
		if names[i] != want[i] {
			t.Fatalf("order = %v, want %v", names, want)
		}
	}
}
