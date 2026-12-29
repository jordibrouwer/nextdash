package app

import (
	"embed"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/gorilla/mux"
)

/*
Three page templates ship inside the binary: Homelab, Media server and
Developer. The first-start card offers them on a fresh install, the import
dialog offers them as "Or start from", and the demo seeds its pages from them.

They are ordinary template files, made the way an export makes one, with one
addition an export never writes: each variable carries a Default such as
"http://{server}:8096", so one address fills every service on it.
*/

//go:embed bundled_templates/*.nextdash-page.json
var bundledTemplateFS embed.FS

// bundledTemplateIDs is the order the card and the import dialog show them in.
var bundledTemplateIDs = []string{"homelab", "media-server", "developer"}

// bundledTemplateServer is the token in a Default the one address replaces.
const bundledTemplateServer = "{server}"

func bundledTemplateRaw(id string) ([]byte, bool) {
	for _, known := range bundledTemplateIDs {
		if known == id {
			data, err := bundledTemplateFS.ReadFile("bundled_templates/" + id + ".nextdash-page.json")
			return data, err == nil
		}
	}
	return nil, false
}

func bundledTemplate(id string) (PageTemplate, bool) {
	raw, ok := bundledTemplateRaw(id)
	if !ok {
		return PageTemplate{}, false
	}
	tpl, err := parsePageTemplate(raw)
	return tpl, err == nil
}

/*
expandTemplateDefault fills a variable's Default with the one server address.

The address may be a bare host ("192.168.1.10", "nas.local"), or carry a
scheme or a port. A scheme typed there wins over the Default's: someone who
writes https:// means it for every service. A port typed there wins too. A
Default without {server} (the router's 192.168.1.1) is used as it is. ok is
false for an address that is not a plain host: a path, a query or a user name
have no place in a value that is about to be shared by every link.
*/
func expandTemplateDefault(def, server string) (string, bool) {
	def = strings.TrimSpace(def)
	if def == "" {
		return "", false
	}
	if !strings.Contains(def, bundledTemplateServer) {
		return resolveTemplateValue(def)
	}
	server = strings.TrimRight(strings.TrimSpace(server), "/")
	if server == "" {
		return "", false
	}
	scheme := ""
	if at := strings.Index(server, "://"); at >= 0 {
		scheme = strings.ToLower(server[:at])
		server = server[at+3:]
	}
	typed, err := url.Parse("http://" + server)
	if err != nil || typed.Hostname() == "" || typed.User != nil || typed.Path != "" ||
		typed.RawQuery != "" || typed.Fragment != "" || strings.ContainsAny(server, "/?#@") {
		return "", false
	}
	if scheme != "" && scheme != "http" && scheme != "https" {
		return "", false
	}
	base, err := url.Parse(strings.Replace(def, bundledTemplateServer, "server.invalid", 1))
	if err != nil {
		return "", false
	}
	if scheme == "" {
		scheme = base.Scheme
	}
	port := typed.Port()
	if port == "" {
		port = base.Port()
	}
	host := typed.Hostname()
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	value := scheme + "://" + host
	if port != "" {
		value += ":" + port
	}
	return resolveTemplateValue(value)
}

/*
bundledTemplateValues is the address per variable: what the reader typed
under More, and otherwise the Default filled with the server address.
*/
func bundledTemplateValues(tpl PageTemplate, server string, typed map[string]string) map[string]string {
	values := map[string]string{}
	for _, variable := range tpl.Variables {
		if raw := strings.TrimSpace(typed[variable.Key]); raw != "" {
			values[variable.Key] = raw
			continue
		}
		if value, ok := expandTemplateDefault(variable.Default, server); ok {
			values[variable.Key] = value
		}
	}
	return values
}

/*
isUntouchedMainPage says whether main is still exactly what a fresh install
wrote: the same name, categories, links and widgets, the example note
unedited. Icons, dates and health do not count; they change by themselves.
Only then may a template take its place.
*/
func (h *Handlers) isUntouchedMainPage() bool {
	_, untouched := h.untouchedMainSeed()
	return untouched
}

