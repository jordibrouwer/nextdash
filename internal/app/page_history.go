package app

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

/*
Page history: the earlier states of a page's links, kept so one can be put back.

The layout history (layout_history.go) keeps a page's widgets and the order of
its blocks; this keeps the other half -- the categories and the bookmarks in
them, together, as one state. Together because they are one thing: a bookmark
names its category by id, and a category list put back under bookmarks that
have moved on since would orphan them. Restoring writes both in one write.

What is kept is what the page revision covers (page_rev.go): each category,
and each bookmark's content and health settings. Nothing the server writes by
itself -- opens, check results, previews, drift and archive findings -- is in
a snapshot: those are of the present, and a restore takes them from the row
that holds the same address now (carryServerOwnedBookmarkFields). Neither is
the example marker: the store settles it against the stored rows as it does on
every write (bookmark_example.go), so a row brought back is never an example.

A snapshot is filed by the write that replaces the state, from inside the one
place every page write goes through (writeStoreJSONFile), and only when the
revision moves: an open or a check never files one, a page save does, and so
does a single-row write -- an add from the extension, an edit, a move, a delete
from Health. A burst of edits is one step (pageHistoryBurst), the state before
it began. A write that takes a bookmark or a category off the page always files
one, burst or not: removing is the edit most worth being able to take back. So
does a restore, so a restore can be undone, and so does a write across pages (a
move), each page with the same group id, so the two can be put back together.

Storage: one gzipped file per snapshot under page-history/{page}/ and a small
index beside them, all 0600. Kept: 20 per page, 30 days, about 5 MB per page;
the oldest goes first. A failure here never fails the write that caused it --
losing a history entry must not lose a save. The files hold health settings,
and a credential id among them, so the routes need write access; for backup
purposes the folder is a cache (backup.go): not carried, removed on restore.
The Unsorted page has none: it is an inbox, emptied by design.
*/

const (
	pageHistoryPerPage   = 20
	pageHistoryBurst     = 60 * time.Second
	pageHistoryMaxAge    = 30 * 24 * time.Hour
	pageHistoryDirName   = "page-history"
	pageHistoryIndexName = "index.json"
	pageHistorySampleMax = 5
)

// pageHistoryMaxBytes is about how much one page's history may hold, packed.
// A variable for the tests only.
var pageHistoryMaxBytes int64 = 5 << 20

// pageHistoryNow is the clock the history files by; tests move it.
var pageHistoryNow = time.Now

// pageHistoryCredentialKnown says whether a bookmark's credential still exists.
var pageHistoryCredentialKnown = func(id string) bool {
	_, ok := lookupHealthCredential(id)
	return ok
}

// ErrPageHistoryNotFound is a restore of an entry the page does not have.
var ErrPageHistoryNotFound = errors.New("no such history entry")

var pageHistoryIDRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

type pageHistoryEntry struct {
	ID    string `json:"id"`
	At    int64  `json:"at"` // Unix milliseconds: when this state was replaced
	Rev   string `json:"rev"`
	Group string `json:"group,omitempty"`
	Size  int64  `json:"size"`
}

type pageHistoryIndex struct {
	Entries []pageHistoryEntry `json:"entries"` // newest first
}

type pageHistorySnapshot struct {
	Categories []Category `json:"categories"`
	Bookmarks  []Bookmark `json:"bookmarks"`
	// Order is the block order as it stood: only where a category brought
	// back is put among the blocks. The order itself is the layout history's.
	Order []string `json:"order,omitempty"`
	// Cards says the bookmarks carry Featured and PinnedUntil. A snapshot from
	// before those were kept leaves them as they are now.
	Cards bool `json:"cards,omitempty"`
}

func (fs *FileStore) pageHistoryRoot() string {
	return filepath.Join(fs.dataDir, pageHistoryDirName)
}

func (fs *FileStore) pageHistoryDir(pageID int) string {
	return filepath.Join(fs.pageHistoryRoot(), strconv.Itoa(pageID))
}

// pageStateOf is a page file's categories and bookmarks as the revision sees
// them: an empty category list is the one rebuilt from the bookmarks, as
// categoriesByPageLocked reads it.
func pageStateOf(page PageWithBookmarks) ([]Category, []Bookmark) {
	categories := page.Categories
	if len(categories) == 0 {
		categories = rebuildCategoriesFromBookmarkRefs(page.Bookmarks)
	}
	if categories == nil {
		categories = []Category{}
	}
	return categories, page.Bookmarks
}

