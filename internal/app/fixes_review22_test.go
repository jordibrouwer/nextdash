package app

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

/* Fixes from the twenty-second code review. */

// review22Home is a stack of which each container has a service and one bind.
func review22Home(t *testing.T, env, compose string, mounts [][3]string) composeProject {
	t.Helper()
	p := review21Stack(t, env, compose)
	for _, m := range mounts {
		raw, _ := json.Marshal(map[string]any{
			"Labels": map[string]string{composeLabelService: m[0]},
			"Mounts": []map[string]string{{"Type": "bind", "Source": m[1], "Destination": m[2]}},
		})
		var c dockerContainerSummary
		if err := json.Unmarshal(raw, &c); err != nil {
			t.Fatal(err)
		}
		p.Members = append(p.Members, c)
	}
	return p
}

func TestReview22HomeFolderIsFound(t *testing.T) {
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	sam := [][3]string{{"a", "/home/sam/data", "/data"}}
	one := func(volume string) string {
		return "services:\n  a:\n    image: x\n    volumes: [\"" + volume + "\"]\n"
	}
	for name, c := range map[string]struct {
		env, compose string
		mounts       [][3]string
		home         string
		known        bool
	}{
		"default ~":       {"A=1\n", one("${DATA:-~/data}:/data"), sam, "/home/sam", true},
		"default $HOME":   {"A=1\n", one("${DATA:-${HOME}/data}:/data"), sam, "/home/sam", true},
		"unused default":  {"DATA=/srv/data\n", one("${DATA:-~/data}:/data"), sam, "", true},
		"anchor":          {"A=1\n", "x-v: &v\n  - ~/data:/data\nservices:\n  a:\n    image: x\n    volumes: *v\n", sam, "/home/sam", true},
		"from .env":       {"DATA=~/data\n", one("${DATA}:/data"), sam, "/home/sam", true},
		"$HOME in .env":   {"DATA=${HOME}/data\n", one("${DATA}:/data"), sam, "/home/sam", true},
		"nothing tells":   {"A=1\n", one("${DATA:-~/data}:/data"), nil, "", false},
		"another service": {"A=1\n", "services:\n  a:\n    image: x\n    volumes: [\"~/config:/config\"]\n  b:\n    image: y\n    volumes: [\"./config:/config\"]\n", [][3]string{{"a", "/home/sam/config", "/config"}, {"b", "/opt/s/config", "/config"}}, "/home/sam", true},
		"only the other":  {"A=1\n", "services:\n  a:\n    image: x\n    volumes: [\"~/config:/config\"]\n  b:\n    image: y\n    volumes: [\"./config:/config\"]\n", [][3]string{{"b", "/opt/s/config", "/config"}}, "", false},
		"long form":       {"A=1\n", "services:\n  a:\n    image: x\n    volumes:\n      - type: bind\n        source: ~/data\n        target: /data\n", [][3]string{{"a", "/home/sam/data", "/data"}, {"a", "/mnt/disk/data", "/x"}}, "/home/sam", true},
	} {
		if home, known := composeHomeOf(review22Home(t, c.env, c.compose, c.mounts)); home != c.home || known != c.known {
			t.Errorf("%s: %q %v, want %q %v", name, home, known, c.home, c.known)
		}
	}
}

func TestReview22HomeFolderSurvivesADown(t *testing.T) {
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	p := review22Home(t, "A=1\n", "services:\n  a:\n    image: x\n    volumes: [\"~/data:/data\"]\n", [][3]string{{"a", "/home/sam/data", "/data"}})
	p.Home, _ = composeHomeOf(p) // as the run handler does before a down
	composeDownStore(p.Name, &p)
	q, ok := composeDownRead(p.Name)
	if home, known := composeHomeOf(q); !ok || home != "/home/sam" || !known {
		t.Errorf("after a down: %q %v (stored %v)", home, known, ok)
	}
}

