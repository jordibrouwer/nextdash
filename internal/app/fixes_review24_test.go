package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// The twenty-fourth review: the demo mode.

func review24Guard(t *testing.T, next http.HandlerFunc) http.Handler {
	t.Helper()
	t.Setenv("NEXTDASH_DEMO", "1")
	demoWriteLimiter.reset()
	demo.lastWrite.Store(0)
	t.Cleanup(func() { demoWriteLimiter.reset(); demo.lastWrite.Store(0) })
	return demoGuard(next)
}

func TestReview24TheAppIconsSurviveAReset(t *testing.T) {
	h := newDemoHandlers(t)
	file := filepath.Join(ResolveDataDir(), iconSetsDirName, "selfhst", "jellyfin.svg")
	writeTestFile(t, file, review23SVG)
	if err := h.resetDemo(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file); err != nil {
		t.Errorf("a reset removed the icon nothing can fetch again: %v", err)
	}
}

func TestReview24ARefusedVisitorIsNoMissingIcon(t *testing.T) {
	dir, _ := review23Icons(t, func(http.ResponseWriter, *http.Request) {})
	iconSetsCDNBase = defaultIconSetsCDNBase
	t.Setenv("NEXTDASH_DEMO", "1")
	visitor := context.WithValue(context.Background(), demoVisitorKey{}, true)
	if _, err := ensureIconSetFile(visitor, "dashboard-icons", "jellyfin.svg"); err == nil {
		t.Fatalf("a visitor's fetch went out, into %s", dir)
	}
	if _, missed := iconSetMisses.Load("dashboard-icons/jellyfin.svg"); missed {
		t.Error("the refusal was kept as an icon the set does not have")
	}
}

func TestReview24LookingIsNoChange(t *testing.T) {
	guard := review24Guard(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.Copy(w, r.Body) })
	post := func(path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		guard.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		return rec
	}
	for path, body := range map[string]string{
		"/api/discovery/host-seen":  `{"host":"demo.example"}`,
		"/api/health/statuses":      `{}`,
		"/api/widgets/notes/render": `{"text":"x"}`,
		"/api/icon-sets/match":      `{"urls":[]}`,
		"/api/settings":             `{"discoverabilityState":{"seenTips":["a"]}}`,
	} {
		if rec := post(path, body); rec.Code != http.StatusOK || rec.Body.String() != body {
			t.Errorf("%s: %d %q", path, rec.Code, rec.Body.String())
		}
		if demo.lastWrite.Load() != 0 {
			t.Errorf("%s armed the idle reset", path)
			demo.lastWrite.Store(0)
		}
	}
	for _, body := range []string{`{"theme":"x"}`, `{"discoverabilityState":{},"theme":"x"}`, `nonsense`} {
		demo.lastWrite.Store(0)
		if post("/api/settings", body); demo.lastWrite.Load() == 0 {
			t.Errorf("a settings save of %s is a change", body)
		}
	}
}

func TestReview24TheSeedNeedsNoSortSave(t *testing.T) {
	h := newDemoHandlers(t)
	if !h.store.GetSettings().CategorySortModesMigrated {
		t.Error("the first page to open still migrates the sort order")
	}
	for page := 1; page <= 3; page++ {
		for _, c := range h.store.GetCategoriesByPage(page) {
			if c.SortMode == "" {
				t.Errorf("page %d, %s: no sort mode", page, c.Name)
			}
		}
	}
}

func TestReview24AResetTakesTheLogWithIt(t *testing.T) {
	h := newDemoHandlers(t)
	clearActivityLogTestOverride()
	t.Setenv("NEXTDASH_LOG_LEVEL", "")
	serverLog.SetPaused(false)
	t.Cleanup(func() { serverLog.Clear(); serverLog.SetPaused(true); setLogLevel(logLevelInfoName) })
	serverLog.appendLine("INFO demo the last visitor searched for a secret")
	applyLogSettings(Settings{ServerLogLevel: "debug", ActivityChannels: []string{"search"}})
	if !activityEnabled("search") || currentLogLevel() != "debug" {
		t.Fatal("the settings did not take")
	}
	if err := h.resetDemo(); err != nil {
		t.Fatal(err)
	}
	for _, e := range serverLog.All() {
		if strings.Contains(fmt.Sprint(e), "secret") {
			t.Error("the last visitor's log lines survived the reset")
		}
	}
	if activityEnabled("search") || currentLogLevel() != logLevelInfoName {
		t.Errorf("still logging searches (%v) at level %s", activityEnabled("search"), currentLogLevel())
	}
}

