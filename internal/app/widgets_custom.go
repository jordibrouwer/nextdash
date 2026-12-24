package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	neturl "net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

/*
The custom widget: one escape hatch instead of a provider per service.

Every dashboard that grew a widget per service ended up maintaining one thing
per upstream release it does not control. Glance ships six service widgets and a
custom-api; Homepage ships about a hundred and sixty and felt Pi-hole v6 rewrite
its API. So this is the one that answers "my service is not in the list", and it
is deliberately the only one that talks to anything outside.

What it does is small on purpose: fetch a JSON document, pull named values out
of it by path, and show them formatted. No expression language, no arithmetic,
no templating. The moment a config can compute, the config is a second product
with its own bugs and no debugger -- and a widget only ever needs a number out
of a response, which is far less than an importer needs.

Fetching happens here rather than in the browser, for three reasons at once: the
page cannot reach a LAN service across origins, a key sent from the browser is a
key handed to every script on the page, and the address is stored rather than
sent -- so the request names a widget, and the server visits only what that
widget was already configured to visit.
*/

const (
	// customWidgetTimeout bounds one fetch. A tile is a glance; a service that
	// needs longer than this to answer a statistics endpoint is a service the
	// dashboard should say nothing about yet.
	customWidgetTimeout = 8 * time.Second
	// customWidgetMaxBody caps the document read. Statistics endpoints answer
	// in kilobytes; a megabyte is far past every real one and short of anything
	// that would hurt to hold.
	customWidgetMaxBody = 1 << 20
	// customWidgetMinTTL is the floor on how often one widget may ask. Without
	// it a dashboard left open on a wall becomes a load generator.
	customWidgetMinTTL = 30
	customWidgetMaxTTL = 24 * 60 * 60
	// customWidgetDefaultTTL is five minutes, matching what the atlas suggests:
	// long enough that a wall display costs nothing, short enough that a figure
	// is not stale by the time anyone reads it.
	customWidgetDefaultTTL = 300
	// customWidgetMaxFields bounds a tile. More than this is a report.
	customWidgetMaxFields = 8
	// customWidgetMaxItems bounds the list variant.
	customWidgetMaxItems = 20
)

// customWidgetFormats are the only ways a value may be presented. Named rather
// than free-form: a format is a choice from a list, and a list can be a dropdown.
var customWidgetFormats = map[string]bool{
	"count": true, "bytes": true, "percent": true, "share": true, "percentAuto": true,
	"duration": true, "ms": true, "relativeDate": true, "text": true,
	"rate": true, "data": true, "temperature": true, "power": true,
}

/*
customWidgetDataUnits are the units a service may already have counted in.

The Size format assumes bytes, which is right for most services and silently
wrong for the ones that do the arithmetic themselves: SABnzbd reports mbleft as
"0.00" meaning megabytes and diskspace1 as "3342.67" meaning gigabytes, and read
as bytes those become "0 B" and "3.3 KB" -- figures that are wrong by three and
six orders of magnitude while looking perfectly reasonable.

So Data asks which unit the number is already in, and scales from there.
*/
var customWidgetDataUnits = map[string]float64{
	"b":  1,
	"kb": 1024,
	"mb": 1024 * 1024,
	"gb": 1024 * 1024 * 1024,
	"tb": 1024 * 1024 * 1024 * 1024,
}

/*
customWidgetShapes are the ways a figure may be drawn, as opposed to written.

A tile of figures all the same size is a list of numbers the reader has to
weigh themselves; the shape is what says which one they came for. Four, because
the useful distinctions are "the one that matters", "the rest", "context for
the rest", and "a proportion", and a fifth would be a preference rather than a
difference.

meter is not offered for every format. It draws a share of a whole, and only a
percentage carries its own whole -- 1 049 808 blocked is not a proportion of
anything this widget is allowed to work out, since working it out is the
expression language this deliberately does not have.
*/
var customWidgetShapes = map[string]bool{
	"large": true, "normal": true, "small": true, "meter": true,
}

/*
customWidgetTones say which way a meter reads.

The same bar means opposite things on two tiles: ninety per cent of a disk is
bad news and ninety per cent of queries answered from cache is good. Nothing in
the number says which, so the widget is told rather than left to guess.

The colours themselves are never chosen here -- the browser paints them from
the theme's own tokens, which every one of the themes defines. A widget that
picked a green would be a widget that looks wrong on the themes whose palette
has no room for it.
*/
var customWidgetTones = map[string]bool{
	"good": true, "bad": true, "neutral": true,
}

// CustomWidgetValue is one figure as the tile should show it.
type CustomWidgetValue struct {
	Label string `json:"label"`
	Value string `json:"value"`
	// Raw is what was found before formatting, so a caller that wants to do
	// something else with it does not have to parse the formatted string back.
	Raw any `json:"raw,omitempty"`
	// Missing says the path found nothing. Different from a value of zero,
	// which is a fact.
	Missing bool `json:"missing,omitempty"`
	// Shape and Tone are how to draw it. Empty means the tile decides, which is
	// what every widget saved before these existed says.
	Shape string `json:"shape,omitempty"`
	Tone  string `json:"tone,omitempty"`
	// Share is the meter's fill, 0..1, and is set only for a meter. Computed
	// here because the browser would otherwise have to parse "42%" back out of
	// the string this already formatted.
	Share float64 `json:"share,omitempty"`
}

// CustomWidgetResult is what the tile draws.
type CustomWidgetResult struct {
	Values []CustomWidgetValue `json:"values,omitempty"`
	Items  []string            `json:"items,omitempty"`
	// FetchedAt says how old this is, because a cached figure that looks live
	// is worse than a stale one that says so.
	FetchedAt int64  `json:"fetchedAt"`
	Error     string `json:"error,omitempty"`
}

/*
customWidgetCache holds one answer per widget for its own TTL.

Per widget rather than per URL: two widgets on the same endpoint may ask at
different rates, and the one that asked for thirty seconds should not be served
an hour-old answer because its neighbour asked for an hour.
*/
var customWidgetCache = struct {
	sync.Mutex
	at map[string]customWidgetEntry
}{at: map[string]customWidgetEntry{}}

type customWidgetEntry struct {
	result  CustomWidgetResult
	expires time.Time
	// fingerprint is the settings the answer was made with; an answer under
	// other settings is not this widget's.
	fingerprint string
}

// customWidgetFingerprint names everything the drawn figures depend on.
func customWidgetFingerprint(spec customWidgetSpec, temperature string) string {
	raw, err := json.Marshal(spec)
	if err != nil {
		return temperature
	}
	return string(raw) + temperature
}

func customWidgetCached(id, fingerprint string, now time.Time) (CustomWidgetResult, bool) {
	customWidgetCache.Lock()
	defer customWidgetCache.Unlock()
	entry, ok := customWidgetCache.at[id]
	if !ok || entry.fingerprint != fingerprint || now.Add(widgetBeatSlack).After(entry.expires) {
		return CustomWidgetResult{}, false
	}
	return entry.result, true
}

// customWidgetLast is whatever a widget last answered with, expired or not.
func customWidgetLast(id, fingerprint string) (CustomWidgetResult, bool) {
	customWidgetCache.Lock()
	defer customWidgetCache.Unlock()
	entry, ok := customWidgetCache.at[id]
	if !ok || entry.fingerprint != fingerprint {
		return CustomWidgetResult{}, false
	}
	return entry.result, true
}

