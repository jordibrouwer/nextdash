package app

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

/*
The demo's health and feed picture: five monitored sites with thirty days of
history -- a few outages, one service that answers slowly -- a certificate a
week from expiry, a daily health trend, and feeds with new entries since the
last visit.

All of it is seeded, relative to the reset. The demo checks no site: the
monitor scheduler does not run, /api/ping answers from this cache, and Fresh
does not poll. It is a picture of what nextDash shows after a month, not a
recording of anything.
*/

type demoMonitor struct {
	url             string
	page            int
	pingLow, spread int
	outages         []demoOutage
}

type demoOutage struct {
	daysAgo float64 // when it started
	minutes int
	code    int // 0 for a network failure
}

var demoMonitors = []demoMonitor{
	{url: "https://github.com/", page: 1, pingLow: 38, spread: 30, outages: []demoOutage{{daysAgo: 12.4, minutes: 35, code: 503}}},
	{url: "https://news.ycombinator.com/", page: 1, pingLow: 170, spread: 90},
	{url: "https://www.home-assistant.io/", page: 2, pingLow: 85, spread: 60, outages: []demoOutage{{daysAgo: 5.2, minutes: 120, code: 0}, {daysAgo: 1.1, minutes: 20, code: 502}}},
	{url: "https://tailscale.com/", page: 2, pingLow: 28, spread: 25},
	{url: "https://jellyfin.org/", page: 3, pingLow: 120, spread: 70, outages: []demoOutage{{daysAgo: 18.6, minutes: 60, code: 0}}},
	{url: "https://gitlab.com/", page: 1, pingLow: 55, spread: 40, outages: []demoOutage{{daysAgo: 22.3, minutes: 90, code: 502}}},
	{url: "https://lobste.rs/", page: 1, pingLow: 140, spread: 80, outages: []demoOutage{{daysAgo: 8.7, minutes: 45, code: 0}, {daysAgo: 2.4, minutes: 25, code: 503}}},
	{url: "https://docs.docker.com/", page: 2, pingLow: 75, spread: 30, outages: []demoOutage{{daysAgo: 15, minutes: 30, code: 504}}},
	{url: "https://hackaday.com/", page: 2, pingLow: 160, spread: 100},
	{url: "https://selfh.st/", page: 3, pingLow: 95, spread: 60, outages: []demoOutage{{daysAgo: 26, minutes: 50, code: 503}}},
	{url: "https://www.torproject.org/", page: 3, pingLow: 210, spread: 120, outages: []demoOutage{{daysAgo: 3.3, minutes: 240, code: 0}}},
}

// demoSeedMonitors says whether the seed monitors this address.
func demoSeedMonitors(url string) bool {
	key := canonicalBookmarkURLKey(url)
	for _, m := range demoMonitors {
		if canonicalBookmarkURLKey(m.url) == key {
			return true
		}
	}
	return false
}

// demoNetCheck is a network check the demo gives a bookmark, and what it has
// been measuring: a sample every half hour for a week, in one steady state.
type demoNetCheck struct {
	url   string
	page  int
	check NetCheck
	// sample is the n-th half hour back from now (0 is the newest).
	sample func(n int, at time.Time, now time.Time) HealthSample
}

func demoNetUp(ms int, detail string, secondary int) func(n int, at, now time.Time) HealthSample {
	return func(n int, at, now time.Time) HealthSample {
		return HealthSample{T: at.UnixMilli(), Up: true, PingMs: ms + demoNoise(n, ms)%6, D: detail, L: secondary}
	}
}

// demoNetChecks are four checks, one on each of the states the Network tests
// widget draws: up, a certificate close to expiry, a changed DNS answer, and a
// ping that has been failing for a while.
var demoNetChecks = []demoNetCheck{
	{url: "https://github.com/", page: 1,
		check:  NetCheck{ID: "de0000000001", Type: netTypeTCP, Enabled: true},
		sample: demoNetUp(24, "443 open", 0)},
	{url: "https://www.home-assistant.io/", page: 2,
		check:  NetCheck{ID: "de0000000002", Type: netTypeTLS, Enabled: true},
		sample: demoNetUp(61, "TLS 1.3, 9 days left", 9)},
	{url: "https://jellyfin.org/", page: 3,
		check: NetCheck{ID: "de0000000003", Type: netTypeDNS, Enabled: true, Record: "MX", WatchDrift: true,
			Baseline: "mail.example.org.", DriftDiff: "MX +mail2.example.org -mail.example.org", DriftAt: 1},
		sample: demoNetUp(19, "MX mail2.example.org.", 0)},
	{url: "https://gitlab.com/", page: 1,
		check: NetCheck{ID: "de0000000004", Type: netTypePing, Enabled: true},
		sample: func(n int, at, now time.Time) HealthSample {
			if n < 6 {
				return HealthSample{T: at.UnixMilli(), Up: false, Fail: "timeout", D: "loss 100%", L: 100}
			}
			return HealthSample{T: at.UnixMilli(), Up: true, PingMs: 33 + demoNoise(n, 5)%7, D: "via TCP"}
		}},
}

