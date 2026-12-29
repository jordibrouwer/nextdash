package app

import (
	"errors"
	"strings"
	"time"
)

/*
What a monitored bookmark depends on, and what that means for its alerts.

A server that goes down takes everything on it down, and each service then sent
its own "offline" and, later, its own "back online". A bookmark can name the one
it runs on; while that one is failing the services on it say nothing, and its own
alert says how many there are.

A held outage is never stamped as alerted. That is what makes the rest follow:
no "back online" for something nobody was told about, and a service that stays
down after its server came back still gets its alert.

One level only. A bookmark that depends on another cannot be depended on, and
such a link in a stored file is ignored: two bookmarks naming each other would
otherwise hold each other's alerts for ever.
*/

var errDependsOn = errors.New("a bookmark can only depend on another monitored bookmark that depends on nothing itself")

// healthDependencies is every dependency that counts right now.
type healthDependencies struct {
	parent     map[string]string // URL key of a service -> URL key of what it depends on
	dependents map[string]int    // URL key -> how many monitored URLs depend on it
}

// healthDependenciesOf reads the dependencies from the bookmarks. One whose
// parent is gone, is not monitored, or sends no alerts of its own (muted, or
// told that being broken is fine) does not count: nobody would hear a thing.
func healthDependenciesOf(bookmarks []Bookmark, now time.Time) healthDependencies {
	monitored, quiet, wants := map[string]bool{}, map[string]bool{}, map[string]string{}
	for _, bm := range bookmarks {
		key := canonicalBookmarkURLKey(bm.URL)
		if key == "" || !bm.Monitor {
			continue
		}
		monitored[key] = true
		if silence := alertSilenceFor(bm, now); bm.NotifyMuted || silence.broken {
			quiet[key] = true
		}
		// The same URL on two pages is one monitor: the first link found counts.
		if bm.DependsOn != "" && wants[key] == "" {
			wants[key] = canonicalBookmarkURLKey(bm.DependsOn)
		}
	}
	deps := healthDependencies{parent: map[string]string{}, dependents: map[string]int{}}
	for key, parent := range wants {
		if parent == key || !monitored[parent] || quiet[parent] || wants[parent] != "" {
			continue
		}
		deps.parent[key] = parent
		deps.dependents[parent]++
	}
	return deps
}

// applyShortestIntervals checks a parent at least as often as the services on
// it: with a slower one the services would reach their alert first.
func (d healthDependencies) applyShortestIntervals(shortest map[string]int) {
	for key, parent := range d.parent {
		if minutes, ok := shortest[key]; ok && minutes < shortest[parent] {
			shortest[parent] = minutes
		}
	}
}

// dependentsOf is how many services an alert about t speaks for.
func dependentsOf(d healthDependencies, t monitorTransition) int {
	if t.checkID != "" {
		return 0
	}
	return d.dependents[t.key]
}

// failuresSinceParentReturned counts a service's failed checks since the last
// failed check of its parent's last announced outage. A service that starts a
// little after its server then gets the usual number of checks before its alert.
func failuresSinceParentReturned(samples, parent []HealthSample) int {
	returned := int64(0)
	for i := len(parent) - 1; i >= 0; i-- {
		if parent[i].Up {
			continue
		}
		if currentOutageAlerted(parent[:i+1]) {
			returned = parent[i].T
		}
		break
	}
	count := 0
	for i := len(samples) - 1; i >= 0 && !samples[i].Up && samples[i].T > returned; i-- {
		count++
	}
	return count
}

// checkDependsOn turns the address a client names into the key that is stored,
// or refuses it. Empty clears the link.
func checkDependsOn(bookmarks []Bookmark, ownURL, raw string) (string, error) {
	if strings.TrimSpace(raw) == "" {
		return "", nil
	}
	own, parent := canonicalBookmarkURLKey(ownURL), canonicalBookmarkURLKey(raw)
	found := false
	for _, bm := range bookmarks {
		key := canonicalBookmarkURLKey(bm.URL)
		if key == own && canonicalBookmarkURLKey(bm.DependsOn) == parent {
			return parent, nil // what is stored already, whatever became of it
		}
	}
	for _, bm := range bookmarks {
		key := canonicalBookmarkURLKey(bm.URL)
		if key == parent && bm.Monitor {
			found = true
		}
		if (key == parent && bm.DependsOn != "") || (key != own && canonicalBookmarkURLKey(bm.DependsOn) == own) {
			return "", errDependsOn
		}
	}
	if !found || parent == own {
		return "", errDependsOn
	}
	return parent, nil
}
