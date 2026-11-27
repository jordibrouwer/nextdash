package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEveryResponseAsksNotToBeIndexed(t *testing.T) {
	rec := httptest.NewRecorder()
	securityHeaders(http.HandlerFunc(robotsTxt)).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/robots.txt", nil))
	if got := rec.Header().Get("X-Robots-Tag"); got != "noindex, nofollow" {
		t.Errorf("X-Robots-Tag = %q", got)
	}
	if rec.Body.String() != "User-agent: *\nDisallow: /\n" {
		t.Errorf("robots.txt = %q", rec.Body.String())
	}
}

func TestARefusedTokenIsLoggedWithTheSecurityChannelOff(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	resetActivityLogForTest(activityLogConfig{disabled: true})
	defer clearActivityLogTestOverride()
	buf := captureLog(t)
	logAuthDenied(httptest.NewRequest(http.MethodPost, "/api/settings", nil), "missing_or_invalid_write_token")
	if got := strings.Count(buf.String(), "refused POST /api/settings"); got != 1 {
		t.Fatalf("%d lines about the refusal: %q", got, buf.String())
	}
}

func TestBusyReceiversAreRetriedAndRetryAfterIsWaitedOut(t *testing.T) {
	for _, status := range []int{http.StatusRequestTimeout, http.StatusTooManyRequests} {
		var at []time.Time
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			at = append(at, time.Now())
			if len(at) == 1 {
				w.Header().Set("Retry-After", "1")
				w.WriteHeader(status)
			}
		}))
		restore := webhookRetryDelayForTest(time.Millisecond)
		allow := webhookAllowLocalForTest(true)
		deliverWebhook(WebhookEndpoint{URL: server.URL, Secret: "k", Enabled: true}, webhookEventBookmarkAdded, map[string]any{})
		allow()
		restore()
		server.Close()
		if len(at) != 2 {
			t.Fatalf("%d: %d attempts, want 2", status, len(at))
		}
		if gap := at[1].Sub(at[0]); gap < 900*time.Millisecond {
			t.Errorf("%d: retried after %s, want Retry-After's 1s", status, gap)
		}
	}
	if got := webhookWait(1, "3600"); got != webhookRetryAfterCap {
		t.Errorf("an hour asked for waits %s, want the cap", got)
	}
}