// untouchedMainSeed is the starter page main still is: today's, or the one an
// install from before v1.39 got.
func (h *Handlers) untouchedMainSeed() (PageWithBookmarks, bool) {
	for _, seed := range []PageWithBookmarks{defaultMainPage(), legacyMainPage()} {
		if h.isUntouchedSeedPage(seed) {
			return seed, true
		}
	}
	return PageWithBookmarks{}, false
}

// isUntouchedSeedPage is the same check for any page the seed writes.
func (h *Handlers) isUntouchedSeedPage(seed PageWithBookmarks) bool {
	page, ok := h.readTemplatePage(seed.Page.ID)
	if !ok || page.Page.Name != seed.Page.Name {
		return false
	}
	// The garden came later than the rest, so an older starter page may or may
	// not have it; it holds nothing of the reader's either way.
	isGarden := func(w Widget) bool { return w.ID == defaultGardenWidgetID }
	widgets := slices.DeleteFunc(slices.Clone(page.Widgets), isGarden)
	seedWidgets := slices.DeleteFunc(slices.Clone(seed.Widgets), isGarden)
	if len(page.Categories) != len(seed.Categories) || len(page.Bookmarks) != len(seed.Bookmarks) ||
		len(widgets) != len(seedWidgets) {
		return false
	}
	for i, category := range seed.Categories {
		if page.Categories[i].ID != category.ID || page.Categories[i].Name != category.Name {
			return false
		}
	}
	for i, bookmark := range seed.Bookmarks {
		got := page.Bookmarks[i]
		if got.Name != bookmark.Name || got.URL != bookmark.URL || got.Category != bookmark.Category ||
			got.Shortcut != bookmark.Shortcut {
			return false
		}
	}
	for i, widget := range seedWidgets {
		got := widgets[i]
		if got.ID != widget.ID || got.Type != widget.Type {
			return false
		}
		if widget.Type == WidgetTypeNotes {
			want, _ := widget.Config["text"].(string)
			have, _ := got.Config["text"].(string)
			if have != want {
				return false
			}
		}
	}
	return true
}

// starterGarden is the seeded garden widget while it is still on the page. A
// template that takes the starter page's place brings widgets of its own; the
// garden moves along, so every new install has it once whatever its start.
func (h *Handlers) starterGarden(pageID int) *Widget {
	widgets, _ := h.store.GetPageBlocks(pageID)
	for _, widget := range widgets {
		if widget.ID == defaultGardenWidgetID {
			return &widget
		}
	}
	return nil
}

// keepStarterGarden puts it back, last on the page.
func (h *Handlers) keepStarterGarden(pageID int, garden *Widget) error {
	if garden == nil {
		return nil
	}
	widgets, order := h.store.GetPageBlocks(pageID)
	if len(widgets) >= widgetMaxPerPage || slices.ContainsFunc(widgets, func(w Widget) bool { return w.Type == WidgetTypeGarden }) {
		return nil
	}
	return h.store.SavePageBlocks(pageID, append(widgets, *garden), append(order, garden.ID))
}

// replacePageWithTemplate writes a plan over an existing page, taking the
// template's name, icon and colour with it.
func (h *Handlers) replacePageWithTemplate(page Page, plan pageTemplatePlan) error {
	page.Name = plan.page.Name
	page.Icon = plan.page.Icon
	page.Color = plan.page.Color
	if err := h.store.SavePage(page); err != nil {
		return err
	}
	return h.fillPageWithTemplate(page, plan)
}

// BundledTemplateSummary is one template as the card and the import dialog
// list it.
type BundledTemplateSummary struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Icon      string             `json:"icon,omitempty"`
	Links     int                `json:"links"`
	Services  []string           `json:"services"`
	Variables []TemplateVariable `json:"variables"`
}

