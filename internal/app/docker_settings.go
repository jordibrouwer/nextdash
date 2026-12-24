package app

import (
	"encoding/json"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
)

/*
The settings on Config -> Containers, and the one secret among them.

Most are plain fields on Settings and are normalised here to the values the
page offers, so a hand-edited settings file cannot ask the view to poll every
millisecond or the daemon for a million log lines.

The GitHub token is kept apart, in docker-secrets.json at 0600, the way
health-credentials.json is: it is a credential, and a settings file travels to
places a credential should not. A backup carries it only while "leave out
credentials" is off, like the other secrets (see dataFiles in backup.go).
*/

var dockerRefreshChoices = map[int]bool{2: true, 5: true, 10: true, 30: true}
var dockerLogLineChoices = map[int]bool{100: true, 200: true, 500: true, 1000: true}

const (
	dockerMaxHidden        = 1000
	dockerMaxHiddenNameLen = 128
)

func normalizeDockerSettings(s *Settings) {
	if !dockerRefreshChoices[s.DockerRefreshSeconds] {
		s.DockerRefreshSeconds = 5
	}
	if !dockerLogLineChoices[s.DockerLogLines] {
		s.DockerLogLines = 200
	}
	if !dockerCPUAlertChoices[s.DockerCPUAlertPercent] {
		s.DockerCPUAlertPercent = 90
	}
	if !dockerMemAlertChoices[s.DockerMemAlertPercent] {
		s.DockerMemAlertPercent = 90
	}
	if !dockerUsageMinutesChoices[s.DockerUsageAlertMinutes] {
		s.DockerUsageAlertMinutes = 10
	}
	switch s.DockerViewKeyLegend {
	case "above", "below", "off":
	default:
		s.DockerViewKeyLegend = "below"
	}
	s.DockerHiddenContainers = normalizeDockerNameList(s.DockerHiddenContainers)
	s.DockerNotifyMuted = normalizeDockerNameList(s.DockerNotifyMuted)
	s.DockerAutoUpdate = normalizeDockerNameList(s.DockerAutoUpdate)
	// 3 to 5 at night until chosen; a stored 0/0 is no window, so both zero
	// reads as never set.
	if s.DockerAutoUpdateFrom == 0 && s.DockerAutoUpdateTo == 0 {
		s.DockerAutoUpdateFrom, s.DockerAutoUpdateTo = 3, 5
	}
	if !dockerAutoHourChoices[s.DockerAutoUpdateFrom] {
		s.DockerAutoUpdateFrom = 3
	}
	if !dockerAutoHourChoices[s.DockerAutoUpdateTo] {
		s.DockerAutoUpdateTo = 5
	}
	// The same hour twice is an empty window: stored as it was, opted-in
	// containers were never updated and nothing said so. Two hours from the
	// start, like the default.
	if s.DockerAutoUpdateFrom == s.DockerAutoUpdateTo {
		s.DockerAutoUpdateTo = (s.DockerAutoUpdateFrom + 2) % 24
	}
	s.DockerWebUIs = normalizeDockerWebUIs(s.DockerWebUIs)
	s.DockerBookmarkLinks = normalizeDockerBookmarkLinks(s.DockerBookmarkLinks)
	s.DockerContainerIcons = normalizeDockerContainerIcons(s.DockerContainerIcons)
	s.DockerHostAddress = normalizeDockerHostAddress(s.DockerHostAddress)
	s.DiscoveryIgnored = normalizeDockerNameList(s.DiscoveryIgnored)
	if len(s.DiscoveryIgnored) == 0 {
		s.DiscoveryIgnored = nil
	}
	// Empty asks too, but sent as "ask": the browser compares the value with
	// its default, and an empty one showed Reset panel on a fresh install.
	switch s.DiscoveryNewApps {
	case "add", "inbox", "ask":
	default:
		s.DiscoveryNewApps = "ask"
	}
	s.DockerHostSeen = normalizeDockerHostAddress(s.DockerHostSeen)
}

// normalizeDockerNameList trims, de-duplicates and caps a list of container
// names, the hidden list and the muted list alike.
func normalizeDockerNameList(names []string) []string {
	seen := map[string]bool{}
	kept := []string{}
	for _, raw := range names {
		name := strings.TrimPrefix(strings.TrimSpace(raw), "/")
		if name == "" || len(name) > dockerMaxHiddenNameLen || seen[name] {
			continue
		}
		seen[name] = true
		kept = append(kept, name)
		if len(kept) == dockerMaxHidden {
			break
		}
	}
	return kept
}

