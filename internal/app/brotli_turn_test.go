package app

import (
	"strings"
	"testing"
	"time"
)

func brotliCopyOf(urlPath string) []byte {
	encodedBundlesMu.Lock()
	defer encodedBundlesMu.Unlock()
	if e := encodedBundles[urlPath]; e != nil {
		return e.br
	}
	return nil
}

// Four copies made together ran small containers out of memory, so a second
// one has to wait until the first is done.
func TestBrotliCopiesAreMadeOneAtATime(t *testing.T) {
	const urlPath = "/static/bundle/turn-test.js"
	t.Cleanup(func() {
		encodedBundlesMu.Lock()
		defer encodedBundlesMu.Unlock()
		delete(encodedBundles, urlPath)
	})

	brotliTurn.Lock() // another copy is being made
	if got := brotliBundle(urlPath, "h1", []byte(strings.Repeat("let a = 1;\n", 200))); got != nil {
		brotliTurn.Unlock()
		t.Fatal("a copy was handed out before it was made")
	}
	time.Sleep(100 * time.Millisecond)
	early := brotliCopyOf(urlPath)
	brotliTurn.Unlock()
	if early != nil {
		t.Fatal("the copy was made while another one was still busy")
	}

	for deadline := time.Now().Add(5 * time.Second); brotliCopyOf(urlPath) == nil; {
		if time.Now().After(deadline) {
			t.Fatal("the copy was never made after the other one finished")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
