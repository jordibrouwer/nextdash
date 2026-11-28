package app

import (
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

/*
"Never mind" on the /add result page: take back what that one save just put in
the inbox or on a page.

/add itself is a GET, because a bookmarklet cannot do anything else; a delete
must not be. The button is a POST form with a key the server handed only to the
page that showed the save. The key:

  - names one item, the one just saved, and cannot remove anything else;
  - works once, and only for captureUndoTTL after the save;
  - is never in a URL, so it is not in history or a log, and a page on another
    site cannot know it, which is what makes the form safe from CSRF.

The key stands in for the capture token or write token the save itself needed:
only a request that was allowed to save gets one, and it can do no more than
undo that save. A bookmark that was changed since (its address or creation
time no longer match) is left alone.
*/

const (
	captureUndoTTL = 2 * time.Minute
	// captureUndoMax bounds the table: a script calling /add in a loop must
	// not grow it without end. The oldest key goes first.
	captureUndoMax = 256
)

type captureUndoEntry struct {
	expires time.Time
	name    string
	// Either an inbox item...
	inboxID string
	// ...or a bookmark on a page.
	pageID    int
	urlKey    string
	createdAt int64
}

type captureUndoTable struct {
	mu      sync.Mutex
	entries map[string]captureUndoEntry
	order   []string
	now     func() time.Time
}

var captureUndos = &captureUndoTable{now: time.Now}

func (t *captureUndoTable) arm(e captureUndoEntry) string {
	key := randomHex(24)
	if key == "" {
		return ""
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.entries == nil {
		t.entries = map[string]captureUndoEntry{}
	}
	now := t.now()
	// Drop what has run out, then the oldest while the table is full.
	kept := t.order[:0]
	for _, k := range t.order {
		if old, ok := t.entries[k]; ok && now.Before(old.expires) {
			kept = append(kept, k)
		} else {
			delete(t.entries, k)
		}
	}
	t.order = kept
	for len(t.order) >= captureUndoMax {
		delete(t.entries, t.order[0])
		t.order = t.order[1:]
	}
	e.expires = now.Add(captureUndoTTL)
	t.entries[key] = e
	t.order = append(t.order, key)
	return key
}

func (t *captureUndoTable) armInbox(id, name string) string {
	if strings.TrimSpace(id) == "" {
		return ""
	}
	return t.arm(captureUndoEntry{inboxID: id, name: name})
}

func (t *captureUndoTable) armBookmark(pageID int, rawURL string, createdAt int64, name string) string {
	return t.arm(captureUndoEntry{pageID: pageID, urlKey: canonicalBookmarkURLKey(rawURL), createdAt: createdAt, name: name})
}

// take hands out the entry once: a second press, or one after the time is up,
// finds nothing.
func (t *captureUndoTable) take(key string) (captureUndoEntry, bool) {
	key = strings.TrimSpace(key)
	if key == "" {
		return captureUndoEntry{}, false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	e, ok := t.entries[key]
	if !ok {
		return captureUndoEntry{}, false
	}
	delete(t.entries, key)
	return e, t.now().Before(e.expires)
}

func (t *captureUndoTable) reset() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.entries, t.order = nil, nil
}

var errCaptureUndoChanged = errors.New("the saved item changed since")

func (h *Handlers) undoCapture(e captureUndoEntry, r *http.Request) error {
	if e.inboxID != "" {
		var icon, source string
		var addedAt int64
		for _, item := range h.store.GetInboxItems() {
			if item.ID == e.inboxID {
				icon, source, addedAt = item.Icon, item.Source, item.AddedAt
				break
			}
		}
		if err := h.store.DeleteInboxLink(e.inboxID); err != nil {
			return err
		}
		h.store.removeUnusedIconFile(icon)
		var retention int64
		if addedAt > 0 {
			retention = max(time.Now().UnixMilli()-addedAt, 0)
		}
		h.store.RecordInboxEvent(InboxEvent{Type: inboxEventDeleted, Source: source, RetentionMs: retention})
		return nil
	}
	var found *Bookmark
	for _, bm := range h.store.GetBookmarksByPage(e.pageID) {
		if canonicalBookmarkURLKey(bm.URL) == e.urlKey {
			copy := bm
			found = &copy
			break
		}
	}
	if found == nil {
		return ErrBookmarkNotFound
	}
	if found.CreatedAt != e.createdAt {
		return errCaptureUndoChanged
	}
	if _, err := h.store.DeleteBookmarkFromPageRevs(e.pageID, *found); err != nil {
		return err
	}
	logBookmarkDelete(*found, r)
	return nil
}

// AddCaptureUndo handles POST /add/undo, the "Never mind" button.
func (h *Handlers) AddCaptureUndo(w http.ResponseWriter, r *http.Request) {
	// The form is on our own page. A browser that says the post came from
	// another site is refused before the key is even looked at.
	if site := r.Header.Get("Sec-Fetch-Site"); site == "cross-site" || site == "same-site" {
		h.writeCaptureResult(w, http.StatusForbidden, captureResult{
			Heading: h.text("others.captureUndoLateHeading", "Not undone"),
			Detail:  h.text("others.captureUndoLateDetail", "It is still where it was saved. Remove it from the inbox or the dashboard."),
		})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	entry, ok := captureUndos.take(r.PostFormValue("undo"))
	if !ok {
		h.writeCaptureResult(w, http.StatusGone, captureResult{
			Heading: h.text("others.captureUndoLateHeading", "Not undone"),
			Detail:  h.text("others.captureUndoLateDetail", "It is still where it was saved. Remove it from the inbox or the dashboard."),
		})
		return
	}
	if err := h.undoCapture(entry, r); err != nil {
		if !errors.Is(err, ErrInboxItemNotFound) && !errors.Is(err, ErrBookmarkNotFound) && !errors.Is(err, errCaptureUndoChanged) {
			logWarn(logComponentMutate, "a captured link could not be taken back (%v)", err)
		}
		h.writeCaptureResult(w, http.StatusConflict, captureResult{
			Heading: h.text("others.captureUndoLateHeading", "Not undone"),
			Detail:  h.text("others.captureUndoGoneDetail", "It was changed or removed in the meantime."),
		})
		return
	}
	h.writeCaptureResult(w, http.StatusOK, captureResult{
		Heading: h.text("others.captureUndoneHeading", "Removed again"),
		Detail:  entry.name,
	})
}
