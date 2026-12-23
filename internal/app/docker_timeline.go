package app

import (
	"fmt"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

/*
A timeline per container: started, stopped, crashed, unhealthy and healthy
again, paused -- and, from the update history, updated and rolled back.

Docker keeps a few hundred events of its own, and on a host with healthchecks
their execs use those up within the hour. So the notifier, which reads every
event anyway (docker_notify.go), writes the ones that mean something here,
whatever the notices are set to. Kept by container name, so a container that
an update recreated keeps its history; a hundred entries each, none older than
thirty days, written in batches on the notifier's tick rather than per event.

The route folds a run of crash-and-restart cycles into one line and merges in
the update history, newest first.
*/

const (
	dockerTimelinePerContainer = 100
	dockerTimelineMaxAge       = 30 * 24 * time.Hour
	dockerTimelineLoopMin      = 3
)

type dockerTimelineEntry struct {
	At     int64  `json:"at"`   // unix milliseconds
	Kind   string `json:"kind"` // start stop exit crash unhealthy healthy pause unpause update rollback restart-loop
	Detail string `json:"detail,omitempty"`
	Count  int    `json:"count,omitempty"` // restart-loop: how many cycles
	// First is when a restart loop began (its first crash); At is its last.
	First int64 `json:"first,omitempty"`
}

type dockerTimeline struct {
	mu     sync.Mutex
	data   map[string][]dockerTimelineEntry
	dirty  bool
	loaded bool
}

func newDockerTimeline() *dockerTimeline {
	return &dockerTimeline{data: map[string][]dockerTimelineEntry{}}
}

// dockerTimelines is the one timeline the notifier writes and the route reads.
var dockerTimelines = newDockerTimeline()

func dockerTimelineFilePath() string {
	return filepath.Join(ResolveDataDir(), "docker-events.json")
}

// loadLocked leaves loaded false on a read error: the next call tries again,
// and flush writes nothing over a file that was not read.
func (t *dockerTimeline) loadLocked() error {
	if t.loaded {
		return nil
	}
	var stored map[string][]dockerTimelineEntry
	if err := readStateFile(dockerTimelineFilePath(), logComponentMutate, &stored); err != nil {
		return err
	}
	t.loaded = true
	for name, entries := range stored {
		t.data[name] = append(entries, t.data[name]...)
	}
	t.pruneLocked(time.Now())
	return nil
}

func (t *dockerTimeline) pruneLocked(now time.Time) {
	cutoff := now.Add(-dockerTimelineMaxAge).UnixMilli()
	for name, entries := range t.data {
		kept := entries[:0]
		for _, e := range entries {
			if e.At >= cutoff {
				kept = append(kept, e)
			}
		}
		if len(kept) > dockerTimelinePerContainer {
			kept = kept[len(kept)-dockerTimelinePerContainer:]
		}
		if len(kept) == 0 {
			delete(t.data, name)
		} else {
			t.data[name] = kept
		}
	}
}

func (t *dockerTimeline) add(name string, e dockerTimelineEntry) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	t.data[name] = append(t.data[name], e)
	t.pruneLocked(time.Now())
	t.dirty = true
}

// replace swaps the whole record, for the demo's reset: what is on disk is not
// read back, so the old record cannot be merged into the new one.
func (t *dockerTimeline) replace(data map[string][]dockerTimelineEntry) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loaded = true
	t.data = data
	t.dirty = true
	t.pruneLocked(time.Now())
}

// relabel changes the kind of name's entry at the given time, when it still
// has the kind from: a die first written down as a crash that a stop event
// then explained.
func (t *dockerTimeline) relabel(name string, at int64, from, to string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	entries := t.data[name]
	for i := len(entries) - 1; i >= 0; i-- {
		if entries[i].At == at && entries[i].Kind == from {
			entries[i].Kind = to
			t.dirty = true
			return
		}
	}
}

// flush writes what was added since the last write, if anything was.
func (t *dockerTimeline) flush() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	err := t.loadLocked()
	if !t.dirty {
		return nil
	}
	if err != nil {
		return err
	}
	if err := writeIndentJSONFile(dockerTimelineFilePath(), t.data); err != nil {
		return err
	}
	t.dirty = false
	return nil
}

// countSince counts the entries of the given kinds, across every container,
// at or after since.
func (t *dockerTimeline) countSince(since time.Time, kinds ...string) int {
	return t.countSinceFor(since, nil, kinds...)
}

// countSinceFor is countSince over the named containers only; nil counts all.
func (t *dockerTimeline) countSinceFor(since time.Time, names map[string]bool, kinds ...string) int {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	want := map[string]bool{}
	for _, k := range kinds {
		want[k] = true
	}
	n := 0
	cutoff := since.UnixMilli()
	for name, entries := range t.data {
		if names != nil && !names[name] {
			continue
		}
		for _, e := range entries {
			if e.At >= cutoff && want[e.Kind] {
				n++
			}
		}
	}
	return n
}

// restartsSince counts a container's starts since a moment that came after
// something else in its history: a start is a restart once the container had
// stopped, exited or crashed before it. The first start on record is not one.
func (t *dockerTimeline) restartsSince(name string, since time.Time) int {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	cutoff := since.UnixMilli()
	n := 0
	for i, e := range t.data[name] {
		if i > 0 && e.Kind == "start" && e.At >= cutoff {
			n++
		}
	}
	return n
}

