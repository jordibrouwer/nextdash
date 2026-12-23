package app

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

/*
Which automatic backups are kept, and which are kept apart.

Keeping only the newest three meant a mistake noticed late was in all of them:
delete half the bookmarks on Monday, notice it a month later, and every backup
held the smaller set. So the rotation keeps generations: the newest N, plus the
newest backup of each of the last four calendar weeks and of each of the last
six calendar months that have one.

Generations alone do not help when the mistake is older than the oldest of
them, or when backups are made daily and a week of shrunk ones fills the
newest N. So a backup with far fewer bookmarks than the last full one is
"shrunk": it is kept in a pile of its own (the newest N of them) and takes no
part in the generations, so it can never push a full one out. When the
deletion was meant, the person says so (ConfirmAutoBackupShrink) and from then
on that backup is the reference.
*/

const (
	// autoBackupKeepWeeks and autoBackupKeepMonths are the generations kept on
	// top of the newest N: the newest backup of each of this many of the most
	// recent calendar weeks (ISO) and months that have one.
	autoBackupKeepWeeks  = 4
	autoBackupKeepMonths = 6
	// A backup is shrunk when it holds less than shrinkRatioNum/shrinkRatioDen
	// of the last full one's bookmarks and at least shrinkMinDrop fewer: the
	// ratio alone would flag 8 of 10, the floor alone 990 of 1000.
	shrinkRatioNum = 4
	shrinkRatioDen = 5
	shrinkMinDrop  = 10
)

// autoBackupStamp is the time in a backup's name. The name, not the mod time:
// copying the directory elsewhere resets mod times and keeps names.
func autoBackupStamp(name string) (time.Time, bool) {
	stamp, _ := autoBackupOrderKey(name)
	t, err := time.Parse(autoBackupTimeLayout, strings.TrimPrefix(stamp, autoBackupPrefix))
	if err != nil {
		return time.Time{}, false
	}
	return t.UTC(), true
}

// autoBackupAtOrBefore reports whether a is the same backup as b or older.
func autoBackupAtOrBefore(a, b string) bool {
	sa, na := autoBackupOrderKey(a)
	sb, nb := autoBackupOrderKey(b)
	if sa != sb {
		return sa < sb
	}
	return na <= nb
}

// backupCount is what countBackupContents found. OK is false when the archive
// could not be opened at all: its count is unknown, not zero.
type backupCount struct {
	Bookmarks int   `json:"bookmarks"`
	Pages     int   `json:"pages"`
	Size      int64 `json:"size"`
	OK        bool  `json:"-"`
}

/*
The counts, cached by path and size.

Counting opens a zip and decodes every page file. Pruning, the listing and the
bell all want every backup's count, the bell every few minutes, so each archive
is read once: a name is never reused for different content (it is a timestamp,
and writes are atomic), and the size is in the key for the case where it is
anyway. The counts are also written beside the backups (.counts.json), so a
restart does not read every archive again. A failed read is not cached: it may
be a passing I/O error, and the next look should try again.
*/
var autoBackupCounts = struct {
	sync.Mutex
	byDir map[string]map[string]backupCount // dir -> name -> count
}{byDir: map[string]map[string]backupCount{}}

func autoBackupCountsPath() string {
	return filepath.Join(autoBackupDir(), ".counts.json")
}

