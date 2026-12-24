package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

/* Fixes from the twenty-first code review. */

// ---- compose ----

func TestReview21UpAsksWhichHomeFolder(t *testing.T) {
	f, file, _, router := r3Fixture(t)
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	writeTestFile(t, file, "services:\n  web:\n    image: nginx:1.0\n    volumes: [\"~/conf:/conf\"]\n")
	code, out, raw := r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	if code != 409 || out["reason"] != "compose-home-unknown" {
		t.Fatalf("an unknown home folder: %d %s", code, raw)
	}
	t.Setenv("NEXTDASH_COMPOSE_HOME", "/home/sam")
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/up", "", ""); code != 200 {
		t.Fatalf("%d %s", code, raw)
	}
	f.mu.Lock()
	env := anyStrings(f.lastCreate["Env"])
	f.mu.Unlock()
	if !slices.Contains(env, "HOME=/home/sam") {
		t.Errorf("the helper runs with %v", env)
	}
}

func TestReview21OneOffContainerIsNoProblem(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	f.mu.Lock()
	web := f.containers[r3WebID]
	labels := map[string]string{"com.docker.compose.oneoff": "True"}
	for k, v := range web.Labels {
		labels[k] = v
	}
	id := strings.Repeat("b", 64)
	f.containers[id] = &fakeContainer{ID: id, Name: "media-web-run-1f2e", Image: web.Image, State: "exited", Status: "Exited (1) 3 weeks ago",
		Created: time.Now().Add(-500 * time.Hour).Unix(), Labels: labels, ExitCode: 1}
	f.mu.Unlock()
	if code, _, raw := r3Do(t, router, "POST", "/api/docker/compose/media/up", "", ""); code != 200 {
		t.Fatal(code, raw)
	}
	var state any
	r3Wait(t, "the end of the watch", func() bool {
		state = r3WatchState(t, router)["state"]
		return state == composeWatchProblem || state == composeWatchHealthy
	})
	if state != composeWatchHealthy {
		t.Errorf("an old one-off run made the stack %v", state)
	}
}

func review21Stack(t *testing.T, env, compose string) composeProject {
	t.Helper()
	root := t.TempDir()
	t.Setenv("NEXTDASH_COMPOSE_MAP", "/opt:"+root)
	writeTestFile(t, filepath.Join(root, "s", ".env"), env)
	writeTestFile(t, filepath.Join(root, "s", "compose.yml"), compose)
	return composeProject{Name: "s", WorkingDir: "/opt/s", ConfigFiles: []string{"/opt/s/compose.yml"}}
}

func TestReview21ProfilesOfAStack(t *testing.T) {
	p := review21Stack(t, "COMPOSE_PROFILES=a,b\n", `x-media: &media
  profiles: [media]
services:
  a: {image: x, profiles: [a]}
  b: {image: x, profiles: [b]}
  m: {image: x, profiles: [a, debug]}
  z:
    <<: *media
    image: x
`)
	with := func(services ...string) []string {
		q := p
		for _, s := range services {
			q.Members = append(q.Members, dockerContainerSummary{Labels: map[string]string{composeLabelService: s}})
		}
		got := composeProfilesOf(q)
		slices.Sort(got)
		return got
	}
	if got := with("a", "m"); !reflect.DeepEqual(got, []string{"a", "b"}) {
		t.Errorf("a and m running: %v", got)
	}
	if got := with("z"); !slices.Contains(got, "media") {
		t.Errorf("a profile from an anchor: %v", got)
	}
}

func TestReview21SecretsInComposeStayMasked(t *testing.T) {
	out, _, _ := redactComposeYAML([]byte(`services:
  watchtower:
    image: x
    environment:
      WATCHTOWER_NOTIFICATION_URL: discord://TOKEN1@123456
      HOOK_URL: https://h.example/hook?token=TOKEN2
configs:
  app:
    content: |
      db:
        password: TOKEN3
`))
	for _, secret := range []string{"TOKEN1", "TOKEN2", "TOKEN3"} {
		if strings.Contains(string(out), secret) {
			t.Errorf("%s is shown:\n%s", secret, out)
		}
	}
}

func TestReview21EnvFileEdges(t *testing.T) {
	if v, _ := envValueAt([]byte("P=\"a\\\"b\"\n"), "P"); v != `a"b` {
		t.Errorf("an escaped quote: %q", v)
	}
	p := review21Stack(t, "\xef\xbb\xbfTAG=1\n", "services:\n  a:\n    image: x:${TAG}\n")
	if raw := r3JSON(composeVarCheck(p, nil)); strings.Contains(raw, `"unset":["TAG"]`) || strings.Contains(raw, `"missing":["TAG"]`) {
		t.Errorf("the first line after a BOM: %s", raw)
	}
}

