package app

import (
	"encoding/json"
	"net/http"
	"os"
	"sort"
	"time"
)

const (
	// healthTrendRetention is how far back daily points are kept. Longer than the
	// 30-day sample retention on purpose: a point is a few dozen bytes, and "how
	// did this quarter go" is the question a trend exists to answer.
	healthTrendRetention = 90 * 24 * time.Hour
	// maxHealthTrendPoints bounds the file even if the clock jumps around. One
	// point per day means retention hits first under any sane clock; this is the
	// backstop for one that is not.
	maxHealthTrendPoints = 400
)

// dayStart truncates to midnight UTC, which is the key a point is stored under.
//
// UTC rather than local time so a machine that changes timezone does not create
// a second point for a day it already recorded, or silently reorder history.
func dayStart(t time.Time) int64 {
	return t.UTC().Truncate(24 * time.Hour).UnixMilli()
}

func emptyHealthTrend() HealthTrendFile {
	return HealthTrendFile{GeneratedAt: time.Now().UnixMilli()}
}

// readHealthTrendFile loads the recorded points. Like the sample history, a
// missing or corrupt file is not an error: the trend is derived data and losing
// it must never block a report from being served — it just restarts the record.
func readHealthTrendFile() HealthTrendFile {
	data, err := os.ReadFile(healthTrendFilePath())
	if err != nil {
		return emptyHealthTrend()
	}
	var trend HealthTrendFile
	if err := json.Unmarshal(data, &trend); err != nil {
		return emptyHealthTrend()
	}
	return trend
}

func writeHealthTrendFile(trend HealthTrendFile) error {
	return writeCompactJSONFile(healthTrendFilePath(), trend)
}

// trimTrendPoints applies both retention rules: drop anything older than the
// cutoff, then keep only the newest maxHealthTrendPoints. Input is sorted first
// so a clock that went backwards cannot truncate good data.
func trimTrendPoints(points []HealthTrendPoint, cutoff int64) []HealthTrendPoint {
	if len(points) == 0 {
		return nil
	}
	if !sort.SliceIsSorted(points, func(i, j int) bool { return points[i].T < points[j].T }) {
		sort.SliceStable(points, func(i, j int) bool { return points[i].T < points[j].T })
	}
	start := sort.Search(len(points), func(i int) bool { return points[i].T >= cutoff })
	kept := points[start:]
	if len(kept) > maxHealthTrendPoints {
		kept = kept[len(kept)-maxHealthTrendPoints:]
	}
	if len(kept) == 0 {
		return nil
	}
	out := make([]HealthTrendPoint, len(kept))
	copy(out, kept)
	return out
}

// trendBookmarks is the set the report's total is counted over: every page
// except Unsorted, which the report skips. Counting the untagged and the opens
// over a wider set than the total recorded more untagged bookmarks than there
// were bookmarks.
func trendBookmarks(all []Bookmark) []Bookmark {
	out := make([]Bookmark, 0, len(all))
	for _, b := range all {
		if b.PageID != unsortedPageID {
			out = append(out, b)
		}
	}
	return out
}

// trendPointFromSummary turns a report summary into the day's point.
func trendPointFromSummary(s HealthSummary, averageScore int, at time.Time, bookmarks []Bookmark) HealthTrendPoint {
	untagged, opens := 0, 0
	for _, b := range bookmarks {
		if len(b.Tags) == 0 {
			untagged++
		}
		opens += b.OpenCount
	}
	return HealthTrendPoint{
		Untagged:  untagged,
		Opens:     opens,
		T:         dayStart(at),
		Total:     s.TotalBookmarks,
		Healthy:   s.HealthyCount,
		Broken:    s.BrokenCount,
		MonDown:   s.MonitorDownCount,
		Monitored: s.MonitoredCount,
		Unchecked: s.UncheckedCount,
		Stale:     s.StaleCount,
		Unused:    s.UnusedCount,
		Duplicate: s.DuplicateCount,
		Score:     averageScore,
	}
}

// upsertTrendPoint records one day's point, replacing any point already stored
// for that day.
//
// Last write wins within a day rather than first: the report is rebuilt many
// times a day, and the most recent view of today is the truthful one. Yesterday
// and earlier are never rewritten, so history cannot be revised by a later run.
func upsertTrendPoint(points []HealthTrendPoint, point HealthTrendPoint) []HealthTrendPoint {
	for i := range points {
		if points[i].T == point.T {
			points[i] = point
			return points
		}
	}
	return append(points, point)
}

