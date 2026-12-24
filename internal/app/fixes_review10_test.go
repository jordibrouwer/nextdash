package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// ---- MCP and the assistant ----

func review10MCP(t *testing.T) (*Handlers, int) {
	t.Helper()
	h := newTestHandlers(t)
	s := h.store.GetSettings()
	s.MCPEnabled, s.MCPNetTools, s.MCPBookmarksWrite, s.AIEnabled, s.NetToolsEnabled = true, true, true, true, true
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	return h, h.store.GetPages()[0].ID
}

func TestReview10ChecksAddedAtTheSameTime(t *testing.T) {
	h, page := review10MCP(t)
	for i := range 8 {
		u := fmt.Sprintf("https://n%d.example.com/", i)
		if err := h.store.AddBookmarkToPage(page, Bookmark{Name: u, URL: u}); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		for _, kind := range []string{`"type":"tcp","port":22`, `"type":"ping"`} {
			wg.Go(func() {
				params, _ := json.Marshal(map[string]any{"name": "set_net_check", "arguments": json.RawMessage(`{"url":"` + u + `",` + kind + `}`)})
				_, _ = h.mcpCallTool(httptest.NewRequest("POST", "/api/mcp", nil), params)
			})
		}
		wg.Wait()
		if n := len(findBookmarkByURLKey(h.store, canonicalBookmarkURLKey(u)).Checks); n != 2 {
			t.Fatalf("round %d: %d checks stored", i, n)
		}
	}
}

func TestReview10LongCheckListKeepsItsTotal(t *testing.T) {
	rows := make([]any, 300)
	for i := range rows {
		rows[i] = map[string]any{"name": strings.Repeat("x", 100), "n": i}
	}
	text, ok := aiFitPayload(map[string]any{"checks": rows, "total": 300}, 16000)
	if !ok || !json.Valid([]byte(text)) || !strings.Contains(text, `"total":300`) {
		t.Errorf("ok=%v, %d bytes", ok, len(text))
	}
}

func TestReview10ApplyAllSaysWhyNot(t *testing.T) {
	h, _ := review10MCP(t)
	s := h.store.GetSettings()
	aiAppendTurn("", "q", aiMessage{Role: "assistant", Proposals: []aiProposal{{ID: "u1", Tool: "create_category",
		Arguments: json.RawMessage(`{"page":1,"name":"a"}`), Status: "pending"}}}, s, time.Now())
	s.MCPBookmarksWrite = false
	if err := h.store.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	h.AIApplyAllHandler(rec, httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(`{"ids":["u1"]}`)))
	if !strings.Contains(rec.Body.String(), aiGroupOffLine) {
		t.Errorf("answer: %s", rec.Body)
	}
	if p, _ := aiFindProposal("u1"); p.Status != "pending" {
		t.Errorf("stored as %q", p.Status)
	}
}

func TestReview10MoveIsLoggedOnTheNewPage(t *testing.T) {
	h, _, second := twoPageMCPInstall(t)
	turnOnBookmarksWrite(t, h)
	resetActivityLogForTest(activityLogConfig{enabled: map[string]bool{activityCategoryMutate: true}})
	lines := fmt.Sprint(captureActivityLogs(t, func() {
		toolCall(t, h, "move_bookmark", `{"url":"https://radarr.example/","to_page":`+fmt.Sprint(second)+`}`)
	}))
	if !strings.Contains(lines, fmt.Sprintf(`"pageId":%d`, second)) {
		t.Errorf("logged: %s", lines)
	}
}

// ---- The store ----

func TestReview10PageWithoutCategoriesStaysSo(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SavePage(Page{ID: 7, Name: "Seven"}); err != nil {
		t.Fatal(err)
	}
	if n := len(h.store.GetCategoriesByPage(7)); n != 1 {
		t.Fatalf("a new page has %d categories", n)
	}
	if err := h.store.SaveCategoriesByPage(7, []Category{}); err != nil {
		t.Fatal(err)
	}
	if err := h.store.SavePage(Page{ID: 7, Name: "Renamed"}); err != nil {
		t.Fatal(err)
	}
	if got := h.store.GetCategoriesByPage(7); len(got) != 0 {
		t.Errorf("after a rename: %+v", got)
	}
}

