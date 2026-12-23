package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// ---- Compose ----

const review9DBID = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

// review9AddDB puts a second service beside web in the fixture's stack.
func review9AddDB(f *fakeDocker) {
	f.mu.Lock()
	defer f.mu.Unlock()
	db := *f.containers[r3WebID]
	db.ID, db.Name = review9DBID, "media-db-1"
	db.Labels = map[string]string{}
	for k, v := range f.containers[r3WebID].Labels {
		db.Labels[k] = v
	}
	db.Labels[composeLabelService] = "db"
	f.containers[review9DBID] = &db
}

// A stack that was taken down is offered in the list until it is up again or
// the reader takes it off.
func TestReview9DownStacksAreListed(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	names := func() any {
		_, out, _ := r3Do(t, router, "GET", "/api/docker/containers", "", "")
		return out["downStacks"]
	}
	if got := names(); got != nil {
		t.Fatalf("before: %v", got)
	}
	r3Do(t, router, "POST", "/api/docker/compose/media/down", "", "")
	if code, _, _ := r3Do(t, router, "POST", "/api/docker/compose/media/forget", "", ""); code != 409 {
		t.Errorf("forget with containers left: %d", code)
	}
	f.mu.Lock()
	delete(f.containers, r3WebID)
	f.mu.Unlock()
	if got := fmt.Sprint(names()); got != "[media]" {
		t.Fatalf("after down: %v", got)
	}
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/forget", "", ""); code != 200 {
		t.Fatalf("forget: %d %s", code, raw)
	}
	if got := names(); got != nil {
		t.Errorf("after forget: %v", got)
	}
}

func TestReview9RestartOfOneServiceRemembersTheStopOfAnother(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	composeWatchWindow = 700 * time.Millisecond
	review9AddDB(f)
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	r3Wait(t, "first poll", func() bool { return len(r3WatchState(t, router)["services"].([]any)) == 2 })
	r3Do(t, router, "POST", "/api/docker/containers/media-db-1/stop", "", "")
	f.mu.Lock()
	f.containers[review9DBID].State, f.containers[review9DBID].ExitCode = "exited", 137
	f.mu.Unlock()
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/restart?service=web", "", ""); code != 200 {
		t.Fatalf("restart: %d %s", code, raw)
	}
	r3Wait(t, "an end", func() bool {
		s := r3WatchState(t, router)["state"]
		return s != composeWatchWatching && s != composeWatchSlow
	})
	if st := r3WatchState(t, router); st["state"] == composeWatchProblem {
		t.Fatalf("the stop reads as a crash: %v", st["problem"])
	}
}

func TestReview9FailedDownKeepsTheProblem(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	f.mu.Lock()
	f.containers[r3WebID].State, f.containers[r3WebID].ExitCode = "exited", 1
	f.mu.Unlock()
	r3Wait(t, "problem", r3StateIs(t, router, composeWatchProblem))
	r3Wait(t, "notice", func() bool { return len(readOpenFile().Open) == 1 })
	f.mu.Lock()
	f.helperExit = 1
	f.mu.Unlock()
	if code, _, _ := r3Do(t, router, "POST", "/api/docker/compose/media/down", "", ""); code == 200 {
		t.Fatal("the down was to fail")
	}
	if st := r3WatchState(t, router); st["state"] != composeWatchProblem || len(readOpenFile().Open) != 1 {
		t.Errorf("after a failed down: %v, %d notices", st["state"], len(readOpenFile().Open))
	}
}

func TestReview9StoppedMarksUndo(t *testing.T) {
	composeWatches.mu.Lock()
	saved := composeWatches.m
	w := &composeWatchState{State: composeWatchWatching, cancel: func() {}}
	composeWatches.m = map[string]*composeWatchState{"media": w}
	composeWatches.mu.Unlock()
	defer func() {
		composeWatches.mu.Lock()
		composeWatches.m = saved
		composeWatches.mu.Unlock()
	}()
	undo := composeWatchStopped("web", true)
	if !w.stopped["web"] {
		t.Fatal("not marked")
	}
	undo()
	if w.stopped["web"] {
		t.Error("a stop that failed stays marked")
	}
}

