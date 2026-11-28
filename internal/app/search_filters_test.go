package app

import (
	"encoding/json"
	"sort"
	"testing"
	"time"
)

func TestSplitSearchFilters(t *testing.T) {
	words, filters := splitSearchFilters(`Docs site:GitHub.com added:<30d -opened:never host: plain`)
	if len(words) != 2 || words[0] != "docs" || words[1] != "plain" {
		t.Errorf("words = %v", words)
	}
	want := []searchFilter{{"host", "github.com", false}, {"added", "<30d", false}, {"opened", "never", true}}
	if len(filters) != len(want) {
		t.Fatalf("filters = %+v", filters)
	}
	for i := range want {
		if filters[i] != want[i] {
			t.Errorf("filter %d = %+v, want %+v", i, filters[i], want[i])
		}
	}
	// The last value per key wins, as in the panel.
	if _, f := splitSearchFilters("host:a.com host:b.com"); len(f) != 1 || f[0].value != "b.com" {
		t.Errorf("repeated key = %+v", f)
	}
}

func TestHostFilterValue(t *testing.T) {
	for in, want := range map[string]string{
		"github.com":                       "github.com",
		"https://www.GitHub.com/jordi?x=1": "github.com",
		"nas.lan:8080":                     "nas.lan",
		`"gist"`:                           "gist",
	} {
		if got := hostFilterValue(in); got != want {
			t.Errorf("%q = %q, want %q", in, got, want)
		}
	}
}

func TestMatchesAgeRanges(t *testing.T) {
	now := time.Now()
	day := func(n int) int64 { return now.Add(-time.Duration(n) * 24 * time.Hour).UnixMilli() }
	cases := []struct {
		ts    int64
		word  string
		field string
		want  bool
	}{
		{day(10), "<30d", "added", true},
		{day(40), "<30d", "added", false},
		{day(100), ">90d", "opened", true},
		{day(80), ">90d", "opened", false},
		{0, ">90d", "opened", true}, // never opened is not opened in 90 days
		{0, ">90d", "added", false}, // an unknown added date is neither
		{0, "<30d", "opened", false},
		{day(20), "<3w", "added", true},
		{day(400), ">1y", "added", true},
		{day(50), "<=2m", "added", true},
		{day(2), "week", "added", true},
		{day(2), "today", "added", false},
		{0, "never", "opened", true},
		{day(2), "fortnight", "added", true}, // an unknown word filters nothing
	}
	for _, c := range cases {
		if got := matchesAge(c.ts, c.word, c.field, now); got != c.want {
			t.Errorf("%s:%s on %d = %v, want %v", c.field, c.word, c.ts, got, c.want)
		}
	}
}

// The MCP search takes the same filters as the search bar.
func TestMCPSearchTakesTheSearchBarFilters(t *testing.T) {
	h := newTestHandlers(t)
	pages := h.store.GetPages()
	if len(pages) == 0 {
		t.Fatal("no page")
	}
	now := time.Now()
	day := func(n int) int64 { return now.Add(-time.Duration(n) * 24 * time.Hour).UnixMilli() }
	for _, bm := range []Bookmark{
		{Name: "Repo", URL: "https://github.com/jordi/repo", CreatedAt: day(5), LastOpened: day(1)},
		{Name: "Gist", URL: "https://gist.github.com/x", CreatedAt: day(200), LastOpened: day(120)},
		{Name: "Docs", URL: "https://docs.example.com/", CreatedAt: day(200)},
	} {
		if err := h.store.AddBookmarkToPage(pages[0].ID, bm); err != nil {
			t.Fatal(err)
		}
	}
	names := func(query string) []string {
		args, _ := json.Marshal(map[string]any{"query": query, "limit": 50})
		out := h.mcpSearchBookmarks(args)
		var got []string
		for _, b := range out["bookmarks"].([]map[string]any) {
			if n := b["name"].(string); n == "Repo" || n == "Gist" || n == "Docs" {
				got = append(got, n)
			}
		}
		sort.Strings(got)
		return got
	}
	check := func(query string, want ...string) {
		t.Helper()
		got := names(query)
		if len(got) != len(want) {
			t.Errorf("%q = %v, want %v", query, got, want)
			return
		}
		for i := range want {
			if got[i] != want[i] {
				t.Errorf("%q = %v, want %v", query, got, want)
				return
			}
		}
	}
	check("site:github.com", "Gist", "Repo")
	check("host:gist.github.com", "Gist")
	check("-host:github.com", "Docs")
	check("added:<30d", "Repo")
	check("opened:>90d", "Docs", "Gist")
	check("opened:>90d -opened:never", "Gist")
	check("repo host:github", "Repo")
}
