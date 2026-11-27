package app

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

// freshBackgroundTasks gives a test its own tracker, so schedulers other tests
// left running do not count here.
func freshBackgroundTasks(t *testing.T) {
	t.Helper()
	previous := backgroundTasks
	backgroundTasks = &backgroundTracker{running: map[string]int{}}
	t.Cleanup(func() { backgroundTasks = previous })
}

// The stop waits for the Glances sampler to write its history: the save it
// makes once the stop channel closed used to be cut off when main returned,
// which lost the history or left a .tmp- file without the real one.
func TestShutdownWaitsForGlancesHistorySave(t *testing.T) {
	newTestHandlers(t)
	freshBackgroundTasks(t)
	glancesViewForgetAll()
	mainHost().wipe()
	saved := filepath.Join(ResolveDataDir(), "saved-at-stop")
	previous := glancesHostLoop
	glancesHostLoop = func(_ *Handlers, ctx context.Context, hs *glancesHost) {
		<-ctx.Done()
		// A save that takes a moment, as several megabytes of history do.
		time.Sleep(300 * time.Millisecond)
		_ = writeFileAtomic(saved, []byte("ok"), 0o644)
	}
	t.Cleanup(func() { glancesHostLoop = previous })

	stop := make(chan struct{})
	(&Handlers{}).StartGlancesSampler(stop)
	time.Sleep(50 * time.Millisecond) // the host loop is running
	close(stop)
	if !finishBackgroundWork(time.Now().Add(3 * time.Second)) {
		t.Fatal("the sampler did not finish within the wait")
	}
	if _, err := os.Stat(saved); err != nil {
		t.Fatalf("the history saved at the stop must be on disk when the wait returns: %v", err)
	}
}

// A task that hangs does not hold the stop up past its deadline, and is named.
func TestShutdownWaitIsBounded(t *testing.T) {
	freshBackgroundTasks(t)
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	goBackground("stuck task", func() { <-release })
	goBackground("quick task", func() {})

	start := time.Now()
	left := backgroundTasks.wait(200 * time.Millisecond)
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("the wait took %s, past its bound", took)
	}
	if !reflect.DeepEqual(left, []string{"stuck task"}) {
		t.Fatalf("left = %v, want only the stuck task", left)
	}
}

// Only the temp files of nextDash's own atomic writes go, and only once they
// are an hour old; nothing else in the data directory is touched.
func TestRemoveStaleTempFiles(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	old := now.Add(-2 * time.Hour)
	write := func(rel string, at time.Time) string {
		p := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, at, at); err != nil {
			t.Fatal(err)
		}
		return p
	}
	gone := []string{
		write(".tmp-1234567890", old),
		write("media-images/jellyfin/.tmp-42", old),
	}
	kept := []string{
		write(".tmp-987654", now.Add(-10*time.Minute)), // a write that may still be running
		write(".tmp-notes", old),                       // not a name CreateTemp gives
		write(".tmp-12.json", old),
		write("x.tmp-123", old),
		write("glances-history.json", old),
		write(".tmp-", old),
		write("a/b/c/d/e/.tmp-7", old), // deeper than the data directory's own folders
	}
	// A directory under the temp name is not a file of ours.
	if err := os.MkdirAll(filepath.Join(dir, ".tmp-55"), 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.Chtimes(filepath.Join(dir, ".tmp-55"), old, old)
	// A link to a folder elsewhere is not followed.
	outside := t.TempDir()
	outsideFile := filepath.Join(outside, ".tmp-99")
	_ = os.WriteFile(outsideFile, []byte("x"), 0o644)
	_ = os.Chtimes(outsideFile, old, old)
	if err := os.Symlink(outside, filepath.Join(dir, "linked")); err != nil {
		t.Fatal(err)
	}

	if n := removeStaleTempFiles(dir, now); n != len(gone) {
		t.Fatalf("removed %d, want %d", n, len(gone))
	}
	for _, p := range gone {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Errorf("%s must be removed", p)
		}
	}
	for _, p := range append(kept, outsideFile, filepath.Join(dir, ".tmp-55")) {
		if _, err := os.Stat(p); err != nil {
			t.Errorf("%s must stay: %v", p, err)
		}
	}
}
