The add-on needs a nextDash server. To run one:

    docker run --rm -p 8080:8080 ghcr.io/jordibrouwer/nextdash:latest

It starts with sample bookmarks and needs no account. In the add-on, open Settings, enter http://localhost:8080, save, and allow the access Firefox asks for. Then try: the popup (type "gitlab", then "gitlba"), the address bar ("nd proxmox"), the sidebar, and saving any page.

About http: nextDash is self-hosted, and many people run it on their home network without a certificate. The extension_pages policy is therefore Firefox's default without upgrade-insecure-requests; it loads no remote code. The server address is always the one the user typed, and https is used whenever they enter it.

About the linter: one warning is about Firefox for Android, where this add-on is not offered. The innerHTML warnings are all in bookmark-form/bookmark-form-preview.js. Values in those templates go through escHtml() in the same file.

Data types: browsingActivity is the address and title of the page being saved; authenticationInfo is the optional write token of the user's own server. Both go to that server only.

Permissions: activeTab and scripting show the short "Saved" message on the page a shortcut was used on; contextMenus for "Save to nextDash"; storage for settings and the search copy. Host access is optional and asked for the user's own server only.
