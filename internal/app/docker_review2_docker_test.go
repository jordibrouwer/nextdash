package app

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestReview2UnreadableStateFilesAreNotWrittenOver(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads a file whatever its mode")
	}
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	now := time.Now()
	hs := newGlancesHost("review2")
	files := map[string]string{
		dockerTimelineFilePath(): `{"a":[{"at":` + strconv.FormatInt(now.UnixMilli(), 10) + `,"kind":"crash"}]}`,
		unraidEventsFilePath():   `{"entries":[{"at":1,"event":"old","title":"old"}]}`,
		composeAppliedPath():     `{"old":{"/f":"x"}}`,
		dockerBindSizesPath():    `{"/old":{"bytes":1,"at":1}}`,
		hs.historyPath():         `{"version":1,"series":{"cpu":{"fine":[[` + strconv.FormatInt(now.UnixMilli(), 10) + `,1]]}}}`,
		hs.incidentsPath():       `[{"kind":"cpu","start":1,"end":2}]`,
	}
	for path, body := range files {
		if err := os.WriteFile(path, []byte(body), 0); err != nil {
			t.Fatal(err)
		}
	}
	dockerBindSizes.mu.Lock()
	oldData, oldLoaded := dockerBindSizes.data, dockerBindSizes.loaded
	dockerBindSizes.data, dockerBindSizes.loaded = map[string]dockerBindSize{}, false
	dockerBindSizes.mu.Unlock()
	t.Cleanup(func() {
		dockerBindSizes.mu.Lock()
		dockerBindSizes.data, dockerBindSizes.loaded = oldData, oldLoaded
		dockerBindSizes.mu.Unlock()
	})

	tl := newDockerTimeline()
	tl.add("b", dockerTimelineEntry{At: now.UnixMilli(), Kind: "start"})
	_ = tl.flush()
	recordUnraidEvents([]monitorNotification{unraidNotice("x", "new", "", now)}, now)
	composeAppliedStore("new", map[string]string{"/g": "y"})
	rememberDockerBindSize("/new", dockerBindSize{Bytes: 2, At: 2})
	hs.loadHistory()
	hs.loadIncidents()
	hs.record(now.UnixMilli()+1000, map[string]float64{"cpu": 2})
	hs.saveHistory()

	for path, body := range files {
		if err := os.Chmod(path, 0o600); err != nil {
			t.Fatal(err)
		}
		if got, _ := os.ReadFile(path); string(got) != body {
			t.Errorf("%s was written over: %s", filepath.Base(path), got)
		}
	}

	// Readable again: what was held in memory is written beside what was there.
	if err := tl.flush(); err != nil {
		t.Fatal(err)
	}
	hs.saveHistory()
	rememberDockerBindSize("/third", dockerBindSize{Bytes: 3, At: 3})
	if got, _ := os.ReadFile(dockerBindSizesPath()); !strings.Contains(string(got), "/old") || !strings.Contains(string(got), "/new") {
		t.Errorf("bind sizes after the retry: %s", got)
	}
	got, _ := os.ReadFile(dockerTimelineFilePath())
	if !strings.Contains(string(got), `"a"`) || !strings.Contains(string(got), `"b"`) {
		t.Errorf("timeline after the retry: %s", got)
	}
	got, _ = os.ReadFile(hs.historyPath())
	if !strings.Contains(string(got), ",1]") || !strings.Contains(string(got), ",2]") {
		t.Errorf("history after the retry: %s", got)
	}
	got, _ = os.ReadFile(hs.incidentsPath())
	if !strings.Contains(string(got), `"cpu"`) {
		t.Errorf("incidents after the retry: %s", got)
	}
}

