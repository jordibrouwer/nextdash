package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
)

/*
The routes behind "Watch feeds".

Reads are open, like /api/feeds. Writes take the write token and a small body.
Everything the dashboard shows about watches comes from watchListFor, so the
list and the answers to writes cannot drift apart.
*/

type watchFeedEntry struct {
	FeedURL         string `json:"feedUrl"`
	Title           string `json:"title,omitempty"`
	IntervalMinutes int    `json:"intervalMinutes"`
	CheckedAt       int64  `json:"checkedAt,omitempty"`
	Failures        int    `json:"failures,omitempty"`
	Retired         bool   `json:"retired,omitempty"`
	LastError       string `json:"lastError,omitempty"`
	LastStatus      int    `json:"lastStatus,omitempty"`
	MovedFrom       string `json:"movedFrom,omitempty"`
	MovedAt         int64  `json:"movedAt,omitempty"`
	// Muted and Paused are the reader's own switches; Include and Exclude the
	// word filter. All four are always present.
	Muted   bool     `json:"muted"`
	Paused  bool     `json:"paused"`
	Include []string `json:"include"`
	Exclude []string `json:"exclude"`
	// TitleFind and TitleReplace are the title cleanup, empty when unset.
	TitleFind    string `json:"titleFind"`
	TitleReplace string `json:"titleReplace"`
}

type watchEntry struct {
	// BookmarkURL is the address as the bookmark has it: the browser makes a
	// key of its own, which is not always written like the one here.
	BookmarkURL string `json:"bookmarkUrl"`
	NewCount    int    `json:"newCount"`
	NewAt       int64  `json:"newAt,omitempty"`
	// Muted is true when every feed of the bookmark is muted.
	Muted  bool      `json:"muted,omitempty"`
	Newest *FeedItem `json:"newest"`
	// NewItems are the newest unread items across the bookmark's feeds, newest
	// first and at most watchNewItemsMax, so the hover card can page through
	// them without a request. NewItems[0] is Newest.
	NewItems []FeedItem       `json:"newItems,omitempty"`
	Feeds    []watchFeedEntry `json:"feeds"`
	// LatestAt and LatestTitle are the newest item of any feed of the
	// bookmark, read or not, by publish time (found time without one).
	LatestAt    int64  `json:"latestAt,omitempty"`
	LatestTitle string `json:"latestTitle,omitempty"`
}

// itemStamp is when an item counts as new for ordering: published, else found.
func itemStamp(it FeedItem) int64 {
	if it.PublishedAt > 0 {
		return it.PublishedAt
	}
	return it.FoundAt
}

// watchExpireCutoff is the oldest FoundAt (milliseconds) that still counts as
// news: now minus the expiry in hours. Zero hours means no cutoff (0).
func watchExpireCutoff(hours int, now time.Time) int64 {
	if hours <= 0 {
		return 0
	}
	return now.Add(-time.Duration(hours) * time.Hour).UnixMilli()
}

// watchCutoff is the cutoff for the reader's expiry setting, right now.
func (h *Handlers) watchCutoff() int64 {
	return watchExpireCutoff(h.store.GetSettings().FeedWatchExpireHours, time.Now())
}

// watchItemUnread is the one rule for what is unread. readAt is the newest
// open of any bookmark copy or "seen"; an item marked after that keeps its
// mark, otherwise it is unread when it was found after readAt. An item found
// before cutoff has expired and is never unread, whatever its mark; a cutoff
// of 0 turns expiry off (reads must never be counted from expiry).
func watchItemUnread(it FeedItem, readAt int64, cutoff int64) bool {
	if cutoff > 0 && it.FoundAt < cutoff {
		return false
	}
	if it.MarkedAt > readAt {
		return !it.MarkedRead
	}
	return it.FoundAt > readAt
}

// watchNewItems are the items of one watch not yet read, by watchItemUnread.
func watchNewItems(w FeedWatch, readAt int64, cutoff int64) []FeedItem {
	var out []FeedItem
	for _, it := range w.Items {
		if watchItemUnread(it, readAt, cutoff) {
			out = append(out, it)
		}
	}
	return out
}

// watchNewItemsMax is how many unread items the list carries per bookmark.
const watchNewItemsMax = 10

