package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"time"

	"github.com/gorilla/mux"
)

/*
Updates that were cut off halfway.

An update stops the container, renames it to <name>-nextdash-old-<unix seconds>,
creates the new one under the name and only then removes the old one
(docker_recreate.go). When nextDash itself stops in between -- the host
reboots, Watchtower replaces nextDash -- nothing comes back to finish or undo
it: the service is down under another name, or its old copy sits next to it.

At the start, and again once the daemon answers if it did not at first, the
containers are looked through for that exact name. Each one found is written
down on the timeline and offered in the bell, with the choice to put the old
container back or to finish the update. Nothing is changed until the person
picks one. An update this process is running right now holds the container's
lock (docker_actions.go) and is never reported.

Local host only: updates are refused on remote hosts.
*/

// dockerInterruptedName is exactly what dockerRecreateOn names the old
// container: the original name (a valid container name), "-nextdash-old-",
// and the unix seconds. A name that merely looks like it does not match.
var dockerInterruptedName = regexp.MustCompile(`^([a-zA-Z0-9][a-zA-Z0-9_.-]*)-nextdash-old-([0-9]{1,19})$`)

// The three states an interrupted update can be left in.
const (
	dockerInterruptedMissing  = "missing"  // the old one is renamed and nothing runs under the name
	dockerInterruptedStopped  = "stopped"  // the new one was made but does not run
	dockerInterruptedLeftover = "leftover" // the new one runs; the old one was not removed
)

// dockerInterruptedKind is the timeline entry an interrupted update leaves.
const dockerInterruptedKind = "update-interrupted"

type dockerInterrupted struct {
	Name     string `json:"name"` // the service's own name
	OldID    string `json:"oldId"`
	OldName  string `json:"oldName"`
	OldState string `json:"oldState"`
	At       int64  `json:"at"` // when the update renamed it, unix ms
	NewID    string `json:"newId,omitempty"`
	NewState string `json:"newState,omitempty"`
	Case     string `json:"case"`
}

func dockerStateRuns(state string) bool {
	return state == "running" || state == "paused" || state == "restarting"
}

// dockerInterruptedFrom finds the interrupted updates in a container list.
// busy says whether a lock key is held: an update running in this process
// holds its container's id and name, and is not reported.
func dockerInterruptedFrom(list []dockerContainerSummary, busy func(string) bool) []dockerInterrupted {
	byName := map[string]dockerContainerSummary{}
	for _, c := range list {
		byName[c.name()] = c
	}
	out := []dockerInterrupted{}
	for _, c := range list {
		m := dockerInterruptedName.FindStringSubmatch(c.name())
		if m == nil {
			continue
		}
		name := m[1]
		if busy(c.ID) || busy("name:"+name) {
			continue
		}
		secs, _ := strconv.ParseInt(m[2], 10, 64)
		item := dockerInterrupted{Name: name, OldID: c.ID, OldName: c.name(), OldState: c.State, At: secs * 1000}
		if next, ok := byName[name]; ok {
			item.NewID, item.NewState = next.ID, next.State
			item.Case = dockerInterruptedStopped
			if dockerStateRuns(next.State) {
				item.Case = dockerInterruptedLeftover
			}
		} else {
			item.Case = dockerInterruptedMissing
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].At != out[j].At {
			return out[i].At > out[j].At
		}
		return out[i].OldName < out[j].OldName
	})
	return out
}

func (h *Handlers) dockerHeld(key string) bool {
	_, held := h.dockerBusy.Load(key)
	return held
}

// dockerInterruptedScan lists the local containers and picks out the
// interrupted updates.
func (h *Handlers) dockerInterruptedScan(ctx context.Context, api *dockerAPI) ([]dockerInterrupted, error) {
	list, err := api.listContainers(ctx)
	if err != nil {
		return nil, err
	}
	return dockerInterruptedFrom(list, h.dockerHeld), nil
}

// recordDockerInterrupted writes one timeline line per interrupted update,
// once: a restart that finds the same container again adds nothing.
func recordDockerInterrupted(items []dockerInterrupted, now time.Time) {
	added := false
	for _, it := range items {
		seen := false
		for _, e := range dockerTimelines.forContainer(it.Name) {
			if e.Kind == dockerInterruptedKind && e.Detail == it.OldName {
				seen = true
				break
			}
		}
		if seen {
			continue
		}
		// When it was found, not when the update began: that may be longer ago
		// than the timeline keeps, and the line would be pruned at once.
		dockerTimelines.add(it.Name, dockerTimelineEntry{At: now.UnixMilli(), Kind: dockerInterruptedKind, Detail: it.OldName})
		added = true
	}
	if added {
		if err := dockerTimelines.flush(); err != nil {
			logWarn(logComponentMutate, "the container timeline could not be saved: %v", err)
		}
	}
}

