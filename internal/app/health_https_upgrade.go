package app

import (
	"encoding/json"
	"net/http"
	neturl "net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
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
	// Checked at another address, or ended on another port than https has: that
	// says nothing about this address with an s in it.
	if strings.TrimSpace(bm.CheckURL) != "" || bm.CertPort != "" {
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
	history, back := map[string]string{}, map[string]*movedHistory{}
	arrived := map[string]int{}
	for _, d := range done {
		from, to := canonicalBookmarkURLKey(d.From), canonicalBookmarkURLKey(d.To)
		arrived[to]++
		if own := h.movedHistoryOf(d); own != nil {
			back[to] = own
			continue
		}
		history[from] = to
	}
	rows := map[string]int{}
	for _, bm := range h.store.GetAllBookmarks() {
		rows[canonicalBookmarkURLKey(bm.URL)]++
	}
	left := h.copyHealthHistory(history, back, func(key string) bool { return rows[key] > arrived[key] })
	h.carryAddressReferences(done, left)
}

// movedHistory is the uptime an address had when its bookmark moved onto one
// that another bookmark was checked at already. The two are not one record:
// merged, the site that was always up read as down half the time. So it stays
// behind, and an Undo puts it back.
type movedHistory struct {
	samples []HealthSample
	days    []HealthDay
}

// movedHistoryOf is what the move that d undoes left behind, if anything.
func (h *Handlers) movedHistoryOf(d httpsUpgradeDone) *movedHistory {
	movedReferencesMu.Lock()
	defer movedReferencesMu.Unlock()
	if refs := h.movedReferences[movedReferencesKey(d.To, d.From)]; refs != nil {
		return refs.history
	}
	return nil
}

/*
movedReferences is what one address's move took along, for the way back.

The rule that moves things -- no bookmark has the old address any more -- does
not run backwards: with the new address on another page as well, an Undo found
it in use and left Quick launch, the watched feeds and the status page there.
So a move is remembered, and its reverse gives back exactly that. Kept in
memory: an Undo is minutes away, and after a restart the rule still applies.
*/
type movedReferences struct {
	added, hidden       bool // Quick launch held the old address
	addedOwn, hiddenOwn bool // and the new one as well
	links               []string
	watches             []movedWatch
	seen                bool
	services            []string
	history             *movedHistory
}

type movedWatch struct {
	watch FeedWatch
	// own: the new address watched the same feed already.
	own bool
}

const movedReferencesMax = 1000

var movedReferencesMu sync.Mutex

// movedReferencesKey names a move by its two addresses. They are canonical,
// unless only a slash or a fragment changed and that makes them the same.
func movedReferencesKey(from, to string) string {
	a, b := canonicalBookmarkURLKey(from), canonicalBookmarkURLKey(to)
	if a == b {
		a, b = strings.TrimSpace(from), strings.TrimSpace(to)
	}
	return a + "\n" + b
}

func (h *Handlers) rememberMoved(done []httpsUpgradeDone, moved map[string]*movedReferences) {
	movedReferencesMu.Lock()
	defer movedReferencesMu.Unlock()
	if h.movedReferences == nil || len(h.movedReferences)+len(done) > movedReferencesMax {
		h.movedReferences = map[string]*movedReferences{}
	}
	for _, d := range done {
		key := movedReferencesKey(d.From, d.To)
		if refs := moved[key]; refs != nil {
			h.movedReferences[key] = refs
		}
	}
}

// takeMoved is the remembered move that d undoes, once.
func (h *Handlers) takeMoved(d httpsUpgradeDone) *movedReferences {
	movedReferencesMu.Lock()
	defer movedReferencesMu.Unlock()
	key := movedReferencesKey(d.To, d.From)
	refs := h.movedReferences[key]
	delete(h.movedReferences, key)
	return refs
}

// giveBackMoved puts what a move took along back under the address it is
// undone to: d.From is the address it had meanwhile.
// giveBackMoved reports whether it changed the settings.
func (h *Handlers) giveBackMoved(d httpsUpgradeDone, refs *movedReferences) bool {
	from, to := canonicalBookmarkURLKey(d.From), canonicalBookmarkURLKey(d.To)
	if len(refs.watches) > 0 && from != to {
		if err := giveBackWatches(from, to, refs); err != nil {
			logWarn(logComponentFeeds, "the watched feeds could not be given back to the old address: %v", err)
		}
	}
	if len(refs.services) > 0 {
		if err := carryStatusPageMonitors(map[string]string{from: d.To}, refs.services, nil); err != nil {
			logWarn(logComponentHealth, "the status page could not be given back to the old address: %v", err)
		}
	}
	if !refs.added && !refs.hidden && len(refs.links) == 0 {
		return false
	}
	target := strings.TrimSpace(d.To)
	back := func(list []string, own bool) []string {
		if containsString(list, target) {
			return list
		}
		for i, address := range list {
			if canonicalBookmarkURLKey(address) != from {
				continue
			}
			if own {
				return append(list, target)
			}
			list[i] = target
			return list
		}
		return list
	}
	page := strconv.Itoa(d.PageID)
	err := h.updateSettings(func(s *Settings) {
		if refs.added {
			s.QuickLaunchAdded = back(s.QuickLaunchAdded, refs.addedOwn)
		}
		if refs.hidden {
			s.QuickLaunchHidden = back(s.QuickLaunchHidden, refs.hiddenOwn)
		}
		for _, name := range refs.links {
			at, address, ok := strings.Cut(s.DockerBookmarkLinks[name], "::")
			if ok && at == page && canonicalBookmarkURLKey(address) == from {
				s.DockerBookmarkLinks[name] = page + "::" + target
			}
		}
	})
	if err != nil {
		logWarn(logComponentHealth, "Quick launch and the container links could not be given back to the old address: %v", err)
		return false
	}
	return true
}

func giveBackWatches(from, to string, refs *movedReferences) error {
	feedWatchMu.Lock()
	defer feedWatchMu.Unlock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		return err
	}
	changed := false
	var stats [][2]string
	for _, m := range refs.watches {
		at := watchIndex(file.Watches, from, m.watch.FeedURL)
		// Unwatched since, or back already.
		if at < 0 || watchIndex(file.Watches, to, m.watch.FeedURL) >= 0 {
			continue
		}
		if !m.own {
			stats = append(stats, [2]string{feedStatsID(from, m.watch.FeedURL), feedStatsID(to, m.watch.FeedURL)})
		}
		if m.own {
			watch := m.watch
			watch.BookmarkKey = to
			file.Watches = append(file.Watches, watch)
		} else {
			file.Watches[at].BookmarkKey = to
		}
		changed = true
	}
	if !changed {
		return nil
	}
	if at, ok := file.SeenAt[from]; ok && refs.seen {
		file.SeenAt[to] = max(at, file.SeenAt[to])
		if watchIndexByKey(file.Watches, from) < 0 {
			delete(file.SeenAt, from)
		}
	}
	if err := writeFeedWatchFile(file); err != nil {
		return err
	}
	moveFeedStats(stats)
	return nil
}

