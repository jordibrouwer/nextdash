package app

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Fixes from the twelfth code review.

func TestReview12SecondCopyMayNotTakeTheShortcut(t *testing.T) {
	h, store := patchTestHandlers(t)
	seedPages(t, store, map[int][]Bookmark{
		1: {{Name: "GitHub", URL: "https://github.example/", Shortcut: "g"}},
		2: {{Name: "Other", URL: "https://o.example/"}},
	})
	rec, out := rowsReq(t, h.AddBookmark, http.MethodPost, map[string]any{
		"page": 2, "allowDuplicate": true,
		"bookmark": map[string]any{"name": "GitHub", "url": "https://github.example/", "shortcut": "g"},
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("status = %d %v: both copies now hold the shortcut", rec.Code, out)
	}
}

func TestReview12SettingsReadWithoutTheTokenKeepTheCalendar(t *testing.T) {
	h := newTestHandlers(t)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "secret")
	s := h.store.GetSettings()
	s.CalendarIcsUrl = "https://calendar.example/private.ics"
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	get := httptest.NewRecorder()
	h.GetSettings(get, httptest.NewRequest(http.MethodGet, "/api/settings", nil))
	if strings.Contains(get.Body.String(), "private.ics") {
		t.Fatal("the address is served without the token")
	}
	req := httptest.NewRequest(http.MethodPost, "/api/settings", strings.NewReader(get.Body.String()))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-NextDash-Token", "secret")
	rec := httptest.NewRecorder()
	h.SaveSettings(rec, req)
	if got := h.store.GetSettings().CalendarIcsUrl; rec.Code != http.StatusOK || got == "" {
		t.Errorf("%d, address %q", rec.Code, got)
	}
}

func TestReview12ConvertingAgainTakesTheChecksSince(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	page := func(id int, url string) {
		if err := h.store.SaveBookmarksByPage(id, []Bookmark{{Name: "A", URL: url, Monitor: true}}); err != nil {
			t.Fatal(err)
		}
	}
	review11Write(t, dir, "pages.json", `[{"id":1,"name":"P1"},{"id":2,"name":"P2"}]`)
	page(2, "http://a.example")
	now := time.Now()
	plain, secure := canonicalBookmarkURLKey("http://a.example"), canonicalBookmarkURLKey("https://a.example")
	check := func(key string, minutes ...int) {
		var list []HealthSample
		for _, m := range minutes {
			list = append(list, HealthSample{T: now.Add(-time.Duration(m) * time.Minute).UnixMilli(), Up: true})
		}
		h.appendHealthSamples(map[string][]HealthSample{key: list})
	}
	move := func(from, to string) {
		page(1, to)
		h.carryMovedAddresses([]httpsUpgradeDone{{PageID: 1, From: from, To: to}})
	}
	check(plain, 60, 50)
	move("http://a.example", "https://a.example")
	move("https://a.example", "http://a.example")
	check(plain, 40, 30, 20)
	move("http://a.example", "https://a.example")
	if got := len(h.healthHistoryFor(secure)); got != 5 {
		t.Errorf("%d of 5 checks came along", got)
	}
}

// ---- Glances ----

func TestReview12TheRecorderDoesNotWaitForThePage(t *testing.T) {
	if got := glancesViewTTL("quicklook", GlancesConfig{Refresh: 900, RecordEvery: 30}); got > 30*time.Second {
		t.Errorf("an answer lives %s at a reading every 30 s", got)
	}
}

func TestReview12OneFailedDiskReadKeepsTheIncident(t *testing.T) {
	hs := newGlancesHost("x")
	hs.setBeat(5 * time.Second)
	start := time.Now().UnixMilli()
	last, reads := int64(-1<<60), 0
	var opened, lost int
	for at := int64(0); at < 8*60000; at += 5030 {
		repeated := at-last < 60000
		if !repeated {
			last = at + 20
			reads++
		}
		var seen []glancesObservation
		if reads != 4 {
			seen = append(seen, glancesObservation{Kind: "disk", Subject: "/d", Value: 95, Bad: true, Repeated: repeated})
		}
		for _, ev := range hs.observe(start+at, seen) {
			if ev.Opened {
				opened++
			} else {
				lost++
			}
		}
	}
	if opened != 1 || lost != 0 {
		t.Errorf("opened %d, ended %d", opened, lost)
	}
}

func TestReview12ARestartAnnouncesNothingAgain(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	cfg := GlancesConfig{ID: "nas", Name: "NAS", Notify: []string{"disk", "full"}}
	now := time.Now()
	first := newGlancesHost("nas")
	from := now.Add(-48 * time.Hour)
	for at := from; at.Before(now); at = at.Add(30 * time.Second) {
		first.record(at.UnixMilli(), map[string]float64{"fs:/d": 80 + 5*at.Sub(from).Hours()/24})
	}
	run := func(hs *glancesHost, at int64) (titles []string) {
		for i := int64(0); i < 3; i++ {
			for _, ev := range hs.observe(at+i*30000, []glancesObservation{{Kind: "disk", Subject: "/d", Value: 95, Bad: true}}) {
				if hs.notices.allow(ev, now) {
					titles = append(titles, glancesNoticeFor(cfg, ev).Title)
				}
			}
		}
		for _, n := range hs.forecastNotices(cfg, now) {
			titles = append(titles, n.Title)
		}
		hs.saveHistory()
		return titles
	}
	if got := run(first, now.UnixMilli()); len(got) != 2 {
		t.Fatalf("announced %v", got)
	}
	again := newGlancesHost("nas")
	again.loadHistory()
	again.loadIncidents()
	if got := run(again, now.UnixMilli()+100000); len(got) != 0 {
		t.Errorf("after the restart: %v", got)
	}
	if ongoing, _ := again.incidentList(); len(ongoing) != 1 {
		t.Errorf("%d going on", len(ongoing))
	}
	// Its end is told.
	in := GlancesIncidentEvent{Incident: GlancesIncident{Kind: "disk", Subject: "/d"}}
	if !again.notices.allow(in, now) {
		t.Error("the end is kept quiet")
	}
}

func TestReview12APeakNamesWhoRanInItsQuarter(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	hs := newGlancesHost("peak")
	now := time.Now()
	slot := now.Add(-3 * time.Hour).Truncate(15 * time.Minute)
	for at := now.Add(-26 * time.Hour); at.Before(now); at = at.Add(30 * time.Second) {
		busy := 1.0
		if at.After(slot.Add(4*time.Minute)) && at.Before(slot.Add(14*time.Minute)) {
			busy = 85
		}
		hs.record(at.UnixMilli(), map[string]float64{"ct:backup:cpu": busy, "ct:idle:cpu": 3})
	}
	name, _ := glancesCulpritAt(hs.snapshot(), slot.UnixMilli(), (15 * time.Minute).Milliseconds(), now)
	if name != "backup" {
		t.Errorf("named %q", name)
	}
}

func TestReview12AQuickPaceStillReachesFifteenMinutes(t *testing.T) {
	hs := newGlancesHost("quick")
	now := time.Now()
	for at := now.Add(-time.Hour); at.Before(now); at = at.Add(2 * time.Second) {
		hs.record(at.UnixMilli(), map[string]float64{"cpu": 10})
	}
	points := hs.query([]string{"cpu"}, now.Add(-15*time.Minute).UnixMilli(), 5*time.Second, now)["cpu"]
	if len(points) == 0 || now.Sub(time.UnixMilli(int64(points[0][0]))) < 14*time.Minute {
		t.Errorf("%d points, not from the start", len(points))
	}
}
