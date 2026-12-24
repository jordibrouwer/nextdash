package app

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

func extractPageIDFromCategoriesFilename(filename string) (int, bool) {
	if !strings.HasPrefix(filename, "categories-") || !strings.HasSuffix(filename, ".json") {
		return 0, false
	}
	numberPart := strings.TrimPrefix(strings.TrimSuffix(filename, ".json"), "categories-")
	pageID, err := strconv.Atoi(numberPart)
	if err != nil || pageID <= 0 {
		return 0, false
	}
	return pageID, true
}

// validateBookmarkURL checks scheme and optionally blocks private/loopback hosts.
func validateBookmarkURL(bookmarkURL string, allowLocal bool) error {
	if bookmarkURL == "" {
		return nil // Allow empty URLs
	}
	return validateHTTPURL(bookmarkURL, allowLocal)
}

// sanitizeImportedBookmarkFile removes bookmarks with disallowed URLs from an import payload.
func sanitizeImportedBookmarkFile(content []byte, allowLocal bool) ([]byte, int, error) {
	var page PageWithBookmarks
	if err := json.Unmarshal(content, &page); err != nil {
		return nil, 0, err
	}
	if len(page.Bookmarks) == 0 {
		return content, 0, nil
	}

	filtered := make([]Bookmark, 0, len(page.Bookmarks))
	skipped := 0
	for _, bookmark := range page.Bookmarks {
		if err := validateBookmarkURL(bookmark.URL, allowLocal); err != nil {
			skipped++
			continue
		}
		bookmark.Icon = sanitizeBookmarkIcon(bookmark.Icon)
		filtered = append(filtered, bookmark)
	}

	page.Bookmarks = filtered
	out, err := json.MarshalIndent(page, "", "  ")
	if err != nil {
		return nil, skipped, err
	}
	return out, skipped, nil
}

type stagedImportFile struct {
	filename string
	content  []byte
	// open, when set, stands in for content: a capture read out of the archive
	// only when it is written, so a restore does not hold every one at once.
	open func() (io.ReadCloser, error)
}

func normalizeImportFilename(filename string) string {
	return strings.ReplaceAll(filename, "\\", "/")
}

// allowLocalBookmarksFromSettingsJSON mirrors GetSettings defaulting when the key is absent.
func allowLocalBookmarksFromSettingsJSON(content []byte) (bool, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(content, &raw); err != nil {
		return false, err
	}
	if _, ok := raw["allowLocalBookmarks"]; !ok {
		return true, nil
	}
	var settings Settings
	if err := json.Unmarshal(content, &settings); err != nil {
		return false, err
	}
	return settings.AllowLocalBookmarks, nil
}

func resolveImportAllowLocalBookmarks(staged []stagedImportFile, fallback bool) bool {
	for _, item := range staged {
		if item.filename != "settings.json" {
			continue
		}
		allowLocal, err := allowLocalBookmarksFromSettingsJSON(item.content)
		if err != nil {
			logWarn(logComponentStore, "settings.json could not be read for allowLocalBookmarks (%v); the safe default applies", err)
			return fallback
		}
		return allowLocal
	}
	return fallback
}

type preparedImportFile struct {
	relPath string // path relative to data/ (e.g. settings.json, icons/foo.png)
	content []byte
	open    func() (io.ReadCloser, error) // as on stagedImportFile
}

/*
dataFilePolicy is what a backup and a restore do with one named file in the
data directory.

The lists this replaces were kept by hand -- what a backup may carry, what a
restore removes when an archive omits it, which files are credentials, which
are 0600 -- and a feature that added a file had to remember all four. The
Containers view did not, and its update choices and token were in no backup.
TestEveryDataFileHasABackupPolicy now fails for a file nobody decided about.
*/
type dataFilePolicy int

const (
	// Not carried: rebuilt on its own, bound to this host, or a log.
	dataNever dataFilePolicy = iota
	// Not carried, and removed on restore so it is rebuilt against the
	// restored data rather than describing the old.
	dataCache
	// Carried, and replaced wholesale: a restore removes it when the archive
	// does not have it.
	dataReplace
	// Carried, and left alone when an archive does not have it -- an archive
	// written before the feature existed must not take its data with it.
	dataKeep
	// Carried unless BackupExcludeSecrets; restored 0600; left alone when
	// absent, which is also what an archive made with secrets excluded is.
	dataSecret
)

