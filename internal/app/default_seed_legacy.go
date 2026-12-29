package app

/*
The starter pages as every install up to v1.38 got them: 98 links on two
pages. Nothing writes them any more. They are kept so an install that never
touched them is still recognised: "start with an empty page", a ready-made
page and "replace starter links" may take their place, and an Undo can put
them back.
*/

// legacyNewsPageID is the second starter page of those installs.
const legacyNewsPageID = 2

// legacyMainPage is main as it was.
func legacyMainPage() PageWithBookmarks {
	return PageWithBookmarks{
		Page: Page{
			ID:   1,
			Name: "main",
		},
		Categories: []Category{
			{ID: "development", Name: "Development"},
			{ID: "docker", Name: "Docker"},
			{ID: "unraid", Name: "Unraid"},
			{ID: "selfhosted", Name: "Self-hosted"},
			{ID: "tools", Name: "Tools"},
			{ID: "daily", Name: "Daily"},
		},
		Widgets: []Widget{
			{ID: defaultHealthWidgetID, Type: WidgetTypeHealth, Config: map[string]any{}},
			{ID: defaultTrendWidgetID, Type: WidgetTypeTrend, Config: map[string]any{}},
			{ID: defaultNotesWidgetID, Type: WidgetTypeNotes, Config: notesStarterConfig()},
			{ID: defaultFeedNewsWidgetID, Type: WidgetTypeFeedNews, Config: map[string]any{}},
			defaultGardenWidget(),
		},
		BlockOrder: []string{
			"development",
			defaultNotesWidgetID,
			"docker", "unraid", "selfhosted", "tools", "daily",
			defaultHealthWidgetID,
			defaultTrendWidgetID,
			defaultFeedNewsWidgetID,
			defaultGardenWidgetID,
		},
		Bookmarks: []Bookmark{
			checked(seedLink("nextDash", "https://nextdash.cc/", "N", "development", "dev", "bookmarks", "self-hosted")),
			seedLink("nextDash on GitHub", "https://github.com/jordibrouwer/nextdash", "NG", "development", "dev", "github", "self-hosted"),
			checked(seedLink("GitHub", "https://github.com", "G", "development", "dev", "code")),
			seedLink("GitLab", "https://gitlab.com", "", "development", "dev", "code"),
			seedLink("Stack Overflow", "https://stackoverflow.com", "SO", "development", "dev", "q&a"),
			seedLink("MDN Web Docs", "https://developer.mozilla.org", "MDN", "development", "dev", "docs", "web"),
			seedLink("Go", "https://go.dev", "", "development", "dev", "golang", "docs"),
			seedLink("DevDocs", "https://devdocs.io", "", "development", "dev", "docs"),
			seedLink("regex101", "https://regex101.com", "", "development", "dev", "regex"),
			seedLink("Can I use", "https://caniuse.com", "", "development", "dev", "web"),
			seedLink("Brewed bits", "https://brewedbits.dev", "BB", "development", "dev", "blog"),

			checked(seedLink("Docker Hub", "https://hub.docker.com", "D", "docker", "docker", "containers")),
			seedLink("Docker Docs", "https://docs.docker.com", "DD", "docker", "docker", "docs"),
			seedLink("Compose file reference", "https://docs.docker.com/reference/compose-file/", "", "docker", "docker", "compose", "docs"),
			seedLink("LinuxServer.io", "https://www.linuxserver.io", "LS", "docker", "docker", "containers"),
			seedLink("Portainer Docs", "https://docs.portainer.io", "", "docker", "docker", "docs"),
			seedLink("Dozzle", "https://dozzle.dev", "", "docker", "docker", "logs"),
			seedLink("Traefik Docs", "https://doc.traefik.io/traefik/", "", "docker", "docker", "reverse-proxy"),
			seedLink("Awesome Self-Hosted", "https://github.com/awesome-selfhosted/awesome-selfhosted", "", "docker", "self-hosted", "list"),
			seedLink("TRaSH Guides", "https://trash-guides.info", "", "docker", "media", "guides"),

			checked(seedLink("Unraid", "https://unraid.net", "U", "unraid", "unraid", "nas")),
			seedLink("Unraid Docs", "https://docs.unraid.net", "UD", "unraid", "unraid", "docs"),
			seedLink("Unraid Forums", "https://forums.unraid.net", "UF", "unraid", "unraid", "forum"),
			seedLink("Unraid Blog", "https://unraid.net/blog", "", "unraid", "unraid", "news"),
			seedLink("r/unRAID", "https://www.reddit.com/r/unRAID/", "", "unraid", "unraid", "reddit"),
			seedLink("Community Apps", "https://ca.unraid.net", "", "unraid", "unraid", "apps"),
			seedLink("Spaceinvader One", "https://www.youtube.com/@SpaceinvaderOne", "", "unraid", "unraid", "video"),
			seedLink("Ibracorp Docs", "https://docs.ibracorp.io", "", "unraid", "unraid", "guides"),
			seedLink("Unraid Connect", "https://connect.myunraid.net", "", "unraid", "unraid", "remote"),

			seedLink("r/selfhosted", "https://www.reddit.com/r/selfhosted/", "", "selfhosted", "self-hosted", "reddit"),
			seedLink("r/homelab", "https://www.reddit.com/r/homelab/", "", "selfhosted", "homelab", "reddit"),
			seedLink("selfh.st", "https://selfh.st", "", "selfhosted", "self-hosted", "news"),
			seedLink("Tailscale", "https://login.tailscale.com/admin", "TS", "selfhosted", "vpn", "network"),
			seedLink("Cloudflare", "https://dash.cloudflare.com", "CF", "selfhosted", "dns", "network"),
			seedLink("Proxmox", "https://www.proxmox.com", "", "selfhosted", "homelab", "virtualization"),
			seedLink("Home Assistant", "https://www.home-assistant.io", "HA", "selfhosted", "smart-home", "self-hosted"),
			seedLink("Jellyfin", "https://jellyfin.org", "", "selfhosted", "media", "self-hosted"),

			seedLink("IT-Tools", "https://it-tools.tech", "IT", "tools", "tools", "dev"),
			seedLink("CyberChef", "https://gchq.github.io/CyberChef/", "", "tools", "tools", "security"),
			seedLink("crontab guru", "https://crontab.guru", "", "tools", "tools", "cron"),
			seedLink("explainshell", "https://explainshell.com", "", "tools", "tools", "shell"),
			seedLink("JSON Crack", "https://jsoncrack.com/editor", "", "tools", "tools", "json"),
			seedLink("Excalidraw", "https://excalidraw.com", "", "tools", "tools", "diagrams"),
			seedLink("DNS Checker", "https://dnschecker.org", "", "tools", "tools", "dns"),
			seedLink("SSL Labs", "https://www.ssllabs.com/ssltest/", "", "tools", "tools", "security"),
			seedLink("Cloudflare Speed Test", "https://speed.cloudflare.com", "", "tools", "tools", "network"),

			seedLink("YouTube", "https://youtube.com", "Y", "daily", "video", "entertainment"),
			seedLink("Gmail", "https://mail.google.com", "M", "daily", "mail"),
			seedLink("Google Calendar", "https://calendar.google.com", "C", "daily", "calendar"),
			seedLink("Spotify", "https://open.spotify.com", "", "daily", "music"),
			seedLink("Bluesky", "https://bsky.app", "B", "daily", "social"),
			seedLink("Mastodon", "https://mastodon.social", "", "daily", "social", "fediverse"),
			seedLink("Google Maps", "https://maps.google.com", "", "daily", "maps"),
		},
	}
}