// historyBookmark keeps what a person sets on a bookmark and nothing else.
// A list of what is kept rather than of what is not: a server-written field
// added later stays out of the history without anybody remembering it here.
func historyBookmark(bm Bookmark) Bookmark {
	return Bookmark{
		Name:                   bm.Name,
		URL:                    bm.URL,
		Shortcut:               bm.Shortcut,
		Category:               bm.Category,
		Pinned:                 bm.Pinned,
		PinnedUntil:            bm.PinnedUntil,
		Featured:               bm.Featured,
		CheckStatus:            bm.CheckStatus,
		Icon:                   bm.Icon,
		IconMode:               bm.IconMode,
		IconFetched:            bm.IconFetched,
		CreatedAt:              bm.CreatedAt,
		Note:                   bm.Note,
		Tags:                   append([]string(nil), bm.Tags...),
		Monitor:                bm.Monitor,
		MonitorIntervalMinutes: bm.MonitorIntervalMinutes,
		ExpectText:             bm.ExpectText,
		ExpectTextAbsent:       bm.ExpectTextAbsent,
		ExpectStatus:           bm.ExpectStatus,
		CheckURL:               bm.CheckURL,
		CredentialID:           bm.CredentialID,
		AllowInsecureTLS:       bm.AllowInsecureTLS,
		WatchDrift:             bm.WatchDrift,
		NotifyMuted:            bm.NotifyMuted,
		DependsOn:              bm.DependsOn,
		HealthIgnored:          append([]HealthIgnore(nil), bm.HealthIgnored...),
	}
}

// pageHistoryBeforeWriteLocked is called by writeStoreJSONFile before it
// writes path. For a page file whose revision the write moves it returns what
// to do once the write has landed: file the state being replaced. It also
// returns the bookkeeping for the next write's shortcut (readCache.pageRevs),
// which is why a nil return is "nothing to do" and never "do not write".
func (fs *FileStore) pageHistoryBeforeWriteLocked(path string, v any) func() {
	if demoMode() || fs.historyOff {
		return nil
	}
	pageID, ok := parseBookmarkPageIDFromFilename(filepath.Base(path))
	if !ok || pageID == unsortedPageID || filepath.Clean(filepath.Dir(path)) != filepath.Clean(fs.dataDir) {
		return nil
	}
	next, ok := pageFileValue(v)
	if !ok {
		return nil
	}
	nextCats, nextBms := pageStateOf(next)
	nextRev := pageContentRev(nextCats, nextBms)
	remember := func() {
		fs.ensureReadCacheMaps()
		fs.readCache.pageRevs[pageID] = nextRev
	}
	// Most writes are an open or a check, and leave the revision where the
	// last write put it: they are told apart without reading the file again.
	if known, ok := fs.readCache.pageRevs[pageID]; ok && known == nextRev {
		return remember
	}
	before, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		// A page written for the first time replaces nothing.
		return remember
	}
	beforeCats, beforeBms := pageStateOf(before)
	beforeRev := pageContentRev(beforeCats, beforeBms)
	if beforeRev == nextRev {
		return remember
	}
	return func() {
		remember()
		force := fs.historyForce || fs.historyGroup != "" || pageWriteRemoves(beforeCats, beforeBms, nextCats, nextBms)
		fs.recordPageHistoryLocked(pageID, pageHistorySnapshot{
			Categories: beforeCats,
			Bookmarks:  beforeBms,
			Order:      before.BlockOrder,
		}, beforeRev, force)
	}
}

// pageWriteRemoves says whether going from before to after takes a bookmark
// (by address, counting duplicates) or a category (by id) off the page.
func pageWriteRemoves(beforeCats []Category, beforeBms []Bookmark, afterCats []Category, afterBms []Bookmark) bool {
	left := map[string]int{}
	for _, bm := range afterBms {
		left[canonicalBookmarkURLKey(bm.URL)]++
	}
	for _, bm := range beforeBms {
		key := canonicalBookmarkURLKey(bm.URL)
		if left[key] == 0 {
			return true
		}
		left[key]--
	}
	ids := map[string]bool{}
	for _, cat := range afterCats {
		ids[cat.ID] = true
	}
	for _, cat := range beforeCats {
		if !ids[cat.ID] {
			return true
		}
	}
	return false
}

