package app

import (
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// Saving a link from outside the dashboard.
//
// Until now the only ways in were the Chrome extension and the dashboard itself:
// on a phone, that meant opening nextDash, tapping +, and pasting. Two routes fix
// that, and they share everything except how they answer.
//
//   GET /share  — the PWA's share target. The phone's share sheet sends title,
//                 text and url; the link lands in the inbox and the app opens on
//                 it. Android is inconsistent about which field holds the URL,
//                 which is what firstHTTPURL is for.
//   GET /add    — a bookmarklet, a Shortcut, a script. Same save, but it answers
//                 with a page rather than a redirect: a bookmarklet opens a tab,
//                 and a tab showing raw JSON is a bad ending.
//
// Both are GET, because neither a share target nor a bookmarklet can set a
// header — which is also why the write token cannot protect them. See
// captureAccessAllowed.

// urlInText finds the first http(s) URL inside a string. Android's share sheet
// sends "Some title https://example.com/x" about as often as it fills in `url`.
var urlInText = regexp.MustCompile(`https?://[^\s<>"']+`)

// firstHTTPURL returns the first usable http(s) URL among the candidates, in the
// order given. Each candidate is tried whole first — a bare URL is the common
// case — and then scanned for one inside a sentence.
func firstHTTPURL(candidates ...string) string {
	for _, candidate := range candidates {
		trimmed := strings.TrimSpace(candidate)
		if trimmed == "" {
			continue
		}
		if isHTTPURL(trimmed) {
			return trimmed
		}
		if found := urlInText.FindString(trimmed); found != "" {
			// Trailing punctuation belongs to the sentence, not to the URL.
			found = trimURLPunctuation(found)
			if isHTTPURL(found) {
				return found
			}
		}
	}
	return ""
}

// trimURLPunctuation cuts sentence punctuation off the end. A closing bracket
// stays when the URL opens it, as in /wiki/Mercury_(planet).
func trimURLPunctuation(found string) string {
	for found != "" {
		last := found[len(found)-1:]
		switch {
		case strings.Contains(".,;:!?\"'", last):
		case last == ")" && strings.Count(found, ")") > strings.Count(found, "("):
		case last == "]" && strings.Count(found, "]") > strings.Count(found, "["):
		case last == "}" && strings.Count(found, "}") > strings.Count(found, "{"):
		default:
			return found
		}
		found = found[:len(found)-1]
	}
	return found
}

func isHTTPURL(candidate string) bool {
	candidate = strings.TrimSpace(candidate)
	// url.Parse accepts spaces in a path: "https://a.example/x read this"
	// would pass whole.
	if strings.IndexFunc(candidate, unicode.IsSpace) >= 0 {
		return false
	}
	parsed, err := url.Parse(candidate)
	if err != nil {
		return false
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return false
	}
	return parsed.Host != ""
}

// titleFromShare works out what to call the link.
//
// The share sheet's `title` is empty as often as not, and `text` is frequently
// "Some title https://…" — so the text with the URL taken out of it is usually
// the better title, and the raw text is never one.
func titleFromShare(title, text, chosenURL string) string {
	t := strings.TrimSpace(title)
	if chosenURL != "" && strings.Contains(t, chosenURL) {
		t = strings.Trim(strings.Replace(t, chosenURL, "", 1), " -–—:|\n\t")
	}
	if t != "" && !isHTTPURL(t) {
		return t
	}
	rest := strings.TrimSpace(strings.Replace(strings.TrimSpace(text), chosenURL, "", 1))
	rest = strings.Trim(rest, " -–—:|\n\t")
	if rest != "" && !isHTTPURL(rest) {
		return rest
	}
	return ""
}

// captureToken is a second, deliberately weaker key for the two capture routes.
//
// A share target and a bookmarklet cannot send a header, so the write token —
// which unlocks every write in the app — cannot guard them without travelling in
// a URL, where it would end up in browser history and in a bookmark. This one
// opens nothing else: worst case, a leaked capture URL lets someone put links in
// an inbox.
func captureToken() string {
	return strings.TrimSpace(os.Getenv("NEXTDASH_CAPTURE_TOKEN"))
}

// captureAccessAllowed decides whether a capture request may write.
//
// With no write token configured — the documented LAN/Tailscale setup — the app
// is already open to whoever can reach it, and capture is no different. With one
// configured, capture needs its own token: silently allowing it would punch a
// hole through the very setting that closed the door.
func captureAccessAllowed(r *http.Request) bool {
	if writeAccessToken() == "" {
		return true
	}
	// Compared in constant time, for the reason tokensMatch gives: `==` stops
	// at the first byte that differs, and how long that took says how much of a
	// guess was right.
	provided := strings.TrimSpace(r.URL.Query().Get("token"))
	capture := captureToken()
	if capture != "" && tokensMatch(provided, capture) {
		return true
	}
	// The write token itself is accepted too, for a script that already has it.
	return provided != "" && tokensMatch(provided, writeAccessToken())
}

// captureToInbox performs the save both routes share.
//
// Deliberately goes through the same store call the API uses, so dedupe, the
// item cap and eviction behave exactly as they do everywhere else — a second
// implementation would be a second set of rules.
func (h *Handlers) captureToInbox(rawURL, title, source, note string, tags []string) (InboxLink, error) {
	if err := h.validateBookmarkURL(rawURL); err != nil {
		return InboxLink{}, fmt.Errorf("invalid URL: %w", err)
	}
	if inboxURLTooLong(rawURL) {
		return InboxLink{}, fmt.Errorf("invalid URL: too long")
	}
	settings := h.store.GetSettings()
	// No cap, as on every other way in (inbox_handlers.go).
	const maxItems = 0
	created, evicted, err := h.store.AddInboxLink(InboxLink{
		URL:    rawURL,
		Title:  title,
		Source: source,
		Note:   note,
		Tags:   tags,
	}, settings.InboxDedupeUrls, maxItems)
	// AddInboxLink hands back what the capacity trim dropped instead of cleaning
	// up itself, because removeUnusedIconFile needs the store lock AddInboxLink
	// still holds. Discarding the slice here stranded one favicon per capture
	// once the inbox was at its cap -- exactly the leak the return value exists
	// to prevent, and which AddInboxItem already handles.
	for _, item := range evicted {
		h.store.removeUnusedIconFile(item.Icon)
	}
	if err == nil {
		// What AddInboxItem does after a save as well: without these a shared
		// link kept the bare domain as its title, with no preview or icon, and
		// was never counted as added while its later promote or delete was.
		h.store.RecordInboxEvent(InboxEvent{
			Type:   inboxEventAdded,
			Source: created.Source,
			AtMs:   created.AddedAt,
		})
		h.enrichInboxPreviewAsync(created.ID, created.URL)
	}
	return created, err
}

// captureTags reads tags=a,b, which may also be repeated. A space inside a tag
// becomes "-", as it does for a tag typed in the app.
func captureTags(values []string) []string {
	var tags []string
	for _, value := range values {
		tags = append(tags, strings.Split(value, ",")...)
	}
	return hyphenNewTags(tags, nil)
}

// ShareTargetCapture handles GET /share — the PWA share target.
func (h *Handlers) ShareTargetCapture(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if !captureAccessAllowed(r) {
		logAuthDenied(r, "capture_token_missing")
		http.Redirect(w, r, "/?captured=denied#inbox", http.StatusSeeOther)
		return
	}

	target := firstHTTPURL(q.Get("url"), q.Get("text"), q.Get("title"))
	if target == "" {
		http.Redirect(w, r, "/?captured=nourl#inbox", http.StatusSeeOther)
		return
	}

	_, err := h.captureToInbox(target, titleFromShare(q.Get("title"), q.Get("text"), target), "share", "", nil)
	switch {
	case err == nil:
		http.Redirect(w, r, "/?captured=ok#inbox", http.StatusSeeOther)
	case errors.Is(err, ErrInboxDuplicateURL):
		// Already there is a success from the sharer's point of view: the link is
		// in the inbox, which is what they asked for.
		http.Redirect(w, r, "/?captured=duplicate#inbox", http.StatusSeeOther)
	case errors.Is(err, ErrInboxAtCapacity):
		http.Redirect(w, r, "/?captured=full#inbox", http.StatusSeeOther)
	default:
		http.Redirect(w, r, "/?captured=error#inbox", http.StatusSeeOther)
	}
}

// captureResultPage is the one-line answer /add gives a bookmarklet.
var captureResultPage = template.Must(template.New("capture").Parse(`<!doctype html>
<html lang="{{.Lang}}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{.Heading}}</title>
<style>
 :root { color-scheme: light dark; }
 body { font: 16px/1.5 system-ui, sans-serif; margin: 0; display: grid; place-items: center;
        min-height: 100vh; background: Canvas; color: CanvasText; }
 main { max-width: 32rem; padding: 2rem; text-align: center; }
 h1 { font-size: 1.15rem; margin: 0 0 .35rem; }
 p { margin: 0 0 1rem; opacity: .8; word-break: break-word; }
 a { color: inherit; }
 form { margin: 0 0 1rem; }
 button { font: inherit; padding: .35rem .9rem; border-radius: 6px; border: 1px solid currentColor;
          background: transparent; color: inherit; cursor: pointer; }
</style></head>
<body><main>
 <h1>{{.Heading}}</h1>
 <p>{{.Detail}}</p>
 {{- if .SavedURL}}
 <p><a href="{{.SavedURL}}" rel="noopener noreferrer">{{.SavedLabel}}</a></p>
 {{- end}}
 {{- if .UndoToken}}
 <form method="post" action="/add/undo"><input type="hidden" name="undo" value="{{.UndoToken}}"><button type="submit">{{.UndoLabel}}</button></form>
 {{- end}}
 <p><a href="/#inbox">{{.InboxLink}}</a></p>
</main></body></html>`))

type captureResult struct {
	// Lang is the language the strings are in, for the html element.
	Lang    string
	Heading string
	Detail  string
	// InboxLink is the way back, and the only string on this page that is the
	// same whatever happened.
	InboxLink string
	// SavedURL is the address that was just saved, as a link back to it; set
	// only after a save.
	SavedURL   string
	SavedLabel string
	// UndoToken arms "Never mind": a one-time key for removing what was just
	// saved, for a short while (share_capture_undo.go).
	UndoToken string
	UndoLabel string
}

/*
writeCaptureResult answers the bookmarklet with a page.

This is the one surface the reader meets that no script ever touches -- the
bookmarklet lands here and there is nothing to fetch a locale file -- so the
strings are read on the server instead. It was English whatever the install was
set to, in a product that holds six locales in exact parity, and it is also the
only place a capture failure is explained.
*/
func (h *Handlers) writeCaptureResult(w http.ResponseWriter, status int, result captureResult) {
	result.InboxLink = h.text("others.captureOpenInbox", "Open the inbox")
	if result.SavedURL != "" {
		result.SavedLabel = h.text("others.captureBackToPage", "Back to the page")
	}
	if result.UndoToken != "" {
		result.UndoLabel = h.text("others.captureUndo", "Never mind")
	}
	result.Lang = strings.TrimSpace(h.store.GetSettings().Language)
	if result.Lang == "" {
		result.Lang = "en"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = captureResultPage.Execute(w, result)
}

// AddCapture handles GET /add — the bookmarklet and script route.
func (h *Handlers) AddCapture(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if !captureAccessAllowed(r) {
		logAuthDenied(r, "capture_token_missing")
		h.writeCaptureResult(w, http.StatusUnauthorized, captureResult{
			Heading: h.text("others.captureDeniedHeading", "Not saved"),
			Detail: h.text("others.captureDeniedDetail",
				"This nextDash needs a capture token. Add ?token=… to the bookmarklet."),
		})
		return
	}

	target := firstHTTPURL(q.Get("url"), q.Get("text"), q.Get("title"))
	if target == "" {
		h.writeCaptureResult(w, http.StatusBadRequest, captureResult{
			Heading: h.text("others.captureNoUrlHeading", "Nothing to save"),
			Detail:  h.text("others.captureNoUrlDetail", "No web address was found in what was sent."),
		})
		return
	}

	title := titleFromShare(q.Get("title"), q.Get("text"), target)

	// Why a page= was not followed. The link still goes to the inbox: a capture
	// that is refused is a link lost.
	var pageRefusal string
	if page := strings.TrimSpace(q.Get("page")); page != "" {
		pageID, reason := h.capturePage(r, page)
		if reason == "" {
			h.captureToPage(w, r, pageID, target, title,
				strings.TrimSpace(q.Get("note")), captureTags(q["tags"]))
			return
		}
		pageRefusal = reason
	}

	created, err := h.captureToInbox(target, title, "capture",
		strings.TrimSpace(q.Get("note")), captureTags(q["tags"]))
	switch {
	case err == nil:
		name := created.Title
		if strings.TrimSpace(name) == "" {
			name = created.URL
		}
		h.writeCaptureResult(w, http.StatusOK, captureResult{
			Heading:   h.text("others.captureSavedHeading", "Saved to the inbox"),
			Detail:    strings.TrimSpace(name + " " + pageRefusal),
			SavedURL:  created.URL,
			UndoToken: captureUndos.armInbox(created.ID, name),
		})
	case errors.Is(err, ErrInboxDuplicateURL):
		h.writeCaptureResult(w, http.StatusOK, captureResult{
			Heading: h.text("others.captureDuplicateHeading", "Already in the inbox"),
			Detail:  strings.TrimSpace(target + " " + pageRefusal),
		})
	case errors.Is(err, ErrInboxAtCapacity):
		h.writeCaptureResult(w, http.StatusConflict, captureResult{
			Heading: h.text("others.captureFullHeading", "Inbox is full"),
			Detail:  h.text("others.captureFullDetail", "Clear some links and try again."),
		})
	default:
		// Said here, because the page no longer says it. Dropping err.Error()
		// from the answer must not drop the reason altogether.
		logWarn(logComponentMutate, "a captured link could not be saved (%v)", err)
		h.writeCaptureResult(w, http.StatusInternalServerError, captureResult{
			Heading: h.text("others.captureFailedHeading", "Could not save"),
			// The reason, not the error: err.Error() put internal text on a page
			// anyone with the bookmarklet can reach, and said nothing a reader
			// could act on. The log still carries the detail.
			Detail: h.text("others.captureFailedDetail",
				"The link could not be saved. Try again, or open the inbox to check."),
		})
	}
}

// capturePage answers which page page= means, as a number or a name, or why the
// link cannot go there.
//
// Saving to a page puts something on the dashboard, which the capture token was
// never allowed to do: it takes the setting, and the write token when one is set.
func (h *Handlers) capturePage(r *http.Request, wanted string) (int, string) {
	if !h.store.GetSettings().CaptureToPage {
		return 0, h.text("others.capturePageOff", "Saving to a page is switched off.")
	}
	if write := writeAccessToken(); write != "" && !tokensMatch(strings.TrimSpace(r.URL.Query().Get("token")), write) {
		return 0, h.text("others.capturePageNeedsWriteToken", "Saving to a page needs the write token.")
	}
	pages := h.store.GetPages()
	if id, err := strconv.Atoi(wanted); err == nil {
		for _, page := range pages {
			if page.ID == id {
				return id, ""
			}
		}
	}
	for _, page := range pages {
		if strings.EqualFold(strings.TrimSpace(page.Name), wanted) {
			return page.ID, ""
		}
	}
	return 0, h.text("others.capturePageUnknown", "There is no such page.")
}

// captureToPage saves a captured link as a bookmark, without a category.
func (h *Handlers) captureToPage(w http.ResponseWriter, r *http.Request, pageID int, rawURL, title, note string, tags []string) {
	fail := func(err error) {
		logWarn(logComponentMutate, "a captured link could not be saved to page %d (%v)", pageID, err)
		h.writeCaptureResult(w, http.StatusInternalServerError, captureResult{
			Heading: h.text("others.captureFailedHeading", "Could not save"),
			Detail: h.text("others.captureFailedDetail",
				"The link could not be saved. Try again, or open the inbox to check."),
		})
	}
	if err := h.validateBookmarkURL(rawURL); err != nil || inboxURLTooLong(rawURL) {
		h.writeCaptureResult(w, http.StatusBadRequest, captureResult{
			Heading: h.text("others.captureFailedHeading", "Could not save"),
			Detail:  h.text("others.captureNoUrlDetail", "No web address was found in what was sent."),
		})
		return
	}
	already := func(onPage int) {
		h.writeCaptureResult(w, http.StatusOK, captureResult{
			Heading: h.text("others.captureAlreadyBookmarkHeading", "Already a bookmark"),
			Detail:  pageNameForID(h.store, onPage),
		})
	}
	// Anywhere, not only on this page: nobody is there to ask whether a second
	// copy is meant.
	if existing := findBookmarkByURLKey(h.store, canonicalBookmarkURLKey(rawURL)); existing != nil {
		already(existing.PageID)
		return
	}
	bookmark := Bookmark{
		Name:      truncateRunes(title, bookmarkNameMaxLength),
		URL:       rawURL,
		Note:      truncateRunes(note, bookmarkNoteMaxLength),
		Tags:      tags,
		CreatedAt: time.Now().UnixMilli(),
	}
	if bookmark.Name == "" {
		bookmark.Name = inboxDomainFromURL(rawURL)
	}
	if bookmark.Name == "" {
		bookmark.Name = truncateRunes(rawURL, bookmarkNameMaxLength)
	}
	trimBookmarkTextFields(&bookmark)
	err := h.store.AddBookmarkToPage(pageID, bookmark)
	if errors.Is(err, ErrBookmarkDuplicateURL) {
		already(pageID)
		return
	}
	if err != nil {
		fail(err)
		return
	}
	bookmark.PageID = pageID
	logBookmarkAdd(bookmark, r)
	h.archiveNewBookmark(bookmark.URL)
	h.writeCaptureResult(w, http.StatusOK, captureResult{
		Heading:   h.text("others.captureSavedPageHeading", "Saved as a bookmark"),
		Detail:    bookmark.Name + " · " + pageNameForID(h.store, pageID),
		SavedURL:  bookmark.URL,
		UndoToken: captureUndos.armBookmark(pageID, bookmark.URL, bookmark.CreatedAt, bookmark.Name),
	})
}
