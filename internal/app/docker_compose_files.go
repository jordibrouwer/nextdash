package app

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"
)

/*
A stack's compose files, found from the labels the daemon already carries.

The labels hold HOST paths. nextDash runs in a container and sees only what is
mounted, so NEXTDASH_COMPOSE_MAP (hostPrefix:containerPrefix[,...]) says where
a host path appears inside this container. Nothing a request says becomes a
path: the project name picks a project the daemon listed, and every path comes
from that project's labels. A request names a file only by an id (c0, env, e0).

Every read goes through resolveComposeFile again, so no route trusts an earlier
answer: the file may have been swapped for a symlink since.
*/

const (
	composeLabelProject    = "com.docker.compose.project"
	composeLabelConfig     = "com.docker.compose.project.config_files"
	composeLabelWorkingDir = "com.docker.compose.project.working_dir"
	composeLabelEnvFile    = "com.docker.compose.project.environment_file"
	composeLabelOneoff     = "com.docker.compose.oneoff"

	// composeFileMax is the largest file shown or saved.
	composeFileMax = 1 << 20

	composeRoleCompose = "compose"
	composeRoleEnv     = "env"
)

// Reason codes. The first group is what a file or a project can be in; the rest
// belong to the write and run routes of phase 2.
const (
	composeStateOK        = "ok"
	composeNoLabels       = "compose-no-labels"
	composeUnmapped       = "compose-unmapped"
	composeOutside        = "compose-outside"
	composeMissing        = "compose-missing"
	composeDenied         = "compose-denied"
	composeNotFile        = "compose-not-file"
	composeNotYAML        = "compose-not-yaml"
	composeTooLarge       = "compose-too-large"
	composeNotUTF8        = "compose-not-utf8"
	composeReadOnly       = "compose-read-only"
	composeStale          = "compose-stale"
	composeYAMLInvalid    = "compose-yaml"
	composeInvalid        = "compose-invalid"
	composeFailed         = "compose-failed"
	composeBackupFailed   = "compose-backup-failed"
	composeProjectPattern = `^[a-z0-9][a-z0-9_-]*$`
)

var composeProjectName = regexp.MustCompile(composeProjectPattern)

type composeMapping struct {
	Host      string `json:"host"`
	Container string `json:"container"`
}

// composeFile is one file of a project, resolved but not necessarily readable.
// State is composeStateOK or one of the codes above; Local is only set when the
// path got through the map and the symlink check.
type composeFile struct {
	ID       string
	Role     string
	HostPath string
	Local    string
	State    string
	Size     int64
	Mode     os.FileMode
	UID, GID int
	Writable bool
}

type composeProject struct {
	Name        string
	Members     []dockerContainerSummary
	ConfigFiles []string
	WorkingDir  string
	EnvFiles    []string // environment_file label, when the daemon sets it
	Mismatch    bool
	// ShownFiles is every file any member names, for display only. A run uses
	// ConfigFiles, which keeps the compose label order.
	ShownFiles []string
	// Profiles are the profiles of the running services, filled in just before a run.
	Profiles []string
	// Home is the home folder compose runs with, "" for the helper's own.
	Home string
	// RanAt is when the run began, so the watch after it can tell what stopped
	// before.
	RanAt time.Time
}

// filesShown is what the file list lists: the union on a mismatch, else ConfigFiles.
func (p composeProject) filesShown() []string {
	if p.Mismatch && len(p.ShownFiles) > 0 {
		return p.ShownFiles
	}
	return p.ConfigFiles
}

// parseComposeMap reads NEXTDASH_COMPOSE_MAP. Each pair splits on its LAST colon
// (a host path may hold one), and both sides must be absolute. Bad pairs are
// handed back so Config can say which were ignored. Longest host prefix first.
func parseComposeMap(raw string) ([]composeMapping, []string) {
	var maps []composeMapping
	var rejected []string
	seen := map[string]bool{}
	for _, pair := range strings.Split(raw, ",") {
		pair = strings.TrimSpace(pair)
		if pair == "" {
			continue
		}
		i := strings.LastIndex(pair, ":")
		if i <= 0 || i == len(pair)-1 {
			rejected = append(rejected, pair)
			continue
		}
		host, container := strings.TrimSpace(pair[:i]), strings.TrimSpace(pair[i+1:])
		if !filepath.IsAbs(host) || !filepath.IsAbs(container) {
			rejected = append(rejected, pair)
			continue
		}
		host, container = filepath.Clean(host), filepath.Clean(container)
		if seen[host] {
			rejected = append(rejected, pair)
			continue
		}
		seen[host] = true
		maps = append(maps, composeMapping{Host: host, Container: container})
	}
	sort.SliceStable(maps, func(a, b int) bool { return len(maps[a].Host) > len(maps[b].Host) })
	return maps, rejected
}

