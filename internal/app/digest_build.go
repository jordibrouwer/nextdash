package app

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	digestNewWindow    = 7 * 24 * time.Hour
	digestTopOpenedMax = 3
	digestListCap      = 6
	// How many names stand behind a count in the stored snapshot, for the
	// dashboard's digest window. The count stays exact; the list is a sample.
	digestNamesMax = 10
	// "Not opened lately" in the digest is a fixed 30 days, not the reader's
	// own stale threshold: a week-old threshold turned most of a dashboard into
	// a candidate. Never-opened bookmarks have their own part and stay out.
	digestStaleDays = 30
	// The checkup is mentioned from this many findings up.
	digestCheckupMin = 10
)

/*
digestInput is what one digest is built from.

Broken, never opened and not opened lately come from the health report's own
issues, not from the bookmarks: the report is where a condition the reader
ignored is switched off, where "the wrong content" is told apart from "broken",
where the unsorted page is left out, and where "stale" follows the reader's own
setting. Counting from the bookmarks gave numbers the Bookmarks view did not
show behind the button that opened it. The certificates are the report's too,
for the same reason (the reader's warning days).
*/
type digestInput struct {
	Now             time.Time
	Settings        Settings
	Issues          []HealthIssue
	Bookmarks       []Bookmark // for the open log only: what was opened this week
	InboxCount      int
	Updates         map[string]*dockerImageUpdate // nil when Docker is not in use
	CertsExpiring   []string                      // "host (5 days)" lines, already formatted
	DomainsExpiring []string                      // "domain (5 days)" lines, already formatted
	Releases        []whatsNewRelease             // nextDash's own recent releases, newest first
	Feeds           []FeedWatch                   // the watched feeds, muted ones too
	// The week in figures. Samples and Days are the check history by URL, the
	// way health-history.json keeps it; InboxAddedAt is when each waiting link
	// arrived.
	Samples      map[string][]HealthSample
	Days         map[string][]HealthDay
	InboxAddedAt []int64
}
type digestSnapshot struct {
	DueKey      string         `json:"dueKey"`
	GeneratedAt int64          `json:"generatedAt"`
	Health      *digestHealth  `json:"health,omitempty"`
	Updates     *digestUpdates `json:"updates,omitempty"`
	Usage       *digestUsage   `json:"usage,omitempty"`
	News        *digestNews    `json:"news,omitempty"`
	Feeds       *digestFeeds   `json:"feeds,omitempty"`
	Checkup     *digestCheckup `json:"checkup,omitempty"`
	Week        *digestWeek    `json:"week,omitempty"`
	// Summary is the week told in a few plain sentences, built from the figures
	// above. The window shows it first and the notification body starts with it.
	Summary string `json:"summary,omitempty"`
}

// digestWeek is the last seven days in figures, each next to the seven before
// it so the window can say which way it went. A figure that is zero is left
// out of the JSON and out of the window: no checks is not "0% up".
type digestWeek struct {
	Opens       int     `json:"opens,omitempty"`
	OpensPrev   int     `json:"opensPrev,omitempty"`
	Added       int     `json:"added,omitempty"`
	AddedPrev   int     `json:"addedPrev,omitempty"`
	Uptime      float64 `json:"uptime,omitempty"`
	UptimePrev  float64 `json:"uptimePrev,omitempty"`
	Outages     int     `json:"outages,omitempty"`
	OutagesPrev int     `json:"outagesPrev,omitempty"`
	InboxNew    int     `json:"inboxNew,omitempty"`
	// Bookmarks is how many the dashboard holds (the unsorted page left out),
	// the whole the never-opened and not-opened-lately counts are parts of.
	Bookmarks int `json:"bookmarks,omitempty"`
	// OpensByDay and UptimeByDay hold seven calendar days, oldest first and
	// today last, for the window's charts. An uptime of -1 is a day without
	// checks; 0 is a day on which every check failed. Its key is new with that
	// meaning: a digest saved before used 0 for "no checks", and read under the
	// old key would draw those days as outages.
	OpensByDay  []int     `json:"opensByDay,omitempty"`
	UptimeByDay []float64 `json:"uptimeDays,omitempty"`
}

func (w digestWeek) empty() bool {
	return w.Opens == 0 && w.OpensPrev == 0 && w.Added == 0 && w.AddedPrev == 0 &&
		w.Uptime == 0 && w.UptimePrev == 0 && w.Outages == 0 && w.OutagesPrev == 0 &&
		w.InboxNew == 0 && w.Bookmarks == 0 && len(w.OpensByDay) == 0 && len(w.UptimeByDay) == 0
}

