package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// ---- Compose ----

// Down removes the containers, and with them the labels that say where the
// files are: Up on the same panel still has to work.
func TestReview8ComposeUpAfterDown(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/down", "", ""); code != 200 {
		t.Fatalf("down: %d %s", code, raw)
	}
	f.mu.Lock()
	delete(f.containers, r3WebID)
	f.mu.Unlock()
	if code, out, _ := r3Do(t, router, "GET", "/api/docker/compose/media/files", "", ""); code != 200 || out["workingDir"] != "/opt/stacks/media" {
		t.Fatalf("files after down: %d %v", code, out)
	}
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/up", "", ""); code != 200 {
		t.Fatalf("up after down: %d %s", code, raw)
	}
	if _, ok := composeDownRead("media"); ok {
		t.Error("the record stays after an Up")
	}
	if code, _, _ := r3Do(t, router, "POST", "/api/docker/compose/other/up", "", ""); code != 404 {
		t.Errorf("a stack nobody took down: %d", code)
	}
}

func review8Watch(notices ...string) *composeWatchState {
	return &composeWatchState{State: composeWatchProblem, notices: notices, cancel: func() {}}
}

// A container the reader stops right after an Up is not a failed Up.
func TestReview8WatchIgnoresAStopOnPurpose(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	composeWatchWindow = 700 * time.Millisecond
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	r3Wait(t, "first poll", func() bool { return len(r3WatchState(t, router)["services"].([]any)) == 1 })
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/containers/media-web-1/stop", "", ""); code != 200 {
		t.Fatalf("stop: %d %s", code, raw)
	}
	f.mu.Lock()
	f.containers[r3WebID].State, f.containers[r3WebID].ExitCode = "exited", 137
	f.mu.Unlock()
	r3Wait(t, "an end", func() bool {
		s := r3WatchState(t, router)["state"]
		return s != composeWatchWatching && s != composeWatchSlow
	})
	if st := r3WatchState(t, router); st["state"] == composeWatchProblem {
		t.Fatalf("a stop on purpose reads as a failure: %v", st)
	}
	if open := readOpenFile().Open; len(open) != 0 {
		t.Errorf("notices: %+v", open)
	}
}

func TestReview8DownEndsTheWatch(t *testing.T) {
	_, _, _, router := r3Fixture(t)
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/down", "", ""); code != 200 {
		t.Fatalf("down: %d %s", code, raw)
	}
	if st := r3WatchState(t, router); st["state"] != composeWatchNone {
		t.Errorf("after down: %v", st["state"])
	}
}

// An Up of one service that ends healthy says nothing about another.
func TestReview8OneHealthyServiceKeepsTheOthersNotice(t *testing.T) {
	_, _, h, router := r3Fixture(t)
	composeWatches.mu.Lock()
	composeWatches.m["media"] = review8Watch("media-db-1")
	composeWatches.mu.Unlock()
	api, _ := newDockerAPI()
	h.composeWatchStart(api, r3Project(), "web")
	r3Wait(t, "healthy", r3StateIs(t, router, composeWatchHealthy))
	composeWatches.mu.Lock()
	left := slices.Clone(composeWatches.m["media"].notices)
	composeWatches.mu.Unlock()
	if !slices.Equal(left, []string{"media-db-1"}) {
		t.Fatalf("notices left = %v", left)
	}
	h.composeWatchStart(api, r3Project(), "")
	r3Wait(t, "healthy", r3StateIs(t, router, composeWatchHealthy))
	composeWatches.mu.Lock()
	left = composeWatches.m["media"].notices
	composeWatches.mu.Unlock()
	if len(left) != 0 {
		t.Errorf("after an Up of the whole stack: %v", left)
	}
}

