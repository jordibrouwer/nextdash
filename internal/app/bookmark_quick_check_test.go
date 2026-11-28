package app

import "testing"

func TestSuggestBookmarkShortcut(t *testing.T) {
	taken := func(shortcuts ...string) []Bookmark {
		list := make([]Bookmark, 0, len(shortcuts))
		for _, shortcut := range shortcuts {
			list = append(list, Bookmark{Shortcut: shortcut})
		}
		return list
	}
	cases := []struct {
		name  string
		taken []Bookmark
		want  string
	}{
		{"Grafana", nil, "G"},
		{"Grafana", taken("g", "GR"), "GRA"},
		{"go pkg docs!", taken("G", "GO", "GOP", "GOPK", "GOPKG"), "GPD"},
		{"Go", taken("G", "GO"), ""},
		{"  ", nil, ""},
		{"日本語", nil, ""},
	}
	for _, c := range cases {
		if got := suggestBookmarkShortcut(c.name, c.taken); got != c.want {
			t.Errorf("suggestBookmarkShortcut(%q) = %q, want %q", c.name, got, c.want)
		}
	}
}
