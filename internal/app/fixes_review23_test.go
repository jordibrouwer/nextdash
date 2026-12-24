package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

/* Fixes from the twenty-third code review. */

func review23One(volume string) string {
	return "services:\n  a:\n    image: x\n    volumes: [\"" + volume + "\"]\n"
}

func TestReview23HomeFolderThroughSeveralVariables(t *testing.T) {
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	sam := [][3]string{{"a", "/home/sam/docker/app/web", "/config"}}
	for env, home := range map[string]string{
		"DOCKERDIR=${HOME}/docker\nAPP=${DOCKERDIR}/app\n":            "/home/sam",
		"DOCKERDIR=~/docker\nAPP=$DOCKERDIR/app\n":                    "/home/sam",
		"A=${HOME}\nB=${A}/docker\nC=${B}\nAPP=${NONE:-${C}/app}\n":   "/home/sam",
		"DOCKERDIR=/srv/docker\nAPP=${DOCKERDIR}/app\n":               "",
		"APP=${APP}/x\nB=${C}\nC=${B}\n":                              "",
		"DOCKERDIR=${HOME}/docker\nAPP=/srv/app\nOTHER=${DOCKERDIR}x": "",
	} {
		if got, known := composeHomeOf(review22Home(t, env, review23One("${APP}/web:/config"), sam)); got != home || !known {
			t.Errorf("%q: %q %v, want %q", env, got, known, home)
		}
	}
}

func TestReview23APartialUpKeepsTheHomeFolder(t *testing.T) {
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	p := review22Home(t, "A=1\n", review23One("~/data:/data")+"  b:\n    image: y\n", nil)
	p.Home = "/home/sam"
	composeDownStore(p.Name, &p)
	p.Home = ""
	p.Members = []dockerContainerSummary{{Labels: map[string]string{composeLabelService: "b"}}}
	if home, known := composeHomeOf(p); home != "/home/sam" || !known {
		t.Errorf("with one service back: %q %v", home, known)
	}
}

func TestReview23NotAHomeFolder(t *testing.T) {
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	build := review22Home(t, "A=1\n", "services:\n  a:\n    build: {context: ~/web}\n    volumes: [\"/srv/web:/config\"]\n", [][3]string{{"a", "/srv/web", "/config"}})
	if home, known := composeHomeOf(build); known {
		t.Errorf("a build folder: %q", home)
	}
	mnt := review22Home(t, "A=1\n", review23One("~/data:/data"), [][3]string{{"a", "/mnt/data", "/data"}})
	shas := composeShasOf(mnt)
	composeAppliedStore(mnt.Name, shas)
	if home, known := composeHomeOf(mnt); home != "/mnt" || !known {
		t.Errorf("as it was started: %q %v", home, known)
	}
	for file := range shas {
		shas[file] = "another"
	}
	composeAppliedStore(mnt.Name, shas)
	if home, known := composeHomeOf(mnt); known {
		t.Errorf("the file was edited: %q", home)
	}
	sam := mnt
	sam.Members = review22Home(t, "A=1\n", review23One("~/data:/data"), [][3]string{{"a", "/home/sam/data", "/data"}}).Members
	if home, known := composeHomeOf(sam); home != "/home/sam" || !known {
		t.Errorf("edited, and plainly a home folder: %q %v", home, known)
	}
}

func TestReview23FinishConnectsTheOtherNetworks(t *testing.T) {
	f, h, c, api := recreateFixture(t)
	t.Setenv("NEXTDASH_DOCKER_CONTROL", "1")
	f.mu.Lock()
	f.containers[c.ID].Name, f.containers[c.ID].State = interruptedOld, "exited"
	f.mu.Unlock()
	f.add(fakeContainer{ID: strings.Repeat("b", 64), Name: "sonarr", Image: "img:latest", ImageID: "sha256:new", State: "created",
		NetworkMode: "bridge", Networks: map[string]map[string]any{"bridge": {}}})
	list, err := api.listContainers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got := dockerPrunableContainers(list); len(got) != 0 {
		t.Errorf("%d halves of the update are offered for removal", len(got))
	}
	rec := interruptedPost(newDockerTestRouter(h), "finish", c.ID, "")
	now := fakeHas(f, "sonarr")
	if _, ok := now.Networks["proxy"]; rec.Code != http.StatusOK || !ok || now.State != "running" {
		t.Errorf("%d: networks %v, %s", rec.Code, now.Networks, now.State)
	}
	if f.called("POST /networks/bridge/connect") {
		t.Error("connected again to the network it had")
	}
}

func review23Expire(h *Handlers, key string) {
	h.previewCacheMu.Lock()
	defer h.previewCacheMu.Unlock()
	e := h.previewCache.Cache[key]
	e.FetchedAt = time.Now().Add(-8 * 24 * time.Hour).UnixMilli()
	if e.KeywordsAt > 0 {
		e.KeywordsAt = e.FetchedAt
	}
	h.previewCache.Cache[key] = e
	h.previewCacheDirty = true
	_ = h.flushPreviewCacheLocked()
}

