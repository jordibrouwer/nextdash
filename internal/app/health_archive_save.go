package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	neturl "net/url"
	"strings"
	"sync"
	"time"
)

/*
Save Page Now: archiving a bookmark the day it is saved, not the day it dies.

Everything else in the health view is diagnosis. It tells you a link is dead,
offers the last capture somebody else happened to take, and that is the end of
what it can do. Which capture exists is not up to you, and for a page nobody
else bookmarked there is usually none at all.

This is the other half. A page captured on the day it was saved is a page that
survives its own site: 38% of what was online in 2013 is gone, and no amount of
monitoring recovers a page that was never archived. Asking the archive to keep a
copy costs one request and turns a decade-long statistic into a solved problem.

Two things shape the code below.

The API is asynchronous. POST /save answers with a job id, and the capture
happens over the following seconds to minutes. Nothing here waits for it: a
bookmark save must not hang on a third party, so the job id is recorded and
whoever cares can ask later.

And it is rate limited per account -- roughly 8.000 captures a day
unauthenticated, 100.000 with keys. A dashboard with two thousand bookmarks that
archives on every save would spend that budget, so this only ever fires for
addresses it has not already asked about.
*/

// spnSaveAPI and spnStatusAPI are vars so a test can point them at a stub.
var (
	spnSaveAPI   = "https://web.archive.org/save"
	spnStatusAPI = "https://web.archive.org/save/status"
)

const (
	// spnRequestTimeout bounds the submit, not the capture. The archive answers
	// with a job id quickly; the work behind it takes as long as it takes.
	spnRequestTimeout = 20 * time.Second
	spnMaxBody        = 64 << 10
	// spnRecentWindow is how long an address is considered already-asked-about.
	// The archive will not usefully re-capture an unchanged page sooner, and
	// this is what keeps a bulk import from spending the day's budget.
	spnRecentWindow = 24 * time.Hour
	// spnMaxRecent bounds the in-memory record of what has been asked. Beyond
	// this the oldest are forgotten, which at worst costs one duplicate request.
	spnMaxRecent = 4096
)

var errSPNNoCredentials = errors.New("no archive.org keys configured")

// ErrSPNRateLimited is what the archive says when the day's budget is spent.
var ErrSPNRateLimited = errors.New("archive.org capture budget reached")

// SPNResult is what one submit produced.
type SPNResult struct {
	JobID string `json:"jobId,omitempty"`
	URL   string `json:"url,omitempty"`
	// Queued is false when the request was deliberately skipped -- already
	// asked recently -- rather than failed, which the caller must not report as
	// an error.
	Queued  bool   `json:"queued"`
	Skipped string `json:"skipped,omitempty"`
}

// spnSubmitResponse is the subset of POST /save's answer that matters.
type spnSubmitResponse struct {
	JobID   string `json:"job_id"`
	URL     string `json:"url"`
	Message string `json:"message"`
	Status  string `json:"status"`
	// StatusExt names the kind of refusal -- "error:too-many-daily-captures"
	// for a spent budget -- where Message is prose for a person.
	StatusExt string `json:"status_ext"`
}

/*
spnRecentlyAsked remembers which addresses were submitted, so a page is not
queued twice.

In memory rather than on disk: it is a politeness cache, not state anyone would
miss after a restart, and writing a file per capture request would cost more
than the duplicate request it prevents.
*/
var spnRecentlyAsked = struct {
	sync.Mutex
	at map[string]time.Time
}{at: map[string]time.Time{}}

// spnShouldAsk reports whether this address is due, and records the ask.
func spnShouldAsk(key string, now time.Time) bool {
	if key == "" {
		return false
	}
	spnRecentlyAsked.Lock()
	defer spnRecentlyAsked.Unlock()

	if last, seen := spnRecentlyAsked.at[key]; seen && now.Sub(last) < spnRecentWindow {
		return false
	}
	if len(spnRecentlyAsked.at) >= spnMaxRecent {
		// Drop everything older than the window rather than tracking insertion
		// order: those entries would have expired on their next check anyway.
		for k, at := range spnRecentlyAsked.at {
			if now.Sub(at) >= spnRecentWindow {
				delete(spnRecentlyAsked.at, k)
			}
		}
		// Still full: forget an arbitrary entry rather than growing without
		// bound. The cost of being wrong here is one extra request.
		if len(spnRecentlyAsked.at) >= spnMaxRecent {
			for k := range spnRecentlyAsked.at {
				delete(spnRecentlyAsked.at, k)
				break
			}
		}
	}
	spnRecentlyAsked.at[key] = now
	return true
}

