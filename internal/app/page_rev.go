package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
)

/*
The revision of a page: what a save was made from.

Saving a page's bookmarks or its categories replaces the whole list with the
one the browser holds. A tab that read the page before a phone, the extension
or a script added a bookmark wrote its older list back, and the new bookmark
was gone: not on the page and not in the trash, with a 200 for an answer.

So a read answers with the page's revision (pageRevHeader), and a save may send
back the one it was made from. When the page has moved on since, the save is
refused with 409 and nothing is written; the tab reloads the page and the
reader makes the change again. A save without the header is not checked, which
is what scripts, the extension and tabs opened before this existed send.

The revision covers what a person puts on a page -- its categories and each
bookmark's content and health settings, in their order -- and none of what the
server writes there by itself. An open, a check result or a fetched preview does
not move it: a tab must not be told it is out of date because somebody clicked
a link.

One revision for the page, not one for the bookmarks and one for the
categories: a category save rewrites the category ids on the bookmarks, so
either save changes what the other was made from.
*/
const pageRevHeader = "X-NextDash-Page-Rev"

// ErrPageStale is a save made from a page that has changed since it was read.
var ErrPageStale = errors.New("the page changed since it was read")

func pageContentRev(categories []Category, bookmarks []Bookmark) string {
	sum := sha256.New()
	for _, cat := range categories {
		// A category has no server-written fields, so all of it counts.
		line, _ := json.Marshal(cat)
		sum.Write(line)
		sum.Write([]byte{0})
	}
	sum.Write([]byte{1})
	for _, bm := range bookmarks {
		sum.Write([]byte(bookmarkContentFingerprint(bm)))
		sum.Write([]byte{2})
		sum.Write([]byte(bookmarkSettingsFingerprint(bm)))
		sum.Write([]byte{0})
	}
	return hex.EncodeToString(sum.Sum(nil)[:8])
}

// PageRev is the page's revision as a read hands it out. From the cached
// lists: it is asked for on every page load.
func (fs *FileStore) PageRev(pageID int) string {
	return pageContentRev(fs.GetCategoriesByPage(pageID), fs.GetBookmarksByPage(pageID))
}

// pageRevLocked is the same revision read under the store lock, so a check
// and the write it guards cannot have another save between them.
func (fs *FileStore) pageRevLocked(pageID int) (string, error) {
	page, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil && !errors.Is(err, ErrBookmarkNotFound) {
		return "", err
	}
	return pageContentRev(fs.categoriesByPageLocked(pageID), page.Bookmarks), nil
}

// expectPageRevLocked answers ErrPageStale when the page is no longer at
// expect. An empty expect is a caller that did not say, and is not checked.
func (fs *FileStore) expectPageRevLocked(pageID int, expect string) error {
	if expect == "" {
		return nil
	}
	current, err := fs.pageRevLocked(pageID)
	if err != nil {
		return err
	}
	if current != expect {
		return ErrPageStale
	}
	return nil
}

// SaveBookmarksByPageCarryingAt is SaveBookmarksByPageCarrying for a save made
// from the page at expectRev. It answers the page's revision after the write.
func (fs *FileStore) SaveBookmarksByPageCarryingAt(pageID int, bookmarks []Bookmark, carry func(next, stored []Bookmark), expectRev string) ([]Bookmark, string, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	if err := fs.expectPageRevLocked(pageID, expectRev); err != nil {
		return nil, "", err
	}
	var stored []Bookmark
	current, err := fs.readPageWithBookmarksLocked(pageID)
	switch {
	case err == nil:
		stored = current.Bookmarks
	case errors.Is(err, ErrBookmarkNotFound):
	default:
		return nil, "", err
	}
	if carry != nil {
		carry(bookmarks, stored)
	}
	if err := fs.saveBookmarksByPageLocked(pageID, bookmarks); err != nil {
		return stored, "", err
	}
	rev, err := fs.pageRevLocked(pageID)
	return stored, rev, err
}

// SaveCategoriesByPageAt is SaveCategoriesByPage for a save made from the page
// at expectRev. It answers the page's revision after the write.
func (fs *FileStore) SaveCategoriesByPageAt(pageID int, categories []Category, expectRev string) (string, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	if err := fs.expectPageRevLocked(pageID, expectRev); err != nil {
		return "", err
	}
	if err := fs.saveCategoriesByPageLocked(pageID, categories); err != nil {
		return "", err
	}
	return fs.pageRevLocked(pageID)
}

// respondPageStale answers a refused save in a shape the dashboard can tell
// from the other 409s of these routes (a duplicate shortcut, a category still
// in use).
func respondPageStale(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusConflict)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error":   "stale_page",
		"message": "This page was changed somewhere else. Reload it and make your change again.",
	})
}
