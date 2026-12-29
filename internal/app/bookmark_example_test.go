package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// exampleFixture is a fresh install with the full starter set.
func exampleFixture(t *testing.T) *Handlers {
	t.Helper()
	useDemoSeed(t)
	t.Setenv("NEXTDASH_DISABLE_PREFETCH", "1")
	return newTestHandlers(t)
}

func examplesOn(list []Bookmark) int {
	n := 0
	for _, bm := range list {
		if bm.Example {
			n++
		}
	}
	return n
}

func exampleByURL(t *testing.T, h *Handlers, pageID int, url string) Bookmark {
	t.Helper()
	for _, bm := range h.store.GetBookmarksByPage(pageID) {
		if bm.URL == url {
			return bm
		}
	}
	t.Fatalf("no row %s on page %d", url, pageID)
	return Bookmark{}
}

func TestFreshInstallMarksEveryStarterLinkAsExample(t *testing.T) {
	h := exampleFixture(t)
	all := h.store.GetAllBookmarks()
	if len(all) == 0 {
		t.Fatal("no starter links")
	}
	if got := examplesOn(all); got != len(all) {
		t.Fatalf("examples = %d, want all %d", got, len(all))
	}
}

// An install that already has pages gets no marker: main seeded again on its
// own, and the test suite's minimal seed, stay as they were.
func TestExistingInstallGetsNoExampleMarker(t *testing.T) {
	useDemoSeed(t)
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)
	page := PageWithBookmarks{Page: Page{ID: 7, Name: "Mine"}, Bookmarks: []Bookmark{{Name: "Own", URL: "https://own.example"}}}
	data, _ := json.Marshal(page)
	if err := os.WriteFile(filepath.Join(dir, "bookmarks-7.json"), data, 0o644); err != nil {
		t.Fatal(err)
	}
	store := NewStore()
	if got := examplesOn(store.GetAllBookmarks()); got != 0 {
		t.Fatalf("re-seeded main on an existing install has %d examples, want 0", got)
	}

	t.Setenv("NEXTDASH_SEED", "minimal")
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	if got := examplesOn(NewStore().GetAllBookmarks()); got != 0 {
		t.Fatalf("minimal seed has %d examples, want 0", got)
	}
}

func TestOpeningAnExampleEndsIt(t *testing.T) {
	h := exampleFixture(t)
	list := h.store.GetBookmarksByPage(1)
	if err := h.store.TrackBookmarkOpenURL(1, 0, list[0].URL); err != nil {
		t.Fatal(err)
	}
	after := h.store.GetBookmarksByPage(1)
	if after[0].Example {
		t.Error("opened row is still an example")
	}
	if got := examplesOn(after); got != len(after)-1 {
		t.Errorf("examples = %d, want %d: one open touched more than its own row", got, len(after)-1)
	}
}

// The dashboard saves a page by sending the whole list back. A list without
// the field must not wipe it, a list that claims it must not set it, and the
// row that was edited loses it.
func TestPageSaveKeepsSetsAndClearsExampleOnlyAsTheServerSays(t *testing.T) {
	h := exampleFixture(t)
	body, rev := readPageList(t, h, 1)
	var rows []map[string]any
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		delete(row, "example")
	}
	rows[1]["name"] = "Renamed by me"
	rows = append(rows, map[string]any{"name": "Mine", "url": "https://mine.example", "example": true})
	out, _ := json.Marshal(rows)
	if rec := savePageList(h, 1, out, rev); rec.Code != http.StatusOK {
		t.Fatalf("save = %d %s", rec.Code, rec.Body.String())
	}
	after := h.store.GetBookmarksByPage(1)
	if after[0].Example != true {
		t.Error("an untouched row lost its marker to a save that left the field out")
	}
	if after[1].Example {
		t.Error("the renamed row is still an example")
	}
	if exampleByURL(t, h, 1, "https://mine.example").Example {
		t.Error("a client set the marker on its own row")
	}
	if got, want := examplesOn(after), len(after)-2; got != want {
		t.Errorf("examples = %d, want %d", got, want)
	}
}

