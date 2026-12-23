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

// notifyTitles collects the titles sent to a monitor webhook.
func notifyTitles(t *testing.T, h *Handlers) func() string {
	t.Helper()
	var mu sync.Mutex
	var got []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		got = append(got, r.Header.Get("Title"))
		mu.Unlock()
	}))
	t.Cleanup(srv.Close)
	s := h.store.GetSettings()
	s.MonitorNotifyURL = srv.URL
	s.MonitorNotifyRetries = 1
	s.AllowLocalBookmarks = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	return func() string {
		time.Sleep(200 * time.Millisecond)
		mu.Lock()
		defer mu.Unlock()
		return strings.Join(got, " | ")
	}
}

func saveRows(t *testing.T, h *Handlers, page int, rows ...Bookmark) {
	t.Helper()
	if err := h.store.SaveBookmarksByPage(page, rows); err != nil {
		t.Fatal(err)
	}
}

func addSamples(t *testing.T, h *Handlers, key string, samples ...HealthSample) {
	t.Helper()
	if err := h.appendHealthSamples(map[string][]HealthSample{key: samples}); err != nil {
		t.Fatal(err)
	}
}

func TestRetestOlderThanTheMonitorSaysNothing(t *testing.T) {
	h := newTestHandlers(t)
	sent := notifyTitles(t, h)
	svc := "https://svc.example.com"
	saveRows(t, h, 1, Bookmark{Name: "svc", URL: svc, Monitor: true, MonitorIntervalMinutes: 5},
		Bookmark{Name: "slow", URL: "https://slow.example.com", CheckStatus: true})
	key := canonicalBookmarkURLKey(svc)
	h.pingHook = func(_ context.Context, u string, _ expectation) PingResult {
		if u != svc {
			// The monitor sees svc go down while the run is busy here.
			time.Sleep(10 * time.Millisecond)
			now := time.Now().UnixMilli()
			addSamples(t, h, key, HealthSample{T: now, Alerted: true})
			if err := h.store.MutateBookmarksOnPage(1, func(rows []Bookmark) ([]Bookmark, error) {
				setBookmarkCheckResult(&rows[0], now, "Timeout")
				return rows, nil
			}); err != nil {
				t.Error(err)
			}
			if err := h.mergeHealthCacheUpdates(map[string]HealthScanCache{key: {URL: key, Status: "offline", LastScanned: now}}); err != nil {
				t.Error(err)
			}
			time.Sleep(10 * time.Millisecond)
		}
		return PingResult{Status: "online", PingMs: 5}
	}
	if _, err := h.runHealthRetest(context.Background(), true, healthAutoRecheckSource); err != nil {
		t.Fatal(err)
	}
	if got := sent(); got != "" {
		t.Errorf("sent %q during an outage", got)
	}
	if row := h.store.GetBookmarksByPage(1)[0]; row.LastError != "Timeout" {
		t.Errorf("the older answer was written over the row: %q", row.LastError)
	}
	cache, err := readHealthCacheForWrite()
	if err != nil || cache.Cache[key].Status != "offline" {
		t.Errorf("the older answer was written over the cache: %+v %v", cache.Cache[key], err)
	}
}

func TestDamagedPageKeepsItsUptimeHistory(t *testing.T) {
	h := newTestHandlers(t)
	saveRows(t, h, 1, Bookmark{Name: "a", URL: "https://a.example.com"})
	saveRows(t, h, 2, Bookmark{Name: "b", URL: "https://b.example.com"})
	addSamples(t, h, "https://b.example.com", HealthSample{T: time.Now().UnixMilli(), Up: true})
	addSamples(t, h, "https://gone.example.com", HealthSample{T: time.Now().UnixMilli(), Up: true})
	p := filepath.Join(ResolveDataDir(), "bookmarks-2.json")
	good, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, good[:len(good)/2], 0o600); err != nil {
		t.Fatal(err)
	}
	h.store = NewStore()
	h.runDueMonitors()
	if len(readHealthHistoryFile().Samples["https://b.example.com"]) != 1 {
		t.Fatal("a page that could not be read lost its history")
	}
	if err := os.WriteFile(p, good, 0o600); err != nil {
		t.Fatal(err)
	}
	h.store = NewStore()
	h.runDueMonitors()
	samples := readHealthHistoryFile().Samples
	if len(samples["https://b.example.com"]) != 1 || len(samples["https://gone.example.com"]) != 0 {
		t.Fatalf("after the repair: %v", samples)
	}
}

