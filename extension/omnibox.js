// The address bar: "nd", a space and a few letters. Loaded by the background
// script, which the browser stops when idle and starts again for these events.

const OMNIBOX_LIMIT = 6;

// { key, engine }; only saves building it again on every keystroke.
let omniboxCache = null;
let omniboxSequence = 0;
let omniboxStrings = null;

/** The engine over the stored copy, or null when there is no copy to be had. */
async function omniboxEngine() {
  let index = await readSearchIndex();
  if (!index) {
    await refreshSearchIndex();
    index = await readSearchIndex();
  }
  if (!index) return null;
  const key = `${index.serverUrl} ${index.fetchedAt}`;
  if (omniboxCache?.key !== key) omniboxCache = { key, engine: new ExtensionSearchEngine(index) };
  return omniboxCache.engine;
}

/** Chromium reads a description as XML, Firefox as plain text. */
function omniboxUsesXml() {
  return chrome.runtime.getURL('').startsWith('chrome-extension:');
}

function escapeOmniboxXml(text) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
  return text.replace(/[&<>"']/g, (char) => entities[char]);
}

// Control characters and half a surrogate pair make Chromium's parser refuse
// the whole description.
function cleanOmniboxText(text) {
  return text.replace(/[\u0000-\u001F\u007F-\u009F\uFFFE\uFFFF\p{Surrogate}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
}

function omniboxSuggestions(engine, text, { xml }) {
  const list = [];
  const listed = new Set();
  for (const { bookmark, place } of engine.search(text)) {
    const url = bookmark.url;
    if (listed.has(url) || !openableUrl(url)) continue;
    listed.add(url);
    const description = cleanOmniboxText(`${bookmark.name || url} — ${place}`);
    list.push({ content: url, description: xml ? escapeOmniboxXml(description) : description });
    if (list.length === OMNIBOX_LIMIT) break;
  }
  return list;
}

function openOmniboxPage(url, disposition) {
  return disposition === 'currentTab'
    ? chrome.tabs.update({ url })
    : chrome.tabs.create({ url, active: disposition === 'newForegroundTab' });
}

/** text is the address of a chosen suggestion, or else what was typed. */
async function omniboxEnter(text, disposition) {
  const server = await searchServerUrl();
  if (!server) {
    await openOmniboxPage(chrome.runtime.getURL('popup.html#settings'), disposition);
    return;
  }
  const engine = await omniboxEngine();
  const bookmark = engine
    && (engine.index.bookmarks.find((item) => item.url === text) || engine.search(text)[0]?.bookmark);
  if (bookmark && await openBookmark(bookmark, disposition)) return;
  await openOmniboxPage(`${server}/`, disposition);
}

/** The top line, which stands there whatever is typed. */
function setOmniboxDefault({ needsSetup = false } = {}) {
  const description = needsSetup
    ? extT('omniboxNoServer', 'Set up nextDash first: Enter opens the settings')
    : extT('omniboxDefault', 'Open the best nextDash match');
  chrome.omnibox.setDefaultSuggestion({
    description: omniboxUsesXml() ? escapeOmniboxXml(description) : description,
  });
}

async function updateOmniboxDefault() {
  setOmniboxDefault({ needsSetup: !(await searchServerUrl()) });
}

// Not waited for: with no language chosen it asks the server first.
function loadOmniboxStrings() {
  omniboxStrings ??= ensureBackgroundI18n()
    .then(updateOmniboxDefault)
    .catch((error) => console.warn('nextDash address bar:', error))
    .finally(() => { omniboxStrings = null; });
}

async function suggestOmnibox(text, suggest) {
  const sequence = ++omniboxSequence;
  loadOmniboxStrings();
  const engine = await omniboxEngine();
  // A newer keystroke has its own answer coming.
  if (sequence !== omniboxSequence) return;
  suggest(engine ? omniboxSuggestions(engine, text, { xml: omniboxUsesXml() }) : []);
}

// At the top level, so these are registered when an event wakes the script.
// Firefox for Android has no address bar API.
if (chrome.omnibox) {
  setOmniboxDefault();
  void updateOmniboxDefault().catch((error) => console.warn('nextDash address bar:', error));
  // Firefox draws the line before it tells that someone started typing, so that
  // event is too late for the first search after the server was set.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.serverUrl) loadOmniboxStrings();
  });
  chrome.omnibox.onInputStarted.addListener(() => {
    loadOmniboxStrings();
    void refreshSearchIndex();
  });
  chrome.omnibox.onInputChanged.addListener((text, suggest) => {
    void suggestOmnibox(text, suggest).catch((error) => console.warn('nextDash address bar:', error));
  });
  chrome.omnibox.onInputEntered.addListener((text, disposition) => {
    void omniboxEnter(text, disposition).catch((error) => console.warn('nextDash address bar:', error));
  });
}
