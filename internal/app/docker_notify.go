package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

/*
Notices about containers: one stopped unexpectedly, keeps restarting, or turned
unhealthy -- and, for each of those that was told, that it recovered.

The daemon's event stream says what happened as it happens, which a poll of the
list cannot: a crash the restart policy fixes within seconds never shows in a
list read every half minute, and a list cannot tell a crash from a stop someone
asked for. Docker's own stop sends kill, then die, then stop; a crash sends die
alone. So a die counts only when no kill or stop came just before it and no
action of nextDash's own was running on that container.

A die is not told at once: a restart policy may bring the container straight
back, and then it is one cycle of a possible loop rather than a stop. Three
such cycles in ten minutes are a loop, told once; ten quiet minutes end it.

The decisions live in containerNotifier, a state machine fed events and a
clock, so they are tested without a daemon. Notices go where the Health
monitors' alerts go -- the webhook and its presets -- and to browser push under
their own category.
*/

const (
	dockerNotifyExpectWindow = 10 * time.Second // an own action ending this close before a die makes it deliberate
	dockerNotifyStopWindow   = 5 * time.Minute  // a stop's kill this close before a die makes it deliberate: grace periods run long
	// A start this soon after a die makes it a restart, not a stop. Docker's
	// restart backoff doubles from 100 ms up to one minute (moby's
	// restartmanager), so the grace has to outlast that wait, or a crash loop
	// past its tenth cycle is told as a stop and a start every minute.
	dockerNotifyRestartGrace = 75 * time.Second
	dockerNotifyLoopWindow   = 10 * time.Minute
	dockerNotifyLoopCount    = 3
	dockerNotifyTickEvery    = 5 * time.Second
)

// dockerEvent is one line of GET /events.
type dockerEvent struct {
	Type   string `json:"Type"`
	Action string `json:"Action"`
	Actor  struct {
		ID         string            `json:"ID"`
		Attributes map[string]string `json:"Attributes"`
	} `json:"Actor"`
}

type containerWatch struct {
	lastKill   time.Time
	stoppedAt  time.Time // the last stop event; a start does not clear it
	oomAt      time.Time
	dieAt      time.Time // a die not yet explained by a start
	dieCode    string
	dieOOM     bool
	cycles     []time.Time // dies followed by a start, within the loop window
	lastCycle  time.Time
	lastCode   string
	id         string
	toldStop   bool
	toldLoop   bool
	toldHealth bool
	lastHealth string // for the timeline: only a change is written down
	down       bool   // died or gone, and not started since
}

type containerNotifier struct {
	mu       sync.Mutex
	watch    map[string]*containerWatch
	expected map[string]time.Time // until when a die is nextDash's own doing
	timeline *dockerTimeline      // what happened, whatever the notices say (docker_timeline.go)
	ended    []string             // open alerts that ended with nothing to say
}

func newContainerNotifier() *containerNotifier {
	return &containerNotifier{watch: map[string]*containerWatch{}, expected: map[string]time.Time{}}
}

// dockerNotifications is the one notifier the watcher and the actions share.
var dockerNotifications = func() *containerNotifier {
	n := newContainerNotifier()
	n.timeline = dockerTimelines
	return n
}()

// expect marks a container nextDash is stopping, restarting or replacing,
// until the given time.
func (n *containerNotifier) expect(name string, until time.Time) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.expected[name] = until
}

// expectedUntil is the mark expect last set for name; zero when there is none.
func (n *containerNotifier) expectedUntil(name string) time.Time {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.expected[name]
}

// stoppedSince reports whether someone stopped (or restarted) the container
// after t, outside nextDash's own action window. A crash sends a die without a
// stop, so it does not count.
func (n *containerNotifier) stoppedSince(name string, t time.Time) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	w := n.watch[name]
	if w == nil || !w.stoppedAt.After(t) {
		return false
	}
	return w.stoppedAt.After(n.expected[name])
}

// dockerStopSignal: a kill that ends the container -- the SIGTERM of a stop,
// the SIGKILL after its grace period -- rather than a HUP asking it to reload.
func dockerStopSignal(sig string) bool {
	switch strings.TrimPrefix(strings.ToUpper(sig), "SIG") {
	case "", "15", "TERM", "9", "KILL":
		return true
	}
	return false
}

