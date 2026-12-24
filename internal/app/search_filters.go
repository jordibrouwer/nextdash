package app

import (
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

/*
The search filters the server understands, read the way the search bar reads
them (static/js/search.js: parseSearchFilters, matchesFilterKey), so a query
that works in the panel works the same through the MCP search_bookmarks tool and
the assistant that uses it:

	host:github.com  site:github.com   the host contains it (gist.github.com too)
	added:week       opened:never      today, week, month, year; never for opened
	added:<30d       opened:>90d       a range: < newer, > older; d w m y
	-host:…          -opened:never     a leading minus leaves them out

opened:>90d is "not opened in 90 days" and so includes what was never opened,
as :stale does; -opened:never takes those out. Any other word is a search word.
*/

type searchFilter struct {
	key     string // "host", "added" or "opened"
	value   string
	negated bool
}

var searchFilterKeys = map[string]string{"host": "host", "site": "host", "added": "added", "opened": "opened"}

var ageRangePattern = regexp.MustCompile(`^([<>])=?(\d{1,5})([dwmy]?)$`)

var ageWordSpans = map[string]time.Duration{
	"today": 24 * time.Hour,
	"week":  7 * 24 * time.Hour,
	"month": 30 * 24 * time.Hour,
	"year":  365 * 24 * time.Hour,
}

// splitSearchFilters takes the filters out of a query and hands back the
// words that are left, lower case.
func splitSearchFilters(query string) ([]string, []searchFilter) {
	var words []string
	var filters []searchFilter
	for _, token := range strings.Fields(strings.ToLower(query)) {
		negated := strings.HasPrefix(token, "-") && len(token) > 1
		body := strings.TrimPrefix(token, "-")
		if !negated {
			body = token
		}
		name, value, ok := strings.Cut(body, ":")
		key, known := searchFilterKeys[name]
		if !ok || !known {
			words = append(words, token)
			continue
		}
		value = strings.ReplaceAll(value, `"`, "")
		if value == "" {
			// Half-typed: filters nothing, as in the panel.
			continue
		}
		f := searchFilter{key: key, value: value, negated: negated}
		// One value per key and sign, the last one typed, as the panel keeps it.
		replaced := false
		for i := range filters {
			if filters[i].key == f.key && filters[i].negated == f.negated {
				filters[i], replaced = f, true
			}
		}
		if !replaced {
			filters = append(filters, f)
		}
	}
	return words, filters
}

// hostFilterValue drops what may be typed along with a host: a scheme, a
// path, a port and a leading www.
func hostFilterValue(v string) string {
	v = strings.ToLower(strings.TrimSpace(strings.ReplaceAll(v, `"`, "")))
	if i := strings.Index(v, "://"); i > 0 {
		v = v[i+3:]
	}
	if i := strings.IndexAny(v, "/?#"); i >= 0 {
		v = v[:i]
	}
	if i := strings.LastIndex(v, ":"); i >= 0 {
		if _, err := strconv.Atoi(v[i+1:]); err == nil {
			v = v[:i]
		}
	}
	return strings.TrimPrefix(v, "www.")
}

// matchesAge is matchesAgeFilter in search.js; tsMs 0 is "never" (or, for
// added, unknown). An unknown word filters nothing.
func matchesAge(tsMs int64, word, field string, now time.Time) bool {
	if word == "never" {
		return tsMs == 0
	}
	if m := ageRangePattern.FindStringSubmatch(word); m != nil {
		n, _ := strconv.Atoi(m[2])
		unit := map[string]int{"": 1, "d": 1, "w": 7, "m": 30, "y": 365}[m[3]]
		span := time.Duration(n*unit) * 24 * time.Hour
		older := m[1] == ">"
		if tsMs == 0 {
			return older && field == "opened"
		}
		age := now.Sub(time.UnixMilli(tsMs))
		if older {
			return age > span
		}
		return age < span
	}
	span, ok := ageWordSpans[word]
	if !ok {
		return true
	}
	if tsMs == 0 {
		return false
	}
	return now.Sub(time.UnixMilli(tsMs)) <= span
}

// unknownAge is the word of an age filter that says nothing. The panel lets a
// half-typed one filter nothing; a tool that answers once has to refuse it.
func (f searchFilter) unknownAge() (string, bool) {
	if f.key == "host" || f.value == "never" || ageRangePattern.MatchString(f.value) {
		return "", false
	}
	_, known := ageWordSpans[f.value]
	return f.value, !known
}

func (f searchFilter) matches(bm Bookmark, now time.Time) bool {
	switch f.key {
	case "host":
		want := hostFilterValue(f.value)
		if want == "" {
			return true
		}
		u, err := url.Parse(strings.TrimSpace(bm.URL))
		if err != nil {
			return false
		}
		return strings.Contains(strings.ToLower(u.Hostname()), want)
	case "added":
		return matchesAge(bm.CreatedAt, f.value, "added", now)
	case "opened":
		return matchesAge(bm.LastOpened, f.value, "opened", now)
	}
	return true
}

func bookmarkMatchesFilters(bm Bookmark, filters []searchFilter, now time.Time) bool {
	for _, f := range filters {
		if f.matches(bm, now) == f.negated {
			return false
		}
	}
	return true
}
