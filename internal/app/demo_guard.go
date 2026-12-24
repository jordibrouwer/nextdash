package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

/*
What the public demo keeps closed, in three layers.

Outbound: the server reaches no other host. Every outbound client but two
dials through ssrfSafeDialContext, which refuses in the demo; the install ping
and browser push have their own client and refuse at their source. The one
exception is the round at the first start that fetches the demo's favicons,
link previews and the app-icon sets (demoOutboundOpen), before the demo is serving visitors for
long. TestDemoKnowsEveryOutboundClient fails when a new client appears that is
not on that list.

Routes: every route that writes is either allowed or refused in the demo, and
TestDemoClassifiesEveryWriteRoute fails when a new one is neither. Refused:
what replaces or wipes the data, uploads, anything that sends or fetches on
the visitor's behalf, and the secrets.

Limits: writes per address per minute, bookmarks per page, and pages, so one
visitor cannot fill the demo for the next before the reset clears it.
*/

var (
	// demoOutboundOpen is the start-up round's window; closed the rest of
	// the time.
	demoOutboundOpen atomic.Bool
	errDemoOutbound  = errors.New("outbound requests are off in the demo")
	errDemoLimit     = errors.New("the demo holds no more than this")
)

const (
	// demoMaxBody bounds every write's body: some handlers read theirs whole,
	// which is fine at home and is a way to fill the demo's memory.
	demoMaxBody             = 4 << 20
	demoInboxCap            = 200
	demoWritesPerMinute     = 120
	demoMaxBookmarksPerPage = 150
	demoMaxPages            = 20
	// demoStartWindow bounds the start-up round: writes wait for it, and a slow
	// network must not keep them waiting for as long as it likes.
	demoStartWindow = 10 * time.Minute
)

// demoOutboundRefused says whether an outbound request must be refused now.
func demoOutboundRefused() bool {
	return demoMode() && !demoOutboundOpen.Load()
}

// demoVisitorKey marks a request a visitor made (demoGuard). The start-up
// window is for the seed round only: a dial on a visitor's context is refused
// while it is open, as it is the rest of the time.
type demoVisitorKey struct{}

func demoVisitorContext(ctx context.Context) bool {
	visitor, _ := ctx.Value(demoVisitorKey{}).(bool)
	return visitor
}

// demoDialRefused is the dialer's question: closed outside the window, and
// closed to visitors inside it.
func demoDialRefused(ctx context.Context) bool {
	return demoOutboundRefused() || (demoMode() && ctx != nil && demoVisitorContext(ctx))
}

const (
	demoStarting  = "The demo is starting; try again in a few minutes"
	demoResetting = "The demo is being reset; try again in a moment"
)

// demoDeniedWrites are the write routes refused in the demo, as main.go
// registers them.
var demoDeniedWrites = []string{
	// Replacing or wiping what every visitor shares.
	"/api/holiday-look/restore", "/api/import", "/api/auto-backups/restore", "/api/reset", "/api/bookmarks/delete-all",
	// Uploads land on the server's disk.
	"/api/favicon", "/api/font", "/api/icon", "/api/icon/from-url",
	// Sending or fetching on the visitor's behalf.
	"/api/push/subscribe", "/api/push/unsubscribe", "/api/push/test",
	"/api/webhooks", "/api/webhooks/test", "/api/health/test-notification", "/api/digest/test", "/api/notify/pause",
	"/api/widgets/custom/test", "/api/widgets/jellyfin/setup", "/api/widgets/emby/setup", "/api/widgets/plex/setup", "/api/widgets/sonarr/setup", "/api/widgets/radarr/setup", "/api/widgets/seerr/setup", "/api/widgets/qbittorrent/setup", "/api/widgets/sabnzbd/setup", "/api/widgets/beszel/setup", "/api/widgets/adguard/setup", "/api/widgets/pihole/setup", "/api/widgets/jellystat/setup", "/api/widgets/bazarr/setup", "/api/widgets/prowlarr/setup", "/api/widgets/immich/setup", "/api/glances/config", "/api/glances/connect", "/api/glances/data", "/api/widgets/homeassistant/setup", "/api/widgets/homeassistant/action", "/api/widgets/qbittorrent/action", "/api/widgets/sabnzbd/action", "/api/widgets/seerr/action", "/api/widgets/sonarr/action", "/api/widgets/radarr/action", "/api/widgets/pihole/action", "/api/widgets/adguard/action", "/api/unraid/test", "/api/unraid/settings",
	"/api/sources/{id}", "/api/sources/{id}/run", "/api/sources/{id}/forget",
	"/api/feeds/watch", "/api/feeds/unwatch", "/api/feeds/watch/seen", "/api/feeds/watch/read", "/api/feeds/watch/poll", "/api/feeds/watch/retry", "/api/feeds/watch/feed", "/api/feeds/watch/interval", "/api/feeds/stats/reset", "/api/previews/refresh", "/api/bookmarks/prefetch-icons",
	"/api/health/retest-all", "/api/health/auto-heal-apply", "/api/health/check-url",
	"/api/health/archive-save", "/api/health/archive-settings", "/api/archives/capture", "/api/archives/",
	"/api/tags/lookup",
	// A one-off network test reaches out from the server.
	"/api/net/run",
	"/mcp",
	// Secrets.
	"/api/health/credentials", "/api/web-search/brave-key", "/api/ai/key",
	"/api/ai/test", "/api/ai/ask", "/api/ai/conversations", "/api/ai/conversations/{id}", "/api/ai/proposals/{id}/apply", "/api/ai/proposals/{id}/skip", "/api/ai/proposals/apply-all",
	"/api/status-page", "/api/status-page/token",
	// Remote Docker hosts mean connecting to an address somebody typed.
	"/api/docker/hosts", "/api/docker/hosts/test", "/api/docker/hosts/{id}",
	// The demo's daemon is never left halfway through an update.
	"/api/docker/interrupted/{action}",
}