func (n *containerNotifier) get(name string) *containerWatch {
	w := n.watch[name]
	if w == nil {
		w = &containerWatch{}
		n.watch[name] = w
	}
	return w
}

func containerNotice(event, name, title, detail string, now time.Time) monitorNotification {
	status := "offline"
	if event == "up" {
		status = "online"
	}
	return monitorNotification{Event: event, Name: name, Status: status, Error: detail, At: now.UnixMilli(),
		Title: title, Source: "container"}
}

func exitDetail(code string, oom bool) string {
	detail := ""
	if code != "" {
		detail = "exit code " + code
	}
	if oom {
		if detail != "" {
			return "out of memory (" + detail + ")"
		}
		return "out of memory"
	}
	return detail
}

// event feeds one daemon event in; allowed says whether a container may raise
// notices at all (the switch, muted, hidden, nextDash's own).
func (n *containerNotifier) event(ev dockerEvent, now time.Time, allowed func(name, id string) bool) []monitorNotification {
	if ev.Type != "" && ev.Type != "container" {
		return nil
	}
	name := ev.Actor.Attributes["name"]
	if name == "" {
		return nil
	}
	// nextDash's own disk-measuring containers: du exits 1 when a file vanishes
	// mid-scan, which was recorded as a crash of a container the reader never
	// sees, and gave each run its own timeline key for 30 days.
	if dockerIsOwnHelper(ev.Actor.Attributes) {
		return nil
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	w := n.get(name)
	w.id = ev.Actor.ID
	ok := allowed(name, ev.Actor.ID)
	var out []monitorNotification

	switch action := ev.Action; {
	case action == "stop" || (action == "kill" && dockerStopSignal(ev.Actor.Attributes["signal"])):
		w.lastKill = now
		if action == "stop" {
			w.stoppedAt = now
			// Every stop ends with this event, after its die. A die it follows
			// closely was the stop's, whatever signal the image stops with
			// (STOPSIGNAL SIGINT exits 130, not a crash).
			if !w.dieAt.IsZero() && now.Sub(w.dieAt) <= dockerNotifyExpectWindow {
				if n.timeline != nil {
					n.timeline.relabel(name, w.dieAt.UnixMilli(), "crash", "stop")
				}
				w.dieAt = time.Time{}
			}
		}
	case action == "oom":
		w.oomAt = now
	case action == "die":
		w.down = true
		deliberate := now.Sub(w.lastKill) <= dockerNotifyStopWindow
		if until, ok := n.expected[name]; ok && !now.After(until) {
			deliberate = true
		}
		n.recordDie(name, w, ev, now, deliberate)
		if deliberate {
			w.dieAt = time.Time{}
			return nil
		}
		w.dieAt = now
		w.dieCode = ev.Actor.Attributes["exitCode"]
		w.dieOOM = !w.oomAt.IsZero() && now.Sub(w.oomAt) <= dockerNotifyExpectWindow
	case action == "pause" || action == "unpause":
		n.recordTimeline(name, w, action, now)
	case action == "start":
		w.down = false
		n.recordTimeline(name, w, action, now)
		// The stop is over; a die from here on is not part of it.
		w.lastKill = time.Time{}
		if w.toldStop {
			w.toldStop = false
			if ok {
				out = append(out, containerNotice("up", name, name+" is running again", "", now))
			}
		}
		if !w.dieAt.IsZero() && now.Sub(w.dieAt) <= dockerNotifyRestartGrace {
			// One cycle of crash and restart.
			w.cycles = append(w.cycles, w.dieAt)
			w.lastCycle, w.lastCode = w.dieAt, w.dieCode
			kept := w.cycles[:0]
			for _, t := range w.cycles {
				if now.Sub(t) <= dockerNotifyLoopWindow {
					kept = append(kept, t)
				}
			}
			w.cycles = kept
			if !w.toldLoop && len(w.cycles) >= dockerNotifyLoopCount && ok {
				w.toldLoop = true
				out = append(out, containerNotice("down", name, name+" keeps restarting",
					fmt.Sprintf("restarted %d times in 10 minutes (last %s)", len(w.cycles), exitDetail(w.dieCode, w.dieOOM)), now))
			}
		}
		w.dieAt = time.Time{}
	case strings.HasPrefix(action, "health_status:"):
		n.recordTimeline(name, w, action, now)
		switch strings.TrimSpace(strings.TrimPrefix(action, "health_status:")) {
		case "unhealthy":
			if !w.toldHealth && ok {
				w.toldHealth = true
				out = append(out, containerNotice("down", name, name+" is unhealthy", "its healthcheck is failing", now))
			}
		case "healthy":
			if w.toldHealth {
				w.toldHealth = false
				if ok {
					out = append(out, containerNotice("up", name, name+" is healthy again", "", now))
				}
			}
		}
	case action == "destroy":
		// A recreate keeps the name: the new container's start or healthy has
		// to close what the old one announced, or its open alert is reminded
		// about while it runs fine.
		if !w.toldStop && !w.toldLoop && !w.toldHealth {
			delete(n.watch, name)
		}
	}
	return out
}

// reconcile settles what a dropped event stream left open. A container that
// started while no one listened never sent its start or healthy to us, and
// the next real crash would be swallowed as "already told". The listed
// containers are fed through event() as the events they stand for, so the
// notice text and state changes stay in one place.
func (n *containerNotifier) reconcile(list []dockerContainerSummary, now time.Time, allowed func(name, id string) bool) []monitorNotification {
	var out []monitorNotification
	// A die or a start in the gap was not heard: the list says what runs.
	running := map[string]bool{}
	for _, c := range list {
		running[c.name()] = c.State == "running" || c.State == "restarting"
	}
	n.mu.Lock()
	for name, w := range n.watch {
		w.down = !running[name]
	}
	n.mu.Unlock()
	for _, c := range list {
		name := c.name()
		if name == "" || c.State != "running" || dockerIsOwnHelper(c.Labels) {
			continue
		}
		n.mu.Lock()
		w := n.watch[name]
		if w != nil {
			// It runs, so the start that answers a waiting die was in the gap.
			w.dieAt = time.Time{}
		}
		told, toldHealth := w != nil && w.toldStop, w != nil && w.toldHealth
		n.mu.Unlock()
		feed := func(action string) {
			var ev dockerEvent
			ev.Type, ev.Action = "container", action
			ev.Actor.ID = c.ID
			ev.Actor.Attributes = map[string]string{"name": name}
			out = append(out, n.event(ev, now, allowed)...)
		}
		if told {
			feed("start")
		}
		if toldHealth && strings.Contains(c.Status, "(healthy)") {
			feed("health_status: healthy")
		}
	}
	return out
}

// tick settles what only time can: a die that no start followed, and a loop
// that has gone quiet.
func (n *containerNotifier) tick(now time.Time, allowed func(name, id string) bool) []monitorNotification {
	n.mu.Lock()
	defer n.mu.Unlock()
	var out []monitorNotification
	for name, w := range n.watch {
		ok := allowed(name, w.id)
		if !w.dieAt.IsZero() && now.Sub(w.dieAt) > dockerNotifyRestartGrace {
			// Exit 0 is a container that finished its work: a one-shot job,
			// not a crash. Only a loop of them is told.
			finished := w.dieCode == "0" && !w.dieOOM
			if ok && !w.toldStop && !finished {
				w.toldStop = true
				out = append(out, containerNotice("down", name, name+" stopped unexpectedly", exitDetail(w.dieCode, w.dieOOM), now))
			}
			w.dieAt = time.Time{}
		}
		if w.toldHealth && w.down && w.dieAt.IsZero() && !w.toldStop && !w.toldLoop && now.Sub(w.lastKill) > dockerNotifyRestartGrace {
			// Stopped by hand while unhealthy: close without a word, or its
			// reminders go on about a container that is meant to be down.
			w.toldHealth = false
			n.ended = append(n.ended, noticeKey(noticeSourceContainer, monitorNotification{Name: name}))
		}
		if w.toldLoop && w.dieAt.IsZero() && !w.toldStop && now.Sub(w.lastCycle) >= dockerNotifyLoopWindow {
			w.toldLoop = false
			w.cycles = nil
			switch {
			case w.down:
				// Stopped or removed, so not stable: close without a word.
				w.toldHealth = false
				n.ended = append(n.ended, noticeKey(noticeSourceContainer, monitorNotification{Name: name}))
			case ok:
				out = append(out, containerNotice("up", name, name+" is stable again", "running for 10 minutes without a restart", now))
			}
		}
	}
	for name, until := range n.expected {
		if now.After(until) {
			delete(n.expected, name)
		}
	}
	return out
}

// takeEnded hands over the open alerts tick closed silently.
func (n *containerNotifier) takeEnded() []string {
	n.mu.Lock()
	defer n.mu.Unlock()
	ended := n.ended
	n.ended = nil
	return ended
}

/* ── Where notices go ──────────────────────────────────────────────────── */

// dockerNotifyAllowed: the switch is on, and the container is not muted,
// hidden, or nextDash itself.
func (h *Handlers) dockerNotifyAllowed(name, id string) bool {
	settings := h.store.GetSettings()
	if !settings.DockerNotify {
		return false
	}
	for _, muted := range settings.DockerNotifyMuted {
		if muted == name {
			return false
		}
	}
	if dockerHiddenSet()[name] {
		return false
	}
	return id == "" || !isDockerSelf(id, dockerSelfID())
}

func (h *Handlers) dispatchContainerNotices(ctx context.Context, notices []monitorNotification) {
	// The switch and the mute list are checked here too, not only where a
	// notice is made: the automatic update and its rollback send theirs
	// straight here, and they went out with the switch off or the container
	// muted.
	allowed := make([]monitorNotification, 0, len(notices))
	for _, n := range notices {
		if h.dockerNotifyAllowed(n.Name, "") {
			allowed = append(allowed, n)
		}
	}
	notices = allowed
	if len(notices) == 0 {
		return
	}
	for _, n := range notices {
		logActivity(activityCategoryMutate, "docker.notice", map[string]any{"container": n.Name, "event": n.Event},
			n.Title+notifyDetailSuffix(n.Error))
	}
	h.trackOpenAlerts(noticeSourceContainer, notices)
	notices = h.quietGate(noticeSourceContainer, notices, collapseContainerNotices)
	if len(notices) == 0 {
		return
	}
	settings := h.store.GetSettings()
	if settings.PushNotifyEnabled && settings.PushNotifyContainers {
		for _, n := range notices {
			h.sendWebPushNotification(ctx, webPushMessage{
				Title: n.Title, Body: n.Error, Kind: "container",
				// One tag per container, so its recovery replaces its alert.
				Tag: "nextdash-container-" + n.Name, URL: "/#docker/" + url.PathEscape(n.Name),
				At: n.At, Renotify: n.Event == "down",
			})
		}
	}
	h.postMonitorTarget(ctx, collapseContainerNotices(notices))
}

// collapseContainerNotices is Health's digest for containers: four or more of
// one event in one go -- a database down takes what depends on it along --
// become one message, so a chat channel is not flooded or rate-limited.
// Browser push keeps one per container, each replacing that container's last.
func collapseContainerNotices(notices []monitorNotification) []monitorNotification {
	if len(notices) < monitorDigestThreshold {
		return notices
	}
	event := notices[0].Event
	names := make([]string, 0, len(notices))
	for _, n := range notices {
		if n.Event != event {
			return notices
		}
		names = append(names, n.Name)
	}
	summary := strings.Join(names[:3], ", ")
	if rest := len(names) - 3; rest > 0 {
		summary += fmt.Sprintf(" and %d more", rest)
	}
	title := fmt.Sprintf("%d containers need attention", len(notices))
	if event == "up" {
		title = fmt.Sprintf("%d containers recovered", len(notices))
	}
	return []monitorNotification{containerNotice(event, "", title, summary, time.UnixMilli(notices[0].At))}
}

func notifyDetailSuffix(detail string) string {
	if detail == "" {
		return ""
	}
	return " (" + detail + ")"
}

/* ── The watcher ───────────────────────────────────────────────────────── */

// streamEvents follows GET /events for containers until the stream ends.
func (d *dockerAPI) streamEvents(ctx context.Context, fn func(dockerEvent)) error {
	filters, _ := json.Marshal(map[string][]string{"type": {"container"}})
	resp, err := d.forActions().do(ctx, http.MethodGet, "/events?filters="+url.QueryEscape(string(filters)), nil)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	dec := json.NewDecoder(resp.Body)
	for {
		var ev dockerEvent
		if err := dec.Decode(&ev); err != nil {
			return err
		}
		fn(ev)
	}
}

// watchDockerEventsOnce is one connection: events in, notices out, with the
// clock ticking beside it, until the stream or ctx ends.
func (h *Handlers) watchDockerEventsOnce(ctx context.Context, api *dockerAPI, n *containerNotifier) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		t := time.NewTicker(dockerNotifyTickEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-t.C:
				h.dispatchContainerNotices(ctx, n.tick(now, h.dockerNotifyAllowed))
				h.closeOpenAlerts(n.takeEnded())
				if n.timeline != nil {
					if err := n.timeline.flush(); err != nil {
						logWarn(logComponentMutate, "the container timeline could not be saved: %v", err)
					}
				}
			}
		}
	}()
	// Events from a gap are gone (no since=: a replay would tell old crashes
	// again), so look at what runs now before following the stream.
	if list, err := api.listContainers(ctx); err == nil {
		h.dispatchContainerNotices(ctx, n.reconcile(list, time.Now(), h.dockerNotifyAllowed))
	}
	return api.streamEvents(ctx, func(ev dockerEvent) {
		h.dispatchContainerNotices(ctx, n.event(ev, time.Now(), h.dockerNotifyAllowed))
		h.publishDockerChange(ev)
	})
}

