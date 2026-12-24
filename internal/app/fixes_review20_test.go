package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

/* Fixes from the twentieth code review. */

func review20Do(h http.HandlerFunc, method, path string, body any) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	r := httptest.NewRequest(method, path, bytes.NewReader(raw))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	securityHeaders(h).ServeHTTP(w, r)
	return w
}

func restoreWithWidgets(t *testing.T, fs *FileStore, page int) {
	t.Helper()
	for _, x := range fs.LayoutHistory(page) {
		if len(x.Widgets) > 0 {
			if err := fs.RestoreLayout(page, x.Widgets, x.Order); err != nil {
				t.Fatal(err)
			}
			return
		}
	}
	t.Fatal("no layout with the widget was filed")
}

func TestReview20RestoredLayoutKeepsNewerCopies(t *testing.T) {
	fs := everywhereStore(t)
	id := putEverywhere(t, fs)
	_ = fs.SavePageBlocks(1, []Widget{}, nil)
	w2, _ := widgetOn(t, fs, 2, id)
	w2.Title = "Groceries"
	w2.Config["text"] = "a long new note"
	if err := fs.SavePageBlocks(2, []Widget{w2}, nil); err != nil {
		t.Fatal(err)
	}
	_ = fs.SavePageBlocks(3, []Widget{}, nil)
	restoreWithWidgets(t, fs, 1)
	for _, p := range []int{1, 2} {
		w, ok := widgetOn(t, fs, p, id)
		if !ok || w.Title != "Groceries" || w.Config["text"] != "a long new note" || slices.Contains(w.EverywhereSkip, 1) || !slices.Contains(w.EverywhereSkip, 3) {
			t.Errorf("page %d: %v %q %v skip %v", p, ok, w.Title, w.Config["text"], w.EverywhereSkip)
		}
	}
	if _, ok := widgetOn(t, fs, 3, id); ok {
		t.Error("page 3 took it off and got it back")
	}
}

func TestReview20RestoredLayoutLeavesAPageOnlyWidgetAlone(t *testing.T) {
	fs := everywhereStore(t)
	id := putEverywhere(t, fs)
	_ = fs.SavePageBlocks(1, []Widget{}, nil)
	w2, _ := widgetOn(t, fs, 2, id)
	off := false
	w2.Everywhere = &off
	_ = fs.SavePageBlocks(2, []Widget{w2}, nil)
	restoreWithWidgets(t, fs, 1)
	if w, ok := widgetOn(t, fs, 2, id); !ok || w.everywhereOn() {
		t.Errorf("page 2: %v everywhere %v", ok, w.everywhereOn())
	}
	if _, ok := widgetOn(t, fs, 3, id); ok {
		t.Error("page 3 got a widget nobody put there")
	}
	back, order := fs.GetPageBlocks(1)
	if len(back) != 1 || back[0].everywhereOn() || back[0].ID == id || !slices.ContainsFunc(order, func(b string) bool { return strings.Contains(b, back[0].ID) }) {
		t.Errorf("page 1: %+v order %v", back, order)
	}
}

func TestReview20DeleteTakesTheRowThatWasMeant(t *testing.T) {
	fs := newTestHandlers(t).store.(*FileStore)
	rows := []Bookmark{{Name: "One", URL: "https://app.example/#/one"}, {Name: "Two", URL: "https://app.example/#/two"}, {Name: "Three", URL: "https://app.example/#/two"}}
	for _, c := range []struct {
		del  Bookmark
		gone string
	}{
		{Bookmark{Name: "Two", URL: "https://app.example/#/two"}, "Two"},
		{Bookmark{Name: "Three", URL: "https://app.example/#/two"}, "Three"},
		{Bookmark{Name: "Renamed", URL: "https://app.example/#/two"}, "Two"},
		{Bookmark{Name: "x", URL: "https://app.example"}, "One"},
	} {
		left, ok := fs.removeBookmarkFromSlice(rows, c.del)
		if !ok || len(left) != 2 || slices.ContainsFunc(left, func(b Bookmark) bool { return b.Name == c.gone }) {
			t.Errorf("%v: left %v", c.del, left)
		}
	}
	if left, ok := fs.removeBookmarkFromSlice(rows, Bookmark{URL: "https://other.example"}); ok || len(left) != 3 {
		t.Errorf("nothing to delete: %v %v", ok, left)
	}
}