/*
carrySettingsAddresses gives the settings that hold a bookmark's address the
new one. gone is old key to new address, for addresses no bookmark has any more.

Quick launch and the container links are read letter for letter, where the key
drops a closing slash and a #fragment. So an address that is gone as written is
moved too, and a repair that only adds a slash takes them along.
*/
func (h *Handlers) carrySettingsAddresses(done []httpsUpgradeDone, gone map[string]string, all []Bookmark, refsFor func(from, to string) *movedReferences) error {
	raw, rawOnPage, onPage := map[string]int{}, map[string]int{}, map[string]int{}
	for _, bm := range all {
		page, address := strconv.Itoa(bm.PageID)+"::", strings.TrimSpace(bm.URL)
		raw[address]++
		rawOnPage[page+address]++
		onPage[page+canonicalBookmarkURLKey(address)]++
	}
	goneRaw, linksRaw, links := map[string]string{}, map[string]string{}, map[string]string{}
	for _, d := range done {
		page, from, to := strconv.Itoa(d.PageID)+"::", strings.TrimSpace(d.From), strings.TrimSpace(d.To)
		if raw[from] == 0 {
			goneRaw[from] = to
		}
		if rawOnPage[page+from] == 0 {
			linksRaw[page+from] = to
		}
		if key := page + canonicalBookmarkURLKey(from); onPage[key] == 0 {
			links[key] = to
		}
	}
	moveTo := func(address, page string, exact, byKey map[string]string) (string, bool) {
		if to, ok := exact[page+strings.TrimSpace(address)]; ok {
			return to, true
		}
		to, ok := byKey[page+canonicalBookmarkURLKey(address)]
		return to, ok
	}
	// note is nil for the pass that only looks.
	apply := func(s *Settings, note func(from, to string) *movedReferences) bool {
		changed := false
		for which, list := range [][]string{s.QuickLaunchAdded, s.QuickLaunchHidden} {
			for i, address := range list {
				to, ok := moveTo(address, "", goneRaw, gone)
				if !ok {
					continue
				}
				if note != nil {
					refs, own := note(address, to), containsString(list, to)
					if which == 0 {
						refs.added, refs.addedOwn = true, own
					} else {
						refs.hidden, refs.hiddenOwn = true, own
					}
				}
				list[i], changed = to, true
			}
		}
		for name, link := range s.DockerBookmarkLinks {
			page, address, ok := strings.Cut(link, "::")
			if !ok {
				continue
			}
			to, ok := moveTo(address, page+"::", linksRaw, links)
			if !ok {
				continue
			}
			if note != nil {
				refs := note(address, to)
				refs.links = append(refs.links, name)
			}
			s.DockerBookmarkLinks[name], changed = page+"::"+to, true
		}
		return changed
	}
	// GetSettings hands out a copy, so this only looks.
	if s := h.store.GetSettings(); !apply(&s, nil) {
		return nil
	}
	return h.updateSettings(func(s *Settings) { apply(s, refsFor) })
}