func TestReview22AChangedKeyIsUsedAtOnce(t *testing.T) {
	status := http.StatusUnauthorized
	h, base := review21Media(t, "nas", "X-Key", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		fmt.Fprint(w, `{"n":7}`)
	})
	page := h.store.GetPages()[0].ID
	if err := h.store.SavePageBlocks(page, []Widget{{ID: "w1", Type: "custom", Config: map[string]any{
		"url": base, "credentialId": "nas", "ttl": 3600.0,
		"fields": []any{map[string]any{"path": "n", "label": "N"}},
	}}}, nil); err != nil {
		t.Fatal(err)
	}
	widgets, _ := h.store.GetPageBlocks(page)
	if len(widgets) != 1 {
		t.Fatalf("%+v", widgets)
	}
	read := func() string {
		w := httptest.NewRecorder()
		h.CustomWidgetHandler(w, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/widgets/custom?pageId=%d&id=%s", page, widgets[0].ID), nil))
		return w.Body.String()
	}
	first := read()
	status = http.StatusOK
	if again := read(); again != first {
		t.Fatalf("not cached: %s then %s", first, again)
	}
	if err := saveHealthCredential("nas", HealthCredential{Headers: map[string]string{"X-Key": "new"}}); err != nil {
		t.Fatal(err)
	}
	if after := read(); after == first {
		t.Errorf("still the answer of the old key: %s", after)
	}
}

func TestReview22LeavingDuringAFixIsNoFailure(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	live := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		cancel()
		time.Sleep(50 * time.Millisecond)
	}))
	defer live.Close()
	h, store := healthTestStore(t, `{"id":1,"name":"A","bookmarks":[{"name":"A","url":"https://example.com/old","lastError":"HTTP 404"}]}`)
	h.AutoHealApply(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/health/auto-heal-apply",
		strings.NewReader(`{"pageId":1,"index":0,"url":"https://example.com/old","newUrl":"`+live.URL+`","refreshTitle":false}`)).WithContext(ctx))
	if b := store.GetBookmarksByPage(1)[0]; b.URL != live.URL || b.LastError != "" {
		t.Errorf("%s: %q", b.URL, b.LastError)
	}
}

func TestReview22AnUndoneAddressSaysSettingsMoved(t *testing.T) {
	const a, b = "http://nas.example/x", "https://nas.example/x"
	h := newTestHandlers(t)
	page := h.store.GetPages()[0].ID
	set := func(u string) {
		if err := h.store.SaveBookmarksByPage(page, []Bookmark{{Name: "n", URL: u}}); err != nil {
			t.Fatal(err)
		}
	}
	set(a)
	if err := h.updateSettings(func(s *Settings) {
		s.DockerBookmarkLinks = map[string]string{"web": fmt.Sprintf("%d::%s", page, a)}
		s.QuickLaunchAdded = []string{a}
	}); err != nil {
		t.Fatal(err)
	}
	set(b)
	h.carryMovedAddresses([]httpsUpgradeDone{{PageID: page, From: a, To: b}}) // by Health
	set(a)
	w := httptest.NewRecorder()
	h.carryEditedAddresses(w, []addressEdit{{fromPage: page, toPage: page, from: b, to: a}}) // by hand
	s := h.store.GetSettings()
	if !strings.HasSuffix(s.DockerBookmarkLinks["web"], a) || s.QuickLaunchAdded[0] != a || w.Header().Get(movedAddressesHeader) != "1" {
		t.Errorf("%v %v, header %q", s.DockerBookmarkLinks, s.QuickLaunchAdded, w.Header().Get(movedAddressesHeader))
	}
}

func TestReview22CaddyWildcardIsNoAddress(t *testing.T) {
	got := discoveryCaddy(map[string]string{"caddy_0": "*.example.com", "caddy_1": "(encode)", "caddy_2": "a.example.com"})
	if len(got) != 1 || got[0] != "https://a.example.com" {
		t.Errorf("%v", got)
	}
}

func TestReview22LatinPageKeepsItsLetters(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.updateSettings(func(s *Settings) { s.AllowLocalBookmarks = true }); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string][2]string{
		"header":   {"text/html; charset=iso-8859-1", "<title>Caf\xe9</title>"},
		"no label": {"text/html", "<title>Caf\xe9</title>"},
		"meta":     {"text/html", "<meta charset=\"windows-1252\"><title>Caf\xe9</title>"},
		"mislabel": {"text/html; charset=iso-8859-1", "<title>Café</title>"},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", c[0])
			fmt.Fprint(w, "<html><head>"+c[1]+"</head><body>x</body></html>")
		}))
		if got := h.fetchBookmarkPreview(context.Background(), srv.URL+"/a", nil, false).Title; got != "Café" {
			t.Errorf("%s: %q", name, got)
		}
		srv.Close()
	}
}

