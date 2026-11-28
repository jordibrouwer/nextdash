package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func askHealth(t *testing.T, target string) (int, map[string]string) {
	t.Helper()
	rec := httptest.NewRecorder()
	(&Handlers{}).Health(rec, httptest.NewRequest(http.MethodGet, target, nil))
	body := map[string]string{}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body %q: %v", rec.Body.String(), err)
	}
	return rec.Code, body
}

// The deep check writes, so a healthy directory must be left as it was.
func TestDeepHealthOKLeavesNothingBehind(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)
	code, body := askHealth(t, "/api/health?deep=1")
	if code != http.StatusOK || body["status"] != "ok" {
		t.Fatalf("got %d %v, want 200 ok", code, body)
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Fatalf("the probe left %d file(s) behind", len(left))
	}
}

// A data directory that cannot take a write answers 503; the plain call, which
// the Docker healthcheck uses, does not look.
func TestDeepHealthRefusesUnwritableDataDir(t *testing.T) {
	// A file where the directory should be: unwritable for root as well.
	notADir := filepath.Join(t.TempDir(), "data")
	if err := os.WriteFile(notADir, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("NEXTDASH_DATA_DIR", notADir)

	code, body := askHealth(t, "/api/health?deep=1")
	if code != http.StatusServiceUnavailable || body["status"] != "error" || body["reason"] != "data-dir-not-writable" {
		t.Fatalf("deep: got %d %v, want 503 data-dir-not-writable", code, body)
	}
	if code, body := askHealth(t, "/api/health"); code != http.StatusOK || body["status"] != "ok" {
		t.Fatalf("plain: got %d %v, want 200 ok", code, body)
	}
}

func TestDeepHealthReportsLowDiskSpace(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	previous := healthStatFilesystem
	t.Cleanup(func() { healthStatFilesystem = previous })

	free := healthMinFreeBytes - 1
	healthStatFilesystem = func(string) (filesystemStat, error) {
		return filesystemStat{BlockBytes: 1, Blocks: 1 << 40, BlocksAvail: free}, nil
	}
	code, body := askHealth(t, "/api/health?deep=1")
	if code != http.StatusServiceUnavailable || body["reason"] != "low-disk-space" {
		t.Fatalf("got %d %v, want 503 low-disk-space", code, body)
	}
	free = healthMinFreeBytes
	if code, body := askHealth(t, "/api/health?deep=1"); code != http.StatusOK {
		t.Fatalf("at the limit: got %d %v, want 200", code, body)
	}
}
