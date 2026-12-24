package app

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

var ErrTrashItemNotFound = errors.New("trash item not found")

const trashDataVersion = 1

/*
How long a deleted item waits, and how many of them. Settings
(trashRetentionDays, trashMaxItems); 0 is the default and -1 no limit.

30 days matches health history: long enough that "I noticed a week later" is
still recoverable, short enough that the file stays small. The count caps the
file independently of age: a bulk delete of a filtered tag view can drop
hundreds of bookmarks at once.
*/
const (
	trashDefaultRetentionDays = 30
	trashDefaultMaxItems      = 500
	trashMaxRetentionDays     = 365
	trashMinItems             = 50
	trashMaxItemsCeiling      = 10000
	// trashNoLimit as a setting: keep for ever, or any number of items.
	trashNoLimit = -1
)

type trashLimits struct {
	days     int
	maxItems int
}

// retention is only asked when days is not trashNoLimit.
func (l trashLimits) retention() time.Duration { return time.Duration(l.days) * 24 * time.Hour }

// normalizeTrashSettings keeps 0 as "the default" and -1 as "no limit", and
// holds the rest in range.
func normalizeTrashSettings(s *Settings) {
	if s.TrashRetentionDays != 0 && s.TrashRetentionDays != trashNoLimit {
		s.TrashRetentionDays = max(1, min(s.TrashRetentionDays, trashMaxRetentionDays))
	}
	if s.TrashMaxItems != 0 && s.TrashMaxItems != trashNoLimit {
		s.TrashMaxItems = max(trashMinItems, min(s.TrashMaxItems, trashMaxItemsCeiling))
	}
}

func trashLimitsFor(s Settings) trashLimits {
	normalizeTrashSettings(&s)
	limits := trashLimits{days: s.TrashRetentionDays, maxItems: s.TrashMaxItems}
	if limits.days == 0 {
		limits.days = trashDefaultRetentionDays
	}
	if limits.maxItems == 0 {
		limits.maxItems = trashDefaultMaxItems
	}
	return limits
}

// trashLimitsLocked reads the two settings without GetSettings, which takes the
// mutex the trash writers already hold.
func (fs *FileStore) trashLimitsLocked() trashLimits {
	if fs.readCache.settingsOK {
		return trashLimitsFor(fs.readCache.settings)
	}
	var stored Settings
	data, err := os.ReadFile(fs.settingsFile)
	if err == nil {
		err = json.Unmarshal(data, &stored)
	}
	switch {
	case err == nil || os.IsNotExist(err):
		return trashLimitsFor(stored)
	case fs.lastGoodSettingsOK:
		return trashLimitsFor(fs.lastGoodSettings)
	}
	// What was set cannot be read, and may have been "for ever": drop nothing.
	return trashLimits{days: trashNoLimit, maxItems: trashNoLimit}
}

// TrashLimits is what the trash holds on to, for whoever has to say so.
func (fs *FileStore) TrashLimits() (days, maxItems int) {
	limits := trashLimitsFor(fs.GetSettings())
	return limits.days, limits.maxItems
}

// Trash entry kinds. The zero value is the bookmark kind on purpose: entries
// written before pages and categories could be trashed have no `kind` field at
// all, and they must keep reading back as bookmarks.
const (
	TrashKindBookmark = "bookmark"
	TrashKindPage     = "page"
	TrashKindCategory = "category"
)

// trashKindOf normalises a possibly-empty kind to one of the constants above.
func trashKindOf(item TrashedBookmark) string {
	switch item.Kind {
	case TrashKindPage:
		return TrashKindPage
	case TrashKindCategory:
		return TrashKindCategory
	default:
		return TrashKindBookmark
	}
}