func TestDraggingAnExampleEndsItButNotItsNeighbours(t *testing.T) {
	h := exampleFixture(t)
	list := h.store.GetBookmarksByPage(1)
	if len(list) < 5 {
		t.Fatal("need five rows")
	}
	// Row 0 dragged to after row 3; rows 1..4 keep their order among themselves.
	moved := list[0]
	next := append([]Bookmark{}, list[1:4]...)
	next = append(next, moved)
	next = append(next, list[4:]...)
	if _, err := h.store.SaveBookmarksByPageCarrying(1, next, carryServerOwnedBookmarkFields); err != nil {
		t.Fatal(err)
	}
	if exampleByURL(t, h, 1, moved.URL).Example {
		t.Error("the dragged row is still an example")
	}
	if got, want := examplesOn(h.store.GetBookmarksByPage(1)), len(list)-1; got != want {
		t.Errorf("examples = %d, want %d", got, want)
	}

	// Deleting a row moves nobody.
	rest := h.store.GetBookmarksByPage(1)
	if err := h.store.DeleteBookmarkAt(1, 2); err != nil {
		t.Fatal(err)
	}
	before := examplesOn(rest)
	if rest[2].Example {
		before--
	}
	if got := examplesOn(h.store.GetBookmarksByPage(1)); got != before {
		t.Errorf("after a delete examples = %d, want %d", got, before)
	}
}

func TestMovingAnExampleToAnotherPageEndsIt(t *testing.T) {
	h := exampleFixture(t)
	const otherPage = 2
	if err := h.store.SavePage(Page{ID: otherPage, Name: "other"}); err != nil {
		t.Fatal(err)
	}
	row := h.store.GetBookmarksByPage(1)[0]
	body, _ := json.Marshal(map[string]any{"toPage": otherPage, "items": []map[string]any{{"pageId": 1, "url": row.URL}}})
	rec := httptest.NewRecorder()
	h.MoveBookmarks(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/move", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("move = %d %s", rec.Code, rec.Body.String())
	}
	if exampleByURL(t, h, otherPage, row.URL).Example {
		t.Error("a moved row is still an example")
	}
}

// Every other writer: a PATCH that edits, a PATCH that tries to set it, an
// add that claims it, a merge of duplicates.
func TestOtherWritersCannotSetTheMarkerAndEditsEndIt(t *testing.T) {
	h := exampleFixture(t)
	list := h.store.GetBookmarksByPage(1)

	patch := func(url string, fields map[string]any) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"page": 1, "updates": []map[string]any{{"url": url, "fields": fields}}})
		rec := httptest.NewRecorder()
		h.PatchBookmarks(rec, httptest.NewRequest(http.MethodPatch, "/api/bookmarks", bytes.NewReader(body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("patch = %d %s", rec.Code, rec.Body.String())
		}
	}
	patch(list[0].URL, map[string]any{"note": "mine now"})
	if exampleByURL(t, h, 1, list[0].URL).Example {
		t.Error("a PATCH edit left the marker")
	}
	patch(list[0].URL, map[string]any{"example": true})
	if exampleByURL(t, h, 1, list[0].URL).Example {
		t.Error("a PATCH set the marker")
	}

	if err := h.store.AddBookmarkToPage(1, Bookmark{Name: "Added", URL: "https://added.example", Example: true}); err != nil {
		t.Fatal(err)
	}
	if exampleByURL(t, h, 1, "https://added.example").Example {
		t.Error("an add set the marker")
	}

	// A mutator that claims the marker on a row that never had it.
	_ = h.store.MutateBookmarksOnPage(1, func(rows []Bookmark) ([]Bookmark, error) {
		for i := range rows {
			if rows[i].URL == "https://added.example" {
				rows[i].Example = true
			}
		}
		return rows, nil
	})
	if exampleByURL(t, h, 1, "https://added.example").Example {
		t.Error("a store mutation set the marker on an own row")
	}

	keeper := list[1]
	mergeBookmarkMetadata(&keeper, []Bookmark{list[2]})
	if keeper.Example {
		t.Error("a merged keeper is still an example")
	}
}

