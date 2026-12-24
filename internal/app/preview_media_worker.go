package app

import (
	"crypto/sha256"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

/*
 * Fetching preview media off the card's path.
 *
 * The card is drawn from what the preview call returns, so downloading an image
 * inside that call makes the card inherit the latency of the slowest host a
 * reader has ever saved -- seconds, or a timeout. Instead the preview comes back
 * with no picture, the download runs here, and the image is on the card at the
 * next hover.
 *
 * That is the trade the design took deliberately: the first hover on a bookmark
 * shows text only. One slow host can never hold up the UI.
 */

// previewMediaFetchDue answers whether an entry still has media worth fetching.
func previewMediaFetchDue(entry BookmarkPreview) bool {
	image, icon := previewMediaDue(entry)
	return image || icon
}

// previewMediaDue answers it for the picture and the icon apart. An attempt
// stamps its own of the two whether or not it succeeded, so a source that 404s
// is left alone until the TTL brings it round again. A file that was there and
// is gone is due at once: evicting it promised one download, not a week without.
func previewMediaDue(entry BookmarkPreview) (image, icon bool) {
	due := func(source, local string, at int64) bool {
		if source == "" || previewMediaPresent(local) {
			return false
		}
		return local != "" || at == 0 || time.Now().UnixMilli()-at >= previewMediaTTLMs(source)
	}
	return due(entry.ImageSource, entry.Image, entry.ImageFetchedAt), due(entry.IconSource, entry.Icon, entry.IconFetchedAt)
}

/*
 * How long a fetched picture is left alone, spread per source.
 *
 * A flat week meant a herd. Everything cached in one go -- a fresh install, or
 * one press of "Refresh all link previews" -- expires in one go, and a week
 * later every bookmark in the collection reaches out to its site inside the
 * same window. Nothing breaks, but it is a burst of outbound traffic to a
 * hundred hosts at once for no reason.
 *
 * The offset is derived from the source address rather than drawn at random, so
 * it survives restarts: the same picture keeps the same slot instead of
 * drifting to a new one every time the process starts.
 */
const previewMediaTTLSpreadMs = int64(3 * 24 * 60 * 60 * 1000) // three days

func previewMediaTTLMs(source string) int64 {
	if source == "" {
		return previewCacheTTLMs
	}
	sum := sha256.Sum256([]byte(source))
	offset := int64(binary.BigEndian.Uint64(sum[:8]) % uint64(previewMediaTTLSpreadMs))
	return previewCacheTTLMs + offset
}

/*
 * previewMediaPresent answers whether a stored local path still has its file.
 *
 * A path on its own is not proof. Eviction deletes files without touching the
 * entries that name them, and an orphan sweep does the same -- so an entry can
 * name a picture that is no longer there. Checking only the field left the
 * image gone for good: the entry looked complete, so nothing ever re-fetched
 * it, and the claim that eviction costs one background download was false.
 */
func previewMediaPresent(localPath string) bool {
	if localPath == "" {
		return false
	}
	prefix := "/data/" + previewImageDirName + "/"
	name := strings.TrimPrefix(localPath, prefix)
	if name == localPath || name == "" || strings.Contains(name, "/") {
		return false
	}
	_, err := os.Stat(filepath.Join(previewImageDir(), name))
	return err == nil
}

// Small and lossy on purpose: this is decoration, and dropping a job under load
// costs one missing picture that the next hover asks for again. Blocking to
// enqueue is the thing being avoided.
const previewMediaQueueDepth = 64

type previewMediaJob struct {
	key       string
	entry     BookmarkPreview
	wantImage bool
	wantIcon  bool
}

/*
 * What the reader has actually asked to see.
 *
 * Fetching is worth doing only for something that will be drawn. With preview
 * cards switched off the rows still ask the server for their tooltip text, so
 * without this the pictures were fetched and stored for a card that never
 * opens — and "turn it off" was not an answer anyone could give.
 *
 * The card's row checklist is the finer control: unticking Image stops the
 * pictures while the site icon, which is part of the card's header rather than
 * one of the rows, carries on.
 */
func (h *Handlers) previewMediaWanted() (image bool, icon bool) {
	settings := h.store.GetSettings()
	if normalizeLinkPreviewMode(settings.LinkPreviewMode, settings.ShowLinkPreviewCards) == "off" {
		return false, false
	}
	parts := settings.LinkPreviewParts
	if parts == nil {
		return true, true
	}
	for _, part := range parts {
		if part == "image" {
			return true, true
		}
	}
	return false, true
}

var (
	previewMediaQueue     chan previewMediaJob
	previewMediaQueueOnce sync.Once
)

func (h *Handlers) startPreviewMediaWorkers() {
	previewMediaQueueOnce.Do(func() {
		previewMediaQueue = make(chan previewMediaJob, previewMediaQueueDepth)
		// Two, not one: a single slow host would otherwise stall every other
		// bookmark's image behind it. Not more, because this is background work
		// competing with the reader's own requests for the same outbound path.
		for i := 0; i < 2; i++ {
			go func() {
				for job := range previewMediaQueue {
					h.runPreviewMediaJob(job)
				}
			}()
		}
	})
}

func (h *Handlers) queuePreviewMediaFetch(key string, entry BookmarkPreview) {
	/*
	 * The brake enrichInboxPreviewAsync already has.
	 *
	 * A job outlives the call that queued it, and it writes wherever the data
	 * directory points by the time the download finishes. Under `go test` that
	 * is a later test's t.TempDir: the refresh tests walk the default bookmarks,
	 * which are real sites, and their pictures landed seconds later in whatever
	 * test was running then -- one extra file in a directory the orphan sweep
	 * or a file count was about to judge. Tests that mean to exercise the job
	 * call runPreviewMediaJob directly.
	 */
	if os.Getenv("NEXTDASH_DISABLE_PREFETCH") == "1" {
		return
	}
	if key == "" {
		return
	}
	dueImage, dueIcon := previewMediaDue(entry)
	if !dueImage && !dueIcon {
		return
	}
	wantImage, wantIcon := h.previewMediaWanted()
	wantImage, wantIcon = wantImage && dueImage, wantIcon && dueIcon
	if !wantImage && !wantIcon {
		return
	}
	h.startPreviewMediaWorkers()
	select {
	case previewMediaQueue <- previewMediaJob{key: key, entry: entry, wantImage: wantImage, wantIcon: wantIcon}:
	default:
		// Full. The next hover asks again.
	}
}

func (h *Handlers) runPreviewMediaJob(job previewMediaJob) {
	entry := job.entry
	allowLocal := h.allowLocalBookmarks()

	// Stamped only for what was asked for. With "Image" off in the card the
	// job skipped the picture yet stamped the entry, and turned back on the
	// pictures stayed away until the stamp aged out, a week or more.
	tryImage := job.wantImage && entry.ImageSource != "" && !previewMediaPresent(entry.Image)
	tryIcon := job.wantIcon && entry.IconSource != "" && !previewMediaPresent(entry.Icon)
	if !tryImage && !tryIcon {
		return
	}
	if tryImage {
		if name, err := downloadPreviewImage(entry.ImageSource, allowLocal); err == nil && name != "" {
			entry.Image = "/data/" + previewImageDirName + "/" + name
		} else {
			// The file it named is gone too; kept, it was due at every hover.
			entry.Image = ""
		}
		// Stamped even when it failed: that is what stops the retry loop.
		entry.ImageFetchedAt = time.Now().UnixMilli()
	}
	if tryIcon {
		if name, err := downloadPreviewIcon(entry.IconSource, allowLocal); err == nil && name != "" {
			entry.Icon = "/data/" + previewImageDirName + "/" + name
		} else {
			entry.Icon = ""
		}
		entry.IconFetchedAt = time.Now().UnixMilli()
	}

	h.applyPreviewMedia(job.key, entry)
	_, _ = evictPreviewImages(h.previewImageCapBytes())
}

// applyPreviewMedia writes a job's media fields onto the entry as it is now.
// The job carries a copy taken when it was queued; written back whole, it
// undid what happened in between -- "Clear suggested words", a refresh's new
// title -- and the copy with no picture won over one that had it.
func (h *Handlers) applyPreviewMedia(key string, done BookmarkPreview) {
	h.previewCacheMu.Lock()
	defer h.previewCacheMu.Unlock()
	h.ensurePreviewCacheLoadedLocked()
	current, ok := h.previewCache.Cache[key]
	if !ok {
		// Nothing stored to be overtaken: the job's copy is all there is.
		h.previewCache.Cache[key] = done
		h.previewCacheDirty = true
		return
	}
	changed := false
	if current.ImageSource == done.ImageSource {
		if done.Image != "" || !previewMediaPresent(current.Image) {
			current.Image = done.Image
		}
		current.ImageFetchedAt = max(current.ImageFetchedAt, done.ImageFetchedAt)
		changed = true
	}
	if current.IconSource == done.IconSource {
		if done.Icon != "" || !previewMediaPresent(current.Icon) {
			current.Icon = done.Icon
		}
		current.IconFetchedAt = max(current.IconFetchedAt, done.IconFetchedAt)
		changed = true
	}
	if !changed {
		return
	}
	h.previewCache.Cache[key] = current
	h.previewCacheDirty = true
}
