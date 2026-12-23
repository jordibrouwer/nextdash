package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"reflect"
	"sort"
	"strings"
	"time"
)

/*
Pull and recreate, the way Watchtower does it.

Docker has no "update in place": a container is bound to the image it was made
from. So the old one is renamed out of the way, a new one is made under the
original name from the same Config and HostConfig with the new image, and only
once that one runs is the old one removed. Any failure before that point puts
the old container back under its name, running if it was running.

Config and HostConfig are sent back raw: a field this code does not know about
-- a device mapping, a ulimit, a GPU request -- survives because nothing here
ever decoded it. Labels ride along in Config, so Unraid keeps managing the
container; its own "update ready" flag only catches up when Unraid next checks.
*/

type dockerRecreateResult struct {
	Phase       string `json:"phase"` // done | already-current | rolled-back
	FailedStep  string `json:"failedStep,omitempty"`
	OldImageID  string `json:"oldImageId"`
	NewImageID  string `json:"newImageId"`
	ContainerID string `json:"containerId"`
	// WasRunning is whether the container ran when the recreate looked at it,
	// and so whether the new one was started: the auto-update watches only
	// that one, and a list taken an hour earlier cannot say.
	WasRunning bool `json:"-"`
}

// Network modes that are not a network: a container on the host's stack, on
// none, or sharing another container's namespace cannot be connected anywhere
// else, and create must be given no endpoint for them.
func dockerNetworkModeIsNetwork(mode string) bool {
	return mode != "host" && mode != "none" && !strings.HasPrefix(mode, "container:")
}

func (h *Handlers) dockerRecreate(ctx context.Context, api *dockerAPI, c dockerContainerSummary) (dockerRecreateResult, error) {
	res := dockerRecreateResult{OldImageID: c.ImageID, ContainerID: c.ID}
	dockerStep(ctx, "check", "start")
	in, err := api.inspectContainer(ctx, c.ID)
	if err != nil {
		dockerStep(ctx, "check", "fail")
		return res, err
	}
	if err := dockerRecreateRefusal(ctx, api, c, in); err != nil {
		dockerStep(ctx, "check", "fail")
		return res, err
	}
	dockerStep(ctx, "check", "done")
	res.OldImageID = in.Image
	ref := in.Config.Image
	dockerStep(ctx, "pull", "start")
	dockerLog(ctx, "pull %s", ref)
	if err := api.pullImage(ctx, ref); err != nil {
		res.FailedStep = "pull"
		dockerStep(ctx, "pull", "fail")
		return res, err
	}
	img, err := api.inspectImage(ctx, ref)
	if err != nil {
		res.FailedStep = "pull"
		dockerStep(ctx, "pull", "fail")
		return res, err
	}
	dockerStep(ctx, "pull", "done")
	res.NewImageID = img.ID
	dockerStep(ctx, "compare", "start")
	if img.ID == in.Image {
		dockerLog(ctx, "already runs %s", shortImageID(img.ID))
		dockerStep(ctx, "compare", "done")
		res.Phase = "already-current"
		return res, nil
	}
	dockerLog(ctx, "%s -> %s", shortImageID(in.Image), shortImageID(img.ID))
	dockerStep(ctx, "compare", "done")
	return h.dockerRecreateOn(ctx, api, c, in, ref, res)
}

// dockerRecreateRefusal is what makes a container unsafe to swap, checked
// before anything is pulled or stopped:
//   - made from an image id rather than a reference: there is nothing to pull;
//   - removed by the daemon once it stops (--rm): the stop would take it away
//     before the new one exists, and there would be nothing to go back to;
//   - another container runs in its network namespace (network_mode:
//     container:X, as a VPN container's clients do): they would be left
//     pointing at a container that no longer exists.
func dockerRecreateRefusal(ctx context.Context, api *dockerAPI, c dockerContainerSummary, in dockerInspect) error {
	if dockerIsImageID(in.Config.Image) {
		return &dockerRefusalError{Code: http.StatusConflict, Reason: "pinned-by-id"}
	}
	if in.HostConfig.AutoRemove {
		return &dockerRefusalError{Code: http.StatusConflict, Reason: "auto-remove"}
	}
	list, err := api.listContainers(ctx)
	if err != nil {
		return err
	}
	if users := dockerNetworkDependents(c, list); len(users) > 0 {
		return &dockerRefusalError{Code: http.StatusConflict, Reason: "network-shared", Containers: users}
	}
	return nil
}