func TestReview20InternationalNamesAreAskedAsASCII(t *testing.T) {
	oldLookup, oldResolver := tagLookupResolve, net.DefaultResolver
	defer func() { tagLookupResolve, net.DefaultResolver = oldLookup, oldResolver }()
	var asked string
	tagLookupResolve = func(_ context.Context, host string) ([]net.IPAddr, error) {
		asked = host
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	}
	if private, err := tagLookupPrivate(context.Background(), "bücher.de"); private || err != nil || asked != "xn--bcher-kva.de" {
		t.Errorf("tag lookup asked %q: %v %v", asked, private, err)
	}
	if got := normalizePinHost(" BÜCHER.de "); got != "xn--bcher-kva.de" {
		t.Errorf("pinned as %q", got)
	}
}

func TestReview20UnmeasuredChecksAreNoRedDay(t *testing.T) {
	now := time.Date(2026, 12, 24, 12, 0, 0, 0, time.UTC)
	var blind []HealthSample
	for i := range 20 {
		blind = append(blind, NetResult{Class: "icmp", At: now.Add(time.Duration(i-20) * 5 * time.Minute).UnixMilli()}.sample(true))
	}
	if got := monitorDayStates(blind, nil, nil); len(got) != 0 {
		t.Errorf("a day without a measurement: %v", got)
	}
	down := append(blind, HealthSample{T: now.UnixMilli()})
	if got := monitorDayStates(down, nil, nil); got[dayStartMs(now.UnixMilli())] != statusDown {
		t.Errorf("a real failure: %v", got)
	}
}

func TestReview20SecondForwardedHeaderIsRead(t *testing.T) {
	t.Setenv("NEXTDASH_TRUSTED_PROXIES", "192.168.1.2")
	r := httptest.NewRequest("GET", "/s/x", nil)
	r.RemoteAddr = "192.168.1.2:5000"
	r.Header.Add("X-Forwarded-For", "192.168.1.50")
	r.Header.Add("X-Forwarded-For", "203.0.113.9")
	if statusRequestIsHome(r) {
		t.Error("a visitor from outside was taken for one at home")
	}
}

func TestReview20BusyFrontPageDoesNotMakePagesMissing(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	var roots atomic.Int32
	shell := "<html><body>You need to enable JavaScript to run this app.</body></html>"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" && roots.Add(1) == 1 {
			http.Error(w, "slow down", http.StatusTooManyRequests)
			return
		}
		_, _ = w.Write([]byte(shell))
	}))
	defer srv.Close()
	if v := h.hostSoftNotFound(context.Background(), srv.URL+"/app/page"); v.SoftNotFound || !v.Unanswered {
		t.Errorf("verdict %+v", v)
	}
}

func TestReview20PreviewMediaIsDuePerKind(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	hour := time.Now().UnixMilli() - 3600_000
	gone := "/data/" + previewImageDirName + "/gone.png"
	if !previewMediaFetchDue(BookmarkPreview{ImageSource: "https://a.example/x.png", Image: gone, ImageFetchedAt: hour}) {
		t.Error("an evicted picture waits a week")
	}
	srv := httptest.NewServer(http.NotFoundHandler())
	defer srv.Close()
	run := func(key string, image, icon bool, entry BookmarkPreview) BookmarkPreview {
		h.runPreviewMediaJob(previewMediaJob{key: key, wantImage: image, wantIcon: icon, entry: entry})
		got, _ := h.storedPreview(key)
		return got
	}
	both := BookmarkPreview{FetchedAt: time.Now().UnixMilli(), ImageSource: srv.URL + "/i.png", IconSource: srv.URL + "/c.png"}
	if got := run("off", false, true, both); !previewMediaFetchDue(got) {
		t.Error("a picture that was never tried is not due")
	}
	both.Image = gone
	if got := run("on", true, true, both); previewMediaFetchDue(got) || got.Image != "" {
		t.Errorf("a source that fails is asked again at every hover: %+v", got)
	}
}

