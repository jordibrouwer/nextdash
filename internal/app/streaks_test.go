package app

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"
	"time"
)

const (
	g = dayGood
	b = dayBad
	u = dayUnknown
)

func TestComputeStreakGapBreaksIt(t *testing.T) {
	cur, best := computeStreak([]dayState{g, g, g, b, g, g})
	if cur != 2 || best != 3 {
		t.Fatalf("current %d best %d, want 2 and 3", cur, best)
	}
}

func TestComputeStreakUnknownNeitherBreaksNorAdds(t *testing.T) {
	cur, best := computeStreak([]dayState{g, g, u, u, g})
	if cur != 3 || best != 3 {
		t.Fatalf("an unseen day must stay out of the way, got %d / %d", cur, best)
	}
	if cur, _ := computeStreak([]dayState{g, g, g, u, u}); cur != 3 {
		t.Fatalf("trailing unknown days must not shorten the run, got %d", cur)
	}
	if cur, best := computeStreak([]dayState{u, u}); cur != 0 || best != 0 {
		t.Fatalf("only unknown days must count for nothing, got %d / %d", cur, best)
	}
}

func TestComputeStreakBestSurvivesABrokenRun(t *testing.T) {
	cur, best := computeStreak([]dayState{g, g, g, g, g, b, g})
	if cur != 1 || best != 5 {
		t.Fatalf("best must outlive the break: %d / %d", cur, best)
	}
}

func TestNextMark(t *testing.T) {
	for in, want := range map[int]int{0: 7, 6: 7, 7: 30, 29: 30, 99: 100, 100: 365, 364: 365, 365: 0, 900: 0} {
		if got := nextMark(in, streaksDayMilestones); got != want {
			t.Errorf("nextMark(%d) = %d, want %d", in, got, want)
		}
	}
}

func ledgerOf(days ...streakDay) streaksLedger { return streaksLedger{Days: days} }

func emptyDay(date string) streakDay {
	return streakDay{Date: date, InboxEmptyAtEnd: boolPtr(true), OutageMinutes: intPtr(0)}
}

func TestStreakStatesTreatMissingDaysAsUnknown(t *testing.T) {
	l := ledgerOf(emptyDay("2026-05-01"), emptyDay("2026-05-04"))
	states := streakStates(l, "2026-05-06", time.UTC, inboxState)
	want := []dayState{g, u, u, g, u}
	if len(states) != len(want) {
		t.Fatalf("got %v", states)
	}
	for i := range want {
		if states[i] != want[i] {
			t.Fatalf("got %v want %v", states, want)
		}
	}
}

func TestTodayIsNotCountedUntilItIsOver(t *testing.T) {
	l := ledgerOf(emptyDay("2026-05-01"), emptyDay("2026-05-02"), emptyDay("2026-05-03"))
	now := time.Date(2026, 5, 3, 15, 0, 0, 0, time.UTC)
	resp := buildStreaksResponse(l, Settings{MaintenanceTimeZone: "UTC"}, now)
	if resp.Inbox.Current != 2 || resp.Inbox.Today != "empty" {
		t.Fatalf("today is still running: %+v", resp.Inbox)
	}
	next := time.Date(2026, 5, 4, 0, 5, 0, 0, time.UTC)
	if got := buildStreaksResponse(l, Settings{MaintenanceTimeZone: "UTC"}, next).Inbox.Current; got != 3 {
		t.Fatalf("after midnight the day is in: %d", got)
	}
}

func TestOutageToday_BreaksUptimeButAWaitingInboxDoesNot(t *testing.T) {
	today := emptyDay("2026-05-03")
	today.InboxEmptyAtEnd = boolPtr(false)
	today.OutageMinutes = intPtr(12)
	l := ledgerOf(emptyDay("2026-05-01"), emptyDay("2026-05-02"), today)
	resp := buildStreaksResponse(l, Settings{MaintenanceTimeZone: "UTC"}, time.Date(2026, 5, 3, 15, 0, 0, 0, time.UTC))
	if resp.Inbox.Current != 2 || resp.Inbox.Today != "waiting" {
		t.Fatalf("a waiting Inbox can still be emptied tonight: %+v", resp.Inbox)
	}
	if resp.Uptime.Current != 0 || resp.Uptime.Today != "outage" || resp.Uptime.Best != 2 {
		t.Fatalf("an outage is a fact: %+v", resp.Uptime)
	}
}

