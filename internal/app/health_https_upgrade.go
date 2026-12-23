package app

import (
	"encoding/json"
	"net/http"
	neturl "net/url"
	"sort"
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
same route with revert puts the http:// address back, for the Undo.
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

	done := []httpsUpgradeDone{}
	history := map[string]string{}
	pageIDs := make([]int, 0, len(wanted))
	for id := range wanted {
		pageIDs = append(pageIDs, id)
	}
	sort.Ints(pageIDs)
	for _, pageID := range pageIDs {
		keys := wanted[pageID]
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
				current[i].URL = to
				done = append(done, httpsUpgradeDone{PageID: pageID, From: from, To: to})
				history[canonicalBookmarkURLKey(from)] = canonicalBookmarkURLKey(to)
			}
			return current, nil
		})
		if err != nil {
			http.Error(w, "The page could not be saved", http.StatusInternalServerError)
			return
		}
	}
	h.copyHealthHistory(history)
	if len(done) > 0 {
		h.invalidateHealthReportCache()
	}
	writeJSON(w, map[string]any{"converted": done})
}