// autoBackupCountsFor returns the counts of the named backups, reading only
// the archives not counted before. Cached per directory, since
// NEXTDASH_AUTO_BACKUP_DIR decides which one that is.
func autoBackupCountsFor(names []string) map[string]backupCount {
	dir := autoBackupDir()
	autoBackupCounts.Lock()
	cache, loaded := autoBackupCounts.byDir[dir]
	if !loaded {
		cache = map[string]backupCount{}
		if data, err := os.ReadFile(autoBackupCountsPath()); err == nil {
			var stored map[string]backupCount
			if json.Unmarshal(data, &stored) == nil {
				for name, c := range stored {
					if autoBackupNameRe.MatchString(name) {
						c.OK = true
						cache[name] = c
					}
				}
			}
		}
		autoBackupCounts.byDir[dir] = cache
	}
	autoBackupCounts.Unlock()

	out := make(map[string]backupCount, len(names))
	changed := false
	present := make(map[string]bool, len(names))
	for _, name := range names {
		present[name] = true
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil {
			out[name] = backupCount{}
			continue
		}
		autoBackupCounts.Lock()
		c, hit := cache[name]
		autoBackupCounts.Unlock()
		if hit && c.Size == info.Size() {
			out[name] = c
			continue
		}
		bookmarks, pages, ok := countBackupContentsChecked(filepath.Join(dir, name))
		c = backupCount{Bookmarks: bookmarks, Pages: pages, Size: info.Size(), OK: ok}
		out[name] = c
		if ok {
			autoBackupCounts.Lock()
			cache[name] = c
			autoBackupCounts.Unlock()
			changed = true
		}
	}

	autoBackupCounts.Lock()
	for name := range cache {
		if !present[name] {
			if _, err := os.Stat(filepath.Join(dir, name)); os.IsNotExist(err) {
				delete(cache, name)
				changed = true
			}
		}
	}
	var snapshot []byte
	if changed {
		snapshot, _ = json.Marshal(cache)
	}
	autoBackupCounts.Unlock()
	if snapshot != nil {
		// Best-effort: without it the next start reads the archives again.
		_ = writeFileAtomic(autoBackupCountsPath(), snapshot, 0600)
	}
	return out
}

// backupClass is how a backup takes part in the rotation.
type backupClass int

const (
	backupFull       backupClass = iota // takes part in the generations
	backupShrunk                        // far fewer bookmarks than the last full one
	backupUnreadable                    // count unknown: never removed
)

// classifiedBackup is one backup as the rotation sees it. Reference is the
// bookmark count of the last full backup before it (0 for the first).
type classifiedBackup struct {
	Name      string
	Class     backupClass
	Bookmarks int
	Reference int
	RefName   string
}

func isShrink(count, reference int) bool {
	return count*shrinkRatioDen < reference*shrinkRatioNum && reference-count >= shrinkMinDrop
}

/*
classifyAutoBackups walks the backups from oldest to newest (names come in
newest-first) and marks each full, shrunk or unreadable.

The first readable backup is full, and so is every one that does not drop far
below the last full one: going up, or down a little, moves the reference. A
shrunk one does not, so five shrunk backups in a row are all compared with the
same full one. acceptedThrough is the newest backup the person said was right:
at or before it nothing counts as shrunk. acceptedCount is what it held, so
what comes after is still compared with it once the rotation has taken it.
*/
func classifyAutoBackups(names []string, counts map[string]backupCount, accepted autoBackupShrinkOK) []classifiedBackup {
	acceptedThrough := accepted.AcceptedThrough
	out := make([]classifiedBackup, len(names))
	ref, refName, haveRef := 0, "", false
	seeded := false
	for i := len(names) - 1; i >= 0; i-- {
		name := names[i]
		c := counts[name]
		after := acceptedThrough == "" || !autoBackupAtOrBefore(name, acceptedThrough)
		if after && acceptedThrough != "" && accepted.Bookmarks != nil && !seeded {
			ref, refName, haveRef = *accepted.Bookmarks, acceptedThrough, true
			seeded = true
		}
		entry := classifiedBackup{Name: name, Bookmarks: c.Bookmarks, Reference: ref, RefName: refName}
		switch {
		case !c.OK:
			entry.Class = backupUnreadable
		case haveRef && isShrink(c.Bookmarks, ref) && after:
			entry.Class = backupShrunk
		default:
			entry.Class = backupFull
			ref, refName, haveRef = c.Bookmarks, name, true
		}
		out[i] = entry
	}
	return out
}