func TestReview2MaskedDuplicateEnvLines(t *testing.T) {
	orig := []byte("DB_PASS=old\nX=1\nDB_PASS=new\n")
	view, _ := redactEnvFile(orig)
	if out, merr := composeMergeMaskedEnv(orig, view); merr != nil || string(out) != string(orig) {
		t.Fatalf("untouched: %q %v", out, merr)
	}
	deleted := strings.SplitN(string(view), "\n", 2)[1]
	out, merr := composeMergeMaskedEnv(orig, []byte(deleted))
	if merr == nil || merr.Reason != composeMaskUnmatched || merr.Name != "DB_PASS" || merr.Line != 2 {
		t.Fatalf("one of two deleted: %q %+v", out, merr)
	}
}

func TestReview2RedactCommandsAndEveryDocument(t *testing.T) {
	src := "services:\n  a:\n    command: redis-server --requirepass hunter2\n    healthcheck:\n      test: mysqladmin ping -u root --password=hunter3\n  c:\n    command: --password=hunter5\n  d:\n    healthcheck:\n      test: [\"CMD-SHELL\", \"redis-cli --pass hunter6 ping\"]\n---\nservices:\n  z:\n    environment:\n      DB_PASSWORD: hunter7\n"
	out, masked, yerr := redactComposeYAML([]byte(src))
	if yerr != nil || strings.Contains(string(out), "hunter") {
		t.Fatalf("%v\n%s", yerr, out)
	}
	for _, m := range masked {
		got, ok := composeFindMasked(composeMaskedOf([]byte(src)), m.Key, m.Line, m.Index)
		if !ok || !strings.Contains(got, "hunter") {
			t.Errorf("reveal %s: %q %v", m.Key, got, ok)
		}
	}
	if !composeMaskAdded([]byte(src), out) {
		t.Error("saving the view must be refused")
	}
	// A file that does not parse is masked line by line.
	broken, _, yerr := redactComposeYAML([]byte("services: [\n  command: redis-server --requirepass hunter8\n"))
	if yerr == nil || strings.Contains(string(broken), "hunter8") {
		t.Errorf("fallback: %v\n%s", yerr, broken)
	}

	plain := "services:\n  a:\n    command: redis-server --appendonly yes --port 6379\n    entrypoint: [\"/bin/sh\", \"-c\", \"exec app --key-file /certs/a.pem --auth true\"]\n    healthcheck:\n      test: mongosh --authenticationDatabase admin --password \"$$MONGO_PASSWORD\" --quiet\n  b:\n    command: redis-server --requirepass ${REDIS_PASS}\n"
	if out, _, _ := redactComposeYAML([]byte(plain)); string(out) != plain {
		t.Errorf("ordinary commands were masked:\n%s", out)
	}
}

func TestReview2MutedOutageStillOpenIsAnnounced(t *testing.T) {
	var m glancesNoticeMemory
	hs := newGlancesHost("review2")
	hs.setBeat(5 * time.Minute)
	now := time.Now()
	beat := func(bad bool) []bool {
		var out []bool
		for _, ev := range hs.observe(now.UnixMilli(), []glancesObservation{{Kind: "down", Bad: bad}}) {
			out = append(out, m.allow(ev, now))
		}
		now = now.Add(time.Minute)
		return out
	}
	beat(true)
	beat(false)
	if got := beat(true); len(got) != 1 || got[0] {
		t.Fatalf("the second opening is muted: %v", got)
	}
	if due := m.overdue(now); len(due) != 0 {
		t.Fatalf("within the cooldown: %v", due)
	}
	now = now.Add(glancesNoticeCooldown)
	beat(true)
	due := m.overdue(now)
	if len(due) != 1 {
		t.Fatalf("after the cooldown: %v", due)
	}
	// The beat that brings no event is the one that sends it.
	h := newTestHandlers(t)
	hs.notices.lastOpen = map[string]time.Time{due[0]: time.Now().Add(-glancesNoticeCooldown)}
	hs.notices.muted = map[string]bool{due[0]: true}
	h.glancesNotify(context.Background(), GlancesConfig{Notify: []string{"down"}}, hs, nil)
	if hs.notices.muted[due[0]] {
		t.Error("the open incident was not announced")
	}
}