/*
ArchiveKeys are the archive.org S3-style credentials, from settings.

Stored the way the Pushover token has been stored since monitoring shipped:
plainly in settings.json, behind the write token. That is the house precedent
and this does not quietly depart from it -- what it does add is that the keys
never leave the server, which is the part the precedent lacks.
*/
func archiveKeys(s Settings) (accessKey, secret string) {
	return strings.TrimSpace(s.ArchiveSaveAccessKey), strings.TrimSpace(s.ArchiveSaveSecret)
}

/*
SubmitArchiveCapture asks the archive to keep a copy of one page.

Returns without waiting for the capture. The job id is the receipt; the status
endpoint turns it into an answer whenever someone asks.
*/
func (h *Handlers) SubmitArchiveCapture(ctx context.Context, target string) (SPNResult, error) {
	target = strings.TrimSpace(target)
	if target == "" {
		return SPNResult{}, errors.New("url is required")
	}
	if parsed, err := neturl.Parse(target); err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return SPNResult{}, errors.New("url must be http or https")
	}

	settings := h.store.GetSettings()
	accessKey, secret := archiveKeys(settings)
	if accessKey == "" || secret == "" {
		return SPNResult{}, errSPNNoCredentials
	}

	// The canonical key, so http/https and a trailing slash are one page rather
	// than three requests against the same budget.
	askKey := canonicalBookmarkURLKey(target)
	if !spnShouldAsk(askKey, time.Now()) {
		return SPNResult{Skipped: "asked recently"}, nil
	}
	// An attempt that never reached the archive must not hold the window
	// against the next one -- see spnForgetAsk.
	queued := false
	defer func() {
		if !queued {
			spnForgetAsk(askKey)
		}
	}()

	form := neturl.Values{}
	form.Set("url", target)
	// Capture what the page pulls in, so an archived page still looks like the
	// page. Outlinks are deliberately off: one bookmark must not turn into a
	// crawl of everything it links to, against the same daily budget.
	form.Set("capture_all", "1")
	form.Set("skip_first_archive", "1")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, spnSaveAPI, strings.NewReader(form.Encode()))
	if err != nil {
		return SPNResult{}, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Authorization", "LOW "+accessKey+":"+secret)
	req.Header.Set("User-Agent", updateCheckUserAgent)

	client := h.outboundHTTPClient(spnRequestTimeout, 3)
	resp, err := client.Do(req)
	if err != nil {
		return SPNResult{}, err
	}
	defer resp.Body.Close()

	body, readErr := io.ReadAll(io.LimitReader(resp.Body, spnMaxBody))
	if readErr != nil {
		return SPNResult{}, readErr
	}

	switch {
	case resp.StatusCode == http.StatusUnauthorized, resp.StatusCode == http.StatusForbidden:
		return SPNResult{}, spnError(body, "archive.org rejected those keys")
	case resp.StatusCode == http.StatusTooManyRequests:
		return SPNResult{}, ErrSPNRateLimited
	case resp.StatusCode >= 400:
		return SPNResult{}, spnError(body, fmt.Sprintf("archive.org answered %d", resp.StatusCode))
	}

	var parsed spnSubmitResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return SPNResult{}, fmt.Errorf("archive.org sent something that is not a job: %w", err)
	}
	if strings.TrimSpace(parsed.JobID) == "" {
		/*
		 * A 200 with no job id is how this API reports refusals -- an excluded
		 * domain, a spent budget stated in prose. The message is the answer.
		 *
		 * A spent budget arrives this way too, which is why the 429 branch
		 * above never fires: measured live on 25 August 2026, a sixth capture
		 * of the same page in one day answered HTTP 200 with
		 * {"status":"error","status_ext":"error:too-many-daily-captures", ...}.
		 * Without reading status_ext, a caller cannot tell "wait until
		 * tomorrow" from "this address will never work", and a queue would
		 * keep retrying an address the archive has already refused for the day.
		 */
		if strings.Contains(parsed.StatusExt, "too-many") || strings.Contains(parsed.StatusExt, "daily") {
			if msg := strings.TrimSpace(parsed.Message); msg != "" {
				return SPNResult{}, fmt.Errorf("%w: %s", ErrSPNRateLimited, trimToLength(msg, 300))
			}
			return SPNResult{}, ErrSPNRateLimited
		}
		if msg := strings.TrimSpace(parsed.Message); msg != "" {
			return SPNResult{}, errors.New(trimToLength(msg, 300))
		}
		return SPNResult{}, errors.New("archive.org returned no job id")
	}

	queued = true
	return SPNResult{JobID: parsed.JobID, URL: target, Queued: true}, nil
}

