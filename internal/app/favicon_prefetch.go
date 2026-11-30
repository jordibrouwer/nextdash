package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type prefetchIconsBatchResult struct {
	Total     int  `json:"total"`
	Remaining int  `json:"remaining"`
	Attempted int  `json:"attempted"`
	Applied   int  `json:"applied"`
	Done      bool `json:"done"`
}

type pendingIconBookmark struct {
	index  int
	url    string
	urlKey string
}

func deriveFaviconURL(bookmarkURL string) string {
	bookmarkURL = strings.TrimSpace(bookmarkURL)
	if bookmarkURL == "" {
		return ""
	}
	parsed, err := url.Parse(bookmarkURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return ""
	}
	return parsed.Scheme + "://" + parsed.Host + "/favicon.ico"
}

func iconHostAllowed(host string, allowLocal bool) bool {
	host = strings.TrimSpace(host)
	if host == "" {
		return false
	}
	if allowLocal {
		return true
	}
	return isPublicHost(host)
}

func downloadIconFromURL(sourceURL string, allowLocalHosts bool) (string, error) {
	sourceURL = strings.TrimSpace(sourceURL)
	if sourceURL == "" {
		return "", nil
	}

	parsedURL, err := url.Parse(sourceURL)
	if err != nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") || parsedURL.Hostname() == "" {
		return "", nil
	}
	if !iconHostAllowed(parsedURL.Hostname(), allowLocalHosts) {
		return "", nil
	}

	client := newOutboundHTTPClient(allowLocalHosts, 8*time.Second, 3)

	req, err := http.NewRequest(http.MethodGet, sourceURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "nextDash-icon-fetcher/1.0")

	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", nil
	}

	const maxIconSize = 2 << 20
	limitedBody := io.LimitReader(resp.Body, maxIconSize+1)
	data, err := io.ReadAll(limitedBody)
	if err != nil || len(data) == 0 || len(data) > maxIconSize {
		return "", err
	}

	detectedType := detectImageType(data)
	ext, ok := iconExtensionFromContentType(detectedType)
	if !ok {
		contentType := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
		ext, ok = iconExtensionFromContentType(contentType)
		if !ok {
			return "", nil
		}
	}

	return saveIconBytes(data, ext)
}

func saveIconBytes(data []byte, ext string) (string, error) {
	if ext == ".svg" {
		data = sanitizeSVGContent(data)
		if len(data) == 0 {
			return "", nil
		}
	}

	// A 512 px PNG or a six-size .ico is drawn at 16 to 64 px; see icon_shrink.go.
	data, ext = shrinkIconBytes(data, ext)

	iconsDir := filepath.Join(ResolveDataDir(), "icons")
	if err := os.MkdirAll(iconsDir, 0755); err != nil {
		return "", err
	}
	fileName := "icon-" + randomHex(8) + ext
	filePath := filepath.Join(iconsDir, fileName)
	// Atomic and synced, as the page files that point at it are: served as
	// immutable for a year, a half-written icon after a power cut or a full
	// disk stayed broken.
	if err := writeFileAtomic(filePath, data, 0644); err != nil {
		return "", err
	}
	return fileName, nil
}

func (h *Handlers) fetchAndStoreBookmarkIcon(bookmarkURL string) string {
	bookmarkURL = strings.TrimSpace(bookmarkURL)
	if bookmarkURL == "" {
		return ""
	}
	if err := validateHTTPURL(bookmarkURL, h.allowLocalBookmarks()); err != nil {
		return ""
	}
	// An app the icon sets know: its set icon beats whatever favicon the site
	// serves, so the icon stays empty and the page shows the set's, in the
	// variant the theme asks for.
	if h.bookmarkHasSetIcon(bookmarkURL) {
		return ""
	}

	allowLocal := h.allowLocalBookmarks()
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	preview := h.fetchBookmarkPreview(ctx, bookmarkURL, nil, false)
	// IconSource is the page's own <link rel=icon>. Icon is a local copy the
	// media worker makes later, and is always empty on a fresh fetch like this
	// one -- reading it sent every site straight to /favicon.ico.
	if iconURL := strings.TrimSpace(preview.IconSource); iconURL != "" {
		if fileName, err := downloadIconFromURL(iconURL, allowLocal); err == nil && fileName != "" {
			return fileName
		}
	}

	if fallback := deriveFaviconURL(bookmarkURL); fallback != "" {
		if fileName, err := downloadIconFromURL(fallback, allowLocal); err == nil && fileName != "" {
			return fileName
		}
	}

	return ""
}

func (h *Handlers) startDefaultBookmarkIconPrefetch() {
	if os.Getenv("NEXTDASH_DISABLE_PREFETCH") == "1" {
		return
	}
	goBackground("starter icons", func() {
		h.prefetchMu.Lock()
		defer h.prefetchMu.Unlock()
		h.prefetchDefaultBookmarkIcons()
	})
}

