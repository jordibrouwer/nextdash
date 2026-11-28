package app

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

// Every outgoing call nobody asked for reads NEXTDASH_OFFLINE as its own
// switch being on.
func TestOfflineModeClosesEveryUnaskedCall(t *testing.T) {
	t.Setenv(offlineModeEnv, "1")
	settings := Settings{UpdateCheckEnabled: true, InstallPingEnabled: true, AnalyticsOptIn: true}

	if updateCheckEnabled(settings) {
		t.Error("the release check still runs")
	}
	if !updateCheckDisabledByEnv() {
		t.Error("the release check switch is not locked in config")
	}
	if !newsFeedDisabledByEnv() {
		t.Error("posts from nextdash.cc are still fetched")
	}
	if installPingEnabled(settings) {
		t.Error("the install count still goes out")
	}
	if _, on, _ := analyticsTarget(settings); on {
		t.Error("analytics still on")
	}
	if !telemetryDisabledByEnv() {
		t.Error("the analytics switches are not locked in config")
	}
	if !iconSetsDisabled() {
		t.Error("the icon sets are still fetched")
	}
	csp := contentSecurityPolicy()
	for _, host := range []string{"open-meteo.com", "stats.nextdash.cc"} {
		if strings.Contains(csp, host) {
			t.Errorf("the CSP still lets the browser reach %s: %s", host, csp)
		}
	}
}

func TestOfflineModeOffLeavesTheSwitchesAlone(t *testing.T) {
	t.Setenv(offlineModeEnv, "")
	t.Setenv("DISABLE_TELEMETRY", "")
	t.Setenv("DISABLE_UPDATE_CHECK", "")
	t.Setenv("DISABLE_NEWS_FEED", "")
	t.Setenv("DISABLE_ICON_SETS", "")
	if !updateCheckEnabled(Settings{UpdateCheckEnabled: true}) || newsFeedDisabledByEnv() || iconSetsDisabled() || telemetryDisabledByEnv() {
		t.Error("without the variable a switch read as closed")
	}
	if !strings.Contains(contentSecurityPolicy(), "api.open-meteo.com") {
		t.Error("the weather host left the CSP without offline mode")
	}
}

func TestOfflineModeAsksWikidataNothing(t *testing.T) {
	h := newTestHandlers(t)
	calls, _ := fakeWikidata(t, map[string][]map[string]string{
		"krant.example.org": {{"item": "http://www.wikidata.org/entity/Q1", "links": "30", "classes": "Q11032"}},
	})
	t.Setenv(offlineModeEnv, "1")
	if got := lookupForTest(t, h, "krant.example.org"); len(got) != 0 || calls.Load() != 0 {
		t.Errorf("offline, still asked Wikidata: %d calls, %+v", calls.Load(), got)
	}
}

func TestOfflineModeBackfillsNoArchiveDates(t *testing.T) {
	h := newTestHandlers(t)
	withCDXQueries(t, nil, nil, http.StatusInternalServerError)
	bookmarks := append(h.store.GetBookmarksByPage(1), Bookmark{
		Name: "Dead", URL: "https://dead.example/", PageID: 1, LastError: "404",
	})
	if err := h.store.SaveBookmarksByPage(1, bookmarks); err != nil {
		t.Fatalf("save: %v", err)
	}
	t.Setenv(offlineModeEnv, "1")
	if asked := h.BackfillArchiveHistory(context.Background()); asked != 0 {
		t.Errorf("offline, still asked the Wayback index %d times", asked)
	}
}

func TestOfflineModeReachesThePage(t *testing.T) {
	h := newTestHandlers(t)
	t.Setenv(offlineModeEnv, "1")
	data := h.htmlPageData(h.store.GetSettings())
	if !data.OfflineMode || !data.TelemetryLockedOff || !data.UpdateCheckLockedOff {
		t.Errorf("the page is not told: %+v %v %v", data.OfflineMode, data.TelemetryLockedOff, data.UpdateCheckLockedOff)
	}
}