var dataFiles = map[string]dataFilePolicy{
	"settings.json":           dataReplace,
	"colors.json":             dataReplace,
	"pages.json":              dataReplace,
	"inbox.json":              dataReplace,
	"favicon.ico":             dataReplace,
	"favicon.png":             dataReplace,
	"favicon.jpg":             dataReplace,
	"favicon.gif":             dataReplace,
	"font.woff":               dataReplace,
	"font.woff2":              dataReplace,
	"font.ttf":                dataReplace,
	"font.otf":                dataReplace,
	".custom-themes-reset-v1": dataReplace, // migration marker (FileStore.customThemesMigrationMarker)

	"finders.json": dataKeep, // predates the finders feature in archives
	// Uptime samples for monitored bookmarks. Unlike the caches these cannot
	// be recomputed: a 30-day window takes 30 days to earn back.
	"health-history.json": dataKeep,
	// Earlier arrangements of each page: they describe the pages a restore replaces.
	"layout-history.json": dataCache,
	// The same for the earlier states of their links, a folder of snapshots
	// (page_history.go): never carried, removed whole on restore.
	pageHistoryDirName: dataCache,
	// Deleted bookmarks still inside their 30 days; dropping them would empty
	// the one place they still existed.
	"trash.json": dataKeep,
	// Left out one at a time, each for a reason that held alone -- a trend
	// re-records daily, a feed re-polls -- and together a restored install
	// that had to earn back weeks of history. health-trend needs three days
	// before its chart appears at all.
	"health-trend.json": dataKeep,
	"feeds.json":        dataKeep,
	"feed-watches.json": dataKeep,
	"feed-stats.json":   dataKeep,
	"inbox-stats.json":  dataKeep,
	"usage-stats.json":  dataKeep,
	// Of the containers on this host, like the Glances history.
	"docker-usage-days.json": dataKeep,
	"site-news.json":         dataKeep,
	// Days that are over: the ledger is never filled in afterwards.
	"streaks.json": dataKeep,
	// The addresses there were at the first-start choice, which settings.json
	// holds the moment of. Of no use beside another install's bookmarks.
	"first-start.json": dataReplace,
	// Holds the VAPID private key next to every device's keys: together they
	// send pushes to those devices, so it travels and is restored as a secret.
	"push-subscriptions.json": dataSecret,
	// Notices held for the quiet hours, and the outages still being reminded
	// about: both are of this moment, and a restore must not bring back a night
	// that is already over.
	"notify-held.json": dataNever,
	"notify-open.json": dataNever,
	// Which images are held, and which update was skipped.
	// Glances: the settings travel with a restore; the recorded history and the
	// incident log are of this install and take a month to earn back.
	"glances.json":           dataReplace,
	"glances-history.json":   dataKeep,
	"glances-incidents.json": dataKeep,
	"glances-forecast.json":  dataNever, // which filling disks were announced from here
	"unraid-events.json":     dataKeep,
	"docker-updates.json":    dataKeep,
	"docker-hosts.json":      dataKeep, // the remote hosts; an older archive has none and must not wipe them. Certificates are in docker-secrets.json
	"status-page.json":       dataKeep,

	/*
	 * Credentials, at the owner's explicit instruction.
	 *
	 * Import tokens, the keys and passwords a health check sends, the keys
	 * outgoing deliveries are signed with, and the GitHub token the container
	 * changelogs are fetched with. Including them makes a restore complete;
	 * it also makes every backup file a secret in its own right, since a ZIP
	 * has no permissions to carry the 0600 these have on disk.
	 */
	"sources.json":            dataSecret,
	"health-credentials.json": dataSecret,
	"webhooks.json":           dataSecret,
	"docker-secrets.json":     dataSecret,
	"web-search-secrets.json": dataSecret,
	"unraid-secrets.json":     dataSecret,
	"ai-secrets.json":         dataSecret,
	"ai-conversations.json":   dataKeep,
	"glances-secrets.json":    dataSecret,

	"preview-cache.json":    dataCache,
	"health-cache.json":     dataCache,
	"tag-lookup-cache.json": dataCache,

	"docker-bind-sizes.json":     dataNever, // measured from this host's disks
	"status-page-secrets.json":   dataNever, // the link's token: a restore makes a new link
	"docker-events.json":         dataNever, // this host's container timeline
	"compose-down.json":          dataNever, // what a stack that was taken down ran from, on this host
	"compose-applied.json":       dataNever, // which compose file text was last applied on this host
	"discovery.json":             dataNever, // this host's containers: what was seen, proposed and found
	"docker-update-history.json": dataNever, // rollbacks name this host's image ids
	"digest.json":                dataNever, // last week's digest; without it the next tick only records the slot
	"activity.log":               dataNever,
	"server.log":                 dataNever,
}

// glancesHostFileRe is the record of a Glances host other than the first
// (glances_host.go): of this install, like the first one's.
var glancesHostFileRe = regexp.MustCompile(`^glances-(history|incidents)-[a-z0-9-]+\.json$`)

// glancesHostForecastFileRe is such a host's glances-forecast.json.
var glancesHostForecastFileRe = regexp.MustCompile(`^glances-forecast-[a-z0-9-]+\.json$`)

// dockerHostUpdatesFileRe is a remote Docker host's check results: what that
// host's images were at the last look, of this install and no use after a restore.
var dockerHostUpdatesFileRe = regexp.MustCompile(`^docker-updates-d_[0-9a-f]{12}\.json$`)

func dataFilePolicyOf(relPath string) (dataFilePolicy, bool) {
	policy, ok := dataFiles[relPath]
	if !ok && glancesHostFileRe.MatchString(relPath) {
		return dataKeep, true
	}
	if !ok && glancesHostForecastFileRe.MatchString(relPath) {
		return dataNever, true
	}
	if !ok && dockerHostUpdatesFileRe.MatchString(relPath) {
		return dataNever, true
	}
	return policy, ok
}

func isImportRootImage(filename string) bool {
	if strings.Contains(filename, "/") {
		return false
	}
	validImageExtensions := []string{".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp"}
	for _, ext := range validImageExtensions {
		if strings.HasSuffix(filename, ext) {
			return true
		}
	}
	return false
}

// canonicalDataAssetPath is the canonical path under data/ for bookmark icons and backup ZIP entries.
// Legacy root-level images (data/foo.png) map to icons/foo.png so backup/import round-trips stay stable.
func canonicalDataAssetPath(filename string) string {
	filename = normalizeImportFilename(filename)
	if strings.HasPrefix(filename, "icons/") || strings.HasPrefix(filename, "favicon.") {
		return filename
	}
	if isImportRootImage(filename) {
		return "icons/" + filepath.Base(filename)
	}
	return filename
}