// digestBroken is one broken link with what the window says about it: where it
// lives, since when it has been down and what the last check said.
type digestBroken struct {
	Name  string `json:"name"`
	Where string `json:"where,omitempty"`
	Since int64  `json:"since,omitempty"`
	Error string `json:"error,omitempty"`
}

type digestCounted struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type digestWhere struct {
	Name  string `json:"name"`
	Where string `json:"where,omitempty"`
}

type digestStaleItem struct {
	Name string `json:"name"`
	Days int    `json:"days"`
}

// digestCheckup is how many bookmarks the checkup would walk through. It is
// never a reason to send a digest on its own, see empty().
type digestCheckup struct {
	Items int `json:"items"`
}
type digestHealth struct {
	NewlyBroken      []string `json:"newlyBroken,omitempty"`
	StillBroken      int      `json:"stillBroken,omitempty"`
	StillBrokenNames []string `json:"stillBrokenNames,omitempty"`
	// BrokenItems is the same links with their detail, newest breakage first.
	BrokenItems     []digestBroken `json:"brokenItems,omitempty"`
	CertsExpiring   []string       `json:"certsExpiring,omitempty"`
	DomainsExpiring []string       `json:"domainsExpiring,omitempty"`
}
type digestUpdates struct {
	Available []string `json:"available"`
}

// digestUsage: NeverOpened is the report's "unused", Stale its "stale".
type digestUsage struct {
	TopOpened        []string `json:"topOpened,omitempty"`
	NeverOpened      int      `json:"neverOpened,omitempty"`
	NeverOpenedNames []string `json:"neverOpenedNames,omitempty"`
	Stale            int      `json:"stale,omitempty"`
	StaleNames       []string `json:"staleNames,omitempty"`
	StaleDays        int      `json:"staleDays,omitempty"`
	Inbox            int      `json:"inbox,omitempty"`
	// The same lists with what the window shows beside each name.
	TopOpenedItems   []digestCounted   `json:"topOpenedItems,omitempty"`
	NeverOpenedItems []digestWhere     `json:"neverOpenedItems,omitempty"`
	StaleItems       []digestStaleItem `json:"staleItems,omitempty"`
	InboxOldestDays  int               `json:"inboxOldestDays,omitempty"`
}

func digestName(bm Bookmark) string {
	if n := strings.TrimSpace(bm.Name); n != "" {
		return n
	}
	return bm.URL
}

func digestIssueName(issue HealthIssue) string {
	if n := strings.TrimSpace(issue.Name); n != "" {
		return n
	}
	return issue.URL
}

func issueHasFlag(issue HealthIssue, flag string) bool {
	for _, f := range issue.Flags {
		if f == flag {
			return true
		}
	}
	return false
}

