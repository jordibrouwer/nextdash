package app

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"sync"
	"time"
)

/*
Streaks and milestones: a daily ledger, counted without any setup.

data/streaks.json holds one entry per local day -- whether the Inbox was empty
when the day ended, how many minutes monitored bookmarks were down, how many
bookmarks there were -- and the day each emblem was first earned. Config ->
Overview reads it through GET /api/streaks.

Three choices that decide what a number means:

  - A streak counts completed days only. Today is not added until it is over,
    so a streak never goes up and then down within one evening. Today can still
    end one: an outage longer than five minutes is a fact and breaks the
    "no outage" streak at once, while a waiting Inbox does not break anything
    before midnight because it can still be emptied.
  - A day nobody saw is unknown, and unknown neither breaks a streak nor adds
    to it. That is every day the server was off, every day older than the
    ledger can say (the Inbox of a past day is not recoverable), and, for
    outages, every day without a monitored bookmark or without health samples
    around it. Counting an unseen day as good would hand out streaks for time
    nobody watched; counting it as bad would punish a restart.
  - The Inbox of a day is the last state seen in its final quarter hour. A
    server that stopped at 22:00 with an empty Inbox does not know how the day
    ended, so that day is unknown rather than good.

Streaks start when the ledger starts: nothing is backfilled for the days before
it, because the Inbox of those days is not known.

The ledger is cut at 400 days, so a 365-day streak still fits. What it forgets
is remembered in "earned": an emblem keeps its date once it has been seen.
*/

const (
	streaksFileName = "streaks.json"
	// streaksTickEvery is also how far the Inbox of a day can lag its end.
	streaksTickEvery = 5 * time.Minute
	// streaksMaxDays is how many days the ledger keeps.
	streaksMaxDays = 400
	// streaksOutageThreshold: an outage this short or shorter is a blip.
	streaksOutageThreshold = 5 * time.Minute
	// streaksInboxFresh is how close to midnight the last Inbox reading of a
	// past day must be to count as how the day ended.
	streaksInboxFresh = 15 * time.Minute
	streaksDateLayout = "2006-01-02"
)

var (
	streaksDayMilestones  = []int{7, 30, 100, 365}
	streaksYearMilestones = []int{1, 2, 3}
	streaksBookmarkMarks  = []int{100, 500, 1000}
	streaksMu             sync.Mutex
	streaksClock          = func() time.Time { return quietClock() }
)

// streakDay is one local day. A nil pointer is "not known".
type streakDay struct {
	Date            string `json:"date"`
	InboxEmptyAtEnd *bool  `json:"inboxEmptyAtEnd"`
	OutageMinutes   *int   `json:"outageMinutes"`
	Bookmarks       int    `json:"bookmarks"`
	// InboxSeenAt is when InboxEmptyAtEnd was last read, in unix ms.
	InboxSeenAt int64 `json:"inboxSeenAt,omitempty"`
}

type streaksLedger struct {
	Days   []streakDay       `json:"days"`
	Earned map[string]string `json:"earned,omitempty"`
}

func streaksFilePath() string { return filepath.Join(ResolveDataDir(), streaksFileName) }

func readStreaksFile() streaksLedger {
	var l streaksLedger
	if data, err := os.ReadFile(streaksFilePath()); err == nil {
		_ = json.Unmarshal(data, &l)
	}
	l.settle()
	return l
}

// readStreaksForWrite is readStreaksFile before a save; see readStateFile.
func readStreaksForWrite() (streaksLedger, error) {
	var l streaksLedger
	err := readStateFile(streaksFilePath(), logComponentStore, &l)
	l.settle()
	return l, err
}

// settle puts the days in order, one entry each. Earlier releases could store
// a day twice; the later one was the running entry.
func (l *streaksLedger) settle() {
	sort.SliceStable(l.Days, func(i, j int) bool { return l.Days[i].Date < l.Days[j].Date })
	out := l.Days[:0]
	for _, d := range l.Days {
		if n := len(out); n > 0 && out[n-1].Date == d.Date {
			out[n-1] = d
			continue
		}
		out = append(out, d)
	}
	l.Days = out
}