func newestItemFirst(items []FeedItem) {
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].FoundAt != items[j].FoundAt {
			return items[i].FoundAt > items[j].FoundAt
		}
		return items[i].PublishedAt > items[j].PublishedAt
	})
}

// watchReadAt is when the news of one bookmark key was last read: the newest
// open of any copy, or an explicit "seen".
func watchReadAt(file FeedWatchFile, bookmarks []Bookmark) map[string]int64 {
	read := map[string]int64{}
	for _, b := range bookmarks {
		key := canonicalBookmarkURLKey(b.URL)
		if b.LastOpened > read[key] {
			read[key] = b.LastOpened
		}
	}
	for key, at := range file.SeenAt {
		if at > read[key] {
			read[key] = at
		}
	}
	return read
}

func watchListFor(file FeedWatchFile, bookmarks []Bookmark, cutoff int64) map[string]watchEntry {
	live := map[string]string{}
	for _, b := range bookmarks {
		if key := canonicalBookmarkURLKey(b.URL); live[key] == "" {
			live[key] = b.URL
		}
	}
	read := watchReadAt(file, bookmarks)
	out := map[string]watchEntry{}
	for _, w := range file.Watches {
		if live[w.BookmarkKey] == "" {
			continue
		}
		entry := out[w.BookmarkKey]
		entry.BookmarkURL = live[w.BookmarkKey]
		entry.Feeds = append(entry.Feeds, watchFeedEntry{
			FeedURL: w.FeedURL, Title: w.Title, IntervalMinutes: w.IntervalMinutes,
			CheckedAt: w.CheckedAt, Failures: w.Failures, Retired: w.Failures >= feedMaxFailures,
			LastError: w.LastError, LastStatus: w.LastStatus, MovedFrom: w.MovedFrom, MovedAt: w.MovedAt,
			Muted: w.Muted, Paused: w.Paused, Include: nonNilWords(w.Include), Exclude: nonNilWords(w.Exclude),
			TitleFind: w.TitleFind, TitleReplace: w.TitleReplace,
		})
		rewrite := w.titleRewrite()
		entry.Muted = w.Muted && (len(entry.Feeds) == 1 || entry.Muted)
		fresh := rewriteFeedItemTitles(rewrite, watchNewItems(w, read[w.BookmarkKey], cutoff))
		entry.NewCount += len(fresh)
		if len(fresh) > 0 {
			newestItemFirst(fresh)
			if w.NewAt > entry.NewAt {
				entry.NewAt = w.NewAt
			}
			if entry.Newest == nil || fresh[0].FoundAt > entry.Newest.FoundAt ||
				(fresh[0].FoundAt == entry.Newest.FoundAt && fresh[0].PublishedAt > entry.Newest.PublishedAt) {
				first := fresh[0]
				first.ImageSource = ""
				entry.Newest = &first
			}
			for i := 0; i < len(fresh) && i < watchNewItemsMax; i++ {
				it := fresh[i]
				it.ImageSource = ""
				entry.NewItems = append(entry.NewItems, it)
			}
			newestItemFirst(entry.NewItems)
			if len(entry.NewItems) > watchNewItemsMax {
				entry.NewItems = entry.NewItems[:watchNewItemsMax]
			}
		}
		for _, list := range [][]FeedItem{w.Items, w.Recent} {
			for _, it := range list {
				if at := itemStamp(it); at > entry.LatestAt {
					entry.LatestAt, entry.LatestTitle = at, rewrite.apply(it.Title)
				}
			}
		}
		out[w.BookmarkKey] = entry
	}
	return out
}

func nonNilWords(in []string) []string {
	if in == nil {
		return []string{}
	}
	return in
}

func writeWatchJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeWatchError(w http.ResponseWriter, status int, code string, extra map[string]any) {
	body := map[string]any{"error": code}
	for k, v := range extra {
		body[k] = v
	}
	writeWatchJSON(w, status, body)
}

// liveWatches counts the watches whose bookmark still exists. A watch left
// behind by a deleted bookmark is not polled and does not count against the
// limit.
func liveWatches(file FeedWatchFile, bookmarks []Bookmark) int {
	live := map[string]bool{}
	for _, b := range bookmarks {
		live[canonicalBookmarkURLKey(b.URL)] = true
	}
	n := 0
	for _, w := range file.Watches {
		if live[w.BookmarkKey] {
			n++
		}
	}
	return n
}

