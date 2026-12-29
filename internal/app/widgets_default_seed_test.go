package app

import (
	"encoding/json"
	"os"
	"testing"
)

/*
A fresh install has a widget on its page, not only bookmarks.

A page being able to hold something other than links was a v1.4.0 feature that
nothing on a new install mentioned: widgets were a config section you had to go
looking for, which is a poor way to find out the thing exists. One health block
ships on the seeded page, below the categories it summarises.
*/
func TestFreshInstallSeedsAHealthWidget(t *testing.T) {
	useDemoSeed(t)
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	store := NewStore()

	widgets, order := store.GetPageBlocks(1)

	if len(widgets) != 5 {
		t.Fatalf("seeded widgets = %d, want 5 (health, trend, notes, the feed news and the garden)", len(widgets))
	}
	if widgets[4].Type != WidgetTypeGarden || widgets[4].ID != defaultGardenWidgetID {
		t.Errorf("fifth seeded widget = %+v, want the garden", widgets[4])
	}
	if widgets[3].Type != WidgetTypeFeedNews || widgets[3].ID != defaultFeedNewsWidgetID {
		t.Errorf("fourth seeded widget = %+v, want the Watch feeds news widget", widgets[3])
	}
	if widgets[1].Type != WidgetTypeTrend || widgets[1].ID != defaultTrendWidgetID {
		t.Errorf("second seeded widget = %+v, want the trend widget", widgets[1])
	}
	if widgets[2].Type != WidgetTypeNotes || widgets[2].ID != defaultNotesWidgetID {
		t.Errorf("third seeded widget = %+v, want the notes widget", widgets[2])
	}
	w := widgets[0]
	if w.Type != WidgetTypeHealth {
		t.Errorf("seeded widget type = %q, want %q", w.Type, WidgetTypeHealth)
	}
	if w.ID != defaultHealthWidgetID {
		t.Errorf("seeded widget id = %q, want the fixed %q", w.ID, defaultHealthWidgetID)
	}
	// The prefix is what tells a block id apart from a category slug; a seeded
	// id that failed this would be drawn as a missing category.
	if !isWidgetID(w.ID) {
		t.Errorf("seeded widget id %q does not read as a widget id", w.ID)
	}

	categories := store.GetCategoriesByPage(1)

	// Health, trend, the feed news and the garden close the page, after the
	// links and the notes: the links are what a dashboard is opened for.
	if len(order) < 4 || order[len(order)-4] != defaultHealthWidgetID || order[len(order)-3] != defaultTrendWidgetID ||
		order[len(order)-2] != defaultFeedNewsWidgetID || order[len(order)-1] != defaultGardenWidgetID {
		t.Fatalf("block order = %v, want health, trend, the feed news and the garden last", order)
	}
	// And every category is still placed, or the ones left out would not draw.
	for _, c := range categories {
		found := false
		for _, id := range order {
			if id == c.ID {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("category %q is missing from the block order", c.ID)
		}
	}
	if len(order) != len(categories)+len(widgets) {
		t.Errorf("block order has %d entries, want %d categories plus the five widgets",
			len(order), len(categories))
	}
}

// An install that predates the notes widget gets one, once, last on its first
// page; deleting it afterwards is final.
func TestExistingInstallGetsANotesWidgetOnce(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	// As an install updated from before the widget: only health, no marker.
	if err := fs.SavePageBlocks(1, []Widget{{ID: defaultHealthWidgetID, Type: WidgetTypeHealth, Config: map[string]any{}}},
		[]string{defaultHealthWidgetID}); err != nil {
		t.Fatal(err)
	}
	clearMigrationMarker(t, fs, "notesWidgetSeeded")

	fs.migrateNotesWidgetOnFirstPage()
	widgets, order := fs.GetPageBlocks(1)
	if len(widgets) != 2 || widgets[1].Type != WidgetTypeNotes {
		t.Fatalf("widgets after the migration = %+v, want health then notes", widgets)
	}
	if order[len(order)-1] != defaultNotesWidgetID {
		t.Errorf("block order = %v, want the notes widget last", order)
	}

	// Deleted by the reader, and not brought back by the next start.
	if err := fs.SavePageBlocks(1, widgets[:1], order[:len(order)-1]); err != nil {
		t.Fatal(err)
	}
	fs.migrateNotesWidgetOnFirstPage()
	if after, _ := fs.GetPageBlocks(1); len(after) != 1 {
		t.Errorf("the migration ran twice: %d widgets", len(after))
	}
}

func TestNotesMigrationSkipsAnInstallThatAlreadyHasOne(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	mine := Widget{ID: "w_mine00000001", Type: WidgetTypeNotes, Config: map[string]any{"text": "keep me"}}
	if err := fs.SavePageBlocks(1, []Widget{mine}, []string{mine.ID}); err != nil {
		t.Fatal(err)
	}
	clearMigrationMarker(t, fs, "notesWidgetSeeded")

	fs.migrateNotesWidgetOnFirstPage()
	widgets, _ := fs.GetPageBlocks(1)
	if len(widgets) != 1 || widgets[0].ID != mine.ID {
		t.Fatalf("widgets = %+v, want only the one the reader made", widgets)
	}
}

func clearMigrationMarker(t *testing.T, fs *FileStore, key string) {
	t.Helper()
	raw, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return
	}
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	delete(m, key)
	out, _ := json.Marshal(m)
	_ = os.WriteFile(fs.settingsFile, out, 0o644)
}