func TestReview20FTPBannerWithFreeText(t *testing.T) {
	for _, greeting := range []string{"220-Welcome\r\n This is a banner\r\n220 ready\r\n", "220-Welcome\r\n\r\n211 users today\r\n220 ready\r\n", "220 ready\r\n"} {
		a, b := net.Pipe()
		sent := make(chan string, 1)
		go func() {
			_, _ = b.Write([]byte(greeting))
			buf := make([]byte, 100)
			n, _ := b.Read(buf)
			sent <- string(buf[:n])
			_, _ = b.Write([]byte("234 go\r\n"))
		}()
		_ = a.SetDeadline(time.Now().Add(2 * time.Second))
		if _, err := netStartTLS(a, starttlsFTP); err != nil {
			t.Errorf("%q: %v", greeting, err)
		}
		_ = a.Close()
		_ = b.Close()
		if got := <-sent; !strings.HasPrefix(got, "AUTH") {
			t.Errorf("%q: sent %q", greeting, got)
		}
	}
}

func TestReview20ReadBeforeAnActionIsNotKept(t *testing.T) {
	mediaForgetAll()
	h := newTestHandlers(t)
	spec := mediaSpec{Service: "seerr", Fingerprint: "f", TTL: 5 * time.Minute}
	answer := func(title string) (MediaResult, map[mediaImageRef]bool, error) {
		return MediaResult{Items: []MediaItem{{ID: "r1", Title: title}}}, map[mediaImageRef]bool{{Item: title}: true}, nil
	}
	fresh := func(context.Context, func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error) {
		return answer("approved")
	}
	read, release, done := make(chan bool), make(chan bool), make(chan bool)
	go func() {
		h.mediaAnswer(context.Background(), 1, "w", spec, func(context.Context, func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error) {
			close(read)
			<-release
			return answer("pending")
		}, false)
		close(done)
	}()
	<-read
	mediaForget("seerr", 1, "w")
	h.mediaAnswer(context.Background(), 1, "w", spec, fresh, false)
	close(release)
	<-done
	if got := h.mediaAnswer(context.Background(), 1, "w", spec, fresh, false); got.Items[0].Title != "approved" {
		t.Errorf("the old state came back: %q", got.Items[0].Title)
	}
	if _, _, ok := mediaAllowedImage(mediaCacheKey("seerr", 1, "w"), mediaImageRef{Item: "pending"}); !ok {
		t.Error("the late answer's pictures are refused")
	}
}

