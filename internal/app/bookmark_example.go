package app

import (
	"fmt"
	"sort"
)

/*
Example links: what a fresh install put on the dashboard, until somebody uses
them.

A new install starts with about a hundred links nobody chose. Counted like any
other they made the first look at the numbers a verdict on someone else's
collection: a cleanup score dragged down by 99 "never opened", a health review
asking to tidy links that were never the reader's. So the seed marks its rows,
and while a row is still marked it counts toward the total (the Overview says
how many of them are examples) and toward nothing that judges it: not the
cleanup score, not "never opened", not the housekeeping counts of the health
report, its trend, the digest or the health-review bell. A broken example is
still reported as broken: the link is real, and so is the failure.

The marker only ever goes away. It is set in two places -- initializeDefaultFiles
on a fresh install and the start guide's ready-made page (markPageExamples) --
and every write of a page settles it against the stored rows
(settleExampleMarkers): a row keeps it only while it is the same row, in the
same place, with the same content and health settings, and never opened. So
opening, editing or moving a row ends it, whichever handler did the writing,
and a client can neither set it (a row that was not marked on disk stays
unmarked) nor lose it by leaving the field out of a page save
(carryServerOwnedBookmarkFields puts the stored value back first).

Existing installs have no marked rows, so none of this changes them.
*/

// isUntouchedExample says whether a row still counts as an example. The open
// test is belt and braces: an open clears the marker on write, but a count
// must not trust a marker on a row that was opened.
func isUntouchedExample(bm Bookmark) bool {
	return bm.Example && bm.OpenCount == 0 && bm.LastOpened == 0
}

// markSeedExamples marks every row of a seeded page as an example.
func markSeedExamples(bookmarks []Bookmark) {
	for i := range bookmarks {
		bookmarks[i].Example = true
	}
}

func hasExampleMarker(bookmarks []Bookmark) bool {
	for i := range bookmarks {
		if bookmarks[i].Example {
			return true
		}
	}
	return false
}

/*
settleExampleMarkers clears the marker on every row of next that is no longer
the untouched example it was in prev, the page as stored.

A row stays an example only when all of these hold:
  - it is marked in next and its twin in prev (same URL) is marked too, so a
    marker cannot appear on a row that did not have one;
  - its content (name, URL, shortcut, category, tags, pin, check, icon, note)
    and its health settings are the twin's: an edit ends it;
  - it has not been opened;
  - it kept its place among the rows of its category that were there before: a
    row dragged to another spot is moved. Places are compared as an order, not
    as indexes, so adding or deleting other rows moves nobody, and neither does
    saving the categories in another order.

A row with no twin on this page is new here -- added, imported, restored from
the trash or moved in from another page -- and is never an example.
*/
func settleExampleMarkers(prev, next []Bookmark) {
	if !hasExampleMarker(next) {
		return
	}
	twins := exampleTwinIndexes(prev, next)
	inPlace := rowsKeepingOrderPerCategory(next, twins)
	for i := range next {
		if !next[i].Example {
			continue
		}
		t := twins[i]
		keep := t >= 0 && prev[t].Example && inPlace[i] &&
			next[i].OpenCount == 0 && next[i].LastOpened == 0 &&
			bookmarkContentFingerprint(prev[t]) == bookmarkContentFingerprint(next[i]) &&
			bookmarkSettingsFingerprint(prev[t]) == bookmarkSettingsFingerprint(next[i])
		if !keep {
			next[i].Example = false
		}
	}
}

// exampleTwinIndexes gives, for each row of next, the index of the stored row
// it is (same canonical URL), or -1. The row at the same index wins over the
// first with that URL, and no stored row is claimed twice.
func exampleTwinIndexes(prev, next []Bookmark) []int {
	byKey := make(map[string][]int, len(prev))
	for i := range prev {
		if key := canonicalBookmarkURLKey(prev[i].URL); key != "" {
			byKey[key] = append(byKey[key], i)
		}
	}
	claimed := make(map[int]bool, len(next))
	twins := make([]int, len(next))
	for i := range next {
		twins[i] = -1
		key := canonicalBookmarkURLKey(next[i].URL)
		if key == "" {
			continue
		}
		candidates := byKey[key]
		if i < len(prev) && !claimed[i] && canonicalBookmarkURLKey(prev[i].URL) == key {
			twins[i] = i
			claimed[i] = true
			continue
		}
		for _, c := range candidates {
			if !claimed[c] {
				twins[i] = c
				claimed[c] = true
				break
			}
		}
	}
	return twins
}

// rowsKeepingOrderPerCategory judges each category by itself. The dashboard
// saves a page with its categories in the order they are drawn, which need not
// be the order the file holds: over the whole list, whole blocks then read as
// moved, and one drag took the marker off half the page.
func rowsKeepingOrderPerCategory(next []Bookmark, twins []int) []bool {
	byCategory := map[string][]int{}
	for i := range next {
		byCategory[next[i].Category] = append(byCategory[next[i].Category], i)
	}
	kept := make([]bool, len(next))
	for _, rows := range byCategory {
		own := make([]int, len(rows))
		for k, i := range rows {
			own[k] = twins[i]
		}
		for k, ok := range rowsKeepingOrder(own) {
			kept[rows[k]] = ok
		}
	}
	return kept
}

// rowsKeepingOrder marks the rows that kept their relative order: the longest
// run of twins in increasing stored order. Anything outside it was moved.
// Rows without a twin are left false; nothing reads them.
func rowsKeepingOrder(twins []int) []bool {
	// Patience sorting over the twin indexes, remembering predecessors.
	positions := make([]int, 0, len(twins)) // row index ending each run length
	prevRow := make([]int, len(twins))
	for i, t := range twins {
		prevRow[i] = -1
		if t < 0 {
			continue
		}
		at := sort.Search(len(positions), func(k int) bool { return twins[positions[k]] >= t })
		if at > 0 {
			prevRow[i] = positions[at-1]
		}
		if at == len(positions) {
			positions = append(positions, i)
		} else {
			positions[at] = i
		}
	}
	kept := make([]bool, len(twins))
	if len(positions) == 0 {
		return kept
	}
	for i := positions[len(positions)-1]; i >= 0; i = prevRow[i] {
		kept[i] = true
	}
	return kept
}

// MarkPageExamples marks every row on a page as an example, for the start
// guide's ready-made page. It writes the file as it is, past the settling
// that every other write goes through: this is the one place, after the seed,
// that may set the marker.
func (fs *FileStore) MarkPageExamples(pageID int) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	page, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}
	if len(page.Bookmarks) == 0 {
		return nil
	}
	markSeedExamples(page.Bookmarks)
	for i := range page.Bookmarks {
		page.Bookmarks[i].PageID = pageID
	}
	return fs.writeStoreJSONFile(fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID), page, pageID)
}
