package app

import (
	"testing"
	"time"
)

// growthDays makes a history that ends today: one letter per day, oldest first.
// "." all up, "b" one blip, "o" a short outage, "x" down all day, " " no checks.
func growthDays(now time.Time, pattern string) []HealthDay {
	var out []HealthDay
	for i, c := range pattern {
		d := HealthDay{D: dayStart(now) - int64(len(pattern)-1-i)*dayMs, N: 24, U: 24}
		switch c {
		case ' ':
			continue
		case 'b':
			d.U = 23
		case 'o':
			d.U = 21
		case 'x':
			d.U = 0
		}
		out = append(out, d)
	}
	return out
}

func up(n int) string {
	s := make([]byte, n)
	for i := range s {
		s[i] = '.'
	}
	return string(s)
}

func TestMonitorGrowth(t *testing.T) {
	now := time.Date(2026, 12, 29, 15, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name, days   string
		stage, cl, w int
	}{
		{"added today", ".", 0, 0, 0},
		{"six whole days", up(7), 0, 6, 6},
		{"a week", up(8), 1, 7, 7},
		{"a month", up(31), 2, 30, 30},
		{"ninety days", up(91), 3, 90, 90},
		{"a day off at the start of a full window", " " + up(90), 3, 90, 90},
		{"blips do not count", up(40) + "bbb" + up(48), 3, 90, 90},
		{"nextDash was off", up(20) + "     " + up(6), 2, 30, 30},
		{"an outage today costs one stage", up(90) + "o", 2, 0, 90},
		{"and no more the day after", up(89) + "o.", 2, 0, 90},
		{"nor weeks later, as the window slides", up(40) + "o" + up(50), 2, 49, 90},
		{"it blooms again after sixty days", up(29) + "o" + up(61), 3, 60, 90},
		{"past midnight is one outage", up(89) + "oo", 2, 0, 90},
		{"two whole days down cost two", up(88) + "oxx", 0, 0, 90},
		{"a young one falls back to seedling", up(10) + "o", 0, 0, 10},
	} {
		got := monitorGrowth(nil, growthDays(now, tc.days), now)
		if got.Stage != tc.stage || got.Clean != tc.cl || got.Watched != tc.w {
			t.Errorf("%s: %+v, want stage %d, clean %d, watched %d", tc.name, *got, tc.stage, tc.cl, tc.w)
		}
	}
}

// Raw checks and the summaries of older ones are one history, and the only check
// of a day decides that day.
func TestMonitorGrowthReadsRawChecks(t *testing.T) {
	now := time.Date(2026, 12, 29, 15, 0, 0, 0, time.UTC)
	samples := []HealthSample{{T: msAgo(now, 48*time.Hour), Up: true}, {T: msAgo(now, 24*time.Hour)}, {T: msAgo(now, time.Hour), Up: true}}
	got := monitorGrowth(samples, growthDays(now, up(38)+"   "), now)
	if got.Stage != 1 || got.Clean != 0 || got.Watched != 40 || got.Next != 23 {
		t.Errorf("got %+v", *got)
	}
	samples[1].Maint = true
	if got := monitorGrowth(samples, growthDays(now, up(38)+"   "), now); got.Stage != 2 || got.Clean != 40 {
		t.Errorf("maintenance counted as an outage: %+v", *got)
	}
}

func TestGrowthReachesTheFactsView(t *testing.T) {
	now := time.Now()
	stats := buildMonitorStatsWithDays([]HealthSample{{T: msAgo(now, time.Minute), Up: true}}, growthDays(now, up(35)), 60, now)
	report := buildHealthFactsReport(BookmarkHealthReport{Issues: []HealthIssue{{URL: "https://a.example", Monitor: true, MonitorStats: stats}}})
	if g := report.Rows[0].Growth; g == nil || g.Stage != 2 || g.Clean != 34 {
		t.Errorf("growth = %+v", g)
	}
}