func customWidgetStore(id, fingerprint string, result CustomWidgetResult, ttl time.Duration, now time.Time) {
	customWidgetCache.Lock()
	defer customWidgetCache.Unlock()
	// A cache with no bound is a leak with a schedule. Widgets are few, so the
	// ceiling is generous and the sweep is only what has expired.
	if len(customWidgetCache.at) > 200 {
		for key, entry := range customWidgetCache.at {
			if now.After(entry.expires) {
				delete(customWidgetCache.at, key)
			}
		}
	}
	customWidgetCache.at[id] = customWidgetEntry{result: result, expires: now.Add(ttl), fingerprint: fingerprint}
}

// customWidgetForget drops one widget's cached answer, so a settings change is
// visible on the next draw rather than after its TTL.
func customWidgetForget(id string) {
	customWidgetCache.Lock()
	defer customWidgetCache.Unlock()
	delete(customWidgetCache.at, id)
}

/*
customFieldSpec is one figure a widget asks for.

path is dotted, with [n] for arrays: "server.disk[0].used". Not JSONPath and not
a query language -- a path either names something or it does not.
*/
type customFieldSpec struct {
	Path   string
	Label  string
	Format string
	// Shape is how the figure is drawn; Tone which way a meter reads. Both are
	// presentation, and both are optional: a field that says neither is drawn
	// the way every figure was drawn before there were shapes.
	Shape string
	Tone  string
	/*
	 * Decimals is how many places to round a figure to, and it is a pointer so
	 * that "not set" survives being read back.
	 *
	 * Zero decimals is a real choice -- a queue of 3.7 items is better read as
	 * 4 than as 3.7 -- and it is also what an int field holds when nobody chose
	 * anything, so the two would be indistinguishable. Every widget saved
	 * before this exists says nothing here and keeps the rounding its format
	 * always did.
	 */
	Decimals *int
	// DataUnit is which unit a Data figure is already counted in. Empty means
	// bytes, which is what every other size in this file assumes.
	DataUnit string
}

/*
decimalsFrom reads a chosen number of decimal places, or nothing.

Bounded at six, which is past anything a tile has room for and well past what a
service reports honestly -- the point is that a stored config cannot ask the
formatter for four hundred digits. Anything that is not a number in range is
read as "not set", so a hand-edited file with nonsense in it falls back to what
the format always did rather than failing the whole widget.
*/
func decimalsFrom(raw any) *int {
	number, ok := toFloat(raw)
	if !ok {
		return nil
	}
	places := int(math.Round(number))
	if places < 0 || places > 6 {
		return nil
	}
	return &places
}

/*
dataUnitFrom reads which unit a Data figure counts in, defaulting to bytes.

Anything unrecognised reads as bytes rather than failing the widget: a
hand-edited config with nonsense in it should draw the figure the way it was
drawn before Data existed, not take the tile down.
*/
func dataUnitFrom(raw any) string {
	unit := strings.ToLower(strings.TrimSpace(stringOr(raw)))
	if _, ok := customWidgetDataUnits[unit]; ok {
		return unit
	}
	return "b"
}

/*
draftCredentialFrom reads a sign-in that was typed but not saved.

Sanitised through exactly the same rule a stored one goes through, so a header
this route accepts is one saveHealthCredential would have accepted -- there is
no second, laxer way in. Nil when nothing usable was sent, which is every
request from a panel whose key is already filed.
*/
func draftCredentialFrom(raw any) *HealthCredential {
	entry, ok := raw.(map[string]any)
	if !ok {
		return nil
	}
	credential := HealthCredential{
		BasicUser:     stringOr(entry["basicUser"]),
		BasicPassword: stringOr(entry["basicPassword"]),
	}
	if headers, ok := entry["headers"].(map[string]any); ok && len(headers) > 0 {
		credential.Headers = map[string]string{}
		for name, value := range headers {
			credential.Headers[name] = stringOr(value)
		}
	}
	if query, ok := entry["query"].(map[string]any); ok && len(query) > 0 {
		credential.Query = map[string]string{}
		for name, value := range query {
			credential.Query[name] = stringOr(value)
		}
	}
	if session, ok := entry["session"].(map[string]any); ok {
		credential.Session = &CredentialSession{
			LoginPath:   stringOr(session["loginPath"]),
			UserField:   stringOr(session["userField"]),
			PassField:   stringOr(session["passField"]),
			User:        stringOr(session["user"]),
			Password:    stringOr(session["password"]),
			Referer:     session["referer"] == true,
			Format:      stringOr(session["format"]),
			TokenPath:   stringOr(session["tokenPath"]),
			TokenHeader: stringOr(session["tokenHeader"]),
			TokenPrefix: stringOr(session["tokenPrefix"]),
		}
		if extra, ok := session["extra"].(map[string]any); ok {
			credential.Session.Extra = extra
		}
	}
	clean := sanitizeHealthCredential(credential)
	if len(clean.Headers) == 0 && len(clean.Query) == 0 && clean.BasicPassword == "" &&
		clean.Session == nil {
		return nil
	}
	return &clean
}

/*
temperatureSuffix is the unit the reader already chose, once, for the weather.

Asking a second time would be asking the same question twice and inviting two
answers -- a dashboard reading 18 °C beside a tile reading 64 °F is worse than
either. It is a suffix rather than a conversion because a sensor reports in the
unit its own system was set to: Home Assistant converts before it answers, so
converting again here would be a second pass over a number that was already
right.
*/
func (h *Handlers) temperatureSuffix() string {
	if strings.EqualFold(h.store.GetSettings().WeatherUnit, "fahrenheit") {
		return " °F"
	}
	return " °C"
}

// customWidgetSpec is the stored config, read into something typed.
type customWidgetSpec struct {
	URL          string
	Method       string
	CredentialID string
	TTL          int
	Fields       []customFieldSpec
	ItemsPath    string
}

var errCustomWidgetNotConfigured = errors.New("this widget has no address yet")

