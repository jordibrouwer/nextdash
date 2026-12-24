package app

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func review15Alerts(t *testing.T, address string) *Handlers {
	t.Helper()
	globalOutboundLimiter.reset()
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.MonitorNotifyURL, s.MonitorNotifyPreset = address, "ntfy"
	s.AllowLocalBookmarks, s.NotifyNewsTarget = true, true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	return h
}

// Telegram and Slack have one text: a notice with its own title still says what.
func TestReview15TitledNoticeKeepsItsDetail(t *testing.T) {
	n := containerNotice("down", "db", "db stopped unexpectedly", "exit code 137", time.Now())
	for _, preset := range []string{"telegram", "slack"} {
		p, err := formatMonitorNotification(preset, n, "1", "", "")
		if err != nil || !strings.Contains(string(p.body), "exit code 137") {
			t.Errorf("%s: %s %v", preset, p.body, err)
		}
	}
	long := containerNotice("down", "db", "many", strings.Repeat("é", 9000), time.Now())
	if p, _ := formatTelegramNotification(long, "1"); len([]rune(string(p.body))) > 4096 {
		t.Error("longer than Telegram takes")
	}
}

// News found before the tab was closed is still announced.
func TestReview15NewsOutlivesTheTab(t *testing.T) {
	var alerts int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/feed":
			w.Header().Set("Content-Type", "application/rss+xml")
			fmt.Fprint(w, `<rss version="2.0"><channel><title>F</title><item><guid>new1</guid><title>New one</title><link>https://x.example/1</link></item></channel></rss>`)
		case "/slow":
			<-r.Context().Done()
		default:
			atomic.AddInt32(&alerts, 1)
		}
	}))
	defer srv.Close()
	h := review15Alerts(t, srv.URL+"/alerts")
	watches := []FeedWatch{
		{BookmarkKey: "https://a.example", FeedURL: srv.URL + "/feed", IntervalMinutes: 60, WatchedAt: 1},
		{BookmarkKey: "https://b.example", FeedURL: srv.URL + "/slow", IntervalMinutes: 60, WatchedAt: 1},
	}
	if err := writeFeedWatchFile(FeedWatchFile{Watches: watches}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(400*time.Millisecond, cancel)
	defer cancel()
	if _, news := h.runWatchPolls(ctx, watches); len(news) != 1 {
		t.Fatalf("news = %d", len(news))
	}
	for i := 0; i < 100 && atomic.LoadInt32(&alerts) == 0; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if n := atomic.LoadInt32(&alerts); n != 1 {
		t.Fatalf("alerts = %d", n)
	}
}

// Two marked samples of one outage are one outage.
func TestReview15OneOutageCountsOnce(t *testing.T) {
	now := time.Now()
	at := func(min int) int64 { return now.Add(-time.Duration(min) * time.Minute).UnixMilli() }
	samples := []HealthSample{{T: at(60), Up: true}, {T: at(50)}, {T: at(40), Alerted: true}, {T: at(30), Alerted: true},
		{T: at(20), Up: true}, {T: at(10), Alerted: true}}
	w := buildDigestWeek(digestInput{Now: now, Settings: Settings{DigestHealth: true}, Samples: map[string][]HealthSample{"https://a.example": samples}})
	if w == nil || w.Outages != 2 {
		t.Fatalf("week = %+v, want 2 outages", w)
	}
}

// A 301 makes Go fetch the web page instead of posting; that is no delivery.
func TestReview15MovedAlertAddressIsNoDelivery(t *testing.T) {
	code := http.StatusMovedPermanently
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/s") {
			http.Redirect(w, r, "/s"+r.URL.Path, code)
		}
	}))
	defer srv.Close()
	h := review15Alerts(t, srv.URL+"/alerts")
	down := []monitorNotification{{Event: "down", Name: "A", URL: "https://a.example"}}
	if sent := h.postMonitorTarget(context.Background(), down); sent != 0 {
		t.Errorf("sent = %d", sent)
	}
	rec := httptest.NewRecorder()
	h.TestMonitorNotification(rec, httptest.NewRequest(http.MethodPost, "/api/health/notify-test", nil))
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "redirects") {
		t.Errorf("test = %d %s", rec.Code, rec.Body)
	}
	// A receiver that took the message and points elsewhere, and a real POST redirect.
	for _, code = range []int{http.StatusFound, http.StatusPermanentRedirect} {
		if sent := h.postMonitorTarget(context.Background(), down); sent != 1 {
			t.Errorf("%d: sent = %d", code, sent)
		}
	}
}

// An import that used up the shared budget does not cost an alert.
func TestReview15AlertsHaveTheirOwnBudget(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer srv.Close()
	h := review15Alerts(t, srv.URL+"/alerts")
	t.Cleanup(globalOutboundLimiter.reset)
	for globalOutboundLimiter.allow("global") {
	}
	if sent := h.postMonitorTarget(context.Background(), []monitorNotification{{Event: "down", Name: "A", URL: "https://a.example"}}); sent != 1 {
		t.Fatalf("sent = %d", sent)
	}
}

