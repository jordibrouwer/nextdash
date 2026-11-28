package app

import "testing"

// The server fetching an icon must not look like somebody editing the page.
func TestFetchedIconDoesNotMoveThePage(t *testing.T) {
	before := []Bookmark{{Name: "Hub", URL: "https://hub.docker.com"}}
	after := []Bookmark{{Name: "Hub", URL: "https://hub.docker.com", Icon: "hub.png", IconFetched: true}}
	if pageContentRev(nil, before) != pageContentRev(nil, after) {
		t.Error("a fetched icon moved the page revision")
	}
	chosen := []Bookmark{{Name: "Hub", URL: "https://hub.docker.com", Icon: "hub.png"}}
	if pageContentRev(nil, before) == pageContentRev(nil, chosen) {
		t.Error("an icon somebody chose did not move the page revision")
	}
}

func TestCarryFetchedIcon(t *testing.T) {
	stored := Bookmark{URL: "u", Icon: "a.png", IconFetched: true}
	for name, c := range map[string]struct {
		sent    Bookmark
		icon    string
		fetched bool
	}{
		"never saw it":       {Bookmark{URL: "u"}, "a.png", true},
		"saw it, removed it": {Bookmark{URL: "u", IconFetched: true}, "", false},
		"asked for a letter": {Bookmark{URL: "u", IconMode: "letter"}, "", false},
		"sent it back":       {Bookmark{URL: "u", Icon: "a.png"}, "a.png", true},
		"chose another":      {Bookmark{URL: "u", Icon: "b.png", IconFetched: true}, "b.png", false},
	} {
		next := c.sent
		carryFetchedIcon(&next, stored)
		if next.Icon != c.icon || next.IconFetched != c.fetched {
			t.Errorf("%s: got %q fetched=%v, want %q fetched=%v", name, next.Icon, next.IconFetched, c.icon, c.fetched)
		}
	}
	// A client cannot claim an icon of its own was fetched.
	next := Bookmark{URL: "u", Icon: "mine.png", IconFetched: true}
	carryFetchedIcon(&next, Bookmark{URL: "u"})
	if next.IconFetched {
		t.Error("a client set the fetched mark")
	}
}

// The dashboard saves a page with its categories in the order they are drawn,
// which is not the order the file holds. That moves no bookmark.
func TestExamplesSurviveAReorderedSave(t *testing.T) {
	row := func(url, cat string) Bookmark { return Bookmark{URL: "https://" + url, Category: cat, Example: true} }
	prev := []Bookmark{row("a", "one"), row("b", "one"), row("c", "one"), row("d", "two"), row("e", "two")}
	marks := func(next []Bookmark) string {
		settleExampleMarkers(prev, next)
		out := ""
		for _, b := range next {
			if b.Example {
				out += b.URL[len("https://"):]
			}
		}
		return out
	}
	if got := marks([]Bookmark{prev[3], prev[4], prev[0], prev[1], prev[2]}); got != "deabc" {
		t.Errorf("category blocks in another order: markers left on %q, want all five", got)
	}
	// One row dragged inside its category, the blocks regrouped as well.
	if got := marks([]Bookmark{prev[3], prev[4], prev[1], prev[2], prev[0]}); got != "debc" {
		t.Errorf("one row moved: markers left on %q, want debc", got)
	}
}
