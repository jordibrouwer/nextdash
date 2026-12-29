package app

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

/*
Widgets: a block on the dashboard that holds something other than bookmarks.

The grid already draws blocks that are not categories -- smart collections go
through the same column builder -- so a widget is a third kind of block rather
than a new rendering model. What it needs that those did not is a place in the
order: a smart collection always sits at the top, and a widget has to be able to
live between two categories the reader chose.

Stored beside categories in bookmarks-N.json, because they share one ordering.
Two files each carrying half the order is how a drag ends up writing one and not
the other, and then the dashboard and the config screen disagree about where
something is.
*/

// widgetIDPrefix marks a block id as a widget, so one glance at an entry in
// BlockOrder says which list it belongs to without consulting either.
const widgetIDPrefix = "w_"

// WidgetType is a kind of widget the server will accept.
type WidgetType string

const (
	// WidgetTypeHealth reports what the health view would report, in a block.
	WidgetTypeHealth WidgetType = "health"
	// WidgetTypeUptime lists monitored bookmarks by how well they have been
	// answering -- what is down now, uptime over a window, the longest outage.
	WidgetTypeUptime WidgetType = "uptime"
	// WidgetTypeGarden draws each monitored bookmark as a plant that grows with
	// the days without an outage (health_growth.go).
	WidgetTypeGarden WidgetType = "garden"
	// WidgetTypeCerts lists certificates about to expire, grouped by host: ten
	// bookmarks on one domain are one line, because expiry is a property of the
	// host and not of any one bookmark.
	WidgetTypeCerts WidgetType = "certs"
	// WidgetTypeDomains is the same list for the registrations behind the hosts:
	// which domain names run out, by registrable domain.
	WidgetTypeDomains WidgetType = "domains"
	// WidgetTypeTrend draws broken links over time. One number cannot say
	// whether things are getting better; the line can.
	WidgetTypeTrend WidgetType = "trend"
	// WidgetTypeInbox reports what is waiting to be filed, and how long it has
	// been waiting.
	WidgetTypeInbox WidgetType = "inbox"
	// WidgetTypeUnsorted lists bookmarks kept from the inbox without a
	// dashboard category -- the same list the full Unsorted view shows,
	// chronological, most recent first.
	WidgetTypeUnsorted WidgetType = "unsorted"
	// WidgetTypeSources reports what each import source last did. An import that
	// failed is visible only in config today, so it is found by wondering why
	// nothing new arrived.
	WidgetTypeSources WidgetType = "sources"
	// WidgetTypeNeglected asks the graveyard question in reverse: not which link
	// died, but which one you stopped opening.
	WidgetTypeNeglected WidgetType = "neglected"
	/*
	 * WidgetTypeArchive reports how much of the collection survives the page
	 * it points at.
	 *
	 * The release that learned to keep copies never said how many links have
	 * one. And the figure worth showing is not the count of copies: it is the
	 * links that are already broken and have nothing to fall back on, which is
	 * the moment the page is actually lost.
	 */
	WidgetTypeArchive WidgetType = "archive"
	// WidgetTypeTrash reports what is waiting in the trash and when it leaves.
	// Retention deletes on a timer, and a timer nothing displays is a deletion
	// nobody agreed to.
	WidgetTypeTrash WidgetType = "trash"
	// WidgetTypeUnchecked counts the blind spots: bookmarks never checked,
	// checked long ago, or with checking switched off. The health widget
	// reports what the checks found, which says nothing about what they never
	// looked at.
	WidgetTypeUnchecked WidgetType = "unchecked"
	// WidgetTypeDuplicates reports the same address stored more than once. The
	// server already computes this for the health view; without a tile it is
	// only found by going looking.
	WidgetTypeDuplicates WidgetType = "duplicates"
	// WidgetTypeBackups reports how old the newest automatic backup is, and
	// whether the last run failed -- the one figure that is worth nothing
	// until the day it is worth everything.
	WidgetTypeBackups WidgetType = "backups"
	/*
	 * WidgetTypeCustom reads a figure out of any JSON endpoint.
	 *
	 * The one escape hatch, and the only widget that talks to anything outside.
	 * A dashboard that grows a widget per service ends up maintaining one thing
	 * per upstream release it does not control; this answers "my service is not
	 * in the list" without adding a codepath per service.
	 */
	// WidgetTypeCPU reports the processor: a percentage and the load average
	// in one tile, because either alone answers half the question.
	WidgetTypeCPU WidgetType = "cpu"
	// WidgetTypeDisks reports free space per configured mount -- the array and
	// the cache on Unraid, a volume on a NAS.
	WidgetTypeDisks WidgetType = "disks"
	// WidgetTypeMemory reports memory in use against the total, counting the
	// page cache as the reclaimable thing it is rather than as used.
	WidgetTypeMemory WidgetType = "memory"
	// WidgetTypeDocker counts containers: how many run, how many do not, and
	// which have a healthcheck that is failing.
	WidgetTypeDocker WidgetType = "docker"
	// WidgetTypeContainers lists the containers themselves, one row each with
	// its state and how long it has run -- the names the docker widget counts.
	WidgetTypeContainers WidgetType = "containers"
	// WidgetTypeWeather reports current conditions beside a forecast, for the
	// location already set for the header's own weather line.
	WidgetTypeWeather WidgetType = "weather"
	// WidgetTypeCalendar lists what is coming up from the ICS feed set for it,
	// soonest first.
	WidgetTypeCalendar WidgetType = "calendar"
	/*
	 * WidgetTypeRSS lists the latest articles from the feeds it is given.
	 *
	 * Not the feeds widget, which reports on feeds rather than from them:
	 * that one counts what is new per feed and deliberately keeps no titles,
	 * because Fresh is a checker and not a reader. This is the reader.
	 */
	WidgetTypeRSS WidgetType = "rss"
	// WidgetTypeFeedNews lists the sites whose watched feeds have unread
	// items. It fetches nothing: it reads the watch list the dashboard holds.
	WidgetTypeFeedNews WidgetType = "feed-news"

	/*
	 * WidgetTypeJellyfin shows what was added to a Jellyfin server lately,
	 * with posters. The key stays on this server: the tile reads by widget id
	 * and its pictures come through /api/widgets/jellyfin/image.
	 */
	WidgetTypeJellyfin WidgetType = "jellyfin"
	// WidgetTypeJellyfinPlaying shows who watches what on Jellyfin right now.
	WidgetTypeJellyfinPlaying WidgetType = "jellyfin-playing"
	// WidgetTypeEmby shows what was added to an Emby server lately, through the Jellyfin client.
	WidgetTypeEmby WidgetType = "emby"
	// WidgetTypeEmbyPlaying shows who watches what on Emby right now.
	WidgetTypeEmbyPlaying WidgetType = "emby-playing"
	// WidgetTypePlex shows what was added to Plex lately, read through Tautulli.
	WidgetTypePlex WidgetType = "plex"
	// WidgetTypePlexPlaying shows who watches what on Plex right now, through Tautulli.
	WidgetTypePlexPlaying WidgetType = "plex-playing"
	// WidgetTypeSonarr and WidgetTypeRadarr show what is coming and what is
	// downloading, with posters, through the same media tile as Jellyfin.
	WidgetTypeSonarr WidgetType = "sonarr"
	WidgetTypeRadarr WidgetType = "radarr"
	// WidgetTypeSeerr shows requests in Overseerr or Jellyseerr: what was
	// asked for, by whom, and whether it has arrived.
	WidgetTypeSeerr WidgetType = "seerr"
	// WidgetTypeQBittorrent and WidgetTypeSABnzbd show what a download client
	// is busy with: progress, speed and time left, with totals on top.
	WidgetTypeQBittorrent WidgetType = "qbittorrent"
	WidgetTypeSABnzbd     WidgetType = "sabnzbd"
	// The Beszel types read one hub four ways: every system, one system, only
	// what needs a look, and every disk.
	WidgetTypeBeszel          WidgetType = "beszel"
	WidgetTypeBeszelSystem    WidgetType = "beszel-system"
	WidgetTypeBeszelAttention WidgetType = "beszel-attention"
	WidgetTypeBeszelStorage   WidgetType = "beszel-storage"
	// The DNS blocker types show queries, what is blocked and who asks.
	WidgetTypeAdguard WidgetType = "adguard"
	WidgetTypePihole  WidgetType = "pihole"
	// WidgetTypeJellystat shows plays, the most viewed and the most active
	// people from a Jellystat server.
	WidgetTypeJellystat WidgetType = "jellystat"
	// The Immich types read one photo library five ways: photos, a slideshow,
	// albums, people and the server's own state.
	WidgetTypeImmich          WidgetType = "immich"
	WidgetTypeImmichSlideshow WidgetType = "immich-slideshow"
	WidgetTypeImmichAlbums    WidgetType = "immich-albums"
	WidgetTypeImmichPeople    WidgetType = "immich-people"
	WidgetTypeImmichStatus    WidgetType = "immich-status"
	// WidgetTypeBazarr shows missing and fetched subtitles from a Bazarr server.
	WidgetTypeBazarr WidgetType = "bazarr"
	// WidgetTypeProwlarr shows how the indexers of a Prowlarr server are doing.
	WidgetTypeProwlarr WidgetType = "prowlarr"
	// WidgetTypeGlances is one Glances host from nextDash's own record of it:
	// meters or the processor's last hour, opening the Glances page.
	WidgetTypeGlances WidgetType = "glances"
	// WidgetTypeNetTests shows what the monitor loop already measures for a
	// few network checks on bookmarks. It runs nothing itself.
	WidgetTypeNetTests WidgetType = "nettests"
	// WidgetTypeHomeAssistant shows chosen entities per room and switches a
	// safe few of them.
	WidgetTypeHomeAssistant WidgetType = "homeassistant"
	WidgetTypeCustom        WidgetType = "custom"
	// WidgetTypeNotes holds a short text of the reader's own, some lines of it
	// tickable. The text is the widget's config, so it travels with the page.
	WidgetTypeNotes WidgetType = "notes"
	// WidgetTypeStack is a frame that holds other widgets of the same page as
	// tabs, one showing at a time. Its members are ids in config; they stay
	// widgets of the page (their settings, their sign-ins, their place in the
	// order) and are left out of the grid while a stack holds them.
	WidgetTypeStack WidgetType = "stack"
	// WidgetTypeClock shows the time in a few places, WidgetTypeCountdown the
	// days left to (or since) a date. Both are drawn in the browser from their
	// config alone: no service is asked and nothing is stored but the settings.
	WidgetTypeClock     WidgetType = "clock"
	WidgetTypeCountdown WidgetType = "countdown"
	// WidgetTypeTimer is a kitchen timer or a pomodoro timer. Like the clock it
	// is drawn in the browser: a running timer lives in the reader's own
	// localStorage, and the server keeps only the settings.
	WidgetTypeTimer WidgetType = "timer"

	// The Unraid widgets read the Unraid server set under Config -> Containers
	// (unraid_settings.go). One connection for all of them: a widget only says
	// how it draws.
	WidgetTypeUnraid              WidgetType = "unraid"
	WidgetTypeUnraidArray         WidgetType = "unraidArray"
	WidgetTypeUnraidParity        WidgetType = "unraidParity"
	WidgetTypeUnraidShares        WidgetType = "unraidShares"
	WidgetTypeUnraidVMs           WidgetType = "unraidVms"
	WidgetTypeUnraidUPS           WidgetType = "unraidUps"
	WidgetTypeUnraidNotifications WidgetType = "unraidNotifications"
)