// dockerIsImageID: "sha256:…", or the bare hex a container made from an id
// keeps, rather than a reference a registry knows.
func dockerIsImageID(ref string) bool {
	ref = strings.TrimPrefix(strings.TrimSpace(ref), "sha256:")
	return dockerHexID.MatchString(ref) && len(ref) >= 12 && !strings.Contains(ref, "/")
}

// dockerNetworkDependents names the containers that share c's network
// namespace. Docker keeps "container:" with the name or the id as given.
func dockerNetworkDependents(c dockerContainerSummary, list []dockerContainerSummary) []string {
	users := []string{}
	for _, other := range list {
		mode, ok := strings.CutPrefix(other.HostConfig.NetworkMode, "container:")
		if !ok || other.ID == c.ID || mode == "" {
			continue
		}
		if mode == c.name() || (len(mode) >= 12 && strings.HasPrefix(c.ID, mode)) {
			users = append(users, other.name())
		}
	}
	sort.Strings(users)
	return users
}

// dockerKeepAnonymousVolumes mounts the volumes the old container got from its
// image's VOLUME lines -- anonymous, named by Docker, not in HostConfig -- into
// the new one. A new container would otherwise get fresh, empty ones, and the
// data would sit in a volume nothing uses any more.
func dockerKeepAnonymousVolumes(in dockerInspect, hostConfig map[string]any) {
	covered := map[string]bool{}
	if binds, ok := hostConfig["Binds"].([]any); ok {
		for _, b := range binds {
			if s, ok := b.(string); ok {
				if parts := strings.Split(s, ":"); len(parts) >= 2 {
					covered[path.Clean(parts[1])] = true
				}
			}
		}
	}
	// An anonymous volume the client listed in HostConfig.Mounts -- compose's
	// `volumes: [/data]`, or --mount type=volume,dst=/data -- has no source
	// there; only the container's own mounts name it. Sent back without one,
	// Docker makes a new, empty volume.
	named := map[string]string{}
	for _, m := range in.Mounts {
		if m.Type == "volume" && m.Name != "" {
			named[path.Clean(m.Destination)] = m.Name
		}
	}
	mounts, _ := hostConfig["Mounts"].([]any)
	for _, m := range mounts {
		if mm, ok := m.(map[string]any); ok {
			if target, ok := mm["Target"].(string); ok {
				// "/config/" and "/config" are one place; Docker refuses it twice.
				target = path.Clean(target)
				covered[target] = true
				typ, _ := mm["Type"].(string)
				src, _ := mm["Source"].(string)
				if typ == "volume" && src == "" && named[target] != "" {
					mm["Source"] = named[target]
				}
			}
		}
	}
	for _, m := range in.Mounts {
		if m.Type != "volume" || m.Name == "" || covered[path.Clean(m.Destination)] {
			continue
		}
		mounts = append(mounts, map[string]any{"Type": "volume", "Source": m.Name, "Target": m.Destination, "ReadOnly": !m.RW})
		covered[path.Clean(m.Destination)] = true
	}
	if len(mounts) > 0 {
		hostConfig["Mounts"] = mounts
	}
}

