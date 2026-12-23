package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func review3Post(handler http.HandlerFunc, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	handler(rec, httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(body)))
	return rec
}

// A feed-watches.json that cannot be read is never replaced by an empty list.
func TestReview3UnreadableWatchFileIsNotOverwritten(t *testing.T) {
	seen := func(e *watchEnv) int {
		return e.post(e.h.MarkFeedWatchSeen, "/x", fmt.Sprintf(`{"bookmarkUrl":%q}`, e.url)).Code
	}
	add := func(e *watchEnv) int { return e.watch(t, 360).Code }
	for name, write := range map[string]func(*watchEnv) int{"seen": seen, "watch": add} {
		t.Run("damaged/"+name, func(t *testing.T) {
			e := newWatchEnv(t)
			damaged := `{"watches":[{"bookmarkKey":"k","feedUrl":"https://f.example/"}`
			if err := os.WriteFile(feedWatchFilePath(), []byte(damaged), 0o644); err != nil {
				t.Fatal(err)
			}
			write(e)
			if got, _ := os.ReadFile(feedWatchFilePath() + ".broken"); string(got) != damaged {
				t.Errorf("the damaged file was not set aside: %q", got)
			}
		})
		t.Run("unreadable/"+name, func(t *testing.T) {
			if os.Getuid() == 0 {
				t.Skip("root reads everything")
			}
			e := newWatchEnv(t)
			if err := writeFeedWatchFile(FeedWatchFile{Watches: []FeedWatch{{BookmarkKey: "k", FeedURL: "https://f.example/"}}}); err != nil {
				t.Fatal(err)
			}
			_ = os.Chmod(feedWatchFilePath(), 0)
			if code := write(e); code != http.StatusInternalServerError {
				t.Errorf("answered %d, want 500", code)
			}
			_ = os.Chmod(feedWatchFilePath(), 0o644)
			if n := len(readFeedWatchFile().Watches); n != 1 {
				t.Errorf("%d watches left, want 1", n)
			}
		})
	}
}

// The file fails between picking the feeds and storing the answers.
func TestReview3PollKeepsAWatchFileItCannotRead(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root reads everything")
	}
	e := newWatchEnv(t)
	e.watch(t, 360)
	e.srv.set(rssEntry("a", "A", 1), rssEntry("b", "B", 2))
	target := readFeedWatchFile().Watches[0]
	_ = os.Chmod(feedWatchFilePath(), 0)
	polled, news := e.h.runWatchPolls(context.Background(), []FeedWatch{target})
	_ = os.Chmod(feedWatchFilePath(), 0o644)
	if polled != 0 || len(news) != 0 {
		t.Errorf("a round that was not kept announced %d items", len(news))
	}
	if n := len(readFeedWatchFile().Watches); n != 1 {
		t.Errorf("%d watches left, want 1", n)
	}
}

func review3Upgrade(t *testing.T, h *Handlers, revert bool, pageID int, url string) (converted, skipped []httpsUpgradeDone) {
	t.Helper()
	rec := review3Post(h.HTTPSUpgrade, fmt.Sprintf(`{"revert":%v,"items":[{"pageId":%d,"url":%q}]}`, revert, pageID, url))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var out struct{ Converted, Skipped []httpsUpgradeDone }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out.Converted, out.Skipped
}

func TestReview3HTTPSUpgradeNeverDoublesAnAddress(t *testing.T) {
	for _, revert := range []bool{false, true} {
		h := newTestHandlers(t)
		if err := h.store.SaveBookmarksByPage(1, []Bookmark{
			{Name: "Plain", URL: "http://a.example/", CertHost: "a.example"},
			{Name: "Secure", URL: "https://a.example/"},
		}); err != nil {
			t.Fatal(err)
		}
		from := "http://a.example/"
		if revert {
			from = "https://a.example/"
		}
		done, skipped := review3Upgrade(t, h, revert, 1, from)
		if len(done) != 0 || len(skipped) != 1 || skipped[0].From != from {
			t.Errorf("revert=%v: converted %+v, skipped %+v", revert, done, skipped)
		}
		if rows := h.store.GetBookmarksByPage(1); canonicalBookmarkURLKey(rows[0].URL) == canonicalBookmarkURLKey(rows[1].URL) {
			t.Errorf("revert=%v: the address is on the page twice", revert)
		}
	}
}