func TestACorruptBookmarksFileIsLoggedAndNotCached(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	path := filepath.Join(dir, "bookmarks-7.json")
	if err := os.WriteFile(path, []byte(`{"bookmarks":[`), 0o644); err != nil {
		t.Fatal(err)
	}
	buf := captureLog(t)
	if got := h.store.GetBookmarksByPage(7); len(got) != 0 {
		t.Fatalf("got %d rows from a corrupt file", len(got))
	}
	if !strings.Contains(buf.String(), "bookmarks-7.json") {
		t.Errorf("the log does not name the file: %q", buf.String())
	}
	if err := os.WriteFile(path, []byte(`{"bookmarks":[{"name":"A","url":"https://a.example/"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := h.store.GetBookmarksByPage(7); len(got) != 1 {
		t.Errorf("the empty answer was cached: %d rows after the repair", len(got))
	}
}

func TestAutoBackupsAreReadableByTheOwnerOnly(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.writeAutoBackupPruning(false); err != nil {
		t.Fatal(err)
	}
	names, err := listAutoBackupFiles()
	if err != nil || len(names) == 0 {
		t.Fatalf("no backup written: %v", err)
	}
	info, err := os.Stat(filepath.Join(autoBackupDir(), names[0]))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("backup mode = %v, want 0600", info.Mode().Perm())
	}
}

func TestTagsLoseSpacesAndAngleBrackets(t *testing.T) {
	got := hyphenNewTags([]string{" Read  Later ", "<b>", "a>b", "read-later", "Go"}, nil)
	if strings.Join(got, ",") != "read-later,go" {
		t.Errorf("tags = %q", got)
	}
}

func TestAStoredTagWithASpaceKeepsItsName(t *testing.T) {
	h, _ := healthRecheckTestHandlers(t, `{}`)
	row := Bookmark{Name: "A", URL: "https://a.example/", CreatedAt: 5, Tags: []string{"read later", "<b>"}}
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{row}); err != nil {
		t.Fatal(err)
	}
	save := func(url string) string {
		row.URL, row.Tags = url, []string{"read later", "to do", "<b>"}
		raw, _ := json.Marshal([]Bookmark{row})
		rec := httptest.NewRecorder()
		h.SaveBookmarks(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks?page=1", strings.NewReader(string(raw))))
		if rec.Code != http.StatusOK {
			t.Fatalf("save = %d: %s", rec.Code, rec.Body.String())
		}
		return strings.Join(h.store.GetBookmarksByPage(1)[0].Tags, ",")
	}
	if got := save("https://a.example/"); got != "read later,to-do" {
		t.Errorf("tags = %q", got)
	}
	// A changed address is still the same bookmark.
	if got := save("https://b.example/"); got != "read later,to-do" {
		t.Errorf("after a new address: %q", got)
	}
	rec, _ := rowsReq(t, h.PatchBookmarks, http.MethodPost, map[string]any{
		"page": 1, "updates": []map[string]any{{"url": "https://b.example/", "addTags": []string{"new one"}}},
	})
	if got := strings.Join(h.store.GetBookmarksByPage(1)[0].Tags, ","); got != "read later,to-do,new-one" {
		t.Errorf("after a patch (%d): %q", rec.Code, got)
	}
}

func TestOverlongNamesAndNotesAreRefused(t *testing.T) {
	h, _ := healthRecheckTestHandlers(t, `{}`)
	long := strings.Repeat("é", bookmarkNameMaxLength+1)
	add := func(bm map[string]any) int {
		rec, _ := rowsReq(t, h.AddBookmark, http.MethodPost, map[string]any{"page": 1, "bookmark": bm})
		return rec.Code
	}
	if code := add(map[string]any{"name": long, "url": "https://long.example/"}); code != http.StatusBadRequest {
		t.Errorf("add with a long name = %d", code)
	}
	if code := add(map[string]any{"name": "N", "url": "https://note.example/", "note": strings.Repeat("x", bookmarkNoteMaxLength+1)}); code != http.StatusBadRequest {
		t.Errorf("add with a long note = %d", code)
	}
	if code := add(map[string]any{"name": strings.Repeat("é", bookmarkNameMaxLength), "url": "https://ok.example/"}); code != http.StatusOK {
		t.Errorf("add at the limit = %d", code)
	}

	save := func(rows []Bookmark) int {
		raw, _ := json.Marshal(rows)
		rec := httptest.NewRecorder()
		h.SaveBookmarks(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks?page=1", strings.NewReader(string(raw))))
		return rec.Code
	}
	if code := save([]Bookmark{{Name: long, URL: "https://long.example/"}}); code != http.StatusBadRequest {
		t.Errorf("save with a new long name = %d", code)
	}
	// One from before the limit must not stop the page being saved.
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: long, URL: "https://old.example/"}}); err != nil {
		t.Fatal(err)
	}
	if code := save([]Bookmark{{Name: long, URL: "https://old.example/"}}); code != http.StatusOK {
		t.Errorf("save keeping a stored long name = %d", code)
	}
}

func TestAddRefusesACategoryThePageDoesNotHave(t *testing.T) {
	h, _ := healthRecheckTestHandlers(t, `{}`)
	if err := h.store.SaveCategoriesByPage(1, []Category{{ID: "work", Name: "Work"}}); err != nil {
		t.Fatal(err)
	}
	add := func(url, category string) int {
		rec, _ := rowsReq(t, h.AddBookmark, http.MethodPost, map[string]any{
			"page": 1, "bookmark": map[string]any{"name": "A", "url": url, "category": category},
		})
		return rec.Code
	}
	if code := add("https://ghost.example/", "ghost"); code != http.StatusBadRequest {
		t.Errorf("unknown category = %d", code)
	}
	if code := add("https://work.example/", "work"); code != http.StatusOK {
		t.Errorf("known category = %d", code)
	}
	if code := add("https://none.example/", ""); code != http.StatusOK {
		t.Errorf("no category = %d", code)
	}
}
