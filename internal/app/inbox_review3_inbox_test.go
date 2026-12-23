package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func inboxReview3Send(h *Handlers, method string, body map[string]any) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(method, "/api/inbox", strings.NewReader(string(raw)))
	rec := httptest.NewRecorder()
	if method == http.MethodPatch {
		h.PatchInboxItem(rec, req)
	} else {
		h.AddInboxItem(rec, req)
	}
	return rec
}

// A typed note over the limit is refused and the stored one left alone; it was
// cut at 2000 characters while the view said it was saved.
func TestInboxNoteTooLongIsRefused(t *testing.T) {
	h := inboxTestHandlers(t)
	full := strings.Repeat("é", inboxMaxNoteLen)
	if inboxMaxNoteLen != bookmarkNoteMaxLength {
		t.Fatalf("inbox note limit %d, bookmark note limit %d", inboxMaxNoteLen, bookmarkNoteMaxLength)
	}

	if rec := inboxReview3Send(h, http.MethodPost, map[string]any{"url": "https://long.example/", "note": full + "x"}); rec.Code != http.StatusBadRequest {
		t.Fatalf("add with a long note: %d, want 400", rec.Code)
	}
	if rec := inboxReview3Send(h, http.MethodPost, map[string]any{"url": "https://note.example/", "note": full}); rec.Code != http.StatusOK {
		t.Fatalf("add at the limit: %d %s", rec.Code, rec.Body)
	}
	items := h.store.GetInboxItems()
	if len(items) != 1 || items[0].Note != full {
		t.Fatalf("want one item with its whole note, got %d", len(items))
	}
	rec := inboxReview3Send(h, http.MethodPatch, map[string]any{"id": items[0].ID, "note": full + "x"})
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "too long") {
		t.Fatalf("patch with a long note: %d %s", rec.Code, rec.Body)
	}
	if got := h.store.GetInboxItems()[0].Note; got != full {
		t.Errorf("a refused note changed the stored one")
	}
}

// An import sends the dates of the export; nonsense ones are bounded.
func TestAddInboxItemKeepsImportedDates(t *testing.T) {
	h := inboxTestHandlers(t)
	now := time.Now().UnixMilli()
	add := func(url string, added, read, snoozed int64) InboxLink {
		t.Helper()
		rec := inboxReview3Send(h, http.MethodPost, map[string]any{
			"url": url, "addedAt": added, "readAt": read, "snoozedUntil": snoozed,
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("add: %d %s", rec.Code, rec.Body)
		}
		var body struct{ Item InboxLink }
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body.Item
	}

	got := add("https://dated.example/", now-5000, now-4000, now+60_000)
	if got.AddedAt != now-5000 || got.ReadAt != now-4000 || got.SnoozedUntil != now+60_000 {
		t.Errorf("dates not kept: %+v", got)
	}
	got = add("https://odd.example/", now+1e10, -5, now-1000)
	if got.AddedAt < now || got.AddedAt > time.Now().UnixMilli() || got.ReadAt != 0 || got.SnoozedUntil != 0 {
		t.Errorf("dates not bounded: %+v", got)
	}
	got = add("https://plain.example/", 0, 0, 0)
	if got.AddedAt < now || got.ReadAt != 0 || got.SnoozedUntil != 0 {
		t.Errorf("a link without dates: %+v", got)
	}
}
