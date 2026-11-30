package app

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// The suite runs with flushing and the brotli warm-up off; the program must not.
func TestProductionKeepsTheRealFlushAndWarmUp(t *testing.T) {
	f, err := os.CreateTemp(t.TempDir(), "closed")
	if err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	// Only a real fsync complains about a closed file.
	if err := productionSyncFile(f); err == nil {
		t.Fatal("syncFile no longer flushes to disk outside the tests")
	}
	if !productionBrotliWarmUp {
		t.Fatal("the brotli warm-up is off by default")
	}
}

// Both writers must flush, and must not put a file in place that did not.
func TestAFailedFlushLeavesNoFileBehind(t *testing.T) {
	previous := syncFile
	t.Cleanup(func() { syncFile = previous })
	broken := errors.New("disk says no")
	syncFile = func(*os.File) error { return broken }

	dir := t.TempDir()
	path := filepath.Join(dir, "bookmarks-1.json")
	if err := writeFileAtomic(path, []byte("{}"), 0644); !errors.Is(err, broken) {
		t.Fatalf("writeFileAtomic = %v, want the flush error", err)
	}
	if _, err := stageFileBeside(path, []byte("{}"), 0644); !errors.Is(err, broken) {
		t.Fatalf("stageFileBeside = %v, want the flush error", err)
	}
	left, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 0 {
		t.Fatalf("%d files left after a failed flush, want none", len(left))
	}
}
