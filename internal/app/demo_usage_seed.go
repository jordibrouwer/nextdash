package app

import (
	"time"
)

/*
The demo's counters: where its inbox links came from and went to, how its
bookmarks were opened, how often its finders were used, and what its
containers used per day. Without them Config -> Stats showed an inbox that
never handled a link beside bookmarks that had been in use for months.
*/

// demoInboxSource is how a demo link came in: mostly the extension, some
// pasted, some shared from a phone.
func demoInboxSource(i int) string {
	return [...]string{"extension", "paste", "extension", "share", "extension", "paste"}[i%6]
}

// demoInboxEvents are the arrivals of the links still waiting, and seventy
// days of links that came and were dealt with, about two in three kept.
func demoInboxEvents(now time.Time, waiting []InboxLink) []InboxEvent {
	events := make([]InboxEvent, 0, len(waiting)+120)
	for _, link := range waiting {
		events = append(events, InboxEvent{Type: inboxEventAdded, Source: link.Source, AtMs: link.AddedAt})
	}
	for k := 0; k < 58; k++ {
		wait := time.Duration(3+demoNoise(k, 41)%130) * time.Hour
		done := now.Add(-time.Duration(4+k*29+demoNoise(k, 43)%20) * time.Hour)
		source := demoInboxSource(demoNoise(k, 47))
		events = append(events, InboxEvent{Type: inboxEventAdded, Source: source, AtMs: done.Add(-wait).UnixMilli()})
		kind := inboxEventPromoted
		if demoNoise(k, 53)%3 == 0 {
			kind = inboxEventDeleted
		}
		events = append(events, InboxEvent{Type: kind, Source: source, AtMs: done.UnixMilli(), RetentionMs: wait.Milliseconds()})
	}
	return events
}

// demoFinderUses is how often each demo finder was used on the day daysAgo.
func demoFinderUses(finder, daysAgo int) int {
	busy := [...]int{70, 45, 20, 28, 12}[finder%5]
	n := demoNoise(daysAgo, finder*19+5) % 100
	switch {
	case n < busy/3:
		return 2
	case n < busy:
		return 1
	}
	return 0
}

const demoUsageDays = 75

// demoUsedFinders are the demo's finders with the uses seedDemoUsage counts.
func demoUsedFinders(now time.Time) []Finder {
	out := make([]Finder, len(demoFinders))
	copy(out, demoFinders)
	for i := range out {
		for d := demoUsageDays - 1; d >= 0; d-- {
			if n := demoFinderUses(i, d); n > 0 {
				out[i].UseCount += n
				out[i].LastUsed = now.AddDate(0, 0, -d).UnixMilli()
			}
		}
	}
	return out
}

func (h *Handlers) seedDemoUsage(now time.Time) error {
	file := UsageStatsFile{Since: now.AddDate(0, 0, -demoUsageDays).UnixMilli(), Days: map[string]*UsageStatsDay{}}
	day := func(at time.Time) *UsageStatsDay {
		key := at.In(time.Local).Format(usageStatsDayLayout)
		if file.Days[key] == nil {
			file.Days[key] = &UsageStatsDay{}
		}
		return file.Days[key]
	}
	ways := [...][2]string{
		{"dashboard", "mouse"}, {"dashboard", "mouse"}, {"shortcut", "keyboard-shortcut"}, {"search", "keyboard-enter"},
		{"dashboard", "mouse-middle"}, {"shortcut", "keyboard-shortcut"}, {"search", "keyboard-enter"}, {"recent", "mouse"},
		{"dashboard", "touch"}, {"search", "mouse"},
	}
	k := 0
	for _, b := range h.store.GetAllBookmarks() {
		for _, ts := range b.OpenLog {
			if ts < file.Since {
				continue
			}
			k++
			way := ways[demoNoise(k, 61)%len(ways)]
			d := day(time.UnixMilli(ts))
			countUsage(&d.Sources, way[0])
			countUsage(&d.Methods, way[1])
		}
	}
	for i, f := range demoFinders {
		for back := 0; back < demoUsageDays; back++ {
			for n := demoFinderUses(i, back); n > 0; n-- {
				countUsage(&day(now.AddDate(0, 0, -back)).Finders, f.Shortcut)
			}
		}
	}
	usageStatsMu.Lock()
	err := writeCompactJSONFile(usageStatsFilePath(), file)
	usageStatsMu.Unlock()
	if err != nil {
		return err
	}

	// Today is left to the sampler, which reads the demo's own containers.
	const gib = 1 << 30
	days := map[string]*dockerUsageDay{}
	for back := 1; back < 30; back++ {
		mem := gib*5.2 + float64(29-back)*gib*0.03 + float64(demoNoise(back, 71))/1000*gib*0.4
		mergeDockerUsageDay(days, now.In(time.Local).AddDate(0, 0, -back).Format(usageStatsDayLayout),
			dockerUsageDay{N: 1, MemSum: mem, MemMax: uint64(mem * 1.12), CPUSum: 24 + float64(demoNoise(back, 73)%22)})
	}
	dockerUsageDaysMu.Lock()
	defer dockerUsageDaysMu.Unlock()
	dockerUsagePending = map[string]*dockerUsageDay{}
	dockerUsageWrittenAt = time.Time{}
	return writeCompactJSONFile(dockerUsageDaysFilePath(), days)
}