/*
customWidgetSpecFrom reads a widget's config into a spec.

Everything is bounded here as well as at save time: a config can also arrive by
someone editing bookmarks-N.json, and a tile that trusted the file would be a
way to make the server fetch anything on any schedule.
*/
func customWidgetSpecFrom(config map[string]any) (customWidgetSpec, error) {
	spec := customWidgetSpec{Method: http.MethodGet, TTL: customWidgetDefaultTTL}

	rawURL, _ := config["url"].(string)
	spec.URL = strings.TrimSpace(rawURL)
	if spec.URL == "" {
		return customWidgetSpec{}, errCustomWidgetNotConfigured
	}
	parsed, err := neturl.Parse(spec.URL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return customWidgetSpec{}, errors.New("the address must be http or https")
	}

	if method, ok := config["method"].(string); ok {
		// GET and POST only. Anything else is asking a dashboard tile to change
		// something, which is not what a tile is for.
		if strings.EqualFold(strings.TrimSpace(method), http.MethodPost) {
			spec.Method = http.MethodPost
		}
	}
	if id, ok := config["credentialId"].(string); ok {
		spec.CredentialID = normalizeCredentialID(id)
	}
	if ttl, ok := widgetConfigInt(config["ttl"]); ok {
		spec.TTL = clampInt(ttl, customWidgetMinTTL, customWidgetMaxTTL)
	}
	if items, ok := config["itemsPath"].(string); ok {
		spec.ItemsPath = trimToLength(strings.TrimSpace(items), 200)
	}

	rawFields, _ := config["fields"].([]any)
	for _, raw := range rawFields {
		if len(spec.Fields) >= customWidgetMaxFields {
			break
		}
		entry, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		path := trimToLength(strings.TrimSpace(stringOr(entry["path"])), 200)
		if path == "" {
			continue
		}
		format := strings.TrimSpace(stringOr(entry["format"]))
		if !customWidgetFormats[format] {
			format = "text"
		}
		shape := strings.TrimSpace(stringOr(entry["shape"]))
		if !customWidgetShapes[shape] {
			shape = ""
		}
		// A meter over anything but a percentage would be a bar drawn against a
		// whole nobody stated, so the shape is dropped rather than honoured and
		// the figure is written out as it always was.
		if shape == "meter" && !isPercentFormat(format) {
			shape = ""
		}
		tone := strings.TrimSpace(stringOr(entry["tone"]))
		if !customWidgetTones[tone] {
			tone = ""
		}
		spec.Fields = append(spec.Fields, customFieldSpec{
			Path:     path,
			Label:    trimToLength(strings.TrimSpace(stringOr(entry["label"])), 60),
			Format:   format,
			Shape:    shape,
			Tone:     tone,
			Decimals: decimalsFrom(entry["decimals"]),
			DataUnit: dataUnitFrom(entry["dataUnit"]),
		})
	}

	if len(spec.Fields) == 0 && spec.ItemsPath == "" {
		return customWidgetSpec{}, errors.New("this widget has nothing to show yet")
	}
	return spec, nil
}

func stringOr(raw any) string {
	if text, ok := raw.(string); ok {
		return text
	}
	return ""
}

func clampInt(value, low, high int) int {
	if value < low {
		return low
	}
	if value > high {
		return high
	}
	return value
}

/*
lookupNamedListEntry reads "sensor.temperatuur_beneden.state" against a list.

An entity_id is dotted, and so is the path syntax, so the two cannot be told
apart by splitting: "sensor.temperatuur_beneden_temperatuur.state" is either one
name and one step, or three steps, and only the document knows which.

So the longest prefix that names an entry wins, and whatever is left is walked
into it. Longest first, because a service with both "a" and "a.b" should give
the more specific one -- and because a prefix that matches nothing costs one
comparison against a list this code was going to walk anyway.

Only against a list, and only when a whole prefix matches an identifying field.
A document that is an object is left entirely alone: the old walk is what runs,
and nothing that used to resolve resolves differently.
*/
func lookupNamedListEntry(document any, path string) (any, bool) {
	list, ok := document.([]any)
	if !ok || len(list) == 0 {
		return nil, false
	}
	segments := splitCustomPath(path)
	// A single segment cannot be a dotted name, and a bracket in the first
	// segment means the reader already said which entry they meant.
	if len(segments) < 2 || strings.Contains(segments[0], "[") {
		return nil, false
	}
	for take := len(segments); take >= 2; take-- {
		name := strings.Join(segments[:take], ".")
		entry, found := listEntryNamed(list, name)
		if !found {
			continue
		}
		rest := segments[take:]
		if len(rest) == 0 {
			// The name on its own: a reader who wrote only the entity means the
			// reading it carries, which is what every one of these documents
			// calls "state". Falling back to the entry itself would put a whole
			// object on a tile.
			if object, isObject := entry.(map[string]any); isObject {
				if state, has := object["state"]; has {
					return state, true
				}
			}
			return entry, true
		}
		return customWidgetLookup(entry, strings.Join(rest, "."))
	}
	return nil, false
}

/*
listEntryNamed finds the entry of a list that identifies itself by this name.

The identifying field is not universal, so a short list of the ones services
actually use is tried in order. entity_id is Home Assistant's; id and name cover
most of the rest. Exactly one entry is returned and the first match wins, which
is the promise every other path makes.
*/
func listEntryNamed(list []any, name string) (any, bool) {
	for _, key := range []string{"entity_id", "id", "name", "key", "slug"} {
		for _, entry := range list {
			object, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			if value, has := object[key]; has && jsonText(value) == name {
				return entry, true
			}
		}
	}
	return nil, false
}

/*
splitCustomPath splits on dots, except inside brackets.

An entity_id is itself dotted -- "sensor.p1_meter_vermogen" -- so splitting the
whole path on every dot tears a match in half and it silently finds nothing.
Brackets are the one place a dot means a character rather than a step.
*/
func splitCustomPath(path string) []string {
	var out []string
	depth := 0
	start := 0
	for i, r := range path {
		switch r {
		case '[':
			depth++
		case ']':
			if depth > 0 {
				depth--
			}
		case '.':
			if depth == 0 {
				out = append(out, path[start:i])
				start = i + 1
			}
		}
	}
	return append(out, path[start:])
}

