// nextDash Bookmark Saver Extension

// iconSource: the favicon's own address, stored as an icon only on save.
let extDraftState = { icon: '', iconSource: '', previewTitle: '', previewDesc: '', previewImage: '' };
// The page and address the "already saved elsewhere" message was shown for, so
// pressing save again means "yes, a second copy" of that one only. Cleared on a
// successful save and whenever the popup's draft is reset.
let extDuplicateAcknowledged = '';
// The page and category chosen by hand on the Save tab, and the server they are
// from: { server, pageId, category }.
let extPicked = null;
let extFormPreview = null;
let extServerUrl = '';
let extPageBookmarks = [];
let extAllowDuplicateUrls = false;

function getExtDraftBookmark() {
    return {
        name: document.getElementById('bookmark-name')?.value || '',
        url: document.getElementById('bookmark-url')?.value || '',
        shortcut: document.getElementById('bookmark-shortcut')?.value || '',
        note: document.getElementById('bookmark-note')?.value || '',
        icon: extDraftState.icon || extDraftState.iconSource || '',
        pinned: false,
        checkStatus: false,
        previewTitle: extDraftState.previewTitle || '',
        previewDesc: extDraftState.previewDesc || '',
        previewImage: extDraftState.previewImage || '',
    };
}

/** The server everything in the popup asks, the preview's icons included. */
function setExtServerUrl(url) {
    extServerUrl = url || '';
    if (!extFormPreview) return;
    extFormPreview.apiBase = extServerUrl;
    extFormPreview.iconBasePath = extIconBase();
}

function extIconBase() {
    return extServerUrl ? `${extServerUrl.replace(/\/+$/, '')}/data/icons/` : '/data/icons/';
}

// A save on its way: a second Enter or click would store it twice.
let extSaving = false;

function initExtensionPreview() {
    if (!window.BookmarkFormPreview) return;
    extFormPreview = new window.BookmarkFormPreview({
        prefix: 'ext',
        apiBase: extServerUrl,
        iconBasePath: extIconBase(),
        getSettings: () => ({}),
        t: (key, fb) => {
            const short = key.replace(/^config\./, '');
            const extKeyMap = {
                bookmarkDashboardPreviewLabel: 'previewDashboardLabel',
                bookmarkDashboardPreviewHint: 'previewDashboardHint',
                bookmarkDashboardPreviewAria: 'previewDashboardAria',
                bookmarkLinkPreviewLabel: 'previewLinkLabel',
                bookmarkLinkPreviewRefresh: 'previewRefresh',
                bookmarkLinkPreviewClear: 'previewClear',
                bookmarkLinkPreviewEmpty: 'previewEmpty',
                bookmarkLinkPreviewNoUrl: 'previewNoUrl',
                bookmarkLinkPreviewRefreshed: 'previewRefreshed',
                bookmarkLinkPreviewRefreshFailed: 'previewRefreshFailed',
                bookmarkLinkPreviewCleared: 'previewCleared',
                bookmarkPreviewUntitled: 'previewUntitled',
                bookmarkPreviewStatusCheck: 'previewStatusCheck',
            };
            const extKey = extKeyMap[short];
            return extKey ? extT(extKey, fb) : fb;
        },
        notify: (msg, type) => showMessage(msg, type === 'error' ? 'error' : type === 'success' ? 'success' : 'info'),
        onPreviewChange: (bookmark) => {
            extDraftState.previewTitle = bookmark.previewTitle || '';
            extDraftState.previewDesc = bookmark.previewDesc || '';
            extDraftState.previewImage = bookmark.previewImage || '';
        },
    });
    extFormPreview.getBookmark = () => getExtDraftBookmark();
    extFormPreview.bind();

    document.getElementById('ext-link-preview-refresh-btn')?.addEventListener('click', async () => {
        const bookmark = getExtDraftBookmark();
        const urlInput = document.getElementById('bookmark-url');
        if (urlInput) {
            bookmark.url = BookmarkUrlUtils.ensureHttpUrl(urlInput.value);
            urlInput.value = bookmark.url;
        }
        await extFormPreview.refreshLinkPreview(bookmark);
        extDraftState.forUrl = bookmark.url;
        extDraftState.previewTitle = bookmark.previewTitle || '';
        extDraftState.previewDesc = bookmark.previewDesc || '';
        extDraftState.previewImage = bookmark.previewImage || '';
        extFormPreview.updateAll(bookmark);
    });

    document.getElementById('ext-link-preview-clear-btn')?.addEventListener('click', () => {
        const bookmark = getExtDraftBookmark();
        extFormPreview.clearLinkPreview(bookmark);
        extDraftState.previewTitle = '';
        extDraftState.previewDesc = '';
        extDraftState.previewImage = '';
        extFormPreview.updateAll(bookmark);
    });
}