func TestReview23ScannedWordsOutliveThePreview(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	down := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down {
			http.Error(w, "busy", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<html><head><title>Kubernetes guide</title><meta name="keywords" content="kubernetes, helm"></head><body></body></html>`))
	}))
	defer srv.Close()
	seedBookmarkForTest(t, h, srv.URL)
	key := canonicalBookmarkURLKey(srv.URL)
	words := func() bool {
		rec := httptest.NewRecorder()
		h.TagKeywords(rec, httptest.NewRequest(http.MethodGet, "/api/tags/keywords", nil))
		return strings.Contains(rec.Body.String(), "helm")
	}
	pending := func() bool {
		for _, x := range h.tagScanTargets() {
			if x.key == key {
				return true
			}
		}
		return false
	}
	for i := 0; i < 5 && pending(); i++ {
		postForTest(t, h.TagScan, "/api/tags/scan")
	}
	if !words() {
		t.Fatal("nothing scanned")
	}
	review23Expire(h, key)
	if !words() || pending() {
		t.Errorf("after a week: words %v, pending %v", words(), pending())
	}
	if e, ok := h.getPreviewCacheEntry(key); ok {
		t.Errorf("the expired preview is served: %+v", e)
	}
	// A failed look at the page keeps them; clearing them does not.
	down = true
	_ = h.mergePreviewCacheUpdates(map[string]BookmarkPreview{key: h.fetchBookmarkPreview(context.Background(), srv.URL, nil, false)})
	if !words() {
		t.Error("a page that was down took its words along")
	}
	postForTest(t, h.TagKeywordsClear, "/api/tags/keywords/clear")
	if words() || !pending() {
		t.Error("clearing did not forget them")
	}
}

func TestReview23OldInboxPicturesComeBack(t *testing.T) {
	const gone = "/data/preview-images/pi-0000000000000000.png"
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<html><head><title>b</title><meta property="og:image" content="/og.png"></head></html>`))
	}))
	defer srv.Close()
	a, b := "https://example.com/a", srv.URL+"/b"
	for _, u := range []string{a, b} {
		if _, _, err := h.store.AddInboxLink(InboxLink{URL: u, Title: u, PreviewImage: gone}, true, 1000); err != nil {
			t.Fatal(err)
		}
	}
	// a: an expired preview. b: no preview at all, as after a restore.
	key := canonicalBookmarkURLKey(a)
	_ = h.mergePreviewCacheUpdates(map[string]BookmarkPreview{key: {URL: a, Title: "t", FetchedAt: time.Now().UnixMilli(), ImageSource: "https://example.com/og.png"}})
	review23Expire(h, key)
	h.healInboxImages(func(s string, _ bool) (string, error) { return storePreviewImage(s, ".png", []byte("x")) })
	for _, item := range h.store.GetInboxItems() {
		if item.PreviewImage == gone {
			t.Errorf("%s still names the file that is gone", item.URL)
		}
	}
}

// review23Icons serves the fixture index over a CDN that answers with cdn.
func review23Icons(t *testing.T, cdn http.HandlerFunc) (dir string, get func() int) {
	t.Helper()
	dataDir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dataDir)
	dir = filepath.Join(dataDir, iconSetsDirName)
	for _, name := range []string{"index-dashboard-icons.json", "index-selfhst.json"} {
		b, err := os.ReadFile(filepath.Join("testdata", "icon-sets", name))
		if err != nil {
			t.Fatal(err)
		}
		writeTestFile(t, filepath.Join(dir, name), string(b))
	}
	srv := httptest.NewServer(cdn)
	base, limiter := iconSetsCDNBase, globalOutboundLimiter
	iconSetsCDNBase = srv.URL + "/"
	t.Cleanup(func() {
		srv.Close()
		iconSetsCDNBase, globalOutboundLimiter = base, limiter
		iconSetMisses.Clear()
		resetIconSetsForTest()
	})
	iconSetMisses.Clear()
	resetIconSetsForTest()
	loadIconSetsFromDisk()
	h := dataFileHandler(dataDir)
	return dir, func() int {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, "/data/icon-sets/dashboard-icons/jellyfin.svg", nil))
		return rec.Code
	}
}

const review23SVG = `<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>`

func TestReview23OurOwnLimitIsNoMissingIcon(t *testing.T) {
	_, get := review23Icons(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(review23SVG)) })
	globalOutboundLimiter = newSlidingWindowLimiter(1, time.Minute)
	globalOutboundLimiter.allow("global")
	if code := get(); code != http.StatusNotFound {
		t.Fatalf("the limit was not reached: %d", code)
	}
	globalOutboundLimiter = newSlidingWindowLimiter(1000, time.Minute)
	if code := get(); code != http.StatusOK {
		t.Errorf("once the limit was free: %d", code)
	}
}