func TestTrashedBookmarkKeepsItsUptimeHistory(t *testing.T) {
	h := newTestHandlers(t)
	saveRows(t, h, 1, Bookmark{Name: "z", URL: "https://z.example.com"})
	one := Bookmark{Name: "a", URL: "https://a.example.com", Monitor: true}
	paged := Bookmark{Name: "p", URL: "https://p.example.com", Checks: []NetCheck{{ID: "abcdefabcdef"}}}
	if err := h.store.AddTrashedBookmarks([]TrashedBookmark{{PageID: 1, Bookmark: one},
		{PageID: 7, Kind: "page", TrashedPage: &TrashedPage{Page: Page{ID: 7}, Bookmarks: []Bookmark{paged}}}}); err != nil {
		t.Fatal(err)
	}
	keys := []string{"https://a.example.com", "https://p.example.com", netHistoryKey("abcdefabcdef")}
	for _, key := range keys {
		addSamples(t, h, key, HealthSample{T: time.Now().UnixMilli(), Up: true})
	}
	h.runDueMonitors()
	for _, key := range keys {
		if len(readHealthHistoryFile().Samples[key]) != 1 {
			t.Errorf("%s lost its history in the trash", key)
		}
	}
	if _, err := h.store.EmptyTrash(); err != nil {
		t.Fatal(err)
	}
	h.runDueMonitors()
	if left := readHealthHistoryFile().Samples; len(left) != 0 {
		t.Errorf("kept after the trash was emptied: %v", left)
	}
}

func TestLongOutageIsAnnouncedOnce(t *testing.T) {
	now := time.Now()
	var samples []HealthSample
	for i := maxHealthSamplesPerURL + 1; i > 0; i-- {
		samples = append(samples, HealthSample{T: now.Add(-time.Duration(i) * 5 * time.Minute).UnixMilli()})
	}
	samples[0].Alerted = true
	samples[1].Maint = true
	kept := pruneHealthHistory(HealthHistoryFile{Samples: map[string][]HealthSample{"u": samples}}, nil, now).Samples["u"]
	if len(kept) != maxHealthSamplesPerURL || !currentOutageAlerted(withoutMaintenanceSamples(kept)) {
		t.Fatal("the outage reads as not announced once its first sample is dropped")
	}
	// Another outage than the dropped one stays unannounced.
	samples[2].Up = true
	kept = pruneHealthHistory(HealthHistoryFile{Samples: map[string][]HealthSample{"u": samples}}, nil, now).Samples["u"]
	if currentOutageAlerted(kept) {
		t.Fatal("a new outage took over the mark of an old one")
	}
}

func TestLocalCopiesTellCapitalsApart(t *testing.T) {
	h := newTestHandlers(t)
	http1, dns := "https://en.wikipedia.org/wiki/HTTP", "https://en.wikipedia.org/wiki/DNS"
	saveRows(t, h, 1, Bookmark{Name: "HTTP", URL: http1}, Bookmark{Name: "DNS", URL: dns})
	if err := os.MkdirAll(localArchiveDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(localArchiveDir(), localArchiveName(dns, time.Now())), []byte("dns"), 0o600); err != nil {
		t.Fatal(err)
	}
	all := listLocalArchives("")
	h.attachBookmarkNames(all)
	if all[0].BookmarkName != "DNS" || len(capturesOfPage(all, http1)) != 0 || len(capturesOfPage(all, dns)) != 1 {
		t.Fatalf("the copy of DNS is filed under %q", all[0].BookmarkName)
	}
	if n, _ := localCopiesOf(localCopyIndex(), http1); n != 0 {
		t.Errorf("HTTP counts %d copies", n)
	}
	// A copy made before the hash is still found.
	old := []LocalCapture{{URL: "/api/archives/https---en-wikipedia-org-wiki-20260101-000000.html"}}
	if len(capturesOfPage(old, dns)) != 1 {
		t.Error("an older copy is no longer found")
	}
}