var composeMapWarned sync.Map

// composeMap is the configured map. A rejected pair is logged once per value.
func composeMap() []composeMapping {
	raw := envPath("NEXTDASH_COMPOSE_MAP")
	maps, rejected := parseComposeMap(raw)
	if len(rejected) > 0 {
		if _, seen := composeMapWarned.LoadOrStore(raw, true); !seen {
			logWarn(logComponentServer, "NEXTDASH_COMPOSE_MAP: ignored %s (need absolute hostPrefix:containerPrefix)", strings.Join(rejected, ", "))
		}
	}
	return maps
}

// composeMapRejected is what composeMap ignored, for the status route.
func composeMapRejected() []string {
	_, rejected := parseComposeMap(envPath("NEXTDASH_COMPOSE_MAP"))
	return rejected
}

// composeProjectFrom gathers a project from the daemon's list. config_files is
// read per member. When members disagree, a run follows the label of the most
// recently created member in ITS order (the order is the override order, so it
// is never sorted); ShownFiles holds the union for display.
func composeProjectFrom(list []dockerContainerSummary, name string) (composeProject, bool) {
	p := composeProject{Name: name}
	var first string
	var haveFirst bool
	var newestRaw string
	var newestAt int64 = -1
	var raws []string
	for _, c := range list {
		if c.Labels[composeLabelProject] != name {
			continue
		}
		p.Members = append(p.Members, c)
		if p.WorkingDir == "" {
			p.WorkingDir = strings.TrimSpace(c.Labels[composeLabelWorkingDir])
		}
		if len(p.EnvFiles) == 0 {
			p.EnvFiles = splitComposeList(c.Labels[composeLabelEnvFile])
		}
		raw := strings.TrimSpace(c.Labels[composeLabelConfig])
		if raw == "" {
			continue
		}
		if !haveFirst {
			first, haveFirst = raw, true
			p.ConfigFiles = splitComposeList(raw)
		} else if raw != first {
			p.Mismatch = true
		}
		raws = append(raws, raw)
		if c.Created > newestAt {
			newestAt, newestRaw = c.Created, raw
		}
	}
	if len(p.Members) == 0 {
		return composeProject{}, false
	}
	if p.Mismatch {
		p.ConfigFiles = splitComposeList(newestRaw)
		seen := map[string]bool{}
		for _, raw := range append([]string{newestRaw}, raws...) {
			for _, f := range splitComposeList(raw) {
				if !seen[f] {
					seen[f] = true
					p.ShownFiles = append(p.ShownFiles, f)
				}
			}
		}
	}
	return p, true
}

func splitComposeList(raw string) []string {
	var out []string
	for _, f := range strings.Split(raw, ",") {
		if f = strings.TrimSpace(f); f != "" {
			out = append(out, f)
		}
	}
	return out
}

var (
	errComposeUnmapped = errors.New("compose path is not under any mapped prefix")
	errComposeOutside  = errors.New("compose path leaves the mapped prefix")
)

// composeMatch finds the mapping a host path falls under: longest prefix, on a
// path boundary only (/opt/stacks2 is not under /opt/stacks). A ".." anywhere in
// the label path is refused before anything is joined.
func composeMatch(hostPath string, maps []composeMapping) (composeMapping, string, error) {
	if !filepath.IsAbs(hostPath) {
		return composeMapping{}, "", errComposeUnmapped
	}
	for _, seg := range strings.Split(hostPath, "/") {
		if seg == ".." {
			return composeMapping{}, "", errComposeOutside
		}
	}
	clean := filepath.Clean(hostPath)
	for _, m := range maps { // already longest first
		if m.Host == "/" || clean == m.Host || strings.HasPrefix(clean, m.Host+"/") {
			rel := strings.TrimPrefix(strings.TrimPrefix(clean, m.Host), "/")
			return m, filepath.Join(m.Container, rel), nil
		}
	}
	return composeMapping{}, "", errComposeUnmapped
}