// TrashedPage is a deleted page with everything it owned.
//
// Restoring means writing bookmarks-N.json back at the *original* ID: the page
// id is what every bookmark's pageId refers to, so recreating "the same page"
// under a fresh id would restore the rows onto a page nothing points at.
type TrashedPage struct {
	Page       Page       `json:"page"`
	Categories []Category `json:"categories,omitempty"`
	Bookmarks  []Bookmark `json:"bookmarks,omitempty"`
	// Widgets and BlockOrder are the page's widgets and how its blocks were
	// arranged. A restore without them brought the page back bare: every feed
	// list, custom endpoint and the arrangement were gone.
	Widgets    []Widget `json:"widgets,omitempty"`
	BlockOrder []string `json:"blockOrder,omitempty"`
	// OrderIndex is where the page sat in the page order, so a restore puts the
	// tab back in place instead of appending it. Clamped on restore.
	OrderIndex int `json:"orderIndex"`
}

// TrashedCategory is a deleted category. Its bookmarks are not stored: deleting
// a category deliberately leaves them on the page, so a restore only has to put
// the category definition back.
type TrashedCategory struct {
	Category Category `json:"category"`
	// Index is the position in the page's category list at delete time.
	Index int `json:"index"`
}

// TrashedBookmark is one trash entry.
//
// It is named for the only thing it could hold originally. Pages and categories
// were added to the same list rather than a parallel one so retention, the cap,
// the API and the UI stay single-path; `Kind` says which payload is set.
//
// Index is the position the bookmark held on its page at delete time. It is a
// hint, not a guarantee: bookmarks around it may have moved or been deleted
// before the restore happens, so restore clamps it into range rather than
// trusting it. Storing it is still worth it — restoring a bookmark to the
// bottom of a 60-row page when it was third is technically a restore and
// practically a loss. -1 is a position nobody knew.
type TrashedBookmark struct {
	ID        string   `json:"id"`
	DeletedAt int64    `json:"deletedAt"`
	PageID    int      `json:"pageId"`
	Index     int      `json:"index"`
	Bookmark  Bookmark `json:"bookmark"`
	// Kind is "" or "bookmark" for a bookmark entry, "page" or "category" for a
	// structure entry. Empty is not normalised away on read: old files have no
	// kind, and rewriting them all on first load would be a migration this does
	// not need.
	Kind string `json:"kind,omitempty"`
	// Exactly one of these is set, matched to Kind. Both nil for a bookmark.
	TrashedPage     *TrashedPage     `json:"trashedPage,omitempty"`
	TrashedCategory *TrashedCategory `json:"trashedCategory,omitempty"`
	// PageName is captured at delete time so the trash list can name the origin
	// page even after it is renamed or deleted. Restoring to a page that no
	// longer exists is refused, and this is what lets the UI say which page that
	// was.
	PageName string `json:"pageName,omitempty"`
	// Source records what deleted it (dashboard, health, config, bulk) purely so
	// the list can be read back sensibly. It carries no behaviour.
	Source string `json:"source,omitempty"`
	// LocalAddress marks an address a tab reported that only "Allow local
	// bookmarks" lets onto a page. It is kept here all the same, and refused
	// when it is put back while the setting is off.
	LocalAddress bool `json:"localAddress,omitempty"`
}

// TrashData is persisted at data/trash.json.
type TrashData struct {
	Version int               `json:"version"`
	Items   []TrashedBookmark `json:"items"`
}

func trashFilePath(dataDir string) string {
	return filepath.Join(dataDir, "trash.json")
}

func (fs *FileStore) trashFile() string {
	return trashFilePath(fs.dataDir)
}

func generateTrashID() string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("trs_%d", time.Now().UnixNano())
	}
	return "trs_" + hex.EncodeToString(buf)
}

func sortTrashNewestFirst(items []TrashedBookmark) {
	sort.Slice(items, func(i, j int) bool {
		return items[i].DeletedAt > items[j].DeletedAt
	})
}

func (fs *FileStore) readTrashDataLocked() TrashData {
	data, err := os.ReadFile(fs.trashFile())
	if err != nil {
		return TrashData{Version: trashDataVersion, Items: []TrashedBookmark{}}
	}
	var trash TrashData
	if err := json.Unmarshal(data, &trash); err != nil || trash.Items == nil {
		return TrashData{Version: trashDataVersion, Items: []TrashedBookmark{}}
	}
	if trash.Version == 0 {
		trash.Version = trashDataVersion
	}
	return trash
}

