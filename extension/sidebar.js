// The Firefox sidebar: the popup's search, and browsing by page and category
// while the field is empty.
document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('ext-search-input');
  const results = document.getElementById('ext-search-results');
  const hint = document.getElementById('ext-search-hint');
  const browse = document.getElementById('sidebar-browse');
  input.focus();

  // key -> true (closed) or false (open), only for what was changed by hand.
  // null until it is read, so nothing is drawn in the wrong state first.
  let collapsed = null;
  let drawn = '';
  // A hidden list forgets how far it was scrolled.
  let scrolled = 0;

  const panel = createSearchPanel({
    input,
    list: document.getElementById('ext-search-list'),
    status: document.getElementById('ext-search-status'),
    onQueryChange: (hasQuery) => {
      results.hidden = !hasQuery;
      browse.hidden = hasQuery;
      if (!hasQuery) browse.scrollTop = scrolled;
      showHint();
    },
    onSettings: () => void chrome.tabs.create({ url: chrome.runtime.getURL('popup.html#settings') }),
  });

  function showHint() {
    hint.textContent = extT('searchHint', '↵ open · {key}↵ new tab · Esc clear', {
      key: /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+',
    });
  }

  async function open(bookmark, disposition) {
    if (await openBookmark(bookmark, disposition)) return;
    panel.showMessage(extT('searchCannotOpen', 'This address cannot be opened from here'));
  }

  function rowElement(bookmark, groupKey, serverUrl) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'side-row';
    row.dataset.key = `${groupKey} ${bookmark.url}`;
    row.title = bookmark.url;
    const name = document.createElement('span');
    name.className = 'side-name';
    name.textContent = bookmark.name || bookmark.url;
    row.append(bookmarkIconElement(bookmark, serverUrl), name);
    row.addEventListener('click', (event) => void open(bookmark, openDisposition(event)));
    row.addEventListener('auxclick', (event) => {
      if (event.button === 1) void open(bookmark, openDisposition(event));
    });
    // Without this the middle button starts scrolling instead.
    row.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });
    return row;
  }

  /** A foldable page or category whose content is built when first opened. */
  function foldElement({ key, className, title, count, openByDefault, content }) {
    const details = document.createElement('details');
    details.className = className;
    const summary = document.createElement('summary');
    summary.dataset.key = key;
    for (const [name, value] of [['title', title], ['count', count]]) {
      const part = document.createElement('span');
      part.className = `side-${name}`;
      part.textContent = value;
      summary.append(part);
    }
    details.append(summary);
    const isClosed = () => collapsed[key] ?? !openByDefault;
    let filled = false;
    const fill = () => {
      if (filled) return;
      filled = true;
      details.append(...content());
    };
    details.open = !isClosed();
    if (details.open) fill();
    details.addEventListener('toggle', () => {
      if (details.open) fill();
      // Also fires for one that is built open: that changes nothing.
      if (isClosed() === !details.open) return;
      collapsed[key] = !details.open;
      void chrome.storage.local.set({ sidebarCollapsed: collapsed });
    });
    return details;
  }

  /** Pages in the server's order, each with its own categories; Unsorted last. */
  function treeOf(index) {
    const pages = new Map();
    for (const page of index.pages || []) {
      if (page.id === SEARCH_UNSORTED_PAGE_ID) continue;
      pages.set(String(page.id), { id: page.id, name: page.name, categories: new Map(), loose: [] });
    }
    for (const key of index.categoryOrder || Object.keys(index.categories || {})) {
      const [pageId] = key.split('::', 1);
      pages.get(pageId)?.categories.set(key.slice(pageId.length + 2), { name: index.categories[key], rows: [] });
    }
    const unsorted = [];
    for (const bookmark of index.bookmarks || []) {
      const page = pages.get(String(bookmark.pageId));
      if (!page) unsorted.push(bookmark);
      else (page.categories.get(String(bookmark.category))?.rows || page.loose).push(bookmark);
    }
    return { pages: [...pages.values()], unsorted };
  }

  function pageElements(index) {
    const { pages, unsorted } = treeOf(index);
    const rows = (bookmarks, key) => bookmarks.map((bookmark) => rowElement(bookmark, key, index.serverUrl));
    const group = (key, title, bookmarks) => foldElement({
      key,
      className: 'side-group',
      title,
      count: bookmarks.length,
      openByDefault: false,
      content: () => rows(bookmarks, key),
    });

    const elements = pages.map((page) => foldElement({
      key: `p:${page.id}`,
      className: 'side-page',
      title: page.name,
      count: page.loose.length + [...page.categories.values()].reduce((sum, c) => sum + c.rows.length, 0),
      openByDefault: true,
      content: () => {
        const groups = [...page.categories]
          .filter(([, category]) => category.rows.length)
          .map(([id, category]) => group(`c:${page.id}::${id}`, category.name, category.rows));
        // No category, or one that is gone.
        if (page.loose.length) {
          groups.push(group(`c:${page.id}::`, extT('noCategory', 'No Category'), page.loose));
        }
        return groups;
      },
    }));
    if (unsorted.length) {
      elements.push(foldElement({
        key: 'p:unsorted',
        className: 'side-page',
        title: extT('placeUnsorted', 'Unsorted'),
        count: unsorted.length,
        openByDefault: false,
        content: () => rows(unsorted, 'p:unsorted'),
      }));
    }
    return elements;
  }

  function draw() {
    if (!collapsed) return;
    const index = panel.getIndex();
    // The copy is rewritten every hour even when nothing in it changed.
    const signature = index ? JSON.stringify([
      extLang, index.serverUrl, index.pages, index.categories, index.categoryOrder,
      (index.bookmarks || []).map((b) => [b.pageId, b.category, b.url, b.name, b.icon]),
    ]) : '';
    if (signature === drawn) return;
    drawn = signature;

    const focused = browse.contains(document.activeElement) ? document.activeElement.dataset.key : '';
    const place = scrolled;
    browse.replaceChildren(...(index ? pageElements(index) : []));
    browse.scrollTop = place;
    if (focused) {
      [...browse.querySelectorAll('[data-key]')]
        .find((element) => element.dataset.key === focused)
        ?.focus({ preventScroll: true });
    }
  }

  async function refresh() {
    await panel.refresh();
    window.dispatchEvent(new Event('nextdash:refreshed'));
  }

  browse.addEventListener('scroll', () => { if (!browse.hidden) scrolled = browse.scrollTop; });
  panel.onIndex(draw);
  void chrome.storage.local.get('sidebarCollapsed').then(({ sidebarCollapsed }) => {
    collapsed = sidebarCollapsed || {};
    draw();
  });
  void refresh();
  void initExtensionI18n().then(() => {
    showHint();
    panel.render();
    draw();
  });

  window.addEventListener('focus', () => void refresh());
  setInterval(() => {
    if (document.visibilityState === 'visible') void refresh();
  }, 60_000);
});
