package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/mux"
)

func decodeAPIError(t *testing.T, rec *httptest.ResponseRecorder) map[string]string {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("Content-Type = %q, want JSON; body %q", ct, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body is not JSON: %v (%q)", err, rec.Body.String())
	}
	return body
}

// An http.Error on an /api/ route reaches the client as {error, code}.
func TestAPIPlainTextFailureAnswersAsJSON(t *testing.T) {
	h := apiJSONErrors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "Invalid bookmark URL: no host", http.StatusBadRequest)
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/bookmarks/add", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", rec.Code)
	}
	body := decodeAPIError(t, rec)
	if body["error"] != "Invalid bookmark URL: no host" || body["code"] != "bad_request" {
		t.Fatalf("body = %v", body)
	}
}

// The codes come from the status, and an empty body gets the status's text.
func TestAPIFailureCodeFollowsStatus(t *testing.T) {
	cases := map[int]string{401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "conflict", 413: "too_large", 429: "rate_limited", 500: "internal", 503: "unavailable", 418: "error", 599: "server_error"}
	for status, code := range cases {
		h := apiJSONErrors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
		}))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/x", nil))
		body := decodeAPIError(t, rec)
		if rec.Code != status || body["code"] != code {
			t.Fatalf("status %d: got %d %v, want code %q", status, rec.Code, body, code)
		}
		if body["error"] != http.StatusText(status) {
			t.Fatalf("status %d: message %q", status, body["error"])
		}
	}
}

// The JSON failures the clients already match on keep their exact shape.
func TestAPIJSONFailureKeepsItsShape(t *testing.T) {
	h := apiJSONErrors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusConflict)
		_, _ = w.Write([]byte(`{"error":"stale_page","rev":"7"}` + "\n"))
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/bookmarks", nil))
	if got := rec.Body.String(); got != `{"error":"stale_page","rev":"7"}`+"\n" {
		t.Fatalf("body = %q", got)
	}

	// JSON written without naming the type goes out as written.
	h = apiJSONErrors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "duplicate_url"})
	}))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/inbox", nil))
	body := decodeAPIError(t, rec)
	if len(body) != 1 || body["error"] != "duplicate_url" {
		t.Fatalf("body = %v", body)
	}
}

// Plain text below 400, and every path outside /api/, are left alone.
func TestAPIJSONErrorsLeavesOtherAnswersAlone(t *testing.T) {
	h := apiJSONErrors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/server-log/download" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			_, _ = w.Write([]byte("a log line\n"))
			return
		}
		http.Error(w, "No link given", http.StatusBadRequest)
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/server-log/download", nil))
	if rec.Body.String() != "a log line\n" || rec.Code != 200 {
		t.Fatalf("log download changed: %d %q", rec.Code, rec.Body.String())
	}
	for _, path := range []string{"/add", "/share", "/mcp", "/s/abc"} {
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Body.String() != "No link given\n" || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/plain") {
			t.Fatalf("%s changed: %q %q", path, rec.Header().Get("Content-Type"), rec.Body.String())
		}
	}
}

// Through the server's real chain: an unknown /api/ address and a guard's
// refusal are JSON, gzip included; an unknown page stays the HTML page.
func TestServerChainAnswersAPIFailuresAsJSON(t *testing.T) {
	h := newTestHandlers(t)
	r := mux.NewRouter()
	r.NotFoundHandler = http.HandlerFunc(h.NotFoundHandler)
	srv := httptest.NewServer(serverHandler(r))
	defer srv.Close()

	res, err := http.Get(srv.URL + "/api/no-such-thing")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var body map[string]string
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("not JSON: %v (Content-Type %q, Content-Encoding %q)", err, res.Header.Get("Content-Type"), res.Header.Get("Content-Encoding"))
	}
	if res.StatusCode != 404 || body["code"] != "not_found" || body["error"] != "Not found" {
		t.Fatalf("got %d %v", res.StatusCode, body)
	}

	page, err := http.Get(srv.URL + "/no-such-page")
	if err != nil {
		t.Fatal(err)
	}
	defer page.Body.Close()
	if !strings.HasPrefix(page.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("the not-found page is %q, want HTML", page.Header.Get("Content-Type"))
	}
}
