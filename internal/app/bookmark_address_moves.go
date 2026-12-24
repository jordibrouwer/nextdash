package app

import (
	"net/http"
	"strconv"
	"strings"
)

/*
addressEdit is a bookmark that went to another page, another address, or both,
by hand.

A container link names both ("1::https://..."), a watched feed and a status page
row the address alone. A repair from the health view takes them along
(health_https_upgrade.go); a move or an edit in the form left them behind, and
the container lost its bookmark and the feed its news.

Uptime stays: an address typed by hand can be another site. Quick launch stays
too: what was put in there is an address, and an edited one drops out.
*/
type addressEdit struct {
	fromPage, toPage int
	from, to         string
	// pending: the row is still on its old place, and is deleted next.
	pending bool
}

// movedAddressesHeader tells the page that settings changed along with its
// bookmarks (static/js/write-api.js): its own next save would put them back.
const movedAddressesHeader = "X-NextDash-Moved-Addresses"

func (h *Handlers) carryEditedAddresses(w http.ResponseWriter, edits []addressEdit) {
	if len(edits) == 0 {
		return
	}
	// An edit put back gives back what the first one took along, also when the
	// address it had meanwhile is another bookmark's.
	moved, done := map[string]*movedReferences{}, []httpsUpgradeDone{}
	for _, e := range edits {
		if canonicalBookmarkURLKey(e.from) == canonicalBookmarkURLKey(e.to) {
			continue
		}
		d := httpsUpgradeDone{PageID: e.toPage, From: e.from, To: e.to}
		if refs := h.takeMoved(d); refs != nil {
			if h.giveBackMoved(d, refs) {
				w.Header().Set(movedAddressesHeader, "1")
			}
			continue
		}
		done = append(done, d)
	}
	refsFor := func(from, to string) *movedReferences {
		key := movedReferencesKey(from, to)
		if moved[key] == nil {
			moved[key] = &movedReferences{}
		}
		return moved[key]
	}
	raw, onPage, rows, arrived := map[string]int{}, map[string]int{}, map[string]int{}, map[string]int{}
	place := func(page int, address string) string { return strconv.Itoa(page) + "::" + address }
	count := func(page int, address string, by int) {
		key := canonicalBookmarkURLKey(address)
		raw[place(page, strings.TrimSpace(address))] += by
		onPage[place(page, key)] += by
		rows[key] += by
	}
	for _, bm := range h.store.GetAllBookmarks() {
		count(bm.PageID, bm.URL, 1)
	}
	for _, e := range edits {
		if e.pending {
			count(e.fromPage, e.from, -1)
		}
		arrived[canonicalBookmarkURLKey(e.to)]++
	}

	watches, status := map[string]string{}, map[string]string{}
	exact, byKey := map[string]string{}, map[string]string{}
	for _, e := range edits {
		from, to := canonicalBookmarkURLKey(e.from), canonicalBookmarkURLKey(e.to)
		if from == "" || to == "" {
			continue
		}
		if from != to && rows[from] <= 0 {
			watches[from], status[from] = to, strings.TrimSpace(e.to)
		}
		target := place(e.toPage, strings.TrimSpace(e.to))
		if at := place(e.fromPage, strings.TrimSpace(e.from)); raw[at] <= 0 {
			exact[at] = target
		}
		if at := place(e.fromPage, from); onPage[at] <= 0 {
			byKey[at] = target
		}
	}
	if err := carryFeedWatches(watches, func(key string) bool { return rows[key] > arrived[key] }, refsFor); err != nil {
		logWarn(logComponentFeeds, "the watched feeds could not be carried to the new address: %v", err)
	}
	if err := carryStatusPageMonitors(status, nil, refsFor); err != nil {
		logWarn(logComponentHealth, "the status page could not be carried to the new address: %v", err)
	}
	if len(moved) > 0 {
		h.rememberMoved(done, moved)
	}

	apply := func(s *Settings) bool {
		changed := false
		for name, link := range s.DockerBookmarkLinks {
			page, address, ok := strings.Cut(link, "::")
			if !ok {
				continue
			}
			to, ok := exact[page+"::"+strings.TrimSpace(address)]
			if !ok {
				to, ok = byKey[page+"::"+canonicalBookmarkURLKey(address)]
			}
			if ok && to != link {
				s.DockerBookmarkLinks[name], changed = to, true
			}
		}
		return changed
	}
	// GetSettings hands out a copy, so this only looks.
	if s := h.store.GetSettings(); !apply(&s) {
		return
	}
	if err := h.updateSettings(func(s *Settings) { apply(s) }); err != nil {
		logWarn(logComponentHealth, "the container links could not be carried to the moved bookmark: %v", err)
		return
	}
	w.Header().Set(movedAddressesHeader, "1")
}

// pageAddressEdits is the rows of a whole-page save whose address was edited in
// place, as carryServerOwnedBookmarkFields tells them.
func pageAddressEdits(pageID int, before, after []Bookmark) []addressEdit {
	if len(before) != len(after) {
		return nil
	}
	was, is := map[string]bool{}, map[string]bool{}
	for i := range before {
		was[strings.TrimSpace(before[i].URL)] = true
		is[strings.TrimSpace(after[i].URL)] = true
	}
	var edits []addressEdit
	for i := range before {
		from, to := strings.TrimSpace(before[i].URL), strings.TrimSpace(after[i].URL)
		if from != to && !is[from] && !was[to] {
			edits = append(edits, addressEdit{fromPage: pageID, toPage: pageID, from: from, to: to})
		}
	}
	return edits
}
