package app

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

/*
integrations/alfred/nextDash.alfredworkflow is a zip Alfred imports with a
double-click. Alfred is not on the build machines, so what can be checked is
the shape it reads: info.plist at the top of the zip, the same file as the
readable source next to it, every connection pointing at an object that is
there, known object types, and scripts that use the one capture route.
*/

// plistValue decodes an XML property list into maps, slices, strings, ints
// (as strings) and bools: enough to walk a workflow.
func plistValue(d *xml.Decoder, start xml.StartElement) (any, error) {
	switch start.Name.Local {
	case "dict":
		out := map[string]any{}
		var key string
		for {
			tok, err := d.Token()
			if err != nil {
				return nil, err
			}
			switch t := tok.(type) {
			case xml.StartElement:
				if t.Name.Local == "key" {
					var k string
					if err := d.DecodeElement(&k, &t); err != nil {
						return nil, err
					}
					key = k
					continue
				}
				v, err := plistValue(d, t)
				if err != nil {
					return nil, err
				}
				out[key] = v
			case xml.EndElement:
				return out, nil
			}
		}
	case "array":
		out := []any{}
		for {
			tok, err := d.Token()
			if err != nil {
				return nil, err
			}
			switch t := tok.(type) {
			case xml.StartElement:
				v, err := plistValue(d, t)
				if err != nil {
					return nil, err
				}
				out = append(out, v)
			case xml.EndElement:
				return out, nil
			}
		}
	case "true", "false":
		if err := d.Skip(); err != nil {
			return nil, err
		}
		return start.Name.Local == "true", nil
	case "string", "integer", "real", "date", "data":
		var s string
		if err := d.DecodeElement(&s, &start); err != nil {
			return nil, err
		}
		return s, nil
	}
	return nil, fmt.Errorf("unknown plist element %q", start.Name.Local)
}

func decodePlist(raw []byte) (map[string]any, error) {
	d := xml.NewDecoder(bytes.NewReader(raw))
	d.Strict = false
	for {
		tok, err := d.Token()
		if err != nil {
			return nil, err
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "plist" {
			for {
				tok, err := d.Token()
				if err != nil {
					return nil, err
				}
				if se, ok := tok.(xml.StartElement); ok {
					v, err := plistValue(d, se)
					if err != nil {
						return nil, err
					}
					m, ok := v.(map[string]any)
					if !ok {
						return nil, fmt.Errorf("plist root is not a dict")
					}
					return m, nil
				}
			}
		}
	}
}

func TestAlfredWorkflowImportsAsBuilt(t *testing.T) {
	dir := filepath.Join("..", "..", "integrations", "alfred")
	zr, err := zip.OpenReader(filepath.Join(dir, "nextDash.alfredworkflow"))
	if err != nil {
		t.Fatalf("the workflow is not a zip: %v", err)
	}
	defer zr.Close()

	files := map[string][]byte{}
	for _, f := range zr.File {
		if strings.Contains(f.Name, "/") {
			t.Errorf("%s is in a folder: Alfred reads info.plist from the top of the zip", f.Name)
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		files[f.Name], _ = io.ReadAll(rc)
		rc.Close()
	}
	raw, ok := files["info.plist"]
	if !ok {
		t.Fatal("no info.plist at the top of the zip")
	}
	if _, ok := files["icon.png"]; !ok {
		t.Error("no icon.png")
	}
	source, err := os.ReadFile(filepath.Join(dir, "workflow", "info.plist"))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(raw, source) {
		t.Error("the zip's info.plist differs from workflow/info.plist: rebuild the zip (see alfred/README.md)")
	}

	p, err := decodePlist(raw)
	if err != nil {
		t.Fatalf("info.plist does not parse: %v", err)
	}
	if p["bundleid"] != "cc.nextdash.alfred" || p["name"] != "nextDash" {
		t.Errorf("bundleid %v, name %v", p["bundleid"], p["name"])
	}

	known := map[string]bool{
		"alfred.workflow.input.keyword":       true,
		"alfred.workflow.action.script":       true,
		"alfred.workflow.output.notification": true,
	}
	uids := map[string]bool{}
	keywords := map[string]bool{}
	scripts := 0
	for _, o := range p["objects"].([]any) {
		obj := o.(map[string]any)
		typ, _ := obj["type"].(string)
		uid, _ := obj["uid"].(string)
		if !known[typ] {
			t.Errorf("unknown object type %q", typ)
		}
		if uid == "" || uids[uid] {
			t.Errorf("object %q has a missing or repeated uid", typ)
		}
		uids[uid] = true
		cfg, _ := obj["config"].(map[string]any)
		switch typ {
		case "alfred.workflow.input.keyword":
			kw, _ := cfg["keyword"].(string)
			keywords[kw] = true
		case "alfred.workflow.action.script":
			scripts++
			script, _ := cfg["script"].(string)
			if cfg["type"] != "0" || cfg["scriptargtype"] != "1" {
				t.Errorf("script %s: want bash (type 0) with argv input (scriptargtype 1), got %v/%v", uid, cfg["type"], cfg["scriptargtype"])
			}
			if strings.Contains(script, "curl") && (!strings.Contains(script, `"$base/add"`) || !strings.Contains(script, "--data-urlencode")) {
				t.Errorf("script %s saves without GET /add and --data-urlencode", uid)
			}
		}
	}
	if !keywords["nd"] || !keywords["ndtab"] || scripts != 2 {
		t.Errorf("keywords %v, %d scripts", keywords, scripts)
	}
	for from, links := range p["connections"].(map[string]any) {
		if !uids[from] {
			t.Errorf("a connection starts at %s, which is no object", from)
		}
		for _, l := range links.([]any) {
			to, _ := l.(map[string]any)["destinationuid"].(string)
			if !uids[to] {
				t.Errorf("a connection ends at %s, which is no object", to)
			}
		}
	}
	vars := map[string]bool{}
	for _, c := range p["userconfigurationconfig"].([]any) {
		v, _ := c.(map[string]any)["variable"].(string)
		vars[v] = true
	}
	if !vars["NEXTDASH_URL"] || !vars["NEXTDASH_TOKEN"] {
		t.Errorf("Configure Workflow lacks the address or the token: %v", vars)
	}
}
