package app

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

/* The parts of review 21 that are new functions. */

func TestReview21HomeFolderFromTheMounts(t *testing.T) {
	t.Setenv("NEXTDASH_COMPOSE_HOME", "")
	p := review21Stack(t, "A=1\n", "services:\n  a:\n    image: x\n    volumes: [\"~/data:/data\", \"${HOME}/conf:/conf:ro\"]\n    command: echo ~\n")
	mounted := func(sources ...string) composeProject {
		q, m := p, dockerContainerSummary{}
		raw := []map[string]string{}
		for i, s := range sources {
			raw = append(raw, map[string]string{"Type": "bind", "Source": s, "Destination": []string{"/data", "/conf"}[i]})
		}
		b, _ := json.Marshal(map[string]any{"Mounts": raw})
		if err := json.Unmarshal(b, &m); err != nil {
			t.Fatal(err)
		}
		q.Members = []dockerContainerSummary{m}
		return q
	}
	if home, known := composeHomeOf(mounted("/home/sam/data", "/home/sam/conf")); home != "/home/sam" || !known {
		t.Errorf("from the mounts: %q %v", home, known)
	}
	if home, known := composeHomeOf(mounted("/home/sam/data", "/root/conf")); known {
		t.Errorf("two homes: %q", home)
	}
	if _, known := composeHomeOf(p); known {
		t.Error("nothing runs, and a home was known")
	}
	plain := review21Stack(t, "A=1\n", "services:\n  a:\n    image: x\n    command: echo ~/x\n    volumes: [\"/srv:/srv\"]\n")
	if home, known := composeHomeOf(plain); home != "" || !known {
		t.Errorf("no home folder used: %q %v", home, known)
	}
}

func TestReview21PlexNumbersAndTimeouts(t *testing.T) {
	var row struct {
		A, B, C plexIndex
	}
	if err := json.Unmarshal([]byte(`{"A":"","B":"0","C":7}`), &row); err != nil {
		t.Fatal(err)
	}
	if row.A.n != nil || row.B.n == nil || *row.B.n != 0 || row.C.n == nil || *row.C.n != 7 {
		t.Errorf("%+v", row)
	}
	if got := mediaEpisodeLine(row.C.n, row.A.n, "Daily"); got != "Daily" {
		t.Errorf("%q", got)
	}
	if got := mediaEpisodeLine(row.C.n, row.B.n, "Pilot"); got != "S07E00 · Pilot" {
		t.Errorf("%q", got)
	}
	ctx := context.Background()
	if mediaTimeoutFrom(ctx) != mediaRequestTimeout || mediaTimeoutFrom(withMediaTimeout(ctx, time.Minute)) != time.Minute {
		t.Error("the timeout of a large answer")
	}
}