/*
customWidgetLookup walks a dotted path with [n] indexes and [key=value] matches.

Deliberately not a query language. "server.disk[0].used" either names something
or it does not, and "does not" is an answer the tile can show -- a path that
silently matched several things would make a wrong figure look right.

[key=value] is the same promise for a list that is keyed rather than ordered.
Home Assistant answers /api/states with every entity in one array, so the only
way to name one by position is [150] -- an index that moves the moment a device
is added, leaving a tile quietly reading a different sensor. Matching on
entity_id names the thing itself.

Still exactly one: the first match wins and a second identical key would be the
service's own problem, but nothing here fans out. A path names one value.
*/
func customWidgetLookup(document any, path string) (any, bool) {
	if value, ok := lookupNamedListEntry(document, path); ok {
		return value, true
	}
	current := document
	segments := splitCustomPath(path)
	for at, segment := range segments {
		segment = strings.TrimSpace(segment)
		/*
		 * "#" at the end counts instead of naming: a list's length, an
		 * object's keys, or -- after a [key=value] -- how many entries match.
		 * Monitoring answers in lists ("which endpoints are down") and the
		 * figure worth a tile is how many. Still one value per path, and only
		 * as the last step: a count has nothing further to walk into.
		 */
		count := strings.HasSuffix(segment, "#")
		if count {
			if at != len(segments)-1 {
				return nil, false
			}
			segment = strings.TrimSuffix(segment, "#")
		}
		if segment == "" && !count {
			continue
		}
		name := segment
		// Each bracket is either a position or a match; they are kept in order
		// because "rows[2][id=x]" is a different question from the reverse.
		type selector struct {
			index    int
			hasIndex bool
			key      string
			value    string
		}
		var selectors []selector
		if open := strings.Index(segment, "["); open >= 0 {
			name = segment[:open]
			rest := segment[open:]
			for len(rest) > 0 {
				closeAt := strings.Index(rest, "]")
				if closeAt <= 1 || rest[0] != '[' {
					return nil, false
				}
				inner := rest[1:closeAt]
				if equals := strings.Index(inner, "="); equals > 0 {
					key := strings.TrimSpace(inner[:equals])
					value := strings.TrimSpace(inner[equals+1:])
					if key == "" || value == "" {
						return nil, false
					}
					selectors = append(selectors, selector{key: key, value: value})
				} else {
					// A negative index counts from the end: [-1] is the last
					// entry, which is where a list that grows keeps its newest.
					index, err := strconv.Atoi(inner)
					if err != nil {
						return nil, false
					}
					selectors = append(selectors, selector{index: index, hasIndex: true})
				}
				rest = rest[closeAt+1:]
			}
		}
		if name != "" {
			object, ok := current.(map[string]any)
			if !ok {
				/*
				 * A name against a list, which is how a reader writes it.
				 *
				 * Home Assistant calls a thing "sensor.temperatuur_beneden" and
				 * answers /api/states with every entity in one array, so that is
				 * the name anyone types -- and it found nothing, because an
				 * array has no keys. The bracket form says the same thing and
				 * says it in a syntax nobody was told about.
				 *
				 * So a name against a list is read as "the entry that calls
				 * itself this". Safe by construction: an array has no keys of
				 * its own, so there is nothing this can shadow.
				 */
				if list, isList := current.([]any); isList {
					entry, found := listEntryNamed(list, name)
					if !found {
						return nil, false
					}
					current = entry
				} else {
					return nil, false
				}
			} else {
				current, ok = object[name]
				if !ok {
					return nil, false
				}
			}
		}
		for i, sel := range selectors {
			// An empty list marshalled as null by a Go service: counted, it
			// holds nothing, where "not in the answer" showed a dash.
			if count && current == nil && !sel.hasIndex {
				return 0.0, true
			}
			list, ok := current.([]any)
			if !ok {
				return nil, false
			}
			if sel.hasIndex {
				index := sel.index
				if index < 0 {
					index += len(list)
				}
				if index < 0 || index >= len(list) {
					return nil, false
				}
				current = list[index]
				continue
			}
			// The last match before a count is a filter, not a pick: how many
			// entries say this, rather than the first that does.
			if count && i == len(selectors)-1 {
				matches := 0
				for _, entry := range list {
					if selectorMatches(entry, sel.key, sel.value) {
						matches++
					}
				}
				return float64(matches), true
			}
			found := false
			for _, entry := range list {
				if selectorMatches(entry, sel.key, sel.value) {
					current = entry
					found = true
					break
				}
			}
			if !found {
				return nil, false
			}
		}
		if count {
			// A count after an index would count inside one entry, which is
			// never what [0]# was meant to say.
			if len(selectors) > 0 && selectors[len(selectors)-1].hasIndex {
				return nil, false
			}
			switch value := current.(type) {
			case []any:
				return float64(len(value)), true
			case map[string]any:
				return float64(len(value)), true
			case nil:
				return 0.0, true
			}
			return nil, false
		}
	}
	return current, true
}

/*
selectorMatches: does this entry say value at key?

The key may itself be a short path -- "results.0.success" -- because a status
often sits one level down, in the newest of a list of results. A number in it
is a position, negative from the end, as in the brackets outside.

Compared as text, because the value came out of an address bar and everything
there is text: a number in the document and "42" in the path are the same
answer to the reader.
*/
func selectorMatches(entry any, key, value string) bool {
	// A key that is itself dotted is still matched whole first, as it was
	// before a dot could mean a step.
	if object, ok := entry.(map[string]any); ok {
		if literal, has := object[key]; has {
			return jsonText(literal) == value
		}
	}
	current := entry
	for _, part := range strings.Split(key, ".") {
		switch node := current.(type) {
		case map[string]any:
			next, ok := node[part]
			if !ok {
				return false
			}
			current = next
		case []any:
			index, err := strconv.Atoi(part)
			if err != nil {
				return false
			}
			if index < 0 {
				index += len(node)
			}
			if index < 0 || index >= len(node) {
				return false
			}
			current = node[index]
		default:
			return false
		}
	}
	return jsonText(current) == value
}

/*
formatCustomValue turns what was found into what is shown.

Seven formats, no more. Each answers a question a service's numbers actually
raise: how many, how large, how full, how long, how fast, how long ago, and
what does it say.
*/
func formatCustomValue(raw any, format string, decimals *int, dataUnit, tempSuffix string) string {
	unit := customWidgetDataUnits[dataUnit]
	if unit == 0 {
		unit = 1
	}
	// A chosen number of places answers the whole question and answers it the
	// same way for every format: the reader asked for two decimals, not for two
	// decimals of whatever this format would otherwise have done. Units stay,
	// because "3342.65" and "3342.65 MB" are not the same figure.
	// A duration and a relative date are written in words ("1d", "3h ago"),
	// so places do not apply to them: 86400 seconds showed as "86400.0".
	if decimals != nil && format != "duration" && format != "relativeDate" {
		if number, ok := toFloat(raw); ok {
			if format == "data" {
				number *= unit
			}
			scaled, suffix := scaleForFormat(number, format)
			// The temperature keeps its unit: "21.5" lost its °C.
			if format == "temperature" {
				suffix = tempSuffix
			}
			return roundToDecimals(scaled, *decimals) + suffix
		}
	}
	switch format {
	case "count":
		if number, ok := toFloat(raw); ok {
			// Rounded, not truncated: a service reporting 9.99 items means ten
			// of something, and showing "9" is a wrong figure rather than a
			// rounded one.
			return formatThousands(int64(math.Round(number)))
		}
	case "bytes":
		if number, ok := toFloat(raw); ok {
			return formatByteSize(number)
		}
	case "rate":
		if number, ok := toFloat(raw); ok {
			return formatBitRate(number)
		}
	case "data":
		if number, ok := toFloat(raw); ok {
			return formatByteSize(number * unit)
		}
	case "temperature":
		if number, ok := toFloat(raw); ok {
			return trimTrailingZeroDecimal(strconv.FormatFloat(number, 'f', 1, 64)) + tempSuffix
		}
	case "power":
		if number, ok := toFloat(raw); ok {
			return formatWatts(number)
		}
	case "percent", "share", "percentAuto":
		if number, ok := toFloat(raw); ok {
			number = percentValue(number, format)
			// One decimal, and never a trailing ".0". Printing every digit the
			// float carried showed "43.729183739999996%" on a tile the size of
			// a stamp: the scaling above turns a clean ratio into a value no
			// shortest-representation format can tidy up again.
			return trimTrailingZeroDecimal(strconv.FormatFloat(number, 'f', 1, 64)) + "%"
		}
	case "duration":
		if number, ok := toFloat(raw); ok {
			return formatDurationSeconds(int64(number))
		}
	case "ms":
		if number, ok := toFloat(raw); ok {
			// Seconds in, milliseconds out. A service that answers in seconds
			// reports a response time as 0.0051589999999999995, and a tile the
			// size of a stamp has no room for a float's full tail — nor any use
			// for it, since nobody reads a response time past the millisecond.
			return formatThousands(int64(math.Round(number * 1000)))
		}
	case "relativeDate":
		if when, ok := toTime(raw); ok {
			return formatRelativeSince(when, time.Now())
		}
	}
	return trimToLength(jsonText(raw), 120)
}

/*
meterShare turns a percentage into a bar's fill, 0..1.

The same ratio-or-percentage reading the percent format uses, for the same
reason: both turn up in the wild and 0..1 is unambiguous enough. Clamped at
both ends, because a service reporting 104% of a quota is reporting something
true and a bar wider than its track is not a way to say it.
*/
func meterShare(number float64, format string) float64 {
	return math.Max(0, math.Min(1, percentValue(number, format)/100))
}