func importDataRelPath(filename string) string {
	return canonicalDataAssetPath(filename)
}

func isLegacyRootImagePath(relPath string) bool {
	relPath = normalizeImportFilename(relPath)
	return !strings.Contains(relPath, "/") && isImportRootImage(relPath)
}

func shouldSkipBackupRootImageDuplicate(dataDir, relPath string) bool {
	if !isLegacyRootImagePath(relPath) {
		return false
	}
	canonical := filepath.FromSlash(canonicalDataAssetPath(relPath))
	if _, err := os.Stat(filepath.Join(dataDir, canonical)); err == nil {
		return true
	}
	return false
}

func mergePreparedImports(prepared []preparedImportFile) []preparedImportFile {
	indexByPath := make(map[string]int, len(prepared))
	out := make([]preparedImportFile, 0, len(prepared))
	for _, file := range prepared {
		key := filepath.ToSlash(file.relPath)
		if idx, ok := indexByPath[key]; ok {
			out[idx] = file
			continue
		}
		indexByPath[key] = len(out)
		out = append(out, file)
	}
	return out
}

func prepareImportFromStaged(staged []stagedImportFile, allowLocal bool) ([]preparedImportFile, map[int][]Category, int, error) {
	categories := make(map[int][]Category)
	prepared := make([]preparedImportFile, 0, len(staged))
	skippedBookmarks := 0

	for _, item := range staged {
		filename := item.filename
		content := item.content

		if pageID, ok := extractPageIDFromCategoriesFilename(filename); ok {
			var cats []Category
			if err := json.Unmarshal(content, &cats); err != nil {
				return nil, nil, 0, fmt.Errorf("invalid categories JSON in file: %s", filename)
			}
			categories[pageID] = cats
			continue
		}

		if _, ok := parseBookmarkPageIDFromFilename(filepath.Base(filename)); ok {
			sanitized, skipped, err := sanitizeImportedBookmarkFile(content, allowLocal)
			if err != nil {
				return nil, nil, 0, fmt.Errorf("invalid bookmarks JSON in file: %s", filename)
			}
			content = sanitized
			skippedBookmarks += skipped
		}

		prepared = append(prepared, preparedImportFile{
			relPath: importDataRelPath(filename),
			content: content,
			open:    item.open,
		})
	}

	return mergePreparedImports(prepared), categories, skippedBookmarks, nil
}

// mergeImportCategoriesIntoPrepared embeds standalone categories-*.json payloads into
// matching bookmarks-*.json files before commit so a failed post-commit category save
// cannot leave bookmarks committed without their categories.
func mergeImportCategoriesIntoPrepared(prepared []preparedImportFile, categoriesByPage map[int][]Category) ([]preparedImportFile, map[int][]Category) {
	if len(categoriesByPage) == 0 {
		return prepared, categoriesByPage
	}

	remaining := make(map[int][]Category, len(categoriesByPage))
	for pageID, cats := range categoriesByPage {
		remaining[pageID] = cats
	}

	for i, file := range prepared {
		pageID, ok := parseBookmarkPageIDFromFilename(filepath.Base(file.relPath))
		if !ok {
			continue
		}
		cats, hasCats := remaining[pageID]
		if !hasCats {
			continue
		}

		var pageWithBookmarks PageWithBookmarks
		if err := json.Unmarshal(file.content, &pageWithBookmarks); err != nil {
			logWarn(logComponentImport, "%s holds unreadable bookmark JSON (%v); its categories were left as they were", file.relPath, err)
			continue
		}
		pageWithBookmarks.Categories = cats
		data, err := json.MarshalIndent(pageWithBookmarks, "", "  ")
		if err != nil {
			logWarn(logComponentImport, "the merged categories for %s could not be written back (%v); that page was left as it was", file.relPath, err)
			continue
		}
		prepared[i].content = data
		delete(remaining, pageID)
	}

	return prepared, remaining
}

/*
withLeftoverCategoryPages turns the categories that found no bookmark file to
join into a page file of their own, as SaveCategoriesByPage makes one: named
"Page N", with no bookmarks.

A page whose file is in the archive but could not be read is left out. A fresh
file over it would drop its bookmarks; the store refused it as well.
*/
func withLeftoverCategoryPages(prepared []preparedImportFile, leftover map[int][]Category) []preparedImportFile {
	for pageID, cats := range leftover {
		if len(cats) == 0 || importHasPageFile(prepared, pageID) {
			continue
		}
		for i := range cats {
			cats[i] = foldCategoryIcon(cats[i])
			cats[i].Name = clampEntityName(cats[i].Name)
			cats[i].View = normalizeCategoryView(cats[i].View)
			cats[i].Dividers = normalizeCategoryDividers(cats[i].Dividers)
		}
		data, err := json.MarshalIndent(PageWithBookmarks{
			Page:       Page{ID: pageID, Name: fmt.Sprintf("Page %d", pageID)},
			Categories: cats,
			Bookmarks:  []Bookmark{},
		}, "", "  ")
		if err != nil {
			logWarn(logComponentImport, "the categories of page %d could not be written (%v); they were left out", pageID, err)
			continue
		}
		prepared = append(prepared, preparedImportFile{relPath: fmt.Sprintf("bookmarks-%d.json", pageID), content: data})
	}
	return prepared
}

func importHasPageFile(prepared []preparedImportFile, pageID int) bool {
	for _, file := range prepared {
		if id, ok := parseBookmarkPageIDFromFilename(filepath.Base(file.relPath)); ok && id == pageID {
			return true
		}
	}
	return false
}