func TestReview2QuietSummaryKeepsEveryUnraidAlert(t *testing.T) {
	now := time.Now()
	var held []heldNotice
	for _, n := range []monitorNotification{
		unraidNotice("array-stopped", "The Unraid array stopped", "", now),
		unraidNotice("disk-errors", "disk3 has 12 errors", "", now),
	} {
		held = append(held, heldNotice{Source: noticeSourceUnraid, Notice: n})
	}
	if got := summariseHeld(held); len(got.Other) != 2 {
		t.Errorf("%+v", got)
	}
}

func TestReview2NoStableAgainForAStoppedContainer(t *testing.T) {
	n := newContainerNotifier()
	ok := func(string, string) bool { return true }
	now := time.Now()
	ev := func(action string) {
		var e dockerEvent
		e.Type, e.Action = "container", action
		e.Actor.Attributes = map[string]string{"name": "api", "exitCode": "1"}
		n.event(e, now, ok)
		now = now.Add(2 * time.Second)
	}
	for i := 0; i < 4; i++ {
		ev("die")
		ev("start")
	}
	ev("kill")
	ev("die")
	ev("destroy")
	if got := n.tick(now.Add(dockerNotifyLoopWindow), ok); len(got) != 0 {
		t.Errorf("notices = %+v", got)
	}
	if ended := n.takeEnded(); len(ended) != 1 || ended[0] != "container:api" {
		t.Errorf("ended = %v", ended)
	}
}

func TestReview2ADaemonThatDoesNotAnswerKeepsUsageSpells(t *testing.T) {
	h := dockerTestHandlers(t)
	s := h.store.GetSettings()
	s.DockerStatsHistory, s.DockerUsageAlerts, s.DockerNotify = true, true, true
	h.store.SaveSettings(s)
	t.Setenv("NEXTDASH_DOCKER_SOCKET", filepath.Join(t.TempDir(), "gone.sock"))
	old := dockerUsageWatchState.hot
	dockerUsageWatchState.hot = map[string]bool{"sonarr": true}
	t.Cleanup(func() { dockerUsageWatchState.hot = old })
	h.sampleDockerStatsOnce()
	if !dockerUsageWatchState.hot["sonarr"] {
		t.Error("the spell was forgotten on a list error")
	}
}

func TestReview2NoRemindersAboutARemovedContainer(t *testing.T) {
	f := startFakeDocker(t)
	f.add(fakeContainer{ID: strings.Repeat("a", 64), Name: "kept", State: "exited"})
	h := dockerTestHandlers(t)
	s := h.store.GetSettings()
	s.DockerNotify = true
	h.store.SaveSettings(s)
	alerts := []openAlert{
		{Key: "container:kept", Source: noticeSourceContainer, Name: "kept"},
		{Key: "container:gone", Source: noticeSourceContainer, Name: "gone"},
	}
	h.trackOpenAlerts(noticeSourceContainer, []monitorNotification{
		containerNotice("down", "kept", "t", "", time.Now()), containerNotice("down", "gone", "t", "", time.Now())})
	wanted := h.openAlertWanted()
	if !wanted(alerts[0]) || wanted(alerts[1]) {
		t.Errorf("kept=%v gone=%v", wanted(alerts[0]), wanted(alerts[1]))
	}
	t.Setenv("NEXTDASH_DOCKER_SOCKET", filepath.Join(t.TempDir(), "gone.sock"))
	if !h.openAlertWanted()(alerts[1]) {
		t.Error("nothing is dropped when the daemon does not answer")
	}
}

func TestReview2ComposeLogSkipsAServiceItCannotRead(t *testing.T) {
	fastLogSettle(t)
	f, _, _, router := composeExtFixture(t)
	f.mu.Lock()
	f.containers[composeExtDBID].LogsFail = true
	f.mu.Unlock()
	code, lines := composeLogLines(t, router, "", "")
	if code != 200 || len(lines) != 3 {
		t.Fatalf("%d %+v", code, lines)
	}
	if code, _ := composeLogLines(t, router, "?service=db", ""); code == 200 {
		t.Error("nothing readable is still an error")
	}
}