func TestReview8OutsideDirs(t *testing.T) {
	root := t.TempDir()
	write := func(name, text string) {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("media/compose.yml", `include:
  - ../shared/proxy.yml
services:
  web:
    image: x
    env_file: [./own.env, ../secrets/web.env, ../gone/no.env, "${DIR}/x.env"]
  api:
    extends:
      file: ../base/common.yml
      service: api
`)
	write("shared/proxy.yml", "services:\n  proxy:\n    image: x\n    env_file: ../deep/proxy.env\n")
	write("base/common.yml", "services:\n  api:\n    image: x\n")
	write("secrets/web.env", "A=1\n")
	write("deep/proxy.env", "A=1\n")
	write("media/own.env", "A=1\n")
	p := composeProject{Name: "media", WorkingDir: "/opt/media", ConfigFiles: []string{"/opt/media/compose.yml"}}
	got := composeOutsideDirs(p, []composeMapping{{Host: "/opt", Container: root}})
	slices.Sort(got)
	if want := []string{"/opt/base", "/opt/deep", "/opt/secrets", "/opt/shared"}; !slices.Equal(got, want) {
		t.Fatalf("dirs = %v, want %v", got, want)
	}
}

// Copies made while the clock ran ahead must not make the new one the oldest.
func TestReview8BackupSurvivesItsOwnPruning(t *testing.T) {
	_ = newTestHandlers(t)
	f := composeFile{HostPath: "/opt/media/compose.yml"}
	dir := composeBackupDir("", "media")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	for i := range composeBackupKeep {
		stamp := time.Now().UTC().Add(time.Duration(48+i) * time.Hour).Format("20060102T150405Z")
		if err := os.WriteFile(filepath.Join(dir, composeFileKey(f.HostPath)+"."+stamp), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	stamp, err := backupComposeFile("", "media", f, []byte("mine"))
	if err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, composeFileKey(f.HostPath)+"."+stamp)); err != nil || string(b) != "mine" {
		t.Fatalf("the copy just made is gone: %v", err)
	}
}

// ---- status page ----

func TestReview8DayCutByTheSampleLimit(t *testing.T) {
	day := dayStartMs(time.Now().UnixMilli()) - 3*24*3600*1000
	got := monitorDayStates([]HealthSample{{T: day + 80_000_000, Up: true}}, []HealthDay{{D: day, N: 200, U: 100}}, nil)[day]
	if got != statusDegraded {
		t.Fatalf("a day that was down for hours reads as %s", got)
	}
}

// ---- pages, templates, starter content ----

func review8Trash(t *testing.T, fs *FileStore, pageID int) TrashedPage {
	t.Helper()
	widgets, order := fs.GetPageBlocks(pageID)
	return TrashedPage{Page: Page{ID: pageID, Name: "Three"}, Categories: fs.GetCategoriesByPage(pageID), Widgets: widgets, BlockOrder: order}
}

func TestReview8RestoredPageTakesTheLiveCopy(t *testing.T) {
	fs := everywhereStore(t)
	id := putEverywhere(t, fs)
	trashed := review8Trash(t, fs, 3)
	if err := fs.DeletePage(3); err != nil {
		t.Fatal(err)
	}
	widget, _ := widgetOn(t, fs, 1, id)
	widget.Config = map[string]any{"text": "milk and bread"}
	if err := fs.SavePageBlocks(1, []Widget{widget}, nil); err != nil {
		t.Fatal(err)
	}
	if err := fs.RestorePage(trashed); err != nil {
		t.Fatal(err)
	}
	if got, ok := widgetOn(t, fs, 3, id); !ok || got.Config["text"] != "milk and bread" || !got.everywhereOn() {
		t.Fatalf("restored copy = %+v", got)
	}
}

func TestReview8RestoredPageKeepsAWidgetThatIsNoLongerEverywhere(t *testing.T) {
	fs := everywhereStore(t)
	id := putEverywhere(t, fs)
	trashed := review8Trash(t, fs, 3)
	if err := fs.DeletePage(3); err != nil {
		t.Fatal(err)
	}
	widget, _ := widgetOn(t, fs, 1, id)
	off := false
	widget.Everywhere = &off
	if err := fs.SavePageBlocks(1, []Widget{widget}, nil); err != nil {
		t.Fatal(err)
	}
	if err := fs.RestorePage(trashed); err != nil {
		t.Fatal(err)
	}
	widgets, order := fs.GetPageBlocks(3)
	if len(widgets) != 1 || widgets[0].everywhereOn() || widgets[0].ID == id || !slices.Contains(order, widgets[0].ID) {
		t.Fatalf("widgets = %+v, order = %v", widgets, order)
	}
}

func TestReview8TemplateKeepsEverywhereWidgets(t *testing.T) {
	h := newTestHandlers(t)
	for _, page := range []Page{{ID: 1, Name: "One"}, {ID: 2, Name: "Two"}} {
		if err := h.store.SavePage(page); err != nil {
			t.Fatal(err)
		}
	}
	fs := h.store.(*FileStore)
	id := putEverywhere(t, fs)
	target, ok := h.emptyTemplateTarget(2)
	if !ok {
		t.Fatal("a page with only an every-page widget is empty")
	}
	tpl := PageTemplate{Nextdash: pageTemplateKind, Version: pageTemplateVersion, Name: "T",
		Bookmarks: []templateBookmark{{Name: "A", URL: "https://a.example"}}}
	if err := h.fillPageWithTemplate(target, h.planPageTemplate(tpl, nil)); err != nil {
		t.Fatal(err)
	}
	if _, ok := widgetOn(t, fs, 2, id); !ok {
		t.Error("the filled page lost the widget")
	}
	pageID, err := h.writePageTemplate(h.planPageTemplate(tpl, nil))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := widgetOn(t, fs, pageID, id); !ok {
		t.Error("the new page lacks the widget")
	}
	if one, _ := widgetOn(t, fs, 1, id); len(one.EverywhereSkip) != 0 {
		t.Errorf("pages were skipped: %v", one.EverywhereSkip)
	}
}

func TestReview8ReplaceStarterLeavesNewsAndInbox(t *testing.T) {
	useDemoSeed(t)
	r := newDiscoveryRig(t)
	if err := r.h.store.ResetAllData(); err != nil {
		t.Fatal(err)
	}
	writeLegacySeed(t, r.h)
	news := len(r.h.store.GetBookmarksByPage(legacyNewsPageID))
	if news == 0 {
		t.Fatal("no news page in this seed")
	}
	r.seedApps(discoveredApp{Name: "sonarr", URL: "http://127.0.0.1:8989", Kind: "Media management"})
	if rec := r.call("POST", "/api/discovery/add", map[string]any{
		"pageId": 1, "replaceStarter": true, "apps": []map[string]string{{"name": "sonarr", "category": "Media management"}},
	}); rec.Code != 200 {
		t.Fatalf("add: %d %s", rec.Code, rec.Body.String())
	}
	if got := len(r.h.store.GetBookmarksByPage(legacyNewsPageID)); got != news {
		t.Fatalf("the news page has %d links, want %d", got, news)
	}
	// Undo puts back the starter links this install had, not today's.
	if rec := r.call("POST", "/api/discovery/undo-add", nil); rec.Code != 200 {
		t.Fatalf("undo: %d %s", rec.Code, rec.Body.String())
	}
	if got, want := len(r.h.store.GetBookmarksByPage(1)), len(legacyMainPage().Bookmarks); got != want {
		t.Fatalf("after Undo main has %d links, want the %d it had", got, want)
	}
}

func TestReview8TemplateScrubsTheFragment(t *testing.T) {
	for raw, want := range map[string]string{
		"https://a.example/#/board?apikey=abc&tab=2": "https://a.example/#/board?tab=2",
		"https://a.example/#/board?token=abc":        "https://a.example/#/board",
		"https://a.example/#access_token=abc&x=1":    "https://a.example/#x=1",
		"https://a.example/p#chapter-2":              "https://a.example/p#chapter-2",
	} {
		if got := scrubTemplateURL(raw); got != want {
			t.Errorf("%s -> %s, want %s", raw, got, want)
		}
	}
	if got := templatizeURL("http://NAS.lan:8080/x?a=1", map[string]string{"http://nas.lan:8080": "nas"}); got != "{{nas}}/x?a=1" {
		t.Errorf("templatized = %s", got)
	}
}

func TestReview8ExportRefusesWhatImportCannotRead(t *testing.T) {
	if templateTooLarge(PageTemplate{Bookmarks: make([]templateBookmark, templateMaxBookmarks), Variables: make([]TemplateVariable, 60)}) {
		t.Error("60 addresses on one page is a page nextDash can hold")
	}
	if !templateTooLarge(PageTemplate{Bookmarks: make([]templateBookmark, templateMaxBookmarks+1)}) {
		t.Error("more bookmarks than an import takes")
	}
}

// ---- themes ----

// A backdrop chosen for a Look, or an old Unraid drawing kept on purpose, is
// not taken back at every read.
func TestReview8ChosenLookBackdropSticks(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	var id string
	for theme, tc := range getDefaultBuiltInThemes() {
		if strings.HasPrefix(theme, "look-") && tc.Backdrop != "mesh" {
			id = theme
			break
		}
	}
	// A file from before is still brought up to date, once.
	old := ColorTheme{BuiltIn: getDefaultBuiltInThemes()}
	stale := old.BuiltIn[id]
	stale.Backdrop = "mesh"
	old.BuiltIn[id] = stale
	raw, _ := json.Marshal(old)
	if err := os.WriteFile(fs.colorsFile, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	fs.invalidateReadCache()
	colors := fs.GetColors()
	if colors.BuiltIn[id].Backdrop == "mesh" {
		t.Fatal("the old shared backdrop stayed")
	}
	chosen := colors.BuiltIn[id]
	chosen.Backdrop = "mesh"
	next := ColorTheme{Light: colors.Light, Dark: colors.Dark, Custom: colors.Custom, BuiltIn: map[string]ThemeColors{id: chosen}}
	unraid := getDefaultBuiltInThemes()["unraid-black-dark"]
	unraid.Depth, unraid.RadiusScale, unraid.AccentPrimary = "flat", 0.15, "#123456"
	next.BuiltIn["unraid-black-dark"] = unraid
	if err := fs.SaveColors(next); err != nil {
		t.Fatal(err)
	}
	fs.invalidateReadCache()
	got := fs.GetColors().BuiltIn
	if got[id].Backdrop != "mesh" || got["unraid-black-dark"].AccentPrimary != "#123456" {
		t.Errorf("the choice was undone: %q, %q", got[id].Backdrop, got["unraid-black-dark"].AccentPrimary)
	}
}

// ---- sources ----

type review8Limited struct{ refuse int }

func (l *review8Limited) RoundTrip(r *http.Request) (*http.Response, error) {
	if l.refuse > 0 {
		l.refuse--
		return nil, errOutboundRateLimited
	}
	return http.DefaultTransport.RoundTrip(r)
}

func TestReview8SourceWaitsForTheLimit(t *testing.T) {
	old := sourceLimitPoll
	sourceLimitPoll = time.Millisecond
	t.Cleanup(func() { sourceLimitPoll = old })
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("{}")) }))
	defer server.Close()
	if _, err := raindropGet(context.Background(), &http.Client{Transport: &review8Limited{refuse: 3}}, server.URL, "tok"); err != nil {
		t.Fatalf("raindrop: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := raindropGet(ctx, &http.Client{Transport: &review8Limited{refuse: 1 << 30}}, server.URL, "tok"); err == nil {
		t.Fatal("a limit that never frees up ends with the run")
	}
}

