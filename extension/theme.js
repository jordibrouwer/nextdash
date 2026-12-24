// Light or dark. In the head and before the styles, so no page flashes in the
// wrong one: localStorage can be read at once. It is only a copy, because
// Firefox empties it along with the browsing history; the choice itself is in
// storage.sync. Nothing chosen means the browser's own preference.
(() => {
  const KEY = 'colorScheme';
  const known = (value) => (value === 'light' || value === 'dark' ? value : '');

  function apply(value) {
    document.querySelector('meta[name="color-scheme"]').content = value || 'light dark';
    const select = document.getElementById('color-scheme');
    if (select) select.value = value;
  }

  function change(value) {
    if (value) localStorage.setItem(KEY, value);
    else localStorage.removeItem(KEY);
    apply(value);
  }

  apply(known(localStorage.getItem(KEY)));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[KEY]) change(known(changes[KEY].newValue));
  });

  document.addEventListener('DOMContentLoaded', async () => {
    document.getElementById('color-scheme')?.addEventListener('change', (event) => {
      change(event.target.value);
      void chrome.storage.sync.set({ [KEY]: event.target.value });
    });
    change(known((await chrome.storage.sync.get(KEY))[KEY]));
  });
})();
