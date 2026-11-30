package app

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"time"
)

/*
The holidays, 2026: an install that was already in use is put in Christmas
Classic once, between 1 and 31 December, and told so by a card
(holiday-look-notice.js) that offers to keep it, to browse the other holiday
themes or to put the look back. A fresh install carries the marker from the
start and is never switched.
*/

// HolidayLook is what the switch left behind: whether the card is still
// unanswered, the theme the install had, and the look it can go back to.
type HolidayLook struct {
	Pending  bool                       `json:"pending"`
	From     string                     `json:"from,omitempty"`
	Previous map[string]json.RawMessage `json:"previous,omitempty"`
}

const (
	holidayThemePrefix  = "holiday-"
	holidayThemeDarkID  = "holiday-christmas-dark"
	holidayThemeLightID = "holiday-christmas-light"
)

// holidayLookKeys is the whole look: everything the theme studio previews
// (LOOK_FIELDS in dashboard-config-studio.js), plus auto dark and random theme.
var holidayLookKeys = []string{
	"theme", "themeBackdrop", "themeSurfacePrefs", "themeSurfacesForceAll",
	"backdropTuning", "backgroundPattern", "cardGlass", "materialStyle", "neutralAccent",
	"themeDepth", "glowStrength", "themeEffects", "categorySurface", "widgetSurface", "widgetOpacity",
	"categoryHeaderStyle", "categoryHeaderSize", "showCategoryIcon", "showCategoryCount", "categoryHeaderAccentLine",
	"headerButtonStyle", "pageSwitcherStyle",
	"fontPreset", "fontWeight", "fontSize", "inkGap", "themeIconStyling",
	"layoutPreset", "columnsPerRow", "densityMode", "categorySpacing", "columnSpacing", "sideMargin",
	"launcherIconSize", "rowHighlight", "showIcons", "colorizeStatus",
	"autoDarkMode", "randomThemeMode", "randomThemeOnRefresh",
}

// holidayLookDue reports whether this install is to be switched now.
func holidayLookDue(s Settings, now time.Time) bool {
	local := now.Local()
	if local.Year() != 2026 || local.Month() != time.December {
		return false
	}
	// The Aurora Glass dialog explains one change at a time; this one waits.
	if s.LookMigration != nil && s.LookMigration.Pending {
		return false
	}
	return !s.HolidayLookDone
}

// mergeHolidayLook holds a save to what is stored: the marker never goes back,
// an answered card stays answered, and the saved look is the server's. Picking
// a theme outside the holidays is an answer too.
func mergeHolidayLook(settings *Settings, stored Settings) {
	settings.HolidayLookDone = settings.HolidayLookDone || stored.HolidayLookDone
	if stored.HolidayLook == nil {
		return
	}
	merged := *stored.HolidayLook
	if settings.HolidayLook != nil && !settings.HolidayLook.Pending {
		merged.Pending = false
	}
	if !strings.HasPrefix(settings.Theme, holidayThemePrefix) {
		merged.Pending = false
	}
	settings.HolidayLook = &merged
}

// applyHolidayLook saves the look and puts Christmas Classic on, on the half
// the install was on. An install already on a holiday theme is only marked.
func applyHolidayLook(s *Settings) error {
	s.HolidayLookDone = true
	if strings.HasPrefix(s.Theme, holidayThemePrefix) {
		return nil
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return err
	}
	all := map[string]json.RawMessage{}
	if err := json.Unmarshal(raw, &all); err != nil {
		return err
	}
	previous := map[string]json.RawMessage{}
	for _, key := range holidayLookKeys {
		if value, ok := all[key]; ok {
			previous[key] = value
		}
	}
	s.HolidayLook = &HolidayLook{Pending: true, From: s.Theme, Previous: previous}
	if s.Theme == "light" || strings.HasSuffix(s.Theme, "-light") {
		s.Theme = holidayThemeLightID
	} else {
		s.Theme = holidayThemeDarkID
	}
	// A random theme would hide the one this is about.
	s.RandomThemeMode = "off"
	s.RandomThemeOnRefresh = false
	return nil
}

// restoreHolidayLook puts the saved look back while the card is unanswered.
func restoreHolidayLook(s *Settings) (bool, error) {
	if s.HolidayLook == nil || !s.HolidayLook.Pending || len(s.HolidayLook.Previous) == 0 {
		return false, nil
	}
	raw, err := json.Marshal(s.HolidayLook.Previous)
	if err != nil {
		return false, err
	}
	var old Settings
	if err := json.Unmarshal(raw, &old); err != nil {
		return false, err
	}
	// Field by field, not by decoding onto s: a value that was zero or empty is
	// absent from the saved look and would otherwise keep what is there now.
	wanted := map[string]bool{}
	for _, key := range holidayLookKeys {
		wanted[key] = true
	}
	dst := reflect.ValueOf(s).Elem()
	src := reflect.ValueOf(old)
	for i := 0; i < dst.NumField(); i++ {
		name, _, _ := strings.Cut(dst.Type().Field(i).Tag.Get("json"), ",")
		if wanted[name] {
			dst.Field(i).Set(src.Field(i))
		}
	}
	answered := *s.HolidayLook
	answered.Pending = false
	s.HolidayLook = &answered
	return true, nil
}

// ApplyHolidayLook switches the stored settings when they are due.
func (fs *FileStore) ApplyHolidayLook(now time.Time) error {
	settings := fs.GetSettings()
	if !holidayLookDue(settings, now) {
		return nil
	}
	if err := applyHolidayLook(&settings); err != nil {
		return err
	}
	return fs.SaveSettings(settings)
}

// RestoreHolidayLook puts the previous look back and reports whether it did.
func (fs *FileStore) RestoreHolidayLook() (bool, error) {
	settings := fs.GetSettings()
	restored, err := restoreHolidayLook(&settings)
	if err != nil || !restored {
		return false, err
	}
	return true, fs.SaveSettings(settings)
}

// holidayClock is the date the switch is judged by; a test sets its own.
var holidayClock = time.Now

// holidayLookStore is the part of the store the switch needs.
type holidayLookStore interface {
	ApplyHolidayLook(now time.Time) error
	RestoreHolidayLook() (bool, error)
}

// applyHolidayLookOnVisit runs the switch when someone opens the dashboard.
func (h *Handlers) applyHolidayLookOnVisit() {
	store, ok := h.store.(holidayLookStore)
	if !ok || demoMode() {
		return
	}
	h.settingsMu.Lock()
	defer h.settingsMu.Unlock()
	if err := store.ApplyHolidayLook(holidayClock()); err != nil {
		logWarn(logComponentMutate, "the holiday look could not be saved (%v)", err)
	}
}

// RestoreHolidayLook answers the card's way back. Pressed twice, or after
// another device answered, it changes nothing and still answers 204.
func (h *Handlers) RestoreHolidayLook(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	store, ok := h.store.(holidayLookStore)
	if !ok {
		http.Error(w, "Not supported", http.StatusNotImplemented)
		return
	}
	h.settingsMu.Lock()
	defer h.settingsMu.Unlock()
	if _, err := store.RestoreHolidayLook(); err != nil {
		http.Error(w, "Failed to save settings", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