func importIconBasenames(prepared []preparedImportFile) map[string]bool {
	names := make(map[string]bool)
	for _, file := range prepared {
		rel := filepath.ToSlash(file.relPath)
		if strings.HasPrefix(rel, "icons/") {
			names[strings.TrimPrefix(rel, "icons/")] = true
		}
	}
	return names
}

func importBookmarkFilenames(prepared []preparedImportFile) map[string]bool {
	names := make(map[string]bool)
	for _, file := range prepared {
		base := filepath.Base(file.relPath)
		if _, ok := parseBookmarkPageIDFromFilename(base); ok {
			names[base] = true
		}
	}
	return names
}

func preparedHasRelPath(prepared []preparedImportFile, relPath string) bool {
	relPath = filepath.ToSlash(relPath)
	for _, file := range prepared {
		if filepath.ToSlash(file.relPath) == relPath {
			return true
		}
	}
	return false
}

func removeImportOrphans(dataDir string, prepared []preparedImportFile) error {
	bookmarkNames := importBookmarkFilenames(prepared)
	iconNames := importIconBasenames(prepared)

	entries, err := os.ReadDir(dataDir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if _, ok := parseBookmarkPageIDFromFilename(name); ok {
			if !bookmarkNames[name] {
				if err := os.Remove(filepath.Join(dataDir, name)); err != nil {
					return err
				}
			}
		}
	}

	for name, policy := range dataFiles {
		switch policy {
		case dataReplace:
			if !preparedHasRelPath(prepared, name) {
				_ = os.Remove(filepath.Join(dataDir, name))
			}
		case dataCache:
			// RemoveAll: one of them is a folder (page-history).
			_ = os.RemoveAll(filepath.Join(dataDir, name))
		}
	}

	iconsDir := filepath.Join(dataDir, "icons")
	iconEntries, err := os.ReadDir(iconsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, entry := range iconEntries {
		if entry.IsDir() {
			continue
		}
		if !iconNames[entry.Name()] {
			if err := os.Remove(filepath.Join(iconsDir, entry.Name())); err != nil {
				return err
			}
		}
	}

	return nil
}

/*
importFileMode is the permission a restored file gets.

Most of the data directory is 0644 and always has been. Two files are not:
sources.json and health-credentials.json hold tokens, API keys and passwords,
and are written 0600 so that on a multi-user host the account next door cannot
read them. A restore that wrote them 0644 would undo that quietly — the file
would be back, and the protection would not.

A ZIP carries no permissions, so this is where they are put back rather than
where they are preserved.
*/
func importFileMode(relPath string) os.FileMode {
	if policy, _ := dataFilePolicyOf(relPath); policy == dataSecret {
		return 0600
	}
	// Not a secret, so it is in every backup, but private: ai_store writes it
	// 0600 and a restore must not leave it readable until the next chat.
	if relPath == "ai-conversations.json" {
		return 0600
	}
	if relPath == settingsFileName {
		return settingsFileMode
	}
	return 0644
}

func writePreparedImportStaging(stagingDataDir string, prepared []preparedImportFile) error {
	for _, file := range prepared {
		dest := filepath.Join(stagingDataDir, file.relPath)
		if err := os.MkdirAll(filepath.Dir(dest), 0755); err != nil {
			return err
		}
		if file.open != nil {
			if err := copyImportEntry(dest, file); err != nil {
				return err
			}
			continue
		}
		if err := os.WriteFile(dest, file.content, importFileMode(file.relPath)); err != nil {
			return err
		}
	}
	return nil
}

// copyImportEntry writes a file that is read out of the archive only now,
// held to importEntryLimit the way an entry read in full is: one byte past it
// is read so the overshoot shows, rather than a cut file being restored.
func copyImportEntry(dest string, file preparedImportFile) error {
	rc, err := file.open()
	if err != nil {
		return fmt.Errorf("could not read %s from backup: %w", file.relPath, err)
	}
	defer rc.Close()
	out, err := os.OpenFile(dest, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, importFileMode(file.relPath))
	if err != nil {
		return err
	}
	n, err := io.Copy(out, io.LimitReader(rc, importEntryLimit+1))
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return fmt.Errorf("could not read %s from backup: %w", file.relPath, err)
	}
	if n > importEntryLimit {
		return fmt.Errorf("%s is too large to restore from this backup", file.relPath)
	}
	return nil
}

func commitPreparedImport(dataDir string, prepared []preparedImportFile) error {
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return err
	}

	stagingRoot, err := os.MkdirTemp("", "nextdash-import-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stagingRoot)

	stagingDataDir := filepath.Join(stagingRoot, "data")
	if err := writePreparedImportStaging(stagingDataDir, prepared); err != nil {
		return err
	}

	// Every file is written beside its destination first, and only when all of
	// them are on disk is any renamed into place. Written and renamed one by
	// one, a full disk half-way left half the archive and half the old data,
	// with the orphan cleanup never run.
	type stagedFile struct{ tmp, dest string }
	staged := make([]stagedFile, 0, len(prepared))
	discard := func() {
		for _, f := range staged {
			_ = os.Remove(f.tmp)
		}
	}
	for _, file := range prepared {
		src := filepath.Join(stagingDataDir, file.relPath)
		dest := filepath.Join(dataDir, file.relPath)
		content, err := os.ReadFile(src)
		if err != nil {
			discard()
			return err
		}
		// With the mode set on an existing file too (WriteFile only sets it on create).
		tmp, err := stageFileBeside(dest, content, importFileMode(file.relPath))
		if err != nil {
			discard()
			return err
		}
		staged = append(staged, stagedFile{tmp: tmp, dest: dest})
	}
	dirs := map[string]bool{}
	for _, f := range staged {
		if err := os.Rename(f.tmp, f.dest); err != nil {
			discard()
			return err
		}
		dirs[filepath.Dir(f.dest)] = true
	}
	for dir := range dirs {
		syncDir(dir)
	}

	if err := removeImportOrphans(dataDir, prepared); err != nil {
		return err
	}

	return nil
}

