package app

import (
	"context"
	"math"
	"sort"
	"strings"
	"time"
)

/*
Certificate expiry tracking.

A certificate that expires in six days is invisible to a reachability check: the
site is up until the moment it is not, and then everything on that host breaks at
once. The check already completes a TLS handshake, so the expiry is there for the
reading — this file is only about keeping it and deciding when it is worth
saying something.

Kept per host rather than per bookmark. A certificate belongs to a host, and ten
bookmarks on one domain share one: storing it per bookmark would warn ten times
about a single renewal.
*/

const (
	// Warn at a month, a fortnight, and three days. Three thresholds rather than
	// a countdown because the useful signals are "plan the renewal", "do it this
	// week", and "this breaks now" — a daily reminder for thirty days is noise
	// that teaches people to ignore the badge.
	certWarnDays     = 30
	certUrgentDays   = 7
	certCriticalDays = 3
	// A renewal reminder is worth little a year out and nothing an hour out, so
	// the setting is bounded either side of what it replaces.
	certWarnDaysMin = 3
	certWarnDaysMax = 120
	// certWarnExpiredOnly is the CertWarnDays value for "only once expired".
	// Short-lived certificates (Let's Encrypt's six-day profile) renew
	// themselves and sit permanently inside every normal warning window; this
	// keeps the expiry check but drops the lead-time warnings.
	certWarnExpiredOnly = -1
	// certWarnNever is a per-host CertWarnByHost value: no warning at all, not
	// even once expired, for a host whose certificate is none of the user's
	// business (a device's self-signed one, say). Never a global setting.
	certWarnNever = -2
	// certNeverMark is the one-mark ladder of that host: no day count reaches it.
	certNeverMark = math.MinInt32
)

// certNotifyThresholds are the day marks an alert fires on, largest first so the
// first threshold a certificate crosses is the one reported.
var certNotifyThresholds = []int{certWarnDays, certUrgentDays, certCriticalDays}

// certWarnDaysFor is the first threshold, from settings.
//
// One number rather than three: "warn me a fortnight out" is a thing people
// mean, "warn me at 14, 4 and 2" is not. The two tighter marks are derived from
// it in the same proportion the built-in marks have, so a shorter lead time
// still gets its "do it this week" and "this breaks now".
func certWarnDaysFor(s Settings) int {
	days := s.CertWarnDays
	if days == certWarnExpiredOnly {
		return certWarnExpiredOnly
	}
	if days <= 0 {
		return certWarnDays
	}
	if days < certWarnDaysMin {
		return certWarnDaysMin
	}
	if days > certWarnDaysMax {
		return certWarnDaysMax
	}
	return days
}

// certThresholdsFor is the notify ladder for these settings, largest first.
func certThresholdsFor(s Settings) []int {
	warn := certWarnDaysFor(s)
	if warn == certWarnExpiredOnly {
		// Below zero days left means expired; no earlier mark ever matches.
		return []int{-1, -1, -1}
	}
	if warn == certWarnDays {
		return certNotifyThresholds
	}
	urgent := warn * certUrgentDays / certWarnDays
	if urgent < 1 {
		urgent = 1
	}
	critical := warn * certCriticalDays / certWarnDays
	if critical < 1 {
		critical = 1
	}
	if urgent <= critical {
		urgent = critical + 1
	}
	if warn <= urgent {
		warn = urgent + 1
	}
	return []int{warn, urgent, critical}
}

// certHostKey is the key a host has in Settings.CertWarnByHost.
func certHostKey(host string) string {
	return strings.ToLower(strings.TrimSpace(host))
}

// certThresholdsForHost is the ladder for one host. A value stored for the
// host beats the global CertWarnDays: the global is the default and the host
// entry is the exception, so a short-lived certificate can be set apart without
// loosening every other host. 0 or absent follows the global.
func certThresholdsForHost(s Settings, host string) []int {
	if v, ok := s.CertWarnByHost[certHostKey(host)]; ok && v != 0 {
		if v == certWarnNever {
			return []int{certNeverMark}
		}
		local := s
		local.CertWarnDays = v
		return certThresholdsFor(local)
	}
	return certThresholdsFor(s)
}

// certSeverityWith is certSeverity against a chosen first threshold.
func certSeverityWith(expiresAt int64, now time.Time, thresholds []int) string {
	if expiresAt <= 0 {
		return ""
	}
	if len(thresholds) == 1 && thresholds[0] == certNeverMark {
		return ""
	}
	if len(thresholds) < 3 {
		return certSeverity(expiresAt, now)
	}
	days := certDaysLeft(expiresAt, now)
	switch {
	case days < 0:
		return "expired"
	case days <= thresholds[2]:
		return "urgent"
	case days <= thresholds[0]:
		return "warn"
	default:
		return "ok"
	}
}

