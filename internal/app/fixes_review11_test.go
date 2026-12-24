package app

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Regressions from the eleventh code review.

// ---- The store ----

func TestReview11AddressAfterTheHashIsAnEdit(t *testing.T) {
	fs := newTestHandlers(t).store.(*FileStore)
	if err := fs.SavePage(Page{ID: 3, Name: "p"}); err != nil {
		t.Fatal(err)
	}
	if err := fs.SaveBookmarksByPage(3, []Bookmark{
		{Name: "g", URL: "http://nas.lan:3000/#/dash/1"},
		{Name: "n", URL: "https://b.example/", Icon: "b.png", IconFetched: true},
	}); err != nil {
		t.Fatal(err)
	}
	for name, edit := range map[string]func([]Bookmark){
		"address": func(b []Bookmark) { b[0].URL = "http://nas.lan:3000/#/dash/2" },
		"letter":  func(b []Bookmark) { b[1].Icon, b[1].IconFetched, b[1].IconMode = "", false, "letter" },
	} {
		rev, data, stale := fs.PageRev(3), fs.GetDataRevision(), fs.GetBookmarksByPage(3)
		if _, err := fs.MutateBookmarksOnPageRevs(3, func(b []Bookmark) ([]Bookmark, error) {
			edit(b)
			return b, nil
		}); err != nil {
			t.Fatal(err)
		}
		if fs.PageRev(3) == rev || fs.GetDataRevision() == data {
			t.Errorf("%s: the revision did not move", name)
		}
		if _, _, err := fs.SaveBookmarksByPageCarryingAt(3, stale, carryServerOwnedBookmarkFields, rev); err == nil {
			t.Errorf("%s: an older list was saved over it", name)
		}
	}
}

func TestReview11PatchedTagsCountAsAnEdit(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	if err := fs.SavePage(Page{ID: 3, Name: "p"}); err != nil {
		t.Fatal(err)
	}
	for patch, edited := range map[string]bool{
		`"addTags":["x"]`:       true,
		`"note":"hi"`:           true,
		`"addTags":["had"]`:     false,
		`"previewTitle":"seen"`: false,
	} {
		if err := fs.SaveBookmarksByPage(3, []Bookmark{{Name: "g", URL: "https://a.example/", Tags: []string{"had"}}}); err != nil {
			t.Fatal(err)
		}
		if err := fs.MutateBookmarksOnPage(3, func(b []Bookmark) ([]Bookmark, error) {
			b[0].UpdatedAt = 1000
			return b, nil
		}); err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		h.PatchBookmarks(rec, httptest.NewRequest(http.MethodPatch, "/api/bookmarks",
			strings.NewReader(`{"page":3,"updates":[{"url":"https://a.example/",`+patch+`}]}`)))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", patch, rec.Code, rec.Body)
		}
		if got := fs.GetBookmarksByPage(3)[0].UpdatedAt != 1000; got != edited {
			t.Errorf("%s: edited %v, want %v", patch, got, edited)
		}
	}
}

// ---- Health ----

func review11Write(t *testing.T, dir, name, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestReview11MoveOntoAMonitoredAddressKeepsTheRecordsApart(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	review11Write(t, dir, "pages.json", `[{"id":1,"name":"P1"},{"id":2,"name":"P2"}]`)
	review11Write(t, dir, "bookmarks-1.json", `{"id":1,"bookmarks":[{"name":"Old","url":"https://new.example","monitor":true}]}`)
	review11Write(t, dir, "bookmarks-2.json", `{"id":2,"bookmarks":[{"name":"New","url":"https://new.example","monitor":true}]}`)
	now := time.Now()
	a, b := canonicalBookmarkURLKey("https://old.example"), canonicalBookmarkURLKey("https://new.example")
	samples := map[string][]HealthSample{}
	for i := 1; i <= 20; i++ {
		at := now.Add(-time.Duration(i) * 5 * time.Minute).UnixMilli()
		samples[a] = append(samples[a], HealthSample{T: at + 60000, Up: false})
		samples[b] = append(samples[b], HealthSample{T: at, Up: true})
	}
	h.appendHealthSamples(samples)
	uptime := func(key string) float64 {
		return buildMonitorStats(h.healthHistoryFor(key), 5, now).Uptime24h.Ratio
	}
	h.carryMovedAddresses([]httpsUpgradeDone{{PageID: 1, From: "https://old.example", To: "https://new.example"}})
	if got := uptime(b); got != 1 {
		t.Errorf("the site that was always up reads %.2f", got)
	}
	// The sweep drops the address no bookmark has.
	h.healthHistoryMu.Lock()
	file, err := readHealthHistoryForWrite()
	if err != nil {
		t.Fatal(err)
	}
	delete(file.Samples, a)
	if err := writeHealthHistoryFile(file); err != nil {
		t.Fatal(err)
	}
	h.healthHistoryMu.Unlock()
	review11Write(t, dir, "bookmarks-1.json", `{"id":1,"bookmarks":[{"name":"Old","url":"https://old.example","monitor":true}]}`)
	h.carryMovedAddresses([]httpsUpgradeDone{{PageID: 1, From: "https://new.example", To: "https://old.example"}})
	if n := len(h.healthHistoryFor(a)); n != 20 || uptime(a) != 0 || uptime(b) != 1 {
		t.Errorf("after the undo: %d samples, old %.2f, new %.2f", n, uptime(a), uptime(b))
	}
}

func TestReview11HTTPSOnAnotherPortIsNoCandidate(t *testing.T) {
	secure := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) }))
	defer secure.Close()
	plain := httptest.NewServer(http.RedirectHandler(secure.URL, http.StatusFound))
	defer plain.Close()
	h, _ := healthRecheckTestHandlers(t, `{"allowLocalBookmarks":true,"detectSoftNotFound":false}`)
	r := h.pingURLExpecting(context.Background(), plain.URL, expectation{AllowInsecureTLS: true})
	if r.CertHost != "127.0.0.1" || r.CertPort == "" {
		t.Fatalf("certificate at %q port %q", r.CertHost, r.CertPort)
	}
	bm := Bookmark{URL: "http://127.0.0.1/", CertHost: r.CertHost, CertPort: r.CertPort}
	if got := httpsUpgradeTarget(bm); got != "" {
		t.Errorf("offered %q", got)
	}
	bm.CertPort, bm.CheckURL = "", "https://127.0.0.1/health"
	if got := httpsUpgradeTarget(bm); got != "" {
		t.Errorf("offered %q on another address's check", got)
	}
}