// mapComposePath turns a label path into the path inside this container.
func mapComposePath(hostPath string, maps []composeMapping) (string, error) {
	_, local, err := composeMatch(hostPath, maps)
	return local, err
}

// underDir is whether path is dir itself or inside it, on a path boundary.
func underDir(path, dir string) bool {
	if dir == "/" {
		return true
	}
	return path == dir || strings.HasPrefix(path, dir+"/")
}

// resolveComposeFile runs every check a path has to pass: it maps, it still lies
// under its container prefix once symlinks are followed, it is a regular file,
// the name fits its role (compose files end .yml/.yaml; env files are not YAML
// and have no suffix rule), and it is at most 1 MiB.
func resolveComposeFile(hostPath, role string, maps []composeMapping) composeFile {
	f := composeFile{Role: role, HostPath: hostPath}
	m, local, err := composeMatch(hostPath, maps)
	switch {
	case errors.Is(err, errComposeOutside):
		f.State = composeOutside
		return f
	case err != nil:
		f.State = composeUnmapped
		return f
	}
	resolved, err := filepath.EvalSymlinks(local)
	if err != nil {
		f.State = composeStateOf(err)
		return f
	}
	prefix, err := filepath.EvalSymlinks(m.Container)
	if err != nil || !underDir(resolved, prefix) {
		f.State = composeOutside
		return f
	}
	fi, err := os.Stat(resolved)
	if err != nil {
		f.State = composeStateOf(err)
		return f
	}
	if !fi.Mode().IsRegular() {
		f.State = composeNotFile
		return f
	}
	if role == composeRoleCompose {
		switch strings.ToLower(filepath.Ext(hostPath)) {
		case ".yml", ".yaml":
		default:
			f.State = composeNotYAML
			return f
		}
	}
	if fi.Size() > composeFileMax {
		f.State = composeTooLarge
		f.Size = fi.Size()
		return f
	}
	f.Local, f.Size, f.Mode = resolved, fi.Size(), fi.Mode().Perm()
	if uid, gid, ok := fileOwner(fi); ok {
		f.UID, f.GID = uid, gid
	}
	// EROFS shows up as an Access error on a read-only mount, so Writable is
	// simply "the kernel would let a write through".
	f.Writable = writeAccess(filepath.Dir(resolved)) == nil && writeAccess(resolved) == nil
	f.State = composeStateOK
	return f
}

func composeStateOf(err error) string {
	switch {
	case errors.Is(err, os.ErrNotExist):
		return composeMissing
	case errors.Is(err, os.ErrPermission):
		return composeDenied
	}
	return composeMissing
}

// errComposeState carries the reason a file could not be read.
type errComposeState struct{ State string }

func (e errComposeState) Error() string { return "compose file: " + e.State }

// readComposeFile resolves again and then reads, so a file swapped for a symlink
// out of the prefix since the last answer is caught at the read. The read is
// capped, in case the file grew between the Stat and here.
func readComposeFile(f composeFile) ([]byte, error) {
	return readComposeFileWith(f, composeMap())
}

func readComposeFileWith(f composeFile, maps []composeMapping) ([]byte, error) {
	g := resolveComposeFile(f.HostPath, f.Role, maps)
	if g.State != composeStateOK {
		return nil, errComposeState{State: g.State}
	}
	fh, err := os.Open(g.Local)
	if err != nil {
		return nil, errComposeState{State: composeStateOf(err)}
	}
	defer fh.Close()
	if fi, err := fh.Stat(); err != nil || !fi.Mode().IsRegular() {
		return nil, errComposeState{State: composeNotFile}
	}
	data, err := io.ReadAll(io.LimitReader(fh, composeFileMax+1))
	if err != nil {
		return nil, errComposeState{State: composeStateOf(err)}
	}
	if len(data) > composeFileMax {
		return nil, errComposeState{State: composeTooLarge}
	}
	return data, nil
}