// dockerInterruptedRetry is the pause between two looks while the daemon does
// not answer yet; a variable so a test does not wait it out.
var dockerInterruptedRetry = 30 * time.Second

// StartInterruptedUpdateScan looks once for interrupted updates, off the
// startup path, and keeps trying until the daemon answers.
func (h *Handlers) StartInterruptedUpdateScan(stop <-chan struct{}) {
	if demoMode() || dockerSocketPath() == "" {
		return
	}
	goBackground("interrupted update scan", func() {
		for {
			if h.scanInterruptedUpdatesOnce() {
				return
			}
			select {
			case <-stop:
				return
			case <-time.After(dockerInterruptedRetry):
			}
		}
	})
}

// scanInterruptedUpdatesOnce reports whether the daemon answered.
func (h *Handlers) scanInterruptedUpdatesOnce() bool {
	api, _ := newDockerAPI()
	if api == nil {
		return true // no socket: nothing will ever answer
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	items, err := h.dockerInterruptedScan(ctx, api)
	if err != nil {
		return false
	}
	for _, it := range items {
		logWarn(logComponentMutate, "the update of %s was interrupted (%s is still there, %s); it waits for a choice in the bell", it.Name, it.OldName, it.Case)
	}
	recordDockerInterrupted(items, time.Now())
	return true
}

// DockerInterruptedHandler answers GET /api/docker/interrupted: what the bell
// shows. Read-only, like the container list.
func (h *Handlers) DockerInterruptedHandler(w http.ResponseWriter, r *http.Request) {
	if dockerLocalOnly(w, r) {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	out := map[string]any{"items": []dockerInterrupted{}, "control": dockerControlEnabled()}
	if demoMode() {
		writeJSON(w, out)
		return
	}
	api, reason := newDockerAPI()
	if api == nil {
		out["reason"] = reason
		writeJSON(w, out)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	items, err := h.dockerInterruptedScan(ctx, api)
	if err != nil {
		out["reason"] = dockerDialReason(err)
		writeJSON(w, out)
		return
	}
	out["items"] = items
	writeJSON(w, out)
}

// DockerInterruptedActionHandler answers POST /api/docker/interrupted/{action}
// with {"id": the old container's id}:
//   - restore: remove the new container if one was made (it does not run), and
//     give the old one its name back and start it;
//   - finish: start the new container if it does not run, then remove the old
//     one (its volumes stay).
func (h *Handlers) DockerInterruptedActionHandler(w http.ResponseWriter, r *http.Request) {
	if dockerLocalOnly(w, r) {
		return
	}
	if demoMode() {
		http.Error(w, demoNotAvailable, http.StatusForbidden)
		return
	}
	if !dockerControlEnabled() {
		dockerRefuse(w, http.StatusForbidden, reasonDockerControlOff)
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	action := mux.Vars(r)["action"]
	if action != "restore" && action != "finish" {
		dockerRefuse(w, http.StatusNotFound, "unknown-action")
		return
	}
	var body struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil || body.ID == "" {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}
	api, reason := newDockerAPI()
	if api == nil {
		dockerRefuse(w, http.StatusServiceUnavailable, reason)
		return
	}
	api = api.forActions()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Minute)
	defer cancel()

	// Looked up again, by the exact id: only a container whose name is still
	// the pattern an update gives is ever touched.
	items, err := h.dockerInterruptedScan(ctx, api)
	if err != nil {
		writeDockerError(w, err)
		return
	}
	var it *dockerInterrupted
	for i := range items {
		if items[i].OldID == body.ID {
			it = &items[i]
			break
		}
	}
	if it == nil {
		dockerRefuse(w, http.StatusNotFound, "not-interrupted")
		return
	}
	releaseOld, ok := h.dockerLock(it.OldID)
	if !ok {
		dockerRefuse(w, http.StatusConflict, "busy")
		return
	}
	defer releaseOld()
	releaseName, ok := h.dockerLock("name:" + it.Name)
	if !ok {
		dockerRefuse(w, http.StatusConflict, "busy")
		return
	}
	defer releaseName()
	// Once more under the locks: the state read before them may have moved on.
	list, err := api.listContainers(ctx)
	if err != nil {
		writeDockerError(w, err)
		return
	}
	still := false
	for _, again := range dockerInterruptedFrom(list, func(string) bool { return false }) {
		if again == *it {
			still = true
			break
		}
	}
	if !still {
		dockerRefuse(w, http.StatusConflict, "changed")
		return
	}
	for _, n := range []string{it.Name, it.OldName} {
		dockerNotifications.expect(n, time.Now().Add(2*time.Minute))
		defer func(n string) { dockerNotifications.expect(n, time.Now().Add(dockerNotifyExpectWindow)) }(n)
	}

	switch action {
	case "restore":
		err = dockerInterruptedRestore(ctx, api, *it)
	case "finish":
		err = dockerInterruptedFinish(ctx, api, *it)
	}
	fields := map[string]any{"container": it.Name, "old": it.OldName, "case": it.Case, "ok": err == nil}
	logActivity(activityCategoryMutate, "docker.interrupted-"+action, fields, "docker interrupted update "+action+" "+it.Name)
	var refusal *dockerRefusalError
	if errors.As(err, &refusal) {
		dockerRefuse(w, refusal.Code, refusal.Reason)
		return
	}
	if err != nil {
		logWarn(logComponentMutate, "the interrupted update of %s could not be %s: %v", it.Name, map[string]string{"restore": "undone", "finish": "finished"}[action], err)
		writeDockerError(w, err)
		return
	}
	logInfo(logComponentMutate, "interrupted update of %s: %s", it.Name, map[string]string{"restore": "the previous container is back", "finish": "the previous container was removed"}[action])
	writeJSON(w, map[string]any{"ok": true, "name": it.Name})
}

// dockerInterruptedRestore puts the old container back under its name and
// starts it. A new container that runs is the finished update, not something
// to throw away: that case is refused.
func dockerInterruptedRestore(ctx context.Context, api *dockerAPI, it dockerInterrupted) error {
	if it.Case == dockerInterruptedLeftover {
		return &dockerRefusalError{Code: http.StatusConflict, Reason: "new-running"}
	}
	if it.NewID != "" {
		if err := api.remove(ctx, it.NewID); err != nil && !isDockerNotFound(err) {
			return err
		}
	}
	if err := api.post(ctx, "/containers/"+it.OldID+"/rename?name="+url.QueryEscape(it.Name), nil); err != nil {
		return err
	}
	if dockerStateRuns(it.OldState) {
		return nil
	}
	return api.post(ctx, "/containers/"+it.OldID+"/start", nil)
}

// dockerInterruptedConnect gives the new container the networks of the old one
// it does not have yet. Create attaches one and the update connects the rest
// after it, so one cut off in between has the first only.
func dockerInterruptedConnect(ctx context.Context, api *dockerAPI, it dockerInterrupted) error {
	old, err := api.inspectContainer(ctx, it.OldID)
	if err != nil {
		return err
	}
	var host struct{ NetworkMode string }
	_ = json.Unmarshal(old.raw.HostConfig, &host)
	if !dockerNetworkModeIsNetwork(host.NetworkMode) {
		return nil
	}
	now, err := api.inspectContainer(ctx, it.NewID)
	if err != nil {
		return err
	}
	for name, n := range old.NetworkSettings.Networks {
		if _, has := now.NetworkSettings.Networks[name]; has {
			continue
		}
		if err := api.post(ctx, "/networks/"+url.PathEscape(name)+"/connect", map[string]any{
			"Container":      it.NewID,
			"EndpointConfig": dockerEndpointConfig(n, it.OldID),
		}); err != nil {
			return err
		}
	}
	return nil
}

// dockerInterruptedFinish completes and starts the new container when it does
// not run, and removes the old one. With no new container there is nothing to finish.
func dockerInterruptedFinish(ctx context.Context, api *dockerAPI, it dockerInterrupted) error {
	if it.Case == dockerInterruptedMissing {
		return &dockerRefusalError{Code: http.StatusConflict, Reason: "no-new-container"}
	}
	if dockerStateRuns(it.OldState) {
		return &dockerRefusalError{Code: http.StatusConflict, Reason: "old-running"}
	}
	if it.Case == dockerInterruptedStopped {
		if err := dockerInterruptedConnect(ctx, api, it); err != nil {
			return err // the old one stays: it is the only record of them
		}
		if err := api.post(ctx, "/containers/"+it.NewID+"/start", nil); err != nil {
			return err
		}
	}
	if err := api.remove(ctx, it.OldID); err != nil && !isDockerNotFound(err) {
		return err
	}
	return nil
}