// autoBackupsToKeep returns the names the rotation keeps (classified comes
// newest-first, as listAutoBackupFiles returns them).
func autoBackupsToKeep(classified []classifiedBackup, keep int) map[string]bool {
	kept := map[string]bool{}
	full, shrunk := 0, 0
	weeks, months := map[string]bool{}, map[string]bool{}
	for _, b := range classified {
		switch b.Class {
		case backupUnreadable:
			kept[b.Name] = true
		case backupShrunk:
			if shrunk < keep {
				kept[b.Name] = true
			}
			shrunk++
		case backupFull:
			if full < keep {
				kept[b.Name] = true
			}
			full++
			at, ok := autoBackupStamp(b.Name)
			if !ok {
				continue
			}
			year, week := at.ISOWeek()
			wk := fmt.Sprintf("%d-W%02d", year, week)
			if !weeks[wk] && len(weeks) < autoBackupKeepWeeks {
				weeks[wk] = true
				kept[b.Name] = true
			}
			mo := at.Format("2006-01")
			if !months[mo] && len(months) < autoBackupKeepMonths {
				months[mo] = true
				kept[b.Name] = true
			}
		}
	}
	return kept
}

// classifyStoredAutoBackups lists and classifies what is on disk, newest first.
func classifyStoredAutoBackups() ([]classifiedBackup, error) {
	names, err := listAutoBackupFiles()
	if err != nil {
		return nil, err
	}
	if len(names) == 0 {
		return nil, nil
	}
	counts := autoBackupCountsFor(names)
	return classifyAutoBackups(names, counts, readAutoBackupShrinkOK()), nil
}

/*
The "that is right" answer, beside the backups.

Beside them rather than in settings: NEXTDASH_AUTO_BACKUP_DIR can put the
backups outside the data directory, a restore replaces the settings, and the
answer is about these archives. It records the name and how many bookmarks it
held, so it outlives the archive it names being pruned: what is at or before it
is not compared again, and what comes after is compared with it, so a later
real shrink is noticed.
*/
type autoBackupShrinkOK struct {
	AcceptedThrough string `json:"acceptedThrough"`
	At              string `json:"at,omitempty"`
	// Bookmarks is nil in an answer from before it was kept.
	Bookmarks *int `json:"bookmarks,omitempty"`
}

func autoBackupShrinkOKPath() string {
	return filepath.Join(autoBackupDir(), ".shrink-ok.json")
}

func readAutoBackupShrinkOK() autoBackupShrinkOK {
	var state autoBackupShrinkOK
	data, err := os.ReadFile(autoBackupShrinkOKPath())
	if err != nil {
		return state
	}
	if json.Unmarshal(data, &state) != nil || !autoBackupNameRe.MatchString(state.AcceptedThrough) {
		return autoBackupShrinkOK{}
	}
	return state
}

// autoBackupShrinkStatus is GET /api/auto-backups/shrink: whether the newest
// readable backup is a shrunk one, and against which full one.
type autoBackupShrinkStatus struct {
	Shrunk        bool   `json:"shrunk"`
	Name          string `json:"name,omitempty"`
	CreatedAt     string `json:"createdAt,omitempty"`
	Bookmarks     int    `json:"bookmarks,omitempty"`
	FullName      string `json:"fullName,omitempty"`
	FullBookmarks int    `json:"fullBookmarks,omitempty"`
}

func currentAutoBackupShrink() (autoBackupShrinkStatus, error) {
	classified, err := classifyStoredAutoBackups()
	if err != nil {
		return autoBackupShrinkStatus{}, err
	}
	for _, b := range classified {
		if b.Class == backupUnreadable {
			continue
		}
		if b.Class != backupShrunk {
			return autoBackupShrinkStatus{}, nil
		}
		status := autoBackupShrinkStatus{
			Shrunk: true, Name: b.Name, Bookmarks: b.Bookmarks,
			FullName: b.RefName, FullBookmarks: b.Reference,
		}
		if at, ok := autoBackupStamp(b.Name); ok {
			status.CreatedAt = at.Format(time.RFC3339)
		}
		return status, nil
	}
	return autoBackupShrinkStatus{}, nil
}

