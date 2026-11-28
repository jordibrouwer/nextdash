package app

import (
	"os"
	"path/filepath"
	"testing"
)

// settings.json holds tokens and a private calendar address: this user's only,
// both on an install that already has one and after a save.
func TestSettingsFileIsPrivate(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)
	path := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(path, []byte(`{}`), 0644); err != nil {
		t.Fatal(err)
	}

	store := NewStore()
	assertMode := func(when string) {
		t.Helper()
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if got := info.Mode().Perm(); got != 0600 {
			t.Errorf("%s: settings.json is %o, want 600", when, got)
		}
	}
	assertMode("after start")

	if err := os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	store.SaveSettings(store.GetSettings())
	assertMode("after a save")
}
