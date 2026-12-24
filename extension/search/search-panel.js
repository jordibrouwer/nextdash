// The search field and its result list, shared by the popup and the sidebar.
// It reads the local copy itself, so a result never waits for the network.

/** How long ago, in the extension's own language: "2 hours ago". */
function searchAgeText(then, now = Date.now()) {
  const minutes = Math.round((then - now) / 60000);
  const [value, unit] = minutes > -60 ? [minutes, 'minute']
    : minutes > -1440 ? [Math.round(minutes / 60), 'hour']
      : [Math.round(minutes / 1440), 'day'];
  return new Intl.RelativeTimeFormat(extLang, { numeric: 'auto' }).format(value, unit);
}

/** The bookmark's icon, or the first letter of its name. */
function bookmarkIconElement(bookmark, serverUrl) {
  const letter = () => {
    const tile = document.createElement('span');
    tile.className = 'ext-result-letter';
    tile.textContent = (Array.from(String(bookmark.name || '').trim())[0] || '?').toUpperCase();
    return tile;
  };
  const box = document.createElement('span');
  box.className = 'ext-result-icon';
  box.setAttribute('aria-hidden', 'true');
  if (!bookmark.icon) {
    box.append(letter());
    return box;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.addEventListener('error', () => box.replaceChildren(letter()));
  img.src = /^https?:\/\//i.test(bookmark.icon) ? bookmark.icon : `${serverUrl}/data/icons/${bookmark.icon}`;
  box.append(img);
  return box;
}

/** Cmd or Ctrl opens a new tab, the middle button one in the background. */
function openDisposition(event) {
  if (event.button === 1) return 'newBackgroundTab';
  return event.metaKey || event.ctrlKey ? 'newForegroundTab' : 'currentTab';
}

/**
 * @param {object} options
 * @param {HTMLInputElement} options.input
 * @param {HTMLElement} options.list
 * @param {HTMLElement} options.status
 * @param {(hasQuery: boolean) => void} [options.onQueryChange]
 * @param {(disposition: string) => void} [options.onOpened]
 * @param {() => void} [options.onSettings]
 */
function createSearchPanel({ input, list, status, onQueryChange, onOpened, onSettings }) {
  let index = null;
  let engine = null;
  let checkedAt = 0;
  // Empty while the first check runs.
  let state = '';
  let serverUrl = '';
  let rows = [];
  let active = 0;
  // Enter pressed before there was anything to search: how to open it later.
  let pendingOpen = '';
  // What the list shows now, so that an unchanged answer redraws nothing.
  let drawn = '';
  let drawnActive = 0;
  const indexListeners = [];

  const hasQuery = () => input.value.trim() !== '';
  const rowKey = (row) => (row ? `${row.bookmark.pageId} ${row.bookmark.url}` : '');

  async function open(bookmark, disposition) {
    if (await openBookmark(bookmark, disposition)) {
      onOpened?.(disposition);
      return;
    }
    setStatus(extT('searchCannotOpen', 'This address cannot be opened from here'));
  }

  function setStatus(text, action) {
    const shown = status.querySelector('span');
    const label = status.querySelector('button')?.textContent || '';
    // Only the words change: the button keeps the keyboard focus.
    if (text && shown && label === (action?.label || '')) {
      if (shown.textContent !== text) shown.textContent = text;
      return;
    }
    status.replaceChildren();
    if (!text) return;
    const message = document.createElement('span');
    message.textContent = text;
    status.append(message);
    if (!action) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-secondary-small';
    button.textContent = action.label;
    button.addEventListener('click', action.run);
    status.append(button);
  }

  function renderStatus() {
    const retry = { label: extT('searchRetry', 'Retry'), run: () => void refresh() };
    if (state === 'no_server') {
      return setStatus(extT('searchNoServer', 'Enter your nextDash URL first'), {
        label: extT('tabSettings', 'Settings'),
        run: () => { clear(); onSettings?.(); },
      });
    }
    if (state === 'no_access') {
      return setStatus(extT('searchNoAccess', 'nextDash needs your permission first'), {
        label: extT('btnAllowAccess', 'Allow access'),
        // No await before the request: Firefox only prompts from the click.
        run: () => void requestServerAccess(serverUrl).then((granted) => granted && refresh()),
      });
    }
    if (!index) {
      if (state === 'offline') return setStatus(extT('quickUnreachable', 'Server not reachable'), retry);
      if (state === 'error') return setStatus(extT('searchBadAnswer', 'nextDash gave an unexpected answer'), retry);
      return setStatus(extT('searchLoading', 'Loading bookmarks…'));
    }
    if (state === 'offline' || state === 'error') {
      const time = searchAgeText(checkedAt || index.fetchedAt);
      return setStatus(state === 'offline'
        ? extT('searchOffline', 'Offline, last updated {time}', { time })
        : extT('searchStale', 'Could not update, last updated {time}', { time }), retry);
    }
    if (hasQuery() && !rows.length) return setStatus(extT('searchNoResults', 'No bookmarks found'));
    return setStatus('');
  }

  function setActive(next) {
    active = next;
    drawnActive = next;
    const items = list.querySelectorAll('[role="option"]');
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === active)));
    const current = items[active];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function rowElement(row, i) {
    const item = document.createElement('div');
    item.id = `${list.id}-${i}`;
    item.className = 'ext-result';
    item.setAttribute('role', 'option');
    const text = document.createElement('span');
    text.className = 'ext-result-text';
    for (const [name, value] of [['name', row.bookmark.name || row.bookmark.url], ['reason', row.reason]]) {
      if (!value) continue;
      const part = document.createElement('span');
      part.className = `ext-result-${name}`;
      part.textContent = value;
      text.append(part);
    }
    const place = document.createElement('span');
    place.className = 'ext-result-place';
    place.textContent = row.place;
    item.append(bookmarkIconElement(row.bookmark, index.serverUrl), text, place);
    // The field keeps the focus, so the arrow keys go on working.
    item.addEventListener('mousedown', (event) => event.preventDefault());
    item.addEventListener('click', (event) => void open(row.bookmark, openDisposition(event)));
    item.addEventListener('auxclick', (event) => {
      if (event.button === 1) void open(row.bookmark, openDisposition(event));
    });
    return item;
  }

  function render() {
    const chosen = active > 0 ? rowKey(rows[active]) : '';
    rows = hasQuery() && engine ? engine.search(input.value) : [];
    // A background update that changes nothing leaves the rows and the scroll.
    const signature = JSON.stringify([extLang, index?.serverUrl, rows.map(({ bookmark, place, reason, typo }) => (
      [bookmark.pageId, bookmark.url, bookmark.name, bookmark.icon, place, reason, typo]))]);
    if (signature === drawn) {
      if (active !== drawnActive) setActive(active);
      renderStatus();
      return;
    }
    drawn = signature;
    const items = [];
    rows.forEach((row, i) => {
      if (row.typo && !rows[i - 1]?.typo) {
        const heading = document.createElement('div');
        heading.className = 'ext-result-heading';
        heading.setAttribute('role', 'presentation');
        heading.textContent = extT('searchDidYouMean', 'Did you mean');
        items.push(heading);
      }
      items.push(rowElement(row, i));
    });
    list.replaceChildren(...items);
    input.setAttribute('aria-expanded', String(rows.length > 0));
    // An update from the server keeps the row that was chosen by hand.
    setActive(chosen ? Math.max(0, rows.findIndex((row) => rowKey(row) === chosen)) : 0);
    renderStatus();
  }

  async function load() {
    const [found, local, sync] = await Promise.all([
      readSearchIndex(),
      chrome.storage.local.get('searchIndexCheckedAt'),
      chrome.storage.sync.get('serverUrl'),
    ]);
    checkedAt = local.searchIndexCheckedAt || 0;
    serverUrl = sync.serverUrl || '';
    const changed = found?.serverUrl !== index?.serverUrl || found?.fetchedAt !== index?.fetchedAt;
    if (changed) {
      index = found;
      engine = index ? new ExtensionSearchEngine(index) : null;
      indexListeners.forEach((listener) => listener(index));
    }
    render();
    if (index && pendingOpen) {
      const disposition = pendingOpen;
      pendingOpen = '';
      if (rows[0]) await open(rows[0].bookmark, disposition);
    }
  }

  async function refresh() {
    await load();
    let answer;
    try {
      answer = await requestIndexRefresh();
    } catch {
      // The background script stopped halfway.
    }
    state = answer?.state || 'error';
    await load();
    pendingOpen = '';
  }

  function clear() {
    input.value = '';
    onInput();
  }

  function onInput() {
    pendingOpen = '';
    active = 0;
    onQueryChange?.(hasQuery());
    render();
  }

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'listbox');

  input.addEventListener('input', onInput);
  input.addEventListener('keydown', (event) => {
    // Enter and the arrows belong to the input method while it composes.
    if (event.isComposing) return;
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      clear();
    } else if (event.key === 'Enter' && hasQuery()) {
      event.preventDefault();
      if (rows[active]) void open(rows[active].bookmark, openDisposition(event));
      else if (!index) pendingOpen = openDisposition(event);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && rows.length) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + rows.length) % rows.length);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.searchIndex) void load();
    if (area === 'sync' && changes.serverUrl) void refresh();
  });

  return {
    refresh,
    clear,
    render,
    showMessage: setStatus,
    getIndex: () => index,
    onIndex: (listener) => { indexListeners.push(listener); },
  };
}
