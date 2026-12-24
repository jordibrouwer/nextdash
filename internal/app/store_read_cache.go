package app

import (
	"encoding/json"
	"maps"
	"os"
	"slices"
)

// storeReadCache holds in-memory copies of frequently read JSON files so the
// dashboard shell and API handlers do not re-read and unmarshal from disk on
// every request. Invalidated on any data mutation (noteDataMutation).
type storeReadCache struct {
	settings       Settings
	settingsOK     bool
	pages          []Page
	pagesOK        bool
	bookmarks      map[int][]Bookmark
	categories     map[int][]Category
	allBookmarks   []Bookmark
	allBookmarksOK bool
	finders        []Finder
	findersOK      bool
	colors         ColorTheme
	colorsOK       bool
	pageOrder      []int
	pageOrderOK    bool
	revision       string
	revisionOK     bool
	// pageRevs is each page's revision as the last write left it, so a write
	// that does not move it (an open, a check) files no history without the
	// page being read again first (page_history.go).
	pageRevs map[int]string
}

func newStoreReadCache() storeReadCache {
	return storeReadCache{
		bookmarks:  make(map[int][]Bookmark),
		categories: make(map[int][]Category),
		pageRevs:   make(map[int]string),
	}
}

func (fs *FileStore) ensureReadCacheMaps() {
	if fs.readCache.bookmarks == nil {
		fs.readCache.bookmarks = make(map[int][]Bookmark)
	}
	if fs.readCache.categories == nil {
		fs.readCache.categories = make(map[int][]Category)
	}
	if fs.readCache.pageRevs == nil {
		fs.readCache.pageRevs = make(map[int]string)
	}
}

func (fs *FileStore) InvalidateReadCache() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	fs.invalidateReadCache()
}

// ReplaceDataFiles runs a restore's file writes under the store lock and drops
// the read caches after, so no store write can interleave with it: a click
// that read a page before the restore cannot write it back after.
func (fs *FileStore) ReplaceDataFiles(write func() error) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	defer fs.invalidateReadCache()
	// The files change under the generation counter's feet; without the bump a
	// cache keyed on it (the health report) keeps serving pre-restore data.
	fs.dataGeneration++
	return write()
}

func (fs *FileStore) invalidateReadCache() {
	fs.readCache = newStoreReadCache()
}

// noteDataMutation invalidates the cache after a write. pageID narrows it to
// that page's bookmarks/categories when the write cannot have touched
// anything else; pass 0 for a write whose scope isn't a single page (settings,
// colors, finders, page order, page create/delete) to invalidate everything,
// matching the old behavior.
//
// allBookmarks, pages and page order stay cleared unconditionally even for a
// scoped write: GetPages() derives the list from bookmarks-N.json files on
// disk (see getPages), and GetAllBookmarks() aggregates every page, so a
// single page's write can change what either of those report. Only the
// per-page bookmarks/categories entries for *other* pages are the ones a
// scoped write can safely leave alone.
func (fs *FileStore) noteDataMutation(pageID int) {
	/*
		Bumped first, and for every write.

		This is the one place every mutation passes through, which is what
		makes it the right place to count them: a cache elsewhere in the
		program -- the health report is the one that needed it -- can hold the
		generation it was built from and know it is stale without every write
		path having to remember to say so. Invalidating from the call sites was
		the other option, and adding a bookmark was already the path that
		forgot.
	*/
	fs.dataGeneration++
	if pageID <= 0 {
		fs.invalidateReadCache()
		return
	}
	fs.readCache.allBookmarksOK = false
	fs.readCache.pagesOK = false
	fs.readCache.pageOrderOK = false
	fs.readCache.revisionOK = false
	delete(fs.readCache.bookmarks, pageID)
	delete(fs.readCache.categories, pageID)
	delete(fs.readCache.pageRevs, pageID)
}

func (fs *FileStore) writeStoreJSONFile(path string, v any, pageID int) error {
	if demoMode() {
		if page, ok := pageFileValue(v); ok {
			if err := demoCheckPageWrite(path, page); err != nil {
				return err
			}
		}
		v = withoutNewDemoChecks(path, v)
	}
	fs.notePageRevBeforeWriteLocked(path)
	filed := fs.pageHistoryBeforeWriteLocked(path, v)
	if err := writeIndentJSONFile(path, v); err != nil {
		return err
	}
	fs.noteDataMutation(pageID)
	if filed != nil {
		filed()
	}
	return nil
}

