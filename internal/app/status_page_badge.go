package app

import (
	"fmt"
	"html"
	"math"
	"net/http"
	"strings"
	"time"
	"unicode"
)

/*
Status badges: a small SVG for a README, a wiki or another dashboard, cut from
the same snapshot as the status page.

	/s/<token>/badge.svg                 the whole page: "up 99.9%"
	/s/<token>/badge.svg?service=<name>  one service, by the name the page shows

They sit behind the status page's own switch and guard (on, the right link, the
rate limit, Only from the home network), and every refusal is the same 404 as
an unknown address. A badge says only what the page says: the public name, the
state and the 30-day ratio. A service the page leaves out has no badge either.

The words are English and fixed, like every other badge on a README; the page
itself speaks the visitor's language.
*/

// statusBadgeMaxAge matches the page, which refreshes once a minute.
const statusBadgeMaxAge = 60

type statusBadge struct {
	Label   string
	Message string
	Color   string
}

var statusBadgeColors = map[statusState]string{
	statusOperational: "#2e9e5b",
	statusDegraded:    "#c98a12",
	statusDown:        "#d64545",
	statusMaintenance: "#3f7fd6",
	statusUnknown:     "#7d8890",
}

var statusBadgeWords = map[statusState]string{
	statusOperational: "up",
	statusDegraded:    "degraded",
	statusDown:        "down",
	statusMaintenance: "maintenance",
	statusUnknown:     "unknown",
}

// formatBadgeUptime never rounds up: 99.96% reads 99.9%, and only a clean
// record reads 100%.
func formatBadgeUptime(ratio float64) string {
	pct := math.Floor(ratio*1000+1e-9) / 10
	if pct >= 100 {
		return "100%"
	}
	if pct < 0 {
		pct = 0
	}
	return fmt.Sprintf("%.1f%%", pct)
}

func badgeFor(label string, state statusState, uptime *float64) statusBadge {
	if state == "" {
		state = statusUnknown
	}
	msg := statusBadgeWords[state]
	// The ratio belongs with "up"; a service that is down now says so alone.
	if uptime != nil && state == statusOperational {
		msg += " " + formatBadgeUptime(*uptime)
	}
	return statusBadge{Label: label, Message: msg, Color: statusBadgeColors[state]}
}

// overallStatusBadge is the worst state on the page and the mean of the
// services' 30-day ratios.
func overallStatusBadge(snap statusSnapshot, label string) statusBadge {
	state := statusState("")
	sum, n := 0.0, 0
	for _, g := range snap.Groups {
		for _, s := range g.Services {
			if state == "" {
				state = s.State
			} else {
				state = worseStatus(state, s.State)
			}
			if s.Uptime != nil {
				sum += *s.Uptime
				n++
			}
		}
	}
	var mean *float64
	if n > 0 {
		m := sum / float64(n)
		mean = &m
	}
	return badgeFor(label, state, mean)
}

// findStatusService matches the id or the name the page shows, ignoring case.
// The first match wins, in page order.
func findStatusService(snap statusSnapshot, want string) (statusServiceView, bool) {
	want = strings.TrimSpace(want)
	if want == "" {
		return statusServiceView{}, false
	}
	for _, g := range snap.Groups {
		for _, s := range g.Services {
			if s.id == want {
				return s, true
			}
		}
	}
	for _, g := range snap.Groups {
		for _, s := range g.Services {
			if s.Name != "" && strings.EqualFold(s.Name, want) {
				return s, true
			}
		}
	}
	return statusServiceView{}, false
}

// badgeTextWidth estimates the width of 11px Verdana, the badge face: close
// enough that the text never runs past its box.
func badgeTextWidth(s string) int {
	w := 0.0
	for _, r := range s {
		switch {
		case unicode.Is(unicode.Han, r) || unicode.Is(unicode.Hangul, r) || unicode.Is(unicode.Hiragana, r) || unicode.Is(unicode.Katakana, r):
			w += 11
		case strings.ContainsRune("iljI.,:;!'|() ", r):
			w += 3.8
		case strings.ContainsRune("mwMW@%", r):
			w += 10
		case unicode.IsUpper(r) || unicode.IsDigit(r):
			w += 7.6
		default:
			w += 6.8
		}
	}
	return int(math.Ceil(w))
}

func renderStatusBadge(b statusBadge) []byte {
	label := clipRunes(strings.TrimSpace(b.Label), statusNameMax)
	lw := badgeTextWidth(label) + 12
	mw := badgeTextWidth(b.Message) + 12
	total := lw + mw
	el := html.EscapeString(label)
	em := html.EscapeString(b.Message)
	var sb strings.Builder
	fmt.Fprintf(&sb, `<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="20" role="img" aria-label="%s: %s">`, total, el, em)
	fmt.Fprintf(&sb, `<title>%s: %s</title>`, el, em)
	fmt.Fprintf(&sb, `<clipPath id="r"><rect width="%d" height="20" rx="3" fill="#fff"/></clipPath>`, total)
	fmt.Fprintf(&sb, `<g clip-path="url(#r)"><rect width="%d" height="20" fill="#555"/><rect x="%d" width="%d" height="20" fill="%s"/></g>`, lw, lw, mw, b.Color)
	sb.WriteString(`<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">`)
	fmt.Fprintf(&sb, `<text x="%d" y="14">%s</text>`, lw/2, el)
	fmt.Fprintf(&sb, `<text x="%d" y="14">%s</text>`, lw+mw/2, em)
	sb.WriteString(`</g></svg>`)
	return []byte(sb.String())
}

// setStatusBadgeHeaders: cacheable for a minute, like the page's refresh. A
// home-network-only page keeps its badge out of shared caches, so a proxy
// cannot hand it to a visitor from outside.
func setStatusBadgeHeaders(w http.ResponseWriter, lanOnly bool) {
	hd := w.Header()
	scope := "public"
	if lanOnly {
		scope = "private"
	}
	hd.Set("Cache-Control", fmt.Sprintf("%s, max-age=%d", scope, statusBadgeMaxAge))
	hd.Set("Content-Type", "image/svg+xml; charset=utf-8")
	hd.Set("X-Robots-Tag", "noindex, nofollow")
	hd.Set("Referrer-Policy", "no-referrer")
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	// Shown as an <img> on other sites; that needs no frame or script.
	hd.Del("X-Frame-Options")
	hd.Set("Cross-Origin-Resource-Policy", "cross-origin")
}

// StatusPageBadge serves /s/{token}/badge.svg.
func (h *Handlers) StatusPageBadge(w http.ResponseWriter, r *http.Request) {
	cfg, ok := h.statusPageGuard(w, r)
	if !ok {
		return
	}
	snap := h.buildStatusSnapshot(r.Context(), cfg, time.Now())

	var badge statusBadge
	if name, asked := r.URL.Query()["service"]; asked {
		svc, found := findStatusService(snap, strings.Join(name, ""))
		if !found {
			h.NotFoundHandler(w, r)
			return
		}
		label := svc.Name
		if label == "" {
			label = statusPageStrings["unnamed"]
		}
		badge = badgeFor(label, svc.State, svc.Uptime)
	} else {
		label := cfg.Title
		if label == "" {
			label = "status"
		}
		badge = overallStatusBadge(snap, label)
	}

	setStatusBadgeHeaders(w, cfg.LANOnly)
	_, _ = w.Write(renderStatusBadge(badge))
}
