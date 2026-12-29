# nextDash Bookmark Saver Extension

A browser extension that allows you to save bookmarks directly to your nextDash pages. It runs in Chromium-based browsers (Chrome, Edge, Brave, Vivaldi), in Firefox 140 or later and in Safari 18.4 or later on a Mac.

## Features

- **Save Tab**: Automatically detects the current page title and URL, allows editing the name, and saves to a selected nextDash page.
- **Save to Inbox**: Sends the tab to the nextDash Inbox, for links you have not filed yet.
- **Context menu**: Right-click a page or a link to save it to a page or to the Inbox.
- **Shortcuts**: `Ctrl+Shift+Y` (`Cmd+Shift+Y` on a Mac, `Alt+Shift+Y` on Linux) quick-saves the tab with your defaults or the last used page and category; `Ctrl+Shift+U` (`Cmd+Shift+U`, `Alt+Shift+U`) saves it to the Inbox.
- **Quick save answers**: a short message on the page, such as *Saved to Work → Tools*, *Already there*, *Server not reachable* or *Not allowed*, and the toolbar badge: **+** saved, **D** duplicate, **?** not set up or not allowed yet, **!** failed. On pages that take no script (browser pages, add-on stores) the message is in the popup when you open it within a minute.
- **Access**: no site is asked for at install. The browser asks for your nextDash server's host when you save the settings (all ports on that host).
- **Settings**: Configure the nextDash server URL and set a default page for saving bookmarks.
- **TUI Style**: Matches the terminal-inspired design of nextDash.

## Installation

### Chrome, Edge and other Chromium browsers

