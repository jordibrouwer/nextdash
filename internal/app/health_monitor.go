package app

import (
	"context"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// defaultMonitorIntervalMinutes is the cadence a bookmark gets when it is
	// marked as a monitor without choosing an interval.
	defaultMonitorIntervalMinutes = 15
	// minMonitorIntervalMinutes / maxMonitorIntervalMinutes bound the per-bookmark
	// cadence. The floor is deliberately far above Uptime Kuma's 60s: this is a
	// bookmark dashboard sharing one outbound budget with favicons and previews,
	// not a NOC. The ceiling keeps a monitor meaningfully different from the
	// existing hourly recheck tier.
	minMonitorIntervalMinutes = 5
	maxMonitorIntervalMinutes = 24 * 60
	// monitorTickInterval is how often the scheduler looks for due monitors. It
	// must divide the minimum interval closely enough that "every 5 minutes" is
	// honest without waking constantly.
	monitorTickInterval = 1 * time.Minute
	// monitorDueSlack lets a check run slightly before its interval has fully
	// elapsed. A sample is timestamped after its ping completes, so it always
	// lands a little past the tick that scheduled it. Without slack the next tick
	// falls just short of the interval, the check slips a whole tick, and the
	// drift compounds: a 5-minute monitor settles into checking every 6 minutes.
	monitorDueSlack = monitorTickInterval / 2
	// monitorMaxConcurrentPings bounds parallel outbound checks so a batch of slow
	// or unreachable hosts cannot saturate the shared outbound budget.
	monitorMaxConcurrentPings = 8
	// monitorConfirmDelay is how long a failed check waits before it is tried
	// once more, and monitorConfirmRetries how many times.
	//
	// A single dropped check used to write a permanent Up:false: it dented the
	// 24h/7d/30d uptime for as long as the sample lived, opened a one-check
	// incident, and coloured a heartbeat bucket. MonitorNotifyRetries only ever
	// held back the outgoing alert; the record was already written by then.
	//
	// One retry after five seconds is deliberately modest. It catches the hiccup
	// — a dropped packet, a container still coming up, a DNS blip — without
	// hiding a service that is genuinely down, which fails the retry too and is
	// recorded as it always was, five seconds later.
	monitorConfirmRetries = 1
)

// monitorRunTimeout is a ceiling for one full sweep; a variable only so tests
// need not wait it out.
var monitorRunTimeout = 10 * time.Minute

// monitorConfirmDelay is a variable only so tests need not wait it out.
var monitorConfirmDelay = 5 * time.Second

// clampMonitorIntervalMinutes normalizes a stored/incoming per-bookmark cadence,
// mirroring clampHealthAutoRecheckIntervalHours: zero means "use the default",
// anything outside the bounds is pulled back in range.
func clampMonitorIntervalMinutes(minutes int) int {
	if minutes <= 0 {
		return defaultMonitorIntervalMinutes
	}
	if minutes < minMonitorIntervalMinutes {
		return minMonitorIntervalMinutes
	}
	if minutes > maxMonitorIntervalMinutes {
		return maxMonitorIntervalMinutes
	}
	return minutes
}

// monitorIntervalMinutesFor is the configured cadence for a health report row.
//
// 0 for anything not monitored, so the field is omitted from the JSON rather
// than showing a meaningless default. For a monitored bookmark this is always
// clamped and present — unlike MonitorStats, which needs sample history that
// does not exist yet for a bookmark just switched on or just given a new
// interval, and must not be the only place this value lives.
func monitorIntervalMinutesFor(bm Bookmark) int {
	if !bm.Monitor {
		return 0
	}
	return clampMonitorIntervalMinutes(bm.MonitorIntervalMinutes)
}