func TestReview24ASlowBodyHoldsNobody(t *testing.T) {
	got := make(chan string, 1)
	guard := review24Guard(t, func(_ http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		got <- string(data)
	})
	reader, writer := io.Pipe()
	go guard.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/bookmarks/add", reader))
	_, _ = writer.Write([]byte("half "))
	time.Sleep(50 * time.Millisecond)
	if demo.writes.TryLock() {
		demo.writes.Unlock()
	} else {
		t.Error("a body still on its way holds the reset back")
	}
	_, _ = writer.Write([]byte("whole"))
	_ = writer.Close()
	if body := <-got; body != "half whole" {
		t.Errorf("the handler read %q", body)
	}
}

func TestReview24AWriteFromBeforeTheResetIsRefused(t *testing.T) {
	reached := false
	guard := review24Guard(t, func(http.ResponseWriter, *http.Request) { reached = true })
	reader, writer := io.Pipe()
	rec, done := httptest.NewRecorder(), make(chan struct{})
	go func() {
		guard.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/add", reader))
		close(done)
	}()
	_, _ = writer.Write([]byte("x"))
	before := demo.lastReset.Load()
	demo.lastReset.Store(before + 1)
	defer demo.lastReset.Store(before)
	_ = writer.Close()
	<-done
	if reached || rec.Code != http.StatusServiceUnavailable {
		t.Errorf("reached %v, %d", reached, rec.Code)
	}
}

func TestReview24AResetForgetsWatchesSavesAndApps(t *testing.T) {
	h := newDemoHandlers(t)
	t.Cleanup(composeWatchResetForTest)
	composeWatches.mu.Lock()
	composeWatches.m["media"] = &composeWatchState{State: composeWatchProblem}
	composeWatches.mu.Unlock()
	composeSaves.mu.Lock()
	composeSaves.m["media"] = map[string]composeSaveRec{"f": {}}
	composeSaves.mu.Unlock()
	h.discoveryMu.Lock()
	h.discovery = &discoveryState{FirstRunDone: true}
	h.discoveryMu.Unlock()
	if err := h.resetDemo(); err != nil {
		t.Fatal(err)
	}
	if _, there := composeWatchGet("media"); there {
		t.Error("the watch survived")
	}
	composeSaves.mu.Lock()
	if len(composeSaves.m) != 0 {
		t.Error("a save from before can still be undone")
	}
	composeSaves.mu.Unlock()
	if h.discovery != nil && h.discovery.FirstRunDone {
		t.Error("the apps stayed seen")
	}
}

func TestReview24AMovedMonitorKeepsItsSwitch(t *testing.T) {
	h := newDemoHandlers(t)
	const docs = "https://docs.docker.com/"
	list := append(h.store.GetBookmarksByPage(1),
		Bookmark{Name: "Docs", URL: docs, Monitor: true}, Bookmark{Name: "Own", URL: "https://own.example/", Monitor: true, CheckStatus: true})
	if err := h.store.SaveBookmarksByPage(1, list); err != nil {
		t.Fatal(err)
	}
	for _, b := range h.store.GetBookmarksByPage(1) {
		if b.URL == docs && !b.Monitor {
			t.Error("the seeded monitor lost its switch on the way to another page")
		}
		if b.Name == "Own" && (b.Monitor || b.CheckStatus) {
			t.Error("a visitor switched checking on")
		}
	}
}

func TestReview24TooManyPagesLeaveNoGhosts(t *testing.T) {
	h := newDemoHandlers(t)
	order := filepath.Join(ResolveDataDir(), "pages.json")
	before, err := os.ReadFile(order)
	if err != nil {
		t.Fatal(err)
	}
	pages := slices.DeleteFunc(h.store.GetPages(), func(p Page) bool { return p.ID == unsortedPageID })
	for id := 10; id < 10+demoMaxPages; id++ {
		pages = append(pages, Page{ID: id, Name: "x"})
	}
	body, _ := json.Marshal(pages)
	rec := httptest.NewRecorder()
	h.SavePages(rec, httptest.NewRequest(http.MethodPost, "/api/pages", strings.NewReader(string(body))))
	after, _ := os.ReadFile(order)
	if rec.Code != http.StatusForbidden || string(before) != string(after) {
		t.Errorf("%d %s; the order went from %s to %s", rec.Code, rec.Body.String(), before, after)
	}
	files, _ := filepath.Glob(filepath.Join(ResolveDataDir(), "bookmarks-*.json"))
	if len(files) > 5 {
		t.Errorf("%d page files were made on the way", len(files))
	}
}