// isValidImportFilename validates that the filename is safe and allowed for import
func (h *Handlers) isValidImportFilename(filename string) bool {
	// Prevent path traversal, but allow icons/ subdirectory
	if strings.Contains(filename, "..") {
		return false
	}
	if strings.Contains(filename, "\\") {
		return false
	}
	// Allow / only in the two directories a backup carries.
	if strings.Contains(filename, "/") &&
		!strings.HasPrefix(filename, "icons/") && !strings.HasPrefix(filename, archiveDirName+"/") {
		return false
	}

	// A named file is allowed when the register carries it.
	if policy, ok := dataFilePolicyOf(filename); ok {
		return policy != dataNever && policy != dataCache
	}

	// Check if it's a bookmarks file (bookmarks- followed by digits and .json)
	// The same test the store reads pages with: bookmarks-0.json passed a plain
	// Atoi, skipped the URL sanitizing, satisfied the "has pages" guard and then
	// had every real page removed as an orphan.
	if _, ok := parseBookmarkPageIDFromFilename(filename); ok {
		return true
	}

	// Check if it's a per-page categories file (categories-{page}.json)
	if _, ok := extractPageIDFromCategoriesFilename(filename); ok {
		return true
	}

	// Check if it's an image file in root data directory
	if !strings.Contains(filename, "/") {
		validImageExtensions := []string{".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp"}
		for _, ext := range validImageExtensions {
			if strings.HasSuffix(filename, ext) {
				return true
			}
		}
	}

	/*
	 * Local captures, which are the one thing here that cannot be re-fetched.
	 *
	 * A monolith capture is a copy of a page as it was; the page it came from
	 * may be gone. Any file under archives/ is carried, because a capture is a
	 * single HTML file whose name is the archive's own and whose extension it
	 * chose.
	 */
	if strings.HasPrefix(filename, archiveDirName+"/") {
		rest := strings.TrimPrefix(filename, archiveDirName+"/")
		return rest != "" && !strings.Contains(rest, "/")
	}

	// Check if it's an icon file (icons/ followed by filename with image extension)
	if strings.HasPrefix(filename, "icons/") {
		// Allow common image extensions
		validExtensions := []string{".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp"}
		for _, ext := range validExtensions {
			if strings.HasSuffix(filename, ext) {
				return true
			}
		}
	}

	return false
}

// Import handles the import of backup files
func (h *Handlers) Import(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	extendBackupDeadlines(w, true)

	// Ensure base data directory exists before writing imported files.
	dataDir := ResolveDataDir()
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		logError(logComponentImport, "the data directory could not be prepared, so the import stopped: %v", err)
		http.Error(w, "Failed to prepare data directory", http.StatusInternalServerError)
		return
	}

	/*
	 * Parse the form, buffering 32 MB of it in memory and spilling the rest to
	 * temp files.
	 *
	 * This argument is maxMemory, not a size limit -- it was 256 MB, which
	 * meant an icon-heavy backup was held in RAM in its entirety. How large the
	 * upload may be is decided once, by multipartBodyLimit in securityHeaders;
	 * this only decides how much of it sits in memory on the way past.
	 */
	err := r.ParseMultipartForm(32 << 20)
	if err != nil {
		logWarn(logComponentImport, "the uploaded file could not be read (%v); nothing was imported", err)
		http.Error(w, "Failed to parse form (backup may be too large)", http.StatusBadRequest)
		return
	}

	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		// A whole .zip under "file" is the other shape a client can send: the
		// old config unpacked the archive in the browser with JSZip, which is a
		// CDN dependency the dashboard does not carry. Unpack it here instead,
		// reusing the same staging the auto-backup restore uses so both paths
		// validate archives identically.
		if zipped := r.MultipartForm.File["file"]; len(zipped) == 1 {
			h.importFromZipUpload(w, r, dataDir, zipped[0])
			return
		}
		http.Error(w, "No files provided", http.StatusBadRequest)
		return
	}

	staged := make([]stagedImportFile, 0, len(files))
	for _, fileHeader := range files {
		filename := normalizeImportFilename(fileHeader.Filename)
		logDebug(logComponentImport, "staging %s", filename)

		if !h.isValidImportFilename(filename) {
			logWarn(logComponentImport, "%s was refused: that name is not one nextDash writes", filename)
			http.Error(w, fmt.Sprintf("Invalid filename: %s", filename), http.StatusBadRequest)
			return
		}

		file, err := fileHeader.Open()
		if err != nil {
			http.Error(w, "Failed to open file", http.StatusInternalServerError)
			return
		}
		content, err := io.ReadAll(file)
		closeErr := file.Close()
		if err != nil {
			http.Error(w, "Failed to read file", http.StatusInternalServerError)
			return
		}
		if closeErr != nil {
			http.Error(w, "Failed to process upload", http.StatusInternalServerError)
			return
		}

		if strings.HasSuffix(filename, ".json") && !json.Valid(content) {
			logWarn(logComponentImport, "%s does not hold valid JSON and was skipped", filename)
			http.Error(w, fmt.Sprintf("Invalid JSON content in file: %s", filename), http.StatusBadRequest)
			return
		}

		staged = append(staged, stagedImportFile{filename: filename, content: content})
	}

	skippedBookmarks, impErr := h.applyStagedImport(dataDir, staged)
	if impErr != nil {
		logError(logComponentImport, "the import did not finish: %v", impErr)
		http.Error(w, impErr.Error(), impErr.status())
		return
	}

	logInfo(logComponentImport, "import finished, %d bookmarks skipped", skippedBookmarks)
	logDataImport("backup_zip", len(staged), skippedBookmarks, r)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]any{
		"status":           "success",
		"skippedBookmarks": skippedBookmarks,
	})
}