// cloneSettings gives a caller its own maps, slices and pointed-to structs.
// Settings is a value, but those fields are references: handed out from the
// read cache as-is, one handler writing DockerBookmarkLinks[name] while
// another encodes the same map for GET /api/settings is Go's fatal
// "concurrent map iteration and map write", which recover cannot catch.
// TestCloneSettingsSharesNoReferences fails when a new reference field is
// added to Settings without a line here.
func cloneSettings(in Settings) Settings {
	out := in
	out.LinkPreviewParts = slices.Clone(in.LinkPreviewParts)
	out.CategorySortModes = cloneNestedMap(in.CategorySortModes)
	out.ThemeSurfacePrefs = maps.Clone(in.ThemeSurfacePrefs)
	out.FavoriteThemes = slices.Clone(in.FavoriteThemes)
	out.CategorySpreads = cloneNestedMap(in.CategorySpreads)
	out.SmartAddedPageIds = slices.Clone(in.SmartAddedPageIds)
	out.SmartTodayPageIds = slices.Clone(in.SmartTodayPageIds)
	out.SmartRecentPageIds = slices.Clone(in.SmartRecentPageIds)
	out.SmartStalePageIds = slices.Clone(in.SmartStalePageIds)
	out.SmartMostUsedPageIds = slices.Clone(in.SmartMostUsedPageIds)
	out.Collections = slices.Clone(in.Collections)
	out.CollectionColumns = maps.Clone(in.CollectionColumns)
	out.CollectionVisibleOn = maps.Clone(in.CollectionVisibleOn)
	out.TagColors = maps.Clone(in.TagColors)
	out.CertWarnByHost = maps.Clone(in.CertWarnByHost)
	out.DomainExpiryManual = maps.Clone(in.DomainExpiryManual)
	out.TagRules = slices.Clone(in.TagRules)
	out.DismissedTagSuggestions = slices.Clone(in.DismissedTagSuggestions)
	out.ThemeIconStyling = maps.Clone(in.ThemeIconStyling)
	out.DockerHiddenContainers = slices.Clone(in.DockerHiddenContainers)
	out.QuickLaunchHidden = slices.Clone(in.QuickLaunchHidden)
	out.QuickLaunchAdded = slices.Clone(in.QuickLaunchAdded)
	out.DiscoveryIgnored = slices.Clone(in.DiscoveryIgnored)
	out.DockerWebUIs = maps.Clone(in.DockerWebUIs)
	out.DockerBookmarkLinks = maps.Clone(in.DockerBookmarkLinks)
	out.DockerContainerIcons = maps.Clone(in.DockerContainerIcons)
	out.DockerNotifyMuted = slices.Clone(in.DockerNotifyMuted)
	out.UnraidServers = slices.Clone(in.UnraidServers)
	out.DockerAutoUpdate = slices.Clone(in.DockerAutoUpdate)
	out.ActivityChannels = slices.Clone(in.ActivityChannels)
	out.MaintenanceWindows = slices.Clone(in.MaintenanceWindows)
	out.QuietHours = slices.Clone(in.QuietHours)
	out.QuietHoursAllow = slices.Clone(in.QuietHoursAllow)
	out.SavedSearches = slices.Clone(in.SavedSearches)
	out.SearchPicks = slices.Clone(in.SearchPicks)
	out.BmViewColumns = slices.Clone(in.BmViewColumns)
	out.BmViewRailBlocks = slices.Clone(in.BmViewRailBlocks)
	if in.HolidayLook != nil {
		hl := *in.HolidayLook
		hl.Previous = maps.Clone(hl.Previous)
		out.HolidayLook = &hl
	}
	if in.LookMigration != nil {
		lm := *in.LookMigration
		out.LookMigration = &lm
	}
	if in.DiscoverabilityState != nil {
		ds := *in.DiscoverabilityState
		ds.TipsShownAt = slices.Clone(ds.TipsShownAt)
		ds.SeenTips = slices.Clone(ds.SeenTips)
		ds.SeenSettingPromos = slices.Clone(ds.SeenSettingPromos)
		ds.Bell = cloneBellRecords(ds.Bell)
		out.DiscoverabilityState = &ds
	}
	return out
}

