package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The install ping is the one thing nextDash sends when extended analytics is
// off: once a day, a random install id and the version, so the project can say
// how many installs exist. It is on by default and has its own switch, separate
// from the usage analytics opt-in. DISABLE_TELEMETRY stops it as well, and so
// does demo mode.
//
// It goes in as a pageview whose path is the version, not as a named event:
// Umami counts visitors from pageviews only, so an event would leave the
// Visitors card at zero. Pages then lists the installs per version.
//
// The one thing besides the id and version is whether the install runs on
// Unraid, sent as the page title and only then. Unraid sets HOST_OS=Unraid on
// every container it starts, so no template change is needed to see it.
//
// Nothing else rides along: no hostname, no address, no settings, no counts.
// Umami sees the request's own IP, as any server does, but the id is what it
// counts by.
var (
	installPingURL       = "https://stats.nextdash.cc/api/send"
	installPingWebsiteID = "4295c1a8-1013-4aae-8320-6067bb4e78fa"
)

// Umami drops any request whose User-Agent looks like a bot and still answers
// 200 ({"beep":"boop"}), so a plain "nextDash/1.0" or one with "ping" in it is
// never counted. The compatible-style form below passes.
const installPingUserAgent = "Mozilla/5.0 (compatible; nextDash)"

const (
	installPingInterval = 24 * time.Hour
	installPingTimeout  = 10 * time.Second
	installIDFile       = "install-id"
	// installPingStateFile holds the unix time of the last ping that went out.
	installPingStateFile = "install-ping"
	// A server counts as an install once its id is a day old, and then at most
	// once a day. A test run, a CI job or a smoke test lives for minutes on a
	// fresh data folder and never gets that far; a container that restarts in a
	// loop pings once, not on every start. The margin keeps the 24h tick from
	// missing by the few milliseconds between the id file and the ticker.
	installPingMinAge = 23 * time.Hour
	installPingMinGap = 23 * time.Hour
)

// installPingDue reports whether this install may ping at now: its id file
// must be at least installPingMinAge old, and the last ping at least
// installPingMinGap ago. An install that predates the state file, or whose
// state file cannot be read, has no last ping and is due as soon as its id is
// old enough.
func installPingDue(dataDir string, now time.Time) bool {
	info, err := os.Stat(filepath.Join(dataDir, installIDFile))
	if err != nil || now.Sub(info.ModTime()) < installPingMinAge {
		return false
	}
	raw, err := os.ReadFile(filepath.Join(dataDir, installPingStateFile))
	if err != nil {
		return true
	}
	var secs int64
	if _, err := fmt.Sscanf(strings.TrimSpace(string(raw)), "%d", &secs); err != nil {
		return true
	}
	return now.Sub(time.Unix(secs, 0)) >= installPingMinGap
}

// markInstallPinged records the time of a ping that went out. A failed write
// only costs an extra ping later, so it is not reported.
func markInstallPinged(dataDir string, now time.Time) {
	_ = os.WriteFile(filepath.Join(dataDir, installPingStateFile), []byte(fmt.Sprintf("%d\n", now.Unix())), 0o600)
}

// installPingEnabled reports whether the daily ping may be sent: the user's
// switch, unless the operator disabled telemetry outright.
func installPingEnabled(settings Settings) bool {
	if telemetryDisabledByEnv() || envFlag(installPingDisabledEnv) {
		return false
	}
	// The demo resets every half hour; each reset would count as a new install.
	// Its own count is the Umami website in analyticsTarget, not this ping.
	if demoMode() {
		return false
	}
	return settings.InstallPingEnabled
}

// installPlatform names the platform worth counting separately, or "" for any
// other install.
func installPlatform() string {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("HOST_OS")), "unraid") {
		return "unraid"
	}
	return ""
}

// loadOrCreateInstallID returns the random id this install reports, creating
// it on first use. Deleting the file gives the install a new identity.
func loadOrCreateInstallID(dataDir string) (string, error) {
	path := filepath.Join(dataDir, installIDFile)
	if raw, err := os.ReadFile(path); err == nil {
		if id := strings.TrimSpace(string(raw)); len(id) == 32 {
			return id, nil
		}
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	id := hex.EncodeToString(buf)
	if err := os.WriteFile(path, []byte(id+"\n"), 0o600); err != nil {
		return "", err
	}
	return id, nil
}

// sendInstallPing posts one ping. A failure is not retried before the next
// tick: a blocked network must cost nothing.
func sendInstallPing(ctx context.Context, id, version, platform string) error {
	payload := map[string]any{
		"website":  installPingWebsiteID,
		"hostname": "installs.nextdash.cc",
		"url":      "/" + strings.TrimPrefix(version, "/"),
		"id":       id,
	}
	if platform != "" {
		payload["title"] = platform
	}
	body, err := json.Marshal(map[string]any{"type": "event", "payload": payload})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, installPingTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, installPingURL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", installPingUserAgent)
	if demoOutboundRefused() {
		return errDemoOutbound
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	resp.Body.Close()
	return nil
}

// StartInstallPingScheduler checks at start and then every 24h whether the
// ping is due (installPingDue) and sends it while the switch is on. Inside the goroutine, like the other schedulers, so a
// blocked network cannot delay start-up.
func (h *Handlers) StartInstallPingScheduler(stop <-chan struct{}) {
	run := func() {
		if !installPingEnabled(h.store.GetSettings()) {
			return
		}
		dataDir := ResolveDataDir()
		id, err := loadOrCreateInstallID(dataDir)
		if err != nil {
			logWarn(logComponentServer, "install id could not be stored (%v); no ping this time", err)
			return
		}
		now := time.Now()
		if !installPingDue(dataDir, now) {
			return
		}
		if sendInstallPing(context.Background(), id, releaseTag(), installPlatform()) == nil {
			markInstallPinged(dataDir, now)
		}
	}

	ticker := time.NewTicker(installPingInterval)
	goBackground("install ping", func() {
		defer ticker.Stop()
		run()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				run()
			}
		}
	})
}
