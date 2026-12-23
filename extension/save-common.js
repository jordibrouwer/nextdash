// Shared helpers for popup + service worker (importScripts / <script> order)

function normalizeServerUrl(serverUrl) {
  return String(serverUrl || '').trim().replace(/\/+$/, '');
}

// The manifest asks for no site at install: http and https are optional host
// permissions, and only the nextDash server's origin is asked for, from the
// popup (Save Settings, the reload button or Allow access). Match patterns
// carry no port.
function serverAccessPattern(serverUrl) {
  try {
    const url = new URL(normalizeServerUrl(serverUrl));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return '';
  }
}

async function hasServerAccess(serverUrl) {
  const pattern = serverAccessPattern(serverUrl);
  if (!pattern || typeof chrome.permissions?.contains !== 'function') return true;
  try {
    return await chrome.permissions.contains({ origins: [pattern] });
  } catch {
    return true;
  }
}

/**
 * Ask for the server's origin. Call it first thing in a click or submit
 * handler: Firefox only shows the prompt from a user action, and an await
 * before the call ends that action.
 */
function requestServerAccess(serverUrl) {
  const pattern = serverAccessPattern(serverUrl);
  if (!pattern || typeof chrome.permissions?.request !== 'function') return Promise.resolve(true);
  try {
    return Promise.resolve(chrome.permissions.request({ origins: [pattern] })).catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

async function getStoredWriteToken() {
  try {
    const sync = await chrome.storage.sync.get(['writeToken']);
    const token = String(sync.writeToken || '').trim();
    // Every read refreshes the copy nextDashWriteHeaders sends (below).
    cachedWriteToken = token;
    return token;
  } catch {
    return '';
  }
}

// The shared bookmark-form code (link previews, icon uploads) adds the token
// through a synchronous nextDashWriteHeaders, which only the dashboard defined:
// with a token set, every preview and icon upload from the extension got 401
// and was dropped as "optional". Defined here from a cached copy of the token,
// kept current as the options page changes it.
let cachedWriteToken = '';
void getStoredWriteToken().then((token) => { cachedWriteToken = token; });
try {
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === 'sync' && changes.writeToken) {
      cachedWriteToken = String(changes.writeToken.newValue || '').trim();
    }
  });
} catch {
  // No storage events (a test harness): the token read at start stands.
}
if (typeof globalThis.nextDashWriteHeaders !== 'function') {
  globalThis.nextDashWriteHeaders = (extraHeaders = {}) => {
    const headers = { ...(extraHeaders || {}) };
    if (cachedWriteToken) headers['X-NextDash-Token'] = cachedWriteToken;
    return headers;
  };
}

async function apiWriteHeaders(extraHeaders = {}) {
  const headers = { ...(extraHeaders || {}) };
  const token = await getStoredWriteToken();
  if (token) {
    headers['X-NextDash-Token'] = token;
  }
  return headers;
}

function isBookmarkableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const normalized = typeof BookmarkUrlUtils !== 'undefined'
      ? BookmarkUrlUtils.ensureHttpUrl(url)
      : ensureHttpUrl(url);
    const u = new URL(normalized);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function ensureHttpUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * The icon and preview for an address. uploadIcon false leaves the favicon
 * where it is and returns its address as iconSource: an upload stores a file
 * in data/icons that only a saved bookmark refers to, and the popup asked for
 * one on every open and every edit of the address.
 */
async function fetchBookmarkExtras(serverUrl, url, { uploadIcon = true } = {}) {
  const base = normalizeServerUrl(serverUrl);
  const safeUrl = typeof BookmarkUrlUtils !== 'undefined'
    ? BookmarkUrlUtils.ensureHttpUrl(url)
    : ensureHttpUrl(url);
  if (!safeUrl || !isBookmarkableUrl(safeUrl)) return { url: safeUrl };

  const extras = { url: safeUrl };
  if (typeof BookmarkPreviewService === 'undefined') return extras;

  if (uploadIcon) {
    try {
      const icon = await BookmarkPreviewService.fetchAndUploadFavicon(safeUrl, base);
      if (icon) extras.icon = icon;
    } catch { /* optional */ }
  }

  // An app the icon sets know shows its set icon, so no favicon is wanted.
  let setIcon = false;
  try {
    const preview = await BookmarkPreviewService.fetchLinkPreview(safeUrl, base);
    if (preview.title) extras.previewTitle = preview.title;
    if (preview.description) extras.previewDesc = preview.description;
    if (preview.image) extras.previewImage = preview.image;
    setIcon = preview.setIcon === true;
    if (!uploadIcon && !setIcon) extras.iconSource = preview.iconSource || '';
  } catch { /* optional */ }
  if (!uploadIcon && !setIcon && !extras.iconSource && typeof BookmarkUrlUtils !== 'undefined') {
    extras.iconSource = BookmarkUrlUtils.deriveFaviconFromBookmarkUrl(safeUrl) || '';
  }

  return extras;
}