/*
percentValue reads a number as a percentage the way its format says.

"percent" is a value on 0..100 and "share" one on 0..1. "percentAuto" is the
old guess -- 0..1 read as a share -- which a field saved before the choice
existed keeps: right for most services, and wrong for the ones that report
0.8% as 0.8, which the guess turned into 80%.
*/
func percentValue(number float64, format string) float64 {
	switch format {
	case "share":
		return number * 100
	case "percentAuto":
		if number > 0 && number <= 1 {
			return number * 100
		}
	}
	return number
}

// isPercentFormat: the formats a meter can be drawn for.
func isPercentFormat(format string) bool {
	return format == "percent" || format == "share" || format == "percentAuto"
}

// trimTrailingZeroDecimal drops a ".0" tail so a whole percentage reads as
// "50%" rather than "50.0%", while 43.7% keeps its digit.
func trimTrailingZeroDecimal(text string) string {
	return strings.TrimSuffix(text, ".0")
}

func toFloat(raw any) (float64, bool) {
	switch value := raw.(type) {
	case float64:
		return value, true
	case int:
		return float64(value), true
	case int64:
		return float64(value), true
	case string:
		// Not NaN or Inf: ParseFloat takes them, JSON cannot carry NaN, and the
		// tile's answer then encoded as an empty 200 cached for its TTL.
		parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
			return 0, false
		}
		return parsed, true
	}
	return 0, false
}

// jsonText is a JSON value as text. Numbers arrive as float64 and fmt.Sprint
// prints a million as 1e+06, so "[id=1234567]" matched nothing; objects and
// lists print as JSON rather than Go's map[...].
func jsonText(v any) string {
	switch value := v.(type) {
	case nil:
		return "null"
	case float64:
		return strconv.FormatFloat(value, 'f', -1, 64)
	case map[string]any, []any:
		if b, err := json.Marshal(value); err == nil {
			return string(b)
		}
	}
	return fmt.Sprint(v)
}

/*
toTime reads the shapes a date arrives in.

Unix seconds and milliseconds are told apart by magnitude rather than by asking:
anything past the year 3000 in seconds is milliseconds, and no service reports a
date in the year 33658.
*/
func toTime(raw any) (time.Time, bool) {
	if text, ok := raw.(string); ok {
		// Also "2024-05-01 12:00:00", as PHP and Python write it; a string of
		// digits falls through to the number below (Unix seconds as text).
		for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05", "2006-01-02 15:04:05", "2006-01-02"} {
			if when, err := time.Parse(layout, strings.TrimSpace(text)); err == nil {
				return when, true
			}
		}
	}
	number, ok := toFloat(raw)
	if !ok || number <= 0 {
		return time.Time{}, false
	}
	if number > 32503680000 {
		return time.UnixMilli(int64(number)), true
	}
	return time.Unix(int64(number), 0), true
}

func formatThousands(value int64) string {
	text := strconv.FormatInt(value, 10)
	negative := strings.HasPrefix(text, "-")
	text = strings.TrimPrefix(text, "-")
	var parts []string
	for len(text) > 3 {
		parts = append([]string{text[len(text)-3:]}, parts...)
		text = text[:len(text)-3]
	}
	parts = append([]string{text}, parts...)
	out := strings.Join(parts, " ")
	if negative {
		return "-" + out
	}
	return out
}

/*
roundToDecimals writes a number to exactly the places that were asked for.

Trailing zeroes are kept -- two decimals means "0.00", not "0" -- because a
figure that changes width as its digits land reads as the value jumping about.
That is also the answer to the request that started this: SABnzbd reports
mbleft as the string "0.00", and a reader who picks two decimals is asking to
go on seeing exactly that.
*/
func roundToDecimals(value float64, places int) string {
	if places < 0 {
		places = 0
	}
	return strconv.FormatFloat(value, 'f', places, 64)
}

/*
scaleForFormat brings a number into the units its format shows it in, and says
which those are.

Rounding is a question about digits, not about what the figure is -- so a Size
asked for two decimals is still a size, and the number has to be brought down to
the scale its unit names before the decimals mean anything. Appending "MB" to an
unscaled byte count was the first attempt and produced "130760634.00 MB", which
is wrong by a factor of a million and reads as authoritative.

The steps match each format's own formatter exactly: 1024 for a size, 1000 for a
rate, because that is the difference between how storage and connections are
sold.
*/
func scaleForFormat(value float64, format string) (float64, string) {
	switch format {
	case "bytes", "data":
		units := []string{" B", " KB", " MB", " GB", " TB", " PB"}
		index := 0
		for math.Abs(value) >= 1024 && index < len(units)-1 {
			value /= 1024
			index++
		}
		return value, units[index]
	case "rate":
		units := []string{" bps", " Kbps", " Mbps", " Gbps", " Tbps"}
		index := 0
		for math.Abs(value) >= 1000 && index < len(units)-1 {
			value /= 1000
			index++
		}
		return value, units[index]
	case "percent", "share", "percentAuto":
		return percentValue(value, format), "%"
	case "ms":
		// Seconds in, milliseconds out, as the ms format does.
		return value * 1000, ""
	case "power":
		units := []string{" W", " kW", " MW", " GW"}
		index := 0
		for math.Abs(value) >= 1000 && index < len(units)-1 {
			value /= 1000
			index++
		}
		return value, units[index]
	}
	// count, duration, relativeDate and text carry no unit of their own.
	return value, ""
}

func formatByteSize(value float64) string {
	units := []string{"B", "KB", "MB", "GB", "TB", "PB"}
	index := 0
	// On the magnitude, as scaleForFormat does: a negative change in size
	// read "-5000000 B" without a decimals setting and "-4.77 MB" with one.
	for math.Abs(value) >= 1024 && index < len(units)-1 {
		value /= 1024
		index++
	}
	if index == 0 {
		return strconv.FormatInt(int64(value), 10) + " B"
	}
	return strconv.FormatFloat(math.Round(value*10)/10, 'f', -1, 64) + " " + units[index]
}

/*
formatBitRate shows a line speed the way a line speed is sold.

Bits, not bytes, and steps of 1000 rather than 1024 -- both because this format
exists to be held against a number somebody else quoted. A gigabit connection
reports 1046085072, and the reader wants to see the "1.05 Gbps" their contract
promises; dividing by 1024 and calling it MB gives 124.703, which is the same
measurement expressed so differently that the two cannot be compared at a
glance. That is a correct number answering a question nobody asked.

Three decimals, because a connection is compared against itself: this week's
1.046 and last week's 1.038 are a real difference, and one decimal rounds both
to 1.0. Trailing zeroes are kept so the figure does not change width as the
digits land.
*/
func formatBitRate(value float64) string {
	units := []string{"bps", "Kbps", "Mbps", "Gbps", "Tbps"}
	index := 0
	for math.Abs(value) >= 1000 && index < len(units)-1 {
		value /= 1000
		index++
	}
	if index == 0 {
		// Under a kilobit there is nothing to scale, and three decimals would
		// be noise on a number that is already whole.
		return strconv.FormatInt(int64(value), 10) + " bps"
	}
	return strconv.FormatFloat(value, 'f', 3, 64) + " " + units[index]
}

