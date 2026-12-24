package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Fixes from the fourteenth code review.

// A read that started under the old address must not be kept as the answer for
// the new one.
func TestReview14CustomWidgetAnswerBelongsToItsSettings(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	started, release := make(chan bool, 1), make(chan bool)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/old" {
			started <- true
			<-release
			fmt.Fprint(w, `{"v":"OLD"}`)
			return
		}
		fmt.Fprint(w, `{"v":"NEW"}`)
	}))
	defer srv.Close()
	page := h.store.GetPages()[0].ID
	with := func(path string) []Widget {
		return []Widget{{ID: "w_race", Type: WidgetTypeCustom, Config: map[string]any{
			"url": srv.URL + path, "ttl": 86400, "fields": []any{map[string]any{"path": "v"}}}}}
	}
	if err := h.store.SavePageBlocks(page, with("/old"), nil); err != nil {
		t.Fatal(err)
	}
	get := func() string {
		rec := httptest.NewRecorder()
		h.CustomWidgetHandler(rec, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/widgets/custom?pageId=%d&id=w_race", page), nil))
		return rec.Body.String()
	}
	done := make(chan bool)
	go func() { get(); close(done) }()
	<-started
	if err := h.store.SavePageBlocks(page, with("/new"), nil); err != nil {
		t.Fatal(err)
	}
	h.forgetCustomWidgets(page, with("/new"))
	close(release)
	<-done
	if got := get(); !strings.Contains(got, "NEW") {
		t.Fatalf("the old address's answer is served: %s", got)
	}
}

// A slow failing read keeps the list a faster one brought in meanwhile.
func TestReview14MediaFailureKeepsTheNewerAnswer(t *testing.T) {
	h := newTestHandlers(t)
	mediaForgetAll()
	spec := mediaSpec{Service: "x", Fingerprint: "f", TTL: time.Minute}
	in, release, done := make(chan bool), make(chan bool), make(chan bool)
	go func() {
		defer close(done)
		h.mediaAnswer(context.Background(), 1, "w", spec, func(context.Context, func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error) {
			close(in)
			<-release
			return MediaResult{}, nil, errors.New("timeout")
		}, false)
	}()
	<-in
	good := func(context.Context, func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error) {
		return MediaResult{Items: []MediaItem{{ID: "good"}}}, nil, nil
	}
	h.mediaAnswer(context.Background(), 1, "w", spec, good, false)
	close(release)
	<-done
	if answer := h.mediaAnswer(context.Background(), 1, "w", spec, good, false); len(answer.Items) != 1 {
		t.Fatalf("the list is gone after an older read failed: %+v", answer)
	}
}

// One status shown: what Seerr's filter lets through for another tab does not
// use up the rows, and a partly available request counts as approved.
func TestReview14SeerrOneStatus(t *testing.T) {
	h := newTestHandlers(t)
	fake := newFakeSeerr(t)
	var rows []string
	for i := 40; i > 0; i-- {
		status := 5
		if i <= 10 {
			status = 3
		}
		if i == 1 {
			status = 4
		}
		rows = append(rows, fmt.Sprintf(`{"id":%d,"status":2,"type":"movie","media":{"tmdbId":%d,"status":%d}}`, i, i, status))
	}
	fake.requests = []byte(`{"results":[` + strings.Join(rows, ",") + `]}`)
	spec := seerrTestSpec(t, h, fake, map[string]any{"status": "approved", "rows": float64(20)})
	result, _, err := h.fetchSeerr(context.Background(), spec, testImageURL)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 10 {
		t.Fatalf("%d items, want the 10 approved ones", len(result.Items))
	}
	for _, item := range result.Items {
		if item.LibraryID != "approved" {
			t.Errorf("%s sits under %q, a tab that is not there", item.ID, item.LibraryID)
		}
	}
	if !fake.saw("take=100") {
		t.Error("too few requests were asked for")
	}
}