// averageHealthScore is the mean score across every issue in the report, which is
// what the trend line plots. Returns 0 for an empty collection rather than
// dividing by zero — an install with no bookmarks has no score to report.
func averageHealthScore(issues []HealthIssue) int {
	if len(issues) == 0 {
		return 0
	}
	total := 0
	for _, issue := range issues {
		total += issue.Score
	}
	return total / len(issues)
}

// recordHealthTrend stores today's point for a freshly built report.
//
// Called after every report build: the report is the only thing that knows
// these numbers, and building one is already the moment they are known to be
// current. A day nobody looks gets its point from StartHealthTrendScheduler; a
// day the server was off has none, which the UI renders as a gap.
func (h *Handlers) recordHealthTrend(report BookmarkHealthReport) {
	h.healthTrendMu.Lock()
	defer h.healthTrendMu.Unlock()

	now := time.Now()
	// Not readHealthTrendFile: its empty answer to a failed read, saved with
	// today's point, would throw the recorded days away.
	trend := emptyHealthTrend()
	if err := readStateFile(healthTrendFilePath(), logComponentHealth, &trend); err != nil {
		logWarn(logComponentHealth, "the trend could not be read (%v); today's point is left out", err)
		return
	}
	// The store is absent in tests that exercise the file round-trip alone, and
	// the two collection counts are worth having only when it is there.
	var bookmarks []Bookmark
	if h.store != nil {
		bookmarks = trendBookmarks(h.store.GetAllBookmarks())
	}
	point := trendPointFromSummary(report.Summary, averageHealthScore(report.Issues), now, bookmarks)
	trend.Points = upsertTrendPoint(trend.Points, point)
	trend.Points = trimTrendPoints(trend.Points, now.Add(-healthTrendRetention).UnixMilli())
	trend.GeneratedAt = now.UnixMilli()

	if err := writeHealthTrendFile(trend); err != nil {
		// A trend that cannot be written is not worth failing a report over.
		logWarn(logComponentHealth, "today's point could not be added to the trend (%v); the graph will show a gap", err)
	}
}

const (
	// healthTrendFirstTick leaves a starting server its first minutes.
	healthTrendFirstTick = 5 * time.Minute
	healthTrendTickEvery = time.Hour
)

// StartHealthTrendScheduler gives every day the server runs its trend point.
// Points came only from somebody opening a page that builds the report, so a
// week away was a week of gaps.
func (h *Handlers) StartHealthTrendScheduler(stop <-chan struct{}) {
	goBackground("health trend", func() {
		timer := time.NewTimer(healthTrendFirstTick)
		defer timer.Stop()
		for {
			select {
			case <-stop:
				return
			case <-timer.C:
				h.ensureTodaysHealthTrend(time.Now())
				timer.Reset(healthTrendTickEvery)
			}
		}
	})
}

// ensureTodaysHealthTrend builds a report, which records the point, unless
// today already has one.
func (h *Handlers) ensureTodaysHealthTrend(now time.Time) {
	today := dayStart(now)
	for _, p := range h.readHealthTrend() {
		if p.T == today {
			return
		}
	}
	// Forced: a report cached from just before midnight records nothing.
	h.loadBookmarkHealthReport(true)
}

// readHealthTrend returns the stored points, newest last, with retention applied
// so a file left over from a long-idle install cannot serve stale points.
func (h *Handlers) readHealthTrend() []HealthTrendPoint {
	h.healthTrendMu.Lock()
	defer h.healthTrendMu.Unlock()

	trend := readHealthTrendFile()
	return trimTrendPoints(trend.Points, time.Now().Add(-healthTrendRetention).UnixMilli())
}

// GetHealthTrend serves the recorded daily points on their own.
//
// The same points ride along with /api/bookmark-health, but that endpoint
// builds a full report — every issue, every score — which is far too much to
// ask for on the way into Statistics. Overview wants one thing from history:
// whether a number is going up or down. This is a file read of a few dozen
// points, so the section can show a direction without the report behind it.
func (h *Handlers) GetHealthTrend(w http.ResponseWriter, r *http.Request) {
	points := h.readHealthTrend()
	if points == nil {
		points = []HealthTrendPoint{}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"points":      points,
		"generatedAt": time.Now().UnixMilli(),
	})
}
