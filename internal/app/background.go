package app

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

/*
Background work the process waits for when it stops.

The schedulers save what they hold when the stop channel closes -- the Glances
sampler writes its history, a backup that is running finishes its archive --
but main returned as soon as the HTTP server had drained, and the process ended
under them. What was in memory was lost, and a write that had begun left its
temp file in the data directory with the real file never renamed into place.

Every goroutine that may write to the data directory starts through
goBackground, and the shutdown waits for them, for a bounded time: Docker sends
SIGKILL ten seconds after SIGTERM, and a task that hangs must not hold a restart
up either. Whatever is still running then is named in the log.

Not a sync.WaitGroup: a request that is still draining may start one more task
while the shutdown is already waiting, which a WaitGroup forbids.
*/

type backgroundTracker struct {
	mu      sync.Mutex
	running map[string]int
	total   int
	idle    chan struct{} // closed when total drops to zero; nil while idle
}

var backgroundTasks = &backgroundTracker{running: map[string]int{}}

// goBackground runs fn in its own goroutine and counts it until it returns.
// name is what the shutdown log calls it when it does not finish in time.
func goBackground(name string, fn func()) {
	// Read once: the goroutine counts itself off the tracker it was counted
	// on, even when a test has swapped the global meanwhile.
	tracker := backgroundTasks
	tracker.start(name)
	go func() {
		defer tracker.done(name)
		fn()
	}()
}

func (b *backgroundTracker) start(name string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.total == 0 {
		b.idle = make(chan struct{})
	}
	b.total++
	b.running[name]++
}

func (b *backgroundTracker) done(name string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.running[name]--
	if b.running[name] <= 0 {
		delete(b.running, name)
	}
	b.total--
	if b.total == 0 && b.idle != nil {
		close(b.idle)
		b.idle = nil
	}
}

// wait blocks until no task runs or timeout passes, and returns the names of
// the tasks still running (empty when all finished).
func (b *backgroundTracker) wait(timeout time.Duration) []string {
	b.mu.Lock()
	idle := b.idle
	b.mu.Unlock()
	if idle != nil {
		timer := time.NewTimer(max(timeout, 0))
		defer timer.Stop()
		select {
		case <-idle:
		case <-timer.C:
		}
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	left := make([]string, 0, len(b.running))
	for name := range b.running {
		left = append(left, name)
	}
	sort.Strings(left)
	return left
}

// shutdownBackgroundWait is how long the stop waits for background work: well
// inside Docker's ten seconds, with room left for the last cache flush.
const shutdownBackgroundWait = 7 * time.Second

// finishBackgroundWork waits for the background tasks after the stop channel
// closed, until deadline at the latest, and says what it had to leave behind.
func finishBackgroundWork(deadline time.Time) bool {
	left := backgroundTasks.wait(time.Until(deadline))
	if len(left) == 0 {
		return true
	}
	logWarn(logComponentServer, "stopping without waiting longer for: %s", strings.Join(left, ", "))
	return false
}

// ---- temp files left by an earlier stop ----

// atomicTempName is the exact name os.CreateTemp gives the ".tmp-*" and
// ".tmp-" patterns writeFileAtomic and its siblings use: the prefix and a
// random decimal number. Nothing else in the data directory is touched.
var atomicTempName = regexp.MustCompile(`^\.tmp-[0-9]{1,20}$`)

// staleTempAge is how old a temp file must be before it is taken for one an
// interrupted write left: no write of this process takes that long.
const staleTempAge = time.Hour

// staleTempMaxDepth keeps the walk to the data directory's own folders
// (media-images/<service>/ is the deepest a temp file is made).
const staleTempMaxDepth = 4

// removeStaleTempFiles deletes the temp files of atomic writes, older than an
// hour, under dir. Symlinks are not followed, and only regular files whose
// name is exactly such a temp file's are removed. It returns how many went.
func removeStaleTempFiles(dir string, now time.Time) int {
	root := filepath.Clean(dir)
	removed := 0
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() && path != root {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if rel, relErr := filepath.Rel(root, path); relErr == nil && rel != "." &&
				strings.Count(rel, string(filepath.Separator))+1 > staleTempMaxDepth {
				return fs.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || !atomicTempName.MatchString(d.Name()) {
			return nil
		}
		info, err := d.Info()
		if err != nil || now.Sub(info.ModTime()) < staleTempAge {
			return nil
		}
		if os.Remove(path) == nil {
			removed++
		}
		return nil
	})
	return removed
}

// removeStaleTempFilesIn is removeStaleTempFiles for one directory and nothing
// below it, which is the reader's own.
func removeStaleTempFilesIn(dir string, now time.Time) int {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return 0
	}
	removed := 0
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !atomicTempName.MatchString(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil || now.Sub(info.ModTime()) < staleTempAge {
			continue
		}
		if os.Remove(filepath.Join(dir, entry.Name())) == nil {
			removed++
		}
	}
	return removed
}

// cleanStaleTempFiles runs removeStaleTempFiles on the data directory off the
// startup path, and logs what it did.
func cleanStaleTempFiles() {
	goBackground("temp file cleanup", func() {
		n := removeStaleTempFiles(ResolveDataDir(), time.Now())
		// Backups may be kept elsewhere (NEXTDASH_AUTO_BACKUP_DIR), where a
		// half-written one can be as large as the whole backup.
		if !autoBackupsAreInsideTheDataDir() {
			n += removeStaleTempFilesIn(autoBackupDir(), time.Now())
		}
		if n > 0 {
			logInfo(logComponentStore, "removed %s an interrupted write left behind", plural(n, "temp file", "temp files"))
		}
	})
}
