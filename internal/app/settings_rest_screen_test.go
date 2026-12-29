package app

import "testing"

// The rest screen is on for everyone; only an install from before it is asked
// about it in the bell, and a choice already stored is kept.
func TestRestScreenDefaults(t *testing.T) {
	for name, tc := range map[string]struct {
		seed    map[string]any // nil is a fresh install
		on, ask bool
		minutes int
	}{
		"fresh":      {nil, true, false, 5},
		"existing":   {map[string]any{"currentPage": 1}, true, true, 5},
		"turned off": {map[string]any{"currentPage": 1, "restScreenEnabled": false, "restScreenMinutes": 15}, false, false, 15},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
			t.Chdir(t.TempDir())
			if tc.seed != nil {
				seedSettingsFile(t, tc.seed)
			}
			s := NewStore().GetSettings()
			if s.RestScreenEnabled != tc.on || s.RestScreenAsk != tc.ask || s.RestScreenMinutes != tc.minutes {
				t.Fatalf("on %v, ask %v, after %d; want %v, %v, %d", s.RestScreenEnabled, s.RestScreenAsk, s.RestScreenMinutes, tc.on, tc.ask, tc.minutes)
			}
		})
	}
}
