package app

import (
	"encoding/json"
	"net/http"
	neturl "net/url"
	"sort"
	"strconv"
	"strings"
)

/*
"Also works with https": an http:// bookmark whose own check already ends on
https, on the same host, can be saved as https.

Nothing new is asked of the site for this. The check follows redirects (five
hops, each through the address guard) and records the host its certificate was
served for (CertHost, ping.go). On an http:// bookmark a CertHost can only mean
the last hop was https; when it names the bookmark's own host (a www. in front
of either side is the same site) the server sent the reader there itself. A LAN
service answering plain http never gets a CertHost and never shows up.

An address with a port other than 80 is left out: http://nas:8080 redirecting
to https://nas says nothing about https://nas:8080.

Converting keeps what belongs to the bookmark: its row is changed in place, so
its checks, opens, tags and health settings stay, and the uptime history kept
under the old address is copied to the new one (the history is filed by
address). The page write files a page-history snapshot like any other, and the
same route with revert puts the http:// address back, for the Undo. Watched
feeds and the public status page name a bookmark by its address too, and follow.

A page holds an address once, as a save insists: a row whose new address is on
the page already is skipped and reported.
*/

// httpsUpgradeTarget returns the https address an http bookmark may move to,
// or "" when the evidence on the bookmark does not allow it.
func httpsUpgradeTarget(bm Bookmark) string {
	u, err := neturl.Parse(strings.TrimSpace(bm.URL))
	if err != nil || !strings.EqualFold(u.Scheme, "http") || u.Host == "" {
		return ""
	}
	if port := u.Port(); port != "" && port != "80" {
		return ""
	}
	certHost := strings.ToLower(strings.TrimSpace(bm.CertHost))
	if certHost == "" || !sameSiteHost(u.Hostname(), certHost) {
		return ""
	}
	u.Scheme = "https"
	u.Host = u.Hostname()
	return u.String()
}

// sameSiteHost treats example.org and www.example.org as one site.
func sameSiteHost(a, b string) bool {
	strip := func(h string) string { return strings.TrimPrefix(strings.ToLower(strings.TrimSpace(h)), "www.") }
	return strip(a) != "" && strip(a) == strip(b)
}

// httpsRevertTarget is the http address a converted bookmark goes back to.
func httpsRevertTarget(raw string) string {
	u, err := neturl.Parse(strings.TrimSpace(raw))
	if err != nil || !strings.EqualFold(u.Scheme, "https") || u.Host == "" {
		return ""
	}
	u.Scheme = "http"
	return u.String()
}

type httpsUpgradeItem struct {
	PageID int    `json:"pageId"`
	URL    string `json:"url"`
}

type httpsUpgradeDone struct {
	PageID int    `json:"pageId"`
	From   string `json:"from"`
	To     string `json:"to"`
}

// addressOnPage reports whether a row other than index has url's address.
func addressOnPage(rows []Bookmark, index int, url string) bool {
	key := canonicalBookmarkURLKey(url)
	for i := range rows {
		if i != index && canonicalBookmarkURLKey(rows[i].URL) == key {
			return true
		}
	}
	return false
}

// carryMovedAddresses takes everything filed under a bookmark's old address to
// the new one: uptime, watched feeds, status page rows and settings.
func (h *Handlers) carryMovedAddresses(done []httpsUpgradeDone) {
	history := map[string]string{}
	for _, d := range done {
		history[canonicalBookmarkURLKey(d.From)] = canonicalBookmarkURLKey(d.To)
	}
	h.copyHealthHistory(history)
	h.carryAddressReferences(done)
}

// carrySettingsAddresses gives the settings that hold a bookmark's address the
// new one. gone is old key to new address, for addresses no bookmark has any
// more; onPage counts the rows per page and address, for the container links.
func (h *Handlers) carrySettingsAddresses(done []httpsUpgradeDone, gone map[string]string, onPage map[string]int) error {
	links := map[string]string{}
	for _, d := range done {
		from := strconv.Itoa(d.PageID) + "::" + canonicalBookmarkURLKey(d.From)
		if onPage[from] == 0 {
			links[from] = strconv.Itoa(d.PageID) + "::" + strings.TrimSpace(d.To)
		}
	}
	apply := func(s *Settings) bool {
		changed := false
		for _, list := range [][]string{s.QuickLaunchAdded, s.QuickLaunchHidden} {
			for i, address := range list {
				if to, ok := gone[canonicalBookmarkURLKey(address)]; ok {
					list[i], changed = to, true
				}
			}
		}
		for name, link := range s.DockerBookmarkLinks {
			page, address, ok := strings.Cut(link, "::")
			if !ok {
				continue
			}
			if to, ok := links[page+"::"+canonicalBookmarkURLKey(address)]; ok {
				s.DockerBookmarkLinks[name], changed = to, true
			}
		}
		return changed
	}
	// GetSettings hands out a copy, so this only looks.
	if s := h.store.GetSettings(); !apply(&s) {
		return nil
	}
	return h.updateSettings(func(s *Settings) { apply(s) })
}