func TestReview3HTTPSUpgradeCarriesWatchesAndStatusPage(t *testing.T) {
	const plain, secure = "http://a.example/", "https://a.example/"
	plainKey, secureKey := canonicalBookmarkURLKey(plain), canonicalBookmarkURLKey(secure)
	setup := func(t *testing.T) *Handlers {
		h := newTestHandlers(t)
		if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "A", URL: plain, CertHost: "a.example", Monitor: true}}); err != nil {
			t.Fatal(err)
		}
		if err := writeFeedWatchFile(FeedWatchFile{
			Watches: []FeedWatch{{BookmarkKey: plainKey, FeedURL: "https://f.example/", IntervalMinutes: 360}},
			SeenAt:  map[string]int64{plainKey: 42},
		}); err != nil {
			t.Fatal(err)
		}
		if err := writeStatusPage(StatusPageConfig{Groups: []StatusGroup{{Name: "G", Services: []StatusService{{MonitorURL: plain}}}}}); err != nil {
			t.Fatal(err)
		}
		return h
	}
	check := func(t *testing.T, key, url string) {
		t.Helper()
		file := readFeedWatchFile()
		if len(file.Watches) != 1 || file.Watches[0].BookmarkKey != key || file.Watches[0].IntervalMinutes != 360 || len(file.SeenAt) != 1 || file.SeenAt[key] != 42 {
			t.Errorf("watches %+v, seen %v; want them under %s", file.Watches, file.SeenAt, key)
		}
		cfg, _ := readStatusPage()
		// Name equal to the address is what keeps it off the public page.
		if s := cfg.Groups[0].Services[0]; s.MonitorURL != url || s.Name != url {
			t.Errorf("status service %+v, want %s", s, url)
		}
	}
	t.Run("there and back", func(t *testing.T) {
		h := setup(t)
		review3Upgrade(t, h, false, 1, plain)
		check(t, secureKey, secure)
		review3Upgrade(t, h, true, 1, secure)
		check(t, plainKey, plain)
	})
	t.Run("another bookmark keeps the old address", func(t *testing.T) {
		h := setup(t)
		if err := h.store.SaveBookmarksByPage(2, []Bookmark{{Name: "A2", URL: plain, Monitor: true}}); err != nil {
			t.Fatal(err)
		}
		review3Upgrade(t, h, false, 1, plain)
		check(t, plainKey, plain)
	})
	t.Run("a leftover of a deleted bookmark gives way", func(t *testing.T) {
		h := setup(t)
		file := readFeedWatchFile()
		file.Watches = append([]FeedWatch{{BookmarkKey: secureKey, FeedURL: "https://f.example/", IntervalMinutes: 60}}, file.Watches...)
		if err := writeFeedWatchFile(file); err != nil {
			t.Fatal(err)
		}
		review3Upgrade(t, h, false, 1, plain)
		check(t, secureKey, secure)
	})
}

