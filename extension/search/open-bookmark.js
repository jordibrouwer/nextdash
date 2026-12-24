// Opening a bookmark from search, and counting it on the server.
// background.js sets nextDashIsBackground.

const UNSAFE_PROTOCOLS = ['javascript:', 'data:', 'vbscript:'];

/** The address to open, or '' for one that must not be. */
function openableUrl(raw) {
  const full = typeof BookmarkUrlUtils !== 'undefined'
    ? BookmarkUrlUtils.ensureHttpUrl(raw)
    : ensureHttpUrl(raw);
  try {
    // Parsed, because the browser ignores case and stray tabs in a scheme.
    return UNSAFE_PROTOCOLS.includes(new URL(full).protocol) ? '' : full;
  } catch {
    return '';
  }
}

/** Background only; a count that cannot be sent is let go. */
async function trackOpen(bookmark) {
  try {
    const { serverUrl } = await chrome.storage.sync.get(['serverUrl']);
    const server = normalizeServerUrl(serverUrl);
    if (!server || !bookmark?.url) return;
    await fetch(new URL('/api/track-open', server), {
      method: 'POST',
      headers: await apiWriteHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pageId: bookmark.pageId, url: bookmark.url, index: -1 }),
      signal: requestTimeout(),
    });
  } catch (error) {
    console.warn('nextDash track open:', error);
  }
}

/**
 * disposition is 'currentTab', 'newForegroundTab' or 'newBackgroundTab', as the
 * omnibox names them. false when nothing was opened.
 */
async function openBookmark(bookmark, disposition) {
  const url = openableUrl(bookmark?.url);
  if (!url) return false;
  try {
    const opening = disposition === 'currentTab'
      ? chrome.tabs.update({ url })
      : chrome.tabs.create({ url, active: disposition === 'newForegroundTab' });
    // Before the await: a new tab in front closes the popup, and nothing after
    // it runs there.
    countOpen({ pageId: bookmark.pageId, url: bookmark.url });
    await opening;
    return true;
  } catch (error) {
    console.warn('nextDash open:', error);
    return false;
  }
}

function countOpen(bookmark) {
  if (globalThis.nextDashIsBackground) {
    void trackOpen(bookmark);
    return;
  }
  try {
    void Promise.resolve(chrome.runtime.sendMessage({ type: 'nextdash:track-open', bookmark })).catch(() => {});
  } catch {
    // The count is not worth keeping the page from opening.
  }
}