// More bookmarks than one round reads: the next round goes on below them, and
// the one after that starts at the top again.
func TestReview8MastodonGoesOnWhereItStopped(t *testing.T) {
	h := newTestHandlers(t)
	const pages = mastodonMaxPages + 5
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.URL.Query().Get("max_id"))
		id := strconv.Itoa(pages - page)
		if page+1 < pages {
			w.Header().Set("Link", fmt.Sprintf(`<%s/api/v1/bookmarks?limit=40&max_id=%d>; rel="next"`, server.URL, page+1))
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{"id": id, "url": "https://m.example/@a/" + id, "account": map[string]any{"acct": "a"}}})
	}))
	defer server.Close()
	source := SourceState{Kind: "mastodon", Token: "tok"}
	first, err := h.fetchMastodonAt(context.Background(), server.URL, source)
	if err != nil || !first.Truncated {
		t.Fatalf("first: %v %+v", err, first.Truncated)
	}
	source.Cursor = first.cursor(source)
	second, err := h.fetchMastodonAt(context.Background(), server.URL, source)
	if err != nil {
		t.Fatal(err)
	}
	if second.Truncated || len(second.Bookmarks) != 5 || second.Bookmarks[4].URL != "https://m.example/@a/1" {
		t.Fatalf("second: truncated=%v, %d rows", second.Truncated, len(second.Bookmarks))
	}
	source.Cursor = second.cursor(source)
	if source.Cursor != strconv.Itoa(pages) {
		t.Fatalf("cursor after the walk = %q", source.Cursor)
	}
	third, err := h.fetchMastodonAt(context.Background(), server.URL, source)
	if err != nil || len(third.Bookmarks) != 0 {
		t.Fatalf("third: %v, %d rows", err, len(third.Bookmarks))
	}
}

