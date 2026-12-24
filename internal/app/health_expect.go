package app

import (
	"html"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

/*
Per-bookmark expectations: what "healthy" means for this one URL.

The default rule is deliberately loose — httpStatusReachable treats anything
under 500 as up, because 401 and 403 are normal for login-gated pages and GitHub
answers 404 without a session. That is right for bookmarks in general and wrong
for the handful you actually monitor, where "the host answered" is a much weaker
claim than "the thing still works".

Two narrower tests, both opt-in per bookmark and both absent from virtually every
bookmark:

  - an expected status code, for endpoints whose correct answer is not 200
  - an expected string in the body, for pages that fail while still answering

Nothing here runs unless the bookmark asks for it. In particular the body is only
read when ExpectText is set, so the common case makes exactly the same requests
it always did.
*/

// expectBodyLimit caps how much of a response is read for a content check.
//
// Enough for the <head> and the top of the body, where an error banner or a
// title lives, and small enough that a monitored bookmark pointing at something
// enormous cannot stall a check round. A string past this point reads as absent,
// which is the safe direction: it shows as a failure to investigate rather than
// silently passing.
const expectBodyLimit = 512 << 10 // 512KB

// expectTextMaxLen bounds the phrase a bookmark can look for. Long enough for a
// sentence from the page, short enough that the field cannot be used to store
// something else in the bookmarks file.
const expectTextMaxLen = 200

// statusMatchesExpectation reports whether code satisfies spec.
//
// An empty or unparseable spec returns false, so callers can fall back to the
// default rule rather than treating a typo as "nothing matches" and marking a
// healthy site down.
func statusMatchesExpectation(code int, spec string) (matched bool, usable bool) {
	spec = strings.TrimSpace(spec)
	if spec == "" || code <= 0 {
		return false, false
	}
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		lo, hi, ok := parseStatusRange(part)
		if !ok {
			continue
		}
		usable = true
		if code >= lo && code <= hi {
			return true, true
		}
	}
	return false, usable
}

// parseStatusRange reads "200" or "200-299" into inclusive bounds.
func parseStatusRange(part string) (int, int, bool) {
	if lo, hi, found := strings.Cut(part, "-"); found {
		start, err1 := strconv.Atoi(strings.TrimSpace(lo))
		end, err2 := strconv.Atoi(strings.TrimSpace(hi))
		if err1 != nil || err2 != nil || start > end {
			return 0, 0, false
		}
		return start, end, true
	}
	code, err := strconv.Atoi(part)
	if err != nil {
		return 0, 0, false
	}
	return code, code, true
}

// normalizeExpectStatus keeps a stored spec sane, dropping anything unparseable
// so a hand-edited bookmarks file cannot leave a monitor permanently failing.
// Returns "" when nothing usable is left, which restores the default rule.
func normalizeExpectStatus(spec string) string {
	spec = strings.TrimSpace(spec)
	if spec == "" {
		return ""
	}
	kept := make([]string, 0, 4)
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		lo, hi, ok := parseStatusRange(part)
		// Codes outside the HTTP range are a typo, not an intention.
		if !ok || lo < 100 || hi > 599 {
			continue
		}
		if lo == hi {
			kept = append(kept, strconv.Itoa(lo))
			continue
		}
		kept = append(kept, strconv.Itoa(lo)+"-"+strconv.Itoa(hi))
	}
	if len(kept) == 0 {
		return ""
	}
	return strings.Join(kept, ",")
}

// readBoundedBody reads at most expectBodyLimit of the response.
//
// One read serves every body-based check, so a bookmark that both looks for a
// keyword and watches for drift fetches the page once. A partial read is
// returned with the error that cut it: what is in it was on the page, what is
// not in it says nothing.
func readBoundedBody(resp *http.Response) (string, error) {
	if resp == nil || resp.Body == nil {
		return "", nil
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, expectBodyLimit))
	return string(body), err
}

