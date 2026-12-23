package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func postTo(h http.HandlerFunc, method, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h(w, httptest.NewRequest(method, "/", strings.NewReader(body)))
	return w
}

func TestResetForgetsThePreviewsInMemory(t *testing.T) {
	h := newTestHandlers(t)
	h.mergePreviewCacheUpdates(map[string]BookmarkPreview{"https://private.example": {Title: "Private", FetchedAt: 9999999999999}})
	if w := postTo(h.ResetAllData, "POST", `{"confirm":true}`); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	h.mergePreviewCacheUpdates(map[string]BookmarkPreview{"https://new.example": {Title: "New", FetchedAt: 9999999999999}})
	h.FlushCaches()
	if d, _ := json.Marshal(readPreviewCacheFile()); strings.Contains(string(d), "Private") {
		t.Fatalf("still on disk after the reset: %s", d)
	}
}

// addressState is what is filed under an address, for the tests below.
func addressState(h *Handlers) (watch, status, link string, quick []string) {
	cfg, _ := readStatusPage()
	s := h.store.GetSettings()
	return readFeedWatchFile().Watches[0].BookmarkKey, cfg.Groups[0].Services[0].MonitorURL,
		s.DockerBookmarkLinks["web"], append(append([]string(nil), s.QuickLaunchAdded...), s.QuickLaunchHidden...)
}

func fileUnderAddress(t *testing.T, h *Handlers, url string) {
	t.Helper()
	if err := writeFeedWatchFile(FeedWatchFile{Watches: []FeedWatch{{BookmarkKey: canonicalBookmarkURLKey(url), FeedURL: "https://f.example/x", IntervalMinutes: 60}}}); err != nil {
		t.Fatal(err)
	}
	cfg, _ := readStatusPage()
	cfg.Groups = []StatusGroup{{Name: "g", Services: []StatusService{{Name: "A", MonitorURL: url}}}}
	if err := writeStatusPage(cfg); err != nil {
		t.Fatal(err)
	}
	addSamples(t, h, canonicalBookmarkURLKey(url), HealthSample{T: time.Now().UnixMilli(), Up: true})
	s := h.store.GetSettings()
	s.AllowLocalBookmarks = true
	s.QuickLaunchAdded, s.QuickLaunchHidden = []string{url}, []string{url}
	s.DockerBookmarkLinks = map[string]string{"web": "1::" + url}
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
}