// dayIndex is where a date is in the ledger, or -1. Not simply the last entry:
// a time zone moved west or a clock set back leaves a later day behind it.
func (l streaksLedger) dayIndex(date string) int {
	return slices.IndexFunc(l.Days, func(d streakDay) bool { return d.Date == date })
}

func writeStreaksFile(l streaksLedger) {
	if len(l.Days) > streaksMaxDays {
		l.Days = l.Days[len(l.Days)-streaksMaxDays:]
	}
	data, err := json.Marshal(l)
	if err != nil {
		return
	}
	// 0600 like the other private data: it says when the Inbox was empty.
	if err := writeFileAtomic(streaksFilePath(), data, 0600); err != nil {
		logWarn(logComponentStore, "the streaks ledger could not be saved: %v", err)
	}
}

// resetStreaksFile forgets the ledger, for a factory reset: the new install
// would otherwise inherit the old one's streaks.
func resetStreaksFile() {
	streaksMu.Lock()
	defer streaksMu.Unlock()
	if err := os.Remove(streaksFilePath()); err != nil && !os.IsNotExist(err) {
		logWarn(logComponentStore, "the streaks ledger could not be removed: %v", err)
	}
}

func streakDateKey(t time.Time, loc *time.Location) string {
	return t.In(loc).Format(streaksDateLayout)
}

func streakDayStart(date string, loc *time.Location) (time.Time, bool) {
	d, err := time.ParseInLocation(streaksDateLayout, date, loc)
	if err == nil && d.Format(streaksDateLayout) < date {
		// The clock skips midnight on this date (Santiago), and Go answers
		// with the last hour of the day before.
		d = d.Add(time.Hour)
	}
	return d, err == nil
}

// streakNextDate is the date after this one, counted on the calendar and not
// on a clock that can skip an hour at midnight.
func streakNextDate(date string) string {
	d, err := time.Parse(streaksDateLayout, date)
	if err != nil {
		return ""
	}
	return d.AddDate(0, 0, 1).Format(streaksDateLayout)
}

type dayState int

const (
	dayUnknown dayState = iota
	dayGood
	dayBad
)

// computeStreak reads completed days, oldest first. Unknown days are
// transparent: they neither break the run nor add to it.
func computeStreak(states []dayState) (current, best int) {
	run := 0
	for _, s := range states {
		switch s {
		case dayGood:
			run++
			if run > best {
				best = run
			}
		case dayBad:
			run = 0
		}
	}
	return run, best
}

// nextMark is the first milestone above n, or 0 when all are behind it.
func nextMark(n int, marks []int) int {
	for _, m := range marks {
		if n < m {
			return m
		}
	}
	return 0
}

// streakStates lays the ledger out on the calendar, from its first day to the
// day before today, so a day missing from it reads as unknown.
func streakStates(l streaksLedger, today string, loc *time.Location, pick func(streakDay) dayState) []dayState {
	if len(l.Days) == 0 {
		return nil
	}
	byDate := make(map[string]streakDay, len(l.Days))
	for _, d := range l.Days {
		byDate[d.Date] = d
	}
	if _, ok := streakDayStart(l.Days[0].Date, loc); !ok {
		return nil
	}
	var out []dayState
	for key := l.Days[0].Date; key < today; key = streakNextDate(key) {
		if d, found := byDate[key]; found {
			out = append(out, pick(d))
		} else {
			out = append(out, dayUnknown)
		}
	}
	return out
}

func inboxState(d streakDay) dayState {
	switch {
	case d.InboxEmptyAtEnd == nil:
		return dayUnknown
	case *d.InboxEmptyAtEnd:
		return dayGood
	}
	return dayBad
}

func outageState(d streakDay) dayState {
	switch {
	case d.OutageMinutes == nil:
		return dayUnknown
	case *d.OutageMinutes == 0:
		return dayGood
	}
	return dayBad
}

func countSeenDays(states []dayState) int {
	n := 0
	for _, s := range states {
		if s != dayUnknown {
			n++
		}
	}
	return n
}