// SPNStatus is where a submitted capture got to.
type SPNStatus struct {
	JobID     string `json:"jobId"`
	Status    string `json:"status"`
	Timestamp string `json:"timestamp,omitempty"`
	// SnapshotURL is filled once the capture exists, so the caller has
	// something to link to without going back to the index.
	SnapshotURL string `json:"snapshotUrl,omitempty"`
	Message     string `json:"message,omitempty"`
}

type spnStatusResponse struct {
	Status      string `json:"status"`
	JobID       string `json:"job_id"`
	Timestamp   string `json:"timestamp"`
	OriginalURL string `json:"original_url"`
	Message     string `json:"message"`
}

// ArchiveCaptureStatus turns a job id into an answer.
func (h *Handlers) ArchiveCaptureStatus(ctx context.Context, jobID string) (SPNStatus, error) {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return SPNStatus{}, errors.New("job id is required")
	}

	settings := h.store.GetSettings()
	accessKey, secret := archiveKeys(settings)
	if accessKey == "" || secret == "" {
		return SPNStatus{}, errSPNNoCredentials
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, spnStatusAPI+"/"+neturl.PathEscape(jobID), nil)
	if err != nil {
		return SPNStatus{}, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "LOW "+accessKey+":"+secret)
	req.Header.Set("User-Agent", updateCheckUserAgent)

	client := h.outboundHTTPClient(spnRequestTimeout, 3)
	resp, err := client.Do(req)
	if err != nil {
		return SPNStatus{}, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, spnMaxBody))
	if err != nil {
		return SPNStatus{}, err
	}
	if resp.StatusCode != http.StatusOK {
		/*
		 * Read before judging the code, because the body is where the reason
		 * is. Measured against the real service: asking for a job's status
		 * with keys it does not accept answers 401 and
		 * {"message":"You need to be logged in to use Save Page Now."} --
		 * this endpoint checks authorisation before it looks at the job id,
		 * so keys that expired between submitting and asking land here rather
		 * than on the submit path.
		 */
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			return SPNStatus{}, spnError(body, "archive.org rejected those keys")
		}
		if resp.StatusCode == http.StatusTooManyRequests {
			return SPNStatus{}, ErrSPNRateLimited
		}
		return SPNStatus{}, spnError(body, fmt.Sprintf("archive.org answered %d", resp.StatusCode))
	}

	var parsed spnStatusResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return SPNStatus{}, fmt.Errorf("archive.org sent something that is not a status: %w", err)
	}

	status := SPNStatus{
		JobID:     jobID,
		Status:    strings.TrimSpace(parsed.Status),
		Timestamp: strings.TrimSpace(parsed.Timestamp),
		Message:   strings.TrimSpace(parsed.Message),
	}
	// Only a finished capture has somewhere to point.
	if status.Status == "success" && status.Timestamp != "" && strings.TrimSpace(parsed.OriginalURL) != "" {
		status.SnapshotURL = "https://web.archive.org/web/" + status.Timestamp + "/" + strings.TrimSpace(parsed.OriginalURL)
	}
	return status, nil
}