async function scheduleExtensionUrlMeta() {
    BookmarkPreviewService.scheduleDebounced('ext-url-meta', async () => {
        await autoFetchExtensionUrlMeta();
    }, 450);
}

async function autoFetchExtensionUrlMeta() {
    const urlInput = document.getElementById('bookmark-url');
    const nameInput = document.getElementById('bookmark-name');
    if (!urlInput || !extServerUrl) return;

    const normalized = BookmarkUrlUtils.ensureHttpUrl(urlInput.value);
    if (!normalized || !isBookmarkableUrl(normalized)) {
        extFormPreview?.updateAll(getExtDraftBookmark());
        return;
    }
    if (normalized !== urlInput.value.trim()) urlInput.value = normalized;
    updateUrlGuard(normalized);
    // Another address: what was fetched for the last one is not this one's.
    if (extDraftState.forUrl && extDraftState.forUrl !== normalized) {
        extDraftState = { icon: '', iconSource: '', previewTitle: '', previewDesc: '', previewImage: '' };
        extFormPreview?.updateAll(getExtDraftBookmark());
    }
    extDraftState.forUrl = normalized;

    try {
        // Not stored yet: an icon file uploaded here was left behind by every
        // popup that closed without saving.
        const extras = await fetchBookmarkExtras(extServerUrl, normalized, { uploadIcon: false });
        // The URL changed while this was asked: a late answer for the old one
        // would hand its favicon to the new bookmark.
        if (BookmarkUrlUtils.ensureHttpUrl(urlInput.value) !== normalized) return;
        extDraftState.iconSource = extras.iconSource || '';
        if (extras.previewTitle) extDraftState.previewTitle = extras.previewTitle;
        if (extras.previewDesc) extDraftState.previewDesc = extras.previewDesc;
        if (extras.previewImage) extDraftState.previewImage = extras.previewImage;
        if (!String(nameInput?.value || '').trim() && extras.previewTitle) {
            nameInput.value = extras.previewTitle;
        }
    } catch { /* optional */ }

    extFormPreview?.updateAll(getExtDraftBookmark());
}

// One shared #message element, so one shared timer: an earlier message's
// timeout used to hide whatever was on screen when it fired, wiping a "saved"
// confirmation that had only just replaced an error.
let messageHideTimer = null;

function showMessage(text, type = 'info') {
    const messageEl = document.getElementById('message');
    if (messageHideTimer) {
        clearTimeout(messageHideTimer);
        messageHideTimer = null;
    }
    messageEl.textContent = text;
    messageEl.className = `message ${type}`;
    messageEl.style.display = 'block';

    // Auto-hide after 5 seconds for success/error, keep for info
    if (type !== 'info') {
        messageHideTimer = setTimeout(() => {
            messageHideTimer = null;
            messageEl.style.display = 'none';
        }, 5000);
    }
}

function hideMessage() {
    if (messageHideTimer) {
        clearTimeout(messageHideTimer);
        messageHideTimer = null;
    }
    document.getElementById('message').style.display = 'none';
}

function updateUrlGuard(url) {
    const msg = document.getElementById('url-guard-msg');
    const form = document.getElementById('save-form');
    if (!msg || !form) return;
    const ok = isBookmarkableUrl(url);
    if (ok) {
        msg.classList.add('hidden');
        msg.textContent = '';
        form.classList.remove('save-form-disabled');
    } else {
        msg.classList.remove('hidden');
        msg.textContent = extT('urlGuardInvalid', msg.textContent);
        form.classList.add('save-form-disabled');
    }
}

function findDuplicateBookmarkOnPage(url) {
    const key = BookmarkUrlUtils.canonicalBookmarkURLKey(url);
    if (!key) return null;
    return extPageBookmarks.find(
        (bookmark) => BookmarkUrlUtils.canonicalBookmarkURLKey(bookmark.url) === key
    ) || null;
}

function hasUrlDuplicateOnPage(url) {
    return Boolean(findDuplicateBookmarkOnPage(url));
}

async function loadExtensionPreferences() {
    try {
        const sync = await chrome.storage.sync.get(['extensionAllowDuplicateUrls']);
        extAllowDuplicateUrls = Boolean(sync.extensionAllowDuplicateUrls);
    } catch {
        extAllowDuplicateUrls = false;
    }
    const allowCheckbox = document.getElementById('extension-allow-duplicate-urls');
    if (allowCheckbox) allowCheckbox.checked = extAllowDuplicateUrls;
}

