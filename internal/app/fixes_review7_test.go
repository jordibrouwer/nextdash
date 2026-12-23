package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// Glances reports a container with a healthcheck by its health.
func TestAContainerWithAHealthcheckIsRecorded(t *testing.T) {
	readings := map[string]float64{}
	var containers []glancesContainer
	tracked := map[string]bool{}
	for _, status := range []string{"running", "healthy", "unhealthy", "starting", "exited"} {
		containers = append(containers, glancesContainer{Name: status, Status: status, CPUPercent: glancesPtr(3)})
		tracked["ct:"+status] = true
	}
	glancesConsumers(readings, nil, containers, tracked)
	for _, status := range []string{"running", "healthy", "unhealthy", "starting"} {
		if _, ok := readings["ct:"+status+":cpu"]; !ok {
			t.Errorf("%s: not recorded", status)
		}
	}
	if _, ok := readings["ct:exited:cpu"]; ok {
		t.Error("a stopped container is recorded")
	}
}

func TestAnotherCheckAddressStartsANewBaseline(t *testing.T) {
	h := newTestHandlers(t)
	saveRows(t, h, 1, Bookmark{Name: "A", URL: "https://a.example/", WatchDrift: true, CheckURL: "http://10.0.0.1/",
		DriftURL: "http://10.0.0.1/", DriftTitle: "Old", DriftFingerprint: "x y", DriftNoticed: "moved", DriftSince: 5})
	save := func(check string) Bookmark {
		body := fmt.Sprintf(`{"pageId":1,"index":0,"url":"https://a.example/","watchDrift":true,"checkUrl":%q}`, check)
		if w := postTo(h.SetBookmarkExpectations, "POST", body); w.Code != http.StatusOK {
			t.Fatal(w.Code, w.Body.String())
		}
		return h.store.GetBookmarksByPage(1)[0]
	}
	if b := save("http://10.0.0.1/"); b.DriftURL == "" {
		t.Error("the baseline went though the address stayed")
	}
	if b := save("http://10.0.0.2/"); b.DriftURL != "" || b.DriftNoticed != "" {
		t.Errorf("the old address is still compared with: %+v", b)
	}
}

func TestABackupByHandClearsTheLastFailure(t *testing.T) {
	h := newTestHandlers(t)
	recordAutoBackupRun(errors.New("disk full"))
	if w := postTo(h.RunAutoBackup, "POST", ""); w.Code != http.StatusOK {
		t.Fatal(w.Code)
	}
	if state := readAutoBackupRunState(); state.Error != "" {
		t.Errorf("still failed: %q", state.Error)
	}
}

func TestCategoriesMadeAtOnceAllStay(t *testing.T) {
	h := newMCPHandlers(t)
	h.store.GetBookmarksByPage(1)
	const n = 40
	var wg sync.WaitGroup
	errs := make([]any, n)
	for i := range n {
		wg.Go(func() {
			r := httptest.NewRequest(http.MethodPost, "/mcp", nil)
			errs[i] = h.mcpCreateCategory(r, json.RawMessage(fmt.Sprintf(`{"page":1,"name":"Zz %d"}`, i)))["error"]
		})
	}
	wg.Wait()
	found := 0
	for _, c := range h.store.GetCategoriesByPage(1) {
		if strings.HasPrefix(c.Name, "Zz ") {
			found++
		}
	}
	if found != n {
		t.Errorf("%d of %d are there, errors %v", found, n, errs)
	}
	if again := h.mcpCreateCategory(httptest.NewRequest(http.MethodPost, "/mcp", nil), json.RawMessage(`{"page":1,"name":"zz 1"}`)); again["error"] == nil {
		t.Error("a second one of the same name was made")
	}
}

func TestANoticeAboutANetworkCheckNamesIt(t *testing.T) {
	n := monitorNotification{Event: "up", Name: "Plex", URL: "https://plex.example", Check: "TCP 32400", CheckID: "n1"}
	if got := monitorNotificationTitle(n); !strings.Contains(got, "TCP 32400") {
		t.Errorf("title %q", got)
	}
}