// SaveArchiveCapture answers POST /api/health/archive-save.
func (h *Handlers) SaveArchiveCapture(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	if !h.requireSSRFAPIRateLimit(w, r) {
		return
	}

	target := strings.TrimSpace(r.URL.Query().Get("url"))
	result, err := h.SubmitArchiveCapture(r.Context(), target)
	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		// Every one of these is something the reader can act on -- add keys,
		// wait for the budget, fix the address -- so the message goes back
		// rather than a bare status.
		status := http.StatusBadGateway
		switch {
		case errors.Is(err, errSPNNoCredentials):
			status = http.StatusPreconditionFailed
		case errors.Is(err, ErrSPNRateLimited):
			status = http.StatusTooManyRequests
		}
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// ArchiveCaptureStatusHandler answers GET /api/health/archive-save-status.
func (h *Handlers) ArchiveCaptureStatusHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}

	status, err := h.ArchiveCaptureStatus(r.Context(), r.URL.Query().Get("jobId"))
	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		w.WriteHeader(http.StatusBadGateway)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}
	_ = json.NewEncoder(w).Encode(status)
}

/*
archiveNewBookmark asks for a capture in the background, if that is switched on.

Deliberately fire-and-forget, on its own context: saving a bookmark is a local
write and must not wait on archive.org, nor fail because archive.org did. A
capture that does not happen costs nothing today; a save that hangs for twenty
seconds is the feature nobody leaves on.
*/
func (h *Handlers) archiveNewBookmark(target string) {
	settings := h.store.GetSettings()
	if !settings.ArchiveSaveEnabled {
		return
	}
	if accessKey, secret := archiveKeys(settings); accessKey == "" || secret == "" {
		return
	}
	goBackground("archive capture", func() {
		ctx, cancel := context.WithTimeout(context.Background(), spnRequestTimeout+5*time.Second)
		defer cancel()
		// A page on the home network is not the archive's to fetch, and its
		// address is nobody else's to know.
		if host := hostOfURL(target); host == "" {
			return
		} else if private, _ := tagLookupPrivate(ctx, strings.ToLower(host)); private {
			return
		}
		result, err := h.SubmitArchiveCapture(ctx, target)
		if err != nil {
			if !errors.Is(err, errSPNNoCredentials) {
				logArchiveCaptureFailure(target, err)
			}
			return
		}
		// The receipt, kept on the bookmark. Without it the status route has
		// nothing to look up, and a capture that was queued is indistinguishable
		// from one the archive quietly refused.
		if result.Queued && result.JobID != "" {
			h.recordArchiveJob(target, result.JobID)
		}
	})
}

// logArchiveCaptureFailure records a capture that did not happen. One line, at
// the level the rest of the outbound work uses: the reader did not ask for this
// request and should not be interrupted by it failing.
func logArchiveCaptureFailure(target string, err error) {
	logWarn(logComponentArchive, "%s was not queued for saving: %v", target, err)
}

/*
ArchiveKeysStatus is what the config panel is told: whether keys are stored,
never what they are.

A route of its own rather than reading them off /api/settings, which hands back
every credential it holds -- the Pushover token has travelled in that payload
since monitoring shipped. That is existing behaviour and not this feature's to
change, but there is no reason for a second pair of keys to inherit it.
*/
type ArchiveKeysStatus struct {
	Enabled   bool   `json:"enabled"`
	HasKeys   bool   `json:"hasKeys"`
	LastJob   string `json:"lastJob,omitempty"`
	LastError string `json:"lastError,omitempty"`
}

