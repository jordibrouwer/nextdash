package app

import (
	"context"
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

// An explicit empty value clears a private setting; an absent one keeps it.
func TestWithheldWidgetKeyExplicitEmptyClears(t *testing.T) {
	h := newTestHandlers(t)
	s := callBlocks(t, h, http.MethodPut, `{"widgets":[{"type":"custom","title":"x","config":{"url":"http://10.0.0.2/a","credentialId":"c1"}}]}`)
	id := s.Widgets[0].ID
	save := func(config string) map[string]any {
		return callBlocks(t, h, http.MethodPut, `{"widgets":[{"id":"`+id+`","type":"custom","title":"x","config":`+config+`}]}`).Widgets[0].Config
	}
	if got := save(`{"url":"http://10.0.0.2/a"}`); got["credentialId"] != "c1" {
		t.Fatalf("absent key did not keep the stored value: %v", got)
	}
	if got := save(`{"url":"http://10.0.0.2/a","credentialId":""}`); got["credentialId"] != nil {
		t.Fatalf("empty value did not clear: %v", got)
	}
}

func TestMediaBeatDoesNotFindItsOwnEntry(t *testing.T) {
	h := newTestHandlers(t)
	mediaForgetAll()
	n := 0
	fetch := func(context.Context, func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error) {
		n++
		return MediaResult{}, nil, nil
	}
	sp := mediaSpec{Service: "zz", Fingerprint: "f", TTL: 500 * time.Millisecond}
	h.mediaAnswer(context.Background(), 1, "beat", sp, fetch, false)
	h.mediaAnswer(context.Background(), 1, "beat", sp, fetch, false)
	time.Sleep(450 * time.Millisecond) // a beat that lands a little early
	h.mediaAnswer(context.Background(), 1, "beat", sp, fetch, false)
	if n != 2 {
		t.Fatalf("fetches = %d, want 2", n)
	}
}

func TestOversizeFeedKeepsWholeEntries(t *testing.T) {
	feed := func(size int) []byte {
		var b strings.Builder
		b.WriteString(`<?xml version="1.0"?><rss version="2.0"><channel><title>Pod</title>`)
		for i := 0; b.Len() < size; i++ {
			fmt.Fprintf(&b, `<item><title>Ep %d</title><link>https://e.com/%d</link><description>%s</description></item>`, i, i, strings.Repeat("x", 1000))
		}
		return []byte(b.String())
	}
	for _, cap := range []int{feedMaxBytes, feedDiscoverMaxBytes} {
		_, items, err := parseFeedItems(feed(cap + 2000)[:cap], "https://e.com/f")
		if err != nil || len(items) < 100 || items[len(items)-1].Link == "" {
			t.Fatalf("cap %d: items=%d err=%v", cap, len(items), err)
		}
	}
	if items, errText := parseRSSItems(feed(rssMaxBody + 2000)[:rssMaxBody]); errText != "" || len(items) == 0 {
		t.Fatalf("rss tile: items=%d err=%q", len(items), errText)
	}
	// Broken below the cap is still not a feed.
	if _, _, err := parseFeedItems(feed(5000)[:4000], "https://e.com/f"); err == nil {
		t.Fatal("a truncated small feed was accepted")
	}
}

func TestRSSTileResolvesRelativeLinks(t *testing.T) {
	raw := []byte(`<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>One</title><link href="/posts/one"/></entry><entry><title>Two</title><link href="javascript:alert(1)"/></entry></feed>`)
	items, _ := parseRSSItemsAt(raw, "https://e.com/blog/feed.xml")
	if len(items) != 1 || items[0].Link != "https://e.com/posts/one" {
		t.Fatalf("%+v", items)
	}
}

func TestMetaContentKeepsApostrophes(t *testing.T) {
	for doc, want := range map[string]string{
		`<meta property="og:site_name" content="Tom's Hardware">`: "Tom's Hardware",
		`<meta content="Tom's Hardware" property="og:site_name">`: "Tom's Hardware",
		`<meta property='og:site_name' content='The "A" list'>`:   `The "A" list`,
		`<meta content='The "A" list' property='og:site_name'>`:   `The "A" list`,
	} {
		if got := metaContent(doc, "property", "og:site_name"); got != want {
			t.Errorf("%s: %q", doc, got)
		}
	}
}

func TestNeverRunSceneCanBeStarted(t *testing.T) {
	h := newTestHandlers(t)
	fake := newFakeHomeAssistant(t)
	fake.states = []byte(`[{"entity_id":"scene.new","state":"unknown","attributes":{}},{"entity_id":"scene.gone","state":"unavailable","attributes":{}}]`)
	spec := haTestSpec(t, h, fake, map[string]any{"entities": []any{"scene.new", "scene.gone"}})
	res, err := h.fetchHomeAssistant(context.Background(), spec)
	if err != nil || len(res.Items) != 2 {
		t.Fatalf("%+v %v", res.Items, err)
	}
	for _, i := range res.Items {
		if wantRun := i.ID == "scene.new"; (i.Control == "run") != wantRun || i.Unavailable == wantRun {
			t.Errorf("%s control=%q unavailable=%v", i.ID, i.Control, i.Unavailable)
		}
	}
}

func TestAdoptSetIconFallsBackToPNG(t *testing.T) {
	h := newTestHandlers(t)
	dataDir := ResolveDataDir()
	mirror := filepath.Join(dataDir, iconSetsDirName)
	_ = os.MkdirAll(mirror, 0o755)
	for _, name := range []string{"index-dashboard-icons.json", "index-selfhst.json"} {
		b, _ := os.ReadFile(filepath.Join("testdata/icon-sets", name))
		_ = os.WriteFile(filepath.Join(mirror, name), b, 0o644)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/homarr-labs/dashboard-icons/svg/jellyseerr.svg":
			_, _ = w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,AAAA"/></svg>`))
		case "/homarr-labs/dashboard-icons/png/jellyseerr.png":
			_, _ = w.Write(templateTestPNG)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	old := iconSetsCDNBase
	iconSetsCDNBase = srv.URL + "/"
	t.Cleanup(func() { iconSetsCDNBase = old; resetIconSetsForTest() })
	resetIconSetsForTest()
	loadIconSetsFromDisk()
	rec := httptest.NewRecorder()
	h.IconSetsAdoptHandler(rec, httptest.NewRequest(http.MethodPost, "/api/icon-sets/adopt", strings.NewReader(`{"set":"dashboard-icons","name":"jellyseerr"}`)))
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "jellyseerr.png") {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestCalendarFeedWebcalAndStaleEvents(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	down := false
	ics := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Dentist\r\nDTSTART:" +
		time.Now().Add(48*time.Hour).UTC().Format("20060102T150405Z") + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(ics))
	}))
	defer srv.Close()
	// The TLS test server is not trusted by the client, so webcal is checked
	// by what the failure says: the address got as far as being requested.
	_, errText := h.fetchCalendarFeed(context.Background(), "webcal://"+strings.TrimPrefix(srv.URL, "https://"))
	if errText != "no answer from that address" {
		t.Fatalf("webcal: %q", errText)
	}

	plain := httptest.NewServer(srv.Config.Handler)
	defer plain.Close()
	events, errText := h.calendarFeed(context.Background(), plain.URL, true)
	if errText != "" || len(events) != 1 {
		t.Fatalf("first read: %d %q", len(events), errText)
	}
	down = true
	for range 2 {
		events, errText = h.calendarFeed(context.Background(), plain.URL, true)
		if errText != "" || len(events) != 1 {
			t.Fatalf("after a failed read: %d %q", len(events), errText)
		}
	}
}
