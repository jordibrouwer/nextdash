package app

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestEveryResponseAsksNotToBeIndexed(t *testing.T) {
	rec := httptest.NewRecorder()
	securityHeaders(http.HandlerFunc(robotsTxt)).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/robots.txt", nil))
	if got := rec.Header().Get("X-Robots-Tag"); got != "noindex, nofollow" {
		t.Errorf("X-Robots-Tag = %q", got)
	}
	if rec.Body.String() != "User-agent: *\nDisallow: /\n" {
		t.Errorf("robots.txt = %q", rec.Body.String())
	}
}