func (h *Handlers) watchListResponse(file FeedWatchFile) map[string]any {
	bookmarks := h.store.GetAllBookmarks()
	return map[string]any{
		"limit":   feedWatchLimit,
		"total":   liveWatches(file, bookmarks),
		"watches": watchListFor(file, bookmarks, h.watchCutoff()),
	}
}

// GetFeedWatches lists every watched bookmark with its unread count.
func (h *Handlers) GetFeedWatches(w http.ResponseWriter, r *http.Request) {
	feedWatchMu.Lock()
	file := readFeedWatchFile()
	feedWatchMu.Unlock()
	writeWatchJSON(w, http.StatusOK, h.watchListResponse(file))
}

// GetFeedWatchItems lists every stored item, read ones too, newest first, each
// flagged unread or not and with where it came from. Without a key it spans
// every watched bookmark. The earlier entries (recent) carry no read state.
func (h *Handlers) GetFeedWatchItems(w http.ResponseWriter, r *http.Request) {
	want := canonicalBookmarkURLKey(r.URL.Query().Get("key"))
	if raw := r.URL.Query().Get("key"); raw != "" && want == "" {
		want = raw
	}
	feedWatchMu.Lock()
	file := readFeedWatchFile()
	feedWatchMu.Unlock()
	bookmarks := h.store.GetAllBookmarks()
	cutoff := h.watchCutoff()
	read := watchReadAt(file, bookmarks)
	first := map[string]Bookmark{}
	for _, b := range bookmarks {
		key := canonicalBookmarkURLKey(b.URL)
		if _, ok := first[key]; !ok {
			first[key] = b
		}
	}
	// raw=1 is the settings panel asking for the titles as the feed wrote them,
	// to try a pattern on.
	rewriteFor := FeedWatch.titleRewrite
	if r.URL.Query().Get("raw") == "1" {
		rewriteFor = func(FeedWatch) *titleRewrite { return nil }
	}
	type outItem struct {
		BookmarkKey  string `json:"bookmarkKey"`
		BookmarkName string `json:"bookmarkName"`
		BookmarkURL  string `json:"bookmarkUrl"`
		FeedTitle    string `json:"feedTitle,omitempty"`
		FeedURL      string `json:"feedUrl"`
		Unread       bool   `json:"unread"`
		FeedItem
	}
	items := []outItem{}
	for _, wt := range file.Watches {
		b, ok := first[wt.BookmarkKey]
		if !ok || (want != "" && wt.BookmarkKey != want) {
			continue
		}
		for _, it := range wt.Items {
			unread := watchItemUnread(it, read[wt.BookmarkKey], cutoff)
			it.ImageSource = "" // the client gets our copy, never the remote address
			it = rewriteFeedItemTitle(rewriteFor(wt), it)
			items = append(items, outItem{wt.BookmarkKey, b.Name, b.URL, wt.Title, wt.FeedURL, unread, it})
		}
	}
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].FoundAt != items[j].FoundAt {
			return items[i].FoundAt > items[j].FoundAt
		}
		return items[i].PublishedAt > items[j].PublishedAt
	})

	// The feeds' other current entries, for the list beside an article: what
	// is not new, newest first. Never an entry already listed above.
	isNew := map[string]bool{}
	for _, it := range items {
		isNew[it.BookmarkKey+"|"+it.ID] = true
	}
	recent := []outItem{}
	for _, wt := range file.Watches {
		b, ok := first[wt.BookmarkKey]
		if !ok || (want != "" && wt.BookmarkKey != want) {
			continue
		}
		for _, it := range filterWatchItems(wt, wt.Recent) {
			if isNew[wt.BookmarkKey+"|"+it.ID] {
				continue
			}
			it = rewriteFeedItemTitle(rewriteFor(wt), it)
			recent = append(recent, outItem{wt.BookmarkKey, b.Name, b.URL, wt.Title, wt.FeedURL, false, it})
		}
	}
	sort.SliceStable(recent, func(i, j int) bool { return recent[i].PublishedAt > recent[j].PublishedAt })
	writeWatchJSON(w, http.StatusOK, map[string]any{"items": items, "recent": recent})
}

