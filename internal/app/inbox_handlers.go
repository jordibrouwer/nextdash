package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (h *Handlers) GetInbox(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	items := h.store.GetInboxItems()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
	})
}

func (h *Handlers) AddInboxItem(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}

	var request struct {
		URL    string `json:"url"`
		Title  string `json:"title"`
		Source string `json:"source"`
		Note   string `json:"note"`
		// Tags were silently dropped before this: InboxLink carries them and
		// AddInboxLink normalises them, but the request struct had no field, so
		// anything posting tags — the extension, a script — lost them on the
		// way in with no error to notice.
		Tags []string `json:"tags"`
		// Sent by an import of an exported inbox: when each link was saved and
		// read, and until when it sleeps (Unix ms).
		AddedAt      int64 `json:"addedAt"`
		ReadAt       int64 `json:"readAt"`
		SnoozedUntil int64 `json:"snoozedUntil"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	url := strings.TrimSpace(request.URL)
	// validateBookmarkURL deliberately allows an empty string — a bookmark may
	// have no URL. An inbox item is nothing but a URL, so the emptiness has to be
	// caught here; without this it slipped through and failed deeper as a generic
	// 500, reporting a client mistake as a server fault.
	if url == "" {
		http.Error(w, "URL is required", http.StatusBadRequest)
		return
	}
	if err := h.validateBookmarkURL(url); err != nil {
		http.Error(w, fmt.Sprintf("Invalid URL: %v", err), http.StatusBadRequest)
		return
	}
	if inboxURLTooLong(url) {
		http.Error(w, "URL is too long", http.StatusBadRequest)
		return
	}

	if err := checkInboxNoteLength(request.Note); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	settings := h.store.GetSettings()
	dedupe := settings.InboxDedupeUrls
	// No cap: the inbox keeps every link until you deal with it. The store
	// still takes a limit (0 = none), so nothing here drops an older link.
	const maxItems = 0

	now := time.Now().UnixMilli()
	link := InboxLink{
		URL:     url,
		Title:   strings.TrimSpace(request.Title),
		Source:  strings.TrimSpace(request.Source),
		Note:    strings.TrimSpace(request.Note),
		Tags:    request.Tags,
		AddedAt: inboxTimeUpTo(request.AddedAt, now),
		ReadAt:  inboxTimeUpTo(request.ReadAt, now),
	}
	if request.SnoozedUntil > now {
		link.SnoozedUntil = request.SnoozedUntil
	}

	created, evicted, err := h.store.AddInboxLink(link, dedupe, maxItems)
	if err != nil {
		if errors.Is(err, ErrInboxDuplicateURL) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			// `created` is the item already holding this URL, not a zero value:
			// AddInboxLink's dedupe branch returns the existing entry alongside
			// the error, which is what lets the client jump to it.
			json.NewEncoder(w).Encode(map[string]any{
				"error":   "duplicate_url",
				"message": "URL already in inbox",
				"item":    created,
			})
			return
		}
		// Same reasoning as the restore path below: a full inbox is not a server
		// fault, and the add is the case where reporting success would lose the
		// item silently — the client believes it landed and only finds out on the
		// next reload.
		if errors.Is(err, ErrInboxAtCapacity) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			json.NewEncoder(w).Encode(map[string]any{
				"error":   "at_capacity",
				"message": "Inbox is full",
			})
			return
		}
		if !respondStorePersistError(w, err) {
			return
		}
		http.Error(w, "Failed to save inbox item", http.StatusInternalServerError)
		return
	}

	// Favicons of items the capacity trim dropped. Cleaned up here rather than
	// inside the store: removeUnusedIconFile takes the store lock, which
	// AddInboxLink still holds, and it has to see the saved state before it can
	// tell whether an icon is still referenced.
	for _, item := range evicted {
		h.store.removeUnusedIconFile(item.Icon)
	}

	h.store.RecordInboxEvent(InboxEvent{
		Type:   inboxEventAdded,
		Source: created.Source,
		AtMs:   now, // not AddedAt: an imported link is added today
	})

	// Respond immediately; enrich preview metadata asynchronously.
	//
	// `evicted` tells the client that adding this link pushed older ones out at
	// the capacity cap. It used to happen in silence: items the user had saved
	// simply stopped existing, with nothing said at the moment it was caused.
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status":  "success",
		"item":    created,
		"evicted": len(evicted),
	})
	h.enrichInboxPreviewAsync(created.ID, url)
}

// inboxItemNeedsIconFetch reports whether the startup backfill should try to
// fetch a favicon for this item.
//
// Extracted from the loop rather than written inline so the rule can be tested
// without a network fetch: the loop itself downloads from the item's own host,
// which a test cannot drive. Keeping the decision here means the test binds to
// the code that actually runs instead of a copy of it.
//
// IconFetchedAt is the part worth stating. It records that an attempt happened,
// not that one succeeded — plenty of sites simply have no favicon, and without
// this the same doomed fetches re-ran on every restart for the life of the item.
func inboxItemNeedsIconFetch(item InboxLink) bool {
	if strings.TrimSpace(item.URL) == "" {
		return false
	}
	if strings.TrimSpace(item.Icon) != "" {
		return inboxIconMissing(item.Icon)
	}
	return item.IconFetchedAt == 0
}

// inboxIconMissing says whether an item names a stored icon file that is not
// on disk. An older cleanup removed icons while inbox.json could not be read;
// the items kept the name, and every load asked for a file that was gone.
func inboxIconMissing(icon string) bool {
	name := strings.TrimSpace(icon)
	if name == "" || strings.ContainsAny(name, "/:\\") {
		return false
	}
	_, err := os.Stat(filepath.Join(ResolveDataDir(), "icons", name))
	return os.IsNotExist(err)
}

// backfillInboxIconsAsync fetches favicons for existing inbox items that predate
// icon storage (added before Icon was a field, or whose enrichment ran without it).
// Runs once at startup, off the request path, and mirrors the bookmark icon
// prefetch: bounded, best-effort, and silent when there is nothing to do.
func (h *Handlers) backfillInboxIconsAsync() {
	if os.Getenv("NEXTDASH_DISABLE_PREFETCH") == "1" {
		return
	}
	goBackground("inbox icon backfill", func() { h.backfillInboxIcons(downloadIconFromURL) })
}

// healInboxImagesAsync brings back the pictures of saved links whose file is
// gone. An inbox item keeps only our copy's path, and nothing else asks for it
// again.
func (h *Handlers) healInboxImagesAsync() {
	if os.Getenv("NEXTDASH_DISABLE_PREFETCH") == "1" {
		return
	}
	goBackground("inbox pictures", func() { h.healInboxImages(downloadPreviewImage) })
}

func (h *Handlers) healInboxImages(download func(string, bool) (string, error)) {
	prefix := "/data/" + previewImageDirName + "/"
	for _, item := range h.store.GetInboxItems() {
		gone := item.PreviewImage
		if !strings.HasPrefix(gone, prefix) || previewMediaPresent(gone) {
			continue
		}
		key := canonicalBookmarkURLKey(item.URL)
		preview, ok := h.storedPreview(key)
		if preview.ImageSource == "" && (!ok || !previewCacheEntryValid(preview)) {
			// Not on record any more: the page itself says it.
			if globalOutboundLimiter.saturated("global") {
				return // the rest is for the next start
			}
			preview = h.fetchBookmarkPreview(context.Background(), item.URL, nil, false)
			if preview.ImageSource != "" {
				_ = h.mergePreviewCacheUpdates(map[string]BookmarkPreview{key: preview})
			}
		}
		if preview.ImageSource == "" {
			continue
		}
		if !previewMediaPresent(preview.Image) {
			name, err := download(preview.ImageSource, h.allowLocalBookmarks())
			if errors.Is(err, errOutboundRateLimited) {
				return // the rest is for the next start
			}
			if err != nil || name == "" {
				continue
			}
			preview.Image, preview.ImageFetchedAt = prefix+name, time.Now().UnixMilli()
			h.applyPreviewMedia(key, preview)
		}
		if preview.Image == gone {
			continue // the same picture has the same name
		}
		_, _ = h.store.UpdateInboxLink(item.ID, func(link *InboxLink) error {
			if link.PreviewImage == gone {
				link.PreviewImage = preview.Image
			}
			return nil
		})
	}
}

// backfillInboxIcons is the backfill's loop, with the download passed in so a
// test can stand in for the network.
func (h *Handlers) backfillInboxIcons(download func(string, bool) (string, error)) {
	items := h.store.GetInboxItems()
	allowLocal := h.allowLocalBookmarks()
	applied := 0
	for _, item := range items {
		if !inboxItemNeedsIconFetch(item) {
			continue
		}
		iconFile := ""
		// A refusal by the outbound limit is not "this site has no icon":
		// a startup with more waiting links than the limit allows stamped
		// the rest as tried, and they never got one.
		limited := false
		if fallback := deriveFaviconURL(item.URL); fallback != "" {
			if name, err := download(fallback, allowLocal); err == nil {
				iconFile = name
			} else if errors.Is(err, errOutboundRateLimited) {
				limited = true
			}
		}
		id := item.ID
		file := iconFile
		// The name an item had for a file that is gone: replaced by the
		// new one, or dropped when nothing could be fetched, so the row
		// shows its glyph instead of asking for the missing file again.
		gone := ""
		if inboxIconMissing(item.Icon) {
			gone = strings.TrimSpace(item.Icon)
		}
		attemptedAt := time.Now().UnixMilli()
		// Stamped whether or not the fetch produced a file: the stamp records
		// that the attempt happened, which is exactly what a failure needs to
		// leave behind. A success stamps it too, so the field always means
		// "last attempted" rather than "last failed". Only a fetch the limit
		// refused is left unstamped: it did not happen, and is asked again.
		if _, err := h.store.UpdateInboxLink(id, func(link *InboxLink) error {
			// Re-check under the store lock: another path may have set it since.
			if gone != "" && strings.TrimSpace(link.Icon) == gone {
				link.Icon = ""
			}
			if file != "" && strings.TrimSpace(link.Icon) == "" {
				link.Icon = file
			}
			if file != "" || !limited {
				link.IconFetchedAt = attemptedAt
			}
			return nil
		}); err == nil && file != "" {
			applied++
		}
	}
	if applied > 0 {
		logInfo(logComponentServer, "fetched icons for %s in the inbox", plural(applied, "item", "items"))
	}
}

func (h *Handlers) enrichInboxPreviewAsync(itemID, url string) {
	/*
	 * The same brake its sibling above already has.
	 *
	 * This goroutine outlives the request: it fetches a preview, downloads an
	 * icon and then writes the item back. Under `go test` that write lands
	 * wherever the data directory points *by the time it finishes*, which is
	 * the next test's t.TempDir -- and a file appearing there mid-teardown
	 * fails that test with "TempDir RemoveAll cleanup: directory not empty",
	 * on a test that never touched the inbox. TestAddInboxItemKeepsTags was
	 * the one adding the item; the failure landed on whoever came after.
	 */
	if os.Getenv("NEXTDASH_DISABLE_PREFETCH") == "1" {
		return
	}
	itemID = strings.TrimSpace(itemID)
	url = strings.TrimSpace(url)
	if itemID == "" || url == "" {
		return
	}
	goBackground("inbox preview", func() {
		preview := h.fetchBookmarkPreview(context.Background(), url, &PreviewCacheFile{Cache: map[string]BookmarkPreview{}}, true)

		// Download and store the site favicon so the inbox shows the real icon like
		// the health view, not just a link glyph. Prefers the preview's icon URL,
		// falling back to the domain's /favicon.ico; the result is a filename served
		// from /data/icons/ (same store as bookmark icons).
		allowLocal := h.allowLocalBookmarks()
		iconFile := ""
		// IconSource, the page's declared icon: Icon is only ever a local copy
		// and is empty on a fresh fetch (see fetchIconForBookmark).
		// A refusal by the outbound limit is not "this site has no icon": an
		// undo of a large Clear read restored a hundred links at once, the
		// limit ran out half way, and the rest were stamped for good.
		limited := false
		if iconURL := strings.TrimSpace(preview.IconSource); iconURL != "" {
			if name, err := downloadIconFromURL(iconURL, allowLocal); err == nil {
				iconFile = name
			} else if errors.Is(err, errOutboundRateLimited) {
				limited = true
			}
		}
		if iconFile == "" {
			if fallback := deriveFaviconURL(url); fallback != "" {
				if name, err := downloadIconFromURL(fallback, allowLocal); err == nil {
					iconFile = name
				} else if errors.Is(err, errOutboundRateLimited) {
					limited = true
				}
			}
		}
		stampIcon := func(item *InboxLink) {
			if iconFile != "" || !limited {
				item.IconFetchedAt = time.Now().UnixMilli()
			}
		}

		// The picture too. The fetch only names it (ImageSource); the local
		// copy used to come from a media worker that writes the preview cache
		// and never the inbox item, so a new link had no picture at all.
		if strings.TrimSpace(preview.Image) == "" && strings.TrimSpace(preview.ImageSource) != "" {
			if name, err := downloadPreviewImage(preview.ImageSource, allowLocal); err == nil && name != "" {
				preview.Image = "/data/" + previewImageDirName + "/" + name
				preview.ImageFetchedAt = time.Now().UnixMilli()
				h.applyPreviewMedia(canonicalBookmarkURLKey(url), preview)
			}
		}

		// Even when nothing was found, the icon attempt is recorded below so the
		// startup backfill does not retry this item forever. Returning early
		// here would leave IconFetchedAt unset and hand the retry loop straight
		// back to the backfill.
		if strings.TrimSpace(preview.Title) == "" && strings.TrimSpace(preview.Image) == "" && iconFile == "" {
			_, _ = h.store.UpdateInboxLink(itemID, func(item *InboxLink) error {
				stampIcon(item)
				return nil
			})
			return
		}
		_, err := h.store.UpdateInboxLink(itemID, func(item *InboxLink) error {
			if strings.TrimSpace(preview.Title) != "" {
				item.PreviewTitle = preview.Title
				if strings.TrimSpace(item.Title) == "" || item.Title == item.Domain {
					item.Title = preview.Title
				}
			}
			if strings.TrimSpace(preview.Description) != "" {
				item.PreviewDesc = preview.Description
			}
			if strings.TrimSpace(preview.Image) != "" {
				item.PreviewImage = preview.Image
			}
			if strings.TrimSpace(preview.Domain) != "" {
				item.Domain = preview.Domain
			}
			if iconFile != "" {
				item.Icon = iconFile
			}
			// A fetched title or description can be as long as the page made it;
			// the same caps as add and patch keep inbox.json bounded.
			clampInboxLinkFields(item)
			stampIcon(item)
			return nil
		})
		// Triaged away while the fetch ran: the delete cleaned up icons before
		// this one existed, so nothing else will remove it.
		if errors.Is(err, ErrInboxItemNotFound) && iconFile != "" {
			h.store.removeUnusedIconFile(iconFile)
		}
	})
}

func (h *Handlers) PutInboxItem(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}

	var request struct {
		Item InboxLink `json:"item"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	// Restore is a client-supplied write of a whole InboxLink, so it has to clear
	// the same bar as AddInboxItem. Without this it was the one way to store a
	// URL the add path refuses — javascript:, or a private address under
	// allowLocalBookmarks:false — and the only path where a client could set Icon,
	// which otherwise only server-side fetch code writes.
	restoredURL := strings.TrimSpace(request.Item.URL)
	if restoredURL == "" {
		http.Error(w, "URL is required", http.StatusBadRequest)
		return
	}
	if err := h.validateBookmarkURL(restoredURL); err != nil {
		http.Error(w, fmt.Sprintf("Invalid URL: %v", err), http.StatusBadRequest)
		return
	}
	if inboxURLTooLong(restoredURL) {
		http.Error(w, "URL is too long", http.StatusBadRequest)
		return
	}
	request.Item.URL = restoredURL
	request.Item.Icon = sanitizeBookmarkIcon(request.Item.Icon)
	// The delete this undoes removed the icon file (every icon name is unique,
	// so nothing else held it). Restored as it was, the name pointed at nothing,
	// was never fetched again because Icon was set, and a later Keep copied the
	// dead name onto the bookmark.
	// Nor was a link deleted before its first fetch was done ever read.
	needsIcon := request.Item.Icon == "" && request.Item.IconFetchedAt == 0 && request.Item.AppIcon == ""
	if request.Item.Icon != "" {
		if _, err := os.Stat(filepath.Join(ResolveDataDir(), "icons", request.Item.Icon)); err != nil {
			request.Item.Icon = ""
			request.Item.IconFetchedAt = 0
			needsIcon = true
		}
	}

	// No cap, as on add: an undo always has room.
	const maxItems = 0

	restored, evicted, err := h.store.RestoreInboxLinkEvicting(request.Item, maxItems, h.store.GetSettings().InboxDedupeUrls)
	if err != nil {
		// A full inbox is not a server fault: nothing broke, there is simply no
		// room. Answered as 409 so the client can tell the user why undo did
		// nothing instead of showing a generic failure — or worse, the silent
		// success this used to report.
		if errors.Is(err, ErrInboxAtCapacity) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			json.NewEncoder(w).Encode(map[string]any{
				"error":   "at_capacity",
				"message": "Inbox is full",
			})
			return
		}
		if !respondStorePersistError(w, err) {
			return
		}
		http.Error(w, "Failed to restore inbox item", http.StatusInternalServerError)
		return
	}

	// What making room pushed out, reported and cleaned up as the add path does.
	for _, item := range evicted {
		h.store.removeUnusedIconFile(item.Icon)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status":  "success",
		"item":    restored,
		"evicted": len(evicted),
	})
	if needsIcon {
		h.enrichInboxPreviewAsync(restored.ID, restored.URL)
	}
}

