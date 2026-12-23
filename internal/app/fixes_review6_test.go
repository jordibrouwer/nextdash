package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// A file with a missing comma used to be replaced by the next save, with
// nothing left of what was in it.
func TestASaveKeepsADamagedFile(t *testing.T) {
	newTestHandlers(t)
	dir := ResolveDataDir()
	damaged := map[string]string{
		"settings.json": `{"theme":"dark","language":"nl",`,
		"colors.json":   `{"custom":{"mine":{"name":"Mine"}},`,
		"finders.json":  `[{"name":"mine","searchUrl":"https://x/%s","shortcut":"m"},`,
	}
	for name, body := range damaged {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	h := &Handlers{store: NewStore()}
	postTo(h.SaveSettings, "POST", `{"theme":"light"}`)
	postTo(h.SaveFinders, "POST", `[{"name":"new","searchUrl":"https://y/%s","shortcut":"n"}]`)
	postTo(h.SaveColors, "POST", `{"custom":{"other":{"name":"Other"}}}`)
	for name, body := range damaged {
		if got, _ := os.ReadFile(filepath.Join(dir, name+".broken")); string(got) != body {
			t.Errorf("%s: the damaged file is not kept, got %q", name, got)
		}
		if raw, _ := os.ReadFile(filepath.Join(dir, name)); !json.Valid(raw) {
			t.Errorf("%s: not saved", name)
		}
	}
}

func TestResetRemovesWhatIsKeptBesideTheStore(t *testing.T) {
	h := newTestHandlers(t)
	names := []string{"status-page.json", "status-page-secrets.json", "feed-watches.json", "feed-stats.json", "inbox-stats.json",
		"health-history.json", "health-trend.json", "notify-held.json", "notify-open.json"}
	for _, name := range names {
		if err := os.WriteFile(filepath.Join(ResolveDataDir(), name), []byte(`{"zzold":1}`), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if w := postTo(h.ResetAllData, "POST", `{"confirm":true}`); w.Code != http.StatusOK {
		t.Fatal(w.Code)
	}
	for _, name := range names {
		if raw, _ := os.ReadFile(filepath.Join(ResolveDataDir(), name)); strings.Contains(string(raw), "zzold") {
			t.Errorf("%s is still there after the reset", name)
		}
	}
}

// A repair that only adds the closing slash: the key stays the same, but Quick
// launch and the container link are read letter for letter.
func TestASlashOnlyRepairTakesQuickLaunchAndTheLink(t *testing.T) {
	h := newTestHandlers(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app" {
			http.Redirect(w, r, "/app/", http.StatusMovedPermanently)
			return
		}
		fmt.Fprint(w, "<title>x</title>ok")
	}))
	defer srv.Close()
	from := srv.URL + "/app"
	saveRows(t, h, 1, Bookmark{Name: "A", URL: from, Monitor: true})
	fileUnderAddress(t, h, from)
	if w := postTo(h.AutoHealApply, "POST", fmt.Sprintf(`{"pageId":1,"index":0,"url":%q,"newUrl":%q}`, from, from+"/")); w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	s := h.store.GetSettings()
	if !slices.Contains(s.QuickLaunchAdded, from+"/") || slices.Contains(s.QuickLaunchAdded, from) {
		t.Errorf("Quick launch: %v", s.QuickLaunchAdded)
	}
	for name, link := range s.DockerBookmarkLinks {
		if link != "1::"+from+"/" {
			t.Errorf("link of %s: %s", name, link)
		}
	}
}

// With the https address on another page as well, an Undo left everything there.
func TestUndoGivesBackWhatTheConversionMoved(t *testing.T) {
	for _, bothPinned := range []bool{false, true} {
		h := newTestHandlers(t)
		saveRows(t, h, 1, Bookmark{Name: "A", URL: "http://a.example/", CertHost: "a.example"})
		saveRows(t, h, 2, Bookmark{Name: "A too", URL: "https://a.example/"})
		fileUnderAddress(t, h, "http://a.example/")
		if bothPinned {
			if err := h.updateSettings(func(s *Settings) { s.QuickLaunchAdded = append(s.QuickLaunchAdded, "https://a.example/") }); err != nil {
				t.Fatal(err)
			}
		}
		wantWatch, wantStatus, wantLink, _ := addressState(h)
		postTo(h.HTTPSUpgrade, "POST", `{"items":[{"pageId":1,"url":"http://a.example/"}]}`)
		if watch, _, _, _ := addressState(h); watch == wantWatch {
			t.Fatal("the conversion moved nothing")
		}
		postTo(h.HTTPSUpgrade, "POST", `{"revert":true,"items":[{"pageId":1,"url":"https://a.example/"}]}`)
		watch, status, link, _ := addressState(h)
		if watch != wantWatch || status != wantStatus || link != wantLink {
			t.Errorf("after the undo: watch %v, status %v, link %v", watch, status, link)
		}
		added := h.store.GetSettings().QuickLaunchAdded
		if !slices.Contains(added, "http://a.example/") || slices.Contains(added, "https://a.example/") != bothPinned {
			t.Errorf("Quick launch after the undo: %v", added)
		}
	}
}