// certDaysLeft is whole days from now until expiry. Negative once expired.
//
// Flooring rather than truncating means "0 days" covers the final 24 hours
// before expiry, and "-1 days" starts immediately at the moment of expiry —
// int()-truncating a negative Hours()/24 would instead round a certificate
// that expired ten minutes ago up to 0, reading as "urgent" rather than
// "expired" for almost a full day.
func certDaysLeft(expiresAt int64, now time.Time) int {
	if expiresAt <= 0 {
		return 0
	}
	hours := time.UnixMilli(expiresAt).Sub(now).Hours()
	return int(math.Floor(hours / 24))
}

// certSeverity classifies a certificate for the UI: "" when there is nothing to
// say, then ok / warn / urgent / expired as it approaches.
func certSeverity(expiresAt int64, now time.Time) string {
	if expiresAt <= 0 {
		return ""
	}
	days := certDaysLeft(expiresAt, now)
	switch {
	case days < 0:
		return "expired"
	case days <= certCriticalDays:
		return "urgent"
	case days <= certWarnDays:
		return "warn"
	default:
		return "ok"
	}
}

// recordHostCertificates folds this round's observations into the stored map.
//
// Returns the hosts that have newly crossed a warning threshold, so the caller
// can alert once per threshold rather than on every check for days on end.
func recordHostCertificates(stored map[string]HostCertificate, seen []PingResult, now time.Time) []HostCertificate {
	return recordHostCertificatesWith(stored, seen, now, certNotifyThresholds)
}

// recordHostCertificatesWith is recordHostCertificates against a chosen ladder,
// so the lead time can be a setting without every caller passing it.
func recordHostCertificatesWith(stored map[string]HostCertificate, seen []PingResult, now time.Time, thresholds []int) []HostCertificate {
	return recordHostCertificatesFor(stored, seen, now, func(string) []int { return thresholds })
}

// recordHostCertificatesFor is recordHostCertificatesWith with a ladder per host.
func recordHostCertificatesFor(stored map[string]HostCertificate, seen []PingResult, now time.Time, ladder func(host string) []int) []HostCertificate {
	if stored == nil {
		return nil
	}
	var crossed []HostCertificate

	for _, result := range seen {
		host := strings.ToLower(strings.TrimSpace(result.CertHost))
		if host == "" || result.CertExpiry <= 0 {
			continue
		}
		entry, existed := stored[host]
		// A later expiry is a renewal, which clears the notification history:
		// the new certificate has its own thresholds to cross, and keeping the
		// old marks would silence the next expiry entirely.
		//
		// An earlier one is not, and leaves the entry alone. Behind a load
		// balancer or CDN a renewal rolls out node by node, and the old and new
		// certificate take turns; resetting on every change re-crossed the 30-day
		// mark each time the old one came back, up to every monitor round.
		if !existed || result.CertExpiry > entry.ExpiresAt {
			entry = HostCertificate{Host: host, ExpiresAt: result.CertExpiry}
		}
		entry.SeenAt = now.UnixMilli()
		thresholds := ladder(host)
		if len(thresholds) == 0 {
			thresholds = certNotifyThresholds
		}

		// The tightest threshold the certificate has already passed, which is the
		// only one worth reporting: at five days left it is past both 30 and 7,
		// and "expires in 5 days" is the useful sentence. Walking the list from
		// the loose end instead alerted on 30 now and on 7 next round, turning
		// one renewal into a drip of messages.
		days := certDaysLeft(entry.ExpiresAt, now)
		reached := 0
		for _, threshold := range thresholds {
			if days <= threshold && (reached == 0 || threshold < reached) {
				reached = threshold
			}
		}
		// Everything looser is marked seen at the same time, so a certificate
		// that skips straight past several thresholds does not alert again on
		// each of them as it keeps expiring.
		// Already told counts any threshold at or below this one: a changed
		// CertWarnDays ladder otherwise has numbers the stored ones do not
		// match, and every certificate alerted once more after each change.
		if reached != 0 && !notifiedAtOrBelow(entry.NotifiedDays, reached) {
			for _, threshold := range thresholds {
				if threshold >= reached && !containsInt(entry.NotifiedDays, threshold) {
					entry.NotifiedDays = append(entry.NotifiedDays, threshold)
				}
			}
			crossed = append(crossed, entry)
		}
		stored[host] = entry
	}

	sort.Slice(crossed, func(i, j int) bool { return crossed[i].ExpiresAt < crossed[j].ExpiresAt })
	return crossed
}

