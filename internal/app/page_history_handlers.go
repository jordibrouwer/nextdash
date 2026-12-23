package app

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"
	"strconv"

	"github.com/gorilla/mux"
)

/*
The history of a page as one timeline: the earlier layouts (layout_history.go,
kind "layout") and the earlier states of its links (page_history.go, kind
"links"), newest first, each with what restoring it would change against the
page as it is now. An entry that would change nothing is left out.

	GET  /api/pages/{id}/history
	POST /api/pages/{id}/history/{entry}/restore   {"alsoGroup": true}

Both need write access: the entries hold widget addresses and health settings.
A links restore may send the page revision it was made from (pageRevHeader)
and is refused with 409 stale_page when the page has moved on; it answers the
revisions it moved (pageRevPrevHeader / pageRevHeader), so the tab that made it
keeps saving while every other tab holding the page is refused and reloads.
*/

// pageHistoryGroupPart is another page of a links entry's group: what
// restoring it too would change there.
type pageHistoryGroupPart struct {
	PageID   int    `json:"pageId"`
	PageName string `json:"pageName"`
	EntryID  string `json:"entryId"`
	pageHistoryDiff
}

// pageTimelineEntry is one row of the history list.
type pageTimelineEntry struct {
	ID   string `json:"id"`
	Kind string `json:"kind"` // "links" or "layout"
	At   int64  `json:"at"`
	pageHistoryDiff
	// Layout entries: how many widgets that layout had.
	Widgets int `json:"widgets,omitempty"`
	// Links entries of a move: the other pages, when restoring them would change something.
	Group []pageHistoryGroupPart `json:"group,omitempty"`
}

func (h *Handlers) historyPageNames() map[int]string {
	names := map[int]string{}
	for _, page := range h.store.GetPages() {
		names[page.ID] = page.Name
	}
	return names
}

// PageHistoryHandler answers GET /api/pages/{id}/history.
func (h *Handlers) PageHistoryHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	pageID, ok := pageIDFromRequest(r)
	if !ok || pageID == unsortedPageID || !h.pageExists(pageID) {
		http.Error(w, "No such page", http.StatusNotFound)
		return
	}
	names := h.historyPageNames()
	entries := []pageTimelineEntry{}

	view := h.store.PageHistory(pageID)
	for _, live := range view.Entries {
		if live.Entry.Rev == live.NowRev {
			continue
		}
		entry := pageTimelineEntry{
			ID:              live.Entry.ID,
			Kind:            "links",
			At:              live.Entry.At,
			pageHistoryDiff: describePageHistory(live.Snapshot, live.NowCats, live.NowBms),
		}
		if live.Entry.Group != "" {
			for _, other := range view.Groups[live.Entry.Group] {
				if other.Entry.Rev == other.NowRev {
					continue
				}
				entry.Group = append(entry.Group, pageHistoryGroupPart{
					PageID:          other.PageID,
					PageName:        names[other.PageID],
					EntryID:         other.Entry.ID,
					pageHistoryDiff: describePageHistory(other.Snapshot, other.NowCats, other.NowBms),
				})
			}
		}
		entries = append(entries, entry)
	}

	nowWidgets, nowOrder := h.store.GetPageBlocks(pageID)
	for _, snapshot := range h.store.LayoutHistory(pageID) {
		described := describeLayout(snapshot, nowWidgets, nowOrder)
		if !described.Changed {
			continue
		}
		entries = append(entries, pageTimelineEntry{
			ID:   described.ID,
			Kind: "layout",
			At:   described.At,
			pageHistoryDiff: pageHistoryDiff{
				Brings:    sampleNames(described.Brings),
				Removes:   sampleNames(described.Removes),
				Reordered: described.Reordered,
			},
			Widgets: described.Widgets,
		})
	}
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].At > entries[j].At })
	writeJSON(w, map[string]any{"pageId": pageID, "entries": entries})
}

// RestorePageHistoryHandler answers POST /api/pages/{id}/history/{entry}/restore.
func (h *Handlers) RestorePageHistoryHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	pageID, ok := pageIDFromRequest(r)
	if !ok || pageID == unsortedPageID || !h.pageExists(pageID) {
		http.Error(w, "No such page", http.StatusNotFound)
		return
	}
	var body struct {
		AlsoGroup bool `json:"alsoGroup"`
	}
	if raw, _ := io.ReadAll(io.LimitReader(r.Body, 4096)); len(raw) > 0 {
		if err := json.Unmarshal(raw, &body); err != nil {
			http.Error(w, "Invalid body", http.StatusBadRequest)
			return
		}
	}
	id := mux.Vars(r)["entry"]

	// Held until the restore is written, as RestoreTrashItem does, so the IDs
	// and the ceiling still hold then.
	h.netChecksMu.Lock()
	defer h.netChecksMu.Unlock()
	trashChecks := map[string][]NetCheck{}
	for _, item := range h.store.GetTrashItems() {
		if checks := h.restoredNetChecks(item.Bookmark); len(checks) > 0 {
			trashChecks[item.ID] = checks
		}
	}
	result, err := h.store.RestorePageHistory(pageID, id, body.AlsoGroup, r.Header.Get(pageRevHeader), trashChecks)
	switch {
	case err == nil:
		reportPageRevs(w, result.Moves)
		writeJSON(w, map[string]any{"kind": "links", "pageId": pageID, "pages": result.Pages, "rev": h.store.PageRev(pageID)})
		return
	case errors.Is(err, ErrPageStale):
		respondPageStale(w)
		return
	case !errors.Is(err, ErrPageHistoryNotFound):
		respondStorePersistError(w, err)
		return
	}

	// Not a links entry: a layout one, or nothing.
	var found *LayoutSnapshot
	for _, snapshot := range h.store.LayoutHistory(pageID) {
		if snapshot.ID == id {
			s := snapshot
			found = &s
			break
		}
	}
	if found == nil {
		http.Error(w, "No such history entry", http.StatusNotFound)
		return
	}
	widgets := found.Widgets
	if widgets == nil {
		widgets = []Widget{}
	}
	// The tiles answer from a cache keyed by widget; a custom one restored with
	// another address would otherwise show the old address's answer until it ran out.
	for _, widget := range widgets {
		if widget.Type == WidgetTypeCustom {
			customWidgetForget(strconv.Itoa(pageID) + ":" + widget.ID)
		}
	}
	// A save like any other: the layout it replaces is kept as the newest entry.
	if err := h.store.RestoreLayout(pageID, widgets, found.Order); err != nil {
		respondStorePersistError(w, err)
		return
	}
	savedWidgets, savedOrder := h.store.GetPageBlocks(pageID)
	if savedWidgets == nil {
		savedWidgets = []Widget{}
	}
	// The Config widget editor holds the widgets' revision; this tab's copy is
	// out of date after a restore like every other one's.
	w.Header().Set(layoutRevHeader, layoutWidgetsRev(savedWidgets))
	writeJSON(w, map[string]any{"kind": "layout", "pageId": pageID, "widgets": savedWidgets, "order": savedOrder})
}