/*
formatWatts scales a reading the way a meter is read.

Thousands rather than 1024, because a watt is an SI unit and a kilowatt is a
thousand of them -- the same reason a line speed steps in thousands and a disk
does not. A solar peak reads 4.5 kW instead of 4500 W, and a house drawing 450 W
still reads in watts.

Negative values keep their sign and scale on their magnitude: a P1 meter reports
-1079 W while exporting to the grid, and "-1.1 kW" is the reading. Comparing the
magnitude is what makes that work, where a bare >= would have left it in watts.
*/
func formatWatts(value float64) string {
	units := []string{"W", "kW", "MW", "GW"}
	index := 0
	for math.Abs(value) >= 1000 && index < len(units)-1 {
		value /= 1000
		index++
	}
	if index == 0 {
		// Whole watts: a sensor reporting 0.0 means nothing is drawing, and
		// "0.0 W" is a decimal that says nothing the "0" does not.
		return trimTrailingZeroDecimal(strconv.FormatFloat(value, 'f', 1, 64)) + " " + units[index]
	}
	// FormatFloat with -1 writes the shortest representation that round-trips,
	// so 4.5 stays 4.5 and 1 stays 1 -- where a fixed two places gives "4.50"
	// and "1.00", and trimming one zero off those leaves "4.5" and "1.0".
	return strconv.FormatFloat(math.Round(value*100)/100, 'f', -1, 64) + " " + units[index]
}

func formatDurationSeconds(seconds int64) string {
	if seconds < 0 {
		seconds = -seconds
	}
	switch {
	case seconds < 60:
		return strconv.FormatInt(seconds, 10) + "s"
	case seconds < 3600:
		return strconv.FormatInt(seconds/60, 10) + "m"
	case seconds < 86400:
		return strconv.FormatInt(seconds/3600, 10) + "h"
	}
	return strconv.FormatInt(seconds/86400, 10) + "d"
}

func formatRelativeSince(when, now time.Time) string {
	delta := now.Sub(when)
	if delta < 0 {
		delta = -delta
	}
	return formatDurationSeconds(int64(delta.Seconds()))
}

/*
describeNonJSONAnswer says what arrived instead of JSON.

"that answer is not JSON" is true and useless. The common cause is an address
that names a host and no path: a service's web interface answers the root with
its own front page, 200 and HTML, so the widget is looking at a login screen
rather than at an API. Left unsaid, that failure is indistinguishable from a
wrong credential or a service that has changed its format, and the reader has
three things to check instead of one.

The body is looked at as well as the header, because a great many services
label a page text/plain or nothing at all.
*/
func describeNonJSONAnswer(resp *http.Response, raw []byte) string {
	body := strings.TrimSpace(string(raw))
	if body == "" {
		return "that address answered with nothing"
	}
	mediaType := ""
	if resp != nil {
		mediaType, _, _ = mime.ParseMediaType(resp.Header.Get("Content-Type"))
	}
	looksLikeAPage := strings.EqualFold(mediaType, "text/html") ||
		strings.HasPrefix(body, "<!") || strings.HasPrefix(body, "<html") ||
		strings.HasPrefix(body, "<HTML")
	if looksLikeAPage {
		return "that address answered with a web page, not JSON — check the path"
	}
	if mediaType != "" && !strings.Contains(mediaType, "json") {
		return fmt.Sprintf("that address answered with %s, not JSON", mediaType)
	}
	return "that answer is not JSON"
}

/*
customWidgetAnswer is what one service said, before anything is made of it.

Split out of fetchCustomWidget because two callers now want the same request
made in exactly the same way and disagree only about what to keep afterwards:
the tile wants the figures, and the test panel wants the document itself --
since a path can only be written by somebody who can see what they are writing
it into.
*/
type customWidgetAnswer struct {
	Status      int
	ContentType string
	// Body is what arrived, capped like every read here.
	Body []byte
	// Document is Body decoded. Nil whenever Error says why it is not.
	Document any
	Took     time.Duration
	// Error is the sentence the tile would show, or empty.
	Error string
	// SignedIn says whether a stored credential went out with the request.
	// Never which one and never its value: the point is only to tell "401
	// because nothing was sent" from "401 because what was sent was wrong".
	SignedIn bool
}

/*
askCustomWidget makes the one request a widget describes.

Through outboundHTTPClient, which checks the address at dial time, validates
redirects and rate-limits globally -- the same client every other outbound
request uses. A widget pointed at a LAN service therefore works exactly when
"Allow local bookmarks" is on, and not otherwise: one setting governs where this
install may reach, rather than this feature inventing a second answer.
*/
func (h *Handlers) askCustomWidget(ctx context.Context, spec customWidgetSpec, draft *HealthCredential) customWidgetAnswer {
	started := time.Now()
	answer := customWidgetAnswer{}
	since := func() customWidgetAnswer {
		answer.Took = time.Since(started)
		return answer
	}

	if err := validateHTTPURL(spec.URL, h.allowLocalBookmarks()); err != nil {
		// Named plainly: this is the one failure a reader can act on, and
		// "address is not allowed" sends them to the setting that allows it.
		answer.Error = "that address is not allowed"
		return since()
	}

	ctx, cancel := context.WithTimeout(ctx, customWidgetTimeout)
	defer cancel()

	var body io.Reader
	if spec.Method == http.MethodPost {
		body = strings.NewReader("")
	}
	req, err := http.NewRequestWithContext(ctx, spec.Method, spec.URL, body)
	if err != nil {
		answer.Error = "that address cannot be requested"
		return since()
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "nextDash Widget/1.0")
	var credential HealthCredential
	// A session is fetched rather than stored, and a refusal is what says it
	// has expired -- so the request is made, and made once more with a fresh
	// cookie if the service turns it down. Cheaper than a timer, and correct
	// where a timer would only be a guess.
	sessionKey := ""
	sentSession := ""
	if draft != nil {
		// What is on screen beats what is filed. Someone testing a key they
		// have just typed is asking about that key, not about the one this
		// widget was saved with.
		credential = *draft
		applyHealthCredential(req, credential)
		answer.SignedIn = true
	} else if spec.CredentialID != "" {
		// The same store the health checks use: kept in its own file, 0600, and
		// never handed back to a browser. The widget names one; it never holds
		// one.
		if found, ok := lookupHealthCredential(spec.CredentialID); ok {
			credential = found
			applyHealthCredential(req, credential)
			answer.SignedIn = true
		}
	}
	if credential.Session != nil {
		key := credentialSessionKey(req.URL.Host, credential.Session)
		sessionKey = key
		cookie, ok := cachedCredentialSession(key)
		if !ok {
			fresh, err := h.freshCredentialSession(ctx, req.URL, credential.Session, key, "")
			if err != nil {
				answer.Error = "could not sign in to that service"
				logWarn(logComponentWidgets, "%s refused the sign-in: %v", hostOf(spec.URL), err)
				return since()
			}
			cookie = fresh
		}
		sentSession = cookie
		req.Header.Set(sessionHeaderName(credential.Session), cookie)
		answer.SignedIn = true
	}

	client := h.outboundHTTPClient(customWidgetTimeout, 3)
	// And the same rule a health check follows: a secret stored for one host
	// does not travel to another because that host answered with a redirect.
	client.CheckRedirect = credentialRedirectCheck(credential, client.CheckRedirect)
	resp, err := client.Do(req)
	if err != nil {
		answer.Error = "no answer from that address"
		logWarn(logComponentWidgets, "%s could not be reached; the tile will show what it has: %v", hostOf(spec.URL), err)
		return since()
	}
	defer drainAndCloseResponse(resp)

	// An expired session reads as a refusal, and the reader has done nothing
	// wrong -- so it is signed in again and tried once, rather than the tile
	// reporting a 403 the reader cannot act on.
	if sessionKey != "" && (resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusUnauthorized) {
		drainAndCloseResponse(resp)
		fresh, err := h.freshCredentialSession(ctx, req.URL, credential.Session, sessionKey, sentSession)
		if err != nil {
			answer.Error = "could not sign in to that service"
			logWarn(logComponentWidgets, "%s refused the sign-in: %v", hostOf(spec.URL), err)
			return since()
		}
		retry := req.Clone(ctx)
		retry.Header.Set(sessionHeaderName(credential.Session), fresh)
		if retried, err := client.Do(retry); err == nil {
			resp = retried
		} else {
			answer.Error = "no answer from that address"
			return since()
		}
		defer drainAndCloseResponse(resp)
	}

	answer.Status = resp.StatusCode
	answer.ContentType = strings.TrimSpace(resp.Header.Get("Content-Type"))
	logDebug(logComponentWidgets, "%s answered %d", hostOf(spec.URL), resp.StatusCode)

	// Read before the status is judged, unlike before. A service explaining a
	// 401 or a 404 in its body is explaining exactly what the reader pressing
	// Test needs to read, and the tile throws it away only because a tile has
	// nowhere to put it.
	raw, readErr := io.ReadAll(io.LimitReader(resp.Body, customWidgetMaxBody))
	answer.Body = raw

	if resp.StatusCode >= 400 {
		answer.Error = fmt.Sprintf("the service answered %d", resp.StatusCode)
		logWarn(logComponentWidgets, "%s answered %d; the tile will show what it has", hostOf(spec.URL), resp.StatusCode)
		return since()
	}
	if readErr != nil {
		answer.Error = "the answer could not be read"
		return since()
	}
	var document any
	if err := json.Unmarshal(raw, &document); err != nil {
		answer.Error = describeNonJSONAnswer(resp, raw)
		return since()
	}
	answer.Document = document
	return since()
}

