package app

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

/*
The first start: one question on a fresh install, then a quiet app until the
reader does something of their own.

The question (keep the example links, start empty, a ready-made page, or
import) is answered once. POST /api/onboarding/choice records the answer and
the moment (settings.quickStart.choiceAt), and notes every address the install
holds at that moment: the example links, or the ready-made page that replaced
them. What the reader adds after that -- by the add form, a paste, the
extension, /add, an import, the inbox -- is an address that was not there.

POST /api/onboarding/own-link looks for one. The first time it finds one it
records when (settings.quickStart.ownLinkAt) and never looks again. Both stamps
only ever go from 0 to a time: SaveSettings keeps the stored one when a save
leaves it out, so a tab loaded before the choice cannot ask the question again.

The browser decides what quiet means (first-start.js): until the first own
link, or three days after the choice, whichever comes first.
*/

const firstStartFileName = "first-start.json"

// firstStartRecord is what the choice noted: the addresses there were.
type firstStartRecord struct {
	ChoiceAt int64    `json:"choiceAt"`
	Links    []string `json:"links"`
}

func (fs *FileStore) firstStartFile() string {
	return filepath.Join(fs.dataDir, firstStartFileName)
}

// SaveFirstStartLinks writes the addresses the install held at the choice.
func (fs *FileStore) SaveFirstStartLinks(choiceAt int64, links []string) error {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	fs.ensureDataDir()
	data, err := json.MarshalIndent(firstStartRecord{ChoiceAt: choiceAt, Links: links}, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(fs.firstStartFile(), data, 0644)
}

// GetFirstStartLinks reads them back; false when nothing was noted.
func (fs *FileStore) GetFirstStartLinks() ([]string, bool) {
	fs.mutex.RLock()
	defer fs.mutex.RUnlock()
	raw, err := os.ReadFile(fs.firstStartFile())
	if err != nil {
		return nil, false
	}
	var record firstStartRecord
	if json.Unmarshal(raw, &record) != nil {
		return nil, false
	}
	return record.Links, true
}

// linkKeysNow is every address the install holds: bookmarks on every page,
// and the inbox.
func (h *Handlers) linkKeysNow() map[string]bool {
	keys := map[string]bool{}
	for _, bm := range h.store.GetAllBookmarks() {
		if key := canonicalBookmarkURLKey(bm.URL); key != "" {
			keys[key] = true
		}
	}
	for _, item := range h.store.GetInboxItems() {
		if key := canonicalBookmarkURLKey(item.URL); key != "" {
			keys[key] = true
		}
	}
	return keys
}

// firstStartChoiceValid says whether an answer is one the question offers.
func firstStartChoiceValid(picked string) bool {
	switch picked {
	case "keep", "empty", "import":
		return true
	}
	for _, id := range bundledTemplateIDs {
		if picked == id {
			return true
		}
	}
	return false
}

type firstStartChoiceRequest struct {
	Picked string `json:"picked"`
}

/*
FirstStartChoice answers POST /api/onboarding/choice: the first screen was
answered (or closed, which is "keep"). Called after whatever the answer did to
the pages, so a ready-made page or an emptied main is what is noted. A second
call changes nothing and answers with the first.
*/
func (h *Handlers) FirstStartChoice(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	var req firstStartChoiceRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	picked := strings.TrimSpace(req.Picked)
	if !firstStartChoiceValid(picked) {
		http.Error(w, "Unknown choice", http.StatusBadRequest)
		return
	}
	h.settingsMu.Lock()
	defer h.settingsMu.Unlock()
	settings := h.store.GetSettings()
	if settings.QuickStart.ChoiceAt > 0 {
		writeJSON(w, map[string]any{"quickStart": settings.QuickStart})
		return
	}
	now := time.Now().Unix()
	keys := h.linkKeysNow()
	links := make([]string, 0, len(keys))
	for key := range keys {
		links = append(links, key)
	}
	sort.Strings(links)
	if !respondStorePersistError(w, h.store.SaveFirstStartLinks(now, links)) {
		return
	}
	settings.QuickStart.ChoiceAt = now
	settings.QuickStart.TemplatePicked = picked
	if !respondStorePersistError(w, h.store.SaveSettings(settings)) {
		return
	}
	writeJSON(w, map[string]any{"quickStart": settings.QuickStart})
}

/*
FirstStartOwnLink answers POST /api/onboarding/own-link: has the reader added
a link of their own since the choice? Found once, the time is kept and the
question is not asked again. Before the choice, or with nothing noted, the
answer is 0.
*/
func (h *Handlers) FirstStartOwnLink(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	h.settingsMu.Lock()
	defer h.settingsMu.Unlock()
	settings := h.store.GetSettings()
	qs := settings.QuickStart
	if qs.OwnLinkAt > 0 || qs.ChoiceAt == 0 {
		writeJSON(w, map[string]any{"ownLinkAt": qs.OwnLinkAt})
		return
	}
	noted, ok := h.store.GetFirstStartLinks()
	if !ok {
		writeJSON(w, map[string]any{"ownLinkAt": 0})
		return
	}
	before := make(map[string]bool, len(noted))
	for _, key := range noted {
		before[key] = true
	}
	found := false
	for key := range h.linkKeysNow() {
		if !before[key] {
			found = true
			break
		}
	}
	if !found {
		writeJSON(w, map[string]any{"ownLinkAt": 0})
		return
	}
	settings.QuickStart.OwnLinkAt = time.Now().Unix()
	if !respondStorePersistError(w, h.store.SaveSettings(settings)) {
		return
	}
	writeJSON(w, map[string]any{"ownLinkAt": settings.QuickStart.OwnLinkAt})
}
