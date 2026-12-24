package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

/*
Media tiles: what a service with posters needs, written once.

Jellyfin was the first; Sonarr and Radarr were the second and third, and
copying its cache, its picture proxy and its route for each would have meant
three places to fix the same bug. A service now brings two functions -- one
that lists what to draw and one that fetches a picture -- and everything
between the browser and those functions lives here.

One answer per widget, on that widget's own TTL. The pictures it named are
kept with it: the proxy fetches only a picture the last answer offered, so it
can never be pointed at another path on the server, let alone another host. A
failure keeps the last good answer and says how old it is -- a tile that
empties every time the service restarts is worse than one that says it is
behind.
*/

const (
	// mediaRequestTimeout bounds one request to a service.
	mediaRequestTimeout = 10 * time.Second
	// mediaAnswerTimeout bounds one whole answer, every part together.
	mediaAnswerTimeout = 30 * time.Second
	// mediaPartialRetry is how long an answer with a part missing lives.
	mediaPartialRetry = 30 * time.Second
)

var (
	errMediaNotSetUp    = errors.New("not set up")
	errMediaNotAllowed  = errors.New("address not allowed")
	errMediaRefused     = errors.New("key refused")
	errMediaUnreachable = errors.New("unreachable")
	errMediaNoLibraries = errors.New("no libraries")
	errMediaNoEntities  = errors.New("no entities")
	errMediaSystemGone  = errors.New("system gone")
	// errMediaLogin is a login a service refused; only Glances says so apart
	// from a key (see glancesGet).
	errMediaLogin = errors.New("login refused")
)

// mediaHTTPError is the status of an answer that was not a 200, kept so a
// service can tell a 404 from a 500. It reads as before: "HTTP 404".
type mediaHTTPError struct{ Status int }

func (e *mediaHTTPError) Error() string { return fmt.Sprintf("HTTP %d", e.Status) }

/*
mediaSignInError says what a failed sign-in was.

A sign-in that never reached the service -- no route, refused, timed out -- is
"unreachable", not "key refused": telling someone their password is wrong
when the address is the problem sends them to retype a password that was
right. The HTTP client reports every such failure as a *url.Error; an answer
that came back and said no is a plain error and stays a refusal.
*/
func mediaSignInError(err error) error {
	var transport *url.Error
	if errors.As(err, &transport) {
		return fmt.Errorf("%w: sign-in: %v", errMediaUnreachable, err)
	}
	return fmt.Errorf("%w: sign-in: %v", errMediaRefused, err)
}

// mediaErrorCode is what the tile is told: a short code it can word, never
// the wrapped detail, which may name an internal address.
func mediaErrorCode(err error) string {
	for _, known := range []error{errMediaNotSetUp, errMediaNotAllowed, errMediaRefused, errMediaNoLibraries, errMediaNoEntities, errMediaSystemGone, errMediaLogin, errGlancesNotFound, errGlancesNeedsV4, errGlancesV5} {
		if errors.Is(err, known) {
			return known.Error()
		}
	}
	return errMediaUnreachable.Error()
}