func TestReview20MovedAndEditedBookmarkKeepsItsLinks(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	_ = h.store.SavePage(Page{ID: 1, Name: "One"})
	_ = h.store.SavePage(Page{ID: 2, Name: "Two"})
	const from, to, last = "http://192.168.1.5:8989", "http://192.168.1.6:8989", "http://192.168.1.7:8989"
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "Sonarr", URL: from, Monitor: true}, {Name: "Other", URL: "http://192.168.1.9"}}); err != nil {
		t.Fatal(err)
	}
	_ = h.store.SaveBookmarksByPage(2, []Bookmark{})
	_ = h.updateSettings(func(s *Settings) {
		s.DockerBookmarkLinks = map[string]string{"tv": "1::" + from, "other": "1::http://192.168.1.9"}
	})
	_ = writeStatusPage(StatusPageConfig{Enabled: true, Groups: []StatusGroup{{ID: "g", Name: "G", Services: []StatusService{{ID: "s", Name: "Sonarr", MonitorURL: from}}}}})
	_ = writeFeedWatchFile(FeedWatchFile{Watches: []FeedWatch{{BookmarkKey: canonicalBookmarkURLKey(from), FeedURL: from + "/feed", IntervalMinutes: 60}}})
	check := func(step string, r *httptest.ResponseRecorder, page int, url string) {
		t.Helper()
		if r.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", step, r.Code, r.Body)
		}
		links := h.store.GetSettings().DockerBookmarkLinks
		if want := fmt.Sprintf("%d::%s", page, url); links["tv"] != want || links["other"] != "1::http://192.168.1.9" {
			t.Errorf("%s: links %v, want %s", step, links, want)
		}
		cfg, _ := readStatusPage()
		if got := cfg.Groups[0].Services[0].MonitorURL; got != url {
			t.Errorf("%s: status page %s", step, got)
		}
		if got := readFeedWatchFile().Watches[0].BookmarkKey; got != canonicalBookmarkURLKey(url) {
			t.Errorf("%s: feed %s", step, got)
		}
		if r.Header().Get("X-NextDash-Moved-Addresses") != "1" {
			t.Errorf("%s: the page is not told", step)
		}
	}
	check("move", review20Do(h.MoveBookmarks, "POST", "/api/bookmarks/move", map[string]any{"toPage": 2, "items": []any{map[string]any{"pageId": 1, "url": from}}}), 2, from)
	check("edit", review20Do(h.PatchBookmarks, "PATCH", "/api/bookmarks", map[string]any{"page": 2, "updates": []any{map[string]any{"url": from, "setUrl": to}}}), 2, to)
	rows := h.store.GetBookmarksByPage(2)
	rows[0].URL = last
	check("page save", review20Do(h.SaveBookmarks, "POST", "/api/bookmarks?page=2", rows), 2, last)
	check("add with a new address", review20Do(h.AddBookmark, "POST", "/api/bookmarks/add", map[string]any{"page": 1, "bookmark": map[string]any{"name": "Sonarr", "url": to, "monitor": true},
		"allowDuplicate": true, "movedFrom": last, "movedFromPage": 2}), 1, to)

	// A copy that stays keeps its own link.
	_ = h.store.SaveBookmarksByPage(2, []Bookmark{{Name: "Copy", URL: "http://192.168.1.9"}})
	r := review20Do(h.PatchBookmarks, "PATCH", "/api/bookmarks", map[string]any{"page": 2, "updates": []any{map[string]any{"url": "http://192.168.1.9", "setUrl": "http://192.168.1.10"}}})
	if got := h.store.GetSettings().DockerBookmarkLinks["other"]; r.Code != http.StatusOK || got != "1::http://192.168.1.9" {
		t.Errorf("the other page's link went along: %s", got)
	}
}

func TestReview20EmptyFeedForgetsNothing(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	var items strings.Builder
	for i := range 100 {
		fmt.Fprintf(&items, `<item><guid>g%d</guid><title>t%d</title><link>https://e.example/%d</link></item>`, i, i, i)
	}
	var empty atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		body := items.String()
		if empty.Load() {
			body = ""
		}
		_, _ = fmt.Fprint(w, `<rss><channel><title>x</title>`+body+`</channel></rss>`)
	}))
	defer srv.Close()
	w, err := h.baselineWatch(context.Background(), FeedWatch{FeedURL: srv.URL})
	if err != nil {
		t.Fatal(err)
	}
	recent := len(w.Recent)
	empty.Store(true)
	w, _ = h.pollWatch(context.Background(), w, time.Now())
	if w.Failures != 0 || len(w.Recent) != recent {
		t.Errorf("after the empty read: %d failures, %d recent", w.Failures, len(w.Recent))
	}
	empty.Store(false)
	if _, news := h.pollWatch(context.Background(), w, time.Now()); len(news) != 0 {
		t.Errorf("%d old items came back as news", len(news))
	}
}

