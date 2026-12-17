package app

import (
	"os"
	"testing"
)

func TestCelebrationsAreNormalised(t *testing.T) {
	cases := []struct{ in, want string }{
		{"off", "off"},
		{"quiet", "quiet"},
		{"confetti", "confetti"},
		{"", "quiet"},         // never set: the default
		{"Confetti", "quiet"}, // only the exact words count
		{"party", "quiet"},
	}
	for _, c := range cases {
		s := Settings{Celebrations: c.in}
		clampBookmarkSettings(&s)
		if s.Celebrations != c.want {
			t.Errorf("%q -> %q, want %q", c.in, s.Celebrations, c.want)
		}
	}
}

// Quiet is not the zero value, so a settings file from before the setting (no
// key) and one written with an empty value must both come back as quiet.
func TestCelebrationsDefaultToQuietWhenTheKeyIsMissing(t *testing.T) {
	for name, body := range map[string]string{
		"no key":      `{"showStatus": true}`,
		"empty value": `{"celebrations": ""}`,
		"junk":        `{"celebrations": "party"}`,
		"kept off":    `{"celebrations": "off"}`,
	} {
		dir := t.TempDir()
		if err := os.WriteFile(dir+"/settings.json", []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		store := &FileStore{settingsFile: dir + "/settings.json", dataDir: dir, readCache: newStoreReadCache()}
		want := "quiet"
		if name == "kept off" {
			want = "off"
		}
		if got := store.GetSettings().Celebrations; got != want {
			t.Errorf("%s: celebrations = %q, want %q", name, got, want)
		}
	}
}