// GetFeedWatchCandidates lists the feeds a bookmark's page advertises, plus
// the ones already watched for it, for the picker.
func (h *Handlers) GetFeedWatchCandidates(w http.ResponseWriter, r *http.Request) {
	raw := strings.TrimSpace(r.URL.Query().Get("url"))
	key := canonicalBookmarkURLKey(raw)
	if raw == "" || key == "" {
		writeWatchError(w, http.StatusBadRequest, "no-bookmark", nil)
		return
	}
	type candidate struct {
		URL             string `json:"url"`
		Title           string `json:"title,omitempty"`
		Watched         bool   `json:"watched"`
		IntervalMinutes int    `json:"intervalMinutes,omitempty"`
	}
	var out []candidate
	index := map[string]int{}
	// light=1 is the quick look the bookmark chooser takes at many sites: the
	// page head only, one request, no guessing at the usual addresses.
	light := r.URL.Query().Get("light") == "1"
	timeout := 40 * time.Second
	if light {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()
	found := h.discoverFeedsForURL(ctx, raw)
	if len(found) == 0 && !light {
		// Nothing in the page head: a consent wall, or a site that never
		// advertised its feed. Try the usual addresses.
		found = h.probeCommonFeeds(ctx, raw)
	}
	for _, l := range found {
		index[l.URL] = len(out)
		out = append(out, candidate{URL: l.URL, Title: l.Title})
	}
	feedWatchMu.Lock()
	file := readFeedWatchFile()
	feedWatchMu.Unlock()
	for _, wt := range file.Watches {
		if wt.BookmarkKey != key {
			continue
		}
		if i, ok := index[wt.FeedURL]; ok {
			out[i].Watched, out[i].IntervalMinutes = true, wt.IntervalMinutes
			continue
		}
		out = append(out, candidate{URL: wt.FeedURL, Title: wt.Title, Watched: true, IntervalMinutes: wt.IntervalMinutes})
	}
	if out == nil {
		out = []candidate{}
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{"feeds": out})
}

type watchRequest struct {
	BookmarkURL string `json:"bookmarkUrl"`
	// FeedURL names one feed, for the routes that act on a single watch.
	FeedURL string `json:"feedUrl"`
	// All, on the seen route, marks every watched bookmark's news read.
	All bool `json:"all"`
	// The per-feed settings; a pointer that is absent leaves the setting alone.
	IntervalMinutes *int      `json:"intervalMinutes"`
	Muted           *bool     `json:"muted"`
	Paused          *bool     `json:"paused"`
	Include         *[]string `json:"include"`
	Exclude         *[]string `json:"exclude"`
	TitleFind       *string   `json:"titleFind"`
	TitleReplace    *string   `json:"titleReplace"`
	// Seed, on the watch route, starts a new watch with the feed's ten newest
	// entries as unread news (baselineWatchOpts). The page asks for it; a caller
	// that does not (a script, the MCP tools) gets the plain baseline as before.
	Seed bool `json:"seed"`
	// BookmarkURLs names several bookmarks, for the interval route.
	BookmarkURLs []string `json:"bookmarkUrls"`
	Feeds        []struct {
		FeedURL         string `json:"feedUrl"`
		IntervalMinutes int    `json:"intervalMinutes"`
	} `json:"feeds"`
}

func decodeWatchRequest(w http.ResponseWriter, r *http.Request) (watchRequest, bool) {
	var body watchRequest
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && err != io.EOF {
		http.Error(w, "invalid JSON body", http.StatusBadRequest)
		return body, false
	}
	return body, true
}

func (h *Handlers) bookmarkHasKey(key string) bool {
	if key == "" {
		return false
	}
	for _, b := range h.store.GetAllBookmarks() {
		if canonicalBookmarkURLKey(b.URL) == key {
			return true
		}
	}
	return false
}

// WatchFeeds sets the whole set of feeds watched for one bookmark: new ones
// get a baseline, kept ones only change interval, absent ones are removed.
func (h *Handlers) WatchFeeds(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	body, ok := decodeWatchRequest(w, r)
	if !ok {
		return
	}
	for _, f := range body.Feeds {
		if !validFeedWatchInterval(f.IntervalMinutes) {
			writeWatchError(w, http.StatusBadRequest, "bad-interval", nil)
			return
		}
	}
	key := canonicalBookmarkURLKey(body.BookmarkURL)
	if !h.bookmarkHasKey(key) {
		writeWatchError(w, http.StatusBadRequest, "no-bookmark", nil)
		return
	}

	feedWatchMu.Lock()
	existing := readFeedWatchFile()
	feedWatchMu.Unlock()
	have := map[string]bool{}
	for _, wt := range existing.Watches {
		if wt.BookmarkKey == key {
			have[wt.FeedURL] = true
		}
	}
	others := liveWatches(existing, h.store.GetAllBookmarks())
	for range have {
		others--
	}
	seenReq := map[string]bool{}
	var wanted []struct {
		FeedURL         string `json:"feedUrl"`
		IntervalMinutes int    `json:"intervalMinutes"`
	}
	for _, f := range body.Feeds {
		f.FeedURL = strings.TrimSpace(f.FeedURL)
		if f.FeedURL == "" || seenReq[f.FeedURL] {
			continue
		}
		seenReq[f.FeedURL] = true
		wanted = append(wanted, f)
	}
	if others+len(wanted) > feedWatchLimit {
		writeWatchError(w, http.StatusConflict, "limit", map[string]any{"limit": feedWatchLimit})
		return
	}

	// New feeds are read before anything is saved: one that is not a feed
	// refuses the whole request and leaves the file as it was.
	baselined := map[string]FeedWatch{}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	for _, f := range wanted {
		if have[f.FeedURL] {
			continue
		}
		wt, err := h.baselineWatchOpts(ctx, FeedWatch{BookmarkKey: key, FeedURL: f.FeedURL, IntervalMinutes: f.IntervalMinutes}, body.Seed)
		if err != nil {
			writeWatchError(w, http.StatusUnprocessableEntity, "not-a-feed", map[string]any{"feedUrl": f.FeedURL})
			return
		}
		baselined[f.FeedURL] = wt
	}

	feedWatchMu.Lock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		feedWatchMu.Unlock()
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	kept := make([]FeedWatch, 0, len(file.Watches)+len(wanted))
	interval := map[string]int{}
	for _, f := range wanted {
		interval[f.FeedURL] = f.IntervalMinutes
	}
	for _, wt := range file.Watches {
		if wt.BookmarkKey != key {
			kept = append(kept, wt)
			continue
		}
		if minutes, ok := interval[wt.FeedURL]; ok {
			wt.IntervalMinutes = minutes
			kept = append(kept, wt)
		}
	}
	for _, f := range wanted {
		// A save from another tab may have stored this feed while it was read.
		if wt, ok := baselined[f.FeedURL]; ok && watchIndex(kept, key, f.FeedURL) < 0 {
			kept = append(kept, wt)
		}
	}
	file.Watches = dropDuplicateWatches(kept)
	err = writeFeedWatchFile(file)
	feedWatchMu.Unlock()
	if err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{"watch": watchListFor(file, h.store.GetAllBookmarks(), h.watchCutoff())[key]})
}