// pageHasText is whether the page shows text, in any case. The page is read as
// it came, with its entities resolved (Tom &amp; Jerry), and, when it is not
// UTF-8, as the Western European text most such pages are.
func pageHasText(body, text string) bool {
	text = strings.ToLower(text)
	has := func(s string) bool {
		if strings.Contains(strings.ToLower(s), text) {
			return true
		}
		plain := html.UnescapeString(s)
		return plain != s && strings.Contains(strings.ToLower(plain), text)
	}
	return has(body) || !utf8.ValidString(body) && has(windows1252ToUTF8(body))
}

var pageCharsetPattern = regexp.MustCompile(`(?i)<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-z0-9_:.-]+)`)

// pageIsWindows1252 is whether a page's head has to be read as Latin-1 or
// windows-1252: it is not UTF-8, and says so or names no encoding at all.
func pageIsWindows1252(head []byte, contentType string) bool {
	// A head that was cut off can end in half a character.
	whole := head
	for i := 0; i < utf8.UTFMax-1 && len(whole) > 0 && !utf8.Valid(whole); i++ {
		whole = whole[:len(whole)-1]
	}
	if utf8.Valid(whole) {
		return false
	}
	label := ""
	if _, params, err := mime.ParseMediaType(contentType); err == nil {
		label = params["charset"]
	}
	if label == "" {
		if m := pageCharsetPattern.FindSubmatch(head); m != nil {
			label = string(m[1])
		}
	}
	switch strings.ToLower(strings.TrimSpace(label)) {
	case "", "iso-8859-1", "iso8859-1", "iso_8859-1", "latin1", "latin-1", "l1", "windows-1252", "cp1252", "x-cp1252":
		return true
	}
	return false
}

func windows1252ToUTF8(s string) string {
	r, err := feedCharsetReader("windows-1252", strings.NewReader(s))
	if err != nil {
		return s
	}
	text, err := io.ReadAll(r)
	if err != nil {
		return s
	}
	return string(text)
}

// asciiLower lowercases A-Z only, so the result has the same byte length as s.
// strings.ToLower rewrites invalid UTF-8 to U+FFFD and maps a few runes to a
// different width (Kelvin sign, U+0130), which shifts every offset found in the
// copy; slicing the original with those offsets panics or cuts the wrong text.
func asciiLower(s string) string {
	for i := 0; i < len(s); i++ {
		if c := s[i]; c >= 'A' && c <= 'Z' {
			b := []byte(s)
			for j := i; j < len(b); j++ {
				if b[j] >= 'A' && b[j] <= 'Z' {
					b[j] += 'a' - 'A'
				}
			}
			return string(b)
		}
	}
	return s
}

// extractHTMLTitle pulls the <title> out of a page, whitespace collapsed.
//
// Deliberately not the preview pipeline's extractor: that one is a method on
// Handlers and reaches for more of the document than this needs. A title is the
// one tag simple enough that a second small reader beats threading a dependency
// into the check path.
func extractHTMLTitle(body string) string {
	lower := asciiLower(body)
	open := strings.Index(lower, "<title")
	if open < 0 {
		return ""
	}
	rel := strings.Index(lower[open:], ">")
	if rel < 0 {
		return ""
	}
	start := open + rel + 1
	end := strings.Index(lower[start:], "</title>")
	if end < 0 {
		return ""
	}
	return strings.Join(strings.Fields(body[start:start+end]), " ")
}

// isContentFailure reports whether an error means "the host answered, but not
// the way this bookmark expects" rather than "the host did not answer".
//
// The distinction matters on screen: a server that is down and a page whose
// checkout button vanished are different problems, and showing both as offline
// hides which one you have.
//
// Derived from the message instead of a new stored field: the error is already
// persisted on the bookmark and mirrored into the cache, so a parallel boolean
// would be a second source of the same truth — and the two would drift the first
// time one was written without the other.
func isContentFailure(detail string) bool {
	detail = strings.TrimSpace(detail)
	if detail == "" {
		return false
	}
	if strings.HasPrefix(detail, "Page is missing ") || strings.HasPrefix(detail, "Page contains ") {
		return true
	}
	// Deliberately not a content failure: a soft 404 comes from the page, not
	// from a rule the user set, so clearing the rule must not clear it.
	if strings.HasPrefix(detail, "Page says it does not exist") {
		return false
	}
	// "HTTP 404, expected 200" is a content failure; a bare "HTTP 503" is not.
	return strings.HasPrefix(detail, "HTTP ") && strings.Contains(detail, ", expected ")
}

