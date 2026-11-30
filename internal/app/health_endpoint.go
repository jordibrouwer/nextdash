package app

// GET /api/health. The plain call only says the process answers, and is what
// the Docker healthcheck asks every half minute. ?deep=1 also looks at the one
// thing that stops nextDash from working while it still answers: the data
// directory. A monitor can point at it and hear about a read-only mount or a
// full disk before something fails to save.

import (
	"encoding/json"
	"net/http"
	"os"
)

// healthMinFreeBytes is the least free space the deep check accepts. Saves are
// small, but a backup, an archived page or a log rotation needs room.
const healthMinFreeBytes uint64 = 100 << 20

// healthStatFilesystem is statFilesystem, swapped out by the tests.
var healthStatFilesystem = statFilesystem

func (h *Handlers) Health(w http.ResponseWriter, r *http.Request) {
	status, body := http.StatusOK, map[string]string{"status": "ok"}
	if r.URL.Query().Get("deep") == "1" {
		w.Header().Set("Cache-Control", "no-store")
		if reason := dataDirProblem(ResolveDataDir()); reason != "" {
			status, body = http.StatusServiceUnavailable, map[string]string{"status": "error", "reason": reason}
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// dataDirProblem is "" when dir takes a write and has room, and otherwise a
// short reason. No path and no figures: the answer needs no token.
func dataDirProblem(dir string) string {
	// The name atomic writes use, so a probe cut off by a stop is cleaned up
	// at the next start.
	probe, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return "data-dir-not-writable"
	}
	_, writeErr := probe.WriteString("ok")
	closeErr := probe.Close()
	removeErr := os.Remove(probe.Name())
	if writeErr != nil || closeErr != nil || removeErr != nil {
		return "data-dir-not-writable"
	}
	// A filesystem that reports no size at all has not said it is full.
	if st, err := healthStatFilesystem(dir); err == nil && st.Blocks > 0 &&
		st.BlockBytes*st.BlocksAvail < healthMinFreeBytes {
		return "low-disk-space"
	}
	return ""
}