// knownWidgetTypes is the register. A type not in here is refused rather than
// stored: a widget whose type nothing renders is an invisible block that still
// takes a place in the order.
var knownWidgetTypes = map[WidgetType]struct{}{
	WidgetTypeHealth:          {},
	WidgetTypeUptime:          {},
	WidgetTypeGarden:          {},
	WidgetTypeCerts:           {},
	WidgetTypeDomains:         {},
	WidgetTypeTrend:           {},
	WidgetTypeInbox:           {},
	WidgetTypeUnsorted:        {},
	WidgetTypeSources:         {},
	WidgetTypeNeglected:       {},
	WidgetTypeArchive:         {},
	WidgetTypeTrash:           {},
	WidgetTypeUnchecked:       {},
	WidgetTypeDuplicates:      {},
	WidgetTypeBackups:         {},
	WidgetTypeCPU:             {},
	WidgetTypeDisks:           {},
	WidgetTypeMemory:          {},
	WidgetTypeDocker:          {},
	WidgetTypeContainers:      {},
	WidgetTypeWeather:         {},
	WidgetTypeCalendar:        {},
	WidgetTypeRSS:             {},
	WidgetTypeFeedNews:        {},
	WidgetTypeCustom:          {},
	WidgetTypeNotes:           {},
	WidgetTypeStack:           {},
	WidgetTypeClock:           {},
	WidgetTypeCountdown:       {},
	WidgetTypeTimer:           {},
	WidgetTypeJellyfin:        {},
	WidgetTypeEmby:            {},
	WidgetTypeSonarr:          {},
	WidgetTypeRadarr:          {},
	WidgetTypeSeerr:           {},
	WidgetTypeQBittorrent:     {},
	WidgetTypeSABnzbd:         {},
	WidgetTypeHomeAssistant:   {},
	WidgetTypeJellyfinPlaying: {},
	WidgetTypeEmbyPlaying:     {},
	WidgetTypePlex:            {},
	WidgetTypePlexPlaying:     {},
	WidgetTypeBeszel:          {},
	WidgetTypeBeszelSystem:    {},
	WidgetTypeBeszelAttention: {},
	WidgetTypeBeszelStorage:   {},
	WidgetTypeAdguard:         {},
	WidgetTypePihole:          {},
	WidgetTypeJellystat:       {},
	WidgetTypeBazarr:          {},
	WidgetTypeImmich:          {},
	WidgetTypeImmichSlideshow: {},
	WidgetTypeImmichAlbums:    {},
	WidgetTypeImmichPeople:    {},
	WidgetTypeImmichStatus:    {},
	WidgetTypeProwlarr:        {},
	WidgetTypeGlances:         {},
	WidgetTypeNetTests:        {},

	WidgetTypeUnraid:              {},
	WidgetTypeUnraidArray:         {},
	WidgetTypeUnraidParity:        {},
	WidgetTypeUnraidShares:        {},
	WidgetTypeUnraidVMs:           {},
	WidgetTypeUnraidUPS:           {},
	WidgetTypeUnraidNotifications: {},
}

