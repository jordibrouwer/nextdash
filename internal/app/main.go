package app

import (
	"context"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/gorilla/mux"
)

// The embedded copy of static/, templates/ and locales/, handed in by the
// root package at startup.
//
// The //go:embed directive itself cannot live here: embed patterns are
// relative to the directory of the file that carries them and may not climb
// with "..", so the directive has to sit beside the directories it names — in
// the repository root. Run takes the result rather than this package
// re-declaring it, which keeps the asset set a single source.
var embeddedFiles assetFS

// Run starts the server. It is main() in everything but name; the root package
// holds only the embed directive and calls straight through to here.
func Run(files assetFS) {
	embeddedFiles = files
	// Initialize MIME types
	mime.AddExtensionType(".css", "text/css")
	mime.AddExtensionType(".js", "application/javascript")

	// Content-hashed asset URLs. Must run before any template renders so
	// {{asset "..."}} reads from the same source the /static/ handler serves.
	initAssetHashing(embeddedFiles)

	// Initialize the data store
	if err := validateDataDirAtStartup(); err != nil {
		log.Fatalf("%v", err)
	}
	// The demo empties its own data directory before the store opens it, and
	// refuses one that holds a real install.
	if demoMode() {
		if err := prepareDemoDataDir(); err != nil {
			log.Fatalf("%v", err)
		}
		// A daemon and an Unraid server of its own, before anything asks.
		if err := startDemoDocker(); err != nil {
			log.Fatalf("the demo's Docker could not start: %v", err)
		}
		if err := startDemoUnraid(); err != nil {
			log.Fatalf("the demo's Unraid could not start: %v", err)
		}
	}
	// Mirror the log to a ring buffer (and a rotating file) for the in-app log
	// viewer. Installed right after the data dir is known and before anything
	// interesting is logged; stderr still receives every line, so `docker logs`
	// is unaffected. It starts paused — settings are not readable until the
	// store exists a few lines down.
	InitServerLog()
	log.SetOutput(io.MultiWriter(os.Stderr, serverLog))

	store := NewStore()
	// Now that settings are readable, start collecting if the user asked for
	// it. Off by default, so a dashboard nobody debugs pays nothing for the
	// viewer and its log stays genuinely empty.
	startupSettings := store.GetSettings()
	// The environment first, then the settings on top of it: NEXTDASH_LOG_LEVEL
	// keeps working for anyone who set it, and a level chosen in the app wins.
	setLogLevel(os.Getenv("NEXTDASH_LOG_LEVEL"))
	applyLogSettings(startupSettings)
	ConfigureServerLog(
		startupSettings.ServerLogEnabled,
		startupSettings.ServerLogRetentionMode,
		startupSettings.ServerLogRetentionHours,
		startupSettings.ServerLogMaxEntries,
	)
	if strings.TrimSpace(os.Getenv("NEXTDASH_DATA_DIR")) != "" {
		logInfo(logComponentServer, "data directory: %s", ResolveDataDir())
	}
	warnAboutWeakTokens()

	// Expire trashed bookmarks past their 30 days. Retention otherwise rides
	// along with writes, so an instance that was off for a month would keep
	// showing items it should have dropped until the next delete.
	if removed, err := store.PruneTrash(); err != nil {
		logWarn(logComponentStore, "expired trash could not be cleared away (%v); it will be tried again at the next start", err)
	} else if removed > 0 {
		logInfo(logComponentStore, "cleared %s from the trash", plural(removed, "expired item", "expired items"))
	}

	// Temp files of writes an earlier stop cut off, an hour old or more.
	cleanStaleTempFiles()

	// Initialize handlers
	handlers := NewHandlers(store, embeddedFiles)
	// The sources that reach the network through the handler's own client, so
	// they inherit the SSRF checks and the rate limiting rather than each
	// arranging their own.
	handlers.registerHandlerSources()
	// Same wiring for outgoing deliveries: whether a webhook may reach a local
	// address is this install's setting, not a decision webhooks.go can make on
	// its own.
	handlers.RegisterWebhookDelivery()
	if demoMode() {
		if err := handlers.resetDemo(); err != nil {
			log.Fatalf("the demo could not be seeded: %v", err)
		}
		handlers.fetchDemoIconsOnce()
		logInfo(logComponentServer, "demo mode: data resets every %s, and after %s without a change", demoResetEvery(), demoIdleAfter())
	}

	// Create router
	r := mux.NewRouter()
	// Anything the routes below do not match. Without this, net/http answers
	// with its own plain "404 page not found" on a white page and no way back.
	r.NotFoundHandler = http.HandlerFunc(handlers.NotFoundHandler)

	// Routes
	r.HandleFunc("/version", Version).Methods("GET")
	r.HandleFunc("/robots.txt", robotsTxt).Methods("GET", "HEAD")
	r.HandleFunc("/manifest.webmanifest", handlers.WebAppManifest).Methods("GET")
	// The address bar as a search box; see opensearch.go.
	r.HandleFunc("/opensearch.xml", handlers.OpenSearchDescription).Methods("GET")
	r.HandleFunc("/opensearch-web.xml", handlers.OpenSearchWebDescription).Methods("GET")
	// Served from the root because a service worker's scope cannot rise above its
	// own path; from /static/ it could not control the dashboard.
	r.HandleFunc("/push-service-worker.js", handlers.PushServiceWorker).Methods("GET")
	r.HandleFunc("/", handlers.Dashboard).Methods("GET")
	r.HandleFunc("/health", handlers.HealthPage).Methods("GET")
	// The read-only status page behind its secret link. No write token: the
	// link is the key, and every failure looks like any unknown address.
	r.HandleFunc("/s/{token}", handlers.StatusPageView).Methods("GET")
	r.HandleFunc("/s/{token}/data.json", handlers.StatusPageData).Methods("GET")
	// The page as a badge, whole or per service (status_page_badge.go).
	r.HandleFunc("/s/{token}/badge.svg", handlers.StatusPageBadge).Methods("GET")
	r.HandleFunc("/config", handlers.Config).Methods("GET")
	r.HandleFunc("/colors", handlers.Colors).Methods("GET")
	r.HandleFunc("/api/bookmarks", handlers.GetBookmarks).Methods("GET")
	r.HandleFunc("/api/bookmarks", handlers.SaveBookmarks).Methods("POST")
	r.HandleFunc("/api/bookmarks", handlers.DeleteBookmark).Methods("DELETE")
	r.HandleFunc("/api/bookmarks", handlers.PatchBookmarks).Methods("PATCH", "OPTIONS")
	r.HandleFunc("/api/bookmarks/add", handlers.AddBookmark).Methods("POST")
	r.HandleFunc("/api/bookmarks/quick-check", handlers.QuickCheckBookmark).Methods("GET")
	r.HandleFunc("/api/bookmarks/move", handlers.MoveBookmarks).Methods("POST")
	r.HandleFunc("/api/bookmarks/delete", handlers.DeleteHealthBookmarksBulk).Methods("POST")
	r.HandleFunc("/api/bookmarks/https-upgrade", handlers.HTTPSUpgrade).Methods("POST")
	r.HandleFunc("/api/tags/rewrite", handlers.RewriteTag).Methods("POST")
	r.HandleFunc("/api/bookmarks/import-browser", handlers.ImportBrowserBookmarks).Methods("POST")
	// The file itself rather than the browser's reading of it, so an import
	// keeps the tags, notes and dates every export has always carried.
	r.HandleFunc("/api/bookmarks/import-html", handlers.ImportBookmarksHTML).Methods("POST")
	r.HandleFunc("/api/bookmarks/export-html", handlers.ExportBookmarksHTML).Methods("GET")
	// The source register: where bookmarks come from, and what the last round
	// did. Every route is behind the write token -- a source can hold one.
	r.HandleFunc("/api/sources", handlers.ListSourcesHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/sources/{id}", handlers.SaveSourceHandler).Methods("PUT", "OPTIONS")
	r.HandleFunc("/api/sources/{id}", handlers.DeleteSourceHandler).Methods("DELETE", "OPTIONS")
	r.HandleFunc("/api/sources/{id}/forget", handlers.ForgetSourceTokenHandler).Methods("POST", "OPTIONS")
	// GET previews, POST imports. Two calls on purpose: a source that writes on
	// the first click is one nobody clicks twice.
	r.HandleFunc("/api/sources/{id}/run", handlers.RunSourceHandler).Methods("GET", "POST", "OPTIONS")
	r.HandleFunc("/api/bookmarks/prefetch-icons", handlers.PrefetchBookmarkIcons).Methods("POST")
	r.HandleFunc("/api/bookmarks/delete-all", handlers.DeleteAllBookmarks).Methods("POST")
	r.HandleFunc("/api/finders", handlers.GetFinders).Methods("GET")
	r.HandleFunc("/api/finders", handlers.SaveFinders).Methods("POST")
	r.HandleFunc("/api/finders/used", handlers.NoteFinderUsed).Methods("POST")
	r.HandleFunc("/api/status-page", handlers.GetStatusPage).Methods("GET")
	r.HandleFunc("/api/status-page", handlers.SaveStatusPage).Methods("PUT")
	r.HandleFunc("/api/status-page/token", handlers.NewStatusPageLink).Methods("POST")
	r.HandleFunc("/api/status-page/sources", handlers.StatusPageSources).Methods("GET")
	r.HandleFunc("/api/categories", handlers.GetCategories).Methods("GET")
	r.HandleFunc("/api/categories", handlers.SaveCategories).Methods("POST")
	r.HandleFunc("/api/pages", handlers.GetPages).Methods("GET")
	r.HandleFunc("/api/pages", handlers.SavePages).Methods("POST")
	r.HandleFunc("/api/unsorted", handlers.GetUnsorted).Methods("GET")
	// A page's widgets and the order every block on it is drawn in -- category
	// ids and widget ids in one list, so a widget can sit between categories.
	r.HandleFunc("/api/pages/{id:[0-9]+}/blocks", handlers.GetPageBlocksHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/pages/{id:[0-9]+}/blocks", handlers.SavePageBlocksHandler).Methods("PUT", "OPTIONS")
	r.HandleFunc("/api/pages/{id:[0-9]+}/widgets/{widget}/duplicate", handlers.DuplicateWidgetHandler).Methods("POST", "OPTIONS")
	// Earlier layouts and earlier states of the links, as one timeline (page_history_handlers.go).
	r.HandleFunc("/api/pages/{id:[0-9]+}/history", handlers.PageHistoryHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/pages/{id:[0-9]+}/history/{entry}/restore", handlers.RestorePageHistoryHandler).Methods("POST", "OPTIONS")
	// Page templates: one page as a file to share, and back in as a new page.
	r.HandleFunc("/api/pages/{id:[0-9]+}/template/hosts", handlers.PageTemplateHosts).Methods("GET")
	r.HandleFunc("/api/pages/{id:[0-9]+}/template", handlers.ExportPageTemplate).Methods("POST")
	r.HandleFunc("/api/pages/template", handlers.ImportPageTemplate).Methods("POST")
	r.HandleFunc("/api/page-templates/bundled", handlers.BundledTemplates).Methods("GET")
	r.HandleFunc("/api/page-templates/bundled/{id:[a-z-]+}", handlers.BundledTemplateFile).Methods("GET")
	r.HandleFunc("/api/onboarding/template", handlers.ApplyOnboardingTemplate).Methods("POST")
	r.HandleFunc("/api/onboarding/start-empty", handlers.StartEmptyOnboarding).Methods("POST")
	r.HandleFunc("/api/onboarding/choice", handlers.FirstStartChoice).Methods("POST")
	r.HandleFunc("/api/onboarding/own-link", handlers.FirstStartOwnLink).Methods("POST")
	r.HandleFunc("/api/demo", handlers.DemoStatus).Methods("GET")
	r.HandleFunc("/api/data-revision", handlers.GetDataRevision).Methods("GET")
	r.HandleFunc("/static/bundle/dashboard.js", handlers.ServeAssetBundle).Methods("GET")
	r.HandleFunc("/static/bundle/dashboard.css", handlers.ServeAssetBundle).Methods("GET")
	r.HandleFunc("/static/bundle/views.css", handlers.ServeAssetBundle).Methods("GET")
	r.HandleFunc("/static/bundle/search.js", handlers.ServeAssetBundle).Methods("GET")
	// Source maps for the script bundles, so a stack trace names the file the
	// code was written in rather than the concatenation it ended up in.
	r.HandleFunc("/static/bundle/dashboard.js.map", handlers.ServeAssetBundle).Methods("GET")
	r.HandleFunc("/static/bundle/search.js.map", handlers.ServeAssetBundle).Methods("GET")
	r.HandleFunc("/api/app-version", handlers.AppVersion).Methods("GET")
	r.HandleFunc("/api/update-status", handlers.GetUpdateStatus).Methods("GET")
	r.HandleFunc("/api/about-info", handlers.GetAboutInfo).Methods("GET")
	r.HandleFunc("/api/pages/{id:[0-9]+}", handlers.DeletePage).Methods("DELETE")
	r.HandleFunc("/api/reset", handlers.ResetAllData).Methods("POST")
	r.HandleFunc("/api/settings", handlers.GetSettings).Methods("GET")
	r.HandleFunc("/api/settings", handlers.SaveSettings).Methods("POST")
	r.HandleFunc("/api/holiday-look/restore", handlers.RestoreHolidayLook).Methods("POST")
	r.HandleFunc("/api/settings/look-defaults", handlers.GetLookDefaults).Methods("GET")
	r.HandleFunc("/api/favicon", handlers.UploadFavicon).Methods("POST")
	r.HandleFunc("/api/font", handlers.UploadFont).Methods("POST")
	r.HandleFunc("/api/icon", handlers.UploadIcon).Methods("POST")
	r.HandleFunc("/api/icon/from-url", handlers.UploadIconFromURL).Methods("POST")
	r.HandleFunc("/api/icon-sets/match", handlers.IconSetsMatchHandler).Methods("POST")
	r.HandleFunc("/api/icon-sets/search", handlers.IconSetsSearchHandler).Methods("GET")
	r.HandleFunc("/api/icon-sets/suggest", handlers.IconSetsSuggestHandler).Methods("GET")
	r.HandleFunc("/api/icon-sets/adopt", handlers.IconSetsAdoptHandler).Methods("POST")
	r.HandleFunc("/api/colors", handlers.GetColors).Methods("GET")
	r.HandleFunc("/api/colors", handlers.SaveColors).Methods("POST")
	r.HandleFunc("/api/colors/reset", handlers.ResetColors).Methods("POST")
	r.HandleFunc("/api/colors/custom-themes", handlers.GetCustomThemesList).Methods("GET")
	r.HandleFunc("/api/theme.css", handlers.CustomThemeCSS).Methods("GET")
	r.HandleFunc("/api/themes/meta", handlers.ThemeMeta).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/themes/backdrops", handlers.ThemeBackdrops).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/themes/defaults", handlers.ThemeDefaults).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/push/public-key", handlers.PushPublicKey).Methods("GET")
	r.HandleFunc("/api/push/devices", handlers.ListPushDevices).Methods("GET")
	r.HandleFunc("/api/push/subscribe", handlers.SubscribePush).Methods("POST")
	r.HandleFunc("/api/push/unsubscribe", handlers.UnsubscribePush).Methods("POST")
	r.HandleFunc("/api/push/test", handlers.TestPushNotification).Methods("POST")
	r.HandleFunc("/api/backup", handlers.Backup).Methods("GET")
	r.HandleFunc("/api/emergency-page", handlers.DownloadEmergencyPage).Methods("GET")
	r.HandleFunc("/api/auto-backups", handlers.ListAutoBackups).Methods("GET")
	r.HandleFunc("/api/auto-backups/download", handlers.DownloadAutoBackup).Methods("GET")
	r.HandleFunc("/api/auto-backups", handlers.DeleteAutoBackup).Methods("DELETE")
	r.HandleFunc("/api/auto-backups/run", handlers.RunAutoBackup).Methods("POST")
	r.HandleFunc("/api/auto-backups/shrink", handlers.AutoBackupShrink).Methods("GET")
	r.HandleFunc("/api/auto-backups/shrink-ok", handlers.ConfirmAutoBackupShrink).Methods("POST")
	r.HandleFunc("/api/auto-backups/restore", handlers.RestoreAutoBackup).Methods("POST")
	r.HandleFunc("/api/logs", handlers.GetServerLog).Methods("GET")
	r.HandleFunc("/api/logs", handlers.ClearServerLog).Methods("DELETE")
	r.HandleFunc("/api/logs/download", handlers.DownloadServerLog).Methods("GET")
	r.HandleFunc("/api/import", handlers.Import).Methods("POST")
	r.HandleFunc("/api/ping", handlers.PingURL).Methods("GET")

	// New feature endpoints
	r.HandleFunc("/api/duplicates", handlers.CheckDuplicates).Methods("GET")
	r.HandleFunc("/api/health", handlers.Health).Methods("GET")
	r.HandleFunc("/api/live", handlers.LiveStream).Methods("GET")
	r.HandleFunc("/api/bookmark-health", handlers.GetBookmarkHealth).Methods("GET")
	r.HandleFunc("/api/net/capabilities", handlers.GetNetCapabilities).Methods("GET")
	r.HandleFunc("/api/service", handlers.ServiceViewHandler).Methods("GET")
	r.HandleFunc("/api/net/checks", handlers.GetNetChecks).Methods("GET")
	r.HandleFunc("/api/net/checks", handlers.PutNetChecks).Methods("PUT")
	r.HandleFunc("/api/net/history", handlers.GetNetHistory).Methods("GET")
	r.HandleFunc("/api/net/trend", handlers.GetNetTrend).Methods("GET")
	r.HandleFunc("/api/net/dashboard", handlers.GetNetDashboard).Methods("GET")
	r.HandleFunc("/api/net/run", handlers.RunNetTest).Methods("POST")
	r.HandleFunc("/api/net/accept-baseline", handlers.AcceptNetBaseline).Methods("POST")
	// The daily points alone, without building a report for them.
	r.HandleFunc("/api/health/trend", handlers.GetHealthTrend).Methods("GET")
	// The five most recent posts from nextdash.cc, fetched by the server so the
	// page never talks to another host and one fetch serves every reader.
	r.HandleFunc("/api/site-news", handlers.GetSiteNews).Methods("GET")
	r.HandleFunc("/api/feeds/watch", handlers.GetFeedWatches).Methods("GET")
	r.HandleFunc("/api/feeds/watch/items", handlers.GetFeedWatchItems).Methods("GET")
	r.HandleFunc("/api/feeds/watch/candidates", handlers.GetFeedWatchCandidates).Methods("GET")
	r.HandleFunc("/api/feeds/watch", handlers.WatchFeeds).Methods("POST")
	r.HandleFunc("/api/feeds/watch/feed", handlers.UpdateFeedWatch).Methods("POST")
	r.HandleFunc("/api/feeds/watch/interval", handlers.SetFeedWatchInterval).Methods("POST")
	r.HandleFunc("/api/feeds/unwatch", handlers.UnwatchFeeds).Methods("POST")
	r.HandleFunc("/api/feeds/watch/seen", handlers.MarkFeedWatchSeen).Methods("POST")
	r.HandleFunc("/api/feeds/watch/read", handlers.MarkFeedWatchRead).Methods("POST")
	r.HandleFunc("/api/feeds/watch/poll", handlers.PollFeedWatchesNow).Methods("POST")
	r.HandleFunc("/api/feeds/watch/retry", handlers.RetryFeedWatch).Methods("POST")
	// Counters about watched feeds for Config → Stats (feed_stats.go).
	r.HandleFunc("/api/feeds/stats", handlers.GetFeedStats).Methods("GET")
	r.HandleFunc("/api/feeds/stats/reset", handlers.ResetFeedStats).Methods("POST")
	r.HandleFunc("/api/health/cache-scan", handlers.CacheScanResult).Methods("POST")
	r.HandleFunc("/api/health/update-status", handlers.UpdateBookmarkHealthStatus).Methods("POST")
	r.HandleFunc("/api/health/statuses", handlers.UpdateBookmarkHealthStatuses).Methods("POST")
	r.HandleFunc("/api/health/retest-all", handlers.RetestAll).Methods("POST")
	r.HandleFunc("/api/health/check-mode-all", handlers.SetAllCheckModes).Methods("POST")
	r.HandleFunc("/api/health/check-mode", handlers.SetBookmarkCheckMode).Methods("POST")
	// The secrets a check sends, in their own file outside the backup.
	// Host figures for the system widgets: read-only, and only what was
	// mounted in for them.
	r.HandleFunc("/api/system/metrics", handlers.SystemMetricsHandler).Methods("GET")
	// Which disks this machine has, so the settings can offer them rather
	// than asking somebody to type a mountpoint from memory.
	r.HandleFunc("/api/system/mounts", handlers.SystemMountsHandler).Methods("GET")
	// The Docker view. Reading needs NEXTDASH_DOCKER_SOCKET; every POST below
	// also needs NEXTDASH_DOCKER_CONTROL=1 and passes the write token.
	r.HandleFunc("/api/docker/status", handlers.DockerStatusHandler).Methods("GET")
	r.HandleFunc("/api/docker/hosts", handlers.DockerHostsListHandler).Methods("GET")
	r.HandleFunc("/api/docker/hosts", handlers.DockerHostAddHandler).Methods("POST")
	r.HandleFunc("/api/docker/hosts/test", handlers.DockerHostTestHandler).Methods("POST")
	r.HandleFunc("/api/docker/hosts/{id}", handlers.DockerHostUpdateHandler).Methods("PUT")
	r.HandleFunc("/api/docker/hosts/{id}", handlers.DockerHostRemoveHandler).Methods("DELETE")
	r.HandleFunc("/api/docker/containers", handlers.DockerContainersHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}", handlers.DockerContainerDetailHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/env/{name}", handlers.DockerContainerEnvHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/stats", handlers.DockerContainerStatsHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/logs", handlers.DockerContainerLogsHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/logs/stream", handlers.DockerContainerLogStreamHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/health", handlers.DockerContainerHealthHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/timeline", handlers.DockerContainerTimelineHandler).Methods("GET")
	r.HandleFunc("/api/docker/history", handlers.DockerHistoryHandler).Methods("GET")
	r.HandleFunc("/api/timeline", handlers.TimelineHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/changelog", handlers.DockerChangelogHandler).Methods("GET")
	r.HandleFunc("/api/docker/updates", handlers.DockerUpdatesHandler).Methods("GET")
	r.HandleFunc("/api/docker/github-token", handlers.DockerGitHubTokenHandler).Methods("GET", "PUT", "DELETE")
	r.HandleFunc("/api/web-search/brave-key", handlers.WebSearchBraveKeyHandler).Methods("GET", "PUT", "DELETE")
	r.HandleFunc("/api/ai/key", handlers.AIKeyHandler).Methods("GET", "PUT", "DELETE")
	r.HandleFunc("/api/ai/status", handlers.AIStatusHandler).Methods("GET")
	r.HandleFunc("/api/ai/test", handlers.AITestHandler).Methods("POST")
	r.HandleFunc("/api/ai/ask", handlers.AIAskHandler).Methods("POST")
	r.HandleFunc("/api/ai/conversations", handlers.AIConversationsHandler).Methods("GET")
	r.HandleFunc("/api/ai/conversations", handlers.AIDeleteAllConversationsHandler).Methods("DELETE")
	r.HandleFunc("/api/ai/conversations/{id}", handlers.AIConversationHandler).Methods("GET")
	r.HandleFunc("/api/ai/conversations/{id}", handlers.AIDeleteConversationHandler).Methods("DELETE")
	r.HandleFunc("/api/ai/proposals/apply-all", handlers.AIApplyAllHandler).Methods("POST")
	r.HandleFunc("/api/ai/proposals/{id}/apply", handlers.AIApplyHandler).Methods("POST")
	r.HandleFunc("/api/ai/proposals/{id}/skip", handlers.AISkipHandler).Methods("POST")
	// Web search through the reader's chosen engine; see web_search.go.
	r.HandleFunc("/api/web-search", handlers.WebSearchHandler).Methods("GET")
	r.HandleFunc("/api/web-search/status", handlers.WebSearchStatusHandler).Methods("GET")
	registerUnraidRoutes(r, handlers)
	registerDiscoveryRoutes(r, handlers)
	r.HandleFunc("/api/docker/updates/check", handlers.DockerUpdatesCheckHandler).Methods("POST")
	r.HandleFunc("/api/docker/updates/choice", handlers.DockerUpdateChoiceHandler).Methods("POST")
	r.HandleFunc("/api/docker/disk", handlers.DockerDiskHandler).Methods("GET")
	r.HandleFunc("/api/docker/prune/{kind}", handlers.DockerPruneHandler).Methods("POST")
	r.HandleFunc("/api/docker/binds/measure", handlers.DockerBindMeasureHandler).Methods("POST")
	r.HandleFunc("/api/docker/volumes/{name}", handlers.DockerVolumeRemoveHandler).Methods("DELETE")
	r.HandleFunc("/api/docker/containers/{id}/{action}", handlers.DockerActionHandler).Methods("POST")
	// Updates nextDash was stopped in the middle of: listed for the bell, and
	// put back or finished only when the person picks one (docker_interrupted.go).
	r.HandleFunc("/api/docker/interrupted", handlers.DockerInterruptedHandler).Methods("GET")
	r.HandleFunc("/api/docker/interrupted/{action}", handlers.DockerInterruptedActionHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/files", handlers.DockerComposeFilesHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/files/value", handlers.DockerComposeValueHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/files/raw", handlers.DockerComposeRawHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/files", handlers.DockerComposeSaveHandler).Methods("PUT")
	r.HandleFunc("/api/docker/compose/{project}/backups", handlers.DockerComposeBackupsHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/backups/{stamp}/raw", handlers.DockerComposeBackupRawHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/backups/{stamp}/restore", handlers.DockerComposeRestoreHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/check", handlers.DockerComposeCheckHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/logs/stream", handlers.DockerComposeLogStreamHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/summary", handlers.DockerComposeSummaryHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/watches", handlers.DockerComposeWatchesHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/watch", handlers.DockerComposeWatchHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/watch/restore", handlers.DockerComposeWatchRestoreHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/watch/dismiss", handlers.DockerComposeWatchDismissHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/backups/{stamp}/diff", handlers.DockerComposeBackupDiffHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/preview", handlers.DockerComposePreviewHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/{action}", handlers.DockerComposeRunHandler).Methods("POST")
	// The one widget that reads from outside, by widget id rather than by URL.
	r.HandleFunc("/api/widgets/custom", handlers.CustomWidgetHandler).Methods("GET", "OPTIONS")
	// The same fetch, made once on demand and answered in full: what the
	// service said as well as what the paths made of it, so a tile can be
	// written against the document rather than guessed at.
	r.HandleFunc("/api/widgets/custom/test", handlers.CustomWidgetTestHandler).Methods("POST", "OPTIONS")
	// The calendar widget's feed: one address for the whole install, read by
	// widget id so the request never carries the address itself.
	r.HandleFunc("/api/widgets/calendar", handlers.CalendarWidgetHandler).Methods("GET", "OPTIONS")
	// The notes widget's parsing and edits, for the default "On the server"
	// setting. They carry text in and text out and touch no stored data.
	r.HandleFunc("/api/widgets/notes/render", handlers.NotesRenderHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/notes/command", handlers.NotesCommandHandler).Methods("POST", "OPTIONS")
	// The RSS tile's feeds, read by widget id for the same reason: the
	// addresses are stored, never sent with the request.
	r.HandleFunc("/api/widgets/rss", handlers.RSSWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/title-rewrite", handlers.TitleRewritePreview).Methods("POST")
	r.HandleFunc("/api/widgets/jellyfin", handlers.JellyfinWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/jellyfin/image", handlers.JellyfinImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/jellyfin/setup", handlers.JellyfinSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/jellyfin-playing", handlers.JellyfinPlayingHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/jellyfin-playing/image", handlers.JellyfinPlayingImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/emby", handlers.EmbyHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/emby/image", handlers.EmbyImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/emby/setup", handlers.EmbySetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/emby-playing", handlers.EmbyPlayingHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/emby-playing/image", handlers.EmbyPlayingImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/plex", handlers.PlexHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/plex/image", handlers.PlexImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/plex/setup", handlers.PlexSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/plex-playing", handlers.PlexPlayingHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/plex-playing/image", handlers.PlexPlayingImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/sonarr", handlers.arrWidgetHandler(arrSonarr, WidgetTypeSonarr)).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/sonarr/image", handlers.arrImageHandler(arrSonarr)).Methods("GET")
	r.HandleFunc("/api/widgets/sonarr/setup", handlers.arrSetupHandler(arrSonarr)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/radarr", handlers.arrWidgetHandler(arrRadarr, WidgetTypeRadarr)).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/radarr/image", handlers.arrImageHandler(arrRadarr)).Methods("GET")
	r.HandleFunc("/api/widgets/radarr/setup", handlers.arrSetupHandler(arrRadarr)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/seerr", handlers.seerrWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/seerr/image", handlers.seerrImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/seerr/setup", handlers.seerrSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/qbittorrent", handlers.qbittorrentWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/qbittorrent/setup", handlers.qbittorrentSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/sabnzbd", handlers.sabnzbdWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/sabnzbd/setup", handlers.sabnzbdSetupHandler).Methods("POST", "OPTIONS")
	for _, beszelType := range []WidgetType{WidgetTypeBeszel, WidgetTypeBeszelSystem, WidgetTypeBeszelAttention, WidgetTypeBeszelStorage} {
		r.HandleFunc("/api/widgets/"+string(beszelType), handlers.beszelWidgetHandler(beszelType)).Methods("GET", "OPTIONS")
	}
	r.HandleFunc("/api/widgets/beszel/setup", handlers.beszelSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/adguard", handlers.dnsWidgetHandler(WidgetTypeAdguard, handlers.fetchAdguard)).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/adguard/setup", handlers.dnsSetupHandler("AdGuard", handlers.adguardProbe)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/pihole", handlers.dnsWidgetHandler(WidgetTypePihole, handlers.fetchPihole)).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/pihole/setup", handlers.dnsSetupHandler("Pi-hole", handlers.piholeProbe)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/jellystat", handlers.jellystatWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/jellystat/image", handlers.jellystatImageHandler).Methods("GET")
	r.HandleFunc("/api/widgets/jellystat/setup", handlers.jellystatSetupHandler).Methods("POST", "OPTIONS")
	for _, immichType := range []WidgetType{WidgetTypeImmich, WidgetTypeImmichSlideshow, WidgetTypeImmichAlbums, WidgetTypeImmichPeople, WidgetTypeImmichStatus} {
		r.HandleFunc("/api/widgets/"+string(immichType), handlers.immichWidgetHandler(immichType)).Methods("GET", "OPTIONS")
		if immichType != WidgetTypeImmichStatus {
			r.HandleFunc("/api/widgets/"+string(immichType)+"/image", handlers.immichImageHandler(immichType)).Methods("GET")
		}
	}
	r.HandleFunc("/api/widgets/immich/setup", handlers.immichSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/bazarr", handlers.bazarrWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/bazarr/setup", handlers.bazarrSetupHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/prowlarr", handlers.prowlarrWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/prowlarr/setup", handlers.prowlarrSetupHandler).Methods("POST", "OPTIONS")
	registerGlancesViewRoutes(r, handlers)
	r.HandleFunc("/api/widgets/homeassistant", handlers.homeAssistantWidgetHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/widgets/homeassistant/setup", handlers.homeAssistantSetupHandler).Methods("POST", "OPTIONS")
	// One action route per widget type that can act (widgets_actions.go).
	r.HandleFunc("/api/widgets/homeassistant/action", handlers.widgetActionHandler(WidgetTypeHomeAssistant)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/qbittorrent/action", handlers.widgetActionHandler(WidgetTypeQBittorrent)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/sabnzbd/action", handlers.widgetActionHandler(WidgetTypeSABnzbd)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/seerr/action", handlers.widgetActionHandler(WidgetTypeSeerr)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/sonarr/action", handlers.widgetActionHandler(WidgetTypeSonarr)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/radarr/action", handlers.widgetActionHandler(WidgetTypeRadarr)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/pihole/action", handlers.widgetActionHandler(WidgetTypePihole)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/widgets/adguard/action", handlers.widgetActionHandler(WidgetTypeAdguard)).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/health/credentials", handlers.HealthCredentialsHandler).Methods("GET", "PUT", "DELETE", "OPTIONS")
	r.HandleFunc("/api/health/credentials/reveal", handlers.HealthCredentialRevealHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/webhooks", handlers.WebhooksHandler).Methods("GET", "PUT", "DELETE", "OPTIONS")
	r.HandleFunc("/api/webhooks/test", handlers.TestWebhookHandler).Methods("POST", "OPTIONS")
	// Not under /api: an MCP endpoint is a published address that goes into a
	// client's config file, and /mcp is where every client looks first.
	r.HandleFunc("/mcp", handlers.MCPHandler).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/health/expectations", handlers.SetBookmarkExpectations).Methods("POST")
	// The same fields for a list of bookmarks, so muting a dozen during a known
	// outage is one request rather than a dozen dialogs.
	r.HandleFunc("/api/health/expectations-bulk", handlers.SetBookmarkExpectationsBulk).Methods("POST")
	r.HandleFunc("/api/health/ignore", handlers.SetBookmarkHealthIgnores).Methods("POST")
	r.HandleFunc("/api/health/accept-drift", handlers.AcceptDrift).Methods("POST")
	r.HandleFunc("/api/health/check-url", handlers.CheckBookmarkHealthURL).Methods("POST")
	r.HandleFunc("/api/health/open-broken", handlers.OpenBroken).Methods("POST")
	r.HandleFunc("/api/health/merge-duplicates", handlers.MergeDuplicates).Methods("POST")
	r.HandleFunc("/api/health/delete-bookmark", handlers.DeleteHealthBookmark).Methods("POST")
	r.HandleFunc("/api/health/delete-bookmarks", handlers.DeleteHealthBookmarksBulk).Methods("POST")
	r.HandleFunc("/api/health/history-export", handlers.ExportHealthHistory).Methods("GET")
	r.HandleFunc("/api/health/history", handlers.HealthHistoryView).Methods("GET")
	r.HandleFunc("/badge/uptime.svg", handlers.UptimeBadge).Methods("GET")
	r.HandleFunc("/api/notify/quiet", handlers.QuietStatus).Methods("GET")
	r.HandleFunc("/api/notify/pause", handlers.PauseNotifications).Methods("POST")
	r.HandleFunc("/api/checkup/structure", handlers.CheckupStructure).Methods("GET")
	r.HandleFunc("/api/digest/latest", handlers.DigestLatest).Methods("GET")
	r.HandleFunc("/api/streaks", handlers.GetStreaks).Methods("GET")
	r.HandleFunc("/api/reminders/due", handlers.RemindersDue).Methods("GET")
	r.HandleFunc("/api/related", handlers.RelatedLinks).Methods("GET")
	r.HandleFunc("/api/digest/test", handlers.DigestTest).Methods("POST")
	r.HandleFunc("/api/health/archive-snapshot", handlers.ArchiveSnapshot).Methods("GET")
	// Asking the archive to keep a copy, rather than hoping someone already
	// did. Behind the write token: it spends a shared daily budget.
	// The second archive, which keeps what the first was not allowed to.
	r.HandleFunc("/api/health/archive-today", handlers.ArchiveTodayHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/health/archive-save", handlers.SaveArchiveCapture).Methods("POST", "OPTIONS")
	r.HandleFunc("/api/health/archive-save-status", handlers.ArchiveCaptureStatusHandler).Methods("GET", "OPTIONS")
	// The keys, on a route that never hands them back.
	r.HandleFunc("/api/health/archive-settings", handlers.ArchiveSettingsHandler).Methods("GET", "PUT", "OPTIONS")
	// A copy on this disk, through monolith. Behind the write token, captures
	// included: a stored page is the whole content of something the reader chose
	// to keep, which /data/'s unauthenticated allowlist is no place for.
	r.HandleFunc("/api/archives", handlers.LocalArchivesHandler).Methods("GET", "OPTIONS")
	r.HandleFunc("/api/archives/capture", handlers.CaptureLocallyHandler).Methods("POST", "OPTIONS")
	r.PathPrefix("/api/archives/").HandlerFunc(handlers.ServeLocalArchive).Methods("GET")
	r.PathPrefix("/api/archives/").HandlerFunc(handlers.DeleteLocalArchive).Methods("DELETE")
	r.HandleFunc("/api/health/auto-heal-suggest", handlers.AutoHealSuggest).Methods("GET")
	r.HandleFunc("/api/health/auto-heal-apply", handlers.AutoHealApply).Methods("POST")
	r.HandleFunc("/api/health/test-notification", handlers.TestMonitorNotification).Methods("POST")
	r.HandleFunc("/api/bookmark-preview", handlers.GetBookmarkPreview).Methods("GET")
	// Capture from outside the dashboard: the PWA share target and the
	// bookmarklet. Both are GET because neither can set a header — see
	// share_capture.go.
	r.HandleFunc("/share", handlers.ShareTargetCapture).Methods("GET")
	r.HandleFunc("/add", handlers.AddCapture).Methods("GET")
	// "Never mind" on the /add page: a POST with a one-time key, never a GET.
	r.HandleFunc("/add/undo", handlers.AddCaptureUndo).Methods("POST")
	r.HandleFunc("/api/inbox", handlers.GetInbox).Methods("GET")
	r.HandleFunc("/api/inbox", handlers.AddInboxItem).Methods("POST")
	r.HandleFunc("/api/inbox", handlers.DeleteInboxItem).Methods("DELETE")
	r.HandleFunc("/api/inbox", handlers.PatchInboxItem).Methods("PATCH", "OPTIONS")
	r.HandleFunc("/api/inbox", handlers.PutInboxItem).Methods("PUT")
	r.HandleFunc("/api/inbox/batch", handlers.BatchInbox).Methods("POST")
	r.HandleFunc("/api/inbox-stats", handlers.GetInboxStats).Methods("GET")
	// How bookmarks are opened and finders used, per day (usage_stats.go).
	r.HandleFunc("/api/usage-stats", handlers.GetUsageStats).Methods("GET")
	r.HandleFunc("/api/trash", handlers.GetTrash).Methods("GET")
	r.HandleFunc("/api/trash", handlers.AddTrashItems).Methods("POST")
	r.HandleFunc("/api/trash", handlers.DeleteTrashItem).Methods("DELETE")
	r.HandleFunc("/api/trash/restore", handlers.RestoreTrashItem).Methods("POST")
	r.HandleFunc("/api/tags/scan", handlers.TagScan).Methods("POST")
	r.HandleFunc("/api/tags/scan", handlers.TagScanStatus).Methods("GET")
	r.HandleFunc("/api/tags/keywords", handlers.TagKeywords).Methods("GET")
	r.HandleFunc("/api/tags/catalogue", handlers.TagCatalogue).Methods("GET", "POST")
	r.HandleFunc("/api/tags/lookup", handlers.TagLookup).Methods("POST")
	r.HandleFunc("/api/tags/keywords/clear", handlers.TagKeywordsClear).Methods("POST")
	r.HandleFunc("/api/tags/scan/reset", handlers.TagScanReset).Methods("POST")
	r.HandleFunc("/api/previews/clear", handlers.ClearAllBookmarkPreviews).Methods("POST")
	r.HandleFunc("/api/previews/refresh", handlers.RefreshAllBookmarkPreviews).Methods("POST")
	r.HandleFunc("/api/previews/images", handlers.PreviewImageStats).Methods("GET")
	r.HandleFunc("/api/previews/images/clear", handlers.ClearPreviewImages).Methods("POST")
	r.HandleFunc("/api/track-open", handlers.TrackBookmarkOpen).Methods("POST")
	r.HandleFunc("/api/track-search", handlers.TrackSearch).Methods("POST")
	r.HandleFunc("/api/track-keys", handlers.TrackKeys).Methods("POST")
	r.HandleFunc("/api/track-nav", handlers.TrackNav).Methods("POST")
	r.HandleFunc("/api/track-session", handlers.TrackSession).Methods("POST")
	r.HandleFunc("/api/track-clienterror", handlers.TrackClientError).Methods("POST")

	// Data files: uploaded favicons, bookmark icons, cached preview media.
	// See dataFileHandler for why the route names each case rather than
	// serving the directory.
	r.PathPrefix("/data/").HandlerFunc(dataFileHandler(ResolveDataDir()))

	// Locales: prefer on-disk files in dev/Docker mounts, fall back to embed.
	if info, err := os.Stat("locales"); err == nil && info.IsDir() {
		logInfo(logComponentServer, "serving /locales/ from ./locales on disk")
	}
	// One handler for both sources: it reads from disk when there is a disk copy
	// and from the embedded set otherwise, and it can narrow the file to a scope
	// so the dashboard does not fetch the Help tab's prose to draw a label.
	r.PathPrefix("/locales/").HandlerFunc(handlers.LocaleFile)

	// Static: prefer on-disk files so container/dev picks up JS/CSS without rebuild.
	var staticHandler http.Handler
	if info, err := os.Stat("static"); err == nil && info.IsDir() {
		logInfo(logComponentServer, "serving /static/ from ./static on disk")
		staticHandler = http.FileServer(http.Dir("static"))
	} else {
		staticFS, _ := fs.Sub(embeddedFiles, "static")
		staticHandler = http.FileServer(http.FS(staticFS))
	}
	r.PathPrefix("/static/").Handler(http.StripPrefix("/static/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		applyStaticCacheControl(w, r)
		ext := filepath.Ext(r.URL.Path)
		if mimeType := mime.TypeByExtension(ext); mimeType != "" {
			w.Header().Set("Content-Type", mimeType)
		}
		staticHandler.ServeHTTP(w, r)
	})))

	// Get port from environment or use default
	port, err := validateListenPort(os.Getenv("PORT"))
	if err != nil {
		log.Fatalf("%v", err)
	}

	listenAddr, err := validateListenAddr(os.Getenv("NEXTDASH_LISTEN_ADDR"))
	if err != nil {
		log.Fatalf("%v", err)
	}

	srv := &http.Server{
		Addr:              net.JoinHostPort(listenAddr, port),
		Handler:           serverHandler(r),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	// Shutdown waits for handlers but never cancels their requests: end the
	// live streams, or an open dashboard tab holds every restart for 15 seconds.
	srv.RegisterOnShutdown(handlers.live.Close)
	srv.RegisterOnShutdown(endDockerLogStreams)

	// Weekly automatic local backups (keeps the latest few, respects the setting).
	schedulerStop := make(chan struct{})
	handlers.StartAutoBackupScheduler(schedulerStop)
	// Periodic background health rechecks (opt-in, respects the setting + interval).
	handlers.StartHealthRecheckScheduler(schedulerStop)
	// Container image update checks, when an interval is set in Config.
	handlers.StartDockerUpdateScheduler(schedulerStop)
	// The last hour of CPU and memory per container, for the drawer's charts.
	handlers.StartDockerStatsSampler(schedulerStop)
	handlers.StartDockerAutoUpdater(schedulerStop)
	// An update an earlier stop cut off halfway: found once the daemon answers.
	handlers.StartInterruptedUpdateScan(schedulerStop)
	handlers.StartDockerNotifier(schedulerStop)
	handlers.StartUnraidWatcher(schedulerStop)
	// The history of the Glances host, a day of it, while the feature is on.
	handlers.StartGlancesSampler(schedulerStop)
	// Looks through the containers for web apps, every few minutes.
	handlers.StartDiscoveryScheduler(schedulerStop)
	// Ends the quiet hours with one summary, and sends the reminders.
	handlers.StartQuietHoursScheduler(schedulerStop)
	// One digest a week, after the quiet hours.
	handlers.StartDigestScheduler(schedulerStop)
	// The daily ledger behind the streaks and emblems in Config -> Overview.
	handlers.StartStreaksScheduler(schedulerStop)
	// One health trend point a day, also on a day nobody looks.
	handlers.StartHealthTrendScheduler(schedulerStop)
	// Pushes the reminders set on bookmarks when they come due.
	handlers.StartReminderScheduler(schedulerStop)
	// Uptime monitoring for bookmarks opted into the faster monitor tier.
	handlers.StartHealthMonitorScheduler(schedulerStop)
	handlers.StartDomainExpiryScheduler(schedulerStop)
	// Feed polling for bookmarks whose page advertises one (opt-in, same cadence
	// as the background recheck).
	handlers.StartFeedPollScheduler(schedulerStop)
	// Dates the links that are already failing, so a row can say the page has
	// been gone for years rather than only that it broke here on Tuesday.
	handlers.StartArchiveBackfillScheduler(schedulerStop)
	handlers.StartUpdateCheckScheduler(schedulerStop)
	handlers.StartInstallPingScheduler(schedulerStop)
	handlers.StartIconSetsScheduler(schedulerStop)
	// Writes the preview cache out periodically. Beside the others rather than
	// buried in NewHandlers, so it stops when they do.
	handlers.StartPreviewCacheFlushScheduler(schedulerStop)
	// Puts the public demo back to the start (NEXTDASH_DEMO=1 only).
	handlers.StartDemoResetScheduler(schedulerStop)

	go func() {
		logInfo(logComponentServer, "starting on port %s", port)
		shown := net.JoinHostPort(listenAddr, port)
		if listenAddr == "" {
			shown = "localhost:" + port
		} else {
			logInfo(logComponentServer, "listening on %s only", listenAddr)
		}
		logInfo(logComponentServer, "dashboard: http://%s", shown)
		logInfo(logComponentServer, "configuration: http://%s/#config", shown)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	logInfo(logComponentServer, "shutting down")
	// One clock for the whole stop: the background tasks save while the HTTP
	// server drains, and the wait for them ends in time for Docker's SIGKILL.
	backgroundDeadline := time.Now().Add(shutdownBackgroundWait)
	close(schedulerStop)
	// The same clock for the requests still running: with its own fifteen
	// seconds a slow one outlived Docker's ten, and the kill came before the
	// last saves and the cache flush.
	ctx, cancel := context.WithDeadline(context.Background(), backgroundDeadline)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		logError(logComponentServer, "the shutdown did not finish cleanly: %v", err)
	}
	// The schedulers write what they hold once the stop channel closed (the
	// Glances history, a backup under way). Returning before they are done ends
	// the process in the middle of a write.
	finishBackgroundWork(backgroundDeadline)
	// After the drain: a request that finished during it may have changed a cache.
	handlers.FlushCaches()
	logInfo(logComponentServer, "stopped")
}
