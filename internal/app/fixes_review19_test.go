package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

/* Fixes from the nineteenth code review. */

func review19Do(handler http.HandlerFunc, method, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/x", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler(rec, req)
	return rec
}

func TestReview19FailedAutoRollbackIsNotCalledDone(t *testing.T) {
	f, h, api, _ := autoUpdateTestSetup(t)
	trail := filepath.Join(t.TempDir(), "activity.log")
	resetActivityLogForTest(activityLogConfig{enabled: map[string]bool{activityCategoryMutate: true}, persist: true, filePath: trail})
	defer clearActivityLogTestOverride()
	h.runDockerAutoUpdates(time.Date(2026, 9, 30, 3, 10, 0, 0, time.Local))
	c, _ := h.resolveDockerID(context.Background(), api, "sonarr")
	f.containers[c.ID].State = "exited"
	f.failCreate = true
	h.watchAutoUpdate(api, "sonarr")
	raw, _ := os.ReadFile(trail)
	at := strings.Index(string(raw), "docker.auto-rollback")
	if at < 0 || strings.Contains(string(raw[at:]), `"ok":true`) || strings.Contains(string(raw[at:]), "ok=true") {
		t.Fatalf("activity: %s", raw)
	}
}

func TestReview19RollbackSkipsTheDigestOnOffer(t *testing.T) {
	f, h := rollbackFixture(t)
	router := newDockerTestRouter(h)
	seedDockerUpdates(t, dockerUpdateStore{CheckedAt: 1, Images: map[string]*dockerImageUpdate{"img:latest": {Status: "available", RemoteDigest: "sha256:bbb"}}})
	f.images["img:latest@new"] = fakeImage{ID: "sha256:new", RepoDigests: []string{"img@sha256:aaa", "img@sha256:bbb"}}
	dockerPost(router, "/api/docker/containers/sonarr/update")
	if rec := dockerPost(router, "/api/docker/containers/sonarr/rollback"); rec.Code != http.StatusOK {
		t.Fatalf("rollback: %d %s", rec.Code, rec.Body)
	}
	store := readDockerUpdateStore()
	if store.Skipped["img:latest"] != "sha256:bbb" {
		t.Fatalf("skipped %v", store.Skipped)
	}
}

func TestReview19UpgradedDockerIsAskedItsVersionAgain(t *testing.T) {
	f, _, _, _ := recreateFixture(t)
	api, _ := newDockerAPI()
	forgetDockerEndpoint(api.endpoint)
	dockerAPIVersions.Store(api.endpoint.key(), "v1.41")
	f.minAPI = "1.44"
	_, _ = api.listContainers(context.Background())
	if _, err := api.listContainers(context.Background()); err != nil {
		t.Fatalf("second read after the upgrade: %v", err)
	}
}

func TestReview19UnreadableStackIsNotOwned(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads everything")
	}
	_, _, _, api := recreateFixture(t)
	root := t.TempDir()
	stack := filepath.Join(root, "media")
	guardWrite(t, filepath.Join(stack, "compose.yml"), "services: {}\n")
	if err := os.Chmod(stack, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(stack, 0o755) })
	t.Setenv("NEXTDASH_COMPOSE_MAP", "/srv/stacks:"+root)
	var c dockerContainerSummary
	c.ID, c.Names, c.State = "abc", []string{"/x"}, "running"
	c.Labels = map[string]string{composeLabelProject: "media",
		"com.docker.compose.project.config_files": "/srv/stacks/media/compose.yml",
		"com.docker.compose.project.working_dir":  "/srv/stacks/media", "com.docker.compose.service": "x"}
	for _, row := range composeSetupCheck(context.Background(), api, []dockerContainerSummary{c}).Checks {
		if row.ID == "owner" && row.OK {
			t.Fatalf("owner row is OK: %+v", row)
		}
	}
}

func TestReview19LongMountPathIsKept(t *testing.T) {
	path := "/run/media/someone/" + strings.Repeat("a", 60) + "/films"
	got := sanitizeWidgetConfig(WidgetTypeDisks, map[string]any{"mounts": []any{path}, "labels": []any{path + "=Films"}})
	if m, _ := got["mounts"].([]string); !slices.Equal(m, []string{path}) {
		t.Errorf("mounts = %v", got["mounts"])
	}
	if l, _ := got["labels"].([]string); !slices.Equal(l, []string{path + "=Films"}) {
		t.Errorf("labels = %v", got["labels"])
	}
}

