package app

import (
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestARefusedTokenIsLoggedWithTheSecurityChannelOff(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	resetActivityLogForTest(activityLogConfig{disabled: true})
	defer clearActivityLogTestOverride()
	buf := captureLog(t)
	logAuthDenied(httptest.NewRequest(http.MethodPost, "/api/settings", nil), "missing_or_invalid_write_token")
	if got := strings.Count(buf.String(), "refused POST /api/settings"); got != 1 {
		t.Fatalf("%d lines about the refusal: %q", got, buf.String())
	}
}