// MediaItem is one film, episode, series, request or download as a tile draws
// it. Library and LibraryID name the group it belongs to: a Jellyfin library,
// or Upcoming and Queue for Sonarr and Radarr.
type MediaItem struct {
	ID             string   `json:"id"`
	Title          string   `json:"title"`
	Subtitle       string   `json:"subtitle,omitempty"`
	Kind           string   `json:"kind"`
	Year           int      `json:"year,omitempty"`
	Genres         []string `json:"genres,omitempty"`
	RuntimeMinutes int      `json:"runtimeMinutes,omitempty"`
	Overview       string   `json:"overview,omitempty"`
	Library        string   `json:"library"`
	LibraryID      string   `json:"libraryId"`
	AddedAt        int64    `json:"addedAt"`
	Played         bool     `json:"played,omitempty"`
	// NewCount is how many episodes were grouped into this line.
	NewCount int    `json:"newCount,omitempty"`
	Poster   string `json:"poster,omitempty"`
	Backdrop string `json:"backdrop,omitempty"`
	OpenURL  string `json:"openUrl"`
	// Progress is how far a download is, 0..1. Set only for a queue line.
	Progress *float64 `json:"progress,omitempty"`
	// Left is the time a download still needs, as the service words it.
	Left string `json:"left,omitempty"`
	// When is the date something is expected, ms. Set only for a calendar.
	When int64 `json:"when,omitempty"`
	// Speed is how fast a download moves, bytes a second; Size its whole size
	// in bytes. The browser words both.
	Speed int64 `json:"speed,omitempty"`
	Size  int64 `json:"size,omitempty"`
	// Value is what an entity reads ("21.4 °C", "on"); Control what may be
	// done with it ("toggle", "run"); On its switch; Icon a glyph key.
	// Unavailable and Missing dim a line: Home Assistant cannot say, or the
	// entity is gone.
	Value       string `json:"value,omitempty"`
	Control     string `json:"control,omitempty"`
	On          bool   `json:"on,omitempty"`
	Icon        string `json:"icon,omitempty"`
	Unavailable bool   `json:"unavailable,omitempty"`
	Missing     bool   `json:"missing,omitempty"`
	// Who is watching, on which Device, played direct or by transcode
	// (Method), Paused, and Remaining seconds. Set only for a now-playing line.
	Who       string `json:"who,omitempty"`
	Device    string `json:"device,omitempty"`
	Method    string `json:"method,omitempty"`
	Paused    bool   `json:"paused,omitempty"`
	Remaining int64  `json:"remaining,omitempty"`
	// Meters is what a machine reads: set only by the Beszel tiles.
	Meters *MediaMeters `json:"meters,omitempty"`
	// Count is how many things an album holds; Seconds how long a video runs.
	Count   int `json:"count,omitempty"`
	Seconds int `json:"seconds,omitempty"`
}

/*
MediaMeters is one machine as a monitoring tile draws it.

Every figure is a pointer or a list so that a reading the agent did not send
is absent rather than a quiet zero: an old agent has no temperature, and a
tile that draws 0 degrees for it says something false. A system that is not up
carries Status and nothing else -- Beszel keeps the last values on a system
that went down, and showing them as current would be the one lie this tile
exists to avoid.
*/
type MediaMeters struct {
	// Status is up, down, paused or pending.
	Status string `json:"status"`
	// CPU, Mem and Disk (the root filesystem) and GPU are percentages; Temp is
	// degrees Celsius.
	CPU  *float64 `json:"cpu,omitempty"`
	Mem  *float64 `json:"mem,omitempty"`
	Disk *float64 `json:"disk,omitempty"`
	Temp *float64 `json:"temp,omitempty"`
	GPU  *float64 `json:"gpu,omitempty"`
	// Load is the 1, 5 and 15 minute averages.
	Load []float64 `json:"load,omitempty"`
	// Net is bytes a second; Uptime seconds.
	Net    *int64 `json:"net,omitempty"`
	Uptime int64  `json:"uptime,omitempty"`
	Agent  string `json:"agent,omitempty"`
	// Fs is every filesystem the agent reports, the root first.
	Fs []MediaFs `json:"fs,omitempty"`
	// Spark is the last hour of cpu, a point a minute, oldest first. Set only
	// for the single-system tile.
	Spark []float64 `json:"spark,omitempty"`
}

// MediaFs is one filesystem and how full it is, in percent.
type MediaFs struct {
	Name string  `json:"name"`
	Pct  float64 `json:"pct"`
}

// MediaTotals is the line on top of a download tile: the speeds of the
// whole client and how many downloads each group holds, before rows cuts.
type MediaTotals struct {
	Down   int64 `json:"down"`
	Up     int64 `json:"up"`
	Active int   `json:"active"`
	Paused int   `json:"paused"`
	Done   int   `json:"done"`
	// ClientPaused is a client paused as a whole (SABnzbd's queue), not
	// line by line.
	ClientPaused bool `json:"clientPaused,omitempty"`
}

// MediaGroup is one tab of a tile: a library, or a part of a service.
type MediaGroup struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	CollectionType string `json:"collectionType,omitempty"`
}

