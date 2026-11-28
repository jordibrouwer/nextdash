package app

import (
	"testing"
)

/*
A budget for the two bundles every visit to the dashboard downloads and parses
before anything shows: /static/bundle/dashboard.js and dashboard.css, built
from the marked blocks in templates/dashboard.html. Sizes are uncompressed.

Each limit sits about 3% above the size on the day it was set. Growing past it
is allowed, but on purpose: first see whether the new code can wait (the search
and view bundles are only fetched when opened, and lazyLoadedAssets loads a
file on demand). If it has to be in the first load, raise the limit here in the
same commit and say why in the commit message.
*/
const (
	dashboardJSBudget  = 4_360_000
	dashboardCSSBudget = 1_920_000
)

func TestDashboardBundlesStayWithinBudget(t *testing.T) {
	// The repository root, where templates/ and static/ are.
	t.Chdir("../..")
	t.Setenv("NEXTDASH_BUNDLE", "")
	resetAssetBundles()
	t.Cleanup(resetAssetBundles)
	set := buildAssetBundles(nil)

	for _, c := range []struct {
		name, constant string
		bundle         assetBundle
		budget         int
	}{
		{"main JavaScript bundle (dashboard.js)", "dashboardJSBudget", set.js, dashboardJSBudget},
		{"main stylesheet (dashboard.css)", "dashboardCSSBudget", set.css, dashboardCSSBudget},
	} {
		// An empty bundle would pass any budget, so it fails by itself.
		if len(c.bundle.files) == 0 {
			t.Fatalf("the %s is empty: the bundle markers in templates/dashboard.html were not found", c.name)
		}
		size := len(c.bundle.content)
		t.Logf("%s: %d bytes in %d files, budget %d", c.name, size, len(c.bundle.files), c.budget)
		if size > c.budget {
			t.Errorf("the %s is %d bytes, %d over its budget of %d.\n"+
				"Load the new code on demand, or, if it belongs in the first load, raise %s in internal/app/bundle_size_test.go on purpose.",
				c.name, size, size-c.budget, c.budget, c.constant)
		}
	}
}