// dockerRecreateOn swaps the container for a new one made from ref, which
// already names the image to run (pulled for an update, tagged back for a
// rollback): stop, rename out of the way, create, reconnect, start, remove.
func (h *Handlers) dockerRecreateOn(ctx context.Context, api *dockerAPI, c dockerContainerSummary, in dockerInspect,
	ref string, res dockerRecreateResult) (dockerRecreateResult, error) {
	var config map[string]any
	var hostConfig map[string]any
	if err := json.Unmarshal(in.raw.Config, &config); err != nil || config == nil {
		return res, fmt.Errorf("reading the container's configuration: %w", err)
	}
	if err := json.Unmarshal(in.raw.HostConfig, &hostConfig); err != nil || hostConfig == nil {
		return res, fmt.Errorf("reading the container's host configuration: %w", err)
	}

	dockerKeepAnonymousVolumes(in, hostConfig)

	name := c.name()
	// Running covers paused as well; either way the reader expects it back up.
	wasRunning := in.State.Running
	res.WasRunning = wasRunning
	if wasRunning {
		dockerStep(ctx, "stop", "start")
		if err := api.post(ctx, "/containers/"+c.ID+"/stop", nil); err != nil {
			res.FailedStep = "stop"
			dockerStep(ctx, "stop", "fail")
			return res, err
		}
		dockerStep(ctx, "stop", "done")
	} else {
		dockerStep(ctx, "stop", "skip")
	}
	oldName := fmt.Sprintf("%s-nextdash-old-%d", name, time.Now().Unix())
	dockerStep(ctx, "rename", "start")
	if err := api.post(ctx, "/containers/"+c.ID+"/rename?name="+url.QueryEscape(oldName), nil); err != nil {
		res.FailedStep = "rename"
		dockerStep(ctx, "rename", "fail")
		return h.dockerRollback(ctx, api, res, c.ID, "", "", wasRunning, err)
	}
	dockerLog(ctx, "renamed to %s", oldName)
	dockerStep(ctx, "rename", "done")

	// Docker folds the image's defaults into a container's Config when it is
	// created, and inspect hands them back merged. Sent back as they are, the
	// old image's Env, Cmd, Entrypoint, healthcheck and labels would override
	// the new image's own. What equals the old image's value is left out, so
	// the new image fills it in; what was set for the container stays.
	if imgConfig, err := api.inspectImageConfig(ctx, in.Image); err == nil && imgConfig != nil {
		dropImageDefaults(config, imgConfig)
		keepPublishedPortsExposed(config, hostConfig)
	}
	config["Image"] = ref
	// Docker defaults the hostname to the short id; carried over, the new
	// container would be named after the one it replaces.
	if host, _ := config["Hostname"].(string); len(c.ID) >= 12 && host == c.ID[:12] {
		delete(config, "Hostname")
	}
	// Another container's network (gluetun and other VPN clients): Docker
	// copies that container's hostname and domain into this one's config when
	// it starts, and a create that sends them back is refused with
	// "conflicting options: hostname and the network mode" -- every update
	// failed at "create" and rolled back.
	if mode, _ := hostConfig["NetworkMode"].(string); strings.HasPrefix(mode, "container:") {
		delete(config, "Hostname")
		delete(config, "Domainname")
	}
	body := dockerCreateBody{}
	for k, v := range config {
		body[k] = v
	}
	body["HostConfig"] = hostConfig

	// Create attaches one network; the rest are connected afterwards.
	networks := in.NetworkSettings.Networks
	mode, _ := hostConfig["NetworkMode"].(string)
	if mode == "" || mode == "default" {
		mode = "bridge"
	}
	joinable := dockerNetworkModeIsNetwork(mode)
	if n, ok := networks[mode]; ok && joinable {
		body["NetworkingConfig"] = map[string]any{"EndpointsConfig": map[string]any{
			mode: dockerEndpointConfig(n, c.ID),
		}}
	}

	dockerStep(ctx, "create", "start")
	newID, err := api.createContainer(ctx, name, body)
	if err != nil {
		res.FailedStep = "create"
		dockerStep(ctx, "create", "fail")
		return h.dockerRollback(ctx, api, res, c.ID, "", name, wasRunning, err)
	}
	dockerLog(ctx, "created %s", shortImageID(newID))
	dockerStep(ctx, "create", "done")
	dockerStep(ctx, "connect", "start")
	if joinable {
		for netName, n := range networks {
			if netName == mode {
				continue
			}
			payload := map[string]any{
				"Container":      newID,
				"EndpointConfig": dockerEndpointConfig(n, c.ID),
			}
			if err := api.post(ctx, "/networks/"+url.PathEscape(netName)+"/connect", payload); err != nil {
				res.FailedStep = "connect"
				dockerStep(ctx, "connect", "fail")
				return h.dockerRollback(ctx, api, res, c.ID, newID, name, wasRunning, err)
			}
			dockerLog(ctx, "connected to %s", netName)
		}
	}
	dockerStep(ctx, "connect", "done")
	if wasRunning {
		dockerStep(ctx, "start", "start")
		if err := api.post(ctx, "/containers/"+newID+"/start", nil); err != nil {
			res.FailedStep = "start"
			dockerStep(ctx, "start", "fail")
			return h.dockerRollback(ctx, api, res, c.ID, newID, name, wasRunning, err)
		}
		dockerStep(ctx, "start", "done")
	} else {
		dockerStep(ctx, "start", "skip")
	}
	dockerStep(ctx, "remove", "start")
	if err := api.remove(ctx, c.ID); err != nil {
		logWarn(logComponentMutate, "updated %s, but the previous container %s could not be removed: %v", name, oldName, err)
		dockerLog(ctx, "the previous container %s could not be removed: %v", oldName, err)
	}
	dockerStep(ctx, "remove", "done")
	logInfo(logComponentMutate, "recreated %s on %s", name, shortImageID(res.NewImageID))
	res.Phase = "done"
	res.ContainerID = newID
	return res, nil
}