func buildDigest(in digestInput) digestSnapshot {
	now := in.Now.UnixMilli()
	snap := digestSnapshot{GeneratedAt: now}

	if in.Settings.DigestHealth {
		h := &digestHealth{CertsExpiring: in.CertsExpiring, DomainsExpiring: in.DomainsExpiring}
		since := in.Now.Add(-digestNewWindow).UnixMilli()
		for _, issue := range in.Issues {
			if !issueHasFlag(issue, "broken") {
				continue
			}
			// A link broken since before BrokenSince was recorded has none,
			// and is old news by definition.
			if issue.BrokenSince >= since {
				h.NewlyBroken = append(h.NewlyBroken, digestIssueName(issue))
			} else {
				h.StillBroken++
				h.StillBrokenNames = append(h.StillBrokenNames, digestIssueName(issue))
			}
		}
		sort.Strings(h.NewlyBroken)
		h.StillBrokenNames = digestSample(h.StillBrokenNames)
		for _, issue := range in.Issues {
			if issueHasFlag(issue, "broken") {
				h.BrokenItems = append(h.BrokenItems, digestBroken{Name: digestIssueName(issue), Where: issue.PageName, Since: issue.BrokenSince, Error: issue.LastError})
			}
		}
		sort.SliceStable(h.BrokenItems, func(i, j int) bool {
			a, b := h.BrokenItems[i], h.BrokenItems[j]
			if (a.Since == 0) != (b.Since == 0) {
				return b.Since == 0
			}
			if a.Since != b.Since {
				return a.Since > b.Since
			}
			return a.Name < b.Name
		})
		if len(h.BrokenItems) > digestNamesMax {
			h.BrokenItems = h.BrokenItems[:digestNamesMax]
		}
		if len(h.NewlyBroken) > 0 || h.StillBroken > 0 || len(h.CertsExpiring) > 0 || len(h.DomainsExpiring) > 0 {
			snap.Health = h
		}
	}

	if in.Settings.DigestUpdates && in.Updates != nil {
		var names []string
		for image, u := range in.Updates {
			if u != nil && u.Status == "available" && !u.Held {
				names = append(names, image)
			}
		}
		sort.Strings(names)
		if len(names) > 0 {
			snap.Updates = &digestUpdates{Available: names}
		}
	}

	if in.Settings.DigestUsage {
		u := &digestUsage{Inbox: in.InboxCount}
		weekAgo := in.Now.Add(-digestNewWindow).UnixMilli()
		for _, issue := range in.Issues {
			switch {
			case issueHasFlag(issue, "unused"):
				u.NeverOpened++
				u.NeverOpenedNames = append(u.NeverOpenedNames, digestIssueName(issue))
				u.NeverOpenedItems = append(u.NeverOpenedItems, digestWhere{Name: digestIssueName(issue), Where: issue.PageName})
			}
		}
		staleBefore := in.Now.Add(-digestStaleDays * 24 * time.Hour).UnixMilli()
		for _, bm := range in.Bookmarks {
			// Opened once, but not for 30 days. Never-opened bookmarks are the
			// other part, and the unsorted page is not part of the dashboard.
			if bm.PageID == unsortedPageID || bm.OpenCount == 0 || bm.LastOpened == 0 {
				continue
			}
			// Counted from the bookmarks, so the report's ignore does not reach
			// here by itself: a bookmark told it may sit unopened stays out.
			if _, muted := healthIgnoreSet(bm.HealthIgnored, in.Now)["stale"]; muted {
				continue
			}
			if bm.LastOpened < staleBefore {
				u.Stale++
				u.StaleNames = append(u.StaleNames, digestName(bm))
				u.StaleItems = append(u.StaleItems, digestStaleItem{Name: digestName(bm), Days: int(in.Now.Sub(time.UnixMilli(bm.LastOpened)).Hours() / 24)})
			}
		}
		if u.Stale > 0 {
			u.StaleDays = digestStaleDays
		}
		type opened struct {
			name string
			n    int
		}
		var top []opened
		for _, bm := range in.Bookmarks {
			n := 0
			for _, ts := range bm.OpenLog {
				if ts >= weekAgo && ts <= now {
					n++
				}
			}
			if n > 0 {
				top = append(top, opened{digestName(bm), n})
			}
		}
		sort.Slice(top, func(i, j int) bool {
			if top[i].n != top[j].n {
				return top[i].n > top[j].n
			}
			return top[i].name < top[j].name
		})
		for i := 0; i < len(top) && i < digestTopOpenedMax; i++ {
			u.TopOpened = append(u.TopOpened, top[i].name)
			u.TopOpenedItems = append(u.TopOpenedItems, digestCounted{Name: top[i].name, Count: top[i].n})
		}
		sort.Slice(u.NeverOpenedItems, func(i, j int) bool { return u.NeverOpenedItems[i].Name < u.NeverOpenedItems[j].Name })
		if len(u.NeverOpenedItems) > digestNamesMax {
			u.NeverOpenedItems = u.NeverOpenedItems[:digestNamesMax]
		}
		// Longest unopened first, the one most worth a look.
		sort.Slice(u.StaleItems, func(i, j int) bool {
			if u.StaleItems[i].Days != u.StaleItems[j].Days {
				return u.StaleItems[i].Days > u.StaleItems[j].Days
			}
			return u.StaleItems[i].Name < u.StaleItems[j].Name
		})
		if len(u.StaleItems) > digestNamesMax {
			u.StaleItems = u.StaleItems[:digestNamesMax]
		}
		for _, added := range in.InboxAddedAt {
			if days := int(in.Now.Sub(time.UnixMilli(added)).Hours() / 24); days > u.InboxOldestDays {
				u.InboxOldestDays = days
			}
		}
		u.NeverOpenedNames = digestSample(u.NeverOpenedNames)
		u.StaleNames = digestSample(u.StaleNames)
		if len(u.TopOpened) > 0 || u.NeverOpened > 0 || u.Stale > 0 || u.Inbox > 0 {
			snap.Usage = u
		}
	}

	if in.Settings.DigestNews {
		snap.News = buildDigestNews(in.Releases, in.Now)
	}

	if in.Settings.DigestFeeds {
		snap.Feeds = buildDigestFeeds(in)
	}

	snap.Week = buildDigestWeek(in)
	snap.Summary = digestSummary(snap, in.Settings)

	// One bookmark with several findings is one thing to tidy up.
	tidy := map[string]bool{}
	for _, issue := range in.Issues {
		for _, flag := range []string{"broken", "duplicate", "unused", "stale"} {
			if issueHasFlag(issue, flag) {
				tidy[fmt.Sprintf("%d:%d", issue.PageID, issue.Index)] = true
				break
			}
		}
	}
	if len(tidy) >= digestCheckupMin {
		snap.Checkup = &digestCheckup{Items: len(tidy)}
	}
	return snap
}

