// The search field at the top of the popup. In its own handler, ahead of
// popup.js: that one waits for the translations, which can ask the server first.
document.addEventListener('DOMContentLoaded', () => {
  const main = document.getElementById('popup-main');
  const results = document.getElementById('ext-search-results');
  const hint = document.getElementById('ext-search-hint');
  const input = document.getElementById('ext-search-input');
  // autofocus alone waits for the first paint, and loses keys typed before it.
  input.focus();
  const showHint = () => {
    hint.textContent = extT('searchHint', '↵ open · {key}↵ new tab · Esc clear', {
      key: /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+',
    });
  };
  const panel = createSearchPanel({
    input,
    list: document.getElementById('ext-search-list'),
    status: document.getElementById('ext-search-status'),
    // The form is only out of sight, so what was typed in it stays.
    onQueryChange: (hasQuery) => {
      results.hidden = !hasQuery;
      main.hidden = hasQuery;
      showHint();
    },
    onOpened: (disposition) => {
      if (disposition !== 'newBackgroundTab') window.close();
    },
    onSettings: () => document.querySelector('.tab-button[data-tab="settings"]').click(),
  });
  window.addEventListener('nextdash:language', () => {
    showHint();
    panel.render();
  });
  void panel.refresh();
});
