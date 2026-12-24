package app

import (
	"crypto/subtle"
	"html"
	"io"
	"math"
	"net/http"
	"os"
	"regexp"
	"strings"
)

// detectImageType reads the first 512 bytes of data and returns the actual MIME type.
// Falls back to the client-supplied fallback only if no magic bytes matched.
func detectImageType(data []byte) string {
	if len(data) >= 4 {
		switch {
		case data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47:
			return "image/png"
		case data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF:
			return "image/jpeg"
		case len(data) >= 6 && (string(data[:6]) == "GIF87a" || string(data[:6]) == "GIF89a"):
			return "image/gif"
		case data[0] == 0x00 && data[1] == 0x00 && (data[2] == 0x01 || data[2] == 0x02) && data[3] == 0x00:
			return "image/x-icon"
		case len(data) >= 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WEBP":
			return "image/webp"
		}
	}
	// SVG is text-based — check for XML/SVG markers
	sniff := strings.ToLower(strings.TrimSpace(string(data[:min(len(data), 512)])))
	if strings.HasPrefix(sniff, "<svg") || strings.Contains(sniff, "<svg ") ||
		(strings.HasPrefix(sniff, "<?xml") && strings.Contains(sniff, "<svg")) {
		return "image/svg+xml"
	}
	return ""
}

// detectFontType identifies font uploads by magic bytes (WOFF/WOFF2/sfnt).
func detectFontType(data []byte) string {
	if len(data) < 4 {
		return ""
	}
	switch string(data[:4]) {
	case "wOFF":
		return "font/woff"
	case "wOF2":
		return "font/woff2"
	case "OTTO":
		return "font/otf"
	case "true", "typ1":
		return "font/ttf"
	}
	if data[0] == 0x00 && data[1] == 0x01 && data[2] == 0x00 && data[3] == 0x00 {
		return "font/ttf"
	}
	return ""
}

func fontExtensionFromDetectedType(contentType string) string {
	switch contentType {
	case "font/woff":
		return ".woff"
	case "font/woff2":
		return ".woff2"
	case "font/ttf":
		return ".ttf"
	case "font/otf":
		return ".otf"
	default:
		return ""
	}
}

// svgScriptPattern matches <script> blocks, SVG event-handler attributes, and javascript: hrefs.
// Separate alternatives for double/single quoted and unquoted attribute values ensure the full
// value is consumed regardless of nested quotes inside the value.
var svgScriptPattern = regexp.MustCompile(
	`(?i)` +
		`(<script[\s\S]*?</script>)` + // <script>...</script>
		`|(<script[^>]*/>)` + // self-closing <script/>
		`|(\bon\w+\s*=\s*"[^"]*")` + // on*="..." (double-quoted, may contain single quotes)
		`|(\bon\w+\s*=\s*'[^']*')` + // on*='...' (single-quoted, may contain double quotes)
		`|(\bon\w+\s*=\s*[^\s>]*)` + // on*=value (unquoted)
		`|(javascript\s*:)`, // javascript: in href/src
)

var svgForeignObjectPattern = regexp.MustCompile(`(?i)<foreignObject[\s\S]*?</foreignObject>`)
var svgDataHrefPattern = regexp.MustCompile(`(?i)\b(?:xlink:)?href\s*=\s*(?:"data:[^"]*"|'data:[^']*'|data:[^\s>]*)`)

// svgHrefPattern matches any href / xlink:href attribute, quoted or not, so its
// value can be decoded before it is judged.
var svgHrefPattern = regexp.MustCompile(`(?i)\b(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))`)

// svgUnsafeHref reports whether an href, once its character references are
// decoded the way a browser decodes them, is a script-carrying address.
func svgUnsafeHref(value string) bool {
	v := strings.ToLower(html.UnescapeString(value))
	v = strings.Map(func(r rune) rune {
		if r <= ' ' || r == 0x7f {
			return -1
		}
		return r
	}, v)
	return strings.HasPrefix(v, "javascript:") || strings.HasPrefix(v, "vbscript:") || strings.HasPrefix(v, "data:")
}

