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
