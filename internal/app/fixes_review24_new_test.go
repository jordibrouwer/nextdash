package app

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The start-up round brings the app icons in, for the links and the
// containers, and stops when its window closes.
func TestReview24TheStartRoundFetchesTheAppIcons(t *testing.T) {
	dir, _ := review23Icons(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(review23SVG)) })
	globalOutboundLimiter = newSlidingWindowLimiter(1000, time.Minute)
	// Not in demo mode: its dialer refuses the stub, as it does any local host.
	demoDockerEngine.reset(time.Now())
	h := &Handlers{store: NewStore()}
	count := func() int {
		n := 0
		for _, set := range []string{"dashboard-icons", "selfhst"} {
			files, _ := os.ReadDir(filepath.Join(dir, set))
			n += len(files)
		}
		return n
	}
	h.fetchDemoSetIcons()
	if n := count(); n != 0 {
		t.Fatalf("%d icons fetched with the window closed", n)
	}
	demoOutboundOpen.Store(true)
	defer demoOutboundOpen.Store(false)
	h.fetchDemoSetIcons()
	if count() == 0 {
		t.Fatal("no icon came in")
	}
	e := currentIconSets().matchContainer("jellyfin/jellyfin:10.10", "jellyfin")
	if e == nil {
		t.Fatal("jellyfin is not in the fixture")
	}
	if _, err := os.Stat(filepath.Join(dir, e.Set, e.variantFile("base"))); err != nil {
		t.Error(err)
	}
}
