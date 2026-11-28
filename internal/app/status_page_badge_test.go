package app

import (
	"strings"
	"testing"
	"time"
)

func badgeRouterGet(t *testing.T, h *Handlers, path, remote string) (int, string, map[string]string) {
	t.Helper()
	r := statusRouter(h)
	r.HandleFunc("/s/{token}/badge.svg", h.StatusPageBadge).Methods("GET")
	rec := statusGet(r, path, remote, nil)
	hd := map[string]string{}
	for k := range rec.Header() {
		hd[k] = rec.Header().Get(k)
	}
	return rec.Code, rec.Body.String(), hd
}

func TestStatusBadgeWholePageAndOneService(t *testing.T) {
	h := newTestHandlers(t)
	fakeStatusContainers(t, nil, nil)
	now := time.Now()
	seedMonitoredBookmark(t, h, "https://films.home.lan", "Films")
	seedMonitoredBookmark(t, h, "https://nas.home.lan", "NAS")
	seedSamples(t, "https://films.home.lan", []HealthSample{{T: now.Add(-2 * time.Minute).UnixMilli(), Up: true, PingMs: 40}})
	seedSamples(t, "https://nas.home.lan", []HealthSample{{T: now.Add(-2 * time.Minute).UnixMilli(), Up: false}})
	tok := enableStatusPage(t, StatusPageConfig{Groups: []StatusGroup{{Name: "Home", Services: []StatusService{
		{ID: "svc-films", Name: `Films <&> "Series"`, MonitorURL: "https://films.home.lan"},
		{ID: "svc-nas", Name: "NAS", MonitorURL: "https://nas.home.lan"},
	}}}})

	code, body, hd := badgeRouterGet(t, h, "/s/"+tok+"/badge.svg", "203.0.113.9:1")
	if code != 200 || !strings.HasPrefix(body, "<svg") {
		t.Fatalf("whole badge = %d %q", code, body)
	}
	if !strings.Contains(body, ">status<") || !strings.Contains(body, ">down<") {
		t.Errorf("one service down makes the whole badge read down: %s", body)
	}
	if hd["Content-Type"] != "image/svg+xml; charset=utf-8" || hd["Cache-Control"] != "public, max-age=60" || hd["X-Content-Type-Options"] != "nosniff" {
		t.Errorf("headers = %v", hd)
	}

	code, body, _ = badgeRouterGet(t, h, "/s/"+tok+"/badge.svg?service=films+%3C%26%3E+%22series%22", "203.0.113.9:1")
	if code != 200 {
		t.Fatalf("service badge by name = %d", code)
	}
	if !strings.Contains(body, "Films &lt;&amp;&gt; &#34;Series&#34;") || strings.Contains(body, `<&>`) {
		t.Errorf("the name must be escaped: %s", body)
	}
	if !strings.Contains(body, ">up 100%<") {
		t.Errorf("an up service with only good samples reads up 100%%: %s", body)
	}
	if strings.Contains(body, "home.lan") {
		t.Errorf("the badge names the monitored address: %s", body)
	}

	if code, body, _ = badgeRouterGet(t, h, "/s/"+tok+"/badge.svg?service=svc-nas", "203.0.113.9:1"); code != 200 || !strings.Contains(body, ">NAS<") || !strings.Contains(body, ">down<") {
		t.Errorf("service badge by id = %d %s", code, body)
	}
	if code, _, _ = badgeRouterGet(t, h, "/s/"+tok+"/badge.svg?service=Nope", "203.0.113.9:1"); code != 404 {
		t.Errorf("unknown service = %d, want 404", code)
	}
}

// A badge is the page's: off, the wrong link, or home-network-only from
// outside is the same 404 as any unknown address.
func TestStatusBadgeFollowsThePageGuard(t *testing.T) {
	h := newTestHandlers(t)
	fakeStatusContainers(t, nil, nil)
	_, unknown, _ := badgeRouterGet(t, h, "/no-such-page", "203.0.113.9:1")

	tok := enableStatusPage(t, StatusPageConfig{})
	if err := writeStatusPage(StatusPageConfig{Enabled: false}); err != nil {
		t.Fatal(err)
	}
	if code, body, _ := badgeRouterGet(t, h, "/s/"+tok+"/badge.svg", "203.0.113.9:1"); code != 404 || body != unknown {
		t.Errorf("switched off: %d", code)
	}

	tok = enableStatusPage(t, StatusPageConfig{})
	if code, body, _ := badgeRouterGet(t, h, "/s/"+strings.Repeat("x", 43)+"/badge.svg", "203.0.113.9:1"); code != 404 || body != unknown {
		t.Errorf("wrong token: %d", code)
	}

	enableStatusPage(t, StatusPageConfig{LANOnly: true})
	if code, _, _ := badgeRouterGet(t, h, "/s/"+tok+"/badge.svg", "203.0.113.9:1"); code != 404 {
		t.Errorf("home network only, from outside: %d", code)
	}
	code, _, hd := badgeRouterGet(t, h, "/s/"+tok+"/badge.svg", "192.168.1.20:1")
	if code != 200 || hd["Cache-Control"] != "private, max-age=60" {
		t.Errorf("home network only, from home: %d, Cache-Control %q", code, hd["Cache-Control"])
	}
}

// A service the page leaves out (its only source a switched-off check) and a
// name the page hides (the bare address) have no badge by name either.
func TestStatusBadgeShowsNothingThePageHides(t *testing.T) {
	h := newTestHandlers(t)
	fakeStatusContainers(t, nil, nil)
	tok := enableStatusPage(t, StatusPageConfig{Groups: []StatusGroup{{Name: "G", Services: []StatusService{
		{ID: "svc-bare", MonitorURL: "https://nas.home.lan"},
	}}}})
	if code, _, _ := badgeRouterGet(t, h, "/s/"+tok+"/badge.svg?service=https://nas.home.lan", "203.0.113.9:1"); code != 404 {
		t.Errorf("a name the page hides is not a badge name: %d", code)
	}
	code, body, _ := badgeRouterGet(t, h, "/s/"+tok+"/badge.svg?service=svc-bare", "203.0.113.9:1")
	if code != 200 || strings.Contains(body, "home.lan") || !strings.Contains(body, ">Service<") {
		t.Errorf("by id it reads the generic word, never the address: %d %s", code, body)
	}
}

func TestFormatBadgeUptimeNeverRoundsUp(t *testing.T) {
	for in, want := range map[float64]string{1: "100%", 0.9996: "99.9%", 0.999: "99.9%", 0.5: "50.0%", 0: "0.0%"} {
		if got := formatBadgeUptime(in); got != want {
			t.Errorf("%v = %q, want %q", in, got, want)
		}
	}
}
