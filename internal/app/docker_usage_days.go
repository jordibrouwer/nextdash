package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

/*
Memory and CPU of all running containers together, one average per day, for
Config -> Stats -> Server.

The sampler keeps an hour in memory per container, which says what is heavy
now and nothing about whether the host is filling up. This adds each sweep's
sum to today's average and writes it at most every ten minutes, so a restart
loses minutes and the disk is not written every thirty seconds.
*/

const (
	dockerUsageDaysKeep       = 90
	dockerUsageDaysWriteEvery = 10 * time.Minute
)

// dockerUsageDay is one local day: sums over N sweeps, and the highest one.
type dockerUsageDay struct {
	N      int     `json:"n"`
	MemSum float64 `json:"memSum"`
	MemMax uint64  `json:"memMax"`
	CPUSum float64 `json:"cpuSum"`
}

// dockerUsageDayRow is a day as the browser reads it. Mem and MemMax are in
// bytes, CPU in percent of one core, as on the Containers page.
type dockerUsageDayRow struct {
	Date   string  `json:"date"`
	Mem    uint64  `json:"mem"`
	MemMax uint64  `json:"memMax"`
	CPU    float64 `json:"cpu"`
}

var (
	dockerUsageDaysMu sync.Mutex
	// dockerUsagePending is what was sampled since the last write.
	dockerUsagePending   = map[string]*dockerUsageDay{}
	dockerUsageWrittenAt time.Time
)

func dockerUsageDaysFilePath() string {
	return filepath.Join(ResolveDataDir(), "docker-usage-days.json")
}

func mergeDockerUsageDay(into map[string]*dockerUsageDay, date string, d dockerUsageDay) {
	row := into[date]
	if row == nil {
		row = &dockerUsageDay{}
		into[date] = row
	}
	row.N += d.N
	row.MemSum += d.MemSum
	row.CPUSum += d.CPUSum
	row.MemMax = max(row.MemMax, d.MemMax)
}

// recordDockerUsageDay adds the sweep just taken to today. A sweep that left a
// running container without a reading is skipped: the sum would dip for every
// container that had just started.
func recordDockerUsageDay(hist *dockerStatsHistory, list []dockerContainerSummary, now time.Time) {
	sweep := dockerUsageDay{N: 1}
	running := 0
	for _, c := range list {
		if c.State != "running" {
			continue
		}
		point, ok := hist.latest(c.ID)
		if !ok {
			return
		}
		running++
		sweep.MemSum += float64(point.Mem)
		sweep.CPUSum += point.CPU
	}
	if running == 0 {
		return
	}
	sweep.MemMax = uint64(sweep.MemSum)

	dockerUsageDaysMu.Lock()
	defer dockerUsageDaysMu.Unlock()
	mergeDockerUsageDay(dockerUsagePending, now.In(time.Local).Format(usageStatsDayLayout), sweep)
	if now.Sub(dockerUsageWrittenAt) < dockerUsageDaysWriteEvery {
		return
	}
	days := map[string]*dockerUsageDay{}
	if err := readStateFile(dockerUsageDaysFilePath(), logComponentStore, &days); err != nil {
		logWarn(logComponentStore, "the container usage per day could not be read: %v", err)
		return
	}
	if days == nil {
		days = map[string]*dockerUsageDay{}
	}
	for date, d := range dockerUsagePending {
		mergeDockerUsageDay(days, date, *d)
	}
	cutoff := now.In(time.Local).AddDate(0, 0, -dockerUsageDaysKeep).Format(usageStatsDayLayout)
	for date := range days {
		if date < cutoff {
			delete(days, date)
		}
	}
	if err := writeCompactJSONFile(dockerUsageDaysFilePath(), days); err != nil {
		logWarn(logComponentStore, "the container usage per day could not be saved: %v", err)
		return
	}
	dockerUsagePending = map[string]*dockerUsageDay{}
	dockerUsageWrittenAt = now
}

// forgetDockerUsage drops what was sampled and not written yet.
func forgetDockerUsage() {
	dockerUsageDaysMu.Lock()
	defer dockerUsageDaysMu.Unlock()
	dockerUsagePending = map[string]*dockerUsageDay{}
	dockerUsageWrittenAt = time.Time{}
}

// dockerUsageDayRows are the last n days that have readings, oldest first,
// with what is not written yet.
func dockerUsageDayRows(now time.Time, n int) []dockerUsageDayRow {
	dockerUsageDaysMu.Lock()
	defer dockerUsageDaysMu.Unlock()
	days := map[string]*dockerUsageDay{}
	if data, err := os.ReadFile(dockerUsageDaysFilePath()); err == nil {
		if json.Unmarshal(data, &days) != nil || days == nil {
			days = map[string]*dockerUsageDay{}
		}
	}
	for date, d := range dockerUsagePending {
		mergeDockerUsageDay(days, date, *d)
	}
	cutoff := now.In(time.Local).AddDate(0, 0, -(n - 1)).Format(usageStatsDayLayout)
	rows := []dockerUsageDayRow{}
	for date, d := range days {
		if date < cutoff || d == nil || d.N == 0 {
			continue
		}
		rows = append(rows, dockerUsageDayRow{
			Date: date, Mem: uint64(d.MemSum / float64(d.N)), MemMax: d.MemMax, CPU: d.CPUSum / float64(d.N),
		})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].Date < rows[j].Date })
	return rows
}
