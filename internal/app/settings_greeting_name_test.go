package app

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestGreetingNameIsTrimmedAndCapped(t *testing.T) {
	s := Settings{GreetingName: "  Jordi \n"}
	clampBookmarkSettings(&s)
	if s.GreetingName != "Jordi" {
		t.Fatalf("greetingName = %q, want %q", s.GreetingName, "Jordi")
	}

	s = Settings{GreetingName: strings.Repeat("é", 100)}
	clampBookmarkSettings(&s)
	if n := utf8.RuneCountInString(s.GreetingName); n != maxGreetingNameRunes {
		t.Fatalf("greetingName kept %d runes, want %d", n, maxGreetingNameRunes)
	}
	if !utf8.ValidString(s.GreetingName) {
		t.Fatal("greetingName was cut inside a rune")
	}
}

func TestGreetingModeAndBirthdayAreNormalised(t *testing.T) {
	cases := []struct{ mode, birthday, wantMode, wantBirthday string }{
		{"lively", "03-14", "lively", "03-14"},
		{"classic", "", "classic", ""},
		{"", "", "lively", ""},                   // never set: the default
		{"Classic ", "12-31", "lively", "12-31"}, // only the exact word "classic" keeps it plain
		{"party", "02-30", "lively", ""},
		{"lively", "2-3", "lively", ""},
		{"lively", "13-01", "lively", ""},
		{"lively", "02-29", "lively", "02-29"},
		{"lively", " 07-04 ", "lively", "07-04"},
		{"lively", "07/04", "lively", ""},
	}
	for _, c := range cases {
		s := Settings{GreetingMode: c.mode, GreetingBirthday: c.birthday}
		clampBookmarkSettings(&s)
		if s.GreetingMode != c.wantMode || s.GreetingBirthday != c.wantBirthday {
			t.Errorf("(%q,%q) -> (%q,%q), want (%q,%q)", c.mode, c.birthday, s.GreetingMode, s.GreetingBirthday, c.wantMode, c.wantBirthday)
		}
	}
}
