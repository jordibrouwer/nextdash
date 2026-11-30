package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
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
// from the page at expectRev. It answers the page's revision before and after
// the write: a save sent unchecked (no expectRev) by the tab that holds the
// page is one of its own writes like any other (pageRevReport).
func (fs *FileStore) SaveBookmarksByPageCarryingAt(pageID int, bookmarks []Bookmark, carry func(next, stored []Bookmark), expectRev string) ([]Bookmark, PageRevMove, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	if err := fs.expectPageRevLocked(pageID, expectRev); err != nil {
		return nil, PageRevMove{}, err
	}
	prev, err := fs.pageRevLocked(pageID)
	if err != nil {
		return nil, PageRevMove{}, err
	}
	var stored []Bookmark
	current, err := fs.readPageWithBookmarksLocked(pageID)
	switch {
	case err == nil:
		stored = current.Bookmarks
	case errors.Is(err, ErrBookmarkNotFound):
	default:
		return nil, PageRevMove{}, err
	}
	if carry != nil {
		carry(bookmarks, stored)
	}
	if err := fs.saveBookmarksByPageLocked(pageID, bookmarks); err != nil {
		return stored, PageRevMove{}, err
	}
	next, err := fs.pageRevLocked(pageID)
	return stored, PageRevMove{Prev: prev, Next: next}, err
}

// SaveCategoriesByPageAt is SaveCategoriesByPage for a save made from the page
// at expectRev. It answers the page's revision before and after the write.
func (fs *FileStore) SaveCategoriesByPageAt(pageID int, categories []Category, expectRev string) (PageRevMove, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	if err := fs.expectPageRevLocked(pageID, expectRev); err != nil {
		return PageRevMove{}, err
	}
	prev, err := fs.pageRevLocked(pageID)
	if err != nil {
		return PageRevMove{}, err
	}
	if err := fs.saveCategoriesByPageLocked(pageID, categories); err != nil {
		return PageRevMove{}, err
	}
	next, err := fs.pageRevLocked(pageID)
	return PageRevMove{Prev: prev, Next: next}, err
}

// reportListSave answers a whole-list save's move in the same headers the
// single-row writes use, when it moved the page.
func reportListSave(w http.ResponseWriter, pageID int, move PageRevMove) {
	if move.Prev != "" && move.Next != "" && move.Prev != move.Next {
		reportPageRevs(w, PageRevMoves{pageID: move})
	}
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

/*
What a tab's own write did to the pages it holds.

A write that changes a page some other way than a page save -- one bookmark
added, edited, moved, deleted or switched to another check mode -- moves the
page's revision too. The tab that made it used to drop every revision it held,
and its next page save went unchecked: when another device had added a bookmark
in the meantime, that save took it off again (B4).

So the writes a tab makes on one row answer with what they did to each page:
the revision before the write and the one after, read under the same hold of
the store lock as the write itself. The tab takes the new one only when the old
one is the one it holds -- nothing happened to the page between its read and
its write -- and keeps its own otherwise, so the next save is refused and the
page is read again.

Two headers, each a list of page=revision (pageRevPrevHeader before,
pageRevHeader after):

	X-NextDash-Page-Rev-Prev: 3=1a2b...,7=9f8e...
	X-NextDash-Page-Rev:      3=4c5d...,7=0a1b...

A route that does not answer them leaves the tab with a revision the page has
moved on from: its next save is refused and the page is reloaded. That costs a
moment and never a bookmark, which is why only the writes a tab makes often
answer them.
*/
const pageRevPrevHeader = "X-NextDash-Page-Rev-Prev"

// PageRevMove is one page's revision before and after a write.
type PageRevMove struct {
	Prev string
	Next string
}

// PageRevMoves is what one write did to each page it changed.
type PageRevMoves map[int]PageRevMove

// lockReportingRevs takes the store lock for a write that may report what it
// did to the page revisions. With moves nil it is the plain lock. The returned
// func unlocks; before that, when *err is nil, it fills moves with each page
// the write changed. A failed write reports nothing: the tab keeps the
// revision it has and the next save is checked against it.
//
//	func (fs *FileStore) x(..., moves PageRevMoves) (err error) {
//		defer fs.lockReportingRevs(moves, &err)()
func (fs *FileStore) lockReportingRevs(moves PageRevMoves, err *error) func() {
	fs.mutex.Lock()
	if moves == nil {
		return fs.mutex.Unlock
	}
	fs.revTrace = map[int]string{}
	return func() {
		trace := fs.revTrace
		fs.revTrace = nil
		if err == nil || *err == nil {
			for pageID, prev := range trace {
				next, readErr := fs.pageRevLocked(pageID)
				if readErr != nil || prev == "" || next == prev {
					continue
				}
				moves[pageID] = PageRevMove{Prev: prev, Next: next}
			}
		}
		fs.mutex.Unlock()
	}
}

// notePageRevBeforeWriteLocked keeps the revision of a page file a reporting
// write is about to change, the first time it does.
func (fs *FileStore) notePageRevBeforeWriteLocked(path string) {
	if fs.revTrace == nil {
		return
	}
	pageID, ok := parseBookmarkPageIDFromFilename(filepath.Base(path))
	if !ok {
		return
	}
	if _, seen := fs.revTrace[pageID]; seen {
		return
	}
	prev, err := fs.pageRevLocked(pageID)
	if err != nil {
		prev = ""
	}
	fs.revTrace[pageID] = prev
}

/*
pageRevReport gathers the moves of one request, which may make several
writes. Two moves of one page join when the second starts where the first
ended; when they do not, something else wrote the page in between, and the
page is not reported at all.
*/
type pageRevReport struct {
	moves  PageRevMoves
	broken map[int]bool
}

func (r *pageRevReport) add(moves PageRevMoves) {
	if r.moves == nil {
		r.moves = PageRevMoves{}
		r.broken = map[int]bool{}
	}
	for pageID, move := range moves {
		if r.broken[pageID] {
			continue
		}
		earlier, ok := r.moves[pageID]
		switch {
		case !ok:
			r.moves[pageID] = move
		case earlier.Next == move.Prev:
			r.moves[pageID] = PageRevMove{Prev: earlier.Prev, Next: move.Next}
		default:
			delete(r.moves, pageID)
			r.broken[pageID] = true
		}
	}
}

// write sets the two headers. Call it before the body is written.
func (r *pageRevReport) write(w http.ResponseWriter) {
	if len(r.moves) == 0 {
		return
	}
	ids := make([]int, 0, len(r.moves))
	for pageID := range r.moves {
		ids = append(ids, pageID)
	}
	sort.Ints(ids)
	prev := make([]string, 0, len(ids))
	next := make([]string, 0, len(ids))
	for _, pageID := range ids {
		prev = append(prev, fmt.Sprintf("%d=%s", pageID, r.moves[pageID].Prev))
		next = append(next, fmt.Sprintf("%d=%s", pageID, r.moves[pageID].Next))
	}
	w.Header().Set(pageRevPrevHeader, strings.Join(prev, ","))
	w.Header().Set(pageRevHeader, strings.Join(next, ","))
}

// reportPageRevs is the one-write shorthand.
func reportPageRevs(w http.ResponseWriter, moves PageRevMoves) {
	var report pageRevReport
	report.add(moves)
	report.write(w)
}