function updateUrlDuplicateHint() {
    const urlInput = document.getElementById('bookmark-url');
    const panel = document.getElementById('bookmark-url-duplicate-panel');
    const textEl = document.getElementById('bookmark-url-duplicate-text');
    if (!urlInput || !panel || !textEl) return;

    const raw = String(urlInput.value || '').trim();
    if (!raw) {
        panel.hidden = true;
        urlInput.classList.remove('field-conflict');
        return;
    }

    const normalized = BookmarkUrlUtils.ensureHttpUrl(raw);
    const duplicateBookmark = isBookmarkableUrl(normalized)
        ? findDuplicateBookmarkOnPage(normalized)
        : null;
    const duplicate = Boolean(duplicateBookmark);

    // Whatever the setting says: the server never takes a link twice on one page.
    if (!duplicate) {
        panel.hidden = true;
        urlInput.classList.remove('field-conflict');
        return;
    }

    panel.hidden = false;
    urlInput.classList.add('field-conflict');
    if (duplicateBookmark.name) {
        textEl.textContent = extT(
            'urlConflictExisting',
            'This URL already exists on this page as "{name}".',
            { name: duplicateBookmark.name }
        );
    } else {
        textEl.textContent = extT('urlConflictHint', 'This URL already exists on this page.');
    }
}

async function refreshPageBookmarks() {
    const settings = await chrome.storage.sync.get(['serverUrl']);
    const serverUrl = settings.serverUrl;
    const pageId = document.getElementById('page-select')?.value;

    if (!serverUrl || !pageId) {
        extPageBookmarks = [];
        updateUrlDuplicateHint();
        return;
    }

    try {
        const response = await fetch(new URL(`/api/bookmarks?page=${pageId}`, serverUrl));
        const list = response.ok ? await response.json() : [];
        // Another page was picked meanwhile; its own answer is on the way.
        if (document.getElementById('page-select')?.value !== pageId) return;
        extPageBookmarks = list;
    } catch (error) {
        console.error('Error loading bookmarks for duplicate check:', error);
        if (document.getElementById('page-select')?.value !== pageId) return;
        extPageBookmarks = [];
    }

    updateUrlDuplicateHint();
}

document.addEventListener('DOMContentLoaded', async function() {
    await initExtensionI18n();
    await loadExtensionPreferences();

    // Tab switching
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabContents = document.querySelectorAll('.tab-content');

    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            const tabName = button.dataset.tab;

            // Update active tab button
            tabButtons.forEach(btn => btn.classList.remove('active'));
            button.classList.add('active');

            // Update active tab content
            tabContents.forEach(content => content.classList.remove('active'));
            document.getElementById(tabName + '-tab').classList.add('active');

            // Load data for the tab
            hideMessage();
            if (tabName === 'save') {
                loadSaveTab();
            } else if (tabName === 'settings') {
                loadSettingsTab();
            }
        });
    });

    // Allow access: the permission prompt needs this click, so the address is
    // read from what the panel already holds, with no await before asking.
    document.getElementById('access-allow-btn')?.addEventListener('click', async () => {
        const granted = await requestServerAccess(extAccessUrl);
        if (!granted) return;
        hideAccessPanel();
        hideMessage();
        if (document.getElementById('settings-tab').classList.contains('active')) {
            await refreshSettingsLists(extAccessUrl);
        } else {
            await loadSaveTab();
        }
    });

    void showLastQuickSave();

    // Load initial data
    loadSettings();
    // The address bar opens popup.html#settings while no server is set.
    if (location.hash === '#settings') {
        document.querySelector('.tab-button[data-tab="settings"]').click();
    } else {
        loadSaveTab();
    }

    // Save form
    document.getElementById('save-form').addEventListener('submit', saveBookmark);
    document.getElementById('save-inbox-btn')?.addEventListener('click', () => {
        void saveToInbox();
    });

    document.getElementById('bookmark-url').addEventListener('input', (e) => {
        updateUrlGuard(e.target.value);
        updateUrlDuplicateHint();
        scheduleExtensionUrlMeta();
    });

    document.getElementById('bookmark-url').addEventListener('blur', (e) => {
        const normalized = BookmarkUrlUtils.ensureHttpUrl(e.target.value);
        if (normalized && normalized !== e.target.value.trim()) {
            e.target.value = normalized;
            updateUrlGuard(normalized);
        }
        updateUrlDuplicateHint();
        void autoFetchExtensionUrlMeta();
    });

    document.getElementById('bookmark-name')?.addEventListener('input', () => {
        extFormPreview?.updateAll(getExtDraftBookmark());
    });

    document.getElementById('bookmark-shortcut')?.addEventListener('input', (event) => {
        const input = event.target;
        const normalized = typeof normalizeShortcutValue === 'function'
            ? normalizeShortcutValue(input.value)
            : String(input.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
        if (input.value !== normalized) input.value = normalized;
    });

    // Page select change to load categories
    document.getElementById('page-select').addEventListener('change', async (event) => {
        const pageId = event.target.value;
        rememberPick('');
        if (pageId) {
            await loadCategories(pageId);
            await refreshPageBookmarks();
        } else {
            extPageBookmarks = [];
            updateUrlDuplicateHint();
        }
    });

    document.getElementById('category-select').addEventListener('change', (event) => {
        rememberPick(event.target.value);
    });

    // Default page select change to load categories for settings
    document.getElementById('default-page').addEventListener('change', async (event) => {
        const pageId = event.target.value;
        if (pageId) {
            await loadCategoriesForSettings(pageId);
        }
    });

    // Settings form
    document.getElementById('settings-form').addEventListener('submit', saveSettings);
    
    // Reload pages button
    document.getElementById('reload-pages-btn').addEventListener('click', async () => {
        const serverUrl = document.getElementById('server-url').value;
        // Before any await: Firefox only prompts from the click itself.
        const accessRequest = requestServerAccess(serverUrl);
        await accessRequest;
        await refreshSettingsLists(serverUrl);
    });
    
    // Reset settings button
    document.getElementById('reset-settings-btn').addEventListener('click', resetSettings);
});