// An install that predates the Watch feeds news widget gets one, once, last on
// its first page; deleting it afterwards is final.
func TestExistingInstallGetsAFeedNewsWidgetOnce(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	if err := fs.SavePageBlocks(1, []Widget{{ID: defaultHealthWidgetID, Type: WidgetTypeHealth, Config: map[string]any{}}},
		[]string{defaultHealthWidgetID}); err != nil {
		t.Fatal(err)
	}
	clearMigrationMarker(t, fs, "feedNewsWidgetSeeded")

	fs.migrateFeedNewsWidgetOnFirstPage()
	widgets, order := fs.GetPageBlocks(1)
	if len(widgets) != 2 || widgets[1].Type != WidgetTypeFeedNews {
		t.Fatalf("widgets after the migration = %+v, want health then the feed news", widgets)
	}
	if order[len(order)-1] != defaultFeedNewsWidgetID {
		t.Errorf("block order = %v, want the feed news widget last", order)
	}

	if err := fs.SavePageBlocks(1, widgets[:1], order[:len(order)-1]); err != nil {
		t.Fatal(err)
	}
	fs.migrateFeedNewsWidgetOnFirstPage()
	if after, _ := fs.GetPageBlocks(1); len(after) != 1 {
		t.Errorf("the migration ran twice: %d widgets", len(after))
	}
}

func TestFeedNewsMigrationSkipsAnInstallThatAlreadyHasOne(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	mine := Widget{ID: "w_mine00000002", Type: WidgetTypeFeedNews, Config: map[string]any{"layout": "chips"}}
	if err := fs.SavePageBlocks(1, []Widget{mine}, []string{mine.ID}); err != nil {
		t.Fatal(err)
	}
	clearMigrationMarker(t, fs, "feedNewsWidgetSeeded")

	fs.migrateFeedNewsWidgetOnFirstPage()
	widgets, _ := fs.GetPageBlocks(1)
	if len(widgets) != 1 || widgets[0].ID != mine.ID {
		t.Fatalf("widgets = %+v, want only the one the reader made", widgets)
	}
}

// A settings save must not drop the marker: a widget the reader deleted would
// come back on the next start.
func TestFeedNewsMarkerSurvivesASettingsSave(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	fs.migrateFeedNewsWidgetOnFirstPage()
	settings := fs.GetSettings()
	if err := fs.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if !fs.migrationMarkerSet("feedNewsWidgetSeeded") {
		t.Fatal("the marker was dropped by a settings save")
	}
}

// The garden, by the way an update really goes: a start on data from before it,
// a delete, a settings save and another start.
func TestExistingInstallGetsAGardenOnce(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	if !fs.migrationMarkerSet("gardenWidgetSeeded") {
		t.Fatal("a fresh install is not marked: a deleted garden would come back")
	}
	if err := fs.SavePageBlocks(1, []Widget{{ID: defaultHealthWidgetID, Type: WidgetTypeHealth, Config: map[string]any{}}},
		[]string{defaultHealthWidgetID}); err != nil {
		t.Fatal(err)
	}
	clearMigrationMarker(t, fs, "gardenWidgetSeeded")

	fs = NewStore().(*FileStore)
	widgets, order := fs.GetPageBlocks(1)
	if len(widgets) != 2 || widgets[1].Type != WidgetTypeGarden || order[len(order)-1] != defaultGardenWidgetID {
		t.Fatalf("after the update: %+v in %v, want the garden last", widgets, order)
	}

	if err := fs.SavePageBlocks(1, widgets[:1], order[:len(order)-1]); err != nil {
		t.Fatal(err)
	}
	if err := fs.SaveSettings(fs.GetSettings()); err != nil {
		t.Fatal(err)
	}
	fs = NewStore().(*FileStore)
	if after, _ := fs.GetPageBlocks(1); len(after) != 1 {
		t.Errorf("a deleted garden came back: %+v", after)
	}
}

func TestGardenMigrationSkipsAnInstallThatAlreadyHasOne(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	mine := Widget{ID: "w_mine00000003", Type: WidgetTypeGarden, Config: map[string]any{"rows": 4}}
	if err := fs.SavePageBlocks(1, []Widget{mine}, []string{mine.ID}); err != nil {
		t.Fatal(err)
	}
	clearMigrationMarker(t, fs, "gardenWidgetSeeded")
	fs = NewStore().(*FileStore)
	if widgets, _ := fs.GetPageBlocks(1); len(widgets) != 1 || widgets[0].ID != mine.ID {
		t.Fatalf("widgets = %+v, want only the one the reader made", widgets)
	}
}

// A ready-made page takes the starter page's place, and its garden along; one
// the reader deleted stays gone.
func TestTemplateStartKeepsTheGarden(t *testing.T) {
	gardens := func(h *Handlers) (n int, last bool) {
		widgets, order := h.store.GetPageBlocks(1)
		for _, w := range widgets {
			if w.Type == WidgetTypeGarden {
				n++
				last = order[len(order)-1] == w.ID
			}
		}
		return n, last
	}
	for _, id := range []string{"homelab", "media-server", "developer"} {
		h := newTestHandlers(t)
		if code, out := applyOnboardingTemplate(t, h, OnboardingTemplateRequest{ID: id, Server: "192.168.1.10"}); code != 200 || out["replaced"] != true {
			t.Fatalf("%s: %d %v", id, code, out)
		}
		if n, last := gardens(h); n != 1 || !last {
			t.Errorf("%s: %d gardens, last = %v; want one, last on the page", id, n, last)
		}
	}
	h := newTestHandlers(t)
	if _, err := h.clearStarterLinks(); err != nil {
		t.Fatal(err)
	}
	if err := h.store.SavePageBlocks(1, []Widget{}, []string{}); err != nil {
		t.Fatal(err)
	}
	applyOnboardingTemplate(t, h, OnboardingTemplateRequest{ID: "homelab", Server: "192.168.1.10", Target: "main"})
	if n, _ := gardens(h); n != 0 {
		t.Error("a deleted garden came back with the template")
	}
}