// composeEnvPath drops a leading "./": "./.env" is the project's .env, not a
// second file. A ".." segment stays as written.
func composeEnvPath(p string) string {
	for strings.HasPrefix(p, "./") {
		p = strings.TrimLeft(p[2:], "/")
	}
	return p
}

// composeEnvFilesIn lists the env_file entries a compose file names, as host
// paths. Relative entries are taken from the working directory, the way compose
// does; an entry that leaves the working directory comes back as given, and the
// resolver reports it outside. YAML that does not parse names nothing.
func composeEnvFilesIn(src []byte, workingDir string) []string {
	var doc yaml.Node
	if yaml.Unmarshal(src, &doc) != nil || len(doc.Content) == 0 {
		return nil
	}
	root := doc.Content[0]
	services := yamlMapGet(root, "services")
	if services == nil || services.Kind != yaml.MappingNode {
		return nil
	}
	var out []string
	add := func(p string) {
		p = strings.TrimSpace(p)
		p = composeEnvPath(p)
		// Compose fills in a variable itself; the name as written is no file.
		if p == "" || strings.Contains(p, "$") {
			return
		}
		if !filepath.IsAbs(p) {
			p = workingDir + "/" + p
		}
		// Keep a ".." segment visible: composeMatch refuses it, which is the
		// answer a leaving path should get.
		out = append(out, p)
	}
	for i := 1; i < len(services.Content); i += 2 {
		ef := yamlMapGet(services.Content[i], "env_file")
		if ef == nil {
			continue
		}
		switch ef.Kind {
		case yaml.ScalarNode:
			add(ef.Value)
		case yaml.SequenceNode:
			for _, item := range ef.Content {
				switch item.Kind {
				case yaml.ScalarNode:
					add(item.Value)
				case yaml.MappingNode:
					if p := yamlMapGet(item, "path"); p != nil && p.Kind == yaml.ScalarNode {
						add(p.Value)
					}
				}
			}
		}
	}
	return out
}

func yamlMapGet(n *yaml.Node, key string) *yaml.Node {
	return yamlMapGetDeep(n, key, 0)
}

// yamlMapGetDeep reads through aliases and merge keys (<<: *base), the way
// compose does; a key of the mapping itself wins. depth ends an alias in a circle.
func yamlMapGetDeep(n *yaml.Node, key string, depth int) *yaml.Node {
	n = yamlDeref(n)
	if n == nil || n.Kind != yaml.MappingNode || depth > 10 {
		return nil
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		if n.Content[i].Value == key {
			return yamlDeref(n.Content[i+1])
		}
	}
	for i := 0; i+1 < len(n.Content); i += 2 {
		if n.Content[i].Value != "<<" {
			continue
		}
		from := yamlDeref(n.Content[i+1])
		merged := []*yaml.Node{from}
		if from != nil && from.Kind == yaml.SequenceNode {
			merged = from.Content
		}
		for _, m := range merged {
			if v := yamlMapGetDeep(m, key, depth+1); v != nil {
				return v
			}
		}
	}
	return nil
}

func yamlDeref(n *yaml.Node) *yaml.Node {
	for i := 0; n != nil && n.Kind == yaml.AliasNode && i < 10; i++ {
		n = n.Alias
	}
	return n
}

// composeFilesOf lists every file a project shows, with ids: c<i> for the config
// files in label order, env for the working directory's .env (or the
// environment_file label), e<i> for env_file entries the compose files name.
// A default .env that does not exist is left out: most stacks have none.
func composeFilesOf(p composeProject, maps []composeMapping) []composeFile {
	var files []composeFile
	seen := map[string]bool{}
	for i, hp := range p.filesShown() {
		f := resolveComposeFile(hp, composeRoleCompose, maps)
		f.ID = "c" + strconv.Itoa(i)
		files = append(files, f)
	}
	envPaths := p.EnvFiles
	defaultEnv := false
	if len(envPaths) == 0 && p.WorkingDir != "" {
		envPaths = []string{strings.TrimRight(p.WorkingDir, "/") + "/.env"}
		defaultEnv = true
	}
	extra := 0
	addEnv := func(hp string, first bool) {
		if seen[hp] {
			return
		}
		f := resolveComposeFile(hp, composeRoleEnv, maps)
		if first && defaultEnv && f.State == composeMissing {
			return // most stacks have no .env; only show it when something names it
		}
		seen[hp] = true
		if first {
			f.ID = "env"
		} else {
			f.ID = "e" + strconv.Itoa(extra)
			extra++
		}
		files = append(files, f)
	}
	for i, hp := range envPaths {
		addEnv(hp, i == 0)
	}
	for _, f := range files {
		if f.Role != composeRoleCompose || f.State != composeStateOK {
			continue
		}
		src, err := readComposeFileWith(f, maps)
		if err != nil {
			continue
		}
		for _, hp := range composeEnvFilesIn(src, p.WorkingDir) {
			addEnv(hp, false)
		}
	}
	return files
}

