package app

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// Settings the server acts on by itself must be in the browser's list of
// server-wide keys. One missing there is kept in localStorage on "Keep settings
// on this device only": Config shows it on, and the server never hears of it.
func TestServerActedSettingsAreSharedOnDeviceOnly(t *testing.T) {
	js, err := os.ReadFile(repoFile(t, "static", "js", "device-settings-merge.js"))
	if err != nil {
		t.Fatal(err)
	}
	_, list, ok := strings.Cut(string(js), "const GLOBAL_SERVER_SETTING_KEYS = [")
	if !ok {
		t.Fatal("GLOBAL_SERVER_SETTING_KEYS not found")
	}
	list, _, _ = strings.Cut(list, "\n    ];")
	shared := map[string]bool{}
	for _, m := range regexp.MustCompile(`(?m)^\s*'([A-Za-z0-9]+)',`).FindAllStringSubmatch(list, -1) {
		shared[m[1]] = true
	}

	src, err := os.ReadFile("models.go")
	if err != nil {
		t.Fatal(err)
	}
	_, body, ok := strings.Cut(string(src), "\ntype Settings struct {")
	if !ok {
		t.Fatal("Settings struct not found")
	}
	body, _, _ = strings.Cut(body, "\n}")

	// By prefix, so a setting added to one of these groups is covered as well.
	group := regexp.MustCompile(`^(quietHours|digest|remind|netTools|monitorNotify|pushNotify|autoBackup|backup|maintenance)`)
	own := map[string]bool{
		"captureToPage": true, "uptimeBadges": true, "bookmarkStaleDays": true,
		"showSiteNews": true, "unraidServers": true, "notifyPausedUntil": true,
	}
	// Only drawn on the page, so a device may differ.
	display := map[string]bool{"netToolsDashboardBadges": true}

	checked := 0
	for _, m := range regexp.MustCompile("json:\"([A-Za-z0-9]+)").FindAllStringSubmatch(body, -1) {
		key := m[1]
		if display[key] || (!group.MatchString(key) && !own[key]) {
			continue
		}
		checked++
		if !shared[key] {
			t.Errorf("%s is acted on by the server but missing from GLOBAL_SERVER_SETTING_KEYS", key)
		}
	}
	if checked < 40 {
		t.Fatalf("only %d settings checked; the extraction is broken", checked)
	}
}