async function loadSettings() {
    const settings = await chrome.storage.sync.get([
        'serverUrl',
        'defaultPage',
        'defaultCategory',
        'extensionAllowDuplicateUrls',
        'writeToken',
    ]);
    document.getElementById('server-url').value = settings.serverUrl || '';
    const writeTokenInput = document.getElementById('write-token');
    if (writeTokenInput) writeTokenInput.value = settings.writeToken || '';
    extAllowDuplicateUrls = Boolean(settings.extensionAllowDuplicateUrls);
    const allowCheckbox = document.getElementById('extension-allow-duplicate-urls');
    if (allowCheckbox) allowCheckbox.checked = extAllowDuplicateUrls;
}

// Whether the form was filled from the active tab. A trip to Settings and back
// re-ran the fill and replaced a name the reader had typed; now only the
// first visit fills it, and later ones just reload the pages.
let saveTabFilled = false;

async function loadSaveTab() {
    try {
        const settings = await chrome.storage.sync.get(['serverUrl']);
        setExtServerUrl(settings.serverUrl);
        if (!extFormPreview) initExtensionPreview();

        if (saveTabFilled) {
            await loadPages();
            // The first setup: the form was filled before there was a server to ask.
            if (!extDraftState.iconSource && !extDraftState.icon && !extDraftState.previewTitle) {
                void autoFetchExtensionUrlMeta();
            }
            return;
        }
        // No tab can come back (a detached or devtools window): an empty form
        // still loads the pages instead of throwing before them.
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        document.getElementById('bookmark-name').value = [...(tab?.title || '')].slice(0, 500).join('');
        document.getElementById('bookmark-url').value = tab?.url || '';
        extDraftState = { icon: '', iconSource: '', previewTitle: '', previewDesc: '', previewImage: '' };
        extDuplicateAcknowledged = '';
        updateUrlGuard(tab?.url || '');
        saveTabFilled = true;
        await loadPages();
        void autoFetchExtensionUrlMeta();
    } catch (error) {
        console.error('Error loading save tab:', error);
    }
}

function rememberPick(category) {
    extPicked = {
        server: normalizeServerUrl(extServerUrl),
        pageId: document.getElementById('page-select').value,
        category,
    };
}