/*
buildDigestWeek counts the last seven days and the seven before them. Opens and
added come with the usage part, uptime and outages with the health part, so a
reader who switched a part off does not get its figures anyway.
*/
func buildDigestWeek(in digestInput) *digestWeek {
	w := digestWeek{}
	weekAgo := in.Now.Add(-digestNewWindow)
	twoWeeksAgo := in.Now.Add(-2 * digestNewWindow)
	now := in.Now.UnixMilli()
	// The charts count calendar days in the zone the digest is sent by.
	loc := quietLocation(in.Settings)
	if in.Settings.DigestUsage {
		perDay := make([]int, 7)
		for _, bm := range in.Bookmarks {
			if bm.PageID != unsortedPageID {
				w.Bookmarks++
			}
			for _, ts := range bm.OpenLog {
				switch {
				case ts >= weekAgo.UnixMilli() && ts <= now:
					w.Opens++
					if d, ok := digestDayIndex(ts, in.Now, loc); ok {
						perDay[d]++
					}
				case ts >= twoWeeksAgo.UnixMilli() && ts < weekAgo.UnixMilli():
					w.OpensPrev++
				}
			}
			if bm.PageID == unsortedPageID || bm.CreatedAt == 0 {
				continue
			}
			switch {
			case bm.CreatedAt >= weekAgo.UnixMilli() && bm.CreatedAt <= now:
				w.Added++
			case bm.CreatedAt >= twoWeeksAgo.UnixMilli() && bm.CreatedAt < weekAgo.UnixMilli():
				w.AddedPrev++
			}
		}
		for _, added := range in.InboxAddedAt {
			if added >= weekAgo.UnixMilli() && added <= now {
				w.InboxNew++
			}
		}
		if w.Opens > 0 {
			w.OpensByDay = perDay
		}
	}
	if in.Settings.DigestHealth {
		inputs := make([]fleetMonitorInput, 0, len(in.Samples))
		var dayUp, dayTotal [7]int
		for url, samples := range in.Samples {
			// Network checks keep their own history; they are not a bookmark's uptime.
			if isNetHistoryKey(url) {
				continue
			}
			inputs = append(inputs, fleetMonitorInput{url: url, samples: samples, days: in.Days[url]})
			// One outage can have two samples marked as alerted (the stored
			// failure and the round's own); the first of a run counts.
			counted := false
			for _, s := range samples {
				if s.T >= weekAgo.UnixMilli() && s.T <= now && !s.Maint {
					if d, ok := digestDayIndex(s.T, in.Now, loc); ok {
						dayTotal[d]++
						if s.Up {
							dayUp[d]++
						}
					}
				}
				if s.Up && !s.Maint {
					counted = false
				}
				if !s.Alerted || counted {
					continue
				}
				counted = !s.Up
				switch {
				case s.T >= weekAgo.UnixMilli() && s.T <= now:
					w.Outages++
				case s.T >= twoWeeksAgo.UnixMilli() && s.T < weekAgo.UnixMilli():
					w.OutagesPrev++
				}
			}
		}
		this := pooledUptime(inputs, digestNewWindow, in.Now)
		both := pooledUptime(inputs, 2*digestNewWindow, in.Now)
		thisUp := int(this.Ratio*float64(this.Samples) + 0.5)
		bothUp := int(both.Ratio*float64(both.Samples) + 0.5)
		if this.Samples > 0 {
			w.Uptime = digestPercent(thisUp, this.Samples)
		}
		if prev := both.Samples - this.Samples; prev > 0 {
			w.UptimePrev = digestPercent(bothUp-thisUp, prev)
		}
		byDay := make([]float64, 7)
		hasData := false
		for i := range byDay {
			byDay[i] = -1
			if dayTotal[i] > 0 {
				byDay[i] = digestPercent(dayUp[i], dayTotal[i])
				hasData = true
			}
		}
		if hasData {
			w.UptimeByDay = byDay
		}
	}
	if w.empty() {
		return nil
	}
	return &w
}