func TestReview15GroupPushHasItsOwnTag(t *testing.T) {
	var list []monitorNotification
	for _, name := range []string{"a", "b", "c", "d", "e"} {
		list = append(list, monitorNotification{Event: "down", Name: name, URL: "https://" + name + ".example"})
	}
	group := collapseMonitorNotifications(list)
	if len(group) != 1 || monitorPushTag(group[0]) == monitorPushTag(monitorNotification{Event: "up", URL: "https://a.example"}) {
		t.Fatalf("group = %+v", group)
	}
}

func TestReview15TwoFeedsOfOneSite(t *testing.T) {
	news := []watchNews{
		{BookmarkKey: "https://b.example", FeedURL: "1", Items: []FeedItem{{Title: "x"}}},
		{BookmarkKey: "https://b.example", FeedURL: "2", Items: []FeedItem{{Title: "y"}}},
	}
	names := map[string]string{"https://b.example": "Blog"}
	if m, _ := newsPushMessage(news, names); m.Title != "Blog has news" || m.Body != "x" {
		t.Errorf("push = %+v", m)
	}
	if n, _ := newsNotifyNotice(news, names, time.Now()); n.Title != "Blog: x" {
		t.Errorf("notice = %q", n.Title)
	}
	if len(news[0].Items) != 1 {
		t.Error("the caller's list was changed")
	}
}

func TestReview15UndatedFeedCountsInTheDigest(t *testing.T) {
	now := time.Now()
	seeded := now.Add(-24 * time.Hour).UnixMilli()
	items := []FeedItem{{ID: "1", Title: "new", FoundAt: now.Add(-time.Hour).UnixMilli()}, {ID: "2", Title: "there already", FoundAt: seeded}}
	w := FeedWatch{BookmarkKey: "https://b.example", FeedURL: "https://b.example/f", WatchedAt: seeded, Items: items, Recent: recentFromItems(items)}
	if f := buildDigestFeeds(digestInput{Now: now, Feeds: []FeedWatch{w}}); f == nil || f.Items != 1 {
		t.Fatalf("feeds = %+v", f)
	}
}

// The start was in the gap, so the die before it is no longer waiting.
func TestReview15CrashAndRestartInTheGap(t *testing.T) {
	r := newNotifierRun(t)
	r.ev("die", "web", "exitCode", "1").at(5 * time.Second)
	r.out = append(r.out, r.n.reconcile([]dockerContainerSummary{{ID: strings.Repeat("e", 64), Names: []string{"/web"}, State: "running", Status: "Up 2 seconds"}}, r.now, r.ok)...)
	r.at(80 * time.Second).tick()
	r.want()
}

func TestReview15StoppedWhileUnhealthyIsClosed(t *testing.T) {
	r := newNotifierRun(t)
	r.ev("health_status: unhealthy", "web")
	r.at(time.Minute).ev("kill", "web", "signal", "15").ev("die", "web", "exitCode", "0").ev("stop", "web")
	r.at(30 * time.Second).tick()
	if ended := r.n.takeEnded(); len(ended) != 0 {
		t.Fatalf("closed within the grace period: %v", ended)
	}
	r.at(2 * time.Minute).tick()
	if ended := r.n.takeEnded(); len(ended) != 1 {
		t.Fatalf("ended = %v", ended)
	}
}

// "-ls290" is a build number: the release itself says it is stable.
func TestReview15BuildNumberIsNoPrerelease(t *testing.T) {
	changelogGitHub(t, 200, map[string]string{"Content-Type": "application/json"}, `[
 {"tag_name":"develop-4.0.17.3000-ls20","prerelease":true},
 {"tag_name":"4.0.16.2944-ls291"},
 {"tag_name":"develop-4.0.17.2990-ls19","prerelease":true},
 {"tag_name":"4.0.15.2941-ls290"}]`)
	const current = "4.0.15.2941-ls290"
	all, _ := fetchGithubReleases(context.Background(), "linuxserver", "review15", current, time.Time{})
	if got := releasesBetween(all, current); len(got) != 1 || got[0].Tag != "4.0.16.2944-ls291" {
		t.Fatalf("releases = %+v", got)
	}
}

func TestReview15EnvFileOnce(t *testing.T) {
	src := "services:\n  web:\n    env_file: [./.env, \"app.${STAGE}.env\", ../x.env]\n"
	if got := composeEnvFilesIn([]byte(src), "/w"); strings.Join(got, " ") != "/w/.env /w/../x.env" {
		t.Fatalf("files = %v", got)
	}
}

// Pull and Up takes the "update available" badge along.
func TestReview15ComposeUpdateClearsTheBadge(t *testing.T) {
	f, _, _, router := composeExtFixture(t)
	ref := f.containers[composeExtWebID].Image
	store := dockerUpdateStore{CheckedAt: 1, Images: map[string]*dockerImageUpdate{
		ref: {Status: "available", RemoteDigest: "sha256:r", LocalDigest: "sha256:l", CheckedAt: 1}}}
	if err := writeIndentJSONFile(dockerUpdatesFilePath(), store); err != nil {
		t.Fatal(err)
	}
	creates := 0
	f.onCreate = func() {
		if creates++; creates == 3 {
			f.containers[composeExtWebID].ImageID = "sha256:new"
		}
	}
	if code, _, _ := composeRunPost(t, router, "update", "", ""); code != http.StatusOK {
		t.Fatalf("code = %d", code)
	}
	if u := readDockerUpdateStore().Images[ref]; u == nil || u.Status == "available" {
		t.Fatalf("update = %+v", u)
	}
}