/*
customWidgetFigures reads the figures a widget asked for out of one answer.

Separate from the asking so that the test panel can show both halves of a
disappointing tile at once: what the service actually said, and what these paths
made of it. A path that found nothing is far easier to fix beside the document
it missed.
*/
func customWidgetFigures(answer customWidgetAnswer, spec customWidgetSpec, fetchedAt time.Time, tempSuffix string) CustomWidgetResult {
	result := CustomWidgetResult{FetchedAt: fetchedAt.UnixMilli()}
	if answer.Error != "" {
		result.Error = answer.Error
		return result
	}

	for _, field := range spec.Fields {
		value := CustomWidgetValue{Label: field.Label}
		if value.Label == "" {
			value.Label = field.Path
		}
		found, ok := customWidgetLookup(answer.Document, field.Path)
		if !ok || found == nil {
			// Said rather than hidden: a path that stopped matching after an
			// upstream change is the thing worth knowing, and a blank row looks
			// like a zero. A null is the service saying it has no value.
			value.Missing = true
			value.Value = "—"
		} else {
			value.Raw = found
			value.Value = formatCustomValue(found, field.Format, field.Decimals, field.DataUnit, tempSuffix)
		}
		value.Shape = field.Shape
		value.Tone = field.Tone
		// A meter needs its fill as a number, and only the percent format has
		// one to give. A missing value keeps its shape but fills nothing: an
		// empty track says "no answer" where a full one would say zero.
		if field.Shape == "meter" && !value.Missing {
			if number, ok := toFloat(found); ok {
				value.Share = meterShare(number, field.Format)
			}
		}
		result.Values = append(result.Values, value)
	}

	if spec.ItemsPath != "" {
		if found, ok := customWidgetLookup(answer.Document, spec.ItemsPath); ok {
			if list, isList := found.([]any); isList {
				for _, item := range list {
					if len(result.Items) >= customWidgetMaxItems {
						break
					}
					if item == nil {
						continue
					}
					result.Items = append(result.Items, trimToLength(jsonText(item), 200))
				}
			}
		}
	}
	return result
}

// fetchCustomWidget asks one service and turns its answer into figures.
func (h *Handlers) fetchCustomWidget(ctx context.Context, spec customWidgetSpec) CustomWidgetResult {
	now := time.Now()
	return customWidgetFigures(h.askCustomWidget(ctx, spec, nil), spec, now, h.temperatureSuffix())
}

/*
CustomWidgetHandler answers GET /api/widgets/custom?pageId=&id=.

Takes a widget id rather than a URL. That is the whole safety story: the address
comes from what this install stored, so the route cannot be talked into fetching
something by asking. A caller can only make the server visit what a widget on
one of their own pages was already configured to visit.
*/
func (h *Handlers) CustomWidgetHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !h.requireSSRFAPIRateLimit(w, r) {
		return
	}
	w.Header().Set("Content-Type", "application/json")

	pageID, err := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("pageId")))
	if err != nil {
		http.Error(w, "Invalid page ID", http.StatusBadRequest)
		return
	}
	widgetID := strings.TrimSpace(r.URL.Query().Get("id"))
	if widgetID == "" {
		http.Error(w, "Missing widget id", http.StatusBadRequest)
		return
	}

	widgets, _ := h.store.GetPageBlocks(pageID)
	var found *Widget
	for i := range widgets {
		if widgets[i].ID == widgetID && widgets[i].Type == WidgetTypeCustom {
			found = &widgets[i]
			break
		}
	}
	if found == nil {
		http.Error(w, "No such widget", http.StatusNotFound)
		return
	}

	spec, err := customWidgetSpecFrom(found.Config)
	if err != nil {
		// A half-configured widget is not an error to shout about: it is a
		// widget someone has not finished, and the tile says so.
		_ = json.NewEncoder(w).Encode(CustomWidgetResult{
			FetchedAt: time.Now().UnixMilli(),
			Error:     err.Error(),
		})
		return
	}

	now := time.Now()
	cacheKey := strconv.Itoa(pageID) + ":" + widgetID
	fingerprint := customWidgetFingerprint(spec, h.temperatureSuffix())
	if spec.CredentialID != "" {
		// An answer read with a key that was changed since is not this one's.
		fingerprint += "@" + strconv.FormatInt(healthCredentialEpoch.Load(), 10)
	}
	/*
	 * refresh=1 is the one parameter here that costs a request at somebody
	 * else's service, with this install's stored credential on it -- it skips
	 * the cache, including the short TTL a failure gets so that an open
	 * dashboard cannot become a retry loop against a service that is down.
	 *
	 * So it is behind the token, while the ordinary read is not. Whoever is
	 * pressing refresh is the reader in front of the config screen; everything
	 * else drawing the tile is content with the answer the cache already has.
	 */
	forced := r.URL.Query().Get("refresh") == "1"
	if forced && !h.requireWriteAccess(w, r) {
		return
	}
	if cached, ok := customWidgetCached(cacheKey, fingerprint, now); ok && !forced {
		_ = json.NewEncoder(w).Encode(cached)
		return
	}

	// Not cancelled with the request: a reader leaving mid-fetch made it fail,
	// and the failure was cached for every other viewer. customWidgetTimeout
	// still bounds it.
	result := h.fetchCustomWidget(context.WithoutCancel(r.Context()), spec)
	// A failure is cached for a short while too, so a service that is down does
	// not turn an open dashboard into a retry loop against it.
	ttl := time.Duration(spec.TTL) * time.Second
	if result.Error != "" {
		ttl = time.Duration(customWidgetMinTTL) * time.Second
		// The tile keeps its last good figures, as the log line promises;
		// their FetchedAt says how old they are. A forced refresh is the
		// reader asking what the service says now, so it sees the error.
		if previous, ok := customWidgetLast(cacheKey, fingerprint); ok && !forced &&
			previous.Error == "" && (len(previous.Values) > 0 || len(previous.Items) > 0) {
			result = previous
		}
	}
	customWidgetStore(cacheKey, fingerprint, result, ttl, now)
	_ = json.NewEncoder(w).Encode(result)
}

