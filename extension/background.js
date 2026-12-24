// Chromium runs this file as a service worker and loads the helpers here.
// Firefox runs it as a background script and has no importScripts: its build
// lists these same files before background.js in the manifest, read from this
// call by scripts/build-extension.mjs.
if (typeof importScripts === 'function') {
  importScripts(
    'save-common.js',
    'i18n.js',
    'bookmark-form/bookmark-url-utils.js',
    'bookmark-form/bookmark-preview-service.js',
    'search/fuzzy-search.js',
    'search/typo-match.js',
    'search/search-engine.js',
    'search/index-store.js',
    'search/open-bookmark.js',
    'omnibox.js'
  );
}

// Tells open-bookmark.js to count an open itself instead of sending a message.
globalThis.nextDashIsBackground = true;

// Only the background writes the copy of the bookmarks and sends the counts, so
// the other pages ask. true keeps the channel open for the answer.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'nextdash:search-refresh') {
    void refreshSearchIndex({ again: message.again === true }).then(sendResponse);
    return true;
  }
  if (message?.type === 'nextdash:track-open') {
    void trackOpen(message.bookmark).then(() => sendResponse({}));
    return true;
  }
  return undefined;
});

/** Another server, or none: its copy goes before the new one is fetched. */
async function replaceSearchIndex() {
  try {
    await clearSearchIndex();
  } catch (e) {
    console.error('nextDash search clear:', e);
  }
  await refreshSearchIndex();
}

const BADGE_MS = 3500;
const TOAST_MS = 4000;

// One badge, so one timer: an earlier save's timeout used to clear the badge
// of a save made within 3.5 seconds of it.
let badgeTimer = null;

function flashBadge(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => {
    badgeTimer = null;
    // Back to the resting badge, which is not always an empty one.
    void showAccessState();
  }, BADGE_MS);
}

async function ensureBackgroundI18n() {
  if (!Object.keys(extStrings).length) await initExtensionI18nBackground();
}

// Here and not in omnibox.js: Firefox runs that file before this one exists,
// and an error there leaves the address bar without its listeners.
if (chrome.omnibox) loadOmniboxStrings();

/**
 * The resting state of the toolbar button: a ? and an explanation while a
 * server is set that the browser does not let the extension reach, which is
 * what an install can look like after an update.
 */
async function showAccessState() {
  const { serverUrl } = await chrome.storage.sync.get(['serverUrl']);
  const blocked = Boolean(serverUrl) && !(await hasServerAccess(serverUrl));
  // A quick save's own badge is on screen; its timer comes back here.
  if (badgeTimer) return;
  let title = chrome.runtime.getManifest().action.default_title;
  if (blocked) {
    await ensureBackgroundI18n();
    title = extT('quickNoAccess', 'Not allowed yet: open the extension and allow access to nextDash');
    chrome.action.setBadgeBackgroundColor({ color: '#FFD600' });
  }
  chrome.action.setBadgeText({ text: blocked ? '?' : '' });
  chrome.action.setTitle({ title });
}

// Runs in the page, so it can use nothing from here. A closed shadow root: the
// site cannot read which of your pages the link went to.
function showQuickSaveToast(message, color, ms) {
  const id = 'nextdash-quick-save-toast';
  document.getElementById(id)?.remove();
  const host = document.createElement('div');
  host.id = id;
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.textContent = message;
  Object.assign(box.style, {
    position: 'fixed', right: '16px', bottom: '16px', zIndex: '2147483647',
    maxWidth: 'min(360px, calc(100vw - 32px))', padding: '10px 14px',
    background: '#1b1f24', color: '#f2f4f6', borderLeft: `4px solid ${color}`,
    borderRadius: '6px', boxShadow: '0 4px 16px rgba(0,0,0,0.35)',
    font: '14px/1.4 system-ui, sans-serif', textAlign: 'left', overflowWrap: 'anywhere',
  });
  host.attachShadow({ mode: 'closed' }).appendChild(box);
  document.documentElement.appendChild(host);
  // This world is the extension's own; the page's scripts do not see it.
  globalThis.nextDashQuickSaveToast = box;
  setTimeout(() => host.remove(), ms);
}