var errUnknownWidgetType = errors.New("unknown widget type")

// errTooManyWidgets is a refusal rather than a truncation: a caller that sent
// more than a page holds should be told, not quietly handed back the first
// twenty-four.
var errTooManyWidgets = errors.New("too many widgets for one page")

/*
Widget is one block.

Config is deliberately a free-form map rather than a struct per type: the server
stores and orders widgets, and what a health widget needs to know is the health
widget's business. A typed field per setting would mean every new widget type
changes this file and every file that reads it.
*/
type Widget struct {
	ID    string     `json:"id"`
	Type  WidgetType `json:"type"`
	Title string     `json:"title,omitempty"`
	// VisibleOn limits the widget to one kind of screen: "desktop" or
	// "mobile". Empty is every screen; see visible_on.go.
	VisibleOn string `json:"visibleOn,omitempty"`
	// Everywhere puts a copy of the widget on every page; see
	// widgets_everywhere.go. EverywhereSkip lists the pages that took theirs off.
	// A pointer so a save that leaves it out (an older tab) is told apart from
	// one that says false: only false switches it off.
	Everywhere     *bool `json:"everywhere,omitempty"`
	EverywhereSkip []int `json:"everywhereSkip,omitempty"`
	// EverywhereRev counts the changes another page pushed into this copy. A
	// save that sends a lower one comes from a tab that has not seen them.
	EverywhereRev int `json:"everywhereRev,omitempty"`
	// Config is whatever that type understands. Never nil after normalisation,
	// so a renderer can read it without checking.
	Config map[string]any `json:"config,omitempty"`
}

