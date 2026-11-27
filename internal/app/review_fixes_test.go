package app

import (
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