/*
sanitizeSVGContent removes <script> elements, event-handler attributes and
script-carrying hrefs from SVG.

One pass is not enough: removing a match can join the text on either side of it
into a new one, so "<scr<script></script>ipt>" comes out of a single pass as
"<script>". It is run until a pass changes nothing. Character references in an
href are decoded before it is judged, since the browser decodes them too.
*/
func sanitizeSVGContent(data []byte) []byte {
	out := data
	// Every pass that changes anything makes the text shorter, so this ends.
	for {
		next := svgScriptPattern.ReplaceAll(out, nil)
		next = svgForeignObjectPattern.ReplaceAll(next, nil)
		next = svgDataHrefPattern.ReplaceAll(next, nil)
		next = svgHrefPattern.ReplaceAllFunc(next, func(m []byte) []byte {
			sub := svgHrefPattern.FindSubmatch(m)
			for _, g := range sub[1:] {
				if len(g) > 0 && svgUnsafeHref(string(g)) {
					return nil
				}
			}
			return m
		})
		if len(next) == len(out) {
			return next
		}
		out = next
	}
}

// validCSSColor matches safe CSS color values: hex, rgb/rgba, hsl/hsla, named colors,
// and CSS keywords. Rejects anything containing url(), expression(), or unbalanced chars.
var validCSSColor = regexp.MustCompile(
	`(?i)^(` +
		`#[0-9a-f]{3,8}` + // hex
		`|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*[\d.]+)?\s*\)` + // rgb/rgba
		`|rgba?\(\s*\d{1,3}%\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(\s*,\s*[\d.]+)?\s*\)` + // rgb% variant
		`|hsla?\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*[\d.]+%(\s*,\s*[\d.]+)?\s*\)` + // hsl/hsla
		`|[a-z]+` + // named colors / keywords (transparent, none, inherit, etc.)
		`)$`,
)

// sanitizeCSSColor returns the color value if it is a safe CSS color expression,
// or "transparent" as a safe fallback if not.
func sanitizeCSSColor(value string) string {
	v := strings.TrimSpace(value)
	if validCSSColor.MatchString(v) {
		return v
	}
	return "transparent"
}

// validCSSIdent matches safe CSS identifiers (theme IDs used in attribute selectors).
var validCSSIdent = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

// sanitizeCSSIdent returns the identifier if it is safe for use inside a CSS attribute selector,
// or returns an empty string so callers can skip the rule.
func sanitizeCSSIdent(value string) string {
	v := strings.TrimSpace(value)
	if validCSSIdent.MatchString(v) {
		return v
	}
	return ""
}

// sanitizeThemeColors returns a copy of tc with every color field run through sanitizeCSSColor.
/*
sanitizeOptionalCSSColor keeps an absent colour absent.

sanitizeCSSColor answers "transparent" for anything it does not recognise, an
empty string included — which is right for a field that must always paint
something, and wrong for one whose emptiness means "fall back to another
value". Without this, an unset AccentPrimary would arrive at the stylesheet as
a real colour: transparent, and every accent in the theme would vanish.
*/
func sanitizeOptionalCSSColor(value string) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	return sanitizeCSSColor(value)
}

