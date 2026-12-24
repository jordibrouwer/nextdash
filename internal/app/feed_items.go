package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	htmlpkg "html"
	"regexp"
	"sort"
	"strings"

	xhtml "golang.org/x/net/html"
	neturl "net/url"
)

/*
FeedItem is one entry of a watched feed, kept so it can be read on the
dashboard. Fresh keeps timestamps only; a watch keeps the words.
*/
type FeedItem struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Link        string `json:"link,omitempty"`
	Summary     string `json:"summary,omitempty"`
	Image       string `json:"image,omitempty"`
	ImageSource string `json:"imageSource,omitempty"`
	PublishedAt int64  `json:"publishedAt,omitempty"`
	FoundAt     int64  `json:"foundAt,omitempty"`
	// MarkedRead and MarkedAt are the reader's own mark on this item; it wins
	// over the bookmark's read time only when it is the more recent of the two.
	MarkedRead bool  `json:"markedRead,omitempty"`
	MarkedAt   int64 `json:"markedAt,omitempty"`
	// ReadCounted is set once the item's read has been counted in the feed
	// statistics (feed_stats.go), so reading it again never counts twice.
	ReadCounted bool `json:"readCounted,omitempty"`
}

// parseWatchedFeed is parseFeedItems for a feed that is watched: one with
// nothing in it (a new blog, a release feed before its first release) is a feed
// with no news, not a failure.
func parseWatchedFeed(body []byte, baseURL string) (string, []FeedItem, error) {
	title, items, err := parseFeedItems(body, baseURL)
	if errors.Is(err, errFeedNoEntries) && (isJSONFeed(body) || isFeedDocument(body)) {
		return title, nil, nil
	}
	return title, items, err
}

var errFeedNoEntries = errors.New("that address did not answer with a feed")

// parseFeedItems reads every entry of an RSS, Atom or RSS 1.0 body, newest
// first. Entries without a date keep document order after the dated ones.
// Summary is sanitised but not cut: callers that store it cut it.
func parseFeedItems(body []byte, baseURL string) (string, []FeedItem, error) {
	if isJSONFeed(body) {
		return parseJSONFeedItems(body, baseURL)
	}
	var doc feedSourceDoc
	if err := decodeCappedFeedXML(body, &doc, feedMaxBytes, feedDiscoverMaxBytes); err != nil {
		return "", nil, err
	}
	entries := doc.entries()
	title := strings.TrimSpace(doc.Title)
	if title == "" {
		title = strings.TrimSpace(doc.AtomTitle)
	}
	if len(entries) == 0 {
		return title, nil, errFeedNoEntries
	}

	items := make([]FeedItem, 0, len(entries))
	for _, e := range entries {
		link := resolveFeedURL(baseURL, e.url())
		content := feedEntryContent(e)
		imageBase := link
		if imageBase == "" {
			imageBase = baseURL
		}
		item := FeedItem{
			ID:          feedItemID(e),
			Title:       e.title(),
			Link:        link,
			Summary:     sanitizeFeedHTML(content, 0),
			ImageSource: resolveFeedURL(imageBase, feedEntryImage(e, content)),
			PublishedAt: e.publishedAt(),
		}
		if item.Title == "" && item.Link == "" && item.Summary == "" {
			continue
		}
		if item.Title == "" {
			item.Title = item.Link
		}
		items = append(items, item)
	}
	if len(items) == 0 {
		return title, nil, errFeedNoEntries
	}
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i].PublishedAt, items[j].PublishedAt
		if a == 0 || b == 0 {
			return a != 0 && b == 0
		}
		return a > b
	})
	return title, items, nil
}