func TestBeszelCountsTheExtraDisks(t *testing.T) {
	tone, reason := beszelProblem(&MediaMeters{Status: "up", Disk: glancesPtr(20), Fs: []MediaFs{{Name: "/", Pct: 20}, {Name: "media", Pct: 99}}})
	if tone != 2 || !strings.Contains(reason, "media 99%") {
		t.Errorf("tone %d, %q", tone, reason)
	}
}

func TestTextAfterAnEmbedStays(t *testing.T) {
	got := sanitizeFeedHTML(`<p>before</p><embed src="x.swf"><p>after</p><iframe src="y">inner</iframe><p>end</p>`, 0)
	if !strings.Contains(got, "after") || !strings.Contains(got, "end") || strings.Contains(got, "inner") {
		t.Errorf("got %q", got)
	}
}

func TestAnOldestFirstFeedShowsItsNewestPosts(t *testing.T) {
	var b strings.Builder
	b.WriteString(`<rss version="2.0"><channel><title>T</title>`)
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := range rssMaxItemsPerFeed + 10 {
		fmt.Fprintf(&b, "<item><title>P%d</title><link>https://e.com/%d</link><pubDate>%s</pubDate></item>", i, i, start.AddDate(0, 0, i).Format(time.RFC1123Z))
	}
	b.WriteString(`</channel></rss>`)
	items, errText := parseRSSItems([]byte(b.String()))
	if errText != "" || len(items) != rssMaxItemsPerFeed || items[0].Title != fmt.Sprintf("P%d", rssMaxItemsPerFeed+9) {
		t.Errorf("%s, %d items, first %+v", errText, len(items), items[:1])
	}
}

func TestA4KRequestGoesByThe4KCopy(t *testing.T) {
	var r seerrRequest
	if err := json.Unmarshal([]byte(`{"status":2,"is4k":true,"media":{"status":5,"status4k":3}}`), &r); err != nil {
		t.Fatal(err)
	}
	if group, ok := seerrGroup(r); !ok || group.ID != seerrApproved.ID {
		t.Errorf("group %+v", group)
	}
}

func TestAnAnswerCutAtTheLimitSaysSo(t *testing.T) {
	h := newTestHandlers(t)
	aiFake(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "messages") {
			sseWrite(w, "content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Half an"}}`)
			sseWrite(w, "message_delta", `{"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":9}}`)
			sseWrite(w, "message_stop", `{"type":"message_stop"}`)
			return
		}
		sseWrite(w, "", `{"choices":[{"index":0,"delta":{"content":"Half an"},"finish_reason":null}]}`)
		sseWrite(w, "", `{"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}`)
		sseWrite(w, "", `[DONE]`)
	})
	for _, p := range []aiProvider{testAnthropic(), testOpenAI()} {
		res, _, err := runAITurn(t, h, p, "q")
		if err != nil || res.Limit != "length" || !strings.Contains(res.Text, "maximum length") {
			t.Errorf("%s: %v %+v", p.Label(), err, res)
		}
	}
}