// dropImageDefaults removes from a container's Config what it only has
// because its image had it. Env lines and labels go one by one; Cmd goes only
// with the Entrypoint, since an entrypoint set for the container keeps the
// command that came with it.
// keepPublishedPortsExposed puts back every port the container publishes. The
// daemon only binds a port that is in ExposedPorts, so a published port the
// old image happened to EXPOSE, dropped above as an image default, went
// unpublished if the new image no longer exposes it -- and the update still
// reported done.
func keepPublishedPortsExposed(config, hostConfig map[string]any) {
	bindings, _ := hostConfig["PortBindings"].(map[string]any)
	if len(bindings) == 0 {
		return
	}
	exposed, _ := config["ExposedPorts"].(map[string]any)
	if exposed == nil {
		exposed = map[string]any{}
	}
	for port := range bindings {
		if _, ok := exposed[port]; !ok {
			exposed[port] = map[string]any{}
		}
	}
	config["ExposedPorts"] = exposed
}

func dropImageDefaults(config, image map[string]any) {
	if env, ok := config["Env"].([]any); ok {
		fromImage := map[string]bool{}
		if imgEnv, ok := image["Env"].([]any); ok {
			for _, e := range imgEnv {
				if s, ok := e.(string); ok {
					fromImage[s] = true
				}
			}
		}
		kept := []any{}
		for _, e := range env {
			if s, ok := e.(string); !ok || !fromImage[s] {
				kept = append(kept, e)
			}
		}
		config["Env"] = kept
	}
	for _, field := range []string{"Labels", "ExposedPorts", "Volumes"} {
		own, _ := config[field].(map[string]any)
		img, _ := image[field].(map[string]any)
		for k, v := range img {
			if cv, ok := own[k]; ok && reflect.DeepEqual(cv, v) {
				delete(own, k)
			}
		}
	}
	for _, field := range []string{"WorkingDir", "User", "Healthcheck", "StopSignal", "Shell", "OnBuild"} {
		if cv, ok := config[field]; ok && reflect.DeepEqual(cv, image[field]) {
			delete(config, field)
		}
	}
	if reflect.DeepEqual(config["Entrypoint"], image["Entrypoint"]) {
		delete(config, "Entrypoint")
		if reflect.DeepEqual(config["Cmd"], image["Cmd"]) {
			delete(config, "Cmd")
		}
	}
}

