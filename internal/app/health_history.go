package app

import (
	"encoding/json"
	"os"
	"sort"
	"sync/atomic"
	"time"
)

const (
	// healthHistoryRetention is how far back samples are kept. It sets the ceiling
	// on the uptime windows the UI can offer (24h / 7d / 30d).
	healthHistoryRetention = 30 * 24 * time.Hour
	// maxHealthSamplesPerURL caps a single URL's history so one long-lived monitor
	// on a short interval cannot grow the file without bound. At the 5-minute floor
	// this is roughly a week; slower intervals reach the 30-day cutoff first.
	maxHealthSamplesPerURL = 2000
	// maxNetSamplesPerCheck is the same cap for a network check ("net:<id>").
	// Up to 200 checks (the default ceiling) at 2000 samples each came to about
	// 22 MB in one file that is rewritten every round and read whole by the bell,
	// the widget and the dashboard route; 800 keeps it near 9 MB. What the cap
	// drops is folded into the daily summaries like any other, so the 30-day
	// figures stay whole; only the raw heartbeat reaches back ~2.8 days at the
	// 5-minute floor.
	maxNetSamplesPerCheck = 800
)

// writeCompactJSONFile mirrors writeIndentJSONFile but without indentation.
// The history file is rewritten on every monitor run and is the only file that
// grows per check rather than per bookmark, so pretty-printing it would roughly
// double both its size and the bytes written each cycle.
func writeCompactJSONFile(path string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, data, 0644)
}

func emptyHealthHistory() HealthHistoryFile {
	return HealthHistoryFile{
		GeneratedAt: time.Now().UnixMilli(),
		Samples:     map[string][]HealthSample{},
	}
}

// readHealthHistoryFile loads the sample history. A missing or corrupt file is not
// an error: history is derived, disposable data, and losing it must never block a
// monitor run — it just restarts the record from now.
// healthHistoryFileReads counts reads of the history file, so a test can prove
// that a request parses it once and not once per map.
var healthHistoryFileReads atomic.Int64

func readHealthHistoryFile() HealthHistoryFile {
	healthHistoryFileReads.Add(1)
	data, err := os.ReadFile(healthHistoryFilePath())
	if err != nil {
		return emptyHealthHistory()
	}
	var history HealthHistoryFile
	if err := json.Unmarshal(data, &history); err != nil || history.Samples == nil {
		return emptyHealthHistory()
	}
	return history
}

// readHealthHistoryForWrite is the read before a write: an unreadable file must
// not be saved over with this round alone.
func readHealthHistoryForWrite() (HealthHistoryFile, error) {
	healthHistoryFileReads.Add(1)
	history := emptyHealthHistory()
	if err := readStateFile(healthHistoryFilePath(), logComponentHealth, &history); err != nil {
		return HealthHistoryFile{}, err
	}
	if history.Samples == nil {
		history.Samples = map[string][]HealthSample{}
	}
	return history, nil
}

func writeHealthHistoryFile(history HealthHistoryFile) error {
	if history.Samples == nil {
		history.Samples = map[string][]HealthSample{}
	}
	return writeCompactJSONFile(healthHistoryFilePath(), history)
}

// trimSamples enforces both retention rules on one URL's samples: drop anything
// older than the cutoff, then keep only the newest maxHealthSamplesPerURL.
// Samples are assumed ascending by time; out-of-order input is sorted first so a
// clock jump cannot silently truncate good data.
func trimSamples(samples []HealthSample, cutoff int64) []HealthSample {
	return trimSamplesTo(samples, cutoff, maxHealthSamplesPerURL)
}

// trimSamplesTo is trimSamples with its own cap on how many samples are kept.
func trimSamplesTo(samples []HealthSample, cutoff int64, maxKept int) []HealthSample {
	if len(samples) == 0 {
		return nil
	}
	if !sort.SliceIsSorted(samples, func(i, j int) bool { return samples[i].T < samples[j].T }) {
		sort.SliceStable(samples, func(i, j int) bool { return samples[i].T < samples[j].T })
	}

	// Samples are ascending, so the first index at or after the cutoff starts the
	// kept range.
	start := sort.Search(len(samples), func(i int) bool { return samples[i].T >= cutoff })
	kept := samples[start:]
	if len(kept) > maxKept {
		kept = kept[len(kept)-maxKept:]
	}
	if len(kept) == 0 {
		return nil
	}
	// Copy so the trimmed slice does not retain the original backing array.
	out := make([]HealthSample, len(kept))
	copy(out, kept)
	return out
}