// ArchiveSettingsHandler answers GET and PUT on /api/health/archive-settings.
func (h *Handlers) ArchiveSettingsHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}

	if r.Method == http.MethodGet {
		settings := h.store.GetSettings()
		accessKey, secret := archiveKeys(settings)
		writeJSON(w, ArchiveKeysStatus{
			Enabled: settings.ArchiveSaveEnabled,
			HasKeys: accessKey != "" && secret != "",
		})
		return
	}

	var body struct {
		Enabled   *bool   `json:"enabled"`
		AccessKey *string `json:"accessKey"`
		Secret    *string `json:"secret"`
		// Forget clears both keys and switches archiving off, which cannot
		// happen by submitting an empty field.
		Forget bool `json:"forget"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	h.settingsMu.Lock()
	defer h.settingsMu.Unlock()
	settings := h.store.GetSettings()
	if body.Forget {
		settings.ArchiveSaveAccessKey = ""
		settings.ArchiveSaveSecret = ""
		settings.ArchiveSaveEnabled = false
	} else {
		// An empty field means "keep what is stored". The panel never receives
		// the keys, so it submits blanks for anything the reader did not
		// retype -- and that must not erase them.
		if body.AccessKey != nil && strings.TrimSpace(*body.AccessKey) != "" {
			settings.ArchiveSaveAccessKey = strings.TrimSpace(*body.AccessKey)
		}
		if body.Secret != nil && strings.TrimSpace(*body.Secret) != "" {
			settings.ArchiveSaveSecret = strings.TrimSpace(*body.Secret)
		}
		if body.Enabled != nil {
			settings.ArchiveSaveEnabled = *body.Enabled
		}
	}

	if err := h.store.SaveSettings(settings); err != nil {
		http.Error(w, "Could not save", http.StatusInternalServerError)
		return
	}
	accessKey, secret := archiveKeys(settings)
	writeJSON(w, ArchiveKeysStatus{
		Enabled: settings.ArchiveSaveEnabled,
		HasKeys: accessKey != "" && secret != "",
	})
}

/*
recordArchiveJob writes the receipt onto every bookmark with this address.

Across pages, because the same URL can be bookmarked on more than one and the
capture was asked for once on behalf of all of them.
*/
func (h *Handlers) recordArchiveJob(target, jobID string) {
	key := canonicalBookmarkURLKey(target)
	if key == "" || jobID == "" {
		return
	}
	now := time.Now().UnixMilli()
	for _, page := range h.store.GetPages() {
		// The copy decides whether this page is worth a write; the stamping
		// itself happens inside the store lock, where nothing can be saved
		// between the read and the write. See recordArchiveHistory for why the
		// two halves are split this way.
		if !pageHoldsBookmarkKey(h.store.GetBookmarksByPage(page.ID), key) {
			continue
		}
		_ = h.store.MutateBookmarksOnPage(page.ID, func(current []Bookmark) ([]Bookmark, error) {
			for i := range current {
				if canonicalBookmarkURLKey(current[i].URL) != key {
					continue
				}
				current[i].ArchiveJobID = jobID
				current[i].ArchiveJobAt = now
			}
			return current, nil
		})
	}
}

/*
spnError prefers the archive's own words to a status code.

Every refusal measured against the real service answers application/json with a
"message" saying what is wrong -- "You need to be logged in to use Save Page
Now." for keys it does not accept, and prose for a domain it will not take or a
budget already spent. Reporting "archive.org answered 401" throws that away and
leaves someone with a number to search for; the message is the one thing on
screen that tells them what to do next.

Falls back to the caller's wording when the body is not JSON, is empty, or
carries no message -- an outage returning an HTML error page must not surface as
a wall of markup.
*/
func spnError(body []byte, fallback string) error {
	var parsed struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(body, &parsed); err == nil {
		if msg := strings.TrimSpace(parsed.Message); msg != "" {
			return errors.New(trimToLength(msg, 300))
		}
	}
	return errors.New(fallback)
}

/*
spnForgetAsk undoes the record a failed attempt left behind.

spnShouldAsk notes the address before the request is made, which is right for a
capture that reaches the archive: the window exists so fifty bookmarks on one
host do not become fifty submissions. It is wrong for one that never got there.
Someone whose keys are rejected fixes them, presses the button again, and is
told "asked recently" -- the correction cannot be tested for an hour, and
nothing on screen explains why the second press did nothing.

Only failures call this. A queued capture keeps its record.
*/
func spnForgetAsk(key string) {
	if key == "" {
		return
	}
	spnRecentlyAsked.Lock()
	defer spnRecentlyAsked.Unlock()
	delete(spnRecentlyAsked.at, key)
}