async function loadPages(providedServerUrl) {
    let serverUrl = providedServerUrl;
    if (!serverUrl) {
        const settings = await chrome.storage.sync.get(['serverUrl']);
        serverUrl = settings.serverUrl;
    }

    if (!serverUrl) {
        showMessage(extT('msgSetServerUrl', 'Please set the nextDash URL in settings first.'), 'info');
        return;
    }
    setExtServerUrl(serverUrl);
    if (!extFormPreview) initExtensionPreview();

    if (!(await hasServerAccess(serverUrl))) {
        showAccessPanel(serverUrl);
        return;
    }
    hideAccessPanel();

    try {
        const response = await fetch(new URL('/api/pages', serverUrl));
        if (!response.ok) throw new Error('Failed to fetch pages');

        const pages = normalizePagesData(await response.json());
        if (!pages.length) {
            showMessage(extT('msgNoPages', 'No pages returned from server.'), 'error');
            return;
        }

        const pageSelect = document.getElementById('page-select');
        const defaultPageSelect = document.getElementById('default-page');

        pageSelect.innerHTML = '';
        defaultPageSelect.innerHTML = '';

        pages.forEach((page) => {
            pageSelect.appendChild(new Option(page.name, page.id));
            defaultPageSelect.appendChild(new Option(page.name, page.id));
        });
        defaultPageSelect.dataset.server = normalizeServerUrl(serverUrl);

        const defaultSettings = await chrome.storage.sync.get(['defaultPage', 'defaultCategory']);
        const localCtx = await chrome.storage.local.get('lastSaveContext');
        const pageIds = new Set(pages.map((p) => String(p.id)));

        const syncDefaults = {
            defaultPage: defaultSettings.defaultPage,
            defaultCategory: defaultSettings.defaultCategory || ''
        };

        const defPage =
            defaultSettings.defaultPage != null && pageIds.has(String(defaultSettings.defaultPage))
                ? String(defaultSettings.defaultPage)
                : pageIds.has('1')
                    ? '1'
                    : String(pages[0].id);
        defaultPageSelect.value = defPage;

        let savePageId = defPage;
        let saveCategory = syncDefaults.defaultCategory || '';
        // Chosen by hand before a trip to Settings: that choice stays.
        if (extPicked?.server === normalizeServerUrl(serverUrl) && pageIds.has(extPicked.pageId)) {
            savePageId = extPicked.pageId;
            saveCategory = extPicked.category;
        } else {
            try {
                const r = await resolveSaveTarget(serverUrl, syncDefaults, localCtx.lastSaveContext || null);
                savePageId = r.pageId;
                saveCategory = r.category || '';
            } catch (e) {
                console.error('resolveSaveTarget:', e);
            }
        }

        pageSelect.value = savePageId;
        await loadCategories(savePageId);
        await refreshPageBookmarks();
        const catSelect = document.getElementById('category-select');
        if (saveCategory && [...catSelect.options].some((o) => o.value === saveCategory)) {
            catSelect.value = saveCategory;
        }

        hideMessage();
    } catch (error) {
        console.error('Error loading pages:', error);
        showMessage(extT('msgFailedPages', 'Failed to load pages. Check your server URL.'), 'error');
    }
}

// The address the Allow access button asks for.
let extAccessUrl = '';

function showAccessPanel(serverUrl) {
    extAccessUrl = serverUrl;
    const panel = document.getElementById('access-panel');
    document.getElementById('access-text').textContent = extT('msgServerAccessNeeded',
        'nextDash needs your permission to reach {origin}.', { origin: serverOrigin(serverUrl) });
    panel.hidden = false;
}

function hideAccessPanel() {
    document.getElementById('access-panel').hidden = true;
}

// A quick save whose message could not be put on the page (a browser page, the
// add-on store, a PDF) is told here, when the popup is opened soon after.
const LAST_QUICK_SAVE_MS = 60000;

async function showLastQuickSave() {
    try {
        const { lastQuickSave } = await chrome.storage.local.get('lastQuickSave');
        if (!lastQuickSave) return;
        await chrome.storage.local.remove('lastQuickSave');
        if (Date.now() - lastQuickSave.at > LAST_QUICK_SAVE_MS) return;
        const el = document.getElementById('quick-save-result');
        el.textContent = lastQuickSave.message;
        el.hidden = false;
    } catch (error) {
        console.error('Error reading the last quick save:', error);
    }
}

async function loadSettingsTab() {
    // Pages are loaded manually via the reload button, but we can load if already configured
    const settings = await chrome.storage.sync.get(['serverUrl']);
    if (settings.serverUrl) {
        await refreshSettingsLists(settings.serverUrl);
    }
}

/**
 * Fill both page lists and the default-category list from the server, with
 * the stored defaults selected. Used when the Settings tab opens, by the
 * reload button, and right after Save Settings, so a first setup shows its
 * pages and categories without reopening the popup.
 */
async function refreshSettingsLists(serverUrl) {
    await loadPages(serverUrl);
    const pageId = document.getElementById('default-page').value;
    if (!pageId) return;
    await loadCategoriesForSettings(pageId);
    const { defaultCategory } = await chrome.storage.sync.get(['defaultCategory']);
    const categorySelect = document.getElementById('default-category');
    if (defaultCategory && [...categorySelect.options].some((o) => o.value === defaultCategory)) {
        categorySelect.value = defaultCategory;
    }
}