const QUICK_OUTCOMES = {
  saved: ['+', '#00FF9C', 'quickSaved', 'Saved to {where}'],
  savedPlain: ['+', '#00FF9C', 'quickSavedPlain', 'Saved to nextDash'],
  savedInbox: ['+', '#00FF9C', 'quickSavedInbox', 'Saved to Inbox'],
  duplicate: ['D', '#FFD600', 'quickDuplicate', 'Already there'],
  duplicateAt: ['D', '#FFD600', 'quickDuplicateAt', 'Already there: {where}'],
  duplicateInbox: ['D', '#FFD600', 'quickDuplicateInbox', 'Already in Inbox'],
  noServer: ['?', '#FFD600', 'quickNoServer', 'Not set up yet: open the extension and enter your nextDash URL'],
  noAccess: ['?', '#FFD600', 'quickNoAccess', 'Not allowed yet: open the extension and allow access to nextDash'],
  badUrl: ['×', '#FF0055', 'quickBadUrl', 'This page cannot be saved'],
  notAllowed: ['!', '#FF0055', 'quickNotAllowed', 'Not allowed: check the write token in the extension settings'],
  unreachable: ['!', '#FF0055', 'quickUnreachable', 'Server not reachable'],
  serverError: ['!', '#FF0055', 'quickServerError', 'Not saved: the server answered {status}'],
  failed: ['!', '#FF0055', 'quickFailed', 'Not saved: something went wrong'],
};

/**
 * Say how a quick save ended: the badge, the button's tooltip, and a short
 * message on the page it was made from. activeTab, which the shortcut and the
 * context menu grant, is enough for that. Where a page takes no script, the
 * popup shows the message instead.
 */
async function reportQuickSave(tab, outcome, vars) {
  const [badge, color, key, fallback] = QUICK_OUTCOMES[outcome];
  flashBadge(badge, color);
  try {
    await ensureBackgroundI18n();
    const message = extT(key, fallback, vars);
    chrome.action.setTitle({ title: message });
    let shown = false;
    if (tab?.id != null && tab.id >= 0) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: showQuickSaveToast,
          args: [message, color, TOAST_MS],
        });
        shown = true;
      } catch {
        // A browser page, the add-on store, a PDF viewer.
      }
    }
    if (shown) await chrome.storage.local.remove('lastQuickSave');
    else await chrome.storage.local.set({ lastQuickSave: { message, at: Date.now() } });
  } catch (e) {
    console.error('nextDash quick save message:', e);
  }
}

// A refusal with a status, a server that never answered, or anything else.
function failureOutcome(error) {
  if (error?.status === 401 || error?.status === 403) return ['notAllowed'];
  if (error?.status) return ['serverError', { status: error.status }];
  // fetch rejects with a TypeError when nothing answers, and a timeout aborts.
  if (error instanceof TypeError || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return ['unreachable'];
  }
  return ['failed'];
}

function placeLabel(pageName, categoryName) {
  return [pageName, categoryName].map((part) => String(part || '').trim()).filter(Boolean).join(' → ');
}

function duplicateOutcome(conflict) {
  const where = placeLabel(conflict?.pageName, conflict?.categoryName);
  return where ? ['duplicateAt', { where }] : ['duplicate'];
}

async function installContextMenus() {
  await initExtensionI18nBackground();
  const savePageTitle = extT('contextMenuSavePage', 'Save page to nextDash');
  const saveLinkTitle = extT('contextMenuSaveLink', 'Save link to nextDash');
  const inboxPageTitle = extT('contextMenuInboxPage', 'Save page to nextDash Inbox');
  const inboxLinkTitle = extT('contextMenuInboxLink', 'Save link to nextDash Inbox');

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'nextdash-save-page',
      title: savePageTitle,
      contexts: ['page']
    });
    chrome.contextMenus.create({
      id: 'nextdash-save-link',
      title: saveLinkTitle,
      contexts: ['link']
    });
    // The popup has had a Save to Inbox button all along, while the two routes
    // that exist to avoid the popup — the shortcut and this menu — could only
    // ever make a bookmark on a page. Right-clicking a link is the most common
    // capture gesture there is, and it was the one that could not reach the
    // inbox.
    chrome.contextMenus.create({
      id: 'nextdash-inbox-page',
      title: inboxPageTitle,
      contexts: ['page']
    });
    chrome.contextMenus.create({
      id: 'nextdash-inbox-link',
      title: inboxLinkTitle,
      contexts: ['link']
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  installContextMenus();
  void showAccessState();
});

