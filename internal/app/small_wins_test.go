package app

import (
	"testing"
)

func TestValidateListenAddr(t *testing.T) {
	for in, want := range map[string]string{"": "", " 127.0.0.1 ": "127.0.0.1", "[::1]": "::1", "localhost": "localhost"} {
		if got, err := validateListenAddr(in); err != nil || got != want {
			t.Errorf("validateListenAddr(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"127.0.0.1:8080", "example.com", "nope"} {
		if _, err := validateListenAddr(in); err == nil {
			t.Errorf("validateListenAddr(%q) was accepted", in)
		}
	}
}