function normalizePagesData(pages) {
  const raw = Array.isArray(pages) ? pages : [];
  const list = raw
    .filter((page) => page && Number.isFinite(Number(page.id)) && Number(page.id) >= 1)
    .map((page) => ({
      ...page,
      id: Number(page.id),
      name: String(page.name || '').trim(),
    }));

  if (!list.some((page) => page.id === 1)) {
    list.unshift({ id: 1, name: 'main' });
  }
  if (list.length === 0) {
    return [{ id: 1, name: 'main' }];
  }
  list.forEach((page) => {
    if (!page.name) {
      page.name = page.id === 1 ? 'main' : `Page ${page.id}`;
    }
  });
  return list;
}

// How long a save waits for a server before calling it not reachable. Without
// a limit an address that does not answer held a quick save until the browser
// stopped the background script, and nothing was ever said.
const SERVER_TIMEOUT_MS = 10000;

function requestTimeout() {
  return typeof AbortSignal !== 'undefined' && AbortSignal.timeout
    ? AbortSignal.timeout(SERVER_TIMEOUT_MS)
    : undefined;
}

async function loadPagesList(serverUrl) {
  const base = normalizeServerUrl(serverUrl);
  const response = await fetch(new URL('/api/pages', base), { signal: requestTimeout() });
  if (!response.ok) throw Object.assign(new Error('pages'), { status: response.status });
  const pages = await response.json();
  return normalizePagesData(pages);
}

async function loadCategoriesList(serverUrl, pageId) {
  const base = normalizeServerUrl(serverUrl);
  const response = await fetch(new URL(`/api/categories?page=${pageId}`, base));
  if (!response.ok) throw Object.assign(new Error('categories'), { status: response.status });
  return response.json();
}

function normalizeShortcutValue(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

/**
 * Ask the server whether the address is filed already and which shortcut for
 * the name is free: { duplicate, conflict, shortcut }. null when it cannot say
 * (a nextDash from before this route); the add still refuses a duplicate.
 */
async function quickCheckBookmark(serverUrl, name, url) {
  const target = new URL('/api/bookmarks/quick-check', normalizeServerUrl(serverUrl));
  target.searchParams.set('url', url);
  target.searchParams.set('name', name || '');
  const response = await fetch(target, { signal: requestTimeout() });
  if (!response.ok) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function postAddBookmark(serverUrl, pageId, name, url, category, note, tags, extras = {}) {
  const base = normalizeServerUrl(serverUrl);
  const shortcut = normalizeShortcutValue(extras.shortcut);
  const bookmark = {
    name,
    url,
    category: category || '',
    shortcut,
    checkStatus: false,
    note: note || '',
    tags: Array.isArray(tags) ? tags : [],
  };
  if (extras.icon) bookmark.icon = extras.icon;
  if (extras.previewTitle) bookmark.previewTitle = extras.previewTitle;
  if (extras.previewDesc) bookmark.previewDesc = extras.previewDesc;
  if (extras.previewImage) bookmark.previewImage = extras.previewImage;
  return fetch(new URL('/api/bookmarks/add', base), {
    method: 'POST',
    headers: await apiWriteHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      page: parseInt(pageId, 10),
      bookmark,
      // The server refuses a second copy on the same page outright and asks
      // about one on another page; this is the answer to the asking, and the
      // popup only sets it after the message has been shown once.
      allowDuplicate: extras.allowDuplicate === true,
    })
  });
}