// demoAllowedWrites work in the demo as they do anywhere: they change the
// demo's own data, which the next reset puts back.
var demoAllowedWrites = []string{
	"/api/auto-backups", "/api/auto-backups/run",
	// Only the demo's own backups; the bell asks nothing there (AutoBackupShrink).
	"/api/auto-backups/shrink-ok",
	// Network checks are saved in the demo's own data; running them is refused.
	"/api/net/checks",
	"/api/net/accept-baseline",
	"/api/bookmarks", "/api/bookmarks/add", "/api/bookmarks/delete", "/api/bookmarks/move", "/api/bookmarks/https-upgrade",
	"/api/bookmarks/import-browser", "/api/bookmarks/import-html",
	"/api/categories", "/api/colors", "/api/colors/reset", "/api/finders", "/api/finders/used",
	"/api/docker/binds/measure", "/api/docker/containers/{id}/{action}", "/api/docker/prune/{kind}",
	"/api/docker/updates/choice", "/api/docker/volumes/{name}",
	// Docker is the demo's own daemon, registry and changelog (docker_demo.go):
	// checking for updates asks nobody outside, and the token is never sent.
	"/api/docker/updates/check", "/api/docker/github-token",
	// Compose in the demo (docker_demo_compose.go): the files are the demo's own, in a folder
	// of their own that a reset writes again, and a run is played by the demo's daemon.
	"/api/docker/compose/{project}/files", "/api/docker/compose/{project}/backups/{stamp}/restore", "/api/docker/compose/{project}/check", "/api/docker/compose/{project}/preview", "/api/docker/compose/{project}/watch/restore", "/api/docker/compose/{project}/watch/dismiss", "/api/docker/compose/{project}/{action}",
	"/api/health/accept-drift", "/api/health/cache-scan", "/api/health/check-mode", "/api/health/check-mode-all",
	"/api/health/delete-bookmark", "/api/health/delete-bookmarks", "/api/health/expectations",
	"/api/health/expectations-bulk", "/api/health/ignore", "/api/health/merge-duplicates",
	"/api/health/open-broken", "/api/health/statuses", "/api/health/update-status",
	"/api/icon-sets/adopt", "/api/icon-sets/match",
	// Discovery is off in the demo (discovery.go); these only change its own data.
	"/api/discovery/add", "/api/discovery/ack", "/api/discovery/close", "/api/discovery/host-seen",
	"/api/discovery/ignore", "/api/discovery/unignore", "/api/discovery/link", "/api/discovery/undo-add", "/api/discovery/accept", "/api/discovery/run", "/api/discovery/undo",
	// "Never mind" after /add: takes back the demo's own save.
	"/add/undo",
	"/api/inbox", "/api/inbox/batch", "/api/logs", "/api/onboarding/template", "/api/onboarding/start-empty", "/api/onboarding/choice", "/api/onboarding/own-link",
	"/api/pages", "/api/pages/template", "/api/pages/{id:[0-9]+}", "/api/pages/{id:[0-9]+}/blocks", "/api/pages/{id:[0-9]+}/widgets/{widget}/duplicate", "/api/pages/{id:[0-9]+}/history/{entry}/restore",
	"/api/pages/{id:[0-9]+}/template", "/api/previews/clear", "/api/previews/images/clear",
	"/api/settings", "/api/tags/catalogue", "/api/tags/keywords/clear", "/api/tags/rewrite", "/api/tags/scan", "/api/tags/scan/reset",
	"/api/title-rewrite",
	"/api/track-clienterror", "/api/track-keys", "/api/track-nav", "/api/track-open", "/api/track-search",
	"/api/track-session", "/api/trash", "/api/trash/restore",
	"/api/widgets/notes/command", "/api/widgets/notes/render",
}