// monitorTarget is one bookmark due for a check, resolved to its canonical key.
type monitorTarget struct {
	key      string
	url      string
	name     string
	pageID   int
	interval time.Duration
	// expect carries the bookmark's own definition of healthy — an expected
	// status code, an expected string in the page — resolved here so the check
	// goroutine does not have to reach back into the store.
	expect expectation
	// muted silences this bookmark's outbound alerts. Resolved with the rest of
	// the bookmark's settings so the notification pass never has to reach back
	// into the store for a bookmark that may since have moved.
	muted bool
	// silence is the bookmark's ignored "broken" and "content" conditions,
	// resolved here for the same reason muted is.
	silence alertSilence
	// rule is monitorRuleKey of the bookmark this target checks for.
	rule string
	// secondary marks a second check of an URL that is already checked this
	// round, for a copy of the bookmark with other rules (see dueMonitorTargets).
	// Its result only reaches the bookmarks with those rules: history, the scan
	// cache, alerts and certificates stay with the first, per URL, as before.
	secondary bool
}

/*
monitorRuleKey is what makes two monitored bookmarks on one URL check
differently: what they expect back and how they reach it.

The same URL can be saved on two pages. It used to be checked once, with the
first bookmark's rules, and the answer written onto both -- so a copy with no
rules could be shown broken for the other's missing text, and one with drift
watching on never got a baseline when the first had it off.
*/
func monitorRuleKey(b Bookmark) string {
	e := expectationFor(b)
	return fmt.Sprintf("%s\x00%t\x00%s\x00%t\x00%s\x00%s\x00%t",
		e.Text, e.TextAbsent, e.Status, e.WatchDrift, e.CheckURL, strings.TrimSpace(b.CredentialID), e.AllowInsecureTLS)
}

// StartHealthMonitorScheduler runs the uptime-monitor loop until stop is closed.
//
// This is a second, faster tier alongside StartHealthRecheckScheduler, which is
// left untouched: that one re-checks the whole checkStatus set every N hours to
// keep the quality report fresh, while this one polls a small opted-in set often
// enough to draw a heartbeat.
func (h *Handlers) StartHealthMonitorScheduler(stop <-chan struct{}) {
	// The demo's monitors are a seeded picture: a round would only append
	// "not available" samples to it.
	if demoMode() {
		return
	}
	goBackground("uptime monitor", func() {
		ticker := time.NewTicker(monitorTickInterval)
		defer ticker.Stop()

		h.runDueMonitors()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				h.runDueMonitors()
			}
		}
	})
}

// dueMonitorTargets collects monitored bookmarks whose last recorded sample is
// older than their interval. Bookmarks with no history yet are always due, so a
// freshly-marked monitor produces its first heartbeat on the next tick.
//
// liveHosts carries every hostname a currently monitored bookmark could account
// for — its own URL plus whatever CertHost its last check recorded, since a
// redirecting bookmark's certificate lives under the post-redirect host, not
// its own. Used to prune certificates for hosts nothing monitored points at
// any more, without dropping one still in use just because of a redirect.
func (h *Handlers) dueMonitorTargets(now time.Time) (targets []monitorTarget, known map[string]bool, liveHosts map[string]struct{}) {
	return h.dueMonitorTargetsWithHistory(now, h.readAllHealthHistory())
}

// dueMonitorTargetsAll is dueMonitorTargets plus the network checks that are
// due, reading the history once for both. known also holds a "net:<id>" key for
// every check, enabled or not, so the sweep keeps its history.
func (h *Handlers) dueMonitorTargetsAll(now time.Time) (targets []monitorTarget, netDue []netDue, known map[string]bool, liveHosts map[string]struct{}) {
	history := h.readAllHealthHistory()
	targets, known, liveHosts = h.dueMonitorTargetsWithHistory(now, history)
	netDue, netKnown := h.dueNetChecks(now, history, h.store.GetSettings())
	for _, key := range netKnown {
		known[key] = true
	}
	return targets, netDue, known, liveHosts
}

