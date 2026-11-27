package app

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func postFirstStart(t *testing.T, h *Handlers, path, body string) map[string]any {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", path, strings.NewReader(body))
	switch path {
	case "/api/onboarding/choice":
		h.FirstStartChoice(rec, req)
	default:
		h.FirstStartOwnLink(rec, req)
	}
	if rec.Code != 200 {
		t.Fatalf("%s: %d %s", path, rec.Code, rec.Body.String())
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// The choice is kept once; links that were there at the choice, opened or
// moved, are not the reader's own; a new address is, on a page or in the inbox.
func TestFirstStartOwnLink(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.ResetAllData(); err != nil {
		t.Fatal(err)
	}
	if got := postFirstStart(t, h, "/api/onboarding/own-link", "{}")["ownLinkAt"]; got != float64(0) {
		t.Fatalf("own link before the choice: %v", got)
	}
	postFirstStart(t, h, "/api/onboarding/choice", `{"picked":"keep"}`)
	qs := h.store.GetSettings().QuickStart
	if qs.ChoiceAt == 0 || qs.TemplatePicked != "keep" {
		t.Fatalf("choice not kept: %+v", qs)
	}
	first := qs.ChoiceAt

	// A second answer changes nothing.
	postFirstStart(t, h, "/api/onboarding/choice", `{"picked":"empty"}`)
	if qs := h.store.GetSettings().QuickStart; qs.ChoiceAt != first || qs.TemplatePicked != "keep" {
		t.Fatalf("second choice overwrote the first: %+v", qs)
	}

	// A stale tab's save without the stamps cannot undo them.
	stale := h.store.GetSettings()
	stale.QuickStart.ChoiceAt = 0
	stale.QuickStart.TemplatePicked = ""
	if err := h.store.SaveSettings(stale); err != nil {
		t.Fatal(err)
	}
	if h.store.GetSettings().QuickStart.ChoiceAt != first {
		t.Fatal("a save without choiceAt cleared it")
	}

	// A link that was there, saved again: not the reader's own.
	existing := h.store.GetBookmarksByPage(1)
	if len(existing) == 0 {
		t.Fatal("no starter links")
	}
	if err := h.store.SaveBookmarksByPage(1, existing); err != nil {
		t.Fatal(err)
	}
	if got := postFirstStart(t, h, "/api/onboarding/own-link", "{}")["ownLinkAt"]; got != float64(0) {
		t.Fatalf("own link without adding one: %v", got)
	}

	// Saved to the inbox: that is one.
	if _, _, err := h.store.AddInboxLink(InboxLink{ID: "x1", URL: "https://mine.example/read-later"}, true, 0); err != nil {
		t.Fatal(err)
	}
	got := postFirstStart(t, h, "/api/onboarding/own-link", "{}")["ownLinkAt"]
	if at, _ := got.(float64); at <= 0 {
		t.Fatalf("an inbox link did not count: %v", got)
	}
	stamped := h.store.GetSettings().QuickStart.OwnLinkAt
	if stamped == 0 {
		t.Fatal("ownLinkAt not stored")
	}
	stale = h.store.GetSettings()
	stale.QuickStart.OwnLinkAt = 0
	if err := h.store.SaveSettings(stale); err != nil {
		t.Fatal(err)
	}
	if h.store.GetSettings().QuickStart.OwnLinkAt != stamped {
		t.Fatal("a save without ownLinkAt cleared it")
	}
}

func TestFirstStartChoiceRejectsUnknown(t *testing.T) {
	h := newTestHandlers(t)
	rec := httptest.NewRecorder()
	h.FirstStartChoice(rec, httptest.NewRequest("POST", "/api/onboarding/choice", strings.NewReader(`{"picked":"nope"}`)))
	if rec.Code != 400 {
		t.Fatalf("unknown choice: %d", rec.Code)
	}
}