// A shortcut another page took since is not brought back by a restore; one that
// only moves between the restored pages is.
func TestReview3HistoryRestoreLetsGoOfATakenShortcut(t *testing.T) {
	for _, alsoGroup := range []bool{false, true} {
		h := newTestHandlers(t)
		fs := h.store.(*FileStore)
		historyClock(t)
		b := hbm("B", "https://b.example", "work")
		b.Shortcut = "QZ" // none of the example bookmarks has it
		seedHistoryPage(t, fs, hbm("A", "https://a.example", "work"), b)
		const target = 42
		if err := fs.SaveCategoriesByPage(target, []Category{{ID: "inbox", Name: "Inbox"}}); err != nil {
			t.Fatal(err)
		}
		if _, err := fs.MutateBookmarkPagesRevs([]int{hp, target}, func(lists map[int][]Bookmark) (map[int][]Bookmark, error) {
			moved := lists[hp][1]
			moved.Category = "inbox"
			return map[int][]Bookmark{hp: lists[hp][:1], target: append(lists[target], moved)}, nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := fs.RestorePageHistory(hp, historyEntries(fs, hp)[0].ID, alsoGroup, "", nil); err != nil {
			t.Fatal(err)
		}
		want := ""
		if alsoGroup {
			want = "QZ"
		}
		rows := fs.GetBookmarksByPage(hp)
		if len(rows) != 2 || rows[1].Shortcut != want {
			t.Errorf("alsoGroup=%v: restored %+v, want shortcut %q", alsoGroup, rows, want)
		}
	}
}

func TestReview3StreaksAndFirstStartTravel(t *testing.T) {
	h := newTestHandlers(t)
	for _, name := range []string{streaksFileName, firstStartFileName} {
		if err := os.WriteFile(ResolveDataDir()+"/"+name, []byte(`{}`), 0o644); err != nil {
			t.Fatal(err)
		}
		if !backupZipNames(t, h)[name] || !h.isValidImportFilename(name) {
			t.Errorf("%s does not travel with a backup", name)
		}
	}
}

func TestReview3RestoredGlancesHistoryStays(t *testing.T) {
	h := newTestHandlers(t)
	hs := mainHost()
	hs.wipe()
	t.Cleanup(hs.wipe)
	now := time.Now().UnixMilli()
	hs.record(now, map[string]float64{"cpu": 1})
	hs.saveHistory()

	staged := []stagedImportFile{
		{filename: "bookmarks-1.json", content: []byte(`{"page":{"id":1,"name":"Main"},"bookmarks":[]}`)},
		{filename: "glances-history.json", content: []byte(fmt.Sprintf(`{"version":1,"series":{"mem":{"fine":[[%d,5]]}}}`, now))},
		{filename: "glances-incidents.json", content: []byte(`[{"kind":"swap","start":1,"end":2}]`)},
	}
	if _, err := h.applyStagedImport(ResolveDataDir(), staged); err != nil {
		t.Fatal(err)
	}
	hs.saveHistory()
	history, _ := os.ReadFile(hs.historyPath())
	incidents, _ := os.ReadFile(hs.incidentsPath())
	if !strings.Contains(string(history), `"mem"`) || !strings.Contains(string(incidents), "swap") {
		t.Errorf("the restored record was written over: %s %s", history, incidents)
	}

	// An archive without them leaves the record as it is, saved or not.
	hs.record(now+1000, map[string]float64{"load": 1})
	if _, err := h.applyStagedImport(ResolveDataDir(), staged[:1]); err != nil {
		t.Fatal(err)
	}
	if names := strings.Join(hs.seriesNames(), ","); names != "load,mem" {
		t.Errorf("series after a restore without history: %s", names)
	}
}

func TestReview3EntryDatedAheadDoesNotHideOthers(t *testing.T) {
	srv := newWatchFeedServer(t)
	h := newDiscoveryHandlers(t, nil)
	now := time.Now()
	ahead := datedEntry("ahead", "Ahead", now.Add(12*time.Hour))
	srv.set(datedEntry("a", "A", now.Add(-48*time.Hour)), ahead)
	w, err := h.baselineWatch(context.Background(), newWatch(srv.URL))
	if err != nil {
		t.Fatal(err)
	}
	for i, id := range []string{"b", "c"} {
		srv.set(datedEntry("a", "A", now.Add(-48*time.Hour)), ahead,
			datedEntry(id, id, now.Add(time.Duration(i-5)*time.Hour)))
		var news []FeedItem
		w, news = h.pollWatch(context.Background(), w, now)
		if len(news) != 1 || news[0].ID != id {
			t.Fatalf("poll %d gave %+v, want %s", i, news, id)
		}
	}
}

func TestReview3AbandonedCheckIsNoFeedFailure(t *testing.T) {
	e := newWatchEnv(t)
	e.watch(t, 360)
	e.srv.delay = 300 * time.Millisecond
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	e.h.pollWatches(ctx, true)
	if w := readFeedWatchFile().Watches[0]; w.Failures != 0 || w.LastError != "" {
		t.Errorf("an abandoned check counted as a failure: %d %q", w.Failures, w.LastError)
	}
}

func TestReview3ComposeMasksASecretAfterAValuelessFlag(t *testing.T) {
	for _, command := range []string{
		`redis-server --daemonize --requirepass hunter2`,
		`app --verbose --password=hunter2`,
		`app -v --db-password 'hunter2' --tls`,
		`["sh","-c","app --tls --password hunter2"]`,
		`["app","--tls","--password","hunter2"]`,
	} {
		out, masked, _ := redactComposeYAML([]byte("services:\n  a:\n    command: " + command + "\n"))
		if len(masked) != 1 || strings.Contains(string(out), "hunter2") {
			t.Errorf("%s: shown as %s", command, out)
		}
	}
	for _, command := range []string{`app --password --tls`, "app --password --user bob", `"app --password \\\n      --tls"`} {
		if _, masked, _ := redactComposeYAML([]byte("services:\n  a:\n    command: " + command + "\n")); len(masked) != 0 {
			t.Errorf("%s: masked %+v", command, masked)
		}
	}
}

func TestReview3UnknownTrashPositionRestoresLast(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "A", URL: "https://a.example"}, {Name: "B", URL: "https://b.example"}}); err != nil {
		t.Fatal(err)
	}
	if rec := review3Post(h.AddTrashItems, `{"items":[{"pageId":1,"index":-1,"bookmark":{"name":"C","url":"https://c.example"}}]}`); rec.Code != http.StatusOK {
		t.Fatalf("trash: %d %s", rec.Code, rec.Body)
	}
	id := h.store.GetTrashItems()[0].ID
	if rec := review3Post(h.RestoreTrashItem, fmt.Sprintf(`{"id":%q}`, id)); rec.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	if got := bmNames(h.store.GetBookmarksByPage(1)); got != "A,B,C" {
		t.Errorf("restored as %s, want A,B,C", got)
	}
}