// feedEntryContent prefers the fullest text the entry carries.
func feedEntryContent(e feedSourceEntry) string {
	for _, s := range []string{e.Encoded, e.Content, e.Description, e.Summary} {
		if strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

// feedItemID identifies an entry across polls: its guid, else Atom id, else
// link, else a hash of title and date. The title as written: a change in how it
// is read must not make every old entry new.
func feedItemID(e feedSourceEntry) string {
	if v := strings.TrimSpace(e.GUID); v != "" {
		return v
	}
	if v := strings.TrimSpace(e.ID); v != "" {
		return v
	}
	if v := e.url(); v != "" {
		return v
	}
	sum := sha256.Sum256([]byte(strings.TrimSpace(e.ownTitle().Text) + "|" + e.Published + e.PubDate + e.Updated + e.Date))
	return hex.EncodeToString(sum[:])[:16]
}

var feedImgSrcPattern = regexp.MustCompile(`(?is)<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']`)

// feedEntryImage returns the entry's picture, from the most deliberate source
// to the least: an image enclosure, media:content, media:thumbnail, and last
// the first <img> in the entry's own markup.
func feedEntryImage(e feedSourceEntry, contentHTML string) string {
	for _, enc := range e.Enclosures {
		if strings.HasPrefix(strings.ToLower(enc.Type), "image/") && strings.TrimSpace(enc.URL) != "" {
			return strings.TrimSpace(enc.URL)
		}
	}
	isImage := func(m feedMedia) bool {
		return strings.EqualFold(m.Medium, "image") || strings.HasPrefix(strings.ToLower(m.Type), "image/")
	}
	for _, m := range e.MediaContent {
		if isImage(m) && strings.TrimSpace(m.URL) != "" {
			return strings.TrimSpace(m.URL)
		}
	}
	for _, m := range e.MediaThumbs {
		if strings.TrimSpace(m.URL) != "" {
			return strings.TrimSpace(m.URL)
		}
	}
	for _, g := range e.MediaGroups {
		for _, m := range g.Content {
			if isImage(m) && strings.TrimSpace(m.URL) != "" {
				return strings.TrimSpace(m.URL)
			}
		}
	}
	if m := feedImgSrcPattern.FindStringSubmatch(contentHTML); m != nil {
		return strings.TrimSpace(xhtml.UnescapeString(m[1]))
	}
	return ""
}

// resolveFeedURL makes raw absolute against base. It returns "" for anything
// that is not http(s) once resolved.
func resolveFeedURL(base, raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := neturl.Parse(raw)
	if err != nil {
		return ""
	}
	if !u.IsAbs() {
		b, err := neturl.Parse(base)
		if err != nil || !b.IsAbs() {
			return ""
		}
		u = b.ResolveReference(u)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return ""
	}
	return u.String()
}

// jsonFeedDoc is the part of a JSON Feed 1.0 or 1.1 document the watch reads.
type jsonFeedDoc struct {
	Version string         `json:"version"`
	Title   string         `json:"title"`
	Items   []jsonFeedItem `json:"items"`
}

type jsonFeedItem struct {
	ID            jsonFeedID `json:"id"`
	URL           string     `json:"url"`
	ExternalURL   string     `json:"external_url"`
	Title         string     `json:"title"`
	ContentHTML   string     `json:"content_html"`
	ContentText   string     `json:"content_text"`
	Summary       string     `json:"summary"`
	Image         string     `json:"image"`
	BannerImage   string     `json:"banner_image"`
	DatePublished string     `json:"date_published"`
	DateModified  string     `json:"date_modified"`
}

// jsonFeedID is an item's id: a string by the letter of the format, a number in
// feeds that take it from a database.
type jsonFeedID string

func (id *jsonFeedID) UnmarshalJSON(raw []byte) error {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		*id = jsonFeedID(text)
		return nil
	}
	var number json.Number
	if json.Unmarshal(raw, &number) == nil {
		*id = jsonFeedID(number.String())
	}
	return nil
}

// decodeCutJSONFeed reads a body cut off at the read cap: every item that is
// whole, as decodeCappedFeedXML does for XML.
func decodeCutJSONFeed(body []byte, doc *jsonFeedDoc) bool {
	*doc = jsonFeedDoc{}
	dec := json.NewDecoder(bytes.NewReader(body))
	if _, err := dec.Token(); err != nil {
		return false
	}
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			break
		}
		switch key {
		case "title":
			err = dec.Decode(&doc.Title)
		case "items":
			if _, err = dec.Token(); err != nil {
				break
			}
			for err == nil && dec.More() {
				var item jsonFeedItem
				if err = dec.Decode(&item); err == nil {
					doc.Items = append(doc.Items, item)
				}
			}
			if err == nil {
				_, err = dec.Token()
			}
		default:
			var skip json.RawMessage
			err = dec.Decode(&skip)
		}
		if err != nil {
			break
		}
	}
	return len(doc.Items) > 0
}

const jsonFeedVersionPrefix = "https://jsonfeed.org/version/1"

