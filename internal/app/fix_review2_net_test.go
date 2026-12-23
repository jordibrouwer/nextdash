package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

// An unreadable file must not be replaced by this round alone.
func TestReviewNetUnreadableHealthFilesAreNotWritten(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root reads everything")
	}
	h := newTestHandlers(t)
	seedSamples(t, "https://a.example", []HealthSample{{T: time.Now().UnixMilli(), Up: true}})
	if err := writeHealthCacheFile(HealthScanCacheFile{Cache: map[string]HealthScanCache{}, Domains: map[string]HostDomain{"a.example": {NotifiedDays: []int{30}}}}); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{healthHistoryFilePath(), healthCacheFilePath()} {
		before, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, 0); err != nil {
			t.Fatal(err)
		}
		if path == healthHistoryFilePath() {
			err = h.appendHealthSamples(map[string][]HealthSample{"https://b.example": {{T: time.Now().UnixMilli()}}})
			_ = h.sweepHealthHistory(nil)
		} else {
			err = h.mergeHealthCacheUpdates(map[string]HealthScanCache{"https://b.example": {URL: "https://b.example"}})
			_ = h.markHealthAutoRecheck(time.Now())
		}
		if err == nil {
			t.Errorf("%s: no error for an unreadable file", path)
		}
		_ = os.Chmod(path, 0644)
		if after, _ := os.ReadFile(path); string(after) != string(before) {
			t.Errorf("%s was written over", path)
		}
	}
}