func (h *Handlers) DeleteInboxItem(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}

	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		http.Error(w, "id required", http.StatusBadRequest)
		return
	}

	// Capture the item before deletion so we can attribute the event (promote vs
	// discard) and compute retention. Promote intent lives in the frontend, which
	// passes ?reason=promote when a delete follows a bookmark conversion.
	var deleted *InboxLink
	for _, item := range h.store.GetInboxItems() {
		if item.ID == id {
			copy := item
			deleted = &copy
			break
		}
	}

	if err := h.store.DeleteInboxLink(id); err != nil {
		if errors.Is(err, ErrInboxItemNotFound) {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		if !respondStorePersistError(w, err) {
			return
		}
		http.Error(w, "Failed to delete inbox item", http.StatusInternalServerError)
		return
	}

	// The item is gone; remove its favicon file if nothing else uses it. Promote
	// does not carry the icon over — the new bookmark fetches its own — so a
	// promoted item's icon is orphaned just like a discarded one. Runs after the
	// delete so the just-removed item no longer counts as a reference.
	if deleted != nil {
		h.store.removeUnusedIconFile(deleted.Icon)
	}

	eventType := inboxEventDeleted
	if strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("reason")), "promote") {
		eventType = inboxEventPromoted
	}
	var retentionMs int64
	if deleted != nil && deleted.AddedAt > 0 {
		if elapsed := time.Now().UnixMilli() - deleted.AddedAt; elapsed > 0 {
			retentionMs = elapsed
		}
	}
	source := ""
	if deleted != nil {
		source = deleted.Source
	}
	h.store.RecordInboxEvent(InboxEvent{
		Type:        eventType,
		Source:      source,
		RetentionMs: retentionMs,
	})

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "success"})
}