// UnwatchFeeds stops every watch of one bookmark and forgets its items.
func (h *Handlers) UnwatchFeeds(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	body, ok := decodeWatchRequest(w, r)
	if !ok {
		return
	}
	key := canonicalBookmarkURLKey(body.BookmarkURL)
	feedWatchMu.Lock()
	defer feedWatchMu.Unlock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	kept := file.Watches[:0:0]
	removed := 0
	for _, wt := range file.Watches {
		if wt.BookmarkKey == key {
			removed++
			continue
		}
		kept = append(kept, wt)
	}
	file.Watches = kept
	delete(file.SeenAt, key)
	if removed > 0 {
		if err := writeFeedWatchFile(file); err != nil {
			http.Error(w, "could not save", http.StatusInternalServerError)
			return
		}
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{"removed": removed})
}

// MarkFeedWatchSeen marks the news of one bookmark as read.
func (h *Handlers) MarkFeedWatchSeen(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	body, ok := decodeWatchRequest(w, r)
	if !ok {
		return
	}
	key := canonicalBookmarkURLKey(body.BookmarkURL)
	if key == "" && !body.All {
		writeWatchError(w, http.StatusBadRequest, "no-bookmark", nil)
		return
	}
	bookmarks := h.store.GetAllBookmarks()
	feedWatchMu.Lock()
	defer feedWatchMu.Unlock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	if file.SeenAt == nil {
		file.SeenAt = map[string]int64{}
	}
	now := time.Now().UnixMilli()
	if body.All {
		for _, b := range bookmarks {
			file.SeenAt[canonicalBookmarkURLKey(b.URL)] = now
		}
	} else {
		file.SeenAt[key] = now
	}
	h.sweepWatchReads(&file, bookmarks)
	if err := writeFeedWatchFile(file); err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{})
}