// digestDayIndex is which of the last seven calendar days in loc a moment
// falls on: 6 for today, 0 for six days ago. A moment outside them is not on
// the chart. Whole 24-hour spans ending now put an evening under the next
// day's name.
func digestDayIndex(ts int64, now time.Time, loc *time.Location) (int, bool) {
	dayOf := func(t time.Time) int64 {
		t = t.In(loc)
		return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).Unix() / 86400
	}
	i := 6 - int(dayOf(now)-dayOf(time.UnixMilli(ts)))
	if i < 0 || i > 6 {
		return 0, false
	}
	return i, true
}

/*
digestSummary tells the week in up to three plain sentences, from the figures
the snapshot already holds: what needs attention first, then how the checks did,
then how the dashboard was used. It adds no number the window does not show. A
week with nothing to say gives "" and the window and the message skip it.
*/
func digestSummary(d digestSnapshot, s Settings) string {
	plural := func(n int, one, many string) string {
		if n == 1 {
			return "1 " + one
		}
		return fmt.Sprintf("%d %s", n, many)
	}
	var attention []string
	if h := d.Health; h != nil {
		if n := len(h.NewlyBroken); n > 0 {
			attention = append(attention, plural(n, "link broke", "links broke")+" this week")
		}
		if h.StillBroken > 0 {
			attention = append(attention, plural(h.StillBroken, "link is", "links are")+" still broken")
		}
		if n := len(h.CertsExpiring); n > 0 {
			attention = append(attention, plural(n, "certificate runs", "certificates run")+" out soon")
		}
		if n := len(h.DomainsExpiring); n > 0 {
			attention = append(attention, plural(n, "domain runs", "domains run")+" out soon")
		}
	}
	if u := d.Updates; u != nil && len(u.Available) > 0 {
		attention = append(attention, plural(len(u.Available), "container update is", "container updates are")+" waiting")
	}
	if u := d.Usage; u != nil && u.Inbox > 0 {
		attention = append(attention, plural(u.Inbox, "link waits", "links wait")+" in the Inbox")
	}
	var out []string
	switch {
	case len(attention) == 0 && s.DigestHealth && d.Health == nil:
		out = append(out, "Nothing is broken this week.")
	case len(attention) > 0:
		if len(attention) > 3 {
			attention = attention[:3]
		}
		text := strings.Join(attention, ", ")
		if len(attention) > 1 {
			i := strings.LastIndex(text, ", ")
			text = text[:i] + " and " + text[i+2:]
		}
		out = append(out, strings.ToUpper(text[:1])+text[1:]+".")
	}
	if w := d.Week; w != nil {
		if w.Uptime > 0 {
			line := "Your checks were up " + strconv.FormatFloat(w.Uptime, 'f', -1, 64) + "% of the time"
			if w.Outages > 0 {
				line += ", with " + plural(w.Outages, "alert", "alerts")
			}
			out = append(out, line+".")
		}
		if w.Opens > 0 {
			line := "You opened bookmarks " + plural(w.Opens, "time", "times")
			switch {
			case w.OpensPrev == 0:
			case w.Opens > w.OpensPrev:
				line += ", " + strconv.Itoa(w.Opens-w.OpensPrev) + " more than last week"
			case w.Opens < w.OpensPrev:
				line += ", " + strconv.Itoa(w.OpensPrev-w.Opens) + " fewer than last week"
			default:
				line += ", the same as last week"
			}
			out = append(out, line+".")
		}
	}
	return strings.Join(out, " ")
}

// digestPercent is up over total as a percentage with one decimal.
func digestPercent(up, total int) float64 {
	return float64(int(float64(up)/float64(total)*1000+0.5)) / 10
}

func (d digestSnapshot) empty() bool {
	return d.Health == nil && d.Updates == nil && d.Usage == nil && d.News == nil && d.Feeds == nil
}

