package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	// defaultMonitorNotifyRetries is how many consecutive failed checks must pile
	// up before an alert goes out. This is Uptime Kuma's "Retries": it turns a
	// single blip into silence and a real outage into one message.
	defaultMonitorNotifyRetries = 3
	minMonitorNotifyRetries     = 1
	maxMonitorNotifyRetries     = 10
	monitorNotifyTimeout        = 8 * time.Second
)

func clampMonitorNotifyRetries(retries int) int {
	if retries <= 0 {
		return defaultMonitorNotifyRetries
	}
	if retries < minMonitorNotifyRetries {
		return minMonitorNotifyRetries
	}
	if retries > maxMonitorNotifyRetries {
		return maxMonitorNotifyRetries
	}
	return retries
}

// monitorTransition is one monitor's result for the current run.
type monitorTransition struct {
	key    string
	name   string
	url    string
	up     bool
	reason string
	at     int64
	// muted suppresses this bookmark's alerts without suppressing its check:
	// the sample is still recorded and the row still reads as down, only the
	// outbound message is held back.
	muted bool
	// check and checkID are set by a network check: its label and its ID. The
	// ID keeps its alerts apart from the bookmark's HTTP alerts.
	check, checkID string
}

// monitorNotification is a transition that cleared the alerting rules and should
// actually be sent.
type monitorNotification struct {
	Event  string `json:"event"` // "down" | "up" | "cert-expiring" | "domain-expiring"
	Name   string `json:"name"`
	URL    string `json:"url"`
	Status string `json:"status"` // "offline" | "online" | "warning"
	Error  string `json:"error,omitempty"`
	At     int64  `json:"at"`
	// Failures is how many consecutive failed checks preceded a "down" event,
	// including the current one.
	Failures int `json:"failures,omitempty"`
	// Check and CheckID are set when a network check raised this notification
	// ("TCP 443", and the check's ID); empty for the bookmark's own monitor.
	Check   string `json:"check,omitempty"`
	CheckID string `json:"checkId,omitempty"`
	// DaysLeft is set on "cert-expiring" only: whole days until the certificate
	// for this host stops being valid.
	DaysLeft int `json:"daysLeft,omitempty"`
	// DownSince, DurationMs and DownChecks are set on "up" only: when the outage
	// began, how long it lasted, and how many failed checks it took.
	//
	// A recovery message used to carry the name, the URL and the time and
	// nothing else, so "X is back online" left the reader with the one question
	// a recovery raises — was it five minutes or five hours. The history needed
	// for it is already read on this pass to count trailing failures.
	DownSince  int64 `json:"downSince,omitempty"`
	DurationMs int64 `json:"durationMs,omitempty"`
	DownChecks int   `json:"downChecks,omitempty"`
	// Dependents is set on "down" only: how many monitored bookmarks depend on
	// this one and stay quiet while it is down (health_depends.go).
	Dependents int `json:"dependents,omitempty"`
	// Title and Source are set by notices that are not about a monitor (a
	// container, docker_notify.go): the title is the sentence as written, and
	// Source says where it came from for a receiver reading the raw JSON.
	Title  string `json:"title,omitempty"`
	Source string `json:"source,omitempty"`
	// Kind names a separate problem on the same container ("usage" for the CPU
	// and memory alerts), so its "up" does not close another kind's "down".
	Kind string `json:"kind,omitempty"`
	// Host is the Glances host a notice is about (its id).
	Host string `json:"host,omitempty"`
	// group is set on the one notice a burst was collapsed into: its URL is
	// only the first bookmark's.
	group bool
}

// certExpiryNotifications turns crossed thresholds into notifications, reusing
// the monitor's sinks rather than adding a parallel delivery path — a webhook
// already configured for outages is the same place someone wants to hear that a
// certificate is about to take those sites down.
func certExpiryNotifications(certs []HostCertificate, now time.Time) []monitorNotification {
	out := make([]monitorNotification, 0, len(certs))
	for _, cert := range certs {
		days := certDaysLeft(cert.ExpiresAt, now)
		reason := fmt.Sprintf("TLS certificate expires in %d days", days)
		if days < 0 {
			reason = "TLS certificate has expired"
		} else if days == 0 {
			reason = "TLS certificate expires today"
		}
		out = append(out, monitorNotification{
			Event:    "cert-expiring",
			Name:     cert.Host,
			URL:      "https://" + cert.Host,
			Status:   "warning",
			Error:    reason,
			At:       now.UnixMilli(),
			DaysLeft: days,
		})
	}
	return out
}