// outageMinutesForDay is the time at least one monitored bookmark spent in an
// outage longer than the threshold, inside [from, to). Overlapping outages are
// counted once. known is false when no monitored bookmark has samples around
// the day, so there is nothing to say either way.
func outageMinutesForDay(samples map[string][]HealthSample, from, to, now time.Time) (minutes int, known bool) {
	if to.After(now) {
		to = now
	}
	type span struct{ a, b int64 }
	var spans []span
	fromMs, toMs := from.UnixMilli(), to.UnixMilli()
	for _, list := range samples {
		if len(list) == 0 {
			continue
		}
		first, last := list[0].T, list[len(list)-1].T
		for _, s := range list {
			if s.T < first {
				first = s.T
			}
			if s.T > last {
				last = s.T
			}
		}
		if first < toMs && last >= fromMs {
			known = true
		}
		for _, in := range deriveIncidents(list, now) {
			if time.Duration(in.Duration)*time.Millisecond <= streaksOutageThreshold {
				continue
			}
			end := in.Start + in.Duration
			a, b := in.Start, end
			if a < fromMs {
				a = fromMs
			}
			if b > toMs {
				b = toMs
			}
			if b > a {
				spans = append(spans, span{a, b})
			}
		}
	}
	sort.Slice(spans, func(i, j int) bool { return spans[i].a < spans[j].a })
	var total, curA, curB int64
	open := false
	for _, s := range spans {
		if !open {
			curA, curB, open = s.a, s.b, true
			continue
		}
		if s.a <= curB {
			if s.b > curB {
				curB = s.b
			}
			continue
		}
		total += curB - curA
		curA, curB = s.a, s.b
	}
	if open {
		total += curB - curA
	}
	return int(total / 60000), known
}

func boolPtr(b bool) *bool { return &b }
func intPtr(n int) *int    { return &n }

// monitoredSamples is the history of the monitored bookmarks only.
func (h *Handlers) monitoredSamples() map[string][]HealthSample {
	keys := map[string]bool{}
	for _, bm := range h.store.GetAllBookmarks() {
		if bm.Monitor {
			if k := canonicalBookmarkURLKey(bm.URL); k != "" {
				keys[k] = true
			}
		}
	}
	out := map[string][]HealthSample{}
	if len(keys) == 0 {
		return out
	}
	for k, v := range h.readAllHealthHistory() {
		if keys[k] {
			out[k] = v
		}
	}
	return out
}

// streaksCountBookmarks counts the way the dashboard does for its milestone
// celebrations: every link except the examples a fresh install put there.
func (h *Handlers) streaksCountBookmarks() int {
	n := 0
	for _, bm := range h.store.GetAllBookmarks() {
		if !bm.Example {
			n++
		}
	}
	return n
}