// expectation is what one bookmark asks of its check, passed to the pinger so it
// knows whether to read a body and which codes count.
type expectation struct {
	Text       string
	TextAbsent bool
	Status     string
	// WatchDrift asks the check to keep the page body long enough to compare
	// title and wording against the stored baseline. Shares the single bounded
	// read with the keyword check, so a bookmark using both pays for one.
	WatchDrift bool
	// SoftNotFound asks the check to judge whether a 200 is really a "page not
	// found" template. Shares the same single body read as the two above.
	SoftNotFound bool
	// Monitored records that this expectation came from a monitored bookmark.
	// The per-bookmark fields can all be empty on one — that is the ordinary
	// case — so "did anything ask for a check" cannot stand in for it.
	Monitored bool
	/*
	 * How to reach the service, as opposed to what to expect back.
	 *
	 * These three sit outside the Monitor gate below, unlike everything above
	 * them: they do not evaluate anything, they say which address to request
	 * and how to be let in. A bookmark that is not monitored still gets checked
	 * by "Retest all" and by a manual re-check, and answering 401 there is the
	 * same wrong answer it would be on a schedule.
	 */
	CheckURL         string
	Credential       HealthCredential
	AllowInsecureTLS bool
}

// wantsBody reports whether this check needs the response body read.
func (e expectation) wantsBody() bool {
	return strings.TrimSpace(e.Text) != "" || e.WatchDrift || e.SoftNotFound
}

// isZero reports whether a bookmark asked for nothing beyond the default rule.
func (e expectation) isZero() bool {
	return strings.TrimSpace(e.Text) == "" && strings.TrimSpace(e.Status) == "" && !e.WatchDrift
}

// expectFieldsFor is expectationFor, kept as a separate name at call sites that
// are specifically building the report: an unmonitored bookmark's stored
// expectation is never acted on, so sending it would show a setting that does
// nothing.
func expectFieldsFor(b Bookmark) expectation {
	return expectationFor(b)
}

// expectationFor reads a bookmark's expectations, normalised.
//
// Gated on Monitor for every field, drift included: expectation checks (the
// keyword/status rules, and drift's baseline comparison) are monitor
// features, and a bookmark that is not monitored keeps its stored settings
// but they must not act — otherwise a manual re-check (PingURL,
// CheckBookmarkHealthURL) or "Retest all" on a bookmark that once was a
// monitor would silently keep evaluating drift against a stored baseline
// nobody is meant to be watching anymore, evolving it further with each
// check. Monitor's own dueMonitorTargets already filters to bm.Monitor
// bookmarks before it ever reaches here, so this changes nothing for the
// scheduled path — only the unconditional call sites that previously skipped
// the check.
func expectationFor(b Bookmark) expectation {
	// Reachability first, because it applies whether or not anyone asked for
	// monitoring: an unmonitored bookmark is still checked by "Retest all".
	reach := expectation{
		CheckURL:         strings.TrimSpace(b.CheckURL),
		AllowInsecureTLS: b.AllowInsecureTLS,
	}
	if id := strings.TrimSpace(b.CredentialID); id != "" {
		// A bookmark pointing at a credential that was deleted checks
		// anonymously rather than failing -- the same answer it gave before
		// the credential existed.
		if credential, ok := lookupHealthCredential(id); ok {
			reach.Credential = credential
		}
	}
	if !b.Monitor {
		return reach
	}
	reach.Text = strings.TrimSpace(b.ExpectText)
	reach.TextAbsent = b.ExpectTextAbsent
	reach.Status = normalizeExpectStatus(b.ExpectStatus)
	reach.WatchDrift = b.WatchDrift
	reach.Monitored = true
	return reach
}

// withSoftNotFound layers the one expectation that is a setting rather than a
// per-bookmark field. The Monitor gate in expectationFor still decides whether
// anything is evaluated: a bookmark that is not monitored is not read for a soft
// 404 either, since it is not read at all.
func (e expectation) withSoftNotFound(on bool) expectation {
	if !on || !e.Monitored {
		return e
	}
	e.SoftNotFound = true
	return e
}