func sanitizeThemeColors(tc ThemeColors) ThemeColors {
	return ThemeColors{
		Name:                tc.Name,
		TextPrimary:         sanitizeCSSColor(tc.TextPrimary),
		TextSecondary:       sanitizeCSSColor(tc.TextSecondary),
		TextTertiary:        sanitizeCSSColor(tc.TextTertiary),
		BackgroundPrimary:   sanitizeCSSColor(tc.BackgroundPrimary),
		BackgroundSecondary: sanitizeCSSColor(tc.BackgroundSecondary),
		BackgroundDots:      sanitizeCSSColor(tc.BackgroundDots),
		BackgroundModal:     sanitizeCSSColor(tc.BackgroundModal),
		BorderPrimary:       sanitizeCSSColor(tc.BorderPrimary),
		BorderSecondary:     sanitizeCSSColor(tc.BorderSecondary),
		AccentPrimary:       sanitizeOptionalCSSColor(tc.AccentPrimary),
		AccentSuccess:       sanitizeCSSColor(tc.AccentSuccess),
		AccentWarning:       sanitizeCSSColor(tc.AccentWarning),
		AccentError:         sanitizeCSSColor(tc.AccentError),
		AccentInfo:          sanitizeOptionalCSSColor(tc.AccentInfo),

		// Character. These were dropped here, so every save of the colours --
		// one edit in the theme editor -- stripped them from every theme in
		// colors.json. Kept now, each held to what its renderer accepts, with
		// zero still meaning "derive it".
		SurfaceStep:    keepInRange(tc.SurfaceStep, 0.6, 1.8),
		SurfaceAlpha:   keepSignedInRange(tc.SurfaceAlpha, 0.2, 1),
		SurfaceBlur:    keepInRange(tc.SurfaceBlur, 0, 32),
		SurfaceGlow:    keepSignedInRange(tc.SurfaceGlow, 0, 1),
		RadiusScale:    keepInRange(tc.RadiusScale, 0.05, 1.6),
		LabelTransform: keepLabelTransform(tc.LabelTransform),
		LabelSpacing:   keepLabelSpacing(tc.LabelSpacing),
		LabelWeight:    keepLabelWeight(tc.LabelWeight),
		Sheen:          keepInRange(tc.Sheen, 0, 1),
		Backdrop:       keepBackdrop(tc.Backdrop),

		// The archetype and what it draws. A word this build does not know is
		// dropped rather than kept: it would reach the browser as a class and
		// as a filter chip, and a theme file from elsewhere does not get to
		// invent either.
		Character: keepArchetype(tc.Character),
		// The collection a built-in belongs to ("neutrals", "looks", "classic"):
		// dropped here, one colours save emptied the Neutrals chip for good.
		Collection: keepWord(strings.ToLower(tc.Collection), "neutrals", "looks", "classic"),
		GrainAngle: keepInRange(tc.GrainAngle, 0, 360),
		GrainScale: keepInRange(tc.GrainScale, 0, 1),

		// The surfaces the theme asks for. Same rule: one of the words the
		// stylesheet defines, or nothing, in which case it is derived.
		Depth:   keepWord(tc.Depth, "flat", "soft", "rich", "vivid", "glass"),
		Glow:    keepWord(tc.Glow, "off", "soft", "full"),
		Effects: keepWord(tc.Effects, "off", "held", "full"),

		// How a category sits on the page. Same rule: a word the stylesheet
		// defines, or nothing -- and one colours save must not turn the card
		// looks to glass.
		Surface: keepWord(tc.Surface, "glass", "card", "open"),

		Look: sanitizeThemeLook(tc.Look),
	}
}

// keepArchetype keeps a character this build defines, and nothing else.
func keepArchetype(value string) string {
	name := strings.ToLower(strings.TrimSpace(value))
	if !isKnownArchetype(name) {
		return ""
	}
	return name
}

// keepWord keeps one of a fixed set, lowercased, or empty for "work it out".
func keepWord(value string, allowed ...string) string {
	word := strings.ToLower(strings.TrimSpace(value))
	for _, ok := range allowed {
		if word == ok {
			return word
		}
	}
	return ""
}

// keepBackdrop keeps a recipe name the renderer knows, and nothing else.
func keepBackdrop(value string) string {
	name := strings.ToLower(strings.TrimSpace(value))
	if themeBackdropRecipeIndex(name) < 0 {
		return ""
	}
	return name
}