// streaksTick finalises the days that are over and updates today's entry. It
// is safe to run at any time and any number of times: a restart simply finds
// the days it missed.
func (h *Handlers) streaksTick(now time.Time) {
	streaksMu.Lock()
	defer streaksMu.Unlock()

	settings := h.store.GetSettings()
	loc := quietLocation(settings)
	today := streakDateKey(now, loc)
	ledger, err := readStreaksForWrite()
	if err != nil {
		logWarn(logComponentStore, "the streaks ledger could not be read, so this tick is skipped: %v", err)
		return
	}
	samples := h.monitoredSamples()
	bookmarks := h.streaksCountBookmarks()
	inboxEmpty := len(h.store.GetInboxItems()) == 0

	dayBounds := func(date string) (time.Time, time.Time, bool) {
		from, ok := streakDayStart(date, loc)
		if !ok {
			return from, from, false
		}
		to, ok := streakDayStart(streakNextDate(date), loc)
		return from, to, ok
	}
	outageFor := func(date string) *int {
		from, to, ok := dayBounds(date)
		if !ok {
			return nil
		}
		if minutes, known := outageMinutesForDay(samples, from, to, now); known {
			return intPtr(minutes)
		}
		return nil
	}

	// Days between the last entry and today: the server was off, or this is
	// the first tick after midnight. Outages come from the health history;
	// the Inbox of those days is unknown.
	if n := len(ledger.Days); n > 0 && ledger.dayIndex(today) < 0 {
		last := ledger.Days[n-1]
		if _, ok := streakDayStart(last.Date, loc); ok {
			carry := last.Bookmarks
			for date := streakNextDate(last.Date); date < today; date = streakNextDate(date) {
				ledger.Days = append(ledger.Days, streakDay{Date: date, OutageMinutes: outageFor(date), Bookmarks: carry})
			}
		}
	}

	// Settle every day that is over: its outage is final, and its Inbox only
	// stands if it was read close to the end of the day.
	for i := range ledger.Days {
		d := &ledger.Days[i]
		if d.Date >= today {
			continue
		}
		// Never replace a known figure with "unknown": the history reaches
		// back 30 days at most, the ledger further. Nor a figure with a lower
		// one: the samples of an older day are trimmed, and an outage they no
		// longer show still happened.
		if m := outageFor(d.Date); m != nil && (d.OutageMinutes == nil || *m > *d.OutageMinutes) {
			d.OutageMinutes = m
		}
		if _, to, ok := dayBounds(d.Date); ok && d.InboxEmptyAtEnd != nil {
			if d.InboxSeenAt < to.Add(-streaksInboxFresh).UnixMilli() {
				d.InboxEmptyAtEnd = nil
			}
		}
	}

	// Today, running.
	at := ledger.dayIndex(today)
	if at < 0 {
		ledger.Days = append(ledger.Days, streakDay{Date: today})
		ledger.settle()
		at = ledger.dayIndex(today)
	}
	t := &ledger.Days[at]
	t.InboxEmptyAtEnd = boolPtr(inboxEmpty)
	t.InboxSeenAt = now.UnixMilli()
	t.OutageMinutes = outageFor(today)
	t.Bookmarks = bookmarks

	if len(ledger.Days) > streaksMaxDays {
		ledger.Days = ledger.Days[len(ledger.Days)-streaksMaxDays:]
	}
	// An emblem keeps the day it was first seen, even after the ledger
	// forgets the days that earned it.
	if ledger.Earned == nil {
		ledger.Earned = map[string]string{}
	}
	for _, e := range buildEmblems(ledger, settings, now, loc) {
		if e.Earned && ledger.Earned[e.ID] == "" {
			ledger.Earned[e.ID] = today
		}
	}
	writeStreaksFile(ledger)
}

// StartStreaksScheduler keeps the ledger. The first tick runs at once, which
// is what finalises the days a stopped server missed.
func (h *Handlers) StartStreaksScheduler(stop <-chan struct{}) {
	goBackground("streaks ledger", func() {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() { <-stop; cancel() }()
		ticker := time.NewTicker(streaksTickEvery)
		defer ticker.Stop()
		h.streaksTick(streaksClock())
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				h.streaksTick(streaksClock())
			}
		}
	})
}

type streakEmblem struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Kind     string `json:"kind"` // inbox, uptime, install, bookmarks
	Earned   bool   `json:"earned"`
	EarnedAt string `json:"earnedAt,omitempty"`
}

type streakSummary struct {
	Current int `json:"current"`
	Best    int `json:"best"`
	Next    int `json:"next"`
	// Today is how the running day stands: "empty" / "waiting" for the Inbox,
	// "clear" / "outage" for monitoring, "unknown" when nothing is monitored.
	Today string `json:"today"`
	// Counted is the completed days that were actually seen.
	Counted int `json:"counted"`
}

type streakInstall struct {
	Since int64 `json:"since"` // unix ms, 0 when this install has no stamp
	Days  int   `json:"days"`
	Years int   `json:"years"`
	// DaysIntoYear is the days past the last full year, for "1 year, 41 days".
	DaysIntoYear int `json:"daysIntoYear"`
	Next         int `json:"next"`
	NextInDays   int `json:"nextInDays"`
}

type streaksResponse struct {
	Inbox   streakSummary  `json:"inbox"`
	Uptime  streakSummary  `json:"uptime"`
	Install streakInstall  `json:"install"`
	Emblems []streakEmblem `json:"emblems"`
}