func notifiedAtOrBelow(notified []int, threshold int) bool {
	for _, v := range notified {
		if v <= threshold {
			return true
		}
	}
	return false
}

func containsInt(values []int, want int) bool {
	for _, v := range values {
		if v == want {
			return true
		}
	}
	return false
}

// pruneHostCertificates drops hosts no bookmark points at any more, so a
// certificate does not outlive the last bookmark that made it interesting.
func pruneHostCertificates(stored map[string]HostCertificate, liveHosts map[string]struct{}) {
	for host := range stored {
		if _, ok := liveHosts[host]; !ok {
			delete(stored, host)
		}
	}
}

// pruneCertificates drops stored certificates for hosts nothing monitored
// points at any more, so a removed or un-monitored bookmark's certificate does
// not linger indefinitely, ageing toward "expired" for a host nobody watches.
func (h *Handlers) pruneCertificates(liveHosts map[string]struct{}) {
	h.healthCacheMu.Lock()
	defer h.healthCacheMu.Unlock()

	cache, err := readHealthCacheForWrite()
	if err != nil {
		logWarn(logComponentHealth, "the pruned certificate list could not be saved (%v); it will be pruned again next round", err)
		return
	}
	if len(cache.Certificates) == 0 {
		return
	}
	before := len(cache.Certificates)
	pruneHostCertificates(cache.Certificates, liveHosts)
	if len(cache.Certificates) == before {
		return
	}
	if err := writeHealthCacheFile(cache); err != nil {
		logWarn(logComponentHealth, "the pruned certificate list could not be saved (%v); it will be pruned again next round", err)
	}
}

// recordMonitorCertificates persists what this round saw and reports the hosts
// that newly crossed a warning threshold.
//
// Takes the same lock as the cache merge it follows: both rewrite the one file,
// and a read-modify-write on each without it would lose whichever landed first.
func (h *Handlers) recordMonitorCertificates(results []PingResult) []HostCertificate {
	if len(results) == 0 {
		return nil
	}

	h.healthCacheMu.Lock()
	defer h.healthCacheMu.Unlock()

	cache, err := readHealthCacheForWrite()
	if err != nil {
		return nil
	}
	settings := h.store.GetSettings()
	crossed := recordHostCertificatesFor(cache.Certificates, results, time.Now(), func(host string) []int {
		return certThresholdsForHost(settings, host)
	})
	if err := writeHealthCacheFile(cache); err != nil {
		return nil
	}
	return crossed
}

// expiringCertificates keeps only the hosts close enough to expiry to be worth
// reporting, so a report does not carry an entry per domain for certificates
// with months left.
func expiringCertificates(stored map[string]HostCertificate, now time.Time) map[string]HostCertificate {
	return expiringCertificatesWith(stored, now, certNotifyThresholds)
}

// expiringCertificatesWith is expiringCertificates against a chosen ladder.
func expiringCertificatesWith(stored map[string]HostCertificate, now time.Time, thresholds []int) map[string]HostCertificate {
	return expiringCertificatesFor(stored, now, func(string) []int { return thresholds })
}

// expiringCertificatesFor is expiringCertificatesWith with a ladder per host.
func expiringCertificatesFor(stored map[string]HostCertificate, now time.Time, ladder func(host string) []int) map[string]HostCertificate {
	if len(stored) == 0 {
		return nil
	}
	out := make(map[string]HostCertificate)
	for host, cert := range stored {
		switch certSeverityWith(cert.ExpiresAt, now, ladder(host)) {
		case "warn", "urgent", "expired":
			out[host] = cert
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// hostCertificates returns the stored map, for the report and the UI.
func (h *Handlers) hostCertificates() map[string]HostCertificate {
	h.healthCacheMu.Lock()
	defer h.healthCacheMu.Unlock()
	cache := readHealthCacheFile()
	if cache.Certificates == nil {
		return map[string]HostCertificate{}
	}
	out := make(map[string]HostCertificate, len(cache.Certificates))
	for k, v := range cache.Certificates {
		out[k] = v
	}
	return out
}

// recordCertificatesAndAlert records what checks outside the monitor learned
// about certificates and sends the warnings for thresholds they crossed.
// recordMonitorCertificates stamps a crossed threshold as notified; a caller
// that dropped its answer used the threshold up and the monitor then never
// warned for it.
func (h *Handlers) recordCertificatesAndAlert(ctx context.Context, results []PingResult) {
	if crossed := h.recordMonitorCertificates(results); len(crossed) > 0 {
		h.dispatchMonitorNotifications(context.WithoutCancel(ctx), certExpiryNotifications(crossed, time.Now()))
	}
}
