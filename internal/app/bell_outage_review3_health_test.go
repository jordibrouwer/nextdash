package app

import (
	"testing"
	"time"
)

// The bell keeps "No" per outage, by its start. That start has to stay put
// while the outage lasts, or say that it cannot.
func TestDownSinceTellsOutagesApart(t *testing.T) {
	now := time.Now()
	at := func(min int) int64 { return now.Add(time.Duration(min) * time.Minute).UnixMilli() }
	down := func(min int) HealthSample { return HealthSample{T: at(min)} }
	up := func(min int) HealthSample { return HealthSample{T: at(min), Up: true} }

	cases := []struct {
		name    string
		samples []HealthSample
		since   int64
		cut     bool
	}{
		{"known start", []HealthSample{up(-40), down(-30), down(-20)}, at(-30), false},
		{"same outage, one check later", []HealthSample{up(-40), down(-30), down(-20), down(-10)}, at(-30), false},
		{"a second outage", []HealthSample{down(-40), up(-30), down(-20)}, at(-20), false},
		{"older than what is kept", []HealthSample{down(-30), down(-20)}, at(-30), true},
		{"maintenance is not an answer", []HealthSample{{T: at(-40), Up: true, Maint: true}, down(-30)}, at(-30), true},
		{"up", []HealthSample{down(-30), up(-20)}, 0, false},
	}
	for _, c := range cases {
		since, cut := netDownSince(c.samples, netCheckState(c.samples), now)
		if since != c.since || cut != c.cut {
			t.Errorf("net, %s: %d %v, want %d %v", c.name, since, cut, c.since, c.cut)
		}
		report := BookmarkHealthReport{Issues: []HealthIssue{{URL: "https://a.example/", Monitor: true, MonitorStats: buildMonitorStats(c.samples, 5, now)}}}
		row := buildHealthFactsReport(report).Rows[0]
		if row.DownSince != c.since || row.DownSinceCut != c.cut {
			t.Errorf("facts, %s: %d %v, want %d %v", c.name, row.DownSince, row.DownSinceCut, c.since, c.cut)
		}
	}
}