/*
customWidgetShownBody caps what a test hands back to the panel.

Sixteen kilobytes was chosen for reading, and it is the right size for that: a
tile reads a figure or two, and a reader writing paths against a statistics
endpoint sees the whole of it.

It is the wrong size for finding. Home Assistant answers /api/states with every
entity it has -- 489 of them, 211 KB -- and the first sixteen kilobytes is the
first seven per cent, alphabetically nowhere near what anyone is looking for.
The panel said "the first part is shown", which was true and left the reader to
conclude their sensors were missing.

So the cap is larger, and the panel has a search box over it. Still a cap: a
megabyte of JSON in a <pre> is a page that stops responding, and the point is to
find a key rather than to read everything.
*/
const customWidgetShownBody = 256 << 10

/*
CustomWidgetTest is one trial run, as the config panel shows it.

Both halves at once, deliberately: what the service actually said, and what the
widget's paths made of it. Either alone is the failure this is for -- figures
that all read "—" say nothing about why, and a document with no figures beside
it leaves the reader checking their paths by eye.
*/
type CustomWidgetTest struct {
	Method string `json:"method"`
	// Host rather than the address. The panel already holds the address the
	// reader typed; echoing it back adds nothing, and a URL with a key in its
	// query string is not a thing to copy into more places than it is in.
	Host        string `json:"host,omitempty"`
	Status      int    `json:"status,omitempty"`
	ContentType string `json:"contentType,omitempty"`
	TookMS      int64  `json:"tookMs"`
	// Bytes is what arrived, which is not always what Body shows.
	Bytes int `json:"bytes"`
	// Body is the document, indented when it is JSON so a reader can follow it
	// -- most services answer on one line, and one line is not readable.
	Body      string `json:"body,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
	JSON      bool   `json:"json"`
	// SignedIn says a stored credential went out with the request, so a 401
	// can be read as "the key is wrong" rather than "was a key sent at all".
	SignedIn  bool               `json:"signedIn,omitempty"`
	Result    CustomWidgetResult `json:"result"`
	FetchedAt int64              `json:"fetchedAt"`
	Error     string             `json:"error,omitempty"`
}

/*
customWidgetTestBody is what the panel shows of an answer.

Indented when it parsed, because a service answering on a single 4 kB line is
answering in something no one can read a path out of. Cut rather than refused
when it is long: the beginning of a document is enough to find the names in,
and the panel says it was cut.
*/
func customWidgetTestBody(answer customWidgetAnswer) (string, bool) {
	raw := answer.Body
	/*
	 * Indented from the text rather than re-encoded from the document, and
	 * tried whatever the status was.
	 *
	 * Re-encoding would sort the keys, and a reader is looking for a name in
	 * the order the service wrote it. And a 401 explaining itself in JSON is
	 * the answer most worth reading here, even though nothing parsed it: the
	 * document is only decoded on a status the tile would have used.
	 */
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, raw, "", "  "); err == nil {
		raw = pretty.Bytes()
	}
	if len(raw) > customWidgetShownBody {
		cut := raw[:customWidgetShownBody]
		// Not through the middle of a character: a cut that lands inside a
		// multi-byte rune ends the panel's document with a replacement mark,
		// which reads as something the service sent.
		for len(cut) > 0 {
			last, size := utf8.DecodeLastRune(cut)
			if last != utf8.RuneError || size > 1 {
				break
			}
			cut = cut[:len(cut)-1]
		}
		return string(cut), true
	}
	return string(raw), false
}

/*
CustomWidgetTestHandler answers POST /api/widgets/custom/test.

Takes a config rather than a widget id, which is the one place this differs
from the tile's own route -- and it can, because it is behind the write token.
Whoever holds that can store this exact config on a widget and press refresh on
it, so accepting it here reaches nothing that was not already reachable; it
only saves them saving a widget they are still in the middle of writing, which
is precisely when a test is worth having.

Everything else is unchanged: the same sanitiser that runs at save time, the
same spec, the same client with the same address checks, and nothing written to
the cache -- a draft that was never saved must not become what the tile draws.
*/
func (h *Handlers) CustomWidgetTestHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if !h.requireWriteAccess(w, r) {
		return
	}
	if !h.requireSSRFAPIRateLimit(w, r) {
		return
	}

	var config map[string]any
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&config); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	/*
	 * A sign-in that has been typed but not yet saved.
	 *
	 * Try it promises to ask the address "with whatever is in this panel", and
	 * the key was the one thing it did not send: the payload carried only a
	 * credentialId, which is a reference to what is *stored*, so a widget being
	 * set up for the first time tested itself anonymously and the service
	 * answered 401. That looks exactly like a wrong key, which is the one
	 * conclusion the panel exists to rule out.
	 *
	 * Taken from the body, used for this one request, and never written
	 * anywhere: this route already accepts a whole config rather than a widget
	 * id, and it is behind the write token, so whoever can send this could
	 * store the same credential and press refresh at it. Nothing new is
	 * reachable.
	 */
	draftCredential := draftCredentialFrom(config["draftCredential"])
	delete(config, "draftCredential")

	now := time.Now()
	spec, err := customWidgetSpecFrom(sanitizeWidgetConfig(WidgetTypeCustom, config))
	if err != nil {
		// A half-written widget is not an error to shout about: it is the
		// state every widget passes through, and the panel says what is
		// missing rather than the request failing.
		_ = json.NewEncoder(w).Encode(CustomWidgetTest{
			FetchedAt: now.UnixMilli(),
			Error:     err.Error(),
		})
		return
	}

	answer := h.askCustomWidget(r.Context(), spec, draftCredential)
	body, truncated := customWidgetTestBody(answer)
	_ = json.NewEncoder(w).Encode(CustomWidgetTest{
		Method:      spec.Method,
		Host:        hostOf(spec.URL),
		Status:      answer.Status,
		ContentType: answer.ContentType,
		TookMS:      answer.Took.Milliseconds(),
		Bytes:       len(answer.Body),
		Body:        body,
		Truncated:   truncated,
		JSON:        answer.Document != nil,
		SignedIn:    answer.SignedIn,
		Result:      customWidgetFigures(answer, spec, now, h.temperatureSuffix()),
		FetchedAt:   now.UnixMilli(),
		Error:       answer.Error,
	})
}
