package app

import (
	"bytes"
	"html/template"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

/*
The emergency page: every bookmark, address and note in one HTML file that
needs no server.

When the machine nextDash runs on is down is exactly when the router's address
or the NAS's management page is wanted. The file is written beside the stored
backups after each of them, and can be downloaded at any time.

It holds no stored credential: it is built from the bookmarks alone, and a
password or token written into an address is taken out. Notes are free text and
go in as they are, so the file is as private as the collection itself.
*/

const emergencyPageFile = "nextdash-emergency.html"

// emergencySecretParam is a query parameter whose value does not belong in a
// file that is kept to be passed around the house.
var emergencySecretParam = regexp.MustCompile(`(?i)(token|secret|passw|pwd|api_?key|auth|sig(nature)?$|^key$|session)`)

// emergencyPlainParam is a name that only looks like one of those.
var emergencyPlainParam = regexp.MustCompile(`(?i)^(authors?|author_?(id|name)|authuser)$`)

// Addresses a browser opens as a link from a file on disk. Anything else is
// shown as text.
var emergencyLinkSchemes = map[string]bool{
	"http": true, "https": true, "ftp": true, "ftps": true, "sftp": true,
	"ssh": true, "smb": true, "rdp": true, "vnc": true, "mailto": true,
}

// emergencyAddress is an address without what signs somebody in, and whether it
// may be a link.
func emergencyAddress(raw string) (string, bool) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", false
	}
	parsed.User = nil
	hide := func(query string) string {
		if query == "" {
			return ""
		}
		parts := strings.Split(query, "&")
		for i, part := range parts {
			name, _, has := strings.Cut(part, "=")
			if decoded, err := url.QueryUnescape(name); has && err == nil && emergencySecretParam.MatchString(decoded) && !emergencyPlainParam.MatchString(decoded) {
				parts[i] = name + "=hidden"
			}
		}
		return strings.Join(parts, "&")
	}
	parsed.RawQuery = hide(parsed.RawQuery)
	if strings.Contains(parsed.Fragment, "=") {
		// Escaped already: only as RawFragment is it not escaped a second time.
		raw := hide(parsed.EscapedFragment())
		if decoded, err := url.PathUnescape(raw); err == nil {
			parsed.Fragment, parsed.RawFragment = decoded, raw
		} else {
			parsed.Fragment, parsed.RawFragment = "", ""
		}
	}
	return parsed.String(), emergencyLinkSchemes[strings.ToLower(parsed.Scheme)]
}

type emergencyLink struct {
	Name, Shown, Note, Tags string
	Href                    template.URL
}

type emergencyGroup struct {
	Name  string
	Links []emergencyLink
}

type emergencySection struct {
	Name   string
	Groups []emergencyGroup
}

type emergencyData struct {
	Lang, Title, Meta, Search, Private, NoMatches string
	Sections                                      []emergencySection
}

func (h *Handlers) buildEmergencyPage(now time.Time) ([]byte, error) {
	settings := h.store.GetSettings()
	text := func(key, fallback string) string {
		return localeText(h.files, settings.Language, "emergencyPage."+key, fallback)
	}
	lang := strings.TrimSpace(settings.Language)
	if lang == "" {
		lang = "en"
	}

	data := emergencyData{
		Lang:      lang,
		Title:     text("title", "nextDash emergency page"),
		Search:    text("search", "Search name, address, tag or note"),
		Private:   text("private", "This file holds your addresses and notes. Keep it as private as they are."),
		NoMatches: text("noMatches", "Nothing matches."),
	}
	count := 0
	for _, page := range h.store.GetPages() {
		categories := h.store.GetCategoriesByPage(page.ID)
		byID := map[string]int{}
		groups := make([]emergencyGroup, len(categories))
		for i, c := range categories {
			byID[c.ID] = i
			groups[i].Name = c.Name
		}
		loose := emergencyGroup{Name: text("uncategorised", "No category")}
		for _, bm := range h.store.GetBookmarksByPage(page.ID) {
			address, linkable := emergencyAddress(bm.URL)
			link := emergencyLink{
				Name:  strings.TrimSpace(bm.Name),
				Shown: strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(address, "https://"), "http://"), "/"),
				Note:  strings.TrimSpace(bm.Note),
				Tags:  strings.Join(bm.Tags, ", "),
			}
			if link.Name == "" {
				link.Name = link.Shown
			}
			if linkable {
				link.Href = template.URL(address) // #nosec G203 -- scheme checked against the list above
			}
			count++
			if i, ok := byID[bm.Category]; ok {
				groups[i].Links = append(groups[i].Links, link)
			} else {
				loose.Links = append(loose.Links, link)
			}
		}
		section := emergencySection{Name: page.Name}
		for _, group := range append(groups, loose) {
			if len(group.Links) > 0 {
				section.Groups = append(section.Groups, group)
			}
		}
		if len(section.Groups) > 0 {
			data.Sections = append(data.Sections, section)
		}
	}
	data.Meta = strings.NewReplacer(
		"{date}", now.Format("2006-01-02 15:04"),
		"{count}", strconv.Itoa(count),
	).Replace(text("meta", "Made {date} · {count} links · works without the server"))

	var out bytes.Buffer
	if err := emergencyTemplate.Execute(&out, data); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

