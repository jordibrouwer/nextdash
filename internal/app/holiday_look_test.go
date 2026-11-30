package app

import (
	"encoding/json"
	"testing"
	"time"
)

var holidayNow = time.Date(2026, 12, 5, 12, 0, 0, 0, time.Local)

func holidayStore(t *testing.T, file map[string]any) *FileStore {
	t.Helper()
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	if file != nil {
		writeSurfaceSettingsFile(t, file)
	}
	return NewStore().(*FileStore)
}

func switched(t *testing.T, extra map[string]any) (*FileStore, Settings) {
	t.Helper()
	fs := holidayStore(t, gridFile(extra))
	if err := fs.ApplyHolidayLook(holidayNow); err != nil {
		t.Fatal(err)
	}
	return fs, fs.GetSettings()
}

func TestHolidayLookSwitchesAnExistingInstall(t *testing.T) {
	for from, want := range map[string]string{
		"slate-dark": "holiday-christmas-dark", "slate-light": "holiday-christmas-light",
	} {
		_, got := switched(t, map[string]any{"theme": from, "auroraGlassMigrated": true})
		if got.Theme != want || !got.HolidayLookDone {
			t.Errorf("%s: theme %q done %v", from, got.Theme, got.HolidayLookDone)
		}
		look := got.HolidayLook
		if look == nil || !look.Pending || look.From != from || string(look.Previous["theme"]) != `"`+from+`"` {
			t.Errorf("%s: kept %+v", from, look)
		}
	}
}

func TestHolidayLookWindow(t *testing.T) {
	for at, want := range map[time.Time]bool{
		time.Date(2026, 11, 30, 23, 59, 0, 0, time.Local): false,
		time.Date(2026, 12, 1, 0, 0, 0, 0, time.Local):    true,
		time.Date(2026, 12, 31, 23, 59, 0, 0, time.Local): true,
		time.Date(2027, 1, 1, 0, 0, 0, 0, time.Local):     false,
		time.Date(2027, 12, 5, 0, 0, 0, 0, time.Local):    false,
	} {
		if got := holidayLookDue(Settings{Theme: "slate-dark"}, at); got != want {
			t.Errorf("%s: due %v, want %v", at, got, want)
		}
	}
}

func TestHolidayLookSkipsAFreshInstall(t *testing.T) {
	fs := holidayStore(t, nil)
	if err := fs.ApplyHolidayLook(holidayNow); err != nil {
		t.Fatal(err)
	}
	if got := fs.GetSettings(); got.Theme != defaultThemeID || got.HolidayLook != nil || !got.HolidayLookDone {
		t.Errorf("fresh install: %q %+v done %v", got.Theme, got.HolidayLook, got.HolidayLookDone)
	}
}

func TestHolidayLookSkips(t *testing.T) {
	_, done := switched(t, map[string]any{"holidayLookDone": true, "auroraGlassMigrated": true})
	if done.Theme != "slate-dark" || done.HolidayLook != nil {
		t.Errorf("already done: %q %+v", done.Theme, done.HolidayLook)
	}
	_, festive := switched(t, map[string]any{"theme": "holiday-snow-globe-dark", "auroraGlassMigrated": true})
	if festive.Theme != "holiday-snow-globe-dark" || festive.HolidayLook != nil || !festive.HolidayLookDone {
		t.Errorf("already festive: %q %+v done %v", festive.Theme, festive.HolidayLook, festive.HolidayLookDone)
	}
	// No marker: this install is moved to Aurora Glass on load and its dialog is still to come.
	_, moving := switched(t, nil)
	if moving.Theme != auroraGlassThemeID || moving.HolidayLook != nil || moving.HolidayLookDone {
		t.Errorf("Aurora dialog pending: %q %+v done %v", moving.Theme, moving.HolidayLook, moving.HolidayLookDone)
	}
}

func TestHolidayLookTurnsRandomOff(t *testing.T) {
	_, got := switched(t, map[string]any{"randomThemeMode": "refresh", "auroraGlassMigrated": true})
	if got.RandomThemeMode != "off" || string(got.HolidayLook.Previous["randomThemeMode"]) != `"refresh"` {
		t.Errorf("random: %q, kept %s", got.RandomThemeMode, got.HolidayLook.Previous["randomThemeMode"])
	}
}

