package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const interruptedOld = "sonarr-nextdash-old-1764000000"

func interruptedID(c byte) string { return strings.Repeat(string(c), 64) }

// interruptedFixture is a daemon holding an update cut off in one of its
// three states: "missing", "stopped" or "leftover".
func interruptedFixture(t *testing.T, state string) (*fakeDocker, http.Handler) {
	t.Helper()
	f := startFakeDocker(t)
	t.Setenv("NEXTDASH_DOCKER_CONTROL", "1")
	f.add(fakeContainer{ID: interruptedID('a'), Name: interruptedOld, Image: "img:latest", State: "exited"})
	switch state {
	case "stopped":
		f.add(fakeContainer{ID: interruptedID('b'), Name: "sonarr", Image: "img:latest", State: "created"})
	case "leftover":
		f.add(fakeContainer{ID: interruptedID('b'), Name: "sonarr", Image: "img:latest", State: "running"})
	}
	h := dockerTestHandlers(t)
	dockerTimelines = newDockerTimeline()
	t.Cleanup(func() { dockerTimelines = newDockerTimeline() })
	return f, newDockerTestRouter(h)
}

func interruptedList(t *testing.T, router http.Handler) []dockerInterrupted {
	t.Helper()
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest("GET", "/api/docker/interrupted", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("list: code = %d body = %s", rec.Code, rec.Body)
	}
	var body struct {
		Items []dockerInterrupted `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body.Items
}

func interruptedPost(router http.Handler, action, id, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest("POST", "/api/docker/interrupted/"+action, strings.NewReader(`{"id":"`+id+`"}`))
	if token != "" {
		req.Header.Set("X-NextDash-Token", token)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func fakeHas(f *fakeDocker, name string) *fakeContainer {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, c := range f.containers {
		if c.Name == name {
			cp := *c
			return &cp
		}
	}
	return nil
}

func TestInterruptedUpdateStatesAreFound(t *testing.T) {
	for _, state := range []string{"missing", "stopped", "leftover"} {
		t.Run(state, func(t *testing.T) {
			_, router := interruptedFixture(t, state)
			items := interruptedList(t, router)
			if len(items) != 1 {
				t.Fatalf("items = %+v, want one", items)
			}
			it := items[0]
			if it.Name != "sonarr" || it.OldID != interruptedID('a') || it.Case != state || it.At != 1764000000*1000 {
				t.Fatalf("item = %+v", it)
			}
		})
	}
}

// Only the exact name an update gives counts. A container somebody named
// alike is not reported, and so can never be renamed or removed from here.
func TestInterruptedUpdateIgnoresLookAlikes(t *testing.T) {
	f, router := interruptedFixture(t, "leftover")
	f.mu.Lock()
	delete(f.containers, interruptedID('a'))
	f.mu.Unlock()
	for i, name := range []string{
		"sonarr-nextdash-old-", "sonarr-nextdash-old-abc", "sonarr-nextdash-older-1764000000",
		"sonarr-nextdash-old-1764000000-copy", "-nextdash-old-1764000000", "sonarr_nextdash_old_1764000000",
		"sonarr-nextdash-old-1764000000x", "sonarr-NEXTDASH-old-1764000000",
	} {
		f.add(fakeContainer{ID: strings.Repeat(string(rune('c'+i)), 64), Name: name, State: "exited"})
	}
	if items := interruptedList(t, router); len(items) != 0 {
		t.Fatalf("look-alikes reported: %+v", items)
	}
	if rec := interruptedPost(router, "finish", strings.Repeat("c", 64), ""); rec.Code != http.StatusNotFound {
		t.Fatalf("finish on a look-alike: code = %d body = %s", rec.Code, rec.Body)
	}
	if f.called("DELETE ") || f.called("POST /containers/") {
		t.Fatalf("nothing may be touched; calls = %v", f.calls)
	}
}

// The old container's name is the pattern the update itself gives, and while
// that update runs it is not reported.
func TestInterruptedUpdateNotReportedWhileRunning(t *testing.T) {
	f, h, c, _ := recreateFixture(t)
	t.Setenv("NEXTDASH_DOCKER_CONTROL", "1")
	var during, unlocked []dockerInterrupted
	f.onCreate = func() {
		// Called with the daemon's lock held: the list is built from its state.
		list := []dockerContainerSummary{}
		for _, fc := range f.containers {
			list = append(list, dockerContainerSummary{ID: fc.ID, Names: []string{"/" + fc.Name}, State: fc.State})
		}
		during = dockerInterruptedFrom(list, h.dockerHeld)
		unlocked = dockerInterruptedFrom(list, func(string) bool { return false })
	}
	rec := dockerPost(newDockerTestRouter(h), "/api/docker/containers/"+c.ID+"/update")
	if rec.Code != http.StatusOK {
		t.Fatalf("update: code = %d body = %s", rec.Code, rec.Body)
	}
	if len(unlocked) != 1 || unlocked[0].Name != "sonarr" || unlocked[0].OldID != c.ID || unlocked[0].Case != dockerInterruptedMissing {
		t.Fatalf("the renamed container must match the pattern: %+v", unlocked)
	}
	if len(during) != 0 {
		t.Fatalf("an update this process runs must not be reported: %+v", during)
	}
}

func TestInterruptedUpdateRestore(t *testing.T) {
	for _, state := range []string{"missing", "stopped"} {
		t.Run(state, func(t *testing.T) {
			f, router := interruptedFixture(t, state)
			rec := interruptedPost(router, "restore", interruptedID('a'), "")
			if rec.Code != http.StatusOK {
				t.Fatalf("code = %d body = %s", rec.Code, rec.Body)
			}
			back := fakeHas(f, "sonarr")
			if back == nil || back.ID != interruptedID('a') || back.State != "running" {
				t.Fatalf("the old container must be back under its name and running: %+v", back)
			}
			if fakeHas(f, interruptedOld) != nil {
				t.Fatal("the old name must be gone")
			}
			if state == "stopped" && !f.called("DELETE /containers/"+interruptedID('b')+"?v=false") {
				t.Fatalf("the new container that never ran is removed, volumes kept; calls = %v", f.calls)
			}
			if items := interruptedList(t, router); len(items) != 0 {
				t.Fatalf("nothing left to report: %+v", items)
			}
		})
	}
}

// A new container that runs is the update done: putting the old one back is
// refused and nothing is touched.
func TestInterruptedUpdateRestoreRefusedWhenNewRuns(t *testing.T) {
	f, router := interruptedFixture(t, "leftover")
	rec := interruptedPost(router, "restore", interruptedID('a'), "")
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "new-running") {
		t.Fatalf("code = %d body = %s", rec.Code, rec.Body)
	}
	if f.called("DELETE ") || f.called("POST /containers/") {
		t.Fatalf("nothing may be touched; calls = %v", f.calls)
	}
}

func TestInterruptedUpdateFinish(t *testing.T) {
	for _, state := range []string{"stopped", "leftover"} {
		t.Run(state, func(t *testing.T) {
			f, router := interruptedFixture(t, state)
			rec := interruptedPost(router, "finish", interruptedID('a'), "")
			if rec.Code != http.StatusOK {
				t.Fatalf("code = %d body = %s", rec.Code, rec.Body)
			}
			if fakeHas(f, interruptedOld) != nil || !f.called("DELETE /containers/"+interruptedID('a')+"?v=false") {
				t.Fatalf("the old container must be removed, volumes kept; calls = %v", f.calls)
			}
			now := fakeHas(f, "sonarr")
			if now == nil || now.ID != interruptedID('b') || now.State != "running" {
				t.Fatalf("the new container must run: %+v", now)
			}
		})
	}
	t.Run("missing", func(t *testing.T) {
		f, router := interruptedFixture(t, "missing")
		rec := interruptedPost(router, "finish", interruptedID('a'), "")
		if rec.Code != http.StatusConflict || f.called("DELETE ") {
			t.Fatalf("with no new container the old one must stay: code = %d calls = %v", rec.Code, f.calls)
		}
	})
}

func TestInterruptedUpdateActionGates(t *testing.T) {
	t.Run("control off", func(t *testing.T) {
		f, router := interruptedFixture(t, "missing")
		t.Setenv("NEXTDASH_DOCKER_CONTROL", "")
		rec := interruptedPost(router, "restore", interruptedID('a'), "")
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), reasonDockerControlOff) || f.called("POST /containers/") {
			t.Fatalf("code = %d body = %s calls = %v", rec.Code, rec.Body, f.calls)
		}
		// Reading still works: the row says what happened even without control.
		if items := interruptedList(t, router); len(items) != 1 {
			t.Fatalf("items = %+v", items)
		}
	})
	t.Run("write token", func(t *testing.T) {
		f, router := interruptedFixture(t, "missing")
		t.Setenv("NEXTDASH_WRITE_TOKEN", "tok")
		if rec := interruptedPost(router, "restore", interruptedID('a'), ""); rec.Code != http.StatusUnauthorized || f.called("POST /containers/") {
			t.Fatalf("code = %d calls = %v", rec.Code, f.calls)
		}
		if rec := interruptedPost(router, "restore", interruptedID('a'), "tok"); rec.Code != http.StatusOK {
			t.Fatalf("with the token: code = %d body = %s", rec.Code, rec.Body)
		}
	})
	t.Run("demo", func(t *testing.T) {
		f, router := interruptedFixture(t, "missing")
		t.Setenv("NEXTDASH_DEMO", "1")
		if rec := interruptedPost(router, "restore", interruptedID('a'), ""); rec.Code != http.StatusForbidden || f.called("POST /containers/") {
			t.Fatalf("code = %d calls = %v", rec.Code, f.calls)
		}
		if items := interruptedList(t, router); len(items) != 0 {
			t.Fatalf("the demo reports nothing: %+v", items)
		}
	})
	t.Run("remote host", func(t *testing.T) {
		f, router := interruptedFixture(t, "missing")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("POST", "/api/docker/interrupted/restore?host=nas", strings.NewReader(`{"id":"`+interruptedID('a')+`"}`)))
		if rec.Code != http.StatusForbidden || f.called("POST /containers/") {
			t.Fatalf("code = %d calls = %v", rec.Code, f.calls)
		}
	})
}

// The start-up look writes one timeline line per interrupted update, once,
// and waits for a daemon that does not answer yet.
func TestInterruptedUpdateScanWritesTimelineOnce(t *testing.T) {
	f, _ := interruptedFixture(t, "missing")
	freshBackgroundTasks(t)
	h := dockerTestHandlers(t)
	f.mu.Lock()
	f.failList = 2
	f.mu.Unlock()
	previous := dockerInterruptedRetry
	dockerInterruptedRetry = 10 * time.Millisecond
	t.Cleanup(func() { dockerInterruptedRetry = previous })

	stop := make(chan struct{})
	defer close(stop)
	h.StartInterruptedUpdateScan(stop)
	if left := backgroundTasks.wait(3 * time.Second); len(left) != 0 {
		t.Fatalf("the scan did not finish: %v", left)
	}
	if !h.scanInterruptedUpdatesOnce() { // a second start finds the same container
		t.Fatal("second scan failed")
	}
	var lines []dockerTimelineEntry
	for _, e := range dockerTimelines.forContainer("sonarr") {
		if e.Kind == dockerInterruptedKind {
			lines = append(lines, e)
		}
	}
	if len(lines) != 1 || lines[0].Detail != interruptedOld || time.Since(time.UnixMilli(lines[0].At)) > time.Minute {
		t.Fatalf("timeline = %+v, want one line", lines)
	}
	if f.called("POST /containers/") || f.called("DELETE ") {
		t.Fatalf("finding it changes nothing; calls = %v", f.calls)
	}
}
