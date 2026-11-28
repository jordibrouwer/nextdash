package app

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net"
	"net/http"
	"strings"
)

/*
Every failure under /api/ answers as JSON.

The handlers say no with http.Error, some four hundred and fifty times: a line
of plain text that a script has to string-match and the dashboard has to guess
at. Rewriting each call would touch every handler for the same few lines, and
the next one written would be plain text again. So the rewrite happens once, on
the way out: a plain-text answer of 400 or more on an /api/ path is turned into

	{"error": "<the sentence the handler wrote>", "code": "<machine code>"}

`error` keeps the sentence because that is where every reader of a JSON failure
in this app already looks for one (body.error || fallback); the code from the
status sits beside it in `code`. A handler that wants a sharper code than its
status gives calls writeAPIError itself.

What is left alone:
  - answers that are already JSON (stale_page, duplicate_url, at_capacity, ...):
    their shape is a contract the clients match on;
  - anything below 400, plain text included (the server log download);
  - every path outside /api/: the dashboard, the capture pages (/add, /share),
    the not-found page, /mcp with its JSON-RPC errors, the status page.
*/

// apiErrorBodyLimit caps what is held of a plain-text failure. http.Error
// writes one line; anything longer is not a sentence for a reader anyway.
const apiErrorBodyLimit = 16 << 10

// apiErrorCode is the machine code for a status, for failures that named none.
func apiErrorCode(status int) string {
	switch status {
	case http.StatusBadRequest:
		return "bad_request"
	case http.StatusUnauthorized:
		return "unauthorized"
	case http.StatusForbidden:
		return "forbidden"
	case http.StatusNotFound:
		return "not_found"
	case http.StatusMethodNotAllowed:
		return "method_not_allowed"
	case http.StatusConflict:
		return "conflict"
	case http.StatusGone:
		return "gone"
	case http.StatusPreconditionFailed:
		return "precondition_failed"
	case http.StatusRequestEntityTooLarge:
		return "too_large"
	case http.StatusUnsupportedMediaType:
		return "unsupported_media_type"
	case http.StatusRequestedRangeNotSatisfiable:
		return "range_not_satisfiable"
	case http.StatusUnprocessableEntity:
		return "unprocessable"
	case http.StatusTooManyRequests:
		return "rate_limited"
	case http.StatusInternalServerError:
		return "internal"
	case http.StatusNotImplemented:
		return "not_implemented"
	case http.StatusBadGateway:
		return "bad_gateway"
	case http.StatusServiceUnavailable:
		return "unavailable"
	case http.StatusGatewayTimeout:
		return "timeout"
	}
	if status >= 500 {
		return "server_error"
	}
	return "error"
}

// writeAPIError answers a failure in the API's one shape. An empty code takes
// the one for the status, and an empty message the status's own text.
func writeAPIError(w http.ResponseWriter, status int, code, message string) {
	message = strings.TrimSpace(message)
	if message == "" {
		message = http.StatusText(status)
	}
	if code == "" {
		code = apiErrorCode(status)
	}
	h := w.Header()
	h.Del("Content-Length")
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message, "code": code})
}

/*
serverHandler is the chain every request passes through, router last.

apiJSONErrors sits inside the compression, so the JSON it writes is what gets
compressed, and outside the host and demo guards, so their refusals on an /api/
path come out as JSON too.
*/
func serverHandler(router http.Handler) http.Handler {
	return requestLogging(gzipMiddleware(securityHeaders(apiJSONErrors(hostGuard(demoGuard(router))))))
}

// apiJSONErrors turns the plain-text failures of /api/ routes into JSON.
func apiJSONErrors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}
		aw := &apiErrorWriter{ResponseWriter: w}
		next.ServeHTTP(aw, r)
		aw.finish()
	})
}

/*
apiErrorWriter holds back a plain-text failure until the handler is done.

The decision is made at WriteHeader: a status of 400 or more with a text/plain
type, or none at all, is held; anything else streams through untouched. A held
body that turns out to be JSON already (a handler that wrote JSON without
naming the type) goes out as it was written, labelled as JSON.
*/
type apiErrorWriter struct {
	http.ResponseWriter
	wroteHeader bool
	holding     bool
	done        bool
	status      int
	body        bytes.Buffer
}

func (w *apiErrorWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *apiErrorWriter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	if status >= 400 && heldErrorType(w.Header().Get("Content-Type")) {
		w.holding = true
		w.status = status
		return
	}
	w.ResponseWriter.WriteHeader(status)
}

func heldErrorType(ct string) bool {
	ct = strings.ToLower(strings.TrimSpace(ct))
	return ct == "" || strings.HasPrefix(ct, "text/plain")
}

func (w *apiErrorWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	if !w.holding {
		return w.ResponseWriter.Write(b)
	}
	if room := apiErrorBodyLimit - w.body.Len(); room > 0 {
		if len(b) > room {
			w.body.Write(b[:room])
		} else {
			w.body.Write(b)
		}
	}
	return len(b), nil
}

// finish writes the held failure. Safe to call more than once.
func (w *apiErrorWriter) finish() {
	if !w.holding || w.done {
		return
	}
	w.done = true
	raw := bytes.TrimSpace(w.body.Bytes())
	if len(raw) > 0 && (raw[0] == '{' || raw[0] == '[') && json.Valid(raw) {
		h := w.Header()
		h.Del("Content-Length")
		h.Set("Content-Type", "application/json; charset=utf-8")
		w.ResponseWriter.WriteHeader(w.status)
		_, _ = w.ResponseWriter.Write(w.body.Bytes())
		return
	}
	writeAPIError(w.ResponseWriter, w.status, "", string(raw))
}

// Flush sends a held failure first: a handler that flushes is done with it.
func (w *apiErrorWriter) Flush() {
	w.finish()
	_ = http.NewResponseController(w.ResponseWriter).Flush()
}

func (w *apiErrorWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	return http.NewResponseController(w.ResponseWriter).Hijack()
}
