package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func usageStatsOf(t *testing.T, h *Handlers) UsageStatsFile {
	t.Helper()
	rec := httptest.NewRecorder()
	h.GetUsageStats(rec, httptest.NewRequest(http.MethodGet, "/api/usage-stats", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("usage stats = %d", rec.Code)
	}
	var out UsageStatsFile
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestUsageStatsCountOpensAndFindersPerDay(t *testing.T) {
	h := newTrackOpenTestHandlers(t)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "")
	if err := h.store.SaveFinders([]Finder{{Name: "GitHub", SearchUrl: "https://github.com/search?q=%s", Shortcut: "GH"}}); err != nil {
		t.Fatal(err)
	}
	if got := usageStatsOf(t, h); len(got.Days) != 0 {
		t.Fatalf("a fresh install has days: %v", got.Days)
	}
	for _, body := range []map[string]any{
		{"pageId": 1, "index": 0, "source": "search", "method": "keyboard-enter"},
		{"pageId": 1, "index": 0, "source": "<script>", "method": "telepathy"},
	} {
		if rec := postJSON(t, h.TrackBookmarkOpen, "/api/track-open", body); rec.Code != http.StatusOK {
			t.Fatalf("open = %d", rec.Code)
		}
	}
	// An open the store refused is not one.
	postJSON(t, h.TrackBookmarkOpen, "/api/track-open", map[string]any{"pageId": 1, "index": 99, "source": "search"})
	postJSON(t, h.NoteFinderUsed, "/api/finders/used", map[string]any{"shortcut": "gh"})
	postJSON(t, h.NoteFinderUsed, "/api/finders/used", map[string]any{"shortcut": "nope"})

	got := usageStatsOf(t, h)
	day := got.Days[time.Now().Format(usageStatsDayLayout)]
	if day == nil || got.Since == 0 {
		t.Fatalf("no row for today: %+v", got)
	}
	if len(day.Sources) != 2 || day.Sources["search"] != 1 || day.Sources["unknown"] != 1 ||
		len(day.Methods) != 2 || day.Methods["keyboard-enter"] != 1 || day.Methods["unknown"] != 1 {
		t.Fatalf("opens: %+v", day)
	}
	if len(day.Finders) != 1 || day.Finders["gh"] != 1 {
		t.Fatalf("finders: %+v", day.Finders)
	}

	// Past the kept days a row goes.
	recordFinderUsage(time.Now().AddDate(0, 0, usageStatsKeepDays+2), "gh")
	if got := usageStatsOf(t, h); len(got.Days) != 1 {
		t.Fatalf("%d days left, want only the new one", len(got.Days))
	}
}

func TestUndoneCaptureLeavesNoTrace(t *testing.T) {
	h, _ := healthTestStore(t, `{"id":1,"name":"Page 1","bookmarks":[]}`)
	t.Setenv("NEXTDASH_WRITE_TOKEN", "")
	captureUndos.reset()
	captureAndKey(t, h, "url=https://example.com/keep")
	before := h.store.GetInboxStats()
	_, key := captureAndKey(t, h, "url=https://example.com/oops")
	if rec := postUndo(h, key, nil); rec.Code != http.StatusOK {
		t.Fatalf("undo = %d", rec.Code)
	}
	after := h.store.GetInboxStats()
	if after.TotalAdded != before.TotalAdded || after.TotalDeleted != 0 || after.RetentionCount != 0 {
		t.Fatalf("before %+v, after %+v", before, after)
	}
	for source, n := range before.BySource {
		if after.BySource[source] != n {
			t.Fatalf("sources %v, want %v", after.BySource, before.BySource)
		}
	}
	for day, b := range before.DailyBuckets {
		if after.DailyBuckets[day] != b {
			t.Fatalf("day %s: %+v, want %+v", day, after.DailyBuckets[day], b)
		}
	}
}

func feedStatsAnswer(t *testing.T, h *Handlers) map[string]any {
	t.Helper()
	rec := httptest.NewRecorder()
	h.GetFeedStats(rec, httptest.NewRequest(http.MethodGet, "/api/feeds/stats?days=7", nil))
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// Reading an item from last month is reading done today, not a read share of
// this week's items.
func TestFeedStatsReadShareIsOfTheItemsPublished(t *testing.T) {
	e := newStatsEnv(t, `{"allowLocalBookmarks":true}`)
	now := time.Now()
	e.srv.set(rssEntry("a", "A", 1), rssAt("new", "New", now.Add(-time.Minute)),
		rssAt("old1", "Old", now.AddDate(0, 0, -20)), rssAt("old2", "Old", now.AddDate(0, 0, -21)))
	e.pollOK(t)
	e.markRead(t, true, "old1", "old2")
	if n := e.readsToday(t); n != 2 {
		t.Skipf("the poll took %d of the older items", n)
	}
	totals := feedStatsAnswer(t, e.h)["totals"].(map[string]any)
	if totals["published"].(float64) != 1 || totals["read"].(float64) != 0 || totals["readPct"].(float64) != 0 {
		t.Fatalf("totals: %v", totals)
	}
	e.markRead(t, true, "new")
	totals = feedStatsAnswer(t, e.h)["totals"].(map[string]any)
	if totals["read"].(float64) != 1 || totals["readPct"].(float64) != 100 {
		t.Fatalf("totals after reading the new one: %v", totals)
	}
}

// Rows from before ReadOf was kept fall back to the reads of the day.
func TestFeedStatsReadOfBeforeItWasKept(t *testing.T) {
	f := FeedStatsFile{ReadOfSince: "2026-12-10"}
	for _, c := range []struct {
		day                          string
		published, read, readOf, out int
	}{
		{"2026-12-09", 5, 3, 0, 3},
		{"2026-12-09", 5, 8, 1, 5},
		{"2026-12-10", 5, 8, 2, 2},
	} {
		if got := f.readOf(c.day, c.published, c.read, c.readOf); got != c.out {
			t.Errorf("%+v = %d", c, got)
		}
	}
}

func TestFeedStatsChartLeavesOutRemovedWatches(t *testing.T) {
	e := newStatsEnv(t, `{"allowLocalBookmarks":true}`)
	e.srv.set(rssEntry("a", "A", 1), rssAt("b", "B", time.Now().Add(-time.Minute)))
	e.pollOK(t)
	feedStatsMu.Lock()
	file := readFeedStatsFile()
	file.feed("https://gone.example|https://gone.example/feed").day(statsToday()).Published = 40
	err := writeFeedStatsFile(file)
	feedStatsMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	sum := 0.0
	for _, row := range feedStatsAnswer(t, e.h)["daily"].([]any) {
		sum += row.(map[string]any)["published"].(float64)
	}
	if sum != 1 {
		t.Fatalf("the chart counts %v items, the tiles 1", sum)
	}
}

func TestTodaysTrendPointNeedsNoVisit(t *testing.T) {
	h, _ := healthTestStore(t, `{"id":1,"name":"Page 1","bookmarks":[{"name":"A","url":"https://example.com"}]}`)
	h.ensureTodaysHealthTrend(time.Now())
	points := h.readHealthTrend()
	if len(points) != 1 || points[0].Total != 1 {
		t.Fatalf("points: %+v", points)
	}
	built := h.healthReportAt
	h.ensureTodaysHealthTrend(time.Now())
	if !h.healthReportAt.Equal(built) {
		t.Fatal("a second look the same day built another report")
	}
}

func TestDockerUsageDaysAverageOverTheDay(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	reset := func() {
		dockerUsageDaysMu.Lock()
		dockerUsagePending, dockerUsageWrittenAt = map[string]*dockerUsageDay{}, time.Time{}
		dockerUsageDaysMu.Unlock()
	}
	reset()
	t.Cleanup(reset)
	hist := newDockerStatsHistory()
	list := []dockerContainerSummary{{ID: "a", State: "running"}, {ID: "b", State: "running"}, {ID: "c", State: "exited"}}
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.Local)
	hist.recordPoint("a", now, dockerStatsPoint{T: now.UnixMilli(), Mem: 100, CPU: 1})
	// b has no reading yet: the sweep would come out too low.
	recordDockerUsageDay(hist, list, now)
	if rows := dockerUsageDayRows(now, 30); len(rows) != 0 {
		t.Fatalf("a half sweep was counted: %+v", rows)
	}
	hist.recordPoint("b", now, dockerStatsPoint{T: now.UnixMilli(), Mem: 300, CPU: 3})
	recordDockerUsageDay(hist, list, now)
	now = now.Add(time.Minute)
	hist.recordPoint("b", now, dockerStatsPoint{T: now.UnixMilli(), Mem: 500, CPU: 5})
	recordDockerUsageDay(hist, list, now)
	rows := dockerUsageDayRows(now, 30)
	if len(rows) != 1 || rows[0].Date != "2026-12-20" || rows[0].Mem != 500 || rows[0].MemMax != 600 || rows[0].CPU != 5 {
		t.Fatalf("rows: %+v", rows)
	}
}
