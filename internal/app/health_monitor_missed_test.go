package app

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A round that runs out of time used to drop the rest without a word. They are
// counted now (and logged), and still get their turn in the next round.
func TestMonitorRoundCountsTheChecksItMissed(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{"allowLocalBookmarks":true}`)
	var items []string
	for i := 0; i < 10; i++ {
		items = append(items, fmt.Sprintf(`{"name":"S%d","url":"http://192.168.1.9:%d/","monitor":true,"monitorIntervalMinutes":5}`, i, 9000+i))
	}
	if err := os.WriteFile(filepath.Join(dir, "bookmarks-1.json"), []byte(`{"id":1,"name":"P","bookmarks":[`+strings.Join(items, ",")+`]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	old := monitorRunTimeout
	monitorRunTimeout = 500 * time.Millisecond
	t.Cleanup(func() { monitorRunTimeout = old })
	h.startedAt = time.Now().Add(-time.Hour)
	// One host, so one at a time: about four fit in the round.
	h.pingHook = func(ctx context.Context, _ string, _ expectation) PingResult {
		select {
		case <-time.After(120 * time.Millisecond):
			return PingResult{Status: "online", PingMs: 120}
		case <-ctx.Done():
			return PingResult{Status: "offline"}
		}
	}

	h.runDueMonitors()
	done := int64(totalSamples(h))
	if done == 0 || done == 10 {
		t.Fatalf("%d of 10 recorded: the round did not run out of time", done)
	}
	if got := h.monitorMissed.Load(); got != 10-done {
		t.Errorf("missed = %d, want %d", got, 10-done)
	}
}