func TestStreakDayFollowsTheConfiguredTimeZone(t *testing.T) {
	loc, err := time.LoadLocation("Pacific/Auckland")
	if err != nil {
		t.Skip("no tz database")
	}
	before := time.Date(2026, 3, 10, 10, 30, 0, 0, time.UTC) // 23:30 NZDT, the 10th
	after := time.Date(2026, 3, 10, 11, 30, 0, 0, time.UTC)  // 00:30 NZDT, the 11th
	if a, bb := streakDateKey(before, loc), streakDateKey(after, loc); a != "2026-03-10" || bb != "2026-03-11" {
		t.Fatalf("%s %s", a, bb)
	}
	if streakDateKey(after, time.UTC) != "2026-03-10" {
		t.Fatal("UTC must still be the 10th")
	}
}

func TestOutageMinutesOnlyCountsOutagesOverFiveMinutes(t *testing.T) {
	day := time.Date(2026, 5, 3, 0, 0, 0, 0, time.UTC)
	at := func(h, m int) int64 {
		return day.Add(time.Duration(h)*time.Hour + time.Duration(m)*time.Minute).UnixMilli()
	}
	// 10:00-10:05 down exactly five minutes (a blip), 12:00-12:30 down thirty.
	samples := map[string][]HealthSample{"a": {
		{T: at(9, 55), Up: true}, {T: at(10, 0), Up: false}, {T: at(10, 5), Up: true},
		{T: at(11, 55), Up: true}, {T: at(12, 0), Up: false}, {T: at(12, 30), Up: true},
		{T: at(23, 0), Up: true},
	}}
	got, known := outageMinutesForDay(samples, day, day.AddDate(0, 0, 1), day.AddDate(0, 0, 2))
	if !known || got != 30 {
		t.Fatalf("want 30 known, got %d %v", got, known)
	}
	// A second bookmark down over the same half hour must not double it.
	samples["b"] = []HealthSample{{T: at(11, 55), Up: true}, {T: at(12, 10), Up: false}, {T: at(12, 40), Up: true}}
	if got, _ := outageMinutesForDay(samples, day, day.AddDate(0, 0, 1), day.AddDate(0, 0, 2)); got != 40 {
		t.Fatalf("overlap is counted once, want 40 got %d", got)
	}
}

func TestOutageMinutesUnknownWithoutSamplesAroundTheDay(t *testing.T) {
	day := time.Date(2026, 5, 3, 0, 0, 0, 0, time.UTC)
	old := map[string][]HealthSample{"a": {{T: day.AddDate(0, 0, -5).UnixMilli(), Up: true}}}
	if _, known := outageMinutesForDay(old, day, day.AddDate(0, 0, 1), day.AddDate(0, 0, 2)); known {
		t.Fatal("history that ended days earlier says nothing about this day")
	}
	if _, known := outageMinutesForDay(nil, day, day.AddDate(0, 0, 1), day.AddDate(0, 0, 2)); known {
		t.Fatal("no monitored bookmarks: unknown, not zero")
	}
}

func streaksTestHandlers(t *testing.T) *Handlers {
	t.Helper()
	h, _ := healthRecheckTestHandlers(t, `{"maintenanceTimeZone":"UTC","firstRunAt":`+strconv.FormatInt(time.Date(2023, 11, 1, 0, 0, 0, 0, time.UTC).UnixMilli(), 10)+`}`)
	return h
}