// newWidgetID mints an id that cannot collide with a category slug.
//
// Random rather than sequential: ids end up in BlockOrder, and a counter would
// hand a deleted widget's number to the next one, which then inherits its place
// in the order.
func newWidgetID() string {
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		// A source of randomness that fails is not something to paper over with
		// a predictable id; the caller gets an empty one and refuses the write.
		return ""
	}
	return widgetIDPrefix + hex.EncodeToString(buf)
}

// isWidgetID reports whether a block id names a widget.
func isWidgetID(id string) bool {
	return strings.HasPrefix(id, widgetIDPrefix)
}

// isCollectionBlockID reports whether a block id names a collection: a
// built-in one (__smart_today__ and the rest), the reader's own (custom:<id>)
// or one generated per tag (tag:<tag>).
func isCollectionBlockID(id string) bool {
	return strings.HasPrefix(id, "__smart_") || strings.HasPrefix(id, "custom:") || strings.HasPrefix(id, "tag:")
}

/*
normalizeWidget trims a widget into the shape the rest of the code may assume.

Returns an error for a type nothing renders, because storing one would put a
block in the order that draws nothing -- a gap in the grid with no way to select
or remove it from the dashboard.
*/
func normalizeWidget(widget Widget) (Widget, error) {
	widget.Type = WidgetType(strings.TrimSpace(string(widget.Type)))
	if _, ok := knownWidgetTypes[widget.Type]; !ok {
		return Widget{}, errUnknownWidgetType
	}

	widget.ID = strings.TrimSpace(widget.ID)
	isNew := !isWidgetID(widget.ID)
	if isNew {
		widget.ID = newWidgetID()
	}
	if widget.ID == "" {
		return Widget{}, errors.New("could not generate a widget id")
	}

	widget.Title = strings.TrimSpace(widget.Title)
	// On a character: cut on a byte, a long Chinese title ended in "�".
	widget.Title = truncateRunes(widget.Title, 80)
	widget.VisibleOn = normalizeVisibleOn(widget.VisibleOn)
	if widget.Type == WidgetTypeStack || !widget.everywhereOn() {
		widget.Everywhere = nil
		widget.EverywhereSkip = nil
		widget.EverywhereRev = 0
	} else {
		on := true
		widget.Everywhere = &on
		widget.EverywhereSkip = normalizeEverywhereSkip(widget.EverywhereSkip)
		// From 1, so that a tab holding a copy never pushed into still sends
		// one: 0 is what a save without a revision reads as.
		widget.EverywhereRev = max(widget.EverywhereRev, 1)
	}
	// Config is the client's, so it is narrowed to what this type declares
	// before it reaches storage -- see sanitizeWidgetConfig.
	widget.Config = sanitizeWidgetConfig(widget.Type, widget.Config)
	// A notes widget being added starts with the example note. Only when new:
	// an existing one that was emptied must stay empty.
	if isNew && widget.Type == WidgetTypeNotes {
		if text, _ := widget.Config["text"].(string); strings.TrimSpace(text) == "" {
			widget.Config["text"] = notesStarterText
		}
	}
	return widget, nil
}

