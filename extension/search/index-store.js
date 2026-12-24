// The local copy of the bookmarks that search reads. Only the background script
// writes it; the popup and the sidebar read it and ask for a check.

// Opening a bookmark does not move the server's revision, so openCount and
// lastOpened only arrive with a full fetch.
const SEARCH_INDEX_MAX_AGE_MS = 60 * 60 * 1000;
const SEARCH_UNSORTED_PAGE_ID = 999999;
const SEARCH_BOOKMARK_FIELDS = [
  'name', 'url', 'tags', 'note', 'previewDesc', 'openCount', 'lastOpened', 'pageId', 'category', 'icon',
];

// The running check, { server, promise }, shared by everyone who asks meanwhile.
let searchRefresh = null;

async function searchServerUrl() {
  const { serverUrl } = await chrome.storage.sync.get(['serverUrl']);
  return normalizeServerUrl(serverUrl);
}

async function readSearchIndex() {
  const { searchIndex } = await chrome.storage.local.get('searchIndex');
  const server = await searchServerUrl();
  if (!searchIndex || !server || searchIndex.serverUrl !== server) return null;
  return searchIndex;
}

async function clearSearchIndex() {
  await chrome.storage.local.remove(['searchIndex', 'searchIndexCheckedAt']);
}

async function fetchSearchJson(server, path) {
  const response = await fetch(new URL(path, server), { signal: requestTimeout() });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

// A proxy or a sign-in page can answer 200 with something else entirely.
async function fetchSearchList(server, path) {
  const list = await fetchSearchJson(server, path);
  if (!Array.isArray(list)) throw new Error(`${path}: not a list`);
  return list.filter((item) => item && typeof item === 'object');
}

function searchBookmarkFields(bookmark) {
  const kept = {};
  for (const field of SEARCH_BOOKMARK_FIELDS) {
    if (bookmark[field] !== undefined) kept[field] = bookmark[field];
  }
  return kept;
}

async function checkSearchIndex(server, now) {
  if (!server) return { state: 'no_server' };
  if (!(await hasServerAccess(server))) return { state: 'no_access' };

  // The revision first: a change made while the rest is fetched then shows up
  // at the next check.
  const answer = await fetchSearchJson(server, '/api/data-revision');
  const revision = answer?.revision;
  if (typeof revision !== 'string') throw new Error('data-revision: no revision');

  const stored = await readSearchIndex();
  if (stored && stored.serverUrl === server && stored.revision === revision
    && now - stored.fetchedAt < SEARCH_INDEX_MAX_AGE_MS) {
    await chrome.storage.local.set({ searchIndexCheckedAt: now });
    return { state: 'fresh' };
  }

  // Not loadPagesList: it adds a page 1 that may not exist.
  const [bookmarks, pageList] = await Promise.all([
    fetchSearchList(server, '/api/bookmarks?all=true'),
    fetchSearchList(server, '/api/pages'),
  ]);
  const pages = pageList.map((page) => ({ id: Number(page.id), name: String(page.name || '') }));
  const categories = {};
  await Promise.all(pages.filter((page) => page.id !== SEARCH_UNSORTED_PAGE_ID).map(async (page) => {
    for (const category of await fetchSearchList(server, `/api/categories?page=${page.id}`)) {
      categories[`${page.id}::${category.id}`] = String(category.name || '');
    }
  }));

  if ((await searchServerUrl()) !== server) return { state: 'error' };
  await chrome.storage.local.set({
    searchIndex: {
      serverUrl: server,
      revision,
      fetchedAt: now,
      bookmarks: bookmarks.map(searchBookmarkFields),
      pages,
      categories,
      // Chromium stores object keys sorted; this keeps the server's order.
      categoryOrder: Object.keys(categories),
    },
    searchIndexCheckedAt: now,
  });
  return { state: 'updated' };
}

/**
 * Bring the copy up to date; background only, and never rejects. `again` is for
 * a caller that just changed something: a check already running may have read
 * the server before that, so another one follows it.
 */
async function refreshSearchIndex({ now = Date.now(), again = false } = {}) {
  try {
    const server = await searchServerUrl();
    if (again && searchRefresh?.server === server) await searchRefresh.promise;
    // Also where a second `again` caller joins the follow-up of the first.
    if (searchRefresh?.server === server) return await searchRefresh.promise;

    const run = { server };
    run.promise = checkSearchIndex(server, now)
      .catch((error) => {
        // By name: fetch rejects with these when nothing answers.
        const offline = ['TypeError', 'TimeoutError', 'AbortError'].includes(error?.name);
        if (!offline) console.error('nextDash search refresh:', error);
        return { state: offline ? 'offline' : 'error' };
      })
      .finally(() => {
        if (searchRefresh === run) searchRefresh = null;
      });
    searchRefresh = run;
    return await run.promise;
  } catch (error) {
    console.error('nextDash search refresh:', error);
    return { state: 'error' };
  }
}

/** For the popup and the sidebar: have the background run the check. */
async function requestIndexRefresh({ again = false } = {}) {
  const message = again
    ? { type: 'nextdash:search-refresh', again }
    : { type: 'nextdash:search-refresh' };
  try {
    return (await chrome.runtime.sendMessage(message)) || { state: 'error' };
  } catch {
    return { state: 'error' };
  }
}
