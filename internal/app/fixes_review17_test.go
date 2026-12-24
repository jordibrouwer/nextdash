package app

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// An app proposed in the Inbox carries the address the browser can open.
func TestReview17InboxProposalUsesTheBrowsersHost(t *testing.T) {
	r := newDiscoveryRig(t)
	r.setSettings(func(s *Settings) {
		s.DiscoveryNewApps = "inbox"
		s.DockerHostAddress = ""
		s.DockerHostSeen = "192.168.1.10"
	})
	p1, _ := htmlPort(t)
	p2, _ := htmlPort(t)
	old := r.now.Add(-time.Hour)
	r.containers(fxContainer("radarr", "id1", p1, old))
	r.run()
	r.containers(fxContainer("radarr", "id1", p1, old), fxContainer("sonarr", "id2", p2, old))
	r.run()
	items := r.h.store.GetInboxItems()
	want := fmt.Sprintf("http://192.168.1.10:%d", p2)
	if len(items) != 1 || !strings.HasPrefix(items[0].URL, want) {
		t.Errorf("inbox %+v, want %s", items, want)
	}
}

// What the first run listed is not new later, also when it was cut short.
func TestReview17CutShortFirstRunKnowsItsContainers(t *testing.T) {
	r := newDiscoveryRig(t)
	slow := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, q *http.Request) { <-q.Context().Done() }))
	defer slow.Close()
	old := r.now.Add(-24 * time.Hour)
	var list []dockerContainerSummary
	for i := 0; i < discoveryBatch; i++ {
		list = append(list, fxContainer(fmt.Sprintf("slow%d", i), fmt.Sprintf("s%d", i), mustPort(t, slow.Listener.Addr()), old))
	}
	p, _ := htmlPort(t)
	jellyfin := fxContainer("jellyfin", "j1", p, old)
	r.containers(append(list, jellyfin)...)
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	if _, err := r.h.runDiscovery(ctx, r.now); err != nil {
		t.Fatal(err)
	}
	r.containers(jellyfin)
	if res := r.run(); res.Apps != 1 || len(res.Added)+len(res.Proposed) != 0 {
		t.Errorf("second run: %+v", res)
	}
	r.h.discoveryMu.Lock()
	defer r.h.discoveryMu.Unlock()
	if pending := r.h.discoveryLocked().Pending; len(pending) != 0 {
		t.Errorf("asked about as new: %v", pending)
	}
}

// The wait for a booting container counts from its start, not its creation.
func TestReview17LateStartedContainerIsOffered(t *testing.T) {
	r := newDiscoveryRig(t)
	r.setSettings(func(s *Settings) { s.DiscoveryNewApps = "add" })
	r.run()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr, port := l.Addr().String(), mustPort(t, l.Addr())
	l.Close()
	c := fxContainer("nextcloud", "n1", port, r.now.Add(-2*time.Hour))
	c.State = "created"
	r.containers(c)
	r.run()
	c.State, c.Status = "running", "Up 5 seconds"
	r.containers(c)
	r.run()
	l, err = net.Listen("tcp", addr)
	if err != nil {
		t.Skip(err)
	}
	defer l.Close()
	go func() {
		_ = http.Serve(l, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte("<html><title>NC</title></html>"))
		}))
	}()
	if res := r.run(); len(res.Added) != 1 {
		t.Errorf("not added once it answered: %+v", res)
	}
}

func TestReview17StartedWithin(t *testing.T) {
	now := time.Now()
	for status, want := range map[string]bool{
		"Up Less than a second": true, "Up 5 seconds": true, "Up About a minute": true,
		"Up 14 minutes (healthy)": true, "Up 15 minutes": false, "Up About an hour": false,
		"Up 2 hours": false, "Exited (0) 5 minutes ago": false, "": false,
	} {
		c := dockerContainerSummary{Status: status, Created: now.Add(-time.Hour).Unix()}
		if got := c.startedWithin(now, discoveryRetryWindow); got != want {
			t.Errorf("%q: %v", status, got)
		}
	}
}