// MarkFeedWatchRead marks single items of one feed read or unread.
func (h *Handlers) MarkFeedWatchRead(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	var body struct {
		BookmarkURL string   `json:"bookmarkUrl"`
		FeedURL     string   `json:"feedUrl"`
		IDs         []string `json:"ids"`
		Read        bool     `json:"read"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && err != io.EOF {
		http.Error(w, "invalid JSON body", http.StatusBadRequest)
		return
	}
	key := canonicalBookmarkURLKey(body.BookmarkURL)
	if key == "" {
		writeWatchError(w, http.StatusBadRequest, "no-bookmark", nil)
		return
	}
	ids := make(map[string]bool, len(body.IDs))
	for _, id := range body.IDs {
		ids[id] = true
	}
	feedWatchMu.Lock()
	defer feedWatchMu.Unlock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	now := time.Now().UnixMilli()
	changed := false
	for i := range file.Watches {
		wt := &file.Watches[i]
		if wt.BookmarkKey != key || wt.FeedURL != body.FeedURL {
			continue
		}
		for j := range wt.Items {
			if ids[wt.Items[j].ID] {
				wt.Items[j].MarkedRead = body.Read
				wt.Items[j].MarkedAt = now
				changed = true
			}
		}
	}
	bookmarks := h.store.GetAllBookmarks()
	if changed && body.Read {
		h.sweepWatchReads(&file, bookmarks)
	}
	if changed {
		if err := writeFeedWatchFile(file); err != nil {
			http.Error(w, "could not save", http.StatusInternalServerError)
			return
		}
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{"watch": watchListFor(file, bookmarks, h.watchCutoff())[key]})
}

// PollFeedWatchesNow checks every watch regardless of its interval.
func (h *Handlers) PollFeedWatchesNow(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	polled, news := h.pollWatches(ctx, true)
	feedWatchMu.Lock()
	file := readFeedWatchFile()
	feedWatchMu.Unlock()
	writeWatchJSON(w, http.StatusOK, map[string]any{
		"polled":  polled,
		"fresh":   len(news),
		"watches": watchListFor(file, h.store.GetAllBookmarks(), h.watchCutoff()),
	})
}

// RetryFeedWatch gives one paused feed another chance now: its failures are
// forgotten and it is asked once, inside the same round lock as every poll.
func (h *Handlers) RetryFeedWatch(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	body, ok := decodeWatchRequest(w, r)
	if !ok {
		return
	}
	key := canonicalBookmarkURLKey(body.BookmarkURL)
	if !h.bookmarkHasKey(key) {
		writeWatchError(w, http.StatusBadRequest, "no-bookmark", nil)
		return
	}
	feedURL := strings.TrimSpace(body.FeedURL)

	feedWatchRoundMu.Lock()
	defer feedWatchRoundMu.Unlock()
	feedWatchMu.Lock()
	var target *FeedWatch
	for _, wt := range readFeedWatchFile().Watches {
		if wt.BookmarkKey == key && wt.FeedURL == feedURL {
			wt.Failures, wt.TriedAt = 0, 0
			target = &wt
			break
		}
	}
	feedWatchMu.Unlock()
	if target == nil {
		writeWatchError(w, http.StatusNotFound, "not-watched", nil)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	h.runWatchPolls(ctx, []FeedWatch{*target})
	feedWatchMu.Lock()
	file := readFeedWatchFile()
	feedWatchMu.Unlock()
	writeWatchJSON(w, http.StatusOK, map[string]any{"watch": watchListFor(file, h.store.GetAllBookmarks(), h.watchCutoff())[key]})
}

// UpdateFeedWatch changes the settings of one watched feed; what the body
// leaves out stays as it was.
func (h *Handlers) UpdateFeedWatch(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	body, ok := decodeWatchRequest(w, r)
	if !ok {
		return
	}
	if body.IntervalMinutes != nil && !validFeedWatchInterval(*body.IntervalMinutes) {
		writeWatchError(w, http.StatusBadRequest, "bad-interval", nil)
		return
	}
	var include, exclude []string
	if body.Include != nil {
		if include, ok = cleanFilterWords(*body.Include); !ok {
			writeWatchError(w, http.StatusBadRequest, "bad-filter", nil)
			return
		}
	}
	if body.Exclude != nil {
		if exclude, ok = cleanFilterWords(*body.Exclude); !ok {
			writeWatchError(w, http.StatusBadRequest, "bad-filter", nil)
			return
		}
	}
	var titleFind, titleReplace string
	if body.TitleFind != nil || body.TitleReplace != nil {
		if body.TitleFind != nil {
			titleFind = strings.TrimSpace(*body.TitleFind)
		}
		if body.TitleReplace != nil {
			titleReplace = *body.TitleReplace
		}
		if _, err := compileTitleRewrite(titleFind, titleReplace); err != nil {
			writeWatchError(w, http.StatusBadRequest, "bad-title-pattern", nil)
			return
		}
	}
	key := canonicalBookmarkURLKey(body.BookmarkURL)
	feedURL := strings.TrimSpace(body.FeedURL)

	feedWatchMu.Lock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		feedWatchMu.Unlock()
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	i := watchIndex(file.Watches, key, feedURL)
	if key == "" || i < 0 {
		feedWatchMu.Unlock()
		writeWatchError(w, http.StatusNotFound, "not-watched", nil)
		return
	}
	wt := &file.Watches[i]
	if body.TitleFind != nil {
		wt.TitleFind = titleFind
	}
	if body.TitleReplace != nil {
		wt.TitleReplace = strings.TrimSpace(titleReplace)
	}
	if body.IntervalMinutes != nil {
		wt.IntervalMinutes = *body.IntervalMinutes
	}
	if body.Muted != nil {
		wt.Muted = *body.Muted
	}
	if body.Paused != nil {
		if wt.Paused && !*body.Paused {
			// Resumed: forget the failures and ask again soon.
			wt.Failures, wt.TriedAt, wt.CheckedAt = 0, 0, 0
		}
		wt.Paused = *body.Paused
	}
	if body.Include != nil {
		wt.Include = include
	}
	if body.Exclude != nil {
		wt.Exclude = exclude
	}
	err = writeFeedWatchFile(file)
	feedWatchMu.Unlock()
	if err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{"watch": watchListFor(file, h.store.GetAllBookmarks(), h.watchCutoff())[key]})
}

// SetFeedWatchInterval gives every watch of the named bookmarks one interval.
func (h *Handlers) SetFeedWatchInterval(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	body, ok := decodeWatchRequest(w, r)
	if !ok {
		return
	}
	if body.IntervalMinutes == nil || !validFeedWatchInterval(*body.IntervalMinutes) {
		writeWatchError(w, http.StatusBadRequest, "bad-interval", nil)
		return
	}
	keys := map[string]bool{}
	for _, raw := range body.BookmarkURLs {
		if key := canonicalBookmarkURLKey(raw); key != "" {
			keys[key] = true
		}
	}
	changed := 0
	feedWatchMu.Lock()
	file, err := readFeedWatchFileForWrite()
	if err != nil {
		feedWatchMu.Unlock()
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	for i := range file.Watches {
		if keys[file.Watches[i].BookmarkKey] {
			file.Watches[i].IntervalMinutes = *body.IntervalMinutes
			changed++
		}
	}
	if changed > 0 {
		err = writeFeedWatchFile(file)
	}
	feedWatchMu.Unlock()
	if err != nil {
		http.Error(w, "could not save", http.StatusInternalServerError)
		return
	}
	writeWatchJSON(w, http.StatusOK, map[string]any{"changed": changed})
}