func TestLedgerKeepsAtMost400Days(t *testing.T) {
	h := streaksTestHandlers(t)
	var days []streakDay
	start := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 450; i++ {
		days = append(days, emptyDay(start.AddDate(0, 0, i).Format(streaksDateLayout)))
	}
	writeStreaksFile(streaksLedger{Days: days})
	if n := len(readStreaksFile().Days); n != streaksMaxDays {
		t.Fatalf("write must cut to %d, got %d", streaksMaxDays, n)
	}
	// The tick appends today and prunes again.
	writeStreaksFile(streaksLedger{Days: days[:400]})
	h.streaksTick(start.AddDate(0, 0, 450).Add(time.Hour))
	l := readStreaksFile()
	if len(l.Days) != streaksMaxDays {
		t.Fatalf("tick must keep %d days, got %d", streaksMaxDays, len(l.Days))
	}
	if l.Days[len(l.Days)-1].Date != "2026-03-27" {
		t.Fatalf("newest day is %s", l.Days[len(l.Days)-1].Date)
	}
}

func TestFirstTickStartsCountingToday(t *testing.T) {
	h := streaksTestHandlers(t)
	now := time.Date(2026, 5, 3, 9, 0, 0, 0, time.UTC)
	h.streaksTick(now)
	l := readStreaksFile()
	if len(l.Days) != 1 || l.Days[0].Date != "2026-05-03" {
		t.Fatalf("a fresh ledger holds today only: %+v", l.Days)
	}
	if l.Days[0].InboxEmptyAtEnd == nil || !*l.Days[0].InboxEmptyAtEnd {
		t.Fatal("an empty Inbox must be recorded as empty")
	}
	resp := buildStreaksResponse(l, h.store.GetSettings(), now)
	if resp.Inbox.Current != 0 || resp.Inbox.Counted != 0 {
		t.Fatalf("nothing is counted before a day is over: %+v", resp.Inbox)
	}
	info, err := os.Stat(streaksFilePath())
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the ledger is private data: %v %v", info, err)
	}
}

func TestRestartFinalisesMissedDaysFromHealthHistory(t *testing.T) {
	h := streaksTestHandlers(t)
	if err := h.store.AddBookmarkToPage(1, Bookmark{Name: "Wiki", URL: "https://wiki.example", Monitor: true}); err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC)
	h.streaksTick(start)
	// Server is off for May 2 and 3; the monitor history (written by an
	// earlier run) shows an outage on the 2nd, up on the 3rd.
	at := func(day, hour, minute int) int64 {
		return time.Date(2026, 5, day, hour, minute, 0, 0, time.UTC).UnixMilli()
	}
	hist := emptyHealthHistory()
	hist.Samples[canonicalBookmarkURLKey("https://wiki.example")] = []HealthSample{
		{T: at(1, 12, 0), Up: true},
		{T: at(2, 9, 0), Up: false}, {T: at(2, 10, 0), Up: true},
		{T: at(3, 9, 0), Up: true}, {T: at(3, 23, 0), Up: true},
		{T: at(4, 8, 0), Up: true},
	}
	if err := writeHealthHistoryFile(hist); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 5, 4, 8, 30, 0, 0, time.UTC)
	h.streaksTick(now)
	l := readStreaksFile()
	if len(l.Days) != 4 {
		t.Fatalf("expected May 1-4, got %+v", l.Days)
	}
	if m := l.Days[1].OutageMinutes; m == nil || *m != 60 {
		t.Fatalf("May 2 should carry its 60 minute outage: %+v", l.Days[1])
	}
	if m := l.Days[2].OutageMinutes; m == nil || *m != 0 {
		t.Fatalf("May 3 was seen and quiet: %+v", l.Days[2])
	}
	for _, d := range l.Days[:3] {
		if d.InboxEmptyAtEnd != nil {
			t.Fatalf("the Inbox of %s cannot be recovered, it must be unknown", d.Date)
		}
	}
	resp := buildStreaksResponse(l, h.store.GetSettings(), now)
	if resp.Uptime.Current != 1 || resp.Uptime.Best != 1 {
		t.Fatalf("May 3 counts, May 2 broke the run: %+v", resp.Uptime)
	}
}