func (h *Handlers) dueMonitorTargetsWithHistory(now time.Time, history map[string][]HealthSample) (targets []monitorTarget, known map[string]bool, liveHosts map[string]struct{}) {
	softNotFound := softNotFoundEnabled(h.store.GetSettings())
	known = map[string]bool{}
	liveHosts = map[string]struct{}{}
	seen := map[string]bool{}
	primaryRule := map[string]string{}
	seenRule := map[string]bool{}
	dueKeys := map[string]bool{}
	dueIndex := map[string]int{}

	// One address on two pages is checked once for both, as often as the more
	// frequent of the two asks for: the first page's daily check was all the
	// other page's five minutes got.
	shortest := map[string]int{}
	for _, bm := range h.store.GetAllBookmarks() {
		if key := canonicalBookmarkURLKey(bm.URL); bm.Monitor && key != "" {
			minutes := clampMonitorIntervalMinutes(bm.MonitorIntervalMinutes)
			if have, ok := shortest[key]; !ok || minutes < have {
				shortest[key] = minutes
			}
		}
	}

	for _, page := range h.store.GetPages() {
		for _, bm := range h.store.GetBookmarksByPage(page.ID) {
			// Every checked bookmark keeps its host alive, not only the monitored
			// ones: certificates are now recorded from periodic checks and manual
			// retests too, and a host whose only checker is periodic would
			// otherwise have its certificate pruned a minute after it was stored.
			if bm.CheckStatus || bm.Monitor {
				if host := strings.ToLower(strings.TrimSpace(bm.CertHost)); host != "" {
					liveHosts[host] = struct{}{}
				}
				if parsed, err := url.Parse(strings.TrimSpace(bm.URL)); err == nil && parsed.Hostname() != "" {
					liveHosts[strings.ToLower(parsed.Hostname())] = struct{}{}
				}
			}
			// Every bookmark that still exists keeps its history, monitored or
			// not: turning monitoring off promises the history stays, and the
			// retention already ages out a URL nobody checks any more.
			key := canonicalBookmarkURLKey(bm.URL)
			if key != "" {
				known[key] = true
			}
			// A check keeps its history while it exists, enabled or not, on a
			// monitored bookmark or not (no scheduling here yet).
			for _, chk := range bm.Checks {
				if chk.ID != "" {
					known[netHistoryKey(chk.ID)] = true
				}
			}
			if !bm.Monitor || key == "" {
				continue
			}
			rule := monitorRuleKey(bm)
			// The same URL can be bookmarked on several pages; check it once --
			// once per set of rules, that is. A copy with rules of its own is
			// checked beside the first, in the same round, when the first is due.
			if seen[key] {
				// Muting any copy mutes the URL: alerts go per URL, and a mute
				// on the second page's copy did nothing while the first alerted.
				if bm.NotifyMuted && dueKeys[key] {
					targets[dueIndex[key]].muted = true
				}
				if dueKeys[key] {
					targets[dueIndex[key]].silence = targets[dueIndex[key]].silence.merge(alertSilenceFor(bm, now))
				}
				ruleKey := key + "\x00" + rule
				if rule != primaryRule[key] && dueKeys[key] && !seenRule[ruleKey] {
					seenRule[ruleKey] = true
					first := targets[dueIndex[key]]
					targets = append(targets, monitorTarget{
						key:       key,
						url:       bm.URL,
						name:      bm.Name,
						pageID:    page.ID,
						interval:  first.interval,
						expect:    expectationFor(bm).withSoftNotFound(softNotFound),
						muted:     true,
						rule:      rule,
						secondary: true,
					})
				}
				continue
			}
			seen[key] = true
			primaryRule[key] = rule

			minutes, ok := shortest[key]
			if !ok {
				minutes = clampMonitorIntervalMinutes(bm.MonitorIntervalMinutes)
			}
			interval := time.Duration(minutes) * time.Minute
			samples := history[key]
			if len(samples) > 0 {
				last := time.UnixMilli(samples[len(samples)-1].T)
				if now.Sub(last) < interval-monitorDueSlack {
					continue
				}
			}
			targets = append(targets, monitorTarget{
				key:      key,
				url:      bm.URL,
				name:     bm.Name,
				pageID:   page.ID,
				interval: interval,
				expect:   expectationFor(bm).withSoftNotFound(softNotFound),
				muted:    bm.NotifyMuted,
				silence:  alertSilenceFor(bm, now),
				rule:     rule,
			})
			dueKeys[key] = true
			dueIndex[key] = len(targets) - 1
		}
	}
	// Longest unchecked first. Checks on one host queue behind each other, and
	// past the round's deadline the rest are dropped unrecorded; in page order
	// the same tail was dropped every round, so a slow host's last services
	// never got a sample -- and never an alert. Stable, so a rule copy stays
	// right behind the check it belongs to.
	sort.SliceStable(targets, func(i, j int) bool {
		return lastSampleAt(history[targets[i].key]) < lastSampleAt(history[targets[j].key])
	})
	return targets, known, liveHosts
}

