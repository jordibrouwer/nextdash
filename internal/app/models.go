package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var ErrBookmarkNotFound = errors.New("bookmark not found")

// ErrCategoriesStillReferenced is returned by SaveCategoriesByPage when the
// caller submits an empty category list while bookmarks on the page still
// reference one. Saving is refused rather than silently ignored, so a client
// that really means to clear every category (moving those bookmarks to
// uncategorized) gets a signal instead of a 200 that changed nothing.
var ErrCategoriesStillReferenced = errors.New("categories still referenced by bookmarks")

type Bookmark struct {
	Name     string `json:"name"`
	URL      string `json:"url"`
	PageID   int    `json:"pageId,omitempty"`
	Shortcut string `json:"shortcut"`
	Category string `json:"category"`
	Pinned   bool   `json:"pinned,omitempty"`
	// Featured draws the bookmark as a wide card at the top of its category.
	// One per category: enforceOneFeatured settles it on every write.
	Featured bool `json:"featured,omitempty"`
	// PinnedUntil is when a pin ends (unix ms; 0 is until unpinned). Past it the
	// bookmark reads as not pinned (expireBookmarkPins) and the next write
	// stores it that way.
	PinnedUntil int64  `json:"pinnedUntil,omitempty"`
	CheckStatus bool   `json:"checkStatus"`
	Icon        string `json:"icon"`
	// IconMode is how a bookmark without an icon of its own is drawn: empty
	// for automatic (the app's set icon, else a fetched favicon), "letter" for
	// the letter tile and nothing fetched. An icon of its own always wins, so
	// setting one clears this (normalizeBookmarkIconMode).
	IconMode string `json:"iconMode,omitempty"`
	// IconFetched marks an icon the server fetched by itself. Such an icon is
	// not part of what a person put on the page: it does not move the page
	// revision or count as an edit, and a save that never saw it keeps it.
	IconFetched bool  `json:"iconFetched,omitempty"`
	CreatedAt   int64 `json:"createdAt,omitempty"` // Timestamp when bookmark was created
	// UpdatedAt records the last change to a bookmark's own content — name, URL,
	// category, tags and the like. It is deliberately not touched by the health
	// monitor or by opening a bookmark: LastChecked and LastOpened already carry
	// those, and letting them bump this would leave every monitored bookmark
	// permanently reading "changed a minute ago". See bookmarkContentFingerprint.
	UpdatedAt   int64  `json:"updatedAt,omitempty"`
	LastOpened  int64  `json:"lastOpened,omitempty"`
	LastChecked int64  `json:"lastChecked,omitempty"`
	LastError   string `json:"lastError,omitempty"`
	OpenCount   int    `json:"openCount,omitempty"` // Analytics: track opens
	// OpenLog holds when the recent opens happened (unix ms, oldest first),
	// for the Usage tab; bounded by pruneOpenLog.
	OpenLog      []int64  `json:"openLog,omitempty"`
	PreviewTitle string   `json:"previewTitle,omitempty"` // Preview metadata
	PreviewDesc  string   `json:"previewDesc,omitempty"`  // Preview description
	PreviewImage string   `json:"previewImage,omitempty"` // Preview image URL
	Note         string   `json:"note,omitempty"`         // User note for bookmark
	Tags         []string `json:"tags,omitempty"`
	// Example marks a link a fresh install put there (the seed, or a
	// ready-made page from the start guide) that nobody has opened, edited or
	// moved yet. Written by the server alone; see bookmark_example.go.
	Example bool `json:"example,omitempty"`
	// RemindAt is when to remind the reader of this link (unix ms; 0 is no
	// reminder). Set from the dashboard like any other field of the row.
	RemindAt int64 `json:"remindAt,omitempty"`
	// RemindSentAt is when the push for RemindAt went out (unix ms). Written by
	// the server alone, and put back to 0 whenever RemindAt changes, so a
	// reminder pushed once is not pushed again and a postponed one is.
	RemindSentAt int64 `json:"remindSentAt,omitempty"`
	// Monitor opts a bookmark into uptime monitoring: a separate, faster tier than
	// CheckStatus. Monitored bookmarks are pinged on their own interval and are the
	// only ones that accumulate sample history (see health_history.go), so enabling
	// it for everything would bloat the history file for no benefit.
	Monitor                bool `json:"monitor,omitempty"`
	MonitorIntervalMinutes int  `json:"monitorIntervalMinutes,omitempty"` // 5..1440, 0 = use default
	// Checks are the network checks (TCP, ping, ...) on this bookmark. Written by
	// the server alone: a page save carries them over from the stored row and a
	// PATCH never sets them (see carryServerOwnedBookmarkFields).
	Checks []NetCheck `json:"checks,omitempty"`
	// ExpectText is a string the page must contain to count as healthy. A page
	// that answers 200 while showing "database connection failed" is up by every
	// other measure, and this is the only way to say otherwise.
	//
	// Empty means no content check, which is the default and costs nothing: the
	// body is only read when this is set, so bookmarks without it never pay for
	// the feature.
	ExpectText string `json:"expectText,omitempty"`
	// ExpectTextAbsent inverts the test — healthy when the string is *missing*,
	// for catching an error banner rather than confirming a good page.
	ExpectTextAbsent bool `json:"expectTextAbsent,omitempty"`
	// ExpectStatus narrows what counts as reachable, as a comma-separated list of
	// codes and ranges ("200", "200-299", "200,301,401"). Empty keeps the default
	// rule in httpStatusReachable, which treats anything under 500 as up — right
	// for bookmarks generally, but unable to tell an endpoint that *should* return
	// 401 from one that just started to.
	ExpectStatus string `json:"expectStatus,omitempty"`
	/*
	 * CheckURL is what to request instead of the bookmark's own address.
	 *
	 * A self-hosted service is bookmarked at its web interface, which answers
	 * 401 to anyone not logged in; the same service usually offers a /ping or
	 * /health endpoint that answers 200 to nobody in particular. Without this
	 * the only way to stop such a bookmark reading as broken is to stop
	 * monitoring it -- which is exactly the bookmark worth monitoring.
	 *
	 * Empty means the bookmark's own URL, which is what every existing
	 * bookmark does and keeps doing.
	 */
	CheckURL string `json:"checkUrl,omitempty"`
	/*
	 * CredentialID names an entry in health-credentials.json to send with the
	 * check -- an API key header, or a username and password.
	 *
	 * An id rather than the secret itself: bookmarks-N.json is in the backup
	 * allowlist and in every export, so a key stored here would travel in a ZIP
	 * to wherever that backup goes. The id is meaningless without the file it
	 * points at, and that file is deliberately not backed up.
	 */
	CredentialID string `json:"credentialId,omitempty"`
	/*
	 * AllowInsecureTLS accepts a certificate the machine does not trust, for
	 * this bookmark only.
	 *
	 * A service on a home network commonly has a self-signed certificate, and
	 * the check then fails on the certificate rather than on the service --
	 * indistinguishable, on the row, from being down. Per bookmark and never
	 * global: someone who accepts their own NAS's certificate has not said
	 * anything about the rest of the web.
	 */
	AllowInsecureTLS bool `json:"allowInsecureTls,omitempty"`
	// WatchDrift opts a monitored bookmark into rot detection: where the check
	// lands after redirects, what the page is titled, and roughly what it says.
	// Off by default and separate from the expectations above, because it reads
	// the page body — the one part of a check that costs real bandwidth.
	WatchDrift bool `json:"watchDrift,omitempty"`
	// The baseline the drift checks compare against, recorded on the first check
	// after WatchDrift is switched on. Empty means "no baseline yet", which reads
	// as unknown rather than as drift.
	DriftURL string `json:"driftUrl,omitempty"`
	// BrokenSince is when the current run of failures started, kept across
	// checks so a link that died months ago does not read like one that broke
	// this morning. Cleared the moment a check succeeds, so it is always "how
	// long has it been failing", never "when did it last fail".
	BrokenSince int64 `json:"brokenSince,omitempty"`
	/*
	 * ArchiveDiedAt is when the web lost the page, as the Wayback index sees it
	 * -- the first capture after the last one that answered 200.
	 *
	 * A different fact from BrokenSince, which is when *this install* started
	 * seeing failures. A bookmark added last week to a page that died in 2019
	 * has a BrokenSince of last week and an ArchiveDiedAt of 2019, and only the
	 * second one tells the reader what actually happened.
	 *
	 * Stored on the bookmark rather than fetched on demand because the preview
	 * card is drawn from memory and never makes a request: hovering a row has
	 * to stay free.
	 */
	ArchiveDiedAt int64 `json:"archiveDiedAt,omitempty"`
	// ArchiveSnapshotURL is the last capture that worked, so a card can offer it
	// without asking the index again.
	ArchiveSnapshotURL string `json:"archiveSnapshotUrl,omitempty"`
	// ArchiveCheckedAt is when the index was last asked, so it is not asked
	// again for every check.
	ArchiveCheckedAt int64 `json:"archiveCheckedAt,omitempty"`
	/*
	 * ArchiveJobID is the receipt for a capture that was asked for.
	 *
	 * Save Page Now answers with a job id and does the work over the following
	 * seconds to minutes, so the id is the only way to find out afterwards
	 * whether the capture happened. Thrown away, as it was at first, the status
	 * route had nothing to look up and a reader had no way to tell a queued
	 * capture from one the archive quietly refused.
	 */
	ArchiveJobID string `json:"archiveJobId,omitempty"`
	// ArchiveJobAt is when that capture was asked for, so a job id that never
	// finished can be recognised as stale rather than pending for ever.
	ArchiveJobAt     int64  `json:"archiveJobAt,omitempty"`
	DriftTitle       string `json:"driftTitle,omitempty"`
	DriftFingerprint string `json:"driftFingerprint,omitempty"`
	// DriftNoticed is what the last check found, as one of the kinds in
	// health_drift.go ("host", "root", "path", "title-parked", "title-changed",
	// "content"). Empty while the page is still recognisably itself.
	DriftNoticed string `json:"driftNoticed,omitempty"`
	DriftSince   int64  `json:"driftSince,omitempty"`
	// DriftReason is the sentence shown on the row — "Now redirects to
	// example.org", "Page title now reads …". Stored rather than re-derived,
	// because the baseline it was computed against is deliberately not updated
	// once drift is found.
	DriftReason string `json:"driftReason,omitempty"`
	// NotifyMuted silences outbound alerts for this one bookmark: it is still
	// checked, still recorded, and still shown as down in the view — only the
	// webhook and browser push are held back.
	//
	// Deliberately phrased as "muted" rather than "notify enabled". The notifying
	// default is on, and a bool with omitempty drops its false value from the
	// JSON entirely — so an "enabled" field would read back as false for every
	// bookmark saved before this existed and silently mute the whole collection.
	// Muted-by-absence is the migration-free direction.
	NotifyMuted bool `json:"notifyMuted,omitempty"`
	// DependsOn is the URL key of the monitored bookmark this one runs on: while
	// that one is down, this one sends no alert of its own (health_depends.go).
	DependsOn string `json:"dependsOn,omitempty"`
	/*
	 * HealthIgnored is the health conditions this bookmark has been told to stop
	 * reporting -- an archive page that is allowed to be stale, a link behind a
	 * bot wall that will always read broken.
	 *
	 * Per condition rather than per bookmark, because "leave this one alone"
	 * about being unopened must not also silence it the year it dies. Each entry
	 * carries an expiry: zero means for good, a timestamp means snoozed until
	 * then and the condition comes back on its own.
	 */
	HealthIgnored []HealthIgnore `json:"healthIgnored,omitempty"`
	// CertHost is the hostname a check's TLS handshake was actually served for,
	// which after a redirect can differ from this bookmark's own URL. Certificates
	// are stored per host, not per bookmark (health_cert.go), so the report needs
	// this to look one up under the right key instead of guessing from URL.
	CertHost string `json:"certHost,omitempty"`
	// CertPort is the port that was on, when it is not 443 (health_https_upgrade.go).
	CertPort string `json:"certPort,omitempty"`
}

/*
HealthIgnore silences one health condition on one bookmark.

Until is Unix milliseconds and zero means no end: "ignore" and "snooze" are the
same record with and without a date, so the report answers one question — is
this condition muted right now — instead of two.
*/
type HealthIgnore struct {
	Flag  string `json:"flag"`
	Until int64  `json:"until,omitempty"`
}

/*
knownHealthFlags is every condition a bookmark can be told to ignore.

The health report builds these names, the view filters by them and this list
validates what a client may send, so a condition added there and forgotten here
would be silently unignorable. "healthy" is not among them: it is the absence of
a problem, and nothing is served by hiding it.
*/
var knownHealthFlags = map[string]bool{
	"broken":            true,
	"content":           true,
	"duplicate":         true,
	"shortcut-conflict": true,
	"orphaned-category": true,
	"unchecked":         true,
	"stale":             true,
	"unused":            true,
	"missing-preview":   true,
	"drift":             true,
}

/*
normalizeHealthIgnores keeps what a client sent that means something.

Unknown flags are dropped rather than stored: a typo would otherwise sit in the
file forever, hiding nothing and explaining nothing. Expired entries go too --
a snooze that has run out is not a record worth keeping, and dropping it here is
what makes "it comes back on its own" true in the file as well as on screen.
The result is sorted so two identical sets compare equal in a diff and in a test.
*/
func normalizeHealthIgnores(entries []HealthIgnore, now time.Time) []HealthIgnore {
	if len(entries) == 0 {
		return nil
	}
	nowMs := now.UnixMilli()
	seen := make(map[string]HealthIgnore, len(entries))
	for _, entry := range entries {
		flag := strings.ToLower(strings.TrimSpace(entry.Flag))
		if !knownHealthFlags[flag] {
			continue
		}
		if entry.Until > 0 && entry.Until <= nowMs {
			continue
		}
		// The longer of two entries for one flag wins, and "for good" beats any
		// date: asking twice should never shorten what was already asked for.
		if existing, ok := seen[flag]; ok {
			if existing.Until == 0 || (entry.Until != 0 && entry.Until <= existing.Until) {
				continue
			}
		}
		seen[flag] = HealthIgnore{Flag: flag, Until: entry.Until}
	}
	if len(seen) == 0 {
		return nil
	}
	out := make([]HealthIgnore, 0, len(seen))
	for _, entry := range seen {
		out = append(out, entry)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Flag < out[j].Flag })
	return out
}

/** healthIgnoreSet answers "is this condition muted right now" in constant time. */
func healthIgnoreSet(entries []HealthIgnore, now time.Time) map[string]HealthIgnore {
	active := map[string]HealthIgnore{}
	nowMs := now.UnixMilli()
	for _, entry := range entries {
		flag := strings.ToLower(strings.TrimSpace(entry.Flag))
		if !knownHealthFlags[flag] {
			continue
		}
		if entry.Until > 0 && entry.Until <= nowMs {
			continue
		}
		active[flag] = HealthIgnore{Flag: flag, Until: entry.Until}
	}
	return active
}

// The finder a fresh install ships with, and the one existing installs gain
// once. The source parameter is how Brave attributes traffic from here; it
// carries nothing about the reader.
const braveSearchFinderURL = "https://search.brave.com/search?q=%s&source=nextdash"

// Matched on the host rather than the whole URL: someone who added Brave
// themselves will have their own parameters, casing and shortcut, and that
// entry is theirs to keep.
func hasBraveSearchFinder(finders []Finder) bool {
	for _, f := range finders {
		if strings.Contains(strings.ToLower(f.SearchUrl), "search.brave.com") {
			return true
		}
	}
	return false
}

type Finder struct {
	ID        string   `json:"id,omitempty"`
	Name      string   `json:"name"`
	SearchUrl string   `json:"searchUrl"`
	Shortcut  string   `json:"shortcut"`
	Tags      []string `json:"tags,omitempty"`
	UseCount  int      `json:"useCount,omitempty"`
	LastUsed  int64    `json:"lastUsed,omitempty"`
}

type CollectionRule struct {
	// "tag", "category", "shortcut", plus the ones that are a question on
	// their own: "pinned", "untagged", "notOpenedDays", "changedDays".
	Field    string `json:"field"`
	Operator string `json:"operator"` // "includes", "excludes"
	Value    string `json:"value"`
}

type Collection struct {
	ID    string           `json:"id"`
	Name  string           `json:"name"`
	Icon  string           `json:"icon,omitempty"`
	Logic string           `json:"logic"` // "and" | "or"
	Rules []CollectionRule `json:"rules"`
	// PageIds lists the pages the collection is shown on, like the built-in
	// collections' smart*PageIds; empty or missing is every page.
	PageIds []int `json:"pageIds,omitempty"`
	// VisibleOn limits the collection to one kind of screen: "desktop" or
	// "mobile". Empty is every screen; see visible_on.go.
	VisibleOn string `json:"visibleOn,omitempty"`
}

/*
TagRule is one thing you wrote down: this pattern means this tag.

Kept beside Collections because it is the same shape of setting -- a small
rule the reader owns -- but it is deliberately not a CollectionRule: a
collection filters a view, and this labels a bookmark.
*/
type TagRule struct {
	// Pattern is a host, or a host and its first path segment.
	Pattern string `json:"pattern"`
	Tag     string `json:"tag"`
}

type Category struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	OriginalID string `json:"originalId,omitempty"` // Track original ID for renames
	Icon       string `json:"icon,omitempty"`       // Custom icon for category
	SortMode   string `json:"sortMode,omitempty"`   // Bookmark sort within category: order, az, opened, added, opens, issues; unknown values read as order
	Spread     bool   `json:"spread,omitempty"`     // May run across several grid columns; how many follows from the item limit
	View       string `json:"view,omitempty"`       // How the bookmarks are drawn: empty is rows, "tiles" is a grid of icons; see category_view.go
	VisibleOn  string `json:"visibleOn,omitempty"`  // Where it shows: empty is every screen, "desktop" or "mobile"; see visible_on.go
	// Dividers are label rows between the bookmarks; see category_dividers.go.
	Dividers []CategoryDivider `json:"dividers,omitempty"`
}

type Page struct {
	ID    int    `json:"id"`              // Numeric ID matching the file number (bookmarks-1.json = id: 1)
	Name  string `json:"name"`            // Editable page name
	Icon  string `json:"icon,omitempty"`  // Optional emoji icon shown in the tab
	Color string `json:"color,omitempty"` // Optional accent color (hex) for the tab indicator
	// Hidden excludes the page from the ordinary page navigation, the page
	// tab strip, and the Config -> Pages list. Used for the single reserved
	// "Unsorted" page (see unsortedPageID) -- everything else about a Hidden
	// page is a normal Page, so Health, search and GetBookmarksByPage all see
	// it exactly as they see any other page.
	Hidden bool `json:"hidden,omitempty"`
}

type PageWithBookmarks struct {
	Page       Page       `json:"page"`
	Categories []Category `json:"categories,omitempty"`
	// Widgets are blocks on this page that hold something other than bookmarks.
	// Beside the categories rather than in a file of their own, because the two
	// share one ordering -- see BlockOrder.
	Widgets []Widget `json:"widgets,omitempty"`
	/*
	 * BlockOrder is the order the dashboard draws blocks in: category ids and
	 * widget ids in one list.
	 *
	 * One list rather than a number on each, because two numbered lists drift
	 * the moment something is inserted between them -- every other number has to
	 * shift, and a single missed write leaves the order scrambled. This is the
	 * same shape `categories` already has, where the array order is the order.
	 *
	 * Absent means "as they come": resolveBlockOrder falls back to the existing
	 * category order, so a file written before this field renders exactly as it
	 * did.
	 */
	BlockOrder []string   `json:"blockOrder,omitempty"`
	Bookmarks  []Bookmark `json:"bookmarks"`
}

type PageOrder struct {
	Order []int `json:"order"` // Array of page IDs in display order
}

type UnraidServer struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	BaseURL     string `json:"baseUrl"`
	InsecureTLS bool   `json:"insecureTls"`
	Enabled     bool   `json:"enabled"`
	Notify      bool   `json:"notify"`
}

type Settings struct {
	CurrentPage                     int    `json:"currentPage"` // Numeric ID of the current page
	Theme                           string `json:"theme"`       // "light" or "dark"
	OpenInNewTab                    bool   `json:"openInNewTab"`
	OpenLinksNewTabMobile           bool   `json:"openLinksNewTabMobile"`
	RestScreenEnabled               bool   `json:"restScreenEnabled"`       // Dim to a clock and the state of the services when nobody is there
	RestScreenMinutes               int    `json:"restScreenMinutes"`       // Idle minutes before it does
	RestScreenAsk                   bool   `json:"restScreenAsk,omitempty"` // An install from before the rest screen: the bell asks once whether it may stay on
	HideToastsMobile                bool   `json:"hideToastsMobile"`
	HideCornerCardsMobile           bool   `json:"hideCornerCardsMobile"`
	MobileHome                      string `json:"mobileHome"`            // What a phone opens on: search (search first) | status (status first)
	ShowFeedWatchIcon               bool   `json:"showFeedWatchIcon"`     // A feed icon on bookmarks whose feed is watched
	FeedWatchOpenOnReturn           bool   `json:"feedWatchOpenOnReturn"` // Coming back to the tab opens the news, on a computer
	ColumnsPerRow                   int    `json:"columnsPerRow"`
	FontSize                        string `json:"fontSize"` // xs, s, sm, m, lg, l, xl (legacy: small/medium/large normalized on load/save)
	ShowTitle                       bool   `json:"showTitle"`
	ShowDate                        bool   `json:"showDate"`
	ShowTime                        bool   `json:"showTime"`
	TimeFormat                      string `json:"timeFormat"`          // 24h or 12h
	DateFormat                      string `json:"dateFormat"`          // Date format: short-slash, short-dash, long-weekday
	ShowWeatherWithDate             bool   `json:"showWeatherWithDate"` // Show weather info next to date
	WeatherSource                   string `json:"weatherSource"`       // manual or browser
	WeatherLocation                 string `json:"weatherLocation"`     // Manual location query (city)
	WeatherMorePlaces               string `json:"weatherMorePlaces"`   // Up to two more places for the weather widget's buttons, separated by ";" (the header keeps WeatherLocation)
	WeatherUnit                     string `json:"weatherUnit"`         // celsius or fahrenheit
	NotesProcessing                 string `json:"notesProcessing"`     // server (default) or client: where notes are parsed and edited
	WeatherRefreshMinutes           int    `json:"weatherRefreshMinutes"`
	ShowConfigButton                bool   `json:"showConfigButton"`
	ShowPagesButton                 bool   `json:"showPagesButton"`
	ShowInboxButton                 bool   `json:"showInboxButton"`
	ShowDashboardButton             bool   `json:"showDashboardButton"`
	ShowSearchButton                bool   `json:"showSearchButton"`
	ShowAddBookmarkButton           bool   `json:"showAddBookmarkButton"`
	ShowFindersButton               bool   `json:"showFindersButton"`
	ShowCommandsButton              bool   `json:"showCommandsButton"`
	ShowRecentButton                bool   `json:"showRecentButton"`
	ShowTagCloudButton              bool   `json:"showTagCloudButton"`                        // Dashboard / key: horizontal tag cloud toggle
	TagCloudDefaultMigrated         bool   `json:"tagCloudDefaultMigrated,omitempty"`         // one-time: enable tag cloud for existing installs
	LinkPreviewCardsOffMigrated     bool   `json:"linkPreviewCardsOffMigrated,omitempty"`     // one-time: default hover preview cards to off
	ShortcutTooltipsOffMigrated     bool   `json:"shortcutTooltipsOffMigrated,omitempty"`     // one-time: default the toolbar shortcut hints to off
	ShortcutOpenModeInstantMigrated bool   `json:"shortcutOpenModeInstantMigrated,omitempty"` // one-time: undo v1.2.0's "Enter opens" default
	// Set by migrateStripBookmarkPreviewImages as a raw key. Without a field the
	// first settings save after boot dropped it, and every restart rewrote
	// every page file to strip images again.
	PreviewImagesStrippedMigrated   bool           `json:"previewImagesStrippedMigrated,omitempty"`
	CustomPercentGuessMigrated      bool           `json:"customPercentGuessMigrated,omitempty"`
	FeedNewsWidgetSeeded            bool           `json:"feedNewsWidgetSeeded,omitempty"`            // one-time: Watch feeds news widget on the first page; a field, so a settings save does not drop it and bring a removed widget back
	GardenWidgetSeeded              bool           `json:"gardenWidgetSeeded,omitempty"`              // one-time: garden widget on the first page; a field, as above
	NotesWidgetSeeded               bool           `json:"notesWidgetSeeded,omitempty"`               // one-time: notes widget on the first page; a field, or a settings save dropped it and a removed widget came back
	ConfigButtonDefaultOnMigrated   bool           `json:"configButtonDefaultOnMigrated,omitempty"`   // one-time: restore config header icon after visibility fix
	SurfaceDefaultsMigrated         bool           `json:"surfaceDefaultsMigrated,omitempty"`         // one-time: backdrop on, glow off, depth — the three Surfaces answers agreed on once
	DepthDefaultFlatMigrated        bool           `json:"depthDefaultFlatMigrated,omitempty"`        // one-time: the depth default moved to flat
	GridDefaultsMigrated            bool           `json:"gridDefaultsMigrated,omitempty"`            // one-time: layout masonry and density auto, for an install still on compact and default
	CategoryHeaderSmallMigrated     bool           `json:"categoryHeaderSmallMigrated,omitempty"`     // one-time: the category header size moved from m to s, for an install still on the old default
	FontSizeLgMigrated              bool           `json:"fontSizeLgMigrated,omitempty"`              // one-time: the type size moved from m to lg, for an install still on the old default
	FontDefaultInterMigrated        bool           `json:"fontDefaultInterMigrated,omitempty"`        // one-time: the UI font moved from Source Code Pro to Inter
	AuroraGlassMigrated             bool           `json:"auroraGlassMigrated,omitempty"`             // one-time: every install moved onto Aurora Glass with the new look
	LookMigration                   *LookMigration `json:"lookMigration,omitempty"`                   // what the move to Aurora Glass left behind, for the dialog that explains it
	HolidayLookDone                 bool           `json:"holidayLookDone,omitempty"`                 // one-time: the holiday theme of December 2026 was dealt with
	HolidayLook                     *HolidayLook   `json:"holidayLook,omitempty"`                     // what that switch left behind, for the card and its way back
	FontDefaultMonoMigrated         bool           `json:"fontDefaultMonoMigrated,omitempty"`         // one-time: the UI font moved back from Inter to Source Code Pro
	SurfaceFollowMigrated           bool           `json:"surfaceFollowMigrated,omitempty"`           // one-time: depth, glow and effects moved to follow-the-theme
	LauncherDefaultsMigrated        bool           `json:"launcherDefaultsMigrated,omitempty"`        // one-time: tags, recents, the cheat sheet and pages left the action bar for the search panel
	ActionButtonsAllOnMigrated      bool           `json:"actionButtonsAllOnMigrated,omitempty"`      // one-time: every action button back on
	ActionKeysOffMigrated           bool           `json:"actionKeysOffMigrated,omitempty"`           // one-time: key chips off for existing installs
	ActionBarRightMigrated          bool           `json:"actionBarRightMigrated,omitempty"`          // one-time: action bar to the right column, sliding after 2s
	HeaderClockClassicMigrated      bool           `json:"headerClockClassicMigrated,omitempty"`      // one-time: clock and weather onto a line of their own
	FirstRunInstall                 bool           `json:"firstRunInstall,omitempty"`                 // this settings file was written fresh, not upgraded: the changes tour greets rather than explains what moved
	FirstRunAt                      int64          `json:"firstRunAt,omitempty"`                      // unix ms the fresh settings file was written; corner cards that should not greet a newcomer on day one wait a day from it
	HeaderActionsDefaultTwoMigrated bool           `json:"headerActionsDefaultTwoMigrated,omitempty"` // one-time: the header shows two actions before "+N", not four
	ShowSearchFlowBanner            bool           `json:"showSearchFlowBanner"`
	ShowCheatSheetButton            bool           `json:"showCheatSheetButton"`
	ShowEditModeButton              bool           `json:"showEditModeButton"`
	ShowThemeStudioButton           bool           `json:"showThemeStudioButton"`
	ShowHomeBar                     bool           `json:"showHomeBar"` // the bar left of the clock that opens page 1
	// Quick launch: a corner element, Shift+Q and a circling mouse open one
	// centred panel of pinned and most-opened bookmarks. See quick_launch.go.
	QuickLaunchButton             bool     `json:"quickLaunchButton"`    // the corner element; the key and the gesture work without it
	QuickLaunchGesture            bool     `json:"quickLaunchGesture"`   // circling the mouse opens it
	QuickLaunchTurns              float64  `json:"quickLaunchTurns"`     // circles needed, 1 to 3 in halves
	QuickLaunchSource             string   `json:"quickLaunchSource"`    // mix | pinned | top
	QuickLaunchCount              int      `json:"quickLaunchCount"`     // bookmarks the panel holds: 2, 4, 6, 8, 9 or 12
	QuickLaunchHidden             []string `json:"quickLaunchHidden"`    // bookmark addresses kept out of the panel
	QuickLaunchAdded              []string `json:"quickLaunchAdded"`     // bookmark addresses put in the panel by hand, first
	QuickLaunchAutoClose          int      `json:"quickLaunchAutoClose"` // seconds the pointer may stay outside the panel before it closes; 0 never
	ShowCollapseAllButton         bool     `json:"showCollapseAllButton"`
	ShowStatus                    bool     `json:"showStatus"`
	ColorizeStatus                bool     `json:"colorizeStatus"`  // Keep online/offline/checking color changes on bookmark rows
	MonitorEmphasis               string   `json:"monitorEmphasis"` // How much monitored bookmarks stand out on the dashboard: problems, always, never
	ShowPing                      bool     `json:"showPing"`
	ShowStatusLoading             bool     `json:"showStatusLoading"`
	SkipFastPing                  bool     `json:"skipFastPing"`
	StatusOfflineRetries          int      `json:"statusOfflineRetries"`                    // Failed pings per check before marking offline (1-10)
	StatusOfflineRetryDelayMs     int      `json:"statusOfflineRetryDelayMs"`               // Delay between retry pings in ms (100-3000)
	StatusRecheckIntervalMinutes  int      `json:"statusRecheckIntervalMinutes"`            // Background re-check interval in minutes (1-1440)
	GlobalShortcuts               bool     `json:"globalShortcuts"`                         // Use shortcuts from all pages
	HyprMode                      bool     `json:"hyprMode"`                                // Launcher mode for PWA usage
	LockLayout                    bool     `json:"lockLayout"`                              // Disable drag-and-drop reordering of bookmarks and categories
	AnimationsEnabled             bool     `json:"animationsEnabled"`                       // Enable or disable animations globally
	AnimationSpeed                string   `json:"animationSpeed"`                          // Pace of the arrivals (views rising in): slow, normal or fast
	ViewAnimationsEnabled         bool     `json:"viewAnimationsEnabled"`                   // The views rising in on arrival; animationsEnabled still switches off everything
	EnableCustomTitle             bool     `json:"enableCustomTitle"`                       // Enable custom page title
	CustomTitle                   string   `json:"customTitle"`                             // Custom page title
	ShowPageInTitle               bool     `json:"showPageInTitle"`                         // Show current page name in title
	ShowPageNamesInTabs           bool     `json:"showPageNamesInTabs"`                     // Show page names in tabs instead of numbers
	MaxPageTabs                   int      `json:"maxPageTabs"`                             // Page tabs shown in the header before a "+N" chip (3-9)
	MaxHeaderActions              int      `json:"maxHeaderActions"`                        // Action buttons shown in the header before a "+N" button (0-11)
	PageSwitcherTextMigrated      bool     `json:"pageSwitcherTextMigrated,omitempty"`      // one-time: the page switcher default moved from segmented to text
	PageSwitcherClassicMigrated   bool     `json:"pageSwitcherClassicMigrated,omitempty"`   // one-time: the page switcher default moved from text to classic
	HeaderClockPlacement          string   `json:"headerClockPlacement"`                    // Where the clock and weather sit in the header: beside the name, or in a zone of their own
	GreetingName                  string   `json:"greetingName,omitempty"`                  // Name the header greets by ("Good evening, Jordi"); empty greets without one
	GreetingMode                  string   `json:"greetingMode,omitempty"`                  // "classic" (the time-of-day greeting) or "lively" (birthday, holidays, weekday moments); anything else, empty included, reads as lively (the default)
	Celebrations                  string   `json:"celebrations"`                            // Small celebrations (inbox zero, all green again, bookmark milestones): "off", "quiet" (a toast, the default) or "confetti" (the toast and a short burst); anything else, empty included, reads as quiet
	GreetingBirthday              string   `json:"greetingBirthday,omitempty"`              // Optional "MM-DD" the lively greeting wishes a happy birthday on; empty or invalid is none
	PageSwitcherStyle             string   `json:"pageSwitcherStyle"`                       // How the page tabs are drawn: numbers beside the destinations, one segmented control, plain text, or a single button naming the page
	ActionBarPosition             string   `json:"actionBarPosition"`                       // Where the action buttons stand: in the header, a dock at the bottom, a column on either side, or one menu
	ActionBarEnabled              bool     `json:"actionBarEnabled"`                        // Whether the action buttons are drawn at all; their keys work either way
	ActionBarAutoHideSeconds      int      `json:"actionBarAutoHideSeconds"`                // Seconds before a docked bar slides into its edge; 0 keeps it in view
	ShowActionKeys                bool     `json:"showActionKeys"`                          // The key chip on each action button
	ActionBarIntroStyle           string   `json:"actionBarIntroStyle"`                     // How the buttons animate as the bar comes into view; "off" for none
	ActionBarSize                 string   `json:"actionBarSize"`                           // How large the action buttons are drawn: xs, s, m, l or xl
	HeaderButtonStyle             string   `json:"headerButtonStyle"`                       // How every control in the header is drawn: plain glyphs underlined when current, or plated boxes
	EnableCustomFavicon           bool     `json:"enableCustomFavicon"`                     // Enable custom favicon
	CustomFaviconPath             string   `json:"customFaviconPath"`                       // Path to custom favicon file
	EnableCustomFont              bool     `json:"enableCustomFont"`                        // Enable custom font
	CustomFontPath                string   `json:"customFontPath"`                          // Path to custom font file
	Language                      string   `json:"language"`                                // Language code, e.g., "en" or "es"
	LanguageFromBrowser           bool     `json:"languageFromBrowser,omitempty"`           // a fresh install that has not been opened yet: the first browser picks the language
	InterleaveMode                bool     `json:"interleaveMode"`                          // Search mode: on, letters find names and / finds shortcuts; off (the default), the reverse
	ShowPageTabs                  bool     `json:"showPageTabs"`                            // Show page navigation tabs
	AlwaysCollapseCategories      bool     `json:"alwaysCollapseCategories"`                // Always collapse categories on load
	HideEmptyCategories           bool     `json:"hideEmptyCategories"`                     // Hide categories with no bookmarks
	HideEmptyCategoriesMigrated   bool     `json:"hideEmptyCategoriesMigrated"`             // Migration marker for hide-empty default-on
	ShortcutDisplayAlwaysMigrated bool     `json:"shortcutDisplayAlwaysMigrated,omitempty"` // one-time: show the shortcut letters on every row
	EnableFuzzySuggestions        bool     `json:"enableFuzzySuggestions"`                  // Enable fuzzy suggestions in shortcut search
	FuzzySuggestionsStartWith     bool     `json:"fuzzySuggestionsStartWith"`               // Fuzzy suggestions start with query instead of contains
	KeepSearchOpenWhenEmpty       bool     `json:"keepSearchOpenWhenEmpty"`                 // Keep search interface open when query is empty
	ShowIcons                     bool     `json:"showIcons"`                               // Show bookmark icons
	ShowLinkPreviewCards          bool     `json:"showLinkPreviewCards"`                    // Show link preview cards on hover. Kept in step with LinkPreviewMode, which is the field that decides
	// LinkPreviewMode is how the card is reached: "off", "hover" or
	// "keyboard". Some people want what the card says and not a panel
	// appearing under the pointer, and their only answer used to be off —
	// throwing away the whole feature to avoid one behaviour of it.
	LinkPreviewMode string `json:"linkPreviewMode"`
	// ShowSiteNews draws the most recent nextdash.cc posts in the config
	// overview's news stream, where they sit in date order beside the releases
	// and the features those releases brought. On by default; off means the
	// server never fetches the feed at all, rather than fetching and hiding it.
	ShowSiteNews bool `json:"showSiteNews"`
	// LinkPreviewParts names the rows the card may draw, from the set in
	// normalizeLinkPreviewParts. Absent means all of them; someone who writes
	// no notes never needs the note row.
	// No omitempty: an empty list is a choice, and left out it read as "all".
	LinkPreviewParts []string `json:"linkPreviewParts"`
	// LinkPreviewPartsUpgraded marks that the rows added after the checklist
	// shipped have been put back into a stored list. One-way: it is set once
	// and then the reader's own choice stands.
	LinkPreviewPartsUpgraded bool `json:"linkPreviewPartsUpgraded,omitempty"`
	// LinkPreviewRelatedOffered marks that the "related" row has been put into a
	// stored checklist, once: a list stored before the row existed reads as
	// "switched off" rather than "never offered".
	LinkPreviewRelatedOffered      bool                         `json:"linkPreviewRelatedOffered,omitempty"`
	LinkPreviewHoverDelayMs        int                          `json:"linkPreviewHoverDelayMs"`                  // Hover delay before preview card appears
	TrashRetentionDays             int                          `json:"trashRetentionDays,omitempty"`             // Days a deleted item waits in the trash; 0 means 30
	TrashMaxItems                  int                          `json:"trashMaxItems,omitempty"`                  // Most items the trash holds; 0 means 500
	PreviewImageCacheMB            int                          `json:"previewImageCacheMB,omitempty"`            // Disk cap for data/preview-images
	ShowShortcuts                  bool                         `json:"showShortcuts"`                            // Legacy on/off for the shortcut label (migrated to shortcutDisplay); read on upgrade, never written to again
	ShortcutDisplay                string                       `json:"shortcutDisplay,omitempty"`                // When the shortcut label is on screen: "always", "hover" (pointer or keyboard selection only) or "never". Empty reads as "always"; see normalizeShortcutDisplay
	ShowPinIcon                    bool                         `json:"showPinIcon"`                              // Show pin icon next to pinned bookmarks
	ShowNoteIcon                   bool                         `json:"showNoteIcon"`                             // Show note icon next to bookmarks with a note
	ShowVideoIcon                  bool                         `json:"showVideoIcon"`                            // Show a play mark next to bookmarks that are a video
	IncludeFindersInSearch         bool                         `json:"includeFindersInSearch"`                   // Include finders in normal search
	IncludeFindersInSearchMigrated bool                         `json:"includeFindersInSearchMigrated,omitempty"` // one-time: default finders-in-search to on
	BraveFinderSeededMigrated      bool                         `json:"braveFinderSeededMigrated,omitempty"`      // one-time: add the Brave Search finder to existing installs
	SortMethod                     string                       `json:"sortMethod,omitempty"`                     // Legacy global sort (migrated to per-category sortMode)
	CategorySortModes              map[string]map[string]string `json:"categorySortModes,omitempty"`              // Per-page sort for uncategorized/orphan categories
	CategorySortModesMigrated      bool                         `json:"categorySortModesMigrated"`                // Legacy sortMethod migrated to per-category modes
	LayoutPreset                   string                       `json:"layoutPreset"`                             // Dashboard layout preset
	/*
	 * ThemeDepth is how much of a theme's depth treatment is drawn: the tint in
	 * its greys, the surface ladder, the wash behind the page.
	 *
	 * "flat" is the dashboard as it was before any of it existed, and is what
	 * every one of these is measured against — somebody who liked the old look
	 * has to be able to say so in one control rather than by not upgrading.
	 *
	 * flat | soft | rich | glass. Empty means flat.
	 */
	ThemeDepth string `json:"themeDepth,omitempty"`

	/*
	 * GlowStrength is how much of the accent glow is drawn, on the depths that
	 * draw one at all.
	 *
	 * Two layers answer to it: the ambient ring under a resting surface and
	 * the state bloom on what is focused or selected. Both are the theme's own
	 * accent, and on a saturated palette at rich or glass they carried far
	 * enough to read as a halo -- which is decoration competing with the thing
	 * it decorates.
	 *
	 * off | soft | full. Empty means off: the glow is an effect, and an effect
	 * that ships on is one every reader has to find the switch for.
	 */
	GlowStrength string `json:"glowStrength,omitempty"`

	/*
	 * ThemeEffects is how loudly a theme's archetype gets to speak.
	 *
	 * Everything an archetype draws -- the sheen, the glow, the grain, the
	 * corner radius -- multiplies by one factor, so off is genuinely off and
	 * there is no second place an effect can hide. Not the same question as
	 * depth: depth says how much of the theme is drawn behind the content,
	 * effects says how far the archetype goes. A reader who wants the depth
	 * and not the shine sets depth high and this to off.
	 *
	 * follow | off | held | full. Empty means follow.
	 */
	ThemeEffects string `json:"themeEffects,omitempty"`

	/*
	 * CategorySurface is how a category and a widget are drawn on the page:
	 * glass (see-through, blurred), card (solid) or open (no pane at all).
	 * The fourth answer next to depth, glow and effects, and answered the same
	 * way: "follow" hands it to the theme, any other word is one answer for
	 * every theme. See category_surface.go.
	 *
	 * follow | glass | card | open. Empty means follow.
	 */
	CategorySurface string `json:"categorySurface,omitempty"`

	/*
	 * WidgetSurface is whether a widget draws a background of its own:
	 * auto | background | none. Auto gives it one where nothing else frames
	 * it, on an open category surface; on glass and card the pane does. See
	 * widget_surface.go.
	 */
	WidgetSurface string `json:"widgetSurface,omitempty"`

	// WidgetOpacity is how solid the card of a widget is, in percent: 0 to 100,
	// 70 by default. 0 is an answer, so a settings file without the key is the
	// default and one with it keeps what it says.
	WidgetOpacity int `json:"widgetOpacity"`

	/*
	 * ThemeSurfacePrefs is what the reader changed, per theme.
	 *
	 * With the three settings above on "follow", a theme brings its own
	 * surfaces when it is picked. Changing one then belongs to that theme
	 * rather than to the install, so switching away and back finds it again
	 * and switching to a different theme finds that theme's own answer. Reset
	 * theme is a delete from this map; see theme_surfaces.go.
	 */
	ThemeSurfacePrefs map[string]ThemeSurfacePref `json:"themeSurfacePrefs,omitempty"`

	/*
	 * ThemeSurfacesForceAll says which of the two places the three answers
	 * above live in.
	 *
	 * Off -- the default -- a change belongs to the theme on screen and each
	 * theme keeps its own. On, the three settings hold for every theme and a
	 * theme brings nothing of its own, which is the arrangement every install
	 * had before this release and the one somebody who picked flat on purpose
	 * is asking for.
	 */
	ThemeSurfacesForceAll bool `json:"themeSurfacesForceAll,omitempty"`

	/*
	 * RowHighlight is how strongly a bookmark row lights up under the pointer
	 * and under the keyboard cursor.
	 *
	 * Both settings are the same gradient, lit from the left edge so a row
	 * reads as picked up rather than uniformly tinted; they differ in how far
	 * the accent carries. "subtle" is what the dashboard has always drawn.
	 * "strong" is the treatment the modern layout brought, lifted into the
	 * shared layer so it survives that layout being folded away -- it is a
	 * preference about rows, which is not what a layout version is for.
	 *
	 * subtle | strong. Empty means subtle.
	 */
	RowHighlight string `json:"rowHighlight,omitempty"`

	/*
	 * InkGap is how far the derived text colours sit from the surface they are
	 * drawn on, in OKLCH lightness. theme-ink.css does the deriving; this is
	 * the one number a reader gets to move.
	 *
	 * 0.44 is the calibrated default: measured across all 214 built-ins, on
	 * every surface level and at both depth settings, the faintest text lands
	 * between 4.68:1 and 5.5:1. Lower trades contrast for hierarchy — 0.34
	 * still clears 3:1 everywhere — and higher flattens the difference between
	 * a bookmark name and the note beside it.
	 *
	 * Zero means unset rather than "no gap": a settings file written before
	 * this field existed must not read as a request for unreadable text.
	 */
	InkGap float64 `json:"inkGap,omitempty"`

	/*
	 * ThemeBackdrop is what the page is drawn behind: follow | off | <recipe>.
	 *
	 * Every theme has a backdrop: it is derived from that theme's own accent
	 * and background by themeBackdropImage (handlers.go), so all of them
	 * differ from each other without anybody drawing 300 backgrounds. "follow"
	 * is that one. A recipe name (themeBackdropRecipes) puts that shape behind
	 * every theme instead, and "off" gives the flat surface back. A reader
	 * with their own background image gets that over it, since a custom
	 * background wins.
	 *
	 * This used to be "on" | "off". "on" is "follow" and is read as such, so
	 * a settings file written before recipes could be chosen keeps working.
	 * Empty means follow.
	 */
	ThemeBackdrop string `json:"themeBackdrop,omitempty"`

	/*
	 * MaterialStyle is how a theme's material is drawn: signature | classic.
	 * Classic is the surface as it was before the materials had a signature of
	 * their own, and stays available as a choice. Everyone starts on signature,
	 * a settings file without the key included.
	 */
	MaterialStyle string `json:"materialStyle"`

	/*
	 * NeutralAccent is the accent the neutral themes wear: theme (each base's own)
	 * or one of six colour words. See neutral_accent.go.
	 */
	NeutralAccent string `json:"neutralAccent"`

	/*
	 * CardGlass is the card glass when every theme is forced to one answer
	 * (ThemeSurfacesForceAll); otherwise it lives per theme in
	 * ThemeSurfacePrefs. Empty fields are the theme's own.
	 */
	CardGlass ThemeSurfacePref `json:"cardGlass,omitempty"`

	/*
	 * The category header, which is what a category is called above its
	 * bookmarks; see category_header.go for the values.
	 */
	CategoryHeaderStyle      string `json:"categoryHeaderStyle,omitempty"`
	CategoryHeaderSize       string `json:"categoryHeaderSize,omitempty"`
	ShowCategoryIcon         bool   `json:"showCategoryIcon"`
	ShowCategoryCount        bool   `json:"showCategoryCount"`
	CategoryHeaderAccentLine bool   `json:"categoryHeaderAccentLine"`

	/*
	 * BackdropTuning is the sliders on the backdrop; see backdrop_tuning.go.
	 * Its zero value is not the default, so GetSettings fills in what a file
	 * without it should read as.
	 */
	BackdropTuning BackdropTuning `json:"backdropTuning"`
	/*
	 * BackgroundPattern is the shape of the backdrop texture: dots, grid,
	 * lines, hatch or none.
	 *
	 * The only control over the backdrop texture. There used to be a "Show
	 * background dots" checkbox beside it, which is why this one carefully
	 * called itself the shape rather than the switch; "none" is the off now.
	 *
	 * "auto", and empty, mean the theme decides: most themes ask for dots, and
	 * the handful whose texture is part of what they are ask for something
	 * else. Any other value is the reader overriding all of them at once.
	 */
	BackgroundPattern string `json:"backgroundPattern,omitempty"`
	/*
	 * FavoriteThemes are the theme ids the reader starred, in the order they
	 * starred them.
	 *
	 * A list rather than a flag per theme: 214 booleans to record six choices
	 * is a settings file that grew a table, and the order is the reader's own
	 * shortlist. Bounded, because this arrives from a browser.
	 */
	FavoriteThemes              []string                   `json:"favoriteThemes,omitempty"`
	DensityMode                 string                     `json:"densityMode"`                       // Dashboard density mode: comfortable, compact, dense
	CategorySpacing             string                     `json:"categorySpacing"`                   // Vertical space between category rows: theme (follow the theme), snug, balanced, airy
	ColumnSpacing               string                     `json:"columnSpacing"`                     // Horizontal space between columns on the dashboard: theme (follow the theme), snug, balanced, airy
	SideMargin                  string                     `json:"sideMargin"`                        // Left/right page margin on the dashboard: full, tight, snug, balanced (the middle), roomy, airy, spacious
	PackedColumns               bool                       `json:"packedColumns"`                     // Stack categories in vertical columns (round-robin) to reduce empty space
	DefaultCategorySpread       bool                       `json:"defaultCategorySpread"`             // New categories may run across columns
	CategorySpreadResetScope    string                     `json:"categorySpreadResetScope"`          // What "turn spreading off everywhere" covers: page, all
	CategorySpreads             map[string]map[string]bool `json:"categorySpreads,omitempty"`         // Per-page switch for uncategorized/smart collections, which have no stored category
	LauncherIconSize            string                     `json:"launcherIconSize"`                  // Launcher tile icon size: small, normal, large
	CalendarUrl                 string                     `json:"calendarUrl"`                       // URL for calendar link in date popover (empty = hidden)
	CalendarIcsUrl              string                     `json:"calendarIcsUrl,omitempty"`          // ICS feed address the Calendar widget reads (empty = widget shows nothing)
	BackgroundOpacity           float64                    `json:"backgroundOpacity"`                 // Background opacity (0.0-1.0)
	FontWeight                  string                     `json:"fontWeight"`                        // Font weight: normal, 600, bold
	FontPreset                  string                     `json:"fontPreset"`                        // UI font preset: source-code-pro, jetbrains-mono, etc.
	AutoDarkMode                bool                       `json:"autoDarkMode"`                      // Auto-detect dark mode from system
	RandomThemeOnRefresh        bool                       `json:"randomThemeOnRefresh"`              // Legacy: migrated to randomThemeMode
	RandomThemeMode             string                     `json:"randomThemeMode"`                   // off, refresh, or view
	ShowSmartRecentCollection   bool                       `json:"showSmartRecentCollection"`         // Show smart recently opened collection
	ShowSmartTodayCollection    bool                       `json:"showSmartTodayCollection"`          // Show smart start "today" collection
	ShowSmartStaleCollection    bool                       `json:"showSmartStaleCollection"`          // Show smart stale bookmarks collection
	ShowSmartMostUsedCollection bool                       `json:"showSmartMostUsedCollection"`       // Show smart most used bookmarks collection
	SmartTodayLimit             int                        `json:"smartTodayLimit"`                   // Max items in smart today (0 = unlimited)
	SmartRecentLimit            int                        `json:"smartRecentLimit"`                  // Max items in smart recently opened (0 = unlimited)
	SmartStaleLimit             int                        `json:"smartStaleLimit"`                   // Max items in smart stale bookmarks (0 = unlimited)
	SmartMostUsedLimit          int                        `json:"smartMostUsedLimit"`                // Max items in smart most used (0 = unlimited)
	ShowSmartAddedCollection    bool                       `json:"showSmartAddedCollection"`          // Show smart recently added collection
	SmartAddedLimit             int                        `json:"smartAddedLimit"`                   // Max items in smart recently added (0 = unlimited)
	SmartAddedPageIds           []int                      `json:"smartAddedPageIds"`                 // Page IDs where smart recently added is enabled (empty = all)
	ShowRowTags                 bool                       `json:"showRowTags"`                       // Show tag chips on dashboard bookmark rows
	RowTagsMax                  int                        `json:"rowTagsMax"`                        // Chips shown before a "+N" (rest collapse)
	CategoryItemLimit           int                        `json:"categoryItemLimit"`                 // Max bookmarks shown per category before a "show more" toggle (0 = unlimited)
	SmartTodayWorkKeywords      string                     `json:"smartTodayWorkKeywords"`            // Comma-separated work-hour keyword boosts
	SmartTodayEveningKeywords   string                     `json:"smartTodayEveningKeywords"`         // Comma-separated evening keyword boosts
	SmartTodayWeekendKeywords   string                     `json:"smartTodayWeekendKeywords"`         // Comma-separated weekend keyword boosts
	SmartTodayPageIds           []int                      `json:"smartTodayPageIds"`                 // Page IDs where smart today is enabled (empty = all)
	SmartRecentPageIds          []int                      `json:"smartRecentPageIds"`                // Page IDs where smart recent is enabled (empty = all)
	SmartStalePageIds           []int                      `json:"smartStalePageIds"`                 // Page IDs where smart stale is enabled (empty = all)
	SmartMostUsedPageIds        []int                      `json:"smartMostUsedPageIds"`              // Page IDs where smart most used is enabled (empty = all)
	Collections                 []Collection               `json:"collections,omitempty"`             // User-defined dynamic collections
	TagColors                   map[string]string          `json:"tagColors,omitempty"`               // A palette colour per tag (lower-cased), see tag_colors.go
	CollectionVisibleOn         map[string]string          `json:"collectionVisibleOn,omitempty"`     // Where built-in and per-tag collections show, by collection id: desktop | mobile; everywhere is the absence of an entry
	CollectionColumns           map[string]int             `json:"collectionColumns,omitempty"`       // Collections drawn across two columns, by collection id; one column is the absence of an entry
	TagRules                    []TagRule                  `json:"tagRules,omitempty"`                // Patterns you wrote that propose a tag
	DismissedTagSuggestions     []string                   `json:"dismissedTagSuggestions,omitempty"` // Proposals you turned down, as "pattern|tag"
	ShowTagCollections          bool                       `json:"showTagCollections"`                // Auto-generate a collection per tag
	TagCollectionsMinCount      int                        `json:"tagCollectionsMinCount"`            // Minimum bookmarks per tag to show collection (0 = all)
	FaviconRefreshPolicy        string                     `json:"faviconRefreshPolicy"`              // Favicon policy: manual, on-save
	OnboardingCompleted         bool                       `json:"onboardingCompleted"`
	AnalyticsOptIn              bool                       `json:"analyticsOptIn"`    // Privacy-friendly Umami analytics — opt-in, off until the user turns it on in Config → General
	EnableSessionTips           bool                       `json:"enableSessionTips"` // Occasional cheat-sheet tip toast, rate-limited by discoverabilityState.tipsNotBefore (default on, opt-out in Config → General)
	// The two cards that offer a review on their own. Both default on and are
	// switched off in Config → Behavior → General, beside the session tips:
	// that group is where everything which appears unasked is answered.
	EnableTagSuggestionNotice bool `json:"enableTagSuggestionNotice"` // The bulk-tag review offer
	// Ask Wikidata about sites the tag catalogue does not know (host name
	// only). On unless turned off; see tag_lookup.go.
	TagLookupOnline bool `json:"tagLookupOnline"`
	// Whether a Find tags round adds what it finds or leaves it as offers
	// to review. Off unless turned on (TagSuggestLive.applyNow).
	TagSearchApplyNow          bool   `json:"tagSearchApplyNow"`
	EnableHealthReviewNotice   bool   `json:"enableHealthReviewNotice"` // The link-review offer
	EnableDockerUpdateNotice   bool   `json:"enableDockerUpdateNotice"`
	EnableHealthRecheckNotice  bool   `json:"enableHealthRecheckNotice"`
	EnableInboxExtensionNotice bool   `json:"enableInboxExtensionNotice"`
	EnableUpdatedNotice        bool   `json:"enableUpdatedNotice"`
	BellSound                  bool   `json:"bellSound"`                      // A short bell tone when the notifications bell gets something new (on unless turned off)
	EnableSectionTours         bool   `json:"enableSectionTours"`             // The one-time tour on a section's first visit (needs enableSessionTips too)
	SessionTipsFrequency       string `json:"sessionTipsFrequency,omitempty"` // "weekly" spaces the keyboard tips a week apart; anything else is daily
	ShowShortcutTooltips       bool   `json:"showShortcutTooltips"`           // Keyboard-shortcut popovers on toolbar and header icons (default OFF since the shortcutTooltipsOffMigrated migration; opt-in in Config → Behavior or `:shortcuts on`)
	ShowGridKeyLegend          bool   `json:"showGridKeyLegend"`
	ShowModeStrip              bool   `json:"showModeStrip"`         // The mode strip on the page-name line, in every view (default on)
	ShortcutsModifierOnly      bool   `json:"shortcutsModifierOnly"` // Only shortcuts with Ctrl, Alt or Cmd; every single key (and Shift + key) is off, typing and dialogs keep their keys (default off)
	ShortcutOpenMode           string `json:"shortcutOpenMode,omitempty"`
	RememberScrollPosition     bool   `json:"rememberScrollPosition"`   // Return to where you were on a page instead of the top, after a page switch or a trip through Health, Inbox or config
	UptimeBadges               bool   `json:"uptimeBadges"`             // Serve /badge/uptime.svg for monitored addresses to anyone who asks; off by default because it tells the web whether a host answers
	DetectSoftNotFound         bool   `json:"detectSoftNotFound"`       // Judge whether a monitored page answering 200 is really a "page not found" template. Costs one bounded body read per check, which is why it is a choice
	DomainExpiry               bool   `json:"domainExpiry"`             // Look up when the domains of checked bookmarks expire, through the registries' public RDAP service. On by default; each lookup sends one domain name to the registry of its extension.
	DomainWarnDays             int    `json:"domainWarnDays,omitempty"` // How many days before expiry a domain starts warning. 0 means the built-in 60; clamped to 8–180 on save. A week and three days follow.
	// DomainExpiryManual is an expiry date typed in by hand for a registrable
	// domain (lower-cased), as "YYYY-MM-DD". Used only while the registry gives
	// no date of its own (.nl, .de, .io, .be, .eu); a date from the registry wins.
	DomainExpiryManual map[string]string `json:"domainExpiryManual,omitempty"`
	CertWarnDays       int               `json:"certWarnDays,omitempty"` // How many days before expiry a certificate starts warning. 0 means the built-in 30; clamped to 3–120 on save; -1 means warn only once expired (for short-lived, auto-renewed certificates). The two tighter marks follow it // What typing a bookmark shortcut does: "instant" (default, opens the moment it matches), "delay" (opens after a short pause with no further key), "enter" (Enter opens). Empty reads as "instant"; installs carrying the v1.2.0 default are moved once, see migrateShortcutOpenModeDefaultInstant
	// CertWarnByHost overrides CertWarnDays for one host (lower-cased), same
	// values: -1 only once expired, -2 never (not even expired), 3–120 days ahead. Absent or 0 follows the
	// global. Set from a bookmark's Expectations panel; a certificate belongs to
	// a host, so every bookmark on it shares the entry.
	CertWarnByHost map[string]int `json:"certWarnByHost,omitempty"`
	// HealthCheckTimeoutSeconds is how long one availability check may take.
	// 0 means the built-in default (3s), which is what every install had before
	// this was a choice. Clamped to 2–30 on save.
	HealthCheckTimeoutSeconds int                              `json:"healthCheckTimeoutSeconds,omitempty"` // Short key legend under the bookmark grid. On for a fresh install; an existing settings.json without the key keeps the zero value, so nobody has it appear under a dashboard they already know
	QuickStart                QuickStartState                  `json:"quickStart"`                          // First-run quick-start progress (server-side, per-user)
	BackgroundType            string                           `json:"backgroundType"`                      // "auto", "none", "gradient", "image"
	BackgroundGradient        string                           `json:"backgroundGradient"`                  // preset name used when type="gradient"
	BackgroundImageUrl        string                           `json:"backgroundImageUrl"`                  // URL used when type="image"
	ThemeIconStyling          map[string]ThemeIconStylingEntry `json:"themeIconStyling,omitempty"`
	PasteUrlQuickAdd          bool                             `json:"pasteUrlQuickAdd"` // Enable paste URL to quick-add bookmark on dashboard
	InboxEnabled              bool                             `json:"inboxEnabled"`     // Enable inbox page and paste-to-inbox flow
	UnsortedEnabled           bool                             `json:"unsortedEnabled"`  // Keep links from the inbox without filing them: the Kept tab and the Keep action
	// How the kept list is read, remembered across browsers. Empty means the
	// default -- newest first, ungrouped -- so an install that never chose one
	// carries nothing.
	UnsortedSort  string `json:"unsortedSort,omitempty"`
	UnsortedGroup string `json:"unsortedGroup,omitempty"`
	// Keep files the link straight onto the page and category the rest of its
	// site is already filed under, when the collection agrees on one, instead
	// of leaving it on the kept page. Off by default: filing without being
	// asked is only welcome once the reader trusts where it lands.
	KeepAutoFile            bool   `json:"keepAutoFile"`
	SearchUnsorted          bool   `json:"searchUnsorted"`          // Let search reach bookmarks kept in Unsorted; they stay out of every other surface
	PasteDestination        string `json:"pasteDestination"`        // ask, bookmark, or inbox when pasting a URL
	CaptureToPage           bool   `json:"captureToPage"`           // /add?page= saves a bookmark on that page instead of an inbox link; off by default
	InboxDedupeUrls         bool   `json:"inboxDedupeUrls"`         // Skip duplicate URLs in inbox
	InboxShowInPageTabs     bool   `json:"inboxShowInPageTabs"`     // Show Inbox tab in page navigation
	InboxDeleteAfterPromote bool   `json:"inboxDeleteAfterPromote"` // Remove inbox item after promote to bookmark
	AllowLocalBookmarks     bool   `json:"allowLocalBookmarks"`     // Allow http(s) bookmarks to localhost and private hosts
	/*
	 * MCPEnabled opens the /mcp endpoint an assistant talks to.
	 *
	 * Off unless switched on, and deliberately so: that endpoint answers
	 * questions about every bookmark in the install, and "anyone who can reach
	 * this server can read the whole dashboard" is not a thing to add to a
	 * default install quietly.
	 */
	MCPEnabled bool `json:"mcpEnabled"`
	// The MCP tool groups. Each is off until switched on and only matters
	// while MCPEnabled is on; see mcpToolGroup for which tools belong where.
	MCPBookmarksWrite    bool `json:"mcpBookmarksWrite"`
	MCPHealthInbox       bool `json:"mcpHealthInbox"`
	MCPContainersRead    bool `json:"mcpContainersRead"`
	MCPContainersControl bool `json:"mcpContainersControl"`
	// MCPSettingsOverview lets get_settings_overview describe this install's
	// configuration: an allowlisted subset, never keys or addresses.
	MCPSettingsOverview bool `json:"mcpSettingsOverview"`
	// MCPNetTools turns on the network test tools: a one-off test of a
	// bookmark's host and the management of its checks. Off by default, like
	// every group, since the first of them sends traffic from this server.
	MCPNetTools bool `json:"mcpNetTools"`
	// The in-app assistant. The key lives in ai-secrets.json, never here.
	AIEnabled         bool   `json:"aiEnabled"`
	AIProvider        string `json:"aiProvider"`
	AIBaseURL         string `json:"aiBaseURL,omitempty"`
	AIModel           string `json:"aiModel,omitempty"`
	AIHistoryMax      int    `json:"aiHistoryMax"`
	AIHistoryDays     int    `json:"aiHistoryDays"`
	AutoBackupEnabled bool   `json:"autoBackupEnabled"` // Automatically create a local backup (keeps the latest few)
	// AutoBackupIntervalDays is how often that runs. 0 means the built-in
	// weekly default, which is what every install carried before this was a
	// choice — so an absent key keeps the old behaviour rather than reading as
	// "never".
	AutoBackupIntervalDays int `json:"autoBackupIntervalDays,omitempty"`
	/*
	 * What a backup carries beyond the bookmarks themselves.
	 *
	 * Both are inverted -- "exclude" rather than "include" -- so that an absent
	 * key means the fuller backup. A settings file written before these existed
	 * therefore keeps carrying everything, which is what it already did; the
	 * alternative would have every older install quietly start writing thinner
	 * backups the day it upgraded.
	 *
	 * Archives are local captures: a page as it was, which may be the only copy
	 * left. They are also by far the largest thing in the data directory --
	 * measured on one install, two captures took a 24 KB backup to 13.7 MB --
	 * so someone moving backups over a slow link has a real reason to leave
	 * them out.
	 *
	 * Secrets are the import tokens in sources.json and the API keys and
	 * passwords in health-credentials.json. Including them makes a restore
	 * complete; it also makes every backup file a secret in its own right,
	 * since a ZIP carries no permissions and travels to a NAS, a laptop, a
	 * Downloads folder.
	 */
	BackupExcludeArchives          bool `json:"backupExcludeArchives,omitempty"`
	BackupExcludeSecrets           bool `json:"backupExcludeSecrets,omitempty"`
	HealthAutoRecheckEnabled       bool `json:"healthAutoRecheckEnabled"`       // Periodically re-ping status-checked bookmarks in the background
	HealthAutoRecheckIntervalHours int  `json:"healthAutoRecheckIntervalHours"` // Hours between background rechecks (min 1, default 24)
	// DockerUpdateInterval is how often the Docker view asks the registries for
	// newer images: "off", "6h", "12h" or "24h". Off by default -- like feeds,
	// it reaches out to other hosts, so it waits to be asked.
	DockerUpdateInterval string `json:"dockerUpdateInterval"`
	// The Containers view, its header button and its rows in search. On by
	// default; a settings file from before this setting reads as on.
	DockerViewEnabled        bool     `json:"dockerViewEnabled"`
	DockerRefreshSeconds     int      `json:"dockerRefreshSeconds"`       // 2, 5, 10 or 30; list polling while the view is open
	DockerLogLines           int      `json:"dockerLogLines"`             // 100, 200, 500 or 1000
	DockerConfirmStopRestart bool     `json:"dockerConfirmStopRestart"`   // ask before stop and restart as well
	DockerHiddenContainers   []string `json:"dockerHiddenContainers"`     // names kept out of the view, search and widget
	DiscoveryIgnored         []string `json:"discoveryIgnored,omitempty"` // container names the user turned down in the Inbox
	// DiscoverApps lets nextDash look through the containers for web apps and
	// offer them. On by default; a settings file from before reads as on.
	DiscoverApps bool `json:"discoverApps"`
	// DiscoveryNewApps says what a new app does after the first apps card:
	// "ask" (or empty) asks first in the middle of the screen, "add" puts it
	// on the dashboard straight away, "inbox" proposes it in the Inbox.
	DiscoveryNewApps string `json:"discoveryNewApps,omitempty"`
	// DiscoveryCardDone is set once the first-start apps card was answered.
	DiscoveryCardDone bool `json:"discoveryCardDone,omitempty"`
	// DockerHostSeen is the host name the dashboard was last opened on, the
	// fallback host for port links when DockerHostAddress is empty.
	DockerHostSeen string `json:"dockerHostSeen,omitempty"`
	// DockerStatsHistory keeps the last hour of CPU and memory per running
	// container for the drawer's charts. On by default; off reads nothing.
	DockerStatsHistory bool `json:"dockerStatsHistory"`
	// DockerWebUIs is a web address per container name that replaces the one
	// its template gives -- or gives one to a container without. By name,
	// because an update recreates the container under a new id.
	DockerWebUIs map[string]string `json:"dockerWebUIs,omitempty"`
	// DockerBookmarkLinks ties a container, by name, to the bookmark of its
	// web UI ("<pageId>::<url>"), or to none ("-"), over the automatic match
	// the Containers view makes (docker-search-index.js).
	DockerBookmarkLinks map[string]string `json:"dockerBookmarkLinks,omitempty"`
	// DockerContainerIcons overrides the automatic app icon, by container
	// name: "letter" for the plain letter, or a file in data/icons/ chosen
	// with the icon picker. Absent means automatic (icon_match.go).
	DockerContainerIcons map[string]string `json:"dockerContainerIcons,omitempty"`
	// DockerHostAddress is the host the Containers view links ports and [IP]
	// to, for when the dashboard is opened under a name that is not the Docker
	// host's (a reverse proxy, a tunnel). Empty uses the browser's host.
	DockerHostAddress string `json:"dockerHostAddress,omitempty"`
	// DockerViewKeyLegend places the Containers view's key legend: above the
	// list (where it always stood), below it, or off -- Bookmarks' and
	// Inbox's choices.
	DockerViewKeyLegend string `json:"dockerViewKeyLegend"`
	// DockerNotify tells when a container stops unexpectedly, keeps
	// restarting or turns unhealthy, through the Health webhook and browser
	// push (docker_notify.go); DockerNotifyMuted names the containers left out.
	DockerNotify      bool     `json:"dockerNotify"`
	DockerNotifyMuted []string `json:"dockerNotifyMuted,omitempty"`
	// UnraidServers is the Unraid server the Unraid widgets read (unraid_settings.go).
	// A list holding at most one, so a second server later is not a migration.
	// Its API key is kept apart, in unraid-secrets.json.
	UnraidServers []UnraidServer `json:"unraidServers,omitempty"`
	// DockerUsageAlerts tells when a container stays above a CPU or memory
	// line for a while (docker_usage_alerts.go); it reads the stats history.
	DockerUsageAlerts       bool `json:"dockerUsageAlerts"`
	DockerCPUAlertPercent   int  `json:"dockerCpuAlertPercent"`   // 50, 70, 80, 90 or 95: of every core
	DockerMemAlertPercent   int  `json:"dockerMemAlertPercent"`   // 70, 80, 90 or 95: of its limit
	DockerUsageAlertMinutes int  `json:"dockerUsageAlertMinutes"` // 5, 10, 15 or 30
	// DockerAutoUpdate names the containers updated on their own inside the
	// nightly window [From, To) in local hours (docker_auto_update.go).
	DockerAutoUpdate     []string `json:"dockerAutoUpdate,omitempty"`
	DockerAutoUpdateFrom int      `json:"dockerAutoUpdateFrom"`
	DockerAutoUpdateTo   int      `json:"dockerAutoUpdateTo"`
	// WebSearchEngine is the engine behind Shift+Enter in the search panel
	// (web_search.go): "off", "searxng" or "brave". Off by default -- it is the
	// one search that leaves this server.
	WebSearchEngine string `json:"webSearchEngine"`
	// WebSearchSearxngURL is the base address of the reader's own SearXNG.
	WebSearchSearxngURL string `json:"webSearchSearxngUrl,omitempty"`
	// FeedWatchWindowMinutes is how long watched news stays open for the reader
	// after it arrives and they are back: 15, 30, 60 or 120. Anything else
	// reads as 60.
	FeedWatchWindowMinutes int `json:"feedWatchWindowMinutes"`
	// FeedWatchExpireHours is how long an unread item keeps counting, from the
	// moment it was found: 4, 8, 24, 48, 72, 168, 336 or 720. Older news is no
	// longer counted or listed as new; the news modal still shows it, read.
	// Anything else reads as 24.
	FeedWatchExpireHours int `json:"feedWatchExpireHours"`
	// FeedWatchNewsView is how the news modal shows an article: "paper" (a
	// newspaper front page, the default), "wide" (two columns in the app's own
	// style) or "single" (one column). Anything else reads as "paper".
	FeedWatchNewsView string `json:"feedWatchNewsView"`
	// FeedStatsEnabled keeps counting watched feeds into feed-stats.json
	// (feed_stats.go); on unless turned off. FeedStatsKeepDays is how many days
	// of daily rows are kept before they are rolled into weeks: 30, 90 or 365.
	// Anything else reads as 90.
	FeedStatsEnabled        bool `json:"feedStatsEnabled"`
	FeedStatsKeepDays       int  `json:"feedStatsKeepDays"`
	ServerLogRetentionHours int  `json:"serverLogRetentionHours"` // Hours of server log to keep in "time" mode (0 = until cleared, max 90 days)
	// Which cap applies: "time" uses ServerLogRetentionHours and ignores the
	// entry count, "count" uses ServerLogMaxEntries and ignores the age. The
	// two are deliberately exclusive — a log capped both ways silently drops
	// lines for a reason the chosen setting does not explain.
	ServerLogRetentionMode string `json:"serverLogRetentionMode"` // "time" (default) or "count"
	ServerLogMaxEntries    int    `json:"serverLogMaxEntries"`    // Lines to keep in "count" mode (100…5000)
	// Off by default, so an install that never opens the log viewer pays
	// nothing for it: while this is false the sink returns before taking a lock
	// or touching the disk. No "omitempty" — with it a false value drops out of
	// the JSON entirely and the switch reads back as undefined in the config UI.
	ServerLogEnabled bool `json:"serverLogEnabled"` // Capture server log lines for the in-app viewer (default off)
	// ServerLogLevel is the floor for what the server records at all, to the
	// container log and to the viewer alike: error, warn, info or debug. Empty
	// means the environment decides, and failing that the default (info). A
	// value here wins over NEXTDASH_LOG_LEVEL, so the app is the place to
	// change it and an existing compose file keeps working.
	ServerLogLevel string `json:"serverLogLevel,omitempty"`
	// ActivityChannels are the JSON trail's channels. Empty means the
	// environment's choice, and failing that the defaults (mutate, status).
	ActivityChannels []string `json:"activityChannels,omitempty"`
	// ActivityOpenDetail is how much the open record carries: "off", "basic"
	// or "full". Empty means the environment's choice, and failing that
	// "basic" — exactly Phase 1's source/method, so turning this setting on
	// for the first time changes nothing until it is actually moved.
	ActivityOpenDetail   string `json:"activityOpenDetail,omitempty"`
	MonitorNotifyURL     string `json:"monitorNotifyUrl,omitempty"`     // Webhook posted when a monitored bookmark goes down/recovers (empty = off)
	MonitorNotifyRetries int    `json:"monitorNotifyRetries,omitempty"` // Consecutive failures before alerting (min 1, default 3)
	// MonitorNotifyPreset shapes the webhook body for a specific service instead
	// of nextDash's own raw JSON. Empty keeps today's exact behaviour, so an
	// existing webhook receiver built against the raw shape needs no migration.
	MonitorNotifyPreset string `json:"monitorNotifyPreset,omitempty"` // "", "slack", "discord", "telegram", "gotify", "ntfy", "pushover", "apprise"
	// MonitorNotifyTelegramChatID is only read when MonitorNotifyPreset is
	// "telegram" — the bot API needs a chat to post into, separate from the
	// bot-token URL, and getting it wrong is otherwise a silent failure.
	MonitorNotifyTelegramChatID string `json:"monitorNotifyTelegramChatId,omitempty"`
	// Pushover has no user-chosen URL at all: the endpoint is fixed
	// (api.pushover.net) and delivery is keyed on these two values instead.
	MonitorNotifyPushoverToken   string `json:"monitorNotifyPushoverToken,omitempty"`
	MonitorNotifyPushoverUserKey string `json:"monitorNotifyPushoverUserKey,omitempty"`
	// MonitorNotifyAppriseTag picks which of an Apprise key's destinations an
	// alert goes to; empty sends to all of them. Read only for "apprise".
	MonitorNotifyAppriseTag string `json:"monitorNotifyAppriseTag,omitempty"`
	/*
	 * MonitorNotifyDashboardURL is where this install can be reached from a
	 * phone, for the buttons an ntfy notification carries.
	 *
	 * Nothing else needs it: every other notification says what happened and
	 * stops there. A button has to lead somewhere, and a server has no reliable
	 * way to know its own public address -- behind a proxy the Host header is
	 * whatever the proxy was told, and on a LAN it is one of several. So it is
	 * asked for, and when it is absent the buttons that would need it are left
	 * off rather than pointing somewhere wrong.
	 */
	MonitorNotifyDashboardURL string `json:"monitorNotifyDashboardUrl,omitempty"`

	// Archiving a bookmark the day it is saved, rather than looking for a copy
	// the day it dies. The keys are archive.org's S3-style pair from
	// archive.org/account/s3.php; without them the archive still accepts
	// captures but at a far smaller daily budget, so this is opt-in by having
	// keys rather than by a separate switch.
	ArchiveSaveEnabled   bool   `json:"archiveSaveEnabled,omitempty"`
	ArchiveSaveAccessKey string `json:"archiveSaveAccessKey,omitempty"`
	ArchiveSaveSecret    string `json:"archiveSaveSecret,omitempty"`
	// MaintenanceWindows are recurring periods when downtime is expected. Checks
	// still run and samples are still recorded — the heartbeat stays honest — but
	// failures inside a window raise no alert and do not count against uptime.
	MaintenanceWindows []MaintenanceWindow `json:"maintenanceWindows,omitempty"`
	// MaintenanceTimeZone is the zone the windows were typed in (the browser's,
	// an IANA name). A container runs on UTC unless TZ is set, and the windows
	// were read on that clock: hours off for anyone else. Empty: server time.
	MaintenanceTimeZone string `json:"maintenanceTimeZone,omitempty"`
	// QuietHours are recurring periods when notices are held rather than sent,
	// then summarised in one message when they end (notify_quiet.go). Unlike a
	// maintenance window the downtime still counts; only the message waits. Read
	// in MaintenanceTimeZone.
	QuietHoursEnabled bool                `json:"quietHoursEnabled"`
	QuietHours        []MaintenanceWindow `json:"quietHours,omitempty"`
	// QuietHoursAllow lists the kinds of notice that break the quiet hours
	// (quietKinds). Nil means the default list; an empty list means none. The
	// field has no omitempty so the two stay apart on disk.
	QuietHoursAllow []string `json:"quietHoursAllow"`
	// NotifyPausedUntil is a one-off pause (unix milliseconds): until then notices
	// are held as in the quiet hours (whether those are on or not): alerts wait for
	// the summary, what quietHoursAllow lets through still goes, and news pushes
	// are skipped. Set
	// from the phone's Status tab and written by /api/notify/pause alone, so a
	// page that sends its settings back cannot undo it.
	NotifyPausedUntil int64 `json:"notifyPausedUntil,omitempty"`
	// The weekly digest (digest.go). All on by default; an absent key reads as on.
	DigestEnabled bool   `json:"digestEnabled"`
	DigestWeekday int    `json:"digestWeekday"` // 0 = Sunday … 6 = Saturday
	DigestTime    string `json:"digestTime"`    // "HH:MM" in the quiet-hours zone
	DigestHealth  bool   `json:"digestHealth"`
	DigestUpdates bool   `json:"digestUpdates"`
	DigestUsage   bool   `json:"digestUsage"`
	DigestNews    bool   `json:"digestNews"`  // the week's nextDash releases (digest_news.go)
	DigestFeeds   bool   `json:"digestFeeds"` // what the watched feeds published (digest_feeds.go)
	// RemindersEnabled repeats an outage that is still going: after
	// RemindAfterMinutes, up to RemindMax times. Monitors and containers only.
	RemindersEnabled   bool `json:"remindersEnabled"`
	RemindAfterMinutes int  `json:"remindAfterMinutes,omitempty"`
	RemindMax          int  `json:"remindMax,omitempty"`
	// The push booleans deliberately omit "omitempty": with it, a false value is
	// dropped from the JSON entirely and the config checkbox reads `undefined`
	// instead of unchecked, so turning a toggle off would not survive a reload.
	PushNotifyEnabled    bool                  `json:"pushNotifyEnabled"`              // Master switch for browser push notifications (Web Push)
	PushNotifySubject    string                `json:"pushNotifySubject,omitempty"`    // VAPID contact (mailto: or https:) sent to push services
	PushNotifyMonitor    bool                  `json:"pushNotifyMonitor"`              // Push when a monitored bookmark goes down/recovers
	PushNotifyBackup     bool                  `json:"pushNotifyBackup"`               // Push when an automatic backup succeeds or fails
	PushNotifyContainers bool                  `json:"pushNotifyContainers"`           // Push when a container stops, keeps restarting or turns unhealthy
	PushNotifyGlances    bool                  `json:"pushNotifyGlances"`              // Push when a Glances host has an incident of a kind switched on in Config -> Glances
	PushNotifyNews       bool                  `json:"pushNotifyNews"`                 // Push when a watched feed has news; on unless turned off
	PushNotifyReminders  bool                  `json:"pushNotifyReminders"`            // Push when a reminder you set on a bookmark is due; on unless turned off
	NotifyNewsTarget     bool                  `json:"notifyNewsTarget"`               // Also send a round's news to the alert target (ntfy, Gotify, Discord...); off unless turned on
	PushNotifyRelease    bool                  `json:"pushNotifyRelease"`              // Deprecated: release updates use in-app toast only
	UpdateCheckEnabled   bool                  `json:"updateCheckEnabled"`             // Poll GitHub for newer releases (on by default)
	InstallPingEnabled   bool                  `json:"installPingEnabled"`             // Daily anonymous install count: random id + version (on by default, separate from analyticsOptIn)
	DiscoverabilityState *DiscoverabilityState `json:"discoverabilityState,omitempty"` // Cross-browser what's-new and tips state
	SavedSearches        []SavedSearch         `json:"savedSearches,omitempty"`        // Named queries from the search bar
	SearchPicks          []SearchPick          `json:"searchPicks,omitempty"`          // Which result a query led to, so ranking learns

	// Network tests (nettool_*.go). No omitempty on NetToolsEnabled: false has to be storable.
	NetToolsEnabled         bool   `json:"netToolsEnabled"`         // Network checks on bookmarks; on unless turned off
	NetToolsPing            string `json:"netToolsPing"`            // auto | tcp-only | off
	NetToolsAllowCustomHost bool   `json:"netToolsAllowCustomHost"` // A check may name a host other than the bookmark's own
	NetToolsMaxChecks       int    `json:"netToolsMaxChecks"`       // Ceiling on enabled checks in the install, 1..1000
	NetToolsDashboardBadges string `json:"netToolsDashboardBadges"` // Check badges on dashboard rows: problems | always | never

	// Config → Bookmarks. The list view had no settings of its own; these are
	// the choices it used to make on the user's behalf.
	ConfigBookmarksSort         string `json:"configBookmarksSort"`                   // Sort the list opens on: page/name/recent/lastOpened/opens/pinned
	ConfigBookmarksPageSize     int    `json:"configBookmarksPageSize"`               // Rows added per "load more" step
	BookmarkDeleteConfirmFrom   int    `json:"bookmarkDeleteConfirmFrom"`             // Ask before deleting this many rows or more (1 = always)
	DefaultMonitorIntervalMin   int    `json:"defaultMonitorIntervalMinutes"`         // Interval a bookmark gets when switched to Monitor
	NewBookmarkCheckMode        string `json:"newBookmarkCheckMode"`                  // Availability a quick-added bookmark starts on: off/periodic/monitor
	NewBookmarkPeriodicMigrated bool   `json:"newBookmarkPeriodicMigrated,omitempty"` // one-time: a stored Off (the old default) moves to Periodic
	NewBookmarkPinned           bool   `json:"newBookmarkPinned"`                     // Quick-add pins by default
	NewBookmarkCategory         string `json:"newBookmarkCategory"`                   // Category id a quick-added bookmark lands in ("" = none)
	BookmarkStaleDays           int    `json:"bookmarkStaleDays"`                     // "Not opened in N days" in the cleanup score and stats
	BulkFaviconConfirmFrom      int    `json:"bulkFaviconConfirmFrom"`                // Ask before refreshing icons for this many rows (0 = never)
	BookmarkArchiveUrl          string `json:"bookmarkArchiveUrl"`                    // Archive service, {url} replaced with the bookmark's address

	// Config → Bookmarks → View: how the Bookmarks view looks and behaves.
	// Every default is what the view did before it had settings, so an install
	// that never opens the tab sees no change. A list left empty means all.
	BmViewGroup        string   `json:"bmViewGroup"`        // Group the list opens on: last (as last left)/none/page/category/site/status/tag
	BmViewAddress      string   `json:"bmViewAddress"`      // Address in the row: full/domain/hidden
	BmViewRowColors    bool     `json:"bmViewRowColors"`    // Rows coloured by their health (default on)
	BmViewRowHeight    string   `json:"bmViewRowHeight"`    // Row height: compact (the Containers/Inbox row)/comfortable
	BmViewColumns      []string `json:"bmViewColumns"`      // Columns shown (null = all, [] = none)
	BmViewUsageDays    int      `json:"bmViewUsageDays"`    // Days the Usage column covers: 7/14/30
	BmViewRail         string   `json:"bmViewRail"`         // The rail on the left: open/folded
	BmViewRailBlocks   []string `json:"bmViewRailBlocks"`   // Rail blocks shown (null = all, [] = none)
	BmViewPanelTab     string   `json:"bmViewPanelTab"`     // Side panel opens on: last/details/health/usage/tests
	BmViewCloseOutside bool     `json:"bmViewCloseOutside"` // A click beside the side panel closes it (default on)
	BmViewPanelWidth   string   `json:"bmViewPanelWidth"`   // Side panel width: normal/wide
	BmViewClick        string   `json:"bmViewClick"`        // A click on a row: panel/select
	BmViewDblClick     string   `json:"bmViewDblClick"`     // A double click on a row: open/edit
	BmViewHealthRange  string   `json:"bmViewHealthRange"`  // Health in large opens on: today/7/14/30/90
	BmViewBadge        bool     `json:"bmViewBadge"`        // A count on the header's Bookmarks icon (default on)
	BmViewBadgeCounts  string   `json:"bmViewBadgeCounts"`  // What that count counts: broken/all
	BmViewKeyLegend    string   `json:"bmViewKeyLegend"`    // The key legend: below/above the list, or off

	// Config → Inbox: how the Inbox view looks and behaves.
	InboxViewFilter        string `json:"inboxViewFilter"`        // Opens on: last/all/unread/snoozed/noted
	InboxViewSort          string `json:"inboxViewSort"`          // Sorted by: last/newest/oldest/title/domain
	InboxViewAddress       string `json:"inboxViewAddress"`       // The row's address: domain/full/hidden
	InboxViewUnreadMark    bool   `json:"inboxViewUnreadMark"`    // Unread rows stand out (default on)
	InboxViewRail          string `json:"inboxViewRail"`          // The rail: open/folded
	InboxViewPanelWidth    string `json:"inboxViewPanelWidth"`    // Side panel width: normal/wide
	InboxViewCloseOutside  bool   `json:"inboxViewCloseOutside"`  // A click beside the side panel closes it (default on)
	DockerViewCloseOutside bool   `json:"dockerViewCloseOutside"` // The same for the Containers view's side panel (default on)
	InboxViewClick         string `json:"inboxViewClick"`         // A click on a row: panel/select
	InboxViewDblClick      string `json:"inboxViewDblClick"`      // A double click on a row: open/note
	InboxViewBadge         bool   `json:"inboxViewBadge"`         // A count on the header's Inbox icon (default on)
	InboxViewBadgeCounts   string `json:"inboxViewBadgeCounts"`   // What that count counts: unread/all
	InboxViewKeyLegend     string `json:"inboxViewKeyLegend"`     // The key legend: below/above the list, or off
	// TagViewKeyLegend places the tag view's key legend: below the list (the
	// default), above it, or off. Shift + H switches it, as on the other views.
	TagViewKeyLegend string `json:"tagViewKeyLegend"`
	// ConfigViewKeyLegend places the Config view's key legend: below the page
	// (the default), above it, or off. Shift + H switches it.
	ConfigViewKeyLegend string `json:"configViewKeyLegend"`
	// GlancesViewKeyLegend places the Glances view's key legend: below the page
	// (the default), above it, or off. Shift + H switches it.
	GlancesViewKeyLegend string `json:"glancesViewKeyLegend"`
}

// SavedSearch is a query the user named and kept from the search bar.
//
// Stored in settings.json rather than localStorage, which is where they used to
// live: :save and :saved are a documented feature, but the entries survived
// neither a cleared cache nor a move to another browser, and — the part that
// mattered — they were in no backup at all, so a reassuring ZIP did not contain
// them.
type SavedSearch struct {
	Name  string `json:"name"`
	Query string `json:"query"`
}

// SearchPick records that a query led to a bookmark, so the search can rank by
// what the user actually chose rather than by the shape of the words alone.
// Keyed on the query: "mail" meaning Gmail says nothing about what "ma" means.
type SearchPick struct {
	Query string `json:"q"`
	URL   string `json:"url"`
	Count int    `json:"n"`
	At    int64  `json:"at"` // Unix milliseconds of the most recent pick
}

// freshDiscoverabilityState is what a new install starts with.
func freshDiscoverabilityState() *DiscoverabilityState {
	return &DiscoverabilityState{
		// The card the start guide makes redundant: the dashboard tour is one of its steps.
		SeenTips: []string{"dashboardTutorialV3"},
	}
}

// DiscoverabilityState persists UI discoverability progress in settings.json (shared across browsers).
type DiscoverabilityState struct {
	LastWhatsNewRelease string `json:"lastWhatsNewRelease,omitempty"`
	TipsPromoUntil      int64  `json:"tipsPromoUntil,omitempty"`
	TipsNotBefore       int64  `json:"tipsNotBefore,omitempty"`
	// TipsShownAt holds the recent tip times (Unix ms) behind the
	// one-per-24-hours limit.
	TipsShownAt []int64 `json:"tipsShownAt,omitempty"`
	// SeenTips lists tip ids already shown as a session tip; each is shown once, ever.
	SeenTips []string `json:"seenTips,omitempty"`
	// SeenSettingPromos lists dismissed config setting highlight popovers.
	SeenSettingPromos []string `json:"seenSettingPromos,omitempty"`
	// Bell holds what the notification bell was told per row id: how much the
	// person has read and what they answered "No" to.
	Bell map[string]BellRecord `json:"bell,omitempty"`
	// TipCardShownAt is when the tip card last showed (Unix ms).
	TipCardShownAt int64 `json:"tipCardShownAt,omitempty"`
	// ThemeTipsFrom is the day (Unix ms) an upgraded install first ran the release that brought the
	// theme groups: the three tips about Skywatch, Tidewatch and Daydrift count their days from it.
	ThemeTipsFrom int64 `json:"themeTipsFrom,omitempty"`
}

// BellRecord is the pair of marks kept for one bell row.
type BellRecord struct {
	Read *BellMark `json:"read,omitempty"`
	No   *BellMark `json:"no,omitempty"`
}

// BellMark remembers a count and the ids behind it. Forever makes a No mark
// survive new items, until the person resets the answers.
type BellMark struct {
	Count   int      `json:"count"`
	IDs     []string `json:"ids,omitempty"`
	Forever bool     `json:"forever,omitempty"`
}

/*
defaultHealthWidgetID is the id of the health widget a fresh install ships with.

Fixed rather than minted: newWidgetID is random so that a deleted widget cannot
hand its place in BlockOrder to the next one, which is right for a widget being
added at runtime and wrong here — the seed writes the id into BlockOrder in the
same breath, and a fixed one makes the starting install identical everywhere,
which is what a test can assert against and a support answer can name.

It carries the same `w_` prefix every widget id has, so isWidgetID reads it as
one and it cannot collide with a category slug.
*/
const defaultHealthWidgetID = "w_000000000001"

// defaultNotesWidgetID is the notes widget a fresh install ships with, and the
// one existing installs get once (migrateNotesWidgetOnFirstPage). Fixed for the
// same reason as the health widget's.
const defaultNotesWidgetID = "w_000000000002"

// defaultFeedNewsWidgetID is the Watch feeds news widget a fresh install ships
// with, and the one existing installs get once (migrateFeedNewsWidgetOnFirstPage).
const defaultFeedNewsWidgetID = "w_000000000004"

// defaultGardenWidgetID is the garden a fresh install ships with, and the one
// existing installs get once (migrateGardenWidgetOnFirstPage).
const defaultGardenWidgetID = "w_000000000005"

func defaultGardenWidget() Widget {
	return Widget{ID: defaultGardenWidgetID, Type: WidgetTypeGarden, Config: map[string]any{}}
}

// defaultThemeID is the theme a fresh install starts on. Existing dashboards
// keep whatever they already have.
const defaultThemeID = "tarnished-brass-dark"

// defaultThemeLightID is the light counterpart auto dark mode switches to.
const defaultThemeLightID = "tarnished-brass-light"

// auroraGlassThemeID and auroraGlassThemeLightID are where the one-time move of
// v1.22.0 puts an install (migrateToAuroraGlass). They were the defaults then;
// the move keeps them so its dialog still tells the truth.
const (
	auroraGlassThemeID      = "aurora-glass-dark"
	auroraGlassThemeLightID = "aurora-glass-light"
)

/*
The fallback depth and glow.

Glass and a soft glow: the answer for a theme with no archetype of its own
(themeIdealDepth, themeIdealGlow), and what an incomplete settings file gets.
A fresh install itself is on "follow", so its theme answers -- Slate, a
glass theme, draws at glass with a soft glow. Contrast
stays at defaultInkGap, which reads as Normal in Appearance, and the backdrop
is the theme's own.
*/
const (
	defaultThemeDepth   = "glass"
	defaultGlowStrength = "soft"
)

type ThemeIconStylingEntry struct {
	Enabled   bool    `json:"enabled"`
	Style     string  `json:"style"`
	Intensity float64 `json:"intensity"`
}

// defaultThemeIconStyling writes out, for the two themes a fresh install starts
// on, what the dashboard would now assume anyway: harmonisation on, muted, at
// half intensity.
//
// It is no longer what makes the feature default to on -- an absent entry means
// on, decided in normalizeEntry in theme-icon-styling.js, because seeding could
// only ever name a couple of the two hundred-odd themes and every other one was
// silently off. This stays because config's "Only changed" filter compares a
// setting against the stored defaults, and a field that has no default recorded
// reads as changed on an install nobody has touched.
func defaultThemeIconStyling() map[string]ThemeIconStylingEntry {
	entry := ThemeIconStylingEntry{Enabled: true, Style: "muted", Intensity: 0.5}
	return map[string]ThemeIconStylingEntry{
		defaultThemeID:      entry,
		defaultThemeLightID: entry,
	}
}

// QuickStartState tracks first-run quick-start progress, persisted per-user in
// settings JSON (not client localStorage) so it is consistent across devices.
type QuickStartState struct {
	Dismissed           bool `json:"dismissed"`           // Checklist completed or dismissed
	VisitedConfig       bool `json:"visitedConfig"`       // Opened Config → General (checklist item)
	SeenCheatsheet      bool `json:"seenCheatsheet"`      // Opened the keyboard cheat sheet (checklist item)
	SeenAnalyticsNotice bool `json:"seenAnalyticsNotice"` // Legacy: dismissed the old card that merely announced analytics was on. Not a choice — see AnalyticsChoiceMade.
	AnalyticsChoiceMade bool `json:"analyticsChoiceMade"` // User actively answered the opt-in card (turned it on, or declined)
	// Unix seconds before which the opt-in card stays hidden. Set when the user
	// leaves the question open (closes the card or reads the detail without
	// deciding) so a hesitant user is not asked again on the very next load.
	AnalyticsAskAfter int64 `json:"analyticsAskAfter,omitempty"`
	// How often the question has been put off, indexing a backoff schedule so
	// each further hesitation waits longer than the last.
	AnalyticsSnoozes int `json:"analyticsSnoozes,omitempty"`
	// Unix seconds when the opt-in card was first put on screen. The install
	// count card waits a couple of days after this so the two do not arrive
	// together. Zero means never asked.
	AnalyticsAskedAt int64 `json:"analyticsAskedAt,omitempty"`
	// TemplatePicked is the start guide's answer: a bundled template's
	// id, or "keep" for the starter links. Empty means the card has not been
	// answered and comes before the checklist.
	TemplatePicked string `json:"templatePicked,omitempty"`
	// TagDemoShown is set once the start guide has shown the example tag cloud,
	// which it does a single time and only for a library with no tags.
	TagDemoShown bool `json:"tagDemoShown,omitempty"`
	// Same three-part state for the browser-notification invitation: whether it
	// was actually answered, how long it stays hidden after being left open, and
	// how often that has happened. Registering a device is per browser, so this
	// records the decision rather than the subscription.
	// No omitempty, unlike the two below: this is a decision, and "declined"
	// is an answer. Omitted, false reached the browser as undefined, so
	// anything comparing it strictly -- the re-ask button's own spec among
	// them -- saw a value that was never sent. AnalyticsChoiceMade, which this
	// mirrors, has always been sent whole.
	PushChoiceMade bool  `json:"pushChoiceMade"`
	PushAskAfter   int64 `json:"pushAskAfter,omitempty"`
	PushSnoozes    int   `json:"pushSnoozes,omitempty"`
	// Bookmark counts at the moment setup finished. The checklist ticks "add a
	// bookmark" / "tag a bookmark" only once the user gets past these, so the
	// seeded example bookmarks (which already carry tags) do not tick them for
	// free. -1 means "not captured yet".
	BaselineBookmarks int `json:"baselineBookmarks"`
	BaselineTagged    int `json:"baselineTagged"`
	// StepsDone lists the start guide's steps the reader has done or ticked
	// off, by id: the ones the app cannot measure are kept here.
	StepsDone []string `json:"stepsDone,omitempty"`
	// CompletedAt is when the start guide was finished or closed, in Unix
	// seconds. The corner cards wait a few minutes after it, so they do not
	// arrive on the heels of the setup. Zero means never finished.
	CompletedAt int64 `json:"completedAt,omitempty"`
	// ChoiceAt is when the first screen of a fresh install was answered (or
	// closed, which keeps the examples), in Unix seconds; OwnLinkAt when the
	// first link of the reader's own turned up after it. The app stays quiet
	// between the two, for three days at most (first_start.go). Both only go
	// from zero to a time: SaveSettings keeps the stored value.
	ChoiceAt  int64 `json:"choiceAt,omitempty"`
	OwnLinkAt int64 `json:"ownLinkAt,omitempty"`
}

func isValidFontPreset(s string) bool {
	switch s {
	case "source-code-pro", "jetbrains-mono", "ibm-plex-mono", "inter", "ibm-plex-sans", "dm-sans", "system", "custom":
		return true
	default:
		return false
	}
}

func normalizeFontPreset(s string) string {
	if isValidFontPreset(s) {
		return s
	}
	return "source-code-pro"
}

// Shortcut label visibility. "hover" means the label is on screen only while
// the row is under the pointer or carries the keyboard selection, which lets
// the bookmark name have the width the label would otherwise hold.
const (
	shortcutDisplayAlways = "always"
	shortcutDisplayHover  = "hover"
	shortcutDisplayNever  = "never"
)

// Empty reads as "always" on purpose, and so does anything unrecognised: an
// unreadable value must not be the reason a dashboard's labels disappear. The
// fresh-install default is "hover" and is written by the constructors, not
// inferred here -- see deriveShortcutDisplay for how an upgrade is read.
func normalizeShortcutDisplay(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case shortcutDisplayHover:
		return shortcutDisplayHover
	case shortcutDisplayNever:
		return shortcutDisplayNever
	default:
		return shortcutDisplayAlways
	}
}

func normalizeFontSize(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "xs", "s", "sm", "m", "lg", "l", "xl":
		return strings.ToLower(strings.TrimSpace(s))
	case "small":
		return "s"
	case "medium":
		return "m"
	case "large":
		return "l"
	default:
		return "m"
	}
}

type ColorTheme struct {
	Light   ThemeColors            `json:"light"`
	Dark    ThemeColors            `json:"dark"`
	BuiltIn map[string]ThemeColors `json:"builtIn"`
	Custom  map[string]ThemeColors `json:"custom"` // Custom themes with dynamic keys
	// CustomOrder is the order the reader put Custom in. A Go map is written
	// with its keys sorted, so ↑/↓ in Custom themes lasted until a reload.
	CustomOrder []string `json:"customOrder,omitempty"`
	// Redrawn is the round of shipped-theme changes this file has been through,
	// see builtInThemesRedrawn. A file without it is still from before.
	Redrawn int `json:"redrawn,omitempty"`
}

type ThemeColors struct {
	Name                string `json:"name,omitempty"` // Optional name for custom themes
	TextPrimary         string `json:"textPrimary"`
	TextSecondary       string `json:"textSecondary"`
	TextTertiary        string `json:"textTertiary"`
	BackgroundPrimary   string `json:"backgroundPrimary"`
	BackgroundSecondary string `json:"backgroundSecondary"`
	BackgroundDots      string `json:"backgroundDots"`
	BackgroundModal     string `json:"backgroundModal"`
	BorderPrimary       string `json:"borderPrimary"`
	BorderSecondary     string `json:"borderSecondary"`
	/*
	 * AccentPrimary is the theme's own colour — what a focus ring, an active
	 * tab and a hovered row are painted in.
	 *
	 * It used to be the success colour, because there was only one accent and
	 * that was it. The result was that every theme accented green or teal
	 * whatever it was called, since "this link answers" and "this is a
	 * Mulberry Silk install" were the same value.
	 *
	 * Optional, and empty means the old behaviour: a theme written before this
	 * field existed, or a custom one somebody made, keeps accenting in its
	 * success colour rather than suddenly losing its accent entirely.
	 */
	AccentPrimary string `json:"accentPrimary,omitempty"`
	AccentSuccess string `json:"accentSuccess"`
	AccentWarning string `json:"accentWarning"`
	AccentError   string `json:"accentError"`

	/*
	 * AccentInfo is the fourth semantic colour: not good, not a warning, not
	 * wrong -- a kind of thing. It tells the news stream's feature rows from
	 * its posts, a filter completion from a finder in the search list, and
	 * marks the note field you are typing in.
	 *
	 * The stylesheet has asked for it in seven places since long before this
	 * field existed, and nothing ever answered: every one of those uses fell
	 * through to a hard-coded #60A5FA, so a paper theme and a green terminal
	 * both carried the same foreign blue. Left empty it is derived from the
	 * palette (see themeAccentInfo), which is what the other 218 of the 222
	 * built-in themes rely on.
	 */
	AccentInfo string `json:"accentInfo,omitempty"`

	/*
	 * SurfaceStep is how far apart the rungs of the surface ladder sit, as a
	 * multiplier on the 3/6/9% of text colour each one mixes in.
	 *
	 * The rungs themselves stay derived rather than declarable, and that is
	 * deliberate: they are mixed from background-primary, text-primary and the
	 * accent, they scale on --theme-depth, and theme-ink.css derives the
	 * secondary and tertiary ink *from* surface-2. A theme that named a
	 * surface outright would take its own depth control out of service and
	 * move the ink floor with it. How far apart the steps sit is the part a
	 * palette can have an opinion about without any of that following.
	 *
	 * 0.6 to 1.8, with 1 the ladder as it was. Left empty it is derived from
	 * how much room the palette has between its page and its ink -- see
	 * themeSurfaceStep.
	 */
	SurfaceStep float64 `json:"surfaceStep,omitempty"`

	/*
	 * Character. Everything above is colour; everything below is what a theme
	 * is allowed to be besides a palette.
	 *
	 * Thirteen flat colours is why 214 themes look like one theme in 214
	 * tints: two themes can differ in hue and in nothing else -- not in shape,
	 * not in weight, not in whether their surfaces are solid. These fields are
	 * the difference between recolouring the dashboard and theming it.
	 *
	 * All optional, and the zero value of each one is exactly today's
	 * behaviour, so every existing theme and every theme somebody made
	 * themselves keeps rendering the way it does now. Same arrangement as
	 * AccentPrimary when it arrived.
	 */

	// SurfaceAlpha is how solid a raised surface is, 0.2 to 1. Below 1 the
	// theme becomes glass -- cards let the backdrop through. Only spent at
	// data-depth="glass"; the other depths keep surfaces solid, because a
	// reader who asked for flat did not ask to see through things.
	SurfaceAlpha float64 `json:"surfaceAlpha,omitempty"`

	// SurfaceBlur is the backdrop-filter blur behind those surfaces, in
	// pixels, 0 to 32. Translucency without blur is a window; with it, glass.
	SurfaceBlur float64 `json:"surfaceBlur,omitempty"`

	// SurfaceGlow is how much of the accent bleeds out around a raised
	// surface, 0 to 1.
	//
	// Unset means work it out -- themeSurfaceGlow (handlers.go) derives a
	// modest one from the theme's own accent and page, so that the 218 themes
	// written before this field existed are not all flat by omission. A theme
	// that wants no glow at all says so with a negative number; only a
	// declared value can reach 1.
	SurfaceGlow float64 `json:"surfaceGlow,omitempty"`

	// RadiusScale multiplies the radius tokens, 0.05 to 1.6. A terminal theme
	// sets 0.05 and turns square; a glass theme sets 1.4 and softens. This is
	// the cheapest shape lever there is -- one number moves 352 corners.
	// Unset is zero and reads as 1, so square is 0.05 rather than 0.
	RadiusScale float64 `json:"radiusScale,omitempty"`

	// LabelTransform and LabelSpacing and LabelWeight govern the category
	// title, the one element that names a section and so the one place where a
	// terminal reads as a terminal. The first two already existed as derived
	// tokens with a hand-kept list of theme ids above them in theme-depth.css;
	// a theme can now say it for itself.
	LabelTransform string `json:"labelTransform,omitempty"` // none | uppercase | lowercase
	LabelSpacing   string `json:"labelSpacing,omitempty"`   // an em length, e.g. "0.14em"
	LabelWeight    int    `json:"labelWeight,omitempty"`    // 400-800

	// Sheen is how much light a raised surface catches, 0 to 1: a lit band
	// across its top, a brighter top edge and a lift on hover. Unset is the
	// faint wash every theme had before, so nothing changes until a theme
	// asks. Only spent at rich and glass depth; flat stays flat.
	Sheen float64 `json:"sheen,omitempty"`

	// Backdrop names one of the backdrop recipes (see themeBackdropRecipes in
	// handlers.go). Empty leaves the choice to themeBackdropChoice for a
	// built-in theme, and to the archetype and then the hash of its id for any
	// other. A custom theme sets it to choose a recipe of its own.
	Backdrop string `json:"backdrop,omitempty"`

	// MaterialStyle is how this theme is drawn: "classic" or "signature", or empty for the
	// install-wide choice. The reader can set it per theme.
	MaterialStyle string `json:"materialStyle,omitempty"`

	// Collection names the set a theme belongs to, for the browser's
	// collection chip. Empty is no collection: the older themes, and any
	// custom one, are in none and show under All only.
	Collection string `json:"collection,omitempty"`

	/*
	 * Archetype. The fields above are one number each, and filling in nine of
	 * them per theme is how 218 of the 242 entries ended up saying nothing at
	 * all: every one of them was a separate decision nobody had a reason to
	 * make. An archetype is one word that answers all nine at once -- what
	 * kind of thing a surface is, as opposed to what colour it is.
	 *
	 * It never wins. An archetype fills in what a theme leaves blank, and any
	 * field the theme states for itself beats it (see resolveArchetype). So
	 * the 24 entries that already carry character keep exactly what they have.
	 */

	// Character names the archetype, from themeArchetypes. Empty means the
	// theme says nothing and the derivations behave exactly as before.
	Character string `json:"character,omitempty"`

	// GrainAngle and GrainScale draw the repeating light a brushed or woven
	// surface catches: an angle in degrees, and a strength of 0 to 1. Zero
	// scale draws nothing, which is every theme that does not ask.
	GrainAngle float64 `json:"grainAngle,omitempty"`
	GrainScale float64 `json:"grainScale,omitempty"`

	/*
	 * The surfaces this theme was drawn for.
	 *
	 * Depth and Glow and Effects are settings the reader owns, but each theme
	 * has an answer that suits it: a glass palette wants a different depth
	 * than the same archetype on black. With the setting on "follow", these
	 * are what a theme brings with it when it is picked; the reader can still
	 * change them, per theme, and Reset theme comes back here.
	 *
	 * Empty means work it out -- themeIdealDepth and friends derive one from
	 * the palette and the archetype, so a theme that says nothing is not flat
	 * by omission.
	 */
	Depth   string `json:"depth,omitempty"`   // flat | soft | rich | vivid | glass
	Glow    string `json:"glow,omitempty"`    // off | soft | full
	Effects string `json:"effects,omitempty"` // off | held | full

	// Surface is how this theme draws a category and a widget when nothing
	// overrides it: glass | card | open. Empty falls back as
	// themeIdealCatSurface says, so every theme written before it keeps working.
	Surface string `json:"surface,omitempty"`

	// Look is what a theme of the reader's own brings along when it is
	// picked; see theme_look.go. Never kept on a built-in.
	Look *ThemeLook `json:"look,omitempty"`
}

type Store interface {
	// Bookmarks - per page only
	GetBookmarksByPage(pageID int) []Bookmark
	GetAllBookmarks() []Bookmark
	BookmarkURLExists(url string) bool
	SaveBookmarksByPage(pageID int, bookmarks []Bookmark) error
	SaveBookmarksByPageCarrying(pageID int, bookmarks []Bookmark, carry func(next, stored []Bookmark)) ([]Bookmark, error)
	// SaveBookmarksByPageCarryingAt and SaveCategoriesByPageAt refuse a save made
	// from a page that has changed since; see page_rev.go.
	SaveBookmarksByPageCarryingAt(pageID int, bookmarks []Bookmark, carry func(next, stored []Bookmark), expectRev string) ([]Bookmark, PageRevMove, error)
	SaveCategoriesByPageAt(pageID int, categories []Category, expectRev string) (PageRevMove, error)
	PageRev(pageID int) string
	getAllBookmarksChecked() ([]Bookmark, bool)
	trashedBookmarks() ([]Bookmark, error)
	SaveBookmarkPageUpdates(updates map[int][]Bookmark) error
	TrackBookmarkOpen(pageID int, index int) error
	TrackBookmarkOpenURL(pageID int, index int, url string) error
	MutateBookmarkAt(pageID int, index int, mutate func(*Bookmark) error) error
	MutateBookmarksOnPage(pageID int, mutate func([]Bookmark) ([]Bookmark, error)) error
	MutateBookmarkPages(pageIDs []int, mutate func(map[int][]Bookmark) (map[int][]Bookmark, error)) error
	// The ...Revs forms also answer what the write did to each page's
	// revision, for the tab that made it (page_rev.go).
	MutateBookmarksOnPageRevs(pageID int, mutate func([]Bookmark) ([]Bookmark, error)) (PageRevMoves, error)
	MutateBookmarkPagesRevs(pageIDs []int, mutate func(map[int][]Bookmark) (map[int][]Bookmark, error)) (PageRevMoves, error)
	AddBookmarkToPageRevs(pageID int, bookmark Bookmark) (PageRevMoves, error)
	DeleteBookmarkFromPageRevs(pageID int, bookmark Bookmark) (PageRevMoves, error)
	DeleteBookmarkAt(pageID int, index int) error
	AddBookmarkToPage(pageID int, bookmark Bookmark) error
	// MarkPageExamples marks a page's rows as examples (bookmark_example.go).
	MarkPageExamples(pageID int) error
	// The addresses noted at the first start's choice (first_start.go).
	SaveFirstStartLinks(choiceAt int64, links []string) error
	GetFirstStartLinks() ([]string, bool)
	DeleteBookmarkFromPage(pageID int, bookmark Bookmark) error
	// DeleteAllBookmarks empties every page's bookmarks while keeping pages/categories/settings.
	DeleteAllBookmarks() error
	// Categories - per page only
	GetCategoriesByPage(pageID int) []Category
	SaveCategoriesByPage(pageID int, categories []Category) error
	MutateCategoriesByPage(pageID int, mutate func([]Category) ([]Category, bool)) error
	PreviewCategoriesByPage(pageID int, categories []Category) (CategoryRemapPreview, error)
	// Finders
	GetFinders() []Finder
	SaveFinders(finders []Finder) error
	// FindersRev, SaveFindersAt and NoteFinderUse: see finders_rev.go.
	FindersRev() string
	SaveFindersAt(finders []Finder, expectRev string) (string, error)
	NoteFinderUse(shortcut string, at int64) (bool, error)
	// Pages
	GetPages() []Page
	// Widgets and the order every block on a page is drawn in. One pair,
	// because an order is only meaningful beside the things it orders.
	GetPageBlocks(pageID int) ([]Widget, []string)
	SavePageBlocks(pageID int, widgets []Widget, order []string) error
	// SavePageBlocksAt: see layout_rev.go.
	SavePageBlocksAt(pageID int, widgets []Widget, order []string, expectRev string) (string, error)
	// InsertWidgetAfter adds one widget right after another, read and written
	// under one lock (see widgets.go).
	InsertWidgetAfter(pageID int, sourceID string, widget Widget) error
	// LayoutHistory is a page's earlier arrangements, newest first; RestoreLayout
	// saves one back and always keeps the layout it replaces (see layout_history.go).
	LayoutHistory(pageID int) []LayoutSnapshot
	RestoreLayout(pageID int, widgets []Widget, order []string) error
	// PageHistory is a page's earlier link states (page_history.go);
	// RestorePageHistory puts one back, checked against expectRev.
	PageHistory(pageID int) PageHistoryView
	RestorePageHistory(pageID int, entryID string, alsoGroup bool, expectRev string, trashChecks map[string][]NetCheck) (PageHistoryRestore, error)
	SavePage(page Page) error
	// EnsureUnsortedPage returns the reserved hidden "Unsorted" page, creating it on first use.
	EnsureUnsortedPage() (Page, error)
	DeletePage(pageID int) error
	GetPageOrder() []int
	SavePageOrder(order []int) error
	AppendToPageOrder(pageID int) error
	RemoveFromPageOrder(pageID int) error
	// Settings
	GetSettings() Settings
	SaveSettings(settings Settings) error
	// Colors
	GetColors() ColorTheme
	ResetColors() (ColorTheme, error)
	SaveColors(colors ColorTheme) error
	// Reset
	ResetAllData() error
	// TakeDefaultBookmarkIconPrefetch reports whether default bookmarks were just created and clears the flag.
	TakeDefaultBookmarkIconPrefetch() bool
	// MergePrefetchBookmarkIcons applies icon filenames to bookmarks when index/URL still match and
	// the icon is empty, or the update sets Overwrite.
	MergePrefetchBookmarkIcons(pageID int, updates []PrefetchIconUpdate) int
	// GetDataRevision returns a fingerprint of on-disk data for client cache invalidation.
	GetDataRevision() string
	// GetSettingsRevision fingerprints only what decides how the app looks and
	// behaves, so a polling client can tell a config change from a data change.
	GetSettingsRevision() string
	// InvalidateReadCache drops in-memory read caches after out-of-band disk writes (import/restore).
	InvalidateReadCache()
	// ReplaceDataFiles runs out-of-band disk writes (a restore) under the store lock.
	ReplaceDataFiles(write func() error) error
	/*
		DataGeneration counts writes, so a cache built from this store can tell
		whether the data moved under it.

		A number rather than a timestamp: two writes inside the same
		millisecond are two generations, and a clock that steps backwards
		cannot make a stale cache look fresh. Only ever compared for equality
		-- what it counts is not interesting, only that it changed.
	*/
	DataGeneration() uint64
	// Inbox
	GetInboxItems() []InboxLink
	AddInboxLink(link InboxLink, dedupe bool, maxItems int) (InboxLink, []InboxLink, error)
	AddInboxLinks(links []InboxLink) ([]InboxLink, error)
	RestoreInboxLink(link InboxLink, maxItems int) (InboxLink, error)
	RestoreInboxLinkEvicting(link InboxLink, maxItems int, dedupe bool) (InboxLink, []InboxLink, error)
	DeleteInboxLink(id string) error
	UpdateInboxLink(id string, mutate func(*InboxLink) error) (InboxLink, error)
	BatchInboxLinks(ids []string, mutate func(*InboxLink) bool) ([]InboxLink, []string, error)
	// removeUnusedIconFile deletes a stored favicon file when no bookmark or inbox
	// item still references it (best-effort). Called after an inbox item that owned
	// the icon is deleted or promoted, so its file does not linger in data/icons/.
	removeUnusedIconFile(fileName string)

	// Inbox stats (durable aggregate; survives triaged-away items)
	RecordInboxEvent(evt InboxEvent)
	RecordInboxEvents(evts []InboxEvent)
	removeUnusedIconFiles(fileNames []string)
	GetInboxStats() InboxStats

	// Trash (deleted bookmarks, pages and categories, restorable for 30 days)
	GetTrashItems() []TrashedBookmark
	// TrashLimits is how long a deleted item waits, and how many the trash holds.
	TrashLimits() (days, maxItems int)
	RestorePage(snapshot TrashedPage) error
	AddTrashedBookmarks(entries []TrashedBookmark) error
	ReturnTrashItem(item TrashedBookmark) error
	TakeTrashItem(id string) (TrashedBookmark, error)
	DeleteTrashItem(id string) error
	EmptyTrash() (int, error)
	PruneTrash() (int, error)
}

// PrefetchIconUpdate is a merge-safe favicon write keyed by bookmark index and canonical URL.
type PrefetchIconUpdate struct {
	Index  int
	URLKey string
	Icon   string
	// Overwrite replaces an icon the bookmark already has. Off by default so the
	// background prefetch can never clobber a user-chosen icon; the "refresh all
	// favicons" command sets it deliberately.
	Overwrite bool
	// Clear empties the icon instead: the icon sets know the address, and
	// its set icon shows in place of the favicon. Only with Overwrite.
	Clear bool
}

type FileStore struct {
	// layoutLast is when each page last had a layout snapshot filed (store lock).
	layoutLast                  map[int]time.Time
	settingsFile                string
	colorsFile                  string
	pageOrderFile               string
	dataDir                     string
	customThemesMigrationMarker string
	mutex                       sync.RWMutex
	readCache                   storeReadCache
	// dataGeneration is bumped by noteDataMutation, which every write goes
	// through. Read under the same lock the caches are.
	dataGeneration               uint64
	prefetchDefaultBookmarkIcons bool
	// lastGoodSettings is the last settings.json that was read and decoded.
	// A read that fails for another reason than a missing file answers with
	// it: defaults in its place were saved back over the real file by the
	// next settings write.
	lastGoodSettings   Settings
	lastGoodSettingsOK bool
	// revTrace is set only while a write that reports page revisions holds
	// the lock: each page file it writes, with the revision from before
	// (page_rev.go, lockReportingRevs).
	revTrace map[int]string
	// Page history (page_history.go), all under the store lock: when each
	// page last had a snapshot filed; a write that files one whatever the
	// burst rule says (a restore); the group id a write across pages files
	// under; and a write that files none at all (delete-all).
	historyLast  map[int]time.Time
	historyForce bool
	historyGroup string
	historyOff   bool
}

func NewStore() Store {
	root := ResolveDataDir()
	store := &FileStore{
		settingsFile:                filepath.Join(root, "settings.json"),
		colorsFile:                  filepath.Join(root, "colors.json"),
		pageOrderFile:               filepath.Join(root, "pages.json"),
		dataDir:                     root,
		customThemesMigrationMarker: filepath.Join(root, ".custom-themes-reset-v1"),
		readCache:                   newStoreReadCache(),
	}

	// Initialize default files if they don't exist
	store.initializeDefaultFiles()

	return store
}

// stampDefaultBookmarkCreatedAt dates the starter bookmarks to the moment the
// install was seeded, so CreatedAt carries a real value from the first run
// rather than the zero that "Recently added" and the age columns read as
// "unknown".
//
// Each entry is one millisecond after the one before it. A single shared
// timestamp would leave the recency sort with nothing to order by, making the
// list of starter bookmarks shuffle between renders; the offsets keep it in the
// order they are written here.
func stampDefaultBookmarkCreatedAt(bookmarks []Bookmark, now time.Time) {
	base := now.UnixMilli()
	for i := range bookmarks {
		bookmarks[i].CreatedAt = base + int64(i)
	}
}

func (fs *FileStore) initializeDefaultFiles() {
	fs.ensureDataDir()

	// Seed the starter pages. Every one of them only on a fresh install, with
	// no page file at all: a second page must never land on top of pages
	// someone made. Main alone, as before, when only its file is missing.
	mainPageBookmarksFile := filepath.Join(fs.dataDir, "bookmarks-1.json")
	if _, err := os.Stat(mainPageBookmarksFile); os.IsNotExist(err) {
		seedPages := []PageWithBookmarks{defaultMainPage()}
		fresh := !fs.hasAnyPageFile()
		if fresh {
			seedPages = defaultSeedPages()
		}
		// One clock across the pages, so the stamps stay distinct and in
		// written order over the whole seed, not per page.
		stampAt := time.Now()
		for _, seedPage := range seedPages {
			stampDefaultBookmarkCreatedAt(seedPage.Bookmarks, stampAt)
			// Examples until used (bookmark_example.go). Only on a fresh
			// install: main re-seeded on its own sits among pages someone
			// made. Not the test suite's minimal set either, which stands in
			// for the starter page as it was before examples were told apart.
			if fresh && !minimalSeed() {
				markSeedExamples(seedPage.Bookmarks)
			}
			stampAt = stampAt.Add(time.Duration(len(seedPage.Bookmarks)) * time.Millisecond)
			data, _ := json.MarshalIndent(seedPage, "", "  ")
			writeFileAtomic(filepath.Join(fs.dataDir, fmt.Sprintf("bookmarks-%d.json", seedPage.Page.ID)), data, 0644)
		}
		if fresh {
			data, _ := json.MarshalIndent(PageOrder{Order: defaultSeedPageIDs()}, "", "  ")
			writeFileAtomic(fs.pageOrderFile, data, 0644)
			// Links to judge, so the Inbox is not an empty view on day one.
			fs.seedStarterInbox(time.Now())
		}
		fs.markDefaultBookmarkIconPrefetch()
	}

	// An existing settings file from before it was private.
	restrictSettingsFile(fs.settingsFile)

	// Initialize settings if file doesn't exist
	if _, err := os.Stat(fs.settingsFile); os.IsNotExist(err) {
		defaultSettings := Settings{
			CurrentPage:                1,
			Theme:                      defaultThemeID,
			OpenInNewTab:               true,
			AnalyticsOptIn:             false,
			EnableSessionTips:          true,
			EnableTagSuggestionNotice:  true,
			DiscoverabilityState:       freshDiscoverabilityState(),
			EnableHealthReviewNotice:   true,
			EnableDockerUpdateNotice:   true,
			EnableHealthRecheckNotice:  true,
			EnableInboxExtensionNotice: true,
			EnableUpdatedNotice:        true,
			BellSound:                  true,
			RestScreenEnabled:          true,
			RestScreenMinutes:          defaultRestScreenMinutes,
			EnableSectionTours:         true,
			ShowShortcutTooltips:       false,
			ShowGridKeyLegend:          true,
			ShowModeStrip:              true,
			ShortcutOpenMode:           "delay",
			RememberScrollPosition:     true,
			DetectSoftNotFound:         true,
			DomainExpiry:               true,
			TagLookupOnline:            true,
			ColumnsPerRow:              3,
			FontSize:                   "m",
			ShowTitle:                  true,
			ShowDate:                   true,
			ShowTime:                   true,
			TimeFormat:                 "24h",
			DateFormat:                 "short-slash",
			ShowWeatherWithDate:        true,
			WeatherSource:              "manual",
			WeatherLocation:            "",
			WeatherUnit:                "celsius",
			NotesProcessing:            "server",
			WeatherRefreshMinutes:      30,
			ShowConfigButton:           true,
			ShowPagesButton:            true,
			ShowInboxButton:            true,
			ShowDashboardButton:        true,
			ShowSearchButton:           true,
			ShowAddBookmarkButton:      true,
			// Every action button is on: the bar is where a new reader
			// learns what the keys do, and the fold keeps a full bar tidy.
			ShowFindersButton:    true,
			ShowCommandsButton:   true,
			ShowRecentButton:     true,
			ShowTagCloudButton:   true,
			ShowSearchFlowBanner: true,
			ShowCheatSheetButton: true,
			ShowEditModeButton:   true,
			PushNotifyNews:       true,
			PushNotifyReminders:  true,
			// A new install has no older checklist to put rows back into.
			LinkPreviewPartsUpgraded:        true,
			LinkPreviewRelatedOffered:       true,
			HideToastsMobile:                true,
			MobileHome:                      "search",
			HideCornerCardsMobile:           true,
			ShowFeedWatchIcon:               true,
			FeedWatchWindowMinutes:          60,
			FeedWatchExpireHours:            24,
			FeedWatchNewsView:               "paper",
			FeedStatsEnabled:                true,
			FeedStatsKeepDays:               90,
			ShowThemeStudioButton:           true,
			ShowHomeBar:                     true,
			QuickLaunchButton:               true,
			QuickLaunchGesture:              true,
			QuickLaunchTurns:                defaultQuickLaunchTurns,
			QuickLaunchSource:               quickLaunchSourceMix,
			QuickLaunchCount:                defaultQuickLaunchCount,
			QuickLaunchAutoClose:            defaultQuickLaunchAutoClose,
			ShowCollapseAllButton:           true,
			ShowStatus:                      true,
			ColorizeStatus:                  true,
			MonitorEmphasis:                 "problems",
			NetToolsEnabled:                 true,
			NetToolsPing:                    "auto",
			NetToolsMaxChecks:               netDefaultMaxChecks,
			NetToolsDashboardBadges:         "problems",
			ShowPing:                        false,
			ShowStatusLoading:               false,
			SkipFastPing:                    false,
			StatusOfflineRetries:            3,
			StatusOfflineRetryDelayMs:       450,
			StatusRecheckIntervalMinutes:    5,
			GlobalShortcuts:                 true,
			HyprMode:                        false,
			LockLayout:                      false,
			AnimationsEnabled:               true,
			AnimationSpeed:                  "normal",
			ViewAnimationsEnabled:           true,
			EnableCustomTitle:               false,
			CustomTitle:                     "",
			ShowPageInTitle:                 false,
			ShowPageNamesInTabs:             false,
			MaxPageTabs:                     defaultMaxPageTabs,
			MaxHeaderActions:                defaultMaxHeaderActions,
			HeaderClockPlacement:            defaultHeaderClockPlacement,
			Celebrations:                    celebrationsQuiet,
			PageSwitcherStyle:               defaultPageSwitcherStyle,
			HeaderButtonStyle:               defaultHeaderButtonStyle,
			ActionBarPosition:               defaultActionBarFresh,
			ActionBarAutoHideSeconds:        defaultActionBarAutoHide,
			ActionBarIntroStyle:             "off",
			ActionBarSize:                   defaultActionBarSize,
			ActionBarEnabled:                true,
			ShowActionKeys:                  false,
			EnableCustomFavicon:             false,
			CustomFaviconPath:               "",
			EnableCustomFont:                false,
			CustomFontPath:                  "",
			Language:                        "en",
			InterleaveMode:                  false,
			ShowPageTabs:                    true,
			AlwaysCollapseCategories:        false,
			HideEmptyCategories:             true,
			EnableFuzzySuggestions:          false,
			FuzzySuggestionsStartWith:       false,
			KeepSearchOpenWhenEmpty:         false,
			ShowIcons:                       true,
			ShowLinkPreviewCards:            true,
			LinkPreviewMode:                 "hover",
			ShowSiteNews:                    true,
			PreviewImageCacheMB:             200,
			LinkPreviewHoverDelayMs:         400,
			ShowShortcuts:                   true,
			ShortcutDisplay:                 shortcutDisplayAlways,
			ShowPinIcon:                     false,
			ShowNoteIcon:                    true,
			ShowVideoIcon:                   true,
			IncludeFindersInSearch:          true,
			SortMethod:                      "order",
			LayoutPreset:                    "masonry",
			MaterialStyle:                   materialSignature,
			NeutralAccent:                   neutralAccentTheme,
			ThemeDepth:                      surfaceFollow,
			GlowStrength:                    surfaceFollow,
			ThemeEffects:                    surfaceFollow,
			CategorySurface:                 surfaceFollow,
			WidgetSurface:                   "auto",
			WidgetOpacity:                   defaultWidgetOpacity,
			SurfaceFollowMigrated:           true,
			SurfaceDefaultsMigrated:         true,
			DepthDefaultFlatMigrated:        true,
			GridDefaultsMigrated:            true,
			FontSizeLgMigrated:              true,
			FontDefaultInterMigrated:        true,
			AuroraGlassMigrated:             true,
			HolidayLookDone:                 true,
			FontDefaultMonoMigrated:         true,
			LauncherDefaultsMigrated:        true,
			ActionButtonsAllOnMigrated:      true,
			ActionKeysOffMigrated:           true,
			ActionBarRightMigrated:          true,
			HeaderClockClassicMigrated:      true,
			FirstRunInstall:                 true,
			LanguageFromBrowser:             true,
			FirstRunAt:                      time.Now().UnixMilli(),
			HeaderActionsDefaultTwoMigrated: true,
			PageSwitcherTextMigrated:        true,
			PageSwitcherClassicMigrated:     true,
			NewBookmarkPeriodicMigrated:     true,
			TagCloudDefaultMigrated:         true,
			RowHighlight:                    "subtle",
			InkGap:                          defaultInkGap,
			ThemeBackdrop:                   surfaceFollow,
			BackdropTuning:                  defaultBackdropTuning(),
			CategoryHeaderStyle:             categoryHeaderThemeOwn,
			CategoryHeaderSize:              "s",
			CategoryHeaderSmallMigrated:     true,
			ShowCategoryIcon:                true,
			BackgroundPattern:               "auto",
			BackgroundOpacity:               1,
			FontWeight:                      "normal",
			FontPreset:                      "source-code-pro",
			AutoDarkMode:                    false,
			ShowSmartRecentCollection:       false,
			ShowSmartTodayCollection:        true,
			ShowSmartStaleCollection:        false,
			ShowSmartMostUsedCollection:     false,
			SmartTodayLimit:                 8,
			SmartRecentLimit:                50,
			SmartStaleLimit:                 50,
			SmartMostUsedLimit:              25,
			CategoryItemLimit:               15,
			QuickStart:                      QuickStartState{BaselineBookmarks: -1, BaselineTagged: -1},
			SmartTodayWorkKeywords:          "calendar,mail,gmail,outlook,notion,docs,drive,github,gitlab,jira,slack,teams",
			SmartTodayEveningKeywords:       "youtube,spotify,netflix,reddit",
			SmartTodayWeekendKeywords:       "news,weather,maps",
			SmartTodayPageIds:               defaultSmartTodayPageIDs(),
			SmartRecentPageIds:              []int{},
			SmartStalePageIds:               []int{},
			SmartMostUsedPageIds:            []int{},
			SmartAddedPageIds:               []int{},
			SmartAddedLimit:                 20,
			RowTagsMax:                      2,
			FaviconRefreshPolicy:            "on-save",
			OnboardingCompleted:             false,
			ConfigBookmarksSort:             defaultConfigBookmarksSort,
			ConfigBookmarksPageSize:         defaultConfigBookmarksPageSize,
			BmViewRowColors:                 true,
			BmViewCloseOutside:              true,
			BmViewBadge:                     true,
			InboxViewUnreadMark:             true,
			InboxViewCloseOutside:           true,
			InboxViewBadge:                  true,
			BookmarkDeleteConfirmFrom:       defaultBookmarkDeleteConfirmFrom,
			DefaultMonitorIntervalMin:       defaultMonitorIntervalMinutes,
			NewBookmarkCheckMode:            defaultNewBookmarkCheckMode,
			BookmarkStaleDays:               defaultBookmarkStaleDays,
			BookmarkArchiveUrl:              defaultBookmarkArchiveUrl,
			ThemeIconStyling:                defaultThemeIconStyling(),
			PackedColumns:                   true,
			DefaultCategorySpread:           true,
			CategorySpreadResetScope:        defaultCategorySpreadResetScope,
			// Was omitted here while both other Settings constructions set it,
			// so a fresh install was served "" for a field whose documented
			// default is "none". Harmless to the rendering, which treats an
			// empty value as none, but it made the setting permanently unequal
			// to its own default — so config offered a reset for it on an
			// install nobody had touched.
			BackgroundType:                 "none",
			LauncherIconSize:               "normal",
			PasteUrlQuickAdd:               true,
			InboxEnabled:                   true,
			UnsortedEnabled:                true,
			SearchUnsorted:                 true,
			PasteDestination:               "ask",
			InboxDedupeUrls:                true,
			InboxShowInPageTabs:            true,
			InboxDeleteAfterPromote:        true,
			AllowLocalBookmarks:            true,
			AutoBackupEnabled:              true,
			HealthAutoRecheckEnabled:       true,
			DigestEnabled:                  true,
			DigestWeekday:                  defaultDigestWeekday,
			DigestTime:                     defaultDigestTime,
			DigestHealth:                   true,
			DigestUpdates:                  true,
			DigestUsage:                    true,
			DigestNews:                     true,
			DigestFeeds:                    true,
			HealthAutoRecheckIntervalHours: defaultHealthAutoRecheckIntervalHours,
			DockerUpdateInterval:           "off",
			DockerViewEnabled:              true,
			DiscoverApps:                   true,
			DockerStatsHistory:             true,
			DockerNotify:                   true,
			DockerUsageAlerts:              true,
			DockerViewCloseOutside:         true,
			// Set explicitly rather than left to the clamp, which would normalise
			// them on read anyway: a stored 0 / "" reads as a setting nobody
			// chose, and config compares against the documented default.
			ServerLogRetentionMode: serverLogModeTime,
			ServerLogMaxEntries:    serverLogDefaultMaxEntries,
			UpdateCheckEnabled:     true,
			InstallPingEnabled:     true,
		}
		data, _ := json.MarshalIndent(defaultSettings, "", "  ")
		writeFileAtomic(fs.settingsFile, data, 0644)
	}

	// Initialize default finders if file doesn't exist
	findersFile := fmt.Sprintf("%s/finders.json", fs.dataDir)
	if _, err := os.Stat(findersFile); os.IsNotExist(err) {
		defaultFinders := []Finder{
			{Name: "Brave Search", SearchUrl: braveSearchFinderURL, Shortcut: "b"},
			{Name: "DuckDuckGo", SearchUrl: "https://duckduckgo.com/?q=%s", Shortcut: "du"},
		}
		data, _ := json.MarshalIndent(defaultFinders, "", "  ")
		writeFileAtomic(findersFile, data, 0644)
	}

	// Initialize inbox if file doesn't exist
	inboxFile := inboxFilePath(fs.dataDir)
	if _, err := os.Stat(inboxFile); os.IsNotExist(err) {
		defaultInbox := InboxData{Version: inboxDataVersion, Items: []InboxLink{}}
		data, _ := json.MarshalIndent(defaultInbox, "", "  ")
		writeFileAtomic(inboxFile, data, 0644)
	}

	// Initialize colors if file doesn't exist
	if _, err := os.Stat(fs.colorsFile); os.IsNotExist(err) {
		defaultColors := getDefaultColors()
		data, _ := json.MarshalIndent(defaultColors, "", "  ")
		writeFileAtomic(fs.colorsFile, data, 0644)
	}

	// One-time migration: remove existing custom themes and reset active custom theme to dark.
	fs.migrateCustomThemesToUserManaged()
	fs.migrateLinkPreviewCardsDefaultOff()
	fs.migrateShortcutTooltipsDefaultOff()
	fs.migrateShortcutOpenModeDefaultInstant()
	fs.migrateHideEmptyCategoriesDefaultOn()
	fs.migrateConfigButtonDefaultOn()
	fs.migrateStripBookmarkPreviewImages()
	fs.migrateCustomPercentToGuess()
	fs.migrateNotesWidgetOnFirstPage()
	fs.migrateFeedNewsWidgetOnFirstPage()
	fs.migrateGardenWidgetOnFirstPage()
	fs.migrateCategoryIconsIntoNames()

}

/*
 * One-time migrations: a widget new installs ship with, on the first page of an
 * existing one.
 *
 * It goes last in the page's order so nothing already arranged moves, and it is
 * skipped when any page has a widget of that kind or the page is full. The
 * marker is set in every one of those cases, and after the write: a reader who
 * deletes the widget does not get it back on the next start.
 */
func (fs *FileStore) migrateNotesWidgetOnFirstPage() {
	fs.seedWidgetOnFirstPage("notesWidgetSeeded", Widget{ID: defaultNotesWidgetID, Type: WidgetTypeNotes, Config: notesStarterConfig()})
}

func (fs *FileStore) migrateFeedNewsWidgetOnFirstPage() {
	fs.seedWidgetOnFirstPage("feedNewsWidgetSeeded", Widget{ID: defaultFeedNewsWidgetID, Type: WidgetTypeFeedNews, Config: map[string]any{}})
}

func (fs *FileStore) migrateGardenWidgetOnFirstPage() {
	fs.seedWidgetOnFirstPage("gardenWidgetSeeded", defaultGardenWidget())
}

func (fs *FileStore) seedWidgetOnFirstPage(marker string, seed Widget) {
	if fs.migrationMarkerSet(marker) {
		return
	}
	pages := fs.GetPages()
	for _, page := range pages {
		widgets, _ := fs.GetPageBlocks(page.ID)
		for _, widget := range widgets {
			if widget.Type == seed.Type {
				fs.setMigrationMarker(marker)
				return
			}
		}
	}
	for _, page := range pages {
		if page.Hidden {
			continue
		}
		widgets, order := fs.GetPageBlocks(page.ID)
		if len(widgets) < widgetMaxPerPage {
			if err := fs.SavePageBlocks(page.ID, append(widgets, seed), append(order, seed.ID)); err != nil {
				return // unmarked: the next start tries again
			}
		}
		break
	}
	fs.setMigrationMarker(marker)
}

/*
 * One-time migration: custom-widget percentages saved before the scale choice.
 *
 * "percent" read 0..1 as a share and everything else as a percentage, so 0.8%
 * reported as 0.8 showed as 80%. It now means 0..100, with "share" for 0..1.
 * A field saved under the old reading moves to "percentAuto", which keeps it,
 * so nothing that showed right before shows differently after an update.
 */
func (fs *FileStore) migrateCustomPercentToGuess() {
	if fs.migrationMarkerSet("customPercentGuessMigrated") {
		return
	}
	for _, page := range fs.GetPages() {
		widgets, order := fs.GetPageBlocks(page.ID)
		changed := false
		for i := range widgets {
			if widgets[i].Type != WidgetTypeCustom {
				continue
			}
			fields, _ := widgets[i].Config["fields"].([]any)
			for _, raw := range fields {
				if field, ok := raw.(map[string]any); ok && field["format"] == "percent" {
					field["format"] = "percentAuto"
					changed = true
				}
			}
		}
		if changed {
			if err := fs.SavePageBlocks(page.ID, widgets, order); err != nil {
				return // unmarked: the next start tries again
			}
		}
	}
	fs.setMigrationMarker("customPercentGuessMigrated")
}

/*
 * One-time migration: take the cached image off every bookmark.
 *
 * Bookmarks carried a previewImage of their own and it held the remote address.
 * The card's shortcut path builds its picture straight from the bookmark
 * without asking the server, so those bookmarks kept loading the third party
 * even once preview media was cached locally -- on a real store, 21 bookmarks
 * against 16 entries in the cache itself.
 *
 * The preview cache is the one owner of cached media now, so the field is
 * cleared and never written again. Nothing is lost: the image comes back from
 * the cache, addressed by the source URL the cache still holds.
 */
func (fs *FileStore) migrateStripBookmarkPreviewImages() {
	// The marker is read and written as raw JSON rather than through
	// GetSettings/SaveSettings. Several migration markers here live only as a
	// key in settings.json with no field on Settings, so a struct round-trip
	// drops them and every one of those migrations runs again.
	if fs.migrationMarkerSet("previewImagesStrippedMigrated") {
		return
	}

	stripped := 0
	for _, page := range fs.GetPages() {
		_ = fs.MutateBookmarksOnPage(page.ID, func(bookmarks []Bookmark) ([]Bookmark, error) {
			stripped += stripBookmarkPreviewImages(bookmarks)
			return bookmarks, nil
		})
	}

	// Left unmarked on a write failure so the next start tries again; the walk
	// is idempotent.
	if !fs.setMigrationMarker("previewImagesStrippedMigrated") {
		return
	}
	if stripped > 0 {
		logInfo(logComponentStore, "took the cached image off %d bookmarks; the preview cache owns them now", stripped)
	}
}

// migrationMarkerSet reports whether a one-time migration has already recorded
// that it ran, reading settings.json as raw JSON so no key is disturbed.
func (fs *FileStore) migrationMarkerSet(key string) bool {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return false
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return false
	}
	if marker, ok := raw[key]; ok {
		var done bool
		return json.Unmarshal(marker, &done) == nil && done
	}
	return false
}

// setMigrationMarker records that a one-time migration ran, leaving every other
// key in settings.json exactly as it found it. Reports whether it stuck.
func (fs *FileStore) setMigrationMarker(key string) bool {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return false
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return false
	}
	raw[key] = json.RawMessage(`true`)

	out, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return false
	}
	return writeFileAtomic(fs.settingsFile, out, 0644) == nil
}

func (fs *FileStore) migrateCustomThemesToUserManaged() {
	if _, err := os.Stat(fs.customThemesMigrationMarker); err == nil {
		return
	}
	// The marker is a hidden file, and a data folder copied without those came
	// here with the reader's own themes in it. The next migration marks
	// settings.json: once that is there, the reset has been done.
	if fs.migrationMarkerSet("linkPreviewCardsOffMigrated") {
		_ = writeFileAtomic(fs.customThemesMigrationMarker, []byte("migrated"), 0644)
		return
	}

	colors := fs.GetColors()
	colors.Custom = map[string]ThemeColors{}
	if err := fs.SaveColors(colors); err != nil {
		return
	}

	settings := fs.GetSettings()
	settings.Theme = normalizeLegacyThemeID(settings.Theme)
	if !fs.isValidThemeIDFor(settings.Theme) {
		settings.Theme = defaultThemeID
		if err := fs.SaveSettings(settings); err != nil {
			return
		}
	}

	_ = writeFileAtomic(fs.customThemesMigrationMarker, []byte("migrated"), 0644)
}

func (fs *FileStore) migrateLinkPreviewCardsDefaultOff() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return
	}
	if migrated, ok := raw["linkPreviewCardsOffMigrated"]; ok {
		var done bool
		if json.Unmarshal(migrated, &done) == nil && done {
			return
		}
	}
	// An install created since link previews grew a mode has already answered
	// this question — with "hover", the default it was installed with. Without
	// this check the migration would switch the cards off on every new install
	// the first time it starts.
	if _, ok := raw["linkPreviewMode"]; ok {
		raw["linkPreviewCardsOffMigrated"] = json.RawMessage(`true`)
		if out, err := json.MarshalIndent(raw, "", "  "); err == nil {
			_ = writeFileAtomic(fs.settingsFile, out, 0644)
		}
		return
	}

	raw["showLinkPreviewCards"] = json.RawMessage(`false`)
	raw["linkPreviewMode"] = json.RawMessage(`"off"`)
	raw["linkPreviewCardsOffMigrated"] = json.RawMessage(`true`)

	out, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return
	}
	_ = writeFileAtomic(fs.settingsFile, out, 0644)
}

// migrateShortcutTooltipsDefaultOff turns the toolbar shortcut hints off once,
// for everyone.
//
// Unlike the fresh-install defaults changed elsewhere, this one reaches
// existing dashboards on purpose: the setting has been on since it existed and
// is written into every stored settings file, so a default change alone would
// have left every current install exactly as it was.
//
// The marker is what keeps it a one-time event. Without it the flip would run
// on every start and nobody could ever switch the hints back on — which is the
// difference between changing a default and taking a choice away.
func (fs *FileStore) migrateShortcutTooltipsDefaultOff() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return
	}
	if migrated, ok := raw["shortcutTooltipsOffMigrated"]; ok {
		var done bool
		if json.Unmarshal(migrated, &done) == nil && done {
			return
		}
	}

	raw["showShortcutTooltips"] = json.RawMessage(`false`)
	raw["shortcutTooltipsOffMigrated"] = json.RawMessage(`true`)

	out, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return
	}
	_ = writeFileAtomic(fs.settingsFile, out, 0644)
}

// migrateShortcutOpenModeDefaultInstant undoes v1.2.0's "Enter opens" default,
// once, for everyone still carrying it.
//
// v1.2.0 made typing stop opening anything: the list narrowed and Enter opened
// the top result. It was defensible on paper and wrong in the hand — a shortcut
// is a shortcut, and asking for a second key to finish it takes away the reason
// to have one. The default is "instant" again.
//
// A default change alone would reach nobody: the field is written into every
// settings file v1.2.0 touched. So installs still on "enter" — the value nobody
// chose, because it arrived as the default — are moved over. "delay" is left
// exactly as it is: that one can only be there because someone picked it.
//
// The marker keeps it a one-time event. Without it, anyone who preferred Enter
// and set it back would have it taken away again on the next restart, which is
// the difference between changing a default and removing a choice.
func (fs *FileStore) migrateShortcutOpenModeDefaultInstant() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return
	}
	if migrated, ok := raw["shortcutOpenModeInstantMigrated"]; ok {
		var done bool
		if json.Unmarshal(migrated, &done) == nil && done {
			return
		}
	}

	mode := ""
	if stored, ok := raw["shortcutOpenMode"]; ok {
		_ = json.Unmarshal(stored, &mode)
	}
	if mode == "" || mode == "enter" {
		raw["shortcutOpenMode"] = json.RawMessage(`"instant"`)
	}
	raw["shortcutOpenModeInstantMigrated"] = json.RawMessage(`true`)

	out, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return
	}
	_ = writeFileAtomic(fs.settingsFile, out, 0644)
}

func (fs *FileStore) migrateHideEmptyCategoriesDefaultOn() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return
	}
	if migrated, ok := raw["hideEmptyCategoriesMigrated"]; ok {
		var done bool
		if json.Unmarshal(migrated, &done) == nil && done {
			return
		}
	}

	raw["hideEmptyCategories"] = json.RawMessage(`true`)
	raw["hideEmptyCategoriesMigrated"] = json.RawMessage(`true`)

	out, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return
	}
	_ = writeFileAtomic(fs.settingsFile, out, 0644)
}

// One-time: turn the config header icon back on for existing installs. A broken
// hide selector and a DOM-removal bug could leave the button missing even when
// users wanted it; this migration resets visibility once on upgrade. Users can
// still turn it off afterwards in Config → Essentials.
func (fs *FileStore) migrateConfigButtonDefaultOn() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return
	}
	if migrated, ok := raw["configButtonDefaultOnMigrated"]; ok {
		var done bool
		if json.Unmarshal(migrated, &done) == nil && done {
			return
		}
	}

	raw["showConfigButton"] = json.RawMessage(`true`)
	raw["configButtonDefaultOnMigrated"] = json.RawMessage(`true`)

	out, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return
	}
	_ = writeFileAtomic(fs.settingsFile, out, 0644)
	fs.readCache.settingsOK = false
}

func (fs *FileStore) ensureDataDir() {
	os.MkdirAll(fs.dataDir, 0755)
}

// getDefaultNewPageCategories returns the default categories for a newly created page
func getDefaultNewPageCategories() []Category {
	return []Category{
		{ID: "others", Name: "dashboard.others"},
	}
}

func bookmarksReferenceCategories(bookmarks []Bookmark) bool {
	for _, bookmark := range bookmarks {
		if strings.TrimSpace(bookmark.Category) != "" {
			return true
		}
	}
	return false
}

func rebuildCategoriesFromBookmarkRefs(bookmarks []Bookmark) []Category {
	if !bookmarksReferenceCategories(bookmarks) {
		return nil
	}
	seen := make(map[string]struct{})
	out := make([]Category, 0)
	for _, bookmark := range bookmarks {
		id := strings.TrimSpace(bookmark.Category)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, Category{
			ID:         id,
			OriginalID: id,
			Name:       formatRecoveredCategoryName(id),
		})
	}
	return out
}

func formatRecoveredCategoryName(categoryID string) string {
	slug := strings.TrimSpace(categoryID)
	if slug == "" {
		return "Category"
	}
	if strings.HasPrefix(slug, "cat_") {
		name := strings.ReplaceAll(strings.TrimPrefix(slug, "cat_"), "_", " ")
		if name == "" {
			return slug
		}
		return name
	}
	return strings.ReplaceAll(strings.ReplaceAll(slug, "-", " "), "_", " ")
}

func (fs *FileStore) GetBookmarksByPage(pageID int) []Bookmark {
	fs.mutex.RLock()
	if cached, ok := fs.readCache.bookmarks[pageID]; ok {
		out := cloneBookmarks(cached)
		fs.mutex.RUnlock()
		return out
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	if cached, ok := fs.readCache.bookmarks[pageID]; ok {
		return cloneBookmarks(cached)
	}

	fs.ensureReadCacheMaps()
	fs.ensureDataDir()

	// Read directly from bookmarks-{pageID}.json
	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		// Only a missing file is an empty page. A failed read is not cached:
		// held as empty, the next save from a reader who saw it would replace
		// the whole page.
		if os.IsNotExist(err) {
			fs.readCache.bookmarks[pageID] = []Bookmark{}
		}
		return []Bookmark{}
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		logError(logComponentStore, "bookmarks-%d.json could not be parsed, the page shows as empty: %v", pageID, err)
		return []Bookmark{}
	}

	if pageWithBookmarks.Bookmarks == nil {
		fs.readCache.bookmarks[pageID] = []Bookmark{}
		return []Bookmark{}
	}
	for i := range pageWithBookmarks.Bookmarks {
		pageWithBookmarks.Bookmarks[i].PageID = pageID
		decodeBookmarkPreviewText(&pageWithBookmarks.Bookmarks[i])
	}

	fs.readCache.bookmarks[pageID] = cloneBookmarks(pageWithBookmarks.Bookmarks)
	return cloneBookmarks(pageWithBookmarks.Bookmarks)
}

func (fs *FileStore) readPageWithBookmarksLocked(pageID int) (PageWithBookmarks, error) {
	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		if os.IsNotExist(err) {
			return PageWithBookmarks{}, ErrBookmarkNotFound
		}
		return PageWithBookmarks{}, err
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return PageWithBookmarks{}, fmt.Errorf("decode bookmarks page %d: %w", pageID, err)
	}
	// Decoded here too, so the next write stores the characters.
	for i := range pageWithBookmarks.Bookmarks {
		decodeBookmarkPreviewText(&pageWithBookmarks.Bookmarks[i])
	}
	return pageWithBookmarks, nil
}

func (fs *FileStore) writePageWithBookmarksLocked(pageID int, pageWithBookmarks PageWithBookmarks) error {
	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	// Settled against the page as stored, read again only while it holds an
	// example: the callers mutate the copy they read (bookmark_example.go).
	if hasExampleMarker(pageWithBookmarks.Bookmarks) {
		var stored []Bookmark
		if current, err := fs.readPageWithBookmarksLocked(pageID); err == nil {
			stored = current.Bookmarks
		}
		settleExampleMarkers(stored, pageWithBookmarks.Bookmarks)
	}
	for i := range pageWithBookmarks.Bookmarks {
		pageWithBookmarks.Bookmarks[i].PageID = pageID
	}
	return fs.writeStoreJSONFile(filePath, pageWithBookmarks, pageID)
}

func (fs *FileStore) TrackBookmarkOpen(pageID int, index int) error {
	return fs.TrackBookmarkOpenURL(pageID, index, "")
}

/*
TrackBookmarkOpenURL counts an open on the row at index -- or, when url is
given, on the row with that URL, index being only the first place to look.

The index alone credited whatever sits there on disk: a click within a second
of a drag the browser had not saved yet, or after another device inserted a
row, counted the open on the wrong bookmark.
*/
func (fs *FileStore) TrackBookmarkOpenURL(pageID int, index int, url string) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	pageWithBookmarks, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}
	if strings.TrimSpace(url) != "" {
		index = locateBookmark(pageWithBookmarks.Bookmarks, index, url)
	}
	if index < 0 || index >= len(pageWithBookmarks.Bookmarks) {
		return ErrBookmarkNotFound
	}

	now := time.Now().UnixMilli()
	opened := &pageWithBookmarks.Bookmarks[index]
	// Opened, so no longer an example (bookmark_example.go).
	opened.Example = false
	opened.OpenCount++
	opened.LastOpened = now
	opened.OpenLog = pruneOpenLog(append(opened.OpenLog, now), now)

	return fs.writePageWithBookmarksLocked(pageID, pageWithBookmarks)
}

func (fs *FileStore) MutateBookmarkAt(pageID int, index int, mutate func(*Bookmark) error) error {
	if mutate == nil {
		return fmt.Errorf("bookmark mutate callback is required")
	}

	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	pageWithBookmarks, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}
	if index < 0 || index >= len(pageWithBookmarks.Bookmarks) {
		return ErrBookmarkNotFound
	}

	if err := mutate(&pageWithBookmarks.Bookmarks[index]); err != nil {
		return err
	}

	return fs.writePageWithBookmarksLocked(pageID, pageWithBookmarks)
}

func (fs *FileStore) MutateBookmarksOnPage(pageID int, mutate func([]Bookmark) ([]Bookmark, error)) error {
	return fs.mutateBookmarksOnPage(pageID, mutate, nil)
}

// MutateBookmarksOnPageRevs is MutateBookmarksOnPage answering what it did to
// the page revision (page_rev.go).
func (fs *FileStore) MutateBookmarksOnPageRevs(pageID int, mutate func([]Bookmark) ([]Bookmark, error)) (PageRevMoves, error) {
	moves := PageRevMoves{}
	err := fs.mutateBookmarksOnPage(pageID, mutate, moves)
	return moves, err
}

func (fs *FileStore) mutateBookmarksOnPage(pageID int, mutate func([]Bookmark) ([]Bookmark, error), moves PageRevMoves) (err error) {
	if mutate == nil {
		return fmt.Errorf("bookmarks mutate callback is required")
	}

	defer fs.lockReportingRevs(moves, &err)()

	pageWithBookmarks, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}

	updated, err := mutate(pageWithBookmarks.Bookmarks)
	if err != nil {
		return err
	}

	pageWithBookmarks.Bookmarks = updated
	return fs.writePageWithBookmarksLocked(pageID, pageWithBookmarks)
}

func (fs *FileStore) DeleteBookmarkAt(pageID int, index int) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	pageWithBookmarks, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}
	if index < 0 || index >= len(pageWithBookmarks.Bookmarks) {
		return ErrBookmarkNotFound
	}

	pageWithBookmarks.Bookmarks = append(
		pageWithBookmarks.Bookmarks[:index],
		pageWithBookmarks.Bookmarks[index+1:]...,
	)
	return fs.writePageWithBookmarksLocked(pageID, pageWithBookmarks)
}

func (fs *FileStore) saveBookmarksByPageLocked(pageID int, bookmarks []Bookmark) error {
	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	for i := range bookmarks {
		bookmarks[i].PageID = pageID
	}
	data, err := os.ReadFile(filePath)
	if err != nil {
		if !os.IsNotExist(err) {
			return err
		}
		// Nothing stored to be the same row as: none of these is an example.
		settleExampleMarkers(nil, bookmarks)
		pageWithBookmarks := PageWithBookmarks{
			Page: Page{
				ID:   pageID,
				Name: fmt.Sprintf("Page %d", pageID),
			},
			Categories: getDefaultNewPageCategories(),
			Bookmarks:  bookmarks,
		}
		// A new bookmarks-N.json file changes what GetPages() reports (its
		// list is filename-driven — see getPages), so this is not a
		// single-page-scoped write even though it only touches one page's file.
		return fs.writeStoreJSONFile(filePath, pageWithBookmarks, 0)
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return fmt.Errorf("decode bookmarks page %d: %w", pageID, err)
	}

	stampBookmarkUpdatedAt(pageWithBookmarks.Bookmarks, bookmarks, time.Now().UnixMilli())
	// Every page replace goes through here: an example stays one only while
	// it is the stored row, untouched (bookmark_example.go).
	settleExampleMarkers(pageWithBookmarks.Bookmarks, bookmarks)
	pageWithBookmarks.Bookmarks = bookmarks
	return fs.writeStoreJSONFile(filePath, pageWithBookmarks, pageID)
}

// stampBookmarkUpdatedAt sets UpdatedAt on every bookmark in next whose content
// differs from the matching bookmark in prev.
//
// Matching is by canonical URL, which is also the identity the rest of the store
// uses. A bookmark whose URL itself changed therefore looks new here and is
// stamped — correct, since editing the URL is a content change.
//
// Only the fields a person edits are compared (bookmarkContentFingerprint), so
// a health check writing LastChecked or an open bumping OpenCount does not count
// as a change. Without that the field would be worthless: every monitored
// bookmark would claim to have been edited on every ping.
//
// An unchanged bookmark keeps whatever UpdatedAt it already had, so callers that
// rewrite a whole page (a reorder, a bulk tag) do not restamp the rest.
func stampBookmarkUpdatedAt(prev, next []Bookmark, now int64) {
	previous := make(map[string]Bookmark, len(prev))
	for _, bm := range prev {
		key := canonicalBookmarkURLKey(bm.URL)
		if key == "" {
			continue
		}
		previous[key] = bm
	}

	for i := range next {
		key := canonicalBookmarkURLKey(next[i].URL)
		old, existed := previous[key]
		if !existed {
			// New to this page: created and moved bookmarks both land here, and
			// CreatedAt already distinguishes them.
			if next[i].UpdatedAt == 0 {
				next[i].UpdatedAt = now
			}
			continue
		}
		// Carry the stored stamp forward: clients round-trip bookmarks without
		// it, so trusting the incoming value would silently clear the history.
		next[i].UpdatedAt = old.UpdatedAt
		if bookmarkContentFingerprint(old) != bookmarkContentFingerprint(next[i]) {
			next[i].UpdatedAt = now
		}
	}
}

func (fs *FileStore) SaveBookmarksByPage(pageID int, bookmarks []Bookmark) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	return fs.saveBookmarksByPageLocked(pageID, bookmarks)
}

// SaveBookmarksByPageCarrying replaces a page like SaveBookmarksByPage, but
// first lets carry copy fields from the stored list into the new one. The read
// and the write share one lock, so an open or a check result written in
// between cannot be lost. It returns the stored list it carried from.
func (fs *FileStore) SaveBookmarksByPageCarrying(pageID int, bookmarks []Bookmark, carry func(next, stored []Bookmark)) ([]Bookmark, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	var stored []Bookmark
	current, err := fs.readPageWithBookmarksLocked(pageID)
	switch {
	case err == nil:
		stored = current.Bookmarks
	case errors.Is(err, ErrBookmarkNotFound):
	default:
		return nil, err
	}
	if carry != nil {
		carry(bookmarks, stored)
	}
	return stored, fs.saveBookmarksByPageLocked(pageID, bookmarks)
}

func (fs *FileStore) SaveBookmarkPageUpdates(updates map[int][]Bookmark) error {
	if len(updates) == 0 {
		return nil
	}

	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	// Pages that gained rows first (see pageWriteOrder): a merge or move that
	// fails half-way leaves a duplicate rather than losing rows.
	before := func(id int) int {
		page, err := fs.readPageWithBookmarksLocked(id)
		if err != nil {
			return 0
		}
		return len(page.Bookmarks)
	}
	for _, pageID := range pageWriteOrder(updates, before) {
		if err := fs.saveBookmarksByPageLocked(pageID, updates[pageID]); err != nil {
			return err
		}
	}
	return nil
}

// DeleteAllBookmarks empties every page's bookmark list while preserving pages,
// categories, finders, and settings. No default bookmarks are recreated.
func (fs *FileStore) DeleteAllBookmarks() error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	files, err := os.ReadDir(fs.dataDir)
	if err != nil {
		return err
	}

	// Asked for in so many words, and confirmed: the history of what was
	// deleted goes with it rather than keeping every link for 30 days.
	fs.historyOff = true
	defer func() {
		fs.historyOff = false
		fs.forgetAllPageHistoryLocked()
	}()
	for _, file := range files {
		if file.IsDir() || !strings.HasPrefix(file.Name(), "bookmarks-") || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}
		pageID, ok := parseBookmarkPageIDFromFilename(file.Name())
		if !ok {
			continue
		}
		if err := fs.saveBookmarksByPageLocked(pageID, []Bookmark{}); err != nil {
			return err
		}
	}

	return nil
}

func (fs *FileStore) AddBookmarkToPage(pageID int, bookmark Bookmark) error {
	return fs.addBookmarkToPage(pageID, bookmark, nil)
}

// AddBookmarkToPageRevs is AddBookmarkToPage answering what it did to the page
// revisions (page_rev.go).
func (fs *FileStore) AddBookmarkToPageRevs(pageID int, bookmark Bookmark) (PageRevMoves, error) {
	moves := PageRevMoves{}
	err := fs.addBookmarkToPage(pageID, bookmark, moves)
	return moves, err
}

func (fs *FileStore) addBookmarkToPage(pageID int, bookmark Bookmark, moves PageRevMoves) (err error) {
	defer fs.lockReportingRevs(moves, &err)()

	// An added row is somebody's own, whatever the request said.
	bookmark.Example = false

	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		if !os.IsNotExist(err) {
			return err
		}
		bookmark.PageID = pageID
		if bookmark.UpdatedAt == 0 {
			bookmark.UpdatedAt = time.Now().UnixMilli()
		}
		pageWithBookmarks := PageWithBookmarks{
			Page: Page{
				ID:   pageID,
				Name: fmt.Sprintf("Page %d", pageID),
			},
			Categories: getDefaultNewPageCategories(),
			Bookmarks:  []Bookmark{bookmark},
		}
		// New bookmarks-N.json file — see the same note in
		// saveBookmarksByPageLocked.
		return fs.writeStoreJSONFile(filePath, pageWithBookmarks, 0)
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return fmt.Errorf("decode bookmarks page %d: %w", pageID, err)
	}

	// Checked again here, under the lock: the handlers look before they call,
	// and two adds of one URL arriving together both saw it missing.
	if urlTakenOnPage(pageWithBookmarks.Bookmarks, -1, bookmark.URL) {
		return ErrBookmarkDuplicateURL
	}

	bookmark.PageID = pageID
	if bookmark.UpdatedAt == 0 {
		bookmark.UpdatedAt = time.Now().UnixMilli()
	}
	pageWithBookmarks.Bookmarks = append(pageWithBookmarks.Bookmarks, bookmark)
	return fs.writeStoreJSONFile(filePath, pageWithBookmarks, pageID)
}

func (fs *FileStore) DeleteBookmarkFromPage(pageID int, bookmarkToDelete Bookmark) error {
	return fs.deleteBookmarkFromPage(pageID, bookmarkToDelete, nil)
}

// DeleteBookmarkFromPageRevs is DeleteBookmarkFromPage answering what it did to the page
// revisions (page_rev.go).
func (fs *FileStore) DeleteBookmarkFromPageRevs(pageID int, bookmarkToDelete Bookmark) (PageRevMoves, error) {
	moves := PageRevMoves{}
	err := fs.deleteBookmarkFromPage(pageID, bookmarkToDelete, moves)
	return moves, err
}

func (fs *FileStore) deleteBookmarkFromPage(pageID int, bookmarkToDelete Bookmark, moves PageRevMoves) (err error) {
	defer fs.lockReportingRevs(moves, &err)()

	fs.ensureDataDir()

	// Read the existing page data
	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		if os.IsNotExist(err) {
			return ErrBookmarkNotFound
		}
		return err
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return err
	}

	updated, removed := fs.removeBookmarkFromSlice(pageWithBookmarks.Bookmarks, bookmarkToDelete)
	if !removed {
		return ErrBookmarkNotFound
	}
	pageWithBookmarks.Bookmarks = updated

	return fs.writeStoreJSONFile(filePath, pageWithBookmarks, pageID)
}

func (fs *FileStore) removeBookmarkFromSlice(bookmarks []Bookmark, toDelete Bookmark) ([]Bookmark, bool) {
	at := bookmarkToDeleteIndex(bookmarks, toDelete)
	if at < 0 {
		return append([]Bookmark{}, bookmarks...), false
	}
	result := make([]Bookmark, 0, len(bookmarks))
	return append(append(result, bookmarks[:at]...), bookmarks[at+1:]...), true
}

// bookmarkToDeleteIndex is the row a delete means, or -1. An older file can hold
// two rows whose addresses differ only in a slash or what follows the #, and the
// first of them went whichever was asked for. So the closest match wins: address
// and name as written, then the address, then the key both share.
func bookmarkToDeleteIndex(bookmarks []Bookmark, toDelete Bookmark) int {
	key := canonicalBookmarkURLKey(toDelete.URL)
	address, name := strings.TrimSpace(toDelete.URL), strings.TrimSpace(toDelete.Name)
	best, bestRank := -1, 0
	for i, b := range bookmarks {
		sameName := name != "" && strings.TrimSpace(b.Name) == name
		rank := 0
		switch {
		case key == "":
			if sameName {
				return i
			}
		case canonicalBookmarkURLKey(b.URL) == key:
			rank = 1
			if strings.TrimSpace(b.URL) == address {
				rank += 2
			}
			if sameName {
				rank++
			}
		}
		if rank > bestRank {
			best, bestRank = i, rank
		}
	}
	return best
}

func (fs *FileStore) GetAllBookmarks() []Bookmark {
	all, _ := fs.getAllBookmarksChecked()
	return all
}

// getAllBookmarksChecked is GetAllBookmarks plus whether every page was read.
// A page that failed to read is left out and the result is not cached, so
// the next call tries again.
func (fs *FileStore) getAllBookmarksChecked() ([]Bookmark, bool) {
	fs.mutex.RLock()
	if fs.readCache.allBookmarksOK {
		out := cloneBookmarks(fs.readCache.allBookmarks)
		fs.mutex.RUnlock()
		return out, true
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if fs.readCache.allBookmarksOK {
		return cloneBookmarks(fs.readCache.allBookmarks), true
	}

	fs.ensureDataDir()

	var allBookmarks []Bookmark
	complete := true

	files, err := os.ReadDir(fs.dataDir)
	if err != nil {
		return []Bookmark{}, false
	}

	for _, file := range files {
		// The id comes from the file name, as getPages takes it: a file that is
		// not a page's (bookmarks-0.json) is not read at all.
		fileID, ok := parseBookmarkPageIDFromFilename(file.Name())
		if file.IsDir() || !ok {
			continue
		}

		filePath := fmt.Sprintf("%s/%s", fs.dataDir, file.Name())
		data, err := os.ReadFile(filePath)
		if err != nil {
			complete = false
			continue
		}

		var pageWithBookmarks PageWithBookmarks
		if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
			complete = false
			continue
		}

		pageID := fileID
		for i := range pageWithBookmarks.Bookmarks {
			pageWithBookmarks.Bookmarks[i].PageID = pageID
			decodeBookmarkPreviewText(&pageWithBookmarks.Bookmarks[i])
		}
		allBookmarks = append(allBookmarks, pageWithBookmarks.Bookmarks...)
	}

	if complete {
		fs.readCache.allBookmarks = cloneBookmarks(allBookmarks)
		fs.readCache.allBookmarksOK = true
	}
	return cloneBookmarks(allBookmarks), complete
}

// BookmarkURLExists reports whether url matches any bookmark (single pass; for /api/ping validation).
func (fs *FileStore) BookmarkURLExists(urlParam string) bool {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()

	fs.ensureDataDir()

	files, err := os.ReadDir(fs.dataDir)
	if err != nil {
		return false
	}

	for _, file := range files {
		if file.IsDir() || !strings.HasPrefix(file.Name(), "bookmarks-") || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}

		filePath := fmt.Sprintf("%s/%s", fs.dataDir, file.Name())
		data, err := os.ReadFile(filePath)
		if err != nil {
			continue
		}

		var pageWithBookmarks PageWithBookmarks
		if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
			continue
		}

		wantKey := canonicalBookmarkURLKey(urlParam)
		if wantKey == "" {
			return false
		}
		for i := range pageWithBookmarks.Bookmarks {
			if canonicalBookmarkURLKey(pageWithBookmarks.Bookmarks[i].URL) == wantKey {
				return true
			}
		}
	}

	return false
}

func (fs *FileStore) GetFinders() []Finder {
	fs.mutex.RLock()
	if fs.readCache.findersOK {
		out := cloneFinders(fs.readCache.finders)
		fs.mutex.RUnlock()
		return out
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	return fs.findersLocked()
}

// findersLocked is GetFinders for a caller that holds fs.mutex for writing.
func (fs *FileStore) findersLocked() []Finder {
	if fs.readCache.findersOK {
		return cloneFinders(fs.readCache.finders)
	}

	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/finders.json", fs.dataDir)
	data, err := os.ReadFile(filePath)
	if err != nil {
		// Only a missing file is "no finders". A failed read is not cached:
		// held as empty, the next save from a reader who saw it would replace
		// the real list.
		if os.IsNotExist(err) {
			fs.readCache.finders = []Finder{}
			fs.readCache.findersOK = true
		}
		return []Finder{}
	}

	var finders []Finder
	if err := json.Unmarshal(data, &finders); err != nil {
		return []Finder{}
	}

	finders = fs.seedBraveFinderOnce(finders)

	fs.readCache.finders = cloneFinders(finders)
	fs.readCache.findersOK = true
	return cloneFinders(finders)
}

/*
Give an install that predates the Brave finder one copy of it, once.

Written to disk rather than added on every read: without the marker the entry
would come back the moment the reader deleted it, and deleting a finder they
did not ask for is exactly the thing they would then have to do twice. An
install that already reaches Brave -- with their own shortcut, name and
parameters -- is left untouched and simply marked as done.

Called from GetFinders with the write lock already held, so it writes through
the same lock-free helper SaveFinders ends in rather than calling back into
SaveFinders or SaveSettings.
*/
func (fs *FileStore) seedBraveFinderOnce(finders []Finder) []Finder {
	settings := fs.readSettingsForBraveSeed()
	if settings == nil || settings.BraveFinderSeededMigrated {
		return finders
	}

	if !hasBraveSearchFinder(finders) {
		finders = append(finders, Finder{
			Name:      "Brave Search",
			SearchUrl: braveSearchFinderURL,
			Shortcut:  "b",
		})
		filePath := fmt.Sprintf("%s/finders.json", fs.dataDir)
		if err := fs.writeStoreJSONFile(filePath, finders, 0); err != nil {
			// The marker is not set, so the next boot tries again rather than
			// leaving the install without a finder it was meant to gain.
			return finders
		}
	}

	// Only the marker key, on the raw map, like setMigrationMarker (which takes
	// the lock this is already under). Writing the whole Settings struct back
	// turned every key an older file lacked into an explicit false, and with it
	// every default-on setting GetSettings fills in for a missing key.
	if raw, err := os.ReadFile(fs.settingsFile); err == nil {
		var fields map[string]json.RawMessage
		if json.Unmarshal(raw, &fields) == nil {
			fields["braveFinderSeededMigrated"] = json.RawMessage(`true`)
			if data, err := json.MarshalIndent(fields, "", "  "); err == nil {
				_ = writeFileAtomic(fs.settingsFile, data, 0644)
				fs.readCache.settingsOK = false
			}
		}
	}
	return finders
}

// The settings file as it is on disk, for the Brave seed's marker. Read
// directly because GetSettings() takes the same lock this is called under.
func (fs *FileStore) readSettingsForBraveSeed() *Settings {
	raw, err := os.ReadFile(fs.settingsFile)
	if err != nil {
		return nil
	}
	var settings Settings
	if json.Unmarshal(raw, &settings) != nil {
		return nil
	}
	return &settings
}

func (fs *FileStore) SaveFinders(finders []Finder) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	return fs.saveFindersLocked(finders)
}

func (fs *FileStore) saveFindersLocked(finders []Finder) error {
	fs.ensureDataDir()

	// Names arrive unvalidated: nothing trimmed or capped them, so a finder
	// could be stored with an empty or 500-character name.
	for i := range finders {
		finders[i].Name = clampEntityName(finders[i].Name)
	}

	filePath := fmt.Sprintf("%s/finders.json", fs.dataDir)
	if err := keepDamagedCopy[[]Finder](filePath); err != nil {
		return err
	}
	return fs.writeStoreJSONFile(filePath, finders, 0)
}

// GetCategoriesByPage returns categories stored inside bookmarks-{pageID}.json if present
func (fs *FileStore) GetCategoriesByPage(pageID int) []Category {
	fs.mutex.RLock()
	if cached, ok := fs.readCache.categories[pageID]; ok {
		out := cloneCategories(cached)
		fs.mutex.RUnlock()
		return out
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	return fs.categoriesByPageLocked(pageID)
}

// categoriesByPageLocked is GetCategoriesByPage for a caller that holds
// fs.mutex for writing (it fills the read cache).
func (fs *FileStore) categoriesByPageLocked(pageID int) []Category {
	if cached, ok := fs.readCache.categories[pageID]; ok {
		return cloneCategories(cached)
	}

	fs.ensureReadCacheMaps()
	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		// Same rule as GetBookmarksByPage: only a missing file is cached as
		// empty, a failed read must not stick.
		if os.IsNotExist(err) {
			fs.readCache.categories[pageID] = []Category{}
		}
		return []Category{}
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return []Category{}
	}

	var categories []Category
	if len(pageWithBookmarks.Categories) == 0 {
		if recovered := rebuildCategoriesFromBookmarkRefs(pageWithBookmarks.Bookmarks); len(recovered) > 0 {
			categories = recovered
		} else {
			categories = []Category{}
		}
	} else {
		categories = pageWithBookmarks.Categories
	}
	fs.readCache.categories[pageID] = cloneCategories(categories)
	return cloneCategories(categories)
}

// SaveCategoriesByPage saves categories inside bookmarks-{pageID}.json, creating the file if needed
// It also updates bookmarks to use the new category IDs when category names change
func (fs *FileStore) SaveCategoriesByPage(pageID int, categories []Category) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	return fs.saveCategoriesByPageLocked(pageID, categories)
}

/*
MutateCategoriesByPage reads a page's categories, hands them to mutate and saves
what it returns, all under one hold of the store lock. mutate answers false when
nothing changed, and nothing is written then. It must not call the store.

A read and a save made apart let a save in between be undone: a category
renamed in Config while discovery added an app came back under its old name.
*/
func (fs *FileStore) MutateCategoriesByPage(pageID int, mutate func([]Category) ([]Category, bool)) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	next, changed := mutate(fs.categoriesByPageLocked(pageID))
	if !changed {
		return nil
	}
	return fs.saveCategoriesByPageLocked(pageID, next)
}

func (fs *FileStore) saveCategoriesByPageLocked(pageID int, categories []Category) error {
	for i := range categories {
		categories[i] = foldCategoryIcon(categories[i])
		categories[i].Name = clampEntityName(categories[i].Name)
		categories[i].View = normalizeCategoryView(categories[i].View)
		categories[i].VisibleOn = normalizeVisibleOn(categories[i].VisibleOn)
		categories[i].Dividers = normalizeCategoryDividers(categories[i].Dividers)
	}
	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		if !os.IsNotExist(err) {
			return err
		}
		pageWithBookmarks := PageWithBookmarks{
			Page: Page{
				ID:   pageID,
				Name: fmt.Sprintf("Page %d", pageID),
			},
			Categories: categories,
			Bookmarks:  []Bookmark{},
		}
		// New bookmarks-N.json file — see the same note in
		// saveBookmarksByPageLocked.
		return fs.writeStoreJSONFile(filePath, pageWithBookmarks, 0)
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return fmt.Errorf("decode bookmarks page %d: %w", pageID, err)
	}

	if len(categories) == 0 && bookmarksReferenceCategories(pageWithBookmarks.Bookmarks) {
		return ErrCategoriesStillReferenced
	}

	oldToNewCategoryMap := buildCategoryRemap(categories)

	// Update bookmarks to use new category IDs
	for i := range pageWithBookmarks.Bookmarks {
		oldCategoryID := pageWithBookmarks.Bookmarks[i].Category
		if newCategoryID, exists := oldToNewCategoryMap[oldCategoryID]; exists {
			pageWithBookmarks.Bookmarks[i].Category = newCategoryID
		}
	}

	pageWithBookmarks.Categories = categories
	return fs.writeStoreJSONFile(filePath, pageWithBookmarks, pageID)
}

// buildCategoryRemap maps old category IDs to the IDs they become.
//
// Built from originalId. Every known client sends it on every category (see
// dashboard-persistence.js, dashboard-render-core.js,
// dashboard-category-sort.js), so it is the only reliable signal for "this new
// entry replaces that old one". A positional fallback was tried here before and
// misfired: dropping a middle category shifts every later index by one, so
// category N's bookmarks would be silently reassigned to category N+1's new ID.
// If a category is genuinely unchanged (id kept as is) it needs no mapping at
// all — its bookmarks already point at the right ID — so the only remaining
// safe fallback is "same ID in and out".
//
// Shared with PreviewCategoriesByPage rather than duplicated there: a preview
// that computed the outcome its own way would eventually disagree with the save
// it is supposed to be predicting, which is the one thing a dry-run may not do.
func buildCategoryRemap(categories []Category) map[string]string {
	remap := make(map[string]string, len(categories))
	for _, newCat := range categories {
		if newCat.OriginalID != "" {
			remap[newCat.OriginalID] = newCat.ID
			continue
		}
		remap[newCat.ID] = newCat.ID
	}
	return remap
}

// CategoryRemapMove is one bookmark that a category save would move, named so
// the client can show which rows are affected rather than only how many.
type CategoryRemapMove struct {
	BookmarkName string `json:"bookmarkName"`
	URL          string `json:"url"`
	FromCategory string `json:"fromCategory"`
	ToCategory   string `json:"toCategory"`
}

// CategoryRemapPreview is what SaveCategoriesByPage would do, without doing it.
type CategoryRemapPreview struct {
	PageID int `json:"pageId"`
	// Moved lists bookmarks whose category id would change.
	Moved []CategoryRemapMove `json:"moved"`
	// Orphaned lists bookmarks whose category would survive the save pointing
	// at an id that no longer exists — the case that makes this preview worth
	// having, since the save reports nothing about it and the dashboard renders
	// the result identically to "uncategorized".
	Orphaned []CategoryRemapMove `json:"orphaned"`
	// MissingOriginalID names categories submitted without an originalId whose
	// id is not among the current ones. The remap can only treat those as new,
	// so if one was meant as a rename its bookmarks are left behind.
	MissingOriginalID []string `json:"missingOriginalId"`
	// Rejected is set when the save would fail outright rather than apply, with
	// Reason carrying the sentinel's name.
	Rejected bool   `json:"rejected"`
	Reason   string `json:"reason,omitempty"`
}

// PreviewCategoriesByPage reports what SaveCategoriesByPage would change.
//
// The remap is driven by originalId, which is fragile in a specific way: a
// client that omits it on a renamed category gets a silent no-op — the save
// succeeds, the category list updates, and the bookmarks are quietly left
// pointing at an id that no longer exists. Nothing in the response says so.
// This computes the same outcome through the same helper, so a caller can show
// the damage before committing to it.
func (fs *FileStore) PreviewCategoriesByPage(pageID int, categories []Category) (CategoryRemapPreview, error) {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()

	preview := CategoryRemapPreview{
		PageID:            pageID,
		Moved:             []CategoryRemapMove{},
		Orphaned:          []CategoryRemapMove{},
		MissingOriginalID: []string{},
	}

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		if os.IsNotExist(err) {
			// A save here creates the page with these categories and no
			// bookmarks, so there is nothing to remap and nothing to warn about.
			return preview, nil
		}
		return preview, err
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return preview, fmt.Errorf("decode bookmarks page %d: %w", pageID, err)
	}

	// Mirrors the guard in SaveCategoriesByPage: a preview that promised a
	// clean apply for a save that will be refused would be worse than none.
	if len(categories) == 0 && bookmarksReferenceCategories(pageWithBookmarks.Bookmarks) {
		preview.Rejected = true
		preview.Reason = "categories_still_referenced"
		return preview, nil
	}

	remap := buildCategoryRemap(categories)

	currentIDs := make(map[string]struct{}, len(pageWithBookmarks.Categories))
	for _, category := range pageWithBookmarks.Categories {
		if id := strings.TrimSpace(category.ID); id != "" {
			currentIDs[id] = struct{}{}
		}
	}
	for _, category := range categories {
		if category.OriginalID != "" {
			continue
		}
		if _, known := currentIDs[category.ID]; !known {
			preview.MissingOriginalID = append(preview.MissingOriginalID, category.ID)
		}
	}

	survivingIDs := make(map[string]struct{}, len(categories))
	for _, category := range categories {
		if id := strings.TrimSpace(category.ID); id != "" {
			survivingIDs[id] = struct{}{}
		}
	}

	for _, bookmark := range pageWithBookmarks.Bookmarks {
		from := strings.TrimSpace(bookmark.Category)
		if from == "" {
			continue
		}
		to := from
		if mapped, exists := remap[from]; exists {
			to = mapped
		}
		move := CategoryRemapMove{
			BookmarkName: bookmark.Name,
			URL:          bookmark.URL,
			FromCategory: from,
			ToCategory:   to,
		}
		if to != from {
			preview.Moved = append(preview.Moved, move)
		}
		if _, survives := survivingIDs[to]; !survives {
			preview.Orphaned = append(preview.Orphaned, move)
		}
	}

	return preview, nil
}

func (fs *FileStore) GetPages() []Page {
	fs.mutex.RLock()
	if fs.readCache.pagesOK {
		out := clonePages(fs.readCache.pages)
		fs.mutex.RUnlock()
		return out
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if fs.readCache.pagesOK {
		return clonePages(fs.readCache.pages)
	}

	pages, complete := fs.getPages()
	// A list with a page missing is not kept: one failed read would hide that
	// page until the next write.
	if complete {
		fs.readCache.pages = clonePages(pages)
		fs.readCache.pagesOK = true
	}
	return clonePages(pages)
}

// getPages reads the pages in their order, and says whether every page file
// could be read.
func (fs *FileStore) getPages() ([]Page, bool) {
	fs.ensureDataDir()

	var pages []Page
	complete := true

	// Read all bookmarks files in data directory
	files, err := os.ReadDir(fs.dataDir)
	if err != nil {
		return []Page{{ID: 1, Name: "main"}}, false
	}

	// First, collect all pages from bookmark files (filename id is authoritative)
	pageMap := make(map[int]Page)
	for _, file := range files {
		if file.IsDir() || !strings.HasPrefix(file.Name(), "bookmarks-") || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}

		fileID, ok := parseBookmarkPageIDFromFilename(file.Name())
		if !ok {
			continue
		}

		filePath := fmt.Sprintf("%s/%s", fs.dataDir, file.Name())
		data, err := os.ReadFile(filePath)
		if err != nil {
			complete = false
			continue
		}

		var pageWithBookmarks PageWithBookmarks
		if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
			complete = false
			continue
		}

		pageMap[fileID] = normalizePageMeta(pageWithBookmarks.Page, fileID)
	}

	if len(pageMap) == 0 {
		return []Page{{ID: 1, Name: "main"}}, complete
	}

	// Get the order from pages.json
	order, orderErr := fs.readPageOrder()

	// If no order file exists, create default order
	if len(order) == 0 {
		for id := range pageMap {
			order = append(order, id)
		}
		// By id: map order is random, and the tabs came back shuffled and
		// were saved that way.
		sort.Ints(order)
		// Save the default order (best effort during read path), but never
		// over a pages.json that exists and could not be read, nor while a page
		// is missing from it.
		if orderErr == nil && complete {
			_ = fs.savePageOrder(order)
		}
	}

	// Build pages array in the specified order
	for _, id := range order {
		if page, exists := pageMap[id]; exists {
			pages = append(pages, page)
		}
	}

	// Add any pages that exist in files but not in order. By id: ranging the
	// map appended them in random order and the tabs reshuffled per load.
	inOrder := make(map[int]bool, len(order))
	for _, orderId := range order {
		inOrder[orderId] = true
	}
	var missing []int
	for id := range pageMap {
		if !inOrder[id] {
			missing = append(missing, id)
		}
	}
	sort.Ints(missing)
	for _, id := range missing {
		pages = append(pages, pageMap[id])
	}

	return finalizePagesList(pages, pageMap), complete
}

func parseBookmarkPageIDFromFilename(name string) (int, bool) {
	if !strings.HasPrefix(name, "bookmarks-") || !strings.HasSuffix(name, ".json") {
		return 0, false
	}
	idStr := strings.TrimSuffix(strings.TrimPrefix(name, "bookmarks-"), ".json")
	id, err := strconv.Atoi(idStr)
	// Canonical only: "bookmarks-007.json" or "bookmarks-+7.json" parse as 7 but
	// are not the file page 7 lives in.
	if err != nil || id < 1 || strconv.Itoa(id) != idStr {
		return 0, false
	}
	return id, true
}

// unsortedPageID is the fixed, reserved page ID for the hidden "Unsorted"
// page (see EnsureUnsortedPage). It is a constant rather than "next available
// ID" precisely because "next available ID" is how ordinary pages are
// assigned (see dashboard-structure-create.js's createPageFromForm): a
// dynamically chosen low ID would eventually collide with a real page created
// after it. 999999 is far outside the range ordinary pages ever reach.
const unsortedPageID = 999999

func defaultPageName(id int) string {
	if id == 1 {
		return "main"
	}
	return fmt.Sprintf("Page %d", id)
}

// Defaults for the Config → Bookmarks settings. Kept together so the two
// default blocks below and the clamps in SaveSettings cannot drift apart.
const (
	defaultConfigBookmarksSort       = "page"
	defaultConfigBookmarksPageSize   = 50
	defaultBookmarkDeleteConfirmFrom = 1
	defaultNewBookmarkCheckMode      = "periodic"
	defaultBookmarkStaleDays         = 90
	defaultBookmarkArchiveUrl        = "https://web.archive.org/web/*/{url}"
	defaultCategorySpreadResetScope  = "page"
)

// How many page tabs the header draws before the rest collapse into a "+N"
// chip. The strip fits on one line by measuring widths, but a tab labelled with
// a bare number is a third of the width of one labelled with a name -- so width
// alone let the same header carry four tabs or ten depending on an unrelated
// toggle. This is the count that holds either way.
const (
	defaultMaxPageTabs = 4
	minPageTabs        = 3
	maxPageTabsCap     = 9
)

// Where the clock and the weather sit in the header.
//
// Beside the name they are the second thing read and the column holds both on
// two lines; in a zone of their own they stand between the name and the pages
// with room for a larger face. Both are the same two lines -- this is where
// they are drawn, not what they say.
/*
How many actions the header shows before it folds the rest away.

The bar holds up to eleven buttons and most readers use three or four of
them. Past this many the rest go behind one control that says how many it
holds -- the same bargain the page tabs make with their "+N" chip, and for
the same reason: a row of eleven identical glyphs is a row nobody reads.

Zero is a real answer: every action behind the one control.
*/
const (
	minHeaderActions        = 0
	maxHeaderActionsCap     = 11
	defaultMaxHeaderActions = 2
)

const (
	headerClockBesideName = "beside-name"
	headerClockOwnZone    = "own-zone"
	// The way it was drawn before the header was merged into one row: the
	// clock and the weather on a line of their own, with the view's name in
	// large type under them.
	headerClockClassic          = "classic"
	defaultHeaderClockPlacement = headerClockClassic
	maxGreetingNameRunes        = 40
	greetingModeClassic         = "classic"
	greetingModeLively          = "lively"
	celebrationsOff             = "off"
	celebrationsQuiet           = "quiet"
	celebrationsConfetti        = "confetti"
)

/*
How the pages are drawn in the middle of the header.

Three weights for the same control. Segmented is one shell with the pages as
flat segments inside it -- a single box in the band rather than one box per
page. Text drops the box entirely and marks the page you are on with the
underline the destinations use. Compact is one button naming the page you are
on, with the panel behind it for the rest.

What they share: the same tabs, the same keys, the same panel on `,`. This is
how much room the switcher takes, not what it can do.
*/
/*
How the header's controls are drawn.

Plain is the header as it was before the three-zone draft: bare glyphs on the
band, with a 2px rule under the one you are on and nothing around any of them.
Plated is the draft's own answer: every control in a box of its own, on the
theme's glass surface, with an edge and a cast.

One answer for all three groups -- the page tabs, the actions and the
destinations -- because a header with two of them plated and one bare reads as
a mistake rather than as a choice.
*/
/*
Where the action buttons stand.

The header carried them beside the pages and the destinations, and with six or
seven of them the band read as clutter. They can stand in a dock at the bottom
(the old button bar's place), in a column on either side, or behind one menu
in the header. Every install starts with a column on the right that slides
into its edge after two seconds: out of the page's way, and back the moment
the pointer touches that edge. An install that predates this default is moved
there once (see ActionBarRightMigrated).
*/
const (
	actionBarHeader         = "header"
	actionBarBottom         = "bottom"
	actionBarLeft           = "left"
	actionBarRight          = "right"
	actionBarMenu           = "menu"
	defaultActionBarFresh   = actionBarRight
	defaultActionBarUpgrade = actionBarRight
	// An unknown stored value falls back to where the actions always were.
	fallbackActionBar = actionBarHeader
	// Seconds before the default right column slides away.
	defaultActionBarAutoHide = 2
	defaultRestScreenMinutes = 5
)

// How the action bar's buttons animate as the bar comes into view. Off unless
// the reader picks one.
var actionBarIntroStyles = map[string]bool{
	"off": true, "swell": true, "swell-middle": true, "swell-together": true,
	"unfold": true, "accordion": true,
}

// How large the action buttons are drawn. m is one step up from the 28px
// squares the bar had before the setting, which are s now.
var actionBarSizes = map[string]bool{"xs": true, "s": true, "m": true, "l": true, "xl": true}

const defaultActionBarSize = "m"

const (
	headerButtonsPlain       = "plain"
	headerButtonsPlated      = "plated"
	defaultHeaderButtonStyle = headerButtonsPlain
)

const (
	pageSwitcherSegmented    = "segmented"
	pageSwitcherText         = "text"
	pageSwitcherCompact      = "compact"
	pageSwitcherClassic      = "classic"
	defaultPageSwitcherStyle = pageSwitcherClassic
)

// categorySpreadResetScopes are the reaches "turn spreading off" offers.
var categorySpreadResetScopes = map[string]bool{"page": true, "all": true}

// configBookmarksSortModes are the orders the Config bookmark list can open on.
// bmViewChoices lists what each Bookmarks view setting accepts; the first is
// its default, the view as it was before it had settings.
var bmViewChoices = map[string][]string{
	"group":       {"last", "none", "page", "category", "site", "status", "tag"},
	"address":     {"full", "domain", "hidden"},
	"rowHeight":   {"compact", "comfortable"},
	"rail":        {"open", "folded"},
	"panelTab":    {"last", "details", "health", "usage", "tests"},
	"panelWidth":  {"normal", "wide"},
	"click":       {"panel", "select"},
	"dblClick":    {"open", "edit"},
	"healthRange": {"30", "today", "7", "14", "90"},
	"badgeCounts": {"broken", "all"},
	"keyLegend":   {"below", "above", "off"},
}

var bmViewColumns = []string{"tags", "shortcut", "pinned", "opens", "last", "added", "usage", "score", "growth"}
var bmViewRailBlocks = []string{"views", "garden", "health", "checks", "pages", "tags"}

// bmViewChoice keeps a value the view knows, or its default.
func bmViewChoice(kind, value string) string {
	choices := bmViewChoices[kind]
	for _, c := range choices {
		if c == value {
			return value
		}
	}
	return choices[0]
}

// bmViewKnown keeps the names the view knows, in its own order, once each.
// Nil stays nil: all of them.
func bmViewKnown(values, known []string) []string {
	if values == nil {
		return nil
	}
	want := make(map[string]bool, len(values))
	for _, v := range values {
		want[v] = true
	}
	out := []string{}
	for _, k := range known {
		if want[k] {
			out = append(out, k)
		}
	}
	return out
}

func clampBookmarkViewSettings(s *Settings) {
	s.BmViewGroup = bmViewChoice("group", s.BmViewGroup)
	s.BmViewAddress = bmViewChoice("address", s.BmViewAddress)
	s.BmViewRowHeight = bmViewChoice("rowHeight", s.BmViewRowHeight)
	s.BmViewRail = bmViewChoice("rail", s.BmViewRail)
	s.BmViewPanelTab = bmViewChoice("panelTab", s.BmViewPanelTab)
	s.BmViewPanelWidth = bmViewChoice("panelWidth", s.BmViewPanelWidth)
	s.BmViewClick = bmViewChoice("click", s.BmViewClick)
	s.BmViewDblClick = bmViewChoice("dblClick", s.BmViewDblClick)
	s.BmViewHealthRange = bmViewChoice("healthRange", s.BmViewHealthRange)
	s.BmViewBadgeCounts = bmViewChoice("badgeCounts", s.BmViewBadgeCounts)
	s.BmViewKeyLegend = bmViewChoice("keyLegend", s.BmViewKeyLegend)
	switch s.BmViewUsageDays {
	case 7, 14, 30:
	default:
		s.BmViewUsageDays = 30
	}
	s.BmViewColumns = bmViewKnown(s.BmViewColumns, bmViewColumns)
	s.BmViewRailBlocks = bmViewKnown(s.BmViewRailBlocks, bmViewRailBlocks)
}

// inboxViewChoices lists what each Inbox view setting accepts; the first is
// its default, the view as it was before it had settings.
var inboxViewChoices = map[string][]string{
	"filter":      {"last", "all", "unread", "snoozed", "noted"},
	"sort":        {"last", "newest", "oldest", "title", "domain"},
	"address":     {"domain", "full", "hidden"},
	"rail":        {"open", "folded"},
	"panelWidth":  {"normal", "wide"},
	"click":       {"panel", "select"},
	"dblClick":    {"open", "note"},
	"badgeCounts": {"unread", "all"},
	"keyLegend":   {"below", "above", "off"},
}

func inboxViewChoice(kind, value string) string {
	choices := inboxViewChoices[kind]
	for _, c := range choices {
		if c == value {
			return value
		}
	}
	return choices[0]
}

// clampNotesProcessing keeps the setting to the two values it has. Anything
// else, including a missing value, means the default: the server.
func clampNotesProcessing(s *Settings) {
	if s.NotesProcessing != "client" {
		s.NotesProcessing = "server"
	}
}

func clampInboxViewSettings(s *Settings) {
	s.InboxViewFilter = inboxViewChoice("filter", s.InboxViewFilter)
	s.InboxViewSort = inboxViewChoice("sort", s.InboxViewSort)
	s.InboxViewAddress = inboxViewChoice("address", s.InboxViewAddress)
	s.InboxViewRail = inboxViewChoice("rail", s.InboxViewRail)
	s.InboxViewPanelWidth = inboxViewChoice("panelWidth", s.InboxViewPanelWidth)
	s.InboxViewClick = inboxViewChoice("click", s.InboxViewClick)
	s.InboxViewDblClick = inboxViewChoice("dblClick", s.InboxViewDblClick)
	s.InboxViewBadgeCounts = inboxViewChoice("badgeCounts", s.InboxViewBadgeCounts)
	s.InboxViewKeyLegend = inboxViewChoice("keyLegend", s.InboxViewKeyLegend)
	s.TagViewKeyLegend = inboxViewChoice("keyLegend", s.TagViewKeyLegend)
	s.ConfigViewKeyLegend = inboxViewChoice("keyLegend", s.ConfigViewKeyLegend)
	s.GlancesViewKeyLegend = inboxViewChoice("keyLegend", s.GlancesViewKeyLegend)
}

var configBookmarksSortModes = map[string]bool{
	"page": true, "name": true, "url": true, "category": true,
	"recent": true, "lastOpened": true, "opens": true, "pinned": true,
}

// newBookmarkCheckModes mirrors the availability modes CheckMode understands.
var newBookmarkCheckModes = map[string]bool{"off": true, "periodic": true, "monitor": true}

// clampCategoryLayoutSettings keeps the spread settings inside what the
// controls offer, and drops entries that carry no switch.
//
// The map holds the switch for categories that have no stored Category record —
// uncategorized and the smart collections — keyed page id, then category id, the
// same shape CategorySortModes uses. Without the pruning below it would grow an
// entry per category the user ever touched, including the ones they turned back
// off.
func clampCategoryLayoutSettings(s *Settings) {
	if !categorySpreadResetScopes[s.CategorySpreadResetScope] {
		s.CategorySpreadResetScope = defaultCategorySpreadResetScope
	}
	if s.CategorySpreads == nil {
		return
	}
	for pageKey, spreads := range s.CategorySpreads {
		for categoryID, on := range spreads {
			if !on {
				delete(spreads, categoryID)
			}
		}
		if len(spreads) == 0 {
			delete(s.CategorySpreads, pageKey)
		}
	}
	if len(s.CategorySpreads) == 0 {
		s.CategorySpreads = nil
	}
}

// clampBookmarkSettings keeps the Config → Bookmarks settings inside the range
// their controls offer. The API is reachable without the browser, and a value
// outside the range would otherwise be stored and then silently ignored by the
// code that reads it — which is exactly the "said Saved, did nothing" shape
// these settings were added to avoid.
func clampBookmarkSettings(s *Settings) {
	// 0 is a key an older settings file does not have; none of these controls
	// offers it. Pulled up to the minimum, the first save of any setting made
	// "neglected after" 7 days.
	if s.ConfigBookmarksPageSize == 0 {
		s.ConfigBookmarksPageSize = defaultConfigBookmarksPageSize
	}
	if s.DefaultMonitorIntervalMin == 0 {
		s.DefaultMonitorIntervalMin = defaultMonitorIntervalMinutes
	}
	if s.BookmarkStaleDays == 0 {
		s.BookmarkStaleDays = defaultBookmarkStaleDays
	}
	if !configBookmarksSortModes[s.ConfigBookmarksSort] {
		s.ConfigBookmarksSort = defaultConfigBookmarksSort
	}
	if s.ConfigBookmarksPageSize < 10 {
		s.ConfigBookmarksPageSize = 10
	}
	if s.ConfigBookmarksPageSize > 500 {
		s.ConfigBookmarksPageSize = 500
	}
	if s.BookmarkDeleteConfirmFrom < 1 {
		s.BookmarkDeleteConfirmFrom = 1
	}
	if s.DefaultMonitorIntervalMin < minMonitorIntervalMinutes {
		s.DefaultMonitorIntervalMin = minMonitorIntervalMinutes
	}
	if s.DefaultMonitorIntervalMin > maxMonitorIntervalMinutes {
		s.DefaultMonitorIntervalMin = maxMonitorIntervalMinutes
	}
	if !newBookmarkCheckModes[s.NewBookmarkCheckMode] {
		s.NewBookmarkCheckMode = defaultNewBookmarkCheckMode
	}
	if s.BookmarkStaleDays < 7 {
		s.BookmarkStaleDays = 7
	}
	if s.BookmarkStaleDays > 365 {
		s.BookmarkStaleDays = 365
	}
	clampBookmarkViewSettings(s)
	clampInboxViewSettings(s)
	clampNotesProcessing(s)
	// 0 stays 0: it means "the built-in default", which is what an install that
	// never chose an interval has. Anything else is held between daily and
	// monthly — a backup less often than that is not a safety net, and more
	// often than daily fills the rotation within a day.
	if s.AutoBackupIntervalDays != 0 {
		if s.AutoBackupIntervalDays < 1 {
			s.AutoBackupIntervalDays = 1
		}
		if s.AutoBackupIntervalDays > 30 {
			s.AutoBackupIntervalDays = 30
		}
	}
	// Anything the view does not draw reads as the default, the way every other
	// named choice in this file does.
	switch s.HeaderClockPlacement {
	case headerClockBesideName, headerClockOwnZone, headerClockClassic:
	default:
		s.HeaderClockPlacement = defaultHeaderClockPlacement
	}
	// A greeting is one short line beside the clock: a pasted paragraph would
	// push the pages off the header row.
	s.GreetingName = strings.TrimSpace(s.GreetingName)
	if r := []rune(s.GreetingName); len(r) > maxGreetingNameRunes {
		s.GreetingName = strings.TrimSpace(string(r[:maxGreetingNameRunes]))
	}
	// The lively greeting is the default: only the exact word "classic" keeps
	// the plain time-of-day greeting, and an install that never saw the
	// setting (empty) gets the lively one.
	if s.GreetingMode != greetingModeClassic {
		s.GreetingMode = greetingModeLively
	}
	s.GreetingBirthday = normalizeGreetingBirthday(s.GreetingBirthday)
	s.Celebrations = normalizeCelebrations(s.Celebrations)
	switch s.PageSwitcherStyle {
	case pageSwitcherClassic, pageSwitcherSegmented, pageSwitcherText, pageSwitcherCompact:
	default:
		s.PageSwitcherStyle = defaultPageSwitcherStyle
	}
	switch s.ActionBarPosition {
	case actionBarHeader, actionBarBottom, actionBarLeft, actionBarRight, actionBarMenu:
	default:
		s.ActionBarPosition = fallbackActionBar
	}
	if s.RestScreenMinutes < 1 || s.RestScreenMinutes > 24*60 {
		s.RestScreenMinutes = defaultRestScreenMinutes
	}
	switch s.ActionBarAutoHideSeconds {
	case 0, 2, 5, 10, 30:
	default:
		s.ActionBarAutoHideSeconds = 0
	}
	if !actionBarIntroStyles[s.ActionBarIntroStyle] {
		s.ActionBarIntroStyle = "off"
	}
	if !actionBarSizes[s.ActionBarSize] {
		s.ActionBarSize = defaultActionBarSize
	}
	normalizeQuickLaunch(s)
	switch s.HeaderButtonStyle {
	case headerButtonsPlain, headerButtonsPlated:
	default:
		s.HeaderButtonStyle = defaultHeaderButtonStyle
	}
	// Zero is what an older settings file carries, not a choice: there is no
	// header without tabs, so it means "never set" and takes the default.
	if s.MaxPageTabs == 0 {
		s.MaxPageTabs = defaultMaxPageTabs
	}
	if s.MaxPageTabs < minPageTabs {
		s.MaxPageTabs = minPageTabs
	}
	if s.MaxPageTabs > maxPageTabsCap {
		s.MaxPageTabs = maxPageTabsCap
	}
	// Unlike the tabs, zero is a choice here -- a header with every action
	// folded away. "Never set" is decided on load, from the missing key.
	if s.MaxHeaderActions < minHeaderActions {
		s.MaxHeaderActions = minHeaderActions
	}
	if s.MaxHeaderActions > maxHeaderActionsCap {
		s.MaxHeaderActions = maxHeaderActionsCap
	}
	if s.RowTagsMax == 0 {
		s.RowTagsMax = 2 // not in an older settings file
	}
	if s.RowTagsMax < 1 {
		s.RowTagsMax = 1
	}
	if s.RowTagsMax > 5 {
		s.RowTagsMax = 5
	}
	if s.BulkFaviconConfirmFrom < 0 {
		s.BulkFaviconConfirmFrom = 0
	}
	s.BookmarkArchiveUrl = strings.TrimSpace(s.BookmarkArchiveUrl)
	// Must be a template that can carry the address, and must not be a
	// javascript: or data: URL — this string is handed to window.open.
	if !strings.Contains(s.BookmarkArchiveUrl, "{url}") || !strings.HasPrefix(s.BookmarkArchiveUrl, "http") {
		s.BookmarkArchiveUrl = defaultBookmarkArchiveUrl
	}
}

// NameMaxLength caps a page, category, finder, theme or collection name.
// Mirrors DashboardConfig.NAME_MAX_LENGTH: the browser is where the limit is
// explained, this is where it is enforced, since the API is reachable without
// it (the extension, a script, a second client).
const NameMaxLength = 60

// clampEntityName trims a user-entered name and cuts it to NameMaxLength.
// Rune-wise via truncateRunes, so a name ending in a multi-byte character is
// not cut mid-character.
func clampEntityName(name string) string {
	return truncateRunes(strings.TrimSpace(name), NameMaxLength)
}

func normalizePageMeta(page Page, fileID int) Page {
	page.ID = fileID
	page.Name = clampEntityName(page.Name)
	if page.Name == "" {
		page.Name = defaultPageName(fileID)
	}
	// The unsorted page is hidden by what it is, not by what its file happens
	// to say. Adding a bookmark to it writes the file before EnsureUnsortedPage
	// has ever run, and that record carried no Hidden flag -- so the reserved
	// page turned up in /api/pages as an ordinary one, with a page tab of its
	// own, which is the one thing it must never have.
	if page.ID == unsortedPageID {
		page.Hidden = true
		if page.Name == defaultPageName(fileID) {
			page.Name = "Unsorted"
		}
	}
	return page
}

func finalizePagesList(pages []Page, pageMap map[int]Page) []Page {
	normalized := make([]Page, 0, len(pages))
	seen := make(map[int]bool)
	for _, page := range pages {
		if seen[page.ID] {
			continue
		}
		seen[page.ID] = true
		normalized = append(normalized, normalizePageMeta(page, page.ID))
	}

	hasMain := false
	for _, page := range normalized {
		if page.ID == 1 {
			hasMain = true
			break
		}
	}
	if !hasMain {
		if page, ok := pageMap[1]; ok {
			normalized = append([]Page{normalizePageMeta(page, 1)}, normalized...)
		} else {
			normalized = append([]Page{{ID: 1, Name: "main"}}, normalized...)
		}
	}

	if len(normalized) == 0 {
		return []Page{{ID: 1, Name: "main"}}
	}
	return normalized
}

func (fs *FileStore) GetPageOrder() []int {
	fs.mutex.RLock()
	if fs.readCache.pageOrderOK {
		out := clonePageOrder(fs.readCache.pageOrder)
		fs.mutex.RUnlock()
		return out
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if fs.readCache.pageOrderOK {
		return clonePageOrder(fs.readCache.pageOrder)
	}

	order, readErr := fs.readPageOrder()
	if readErr == nil {
		fs.readCache.pageOrder = clonePageOrder(order)
		fs.readCache.pageOrderOK = true
	}
	return clonePageOrder(order)
}

// readPageOrder reads pages.json. The error is non-nil only when the file
// exists but could not be read or parsed: a missing file is a normal empty
// order, while a failed read must not be answered by writing a default order
// over the real one.
func (fs *FileStore) readPageOrder() ([]int, error) {
	fs.ensureDataDir()

	data, err := os.ReadFile(fs.pageOrderFile)
	if err != nil {
		if os.IsNotExist(err) {
			return []int{}, nil
		}
		return []int{}, err
	}

	var pageOrder PageOrder
	if err := json.Unmarshal(data, &pageOrder); err != nil {
		return []int{}, err
	}

	return pageOrder.Order, nil
}

// RemoveFromPageOrder drops one page from the order in a single locked read
// and write. A pages.json that cannot be read is returned as an error rather
// than answered with an empty order written over the real one.
func (fs *FileStore) RemoveFromPageOrder(pageID int) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	order, err := fs.readPageOrder()
	if err != nil {
		return err
	}
	next := make([]int, 0, len(order))
	for _, id := range order {
		if id != pageID {
			next = append(next, id)
		}
	}
	if len(next) == len(order) {
		return nil
	}
	return fs.savePageOrder(next)
}

// AppendToPageOrder puts a page at the end of the order in a single locked
// read and write. An unreadable pages.json is returned, not saved over.
func (fs *FileStore) AppendToPageOrder(pageID int) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	order, err := fs.readPageOrder()
	if err != nil {
		return err
	}
	return fs.savePageOrder(append(order, pageID))
}

func (fs *FileStore) SavePageOrder(order []int) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	return fs.savePageOrder(order)
}

func (fs *FileStore) savePageOrder(order []int) error {
	fs.ensureDataDir()

	pageOrder := PageOrder{
		Order: order,
	}

	return fs.writeStoreJSONFile(fs.pageOrderFile, pageOrder, 0)
}

func (fs *FileStore) SavePage(page Page) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()
	// The page ID IS the file number; preserve bookmarks/categories already on disk.
	fileName := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, page.ID)

	var existing PageWithBookmarks
	data, err := os.ReadFile(fileName)
	if err != nil && !os.IsNotExist(err) {
		// Only a missing file is a new page. Any other read error written back
		// as "new" would save the page with no bookmarks.
		return fmt.Errorf("read bookmarks page %d: %w", page.ID, err)
	}
	if err == nil {
		if err := json.Unmarshal(data, &existing); err != nil {
			return fmt.Errorf("decode bookmarks page %d: %w", page.ID, err)
		}
	}

	existing.Page = page
	if existing.Bookmarks == nil {
		existing.Bookmarks = []Bookmark{}
	}
	// A page that is new starts with a category and carries the widgets that are
	// on every page. Not one that was saved before: a page whose last category
	// was deleted got it back when any tab was renamed.
	if os.IsNotExist(err) {
		existing.Categories = getDefaultNewPageCategories()
		fs.mirrorEverywhereIntoNewPage(&existing)
	}

	// May create bookmarks-N.json (new page) or rename an existing one — either
	// way GetPages() can change, so this is not single-page-scoped.
	return fs.writeStoreJSONFile(fileName, existing, 0)
}

// EnsureUnsortedPage returns the reserved hidden "Unsorted" page, creating it
// on first use. It is idempotent: once the page exists, later calls read it
// back rather than re-saving it.
func (fs *FileStore) EnsureUnsortedPage() (Page, error) {
	// GetPages, not getPages: with pages.json missing the latter writes the
	// default order and the read cache, and it expects the lock to be held.
	for _, p := range fs.GetPages() {
		if p.ID == unsortedPageID {
			return p, nil
		}
	}
	page := Page{ID: unsortedPageID, Name: "Unsorted", Hidden: true}
	if err := fs.SavePage(page); err != nil {
		return Page{}, fmt.Errorf("create unsorted page: %w", err)
	}
	return page, nil
}

func (fs *FileStore) removeFactoryResetUserAssets() {
	os.RemoveAll(fmt.Sprintf("%s/icons", fs.dataDir))
	for _, name := range []string{
		"preview-cache.json",
		"health-cache.json",
		"tag-lookup-cache.json",
		"colors.json",
		"favicon.ico",
		"favicon.png",
		"favicon.jpg",
		"favicon.gif",
		"font.woff",
		"font.woff2",
		"font.ttf",
		"font.otf",
	} {
		os.Remove(fmt.Sprintf("%s/%s", fs.dataDir, name))
	}
}

func (fs *FileStore) resetAllDataLocked() error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	entries, err := os.ReadDir(fs.dataDir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasPrefix(entry.Name(), "bookmarks-") && strings.HasSuffix(entry.Name(), ".json") {
			os.Remove(fmt.Sprintf("%s/%s", fs.dataDir, entry.Name()))
		}
	}

	fs.removeFactoryResetUserAssets()

	writeFileAtomic(fmt.Sprintf("%s/finders.json", fs.dataDir), []byte("[]"), 0644)

	data, _ := json.MarshalIndent(PageOrder{Order: []int{1}}, "", "  ")
	writeFileAtomic(fs.pageOrderFile, data, 0644)

	os.Remove(fs.settingsFile)
	os.Remove(inboxFilePath(fs.dataDir))
	os.Remove(fs.inboxStatsFile())
	// The first start's note goes with the settings that pointed at it.
	os.Remove(fs.firstStartFile())
	// A factory reset that left deleted bookmarks behind would hand the next
	// user the previous one's data through the trash.
	os.Remove(trashFilePath(fs.dataDir))
	// The same for the earlier states of the pages: both histories.
	fs.forgetAllPageHistoryLocked()
	fs.layoutLast = nil
	os.Remove(layoutHistoryPath(fs.dataDir))

	fs.noteDataMutation(0)
	return nil
}

func (fs *FileStore) ResetAllData() error {
	if err := fs.resetAllDataLocked(); err != nil {
		return err
	}
	// initializeDefaultFiles runs migrations that acquire fs.mutex themselves.
	fs.initializeDefaultFiles()
	return nil
}

func (fs *FileStore) markDefaultBookmarkIconPrefetch() {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	fs.prefetchDefaultBookmarkIcons = true
}

func (fs *FileStore) TakeDefaultBookmarkIconPrefetch() bool {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if !fs.prefetchDefaultBookmarkIcons {
		return false
	}
	fs.prefetchDefaultBookmarkIcons = false
	return true
}

func (fs *FileStore) MergePrefetchBookmarkIcons(pageID int, updates []PrefetchIconUpdate) int {
	if len(updates) == 0 {
		return 0
	}

	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	data, err := os.ReadFile(filePath)
	if err != nil {
		return 0
	}

	var pageWithBookmarks PageWithBookmarks
	if err := json.Unmarshal(data, &pageWithBookmarks); err != nil {
		return 0
	}
	bookmarks := pageWithBookmarks.Bookmarks
	if len(bookmarks) == 0 {
		return 0
	}

	applied := 0
	for _, update := range updates {
		if update.Clear {
			if !update.Overwrite || update.Index < 0 || update.Index >= len(bookmarks) ||
				canonicalBookmarkURLKey(bookmarks[update.Index].URL) != update.URLKey ||
				strings.TrimSpace(bookmarks[update.Index].Icon) == "" {
				continue
			}
			bookmarks[update.Index].Icon = ""
			bookmarks[update.Index].IconFetched = false
			bookmarks[update.Index].PageID = pageID
			applied++
			continue
		}
		safeIcon := sanitizeBookmarkIcon(update.Icon)
		if safeIcon == "" || update.Index < 0 || update.Index >= len(bookmarks) {
			continue
		}
		if canonicalBookmarkURLKey(bookmarks[update.Index].URL) != update.URLKey {
			continue
		}
		if !update.Overwrite && strings.TrimSpace(bookmarks[update.Index].Icon) != "" {
			continue
		}
		bookmarks[update.Index].Icon = safeIcon
		bookmarks[update.Index].IconFetched = true
		bookmarks[update.Index].PageID = pageID
		applied++
	}

	if applied == 0 {
		return 0
	}

	pageWithBookmarks.Bookmarks = bookmarks
	newData, err := json.MarshalIndent(pageWithBookmarks, "", "  ")
	if err != nil {
		return 0
	}
	if err := writeFileAtomic(filePath, newData, 0644); err != nil {
		return 0
	}
	fs.noteDataMutation(pageID)
	return applied
}

func (fs *FileStore) DeletePage(pageID int) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	// Delete bookmarks-{pageID}.json (file may not exist if the page had no bookmarks)
	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	if err := os.Remove(filePath); err != nil && !os.IsNotExist(err) {
		return err
	}
	fs.forgetLayoutHistory(pageID)
	fs.forgetPageHistoryLocked(pageID)
	fs.forgetEverywhereSkipLocked(pageID)
	// Removing bookmarks-N.json changes what GetPages() reports — see the same
	// note in saveBookmarksByPageLocked.
	fs.noteDataMutation(0)
	return nil
}

// ErrPageExists is returned when restoring a page whose id is taken again.
var ErrPageExists = errors.New("page already exists")

// RestorePage writes bookmarks-N.json back from a trash snapshot, at the page's
// original id.
//
// Deliberately not SavePage: that one preserves whatever is already on disk and
// substitutes default categories for an empty list, both of which would corrupt
// a restore. This writes the snapshot verbatim.
//
// A page file that exists again is refused rather than overwritten — the id has
// been reused, and clobbering it would delete a live page to undo an old one.
func (fs *FileStore) RestorePage(snapshot TrashedPage) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()
	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, snapshot.Page.ID)
	if _, err := os.Stat(filePath); err == nil {
		return ErrPageExists
	} else if !os.IsNotExist(err) {
		return err
	}

	restored := PageWithBookmarks{
		Page:       snapshot.Page,
		Categories: snapshot.Categories,
		Bookmarks:  snapshot.Bookmarks,
		Widgets:    snapshot.Widgets,
		BlockOrder: snapshot.BlockOrder,
	}
	if restored.Bookmarks == nil {
		restored.Bookmarks = []Bookmark{}
	}
	fs.rejoinEverywhereLocked(&restored)
	// A restore always creates a new bookmarks-N.json — not single-page-scoped.
	if err := fs.writeStoreJSONFile(filePath, restored, 0); err != nil {
		return err
	}

	// Put the tab back where it was rather than at the end. An unreadable
	// pages.json is left alone: writing [id] over it would lose every other
	// tab's place, and a page missing from the order is listed at the end.
	order, orderErr := fs.readPageOrder()
	if orderErr != nil {
		logWarn("trash", "RestorePage: page %d is back but pages.json could not be read, so its place was not saved: %v", snapshot.Page.ID, orderErr)
		fs.noteDataMutation(0)
		return nil
	}
	for _, id := range order {
		if id == snapshot.Page.ID {
			fs.noteDataMutation(0)
			return nil
		}
	}
	at := snapshot.OrderIndex
	if at < 0 || at > len(order) {
		at = len(order)
	}
	next := make([]int, 0, len(order)+1)
	next = append(next, order[:at]...)
	next = append(next, snapshot.Page.ID)
	next = append(next, order[at:]...)
	if err := fs.savePageOrder(next); err != nil {
		// The page file is written and the page is live: getPages lists a page
		// missing from the order at the end. Answering with the error put the
		// entry back in the trash, where every later restore hit ErrPageExists.
		logWarn("trash", "RestorePage: page %d is back but its place in the order was not saved: %v", snapshot.Page.ID, err)
	}
	fs.noteDataMutation(0)
	return nil
}

// GetSettings returns a copy the caller may change freely; see cloneSettings.
func (fs *FileStore) GetSettings() Settings {
	return cloneSettings(fs.getSettingsShared())
}

func (fs *FileStore) getSettingsShared() Settings {
	fs.mutex.RLock()
	if fs.readCache.settingsOK {
		settings := fs.readCache.settings
		fs.mutex.RUnlock()
		return settings
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if fs.readCache.settingsOK {
		return fs.readCache.settings
	}

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.settingsFile)
	if err != nil && !os.IsNotExist(err) && fs.lastGoodSettingsOK {
		// Not cached: the next read tries the file again.
		return fs.lastGoodSettings
	}
	if err != nil {
		// Return default settings if file doesn't exist
		settings := Settings{
			CurrentPage:                1,
			Theme:                      defaultThemeID,
			OpenInNewTab:               true,
			AnalyticsOptIn:             false,
			EnableSessionTips:          true,
			EnableTagSuggestionNotice:  true,
			DiscoverabilityState:       freshDiscoverabilityState(),
			EnableHealthReviewNotice:   true,
			EnableDockerUpdateNotice:   true,
			EnableHealthRecheckNotice:  true,
			EnableInboxExtensionNotice: true,
			EnableUpdatedNotice:        true,
			BellSound:                  true,
			RestScreenEnabled:          true,
			RestScreenMinutes:          defaultRestScreenMinutes,
			EnableSectionTours:         true,
			ShowShortcutTooltips:       false,
			ShowGridKeyLegend:          true,
			ShowModeStrip:              true,
			ShortcutOpenMode:           "delay",
			RememberScrollPosition:     true,
			DetectSoftNotFound:         true,
			DomainExpiry:               true,
			TagLookupOnline:            true,
			ColumnsPerRow:              3,
			FontSize:                   "m",
			ShowTitle:                  true,
			ShowDate:                   true,
			ShowTime:                   true,
			TimeFormat:                 "24h",
			DateFormat:                 "short-slash",
			ShowWeatherWithDate:        true,
			WeatherSource:              "manual",
			WeatherLocation:            "",
			WeatherUnit:                "celsius",
			NotesProcessing:            "server",
			WeatherRefreshMinutes:      30,
			ShowConfigButton:           true,
			ShowPagesButton:            true,
			ShowInboxButton:            true,
			ShowDashboardButton:        true,
			ShowSearchButton:           true,
			ShowAddBookmarkButton:      true,
			ShowFindersButton:          true,
			ShowCommandsButton:         true,
			ShowRecentButton:           true,
			ShowTagCloudButton:         true,
			ShowSearchFlowBanner:       true,
			ShowCheatSheetButton:       true,
			ShowEditModeButton:         true,
			PushNotifyNews:             true,
			PushNotifyReminders:        true,
			// A new install has no older checklist to put rows back into.
			LinkPreviewPartsUpgraded:        true,
			LinkPreviewRelatedOffered:       true,
			HideToastsMobile:                true,
			MobileHome:                      "search",
			HideCornerCardsMobile:           true,
			ShowFeedWatchIcon:               true,
			FeedWatchWindowMinutes:          60,
			FeedWatchExpireHours:            24,
			FeedWatchNewsView:               "paper",
			FeedStatsEnabled:                true,
			FeedStatsKeepDays:               90,
			ShowThemeStudioButton:           true,
			ShowHomeBar:                     true,
			QuickLaunchButton:               true,
			QuickLaunchGesture:              true,
			QuickLaunchTurns:                defaultQuickLaunchTurns,
			QuickLaunchSource:               quickLaunchSourceMix,
			QuickLaunchCount:                defaultQuickLaunchCount,
			QuickLaunchAutoClose:            defaultQuickLaunchAutoClose,
			ShowCollapseAllButton:           true,
			ShowStatus:                      true,
			ColorizeStatus:                  true,
			MonitorEmphasis:                 "problems",
			NetToolsEnabled:                 true,
			NetToolsPing:                    "auto",
			NetToolsMaxChecks:               netDefaultMaxChecks,
			NetToolsDashboardBadges:         "problems",
			ShowPing:                        false,
			ShowStatusLoading:               false,
			SkipFastPing:                    false,
			StatusOfflineRetries:            3,
			StatusOfflineRetryDelayMs:       450,
			StatusRecheckIntervalMinutes:    5,
			GlobalShortcuts:                 true,
			HyprMode:                        false,
			LockLayout:                      false,
			AnimationsEnabled:               true,
			AnimationSpeed:                  "normal",
			ViewAnimationsEnabled:           true,
			EnableCustomTitle:               false,
			CustomTitle:                     "",
			ShowPageInTitle:                 false,
			ShowPageNamesInTabs:             false,
			MaxPageTabs:                     defaultMaxPageTabs,
			MaxHeaderActions:                defaultMaxHeaderActions,
			HeaderClockPlacement:            defaultHeaderClockPlacement,
			Celebrations:                    celebrationsQuiet,
			PageSwitcherStyle:               defaultPageSwitcherStyle,
			HeaderButtonStyle:               defaultHeaderButtonStyle,
			ActionBarPosition:               defaultActionBarFresh,
			ActionBarAutoHideSeconds:        defaultActionBarAutoHide,
			ActionBarIntroStyle:             "off",
			ActionBarSize:                   defaultActionBarSize,
			ActionBarEnabled:                true,
			ShowActionKeys:                  false,
			EnableCustomFavicon:             false,
			CustomFaviconPath:               "",
			EnableCustomFont:                false,
			CustomFontPath:                  "",
			Language:                        "en",
			InterleaveMode:                  false,
			ShowPageTabs:                    true,
			AlwaysCollapseCategories:        false,
			HideEmptyCategories:             true,
			EnableFuzzySuggestions:          false,
			FuzzySuggestionsStartWith:       false,
			KeepSearchOpenWhenEmpty:         false,
			ShowIcons:                       true,
			ShowLinkPreviewCards:            true,
			LinkPreviewMode:                 "hover",
			ShowSiteNews:                    true,
			PreviewImageCacheMB:             200,
			LinkPreviewHoverDelayMs:         400,
			ShowShortcuts:                   true,
			ShortcutDisplay:                 shortcutDisplayAlways,
			ShowPinIcon:                     false,
			ShowNoteIcon:                    true,
			ShowVideoIcon:                   true,
			IncludeFindersInSearch:          true,
			BackgroundOpacity:               1,
			FontWeight:                      "normal",
			FontPreset:                      "source-code-pro",
			AutoDarkMode:                    false,
			ShowSmartRecentCollection:       false,
			ShowSmartTodayCollection:        true,
			ShowSmartStaleCollection:        false,
			SmartTodayLimit:                 8,
			SmartRecentLimit:                50,
			SmartStaleLimit:                 50,
			CategoryItemLimit:               15,
			QuickStart:                      QuickStartState{BaselineBookmarks: -1, BaselineTagged: -1},
			SmartTodayWorkKeywords:          "calendar,mail,gmail,outlook,notion,docs,drive,github,gitlab,jira,slack,teams",
			SmartTodayEveningKeywords:       "youtube,spotify,netflix,reddit",
			SmartTodayWeekendKeywords:       "news,weather,maps",
			SmartTodayPageIds:               []int{},
			SmartRecentPageIds:              []int{},
			SmartStalePageIds:               []int{},
			SmartAddedPageIds:               []int{},
			SmartAddedLimit:                 20,
			RowTagsMax:                      2,
			FaviconRefreshPolicy:            "on-save",
			ConfigBookmarksSort:             defaultConfigBookmarksSort,
			ConfigBookmarksPageSize:         defaultConfigBookmarksPageSize,
			BmViewRowColors:                 true,
			BmViewCloseOutside:              true,
			BmViewBadge:                     true,
			InboxViewUnreadMark:             true,
			InboxViewCloseOutside:           true,
			InboxViewBadge:                  true,
			BookmarkDeleteConfirmFrom:       defaultBookmarkDeleteConfirmFrom,
			DefaultMonitorIntervalMin:       defaultMonitorIntervalMinutes,
			NewBookmarkCheckMode:            defaultNewBookmarkCheckMode,
			BookmarkStaleDays:               defaultBookmarkStaleDays,
			BookmarkArchiveUrl:              defaultBookmarkArchiveUrl,
			LayoutPreset:                    "masonry",
			MaterialStyle:                   materialSignature,
			NeutralAccent:                   neutralAccentTheme,
			ThemeDepth:                      surfaceFollow,
			GlowStrength:                    surfaceFollow,
			ThemeEffects:                    surfaceFollow,
			CategorySurface:                 surfaceFollow,
			WidgetSurface:                   "auto",
			WidgetOpacity:                   defaultWidgetOpacity,
			SurfaceFollowMigrated:           true,
			SurfaceDefaultsMigrated:         true,
			DepthDefaultFlatMigrated:        true,
			GridDefaultsMigrated:            true,
			FontSizeLgMigrated:              true,
			FontDefaultInterMigrated:        true,
			AuroraGlassMigrated:             true,
			HolidayLookDone:                 true,
			FontDefaultMonoMigrated:         true,
			LauncherDefaultsMigrated:        true,
			ActionButtonsAllOnMigrated:      true,
			ActionKeysOffMigrated:           true,
			ActionBarRightMigrated:          true,
			HeaderClockClassicMigrated:      true,
			FirstRunInstall:                 true,
			LanguageFromBrowser:             true,
			FirstRunAt:                      time.Now().UnixMilli(),
			HeaderActionsDefaultTwoMigrated: true,
			PageSwitcherTextMigrated:        true,
			PageSwitcherClassicMigrated:     true,
			NewBookmarkPeriodicMigrated:     true,
			TagCloudDefaultMigrated:         true,
			RowHighlight:                    "subtle",
			InkGap:                          defaultInkGap,
			ThemeBackdrop:                   surfaceFollow,
			BackdropTuning:                  defaultBackdropTuning(),
			CategoryHeaderStyle:             categoryHeaderThemeOwn,
			CategoryHeaderSize:              "s",
			CategoryHeaderSmallMigrated:     true,
			ShowCategoryIcon:                true,
			BackgroundPattern:               "auto",
			DensityMode:                     "auto",
			CategorySpacing:                 "theme",
			ColumnSpacing:                   "theme",
			SideMargin:                      "balanced",
			PackedColumns:                   true,
			DefaultCategorySpread:           true,
			CategorySpreadResetScope:        defaultCategorySpreadResetScope,
			BackgroundType:                  "none",
			BackgroundGradient:              "",
			BackgroundImageUrl:              "",
			ThemeIconStyling:                defaultThemeIconStyling(),
			PasteUrlQuickAdd:                true,
			InboxEnabled:                    true,
			UnsortedEnabled:                 true,
			SearchUnsorted:                  true,
			PasteDestination:                "ask",
			InboxDedupeUrls:                 true,
			InboxShowInPageTabs:             true,
			InboxDeleteAfterPromote:         true,
			AllowLocalBookmarks:             true,
			AutoBackupEnabled:               true,
			HealthAutoRecheckEnabled:        true,
			DigestEnabled:                   true,
			DigestWeekday:                   defaultDigestWeekday,
			DigestTime:                      defaultDigestTime,
			DigestHealth:                    true,
			DigestUpdates:                   true,
			DigestUsage:                     true,
			DigestNews:                      true,
			DigestFeeds:                     true,
			HealthAutoRecheckIntervalHours:  defaultHealthAutoRecheckIntervalHours,
			DockerUpdateInterval:            "off",
			DockerViewEnabled:               true,
			DiscoverApps:                    true,
			DockerStatsHistory:              true,
			DockerNotify:                    true,
			DockerUsageAlerts:               true,
			DockerViewCloseOutside:          true,
			// Set explicitly rather than left to the clamp, which would normalise
			// them on read anyway: a stored 0 / "" reads as a setting nobody
			// chose, and config compares against the documented default.
			ServerLogRetentionMode: serverLogModeTime,
			ServerLogMaxEntries:    serverLogDefaultMaxEntries,
			UpdateCheckEnabled:     true,
			InstallPingEnabled:     true,
		}
		clampBookmarkViewSettings(&settings)
		clampInboxViewSettings(&settings)
		clampNotesProcessing(&settings)
		// Without a file the alert lines were 0 %: during a demo reset every
		// container was reported as using too much.
		normalizeDockerSettings(&settings)
		// Only a missing file is a fresh install. Defaults for an unreadable
		// one are an answer for now, not one to keep.
		if os.IsNotExist(err) {
			fs.readCache.settings = settings
			fs.readCache.settingsOK = true
		}
		return settings
	}

	var settings Settings
	decodeErr := json.Unmarshal(data, &settings)
	if decodeErr != nil && fs.lastGoodSettingsOK {
		return fs.lastGoodSettings
	}
	// An install from before the setting, or one holding a style since
	// dropped, has no animation -- except one that had v1.18.3's on/off
	// switch on, which keeps the swell that switch played.
	if !actionBarIntroStyles[settings.ActionBarIntroStyle] {
		settings.ActionBarIntroStyle = "off"
		var legacy struct {
			ActionBarIntro bool `json:"actionBarIntro"`
		}
		if json.Unmarshal(data, &legacy) == nil && legacy.ActionBarIntro {
			settings.ActionBarIntroStyle = "swell"
		}
	}
	// An install from before the size setting gets medium, one step up from
	// the buttons it had.
	if !actionBarSizes[settings.ActionBarSize] {
		settings.ActionBarSize = defaultActionBarSize
	}
	// A file from before Quick launch has no turns, source or count: the settings
	// answer carries the defaults, so Config does not show empty selects.
	normalizeQuickLaunch(&settings)

	var rawSettings map[string]json.RawMessage
	if err := json.Unmarshal(data, &rawSettings); err == nil {
		// On unless turned off: a file written before the strip existed never answered.
		if _, ok := rawSettings["showModeStrip"]; !ok {
			settings.ShowModeStrip = true
		}
		if _, ok := rawSettings["showCheatSheetButton"]; !ok {
			settings.ShowCheatSheetButton = true
		}
		// On unless turned off: a file written before the button existed never answered.
		if _, ok := rawSettings["showEditModeButton"]; !ok {
			settings.ShowEditModeButton = true
		}
		if _, ok := rawSettings["showThemeStudioButton"]; !ok {
			settings.ShowThemeStudioButton = true
		}
		// On unless turned off: a file written before the home bar existed never answered.
		if _, ok := rawSettings["showHomeBar"]; !ok {
			settings.ShowHomeBar = true
		}
		// On unless turned off: a file written before Quick launch existed never answered.
		if _, ok := rawSettings["quickLaunchButton"]; !ok {
			settings.QuickLaunchButton = true
		}
		if _, ok := rawSettings["quickLaunchGesture"]; !ok {
			settings.QuickLaunchGesture = true
		}
		// 0 means never, so only a file that never answered gets the default.
		if _, ok := rawSettings["quickLaunchAutoClose"]; !ok {
			settings.QuickLaunchAutoClose = defaultQuickLaunchAutoClose
		}
		// On unless turned off: it only fires when push is on and a feed is watched.
		if _, ok := rawSettings["pushNotifyNews"]; !ok {
			settings.PushNotifyNews = true
		}
		// On unless turned off: it only fires when push is on and a reminder is set.
		if _, ok := rawSettings["pushNotifyReminders"]; !ok {
			settings.PushNotifyReminders = true
		}
		// On unless turned off: a file written before network tests existed never answered.
		if _, ok := rawSettings["netToolsEnabled"]; !ok {
			settings.NetToolsEnabled = true
		}
		if settings.NetToolsPing != "auto" && settings.NetToolsPing != "tcp-only" && settings.NetToolsPing != "off" {
			settings.NetToolsPing = "auto"
		}
		if _, ok := rawSettings["netToolsDashboardBadges"]; !ok || (settings.NetToolsDashboardBadges != "problems" && settings.NetToolsDashboardBadges != "always" && settings.NetToolsDashboardBadges != "never") {
			settings.NetToolsDashboardBadges = "problems"
		}
		if _, ok := rawSettings["netToolsMaxChecks"]; !ok || settings.NetToolsMaxChecks < 1 {
			settings.NetToolsMaxChecks = netDefaultMaxChecks
		} else if settings.NetToolsMaxChecks > 1000 {
			settings.NetToolsMaxChecks = 1000
		}
		// On unless turned off: a phone is quiet by default, errors still show.
		// A phone opens on search until the reader picks status first.
		if _, ok := rawSettings["mobileHome"]; !ok {
			settings.MobileHome = "search"
		}
		settings.MobileHome = normalizeMobileHome(settings.MobileHome)
		// Quiet is the default, and it is not the zero value: a file written
		// before the setting existed has no key and must read as quiet, not "".
		settings.Celebrations = normalizeCelebrations(settings.Celebrations)
		if _, ok := rawSettings["hideToastsMobile"]; !ok {
			settings.HideToastsMobile = true
		}
		if _, ok := rawSettings["hideCornerCardsMobile"]; !ok {
			settings.HideCornerCardsMobile = true
		}
		// On unless turned off: a watched bookmark is recognisable without news.
		if _, ok := rawSettings["showFeedWatchIcon"]; !ok {
			settings.ShowFeedWatchIcon = true
		}
		switch settings.FeedWatchWindowMinutes {
		case 15, 30, 60, 120:
		default:
			settings.FeedWatchWindowMinutes = 60
		}
		switch settings.FeedWatchExpireHours {
		case 4, 8, 24, 48, 72, 168, 336, 720:
		default:
			settings.FeedWatchExpireHours = 24
		}
		switch settings.FeedWatchNewsView {
		case "single", "wide", "paper":
		default:
			settings.FeedWatchNewsView = "paper"
		}
		// On unless turned off: counting what watched feeds do costs a small file.
		if _, ok := rawSettings["feedStatsEnabled"]; !ok {
			settings.FeedStatsEnabled = true
		}
		if !validFeedStatsKeepDays(settings.FeedStatsKeepDays) {
			settings.FeedStatsKeepDays = 90
		}
		// The Bookmarks view's switches that are on unless turned off: a file
		// written before they existed never answered.
		for key, field := range map[string]*bool{
			"bmViewRowColors":    &settings.BmViewRowColors,
			"bmViewCloseOutside": &settings.BmViewCloseOutside,
			"bmViewBadge":        &settings.BmViewBadge,
			// And the Inbox view's.
			"inboxViewUnreadMark":   &settings.InboxViewUnreadMark,
			"inboxViewCloseOutside": &settings.InboxViewCloseOutside,
			"inboxViewBadge":        &settings.InboxViewBadge,
			// And two from 17-08 that shipped without an entry here.
			"rememberScrollPosition": &settings.RememberScrollPosition,
			"detectSoftNotFound":     &settings.DetectSoftNotFound,
			// Domain expiry lookups, on since they were built.
			"domainExpiry": &settings.DomainExpiry,
			// Looking up unknown sites for tag suggestions, on since it was built.
			"tagLookupOnline": &settings.TagLookupOnline,
			// Background re-checks, on since 5 October 2026.
			"healthAutoRecheckEnabled": &settings.HealthAutoRecheckEnabled,
			// The weekly digest, on since it was built.
			"digestEnabled": &settings.DigestEnabled,
			"digestHealth":  &settings.DigestHealth,
			"digestUpdates": &settings.DigestUpdates,
			"digestUsage":   &settings.DigestUsage,
			"digestNews":    &settings.DigestNews,
			"digestFeeds":   &settings.DigestFeeds,
		} {
			if _, ok := rawSettings[key]; !ok {
				*field = true
			}
		}
		// Zero is a choice for this one, so an absent key is how an older
		// file says it never answered.
		if _, ok := rawSettings["actionBarPosition"]; !ok {
			settings.ActionBarPosition = defaultActionBarUpgrade
		}
		// The bar was always drawn before this switch existed.
		// Animations in views came after the site-wide switch; on until turned off.
		if _, ok := rawSettings["viewAnimationsEnabled"]; !ok {
			settings.ViewAnimationsEnabled = true
		}
		if _, ok := rawSettings["actionBarEnabled"]; !ok {
			settings.ActionBarEnabled = true
		}
		// New categories spread unless the reader turned it off.
		if _, ok := rawSettings["defaultCategorySpread"]; !ok {
			settings.DefaultCategorySpread = true
		}
		// Sunday is zero, so an absent key is the only way to tell "never answered".
		if _, ok := rawSettings["digestWeekday"]; !ok {
			settings.DigestWeekday = defaultDigestWeekday
		}
		/*
		 * A settings file that never answered the look questions.
		 *
		 * Not the same as an upgrade: the migrations below move an install that
		 * answered them under an older default, and each leaves its marker. A
		 * file with the marker but without the key is an incomplete one -- hand
		 * written, half restored, or written by a build that did not know the
		 * setting -- and it gets what a fresh install gets rather than the zero
		 * value, which for a depth is no depth at all.
		 */
		if _, ok := rawSettings["theme"]; !ok {
			settings.Theme = defaultThemeID
		}
		// Both markers: without the flat one this is an install from before the
		// depth ladder, which the migration below moves to flat on purpose.
		if _, ok := rawSettings["themeDepth"]; !ok && settings.SurfaceDefaultsMigrated && settings.DepthDefaultFlatMigrated {
			settings.ThemeDepth = defaultThemeDepth
		}
		if _, ok := rawSettings["glowStrength"]; !ok && settings.SurfaceDefaultsMigrated {
			settings.GlowStrength = defaultGlowStrength
		}
		if _, ok := rawSettings["themeBackdrop"]; !ok {
			settings.ThemeBackdrop = surfaceFollow
		}
		// No key is an install from before materials had a signature, and it gets
		// the signature like everyone else; classic is a choice, not a default.
		if _, ok := rawSettings["materialStyle"]; !ok {
			settings.MaterialStyle = materialSignature
		}
		if _, ok := rawSettings["neutralAccent"]; !ok {
			settings.NeutralAccent = neutralAccentTheme
		}
		// A missing object is the default tuning; a partial one keeps what it
		// has and takes the default for the rest. See fillMissingBackdropTuning.
		fillMissingBackdropTuning(&settings.BackdropTuning, rawSettings["backdropTuning"])
		// On by default, and a decoded false is the same as a missing key, so
		// the file has to say which it was.
		if _, ok := rawSettings["showCategoryIcon"]; !ok {
			settings.ShowCategoryIcon = true
		}

		if _, ok := rawSettings["backgroundPattern"]; !ok {
			settings.BackgroundPattern = "auto"
		}
		if _, ok := rawSettings["maxHeaderActions"]; !ok {
			settings.MaxHeaderActions = defaultMaxHeaderActions
		}
		// Absent for everyone until this setting existed, and the button it
		// controls was visible all that time. Defaulting to false would take it
		// away from every existing dashboard on upgrade — which is why a fresh
		// install starting without the button (see the constructors above) does
		// not change anything here: no key means an upgrade, not a new install.
		if _, ok := rawSettings["showCollapseAllButton"]; !ok {
			settings.ShowCollapseAllButton = true
		}
		if _, ok := rawSettings["colorizeStatus"]; !ok {
			settings.ColorizeStatus = true
		}
		if _, ok := rawSettings["showStatus"]; !ok {
			settings.ShowStatus = true
		}
		if _, ok := rawSettings["showPing"]; !ok {
			settings.ShowPing = true
		}
		if _, ok := rawSettings["showStatusLoading"]; !ok {
			settings.ShowStatusLoading = false
		}
		if _, ok := rawSettings["statusOfflineRetries"]; !ok || settings.StatusOfflineRetries < 1 || settings.StatusOfflineRetries > 10 {
			settings.StatusOfflineRetries = 3
		}
		if _, ok := rawSettings["statusOfflineRetryDelayMs"]; !ok || settings.StatusOfflineRetryDelayMs < 100 || settings.StatusOfflineRetryDelayMs > 3000 {
			settings.StatusOfflineRetryDelayMs = 450
		}
		if _, ok := rawSettings["statusRecheckIntervalMinutes"]; !ok || settings.StatusRecheckIntervalMinutes < 1 || settings.StatusRecheckIntervalMinutes > 1440 {
			settings.StatusRecheckIntervalMinutes = 5
		}
		if _, ok := rawSettings["showShortcuts"]; !ok {
			settings.ShowShortcuts = true
		}
		// shortcutDisplay took over from the boolean above. An upgrade reads the
		// old answer once, and only while the new key is absent, so a value
		// already saved is never overwritten by a restart.
		//
		// A fresh install never reaches here: it gets shortcutDisplay from the
		// constructors above, where the default is "always".
		if _, ok := rawSettings["shortcutDisplay"]; !ok {
			if settings.ShowShortcuts {
				settings.ShortcutDisplay = shortcutDisplayAlways
			} else {
				settings.ShortcutDisplay = shortcutDisplayNever
			}
		}
		// The letters are turned on once for installs that never chose for
		// themselves -- including the ones whose old boolean said no, and the
		// "never" the line above derives from it. A shortcutDisplay already in
		// the file is somebody's answer to this exact question and is left
		// alone; only the absence of that key is a gap the default may fill.
		// The marker keeps it to one time, so turning the letters off after
		// this has run keeps them off.
		if _, chosen := rawSettings["shortcutDisplay"]; !chosen && !settings.ShortcutDisplayAlwaysMigrated {
			settings.ShortcutDisplay = shortcutDisplayAlways
			settings.ShortcutDisplayAlwaysMigrated = true
		}
		// A settings file that predates the card carries neither key, and the
		// card is on by default now. One that carries the old boolean has an
		// answer already — including the false the v1.2 migration wrote, which
		// was a decision made for those installs and is not undone here.
		_, hadLegacy := rawSettings["showLinkPreviewCards"]
		_, hadMode := rawSettings["linkPreviewMode"]
		if !hadLegacy && !hadMode {
			settings.ShowLinkPreviewCards = true
		}
		if _, ok := rawSettings["linkPreviewHoverDelayMs"]; !ok {
			settings.LinkPreviewHoverDelayMs = 250
		}
		settings.LinkPreviewMode = normalizeLinkPreviewMode(settings.LinkPreviewMode, settings.ShowLinkPreviewCards)
		settings.ShowLinkPreviewCards = settings.LinkPreviewMode != "off"
		settings.LinkPreviewParts = normalizeLinkPreviewParts(settings.LinkPreviewParts)
		/*
		 * The rows the card gained after this list was stored.
		 *
		 * The byline and the player were added to the card and to the
		 * checklist but never to the list the server filters against, so both
		 * were stripped out of every save -- nobody could keep them on. Adding
		 * them to the filter is not enough: a list stored in the meantime
		 * still lacks them, and it reads as "switched off" rather than as
		 * "never offered". Once per install, they are put back.
		 */
		if _, ok := rawSettings["linkPreviewPartsUpgraded"]; !ok {
			settings.LinkPreviewParts = withLaterLinkPreviewParts(settings.LinkPreviewParts)
			settings.LinkPreviewPartsUpgraded = true
		}
		// The related-links row, offered once to a checklist that was stored
		// before it existed. A nil list already means every row, and an empty one
		// is a reader who switched them all off: both are left as they are.
		if _, ok := rawSettings["linkPreviewRelatedOffered"]; !ok {
			if len(settings.LinkPreviewParts) > 0 {
				settings.LinkPreviewParts = normalizeLinkPreviewParts(append(append([]string{}, settings.LinkPreviewParts...), "related"))
			}
			settings.LinkPreviewRelatedOffered = true
		}
		if _, ok := rawSettings["showSiteNews"]; !ok {
			settings.ShowSiteNews = true
		}
		if settings.LinkPreviewHoverDelayMs != 100 && settings.LinkPreviewHoverDelayMs != 150 && settings.LinkPreviewHoverDelayMs != 250 && settings.LinkPreviewHoverDelayMs != 400 {
			settings.LinkPreviewHoverDelayMs = 400
		}
		if _, ok := rawSettings["showPinIcon"]; !ok {
			settings.ShowPinIcon = false
		}
		if _, ok := rawSettings["showNoteIcon"]; !ok {
			settings.ShowNoteIcon = true
		}
		// On for installs that never saw the setting: the mark is how a row
		// says that opening it means watching something, and a collection full
		// of video links is exactly the one that needs telling.
		if _, ok := rawSettings["showVideoIcon"]; !ok {
			settings.ShowVideoIcon = true
		}
		if _, ok := rawSettings["showRecentButton"]; !ok {
			settings.ShowRecentButton = true
		}
		if _, ok := rawSettings["updateCheckEnabled"]; !ok {
			settings.UpdateCheckEnabled = true
		}
		if _, ok := rawSettings["installPingEnabled"]; !ok {
			settings.InstallPingEnabled = true
		}
		if _, ok := rawSettings["showAddBookmarkButton"]; !ok {
			settings.ShowAddBookmarkButton = true
		}
		/*
		 * Not flipped on when the key is absent.
		 *
		 * Search, commands and finders became one panel that changes mode on a
		 * key, so both buttons default to off in defaultSettings -- and this
		 * block said the opposite for a settings file that simply predates the
		 * key, which is every upgraded install. Two answers to what the default
		 * is, and the client's own FIELD_META agreed with this one. Both are
		 * one toggle away in Config for anyone who wants them back.
		 */
		if _, ok := rawSettings["showConfigButton"]; !ok {
			settings.ShowConfigButton = true
		}
		// Both predate no settings file: a stored file written before they
		// existed means nobody chose, and the header drew them, so on.
		if _, ok := rawSettings["showPagesButton"]; !ok {
			settings.ShowPagesButton = true
		}
		if _, ok := rawSettings["showInboxButton"]; !ok {
			settings.ShowInboxButton = true
		}
		if _, ok := rawSettings["showDashboardButton"]; !ok {
			settings.ShowDashboardButton = true
		}
		if _, ok := rawSettings["showIcons"]; !ok {
			settings.ShowIcons = true
		}
		if !settings.TagCloudDefaultMigrated {
			settings.ShowTagCloudButton = true
			settings.TagCloudDefaultMigrated = true
		}
		if !settings.IncludeFindersInSearchMigrated {
			settings.IncludeFindersInSearch = true
			settings.IncludeFindersInSearchMigrated = true
		}
		if !settings.ConfigButtonDefaultOnMigrated {
			settings.ShowConfigButton = true
			settings.ConfigButtonDefaultOnMigrated = true
		}
		if _, ok := rawSettings["showSearchFlowBanner"]; !ok {
			settings.ShowSearchFlowBanner = true
		}
		if _, ok := rawSettings["showSmartRecentCollection"]; !ok {
			settings.ShowSmartRecentCollection = false
		}
		if _, ok := rawSettings["showSmartTodayCollection"]; !ok {
			settings.ShowSmartTodayCollection = true
		}
		if _, ok := rawSettings["showSmartStaleCollection"]; !ok {
			settings.ShowSmartStaleCollection = false
		}
		if _, ok := rawSettings["smartTodayLimit"]; !ok || settings.SmartTodayLimit < 0 {
			settings.SmartTodayLimit = 8
		}
		if _, ok := rawSettings["smartRecentLimit"]; !ok || settings.SmartRecentLimit < 0 {
			settings.SmartRecentLimit = 50
		}
		if _, ok := rawSettings["smartStaleLimit"]; !ok || settings.SmartStaleLimit < 0 {
			settings.SmartStaleLimit = 50
		}
		if _, ok := rawSettings["categoryItemLimit"]; !ok || settings.CategoryItemLimit < 0 {
			settings.CategoryItemLimit = 15
		}
		settings.RandomThemeMode = normalizeRandomThemeMode(settings.RandomThemeMode, settings.RandomThemeOnRefresh)
		settings.RandomThemeOnRefresh = settings.RandomThemeMode == "refresh" || settings.RandomThemeMode == "view"
		// Baselines default to -1 ("not captured yet"), not Go's zero value: 0
		// would read as a captured baseline of no bookmarks, and the seeded
		// examples would immediately tick the checklist's add/tag items.
		if _, ok := rawSettings["quickStart"]; !ok {
			settings.QuickStart.BaselineBookmarks = -1
			settings.QuickStart.BaselineTagged = -1
		} else if raw, ok := rawSettings["quickStart"]; ok {
			var qs map[string]json.RawMessage
			if json.Unmarshal(raw, &qs) == nil {
				if _, has := qs["baselineBookmarks"]; !has {
					settings.QuickStart.BaselineBookmarks = -1
				}
				if _, has := qs["baselineTagged"]; !has {
					settings.QuickStart.BaselineTagged = -1
				}
			}
		}
		if _, ok := rawSettings["smartRecentPageIds"]; !ok || settings.SmartRecentPageIds == nil {
			settings.SmartRecentPageIds = []int{}
		}
		if _, ok := rawSettings["smartTodayPageIds"]; !ok || settings.SmartTodayPageIds == nil {
			settings.SmartTodayPageIds = []int{}
		}
		// Emptied by hand is a choice: only a file without the key gets the words.
		if _, ok := rawSettings["smartTodayWorkKeywords"]; !ok {
			settings.SmartTodayWorkKeywords = "calendar,mail,gmail,outlook,notion,docs,drive,github,gitlab,jira,slack,teams"
		}
		if _, ok := rawSettings["smartTodayEveningKeywords"]; !ok {
			settings.SmartTodayEveningKeywords = "youtube,spotify,netflix,reddit"
		}
		if _, ok := rawSettings["smartTodayWeekendKeywords"]; !ok {
			settings.SmartTodayWeekendKeywords = "news,weather,maps"
		}
		if _, ok := rawSettings["smartStalePageIds"]; !ok || settings.SmartStalePageIds == nil {
			settings.SmartStalePageIds = []int{}
		}
		if _, ok := rawSettings["smartAddedPageIds"]; !ok || settings.SmartAddedPageIds == nil {
			settings.SmartAddedPageIds = []int{}
		}
		if _, ok := rawSettings["faviconRefreshPolicy"]; !ok || (settings.FaviconRefreshPolicy != "manual" && settings.FaviconRefreshPolicy != "on-save") {
			settings.FaviconRefreshPolicy = "on-save"
		}
		if _, ok := rawSettings["onboardingCompleted"]; !ok {
			settings.OnboardingCompleted = true
		}
		// Analytics is opt-in: an absent key stays false (Go's zero value), so
		// fresh installs measure nothing until the user says yes.
		//
		// Installs that predate the rename carry the setting under the old name,
		// and that stored value is honoured rather than dropped: `true` migrates
		// to opted-in, `false` stays off. Note this cannot distinguish a user who
		// ticked the box from one who simply never touched the old default-on
		// build -- both stored `true`. An explicit `false` is always preserved.
		if _, ok := rawSettings["analyticsOptIn"]; !ok {
			if raw, legacy := rawSettings["enableUsageAnalytics"]; legacy {
				var wasEnabled bool
				if json.Unmarshal(raw, &wasEnabled) == nil {
					settings.AnalyticsOptIn = wasEnabled
				}
			}
		}
		// Whoever ends up opted in has a working, measured install; the opt-in card
		// would only interrupt them, so treat that as the choice already being made.
		//
		// Everyone else gets asked, including users carrying the legacy
		// seenAnalyticsNotice flag: that card only announced analytics was on, and
		// its "Got it" acknowledged a statement rather than answering a question.
		// It is deliberately not read here.
		// The flag lives inside the nested quickStart object, so probe that rather
		// than the top level -- a top-level lookup never matches and would re-seed
		// the value on every load, wiping a decline the moment it is stored.
		storedChoice := false
		if raw, ok := rawSettings["quickStart"]; ok {
			var qs map[string]json.RawMessage
			if json.Unmarshal(raw, &qs) == nil {
				_, storedChoice = qs["analyticsChoiceMade"]
			}
		}
		if !storedChoice {
			settings.QuickStart.AnalyticsChoiceMade = settings.AnalyticsOptIn
		}
		// Session tips keep the default-on, opt-out contract below — they are a
		// local UI nicety, not data leaving the machine.
		if _, ok := rawSettings["enableSessionTips"]; !ok {
			settings.EnableSessionTips = true
		}
		/*
		 * The same contract for the two review offers.
		 *
		 * Without it an install that predates these keys would read them as
		 * false and lose the health card it has always had -- silently, on the
		 * upgrade that added a switch for it. An absent key means "never
		 * answered", which for an opt-out is on.
		 */
		if _, ok := rawSettings["enableTagSuggestionNotice"]; !ok {
			settings.EnableTagSuggestionNotice = true
		}
		if _, ok := rawSettings["enableHealthReviewNotice"]; !ok {
			settings.EnableHealthReviewNotice = true
		}
		if _, ok := rawSettings["enableDockerUpdateNotice"]; !ok {
			settings.EnableDockerUpdateNotice = true
		}
		if _, ok := rawSettings["enableHealthRecheckNotice"]; !ok {
			settings.EnableHealthRecheckNotice = true
		}
		if _, ok := rawSettings["enableInboxExtensionNotice"]; !ok {
			settings.EnableInboxExtensionNotice = true
		}
		if _, ok := rawSettings["enableUpdatedNotice"]; !ok {
			settings.EnableUpdatedNotice = true
		}
		// On for everyone; who had a dashboard already is asked about it in the bell.
		if _, ok := rawSettings["restScreenEnabled"]; !ok {
			settings.RestScreenEnabled = true
			settings.RestScreenAsk = true
		}
		if _, ok := rawSettings["restScreenMinutes"]; !ok {
			settings.RestScreenMinutes = defaultRestScreenMinutes
		}
		if _, ok := rawSettings["bellSound"]; !ok {
			settings.BellSound = true
		}
		if _, ok := rawSettings["enableSectionTours"]; !ok {
			settings.EnableSectionTours = true
		}
		// Off unless the file says otherwise. This used to fill an absent key
		// with true — the popovers were how the keys were discovered — and the
		// one-time migration above has since turned them off for everyone, so
		// filling in true here would put them straight back on any file written
		// before the key existed.
		if _, ok := rawSettings["packedColumns"]; !ok {
			settings.PackedColumns = true
		}
		/*
		 * The modern layout is folded away, and the one thing it brought that
		 * the shared layer could not is carried across.
		 *
		 * Modern lit a bookmark row much further than classic does. Everything
		 * else it changed -- bigger radii, more opaque surfaces, a softer
		 * shadow -- is either expressible through --theme-radius-scale or is
		 * something the depth ladder now does better, so the row treatment is
		 * all that has to survive. An install that had it keeps it.
		 *
		 * Only where the reader never answered for themselves: somebody on
		 * modern who went and chose subtle meant subtle.
		 *
		 * Read from the raw map, which is all there is: the field itself is
		 * gone. The "glass" layout was retired the same way before it.
		 */
		if raw, ok := rawSettings["layoutVersion"]; ok {
			var stored string
			if json.Unmarshal(raw, &stored) == nil && stored == "modern" {
				if _, chosen := rawSettings["rowHighlight"]; !chosen {
					settings.RowHighlight = "strong"
				}
			}
		}
		/*
		 * A depth this build does not know is soft, not an empty string: the
		 * attribute lands on <body> and an unknown value there would match no
		 * rule at all, leaving a dashboard with the tokens defined and nothing
		 * drawn — which reads as broken rather than as flat.
		 */
		settings.InkGap = normalizeInkGap(settings.InkGap)
		settings.ThemeBackdrop = normalizeThemeBackdrop(settings.ThemeBackdrop)
		settings.MaterialStyle = normalizeMaterialStyle(settings.MaterialStyle)
		settings.NeutralAccent = normalizeNeutralAccent(settings.NeutralAccent)
		settings.BackdropTuning = normalizeBackdropTuning(settings.BackdropTuning)
		settings.CategoryHeaderStyle = normalizeCategoryHeaderStyle(settings.CategoryHeaderStyle)
		settings.CategoryHeaderSize = normalizeCategoryHeaderSize(settings.CategoryHeaderSize)
		settings.CardGlass = sanitizeCardGlass(settings.CardGlass)
		switch settings.ThemeDepth {
		case "flat", "soft", "rich", "vivid", "glass", surfaceFollow:
		default:
			settings.ThemeDepth = surfaceFollow
		}
		switch settings.GlowStrength {
		case "off", "soft", "full", surfaceFollow:
		default:
			settings.GlowStrength = surfaceFollow
		}
		switch settings.ThemeEffects {
		case "off", "held", "full", surfaceFollow:
		default:
			settings.ThemeEffects = surfaceFollow
		}
		settings.CategorySurface = normalizeCategorySurface(settings.CategorySurface)
		settings.WidgetSurface = normalizeWidgetSurface(settings.WidgetSurface)
		if _, ok := rawSettings["widgetOpacity"]; !ok {
			settings.WidgetOpacity = defaultWidgetOpacity
		}
		settings.WidgetOpacity = normalizeWidgetOpacity(settings.WidgetOpacity)
		// Written by the client, read on every render: only words the
		// stylesheet knows may reach an attribute. Themes are not checked here
		// -- the store knows which exist, this does not -- so the map is
		// cleaned of values, and resolveSurfaces simply finds nothing for a
		// theme that has gone.
		settings.ThemeSurfacePrefs = sanitizeSurfacePrefs(settings.ThemeSurfacePrefs, nil)
		/*
		 * The three Surfaces answers, set once for everybody.
		 *
		 * New installs get them from the defaults above; an install that
		 * predates the glow dial has no answer at all, and one that has been
		 * running since before the depth ladder has whichever answer it drifted
		 * to. This puts all three on the same footing — backdrop on, glow off,
		 * depth rich — and then never touches them again, so a reader who
		 * changes one keeps it.
		 */
		if !settings.SurfaceDefaultsMigrated {
			settings.ThemeBackdrop = surfaceFollow
			settings.GlowStrength = "off"
			settings.ThemeDepth = "flat"
			settings.SurfaceDefaultsMigrated = true
			settings.DepthDefaultFlatMigrated = true
		}
		/*
		 * And the depth again, once.
		 *
		 * The pass above shipped with rich. Flat is the answer now: no tint in
		 * the greys, no raised surfaces, no wash behind the page -- the theme's
		 * colours and nothing drawn on top of them. An install that already
		 * took the first pass has to be moved on as well, and only once, so it
		 * gets a marker of its own rather than re-running the whole block.
		 */
		if !settings.DepthDefaultFlatMigrated {
			settings.ThemeDepth = "flat"
			settings.DepthDefaultFlatMigrated = true
		}
		/*
		 * And then the question stops being one answer per install.
		 *
		 * Depth, glow and effects move to "follow", where the theme answers.
		 * This runs after the two passes above rather than instead of them:
		 * their markers still have to be written, or an install that later
		 * forces a depth would be dragged through them a second time.
		 *
		 * Everyone moves, including an install with a stored answer. Settings
		 * are written as one whole struct, so a depth is present in the file
		 * on nearly every install whether or not anybody chose it -- "key
		 * present" is not "choice made", and guessing which is which is the
		 * one thing this must not do. So: everybody follows, the What's new
		 * modal says so, and one setting puts it back. The marker makes it
		 * once, so a value forced afterwards is kept.
		 */
		if !settings.SurfaceFollowMigrated {
			settings.ThemeDepth = surfaceFollow
			settings.GlowStrength = surfaceFollow
			settings.ThemeEffects = surfaceFollow
			settings.SurfaceFollowMigrated = true
		}
		/*
		 * Four buttons that became modes.
		 *
		 * Tags, recents and the cheat sheet are standing in the search panel
		 * now, and the pages button opens the panel the page tabs already are.
		 * Each keeps its key and each keeps its toggle in Config -- this only
		 * moves the answer for readers who never chose one, and only once, so
		 * switching a button back on sticks.
		 */
		if !settings.LauncherDefaultsMigrated {
			// The tag-cloud pass above turns its button on for an install that
			// predates it; this one is later and says where the tags live now,
			// so it also closes that pass off rather than fighting it on every
			// load.
			settings.TagCloudDefaultMigrated = true
			settings.ShowTagCloudButton = false
			settings.ShowRecentButton = false
			settings.ShowCheatSheetButton = false
			settings.ShowPagesButton = false
			settings.LauncherDefaultsMigrated = true
		}
		/*
		 * Every action button on, once.
		 *
		 * The buttons left the bar for the search panel's modes, and a reader
		 * who never learnt the keys lost the only thing that named them. They
		 * are all on again; a button switched off after this stays off.
		 */
		if !settings.ActionButtonsAllOnMigrated {
			settings.ShowAddBookmarkButton = true
			settings.ShowSearchButton = true
			settings.ShowCommandsButton = true
			settings.ShowFindersButton = true
			settings.ShowTagCloudButton = true
			settings.ShowRecentButton = true
			settings.ShowPagesButton = true
			settings.ShowCollapseAllButton = true
			settings.ShowCheatSheetButton = true
			settings.ActionButtonsAllOnMigrated = true
		}
		/*
		 * Key chips off, once, for a dashboard that already existed.
		 *
		 * Every action button came back on at the same time, and a bar of
		 * nine buttons each with its chip is a lot to meet on upgrade. The
		 * keys still work, and resting on a button shows its key. A fresh
		 * install starts with the chips off as well (see the constructors
		 * above); a reader who turns them on after this keeps them.
		 */
		if !settings.ActionKeysOffMigrated {
			settings.ShowActionKeys = false
			settings.ActionKeysOffMigrated = true
		}
		/*
		 * The action bar to the right column, sliding after two seconds, once.
		 *
		 * The same default a fresh install starts with. A position or delay
		 * chosen after this is kept.
		 */
		if !settings.ActionBarRightMigrated {
			settings.ActionBarPosition = actionBarRight
			settings.ActionBarAutoHideSeconds = defaultActionBarAutoHide
			settings.ActionBarRightMigrated = true
		}
		/*
		 * The clock and the weather onto a line of their own, once.
		 *
		 * Beside the view's name they shared a row with the page tabs and the
		 * actions, and on a narrow window that row gave up the weather first --
		 * the part of it that changes. The same default a fresh install starts
		 * with; a placement chosen after this is kept.
		 */
		if !settings.HeaderClockClassicMigrated {
			settings.HeaderClockPlacement = headerClockClassic
			settings.HeaderClockClassicMigrated = true
		}
		/*
		 * Two actions before "+N", not four.
		 *
		 * Four was the default every install was written with, so a stored 4
		 * is almost always the default rather than an answer. It moves to the
		 * new default once; a 4 chosen afterwards stays.
		 */
		if !settings.HeaderActionsDefaultTwoMigrated {
			if settings.MaxHeaderActions == 4 {
				settings.MaxHeaderActions = defaultMaxHeaderActions
			}
			settings.HeaderActionsDefaultTwoMigrated = true
		}
		// Segmented was the switcher every install was written with; text is
		// the default now, and a stored segmented moves once.
		if !settings.PageSwitcherTextMigrated {
			if settings.PageSwitcherStyle == pageSwitcherSegmented || settings.PageSwitcherStyle == "" {
				settings.PageSwitcherStyle = pageSwitcherText
			}
			settings.PageSwitcherTextMigrated = true
		}
		// Classic -- the numbers beside the destinations -- is the default
		// now. Text was the default until then, so a stored text moves once;
		// segmented and compact were chosen and stay.
		if !settings.PageSwitcherClassicMigrated {
			if settings.PageSwitcherStyle == pageSwitcherText || settings.PageSwitcherStyle == "" {
				settings.PageSwitcherStyle = pageSwitcherClassic
			}
			settings.PageSwitcherClassicMigrated = true
		}
		// A new bookmark starts on Periodic now. Off was the default until
		// then and was written into every saved settings file, so a stored Off
		// moves once; Monitor was never a default and stays.
		if !settings.NewBookmarkPeriodicMigrated {
			if settings.NewBookmarkCheckMode == "off" || settings.NewBookmarkCheckMode == "" {
				settings.NewBookmarkCheckMode = defaultNewBookmarkCheckMode
			}
			settings.NewBookmarkPeriodicMigrated = true
		}
		switch settings.RowHighlight {
		case "subtle", "strong":
		default:
			settings.RowHighlight = "subtle"
		}
		switch settings.BackgroundPattern {
		case "auto", "dots", "grid", "lines", "hatch", "none":
		default:
			settings.BackgroundPattern = "auto"
		}
		settings.FavoriteThemes = normalizeFavoriteThemes(settings.FavoriteThemes)
		switch settings.AnimationSpeed {
		case "slow", "normal", "fast":
		default:
			settings.AnimationSpeed = "normal"
		}
		if _, ok := rawSettings["densityMode"]; !ok || (settings.DensityMode != "comfortable" && settings.DensityMode != "compact" && settings.DensityMode != "dense" && settings.DensityMode != "auto") {
			settings.DensityMode = "auto"
		}
		/*
		 * Masonry columns and the density that follows the screen, once.
		 *
		 * These are the new defaults. An install still on the old ones --
		 * compact rows, the default layout -- moves with them; one that chose
		 * something else keeps it, and so does anyone who goes back to the old
		 * answers after this pass has run.
		 */
		if !settings.GridDefaultsMigrated {
			if settings.DensityMode == "compact" {
				settings.DensityMode = "auto"
			}
			if settings.LayoutPreset == "" || settings.LayoutPreset == "default" {
				settings.LayoutPreset = "masonry"
			}
			settings.GridDefaultsMigrated = true
		}
		// Distinct from densityMode, which sizes bookmark rows: this is the gap
		// between category rows. "balanced" is a deliberate reduction from the
		// old fixed 3rem, which left a visible band of nothing on wide pages.
		if _, ok := rawSettings["categorySpacing"]; !ok || (settings.CategorySpacing != "theme" && settings.CategorySpacing != "snug" && settings.CategorySpacing != "balanced" && settings.CategorySpacing != "airy") {
			settings.CategorySpacing = "theme"
		}
		// The room between columns, the horizontal counterpart of the one above.
		if _, ok := rawSettings["columnSpacing"]; !ok || (settings.ColumnSpacing != "theme" && settings.ColumnSpacing != "snug" && settings.ColumnSpacing != "balanced" && settings.ColumnSpacing != "airy") {
			settings.ColumnSpacing = "theme"
		}
		// The left/right band beside the grid. "balanced" is the margin the
		// dashboard has always had, so an existing install sees no change.
		if _, ok := rawSettings["sideMargin"]; !ok || (settings.SideMargin != "full" && settings.SideMargin != "tight" && settings.SideMargin != "snug" && settings.SideMargin != "balanced" && settings.SideMargin != "roomy" && settings.SideMargin != "airy" && settings.SideMargin != "spacious") {
			settings.SideMargin = "balanced"
		}
		if _, ok := rawSettings["monitorEmphasis"]; !ok || (settings.MonitorEmphasis != "problems" && settings.MonitorEmphasis != "always" && settings.MonitorEmphasis != "never") {
			settings.MonitorEmphasis = "problems"
		}
		if _, ok := rawSettings["launcherIconSize"]; !ok || (settings.LauncherIconSize != "small" && settings.LauncherIconSize != "normal" && settings.LauncherIconSize != "large") {
			settings.LauncherIconSize = "normal"
		}
		// The corner dock rather than the centred bar: it keeps the buttons out
		// of the bookmarks instead of floating over them. Only for a file that
		// does not name a position -- anyone who chose one has the key, and
		// this leaves their choice alone.
		if _, ok := rawSettings["dateFormat"]; !ok || settings.DateFormat == "" {
			settings.DateFormat = "short-slash"
		}
		if _, ok := rawSettings["showTime"]; !ok {
			settings.ShowTime = true
		}
		if _, ok := rawSettings["timeFormat"]; !ok || (settings.TimeFormat != "24h" && settings.TimeFormat != "12h") {
			settings.TimeFormat = "24h"
		}
		// Absent means an install from before the weather line, not a request
		// for one: a fresh install starts with it on (see the constructors
		// above), an upgrade keeps the dashboard it had.
		if _, ok := rawSettings["showWeatherWithDate"]; !ok {
			settings.ShowWeatherWithDate = false
		}
		if _, ok := rawSettings["weatherSource"]; !ok || settings.WeatherSource == "" {
			settings.WeatherSource = "manual"
		}
		if _, ok := rawSettings["weatherLocation"]; !ok {
			settings.WeatherLocation = ""
		}
		if _, ok := rawSettings["weatherUnit"]; !ok || settings.WeatherUnit == "" {
			settings.WeatherUnit = "celsius"
		}
		if _, ok := rawSettings["notesProcessing"]; !ok || settings.NotesProcessing == "" {
			settings.NotesProcessing = "server"
		}
		if _, ok := rawSettings["weatherRefreshMinutes"]; !ok || settings.WeatherRefreshMinutes <= 0 {
			settings.WeatherRefreshMinutes = 30
		}
		if settings.EnableCustomFont && settings.CustomFontPath != "" {
			settings.FontPreset = "custom"
		} else if settings.FontPreset == "custom" && settings.CustomFontPath == "" {
			settings.FontPreset = "source-code-pro"
		} else if _, ok := rawSettings["fontPreset"]; !ok || !isValidFontPreset(settings.FontPreset) {
			settings.FontPreset = "source-code-pro"
		}
		/*
		 * Inter for the text, once.
		 *
		 * The UI font was Source Code Pro, a mono that cut long names short in
		 * narrow columns. Everyone still on it moves to Inter; code, addresses,
		 * the // and the figures stay on the mono (--font-family-mono). Another
		 * preset, or an uploaded font, stays. After this pass going back to
		 * Source Code Pro is the reader's own choice.
		 */
		/*
		 * Everyone onto Aurora Glass, once.
		 *
		 * The new look is drawn per material and the themes were redrawn with it, so keeping the
		 * old drawing next to the new one for installs that predate it would mean two of
		 * everything. Every install moves to Aurora Glass, on the dark or the light half it was
		 * on, and what it had is kept in one field for the dialog that says so and offers the way
		 * back. Everything else the reader chose stays. A fresh install carries the marker from
		 * the start and never sees any of this.
		 */
		if !settings.AuroraGlassMigrated {
			migrateToAuroraGlass(&settings, time.Now().Unix())
		}
		if !settings.FontDefaultInterMigrated {
			if settings.FontPreset == "source-code-pro" {
				settings.FontPreset = "inter"
			}
			settings.FontDefaultInterMigrated = true
		}
		/*
		 * Source Code Pro for the text again, once.
		 *
		 * The UI font is the mono again, the one the app is named for. Everyone
		 * still on Inter moves to it; another preset, or an uploaded font, stays.
		 * The server cannot tell a reader who picked Inter from one who was
		 * given it, so after this pass going back to Inter is the reader's own
		 * choice, and it stays.
		 */
		if !settings.FontDefaultMonoMigrated {
			if settings.FontPreset == "inter" {
				settings.FontPreset = "source-code-pro"
			}
			settings.FontDefaultMonoMigrated = true
		}
		/*
		 * Large type, once. An install still on the old default size, m, moves
		 * to lg; one that chose another size keeps it, and so does anyone who
		 * goes back to m after this pass has run.
		 */
		if !settings.FontSizeLgMigrated {
			if settings.FontSize == "m" {
				settings.FontSize = "lg"
			}
			settings.FontSizeLgMigrated = true
		}
		/*
		 * Small category headers, once. An install still on the old default
		 * size, m, moves to s; one that chose large keeps it, and so does anyone
		 * who goes back to m after this pass has run.
		 */
		if !settings.CategoryHeaderSmallMigrated {
			if settings.CategoryHeaderSize == "m" || settings.CategoryHeaderSize == "" {
				settings.CategoryHeaderSize = "s"
			}
			settings.CategoryHeaderSmallMigrated = true
		}
		settings.EnableCustomFont = settings.FontPreset == "custom" && settings.CustomFontPath != ""
		if _, ok := rawSettings["backgroundType"]; !ok {
			settings.BackgroundType = "none"
		}
		if _, ok := rawSettings["backgroundGradient"]; !ok {
			settings.BackgroundGradient = ""
		}
		if _, ok := rawSettings["backgroundImageUrl"]; !ok {
			settings.BackgroundImageUrl = ""
		}
		if _, ok := rawSettings["pasteUrlQuickAdd"]; !ok {
			settings.PasteUrlQuickAdd = true
		}
		// The inbox is always on; a stored false from before the switch was
		// removed must not keep hiding it.
		settings.InboxEnabled = true
		if _, ok := rawSettings["dockerViewEnabled"]; !ok {
			settings.DockerViewEnabled = true
		}
		if _, ok := rawSettings["discoverApps"]; !ok {
			settings.DiscoverApps = true
		}
		if _, ok := rawSettings["dockerStatsHistory"]; !ok {
			settings.DockerStatsHistory = true
		}
		if _, ok := rawSettings["dockerNotify"]; !ok {
			settings.DockerNotify = true
		}
		if _, ok := rawSettings["dockerUsageAlerts"]; !ok {
			settings.DockerUsageAlerts = true
		}
		if _, ok := rawSettings["dockerViewCloseOutside"]; !ok {
			settings.DockerViewCloseOutside = true
		}
		if _, ok := rawSettings["unsortedEnabled"]; !ok {
			settings.UnsortedEnabled = true
		}
		if _, ok := rawSettings["searchUnsorted"]; !ok {
			settings.SearchUnsorted = true
		}
		// A settings file written before this field existed decodes to the
		// zero value, which for a bool is off -- so an install that never made
		// a choice about it would silently get the opposite of the default the
		// seed sets for a fresh one. Only an absent key is healed; a stored
		// false is a choice and stays.
		if _, ok := rawSettings["globalShortcuts"]; !ok {
			settings.GlobalShortcuts = true
		}
		settings.PasteUrlQuickAdd = true
		if _, ok := rawSettings["pasteDestination"]; !ok {
			settings.PasteDestination = "ask"
		}
		settings.PasteDestination = normalizePasteDestination(settings.PasteDestination)
		// The mode decides; the old boolean follows it, so anything still reading
		// showLinkPreviewCards — the command palette toggle, the analytics flag —
		// cannot disagree with the setting the reader actually chose.
		settings.LinkPreviewMode = normalizeLinkPreviewMode(settings.LinkPreviewMode, settings.ShowLinkPreviewCards)
		settings.ShowLinkPreviewCards = settings.LinkPreviewMode != "off"
		settings.LinkPreviewParts = normalizeLinkPreviewParts(settings.LinkPreviewParts)
		if _, ok := rawSettings["inboxDedupeUrls"]; !ok {
			settings.InboxDedupeUrls = true
		}
		if _, ok := rawSettings["inboxShowInPageTabs"]; !ok {
			settings.InboxShowInPageTabs = true
		}
		if _, ok := rawSettings["inboxDeleteAfterPromote"]; !ok {
			settings.InboxDeleteAfterPromote = true
		}
		if _, ok := rawSettings["allowLocalBookmarks"]; !ok {
			settings.AllowLocalBookmarks = true
		}
		if _, ok := rawSettings["autoBackupEnabled"]; !ok {
			settings.AutoBackupEnabled = true
		}
	}

	// Set default language if empty
	if settings.Language == "" {
		settings.Language = "en"
	}
	settings.Theme = normalizeLegacyThemeID(settings.Theme)
	if !fs.isValidThemeIDFor(settings.Theme) {
		settings.Theme = defaultThemeID
	}
	settings.FontPreset = normalizeFontPreset(settings.FontPreset)
	settings.FontSize = normalizeFontSize(settings.FontSize)
	settings.ShortcutDisplay = normalizeShortcutDisplay(settings.ShortcutDisplay)
	settings.HealthAutoRecheckIntervalHours = clampHealthAutoRecheckIntervalHours(settings.HealthAutoRecheckIntervalHours)
	if dockerUpdateIntervalDuration(settings.DockerUpdateInterval) == 0 {
		settings.DockerUpdateInterval = "off"
	}
	normalizeDockerSettings(&settings)
	normalizeWebSearchSettings(&settings)
	normalizeAISettings(&settings)
	normalizeUnraidSettings(&settings)
	// 0 stays 0 — it means "the built-in default" — and anything else is held
	// inside the range a bounded sweep can afford.
	if settings.HealthCheckTimeoutSeconds != 0 {
		if settings.HealthCheckTimeoutSeconds < 2 {
			settings.HealthCheckTimeoutSeconds = 2
		}
		if settings.HealthCheckTimeoutSeconds > 30 {
			settings.HealthCheckTimeoutSeconds = 30
		}
	}
	// Same shape: 0 means the built-in 30 days, anything else is held inside a
	// range where a renewal reminder is still a reminder.
	normalizeTrashSettings(&settings)
	if settings.CertWarnDays != 0 && settings.CertWarnDays != certWarnExpiredOnly {
		if settings.CertWarnDays < certWarnDaysMin {
			settings.CertWarnDays = certWarnDaysMin
		}
		if settings.CertWarnDays > certWarnDaysMax {
			settings.CertWarnDays = certWarnDaysMax
		}
	}
	for host, v := range settings.CertWarnByHost {
		key := certHostKey(host)
		switch {
		case key == "" || v == 0:
			delete(settings.CertWarnByHost, host)
			continue
		case v == certWarnNever:
			// Kept as it is: no days to clamp.
		case v != certWarnExpiredOnly && v < certWarnDaysMin:
			v = certWarnDaysMin
		case v > certWarnDaysMax:
			v = certWarnDaysMax
		}
		if key != host {
			delete(settings.CertWarnByHost, host)
		}
		settings.CertWarnByHost[key] = v
	}
	settings.DomainExpiryManual = sanitizeDomainExpiryManual(settings.DomainExpiryManual)
	if settings.DomainWarnDays != 0 {
		if settings.DomainWarnDays < domainWarnDaysMin {
			settings.DomainWarnDays = domainWarnDaysMin
		}
		if settings.DomainWarnDays > domainWarnDaysMax {
			settings.DomainWarnDays = domainWarnDaysMax
		}
	}
	settings.ServerLogRetentionHours = clampServerLogRetentionHours(settings.ServerLogRetentionHours)
	settings.ServerLogRetentionMode = clampServerLogRetentionMode(settings.ServerLogRetentionMode)
	settings.ServerLogMaxEntries = clampServerLogMaxEntries(settings.ServerLogMaxEntries)
	settings.MonitorNotifyRetries = clampMonitorNotifyRetries(settings.MonitorNotifyRetries)
	settings.MonitorNotifyPreset = normalizeMonitorNotifyPreset(settings.MonitorNotifyPreset)
	settings.MonitorNotifyTelegramChatID = normalizeMonitorNotifyCredential(settings.MonitorNotifyTelegramChatID)
	settings.MonitorNotifyPushoverToken = normalizeMonitorNotifyCredential(settings.MonitorNotifyPushoverToken)
	settings.MonitorNotifyPushoverUserKey = normalizeMonitorNotifyCredential(settings.MonitorNotifyPushoverUserKey)
	settings.MonitorNotifyAppriseTag = normalizeMonitorNotifyCredential(settings.MonitorNotifyAppriseTag)
	// Through the same normaliser as every other credential, so a pasted key
	// with a stray newline is the same key.
	settings.ArchiveSaveAccessKey = normalizeMonitorNotifyCredential(settings.ArchiveSaveAccessKey)
	settings.ArchiveSaveSecret = normalizeMonitorNotifyCredential(settings.ArchiveSaveSecret)
	settings.MaintenanceWindows = normalizeMaintenanceWindows(settings.MaintenanceWindows)
	settings.MaintenanceTimeZone = normalizeMaintenanceTimeZone(settings.MaintenanceTimeZone)
	normalizeQuietSettings(&settings)
	normalizeDigestSettings(&settings)
	settings.PushNotifySubject = normalizeVAPIDSubject(settings.PushNotifySubject)
	// Read as the view reads it: a setting the file never had is its default.
	clampBookmarkViewSettings(&settings)
	clampInboxViewSettings(&settings)
	clampNotesProcessing(&settings)

	// A file that does not decode, with nothing good read before it, still
	// answers with what it could give -- but is not kept, so the next read
	// tries the file again instead of serving the half-read one until restart.
	if decodeErr != nil {
		return settings
	}
	fs.readCache.settings = settings
	fs.readCache.settingsOK = true
	fs.lastGoodSettings, fs.lastGoodSettingsOK = settings, true
	return settings
}

func (fs *FileStore) SaveSettings(settings Settings) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	settings.InboxEnabled = true

	// With the last good settings in hand the save starts from those, so a file
	// that cannot be read for a moment does not stop it.
	if err := keepDamagedCopy[Settings](fs.settingsFile); err != nil && !fs.lastGoodSettingsOK {
		return err
	}

	// Preserve migration markers from the stored file so that importing
	// settings from another instance cannot suppress pending migrations.
	//
	// OR'd with the incoming value, not simply overwritten by the stored one:
	// GetSettings() flips a marker to true in memory only -- it never writes to
	// disk -- so the first SaveSettings() call after a migration ran carried a
	// marker this block used to unconditionally replace with the stale false
	// still on disk. The migration then looked eligible to run again on the
	// next boot, for every marker in this list, not only a newly added one. A
	// marker can move false -> true here; nothing may move it back.
	if raw, err := os.ReadFile(fs.settingsFile); err == nil {
		var stored Settings
		if json.Unmarshal(raw, &stored) == nil {
			settings.TagCloudDefaultMigrated = settings.TagCloudDefaultMigrated || stored.TagCloudDefaultMigrated
			settings.LinkPreviewCardsOffMigrated = settings.LinkPreviewCardsOffMigrated || stored.LinkPreviewCardsOffMigrated
			settings.ShortcutTooltipsOffMigrated = settings.ShortcutTooltipsOffMigrated || stored.ShortcutTooltipsOffMigrated
			settings.ShortcutOpenModeInstantMigrated = settings.ShortcutOpenModeInstantMigrated || stored.ShortcutOpenModeInstantMigrated
			settings.PreviewImagesStrippedMigrated = settings.PreviewImagesStrippedMigrated || stored.PreviewImagesStrippedMigrated
			settings.CustomPercentGuessMigrated = settings.CustomPercentGuessMigrated || stored.CustomPercentGuessMigrated
			settings.NotesWidgetSeeded = settings.NotesWidgetSeeded || stored.NotesWidgetSeeded
			settings.FeedNewsWidgetSeeded = settings.FeedNewsWidgetSeeded || stored.FeedNewsWidgetSeeded
			settings.GardenWidgetSeeded = settings.GardenWidgetSeeded || stored.GardenWidgetSeeded
			settings.HideEmptyCategoriesMigrated = settings.HideEmptyCategoriesMigrated || stored.HideEmptyCategoriesMigrated
			settings.ShortcutDisplayAlwaysMigrated = settings.ShortcutDisplayAlwaysMigrated || stored.ShortcutDisplayAlwaysMigrated
			settings.ConfigButtonDefaultOnMigrated = settings.ConfigButtonDefaultOnMigrated || stored.ConfigButtonDefaultOnMigrated
			settings.SurfaceDefaultsMigrated = settings.SurfaceDefaultsMigrated || stored.SurfaceDefaultsMigrated
			settings.DepthDefaultFlatMigrated = settings.DepthDefaultFlatMigrated || stored.DepthDefaultFlatMigrated
			settings.GridDefaultsMigrated = settings.GridDefaultsMigrated || stored.GridDefaultsMigrated
			settings.FontSizeLgMigrated = settings.FontSizeLgMigrated || stored.FontSizeLgMigrated
			settings.CategoryHeaderSmallMigrated = settings.CategoryHeaderSmallMigrated || stored.CategoryHeaderSmallMigrated
			settings.FontDefaultInterMigrated = settings.FontDefaultInterMigrated || stored.FontDefaultInterMigrated
			settings.AuroraGlassMigrated = settings.AuroraGlassMigrated || stored.AuroraGlassMigrated
			if settings.LookMigration == nil {
				settings.LookMigration = stored.LookMigration
			}
			settings.FontDefaultMonoMigrated = settings.FontDefaultMonoMigrated || stored.FontDefaultMonoMigrated
			mergeHolidayLook(&settings, stored)
			settings.SurfaceFollowMigrated = settings.SurfaceFollowMigrated || stored.SurfaceFollowMigrated
			settings.LauncherDefaultsMigrated = settings.LauncherDefaultsMigrated || stored.LauncherDefaultsMigrated
			settings.ActionButtonsAllOnMigrated = settings.ActionButtonsAllOnMigrated || stored.ActionButtonsAllOnMigrated
			settings.ActionKeysOffMigrated = settings.ActionKeysOffMigrated || stored.ActionKeysOffMigrated
			settings.RestScreenAsk = settings.RestScreenAsk || stored.RestScreenAsk
			settings.ActionBarRightMigrated = settings.ActionBarRightMigrated || stored.ActionBarRightMigrated
			settings.HeaderClockClassicMigrated = settings.HeaderClockClassicMigrated || stored.HeaderClockClassicMigrated
			settings.FirstRunInstall = settings.FirstRunInstall || stored.FirstRunInstall
			// Spent for good, and by choosing a language as well as by the first visit.
			settings.LanguageFromBrowser = settings.LanguageFromBrowser && stored.LanguageFromBrowser &&
				settings.Language == stored.Language
			if settings.FirstRunAt == 0 {
				settings.FirstRunAt = stored.FirstRunAt
			}
			settings.HeaderActionsDefaultTwoMigrated = settings.HeaderActionsDefaultTwoMigrated || stored.HeaderActionsDefaultTwoMigrated
			settings.PageSwitcherTextMigrated = settings.PageSwitcherTextMigrated || stored.PageSwitcherTextMigrated
			settings.PageSwitcherClassicMigrated = settings.PageSwitcherClassicMigrated || stored.PageSwitcherClassicMigrated
			settings.NewBookmarkPeriodicMigrated = settings.NewBookmarkPeriodicMigrated || stored.NewBookmarkPeriodicMigrated
			settings.IncludeFindersInSearchMigrated = settings.IncludeFindersInSearchMigrated || stored.IncludeFindersInSearchMigrated
			settings.BraveFinderSeededMigrated = settings.BraveFinderSeededMigrated || stored.BraveFinderSeededMigrated
			// One-way markers of the preview checklist: without them a list saved
			// after the reader unticked a row reads as "never offered" on the
			// next start, and the row comes back.
			settings.LinkPreviewPartsUpgraded = settings.LinkPreviewPartsUpgraded || stored.LinkPreviewPartsUpgraded
			settings.LinkPreviewRelatedOffered = settings.LinkPreviewRelatedOffered || stored.LinkPreviewRelatedOffered
			// The first start's two stamps (first_start.go): once set, a tab
			// that loaded before them cannot put the question back.
			if stored.QuickStart.ChoiceAt > 0 {
				settings.QuickStart.ChoiceAt = stored.QuickStart.ChoiceAt
			}
			if stored.QuickStart.OwnLinkAt > 0 {
				settings.QuickStart.OwnLinkAt = stored.QuickStart.OwnLinkAt
			}
		}
	}

	settings.FontPreset = normalizeFontPreset(settings.FontPreset)
	settings.FontSize = normalizeFontSize(settings.FontSize)
	settings.ShortcutDisplay = normalizeShortcutDisplay(settings.ShortcutDisplay)
	settings.PasteDestination = normalizePasteDestination(settings.PasteDestination)
	settings.RandomThemeMode = normalizeRandomThemeMode(settings.RandomThemeMode, settings.RandomThemeOnRefresh)
	settings.RandomThemeOnRefresh = settings.RandomThemeMode == "refresh" || settings.RandomThemeMode == "view"
	settings.Theme = normalizeLegacyThemeID(settings.Theme)
	if !fs.isValidThemeIDFor(settings.Theme) {
		settings.Theme = defaultThemeID
	}

	return fs.writeStoreJSONFile(fs.settingsFile, settings, 0)
}

func getDefaultLightTheme() ThemeColors {
	return ThemeColors{
		TextPrimary:         "#1F2937",
		TextSecondary:       "#4B5563",
		TextTertiary:        "#5F6672",
		BackgroundPrimary:   "#F9FAFB",
		BackgroundSecondary: "#F3F4F6",
		BackgroundDots:      "#E5E7EB",
		BackgroundModal:     "rgba(255, 255, 255, 0.9)",
		BorderPrimary:       "#D1D5DB",
		BorderSecondary:     "#E5E7EB",
		AccentSuccess:       "#059669",
		AccentWarning:       "#D97706",
		AccentError:         "#DC2626",
	}
}

func getDefaultDarkTheme() ThemeColors {
	return ThemeColors{
		TextPrimary:         "#E5E7EB",
		TextSecondary:       "#D1D5DB",
		TextTertiary:        "#9CA3AF",
		BackgroundPrimary:   "#000",
		BackgroundSecondary: "#1F2937",
		BackgroundDots:      "#1F2937",
		BackgroundModal:     "rgba(0, 0, 0, 0.8)",
		BorderPrimary:       "#4B5563",
		BorderSecondary:     "#374151",
		AccentSuccess:       "#10B981",
		AccentWarning:       "#F59E0B",
		AccentError:         "#EF4444",
	}
}

/*
normalizeFavoriteThemes bounds and de-duplicates the starred list.

The ids are not checked against the theme register here: a custom theme is
created after settings are read, and a built-in that a future release renames
should not silently take somebody's star with it. The browser skips an id it
cannot resolve, which is the right place to notice — it is the only one that
knows what exists right now.
*/
/*
defaultInkGap is the calibrated distance between the derived text colours and
the surface they sit on — see InkGap on Settings, and theme-ink.css for how it
is spent. inkGapMin is not zero: below it the faint text starts disappearing
into the card again, which is the thing this was built to stop.
*/
const (
	// 0.47 rather than a rounder 0.44: the dark theme's top surface is a step
	// lighter than the rest of its ladder, and the faint ink only reached
	// 4.05:1 there -- under WCAG AA. This is the smallest default that clears
	// 4.5:1 on every shipped theme and surface, and must stay in step with
	// --ink-gap-3 in theme-ink.css.
	defaultInkGap = 0.47
	inkGapMin     = 0.30
	inkGapMax     = 0.58
)

// normalizeInkGap keeps the gap inside the range the stylesheet was calibrated
// for. An unset or unreadable value becomes the default rather than the floor:
// a settings file from before this existed is not a request for less contrast.
func normalizeInkGap(gap float64) float64 {
	if math.IsNaN(gap) || gap <= 0 {
		return defaultInkGap
	}
	if gap < inkGapMin {
		return inkGapMin
	}
	if gap > inkGapMax {
		return inkGapMax
	}
	// Rounded to the step the slider offers, so a hand-edited settings file and
	// the config view agree on what is stored.
	return math.Round(gap*100) / 100
}

// normalizeThemeBackdrop defaults to follow: the backdrop is part of what a
// theme looks like, and an install that never heard of the setting should see
// it. The old "on" lands there too, which is the whole migration -- nothing
// has to be rewritten on disk, because "on" and "follow" were always the same
// answer.
func normalizeThemeBackdrop(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "off" || themeBackdropRecipeIndex(value) >= 0 {
		return value
	}
	return surfaceFollow
}

func normalizeFavoriteThemes(ids []string) []string {
	if len(ids) == 0 {
		return nil
	}
	const limit = 24
	seen := make(map[string]struct{}, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || len(id) > 128 {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
		if len(out) >= limit {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func getDefaultBuiltInThemes() map[string]ThemeColors {
	themes := map[string]ThemeColors{
		/*
		 * The four that use the character fields.
		 *
		 * Everything above this is a palette and nothing else, because until
		 * now that was all a theme could be. These four each lean on a
		 * different one of the new fields, which is the point of them: Aurora
		 * is glass and a backdrop, Nocturne is contrast and density with no
		 * effects at all, Retro CRT Mk II is shape and case, Porcelain is a
		 * light theme with the tint turned off entirely.
		 *
		 * Retro CRT Mk II keeps the palette of retro-crt-dark, which is the
		 * theme a fresh install starts on, rather than replacing it: nobody's
		 * dashboard should change colour because a new theme was added.
		 */
		"aurora-glass-dark":   {Name: "Aurora Glass [dark]", TextPrimary: "#E9EDFC", TextSecondary: "#A9B4DA", TextTertiary: "#6E7BAA", BackgroundPrimary: "#0B1020", BackgroundSecondary: "#141B33", BackgroundDots: "#1E2748", BackgroundModal: "rgba(11, 16, 32, 0.88)", BorderPrimary: "#27314F", BorderSecondary: "#1B2440", AccentPrimary: "#7DA2FF", AccentSuccess: "#46D399", AccentWarning: "#F2B441", AccentError: "#FB7185", SurfaceAlpha: 0.58, SurfaceBlur: 20, SurfaceGlow: 1, RadiusScale: 1.4, LabelSpacing: "0.01em", LabelWeight: 600, Character: "glass"},
		"aurora-glass-light":  {Name: "Aurora Glass [light]", TextPrimary: "#1B2340", TextSecondary: "#454F73", TextTertiary: "#6B759B", BackgroundPrimary: "#F4F6FE", BackgroundSecondary: "#E9EDFB", BackgroundDots: "#D8DFF6", BackgroundModal: "rgba(244, 246, 254, 0.9)", BorderPrimary: "#CBD5F0", BorderSecondary: "#DFE5F7", AccentPrimary: "#3D63D8", AccentSuccess: "#0F8A5F", AccentWarning: "#9A6B00", AccentError: "#C2405A", SurfaceAlpha: 0.62, SurfaceBlur: 18, SurfaceGlow: 0.6, RadiusScale: 1.4, LabelSpacing: "0.01em", LabelWeight: 600, Character: "glass"},
		"nocturne-ink-dark":   {Name: "Nocturne Ink [dark]", TextPrimary: "#F5F3EF", TextSecondary: "#C6C2B9", TextTertiary: "#8E8A82", BackgroundPrimary: "#08090B", BackgroundSecondary: "#101216", BackgroundDots: "#1A1D22", BackgroundModal: "rgba(8, 9, 11, 0.92)", BorderPrimary: "#23262C", BorderSecondary: "#191C21", AccentPrimary: "#E4B363", AccentSuccess: "#7FB069", AccentWarning: "#E0A458", AccentError: "#D45D5D", SurfaceGlow: -1, RadiusScale: 0.5, LabelSpacing: "0.005em", LabelWeight: 500, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"nocturne-ink-light":  {Name: "Nocturne Ink [light]", TextPrimary: "#17181B", TextSecondary: "#4A4B50", TextTertiary: "#75767C", BackgroundPrimary: "#FCFBF9", BackgroundSecondary: "#F2F1EC", BackgroundDots: "#E3E2DB", BackgroundModal: "rgba(252, 251, 249, 0.93)", BorderPrimary: "#DEDCD4", BorderSecondary: "#EAE8E1", AccentPrimary: "#9A6B1F", AccentSuccess: "#4A7A38", AccentWarning: "#9A6B1F", AccentError: "#A63D3D", SurfaceGlow: -1, RadiusScale: 0.5, LabelSpacing: "0.005em", LabelWeight: 500, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"retro-crt-mk2-dark":  {Name: "Retro CRT Mk II [dark]", TextPrimary: "#D9FFDD", TextSecondary: "#86DF95", TextTertiary: "#4E9A5C", BackgroundPrimary: "#050705", BackgroundSecondary: "#0C140C", BackgroundDots: "#132013", BackgroundModal: "rgba(5, 7, 5, 0.92)", BorderPrimary: "#17361B", BorderSecondary: "#0F2412", AccentPrimary: "#39FF6A", AccentSuccess: "#39FF6A", AccentWarning: "#E8FF5A", AccentError: "#FF5A6E", SurfaceAlpha: 0.9, SurfaceGlow: 1, RadiusScale: 0.05, LabelTransform: "uppercase", LabelSpacing: "0.14em", LabelWeight: 700, Character: "terminal"},
		"retro-crt-mk2-light": {Name: "Retro CRT Mk II [light]", TextPrimary: "#082410", TextSecondary: "#1F5B2E", TextTertiary: "#3D7A4C", BackgroundPrimary: "#F3FAF3", BackgroundSecondary: "#E6F3E7", BackgroundDots: "#D2E8D5", BackgroundModal: "rgba(243, 250, 243, 0.93)", BorderPrimary: "#BEDCC2", BorderSecondary: "#D8ECDA", AccentPrimary: "#1B7A38", AccentSuccess: "#1B7A38", AccentWarning: "#7A6B00", AccentError: "#B03040", SurfaceAlpha: 0.9, SurfaceGlow: 0.5, RadiusScale: 0.05, LabelTransform: "uppercase", LabelSpacing: "0.14em", LabelWeight: 700, Character: "terminal"},
		"porcelain-dark":      {Name: "Porcelain [dark]", TextPrimary: "#F2EFE8", TextSecondary: "#C2BDB2", TextTertiary: "#8C877C", BackgroundPrimary: "#16150F", BackgroundSecondary: "#1F1E17", BackgroundDots: "#2A2820", BackgroundModal: "rgba(22, 21, 15, 0.92)", BorderPrimary: "#332F26", BorderSecondary: "#25231C", AccentPrimary: "#7FC0AC", AccentSuccess: "#7FC0AC", AccentWarning: "#D6A75A", AccentError: "#D97070", SurfaceGlow: -1, RadiusScale: 0.8, LabelSpacing: "0.01em", LabelWeight: 600, Character: "enamel", SurfaceAlpha: 0.2},
		"porcelain-light":     {Name: "Porcelain [light]", TextPrimary: "#22201C", TextSecondary: "#56524A", TextTertiary: "#8B857A", BackgroundPrimary: "#FBFAF7", BackgroundSecondary: "#F1EFE9", BackgroundDots: "#E4E1D8", BackgroundModal: "rgba(251, 250, 247, 0.93)", BorderPrimary: "#E2DED4", BorderSecondary: "#EDEAE2", AccentPrimary: "#2F6F5E", AccentSuccess: "#2F6F5E", AccentWarning: "#9A6B1F", AccentError: "#A33A3A", SurfaceGlow: -1, RadiusScale: 0.8, LabelSpacing: "0.01em", LabelWeight: 600, Character: "enamel", SurfaceAlpha: 0.2},

		/*
		 * Gloss: themes that catch the light.
		 *
		 * Every other family is matte: a flat palette with, at most, a glow
		 * around it. These set `sheen`, so their surfaces carry a lit band and
		 * a brighter top edge, and they pair it with saturated accents, glass
		 * and a glow -- lacquer rather than paint. "Gloss" leads each name so
		 * they sort together and say what they are in every picker.
		 */
		"gloss-obsidian-mirror-dark":  {Name: "Gloss Obsidian [dark]", TextPrimary: "#EEF4FA", TextSecondary: "#AFC0D2", TextTertiary: "#7F93AA", BackgroundPrimary: "#07090D", BackgroundSecondary: "#0F141C", BackgroundDots: "#18202B", BackgroundModal: "rgba(7, 9, 13, 0.9)", BorderPrimary: "#243041", BorderSecondary: "#18212D", AccentPrimary: "#5CE1FF", AccentSuccess: "#3EE6A6", AccentWarning: "#FFC857", AccentError: "#FF6B8A", SurfaceBlur: 24, SurfaceGlow: 1, RadiusScale: 1.3, Sheen: 0.9, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-obsidian-mirror-light": {Name: "Gloss Obsidian [light]", TextPrimary: "#0E1620", TextSecondary: "#3A4A5C", TextTertiary: "#56677A", BackgroundPrimary: "#F3F7FB", BackgroundSecondary: "#E7EEF6", BackgroundDots: "#D5E0EC", BackgroundModal: "rgba(243, 247, 251, 0.92)", BorderPrimary: "#C3D1E0", BorderSecondary: "#DCE5EF", AccentPrimary: "#0A6E94", AccentSuccess: "#0B7A50", AccentWarning: "#8A5A00", AccentError: "#B82C4A", SurfaceBlur: 18, SurfaceGlow: 0.5, RadiusScale: 1.3, Sheen: 0.7, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-liquid-chrome-dark":    {Name: "Gloss Chrome [dark]", TextPrimary: "#F2F4F7", TextSecondary: "#BCC2CC", TextTertiary: "#8E95A1", BackgroundPrimary: "#0C0D10", BackgroundSecondary: "#16181D", BackgroundDots: "#22252C", BackgroundModal: "rgba(12, 13, 16, 0.9)", BorderPrimary: "#30343C", BorderSecondary: "#20232A", AccentPrimary: "#C9D4E3", AccentSuccess: "#7FD1B9", AccentWarning: "#E8C170", AccentError: "#F07A7A", SurfaceBlur: 16, SurfaceGlow: 0.6, RadiusScale: 1.2, Sheen: 1, LabelWeight: 600, Character: "lacquer", SurfaceAlpha: 0.35, Depth: "glass", Glow: "off", Surface: "glass"},
		"gloss-liquid-chrome-light":   {Name: "Gloss Chrome [light]", TextPrimary: "#15171B", TextSecondary: "#464B54", TextTertiary: "#62686F", BackgroundPrimary: "#F5F6F8", BackgroundSecondary: "#EBEDF1", BackgroundDots: "#DADDE3", BackgroundModal: "rgba(245, 246, 248, 0.92)", BorderPrimary: "#C9CDD5", BorderSecondary: "#E0E3E8", AccentPrimary: "#434E60", AccentSuccess: "#2A7355", AccentWarning: "#855C00", AccentError: "#B03636", SurfaceBlur: 14, SurfaceGlow: 0.3, RadiusScale: 1.2, Sheen: 0.8, LabelWeight: 600, Character: "lacquer", SurfaceAlpha: 0.35, Depth: "glass", Glow: "off", Surface: "glass"},
		"gloss-candy-lacquer-dark":    {Name: "Gloss Candy [dark]", TextPrimary: "#FFEFF3", TextSecondary: "#F2B8C6", TextTertiary: "#C48B99", BackgroundPrimary: "#12060A", BackgroundSecondary: "#1E0B12", BackgroundDots: "#2C121C", BackgroundModal: "rgba(18, 6, 10, 0.9)", BorderPrimary: "#3E1A27", BorderSecondary: "#2A111B", AccentPrimary: "#FF4D7A", AccentSuccess: "#45E0A0", AccentWarning: "#FFB547", AccentError: "#FF5A5A", SurfaceBlur: 14, SurfaceGlow: 1, RadiusScale: 1.5, Sheen: 0.95, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-candy-lacquer-light":   {Name: "Gloss Candy [light]", TextPrimary: "#2A0A14", TextSecondary: "#6B2A3C", TextTertiary: "#834455", BackgroundPrimary: "#FFF5F7", BackgroundSecondary: "#FDE8EE", BackgroundDots: "#F8D2DE", BackgroundModal: "rgba(255, 245, 247, 0.92)", BorderPrimary: "#F1BFCD", BorderSecondary: "#F8DCE4", AccentPrimary: "#B8143F", AccentSuccess: "#18704B", AccentWarning: "#835400", AccentError: "#A8231C", SurfaceBlur: 12, SurfaceGlow: 0.5, RadiusScale: 1.5, Sheen: 0.8, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-amber-resin-dark":      {Name: "Gloss Amber [dark]", TextPrimary: "#FFF3DE", TextSecondary: "#F0CF9A", TextTertiary: "#BF9A6A", BackgroundPrimary: "#120C04", BackgroundSecondary: "#1D1408", BackgroundDots: "#2A1D0C", BackgroundModal: "rgba(18, 12, 4, 0.9)", BorderPrimary: "#3D2A12", BorderSecondary: "#2A1D0C", AccentPrimary: "#FFB23E", AccentSuccess: "#9BD86A", AccentWarning: "#FFD166", AccentError: "#FF7A59", SurfaceBlur: 20, SurfaceGlow: 1, RadiusScale: 1.2, Sheen: 0.85, LabelWeight: 600, Character: "lacquer", SurfaceAlpha: 0.35, Depth: "glass", Glow: "off", Surface: "glass"},
		"gloss-amber-resin-light":     {Name: "Gloss Amber [light]", TextPrimary: "#2B1A05", TextSecondary: "#5E4012", TextTertiary: "#76531E", BackgroundPrimary: "#FFF8EC", BackgroundSecondary: "#FBEFD9", BackgroundDots: "#F2DFBC", BackgroundModal: "rgba(255, 248, 236, 0.92)", BorderPrimary: "#E6CE9E", BorderSecondary: "#F2E3C4", AccentPrimary: "#955A08", AccentSuccess: "#37701A", AccentWarning: "#835400", AccentError: "#A8361B", SurfaceBlur: 16, SurfaceGlow: 0.5, RadiusScale: 1.2, Sheen: 0.75, LabelWeight: 600, Character: "lacquer", SurfaceAlpha: 0.35, Depth: "glass", Glow: "off", Surface: "glass"},
		"gloss-emerald-enamel-dark":   {Name: "Gloss Emerald [dark]", TextPrimary: "#E8FFF4", TextSecondary: "#A8E3C7", TextTertiary: "#78B89A", BackgroundPrimary: "#04110C", BackgroundSecondary: "#0A1C15", BackgroundDots: "#11291F", BackgroundModal: "rgba(4, 17, 12, 0.9)", BorderPrimary: "#1B3D2F", BorderSecondary: "#11291F", AccentPrimary: "#2EE89A", AccentSuccess: "#2EE89A", AccentWarning: "#F5C84C", AccentError: "#FF6B6B", AccentInfo: "#E3C06A", SurfaceBlur: 16, SurfaceGlow: 1, RadiusScale: 1.1, Sheen: 0.85, LabelWeight: 600, Character: "enamel", SurfaceAlpha: 0.2},
		"gloss-emerald-enamel-light":  {Name: "Gloss Emerald [light]", TextPrimary: "#06261A", TextSecondary: "#245440", TextTertiary: "#3A6A56", BackgroundPrimary: "#F1FBF6", BackgroundSecondary: "#E2F5EB", BackgroundDots: "#CBEBDB", BackgroundModal: "rgba(241, 251, 246, 0.92)", BorderPrimary: "#B3DEC8", BorderSecondary: "#D4EEE0", AccentPrimary: "#0A7046", AccentSuccess: "#0A7046", AccentWarning: "#835A00", AccentError: "#A8231C", AccentInfo: "#7A5A00", SurfaceBlur: 14, SurfaceGlow: 0.5, RadiusScale: 1.1, Sheen: 0.75, LabelWeight: 600, Character: "enamel", SurfaceAlpha: 0.2},
		"gloss-sapphire-night-dark":   {Name: "Gloss Sapphire [dark]", TextPrimary: "#EAF0FF", TextSecondary: "#AFC0F2", TextTertiary: "#8093CC", BackgroundPrimary: "#050A1A", BackgroundSecondary: "#0B1330", BackgroundDots: "#131E45", BackgroundModal: "rgba(5, 10, 26, 0.9)", BorderPrimary: "#1F2E62", BorderSecondary: "#141F48", AccentPrimary: "#6A9DFF", AccentSuccess: "#3FD9A6", AccentWarning: "#FFC14D", AccentError: "#FF6384", AccentInfo: "#9FD8FF", SurfaceBlur: 22, SurfaceGlow: 1, RadiusScale: 1.3, Sheen: 0.9, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-sapphire-night-light":  {Name: "Gloss Sapphire [light]", TextPrimary: "#0B1638", TextSecondary: "#2F3F75", TextTertiary: "#4A5990", BackgroundPrimary: "#F2F5FF", BackgroundSecondary: "#E4EAFD", BackgroundDots: "#CFD9FA", BackgroundModal: "rgba(242, 245, 255, 0.92)", BorderPrimary: "#B9C7F2", BorderSecondary: "#D6DFFA", AccentPrimary: "#1F4CC4", AccentSuccess: "#0D7050", AccentWarning: "#835800", AccentError: "#B02A48", SurfaceBlur: 16, SurfaceGlow: 0.5, RadiusScale: 1.3, Sheen: 0.75, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-neon-tide-dark":        {Name: "Gloss Neon Tide [dark]", TextPrimary: "#E6FBFF", TextSecondary: "#9FE3F0", TextTertiary: "#6DB3C2", BackgroundPrimary: "#030B14", BackgroundSecondary: "#071726", BackgroundDots: "#0C2236", BackgroundModal: "rgba(3, 11, 20, 0.9)", BorderPrimary: "#12345A", BorderSecondary: "#0C2540", AccentPrimary: "#00F0D0", AccentSuccess: "#00F0D0", AccentWarning: "#FFD23F", AccentError: "#FF3EA5", AccentInfo: "#B26BFF", SurfaceBlur: 24, SurfaceGlow: 1, RadiusScale: 1.3, Sheen: 0.8, LabelWeight: 600, Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"gloss-neon-tide-light":       {Name: "Gloss Neon Tide [light]", TextPrimary: "#032027", TextSecondary: "#1C4D57", TextTertiary: "#35636D", BackgroundPrimary: "#F0FBFC", BackgroundSecondary: "#DFF5F7", BackgroundDots: "#C4EAEE", BackgroundModal: "rgba(240, 251, 252, 0.92)", BorderPrimary: "#A8DDE3", BorderSecondary: "#CDEDF0", AccentPrimary: "#006E62", AccentSuccess: "#006E62", AccentWarning: "#835800", AccentError: "#A5165F", SurfaceBlur: 16, SurfaceGlow: 0.5, RadiusScale: 1.3, Sheen: 0.75, LabelWeight: 600, Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"gloss-pearl-dark":            {Name: "Gloss Pearl [dark]", TextPrimary: "#F7F1FB", TextSecondary: "#D2C4DE", TextTertiary: "#A698B4", BackgroundPrimary: "#141019", BackgroundSecondary: "#1E1826", BackgroundDots: "#2A2234", BackgroundModal: "rgba(20, 16, 25, 0.9)", BorderPrimary: "#3A3048", BorderSecondary: "#2A2234", AccentPrimary: "#C4A2FF", AccentSuccess: "#7FE0C2", AccentWarning: "#F2C879", AccentError: "#FF8FAE", SurfaceBlur: 18, SurfaceGlow: 0.9, RadiusScale: 1.5, Sheen: 0.85, LabelWeight: 600, Character: "enamel", SurfaceAlpha: 0.2},
		"gloss-pearl-light":           {Name: "Gloss Pearl [light]", TextPrimary: "#231B29", TextSecondary: "#544860", TextTertiary: "#6C6078", BackgroundPrimary: "#FBF8FB", BackgroundSecondary: "#F3EEF5", BackgroundDots: "#E6DEEB", BackgroundModal: "rgba(251, 248, 251, 0.92)", BorderPrimary: "#D9CEE0", BorderSecondary: "#EAE3EE", AccentPrimary: "#7A48C4", AccentSuccess: "#257A5D", AccentWarning: "#835800", AccentError: "#AB3055", AccentInfo: "#2F6EAD", SurfaceBlur: 18, SurfaceGlow: 0.5, RadiusScale: 1.5, Sheen: 0.9, LabelWeight: 600, Character: "enamel", SurfaceAlpha: 0.2},
		"gloss-rose-gold-dark":        {Name: "Gloss Rose Gold [dark]", TextPrimary: "#FFF1EC", TextSecondary: "#EBC2B6", TextTertiary: "#BA948A", BackgroundPrimary: "#140C0C", BackgroundSecondary: "#201414", BackgroundDots: "#2E1D1C", BackgroundModal: "rgba(20, 12, 12, 0.9)", BorderPrimary: "#43292A", BorderSecondary: "#2E1D1C", AccentPrimary: "#F2A68C", AccentSuccess: "#9ED6B0", AccentWarning: "#F5CC7A", AccentError: "#FF7B7B", SurfaceBlur: 18, SurfaceGlow: 0.9, RadiusScale: 1.4, Sheen: 0.9, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-rose-gold-light":       {Name: "Gloss Rose Gold [light]", TextPrimary: "#2A1511", TextSecondary: "#613A30", TextTertiary: "#7A5046", BackgroundPrimary: "#FFF6F2", BackgroundSecondary: "#FBEAE3", BackgroundDots: "#F2D6CB", BackgroundModal: "rgba(255, 246, 242, 0.92)", BorderPrimary: "#E8C3B5", BorderSecondary: "#F3DDD4", AccentPrimary: "#9A4833", AccentSuccess: "#28704A", AccentWarning: "#835800", AccentError: "#A82A35", SurfaceBlur: 14, SurfaceGlow: 0.5, RadiusScale: 1.4, Sheen: 0.8, LabelWeight: 600, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-ultraviolet-dark":      {Name: "Gloss Ultraviolet [dark]", TextPrimary: "#F4EEFF", TextSecondary: "#C9B7F2", TextTertiary: "#9D8ACC", BackgroundPrimary: "#0B0615", BackgroundSecondary: "#140B26", BackgroundDots: "#1E1238", BackgroundModal: "rgba(11, 6, 21, 0.9)", BorderPrimary: "#2E1C52", BorderSecondary: "#1F1239", AccentPrimary: "#B383FF", AccentSuccess: "#4BE3B3", AccentWarning: "#FFCB5C", AccentError: "#FF5C93", AccentInfo: "#5CC8FF", SurfaceBlur: 24, SurfaceGlow: 1, RadiusScale: 1.3, Sheen: 0.85, LabelWeight: 600, Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"gloss-ultraviolet-light":     {Name: "Gloss Ultraviolet [light]", TextPrimary: "#1A0E33", TextSecondary: "#45327A", TextTertiary: "#5C4B92", BackgroundPrimary: "#F7F3FF", BackgroundSecondary: "#EDE5FE", BackgroundDots: "#DCCFFB", BackgroundModal: "rgba(247, 243, 255, 0.92)", BorderPrimary: "#C8B6F4", BorderSecondary: "#E2D8FB", AccentPrimary: "#5F29C4", AccentSuccess: "#0D7050", AccentWarning: "#835800", AccentError: "#AC2659", SurfaceBlur: 16, SurfaceGlow: 0.5, RadiusScale: 1.3, Sheen: 0.8, LabelWeight: 600, Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		/*
		 * Twenty-five more palettes people arrive already knowing.
		 *
		 * Same rule as the eight above: the colours are the published ones, the
		 * mapping onto nextDash's thirteen slots is a choice made here, and the
		 * names are descriptive because the originals are projects with names of
		 * their own. A handful ship only in dark; their light halves are built
		 * here in the same hue rather than borrowed from somewhere else.
		 */
		"jungle-neon-dark":      {Name: "Jungle Neon [dark]", TextPrimary: "#F8F8F2", TextSecondary: "#CFCFC2", TextTertiary: "#75715E", BackgroundPrimary: "#272822", BackgroundSecondary: "#31322C", BackgroundDots: "#3E3D32", BackgroundModal: "rgba(39, 40, 34, 0.9)", BorderPrimary: "#49483E", BorderSecondary: "#3E3D32", AccentPrimary: "#A6E22E", AccentSuccess: "#A6E22E", AccentWarning: "#E6DB74", AccentError: "#F92672", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"jungle-neon-light":     {Name: "Jungle Neon [light]", TextPrimary: "#2D2E27", TextSecondary: "#49483E", TextTertiary: "#75715E", BackgroundPrimary: "#FAFAF5", BackgroundSecondary: "#F2F2E8", BackgroundDots: "#E4E4D6", BackgroundModal: "rgba(250, 250, 245, 0.92)", BorderPrimary: "#DCDCCC", BorderSecondary: "#C8C8B4", AccentPrimary: "#5F8700", AccentSuccess: "#5F8700", AccentWarning: "#9A7D00", AccentError: "#C2185B", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"slate-one-dark":        {Name: "Slate One [dark]", TextPrimary: "#ABB2BF", TextSecondary: "#9DA5B4", TextTertiary: "#5C6370", BackgroundPrimary: "#282C34", BackgroundSecondary: "#31353F", BackgroundDots: "#3E4451", BackgroundModal: "rgba(40, 44, 52, 0.9)", BorderPrimary: "#3E4451", BorderSecondary: "#333842", AccentPrimary: "#61AFEF", AccentSuccess: "#98C379", AccentWarning: "#E5C07B", AccentError: "#E06C75", Character: "terminal"},
		"slate-one-light":       {Name: "Slate One [light]", TextPrimary: "#383A42", TextSecondary: "#4F525E", TextTertiary: "#696C77", BackgroundPrimary: "#FAFAFA", BackgroundSecondary: "#F0F0F1", BackgroundDots: "#E5E5E6", BackgroundModal: "rgba(250, 250, 250, 0.92)", BorderPrimary: "#E5E5E6", BorderSecondary: "#D0D0D2", AccentPrimary: "#4078F2", AccentSuccess: "#50A14F", AccentWarning: "#986801", AccentError: "#E45649", Character: "terminal"},
		"owl-hours-dark":        {Name: "Owl Hours [dark]", TextPrimary: "#D6DEEB", TextSecondary: "#A8B8CE", TextTertiary: "#637777", BackgroundPrimary: "#011627", BackgroundSecondary: "#0B2942", BackgroundDots: "#12354F", BackgroundModal: "rgba(1, 22, 39, 0.9)", BorderPrimary: "#1D3B53", BorderSecondary: "#122D42", AccentPrimary: "#82AAFF", AccentSuccess: "#22DA6E", AccentWarning: "#ECC48D", AccentError: "#EF5350", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"owl-hours-light":       {Name: "Owl Hours [light]", TextPrimary: "#403F53", TextSecondary: "#4F5A6E", TextTertiary: "#7A8595", BackgroundPrimary: "#FBFBFB", BackgroundSecondary: "#F0F0F0", BackgroundDots: "#E4E6E8", BackgroundModal: "rgba(251, 251, 251, 0.92)", BorderPrimary: "#D9D9D9", BorderSecondary: "#C3C6CA", AccentPrimary: "#2E6BE6", AccentSuccess: "#2AA298", AccentWarning: "#B26B00", AccentError: "#DA3849", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"mirage-sand-dark":      {Name: "Mirage Sand [dark]", TextPrimary: "#CBCCC6", TextSecondary: "#B3B1AD", TextTertiary: "#5C6773", BackgroundPrimary: "#1F2430", BackgroundSecondary: "#242936", BackgroundDots: "#2D3441", BackgroundModal: "rgba(31, 36, 48, 0.9)", BorderPrimary: "#343B49", BorderSecondary: "#2A303C", AccentPrimary: "#FFCC66", AccentSuccess: "#BAE67E", AccentWarning: "#FFA759", AccentError: "#FF3333", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"mirage-sand-light":     {Name: "Mirage Sand [light]", TextPrimary: "#5C6166", TextSecondary: "#6B7075", TextTertiary: "#8A9199", BackgroundPrimary: "#FCFCFC", BackgroundSecondary: "#F3F4F5", BackgroundDots: "#E7E8EA", BackgroundModal: "rgba(252, 252, 252, 0.92)", BorderPrimary: "#E1E2E4", BorderSecondary: "#CDCFD2", AccentPrimary: "#B87400", AccentSuccess: "#6C9E20", AccentWarning: "#E06C00", AccentError: "#E65050", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"deep-lagoon-dark":      {Name: "Deep Lagoon [dark]", TextPrimary: "#B0BEC5", TextSecondary: "#90A4AE", TextTertiary: "#546E7A", BackgroundPrimary: "#0F111A", BackgroundSecondary: "#181C25", BackgroundDots: "#212636", BackgroundModal: "rgba(15, 17, 26, 0.9)", BorderPrimary: "#2A3040", BorderSecondary: "#1E2330", AccentPrimary: "#80CBC4", AccentSuccess: "#C3E88D", AccentWarning: "#FFCB6B", AccentError: "#F07178", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"deep-lagoon-light":     {Name: "Deep Lagoon [light]", TextPrimary: "#37474F", TextSecondary: "#455A64", TextTertiary: "#607D8B", BackgroundPrimary: "#FAFAFA", BackgroundSecondary: "#F0F3F4", BackgroundDots: "#E3E8EA", BackgroundModal: "rgba(250, 250, 250, 0.92)", BorderPrimary: "#DDE3E5", BorderSecondary: "#C6CED1", AccentPrimary: "#00897B", AccentSuccess: "#5C8A1E", AccentWarning: "#B07800", AccentError: "#D0343B", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"pale-night-dark":       {Name: "Pale Night [dark]", TextPrimary: "#BFC7D5", TextSecondary: "#A6ACCD", TextTertiary: "#697098", BackgroundPrimary: "#292D3E", BackgroundSecondary: "#31364A", BackgroundDots: "#3A3F58", BackgroundModal: "rgba(41, 45, 62, 0.9)", BorderPrimary: "#444A67", BorderSecondary: "#353A50", AccentPrimary: "#C792EA", AccentSuccess: "#C3E88D", AccentWarning: "#FFCB6B", AccentError: "#F07178", Character: "glass"},
		"pale-night-light":      {Name: "Pale Night [light]", TextPrimary: "#3B4058", TextSecondary: "#4C5271", TextTertiary: "#6E7492", BackgroundPrimary: "#FAFAFD", BackgroundSecondary: "#F1F1F8", BackgroundDots: "#E5E5F0", BackgroundModal: "rgba(250, 250, 253, 0.92)", BorderPrimary: "#E0E0EE", BorderSecondary: "#C9C9DE", AccentPrimary: "#8A44BE", AccentSuccess: "#5C8A1E", AccentWarning: "#A97C00", AccentError: "#CE4048", Character: "glass"},
		"oceanic-steel-dark":    {Name: "Oceanic Steel [dark]", TextPrimary: "#CDD3DE", TextSecondary: "#A7ADBA", TextTertiary: "#65737E", BackgroundPrimary: "#1B2B34", BackgroundSecondary: "#22333D", BackgroundDots: "#2B3D48", BackgroundModal: "rgba(27, 43, 52, 0.9)", BorderPrimary: "#343D46", BorderSecondary: "#2A343C", AccentPrimary: "#6699CC", AccentSuccess: "#99C794", AccentWarning: "#FAC863", AccentError: "#EC5F67", Character: "frost"},
		"oceanic-steel-light":   {Name: "Oceanic Steel [light]", TextPrimary: "#33474F", TextSecondary: "#4A5C64", TextTertiary: "#6C7C84", BackgroundPrimary: "#F7F9FA", BackgroundSecondary: "#EDF1F2", BackgroundDots: "#E0E6E8", BackgroundModal: "rgba(247, 249, 250, 0.92)", BorderPrimary: "#DAE0E3", BorderSecondary: "#C2CACE", AccentPrimary: "#3A6EA5", AccentSuccess: "#4C7A46", AccentWarning: "#9A6E00", AccentError: "#C63C43", Character: "frost"},
		"cobalt-ink-dark":       {Name: "Cobalt Ink [dark]", TextPrimary: "#FFFFFF", TextSecondary: "#B8D3F0", TextTertiary: "#6C90B8", BackgroundPrimary: "#193549", BackgroundSecondary: "#1F4662", BackgroundDots: "#28536F", BackgroundModal: "rgba(25, 53, 73, 0.9)", BorderPrimary: "#28536F", BorderSecondary: "#1F4662", AccentPrimary: "#FFC600", AccentSuccess: "#3AD900", AccentWarning: "#FF9D00", AccentError: "#FF628C", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"cobalt-ink-light":      {Name: "Cobalt Ink [light]", TextPrimary: "#12354A", TextSecondary: "#1F4662", TextTertiary: "#4A7091", BackgroundPrimary: "#F5F9FD", BackgroundSecondary: "#E9F1F8", BackgroundDots: "#D8E6F2", BackgroundModal: "rgba(245, 249, 253, 0.92)", BorderPrimary: "#CCDDEC", BorderSecondary: "#B0C8DD", AccentPrimary: "#A87400", AccentSuccess: "#2E7D00", AccentWarning: "#B36A00", AccentError: "#CC2F5B", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"synth-sunset-dark":     {Name: "Synth Sunset [dark]", TextPrimary: "#F5EFFF", TextSecondary: "#D3BFF0", TextTertiary: "#8A7CA8", BackgroundPrimary: "#241B2F", BackgroundSecondary: "#2A1F3D", BackgroundDots: "#3A2A52", BackgroundModal: "rgba(36, 27, 47, 0.9)", BorderPrimary: "#4A3568", BorderSecondary: "#35264C", AccentPrimary: "#FF7EDB", AccentSuccess: "#72F1B8", AccentWarning: "#FEDE5D", AccentError: "#FE4450", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"synth-sunset-light":    {Name: "Synth Sunset [light]", TextPrimary: "#38284D", TextSecondary: "#4C3868", TextTertiary: "#6E5C8A", BackgroundPrimary: "#FCF7FF", BackgroundSecondary: "#F5EDFB", BackgroundDots: "#EADFF4", BackgroundModal: "rgba(252, 247, 255, 0.92)", BorderPrimary: "#E3D6F0", BorderSecondary: "#CBB8DE", AccentPrimary: "#C0248F", AccentSuccess: "#1F8A5E", AccentWarning: "#9A7500", AccentError: "#D62839", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"horizon-glow-dark":     {Name: "Horizon Glow [dark]", TextPrimary: "#FDF0ED", TextSecondary: "#D5B0AB", TextTertiary: "#8A7472", BackgroundPrimary: "#1C1E26", BackgroundSecondary: "#232530", BackgroundDots: "#2E303E", BackgroundModal: "rgba(28, 30, 38, 0.9)", BorderPrimary: "#3D3F4C", BorderSecondary: "#2E303E", AccentPrimary: "#E95678", AccentSuccess: "#29D398", AccentWarning: "#FAB795", AccentError: "#F43E5C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"horizon-glow-light":    {Name: "Horizon Glow [light]", TextPrimary: "#33323E", TextSecondary: "#4A4857", TextTertiary: "#6F6C7C", BackgroundPrimary: "#FDF0ED", BackgroundSecondary: "#F7E6E1", BackgroundDots: "#EED8D2", BackgroundModal: "rgba(253, 240, 237, 0.92)", BorderPrimary: "#E7CFC9", BorderSecondary: "#D3B4AD", AccentPrimary: "#C1395E", AccentSuccess: "#118A66", AccentWarning: "#A66A38", AccentError: "#D42E4C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"great-wave-dark":       {Name: "Great Wave [dark]", TextPrimary: "#DCD7BA", TextSecondary: "#C8C093", TextTertiary: "#727169", BackgroundPrimary: "#1F1F28", BackgroundSecondary: "#2A2A37", BackgroundDots: "#363646", BackgroundModal: "rgba(31, 31, 40, 0.9)", BorderPrimary: "#54546D", BorderSecondary: "#363646", AccentPrimary: "#7E9CD8", AccentSuccess: "#98BB6C", AccentWarning: "#E6C384", AccentError: "#E82424", Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"great-wave-light":      {Name: "Great Wave [light]", TextPrimary: "#45403D", TextSecondary: "#54544F", TextTertiary: "#8A8980", BackgroundPrimary: "#F2ECBC", BackgroundSecondary: "#EDE6B0", BackgroundDots: "#E0D8A0", BackgroundModal: "rgba(242, 236, 188, 0.92)", BorderPrimary: "#D9D0A0", BorderSecondary: "#C3B98A", AccentPrimary: "#4D699B", AccentSuccess: "#6F894E", AccentWarning: "#A16D00", AccentError: "#C84053", Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"zen-ember-dark":        {Name: "Zen Ember [dark]", TextPrimary: "#DCDCCC", TextSecondary: "#C0BC9C", TextTertiary: "#8F8F7F", BackgroundPrimary: "#3F3F3F", BackgroundSecondary: "#4A4A4A", BackgroundDots: "#565656", BackgroundModal: "rgba(63, 63, 63, 0.9)", BorderPrimary: "#5F5F5F", BorderSecondary: "#4F4F4F", AccentPrimary: "#DFAF8F", AccentSuccess: "#7F9F7F", AccentWarning: "#E0CF9F", AccentError: "#CC9393", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"zen-ember-light":       {Name: "Zen Ember [light]", TextPrimary: "#3F3F3F", TextSecondary: "#54544A", TextTertiary: "#77776A", BackgroundPrimary: "#F5F5EE", BackgroundSecondary: "#EDEDE2", BackgroundDots: "#E0E0D2", BackgroundModal: "rgba(245, 245, 238, 0.92)", BorderPrimary: "#DCDCCC", BorderSecondary: "#C4C4B0", AccentPrimary: "#96602E", AccentSuccess: "#4F6E4F", AccentWarning: "#8A7100", AccentError: "#A33A3A", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"tomorrow-dusk-dark":    {Name: "Tomorrow Dusk [dark]", TextPrimary: "#C5C8C6", TextSecondary: "#B4B7B4", TextTertiary: "#969896", BackgroundPrimary: "#1D1F21", BackgroundSecondary: "#282A2E", BackgroundDots: "#373B41", BackgroundModal: "rgba(29, 31, 33, 0.9)", BorderPrimary: "#373B41", BorderSecondary: "#282A2E", AccentPrimary: "#81A2BE", AccentSuccess: "#B5BD68", AccentWarning: "#F0C674", AccentError: "#CC6666", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"tomorrow-dusk-light":   {Name: "Tomorrow Dusk [light]", TextPrimary: "#4D4D4C", TextSecondary: "#5A5A58", TextTertiary: "#8E908C", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#EFEFEF", BackgroundDots: "#E0E0E0", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#D6D6D6", BorderSecondary: "#BFBFBF", AccentPrimary: "#4271AE", AccentSuccess: "#718C00", AccentWarning: "#8A6D00", AccentError: "#C82829", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"commit-grey-dark":      {Name: "Commit Grey [dark]", TextPrimary: "#C9D1D9", TextSecondary: "#B1BAC4", TextTertiary: "#8B949E", BackgroundPrimary: "#0D1117", BackgroundSecondary: "#161B22", BackgroundDots: "#21262D", BackgroundModal: "rgba(13, 17, 23, 0.9)", BorderPrimary: "#30363D", BorderSecondary: "#21262D", AccentPrimary: "#58A6FF", AccentSuccess: "#3FB950", AccentWarning: "#D29922", AccentError: "#F85149", Character: "terminal"},
		"commit-grey-light":     {Name: "Commit Grey [light]", TextPrimary: "#24292F", TextSecondary: "#424A53", TextTertiary: "#6E7781", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#F6F8FA", BackgroundDots: "#EAEEF2", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#D0D7DE", BorderSecondary: "#AFB8C1", AccentPrimary: "#0969DA", AccentSuccess: "#1A7F37", AccentWarning: "#9A6700", AccentError: "#CF222E", Character: "terminal"},
		"editor-default-dark":   {Name: "Editor Default [dark]", TextPrimary: "#D4D4D4", TextSecondary: "#BBBBBB", TextTertiary: "#858585", BackgroundPrimary: "#1E1E1E", BackgroundSecondary: "#252526", BackgroundDots: "#2D2D30", BackgroundModal: "rgba(30, 30, 30, 0.9)", BorderPrimary: "#3C3C3C", BorderSecondary: "#2D2D30", AccentPrimary: "#569CD6", AccentSuccess: "#6A9955", AccentWarning: "#D7BA7D", AccentError: "#F14C4C", Character: "terminal"},
		"editor-default-light":  {Name: "Editor Default [light]", TextPrimary: "#1E1E1E", TextSecondary: "#3B3B3B", TextTertiary: "#6E6E6E", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#F3F3F3", BackgroundDots: "#E7E7E7", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#DDDDDD", BorderSecondary: "#C8C8C8", AccentPrimary: "#0000C0", AccentSuccess: "#3B7A20", AccentWarning: "#8A6A00", AccentError: "#CD3131", Character: "terminal"},
		"bamboo-panda-dark":     {Name: "Bamboo Panda [dark]", TextPrimary: "#E6E6E6", TextSecondary: "#BBBBBB", TextTertiary: "#757575", BackgroundPrimary: "#292A2B", BackgroundSecondary: "#313234", BackgroundDots: "#3B3C3F", BackgroundModal: "rgba(41, 42, 43, 0.9)", BorderPrimary: "#42444A", BorderSecondary: "#34353A", AccentPrimary: "#19F9D8", AccentSuccess: "#19F9D8", AccentWarning: "#FFB86C", AccentError: "#FF4B82", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"bamboo-panda-light":    {Name: "Bamboo Panda [light]", TextPrimary: "#2A2B2C", TextSecondary: "#44454A", TextTertiary: "#6F7075", BackgroundPrimary: "#FBFBFC", BackgroundSecondary: "#F1F2F4", BackgroundDots: "#E5E6E9", BackgroundModal: "rgba(251, 251, 252, 0.92)", BorderPrimary: "#DEDFE3", BorderSecondary: "#C6C8CE", AccentPrimary: "#00897B", AccentSuccess: "#00897B", AccentWarning: "#B25E00", AccentError: "#D81B60", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"violet-shades-dark":    {Name: "Violet Shades [dark]", TextPrimary: "#FFFFFF", TextSecondary: "#B9BFEA", TextTertiary: "#7E82B8", BackgroundPrimary: "#2D2B55", BackgroundSecondary: "#36347A", BackgroundDots: "#403D8C", BackgroundModal: "rgba(45, 43, 85, 0.9)", BorderPrimary: "#4D4A9E", BorderSecondary: "#3B3877", AccentPrimary: "#FAD000", AccentSuccess: "#9EFFFF", AccentWarning: "#FF9D00", AccentError: "#EC3A37", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"violet-shades-light":   {Name: "Violet Shades [light]", TextPrimary: "#2D2B55", TextSecondary: "#413E77", TextTertiary: "#63609B", BackgroundPrimary: "#FBFAFF", BackgroundSecondary: "#F1EFFC", BackgroundDots: "#E5E1F7", BackgroundModal: "rgba(251, 250, 255, 0.92)", BorderPrimary: "#DED9F2", BorderSecondary: "#C4BDE4", AccentPrimary: "#8A6A00", AccentSuccess: "#0E7490", AccentWarning: "#B06A00", AccentError: "#C0272D", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"andromeda-drift-dark":  {Name: "Andromeda Drift [dark]", TextPrimary: "#D5CED9", TextSecondary: "#B0A8B8", TextTertiary: "#746F77", BackgroundPrimary: "#23262E", BackgroundSecondary: "#2B2E36", BackgroundDots: "#343842", BackgroundModal: "rgba(35, 38, 46, 0.9)", BorderPrimary: "#3C404B", BorderSecondary: "#2E323B", AccentPrimary: "#00E8C6", AccentSuccess: "#96E072", AccentWarning: "#FFE66D", AccentError: "#FC644D", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"andromeda-drift-light": {Name: "Andromeda Drift [light]", TextPrimary: "#2B2E36", TextSecondary: "#43474F", TextTertiary: "#6C7079", BackgroundPrimary: "#FAFAFB", BackgroundSecondary: "#F0F1F3", BackgroundDots: "#E4E5E8", BackgroundModal: "rgba(250, 250, 251, 0.92)", BorderPrimary: "#DDDEE2", BorderSecondary: "#C5C7CC", AccentPrimary: "#00796B", AccentSuccess: "#4C7A1E", AccentWarning: "#9A7A00", AccentError: "#D0402C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"fox-night-dark":        {Name: "Fox Night [dark]", TextPrimary: "#CDCECF", TextSecondary: "#AEAFB0", TextTertiary: "#71839B", BackgroundPrimary: "#192330", BackgroundSecondary: "#212E3F", BackgroundDots: "#29394F", BackgroundModal: "rgba(25, 35, 48, 0.9)", BorderPrimary: "#39506D", BorderSecondary: "#29394F", AccentPrimary: "#719CD6", AccentSuccess: "#81B29A", AccentWarning: "#DBC074", AccentError: "#C94F6D", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"fox-night-light":       {Name: "Fox Night [light]", TextPrimary: "#2B3B4E", TextSecondary: "#3D4F63", TextTertiary: "#63768C", BackgroundPrimary: "#F8FAFC", BackgroundSecondary: "#EDF1F5", BackgroundDots: "#E1E7ED", BackgroundModal: "rgba(248, 250, 252, 0.92)", BorderPrimary: "#D8E0E8", BorderSecondary: "#BECAD6", AccentPrimary: "#2A6BB5", AccentSuccess: "#3E7A5E", AccentWarning: "#8F6D00", AccentError: "#B03A56", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"hermetic-teal-dark":    {Name: "Hermetic Teal [dark]", TextPrimary: "#E4F0FB", TextSecondary: "#A6ACCD", TextTertiary: "#767C9D", BackgroundPrimary: "#1B1E28", BackgroundSecondary: "#252B37", BackgroundDots: "#2F3545", BackgroundModal: "rgba(27, 30, 40, 0.9)", BorderPrimary: "#3B4252", BorderSecondary: "#2C3241", AccentPrimary: "#5DE4C7", AccentSuccess: "#5FB3A1", AccentWarning: "#FFFAC2", AccentError: "#D0679D", Character: "glass"},
		"hermetic-teal-light":   {Name: "Hermetic Teal [light]", TextPrimary: "#242637", TextSecondary: "#3B3F55", TextTertiary: "#6A6F8A", BackgroundPrimary: "#FBFBFE", BackgroundSecondary: "#F1F2F8", BackgroundDots: "#E5E7F0", BackgroundModal: "rgba(251, 251, 254, 0.92)", BorderPrimary: "#DFE1EC", BorderSecondary: "#C6C9DA", AccentPrimary: "#00796B", AccentSuccess: "#2F7A6C", AccentWarning: "#8A7A00", AccentError: "#B03C74", Character: "glass"},
		"velocity-ink-dark":     {Name: "Velocity Ink [dark]", TextPrimary: "#DBD7CA", TextSecondary: "#BEB9A6", TextTertiary: "#758575", BackgroundPrimary: "#121212", BackgroundSecondary: "#1B1B1B", BackgroundDots: "#252525", BackgroundModal: "rgba(18, 18, 18, 0.9)", BorderPrimary: "#333333", BorderSecondary: "#252525", AccentPrimary: "#4D9375", AccentSuccess: "#80A665", AccentWarning: "#E6CC77", AccentError: "#CB7676", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"velocity-ink-light":    {Name: "Velocity Ink [light]", TextPrimary: "#393A34", TextSecondary: "#4C4F44", TextTertiary: "#7A7B71", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#F5F5F2", BackgroundDots: "#E9E9E4", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#E0E0DA", BorderSecondary: "#C7C7C0", AccentPrimary: "#1E754F", AccentSuccess: "#5E7A34", AccentWarning: "#8A6A00", AccentError: "#AB5959", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"moonlit-steel-dark":    {Name: "Moonlit Steel [dark]", TextPrimary: "#C8D3F5", TextSecondary: "#A9B8E8", TextTertiary: "#7A88CF", BackgroundPrimary: "#212337", BackgroundSecondary: "#2A2C42", BackgroundDots: "#343650", BackgroundModal: "rgba(33, 35, 55, 0.9)", BorderPrimary: "#3E4162", BorderSecondary: "#2E304A", AccentPrimary: "#82AAFF", AccentSuccess: "#C3E88D", AccentWarning: "#FFC777", AccentError: "#FF757F", Character: "frost"},
		"moonlit-steel-light":   {Name: "Moonlit Steel [light]", TextPrimary: "#2E3050", TextSecondary: "#414468", TextTertiary: "#6A6E96", BackgroundPrimary: "#FAFAFE", BackgroundSecondary: "#F0F1F8", BackgroundDots: "#E4E6F1", BackgroundModal: "rgba(250, 250, 254, 0.92)", BorderPrimary: "#DEE0EE", BorderSecondary: "#C5C8DD", AccentPrimary: "#3A5CCC", AccentSuccess: "#5C8A1E", AccentWarning: "#A06D00", AccentError: "#C4404C", Character: "frost"},
		"vivid-hyper-dark":      {Name: "Vivid Hyper [dark]", TextPrimary: "#EFF0EB", TextSecondary: "#C7C9C2", TextTertiary: "#78787E", BackgroundPrimary: "#282A36", BackgroundSecondary: "#31333F", BackgroundDots: "#3B3D4A", BackgroundModal: "rgba(40, 42, 54, 0.9)", BorderPrimary: "#434552", BorderSecondary: "#34363F", AccentPrimary: "#57C7FF", AccentSuccess: "#5AF78E", AccentWarning: "#F3F99D", AccentError: "#FF5C57", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"vivid-hyper-light":     {Name: "Vivid Hyper [light]", TextPrimary: "#2B2D3A", TextSecondary: "#43465A", TextTertiary: "#6E7186", BackgroundPrimary: "#FBFBFC", BackgroundSecondary: "#F1F2F5", BackgroundDots: "#E5E6EA", BackgroundModal: "rgba(251, 251, 252, 0.92)", BorderPrimary: "#DEDFE5", BorderSecondary: "#C6C8D1", AccentPrimary: "#0369A1", AccentSuccess: "#1E7A3E", AccentWarning: "#7A7500", AccentError: "#D0342C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"cosmic-editor-dark":    {Name: "Cosmic Editor [dark]", TextPrimary: "#B2B2B2", TextSecondary: "#A3A3A3", TextTertiary: "#5D4D7A", BackgroundPrimary: "#292B2E", BackgroundSecondary: "#34323E", BackgroundDots: "#3E3A4C", BackgroundModal: "rgba(41, 43, 46, 0.9)", BorderPrimary: "#5D4D7A", BorderSecondary: "#453E58", AccentPrimary: "#BC6EC5", AccentSuccess: "#67B11D", AccentWarning: "#B1951D", AccentError: "#F2241F", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"cosmic-editor-light":   {Name: "Cosmic Editor [light]", TextPrimary: "#655370", TextSecondary: "#544A62", TextTertiary: "#8A7A96", BackgroundPrimary: "#FBF8EF", BackgroundSecondary: "#F3EFE2", BackgroundDots: "#E8E2D2", BackgroundModal: "rgba(251, 248, 239, 0.92)", BorderPrimary: "#DEDAC8", BorderSecondary: "#C6C1AE", AccentPrimary: "#6C3163", AccentSuccess: "#42815B", AccentWarning: "#8A6300", AccentError: "#B1231F", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"iceberg-drift-dark":    {Name: "Iceberg Drift [dark]", TextPrimary: "#C6C8D1", TextSecondary: "#A3A8B8", TextTertiary: "#6B7089", BackgroundPrimary: "#161821", BackgroundSecondary: "#1E2132", BackgroundDots: "#272B3E", BackgroundModal: "rgba(22, 24, 33, 0.9)", BorderPrimary: "#3A3F55", BorderSecondary: "#272B3E", AccentPrimary: "#84A0C6", AccentSuccess: "#B4BE82", AccentWarning: "#E2A478", AccentError: "#E27878", Character: "glass"},
		"iceberg-drift-light":   {Name: "Iceberg Drift [light]", TextPrimary: "#33374C", TextSecondary: "#454B66", TextTertiary: "#6B7089", BackgroundPrimary: "#E8E9EC", BackgroundSecondary: "#DFE1E6", BackgroundDots: "#D2D4DC", BackgroundModal: "rgba(232, 233, 236, 0.92)", BorderPrimary: "#CBCDD6", BorderSecondary: "#B4B7C4", AccentPrimary: "#2D539E", AccentSuccess: "#668E3D", AccentWarning: "#976100", AccentError: "#CC517A", Character: "glass"},
		/*
		 * Eight palettes people already know by name.
		 *
		 * The other seventy-four families are this project's own. These are not:
		 * they are the colour schemes editors and terminals have shared for
		 * years, and they are here because a reader arriving at the theme list
		 * looks for the one they already use everywhere else. The hex values are
		 * the published ones; only the mapping onto nextDash's thirteen slots is
		 * a choice made here.
		 *
		 * Named descriptively rather than by trademark. "Nord" and "Dracula" are
		 * projects with names of their own, and shipping a theme under someone
		 * else's name is a claim about them that this cannot make.
		 */
		"polar-night-dark":       {Name: "Polar Night [dark]", TextPrimary: "#ECEFF4", TextSecondary: "#D8DEE9", TextTertiary: "#8FBCBB", BackgroundPrimary: "#2E3440", BackgroundSecondary: "#3B4252", BackgroundDots: "#434C5E", BackgroundModal: "rgba(46, 52, 64, 0.9)", BorderPrimary: "#4C566A", BorderSecondary: "#434C5E", AccentPrimary: "#88C0D0", AccentSuccess: "#A3BE8C", AccentWarning: "#EBCB8B", AccentError: "#BF616A", Character: "frost"},
		"polar-night-light":      {Name: "Polar Night [light]", TextPrimary: "#2E3440", TextSecondary: "#3B4252", TextTertiary: "#4C566A", BackgroundPrimary: "#ECEFF4", BackgroundSecondary: "#E5E9F0", BackgroundDots: "#D8DEE9", BackgroundModal: "rgba(236, 239, 244, 0.92)", BorderPrimary: "#D8DEE9", BorderSecondary: "#C2CBD9", AccentPrimary: "#5E81AC", AccentSuccess: "#4F7A3F", AccentWarning: "#A67C1A", AccentError: "#BF616A", Character: "frost"},
		"retro-groove-dark":      {Name: "Retro Groove [dark]", TextPrimary: "#EBDBB2", TextSecondary: "#D5C4A1", TextTertiary: "#A89984", BackgroundPrimary: "#282828", BackgroundSecondary: "#3C3836", BackgroundDots: "#504945", BackgroundModal: "rgba(40, 40, 40, 0.9)", BorderPrimary: "#504945", BorderSecondary: "#3C3836", AccentPrimary: "#FABD2F", AccentSuccess: "#B8BB26", AccentWarning: "#FE8019", AccentError: "#FB4934", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"retro-groove-light":     {Name: "Retro Groove [light]", TextPrimary: "#3C3836", TextSecondary: "#504945", TextTertiary: "#7C6F64", BackgroundPrimary: "#FBF1C7", BackgroundSecondary: "#F2E5BC", BackgroundDots: "#EBDBB2", BackgroundModal: "rgba(251, 241, 199, 0.92)", BorderPrimary: "#D5C4A1", BorderSecondary: "#BDAE93", AccentPrimary: "#B57614", AccentSuccess: "#79740E", AccentWarning: "#AF3A03", AccentError: "#9D0006", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"pastel-mountain-dark":   {Name: "Pastel Mountain [dark]", TextPrimary: "#CDD6F4", TextSecondary: "#BAC2DE", TextTertiary: "#A6ADC8", BackgroundPrimary: "#1E1E2E", BackgroundSecondary: "#313244", BackgroundDots: "#45475A", BackgroundModal: "rgba(30, 30, 46, 0.9)", BorderPrimary: "#45475A", BorderSecondary: "#313244", AccentPrimary: "#CBA6F7", AccentSuccess: "#A6E3A1", AccentWarning: "#F9E2AF", AccentError: "#F38BA8", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"pastel-mountain-light":  {Name: "Pastel Mountain [light]", TextPrimary: "#4C4F69", TextSecondary: "#5C5F77", TextTertiary: "#6C6F85", BackgroundPrimary: "#EFF1F5", BackgroundSecondary: "#E6E9EF", BackgroundDots: "#DCE0E8", BackgroundModal: "rgba(239, 241, 245, 0.92)", BorderPrimary: "#CCD0DA", BorderSecondary: "#BCC0CC", AccentPrimary: "#8839EF", AccentSuccess: "#40A02B", AccentWarning: "#DF8E1D", AccentError: "#D20F39", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"city-lights-dark":       {Name: "City Lights [dark]", TextPrimary: "#C0CAF5", TextSecondary: "#A9B1D6", TextTertiary: "#787C99", BackgroundPrimary: "#1A1B26", BackgroundSecondary: "#24283B", BackgroundDots: "#2F3549", BackgroundModal: "rgba(26, 27, 38, 0.9)", BorderPrimary: "#3B4261", BorderSecondary: "#292E42", AccentPrimary: "#7AA2F7", AccentSuccess: "#9ECE6A", AccentWarning: "#E0AF68", AccentError: "#F7768E", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"city-lights-light":      {Name: "City Lights [light]", TextPrimary: "#343B58", TextSecondary: "#41496B", TextTertiary: "#6C7086", BackgroundPrimary: "#E1E2E7", BackgroundSecondary: "#D5D6DB", BackgroundDots: "#C4C8DA", BackgroundModal: "rgba(225, 226, 231, 0.92)", BorderPrimary: "#C4C8DA", BorderSecondary: "#A8AECB", AccentPrimary: "#2E7DE9", AccentSuccess: "#587539", AccentWarning: "#8C6C3E", AccentError: "#C64343", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"rose-pine-dark":         {Name: "Rose Pine [dark]", TextPrimary: "#E0DEF4", TextSecondary: "#908CAA", TextTertiary: "#6E6A86", BackgroundPrimary: "#191724", BackgroundSecondary: "#1F1D2E", BackgroundDots: "#26233A", BackgroundModal: "rgba(25, 23, 36, 0.9)", BorderPrimary: "#403D52", BorderSecondary: "#26233A", AccentPrimary: "#C4A7E7", AccentSuccess: "#31748F", AccentWarning: "#F6C177", AccentError: "#EB6F92", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"rose-pine-light":        {Name: "Rose Pine [light]", TextPrimary: "#575279", TextSecondary: "#6E6A86", TextTertiary: "#797593", BackgroundPrimary: "#FAF4ED", BackgroundSecondary: "#FFFAF3", BackgroundDots: "#F2E9E1", BackgroundModal: "rgba(250, 244, 237, 0.92)", BorderPrimary: "#DFDAD9", BorderSecondary: "#CECACD", AccentPrimary: "#907AA9", AccentSuccess: "#286983", AccentWarning: "#EA9D34", AccentError: "#B4637A", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"forest-everglade-dark":  {Name: "Forest Everglade [dark]", TextPrimary: "#D3C6AA", TextSecondary: "#A7C080", TextTertiary: "#859289", BackgroundPrimary: "#2D353B", BackgroundSecondary: "#343F44", BackgroundDots: "#3D484D", BackgroundModal: "rgba(45, 53, 59, 0.9)", BorderPrimary: "#475258", BorderSecondary: "#3D484D", AccentPrimary: "#7FBBB3", AccentSuccess: "#A7C080", AccentWarning: "#DBBC7F", AccentError: "#E67E80", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"forest-everglade-light": {Name: "Forest Everglade [light]", TextPrimary: "#5C6A72", TextSecondary: "#4F585E", TextTertiary: "#829181", BackgroundPrimary: "#FDF6E3", BackgroundSecondary: "#F4F0D9", BackgroundDots: "#EFEBD4", BackgroundModal: "rgba(253, 246, 227, 0.92)", BorderPrimary: "#E0DCC7", BorderSecondary: "#D8D3BA", AccentPrimary: "#3A94C5", AccentSuccess: "#8DA101", AccentWarning: "#DFA000", AccentError: "#F85552", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"solar-flats-dark":       {Name: "Solar Flats [dark]", TextPrimary: "#93A1A1", TextSecondary: "#839496", TextTertiary: "#657B83", BackgroundPrimary: "#002B36", BackgroundSecondary: "#073642", BackgroundDots: "#0A4552", BackgroundModal: "rgba(0, 43, 54, 0.9)", BorderPrimary: "#0A4552", BorderSecondary: "#073642", AccentPrimary: "#268BD2", AccentSuccess: "#859900", AccentWarning: "#B58900", AccentError: "#DC322F", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"solar-flats-light":      {Name: "Solar Flats [light]", TextPrimary: "#586E75", TextSecondary: "#657B83", TextTertiary: "#93A1A1", BackgroundPrimary: "#FDF6E3", BackgroundSecondary: "#EEE8D5", BackgroundDots: "#E4DCC6", BackgroundModal: "rgba(253, 246, 227, 0.92)", BorderPrimary: "#E4DCC6", BorderSecondary: "#D6CDB4", AccentPrimary: "#268BD2", AccentSuccess: "#657B00", AccentWarning: "#93700A", AccentError: "#DC322F", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"vampire-castle-dark":    {Name: "Vampire Castle [dark]", TextPrimary: "#F8F8F2", TextSecondary: "#BFBFD9", TextTertiary: "#6272A4", BackgroundPrimary: "#282A36", BackgroundSecondary: "#343746", BackgroundDots: "#44475A", BackgroundModal: "rgba(40, 42, 54, 0.9)", BorderPrimary: "#44475A", BorderSecondary: "#343746", AccentPrimary: "#BD93F9", AccentSuccess: "#50FA7B", AccentWarning: "#F1FA8C", AccentError: "#FF5555", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"vampire-castle-light":   {Name: "Vampire Castle [light]", TextPrimary: "#282A36", TextSecondary: "#3C3F51", TextTertiary: "#6272A4", BackgroundPrimary: "#F8F8F2", BackgroundSecondary: "#EFEFE8", BackgroundDots: "#E2E2DA", BackgroundModal: "rgba(248, 248, 242, 0.92)", BorderPrimary: "#DEDEDA", BorderSecondary: "#C8C8C2", AccentPrimary: "#7A3FBF", AccentSuccess: "#1B7F3B", AccentWarning: "#8A6D00", AccentError: "#C62828", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"cherry-graphite-dark":   {Name: "Cherry Graphite [dark]", TextPrimary: "#F3F4F6", TextSecondary: "#D1D5DB", TextTertiary: "#9CA3AF", BackgroundPrimary: "#111318", BackgroundSecondary: "#1B1F2A", BackgroundDots: "#2A1E2C", BackgroundModal: "rgba(17, 19, 24, 0.85)", BorderPrimary: "#3A2E3F", BorderSecondary: "#2C2532", AccentPrimary: "#F472B6", AccentSuccess: "#34D399", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "brushed"},
		"cherry-graphite-light":  {Name: "Cherry Graphite [light]", TextPrimary: "#1F2937", TextSecondary: "#4B5563", TextTertiary: "#6B7280", BackgroundPrimary: "#FBFBFC", BackgroundSecondary: "#F3F4F6", BackgroundDots: "#F5E8EE", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#E5E7EB", BorderSecondary: "#D1D5DB", AccentPrimary: "#BE185D", AccentSuccess: "#059669", AccentWarning: "#D97706", AccentError: "#BE123C", Character: "brushed"},
		"desert-sand-dark":       {Name: "Desert Sand [dark]", TextPrimary: "#FDE68A", TextSecondary: "#FCD34D", TextTertiary: "#D6A96C", BackgroundPrimary: "#1A120B", BackgroundSecondary: "#2B1F14", BackgroundDots: "#3A2A1C", BackgroundModal: "rgba(26, 18, 11, 0.84)", BorderPrimary: "#5A3E26", BorderSecondary: "#3E2B1C", AccentPrimary: "#FBBF24", AccentSuccess: "#86EFAC", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"desert-sand-light":      {Name: "Desert Sand [light]", TextPrimary: "#3F2D1D", TextSecondary: "#6B4C2A", TextTertiary: "#8B6A42", BackgroundPrimary: "#FFF8ED", BackgroundSecondary: "#FDEFD8", BackgroundDots: "#F3E2C2", BackgroundModal: "rgba(255, 248, 237, 0.9)", BorderPrimary: "#E8CFAD", BorderSecondary: "#E2BE8E", AccentPrimary: "#B45309", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"forest-moss-dark":       {Name: "Forest Moss [dark]", TextPrimary: "#DCFCE7", TextSecondary: "#86EFAC", TextTertiary: "#4ADE80", BackgroundPrimary: "#0E1712", BackgroundSecondary: "#142119", BackgroundDots: "#1B2F22", BackgroundModal: "rgba(14, 23, 18, 0.84)", BorderPrimary: "#2E4A37", BorderSecondary: "#22372A", AccentPrimary: "#4ADE80", AccentSuccess: "#22C55E", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"forest-moss-light":      {Name: "Forest Moss [light]", TextPrimary: "#1B4332", TextSecondary: "#2D6A4F", TextTertiary: "#40916C", BackgroundPrimary: "#F4FFF8", BackgroundSecondary: "#E8F5EC", BackgroundDots: "#D8EEDC", BackgroundModal: "rgba(244, 255, 248, 0.9)", BorderPrimary: "#B7D7C2", BorderSecondary: "#9CCCB0", AccentPrimary: "#15803D", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"lavender-mist-dark":     {Name: "Lavender Mist [dark]", TextPrimary: "#F5F3FF", TextSecondary: "#DDD6FE", TextTertiary: "#C4B5FD", BackgroundPrimary: "#151224", BackgroundSecondary: "#1F1A34", BackgroundDots: "#2A2350", BackgroundModal: "rgba(21, 18, 36, 0.86)", BorderPrimary: "#4C3F73", BorderSecondary: "#362B55", AccentPrimary: "#A5B4FC", AccentSuccess: "#34D399", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "glass"},
		"lavender-mist-light":    {Name: "Lavender Mist [light]", TextPrimary: "#312E81", TextSecondary: "#4338CA", TextTertiary: "#6366F1", BackgroundPrimary: "#FAF9FF", BackgroundSecondary: "#F1EEFF", BackgroundDots: "#E8E2FF", BackgroundModal: "rgba(250, 249, 255, 0.9)", BorderPrimary: "#D7CCFF", BorderSecondary: "#C4B5FD", AccentPrimary: "#4F46E5", AccentSuccess: "#059669", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "glass"},
		"midnight-neon-dark":     {Name: "Midnight Neon [dark]", TextPrimary: "#E0F2FE", TextSecondary: "#93C5FD", TextTertiary: "#60A5FA", BackgroundPrimary: "#04050A", BackgroundSecondary: "#0B1020", BackgroundDots: "#111A34", BackgroundModal: "rgba(4, 5, 10, 0.86)", BorderPrimary: "#1E3A8A", BorderSecondary: "#172554", AccentPrimary: "#60A5FA", AccentSuccess: "#22D3EE", AccentWarning: "#F59E0B", AccentError: "#F43F5E", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"midnight-neon-light":    {Name: "Midnight Neon [light]", TextPrimary: "#0F172A", TextSecondary: "#1E3A8A", TextTertiary: "#334155", BackgroundPrimary: "#F7FAFF", BackgroundSecondary: "#ECF3FF", BackgroundDots: "#DCE8FF", BackgroundModal: "rgba(247, 250, 255, 0.9)", BorderPrimary: "#BFDBFE", BorderSecondary: "#93C5FD", AccentPrimary: "#1D4ED8", AccentSuccess: "#0891B2", AccentWarning: "#D97706", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"neon-grid-dark":         {Name: "Neon Grid [dark]", TextPrimary: "#E0E0E0", TextSecondary: "#00FFFF", TextTertiary: "#FF00FF", BackgroundPrimary: "#121212", BackgroundSecondary: "#1A1A1A", BackgroundDots: "#00FFFF40", BackgroundModal: "rgba(0, 0, 0, 0.9)", BorderPrimary: "#00FFFF", BorderSecondary: "#FF00FF", AccentPrimary: "#22D3EE", AccentSuccess: "#00FF00", AccentWarning: "#FFC000", AccentError: "#FF3333", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"neon-grid-light":        {Name: "Neon Grid [light]", TextPrimary: "#171717", TextSecondary: "#0891B2", TextTertiary: "#C026D3", BackgroundPrimary: "#FAFAFA", BackgroundSecondary: "#F0F0F0", BackgroundDots: "#00FFFF26", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#06B6D4", BorderSecondary: "#D946EF", AccentPrimary: "#0891B2", AccentSuccess: "#059669", AccentWarning: "#D97706", AccentError: "#DC2626", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"glacier-mint-dark":      {Name: "Glacier Mint [dark]", TextPrimary: "#F0FDFA", TextSecondary: "#5EEAD4", TextTertiary: "#67E8F9", BackgroundPrimary: "#060A10", BackgroundSecondary: "#0C1520", BackgroundDots: "#0F2847", BackgroundModal: "rgba(6, 10, 16, 0.9)", BorderPrimary: "#2DD4BF", BorderSecondary: "#14B8A6", AccentPrimary: "#5EEAD4", AccentSuccess: "#34D399", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "glass"},
		"glacier-mint-light":     {Name: "Glacier Mint [light]", TextPrimary: "#134E4A", TextSecondary: "#0F766E", TextTertiary: "#0D9488", BackgroundPrimary: "#F6FFFE", BackgroundSecondary: "#ECFEFF", BackgroundDots: "#CCFBF1", BackgroundModal: "rgba(246, 255, 254, 0.92)", BorderPrimary: "#99F6E4", BorderSecondary: "#5EEAD4", AccentPrimary: "#0F766E", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "glass"},
		"kelp-drift-dark":        {Name: "Kelp Drift [dark]", TextPrimary: "#D1FAE5", TextSecondary: "#86EFAC", TextTertiary: "#5C8570", BackgroundPrimary: "#0C120F", BackgroundSecondary: "#141F19", BackgroundDots: "#1A2E24", BackgroundModal: "rgba(12, 18, 15, 0.88)", BorderPrimary: "#2E503D", BorderSecondary: "#1F3D2E", AccentPrimary: "#6EE7B7", AccentSuccess: "#22C55E", AccentWarning: "#EAB308", AccentError: "#F87171", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"kelp-drift-light":       {Name: "Kelp Drift [light]", TextPrimary: "#14532D", TextSecondary: "#166534", TextTertiary: "#3D5A45", BackgroundPrimary: "#F5FBF7", BackgroundSecondary: "#E8F5EC", BackgroundDots: "#DCFCE7", BackgroundModal: "rgba(245, 251, 247, 0.92)", BorderPrimary: "#BBF7D0", BorderSecondary: "#86EFAC", AccentPrimary: "#15803D", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#B91C1C", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"mulberry-silk-dark":     {Name: "Mulberry Silk [dark]", TextPrimary: "#F5F3FF", TextSecondary: "#E9D5FF", TextTertiary: "#9D7CCF", BackgroundPrimary: "#140816", BackgroundSecondary: "#1E0F24", BackgroundDots: "#2A1A38", BackgroundModal: "rgba(20, 8, 22, 0.88)", BorderPrimary: "#6B21A8", BorderSecondary: "#4C1D95", AccentPrimary: "#C084FC", AccentSuccess: "#34D399", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"mulberry-silk-light":    {Name: "Mulberry Silk [light]", TextPrimary: "#4C1D95", TextSecondary: "#6B21A8", TextTertiary: "#7C3AED", BackgroundPrimary: "#FDF8FF", BackgroundSecondary: "#FAF5FF", BackgroundDots: "#F3E8FF", BackgroundModal: "rgba(253, 248, 255, 0.92)", BorderPrimary: "#E9D5FF", BorderSecondary: "#DDD6FE", AccentPrimary: "#7E22CE", AccentSuccess: "#059669", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"rusted-rail-dark":       {Name: "Rusted Rail [dark]", TextPrimary: "#FEF3C7", TextSecondary: "#FDBA74", TextTertiary: "#B45309", BackgroundPrimary: "#120C0A", BackgroundSecondary: "#1C1410", BackgroundDots: "#3D2418", BackgroundModal: "rgba(18, 12, 10, 0.88)", BorderPrimary: "#9A3412", BorderSecondary: "#7C2D12", AccentPrimary: "#F97316", AccentSuccess: "#4ADE80", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "brushed"},
		"rusted-rail-light":      {Name: "Rusted Rail [light]", TextPrimary: "#431407", TextSecondary: "#7C2D12", TextTertiary: "#9A3412", BackgroundPrimary: "#FFFAF5", BackgroundSecondary: "#FFF1E6", BackgroundDots: "#FFEDD5", BackgroundModal: "rgba(255, 250, 245, 0.92)", BorderPrimary: "#FDBA74", BorderSecondary: "#FB923C", AccentPrimary: "#9A3412", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "brushed"},
		"steel-dawn-dark":        {Name: "Steel Dawn [dark]", TextPrimary: "#E2E8F0", TextSecondary: "#94A3B8", TextTertiary: "#64748B", BackgroundPrimary: "#0B0F14", BackgroundSecondary: "#121922", BackgroundDots: "#1A2332", BackgroundModal: "rgba(11, 15, 20, 0.88)", BorderPrimary: "#3D4F5F", BorderSecondary: "#2A3542", AccentPrimary: "#7DD3FC", AccentSuccess: "#2DD4BF", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "frost"},
		"steel-dawn-light":       {Name: "Steel Dawn [light]", TextPrimary: "#1E293B", TextSecondary: "#475569", TextTertiary: "#64748B", BackgroundPrimary: "#F4F6F8", BackgroundSecondary: "#EEF2F6", BackgroundDots: "#DDE4ED", BackgroundModal: "rgba(244, 246, 248, 0.92)", BorderPrimary: "#CBD5E1", BorderSecondary: "#94A3B8", AccentPrimary: "#0369A1", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "frost"},
		"nordic-frost-dark":      {Name: "Nordic Frost [dark]", TextPrimary: "#E2E8F0", TextSecondary: "#CBD5E1", TextTertiary: "#94A3B8", BackgroundPrimary: "#0A1118", BackgroundSecondary: "#111C28", BackgroundDots: "#1B2C3D", BackgroundModal: "rgba(10, 17, 24, 0.86)", BorderPrimary: "#334155", BorderSecondary: "#1E293B", AccentPrimary: "#88C0D0", AccentSuccess: "#22C55E", AccentWarning: "#F59E0B", AccentError: "#EF4444", Character: "frost"},
		"nordic-frost-light":     {Name: "Nordic Frost [light]", TextPrimary: "#0F172A", TextSecondary: "#334155", TextTertiary: "#64748B", BackgroundPrimary: "#F8FBFF", BackgroundSecondary: "#EDF2F7", BackgroundDots: "#E1E8F0", BackgroundModal: "rgba(248, 251, 255, 0.9)", BorderPrimary: "#CBD5E1", BorderSecondary: "#94A3B8", AccentPrimary: "#3B6E86", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "frost"},
		"ocean-depth-dark":       {Name: "Ocean Depth [dark]", TextPrimary: "#E0F2FE", TextSecondary: "#7DD3FC", TextTertiary: "#38BDF8", BackgroundPrimary: "#05131D", BackgroundSecondary: "#0A2433", BackgroundDots: "#12384D", BackgroundModal: "rgba(5, 19, 29, 0.86)", BorderPrimary: "#1D4ED8", BorderSecondary: "#1E3A8A", AccentPrimary: "#38BDF8", AccentSuccess: "#14B8A6", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"ocean-depth-light":      {Name: "Ocean Depth [light]", TextPrimary: "#0C4A6E", TextSecondary: "#0369A1", TextTertiary: "#0284C7", BackgroundPrimary: "#F3FBFF", BackgroundSecondary: "#E0F2FE", BackgroundDots: "#CFEFFF", BackgroundModal: "rgba(243, 251, 255, 0.9)", BorderPrimary: "#BAE6FD", BorderSecondary: "#7DD3FC", AccentPrimary: "#0369A1", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"paper-ink-dark":         {Name: "Paper Ink [dark]", TextPrimary: "#FAFAF9", TextSecondary: "#E7E5E4", TextTertiary: "#A8A29E", BackgroundPrimary: "#171717", BackgroundSecondary: "#262626", BackgroundDots: "#3F3F46", BackgroundModal: "rgba(23, 23, 23, 0.86)", BorderPrimary: "#525252", BorderSecondary: "#3F3F46", AccentPrimary: "#A8A29E", AccentSuccess: "#22C55E", AccentWarning: "#F59E0B", AccentError: "#EF4444", SurfaceGlow: -1, Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"paper-ink-light":        {Name: "Paper Ink [light]", TextPrimary: "#1C1917", TextSecondary: "#44403C", TextTertiary: "#78716C", BackgroundPrimary: "#FFFEFA", BackgroundSecondary: "#F5F5F4", BackgroundDots: "#E7E5E4", BackgroundModal: "rgba(255, 254, 250, 0.92)", BorderPrimary: "#D6D3D1", BorderSecondary: "#A8A29E", AccentPrimary: "#57534E", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", SurfaceGlow: -1, Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"retro-crt-dark":         {Name: "Retro CRT [dark]", TextPrimary: "#C7FFCC", TextSecondary: "#86EFAC", TextTertiary: "#4ADE80", BackgroundPrimary: "#030705", BackgroundSecondary: "#07140E", BackgroundDots: "#0B2118", BackgroundModal: "rgba(3, 7, 5, 0.88)", BorderPrimary: "#14532D", BorderSecondary: "#166534", AccentPrimary: "#4ADE80", AccentSuccess: "#22C55E", AccentWarning: "#EAB308", AccentError: "#F43F5E", Character: "terminal"},
		"retro-crt-light":        {Name: "Retro CRT [light]", TextPrimary: "#14532D", TextSecondary: "#166534", TextTertiary: "#15803D", BackgroundPrimary: "#F4FFF6", BackgroundSecondary: "#E8FEEB", BackgroundDots: "#D7F6DC", BackgroundModal: "rgba(244, 255, 246, 0.92)", BorderPrimary: "#A7F3D0", BorderSecondary: "#6EE7B7", AccentPrimary: "#15803D", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "terminal"},
		"arctic-cyan-dark":       {Name: "Arctic Cyan [dark]", TextPrimary: "#E0F7FF", TextSecondary: "#7DD3FC", TextTertiary: "#22D3EE", BackgroundPrimary: "#06141B", BackgroundSecondary: "#0C2430", BackgroundDots: "#133847", BackgroundModal: "rgba(6, 20, 27, 0.88)", BorderPrimary: "#0E7490", BorderSecondary: "#155E75", AccentPrimary: "#22D3EE", AccentSuccess: "#22C55E", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "glass"},
		"arctic-cyan-light":      {Name: "Arctic Cyan [light]", TextPrimary: "#0C4A6E", TextSecondary: "#0E7490", TextTertiary: "#0891B2", BackgroundPrimary: "#F2FCFF", BackgroundSecondary: "#E0F7FF", BackgroundDots: "#C8F0FF", BackgroundModal: "rgba(242, 252, 255, 0.92)", BorderPrimary: "#7DD3FC", BorderSecondary: "#22D3EE", AccentPrimary: "#0E7490", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "glass"},
		"copper-circuit-dark":    {Name: "Copper Circuit [dark]", TextPrimary: "#FEE2D5", TextSecondary: "#FDBA74", TextTertiary: "#FB923C", BackgroundPrimary: "#1A110E", BackgroundSecondary: "#281A14", BackgroundDots: "#3A241A", BackgroundModal: "rgba(26, 17, 14, 0.88)", BorderPrimary: "#C2410C", BorderSecondary: "#9A3412", AccentPrimary: "#FB923C", AccentSuccess: "#22D3EE", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "brushed"},
		"copper-circuit-light":   {Name: "Copper Circuit [light]", TextPrimary: "#7C2D12", TextSecondary: "#9A3412", TextTertiary: "#C2410C", BackgroundPrimary: "#FFF8F2", BackgroundSecondary: "#FEEAD8", BackgroundDots: "#FCD9BD", BackgroundModal: "rgba(255, 248, 242, 0.92)", BorderPrimary: "#FDBA74", BorderSecondary: "#FB923C", AccentPrimary: "#C2410C", AccentSuccess: "#0E7490", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "brushed"},
		"coral-reef-dark":        {Name: "Coral Reef [dark]", TextPrimary: "#FFE4E6", TextSecondary: "#FDA4AF", TextTertiary: "#FB7185", BackgroundPrimary: "#151C24", BackgroundSecondary: "#1E2B35", BackgroundDots: "#28404D", BackgroundModal: "rgba(21, 28, 36, 0.88)", BorderPrimary: "#0F766E", BorderSecondary: "#115E59", AccentPrimary: "#FB7185", AccentSuccess: "#14B8A6", AccentWarning: "#F59E0B", AccentError: "#F43F5E", Character: "enamel", SurfaceAlpha: 0.2},
		"coral-reef-light":       {Name: "Coral Reef [light]", TextPrimary: "#134E4A", TextSecondary: "#0F766E", TextTertiary: "#0D9488", BackgroundPrimary: "#F4FFFF", BackgroundSecondary: "#E6FFFB", BackgroundDots: "#CCFBF1", BackgroundModal: "rgba(244, 255, 255, 0.92)", BorderPrimary: "#99F6E4", BorderSecondary: "#5EEAD4", AccentPrimary: "#BE123C", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},
		"emerald-matrix-dark":    {Name: "Emerald Matrix [dark]", TextPrimary: "#D1FAE5", TextSecondary: "#6EE7B7", TextTertiary: "#34D399", BackgroundPrimary: "#06130D", BackgroundSecondary: "#0D1F16", BackgroundDots: "#143026", BackgroundModal: "rgba(6, 19, 13, 0.88)", BorderPrimary: "#047857", BorderSecondary: "#065F46", AccentPrimary: "#34D399", AccentSuccess: "#22C55E", AccentWarning: "#EAB308", AccentError: "#F87171", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"emerald-matrix-light":   {Name: "Emerald Matrix [light]", TextPrimary: "#064E3B", TextSecondary: "#065F46", TextTertiary: "#047857", BackgroundPrimary: "#F3FFF8", BackgroundSecondary: "#E8FCEF", BackgroundDots: "#CFF7DE", BackgroundModal: "rgba(243, 255, 248, 0.92)", BorderPrimary: "#86EFAC", BorderSecondary: "#4ADE80", AccentPrimary: "#047857", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"monochrome-mist-dark":   {Name: "Monochrome Mist [dark]", TextPrimary: "#F5F5F5", TextSecondary: "#D4D4D4", TextTertiary: "#A3A3A3", BackgroundPrimary: "#111111", BackgroundSecondary: "#1F1F1F", BackgroundDots: "#2E2E2E", BackgroundModal: "rgba(17, 17, 17, 0.88)", BorderPrimary: "#525252", BorderSecondary: "#3F3F46", AccentPrimary: "#A3A3A3", AccentSuccess: "#22C55E", AccentWarning: "#F59E0B", AccentError: "#EF4444", Character: "frost"},
		"monochrome-mist-light":  {Name: "Monochrome Mist [light]", TextPrimary: "#171717", TextSecondary: "#3F3F46", TextTertiary: "#525252", BackgroundPrimary: "#FCFCFC", BackgroundSecondary: "#F5F5F5", BackgroundDots: "#E5E5E5", BackgroundModal: "rgba(252, 252, 252, 0.92)", BorderPrimary: "#D4D4D4", BorderSecondary: "#A3A3A3", AccentPrimary: "#525252", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "frost"},
		"obsidian-gold-dark":     {Name: "Obsidian Gold [dark]", TextPrimary: "#FEF3C7", TextSecondary: "#FCD34D", TextTertiary: "#FBBF24", BackgroundPrimary: "#0B0B0D", BackgroundSecondary: "#15161B", BackgroundDots: "#252733", BackgroundModal: "rgba(11, 11, 13, 0.9)", BorderPrimary: "#A16207", BorderSecondary: "#854D0E", AccentPrimary: "#EAB308", AccentSuccess: "#34D399", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"obsidian-gold-light":    {Name: "Obsidian Gold [light]", TextPrimary: "#3F2A00", TextSecondary: "#713F12", TextTertiary: "#92400E", BackgroundPrimary: "#FFFCF5", BackgroundSecondary: "#FEF7E7", BackgroundDots: "#FDE7B8", BackgroundModal: "rgba(255, 252, 245, 0.92)", BorderPrimary: "#FCD34D", BorderSecondary: "#FBBF24", AccentPrimary: "#A16207", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"royal-amethyst-dark":    {Name: "Royal Amethyst [dark]", TextPrimary: "#F5F3FF", TextSecondary: "#E9D5FF", TextTertiary: "#C4B5FD", BackgroundPrimary: "#170E2B", BackgroundSecondary: "#23153F", BackgroundDots: "#321E59", BackgroundModal: "rgba(23, 14, 43, 0.88)", BorderPrimary: "#6D28D9", BorderSecondary: "#4C1D95", AccentPrimary: "#A78BFA", AccentSuccess: "#34D399", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"royal-amethyst-light":   {Name: "Royal Amethyst [light]", TextPrimary: "#312E81", TextSecondary: "#5B21B6", TextTertiary: "#6D28D9", BackgroundPrimary: "#FCFAFF", BackgroundSecondary: "#F5F0FF", BackgroundDots: "#EBDDFF", BackgroundModal: "rgba(252, 250, 255, 0.92)", BorderPrimary: "#D8B4FE", BorderSecondary: "#C4B5FD", AccentPrimary: "#6D28D9", AccentSuccess: "#059669", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"sakura-night-dark":      {Name: "Sakura Night [dark]", TextPrimary: "#FCE7F3", TextSecondary: "#F9A8D4", TextTertiary: "#F472B6", BackgroundPrimary: "#1A1020", BackgroundSecondary: "#2A1730", BackgroundDots: "#3A2143", BackgroundModal: "rgba(26, 16, 32, 0.88)", BorderPrimary: "#9D174D", BorderSecondary: "#831843", AccentPrimary: "#F9A8D4", AccentSuccess: "#34D399", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "enamel", SurfaceAlpha: 0.2},
		"sakura-night-light":     {Name: "Sakura Night [light]", TextPrimary: "#831843", TextSecondary: "#9D174D", TextTertiary: "#BE185D", BackgroundPrimary: "#FFF7FB", BackgroundSecondary: "#FCE7F3", BackgroundDots: "#FBCFE8", BackgroundModal: "rgba(255, 247, 251, 0.92)", BorderPrimary: "#F9A8D4", BorderSecondary: "#F472B6", AccentPrimary: "#BE185D", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},
		"solar-ember-dark":       {Name: "Solar Ember [dark]", TextPrimary: "#FFF7ED", TextSecondary: "#FDBA74", TextTertiary: "#FB923C", BackgroundPrimary: "#1A0F08", BackgroundSecondary: "#2D1A12", BackgroundDots: "#442617", BackgroundModal: "rgba(26, 15, 8, 0.86)", BorderPrimary: "#7C2D12", BorderSecondary: "#9A3412", AccentPrimary: "#FB923C", AccentSuccess: "#4ADE80", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"solar-ember-light":      {Name: "Solar Ember [light]", TextPrimary: "#7C2D12", TextSecondary: "#9A3412", TextTertiary: "#C2410C", BackgroundPrimary: "#FFF8F1", BackgroundSecondary: "#FFEDD5", BackgroundDots: "#FED7AA", BackgroundModal: "rgba(255, 248, 241, 0.92)", BorderPrimary: "#FDBA74", BorderSecondary: "#FB923C", AccentPrimary: "#C2410C", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"sunflower-ink-dark":     {Name: "Sunflower Ink [dark]", TextPrimary: "#FEF3C7", TextSecondary: "#FCD34D", TextTertiary: "#FBBF24", BackgroundPrimary: "#1A1710", BackgroundSecondary: "#262114", BackgroundDots: "#3B3118", BackgroundModal: "rgba(26, 23, 16, 0.88)", BorderPrimary: "#92400E", BorderSecondary: "#78350F", AccentPrimary: "#FCD34D", AccentSuccess: "#34D399", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"sunflower-ink-light":    {Name: "Sunflower Ink [light]", TextPrimary: "#713F12", TextSecondary: "#854D0E", TextTertiary: "#A16207", BackgroundPrimary: "#FFFBEB", BackgroundSecondary: "#FEF3C7", BackgroundDots: "#FDE68A", BackgroundModal: "rgba(255, 251, 235, 0.92)", BorderPrimary: "#FCD34D", BorderSecondary: "#FBBF24", AccentPrimary: "#A16207", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"volcanic-ash-dark":      {Name: "Volcanic Ash [dark]", TextPrimary: "#FFE4E6", TextSecondary: "#FDA4AF", TextTertiary: "#FB7185", BackgroundPrimary: "#1B1415", BackgroundSecondary: "#2A1C1E", BackgroundDots: "#3F272A", BackgroundModal: "rgba(27, 20, 21, 0.88)", BorderPrimary: "#B91C1C", BorderSecondary: "#7F1D1D", AccentPrimary: "#F87171", AccentSuccess: "#4ADE80", AccentWarning: "#F59E0B", AccentError: "#F43F5E", Character: "brushed"},
		"volcanic-ash-light":     {Name: "Volcanic Ash [light]", TextPrimary: "#7F1D1D", TextSecondary: "#991B1B", TextTertiary: "#B91C1C", BackgroundPrimary: "#FFF7F7", BackgroundSecondary: "#FFE4E6", BackgroundDots: "#FECDD3", BackgroundModal: "rgba(255, 247, 247, 0.92)", BorderPrimary: "#FDA4AF", BorderSecondary: "#FB7185", AccentPrimary: "#B91C1C", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "brushed"},

		// ── Terminal Amber: classic phosphor-amber terminal aesthetic ──────────
		"terminal-amber-dark":  {Name: "Terminal Amber [dark]", TextPrimary: "#FFD080", TextSecondary: "#FFB830", TextTertiary: "#C88A00", BackgroundPrimary: "#0A0800", BackgroundSecondary: "#140F00", BackgroundDots: "#1F1600", BackgroundModal: "rgba(10, 8, 0, 0.90)", BorderPrimary: "#6B4C00", BorderSecondary: "#4A3500", AccentPrimary: "#FFB830", AccentSuccess: "#FFB830", AccentWarning: "#FF8C00", AccentError: "#FF5555", Character: "terminal"},
		"terminal-amber-light": {Name: "Terminal Amber [light]", TextPrimary: "#5C3B00", TextSecondary: "#8B5E00", TextTertiary: "#A87A00", BackgroundPrimary: "#FFFCF0", BackgroundSecondary: "#FFF5D0", BackgroundDots: "#FFE8A0", BackgroundModal: "rgba(255, 252, 240, 0.92)", BorderPrimary: "#E8C860", BorderSecondary: "#DDB820", AccentPrimary: "#8B5E00", AccentSuccess: "#5C3B00", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "terminal"},

		// ── Dusk Horizon: muted indigo-navy atmospheric sky gradient ──────────
		"dusk-horizon-dark":  {Name: "Dusk Horizon [dark]", TextPrimary: "#E8EAF6", TextSecondary: "#B0BAD4", TextTertiary: "#7B8BA6", BackgroundPrimary: "#0D0F1A", BackgroundSecondary: "#141728", BackgroundDots: "#1E2440", BackgroundModal: "rgba(13, 15, 26, 0.88)", BorderPrimary: "#3D4878", BorderSecondary: "#272D55", AccentPrimary: "#8FA0E8", AccentSuccess: "#7C9BF8", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "frost"},
		"dusk-horizon-light": {Name: "Dusk Horizon [light]", TextPrimary: "#1A1F4E", TextSecondary: "#3A4580", TextTertiary: "#5A68A8", BackgroundPrimary: "#F5F6FF", BackgroundSecondary: "#EAEDFF", BackgroundDots: "#D8DCFF", BackgroundModal: "rgba(245, 246, 255, 0.92)", BorderPrimary: "#BCC4F0", BorderSecondary: "#9AA8E8", AccentPrimary: "#3D4878", AccentSuccess: "#4158C8", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "frost"},

		// ── Moss & Stone: desaturated earthy olive-grey organic palette ───────
		"moss-stone-dark":  {Name: "Moss & Stone [dark]", TextPrimary: "#D4CFBC", TextSecondary: "#A8A48C", TextTertiary: "#756E58", BackgroundPrimary: "#131210", BackgroundSecondary: "#1E1C17", BackgroundDots: "#2A2820", BackgroundModal: "rgba(19, 18, 16, 0.88)", BorderPrimary: "#4A4535", BorderSecondary: "#36332A", AccentPrimary: "#BEB894", AccentSuccess: "#8FAE7A", AccentWarning: "#C49A3C", AccentError: "#C46A50", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"moss-stone-light": {Name: "Moss & Stone [light]", TextPrimary: "#2C2A20", TextSecondary: "#5A5640", TextTertiary: "#7A7558", BackgroundPrimary: "#F7F5EE", BackgroundSecondary: "#EEEBE0", BackgroundDots: "#E0DDD0", BackgroundModal: "rgba(247, 245, 238, 0.92)", BorderPrimary: "#C8C3A8", BorderSecondary: "#B0AA90", AccentPrimary: "#6B6448", AccentSuccess: "#4A7038", AccentWarning: "#9A6B1A", AccentError: "#923020", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Candy Pop: vibrant bubblegum pink with electric cyan accents ──────
		"candy-pop-dark":  {Name: "Candy Pop [dark]", TextPrimary: "#FFE8F8", TextSecondary: "#FFB3E8", TextTertiary: "#FF6AC8", BackgroundPrimary: "#190C1F", BackgroundSecondary: "#240F2D", BackgroundDots: "#3A1A48", BackgroundModal: "rgba(25, 12, 31, 0.90)", BorderPrimary: "#CC2299", BorderSecondary: "#8B1566", AccentPrimary: "#F472D0", AccentSuccess: "#00E8CC", AccentWarning: "#F59E0B", AccentError: "#FF3366", Character: "enamel", SurfaceAlpha: 0.2},
		"candy-pop-light": {Name: "Candy Pop [light]", TextPrimary: "#5C0044", TextSecondary: "#880066", TextTertiary: "#AA0088", BackgroundPrimary: "#FFF2FF", BackgroundSecondary: "#FFE4FF", BackgroundDots: "#FFD0FF", BackgroundModal: "rgba(255, 242, 255, 0.92)", BorderPrimary: "#EE88DD", BorderSecondary: "#DD66CC", AccentPrimary: "#C026A3", AccentSuccess: "#0891B2", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},

		// ── Midnight Ink: near-pure black with icy silver-blue accents ────────
		"midnight-ink-dark":  {Name: "Midnight Ink [dark]", TextPrimary: "#F8FAFC", TextSecondary: "#B8C4D4", TextTertiary: "#6B7A8E", BackgroundPrimary: "#000204", BackgroundSecondary: "#070C12", BackgroundDots: "#0E1620", BackgroundModal: "rgba(0, 2, 4, 0.92)", BorderPrimary: "#1A2B3C", BorderSecondary: "#0F1D28", AccentPrimary: "#7FA8D0", AccentSuccess: "#C8DCF4", AccentWarning: "#F0B050", AccentError: "#F07080", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"midnight-ink-light": {Name: "Midnight Ink [light]", TextPrimary: "#080C14", TextSecondary: "#1A2540", TextTertiary: "#3A4A5C", BackgroundPrimary: "#F8FAFD", BackgroundSecondary: "#EEF2F8", BackgroundDots: "#DDE4EF", BackgroundModal: "rgba(248, 250, 253, 0.92)", BorderPrimary: "#B8C8DC", BorderSecondary: "#8CA0B8", AccentPrimary: "#2A4A78", AccentSuccess: "#1E3A5F", AccentWarning: "#B45309", AccentError: "#B91C1C", Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Patina Verdigris: oxidized copper teal on dark bronze ─────────────
		"patina-verdigris-dark":  {Name: "Patina Verdigris [dark]", TextPrimary: "#C8E8DC", TextSecondary: "#8AD4BC", TextTertiary: "#6BBFA8", BackgroundPrimary: "#0E1210", BackgroundSecondary: "#162019", BackgroundDots: "#1E3028", BackgroundModal: "rgba(14, 18, 16, 0.88)", BorderPrimary: "#3D8B72", BorderSecondary: "#2A6050", AccentPrimary: "#5FD4B4", AccentSuccess: "#5EEAD4", AccentWarning: "#EAB308", AccentError: "#F87171", Character: "brushed"},
		"patina-verdigris-light": {Name: "Patina Verdigris [light]", TextPrimary: "#1A3D32", TextSecondary: "#2D6B58", TextTertiary: "#4A8878", BackgroundPrimary: "#F6FAF8", BackgroundSecondary: "#E8F2EC", BackgroundDots: "#D4EAE0", BackgroundModal: "rgba(246, 250, 248, 0.92)", BorderPrimary: "#8FD4BC", BorderSecondary: "#6BBFA8", AccentPrimary: "#2D6B58", AccentSuccess: "#0D9488", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "brushed"},

		// ── Rhubarb Tart: crimson stalks with celery-green accents ────────────
		"rhubarb-tart-dark":  {Name: "Rhubarb Tart [dark]", TextPrimary: "#FFD6E0", TextSecondary: "#FB7185", TextTertiary: "#F43F5E", BackgroundPrimary: "#1A0A10", BackgroundSecondary: "#281018", BackgroundDots: "#3A1824", BackgroundModal: "rgba(26, 10, 16, 0.88)", BorderPrimary: "#9F1239", BorderSecondary: "#7F1D2E", AccentPrimary: "#FB7185", AccentSuccess: "#86EFAC", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "enamel", SurfaceAlpha: 0.2},
		"rhubarb-tart-light": {Name: "Rhubarb Tart [light]", TextPrimary: "#7A1028", TextSecondary: "#BE123C", TextTertiary: "#E11D48", BackgroundPrimary: "#FFF8FA", BackgroundSecondary: "#FFE8EE", BackgroundDots: "#FFD0DC", BackgroundModal: "rgba(255, 248, 250, 0.92)", BorderPrimary: "#FDA4AF", BorderSecondary: "#FB7185", AccentPrimary: "#BE123C", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},

		// ── Bio Abyss: deep sea black with bioluminescent aqua-lime ───────────
		"bio-abyss-dark":  {Name: "Bio Abyss [dark]", TextPrimary: "#B8FFF4", TextSecondary: "#5EFFE8", TextTertiary: "#00FFD5", BackgroundPrimary: "#020608", BackgroundSecondary: "#061018", BackgroundDots: "#003830", BackgroundModal: "rgba(2, 6, 8, 0.90)", BorderPrimary: "#0E8070", BorderSecondary: "#065848", AccentPrimary: "#2DE8CF", AccentSuccess: "#39FF14", AccentWarning: "#FBBF24", AccentError: "#FF6B8A", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"bio-abyss-light": {Name: "Bio Abyss [light]", TextPrimary: "#064E45", TextSecondary: "#0F766E", TextTertiary: "#14B8A6", BackgroundPrimary: "#F0FFFE", BackgroundSecondary: "#D8FAF5", BackgroundDots: "#CCFBF1", BackgroundModal: "rgba(240, 255, 254, 0.92)", BorderPrimary: "#5EEAD4", BorderSecondary: "#2DD4BF", AccentPrimary: "#0D8577", AccentSuccess: "#059669", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Sumi Ink: warm washi paper and charcoal brush strokes ─────────────
		"sumi-ink-dark":  {Name: "Sumi Ink [dark]", TextPrimary: "#E8E0D4", TextSecondary: "#C8B8A8", TextTertiary: "#A89888", BackgroundPrimary: "#121010", BackgroundSecondary: "#1C1816", BackgroundDots: "#2A2420", BackgroundModal: "rgba(18, 16, 16, 0.88)", BorderPrimary: "#4A4038", BorderSecondary: "#363028", AccentPrimary: "#C8B090", AccentSuccess: "#86EFAC", AccentWarning: "#EAB308", AccentError: "#C84040", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"sumi-ink-light": {Name: "Sumi Ink [light]", TextPrimary: "#2C2420", TextSecondary: "#4A4038", TextTertiary: "#6B5E54", BackgroundPrimary: "#FAF6EE", BackgroundSecondary: "#F0EAE0", BackgroundDots: "#E4DAD0", BackgroundModal: "rgba(250, 246, 238, 0.92)", BorderPrimary: "#D4C8B8", BorderSecondary: "#B8A898", AccentPrimary: "#6B5A44", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#991B1B", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Denim Fade: worn indigo denim with pale stitch highlights ────────
		"denim-fade-dark":  {Name: "Denim Fade [dark]", TextPrimary: "#C8D4F0", TextSecondary: "#8898D0", TextTertiary: "#6888C8", BackgroundPrimary: "#0A0E18", BackgroundSecondary: "#121828", BackgroundDots: "#1A2440", BackgroundModal: "rgba(10, 14, 24, 0.88)", BorderPrimary: "#2E4A88", BorderSecondary: "#1E3468", AccentPrimary: "#7C9BE8", AccentSuccess: "#93C5FD", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"denim-fade-light": {Name: "Denim Fade [light]", TextPrimary: "#1E3A6E", TextSecondary: "#3B5998", TextTertiary: "#4A6FA8", BackgroundPrimary: "#F4F7FC", BackgroundSecondary: "#E8EEF8", BackgroundDots: "#D4DFF0", BackgroundModal: "rgba(244, 247, 252, 0.92)", BorderPrimary: "#A8BEE8", BorderSecondary: "#7898D8", AccentPrimary: "#2E4A88", AccentSuccess: "#2563EB", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},

		// ── Pistachio Cream: soft yellow-green on warm cream ──────────────────
		"pistachio-cream-dark":  {Name: "Pistachio Cream [dark]", TextPrimary: "#E8F0C8", TextSecondary: "#C8E098", TextTertiary: "#B8D878", BackgroundPrimary: "#101408", BackgroundSecondary: "#1A2010", BackgroundDots: "#2A3010", BackgroundModal: "rgba(16, 20, 8, 0.88)", BorderPrimary: "#6B8030", BorderSecondary: "#4A5820", AccentPrimary: "#B4D96A", AccentSuccess: "#D4E878", AccentWarning: "#EAB308", AccentError: "#F87171", Character: "enamel", SurfaceAlpha: 0.2},
		"pistachio-cream-light": {Name: "Pistachio Cream [light]", TextPrimary: "#3D4A18", TextSecondary: "#6B7F2E", TextTertiary: "#849838", BackgroundPrimary: "#FEFFF5", BackgroundSecondary: "#F4F8E8", BackgroundDots: "#EEF6C8", BackgroundModal: "rgba(254, 255, 245, 0.92)", BorderPrimary: "#C8DC88", BorderSecondary: "#A8C868", AccentPrimary: "#5F7526", AccentSuccess: "#65A30D", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},

		// ── Thunderhead: storm charcoal with violet lightning accents ─────────
		"thunderhead-dark":  {Name: "Thunderhead [dark]", TextPrimary: "#D8D8F0", TextSecondary: "#A8A8D8", TextTertiary: "#9898C8", BackgroundPrimary: "#0C0C14", BackgroundSecondary: "#141420", BackgroundDots: "#1E1E30", BackgroundModal: "rgba(12, 12, 20, 0.88)", BorderPrimary: "#4848A0", BorderSecondary: "#303068", AccentPrimary: "#8C8CE0", AccentSuccess: "#B388FF", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "frost"},
		"thunderhead-light": {Name: "Thunderhead [light]", TextPrimary: "#282840", TextSecondary: "#5858A0", TextTertiary: "#6868B0", BackgroundPrimary: "#F0F0F8", BackgroundSecondary: "#E4E4F0", BackgroundDots: "#D0D0E8", BackgroundModal: "rgba(240, 240, 248, 0.92)", BorderPrimary: "#A8A8E0", BorderSecondary: "#8888D0", AccentPrimary: "#4848A0", AccentSuccess: "#7C3AED", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "frost"},

		// ── Desert Rose: dusty mauve and terracotta sand ──────────────────────
		"desert-rose-dark":  {Name: "Desert Rose [dark]", TextPrimary: "#F0D8D0", TextSecondary: "#D8A898", TextTertiary: "#C89890", BackgroundPrimary: "#1A1214", BackgroundSecondary: "#281A1E", BackgroundDots: "#3A2828", BackgroundModal: "rgba(26, 18, 20, 0.88)", BorderPrimary: "#8A5858", BorderSecondary: "#684040", AccentPrimary: "#E0A090", AccentSuccess: "#E87878", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"desert-rose-light": {Name: "Desert Rose [light]", TextPrimary: "#5C3838", TextSecondary: "#9A6868", TextTertiary: "#B07878", BackgroundPrimary: "#FBF5F2", BackgroundSecondary: "#F0E4E0", BackgroundDots: "#F0DDD8", BackgroundModal: "rgba(251, 245, 242, 0.92)", BorderPrimary: "#D8A898", BorderSecondary: "#C89890", AccentPrimary: "#A05A50", AccentSuccess: "#15803D", AccentWarning: "#B45309", AccentError: "#B45454", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Library Mahogany: dark wood shelves and burgundy leather ────────────
		"library-mahogany-dark":  {Name: "Library Mahogany [dark]", TextPrimary: "#F0E0C8", TextSecondary: "#D8B888", TextTertiary: "#C8A878", BackgroundPrimary: "#120A08", BackgroundSecondary: "#1E1210", BackgroundDots: "#301E18", BackgroundModal: "rgba(18, 10, 8, 0.90)", BorderPrimary: "#6B3028", BorderSecondary: "#502018", AccentPrimary: "#E0895F", AccentSuccess: "#D4AF37", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"library-mahogany-light": {Name: "Library Mahogany [light]", TextPrimary: "#3A2018", TextSecondary: "#6B4030", TextTertiary: "#885848", BackgroundPrimary: "#FAF4EC", BackgroundSecondary: "#F0E4D8", BackgroundDots: "#E8D4C0", BackgroundModal: "rgba(250, 244, 236, 0.92)", BorderPrimary: "#C8A090", BorderSecondary: "#B08878", AccentPrimary: "#8C3A1E", AccentSuccess: "#92400E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},

		// ── Wheat Field: golden straw under a slate-grey sky ──────────────────
		"wheat-field-dark":  {Name: "Wheat Field [dark]", TextPrimary: "#E8D8A8", TextSecondary: "#C8B878", TextTertiary: "#B8A060", BackgroundPrimary: "#141210", BackgroundSecondary: "#201E18", BackgroundDots: "#2A2410", BackgroundModal: "rgba(20, 18, 16, 0.88)", BorderPrimary: "#6A6030", BorderSecondary: "#504820", AccentPrimary: "#D8C46A", AccentSuccess: "#A8C848", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"wheat-field-light": {Name: "Wheat Field [light]", TextPrimary: "#4A4020", TextSecondary: "#7A6830", TextTertiary: "#988040", BackgroundPrimary: "#FDFAF0", BackgroundSecondary: "#F4EED8", BackgroundDots: "#F0E8C0", BackgroundModal: "rgba(253, 250, 240, 0.92)", BorderPrimary: "#D8C878", BorderSecondary: "#C8B060", AccentPrimary: "#7A6830", AccentSuccess: "#6B7F2E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Cerulean Skylark: bright open sky blue ────────────────────────────
		"cerulean-skylark-dark":  {Name: "Cerulean Skylark [dark]", TextPrimary: "#D0E8FF", TextSecondary: "#98C8F8", TextTertiary: "#78B8F0", BackgroundPrimary: "#081018", BackgroundSecondary: "#101828", BackgroundDots: "#182840", BackgroundModal: "rgba(8, 16, 24, 0.88)", BorderPrimary: "#2060A8", BorderSecondary: "#184880", AccentPrimary: "#60A5FA", AccentSuccess: "#38BDF8", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"cerulean-skylark-light": {Name: "Cerulean Skylark [light]", TextPrimary: "#0C4A8C", TextSecondary: "#2563EB", TextTertiary: "#3B82F6", BackgroundPrimary: "#F5FAFF", BackgroundSecondary: "#E8F2FF", BackgroundDots: "#D0E4FF", BackgroundModal: "rgba(245, 250, 255, 0.92)", BorderPrimary: "#93C5FD", BorderSecondary: "#60A5FA", AccentPrimary: "#2060A8", AccentSuccess: "#0284C7", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},

		// ── Smoked Plum: muted aubergine smoke tones ──────────────────────────
		"smoked-plum-dark":  {Name: "Smoked Plum [dark]", TextPrimary: "#E0C8E0", TextSecondary: "#C0A0C8", TextTertiary: "#A878B0", BackgroundPrimary: "#100818", BackgroundSecondary: "#1A1020", BackgroundDots: "#281830", BackgroundModal: "rgba(16, 8, 24, 0.88)", BorderPrimary: "#582868", BorderSecondary: "#401848", AccentPrimary: "#B98CD0", AccentSuccess: "#D878C8", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"smoked-plum-light": {Name: "Smoked Plum [light]", TextPrimary: "#3A1848", TextSecondary: "#6B3080", TextTertiary: "#8848A0", BackgroundPrimary: "#FAF6FA", BackgroundSecondary: "#F0E8F0", BackgroundDots: "#E4D4E8", BackgroundModal: "rgba(250, 246, 250, 0.92)", BorderPrimary: "#C8A0D0", BorderSecondary: "#B088C0", AccentPrimary: "#6B3080", AccentSuccess: "#9333EA", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},

		// ── Licorice Layer: black base with pastel allsorts accents ───────────
		"licorice-layer-dark":  {Name: "Licorice Layer [dark]", TextPrimary: "#F0F0F0", TextSecondary: "#D0D0D8", TextTertiary: "#C0C0C8", BackgroundPrimary: "#0A0A0C", BackgroundSecondary: "#141418", BackgroundDots: "#202028", BackgroundModal: "rgba(10, 10, 12, 0.90)", BorderPrimary: "#FFB830", BorderSecondary: "#FF88CC", AccentPrimary: "#FFB830", AccentSuccess: "#88CCFF", AccentWarning: "#FFB830", AccentError: "#FF6688", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"licorice-layer-light": {Name: "Licorice Layer [light]", TextPrimary: "#181820", TextSecondary: "#484858", TextTertiary: "#686878", BackgroundPrimary: "#FAFAFA", BackgroundSecondary: "#F0F0F4", BackgroundDots: "#E4E4EC", BackgroundModal: "rgba(250, 250, 250, 0.92)", BorderPrimary: "#F59E0B", BorderSecondary: "#E879A8", AccentPrimary: "#B45309", AccentSuccess: "#0891B2", AccentWarning: "#D97706", AccentError: "#BE123C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},

		// ── Terracotta Studio: clay pottery on workshop grey ──────────────────
		"terracotta-studio-dark":  {Name: "Terracotta Studio [dark]", TextPrimary: "#F0D0C0", TextSecondary: "#D8A088", TextTertiary: "#C88870", BackgroundPrimary: "#141010", BackgroundSecondary: "#201816", BackgroundDots: "#302420", BackgroundModal: "rgba(20, 16, 16, 0.88)", BorderPrimary: "#A85840", BorderSecondary: "#804030", AccentPrimary: "#F08A5D", AccentSuccess: "#E87850", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"terracotta-studio-light": {Name: "Terracotta Studio [light]", TextPrimary: "#5C3020", TextSecondary: "#9A5840", TextTertiary: "#B86848", BackgroundPrimary: "#FBF7F4", BackgroundSecondary: "#F0E8E0", BackgroundDots: "#E8D8C8", BackgroundModal: "rgba(251, 247, 244, 0.92)", BorderPrimary: "#E8B8A0", BorderSecondary: "#D8A088", AccentPrimary: "#B4442A", AccentSuccess: "#C2410C", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Frosted Juniper: icy blue-green juniper berry ─────────────────────
		"frosted-juniper-dark":  {Name: "Frosted Juniper [dark]", TextPrimary: "#C8E0E8", TextSecondary: "#98C0D0", TextTertiary: "#78A8B8", BackgroundPrimary: "#0A1014", BackgroundSecondary: "#101820", BackgroundDots: "#183028", BackgroundModal: "rgba(10, 16, 20, 0.88)", BorderPrimary: "#3A6878", BorderSecondary: "#284858", AccentPrimary: "#7FB4C8", AccentSuccess: "#508878", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "glass"},
		"frosted-juniper-light": {Name: "Frosted Juniper [light]", TextPrimary: "#1A4048", TextSecondary: "#3D6878", TextTertiary: "#508898", BackgroundPrimary: "#F5FAFA", BackgroundSecondary: "#E8F4F4", BackgroundDots: "#D8F0F0", BackgroundModal: "rgba(245, 250, 250, 0.92)", BorderPrimary: "#98C8D0", BorderSecondary: "#78B0C0", AccentPrimary: "#356070", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "glass"},

		// ── Candlelit Study: warm tallow glow on dark oak ─────────────────────
		"candlelit-study-dark":  {Name: "Candlelit Study [dark]", TextPrimary: "#F0E0B8", TextSecondary: "#D8C088", TextTertiary: "#C8A860", BackgroundPrimary: "#100C08", BackgroundSecondary: "#1A1410", BackgroundDots: "#281E14", BackgroundModal: "rgba(16, 12, 8, 0.90)", BorderPrimary: "#584828", BorderSecondary: "#403818", AccentPrimary: "#E0BC70", AccentSuccess: "#F0C848", AccentWarning: "#F59E0B", AccentError: "#F87171", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"candlelit-study-light": {Name: "Candlelit Study [light]", TextPrimary: "#3A2818", TextSecondary: "#6B5030", TextTertiary: "#886838", BackgroundPrimary: "#FFF8F0", BackgroundSecondary: "#F8EED8", BackgroundDots: "#F0E0C0", BackgroundModal: "rgba(255, 248, 240, 0.92)", BorderPrimary: "#D8C098", BorderSecondary: "#C8A878", AccentPrimary: "#8A6A2E", AccentSuccess: "#92400E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Electric Orchid: neon magenta bloom on near-black ─────────────────
		"electric-orchid-dark":  {Name: "Electric Orchid [dark]", TextPrimary: "#FFD0FF", TextSecondary: "#FF90FF", TextTertiary: "#FF60FF", BackgroundPrimary: "#0C040C", BackgroundSecondary: "#180818", BackgroundDots: "#280C28", BackgroundModal: "rgba(12, 4, 12, 0.90)", BorderPrimary: "#CC00CC", BorderSecondary: "#990099", AccentPrimary: "#E879F9", AccentSuccess: "#00FFFF", AccentWarning: "#FBBF24", AccentError: "#FF4488", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"electric-orchid-light": {Name: "Electric Orchid [light]", TextPrimary: "#600060", TextSecondary: "#A020A0", TextTertiary: "#C030C0", BackgroundPrimary: "#FDF5FF", BackgroundSecondary: "#F8E8FF", BackgroundDots: "#F0D0FF", BackgroundModal: "rgba(253, 245, 255, 0.92)", BorderPrimary: "#E880E8", BorderSecondary: "#D060D0", AccentPrimary: "#A21CAF", AccentSuccess: "#0891B2", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Sea Glass: frosted teal washed up on warm sand ────────────────────
		"sea-glass-dark":  {Name: "Sea Glass [dark]", TextPrimary: "#B8E0D0", TextSecondary: "#98D0B8", TextTertiary: "#78C0A8", BackgroundPrimary: "#101814", BackgroundSecondary: "#182420", BackgroundDots: "#284038", BackgroundModal: "rgba(16, 24, 20, 0.88)", BorderPrimary: "#4A8878", BorderSecondary: "#386858", AccentPrimary: "#7FCCB4", AccentSuccess: "#A8D8C8", AccentWarning: "#F59E0B", AccentError: "#FB7185", Character: "glass"},
		"sea-glass-light": {Name: "Sea Glass [light]", TextPrimary: "#285848", TextSecondary: "#4A8878", TextTertiary: "#68A898", BackgroundPrimary: "#FAF8F0", BackgroundSecondary: "#F0F0E8", BackgroundDots: "#E0F0E8", BackgroundModal: "rgba(250, 248, 240, 0.92)", BorderPrimary: "#A8D8C8", BorderSecondary: "#88C8B0", AccentPrimary: "#3E7A68", AccentSuccess: "#14B8A6", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "glass"},

		// ── Graphite Prism: neutral grey with subtle rainbow borders ──────────
		"graphite-prism-dark":  {Name: "Graphite Prism [dark]", TextPrimary: "#E0E0E8", TextSecondary: "#B8B8C8", TextTertiary: "#9898A8", BackgroundPrimary: "#101014", BackgroundSecondary: "#181820", BackgroundDots: "#242430", BackgroundModal: "rgba(16, 16, 20, 0.88)", BorderPrimary: "#FF6B8A", BorderSecondary: "#6B8AFF", AccentPrimary: "#FF6B8A", AccentSuccess: "#78FFAA", AccentWarning: "#FFD060", AccentError: "#FF7080", Character: "frost"},
		"graphite-prism-light": {Name: "Graphite Prism [light]", TextPrimary: "#282830", TextSecondary: "#585868", TextTertiary: "#787888", BackgroundPrimary: "#F8F8FA", BackgroundSecondary: "#EEEEF2", BackgroundDots: "#E0E0E8", BackgroundModal: "rgba(248, 248, 250, 0.92)", BorderPrimary: "#E879A8", BorderSecondary: "#7888E8", AccentPrimary: "#C93A62", AccentSuccess: "#059669", AccentWarning: "#D97706", AccentError: "#BE123C", Character: "frost"},

		// ── Midnight Firefly: deep navy garden with lime firefly glow ──────────
		"midnight-firefly-dark":  {Name: "Midnight Firefly [dark]", TextPrimary: "#C8D8C0", TextSecondary: "#A8C898", TextTertiary: "#88A878", BackgroundPrimary: "#060810", BackgroundSecondary: "#0C1018", BackgroundDots: "#101820", BackgroundModal: "rgba(6, 8, 16, 0.88)", BorderPrimary: "#3A5838", BorderSecondary: "#284028", AccentPrimary: "#B6E86A", AccentSuccess: "#C8FF40", AccentWarning: "#FBBF24", AccentError: "#FB7185", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"midnight-firefly-light": {Name: "Midnight Firefly [light]", TextPrimary: "#1A2818", TextSecondary: "#3A5838", TextTertiary: "#587858", BackgroundPrimary: "#F5F8F0", BackgroundSecondary: "#EAF0E0", BackgroundDots: "#E8F0D8", BackgroundModal: "rgba(245, 248, 240, 0.92)", BorderPrimary: "#A8C898", BorderSecondary: "#88B078", AccentPrimary: "#4F7A2E", AccentSuccess: "#65A30D", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Blueprint: draughtsman's cyanotype, white rule on process blue ─────
		"blueprint-dark":  {Name: "Blueprint [dark]", TextPrimary: "#EAF2FF", TextSecondary: "#A8C4E8", TextTertiary: "#7A9CC8", BackgroundPrimary: "#0A1A38", BackgroundSecondary: "#0F2450", BackgroundDots: "#1A3A70", BackgroundModal: "rgba(10, 26, 56, 0.9)", BorderPrimary: "#4A7ABF", BorderSecondary: "#2A4E80", AccentPrimary: "#6BA8F0", AccentSuccess: "#5EEAD4", AccentWarning: "#FDE047", AccentError: "#FF8FA3", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"blueprint-light": {Name: "Blueprint [light]", TextPrimary: "#0F2450", TextSecondary: "#1E4585", TextTertiary: "#3A6AAF", BackgroundPrimary: "#EEF4FC", BackgroundSecondary: "#DEE9F8", BackgroundDots: "#C4D8F0", BackgroundModal: "rgba(238, 244, 252, 0.93)", BorderPrimary: "#9EBEE4", BorderSecondary: "#6E9AD0", AccentPrimary: "#1E4585", AccentSuccess: "#0F766E", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Oxblood Leather: club chair burgundy over tobacco ──────────────────
		"oxblood-leather-dark":  {Name: "Oxblood Leather [dark]", TextPrimary: "#F0DCD4", TextSecondary: "#D0A898", TextTertiary: "#A87868", BackgroundPrimary: "#1A0C0A", BackgroundSecondary: "#281410", BackgroundDots: "#3A1E18", BackgroundModal: "rgba(26, 12, 10, 0.9)", BorderPrimary: "#6B2820", BorderSecondary: "#4A1C16", AccentPrimary: "#EF6B6B", AccentSuccess: "#94BC7E", AccentWarning: "#D9A441", AccentError: "#E86A5C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"oxblood-leather-light": {Name: "Oxblood Leather [light]", TextPrimary: "#3A1410", TextSecondary: "#6B2820", TextTertiary: "#8E4436", BackgroundPrimary: "#FDF6F2", BackgroundSecondary: "#F6E8E0", BackgroundDots: "#EBD4C8", BackgroundModal: "rgba(253, 246, 242, 0.93)", BorderPrimary: "#DDB8A6", BorderSecondary: "#C89680", AccentPrimary: "#9F1239", AccentSuccess: "#4D7C0F", AccentWarning: "#A16207", AccentError: "#9F1239", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},

		// ── Ultraviolet: blacklight poster, near-black with violet bloom ───────
		"ultraviolet-dark":  {Name: "Ultraviolet [dark]", TextPrimary: "#EDE4FF", TextSecondary: "#C4A8FF", TextTertiary: "#9070E0", BackgroundPrimary: "#08040F", BackgroundSecondary: "#120A20", BackgroundDots: "#241040", BackgroundModal: "rgba(8, 4, 15, 0.92)", BorderPrimary: "#7B2FF7", BorderSecondary: "#4B1C99", AccentPrimary: "#A855F7", AccentSuccess: "#3DFFC0", AccentWarning: "#FFD24A", AccentError: "#FF4D8D", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"ultraviolet-light": {Name: "Ultraviolet [light]", TextPrimary: "#2A0F52", TextSecondary: "#4B1C99", TextTertiary: "#7B3FD0", BackgroundPrimary: "#FAF6FF", BackgroundSecondary: "#F2EAFF", BackgroundDots: "#E4D4FF", BackgroundModal: "rgba(250, 246, 255, 0.93)", BorderPrimary: "#D0B8F8", BorderSecondary: "#B090EE", AccentPrimary: "#6B21A8", AccentSuccess: "#0D9488", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Foundry Iron: hot steel on cold cast iron, industrial ──────────────
		"foundry-iron-dark":  {Name: "Foundry Iron [dark]", TextPrimary: "#E8E4E0", TextSecondary: "#B0A8A0", TextTertiary: "#807870", BackgroundPrimary: "#0E0E0D", BackgroundSecondary: "#191817", BackgroundDots: "#282624", BackgroundModal: "rgba(14, 14, 13, 0.9)", BorderPrimary: "#4A4440", BorderSecondary: "#332F2C", AccentPrimary: "#C0A070", AccentSuccess: "#8FBF6F", AccentWarning: "#FF8C1A", AccentError: "#E04030", Character: "brushed"},
		"foundry-iron-light": {Name: "Foundry Iron [light]", TextPrimary: "#22201E", TextSecondary: "#4A4440", TextTertiary: "#6E6862", BackgroundPrimary: "#F7F6F4", BackgroundSecondary: "#EDEAE6", BackgroundDots: "#DDD8D2", BackgroundModal: "rgba(247, 246, 244, 0.93)", BorderPrimary: "#C8C2BA", BorderSecondary: "#A69E96", AccentPrimary: "#7A5F32", AccentSuccess: "#4D7C0F", AccentWarning: "#C2410C", AccentError: "#B91C1C", Character: "brushed"},

		// ── Peacock: iridescent teal-to-indigo with gold eye ───────────────────
		"peacock-dark":  {Name: "Peacock [dark]", TextPrimary: "#DFF6F4", TextSecondary: "#7FD8D0", TextTertiary: "#4FA8B8", BackgroundPrimary: "#04141A", BackgroundSecondary: "#08242E", BackgroundDots: "#0C3848", BackgroundModal: "rgba(4, 20, 26, 0.9)", BorderPrimary: "#127C8E", BorderSecondary: "#0B4E5C", AccentPrimary: "#2DC8D8", AccentSuccess: "#2DD4BF", AccentWarning: "#E8B33C", AccentError: "#F0607A", Character: "enamel", SurfaceAlpha: 0.2},
		"peacock-light": {Name: "Peacock [light]", TextPrimary: "#06343E", TextSecondary: "#0B5A6C", TextTertiary: "#128298", BackgroundPrimary: "#F2FBFC", BackgroundSecondary: "#E2F5F6", BackgroundDots: "#C8EAEC", BackgroundModal: "rgba(242, 251, 252, 0.93)", BorderPrimary: "#A2DCE2", BorderSecondary: "#6EC2CC", AccentPrimary: "#0B6A7C", AccentSuccess: "#0F766E", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},

		// ── Bone China: warm off-white porcelain with cobalt hairline ──────────
		"bone-china-dark":  {Name: "Bone China [dark]", TextPrimary: "#F2EEE6", TextSecondary: "#CFC8BC", TextTertiary: "#9E968A", BackgroundPrimary: "#161512", BackgroundSecondary: "#201E1A", BackgroundDots: "#2C2924", BackgroundModal: "rgba(22, 21, 18, 0.9)", BorderPrimary: "#4E5A80", BorderSecondary: "#38404F", AccentPrimary: "#8FA0C8", AccentSuccess: "#7FB88A", AccentWarning: "#DCA84E", AccentError: "#D9707A", SurfaceGlow: -1, Character: "enamel", SurfaceAlpha: 0.2},
		"bone-china-light": {Name: "Bone China [light]", TextPrimary: "#2A2620", TextSecondary: "#565046", TextTertiary: "#807868", BackgroundPrimary: "#FDFBF5", BackgroundSecondary: "#F6F2E8", BackgroundDots: "#E8E2D4", BackgroundModal: "rgba(253, 251, 245, 0.94)", BorderPrimary: "#8FA0C8", BorderSecondary: "#B8AE9C", AccentPrimary: "#4E5A80", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#B91C1C", SurfaceGlow: -1, Character: "enamel", SurfaceAlpha: 0.2},

		// ── Chartreuse Static: acid yellow-green on tuned-out grey ─────────────
		"chartreuse-static-dark":  {Name: "Chartreuse Static [dark]", TextPrimary: "#E8FFC0", TextSecondary: "#C4F060", TextTertiary: "#8CB040", BackgroundPrimary: "#101208", BackgroundSecondary: "#1A1E0E", BackgroundDots: "#283014", BackgroundModal: "rgba(16, 18, 8, 0.9)", BorderPrimary: "#5E7420", BorderSecondary: "#3E4C16", AccentPrimary: "#C4F060", AccentSuccess: "#B4FF2E", AccentWarning: "#FFC400", AccentError: "#FF5C4D", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"chartreuse-static-light": {Name: "Chartreuse Static [light]", TextPrimary: "#242A0C", TextSecondary: "#48541A", TextTertiary: "#6E7E28", BackgroundPrimary: "#FAFCEE", BackgroundSecondary: "#F2F6DC", BackgroundDots: "#E2ECBC", BackgroundModal: "rgba(250, 252, 238, 0.93)", BorderPrimary: "#C4D480", BorderSecondary: "#A2B858", AccentPrimary: "#5E7420", AccentSuccess: "#4D7C0F", AccentWarning: "#A16207", AccentError: "#B91C1C", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},

		// ── Tidal Slate: wet stone and sea foam on a grey shore ────────────────
		"tidal-slate-dark":  {Name: "Tidal Slate [dark]", TextPrimary: "#DCE8E8", TextSecondary: "#A4BCBC", TextTertiary: "#748C8C", BackgroundPrimary: "#0D1414", BackgroundSecondary: "#16201F", BackgroundDots: "#20302E", BackgroundModal: "rgba(13, 20, 20, 0.9)", BorderPrimary: "#3E5654", BorderSecondary: "#2A3C3A", AccentPrimary: "#6FB0AC", AccentSuccess: "#6ED8B0", AccentWarning: "#D8AC5C", AccentError: "#E0707E", Character: "frost"},
		"tidal-slate-light": {Name: "Tidal Slate [light]", TextPrimary: "#1C2A2A", TextSecondary: "#3E5654", TextTertiary: "#5E7A78", BackgroundPrimary: "#F4F8F8", BackgroundSecondary: "#E8F0EF", BackgroundDots: "#D4E2E0", BackgroundModal: "rgba(244, 248, 248, 0.93)", BorderPrimary: "#B4C8C6", BorderSecondary: "#90A8A6", AccentPrimary: "#356866", AccentSuccess: "#0F766E", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "frost"},

		// ── Marigold Dusk: hot marigold against deepening indigo ───────────────
		"marigold-dusk-dark":  {Name: "Marigold Dusk [dark]", TextPrimary: "#FFE8C8", TextSecondary: "#FFC46A", TextTertiary: "#C08A54", BackgroundPrimary: "#0E0C1A", BackgroundSecondary: "#181428", BackgroundDots: "#241C3C", BackgroundModal: "rgba(14, 12, 26, 0.9)", BorderPrimary: "#6E4A28", BorderSecondary: "#3C3050", AccentPrimary: "#FFB347", AccentSuccess: "#5ED8A0", AccentWarning: "#FFA824", AccentError: "#FF6A6A", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"marigold-dusk-light": {Name: "Marigold Dusk [light]", TextPrimary: "#2C2440", TextSecondary: "#8A5A1E", TextTertiary: "#A87A38", BackgroundPrimary: "#FFFAF0", BackgroundSecondary: "#FDF0DC", BackgroundDots: "#F4DEBC", BackgroundModal: "rgba(255, 250, 240, 0.93)", BorderPrimary: "#E8C68E", BorderSecondary: "#CCA46A", AccentPrimary: "#B4761E", AccentSuccess: "#15803D", AccentWarning: "#C2410C", AccentError: "#B91C1C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Cold Cathode: pale mercury-vapour white on blue-black ──────────────
		"cold-cathode-dark":  {Name: "Cold Cathode [dark]", TextPrimary: "#F0FBFF", TextSecondary: "#B8DCEC", TextTertiary: "#7CA8BC", BackgroundPrimary: "#05090E", BackgroundSecondary: "#0B131C", BackgroundDots: "#12202C", BackgroundModal: "rgba(5, 9, 14, 0.92)", BorderPrimary: "#3C6478", BorderSecondary: "#24404E", AccentPrimary: "#7FCCE8", AccentSuccess: "#7CFFE8", AccentWarning: "#FFE08A", AccentError: "#FF8A9E", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"cold-cathode-light": {Name: "Cold Cathode [light]", TextPrimary: "#0E1E28", TextSecondary: "#2E5266", TextTertiary: "#527A90", BackgroundPrimary: "#F6FCFF", BackgroundSecondary: "#E8F4FA", BackgroundDots: "#D2E6F0", BackgroundModal: "rgba(246, 252, 255, 0.93)", BorderPrimary: "#AECEDE", BorderSecondary: "#84AEC2", AccentPrimary: "#2E6E8C", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#BE123C", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Saffron Robe: monastic saffron and madder on undyed cloth ──────────
		"saffron-robe-dark":  {Name: "Saffron Robe [dark]", TextPrimary: "#FFEDD0", TextSecondary: "#F0B860", TextTertiary: "#B88440", BackgroundPrimary: "#160E06", BackgroundSecondary: "#22180C", BackgroundDots: "#342414", BackgroundModal: "rgba(22, 14, 6, 0.9)", BorderPrimary: "#8A4A1C", BorderSecondary: "#5A3212", AccentPrimary: "#F0A73C", AccentSuccess: "#9ECC70", AccentWarning: "#F59E0B", AccentError: "#E05A40", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"saffron-robe-light": {Name: "Saffron Robe [light]", TextPrimary: "#3A2008", TextSecondary: "#8A4A1C", TextTertiary: "#AE6C2E", BackgroundPrimary: "#FFF9EE", BackgroundSecondary: "#FCEED6", BackgroundDots: "#F2DCB4", BackgroundModal: "rgba(255, 249, 238, 0.93)", BorderPrimary: "#E4BC84", BorderSecondary: "#CC9A58", AccentPrimary: "#A85A1C", AccentSuccess: "#4D7C0F", AccentWarning: "#C2410C", AccentError: "#B91C1C", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},

		// ── Static Noise: pure greyscale, no hue anywhere ──────────────────────
		"static-noise-dark":  {Name: "Static Noise [dark]", TextPrimary: "#FFFFFF", TextSecondary: "#B4B4B4", TextTertiary: "#787878", BackgroundPrimary: "#000000", BackgroundSecondary: "#0E0E0E", BackgroundDots: "#1E1E1E", BackgroundModal: "rgba(0, 0, 0, 0.92)", BorderPrimary: "#5A5A5A", BorderSecondary: "#323232", AccentPrimary: "#D4D4D4", AccentSuccess: "#DCDCDC", AccentWarning: "#A0A0A0", AccentError: "#F0F0F0", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},
		"static-noise-light": {Name: "Static Noise [light]", TextPrimary: "#000000", TextSecondary: "#4A4A4A", TextTertiary: "#7A7A7A", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#F2F2F2", BackgroundDots: "#DCDCDC", BackgroundModal: "rgba(255, 255, 255, 0.94)", BorderPrimary: "#B4B4B4", BorderSecondary: "#8C8C8C", AccentPrimary: "#3A3A3A", AccentSuccess: "#2A2A2A", AccentWarning: "#6A6A6A", AccentError: "#0A0A0A", Character: "carbon", Depth: "glass", Effects: "off", Surface: "glass"},

		// ── Absinthe: cloudy anise green over smoked glass ─────────────────────
		"absinthe-dark":  {Name: "Absinthe [dark]", TextPrimary: "#E4F4D8", TextSecondary: "#B0D890", TextTertiary: "#7CA060", BackgroundPrimary: "#0C1008", BackgroundSecondary: "#141C10", BackgroundDots: "#1E2C18", BackgroundModal: "rgba(12, 16, 8, 0.9)", BorderPrimary: "#48682C", BorderSecondary: "#2E441C", AccentPrimary: "#A8E05A", AccentSuccess: "#96E04C", AccentWarning: "#E0C040", AccentError: "#E0705C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"absinthe-light": {Name: "Absinthe [light]", TextPrimary: "#1E2C10", TextSecondary: "#3E5A20", TextTertiary: "#62803C", BackgroundPrimary: "#F8FCF0", BackgroundSecondary: "#EEF6E0", BackgroundDots: "#DCEAC4", BackgroundModal: "rgba(248, 252, 240, 0.93)", BorderPrimary: "#BCD498", BorderSecondary: "#9CBA70", AccentPrimary: "#4A6E22", AccentSuccess: "#4D7C0F", AccentWarning: "#A16207", AccentError: "#B91C1C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Tyrian: imperial purple with true gold, high ceremony ──────────────
		"tyrian-dark":  {Name: "Tyrian [dark]", TextPrimary: "#F6E8F2", TextSecondary: "#D8A8CC", TextTertiary: "#A87098", BackgroundPrimary: "#12060F", BackgroundSecondary: "#1E0C1A", BackgroundDots: "#2E1428", BackgroundModal: "rgba(18, 6, 15, 0.9)", BorderPrimary: "#7A1E5E", BorderSecondary: "#4E1240", AccentPrimary: "#E86FBE", AccentSuccess: "#5ECCA0", AccentWarning: "#E0B040", AccentError: "#F05A7E", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"tyrian-light": {Name: "Tyrian [light]", TextPrimary: "#380A2C", TextSecondary: "#661A50", TextTertiary: "#903274", BackgroundPrimary: "#FDF6FB", BackgroundSecondary: "#F8E8F4", BackgroundDots: "#EED2E6", BackgroundModal: "rgba(253, 246, 251, 0.93)", BorderPrimary: "#DCAECE", BorderSecondary: "#C286AE", AccentPrimary: "#9D1D6E", AccentSuccess: "#0F766E", AccentWarning: "#A16207", AccentError: "#9F1239", Character: "velvet", Depth: "flat", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},

		// ── Harbour Fog: muted grey-blue with a buoy-orange marker ─────────────
		"harbour-fog-dark":  {Name: "Harbour Fog [dark]", TextPrimary: "#DEE6EC", TextSecondary: "#A8B8C4", TextTertiary: "#788894", BackgroundPrimary: "#101418", BackgroundSecondary: "#1A2026", BackgroundDots: "#242E36", BackgroundModal: "rgba(16, 20, 24, 0.9)", BorderPrimary: "#3E4E5A", BorderSecondary: "#2A3640", AccentPrimary: "#8FA8BC", AccentSuccess: "#68C0A0", AccentWarning: "#FF8C42", AccentError: "#E4606E", Character: "frost"},
		"harbour-fog-light": {Name: "Harbour Fog [light]", TextPrimary: "#1C242C", TextSecondary: "#3E4E5A", TextTertiary: "#647482", BackgroundPrimary: "#F5F7F9", BackgroundSecondary: "#E9EEF2", BackgroundDots: "#D6DEE6", BackgroundModal: "rgba(245, 247, 249, 0.93)", BorderPrimary: "#BCC8D2", BorderSecondary: "#98A8B6", AccentPrimary: "#43606E", AccentSuccess: "#0F766E", AccentWarning: "#C2410C", AccentError: "#BE123C", Character: "frost"},

		// ── Ember Ash: cooling charcoal shot through with live embers ──────────
		"ember-ash-dark":  {Name: "Ember Ash [dark]", TextPrimary: "#F0E0D8", TextSecondary: "#C89888", TextTertiary: "#8E6458", BackgroundPrimary: "#0A0808", BackgroundSecondary: "#161010", BackgroundDots: "#281818", BackgroundModal: "rgba(10, 8, 8, 0.92)", BorderPrimary: "#7A2E1A", BorderSecondary: "#441A10", AccentPrimary: "#E0794F", AccentSuccess: "#88C070", AccentWarning: "#FF7A18", AccentError: "#FF4530", Character: "brushed"},
		"ember-ash-light": {Name: "Ember Ash [light]", TextPrimary: "#2A1A16", TextSecondary: "#5A3228", TextTertiary: "#845444", BackgroundPrimary: "#FCF6F4", BackgroundSecondary: "#F4E8E2", BackgroundDots: "#E6D0C8", BackgroundModal: "rgba(252, 246, 244, 0.93)", BorderPrimary: "#D8B0A0", BorderSecondary: "#BE8C78", AccentPrimary: "#9A3A1E", AccentSuccess: "#4D7C0F", AccentWarning: "#C2410C", AccentError: "#B91C1C", Character: "brushed"},

		// ── Iris Meadow: soft blue-violet petals over damp green ───────────────
		"iris-meadow-dark":  {Name: "Iris Meadow [dark]", TextPrimary: "#E8E4FA", TextSecondary: "#B4AEE8", TextTertiary: "#8A86B0", BackgroundPrimary: "#0C0E16", BackgroundSecondary: "#161A26", BackgroundDots: "#222840", BackgroundModal: "rgba(12, 14, 22, 0.9)", BorderPrimary: "#4A4E86", BorderSecondary: "#32365E", AccentPrimary: "#9B92F0", AccentSuccess: "#72C88E", AccentWarning: "#E4B84E", AccentError: "#E8708E", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"iris-meadow-light": {Name: "Iris Meadow [light]", TextPrimary: "#1E2038", TextSecondary: "#43467E", TextTertiary: "#6A6EA6", BackgroundPrimary: "#F8F8FE", BackgroundSecondary: "#EEEEFA", BackgroundDots: "#DCDCF2", BackgroundModal: "rgba(248, 248, 254, 0.93)", BorderPrimary: "#C0C0E8", BorderSecondary: "#9E9ED2", AccentPrimary: "#4A4E86", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},

		// ── Salt Flat: bleached white expanse with mineral pink ────────────────
		"salt-flat-dark":  {Name: "Salt Flat [dark]", TextPrimary: "#F4F0EE", TextSecondary: "#CCC0BC", TextTertiary: "#968884", BackgroundPrimary: "#14100E", BackgroundSecondary: "#1E1A18", BackgroundDots: "#2C2624", BackgroundModal: "rgba(20, 16, 14, 0.9)", BorderPrimary: "#6A5652", BorderSecondary: "#463A36", AccentPrimary: "#C8A89C", AccentSuccess: "#8CC8A8", AccentWarning: "#E0B478", AccentError: "#E88A94", SurfaceGlow: -1, Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"salt-flat-light": {Name: "Salt Flat [light]", TextPrimary: "#2A2422", TextSecondary: "#564A46", TextTertiary: "#82726E", BackgroundPrimary: "#FEFCFB", BackgroundSecondary: "#F6F0EE", BackgroundDots: "#E8DCD8", BackgroundModal: "rgba(254, 252, 251, 0.94)", BorderPrimary: "#DCC8C4", BorderSecondary: "#C0A8A4", AccentPrimary: "#7A5C52", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#BE123C", SurfaceGlow: -1, Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Signal Flare: near-black with a single hot magenta signal ──────────
		"signal-flare-dark":  {Name: "Signal Flare [dark]", TextPrimary: "#F4E8F0", TextSecondary: "#C898B8", TextTertiary: "#8E6480", BackgroundPrimary: "#08070A", BackgroundSecondary: "#121016", BackgroundDots: "#201A26", BackgroundModal: "rgba(8, 7, 10, 0.92)", BorderPrimary: "#B4128C", BorderSecondary: "#6A0A54", AccentPrimary: "#F050B4", AccentSuccess: "#3EE0B0", AccentWarning: "#FFB020", AccentError: "#FF2D8E", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"signal-flare-light": {Name: "Signal Flare [light]", TextPrimary: "#22101C", TextSecondary: "#6A0A54", TextTertiary: "#9E2A80", BackgroundPrimary: "#FEF7FC", BackgroundSecondary: "#F8EAF4", BackgroundDots: "#EED2E4", BackgroundModal: "rgba(254, 247, 252, 0.93)", BorderPrimary: "#E2A8CE", BorderSecondary: "#C87AAC", AccentPrimary: "#A8107E", AccentSuccess: "#0F766E", AccentWarning: "#B45309", AccentError: "#C2185B", Character: "neon", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},

		// ── Olive Drab: field-jacket olive with khaki webbing ──────────────────
		"olive-drab-dark":  {Name: "Olive Drab [dark]", TextPrimary: "#E4E4D0", TextSecondary: "#B4B490", TextTertiary: "#848464", BackgroundPrimary: "#0E100A", BackgroundSecondary: "#181A12", BackgroundDots: "#24281A", BackgroundModal: "rgba(14, 16, 10, 0.9)", BorderPrimary: "#4A5030", BorderSecondary: "#323620", AccentPrimary: "#A8B46A", AccentSuccess: "#9CBC5C", AccentWarning: "#D4A032", AccentError: "#D46A50", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"olive-drab-light": {Name: "Olive Drab [light]", TextPrimary: "#242814", TextSecondary: "#4A5030", TextTertiary: "#70784C", BackgroundPrimary: "#FAFAF2", BackgroundSecondary: "#F0F0E2", BackgroundDots: "#DEDEC6", BackgroundModal: "rgba(250, 250, 242, 0.93)", BorderPrimary: "#C4C49C", BorderSecondary: "#A4A478", AccentPrimary: "#5A6636", AccentSuccess: "#4D7C0F", AccentWarning: "#A16207", AccentError: "#B91C1C", Character: "paper", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},

		// ── Porcelain Blue: delft cobalt on glazed white, few midtones ─────────
		"porcelain-blue-dark":  {Name: "Porcelain Blue [dark]", TextPrimary: "#E8EEF8", TextSecondary: "#A8BEDC", TextTertiary: "#7088A8", BackgroundPrimary: "#0A0E16", BackgroundSecondary: "#141A26", BackgroundDots: "#1E2A3E", BackgroundModal: "rgba(10, 14, 22, 0.9)", BorderPrimary: "#2E5A96", BorderSecondary: "#1E3A62", AccentPrimary: "#7FA8DC", AccentSuccess: "#6EC8C0", AccentWarning: "#D8B058", AccentError: "#DE6A82", Character: "enamel", SurfaceAlpha: 0.2},
		"porcelain-blue-light": {Name: "Porcelain Blue [light]", TextPrimary: "#12243E", TextSecondary: "#2E5A96", TextTertiary: "#5480B4", BackgroundPrimary: "#FCFDFF", BackgroundSecondary: "#EFF4FC", BackgroundDots: "#D8E4F4", BackgroundModal: "rgba(252, 253, 255, 0.94)", BorderPrimary: "#B4CCE8", BorderSecondary: "#8AAEDA", AccentPrimary: "#2E5A96", AccentSuccess: "#0F766E", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "enamel", SurfaceAlpha: 0.2},

		// ── Tarnished Brass: green-black patina under dull brass ───────────────
		"tarnished-brass-dark":  {Name: "Tarnished Brass [dark]", TextPrimary: "#EFE6C8", TextSecondary: "#C4B078", TextTertiary: "#8E8050", BackgroundPrimary: "#0E1210", BackgroundSecondary: "#161C18", BackgroundDots: "#202A24", BackgroundModal: "rgba(14, 18, 16, 0.9)", BorderPrimary: "#6A6234", BorderSecondary: "#3E4432", AccentPrimary: "#C8B060", AccentSuccess: "#7EC49A", AccentWarning: "#C8A034", AccentError: "#D4685E", Character: "brushed"},
		"tarnished-brass-light": {Name: "Tarnished Brass [light]", TextPrimary: "#242A1E", TextSecondary: "#5A5432", TextTertiary: "#847A4C", BackgroundPrimary: "#FBFAF2", BackgroundSecondary: "#F2F0E0", BackgroundDots: "#E0DCC2", BackgroundModal: "rgba(251, 250, 242, 0.93)", BorderPrimary: "#CCC28E", BorderSecondary: "#AEA46C", AccentPrimary: "#6E6432", AccentSuccess: "#15803D", AccentWarning: "#A16207", AccentError: "#B91C1C", Character: "brushed"},

		// ── Storm Petrel: seabird white and slate over deep ocean grey ─────────
		"storm-petrel-dark":  {Name: "Storm Petrel [dark]", TextPrimary: "#EAEEF0", TextSecondary: "#AEBAC0", TextTertiary: "#7A868C", BackgroundPrimary: "#0B0E10", BackgroundSecondary: "#141A1E", BackgroundDots: "#1E262C", BackgroundModal: "rgba(11, 14, 16, 0.9)", BorderPrimary: "#42525A", BorderSecondary: "#2A363C", AccentPrimary: "#8AA4B0", AccentSuccess: "#64C4B4", AccentWarning: "#D8A44C", AccentError: "#DC6C7C", Character: "frost"},
		"storm-petrel-light": {Name: "Storm Petrel [light]", TextPrimary: "#181E22", TextSecondary: "#42525A", TextTertiary: "#6A7A82", BackgroundPrimary: "#F7F9FA", BackgroundSecondary: "#EBEFF2", BackgroundDots: "#D8E0E4", BackgroundModal: "rgba(247, 249, 250, 0.93)", BorderPrimary: "#BECAD0", BorderSecondary: "#9AAAB2", AccentPrimary: "#42525A", AccentSuccess: "#0F766E", AccentWarning: "#A16207", AccentError: "#BE123C", Character: "frost"},

		/*
		 * The 2026-09 collection: thirty-four families across eight kinds of
		 * surface -- six glass, and four each of lacquer, carbon, matrix
		 * (terminal), aurora, frost, brushed and ink. Every one states its
		 * info colour and the character fields its kind is about, rather than
		 * leaving them all to the archetype.
		 */

		// Glass ───────────────────────────────────────────────────────
		// Tidepool Lens: the pool under the glass: teal water, a sunlit rim
		"tidepool-lens-dark":  {Name: "Tidepool Lens [dark]", TextPrimary: "#E4FAF8", TextSecondary: "#A6D8D4", TextTertiary: "#7FB4B0", BackgroundPrimary: "#04161A", BackgroundSecondary: "#0A2228", BackgroundDots: "#12323A", BackgroundModal: "rgba(4, 22, 26, 0.9)", BorderPrimary: "#1F4A52", BorderSecondary: "#15363D", AccentPrimary: "#43D9D0", AccentSuccess: "#5FE3A1", AccentWarning: "#F4C45A", AccentError: "#FF7A85", AccentInfo: "#7FB6FF", SurfaceAlpha: 0.55, SurfaceBlur: 22, SurfaceGlow: 0.8, RadiusScale: 1.45, Sheen: 0.3, Character: "glass"},
		"tidepool-lens-light": {Name: "Tidepool Lens [light]", TextPrimary: "#0B2A2E", TextSecondary: "#2B5559", TextTertiary: "#4A6E71", BackgroundPrimary: "#F2FBFA", BackgroundSecondary: "#E3F4F2", BackgroundDots: "#CFE8E5", BackgroundModal: "rgba(242, 251, 250, 0.92)", BorderPrimary: "#B4D8D4", BorderSecondary: "#D6ECE9", AccentPrimary: "#067A74", AccentSuccess: "#12784A", AccentWarning: "#8A5B00", AccentError: "#B3263A", AccentInfo: "#2159B8", SurfaceAlpha: 0.55, SurfaceBlur: 22, SurfaceGlow: 0.8, RadiusScale: 1.45, Sheen: 0.3, Character: "glass"},
		// Champagne Flute: gold wine in crystal, a string of bubbles
		"champagne-flute-dark":  {Name: "Champagne Flute [dark]", TextPrimary: "#FBF3E2", TextSecondary: "#D8C8A6", TextTertiary: "#B09E7C", BackgroundPrimary: "#14100A", BackgroundSecondary: "#1E1810", BackgroundDots: "#2C2418", BackgroundModal: "rgba(20, 16, 10, 0.9)", BorderPrimary: "#44382A", BorderSecondary: "#30271C", AccentPrimary: "#E8C27A", AccentSuccess: "#9AD3A4", AccentWarning: "#F2A65A", AccentError: "#F2837A", AccentInfo: "#9BB8F0", SurfaceAlpha: 0.6, SurfaceBlur: 20, SurfaceGlow: 0.7, RadiusScale: 1.5, Sheen: 0.45, Character: "glass"},
		"champagne-flute-light": {Name: "Champagne Flute [light]", TextPrimary: "#2A2012", TextSecondary: "#5C4A2E", TextTertiary: "#76644A", BackgroundPrimary: "#FCF8EF", BackgroundSecondary: "#F5EEDD", BackgroundDots: "#E8DDC6", BackgroundModal: "rgba(252, 248, 239, 0.92)", BorderPrimary: "#DCCBAA", BorderSecondary: "#EDE3CF", AccentPrimary: "#8C6414", AccentSuccess: "#2E7045", AccentWarning: "#9A4F00", AccentError: "#B03A30", AccentInfo: "#3159A8", SurfaceAlpha: 0.6, SurfaceBlur: 20, SurfaceGlow: 0.7, RadiusScale: 1.5, Sheen: 0.45, Character: "glass"},
		// Prism Veil: violet and cyan split off one edge
		"prism-veil-dark":  {Name: "Prism Veil [dark]", TextPrimary: "#F2EEFF", TextSecondary: "#C3B8E6", TextTertiary: "#9A90BE", BackgroundPrimary: "#0C0A16", BackgroundSecondary: "#151222", BackgroundDots: "#211C33", BackgroundModal: "rgba(12, 10, 22, 0.9)", BorderPrimary: "#342C4E", BorderSecondary: "#241F38", AccentPrimary: "#B69CFF", AccentSuccess: "#6FE3C0", AccentWarning: "#FFD166", AccentError: "#FF7AA2", AccentInfo: "#5ED3F3", SurfaceAlpha: 0.5, SurfaceBlur: 24, SurfaceGlow: 0.9, RadiusScale: 1.35, Sheen: 0.4, Character: "glass"},
		"prism-veil-light": {Name: "Prism Veil [light]", TextPrimary: "#1B1530", TextSecondary: "#463C68", TextTertiary: "#625886", BackgroundPrimary: "#F8F6FF", BackgroundSecondary: "#EFEBFB", BackgroundDots: "#E0DAF4", BackgroundModal: "rgba(248, 246, 255, 0.92)", BorderPrimary: "#CCC2EC", BorderSecondary: "#E6E0F6", AccentPrimary: "#5B3FD1", AccentSuccess: "#157A5C", AccentWarning: "#8A5A00", AccentError: "#B42A5A", AccentInfo: "#0A6E8C", SurfaceAlpha: 0.5, SurfaceBlur: 24, SurfaceGlow: 0.9, RadiusScale: 1.35, Sheen: 0.4, Character: "glass"},
		// Rain Window: slate evening behind wet glass
		"rain-window-dark":  {Name: "Rain Window [dark]", TextPrimary: "#E6EEF6", TextSecondary: "#AEBDCC", TextTertiary: "#8898AA", BackgroundPrimary: "#0B1016", BackgroundSecondary: "#121A22", BackgroundDots: "#1B2632", BackgroundModal: "rgba(11, 16, 22, 0.9)", BorderPrimary: "#2A3A4A", BorderSecondary: "#1E2A36", AccentPrimary: "#7CB8F0", AccentSuccess: "#7FD6B0", AccentWarning: "#F0C06A", AccentError: "#F08A8A", AccentInfo: "#B4A6F6", SurfaceAlpha: 0.62, SurfaceBlur: 28, SurfaceGlow: 0.5, RadiusScale: 1.3, Sheen: 0.2, Character: "glass"},
		"rain-window-light": {Name: "Rain Window [light]", TextPrimary: "#131C26", TextSecondary: "#3A4A5C", TextTertiary: "#566678", BackgroundPrimary: "#F4F7FA", BackgroundSecondary: "#E9EEF3", BackgroundDots: "#D8E0E8", BackgroundModal: "rgba(244, 247, 250, 0.92)", BorderPrimary: "#C2CEDA", BorderSecondary: "#DFE6EE", AccentPrimary: "#1F63A8", AccentSuccess: "#1F7050", AccentWarning: "#8A5A00", AccentError: "#B03838", AccentInfo: "#5A45B8", SurfaceAlpha: 0.62, SurfaceBlur: 28, SurfaceGlow: 0.5, RadiusScale: 1.3, Sheen: 0.2, Character: "glass"},
		// Lime Soda: lime and bubbles, iced
		"lime-soda-dark":  {Name: "Lime Soda [dark]", TextPrimary: "#F0FAE6", TextSecondary: "#BCD8A8", TextTertiary: "#94B480", BackgroundPrimary: "#0A120A", BackgroundSecondary: "#111C10", BackgroundDots: "#1B2A18", BackgroundModal: "rgba(10, 18, 10, 0.9)", BorderPrimary: "#2C4228", BorderSecondary: "#1F301C", AccentPrimary: "#B8F060", AccentSuccess: "#5EE0A8", AccentWarning: "#FFC857", AccentError: "#FF7F7F", AccentInfo: "#7FC8FF", SurfaceAlpha: 0.55, SurfaceBlur: 20, SurfaceGlow: 1, RadiusScale: 1.55, Sheen: 0.5, Character: "glass"},
		"lime-soda-light": {Name: "Lime Soda [light]", TextPrimary: "#16240E", TextSecondary: "#3E5230", TextTertiary: "#58704A", BackgroundPrimary: "#F6FBEF", BackgroundSecondary: "#ECF5E0", BackgroundDots: "#DCEACB", BackgroundModal: "rgba(246, 251, 239, 0.92)", BorderPrimary: "#C6DCAE", BorderSecondary: "#E2EED4", AccentPrimary: "#3F7A00", AccentSuccess: "#137045", AccentWarning: "#8A5500", AccentError: "#B3302F", AccentInfo: "#1F5FA8", SurfaceAlpha: 0.55, SurfaceBlur: 20, SurfaceGlow: 1, RadiusScale: 1.55, Sheen: 0.5, Character: "glass"},
		// Rosewater Pane: rose glass, soft afternoon
		"rosewater-pane-dark":  {Name: "Rosewater Pane [dark]", TextPrimary: "#FBEDF2", TextSecondary: "#DDB9C6", TextTertiary: "#B8929F", BackgroundPrimary: "#150D11", BackgroundSecondary: "#1F1419", BackgroundDots: "#2D1E25", BackgroundModal: "rgba(21, 13, 17, 0.9)", BorderPrimary: "#46303A", BorderSecondary: "#33222A", AccentPrimary: "#F29BB5", AccentSuccess: "#8AD8B0", AccentWarning: "#F4BE70", AccentError: "#FF7B7B", AccentInfo: "#A8B4FF", SurfaceAlpha: 0.58, SurfaceBlur: 22, SurfaceGlow: 0.6, RadiusScale: 1.5, Sheen: 0.3, Character: "glass"},
		"rosewater-pane-light": {Name: "Rosewater Pane [light]", TextPrimary: "#2C1520", TextSecondary: "#5E3A48", TextTertiary: "#7A5664", BackgroundPrimary: "#FCF5F7", BackgroundSecondary: "#F6EAEE", BackgroundDots: "#EDD9E0", BackgroundModal: "rgba(252, 245, 247, 0.92)", BorderPrimary: "#E0C2CD", BorderSecondary: "#F0E0E6", AccentPrimary: "#A63562", AccentSuccess: "#2A7050", AccentWarning: "#8A5500", AccentError: "#B3262E", AccentInfo: "#4150B8", SurfaceAlpha: 0.58, SurfaceBlur: 22, SurfaceGlow: 0.6, RadiusScale: 1.5, Sheen: 0.3, Character: "glass"},

		// Lacquer ─────────────────────────────────────────────────────
		// Gloss Cinnabar: vermilion lacquer, black ground, gold line
		"gloss-cinnabar-dark":  {Name: "Gloss Cinnabar [dark]", TextPrimary: "#FBEDE8", TextSecondary: "#D9B4A8", TextTertiary: "#B48C80", BackgroundPrimary: "#0D0706", BackgroundSecondary: "#170C0A", BackgroundDots: "#231310", BackgroundModal: "rgba(13, 7, 6, 0.9)", BorderPrimary: "#3C1C17", BorderSecondary: "#2A1410", AccentPrimary: "#F0503A", AccentSuccess: "#6FD8A0", AccentWarning: "#E8B64C", AccentError: "#FF8A9A", AccentInfo: "#8FB4F4", SurfaceBlur: 14, SurfaceGlow: 0.8, RadiusScale: 1.15, LabelWeight: 700, Sheen: 0.95, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-cinnabar-light": {Name: "Gloss Cinnabar [light]", TextPrimary: "#2A0F0A", TextSecondary: "#5E2E24", TextTertiary: "#7A4A40", BackgroundPrimary: "#FCF5F2", BackgroundSecondary: "#F6E8E3", BackgroundDots: "#ECD5CD", BackgroundModal: "rgba(252, 245, 242, 0.92)", BorderPrimary: "#E0BDB2", BorderSecondary: "#F0DDD6", AccentPrimary: "#B8260F", AccentSuccess: "#1F7048", AccentWarning: "#8A5A00", AccentError: "#9C1B3A", AccentInfo: "#2E57B0", SurfaceBlur: 14, SurfaceGlow: 0.8, RadiusScale: 1.15, LabelWeight: 700, Sheen: 0.95, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		// Gloss Jade: jade green, stone-cool, polished
		"gloss-jade-dark":  {Name: "Gloss Jade [dark]", TextPrimary: "#E6FAF1", TextSecondary: "#A8D6C2", TextTertiary: "#80B09C", BackgroundPrimary: "#06110D", BackgroundSecondary: "#0B1A14", BackgroundDots: "#12271E", BackgroundModal: "rgba(6, 17, 13, 0.9)", BorderPrimary: "#1E4032", BorderSecondary: "#152E24", AccentPrimary: "#3FC49A", AccentSuccess: "#9BE36B", AccentWarning: "#F2C45A", AccentError: "#FF7F86", AccentInfo: "#7FB8FF", SurfaceBlur: 16, SurfaceGlow: 0.7, RadiusScale: 1.3, LabelWeight: 600, Sheen: 0.85, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-jade-light": {Name: "Gloss Jade [light]", TextPrimary: "#0A2419", TextSecondary: "#2B5040", TextTertiary: "#476B5B", BackgroundPrimary: "#F1FAF6", BackgroundSecondary: "#E3F3EC", BackgroundDots: "#CDE7DB", BackgroundModal: "rgba(241, 250, 246, 0.92)", BorderPrimary: "#B0D6C4", BorderSecondary: "#D6ECE2", AccentPrimary: "#0B7A57", AccentSuccess: "#3A7A10", AccentWarning: "#8A5700", AccentError: "#B02C3A", AccentInfo: "#2458B0", SurfaceBlur: 16, SurfaceGlow: 0.7, RadiusScale: 1.3, LabelWeight: 600, Sheen: 0.85, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		// Gloss Aubergine: plum lacquer, a glint of magenta
		"gloss-aubergine-dark":  {Name: "Gloss Aubergine [dark]", TextPrimary: "#F8EDFA", TextSecondary: "#D6B8DC", TextTertiary: "#B090B8", BackgroundPrimary: "#100912", BackgroundSecondary: "#190F1C", BackgroundDots: "#26172A", BackgroundModal: "rgba(16, 9, 18, 0.9)", BorderPrimary: "#3E2644", BorderSecondary: "#2C1B31", AccentPrimary: "#D96BD0", AccentSuccess: "#6FDDB0", AccentWarning: "#F4C064", AccentError: "#FF7B8C", AccentInfo: "#8FB0FF", SurfaceBlur: 18, SurfaceGlow: 0.9, RadiusScale: 1.35, LabelWeight: 600, Sheen: 0.9, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-aubergine-light": {Name: "Gloss Aubergine [light]", TextPrimary: "#26102A", TextSecondary: "#553A5C", TextTertiary: "#715676", BackgroundPrimary: "#FBF5FC", BackgroundSecondary: "#F3E8F5", BackgroundDots: "#E6D4EA", BackgroundModal: "rgba(251, 245, 252, 0.92)", BorderPrimary: "#D6BCDC", BorderSecondary: "#EADCEE", AccentPrimary: "#9A2894", AccentSuccess: "#1F7050", AccentWarning: "#8A5500", AccentError: "#B02840", AccentInfo: "#3A52B8", SurfaceBlur: 18, SurfaceGlow: 0.9, RadiusScale: 1.35, LabelWeight: 600, Sheen: 0.9, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		// Gloss Butterscotch: caramel coat, warm and sticky-bright
		"gloss-butterscotch-dark":  {Name: "Gloss Butterscotch [dark]", TextPrimary: "#FCF1DE", TextSecondary: "#DCC49C", TextTertiary: "#B69E78", BackgroundPrimary: "#120C05", BackgroundSecondary: "#1C1409", BackgroundDots: "#2A1E0F", BackgroundModal: "rgba(18, 12, 5, 0.9)", BorderPrimary: "#44321A", BorderSecondary: "#302312", AccentPrimary: "#F2A93B", AccentSuccess: "#8FD89A", AccentWarning: "#FFD27A", AccentError: "#FF8577", AccentInfo: "#8FB6F6", SurfaceBlur: 12, SurfaceGlow: 0.8, RadiusScale: 1.5, LabelWeight: 700, Sheen: 1, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"gloss-butterscotch-light": {Name: "Gloss Butterscotch [light]", TextPrimary: "#2A1B06", TextSecondary: "#5C4422", TextTertiary: "#78603E", BackgroundPrimary: "#FDF8EE", BackgroundSecondary: "#F7EEDA", BackgroundDots: "#EDDFC0", BackgroundModal: "rgba(253, 248, 238, 0.92)", BorderPrimary: "#E0CBA0", BorderSecondary: "#F0E4CA", AccentPrimary: "#9A5A00", AccentSuccess: "#2E6E30", AccentWarning: "#8A4A00", AccentError: "#B0302A", AccentInfo: "#2F58B0", SurfaceBlur: 12, SurfaceGlow: 0.8, RadiusScale: 1.5, LabelWeight: 700, Sheen: 1, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},

		// Carbon ──────────────────────────────────────────────────────
		// Kevlar Weave: yellow aramid on black weave
		"kevlar-weave-dark":  {Name: "Kevlar Weave [dark]", TextPrimary: "#F6F0D8", TextSecondary: "#CFC49A", TextTertiary: "#A89E78", BackgroundPrimary: "#0B0A06", BackgroundSecondary: "#14120B", BackgroundDots: "#201D12", BackgroundModal: "rgba(11, 10, 6, 0.9)", BorderPrimary: "#35301E", BorderSecondary: "#262214", AccentPrimary: "#E8C547", AccentSuccess: "#7FD48A", AccentWarning: "#F29B4C", AccentError: "#FF6B6B", AccentInfo: "#7FB0F0", RadiusScale: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.08em", LabelWeight: 700, Sheen: 0.25, Character: "carbon", GrainAngle: 45, GrainScale: 0.9, Depth: "glass", Effects: "off", Surface: "glass"},
		"kevlar-weave-light": {Name: "Kevlar Weave [light]", TextPrimary: "#1F1C0C", TextSecondary: "#4E4828", TextTertiary: "#6A6444", BackgroundPrimary: "#FAF8EF", BackgroundSecondary: "#F1EEDC", BackgroundDots: "#E3DEC2", BackgroundModal: "rgba(250, 248, 239, 0.92)", BorderPrimary: "#D2CAA2", BorderSecondary: "#E8E3CC", AccentPrimary: "#7A6400", AccentSuccess: "#2A6A30", AccentWarning: "#9A4A00", AccentError: "#B0282A", AccentInfo: "#2C56A8", RadiusScale: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.08em", LabelWeight: 700, Sheen: 0.25, Character: "carbon", GrainAngle: 45, GrainScale: 0.9, Depth: "glass", Effects: "off", Surface: "glass"},
		// Graphite Twill: graphite twill, one blue thread
		"graphite-twill-dark":  {Name: "Graphite Twill [dark]", TextPrimary: "#EBEEF2", TextSecondary: "#B2B9C2", TextTertiary: "#8B939D", BackgroundPrimary: "#0A0C0F", BackgroundSecondary: "#121519", BackgroundDots: "#1C2026", BackgroundModal: "rgba(10, 12, 15, 0.9)", BorderPrimary: "#2C323A", BorderSecondary: "#1F242B", AccentPrimary: "#5AA9E6", AccentSuccess: "#6FD1A8", AccentWarning: "#F0BE5E", AccentError: "#F07C7C", AccentInfo: "#B49CF2", RadiusScale: 0.6, Sheen: 0.2, Character: "carbon", GrainAngle: 30, GrainScale: 0.75, Depth: "glass", Effects: "off", Surface: "glass"},
		"graphite-twill-light": {Name: "Graphite Twill [light]", TextPrimary: "#14181D", TextSecondary: "#3E454E", TextTertiary: "#5A626B", BackgroundPrimary: "#F5F6F8", BackgroundSecondary: "#EBEDF0", BackgroundDots: "#DCDFE4", BackgroundModal: "rgba(245, 246, 248, 0.92)", BorderPrimary: "#C7CCD3", BorderSecondary: "#E2E5E9", AccentPrimary: "#17629E", AccentSuccess: "#1C6E4C", AccentWarning: "#855400", AccentError: "#A83232", AccentInfo: "#5C44B0", RadiusScale: 0.6, Sheen: 0.2, Character: "carbon", GrainAngle: 30, GrainScale: 0.75, Depth: "glass", Effects: "off", Surface: "glass"},
		// Race Livery: carbon body, team red, a white number
		"race-livery-dark":  {Name: "Race Livery [dark]", TextPrimary: "#F4F4F6", TextSecondary: "#BDBDC4", TextTertiary: "#94949C", BackgroundPrimary: "#09090B", BackgroundSecondary: "#111114", BackgroundDots: "#1B1B20", BackgroundModal: "rgba(9, 9, 11, 0.9)", BorderPrimary: "#2C2C33", BorderSecondary: "#202026", AccentPrimary: "#E63946", AccentSuccess: "#4CD98A", AccentWarning: "#F7B538", AccentError: "#FF7A59", AccentInfo: "#6FA8FF", RadiusScale: 0.4, LabelTransform: "uppercase", LabelSpacing: "0.1em", LabelWeight: 800, Sheen: 0.35, Character: "carbon", GrainAngle: 60, GrainScale: 1, Depth: "glass", Effects: "off", Surface: "glass"},
		"race-livery-light": {Name: "Race Livery [light]", TextPrimary: "#141417", TextSecondary: "#404047", TextTertiary: "#5C5C64", BackgroundPrimary: "#F6F6F7", BackgroundSecondary: "#ECECEE", BackgroundDots: "#DDDDE0", BackgroundModal: "rgba(246, 246, 247, 0.92)", BorderPrimary: "#C9C9CE", BorderSecondary: "#E4E4E7", AccentPrimary: "#C1121F", AccentSuccess: "#17753F", AccentWarning: "#8A5500", AccentError: "#A3361C", AccentInfo: "#2553B0", RadiusScale: 0.4, LabelTransform: "uppercase", LabelSpacing: "0.1em", LabelWeight: 800, Sheen: 0.35, Character: "carbon", GrainAngle: 60, GrainScale: 1, Depth: "glass", Effects: "off", Surface: "glass"},
		// Forged Titanium: forged weave, titanium blue-violet
		"forged-titanium-dark":  {Name: "Forged Titanium [dark]", TextPrimary: "#EFEDF6", TextSecondary: "#BAB6CC", TextTertiary: "#938FA8", BackgroundPrimary: "#0B0A10", BackgroundSecondary: "#131219", BackgroundDots: "#1E1C26", BackgroundModal: "rgba(11, 10, 16, 0.9)", BorderPrimary: "#302D3E", BorderSecondary: "#23212D", AccentPrimary: "#8C7CF0", AccentSuccess: "#63D6B8", AccentWarning: "#F2C063", AccentError: "#F57A93", AccentInfo: "#5EC7E8", RadiusScale: 0.7, Sheen: 0.3, Character: "carbon", GrainAngle: 15, GrainScale: 0.85, Depth: "glass", Effects: "off", Surface: "glass"},
		"forged-titanium-light": {Name: "Forged Titanium [light]", TextPrimary: "#17151F", TextSecondary: "#433F54", TextTertiary: "#5F5B70", BackgroundPrimary: "#F6F5F9", BackgroundSecondary: "#ECEAF2", BackgroundDots: "#DEDBE8", BackgroundModal: "rgba(246, 245, 249, 0.92)", BorderPrimary: "#CAC6D9", BorderSecondary: "#E4E1EC", AccentPrimary: "#4E3CC0", AccentSuccess: "#157060", AccentWarning: "#8A5500", AccentError: "#AE2A4A", AccentInfo: "#086C88", RadiusScale: 0.7, Sheen: 0.3, Character: "carbon", GrainAngle: 15, GrainScale: 0.85, Depth: "glass", Effects: "off", Surface: "glass"},

		// Matrix ──────────────────────────────────────────────────────
		// Matrix Rain: phosphor green on black, falling
		"matrix-rain-dark":  {Name: "Matrix Rain [dark]", TextPrimary: "#C8FFD8", TextSecondary: "#6FE89A", TextTertiary: "#3FBF6C", BackgroundPrimary: "#000A03", BackgroundSecondary: "#021206", BackgroundDots: "#062010", BackgroundModal: "rgba(0, 10, 3, 0.9)", BorderPrimary: "#0E3A1C", BorderSecondary: "#082814", AccentPrimary: "#00FF66", AccentSuccess: "#00FF66", AccentWarning: "#E6FF4D", AccentError: "#FF4D4D", AccentInfo: "#4DFFE1", Character: "terminal"},
		"matrix-rain-light": {Name: "Matrix Rain [light]", TextPrimary: "#022A10", TextSecondary: "#0E5A2A", TextTertiary: "#1E6E3A", BackgroundPrimary: "#F3FCF5", BackgroundSecondary: "#E6F7EA", BackgroundDots: "#D0EED8", BackgroundModal: "rgba(243, 252, 245, 0.92)", BorderPrimary: "#A8DCB6", BorderSecondary: "#DDF2E3", AccentPrimary: "#007A30", AccentSuccess: "#007A30", AccentWarning: "#6A6A00", AccentError: "#B01E1E", AccentInfo: "#006E66", Character: "terminal"},
		// Matrix Redpill: red phosphor, no way back
		"matrix-redpill-dark":  {Name: "Matrix Redpill [dark]", TextPrimary: "#FFD8D2", TextSecondary: "#FF8A7A", TextTertiary: "#E0584A", BackgroundPrimary: "#0A0000", BackgroundSecondary: "#140202", BackgroundDots: "#240606", BackgroundModal: "rgba(10, 0, 0, 0.9)", BorderPrimary: "#420E0E", BorderSecondary: "#2E0808", AccentPrimary: "#FF3B30", AccentSuccess: "#FF9F43", AccentWarning: "#FFD166", AccentError: "#FFFFFF", AccentInfo: "#FF7AC8", Character: "terminal"},
		"matrix-redpill-light": {Name: "Matrix Redpill [light]", TextPrimary: "#2E0400", TextSecondary: "#6A1208", TextTertiary: "#8A2A1C", BackgroundPrimary: "#FDF4F3", BackgroundSecondary: "#F8E6E4", BackgroundDots: "#F0D0CC", BackgroundModal: "rgba(253, 244, 243, 0.92)", BorderPrimary: "#E4AEA8", BorderSecondary: "#F2DCD9", AccentPrimary: "#C0180A", AccentSuccess: "#9A4A00", AccentWarning: "#8A5500", AccentError: "#7A0A0A", AccentInfo: "#A01A72", Character: "terminal"},
		// Matrix Bluepill: blue phosphor, comfortable and false
		"matrix-bluepill-dark":  {Name: "Matrix Bluepill [dark]", TextPrimary: "#D2F0FF", TextSecondary: "#78C8FF", TextTertiary: "#4EA0DC", BackgroundPrimary: "#00060C", BackgroundSecondary: "#021020", BackgroundDots: "#061C34", BackgroundModal: "rgba(0, 6, 12, 0.9)", BorderPrimary: "#0E3258", BorderSecondary: "#08223E", AccentPrimary: "#3DB8FF", AccentSuccess: "#3DFFB0", AccentWarning: "#FFD84D", AccentError: "#FF6B6B", AccentInfo: "#A89CFF", Character: "terminal"},
		"matrix-bluepill-light": {Name: "Matrix Bluepill [light]", TextPrimary: "#021B30", TextSecondary: "#0C4470", TextTertiary: "#1E5A88", BackgroundPrimary: "#F3F9FD", BackgroundSecondary: "#E4F1FA", BackgroundDots: "#CCE3F4", BackgroundModal: "rgba(243, 249, 253, 0.92)", BorderPrimary: "#A6CCEA", BorderSecondary: "#DAEAF7", AccentPrimary: "#005F99", AccentSuccess: "#007A52", AccentWarning: "#7A5A00", AccentError: "#B02020", AccentInfo: "#4A34B0", Character: "terminal"},
		// Matrix Construct: white void, green code, no walls
		"matrix-construct-dark":  {Name: "Matrix Construct [dark]", TextPrimary: "#F2F7F4", TextSecondary: "#B8C4BD", TextTertiary: "#8E9C94", BackgroundPrimary: "#0C0E0D", BackgroundSecondary: "#141816", BackgroundDots: "#1E2420", BackgroundModal: "rgba(12, 14, 13, 0.9)", BorderPrimary: "#2E3832", BorderSecondary: "#222A25", AccentPrimary: "#3DFF8C", AccentSuccess: "#3DFF8C", AccentWarning: "#F4E04D", AccentError: "#FF6B6B", AccentInfo: "#8CD8FF", LabelSpacing: "0.22em", Character: "terminal"},
		"matrix-construct-light": {Name: "Matrix Construct [light]", TextPrimary: "#0E1411", TextSecondary: "#34403A", TextTertiary: "#4E5A54", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#F4F6F5", BackgroundDots: "#E6EBE8", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#CFD8D3", BorderSecondary: "#EBEFED", AccentPrimary: "#0A7A3C", AccentSuccess: "#0A7A3C", AccentWarning: "#7A6600", AccentError: "#B02424", AccentInfo: "#1E5CA8", LabelSpacing: "0.22em", Character: "terminal"},

		// Aurora ──────────────────────────────────────────────────────
		// Borealis Veil: green and violet over a dark north
		"borealis-veil-dark":  {Name: "Borealis Veil [dark]", TextPrimary: "#E6F6F2", TextSecondary: "#A8CEC6", TextTertiary: "#80A89E", BackgroundPrimary: "#050B10", BackgroundSecondary: "#0B141C", BackgroundDots: "#12202C", BackgroundModal: "rgba(5, 11, 16, 0.9)", BorderPrimary: "#1E3444", BorderSecondary: "#152634", AccentPrimary: "#4FE3A6", AccentSuccess: "#9BE36B", AccentWarning: "#F4C45A", AccentError: "#FF7F9A", AccentInfo: "#B08CFF", SurfaceGlow: 0.9, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"borealis-veil-light": {Name: "Borealis Veil [light]", TextPrimary: "#0A1C22", TextSecondary: "#2E4A52", TextTertiary: "#4A666E", BackgroundPrimary: "#F3F8F9", BackgroundSecondary: "#E6F0F1", BackgroundDots: "#D2E2E4", BackgroundModal: "rgba(243, 248, 249, 0.92)", BorderPrimary: "#B8D0D4", BorderSecondary: "#DAE8EA", AccentPrimary: "#0A7A54", AccentSuccess: "#3A7212", AccentWarning: "#8A5600", AccentError: "#B02850", AccentInfo: "#5A3CC0", SurfaceGlow: 0.9, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		// Solar Wind: magenta and orange streaming past
		"solar-wind-dark":  {Name: "Solar Wind [dark]", TextPrimary: "#FCEAF4", TextSecondary: "#DDB0C8", TextTertiary: "#B888A2", BackgroundPrimary: "#10060E", BackgroundSecondary: "#1A0C18", BackgroundDots: "#281424", BackgroundModal: "rgba(16, 6, 14, 0.9)", BorderPrimary: "#42203A", BorderSecondary: "#301829", AccentPrimary: "#FF5CA8", AccentSuccess: "#5FE0B0", AccentWarning: "#FFA94D", AccentError: "#FF6B5C", AccentInfo: "#7FB4FF", SurfaceGlow: 1, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"solar-wind-light": {Name: "Solar Wind [light]", TextPrimary: "#2C0A20", TextSecondary: "#5E2C4A", TextTertiary: "#7A4866", BackgroundPrimary: "#FDF4F8", BackgroundSecondary: "#F8E6EF", BackgroundDots: "#F0D2E1", BackgroundModal: "rgba(253, 244, 248, 0.92)", BorderPrimary: "#E4B8CE", BorderSecondary: "#F2DDE8", AccentPrimary: "#B0156A", AccentSuccess: "#127050", AccentWarning: "#9A4A00", AccentError: "#A8261A", AccentInfo: "#2E54B0", SurfaceGlow: 1, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		// Nebula Nursery: pink and teal gas, star-dust dots
		"nebula-nursery-dark":  {Name: "Nebula Nursery [dark]", TextPrimary: "#F2ECFF", TextSecondary: "#C4B4E8", TextTertiary: "#9C8CC2", BackgroundPrimary: "#0A0714", BackgroundSecondary: "#120D20", BackgroundDots: "#1E1632", BackgroundModal: "rgba(10, 7, 20, 0.9)", BorderPrimary: "#30244E", BorderSecondary: "#241B3C", AccentPrimary: "#FF7EC8", AccentSuccess: "#58E0D0", AccentWarning: "#FFD27A", AccentError: "#FF6F7F", AccentInfo: "#7DA8FF", SurfaceGlow: 1, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"nebula-nursery-light": {Name: "Nebula Nursery [light]", TextPrimary: "#1A1030", TextSecondary: "#48386A", TextTertiary: "#645486", BackgroundPrimary: "#F8F5FE", BackgroundSecondary: "#EFE9FB", BackgroundDots: "#E0D6F5", BackgroundModal: "rgba(248, 245, 254, 0.92)", BorderPrimary: "#CCBCEE", BorderSecondary: "#E6DCF8", AccentPrimary: "#AE1F78", AccentSuccess: "#0E6E66", AccentWarning: "#8A5500", AccentError: "#B0243C", AccentInfo: "#3048B8", SurfaceGlow: 1, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		// Polar Dawn: blush dawn low over pale ice
		"polar-dawn-dark":  {Name: "Polar Dawn [dark]", TextPrimary: "#F0F0FA", TextSecondary: "#BCBED6", TextTertiary: "#9496B0", BackgroundPrimary: "#0B0C14", BackgroundSecondary: "#13151F", BackgroundDots: "#1D2030", BackgroundModal: "rgba(11, 12, 20, 0.9)", BorderPrimary: "#2E3248", BorderSecondary: "#222536", AccentPrimary: "#FFB4C8", AccentSuccess: "#8CE0C0", AccentWarning: "#FFD08A", AccentError: "#FF8A8A", AccentInfo: "#8CC4FF", SurfaceGlow: 0.7, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"polar-dawn-light": {Name: "Polar Dawn [light]", TextPrimary: "#171828", TextSecondary: "#43465E", TextTertiary: "#5E6178", BackgroundPrimary: "#FBFAFE", BackgroundSecondary: "#F2F1F9", BackgroundDots: "#E3E2F0", BackgroundModal: "rgba(251, 250, 254, 0.92)", BorderPrimary: "#CFCDE4", BorderSecondary: "#E8E7F3", AccentPrimary: "#A83A5E", AccentSuccess: "#1E6E54", AccentWarning: "#8A5500", AccentError: "#B02C2C", AccentInfo: "#2458A8", SurfaceGlow: 0.7, Character: "aurora", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},

		// Frost ───────────────────────────────────────────────────────
		// Hoarfrost: white fur of ice on every edge
		"hoarfrost-dark":  {Name: "Hoarfrost [dark]", TextPrimary: "#EEF5FB", TextSecondary: "#B6C6D6", TextTertiary: "#8C9EB0", BackgroundPrimary: "#0A0F14", BackgroundSecondary: "#111820", BackgroundDots: "#1A242E", BackgroundModal: "rgba(10, 15, 20, 0.9)", BorderPrimary: "#2A3846", BorderSecondary: "#1E2A36", AccentPrimary: "#8FD3FF", AccentSuccess: "#8FE3C4", AccentWarning: "#F0CC80", AccentError: "#F29A9A", AccentInfo: "#B8A8FF", SurfaceAlpha: 0.78, SurfaceBlur: 30, RadiusScale: 1.25, Character: "frost"},
		"hoarfrost-light": {Name: "Hoarfrost [light]", TextPrimary: "#101A24", TextSecondary: "#3A4A5A", TextTertiary: "#566676", BackgroundPrimary: "#F7FAFD", BackgroundSecondary: "#EDF3F9", BackgroundDots: "#DDE7F1", BackgroundModal: "rgba(247, 250, 253, 0.92)", BorderPrimary: "#C8D6E4", BorderSecondary: "#E3EBF4", AccentPrimary: "#1C6AA4", AccentSuccess: "#1E6E54", AccentWarning: "#855800", AccentError: "#A83838", AccentInfo: "#5040B0", SurfaceAlpha: 0.78, SurfaceBlur: 30, RadiusScale: 1.25, Character: "frost"},
		// Frozen Lavender: lilac under a skin of frost
		"frozen-lavender-dark":  {Name: "Frozen Lavender [dark]", TextPrimary: "#F2EEFA", TextSecondary: "#C2B8D8", TextTertiary: "#9A90B2", BackgroundPrimary: "#0E0C14", BackgroundSecondary: "#16131E", BackgroundDots: "#221D2C", BackgroundModal: "rgba(14, 12, 20, 0.9)", BorderPrimary: "#342D44", BorderSecondary: "#272134", AccentPrimary: "#B7A6FF", AccentSuccess: "#8FDCC0", AccentWarning: "#F2CA7E", AccentError: "#F496A8", AccentInfo: "#8FC4F4", SurfaceAlpha: 0.8, SurfaceBlur: 28, RadiusScale: 1.3, Character: "frost"},
		"frozen-lavender-light": {Name: "Frozen Lavender [light]", TextPrimary: "#1A1626", TextSecondary: "#473E5E", TextTertiary: "#62597A", BackgroundPrimary: "#F9F7FD", BackgroundSecondary: "#F0EDF8", BackgroundDots: "#E2DDF0", BackgroundModal: "rgba(249, 247, 253, 0.92)", BorderPrimary: "#CEC6E4", BorderSecondary: "#E8E3F3", AccentPrimary: "#5C44B8", AccentSuccess: "#1F6E56", AccentWarning: "#855800", AccentError: "#A83450", AccentInfo: "#1F60A0", SurfaceAlpha: 0.8, SurfaceBlur: 28, RadiusScale: 1.3, Character: "frost"},
		// Frost Fern: green-white ferns of ice
		"frost-fern-dark":  {Name: "Frost Fern [dark]", TextPrimary: "#EAF8F2", TextSecondary: "#AED0C2", TextTertiary: "#86AA9C", BackgroundPrimary: "#08110E", BackgroundSecondary: "#0F1A16", BackgroundDots: "#172620", BackgroundModal: "rgba(8, 17, 14, 0.9)", BorderPrimary: "#243A32", BorderSecondary: "#1A2C25", AccentPrimary: "#7FE0B0", AccentSuccess: "#B4E07A", AccentWarning: "#F2C878", AccentError: "#F49494", AccentInfo: "#8CC0F8", SurfaceAlpha: 0.76, SurfaceBlur: 30, RadiusScale: 1.15, Character: "frost"},
		"frost-fern-light": {Name: "Frost Fern [light]", TextPrimary: "#0E2018", TextSecondary: "#344E42", TextTertiary: "#50685C", BackgroundPrimary: "#F5FBF8", BackgroundSecondary: "#EAF4EF", BackgroundDots: "#D8EAE1", BackgroundModal: "rgba(245, 251, 248, 0.92)", BorderPrimary: "#C0DACD", BorderSecondary: "#E0EFE8", AccentPrimary: "#11704A", AccentSuccess: "#4A6E14", AccentWarning: "#855800", AccentError: "#A83838", AccentInfo: "#2A5AA8", SurfaceAlpha: 0.76, SurfaceBlur: 30, RadiusScale: 1.15, Character: "frost"},
		// Winter Ember: cold pane, warm glow behind
		"winter-ember-dark":  {Name: "Winter Ember [dark]", TextPrimary: "#F4F1F4", TextSecondary: "#C4BEC6", TextTertiary: "#9C969E", BackgroundPrimary: "#0E0D10", BackgroundSecondary: "#171519", BackgroundDots: "#221F25", BackgroundModal: "rgba(14, 13, 16, 0.9)", BorderPrimary: "#35313A", BorderSecondary: "#28252C", AccentPrimary: "#F5A962", AccentSuccess: "#8CD9A8", AccentWarning: "#FFD27A", AccentError: "#FF7F7F", AccentInfo: "#8EC0F4", SurfaceAlpha: 0.82, SurfaceBlur: 26, SurfaceGlow: 0.8, RadiusScale: 1.2, Character: "frost"},
		"winter-ember-light": {Name: "Winter Ember [light]", TextPrimary: "#1A171C", TextSecondary: "#474249", TextTertiary: "#625D65", BackgroundPrimary: "#FAF9FA", BackgroundSecondary: "#F1EFF1", BackgroundDots: "#E3E0E4", BackgroundModal: "rgba(250, 249, 250, 0.92)", BorderPrimary: "#D0CCD2", BorderSecondary: "#E8E5E9", AccentPrimary: "#A0540A", AccentSuccess: "#1F6E48", AccentWarning: "#855000", AccentError: "#A83232", AccentInfo: "#2A5AA8", SurfaceAlpha: 0.82, SurfaceBlur: 26, SurfaceGlow: 0.8, RadiusScale: 1.2, Character: "frost"},

		// Neutrals: a neutral palette under glass, one backdrop each
		"neutral-dark":   {Name: "Neutral [dark]", TextPrimary: "#E8E8E8", TextSecondary: "#BEBEBE", TextTertiary: "#989898", BackgroundPrimary: "#0F0F0F", BackgroundSecondary: "#181818", BackgroundDots: "#222222", BackgroundModal: "rgba(15, 15, 15, 0.9)", BorderPrimary: "#303030", BorderSecondary: "#222222", AccentPrimary: "#4BC98F", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "ink", Collection: "neutrals"},
		"neutral-light":  {Name: "Neutral [light]", TextPrimary: "#1B1B1B", TextSecondary: "#424242", TextTertiary: "#5D5D5D", BackgroundPrimary: "#F3F3F3", BackgroundSecondary: "#FAFAFA", BackgroundDots: "#E8E8E8", BackgroundModal: "rgba(243, 243, 243, 0.92)", BorderPrimary: "#D1D1D1", BorderSecondary: "#E1E1E1", AccentPrimary: "#007A46", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "ink", Collection: "neutrals"},
		"stone-dark":     {Name: "Stone [dark]", TextPrimary: "#EDE7DF", TextSecondary: "#C3BDB6", TextTertiary: "#9D9790", BackgroundPrimary: "#130F0A", BackgroundSecondary: "#1C1712", BackgroundDots: "#25211B", BackgroundModal: "rgba(19, 15, 10, 0.9)", BorderPrimary: "#342F2A", BorderSecondary: "#25211B", AccentPrimary: "#E69C3A", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "paper", Collection: "neutrals"},
		"stone-light":    {Name: "Stone [light]", TextPrimary: "#1E1A15", TextSecondary: "#47413C", TextTertiary: "#625D56", BackgroundPrimary: "#F9F2EB", BackgroundSecondary: "#FFF9F2", BackgroundDots: "#EDE7DF", BackgroundModal: "rgba(249, 242, 235, 0.92)", BorderPrimary: "#D6D0C9", BorderSecondary: "#E7E0D9", AccentPrimary: "#945000", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "paper", Collection: "neutrals"},
		"gray-dark":      {Name: "Gray [dark]", TextPrimary: "#E2E9F0", TextSecondary: "#B8BEC5", TextTertiary: "#9399A0", BackgroundPrimary: "#0B1015", BackgroundSecondary: "#14191E", BackgroundDots: "#1D2227", BackgroundModal: "rgba(11, 16, 21, 0.9)", BorderPrimary: "#2C3136", BorderSecondary: "#1D2227", AccentPrimary: "#6EB0FF", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "frost", Collection: "neutrals"},
		"gray-light":     {Name: "Gray [light]", TextPrimary: "#161B20", TextSecondary: "#3E4349", TextTertiary: "#595E64", BackgroundPrimary: "#EEF4FB", BackgroundSecondary: "#F4FBFF", BackgroundDots: "#E2E9F0", BackgroundModal: "rgba(238, 244, 251, 0.92)", BorderPrimary: "#CBD2D9", BorderSecondary: "#DBE2E9", AccentPrimary: "#2063B0", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "frost", Collection: "neutrals"},
		"zinc-dark":      {Name: "Zinc [dark]", TextPrimary: "#E7E7ED", TextSecondary: "#BDBDC3", TextTertiary: "#97989D", BackgroundPrimary: "#0F0F13", BackgroundSecondary: "#18181C", BackgroundDots: "#212125", BackgroundModal: "rgba(15, 15, 19, 0.9)", BorderPrimary: "#303034", BorderSecondary: "#212125", AccentPrimary: "#B59BFD", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "carbon", Collection: "neutrals"},
		"zinc-light":     {Name: "Zinc [light]", TextPrimary: "#1A1A1E", TextSecondary: "#424247", TextTertiary: "#5D5D62", BackgroundPrimary: "#F3F3F9", BackgroundSecondary: "#F9F9FF", BackgroundDots: "#E7E7ED", BackgroundModal: "rgba(243, 243, 249, 0.92)", BorderPrimary: "#D0D0D6", BorderSecondary: "#E0E1E6", AccentPrimary: "#6A4FA9", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "carbon", Collection: "neutrals"},
		"slate-dark":     {Name: "Slate [dark]", TextPrimary: "#DCEAF4", TextSecondary: "#B3C0CA", TextTertiary: "#8E9AA4", BackgroundPrimary: "#071117", BackgroundSecondary: "#101A21", BackgroundDots: "#19232A", BackgroundModal: "rgba(7, 17, 23, 0.9)", BorderPrimary: "#27323A", BorderSecondary: "#19232A", AccentPrimary: "#3CBBF9", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", SurfaceAlpha: 0.55, SurfaceBlur: 12, RadiusScale: 1.3, LabelWeight: 700, Character: "glass", Depth: "rich", Surface: "glass", Collection: "neutrals"},
		"slate-light":    {Name: "Slate [light]", TextPrimary: "#121C23", TextSecondary: "#39444C", TextTertiary: "#545F68", BackgroundPrimary: "#E8F6FF", BackgroundSecondary: "#EFFCFF", BackgroundDots: "#DCEAF4", BackgroundModal: "rgba(232, 246, 255, 0.92)", BorderPrimary: "#C6D3DD", BorderSecondary: "#D6E3EE", AccentPrimary: "#006DA6", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", SurfaceAlpha: 0.55, SurfaceBlur: 12, RadiusScale: 1.3, LabelWeight: 700, Character: "glass", Depth: "rich", Surface: "glass", Collection: "neutrals"},
		"chalk-dark":     {Name: "Chalk [dark]", TextPrimary: "#E9E8E3", TextSecondary: "#BFBEB9", TextTertiary: "#999894", BackgroundPrimary: "#100F0C", BackgroundSecondary: "#191815", BackgroundDots: "#22221E", BackgroundModal: "rgba(16, 15, 12, 0.9)", BorderPrimary: "#31302D", BorderSecondary: "#22221E", AccentPrimary: "#F98B6F", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "paper", Collection: "neutrals"},
		"chalk-light":    {Name: "Chalk [light]", TextPrimary: "#1B1B17", TextSecondary: "#43423F", TextTertiary: "#5F5E5A", BackgroundPrimary: "#F8F7F2", BackgroundSecondary: "#FDFCF7", BackgroundDots: "#ECEBE7", BackgroundModal: "rgba(248, 247, 242, 0.92)", BorderPrimary: "#D8D7D3", BorderSecondary: "#E6E4E0", AccentPrimary: "#A33E25", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "paper", Collection: "neutrals"},
		"concrete-dark":  {Name: "Concrete [dark]", TextPrimary: "#EDEAE8", TextSecondary: "#C6C3C1", TextTertiary: "#A09E9C", BackgroundPrimary: "#232120", BackgroundSecondary: "#2D2B29", BackgroundDots: "#373533", BackgroundModal: "rgba(35, 33, 32, 0.9)", BorderPrimary: "#494745", BorderSecondary: "#373533", AccentPrimary: "#F49752", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "brushed", Collection: "neutrals"},
		"concrete-light": {Name: "Concrete [light]", TextPrimary: "#171614", TextSecondary: "#3A3736", TextTertiary: "#545250", BackgroundPrimary: "#E0DDDB", BackgroundSecondary: "#EAE7E5", BackgroundDots: "#D6D4D2", BackgroundModal: "rgba(224, 221, 219, 0.92)", BorderPrimary: "#C0BDBB", BorderSecondary: "#D0CDCB", AccentPrimary: "#964100", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "brushed", Collection: "neutrals"},
		"black-dark":     {Name: "Black [dark]", TextPrimary: "#EEEEEE", TextSecondary: "#C4C4C4", TextTertiary: "#989898", BackgroundPrimary: "#000000", BackgroundSecondary: "#070707", BackgroundDots: "#121212", BackgroundModal: "rgba(0, 0, 0, 0.9)", BorderPrimary: "#292929", BorderSecondary: "#161616", AccentPrimary: "#00D2D3", AccentSuccess: "#6EE7A8", AccentWarning: "#F2C265", AccentError: "#F58A8A", AccentInfo: "#6CAAF9", Character: "ink", Collection: "neutrals"},
		"black-light":    {Name: "Black [light]", TextPrimary: "#0B0B0B", TextSecondary: "#3A3A3A", TextTertiary: "#585858", BackgroundPrimary: "#FFFFFF", BackgroundSecondary: "#F7F7F7", BackgroundDots: "#EEEEEE", BackgroundModal: "rgba(255, 255, 255, 0.92)", BorderPrimary: "#D7D7D7", BorderSecondary: "#E4E4E4", AccentPrimary: "#007A7C", AccentSuccess: "#15803D", AccentWarning: "#92600A", AccentError: "#B42323", AccentInfo: "#1D4ED8", Character: "ink", Collection: "neutrals"},

		// Holidays ─────────────────────────────────────────────────────
		// Seasonal themes. Each keeps a real material underneath; the browser shows
		// them as the Holidays group (themeGroupFor), and theme-holidays.js draws
		// the snow, the tree, the lights and the village over the page.
		// Christmas Classic: pine green, gold and red, a tree in the corner
		"holiday-christmas-dark":  {Name: "Christmas Classic [dark]", TextPrimary: "#F3EEE2", TextSecondary: "#CBD3C8", TextTertiary: "#A3B3A7", BackgroundPrimary: "#0A2318", BackgroundSecondary: "#123326", BackgroundDots: "#1B4532", BackgroundModal: "rgba(10, 35, 24, 0.92)", BorderPrimary: "#2E5240", BorderSecondary: "#18342A", AccentPrimary: "#E8C766", AccentSuccess: "#5FC48A", AccentWarning: "#E8A23C", AccentError: "#F0566A", SurfaceAlpha: 0.35, Sheen: 0.5, RadiusScale: 1.1, LabelWeight: 700, Character: "lacquer", Depth: "glass", Surface: "glass", Backdrop: "frostedjuniper"},
		"holiday-christmas-light": {Name: "Christmas Classic [light]", TextPrimary: "#1E2A22", TextSecondary: "#435048", TextTertiary: "#5B685F", BackgroundPrimary: "#F6F2EA", BackgroundSecondary: "#FFFDF8", BackgroundDots: "#E7E0D2", BackgroundModal: "rgba(246, 242, 234, 0.93)", BorderPrimary: "#D6CDBC", BorderSecondary: "#E8E1D3", AccentPrimary: "#1F6B45", AccentSuccess: "#2C7A4B", AccentWarning: "#8F5D10", AccentError: "#B3192B", SurfaceAlpha: 0.35, Sheen: 0.5, RadiusScale: 1.1, LabelWeight: 700, Character: "lacquer", Depth: "glass", Surface: "glass", Backdrop: "frostedjuniper"},
		// Northern Lights: a polar night with the aurora moving over a pine forest
		"holiday-northern-lights-dark":  {Name: "Northern Lights [dark]", TextPrimary: "#EEF6FF", TextSecondary: "#BCCAE0", TextTertiary: "#96A7C4", BackgroundPrimary: "#050816", BackgroundSecondary: "#0D1734", BackgroundDots: "#142247", BackgroundModal: "rgba(5, 8, 22, 0.9)", BorderPrimary: "#25426C", BorderSecondary: "#152647", AccentPrimary: "#7EF0C8", AccentSuccess: "#3DFFB0", AccentWarning: "#FFD27A", AccentError: "#FF7A9E", SurfaceAlpha: 0.2, SurfaceBlur: 18, RadiusScale: 1.4, LabelWeight: 600, Character: "aurora", Depth: "glass", Glow: "off", Surface: "glass", Backdrop: "stars"},
		"holiday-northern-lights-light": {Name: "Northern Lights [light]", TextPrimary: "#22193D", TextSecondary: "#4A4266", TextTertiary: "#615879", BackgroundPrimary: "#EEE6F7", BackgroundSecondary: "#FAF7FD", BackgroundDots: "#DCD2EE", BackgroundModal: "rgba(238, 230, 247, 0.92)", BorderPrimary: "#CFC3E6", BorderSecondary: "#E2DAF0", AccentPrimary: "#5B32BE", AccentSuccess: "#0E7A58", AccentWarning: "#8A5200", AccentError: "#B8335F", SurfaceAlpha: 0.2, SurfaceBlur: 18, RadiusScale: 1.4, LabelWeight: 600, Character: "aurora", Depth: "glass", Glow: "off", Surface: "glass", Backdrop: "stars"},
		// Gingerbread Village: biscuit cards piped with icing, a village along the bottom
		"holiday-gingerbread-dark": {Name: "Gingerbread Village [dark]", TextPrimary: "#FFF3E4", TextSecondary: "#F0D3B4", TextTertiary: "#EFD2B4", BackgroundPrimary: "#1E130C", BackgroundSecondary: "#3B2416", BackgroundDots: "#2E1D12", BackgroundModal: "rgba(30, 19, 12, 0.92)", BorderPrimary: "#9A6538", BorderSecondary: "#5B3620", AccentPrimary: "#FF8AB3", AccentSuccess: "#7AD39A", AccentWarning: "#FFCF33", AccentError: "#FF6B6B", RadiusScale: 1.6, LabelWeight: 700, LabelTransform: "none", Character: "enamel", Backdrop: "gingerbread"},
		// Snow Globe: the page inside a glass globe on a wooden base; the snow settles on the cards and a page switch shakes it up
		"holiday-snow-globe-dark":  {Name: "Snow Globe [dark]", TextPrimary: "#EAF4FF", TextSecondary: "#BFD2EA", TextTertiary: "#9AB0CC", BackgroundPrimary: "#0C1E3E", BackgroundSecondary: "#13294F", BackgroundDots: "#1A3360", BackgroundModal: "rgba(12, 30, 62, 0.92)", BorderPrimary: "#2C4A7A", BorderSecondary: "#182E55", AccentPrimary: "#F2C46D", AccentSuccess: "#8EE3B4", AccentWarning: "#FFD27A", AccentError: "#FF7D92", SurfaceAlpha: 0.18, SurfaceBlur: 14, RadiusScale: 1.3, LabelWeight: 600, Character: "frost", Depth: "glass", Surface: "glass", Backdrop: "polarnight"},
		"holiday-snow-globe-light": {Name: "Snow Globe [light]", TextPrimary: "#172A44", TextSecondary: "#3D5470", TextTertiary: "#536984", BackgroundPrimary: "#E3EEF8", BackgroundSecondary: "#F5F9FD", BackgroundDots: "#D2E1EF", BackgroundModal: "rgba(227, 238, 248, 0.93)", BorderPrimary: "#B9CDE0", BorderSecondary: "#D3E1EE", AccentPrimary: "#8A5A12", AccentSuccess: "#1D6B45", AccentWarning: "#8A5200", AccentError: "#B3192B", SurfaceAlpha: 0.3, SurfaceBlur: 14, RadiusScale: 1.3, LabelWeight: 600, Character: "frost", Depth: "glass", Surface: "glass", Backdrop: "nordicfrost"},
		// Paper Advent: a cut-paper village lit from behind, one more window lit every day of December
		"holiday-paper-advent-dark":  {Name: "Paper Advent [dark]", TextPrimary: "#FBE8CC", TextSecondary: "#E6C9A2", TextTertiary: "#C9A57C", BackgroundPrimary: "#1C0F08", BackgroundSecondary: "#2E1A0F", BackgroundDots: "#3A2214", BackgroundModal: "rgba(28, 15, 8, 0.93)", BorderPrimary: "#7A4A2A", BorderSecondary: "#4A2A18", AccentPrimary: "#FFB347", AccentSuccess: "#8FD19E", AccentWarning: "#FFCF5A", AccentError: "#FF7A5C", RadiusScale: 0.6, LabelWeight: 700, LabelTransform: "none", Character: "paper", Backdrop: "emberash"},
		"holiday-paper-advent-light": {Name: "Paper Advent [light]", TextPrimary: "#2B1A0E", TextSecondary: "#4E3420", TextTertiary: "#634831", BackgroundPrimary: "#F3E6CF", BackgroundSecondary: "#FBF3E4", BackgroundDots: "#E6D4B5", BackgroundModal: "rgba(243, 230, 207, 0.94)", BorderPrimary: "#C9A77C", BorderSecondary: "#E0CCAA", AccentPrimary: "#B3361F", AccentSuccess: "#2F6B3A", AccentWarning: "#7A4E00", AccentError: "#A8231B", RadiusScale: 0.6, LabelWeight: 700, LabelTransform: "none", Character: "paper", Backdrop: "paperink"},
		// Nutcracker Theatre: a velvet stage behind a gold arch; the curtain opens when the page loads
		"holiday-nutcracker-dark":   {Name: "Nutcracker Theatre [dark]", TextPrimary: "#F6EAD2", TextSecondary: "#E2CFAE", TextTertiary: "#C4AE89", BackgroundPrimary: "#1C0409", BackgroundSecondary: "#3A0A14", BackgroundDots: "#2A0610", BackgroundModal: "rgba(28, 4, 9, 0.93)", BorderPrimary: "#8A6A2B", BorderSecondary: "#4A0713", AccentPrimary: "#E9C46A", AccentSuccess: "#8ED1A0", AccentWarning: "#FFC870", AccentError: "#FF7A8E", RadiusScale: 0.8, LabelWeight: 700, LabelTransform: "none", Character: "velvet", Depth: "flat", Glow: "soft", SurfaceAlpha: 0.2, Surface: "glass", Backdrop: "oxbloodleather"},
		"holiday-nutcracker-light":  {Name: "Nutcracker Theatre [light]", TextPrimary: "#2A0A10", TextSecondary: "#5A2A30", TextTertiary: "#6A3C44", BackgroundPrimary: "#F6ECDC", BackgroundSecondary: "#FFF8EC", BackgroundDots: "#EBDCC3", BackgroundModal: "rgba(246, 236, 220, 0.94)", BorderPrimary: "#C9A24E", BorderSecondary: "#E3D2B0", AccentPrimary: "#8E1428", AccentSuccess: "#2C6B3E", AccentWarning: "#7A5200", AccentError: "#A51C2E", RadiusScale: 0.8, LabelWeight: 700, LabelTransform: "none", Character: "velvet", Depth: "flat", Glow: "soft", SurfaceAlpha: 0.2, Surface: "glass", Backdrop: "porcelain"},
		"holiday-gingerbread-light": {Name: "Gingerbread Village [light]", TextPrimary: "#2E170B", TextSecondary: "#4A2A15", TextTertiary: "#55331F", BackgroundPrimary: "#DCEEF7", BackgroundSecondary: "#EBD6BE", BackgroundDots: "#C5E0EE", BackgroundModal: "rgba(220, 238, 247, 0.93)", BorderPrimary: "#A86D3C", BorderSecondary: "#C08550", AccentPrimary: "#8E1537", AccentSuccess: "#1D6B3E", AccentWarning: "#7A4E00", AccentError: "#A8231B", RadiusScale: 1.6, LabelWeight: 700, LabelTransform: "none", Character: "enamel", Backdrop: "gingerbread"},

		// ThinkDashboard (Classic): the two themes the first release shipped, with the page they had: the
		// palette's own colour and a grid of dots in the dot colour. Nothing else is drawn, so it
		// reads as it did before there were materials.
		"thinkdashboard-classic-dark":  {Name: "ThinkDashboard [dark]", TextPrimary: "#E5E7EB", TextSecondary: "#9CA3AF", TextTertiary: "#6B7280", BackgroundPrimary: "#000000", BackgroundSecondary: "#1F2937", BackgroundDots: "#1F2937", BackgroundModal: "rgba(0, 0, 0, 0.8)", BorderPrimary: "#4B5563", BorderSecondary: "#374151", AccentSuccess: "#10B981", AccentWarning: "#F59E0B", AccentError: "#EF4444", Depth: "flat", Glow: "off", Effects: "off", Surface: "card", SurfaceGlow: -1, MaterialStyle: "classic", Collection: "classic", Backdrop: "dots"},
		"thinkdashboard-classic-light": {Name: "ThinkDashboard [light]", TextPrimary: "#1F2937", TextSecondary: "#6B7280", TextTertiary: "#9CA3AF", BackgroundPrimary: "#F9FAFB", BackgroundSecondary: "#F3F4F6", BackgroundDots: "#E5E7EB", BackgroundModal: "rgba(255, 255, 255, 0.9)", BorderPrimary: "#D1D5DB", BorderSecondary: "#E5E7EB", AccentSuccess: "#059669", AccentWarning: "#D97706", AccentError: "#DC2626", Depth: "flat", Glow: "off", Effects: "off", Surface: "card", SurfaceGlow: -1, MaterialStyle: "classic", Collection: "classic", Backdrop: "dots"},

		// Brushed ─────────────────────────────────────────────────────
		// Aluminium Deck: silver deck, blue LED
		"aluminium-deck-dark":  {Name: "Aluminium Deck [dark]", TextPrimary: "#EEF1F4", TextSecondary: "#B8BFC7", TextTertiary: "#9098A2", BackgroundPrimary: "#0E1013", BackgroundSecondary: "#171A1E", BackgroundDots: "#22262B", BackgroundModal: "rgba(14, 16, 19, 0.9)", BorderPrimary: "#343A42", BorderSecondary: "#272C32", AccentPrimary: "#6FA8DC", AccentSuccess: "#6FD1A0", AccentWarning: "#F0C05A", AccentError: "#F07C7C", AccentInfo: "#B0A0F0", RadiusScale: 0.65, Sheen: 0.4, Character: "brushed", GrainAngle: 90, GrainScale: 0.7},
		"aluminium-deck-light": {Name: "Aluminium Deck [light]", TextPrimary: "#15181C", TextSecondary: "#40464E", TextTertiary: "#5B626B", BackgroundPrimary: "#F4F5F7", BackgroundSecondary: "#E8EAED", BackgroundDots: "#D8DBE0", BackgroundModal: "rgba(244, 245, 247, 0.92)", BorderPrimary: "#C2C7CE", BorderSecondary: "#DFE2E6", AccentPrimary: "#1F5F9A", AccentSuccess: "#1C6A48", AccentWarning: "#855400", AccentError: "#A83030", AccentInfo: "#5440A8", RadiusScale: 0.65, Sheen: 0.4, Character: "brushed", GrainAngle: 90, GrainScale: 0.7},
		// Gunmetal Bronze: gunmetal plate, bronze trim
		"gunmetal-bronze-dark":  {Name: "Gunmetal Bronze [dark]", TextPrimary: "#EFEDEA", TextSecondary: "#C0BAB2", TextTertiary: "#99928A", BackgroundPrimary: "#0C0D0E", BackgroundSecondary: "#151618", BackgroundDots: "#202224", BackgroundModal: "rgba(12, 13, 14, 0.9)", BorderPrimary: "#33363A", BorderSecondary: "#26282B", AccentPrimary: "#CD8B4E", AccentSuccess: "#7FC8A0", AccentWarning: "#E8C06A", AccentError: "#E87A6E", AccentInfo: "#8EB0E6", RadiusScale: 0.55, LabelWeight: 700, Sheen: 0.3, Character: "brushed", GrainAngle: 110, GrainScale: 0.6},
		"gunmetal-bronze-light": {Name: "Gunmetal Bronze [light]", TextPrimary: "#1A1917", TextSecondary: "#48443F", TextTertiary: "#625D57", BackgroundPrimary: "#F6F5F3", BackgroundSecondary: "#ECEAE7", BackgroundDots: "#DDDAD5", BackgroundModal: "rgba(246, 245, 243, 0.92)", BorderPrimary: "#C9C4BD", BorderSecondary: "#E3E0DB", AccentPrimary: "#8A4A10", AccentSuccess: "#246A48", AccentWarning: "#7A5200", AccentError: "#A83A2E", AccentInfo: "#2E56A0", RadiusScale: 0.55, LabelWeight: 700, Sheen: 0.3, Character: "brushed", GrainAngle: 110, GrainScale: 0.6},
		// Rose Titanium: rose gold, brushed soft
		"rose-titanium-dark":  {Name: "Rose Titanium [dark]", TextPrimary: "#F8EFEE", TextSecondary: "#D2BEBC", TextTertiary: "#AA9694", BackgroundPrimary: "#110D0D", BackgroundSecondary: "#1A1515", BackgroundDots: "#261F1F", BackgroundModal: "rgba(17, 13, 13, 0.9)", BorderPrimary: "#3A3030", BorderSecondary: "#2C2424", AccentPrimary: "#E8A0A0", AccentSuccess: "#8CD4B0", AccentWarning: "#F0C47A", AccentError: "#FF7F8A", AccentInfo: "#A0B4F0", RadiusScale: 0.9, Sheen: 0.45, Character: "brushed", GrainAngle: 80, GrainScale: 0.5},
		"rose-titanium-light": {Name: "Rose Titanium [light]", TextPrimary: "#261C1B", TextSecondary: "#574846", TextTertiary: "#726260", BackgroundPrimary: "#FBF7F6", BackgroundSecondary: "#F3EDEC", BackgroundDots: "#E7DDDB", BackgroundModal: "rgba(251, 247, 246, 0.92)", BorderPrimary: "#D6C8C5", BorderSecondary: "#EDE4E2", AccentPrimary: "#9E3E44", AccentSuccess: "#1F6E4C", AccentWarning: "#855400", AccentError: "#A8283A", AccentInfo: "#3A52A8", RadiusScale: 0.9, Sheen: 0.45, Character: "brushed", GrainAngle: 80, GrainScale: 0.5},
		// Satin Nickel: satin nickel, teal badge
		"satin-nickel-dark":  {Name: "Satin Nickel [dark]", TextPrimary: "#F1F0EC", TextSecondary: "#C2C0B8", TextTertiary: "#9A9890", BackgroundPrimary: "#0F0F0E", BackgroundSecondary: "#181817", BackgroundDots: "#232321", BackgroundModal: "rgba(15, 15, 14, 0.9)", BorderPrimary: "#373734", BorderSecondary: "#2A2A28", AccentPrimary: "#4FB3A9", AccentSuccess: "#8CD48A", AccentWarning: "#F0C266", AccentError: "#F07F74", AccentInfo: "#A2A8F0", RadiusScale: 0.75, Sheen: 0.3, Character: "brushed", GrainAngle: 100, GrainScale: 0.4},
		"satin-nickel-light": {Name: "Satin Nickel [light]", TextPrimary: "#191916", TextSecondary: "#484842", TextTertiary: "#62625B", BackgroundPrimary: "#F6F6F3", BackgroundSecondary: "#ECECE7", BackgroundDots: "#DEDED7", BackgroundModal: "rgba(246, 246, 243, 0.92)", BorderPrimary: "#CACAC1", BorderSecondary: "#E4E4DE", AccentPrimary: "#0E6A62", AccentSuccess: "#2E6A28", AccentWarning: "#805400", AccentError: "#A83426", AccentInfo: "#4448A8", RadiusScale: 0.75, Sheen: 0.3, Character: "brushed", GrainAngle: 100, GrainScale: 0.4},

		// Ink ─────────────────────────────────────────────────────────
		// Indigo Letterpress: indigo on cotton stock
		"indigo-letterpress-dark":  {Name: "Indigo Letterpress [dark]", TextPrimary: "#EEF1FA", TextSecondary: "#B4BEDC", TextTertiary: "#8C98BA", BackgroundPrimary: "#070A14", BackgroundSecondary: "#0D1220", BackgroundDots: "#151C30", BackgroundModal: "rgba(7, 10, 20, 0.9)", BorderPrimary: "#23304E", BorderSecondary: "#18223A", AccentPrimary: "#8FA6FF", AccentSuccess: "#88D6A8", AccentWarning: "#F0C878", AccentError: "#F48C8C", AccentInfo: "#6FD0E0", RadiusScale: 0.3, LabelTransform: "uppercase", LabelSpacing: "0.14em", LabelWeight: 700, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"indigo-letterpress-light": {Name: "Indigo Letterpress [light]", TextPrimary: "#0E1638", TextSecondary: "#33406A", TextTertiary: "#4F5A82", BackgroundPrimary: "#FBFAF6", BackgroundSecondary: "#F2F0E8", BackgroundDots: "#E4E1D5", BackgroundModal: "rgba(251, 250, 246, 0.92)", BorderPrimary: "#D0CCBE", BorderSecondary: "#EAE7DD", AccentPrimary: "#2A3FB0", AccentSuccess: "#1F6A44", AccentWarning: "#825400", AccentError: "#A8302E", AccentInfo: "#0A6A7A", RadiusScale: 0.3, LabelTransform: "uppercase", LabelSpacing: "0.14em", LabelWeight: 700, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Iron Gall: sepia letters on laid paper
		"iron-gall-dark":  {Name: "Iron Gall [dark]", TextPrimary: "#F3ECE0", TextSecondary: "#C8B9A2", TextTertiary: "#A0907A", BackgroundPrimary: "#0E0B08", BackgroundSecondary: "#17130E", BackgroundDots: "#221C15", BackgroundModal: "rgba(14, 11, 8, 0.9)", BorderPrimary: "#362C21", BorderSecondary: "#282017", AccentPrimary: "#C89A5C", AccentSuccess: "#9CC88A", AccentWarning: "#E8C070", AccentError: "#E88070", AccentInfo: "#98B0D8", RadiusScale: 0.4, LabelSpacing: "0.04em", LabelWeight: 600, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"iron-gall-light": {Name: "Iron Gall [light]", TextPrimary: "#2A1E12", TextSecondary: "#5A4834", TextTertiary: "#75624C", BackgroundPrimary: "#FAF6EE", BackgroundSecondary: "#F1EBDE", BackgroundDots: "#E4DBC8", BackgroundModal: "rgba(250, 246, 238, 0.92)", BorderPrimary: "#D1C4AA", BorderSecondary: "#EAE1CF", AccentPrimary: "#8A5520", AccentSuccess: "#3A6428", AccentWarning: "#7A5000", AccentError: "#A8362A", AccentInfo: "#3A5890", RadiusScale: 0.4, LabelSpacing: "0.04em", LabelWeight: 600, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Squid Ink: black with a blue-green sheen
		"squid-ink-dark":  {Name: "Squid Ink [dark]", TextPrimary: "#EAF0F4", TextSecondary: "#AEBCC6", TextTertiary: "#86969F", BackgroundPrimary: "#050709", BackgroundSecondary: "#0A0E12", BackgroundDots: "#11181E", BackgroundModal: "rgba(5, 7, 9, 0.9)", BorderPrimary: "#1C2832", BorderSecondary: "#141D25", AccentPrimary: "#4AA3B8", AccentSuccess: "#7FCFA4", AccentWarning: "#E8C272", AccentError: "#F08484", AccentInfo: "#A89CF0", RadiusScale: 0.2, LabelSpacing: "0.08em", LabelWeight: 800, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"squid-ink-light": {Name: "Squid Ink [light]", TextPrimary: "#0A1216", TextSecondary: "#34444C", TextTertiary: "#4F5F68", BackgroundPrimary: "#F6F8F9", BackgroundSecondary: "#ECF0F2", BackgroundDots: "#DCE3E7", BackgroundModal: "rgba(246, 248, 249, 0.92)", BorderPrimary: "#C6D1D7", BorderSecondary: "#E2E8EB", AccentPrimary: "#0F6278", AccentSuccess: "#1E6A48", AccentWarning: "#7E5400", AccentError: "#A83232", AccentInfo: "#4A40A8", RadiusScale: 0.2, LabelSpacing: "0.08em", LabelWeight: 800, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Unraid Black: the webGUI's black theme, flat panels and the orange of the logo
		"unraid-black-dark":  {Name: "Unraid Black [dark]", TextPrimary: "#F2F2F2", TextSecondary: "#C4C2C0", TextTertiary: "#928F8C", BackgroundPrimary: "#1C1B1B", BackgroundSecondary: "#2B2A29", BackgroundDots: "#2E2D2B", BackgroundModal: "rgba(28, 27, 27, 0.92)", BorderPrimary: "#4A4745", BorderSecondary: "#2D2B2A", AccentPrimary: "#FF8C2F", AccentSuccess: "#6FBF73", AccentWarning: "#F2C14E", AccentError: "#E8514A", AccentInfo: "#6FA8DC", RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 700, Depth: "soft", Glow: "off", Effects: "off", Surface: "card", SurfaceAlpha: 0.9},
		"unraid-black-light": {Name: "Unraid Black [light]", TextPrimary: "#1C1B1B", TextSecondary: "#4A4745", TextTertiary: "#6B6866", BackgroundPrimary: "#F2F2F2", BackgroundSecondary: "#FFFFFF", BackgroundDots: "#E2E0DE", BackgroundModal: "rgba(242, 242, 242, 0.94)", BorderPrimary: "#CFCCC9", BorderSecondary: "#E2E0DE", AccentPrimary: "#B84F00", AccentSuccess: "#2E7D32", AccentWarning: "#8A5A00", AccentError: "#C62828", AccentInfo: "#1F5FA8", RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 700, Depth: "soft", Glow: "off", Effects: "off", Surface: "card", SurfaceAlpha: 0.9},
		// Unraid Azure: the webGUI's azure theme, cool grey panels and its steel blue
		"unraid-azure-dark":  {Name: "Unraid Azure [dark]", TextPrimary: "#E8EDF2", TextSecondary: "#B4BFCA", TextTertiary: "#8795A3", BackgroundPrimary: "#141A21", BackgroundSecondary: "#1D2631", BackgroundDots: "#26313E", BackgroundModal: "rgba(20, 26, 33, 0.92)", BorderPrimary: "#33465A", BorderSecondary: "#273546", AccentPrimary: "#4F96EA", AccentSuccess: "#6FBF8E", AccentWarning: "#E3B65A", AccentError: "#EA6B6B", AccentInfo: "#6EC1E4", RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 700, Depth: "soft", Glow: "off", Effects: "off", Surface: "card", SurfaceAlpha: 0.9},
		"unraid-azure-light": {Name: "Unraid Azure [light]", TextPrimary: "#1B2229", TextSecondary: "#44505C", TextTertiary: "#677482", BackgroundPrimary: "#E6EBF0", BackgroundSecondary: "#FFFFFF", BackgroundDots: "#D9E0E6", BackgroundModal: "rgba(230, 235, 240, 0.94)", BorderPrimary: "#C3CCD5", BorderSecondary: "#DCE2E8", AccentPrimary: "#1B62B8", AccentSuccess: "#2A7A4F", AccentWarning: "#8A5A00", AccentError: "#B83232", AccentInfo: "#0F6F94", RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 700, Depth: "soft", Glow: "off", Effects: "off", Surface: "card", SurfaceAlpha: 0.9},
		// Unraid Ember: the logo's orange glowing out of black glass
		"unraid-ember-dark":  {Name: "Unraid Ember [dark]", TextPrimary: "#FFF1E8", TextSecondary: "#E2BCA5", TextTertiary: "#B08D78", BackgroundPrimary: "#0D0706", BackgroundSecondary: "#190E0B", BackgroundDots: "#26140F", BackgroundModal: "rgba(13, 7, 6, 0.9)", BorderPrimary: "#472312", BorderSecondary: "#2F1810", AccentPrimary: "#FF7A1A", AccentSuccess: "#7BD88F", AccentWarning: "#FFC24A", AccentError: "#FF5A4D", AccentInfo: "#7FB4FF", RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 700, Depth: "soft", Glow: "off", Effects: "off", Surface: "card", SurfaceAlpha: 0.9},
		"unraid-ember-light": {Name: "Unraid Ember [light]", TextPrimary: "#2A110A", TextSecondary: "#5C3326", TextTertiary: "#7A4D3C", BackgroundPrimary: "#FFF6EE", BackgroundSecondary: "#FFEADB", BackgroundDots: "#F7D9C4", BackgroundModal: "rgba(255, 246, 238, 0.92)", BorderPrimary: "#EBC4A8", BorderSecondary: "#F3D8C4", AccentPrimary: "#C24A00", AccentSuccess: "#1F7A3D", AccentWarning: "#8A5200", AccentError: "#B3261E", AccentInfo: "#1F5FA8", RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 700, Depth: "soft", Glow: "off", Effects: "off", Surface: "card", SurfaceAlpha: 0.9},
		// Unraid Blaze: the logo's red end, hard-edged lacquer on deep crimson
		"unraid-blaze-dark":  {Name: "Unraid Blaze [dark]", TextPrimary: "#FFF0F0", TextSecondary: "#E6BABA", TextTertiary: "#B38888", BackgroundPrimary: "#14070A", BackgroundSecondary: "#200B10", BackgroundDots: "#2E1118", BackgroundModal: "rgba(20, 7, 10, 0.9)", BorderPrimary: "#4F1A26", BorderSecondary: "#37131B", AccentPrimary: "#F2452B", AccentSuccess: "#6FD39B", AccentWarning: "#FFB84D", AccentError: "#FF7A8A", AccentInfo: "#8FB8FF", SurfaceBlur: 16, SurfaceGlow: 0.4, RadiusScale: 0.5, Sheen: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.1em", LabelWeight: 800, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		"unraid-blaze-light": {Name: "Unraid Blaze [light]", TextPrimary: "#2B0A0C", TextSecondary: "#5E2A2D", TextTertiary: "#7C4A4C", BackgroundPrimary: "#FFF4F2", BackgroundSecondary: "#FFE6E2", BackgroundDots: "#F7CFC9", BackgroundModal: "rgba(255, 244, 242, 0.92)", BorderPrimary: "#E8B4AC", BorderSecondary: "#F2CFC9", AccentPrimary: "#C41E1E", AccentSuccess: "#1F7A4A", AccentWarning: "#8A5200", AccentError: "#8F1030", AccentInfo: "#1F5FA8", SurfaceBlur: 14, SurfaceGlow: 0.25, RadiusScale: 0.5, Sheen: 0.45, LabelTransform: "uppercase", LabelSpacing: "0.1em", LabelWeight: 800, Character: "lacquer", Depth: "glass", SurfaceAlpha: 0.35, Surface: "glass"},
		// Vermilion Seal: sumi black, one hanko red
		"vermilion-seal-dark":  {Name: "Vermilion Seal [dark]", TextPrimary: "#F4F1EC", TextSecondary: "#C4BDB2", TextTertiary: "#9C958A", BackgroundPrimary: "#0B0A09", BackgroundSecondary: "#141210", BackgroundDots: "#1E1B18", BackgroundModal: "rgba(11, 10, 9, 0.9)", BorderPrimary: "#302C27", BorderSecondary: "#23201C", AccentPrimary: "#E8503A", AccentSuccess: "#8FCB9A", AccentWarning: "#E6C06E", AccentError: "#FF8FA0", AccentInfo: "#9AB4E6", RadiusScale: 0.1, LabelTransform: "none", LabelSpacing: "0.02em", LabelWeight: 700, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"vermilion-seal-light": {Name: "Vermilion Seal [light]", TextPrimary: "#171411", TextSecondary: "#46403A", TextTertiary: "#615A52", BackgroundPrimary: "#FBFAF7", BackgroundSecondary: "#F2F0EB", BackgroundDots: "#E5E1D8", BackgroundModal: "rgba(251, 250, 247, 0.92)", BorderPrimary: "#D2CCC0", BorderSecondary: "#EAE6DE", AccentPrimary: "#B8260F", AccentSuccess: "#2A6A3C", AccentWarning: "#7E5200", AccentError: "#9A1E48", AccentInfo: "#34549E", RadiusScale: 0.1, LabelTransform: "none", LabelSpacing: "0.02em", LabelWeight: 700, Character: "ink", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		/*
		 * Looks: twenty-four loud palettes, each drawn for one of the colour
		 * recipes (burst, splash, mesh, aurora, leak, prism) and for the surface
		 * a category sits on. The four accents are the colours the recipe paints
		 * with, so here they are chosen for the picture first and the meaning
		 * second.
		 */
		// Ember: coals breaking open in orange and hot pink
		"look-ember-dark":  {Name: "Ember [dark]", TextPrimary: "#FFF2EF", TextSecondary: "#CDBDBD", TextTertiary: "#AB9A9B", BackgroundPrimary: "#1A0A14", BackgroundSecondary: "#2D161E", BackgroundDots: "#3A1519", BackgroundModal: "rgba(26, 10, 20, 0.9)", BorderPrimary: "#6C2A25", BorderSecondary: "#3F1719", AccentPrimary: "#FF5A36", AccentSuccess: "#B8F04A", AccentWarning: "#FFB347", AccentError: "#FF2E88", SurfaceBlur: 18, SurfaceGlow: 0.55, RadiusScale: 1.2, LabelWeight: 700, Sheen: 0.3, Character: "velvet", Depth: "flat", Collection: "looks", Backdrop: "lookember", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"look-ember-light": {Name: "Ember [light]", TextPrimary: "#170912", TextSecondary: "#4F4349", TextTertiary: "#74696E", BackgroundPrimary: "#FFF2EF", BackgroundSecondary: "#FFFAF9", BackgroundDots: "#FFE5DF", BackgroundModal: "rgba(255, 242, 239, 0.92)", BorderPrimary: "#F6C5BB", BorderSecondary: "#FFDED7", AccentPrimary: "#D92700", AccentSuccess: "#53780A", AccentWarning: "#A36000", AccentError: "#DB005E", SurfaceBlur: 18, SurfaceGlow: 0.55, RadiusScale: 1.2, LabelWeight: 700, Sheen: 0.3, Character: "velvet", Depth: "flat", Collection: "looks", Backdrop: "lookember", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		// Supernova: a star going out in gold, magenta and cyan
		"look-supernova-dark":  {Name: "Supernova [dark]", TextPrimary: "#FFFCF1", TextSecondary: "#C9C5BF", TextTertiary: "#A5A19E", BackgroundPrimary: "#0A0618", BackgroundSecondary: "#1E1822", BackgroundDots: "#2C231F", BackgroundModal: "rgba(10, 6, 24, 0.9)", BorderPrimary: "#62522E", BorderSecondary: "#312820", AccentPrimary: "#FFD84A", AccentSuccess: "#3DFFD8", AccentWarning: "#FF7A2F", AccentError: "#FF3DF0", SurfaceBlur: 22, SurfaceGlow: 0.8, RadiusScale: 1.5, LabelTransform: "uppercase", LabelSpacing: "0.12em", LabelWeight: 800, Sheen: 0.2, Character: "aurora", Depth: "glass", Collection: "looks", Backdrop: "looksupernova", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"look-supernova-light": {Name: "Supernova [light]", TextPrimary: "#090516", TextSecondary: "#44414D", TextTertiary: "#6B6971", BackgroundPrimary: "#FFFCF1", BackgroundSecondary: "#FFFEFA", BackgroundDots: "#FFF9E2", BackgroundModal: "rgba(255, 252, 241, 0.92)", BorderPrimary: "#E2DABB", BorderSecondary: "#FFF7DB", AccentPrimary: "#8C6E00", AccentSuccess: "#00846A", AccentWarning: "#C84800", AccentError: "#D100C1", SurfaceBlur: 22, SurfaceGlow: 0.8, RadiusScale: 1.5, LabelTransform: "uppercase", LabelSpacing: "0.12em", LabelWeight: 800, Sheen: 0.2, Character: "aurora", Depth: "glass", Collection: "looks", Backdrop: "looksupernova", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		// Solar Flare: amber light thrown off the surface of the sun
		"look-solar-flare-dark":  {Name: "Solar Flare [dark]", TextPrimary: "#FFF8ED", TextSecondary: "#CCC3B7", TextTertiary: "#AAA093", BackgroundPrimary: "#160B02", BackgroundSecondary: "#2A1B0C", BackgroundDots: "#372005", BackgroundModal: "rgba(22, 11, 2, 0.9)", BorderPrimary: "#6A4410", BorderSecondary: "#3B2306", AccentPrimary: "#FFA31A", AccentSuccess: "#C4FF3D", AccentWarning: "#FFE04A", AccentError: "#FF3B1F", SurfaceBlur: 14, SurfaceGlow: 0.6, RadiusScale: 0.7, LabelWeight: 600, Sheen: 0.55, Character: "lacquer", Glow: "off", Collection: "looks", Backdrop: "looksolarflare", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"look-solar-flare-light": {Name: "Solar Flare [light]", TextPrimary: "#140A02", TextSecondary: "#4C443D", TextTertiary: "#726B64", BackgroundPrimary: "#FFF8ED", BackgroundSecondary: "#FFFCF8", BackgroundDots: "#FFF0DA", BackgroundModal: "rgba(255, 248, 237, 0.92)", BorderPrimary: "#E8D6BA", BorderSecondary: "#FFEDD1", AccentPrimary: "#A46200", AccentSuccess: "#557A00", AccentWarning: "#877000", AccentError: "#E11C00", SurfaceBlur: 14, SurfaceGlow: 0.6, RadiusScale: 0.7, LabelWeight: 600, Sheen: 0.55, Character: "lacquer", Glow: "off", Collection: "looks", Backdrop: "looksolarflare", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Candy Burst: a bag of sweets torn open, every colour at once
		"look-candy-burst-dark":  {Name: "Candy Burst [dark]", TextPrimary: "#FFF2FB", TextSecondary: "#CDBDCA", TextTertiary: "#AB9AAA", BackgroundPrimary: "#1A0820", BackgroundSecondary: "#2D1530", BackgroundDots: "#3A1439", BackgroundModal: "rgba(26, 8, 32, 0.9)", BorderPrimary: "#6C2B61", BorderSecondary: "#3F163C", AccentPrimary: "#FF5FD2", AccentSuccess: "#4DFFB8", AccentWarning: "#FFD23F", AccentError: "#FF4F6D", SurfaceBlur: 16, SurfaceGlow: 0.45, RadiusScale: 1.6, LabelTransform: "lowercase", LabelWeight: 800, Sheen: 0.5, Character: "enamel", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookcandyburst", Surface: "glass", SurfaceAlpha: 0.2},
		"look-candy-burst-light": {Name: "Candy Burst [light]", TextPrimary: "#17071D", TextSecondary: "#4F4153", TextTertiary: "#746877", BackgroundPrimary: "#FFF2FB", BackgroundSecondary: "#FFFAFE", BackgroundDots: "#FFE5F8", BackgroundModal: "rgba(255, 242, 251, 0.92)", BorderPrimary: "#F4BBE5", BorderSecondary: "#FFDFF6", AccentPrimary: "#D40099", AccentSuccess: "#00804D", AccentWarning: "#8B6B00", AccentError: "#E30027", SurfaceBlur: 16, SurfaceGlow: 0.45, RadiusScale: 1.6, LabelTransform: "lowercase", LabelWeight: 800, Sheen: 0.5, Character: "enamel", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookcandyburst", Surface: "glass", SurfaceAlpha: 0.2},
		// Magma: solid basalt with the molten rock glowing through
		"look-magma-dark":  {Name: "Magma [dark]", TextPrimary: "#FFF1ED", TextSecondary: "#CBBBB7", TextTertiary: "#A99894", BackgroundPrimary: "#140604", BackgroundSecondary: "#28120E", BackgroundDots: "#351008", BackgroundModal: "rgba(20, 6, 4, 0.9)", BorderPrimary: "#682313", BorderSecondary: "#3A1108", AccentPrimary: "#FF4B1F", AccentSuccess: "#B6E04A", AccentWarning: "#FF9A1F", AccentError: "#E44757", SurfaceGlow: 0.7, SurfaceAlpha: 0.2, RadiusScale: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.08em", LabelWeight: 700, Sheen: 0.15, Character: "carbon", Glow: "off", Collection: "looks", Backdrop: "lookmagma", Depth: "glass", Effects: "off", Surface: "glass"},
		"look-magma-light": {Name: "Magma [light]", TextPrimary: "#120504", TextSecondary: "#4B403F", TextTertiary: "#716766", BackgroundPrimary: "#FFF1ED", BackgroundSecondary: "#FFFAF8", BackgroundDots: "#FFE2DB", BackgroundModal: "rgba(255, 241, 237, 0.92)", BorderPrimary: "#F5C6BA", BorderSecondary: "#FFDBD2", AccentPrimary: "#D72A00", AccentSuccess: "#5C7714", AccentWarning: "#A45A00", AccentError: "#D91F32", SurfaceGlow: 0.7, SurfaceAlpha: 0.2, RadiusScale: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.08em", LabelWeight: 700, Sheen: 0.15, Character: "carbon", Glow: "off", Collection: "looks", Backdrop: "lookmagma", Depth: "glass", Effects: "off", Surface: "glass"},
		// Ocean: deep water lit from above in cyan and violet
		"look-ocean-dark":  {Name: "Ocean [dark]", TextPrimary: "#EBFDFF", TextSecondary: "#B6C8CE", TextTertiary: "#93A5AD", BackgroundPrimary: "#050D1F", BackgroundSecondary: "#0E2031", BackgroundDots: "#042B3E", BackgroundModal: "rgba(5, 13, 31, 0.9)", BorderPrimary: "#0A5A6F", BorderSecondary: "#042F43", AccentPrimary: "#00E0FF", AccentSuccess: "#00F5A8", AccentWarning: "#4980FF", AccentError: "#996AFF", SurfaceAlpha: 0.2, SurfaceBlur: 20, SurfaceGlow: 0.5, RadiusScale: 1.4, LabelWeight: 600, Sheen: 0.35, Character: "glass", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "sonar", Surface: "glass"},
		"look-ocean-light": {Name: "Ocean [light]", TextPrimary: "#040C1C", TextSecondary: "#3E4652", TextTertiary: "#656D77", BackgroundPrimary: "#EBFDFF", BackgroundSecondary: "#F7FEFF", BackgroundDots: "#D6FAFF", BackgroundModal: "rgba(235, 253, 255, 0.92)", BorderPrimary: "#B9DEE3", BorderSecondary: "#CCF9FF", AccentPrimary: "#007D8F", AccentSuccess: "#008058", AccentWarning: "#2064FF", AccentError: "#7A3CFF", SurfaceAlpha: 0.2, SurfaceBlur: 20, SurfaceGlow: 0.5, RadiusScale: 1.4, LabelWeight: 600, Sheen: 0.35, Character: "glass", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "sonar", Surface: "glass"},
		// Lagoon: shallow turquoise water over pale sand
		"look-lagoon-dark":  {Name: "Lagoon [dark]", TextPrimary: "#EEFEFB", TextSecondary: "#B8CBC8", TextTertiary: "#94A9A5", BackgroundPrimary: "#031614", BackgroundSecondary: "#0E2925", BackgroundDots: "#09352E", BackgroundModal: "rgba(3, 22, 20, 0.9)", BorderPrimary: "#186558", BorderSecondary: "#0A3932", AccentPrimary: "#2EF2D0", AccentSuccess: "#7DFF6A", AccentWarning: "#F5D76E", AccentError: "#FF6F91", SurfaceAlpha: 0.2, SurfaceBlur: 24, SurfaceGlow: 0.35, RadiusScale: 1.3, LabelWeight: 500, Sheen: 0.25, Character: "frost", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "looklagoon", Surface: "glass"},
		"look-lagoon-light": {Name: "Lagoon [light]", TextPrimary: "#031412", TextSecondary: "#3E4C4B", TextTertiary: "#63706E", BackgroundPrimary: "#EEFEFB", BackgroundSecondary: "#F9FFFE", BackgroundDots: "#DEFDF7", BackgroundModal: "rgba(238, 254, 251, 0.92)", BorderPrimary: "#BDDFD9", BorderSecondary: "#D5FCF6", AccentPrimary: "#087F6A", AccentSuccess: "#118300", AccentWarning: "#8D700A", AccentError: "#E40036", SurfaceAlpha: 0.2, SurfaceBlur: 24, SurfaceGlow: 0.35, RadiusScale: 1.3, LabelWeight: 500, Sheen: 0.25, Character: "frost", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "looklagoon", Surface: "glass"},
		// Confetti: paper colours thrown in the air at midnight
		"look-confetti-dark":  {Name: "Confetti [dark]", TextPrimary: "#FFF1F8", TextSecondary: "#CBBEC8", TextTertiary: "#A89BA7", BackgroundPrimary: "#12101F", BackgroundSecondary: "#261B2E", BackgroundDots: "#331931", BackgroundModal: "rgba(18, 16, 31, 0.9)", BorderPrimary: "#672B51", BorderSecondary: "#381A34", AccentPrimary: "#FF4FA3", AccentSuccess: "#33E08A", AccentWarning: "#FFCF33", AccentError: "#FF5A3C", SurfaceBlur: 12, SurfaceGlow: 0.4, RadiusScale: 1, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 800, Sheen: 0.45, Character: "enamel", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookconfetti", Surface: "glass", SurfaceAlpha: 0.2},
		"look-confetti-light": {Name: "Confetti [light]", TextPrimary: "#100E1C", TextSecondary: "#494752", TextTertiary: "#6D6A73", BackgroundPrimary: "#FFF1F8", BackgroundSecondary: "#FFFAFC", BackgroundDots: "#FFE3F0", BackgroundModal: "rgba(255, 241, 248, 0.92)", BorderPrimary: "#F6BBD7", BorderSecondary: "#FFDCED", AccentPrimary: "#D90067", AccentSuccess: "#13804A", AccentWarning: "#8A6900", AccentError: "#DA2200", SurfaceBlur: 12, SurfaceGlow: 0.4, RadiusScale: 1, LabelTransform: "uppercase", LabelSpacing: "0.06em", LabelWeight: 800, Sheen: 0.45, Character: "enamel", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookconfetti", Surface: "glass", SurfaceAlpha: 0.2},
		// Koi: orange and red shapes turning under a dark pond
		"look-koi-dark":  {Name: "Koi [dark]", TextPrimary: "#FFF3EE", TextSecondary: "#C9BFBC", TextTertiary: "#A59D9B", BackgroundPrimary: "#0B1016", BackgroundSecondary: "#1F1C1F", BackgroundDots: "#2D1D19", BackgroundModal: "rgba(11, 16, 22, 0.9)", BorderPrimary: "#623323", BorderSecondary: "#321E19", AccentPrimary: "#FF6A2B", AccentSuccess: "#4FD1A5", AccentWarning: "#FFC24B", AccentError: "#EC4B61", SurfaceBlur: 16, SurfaceGlow: 0.3, RadiusScale: 0.9, LabelSpacing: "0.04em", LabelWeight: 600, Sheen: 0.2, Character: "ink", Glow: "off", Collection: "looks", Backdrop: "lookkoi", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"look-koi-light": {Name: "Koi [light]", TextPrimary: "#0A0E14", TextSecondary: "#45474B", TextTertiary: "#6C6D70", BackgroundPrimary: "#FFF3EE", BackgroundSecondary: "#FFFBF9", BackgroundDots: "#FFE7DD", BackgroundModal: "rgba(255, 243, 238, 0.92)", BorderPrimary: "#F2CBBB", BorderSecondary: "#FFE1D5", AccentPrimary: "#C93C00", AccentSuccess: "#217F5F", AccentWarning: "#976400", AccentError: "#DE1732", SurfaceBlur: 16, SurfaceGlow: 0.3, RadiusScale: 0.9, LabelSpacing: "0.04em", LabelWeight: 600, Sheen: 0.2, Character: "ink", Glow: "off", Collection: "looks", Backdrop: "lookkoi", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Tropic: fruit and flowers against a wall of jungle green
		"look-tropic-dark":  {Name: "Tropic [dark]", TextPrimary: "#FFF4EF", TextSecondary: "#C8C3BC", TextTertiary: "#A4A29B", BackgroundPrimary: "#071A12", BackgroundSecondary: "#1B271C", BackgroundDots: "#2A2718", BackgroundModal: "rgba(7, 26, 18, 0.9)", BorderPrimary: "#5F4026", BorderSecondary: "#2F2919", AccentPrimary: "#FF7A3D", AccentSuccess: "#3DFF8F", AccentWarning: "#FFE04D", AccentError: "#FF3D8B", SurfaceBlur: 18, SurfaceGlow: 0.6, RadiusScale: 1.5, LabelWeight: 700, Sheen: 0.3, Character: "lacquer", Glow: "off", Collection: "looks", Backdrop: "looktropic", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"look-tropic-light": {Name: "Tropic [light]", TextPrimary: "#061710", TextSecondary: "#424E48", TextTertiary: "#656E69", BackgroundPrimary: "#FFF4EF", BackgroundSecondary: "#FFFBF9", BackgroundDots: "#FFEAE0", BackgroundModal: "rgba(255, 244, 239, 0.92)", BorderPrimary: "#F2CCBB", BorderSecondary: "#FFE4D8", AccentPrimary: "#CC4000", AccentSuccess: "#007F36", AccentWarning: "#856E00", AccentError: "#E0005A", SurfaceBlur: 18, SurfaceGlow: 0.6, RadiusScale: 1.5, LabelWeight: 700, Sheen: 0.3, Character: "lacquer", Glow: "off", Collection: "looks", Backdrop: "looktropic", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Twilight: the blue hour folding into violet over the roofs
		"look-twilight-dark":  {Name: "Twilight [dark]", TextPrimary: "#F6F5FF", TextSecondary: "#C2C0CF", TextTertiary: "#9F9DAF", BackgroundPrimary: "#0E0B24", BackgroundSecondary: "#1C1936", BackgroundDots: "#201B43", BackgroundModal: "rgba(14, 11, 36, 0.9)", BorderPrimary: "#3F3772", BorderSecondary: "#231D47", AccentPrimary: "#8F7CFF", AccentSuccess: "#5CE0C6", AccentWarning: "#FFB36B", AccentError: "#FF5C9A", SurfaceBlur: 20, SurfaceGlow: 0.45, RadiusScale: 1.2, LabelWeight: 600, Sheen: 0.25, Character: "velvet", Depth: "flat", Collection: "looks", Backdrop: "looktwilight", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"look-twilight-light": {Name: "Twilight [light]", TextPrimary: "#0D0A20", TextSecondary: "#464456", TextTertiary: "#6D6A79", BackgroundPrimary: "#F6F5FF", BackgroundSecondary: "#FCFBFF", BackgroundDots: "#EDEAFF", BackgroundModal: "rgba(246, 245, 255, 0.92)", BorderPrimary: "#D7D0FF", BorderSecondary: "#E9E5FF", AccentPrimary: "#684EFF", AccentSuccess: "#187C68", AccentWarning: "#B25700", AccentError: "#DB0053", SurfaceBlur: 20, SurfaceGlow: 0.45, RadiusScale: 1.2, LabelWeight: 600, Sheen: 0.25, Character: "velvet", Depth: "flat", Collection: "looks", Backdrop: "looktwilight", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		// Orchid: a hothouse bloom in purple and pink, glazed with light
		"look-orchid-dark":  {Name: "Orchid [dark]", TextPrimary: "#FDF2FF", TextSecondary: "#CBBDCD", TextTertiary: "#A99AAC", BackgroundPrimary: "#1A0A1E", BackgroundSecondary: "#2C1630", BackgroundDots: "#36153E", BackgroundModal: "rgba(26, 10, 30, 0.9)", BorderPrimary: "#622B6E", BorderSecondary: "#3A1742", AccentPrimary: "#E05CFF", AccentSuccess: "#7CE0B0", AccentWarning: "#FFA86B", AccentError: "#FF3D7F", SurfaceBlur: 16, SurfaceGlow: 0.5, RadiusScale: 1.1, LabelWeight: 500, Sheen: 0.6, Character: "lacquer", Glow: "off", Collection: "looks", Backdrop: "lookorchid", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"look-orchid-light": {Name: "Orchid [light]", TextPrimary: "#17091B", TextSecondary: "#4E4352", TextTertiary: "#736976", BackgroundPrimary: "#FDF2FF", BackgroundSecondary: "#FEFAFF", BackgroundDots: "#FAE5FF", BackgroundModal: "rgba(253, 242, 255, 0.92)", BorderPrimary: "#EDBBF9", BorderSecondary: "#F9DEFF", AccentPrimary: "#BA00E6", AccentSuccess: "#1E7D4F", AccentWarning: "#BD4E00", AccentError: "#E0004C", SurfaceBlur: 16, SurfaceGlow: 0.5, RadiusScale: 1.1, LabelWeight: 500, Sheen: 0.6, Character: "lacquer", Glow: "off", Collection: "looks", Backdrop: "lookorchid", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Mint Haze: cool green mist with the morning still in it
		"look-mint-haze-dark":  {Name: "Mint Haze [dark]", TextPrimary: "#F2FFFB", TextSecondary: "#BDCCC9", TextTertiary: "#99AAA8", BackgroundPrimary: "#07171A", BackgroundSecondary: "#142B2B", BackgroundDots: "#133732", BackgroundModal: "rgba(7, 23, 26, 0.9)", BorderPrimary: "#2A6B5A", BorderSecondary: "#153C36", AccentPrimary: "#5CFFC8", AccentSuccess: "#A6FF5C", AccentWarning: "#E8F56B", AccentError: "#FF7A8A", SurfaceAlpha: 0.2, SurfaceBlur: 24, SurfaceGlow: 0.3, RadiusScale: 1.6, LabelTransform: "lowercase", LabelWeight: 500, Sheen: 0.2, Character: "frost", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookminthaze", Surface: "glass"},
		"look-mint-haze-light": {Name: "Mint Haze [light]", TextPrimary: "#061517", TextSecondary: "#414D4E", TextTertiary: "#657071", BackgroundPrimary: "#F2FFFB", BackgroundSecondary: "#FAFFFD", BackgroundDots: "#E5FFF6", BackgroundModal: "rgba(242, 255, 251, 0.92)", BorderPrimary: "#BBE0D4", BorderSecondary: "#DEFFF4", AccentPrimary: "#008558", AccentSuccess: "#3C8500", AccentWarning: "#6D7808", AccentError: "#EA001C", SurfaceAlpha: 0.2, SurfaceBlur: 24, SurfaceGlow: 0.3, RadiusScale: 1.6, LabelTransform: "lowercase", LabelWeight: 500, Sheen: 0.2, Character: "frost", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookminthaze", Surface: "glass"},
		// Cobalt: machined blue with a hard edge on every panel
		"look-cobalt-dark":  {Name: "Cobalt [dark]", TextPrimary: "#EFF4FF", TextSecondary: "#B9BFCF", TextTertiary: "#969CAF", BackgroundPrimary: "#040A24", BackgroundSecondary: "#101836", BackgroundDots: "#0C1A43", BackgroundModal: "rgba(4, 10, 36, 0.9)", BorderPrimary: "#1D3672", BorderSecondary: "#0D1C47", AccentPrimary: "#3D7BFF", AccentSuccess: "#3DE0FF", AccentWarning: "#FFCB3D", AccentError: "#FF4D6A", SurfaceAlpha: 0.2, SurfaceBlur: 12, SurfaceGlow: 0.55, RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.14em", LabelWeight: 700, Sheen: 0.4, Character: "brushed", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookcobalt", Surface: "glass"},
		"look-cobalt-light": {Name: "Cobalt [light]", TextPrimary: "#040920", TextSecondary: "#3F4356", TextTertiary: "#666A79", BackgroundPrimary: "#EFF4FF", BackgroundSecondary: "#F9FBFF", BackgroundDots: "#E0EAFF", BackgroundModal: "rgba(239, 244, 255, 0.92)", BorderPrimary: "#C0D4FF", BorderSecondary: "#D8E5FF", AccentPrimary: "#145FFF", AccentSuccess: "#00788F", AccentWarning: "#8F6800", AccentError: "#E10025", SurfaceAlpha: 0.2, SurfaceBlur: 12, SurfaceGlow: 0.55, RadiusScale: 0.6, LabelTransform: "uppercase", LabelSpacing: "0.14em", LabelWeight: 700, Sheen: 0.4, Character: "brushed", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookcobalt", Surface: "glass"},
		// Northern: green light hanging over a frozen lake
		"look-northern-dark":  {Name: "Northern [dark]", TextPrimary: "#EFFEF9", TextSecondary: "#B9CAC7", TextTertiary: "#95A7A5", BackgroundPrimary: "#031218", BackgroundSecondary: "#0E2528", BackgroundDots: "#0A312E", BackgroundModal: "rgba(3, 18, 24, 0.9)", BorderPrimary: "#196252", BorderSecondary: "#0B3631", AccentPrimary: "#33F0B4", AccentSuccess: "#8AFF5C", AccentWarning: "#FFD166", AccentError: "#C652FF", SurfaceBlur: 22, SurfaceGlow: 0.7, RadiusScale: 1.4, LabelWeight: 600, Sheen: 0.2, Character: "aurora", Depth: "glass", Collection: "looks", Backdrop: "looknorthern", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"look-northern-light": {Name: "Northern [light]", TextPrimary: "#031016", TextSecondary: "#3E494D", TextTertiary: "#657072", BackgroundPrimary: "#EFFEF9", BackgroundSecondary: "#F9FFFD", BackgroundDots: "#DEFDF3", BackgroundModal: "rgba(239, 254, 249, 0.92)", BorderPrimary: "#BDE0D4", BorderSecondary: "#D6FCF0", AccentPrimary: "#09815B", AccentSuccess: "#258500", AccentWarning: "#996B00", AccentError: "#B115FF", SurfaceBlur: 22, SurfaceGlow: 0.7, RadiusScale: 1.4, LabelWeight: 600, Sheen: 0.2, Character: "aurora", Depth: "glass", Collection: "looks", Backdrop: "looknorthern", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		// Polar: a still night on the ice, nothing between you and the sky
		"look-polar-dark":  {Name: "Polar [dark]", TextPrimary: "#F6FBFF", TextSecondary: "#C1C8CE", TextTertiary: "#9EA6AD", BackgroundPrimary: "#0A1420", BackgroundSecondary: "#192632", BackgroundDots: "#1D2F3F", BackgroundModal: "rgba(10, 20, 32, 0.9)", BorderPrimary: "#3C5A70", BorderSecondary: "#1F3344", AccentPrimary: "#8FD3FF", AccentSuccess: "#8FE6C4", AccentWarning: "#F0D78A", AccentError: "#FF8FA3", SurfaceGlow: 0.12, RadiusScale: 0.8, LabelWeight: 500, Character: "paper", Collection: "looks", Backdrop: "lookpolar", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		"look-polar-light": {Name: "Polar [light]", TextPrimary: "#09121D", TextSecondary: "#434B53", TextTertiary: "#686E75", BackgroundPrimary: "#F6FBFF", BackgroundSecondary: "#FCFEFF", BackgroundDots: "#EDF8FF", BackgroundModal: "rgba(246, 251, 255, 0.92)", BorderPrimary: "#BDDCF0", BorderSecondary: "#E9F6FF", AccentPrimary: "#0076C2", AccentSuccess: "#1D825A", AccentWarning: "#8D6F12", AccentError: "#E60029", SurfaceGlow: 0.12, RadiusScale: 0.8, LabelWeight: 500, Character: "paper", Collection: "looks", Backdrop: "lookpolar", Glow: "off", Depth: "glass", SurfaceAlpha: 0.2, Surface: "open"},
		// Verdant: spring growth lit green from somewhere above the canopy
		"look-verdant-dark":  {Name: "Verdant [dark]", TextPrimary: "#F1FFF3", TextSecondary: "#BCCBBE", TextTertiary: "#98A99B", BackgroundPrimary: "#06140A", BackgroundSecondary: "#132817", BackgroundDots: "#103517", BackgroundModal: "rgba(6, 20, 10, 0.9)", BorderPrimary: "#246830", BorderSecondary: "#113A19", AccentPrimary: "#4DFF6A", AccentSuccess: "#2EE6A8", AccentWarning: "#E8FF4D", AccentError: "#FF5C4D", SurfaceAlpha: 0.2, SurfaceBlur: 18, SurfaceGlow: 0.5, RadiusScale: 1, LabelWeight: 700, Sheen: 0.3, Character: "frost", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookverdant", Surface: "glass"},
		"look-verdant-light": {Name: "Verdant [light]", TextPrimary: "#051209", TextSecondary: "#404B43", TextTertiary: "#67716A", BackgroundPrimary: "#F1FFF3", BackgroundSecondary: "#FAFFFB", BackgroundDots: "#E3FFE7", BackgroundModal: "rgba(241, 255, 243, 0.92)", BorderPrimary: "#BBE0C2", BorderSecondary: "#DBFFE1", AccentPrimary: "#008516", AccentSuccess: "#0F805A", AccentWarning: "#6B7B00", AccentError: "#E61300", SurfaceAlpha: 0.2, SurfaceBlur: 18, SurfaceGlow: 0.5, RadiusScale: 1, LabelWeight: 700, Sheen: 0.3, Character: "frost", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookverdant", Surface: "glass"},
		// Berry: lime and raspberry light spilling in from the edge
		"look-berry-dark":  {Name: "Berry [dark]", TextPrimary: "#F9FFEF", TextSecondary: "#C3CBBC", TextTertiary: "#9FA999", BackgroundPrimary: "#08130F", BackgroundSecondary: "#192719", BackgroundDots: "#203415", BackgroundModal: "rgba(8, 19, 15, 0.9)", BorderPrimary: "#486824", BorderSecondary: "#243916", AccentPrimary: "#B6FF3C", AccentSuccess: "#00D68F", AccentWarning: "#FFC23C", AccentError: "#FF3CA8", SurfaceBlur: 18, SurfaceGlow: 0.75, RadiusScale: 1, LabelWeight: 700, Sheen: 0.3, Character: "neon", Glow: "off", Collection: "looks", Backdrop: "lookberry", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"look-berry-light": {Name: "Berry [light]", TextPrimary: "#07110E", TextSecondary: "#424A46", TextTertiary: "#69706C", BackgroundPrimary: "#F9FFEF", BackgroundSecondary: "#FDFFF9", BackgroundDots: "#F3FFE0", BackgroundModal: "rgba(249, 255, 239, 0.92)", BorderPrimary: "#D2DFBB", BorderSecondary: "#F0FFD8", AccentPrimary: "#4F7E00", AccentSuccess: "#008458", AccentWarning: "#986800", AccentError: "#DF007C", SurfaceBlur: 18, SurfaceGlow: 0.75, RadiusScale: 1, LabelWeight: 700, Sheen: 0.3, Character: "neon", Glow: "off", Collection: "looks", Backdrop: "lookberry", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Golden Hour: the last warm hour of the day across a solid desk
		"look-golden-hour-dark":  {Name: "Golden Hour [dark]", TextPrimary: "#FFF9F1", TextSecondary: "#CDC5BB", TextTertiary: "#ABA298", BackgroundPrimary: "#1A0F06", BackgroundSecondary: "#2D1F12", BackgroundDots: "#3A2610", BackgroundModal: "rgba(26, 15, 6, 0.9)", BorderPrimary: "#6C4A23", BorderSecondary: "#3F2911", AccentPrimary: "#FFB04A", AccentSuccess: "#C9D96B", AccentWarning: "#FFD76B", AccentError: "#FF6A4A", SurfaceGlow: 0.5, RadiusScale: 1.3, LabelWeight: 600, Sheen: 0.35, Character: "velvet", Depth: "flat", Collection: "looks", Backdrop: "lookgoldenhour", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		"look-golden-hour-light": {Name: "Golden Hour [light]", TextPrimary: "#170E05", TextSecondary: "#4F4740", TextTertiary: "#716B65", BackgroundPrimary: "#FFF9F1", BackgroundSecondary: "#FFFDFA", BackgroundDots: "#FFF2E2", BackgroundModal: "rgba(255, 249, 241, 0.92)", BorderPrimary: "#EAD6BB", BorderSecondary: "#FFEFDB", AccentPrimary: "#AB6000", AccentSuccess: "#6B781F", AccentWarning: "#946C00", AccentError: "#DE2700", SurfaceGlow: 0.5, RadiusScale: 1.3, LabelWeight: 600, Sheen: 0.35, Character: "velvet", Depth: "flat", Collection: "looks", Backdrop: "lookgoldenhour", SurfaceAlpha: 0.2, Glow: "soft", Surface: "glass"},
		// Neon Alley: signs buzzing over wet tarmac in a narrow street
		"look-neon-alley-dark":  {Name: "Neon Alley [dark]", TextPrimary: "#FFEEFE", TextSecondary: "#C9B9CA", TextTertiary: "#A596A8", BackgroundPrimary: "#0A0614", BackgroundSecondary: "#1E1127", BackgroundDots: "#2C0C33", BackgroundModal: "rgba(10, 6, 20, 0.9)", BorderPrimary: "#621A63", BorderSecondary: "#310C37", AccentPrimary: "#FF2EF0", AccentSuccess: "#2EFFD5", AccentWarning: "#FFF23D", AccentError: "#FF2E5A", SurfaceBlur: 14, SurfaceGlow: 1, RadiusScale: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.16em", LabelWeight: 800, Sheen: 0.15, Character: "neon", Glow: "off", Collection: "looks", Backdrop: "lookneonalley", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		"look-neon-alley-light": {Name: "Neon Alley [light]", TextPrimary: "#090512", TextSecondary: "#44404B", TextTertiary: "#6B6771", BackgroundPrimary: "#FFEEFE", BackgroundSecondary: "#FFF9FF", BackgroundDots: "#FFDEFD", BackgroundModal: "rgba(255, 238, 254, 0.92)", BorderPrimary: "#F1BBEE", BorderSecondary: "#FFD5FC", AccentPrimary: "#C700B9", AccentSuccess: "#007A62", AccentWarning: "#756D00", AccentError: "#DB002E", SurfaceBlur: 14, SurfaceGlow: 1, RadiusScale: 0.5, LabelTransform: "uppercase", LabelSpacing: "0.16em", LabelWeight: 800, Sheen: 0.15, Character: "neon", Glow: "off", Collection: "looks", Backdrop: "lookneonalley", Depth: "glass", SurfaceAlpha: 0.2, Surface: "glass"},
		// Film: a grainy print with light leaking in at the sprockets
		"look-film-dark":  {Name: "Film [dark]", TextPrimary: "#FFF9F2", TextSecondary: "#CBC5BF", TextTertiary: "#A8A29C", BackgroundPrimary: "#121010", BackgroundSecondary: "#26201C", BackgroundDots: "#33271B", BackgroundModal: "rgba(18, 16, 16, 0.9)", BorderPrimary: "#674C2F", BorderSecondary: "#382A1C", AccentPrimary: "#FFB35C", AccentSuccess: "#8CC79A", AccentWarning: "#F2D06B", AccentError: "#E3604E", SurfaceGlow: 0.2, SurfaceAlpha: 0.2, RadiusScale: 0.55, LabelTransform: "uppercase", LabelSpacing: "0.18em", LabelWeight: 500, Sheen: 0.1, GrainAngle: 90, GrainScale: 0.35, Character: "brushed", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookfilm", Surface: "card"},
		"look-film-light": {Name: "Film [light]", TextPrimary: "#100E0E", TextSecondary: "#494747", TextTertiary: "#706E6C", BackgroundPrimary: "#FFF9F2", BackgroundSecondary: "#FFFDFA", BackgroundDots: "#FFF3E5", BackgroundModal: "rgba(255, 249, 242, 0.92)", BorderPrimary: "#EBD5BB", BorderSecondary: "#FFF0DE", AccentPrimary: "#AE5D00", AccentSuccess: "#3F814E", AccentWarning: "#8F6E0D", AccentError: "#D63822", SurfaceGlow: 0.2, SurfaceAlpha: 0.2, RadiusScale: 0.55, LabelTransform: "uppercase", LabelSpacing: "0.18em", LabelWeight: 500, Sheen: 0.1, GrainAngle: 90, GrainScale: 0.35, Character: "brushed", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookfilm", Surface: "card"},
		// Dusk: a sunset split into bands of peach, violet and blue
		"look-dusk-dark":  {Name: "Dusk [dark]", TextPrimary: "#FFF6F2", TextSecondary: "#C9C1C2", TextTertiary: "#A59DA2", BackgroundPrimary: "#0B0A1F", BackgroundSecondary: "#1F182A", BackgroundDots: "#2D1C28", BackgroundModal: "rgba(11, 10, 31, 0.9)", BorderPrimary: "#623A39", BorderSecondary: "#321E29", AccentPrimary: "#FF8A5C", AccentSuccess: "#507AFF", AccentWarning: "#FFCF5C", AccentError: "#C341FF", SurfaceBlur: 20, SurfaceGlow: 0.6, RadiusScale: 1.2, LabelWeight: 700, Sheen: 0.4, Character: "aurora", Depth: "glass", Collection: "looks", Backdrop: "lookdusk", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		"look-dusk-light": {Name: "Dusk [light]", TextPrimary: "#0A091C", TextSecondary: "#454351", TextTertiary: "#6C6A75", BackgroundPrimary: "#FFF6F2", BackgroundSecondary: "#FFFBFA", BackgroundDots: "#FFECE5", BackgroundModal: "rgba(255, 246, 242, 0.92)", BorderPrimary: "#F3CBBB", BorderSecondary: "#FFE8DE", AccentPrimary: "#D13B00", AccentSuccess: "#3263FF", AccentWarning: "#946800", AccentError: "#B109FF", SurfaceBlur: 20, SurfaceGlow: 0.6, RadiusScale: 1.2, LabelWeight: 700, Sheen: 0.4, Character: "aurora", Depth: "glass", Collection: "looks", Backdrop: "lookdusk", SurfaceAlpha: 0.2, Glow: "off", Surface: "glass"},
		// Opal: milky stone with every colour moving under the surface
		"look-opal-dark":  {Name: "Opal [dark]", TextPrimary: "#F7FDFF", TextSecondary: "#C3C9CD", TextTertiary: "#A1A7AC", BackgroundPrimary: "#10121C", BackgroundSecondary: "#1F252F", BackgroundDots: "#24303C", BackgroundModal: "rgba(16, 18, 28, 0.9)", BorderPrimary: "#45606D", BorderSecondary: "#273440", AccentPrimary: "#9EE8FF", AccentSuccess: "#B0FFCF", AccentWarning: "#FFD8A8", AccentError: "#FF9EC4", SurfaceGlow: 0.4, RadiusScale: 1.5, LabelWeight: 600, Sheen: 0.7, Character: "enamel", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookopal", Surface: "card", SurfaceAlpha: 0.2},
		"look-opal-light": {Name: "Opal [light]", TextPrimary: "#0E1019", TextSecondary: "#474950", TextTertiary: "#6B6D73", BackgroundPrimary: "#F7FDFF", BackgroundSecondary: "#FCFEFF", BackgroundDots: "#EFFBFF", BackgroundModal: "rgba(247, 253, 255, 0.92)", BorderPrimary: "#BDDEE8", BorderSecondary: "#ECFAFF", AccentPrimary: "#007CA3", AccentSuccess: "#008735", AccentWarning: "#AD6000", AccentError: "#E5005A", SurfaceGlow: 0.4, RadiusScale: 1.5, LabelWeight: 600, Sheen: 0.7, Character: "enamel", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookopal", Surface: "card", SurfaceAlpha: 0.2},
		// Holo: a holographic foil turning through the spectrum
		"look-holo-dark":  {Name: "Holo [dark]", TextPrimary: "#F3FEFF", TextSecondary: "#BEC8CD", TextTertiary: "#9AA4AB", BackgroundPrimary: "#07081A", BackgroundSecondary: "#151C2D", BackgroundDots: "#15293A", BackgroundModal: "rgba(7, 8, 26, 0.9)", BorderPrimary: "#2F5D6C", BorderSecondary: "#172E3F", AccentPrimary: "#6BF5FF", AccentSuccess: "#8BFF6B", AccentWarning: "#FFF06B", AccentError: "#FF6BD6", SurfaceAlpha: 0.2, SurfaceBlur: 24, SurfaceGlow: 0.8, RadiusScale: 0.9, LabelTransform: "uppercase", LabelSpacing: "0.1em", LabelWeight: 800, Sheen: 0.65, Character: "glass", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookholo", Surface: "glass"},
		"look-holo-light": {Name: "Holo [light]", TextPrimary: "#060717", TextSecondary: "#41434F", TextTertiary: "#686A74", BackgroundPrimary: "#F3FEFF", BackgroundSecondary: "#FBFFFF", BackgroundDots: "#E7FDFF", BackgroundModal: "rgba(243, 254, 255, 0.92)", BorderPrimary: "#BCDFE2", BorderSecondary: "#E1FDFF", AccentPrimary: "#00808A", AccentSuccess: "#1D8400", AccentWarning: "#7F7200", AccentError: "#DB009E", SurfaceAlpha: 0.2, SurfaceBlur: 24, SurfaceGlow: 0.8, RadiusScale: 0.9, LabelTransform: "uppercase", LabelSpacing: "0.1em", LabelWeight: 800, Sheen: 0.65, Character: "glass", Depth: "glass", Glow: "off", Collection: "looks", Backdrop: "lookholo", Surface: "glass"},
	}
	mergeThemeGroups(themes)
	return themes
}

func isValidThemeID(themeID string) bool {
	if themeID == "dark" || themeID == "light" {
		return true
	}
	_, exists := getDefaultBuiltInThemes()[themeID]
	return exists
}

// isValidThemeIDFor reports whether themeID names a theme this store can
// render: the light/dark pair, a packaged theme, or one the user built.
//
// isValidThemeID alone only knows the packaged ones, so saving a custom theme
// was silently rewritten to the default and the choice never stuck. Reads
// colors.json directly rather than calling GetColors, which takes the same
// mutex the settings paths already hold.
func (fs *FileStore) isValidThemeIDFor(themeID string) bool {
	if isValidThemeID(themeID) {
		return true
	}
	if themeID == "" {
		return false
	}
	data, err := os.ReadFile(fs.colorsFile)
	if err != nil {
		return false
	}
	var colors ColorTheme
	if err := json.Unmarshal(data, &colors); err != nil {
		return false
	}
	_, exists := colors.Custom[themeID]
	return exists
}

func getDefaultColors() ColorTheme {
	return ColorTheme{
		Light:   getDefaultLightTheme(),
		Dark:    getDefaultDarkTheme(),
		BuiltIn: getDefaultBuiltInThemes(),
		Custom:  map[string]ThemeColors{},
	}
}

func (fs *FileStore) GetColors() ColorTheme {
	fs.mutex.RLock()
	if fs.readCache.colorsOK {
		colors := fs.readCache.colors
		fs.mutex.RUnlock()
		return colors
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if fs.readCache.colorsOK {
		return fs.readCache.colors
	}

	fs.ensureDataDir()

	data, err := os.ReadFile(fs.colorsFile)
	if err != nil {
		// Defaults are cached only for a missing file; after a failed read
		// they would hide the stored theme until restart.
		colors := getDefaultColors()
		if os.IsNotExist(err) {
			fs.readCache.colors = colors
			fs.readCache.colorsOK = true
		}
		return colors
	}

	var colors ColorTheme
	if err := json.Unmarshal(data, &colors); err != nil {
		return getDefaultColors()
	}

	// Ensure custom themes map is initialized
	if colors.Custom == nil {
		colors.Custom = make(map[string]ThemeColors)
	}
	// Ensure built-in themes are initialized and complete
	if colors.Redrawn < builtInThemesRedrawn {
		colors.BuiltIn = mergeBuiltInThemeDefaults(colors.BuiltIn)
	} else {
		colors.BuiltIn = fillBuiltInThemes(colors.BuiltIn)
	}

	fs.readCache.colors = colors
	fs.readCache.colorsOK = true
	return colors
}

// shippedSharedLookBackdrops are the backdrops the Looks shared before each got its own.
var shippedSharedLookBackdrops = map[string]bool{"burst": true, "splash": true, "mesh": true, "aurora": true, "leak": true, "prism": true, "oceanblue": true}

/*
builtInThemesRedrawn numbers the rounds in which shipped themes were redrawn.

A stored copy with the old drawing's marks becomes the new one. That happens
once per file: the marks are also things a reader can choose (a Look's
backdrop, an open surface), and done on every read it undid that choice each
time. Raise it when mergeBuiltInThemeDefaults learns another old drawing.
*/
const builtInThemesRedrawn = 1

// fillBuiltInThemes adds the shipped themes and fields a stored set lacks, and
// changes nothing that is there.
func fillBuiltInThemes(stored map[string]ThemeColors) map[string]ThemeColors {
	if stored == nil {
		stored = make(map[string]ThemeColors)
	}
	for themeID, defaults := range getDefaultBuiltInThemes() {
		current, ok := stored[themeID]
		if !ok {
			stored[themeID] = defaults
			continue
		}
		stored[themeID] = fillThemeCharacter(current, defaults)
	}
	return stored
}

/*
mergeBuiltInThemeDefaults folds this build's built-in themes into what is
stored, field by field where it has to be.

Adding a missing theme is the easy half and was all this ever did. The hard
half is a field that did not exist when colors.json was written: every built-in
theme is written to disk on first run, so none of them is ever "missing" again,
and a new field on the default would sit in the binary and never reach an
install that has been running for a week.

Only an empty AccentPrimary is filled. Someone may have edited a built-in
theme's colours, and those edits are theirs to keep; the accent cannot be among
them, because there was no way to set it before this field existed.
*/
func mergeBuiltInThemeDefaults(stored map[string]ThemeColors) map[string]ThemeColors {
	if stored == nil {
		stored = make(map[string]ThemeColors)
	}
	for themeID, defaults := range getDefaultBuiltInThemes() {
		current, ok := stored[themeID]
		if !ok {
			stored[themeID] = defaults
			continue
		}
		// The Unraid themes were redrawn as a server UI; a copy that still has the first drawing's
		// fingerprint (flat and square, neon glass, full-strength sheen) becomes the new one.
		if isShippedOldUnraid(themeID, current) {
			stored[themeID] = defaults
			continue
		}
		// The Looks drew one of six shared backdrops and now each draws its own; a stored copy that
		// still says one of the old shared names is the shipped value and not a choice.
		if strings.HasPrefix(themeID, "look-") && shippedSharedLookBackdrops[current.Backdrop] && defaults.Backdrop != current.Backdrop {
			current.Backdrop = defaults.Backdrop
		}
		// The neutrals were redrawn: an untouched old one becomes the new one.
		if isShippedOldNeutral(themeID, current) {
			stored[themeID] = defaults
			continue
		}
		// Gloss Chrome, Gloss Amber and Slate shipped open and now ship on glass, so a column has
		// a card; a stored copy that still says open is the old shipped value.
		if shippedOpenThemes[themeID] && current.Surface == "open" {
			current.Surface = defaults.Surface
		}
		// Berry briefly shipped classic and now follows the install like every other theme; a stored
		// copy that still says classic is that value and not a choice.
		if shippedClassicThemes[themeID] && current.MaterialStyle == "classic" && defaults.MaterialStyle == "" {
			current.MaterialStyle = ""
		}
		stored[themeID] = fillThemeCharacter(current, defaults)
	}
	return stored
}

// isShippedOldUnraid recognises the first Unraid drawing in a stored theme: Black and Azure were
// flat with radius 0.15 (so no category card at all), Ember was neon at radius 1.2, Blaze had a
// full-strength sheen.
func isShippedOldUnraid(themeID string, current ThemeColors) bool {
	switch {
	case strings.HasPrefix(themeID, "unraid-black-"), strings.HasPrefix(themeID, "unraid-azure-"):
		return current.Depth == "flat" && current.RadiusScale == 0.15
	case strings.HasPrefix(themeID, "unraid-ember-"):
		return current.Character == "neon" && current.RadiusScale == 1.2
	case strings.HasPrefix(themeID, "unraid-blaze-"):
		return current.Sheen >= 0.8
	}
	return false
}

var shippedOpenThemes = map[string]bool{
	"gloss-liquid-chrome-dark": true, "gloss-liquid-chrome-light": true,
	"gloss-amber-resin-dark": true, "gloss-amber-resin-light": true,
	"slate-dark": true, "slate-light": true,
	"unraid-black-dark": true, "unraid-black-light": true,
	"unraid-azure-dark": true, "unraid-azure-light": true,
}

/*
fillThemeCharacter puts back what a built-in theme ships and the stored copy
lacks: the primary and info accents and every character field.

Only the empty ones. A colour someone changed stays theirs. The character
fields had no editor until now, so an empty one on disk is either a file from
before the field existed or one that a colours save stripped -- saves dropped
them until this release -- and in both cases the shipped value is the one the
reader never chose to give up.
*/
func fillThemeCharacter(current, defaults ThemeColors) ThemeColors {
	// Also repairs installs whose colours file lost it to an earlier save.
	if strings.TrimSpace(current.Collection) == "" {
		current.Collection = defaults.Collection
	}
	if strings.TrimSpace(current.AccentPrimary) == "" {
		current.AccentPrimary = defaults.AccentPrimary
	}
	if strings.TrimSpace(current.AccentInfo) == "" {
		current.AccentInfo = defaults.AccentInfo
	}
	if current.SurfaceStep == 0 {
		current.SurfaceStep = defaults.SurfaceStep
	}
	if current.SurfaceAlpha == 0 {
		current.SurfaceAlpha = defaults.SurfaceAlpha
	}
	if current.SurfaceBlur == 0 {
		current.SurfaceBlur = defaults.SurfaceBlur
	}
	if current.SurfaceGlow == 0 {
		current.SurfaceGlow = defaults.SurfaceGlow
	}
	if current.RadiusScale == 0 {
		current.RadiusScale = defaults.RadiusScale
	}
	if strings.TrimSpace(current.LabelTransform) == "" {
		current.LabelTransform = defaults.LabelTransform
	}
	if strings.TrimSpace(current.LabelSpacing) == "" {
		current.LabelSpacing = defaults.LabelSpacing
	}
	if current.LabelWeight == 0 {
		current.LabelWeight = defaults.LabelWeight
	}
	if current.Sheen == 0 {
		current.Sheen = defaults.Sheen
	}
	if strings.TrimSpace(current.Backdrop) == "" {
		current.Backdrop = defaults.Backdrop
	}
	if strings.TrimSpace(current.MaterialStyle) == "" {
		current.MaterialStyle = defaults.MaterialStyle
	}
	// The archetype and what it draws. Every built-in was written to disk on
	// first run, so without this an install that has been going a week would
	// keep 242 stored palettes with no character at all and see nothing of
	// this release -- which is exactly what the field above it documents.
	if strings.TrimSpace(current.Character) == "" {
		current.Character = defaults.Character
	}
	if current.GrainAngle == 0 {
		current.GrainAngle = defaults.GrainAngle
	}
	if current.GrainScale == 0 {
		current.GrainScale = defaults.GrainScale
	}
	if strings.TrimSpace(current.Depth) == "" {
		current.Depth = defaults.Depth
	}
	if strings.TrimSpace(current.Surface) == "" {
		current.Surface = defaults.Surface
	}
	if strings.TrimSpace(current.Glow) == "" {
		current.Glow = defaults.Glow
	}
	if strings.TrimSpace(current.Effects) == "" {
		current.Effects = defaults.Effects
	}
	return current
}

// ResetColors puts the shipped themes back and keeps the reader's own, in a
// single locked read and write. A colors.json that cannot be read is an error:
// saving over it would lose the custom themes.
func (fs *FileStore) ResetColors() (ColorTheme, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	var current ColorTheme
	if err := readJSONForWrite(fs.colorsFile, &current); err != nil {
		return ColorTheme{}, err
	}
	colors := ColorTheme{
		Light:       getDefaultLightTheme(),
		Dark:        getDefaultDarkTheme(),
		BuiltIn:     getDefaultBuiltInThemes(),
		Custom:      current.Custom,
		CustomOrder: current.CustomOrder,
		Redrawn:     builtInThemesRedrawn,
	}
	if colors.Custom == nil {
		colors.Custom = map[string]ThemeColors{}
	}
	return colors, fs.writeStoreJSONFile(fs.colorsFile, colors, 0)
}

func (fs *FileStore) SaveColors(colors ColorTheme) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	if err := keepDamagedCopy[ColorTheme](fs.colorsFile); err != nil {
		return err
	}

	// What a page sends was read through GetColors, so the redrawn themes are in
	// it already; anything that still looks like an old one was chosen.
	colors.BuiltIn = fillBuiltInThemes(colors.BuiltIn)
	colors.Redrawn = builtInThemesRedrawn
	if colors.Custom == nil {
		colors.Custom = map[string]ThemeColors{}
	}

	return fs.writeStoreJSONFile(fs.colorsFile, colors, 0)
}

type HealthSummary struct {
	TotalBookmarks int `json:"totalBookmarks"`
	HealthyCount   int `json:"healthyCount"`
	BrokenCount    int `json:"brokenCount"`
	// MonitorDownCount is monitored bookmarks that are unreachable right now,
	// counted apart from BrokenCount so the header can flag a live outage
	// distinctly from an ordinary dead link. A down monitor is not also in
	// BrokenCount — it is one or the other, never both, so totals stay honest.
	MonitorDownCount int `json:"monitorDownCount"`
	// ContentCount is bookmarks whose host answered but whose own expectation —
	// a required string, an expected status code — was not met. Counted apart
	// from BrokenCount and MonitorDownCount for the same reason those two are
	// kept apart: a bookmark is in exactly one of the three, so the tiles add up.
	ContentCount          int `json:"contentCount"`
	MonitoredCount        int `json:"monitoredCount"`
	DuplicateCount        int `json:"duplicateCount"`
	UncheckedCount        int `json:"uncheckedCount"`
	StaleCount            int `json:"staleCount"`
	MissingPreviewCount   int `json:"missingPreviewCount"`
	UnusedCount           int `json:"unusedCount"`
	ShortcutConflictCount int `json:"shortcutConflictCount"`
	// ExampleCount is the untouched example links among TotalBookmarks. They
	// are in the total and in Healthy, Broken and the rest that say whether a
	// link answers, and left out of the housekeeping counts: unused, stale,
	// unchecked, missing preview (bookmark_example.go).
	ExampleCount int `json:"exampleCount,omitempty"`
	// OrphanedCategoryCount is bookmarks whose Category id matches no category
	// on their own page — the category was deleted without moving them. They
	// still work and still open; they have just dropped out of the structure,
	// which is invisible on the dashboard because uncategorized and
	// orphaned-category rows land in the same place.
	OrphanedCategoryCount int `json:"orphanedCategoryCount"`
	PinnedCount           int `json:"pinnedCount"`
	// IgnoredCount is bookmarks with at least one condition muted right now.
	// Counted like the others so the tile and the filter of the same name read
	// from one source.
	IgnoredCount int `json:"ignoredCount"`
	// DriftCount is bookmarks currently flagged by rot detection — a redirect,
	// title, or content change since the watched baseline. Layered on top of
	// whatever other status a bookmark has, so it is not one of the three
	// mutually exclusive broken/content/monitorDown counts above.
	DriftCount int `json:"driftCount"`
	// LastCheckedAt is the newest LastChecked (Unix ms) over all bookmarks, 0
	// when none was ever checked. This is when links were last checked, unlike
	// the report's GeneratedAt, which only says when the report was built.
	LastCheckedAt int64 `json:"lastCheckedAt"`
}

type HealthReason struct {
	Code   string            `json:"code"`
	Params map[string]string `json:"params,omitempty"`
	Detail string            `json:"detail,omitempty"`
	// Penalty is the score this reason costs. Sent so the UI can explain a score
	// instead of restating the deductions in JS, where they would drift.
	Penalty int `json:"penalty,omitempty"`
}

type HealthIssue struct {
	Name        string `json:"name"`
	URL         string `json:"url"`
	Shortcut    string `json:"shortcut,omitempty"`
	Category    string `json:"category,omitempty"`
	PageID      int    `json:"pageId"`
	PageName    string `json:"pageName,omitempty"`
	Index       int    `json:"index"`
	Pinned      bool   `json:"pinned"`
	CheckStatus bool   `json:"checkStatus"`
	OpenCount   int    `json:"openCount"`
	// Example is an untouched example link (HealthSummary.ExampleCount).
	Example     bool   `json:"example,omitempty"`
	LastOpened  int64  `json:"lastOpened,omitempty"`
	LastChecked int64  `json:"lastChecked,omitempty"`
	LastError   string `json:"lastError,omitempty"`
	// BrokenSince is when this run of failures started, so the row can say how
	// long it has been down rather than only that it is.
	BrokenSince int64 `json:"brokenSince,omitempty"`
	// ArchiveDiedAt is when the web lost the page, which is a different fact
	// from when this install started seeing failures -- see the field of the
	// same name on Bookmark.
	ArchiveDiedAt int64 `json:"archiveDiedAt,omitempty"`
	/*
	 * FailureUncertain marks a failure that says nothing about whether the page
	 * still exists -- a bot check, a rate limit, a timeout.
	 *
	 * Derived per report rather than stored on the bookmark: it is a reading of
	 * LastError, and a second copy would be one more thing to keep in step. One
	 * rule decides it here, so the row, the archive backfill and anything
	 * counting rot cannot disagree about what a 403 means.
	 */
	FailureUncertain bool `json:"failureUncertain,omitempty"`
	/*
	 * LocalCopies is how many whole-page copies are stored here for this URL.
	 *
	 * Counted once for the whole report rather than asked per row: the health
	 * view renders in a loop, and a request per row to answer "is there a copy"
	 * would be a hundred round trips to draw one screen.
	 */
	LocalCopies int `json:"localCopies,omitempty"`
	// LocalCopyAt is when the newest of them was saved, so a row can say how
	// fresh the fallback is rather than only that one exists.
	LocalCopyAt  int64  `json:"localCopyAt,omitempty"`
	PreviewTitle string `json:"previewTitle,omitempty"`
	PreviewDesc  string `json:"previewDesc,omitempty"`
	PreviewImage string `json:"previewImage,omitempty"`
	Icon         string `json:"icon,omitempty"`
	// Status is the single worst thing about this bookmark, picked by priority.
	// It drives how the row is presented — colour band, sort rank, headline
	// reason — so it stays one value.
	Status string `json:"status"`
	// Flags is every condition that holds, not just the worst one. The summary
	// counters are tallied the same way, so a bookmark that is both a duplicate
	// and never opened is counted under Unused *and* appears when that filter is
	// picked. Matching filters on Status instead made the two disagree: the tile
	// counted it, the filter did not list it, and the tile became a dead end.
	Flags []string `json:"flags,omitempty"`
	/*
	 * IgnoredFlags is what this bookmark would have been flagged for, and is
	 * not, because it was told to ignore that condition.
	 *
	 * Sent so the Ignored list can name what it is hiding — a row there saying
	 * only "ignored" would be a list nobody can audit — and so the view can
	 * offer exactly those conditions back.
	 */
	IgnoredFlags   []HealthIgnore `json:"ignoredFlags,omitempty"`
	Score          int            `json:"score"`
	Reasons        []string       `json:"reasons"`
	ReasonDetails  []HealthReason `json:"reasonDetails,omitempty"`
	DuplicateCount int            `json:"duplicateCount"`
	// Monitor reflects the uptime-monitor tier. MonitorStats is populated only for
	// monitored bookmarks that have history, keeping the report payload unchanged
	// for everyone who never turns monitoring on.
	Monitor bool `json:"monitor,omitempty"`
	// MonitorIntervalMinutes is the configured cadence, set whenever Monitor is
	// true regardless of whether any samples exist yet. Deliberately separate
	// from MonitorStats: that struct is derived from sample history and is nil
	// until the first check completes, but the interval is a setting, not a
	// measurement — a freshly-monitored or just-changed row must show the right
	// value immediately, not only once a check has run at the new cadence.
	MonitorIntervalMinutes int           `json:"monitorIntervalMinutes,omitempty"`
	MonitorStats           *MonitorStats `json:"monitorStats,omitempty"`
	// What this bookmark expects of a good response, so the row can show and
	// edit it. Omitted when unset, which is virtually every bookmark.
	ExpectText       string `json:"expectText,omitempty"`
	ExpectTextAbsent bool   `json:"expectTextAbsent,omitempty"`
	ExpectStatus     string `json:"expectStatus,omitempty"`
	// Rot signals: where the check lands after redirects, what the page is
	// titled, and roughly what it says, versus the baseline recorded when
	// watching began. Empty DriftNoticed means the page still looks like itself.
	WatchDrift   bool   `json:"watchDrift,omitempty"`
	DriftNoticed string `json:"driftNoticed,omitempty"`
	DriftReason  string `json:"driftReason,omitempty"`
	DriftSince   int64  `json:"driftSince,omitempty"`
	// NotifyMuted reports that this bookmark's alerts are silenced. The row
	// still shows its real status — muting withholds the message, not the
	// finding — so the view needs this to say so on the row.
	NotifyMuted bool `json:"notifyMuted,omitempty"`
	// DependsOn is the URL key of the bookmark this one's alerts wait for.
	DependsOn string `json:"dependsOn,omitempty"`
	// CertHost is the hostname to look up in the report's certificates map — the
	// post-redirect host a check actually saw, which can differ from this
	// bookmark's own URL. Empty until a check has recorded one.
	CertHost string `json:"certHost,omitempty"`
	// CertPort is the port that was on, when it is not 443 (health_https_upgrade.go).
	CertPort string `json:"certPort,omitempty"`
	// Domain is the registrable domain of this bookmark's own address, the key
	// into the report's domains map. Empty for addresses and private names.
	Domain string `json:"domain,omitempty"`
	/*
	 * How this bookmark is reached, so the panel can show and edit it.
	 *
	 * Unlike the expectation fields above, these are not gated on Monitor: they
	 * apply to every check, and the panel that edits them is open on unmonitored
	 * rows too. CredentialID names an entry, never a secret — the values live in
	 * their own file and no route hands them back.
	 */
	CheckURL         string `json:"checkUrl,omitempty"`
	CredentialID     string `json:"credentialId,omitempty"`
	AllowInsecureTLS bool   `json:"allowInsecureTls,omitempty"`
}

type BookmarkHealthReport struct {
	GeneratedAt     int64            `json:"generatedAt"`
	Summary         HealthSummary    `json:"summary"`
	Issues          []HealthIssue    `json:"issues"`
	DuplicateGroups []DuplicateGroup `json:"duplicateGroups"`
	// Fleet is the collection-wide monitoring view — pooled uptime, the worst
	// monitors, every outage, and response times that moved. Nil when nothing is
	// monitored, so a report for an install that never enabled monitoring is the
	// same size it always was.
	Fleet *FleetStats `json:"fleet,omitempty"`
	// Trend is one point per day of collection health, oldest first. Read from
	// its own file rather than derived, since it is the only thing here that
	// describes a day other than today.
	Trend []HealthTrendPoint `json:"trend,omitempty"`
	// Certificates are the TLS expiries seen while checking, keyed by host and
	// carrying only those close enough to matter. Sent per host rather than per
	// issue because that is what a certificate belongs to — the rows look
	// themselves up by hostname.
	Certificates map[string]HostCertificate `json:"certificates,omitempty"`
	// Domains are the registrations that have a date, keyed by registrable domain,
	// and DomainSummary says what else the lookups found. Both stay empty while
	// domain expiry is switched off.
	Domains       map[string]HostDomain `json:"domains,omitempty"`
	DomainSummary DomainSummary         `json:"domainSummary"`
	// NetworkDown is set while this server looks offline and its failed checks
	// are being held back instead of recorded.
	NetworkDown *NetworkDownInfo `json:"networkDown,omitempty"`
}

// DomainSummary is the part of the domain picture that is not an expiry:
// whether the lookups are on, how many domains they cover, and the ones the
// registry gave no date for.
type DomainSummary struct {
	Enabled bool           `json:"enabled"`
	Watched int            `json:"watched"`
	NoDate  []DomainNoDate `json:"noDate,omitempty"`
	// Failed names the domains whose lookup failed and that have no date yet.
	// Not shown as "no date", but they can still be given one by hand.
	Failed []string `json:"failed,omitempty"`
}

// DomainNoDate names a domain with nothing to count down to, and why.
type DomainNoDate struct {
	Domain string `json:"domain"`
	State  string `json:"state"` // hidden | unsupported
}

type DuplicateWarning struct {
	DuplicateURLs []DuplicateGroup `json:"duplicateUrls"`
}

type DuplicateGroup struct {
	URL       string        `json:"url"`
	Bookmarks []BookmarkRef `json:"bookmarks"`
}

type BookmarkRef struct {
	Name      string `json:"name"`
	Index     int    `json:"index"`
	PageID    int    `json:"pageId"`
	Category  string `json:"category,omitempty"`
	OpenCount int    `json:"openCount,omitempty"`
	Pinned    bool   `json:"pinned,omitempty"`
	CreatedAt int64  `json:"createdAt,omitempty"`
}

// PreviewCacheFile stores cached bookmark preview metadata keyed by canonical URL.
type PreviewCacheFile struct {
	Cache map[string]BookmarkPreview `json:"cache"`
}

// HealthScanCache stores cached ping results for bookmarks
type HealthScanCache struct {
	URL         string `json:"url"`
	Status      string `json:"status"`      // "online", "offline", "error"
	PingMs      int    `json:"pingMs"`      // Response time in milliseconds
	LastScanned int64  `json:"lastScanned"` // Unix milliseconds
	Error       string `json:"error,omitempty"`
}

// HostCertificate is the certificate expiry last seen for one host.
//
// Kept per host rather than per bookmark because that is what a certificate
// belongs to: ten bookmarks on one domain share one certificate, and storing it
// per bookmark would warn ten times about a single renewal.
type HostCertificate struct {
	Host      string `json:"host"`
	ExpiresAt int64  `json:"expiresAt"` // Unix ms; 0 means never seen over TLS
	SeenAt    int64  `json:"seenAt"`    // When this was last observed
	// NotifiedDays records the expiry thresholds already alerted on, so a
	// warning fires once per threshold per certificate rather than on every
	// check for days on end. Reset when the expiry moves — a renewal.
	NotifiedDays []int `json:"notifiedDays,omitempty"`
}

type HealthScanCacheFile struct {
	GeneratedAt int64 `json:"generatedAt"`
	// LastAutoRecheck is when the background recheck scheduler last completed a run
	// (Unix ms). Persisted so "is a recheck due?" survives restarts, mirroring how
	// auto-backup compares the newest backup's age rather than an in-process timer.
	LastAutoRecheck int64 `json:"lastAutoRecheck,omitempty"`
	// NetworkDownSince / LastOfflineSweepAt (Unix ms) are set while sweeps look
	// like this server has no connection (health_network_guard.go): their
	// failures are held back rather than written onto bookmarks and history.
	NetworkDownSince   int64                      `json:"networkDownSince,omitempty"`
	LastOfflineSweepAt int64                      `json:"lastOfflineSweepAt,omitempty"`
	Cache              map[string]HealthScanCache `json:"cache"` // Keyed by canonical URL
	// Certificates seen while checking, keyed by host. Lives here rather than in
	// its own file because it is written by the same pass that writes the cache
	// and is worthless without it.
	Certificates map[string]HostCertificate `json:"certificates,omitempty"`
	// NetCertificates holds the expiry marks of TLS network checks, keyed by the
	// check's history key ("net:<id>"). Kept apart from Certificates so a check
	// is never listed as a host and never shares marks with the HTTP monitor.
	NetCertificates map[string]HostCertificate `json:"netCertificates,omitempty"`
	// Domains looked up through RDAP, keyed by registrable domain. Same file and
	// same reason as the certificates: one pass writes both.
	Domains map[string]HostDomain `json:"domains,omitempty"`
}

// HostDomain is what a registry says about one registered domain name.
//
// Kept per registrable domain (example.com), not per host: nas.example.com and
// www.example.com are one registration and one renewal.
type HostDomain struct {
	Domain    string `json:"domain"`
	ExpiresAt int64  `json:"expiresAt,omitempty"` // Unix ms; 0 when there is no date
	// Manual says ExpiresAt is the date typed in by hand (Settings.DomainExpiryManual)
	// because the registry gives none. State still says what the registry does.
	Manual bool `json:"manual,omitempty"`
	// State is ok, hidden (the registry answers but publishes no expiry date, as
	// .nl does), unsupported (the extension has no RDAP service) or error (the
	// last lookup failed and will be tried again).
	State     string   `json:"state"`
	Status    []string `json:"status,omitempty"` // EPP status codes, e.g. "client transfer prohibited"
	CheckedAt int64    `json:"checkedAt"`
	// NotifiedDays records the thresholds already alerted on; reset when the
	// expiry moves later, which is a renewal.
	NotifiedDays []int `json:"notifiedDays,omitempty"`
}

// HealthSample is one recorded reachability check for a monitored bookmark.
//
// The JSON keys are deliberately terse and the file is written compactly: this is
// the one file in the app that grows per check rather than per bookmark, so a few
// bytes per sample decide whether the history stays a few hundred KB or a few MB.
type HealthSample struct {
	T      int64 `json:"t"`           // Unix milliseconds
	Up     bool  `json:"u"`           // Reachable (HealthScanCache.Status == "online")
	PingMs int   `json:"p,omitempty"` // Response time; 0 when the request never completed
	Code   int   `json:"c,omitempty"` // HTTP status; 0 on a network-level failure
	// Alerted marks the failed sample that triggered a "down" webhook. It makes
	// "this outage has already alerted" a recorded fact rather than something
	// re-derived from a failure count, which manual re-checks and bulk retests
	// also append to. Set on at most one sample per outage, so it stays absent
	// from virtually every sample written.
	Alerted bool `json:"a,omitempty"`
	// Maint marks a sample taken inside a maintenance window. The check still
	// ran and the result is still recorded — the heartbeat should show what
	// actually happened — but uptime ratios skip it, so a nightly backup does not
	// read as a nightly outage.
	Maint bool `json:"m,omitempty"`
	// Fail is why a failed check failed, as a short class: dns, timeout,
	// refused, tls, redirect, content, http, or other. Empty on a sample that
	// succeeded.
	//
	// The engine has always worked this out — classifyPingError runs on every
	// failed check — and then dropped it, so a DNS outage and a refused
	// connection were both recorded as "Up: false, Code: 0" and reached the
	// incident list, the fleet timeline and the CSV export with no cause at all.
	// A class rather than the sentence: the sentence is for a human reading one
	// row, the class is what a list can group and a column can hold.
	Fail string `json:"e,omitempty"`
	// D is a short detail for a network check sample ("loss 25%", "443 open"),
	// at most netDetailMax runes; L its second number (loss percent, days left).
	D string `json:"d,omitempty"`
	L int    `json:"l,omitempty"`
	// Slow and ViaTCP are flags of a network check sample (the answer came in
	// over its slow threshold; a ping was answered through a TCP connect), so
	// no state is read out of the free text of D.
	Slow   bool `json:"s,omitempty"`
	ViaTCP bool `json:"v,omitempty"`
}

// HealthHistoryFile stores per-URL sample history for monitored bookmarks, kept
// separate from HealthScanCacheFile because it is rewritten on every monitor run
// and would otherwise make the (small, frequently read) health cache expensive.
type HealthHistoryFile struct {
	GeneratedAt int64 `json:"generatedAt"`
	// Samples maps canonical URL to samples in ascending time order.
	Samples map[string][]HealthSample `json:"samples"`
	// Days maps canonical URL to one summary per day, ascending, for the part
	// of the history whose individual checks have been dropped. Raw samples are
	// capped per URL — roughly a week on a five-minute monitor — so before this
	// the "30 days" figure was computed over whatever survived that cap. Folding
	// each day into a summary before dropping it costs a few bytes a day and
	// makes the long windows mean what they say.
	Days map[string][]HealthDay `json:"days,omitempty"`
}

// HealthDay is one URL's day, kept after its individual samples are gone.
//
// Keys are terse for the same reason HealthSample's are: this file is rewritten
// on every monitor run.
type HealthDay struct {
	D int64 `json:"d"`           // Start of the day, Unix milliseconds, UTC
	N int   `json:"n"`           // Checks counted (maintenance samples excluded, as in uptimeRatio)
	U int   `json:"u"`           // How many of them succeeded
	P int   `json:"p,omitempty"` // Mean response time in ms across the successful checks
	// PN is how many checks P averages: the successful ones that had a ping.
	// Absent in summaries written before it; those fall back to U.
	PN int `json:"pn,omitempty"`
	// X is the slowest response time of the day in ms, across the successful
	// checks that had a ping. The trend chart draws it as the day's peak.
	// Absent in summaries written before it; those draw the mean.
	X int `json:"x,omitempty"`
}

// HealthTrendPoint is one day's summary of the whole collection.
//
// Keys are terse for the same reason HealthSample's are, though this file grows
// per day rather than per check, so it stays tiny either way: one point is a
// handful of integers and 90 of them are a few KB.
type HealthTrendPoint struct {
	T         int64 `json:"t"`           // Unix ms, the start of the day this describes
	Total     int   `json:"n"`           // Bookmarks in the collection
	Healthy   int   `json:"h"`           // Nothing wrong with them
	Broken    int   `json:"b,omitempty"` // Unreachable, excluding monitors
	MonDown   int   `json:"d,omitempty"` // Monitors unreachable right now
	Monitored int   `json:"m,omitempty"`
	Unchecked int   `json:"u,omitempty"`
	Stale     int   `json:"s,omitempty"`
	Unused    int   `json:"x,omitempty"`
	Duplicate int   `json:"p,omitempty"`
	// Untagged and Opens make this a record of the collection rather than only
	// of its health. Statistics could show every figure it has as a number and
	// none of them as a direction: "102 bookmarks" says nothing about whether
	// that is ten more than last week. These two are the ones that move on
	// their own — tagging is the tidying people actually do, and opens are what
	// the library is for — and both were already counted on every report build.
	Untagged int `json:"g,omitempty"`
	Opens    int `json:"o,omitempty"`
	// Score is the average health score across the collection, 0..100. Stored
	// alongside the counts because the header badge shows a percentage healthy
	// while the rows carry scores, and a trend of one cannot be derived from the
	// other.
	Score int `json:"c,omitempty"`
}

// HealthTrendFile is the collection's health over time: one point per day.
//
// Kept apart from the report cache because that is a disposable snapshot of
// right now, rebuilt every few minutes, while this is the only record of what
// yesterday looked like — losing it cannot be undone by rebuilding.
type HealthTrendFile struct {
	GeneratedAt int64 `json:"generatedAt"`
	// Points in ascending time order, at most one per day.
	Points []HealthTrendPoint `json:"points"`
}

// Undo/Redo history
type HistoryEntry struct {
	Timestamp   int64     `json:"timestamp"`
	Action      string    `json:"action"` // "add", "remove", "update", "move"
	PageID      int       `json:"pageId"`
	Bookmark    *Bookmark `json:"bookmark,omitempty"`
	OldBookmark *Bookmark `json:"oldBookmark,omitempty"`
	Index       int       `json:"index"`
}

type UndoRedoManager struct {
	History      []HistoryEntry
	CurrentIndex int
}

// Bookmark preview metadata
type BookmarkPreview struct {
	URL   string `json:"url"`
	Title string `json:"title"`
	// OriginalTitle is the page's title as it came, set only when cleaning
	// changed it (page_title_clean.go). A form offers it back.
	OriginalTitle string `json:"originalTitle,omitempty"`
	Description   string `json:"description"`
	Image         string `json:"image"`
	Domain        string `json:"domain"`
	Icon          string `json:"icon"`
	/*
	 * ImageSource and IconSource are where Image and Icon were fetched from.
	 *
	 * Image and Icon hold a local path under /data/preview-images/ and never a
	 * remote URL: a card that loaded the remote address would announce the
	 * reader to every site they had saved, which is the whole reason these are
	 * cached at all. The source is kept so an evicted, cleared or
	 * never-backed-up file can be fetched again without re-parsing the page.
	 */
	ImageSource string `json:"imageSource,omitempty"`
	IconSource  string `json:"iconSource,omitempty"`
	// ImageFetchedAt is when the media fetch was last attempted, successful or
	// not, so a source that 404s is not retried on every hover forever.
	ImageFetchedAt int64 `json:"imageFetchedAt,omitempty"`
	// IconFetchedAt is the same for the site's icon.
	IconFetchedAt int64 `json:"iconFetchedAt,omitempty"`
	/*
	 * SiteName is og:site_name -- what the publisher calls itself.
	 *
	 * Worth its own field because a domain is not a name: "arstechnica.com"
	 * beside "Ars Technica" reads as an address beside a masthead, and on a card
	 * the second one is what a reader recognises. Absent on most pages, so every
	 * caller has to treat it as optional rather than as the domain's replacement.
	 */
	SiteName string `json:"siteName,omitempty"`
	/*
	 * ContentLength is how much readable text the page carried, from
	 * go-readability.
	 *
	 * Kept because it is the second, independent soft-404 signal: a page that
	 * still answers 200 but has shrunk from four thousand characters to two
	 * hundred has been replaced by something that is not the article. The
	 * phrase-matching in health_soft404.go only sees pages that say so in
	 * words; this sees the ones that do not.
	 */
	ContentLength int `json:"contentLength,omitempty"`
	// Author and PublishedAt, when the page states them. Both are common in
	// Open Graph and in article markup, and both are things a reader looking at
	// a saved page wants without opening it.
	Author      string `json:"author,omitempty"`
	PublishedAt int64  `json:"publishedAt,omitempty"`
	// EmbedHTML is an oEmbed player, for the providers that offer one.
	EmbedHTML string `json:"embedHtml,omitempty"`
	/*
	 * Keywords is what the page said it was about, for the tag suggestions.
	 *
	 * Derived words only -- never the page's text. A dozen words is tens of
	 * bytes per bookmark; the prose they came from would be megabytes in the
	 * data directory and in every backup ZIP. See extractKeywords.
	 */
	Keywords []string `json:"keywords,omitempty"`
	/*
	 * KeywordsAt is when this page was last read for keywords.
	 *
	 * Its own stamp rather than FetchedAt, which belongs to the preview card:
	 * a page with no words of its own has to be remembered as asked-and-empty
	 * or every round would offer it again, and forgetting the words has to
	 * make it askable again without throwing away the card. One field says
	 * both.
	 */
	KeywordsAt int64 `json:"keywordsAt,omitempty"`
	FetchedAt  int64 `json:"fetchedAt"`
}

// GetDataRevision fingerprints bookmark, category, finder, page, and settings files.
// Content hashes change when data changes; mtimes alone do not affect the revision.
func (fs *FileStore) GetDataRevision() string {
	fs.mutex.RLock()
	if fs.readCache.revisionOK {
		revision := fs.readCache.revision
		fs.mutex.RUnlock()
		return revision
	}
	fs.mutex.RUnlock()

	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if fs.readCache.revisionOK {
		return fs.readCache.revision
	}

	fs.ensureDataDir()

	paths := []string{
		fs.settingsFile,
		fs.colorsFile,
		fs.pageOrderFile,
		filepath.Join(fs.dataDir, "finders.json"),
		filepath.Join(fs.dataDir, "inbox.json"),
		filepath.Join(fs.dataDir, "trash.json"),
	}

	// Bookmark files are hashed over their *content* rather than their bytes,
	// below. A health check writes LastChecked and LastError straight into
	// bookmarks-*.json, so hashing the raw file made every ping move the
	// revision -- which is the signal clients use to drop their page cache.
	// The result was that switching pages refetched bookmarks, categories and
	// blocks every single time, and the dashboard visibly rebuilt itself on
	// each switch. Status is not content, so it must not move this.
	bookmarkPaths := []string{}
	if entries, err := os.ReadDir(fs.dataDir); err == nil {
		for _, entry := range entries {
			name := entry.Name()
			if strings.HasPrefix(name, "bookmarks-") && strings.HasSuffix(name, ".json") {
				bookmarkPaths = append(bookmarkPaths, filepath.Join(fs.dataDir, name))
			}
		}
	}

	sort.Strings(paths)
	sort.Strings(bookmarkPaths)

	hash := sha256.New()
	for _, path := range paths {
		data, err := os.ReadFile(path)
		if err != nil {
			hash.Write([]byte(path + ":missing;"))
			continue
		}
		fileHash := sha256.Sum256(data)
		hash.Write([]byte(path + ":"))
		hash.Write(fileHash[:])
		hash.Write([]byte(";"))
	}

	for _, path := range bookmarkPaths {
		data, err := os.ReadFile(path)
		if err != nil {
			hash.Write([]byte(path + ":missing;"))
			continue
		}
		var page PageWithBookmarks
		if err := json.Unmarshal(data, &page); err != nil {
			// Unreadable as a page file: fall back to the raw bytes rather than
			// silently treating it as empty.
			fileHash := sha256.Sum256(data)
			hash.Write([]byte(path + ":raw:"))
			hash.Write(fileHash[:])
			hash.Write([]byte(";"))
			continue
		}
		hash.Write([]byte(path + ":"))
		// Everything on the page except the bookmarks' status fields: the page
		// itself, its categories and its block order all still move the
		// revision, because a change to any of them is a change a client needs.
		meta := page
		meta.Bookmarks = nil
		if metaBytes, err := json.Marshal(meta); err == nil {
			metaHash := sha256.Sum256(metaBytes)
			hash.Write(metaHash[:])
		}
		for _, bm := range page.Bookmarks {
			hash.Write([]byte(bookmarkContentFingerprint(bm)))
			hash.Write([]byte("\x01"))
			hash.Write([]byte(bookmarkSettingsFingerprint(bm)))
			// Only here: a reminder is set with PATCH and is not part of the
			// page a tab saves, nor of its history.
			hash.Write([]byte("\x01" + strconv.FormatInt(bm.RemindAt, 10)))
			hash.Write([]byte("\x02"))
		}
		hash.Write([]byte(";"))
	}

	sum := hash.Sum(nil)
	revision := hex.EncodeToString(sum[:8])
	fs.readCache.revision = revision
	fs.readCache.revisionOK = true
	return revision
}

// GetSettingsRevision is a fingerprint of the files that decide how the app
// looks and behaves, as opposed to what is in it.
//
// The whole-data revision already changes when settings.json does, and the
// client's poll only ever reloaded bookmarks, inbox and health on that change —
// so a second device kept showing stale chrome after every config change while
// paying for the poll that could have told it. A separate hash means the poll
// can tell "someone edited a bookmark" from "someone changed a setting" and do
// the right, more expensive thing only for the second.
func (fs *FileStore) GetSettingsRevision() string {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	fs.ensureDataDir()

	hash := sha256.New()
	for _, path := range []string{fs.settingsFile, fs.colorsFile} {
		data, err := os.ReadFile(path)
		if err != nil {
			hash.Write([]byte(path + ":missing;"))
			continue
		}
		fileHash := sha256.Sum256(data)
		hash.Write([]byte(path + ":"))
		hash.Write(fileHash[:])
		hash.Write([]byte(";"))
	}
	sum := hash.Sum(nil)
	return hex.EncodeToString(sum[:8])
}

// LookMigration is what the move to Aurora Glass left behind: the theme the install was on, and
// whether the dialog that explains the move has been answered yet.
type LookMigration struct {
	From    string `json:"from,omitempty"`
	Pending bool   `json:"pending"`
	At      int64  `json:"at,omitempty"`
}

// migrateToAuroraGlass puts an install on Aurora Glass, on the half it was on, and records the
// theme it had. An install already on Aurora Glass has nothing to explain and gets no dialog.
// Neither does one on the default theme: a file that names no theme is given the default before
// this runs, and should end where a fresh install does.
func migrateToAuroraGlass(settings *Settings, now int64) {
	settings.AuroraGlassMigrated = true
	from := settings.Theme
	if from == "" || from == defaultThemeID || from == defaultThemeLightID || strings.HasPrefix(from, "aurora-glass-") {
		return
	}
	light := strings.HasSuffix(from, "-light") || from == "light"
	if light {
		settings.Theme = auroraGlassThemeLightID
	} else {
		settings.Theme = auroraGlassThemeID
	}
	settings.LookMigration = &LookMigration{From: from, Pending: true, At: now}
}

// shippedClassicThemes are the themes that once shipped with materialStyle classic and now follow
// the install-wide choice.
var shippedClassicThemes = map[string]bool{"look-berry-dark": true, "look-berry-light": true}

// normalizeGreetingBirthday keeps a "MM-DD" that is a real calendar day and
// drops anything else. 29 February is allowed: the year is a leap one.
func normalizeGreetingBirthday(v string) string {
	v = strings.TrimSpace(v)
	if len(v) != 5 {
		return ""
	}
	d, err := time.Parse("2006-01-02", "2000-"+v)
	if err != nil || d.Format("01-02") != v {
		return ""
	}
	return v
}

// normalizeCelebrations keeps the two other words exactly and turns anything
// else, a missing key included, into the default, quiet.
func normalizeCelebrations(v string) string {
	switch v {
	case celebrationsOff, celebrationsConfetti:
		return v
	}
	return celebrationsQuiet
}