func TestMergeTakesTheCertificateExemptionAndTheMute(t *testing.T) {
	keeper := Bookmark{Name: "NAS", URL: "https://nas.lan"}
	mergeBookmarkMetadata(&keeper, []Bookmark{{Name: "NAS", URL: "https://nas.lan", Monitor: true, AllowInsecureTLS: true, NotifyMuted: true}})
	if !keeper.Monitor || !keeper.AllowInsecureTLS || !keeper.NotifyMuted {
		t.Errorf("monitor=%v insecure=%v muted=%v", keeper.Monitor, keeper.AllowInsecureTLS, keeper.NotifyMuted)
	}
	watched := Bookmark{Name: "NAS", URL: "https://nas.lan", Monitor: true}
	mergeBookmarkMetadata(&watched, []Bookmark{{Name: "NAS", URL: "https://nas.lan", Monitor: true, NotifyMuted: true}})
	if watched.NotifyMuted {
		t.Error("a keeper that sends alerts must go on sending them")
	}
}

func TestAnotherTimeZoneSendsNoSecondDigest(t *testing.T) {
	h, sent := digestTestHandlers(t, "")
	now := time.Date(2026, 10, 12, 8, 5, 0, 0, time.UTC)
	seedBroken(h, now)
	h.digestTick(context.Background(), now)
	first := len(*sent)
	if err := h.updateSettings(func(s *Settings) { s.MaintenanceTimeZone = "America/New_York" }); err != nil {
		t.Fatal(err)
	}
	h.digestTick(context.Background(), now.Add(time.Hour))
	h.digestTick(context.Background(), now.Add(5*time.Hour))
	if first != 1 || len(*sent) != 1 {
		t.Errorf("sent %d, then %d", first, len(*sent))
	}
}

func TestANewPreviewSourceDoesNotWaitForTheOldStamp(t *testing.T) {
	stored := BookmarkPreview{ImageSource: "https://a/old.png", IconSource: "https://a/i.png", Icon: "/i.png", ImageFetchedAt: time.Now().UnixMilli()}
	changed := BookmarkPreview{ImageSource: "https://a/new.png", IconSource: "https://a/i.png"}
	keepPreviewMedia(&changed, stored)
	if changed.Icon != "/i.png" || changed.ImageFetchedAt != 0 {
		t.Errorf("icon %q, stamp %d", changed.Icon, changed.ImageFetchedAt)
	}
	same := BookmarkPreview{ImageSource: "https://a/old.png", IconSource: "https://a/i.png"}
	keepPreviewMedia(&same, stored)
	if same.ImageFetchedAt != stored.ImageFetchedAt {
		t.Error("unchanged sources must keep their stamp")
	}
}

func TestABackupLeavesOutHeldNotices(t *testing.T) {
	for _, name := range []string{"notify-held.json", "notify-open.json"} {
		if p, ok := dataFilePolicyOf(name); !ok || p != dataNever {
			t.Errorf("%s travels with a backup", name)
		}
	}
}

func TestAStoppedContainersUsageIsNotStillDown(t *testing.T) {
	startFakeDocker(t)
	h := dockerTestHandlers(t)
	sent := notifyTitles(t, h)
	s := h.store.GetSettings()
	s.DockerNotify = true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	hold := func(name, kind string) {
		n := containerNotice("down", name, name+" "+kind, "", time.Now())
		n.Kind = kind
		h.trackOpenAlerts(noticeSourceContainer, []monitorNotification{n})
		h.holdNotices(noticeSourceContainer, []monitorNotification{n}, h.store.GetSettings(), time.Now())
	}
	hold("jellyfin", "usage")
	h.closeOpenAlerts([]string{usageAlertKey("jellyfin")})
	h.flushHeld(context.Background(), time.Now())
	if got := sent(); len(got) != 0 {
		t.Errorf("an ended spell was sent: %v", got)
	}
	hold("sonarr", "usage")
	h.flushHeld(context.Background(), time.Now())
	if got := sent(); len(got) == 0 {
		t.Error("a spell that is still going was dropped")
	}
}

func TestOfflineATypedDomainDateIsStored(t *testing.T) {
	h := newTestHandlers(t)
	t.Setenv(offlineModeEnv, "1")
	if err := h.store.AddBookmarkToPage(1, Bookmark{Name: "a", URL: "https://example.nl", CheckStatus: true}); err != nil {
		t.Fatal(err)
	}
	if err := h.updateSettings(func(s *Settings) {
		s.DomainExpiry = true
		s.DomainExpiryManual = map[string]string{"example.nl": time.Now().AddDate(0, 0, 5).Format("2006-01-02")}
	}); err != nil {
		t.Fatal(err)
	}
	h.refreshDomainExpiry(context.Background())
	if got := h.hostDomains()["example.nl"]; !got.Manual || got.ExpiresAt == 0 || len(got.NotifiedDays) == 0 || got.CheckedAt != 0 {
		t.Errorf("stored: %+v", got)
	}
}

func TestATemplateCheckWritesNothing(t *testing.T) {
	h := newTestHandlers(t)
	before := len(h.store.GetPages())
	id := bundledTemplateIDs[0]
	if w := postTo(h.ApplyOnboardingTemplate, "POST", fmt.Sprintf(`{"id":%q,"server":"http://192.168.1.10/dashboard","target":"new","check":true}`, id)); w.Code != http.StatusUnprocessableEntity {
		t.Errorf("a wrong address: %d", w.Code)
	}
	if w := postTo(h.ApplyOnboardingTemplate, "POST", fmt.Sprintf(`{"id":%q,"server":"192.168.1.10","target":"new","check":true}`, id)); w.Code != http.StatusOK {
		t.Errorf("a good address: %d %s", w.Code, w.Body.String())
	}
	if after := len(h.store.GetPages()); after != before {
		t.Errorf("the check made a page: %d, then %d", before, after)
	}
}