async function loadCategoriesForSettings(pageId) {
    // The address in the field, not the stored one: on a first setup nothing
    // is stored until Save Settings, and the default page is chosen before it.
    const typed = document.getElementById('server-url')?.value.trim();
    const serverUrl = typed || (await chrome.storage.sync.get(['serverUrl'])).serverUrl;

    if (!serverUrl) {
        return;
    }

    try {
        const response = await fetch(new URL(`/api/categories?page=${pageId}`, serverUrl));
        if (!response.ok) throw new Error('Failed to fetch categories');

        const categories = await response.json();
        const pageNow = document.getElementById('default-page')?.value;
        if (pageNow && pageNow !== String(pageId)) return;
        const categorySelect = document.getElementById('default-category');

        // Clear existing options
        categorySelect.innerHTML = '';

        // Add default empty option
        const defaultOption = new Option(extT('noCategory', 'No Category'), '');
        categorySelect.appendChild(defaultOption);

        categories.forEach(category => {
            const option = new Option(category.name, category.id);
            categorySelect.appendChild(option);
        });
        categorySelect.dataset.server = normalizeServerUrl(serverUrl);
    } catch (error) {
        console.error('Error loading categories for settings:', error);
    }
}

async function loadCategories(pageId) {
    const settings = await chrome.storage.sync.get(['serverUrl']);
    const serverUrl = settings.serverUrl;

    if (!serverUrl) {
        return; // No server URL, can't load
    }
    const pageMoved = () => document.getElementById('page-select')?.value !== String(pageId);

    try {
        const response = await fetch(new URL(`/api/categories?page=${pageId}`, serverUrl));
        if (!response.ok) throw new Error('Failed to fetch categories');

        const categories = await response.json();
        // A slow answer for a page no longer picked.
        if (pageMoved()) return;
        const categorySelect = document.getElementById('category-select');

        // Clear existing options
        categorySelect.innerHTML = '';

        // Add default empty option
        const defaultOption = new Option(extT('noCategory', 'No Category'), '');
        categorySelect.appendChild(defaultOption);

        categories.forEach(category => {
            const option = new Option(category.name, category.id);
            categorySelect.appendChild(option);
        });
    } catch (error) {
        console.error('Error loading categories:', error);
        // The last page's categories are not this page's: only "none" is left.
        if (pageMoved()) return;
        document.getElementById('category-select')
            .replaceChildren(new Option(extT('noCategory', 'No Category'), ''));
    }
}

function collectSaveFormData() {
    const serverUrl = extServerUrl
        || document.getElementById('server-url')?.value?.trim()
        || '';
    const name = document.getElementById('bookmark-name')?.value || '';
    const rawUrl = document.getElementById('bookmark-url')?.value || '';
    const url = BookmarkUrlUtils.ensureHttpUrl(rawUrl);
    const pageId = document.getElementById('page-select')?.value || '';
    const category = document.getElementById('category-select')?.value || '';
    const note = document.getElementById('bookmark-note')?.value || '';
    const tagsRaw = document.getElementById('bookmark-tags')?.value || '';
    const tags = tagsRaw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    const shortcut = document.getElementById('bookmark-shortcut')?.value || '';
    return { serverUrl, name, url, pageId, category, note, tags, shortcut };
}

async function saveBookmark(event) {
    if (event) event.preventDefault();
    await saveOnce(submitBookmark);
}

async function saveOnce(save) {
    if (extSaving) return;
    extSaving = true;
    try {
        await save();
    } finally {
        extSaving = false;
    }
}

async function submitBookmark() {

    const data = collectSaveFormData();
    if (!data.serverUrl) {
        showMessage(extT('msgSetServerUrl', 'Please set the nextDash URL in settings first.'), 'error');
        return;
    }

    if (!isBookmarkableUrl(data.url)) {
        showMessage(extT('msgUrlNotSavable', 'This URL cannot be saved. Use a normal http(s) page.'), 'error');
        return;
    }

    await refreshPageBookmarks();
    if (hasUrlDuplicateOnPage(data.url)) {
        updateUrlDuplicateHint();
        showMessage(extT('msgDuplicateBookmarkUrl', 'This URL already exists on this page.'), 'error');
        return;
    }

    await performSave(
        data.serverUrl,
        data.pageId,
        data.name,
        data.url,
        data.category,
        data.note,
        data.tags,
        data.shortcut
    );
}

async function saveToInbox() {
    await saveOnce(submitToInbox);
}