func TestReview23AnOldIconForEveryoneWhoWaits(t *testing.T) {
	dir, get := review23Icons(t, func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(300 * time.Millisecond)
		http.Error(w, "down", http.StatusServiceUnavailable)
	})
	file := filepath.Join(dir, "dashboard-icons", "jellyfin.svg")
	writeTestFile(t, file, review23SVG)
	old := time.Now().Add(-8 * 24 * time.Hour)
	if err := os.Chtimes(file, old, old); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	codes := make([]int, 2)
	for i := range codes {
		wg.Add(1)
		go func(i int) { defer wg.Done(); codes[i] = get() }(i)
	}
	wg.Wait()
	if codes[0] != http.StatusOK || codes[1] != http.StatusOK {
		t.Errorf("%v", codes)
	}
}

func TestReview23AnExpiryWarningIsNoOutage(t *testing.T) {
	now := time.Now()
	down := monitorNotification{Event: "down", Name: "NAS", URL: "https://nas.example", At: now.UnixMilli()}
	up := down
	up.Event = "up"
	cert := certExpiryNotifications([]HostCertificate{{Host: "nas.example", ExpiresAt: now.Add(7 * 24 * time.Hour).UnixMilli()}}, now)[0]
	domain := cert
	domain.Event = "domain-expiring"
	held := func(ns ...monitorNotification) quietSummary {
		var out []heldNotice
		for _, n := range ns {
			out = append(out, heldNotice{Source: noticeSourceMonitor, Notice: n})
		}
		return summariseHeld(out)
	}
	if s := held(cert, down, up); len(s.Other) != 1 || len(s.Recovered) != 1 {
		t.Errorf("warning, then an outage: %+v", s)
	}
	if s := held(down, cert, domain); len(s.Still) != 1 || len(s.Other) != 2 || !s.StillKeys[noticeKey(noticeSourceMonitor, down)] {
		t.Errorf("outage, then two warnings: %+v", s)
	}
	if monitorPushTag(cert) == monitorPushTag(up) || monitorPushTag(cert) == monitorPushTag(domain) || monitorPushTag(down) != monitorPushTag(up) {
		t.Errorf("push tags: %s %s %s", monitorPushTag(cert), monitorPushTag(domain), monitorPushTag(up))
	}
}

func TestReview23AReminderNamesTheCheck(t *testing.T) {
	h, _ := healthRecheckTestHandlers(t, `{}`)
	down := monitorNotification{Event: "down", Name: "Plex", URL: "https://plex.example", At: time.Now().Add(-2 * time.Hour).UnixMilli(), Check: "TCP 32400", CheckID: "abc"}
	h.trackOpenAlerts(noticeSourceMonitor, []monitorNotification{down})
	open := readOpenFile().Open
	if len(open) != 1 {
		t.Fatalf("%+v", open)
	}
	n := reminderNotice(open[0], time.Now())
	if title := monitorNotificationTitle(n); !strings.HasPrefix(title, "Plex (TCP 32400) is still down") {
		t.Error(title)
	}
	if monitorPushTag(n) != monitorPushTag(down) {
		t.Errorf("its recovery does not replace it: %s, %s", monitorPushTag(n), monitorPushTag(down))
	}
	if s := summariseHeld([]heldNotice{{Source: noticeSourceMonitor, Notice: down}}); len(s.Still) != 1 || s.Still[0] != "Plex (TCP 32400)" {
		t.Errorf("%+v", s.Still)
	}
}

func TestReview23TheDayTheLimitCutsThrough(t *testing.T) {
	now := time.Now().UTC().Truncate(24 * time.Hour).Add(12 * time.Hour)
	day := now.Add(-7 * 24 * time.Hour).Truncate(24 * time.Hour)
	var samples []HealthSample
	for at := day.Add(12 * time.Hour); at.Before(now); at = at.Add(5 * time.Minute) {
		samples = append(samples, HealthSample{T: at.UnixMilli(), Up: true, PingMs: 10})
	}
	in := []fleetMonitorInput{{name: "x", url: "https://x", samples: samples, days: []HealthDay{{D: day.UnixMilli(), N: 144}}}}
	if got := fleetDays(in, now)[0]; got.Checks != 288 || got.Up != 144 {
		t.Errorf("that day: %+v", got)
	}
	if got := pooledUptime(in, 30*24*time.Hour, now); got.Samples != len(samples)+144 || got.Ratio == 1 {
		t.Errorf("30 days: %+v", got)
	}
	// Dropped before the window began: none of them count.
	if got := uptimeWithDays(samples, in[0].days, 7*24*time.Hour, now); got.Ratio != 1 {
		t.Errorf("7 days: %+v", got)
	}
}

func TestReview23AFutureUnraidNoticeSilencesNothing(t *testing.T) {
	w, now := newUnraidWatcher(), time.Now()
	note := func(id, importance string, at time.Time) UnraidNotificationView {
		return UnraidNotificationView{ID: id, Subject: id, Importance: importance, At: at.UnixMilli()}
	}
	odd := note("odd", "info", now.Add(300*24*time.Hour))
	w.observe(nil, nil, &UnraidNotificationsView{Items: []UnraidNotificationView{odd, note("old", "alert", now.Add(-time.Hour))}}, now)
	got := w.observe(nil, nil, &UnraidNotificationsView{Items: []UnraidNotificationView{odd, note("disk", "alert", now)}}, now)
	if len(got) != 1 || got[0].Title != "disk" {
		t.Errorf("%+v", got)
	}
}