// An update stops the container only to start it again, and one that failed
// stopped nothing: a crash after either is news.
func TestReview9UpdateLeavesNoStoppedMark(t *testing.T) {
	_, _, _, router := r3Fixture(t)
	composeWatchWindow = 1500 * time.Millisecond
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	r3Wait(t, "first poll", func() bool { return len(r3WatchState(t, router)["services"].([]any)) == 1 })
	if code, _, _ := r3Do(t, router, "POST", "/api/docker/containers/media-web-1/update", "", ""); code == 200 {
		t.Fatal("this fixture has no image to update from")
	}
	composeWatches.mu.Lock()
	defer composeWatches.mu.Unlock()
	if composeWatches.m["media"].stopped["media-web-1"] {
		t.Error("counts as stopped by the reader")
	}
}

func TestReview9NewAddressDropsTheOldUpdates(t *testing.T) {
	newTestHandlers(t)
	host, err := addDockerHost(DockerHost{Name: "nas", Kind: "tcp", Address: "10.0.0.5:2375"}, dockerHostSecretUpdate{})
	if err != nil {
		t.Fatal(err)
	}
	path := dockerUpdatesPathFor(host.ID)
	if err := os.WriteFile(path, []byte(`{}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := updateDockerHost(host.ID, DockerHost{Name: "renamed", Kind: "tcp", Address: "10.0.0.5:2375"}, dockerHostSecretUpdate{}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("a rename dropped them: %v", err)
	}
	if _, err := updateDockerHost(host.ID, DockerHost{Name: "renamed", Kind: "tcp", Address: "10.0.0.99:2375"}, dockerHostSecretUpdate{}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Error("another address keeps the old host's results")
	}
}

// ---- Status page ----

func TestReview9StatusDays(t *testing.T) {
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	const day = 24 * time.Hour
	at := func(ago time.Duration, kind string) dockerTimelineEntry {
		return dockerTimelineEntry{At: now.Add(-ago).UnixMilli(), Kind: kind}
	}
	last := func(n int, tl []dockerTimelineEntry, created time.Duration, inWindow func(int64) bool) []statusState {
		days := containerDayStates(tl, inWindow)
		fillQuietContainerDays(days, tl, now.Add(-created).Unix(), now, inWindow)
		var out []statusState
		bars := statusDayBars(now, statusOperational, days)
		for _, b := range bars[len(bars)-n:] {
			out = append(out, b.S)
		}
		return out
	}
	const up, down, slow, maint = statusOperational, statusDown, statusDegraded, statusMaintenance

	// Made anew by an update yesterday: the days before it still count.
	if got := last(12, []dockerTimelineEntry{at(10*day, "crash"), at(10*day-time.Hour, "start"),
		at(day, "stop"), at(day-20*time.Second, "start")}, day-10*time.Second, nil); got[1] != down || slices.Contains(got[1:], statusUnknown) {
		t.Errorf("recreated: %v", got)
	}
	// Down until 23:00: that day was not a good one. A few minutes past
	// midnight are nothing.
	if got := last(4, []dockerTimelineEntry{at(3*day-11*time.Hour, "stop"), at(day-11*time.Hour, "start")}, 40*day, nil); !slices.Equal(got, []statusState{down, down, down, up}) {
		t.Errorf("late recovery: %v", got)
	}
	if got := last(2, []dockerTimelineEntry{at(12*time.Hour+time.Hour, "stop"), at(12*time.Hour-2*time.Minute, "start")}, 40*day, nil); got[1] != up {
		t.Errorf("two minutes past midnight: %v", got)
	}
	if got := last(2, []dockerTimelineEntry{at(13*time.Hour, "stop"), at(10*time.Hour, "start")}, 40*day, func(int64) bool { return true }); !slices.Equal(got, []statusState{maint, maint}) {
		t.Errorf("inside a maintenance window: %v", got)
	}
	// Crashing every minute for a day and a half, started again each time.
	var loop []dockerTimelineEntry
	for m := 47 * 60; m > 13*60; m-- {
		loop = append(loop, at(time.Duration(m)*time.Minute, "crash"), at(time.Duration(m)*time.Minute-5*time.Second, "start"))
	}
	if got := last(3, loop, 40*day, nil); !slices.Equal(got, []statusState{slow, slow, up}) {
		t.Errorf("crash loop: %v", got)
	}
}

func TestReview9DownSince(t *testing.T) {
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	ms := func(ago time.Duration) int64 { return now.Add(-ago).UnixMilli() }
	old := []dockerTimelineEntry{{At: ms(480 * time.Hour), Kind: "stop"}, {At: ms(479 * time.Hour), Kind: "start"}}
	if p := containerPart(&dockerContainerSummary{State: "exited"}, true, old, now); p.Since != 0 {
		t.Errorf("a stop it recovered from: %d", p.Since)
	}
	paused := append(slices.Clone(old), dockerTimelineEntry{At: ms(72 * time.Hour), Kind: "pause"})
	if p := containerPart(&dockerContainerSummary{State: "paused"}, true, paused, now); p.Since != ms(72*time.Hour) {
		t.Errorf("paused since %d", p.Since)
	}
}

// ---- Streaks ----

func TestReview9AnOutageStaysInTheLedger(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "a", URL: "https://a.example/", Monitor: true, Category: "x"}}); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(24 * time.Hour).Add(12 * time.Hour)
	loc := quietLocation(h.store.GetSettings())
	date := streakDateKey(now.AddDate(0, 0, -3), loc)
	writeStreaksFile(streaksLedger{Days: []streakDay{{Date: date, OutageMinutes: intPtr(60)}}})
	// The samples left no longer show it.
	var left []HealthSample
	for at := now.AddDate(0, 0, -5); at.Before(now); at = at.Add(5 * time.Minute) {
		left = append(left, HealthSample{T: at.UnixMilli(), Up: true})
	}
	if err := writeHealthHistoryFile(HealthHistoryFile{Samples: map[string][]HealthSample{canonicalBookmarkURLKey("https://a.example/"): left}}); err != nil {
		t.Fatal(err)
	}
	h.streaksTick(now)
	day := readStreaksFile().Days[0]
	if day.Date != date || day.OutageMinutes == nil || *day.OutageMinutes != 60 {
		t.Errorf("the settled day = %+v", day)
	}
}

func TestReview9StreakDaysWhereMidnightIsSkipped(t *testing.T) {
	loc, err := time.LoadLocation("America/Santiago")
	if err != nil {
		t.Skip(err)
	}
	from, _ := streakDayStart("2026-09-06", loc)
	if got := from.Format("2006-01-02 15:04"); got != "2026-09-06 01:00" {
		t.Errorf("the day starts at %s", got)
	}
	states := streakStates(streaksLedger{Days: []streakDay{{Date: "2026-09-04"}, {Date: "2026-09-05"}, {Date: "2026-09-06"}, {Date: "2026-09-07"}}},
		"2026-09-08", loc, func(streakDay) dayState { return dayGood })
	if !slices.Equal(states, []dayState{dayGood, dayGood, dayGood, dayGood}) {
		t.Errorf("states = %v", states)
	}
}

// ---- Widgets and the update check ----

func TestReview9Calendar(t *testing.T) {
	now := time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)
	parse := func(body string) []CalendarEvent {
		return parseICS([]byte("BEGIN:VCALENDAR\r\n"+strings.ReplaceAll(body, "\n", "\r\n")+"\r\nEND:VCALENDAR"), now)
	}
	if got := parse("BEGIN:VEVENT\nSUMMARY:Today\nDTSTART;VALUE=DATE:20261224\nDTEND;VALUE=DATE:20261224\nEND:VEVENT"); len(got) != 1 ||
		len(filterCalendarEvents(got, nil, now, calendarAllDayGrace("-60"))) != 1 {
		t.Errorf("a day that ends where it starts: %+v", got)
	}
	// A rule this does not read, so the event shows once -- unless that once
	// was cancelled or moved.
	rule := "BEGIN:VEVENT\nUID:a\nSUMMARY:Board\nDTSTART:20261225T100000Z\nDTEND:20261225T110000Z\nRRULE:FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1\n"
	if got := parse(rule + "END:VEVENT"); len(got) != 1 {
		t.Errorf("shown as stated: %+v", got)
	}
	if got := parse(rule + "EXDATE:20261225T100000Z\nEND:VEVENT"); len(got) != 0 {
		t.Errorf("cancelled: %+v", got)
	}
	moved := parse(rule + "END:VEVENT\nBEGIN:VEVENT\nUID:a\nRECURRENCE-ID:20261225T100000Z\nDTSTART:20261228T100000Z\nDTEND:20261228T110000Z\nSUMMARY:Board\nEND:VEVENT")
	if len(moved) != 1 || time.UnixMilli(moved[0].Start).UTC().Day() != 28 {
		t.Errorf("moved: %+v", moved)
	}
}

func TestReview9CustomWidgetNull(t *testing.T) {
	var doc any
	if err := json.Unmarshal([]byte(`{"rows":[{"error":null},{"error":"x"}],"names":["a",null,"b"]}`), &doc); err != nil {
		t.Fatal(err)
	}
	if v, ok := customWidgetLookup(doc, "rows[error=null]#"); !ok || fmt.Sprint(v) != "1" {
		t.Errorf("rows without an error: %v %v", v, ok)
	}
	got := customWidgetFigures(customWidgetAnswer{Document: doc}, customWidgetSpec{ItemsPath: "names"}, time.Now(), "")
	if !slices.Equal(got.Items, []string{"a", "b"}) {
		t.Errorf("items = %q", got.Items)
	}
}

func TestReview9LongReleaseList(t *testing.T) {
	var list []map[string]any
	for i := 30; i > 0; i-- {
		list = append(list, map[string]any{"tag_name": "v1." + strconv.Itoa(i) + ".0", "html_url": "https://example.com/", "body": strings.Repeat("x", 30_000)})
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _ = json.NewEncoder(w).Encode(list) }))
	defer srv.Close()
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.AllowLocalBookmarks = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	var got []githubRelease
	if _, err := h.getGitHubJSON(t.Context(), srv.URL, "", &got); err != nil || len(got) != 30 {
		t.Errorf("%d releases, %v", len(got), err)
	}
}

// ---- Imports ----

// A list longer than one round is read to the end, and then only what is new.
func TestReview9PagedImportGoesOn(t *testing.T) {
	withGitHubMaxPages(t, 3)
	const total = 520
	var pages []int
	withGitHubAPI(t, func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		pages = append(pages, page)
		var names, at []string
		for i := (page - 1) * githubStarsPerPage; i < page*githubStarsPerPage && i < total; i++ {
			names = append(names, "owner/repo-"+strconv.Itoa(i))
			at = append(at, time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC).Add(-time.Duration(i)*time.Hour).Format(time.RFC3339))
		}
		fmt.Fprint(w, starPage(names, at))
	})
	seen := map[string]bool{}
	cursor := ""
	for round := 0; round < 6; round++ {
		result, err := FetchGitHubStars(t.Context(), testOutboundClient(), "ghp_x", cursor, "")
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range result.Bookmarks {
			seen[b.URL] = true
		}
		cursor = pagedCursor(result.NewestStarredAt, cursor, result.Next, result.Truncated)
		if !result.Truncated {
			break
		}
	}
	if len(seen) != total || cursor != "2026-03-01T00:00:00Z" {
		t.Fatalf("read %d of %d, cursor %q, pages %v", len(seen), total, cursor, pages)
	}
	pages = nil
	if result, err := FetchGitHubStars(t.Context(), testOutboundClient(), "ghp_x", cursor, ""); err != nil || len(result.Bookmarks) != 0 || len(pages) != 1 {
		t.Errorf("a round with nothing new: %d rows, pages %v, %v", len(result.Bookmarks), pages, err)
	}
}

func TestReview9CalmBeforeIsKept(t *testing.T) {
	var tuning BackdropTuning
	if err := json.Unmarshal([]byte(`{"calm":0.9,"calmBefore":0}`), &tuning); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(normalizeBackdropTuning(tuning))
	if err != nil || !strings.Contains(string(raw), `"calmBefore":0`) {
		t.Errorf("%s %v", raw, err)
	}
}