/*
resolveBlockOrder decides the order the dashboard draws blocks in.

Three rules, and the second is the one that matters:

Stored order first, for the ids that still exist. An id naming something that
has since been deleted is skipped rather than leaving a hole.

Anything not named in the stored order goes after it, categories before widgets,
each in its own existing order. That is what makes this safe to add to a file
written before BlockOrder existed: with no stored order at all, every category
falls through to this rule and comes out exactly as it went in.

And nothing appears twice, however often the stored order names it.

A collection id is kept where it stands although it is neither a category nor a
widget: collections are blocks too, placed per page, and whether one renders on
this page (its page list, its switch, whether anything matches) is the
dashboard's to decide. It skips an id that draws nothing.
*/
func resolveBlockOrder(stored []string, categories []Category, widgets []Widget) []string {
	known := make(map[string]struct{}, len(categories)+len(widgets))
	for _, category := range categories {
		if id := strings.TrimSpace(category.ID); id != "" {
			known[id] = struct{}{}
		}
	}
	for _, widget := range widgets {
		if id := strings.TrimSpace(widget.ID); id != "" {
			known[id] = struct{}{}
		}
	}

	out := make([]string, 0, len(known))
	placed := make(map[string]struct{}, len(known))
	for _, id := range stored {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, exists := known[id]; !exists && !isCollectionBlockID(id) {
			continue
		}
		if _, already := placed[id]; already {
			continue
		}
		placed[id] = struct{}{}
		out = append(out, id)
	}

	for _, category := range categories {
		id := strings.TrimSpace(category.ID)
		if id == "" {
			continue
		}
		if _, already := placed[id]; already {
			continue
		}
		placed[id] = struct{}{}
		out = append(out, id)
	}
	for _, widget := range widgets {
		id := strings.TrimSpace(widget.ID)
		if id == "" {
			continue
		}
		if _, already := placed[id]; already {
			continue
		}
		placed[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

// widgetMaxPerPage bounds a page. Twenty-four is two columns of a screenful:
// past that a widget is no longer a summary of the page, it is the page. The
// body limit on the save route is not a substitute -- it bounds the bytes, not
// the number of blocks the grid then has to draw on every render.
const widgetMaxPerPage = 24

/*
normalizeWidgets cleans a page's widgets, dropping the ones nothing renders.

Dropping rather than refusing the whole write: a file that arrived from an older
or newer version should still open, minus the block that cannot be drawn. The
cap is applied on the way out for the same reason -- a file that somehow holds
more is read as its first twenty-four rather than refused entirely.
*/
/*
normalizeWidgetsForSave is the same cleaning, for a write rather than a read.

The difference is what happens to a widget it cannot make sense of. Reading
drops it, which is right: a file from another version should still open, minus
the block nothing draws. Writing refuses, because dropping there is silent data
loss -- one unknown type in a request had every other widget on the page
discarded and answered 200, which is how a dashboard loses fourteen tiles to a
single bad entry.

Over the cap is refused for the same reason: truncating to twenty-four and
answering 200 tells the caller nothing about the six that went missing.
*/
func normalizeWidgetsForSave(widgets []Widget) ([]Widget, error) {
	if len(widgets) == 0 {
		return nil, nil
	}
	if len(widgets) > widgetMaxPerPage {
		return nil, fmt.Errorf("%w: a page holds at most %d, got %d",
			errTooManyWidgets, widgetMaxPerPage, len(widgets))
	}

	out := make([]Widget, 0, len(widgets))
	seen := make(map[string]struct{}, len(widgets))
	for _, widget := range widgets {
		normalized, err := normalizeWidget(widget)
		if err != nil {
			return nil, fmt.Errorf("widget %q: %w", widget.Type, err)
		}
		// A duplicate id is the client sending the same block twice; keeping
		// the first is not a loss, since the second is the same block.
		if _, dup := seen[normalized.ID]; dup {
			continue
		}
		seen[normalized.ID] = struct{}{}
		out = append(out, normalized)
	}
	if len(out) == 0 {
		return nil, nil
	}
	return pruneStackMembers(out), nil
}

// widgetMaxStackMembers is how many tabs one stack holds. Past a handful the tab
// strip is a menu, and there is a menu for that: the page.
const widgetMaxStackMembers = 6

/*
pruneStackMembers makes every stack's members true.

A member is a widget of this same page that is not itself a stack, held by at
most one stack (the first in page order keeps it), up to widgetMaxStackMembers,
in the order the stack lists them. Deleting a widget, moving it to another page
or importing a template can all leave a stack naming something that is not
there; here is the one place that is put right, on every read and every write,
so no caller has to remember to.
*/
func pruneStackMembers(widgets []Widget) []Widget {
	hasStack := false
	for _, widget := range widgets {
		if widget.Type == WidgetTypeStack {
			hasStack = true
			break
		}
	}
	if !hasStack {
		return widgets
	}
	candidates := make(map[string]bool, len(widgets))
	for _, widget := range widgets {
		if widget.Type != WidgetTypeStack {
			candidates[widget.ID] = true
		}
	}
	taken := map[string]bool{}
	out := make([]Widget, len(widgets))
	copy(out, widgets)
	for i, widget := range out {
		if widget.Type != WidgetTypeStack {
			continue
		}
		var kept []string
		switch list := widget.Config["members"].(type) {
		case []string:
			kept = append(kept, list...)
		case []any:
			for _, item := range list {
				if id, ok := item.(string); ok {
					kept = append(kept, id)
				}
			}
		}
		members := make([]string, 0, len(kept))
		for _, id := range kept {
			if !candidates[id] || taken[id] || len(members) >= widgetMaxStackMembers {
				continue
			}
			taken[id] = true
			members = append(members, id)
		}
		config := make(map[string]any, len(widget.Config))
		for key, value := range widget.Config {
			config[key] = value
		}
		if len(members) > 0 {
			config["members"] = members
		} else {
			delete(config, "members")
		}
		out[i].Config = config
	}
	return out
}

func normalizeWidgets(widgets []Widget) []Widget {
	if len(widgets) == 0 {
		return nil
	}
	out := make([]Widget, 0, len(widgets))
	seen := make(map[string]struct{}, len(widgets))
	for _, widget := range widgets {
		if len(out) >= widgetMaxPerPage {
			break
		}
		normalized, err := normalizeWidget(widget)
		if err != nil {
			continue
		}
		if _, dup := seen[normalized.ID]; dup {
			continue
		}
		seen[normalized.ID] = struct{}{}
		out = append(out, normalized)
	}
	if len(out) == 0 {
		return nil
	}
	return pruneStackMembers(out)
}

/*
GetPageBlocks reads a page's widgets and the order its blocks are drawn in.

One call rather than two, because the order is only meaningful beside the things
it orders: fetching them separately invites a caller to draw an order that names
a widget it did not fetch.
*/
func (fs *FileStore) GetPageBlocks(pageID int) ([]Widget, []string) {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()

	page, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return nil, nil
	}
	widgets := normalizeWidgets(page.Widgets)
	return widgets, resolveBlockOrder(page.BlockOrder, page.Categories, widgets)
}

/*
keepRedactedWidgetAddresses puts back a custom widget's url and credentialId
when the incoming copy leaves the key out.

Without the token, GET /api/pages/{id}/blocks hands those two back redacted
(see redactWidgetAddresses), and the dashboard writes the whole list back after
a rename, resize or hide. Stored as sent, every custom widget on the page lost
its address. A key that is present, even empty, is the caller's choice.
*/
func keepRedactedWidgetAddresses(incoming, stored []Widget) []Widget {
	byID := make(map[string]Widget, len(stored))
	for _, widget := range stored {
		byID[widget.ID] = widget
	}
	out := make([]Widget, len(incoming))
	for i, widget := range incoming {
		out[i] = widget
		old, ok := byID[widget.ID]
		withheld := withheldWidgetKeys[widget.Type]
		if !ok || len(withheld) == 0 || old.Type != widget.Type {
			continue
		}
		var merged map[string]any
		for key := range withheld {
			if _, sent := widget.Config[key]; sent {
				continue
			}
			value, had := old.Config[key]
			if !had {
				continue
			}
			if merged == nil {
				merged = make(map[string]any, len(widget.Config)+2)
				for k, v := range widget.Config {
					merged[k] = v
				}
			}
			merged[key] = value
		}
		if merged != nil {
			out[i].Config = merged
		}
	}
	return out
}

/*
SavePageBlocks writes a page's widgets and block order together.

Read-modify-write inside the lock, touching only these two fields: everything
else in the file belongs to somebody else, and a save that carried a stale copy
of the bookmarks would undo whatever was written between the read and the write.
*/
func (fs *FileStore) SavePageBlocks(pageID int, widgets []Widget, order []string) error {
	return fs.savePageBlocks(pageID, widgets, order, false)
}

// savePageBlocks is SavePageBlocks, with the choice of whether the layout it
// replaces is always kept (a restore) or kept once per burst of edits (the rest).
func (fs *FileStore) savePageBlocks(pageID int, widgets []Widget, order []string, forceHistory bool) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	return fs.savePageBlocksLocked(pageID, widgets, order, forceHistory)
}

// errNoSuchWidget is InsertWidgetAfter's answer for a source that is not on the page.
var errNoSuchWidget = errors.New("no such widget")

/*
InsertWidgetAfter puts a new widget right after another one, in the list and in
the block order, reading both under the same lock it writes them in. A copy
built from a list read earlier and saved whole would undo any widget added or
changed in between.
*/
func (fs *FileStore) InsertWidgetAfter(pageID int, sourceID string, widget Widget) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	page, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}
	widgets := normalizeWidgets(page.Widgets)
	order := resolveBlockOrder(page.BlockOrder, page.Categories, widgets)
	at := -1
	for i := range widgets {
		if widgets[i].ID == sourceID {
			at = i
			break
		}
	}
	if at < 0 {
		return errNoSuchWidget
	}
	next := make([]Widget, 0, len(widgets)+1)
	next = append(next, widgets[:at+1]...)
	next = append(next, widget)
	next = append(next, widgets[at+1:]...)

	nextOrder := make([]string, 0, len(order)+1)
	placed := false
	for _, id := range order {
		nextOrder = append(nextOrder, id)
		if id == sourceID {
			nextOrder = append(nextOrder, widget.ID)
			placed = true
		}
	}
	if !placed {
		nextOrder = append(nextOrder, widget.ID)
	}
	return fs.savePageBlocksLocked(pageID, next, nextOrder, false)
}

