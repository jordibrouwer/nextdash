package app

import (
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

When a file uses the home folder and neither tells, Up and Update are refused.
*/

const composeHomeUnknown = "compose-home-unknown"

const composeHomeUnknownMessage = "The compose files use ~ or ${HOME}, and nextDash cannot tell which folder that is on the host: with the wrong one the containers would start on empty folders. Set NEXTDASH_COMPOSE_HOME to the home folder of the user who owns the stack (such as /home/sam or /root), or write the full path in the file."

var composeHomeRef = regexp.MustCompile(`^\$(?:HOME\b|\{HOME(?::?[-?+][^}]*)?\})`)

// composeHomeKeys are the keys whose value compose reads as a path on the host.
// Anywhere else (a command) a ~ belongs to the container.
var composeHomeKeys = map[string]bool{
	"volumes": true, "source": true, "file": true, "env_file": true, "path": true,
	"context": true, "device": true, "additional_contexts": true, "label_file": true,
}

// composeHomeUses are the values in the stack's compose files that start in the
// home folder, written with a leading ~. used is also true for a ${HOME} in the
// middle of a value, which names no path.
func composeHomeUses(p composeProject) (paths []string, used bool) {
	files := composeFilesOf(p, composeMap())
	env, _, _ := composeVarSources(p, files, nil)
	value := func(v, key string) {
		v = strings.TrimSpace(v)
		composeScanRefs(v, func(name, _, _ string) {
			if name == "HOME" {
				used = true
			}
		})
		if loc := composeHomeRef.FindStringIndex(v); loc != nil {
			v = "~" + v[loc[1]:]
		} else if strings.HasPrefix(v, "$") {
			// A variable whose own value starts there.
			composeScanRefs(v, func(name, _, _ string) {
				set := strings.TrimSpace(env[name])
				set = composeHomeRef.ReplaceAllString(set, "~")
				if set == "~" || strings.HasPrefix(set, "~/") {
					used = used || composeHomeKeys[key]
				}
			})
			return
		}
		if (v == "~" || strings.HasPrefix(v, "~/") || strings.HasPrefix(v, "~:")) && composeHomeKeys[key] {
			used = true
			paths = append(paths, v)
		}
	}
	var walk func(n *yaml.Node, key string)
	walk = func(n *yaml.Node, key string) {
		switch n.Kind {
		case yaml.ScalarNode:
			if n.Tag != "!!null" {
				value(n.Value, key)
			}
		case yaml.MappingNode:
			for i := 0; i+1 < len(n.Content); i += 2 {
				walk(n.Content[i+1], n.Content[i].Value)
			}
		case yaml.SequenceNode, yaml.DocumentNode:
			for _, c := range n.Content {
				walk(c, key)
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
		if yaml.Unmarshal(src, &doc) == nil {
			walk(&doc, "")
		}
	}
	return paths, used
}

// composeHomeOf is the home folder to run the stack with; "" when its files do
// not use one. known is false when they do and nothing says which it is.
func composeHomeOf(p composeProject) (home string, known bool) {
	if v := envPath("NEXTDASH_COMPOSE_HOME"); filepath.IsAbs(v) {
		return filepath.Clean(v), true
	}
	paths, used := composeHomeUses(p)
	if !used {
		return "", true
	}
	for _, use := range paths {
		source, rest, _ := strings.Cut(strings.TrimPrefix(use, "~"), ":")
		target, _, _ := strings.Cut(rest, ":")
		if strings.Contains(source, "$") {
			continue
		}
		source = strings.TrimSuffix(source, "/")
		for _, m := range p.Members {
			for _, mount := range m.Mounts {
				if mount.Type != "bind" || !strings.HasSuffix(mount.Source, source) ||
					target != "" && filepath.Clean(target) != mount.Destination {
					continue
				}
				if at := strings.TrimSuffix(mount.Source, source); filepath.IsAbs(at) {
					if home != "" && home != at {
						return "", false
					}
					home = at
				}
			}
		}
	}
	return home, home != ""
}
