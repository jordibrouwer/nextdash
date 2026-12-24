package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

/* Fixes from the eighteenth code review. */

// review18Settings posts settings and returns the answer's copy and the stored one.
func review18Settings(t *testing.T, h *Handlers, body string) (answer, stored map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.SaveSettings(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("save %s: %d %s", body, rec.Code, rec.Body)
	}
	var out struct {
		Settings map[string]any `json:"settings"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	rec = httptest.NewRecorder()
	h.GetSettings(rec, httptest.NewRequest(http.MethodGet, "/api/settings", nil))
	if err := json.Unmarshal(rec.Body.Bytes(), &stored); err != nil {
		t.Fatal(err)
	}
	return out.Settings, stored
}

func TestReview18RecheckIntervalKeepsHours(t *testing.T) {
	h := newTestHandlers(t)
	for _, minutes := range []string{"60", "360", "1440"} {
		_, stored := review18Settings(t, h, `{"statusRecheckIntervalMinutes":`+minutes+`}`)
		if got, _ := json.Marshal(stored["statusRecheckIntervalMinutes"]); string(got) != minutes {
			t.Errorf("sent %s, stored %s", minutes, got)
		}
	}
}

func TestReview18NoPreviewPartsStaysNone(t *testing.T) {
	h := newTestHandlers(t)
	_, stored := review18Settings(t, h, `{"linkPreviewParts":[]}`)
	if parts, ok := stored["linkPreviewParts"].([]any); !ok || len(parts) != 0 {
		t.Fatalf("parts = %#v, want an empty list", stored["linkPreviewParts"])
	}
}

func TestReview18SaveAnswersWhatIsStored(t *testing.T) {
	h := newTestHandlers(t)
	answer, stored := review18Settings(t, h, `{"statusOfflineRetries":20}`)
	if answer["statusOfflineRetries"] != stored["statusOfflineRetries"] {
		t.Fatalf("answered %v, stored %v", answer["statusOfflineRetries"], stored["statusOfflineRetries"])
	}
}

func TestReview18FactsCarryEveryCertificate(t *testing.T) {
	h := newTestHandlers(t)
	h.healthCacheMu.Lock()
	cache := readHealthCacheFile()
	cache.Certificates = map[string]HostCertificate{
		"far.example": {Host: "far.example", ExpiresAt: time.Now().Add(45 * 24 * time.Hour).UnixMilli()},
	}
	err := writeHealthCacheFile(cache)
	h.healthCacheMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.GetBookmarkHealth(rec, httptest.NewRequest(http.MethodGet, "/api/bookmark-health?view=facts", nil))
	var facts HealthFactsReport
	if err := json.Unmarshal(rec.Body.Bytes(), &facts); err != nil {
		t.Fatal(err)
	}
	if len(facts.Certificates) != 0 || len(facts.AllCertificates) != 1 {
		t.Fatalf("warned %v, all %v", facts.Certificates, facts.AllCertificates)
	}
}

func TestReview18UnusableBackupFolderIsReported(t *testing.T) {
	newTestHandlers(t)
	blocked := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocked, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEXTDASH_AUTO_BACKUP_DIR", filepath.Join(blocked, "nextdash"))
	recordAutoBackupRun(errors.New("no such folder"))
	if got := readAutoBackupRunState(); got.Error != "no such folder" || got.At == "" {
		t.Fatalf("state = %+v", got)
	}
	t.Setenv("NEXTDASH_AUTO_BACKUP_DIR", t.TempDir())
	recordAutoBackupRun(nil)
	if got := readAutoBackupRunState(); got.Error != "" || got.At == "" {
		t.Fatalf("after a good run: %+v", got)
	}
}