// isJSONFeed reports whether body is a JSON object that declares itself a
// JSON Feed. A cheap check on the first bytes keeps XML bodies off the decoder.
func isJSONFeed(body []byte) bool {
	trimmed := bytes.TrimLeft(body, " \t\r\n\xef\xbb\xbf")
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return false
	}
	// Key by key, so a body cut off at the read cap still says what it is.
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	if _, err := dec.Token(); err != nil {
		return false
	}
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			return false
		}
		if key == "version" {
			var version string
			return dec.Decode(&version) == nil && strings.HasPrefix(version, jsonFeedVersionPrefix)
		}
		var skip json.RawMessage
		if dec.Decode(&skip) != nil {
			return false
		}
	}
	return false
}

// parseJSONFeedItems reads a JSON Feed the way parseFeedItems reads XML: the
// same sanitiser, the same http(s)-only links and pictures, newest first.
func parseJSONFeedItems(body []byte, baseURL string) (string, []FeedItem, error) {
	var doc jsonFeedDoc
	trimmed := bytes.TrimLeft(body, " \t\r\n\xef\xbb\xbf")
	if err := json.Unmarshal(trimmed, &doc); err != nil {
		cut := len(body) == feedMaxBytes || len(body) == feedDiscoverMaxBytes
		if !cut || !decodeCutJSONFeed(trimmed, &doc) {
			return "", nil, err
		}
	}
	title := strings.TrimSpace(doc.Title)
	items := make([]FeedItem, 0, len(doc.Items))
	for _, e := range doc.Items {
		link := resolveFeedURL(baseURL, e.URL)
		if link == "" {
			link = resolveFeedURL(baseURL, e.ExternalURL)
		}
		content := e.ContentHTML
		if strings.TrimSpace(content) == "" {
			content = jsonFeedTextToHTML(e.ContentText)
		}
		if strings.TrimSpace(content) == "" {
			content = htmlpkg.EscapeString(strings.TrimSpace(e.Summary))
		}
		imageBase := link
		if imageBase == "" {
			imageBase = baseURL
		}
		image := strings.TrimSpace(e.Image)
		if image == "" {
			image = strings.TrimSpace(e.BannerImage)
		}
		itemTitle := strings.TrimSpace(e.Title)
		if itemTitle == "" {
			itemTitle = jsonFeedFirstLine(e.ContentText)
		}
		id := strings.TrimSpace(string(e.ID))
		if id == "" {
			id = strings.TrimSpace(e.URL)
		}
		published := parseFeedTime(e.DatePublished)
		if published == 0 {
			published = parseFeedTime(e.DateModified)
		}
		if id == "" {
			sum := sha256.Sum256([]byte(itemTitle + "|" + e.DatePublished + e.DateModified))
			id = hex.EncodeToString(sum[:])[:16]
		}
		item := FeedItem{
			ID:          id,
			Title:       itemTitle,
			Link:        link,
			Summary:     sanitizeFeedHTML(content, 0),
			ImageSource: resolveFeedURL(imageBase, image),
			PublishedAt: published,
		}
		if item.Title == "" && item.Link == "" && item.Summary == "" {
			continue
		}
		if item.Title == "" {
			item.Title = item.Link
		}
		items = append(items, item)
	}
	if len(items) == 0 {
		return title, nil, errFeedNoEntries
	}
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i].PublishedAt, items[j].PublishedAt
		if a == 0 || b == 0 {
			return a != 0 && b == 0
		}
		return a > b
	})
	return title, items, nil
}

// jsonFeedTextToHTML turns plain text into escaped paragraphs, one per blank
// line, so markup in the text is shown and never run.
func jsonFeedTextToHTML(text string) string {
	text = strings.ReplaceAll(strings.TrimSpace(text), "\r\n", "\n")
	if text == "" {
		return ""
	}
	var b strings.Builder
	for _, para := range strings.Split(text, "\n\n") {
		para = strings.TrimSpace(para)
		if para == "" {
			continue
		}
		b.WriteString("<p>" + htmlpkg.EscapeString(para) + "</p>")
	}
	return b.String()
}

// jsonFeedFirstLine is the title of an entry that has none: the first line of
// its text, cut at 120 runes.
func jsonFeedFirstLine(text string) string {
	line := strings.TrimSpace(strings.SplitN(strings.TrimSpace(text), "\n", 2)[0])
	if r := []rune(line); len(r) > 120 {
		line = strings.TrimSpace(string(r[:120])) + "…"
	}
	return line
}