// forContainer is one container's recorded events, oldest first.
func (t *dockerTimeline) forContainer(name string) []dockerTimelineEntry {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.loadLocked()
	return append([]dockerTimelineEntry{}, t.data[name]...)
}

// foldDockerRestartLoops turns a run of crash-then-start cycles (each crash
// within ten minutes of the one before, each start within the restart grace)
// into one restart-loop entry, once the run is long enough to be one.
func foldDockerRestartLoops(in []dockerTimelineEntry) []dockerTimelineEntry {
	out := []dockerTimelineEntry{}
	for i := 0; i < len(in); {
		j := i
		var cycles []dockerTimelineEntry
		for j+1 < len(in) && in[j].Kind == "crash" && in[j+1].Kind == "start" &&
			in[j+1].At-in[j].At <= dockerNotifyRestartGrace.Milliseconds() &&
			(len(cycles) == 0 || in[j].At-cycles[len(cycles)-1].At <= dockerNotifyLoopWindow.Milliseconds()) {
			cycles = append(cycles, in[j])
			j += 2
		}
		if len(cycles) >= dockerTimelineLoopMin {
			first, last := cycles[0], cycles[len(cycles)-1]
			minutes := (last.At - first.At) / time.Minute.Milliseconds()
			detail := fmt.Sprintf("%d times in %d min", len(cycles), minutes)
			if last.Detail != "" {
				detail += ", last " + last.Detail
			}
			out = append(out, dockerTimelineEntry{At: last.At, Kind: "restart-loop", Detail: detail, Count: len(cycles), First: first.At})
			i = j
			continue
		}
		out = append(out, in[i])
		i++
	}
	return out
}

// dockerTimelineFor is what the drawer shows: recorded events and updates,
// loops folded, newest first.
func dockerTimelineFor(name string) []dockerTimelineEntry {
	entries := foldDockerRestartLoops(dockerTimelines.forContainer(name))
	for _, u := range dockerUpdateHistoryFor(name) {
		short := func(id string) string { return shortImageID(id) }
		from, to := u.FromVersion, u.ToVersion
		if from == "" {
			from = short(u.FromImageID)
		}
		if to == "" {
			to = short(u.ToImageID)
		}
		entries = append(entries, dockerTimelineEntry{At: u.At, Kind: u.Kind, Detail: from + " → " + to})
	}
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].At > entries[j].At })
	if len(entries) > dockerTimelinePerContainer {
		entries = entries[:dockerTimelinePerContainer]
	}
	return entries
}

// DockerContainerTimelineHandler answers one container's timeline. Read-only
// and nothing secret in it, like the list.
func (h *Handlers) DockerContainerTimelineHandler(w http.ResponseWriter, r *http.Request) {
	if dockerLocalOnly(w, r) {
		return
	}
	_, c, ok := h.dockerTarget(w, r)
	if !ok {
		return
	}
	writeJSON(w, map[string]any{"entries": dockerTimelineFor(c.name())})
}

/* ── Recording, from the notifier's events ─────────────────────────────── */

// recordTimeline and recordDie are called by containerNotifier.event with its
// lock held; they only append, so they never wait on the notifier.
func (n *containerNotifier) recordTimeline(name string, w *containerWatch, action string, now time.Time) {
	if n.timeline == nil {
		return
	}
	add := func(kind string) {
		n.timeline.add(name, dockerTimelineEntry{At: now.UnixMilli(), Kind: kind})
	}
	switch {
	case action == "start" || action == "pause" || action == "unpause":
		add(action)
	case strings.HasPrefix(action, "health_status:"):
		state := strings.TrimSpace(strings.TrimPrefix(action, "health_status:"))
		if (state == "unhealthy" || state == "healthy") && state != w.lastHealth {
			// The first healthy of a container that was never unhealthy is
			// its healthcheck starting, not news.
			if state == "unhealthy" || w.lastHealth == "unhealthy" {
				add(state)
			}
			w.lastHealth = state
		}
	}
}

// recordDie writes a die down as what it was: stopped by nextDash, stopped by
// someone (a stop's kill came first), exited on its own with 0, or crashed.
func (n *containerNotifier) recordDie(name string, w *containerWatch, ev dockerEvent, now time.Time, deliberate bool) {
	if n.timeline == nil {
		return
	}
	code := ev.Actor.Attributes["exitCode"]
	e := dockerTimelineEntry{At: now.UnixMilli()}
	until, ours := n.expected[name]
	switch {
	case ours && !now.After(until):
		e.Kind, e.Detail = "stop", "by nextDash"
	case deliberate:
		e.Kind, e.Detail = "stop", exitDetail(code, false)
	case code == "0":
		e.Kind, e.Detail = "exit", exitDetail(code, false)
	default:
		e.Kind, e.Detail = "crash", exitDetail(code, !w.oomAt.IsZero() && now.Sub(w.oomAt) <= dockerNotifyExpectWindow)
	}
	n.timeline.add(name, e)
}