// keepInRange holds a declared number inside its range; unset (zero or less,
// or not a number) stays unset.
func keepInRange(v, min, max float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
		return 0
	}
	return math.Min(math.Max(v, min), max)
}

// keepSignedInRange is keepInRange for the two fields where a negative number
// is an answer -- "solid" for SurfaceAlpha, "no glow" for SurfaceGlow -- and
// is kept as -1.
func keepSignedInRange(v, min, max float64) float64 {
	if !math.IsNaN(v) && !math.IsInf(v, 0) && v < 0 {
		return -1
	}
	return keepInRange(v, min, max)
}

func keepLabelTransform(value string) string {
	switch word := strings.ToLower(strings.TrimSpace(value)); word {
	case "none", "uppercase", "lowercase":
		return word
	default:
		return ""
	}
}

// keepLabelSpacing stores what themeLabelSpacing would render, and nothing for
// a value it would throw away.
func keepLabelSpacing(value string) string {
	raw := strings.ToLower(strings.TrimSpace(value))
	if raw == "" {
		return ""
	}
	rendered := themeLabelSpacing(raw)
	if rendered == "normal" && raw != "normal" {
		return ""
	}
	return rendered
}

func keepLabelWeight(weight int) int {
	if weight < 400 || weight > 800 {
		return 0
	}
	return weight - weight%100
}

func sanitizeColorTheme(c ColorTheme) ColorTheme {
	c.Light = sanitizeThemeColors(c.Light)
	c.Dark = sanitizeThemeColors(c.Dark)
	if c.BuiltIn != nil {
		for id, tc := range c.BuiltIn {
			tc = sanitizeThemeColors(tc)
			// Only a theme of the reader's own carries a look.
			tc.Look = nil
			c.BuiltIn[id] = tc
		}
	}
	c.Light.Look, c.Dark.Look = nil, nil
	if c.Custom != nil {
		for id, tc := range c.Custom {
			c.Custom[id] = sanitizeThemeColors(tc)
		}
	}
	// Only ids that are there, each once.
	order := make([]string, 0, len(c.CustomOrder))
	seen := map[string]bool{}
	for _, id := range c.CustomOrder {
		if _, ok := c.Custom[id]; ok && !seen[id] {
			seen[id] = true
			order = append(order, id)
		}
	}
	c.CustomOrder = order
	if len(c.CustomOrder) == 0 {
		c.CustomOrder = nil
	}
	return c
}

const jsonBodyLimit = 4 << 20 // 4 MB for JSON endpoints

// bookmarksBodyLimit is the ceiling for a page of bookmarks, sent whole: a few
// thousand with notes and open history pass 4 MB, and then no change to that
// page could be saved.
const bookmarksBodyLimit = 32 << 20

/*
multipartBodyLimit is the ceiling on an uploaded body: a full backup with every
icon in it, and nothing like enough room to be a way of filling a disk.

A var rather than a const so a test can lower it and send a body over it without
moving 256 MB to prove a limit exists.
*/
var multipartBodyLimit int64 = 256 << 20

// backupImportBodyLimit is the ceiling for /api/import alone: a backup carries
// local page copies of up to 52 MB each, and one off the box has to come back.
var backupImportBodyLimit int64 = 1 << 30