/*
writeEmergencyPage keeps the file beside the stored backups up to date.

Not after a backup that holds far fewer bookmarks than the last full one: that
is the moment the older page is the one to keep. A failure is logged and does
not fail the backup it follows.
*/
func (h *Handlers) writeEmergencyPage() {
	if classified, err := classifyStoredAutoBackups(); err == nil && len(classified) > 0 && classified[0].Class == backupShrunk {
		return
	}
	data, err := h.buildEmergencyPage(time.Now())
	if err == nil {
		err = writeFileAtomic(filepath.Join(autoBackupDir(), emergencyPageFile), data, 0600)
	}
	if err != nil {
		logWarn(logComponentBackup, "the emergency page could not be written: %v", err)
	}
}

// DownloadEmergencyPage is GET /api/emergency-page: the file, made now.
func (h *Handlers) DownloadEmergencyPage(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	data, err := h.buildEmergencyPage(time.Now())
	if err != nil {
		logError(logComponentBackup, "the emergency page could not be made: %v", err)
		http.Error(w, "Failed to make the emergency page", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+emergencyPageFile+`"`)
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

var emergencyTemplate = template.Must(template.New("emergency").Parse(`<!doctype html>
<html lang="{{.Lang}}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>{{.Title}}</title>
<style>
:root { color-scheme: light dark; }
body { font: 15px/1.5 system-ui, sans-serif; max-width: 60rem; margin: 0 auto; padding: 1.25rem 1rem 3rem; }
h1 { font-size: 1.3rem; margin: 0; }
h2 { font-size: 1.1rem; margin: 1.75rem 0 .5rem; }
h3 { font-size: .95rem; margin: 0 0 .25rem; }
.meta { opacity: .7; font-size: .85rem; margin: .15rem 0; }
input { width: 100%; box-sizing: border-box; font: inherit; padding: .55rem .7rem; margin: 1rem 0 0; }
.groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1.25rem; }
ul { list-style: none; margin: 0; padding: 0; }
li { padding: .35rem 0; border-bottom: 1px solid rgba(128,128,128,.3); overflow-wrap: anywhere; }
.address, .tags, .note { display: block; font-size: .85rem; opacity: .75; }
.note { white-space: pre-wrap; opacity: .9; }
[hidden] { display: none !important; }
@media print { input { display: none; } }
</style>
</head>
<body>
<h1>{{.Title}}</h1>
<p class="meta">{{.Meta}}</p>
<p class="meta">{{.Private}}</p>
<input type="search" id="q" placeholder="{{.Search}}" aria-label="{{.Search}}">
<p id="none" hidden>{{.NoMatches}}</p>
{{range .Sections}}<section>
<h2>{{.Name}}</h2>
<div class="groups">
{{range .Groups}}<div class="group">
<h3>{{.Name}}</h3>
<ul>
{{range .Links}}<li>{{if .Href}}<a href="{{.Href}}">{{.Name}}</a>{{else}}{{.Name}}{{end}}<span class="address">{{.Shown}}</span>{{if .Note}}<span class="note">{{.Note}}</span>{{end}}{{if .Tags}}<span class="tags">{{.Tags}}</span>{{end}}</li>
{{end}}</ul>
</div>
{{end}}</div>
</section>
{{end}}<script>
(function () {
    var q = document.getElementById('q');
    q.addEventListener('input', function () {
        var words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
        var shown = 0;
        document.querySelectorAll('section').forEach(function (section) {
            var inSection = 0;
            section.querySelectorAll('.group').forEach(function (group) {
                var inGroup = 0;
                var where = (section.querySelector('h2').textContent + ' ' + group.querySelector('h3').textContent).toLowerCase();
                group.querySelectorAll('li').forEach(function (row) {
                    var text = row.textContent.toLowerCase() + ' ' + where;
                    var match = words.every(function (w) { return text.indexOf(w) !== -1; });
                    row.hidden = !match;
                    if (match) inGroup += 1;
                });
                group.hidden = !inGroup;
                inSection += inGroup;
            });
            section.hidden = !inSection;
            shown += inSection;
        });
        document.getElementById('none').hidden = shown > 0;
    });
}());
</script>
</body>
</html>
`))
