package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
)

// bookmarkPatch names one row by URL and the fields to change on it. Absent
// fields are left alone; tags are added and removed rather than replaced, so
// two edits to the same row made from lists read at different moments both
// land.
type bookmarkPatch struct {
	URL string `json:"url"`
	// Occurrence names the n-th row with this URL, for a page that still holds
	// the same link twice from before duplicates were refused.
	Occurrence   int      `json:"occurrence,omitempty"`
	AddTags      []string `json:"addTags,omitempty"`
	RemoveTags   []string `json:"removeTags,omitempty"`
	PreviewTitle *string  `json:"previewTitle,omitempty"`
	PreviewDesc  *string  `json:"previewDesc,omitempty"`
	PreviewImage *string  `json:"previewImage,omitempty"`
	Icon         *string  `json:"icon,omitempty"`
	// SetURL, Name and Note put a row back the way it was -- the undo of a
	// health fix that pointed it somewhere else. A new URL drops the check
	// result, which described the other address.
	SetURL *string `json:"setUrl,omitempty"`
	// Carry takes what is filed under the address along to SetURL, as the fix
	// this undoes did.
	Carry bool    `json:"carry,omitempty"`
	Name  *string `json:"name,omitempty"`
	Note  *string `json:"note,omitempty"`
	// Fields is any set of the row's own fields, merged in as given: what
	// Config's editors and bulk edits change, and what their undo puts back.
	// Fields the server keeps (counts, check results, drift) are ignored.
	Fields map[string]json.RawMessage `json:"fields,omitempty"`
}

// serverOwnedBookmarkFields are written by the server alone: opens, checks,
// drift and archive bookkeeping. A client's `fields` never sets them.
var serverOwnedBookmarkFields = map[string]bool{
	"pageId": true, "createdAt": true, "updatedAt": true, "lastOpened": true,
	"lastChecked": true, "lastError": true, "openCount": true, "brokenSince": true,
	"archiveDiedAt": true, "archiveSnapshotUrl": true, "archiveCheckedAt": true,
	"archiveJobId": true, "archiveJobAt": true, "driftUrl": true, "driftTitle": true,
	"driftFingerprint": true, "driftNoticed": true, "driftSince": true, "driftReason": true,
	"checks": true, "remindSentAt": true, "example": true, "iconFetched": true,
}

// serverOwnedBookmarkFieldsFolded is the same set lowercased. json.Unmarshal
// matches keys without regard to case, so "OpenCount" set openCount when the
// check compared exact spellings.
var serverOwnedBookmarkFieldsFolded = func() map[string]bool {
	out := make(map[string]bool, len(serverOwnedBookmarkFields))
	for key := range serverOwnedBookmarkFields {
		out[strings.ToLower(key)] = true
	}
	return out
}()

// bookmarkConflict is a patch the page cannot take: a URL already on it, or a
// shortcut another bookmark holds. Returned from inside the store mutation so
// nothing is written, and answered as a 409 naming what it collided with.
type bookmarkConflict struct {
	Kind     string
	URL      string
	Shortcut string
	With     Bookmark
}

func (c *bookmarkConflict) Error() string { return c.Kind }

func respondBookmarkConflict(w http.ResponseWriter, h *Handlers, c *bookmarkConflict) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusConflict)
	json.NewEncoder(w).Encode(map[string]any{
		"error":    c.Kind,
		"url":      c.URL,
		"shortcut": c.Shortcut,
		"conflict": map[string]any{
			"name":     c.With.Name,
			"url":      c.With.URL,
			"pageId":   c.With.PageID,
			"pageName": pageNameForID(h.store, c.With.PageID),
		},
	})
}