func newPageHistoryID() (string, error) {
	raw := make([]byte, 8)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func readPageHistoryIndex(dir string) pageHistoryIndex {
	var index pageHistoryIndex
	if raw, err := os.ReadFile(filepath.Join(dir, pageHistoryIndexName)); err == nil {
		// Disposable: an index that does not read is an empty history.
		if json.Unmarshal(raw, &index) != nil {
			index = pageHistoryIndex{}
		}
	}
	return index
}

func readPageHistorySnapshot(dir, id string) (pageHistorySnapshot, error) {
	var snap pageHistorySnapshot
	if !pageHistoryIDRe.MatchString(id) {
		return snap, ErrPageHistoryNotFound
	}
	file, err := os.Open(filepath.Join(dir, id+".json.gz"))
	if err != nil {
		return snap, err
	}
	defer file.Close()
	reader, err := gzip.NewReader(file)
	if err != nil {
		return snap, err
	}
	defer reader.Close()
	raw, err := io.ReadAll(io.LimitReader(reader, 64<<20))
	if err != nil {
		return snap, err
	}
	err = json.Unmarshal(raw, &snap)
	return snap, err
}

// recordPageHistoryLocked files state, the page as it was before the write
// that just landed. force skips the burst rule. Store lock held.
func (fs *FileStore) recordPageHistoryLocked(pageID int, state pageHistorySnapshot, rev string, force bool) {
	now := pageHistoryNow()
	// The burst rule before the index is read: most writes are inside one.
	if !force && now.Sub(fs.historyLast[pageID]) < pageHistoryBurst {
		return
	}
	dir := fs.pageHistoryDir(pageID)
	index := readPageHistoryIndex(dir)
	if len(index.Entries) > 0 {
		newest := index.Entries[0]
		if !force && now.Sub(time.UnixMilli(newest.At)) < pageHistoryBurst {
			return
		}
		// The same state twice in a row is one entry -- unless it is part of
		// a group, whose other page would otherwise have nothing to join.
		if newest.Rev == rev && fs.historyGroup == "" {
			return
		}
	}
	if fs.historyLast == nil {
		fs.historyLast = map[int]time.Time{}
	}
	fs.historyLast[pageID] = now

	id, err := newPageHistoryID()
	if err != nil {
		return
	}
	snap := pageHistorySnapshot{Categories: state.Categories, Order: state.Order, Cards: true, Bookmarks: make([]Bookmark, 0, len(state.Bookmarks))}
	for _, bm := range state.Bookmarks {
		snap.Bookmarks = append(snap.Bookmarks, historyBookmark(bm))
	}
	raw, err := json.Marshal(snap)
	if err != nil {
		return
	}
	var packed bytes.Buffer
	zw, _ := gzip.NewWriterLevel(&packed, gzip.BestCompression)
	if _, err := zw.Write(raw); err != nil {
		return
	}
	if err := zw.Close(); err != nil {
		return
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		logWarn(logComponentStore, "page history could not be written: %v", err)
		return
	}
	if err := writeFileAtomic(filepath.Join(dir, id+".json.gz"), packed.Bytes(), 0o600); err != nil {
		logWarn(logComponentStore, "page history could not be written: %v", err)
		return
	}
	index.Entries = append([]pageHistoryEntry{{ID: id, At: now.UnixMilli(), Rev: rev, Group: fs.historyGroup, Size: int64(packed.Len())}}, index.Entries...)
	index.Entries = prunePageHistory(index.Entries, now)
	if err := writePageHistoryIndex(dir, index); err != nil {
		logWarn(logComponentStore, "page history could not be written: %v", err)
	}
	sweepPageHistoryDir(dir, index)
}

// prunePageHistory keeps the newest entries that fit every limit; past the
// first that does not, the older ones go too.
func prunePageHistory(entries []pageHistoryEntry, now time.Time) []pageHistoryEntry {
	cutoff := now.Add(-pageHistoryMaxAge).UnixMilli()
	kept := make([]pageHistoryEntry, 0, len(entries))
	var total int64
	for i, entry := range entries {
		if i >= pageHistoryPerPage || entry.At < cutoff {
			break
		}
		// The newest always stays: it is the one a restore is asked for.
		if i > 0 && total+entry.Size > pageHistoryMaxBytes {
			break
		}
		total += entry.Size
		kept = append(kept, entry)
	}
	return kept
}

func writePageHistoryIndex(dir string, index pageHistoryIndex) error {
	raw, err := json.Marshal(index)
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dir, pageHistoryIndexName), raw, 0o600)
}