// knownHealthKeysAndHosts is every history key that has an owner right now --
// the canonical URL of every bookmark, monitored or not, and a "net:<id>" key
// for every network check, those in the trash included, so a restore finds its
// history again -- plus the hosts whose certificate is still wanted.
//
// complete is false when a page or the trash could not be read. Nothing may be
// cleared away on such an answer: a page that failed to read is not deleted.
func (h *Handlers) knownHealthKeysAndHosts() (known map[string]bool, liveHosts map[string]struct{}, complete bool) {
	known = map[string]bool{}
	liveHosts = map[string]struct{}{}
	keep := func(bm Bookmark) {
		if key := canonicalBookmarkURLKey(bm.URL); key != "" {
			known[key] = true
		}
		for _, chk := range bm.Checks {
			if chk.ID != "" {
				known[netHistoryKey(chk.ID)] = true
			}
		}
	}
	bookmarks, complete := h.store.getAllBookmarksChecked()
	for _, bm := range bookmarks {
		keep(bm)
		if bm.CheckStatus || bm.Monitor {
			if host := strings.ToLower(strings.TrimSpace(bm.CertHost)); host != "" {
				liveHosts[host] = struct{}{}
			}
			if parsed, err := url.Parse(strings.TrimSpace(bm.URL)); err == nil && parsed.Hostname() != "" {
				liveHosts[strings.ToLower(parsed.Hostname())] = struct{}{}
			}
		}
	}
	trashed, err := h.store.trashedBookmarks()
	if err != nil {
		return known, liveHosts, false
	}
	for _, bm := range trashed {
		keep(bm)
	}
	return known, liveHosts, complete
}

// lastSampleAt is when samples was last added to, 0 when never.
func lastSampleAt(samples []HealthSample) int64 {
	if len(samples) == 0 {
		return 0
	}
	return samples[len(samples)-1].T
}