func TestReview22AnOldUnraidAlertIsNotNews(t *testing.T) {
	w, now := newUnraidWatcher(), time.Now()
	look := func(ages ...int) *UnraidNotificationsView {
		v := &UnraidNotificationsView{}
		for _, days := range ages {
			v.Items = append(v.Items, UnraidNotificationView{ID: fmt.Sprint(days), Subject: fmt.Sprint(days), Importance: "alert",
				At: now.Add(-time.Duration(days) * 24 * time.Hour).UnixMilli()})
		}
		return v
	}
	w.observe(nil, nil, look(1, 2, 3), now)
	got := w.observe(nil, nil, look(0, 2, 3, 4), now)
	if len(got) != 1 || got[0].Title != "0" {
		t.Errorf("%+v", got)
	}
}

func TestReview22InboxPicturesComeBack(t *testing.T) {
	t.Setenv("NEXTDASH_DISABLE_PREFETCH", "0")
	h := newTestHandlers(t)
	if err := h.updateSettings(func(s *Settings) { s.AllowLocalBookmarks = true }); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/i.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"))
			return
		}
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<html><head><title>T</title><meta property="og:image" content="/i.png"></head></html>`)
	}))
	defer srv.Close()
	it, _, err := h.store.AddInboxLink(InboxLink{URL: srv.URL + "/a"}, false, 0)
	if err != nil {
		t.Fatal(err)
	}
	shown := func() bool {
		image := h.store.GetInboxItems()[0].PreviewImage
		_, err := os.Stat(filepath.Join(previewImageDir(), filepath.Base(image)))
		return image != "" && err == nil
	}
	wait := func(what string) {
		for i := 0; i < 60 && !shown(); i++ {
			time.Sleep(50 * time.Millisecond)
		}
		if !shown() {
			t.Fatalf("no picture %s", what)
		}
	}
	h.enrichInboxPreviewAsync(it.ID, it.URL)
	wait("to begin with")
	finishBackgroundWork(time.Now().Add(5 * time.Second))
	h.ClearPreviewImages(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/previews/images/clear", nil))
	wait("after emptying the cache")
}

func TestReview22SnippetsKeepTheirAngleBrackets(t *testing.T) {
	for in, want := range map[string]string{
		"Map<String, Integer> to a <strong>List</strong>": "Map<String, Integer> to a List",
		"if a < b and c > d":                              "if a < b and c > d",
		`<span class="x">git</span> clone <url>`:          "git clone <url>",
	} {
		if got := plainSnippet(in); got != want {
			t.Errorf("%q, want %q", got, want)
		}
	}
}

func TestReview22PocketAndOddTimes(t *testing.T) {
	rows, err := ParseNetscapeBookmarks(strings.NewReader(`<h1>Unread</h1><ul><li><a href="https://a.example/x" time_added="1507118400" tags="go,web">A</a></li></ul>