Open [nextDash Bookmark Saver](https://chromewebstore.google.com/detail/nextdash-bookmark-saver/jpgmhccpiikhmbfljlflbnpjmdjcimip) in the Chrome Web Store and click **Add to Chrome**. The same page works for Edge, Brave, Vivaldi and other Chromium browsers; Edge may ask you to allow extensions from other stores first. The browser updates it by itself. If you loaded the extension by hand before, remove that one on `chrome://extensions/` and enter your server address again in the new one: the browser sees them as two extensions.

To try a build of your own, see [Trying the Chromium build](#trying-the-chromium-build).

### Firefox

Open [nextDash Bookmark Saver](https://addons.mozilla.org/firefox/addon/nextdash-bookmark-saver/) on addons.mozilla.org and click **Add to Firefox**. It needs Firefox 140 or later on a computer; there is no version for Android. Firefox keeps it after a restart and updates it by itself. If you loaded the extension by hand before, remove that one first.

To try a build of your own, see [Trying the Firefox build](#trying-the-firefox-build). Firefox only keeps add-ons that Mozilla has signed, so that one is gone after Firefox restarts.

### Safari

Safari installs extensions from an app, so build the Mac app first: see [Building the Safari app](#building-the-safari-app).

1. Move `nextDash.app` to your Applications folder and open it once.
2. In Safari, open **Settings → Extensions** and turn on *nextDash Bookmark Saver*.
3. Click the nextDash button in the toolbar and fill in the settings.

Search is in the toolbar button. Safari has no address bar keyword and no sidebar for extensions, so `nd` and the sidebar are not there.

### Access and shortcuts

When you click **Save Settings** for the first time, the browser asks to let the extension reach your nextDash server. Allow it: without that access the popup cannot list your pages, and the shortcuts and context menu show **?** on the toolbar button. If you said no, click **Allow access** in the popup. You can also turn the access on in the extensions menu (puzzle icon) or under `about:addons` → nextDash Bookmark Saver → Permissions (Safari: **Settings → Extensions**).

To change a shortcut, open `about:addons`, click the gear icon and choose **Manage Extension Shortcuts** (Chromium: `chrome://extensions/shortcuts`). Linux uses `Alt+Shift+Y` and `Alt+Shift+U`, because Firefox has Downloads on `Ctrl+Shift+Y` and `Ctrl+Shift+U` types a Unicode character in GTK and IBus. A browser that already had the extension keeps its old keys; change them there.

## Usage

1. Click the extension icon in your browser toolbar
2. In the **Settings** tab:
   - Enter your nextDash server URL (e.g., `http://192.168.1.10:8080`)
   - If your server uses `NEXTDASH_WRITE_TOKEN`, paste the same value in **Write token (optional)**
   - Select your default page for saving bookmarks
   - Click "Save Settings"
3. In the **Save** tab:
   - The current page title and URL will be pre-filled
   - Edit the name if desired
   - Optional **shortcut** — leave empty for an auto-suggested key from the name, or type your own single-character shortcut
   - Select the page to save to (or use default)
   - Optional tags and note
   - Click "Save Bookmark", or "Save to Inbox"

## API Integration

The extension communicates with nextDash via the following API endpoints:

- `GET /api/pages` - Retrieves available pages
- `GET /api/bookmarks/quick-check?url=&name=` - Is the address filed already, and which shortcut is free
- `POST /api/bookmarks/add` - Adds a new bookmark to a page
- `POST /api/inbox` - Adds a link to the Inbox

## Development

To modify the extension:

- Edit `popup.html` for structure
- Edit `popup.css` for styling (uses CSS variables for theming)
- Edit `popup.js` for functionality
- Code shared by the popup and the background script lives in `save-common.js`

The code uses the `chrome.*` API, which Firefox and Safari support as well, so all browsers run the same files. `manifest.json` is the Chromium manifest; the Firefox and Safari ones are made from it by the build below.

### Shared bookmark-form modules

`extension/bookmark-form/` is a copy of `static/js/bookmark-form/`. Edit the **static** files as the source of truth, then sync into the extension:

```sh
./scripts/sync-extension-bookmark-form.sh
```

Make sure to reload the extension in `chrome://extensions/` after changes.

### Building for Chromium, Firefox and Safari

The build script is on the `dev` branch (`scripts/` is not part of `main`).

```sh
npm run build:extension
```

This writes an unpacked folder and a zip for each browser to `dist/extension/` (not checked in):

- `dist/extension/chromium/` and `nextdash-chromium-<version>.zip`
- `dist/extension/firefox/` and `nextdash-firefox-<version>.zip`
- `dist/extension/safari/` and `nextdash-safari-<version>.zip`

For one browser only: `node scripts/build-extension.mjs firefox` (or `chromium`, `safari`).

The Firefox manifest differs from the Chromium one in two ways:

- `background.scripts` instead of `service_worker`. The list is read from the `importScripts(...)` call in `background.js`, so add a new helper there and both builds pick it up.
- `browser_specific_settings.gecko` with the add-on id `bookmark-saver@nextdash.cc`, `strict_min_version` 140 and `data_collection_permissions`. Firefox ties storage and updates to the id, so it must not change after the first signing.

The Safari manifest also lists `background.scripts`, leaves out `omnibox`, takes its icons from `icons/safari*.png` (Safari draws them in one colour, from its transparency alone) and sets `browser_specific_settings.safari.strict_min_version`.

Check the Firefox build against Mozilla's rules (the same checks addons.mozilla.org runs on upload):

```sh
npm run lint:extension-firefox
```

This fetches `web-ext` through `npx` on first use; it is not a project dependency.

`npm run test:extension-build` checks the build output itself.

All builds list `http://*/*` and `https://*/*` as `optional_host_permissions`; the popup asks for the server's origin (`requestServerAccess` in `save-common.js`).

### Building the Safari app

On a Mac with Xcode installed:

```sh
npm run build:extension-safari
```

This writes `dist/extension/nextDash.app`. Apple's packager makes the Xcode project again on every run (in `dist/extension/safari-xcode/`), so change `extension/` or the build scripts, never that project.

The app is signed with the *Apple Development* certificate in your keychain; `NEXTDASH_SAFARI_IDENTITY` picks another one. That is for your own Mac. Without a certificate, turn on **Allow unsigned extensions** in Safari's developer settings, again after every restart of Safari. Giving the app to other people takes a paid Apple Developer membership: through the App Store, or signed with a Developer ID and notarized.

To try a change without the app, use **Add Temporary Extension…** in Safari's developer settings and choose `dist/extension/safari/`. Safari removes it when it quits.

### Trying the Chromium build

1. Open `chrome://extensions/` and switch on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.
3. After a change, click the reload button on its card.

It gets its own id, so it runs next to the store version. Turn one of them off while you test.

### Trying the Firefox build

1. Run `npm run build:extension`.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and choose `dist/extension/firefox/manifest.json`.
4. The add-on stays loaded until Firefox restarts. After a change, rebuild and click **Reload** on its card.

### Publishing on addons.mozilla.org

A push to GitHub does not reach people who use the add-on. Mozilla gets a new version when you raise the number:

1. Raise `version` in `extension/manifest.json`. addons.mozilla.org takes each number once.
2. Add a `## <version>` section to `extension/CHANGELOG.md`: what changed, for people who use the extension.
3. Release nextDash as usual. The workflow *Send the Firefox extension to Mozilla* builds the package from the release's `dev` commit and sends it. If Mozilla has the version already, it does nothing.

To send an update without a nextDash release, push `dev` and start that workflow by hand under **Actions** (or `gh workflow run extension-firefox.yml`). It takes the tip of `dev`. With *dry run* on, it only says what it would send.

Mozilla then checks the package and mails when it is public. Firefox updates the add-on by itself, usually within a day. A version that asks for new permissions waits until the user accepts them.

The workflow needs two repository secrets, `AMO_API_KEY` (the *JWT issuer*) and `AMO_API_SECRET` (the *JWT secret*), from [Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/). Whoever has them can publish as you, so keep them nowhere else.

The description, screenshots and other listing texts are not part of an update. Change them in the [Developer Hub](https://addons.mozilla.org/developers/).

## Requirements

- nextDash server running and accessible
- A Chromium-based browser, Firefox 140 or later, or Safari 18.4 or later