// trailingFailures counts consecutive failed samples at the end of the history.
func trailingFailures(samples []HealthSample) int {
	count := 0
	for i := len(samples) - 1; i >= 0; i-- {
		if samples[i].Up {
			break
		}
		count++
	}
	return count
}

// currentOutageAlerted reports whether the outage still in progress at the end of
// the history has already produced a "down" alert.
func currentOutageAlerted(samples []HealthSample) bool {
	for i := len(samples) - 1; i >= 0; i-- {
		if samples[i].Up {
			return false
		}
		if samples[i].Alerted {
			return true
		}
	}
	return false
}

// lastSampleUp reports the most recent known state, and whether any state exists.
func lastSampleUp(samples []HealthSample) (up bool, ok bool) {
	if len(samples) == 0 {
		return false, false
	}
	return samples[len(samples)-1].Up, true
}

// pendingMonitorNotifications decides which transitions deserve a message.
//
// Must be called *before* this round's samples are appended: the stored history
// is the "previous" state that the current result is compared against, which is
// also what makes the retry counting survive a restart without extra bookkeeping.
//
// Rules:
//   - down: fires on the check where consecutive failures reach the threshold,
//     and only on that check, so a long outage alerts once rather than every tick.
//   - up: fires only when the previous state was down *and* an alert had already
//     been sent, so a blip that never alerted does not produce a lone recovery.
func (h *Handlers) pendingMonitorNotifications(transitions []monitorTransition) []monitorNotification {
	pending, _ := h.pendingMonitorNotificationsAlerted(transitions)
	return pending
}