// dockerEndpointConfig carries a network's aliases, links, driver options,
// fixed address and MAC over to the new container. Docker adds the short id
// to the aliases on its own; the old one is dropped so the new container does
// not answer to it.
func dockerEndpointConfig(n dockerEndpoint, oldID string) map[string]any {
	kept := []string{}
	for _, alias := range n.Aliases {
		if len(oldID) >= 12 && alias == oldID[:12] {
			continue
		}
		kept = append(kept, alias)
	}
	out := map[string]any{"Aliases": kept}
	if len(n.Links) > 0 {
		out["Links"] = n.Links
	}
	if len(n.DriverOpts) > 0 {
		out["DriverOpts"] = n.DriverOpts
	}
	if len(n.IPAMConfig) > 0 && string(n.IPAMConfig) != "null" {
		out["IPAMConfig"] = n.IPAMConfig
	}
	if n.MacAddress != "" {
		out["MacAddress"] = n.MacAddress
	}
	return out
}

func shortImageID(id string) string {
	id = strings.TrimPrefix(id, "sha256:")
	if len(id) > 12 {
		return id[:12]
	}
	return id
}

// dockerRollbackTimeout is how long putting the old container back may take:
// a remove, a rename and a start.
const dockerRollbackTimeout = 2 * time.Minute

// isDockerNotFound reports a 404 from the daemon.
func isDockerNotFound(err error) bool {
	var apiErr *dockerAPIError
	return errors.As(err, &apiErr) && apiErr.Status == http.StatusNotFound
}

// dockerRollback removes the half-made new container and puts the old one
// back. A rollback that works is not an error: the reader's service runs as
// before, and the result names the step that failed.
func (h *Handlers) dockerRollback(ctx context.Context, api *dockerAPI, res dockerRecreateResult,
	oldID, newID, name string, wasRunning bool, cause error) (dockerRecreateResult, error) {
	logWarn(logComponentMutate, "the update of %s failed at %s (%v); restoring the previous container", name, res.FailedStep, cause)
	dockerLog(ctx, "%s failed: %v", res.FailedStep, cause)
	dockerStep(ctx, "restore", "start")
	// Time of its own: the update's budget may be what ran out, and a
	// rollback that fails on it leaves the old container stopped and renamed.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), dockerRollbackTimeout)
	defer cancel()
	// Already gone -- removed from another tab -- is what this wanted.
	removeNew := func() error {
		if err := api.remove(ctx, newID); err != nil && !isDockerNotFound(err) {
			return err
		}
		return nil
	}
	if newID != "" {
		if err := removeNew(); err != nil {
			// Force it: the new container may be half-started.
			_ = api.post(ctx, "/containers/"+newID+"/stop", nil)
			if err := removeNew(); err != nil {
				dockerStep(ctx, "restore", "fail")
				return res, fmt.Errorf("the update failed at %s and the new container could not be removed: %w", res.FailedStep, err)
			}
		}
	}
	if err := h.dockerRestore(ctx, api, oldID, name, wasRunning); err != nil {
		dockerStep(ctx, "restore", "fail")
		return res, fmt.Errorf("the update failed at %s and the previous container could not be restored: %w", res.FailedStep, err)
	}
	dockerStep(ctx, "restore", "done")
	res.Phase = "rolled-back"
	res.ContainerID = oldID
	return res, nil
}

func (h *Handlers) dockerRestore(ctx context.Context, api *dockerAPI, oldID, name string, wasRunning bool) error {
	if name != "" {
		if err := api.post(ctx, "/containers/"+oldID+"/rename?name="+url.QueryEscape(name), nil); err != nil {
			return err
		}
	}
	if wasRunning {
		return api.post(ctx, "/containers/"+oldID+"/start", nil)
	}
	return nil
}
