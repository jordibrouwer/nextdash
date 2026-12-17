package app

import (
	"encoding/json"
	"testing"
	"time"
)

func TestExpireBookmarkPins(t *testing.T) {
	now := time.Now().UnixMilli()
	rows := []Bookmark{
		{Name: "always", URL: "https://a.example/", Pinned: true},
		{Name: "later", URL: "https://b.example/", Pinned: true, PinnedUntil: now + 60_000},
		{Name: "ended", URL: "https://c.example/", Pinned: true, PinnedUntil: now - 1},
	}
	out := expireBookmarkPins(rows, now)
	if !out[0].Pinned || !out[1].Pinned || out[1].PinnedUntil != now+60_000 {
		t.Fatalf("permanent and future pins stay: %+v", out)
	}
	if out[2].Pinned || out[2].PinnedUntil != 0 {
		t.Fatalf("an ended pin reads as unpinned: %+v", out[2])
	}
	if !rows[2].Pinned {
		t.Fatal("the stored slice must not be changed in place")
	}
}

func TestPatchPinnedUntilIsValidated(t *testing.T) {
	row := Bookmark{Name: "A", URL: "https://a.example/"}
	fields := func(s string) map[string]json.RawMessage {
		m := map[string]json.RawMessage{}
		if err := json.Unmarshal([]byte(s), &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	next, err := mergeBookmarkFields(row, fields(`{"pinned":true,"pinnedUntil":12345}`))
	if err != nil || !next.Pinned || next.PinnedUntil != 12345 {
		t.Fatalf("pin with an end: %+v err=%v", next, err)
	}
	next, _ = mergeBookmarkFields(row, fields(`{"pinned":true,"pinnedUntil":-9}`))
	if !next.Pinned || next.PinnedUntil != 0 {
		t.Fatalf("a negative end is always: %+v", next)
	}
	pinned := Bookmark{Name: "A", URL: "https://a.example/", Pinned: true, PinnedUntil: 12345}
	next, _ = mergeBookmarkFields(pinned, fields(`{"pinned":false,"pinnedUntil":99999}`))
	if next.Pinned || next.PinnedUntil != 0 {
		t.Fatalf("unpinning forces the end to 0: %+v", next)
	}
}

func TestPageSaveCarriesPinnedUntil(t *testing.T) {
	end := time.Now().Add(time.Hour).UnixMilli()
	stored := []Bookmark{{Name: "A", URL: "https://a.example/", Pinned: true, PinnedUntil: end}}
	// A tab from before the end time was moved.
	stale := []Bookmark{{Name: "A", URL: "https://a.example/", Pinned: true, PinnedUntil: end - 5000}}
	carryServerOwnedBookmarkFields(stale, stored)
	if stale[0].PinnedUntil != end {
		t.Fatalf("a page save puts back the stored end: %+v", stale[0])
	}
	unpin := []Bookmark{{Name: "A", URL: "https://a.example/", PinnedUntil: end}}
	carryServerOwnedBookmarkFields(unpin, stored)
	if unpin[0].Pinned || unpin[0].PinnedUntil != 0 {
		t.Fatalf("a save that unpins clears the end: %+v", unpin[0])
	}
	ended := []Bookmark{{Name: "A", URL: "https://a.example/", Pinned: true, PinnedUntil: 1}}
	carryServerOwnedBookmarkFields(ended, []Bookmark{{Name: "A", URL: "https://a.example/", Pinned: true, PinnedUntil: 1}})
	if ended[0].Pinned || ended[0].PinnedUntil != 0 {
		t.Fatalf("an ended pin is stored unpinned: %+v", ended[0])
	}
}