// digestSample is the first digestNamesMax names, in order.
func digestSample(names []string) []string {
	sort.Strings(names)
	if len(names) > digestNamesMax {
		names = names[:digestNamesMax]
	}
	return names
}

// digestCount is "1 link" or "3 links".
func digestCount(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

/*
digestNotice is the one message both sinks carry.

The title names the most pressing thing and nothing else: a phone shows the
title first and often only the title, and "3 newly broken, 2 certificates
expiring, 16 unused" read as a row of numbers without a subject. The body has
one line per item, so a notification that expands reads as a short list.
*/
func digestNotice(d digestSnapshot) monitorNotification {
	var lead string
	var lines []string
	first := func(s string) {
		if lead == "" {
			lead = s
		}
	}
	if h := d.Health; h != nil {
		if n := len(h.NewlyBroken); n > 0 {
			first(digestCount(n, "link broke this week", "links broke this week"))
			lines = append(lines, "Broke this week: "+joinCapped(h.NewlyBroken, digestListCap)+".")
		}
		if n := len(h.CertsExpiring); n > 0 {
			first(digestCount(n, "certificate runs out soon", "certificates run out soon"))
		}
		if n := len(h.DomainsExpiring); n > 0 {
			first(digestCount(n, "domain runs out soon", "domains run out soon"))
		}
	}
	if u := d.Updates; u != nil {
		first(digestCount(len(u.Available), "container update", "container updates"))
	}
	if h := d.Health; h != nil {
		if h.StillBroken > 0 {
			first(digestCount(h.StillBroken, "link still broken", "links still broken"))
			lines = append(lines, digestCount(h.StillBroken, "link was", "links were")+" already broken.")
		}
		if len(h.CertsExpiring) > 0 {
			lines = append(lines, "Certificates running out: "+joinCapped(h.CertsExpiring, digestListCap)+".")
		}
		if len(h.DomainsExpiring) > 0 {
			lines = append(lines, "Domains running out: "+joinCapped(h.DomainsExpiring, digestListCap)+".")
		}
	}
	if u := d.Updates; u != nil {
		lines = append(lines, "Updates: "+joinCapped(u.Available, digestListCap)+".")
	}
	if u := d.Usage; u != nil {
		if len(u.TopOpened) > 0 {
			lines = append(lines, "Most opened: "+strings.Join(u.TopOpened, ", ")+".")
		}
		if u.NeverOpened > 0 {
			first(digestCount(u.NeverOpened, "bookmark never opened", "bookmarks never opened"))
			lines = append(lines, digestCount(u.NeverOpened, "bookmark", "bookmarks")+" never opened.")
		}
		if u.Stale > 0 {
			days := fmt.Sprintf(" not opened in %d days", u.StaleDays)
			first(digestCount(u.Stale, "bookmark"+days, "bookmarks"+days))
			lines = append(lines, digestCount(u.Stale, "bookmark", "bookmarks")+days+".")
		}
		if u.Inbox > 0 {
			first(digestCount(u.Inbox, "link in the Inbox", "links in the Inbox"))
			lines = append(lines, digestCount(u.Inbox, "link", "links")+" waiting in the Inbox.")
		}
	}
	// Last in both: news about nextDash itself never outranks what needs the
	// reader, and leads only a week where nothing else happened.
	if n := d.News; n != nil {
		first("nextDash " + strings.Join(n.Releases, ", ") + " is out")
		line := "New in nextDash " + strings.Join(n.Releases, ", ")
		if len(n.Highlights) > 0 {
			line += ": " + joinCapped(n.Highlights, digestListCap)
		}
		lines = append(lines, line+".")
	}
	if f := d.Feeds; f != nil {
		first(digestFeedsLead(f))
		lines = append(lines, digestFeedsLine(f))
	}
	if c := d.Checkup; c != nil {
		lines = append(lines, fmt.Sprintf("%d things worth tidying up. Run :checkup.", c.Items))
	}
	if d.Summary != "" {
		lines = append([]string{d.Summary}, lines...)
	}
	title := "Weekly digest"
	if lead != "" {
		title += ": " + lead
	}
	return monitorNotification{
		Event: "digest", Name: "Weekly digest", Status: "warning",
		Title: title, Error: strings.Join(lines, "\n"),
		At: d.GeneratedAt, Source: "digest",
	}
}