// composeFileByID is how a route picks a file: only by an id the read answer
// handed out, never by a path.
func composeFileByID(files []composeFile, id string) (composeFile, bool) {
	for _, f := range files {
		if f.ID == id {
			return f, true
		}
	}
	return composeFile{}, false
}

// composeOutsideDirs is the folders of the files a stack's compose files name
// that are not under its own folder: env_file, extends and include. A file that
// is known to be missing is left out -- the daemon would make its folder.
func composeOutsideDirs(p composeProject, maps []composeMapping) []string {
	wd := composeProjectDir(p)
	seenFile, seenDir := map[string]bool{}, map[string]bool{}
	var out []string
	var walk func(path, base string, depth int)
	name := func(ref, base, role string, depth int) {
		ref = strings.TrimSpace(ref)
		// A variable, or an include from a git address.
		if ref == "" || strings.Contains(ref, "$") || strings.Contains(ref, "://") {
			return
		}
		if !filepath.IsAbs(ref) {
			ref = base + "/" + ref
		}
		path := filepath.Clean(ref)
		if resolveComposeFile(path, role, maps).State == composeMissing {
			return
		}
		if dir := filepath.Dir(path); !underDir(dir, wd) && !seenDir[dir] {
			seenDir[dir] = true
			out = append(out, dir)
		}
		if role == composeRoleCompose && depth < 5 {
			walk(path, filepath.Dir(path), depth+1)
		}
	}
	walk = func(path, base string, depth int) {
		if seenFile[path] {
			return
		}
		seenFile[path] = true
		src, err := readComposeFileWith(composeFile{HostPath: path, Role: composeRoleCompose}, maps)
		if err != nil {
			return
		}
		for _, ref := range composeEnvFilesIn(src, base) {
			name(ref, base, composeRoleEnv, depth)
		}
		var doc yaml.Node
		if yaml.Unmarshal(src, &doc) != nil || len(doc.Content) == 0 {
			return
		}
		root := doc.Content[0]
		if services := yamlMapGet(root, "services"); services != nil && services.Kind == yaml.MappingNode {
			for i := 1; i < len(services.Content); i += 2 {
				if ext := yamlMapGet(services.Content[i], "extends"); ext != nil {
					for _, ref := range yamlStrings(yamlMapGet(ext, "file")) {
						name(ref, base, composeRoleCompose, depth)
					}
				}
			}
		}
		if include := yamlMapGet(root, "include"); include != nil && include.Kind == yaml.SequenceNode {
			for _, item := range include.Content {
				if item.Kind == yaml.ScalarNode {
					name(item.Value, base, composeRoleCompose, depth)
					continue
				}
				for _, ref := range yamlStrings(yamlMapGet(item, "path")) {
					name(ref, base, composeRoleCompose, depth)
				}
				for _, ref := range yamlStrings(yamlMapGet(item, "env_file")) {
					name(ref, base, composeRoleEnv, depth)
				}
			}
		}
	}
	for _, f := range p.ConfigFiles {
		walk(filepath.Clean(f), wd, 0)
	}
	return out
}

// yamlStrings is a node that holds one string or a list of them.
func yamlStrings(n *yaml.Node) []string {
	if n == nil {
		return nil
	}
	if n.Kind == yaml.ScalarNode {
		return []string{n.Value}
	}
	var out []string
	if n.Kind == yaml.SequenceNode {
		for _, item := range n.Content {
			if item.Kind == yaml.ScalarNode {
				out = append(out, item.Value)
			}
		}
	}
	return out
}
