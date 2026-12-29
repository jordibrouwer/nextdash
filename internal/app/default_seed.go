package app

import "os"

/*
What a fresh install starts with.

One page of twelve links in three categories: enough for search, tags,
shortcuts and health to show what they do on the first load, and few enough to
clear away in a minute. Whoever wants a fuller start picks a ready-made page.
Up to v1.38 it was 98 links on two pages (default_seed_legacy.go).

The e2e suite resets to this seed before every spec file and was written
against the small one-page seed, so its server runs with NEXTDASH_SEED=minimal
and keeps that one (minimalMainPage).
*/

// defaultTrendWidgetID is the trend widget on main, beside health and notes.
// Fixed for the same reason as defaultHealthWidgetID.
const defaultTrendWidgetID = "w_000000000003"

// minimalSeed says whether this install seeds the small one-page starter set
// instead of the full one.
func minimalSeed() bool {
	return os.Getenv("NEXTDASH_SEED") == "minimal"
}

// defaultSeedPages is every page a fresh install writes, main first.
func defaultSeedPages() []PageWithBookmarks {
	return []PageWithBookmarks{defaultMainPage()}
}

// defaultSeedPageIDs is the page order a fresh install writes.
func defaultSeedPageIDs() []int {
	pages := defaultSeedPages()
	ids := make([]int, 0, len(pages))
	for _, page := range pages {
		ids = append(ids, page.Page.ID)
	}
	return ids
}

// seedLink is one starter bookmark, its status check off: pinging sites
// the reader did not pick is not a fair first start. A handful turn it on
// with checked, so health has something to report.
func seedLink(name, url, shortcut, category string, tags ...string) Bookmark {
	return Bookmark{Name: name, URL: url, Shortcut: shortcut, Category: category, Tags: tags}
}

// checked turns the status check on for a starter bookmark.
func checked(b Bookmark) Bookmark {
	b.CheckStatus = true
	return b
}

// defaultMainPage is the page a fresh install starts on. The first-start
// card reads it too: main still equal to it means nobody has touched it, and
// a template may take its place (isUntouchedMainPage).
func defaultMainPage() PageWithBookmarks {
	if minimalSeed() {
		return minimalMainPage()
	}
	return PageWithBookmarks{
		Page: Page{
			ID:   1,
			Name: "main",
		},
		Categories: []Category{
			{ID: "development", Name: "Development"},
			{ID: "homelab", Name: "Homelab"},
			{ID: "daily", Name: "Daily"},
		},
		/*
		 * Health is the one widget that reads correctly on an install with
		 * no history, counting what the header badge has already fetched.
		 * Trend beside it starts empty and fills in as the checks run, which
		 * is the point of it. Both sit below the links, which are what a
		 * dashboard is opened for. Notes stands among them, with the example
		 * note: it shows what the widget does and is one Edit away from
		 * yours. Empty configs mean every default.
		 */
		Widgets: []Widget{
			{ID: defaultHealthWidgetID, Type: WidgetTypeHealth, Config: map[string]any{}},
			{ID: defaultTrendWidgetID, Type: WidgetTypeTrend, Config: map[string]any{}},
			{ID: defaultNotesWidgetID, Type: WidgetTypeNotes, Config: notesStarterConfig()},
			// Empty until a feed is watched, and says how to start then.
			{ID: defaultFeedNewsWidgetID, Type: WidgetTypeFeedNews, Config: map[string]any{}},
			// Empty until a bookmark is monitored, and says so then.
			defaultGardenWidget(),
		},
		BlockOrder: []string{
			"development",
			"homelab",
			defaultNotesWidgetID,
			"daily",
			defaultHealthWidgetID,
			defaultTrendWidgetID,
			defaultFeedNewsWidgetID,
			defaultGardenWidgetID,
		},
		Bookmarks: []Bookmark{
			// The project itself, twice: the site is where a new install
			// finds out what changed and publishes a feed so Fresh has
			// something to count on day one; the repository is where issues
			// and releases live.
			checked(seedLink("nextDash", "https://nextdash.cc/", "N", "development", "dev", "bookmarks", "self-hosted")),
			seedLink("nextDash on GitHub", "https://github.com/jordibrouwer/nextdash", "NG", "development", "dev", "github", "self-hosted"),
			checked(seedLink("GitHub", "https://github.com", "G", "development", "dev", "code")),
			seedLink("MDN Web Docs", "https://developer.mozilla.org", "MDN", "development", "dev", "docs", "web"),

			checked(seedLink("Docker Hub", "https://hub.docker.com", "D", "homelab", "docker", "containers")),
			checked(seedLink("Unraid", "https://unraid.net", "U", "homelab", "unraid", "nas")),
			seedLink("Home Assistant", "https://www.home-assistant.io", "HA", "homelab", "smart-home", "self-hosted"),
			seedLink("r/selfhosted", "https://www.reddit.com/r/selfhosted/", "", "homelab", "self-hosted", "reddit"),

			seedLink("YouTube", "https://youtube.com", "Y", "daily", "video", "entertainment"),
			seedLink("Gmail", "https://mail.google.com", "M", "daily", "mail"),
			seedLink("Google Calendar", "https://calendar.google.com", "C", "daily", "calendar"),
			seedLink("Hacker News", "https://news.ycombinator.com", "H", "daily", "news", "tech"),
		},
	}
}