func TestHolidayLookSurvivesAStaleSave(t *testing.T) {
	fs, got := switched(t, map[string]any{"auroraGlassMigrated": true})
	answered := got
	answered.HolidayLook = &HolidayLook{Pending: false}
	if err := fs.SaveSettings(answered); err != nil {
		t.Fatal(err)
	}
	stale := fs.GetSettings()
	stale.HolidayLookDone = false
	stale.HolidayLook = &HolidayLook{Pending: true}
	if err := fs.SaveSettings(stale); err != nil {
		t.Fatal(err)
	}
	after := fs.GetSettings()
	if !after.HolidayLookDone || after.HolidayLook == nil || after.HolidayLook.Pending ||
		after.HolidayLook.From != "slate-dark" || len(after.HolidayLook.Previous) == 0 {
		t.Errorf("after a stale save: done %v %+v", after.HolidayLookDone, after.HolidayLook)
	}
}

func TestOwnThemeChoiceAnswersTheHolidayLook(t *testing.T) {
	fs, got := switched(t, map[string]any{"auroraGlassMigrated": true})
	got.Theme = "holiday-nutcracker-dark"
	if err := fs.SaveSettings(got); err != nil {
		t.Fatal(err)
	}
	if !fs.GetSettings().HolidayLook.Pending {
		t.Error("another holiday theme answered the card")
	}
	got = fs.GetSettings()
	got.Theme = "slate-light"
	if err := fs.SaveSettings(got); err != nil {
		t.Fatal(err)
	}
	if fs.GetSettings().HolidayLook.Pending {
		t.Error("an own theme choice did not answer the card")
	}
}

func lookValues(t *testing.T, s Settings) map[string]string {
	t.Helper()
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	all := map[string]json.RawMessage{}
	if err := json.Unmarshal(raw, &all); err != nil {
		t.Fatal(err)
	}
	out := map[string]string{}
	for _, key := range holidayLookKeys {
		out[key] = string(all[key])
	}
	return out
}

func TestRestoreHolidayLook(t *testing.T) {
	fs := holidayStore(t, gridFile(map[string]any{"auroraGlassMigrated": true, "randomThemeMode": "view", "materialStyle": "classic"}))
	before := lookValues(t, fs.GetSettings())
	if err := fs.ApplyHolidayLook(holidayNow); err != nil {
		t.Fatal(err)
	}
	// What was zero or empty before, changed while the card was open.
	changed := fs.GetSettings()
	changed.Theme = "holiday-gingerbread-dark"
	changed.ThemeSurfacesForceAll = true
	changed.ThemeSurfacePrefs = map[string]ThemeSurfacePref{"holiday-gingerbread-dark": {}}
	changed.MaterialStyle = materialSignature
	if err := fs.SaveSettings(changed); err != nil {
		t.Fatal(err)
	}
	restored, err := fs.RestoreHolidayLook()
	if err != nil || !restored {
		t.Fatalf("restore: %v %v", restored, err)
	}
	got := fs.GetSettings()
	after := lookValues(t, got)
	for _, key := range holidayLookKeys {
		if after[key] != before[key] {
			t.Errorf("%s: %s, want %s", key, after[key], before[key])
		}
	}
	if got.HolidayLook == nil || got.HolidayLook.Pending {
		t.Errorf("still pending: %+v", got.HolidayLook)
	}
}

func TestRestoreHolidayLookOnce(t *testing.T) {
	fs, got := switched(t, map[string]any{"auroraGlassMigrated": true})
	got.HolidayLook = &HolidayLook{Pending: false}
	if err := fs.SaveSettings(got); err != nil {
		t.Fatal(err)
	}
	restored, err := fs.RestoreHolidayLook()
	if err != nil || restored || fs.GetSettings().Theme != "holiday-christmas-dark" {
		t.Errorf("an answered card restored: %v %v %q", restored, err, fs.GetSettings().Theme)
	}
}

// The dashboard visit is what switches, and the public demo is left alone.
func TestHolidayLookOnVisit(t *testing.T) {
	was := holidayClock
	holidayClock = func() time.Time { return holidayNow }
	t.Cleanup(func() { holidayClock = was })
	for demo, want := range map[string]string{"": "holiday-christmas-dark", "1": "slate-dark"} {
		fs := holidayStore(t, gridFile(map[string]any{"auroraGlassMigrated": true}))
		t.Setenv("NEXTDASH_DEMO", demo)
		(&Handlers{store: fs}).applyHolidayLookOnVisit()
		if got := fs.GetSettings().Theme; got != want {
			t.Errorf("demo %q: theme %q, want %q", demo, got, want)
		}
	}
}