func TestReview20EveryBookmarkChangeReachesAWebhook(t *testing.T) {
	h, first, work := importTestInstall(t)
	defer webhookAllowLocalForTest(true)()
	webhookOutboundLimiter.reset()
	sink := newWebhookSink(t)
	saveWebhookEndpoint("a", WebhookEndpoint{URL: sink.srv.URL, Enabled: true})
	seen := 0
	step := func(name, want string, code int) {
		t.Helper()
		types, _ := sink.settle()
		if got := types[seen:]; code != http.StatusOK || !reflect.DeepEqual(got, []string{want}) {
			t.Errorf("%s: %d %v, want one %s", name, code, got, want)
		}
		seen = len(types)
	}
	_, _ = h.store.MutateBookmarksOnPageRevs(first, func([]Bookmark) ([]Bookmark, error) {
		return []Bookmark{{Name: "a", URL: "http://a.example/", CertHost: "a.example"}, {Name: "d", URL: "https://d.example/"}}, nil
	})
	_, _ = h.store.MutateBookmarksOnPageRevs(work, func([]Bookmark) ([]Bookmark, error) {
		return []Bookmark{{Name: "d2", URL: "https://d.example/"}}, nil
	})
	step("https upgrade", "bookmark.updated", review19Do(h.HTTPSUpgrade, "POST", fmt.Sprintf(`{"items":[{"pageId":%d,"url":"http://a.example/"}]}`, first)).Code)
	step("merge", "bookmark.deleted", review19Do(h.MergeDuplicates, "POST", fmt.Sprintf(`{"targetPageId":%d,"targetIndex":1,"sourcePageIds":[%d],"sourceIndices":[0]}`, first, work)).Code)
	var item discoveryAddItem
	item.App.Name, item.App.URL = "jelly", "https://jelly.example/"
	if _, _, err := h.addDiscoveredBookmarks(context.Background(), &discoveryState{}, first, []discoveryAddItem{item}, true, false); err != nil {
		t.Fatal(err)
	}
	step("discovery", "bookmark.added", http.StatusOK)
	step("delete all", "bookmark.deleted", review19Do(h.DeleteAllBookmarks, "POST", `{"confirm":true}`).Code)
}

func TestReview20ClockAheadDoesNotStopChecks(t *testing.T) {
	h := newTestHandlers(t)
	now := time.Now()
	bm := Bookmark{Name: "a", URL: "https://ex.example", Monitor: true, MonitorIntervalMinutes: 5, Checks: []NetCheck{{ID: "aaaaaaaaaaaa", Type: "tcp", Enabled: true, Port: 443}}}
	if err := h.store.AddBookmarkToPage(1, bm); err != nil {
		t.Fatal(err)
	}
	s := h.store.GetSettings()
	s.NetToolsEnabled = true
	key := canonicalBookmarkURLKey(bm.URL)
	ahead := HealthSample{T: now.Add(48 * time.Hour).UnixMilli(), Up: true}
	history := map[string][]HealthSample{key: {ahead}, "net:aaaaaaaaaaaa": {ahead}}
	net, _ := h.dueNetChecks(now, history, s)
	monitors, _, _ := h.dueMonitorTargetsWithHistory(now, history)
	if len(net) != 1 || len(monitors) != 1 {
		t.Errorf("due: %d network checks, %d monitors", len(net), len(monitors))
	}
	recent, old := HealthSample{T: now.UnixMilli(), Up: true}, HealthSample{T: now.Add(-3 * time.Hour).UnixMilli(), Up: true}
	prune := func(samples ...HealthSample) int {
		return len(pruneHealthHistory(HealthHistoryFile{Samples: map[string][]HealthSample{key: samples}}, nil, now).Samples[key])
	}
	if got := prune(recent, ahead); got != 1 {
		t.Errorf("with a check from now: %d kept, want 1", got)
	}
	// Just started with the clock in the past: the history is the real one.
	if got := prune(old, ahead); got != 2 {
		t.Errorf("without a recent check: %d kept, want 2", got)
	}
}

