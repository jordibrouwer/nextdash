//go:build !windows

package app

import (
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

// A disk that fills up halfway leaves the compose file as it was.
func TestReview21FailedWriteKeepsTheComposeFile(t *testing.T) {
	p := filepath.Join(t.TempDir(), "compose.yml")
	old := strings.Repeat("a: old\n", 10)
	if err := os.WriteFile(p, []byte(old), 0o644); err != nil {
		t.Fatal(err)
	}
	signal.Ignore(syscall.SIGXFSZ)
	defer signal.Reset(syscall.SIGXFSZ)
	var limit syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_FSIZE, &limit); err != nil {
		t.Skip(err)
	}
	low := limit
	low.Cur = uint64(len(old))
	if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &low); err != nil {
		t.Skip(err)
	}
	err := composeWriteInPlace(composeFile{Local: p}, []byte(strings.Repeat("b: newer\n", 20)))
	_ = syscall.Setrlimit(syscall.RLIMIT_FSIZE, &limit)
	if b, _ := os.ReadFile(p); err == nil || string(b) != old {
		t.Errorf("err %v, file now %q", err, b)
	}
}
