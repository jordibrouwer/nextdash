package app

import (
	"net/http"
	"slices"
	"testing"
)

// Checks left on a service whose monitor was removed still counted on the
// public page, while Config had no row to untick them in.
func TestStatusPageContainerServiceKeepsNoNetChecks(t *testing.T) {
	cfg := normalizeStatusPage(StatusPageConfig{Groups: []StatusGroup{{Name: "G", Services: []StatusService{
		{Name: "Orphaned", Container: "plex", NetChecks: []string{statusNetTCPID}},
		{Name: "Both", MonitorURL: "https://plex.lan", Container: "plex", NetChecks: []string{statusNetTCPID}},
	}}}})
	got := cfg.Groups[0].Services
	if len(got) != 2 || len(got[0].NetChecks) != 0 || len(got[1].NetChecks) != 1 {
		t.Fatalf("services = %+v", got)
	}
}

// Forget on a source without a token forgets the account, and setting the same
// one up again does not bring back what it imported before.
func TestForgetAccountSourceKeepsOnlyWhatWasImported(t *testing.T) {
	h := newTestHandlers(t)
	const url = "/api/sources/youtube:channel"
	save := func(handle string) SourceState {
		t.Helper()
		if rec := doSources(t, h, http.MethodPut, url,
			`{"kind":"youtube","label":"YouTube channel","handle":"`+handle+`","asRows":true,"targetPage":1,"targetCategory":"Video","enabled":true}`); rec.Code != http.StatusOK {
			t.Fatalf("save = %d", rec.Code)
		}
		s, _ := GetSource("youtube:channel")
		return s
	}
	save("@maker")
	RecordSourceRun("youtube:channel", "cursor-1", "1 new", nil)
	RecordSourceSeen("youtube:channel", []string{"https://a.example"})

	// Twice: a second forget must not lose which account it was.
	for range 2 {
		if rec := doSources(t, h, http.MethodPost, url+"/forget", ""); rec.Code != http.StatusNoContent {
			t.Fatalf("forget = %d", rec.Code)
		}
	}
	for _, s := range ListSources() {
		if s.Handle != "" || s.Enabled || s.LastRun != 0 || s.LastResult != "" || s.TargetPage != 0 || s.TargetCategory != "" || s.AsRows {
			t.Fatalf("still set up after forget: %+v", s)
		}
	}

	if s := save("@maker"); s.Cursor != "cursor-1" || !slices.Equal(s.Seen, []string{"https://a.example"}) || s.ForgottenHandle != "" {
		t.Fatalf("same account again: %+v", s)
	}

	if rec := doSources(t, h, http.MethodPost, url+"/forget", ""); rec.Code != http.StatusNoContent {
		t.Fatalf("forget = %d", rec.Code)
	}
	if s := save("@other"); s.Cursor != "" || len(s.Seen) != 0 {
		t.Fatalf("another account starts from the top: %+v", s)
	}
}