// savePageBlocksLocked is savePageBlocks with the store lock already held.
func (fs *FileStore) savePageBlocksLocked(pageID int, widgets []Widget, order []string, forceHistory bool) error {
	fs.ensureDataDir()

	page, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return err
	}
	previousPageWidgets := append([]Widget(nil), page.Widgets...)
	previousPageOrder := append([]string(nil), page.BlockOrder...)

	// nil keeps what is stored, read under this lock: a drag sends only the
	// order, and reading the widgets before taking it wrote back a list that
	// could miss a widget added in between.
	if widgets != nil {
		// A restore writes the server's own snapshot, which withheld nothing: an
		// address it lacks was not set then.
		if !forceHistory {
			widgets = keepRedactedWidgetAddresses(widgets, page.Widgets)
		} else {
			// One that comes back was on every page when the layout was filed; the
			// copies elsewhere may have changed or gone since.
			here := map[string]bool{}
			for _, widget := range page.Widgets {
				here[widget.ID] = true
			}
			if order == nil {
				order = page.BlockOrder
			}
			widgets, order = fs.rejoinWidgetsLocked(pageID, widgets, order, here)
		}
		saved, err := normalizeWidgetsForSave(keepEverywhere(widgets, page.Widgets))
		if err != nil {
			return err
		}
		page.Widgets = saved
	}
	if order == nil {
		order = page.BlockOrder
	}
	// What the page held before, for the layout history.
	previousWidgets := normalizeWidgets(previousPageWidgets)
	previousOrder := resolveBlockOrder(previousPageOrder, page.Categories, previousWidgets)
	// Resolved rather than stored as given, so a caller cannot write an order
	// naming blocks that do not exist -- or leave one out and make it vanish.
	page.BlockOrder = resolveBlockOrder(order, page.Categories, page.Widgets)

	filePath := fmt.Sprintf("%s/bookmarks-%d.json", fs.dataDir, pageID)
	if err := fs.writeStoreJSONFile(filePath, page, pageID); err != nil {
		return err
	}
	fs.invalidateReadCache()
	if now := normalizeWidgets(page.Widgets); !sameLayout(previousWidgets, previousOrder, now, page.BlockOrder) {
		// A widget that disappears always files the layout it was in, burst or
		// not: removing is the edit most worth being able to take back, and the
		// state before a burst may be from before the widget was set up.
		fs.recordLayoutSnapshot(pageID, previousWidgets, previousOrder, forceHistory || widgetDisappeared(previousWidgets, now))
	}
	// Only when the widgets were part of this save: a drag sends the order alone.
	// A failed push does not undo the page that was saved: the copies are put
	// right by the next save of the widget.
	if widgets != nil {
		if err := fs.syncEverywhereLocked(pageID, previousWidgets, normalizeWidgets(page.Widgets)); err != nil {
			logWarn("widgets", "widgets on every page: %v", err)
		}
	}
	return nil
}

// widgetBeatSlack is how early a tile's cached answer counts as expired. A
// tile beats on the cache's own TTL, and the cache was written a moment after
// the timer started, so a beat found it still valid by milliseconds and drew
// the same figures again: up to twice the TTL between real fetches.
const widgetBeatSlack = 3 * time.Second

// widgetDisappeared reports whether the earlier list has a widget the later one lacks.
func widgetDisappeared(before, after []Widget) bool {
	still := make(map[string]struct{}, len(after))
	for _, w := range after {
		still[w.ID] = struct{}{}
	}
	for _, w := range before {
		if _, ok := still[w.ID]; !ok {
			return true
		}
	}
	return false
}