// The last good list stands in for a day, not for ever.
func TestReview14DeadFeedSaysSo(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	gone := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if gone {
			w.WriteHeader(http.StatusGone)
			return
		}
		fmt.Fprint(w, `<rss><channel><title>B</title><item><title>a</title><link>https://a.example/1</link></item></channel></rss>`)
	}))
	defer srv.Close()
	if items, errText := h.rssFeed(context.Background(), srv.URL, true); len(items) != 1 || errText != "" {
		t.Fatalf("live feed: %v %q", items, errText)
	}
	gone = true
	if items, errText := h.rssFeed(context.Background(), srv.URL, true); len(items) != 1 || errText != "" {
		t.Fatalf("one failure blanked the tile: %v %q", items, errText)
	}
	rssFeedCache.Lock()
	entry := rssFeedCache.at[srv.URL]
	entry.fetched = time.Now().Add(-25 * time.Hour)
	rssFeedCache.at[srv.URL] = entry
	rssFeedCache.Unlock()
	if _, errText := h.rssFeed(context.Background(), srv.URL, true); errText == "" {
		t.Fatal("a feed gone for a day still reads as fine")
	}
}

// Half a list is asked for again soon.
func TestReview14JellystatHalfAnswerIsPartial(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(readBody(r), "Movie") {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		fmt.Fprint(w, `[{"Id":"s1","Name":"Show","Plays":"3"}]`)
	}))
	defer srv.Close()
	if err := saveHealthCredential("widget:w_js", HealthCredential{Headers: map[string]string{"X-Api-Token": "k"}}); err != nil {
		t.Fatal(err)
	}
	spec := jellystatSpecFrom(map[string]any{"server": srv.URL, "credentialId": "widget:w_js", "topics": []string{"items"}})
	result, _, err := h.fetchJellystat(context.Background(), spec, testImageURL)
	if err != nil || !result.Partial {
		t.Fatalf("partial = %v, err = %v", result.Partial, err)
	}
}

// Restoring a layout from before a user was chosen takes that choice off again.
func TestReview14RestoreLayoutDropsALaterChoice(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	page := h.store.GetPages()[0].ID
	with := func(extra map[string]any) []Widget {
		config := map[string]any{"server": "http://jf:8096", "credentialId": "widget:w_jf", "rows": 5}
		for k, v := range extra {
			config[k] = v
		}
		return []Widget{{ID: "w_jf", Type: WidgetTypeJellyfin, Config: config}}
	}
	if err := fs.SavePageBlocks(page, with(nil), nil); err != nil {
		t.Fatal(err)
	}
	if err := fs.savePageBlocks(page, with(map[string]any{"userId": "kid"}), nil, true); err != nil {
		t.Fatal(err)
	}
	snapshot := fs.LayoutHistory(page)[0]
	if err := fs.RestoreLayout(page, snapshot.Widgets, snapshot.Order); err != nil {
		t.Fatal(err)
	}
	now, _ := fs.GetPageBlocks(page)
	if got := now[0].Config["userId"]; got != nil && got != "" {
		t.Fatalf("userId = %v after restoring the layout without it", got)
	}
	// An ordinary save that leaves the key out keeps it.
	if err := fs.SavePageBlocks(page, with(map[string]any{"userId": "kid"}), nil); err != nil {
		t.Fatal(err)
	}
	if err := fs.SavePageBlocks(page, with(nil), nil); err != nil {
		t.Fatal(err)
	}
	now, _ = fs.GetPageBlocks(page)
	if now[0].Config["userId"] != "kid" {
		t.Fatalf("an ordinary save lost userId: %v", now[0].Config)
	}
}

// A queue longer than the hundred lines read is counted whole.
func TestReview14SABnzbdCountsTheWholeQueue(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"queue":{"paused":false,"kbpersec":"10","noofslots_total":130,"slots":[{"nzo_id":"a","filename":"a","status":"Downloading","percentage":"5","mb":"10"}]},"history":{"slots":[]}}`)
	}))
	defer srv.Close()
	if err := saveHealthCredential("widget:w_sab", HealthCredential{Query: map[string]string{"apikey": "k"}}); err != nil {
		t.Fatal(err)
	}
	spec := downloadSpec{Server: srv.URL, CredentialID: "widget:w_sab", Rows: 5}
	result, err := h.fetchSABnzbd(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	if result.Totals.Active != 130 {
		t.Fatalf("active = %d, want 130", result.Totals.Active)
	}
}