/*
pendingMonitorNotificationsAlerted is pendingMonitorNotifications plus the keys
whose outage alerted on this pass.

The newest stored sample is stamped as the alerting one, but with "alert after 1
failure" that sample is the last "up" one, so nothing was stamped and the next
round alerted again. The caller marks this round's own sample for those keys.
*/
func (h *Handlers) pendingMonitorNotificationsAlerted(transitions []monitorTransition) ([]monitorNotification, map[string]bool) {
	if len(transitions) == 0 {
		return nil, nil
	}
	settings := h.store.GetSettings()
	// Gate on the sinks dispatchMonitorNotifications actually uses, not on the
	// webhook URL. Pushover is configured with a token and user key against a
	// fixed endpoint and never sets MonitorNotifyURL, and browser push is an
	// independent sink -- so the old check silently produced no notifications at
	// all for either, while "send test alert" (which bypasses this) still worked
	// and made the setup look correct.
	_, webhookConfigured := monitorNotifyTarget(settings)
	pushConfigured := settings.PushNotifyEnabled && settings.PushNotifyMonitor
	// Config → Webhooks endpoints count too: dispatch emits health.down and
	// health.up only from this list, so an install with webhooks and nothing
	// else never got either event.
	if !webhookConfigured && !pushConfigured && !webhooksConfigured() {
		return nil, nil
	}
	threshold := clampMonitorNotifyRetries(settings.MonitorNotifyRetries)

	history := h.readAllHealthHistory()
	var pending []monitorNotification
	// Keys whose current outage alerted on this pass; the flag is persisted below
	// so later passes can see it.
	alerted := map[string]bool{}

	deps := healthDependenciesOf(h.store.GetAllBookmarks(), time.Now())
	// Whether a bookmark is failing: by this round's own check, else the last
	// one stored.
	downNow := map[string]bool{}
	for _, t := range transitions {
		downNow[t.key] = !t.up
	}
	failing := func(key string) bool {
		if down, ok := downNow[key]; ok {
			return down
		}
		up, known := lastSampleUp(withoutMaintenanceSamples(history[key]))
		return known && !up
	}

	for _, t := range transitions {
		// A muted bookmark is checked and recorded like any other; only the
		// message is withheld. Skipped before the alert bookkeeping below rather
		// than filtered out of the result, so a muted outage never stamps its
		// sample as alerted — otherwise un-muting mid-outage would find the
		// outage already "handled" and stay silent until the next one.
		if t.muted {
			continue
		}

		// Without the samples taken inside a maintenance window. Uptime and
		// incidents already leave them out; counted here, the failures of a
		// nightly window made the first good check after it send "back online"
		// with no "down" before it, every night.
		prior := withoutMaintenanceSamples(history[t.key])
		// A long retest announces its samples at the end; an "up" taken before
		// the latest stored sample is old news, and would say "back online"
		// during an outage that started after it.
		if n := len(prior); t.up && n > 0 && t.at <= prior[n-1].T {
			continue
		}
		// The same for a failure: a good check made since says it is back.
		if n := len(prior); !t.up && n > 0 && prior[n-1].Up && newerCheckStored(prior[n-1].T, t.at) {
			continue
		}
		priorFailures := trailingFailures(prior)
		prevUp, hadState := lastSampleUp(prior)

		if !t.up {
			failures := priorFailures + 1
			// Fire once the outage has reached the threshold and has not alerted yet.
			// The count is compared with ">=" rather than "==" because this is not the
			// only writer of samples: a manual re-check or a bulk retest during an
			// outage also appends failures, which under an equality test would step the
			// counter straight over the threshold and silence the outage for good.
			// "Have we alerted?" is therefore read from the recorded flag instead of
			// being inferred from the count.
			if failures >= threshold && !currentOutageAlerted(prior) {
				// What it runs on is down: that one speaks for both. By URL, so a
				// network check of the bookmark waits as well.
				if parent := deps.parent[canonicalBookmarkURLKey(t.url)]; parent != "" {
					if failing(parent) || failuresSinceParentReturned(prior, history[parent])+1 < threshold {
						continue
					}
				}
				pending = append(pending, monitorNotification{
					Event:    "down",
					Name:     t.name,
					URL:      t.url,
					Status:   "offline",
					Error:    t.reason,
					At:       t.at,
					Failures: failures,
					Check:    t.check,
					CheckID:  t.checkID,
					// Its network checks do not speak for the services on it.
					Dependents: dependentsOf(deps, t),
				})
				alerted[t.key] = true
			}
			continue
		}

		// Recovery: only meaningful if the outage actually alerted, so a blip never
		// produces a lone "back online". Not "enough failures were recorded":
		// a manual re-check or retest records failures without alerting, and
		// the outage nobody was told about then ended in a "back online".
		if hadState && !prevUp && currentOutageAlerted(prior) {
			// How long it was down, from the same history the failure count above
			// was read from: the first sample of the trailing failure run is where
			// the outage began.
			downSince := int64(0)
			if priorFailures > 0 && priorFailures <= len(prior) {
				downSince = prior[len(prior)-priorFailures].T
			}
			duration := int64(0)
			if downSince > 0 && t.at > downSince {
				duration = t.at - downSince
			}
			pending = append(pending, monitorNotification{
				Event:      "up",
				Name:       t.name,
				URL:        t.url,
				Status:     "online",
				At:         t.at,
				DownSince:  downSince,
				DurationMs: duration,
				DownChecks: priorFailures,
				Check:      t.check,
				CheckID:    t.checkID,
			})
		}
	}

	h.markOutagesAlerted(alerted)
	return pending, alerted
}