func TestInboxOfADayNeedsAReadingNearMidnight(t *testing.T) {
	h := streaksTestHandlers(t)
	h.streaksTick(time.Date(2026, 5, 1, 21, 0, 0, 0, time.UTC)) // last reading of the 1st, 21:00
	h.streaksTick(time.Date(2026, 5, 2, 9, 0, 0, 0, time.UTC))
	l := readStreaksFile()
	if l.Days[0].InboxEmptyAtEnd != nil {
		t.Fatal("a 21:00 reading does not say how the day ended")
	}
	h.streaksTick(time.Date(2026, 5, 2, 23, 57, 0, 0, time.UTC))
	h.streaksTick(time.Date(2026, 5, 3, 0, 1, 0, 0, time.UTC))
	l = readStreaksFile()
	if l.Days[1].InboxEmptyAtEnd == nil || !*l.Days[1].InboxEmptyAtEnd {
		t.Fatalf("a reading at 23:57 stands for the day: %+v", l.Days[1])
	}
}

func TestStreaksAPIShape(t *testing.T) {
	h := streaksTestHandlers(t)
	var days []streakDay
	for i := 1; i <= 8; i++ {
		d := emptyDay("2026-05-0" + strconv.Itoa(i))
		d.Bookmarks = 120
		days = append(days, d)
	}
	writeStreaksFile(streaksLedger{Days: days})
	streaksClock = func() time.Time { return time.Date(2026, 5, 9, 10, 0, 0, 0, time.UTC) }
	t.Cleanup(func() { streaksClock = func() time.Time { return quietClock() } })

	rec := httptest.NewRecorder()
	h.GetStreaks(rec, httptest.NewRequest("GET", "/api/streaks", nil))
	var got struct {
		Inbox   map[string]any   `json:"inbox"`
		Uptime  map[string]any   `json:"uptime"`
		Install map[string]any   `json:"install"`
		Emblems []map[string]any `json:"emblems"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Inbox["current"] != float64(8) || got.Inbox["best"] != float64(8) || got.Inbox["next"] != float64(30) {
		t.Fatalf("inbox %v", got.Inbox)
	}
	if got.Install["years"] != float64(2) || got.Install["since"] == float64(0) {
		t.Fatalf("install %v", got.Install)
	}
	if len(got.Emblems) != 14 {
		t.Fatalf("expected 14 emblems, got %d", len(got.Emblems))
	}
	earned := map[string]bool{}
	for _, e := range got.Emblems {
		earned[e["id"].(string)] = e["earned"] == true
	}
	for _, id := range []string{"inbox-7", "uptime-7", "install-1", "install-2", "bookmarks-100"} {
		if !earned[id] {
			t.Errorf("%s should be earned", id)
		}
	}
	for _, id := range []string{"inbox-30", "bookmarks-500", "uptime-365", "install-3"} {
		if earned[id] {
			t.Errorf("%s should not be earned", id)
		}
	}
}

func TestEmblemSurvivesTheLedgerForgettingTheDays(t *testing.T) {
	l := streaksLedger{Days: []streakDay{emptyDay("2026-05-01")}, Earned: map[string]string{"inbox-30": "2025-01-31"}}
	resp := buildStreaksResponse(l, Settings{MaintenanceTimeZone: "UTC"}, time.Date(2026, 5, 2, 9, 0, 0, 0, time.UTC))
	for _, e := range resp.Emblems {
		if e.ID == "inbox-30" && (!e.Earned || e.EarnedAt != "2025-01-31") {
			t.Fatalf("an earned emblem keeps its date: %+v", e)
		}
	}
}

func TestInstallYearsAndDays(t *testing.T) {
	since := time.Date(2025, 10, 1, 8, 0, 0, 0, time.UTC)
	now := time.Date(2026, 11, 11, 9, 0, 0, 0, time.UTC)
	got := installStats(Settings{FirstRunAt: since.UnixMilli()}, now)
	if got.Years != 1 || got.DaysIntoYear != 41 || got.Next != 2 {
		t.Fatalf("%+v", got)
	}
	if installStats(Settings{}, now).Since != 0 {
		t.Fatal("no stamp, no install figure")
	}
}