func TestReview19DockerChoicesPastAHundredStay(t *testing.T) {
	s := Settings{DockerWebUIs: map[string]string{}}
	for i := range 150 {
		s.DiscoveryIgnored = append(s.DiscoveryIgnored, fmt.Sprintf("app%d", i))
		s.DockerWebUIs[fmt.Sprintf("c%d", i)] = "http://h/"
	}
	normalizeDockerSettings(&s)
	if len(s.DiscoveryIgnored) != 150 || len(s.DockerWebUIs) != 150 {
		t.Fatalf("ignored %d, web addresses %d", len(s.DiscoveryIgnored), len(s.DockerWebUIs))
	}
}

func TestReview19EveryEditReachesTheWebhook(t *testing.T) {
	h, first, work := importTestInstall(t)
	defer webhookAllowLocalForTest(true)()
	webhookOutboundLimiter.reset()
	sink := newWebhookSink(t)
	if _, _, err := saveWebhookEndpoint("a", WebhookEndpoint{URL: sink.srv.URL, Enabled: true}); err != nil {
		t.Fatal(err)
	}
	// What the trail shows of an address is not what a receiver gets.
	resetActivityLogForTest(activityLogConfig{enabled: map[string]bool{}, urls: "off"})
	defer clearActivityLogTestOverride()
	seen := 0
	step := func(label, want string, rec *httptest.ResponseRecorder) map[string]any {
		t.Helper()
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", label, rec.Code, rec.Body)
		}
		types, data := sink.settle()
		if got := types[seen:]; len(got) != 1 || got[0] != want {
			t.Fatalf("%s: events %v, want one %s", label, got, want)
		}
		seen = len(types)
		raw, _ := json.Marshal(data[seen-1])
		out := map[string]any{}
		_ = json.Unmarshal(raw, &out)
		return out
	}
	u := "https://gh.example/me/repo?x=1"
	add := step("add", "bookmark.added", review19Do(h.AddBookmark, "POST", fmt.Sprintf(`{"page":%d,"bookmark":{"name":"R","url":%q}}`, first, u)))
	if add["url"] != u {
		t.Errorf("url sent: %v", add["url"])
	}
	step("patch", "bookmark.updated", review19Do(h.PatchBookmarks, "PATCH", fmt.Sprintf(`{"page":%d,"updates":[{"url":%q,"addTags":["r19tag"]}]}`, first, u)))
	step("tag rename", "bookmark.updated", review19Do(h.RewriteTag, "POST", `{"from":"r19tag","to":"r19new"}`))
	moved := step("move", "bookmark.updated", review19Do(h.MoveBookmarks, "POST", fmt.Sprintf(`{"toPage":%d,"items":[{"pageId":%d,"url":%q}]}`, work, first, u)))
	if moved["pageId"] != float64(work) {
		t.Errorf("moved to page %v", moved["pageId"])
	}
	gone := step("delete", "bookmark.deleted", review19Do(h.DeleteBookmark, "DELETE", fmt.Sprintf(`{"page":%d,"bookmark":{"name":"R","url":%q}}`, work, u)))
	if gone["pageId"] != float64(work) {
		t.Errorf("deleted from page %v", gone["pageId"])
	}
	review19Do(h.AddTrashItems, "POST", fmt.Sprintf(`{"source":"x","items":[{"pageId":%d,"index":0,"bookmark":{"name":"R","url":%q}}]}`, work, u))
	step("restore", "bookmark.added", review19Do(h.RestoreTrashItem, "POST", fmt.Sprintf(`{"id":%q}`, h.store.GetTrashItems()[0].ID)))

	// One edit on many rows is one event.
	var rows []Bookmark
	for i := range 30 {
		rows = append(rows, Bookmark{Name: fmt.Sprint(i), URL: fmt.Sprintf("https://n%d.example/", i), Tags: []string{"many"}})
	}
	if _, err := h.store.MutateBookmarksOnPageRevs(first, func([]Bookmark) ([]Bookmark, error) { return rows, nil }); err != nil {
		t.Fatal(err)
	}
	if many := step("tag on 30", "bookmark.updated", review19Do(h.RewriteTag, "POST", `{"from":"many","to":"lots"}`)); many["count"] != float64(30) {
		t.Errorf("count = %v", many["count"])
	}
}