func TestReview21NotUTF8IsLeftAlone(t *testing.T) {
	envPath, router := r3EnvFixture(t)
	orig := "# caf\xe9\nPW=p\xe9ss\nA=1\n"
	if err := os.WriteFile(envPath, []byte(orig), 0o644); err != nil {
		t.Fatal(err)
	}
	body := r3JSON(map[string]any{"content": "A=2\n", "sha256": composeSha([]byte(orig))})
	code, _, raw := r3Do(t, router, "PUT", "/api/docker/compose/media/files?file=env", body, "")
	if got := mustRead(t, envPath); code == 200 || got != orig {
		t.Errorf("%d %s: %q", code, raw, got)
	}
}

// ---- feeds, usage, widgets ----

func review21Feed(t *testing.T) (*Handlers, string) {
	t.Helper()
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.FeedStatsEnabled, s.FeedStatsKeepDays = true, 90
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	_ = h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "A", URL: "https://a.example"}})
	key := canonicalBookmarkURLKey("https://a.example")
	if err := writeFeedWatchFile(FeedWatchFile{Watches: []FeedWatch{{BookmarkKey: key, FeedURL: "https://a.example/f"}}}); err != nil {
		t.Fatal(err)
	}
	return h, key
}

func review21Rows(t *testing.T, h *Handlers) []feedStatsRow {
	t.Helper()
	w := httptest.NewRecorder()
	h.GetFeedStats(w, httptest.NewRequest("GET", "/api/feeds/stats?days=90", nil))
	var a struct {
		Feeds []feedStatsRow `json:"feeds"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &a); err != nil {
		t.Fatal(err, w.Body.String())
	}
	return a.Feeds
}

func TestReview21EditedAddressTakesItsFeedAlong(t *testing.T) {
	h, key := review21Feed(t)
	today := feedStatsNow().Format(feedStatsDayLayout)
	_ = writeFeedStatsFile(FeedStatsFile{Since: 1, Feeds: map[string]*FeedStatsFeed{
		feedStatsID(key, "https://a.example/f"): {Days: map[string]*FeedStatsDay{today: {Published: 12, Read: 9}}}}})
	// As the panel in Config sends it.
	w := httptest.NewRecorder()
	h.PatchBookmarks(w, httptest.NewRequest("PATCH", "/api/bookmarks",
		strings.NewReader(`{"page":1,"updates":[{"url":"https://a.example","fields":{"url":"https://a.example/blog"}}]}`)))
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	rows := review21Rows(t, h)
	if len(rows) != 1 || rows[0].BookmarkKey != canonicalBookmarkURLKey("https://a.example/blog") || rows[0].Published != 12 {
		t.Errorf("after the edit: %+v", rows)
	}
}

func TestReview21ALateReadKeepsTheShareRead(t *testing.T) {
	h, key := review21Feed(t)
	id := feedStatsID(key, "https://a.example/f")
	week := feedStatsWeekOf(feedStatsNow().AddDate(0, 0, -45).Format(feedStatsDayLayout))
	_ = writeFeedStatsFile(FeedStatsFile{Since: 1, Feeds: map[string]*FeedStatsFeed{id: {Weeks: map[string]*FeedStatsWeek{week: {Published: 50, Read: 40}}}}})
	before := review21Rows(t, h)
	h.recordFeedStats(func(f *FeedStatsFile, now time.Time) { addFeedReads(f, now, map[string][]string{id: {week}}) })
	after := review21Rows(t, h)
	if len(before) != 1 || len(after) != 1 || after[0].ReadPct < before[0].ReadPct {
		t.Errorf("read share went from %+v to %+v", before, after)
	}
}

func TestReview21UndoneAddressTakesItsLinksBack(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SavePage(Page{ID: 2, Name: "Two"}); err != nil {
		t.Fatal(err)
	}
	_ = h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "A", URL: "https://a.example"}})
	_ = h.store.SaveBookmarksByPage(2, []Bookmark{{Name: "B", URL: "https://b.example"}})
	a, b := canonicalBookmarkURLKey("https://a.example"), canonicalBookmarkURLKey("https://b.example")
	_ = writeFeedWatchFile(FeedWatchFile{Watches: []FeedWatch{{BookmarkKey: a, FeedURL: "https://f.example/f"}, {BookmarkKey: b, FeedURL: "https://f.example/f"}}})
	for _, edit := range [][2]string{{"https://a.example", "https://b.example"}, {"https://b.example", "https://a.example"}} {
		w := httptest.NewRecorder()
		h.PatchBookmarks(w, httptest.NewRequest("PATCH", "/api/bookmarks",
			strings.NewReader(fmt.Sprintf(`{"page":1,"updates":[{"url":%q,"setUrl":%q}]}`, edit[0], edit[1]))))
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
	}
	file, _ := readFeedWatchFileForWrite()
	var keys []string
	for _, w := range file.Watches {
		keys = append(keys, w.BookmarkKey)
	}
	if slices.Sort(keys); !reflect.DeepEqual(keys, []string{a, b}) {
		t.Errorf("watched after the undo: %v", keys)
	}
}

func TestReview21ResetForgetsContainerUsage(t *testing.T) {
	h := newTestHandlers(t)
	hist, now := newDockerStatsHistory(), time.Now()
	list := []dockerContainerSummary{{ID: "a", State: "running"}}
	hist.recordPoint("a", now, dockerStatsPoint{T: now.UnixMilli(), Mem: 100})
	recordDockerUsageDay(hist, list, now)
	recordDockerUsageDay(hist, list, now.Add(30*time.Second))
	h.resetLeftoverState()
	if rows := dockerUsageDayRows(now, 30); len(rows) != 0 || len(dockerUsagePending) != 0 {
		t.Errorf("after a reset: %v, %d still to write", rows, len(dockerUsagePending))
	}
}

func TestReview21StackFollowsARenamedMember(t *testing.T) {
	widgets := []Widget{
		{ID: "w_1", Type: WidgetTypeNotes, Everywhere: ptrTrue()},
		{ID: "w_s", Type: WidgetTypeStack, Config: map[string]any{"members": []any{"w_1", "w_2"}}},
	}
	renameStackMember(widgets, "w_1", "w_9")
	if got := fmt.Sprint(widgets[1].Config["members"]); got != "[w_9 w_2]" {
		t.Errorf("members %s", got)
	}
}

// ---- health, tests, assistant ----

func TestReview21LeavingThePageIsNoOutage(t *testing.T) {
	started := make(chan struct{}, 4)
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		time.Sleep(300 * time.Millisecond)
	}))
	defer site.Close()
	h, dir := checkURLTestHandlers(t, `{"allowLocalBookmarks":true}`)
	writeTestFile(t, filepath.Join(dir, "bookmarks-1.json"), `{"id":1,"name":"P","bookmarks":[{"name":"B","url":"`+site.URL+`"}]}`)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	body, _ := json.Marshal(map[string]string{"url": site.URL})
	req := httptest.NewRequest("POST", "/api/health/check-url", bytes.NewReader(body)).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	go func() { <-started; cancel() }()
	h.CheckBookmarkHealthURL(httptest.NewRecorder(), req)
	if b := h.store.GetBookmarksByPage(1)[0]; b.LastError != "" || b.LastChecked == 0 {
		t.Errorf("error %q, checked %d", b.LastError, b.LastChecked)
	}
}

func TestReview21ExpectedTextIsReadAsShown(t *testing.T) {
	h, _ := checkURLTestHandlers(t, `{"allowLocalBookmarks":true}`)
	for _, c := range []struct {
		name, body, want string
		absent, cut, ok  bool
	}{
		{"utf-8", "<p>Café open</p>", "Café open", false, false, true},
		{"latin-1", "<p>Caf\xe9 open</p>", "Café open", false, false, true},
		{"latin-1, not wanted", "<p>Caf\xe9 dicht</p>", "Café dicht", true, false, false},
		{"entity", "<p>Tom &amp; Jerry</p>", "Tom & Jerry", false, false, true},
		{"cut off, already found", "<p>Welcome", "Welcome", false, true, true},
		{"cut off, not wanted", "<html><head>", "Sold out", true, true, false},
	} {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			if c.cut {
				w.Header().Set("Content-Length", "5000")
			}
			_, _ = w.Write([]byte(c.body))
		}))
		res := h.pingURLExpecting(context.Background(), s.URL, expectation{Text: c.want, TextAbsent: c.absent, WatchDrift: true})
		s.Close()
		if (res.Status == "online") != c.ok || c.cut && res.Title != "" {
			t.Errorf("%s: %s %q", c.name, res.Status, res.ErrorDetail)
		}
		if c.cut && isContentFailure(res.ErrorDetail) {
			t.Errorf("%s: %q says what was never read", c.name, res.ErrorDetail)
		}
	}
}

func TestReview21ARefusalIsAnAnswer(t *testing.T) {
	aiFake(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		if r.URL.Path == "/v1/messages" {
			sseWrite(w, "message_start", `{"type":"message_start","message":{"usage":{"input_tokens":12}}}`)
			sseWrite(w, "message_delta", `{"type":"message_delta","delta":{"stop_reason":"refusal"},"usage":{"output_tokens":1}}`)
			sseWrite(w, "message_stop", `{"type":"message_stop"}`)
			return
		}
		sseWrite(w, "", `{"choices":[{"index":0,"delta":{"refusal":"I can't help with that."},"finish_reason":null}]}`)
		sseWrite(w, "", `{"choices":[{"index":0,"delta":{},"finish_reason":"content_filter"}]}`)
		sseWrite(w, "", `[DONE]`)
	})
	h := newTestHandlers(t)
	for _, p := range []aiProvider{testAnthropic(), testOpenAI()} {
		res, err := h.aiRunTurn(context.Background(), httptest.NewRequest("POST", "/", nil), p, nil, "q", func(aiTurnEvent) {})
		if err != nil || res.Limit != "refused" || strings.TrimSpace(res.Text) == "" {
			t.Errorf("%T: %q limit %q err %v", p, res.Text, res.Limit, err)
		}
	}
}

func TestReview21ExpiredIntermediateIsNamed(t *testing.T) {
	root, key := newTLSTestCA(t), tlsTestKey(t)
	tm := &x509.Certificate{SerialNumber: big.NewInt(7), Subject: pkix.Name{CommonName: "Old Intermediate"}, NotBefore: time.Now().Add(-96 * time.Hour),
		NotAfter: time.Now().Add(-50 * time.Hour), IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign}
	der, err := x509.CreateCertificate(rand.Reader, tm, root.cert, &key.PublicKey, root.key)
	if err != nil {
		t.Fatal(err)
	}
	cert, _ := x509.ParseCertificate(der)
	leaf := (&tlsTestCA{cert: cert, key: key}).issue(t, time.Now().Add(-time.Hour), time.Now().Add(60*24*time.Hour))
	leaf.Certificate = append(leaf.Certificate, der)
	res := runTLSTest(t, netGuard{allowLocal: true, tlsRoots: root.pool}, serveTLS(t, leaf), NetCheck{})
	if res.OK || !strings.Contains(res.Error, "Old Intermediate") || !strings.Contains(res.Error, "expired") {
		t.Errorf("%v %q", res.OK, res.Error)
	}
}

func TestReview21LossOfZeroIsNotTheDefault(t *testing.T) {
	h := newTestHandlers(t)
	_ = h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "A", URL: "https://a.example"}})
	out := h.mcpSetNetCheck(httptest.NewRequest("POST", "/mcp", nil), json.RawMessage(`{"url":"https://a.example","type":"ping","max_loss_pct":0}`))
	if msg, _ := out["error"].(string); !strings.Contains(msg, "max_loss_pct") {
		t.Errorf("max_loss_pct 0: %v", out)
	}
}

func TestReview21IconSetsTryAgainSoonAfterAFailure(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	good, err := os.ReadFile("testdata/icon-sets/index-dashboard-icons.json")
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "selfhst") {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write(good)
	}))
	defer srv.Close()
	oldBase, oldState, oldIndex := iconSetsCDNBase, iconSets.state, iconSets.index.Load()
	iconSetsCDNBase, iconSets.state = srv.URL+"/", iconSetsState{}
	defer func() {
		iconSetsCDNBase, iconSets.state = oldBase, oldState
		iconSets.index.Store(oldIndex)
	}()
	_ = refreshIconSets(context.Background())
	if _, err := os.Stat(filepath.Join(iconSetsDir(), iconSetSources[0].mirror)); err != nil {
		t.Fatal("the set that answered was not kept:", err)
	}
	if iconSets.state.FetchedAt != 0 {
		t.Error("a half refresh counts as done for the week")
	}
}

// ---- glances ----

func TestReview21HottestOfTwoSensorsOfOneName(t *testing.T) {
	h, fake, _ := glancesViewSetup(t)
	fake.override["sensors"] = []byte(`[{"label":"Composite","type":"temperature_core","value":84,"unit":"C"},{"label":"Composite","type":"temperature_core","value":40,"unit":"C"}]`)
	glancesWipe()
	h.glancesSampleOnce(context.Background())
	if _, _, _, _, temp := mainHost().lastValues(); temp == nil || *temp != 84 {
		t.Errorf("recorded %v", temp)
	}
}

func TestReview21ServerWithoutGlancesIsNotUp(t *testing.T) {
	h, fake, _ := glancesViewSetup(t)
	for _, n := range []string{"quicklook", "cpu", "mem", "memswap", "load", "network", "diskio", "sensors", "fs", "status", "pluginslist"} {
		fake.override[n] = nil
	}
	glancesWipe()
	h.glancesSampleOnce(context.Background())
	if up, _ := glancesLast(mainHost().snapshot()["up"]); up != 0 {
		t.Error("404 on everything is recorded as up")
	}
}

func TestReview21OneFailedReadIsNoLeftDisk(t *testing.T) {
	_ = newTestHandlers(t)
	hs, now, pace := newGlancesHost("r21pace"), time.Now().Truncate(time.Minute), time.Hour
	cfg := GlancesConfig{ID: hs.id, Name: "Tower", Enabled: true, Server: "http://x", RecordEvery: int(pace.Seconds())}
	told := 0
	for i := 72; i >= 0; i-- {
		at := now.Add(-time.Duration(i) * (pace + 300*time.Millisecond))
		r := map[string]float64{"up": 1, "fs:/mnt/a": 93 - float64(i)*0.05}
		if i == 1 {
			delete(r, "fs:/mnt/a")
		}
		hs.record(at.UnixMilli(), r)
		if i <= 2 {
			told += len(hs.forecastNotices(cfg, at))
		}
	}
	if told != 1 {
		t.Errorf("told %d times that the disk fills up", told)
	}
}

func TestReview21AllClearAfterARestart(t *testing.T) {
	_ = newTestHandlers(t)
	hs, now := newGlancesHost("r21clear"), time.Now().UnixMilli()
	observe := func(hs *glancesHost, at int64, bad bool) (closed int) {
		for _, e := range hs.observe(at, []glancesObservation{{Kind: "cpu", Value: 95, Bad: bad}}) {
			if hs.notices.allow(e, time.Now()) && !e.Opened {
				closed++
			}
		}
		return closed
	}
	observe(hs, now, true)
	observe(hs, now+5000, true)
	hs.incidents.Lock()
	hs.saveIncidentsLocked()
	hs.incidents.Unlock()
	after := newGlancesHost("r21clear")
	after.loadIncidents()
	closed := 0
	for i := range int64(10) {
		closed += observe(after, now+10000+i*5000, false)
	}
	if closed != 1 {
		t.Errorf("%d all-clears after the restart, want 1", closed)
	}
}

// ---- service widgets ----

func review21Media(t *testing.T, id, header string, serve http.HandlerFunc) (*Handlers, string) {
	t.Helper()
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	mediaForgetAll()
	beszelForgetAll()
	srv := httptest.NewServer(serve)
	t.Cleanup(srv.Close)
	if err := saveHealthCredential(id, HealthCredential{Headers: map[string]string{header: "k"}}); err != nil {
		t.Fatal(err)
	}
	return h, srv.URL
}

func review21Image(mediaImageRef) string { return "x" }

func TestReview21SignInUnderABasePath(t *testing.T) {
	var mu sync.Mutex
	var paths []string
	h, url := review21Media(t, "widget:x", "X", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		paths = append(paths, r.URL.Path)
		mu.Unlock()
		switch r.URL.Path {
		case "/sub/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "v"})
		case "/sub/api/collections/systems/records":
			_, _ = fmt.Fprint(w, `{"items":[{"id":"a","name":"n","status":"up"}]}`)
		default:
			w.WriteHeader(404)
		}
	})
	session := &CredentialSession{LoginPath: "/api/v2/auth/login", UserField: "username", PassField: "password", User: "u", Password: "p"}
	if systems, err := h.beszelListSystems(context.Background(), url+"/sub", HealthCredential{Session: session}); err != nil || len(systems) != 1 {
		t.Errorf("%v %v, asked %v", systems, err, paths)
	}
}

func TestReview21TileFollowsItsNewKeyAndInterval(t *testing.T) {
	h, url := review21Media(t, "widget:w1", "X-Api-Key", func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{"assets":{"items":[{"id":"photo-of-%s","type":"IMAGE"}]}}`, r.Header.Get("X-Api-Key"))
	})
	widget := Widget{ID: "w1", Type: WidgetTypeImmich, Config: map[string]any{"server": url, "credentialId": "widget:w1", "order": "newest"}}
	answer := h.immichAnswerer(WidgetTypeImmich, (*Handlers).fetchImmichPhotos)
	for _, key := range []string{"alice", "bob"} {
		if err := saveHealthCredential("widget:w1", HealthCredential{Headers: map[string]string{"X-Api-Key": key}}); err != nil {
			t.Fatal(err)
		}
		if r := answer(context.Background(), 1, widget, false); len(r.Items) != 1 || r.Items[0].ID != "photo-of-"+key {
			t.Errorf("with %s's key: %+v", key, r.Items)
		}
	}
	reads := 0
	fetch := func(context.Context, func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error) {
		reads++
		return MediaResult{}, nil, nil
	}
	h.mediaAnswer(context.Background(), 1, "t", mediaSpec{Service: "x", Fingerprint: "f", TTL: time.Hour}, fetch, false)
	time.Sleep(60 * time.Millisecond)
	h.mediaAnswer(context.Background(), 1, "t", mediaSpec{Service: "x", Fingerprint: "f", TTL: 50 * time.Millisecond}, fetch, false)
	if reads != 2 {
		t.Errorf("%d reads after the interval was shortened", reads)
	}
}

