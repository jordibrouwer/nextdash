package app

import (
	"bufio"
	"compress/gzip"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// gzipMiddleware transparently gzip-compresses responses for clients that
// advertise support, for text-like content only. Static JS/CSS, HTML pages,
// JSON API responses, and SVG shrink by roughly 70-80%; already-compressed
// binaries (woff2, png, ico, jpg) are left untouched.

// gzipWriterPool reuses gzip.Writer instances across requests to avoid
// per-request allocation of the (fairly large) compressor state.
var gzipWriterPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(io.Discard, gzip.DefaultCompression)
		return w
	},
}

// compressibleContentType reports whether a Content-Type is worth gzipping.
// Anything already compressed (images, fonts, archives) gains nothing and
// only wastes CPU, so we compress only text-like types.
func compressibleContentType(ct string) bool {
	if ct == "" {
		return false
	}
	// Strip any "; charset=..." parameter.
	if i := strings.IndexByte(ct, ';'); i >= 0 {
		ct = ct[:i]
	}
	ct = strings.TrimSpace(strings.ToLower(ct))
	switch ct {
	case "text/html", "text/css", "text/plain", "text/xml",
		"application/javascript", "text/javascript",
		"application/json", "application/manifest+json",
		"application/xml", "image/svg+xml",
		"application/rss+xml", "application/atom+xml":
		return true
	}
	return false
}

// clientAcceptsGzip reads Accept-Encoding with its weights: "gzip;q=0" is the
// client saying no, and was taken as a yes.
func clientAcceptsGzip(r *http.Request) bool {
	return clientAcceptsEncoding(r, "gzip")
}

// clientAcceptsEncoding is the same reading for any coding, brotli's "br" too.
func clientAcceptsEncoding(r *http.Request, coding string) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(part, ";")
		if !strings.EqualFold(strings.TrimSpace(name), coding) {
			continue
		}
		for _, param := range strings.Split(params, ";") {
			key, value, _ := strings.Cut(strings.TrimSpace(param), "=")
			if strings.EqualFold(strings.TrimSpace(key), "q") {
				if q, err := strconv.ParseFloat(strings.TrimSpace(value), 64); err == nil && q <= 0 {
					return false
				}
			}
		}
		return true
	}
	return false
}

// gzipResponseWriter buffers the decision to compress until the first Write,
// once the downstream handler has set Content-Type. If the type is not
// compressible (or the response is already encoded), it streams through
// uncompressed and transparent.
type gzipResponseWriter struct {
	http.ResponseWriter
	gz          *gzip.Writer
	wroteHeader bool
	compress    bool // decided at first WriteHeader/Write
}

// Unwrap hands http.ResponseController the writer underneath, as
// responseRecorder does.
func (w *gzipResponseWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *gzipResponseWriter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true

	h := w.Header()
	/*
	 * Don't compress: already-encoded responses, or non-compressible types.
	 * 1xx/204/304 have no body worth compressing either.
	 *
	 * And never a byte range. Compressing one produced a gzip stream still
	 * labelled with the Content-Range of the uncompressed file, which no client
	 * can make sense of -- a Range request for a text asset through the /static
	 * FileServer, or for an archive through http.ServeFile, came back as
	 * exactly that. Checked on the header as well as the status, because a
	 * handler that sets Content-Range on a 200 is the same trap.
	 */
	if h.Get("Content-Encoding") == "" &&
		compressibleContentType(h.Get("Content-Type")) &&
		status != http.StatusNoContent && status != http.StatusNotModified &&
		status != http.StatusPartialContent && h.Get("Content-Range") == "" &&
		status >= 200 {
		w.compress = true
		h.Set("Content-Encoding", "gzip")
		// Length changes after compression; let the transport chunk it.
		h.Del("Content-Length")
		gz := gzipWriterPool.Get().(*gzip.Writer)
		gz.Reset(w.ResponseWriter)
		w.gz = gz
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *gzipResponseWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	if w.compress {
		return w.gz.Write(b)
	}
	return w.ResponseWriter.Write(b)
}

/*
Flush and Hijack are passed through to the writer underneath.

A wrapper answers whatever interfaces it declares, and this one declared only
ResponseWriter -- so wrapping a handler in it quietly took away Flush and
Hijack, with nothing to report them missing. A streaming handler behind this
middleware simply stopped streaming.

Flushing while compressing means flushing the compressor first, or what reaches
the client is the bytes before the last block boundary rather than everything
written so far.
*/
func (w *gzipResponseWriter) Flush() {
	if w.gz != nil {
		_ = w.gz.Flush()
	}
	// Through http.ResponseController, not a type assertion: the writer
	// underneath is the request log's recorder, which reaches the connection
	// by Unwrap rather than by having Flush itself. Asserting http.Flusher on
	// it failed, so a followed container log sat in the connection's buffer
	// until 4 KB of it had piled up.
	_ = http.NewResponseController(w.ResponseWriter).Flush()
}

func (w *gzipResponseWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	// The connection stops being an HTTP response, so there is nothing left to
	// compress into it. Through the controller for the reason Flush is.
	conn, rw, err := http.NewResponseController(w.ResponseWriter).Hijack()
	if err != nil {
		return nil, nil, err
	}
	w.close()
	w.compress = false
	return conn, rw, nil
}

// close flushes and returns the gzip.Writer to the pool. Safe to call once.
func (w *gzipResponseWriter) close() {
	if w.gz != nil {
		w.gz.Close()
		w.gz.Reset(io.Discard) // drop reference to the real writer before pooling
		gzipWriterPool.Put(w.gz)
		w.gz = nil
	}
}

func gzipMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !clientAcceptsGzip(r) {
			next.ServeHTTP(w, r)
			return
		}
		// Advertise that responses vary by Accept-Encoding so caches key correctly.
		w.Header().Add("Vary", "Accept-Encoding")

		gw := &gzipResponseWriter{ResponseWriter: w}
		defer gw.close()
		next.ServeHTTP(gw, r)
	})
}