// dockerEventChangesState is whether a daemon event is a container's state
// moving: it appeared, started, stopped, died, paused, went away, was renamed,
// or its healthcheck changed its mind. exec, attach, resize and the like are
// not, and neither are nextDash's own throwaway helpers.
func dockerEventChangesState(ev dockerEvent) bool {
	if ev.Type != "" && ev.Type != "container" {
		return false
	}
	if ev.Actor.Attributes["name"] == "" || dockerIsOwnHelper(ev.Actor.Attributes) {
		return false
	}
	switch ev.Action {
	case "create", "start", "stop", "die", "pause", "unpause", "destroy", "rename", "oom", "restart":
		return true
	}
	return strings.HasPrefix(ev.Action, "health_status")
}

// publishDockerChange pings the live channel's "docker" event for a state
// change. Like "health" it carries nothing and folds into one delivery per
// window, so a stack coming up is one refetch. This is the local daemon's
// stream; another host's containers are polled.
func (h *Handlers) publishDockerChange(ev dockerEvent) {
	if h == nil || !dockerEventChangesState(ev) {
		return
	}
	h.live.Publish("docker")
}

// StartDockerNotifier keeps one event stream open while there is a socket,
// reconnecting with a growing pause when the daemon goes away.
func (h *Handlers) StartDockerNotifier(stop <-chan struct{}) {
	goBackground("container events", func() {
		// What came in since the last tick is not lost with the process.
		defer func() {
			if err := dockerTimelines.flush(); err != nil {
				logWarn(logComponentMutate, "the container timeline could not be saved: %v", err)
			}
		}()
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() {
			<-stop
			cancel()
		}()
		backoff := 2 * time.Second
		swept := false
		for ctx.Err() == nil {
			api, _ := newDockerAPI()
			if api == nil {
				backoff = time.Minute
			} else {
				if !swept {
					// Once per start: finished compose helpers of any stack, which no
					// list shows and no later run of that stack may ever come back to.
					swept = true
					composeSweepAll(ctx, api)
				}
				started := time.Now()
				err := h.watchDockerEventsOnce(ctx, api, dockerNotifications)
				if ctx.Err() != nil {
					return
				}
				if time.Since(started) > time.Minute {
					backoff = 2 * time.Second
				}
				logWarn(logComponentMutate, "the container event stream ended (%v); reconnecting in %s", err, backoff)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < time.Minute {
				backoff *= 2
			}
		}
	})
}