// lateSaveStore lets another device add a bookmark right after a page was read.
type lateSaveStore struct {
	Store
	late func()
}

func (s *lateSaveStore) GetBookmarksByPage(id int) []Bookmark {
	rows := s.Store.GetBookmarksByPage(id)
	if late := s.late; late != nil {
		s.late = nil
		late()
	}
	return rows
}

func TestPageReadCarriesTheRevisionOfItsOwnList(t *testing.T) {
	h := newTestHandlers(t)
	saveRows(t, h, 1, Bookmark{Name: "a", URL: "https://a.example.com"})
	store := h.store
	racing := &lateSaveStore{Store: store}
	racing.late = func() {
		if err := store.AddBookmarkToPage(1, Bookmark{Name: "new", URL: "https://new.example.com"}); err != nil {
			t.Error(err)
		}
	}
	h.store = racing
	w := httptest.NewRecorder()
	h.GetBookmarks(w, httptest.NewRequest("GET", "/api/bookmarks?page=1", nil))
	r := httptest.NewRequest("POST", "/api/bookmarks?page=1", strings.NewReader(w.Body.String()))
	r.Header.Set(pageRevHeader, w.Header().Get(pageRevHeader))
	saved := httptest.NewRecorder()
	h.SaveBookmarks(saved, r)
	if saved.Code != http.StatusConflict || len(store.GetBookmarksByPage(1)) != 2 {
		t.Fatalf("save %d, %d bookmarks left", saved.Code, len(store.GetBookmarksByPage(1)))
	}
}

func TestPatchToAnotherCategoryLeavesItsCardAlone(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SaveCategoriesByPage(1, []Category{{ID: "x", Name: "X"}, {ID: "y", Name: "Y"}}); err != nil {
		t.Fatal(err)
	}
	saveRows(t, h, 1, Bookmark{Name: "A", URL: "https://a.example", Category: "x", Featured: true},
		Bookmark{Name: "B", URL: "https://b.example", Category: "y", Featured: true})
	patch := func(fields string) (a, b bool) {
		w := httptest.NewRecorder()
		h.PatchBookmarks(w, httptest.NewRequest("PATCH", "/api/bookmarks",
			strings.NewReader(`{"page":1,"updates":[{"url":"https://a.example","fields":`+fields+`}]}`)))
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
		rows := h.store.GetBookmarksByPage(1)
		return rows[0].Featured, rows[1].Featured
	}
	if a, b := patch(`{"category":"y"}`); a || !b {
		t.Errorf("after the move: A %v, B %v", a, b)
	}
	if a, b := patch(`{"category":"x","featured":true}`); !a || !b {
		t.Errorf("after the undo: A %v, B %v", a, b)
	}
}

func TestUnreadableTrendIsNotSavedOver(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads everything")
	}
	h := newTestHandlers(t)
	var points []HealthTrendPoint
	for i := 60; i > 0; i-- {
		points = append(points, HealthTrendPoint{T: dayStart(time.Now().AddDate(0, 0, -i)), Total: 5})
	}
	if err := writeHealthTrendFile(HealthTrendFile{Points: points}); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(healthTrendFilePath(), 0); err != nil {
		t.Fatal(err)
	}
	h.recordHealthTrend(BookmarkHealthReport{})
	if err := os.Chmod(healthTrendFilePath(), 0o600); err != nil {
		t.Fatal(err)
	}
	if n := len(readHealthTrendFile().Points); n != 60 {
		t.Fatalf("%d points left of 60", n)
	}
}