// carryAddressReferences points what is filed under a converted bookmark's old
// address at the new one. While another bookmark still has the old address,
// it stays there.
// history is the uptime that stayed behind, by old key (copyHealthHistory).
func (h *Handlers) carryAddressReferences(done []httpsUpgradeDone, history map[string]*movedHistory) {
	if len(done) == 0 {
		return
	}
	undone := map[int]bool{}
	for i, d := range done {
		if refs := h.takeMoved(d); refs != nil {
			h.giveBackMoved(d, refs)
			undone[i] = true
		}
	}
	moved := map[string]*movedReferences{}
	refsFor := func(from, to string) *movedReferences {
		key := movedReferencesKey(from, to)
		if moved[key] == nil {
			moved[key] = &movedReferences{}
		}
		return moved[key]
	}
	all := h.store.GetAllBookmarks()
	rows, monitored := map[string]int{}, map[string]bool{}
	for _, bm := range all {
		key := canonicalBookmarkURLKey(bm.URL)
		rows[key]++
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
	if err := carryFeedWatches(watches, func(key string) bool { return rows[key] > arrived[key] }, refsFor); err != nil {
		logWarn(logComponentFeeds, "the watched feeds could not be carried to the new address: %v", err)
	}
	if err := carryStatusPageMonitors(status, nil, refsFor); err != nil {
		logWarn(logComponentHealth, "the status page could not be carried to the new address: %v", err)
	}
	if err := h.carrySettingsAddresses(done, gone, all, refsFor); err != nil {
		logWarn(logComponentHealth, "Quick launch and the container links could not be carried to the new address: %v", err)
	}
	for i, d := range done {
		// What an undo leaves behind is no history to give back: remembered,
		// the same move made again was taken for an undo, and the address went
		// without every check since. So each move that is none is remembered,
		// also with nothing taken along, for its undo to be known by.
		if undone[i] {
			continue
		}
		refsFor(d.From, d.To).history = history[canonicalBookmarkURLKey(d.From)]
	}
	h.rememberMoved(done, moved)
}

// carryFeedWatches re-keys watches and their read marks, old key to new.
// wasInUse says whether another bookmark had the new address already: then its
// own watch of the same feed stays, otherwise that one was left behind by a
// deleted bookmark and gives way.
func carryFeedWatches(moved map[string]string, wasInUse func(key string) bool, refsFor func(from, to string) *movedReferences) error {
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
	var stats [][2]string
	for from, to := range moved {
		inUse := wasInUse(to)
		kept := make([]FeedWatch, 0, len(file.Watches))
		for _, wt := range file.Watches {
			switch wt.BookmarkKey {
			case from:
				changed = true
				own := inUse && watchIndex(file.Watches, to, wt.FeedURL) >= 0
				refs := refsFor(from, to)
				refs.watches = append(refs.watches, movedWatch{watch: wt, own: own})
				if own {
					continue
				}
				stats = append(stats, [2]string{feedStatsID(from, wt.FeedURL), feedStatsID(to, wt.FeedURL)})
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
			refsFor(from, to).seen = true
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
	if err := writeFeedWatchFile(file); err != nil {
		return err
	}
	moveFeedStats(stats)
	return nil
}

// carryStatusPageMonitors gives the services of a converted bookmark its new
// address. moved is old key to new address; only limits it to those services,
// when set.
func carryStatusPageMonitors(moved map[string]string, only []string, refsFor func(from, to string) *movedReferences) error {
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
			if s.MonitorURL == "" || !ok || (only != nil && !containsString(only, s.ID)) {
				continue
			}
			if refsFor != nil {
				refs := refsFor(s.MonitorURL, to)
				refs.services = append(refs.services, s.ID)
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
// move: an Undo finds the old address's history where it was. An address that
// inUse says another bookmark has, and that has a record of its own, keeps that
// one; the history it did not get is returned by its old key. back is put under
// its key as it is.
func (h *Handlers) copyHealthHistory(pairs map[string]string, back map[string]*movedHistory, inUse func(key string) bool) map[string]*movedHistory {
	left := map[string]*movedHistory{}
	if len(pairs) == 0 && len(back) == 0 {
		return left
	}
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()
	history, err := readHealthHistoryForWrite()
	if err != nil {
		logWarn(logComponentHealth, "the uptime history could not be carried to the https address (%v)", err)
		return left
	}
	changed := false
	file := func(to string, samples []HealthSample, days []HealthDay) {
		if len(samples) > 0 {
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
		if len(days) > 0 {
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
	for from, to := range pairs {
		if from == "" || to == "" || from == to {
			continue
		}
		if inUse(to) && len(history.Samples[to])+len(history.Days[to]) > 0 {
			left[from] = &movedHistory{
				samples: append([]HealthSample(nil), history.Samples[from]...),
				days:    append([]HealthDay(nil), history.Days[from]...),
			}
			continue
		}
		file(to, history.Samples[from], history.Days[from])
	}
	for to, own := range back {
		file(to, own.samples, own.days)
	}
	if !changed {
		return left
	}
	if err := writeHealthHistoryFile(history); err != nil {
		logWarn(logComponentHealth, "the uptime history could not be carried to the https address (%v)", err)
	}
	return left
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
	var changes []bookmarkChange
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
				row := current[i]
				row.PageID = pageID
				changes = append(changes, bookmarkChange{row, []string{"url"}})
			}
			return current, nil
		})
		if err != nil {
			// The pages before this one are saved: what belongs to them moves too.
			done, changes, failed = done[:saved], changes[:saved], true
			break
		}
	}
	h.carryMovedAddresses(done)
	if len(done) > 0 {
		h.invalidateHealthReportCache()
		logBookmarkChanges(changes, r)
	}
	if failed {
		http.Error(w, "The page could not be saved", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]any{"converted": done, "skipped": skipped})
}