var muxVarRE = regexp.MustCompile(`\{[^}]+\}`)

// demoRouteMatcher turns a route as main.go writes it into a matcher for a
// request path. A pattern ending in "/" is a prefix, as PathPrefix is.
func demoRouteMatcher(route string) *regexp.Regexp {
	parts := muxVarRE.Split(route, -1)
	for i := range parts {
		parts[i] = regexp.QuoteMeta(parts[i])
	}
	expr := strings.Join(parts, `[^/]+`)
	if strings.HasSuffix(route, "/") {
		return regexp.MustCompile("^" + expr)
	}
	return regexp.MustCompile("^" + expr + "$")
}

var demoDeniedMatchers = func() []*regexp.Regexp {
	out := make([]*regexp.Regexp, 0, len(demoDeniedWrites))
	for _, route := range demoDeniedWrites {
		out = append(out, demoRouteMatcher(route))
	}
	return out
}()

func isWriteMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	}
	return false
}

// demoWriteRefused says whether a request is one the demo refuses.
func demoWriteRefused(r *http.Request) bool {
	if r.URL.Path == "/mcp" {
		return true
	}
	if !isWriteMethod(r.Method) {
		return false
	}
	for _, matcher := range demoDeniedMatchers {
		if matcher.MatchString(r.URL.Path) {
			return true
		}
	}
	return false
}

// demoCountsAsWrite says whether the guard treats a request as a write: the
// API's write methods, and the two capture routes, which write the inbox on
// a GET (share_capture.go).
func demoCountsAsWrite(r *http.Request) bool {
	if r.URL.Path == "/share" || r.URL.Path == "/add" || r.URL.Path == "/add/undo" {
		return true
	}
	if demoReadsAsPost[r.URL.Path] {
		return false
	}
	return isWriteMethod(r.Method) && strings.HasPrefix(r.URL.Path, "/api/")
}

// demoReadsAsPost are questions asked with a POST: they change nothing.
var demoReadsAsPost = map[string]bool{"/api/icon-sets/match": true, "/api/widgets/notes/render": true}

/*
demoPageWrite says whether a write is one the page sends by itself, on being
opened: the host it was opened on, the statuses it pinged, and the tour or tip
it showed. Counted as changes, a visitor who only looked armed the idle reset,
and the page reloaded under whoever sat reading it.
*/
func demoPageWrite(r *http.Request, body []byte) bool {
	switch r.URL.Path {
	case "/api/discovery/host-seen", "/api/health/statuses":
		return true
	case "/api/settings":
		var sent map[string]json.RawMessage
		if json.Unmarshal(body, &sent) != nil || len(sent) != 1 {
			return false
		}
		_, only := sent["discoverabilityState"]
		return only
	}
	return false
}

/*
demoReadBody takes a write's whole body in before the store is held for it: a
visitor on a slow line held every other write, and the reset, until theirs
timed out. A body past the limit is handed on as it was, error included, so
the handler answers it as it does anywhere.
*/
func demoReadBody(w http.ResponseWriter, r *http.Request) ([]byte, error) {
	if r.Body == nil {
		return nil, nil
	}
	original := r.Body
	data, err := io.ReadAll(http.MaxBytesReader(w, original, demoMaxBody))
	var tooLarge *http.MaxBytesError
	if err != nil && !errors.As(err, &tooLarge) {
		return nil, err
	}
	var rest io.Reader = bytes.NewReader(data)
	if err != nil {
		rest = io.MultiReader(rest, demoErrReader{err})
	}
	r.Body = struct {
		io.Reader
		io.Closer
	}{rest, original}
	return data, nil
}

// demoErrReader fails every read with the error it holds.
type demoErrReader struct{ err error }

func (e demoErrReader) Read([]byte) (int, error) { return 0, e.err }