func TestReview19ToolRefusesArgumentsItCannotRead(t *testing.T) {
	h, first, _ := importTestInstall(t)
	review19Do(h.AddBookmark, "POST", fmt.Sprintf(`{"page":%d,"bookmark":{"name":"n","url":"https://m.example/","tags":["media"]}}`, first))
	r := httptest.NewRequest("POST", "/mcp", nil)
	refused := map[string]map[string]any{
		"tag as a list":    h.mcpSearchBookmarks(json.RawMessage(`{"tag":["media"]}`)),
		"unknown period":   h.mcpSearchBookmarks(json.RawMessage(`{"query":"added:yesterday"}`)),
		"score as text":    h.mcpHealthIssues(r, json.RawMessage(`{"max_score":"100"}`)),
		"unknown page":     h.mcpQueryBookmarks(r, json.RawMessage(`{"page":"Wrok"}`)),
		"unknown argument": h.mcpQueryBookmarks(r, json.RawMessage(`{"tags":"media"}`)),
	}
	for label, answer := range refused {
		if answer["error"] == nil {
			t.Errorf("%s was not refused: %v", label, answer)
		}
	}
	for _, args := range []string{``, `null`, `{}`, `{"tag":"media"}`, `{"query":"added:<30d"}`} {
		if answer := h.mcpSearchBookmarks(json.RawMessage(args)); answer["error"] != nil || answer["total"] == 0 {
			t.Errorf("search %q: %v", args, answer["error"])
		}
	}
	for _, args := range []string{`{"page":"work"}`, fmt.Sprintf(`{"page":%d}`, first)} {
		if answer := h.mcpQueryBookmarks(r, json.RawMessage(args)); answer["error"] != nil {
			t.Errorf("query %q: %v", args, answer["error"])
		}
	}
}

func TestReview19RecoveryIsLogged(t *testing.T) {
	c := newStatusDedupeCache(time.Hour)
	var got []bool
	for _, status := range []string{"online", "online", "offline", "online"} {
		got = append(got, c.shouldLog("https://a.example/", status, false))
	}
	if !slices.Equal(got, []bool{true, false, true, true}) {
		t.Fatalf("logged %v", got)
	}
}

func TestReview19LogSurvivesARotation(t *testing.T) {
	newTestHandlers(t)
	old := serverLog
	defer func() { serverLog = old }()
	stamp := time.Now().Format("2006/01/02 15:04:05")
	guardWrite(t, ServerLogPath()+".1", stamp+" INFO server first\n"+stamp+" INFO server second\n")
	guardWrite(t, ServerLogPath(), stamp+" INFO server third\n")
	serverLog = &serverLogSink{}
	InitServerLog()
	ConfigureServerLog(true, "count", 0, 1000)
	if held, _, _, _ := serverLog.Stats(); held != 3 {
		t.Fatalf("held %d lines after the restart, want 3", held)
	}
}

func TestReview19RunningOutageIsInAShortPeriod(t *testing.T) {
	now := time.Now()
	ago := func(h int) int64 { return now.Add(-time.Duration(h) * time.Hour).UnixMilli() }
	events := []TimelineEvent{
		{ID: "a", At: ago(30), Outage: true, Ongoing: true, Source: timelineSourceHealth},
		{ID: "b", At: ago(30), End: ago(2), Outage: true, Source: timelineSourceHealth},
		{ID: "c", At: ago(40), End: ago(30), Outage: true, Source: timelineSourceHealth},
		{ID: "d", At: ago(30), Source: timelineSourceHealth},
	}
	out := buildTimeline(timelineInputs{Events: events}, timelineParams{Days: 1, Limit: 300}, now)
	var ids []string
	for _, e := range out.Events {
		ids = append(ids, e.ID)
	}
	slices.Sort(ids)
	if !slices.Equal(ids, []string{"a", "b"}) {
		t.Fatalf("events %v", ids)
	}
}

func TestReview19HostWithOtherLettersIsPunycode(t *testing.T) {
	for in, want := range map[string]string{
		"https://münchen.example/": "xn--mnchen-3ya.example",
		"https://BÜCHER.example/":  "xn--bcher-kva.example",
		"https://例え.テスト/":          "xn--r8jz45g.xn--zckzah",
		"https://правда.example/":  "xn--80aafi6cg.example",
		"https://plain.example/":   "plain.example",
	} {
		target, err := netCheckTarget(Bookmark{URL: in}, NetCheck{Type: netTypeTCP}, Settings{})
		if err != nil {
			t.Errorf("%s: %v", in, err)
		} else if target.Host != want {
			t.Errorf("%s: %s, want %s", in, target.Host, want)
		}
	}
}

