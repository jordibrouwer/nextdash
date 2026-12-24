// Where else you can search: a card until it is closed, then a strip at the
// bottom. Neither before there is a server, when there is nothing to search.
document.addEventListener('DOMContentLoaded', () => {
  const card = document.getElementById('search-tips');
  const strip = document.getElementById('search-strip');
  // Firefox on a computer only.
  const hasSidebar = Boolean(chrome.sidebarAction?.open);

  for (const element of document.querySelectorAll('.search-sidebar-only')) element.hidden = !hasSidebar;
  for (const button of document.querySelectorAll('.search-open-sidebar')) {
    button.addEventListener('click', () => {
      // First thing in the click: Firefox refuses it after an await.
      chrome.sidebarAction.open()
        .then(() => window.close())
        .catch((error) => console.warn('nextDash sidebar:', error));
    });
  }

  function show(which) {
    card.hidden = which !== 'card';
    strip.hidden = which !== 'strip';
    document.body.dataset.searchTips = which;
  }

  async function update() {
    // Firefox for Android has no address bar search, and so nothing to tell.
    const server = chrome.omnibox ? await searchServerUrl() : '';
    if (!server) {
      show('none');
      return;
    }
    const { searchTipsClosed } = await chrome.storage.local.get('searchTipsClosed');
    show(searchTipsClosed ? 'strip' : 'card');
  }

  document.getElementById('search-tips-close').addEventListener('click', () => {
    show('strip');
    document.getElementById('ext-search-input').focus();
    void chrome.storage.local.set({ searchTipsClosed: true });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.serverUrl) void update();
  });
  void update();
});