// ---- widgets ----

func TestReview8ImmichSetupSaysAListWasNotRead(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	fake := newFakeImmich(t)
	fake.broken["/api/people"] = true
	body := fmt.Sprintf(`{"server":%q,"draftCredential":{"headers":{"X-Api-Key":%q}}}`, fake.URL, immichTestKey)
	rec := httptest.NewRecorder()
	h.immichSetupHandler(rec, httptest.NewRequest(http.MethodPost, "/api/widgets/immich/setup", strings.NewReader(body)))
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["error"] != nil {
		t.Fatalf("setup: %s", rec.Body.String())
	}
	if people, there := got["people"]; !there || people != nil {
		t.Errorf("people = %v, want null", people)
	}
	if _, ok := got["albums"].([]any); !ok {
		t.Errorf("albums = %v, want a list", got["albums"])
	}
}

func TestReview8PlexCutsPerLibrary(t *testing.T) {
	h := newTestHandlers(t)
	fake := newFakePlex(t)
	fake.recent["1"], fake.recent["2"] = plexTestFilms, plexTestShows
	result, _, err := h.fetchPlexLatest(context.Background(), plexTestSpec(t, h, fake, map[string]any{"rows": 1}), testImageURL)
	if err != nil {
		t.Fatal(err)
	}
	libraries := map[string]int{}
	for _, item := range result.Items {
		libraries[item.Library]++
	}
	if libraries["Films"] != 1 || libraries["Series"] != 1 {
		t.Errorf("items per library = %v", libraries)
	}
}