async function submitToInbox() {
    const data = collectSaveFormData();
    if (!data.serverUrl) {
        showMessage(extT('msgSetServerUrl', 'Please set the nextDash URL in settings first.'), 'error');
        return;
    }
    if (!isBookmarkableUrl(data.url)) {
        showMessage(extT('msgUrlNotSavable', 'This URL cannot be saved. Use a normal http(s) page.'), 'error');
        return;
    }
    try {
        const response = await postInboxLink(data.serverUrl, data.url, {
            title: data.name,
            note: data.note,
            // Typed in the same form; saved with a bookmark, dropped here.
            tags: data.tags,
            source: 'extension',
        });
        if (response.status === 409) {
            showMessage(extT('msgInboxDuplicate', 'This URL is already in Inbox.'), 'info');
            return;
        }
        if (response.status === 400) {
            // Refused with a reason, a note that is too long: said as it is.
            const reason = String((await response.json().catch(() => null))?.error || '');
            if (reason) {
                showMessage(reason, 'error');
                return;
            }
        }
        if (!response.ok) throw new Error('inbox save failed');
        const base = normalizeServerUrl(data.serverUrl);
        const panel = document.getElementById('save-success-panel');
        const text = document.getElementById('save-success-text');
        const link = document.getElementById('open-nextdash-link');
        const form = document.getElementById('save-form');
        hideMessage();
        if (form) form.classList.add('hidden');
        if (text) {
            text.textContent = extT('saveInboxSuccess', 'Link saved to Inbox.');
        }
        if (panel) panel.classList.remove('hidden');
        if (link) {
            link.textContent = extT('openInboxInNextdash', 'Open Inbox in nextDash');
            link.href = `${base}/#inbox`;
        }
    } catch (error) {
        console.error('Error saving to inbox:', error);
        showMessage(extT('msgFailedInboxSave', 'Failed to save to Inbox. Check console for details.'), 'error');
    }
}

async function saveSettings(event) {
    event.preventDefault();

    const serverUrl = document.getElementById('server-url').value;
    // Before any await: Firefox only prompts from the click itself.
    const accessRequest = requestServerAccess(serverUrl);

    const allowDuplicateUrls = Boolean(
        document.getElementById('extension-allow-duplicate-urls')?.checked
    );
    extAllowDuplicateUrls = allowDuplicateUrls;
    const writeToken = String(document.getElementById('write-token')?.value || '').trim();

    // Only a list that loaded from this address says something: an empty one (the
    // server was away) wiped the stored default. Another server's default page
    // means nothing here.
    const server = normalizeServerUrl(serverUrl);
    const defaults = {};
    const missing = [];
    for (const [key, id] of [['defaultPage', 'default-page'], ['defaultCategory', 'default-category']]) {
        const select = document.getElementById(id);
        if (select.options.length && select.dataset.server === server) defaults[key] = select.value;
        else missing.push(key);
    }
    const { serverUrl: storedUrl } = await chrome.storage.sync.get(['serverUrl']);
    if (missing.length && normalizeServerUrl(storedUrl) !== server) await chrome.storage.sync.remove(missing);

    await chrome.storage.sync.set({
        serverUrl: serverUrl,
        ...defaults,
        extensionAllowDuplicateUrls: allowDuplicateUrls,
        writeToken: writeToken,
    });

    try {
        const res = await fetch(new URL('/api/settings', serverUrl));
        if (res.ok) {
            const settings = await res.json();
            if (settings.language) {
                await chrome.storage.sync.set({ extensionLocale: settings.language });
                await initExtensionI18n();
            }
        }
    } catch (e) {
        // keep current locale
    }

    updateUrlDuplicateHint();
    if (!(await accessRequest)) {
        showAccessPanel(serverUrl);
        showMessage(extT('msgServerAccessDenied', 'Settings saved, but the browser did not allow access to {origin}. Click Save Settings again and allow it.', { origin: serverOrigin(serverUrl) }), 'error');
        return;
    }
    // The server may be new, or reachable for the first time: show its pages
    // and categories now rather than on the next open.
    await refreshSettingsLists(serverUrl);
    showMessage(extT('msgSettingsSaved', 'Settings saved!'), 'success');
}

function serverOrigin(serverUrl) {
    try {
        return new URL(normalizeServerUrl(serverUrl)).origin;
    } catch {
        return serverUrl;
    }
}

async function showSaveSuccess(serverUrl, pageId, bookmarkName) {
    const panel = document.getElementById('save-success-panel');
    const text = document.getElementById('save-success-text');
    const link = document.getElementById('open-nextdash-link');
    const form = document.getElementById('save-form');
    hideMessage();
    if (form) form.classList.add('hidden');
    if (text) {
        text.textContent = bookmarkName
            ? extT('saveSuccessNamed', '"{name}" saved to nextDash.', { name: bookmarkName })
            : extT('saveSuccess', 'Bookmark saved to nextDash.');
    }
    if (panel) panel.classList.remove('hidden');
    if (link) {
        link.textContent = extT('openInNextdash', 'Open in nextDash');
        buildDashboardDeepLink(serverUrl, pageId).then((href) => {
            link.href = href;
        });
    }
}