// announceRecoveries sends "back online" for monitors whose recovery a
// re-check or a retest saw first. Called before those samples are stored:
// once the up sample was in the history, the next monitor round compared up
// with up and the recovery was never sent.
func (h *Handlers) announceRecoveries(updates map[string][]HealthSample) {
	if len(updates) == 0 {
		return
	}
	var transitions []monitorTransition
	seen := map[string]int{}
	for _, page := range h.store.GetPages() {
		for _, bm := range h.store.GetBookmarksByPage(page.ID) {
			key := canonicalBookmarkURLKey(bm.URL)
			samples := updates[key]
			if !bm.Monitor || len(samples) == 0 {
				continue
			}
			if at, ok := seen[key]; ok {
				// Muting any copy mutes the URL, as it does in the monitor round.
				if at >= 0 && bm.NotifyMuted {
					transitions[at].muted = true
				}
				continue
			}
			seen[key] = -1
			last := samples[len(samples)-1]
			if !last.Up || last.Maint {
				continue
			}
			seen[key] = len(transitions)
			transitions = append(transitions, monitorTransition{key: key, name: bm.Name, url: bm.URL,
				up: true, at: last.T, muted: bm.NotifyMuted})
		}
	}
	if pending, _ := h.pendingMonitorNotificationsAlerted(transitions); len(pending) > 0 {
		go h.dispatchMonitorNotifications(context.Background(), pending)
	}
}

// withoutMaintenanceSamples is samples minus the ones recorded in a window.
func withoutMaintenanceSamples(samples []HealthSample) []HealthSample {
	for _, s := range samples {
		if s.Maint {
			out := make([]HealthSample, 0, len(samples))
			for _, s := range samples {
				if !s.Maint {
					out = append(out, s)
				}
			}
			return out
		}
	}
	return samples
}

// markOutagesAlerted stamps the newest stored sample of each key as the one that
// raised the alert. Called right after the decision so that the "already
// alerted" state survives a restart and is not re-derived from a failure count
// that manual re-checks and bulk retests also contribute to.
func (h *Handlers) markOutagesAlerted(keys map[string]bool) {
	if len(keys) == 0 {
		return
	}

	h.healthHistoryMu.Lock()
	defer h.healthHistoryMu.Unlock()

	history, err := readHealthHistoryForWrite()
	if err != nil {
		logWarn(logComponentNotify, "the alert state could not be recorded (%v); the same alert may be sent again", err)
		return
	}
	changed := false
	for key := range keys {
		samples := history.Samples[key]
		if len(samples) == 0 {
			continue
		}
		// The alert was decided against the stored history, so the outage's newest
		// stored sample is the one to stamp. This round's own sample is appended
		// afterwards and inherits the state through currentOutageAlerted.
		if last := &samples[len(samples)-1]; !last.Up && !last.Alerted {
			last.Alerted = true
			changed = true
		}
	}
	if !changed {
		return
	}
	history.GeneratedAt = time.Now().UnixMilli()
	if err := writeHealthHistoryFile(history); err != nil {
		logWarn(logComponentNotify, "the alert state could not be recorded (%v); the same alert may be sent again", err)
	}
}

// monitorNotifyTarget resolves where a notification actually gets posted.
//
// Every preset except Pushover sends to the operator's own configured URL —
// that is what makes it a webhook. Pushover has no such URL: delivery is keyed
// on the app token and user key instead, so its target is always the fixed
// Pushover endpoint, and "is anything configured" means "are both of those
// set" rather than "is a URL set".
func monitorNotifyTarget(settings Settings) (target string, configured bool) {
	if settings.MonitorNotifyPreset == "pushover" {
		token := strings.TrimSpace(settings.MonitorNotifyPushoverToken)
		userKey := strings.TrimSpace(settings.MonitorNotifyPushoverUserKey)
		return pushoverEndpoint, token != "" && userKey != ""
	}
	target = strings.TrimSpace(settings.MonitorNotifyURL)
	return target, target != ""
}

