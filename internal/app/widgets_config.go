package app

import (
	"fmt"
	neturl "net/url"
	"strconv"
	"strings"
	"time"
)

/*
What a widget may be told, and what is dropped on the way in.

normalizeWidget checked the type, the id and the title, and passed Config
through untouched -- so whatever a client sent was written to bookmarks-N.json:
unknown keys, values of any size, nesting of any depth. With one type reading
one field that was a small thing. With eight types carrying filters it is a
storage question, and the file it lands in is the one holding every bookmark
someone owns.

So each type declares its own fields, and a value that does not fit becomes the
default rather than an error. That direction matters: a widget stored by a newer
version, or edited by hand, keeps working with the settings this version
understands instead of refusing to load. Nothing here can fail -- it can only
narrow.

The shapes are deliberately small. A widget setting is a number, a flag, a short
identifier or a short list of them; anything larger belongs in the view the
widget links to.
*/

const (
	// widgetMaxRows bounds every "how many lines" setting. A tile that grows
	// past a dozen rows is a view, and there is already a view.
	widgetMaxRows = 20
	// widgetMinRows keeps a tile from being configured into emptiness.
	widgetMinRows = 1
	// widgetMaxListLen bounds a list of ids -- pages, tags, which figures to
	// show. Longer than this is not a filter, it is a copy of the data.
	widgetMaxListLen = 24
	// widgetMaxIDLen bounds one entry in such a list.
	widgetMaxIDLen = 64
	// widgetMaxMountLen bounds a mount path: /run/media/<user>/<uuid> and longer.
	widgetMaxMountLen = 512
	// widgetMaxDays bounds a "within N days" or "over N days" window. Two years
	// is past every useful reading and short of anything absurd.
	widgetMaxDays = 730
	// widgetMaxColumns is how wide a widget may ever be drawn.
	widgetMaxColumns = 2
	// widgetMaxURLLen bounds a custom widget's address. Long enough for a query
	// string a service actually uses, short of anything being smuggled.
	widgetMaxURLLen = 2000
	// widgetMaxPathLen bounds a dotted path into a response.
	widgetMaxPathLen = 200
	// widgetMaxFeedsPerWidget bounds how many addresses one reading tile
	// fetches. A tile shows a dozen headlines; a reader following more
	// sources than this is asking for a feed reader, and every address here
	// is a request the server makes on every cache miss.
	widgetMaxFeedsPerWidget = 10
	// widgetMaxNoteLen bounds a notes widget's text, in characters.
	widgetMaxNoteLen = 6000
)

/*
widgetField describes one setting a type accepts.

A table rather than a switch per type: the sanitiser reads it, and the config UI
is generated from the same shape on the client, so a field that exists in one
and not the other is a mismatch that shows up immediately rather than a setting
that silently does nothing -- which is exactly what happened to the health
widget's own `show`.
*/
type widgetField struct {
	Key string
	// Kind is bool, int, string, text, regex, url, list or urlList.
	Kind string
	// Min and Max bound an int. Ignored for other kinds.
	Min, Max int
	// Allowed, when set, is the complete set of values a string or list entry
	// may take. Anything else is dropped.
	Allowed []string
	// MaxLen overrides the default cap for a string. A widget setting is
	// usually an identifier and 64 characters is plenty, but a URL is not an
	// identifier -- and silently truncating one produces an address that looks
	// configured and fetches nothing.
	MaxLen int
}

// arrWidgetFields are Sonarr's and Radarr's settings: the same API, so the
// same questions. days is how far the calendar looks ahead.
func arrWidgetFields() []widgetField {
	return []widgetField{
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "show", Kind: "string", Allowed: []string{"both", "upcoming", "queue"}},
		{Key: "days", Kind: "int", Min: 1, Max: 30},
		{Key: "layout", Kind: "string", Allowed: []string{"list", "strip", "hero", "grid"}},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		{Key: "ttl", Kind: "int", Min: 60, Max: 3600},
		// Searching from the tile; absent means off (see widgetActionsOn).
		{Key: "actions", Kind: "bool"},
	}
}

// unraidWidgetFields: the floor is the server's own poll floor (unraid_poll.go);
// asking faster would only redraw the same cached answer.
func unraidWidgetFields(rows bool) []widgetField {
	f := []widgetField{
		{Key: "refreshSeconds", Kind: "int", Min: 30, Max: 3600},
		{Key: "click", Kind: "string", Allowed: []string{"unraid", "none"}},
	}
	if rows {
		f = append(f, widgetField{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows})
	}
	return f
}