// importError carries an HTTP status alongside the message so both the upload
// import and the restore-from-stored-backup paths can share applyStagedImport.
type importError struct {
	msg  string
	code int
}

func (e *importError) Error() string { return e.msg }
func (e *importError) status() int   { return e.code }

// applyStagedImport runs the shared import pipeline (prepare, merge categories,
// atomic commit, save categories) for a set of staged files. It returns the
// number of skipped bookmarks, or an *importError with an HTTP status.
func (h *Handlers) applyStagedImport(dataDir string, staged []stagedImportFile) (int, *importError) {
	allowLocalBookmarks := resolveImportAllowLocalBookmarks(staged, h.store.GetSettings().AllowLocalBookmarks)

	prepared, importedCategoriesByPage, skippedBookmarks, err := prepareImportFromStaged(staged, allowLocalBookmarks)
	if err != nil {
		return 0, &importError{msg: err.Error(), code: http.StatusBadRequest}
	}

	prepared, importedCategoriesByPage = mergeImportCategoriesIntoPrepared(prepared, importedCategoriesByPage)

	// Refuse an archive that carries no bookmark page at all. commitPreparedImport
	// treats every bookmarks-*.json that the archive does not name as an orphan and
	// deletes it, so a payload of unrelated-but-valid files (a stray settings.json,
	// a ZIP whose entries all failed the filename check) would silently wipe the
	// whole library and still answer 200. An import that replaces everything must
	// at least contain the everything it replaces.
	if len(importBookmarkFilenames(prepared)) == 0 {
		return 0, &importError{msg: "archive contains no bookmark pages", code: http.StatusBadRequest}
	}

	// Categories for a page the archive carries no bookmark file for travel in
	// the same commit as everything else. Saved afterwards, one that failed
	// answered 500 over data that had already been replaced.
	prepared = withLeftoverCategoryPages(prepared, importedCategoriesByPage)

	// A copy of what is about to be replaced, taken here because this is the one
	// path both the ZIP import and the auto-backup restore commit through.
	//
	// After every check rather than before: the backup prunes the rotation, so
	// one taken for an archive that is then refused spent a slot on nothing --
	// and three refused attempts replaced every older backup with copies of the
	// state someone was trying to recover from. Failure is logged and the
	// import proceeds — refusing to import because the safety copy could not be
	// written would leave someone stuck with no way forward and no way back.
	if err := h.writeSafetyBackup(); err != nil {
		logWarn(logComponentImport, "the safety backup could not be made (%v); the import went ahead without one", err)
	} else {
		logInfo(logComponentImport, "safety backup written before the data was replaced")
	}

	before := h.store.GetSettings()
	// Deferred so the early returns below run it too: a commit that failed
	// halfway has still replaced some files, and the caches derived from them
	// (health report, runtime settings, Unraid answers) would otherwise keep
	// describing the old data. Each step is a harmless reset when nothing changed.
	defer func() {
		h.invalidateHealthReportCache()
		applyRuntimeSettings(h.store.GetSettings())
		h.forgetUnraidAfterRestore(before, preparedHasRelPath(prepared, "unraid-secrets.json"))
		pruneDockerHostSecrets()
	}()
	// Under the store lock, so no bookmark write lands between the files, and
	// under settingsMu, so a settings save that read the old file before the
	// commit cannot write it back over the restored one after it.
	h.settingsMu.Lock()
	reloadGlances := holdGlancesFilesForRestore()
	err = h.store.ReplaceDataFiles(func() error { return commitPreparedImport(dataDir, prepared) })
	reloadGlances()
	if err != nil {
		h.settingsMu.Unlock()
		return 0, &importError{msg: fmt.Sprintf("commit failed: %v", err), code: http.StatusInternalServerError}
	}
	// A backup made without its secrets has them empty; restoring it keeps the
	// ones in use, as it keeps the secret files it does not carry.
	if after := h.store.GetSettings(); keepSettingsSecrets(&after, before) {
		if err := h.store.SaveSettings(after); err != nil {
			logWarn(logComponentImport, "the alert and archive secrets could not be kept (%v); set them again in Config", err)
		}
	}
	// The one-time migrations, now and not at the next start: by then they would
	// run over what the user changed after the restore. Most write settings.json
	// past the cache.
	if fs, ok := h.store.(*FileStore); ok {
		fs.initializeDefaultFiles()
		fs.InvalidateReadCache()
	}
	h.settingsMu.Unlock()

	return skippedBookmarks, nil
}