// readTrashDataForWriteLocked is the read every mutator that keeps items uses.
// A missing file is an empty trash; any other read or decode error is
// returned, because the mutator would otherwise save that empty state over
// trash.json and lose every deleted page and bookmark in it.
func (fs *FileStore) readTrashDataForWriteLocked() (TrashData, error) {
	empty := TrashData{Version: trashDataVersion, Items: []TrashedBookmark{}}
	data, err := os.ReadFile(fs.trashFile())
	if err != nil {
		if os.IsNotExist(err) {
			return empty, nil
		}
		return empty, fmt.Errorf("read trash: %w", err)
	}
	var trash TrashData
	if err := json.Unmarshal(data, &trash); err != nil {
		return empty, fmt.Errorf("decode trash: %w", err)
	}
	if trash.Items == nil {
		trash.Items = []TrashedBookmark{}
	}
	if trash.Version == 0 {
		trash.Version = trashDataVersion
	}
	return trash, nil
}

// trashedIcons is every icon a restore from the trash would need. An unreadable
// trash is an error, not an empty list.
func (fs *FileStore) trashedIcons() ([]string, error) {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()
	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return nil, err
	}
	var icons []string
	for _, item := range trash.Items {
		icons = append(icons, item.Bookmark.Icon)
		if item.TrashedPage != nil {
			for _, bm := range item.TrashedPage.Bookmarks {
				icons = append(icons, bm.Icon)
			}
		}
	}
	return icons, nil
}

// trashedBookmarks is every bookmark a restore from the trash can bring back,
// those of a deleted page included. An unreadable trash is an error.
func (fs *FileStore) trashedBookmarks() ([]Bookmark, error) {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()
	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return nil, err
	}
	var out []Bookmark
	for _, item := range trash.Items {
		if item.TrashedPage != nil {
			out = append(out, item.TrashedPage.Bookmarks...)
		} else if item.TrashedCategory == nil {
			out = append(out, item.Bookmark)
		}
	}
	return out, nil
}

func (fs *FileStore) saveTrashDataLocked(trash TrashData) error {
	if trash.Version == 0 {
		trash.Version = trashDataVersion
	}
	if trash.Items == nil {
		trash.Items = []TrashedBookmark{}
	}
	return fs.writeStoreJSONFile(fs.trashFile(), trash, 0)
}

// pruneTrashItems drops everything past the retention window, then caps what is
// left to the newest trashMaxItems.
//
// Age is applied before the cap so a burst of deletions cannot push out older
// items that are still inside their days while itself being expired.
func pruneTrashItems(items []TrashedBookmark, now time.Time, limits trashLimits) []TrashedBookmark {
	cutoff := now.Add(-limits.retention()).UnixMilli()
	kept := make([]TrashedBookmark, 0, len(items))
	for _, item := range items {
		if limits.days == trashNoLimit || item.DeletedAt >= cutoff {
			kept = append(kept, item)
		}
	}
	sortTrashNewestFirst(kept)
	if limits.maxItems != trashNoLimit && len(kept) > limits.maxItems {
		kept = kept[:limits.maxItems]
	}
	return kept
}

// GetTrashItems returns the trash newest-first, without pruning.
//
// Reads stay read-only so a plain GET never writes to disk; expiry is applied
// at startup and on every write instead. An item a few minutes past its cutoff
// may therefore still be listed, which is harmless — it is still restorable.
func (fs *FileStore) GetTrashItems() []TrashedBookmark {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()

	trash := fs.readTrashDataLocked()
	// Never nil: the JSON handler would emit `null`, and a client doing
	// `items.length` on that throws rather than showing an empty trash.
	items := make([]TrashedBookmark, 0, len(trash.Items))
	items = append(items, trash.Items...)
	sortTrashNewestFirst(items)
	return items
}