var demoWriteLimiter = newSlidingWindowLimiter(demoWritesPerMinute, time.Minute)

/*
demoGuard is the demo's middleware, around every route: no indexing, refused
routes refused, writes counted per address, held during a reset, and noted for
the idle reset. Outside the demo it passes everything through untouched.
*/
func demoGuard(next http.Handler) http.Handler {
	if !demoMode() {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		if demoWriteRefused(r) {
			http.Error(w, demoNotAvailable, http.StatusForbidden)
			return
		}
		r = r.WithContext(context.WithValue(r.Context(), demoVisitorKey{}, true))
		if demoCountsAsWrite(r) {
			track := strings.HasPrefix(r.URL.Path, "/api/track-")
			round := demo.lastReset.Load()
			if demo.resetting.Load() {
				http.Error(w, demoResetting, http.StatusServiceUnavailable)
				return
			}
			// Usage counters are posted on their own, by readers too: they
			// do not spend the visitor's limit.
			if !track && !demoWriteLimiter.allow(clientIP(r)) {
				w.Header().Set("Retry-After", "60")
				http.Error(w, "Too many changes in a minute; the demo is shared", http.StatusTooManyRequests)
				return
			}
			body, err := demoReadBody(w, r)
			if err != nil {
				http.Error(w, "The request did not arrive whole", http.StatusBadRequest)
				return
			}
			byItself := track || demoPageWrite(r, body)
			// While the seed round is out fetching, a write could set off work
			// of its own -- a new bookmark's favicon and preview -- on a
			// background context the dialer cannot tell from the round's.
			if !byItself && demoOutboundOpen.Load() {
				http.Error(w, demoStarting, http.StatusServiceUnavailable)
				return
			}
			// Try, not wait: a waiting reset blocks new readers, and a write
			// that waited it out ran against the fresh seed -- a delete by
			// index then took another bookmark than the one on screen.
			if demo.resetting.Load() || !demo.writes.TryRLock() {
				http.Error(w, demoResetting, http.StatusServiceUnavailable)
				return
			}
			defer demo.writes.RUnlock()
			// A reset that ran while the body came in: this write was meant for
			// the data that is gone.
			if demo.lastReset.Load() != round {
				http.Error(w, demoResetting, http.StatusServiceUnavailable)
				return
			}
			// What the page sends by itself is not a change that should arm
			// the idle reset.
			if !byItself {
				demo.lastWrite.Store(time.Now().UnixMilli())
			}
		} else if isWriteMethod(r.Method) && r.Body != nil {
			r.Body = http.MaxBytesReader(w, r.Body, demoMaxBody)
		}
		next.ServeHTTP(w, r)
	})
}

/*
demoCheckPageWrite holds a page file to the demo's limits before it is
written: no more than demoMaxBookmarksPerPage bookmarks on it, and no new page
past demoMaxPages.
*/
func demoCheckPageWrite(path string, page PageWithBookmarks) error {
	if len(page.Bookmarks) > demoMaxBookmarksPerPage {
		return fmt.Errorf("%w: %d bookmarks on a page", errDemoLimit, demoMaxBookmarksPerPage)
	}
	if _, err := os.Stat(path); err == nil {
		return nil
	}
	pages, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "bookmarks-*.json"))
	if len(pages) >= demoMaxPages {
		return fmt.Errorf("%w: %d pages", errDemoLimit, demoMaxPages)
	}
	return nil
}

// demoCheckPages holds a whole page list to the page limit before any of it is
// written: refused halfway, the order was saved with pages that never came.
func demoCheckPages(ids []int) error {
	if !demoMode() {
		return nil
	}
	files, _ := filepath.Glob(filepath.Join(ResolveDataDir(), "bookmarks-*.json"))
	there := make(map[string]bool, len(files))
	for _, file := range files {
		there[filepath.Base(file)] = true
	}
	total := len(there)
	for _, id := range ids {
		if name := fmt.Sprintf("bookmarks-%d.json", id); !there[name] {
			there[name] = true
			total++
		}
	}
	if total > len(files) && total > demoMaxPages {
		return fmt.Errorf("%w: %d pages", errDemoLimit, demoMaxPages)
	}
	return nil
}

// demoInboxLimit is the inbox's limit in the demo, where the inbox otherwise
// has none: the oldest link makes room, as it did before the limit was lifted.
func demoInboxLimit(maxItems int) int {
	if demoMode() && (maxItems == 0 || maxItems > demoInboxCap) {
		return demoInboxCap
	}
	return maxItems
}