// carryOutageAlert keeps "this outage has alerted" when the sample that said so
// is dropped: a long outage outlives the samples that are kept, and would be
// announced again as new.
func carryOutageAlert(dropped, kept []HealthSample) {
	for i := range kept {
		if kept[i].Maint {
			continue
		}
		if !kept[i].Up && currentOutageAlerted(withoutMaintenanceSamples(dropped)) {
			kept[i].Alerted = true
		}
		return
	}
}

// pruneHealthHistory applies retention to every URL and drops entries that are no
// longer monitored. Passing a nil known map skips the orphan sweep, which is what
// callers that only want the age/size limits applied should do.
func pruneHealthHistory(history HealthHistoryFile, known map[string]bool, now time.Time) HealthHistoryFile {
	if history.Samples == nil {
		history.Samples = map[string][]HealthSample{}
	}
	cutoff := now.Add(-healthHistoryRetention).UnixMilli()
	pruned := make(map[string][]HealthSample, len(history.Samples))
	days := history.Days
	if days == nil {
		days = map[string][]HealthDay{}
	}
	for url, samples := range history.Samples {
		if known != nil && !known[url] {
			delete(days, url)
			continue
		}
		samples = dropFutureSamples(samples, now)
		maxKept := maxHealthSamplesPerURL
		if isNetHistoryKey(url) {
			maxKept = maxNetSamplesPerCheck
		}
		trimmed := trimSamplesTo(samples, cutoff, maxKept)
		// Whatever the trim dropped is summarised before it goes, so the long
		// windows keep counting it. Without this the 30-day figure was computed
		// over whatever the per-URL cap had left — about a week on a five-minute
		// monitor — and called itself thirty days regardless.
		if dropped := droppedSamples(samples, trimmed); len(dropped) > 0 {
			days[url] = foldSamplesIntoDays(days[url], dropped)
			carryOutageAlert(dropped, trimmed)
		}
		if kept := trimDays(days[url], now); len(kept) > 0 {
			days[url] = kept
		} else {
			delete(days, url)
		}
		if len(trimmed) > 0 {
			pruned[url] = trimmed
		}
	}
	// A URL can have summaries left after its last raw sample aged out; that is
	// the point of keeping them. Only an unknown URL loses them, and the
	// summaries age out on their own clock -- the loop above only reaches URLs
	// that still have raw samples.
	for url := range days {
		if known != nil && !known[url] {
			delete(days, url)
			continue
		}
		if _, raw := history.Samples[url]; raw {
			continue
		}
		if kept := trimDays(days[url], now); len(kept) > 0 {
			days[url] = kept
		} else {
			delete(days, url)
		}
	}
	history.Samples = pruned
	if len(days) == 0 {
		days = nil
	}
	history.Days = days
	return history
}

// droppedSamples returns the samples that trimSamples removed from the front.
// Both slices are ascending and `kept` is a suffix of `all` by construction, so
// the boundary is the first kept timestamp.
func droppedSamples(all, kept []HealthSample) []HealthSample {
	if len(all) == 0 || len(kept) == len(all) {
		return nil
	}
	if len(kept) == 0 {
		return all
	}
	first := kept[0].T
	cut := sort.Search(len(all), func(i int) bool { return all[i].T >= first })
	if cut <= 0 {
		return nil
	}
	return all[:cut]
}

// appendHealthSamples adds samples to the history and applies retention in one
// locked read-modify-write.
//
// This deliberately does not hook into mergeHealthCacheUpdates: that function
// *replaces* a URL's entry, which is right for "latest status" but would discard
// history. The two stores are updated side by side by the monitor run instead.
// isMonitoredURL reports whether any bookmark with this canonical URL has
// monitoring switched on. Used to decide whether an ad-hoc check is worth
// recording: history exists to serve the monitor view, so writing samples for
// bookmarks nobody monitors would grow the file for data never read.
func (h *Handlers) isMonitoredURL(key string) bool {
	if key == "" {
		return false
	}
	for _, page := range h.store.GetPages() {
		for _, bm := range h.store.GetBookmarksByPage(page.ID) {
			if bm.Monitor && canonicalBookmarkURLKey(bm.URL) == key {
				return true
			}
		}
	}
	return false
}