// Two brand names swapped on a Japanese page are not a changed page.
func TestReview17DriftNeedsEnoughWords(t *testing.T) {
	a := contentFingerprint(`<body>今日の天気は晴れです。新しいiPhoneが発売。Google が発表</body>`)
	b := contentFingerprint(`<body>今日の天気は雨です。新しいPlayStationが発売。Microsoft が発表</body>`)
	if contentDrifted(a, b) {
		t.Errorf("drift between %q and %q", a, b)
	}
	page := contentFingerprint(`installing widget framework requires recent compiler toolchain before building everything`)
	if !contentDrifted(page, contentFingerprint(`please login here`)) {
		t.Error("a full page that became a short login wall is still drift")
	}
}

// A key may end in ==, and a password in a space.
func TestReview17CredentialsKeepWhatWasTyped(t *testing.T) {
	newTestHandlers(t)
	if err := saveHealthCredential("widget:a", HealthCredential{Query: map[string]string{"apikey": "c2Vj&cmV0=="}, BasicUser: "u", BasicPassword: "pass word "}); err != nil {
		t.Fatal(err)
	}
	got, _ := lookupHealthCredential("widget:a")
	if got.Query["apikey"] != "c2Vj&cmV0==" || got.BasicPassword != "pass word " {
		t.Errorf("stored %+v", got)
	}
	req := httptest.NewRequest("GET", "http://x.example/api", nil)
	applyCredentialQuery(req, got)
	if q := req.URL.Query(); len(q) != 1 || q.Get("apikey") != "c2Vj&cmV0==" {
		t.Errorf("sent %s", req.URL.RawQuery)
	}
}

// ?host=new means "add one", so a host named New cannot have that id.
func TestReview17GlancesHostNamedNew(t *testing.T) {
	h := newTestHandlers(t)
	put := func(host, body string) {
		t.Helper()
		w := httptest.NewRecorder()
		h.glancesConfigHandler(w, httptest.NewRequest("PUT", "/api/glances/config?host="+host, strings.NewReader(body)))
		if w.Code != 200 {
			t.Fatalf("PUT %s: %d %s", host, w.Code, w.Body)
		}
	}
	put("", `{"server":"http://10.0.0.1:61208","enabled":true}`)
	put("new", `{"name":"New"}`)
	hosts := glancesHostConfigs()
	id := hosts[len(hosts)-1].ID
	put(id, `{"name":"New","server":"http://10.0.0.2:61208"}`)
	hosts = glancesHostConfigs()
	if id == "new" || len(hosts) != 2 || hosts[1].Server == "" {
		t.Errorf("id %q, hosts %+v", id, hosts)
	}
}

// A request that was cut off says nothing about the machine.
func TestReview17AbortedLinkIsNotKept(t *testing.T) {
	h, _, _, cfg := linkSetup(t, "NAS.lan")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	h.glancesDockerLinkFor(ctx, cfg)
	if a := h.glancesDockerLinkFor(context.Background(), cfg); !a.Same {
		t.Errorf("after an aborted request: %+v", a)
	}
}

// Two disks over the line on one beat, two Unraid notices of one kind: two events.
func TestReview17TimelineEventsOfOneMoment(t *testing.T) {
	at := time.Now().Add(-time.Hour).UnixMilli()
	g := glancesTimelineEvents("nas", "NAS", []GlancesIncident{
		{Kind: "disk", Subject: "/mnt/disk1", Start: at, Peak: 96}, {Kind: "disk", Subject: "/mnt/disk2", Start: at, Peak: 91}})
	u := unraidTimelineEvents([]unraidEvent{{At: at, Event: "warn", Title: "a"}, {At: at, Event: "warn", Title: "b"}})
	if g[0].ID == g[1].ID || u[0].ID == u[1].ID {
		t.Errorf("same id: %s %s, %s %s", g[0].ID, g[1].ID, u[0].ID, u[1].ID)
	}
	later := glancesTimelineEvents("nas", "NAS", []GlancesIncident{{Kind: "disk", Subject: "/mnt/disk1", Start: at, Peak: 99}})
	if later[0].ID != g[0].ID {
		t.Error("the id moves with the peak")
	}
}