func TestRepairedAddressTakesEverythingAlongAndBack(t *testing.T) {
	h := newTestHandlers(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "<title>x</title>ok") }))
	defer srv.Close()
	old, moved := srv.URL+"/old", srv.URL+"/new"
	saveRows(t, h, 1, Bookmark{Name: "A", URL: old, Monitor: true})
	fileUnderAddress(t, h, old)

	check := func(step, want string) {
		t.Helper()
		watch, status, link, quick := addressState(h)
		if watch != canonicalBookmarkURLKey(want) || status != want || link != "1::"+want || !reflect.DeepEqual(quick, []string{want, want}) {
			t.Fatalf("%s: watch %s, status %s, link %s, quick %v; want %s", step, watch, status, link, quick, want)
		}
		if len(readHealthHistoryFile().Samples[canonicalBookmarkURLKey(want)]) == 0 {
			t.Fatalf("%s: no uptime under %s", step, want)
		}
	}
	w := postTo(h.AutoHealApply, "POST", fmt.Sprintf(`{"pageId":1,"index":0,"url":%q,"newUrl":%q}`, old, moved))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"carried":true`) {
		t.Fatal(w.Code, w.Body.String())
	}
	check("repair", moved)
	if w := postTo(h.PatchBookmarks, "PATCH", fmt.Sprintf(`{"page":1,"updates":[{"url":%q,"setUrl":%q,"carry":true}]}`, moved, old)); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	check("undo", old)

	// An archived copy is another page: nothing goes along.
	postTo(h.AutoHealApply, "POST", fmt.Sprintf(`{"pageId":1,"index":0,"url":%q,"newUrl":%q,"keepOriginalInNote":true}`, old, moved))
	if h.store.GetBookmarksByPage(1)[0].URL != moved {
		t.Fatal("the archived copy was not applied")
	}
	if watch, status, _, _ := addressState(h); watch != canonicalBookmarkURLKey(old) || status != old {
		t.Fatalf("carried to an archived copy: %s %s", watch, status)
	}
}

func TestHTTPSConversionKeepsQuickLaunchAndContainerLink(t *testing.T) {
	h := newTestHandlers(t)
	saveRows(t, h, 1, Bookmark{Name: "A", URL: "http://a.example/", CertHost: "a.example"})
	saveRows(t, h, 2, Bookmark{Name: "A too", URL: "http://a.example/", CertHost: "a.example"})
	fileUnderAddress(t, h, "http://a.example/")
	postTo(h.HTTPSUpgrade, "POST", `{"items":[{"pageId":1,"url":"http://a.example/"}]}`)
	// Page 2 still has the old address: only page 1's container link moves.
	if _, _, link, quick := addressState(h); link != "1::https://a.example/" || quick[0] != "http://a.example/" {
		t.Fatalf("link %s, quick %v", link, quick)
	}
	postTo(h.HTTPSUpgrade, "POST", `{"items":[{"pageId":2,"url":"http://a.example/"}]}`)
	if _, _, _, quick := addressState(h); !reflect.DeepEqual(quick, []string{"https://a.example/", "https://a.example/"}) {
		t.Fatalf("quick launch %v", quick)
	}
}

func TestEmptiedTodayWordsStayEmpty(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"theme":"dark","smartTodayWorkKeywords":""}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if s := NewStore().GetSettings(); s.SmartTodayWorkKeywords != "" || s.SmartTodayEveningKeywords == "" {
		t.Fatalf("work %q, evening %q", s.SmartTodayWorkKeywords, s.SmartTodayEveningKeywords)
	}
}

func TestHeldFailureOfARemovedContainerIsTold(t *testing.T) {
	f := startFakeDocker(t)
	f.add(fakeContainer{ID: strings.Repeat("a", 64), Name: "kept", State: "running"})
	h := dockerTestHandlers(t)
	sent := notifyTitles(t, h)
	s := h.store.GetSettings()
	s.DockerNotify = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	n := []monitorNotification{containerNotice("down", "backup-job", "backup-job stopped unexpectedly", "exit code 1", time.Now())}
	h.trackOpenAlerts(noticeSourceContainer, n)
	if !h.holdNotices(noticeSourceContainer, n, h.store.GetSettings(), time.Now()) {
		t.Fatal("not held")
	}
	h.flushHeld(context.Background(), time.Now())
	if got := sent(); !strings.Contains(got, "backup-job") {
		t.Fatalf("sent %q", got)
	}
}

func TestOldMonitorAnswerLeavesANewerRecheckAlone(t *testing.T) {
	h := newTestHandlers(t)
	notifyTitles(t, h)
	svc := "https://svc.example.com"
	key := canonicalBookmarkURLKey(svc)
	now := time.Now().UnixMilli()
	saveRows(t, h, 1, Bookmark{Name: "svc", URL: svc, Monitor: true, MonitorIntervalMinutes: 5, LastChecked: now - 10000})
	addSamples(t, h, key, HealthSample{T: now - 600000, Up: true}, HealthSample{T: now - 10000, Up: true})
	late := map[string]HealthScanCache{key: {URL: key, Status: "offline", LastScanned: now - 70000, Error: "Unreachable"}}
	h.mirrorMonitorResultsToBookmarks(late, map[string]PingResult{}, map[string]string{}, nil)
	if b := h.store.GetBookmarksByPage(1)[0]; b.LastError != "" || b.LastChecked != now-10000 {
		t.Fatalf("overwritten: %q %d", b.LastError, b.LastChecked)
	}
	down := func(at int64) int {
		return len(h.pendingMonitorNotifications([]monitorTransition{{key: key, name: "svc", url: svc, reason: "Unreachable", at: at}}))
	}
	if down(now-70000) != 0 || down(now) != 1 {
		t.Fatal("the late failure was announced, or a real one was not")
	}
}

func TestTagRewriteSaysWhichRowAndTheStoredName(t *testing.T) {
	h := newTestHandlers(t)
	saveRows(t, h, 1, Bookmark{Name: "a", URL: "https://dup.example", Tags: []string{"x"}},
		Bookmark{Name: "b", URL: "https://dup.example", Tags: []string{"home", "y"}})
	w := postTo(h.RewriteTag, "POST", `{"from":"home","to":"Home Lab"}`)
	var body struct {
		To      string
		Changed []struct{ Occurrence int }
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.To != "home-lab" || len(body.Changed) != 1 || body.Changed[0].Occurrence != 1 {
		t.Fatalf("%s", w.Body.String())
	}
}