// runDueMonitors pings every due monitor once and records the results.
//
// Both stores are written: the existing health cache so the current view and
// score stay correct, and the new history so uptime/heartbeat/incidents have
// something to derive from.
func (h *Handlers) runDueMonitors() {
	now := time.Now()
	graceStart := h.graceNow()
	targets, netDueList, _, liveHosts := h.dueMonitorTargetsAll(now)

	// Sweep even when nothing is due, so un-monitoring or deleting a bookmark
	// reclaims its history without needing a due check to trigger it.
	if len(targets) == 0 && len(netDueList) == 0 {
		known, hosts, complete := h.knownHealthKeysAndHosts()
		if !complete {
			known = nil // retention only
		}
		if err := h.sweepHealthHistory(known); err != nil {
			logWarn(logComponentHealth, "old history could not be cleared away (%v); it will be tried again next round", err)
		}
		if complete {
			h.pruneCertificates(hosts)
			h.pruneNetCertificates(known)
		}
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), monitorRunTimeout)
	defer cancel()

	type outcome struct {
		target monitorTarget
		result PingResult
		at     int64
	}

	var (
		wg       sync.WaitGroup
		mu       sync.Mutex
		outcomes = make([]outcome, 0, len(targets))
		// The network checks of this round. Same wait group, slots and host
		// gates as the HTTP checks, their own result list.
		netOutcomes = make([]netOutcome, 0, len(netDueList))
		// Checks the round's time ran out on.
		missed atomic.Int64
		sem    = make(chan struct{}, monitorMaxConcurrentPings)
		// One in-flight check per host. Twenty bookmarks on one domain used to
		// arrive as twenty simultaneous requests from the same address, which is
		// how a well-behaved dashboard looks like a small flood to the server it
		// is watching — and a rate limiter answering 429 would be recorded as
		// twenty outages we caused ourselves. The sweep's own cap still bounds
		// the total; this only keeps one host from being hit by all of it.
		hostSem   = map[string]chan struct{}{}
		hostSemMu sync.Mutex
	)

	hostGate := func(host string) chan struct{} {
		if host == "" {
			return nil
		}
		hostSemMu.Lock()
		defer hostSemMu.Unlock()
		gate, ok := hostSem[host]
		if !ok {
			gate = make(chan struct{}, 1)
			hostSem[host] = gate
		}
		return gate
	}

	for _, target := range targets {
		wg.Add(1)
		go func(t monitorTarget) {
			defer wg.Done()
			// The host first, then a slot: a check queued behind its own host
			// must not sit on one of the eight while it waits, or one busy host
			// (every service on one IP) starves the checks of every other.
			if gate := hostGate(monitorHostKey(t.url)); gate != nil {
				gate <- struct{}{}
				defer func() { <-gate }()
			}
			sem <- struct{}{}
			defer func() { <-sem }()

			result := h.pingURLExpecting(ctx, t.url, t.expect)
			// A failure is confirmed before it is believed. Same goroutine, so
			// the sweep's concurrency cap still holds and a flaky host costs one
			// extra check rather than a second full pass.
			for attempt := 0; attempt < monitorConfirmRetries && result.Status != "online"; attempt++ {
				select {
				case <-ctx.Done():
				case <-time.After(monitorConfirmDelay):
					result = h.pingURLExpecting(ctx, t.url, t.expect)
				}
			}
			// Past the round's deadline every check fails at once; that is the
			// deadline, not the bookmark, and is not recorded as an outage.
			if ctx.Err() != nil {
				missed.Add(1)
				return
			}
			mu.Lock()
			logDebug(logComponentHealth, "%s is %s (%dms)", t.url, result.Status, result.PingMs)
			outcomes = append(outcomes, outcome{target: t, result: result, at: time.Now().UnixMilli()})
			mu.Unlock()
		}(target)
	}
	for _, due := range netDueList {
		wg.Add(1)
		go func(d netDue) {
			defer wg.Done()
			// The same host gate as an HTTP check on that host: a TCP probe and
			// a page check of one machine never arrive together.
			if gate := hostGate(d.host); gate != nil {
				gate <- struct{}{}
				defer func() { <-gate }()
			}
			sem <- struct{}{}
			defer func() { <-sem }()

			res := h.runNetDue(ctx, d)
			if ctx.Err() != nil {
				missed.Add(1)
				return
			}
			mu.Lock()
			logDebug(logComponentHealth, "network check %s on %s is %v (%dms)", d.check.Type, d.host, res.OK, res.Ms)
			netOutcomes = append(netOutcomes, netOutcome{due: d, res: res})
			mu.Unlock()
		}(due)
	}
	wg.Wait()
	// They are first in line next round, but said: checks that never fit are
	// otherwise a monitor quietly running behind its own interval.
	if n := missed.Load(); n > 0 {
		total := h.monitorMissed.Add(n)
		logWarn(logComponentHealth, "%d of %d checks did not finish within the %s a round may take and are retried next round (%d since start); fewer monitored addresses on one host or a shorter check time-out helps",
			n, len(targets)+len(netDueList), monitorRunTimeout, total)
	}

	// A round in which nearly every host failed to resolve or answer says more
	// about this server's connection than about the hosts. Its failures are
	// not recorded -- no status, no failing sample, no alert, no incident --
	// and the targets, having no new sample, are due again on the next tick.
	// Answers in the same round are real and are kept.
	if len(outcomes) > 0 || len(netOutcomes) > 0 {
		sweep := make([]sweepHostResult, 0, len(outcomes)+len(netOutcomes))
		for _, out := range outcomes {
			if r, ok := sweepHostResultFor(out.target.url, out.result); ok {
				sweep = append(sweep, r)
			}
		}
		for _, out := range netOutcomes {
			if r, ok := netSweepHostResult(out); ok {
				sweep = append(sweep, r)
			}
		}
		if h.networkGuard(sweep, now, time.Now(), true) {
			kept := outcomes[:0]
			for _, out := range outcomes {
				if !holdableFailure(out.target.url, out.result.Status) {
					kept = append(kept, out)
				}
			}
			outcomes = kept
			keptNet := netOutcomes[:0]
			for _, out := range netOutcomes {
				if !netHoldableFailure(out) {
					keptNet = append(keptNet, out)
				}
			}
			netOutcomes = keptNet
		}
	}

	// The startup grace, for the failures the guard did not hold: a first
	// failure is held, the target having no new sample is due again next tick.
	// Decided once per URL, from the round's start, because rule copies of one
	// URL share a key: a copy that passed must not clear what a copy that
	// failed has just set.
	if len(outcomes) > 0 {
		failedByKey := map[string]bool{}
		for _, out := range outcomes {
			failedByKey[out.target.key] = failedByKey[out.target.key] || out.result.Status != "online"
		}
		held := make(map[string]bool, len(failedByKey))
		for key, failed := range failedByKey {
			held[key] = h.graceHold(key, failed, graceStart)
		}
		kept := outcomes[:0]
		for _, out := range outcomes {
			// All of a held URL's outcomes go, a passing copy's too: the secondary
			// copies are only checked when the primary is due, so a recorded
			// success would push the failing copy's retry out by a whole interval
			// and let its first failure expire before it is confirmed.
			if held[out.target.key] {
				continue
			}
			kept = append(kept, out)
		}
		outcomes = kept
	}

	// The same grace for the network checks, per check key.
	if len(netOutcomes) > 0 {
		kept := netOutcomes[:0]
		for _, out := range netOutcomes {
			if !h.graceHold(netHistoryKey(out.due.check.ID), !out.res.OK, graceStart) {
				kept = append(kept, out)
			}
		}
		netOutcomes = kept
	}

	// One decision for the whole round: a window that opens mid-sweep should not
	// split it into alerting and non-alerting halves.
	inMaintenance := maintenanceInEffect(h.store.GetSettings(), now)

	cacheUpdates := make(map[string]HealthScanCache, len(outcomes))
	historyUpdates := make(map[string][]HealthSample, len(outcomes))
	transitions := make([]monitorTransition, 0, len(outcomes))
	// The first check of each URL, whose rules the other copies are compared
	// with, and the results of the extra checks, keyed URL and rules.
	primaryRules := make(map[string]string, len(outcomes))
	secondary := make(map[string]monitorRuleResult)

	for _, out := range outcomes {
		up := out.result.Status == "online"
		errMsg := ""
		if !up {
			errMsg = out.result.ErrorDetail
			if errMsg == "" {
				errMsg = "Unreachable"
			}
		}
		if out.target.secondary {
			secondary[out.target.key+"\x00"+out.target.rule] = monitorRuleResult{
				update: HealthScanCache{URL: out.target.key, Status: out.result.Status, PingMs: out.result.PingMs, LastScanned: out.at, Error: errMsg},
				result: out.result,
			}
			continue
		}
		primaryRules[out.target.key] = out.target.rule

		cacheUpdates[out.target.key] = HealthScanCache{
			URL:         out.target.key,
			Status:      out.result.Status,
			PingMs:      out.result.PingMs,
			LastScanned: out.at,
			Error:       errMsg,
		}
		historyUpdates[out.target.key] = []HealthSample{{
			T:      out.at,
			Up:     up,
			PingMs: out.result.PingMs,
			Code:   out.result.HTTPStatus,
			Maint:  inMaintenance,
			Fail:   failureClass(out.result.ErrorDetail),
		}}
		transitions = append(transitions, monitorTransition{
			key:    out.target.key,
			name:   out.target.name,
			url:    out.target.url,
			up:     up,
			reason: errMsg,
			at:     out.at,
			muted:  out.target.muted || out.target.silence.holds(up, errMsg),
		})
	}

	// Network checks write their sample and transition only: no health cache,
	// certificate, drift or mirror pass.
	h.applyDNSDrift(netOutcomes)
	for _, out := range netOutcomes {
		key := netHistoryKey(out.due.check.ID)
		// A guard refusal, the demo and a switched-off or forbidden ping say
		// something about this install's settings, not about an outage: the
		// sample is kept (so the check is not re-run every tick, and the UI can
		// say why) but marked like a maintenance sample, so uptime skips it, and
		// it is never a transition, so nothing alerts.
		notMeasured := !out.res.OK && netClassNotAnOutage(out.res.Class)
		historyUpdates[key] = []HealthSample{out.res.sample(inMaintenance || notMeasured)}
		if notMeasured {
			continue
		}
		reason := out.res.Error
		if out.res.OK {
			reason = ""
		} else if reason == "" {
			reason = "Unreachable"
		}
		transitions = append(transitions, monitorTransition{
			key:     key,
			name:    out.due.bm.Name,
			url:     out.due.bm.URL,
			up:      out.res.OK,
			reason:  reason,
			at:      out.res.At,
			muted:   out.due.muted,
			check:   netCheckLabel(out.due.check, out.due.bm),
			checkID: out.due.check.ID,
		})
	}

	// Notifications read the pre-append history to count consecutive failures, so
	// evaluate before writing this round's samples.
	// Inside a window the checks still ran and the samples are still recorded;
	// only the alerting is held back. Suppressing the checks instead would hide a
	// real outage that happened to start during maintenance.
	var pending []monitorNotification
	if !inMaintenance {
		var alerted map[string]bool
		pending, alerted = h.pendingMonitorNotificationsAlerted(transitions)
		for key := range alerted {
			if samples := historyUpdates[key]; len(samples) > 0 {
				samples[len(samples)-1].Alerted = true
			}
		}
	}

	if err := h.appendHealthSamples(historyUpdates); err != nil {
		logWarn(logComponentHealth, "this round could not be added to the history (%v); the graph will show a gap", err)
	}
	// known is read again here, not reused from the round's start: a round can
	// run for minutes, and a monitor added and re-checked in that time would
	// otherwise have its first sample swept away as belonging to nothing.
	freshKnown, freshLiveHosts, complete := h.knownHealthKeysAndHosts()
	if !complete {
		freshKnown = nil // retention only
	}
	if err := h.sweepHealthHistory(freshKnown); err != nil {
		logWarn(logComponentHealth, "old history could not be cleared away (%v); it will be tried again next round", err)
	}
	if err := h.mergeHealthCacheUpdates(cacheUpdates); err != nil {
		logWarn(logComponentHealth, "the results could not be saved (%v); Health will check again rather than read them back", err)
	}
	certResults := make([]PingResult, 0, len(outcomes))
	for _, out := range outcomes {
		certResults = append(certResults, out.result)
	}
	// Expiry warnings ride the same sinks as outages: the webhook someone set up
	// for downtime is where they want to hear that a certificate is about to
	// cause some.
	pending = append(pending, certExpiryNotifications(h.recordMonitorCertificates(certResults), time.Now())...)
	// A TLS check's own warning, once per mark of its ladder.
	pending = append(pending, h.netCertNotifications(netOutcomes, time.Now())...)
	// Read again, as the sweep above: a check or bookmark added while the round
	// ran had its certificate recorded by a manual test meanwhile.
	if complete {
		h.pruneNetCertificates(freshKnown)
	}
	liveHosts = freshLiveHosts
	// This round's own CertHost observations belong in the live set too, so a
	// bookmark whose first-ever check just discovered a redirect does not have
	// its brand new certificate entry pruned again immediately below.
	for _, result := range certResults {
		if host := strings.ToLower(strings.TrimSpace(result.CertHost)); host != "" {
			liveHosts[host] = struct{}{}
		}
	}
	if complete {
		h.pruneCertificates(liveHosts)
	}
	driftResults := make(map[string]PingResult, len(outcomes))
	for _, out := range outcomes {
		if !out.target.secondary {
			driftResults[out.target.key] = out.result
		}
	}
	h.mirrorMonitorResultsToBookmarks(cacheUpdates, driftResults, primaryRules, secondary)
	h.invalidateHealthReportCache()

	// What the round did, in one line. Until this existed a sweep of a hundred
	// bookmarks passed without the log saying anything at all.
	failed := 0
	for _, out := range outcomes {
		if out.result.Status != "online" {
			failed++
		}
	}
	for _, out := range netOutcomes {
		if !out.res.OK {
			failed++
		}
	}
	logCheckRound(len(outcomes)+len(netOutcomes), failed, time.Since(now))

	// Delivery on a context of its own: a round that ran to its limit stamped
	// its outages alerted and then sent them on the expired one, so they were
	// lost and never sent again.
	dispatchCtx, cancelDispatch := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Minute)
	defer cancelDispatch()
	h.dispatchMonitorNotifications(dispatchCtx, pending)
}

