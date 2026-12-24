package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

/*
The revision of the finder list, and a use counted without saving the list.

Config → Finders saves the whole list it read. A tab that read it before a
finder was added or edited on another device wrote its older list back, and
the change made there was gone. So, like a page (page_rev.go), the list
answers with a revision (findersRevHeader) and a save may send back the one it
was made from: when the list has moved on, the save is refused with 409
stale_finders and nothing is written. A save without the header is not
checked, which is what scripts send.

Using a finder counted the use by posting the whole list from the search box,
which put back every finder added or edited elsewhere since that tab loaded.
The count is now one small write of its own (POST /api/finders/used), and the
revision leaves the use counts out: a finder used somewhere must not make a
Config tab out of date. A save carries the stored counts over for the same
reason, so a Config tab does not put an older count back either.
*/
const findersRevHeader = "X-NextDash-Finders-Rev"

// ErrFindersStale is a finder save made from a list that has changed since.
var ErrFindersStale = errors.New("the finders changed since they were read")

func findersContentRev(finders []Finder) string {
	sum := sha256.New()
	for _, f := range finders {
		f.UseCount = 0
		f.LastUsed = 0
		line, _ := json.Marshal(f)
		sum.Write(line)
		sum.Write([]byte{0})
	}
	return hex.EncodeToString(sum.Sum(nil)[:8])
}

// FindersRev is the finder list's revision as a read hands it out.
func (fs *FileStore) FindersRev() string {
	return findersContentRev(fs.GetFinders())
}

func finderUseKey(f Finder) string {
	if id := strings.TrimSpace(f.ID); id != "" {
		return "id:" + id
	}
	return strings.ToLower(strings.TrimSpace(f.Shortcut)) + "\n" + strings.TrimSpace(f.SearchUrl)
}

// SaveFindersAt saves the list when the stored one is still at expectRev (an
// empty expectRev is not checked) and answers the new revision.
func (fs *FileStore) SaveFindersAt(finders []Finder, expectRev string) (string, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	stored := fs.findersLocked()
	if expectRev != "" && findersContentRev(stored) != expectRev {
		return "", ErrFindersStale
	}
	// The counts are the server's: the higher of the two, so a count made
	// since this list was read is not taken back.
	counts := make(map[string]Finder, len(stored))
	for _, f := range stored {
		counts[finderUseKey(f)] = f
	}
	for i := range finders {
		if was, ok := counts[finderUseKey(finders[i])]; ok {
			finders[i].UseCount = max(finders[i].UseCount, was.UseCount)
			finders[i].LastUsed = max(finders[i].LastUsed, was.LastUsed)
		}
	}
	if err := fs.saveFindersLocked(finders); err != nil {
		return "", err
	}
	return findersContentRev(fs.findersLocked()), nil
}

// NoteFinderUse counts one use of the finder with this shortcut. It answers
// false when no finder has it.
func (fs *FileStore) NoteFinderUse(shortcut string, at int64) (bool, error) {
	key := strings.ToLower(strings.TrimSpace(shortcut))
	if key == "" {
		return false, nil
	}
	fs.mutex.Lock()
	defer fs.mutex.Unlock()

	finders := fs.findersLocked()
	for i := range finders {
		if strings.ToLower(strings.TrimSpace(finders[i].Shortcut)) != key {
			continue
		}
		finders[i].UseCount++
		finders[i].LastUsed = at
		return true, fs.saveFindersLocked(finders)
	}
	return false, nil
}

// NoteFinderUsed is POST /api/finders/used {shortcut}.
func (h *Handlers) NoteFinderUsed(w http.ResponseWriter, r *http.Request) {
	if !h.requireWriteAccess(w, r) {
		return
	}
	var req struct {
		Shortcut string `json:"shortcut"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}
	found, err := h.store.NoteFinderUse(req.Shortcut, time.Now().UnixMilli())
	if !respondStorePersistError(w, err) {
		return
	}
	if !found {
		http.Error(w, "No finder has this shortcut", http.StatusNotFound)
		return
	}
	recordFinderUsage(usageStatsNow(), req.Shortcut)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "success"})
}

func respondFindersStale(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusConflict)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error":   "stale_finders",
		"message": "The finders were changed somewhere else. Reload the list and make your change again.",
	})
}