// dispatchMonitorNotifications posts each notification to the configured webhook.
//
// Best-effort by design: a failing webhook must never break a monitor run, so
// every error is logged and skipped rather than returned.
func (h *Handlers) dispatchMonitorNotifications(ctx context.Context, notifications []monitorNotification) {
	if len(notifications) == 0 {
		return
	}

	// Outgoing webhooks get the events before the collapse below, and whether or
	// not a notify target is configured at all. The collapse exists so a chat
	// channel is not flooded and a rate limit not tripped; a receiver reading
	// JSON has neither problem, and would rather have the bookmark that failed
	// than a summary saying five of them did.
	for _, n := range notifications {
		switch n.Event {
		case "down":
			emitWebhookEvent(webhookEventHealthDown, monitorNotificationFields(n))
		case "up":
			emitWebhookEvent(webhookEventHealthUp, monitorNotificationFields(n))
		case "cert-expiring":
			emitWebhookEvent(webhookEventHealthCertExpiring, monitorNotificationFields(n))
		case "domain-expiring":
			emitWebhookEvent(webhookEventHealthDomainExpiring, monitorNotificationFields(n))
		}
	}

	// Opened and closed before the quiet hours look at them: an outage held for
	// the night is still an outage that is being counted for its reminders.
	h.trackOpenAlerts(noticeSourceMonitor, notifications)
	// What the quiet hours hold waits for their summary; the rest goes on.
	notifications = h.quietGate(noticeSourceMonitor, notifications, collapseMonitorNotifications)
	if len(notifications) == 0 {
		return
	}

	// One upstream failing takes every bookmark behind it down in the same
	// sweep. Collapsed here, at the single point both sinks pass through, so the
	// webhook and the browser both get the summary rather than one of them
	// getting the burst.
	notifications = collapseMonitorNotifications(notifications)

	// Browser push and the webhook are independent sinks for the same decision:
	// either can be configured without the other, so this runs before the webhook
	// target check rather than inside it.
	h.pushMonitorNotifications(ctx, notifications)
	h.postMonitorTarget(ctx, notifications)
}

// monitorNotifyOutboundLimiter is the alerts' own budget, like the webhooks':
// an alert is sent once, and an import fetching icons and previews used up the
// shared one at the moment something went down.
var monitorNotifyOutboundLimiter = newSlidingWindowLimiter(outboundRequestsPerMinute(), time.Minute)

// monitorNotifyHTTPClient delivers alerts. On a 301 Go turns the POST into a
// GET, which fetches the service's web page and answers 200 with nothing
// delivered, so that one is not followed. 302 and 303 are: a receiver may
// answer those after it has accepted the message.
func (h *Handlers) monitorNotifyHTTPClient() *http.Client {
	client := newOutboundHTTPClientLimited(h.allowLocalBookmarks(), monitorNotifyTimeout, 3, monitorNotifyOutboundLimiter)
	check := client.CheckRedirect
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) > 0 && req.Method != via[0].Method && req.Response != nil && req.Response.StatusCode == http.StatusMovedPermanently {
			return http.ErrUseLastResponse
		}
		return check(req, via)
	}
	return client
}

// postMonitorTarget sends notifications to the configured alert webhook, if
// there is one. Shared by monitors and containers, so both honour the same
// preset, the same address rules and the same timeout.
func (h *Handlers) postMonitorTarget(ctx context.Context, notifications []monitorNotification) int {
	settings := h.store.GetSettings()
	target, configured := monitorNotifyTarget(settings)
	if !configured {
		return 0
	}
	// The target is user input for every preset but Pushover (a fixed,
	// nextDash-chosen endpoint, not something the operator typed in), so it
	// goes through the same SSRF rules as a bookmark ping: local targets are
	// reachable only when the operator has already allowed local bookmarks.
	if settings.MonitorNotifyPreset != "pushover" {
		allowLocal := h.allowLocalBookmarks()
		if err := validateHTTPURL(target, allowLocal); err != nil {
			logWarn(logComponentNotify, "the webhook address was refused (%v); no alert was sent", err)
			return 0
		}
	}

	client := h.monitorNotifyHTTPClient()
	sent := 0
	for _, n := range notifications {
		if h.postMonitorNotification(ctx, client, target, settings, n) {
			sent++
		}
	}
	return sent
}