// legacyNewsPage was the second starter page: reading rather than running.
func legacyNewsPage() PageWithBookmarks {
	return PageWithBookmarks{
		Page: Page{
			ID:   legacyNewsPageID,
			Name: "news",
		},
		Categories: []Category{
			{ID: "technews", Name: "Tech news"},
			{ID: "devnews", Name: "Dev & blogs"},
			{ID: "security", Name: "Security"},
			{ID: "communities", Name: "Communities"},
			{ID: "videos", Name: "Videos"},
			{ID: "worldnews", Name: "News"},
		},
		Bookmarks: []Bookmark{
			seedLink("Hacker News", "https://news.ycombinator.com", "H", "technews", "news", "tech"),
			seedLink("Ars Technica", "https://arstechnica.com", "A", "technews", "news", "tech"),
			seedLink("The Verge", "https://www.theverge.com", "V", "technews", "news", "tech"),
			seedLink("ServeTheHome", "https://www.servethehome.com", "", "technews", "news", "homelab", "hardware"),
			seedLink("Phoronix", "https://www.phoronix.com", "", "technews", "news", "linux"),
			seedLink("Tom's Hardware", "https://www.tomshardware.com", "", "technews", "news", "hardware"),
			seedLink("The Register", "https://www.theregister.com", "", "technews", "news", "tech"),
			seedLink("Lobsters", "https://lobste.rs", "", "technews", "news", "dev"),
			seedLink("Slashdot", "https://slashdot.org", "", "technews", "news", "tech"),
			seedLink("Wired", "https://www.wired.com", "", "technews", "news", "tech"),
			seedLink("9to5Linux", "https://9to5linux.com", "", "technews", "news", "linux"),

			seedLink("GitHub Blog", "https://github.blog", "", "devnews", "dev", "github", "blog"),
			seedLink("The Go Blog", "https://go.dev/blog/", "", "devnews", "dev", "golang", "blog"),
			seedLink("Docker Blog", "https://www.docker.com/blog/", "", "devnews", "docker", "blog"),
			seedLink("Cloudflare Blog", "https://blog.cloudflare.com", "", "devnews", "network", "blog"),
			seedLink("Stack Overflow Blog", "https://stackoverflow.blog", "", "devnews", "dev", "blog"),
			seedLink("web.dev", "https://web.dev", "", "devnews", "dev", "web"),
			seedLink("Smashing Magazine", "https://www.smashingmagazine.com", "", "devnews", "dev", "web"),
			seedLink("DEV Community", "https://dev.to", "", "devnews", "dev", "community"),
			seedLink("InfoQ", "https://www.infoq.com", "", "devnews", "dev", "architecture"),
			seedLink("Changelog", "https://changelog.com", "", "devnews", "dev", "podcast"),

			seedLink("Krebs on Security", "https://krebsonsecurity.com", "", "security", "security", "news"),
			seedLink("BleepingComputer", "https://www.bleepingcomputer.com", "BC", "security", "security", "news"),
			seedLink("The Hacker News", "https://thehackernews.com", "", "security", "security", "news"),
			seedLink("Schneier on Security", "https://www.schneier.com", "", "security", "security", "blog"),
			seedLink("Have I Been Pwned", "https://haveibeenpwned.com", "", "security", "security", "privacy"),
			seedLink("CISA KEV Catalog", "https://www.cisa.gov/known-exploited-vulnerabilities-catalog", "", "security", "security", "cve"),
			seedLink("NVD", "https://nvd.nist.gov", "", "security", "security", "cve"),

			seedLink("r/programming", "https://www.reddit.com/r/programming/", "", "communities", "dev", "reddit"),
			seedLink("r/docker", "https://www.reddit.com/r/docker/", "", "communities", "docker", "reddit"),
			seedLink("r/linux", "https://www.reddit.com/r/linux/", "", "communities", "linux", "reddit"),
			seedLink("r/sysadmin", "https://www.reddit.com/r/sysadmin/", "", "communities", "sysadmin", "reddit"),
			seedLink("LWN.net", "https://lwn.net", "", "communities", "linux", "news"),
			seedLink("Tildes", "https://tildes.net", "", "communities", "community", "news"),

			seedLink("Jeff Geerling", "https://www.youtube.com/@JeffGeerling", "", "videos", "video", "homelab"),
			seedLink("Techno Tim", "https://www.youtube.com/@TechnoTim", "", "videos", "video", "homelab"),
			seedLink("Lawrence Systems", "https://www.youtube.com/@LAWRENCESYSTEMS", "", "videos", "video", "network"),
			seedLink("NetworkChuck", "https://www.youtube.com/@NetworkChuck", "", "videos", "video", "network"),
			seedLink("Level1Techs", "https://www.youtube.com/@Level1Techs", "", "videos", "video", "hardware"),
			seedLink("Linus Tech Tips", "https://www.youtube.com/@LinusTechTips", "", "videos", "video", "hardware"),

			seedLink("BBC News", "https://www.bbc.com/news", "", "worldnews", "news", "world"),
			seedLink("Reuters", "https://www.reuters.com", "", "worldnews", "news", "world"),
			seedLink("AP News", "https://apnews.com", "", "worldnews", "news", "world"),
			seedLink("The Guardian", "https://www.theguardian.com", "", "worldnews", "news", "world"),
			seedLink("NPR", "https://www.npr.org", "", "worldnews", "news", "world"),
			seedLink("DW", "https://www.dw.com/en/", "", "worldnews", "news", "world"),
		},
	}
}