async function postInboxLink(serverUrl, url, options = {}) {
  const base = normalizeServerUrl(serverUrl);
  return fetch(new URL('/api/inbox', base), {
    method: 'POST',
    headers: await apiWriteHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      url,
      title: options.title || '',
      note: options.note || '',
      source: options.source || 'extension',
      // AddInboxItem has accepted tags since the extension could send them; this
      // never did, so anything the caller knew about a link was dropped on the
      // way in with no error to notice.
      tags: Array.isArray(options.tags) ? options.tags : [],
    }),
    signal: requestTimeout(),
  });
}

async function resolveSaveTarget(serverUrl, syncDefaults, lastCtx) {
  const pages = await loadPagesList(serverUrl);
  if (!pages.length) throw new Error('no_pages');
  const ids = new Set(pages.map((p) => String(p.id)));
  const norm = normalizeServerUrl(serverUrl);

  let pageId = '';
  if (lastCtx && normalizeServerUrl(lastCtx.serverUrl) === norm && lastCtx.pageId && ids.has(String(lastCtx.pageId))) {
    pageId = String(lastCtx.pageId);
  } else if (syncDefaults.defaultPage != null && String(syncDefaults.defaultPage) !== '' && ids.has(String(syncDefaults.defaultPage))) {
    pageId = String(syncDefaults.defaultPage);
  } else if (ids.has('1')) {
    pageId = '1';
  } else {
    pageId = String(pages[0].id);
  }

  let category = '';
  if (lastCtx && normalizeServerUrl(lastCtx.serverUrl) === norm && lastCtx.category !== undefined && lastCtx.category !== '') {
    category = lastCtx.category;
  } else if (syncDefaults.defaultCategory) {
    category = syncDefaults.defaultCategory;
  }

  const cats = await loadCategoriesList(serverUrl, pageId);
  const found = category ? cats.find((c) => c.id === category) : null;
  if (!found) category = '';

  const pageName = pages.find((p) => String(p.id) === pageId)?.name || '';
  return { pageId, category, pageName, categoryName: found?.name || '' };
}

async function persistLastSaveContext(serverUrl, pageId, category) {
  await chrome.storage.local.set({
    lastSaveContext: {
      serverUrl: normalizeServerUrl(serverUrl),
      pageId: String(pageId),
      category: category || ''
    }
  });
}

async function buildDashboardDeepLink(serverUrl, pageId) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) return `${base}/`;
  try {
    const pages = await loadPagesList(serverUrl);
    const idx = pages.findIndex((p) => String(p.id) === String(pageId));
    if (idx >= 0) {
      return `${base}/#${idx + 1}`;
    }
  } catch (e) {
    console.error('buildDashboardDeepLink:', e);
  }
  return `${base}/`;
}

/**
 * Notify open nextDash tabs (same server URL) so the dashboard can toast + refresh.
 */
async function notifyDashboardBookmarkSaved(serverUrl, pageId, bookmarkName, toastMessage) {
  const base = normalizeServerUrl(serverUrl);
  if (!base || typeof chrome.tabs?.query !== 'function' || typeof chrome.scripting?.executeScript !== 'function') {
    return;
  }
  const hash = await buildDashboardDeepLink(serverUrl, pageId);
  const message = toastMessage || (bookmarkName
    ? `"${String(bookmarkName).slice(0, 80)}" saved to nextDash`
    : 'Bookmark saved to nextDash');
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({});
  } catch (e) {
    return;
  }
  const matching = tabs.filter((tab) => {
    if (!tab.id || !tab.url) return false;
    try {
      const tabOrigin = new URL(tab.url).origin;
      const serverOrigin = new URL(base).origin;
      return tabOrigin === serverOrigin && tab.url.startsWith(base);
    } catch {
      return false;
    }
  });
  const payload = { message, pageId: String(pageId), hash };
  await Promise.all(matching.map(async (tab) => {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (payload) => {
          // Firefox keeps an object made here out of the page's reach until it
          // is cloned into the page. Chrome has no cloneInto and needs none.
          const detail = typeof globalThis.cloneInto === 'function'
            ? globalThis.cloneInto(payload, window)
            : payload;
          window.dispatchEvent(new CustomEvent('nextdash:bookmark-saved', { detail }));
        },
        args: [payload]
      });
    } catch (e) {
      // Tab may not allow injection (chrome://, etc.)
    }
  }));
}