// AutoBackupShrink answers the bell: is the newest backup far smaller than the
// last full one. The same gate as the listing it summarises; counts come from
// the cache, so this is a directory listing and a stat per backup.
func (h *Handlers) AutoBackupShrink(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	// The demo makes no backups of its own, and its data is put back on a
	// timer: a visitor deleting bookmarks is the point of it.
	if demoMode() {
		json.NewEncoder(w).Encode(autoBackupShrinkStatus{})
		return
	}
	status, err := currentAutoBackupShrink()
	if err != nil {
		http.Error(w, "Failed to list backups", http.StatusInternalServerError)
		return
	}
	json.NewEncoder(w).Encode(status)
}

// ConfirmAutoBackupShrink records "that is right": the named backup and every
// one before it are no longer compared, and it becomes the reference.
func (h *Handlers) ConfirmAutoBackupShrink(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	name := r.URL.Query().Get("name")
	path, ok := resolveAutoBackupPath(name)
	if !ok {
		http.Error(w, "Invalid backup name", http.StatusBadRequest)
		return
	}
	h.autoBackupMu.Lock()
	defer h.autoBackupMu.Unlock()
	if _, err := os.Stat(path); err != nil {
		http.Error(w, "Backup not found", http.StatusNotFound)
		return
	}
	// Only forward: confirming an older row the bell still showed must not
	// bring back a shrink that was already answered.
	next := autoBackupShrinkOK{AcceptedThrough: name}
	if prev := readAutoBackupShrinkOK(); prev.AcceptedThrough != "" && autoBackupAtOrBefore(name, prev.AcceptedThrough) {
		name = prev.AcceptedThrough
		next.AcceptedThrough, next.Bookmarks = name, prev.Bookmarks
	}
	if next.Bookmarks == nil {
		if bookmarks, _, ok := countBackupContentsChecked(filepath.Join(autoBackupDir(), name)); ok {
			next.Bookmarks = &bookmarks
		}
	}
	next.At = time.Now().UTC().Format(time.RFC3339)
	data, err := json.Marshal(next)
	if err == nil {
		err = writeFileAtomic(autoBackupShrinkOKPath(), data, 0600)
	}
	if err != nil {
		http.Error(w, "Failed to save", http.StatusInternalServerError)
		return
	}
	logInfo(logComponentBackup, "the smaller backup %q was confirmed as intended; it is the reference from now on", name)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"status": "success"})
}

// countBackupContentsChecked is countBackupContents with whether the archive
// could be read, so a damaged one is not taken for an empty or smaller one.
func countBackupContentsChecked(path string) (bookmarks int, pages int, ok bool) {
	// The central directory only, entries opened as needed: read whole, a
	// listing of a few backups with local copies held hundreds of MB at once.
	zr, err := zip.OpenReader(path)
	if err != nil {
		return 0, 0, false
	}
	defer zr.Close()
	for _, f := range zr.File {
		name := filepath.Base(f.Name)
		if !strings.HasPrefix(name, "bookmarks-") || !strings.HasSuffix(name, ".json") {
			continue
		}
		// A damaged entry makes the count unknown, not smaller: counted as
		// zero, it read as a shrink or as a small backup.
		rc, err := f.Open()
		if err != nil {
			return 0, 0, false
		}
		body, err := io.ReadAll(io.LimitReader(rc, importEntryLimit))
		rc.Close()
		if err != nil {
			return 0, 0, false
		}
		var page struct {
			Bookmarks []json.RawMessage `json:"bookmarks"`
		}
		if json.Unmarshal(body, &page) != nil {
			continue
		}
		pages++
		bookmarks += len(page.Bookmarks)
	}
	return bookmarks, pages, true
}