// normalizeDockerHostAddress keeps a bare host -- a name or an IP, an IPv6
// one in brackets -- and drops anything with a scheme, port or path: the
// links put their own scheme and port around it.
func normalizeDockerHostAddress(raw string) string {
	host := strings.TrimSpace(raw)
	if host == "" || len(host) > 253 {
		return ""
	}
	if ip := net.ParseIP(strings.Trim(host, "[]")); ip != nil {
		if ip.To4() != nil {
			return ip.String()
		}
		return "[" + ip.String() + "]"
	}
	if !dockerHostName.MatchString(host) {
		return ""
	}
	return host
}

var dockerHostName = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$`)

const dockerMaxWebUILen = 2048

// dockerBookmarkLinkName splits a stored key into host and container name: a
// bare name is this host's, "<hostId>::<name>" another host's. A key with a
// prefix that is no host id is not a key at all (a container name cannot
// contain a colon), and ok is false.
func dockerBookmarkLinkName(key string) (host, name string, ok bool) {
	key = strings.TrimSpace(key)
	prefix, rest, found := strings.Cut(key, "::")
	if !found {
		name = strings.TrimPrefix(key, "/")
		return "", name, name != ""
	}
	if !dockerHostIDRe.MatchString(prefix) {
		return "", "", false
	}
	name = strings.TrimPrefix(rest, "/")
	return prefix, name, name != "" && !strings.Contains(name, ":")
}

// normalizeDockerBookmarkLinks keeps "-" (no bookmark) and "<pageId>::<url>"
// with a web address, per container: by bare name for this host, by
// "<hostId>::<name>" for a container on another one.
func normalizeDockerBookmarkLinks(in map[string]string) map[string]string {
	out := map[string]string{}
	// In a fixed order, so the cap below always keeps the same ones.
	for _, rawName := range slices.Sorted(maps.Keys(in)) {
		rawLink := in[rawName]
		host, name, keyOK := dockerBookmarkLinkName(rawName)
		link := strings.TrimSpace(rawLink)
		if !keyOK || len(name) > dockerMaxHiddenNameLen || link == "" || len(link) > dockerMaxWebUILen {
			continue
		}
		if link != "-" {
			page, address, ok := strings.Cut(link, "::")
			if _, err := strconv.Atoi(page); !ok || err != nil {
				continue
			}
			parsed, err := url.Parse(address)
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
				continue
			}
		}
		out[dockerBookmarkLinkKey(host, name)] = link
		if len(out) == dockerMaxHidden {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// normalizeDockerContainerIcons keeps "letter" and bare icon file names, per
// container name.
func normalizeDockerContainerIcons(in map[string]string) map[string]string {
	out := map[string]string{}
	// In a fixed order, so the cap below always keeps the same ones.
	for _, rawName := range slices.Sorted(maps.Keys(in)) {
		rawIcon := in[rawName]
		name := strings.TrimPrefix(strings.TrimSpace(rawName), "/")
		icon := strings.TrimSpace(rawIcon)
		if name == "" || len(name) > dockerMaxHiddenNameLen {
			continue
		}
		if icon != dockerIconLetter {
			icon = sanitizeBookmarkIcon(icon)
			// A bare word is not a file: a name the picker wrote always has
			// an extension.
			if icon == "" || !strings.Contains(icon, ".") {
				continue
			}
		}
		out[name] = icon
		if len(out) == dockerMaxHidden {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

const dockerIconLetter = "letter"

// normalizeDockerWebUIs keeps only web addresses. [IP] is Unraid's stand-in
// for the host the dashboard was opened on, so it is allowed where a host goes.
func normalizeDockerWebUIs(in map[string]string) map[string]string {
	out := map[string]string{}
	// In a fixed order, so the cap below always keeps the same ones.
	for _, rawName := range slices.Sorted(maps.Keys(in)) {
		rawURL := in[rawName]
		name := strings.TrimPrefix(strings.TrimSpace(rawName), "/")
		link := strings.TrimSpace(rawURL)
		if name == "" || len(name) > dockerMaxHiddenNameLen || link == "" || len(link) > dockerMaxWebUILen {
			continue
		}
		parsed, err := url.Parse(strings.ReplaceAll(link, "[IP]", "host"))
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			continue
		}
		out[name] = link
		if len(out) == dockerMaxHidden {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

/*
dockerSettingsFrom is how code without a store -- the widget's metrics reader,
toDockerView -- learns which containers to leave out and the addresses set by
hand. Set when the handlers are built; empty in a test that never built any,
which hides nothing and sets none. An atomic pointer, as tests build handlers
while other code reads it.
*/
var dockerSettingsFrom atomic.Pointer[dockerSettingsSource]

type dockerSettingsSource struct {
	hidden func() []string
	webUIs func() map[string]string
	icons  func() map[string]string
}

// wireDockerSettings points dockerSettingsFrom at this store.
func (h *Handlers) wireDockerSettings() {
	store := h.store
	dockerSettingsFrom.Store(&dockerSettingsSource{
		hidden: func() []string { return store.GetSettings().DockerHiddenContainers },
		webUIs: func() map[string]string { return store.GetSettings().DockerWebUIs },
		icons:  func() map[string]string { return store.GetSettings().DockerContainerIcons },
	})
}

func dockerCustomWebUI(name string) string {
	src := dockerSettingsFrom.Load()
	if src == nil {
		return ""
	}
	return src.webUIs()[name]
}

func dockerIconOverride(name string) string {
	src := dockerSettingsFrom.Load()
	if src == nil || src.icons == nil {
		return ""
	}
	return src.icons()[name]
}

func dockerHiddenSet() map[string]bool {
	out := map[string]bool{}
	src := dockerSettingsFrom.Load()
	if src == nil {
		return out
	}
	for _, name := range src.hidden() {
		out[name] = true
	}
	return out
}

func dockerSecretsFilePath() string {
	return filepath.Join(ResolveDataDir(), "docker-secrets.json")
}

var dockerSecretsMu sync.Mutex

type dockerSecrets struct {
	GitHubToken string `json:"githubToken,omitempty"`
	// Hosts holds the certificates of the remote hosts by host id.
	Hosts map[string]dockerHostSecret `json:"hosts,omitempty"`
}

// writeDockerSecretsLocked stores the secrets, or removes the file when there
// is nothing left in it. The caller holds dockerSecretsMu.
func writeDockerSecretsLocked(secrets dockerSecrets) error {
	if secrets.GitHubToken == "" && len(secrets.Hosts) == 0 {
		err := os.Remove(dockerSecretsFilePath())
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	data, err := json.Marshal(secrets)
	if err != nil {
		return err
	}
	return writeFileAtomic(dockerSecretsFilePath(), data, 0600)
}

func readDockerSecrets() dockerSecrets {
	var out dockerSecrets
	data, err := os.ReadFile(dockerSecretsFilePath())
	if err == nil {
		_ = json.Unmarshal(data, &out)
	}
	return out
}

// readDockerSecretsForWrite is readDockerSecrets before a save. The caller holds
// dockerSecretsMu.
func readDockerSecretsForWrite() (dockerSecrets, error) {
	var out dockerSecrets
	if err := readJSONForWrite(dockerSecretsFilePath(), &out); err != nil {
		logWarn(logComponentMutate, "docker-secrets.json could not be read: %v", err)
		return dockerSecrets{}, errDockerStoreUnreadable
	}
	return out, nil
}

func dockerGitHubToken() string {
	dockerSecretsMu.Lock()
	defer dockerSecretsMu.Unlock()
	return strings.TrimSpace(readDockerSecrets().GitHubToken)
}

func saveDockerGitHubToken(token string) error {
	dockerSecretsMu.Lock()
	defer dockerSecretsMu.Unlock()
	secrets, err := readDockerSecretsForWrite()
	if err != nil {
		return err
	}
	secrets.GitHubToken = strings.TrimSpace(token)
	return writeDockerSecretsLocked(secrets)
}

// DockerGitHubTokenHandler says whether a token is set and takes a new one; it
// never hands the token back.
func (h *Handlers) DockerGitHubTokenHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		writeJSON(w, map[string]bool{"set": dockerGitHubToken() != ""})
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	token := ""
	if r.Method == http.MethodPut {
		var body struct {
			Token string `json:"token"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
			http.Error(w, "Invalid request body", http.StatusBadRequest)
			return
		}
		token = body.Token
		// A GitHub token is printable ASCII without spaces; anything else is
		// a paste gone wrong, and would only fail later and less clearly.
		if strings.ContainsAny(strings.TrimSpace(token), " \t\r\n") {
			http.Error(w, "A token has no spaces", http.StatusBadRequest)
			return
		}
	}
	if err := saveDockerGitHubToken(token); err != nil {
		http.Error(w, "Could not store the token", http.StatusInternalServerError)
		return
	}
	// A changelog fetched without the token may have hit the anonymous limit;
	// with a new token, ask again rather than serve that answer.
	changelogCache.Range(func(key, _ any) bool {
		changelogCache.Delete(key)
		return true
	})
	logActivity(activityCategoryMutate, "docker.github-token", map[string]any{"set": token != ""},
		"docker: GitHub token "+map[bool]string{true: "set", false: "removed"}[token != ""])
	writeJSON(w, map[string]bool{"set": token != ""})
}