async function performSave(serverUrl, pageId, name, url, category, note, tags, shortcut = '') {
    try {
        // Enter right after typing another address: the draft still holds what
        // was fetched for the last one.
        const draft = extDraftState.forUrl && extDraftState.forUrl !== url ? {} : extDraftState;
        // The favicon is stored now, for the bookmark that refers to it.
        if (!draft.icon && draft.iconSource && typeof BookmarkPreviewService !== 'undefined') {
            draft.icon = await BookmarkPreviewService.uploadIconFromUrl(draft.iconSource, serverUrl);
        }
        const extras = {
            icon: draft.icon || undefined,
            previewTitle: draft.previewTitle || undefined,
            previewDesc: draft.previewDesc || undefined,
            previewImage: draft.previewImage || undefined,
            shortcut,
            // Another page only: the server refuses the same page whatever is sent.
            allowDuplicate: extAllowDuplicateUrls,
        };
        // No shortcut typed: the server suggests a free one for the name.
        if (!normalizeShortcutValue(shortcut)) {
            const check = await quickCheckBookmark(serverUrl, name, url);
            extras.shortcut = check?.shortcut || '';
        }
        let response = await postAddBookmark(serverUrl, pageId, name, url, category, note, tags, extras);
        if (response.status === 409) {
            let body = {};
            try {
                body = await response.json();
            } catch (_error) {
                // ignore parse errors
            }
            if (body.error === 'duplicate_shortcut') {
                showMessage(
                    extT('msgShortcutConflict', 'Shortcut "{shortcut}" is already in use.', {
                        shortcut: String(body.shortcut || shortcut || ''),
                    }),
                    'error'
                );
                return;
            }
            if (body.error === 'duplicate_url') {
                const where = [body.conflict?.pageName, body.conflict?.categoryName]
                    .map((part) => String(part || '').trim())
                    .filter(Boolean)
                    .join(' · ');
                // The popup has no room for a dialog, so the question is asked
                // as a message and answered by pressing save a second time —
                // which is the confirmation the dashboard shows a modal for.
                const asked = `${pageId} ${url}`;
                if (!body.samePage && extDuplicateAcknowledged !== asked) {
                    extDuplicateAcknowledged = asked;
                    showMessage(
                        where
                            ? extT('msgDuplicateElsewhereWhere', 'Already saved on {where}. Save again to add a second copy.', { where })
                            : extT('msgDuplicateElsewhere', 'Already saved somewhere else. Save again to add a second copy.'),
                        'info'
                    );
                    return;
                }
                if (body.samePage) {
                    showMessage(
                        extT('msgDuplicateSamePage', 'This page already has this link.'),
                        'error'
                    );
                    return;
                }
                response = await postAddBookmark(serverUrl, pageId, name, url, category, note, tags,
                    { ...extras, allowDuplicate: true });
            }
        }
        if (response.status === 400) {
            // Refused with a reason, a name that is too long: said as it is.
            const reason = (await response.text().catch(() => '')).trim();
            if (reason && reason.length < 300 && !reason.startsWith('<') && !reason.startsWith('{')) {
                showMessage(reason, 'error');
                return;
            }
        }
        if (!response.ok) throw new Error('Failed to save bookmark');
        extDuplicateAcknowledged = '';

        await persistLastSaveContext(serverUrl, pageId, category);
        // Not awaited: search catching up must not hold the save's own message.
        void requestIndexRefresh({ again: true });
        const toastMessage = name
            ? extT('notifySavedNamed', '"{name}" saved to nextDash', { name: String(name).slice(0, 80) })
            : extT('notifySaved', 'Bookmark saved to nextDash');
        await notifyDashboardBookmarkSaved(serverUrl, pageId, name, toastMessage);
        showSaveSuccess(serverUrl, pageId, name);
    } catch (error) {
        console.error('Error saving bookmark:', error);
        showMessage(extT('msgFailedSave', 'Failed to save bookmark. Check console for details.'), 'error');
    }
}

async function resetSettings() {
    await chrome.storage.sync.clear();
    await chrome.storage.local.remove('lastSaveContext');
    
    // Reset form fields
    document.getElementById('server-url').value = '';
    const writeTokenInput = document.getElementById('write-token');
    if (writeTokenInput) writeTokenInput.value = '';
    document.getElementById('default-page').innerHTML = '';
    document.getElementById('default-category').innerHTML = '';
    
    // Clear pages in save tab as well
    document.getElementById('page-select').innerHTML = '';
    document.getElementById('category-select').innerHTML = '';

    extPicked = null;
    extAllowDuplicateUrls = false;
    hideAccessPanel();
    const allowCheckbox = document.getElementById('extension-allow-duplicate-urls');
    if (allowCheckbox) allowCheckbox.checked = false;
    updateUrlDuplicateHint();

    showMessage(extT('msgSettingsReset', 'Settings reset!'), 'info');
}