// BundledTemplates answers GET /api/page-templates/bundled. replacesMain
// tells the card which sentence goes under its button; platform is "unraid"
// on an Unraid host and empty anywhere else.
func (h *Handlers) BundledTemplates(w http.ResponseWriter, r *http.Request) {
	list := make([]BundledTemplateSummary, 0, len(bundledTemplateIDs))
	for _, id := range bundledTemplateIDs {
		tpl, ok := bundledTemplate(id)
		if !ok {
			continue
		}
		summary := BundledTemplateSummary{ID: id, Name: tpl.Name, Icon: tpl.Icon, Links: len(tpl.Bookmarks),
			Services: []string{}, Variables: tpl.Variables}
		for _, bookmark := range tpl.Bookmarks {
			if bookmark.Name != "nextDash" {
				summary.Services = append(summary.Services, bookmark.Name)
			}
		}
		list = append(list, summary)
	}
	// platform lets the start guide offer the one step that only makes sense
	// on Unraid; it names a host ("unraid") or is empty, nothing else.
	writeJSON(w, map[string]any{"templates": list, "replacesMain": h.isUntouchedMainPage(), "platform": installPlatform()})
}

// BundledTemplateFile answers GET /api/page-templates/bundled/{id} with the
// file itself, for the import dialog to read like any other.
func (h *Handlers) BundledTemplateFile(w http.ResponseWriter, r *http.Request) {
	raw, ok := bundledTemplateRaw(mux.Vars(r)["id"])
	if !ok {
		http.Error(w, "Template not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(raw)
}

// OnboardingTemplateRequest is what the start guide sends.
type OnboardingTemplateRequest struct {
	ID     string            `json:"id"`
	Server string            `json:"server"`
	Values map[string]string `json:"values,omitempty"`
	// Target says where the page goes. "new" is always a page of its own, so
	// the example links someone chose to keep stay where they are. "main" is
	// for someone who started empty: it fills main while that holds nothing of
	// theirs. Left out, the template takes main when it is still the untouched
	// starter and becomes a new page otherwise.
	Target string `json:"target,omitempty"`
	// Check only says whether the address will do: asked before the example
	// links are cleared, which cannot be taken back.
	Check bool `json:"check,omitempty"`
}

// mainHoldsNothing says whether main has no bookmarks left: the starter links
// were cleared and nothing was added. Its widgets are the starter's too, and a
// template writes its own over them.
func (h *Handlers) mainHoldsNothing() bool {
	return len(h.store.GetBookmarksByPage(defaultMainPage().Page.ID)) == 0
}

/*
ApplyOnboardingTemplate answers POST /api/onboarding/template.

Main still the seed: the template takes its place. Otherwise it becomes a new
page, so choosing again later never overwrites anything somebody made.
*/
func (h *Handlers) ApplyOnboardingTemplate(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	var req OnboardingTemplateRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	tpl, ok := bundledTemplate(req.ID)
	if !ok {
		http.Error(w, "Template not found", http.StatusNotFound)
		return
	}
	if strings.TrimSpace(req.Server) != "" {
		if _, ok := expandTemplateDefault("http://"+bundledTemplateServer, req.Server); !ok {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnprocessableEntity)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Enter an address like 192.168.1.10 or nas.local"})
			return
		}
	}
	if req.Check {
		writeJSON(w, map[string]any{"status": "ok"})
		return
	}
	values := bundledTemplateValues(tpl, req.Server, req.Values)

	pageTemplateImportMu.Lock()
	defer pageTemplateImportMu.Unlock()
	replaceMain := h.isUntouchedMainPage()
	switch req.Target {
	case "new":
		replaceMain = false
	case "main":
		replaceMain = replaceMain || h.mainHoldsNothing()
	}
	if replaceMain {
		seed := defaultMainPage()
		plan := h.planPageTemplateReplacing(tpl, values, seed.Page.ID)
		var target Page
		for _, page := range h.store.GetPages() {
			if page.ID == seed.Page.ID {
				target = page
			}
		}
		garden := h.starterGarden(target.ID)
		if !respondStorePersistError(w, h.replacePageWithTemplate(target, plan)) {
			return
		}
		if !respondStorePersistError(w, h.keepStarterGarden(target.ID, garden)) {
			return
		}
		// Picked as a set, not link by link: examples until used, like the
		// starter links they replace (bookmark_example.go).
		if !respondStorePersistError(w, h.store.MarkPageExamples(target.ID)) {
			return
		}
		// The public links (GitHub, nextdash.cc) get their favicons the way the
		// starter links did; LAN addresses are skipped by the prefetch itself.
		h.startDefaultBookmarkIconPrefetch()
		plan.result.PageID = target.ID
		plan.result.Name = tpl.Name
		writeJSON(w, map[string]any{"result": plan.result, "replaced": true})
		return
	}
	plan := h.planPageTemplate(tpl, values)
	pageID, err := h.writePageTemplate(plan)
	if !respondStorePersistError(w, err) {
		return
	}
	if !respondStorePersistError(w, h.store.MarkPageExamples(pageID)) {
		return
	}
	plan.result.PageID = pageID
	writeJSON(w, map[string]any{"result": plan.result, "replaced": false})
}

// clearStarterLinks takes the starter links and their categories off main
// while main is still the untouched starter page; its widgets stay. The news
// page older installs started with goes too, if nobody has changed it: an
// empty start with 46 links on page 2 is not empty. It reports whether it cleared anything.
func (h *Handlers) clearStarterLinks() (bool, error) {
	pageTemplateImportMu.Lock()
	defer pageTemplateImportMu.Unlock()
	if cleared, err := h.clearStarterMainLocked(); cleared == nil || err != nil {
		return false, err
	}
	if err := h.removeUntouchedNewsPage(); err != nil {
		return false, err
	}
	// The starter Inbox is starter content too: an empty start with links
	// waiting in the Inbox is not empty.
	if err := h.clearStarterInbox(); err != nil {
		return false, err
	}
	return true, nil
}

// clearStarterMain is clearStarterLinks for main alone: what "Replace starter
// links" says it does, and all that its Undo puts back. It returns the starter
// page it cleared, or nil when main was no longer one.
func (h *Handlers) clearStarterMain() (*PageWithBookmarks, error) {
	pageTemplateImportMu.Lock()
	defer pageTemplateImportMu.Unlock()
	return h.clearStarterMainLocked()
}

func (h *Handlers) clearStarterMainLocked() (*PageWithBookmarks, error) {
	seed, untouched := h.untouchedMainSeed()
	if !untouched {
		return nil, nil
	}
	pageID := seed.Page.ID
	if err := h.store.SaveBookmarksByPage(pageID, []Bookmark{}); err != nil {
		return nil, err
	}
	if err := h.store.SaveCategoriesByPage(pageID, []Category{}); err != nil {
		return nil, err
	}
	return &seed, nil
}

// removeUntouchedNewsPage deletes the old starter news page while it is still
// exactly as seeded, and takes it out of the page order. Not to the trash:
// like main's starter links, nothing on it was the reader's.
func (h *Handlers) removeUntouchedNewsPage() error {
	if minimalSeed() || !h.isUntouchedSeedPage(legacyNewsPage()) {
		return nil
	}
	if err := h.store.DeletePage(legacyNewsPageID); err != nil {
		return err
	}
	order := h.store.GetPageOrder()
	kept := make([]int, 0, len(order))
	for _, id := range order {
		if id != legacyNewsPageID {
			kept = append(kept, id)
		}
	}
	return h.store.SavePageOrder(kept)
}

/*
StartEmptyOnboarding answers POST /api/onboarding/start-empty: the
first-start card's "start with an empty page". Only on a main page that is
still the starter page; anything somebody made stays (409).
*/
func (h *Handlers) StartEmptyOnboarding(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	cleared, err := h.clearStarterLinks()
	if !respondStorePersistError(w, err) {
		return
	}
	if !cleared {
		http.Error(w, "Main is no longer the starter page", http.StatusConflict)
		return
	}
	writeJSON(w, map[string]any{"status": "success", "pageId": defaultMainPage().Page.ID})
}