func TestCustomThemesSurviveACopyWithoutHiddenFiles(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)
	s := NewStore()
	colors := s.GetColors()
	own := colors.Dark
	own.Name = "Mine"
	colors.Custom = map[string]ThemeColors{"theme-abc": own}
	if err := s.SaveColors(colors); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(dir, ".custom-themes-reset-v1")); err != nil {
		t.Fatal(err)
	}
	if n := len(NewStore().GetColors().Custom); n != 1 {
		t.Fatalf("%d custom themes left", n)
	}
}

func TestOlderSettingsFileGetsTheDefaultsOnItsFirstSave(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"theme":"dark","currentPage":1}`), 0o600); err != nil {
		t.Fatal(err)
	}
	h := &Handlers{store: NewStore()}
	w := httptest.NewRecorder()
	h.SaveSettings(w, httptest.NewRequest("POST", "/api/settings", strings.NewReader(`{"theme":"dark"}`)))
	s := h.store.GetSettings()
	if w.Code != 200 || s.BookmarkStaleDays != 90 || s.ConfigBookmarksPageSize != 50 || s.DefaultMonitorIntervalMin != 15 || s.RowTagsMax != 2 {
		t.Fatalf("%d: %d %d %d %d", w.Code, s.BookmarkStaleDays, s.ConfigBookmarksPageSize, s.DefaultMonitorIntervalMin, s.RowTagsMax)
	}
}

func TestQuietSummaryLeavesOutWhatIsNoLongerDown(t *testing.T) {
	h := newTestHandlers(t)
	sent := notifyTitles(t, h)
	now := time.Now()
	s := h.store.GetSettings()
	s.NotifyPausedUntil = now.Add(time.Hour).UnixMilli()
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	maint := Bookmark{Name: "maint", URL: "https://m.example.com", Monitor: true}
	down := Bookmark{Name: "down", URL: "https://x.example.com", Monitor: true}
	saveRows(t, h, 1, maint, down, Bookmark{Name: "deleted", URL: "https://d.example.com", Monitor: true})
	var notices []monitorNotification
	for _, bm := range h.store.GetBookmarksByPage(1) {
		notices = append(notices, monitorNotification{Event: "down", Name: bm.Name, URL: bm.URL, At: now.UnixMilli()})
	}
	h.dispatchMonitorNotifications(context.Background(), notices)
	addSamples(t, h, "https://m.example.com", HealthSample{T: now.UnixMilli(), Up: true, Maint: true})
	addSamples(t, h, "https://x.example.com", HealthSample{T: now.UnixMilli()})
	saveRows(t, h, 1, maint, down)
	quietClock = func() time.Time { return now.Add(2 * time.Hour) }
	defer func() { quietClock = time.Now }()
	h.quietTick(context.Background())
	if got := sent(); !strings.Contains(got, "down is offline") || strings.Contains(got, "|") || strings.Contains(got, "still down") {
		t.Fatalf("sent %q, want only the one that is down", got)
	}
}

func TestEmergencyAddressKeepsWhatIsNotASecret(t *testing.T) {
	for in, want := range map[string]string{
		"https://a.example/#q=a%20b":                  "https://a.example/#q=a%20b",
		"https://a.example/#/view?name=caf%C3%A9":     "https://a.example/#/view?name=caf%C3%A9",
		"https://a.example/#access_token=x&s=%2F":     "https://a.example/#access_token=hidden&s=%2F",
		"https://a.example/?author=tolkien":           "https://a.example/?author=tolkien",
		"https://a.example/?http_auth=x&author_key=y": "https://a.example/?http_auth=hidden&author_key=hidden",
		"https://a.example/?auth=x&authorization=y":   "https://a.example/?auth=hidden&authorization=hidden",
	} {
		if got, _ := emergencyAddress(in); got != want {
			t.Errorf("%s: %s, want %s", in, got, want)
		}
	}
}

func TestLoginTitleWithoutAnAppName(t *testing.T) {
	for in, want := range map[string]string{
		"Sign in to your account": "", "Log in to continue": "", "Inloggen bij uw account": "",
		"Sign in to your account | Contoso": "", "Sign in to Grafana": "Grafana", "Your account": "Your account",
	} {
		if got := cleanPageTitle(in, "Contoso", "contoso.example"); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
}