// mergeBookmarkFields overlays the allowed fields onto a copy of the row.
func mergeBookmarkFields(bookmark Bookmark, fields map[string]json.RawMessage) (Bookmark, error) {
	raw, err := json.Marshal(bookmark)
	if err != nil {
		return bookmark, err
	}
	merged := map[string]json.RawMessage{}
	if err := json.Unmarshal(raw, &merged); err != nil {
		return bookmark, err
	}
	for key, value := range fields {
		if serverOwnedBookmarkFieldsFolded[strings.ToLower(key)] {
			continue
		}
		merged[key] = value
	}
	out, err := json.Marshal(merged)
	if err != nil {
		return bookmark, err
	}
	var next Bookmark
	if err := json.Unmarshal(out, &next); err != nil {
		return bookmark, err
	}
	next.Tags = hyphenNewTags(next.Tags, bookmark.Tags)
	next.Icon = sanitizeBookmarkIcon(next.Icon)
	next.Shortcut = normalizeShortcut(next.Shortcut)
	trimBookmarkTextFields(&next)
	// A reminder at a new time has not been pushed yet; none or a negative
	// time is no reminder.
	if next.RemindAt < 0 {
		next.RemindAt = 0
	}
	if next.RemindAt != bookmark.RemindAt || next.RemindAt == 0 {
		next.RemindSentAt = 0
		// A time that is already past (an undo of an answered reminder) is due
		// at once and was seen by the reader a moment ago: the bell shows it,
		// and no push goes out for it.
		if now := time.Now().UnixMilli(); next.RemindAt > 0 && next.RemindAt <= now {
			next.RemindSentAt = now
		}
	}
	// A pin that ends is a pin; an unpinned row has no end.
	if next.PinnedUntil < 0 || !next.Pinned {
		next.PinnedUntil = 0
	}
	if strings.TrimSpace(next.URL) == "" {
		next.URL = bookmark.URL
	}
	if strings.TrimSpace(next.Name) == "" {
		next.Name = bookmark.Name
	}
	if canonicalBookmarkURLKey(next.URL) != canonicalBookmarkURLKey(bookmark.URL) {
		resetURLBoundFields(&next)
		next.Checks = checksForNewHost(next.Checks, bookmark.URL, next.URL)
	}
	return next, nil
}

// resetURLBoundFields clears what was learned about the old address: its last
// check and error, and the drift baseline and finding. Kept, a drift-watched
// bookmark compared its new address with the old one and reported "Now
// redirects to <new host>" until Accept drift.
func resetURLBoundFields(b *Bookmark) {
	b.LastChecked, b.LastError, b.BrokenSince = 0, "", 0
	resetDriftFields(b)
}

// checksForNewHost is the checks of a row whose address changed. What a DNS check
// remembers is the records of the old host, so on another host it starts over,
// unless it names a host of its own.
func checksForNewHost(checks []NetCheck, from, to string) []NetCheck {
	if len(checks) == 0 || strings.EqualFold(hostOfURL(from), hostOfURL(to)) {
		return checks
	}
	out := append([]NetCheck(nil), checks...)
	for i := range out {
		if out[i].Type == netTypeDNS && strings.TrimSpace(out[i].Host) == "" {
			out[i].Baseline, out[i].DriftSet, out[i].DriftDiff, out[i].DriftAt = "", "", "", 0
		}
	}
	return out
}

// resetDriftFields clears the drift baseline and any finding: the next check
// takes a fresh one.
func resetDriftFields(b *Bookmark) {
	b.DriftURL, b.DriftTitle, b.DriftFingerprint = "", "", ""
	b.DriftNoticed, b.DriftSince, b.DriftReason = "", 0, ""
}