func TestReview11ShortestIntervalCounts(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	review11Write(t, dir, "pages.json", `[{"id":1,"name":"P1"},{"id":2,"name":"P2"}]`)
	review11Write(t, dir, "bookmarks-1.json", `{"id":1,"bookmarks":[{"name":"A","url":"https://a.example","monitor":true,"monitorIntervalMinutes":1440}]}`)
	review11Write(t, dir, "bookmarks-2.json", `{"id":2,"bookmarks":[{"name":"A","url":"https://a.example","monitor":true,"monitorIntervalMinutes":5}]}`)
	now := time.Now()
	h.appendHealthSamples(map[string][]HealthSample{canonicalBookmarkURLKey("https://a.example"): {{T: now.Add(-3 * time.Hour).UnixMilli(), Up: true}}})
	if due, _, _ := h.dueMonitorTargets(now); len(due) != 1 {
		t.Errorf("%d due after three hours", len(due))
	}
}

func TestReview11WiderDomainWarningSaysNothingTwice(t *testing.T) {
	now := time.Now()
	stored := map[string]HostDomain{}
	r := rdapResult{State: domainStateOK, ExpiresAt: now.Add(50*24*time.Hour + time.Hour).UnixMilli()}
	if recordDomainResult(stored, "a.com", r, nil, now, domainThresholdsFor(Settings{DomainWarnDays: 60}), 0) == nil {
		t.Fatal("no first warning")
	}
	if recordDomainResult(stored, "a.com", r, nil, now, domainThresholdsFor(Settings{DomainWarnDays: 90}), 0) != nil {
		t.Error("warned again")
	}
}

func TestReview11DomainsOutliveAnUnreadablePage(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{"domainExpiry":true}`)
	now := time.Now()
	review11Write(t, dir, "pages.json", `[{"id":1,"name":"P1"}]`)
	review11Write(t, dir, "bookmarks-1.json", `{"id":1,"bookmarks":[{"name":"A","url":"https://example.com","moni`)
	cache, err := readHealthCacheForWrite()
	if err != nil {
		t.Fatal(err)
	}
	cache.Domains = map[string]HostDomain{"example.com": {Domain: "example.com", State: domainStateOK, ExpiresAt: now.Add(20 * 24 * time.Hour).UnixMilli(), CheckedAt: now.UnixMilli(), NotifiedDays: []int{60}}}
	if err := writeHealthCacheFile(cache); err != nil {
		t.Fatal(err)
	}
	h.refreshDomainExpiry(context.Background())
	if len(h.hostDomains()) != 1 {
		t.Error("the domain and its warnings are gone")
	}
}

// ---- Tags ----

func TestReview11RefusalsKeepTheNewest(t *testing.T) {
	list := make([]string, 0, dismissedTagSuggestionsMax+1)
	for i := 0; i < dismissedTagSuggestionsMax; i++ {
		list = append(list, fmt.Sprintf("s%d.com|x", i))
	}
	got := sanitizeDismissedTagSuggestions(append(list, "new.com|y"))
	if len(got) != dismissedTagSuggestionsMax || got[len(got)-1] != "new.com|y" {
		t.Errorf("%d kept, last %s", len(got), got[len(got)-1])
	}
}

func TestReview11TwoCopiesOnAPageRefuseNothing(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{
		{Name: "a", URL: "https://dup.com/a"}, {Name: "b", URL: "https://dup.com/a", Tags: []string{"keep"}}, {Name: "c", URL: "https://c.com/"},
	}); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.PatchBookmarks(rec, httptest.NewRequest(http.MethodPatch, "/api/bookmarks", strings.NewReader(`{"page":1,"updates":[{"url":"https://c.com/","addTags":["q"]}]}`)))
	if got := h.store.GetSettings().DismissedTagSuggestions; rec.Code != http.StatusOK || len(got) != 0 {
		t.Errorf("%d, turned down: %v", rec.Code, got)
	}
}