func contentSecurityPolicy() string {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("NEXTDASH_CSP")), "off") {
		return ""
	}
	scriptSrc := "script-src 'self' https://stats.nextdash.cc"
	connectSrc := "connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com https://stats.nextdash.cc"
	// Offline mode: the browser may not reach the weather service or the
	// analytics host either, whatever a script would try.
	if offlineMode() {
		scriptSrc = "script-src 'self'"
		connectSrc = "connect-src 'self'"
	}
	return strings.Join([]string{
		"default-src 'self'",
		"base-uri 'self'",
		"form-action 'self'",
		"frame-ancestors 'self'",
		"object-src 'none'",
		scriptSrc,
		// Every font is served from /static/fonts; no font CDN is allowed.
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' data: blob: https: http:",
		"font-src 'self' data:",
		connectSrc,
		"manifest-src 'self'",
		"child-src 'self' blob:",
		/*
		 * The oEmbed players, and nothing else.
		 *
		 * child-src alone would block every one of them, which is why a video
		 * card drew a black rectangle. Rather than open framing to https: at
		 * large, this names the providers that actually answer an oEmbed
		 * discovery request with a player. A page that is not on this list still
		 * gets its title, byline and thumbnail -- only the player is withheld.
		 *
		 * The frames are sandboxed without allow-same-origin on top of this, so
		 * a provider that turned hostile still has no reach into the dashboard.
		 */
		"frame-src 'self' blob: https://www.youtube.com https://www.youtube-nocookie.com " +
			"https://player.vimeo.com https://w.soundcloud.com https://open.spotify.com " +
			"https://embed.music.apple.com https://platform.twitter.com",
		"worker-src 'self' blob:",
	}, "; ")
}

// robotsTxt tells a crawler that reaches this server to leave all of it alone.
func robotsTxt(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = io.WriteString(w, "User-agent: *\nDisallow: /\n")
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		// A dashboard of private links has no business in a search index.
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		if csp := contentSecurityPolicy(); csp != "" {
			w.Header().Set("Content-Security-Policy", csp)
		}
		/*
		 * Every body has a ceiling. Two ceilings, because the two shapes are
		 * not the same size: JSON is a settings object, multipart is a backup
		 * with its icons in it.
		 *
		 * Multipart used to be excluded, on the reasoning that the upload
		 * handlers set their own limit through ParseMultipartForm. They do not.
		 * That argument is maxMemory -- where Go stops buffering in RAM and
		 * starts spilling to temp files -- and the spilling half is unbounded.
		 * One POST could take the memory and then the disk.
		 */
		limit := int64(jsonBodyLimit)
		if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/") {
			limit = multipartBodyLimit
			if r.URL.Path == "/api/import" {
				limit = backupImportBodyLimit
			}
		} else if r.URL.Path == "/api/bookmarks" {
			limit = bookmarksBodyLimit
		} else if r.URL.Path == "/api/bookmarks/import-html" {
			// A browser's bookmark export, posted as the raw file: its
			// ICON="data:..." attributes put a few thousand bookmarks past the
			// JSON ceiling, and the handler's own 32 MB limit cannot raise this
			// one. The handler caps it at maxImportBytes.
			limit = maxImportBytes
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		next.ServeHTTP(w, r)
	})
}

func writeAccessToken() string {
	return strings.TrimSpace(os.Getenv("NEXTDASH_WRITE_TOKEN"))
}

/*
hasWriteAccess reports what requireWriteAccess enforces, without answering the
request.

For a route that narrows what it returns rather than refusing it outright: the
dashboard has to be able to read a page's blocks to draw them, and only the
settings that are addresses need withholding.
*/
/*
tokensMatch compares two secrets in time that does not depend on how much of
them matches.

`==` on a string stops at the first byte that differs, so how long the answer
took says how much of a guess was right -- and a guess can be refined one byte
at a time from that. Over a network the difference is buried in noise and this
is not the likeliest way into a self-hosted dashboard, but it is one line either
way and the one line that does not leak is the one to write.
*/
func tokensMatch(provided, expected string) bool {
	return subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}

func hasWriteAccess(r *http.Request) bool {
	token := writeAccessToken()
	return token == "" || tokensMatch(r.Header.Get("X-NextDash-Token"), token)
}

func (h *Handlers) requireWriteAccess(w http.ResponseWriter, r *http.Request) bool {
	token := writeAccessToken()
	if token == "" {
		return true
	}
	if !tokensMatch(r.Header.Get("X-NextDash-Token"), token) {
		logAuthDenied(r, "missing_or_invalid_write_token")
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return false
	}
	return true
}
