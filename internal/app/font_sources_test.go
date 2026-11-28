package app

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

/*
Every font the dashboard, the status page, the /add page and the extension use
is a file we ship. A request to fonts.googleapis.com or fonts.gstatic.com hands
each visitor's address to Google and fails on a box without internet, so the
CSP no longer allows those hosts and nothing we serve may name them.
*/
var fontCDN = regexp.MustCompile(`fonts\.(googleapis|gstatic)\.com`)

func TestCSPAllowsNoFontCDN(t *testing.T) {
	t.Setenv("NEXTDASH_CSP", "")
	csp := contentSecurityPolicy()
	if fontCDN.MatchString(csp) {
		t.Fatalf("the CSP still allows a font CDN: %s", csp)
	}
	for _, want := range []string{"font-src 'self' data:", "style-src 'self' 'unsafe-inline'"} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP lost %q: %s", want, csp)
		}
	}
}

func TestNothingServedLoadsAFontCDN(t *testing.T) {
	root := filepath.Join("..", "..")
	for _, dir := range []string{"static", "templates", "extension"} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				return nil
			}
			switch filepath.Ext(path) {
			case ".js", ".css", ".html", ".tmpl", ".json":
			default:
				return nil
			}
			body, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if loc := fontCDN.FindIndex(body); loc != nil {
				t.Errorf("%s loads a font CDN: %q", path, body[loc[0]:loc[1]])
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
}

// The preset files fonts.css declares are all there, so no preset falls back
// to a system font in silence.
func TestFontFacesPointAtShippedFiles(t *testing.T) {
	css, err := os.ReadFile(filepath.Join("..", "..", "static", "css", "fonts.css"))
	if err != nil {
		t.Fatal(err)
	}
	urls := regexp.MustCompile(`url\('(/static/fonts/[^']+)'\)`).FindAllSubmatch(css, -1)
	families := map[string]bool{}
	for _, m := range regexp.MustCompile(`font-family: '([^']+)'`).FindAllSubmatch(css, -1) {
		families[string(m[1])] = true
	}
	for _, want := range []string{"Source Code Pro", "Inter", "JetBrains Mono", "IBM Plex Mono", "IBM Plex Sans", "DM Sans"} {
		if !families[want] {
			t.Errorf("fonts.css declares no %s", want)
		}
	}
	if len(urls) < 16 {
		t.Fatalf("fonts.css names %d font files, want at least 16", len(urls))
	}
	for _, m := range urls {
		rel := strings.TrimPrefix(string(m[1]), "/")
		if _, err := os.Stat(filepath.Join("..", "..", rel)); err != nil {
			t.Errorf("fonts.css points at %s, which is not in the repository", rel)
		}
	}
}
