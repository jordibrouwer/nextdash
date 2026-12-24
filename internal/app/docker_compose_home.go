package app

import (
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

/*
The home folder a stack was started with.

Compose turns ~ and ${HOME} into the home folder of whoever runs it. In the
helper that is /root, whoever owns the stack, so an Up would recreate the
containers on folders that are empty. The folder comes from, in this order:

  - NEXTDASH_COMPOSE_HOME
  - the running containers: ~/data:/data mounted from /home/sam/data says it
  - what the stack ran with when nextDash took it down

When a file uses the home folder and none of these tells, Up and Update are refused.
*/

const composeHomeUnknown = "compose-home-unknown"

const composeHomeUnknownMessage = "The compose files use ~ or ${HOME}, and nextDash cannot tell which folder that is on the host: with the wrong one the containers would start on empty folders. Set NEXTDASH_COMPOSE_HOME to the home folder of the user who owns the stack (such as /home/sam or /root), or write the full path in the file."

// composeHomeKeys are the keys whose value compose reads as a path on the host.
// Anywhere else (a command) a ~ belongs to the container.
var composeHomeKeys = map[string]bool{
	"volumes": true, "source": true, "file": true, "env_file": true, "path": true,
	"context": true, "device": true, "additional_contexts": true, "label_file": true,
}

// composeHomeUse is one path in the home folder. source is the part after the
// ~, target where it lands in the container ("" when the file does not say).
type composeHomeUse struct{ service, source, target string }

// composeHomeMark stands in for the home folder while values are filled in.
const composeHomeMark = "\x00home"

var composeEnvRef = regexp.MustCompile(`\$\{?([A-Za-z_][A-Za-z0-9_]*)`)

// composeHomeEnv fills the .env values in with each other, as compose does:
// APPDATA=${DOCKERDIR}/appdata after DOCKERDIR=${HOME}/docker is in the home
// folder too. A value waits for the ones it names; what names itself or runs in
// a circle is filled in with what there is.
func composeHomeEnv(set map[string]string) map[string]string {
	env := map[string]string{"HOME": composeHomeMark}
	left := map[string]string{}
	for name, v := range set {
		if name != "HOME" {
			left[name] = v
		}
	}
	for len(left) > 0 {
		ready := []string{}
		for name, v := range left {
			waits := false
			for _, ref := range composeEnvRef.FindAllStringSubmatch(v, -1) {
				_, open := left[ref[1]]
				waits = waits || open && ref[1] != name
			}
			if !waits {
				ready = append(ready, name)
			}
		}
		if len(ready) == 0 {
			for name := range left {
				ready = append(ready, name)
			}
		}
		filled := map[string]string{}
		for _, name := range ready {
			filled[name] = composeInterpolate(left[name], env)
			delete(left, name)
		}
		for name, v := range filled {
			env[name] = v
		}
	}
	return env
}

// composeHomeUses are the values in the stack's compose files that start in the
// home folder, with their variables filled in the way compose does. used is
// also true for a ${HOME} in the middle of a value, which names no path.
func composeHomeUses(p composeProject) (uses []composeHomeUse, used bool) {
	files := composeFilesOf(p, composeMap())
	set, _, _ := composeVarSources(p, files, nil)
	env := composeHomeEnv(set)

	value := func(v, key, service, target string) {
		v = strings.TrimSpace(composeInterpolate(v, env))
		used = used || strings.Contains(v, composeHomeMark)
		if !composeHomeKeys[key] {
			return
		}
		if rest, ok := strings.CutPrefix(v, composeHomeMark); ok {
			v = "~" + rest
		}
		if v != "~" && !strings.HasPrefix(v, "~/") && !strings.HasPrefix(v, "~:") {
			return
		}
		used = true
		source, rest, _ := strings.Cut(v[1:], ":")
		if target == "" {
			target, _, _ = strings.Cut(rest, ":")
		}
		if source != "" {
			source = strings.TrimSuffix(path.Clean(source), "/")
		}
		if target == "" && key != "file" {
			return // a build folder or an env file is in no mount
		}
		uses = append(uses, composeHomeUse{service: service, source: source, target: target})
	}
	var walk func(n *yaml.Node, key, service, target string, depth int)
	walk = func(n *yaml.Node, key, service, target string, depth int) {
		if n = yamlDeref(n); n == nil || depth > 40 {
			return
		}
		switch n.Kind {
		case yaml.ScalarNode:
			if n.Tag != "!!null" {
				value(n.Value, key, service, target)
			}
		case yaml.MappingNode:
			for i := 0; i+1 < len(n.Content); i += 2 {
				name, to := n.Content[i].Value, ""
				if name == "source" {
					if t := yamlDeref(yamlMapGet(n, "target")); t != nil {
						to = composeInterpolate(t.Value, env)
					}
				}
				walk(n.Content[i+1], name, service, to, depth+1)
			}
		case yaml.SequenceNode:
			for _, c := range n.Content {
				walk(c, key, service, "", depth+1)
			}
		}
	}
	for _, f := range files {
		if f.Role != composeRoleCompose || f.State != composeStateOK {
			continue
		}
		src, err := readComposeFile(f)
		if err != nil {
			continue
		}
		var doc yaml.Node
		if yaml.Unmarshal(src, &doc) != nil || len(doc.Content) == 0 {
			continue
		}
		root := yamlDeref(doc.Content[0])
		if root == nil || root.Kind != yaml.MappingNode {
			continue
		}
		for i := 0; i+1 < len(root.Content); i += 2 {
			name, part := root.Content[i].Value, yamlDeref(root.Content[i+1])
			switch {
			case strings.HasPrefix(name, "x-"):
				// Counts where it is used.
			case name == "services" && part != nil && part.Kind == yaml.MappingNode:
				for j := 0; j+1 < len(part.Content); j += 2 {
					walk(part.Content[j+1], "", part.Content[j].Value, "", 0)
				}
			default:
				walk(part, name, "", "", 0)
			}
		}
	}
	return uses, used
}

// composeHomeOf is the home folder to run the stack with; "" when its files do
// not use one. known is false when they do and nothing says which it is.
func composeHomeOf(p composeProject) (home string, known bool) {
	if v := envPath("NEXTDASH_COMPOSE_HOME"); filepath.IsAbs(v) {
		return filepath.Clean(v), true
	}
	uses, used := composeHomeUses(p)
	if !used {
		return "", true
	}
	if len(p.Members) == 0 {
		return p.Home, p.Home != "" // taken down: what it ran with then
	}
	// A mount at the place the file names is surer than one that only ends alike.
	sure, likely := map[string]bool{}, map[string]bool{}
	for _, use := range uses {
		if use.source == "" && use.target == "" {
			continue
		}
		for _, m := range p.Members {
			if of := m.Labels[composeLabelService]; of != "" && use.service != "" && of != use.service {
				continue
			}
			for _, mount := range m.Mounts {
				if mount.Type != "bind" || !strings.HasSuffix(mount.Source, use.source) ||
					use.target != "" && filepath.Clean(use.target) != mount.Destination {
					continue
				}
				at := strings.TrimSuffix(mount.Source, use.source)
				if !filepath.IsAbs(at) {
					continue
				}
				if use.target != "" {
					sure[at] = true
				} else {
					likely[at] = true
				}
			}
		}
	}
	if len(sure) == 0 {
		sure = likely
	}
	if len(sure) == 0 {
		// Part of a stack that was taken down is back, and that part does not
		// tell: what the whole ran with then is still on record.
		if down, ok := composeDownRead(p.Name); ok && down.Home != "" {
			return down.Home, true
		}
	}
	if len(sure) != 1 {
		return "", false
	}
	for at := range sure {
		home = at
	}
	// The file was changed since its last Up, so a mount that ends alike may be
	// from the path it had before: /mnt/data:/data, now ~/data:/data.
	if !looksLikeHome(home) && composeChangedSinceUp(p) {
		return "", false
	}
	return home, true
}

// looksLikeHome is true for /root and for a folder in /home, /Users or homes.
func looksLikeHome(dir string) bool {
	switch path.Base(path.Dir(dir)) {
	case "home", "homes", "Users":
		return true
	}
	return dir == "/root"
}

// composeChangedSinceUp: a file of the stack differs from what its last Up here
// ran. A stack nextDash never started has nothing to compare with.
func composeChangedSinceUp(p composeProject) bool {
	applied := composeAppliedAll()[p.Name]
	if len(applied) == 0 {
		return false
	}
	for file, sha := range composeShasOf(p) {
		if was := applied[file]; was != "" && was != sha {
			return true
		}
	}
	return false
}