func (h *Handlers) PatchInboxItem(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}

	var request struct {
		ID           string `json:"id"`
		Title        string `json:"title"`
		Note         string `json:"note"`
		ReadAt       *int64 `json:"readAt"`
		SnoozedUntil *int64 `json:"snoozedUntil"`
		PreviewTitle string `json:"previewTitle"`
		PreviewDesc  string `json:"previewDesc"`
		PreviewImage string `json:"previewImage"`
		// A pointer, like ReadAt above: an empty slice and "not sent" are
		// indistinguishable otherwise, and clearing every tag has to be
		// expressible. The other clearable fields use a ?clearX=1 flag because
		// they are plain strings; a slice can carry the distinction itself.
		Tags *[]string `json:"tags"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	id := strings.TrimSpace(request.ID)
	if id == "" {
		http.Error(w, "id required", http.StatusBadRequest)
		return
	}

	if err := checkInboxNoteLength(request.Note); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	// An empty string is indistinguishable from "field not sent" on a JSON
	// struct, so each clearable text field gets an explicit opt-in, matching the
	// clearNote=1 convention this endpoint already used for notes. Without them
	// a field can be set but never emptied again.
	clearing := func(param string) bool {
		return r.URL.Query().Get(param) == "1"
	}
	clearTitle := clearing("clearTitle")
	clearNote := clearing("clearNote")
	clearPreview := clearing("clearPreview")

	markedRead := false
	updated, err := h.store.UpdateInboxLink(id, func(item *InboxLink) error {
		if request.Title != "" || clearTitle {
			item.Title = strings.TrimSpace(request.Title)
			// A title is never left blank on a stored item: the list would show
			// an empty row. Falls back the same way AddInboxLink does.
			if item.Title == "" {
				if item.Domain != "" {
					item.Title = item.Domain
				} else {
					item.Title = item.URL
				}
			}
		}
		if request.Note != "" || clearNote {
			item.Note = strings.TrimSpace(request.Note)
		}
		if request.ReadAt != nil {
			// "Kept" = read but retained in the inbox (as opposed to triaged away).
			// Record only the unread → read transition to avoid double-counting.
			if item.ReadAt == 0 && *request.ReadAt != 0 {
				markedRead = true
			}
			// Clamped like SnoozedUntil below, and for the same reason: a
			// negative or absurd future timestamp is not a state the UI can
			// represent. Anything non-zero means read, so a bad value is stored
			// as "read, now" rather than kept verbatim to corrupt the read/unread
			// reconciliation the client does against this field.
			switch {
			case *request.ReadAt <= 0:
				item.ReadAt = 0
			case *request.ReadAt > time.Now().UnixMilli():
				item.ReadAt = time.Now().UnixMilli()
			default:
				item.ReadAt = *request.ReadAt
			}
		}
		if request.SnoozedUntil != nil {
			// A pointer lets a client clear a snooze by sending 0. Negative or past
			// values collapse to 0 (not snoozed) so a stale timestamp can't wedge an
			// item out of view.
			if *request.SnoozedUntil > time.Now().UnixMilli() {
				item.SnoozedUntil = *request.SnoozedUntil
			} else {
				item.SnoozedUntil = 0
			}
		}
		// The three preview fields share one flag: they are enrichment output
		// written together, and clearing one while keeping the others would
		// leave a card describing a page it no longer matches.
		if request.PreviewTitle != "" || clearPreview {
			item.PreviewTitle = strings.TrimSpace(request.PreviewTitle)
		}
		if request.PreviewDesc != "" || clearPreview {
			item.PreviewDesc = strings.TrimSpace(request.PreviewDesc)
		}
		if request.PreviewImage != "" || clearPreview {
			item.PreviewImage = strings.TrimSpace(request.PreviewImage)
		}
		if request.Tags != nil {
			// Same normalisation the add path applies: trimmed, lowercased,
			// deduplicated, empties dropped. Without it the same tag typed with
			// different capitalisation would read as two.
			item.Tags = normalizeTags(*request.Tags)
		}
		// Bounded here as well as on add: a patch is a client write like any
		// other, and inbox.json is rewritten whole on every mutation.
		clampInboxLinkFields(item)
		return nil
	})
	if err != nil {
		if errors.Is(err, ErrInboxItemNotFound) {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		if !respondStorePersistError(w, err) {
			return
		}
		http.Error(w, "Failed to update inbox item", http.StatusInternalServerError)
		return
	}

	if markedRead {
		h.store.RecordInboxEvent(InboxEvent{
			Type:   inboxEventKept,
			Source: updated.Source,
		})
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status": "success",
		"item":   updated,
	})
}

// GetInboxStats returns the durable inbox aggregate (lifetime counters + daily
// throughput buckets) for the Config → Stats page.
func (h *Handlers) GetInboxStats(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	stats := h.store.GetInboxStats()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(stats)
}
