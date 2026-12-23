package app

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
)

/*
The revision of a page's widget list.

Config → Widgets saves the whole widget list it loaded (PUT
/api/pages/{id}/blocks with widgets). A Config tab opened before a widget was
added or edited on another device wrote its older list back, and that widget
was gone. So the blocks read answers with the revision of the widgets
(layoutRevHeader), the editor sends it back with a save of the widget list,
and a save made from an older list is refused with 409 stale_layout.

Only the widgets count, not the order: a drag sends the order alone and stays
unchecked, and a drag on another device must not make a Config tab out of
date. The dashboard changes one widget at a time: it reads the list, patches
that widget and sends the revision too. A save without the header is not
checked (scripts, a widget moved to another page).
*/
const layoutRevHeader = "X-NextDash-Layout-Rev"

// ErrLayoutStale is a widget list saved from a page whose widgets changed since.
var ErrLayoutStale = errors.New("the widgets changed since they were read")

func layoutWidgetsRev(widgets []Widget) string {
	sum := sha256.New()
	for _, widget := range normalizeWidgets(widgets) {
		line, _ := json.Marshal(widget)
		sum.Write(line)
		sum.Write([]byte{0})
	}
	return hex.EncodeToString(sum.Sum(nil)[:8])
}

// SavePageBlocksAt is SavePageBlocks for a widget list made from the page at
// expectRev: refused with ErrLayoutStale when its widgets have changed since.
// An empty expectRev, or no widget list, is not checked. It answers the
// revision after the write.
func (fs *FileStore) SavePageBlocksAt(pageID int, widgets []Widget, order []string, expectRev string) (string, error) {
	fs.mutex.Lock()
	defer fs.mutex.Unlock()
	if widgets != nil && expectRev != "" {
		page, err := fs.readPageWithBookmarksLocked(pageID)
		if err != nil {
			return "", err
		}
		if layoutWidgetsRev(page.Widgets) != expectRev {
			return "", ErrLayoutStale
		}
	}
	if err := fs.savePageBlocksLocked(pageID, widgets, order, false); err != nil {
		return "", err
	}
	page, err := fs.readPageWithBookmarksLocked(pageID)
	if err != nil {
		return "", nil
	}
	return layoutWidgetsRev(page.Widgets), nil
}

func respondLayoutStale(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusConflict)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error":   "stale_layout",
		"message": "The widgets on this page were changed somewhere else. Reload the list and make your change again.",
	})
}
