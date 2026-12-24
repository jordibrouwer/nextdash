package app

import "time"

// carryServerOwnedBookmarkFields puts back what a page-replacing save cannot
// know about.
//
// The dashboard saves a page by POSTing the whole list back, built from what
// the browser had in memory. Everything the *server* writes on its own —
// opens, the last check and its error, the fetched preview text, the last-seen
// certificate host — is invisible to that list the moment it changes after the
// page was loaded. Opening a bookmark and then editing any bookmark on the page
// wrote the count straight back to zero.
//
// So: a field the payload does not carry is taken from the stored bookmark of
// the same URL. A field the payload does carry wins, which is what makes an
// edit an edit — and what keeps an import, which deliberately brings its own
// counts, from being overwritten by whatever was there before.
//
// Checks (network checks) are the exception to "the payload wins": they are
// server-owned outright. Whatever the payload carries is dropped, even an empty
// list, and the stored row's checks are put back; a row with no stored twin
// starts with none. Only PUT /api/net/checks and the DNS baseline writer change
// them. Without this a tab loaded before a check was saved would wipe it on the
// next edit of any bookmark on the page.
func carryServerOwnedBookmarkFields(next []Bookmark, stored []Bookmark) {
	// Last, whichever way this returns: what was carried may have put two
	// featured rows in one category.
	defer enforceOneFeatured(next, -1)
	for i := range next {
		next[i].Checks = nil
		// Whether a reminder's push went out is the server's to say.
		next[i].RemindSentAt = 0
		// So is whether a row is an example: the stored twin's value is put
		// back below, and the store then settles it (bookmark_example.go).
		next[i].Example = false
		// An end without a pin, or a negative one, is no end.
		if !next[i].Pinned || next[i].PinnedUntil < 0 {
			next[i].PinnedUntil = 0
		}
	}
	// The reminder itself is changed by PATCH only (see below), so a row that
	// has a stored twin takes both fields from it.
	if len(next) == 0 || len(stored) == 0 {
		return
	}
	byURL := make(map[string]Bookmark, len(stored))
	for _, bookmark := range stored {
		// First wins on a legacy duplicate URL; the index match below picks
		// the right twin when the position still lines up.
		if key := canonicalBookmarkURLKey(bookmark.URL); key != "" {
			if _, dup := byURL[key]; !dup {
				byURL[key] = bookmark
			}
		}
	}
	// The addresses the payload still holds: a stored row whose address is not
	// among them was edited in place, and its checks belong to the row that
	// took its position.
	sentKeys := make(map[string]bool, len(next))
	for _, bookmark := range next {
		sentKeys[canonicalBookmarkURLKey(bookmark.URL)] = true
	}
	for i := range next {
		key := canonicalBookmarkURLKey(next[i].URL)
		previous, ok := byURL[key]
		if !ok {
			// An edit of the address: the dashboard sends the whole page with
			// the new URL in the same place. Without this the checks went with
			// the old address, and their history with them.
			if len(next) == len(stored) && i < len(stored) && !sentKeys[canonicalBookmarkURLKey(stored[i].URL)] {
				next[i].Checks = checksForNewHost(stored[i].Checks, stored[i].URL, next[i].URL)
				// A reminder goes with the row, not with the address: fixing a
				// typo in the URL must not push a reminder that already went out.
				next[i].RemindAt = stored[i].RemindAt
				next[i].RemindSentAt = stored[i].RemindSentAt
			}
			continue
		}
		// Stored rows that share a URL used to resolve to the last one, so a
		// save that removed the newer twin gave the older its counts. The row
		// at the same index is the one the tab was looking at.
		if i < len(stored) && key != "" && canonicalBookmarkURLKey(stored[i].URL) == key {
			previous = stored[i]
		}
		next[i].Checks = previous.Checks
		// Left out of the payload or sent by a tab that never saw it, the
		// marker is the stored row's; an edit in this save still ends it.
		next[i].Example = previous.Example
		carryFetchedIcon(&next[i], previous)
		// A reminder is set and cleared with PATCH /api/bookmarks, never by a
		// page save: a tab that still holds the page from before a reminder was
		// answered would otherwise write the old time back, and a time that
		// came back is a reminder pushed again.
		next[i].RemindAt = previous.RemindAt
		next[i].RemindSentAt = previous.RemindSentAt
		carryPinnedUntil(&next[i], previous)
		// Featuring is set with PATCH like a reminder, so a tab that holds the
		// page from before it was set cannot undo it by saving. A row that
		// moved to another category is not the card of the one it left.
		next[i].Featured = previous.Featured && previous.Category == next[i].Category
		// A tab loaded before an open elsewhere sends the counts it loaded:
		// non-zero, so they used to win, and the newer opens were lost. The
		// three fields move together, and the newer last open decides.
		if previous.LastOpened > next[i].LastOpened {
			next[i].OpenCount = previous.OpenCount
			next[i].LastOpened = previous.LastOpened
			next[i].OpenLog = previous.OpenLog
		}
		if next[i].OpenCount == 0 {
			next[i].OpenCount = previous.OpenCount
		}
		if next[i].LastOpened == 0 {
			next[i].LastOpened = previous.LastOpened
		}
		if len(next[i].OpenLog) == 0 {
			next[i].OpenLog = previous.OpenLog
		}
		if next[i].CreatedAt == 0 {
			next[i].CreatedAt = previous.CreatedAt
		}
		// An empty error is "no error", which a check is entitled to say — but
		// only a check says it. A payload with no check time at all is not
		// reporting a result, so it must not clear a failure the row is in.
		// Read before LastChecked is filled in, or the answer is always "the
		// payload had a time".
		reportsACheck := next[i].LastChecked != 0
		// The check time a tab loaded and sends back is not a check of its
		// own: a newer one stored since, a failure found by the monitor, wins
		// with its error and "down since".
		if reportsACheck && previous.LastChecked > next[i].LastChecked {
			next[i].LastChecked = previous.LastChecked
			next[i].LastError = previous.LastError
			next[i].BrokenSince = previous.BrokenSince
		}
		if next[i].LastChecked == 0 {
			next[i].LastChecked = previous.LastChecked
		}
		if next[i].LastError == "" && !reportsACheck {
			next[i].LastError = previous.LastError
		}
		// BrokenSince is written by the server in the same breath as LastError
		// (setBookmarkCheckResult), so a payload that is not reporting a check
		// cannot know it either. Carrying the error without it left the row
		// reading as broken with no start date, throwing away the "down since"
		// history the field exists for.
		if next[i].BrokenSince == 0 && !reportsACheck {
			next[i].BrokenSince = previous.BrokenSince
		}
		if next[i].PreviewTitle == "" {
			next[i].PreviewTitle = previous.PreviewTitle
		}
		if next[i].PreviewDesc == "" {
			next[i].PreviewDesc = previous.PreviewDesc
		}
		if next[i].PreviewImage == "" {
			next[i].PreviewImage = previous.PreviewImage
		}
		if next[i].CertHost == "" {
			next[i].CertHost = previous.CertHost
		}
		if next[i].CertHost == previous.CertHost {
			next[i].CertPort = previous.CertPort
		}
		// Drift and archive bookkeeping is written by the checks alone. A tab
		// loaded before a check sent the rows without it, and the finding, its
		// baseline and the archive's dates were stored empty: the next check
		// then took the parked page as the new normal. Each group moves whole.
		// A row checked on another address than before starts a new baseline.
		if next[i].CheckURL != previous.CheckURL {
			resetDriftFields(&next[i])
			previous.DriftURL, previous.DriftFingerprint, previous.DriftNoticed = "", "", ""
		}
		if next[i].DriftURL == "" && next[i].DriftFingerprint == "" {
			next[i].DriftURL = previous.DriftURL
			next[i].DriftTitle = previous.DriftTitle
			next[i].DriftFingerprint = previous.DriftFingerprint
		}
		if next[i].DriftNoticed == "" && previous.DriftNoticed != "" && previous.DriftSince >= next[i].DriftSince {
			next[i].DriftNoticed = previous.DriftNoticed
			next[i].DriftSince = previous.DriftSince
			next[i].DriftReason = previous.DriftReason
		}
		if previous.ArchiveCheckedAt > next[i].ArchiveCheckedAt {
			next[i].ArchiveDiedAt = previous.ArchiveDiedAt
			next[i].ArchiveSnapshotURL = previous.ArchiveSnapshotURL
			next[i].ArchiveCheckedAt = previous.ArchiveCheckedAt
		}
		if next[i].ArchiveJobID == "" {
			next[i].ArchiveJobID = previous.ArchiveJobID
			next[i].ArchiveJobAt = previous.ArchiveJobAt
		}
	}
}