// buildMonitorNotificationRequest formats n for settings' preset and builds
// the request that would deliver it. Shared by the fire-and-forget dispatch
// path and the synchronous test-send path, so the two can never drift apart
// on headers or content type.
func buildMonitorNotificationRequest(ctx context.Context, target string, settings Settings, n monitorNotification) (*http.Request, error) {
	var payload notificationPayload
	var err error
	// ntfy only carries buttons in its JSON form, which is posted to the server
	// root with the topic in the body. When the configured address cannot be
	// split that way the plain-text form that has always been sent still goes
	// out, rather than nothing.
	if settings.MonitorNotifyPreset == "ntfy" {
		if root, topic := ntfyTopicFromURL(target); topic != "" {
			payload, err = formatNtfyJSONNotification(n, topic, settings.MonitorNotifyDashboardURL)
			if err == nil {
				target = root
			}
		}
	}
	// Apprise's tag is a setting of its own, read only for this preset.
	if settings.MonitorNotifyPreset == "apprise" {
		payload, err = formatAppriseNotification(n, settings.MonitorNotifyAppriseTag)
	}
	if payload.body == nil && err == nil {
		payload, err = formatMonitorNotification(
			settings.MonitorNotifyPreset, n,
			settings.MonitorNotifyTelegramChatID,
			settings.MonitorNotifyPushoverToken, settings.MonitorNotifyPushoverUserKey,
		)
	}
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(payload.body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", payload.contentType)
	req.Header.Set("User-Agent", "nextDash-Monitor/1.0")
	for k, v := range payload.headers {
		req.Header.Set(k, v)
	}
	// ntfy and the raw-JSON default render/accept these; the other presets
	// ignore unrecognised headers, so setting them unconditionally costs
	// nothing and keeps this one line simple rather than preset-gated.
	// The JSON form carries its own title field, and ntfy rejects a request that
	// sets both.
	if settings.MonitorNotifyPreset == "" ||
		(settings.MonitorNotifyPreset == "ntfy" && payload.contentType != "application/json") {
		req.Header.Set("Title", monitorNotificationTitle(n))
		req.Header.Set("X-Title", monitorNotificationTitle(n))
	}
	return req, nil
}

func (h *Handlers) postMonitorNotification(ctx context.Context, client *http.Client, target string, settings Settings, n monitorNotification) bool {
	req, err := buildMonitorNotificationRequest(ctx, target, settings, n)
	if err != nil {
		logError(logComponentNotify, "the alert could not be prepared and was not sent: %v", err)
		return false
	}
	// A container notice has a name and no URL.
	about := n.URL
	if about == "" {
		about = n.Name
	}
	resp, err := client.Do(req)
	if err != nil {
		// Without the address: Go's error quotes the whole URL, and a
		// Telegram bot token or Apprise key sits in its path. The log is the
		// file people attach to a bug report.
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		logWarn(logComponentNotify, "%s could not be reached at %s, so the alert did not arrive: %v", about, req.URL.Host, err)
		return false
	}
	defer drainAndCloseResponse(resp)
	if resp.StatusCode == http.StatusMovedPermanently {
		logWarn(logComponentNotify, "%s: the alert address redirects (301), so the alert did not arrive; enter the address it redirects to", about)
		return false
	}
	if resp.StatusCode >= 400 {
		logWarn(logComponentNotify, "%s answered %d; the alert was not accepted", about, resp.StatusCode)
		return false
	}
	return true
}

// monitorDigestThreshold is how many notifications one round may carry before
// they are collapsed into a single summary.
//
// Set at four because the burst this guards against has a characteristic shape:
// one upstream failing — a host, a reverse proxy, the local network — takes
// every bookmark behind it down in the same sweep. Alerting per bookmark then
// posts a dozen near-identical messages within a second, which is precisely the
// pattern Slack and Telegram rate-limit, so the alerts that matter get dropped
// by the service rather than delivered.
//
// Below the threshold the individual messages are strictly better: they name
// the bookmark and its error. The digest is the fallback for the case where
// per-bookmark detail is unreadable anyway.
const monitorDigestThreshold = 4

// collapseMonitorNotifications reduces a round's notifications to what should
// actually be posted.
//
// Under the threshold, or when the round is a mix of event kinds, the list is
// returned unchanged: a digest that says "3 events" while one was a recovery
// and one a certificate warning is less informative than the three messages it
// replaced. Only a run of same-event alerts — the burst shape — is collapsed.
//
// Pure so the threshold logic can be tested without a webhook.
func collapseMonitorNotifications(notifications []monitorNotification) []monitorNotification {
	// The threshold check below already implies a non-empty slice, but the
	// indexing that follows should not depend on a tuning constant staying
	// above zero to be memory-safe.
	if len(notifications) == 0 || len(notifications) < monitorDigestThreshold {
		return notifications
	}
	event := notifications[0].Event
	for _, n := range notifications[1:] {
		if n.Event != event {
			return notifications
		}
	}
	// Certificate warnings are already deduplicated per host and arrive on a
	// threshold crossing, not on a sweep, so a run of them is not the burst this
	// exists to flatten.
	if event == "cert-expiring" || event == "domain-expiring" {
		return notifications
	}

	names := make([]string, 0, len(notifications))
	for _, n := range notifications {
		name := strings.TrimSpace(n.Name)
		if name == "" {
			name = n.URL
		}
		names = append(names, name)
	}
	// The first few by name, then a count: enough to recognise which corner of
	// the collection went down without a message that scrolls. Clamped rather
	// than assumed to be in range, so lowering monitorDigestThreshold cannot
	// turn a tuning change into a slice-bounds panic.
	shown := 3
	if shown > len(names) {
		shown = len(names)
	}
	summary := strings.Join(names[:shown], ", ")
	if rest := len(names) - shown; rest > 0 {
		summary += fmt.Sprintf(" and %d more", rest)
	}

	digest := monitorNotification{
		Event:  event,
		Name:   fmt.Sprintf("%d bookmarks", len(notifications)),
		URL:    notifications[0].URL,
		Status: notifications[0].Status,
		Error:  summary,
		At:     notifications[0].At,
		group:  true,
	}
	// Failures is deliberately left zero: one bookmark's consecutive-failure
	// count presented as the group's would be a number nobody can act on.
	return []monitorNotification{digest}
}

// formatOutageDuration renders a downtime span the way a person says it: whole
// minutes under an hour, hours and minutes under a day, days and hours above.
// Empty for a zero or negative span, so a caller can leave the phrase out
// entirely rather than print "after 0m".
func formatOutageDuration(ms int64) string {
	if ms <= 0 {
		return ""
	}
	d := time.Duration(ms) * time.Millisecond
	switch {
	case d < time.Minute:
		return fmt.Sprintf("%ds", int(d.Seconds()))
	case d < time.Hour:
		return fmt.Sprintf("%dm", int(d.Minutes()))
	case d < 24*time.Hour:
		hours := int(d.Hours())
		minutes := int(d.Minutes()) - hours*60
		if minutes == 0 {
			return fmt.Sprintf("%dh", hours)
		}
		return fmt.Sprintf("%dh %dm", hours, minutes)
	default:
		days := int(d.Hours()) / 24
		hours := int(d.Hours()) % 24
		if hours == 0 {
			return fmt.Sprintf("%dd", days)
		}
		return fmt.Sprintf("%dd %dh", days, hours)
	}
}

// monitorNotificationName is the bookmark, with the network check a notice is
// about: "Plex is back online" for its TCP check read as the site itself, which
// may still be down.
func monitorNotificationName(n monitorNotification) string {
	if n.Check != "" && strings.Contains(n.Error, n.Check) {
		n.Check = "" // the text beside it says so
	}
	return monitorNotificationLabel(n)
}

// monitorNotificationLabel is the same for where no error text stands beside it.
func monitorNotificationLabel(n monitorNotification) string {
	name := strings.TrimSpace(n.Name)
	if name == "" {
		name = n.URL
	}
	if n.Check != "" {
		name += " (" + n.Check + ")"
	}
	return name
}

func monitorNotificationTitle(n monitorNotification) string {
	if n.Title != "" {
		return n.Title
	}
	name := monitorNotificationName(n)
	switch n.Event {
	case "up":
		// How long it was gone, because that is the first thing anyone asks of a
		// recovery message and the only thing it could not answer.
		if d := formatOutageDuration(n.DurationMs); d != "" {
			return name + " is back online after " + d
		}
		return name + " is back online"
	case "cert-expiring", "domain-expiring":
		// Not an outage: saying "offline" here would be actively wrong, since the
		// host is answering fine — only its certificate is running out.
		if n.Error != "" {
			return name + ": " + n.Error
		}
		return name + ": TLS certificate expiring soon"
	}
	text := name + " is offline"
	if n.Error != "" {
		text += " (" + n.Error + ")"
	}
	switch {
	case n.Dependents == 1:
		text += ", and 1 service depends on it"
	case n.Dependents > 1:
		text += fmt.Sprintf(", and %d services depend on it", n.Dependents)
	}
	return text
}

// TestMonitorNotification sends one synthetic "down" notification through the
// currently saved alert settings — the same formatter and the same target
// dispatchMonitorNotifications would use for a real outage.
//
// This exists because delivery failures are otherwise silent: a malformed
// Discord embed or a wrong Telegram chat ID only ever produces a server log
// line the operator never sees (postMonitorNotification only logs non-2xx
// responses). For a feature whose entire job is "tell me when something
// breaks," a webhook that itself fails quietly is the worst failure mode —
// this surfaces that at setup time instead of during a real outage.
func (h *Handlers) TestMonitorNotification(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	if !h.requireSSRFAPIRateLimit(w, r) {
		return
	}
	w.Header().Set("Content-Type", "application/json")

	settings := h.store.GetSettings()
	target, configured := monitorNotifyTarget(settings)
	if !configured {
		http.Error(w, "No alert service is configured yet", http.StatusBadRequest)
		return
	}
	if settings.MonitorNotifyPreset != "pushover" {
		allowLocal := h.allowLocalBookmarks()
		if err := validateHTTPURL(target, allowLocal); err != nil {
			http.Error(w, "Webhook URL rejected: "+err.Error(), http.StatusBadRequest)
			return
		}
	}

	n := monitorNotification{
		Event:  "down",
		Name:   "Test alert",
		URL:    "https://example.com",
		Status: "offline",
		Error:  "This is a test alert from nextDash",
		At:     time.Now().UnixMilli(),
	}

	client := h.monitorNotifyHTTPClient()
	code, err := h.sendTestMonitorNotification(r.Context(), client, target, settings, n)
	if err != nil {
		http.Error(w, "Failed to send test alert: "+err.Error(), http.StatusBadGateway)
		return
	}
	if code == http.StatusMovedPermanently {
		http.Error(w, "The address redirects (HTTP 301), so the alert did not arrive. Enter the address it redirects to, usually the one with https://", http.StatusBadGateway)
		return
	}
	if code >= 400 {
		http.Error(w, testAlertRejection(settings.MonitorNotifyPreset, code), http.StatusBadGateway)
		return
	}

	w.WriteHeader(http.StatusOK)
	fmt.Fprint(w, `{"status":"sent"}`)
}

/*
testAlertRejection says what a refusal means where the service's own codes say
more than a number. Apprise answers 424 when it took the message but could not
pass it on -- to at least one destination, or to none because the tag matched
nothing -- and 404 when the key has no configuration at all: two different
things to go and fix, in Apprise rather than here.
*/
func testAlertRejection(preset string, code int) string {
	if preset == "apprise" {
		switch code {
		case http.StatusFailedDependency:
			return "Apprise could not deliver to at least one destination, or no destination matched the tag (HTTP 424)"
		case http.StatusNotFound:
			return "Apprise has no configuration under that key (HTTP 404)"
		}
	}
	return fmt.Sprintf("The service rejected the test alert (HTTP %d)", code)
}

// sendTestMonitorNotification mirrors postMonitorNotification but returns the
// response status instead of only logging it, since a synchronous test needs
// to report success or failure back to the person who clicked the button.
func (h *Handlers) sendTestMonitorNotification(ctx context.Context, client *http.Client, target string, settings Settings, n monitorNotification) (int, error) {
	req, err := buildMonitorNotificationRequest(ctx, target, settings, n)
	if err != nil {
		return 0, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer drainAndCloseResponse(resp)
	return resp.StatusCode, nil
}