// mirrorMonitorResultsToBookmarks copies each result onto the matching bookmarks
// so the row and the report score agree with the monitor, matching what
// runHealthRetest and CheckBookmarkHealthURL already do.
// monitorRuleResult is one extra check's answer, for the copies with its rules.
type monitorRuleResult struct {
	update HealthScanCache
	result PingResult
}

func (h *Handlers) mirrorMonitorResultsToBookmarks(updates map[string]HealthScanCache, drift map[string]PingResult, primaryRules map[string]string, secondary map[string]monitorRuleResult) {
	if len(updates) == 0 {
		return
	}
	// The result for this bookmark: its own rules' check when it had one, the
	// URL's first check when its rules are that one's. A copy whose own check
	// did not run this round is left as it was rather than given an answer to
	// a question it did not ask.
	resultFor := func(bm Bookmark) (HealthScanCache, PingResult, bool) {
		key := canonicalBookmarkURLKey(bm.URL)
		update, ok := updates[key]
		if !ok {
			return HealthScanCache{}, PingResult{}, false
		}
		first, known := primaryRules[key]
		if !known || !bm.Monitor {
			return update, drift[key], true
		}
		rule := monitorRuleKey(bm)
		if rule == first {
			return update, drift[key], true
		}
		if own, ok := secondary[key+"\x00"+rule]; ok {
			return own.update, own.result, true
		}
		return HealthScanCache{}, PingResult{}, false
	}
	for _, page := range h.store.GetPages() {
		relevant := false
		for _, bm := range h.store.GetBookmarksByPage(page.ID) {
			if _, ok := updates[canonicalBookmarkURLKey(bm.URL)]; ok {
				relevant = true
				break
			}
		}
		if !relevant {
			continue
		}
		err := h.store.MutateBookmarksOnPage(page.ID, func(current []Bookmark) ([]Bookmark, error) {
			for i := range current {
				update, result, ok := resultFor(current[i])
				if !ok {
					continue
				}
				// A re-check done while this round was running knows better.
				if newerCheckStored(current[i].LastChecked, update.LastScanned) {
					continue
				}
				setBookmarkCheckResult(&current[i], update.LastScanned, update.Error)
				if result.CertHost != "" {
					current[i].CertHost, current[i].CertPort = result.CertHost, result.CertPort
				}
				applyDriftResult(&current[i], result, update.LastScanned)
			}
			return current, nil
		})
		if err != nil {
			logError(logComponentStore, "page %d could not be saved: %v", page.ID, err)
		}
	}
}

// monitorHostKey is the host a check will hit, lowercased. Empty when the URL
// cannot be parsed, which means "no gate" rather than "one shared gate": an
// unparseable URL is going to fail immediately anyway, and queueing all of them
// behind each other would serialise the failures for no gain.
func monitorHostKey(raw string) string {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Hostname() == "" {
		return ""
	}
	return strings.ToLower(parsed.Hostname())
}
