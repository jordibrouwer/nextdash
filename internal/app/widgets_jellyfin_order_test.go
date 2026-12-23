package app

import (
	"context"
	"strings"
	"testing"
)

// A series that got new episodes is as new as those, though Jellyfin answers
// with the series itself and the date it first arrived.
func TestFetchJellyfinOldSeriesWithNewEpisodesStaysOnTop(t *testing.T) {
	cases := map[string]string{
		"by its place in the list": `[
			{"Id":"s9","Name":"Old show","Type":"Series","ChildCount":3,"DateCreated":"2019-01-01T00:00:00Z"},
			{"Id":"e9","Name":"One","Type":"Episode","SeriesName":"Other","SeriesId":"s8","DateCreated":"2026-10-13T08:00:00Z"}]`,
		"by its last added episode": `[
			{"Id":"s9","Name":"Old show","Type":"Series","ChildCount":3,"DateCreated":"2019-01-01T00:00:00Z",
			 "DateLastMediaAdded":"2026-10-13T08:00:00.1234567Z"}]`,
	}
	for name, list := range cases {
		t.Run(name, func(t *testing.T) {
			before := jellyfinTestLatest["lib-tv"]
			jellyfinTestLatest["lib-tv"] = list
			t.Cleanup(func() { jellyfinTestLatest["lib-tv"] = before })

			h := newTestHandlers(t)
			fake := newFakeJellyfin(t)
			result, _, err := h.fetchJellyfinLatest(context.Background(), jellyfinTestSpec(t, h, fake, nil), testImageURL)
			if err != nil {
				t.Fatal(err)
			}
			var ids []string
			for _, item := range result.Items {
				ids = append(ids, item.ID)
			}
			if len(ids) == 0 || ids[0] != "s9" {
				t.Fatalf("order = %s, want the series with new episodes first", strings.Join(ids, ","))
			}
		})
	}
}
