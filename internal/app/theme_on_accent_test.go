package app

import (
	"strings"
	"testing"
)

// The chosen row of the start guide was white on brass, 2.1 to 1: --on-accent
// was read in eight stylesheets and set nowhere.
func TestThemeOnAccentReadsOnEveryBuiltInTheme(t *testing.T) {
	colors := getDefaultColors()
	for id, tc := range colors.BuiltIn {
		s := sanitizeThemeColors(tc)
		accent := s.AccentPrimary
		if accent == "" {
			accent = s.AccentSuccess
		}
		fill, ok := hexLuminance(accent)
		if !ok {
			continue
		}
		ink, ok := hexLuminance(themeOnAccent(accent, s.BackgroundPrimary))
		if !ok || wcagRatio(ink, fill) < 4.5 {
			t.Errorf("%s: %s on %s is %.2f", id, themeOnAccent(accent, s.BackgroundPrimary), accent, wcagRatio(ink, fill))
		}
	}
	if len(colors.BuiltIn) == 0 {
		t.Fatal("no themes")
	}
}

func TestThemeOnAccentPicks(t *testing.T) {
	for _, tc := range []struct{ accent, page, want string }{
		{"#C8B060", "#14110A", "#14110A"}, // the page reads on it
		{"#C8B060", "#F6F2EA", "#000000"}, // a light page does not
		{"#1D4ED8", "#101010", "#ffffff"},
		{"rebeccapurple", "#101010", "#101010"}, // not a hex: as before
	} {
		if got := themeOnAccent(tc.accent, tc.page); got != tc.want {
			t.Errorf("%s on page %s: %s, want %s", tc.accent, tc.page, got, tc.want)
		}
	}
	css := renderThemeCSSBlock("example", ThemeColors{AccentPrimary: "#C8B060", BackgroundPrimary: "#14110A"})
	if !strings.Contains(css, "--on-accent: #14110A;") {
		t.Error("the theme block does not set --on-accent")
	}
}