// A check result, an icon or anything else the server writes by itself
// leaves the marker alone.
func TestServerWritesKeepTheMarker(t *testing.T) {
	h := exampleFixture(t)
	url := h.store.GetBookmarksByPage(1)[0].URL
	err := h.store.MutateBookmarksOnPage(1, func(rows []Bookmark) ([]Bookmark, error) {
		rows[0].LastChecked = 1
		rows[0].LastError = "HTTP 500"
		rows[0].PreviewTitle = "fetched"
		return rows, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if !exampleByURL(t, h, 1, url).Example {
		t.Error("a check result ended the marker")
	}
}

func TestReadyMadePageFromTheStartGuideIsExamples(t *testing.T) {
	h := exampleFixture(t)
	code, out := applyOnboardingTemplate(t, h, OnboardingTemplateRequest{ID: "homelab", Server: "192.168.1.10", Target: "new"})
	if code != http.StatusOK {
		t.Fatalf("apply = %d %v", code, out)
	}
	result, _ := out["result"].(map[string]any)
	pageID := int(result["pageId"].(float64))
	rows := h.store.GetBookmarksByPage(pageID)
	if len(rows) == 0 || examplesOn(rows) != len(rows) {
		t.Fatalf("ready-made page %d: %d of %d rows are examples", pageID, examplesOn(rows), len(rows))
	}
}

// The counts: examples are in the total and say whether they answer, and
// stay out of never opened, unchecked, missing preview and stale.
func TestHealthReportLeavesUntouchedExamplesOutOfHousekeeping(t *testing.T) {
	h := exampleFixture(t)
	report := h.buildBookmarkHealthReport()
	s := report.Summary
	if s.TotalBookmarks == 0 || s.ExampleCount != s.TotalBookmarks {
		t.Fatalf("total %d, examples %d: want every starter link counted as an example", s.TotalBookmarks, s.ExampleCount)
	}
	if s.UnusedCount != 0 || s.UncheckedCount != 0 || s.MissingPreviewCount != 0 || s.StaleCount != 0 {
		t.Fatalf("housekeeping counted examples: unused %d unchecked %d preview %d stale %d",
			s.UnusedCount, s.UncheckedCount, s.MissingPreviewCount, s.StaleCount)
	}
	if s.HealthyCount != s.TotalBookmarks {
		t.Errorf("healthy %d of %d", s.HealthyCount, s.TotalBookmarks)
	}

	// One edited (its own now, never opened), one broken (still an example).
	list := h.store.GetBookmarksByPage(1)
	body, rev := readPageList(t, h, 1)
	var rows []map[string]any
	_ = json.Unmarshal(body, &rows)
	rows[0]["name"] = "Mine now"
	out, _ := json.Marshal(rows)
	if rec := savePageList(h, 1, out, rev); rec.Code != http.StatusOK {
		t.Fatalf("save = %d", rec.Code)
	}
	_ = h.store.MutateBookmarksOnPage(1, func(r []Bookmark) ([]Bookmark, error) {
		r[1].LastChecked = 1
		r[1].LastError = "connection refused"
		return r, nil
	})

	report = h.buildBookmarkHealthReport()
	s = report.Summary
	if s.UnusedCount != 1 {
		t.Errorf("unused = %d, want 1: the edited row is the reader's and was never opened", s.UnusedCount)
	}
	if s.ExampleCount != s.TotalBookmarks-1 {
		t.Errorf("examples = %d, want %d", s.ExampleCount, s.TotalBookmarks-1)
	}
	if s.BrokenCount != 1 {
		t.Errorf("broken = %d, want 1: a broken example is still reported", s.BrokenCount)
	}
	for _, issue := range report.Issues {
		if issue.URL == list[0].URL && (issue.Example || !issueHasFlag(issue, "unused")) {
			t.Errorf("edited row: example %v flags %v", issue.Example, issue.Flags)
		}
		if issue.URL == list[1].URL && (!issue.Example || !issueHasFlag(issue, "broken")) {
			t.Errorf("broken example: example %v flags %v", issue.Example, issue.Flags)
		}
	}
	// The trend point and the digest read these same flags and counts.
	if p := trendPointFromSummary(s, 100, time.Now(), nil); p.Unused != 1 {
		t.Errorf("trend unused = %d, want 1", p.Unused)
	}
}
