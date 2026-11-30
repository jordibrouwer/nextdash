package app

/*
NEXTDASH_OFFLINE: one switch for a server that should not talk to anybody it
was not told to talk to.

The rule that decides what it closes: a request goes out only when the user
named its destination. Their bookmarks' sites (checks, previews, icons, network
checks), their feeds and integrations (widgets, webhooks, alerts, push, the
assistant provider, Raindrop, Brave, container registries once image updates
are switched on, the Wayback keys they entered) were all configured by them,
and stay as they are. What nextDash starts on its own, towards a host the
user never named, is closed:

	the GitHub release check          (DISABLE_UPDATE_CHECK)
	posts from nextdash.cc            (DISABLE_NEWS_FEED)
	the daily install count           (DISABLE_TELEMETRY)
	usage analytics                   (DISABLE_TELEMETRY)
	the app icon sets from jsDelivr   (DISABLE_ICON_SETS)
	weather from Open-Meteo           (browser; also left out of the CSP)
	tag suggestions from Wikidata     (Settings → Find tags online)
	domain expiry lookups over RDAP   (Settings → domain expiry)
	dating dead links in the Wayback index, in the background

A lookup the user starts with a click (an archive capture of one bookmark, a
container's changelog, a video player) is asked for, so it is not on the list.

Each item already had its own switch; this only reads them all as on. The
browser learns it from a meta tag, and Config → Behavior → Privacy says so.
*/

// offlineModeEnv is the variable that switches everything above off at once.
const offlineModeEnv = "NEXTDASH_OFFLINE"

// offlineMode reports whether NEXTDASH_OFFLINE is set to a truthy value.
func offlineMode() bool {
	return envFlag(offlineModeEnv)
}