func TestReview10TagRenamedToANameNotAllowed(t *testing.T) {
	h := newTestHandlers(t)
	if err := h.store.SaveBookmarksByPage(1, []Bookmark{{Name: "a", URL: "https://a.example/", Tags: []string{"old"}}}); err != nil {
		t.Fatal(err)
	}
	if rec := review3Post(h.RewriteTag, `{"from":"old","to":"r<d>"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("status %d", rec.Code)
	}
	if got := h.store.GetBookmarksByPage(1)[0].Tags; len(got) != 1 || got[0] != "old" {
		t.Errorf("tags = %v", got)
	}
}

func TestReview10TrashOutlivesDamagedSettings(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	s := fs.GetSettings()
	s.TrashRetentionDays, s.TrashMaxItems = trashNoLimit, trashNoLimit
	if err := fs.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	old := TrashedBookmark{ID: "o", PageID: 1, Bookmark: Bookmark{Name: "o", URL: "https://o.example/"}, DeletedAt: time.Now().AddDate(0, 0, -100).UnixMilli()}
	if err := fs.AddTrashedBookmarks([]TrashedBookmark{old}); err != nil {
		t.Fatal(err)
	}
	fresh := &FileStore{dataDir: fs.dataDir, settingsFile: fs.settingsFile}
	if err := os.WriteFile(fs.settingsFile, []byte(`{"theme":`), 0o600); err != nil {
		t.Fatal(err)
	}
	if n, err := fresh.PruneTrash(); n != 0 || err != nil || len(fresh.GetTrashItems()) != 1 {
		t.Errorf("dropped %d, %v", n, err)
	}
}

func TestReview10RefusedRestoreKeepsAnExpiredItem(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	old := TrashedBookmark{ID: "o", PageID: 1, Bookmark: Bookmark{Name: "o", URL: "https://o.example/"}, DeletedAt: time.Now().AddDate(0, 0, -31).UnixMilli()}
	if err := fs.saveTrashDataLocked(TrashData{Items: []TrashedBookmark{old}}); err != nil {
		t.Fatal(err)
	}
	item, err := fs.TakeTrashItem("o")
	if err != nil {
		t.Fatal(err)
	}
	if err := fs.ReturnTrashItem(item); err != nil || len(fs.GetTrashItems()) != 1 {
		t.Errorf("%d left, %v", len(fs.GetTrashItems()), err)
	}
}

func TestReview10DamagedTrashIsSetAside(t *testing.T) {
	h := newTestHandlers(t)
	fs := h.store.(*FileStore)
	if err := os.WriteFile(fs.trashFile(), []byte(`{"items":[`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := fs.PruneTrash(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(fs.trashFile() + ".broken"); err != nil {
		t.Error(err)
	}
	if err := fs.AddTrashedBookmarks([]TrashedBookmark{{PageID: 1, Bookmark: Bookmark{Name: "x", URL: "https://x.example/"}}}); err != nil {
		t.Error(err)
	}
}

// ---- Compose ----

func TestReview10FailedDownThatLeftNothing(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	f.mu.Lock()
	f.containers[r3WebID].State, f.containers[r3WebID].ExitCode = "exited", 1
	f.mu.Unlock()
	r3Wait(t, "problem", r3StateIs(t, router, composeWatchProblem))
	r3Wait(t, "notice", func() bool { return len(readOpenFile().Open) == 1 })
	p := r3Project()
	composeDownStore(p.Name, &p)
	f.mu.Lock()
	delete(f.containers, r3WebID)
	f.helperExit = 1
	f.mu.Unlock()
	r3Do(t, router, "POST", "/api/docker/compose/media/down", "", "")
	if n := len(readOpenFile().Open); n != 0 {
		t.Errorf("%d notices for a stack that is gone", n)
	}
}

func TestReview10FailedRestartKeepsTheStop(t *testing.T) {
	f, _, _, router := r3Fixture(t)
	composeWatchWindow = 700 * time.Millisecond
	review9AddDB(f)
	r3Do(t, router, "POST", "/api/docker/compose/media/up", "", "")
	r3Wait(t, "first poll", func() bool { return len(r3WatchState(t, router)["services"].([]any)) == 2 })
	r3Do(t, router, "POST", "/api/docker/containers/media-db-1/stop", "", "")
	f.mu.Lock()
	f.containers[review9DBID].State, f.containers[review9DBID].ExitCode = "exited", 137
	f.helperExit = 1
	f.mu.Unlock()
	r3Do(t, router, "POST", "/api/docker/compose/media/restart", "", "")
	r3Wait(t, "an end", func() bool {
		s := r3WatchState(t, router)["state"]
		return s != composeWatchWatching && s != composeWatchSlow
	})
	if st := r3WatchState(t, router); st["state"] == composeWatchProblem {
		t.Errorf("the stop reads as a crash: %v", st["problem"])
	}
}