func TestReview19FeedLinksInAPage(t *testing.T) {
	got := extractFeedsFromHTML(`<link rel="alternate" type="application/atom+xml" title="News > Local" href="/index.php?a=1&amp;feed=atom">` +
		`<link rel="alternate" type="application/rss+xml" title="It's all" href="/rss.xml">`)
	if len(got) != 2 || got[0].URL != "/index.php?a=1&feed=atom" || got[0].Title != "News > Local" || got[1].URL != "/rss.xml" {
		t.Fatalf("%+v", got)
	}
}

func TestReview19FeedTitles(t *testing.T) {
	atom := func(attr, title string) string {
		return `<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title><entry><id>1</id><title` + attr + `>` + title + `</title><link href="https://e.example/a"/></entry></feed>`
	}
	for body, want := range map[string]string{
		`<rss version="2.0"><channel><title>t</title><item><title><![CDATA[Q&amp;A]]></title><link>https://e.example/a</link></item></channel></rss>`: "Q&A",
		atom(` type="html"`, `Don&amp;#8217;t &lt;em&gt;panic&lt;/em&gt;`):                                                                            "Don’t panic",
		atom(``, `Use &amp;lt;b&amp;gt;`): "Use &lt;b&gt;",
	} {
		_, items, err := parseFeedItems([]byte(body), "https://e.example/")
		if err != nil || len(items) != 1 || items[0].Title != want {
			t.Errorf("%+v %v, want %q", items, err, want)
		}
	}
}

func TestReview19EmptyFeedCanBeWatched(t *testing.T) {
	body := `<rss version="2.0"><channel><title>New blog</title></channel></rss>`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, body) }))
	defer srv.Close()
	h := newDiscoveryHandlers(t, nil)
	watch, err := h.baselineWatch(context.Background(), FeedWatch{FeedURL: srv.URL, IntervalMinutes: 60})
	if err != nil || watch.Title != "New blog" {
		t.Fatalf("%+v %v", watch, err)
	}
	body = `<html><head><title>no feed</title></head></html>`
	if _, err := h.baselineWatch(context.Background(), FeedWatch{FeedURL: srv.URL, IntervalMinutes: 60}); err == nil {
		t.Fatal("a web page was taken for a feed")
	}
}

func TestReview19JSONFeeds(t *testing.T) {
	_, items, err := parseFeedItems([]byte(`{"version":"https://jsonfeed.org/version/1","title":"j","items":[{"id":42,"url":"https://e.example/a","title":"x"}]}`), "https://e.example/")
	if err != nil || len(items) != 1 || items[0].ID != "42" {
		t.Fatalf("number id: %+v %v", items, err)
	}
	var sb strings.Builder
	sb.WriteString(`{"version":"https://jsonfeed.org/version/1.1","title":"big","items":[`)
	for i := 0; sb.Len() < feedMaxBytes+5000; i++ {
		if i > 0 {
			sb.WriteString(",")
		}
		fmt.Fprintf(&sb, `{"id":"%d","url":"https://e.example/%d","title":"x","content_html":"%s"}`, i, i, strings.Repeat("y", 9000))
	}
	title, items, err := parseFeedItems([]byte(sb.String()[:feedMaxBytes]), "https://e.example/")
	if err != nil || title != "big" || len(items) < 100 {
		t.Fatalf("cut body: %q, %d items, %v", title, len(items), err)
	}
	if _, _, err := parseFeedItems([]byte(sb.String()[:5000]), "https://e.example/"); err == nil {
		t.Fatal("a broken answer was read as a feed")
	}
}

func TestReview19FeedTimes(t *testing.T) {
	want := time.Date(2024, 7, 2, 10, 0, 0, 0, time.UTC)
	for raw, at := range map[string]time.Time{
		"Tue, 02 Jul 2024 12:00:00 CEST": want,
		"Tue, 02 Jul 2024 11:00:00 BST":  want,
		"Tue, 02 Jul 2024 10:00:00 Z":    want,
		"2024-07-02T10:00:00":            want,
		"2024-07-02T11:00+01:00":         want,
	} {
		if got := parseFeedTime(raw); got != at.UnixMilli() {
			t.Errorf("%s: %s", raw, time.UnixMilli(got).UTC())
		}
	}
}

