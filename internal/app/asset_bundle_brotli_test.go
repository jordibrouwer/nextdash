package app

import (
	"bytes"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/andybalholm/brotli"
)

func serveBundle(h *Handlers, path, acceptEncoding string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", path, nil)
	if acceptEncoding != "" {
		req.Header.Set("Accept-Encoding", acceptEncoding)
	}
	h.ServeAssetBundle(rec, req)
	return rec
}

// A browser that takes brotli gets the bundle in brotli once the copy made at
// build time is ready, and it decodes to exactly the plain bundle.
func TestBundleIsServedInBrotliWhenAccepted(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	bundleWorkdir(t, strings.Repeat(".probe{color:red}\n", 200))
	h := NewHandlers(NewStore(), nil)
	plain := serveBundle(h, bundleViewCSSPath, "")

	var got *httptest.ResponseRecorder
	deadline := time.Now().Add(10 * time.Second)
	for {
		got = serveBundle(h, bundleViewCSSPath, "gzip, deflate, br")
		if got.Header().Get("Content-Encoding") == "br" || time.Now().After(deadline) {
			break
		}
		// Until the copy is ready the answer is the gzip one, never nothing.
		if enc := got.Header().Get("Content-Encoding"); enc != "gzip" {
			t.Fatalf("while the brotli copy is made: Content-Encoding = %q, want gzip", enc)
		}
		time.Sleep(10 * time.Millisecond)
	}
	if enc := got.Header().Get("Content-Encoding"); enc != "br" {
		t.Fatalf("Content-Encoding = %q, want br", enc)
	}
	decoded, err := io.ReadAll(brotli.NewReader(bytes.NewReader(got.Body.Bytes())))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(decoded, plain.Body.Bytes()) {
		t.Fatalf("the brotli bundle decodes to something else (%d vs %d bytes)", len(decoded), plain.Body.Len())
	}
	if cc := got.Header().Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
		t.Fatalf("Cache-Control = %q", cc)
	}
	if got.Header().Get("ETag") != "" {
		t.Fatal("a bundle grew an ETag; one per encoding would be needed")
	}
}

// Every encoding of the address says it varies on Accept-Encoding, once.
func TestBundleVariesOnAcceptEncoding(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	bundleWorkdir(t, ".probe{}")
	h := NewHandlers(NewStore(), nil)
	for _, accept := range []string{"", "gzip", "br", "br;q=0, gzip"} {
		rec := serveBundle(h, bundleViewCSSPath, accept)
		if vary := rec.Header().Values("Vary"); len(vary) != 1 || vary[0] != "Accept-Encoding" {
			t.Fatalf("Accept-Encoding %q: Vary = %q", accept, vary)
		}
	}
}

// "br;q=0" is a no, and gets gzip however ready the brotli copy is.
func TestBundleBrotliRefusedWithQZero(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	bundleWorkdir(t, ".probe{}")
	h := NewHandlers(NewStore(), nil)
	deadline := time.Now().Add(10 * time.Second)
	for serveBundle(h, bundleViewCSSPath, "br").Header().Get("Content-Encoding") != "br" {
		if time.Now().After(deadline) {
			t.Fatal("the brotli copy never became ready")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if enc := serveBundle(h, bundleViewCSSPath, "br;q=0, gzip").Header().Get("Content-Encoding"); enc != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", enc)
	}
	if enc := serveBundle(h, bundleViewCSSPath, "identity").Header().Get("Content-Encoding"); enc != "" {
		t.Fatalf("Content-Encoding = %q, want none", enc)
	}
}