// forgetUnraidAfterRestore drops what belonged to the Unraid server before a
// restore: the tiles served its answers and the schema cached under the same
// id was used against the restored address. A key the backup did not carry
// stays on disk, so when the restored address is another one it is dropped,
// as a save in Config does, rather than sent there.
func (h *Handlers) forgetUnraidAfterRestore(before Settings, keyRestored bool) {
	after := h.store.GetSettings()
	oldBase := map[string]string{}
	for _, srv := range before.UnraidServers {
		oldBase[srv.ID] = srv.BaseURL
		forgetUnraidSchema(srv.ID)
	}
	for _, srv := range after.UnraidServers {
		forgetUnraidSchema(srv.ID)
		if base, ok := oldBase[srv.ID]; ok && base != srv.BaseURL && !keyRestored {
			if err := saveUnraidAPIKey(srv.ID, ""); err != nil {
				logWarn(logComponentImport, "the Unraid key of the previous address could not be dropped (%v)", err)
			}
		}
	}
	resetUnraidAnswers()
}

// keepSettingsSecrets fills the secrets redactSettingsSecrets empties from
// before, where after has none. It reports whether anything was filled.
func keepSettingsSecrets(after *Settings, before Settings) bool {
	changed := false
	keep := func(dst *string, src string) {
		if *dst == "" && src != "" {
			*dst = src
			changed = true
		}
	}
	keep(&after.ArchiveSaveAccessKey, before.ArchiveSaveAccessKey)
	keep(&after.ArchiveSaveSecret, before.ArchiveSaveSecret)
	keep(&after.MonitorNotifyPushoverToken, before.MonitorNotifyPushoverToken)
	keep(&after.MonitorNotifyPushoverUserKey, before.MonitorNotifyPushoverUserKey)
	keep(&after.MonitorNotifyURL, before.MonitorNotifyURL)
	keep(&after.CalendarIcsUrl, before.CalendarIcsUrl)
	return changed
}

// buildBackupZip assembles the full data-directory backup as a ZIP archive in memory.
// It is shared by the download handler (Backup) and the automatic backup scheduler so
// both produce identical archives.

/*
backupSkips reports what this install has chosen to leave out of a backup.

Read once per backup rather than per file: the settings do not change halfway
through a walk, and asking the store for every icon would be thousands of reads
for two booleans.

The filtering lives here and not in isValidImportFilename, which both the backup
and the import consult: leaving a file out of the ZIP is a choice about what to
write, while refusing it on the way back in would mean a backup that contains
archives could not restore them.
*/
type backupSkips struct {
	archives bool
	secrets  bool
}

func (s backupSkips) skip(relPath string) bool {
	if s.archives && strings.HasPrefix(relPath, archiveDirName+"/") {
		return true
	}
	policy, _ := dataFilePolicyOf(relPath)
	return s.secrets && policy == dataSecret
}

func (h *Handlers) buildBackupZip() ([]byte, error) {
	buf := new(bytes.Buffer)
	if err := h.writeBackupZip(buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

/*
stageBackupZip writes the archive to a temporary file in dir and returns its
path; the caller renames or removes it.

To disk, never to memory: with saved copies of pages an archive is hundreds of
megabytes, and a container held to less was killed while making it -- and again
at every start, because an overdue backup runs first thing.
*/
func (h *Handlers) stageBackupZip(dir string) (path string, err error) {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	file, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return "", err
	}
	defer func() {
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			_ = os.Remove(file.Name())
			path = ""
		}
	}()
	out := bufio.NewWriterSize(file, 64<<10)
	if err = h.writeBackupZip(out); err != nil {
		return "", err
	}
	if err = out.Flush(); err != nil {
		return "", err
	}
	if err = file.Chmod(0600); err != nil {
		return "", err
	}
	if err = file.Sync(); err != nil {
		return "", err
	}
	return file.Name(), nil
}