func TestReview19OneSilentNameDoesNotStopTheRest(t *testing.T) {
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.TagLookupOnline = true
	h.store.SaveSettings(s)
	resolve, endpoint, client := tagLookupResolve, tagLookupEndpoint, tagLookupClient
	defer func() { tagLookupResolve, tagLookupEndpoint, tagLookupClient = resolve, endpoint, client }()
	asked := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked++
		fmt.Fprint(w, `{"results":{"bindings":[]}}`)
	}))
	defer srv.Close()
	tagLookupEndpoint, tagLookupClient = srv.URL, func() *http.Client { return srv.Client() }
	tagLookupResolve = func(ctx context.Context, host string) ([]net.IPAddr, error) {
		if strings.HasPrefix(host, "dead") {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(400 * time.Millisecond):
				return nil, fmt.Errorf("SERVFAIL")
			}
		}
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, ctx.Err()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	rec := httptest.NewRecorder()
	h.TagLookup(rec, httptest.NewRequest("POST", "/api/tags/lookup",
		strings.NewReader(`{"hosts":["dead1-zz.nl","dead2-zz.nl","dead3-zz.nl","dead4-zz.nl","alive-zz.nl"]}`)).WithContext(ctx))
	var out struct {
		Pending    int      `json:"pending"`
		Skipped    []string `json:"skipped"`
		Unresolved []string `json:"unresolved"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if asked != 1 || out.Pending != 0 || len(out.Skipped) != 0 || len(out.Unresolved) != 4 {
		t.Fatalf("asked %d, answer %s", asked, rec.Body)
	}
}

func TestReview19DNSBaselineGoesWithTheOldHost(t *testing.T) {
	checks := []NetCheck{
		{ID: "a", Type: netTypeDNS, WatchDrift: true, Baseline: "old", DriftSet: "x", DriftAt: 1},
		{ID: "b", Type: netTypeDNS, WatchDrift: true, Baseline: "own", Host: "fixed.example"},
	}
	stored := []Bookmark{{Name: "S", URL: "https://old.example/", Checks: checks}}
	next := []Bookmark{{Name: "S", URL: "https://new.example/"}}
	carryServerOwnedBookmarkFields(next, stored)
	if got := next[0].Checks; got[0].Baseline != "" || got[0].DriftSet != "" || got[1].Baseline != "own" {
		t.Fatalf("carried %+v", got)
	}
	if checks[0].Baseline != "old" {
		t.Fatal("the stored list was written to")
	}
	same := []Bookmark{{Name: "S", URL: "https://old.example/other"}}
	carryServerOwnedBookmarkFields(same, stored)
	if same[0].Checks[0].Baseline != "old" {
		t.Fatal("a new path on the same host lost the baseline")
	}
	raw := "https://new.example/"
	b := stored[0]
	applyBookmarkPatch(&b, bookmarkPatch{SetURL: &raw})
	if b.Checks[0].Baseline != "" {
		t.Fatal("PATCH kept the baseline of the old host")
	}
}

func TestReview19HomeAddressesAreNotSentToTheArchive(t *testing.T) {
	h := newTestHandlers(t)
	resetSPNRecent(t)
	withArchiveKeys(t, h, true)
	asked := make(chan string, 10)
	withSPN(t, func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		asked <- r.Form.Get("url")
		fmt.Fprint(w, `{"job_id":"j"}`)
	})
	resolve := tagLookupResolve
	defer func() { tagLookupResolve = resolve }()
	tagLookupResolve = func(_ context.Context, host string) ([]net.IPAddr, error) {
		if host == "home.r19.nl" {
			return []net.IPAddr{{IP: net.ParseIP("192.168.1.4")}}, nil
		}
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	}
	for _, u := range []string{"http://nas:8080/", "http://192.168.1.4/", "https://nas.ts.net/", "https://home.r19.nl/", "https://public.r19.nl/"} {
		h.archiveNewBookmark(u)
	}
	backgroundTasks.wait(5 * time.Second)
	close(asked)
	var got []string
	for u := range asked {
		got = append(got, u)
	}
	if !slices.Equal(got, []string{"https://public.r19.nl/"}) {
		t.Fatalf("sent to the archive: %q", got)
	}
}