chrome.runtime.onStartup.addListener(() => {
  installContextMenus();
  void showAccessState();
});

chrome.permissions?.onAdded?.addListener(() => {
  void showAccessState();
  // A check that is running may just have found no access.
  void refreshSearchIndex({ again: true });
});
chrome.permissions?.onRemoved?.addListener(() => void showAccessState());

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.extensionLocale) {
    // Drop the old language, so the next message loads the new one.
    extStrings = {};
    installContextMenus();
  }
  if (area === 'sync' && changes.serverUrl) {
    void showAccessState();
    const { oldValue, newValue } = changes.serverUrl;
    if (normalizeServerUrl(oldValue) !== normalizeServerUrl(newValue)) void replaceSearchIndex();
  }
});

// tab is the one the save was made from, where the message is shown. Without a
// name the bookmark takes the page's own title, else its address.
async function quickSaveBookmark(givenName, url, tab) {
  const done = async (result, outcome, vars) => {
    await reportQuickSave(tab, outcome, vars);
    return result;
  };
  const sync = await chrome.storage.sync.get(['serverUrl', 'defaultPage', 'defaultCategory']);
  const serverUrl = sync.serverUrl;
  if (!serverUrl) {
    return done({ ok: false, reason: 'no_server' }, 'noServer');
  }
  // Without the server's origin granted there is no save: say what to do.
  if (!(await hasServerAccess(serverUrl))) {
    return done({ ok: false, reason: 'no_access' }, 'noAccess');
  }
  if (!isBookmarkableUrl(url)) {
    return done({ ok: false, reason: 'bad_url' }, 'badUrl');
  }

  const saveUrl = (typeof BookmarkUrlUtils !== 'undefined' ? BookmarkUrlUtils.ensureHttpUrl(url) : ensureHttpUrl(url)) || url;

  // What the server takes; a page title can be longer.
  let name = [...(givenName || saveUrl)].slice(0, 500).join('');

  const { lastSaveContext } = await chrome.storage.local.get('lastSaveContext');

  let target;
  try {
    target = await resolveSaveTarget(serverUrl, sync, lastSaveContext || null);
  } catch (e) {
    console.error('nextDash quick save:', e);
    return done({ ok: false, reason: 'resolve' }, ...failureOutcome(e));
  }
  const { pageId, category, pageName, categoryName } = target;

  try {
    // Inside the try: neither the command nor the context-menu caller awaits
    // this promise, so a rejection here would leave the user without a word.
    const check = await quickCheckBookmark(serverUrl, name, saveUrl);
    if (check?.duplicate) {
      return done({ ok: false, reason: 'duplicate' }, ...duplicateOutcome(check.conflict));
    }

    // After the duplicate check: the favicon upload stores a file only a
    // saved bookmark refers to.
    const extras = await fetchBookmarkExtras(serverUrl, saveUrl);
    const { icon, previewTitle, previewDesc, previewImage } = extras;
    let shortcut = check?.shortcut || '';
    if (!givenName && previewTitle) {
      name = String(previewTitle).slice(0, 500);
      // The first suggestion was made from the address.
      shortcut = (await quickCheckBookmark(serverUrl, name, saveUrl).catch(() => null))?.shortcut || '';
    }
    const add = (withShortcut) => postAddBookmark(serverUrl, pageId, name, saveUrl, category, '', [], {
      shortcut: withShortcut,
      icon,
      previewTitle,
      previewDesc,
      previewImage,
    });
    let res = await add(shortcut);
    let body = res.status === 409 ? await res.json().catch(() => ({})) : null;
    // Taken between the check and the add: save without one.
    if (body?.error === 'duplicate_shortcut') {
      res = await add('');
      body = res.status === 409 ? await res.json().catch(() => ({})) : null;
    }
    // The address already filed: the server says so with a 409, which is a
    // duplicate, not a failure.
    if (body?.error === 'duplicate_url') {
      return done({ ok: false, reason: 'duplicate' }, ...duplicateOutcome(body.conflict));
    }
    if (!res.ok) {
      return done({ ok: false, reason: 'http' }, ...failureOutcome({ status: res.status }));
    }
    const where = placeLabel(pageName, categoryName);
    await reportQuickSave(tab, where ? 'saved' : 'savedPlain', { where });
  } catch (e) {
    console.error('nextDash quick save POST:', e);
    return done({ ok: false, reason: 'network' }, ...failureOutcome(e));
  }

  // The bookmark is in: nothing from here on may report it as failed.
  // Not awaited, and it never rejects.
  void refreshSearchIndex({ again: true });
  try {
    await persistLastSaveContext(serverUrl, pageId, category);
    await notifyDashboardBookmarkSaved(serverUrl, pageId, name);
  } catch (e) {
    console.error('nextDash quick save follow-up:', e);
  }
  return { ok: true };
}