// writeBackupZip writes the archive of the data directory to out.
func (h *Handlers) writeBackupZip(out io.Writer) error {
	// Ensure base data directory exists so backup works on first run.
	dataDir := ResolveDataDir()
	settings := h.store.GetSettings()
	skips := backupSkips{
		archives: settings.BackupExcludeArchives,
		secrets:  settings.BackupExcludeSecrets,
	}
	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return err
	}

	// Create a new zip archive
	zipWriter := zip.NewWriter(out)

	// Walk through the data directory
	err := filepath.Walk(dataDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			// The data directory is live: a file listed a moment ago (a write's
			// temp file, a deleted icon) can be gone by now.
			if os.IsNotExist(err) && path != dataDir {
				return nil
			}
			return err
		}

		// A write in progress, this archive among them when the backup folder
		// lies inside the data directory.
		if !info.IsDir() && strings.HasPrefix(info.Name(), ".tmp-") {
			return nil
		}

		// Never include the auto-backup store itself (avoid backup-in-backup).
		if info.IsDir() {
			if info.Name() == autoBackupDirName && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			// Refused whole rather than a file at a time: an archive of a few
			// hundred captures is a few hundred pointless stats otherwise.
			// Compose file backups can hold secrets and belong to this host.
			// The allowlist already leaves them out; this saves the stats.
			if info.Name() == composeBackupsDir && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			if skips.archives && info.Name() == archiveDirName && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			// Cached preview media. isValidImportFilename already refuses it
			// one file at a time -- this only saves the stats, the same reason
			// archives above is refused whole. Never in a backup on purpose:
			// it is re-fetchable decoration capped at a couple of hundred
			// megabytes, and a restore heals it from the source URL the preview
			// cache still holds.
			if info.Name() == previewImageDirName && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			// Jellyfin posters: the same decoration, back from the server on
			// the next draw.
			if info.Name() == mediaImageDirName && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			// The app-icon set mirrors and their cached icons: all of it comes
			// back from the CDN, the same as cached previews.
			if info.Name() == iconSetsDirName && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			// The page history: a cache of states the restore would replace.
			if info.Name() == pageHistoryDirName && filepath.Dir(path) == dataDir {
				return filepath.SkipDir
			}
			return nil
		}

		// Create a relative path for the zip entry
		relPath, err := filepath.Rel(dataDir, path)
		if err != nil {
			return err
		}
		relPath = strings.ReplaceAll(relPath, "\\", "/")

		// finders.json is always written from the store snapshot below.
		if relPath == "finders.json" {
			return nil
		}

		// Only include files that are valid for import.
		// This keeps backup->import round-trips stable even when data/ contains
		// unrelated files (e.g. acme-account keys from reverse proxies).
		if !h.isValidImportFilename(relPath) {
			return nil
		}

		if shouldSkipBackupRootImageDuplicate(dataDir, relPath) {
			return nil
		}

		if skips.skip(relPath) {
			return nil
		}

		// The secrets inside settings.json (alert address, Pushover, archive
		// keys, iCal address) left with it whole: written redacted, as the
		// API hands them to a reader without the token.
		if skips.secrets && relPath == "settings.json" {
			redacted := h.store.GetSettings()
			redactSettingsSecrets(&redacted)
			body, err := json.MarshalIndent(redacted, "", "  ")
			if err != nil {
				return err
			}
			zipFile, err := zipWriter.Create(relPath)
			if err != nil {
				return err
			}
			_, err = zipFile.Write(body)
			return err
		}

		zipEntryPath := strings.ReplaceAll(canonicalDataAssetPath(relPath), "\\", "/")

		// Opened before its entry is made: a file deleted since the listing
		// leaves no empty entry behind and does not fail the backup.
		file, err := os.Open(path)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		zipFile, err := zipWriter.Create(zipEntryPath)
		if err != nil {
			_ = file.Close()
			return err
		}
		_, err = io.Copy(zipFile, file)
		closeErr := file.Close()
		if err != nil {
			return err
		}
		return closeErr
	})

	if err != nil {
		return err
	}

	// Also include per-page categories as dedicated files for compatibility.
	for _, page := range h.store.GetPages() {
		categories := h.store.GetCategoriesByPage(page.ID)
		categoriesData, err := json.MarshalIndent(categories, "", "  ")
		if err != nil {
			return err
		}
		entryName := fmt.Sprintf("categories-%d.json", page.ID)
		zipFile, err := zipWriter.Create(entryName)
		if err != nil {
			return err
		}
		if _, err := zipFile.Write(categoriesData); err != nil {
			return err
		}
	}

	finders := h.store.GetFinders()
	findersData, err := json.MarshalIndent(finders, "", "  ")
	if err != nil {
		return err
	}
	findersZip, err := zipWriter.Create("finders.json")
	if err != nil {
		return err
	}
	if _, err := findersZip.Write(findersData); err != nil {
		return err
	}

	// Close the zip writer
	if err := zipWriter.Close(); err != nil {
		return err
	}

	return nil
}

// Backup creates a zip file with all data from the data directory
// importFromZipUpload handles an /api/import upload that is a single .zip
// rather than the loose files the old config posted. It routes through the same
// staging and apply path as the auto-backup restore, so an archive is validated
// and written the same way regardless of which client sent it.
func (h *Handlers) importFromZipUpload(w http.ResponseWriter, r *http.Request, dataDir string, fh *multipart.FileHeader) {
	f, err := fh.Open()
	if err != nil {
		http.Error(w, "Failed to open file", http.StatusInternalServerError)
		return
	}
	defer f.Close()

	staged, err := h.stagedFilesFromZipReader(f, fh.Size)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if len(staged) == 0 {
		http.Error(w, "No files provided", http.StatusBadRequest)
		return
	}

	skipped, impErr := h.applyStagedImport(dataDir, staged)
	if impErr != nil {
		logError(logComponentImport, "the archive %q could not be restored: %v", fh.Filename, impErr)
		http.Error(w, impErr.Error(), impErr.status())
		return
	}

	logInfo(logComponentImport, "restored from the uploaded archive %q, %d bookmarks skipped", fh.Filename, skipped)
	logDataImport("backup_zip_import", len(staged), skipped, r)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"status": "success", "skippedBookmarks": skipped})
}

func (h *Handlers) Backup(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	extendBackupDeadlines(w, false)

	// Made whole on disk first, so a failure is still an error answer and the
	// length is known.
	path, err := h.stageBackupZip(autoBackupDir())
	if err != nil {
		logError(logComponentBackup, "the backup to download could not be made: %v", err)
		http.Error(w, "Failed to create backup", http.StatusInternalServerError)
		return
	}
	defer os.Remove(path)
	file, err := os.Open(path)
	if err != nil {
		http.Error(w, "Failed to create backup", http.StatusInternalServerError)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		http.Error(w, "Failed to create backup", http.StatusInternalServerError)
		return
	}

	// Set headers for file download
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment; filename=nextDash-backup.zip")
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))

	// Write the zip content to response
	_, _ = io.Copy(w, file)
}

// backupTransferTimeout is how long a backup may take to cross the wire. The
// server's own 30 s read and 60 s write limits are sized for API calls: a
// 120 MB backup over a 20 Mbit/s VPN was cut off half way.
const backupTransferTimeout = 15 * time.Minute

func extendBackupDeadlines(w http.ResponseWriter, read bool) {
	rc := http.NewResponseController(w)
	if read {
		_ = rc.SetReadDeadline(time.Now().Add(backupTransferTimeout))
	}
	_ = rc.SetWriteDeadline(time.Now().Add(backupTransferTimeout))
}