func (h *Handlers) prefetchDefaultBookmarkIcons() {
	for _, pageID := range defaultSeedPageIDs() {
		h.prefetchStarterPageIcons(pageID)
	}
}

func (h *Handlers) prefetchStarterPageIcons(pageID int) {
	const batchLimit = 8
	totalApplied := 0
	offset := 0
	limitedRetries := 0
	for {
		// A hundred starter links is more than a minute of the shared
		// outbound limit, and a refused fetch reads as a site without an
		// icon. Wait for room first, and leave some over for the status
		// checks and feeds that start at the same moment.
		waitForOutboundHeadroom(starterIconHeadroom)
		result := h.prefetchBookmarkIconsBatch(pageID, batchLimit, false, false, offset)
		totalApplied += result.Applied
		if result.Done || result.Attempted == 0 {
			break
		}
		// Failures with the limit spent were refused, not missing: the same
		// batch again once there is room, a few times at most.
		if result.Applied < result.Attempted && globalOutboundLimiter.saturated("global") && limitedRetries < 3 {
			limitedRetries++
			continue
		}
		limitedRetries = 0
		// A bookmark whose favicon can never be fetched (dead URL, timeout,
		// blocked outbound) stays "needing icon" and keeps its place at the
		// front of the list, so the next batch steps past the ones that
		// failed. Fetched ones drop out of the list by themselves. Every
		// round either shrinks the list or moves the offset, so this ends;
		// retrying the same failing fetches at offset 0 would spin forever,
		// and stopping at the first batch with no success left a page of a
		// hundred links half drawn.
		offset = max(0, offset+result.Attempted-result.Applied)
	}
	if totalApplied > 0 {
		logInfo(logComponentServer, "fetched icons for %s on page %d", plural(totalApplied, "starter bookmark", "starter bookmarks"), pageID)
	}
}

func bookmarksNeedingIcons(bookmarks []Bookmark, allowLocal bool) []pendingIconBookmark {
	return collectIconCandidates(bookmarks, allowLocal, false)
}

// collectIconCandidates lists bookmarks whose icon can be fetched. With
// includeExisting the current icon is ignored, so every bookmark with a
// fetchable URL is re-fetched — used by the "refresh all favicons" command to
// replace icons that have gone stale, not just fill in missing ones.
func collectIconCandidates(bookmarks []Bookmark, allowLocal bool, includeExisting bool) []pendingIconBookmark {
	var pending []pendingIconBookmark
	for i, b := range bookmarks {
		if !includeExisting && strings.TrimSpace(b.Icon) != "" {
			continue
		}
		// Set to the letter on purpose: nothing to fill, and Refresh all
		// leaves it alone too.
		if b.IconMode == "letter" {
			continue
		}
		// Picked in the app-icon picker: it keeps the set's file name
		// (sonarr.svg), where a fetched or uploaded icon is icon-<hex>. Refresh
		// all cleared or overwrote that choice.
		if icon := strings.TrimSpace(b.Icon); includeExisting && icon != "" && !generatedIconName.MatchString(icon) {
			continue
		}
		urlStr := strings.TrimSpace(b.URL)
		if urlStr == "" {
			continue
		}
		if err := validateHTTPURL(urlStr, allowLocal); err != nil {
			continue
		}
		pending = append(pending, pendingIconBookmark{
			index:  i,
			url:    urlStr,
			urlKey: canonicalBookmarkURLKey(urlStr),
		})
	}
	return pending
}

// setIconMatcher answers "do the icon sets know this address" for many
// bookmarks with one matcher, so a linked container's image is read once.
func (h *Handlers) setIconMatcher() func(string) bool {
	x := currentIconSets()
	if x == nil {
		return func(string) bool { return false }
	}
	m := h.newBookmarkIconMatcher(context.Background(), x)
	return func(rawURL string) bool { return m.match(rawURL) != nil }
}

func withoutSetIcons(pending []pendingIconBookmark, hasSetIcon func(string) bool) []pendingIconBookmark {
	kept := pending[:0:0]
	for _, p := range pending {
		if !hasSetIcon(p.url) {
			kept = append(kept, p)
		}
	}
	return kept
}

func countBookmarksNeedingIcons(bookmarks []Bookmark, allowLocal bool) int {
	return len(bookmarksNeedingIcons(bookmarks, allowLocal))
}