// carryFetchedIcon settles an icon the server fetched against what a save
// sent. A tab or script that read the page before the icon arrived sends none:
// the stored one stays. One that had seen it (it sends the mark back) and sends
// none has removed it, and so has "use a letter". A different icon was chosen
// by someone, and is theirs.
func carryFetchedIcon(next *Bookmark, previous Bookmark) {
	switch {
	case next.Icon == previous.Icon:
		next.IconFetched = previous.IconFetched
	case next.Icon == "" && previous.IconFetched && !next.IconFetched && next.IconMode != "letter":
		next.Icon, next.IconFetched = previous.Icon, true
	default:
		next.IconFetched = false
	}
}

// carryPinnedUntil keeps the end of a pin out of a page save's hands, as
// RemindAt is: it is set with PATCH, so a tab that still holds the page from
// before the pin was changed cannot write the old end time back. A save that
// unpins clears it; a save that pins a row the store has unpinned (an import,
// an old client) brings its own end. A pin whose end has passed is stored
// unpinned, which is how the cleanup reaches the file.
func carryPinnedUntil(next *Bookmark, previous Bookmark) {
	switch {
	case !next.Pinned || next.PinnedUntil < 0:
		next.PinnedUntil = 0
	case previous.Pinned:
		next.PinnedUntil = previous.PinnedUntil
	}
	if next.PinnedUntil > 0 && next.PinnedUntil <= time.Now().UnixMilli() {
		next.Pinned, next.PinnedUntil = false, 0
	}
}

// enforceOneFeatured leaves at most one featured row per category. keep is the
// index that was just featured (a PATCH) and wins; with -1 the first featured
// row in the list does, which is the page save's rule.
func enforceOneFeatured(rows []Bookmark, keep int) {
	owner := make(map[string]int, 4)
	if keep >= 0 && keep < len(rows) && rows[keep].Featured {
		owner[rows[keep].Category] = keep
	}
	for i := range rows {
		if !rows[i].Featured {
			continue
		}
		if at, ok := owner[rows[i].Category]; ok && at != i {
			rows[i].Featured = false
			continue
		}
		owner[rows[i].Category] = i
	}
}