// cloneBellRecords copies the map, the marks and their id slices, so a caller
// changing the copy cannot reach the cached original.
func cloneBellRecords(in map[string]BellRecord) map[string]BellRecord {
	if in == nil {
		return nil
	}
	out := make(map[string]BellRecord, len(in))
	for id, rec := range in {
		out[id] = BellRecord{Read: cloneBellMark(rec.Read), No: cloneBellMark(rec.No)}
	}
	return out
}

func cloneBellMark(in *BellMark) *BellMark {
	if in == nil {
		return nil
	}
	m := *in
	m.IDs = slices.Clone(in.IDs)
	return &m
}

func cloneNestedMap[V any](in map[string]map[string]V) map[string]map[string]V {
	if in == nil {
		return nil
	}
	out := make(map[string]map[string]V, len(in))
	for k, v := range in {
		out[k] = maps.Clone(v)
	}
	return out
}

func cloneBookmarks(in []Bookmark) []Bookmark {
	if len(in) == 0 {
		return []Bookmark{}
	}
	out := make([]Bookmark, len(in))
	copy(out, in)
	return out
}

func cloneCategories(in []Category) []Category {
	if len(in) == 0 {
		return []Category{}
	}
	out := make([]Category, len(in))
	copy(out, in)
	for i := range out {
		if len(out[i].Dividers) > 0 {
			out[i].Dividers = append([]CategoryDivider(nil), out[i].Dividers...)
		}
	}
	return out
}

func clonePages(in []Page) []Page {
	if len(in) == 0 {
		return []Page{}
	}
	out := make([]Page, len(in))
	copy(out, in)
	return out
}

func cloneFinders(in []Finder) []Finder {
	if len(in) == 0 {
		return []Finder{}
	}
	out := make([]Finder, len(in))
	copy(out, in)
	return out
}

func clonePageOrder(in []int) []int {
	if len(in) == 0 {
		return []int{}
	}
	out := make([]int, len(in))
	copy(out, in)
	return out
}

/*
DataGeneration reports how many writes this store has seen.

Compared for equality by callers that cache something derived from the data;
the value itself carries no meaning and is not persisted, so it starts at nought
again on a restart -- which is correct, because the caches that read it start
empty then too.
*/
func (fs *FileStore) DataGeneration() uint64 {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()
	return fs.dataGeneration
}

/*
withoutNewDemoChecks keeps a page write in the demo from switching checking
on: a bookmark may keep the Periodic or Monitor it already had on disk, and
loses any it did not have. The seeded monitors, whose history is a picture the
demo shows, keep theirs on any page: moved, they are new to the other page's
file. Here, where every page write passes, rather than in each handler
that can set it. The demo checks no site either way; this is what keeps the
switches honest.
*/
func withoutNewDemoChecks(path string, v any) any {
	page, ok := pageFileValue(v)
	if !ok {
		return v
	}
	had := map[string][2]bool{}
	if data, err := os.ReadFile(path); err == nil {
		var before PageWithBookmarks
		if json.Unmarshal(data, &before) == nil {
			for _, b := range before.Bookmarks {
				had[canonicalBookmarkURLKey(b.URL)] = [2]bool{b.CheckStatus, b.Monitor}
			}
		}
	}
	bookmarks := make([]Bookmark, len(page.Bookmarks))
	copy(bookmarks, page.Bookmarks)
	for i := range bookmarks {
		prior := had[canonicalBookmarkURLKey(bookmarks[i].URL)]
		bookmarks[i].CheckStatus = bookmarks[i].CheckStatus && prior[0]
		bookmarks[i].Monitor = bookmarks[i].Monitor && (prior[1] || demoSeedMonitors(bookmarks[i].URL))
	}
	page.Bookmarks = bookmarks
	return page
}

// pageFileValue is v as a page file, if it is one.
func pageFileValue(v any) (PageWithBookmarks, bool) {
	switch typed := v.(type) {
	case PageWithBookmarks:
		return typed, true
	case *PageWithBookmarks:
		return *typed, true
	}
	return PageWithBookmarks{}, false
}