// AddTrashedBookmarks records deleted bookmarks. A bulk delete arrives as one
// call so the file is written once rather than once per bookmark.
func (fs *FileStore) AddTrashedBookmarks(entries []TrashedBookmark) error {
	if len(entries) == 0 {
		return nil
	}

	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return err
	}
	now := time.Now()
	for _, entry := range entries {
		// The empty-bookmark guard only applies to bookmark entries. A page or
		// category entry carries no Bookmark at all, and would otherwise be
		// dropped here without a word.
		if trashKindOf(entry) == TrashKindBookmark &&
			strings.TrimSpace(entry.Bookmark.URL) == "" && strings.TrimSpace(entry.Bookmark.Name) == "" {
			continue
		}
		if entry.ID == "" {
			entry.ID = generateTrashID()
		}
		if entry.DeletedAt == 0 {
			entry.DeletedAt = now.UnixMilli()
		}
		// Unknown (a row deleted from another page): the restore puts it last.
		if entry.Index < 0 {
			entry.Index = -1
		}
		trash.Items = append(trash.Items, entry)
	}
	trash.Items = pruneTrashItems(trash.Items, now, fs.trashLimitsLocked())
	return fs.saveTrashDataLocked(trash)
}

// ReturnTrashItem puts back an item that was taken for a restore that did not
// happen. Nothing is pruned: the item may just have passed its days, and adding
// it like a new one dropped it.
func (fs *FileStore) ReturnTrashItem(item TrashedBookmark) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return err
	}
	trash.Items = append(trash.Items, item)
	return fs.saveTrashDataLocked(trash)
}

// TakeTrashItem removes an item from the trash and returns it, so the caller can
// write it back onto its page.
//
// Taking and restoring are deliberately separate: restoring touches
// bookmarks-N.json, which is guarded by the same mutex this method holds. Doing
// both here would either deadlock or force the bookmark write to bypass the
// normal store path.
func (fs *FileStore) TakeTrashItem(id string) (TrashedBookmark, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return TrashedBookmark{}, err
	}
	for i, item := range trash.Items {
		if item.ID != id {
			continue
		}
		trash.Items = append(trash.Items[:i:i], trash.Items[i+1:]...)
		if err := fs.saveTrashDataLocked(trash); err != nil {
			return TrashedBookmark{}, err
		}
		return item, nil
	}
	return TrashedBookmark{}, ErrTrashItemNotFound
}

// DeleteTrashItem removes a single item permanently.
func (fs *FileStore) DeleteTrashItem(id string) error {
	_, err := fs.TakeTrashItem(id)
	return err
}

// EmptyTrash discards every item permanently and reports how many went.
func (fs *FileStore) EmptyTrash() (int, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	trash := fs.readTrashDataLocked()
	count := len(trash.Items)
	if count == 0 {
		return 0, nil
	}
	trash.Items = []TrashedBookmark{}
	if err := fs.saveTrashDataLocked(trash); err != nil {
		return 0, err
	}
	return count, nil
}

// PruneTrash applies retention and reports how many items it dropped. Called at
// startup, where an instance that has been off for a month is the case that
// matters — nothing else would expire those items, since expiry otherwise rides
// along with writes.
func (fs *FileStore) PruneTrash() (int, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	// Writes refuse a damaged file, so it is set aside here: left in place, no
	// page could be deleted again and no bookmark reached the trash.
	var whole TrashData
	if err := readStateFile(fs.trashFile(), logComponentStore, &whole); err != nil {
		return 0, err
	}
	trash, err := fs.readTrashDataForWriteLocked()
	if err != nil {
		return 0, err
	}
	before := len(trash.Items)
	trash.Items = pruneTrashItems(trash.Items, time.Now(), fs.trashLimitsLocked())
	removed := before - len(trash.Items)
	if removed == 0 {
		return 0, nil
	}
	if err := fs.saveTrashDataLocked(trash); err != nil {
		return 0, err
	}
	return removed, nil
}