// widgetFields is what each type accepts. A type absent from here accepts
// nothing, which is the safe default for a type added without its settings.
var widgetFields = map[WidgetType][]widgetField{
	WidgetTypeDocker: {
		{Key: "refreshSeconds", Kind: "int", Min: 2, Max: 3600},
		// Which figures to show. Absent means all, so a figure added later is
		// included by default rather than hidden from everyone who saved once.
		{Key: "show", Kind: "list", Allowed: []string{
			"running", "stopped", "paused", "total", "images", "unhealthy", "updates", "reclaimable", "incidents"}},
		{Key: "showUnhealthyNames", Kind: "bool"},
		{Key: "showRestarted", Kind: "bool"},
		{Key: "showTopCpu", Kind: "bool"},
	},
	WidgetTypeContainers: {
		{Key: "refreshSeconds", Kind: "int", Min: 5, Max: 3600},
		// Running only, or every container including the stopped ones.
		{Key: "show", Kind: "string", Allowed: []string{"running", "all"}},
		{Key: "sort", Kind: "string", Allowed: []string{"problems", "name", "uptime-long", "uptime-short", "cpu", "memory"}},
		// What stands at the right of a row.
		{Key: "detail", Kind: "string", Allowed: []string{"uptime", "tag", "usage", "none"}},
		// Where a click on a row goes; the other one stays in the row's menu.
		{Key: "click", Kind: "string", Allowed: []string{"view", "webui"}},
		// Rows per column: a tile drawn two wide shows twice as many.
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeClock: {
		// "Label=Region/City" or just "Region/City"; the browser knows which
		// zones exist, so an unknown one is shown as such rather than dropped.
		{Key: "zones", Kind: "list"},
		{Key: "hour12", Kind: "bool"},
		{Key: "showDate", Kind: "bool"},
		// "face" is the large analogue clock (the default), "list" the plain
		// lines of time. The rest only belong to the face: the seconds hand,
		// and the moon and the sun, which a tile drawn wide adds beside it.
		{Key: "look", Kind: "string", Allowed: []string{"face", "list"}},
		{Key: "showSeconds", Kind: "bool"},
		{Key: "showMoon", Kind: "bool"},
		{Key: "showSun", Kind: "bool"},
	},
	WidgetTypeCountdown: {
		// A calendar date (YYYY-MM-DD) and, optionally, a time of day (HH:MM).
		{Key: "date", Kind: "date"},
		{Key: "time", Kind: "clock"},
		{Key: "showTime", Kind: "bool"},
	},
	WidgetTypeTimer: {
		// "timer" is one countdown with preset minutes, "pomodoro" cycles
		// focus and breaks. "look" only changes how it is drawn.
		{Key: "mode", Kind: "string", Allowed: []string{"timer", "pomodoro"}},
		{Key: "look", Kind: "string", Allowed: []string{"ring", "bar", "row"}},
		// Preset minutes for the kitchen timer; the browser keeps whole
		// numbers from 1 to 600 and at most six of them.
		{Key: "presets", Kind: "list"},
		{Key: "focusMinutes", Kind: "int", Min: 1, Max: 180},
		{Key: "shortBreakMinutes", Kind: "int", Min: 1, Max: 60},
		{Key: "longBreakMinutes", Kind: "int", Min: 1, Max: 90},
		// A long break after this many focus rounds.
		{Key: "rounds", Kind: "int", Min: 2, Max: 8},
		{Key: "autoNext", Kind: "bool"},
		{Key: "sound", Kind: "bool"},
		{Key: "notify", Kind: "bool"},
	},
	WidgetTypeStack: {
		// Ids of other widgets on the page, in tab order; pruneStackMembers
		// decides which of them are real.
		{Key: "members", Kind: "list"},
	},
	WidgetTypeMemory: {
		{Key: "refreshSeconds", Kind: "int", Min: 2, Max: 3600},
		{Key: "showSwap", Kind: "bool"},
		{Key: "showCache", Kind: "bool"},
		// Where the figure turns amber and red, in percent used.
		{Key: "warnAt", Kind: "int", Min: 1, Max: 99},
		{Key: "criticalAt", Kind: "int", Min: 2, Max: 100},
	},
	WidgetTypeDisks: {
		{Key: "refreshSeconds", Kind: "int", Min: 5, Max: 3600},
		// Named rather than enumerated: a container sees dozens of overlay
		// mounts, and a tile listing them all is noise.
		{Key: "mounts", Kind: "list", MaxLen: widgetMaxMountLen},
		// "<path>=<name>", so the path must fit with room for the name.
		{Key: "labels", Kind: "list", MaxLen: widgetMaxMountLen + widgetMaxIDLen},
		{Key: "showMeter", Kind: "bool"},
		{Key: "showInodes", Kind: "bool"},
		// Where a disk turns amber and red, in percent used.
		{Key: "warnAt", Kind: "int", Min: 1, Max: 99},
		{Key: "criticalAt", Kind: "int", Min: 2, Max: 100},
	},
	WidgetTypeCPU: {
		// One second is the floor: below that the delta between two /proc reads
		// is measurement noise rather than a reading.
		{Key: "refreshSeconds", Kind: "int", Min: 1, Max: 3600},
		{Key: "showLoad", Kind: "bool"},
		{Key: "showCores", Kind: "bool"},
	},

	WidgetTypeHealth: {
		// Read since the day the health widget shipped, and never settable
		// until now: nothing in the config UI wrote it.
		{Key: "show", Kind: "list", Allowed: []string{"broken", "down", "content", "healthy"}},
		{Key: "pageId", Kind: "int", Min: 0, Max: 1 << 20},
	},
	WidgetTypeUptime: {
		{Key: "pageId", Kind: "int", Min: 0, Max: 1 << 20},
		{Key: "tags", Kind: "list"},
		{Key: "downOnly", Kind: "bool"},
		{Key: "sparkline", Kind: "bool"},
		// Response time over the last day beside each row (needs timed checks).
		{Key: "latency", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeGarden: {
		{Key: "tags", Kind: "list"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeNetTests: {
		// Which checks to show, by id: an id is global to the install, so the
		// list survives a bookmark moving page or changing address. Only
		// ids of existing checks are chosen in the UI; one that has gone
		// since is told so on the tile rather than dropped here.
		{Key: "checks", Kind: "checkIds", Max: netWidgetMaxChecks},
		{Key: "look", Kind: "string", Allowed: []string{"rows", "tiles", "heartbeat"}},
		{Key: "sort", Kind: "string", Allowed: []string{"problems", "name"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// The server only reads history for this, so asking more often than
		// the checks run would redraw the same answer.
		{Key: "ttl", Kind: "int", Min: 30, Max: 3600},
	},
	WidgetTypeCerts: {
		// No bookmark filter: expiry belongs to the host, and ten bookmarks on
		// one domain are one line. The threshold is the whole question.
		{Key: "withinDays", Kind: "int", Min: 1, Max: widgetMaxDays},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// A second group under the hosts: the domains that run out inside the same
		// window. Off for every widget saved before it existed.
		{Key: "showDomains", Kind: "bool"},
	},
	WidgetTypeDomains: {
		// A registration is renewed less often and further ahead than a
		// certificate, so its window is its own and wider by default.
		{Key: "withinDays", Kind: "int", Min: 1, Max: widgetMaxDays},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeTrend: {
		// One line over everything. Filtering it would make the line mean
		// something else than "how is this collection doing".
		{Key: "days", Kind: "int", Min: 7, Max: 90},
	},
	WidgetTypeInbox: {
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		{Key: "showSource", Kind: "bool"},
	},
	WidgetTypeUnsorted: {
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// Which order the tile reads in. Absent means most recent, which is
		// what every widget saved before these existed asked for.
		{Key: "sort", Kind: "string", Allowed: []string{"recent", "random", "tag"}},
		// One tag, kept as a list because the settings panel writes the tags
		// editor's shape; the widget reads the first entry.
		{Key: "tag", Kind: "list"},
	},
	WidgetTypeSources: {
		{Key: "errorsOnly", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	/*
	 * The custom widget's config is shaped rather than flat: fields[] is a list
	 * of objects, which the table below cannot describe.
	 *
	 * So it declares the scalars here and sanitiseCustomWidgetConfig handles
	 * the list -- rather than growing the table a nested-object kind that only
	 * one type would ever use.
	 */
	WidgetTypeArchive: {
		{Key: "pageId", Kind: "int", Min: 0, Max: 1 << 20},
		// brokenOnly changes the question rather than the filter: off, the
		// coverage is of the whole collection; on, it is of the links that are
		// already broken -- "of what died, how much did I keep".
		{Key: "brokenOnly", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeNotes: {
		// The text itself. A note is the one setting that is prose, so it has
		// its own cap: long enough for a page of tasks, short of a document.
		{Key: "text", Kind: "string", MaxLen: widgetMaxNoteLen},
	},
	WidgetTypeTrash: {
		// warnDays is when an entry starts reading as urgent. Bounded well
		// under the retention window, since a warning that covers the whole
		// window warns about everything and therefore about nothing.
		{Key: "warnDays", Kind: "int", Min: 1, Max: 30},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeUnchecked: {
		{Key: "pageId", Kind: "int", Min: 0, Max: 1 << 20},
		{Key: "staleDays", Kind: "int", Min: 1, Max: widgetMaxDays},
		// A bookmark with checking switched off is a deliberate choice, not a
		// gap, so whether it counts is the reader's to decide.
		{Key: "includeDisabled", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeDuplicates: {
		// minCount is how many copies make a finding. Two is the default and
		// the floor -- one copy is not a duplicate of anything.
		{Key: "minCount", Kind: "int", Min: 2, Max: widgetMaxRows},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeBackups: {
		{Key: "showList", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeWeather: {
		// No location field: the widget reads the same WeatherSource,
		// WeatherLocation and WeatherUnit the header's weather line already
		// uses, rather than asking where the reader lives a second time.
		{Key: "forecastRange", Kind: "string", Allowed: []string{"3day", "5day", "24h"}},
	},
	WidgetTypeCalendar: {
		// No feed address here either: CalendarIcsUrl is one setting for the
		// whole install, the same way the weather widget reads its location
		// from Settings rather than from its own config.
		{Key: "daysAhead", Kind: "int", Min: 1, Max: 90},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
	WidgetTypeRSS: {
		/*
		 * The feeds this tile reads, per widget rather than per install.
		 *
		 * The other outward-looking tiles read one setting the whole install
		 * shares -- one location, one calendar. Reading is not like that: two
		 * tiles side by side following different subjects is the ordinary
		 * arrangement, so the addresses belong to the widget.
		 */
		{Key: "feedUrls", Kind: "urlList", Max: widgetMaxFeedsPerWidget},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// A pattern cut out of every title, and what goes in its place. The
		// pattern is checked on save (kind regex) so a stored one always
		// compiles; see title_rewrite.go.
		{Key: "titleFind", Kind: "regex", MaxLen: titleRewriteMaxLen},
		{Key: "titleReplace", Kind: "text", MaxLen: titleRewriteMaxLen},
	},
	WidgetTypeFeedNews: {
		// How the news is drawn: a row per site, the newest headlines with
		// their pictures, or a chip per site. Absent means a row per site.
		{Key: "layout", Kind: "string", Allowed: []string{"list", "headlines", "chips"}},
	},
	WidgetTypeCustom: {
		{Key: "url", Kind: "url"},
		{Key: "method", Kind: "string", Allowed: []string{"GET", "POST"}},
		/*
		 * presetId records which service this widget was started from.
		 *
		 * Nothing reads it to decide behaviour -- the address and the figures
		 * are what the widget acts on, and they stay editable afterwards. It
		 * is stored so the panel can say what it was started from when it is
		 * opened again, and so the address keeps that service's path when the
		 * sample host is replaced. Without it both are forgotten the moment
		 * the panel closes.
		 */
		{Key: "presetId", Kind: "string"},
		{Key: "credentialId", Kind: "string"},
		{Key: "ttl", Kind: "int", Min: customWidgetMinTTL, Max: customWidgetMaxTTL},
		{Key: "itemsPath", Kind: "string", MaxLen: widgetMaxPathLen},
	},
	WidgetTypeSonarr:       arrWidgetFields(),
	WidgetTypeRadarr:       arrWidgetFields(),
	WidgetTypeQBittorrent:  downloadWidgetFields(),
	WidgetTypeSABnzbd:      downloadWidgetFields(),
	WidgetTypeBeszel:       beszelFieldsFor(WidgetTypeBeszel),
	WidgetTypeBeszelSystem: beszelFieldsFor(WidgetTypeBeszelSystem),
	WidgetTypeGlances: {
		// The host's id; empty is the first. Meters or the processor graph.
		{Key: "host", Kind: "string"},
		{Key: "style", Kind: "string", Allowed: []string{"meters", "graph"}},
		{Key: "refreshSeconds", Kind: "int", Min: 15, Max: 3600},
	},
	WidgetTypeBeszelAttention: beszelFieldsFor(WidgetTypeBeszelAttention),
	WidgetTypeBeszelStorage:   beszelFieldsFor(WidgetTypeBeszelStorage),
	WidgetTypeAdguard:         dnsFields(false),
	WidgetTypePihole:          dnsFields(true),
	WidgetTypeJellystat:       jellystatFields(),
	WidgetTypeBazarr:          bazarrFields(),
	WidgetTypeImmich:          immichPhotoFields(false),
	WidgetTypeImmichSlideshow: immichPhotoFields(true),
	WidgetTypeImmichAlbums:    immichAlbumFields(),
	WidgetTypeImmichPeople:    immichPeopleFields(),
	WidgetTypeImmichStatus:    immichStatusFields(),
	WidgetTypeProwlarr:        prowlarrFields(),
	WidgetTypeHomeAssistant: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		// Entity ids in the reader's order; see homeAssistantEntityList.
		{Key: "entities", Kind: "entityList"},
		{Key: "groupBy", Kind: "string", Allowed: []string{"area", "domain", "none"}},
		{Key: "showLastChanged", Kind: "bool"},
		{Key: "layout", Kind: "string", Allowed: []string{"strip", "list"}},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		{Key: "ttl", Kind: "int", Min: homeAssistantMinTTL, Max: 3600},
		// Switching from the tile; absent means on (see widgetActionsOn).
		{Key: "actions", Kind: "bool"},
	},
	WidgetTypeSeerr: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "status", Kind: "string", Allowed: []string{"all", "pending", "approved", "available"}},
		// A Seerr user id; absent means everyone's requests.
		{Key: "requestedBy", Kind: "string"},
		{Key: "mediaType", Kind: "string", Allowed: []string{"both", "movie", "tv"}},
		{Key: "layout", Kind: "string", Allowed: []string{"list", "strip", "hero", "grid"}},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		{Key: "ttl", Kind: "int", Min: 60, Max: 3600},
		// Approving and declining from the tile; absent means off.
		{Key: "actions", Kind: "bool"},
	},
	WidgetTypeJellyfin: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "userId", Kind: "string"},
		{Key: "libraries", Kind: "list"},
		{Key: "layout", Kind: "string", Allowed: []string{"list", "strip", "hero", "grid"}},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "hideWatched", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// A minute is the floor: the answer is a list of posters, and asking
		// more often only redraws the same list.
		{Key: "ttl", Kind: "int", Min: 60, Max: 3600},
	},
	WidgetTypeEmby: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "userId", Kind: "string"},
		{Key: "libraries", Kind: "list"},
		{Key: "layout", Kind: "string", Allowed: []string{"list", "strip", "hero", "grid"}},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "hideWatched", Kind: "bool"},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// A minute is the floor: the answer is a list of posters, and asking
		// more often only redraws the same list.
		{Key: "ttl", Kind: "int", Min: 60, Max: 3600},
	},
	WidgetTypeJellyfinPlaying: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "hideNames", Kind: "bool"},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// Seconds count here: a bar that moves once a minute says little.
		{Key: "ttl", Kind: "int", Min: 5, Max: 300},
	},
	WidgetTypeEmbyPlaying: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "hideNames", Kind: "bool"},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// Seconds count here: a bar that moves once a minute says little.
		{Key: "ttl", Kind: "int", Min: 5, Max: 300},
	},
	WidgetTypePlex: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "libraries", Kind: "list"},
		{Key: "layout", Kind: "string", Allowed: []string{"list", "strip", "hero", "grid"}},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// A minute is the floor: the answer is a list of posters, and asking
		// more often only redraws the same list.
		{Key: "ttl", Kind: "int", Min: 60, Max: 3600},
	},
	WidgetTypePlexPlaying: {
		{Key: "server", Kind: "url"},
		{Key: "credentialId", Kind: "string"},
		{Key: "hideNames", Kind: "bool"},
		{Key: "click", Kind: "string", Allowed: []string{"open", "detail"}},
		{Key: "target", Kind: "string", Allowed: []string{"inherit", "_blank", "_self"}},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
		// Seconds count here: a bar that moves once a minute says little.
		{Key: "ttl", Kind: "int", Min: 5, Max: 300},
	},
	WidgetTypeUnraid:              unraidWidgetFields(false),
	WidgetTypeUnraidArray:         unraidWidgetFields(false),
	WidgetTypeUnraidParity:        unraidWidgetFields(false),
	WidgetTypeUnraidShares:        unraidWidgetFields(true),
	WidgetTypeUnraidVMs:           unraidWidgetFields(true),
	WidgetTypeUnraidUPS:           unraidWidgetFields(false),
	WidgetTypeUnraidNotifications: unraidWidgetFields(true),
	WidgetTypeNeglected: {
		{Key: "pageId", Kind: "int", Min: 0, Max: 1 << 20},
		{Key: "tags", Kind: "list"},
		// Never-opened and not-opened-in-a-year are two different findings, so
		// whether the first counts is a choice rather than an assumption.
		{Key: "includeNeverOpened", Kind: "bool"},
		{Key: "sinceDays", Kind: "int", Min: 7, Max: widgetMaxDays},
		{Key: "rows", Kind: "int", Min: widgetMinRows, Max: widgetMaxRows},
	},
}

/*
sanitizeWidgetConfig keeps what the type declares and drops the rest.

Never returns an error. A setting that cannot be read becomes absent, which the
renderer already treats as "use the default" -- so a widget written by a newer
version degrades to this version's understanding rather than refusing to load.
*/
func sanitizeWidgetConfig(widgetType WidgetType, config map[string]any) map[string]any {
	clean := map[string]any{}
	if config == nil {
		return clean
	}
	/*
	 * enabled is not in the table because every type has it: the config UI
	 * writes it for the "Shown" toggle, and a type declaring it would be eight
	 * copies of one line.
	 */
	if raw, ok := config["enabled"]; ok {
		if enabled, isBool := raw.(bool); isBool {
			clean["enabled"] = enabled
		}
	}
	/*
	 * columns is shared for the same reason enabled is: every type can be one
	 * or two columns wide, and declaring it eight times would be eight copies
	 * of one line.
	 *
	 * Two is the ceiling. A widget is a summary; one that needs three columns
	 * is a view that has not admitted it yet. What the grid actually has is
	 * decided when it is drawn -- a dashboard showing one column narrows the
	 * widget rather than dropping it.
	 */
	if raw, ok := config["columns"]; ok {
		if columns, valid := widgetConfigInt(raw); valid && columns >= 1 && columns <= widgetMaxColumns {
			clean["columns"] = columns
		}
	}

	/*
	 * When the widget is on the dashboard, for every type: a window of the day
	 * ("07:00" to "09:30", running past midnight when the end is before the
	 * start) and the days of the week. Both times or neither -- one alone has
	 * no meaning -- and all seven days is the same as saying nothing.
	 */
	if from, until := widgetClockTime(config["showFrom"]), widgetClockTime(config["showUntil"]); from != "" && until != "" {
		clean["showFrom"] = from
		clean["showUntil"] = until
	}
	if days := widgetConfigList(config["showDays"], widgetWeekdays); len(days) > 0 && len(days) < len(widgetWeekdays) {
		clean["showDays"] = days
	}

	// The one nested setting, handled before the flat ones below.
	if widgetType == WidgetTypeCustom {
		if fields := sanitizeCustomWidgetFields(config["fields"]); fields != nil {
			clean["fields"] = fields
		}
	}

	for _, field := range widgetFields[widgetType] {
		raw, ok := config[field.Key]
		if !ok {
			continue
		}
		switch field.Kind {
		case "bool":
			if value, isBool := raw.(bool); isBool {
				clean[field.Key] = value
			}
		case "int":
			/*
			 * Brought into range rather than dropped.
			 *
			 * Someone asking for a refresh every 5 seconds means it; they just
			 * did not know the floor is 30. Dropping the key sent them back to
			 * the default with nothing on screen saying why, which reads as a
			 * setting that will not save. A negative number is different --
			 * that is a caller sending the wrong shape, not a reader choosing
			 * badly -- so a negative is refused here and a non-number by
			 * widgetConfigInt, and both fall through to the default. No field
			 * in the table has a negative range, so this costs nothing.
			 */
			if value, ok := widgetConfigInt(raw); ok && value >= 0 {
				clean[field.Key] = clampInt(value, field.Min, field.Max)
			}
		case "string":
			if value, isString := raw.(string); isString {
				limit := field.MaxLen
				if limit <= 0 {
					limit = widgetMaxIDLen
				}
				if value = trimToLength(strings.TrimSpace(value), limit); value != "" &&
					widgetValueAllowed(value, field.Allowed) {
					clean[field.Key] = value
				}
			}
		case "regex":
			// Compiled here so a pattern that cannot run is refused rather than
			// stored: it would read as configured and change nothing.
			if value, isString := raw.(string); isString {
				value = strings.TrimSpace(value)
				if _, err := compileTitleRewrite(value, ""); err == nil && value != "" {
					clean[field.Key] = value
				}
			}
		case "text":
			// Free text with only a cap. Empty is the default for a replacement
			// -- cut the match -- so an empty value is simply not stored.
			if value, isString := raw.(string); isString {
				limit := field.MaxLen
				if limit <= 0 {
					limit = widgetMaxIDLen
				}
				if value = trimToLength(value, limit); value != "" {
					clean[field.Key] = value
				}
			}
		case "url":
			// Checked rather than trimmed: an address that is not http(s) would
			// be refused at fetch time anyway, and a stored one reads as
			// configured while never working.
			if value, isString := raw.(string); isString {
				if address := sanitizeWidgetURL(value); address != "" {
					clean[field.Key] = address
				}
			}
		case "list":
			if list := widgetConfigListOf(raw, field.Allowed, field.MaxLen); len(list) > 0 {
				clean[field.Key] = list
			}
		case "entityList":
			if list := homeAssistantEntityList(raw); len(list) > 0 {
				clean[field.Key] = list
			}
		case "date":
			if text, isString := raw.(string); isString {
				if parsed, err := time.Parse("2006-01-02", strings.TrimSpace(text)); err == nil {
					clean[field.Key] = parsed.Format("2006-01-02")
				}
			}
		case "clock":
			if at := widgetClockTime(raw); at != "" {
				clean[field.Key] = at
			}
		case "checkIds":
			if list := widgetConfigCheckIDs(raw, field.Max); len(list) > 0 {
				clean[field.Key] = list
			}
		case "urlList":
			// Its own kind rather than a list of strings: a list entry is
			// capped at widgetMaxIDLen, which is an identifier's length and
			// half of a real feed address -- silently trimming one produces a
			// URL that looks configured and fetches nothing.
			if list := widgetConfigURLList(raw, field.Max); len(list) > 0 {
				clean[field.Key] = list
			}
		}
	}
	return clean
}

/*
widgetConfigInt reads a number from JSON.

Numbers arrive as float64 through encoding/json and as int from Go callers and
tests, so both are read. A float carrying a fraction is refused rather than
truncated: "3.7 rows" is a caller sending the wrong thing, and silently making
it 3 hides that.
*/
func widgetConfigInt(raw any) (int, bool) {
	switch value := raw.(type) {
	case int:
		return value, true
	case int64:
		return int(value), true
	case float64:
		if value != float64(int(value)) {
			return 0, false
		}
		return int(value), true
	}
	return 0, false
}

// widgetConfigList reads a bounded list of short strings, dropping blanks,
// duplicates and anything outside the allowed set.
func widgetConfigList(raw any, allowed []string) []string {
	return widgetConfigListOf(raw, allowed, 0)
}

// widgetConfigListOf is widgetConfigList with its own length for an entry; 0 is
// an identifier's.
func widgetConfigListOf(raw any, allowed []string, maxLen int) []string {
	if maxLen <= 0 {
		maxLen = widgetMaxIDLen
	}
	/*
	 * Both shapes, for the reason widgetConfigURLList gives: off the wire a
	 * JSON array is []any, and read back from a widget this function has
	 * already sanitised it is []string.
	 *
	 * Knowing only the first was not a hypothetical. A drag that reorders a
	 * page sends the order and no widgets, so handlers_widgets.go writes back
	 * the widgets it just read -- and every list on that page went through here
	 * as []string, was refused, and was dropped. Reordering the grid erased the
	 * disks a Disks widget watched, the figures Containers and Health showed,
	 * and the tags Uptime and Neglected filtered by. RSS was spared only
	 * because its addresses are a urlList, whose reader had already learned
	 * this.
	 */
	var items []any
	switch value := raw.(type) {
	case []any:
		items = value
	case []string:
		items = make([]any, 0, len(value))
		for _, entry := range value {
			items = append(items, entry)
		}
	default:
		return nil
	}
	seen := map[string]struct{}{}
	list := make([]string, 0, len(items))
	for _, item := range items {
		if len(list) >= widgetMaxListLen {
			break
		}
		text, isString := item.(string)
		if !isString {
			continue
		}
		text = trimToLength(strings.TrimSpace(text), maxLen)
		if text == "" || !widgetValueAllowed(text, allowed) {
			continue
		}
		if _, duplicate := seen[text]; duplicate {
			continue
		}
		seen[text] = struct{}{}
		list = append(list, text)
	}
	return list
}

// widgetConfigCheckIDs reads a bounded list of network check ids: twelve hex
// characters each, as newNetCheckID makes them. Anything else is dropped, so a
// stored widget never carries a string that names no check by construction.
func widgetConfigCheckIDs(raw any, maxCount int) []string {
	// Both shapes, for the reason widgetConfigList gives.
	var items []any
	switch value := raw.(type) {
	case []any:
		items = value
	case []string:
		items = make([]any, 0, len(value))
		for _, entry := range value {
			items = append(items, entry)
		}
	default:
		return nil
	}
	if maxCount <= 0 {
		maxCount = netWidgetMaxChecks
	}
	seen := map[string]struct{}{}
	list := make([]string, 0, len(items))
	for _, item := range items {
		if len(list) >= maxCount {
			break
		}
		text, isString := item.(string)
		if !isString {
			continue
		}
		text = strings.ToLower(strings.TrimSpace(text))
		if !validNetCheckID(text) {
			continue
		}
		if _, duplicate := seen[text]; duplicate {
			continue
		}
		seen[text] = struct{}{}
		list = append(list, text)
	}
	return list
}

/*
widgetConfigURLList reads a bounded list of addresses.

Each entry goes through the same check a custom widget's address does, so an
entry that could never be fetched is dropped here rather than stored as a
setting that reads as configured and never works. Duplicates go too: the same
feed listed twice is one feed and two requests.
*/
func widgetConfigURLList(raw any, maxCount int) []string {
	/*
	 * Both shapes, because this is read twice.
	 *
	 * On the way in the value has just come off the wire, where a JSON array
	 * is []any. On the way out it is read back from a widget the store has
	 * already sanitised, and that copy is []string -- so a reader that only
	 * knew the first shape found no feeds on a widget that plainly had some.
	 */
	var items []any
	switch value := raw.(type) {
	case []any:
		items = value
	case []string:
		items = make([]any, 0, len(value))
		for _, entry := range value {
			items = append(items, entry)
		}
	default:
		return nil
	}
	if maxCount <= 0 {
		maxCount = widgetMaxListLen
	}
	seen := map[string]struct{}{}
	list := make([]string, 0, len(items))
	for _, item := range items {
		if len(list) >= maxCount {
			break
		}
		text, isString := item.(string)
		if !isString {
			continue
		}
		address := sanitizeWidgetURL(text)
		if address == "" {
			continue
		}
		if _, duplicate := seen[address]; duplicate {
			continue
		}
		seen[address] = struct{}{}
		list = append(list, address)
	}
	return list
}

// widgetValueAllowed reports whether a value is in the allowed set. An empty
// set means the field takes free-form short strings -- a tag, a page id.
func widgetValueAllowed(value string, allowed []string) bool {
	if len(allowed) == 0 {
		return true
	}
	for _, candidate := range allowed {
		if value == candidate {
			return true
		}
	}
	return false
}

// widgetTypeNames lists the register in a stable order, for anything that has
// to present the types rather than dispatch on them.
func widgetTypeNames() []string {
	ordered := []WidgetType{
		WidgetTypeHealth, WidgetTypeUptime, WidgetTypeGarden, WidgetTypeCerts, WidgetTypeDomains, WidgetTypeTrend,
		WidgetTypeInbox, WidgetTypeUnsorted, WidgetTypeSources, WidgetTypeNeglected,
		WidgetTypeArchive, WidgetTypeUnchecked, WidgetTypeDuplicates,
		WidgetTypeTrash, WidgetTypeBackups,
		WidgetTypeCPU, WidgetTypeMemory, WidgetTypeDisks, WidgetTypeDocker, WidgetTypeContainers,
		WidgetTypeWeather, WidgetTypeCalendar, WidgetTypeRSS, WidgetTypeFeedNews, WidgetTypeNotes, WidgetTypeStack, WidgetTypeClock, WidgetTypeCountdown, WidgetTypeTimer,
		WidgetTypeUnraid, WidgetTypeUnraidArray, WidgetTypeUnraidParity, WidgetTypeUnraidShares,
		WidgetTypeUnraidVMs, WidgetTypeUnraidUPS, WidgetTypeUnraidNotifications,
		WidgetTypeJellyfin, WidgetTypeJellyfinPlaying, WidgetTypeEmby, WidgetTypeEmbyPlaying, WidgetTypePlex, WidgetTypePlexPlaying, WidgetTypeSonarr, WidgetTypeRadarr, WidgetTypeSeerr,
		WidgetTypeQBittorrent, WidgetTypeSABnzbd, WidgetTypeHomeAssistant,
		WidgetTypeBeszel, WidgetTypeBeszelSystem, WidgetTypeBeszelAttention, WidgetTypeBeszelStorage,
		WidgetTypeAdguard, WidgetTypePihole, WidgetTypeJellystat, WidgetTypeBazarr, WidgetTypeProwlarr,
		WidgetTypeImmich, WidgetTypeImmichSlideshow, WidgetTypeImmichAlbums, WidgetTypeImmichPeople, WidgetTypeImmichStatus,
		WidgetTypeGlances, WidgetTypeNetTests,
		// Custom stays last: it is the escape hatch for a service with no
		// widget of its own, and a list that offers it first invites someone
		// to build by hand what is two entries above it.
		WidgetTypeCustom,
	}
	names := make([]string, 0, len(ordered))
	for _, widgetType := range ordered {
		if _, ok := knownWidgetTypes[widgetType]; ok {
			names = append(names, string(widgetType))
		}
	}
	if len(names) != len(knownWidgetTypes) {
		// A type in the register that this list forgot would be addable through
		// the API and absent from the UI, which is the kind of gap that is only
		// noticed much later.
		panic(fmt.Sprintf("widgetTypeNames lists %d of %d registered types",
			len(names), len(knownWidgetTypes)))
	}
	return names
}

/*
sanitizeWidgetURL keeps an address only if it could ever be fetched.

http and https only, and a host that is actually there. Where the request may
*go* is not decided here -- validateHTTPURL does that at fetch time, against the
same "allow local bookmarks" setting every other outbound request obeys, so this
feature does not get a second opinion about the LAN.
*/
func sanitizeWidgetURL(raw string) string {
	address := trimToLength(strings.TrimSpace(raw), widgetMaxURLLen)
	if address == "" {
		return ""
	}
	parsed, err := neturl.Parse(address)
	if err != nil || parsed.Host == "" {
		return ""
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return ""
	}
	return address
}

/*
sanitizeCustomWidgetFields narrows the one setting that is a list of objects.

Handled beside the table rather than in it: fields[] is the only nested shape
any widget has, and teaching the table about nested objects would be a general
mechanism built for a single caller.
*/
func sanitizeCustomWidgetFields(raw any) []any {
	items, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := make([]any, 0, len(items))
	for _, item := range items {
		if len(out) >= customWidgetMaxFields {
			break
		}
		entry, isObject := item.(map[string]any)
		if !isObject {
			continue
		}
		path := trimToLength(strings.TrimSpace(stringOr(entry["path"])), widgetMaxPathLen)
		if path == "" {
			// A field with no path names nothing, and an empty row on a tile
			// reads as a value that failed rather than one never asked for.
			continue
		}
		format := strings.TrimSpace(stringOr(entry["format"]))
		if !customWidgetFormats[format] {
			format = "text"
		}
		clean := map[string]any{"path": path, "format": format}
		if label := trimToLength(strings.TrimSpace(stringOr(entry["label"])), 60); label != "" {
			clean["label"] = label
		}
		/*
		 * How the figure is drawn, kept on the same terms as the format.
		 *
		 * This builds a fresh object rather than narrowing the one that came
		 * in, so anything not named here is dropped -- which is the point of
		 * the function and the reason a new setting has to be added in two
		 * places: here, where it is stored, and in the spec, where it is read.
		 *
		 * A meter over anything but a percentage is refused for the same
		 * reason it is refused when read: the bar would be a share of a whole
		 * nobody stated.
		 */
		shape := strings.TrimSpace(stringOr(entry["shape"]))
		if customWidgetShapes[shape] && shape != "normal" && (shape != "meter" || isPercentFormat(format)) {
			clean["shape"] = shape
			if tone := strings.TrimSpace(stringOr(entry["tone"])); customWidgetTones[tone] {
				clean["tone"] = tone
			}
		}
		// How many decimal places, when the reader chose. Kept as a number, and
		// left out entirely when nothing was chosen -- a stored 0 means "round
		// to whole", which is a different answer from "however this format
		// writes it", and writing 0 for both would collapse the two.
		if places := decimalsFrom(entry["decimals"]); places != nil {
			clean["decimals"] = *places
		}
		// Which unit a Data figure already counts in. Only meaningful for that
		// format, and left out where it is not, so a config says nothing it
		// does not mean.
		if format == "data" {
			clean["dataUnit"] = dataUnitFrom(entry["dataUnit"])
		}
		out = append(out, clean)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// widgetWeekdays are the days a widget may be limited to, as the browser reads
// them (Monday first, the way the settings list them).
var widgetWeekdays = []string{"mon", "tue", "wed", "thu", "fri", "sat", "sun"}

// widgetClockTime reads "HH:MM" and returns it zero-padded, or "" for anything
// else: no seconds, no 24:00, no free text.
func widgetClockTime(raw any) string {
	text, ok := raw.(string)
	if !ok {
		return ""
	}
	text = strings.TrimSpace(text)
	if len(text) != 5 || text[2] != ':' {
		return ""
	}
	hour, errH := strconv.Atoi(text[:2])
	minute, errM := strconv.Atoi(text[3:])
	if errH != nil || errM != nil || hour < 0 || hour > 23 || minute < 0 || minute > 59 {
		return ""
	}
	return text
}

// widgetConfigString reads one stored setting as text; anything else is empty.
func widgetConfigString(raw any) string {
	value, _ := raw.(string)
	return value
}