func TestReviewNetDamagedHistoryIsSetAside(t *testing.T) {
	h := newTestHandlers(t)
	if err := os.WriteFile(healthHistoryFilePath(), []byte("{broken"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := h.appendHealthSamples(map[string][]HealthSample{"https://b.example": {{T: time.Now().UnixMilli()}}}); err != nil {
		t.Fatal(err)
	}
	if kept, _ := os.ReadFile(healthHistoryFilePath() + ".broken"); string(kept) != "{broken" {
		t.Errorf("damaged file not kept: %q", kept)
	}
}

func TestReviewNetRefusedAndCancelledTestsAreNoOutage(t *testing.T) {
	h, dir := healthRecheckTestHandlers(t, `{}`)
	id := netTestCheckID(7)
	netTestPage(t, dir, `{"name":"Box","url":"https://box.example","checks":[{"id":"`+id+`","type":"tcp","enabled":true,"port":22}]}`)
	s := h.store.GetSettings()
	s.NetToolsEnabled = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	h.netRunner = (&netRunRecorder{res: NetResult{At: time.Now().UnixMilli(), Class: "guard"}}).run
	if _, _, err := h.runNetTestForSpec(context.Background(), "c", 1, "https://box.example", "", id, "", netOneOffJSON{}); err != nil {
		t.Fatal(err)
	}
	got := h.healthHistoryFor(netHistoryKey(id))
	if len(got) != 1 || !got[0].Maint {
		t.Fatalf("a refusal should be stored as not measured: %+v", got)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	h.netRunner = (&netRunRecorder{res: NetResult{At: time.Now().UnixMilli(), Class: "timeout"}}).run
	if _, _, err := h.runNetTestForSpec(ctx, "c", 1, "https://box.example", "", id, "", netOneOffJSON{}); err != nil {
		t.Fatal(err)
	}
	if got := h.healthHistoryFor(netHistoryKey(id)); len(got) != 1 {
		t.Fatalf("a cancelled test was stored: %+v", got)
	}
}

func TestReviewNetManualDNSTestComparesTheWholeSet(t *testing.T) {
	var many []DNSRecord
	for i := 1; i <= 35; i++ {
		many = append(many, DNSRecord{Value: "10.0.0." + strings.Repeat("1", i%3+1) + "." + string(rune('a'+i%26)) + string(rune('a'+i/26))})
	}
	base := dnsDriftApply(NetCheck{Type: netTypeDNS, Record: "A", WatchDrift: true},
		NetResult{OK: true, At: 1, DNS: &DNSResult{Record: "A", Records: many[:netDNSMaxRecords], full: many}}).check.Baseline
	h, dir := healthRecheckTestHandlers(t, `{}`)
	id := netTestCheckID(8)
	check, _ := json.Marshal(NetCheck{ID: id, Type: netTypeDNS, Record: "A", WatchDrift: true, Baseline: base})
	netTestPage(t, dir, `{"name":"Box","url":"https://box.example","checks":[`+string(check)+`]}`)
	s := h.store.GetSettings()
	s.NetToolsEnabled = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	h.netRunner = (&netRunRecorder{res: NetResult{OK: true, DNS: &DNSResult{Record: "A", Records: many[5:], full: many}}}).run
	res, _, err := h.runNetTestForSpec(context.Background(), "c", 1, "https://box.example", "", id, "", netOneOffJSON{})
	if err != nil {
		t.Fatal(err)
	}
	if res.DNS.Changed {
		t.Fatalf("the same set read as changed: %v", res.DNS.Diff)
	}
}

func TestReviewNetStatusHidesALongAddressName(t *testing.T) {
	h := newTestHandlers(t)
	fakeStatusContainers(t, nil, nil)
	long := "https://nas.home.lan/" + strings.Repeat("a", 90)
	cfg := normalizeStatusPage(StatusPageConfig{Groups: []StatusGroup{{Name: "G", Services: []StatusService{{MonitorURL: long}}}}})
	cfg = normalizeStatusPage(cfg) // as read back: the name is clipped then
	raw, _ := json.Marshal(h.buildStatusSnapshot(context.Background(), cfg, time.Now()))
	if strings.Contains(string(raw), "home.lan") {
		t.Fatalf("internal address on the page: %s", raw)
	}
}

func TestReviewNetCopiesMatchTheWholeAddress(t *testing.T) {
	long := "https://example.com/" + strings.Repeat("a", 90)
	at := time.Now()
	root := LocalCapture{URL: localArchiveName("https://example.com", at)}
	sub := LocalCapture{URL: localArchiveName("https://example.com/blog", at)}
	one := LocalCapture{URL: localArchiveName(long+"1", at)}
	two := LocalCapture{URL: localArchiveName(long+"2", at)}
	old := LocalCapture{URL: legacyArchiveSlug(long+"1") + "-20260101-000000.html"}
	all := []LocalCapture{root, sub, one, two, old}

	if got := capturesOfPage(all, "https://example.com"); len(got) != 1 || got[0].URL != root.URL {
		t.Errorf("root page got %+v", got)
	}
	if got := capturesOfPage(all, long+"1"); len(got) != 2 || got[0].URL != one.URL || got[1].URL != old.URL {
		t.Errorf("long address got %+v", got)
	}
}

func TestReviewNetAssistantKeepsTheNewestLogLines(t *testing.T) {
	lines := make([]string, 200)
	for i := range lines {
		lines[i] = strings.Repeat("x", 200)
	}
	lines[199] = "the newest line"
	text, ok := aiFitPayload(map[string]any{"lines": lines}, aiToolResultMax)
	if !ok || !strings.Contains(text, "the newest line") || !strings.Contains(text, "shortened") {
		t.Fatalf("ok=%v, newest line kept=%v", ok, strings.Contains(text, "the newest line"))
	}
}

func TestReviewNetEmptyProposalSaysWhy(t *testing.T) {
	h := newTestHandlers(t)
	_, told := h.aiCheckProposals(h.store.GetSettings(), json.RawMessage(`{}`))
	if !strings.Contains(aiJSONText(told), "fewer changes") {
		t.Fatalf("told = %v", told)
	}
}

func TestReviewNetDigestScheduleChangeAndDamage(t *testing.T) {
	h, sent := digestTestHandlers(t, "")
	mon := time.Date(2026, 10, 12, 8, 1, 0, 0, time.UTC)
	seedBroken(h, mon)
	h.digestTick(context.Background(), mon)
	if len(*sent) != 1 {
		t.Fatalf("sent %d", len(*sent))
	}
	s := h.store.GetSettings()
	s.DigestWeekday = 3
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	h.digestTick(context.Background(), mon.Add(time.Minute))
	if len(*sent) != 1 {
		t.Fatalf("a changed day sent an extra digest")
	}
	h.digestTick(context.Background(), mon.AddDate(0, 0, 2))
	if len(*sent) != 2 {
		t.Fatalf("the new day did not send: %d", len(*sent))
	}
	if err := os.WriteFile(digestStatePath(), []byte("{broken"), 0644); err != nil {
		t.Fatal(err)
	}
	h.digestTick(context.Background(), mon.AddDate(0, 0, 2).Add(time.Hour))
	h.digestTick(context.Background(), mon.AddDate(0, 0, 2).Add(2*time.Hour))
	if len(*sent) != 2 {
		t.Fatalf("a damaged state file re-sent: %d", len(*sent))
	}
}

// The window of good captures ends before the newest one, and the query for it
// can fail.
func TestReviewNetArchiveHistory(t *testing.T) {
	h := newTestHandlers(t)
	withCDXQueries(t,
		[][]string{{"20240101120000", "http://example.com/x", "200", "d2"}},
		[][]string{{"20100101120000", "http://example.com/x", "200", "d0"}}, http.StatusOK)
	got, err := h.lookupArchiveHistory(context.Background(), "http://example.com/x")
	if err != nil || got.Snapshot.Timestamp != millis("20240101120000") {
		t.Fatalf("want the newest good capture, got %d (%v)", got.Snapshot.Timestamp, err)
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("filter") != "" {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(cdxAnswer([][]string{{"20240101120000", "http://example.com/x", "404", "d"}})))
	}))
	defer server.Close()
	waybackCDXAPI = server.URL
	if _, err := h.lookupArchiveHistory(context.Background(), "http://example.com/x"); err == nil {
		t.Fatal("a failed query was reported as an answer")
	}
}