func TestReview24UpHoldsToTheContainerLimit(t *testing.T) {
	d := newTestDemoDocker(t)
	var file strings.Builder
	file.WriteString("services:\n")
	for i := 0; i < 60; i++ {
		fmt.Fprintf(&file, "  s%d:\n    image: x:1\n", i)
	}
	if err := os.WriteFile(filepath.Join(d.stacksDir, "media", "compose.yml"), []byte(file.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	before := len(d.containers)
	exit, lines := runDemoHelper(t, d, "media", "", "up", "-d")
	if exit == 0 || len(d.containers) != before || !strings.Contains(strings.Join(lines, "\n"), "holds no more") {
		t.Errorf("exit %d, %d containers from %d: %v", exit, len(d.containers), before, lines)
	}
}

func review24Container(t *testing.T, d *demoDocker, name string) (status string, created int64) {
	t.Helper()
	var list []struct {
		Names   []string
		Status  string
		Created int64
	}
	if err := json.Unmarshal(demoCall(t, d, http.MethodGet, "/containers/json?all=1", nil).Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	for _, c := range list {
		if slices.Contains(c.Names, "/"+name) {
			return c.Status, c.Created
		}
	}
	t.Fatalf("no %s", name)
	return "", 0
}

func TestReview24StatusTellsWhenItHappened(t *testing.T) {
	d := newTestDemoDocker(t)
	if s, _ := review24Container(t, d, "bazarr"); s != "Exited (0) 3 hours ago" {
		t.Errorf("bazarr: %q", s)
	}
	_, made := review24Container(t, d, "sonarr")
	demoCall(t, d, http.MethodPost, "/containers/sonarr/stop", nil)
	if s, _ := review24Container(t, d, "sonarr"); !strings.HasPrefix(s, "Exited (0) ") || strings.Contains(s, "hours") {
		t.Errorf("just stopped: %q", s)
	}
	demoCall(t, d, http.MethodPost, "/containers/sonarr/start", nil)
	s, now := review24Container(t, d, "sonarr")
	if now != made {
		t.Error("a start changed when the container was created")
	}
	if at := dockerStartedFromStatus(s, time.Now()); time.Now().Unix()-at > 3 {
		t.Errorf("just started: %q reads as %d", s, at)
	}
}

func TestReview24LogsKeepTheirTimeAndHonourTailAndSince(t *testing.T) {
	d := newTestDemoDocker(t)
	read := func(query string) []string {
		var out []string
		_ = readDockerLogFrames(demoCall(t, d, http.MethodGet, "/containers/jellyfin/logs?stdout=1&timestamps=1"+query, nil).Body, false,
			func(l dockerLogLine) { out = append(out, fmt.Sprint(l.T, " ", l.M)) }, func() {})
		return out
	}
	first := read("")
	time.Sleep(5 * time.Millisecond)
	if again := read(""); len(first) != 3 || !slices.Equal(first, again) {
		t.Errorf("read twice:\n%v\n%v", first, again)
	}
	if got := read("&tail=1"); len(got) != 1 || got[0] != first[2] {
		t.Errorf("the last line: %v", got)
	}
	if got := read(fmt.Sprintf("&since=%d.000000001", time.Now().Unix())); len(got) != 0 {
		t.Errorf("nothing is newer than now: %v", got)
	}
}

func TestReview24TheLogEndsWithTheContainer(t *testing.T) {
	d := newTestDemoDocker(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	began, done := time.Now(), make(chan struct{})
	go func() {
		d.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/containers/sonarr/logs?follow=1", nil).WithContext(ctx))
		close(done)
	}()
	time.Sleep(100 * time.Millisecond)
	demoCall(t, d, http.MethodPost, "/containers/sonarr/stop", nil)
	<-done
	if took := time.Since(began); took > 3*time.Second {
		t.Errorf("still following a stopped container after %s", took)
	}
}

// Read while a reset has the directory empty, the settings still have their
// alert lines: at 0 % every container was over them.
func TestReview24SettingsWithoutAFileHaveAlertLines(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	store := NewStore()
	fs := store.(*FileStore)
	if err := os.Remove(fs.settingsFile); err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	fs.mutex.Lock()
	fs.readCache = newStoreReadCache()
	fs.mutex.Unlock()
	s := store.GetSettings()
	if s.DockerCPUAlertPercent == 0 || s.DockerMemAlertPercent == 0 || s.DockerUsageAlertMinutes == 0 {
		t.Errorf("CPU %d %%, memory %d %%, %d minutes", s.DockerCPUAlertPercent, s.DockerMemAlertPercent, s.DockerUsageAlertMinutes)
	}
}