// demoNoise is a small deterministic jitter, so the charts are not rulers and
// every reset draws the same picture.
func demoNoise(i, seed int) int {
	x := uint32(i)*2654435761 ^ uint32(seed*40503)
	x ^= x >> 13
	x *= 0x5bd1e995
	return int(x>>16) % 1000
}

func (m demoMonitor) down(at time.Time, now time.Time) (bool, int) {
	for _, o := range m.outages {
		start := now.Add(-time.Duration(o.daysAgo * float64(24*time.Hour)))
		if !at.Before(start) && at.Before(start.Add(time.Duration(o.minutes)*time.Minute)) {
			return true, o.code
		}
	}
	return false, 0
}

/*
seedDemoHealth writes the monitors' flags, their history and current state,
the certificates, the trend and the feeds. The monitor flags go straight into
the page files: a store write in the demo keeps checking from being switched
on, and these are the ones it then keeps.
*/
func (h *Handlers) seedDemoHealth(now time.Time) error {
	fs, ok := h.store.(*FileStore)
	if !ok {
		return fmt.Errorf("the demo needs the file store")
	}

	// By page as well as address: Tailscale and Docker Hub are on two pages
	// on purpose, and only the copy named here is the monitor.
	monitored := map[string]bool{}
	for _, m := range demoMonitors {
		monitored[fmt.Sprintf("%d %s", m.page, canonicalBookmarkURLKey(m.url))] = true
	}
	for pageID := 1; pageID <= len(demoPages()); pageID++ {
		path := filepath.Join(fs.dataDir, fmt.Sprintf("bookmarks-%d.json", pageID))
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var page PageWithBookmarks
		if err := json.Unmarshal(data, &page); err != nil {
			return err
		}
		for i := range page.Bookmarks {
			if monitored[fmt.Sprintf("%d %s", pageID, canonicalBookmarkURLKey(page.Bookmarks[i].URL))] {
				page.Bookmarks[i].Monitor = true
				page.Bookmarks[i].MonitorIntervalMinutes = 30
				// The last half-hourly check, as the history below ends.
				page.Bookmarks[i].LastChecked = now.Truncate(30 * time.Minute).UnixMilli()
			}
			for _, d := range demoNetChecks {
				if d.page == pageID && canonicalBookmarkURLKey(d.url) == canonicalBookmarkURLKey(page.Bookmarks[i].URL) {
					check := d.check
					if check.DriftAt != 0 {
						check.DriftAt = now.Add(-3 * time.Hour).UnixMilli()
					}
					page.Bookmarks[i].Checks = append(page.Bookmarks[i].Checks, check)
				}
			}
		}
		if err := writeIndentJSONFile(path, page); err != nil {
			return err
		}
	}
	fs.InvalidateReadCache()

	// Thirty days, one check every half hour: 1440 samples a monitor, under
	// the per-URL cap, so the long windows need no day summaries.
	const step = 30 * time.Minute
	history := HealthHistoryFile{GeneratedAt: now.UnixMilli(), Samples: map[string][]HealthSample{}}
	cache := HealthScanCacheFile{GeneratedAt: now.UnixMilli(), Cache: map[string]HealthScanCache{}, Certificates: map[string]HostCertificate{}}
	for seed, m := range demoMonitors {
		key := canonicalBookmarkURLKey(m.url)
		start := now.Add(-30 * 24 * time.Hour).Truncate(step)
		samples := make([]HealthSample, 0, 1440)
		var last HealthSample
		for i, at := 0, start; !at.After(now); i, at = i+1, at.Add(step) {
			sample := HealthSample{T: at.UnixMilli(), Up: true, PingMs: m.pingLow + demoNoise(i, seed)*m.spread/1000, Code: 200}
			if down, code := m.down(at, now); down {
				sample = HealthSample{T: at.UnixMilli(), Up: false, Code: code}
			}
			samples = append(samples, sample)
			last = sample
		}
		history.Samples[key] = samples
		status := "online"
		if !last.Up {
			status = "offline"
		}
		cache.Cache[key] = HealthScanCache{URL: key, Status: status, PingMs: last.PingMs, LastScanned: last.T}
	}
	// A week of what the network checks measured, under net:<id> like the real ones.
	for _, d := range demoNetChecks {
		samples := make([]HealthSample, 0, 7*48)
		for n := 7*48 - 1; n >= 0; n-- {
			samples = append(samples, d.sample(n, now.Add(-time.Duration(n)*step), now))
		}
		history.Samples[netHistoryKey(d.check.ID)] = samples
	}
	// The two links that broke, as the last check found them.
	cache.Cache[canonicalBookmarkURLKey("https://wiki.example.org/homelab")] = HealthScanCache{
		URL: "https://wiki.example.org/homelab", Status: "offline", LastScanned: now.Add(-2 * time.Hour).UnixMilli(), Error: "404 Not Found"}
	cache.Cache[canonicalBookmarkURLKey("https://podcast.example.net/feed")] = HealthScanCache{
		URL: "https://podcast.example.net/feed", Status: "offline", LastScanned: now.Add(-2 * time.Hour).UnixMilli(), Error: "DNS lookup failed"}
	// One certificate a week and a bit from expiry, and the others months out.
	for host, days := range map[string]int{"www.home-assistant.io": 9, "github.com": 71, "news.ycombinator.com": 54, "tailscale.com": 83, "jellyfin.org": 47} {
		cache.Certificates[host] = HostCertificate{Host: host, ExpiresAt: now.Add(time.Duration(days) * 24 * time.Hour).UnixMilli(), SeenAt: now.Add(-30 * time.Minute).UnixMilli()}
	}
	// The registrations behind them: one inside the week, one in the window, the
	// rest far off, and .io, which has no RDAP service to ask.
	cache.Domains = map[string]HostDomain{}
	for domain, days := range map[string]int{"jellyfin.org": 6, "ycombinator.com": 41, "tailscale.com": 212, "github.com": 700} {
		cache.Domains[domain] = HostDomain{Domain: domain, State: domainStateOK, CheckedAt: now.Add(-2 * time.Hour).UnixMilli(),
			ExpiresAt: now.Add(time.Duration(days) * 24 * time.Hour).UnixMilli()}
	}
	cache.Domains["home-assistant.io"] = HostDomain{Domain: "home-assistant.io", State: domainStateUnsupported, CheckedAt: now.Add(-2 * time.Hour).UnixMilli()}
	cache.LastAutoRecheck = now.Add(-3 * time.Hour).UnixMilli()
	if err := writeHealthHistoryFile(history); err != nil {
		return err
	}
	if err := writeHealthCacheFile(cache); err != nil {
		return err
	}

	// Ninety days of daily health: the collection grows, a bad week at the
	// start of the month before last, the second broken link arriving ten days
	// ago, and a score that climbs as the reader works through what the
	// reports show.
	total := 0
	for _, page := range demoPages() {
		total += len(page.links)
	}
	trend := HealthTrendFile{GeneratedAt: now.UnixMilli()}
	today := now.Truncate(24 * time.Hour)
	for day := 89; day >= 0; day-- {
		at := today.Add(-time.Duration(day) * 24 * time.Hour)
		broken := 0
		switch {
		case day <= 10:
			broken = 2
		case day <= 40:
			broken = 1
		case day >= 56 && day <= 62:
			broken = 4 // the bad week
		case day >= 63:
			broken = 3
		}
		monDown := 0
		for _, m := range demoMonitors {
			for _, o := range m.outages {
				if o.daysAgo >= float64(day) && o.daysAgo < float64(day+1) {
					monDown++
				}
			}
		}
		count := total - day/3
		weekday := at.Weekday()
		opens := 5 + demoNoise(day, 7)%9
		if weekday == time.Saturday || weekday == time.Sunday {
			opens /= 2
		}
		score := 82 + (89-day)*13/89 - broken*2 - monDown*3 + demoNoise(day, 11)%3
		// The reader turns checking on for more of the collection as the months
		// go by: forty bookmarks unchecked three months ago, none now.
		unchecked := day * 40 / 89
		trend.Points = append(trend.Points, HealthTrendPoint{
			T: at.UnixMilli(), Total: count, Healthy: count - broken - unchecked - 2, Broken: broken, MonDown: monDown,
			Monitored: len(demoMonitors), Unchecked: unchecked, Duplicate: 2,
			Opens: opens, Score: score,
		})
	}
	if err := writeHealthTrendFile(trend); err != nil {
		return err
	}

	return nil
}
