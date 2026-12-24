package app

import (
	"net/http/httptest"
	"strings"
	"testing"
)

// A restored old backup is brought up to date at the restore, so the next start
// does not run its one-time changes over what was set in between.
func TestReview16RestoreRunsTheMigrations(t *testing.T) {
	h := newTestHandlers(t)
	if _, err := h.applyStagedImport(ResolveDataDir(), []stagedImportFile{
		{filename: "settings.json", content: []byte(`{"theme":"dark"}`)},
		{filename: "bookmarks-1.json", content: []byte(`{"page":{"id":1,"name":"Old"},"categories":[],"bookmarks":[]}`)},
	}); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.SaveSettings(rec, httptest.NewRequest("POST", "/api/settings",
		strings.NewReader(`{"showShortcutTooltips":true,"hideEmptyCategories":false}`)))
	if rec.Code != 200 {
		t.Fatalf("save: %d %s", rec.Code, rec.Body)
	}
	s := NewStore().GetSettings()
	if !s.ShowShortcutTooltips || s.HideEmptyCategories {
		t.Errorf("after a restart: tooltips %v, hide empty %v", s.ShowShortcutTooltips, s.HideEmptyCategories)
	}
}

// After a reset an import source starts from the beginning, with its account.
func TestReview16ResetForgetsWhatSourcesImported(t *testing.T) {
	h := newTestHandlers(t)
	if _, err := SaveSource("hn", SourceState{Kind: "hackernews", Handle: "bob", Token: "tok", Enabled: true, TargetPage: 3}); err != nil {
		t.Fatal(err)
	}
	RecordSourceRun("hn", "c1", "1 new", nil)
	RecordSourceSeen("hn", []string{canonicalBookmarkURLKey("https://fav.example/")})
	rec := httptest.NewRecorder()
	h.ResetAllData(rec, httptest.NewRequest("POST", "/api/reset", strings.NewReader(`{"confirm":true}`)))
	if rec.Code != 200 {
		t.Fatal(rec.Body)
	}
	s, ok := GetSource("hn")
	if !ok || s.Handle != "bob" || s.Token != "tok" || !s.Enabled {
		t.Errorf("the account went: %v %+v", ok, s)
	}
	if s.Cursor != "" || len(s.Seen) != 0 || s.LastResult != "" || s.TargetPage != 0 {
		t.Errorf("still knows its last run: %+v", s)
	}
}
