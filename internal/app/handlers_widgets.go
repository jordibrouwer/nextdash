package app

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"
)

/*
The API in front of a page's blocks.

Two routes and one shape: what widgets a page has, and the order every block on
it is drawn in. The order carries category ids too, which is the point -- a
widget that could only be ordered among widgets could never sit between two
categories, which is the whole feature.
*/

// PageBlocksResponse is what both routes answer with.
type PageBlocksResponse struct {
	PageID  int      `json:"pageId"`
	Widgets []Widget `json:"widgets"`
	// Order is every block on the page, category ids and widget ids together,
	// already resolved -- a caller can draw it without knowing the fallback
	// rules.
	Order []string `json:"order"`
}

func pageIDFromRequest(r *http.Request) (int, bool) {
	raw := strings.TrimSpace(mux.Vars(r)["id"])
	if raw == "" {
		raw = strings.TrimSpace(r.URL.Query().Get("page"))
	}
	pageID, err := strconv.Atoi(raw)
	if err != nil || pageID <= 0 {
		return 0, false
	}
	return pageID, true
}

// GetPageBlocksHandler answers GET /api/pages/{id}/blocks.
func (h *Handlers) GetPageBlocksHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	pageID, ok := pageIDFromRequest(r)
	if !ok {
		http.Error(w, "Invalid page ID", http.StatusBadRequest)
		return
	}
	widgets, order := h.store.GetPageBlocks(pageID)
	if widgets == nil {
		widgets = []Widget{}
	}
	// Not behind the token, because the dashboard has to draw these. Narrowed
	// instead: see redactWidgetAddresses.
	// Of the stored list, before redaction: what a save is checked against.
	w.Header().Set(layoutRevHeader, layoutWidgetsRev(widgets))
	if !hasWriteAccess(r) {
		widgets = redactWidgetAddresses(widgets)
	}
	writeJSON(w, PageBlocksResponse{PageID: pageID, Widgets: widgets, Order: order})
}

/*
redactWidgetAddresses drops the settings that are addresses rather than layout.

A custom widget's url is usually a LAN address and often carries a key in its
query string, and this route answers with Access-Control-Allow-Origin: * -- so
handing it back meant any page open in the reader's browser could ask for it.

Nothing on screen needs it. The tile fetches through /api/widgets/custom by
widget id precisely so the browser never holds the address, and the config
editor reads this route through writeFetch, which carries the token.

Copied rather than blanked in place: Config is the store's own map, and editing
it here would edit it for every later read as well.
*/
func redactWidgetAddresses(widgets []Widget) []Widget {
	out := make([]Widget, 0, len(widgets))
	for _, widget := range widgets {
		if withheld := withheldWidgetKeys[widget.Type]; len(withheld) > 0 && len(widget.Config) > 0 {
			narrowed := make(map[string]any, len(widget.Config))
			for key, value := range widget.Config {
				if withheld[key] {
					continue
				}
				narrowed[key] = value
			}
			widget.Config = narrowed
		}
		out = append(out, widget)
	}
	return out
}

// withheldWidgetKeys are the config fields a tokenless read does not get. A
// private feed's address often carries its own key (?token=), and the RSS tile
// reads its items by widget id, so it never needs the addresses either.
var withheldWidgetKeys = map[WidgetType]map[string]bool{
	WidgetTypeCustom:      {"url": true, "credentialId": true},
	WidgetTypeRSS:         {"feedUrls": true},
	WidgetTypeJellyfin:    {"server": true, "credentialId": true, "userId": true},
	WidgetTypeEmby:        {"server": true, "credentialId": true, "userId": true},
	WidgetTypeSonarr:      {"server": true, "credentialId": true},
	WidgetTypeRadarr:      {"server": true, "credentialId": true},
	WidgetTypeSeerr:       {"server": true, "credentialId": true, "requestedBy": true},
	WidgetTypeQBittorrent: {"server": true, "credentialId": true},
	WidgetTypeSABnzbd:     {"server": true, "credentialId": true},
	// Entity ids say which rooms and devices a house has.
	WidgetTypeHomeAssistant:   {"server": true, "credentialId": true, "entities": true},
	WidgetTypeJellyfinPlaying: {"server": true, "credentialId": true},
	WidgetTypeEmbyPlaying:     {"server": true, "credentialId": true},
	WidgetTypePlex:            {"server": true, "credentialId": true},
	WidgetTypePlexPlaying:     {"server": true, "credentialId": true},
	// System ids say what a network is made of.
	WidgetTypeBeszel:          {"server": true, "credentialId": true, "systems": true, "system": true},
	WidgetTypeBeszelSystem:    {"server": true, "credentialId": true, "systems": true, "system": true},
	WidgetTypeBeszelAttention: {"server": true, "credentialId": true, "systems": true, "system": true},
	WidgetTypeBeszelStorage:   {"server": true, "credentialId": true, "systems": true, "system": true},
	WidgetTypeAdguard:         {"server": true, "credentialId": true},
	WidgetTypePihole:          {"server": true, "credentialId": true},
	// Library ids name what a server holds.
	WidgetTypeJellystat: {"server": true, "credentialId": true, "libraries": true},
	WidgetTypeBazarr:    {"server": true, "credentialId": true},
	// Album and person ids name what a library holds.
	WidgetTypeImmich:          {"server": true, "credentialId": true, "albumId": true, "personId": true},
	WidgetTypeImmichSlideshow: {"server": true, "credentialId": true, "albumId": true, "personId": true},
	WidgetTypeImmichAlbums:    {"server": true, "credentialId": true},
	WidgetTypeImmichPeople:    {"server": true, "credentialId": true},
	WidgetTypeImmichStatus:    {"server": true, "credentialId": true},
	WidgetTypeProwlarr:        {"server": true, "credentialId": true},
}