func TestReview21SeerrLooksFurtherForWhatWaits(t *testing.T) {
	h, url := review21Media(t, "widget:s", "X-Api-Key", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/request" {
			_, _ = fmt.Fprint(w, `{}`)
			return
		}
		var take, skip int
		_, _ = fmt.Sscan(r.URL.Query().Get("take"), &take)
		_, _ = fmt.Sscan(r.URL.Query().Get("skip"), &skip)
		out := []map[string]any{}
		for i := 200; i > 0; i-- {
			status, media := 5, 5
			switch i {
			case 100:
				status, media = 1, 2
			case 200:
				media = 7
			}
			out = append(out, map[string]any{"id": i, "status": status, "type": "movie", "media": map[string]any{"tmdbId": i, "status": media}})
		}
		out = out[min(skip, len(out)):]
		_ = json.NewEncoder(w).Encode(map[string]any{"results": out[:min(take, len(out))]})
	})
	r, _, err := h.fetchSeerr(context.Background(), seerrSpecFrom(map[string]any{"server": url, "credentialId": "widget:s"}), review21Image)
	if err != nil {
		t.Fatal(err)
	}
	groups := map[string]int{}
	for _, item := range r.Items {
		groups[item.LibraryID]++
		if item.ID == "r200" {
			t.Errorf("a deleted film is %s", item.Library)
		}
	}
	if groups["pending"] != 1 || groups["available"] == 0 {
		t.Errorf("groups %v", groups)
	}
}