func installStats(s Settings, now time.Time) streakInstall {
	out := streakInstall{}
	if s.FirstRunAt <= 0 {
		return out
	}
	since := time.UnixMilli(s.FirstRunAt).In(now.Location())
	out.Since = s.FirstRunAt
	if now.Before(since) {
		return out
	}
	out.Days = int(now.Sub(since) / (24 * time.Hour))
	years := now.Year() - since.Year()
	for years > 0 && since.AddDate(years, 0, 0).After(now) {
		years--
	}
	out.Years = years
	out.DaysIntoYear = int(now.Sub(since.AddDate(years, 0, 0)) / (24 * time.Hour))
	if next := nextMark(years, streaksYearMilestones); next > 0 {
		out.Next = next
		out.NextInDays = int(since.AddDate(next, 0, 0).Sub(now)/(24*time.Hour)) + 1
	}
	return out
}

func buildEmblems(l streaksLedger, s Settings, now time.Time, loc *time.Location) []streakEmblem {
	today := streakDateKey(now, loc)
	_, inboxBest := computeStreak(streakStates(l, today, loc, inboxState))
	_, uptimeBest := computeStreak(streakStates(l, today, loc, outageState))
	maxBookmarks := 0
	for _, d := range l.Days {
		if d.Bookmarks > maxBookmarks {
			maxBookmarks = d.Bookmarks
		}
	}
	inst := installStats(s, now)

	var out []streakEmblem
	add := func(id, label, kind string, earned bool, at string) {
		e := streakEmblem{ID: id, Label: label, Kind: kind, Earned: earned || l.Earned[id] != ""}
		if e.Earned {
			e.EarnedAt = l.Earned[id]
			if e.EarnedAt == "" {
				e.EarnedAt = at
			}
		}
		out = append(out, e)
	}
	for _, m := range streaksDayMilestones {
		add("inbox-"+strconv.Itoa(m), strconv.Itoa(m)+"d", "inbox", inboxBest >= m, "")
	}
	for _, m := range streaksDayMilestones {
		add("uptime-"+strconv.Itoa(m), strconv.Itoa(m)+"d", "uptime", uptimeBest >= m, "")
	}
	for _, y := range streaksYearMilestones {
		at := ""
		if s.FirstRunAt > 0 {
			at = streakDateKey(time.UnixMilli(s.FirstRunAt).AddDate(y, 0, 0), loc)
		}
		add("install-"+strconv.Itoa(y), strconv.Itoa(y)+"y", "install", inst.Years >= y, at)
	}
	for _, m := range streaksBookmarkMarks {
		add("bookmarks-"+strconv.Itoa(m), strconv.Itoa(m), "bookmarks", maxBookmarks >= m, "")
	}
	return out
}

func buildStreaksResponse(l streaksLedger, s Settings, now time.Time) streaksResponse {
	loc := quietLocation(s)
	today := streakDateKey(now, loc)
	inboxStates := streakStates(l, today, loc, inboxState)
	outageStates := streakStates(l, today, loc, outageState)
	inboxCur, inboxBest := computeStreak(inboxStates)
	upCur, upBest := computeStreak(outageStates)

	resp := streaksResponse{Install: installStats(s, now)}
	resp.Inbox = streakSummary{Current: inboxCur, Best: inboxBest, Next: nextMark(inboxCur, streaksDayMilestones), Today: "unknown", Counted: countSeenDays(inboxStates)}
	resp.Uptime = streakSummary{Current: upCur, Best: upBest, Today: "unknown", Counted: countSeenDays(outageStates)}

	if at := l.dayIndex(today); at >= 0 {
		t := l.Days[at]
		switch inboxState(t) {
		case dayGood:
			resp.Inbox.Today = "empty"
		case dayBad:
			resp.Inbox.Today = "waiting"
		}
		switch outageState(t) {
		case dayGood:
			resp.Uptime.Today = "clear"
		case dayBad:
			resp.Uptime.Today = "outage"
			// An outage today is already a fact: the streak is over.
			resp.Uptime.Current = 0
		}
	}
	resp.Uptime.Next = nextMark(resp.Uptime.Current, streaksDayMilestones)
	resp.Emblems = buildEmblems(l, s, now, loc)
	return resp
}

// GetStreaks answers GET /api/streaks.
func (h *Handlers) GetStreaks(w http.ResponseWriter, r *http.Request) {
	streaksMu.Lock()
	ledger := readStreaksFile()
	streaksMu.Unlock()
	resp := buildStreaksResponse(ledger, h.store.GetSettings(), streaksClock())
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(resp)
}
