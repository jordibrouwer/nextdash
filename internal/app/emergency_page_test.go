package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The page is kept to be read without the server, so it must hold the links
// and notes and nothing that signs anybody in.
func TestEmergencyPageHoldsLinksAndNoSecrets(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	page := `{"page":{"id":1,"name":"Home"},"categories":[{"id":"net","name":"Network"}],"bookmarks":[` +
		`{"name":"Router","url":"http://admin:hunter2@192.168.1.1/?token=abc123&view=lan","category":"net","note":"attic <b>port 3</b>","tags":["lan"]},` +
		`{"name":"Evil","url":"javascript:alert(1)","category":""}]}`
	if err := os.WriteFile(filepath.Join(dir, "bookmarks-1.json"), []byte(page), 0o644); err != nil {
		t.Fatal(err)
	}

	data, err := h.buildEmergencyPage(time.Date(2026, 11, 28, 22, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	html := string(data)
	for _, want := range []string{"Home", "Network", "Router", `href="http://192.168.1.1/?token=hidden&amp;view=lan"`, "attic &lt;b&gt;port 3&lt;/b&gt;", "2026-11-28 22:00", "No category"} {
		if !strings.Contains(html, want) {
			t.Errorf("the page misses %q", want)
		}
	}
	for _, never := range []string{"hunter2", "abc123", `href="javascript:`, "<b>port"} {
		if strings.Contains(html, never) {
			t.Errorf("the page holds %q", never)
		}
	}
}

// Written beside the backups, private, and left alone when the newest backup
// holds far fewer bookmarks than the last full one.
func TestEmergencyPageFollowsBackupsButNotAShrunkOne(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	backups := t.TempDir()
	t.Setenv("NEXTDASH_AUTO_BACKUP_DIR", backups)
	write := func(n int) {
		var items []string
		for i := 0; i < n; i++ {
			items = append(items, `{"name":"Link`+strings.Repeat("x", i)+`","url":"https://example.com/`+strings.Repeat("a", i+1)+`"}`)
		}
		if err := os.WriteFile(filepath.Join(dir, "bookmarks-1.json"), []byte(`{"page":{"id":1,"name":"P"},"bookmarks":[`+strings.Join(items, ",")+`]}`), 0o644); err != nil {
			t.Fatal(err)
		}
		h.store.(*FileStore).invalidateReadCache()
		if err := h.writeAutoBackup(); err != nil {
			t.Fatal(err)
		}
	}
	path := filepath.Join(backups, emergencyPageFile)

	write(40)
	full, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0600 {
		t.Errorf("the page is %o, want 600", info.Mode().Perm())
	}
	if !strings.Contains(string(full), "40 links") {
		t.Error("the page does not count the 40 links")
	}

	write(2)
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(full) {
		t.Error("a shrunk backup replaced the page of the full one")
	}
}