func TestADNSBaselineBelongsToItsHostAndResolver(t *testing.T) {
	s := Settings{NetToolsAllowCustomHost: true}
	stored := NetCheck{ID: netTestCheckID(1), Type: netTypeDNS, Host: "a.example", Record: "A", WatchDrift: true, Baseline: "kept"}
	save := func(change func(*NetCheck)) string {
		next := stored
		change(&next)
		out, err := normalizeNetChecks([]NetCheck{next}, []NetCheck{stored}, Bookmark{URL: "https://a.example"}, s, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		return out[0].Baseline
	}
	if got := save(func(c *NetCheck) { c.Label = "x"; c.Host = "A.example" }); got != "kept" {
		t.Error("the baseline went without a reason")
	}
	if got := save(func(c *NetCheck) { c.Host = "b.example" }); got != "" {
		t.Error("kept for another host")
	}
	if got := save(func(c *NetCheck) { c.Resolver = "1.1.1.1" }); got != "" {
		t.Error("kept for another resolver")
	}
}

func TestAVolumeWithATrailingSlashIsMountedOnce(t *testing.T) {
	var in dockerInspect
	if err := json.Unmarshal([]byte(`{"Mounts":[{"Type":"volume","Name":"cfg","Destination":"/config","RW":true},{"Type":"volume","Name":"anon","Destination":"/data","RW":true}]}`), &in); err != nil {
		t.Fatal(err)
	}
	for _, host := range []map[string]any{
		{"Binds": []any{"cfg:/config/"}},
		{"Mounts": []any{map[string]any{"Type": "volume", "Source": "cfg", "Target": "/config/"}}},
	} {
		before := 0
		if m, ok := host["Mounts"].([]any); ok {
			before = len(m)
		}
		dockerKeepAnonymousVolumes(in, host)
		if got := len(host["Mounts"].([]any)) - before; got != 1 {
			t.Errorf("%d volumes added, want the anonymous one only: %v", got, host["Mounts"])
		}
	}
}

func TestANotFoundPageBehindALongHeadIsSeen(t *testing.T) {
	head := "<head>" + strings.Repeat(`<link rel="stylesheet" href="/a.css">`, 100) + "<script>var a = 'page not found';</script></head>"
	if softNotFoundReason("Shop", head+"<body><h1>This <b>page</b> no longer exists</h1></body>") == "" {
		t.Error("not seen")
	}
	if got := softNotFoundReason("Shop", head+"<body><h1>Welcome</h1></body>"); got != "" {
		t.Errorf("a word in a script counts: %q", got)
	}
}

func TestComposeSetsItsOwnProjectName(t *testing.T) {
	env, _, _ := composeVarSources(composeProject{Name: "media"}, nil, nil)
	if env["COMPOSE_PROJECT_NAME"] != "media" {
		t.Errorf("env %v", env)
	}
}

func TestDamagedInboxStatsAreKeptAside(t *testing.T) {
	h := newTestHandlers(t)
	path := filepath.Join(ResolveDataDir(), "inbox-stats.json")
	if err := os.WriteFile(path, []byte(`{"totalAdded":900,`), 0o600); err != nil {
		t.Fatal(err)
	}
	h.store.(*FileStore).RecordInboxEvent(InboxEvent{Type: "added"})
	if raw, _ := os.ReadFile(path + ".broken"); !strings.Contains(string(raw), "900") {
		t.Errorf("the damaged file is not kept: %q", raw)
	}
}

func TestABurstOfFailedPushesKeepsTheDevice(t *testing.T) {
	withTempPushData(t)
	sub := testSubscription(t, "https://push.example.com/burst")
	if err := savePushSubscription(sub); err != nil {
		t.Fatal(err)
	}
	for range maxPushDeliveryFailures + 2 {
		recordPushDeliveryResults(map[string]pushDeliveryOutcome{pushSubscriptionID(sub.Endpoint): pushDeliveryFailed})
	}
	if len(listPushSubscriptions()) != 1 {
		t.Error("the device is gone")
	}
}

func TestAPushTestThatIsNotAcceptedSaysSo(t *testing.T) {
	h := newPushTestHandlers(t, nil, nil)
	if err := savePushSubscription(testSubscription(t, "http://127.0.0.1:1/push")); err != nil {
		t.Fatal(err)
	}
	if w := postTo(h.TestPushNotification, "POST", ""); w.Code != http.StatusBadGateway {
		t.Errorf("answered %d %s", w.Code, w.Body.String())
	}
}

func TestAPushAboutTheFirstHostNamesIt(t *testing.T) {
	if got := glancesPushURL(monitorNotification{Host: glancesMainID}); !strings.HasSuffix(got, "?host="+glancesMainID) {
		t.Errorf("url %s", got)
	}
}
