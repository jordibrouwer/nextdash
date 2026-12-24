package app

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

/*
How bookmarks are opened and how often each finder is used, counted per day.

Every open already says where it was made (the dashboard, search, a shortcut)
and with what (mouse, keyboard, touch), but only the activity log kept that,
and it is a diagnostic file that is off by default. A finder kept one total
and its last use. Config -> Stats reads both from here, per day.

Counts only: no address, no name and no session. A write that fails is logged
and never fails the open it belongs to.
*/

const (
	usageStatsKeepDays  = 400
	usageStatsDayLayout = "2006-01-02"
)

// UsageStatsDay is one local day.
type UsageStatsDay struct {
	Sources map[string]int `json:"sources,omitempty"`
	Methods map[string]int `json:"methods,omitempty"`
	// Finders is keyed by shortcut, lowercase: the one thing a use names.
	Finders map[string]int `json:"finders,omitempty"`
}

// UsageStatsFile is usage-stats.json.
type UsageStatsFile struct {
	Since int64                     `json:"since"`
	Days  map[string]*UsageStatsDay `json:"days"`
}

var usageStatsMu sync.Mutex

// usageStatsNow is the clock, replaced in tests.
var usageStatsNow = time.Now

func usageStatsFilePath() string {
	return filepath.Join(ResolveDataDir(), "usage-stats.json")
}

// recordUsage applies one change to today's row.
func recordUsage(now time.Time, change func(day *UsageStatsDay)) {
	usageStatsMu.Lock()
	defer usageStatsMu.Unlock()
	file := UsageStatsFile{}
	if err := readStateFile(usageStatsFilePath(), logComponentStore, &file); err != nil {
		logWarn(logComponentStore, "the usage statistics could not be read (%v); this one is not counted", err)
		return
	}
	if file.Days == nil {
		file.Days = map[string]*UsageStatsDay{}
	}
	if file.Since == 0 {
		file.Since = now.UnixMilli()
	}
	now = now.In(time.Local)
	today := now.Format(usageStatsDayLayout)
	day := file.Days[today]
	if day == nil {
		day = &UsageStatsDay{}
		file.Days[today] = day
	}
	change(day)
	cutoff := now.AddDate(0, 0, -usageStatsKeepDays).Format(usageStatsDayLayout)
	for key := range file.Days {
		if key < cutoff {
			delete(file.Days, key)
		}
	}
	if err := writeCompactJSONFile(usageStatsFilePath(), file); err != nil {
		logWarn(logComponentStore, "the usage statistics could not be saved: %v", err)
	}
}

func countUsage(counts *map[string]int, key string) {
	if *counts == nil {
		*counts = map[string]int{}
	}
	(*counts)[key]++
}

// recordOpenUsage counts one open. What the page claims outside the known
// sources and methods is counted as unknown, so the file holds a fixed set of
// keys.
func recordOpenUsage(now time.Time, source, method string) {
	if !activityOpenSources[source] {
		source = "unknown"
	}
	if !activityOpenMethods[method] {
		method = "unknown"
	}
	recordUsage(now, func(day *UsageStatsDay) {
		countUsage(&day.Sources, source)
		countUsage(&day.Methods, method)
	})
}

// recordFinderUsage counts one use of the finder with this shortcut. The
// caller has checked that there is one.
func recordFinderUsage(now time.Time, shortcut string) {
	key := strings.ToLower(strings.TrimSpace(shortcut))
	if key == "" {
		return
	}
	recordUsage(now, func(day *UsageStatsDay) { countUsage(&day.Finders, key) })
}

// GetUsageStats answers GET /api/usage-stats with every day kept.
func (h *Handlers) GetUsageStats(w http.ResponseWriter, r *http.Request) {
	usageStatsMu.Lock()
	data, err := os.ReadFile(usageStatsFilePath())
	usageStatsMu.Unlock()
	file := UsageStatsFile{}
	if err == nil {
		err = json.Unmarshal(data, &file)
	}
	if err != nil && !os.IsNotExist(err) {
		http.Error(w, "The usage statistics could not be read", http.StatusInternalServerError)
		return
	}
	if file.Days == nil {
		file.Days = map[string]*UsageStatsDay{}
	}
	writeJSON(w, file)
}
