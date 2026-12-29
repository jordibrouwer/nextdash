package app

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

const (
	hostKey = "https://host.example"
	appKey  = "https://app.example"
)

func dependsHandlers(t *testing.T, bookmarks string) *Handlers {
	t.Helper()
	h, dir := healthRecheckTestHandlers(t, muteTestSettings)
	if err := os.WriteFile(filepath.Join(dir, "bookmarks-1.json"), []byte(`{"id":1,"name":"Page 1","bookmarks":[`+bookmarks+`]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	return h
}

const hostAndApp = `{"name":"Host","url":"https://host.example","monitor":true},
	{"name":"App","url":"https://app.example","monitor":true,"dependsOn":"https://host.example"}`

func storeSamples(t *testing.T, h *Handlers, key string, samples ...HealthSample) {
	t.Helper()
	if err := h.appendHealthSamples(map[string][]HealthSample{key: samples}); err != nil {
		t.Fatal(err)
	}
}

func checkedAt(key, name string, up bool, at time.Time) monitorTransition {
	reason := ""
	if !up {
		reason = "timeout"
	}
	return monitorTransition{key: key, url: key, name: name, up: up, reason: reason, at: at.UnixMilli()}
}

func noticeNames(list []monitorNotification) (out []string) {
	for _, n := range list {
		out = append(out, n.Event+" "+n.Name)
	}
	return out
}

func wantNotices(t *testing.T, got []monitorNotification, want ...string) {
	t.Helper()
	have := noticeNames(got)
	if len(have) != len(want) {
		t.Fatalf("sent %v, want %v", have, want)
	}
	for i := range want {
		if have[i] != want[i] {
			t.Fatalf("sent %v, want %v", have, want)
		}
	}
}

func TestAnOutageOfTheHostIsOneAlert(t *testing.T) {
	h := dependsHandlers(t, hostAndApp)
	now := time.Now()
	seedOutage(t, h, hostKey, now)
	seedOutage(t, h, appKey, now)
	got := h.pendingMonitorNotifications([]monitorTransition{checkedAt(appKey, "App", false, now), checkedAt(hostKey, "Host", false, now)})
	wantNotices(t, got, "down Host")
	if title := monitorNotificationTitle(got[0]); title != "Host is offline (timeout), and 1 service depends on it" {
		t.Errorf("title = %q", title)
	}
}

// The service reached its alert while the host is only at its first failure.
func TestAServiceWaitsForAHostThatJustStartedFailing(t *testing.T) {
	h := dependsHandlers(t, hostAndApp)
	now := time.Now()
	seedOutage(t, h, appKey, now)
	wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(appKey, "App", false, now), checkedAt(hostKey, "Host", false, now)}))
	// The host answers again without an alert: the service speaks for itself.
	wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(appKey, "App", false, now), checkedAt(hostKey, "Host", true, now)}), "down App")
}

func TestAfterTheHostIsBack(t *testing.T) {
	h := dependsHandlers(t, hostAndApp)
	now := time.Now()
	at := func(m int) int64 { return msAgo(now, time.Duration(m)*time.Minute) }
	storeSamples(t, h, hostKey, HealthSample{T: at(30)}, HealthSample{T: at(25)}, HealthSample{T: at(20), Alerted: true})
	storeSamples(t, h, appKey, HealthSample{T: at(30)}, HealthSample{T: at(25)}, HealthSample{T: at(20)})

	// Both back: one recovery.
	wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(hostKey, "Host", true, now), checkedAt(appKey, "App", true, now)}), "up Host")

	// The service stays down: quiet for its first two checks, then its alert.
	wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(hostKey, "Host", true, now), checkedAt(appKey, "App", false, now)}), "up Host")
	storeSamples(t, h, hostKey, HealthSample{T: at(15), Up: true}, HealthSample{T: at(10), Up: true})
	storeSamples(t, h, appKey, HealthSample{T: at(15)})
	wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(appKey, "App", false, now)}))
	storeSamples(t, h, appKey, HealthSample{T: at(10)})
	wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(appKey, "App", false, now)}), "down App")
}

func TestADependencyNobodyWouldHearAboutDoesNotCount(t *testing.T) {
	for name, bookmarks := range map[string]string{
		"muted host":         `{"name":"Host","url":"https://host.example","monitor":true,"notifyMuted":true},{"name":"App","url":"https://app.example","monitor":true,"dependsOn":"https://host.example"}`,
		"host not monitored": `{"name":"Host","url":"https://host.example"},{"name":"App","url":"https://app.example","monitor":true,"dependsOn":"https://host.example"}`,
		"each other":         `{"name":"Host","url":"https://host.example","monitor":true,"dependsOn":"https://app.example"},{"name":"App","url":"https://app.example","monitor":true,"dependsOn":"https://host.example"}`,
	} {
		t.Run(name, func(t *testing.T) {
			h := dependsHandlers(t, bookmarks)
			now := time.Now()
			seedOutage(t, h, hostKey, now)
			seedOutage(t, h, appKey, now)
			host := checkedAt(hostKey, "Host", false, now)
			host.muted = true
			wantNotices(t, h.pendingMonitorNotifications([]monitorTransition{checkedAt(appKey, "App", false, now), host}), "down App")
		})
	}
}

func TestAHostIsCheckedAsOftenAsWhatRunsOnIt(t *testing.T) {
	h := dependsHandlers(t, `{"name":"Host","url":"https://host.example","monitor":true,"monitorIntervalMinutes":60},
		{"name":"App","url":"https://app.example","monitor":true,"monitorIntervalMinutes":5,"dependsOn":"https://host.example"}`)
	now := time.Now()
	storeSamples(t, h, hostKey, HealthSample{T: msAgo(now, 6*time.Minute), Up: true})
	storeSamples(t, h, appKey, HealthSample{T: msAgo(now, 6*time.Minute), Up: true})
	due, _, _ := h.dueMonitorTargets(now)
	if len(due) != 2 {
		t.Fatalf("%d due, want the host with its service", len(due))
	}
}

func TestCheckDependsOn(t *testing.T) {
	list := []Bookmark{{URL: hostKey, Monitor: true}, {URL: appKey, Monitor: true, DependsOn: hostKey}, {URL: "https://off.example"}, {URL: "https://other.example", Monitor: true}}
	for _, tc := range []struct {
		own, raw, want string
		ok             bool
	}{
		{"https://other.example", "https://HOST.example/", hostKey, true},
		{appKey, "", "", true},
		{appKey, hostKey, hostKey, true},
		{hostKey, hostKey, "", false},
		{hostKey, "https://other.example", "", false}, // has a service of its own
		{"https://other.example", appKey, "", false},  // depends on something
		{"https://other.example", "https://off.example", "", false},
	} {
		got, err := checkDependsOn(list, tc.own, tc.raw)
		if got != tc.want || (err == nil) != tc.ok {
			t.Errorf("%s on %q: %q, %v", tc.own, tc.raw, got, err)
		}
	}
}
