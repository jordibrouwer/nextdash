package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHTTPSUpgradeTargetNeedsTheCheckToHaveLandedThere(t *testing.T) {
	cases := []struct {
		url, certHost, want string
	}{
		{"http://blog.example/post?id=1", "blog.example", "https://blog.example/post?id=1"},
		{"http://example.org/", "www.example.org", "https://example.org/"},
		{"http://example.org:80/a", "example.org", "https://example.org/a"},
		{"http://nas.lan/", "", ""},                         // never ended on https
		{"http://a.example/", "b.example", ""},              // another host
		{"http://nas.example:8080/", "nas.example", ""},     // a port says nothing about https on it
		{"https://already.example/", "already.example", ""}, // already https
	}
	for _, c := range cases {
		if got := httpsUpgradeTarget(Bookmark{URL: c.url, CertHost: c.certHost}); got != c.want {
			t.Errorf("%s (%q): got %q, want %q", c.url, c.certHost, got, c.want)
		}
	}
}

func postHTTPSUpgrade(t *testing.T, h *Handlers, body map[string]any) []httpsUpgradeDone {
	t.Helper()
	raw, _ := json.Marshal(body)
	rec := httptest.NewRecorder()
	h.HTTPSUpgrade(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/https-upgrade", bytes.NewReader(raw)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Converted []httpsUpgradeDone `json:"converted"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out.Converted
}

func TestHTTPSUpgradeKeepsTheRowAndItsHistoryAndCanBeUndone(t *testing.T) {
	h := newTestHandlers(t)
	bookmarks := append(h.store.GetBookmarksByPage(1),
		Bookmark{Name: "Blog", URL: "http://blog.example/post", PageID: 1, CertHost: "blog.example", Tags: []string{"read"}},
		Bookmark{Name: "NAS", URL: "http://nas.lan/", PageID: 1},
	)
	if err := h.store.SaveBookmarksByPage(1, bookmarks); err != nil {
		t.Fatal(err)
	}
	oldKey := canonicalBookmarkURLKey("http://blog.example/post")
	now := time.Now().UnixMilli()
	if err := h.appendHealthSamples(map[string][]HealthSample{oldKey: {{T: now - 2000, Up: true}, {T: now - 1000, Up: true}}}); err != nil {
		t.Fatal(err)
	}

	done := postHTTPSUpgrade(t, h, map[string]any{"items": []map[string]any{
		{"pageId": 1, "url": "http://blog.example/post"},
		{"pageId": 1, "url": "http://nas.lan/"},
	}})
	if len(done) != 1 || done[0].To != "https://blog.example/post" {
		t.Fatalf("converted %+v, want only the blog", done)
	}
	var blog, nas Bookmark
	for _, bm := range h.store.GetBookmarksByPage(1) {
		switch bm.Name {
		case "Blog":
			blog = bm
		case "NAS":
			nas = bm
		}
	}
	if blog.URL != "https://blog.example/post" || len(blog.Tags) != 1 {
		t.Errorf("the row was not kept: %+v", blog)
	}
	if nas.URL != "http://nas.lan/" {
		t.Errorf("a LAN address without evidence moved: %s", nas.URL)
	}
	newKey := canonicalBookmarkURLKey("https://blog.example/post")
	history := readHealthHistoryFile()
	if len(history.Samples[newKey]) != 2 {
		t.Errorf("the uptime history did not come along: %+v", history.Samples[newKey])
	}
	if len(history.Samples[oldKey]) != 2 {
		t.Errorf("the old address lost its history, so an undo would come back empty")
	}

	back := postHTTPSUpgrade(t, h, map[string]any{"revert": true, "items": []map[string]any{
		{"pageId": 1, "url": "https://blog.example/post"},
	}})
	if len(back) != 1 || back[0].To != "http://blog.example/post" {
		t.Fatalf("undo gave %+v", back)
	}
}