// carryAddressReferences points what is filed under a converted bookmark's old
// address at the new one. While another bookmark still has the old address,
// it stays there.
func (h *Handlers) carryAddressReferences(done []httpsUpgradeDone) {
	if len(done) == 0 {
		return
	}
	rows, onPage, monitored := map[string]int{}, map[string]int{}, map[string]bool{}
	for _, bm := range h.store.GetAllBookmarks() {
		key := canonicalBookmarkURLKey(bm.URL)
		rows[key]++
		onPage[strconv.Itoa(bm.PageID)+"::"+key]++
		monitored[key] = monitored[key] || bm.Monitor
	}
	arrived, target := map[string]int{}, map[string]string{}
	for _, d := range done {
		arrived[canonicalBookmarkURLKey(d.To)]++
		target[canonicalBookmarkURLKey(d.From)] = d.To
	}
	watches, status, gone := map[string]string{}, map[string]string{}, map[string]string{}
	for from, to := range target {
		if rows[from] == 0 {
			gone[from] = strings.TrimSpace(to)
			watches[from] = canonicalBookmarkURLKey(to)
		}
		// The status page reads monitored bookmarks only.
		if rows[from] == 0 || (!monitored[from] && monitored[canonicalBookmarkURLKey(to)]) {
			status[from] = to
		}
	}
	if err := carryFeedWatches(watches, func(key string) bool { return rows[key] > arrived[key] }); err != nil {
		logWarn(logComponentFeeds, "the watched feeds could not be carried to the new address: %v", err)
	}
	if err := carryStatusPageMonitors(status); err != nil {
		logWarn(logComponentHealth, "the status page could not be carried to the new address: %v", err)
	}
	if err := h.carrySettingsAddresses(done, gone, onPage); err != nil {
		logWarn(logComponentHealth, "Quick launch and the container links could not be carried to the new address: %v", err)
	}
}