/*
PatchBookmarks changes named rows on one page in place.

POST /api/bookmarks replaces a whole page with a list the browser read a moment
earlier, which is right for an editor holding the page but wrong for a view
that only wants to tag a few rows or keep a fetched preview: anything written
in between -- a move, a delete, another tag -- is put back the way the browser
last saw it. This reads and writes inside the store lock and touches only the
rows it names. Rows that are gone are reported, not recreated.
*/
func (h *Handlers) PatchBookmarks(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	var request struct {
		Page    int             `json:"page"`
		Updates []bookmarkPatch `json:"updates"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	if request.Page == 0 {
		http.Error(w, "Page ID is required", http.StatusBadRequest)
		return
	}

	// More than one update for a row are all applied, in the order sent.
	byKey := make(map[string][]bookmarkPatch, len(request.Updates))
	valid := make([]bookmarkPatch, 0, len(request.Updates))
	order := make([]string, 0, len(request.Updates))
	rowKey := func(url string, occurrence int) string {
		key := canonicalBookmarkURLKey(url)
		if key == "" || occurrence <= 0 {
			return key
		}
		return fmt.Sprintf("%s#%d", key, occurrence)
	}
	for _, update := range request.Updates {
		key := rowKey(update.URL, update.Occurrence)
		if key == "" {
			continue
		}
		if _, seen := byKey[key]; !seen {
			order = append(order, key)
		}
		byKey[key] = append(byKey[key], update)
		valid = append(valid, update)
	}

	for _, update := range valid {
		if update.SetURL != nil {
			if err := h.validateBookmarkURL(strings.TrimSpace(*update.SetURL)); err != nil {
				http.Error(w, "Invalid setUrl", http.StatusBadRequest)
				return
			}
		}
		if raw, ok := update.Fields["url"]; ok {
			var next string
			if json.Unmarshal(raw, &next) != nil || h.validateBookmarkURL(strings.TrimSpace(next)) != nil {
				http.Error(w, "Invalid url in fields", http.StatusBadRequest)
				return
			}
		}
	}
	// Only the name and note a patch sends, and before the lock for the reason
	// below.
	for _, update := range valid {
		var sent Bookmark
		_ = json.Unmarshal(update.Fields["name"], &sent.Name)
		_ = json.Unmarshal(update.Fields["note"], &sent.Note)
		var direct Bookmark
		if update.Name != nil {
			direct.Name = *update.Name
		}
		if update.Note != nil {
			direct.Note = *update.Note
		}
		if err := h.checkBookmarkLengths(request.Page, sent, direct); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
	}
	// Read before the lock is taken: GetAllBookmarks takes it too. A shortcut
	// is checked against every other page, as SaveBookmarks does.
	otherPages := make([]Bookmark, 0)
	for _, existing := range h.store.GetAllBookmarks() {
		if existing.PageID != request.Page {
			otherPages = append(otherPages, existing)
		}
	}

	applied := make(map[string]bool, len(byKey))
	now := time.Now().UnixMilli()
	// The page before and after, for the tags this patch took off.
	var tagsBefore, tagsAfter []Bookmark
	var carried []httpsUpgradeDone
	var edited []addressEdit
	moves, err := h.store.MutateBookmarksOnPageRevs(request.Page, func(bookmarks []Bookmark) ([]Bookmark, error) {
		for k := range applied {
			delete(applied, k)
		}
		carried, edited = carried[:0], edited[:0]
		justFeatured := -1
		next := make([]Bookmark, len(bookmarks))
		copy(next, bookmarks)
		keys := make([]string, len(next))
		seen := make(map[string]int, len(next))
		for i := range next {
			base := canonicalBookmarkURLKey(next[i].URL)
			keys[i] = rowKey(next[i].URL, seen[base])
			seen[base]++
		}
		for i := range next {
			key := keys[i]
			updates, ok := byKey[key]
			if !ok || applied[key] {
				continue
			}
			for _, update := range updates {
				from := next[i].URL
				if len(update.Fields) > 0 {
					merged, err := mergeBookmarkFields(next[i], update.Fields)
					if err != nil {
						return nil, err
					}
					merged.UpdatedAt = now
					// The card of the category it left is not the card of this
					// one, unless the change says so itself.
					if merged.Category != next[i].Category && !patchSends(update.Fields, "featured") {
						merged.Featured = false
					}
					next[i] = merged
					if merged.Featured && !bookmarks[i].Featured {
						justFeatured = i
					}
				}
				was := bookmarkContentFingerprint(next[i])
				applyBookmarkPatch(&next[i], update)
				// An edit like one sent as fields. A page's preview or icon that
				// was looked up is not one, nor a tag the row already had.
				if (len(update.AddTags) > 0 || len(update.RemoveTags) > 0 || update.Name != nil || update.Note != nil || update.SetURL != nil) &&
					bookmarkContentFingerprint(next[i]) != was {
					next[i].UpdatedAt = now
				}
				if next[i].URL != from {
					if update.Carry {
						carried = append(carried, httpsUpgradeDone{PageID: request.Page, From: from, To: next[i].URL})
					} else {
						edited = append(edited, addressEdit{fromPage: request.Page, toPage: request.Page, from: from, to: next[i].URL})
					}
				}
			}
			applied[key] = true
		}
		// The card just set takes the place; the one it replaces is cleared.
		enforceOneFeatured(next, justFeatured)
		// The page as it would be written: one URL per page, one owner per
		// shortcut across the collection.
		// Only the rows this patch changed are held to it, so a page that
		// already carries an old duplicate can still be edited elsewhere.
		changed := func(i int) bool {
			return applied[keys[i]]
		}
		for i, row := range next {
			if !changed(i) {
				continue
			}
			// And only for what it changed: a name edit on a row that already
			// shares a shortcut is not the edit that made the clash.
			key := canonicalBookmarkURLKey(row.URL)
			if key == canonicalBookmarkURLKey(bookmarks[i].URL) {
				key = ""
			}
			sc := normalizeShortcut(row.Shortcut)
			if sc == normalizeShortcut(bookmarks[i].Shortcut) {
				sc = ""
			}
			for j, other := range next {
				if j == i {
					continue
				}
				if key != "" && canonicalBookmarkURLKey(other.URL) == key {
					return nil, &bookmarkConflict{Kind: "duplicate_url", URL: row.URL, With: other}
				}
				if sc != "" && normalizeShortcut(other.Shortcut) == sc {
					return nil, &bookmarkConflict{Kind: "duplicate_shortcut", URL: row.URL, Shortcut: sc, With: other}
				}
			}
			if hit := findShortcutConflictWithExisting(otherPages, sc); hit != nil {
				return nil, &bookmarkConflict{Kind: "duplicate_shortcut", URL: row.URL, Shortcut: sc, With: *hit}
			}
		}
		tagsBefore, tagsAfter = bookmarks, next
		return next, nil
	})
	var conflict *bookmarkConflict
	if errors.As(err, &conflict) {
		respondBookmarkConflict(w, h, conflict)
		return
	}
	if !respondStorePersistError(w, err) {
		return
	}
	if len(carried) > 0 {
		h.carryMovedAddresses(carried)
	}
	h.carryEditedAddresses(w, edited)
	if len(applied) > 0 {
		h.invalidateHealthReportCache()
		h.refuseRemovedTags(w, r, tagsBefore, tagsAfter)
		changes := make([]bookmarkChange, 0, len(applied))
		for i, row := range tagsAfter {
			// An icon on its own is one that was looked up, not an edit.
			if diff := bookmarkChangedFields(tagsBefore[i], row); len(diff) > 0 && !slices.Equal(diff, []string{"icon"}) {
				row.PageID = request.Page
				changes = append(changes, bookmarkChange{row, diff})
			}
		}
		logBookmarkChanges(changes, r)
	}

	missing := make([]string, 0)
	for _, key := range order {
		if !applied[key] {
			missing = append(missing, byKey[key][0].URL)
		}
	}
	reportPageRevs(w, moves)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status":  "success",
		"updated": len(applied),
		"missing": missing,
	})
}

// patchSends is whether fields holds key, read without regard to case as
// json.Unmarshal does.
func patchSends(fields map[string]json.RawMessage, key string) bool {
	for name := range fields {
		if strings.EqualFold(name, key) {
			return true
		}
	}
	return false
}

func applyBookmarkPatch(bookmark *Bookmark, update bookmarkPatch) {
	if len(update.AddTags) > 0 || len(update.RemoveTags) > 0 {
		remove := make(map[string]struct{}, len(update.RemoveTags))
		for _, tag := range normalizeTags(update.RemoveTags) {
			remove[tag] = struct{}{}
		}
		kept := make([]string, 0, len(bookmark.Tags)+len(update.AddTags))
		for _, tag := range normalizeTags(bookmark.Tags) {
			if _, drop := remove[tag]; !drop {
				kept = append(kept, tag)
			}
		}
		bookmark.Tags = hyphenNewTags(append(kept, update.AddTags...), bookmark.Tags)
	}
	if update.PreviewTitle != nil {
		bookmark.PreviewTitle = strings.TrimSpace(*update.PreviewTitle)
	}
	if update.PreviewDesc != nil {
		bookmark.PreviewDesc = strings.TrimSpace(*update.PreviewDesc)
	}
	if update.PreviewImage != nil {
		bookmark.PreviewImage = strings.TrimSpace(*update.PreviewImage)
	}
	if update.Icon != nil {
		bookmark.Icon = sanitizeBookmarkIcon(*update.Icon)
		bookmark.IconFetched = false
		normalizeBookmarkIconMode(bookmark)
	}
	// A blank name keeps the one it has, as mergeBookmarkFields does.
	if update.Name != nil && strings.TrimSpace(*update.Name) != "" {
		bookmark.Name = strings.TrimSpace(*update.Name)
	}
	if update.Note != nil {
		bookmark.Note = strings.TrimSpace(*update.Note)
	}
	if update.SetURL != nil {
		next := strings.TrimSpace(*update.SetURL)
		if next != "" && next != bookmark.URL {
			bookmark.Checks = checksForNewHost(bookmark.Checks, bookmark.URL, next)
			bookmark.URL = next
			resetURLBoundFields(bookmark)
		}
	}
}

// expireBookmarkPins returns the rows with every pin whose end has passed
// read as not pinned. It copies only when something expired, so the common
// read costs one pass and no allocation.
func expireBookmarkPins(bookmarks []Bookmark, nowMs int64) []Bookmark {
	var out []Bookmark
	for i, b := range bookmarks {
		if b.PinnedUntil <= 0 || b.PinnedUntil > nowMs {
			continue
		}
		if out == nil {
			out = make([]Bookmark, len(bookmarks))
			copy(out, bookmarks)
		}
		out[i].Pinned, out[i].PinnedUntil = false, 0
	}
	if out == nil {
		return bookmarks
	}
	return out
}