func TestReview20InternetChecksDoNotCrowdOutHome(t *testing.T) {
	h := newTestHandlers(t)
	now := time.Now()
	s := h.store.GetSettings()
	s.NetToolsEnabled = true
	history := map[string][]HealthSample{}
	for i := range 31 {
		id, url, at := fmt.Sprintf("%012x", i+1), fmt.Sprintf("https://h%d.example.com", i), now.Add(-3*time.Hour)
		if i == 30 {
			url, at = "http://192.168.1.9", now.Add(-40*time.Minute)
		}
		if err := h.store.AddBookmarkToPage(1, Bookmark{Name: id, URL: url, Checks: []NetCheck{{ID: id, Type: "tcp", Enabled: true, Port: 80, IntervalMinutes: 5}}}); err != nil {
			t.Fatal(err)
		}
		history["net:"+id] = []HealthSample{{T: at.UnixMilli(), Up: true}}
	}
	due, _ := h.dueNetChecks(now, history, s)
	if len(due) != netMaxPerTick+1 || !slices.ContainsFunc(due, func(d netDue) bool { return d.host == "192.168.1.9" }) {
		t.Errorf("%d due, home missing", len(due))
	}
}

func TestReview20SabnzbdRefusalIsToldApart(t *testing.T) {
	mediaForgetAll()
	h := newTestHandlers(t)
	var status atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{"status": %v}`, status.Load())
	}))
	defer srv.Close()
	spec := sabTestSpec(t, h, newFakeSABnzbd(t), sabTestKey, nil)
	req := widgetActionRequest{Target: "x1", Widget: Widget{Type: WidgetTypeSABnzbd, Config: map[string]any{"server": srv.URL, "credentialId": spec.CredentialID}}}
	if _, err := sabnzbdSwitch("pause")(context.Background(), h, req); err == nil {
		t.Error("a refused pause was reported as done")
	}
	status.Store(true)
	if _, err := sabnzbdSwitch("pause")(context.Background(), h, req); err != nil {
		t.Errorf("a pause that worked: %v", err)
	}
}

func TestReview20LinkedContainerIconIsSteady(t *testing.T) {
	h := newTestHandlers(t)
	x := loadFixtureIndex(t)
	const u = "http://192.168.1.10:8989/"
	name := func(links map[string]string) string {
		_ = h.updateSettings(func(s *Settings) { s.DockerBookmarkLinks = links })
		if e := h.newBookmarkIconMatcher(context.Background(), x).match(u); e != nil {
			return e.Name
		}
		return ""
	}
	want := name(map[string]string{"sonarr": "1::" + u})
	if want == "" {
		t.Fatal("no icon for a plain link")
	}
	if got := name(map[string]string{"d_0123456789ab::sonarr": "1::" + u}); got != want {
		t.Errorf("on another server: %q, want %q", got, want)
	}
	seen := map[string]bool{}
	for range 60 {
		seen[name(map[string]string{"sonarr": "1::" + u, "plex": "1::" + u})] = true
	}
	if len(seen) != 1 {
		t.Errorf("two containers on one address: %v", seen)
	}
}

func TestReview20OneDiskIsCountedOnce(t *testing.T) {
	dir := t.TempDir()
	one := readDisks([]string{dir}, nil)
	two := readDisks([]string{dir, filepath.Dir(dir)}, nil)
	if one.TotalBytes == 0 || two.TotalBytes != one.TotalBytes || two.Readable != 2 {
		t.Errorf("one folder %d, two folders %d (%d readable)", one.TotalBytes, two.TotalBytes, two.Readable)
	}
}

func TestReview20LargePageCanBeSaved(t *testing.T) {
	h := newTestHandlers(t)
	_ = h.store.SavePage(Page{ID: 1, Name: "One"})
	rows := make([]Bookmark, 3000)
	for i := range rows {
		rows[i] = Bookmark{Name: fmt.Sprintf("n%d", i), URL: fmt.Sprintf("https://e.example/%d", i), Note: strings.Repeat("words ", 300)}
	}
	if r := review20Do(h.SaveBookmarks, "POST", "/api/bookmarks?page=1", rows); r.Code != http.StatusOK {
		t.Errorf("a page of 5 MB: %d %s", r.Code, r.Body)
	}
	req := httptest.NewRequest("POST", "/api/bookmarks?page=1", strings.NewReader(`[{"name":"`+strings.Repeat("a", 2000)+`"}]`))
	rec := httptest.NewRecorder()
	req.Body = http.MaxBytesReader(rec, req.Body, 100)
	if h.SaveBookmarks(rec, req); rec.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("too large: %d %s", rec.Code, rec.Body)
	}
}