/**
 * Save a URL straight to the inbox, with the same badge and messages as the
 * bookmark path.
 *
 * No page, no category, no duplicate lookup against a page — the inbox is the
 * place for a link you have not decided about yet, and the server refuses a URL
 * it already holds.
 */
async function quickSaveToInbox(title, url, tab) {
  const done = async (result, outcome, vars) => {
    await reportQuickSave(tab, outcome, vars);
    return result;
  };
  const { serverUrl } = await chrome.storage.sync.get(['serverUrl']);
  if (!serverUrl) {
    return done({ ok: false, reason: 'no_server' }, 'noServer');
  }
  if (!(await hasServerAccess(serverUrl))) {
    return done({ ok: false, reason: 'no_access' }, 'noAccess');
  }
  if (!isBookmarkableUrl(url)) {
    return done({ ok: false, reason: 'bad_url' }, 'badUrl');
  }
  try {
    const res = await postInboxLink(serverUrl, url, { title: title || '', source: 'extension' });
    if (res.status === 409) {
      const body = await res.json().catch(() => ({}));
      // Also a 409: a full inbox, on a server that still caps it.
      if (body?.error === 'at_capacity') {
        return done({ ok: false, reason: 'http' }, 'serverError', { status: res.status });
      }
      // The URL is already in the inbox: not a failure, and not something to
      // report as one.
      return done({ ok: false, reason: 'duplicate' }, 'duplicateInbox');
    }
    if (!res.ok) {
      return done({ ok: false, reason: 'http' }, ...failureOutcome({ status: res.status }));
    }
    return done({ ok: true }, 'savedInbox');
  } catch (e) {
    console.error('nextDash inbox save:', e);
    return done({ ok: false, reason: 'network' }, ...failureOutcome(e));
  }
}

chrome.commands.onCommand.addListener((command) => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab?.url) return;
    const title = tab.title || tab.url;
    if (command === 'quick-save') {
      quickSaveBookmark(title, tab.url, tab);
      return;
    }
    if (command === 'quick-save-inbox') {
      quickSaveToInbox(title, tab.url, tab);
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'nextdash-inbox-link' && info.linkUrl) {
    const name = (info.linkText && String(info.linkText).trim()) || info.linkUrl;
    quickSaveToInbox(name.slice(0, 500), info.linkUrl, tab);
    return;
  }
  if (info.menuItemId === 'nextdash-inbox-page' && tab?.url) {
    quickSaveToInbox(tab.title || tab.url, tab.url, tab);
    return;
  }
  if (info.menuItemId === 'nextdash-save-link' && info.linkUrl) {
    // Only Firefox gives the link's text.
    const name = String(info.linkText || '').trim();
    quickSaveBookmark(name.slice(0, 500), info.linkUrl, tab);
    return;
  }
  if (info.menuItemId === 'nextdash-save-page' && tab?.url) {
    const title = tab.title || tab.url;
    quickSaveBookmark(title, tab.url, tab);
  }
});