// minimalMainPage is the one-page starter set the e2e suite runs against
// (NEXTDASH_SEED=minimal), as it was before the demo set.
func minimalMainPage() PageWithBookmarks {
	page := PageWithBookmarks{
		Page: Page{
			ID:   1,
			Name: "main",
		},
		Categories: []Category{
			{ID: "development", Name: "Development"},
			{ID: "media", Name: "Media"},
			{ID: "social", Name: "Social"},
			{ID: "search", Name: "Search"},
			{ID: "utilities", Name: "Utilities"},
		},
		/*
		 * A health widget, on the page from the first load.
		 *
		 * A page can hold something other than links, and nothing on a
		 * fresh install said so: widgets were a config section you had to
		 * go looking for, which is a poor way to learn that the thing
		 * exists. One block, at the top, reporting the collection it sits
		 * above.
		 *
		 * Health rather than any of the other twelve because it is the only
		 * one that reads correctly on an install with no history: it counts
		 * what the header badge has already fetched, so it says something
		 * true on the first paint rather than "nothing recorded yet". An
		 * inbox tile would be empty, uptime and trend have no samples, and
		 * sources and feeds have nothing registered.
		 *
		 * Empty config on purpose: `show` absent means every figure, which
		 * is what a reader who has not chosen wants. Deletable like any
		 * other seeded row.
		 */
		Widgets: []Widget{
			{ID: defaultHealthWidgetID, Type: WidgetTypeHealth, Config: map[string]any{}},
			// Notes after the links it sits beside, with the example note:
			// it shows what the widget does and is one Edit away from yours.
			{ID: defaultNotesWidgetID, Type: WidgetTypeNotes, Config: notesStarterConfig()},
			{ID: defaultFeedNewsWidgetID, Type: WidgetTypeFeedNews, Config: map[string]any{}},
			// Empty until a bookmark is monitored, and says so then.
			defaultGardenWidget(),
		},
		// The widget leads, then the categories in the order above. Without
		// an explicit order the widget would fall wherever resolveBlockOrder
		// put it, which is after every category it is meant to summarise.
		BlockOrder: []string{
			defaultHealthWidgetID,
			"development", "media", "social", "search", "utilities",
			defaultNotesWidgetID,
			defaultFeedNewsWidgetID,
			defaultGardenWidgetID,
		},
		Bookmarks: []Bookmark{
			// The project's own site, in the seed rather than only behind the
			// "follow it from your own dashboard" button in About: it is the
			// place a new install finds out what changed, it publishes a feed
			// so Fresh has something to count on day one, and a bookmark
			// dashboard whose own site is not on the dashboard is an odd
			// advertisement for itself. Deletable like any other starter row.
			{Name: "nextDash", URL: "https://nextdash.cc/", Shortcut: "N", Category: "development", CheckStatus: false, Tags: []string{"dev", "bookmarks", "self-hosted"}},
			{Name: "GitHub", URL: "https://github.com", Shortcut: "G", Category: "development", CheckStatus: true, Tags: []string{"dev", "code"}},
			{Name: "GitHub Issues", URL: "https://github.com/issues", Shortcut: "GI", Category: "development", CheckStatus: false, Tags: []string{"dev", "github"}},
			{Name: "GitHub Pull Requests", URL: "https://github.com/pulls", Shortcut: "GP", Category: "development", CheckStatus: false, Tags: []string{"dev", "github"}},
			{Name: "Brewed bits", URL: "https://brewedbits.dev", Shortcut: "BB", Category: "development", CheckStatus: false, Tags: []string{"dev", "blog"}},
			{Name: "YouTube", URL: "https://youtube.com", Shortcut: "Y", Category: "media", CheckStatus: false, Tags: []string{"video", "entertainment"}},
			{Name: "YouTube Studio", URL: "https://studio.youtube.com", Shortcut: "YS", Category: "media", CheckStatus: false, Tags: []string{"video", "creator"}},
			{Name: "Bluesky", URL: "https://bsky.app", Shortcut: "B", Category: "social", CheckStatus: false, Tags: []string{"social"}},
			{Name: "Google", URL: "https://google.com", Shortcut: "", Category: "search", CheckStatus: false, Tags: []string{"search"}},
		},
	}
	// The links count as opened once, long ago. Today leaves out what was never
	// opened, and the specs start at the top of the grid, where Today stands.
	// The oldest stamp there is, so nothing reads as recent.
	for i := range page.Bookmarks {
		page.Bookmarks[i].LastOpened = 1
	}
	return page
}

// hasAnyPageFile says whether the data directory already holds a page.
func (fs *FileStore) hasAnyPageFile() bool {
	entries, err := os.ReadDir(fs.dataDir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		if _, ok := parseBookmarkPageIDFromFilename(entry.Name()); ok {
			return true
		}
	}
	return false
}

// defaultSmartTodayPageIDs keeps Today on main: on a page the reader adds it
// would only repeat the links main already offers. Empty means every page,
// which is what the one-page minimal seed has always had.
func defaultSmartTodayPageIDs() []int {
	if minimalSeed() {
		return []int{}
	}
	return []int{1}
}