// MediaResult is what a tile draws.
type MediaResult struct {
	Items     []MediaItem  `json:"items"`
	Libraries []MediaGroup `json:"libraries"`
	FetchedAt int64        `json:"fetchedAt"`
	Error     string       `json:"error,omitempty"`
	// Stale says the items are the last good answer and Error is why there
	// is no newer one.
	Stale bool `json:"stale,omitempty"`
	// Partial says at least one part could not be read, so what is here is
	// not all of it; the next read tries again soon.
	Partial bool `json:"partial,omitempty"`
	// Totals is set by a download client only.
	Totals *MediaTotals `json:"totals,omitempty"`
	// Counts is how many systems are up, down, paused and pending, over every
	// system the tile chose; set by the Beszel tiles only.
	Counts map[string]int `json:"counts,omitempty"`
	// Dns is the figures of a DNS blocker tile (AdGuard Home, Pi-hole).
	Dns *MediaDns `json:"dns,omitempty"`
	// Stats is what a Jellystat tile draws.
	Stats *MediaStats `json:"stats,omitempty"`
	// Immich is what an Immich status tile draws.
	Immich *MediaImmich `json:"immich,omitempty"`
	// Subs is what a Bazarr tile draws.
	Subs *MediaSubs `json:"subs,omitempty"`
	// Indexers is what a Prowlarr tile draws.
	Indexers *MediaIndexers `json:"indexers,omitempty"`
	// Controls says this reader may switch things. Set per request, after
	// the shared cache: never stored with the answer.
	Controls bool `json:"controls,omitempty"`
}

// mediaImageRef names one picture the proxy may fetch.
type mediaImageRef struct {
	Item string
	Kind string // poster or backdrop
	Tag  string
}

// mediaSpec is what the cache needs to know about a widget's settings.
type mediaSpec struct {
	Service      string
	Server       string
	CredentialID string
	// Fingerprint changes whenever a setting changes what the service is
	// asked, so a cached answer never outlives the choice it answered.
	Fingerprint string
	TTL         time.Duration
}

// mediaFetch lists what one tile draws; imageURL turns a picture into a proxy
// address.
type mediaFetch func(ctx context.Context, imageURL func(mediaImageRef) string) (MediaResult, map[mediaImageRef]bool, error)

type mediaCacheEntry struct {
	fingerprint  string
	server       string
	credentialID string
	good         *MediaResult
	images       map[mediaImageRef]bool
	// older is the pictures of the answer before, kept for one more answer:
	// a second tab, or a tablet on the wall, still holds the list it was
	// given, and the pictures of a list that changes at every read (random
	// photos) would be refused the moment the next read replaced it.
	older   map[mediaImageRef]bool
	answer  MediaResult
	asked   time.Time
	expires time.Time
}

var mediaWidgetCache = struct {
	sync.Mutex
	at map[string]*mediaCacheEntry
	// forgotten counts per key how often its answer was dropped, so a read
	// that began before one knows its answer is the old state.
	forgotten map[string]int
}{at: map[string]*mediaCacheEntry{}, forgotten: map[string]int{}}

// mediaCacheKey keeps two services apart even for the same widget id.
func mediaCacheKey(service string, pageID int, widgetID string) string {
	return service + ":" + strconv.Itoa(pageID) + ":" + widgetID
}

// mediaForget drops one tile's answer, so its next read asks the service.
func mediaForget(service string, pageID int, widgetID string) {
	mediaWidgetCache.Lock()
	key := mediaCacheKey(service, pageID, widgetID)
	delete(mediaWidgetCache.at, key)
	mediaWidgetCache.forgotten[key]++
	mediaWidgetCache.Unlock()
}

// mediaForgetAll empties the cache; tests use it between cases.
func mediaForgetAll() {
	mediaWidgetCache.Lock()
	mediaWidgetCache.at = map[string]*mediaCacheEntry{}
	mediaWidgetCache.Unlock()
}