// sweepPageHistoryDir removes the snapshot files the index no longer names.
func sweepPageHistoryDir(dir string, index pageHistoryIndex) {
	named := make(map[string]bool, len(index.Entries))
	for _, entry := range index.Entries {
		named[entry.ID+".json.gz"] = true
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, file := range files {
		name := file.Name()
		if file.IsDir() || name == pageHistoryIndexName || named[name] {
			continue
		}
		_ = os.Remove(filepath.Join(dir, name))
	}
}

// forgetPageHistoryLocked drops a page's history, for a page that is deleted:
// a later page given the same id must not inherit it. Store lock held.
func (fs *FileStore) forgetPageHistoryLocked(pageID int) {
	delete(fs.historyLast, pageID)
	_ = os.RemoveAll(fs.pageHistoryDir(pageID))
}

// forgetAllPageHistoryLocked drops every page's history: delete-all and reset.
func (fs *FileStore) forgetAllPageHistoryLocked() {
	fs.historyLast = nil
	_ = os.RemoveAll(fs.pageHistoryRoot())
}

// pageHistoryLive is one entry with what it would restore, read for the list.
type pageHistoryLive struct {
	PageID   int
	Entry    pageHistoryEntry
	Snapshot pageHistorySnapshot
	NowCats  []Category
	NowBms   []Bookmark
	NowRev   string
}

// PageHistoryView is a page's history as the list shows it: every entry not
// past its 30 days, and for an entry of a group, the other pages' entries of
// the same group.
type PageHistoryView struct {
	Entries []pageHistoryLive
	Groups  map[string][]pageHistoryLive
}

// PageHistory reads a page's link history, newest first.
func (fs *FileStore) PageHistory(pageID int) PageHistoryView {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()
	view := PageHistoryView{Groups: map[string][]pageHistoryLive{}}
	if pageID == unsortedPageID {
		return view
	}
	cutoff := pageHistoryNow().Add(-pageHistoryMaxAge).UnixMilli()
	type pageNow struct {
		cats []Category
		bms  []Bookmark
		rev  string
	}
	nowState := map[int]pageNow{}
	current := func(id int) ([]Category, []Bookmark, string) {
		got, ok := nowState[id]
		if !ok {
			page, _ := fs.readPageWithBookmarksLocked(id)
			got.cats, got.bms = pageStateOf(page)
			got.rev = pageContentRev(got.cats, got.bms)
			nowState[id] = got
		}
		return got.cats, got.bms, got.rev
	}
	load := func(id int, entry pageHistoryEntry) (pageHistoryLive, bool) {
		snap, err := readPageHistorySnapshot(fs.pageHistoryDir(id), entry.ID)
		if err != nil {
			return pageHistoryLive{}, false
		}
		cats, bms, rev := current(id)
		return pageHistoryLive{PageID: id, Entry: entry, Snapshot: snap, NowCats: cats, NowBms: bms, NowRev: rev}, true
	}
	groups := map[string]bool{}
	for _, entry := range readPageHistoryIndex(fs.pageHistoryDir(pageID)).Entries {
		if entry.At < cutoff {
			continue
		}
		if live, ok := load(pageID, entry); ok {
			view.Entries = append(view.Entries, live)
			if entry.Group != "" {
				groups[entry.Group] = true
			}
		}
	}
	if len(groups) == 0 {
		return view
	}
	dirs, _ := os.ReadDir(fs.pageHistoryRoot())
	for _, dir := range dirs {
		other, err := strconv.Atoi(dir.Name())
		if err != nil || !dir.IsDir() || other == pageID {
			continue
		}
		if _, err := os.Stat(filepath.Join(fs.dataDir, "bookmarks-"+dir.Name()+".json")); err != nil {
			continue
		}
		for _, entry := range readPageHistoryIndex(fs.pageHistoryDir(other)).Entries {
			if !groups[entry.Group] || entry.At < cutoff {
				continue
			}
			if live, ok := load(other, entry); ok {
				view.Groups[entry.Group] = append(view.Groups[entry.Group], live)
			}
		}
	}
	return view
}

// PageHistoryRestore is what a restore wrote.
type PageHistoryRestore struct {
	Pages []int
	Moves PageRevMoves
}

/*
RestorePageHistory puts a page's categories and bookmarks back as they were at
entry, and with alsoGroup the other pages of the same group as theirs were.
Checked against expectRev (the restoring tab's revision of pageID; empty is not
checked) and written under one hold of the store lock, so other tabs holding
the page are refused their next save and read it again.

A bookmark that comes back takes what the server knew about it from its trash
entry. trashChecks is the network checks of those entries by entry ID, already
put through restoredNetChecks: the entry itself was reported by a tab.
*/
func (fs *FileStore) RestorePageHistory(pageID int, entryID string, alsoGroup bool, expectRev string, trashChecks map[string][]NetCheck) (result PageHistoryRestore, err error) {
	if pageID == unsortedPageID {
		return result, ErrPageHistoryNotFound
	}
	moves := PageRevMoves{}
	defer fs.lockReportingRevs(moves, &err)()

	type target struct {
		pageID int
		snap   pageHistorySnapshot
	}
	var targets []target
	var group string
	for _, entry := range readPageHistoryIndex(fs.pageHistoryDir(pageID)).Entries {
		if entry.ID != entryID {
			continue
		}
		snap, readErr := readPageHistorySnapshot(fs.pageHistoryDir(pageID), entry.ID)
		if readErr != nil {
			return result, ErrPageHistoryNotFound
		}
		targets = append(targets, target{pageID, snap})
		group = entry.Group
	}
	if len(targets) == 0 {
		return result, ErrPageHistoryNotFound
	}
	if err := fs.expectPageRevLocked(pageID, expectRev); err != nil {
		return result, err
	}
	if alsoGroup && group != "" {
		dirs, _ := os.ReadDir(fs.pageHistoryRoot())
		for _, dir := range dirs {
			other, convErr := strconv.Atoi(dir.Name())
			if convErr != nil || other == pageID || other == unsortedPageID {
				continue
			}
			if _, statErr := os.Stat(filepath.Join(fs.dataDir, "bookmarks-"+dir.Name()+".json")); statErr != nil {
				continue
			}
			// The newest entry of the group on that page: the state from just
			// before the move.
			for _, entry := range readPageHistoryIndex(fs.pageHistoryDir(other)).Entries {
				if entry.Group != group {
					continue
				}
				if snap, readErr := readPageHistorySnapshot(fs.pageHistoryDir(other), entry.ID); readErr == nil {
					targets = append(targets, target{other, snap})
				}
				break
			}
		}
	}

	// The state each write replaces is kept, burst or not, and two pages put
	// back together are one group again, so the restore can be undone whole.
	fs.historyForce = true
	defer func() { fs.historyForce = false; fs.historyGroup = "" }()
	if len(targets) > 1 {
		if fs.historyGroup, err = newPageHistoryID(); err != nil {
			return result, err
		}
	}

	// The pages that gain rows first, as a move writes them: a write that fails
	// halfway leaves a bookmark on two pages rather than on none.
	currents := make(map[int]PageWithBookmarks, len(targets))
	for _, t := range targets {
		page, readErr := fs.readPageWithBookmarksLocked(t.pageID)
		if readErr != nil {
			return result, readErr
		}
		currents[t.pageID] = page
	}
	sort.SliceStable(targets, func(i, j int) bool {
		gain := func(t target) int { return len(t.snap.Bookmarks) - len(currents[t.pageID].Bookmarks) }
		return gain(targets[i]) > gain(targets[j])
	})
	// Shortcuts are unique across pages: one given to a bookmark elsewhere since
	// is let go, as the trash restore does, or both pages refuse every save.
	// The pages being restored count as they become, not as they are.
	taken := fs.shortcutsOutsideLocked(currents)
	for _, t := range targets {
		t.snap.Bookmarks = dropTakenShortcuts(t.snap.Bookmarks, taken)
		// A row moved to another page of the group comes back from there.
		var movedBack []Bookmark
		for _, other := range targets {
			if other.pageID == t.pageID {
				continue
			}
			stays := bookmarkURLKeySet(other.snap.Bookmarks)
			for _, bm := range currents[other.pageID].Bookmarks {
				if !stays[canonicalBookmarkURLKey(bm.URL)] {
					movedBack = append(movedBack, bm)
				}
			}
		}
		if err := fs.restorePageStateLocked(t.pageID, currents[t.pageID], t.snap, movedBack, trashChecks); err != nil {
			return result, err
		}
		result.Pages = append(result.Pages, t.pageID)
	}
	result.Moves = moves
	return result, nil
}

// shortcutsOutsideLocked is every shortcut in use on a page not in except.
// Store lock held.
func (fs *FileStore) shortcutsOutsideLocked(except map[int]PageWithBookmarks) map[string]bool {
	taken := map[string]bool{}
	files, _ := os.ReadDir(fs.dataDir)
	for _, file := range files {
		id, ok := parseBookmarkPageIDFromFilename(file.Name())
		if _, skip := except[id]; !ok || skip {
			continue
		}
		page, err := fs.readPageWithBookmarksLocked(id)
		if err != nil {
			continue
		}
		for _, bm := range page.Bookmarks {
			if sc := normalizeShortcut(bm.Shortcut); sc != "" {
				taken[sc] = true
			}
		}
	}
	return taken
}

// dropTakenShortcuts is rows without the shortcuts in taken; the ones it keeps
// are added to taken.
func dropTakenShortcuts(rows []Bookmark, taken map[string]bool) []Bookmark {
	out := append([]Bookmark(nil), rows...)
	for i := range out {
		sc := normalizeShortcut(out[i].Shortcut)
		if sc == "" {
			continue
		}
		if taken[sc] {
			out[i].Shortcut = ""
			continue
		}
		taken[sc] = true
	}
	return out
}

// restorePageStateLocked writes snap's categories and bookmarks over page,
// keeping everything the server owns. Store lock held.
func (fs *FileStore) restorePageStateLocked(pageID int, page PageWithBookmarks, snap pageHistorySnapshot, movedBack []Bookmark, trashChecks map[string][]NetCheck) error {
	stored := page.Bookmarks
	next := make([]Bookmark, 0, len(snap.Bookmarks))
	for _, bm := range snap.Bookmarks {
		bm = historyBookmark(bm)
		// A key deleted since is not brought back by its id: a check would
		// otherwise go out without it and read as failing.
		if bm.CredentialID != "" && !pageHistoryCredentialKnown(bm.CredentialID) {
			bm.CredentialID = ""
		}
		bm.PageID = pageID
		next = append(next, bm)
	}
	carryServerOwnedBookmarkFields(next, stored)
	fs.carryReturningBookmarksLocked(pageID, next, stored, movedBack, trashChecks)
	if snap.Cards {
		// The carry keeps these as they are now, which is right for a page save
		// and wrong for a restore.
		for i, then := range snap.Bookmarks {
			next[i].Featured, next[i].Pinned, next[i].PinnedUntil = then.Featured, then.Pinned, then.PinnedUntil
		}
		next = expireBookmarkPins(next, time.Now().UnixMilli())
		enforceOneFeatured(next, -1)
	}
	stampBookmarkUpdatedAt(stored, next, time.Now().UnixMilli())
	settleExampleMarkers(stored, next)

	categories := cloneCategories(snap.Categories)
	if categories == nil {
		categories = []Category{}
	}
	page.BlockOrder = resolveBlockOrder(placeReturningCategories(page.BlockOrder, snap.Order, page.Categories, categories), categories, page.Widgets)
	page.Categories = categories
	page.Bookmarks = next

	path := filepath.Join(fs.dataDir, "bookmarks-"+strconv.Itoa(pageID)+".json")
	if err := fs.writeStoreJSONFile(path, page, pageID); err != nil {
		return err
	}
	fs.dropRestoredFromTrashLocked(pageID, stored, next)
	return nil
}

func bookmarkURLKeySet(rows []Bookmark) map[string]bool {
	keys := make(map[string]bool, len(rows))
	for _, bm := range rows {
		keys[canonicalBookmarkURLKey(bm.URL)] = true
	}
	return keys
}

// carryReturningBookmarksLocked gives the rows of next that are not on the page
// now what the server knew about them: from the page they had moved to, else
// from their trash entry, which dropRestoredFromTrashLocked then removes.
// Without it a bookmark came back with no opens, reminder or checks, and the
// entry that still had them was gone.
func (fs *FileStore) carryReturningBookmarksLocked(pageID int, next, stored, movedBack []Bookmark, trashChecks map[string][]NetCheck) {
	twins := map[string]Bookmark{}
	add := func(bm Bookmark) {
		key := canonicalBookmarkURLKey(bm.URL)
		if _, dup := twins[key]; !dup && key != "" {
			twins[key] = bm
		}
	}
	for _, bm := range movedBack {
		add(bm)
	}
	// An unreadable trash is left as it is, so nothing is lost by not reading it.
	if trash, err := fs.readTrashDataForWriteLocked(); err == nil {
		items := append([]TrashedBookmark(nil), trash.Items...)
		sortTrashNewestFirst(items)
		for _, item := range items {
			if (item.Kind == "" || item.Kind == "bookmark") && item.PageID == pageID {
				bm := item.Bookmark
				bm.Checks = trashChecks[item.ID]
				add(bm)
			}
		}
	}
	onPage := bookmarkURLKeySet(stored)
	for i := range next {
		key := canonicalBookmarkURLKey(next[i].URL)
		twin, ok := twins[key]
		if !ok || onPage[key] {
			continue
		}
		// One row at a time: the match by position must not see these.
		carryServerOwnedBookmarkFields(next[i:i+1], []Bookmark{twin})
		delete(twins, key)
	}
	enforceOneFeatured(next, -1)
}

// placeReturningCategories puts a category that comes back where it stood in
// the snapshot's order: after the block it followed then, when that is still
// there. Without it a restored category landed at the bottom of the page.
func placeReturningCategories(current, then []string, nowCats, nextCats []Category) []string {
	have := map[string]bool{}
	for _, cat := range nowCats {
		have[cat.ID] = true
	}
	out := append([]string(nil), current...)
	if len(out) == 0 {
		for _, cat := range nowCats {
			out = append(out, cat.ID)
		}
	}
	returning := map[string]bool{}
	for _, cat := range nextCats {
		if !have[cat.ID] {
			returning[cat.ID] = true
		}
	}
	for i, id := range then {
		if !returning[id] {
			continue
		}
		at := 0
		for j := i - 1; j >= 0; j-- {
			if k := indexOfString(out, then[j]); k >= 0 {
				at = k + 1
				break
			}
		}
		out = append(out[:at], append([]string{id}, out[at:]...)...)
	}
	return out
}

func indexOfString(list []string, want string) int {
	for i, s := range list {
		if s == want {
			return i
		}
	}
	return -1
}

// dropRestoredFromTrashLocked removes this page's trash entries for bookmarks
// the restore brought back: the same bookmark on the page and in the trash is
// one restore from the trash away from a duplicate.
func (fs *FileStore) dropRestoredFromTrashLocked(pageID int, before, after []Bookmark) {
	had := map[string]bool{}
	for _, bm := range before {
		had[canonicalBookmarkURLKey(bm.URL)] = true
	}
	back := map[string]bool{}
	for _, bm := range after {
		if key := canonicalBookmarkURLKey(bm.URL); key != "" && !had[key] {
			back[key] = true
		}
	}
	if len(back) == 0 {
		return
	}
	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return
	}
	kept := trash.Items[:0:0]
	for _, item := range trash.Items {
		isBookmark := item.Kind == "" || item.Kind == "bookmark"
		if isBookmark && item.PageID == pageID && back[canonicalBookmarkURLKey(item.Bookmark.URL)] {
			continue
		}
		kept = append(kept, item)
	}
	if len(kept) == len(trash.Items) {
		return
	}
	trash.Items = kept
	if err := fs.saveTrashDataLocked(trash); err != nil {
		logWarn(logComponentStore, "trash could not be written after a page restore: %v", err)
	}
}

