package app

import (
	"strings"
	"testing"
)

func TestReview2EnvPrefixInCommandIsMasked(t *testing.T) {
	src := "services:\n  db:\n    command: sh -c \"PGPASSWORD=hunter2 pg_dump app\"\n    healthcheck:\n      test: [\"CMD-SHELL\", \"MYSQL_PWD=x TOKEN=hunter2 ping\"]\n"
	out, masked, _ := redactComposeYAML([]byte(src))
	if strings.Contains(string(out), "hunter2") || len(masked) != 2 {
		t.Fatalf("masked %d, view:\n%s", len(masked), out)
	}
	plain := "services:\n  web:\n    command: sh -c \"PORT=80 PASSWORD=$$PW serve --key-file /run/k\"\n"
	if out, _, _ := redactComposeYAML([]byte(plain)); string(out) != plain {
		t.Fatalf("an ordinary command was masked:\n%s", out)
	}
}