/*
SavePageBlocksHandler answers PUT /api/pages/{id}/blocks.

Takes both halves at once. A drag changes the order and nothing else; adding a
widget changes both -- and sending them separately means a window where the
order names a widget that is not stored yet, which is exactly when a reload
would drop it.
*/
func (h *Handlers) SavePageBlocksHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == "OPTIONS" {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	pageID, ok := pageIDFromRequest(r)
	if !ok {
		http.Error(w, "Invalid page ID", http.StatusBadRequest)
		return
	}
	// Checked here rather than left to the store, which answers a missing file
	// with the same error a broken one gets: without this, a request naming a
	// page that was never created reads as a server fault, and every such
	// request would mint a block list nothing can ever draw.
	if !h.pageExists(pageID) {
		http.Error(w, "No such page", http.StatusNotFound)
		return
	}

	var body struct {
		// Pointers so "not sent" and "sent empty" are different things: a drag
		// sends only the order, and treating its absent widget list as an empty
		// one would delete every widget on the page.
		Widgets *[]Widget `json:"widgets"`
		Order   *[]string `json:"order"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&body); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	// nil for "not sent": the store fills it from what it holds, under its lock.
	var widgets []Widget
	if body.Widgets != nil {
		widgets = *body.Widgets
		if widgets == nil {
			widgets = []Widget{}
		}
	}
	var order []string
	if body.Order != nil {
		order = *body.Order
		if order == nil {
			order = []string{}
		}
	}

	rev, err := h.store.SavePageBlocksAt(pageID, widgets, order, strings.TrimSpace(r.Header.Get(layoutRevHeader)))
	if errors.Is(err, ErrLayoutStale) {
		respondLayoutStale(w)
		return
	}
	if err != nil {
		// A widget the server cannot store is the caller's mistake, not a
		// failure to write: saying "Failed to save data" would send somebody
		// looking at the disk. Refused rather than partly applied, so the page
		// is still whatever it was.
		if errors.Is(err, errUnknownWidgetType) || errors.Is(err, errTooManyWidgets) {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		respondStorePersistError(w, err)
		return
	}

	// A tile answers from a cache that lives for the widget's TTL -- up to a
	// day -- so an edited url, field or label only showed once it ran out.
	h.forgetCustomWidgets(pageID, widgets)

	savedWidgets, savedOrder := h.store.GetPageBlocks(pageID)
	if savedWidgets == nil {
		savedWidgets = []Widget{}
	}
	// The resolved order back, so a caller that sent a stale one sees what was
	// actually stored rather than assuming its own version took.
	if rev != "" {
		w.Header().Set(layoutRevHeader, rev)
	}
	writeJSON(w, PageBlocksResponse{PageID: pageID, Widgets: savedWidgets, Order: savedOrder})
}

/*
DuplicateWidgetHandler answers POST /api/pages/{id}/widgets/{widget}/duplicate.

A copy is made here rather than in the browser because the browser never has the
whole widget: a tokenless read leaves out the addresses (see
redactWidgetAddresses), and a widget PUT without them is stored without them.
The server holds the original, so it copies the original -- address, feeds,
entities and all.

The copy stands right after the source, in the order and in the list. A sign-in
the source minted for itself (credential "widget:<id>") is copied under the new
id, because that id is how the tile finds it; a shared sign-in is only pointed at
again. An optional body {"title": "..."} names the copy, so the browser can
write the word "copy" in the reader's language; without it the title is kept.
*/
func (h *Handlers) DuplicateWidgetHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		return
	}
	if !h.requireWriteAccess(w, r) {
		return
	}
	pageID, ok := pageIDFromRequest(r)
	if !ok {
		http.Error(w, "Invalid page ID", http.StatusBadRequest)
		return
	}
	if !h.pageExists(pageID) {
		http.Error(w, "No such page", http.StatusNotFound)
		return
	}
	sourceID := strings.TrimSpace(mux.Vars(r)["widget"])

	var body struct {
		Title *string `json:"title"`
	}
	if r.Body != nil {
		// An empty body is fine: only the title is optional.
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body)
	}

	widgets, _ := h.store.GetPageBlocks(pageID)
	at := -1
	for i := range widgets {
		if widgets[i].ID == sourceID {
			at = i
			break
		}
	}
	if at < 0 {
		http.Error(w, "No such widget", http.StatusNotFound)
		return
	}
	source := widgets[at]

	newID := newWidgetID()
	if newID == "" {
		http.Error(w, "Could not make an id", http.StatusInternalServerError)
		return
	}
	// Deep, through JSON: a config holds lists and nested values, and a shallow
	// copy would have the two widgets editing one another's settings.
	config := map[string]any{}
	if len(source.Config) > 0 {
		raw, err := json.Marshal(source.Config)
		if err == nil {
			_ = json.Unmarshal(raw, &config)
		}
	}
	copied := Widget{ID: newID, Type: source.Type, Title: source.Title, VisibleOn: source.VisibleOn, Config: config}
	// A widget sits in one stack at most: the copy of a stack starts empty
	// rather than quietly taking its members from the first.
	if source.Type == WidgetTypeStack {
		delete(config, "members")
	}
	if body.Title != nil {
		copied.Title = *body.Title
	}

	ownOld := widgetCredentialPrefix + sourceID
	ownNew := widgetCredentialPrefix + newID
	copiedCredential := false
	// Only a sign-in the source minted for itself: one it shares is pointed at
	// again by the copied config, not copied.
	if chosen, _ := config["credentialId"].(string); chosen != "" && chosen != ownOld {
		// shared: nothing to copy
	} else if credential, found := lookupHealthCredential(ownOld); found {
		if err := saveHealthCredential(ownNew, credential); err != nil {
			respondStorePersistError(w, err)
			return
		}
		copiedCredential = true
		if chosen, _ := config["credentialId"].(string); chosen == ownOld {
			config["credentialId"] = ownNew
		}
	}

	// Inserted into the list as it stands now, not into the one read above: a
	// widget added in between would otherwise be written away.
	if err := h.store.InsertWidgetAfter(pageID, sourceID, copied); err != nil {
		// A sign-in written for a copy that was refused would sit in the file
		// with nothing pointing at it.
		if copiedCredential {
			_ = deleteHealthCredential(ownNew)
		}
		if errors.Is(err, errNoSuchWidget) {
			http.Error(w, "No such widget", http.StatusNotFound)
			return
		}
		if errors.Is(err, errUnknownWidgetType) || errors.Is(err, errTooManyWidgets) {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		respondStorePersistError(w, err)
		return
	}

	savedWidgets, savedOrder := h.store.GetPageBlocks(pageID)
	if savedWidgets == nil {
		savedWidgets = []Widget{}
	}
	writeJSON(w, struct {
		PageBlocksResponse
		ID string `json:"id"`
	}{PageBlocksResponse{PageID: pageID, Widgets: savedWidgets, Order: savedOrder}, newID})
}

// forgetCustomWidgets drops the cached answers of a page's custom widgets, once
// what they ask for was saved.
func (h *Handlers) forgetCustomWidgets(pageID int, widgets []Widget) {
	for _, widget := range widgets {
		if widget.Type != WidgetTypeCustom {
			continue
		}
		customWidgetForget(strconv.Itoa(pageID) + ":" + widget.ID)
		// A widget on every page has the same tile on each of them.
		if widget.everywhereOn() {
			for _, page := range h.store.GetPages() {
				customWidgetForget(strconv.Itoa(page.ID) + ":" + widget.ID)
			}
		}
	}
}