// nameSample is a few names of a list and how long it is.
type nameSample struct {
	Names []string `json:"names"`
	Count int      `json:"count"`
}

func sampleNames(names []string) *nameSample {
	if len(names) == 0 {
		return nil
	}
	shown := names
	if len(shown) > pageHistorySampleMax {
		shown = shown[:pageHistorySampleMax]
	}
	return &nameSample{Names: append([]string(nil), shown...), Count: len(names)}
}

func bookmarkLabel(bm Bookmark) string {
	if name := strings.TrimSpace(bm.Name); name != "" {
		return name
	}
	return bm.URL
}

// pageHistoryDiff is what restoring a links entry would do to the page now.
type pageHistoryDiff struct {
	Brings         *nameSample `json:"brings,omitempty"`
	Removes        *nameSample `json:"removes,omitempty"`
	CategoriesBack *nameSample `json:"categoriesBack,omitempty"`
	CategoriesGone *nameSample `json:"categoriesGone,omitempty"`
	Renamed        *nameSample `json:"renamed,omitempty"`
	Edited         int         `json:"edited,omitempty"`
	Reordered      bool        `json:"reordered,omitempty"`
}

func describePageHistory(snap pageHistorySnapshot, nowCats []Category, nowBms []Bookmark) pageHistoryDiff {
	var diff pageHistoryDiff
	nowByKey := map[string]Bookmark{}
	for _, bm := range nowBms {
		key := canonicalBookmarkURLKey(bm.URL)
		if _, dup := nowByKey[key]; !dup {
			nowByKey[key] = bm
		}
	}
	thenByKey := map[string]Bookmark{}
	var brings, removes, renamed []string
	var thenOrder, nowOrder []string
	for _, bm := range snap.Bookmarks {
		key := canonicalBookmarkURLKey(bm.URL)
		if _, dup := thenByKey[key]; dup {
			continue
		}
		thenByKey[key] = bm
		now, ok := nowByKey[key]
		if !ok {
			brings = append(brings, bookmarkLabel(bm))
			continue
		}
		if !snap.Cards {
			bm.Featured, bm.PinnedUntil = now.Featured, now.PinnedUntil
		}
		thenOrder = append(thenOrder, key)
		if strings.TrimSpace(now.Name) != strings.TrimSpace(bm.Name) {
			renamed = append(renamed, bookmarkLabel(bm))
		} else if bookmarkContentFingerprint(now) != bookmarkContentFingerprint(bm) || bookmarkSettingsFingerprint(now) != bookmarkSettingsFingerprint(bm) {
			diff.Edited++
		}
	}
	ordered := map[string]bool{}
	for _, bm := range nowBms {
		key := canonicalBookmarkURLKey(bm.URL)
		if _, ok := thenByKey[key]; !ok {
			removes = append(removes, bookmarkLabel(bm))
		} else if !ordered[key] {
			ordered[key] = true
			nowOrder = append(nowOrder, key)
		}
	}
	nowCatByID := map[string]Category{}
	var nowCatOrder, thenCatOrder []string
	for _, cat := range nowCats {
		nowCatByID[cat.ID] = cat
	}
	thenCatIDs := map[string]bool{}
	var catsBack, catsGone []string
	for _, cat := range snap.Categories {
		thenCatIDs[cat.ID] = true
		now, ok := nowCatByID[cat.ID]
		if !ok {
			catsBack = append(catsBack, cat.Name)
			continue
		}
		thenCatOrder = append(thenCatOrder, cat.ID)
		if now.Name != cat.Name {
			renamed = append(renamed, cat.Name)
		} else {
			a, _ := json.Marshal(now)
			b, _ := json.Marshal(cat)
			if string(a) != string(b) {
				diff.Edited++
			}
		}
	}
	for _, cat := range nowCats {
		if !thenCatIDs[cat.ID] {
			catsGone = append(catsGone, cat.Name)
		} else {
			nowCatOrder = append(nowCatOrder, cat.ID)
		}
	}
	diff.Brings = sampleNames(brings)
	diff.Removes = sampleNames(removes)
	diff.CategoriesBack = sampleNames(catsBack)
	diff.CategoriesGone = sampleNames(catsGone)
	diff.Renamed = sampleNames(renamed)
	diff.Reordered = !sameStrings(thenOrder, nowOrder) || !sameStrings(thenCatOrder, nowCatOrder)
	return diff
}