// prefetchBookmarkIconsBatch fetches one batch of icons for a page.
//
// Two modes. By default only bookmarks without an icon are candidates, and
// progress is measured by how many still lack one — each batch shrinks that set,
// so the caller can loop until Remaining hits 0.
//
// With refreshAll every bookmark is a candidate, so re-fetching does not shrink
// anything. The caller walks the list with `offset` instead, and Remaining is
// whatever sits past the batch just handled.
func (h *Handlers) prefetchBookmarkIconsBatch(pageID, limit int, countOnly bool, refreshAll bool, offset int) prefetchIconsBatchResult {
	bookmarks := h.store.GetBookmarksByPage(pageID)
	allowLocal := h.allowLocalBookmarks()
	hasSetIcon := h.setIconMatcher()
	pending := collectIconCandidates(bookmarks, allowLocal, refreshAll)
	if !refreshAll {
		// A bookmark the icon sets know already shows its set icon: it lacks
		// nothing, and counted as missing it would never stop being missing.
		pending = withoutSetIcons(pending, hasSetIcon)
	}
	total := len(pending)
	if total == 0 {
		return prefetchIconsBatchResult{Done: true}
	}
	if countOnly {
		return prefetchIconsBatchResult{
			Total:     total,
			Remaining: total,
			Done:      false,
		}
	}

	if offset < 0 {
		offset = 0
	}
	if offset >= total {
		return prefetchIconsBatchResult{Total: total, Remaining: 0, Done: true}
	}

	batch := pending[offset:]
	if limit > 0 && len(batch) > limit {
		batch = batch[:limit]
	}

	type iconResult struct {
		index  int
		urlKey string
		icon   string
		clear  bool
	}

	var wg sync.WaitGroup
	results := make(chan iconResult, len(batch))
	for _, item := range batch {
		// Refreshing all: an app the sets know drops the favicon it had, and
		// shows its set icon instead -- the same rule a new bookmark follows.
		if refreshAll && hasSetIcon(item.url) {
			results <- iconResult{index: item.index, urlKey: item.urlKey, clear: true}
			continue
		}
		wg.Add(1)
		go func(idx int, bookmarkURL, key string) {
			defer wg.Done()
			if icon := h.fetchAndStoreBookmarkIcon(bookmarkURL); icon != "" {
				results <- iconResult{index: idx, urlKey: key, icon: icon}
			}
		}(item.index, item.url, item.urlKey)
	}
	wg.Wait()
	close(results)

	updates := make([]PrefetchIconUpdate, 0, len(batch))
	for result := range results {
		updates = append(updates, PrefetchIconUpdate{
			Index:     result.index,
			URLKey:    result.urlKey,
			Icon:      result.icon,
			Overwrite: refreshAll,
			Clear:     result.clear,
		})
	}

	applied := h.store.MergePrefetchBookmarkIcons(pageID, updates)
	// In refreshAll mode a re-fetched bookmark still has an icon, so counting
	// icon-less bookmarks would report 0 remaining after the first batch and cut
	// the run short. Track position in the candidate list instead.
	var remaining int
	if refreshAll {
		remaining = total - (offset + len(batch))
		if remaining < 0 {
			remaining = 0
		}
	} else {
		remaining = len(withoutSetIcons(bookmarksNeedingIcons(h.store.GetBookmarksByPage(pageID), allowLocal), hasSetIcon))
	}

	return prefetchIconsBatchResult{
		Total:     total,
		Remaining: remaining,
		Attempted: len(batch),
		Applied:   applied,
		Done:      remaining == 0 || len(batch) == 0,
	}
}

func (h *Handlers) PrefetchBookmarkIcons(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	if !h.requireSSRFAPIRateLimit(w, r) {
		return
	}

	var req struct {
		PageID    int  `json:"pageId"`
		Limit     int  `json:"limit"`
		CountOnly bool `json:"countOnly"`
		// RefreshAll re-fetches icons for every bookmark on the page, not just
		// the ones missing an icon; Offset walks the list across batches.
		RefreshAll bool `json:"refreshAll"`
		Offset     int  `json:"offset"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	if req.PageID <= 0 {
		http.Error(w, "Invalid page ID", http.StatusBadRequest)
		return
	}

	limit := req.Limit
	if limit <= 0 {
		limit = 4
	}
	if limit > 8 {
		limit = 8
	}

	result := h.prefetchBookmarkIconsBatch(req.PageID, limit, req.CountOnly, req.RefreshAll, req.Offset)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(result)
}

// starterIconHeadroom is how much of the outbound limit a starter icon batch
// waits for: its own eight fetches, each a page and an icon or two, and room
// to spare for everything else running at first start.
const starterIconHeadroom = 40

// waitForOutboundHeadroom waits, two minutes at most, until the shared
// outbound limit has n requests to spare.
func waitForOutboundHeadroom(n int) {
	for i := 0; i < 60 && globalOutboundLimiter.room("global") < n; i++ {
		time.Sleep(2 * time.Second)
	}
}