// mediaExpireAll makes every entry due without losing its last good answer.
func mediaExpireAll() {
	mediaWidgetCache.Lock()
	for _, entry := range mediaWidgetCache.at {
		entry.expires = time.Time{}
	}
	mediaWidgetCache.Unlock()
}

// mediaExpireCredential makes the answers read with one stored sign-in due, and
// those still on their way.
func mediaExpireCredential(id string) {
	mediaWidgetCache.Lock()
	defer mediaWidgetCache.Unlock()
	for key, entry := range mediaWidgetCache.at {
		if normalizeCredentialID(entry.credentialID) == id {
			entry.expires = time.Time{}
			mediaWidgetCache.forgotten[key]++
		}
	}
}

func mediaAllowedImage(key string, ref mediaImageRef) (string, string, bool) {
	mediaWidgetCache.Lock()
	defer mediaWidgetCache.Unlock()
	entry := mediaWidgetCache.at[key]
	if entry == nil || !(entry.images[ref] || entry.older[ref]) {
		return "", "", false
	}
	return entry.server, entry.credentialID, true
}

func mediaProxyURL(service string, pageID int, widgetID string, ref mediaImageRef) string {
	return "/api/widgets/" + service + "/image?" + url.Values{
		"pageId": {strconv.Itoa(pageID)}, "id": {widgetID},
		"item": {ref.Item}, "kind": {ref.Kind}, "tag": {ref.Tag},
	}.Encode()
}

// mediaBeatSlack is widgetBeatSlack for TTLs that can be a few seconds.
func mediaBeatSlack(ttl time.Duration) time.Duration {
	if slack := ttl / 5; slack < time.Second {
		return slack
	}
	return time.Second
}

func (h *Handlers) mediaAnswer(ctx context.Context, pageID int, widgetID string, spec mediaSpec, fetch mediaFetch, forced bool) MediaResult {
	key := mediaCacheKey(spec.Service, pageID, widgetID)
	now := time.Now()

	mediaWidgetCache.Lock()
	entry := mediaWidgetCache.at[key]
	if entry != nil && entry.fingerprint != spec.Fingerprint {
		entry = nil
	}
	forgotten := mediaWidgetCache.forgotten[key]
	// A tile beats on its own TTL, so a beat lands about when the entry expires.
	// Measured by the TTL it has now: one that was shortened counts at once.
	if beat := now.Add(mediaBeatSlack(spec.TTL)); entry != nil && !forced && beat.Before(entry.expires) && beat.Before(entry.asked.Add(spec.TTL)) {
		answer := entry.answer
		mediaWidgetCache.Unlock()
		return answer
	}
	mediaWidgetCache.Unlock()

	/*
	 * Not the asker's context: the answer is shared and cached, and a browser
	 * that reloads or closes the tab halfway must not leave the cache holding
	 * whatever had arrived by then. The parts have timeouts of their own.
	 */
	fetchCtx, stop := context.WithTimeout(context.WithoutCancel(ctx), mediaAnswerTimeout)
	defer stop()
	result, images, err := fetch(fetchCtx, func(ref mediaImageRef) string {
		return mediaProxyURL(spec.Service, pageID, widgetID, ref)
	})
	result.FetchedAt = now.UnixMilli()
	if result.Items == nil {
		result.Items = []MediaItem{}
	}
	if result.Libraries == nil {
		result.Libraries = []MediaGroup{}
	}

	next := &mediaCacheEntry{
		fingerprint: spec.Fingerprint, server: spec.Server, credentialID: spec.CredentialID,
		images: images, asked: now, expires: now.Add(spec.TTL),
	}
	// A half answer is shown, but asked for again soon rather than kept for
	// the whole TTL: a part that failed once is usually back a minute later.
	if result.Partial && spec.TTL > mediaPartialRetry {
		next.expires = now.Add(mediaPartialRetry)
	}
	if err == nil {
		next.good = &result
		next.answer = result
	} else {
		logWarn(logComponentWidgets, "%s widget %s: %v", spec.Service, widgetID, err)
		// Asked for again soon, like a half answer: a failure should not pin
		// the tile in error for the whole TTL.
		if spec.TTL > mediaPartialRetry {
			next.expires = now.Add(mediaPartialRetry)
		}
		next.answer = MediaResult{
			Items: []MediaItem{}, Libraries: result.Libraries,
			FetchedAt: result.FetchedAt, Error: mediaErrorCode(err),
		}
		// A read that finished meanwhile may have left a better answer than the
		// one this read began with.
		mediaWidgetCache.Lock()
		if current := mediaWidgetCache.at[key]; current != nil && current.fingerprint == spec.Fingerprint && current.good != nil {
			entry = current
		}
		mediaWidgetCache.Unlock()
		if entry != nil && entry.good != nil {
			stale := *entry.good
			stale.Error = mediaErrorCode(err)
			stale.Stale = true
			next.good = entry.good
			next.images = entry.images
			next.answer = stale
		}
	}
	mediaWidgetCache.Lock()
	// What the entry held when this read began, and what a read that finished
	// meanwhile left: two tabs opening together each wrote their own list.
	for _, held := range []*mediaCacheEntry{entry, mediaWidgetCache.at[key]} {
		if held == nil || held.fingerprint != spec.Fingerprint {
			continue
		}
		if next.older == nil {
			next.older = map[mediaImageRef]bool{}
		}
		for ref := range held.images {
			next.older[ref] = true
		}
	}
	if mediaWidgetCache.forgotten[key] != forgotten {
		// A pause or a delete landed while this read was out. Its pictures may
		// be shown, but it must not stand in for a read made afterwards.
		next.expires = time.Time{}
		if newer := mediaWidgetCache.at[key]; newer != nil && newer.fingerprint == spec.Fingerprint {
			if newer.older == nil {
				newer.older = map[mediaImageRef]bool{}
			}
			for ref := range images {
				newer.older[ref] = true
			}
			mediaWidgetCache.Unlock()
			return next.answer
		}
	}
	mediaWidgetCache.at[key] = next
	mediaWidgetCache.Unlock()
	return next.answer
}

