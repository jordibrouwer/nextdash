package app

import (
	"net/http/httptest"
	"reflect"
	"testing"
)

func TestValidateListenAddr(t *testing.T) {
	for in, want := range map[string]string{"": "", " 127.0.0.1 ": "127.0.0.1", "[::1]": "::1", "localhost": "localhost"} {
		if got, err := validateListenAddr(in); err != nil || got != want {
			t.Errorf("validateListenAddr(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"127.0.0.1:8080", "example.com", "nope"} {
		if _, err := validateListenAddr(in); err == nil {
			t.Errorf("validateListenAddr(%q) was accepted", in)
		}
	}
}

func TestCaptureTags(t *testing.T) {
	got := captureTags([]string{"Docker, home lab", "docker", ""})
	if want := []string{"docker", "home-lab"}; !reflect.DeepEqual(got, want) {
		t.Errorf("captureTags = %v, want %v", got, want)
	}
}

func TestFirstVisitPicksLanguageOnce(t *testing.T) {
	// Armed in the file: a save can only keep the marker, never set it.
	h, _ := healthRecheckTestHandlers(t, `{"language":"en","languageFromBrowser":true}`)

	visit := func(accept string) string {
		r := httptest.NewRequest("GET", "/", nil)
		if accept != "" {
			r.Header.Set("Accept-Language", accept)
		}
		return h.languageFromFirstVisit(r, h.store.GetSettings()).Language
	}
	if got := visit(""); got != "en" || !h.store.GetSettings().LanguageFromBrowser {
		t.Fatalf("a request without Accept-Language spent the choice (%q)", got)
	}
	if got := visit("nl-NL,nl;q=0.9"); got != "nl" {
		t.Fatalf("first browser: got %q, want nl", got)
	}
	if got := visit("de-DE"); got != "nl" {
		t.Fatalf("second browser changed the language to %q", got)
	}
}