func TestReview21JellyfinReadsPastOneSeason(t *testing.T) {
	h, url := review21Media(t, "widget:j", "X-Emby-Token", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/Library/VirtualFolders" {
			_, _ = fmt.Fprint(w, `[{"Name":"Shows","ItemId":"l","CollectionType":"tvshows"}]`)
			return
		}
		var limit, start int
		_, _ = fmt.Sscan(r.URL.Query().Get("limit"), &limit)
		_, _ = fmt.Sscan(r.URL.Query().Get("startIndex"), &start)
		out := []map[string]any{}
		for i := range 80 {
			out = append(out, map[string]any{"Id": fmt.Sprint("e", i), "Type": "Episode", "SeriesId": "big", "SeriesName": "Big"})
		}
		for i := range 3 {
			out = append(out, map[string]any{"Id": fmt.Sprint("o", i), "Name": "24 December", "Type": "Episode", "SeriesId": fmt.Sprint("s", i), "SeriesName": fmt.Sprint("Other", i), "ParentIndexNumber": 2026})
		}
		out = out[min(start, len(out)):]
		_ = json.NewEncoder(w).Encode(map[string]any{"Items": out[:min(limit, len(out))]})
	})
	r, _, err := h.fetchJellyfinLatest(context.Background(), jellyfinSpecFrom(map[string]any{"server": url, "credentialId": "widget:j"}), review21Image)
	if err != nil || len(r.Items) != 4 {
		t.Fatalf("%v: %d lines", err, len(r.Items))
	}
	for _, item := range r.Items {
		if strings.Contains(item.Subtitle, "E00") {
			t.Errorf("an episode without a number reads %q", item.Subtitle)
		}
	}
}