// carryFeedWatches re-keys watches and their read marks, old key to new.
// wasInUse says whether another bookmark had the new address already: then its
// own watch of the same feed stays, otherwise that one was left behind by a
// deleted bookmark and gives way.
func carryFeedWatches(moved map[string]string, wasInUse func(key string) bool) error {
	if len(moved) == 0 {
		return nil
	}
	feedWatchMu.Lock()
	defer feedWatchMu.Unlock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		return err
	}
	changed := false
	for from, to := range moved {
		inUse := wasInUse(to)
		kept := make([]FeedWatch, 0, len(file.Watches))
		for _, wt := range file.Watches {
			switch wt.BookmarkKey {
			case from:
				changed = true
				if inUse && watchIndex(file.Watches, to, wt.FeedURL) >= 0 {
					continue
				}
				wt.BookmarkKey = to
			case to:
				if !inUse && watchIndex(file.Watches, from, wt.FeedURL) >= 0 {
					continue
				}
			}
			kept = append(kept, wt)
		}
		file.Watches = kept
		if at, ok := file.SeenAt[from]; ok {
			if inUse {
				at = max(at, file.SeenAt[to])
			}
			file.SeenAt[to] = at
			delete(file.SeenAt, from)
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return writeFeedWatchFile(file)
}

// carryStatusPageMonitors gives the services of a converted bookmark its new
// address. moved is old key to new address.
func carryStatusPageMonitors(moved map[string]string) error {
	if len(moved) == 0 {
		return nil
	}
	statusPageMu.Lock()
	defer statusPageMu.Unlock()
	cfg, err := readStatusPage()
	if err != nil {
		return err
	}
	changed := false
	for gi := range cfg.Groups {
		for si := range cfg.Groups[gi].Services {
			s := &cfg.Groups[gi].Services[si]
			to, ok := moved[canonicalBookmarkURLKey(s.MonitorURL)]
			if s.MonitorURL == "" || !ok {
				continue
			}
			// A name that is only the address is kept off the public page by
			// being equal to it, so it moves along.
			if s.Name == s.MonitorURL || s.Name == clipRunes(s.MonitorURL, statusNameMax) {
				s.Name = clipRunes(to, statusNameMax)
			}
			s.MonitorURL = to
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return writeStatusPage(cfg)
}

// copyHealthHistory files the samples and day summaries of one address under
// another as well, merged by time with whatever is already there. A copy, not a
// move: an Undo finds the old address's history where it was.
func (h *Handlers) copyHealthHistory(pairs map[string]string) {
	if len(pairs) == 0 {
		return
	}
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()
	history, err := readHealthHistoryForWrite()
	if err != nil {
		logWarn(logComponentHealth, "the uptime history could not be carried to the https address (%v)", err)
		return
	}
	changed := false
	for from, to := range pairs {
		if from == "" || to == "" || from == to {
			continue
		}
		if samples := history.Samples[from]; len(samples) > 0 {
			seen := map[int64]bool{}
			merged := make([]HealthSample, 0, len(samples)+len(history.Samples[to]))
			for _, s := range append(append([]HealthSample(nil), history.Samples[to]...), samples...) {
				if seen[s.T] {
					continue
				}
				seen[s.T] = true
				merged = append(merged, s)
			}
			sort.Slice(merged, func(i, j int) bool { return merged[i].T < merged[j].T })
			history.Samples[to] = merged
			changed = true
		}
		if days := history.Days[from]; len(days) > 0 {
			if history.Days == nil {
				history.Days = map[string][]HealthDay{}
			}
			seen := map[int64]bool{}
			merged := make([]HealthDay, 0, len(days)+len(history.Days[to]))
			for _, d := range append(append([]HealthDay(nil), history.Days[to]...), days...) {
				if seen[d.D] {
					continue
				}
				seen[d.D] = true
				merged = append(merged, d)
			}
			sort.Slice(merged, func(i, j int) bool { return merged[i].D < merged[j].D })
			history.Days[to] = merged
			changed = true
		}
	}
	if !changed {
		return
	}
	if err := writeHealthHistoryFile(history); err != nil {
		logWarn(logComponentHealth, "the uptime history could not be carried to the https address (%v)", err)
	}
}

// HTTPSUpgrade converts http bookmarks to https (POST /api/bookmarks/https-upgrade),
// or with revert puts converted ones back.
func (h *Handlers) HTTPSUpgrade(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	var req struct {
		Items  []httpsUpgradeItem `json:"items"`
		Revert bool               `json:"revert"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	if len(req.Items) == 0 {
		http.Error(w, "No items", http.StatusBadRequest)
		return
	}
	wanted := map[int]map[string]bool{}
	for _, item := range req.Items {
		key := canonicalBookmarkURLKey(item.URL)
		if item.PageID <= 0 || key == "" {
			http.Error(w, "Invalid bookmark reference", http.StatusBadRequest)
			return
		}
		if wanted[item.PageID] == nil {
			wanted[item.PageID] = map[string]bool{}
		}
		wanted[item.PageID][key] = true
	}

	done, skipped := []httpsUpgradeDone{}, []httpsUpgradeDone{}
	failed := false
	pageIDs := make([]int, 0, len(wanted))
	for id := range wanted {
		pageIDs = append(pageIDs, id)
	}
	sort.Ints(pageIDs)
	for _, pageID := range pageIDs {
		keys := wanted[pageID]
		saved := len(done)
		err := h.store.MutateBookmarksOnPage(pageID, func(current []Bookmark) ([]Bookmark, error) {
			for i := range current {
				from := current[i].URL
				if !keys[canonicalBookmarkURLKey(from)] {
					continue
				}
				to := ""
				if req.Revert {
					to = httpsRevertTarget(from)
				} else {
					to = httpsUpgradeTarget(current[i])
				}
				if to == "" {
					continue
				}
				if addressOnPage(current, i, to) {
					skipped = append(skipped, httpsUpgradeDone{PageID: pageID, From: from, To: to})
					continue
				}
				current[i].URL = to
				done = append(done, httpsUpgradeDone{PageID: pageID, From: from, To: to})
			}
			return current, nil
		})
		if err != nil {
			// The pages before this one are saved: what belongs to them moves too.
			done, failed = done[:saved], true
			break
		}
	}
	h.carryMovedAddresses(done)
	if len(done) > 0 {
		h.invalidateHealthReportCache()
	}
	if failed {
		http.Error(w, "The page could not be saved", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]any{"converted": done, "skipped": skipped})
}