/*
serveMediaWidget answers what one media tile should draw.

Read by widget id, like the RSS tile: the address and the key are the
server's to know, and a tokenless reader of the page never gets them.
*/
func (h *Handlers) serveMediaWidget(w http.ResponseWriter, r *http.Request, widgetType WidgetType,
	answer func(ctx context.Context, pageID int, widget Widget, forced bool) MediaResult) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !h.requireSSRFAPIRateLimit(w, r) {
		return
	}
	w.Header().Set("Content-Type", "application/json")

	pageID, err := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("pageId")))
	if err != nil {
		http.Error(w, "Invalid page ID", http.StatusBadRequest)
		return
	}
	widgetID := strings.TrimSpace(r.URL.Query().Get("id"))
	if widgetID == "" {
		http.Error(w, "Missing widget id", http.StatusBadRequest)
		return
	}
	widgets, _ := h.store.GetPageBlocks(pageID)
	var found *Widget
	for i := range widgets {
		if widgets[i].ID == widgetID && widgets[i].Type == widgetType {
			found = &widgets[i]
			break
		}
	}
	if found == nil {
		http.Error(w, "No such widget", http.StatusNotFound)
		return
	}
	forced := r.URL.Query().Get("refresh") == "1"
	if forced && !h.requireWriteAccess(w, r) {
		return
	}
	result := answer(r.Context(), pageID, *found, forced)
	result.Controls = widgetControls(r, *found)
	_ = json.NewEncoder(w).Encode(result)
}

// mediaRequest makes one GET to a service: the address checked against the
// local-network setting, the stored credential applied, a refusal named.
func (h *Handlers) mediaRequest(ctx context.Context, server string, credential HealthCredential, path string, query url.Values, accept string, decorate func(*http.Request)) (*http.Response, error) {
	return h.mediaSend(ctx, http.MethodGet, server, credential, path, query, nil, accept, decorate)
}

// mediaPost sends a JSON body under the same rules as mediaRequest: Home
// Assistant's templates and its switches.
func (h *Handlers) mediaPost(ctx context.Context, server string, credential HealthCredential, path string, body any) (*http.Response, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	return h.mediaSend(ctx, http.MethodPost, server, credential, path, nil, raw, "application/json", func(req *http.Request) {
		req.Header.Set("Content-Type", "application/json")
	})
}