<DL><p><DT><A HREF="https://b.example/" ADD_DATE="1445887313573405">B</A><DT><A HREF="https://c.example/" ADD_DATE="1445887313573">C</A><DT><A HREF="https://d.example/" ADD_DATE="1445887313">D</A></DL>`))
	if err != nil || len(rows) != 4 {
		t.Fatalf("%v %+v", err, rows)
	}
	if rows[0].CreatedAt != 1507118400000 || len(rows[0].Tags) != 2 {
		t.Errorf("Pocket: %+v", rows[0])
	}
	for _, r := range rows[1:] {
		if r.CreatedAt != 1445887313000 {
			t.Errorf("%s: %d", r.Name, r.CreatedAt)
		}
	}
}

func TestReview22AWeekOfChecksHasNoHole(t *testing.T) {
	now := time.Date(2026, 12, 24, 20, 0, 0, 0, time.UTC)
	var all []HealthSample
	for at := now.Add(-7 * 24 * time.Hour); at.Before(now); at = at.Add(5 * time.Minute) {
		all = append(all, HealthSample{T: at.UnixMilli(), Up: at.Day() != 21 || at.Hour() >= 6, PingMs: 20})
	}
	for _, begin := range []int{0, 1, 22} {
		cut := 0
		for all[cut].T < time.Date(2026, 12, 21, begin, 30, 0, 0, time.UTC).UnixMilli() {
			cut++
		}
		n, failed, end := 0, 0, int64(0)
		for _, p := range netTrendPoints(all[cut:], foldSamplesIntoDays(nil, all[:cut]), "7d", now) {
			if end != 0 && p.T != end {
				t.Errorf("from %d:30: a hole or an overlap at %s", begin, time.UnixMilli(p.T).UTC())
			}
			n, failed, end = n+p.N, failed+p.F, p.T+p.W
		}
		if n != len(all) || failed != 72 {
			t.Errorf("from %d:30: %d checks and %d failures, want %d and 72", begin, n, failed, len(all))
		}
	}
}

func TestReview22TheTimelineIsKeptOnStop(t *testing.T) {
	f := startFakeDocker(t)
	id := strings.Repeat("a", 64)
	f.add(fakeContainer{ID: id, Name: "web", State: "running", Status: "Up 1 hour"})
	f.events = []map[string]any{{"Type": "container", "Action": "die",
		"Actor": map[string]any{"ID": id, "Attributes": map[string]string{"name": "web", "exitCode": "1"}}}}
	h, _ := healthRecheckTestHandlers(t, `{"allowLocalBookmarks":true}`)
	old, oldTimeline := dockerNotifications, dockerTimelines
	dockerTimelines = newDockerTimeline()
	dockerNotifications = newContainerNotifier()
	dockerNotifications.timeline = dockerTimelines
	t.Cleanup(func() { dockerNotifications, dockerTimelines = old, oldTimeline })
	stop := make(chan struct{})
	h.StartDockerNotifier(stop)
	for i := 0; i < 100 && len(dockerTimelines.forContainer("web")) == 0; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	close(stop)
	finishBackgroundWork(time.Now().Add(5 * time.Second))
	if raw, err := os.ReadFile(dockerTimelineFilePath()); err != nil || !strings.Contains(string(raw), `"web"`) {
		t.Errorf("%v: %s", err, raw)
	}
}

func TestReview22ALongLogLineIsOneLine(t *testing.T) {
	var b bytes.Buffer
	frame := func(s string) {
		head := make([]byte, 8)
		head[0] = 1
		binary.BigEndian.PutUint32(head[4:], uint32(len(s)))
		b.Write(head)
		b.WriteString(s)
	}
	frame("2026-12-24T10:00:00.000000001Z " + strings.Repeat("A", 9000))
	frame("2026-12-24T10:00:00.000000002Z BBBB\n")
	frame("2026-12-24T10:00:01Z 2026-12-24T10:00:01Z own stamp\n")
	var got []string
	if err := readDockerLogFrames(&b, false, func(l dockerLogLine) { got = append(got, l.M) }, func() {}); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != strings.Repeat("A", 9000)+"BBBB" || got[1] != "2026-12-24T10:00:01Z own stamp" {
		t.Errorf("%.40q", got)
	}
}

func TestReview22MemoryWithoutMemAvailable(t *testing.T) {
	m, err := parseMemInfo([]byte("MemTotal: 8000 kB\nMemFree: 1000 kB\nBuffers: 500 kB\nCached: 4500 kB\n"))
	if err != nil || m.UsedPercent != 25 {
		t.Errorf("%v %v", m.UsedPercent, err)
	}
	if m, _ := parseMemInfo([]byte("MemTotal: 8000 kB\nMemAvailable: 0 kB\nMemFree: 1000 kB\n")); m.UsedPercent != 100 {
		t.Errorf("full: %v", m.UsedPercent)
	}
}

func TestReview22ServiceWithoutANameIsNamed(t *testing.T) {
	rows, _, err := ParseDashboardConfig([]byte("services:\n  - name: Apps\n    items:\n      - logo: x.png\n        url: https://a.example\n"))
	if err != nil || len(rows) != 1 || rows[0].Name != "https://a.example" {
		t.Errorf("%v %+v", err, rows)
	}
}