// recordManualHealthSample stores the result of an on-demand check when the URL
// belongs to a monitored bookmark.
//
// Without this, pressing Re-check on a freshly monitored bookmark left the row
// saying "awaiting first check": the scan cache was updated, but the monitor
// view is derived purely from sample history, which only the scheduler wrote.
// The user saw a check happen and no change, until the next scheduled run.
func (h *Handlers) recordManualHealthSample(key string, up bool, pingMs, code int, failDetail string) {
	if !h.isMonitoredURL(key) {
		return
	}
	now := time.Now()
	sample := HealthSample{T: now.UnixMilli(), Up: up, PingMs: pingMs, Code: code, Fail: failureClass(failDetail),
		Maint: maintenanceInEffect(h.store.GetSettings(), now)}
	updates := map[string][]HealthSample{key: {sample}}
	h.announceRecoveries(updates)
	if err := h.appendHealthSamples(updates); err != nil {
		logWarn(logComponentHealth, "the check of %s could not be added to the history (%v); the graph will show a gap", key, err)
	}
}

func (h *Handlers) appendHealthSamples(updates map[string][]HealthSample) error {
	if len(updates) == 0 {
		return nil
	}

	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	history, err := readHealthHistoryForWrite()
	if err != nil {
		return err
	}
	for url, samples := range updates {
		if url == "" || len(samples) == 0 {
			continue
		}
		history.Samples[url] = append(history.Samples[url], samples...)
	}
	history = pruneHealthHistory(history, nil, time.Now())
	history.GeneratedAt = time.Now().UnixMilli()
	if err := writeHealthHistoryFile(history); err != nil {
		return err
	}
	// Net-check rounds write here and never invalidate the health report, so
	// they ping from here; the others coalesce with the invalidation's ping.
	h.live.Publish("health")
	return nil
}

// sweepHealthHistory drops history for URLs that are no longer bookmarked and
// re-applies retention. Called from the monitor scheduler so deleting a
// bookmark reclaims its space without a manual step; a bookmark whose
// monitoring is off keeps its history until retention ages it out.
func (h *Handlers) sweepHealthHistory(known map[string]bool) error {
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	history, err := readHealthHistoryForWrite()
	if err != nil {
		return err
	}
	before := len(history.Samples)
	history = pruneHealthHistory(history, known, time.Now())
	if before == 0 && len(history.Samples) == 0 {
		return nil
	}
	history.GeneratedAt = time.Now().UnixMilli()
	return writeHealthHistoryFile(history)
}

// healthHistoryFor returns a copy of one URL's samples, or nil when there is none.
func (h *Handlers) healthHistoryFor(url string) []HealthSample {
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	samples := readHealthHistoryFile().Samples[url]
	if len(samples) == 0 {
		return nil
	}
	out := make([]HealthSample, len(samples))
	copy(out, samples)
	return out
}

// readAllHealthDays returns the daily summaries keyed by canonical URL, for the
// stretch of history whose individual checks have been dropped.
func (h *Handlers) readAllHealthDays() map[string][]HealthDay {
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	return readHealthHistoryFile().Days
}

// readAllHealthHistoryAndDays returns the samples and the daily summaries from
// one read of the history file, for callers that need both.
func (h *Handlers) readAllHealthHistoryAndDays() (map[string][]HealthSample, map[string][]HealthDay) {
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	file := readHealthHistoryFile()
	return file.Samples, file.Days
}

// readAllHealthHistory returns the whole history keyed by canonical URL. Used when
// building the health report, so one read serves every row.
func (h *Handlers) readAllHealthHistory() map[string][]HealthSample {
	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	return readHealthHistoryFile().Samples
}

// monitorClockSkew is how far ahead of now a check may be dated.
const monitorClockSkew = 5 * time.Minute

// lastSampleBy is the time of the newest check that is not dated in the future.
// A machine whose clock ran ahead for a while filed checks for a moment still to
// come, and everything was "checked recently" until then.
func lastSampleBy(samples []HealthSample, now time.Time) int64 {
	limit := now.Add(monitorClockSkew).UnixMilli()
	for i := len(samples) - 1; i >= 0; i-- {
		if samples[i].T <= limit {
			return samples[i].T
		}
	}
	return 0
}

// dropFutureSamples takes out checks dated more than a day ahead, once a check
// of the last hour shows the clock is running normally. A machine that has just
// started with its clock in the past has no such check, and loses nothing.
func dropFutureSamples(samples []HealthSample, now time.Time) []HealthSample {
	limit := now.Add(24 * time.Hour).UnixMilli()
	last := lastSampleBy(samples, now)
	if last < now.Add(-time.Hour).UnixMilli() || samples[len(samples)-1].T <= limit {
		return samples
	}
	kept := make([]HealthSample, 0, len(samples))
	for _, s := range samples {
		if s.T <= limit {
			kept = append(kept, s)
		}
	}
	return kept
}