func (h *Handlers) mediaSend(ctx context.Context, method, server string, credential HealthCredential, path string, query url.Values, body []byte, accept string, decorate func(*http.Request)) (*http.Response, error) {
	address := server + path
	if len(query) > 0 {
		address += "?" + query.Encode()
	}
	if err := validateHTTPURL(address, h.allowLocalBookmarks()); err != nil {
		return nil, errMediaNotAllowed
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, address, reader)
	if err != nil {
		return nil, errMediaNotAllowed
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", "nextDash Widget/1.0")
	applyHealthCredential(req, credential)
	if decorate != nil {
		decorate(req)
	}
	// A service that signs in for a cookie (qBittorrent): the cached session,
	// or a fresh one; a lapsed session is signed in again once below.
	sessionKey, sent := "", ""
	session := credentialSessionUnder(server, credential.Session)
	if session != nil {
		sessionKey = credentialSessionKey(req.URL.Host, session)
		cookie, ok := cachedCredentialSession(sessionKey)
		if !ok {
			if cookie, err = h.freshCredentialSession(ctx, req.URL, session, sessionKey, ""); err != nil {
				return nil, mediaSignInError(err)
			}
		}
		sent = cookie
		req.Header.Set(sessionHeaderName(session), cookie)
	}
	client := newOutboundHTTPClientLimited(h.allowLocalBookmarks(), mediaTimeoutFrom(ctx), 3, outboundLimiterFrom(ctx))
	// A key stored for this host does not follow a redirect to another.
	client.CheckRedirect = credentialRedirectCheck(credential, client.CheckRedirect)
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", errMediaUnreachable, err)
	}
	if sessionKey != "" && (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden) {
		drainAndCloseResponse(resp)
		fresh, err := h.freshCredentialSession(ctx, req.URL, session, sessionKey, sent)
		if err != nil {
			return nil, mediaSignInError(err)
		}
		retry := req.Clone(ctx)
		if body != nil {
			retry.Body = io.NopCloser(bytes.NewReader(body))
		}
		retry.Header.Set(sessionHeaderName(session), fresh)
		if resp, err = client.Do(retry); err != nil {
			return nil, fmt.Errorf("%w: %v", errMediaUnreachable, err)
		}
	}
	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		resp.Body.Close()
		return nil, fmt.Errorf("%w: HTTP %d from %s", errMediaRefused, resp.StatusCode, path)
	// Sonarr and Radarr answer a command they took with 201.
	case resp.StatusCode < 200 || resp.StatusCode > 299:
		resp.Body.Close()
		return nil, fmt.Errorf("%w: %w", errMediaUnreachable, &mediaHTTPError{Status: resp.StatusCode})
	}
	return resp, nil
}

type mediaTimeoutKey struct{}

// withMediaTimeout gives the requests made under ctx longer than
// mediaRequestTimeout, for an answer that is known to be large.
func withMediaTimeout(ctx context.Context, timeout time.Duration) context.Context {
	return context.WithValue(ctx, mediaTimeoutKey{}, timeout)
}

func mediaTimeoutFrom(ctx context.Context) time.Duration {
	if timeout, ok := ctx.Value(mediaTimeoutKey{}).(time.Duration); ok && timeout > 0 {
		return timeout
	}
	return mediaRequestTimeout
}

type outboundLimiterKey struct{}

// withOutboundLimiter makes the requests made under ctx count against limiter
// instead of the shared outbound limit.
func withOutboundLimiter(ctx context.Context, limiter *slidingWindowLimiter) context.Context {
	return context.WithValue(ctx, outboundLimiterKey{}, limiter)
}

func outboundLimiterFrom(ctx context.Context) *slidingWindowLimiter {
	if limiter, ok := ctx.Value(outboundLimiterKey{}).(*slidingWindowLimiter); ok && limiter != nil {
		return limiter
	}
	return globalOutboundLimiter
}
